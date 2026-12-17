import { applyPatch, type ChemDraftDocument } from "@chemdraft/chem-core";
import {
  PluginAssistantToolResultSchema, PluginAssistantToolSessionRequestSchema, AssistantCapabilityPermissions,
  type PluginAssistantToolDescriptor, type PluginAssistantAPI, type PluginAssistantToolResult, type PluginManifest
} from "@chemdraft/plugin-api";
import { assertLegacyWritePages, beginScopedRepeatUnitCleanup, earliestWriteBase, finishScopedRepeatUnitCleanup, insertionPins,
  isLabelEditWriteRefusal, LABEL_EDIT_WRITE_REFUSAL_FIELDS, legacyWriteScopePages, withPins,
  pinObject, RequestWriteError, untilAborted, writePatchOps, type DocumentWriteBase, type PagePin, type PluginHost, type PluginHostAssistant,
  type PluginHostOptions, type PluginWriteScopePages, type ScopedRepeatUnitCleanup, type SharedAssistantRequestBinding,
  type AssistantSendCapture } from "@chemdraft/plugin-host";
import { PluginWriteGateTimeoutError, type PluginWriteGate } from "../plugins/applyPluginDocumentPatch";
import { runThumbnail } from "./runThumbnail";
import { PAGE_GROWTH_UNANSWERED, type AssistantToolContext, type AssistantPageGrowth } from "./AssistantToolContext";
import type { ShortcutPlatform } from "@chemdraft/shortcut-engine";
import { applyPageFitDecision, planDocumentPageFit, planRequestPageFit } from "../pageEnlargement";
import { ASSISTANT_TOOLS, callAssistantTool, listAssistantTools } from "./assistantTools";
import { getAssistantTransactions, type AssistantTransactions } from "./assistantTransaction";
import { assistantDocumentContentUnchanged, getAssistantHistoryPort, guardWithWriteBase } from "./historyPort";
import type { AssistantMcpEngine, McpBridgeRequest, McpBridgeResponse } from "./assistantMcpEngine";
import { recheckNormalizedAssistantWrite, verifyNormalizedAssistantWrite } from "./normalizedWrite";
import { loadRdkitWithAppLoader } from "../plugins/rdkitAppLoader";
import { DesktopToolCalls, NativeToolCatalogLimit } from "../plugins/toolSessions/transport";
import { compatibilityDeadline, placementDependencies } from "./compatibilityToolCatalog";
import { normalizeCommittedDocument } from "../documentWorkflow";
import { assertNormalizedWriteScope, verifyDesktopRequestWrite } from "../plugins/requestWrites/normalizedWrite";

type Plugin = { id: string; name: string; requestOwner?: AbortSignal; send?: AssistantSendCapture;
  readBase?: () => DocumentWriteBase | undefined };
/** The refusal for a request whose Send tab can no longer be identified when its Worker begins it. */
export const ASSISTANT_SEND_TAB_CHANGED = "Assistant request canceled: the document tab changed before the request began. Send again from that tab.";
/** The specific refusal for a legacy request whose tab's document was replaced (File > Open, New, restore). */
export const ASSISTANT_DOCUMENT_REPLACED = "Assistant request canceled: the drawing it was working on was replaced.";
/** Identity of the document a request started on: `read()` answers nothing once that document is replaced. */
export interface AssistantDocumentBinding {
  key: string;
  read(): ChemDraftDocument | undefined;
  /** The tab holding this document instance, when the host knows it. */
  tabId?: string;
}
const readComputeSeconds = 120;
const assistantToolDeadlineMs = (name: string): number =>
  name === "name_to_structure" || name === "structure_to_name" ? 45_000 : name === "render" ? 60_000 : readComputeSeconds * 1_000;
type SharedTool = ReturnType<PluginHost["listSharedAssistantTools"]>[number];
interface Session {
  pluginId: string;
  requestId: string;
  extraTools: PluginAssistantToolDescriptor[];
  sharedTools: Map<string, SharedTool>;
}
interface Request {
  pluginId: string;
  tabId: string;
  selection: string[];
  /** Pins of everything the request may write, by host identity: the Send-time selection's, and each
   * insertion's, taken from the document its write committed. An id the request inserts under pins that
   * insertion instead. Every scope check runs pinned, so an id without a pin grants nothing. */
  selectionPages: PluginWriteScopePages;
  capturedSelection: SharedAssistantRequestBinding["selection"];
  sharedWritePending?: boolean;
  /** The document identity captured at Send, when the host provides one. */
  binding: AssistantDocumentBinding | undefined;
  repeatUnitCleanup: ScopedRepeatUnitCleanup | undefined;
  inserted: Set<string>;
  touched: Set<string>;
  transactions: AssistantTransactions;
  context: AssistantToolContext;
  ended: boolean;
  requestOwner?: AbortSignal;
  releaseOwner?: () => void;
  cancellations: Map<string, AbortController>;
  opening: number;
  /** The request's first read of its document: the first call of a tool that hands the model document
   * content (`readsDocument`). With the initiating command's own first read (`commandReadBase`), the base of
   * every tool write the model issues after it. */
  readBase?: DocumentWriteBase;
  /** The base taken at the initiating command's first read of its document, when it read one. */
  commandReadBase?: () => DocumentWriteBase | undefined;
}

/** Host tools whose result hands the model content of the document (a summary, the selection, a structure,
 *  a rendering, a molecule's name): their first call is the request's first read of the document. */
const DOCUMENT_READ_TOOLS: ReadonlySet<string> = new Set(ASSISTANT_TOOLS.filter(tool => tool.readOnly &&
  tool.permissions.some(permission => permission === "document.read" || permission === "selection.read")).map(tool => tool.name));
export interface HandoffArming {
  /** `mcpSessionId` and `mcpRequestId` name the native MCP session's record of the tool call; Rust arms only for it. */
  armAssistantToolHandoff(input: {
    pluginId: string; requestId: string; invocationId: string; timeoutMs: number; mcpSessionId: string; mcpRequestId: string;
  }): Promise<void>;
  disarmAssistantToolHandoff(input: { pluginId: string; invocationId: string }): Promise<void>;
  disarmAssistantRequestHandoffs?(requestId: string): Promise<void>;
}

const unavailableHandoffArming: HandoffArming = {
  async armAssistantToolHandoff() { throw new Error("App handoff is unavailable for shared assistant tools in this host."); },
  async disarmAssistantToolHandoff() {}
};

export interface AssistantToolsControllerOptions {
  calls?: DesktopToolCalls;
  platform?: ShortcutPlatform;
  host(): PluginHost;
  engine: AssistantMcpEngine;
  handoffArming?: HandoffArming;
  getActiveTabId(): string | undefined;
  /** IDs only: capturing Send must not serialize selected molecules. */
  getSelectionIds(): readonly string[];
  captureSelection?(document: ChemDraftDocument): ReturnType<NonNullable<PluginHostOptions["captureSelection"]>>;
  runWrite: PluginWriteGate["run"];
  /** As `AssistantHistoryPort.writeBase`; the mounted document window's history port by default. */
  writeBase?(tabId: string): DocumentWriteBase | undefined;
  readDocument?(tabId: string): ChemDraftDocument | undefined;
  /** Capture the active tab's current document identity; a request never follows its tab into a replacement. */
  captureDocument?(): AssistantDocumentBinding | undefined;
  transactions?(): AssistantTransactions;
  createContext(request: { plugin: PluginManifest; tabId: string; getDocument(): ChemDraftDocument | undefined }): Pick<AssistantToolContext, "chemistry" | "render" | "getViewportRect" | "now">;
}

/** Owns request lifetimes; plugin code receives only the typed, permission-checked host facade. */
export class AssistantToolsController implements PluginHostAssistant {
  private readonly requests = new Map<string, Request>();
  private readonly sessions = new Map<string, Session>();
  private readonly sharedCalls = new Map<AbortController, string>();
  private readonly calls: DesktopToolCalls;
  /** Requests canceled because their document was replaced, so late calls get the specific reason. */
  private readonly replacedRequests = new Map<string, string>();
  constructor(private readonly options: AssistantToolsControllerOptions) {
    this.calls = options.calls ?? new DesktopToolCalls();
  }

  /** The version of the tab's document a write built from it now is based on (`AssistantHistoryPort.writeBase`). */
  private writeBase(tabId: string): DocumentWriteBase | undefined {
    if (this.options.writeBase) return this.options.writeBase(tabId);
    // No window: the write is refused at its commit, if it gets that far.
    try { return getAssistantHistoryPort().writeBase?.(tabId); } catch { return undefined; }
  }

  /** The base of the writes of a tool call starting now: the request's first read of the document (the model's
   *  read tools, or the Send command's own read), or, when nothing was read yet, the document as the call
   *  starts. The history commit refuses the write, naming the object, when the user committed an edit after
   *  it to an object the write acts on, and refuses a write with no base. */
  private callWriteBase(request: Request): DocumentWriteBase | undefined {
    return earliestWriteBase(request.tabId, request.readBase, request.commandReadBase?.()) ?? this.writeBase(request.tabId);
  }

  private plugin(plugin: Plugin): PluginManifest {
    const host = this.options.host();
    for (const permission of AssistantCapabilityPermissions) host.requirePermission(plugin.id, permission);
    return host.getPlugin(plugin.id)!.manifest;
  }
  private running(plugin: Plugin, requestId: string): Request {
    const request = this.ownedRequest(plugin, requestId);
    if (this.documentReplaced(request)) {
      this.cancelReplaced(requestId, request);
      throw new Error(ASSISTANT_DOCUMENT_REPLACED);
    }
    if (!request.context.getDocument()) throw new Error("The assistant's document tab has closed.");
    return request;
  }
  private ownedRequest(plugin: Plugin, requestId: string): Request {
    this.plugin(plugin);
    const request = this.requests.get(requestId);
    if (!request && this.replacedRequests.has(requestId)) throw new Error(ASSISTANT_DOCUMENT_REPLACED);
    if (!request || request.ended || request.pluginId !== plugin.id) throw new Error("The assistant request has ended or does not belong to this plugin.");
    return request;
  }
  private readTab(tabId: string): ChemDraftDocument | undefined {
    return this.options.readDocument ? this.options.readDocument(tabId) : getAssistantHistoryPort().read(tabId);
  }
  /** The tab still holds a document, but not the one the request started on. */
  private documentReplaced(request: Request): boolean {
    return !!request.binding && !request.binding.read() && !!this.readTab(request.tabId);
  }
  private cancelReplaced(id: string, request: Request): void {
    this.replacedRequests.set(id, request.pluginId);
    this.abandonRequest(id, request, new Error(ASSISTANT_DOCUMENT_REPLACED));
  }
  /** Host hook: the tab's document is being replaced. Cancel its legacy requests before anything lands. */
  cancelForReplacedDocument(tabId: string): void {
    for (const [id, request] of this.requests) if (request.tabId === tabId) this.cancelReplaced(id, request);
  }
  async listTools(plugin: Plugin) { this.plugin(plugin); return listAssistantTools(); }

  hasRequestConflict(owner: AbortSignal): boolean {
    const tabId = this.options.getActiveTabId();
    return [...this.requests.values()].some(request =>
      !request.ended && (request.tabId === tabId || request.requestOwner === owner));
  }

  async beginRequest(plugin: Plugin, input: Parameters<PluginAssistantAPI["beginRequest"]>[0]) {
    const manifest = this.plugin(plugin);
    plugin.requestOwner?.throwIfAborted();
    if (typeof input?.prompt !== "string" || !input.prompt.trim() || input.prompt.length > 20_000 ||
      (input.label !== undefined && (typeof input.label !== "string" || input.label.length > 200))) throw new Error("Invalid assistant request prompt or label.");
    if ([...this.requests.values()].some(r => r.pluginId === plugin.id && !r.ended)) throw new Error("This plugin already has an assistant request running.");
    // A command's Send captured its document and selection; the Worker may call beginRequest after
    // the user switched tabs, so never read the active tab for it.
    const send = plugin.send;
    const sendBinding: AssistantDocumentBinding | undefined = send?.document;
    const tabId = send ? sendBinding!.tabId ??
      (this.options.captureDocument?.()?.key === sendBinding!.key ? this.options.getActiveTabId() : undefined)
      : this.options.getActiveTabId();
    if (!tabId) throw new Error(send ? ASSISTANT_SEND_TAB_CHANGED : "No document tab is open.");
    if (send && !sendBinding!.read()) throw new Error(ASSISTANT_DOCUMENT_REPLACED);
    const transactions = this.options.transactions?.() ?? getAssistantTransactions();
    // Bind to the document present at Send: after a replacement the request reads nothing.
    const binding = send ? sendBinding : this.options.captureDocument?.();
    const getDocument = () => binding && !binding.read() ? undefined : this.readTab(tabId);
    const sendDocument = send ? send.snapshot : getDocument();
    const selection = send ? [...send.snapshot?.selection.objectIds ?? []] : [...this.options.getSelectionIds()];
    // No readable selection page pins nothing, and then the selection grants nothing (fail closed).
    const selectionPages = legacyWriteScopePages(sendDocument, selection) ?? new Map<string, PagePin>();
    const captured = send ? send.selection : sendDocument && this.options.captureSelection?.(sendDocument);
    const capturedSelection = { pageId: sendDocument?.selection.pageId, read: captured?.read,
      pins: captured ? legacyWriteScopePages(sendDocument, captured.objectIds) ?? new Map() : selectionPages };
    const repeatUnitCleanup = beginScopedRepeatUnitCleanup(sendDocument);
    const services = this.options.createContext({ plugin: manifest, tabId, getDocument });
    const requestId = transactions.beginAssistantTransaction({ pluginId: plugin.id, runId: crypto.randomUUID(), tabId,
      label: input.label ?? input.prompt, sendSelection: { objectIds: selection } });
    const request: Request = { pluginId: plugin.id, tabId, selection, selectionPages, capturedSelection, binding, repeatUnitCleanup, inserted: new Set(), touched: new Set(), transactions,
      ended: false, cancellations: new Map(), opening: 0, ...(plugin.readBase ? { commandReadBase: plugin.readBase } : {}),
      context: { ...services, plugin: manifest, tabId, getDocument, getSelectionAtSend: () => selection,
        getSelectionPagesAtSend: () => request.selectionPages,
        chemistry: { ...services.chemistry, reactionProductAligner: async () => {
          const adapter = await loadRdkitWithAppLoader(() => import("@chemdraft/rdkit-adapter/depiction"));
          return adapter.createReactionProductAligner();
        } },
        getInsertedObjectIds: () => [...request.inserted],
        planPageGrowth: (before, proposed) => planDocumentPageFit(before, proposed).growth,
        confirmPageGrowth: async () => { throw new Error("No tool call is running."); },
        write: async () => { throw new Error("No tool call is running."); } } };
    if (plugin.requestOwner) {
      const owner = plugin.requestOwner;
      const abandon = () => this.abandonRequest(requestId, request);
      request.requestOwner = owner;
      request.releaseOwner = () => owner.removeEventListener("abort", abandon);
      owner.addEventListener("abort", abandon, { once: true });
    }
    for (const [id, pluginId] of this.replacedRequests) if (pluginId === plugin.id) this.replacedRequests.delete(id);
    this.requests.set(requestId, request);
    return { requestId };
  }

  async callTool(plugin: Plugin, input: Parameters<PluginAssistantAPI["callTool"]>[0]): Promise<PluginAssistantToolResult> {
    const entry = [...this.requests].find(([, r]) => r.pluginId === plugin.id && !r.ended);
    if (!entry) {
      if ([...this.replacedRequests.values()].includes(plugin.id)) throw new Error(ASSISTANT_DOCUMENT_REPLACED);
      throw new Error("No assistant request is running.");
    }
    return this.call(plugin, entry[0], input);
  }

  private async call(plugin: Plugin, requestId: string, input: { name: string; input: unknown }, callId: string = crypto.randomUUID()): Promise<PluginAssistantToolResult> {
    const request = this.running(plugin, requestId);
    // Taken as the call starts, so a read the model makes while this call runs never moves its base.
    const base = this.callWriteBase(request);
    const readsDocument = typeof input?.name === "string" && DOCUMENT_READ_TOOLS.has(input.name);
    if (!this.calls.acquire()) throw new Error("At most four assistant tool calls may run concurrently.");
    if (typeof input?.name !== "string") {
      this.calls.release();
      throw new Error("An assistant tool name is required.");
    }
    const abort = new AbortController();
    request.cancellations.set(callId, abort);
    const timeoutMs = assistantToolDeadlineMs(input.name);
    const startDeadline = () => setTimeout(() => abort.abort(new Error("Assistant tool deadline exceeded.")), timeoutMs);
    let deadline = startDeadline();
    let approvedGrowth: { growth: AssistantPageGrowth; document: ChemDraftDocument } | undefined;
    let prompted = false;
    let underlyingWork: Promise<unknown> | undefined;
    try {
      const response = callAssistantTool({ ...request.context,
        plugin: this.plugin(plugin),
        signal: abort.signal,
        getDocument: () => {
          if (request.ended || abort.signal.aborted) return undefined;
          // A read tool hands the model the document: its first read is the base of the request's later writes.
          if (readsDocument) request.readBase ??= this.writeBase(request.tabId);
          return request.context.getDocument();
        },
        admitWrite: () => this.options.host().admitDocumentWrite("Assistant"),
        labelEditWriteFailure: error => this.options.host().labelEditWriteFailure("Assistant", error),
        confirmPageGrowth: async (growth, signal) => {
          this.running(plugin, requestId);
          abort.signal.throwIfAborted();
          signal?.throwIfAborted();
          if (prompted) {
            throw new Error("Page growth is only available once per assistant tool call.");
          }
          prompted = true;
          const document = request.context.getDocument()!;
          clearTimeout(deadline); // Pause preparation, but bound the human decision separately.
          const decision = new AbortController();
          const cancelDecision = () => decision.abort();
          signal?.addEventListener("abort", cancelDecision, { once: true });
          const decisionDeadline = setTimeout(cancelDecision, 300_000);
          try {
            const accepted = await request.transactions.pageEnlargementConsent(requestId, this.options.platform).confirm(decision.signal);
            this.running(plugin, requestId);
            abort.signal.throwIfAborted();
            signal?.throwIfAborted();
            if (accepted === "unanswered") return { reason: PAGE_GROWTH_UNANSWERED };
            if (accepted === "keep") return false;
            approvedGrowth = { growth, document };
            return true;
          } finally {
            clearTimeout(decisionDeadline);
            signal?.removeEventListener("abort", cancelDecision);
            if (!abort.signal.aborted) deadline = startDeadline();
          }
        },
        write: async (patch, signal, checkPreconditions, expectedSmiles) => {
          this.running(plugin, requestId);
          if (abort.signal.aborted || signal?.aborted) throw new Error("Assistant tool call was canceled.");
          const plannedDocument = request.context.getDocument()!;
          const growth = approvedGrowth?.growth;
          // Verify the plugin's scoped patch before the host-owned page translation. Consent
          // never widens the assistant's write scope to unrelated page content.
          const patchDocument = (document: ChemDraftDocument) => applyPatch(document, patch, {
            preserveRepeatUnitBrackets: true, deferGroupCleanup: true
          });
          const fitDocument = (document: ChemDraftDocument, patched: ChemDraftDocument) => {
            if (!growth) return patched;
            const plan = planDocumentPageFit(document, patched);
            for (const size of growth.pages ?? [growth]) {
              const measured = plan.growth.find(page => page.pageId === size.pageId);
              if (measured) {
                measured.width = Math.max(measured.width, size.width);
                measured.height = Math.max(measured.height, size.height);
              } else {
                const page = document.pages.find(page => page.id === size.pageId)!;
                plan.growth.push({ ...size, width: Math.max(page.width, size.width), height: Math.max(page.height, size.height) });
              }
            }
            return applyPageFitDecision(plan, true);
          };
          const scope = new Set([...request.selection, ...request.inserted]);
          for (const op of writePatchOps(patch)) {
            if (op.op === "addObject" || op.op === "addAnnotation") scope.add(op.op === "addObject" ? op.object.id : op.annotation.id);
          }
          const dependencies = new Set(writePatchOps(patch).flatMap(op => "objectId" in op ? [op.objectId] : []));
          for (const anchor of placementDependencies(input.input)) dependencies.add(anchor);
          const dependencyContent = (document: ChemDraftDocument) => document.pages.flatMap(page =>
            page.objects.filter(object => dependencies.has(object.id)).map(object => ({ pageId: page.id, object })));
          const plannedContent = JSON.stringify(dependencyContent(plannedDocument));
          // Send-time ids are bound to their selection page: never resolve one to a same-id object elsewhere.
          assertLegacyWritePages(plannedDocument, patch, request.selectionPages);
          const verified = await verifyNormalizedAssistantWrite(request.context, plannedDocument, patchDocument(plannedDocument), scope,
            expectedSmiles, request.selectionPages);
          const apply = () => {
            this.running(plugin, requestId);
            if (abort.signal.aborted || signal?.aborted) throw new Error("Assistant tool call was canceled.");
            checkPreconditions?.(request.context.getDocument()!);
            if (approvedGrowth && !assistantDocumentContentUnchanged(approvedGrowth.document, request.context.getDocument()!)) {
              throw new RequestWriteError("stale", "The document changed while the page confirmation was open; read it again and retry.");
            }
            // The gate may have waited for a gesture to commit. Never overwrite its new geometry.
            if (JSON.stringify(dependencyContent(request.context.getDocument()!)) !== plannedContent) {
              throw new RequestWriteError("stale", "The document changed while the assistant prepared this write; read it again and retry.");
            }
            return this.options.host().applyPatchForPlugin(plugin.id, undefined,
              { patch, reason: `Assistant: ${input.name}`, warnings: [], requiresUserApproval: true }, {
                objectIds: [...request.selection, ...request.inserted],
                scopePages: request.selectionPages,
                getDocument: request.context.getDocument,
                apply: application => {
                  this.running(plugin, requestId);
                  if (abort.signal.aborted || signal?.aborted) throw new Error("Assistant tool call was canceled.");
                  application.admit?.(); // The commit point: nothing awaits from here to the history write.
                  const before = request.context.getDocument()!;
                  const touched = writePatchOps(application.patch.patch).flatMap(op => op.op === "addObject" ? [op.object.id] :
                    op.op === "addAnnotation" ? [op.annotation.id] : "objectId" in op ? [op.objectId] : op.op === "setObjectOrder" ? op.objectIds : []);
                  // Recompute after a gesture or concurrent tool call, including every nearby
                  // mark. No await separates this scope/chemistry recheck and the history commit.
                  assertLegacyWritePages(before, patch, request.selectionPages);
                  const authored = recheckNormalizedAssistantWrite(before, patchDocument(before), scope, verified, plannedDocument,
                    request.selectionPages);
                  const fitted = fitDocument(before, authored);
                  let cleanup: ReturnType<typeof finishScopedRepeatUnitCleanup>;
                  request.transactions.writeAssistantTransaction(requestId, fitted, touched, authored, guardWithWriteBase(base, document => {
                    cleanup = finishScopedRepeatUnitCleanup(request.repeatUnitCleanup, before, document, patch);
                    return cleanup?.document;
                  }));
                  cleanup?.record();
                  for (const id of touched) request.touched.add(id);
                  // Grant each insertion by the identity of the new object this write committed under its id
                  // (read synchronously, before anything else can edit), never by bare id, and whether or not
                  // the id existed before: a batch that deletes the selected X and inserts its replacement X
                  // inserts X. A pin of a selected object that is gone is replaced by the insertion's.
                  const insertedIds = writePatchOps(patch).flatMap(op => op.op === "addObject" ? [op.object.id] :
                    op.op === "addAnnotation" ? [op.annotation.id] : []);
                  const pins = insertionPins(before, request.context.getDocument(), insertedIds);
                  for (const id of pins.keys()) request.inserted.add(id);
                  request.selectionPages = withPins(request.selectionPages, pins);
                  return { applied: true as const, objectIds: touched };
                }
              });
          };
          try {
            const receipt = await this.options.runWrite(apply);
            return { objectIds: receipt.objectIds };
          } catch (error) {
            if (error instanceof PluginWriteGateTimeoutError) throw new Error("The drawing is being edited; try again");
            throw error;
          }
        }
      }, input.name, input.input, work => { underlyingWork = work; });
      return await Promise.race([response, new Promise<never>((_, reject) => {
        abort.signal.addEventListener("abort", () => reject(abort.signal.reason ?? new Error("Assistant tool call was canceled.")), { once: true });
      })]);
    } finally {
      const release = () => this.calls.release();
      // A timeout can answer the caller while the tool is still awaiting native work.
      if (underlyingWork) void underlyingWork.then(release, release);
      else release();
      clearTimeout(deadline);
      request.cancellations.delete(callId);
    }
  }

  async endRequest(plugin: Plugin, { requestId }: { requestId: string }) {
    const request = this.ownedRequest(plugin, requestId);
    this.stopRequestCalls(requestId, request);
    // Mark ended before awaiting IPC, so a queued bridge call cannot write meanwhile.
    try {
      const result = request.transactions.endAssistantTransaction(requestId, { touchedIds: [...request.touched] });
      let previewSvg: string | undefined;
      try {
        const document = request.context.getDocument();
        if (document) previewSvg = await runThumbnail(document, result.touchedIds);
      } catch { /* A transcript preview must not turn a completed request into a failure. */ }
      return { ...result, ...(previewSvg ? { previewSvg } : {}), summary: `${request.touched.size} object(s) changed.` };
    } finally {
      this.requests.delete(requestId);
      await this.closeRequestSessions(requestId);
    }
  }

  async createToolSession(plugin: Plugin, input: Parameters<PluginAssistantAPI["createToolSession"]>[0]) {
    const parsed = PluginAssistantToolSessionRequestSchema.parse(input);
    const { requestId } = parsed;
    const extraTools = structuredClone(parsed.extraTools ?? []);
    const names = new Set<string>(listAssistantTools().map(tool => tool.name));
    for (const tool of extraTools) {
      if (names.has(tool.name)) throw new Error(`Extra assistant tool name "${tool.name}" collides with a host tool or another extra tool.`);
      names.add(tool.name);
    }
    if (extraTools.length && !this.options.host().hasAssistantToolHandler(plugin.id))
      throw new Error("This plugin registered no assistant tool handler.");
    const request = this.running(plugin, requestId);
    const count = [...this.sessions.values()].filter(s => s.pluginId === plugin.id).length + request.opening;
    if (count >= 2) throw new Error("At most two MCP sessions per plugin are allowed.");
    const sharedTools = this.collectSharedTools(plugin.id, names);
    request.opening++;
    try {
      // Rust records each shared tool call with the plugin this catalog dispatches it to, and binds the session to
      // this request: an app handoff must name both.
      const session = await this.options.engine.open(plugin, message => { void this.bridge(plugin, requestId, message); }, {
        legacy: true, tools: [...listAssistantTools().map(tool => ({ name: tool.name, deadline: compatibilityDeadline(tool) })),
          ...extraTools.map(tool => ({ name: tool.name, deadline: "readCompute" as const })),
          ...[...sharedTools.values()].map(({ owner, tool }) => ({
            name: tool.name,
            deadline: tool.timeoutSeconds && tool.timeoutSeconds > readComputeSeconds ? "requestWrite" as const : "readCompute" as const,
            ...(tool.timeoutSeconds !== undefined ? { timeoutSeconds: tool.timeoutSeconds } : {}),
            sharedBy: owner.manifest.id
          }))]
      }, { requestId });
      if (request.ended || !request.context.getDocument()) {
        await this.options.engine.close(session.sessionId);
        throw new Error("The assistant request ended while opening its MCP session.");
      }
      this.sessions.set(session.sessionId, { pluginId: plugin.id, requestId, extraTools, sharedTools });
      return { ...session, tools: [...names, ...sharedTools.keys()] };
    } finally { request.opening--; }
  }

  private collectSharedTools(requesterId: string, reserved: ReadonlySet<string>): Map<string, SharedTool> {
    const shared = new Map<string, SharedTool>();
    const collisions = new Set<string>();
    for (const entry of this.options.host().listSharedAssistantTools()) {
      const { owner, tool: { name } } = entry;
      if (owner.manifest.id === requesterId) continue;
      if (reserved.has(name) || collisions.has(name) || shared.has(name)) {
        const other = shared.get(name);
        console.warn(`Shared assistant tool "${name}" from "${owner.manifest.id}" was excluded due to a name collision.`,
          other?.owner.manifest.id);
        shared.delete(name);
        collisions.add(name);
      } else {
        shared.set(name, entry);
      }
    }
    for (const name of [...shared.keys()].slice(NativeToolCatalogLimit - reserved.size)) {
      console.warn(`Shared assistant tool "${name}" was excluded because the MCP catalog is full.`);
      shared.delete(name);
    }
    return shared;
  }
  async closeToolSession(plugin: Plugin, { sessionId }: { sessionId: string }) {
    this.plugin(plugin);
    if (this.sessions.get(sessionId)?.pluginId !== plugin.id) throw new Error("MCP session does not belong to this plugin.");
    const request = this.requests.get(this.sessions.get(sessionId)!.requestId);
    request?.cancellations.forEach((stop, id) => { if (id.startsWith(`${sessionId}:`)) stop.abort(); });
    this.sessions.delete(sessionId);
    await this.options.engine.close(sessionId);
  }
  private async closeRequestSessions(requestId: string) {
    await Promise.all([...this.sessions].filter(([, s]) => s.requestId === requestId).map(async ([id]) => {
      this.sessions.delete(id); await this.options.engine.close(id);
    }));
  }
  closeAllForPlugin(pluginId: string): void {
    for (const [stop, ownerId] of this.sharedCalls) if (ownerId === pluginId) stop.abort();
    for (const [id, owner] of this.replacedRequests) if (owner === pluginId) this.replacedRequests.delete(id);
    for (const [id, request] of this.requests) {
      if (request.pluginId !== pluginId) continue;
      this.abandonRequest(id, request);
    }
  }
  closeAllForTab(tabId: string): void {
    for (const [id, request] of this.requests) if (request.tabId === tabId) this.abandonRequest(id, request);
  }
  private abandonRequest(id: string, request: Request, reason?: Error): void {
    this.stopRequestCalls(id, request, reason);
    try { request.transactions.endAssistantTransaction(id, { touchedIds: [...request.touched] }); } catch { /* Tab already closed. */ }
    this.requests.delete(id);
    void this.closeRequestSessions(id).catch(() => {});
  }
  private stopRequestCalls(id: string, request: Request, reason?: Error): void {
    request.releaseOwner?.();
    request.ended = true;
    request.cancellations.forEach(stop => stop.abort(reason));
    // Native ends the whole request, including its sessions' unanswered calls, even if no arm token reached TS.
    void this.options.handoffArming?.disarmAssistantRequestHandoffs?.(id).catch(() => {
      console.warn("Assistant request handoffs could not be disarmed.");
    });
  }
  private async callExtra(plugin: Plugin, requestId: string, sessionId: string, mcpRequestId: string,
    input: { name: string; input: unknown }, callId: string, shared?: SharedTool): Promise<PluginAssistantToolResult> {
    const request = this.running(plugin, requestId);
    const abort = new AbortController();
    let deadline: ReturnType<typeof setTimeout> | undefined;
    let started = false;
    let work: Promise<PluginAssistantToolResult> | undefined;
    try {
      if (!this.calls.acquire()) throw new Error("At most four assistant tool calls may run concurrently.");
      started = true;
      request.cancellations.set(callId, abort);
      if (shared) this.sharedCalls.set(abort, shared.owner.manifest.id);
      const cancelled = new Promise<never>((_, reject) => {
        abort.signal.addEventListener("abort", () => reject(abort.signal.reason ?? new Error("Assistant tool call was canceled.")), { once: true });
      });
      const seconds = shared ? shared.tool.timeoutSeconds ?? readComputeSeconds : assistantToolDeadlineMs(input.name) / 1_000;
      const timeoutMs = seconds * 1_000;
      deadline = setTimeout(() => abort.abort(new Error(`Assistant tool deadline exceeded (${seconds} s).`)), timeoutMs);
      work = shared
        ? this.invokeSharedTool(shared, plugin, requestId, request, { sessionId, ...input }, mcpRequestId, abort.signal, timeoutMs)
        : this.options.host().invokeAssistantTool(plugin.id, { sessionId, ...input }, abort.signal,
          [...request.selection, ...request.inserted], (receipt, insertions) => {
            if (request.ended || abort.signal.aborted) return;
            for (const id of receipt.objectIds) request.touched.add(id);
            // The host pinned each insertion by the identity of the object it committed: grant exactly that.
            for (const id of insertions.keys()) request.inserted.add(id);
            request.selectionPages = withPins(request.selectionPages, insertions);
          }, request.repeatUnitCleanup, request.selectionPages, {
            // The plugin's own tool writes from what the model read before calling it, as the host tools do
            // (`callWriteBase`); its own first read is the request's first read when the model read nothing.
            base: this.callWriteBase(request),
            noteRead: base => { if (base.tabId === request.tabId) request.readBase ??= base; }
          });
      // A timeout responds immediately, but an abort-ignoring handler still occupies its slot.
      void work.then(() => { this.calls.release(); }, () => { this.calls.release(); });
      const result = structuredClone(await Promise.race([work, cancelled]));
      // Match the Rust host-tool result ceiling, including UTF-8 encoding and JSON envelope.
      if (!result || !Array.isArray(result.content) ||
        new TextEncoder().encode(JSON.stringify({ result })).byteLength > 8 * 1024 * 1024)
        throw new Error("Plugin assistant tool result is invalid or exceeds 8 MiB.");
      return PluginAssistantToolResultSchema.parse(result);
    } catch (error) {
      return { isError: true, content: [{ type: "text", text: (error instanceof Error ? error.message : String(error)).slice(0, 4_000) }],
        // A label refusal keeps its typed fields, so the caller branches on them, never on the text.
        ...(isLabelEditWriteRefusal(error) ? { structuredContent: { ...LABEL_EDIT_WRITE_REFUSAL_FIELDS } } : {}) };
    } finally {
      if (deadline) clearTimeout(deadline);
      abort.abort();
      if (started) {
        if (!work) this.calls.release();
        request.cancellations.delete(callId);
        this.sharedCalls.delete(abort);
      }
    }
  }

  private async invokeSharedTool({ owner }: SharedTool, requester: Plugin, requestId: string, request: Request,
    call: Parameters<PluginHost["invokeSharedAssistantTool"]>[1], mcpRequestId: string, signal: AbortSignal,
    timeoutMs: number): Promise<PluginAssistantToolResult> {
    const host = this.options.host();
    const pluginId = owner.manifest.id;
    const read = request.context.getDocument;
    // The request's first read, or the document as this call starts (`callWriteBase`); the host's own base for
    // the write (the tool's first read, or as the write is issued) is never earlier.
    const callBase = this.callWriteBase(request);
    const check = () => {
      signal.throwIfAborted();
      this.running(requester, requestId);
      if (host.getPlugin(pluginId) !== owner) throw new Error("The shared assistant tool is no longer available.");
    };
    let pageApprovalDocument: ChemDraftDocument | undefined;
    const binding: SharedAssistantRequestBinding = {
      document: { key: request.binding?.key ?? request.tabId, read, viewport: () => request.context.getViewportRect?.(request.tabId),
        writeBase: () => this.writeBase(request.tabId) },
      selection: request.capturedSelection,
      writeScope: () => ({ objectIds: [...request.selection, ...request.inserted], pins: request.selectionPages }),
      withWrite: async run => {
        if (request.sharedWritePending) throw new RequestWriteError("interrupted", "A request write is already in progress.");
        request.sharedWritePending = true;
        try { return await run(); }
        finally { request.sharedWritePending = false; }
      },
      history: {
        run: this.options.runWrite,
        verify: verifyDesktopRequestWrite,
        normalize: normalizeCommittedDocument,
        checkFinal: assertNormalizedWriteScope,
        write: (document, touched, guard, base) =>
          request.transactions.writeAssistantTransaction(requestId, document, touched, read(),
            guardWithWriteBase(earliestWriteBase(request.tabId, callBase, base), guard), true)
      },
      pageSpace: {
        plan: planRequestPageFit,
        confirm: async (_fit, before) => {
          const decision = await request.transactions.pageEnlargementConsent(requestId, this.options.platform).confirm(signal);
          pageApprovalDocument = decision === "enlarge" ? before : undefined;
          return decision;
        },
        check,
        checkApproval: current => {
          if (!pageApprovalDocument || !assistantDocumentContentUnchanged(pageApprovalDocument, current)) {
            throw new RequestWriteError("stale", "The drawing changed while the page confirmation was open.");
          }
        }
      },
      publish: ({ touched, insertions }) => {
        const pins = new Map<string, PagePin>();
        const document = read();
        for (const { pageId, objectId, object } of insertions) {
          const page = document?.pages.find(candidate => candidate.id === pageId);
          if (page) pins.set(objectId, pinObject(page, object));
          request.inserted.add(objectId);
        }
        request.selectionPages = withPins(request.selectionPages, pins);
        for (const ref of touched) request.touched.add(ref.objectId);
      },
      check
    };
    check();
    host.assertPluginToolReady(pluginId);
    if (!owner.permissions.has("apps.handoff") || !owner.permissions.has("native.execute")) {
      return host.invokeSharedAssistantTool(owner, call, signal, binding);
    }
    const handoff = this.options.handoffArming ?? unavailableHandoffArming;
    // Bind the opaque relay ID to the routed tool so Rust can check the installed declaration.
    // Shared tool names cannot contain a hyphen.
    const invocationId = `${call.name}-${crypto.randomUUID()}`;
    let disarming: Promise<void> | undefined;
    const disarm = () => disarming ??= Promise.resolve().then(() => handoff.disarmAssistantToolHandoff({ pluginId, invocationId }));
    const disarmInBackground = () => { void disarm().catch(() => console.warn(`Shared assistant tool handoff could not be disarmed for "${pluginId}".`)); };
    signal.addEventListener("abort", disarmInBackground, { once: true });
    let completed = false;
    try {
      // The native backup uses the tool's own budget, which includes time waiting for the user.
      // Rust checks the MCP request against its own record of this tool call before arming.
      await untilAborted(signal, () => handoff.armAssistantToolHandoff({
        pluginId, requestId, invocationId, timeoutMs, mcpSessionId: call.sessionId, mcpRequestId
      }));
      check();
      const result = await host.invokeSharedAssistantTool(owner, call, signal, binding, invocationId);
      completed = true;
      return result;
    } finally {
      signal.removeEventListener("abort", disarmInBackground);
      if (completed && !signal.aborted) await untilAborted(signal, disarm);
      else disarmInBackground();
    }
  }

  private async bridge(plugin: Plugin, requestId: string, message: McpBridgeRequest): Promise<void> {
    let response: McpBridgeResponse;
    try {
      const request = this.running(plugin, requestId);
      const session = this.sessions.get(message.sessionId);
      if (session?.requestId !== requestId || session.pluginId !== plugin.id) throw new Error("Unknown MCP session.");
      const params = message.params as Record<string, unknown> | null;
      if (message.method === "cancel") {
        request.cancellations.get(`${message.sessionId}:${message.requestId}`)?.abort();
        return;
      }
      if (message.method === "tools/list") response = { result: { tools: [...await this.listTools(plugin),
        ...structuredClone(session.extraTools),
        ...[...session.sharedTools.values()].flatMap(({ owner, tool }) => this.options.host().getPlugin(owner.manifest.id) === owner
          ? [{ name: tool.name, description: `[${owner.manifest.name}] ${tool.description}`, inputSchema: structuredClone(tool.inputSchema) }]
          : [])] } };
      else if (message.method === "tools/call") {
        const input = { name: params?.name as string, input: params?.arguments ?? {} };
        const callId = `${message.sessionId}:${message.requestId}`;
        const shared = session.sharedTools.get(input.name);
        response = { result: shared || session.extraTools.some(tool => tool.name === input.name)
          ? await this.callExtra(plugin, requestId, message.sessionId, message.requestId, input, callId, shared)
          : await this.call(plugin, requestId, input, callId) };
      }
      else throw new Error(`Unsupported MCP method ${message.method}.`);
    } catch (error) { response = { error: { code: -32000, message: error instanceof Error ? error.message : String(error) } }; }
    try { await this.options.engine.respond(message.sessionId, message.requestId, response); } catch { /* Rust may already have closed or timed out the call. */ }
  }
}
