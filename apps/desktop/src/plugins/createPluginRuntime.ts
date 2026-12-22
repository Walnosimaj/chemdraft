import { buildPluginSelectionSnapshot, pluginHandedDrawing, selectedMoleculeSource } from "./selectionSnapshot";
import { redrawReportStructures, type HandedDrawing } from "./reportStructureGeometry";
import { computePropertiesForPlugin } from "./pluginProperties";
import { PluginRequestLimits, PluginStructureToNameRequestSchema } from "@chemdraft/plugin-api";
import { inspectStructureOffThread } from "../depiction2d/identityClient";
import { createStructureInspection } from "./depiction/structureInspection";
import { measure } from "./depiction/measureRegion";
import { createRenderRegion } from "./depiction/renderRegion";
import { createFigurePlanProviders } from "./figurePlans";
import type { AssistantToolContext } from "../assistant/AssistantToolContext";
import { DesktopToolCalls } from "./toolSessions/transport";
import { ToolSessionController } from "./toolSessions/ToolSessionController";
import { compatibilityTools } from "../assistant/compatibilityToolCatalog";
import { AssistantToolsController, type AssistantToolsControllerOptions } from "../assistant/AssistantToolsController";
import { TauriAssistantMcpEngine, UnsupportedAssistantMcpEngine, type AssistantMcpEngine } from "../assistant/assistantMcpEngine";
import { getAssistantHistoryPort } from "../assistant/historyPort";
import { buildPluginTablePatch } from "./buildPluginTablePatch";
import { buildConnectionPointsPatch } from "./connectionPointEdit";
import { rasterizeSvgNative } from "../nativeRasterExport";
import { nameStructureForPlugin } from "./pluginStructureNaming";
import { StructureNamingController } from "./StructureNamingController";
import { TauriStructureNamingEngine, type StructureNamingEngine } from "./structureNamingEngine";
import { scopedNamingMolecule, type NamingCanonicalizer } from "./pluginStructureNaming";
import type { ChemDraftDocument, MoleculeObject } from "@chemdraft/chem-core";
import type {
  AppliedPatchReceipt,
  PluginActiveDocumentChanged,
  PluginIsotopeEnvelopeRequest,
  PluginIsotopeEnvelopeResult,
  PluginNameToStructureRequest,
  PluginCommandContext,
  PluginCommandInput,
  PluginOverlayTranscriptEntry,
  PluginPanelReport,
  PluginNameToStructureResult,
  PluginStructureFromSmilesRequest,
  PluginStructureFromSmilesResult,
  PluginManifest,
  PluginPermission,
  PluginSelectionSnapshot,
  PluginStorage,
  PluginToolsetContribution
} from "@chemdraft/plugin-api";
import {
  PluginHost,
  resolveObjectOnPage,
  resolveScopedObject,
  validateTrustedPluginManifest,
  type CommandDefinition,
  type CommandRegistry,
  type PluginPatchApplicationRequest,
  type AppHandoffMenuInvocation,
  type PluginAppHandoffTransport,
  type PluginHostOptions,
  type RegisterPluginOptions
} from "@chemdraft/plugin-host";

import type { RegisteredCanvasOverlay } from "./types";
import type { CanvasOverlayContentSection, CanvasOverlayDraftRestore } from "./pluginCanvasOverlayControls";

import { PLUGIN_COMMAND_WITHOUT_HANDLER, type DesktopToolsetDefinition } from "../toolsets";
import { PluginPanelController } from "./PluginPanelController";
import { PluginPromptTextController } from "./PluginPromptTextController";
import { createDefaultImageSourceRegistry, type ImageSourceRegistry } from "./ImageSourceProvider";
import { PluginImageRequestController } from "./PluginImageRequestController";
import { StructureRecognitionController } from "./StructureRecognitionController";
import {
  TauriStructureRecognitionEngine,
  UnsupportedStructureRecognitionEngine,
  type StructureRecognitionEngine
} from "./structureRecognitionEngine";
import { preparePluginStructureRecognition, type RecognitionStructureValidator } from "./pluginStructureRecognition";
import { isTauriHost } from "./pluginStagingFs";
import { appHandoffRefusal, appHandoffResultStatus, createTauriAppHandoffTransport, type AppHandoffTransportStatus } from "../appHandoff/transport";
import { nativeAppHandoffConsents, type AppHandoffConsents } from "../appHandoff/consents";
import { armAssistantToolHandoff, disarmAssistantRequestHandoffs, disarmAssistantToolHandoff } from "../appHandoff/assistantInvocation";
import type { InstalledPluginRecord } from "./installedPluginStore";
import { ExternalToolsController } from "../externalTools/ExternalToolsController";
import { TauriExternalToolsEngine, UnsupportedExternalToolsEngine, type ExternalToolsEngine } from "../externalTools/externalToolsEngine";
import {
  computeIsotopeEnvelopeForPlugin,
  nameToStructureForPlugin,
  createChemistry3dProviders,
  structureFromSmilesForPlugin
} from "./pluginChemistry";
import { chemistry3dReplyLogRequestedFromWindow } from "../chemistry3d/client";
import { handoffGraphForPlugin, suggestConnectionPointsForPlugin } from "./handoffGraph";
import { configureChemistry3dReplyLogger } from "./PluginWorkerBridge";
import { createPluginSetupStore, createTauriSetupAppChooser, pluginSetupCommandId } from "./pluginSetup";

/** Serves an isotope envelope to a plugin holding `chemistry.compute`. */
export type DesktopIsotopeEnvelopeProvider = (
  request: PluginIsotopeEnvelopeRequest
) => Promise<PluginIsotopeEnvelopeResult>;

/** Serves name → structure to a plugin holding `chemistry.compute`. */
export type DesktopNameToStructureProvider = (
  request: PluginNameToStructureRequest
) => Promise<PluginNameToStructureResult>;

/** Lays a SMILES out as a document object for a plugin holding `chemistry.compute`. */
export type DesktopStructureFromSmilesProvider = (
  request: PluginStructureFromSmilesRequest
) => Promise<PluginStructureFromSmilesResult>;

export interface AppHandoffMenuFeedback {
  pending: number;
  confirmed?: string;
  problems: Map<Parameters<PluginAppHandoffTransport>[1], Exclude<AppHandoffTransportStatus, { kind: "success" | "confirmed" }>>;
  /**
   * The file formats (handoff extensions) this command asked the host to hand off, through
   * `apps.sendFile` or the input of `apps.runCompanion`. Absent until the first such call.
   */
  sentExtensions?: Set<string>;
}

/**
 * Handoff formats that carry a molfile connection table. The selection snapshot hands plugins its
 * structure as a V2000 molfile, and every warning the snapshot collects describes that molfile (an X
 * written as an R-group placeholder, a label that is not an element). They are true of a handoff
 * only when it sends a molfile: a plugin that builds a CIF or XYZ from the 3D route never sent the
 * molfile, so its warnings would describe a file the target app did not receive.
 */
const molfileHandoffExtensions: ReadonlySet<string> = new Set(["mol", "sdf"]);

/** Whether the selection's molfile warnings describe what this handoff command sent. */
export function appHandoffSentMolfile(feedback: AppHandoffMenuFeedback): boolean {
  return [...feedback.sentExtensions ?? []].some(extension => molfileHandoffExtensions.has(extension));
}

/** The extension a handoff request names, read defensively: the request is the plugin's, unvalidated. */
function appHandoffRequestExtension(method: Parameters<PluginAppHandoffTransport>[1], request: unknown): string | undefined {
  if (request === null || typeof request !== "object") return undefined;
  const source = method === "sendFile" ? request as { extension?: unknown }
    : method === "runCompanion" ? (request as { input?: { extension?: unknown } | null }).input : undefined;
  const extension = source !== null && typeof source === "object" ? source.extension : undefined;
  return typeof extension === "string" ? extension : undefined;
}

export function appHandoffFeedbackMessages(feedback: AppHandoffMenuFeedback): string[] {
  const messages = Array.from(feedback.problems.values(), ({ message }) => message);
  if (feedback.confirmed) messages.unshift(feedback.confirmed);
  return messages;
}

function freezeOverlayContent(sections: CanvasOverlayContentSection[]): readonly CanvasOverlayContentSection[] {
  const snapshot = structuredClone(sections);
  const freeze = (value: unknown): void => {
    if (value === null || typeof value !== "object") return;
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  };
  freeze(snapshot);
  return snapshot;
}

export interface DesktopPluginRuntimeOptions {
  chooseSetupApp?: PluginHostOptions["chooseSetupApp"];
  setupStore?: PluginHostOptions["setupStore"];
  appHandoffProvenance?: PluginHostOptions["appHandoffProvenance"];
  appHandoffTransport?: PluginHostOptions["appHandoffTransport"];
  assistantHandoffArming?: AssistantToolsControllerOptions["handoffArming"];
  appHandoffConsents?: AppHandoffConsents;
  readAppHandoffRecord?: (pluginId: string, version: string) => Promise<InstalledPluginRecord | undefined>;
  onAppHandoffStatus?: (message: string, feedback?: AppHandoffMenuFeedback, replaceOwnStatus?: boolean) => void;
  /** Optional injection seam; default providers use the existing in-process conformer worker. */
  chemistry3d?: import("../chemistry3d/client").Chemistry3dProviders;
  /** Reads the current active document. Called on demand; must reflect the latest state. */
  getActiveDocument: () => ChemDraftDocument | undefined;
  /**
   * Identifies the working document so a plugin's `documents.applyPatch` lands only in the document its
   * command was invoked on (see `PluginHostOptions.getActiveDocumentKey`). It must stay the same across
   * edits and undo and change on File > New/Open or a switch to another document. The embedding window
   * knows that best — e.g. a counter it bumps whenever it replaces the document history rather than
   * pushing onto it. Without one, the runtime falls back to {@link documentIdentityKey}.
   */
  getActiveDocumentKey?: () => string | undefined;
  /** True while the user types an atom label in this window: every plugin, request, assistant and
   *  proposal write is refused at once (`PluginHostOptions.atomLabelEditBlocksWrite`). */
  atomLabelEditBlocksWrite?: PluginHostOptions["atomLabelEditBlocksWrite"];
  /** Shows such a refusal on the status line. */
  onWriteRefused?: PluginHostOptions["onWriteRefused"];
  captureRequestDocument?: PluginHostOptions["captureRequestDocument"];
  openRequestHistory?: PluginHostOptions["openRequestHistory"];
  requestPageSpace?: PluginHostOptions["requestPageSpace"];
  /** Desktop tab ownership, captured when a command starts even if its proposal arrives later. */
  getActiveDocumentTab?: () => Pick<ProposalDocumentTab, "id">;
  /** Reads a background tab when a command creates a proposal after a tab switch. */
  getDocumentForTab?: (tabId: string) => ChemDraftDocument | undefined;
  /** Reads the latest title of an open tab at display time. */
  getDocumentTabTitle?: (tabId: string) => string | undefined;
  /**
   * Builds an immutable selection snapshot from current desktop state. `warnings` is the collector of
   * the command invocation that asked (see {@link DesktopPluginRuntime.invokeCommand}); it is
   * undefined for a read made outside one, which should stay silent.
   */
  getSelection?: (warnings?: string[]) => PluginSelectionSnapshot | undefined;
  captureSelection?: (document: ChemDraftDocument) => {
    objectIds: readonly string[];
    read: (live: ChemDraftDocument, pages: ReadonlyMap<string, string>, warnings?: string[]) => PluginSelectionSnapshot;
  };
  /**
   * The app's stable CommandRegistry (see commands/coreCommandRegistrar). When supplied, plugin
   * commands register into the SAME registry core commands live in, so one `host.invokeCommand`
   * dispatches both — with the plugin's permission context when the command is plugin-owned.
   * Defaults to a host-private registry (tests, headless use).
   */
  commandRegistry?: CommandRegistry;
  /** Storage backend factory (the desktop passes the disk-backed one); defaults to in-memory. */
  createStorage?: (pluginId: string) => PluginStorage;
  /** Fired whenever the proposed-patch queue changes (new, accepted, rejected). */
  onProposedPatchesChanged?: () => void;
  /** Commits a command-scoped `document.write` patch through the desktop document/history path. */
  applyDocumentPatch?: (
    request: PluginPatchApplicationRequest
  ) => AppliedPatchReceipt | Promise<AppliedPatchReceipt>;
  /** Desktop routes every report straight to its native window; web keeps the in-app fallback. */
  defaultPanelSurface?: "inApp" | "window";
  /**
   * Serves `chemistry.compute`. Defaults to the real engine-backed implementation; injectable so tests
   * can drive the capability without standing up an analysis worker. Passing `null` withholds it, which
   * is how a host with no engines is modelled — the plugin then sees no `chemistry` API at all.
   */
  computeIsotopeEnvelope?: DesktopIsotopeEnvelopeProvider | null;
  /** Serves name → structure under the same permission and the same null-withholds rule. */
  convertNameToStructure?: DesktopNameToStructureProvider | null;
  /** Serves 2D layout under the same permission and the same null-withholds rule. */
  buildStructureFromSmiles?: DesktopStructureFromSmilesProvider | null;
  /** Image-provider registry; injectable for tests and future platform/provider additions. */
  imageSourceRegistry?: ImageSourceRegistry;
  /** Local OCSR engine port; injectable for tests and future platform engines. */
  structureRecognitionEngine?: StructureRecognitionEngine;
  structureNamingEngine?: StructureNamingEngine;
  /** Native external-tools boundary; injectable so runtime tests do not require Tauri IPC. */
  externalToolsEngine?: ExternalToolsEngine;
  assistantMcpEngine?: AssistantMcpEngine;
  assistantContext?: AssistantToolsControllerOptions["createContext"];
  assistantTransactions?: AssistantToolsControllerOptions["transactions"];
  runAssistantWrite?: AssistantToolsControllerOptions["runWrite"];
  getAssistantViewportRect?: AssistantToolContext["getViewportRect"];
  getAssistantDocument?: AssistantToolsControllerOptions["readDocument"];
  namingCanonicalizer?: NamingCanonicalizer;
  /** Chemistry validation seam used after recognition and before a proposal is built. */
  recognitionStructureValidator?: RecognitionStructureValidator;
  /** Injectable clock (tests pass a fixed value); defaults to wall-clock. */
  now?: () => Date | string;
}

/**
 * Manifest permissions that exist in the SDK but do not yet have a safe desktop capability broker.
 *
 * In particular, installed workers run under a CSP that blocks arbitrary external egress. Claiming
 * `network.fetch` in a manifest therefore cannot truthfully make that capability available yet. Keep
 * the permission name reserved for the future broker, but fail closed instead of reporting a grant the
 * worker cannot use.
 */
export const unavailableDesktopPluginPermissions = ["network.fetch"] as const satisfies readonly PluginPermission[];

export function getUnavailableDesktopPluginPermissions(
  manifest: Pick<PluginManifest, "permissions">
): PluginPermission[] {
  const unavailable = new Set<PluginPermission>(unavailableDesktopPluginPermissions);
  return manifest.permissions.filter((permission) => unavailable.has(permission));
}

function assertDesktopPluginPermissionsAvailable(manifest: PluginManifest): void {
  const unavailable = getUnavailableDesktopPluginPermissions(manifest);
  if (unavailable.length > 0) {
    throw new Error(
      `Plugin "${manifest.id}" declares ${unavailable.join(", ")}, but ${
        unavailable.length === 1 ? "that permission is" : "those permissions are"
      } reserved and unavailable in this ChemDraft build.`
    );
  }
}

/**
 * The persistent desktop plugin runtime: one {@link PluginHost}, the panel controller that renders
 * its reports, and the toolset-contribution stage that turns `contributes.toolsets` into desktop
 * toolbar definitions. Create it once (see `usePluginRuntime`) and feed current document/selection
 * through the provider callbacks — never rebuild it when the document, selection, page, viewport, or
 * undo history changes.
 *
 * All desktop registration paths (bundled, installed, fixture) go through {@link registerPlugin} /
 * {@link unregisterPlugin} rather than the host directly, so toolset provenance stays accurate and
 * a bad contribution rolls the whole plugin back no matter how it arrived.
 */
export interface DesktopPluginRuntime {
  host: PluginHost;
  panels: PluginPanelController;
  prompts: PluginPromptTextController;
  images: PluginImageRequestController;
  recognition: StructureRecognitionController;
  naming: StructureNamingController;
  externalTools: ExternalToolsController;
  appHandoffConsents?: AppHandoffConsents;
  assistant: AssistantToolsController;
  notifyActiveDocumentChanged(documentKey: string | null): void;
  proposalDocumentTab(proposalId: string): ProposalDocumentTab | undefined;
  /** Retain the final title while pending proposals or running commands reference a closed tab. */
  closeProposalDocumentTab(tabId: string, title: string): void;
  /**
   * Register a plugin and stage its toolset contributions: `ui.toolbar` is enforced before any
   * toolbar surface exists, duplicate toolset ids across plugins are rejected, and any failure
   * unregisters the whole plugin so half-registered state can never leak into the catalog.
   * Provenance is tracked by explicit maps, never by sniffing id prefixes.
   */
  registerPlugin(candidate: unknown, options?: RegisterPluginOptions, record?: InstalledPluginRecord): PluginManifest;
  /** Replace one registration transactionally; if the new contribution fails, restore the prior one. */
  replacePlugin(pluginId: string, candidate: unknown, options?: RegisterPluginOptions, record?: InstalledPluginRecord): PluginManifest;
  unregisterPlugin(pluginId: string): void;
  /**
   * Invoke a command through the host. `selectionWarnings` collects what the snapshot could not carry
   * faithfully for the selection reads THIS invocation makes, and only those: another plugin reading
   * the selection meanwhile, or this one reading it after its own patch changed the document, can
   * neither add to it nor take from it.
   */
  invokeCommand(commandId: string, options?: { selectionWarnings?: string[]; input?: PluginCommandInput; signal?: AbortSignal }): Promise<unknown>;
  invokeAppHandoffMenuCommand(invocation: AppHandoffMenuInvocation, selectionWarnings?: string[], feedback?: AppHandoffMenuFeedback): Promise<unknown>;
  listCanvasOverlays(): RegisteredCanvasOverlay[];
  getCanvasOverlayStatuses(): ReadonlyMap<string, string>;
  /** Subscribe to status-only overlay updates without invalidating plugin contributions/toolsets. */
  subscribeCanvasOverlayStatus(listener: () => void): () => void;
  getCanvasOverlayTranscripts(): ReadonlyMap<string, readonly PluginOverlayTranscriptEntry[]>;
  subscribeCanvasOverlayTranscript(listener: () => void): () => void;
  getCanvasOverlayContents(): ReadonlyMap<string, readonly CanvasOverlayContentSection[]>;
  getCanvasOverlayDraftRestore(overlayId: string): CanvasOverlayDraftRestore | undefined;
  /** Consume a specific restore, or drop any pending restore on user input. */
  clearCanvasOverlayDraftRestore(overlayId: string, expected?: CanvasOverlayDraftRestore): boolean;
  subscribeCanvasOverlayContent(listener: () => void): () => void;
  getCanvasOverlayOpenRequests(): ReadonlyMap<string, { readonly focus: boolean }>;
  subscribeCanvasOverlayOpen(listener: () => void): () => void;
  listPluginToolsets(): DesktopToolsetDefinition[];
  listPluginCommandsWithHandlers(): CommandDefinition[];
  pluginIdForToolset(toolsetId: string): string | undefined;
  /** Notified when plugin contributions change. Returns unsubscribe. */
  onDidChange(listener: () => void): () => void;
}

export interface ProposalDocumentTab {
  id: string;
  title: string;
}

export function createPluginRuntime(options: DesktopPluginRuntimeOptions): DesktopPluginRuntime {
  configureChemistry3dReplyLogger(
    chemistry3dReplyLogRequestedFromWindow() ? reply => console.info("[chemistry3d reply]", reply) : undefined
  );
  const chemistry3d = options.chemistry3d ?? createChemistry3dProviders();
  const now = options.now ?? (() => new Date());
  const envelopeProvider =
    options.computeIsotopeEnvelope === undefined ? computeIsotopeEnvelopeForPlugin : options.computeIsotopeEnvelope;
  const nameProvider =
    options.convertNameToStructure === undefined ? nameToStructureForPlugin : options.convertNameToStructure;
  // Bound to the runtime's own document getter: layout needs the page it is being placed on, and a
  // plugin must not be able to name a different document than the one the host is showing.
  let structureSignal: AbortSignal | undefined;
  const structureProvider =
    options.buildStructureFromSmiles === undefined
      ? (request: PluginStructureFromSmilesRequest) =>
          structureFromSmilesForPlugin(request, options.getActiveDocument, structureSignal)
      : options.buildStructureFromSmiles;
  const nowIso = (): string => {
    const value = now();
    return typeof value === "string" ? value : value.toISOString();
  };

  // The host and controller reference each other: the host forwards validated reports to the
  // controller, and the controller reads manifests back off the host. Close the loop with a
  // late-bound reference so neither construction depends on the other existing first.
  let controller: PluginPanelController | undefined;
  const activeDocumentKey = () => options.getActiveDocumentKey?.() ?? documentIdentityKey(options.getActiveDocument());
  const prompts = new PluginPromptTextController(activeDocumentKey);
  const images = new PluginImageRequestController(
    options.imageSourceRegistry ?? createDefaultImageSourceRegistry()
  );
  const recognitionEngine =
    options.structureRecognitionEngine ??
    (isTauriHost() ? new TauriStructureRecognitionEngine() : new UnsupportedStructureRecognitionEngine());
  // The prepared result carries `hostReview` (the agreement-capped tier). The controller returns that
  // same object to `recognizeStructure` below, and the plugin host keeps the review with the
  // recognition and strips it before the plugin sees the result.
  const recognition = new StructureRecognitionController(recognitionEngine, (outcome, image) =>
    options.recognitionStructureValidator
      ? preparePluginStructureRecognition(
          outcome,
          image,
          options.getActiveDocument(),
          options.recognitionStructureValidator
        )
      : preparePluginStructureRecognition(outcome, image, options.getActiveDocument())
  );
  // Selection warnings are scoped to the invocation, not guessed from which snapshot or document a
  // read touched. The host builds an invocation's context synchronously inside `invokeCommand`
  // (registry → handler wrapper → `createCommandContext`, no await between), so a collector armed
  // around that call is claimed by exactly that invocation's context. Its selection API then hands the
  // collector to the snapshot builder for the synchronous span of each read, and nothing else can.
  const naming = new StructureNamingController(options.structureNamingEngine ?? new TauriStructureNamingEngine(), options.namingCanonicalizer);
  const externalTools = new ExternalToolsController(options.externalToolsEngine ?? (isTauriHost() ? new TauriExternalToolsEngine() : new UnsupportedExternalToolsEngine()));
  const createContext: AssistantToolsControllerOptions["createContext"] = options.assistantContext ?? (({ getDocument }) => ({
    getViewportRect: options.getAssistantViewportRect ?? (tabId => getAssistantHistoryPort().getViewportRect?.(tabId)),
    now: options.now ?? (() => new Date()),
    render: (svg, settings) => rasterizeSvgNative(svg, "png", settings),
    chemistry: {
      nameToStructure: request => nameProvider ? nameProvider(request) : Promise.resolve({ available: false, reason: "Name-to-structure engine unavailable." }),
      structureFromSmiles: request => options.buildStructureFromSmiles === null ?
        Promise.resolve({ available: false, reason: "Structure layout engine unavailable." }) :
        options.buildStructureFromSmiles ? options.buildStructureFromSmiles(request) : structureFromSmilesForPlugin(request, getDocument),
      inspectStructure: inspectStructureOffThread,
      structureToName: async (request, pageId) => {
        const engine = options.structureNamingEngine ?? new TauriStructureNamingEngine();
        const status = await engine.status();
        if (status.state === "unsupported") return { status: "unsupported", reason: status.detail ?? "This computer cannot run the naming engine." };
        if (status.state !== "installed") return { status: "engineNotInstalled" };
        const document = getDocument();
        // By page and id: an id that also names an object on another page never resolves to it.
        const molecule = !document ? undefined : pageId !== undefined ? resolveObjectOnPage(document, pageId, request.objectId)?.object
          : resolveScopedObject(document, request.objectId).object;
        if (!molecule || molecule.type !== "molecule") throw new Error("The requested molecule is unavailable.");
        return nameStructureForPlugin(molecule, engine, status, options.namingCanonicalizer);
      }
    }
  }));
  const engine = options.assistantMcpEngine ?? (isTauriHost() ? new TauriAssistantMcpEngine() : new UnsupportedAssistantMcpEngine());
  const calls = new DesktopToolCalls();
  const toolSessions = options.assistantMcpEngine || isTauriHost()
    ? new ToolSessionController(engine, compatibilityTools(createContext, !!options.requestPageSpace), calls) : undefined;
  const assistant = new AssistantToolsController({
    host: (): PluginHost => host,
    engine, calls, createContext,
    handoffArming: options.assistantHandoffArming ?? (isTauriHost()
      ? { armAssistantToolHandoff, disarmAssistantRequestHandoffs, disarmAssistantToolHandoff } : undefined),
    getActiveTabId: () => options.getActiveDocumentTab?.().id,
    getSelectionIds: () => options.getActiveDocument()?.selection.objectIds ?? [],
    captureSelection: options.captureSelection,
    runWrite: options.runAssistantWrite ?? (apply => {
      const port = getAssistantHistoryPort();
      if (!port.runWrite) throw new Error("The document window provides no assistant write gate.");
      return port.runWrite(apply);
    }),
    readDocument: options.getAssistantDocument ?? (tabId => getAssistantHistoryPort().read(tabId)),
    // The same per-tab document identity public requests use, so a legacy request never follows its
    // tab into a replaced document.
    captureDocument: options.captureRequestDocument,
    transactions: options.assistantTransactions,
  });
  const commandInvocations = new Map<symbol, { pluginId: string; stop: AbortController }>();
  let commandFrame: symbol[] | undefined;
  let armedSelectionWarnings: string[] | undefined;
  const proposalTabs = new Map<string, string>();
  const closedTabTitles = new Map<string, string>();
  const runningTabCommands = new Map<string, number>();
  const pruneClosedTabTitles = () => {
    const pendingTabs = new Set(proposalTabs.values());
    for (const id of closedTabTitles.keys()) {
      if (!pendingTabs.has(id) && !runningTabCommands.has(id)) closedTabTitles.delete(id);
    }
  };
  let proposingTabId: string | undefined;
  const commandDocument = () => ({
    tabId: options.getActiveDocumentTab?.().id,
    key: options.getActiveDocumentKey?.() ?? documentIdentityKey(options.getActiveDocument())
  });
  let nativeIdentity: PluginCommandContext["host"];
  let nativeIdentityReady = isTauriHost() ? new Promise<void>(resolve => {
    const timer = setTimeout(resolve, 250);
    void import("@tauri-apps/api/app").then(({ getVersion }) => getVersion())
      .then(version => {
        if (version) nativeIdentity = Object.freeze({ name: "ChemDraft", version });
      }, () => undefined)
      .finally(() => {
        clearTimeout(timer);
        resolve();
      });
  }).then(() => {
    nativeIdentityReady = undefined;
  }) : undefined;
  // The drawing each plugin's latest selection read named, so its linkedFigure report can be drawn on
  // the positions the user drew (reportStructureGeometry.ts). One pending read per plugin; a report
  // for a panel that matches it moves that molecule to the panel, one drawing per open panel. A
  // matching pending read is newer and wins over the panel's own drawing (moving atoms keeps the
  // fingerprint); a later report for the panel reuses the panel's drawing only while no pending read
  // matches and its source still matches. References and plain geometry, no history. A panel's
  // drawing is dropped when it closes; the pending read is dropped when any panel of the plugin
  // closes while none of its commands is running, when the plugin is unregistered, or when the
  // molecule's tab closes.
  interface RememberedDrawing {
    objectId: string;
    sourceFingerprint: string;
    tabId?: string;
    source?: { molecule: MoleculeObject; structure: string };
    drawing?: HandedDrawing;
  }
  const pendingDrawings = new Map<string, RememberedDrawing[]>();
  const panelDrawings = new Map<string, Map<string, RememberedDrawing>>();
  const rememberSelectionDrawings = (pluginId: string, snapshot: PluginSelectionSnapshot,
    documents: readonly { document: ChemDraftDocument | undefined; tabId?: string }[]) => {
    const remembered: RememberedDrawing[] = [];
    for (const entry of snapshot.molecules) {
      if (entry.structureFormat !== "molfile-v2000") continue;
      for (const { document, tabId } of documents) {
        // Only a molecule that still has the fingerprint the snapshot gave it is the one the plugin read.
        const molecule = document && selectedMoleculeSource(document, entry);
        if (!molecule) continue;
        remembered.push({ objectId: entry.objectId, sourceFingerprint: entry.sourceFingerprint, tabId,
          source: { molecule, structure: entry.structure } });
        break;
      }
    }
    if (remembered.length > 0) pendingDrawings.set(pluginId, remembered);
    else pendingDrawings.delete(pluginId);
  };
  const forgetPanelDrawing = (pluginId: string, panelId: string) => {
    const panels = panelDrawings.get(pluginId);
    panels?.delete(panelId);
    if (panels?.size === 0) panelDrawings.delete(pluginId);
  };
  /** The report on the drawn positions when its source is the panel's or a pending drawing and that is proven. */
  const withDrawnGeometry = (pluginId: string, panelId: string, report: PluginPanelReport): PluginPanelReport => {
    try {
      const source = report.source;
      if (!source || !report.sections.some(section => section.kind === "linkedFigure" && section.structure)) return report;
      const matches = (candidate: RememberedDrawing) =>
        candidate.sourceFingerprint === source.sourceFingerprint && candidate.objectId === source.objectId;
      const own = panelDrawings.get(pluginId)?.get(panelId);
      // A matching pending read is newer than the panel's drawing; when it cannot be proven, the
      // plugin's own picture is shown, never the panel's older drawing.
      const entry = pendingDrawings.get(pluginId)?.find(matches) ?? (own && matches(own) ? own : undefined);
      if (!entry) return report;
      if (entry.source) {
        entry.drawing = pluginHandedDrawing(entry.source.molecule, entry.source.structure);
        entry.source = undefined;
      }
      const redrawn = entry.drawing && redrawReportStructures(report, entry.drawing);
      if (!redrawn) return report;
      if (entry !== own) {
        // The matched read now belongs to this panel alone.
        pendingDrawings.delete(pluginId);
        const panels = panelDrawings.get(pluginId) ?? new Map<string, RememberedDrawing>();
        panels.set(panelId, entry);
        panelDrawings.set(pluginId, panels);
      }
      return redrawn;
    } catch {
      return report;
    }
  };
  class DesktopPluginHost extends PluginHost {
    override async invokeCommand<Result = unknown>(commandId: string, invokeOptions?: Parameters<PluginHost["invokeCommand"]>[1]): Promise<Result> {
      return this.withInvocationFrame(() => super.invokeCommand<Result>(commandId, invokeOptions), invokeOptions?.signal);
    }

    override async invokeAppHandoffMenuCommand<Result = unknown>(invocation: AppHandoffMenuInvocation): Promise<Result> {
      return this.withInvocationFrame(() => super.invokeAppHandoffMenuCommand<Result>(invocation));
    }

    override async invokeAssistantTool(...args: Parameters<PluginHost["invokeAssistantTool"]>) {
      return this.withInvocationFrame(() => super.invokeAssistantTool(...args), args[2]);
    }

    override async invokeSharedAssistantTool(...args: Parameters<PluginHost["invokeSharedAssistantTool"]>) {
      return this.withInvocationFrame(() => super.invokeSharedAssistantTool(...args), args[2]);
    }

    override async invokeRequestTool(...args: Parameters<PluginHost["invokeRequestTool"]>) {
      return this.withInvocationFrame(() => super.invokeRequestTool(...args), args[4]);
    }

    private async withInvocationFrame<Result>(run: () => Promise<Result>, signal?: AbortSignal): Promise<Result> {
      const tabId = options.getActiveDocumentTab?.().id;
      if (tabId) runningTabCommands.set(tabId, (runningTabCommands.get(tabId) ?? 0) + 1);
      const tokens: symbol[] = [];
      const previousFrame = commandFrame;
      commandFrame = tokens;
      const cancel = () => { for (const token of tokens) commandInvocations.get(token)?.stop.abort(); };
      signal?.addEventListener("abort", cancel, { once: true });
      try {
        let call: Promise<Result>;
        try { call = run(); } finally { commandFrame = previousFrame; }
        return await call;
      } finally {
        signal?.removeEventListener("abort", cancel);
        for (const token of tokens) { commandInvocations.get(token)?.stop.abort(); commandInvocations.delete(token); }
        if (tabId) {
          const remaining = (runningTabCommands.get(tabId) ?? 1) - 1;
          if (remaining > 0) runningTabCommands.set(tabId, remaining);
          else runningTabCommands.delete(tabId);
        }
        pruneClosedTabTitles();
      }
    }

    override unregisterPlugin(pluginId: string): void {
      for (const [token, invocation] of commandInvocations) {
        if (invocation.pluginId === pluginId) { invocation.stop.abort(); commandInvocations.delete(token); }
      }
      pendingDrawings.delete(pluginId);
      panelDrawings.delete(pluginId);
      super.unregisterPlugin(pluginId);
    }

    override notifyPanelClosed(pluginId: string, panelId: string): void {
      forgetPanelDrawing(pluginId, panelId);
      // A running command of this plugin may still report about its read (and that report may close
      // this panel by replacing it in-app); otherwise the read is dropped.
      if (![...commandInvocations.values()].some(invocation => invocation.pluginId === pluginId)) pendingDrawings.delete(pluginId);
      super.notifyPanelClosed(pluginId, panelId);
    }

    protected override captureCommandContext() {
      const collector = armedSelectionWarnings;
      armedSelectionWarnings = undefined;
      const frame = commandFrame;
      const document = commandDocument();
      return (pluginId: string, token: symbol, input?: PluginCommandInput) => {
        if (frame) {
          frame.push(token);
          commandInvocations.set(token, { pluginId, stop: new AbortController() });
        }
        const build = () => this.createCommandContext(pluginId, token, input, collector, document);
        return nativeIdentityReady ? nativeIdentityReady.then(build) : build();
      };
    }

    override createCommandContext(pluginId: string, invocationToken?: symbol, input?: PluginCommandInput,
      selectionWarnings?: string[], document = commandDocument()): PluginCommandContext {
      const context = super.createCommandContext(pluginId, invocationToken, input, selectionWarnings);
      if (nativeIdentity) context.host = nativeIdentity;
      const commandSignal = invocationToken ? commandInvocations.get(invocationToken)?.stop.signal : undefined;
      // The host validates permissions and parses synchronously before calling the provider.
      // Arm only that synchronous span, so concurrent commands retain independent signals.
      const withStructureSignal = <T,>(call: () => T): T => {
        const previous = structureSignal;
        structureSignal = commandSignal;
        try { return call(); } finally { structureSignal = previous; }
      };
      if (context.chemistry?.structureFromSmiles) {
        const build = context.chemistry.structureFromSmiles;
        context.chemistry.structureFromSmiles = request => withStructureSignal(() => build(request));
      }
      const permissions = ["chemistry.compute", "native.execute", "selection.read"] as const;
      if (context.chemistry && (isTauriHost() || options.structureNamingEngine) && permissions.every(permission => this.hasPermission(pluginId, permission))) {
        context.chemistry.structureToName = async request => {
          for (const permission of permissions) this.requirePermission(pluginId, permission);
          const invocation = invocationToken ? commandInvocations.get(invocationToken) : undefined;
          if (!invocation || invocation.pluginId !== pluginId || invocation.stop.signal.aborted) throw new Error("Structure naming is available only during this plugin command invocation.");
          const parsed = PluginStructureToNameRequestSchema.parse(request);
          const bound = this.commandRequestDocument(pluginId, invocationToken);
          if (!bound && document.key !== commandDocument().key) throw new Error("The active document changed during the naming command.");
          const pinned = bound?.read();
          const molecule = scopedNamingMolecule(bound ? pinned : options.getActiveDocument(),
            bound ? pinned && buildPluginSelectionSnapshot(pinned) : options.getSelection?.(), parsed.objectId);
          const manifest = this.listPlugins().find(plugin => plugin.id === pluginId)!;
          return naming.name(manifest, molecule, invocation.stop.signal);
        };
      }
      if (context.selection) {
        const getSelection = context.selection.getSelection;
        context.selection.getSelection = async () => {
          const snapshot = await getSelection();
          try {
            const bound = this.commandRequestDocument(pluginId, invocationToken);
            const activeTabId = options.getActiveDocumentTab?.().id;
            // A request-bound read is of the bound document instance, in its own tab.
            rememberSelectionDrawings(pluginId, snapshot, bound ? [{ document: bound.read(), tabId: bound.tabId }] : [
              { document: options.getActiveDocument(), tabId: activeTabId },
              ...(document.tabId !== undefined && document.tabId !== activeTabId
                ? [{ document: options.getDocumentForTab?.(document.tabId), tabId: document.tabId }] : [])
            ]);
          } catch {
            pendingDrawings.delete(pluginId);
          }
          return snapshot;
        };
      }
      const proposePatch = context.documents.proposePatch;
      context.documents.proposePatch = (proposal) => {
        // The host enqueues synchronously before returning its promise. Scope the queue notification
        // to this context, so concurrent commands and late results retain their own source tab.
        const previous = proposingTabId;
        proposingTabId = document.tabId;
        try {
          return proposePatch(proposal);
        } finally {
          proposingTabId = previous;
        }
      };
      return context;
    }

    protected override observeAppHandoffCall(
      invocation: AppHandoffMenuInvocation, method: Parameters<PluginAppHandoffTransport>[1],
      request: Parameters<PluginAppHandoffTransport>[2], result: Promise<unknown>
    ): void {
      const feedback = handoffFeedback.get(invocation);
      const previousProblem = feedback?.problems.get(method);
      if (feedback) feedback.pending++;
      const extension = feedback && appHandoffRequestExtension(method, request);
      if (feedback && extension) (feedback.sentExtensions ??= new Set()).add(extension);
      const report = (status?: AppHandoffTransportStatus) => {
        if (feedback) feedback.pending--;
        if (handoffFeedback.get(invocation) !== feedback) return;
        if (!status) return;
        let clearedRefusal = false;
        if (status.kind === "success" || status.kind === "confirmed") {
          if (feedback && status.kind === "confirmed") feedback.confirmed = status.message;
          // A retry must have started after the refusal it clears.
          if (previousProblem?.kind === "refused" && feedback?.problems.get(method) === previousProblem) {
            clearedRefusal = feedback.problems.delete(method);
          }
        } else {
          feedback?.problems.set(method, status);
        }
        if (feedback && (status.message || clearedRefusal)) {
          options.onAppHandoffStatus?.(appHandoffFeedbackMessages(feedback).join("\n"), feedback,
            clearedRefusal && !status.message);
        } else if (status.message) {
          options.onAppHandoffStatus?.(status.message);
        }
      };
      void result.then(value => report(appHandoffResultStatus(method, request, value)),
        (error: unknown) => report(appHandoffRefusal(error)))
        .catch(() => { /* Feedback must not affect the capability's settlement. */ });
    }
  }
  const canvasOverlayStatuses = new Map<string, string>();
  const canvasOverlayTranscripts = new Map<string, readonly PluginOverlayTranscriptEntry[]>();
  const canvasOverlayContents = new Map<string, readonly CanvasOverlayContentSection[]>();
  const canvasOverlayDraftRestores = new Map<string, CanvasOverlayDraftRestore>();
  const canvasOverlayContentListeners = new Set<() => void>();
  const notifyCanvasOverlayContent = () => canvasOverlayContentListeners.forEach(listener => listener());
  const canvasOverlayOpenRequests = new Map<string, { readonly focus: boolean }>();
  const canvasOverlayOpenListeners = new Set<() => void>();
  const notifyCanvasOverlayOpen = () => canvasOverlayOpenListeners.forEach(listener => listener());
  const canvasOverlayTranscriptListeners = new Set<() => void>();
  const notifyCanvasOverlayTranscript = () => canvasOverlayTranscriptListeners.forEach(listener => listener());
  const listeners = new Set<() => void>();
  const canvasOverlayStatusListeners = new Set<() => void>();
  const notify = () => listeners.forEach((listener) => listener());
  const notifyCanvasOverlayStatus = () => canvasOverlayStatusListeners.forEach((listener) => listener());
  const readSelection = options.getSelection;
  let registeringRecord: InstalledPluginRecord | undefined;
  const handoffTransport = options.appHandoffTransport ?? (isTauriHost() ? createTauriAppHandoffTransport() : undefined);
  const handoffFeedback = new WeakMap<AppHandoffMenuInvocation, AppHandoffMenuFeedback>();
  const host = new DesktopPluginHost({
    ...chemistry3d,
    handoffGraph: handoffGraphForPlugin,
    suggestConnectionPoints: suggestConnectionPointsForPlugin,
    commandRegistry: options.commandRegistry,
    setupStore: options.setupStore ?? createPluginSetupStore(),
    chooseSetupApp: options.chooseSetupApp,
    openSetupAppChooser: isTauriHost() ? createTauriSetupAppChooser() : undefined,
    appHandoffAllowSideload: isTauriHost() &&
      (window as Window & { readonly __CHEMDRAFT_HANDOFF_SIDELOAD_ALLOWED__?: boolean })
        .__CHEMDRAFT_HANDOFF_SIDELOAD_ALLOWED__ === true,
    appHandoffProvenance: options.appHandoffProvenance ?? {
      forRegistration: (id, version) => registeringRecord?.id === id && registeringRecord.version === version
        ? registeringRecord : undefined,
      forCall: (id, version) => options.readAppHandoffRecord?.(id, version)
    },
    appHandoffTransport: handoffTransport,
    overlays: {
      setContent: (pluginId, overlayId, sections, prompt) => {
        const declared = host.getPlugin(pluginId)!.manifest.contributes.canvasOverlays!.find(overlay => overlay.id === overlayId)!.prompt;
        const disabled = prompt?.disabled ?? false;
        // The internal prompt section feeds the existing composer and command-dispatch guard.
        // Content is replaceable; a restore survives updates until consumed or user input drops it.
        if (prompt?.restoreDraft !== undefined) {
          canvasOverlayDraftRestores.set(overlayId, Object.freeze({ text: prompt.restoreDraft }));
        }
        const content: CanvasOverlayContentSection[] = disabled || declared.disabled
          ? [...sections, { ...declared, disabled }] : sections;
        if (content.length === 0) {
          const deleted = canvasOverlayContents.delete(overlayId);
          if (!deleted && prompt?.restoreDraft === undefined) return;
        } else {
          canvasOverlayContents.set(overlayId, freezeOverlayContent(content));
        }
        notifyCanvasOverlayContent();
      },
      open: (_pluginId, overlayId, focus) => {
        // A new identity for each request also makes repeated focus:true observable.
        canvasOverlayOpenRequests.set(overlayId, Object.freeze({ focus }));
        notifyCanvasOverlayOpen();
      },
      setTranscript: (_pluginId, overlayId, entries) => {
        if (entries.length === 0) {
          if (!canvasOverlayTranscripts.delete(overlayId)) return;
        } else {
          canvasOverlayTranscripts.set(overlayId, Object.freeze(entries.map(entry => Object.freeze({ ...entry }))));
        }
        notifyCanvasOverlayTranscript();
      },
      setStatus: (_pluginId, overlayId, text) => {
        if (text === "") {
          if (!canvasOverlayStatuses.delete(overlayId)) return;
        } else {
          if (canvasOverlayStatuses.get(overlayId) === text) return;
          canvasOverlayStatuses.set(overlayId, text);
        }
        notifyCanvasOverlayStatus();
      }
    },
    getActiveDocument: options.getActiveDocument,
    getProposalDocument: () => proposingTabId && proposingTabId !== options.getActiveDocumentTab?.().id
      ? options.getDocumentForTab?.(proposingTabId) : options.getActiveDocument(),
    getActiveDocumentKey:
      options.getActiveDocumentKey ?? (() => documentIdentityKey(options.getActiveDocument())),
    atomLabelEditBlocksWrite: options.atomLabelEditBlocksWrite,
    onWriteRefused: options.onWriteRefused,
    toolSessions,
    requestDepiction: { ...createStructureInspection(), measure, renderRegion: createRenderRegion(), ...createFigurePlanProviders() },
    captureRequestDocument: options.captureRequestDocument,
    openRequestHistory: options.openRequestHistory,
    requestPageSpace: options.requestPageSpace,
    getRequestSelection: (document, budget, warnings) => buildPluginSelectionSnapshot(document, warnings, budget),
    getSelection: readSelection,
    captureSelection: options.captureSelection && (() => {
      const document = options.getActiveDocument();
      if (!document) return { objectIds: [], read: () => ({ objectIds: [], molecules: [] }) };
      return options.captureSelection!(document);
    }),
    createStorage: options.createStorage,
    onProposedPatchesChanged: () => {
      const pending = host.listProposedPatches("pending");
      const pendingIds = new Set(pending.map((proposal) => proposal.id));
      for (const id of proposalTabs.keys()) {
        if (!pendingIds.has(id)) proposalTabs.delete(id);
      }
      for (const proposal of pending) {
        if (proposalTabs.has(proposal.id)) continue;
        // Trusted desktop callers of host.proposePatch have no invocation context.
        const tabId = proposingTabId ?? options.getActiveDocumentTab?.().id;
        if (tabId) proposalTabs.set(proposal.id, tabId);
      }
      pruneClosedTabTitles();
      options.onProposedPatchesChanged?.();
    },
    applyDocumentPatch: options.applyDocumentPatch,
    buildConnectionPointsPatch,
    buildTablePatch: (spec, document, selection, pinnedViewport, bound) => {
      if (bound) return buildPluginTablePatch(spec, document, selection, pinnedViewport);
      const tabId = options.getActiveDocumentTab?.().id;
      const viewport = tabId ? (options.getAssistantViewportRect ?? (id => getAssistantHistoryPort().getViewportRect?.(id)))(tabId) : undefined;
      return buildPluginTablePatch(spec, document, selection, viewport);
    },
    showPanelReport: (pluginId, panelId, report) => {
      controller?.showReport(pluginId, panelId, withDrawnGeometry(pluginId, panelId, report));
    },
    promptText: (plugin, request, signal, context) => prompts.promptText(plugin, request, signal, context?.documentKey),
    requestImage: (plugin, request, signal) => images.requestImage(plugin, request, signal),
    recognizeStructure: (plugin, image, signal) => recognition.recognize(plugin, image, signal),
    externalTools,
    assistant,
    computeProperties: computePropertiesForPlugin,
    ...(envelopeProvider ? { computeIsotopeEnvelope: envelopeProvider } : {}),
    ...(nameProvider ? { convertNameToStructure: nameProvider } : {}),
    ...(structureProvider ? { buildStructureFromSmiles: (request, pinned) =>
      pinned && !options.buildStructureFromSmiles ? structureFromSmilesForPlugin(request, pinned, structureSignal) :
        structureProvider(request) } : {}),
    now
  });
  controller = new PluginPanelController(host, nowIso, options.defaultPanelSurface);

  const toolsetsByPluginId = new Map<string, DesktopToolsetDefinition[]>();
  const pluginIdByToolsetId = new Map<string, string>();
  interface Registration {
    manifest: PluginManifest;
    options: RegisterPluginOptions;
    record?: InstalledPluginRecord;
    deliveredSequence?: number;
    sending?: PluginActiveDocumentChanged;
    queued: PluginActiveDocumentChanged[];
    retry?: ReturnType<typeof setTimeout>;
    unsubscribeDocumentReady?: () => void;
  }
  const registrations = new Map<string, Registration>();
  let activeDocument: PluginActiveDocumentChanged | undefined;
  function deliverActiveDocument(registration: Registration, event = activeDocument) {
    const { manifest } = registration;
    if (!event || registration.deliveredSequence === event.sequence || registrations.get(manifest.id) !== registration) return;
    if (registration.sending) {
      if (registration.sending.sequence === event.sequence || registration.queued.at(-1)?.sequence === event.sequence) return;
      // Keep changes ordered up to the bridge's notification limit. Replace the tail on overflow.
      if (registration.queued.length + 1 >= PluginRequestLimits.pendingCapabilities) registration.queued.pop();
      registration.queued.push(event);
      return;
    }
    clearTimeout(registration.retry);
    const sending = { ...event };
    registration.sending = sending;
    const settled = (accepted: boolean) => {
      if (registration.sending !== sending || registrations.get(manifest.id) !== registration) return;
      registration.sending = undefined;
      if (accepted) {
        registration.deliveredSequence = event.sequence;
        const next = registration.queued.shift();
        if (next) deliverActiveDocument(registration, next);
      } else {
        registration.queued.length = 0;
        registration.retry = setTimeout(() => deliverActiveDocument(registration), 250);
      }
    };
    try {
      const handler = host.getActiveDocumentChangedHandler(manifest.id);
      if (!handler) {
        registration.sending = undefined;
        return;
      }
      const result = handler({ ...event });
      if (result) void Promise.resolve(result).then(() => settled(true), () => settled(false));
      else settled(true);
    } catch { settled(false); }
  }

  const runtime: DesktopPluginRuntime = {
    notifyActiveDocumentChanged(documentKey) {
      // A prompt's command can write only to the document it started on, so its answer is accepted
      // only while that document is active; the window going away ends every document-bound prompt.
      if (documentKey === null) prompts.cancelDocument(null);
      else prompts.activeDocumentChanged();
      if (activeDocument?.documentKey === documentKey) return;
      activeDocument = { documentKey, sequence: (activeDocument?.sequence ?? 0) + 1 };
      for (const registration of registrations.values()) deliverActiveDocument(registration);
    },
    host,
    panels: controller,
    prompts,
    images,
    recognition,
    naming,
    externalTools,
    appHandoffConsents: options.appHandoffConsents ?? (isTauriHost() ? nativeAppHandoffConsents : undefined),
    assistant,
    proposalDocumentTab(proposalId) {
      const id = proposalTabs.get(proposalId);
      if (id === undefined) return undefined;
      const title = options.getDocumentTabTitle?.(id) ?? closedTabTitles.get(id);
      return title === undefined ? undefined : { id, title };
    },
    closeProposalDocumentTab(tabId, title) {
      for (const [pluginId, entries] of pendingDrawings) {
        const kept = entries.filter(entry => entry.tabId !== tabId);
        if (kept.length === 0) pendingDrawings.delete(pluginId);
        else if (kept.length < entries.length) pendingDrawings.set(pluginId, kept);
      }
      for (const [pluginId, panels] of panelDrawings) {
        for (const [panelId, entry] of panels) if (entry.tabId === tabId) forgetPanelDrawing(pluginId, panelId);
      }
      assistant.closeAllForTab(tabId);
      closedTabTitles.set(tabId, title);
      pruneClosedTabTitles();
    },
    registerPlugin(candidate, registerOptions = {}, record) {
      // Validate before touching the shared command registry, then apply the desktop capability policy.
      // This keeps `hasPermission()` honest: an unavailable permission can never reach a registered
      // plugin and momentarily appear granted.
      const validated = validateTrustedPluginManifest(candidate);
      assertDesktopPluginPermissionsAvailable(validated);
      const previousRecord = registeringRecord;
      registeringRecord = record;
      let manifest: PluginManifest;
      try {
        ({ manifest } = host.registerPlugin(validated, registerOptions));
      } finally {
        registeringRecord = previousRecord;
      }
      try {
        const contributed = manifest.contributes.toolsets;
        if (contributed.length > 0) {
          host.requirePermission(manifest.id, "ui.toolbar");
          for (const toolset of contributed) {
            if (pluginIdByToolsetId.has(toolset.id)) {
              throw new Error(`Plugin toolset "${toolset.id}" is already contributed by another plugin.`);
            }
          }
          const mapped = contributed.map(toolset => pluginToolsetToDefinition(toolset, registerOptions.commandHandlers));
          toolsetsByPluginId.set(manifest.id, mapped);
          mapped.forEach((toolset) => pluginIdByToolsetId.set(toolset.id, manifest.id));
        }
        if (record && manifest.setup && registerOptions.onSetup) {
          host.commands.register({
            id: pluginSetupCommandId(manifest.id), title: `Set Up ${manifest.name}…`, category: "Plugins"
          }, () => host.runPluginSetup(manifest, registerOptions, { force: true }));
        }
      } catch (error) {
        // A bad toolset contribution rolls the WHOLE plugin back (commands included), so the
        // catalog can never observe a plugin that half-registered.
        host.unregisterPlugin(manifest.id);
        (toolsetsByPluginId.get(manifest.id) ?? []).forEach(toolset => pluginIdByToolsetId.delete(toolset.id));
        toolsetsByPluginId.delete(manifest.id);
        throw error;
      }
      const registration: Registration = { manifest, options: registerOptions, record, queued: [] };
      registrations.set(manifest.id, registration);
      registration.unsubscribeDocumentReady = registerOptions.onDocumentChangeReady?.(() => {
        registration.deliveredSequence = undefined;
        registration.sending = undefined;
        registration.queued.length = 0;
        deliverActiveDocument(registration);
      });
      deliverActiveDocument(registration);
      notify();
      return manifest;
    },
    replacePlugin(pluginId, candidate, registerOptions = {}, record) {
      const previous = registrations.get(pluginId);
      if (!host.getPlugin(pluginId)) {
        return runtime.registerPlugin(candidate, registerOptions, record);
      }
      runtime.unregisterPlugin(pluginId);
      try {
        return runtime.registerPlugin(candidate, registerOptions, record);
      } catch (error) {
        if (previous) {
          runtime.registerPlugin(previous.manifest, previous.options, previous.record);
        }
        throw error;
      }
    },
    unregisterPlugin(pluginId) {
      host.unregisterPlugin(pluginId);
      (toolsetsByPluginId.get(pluginId) ?? []).forEach((toolset) => pluginIdByToolsetId.delete(toolset.id));
      toolsetsByPluginId.delete(pluginId);
      const registration = registrations.get(pluginId);
      if (registration?.record && registration.manifest.setup && registration.options.onSetup) {
        host.commands.unregister(pluginSetupCommandId(pluginId));
      }
      clearTimeout(registrations.get(pluginId)?.retry);
      registrations.get(pluginId)?.unsubscribeDocumentReady?.();
      registrations.delete(pluginId);
      let overlayStatusesChanged = false;
      for (const overlayId of canvasOverlayStatuses.keys()) {
        const overlayStillRegistered = host.listCanvasOverlays().some(entry => entry.overlay.id === overlayId);
        if (!overlayStillRegistered) {
          overlayStatusesChanged = true;
          canvasOverlayStatuses.delete(overlayId);
        }
      }
      if (overlayStatusesChanged) notifyCanvasOverlayStatus();
      let transcriptsChanged = false;
      for (const overlayId of canvasOverlayTranscripts.keys()) {
        if (!host.listCanvasOverlays().some(entry => entry.overlay.id === overlayId)) {
          canvasOverlayTranscripts.delete(overlayId);
          transcriptsChanged = true;
        }
      }
      if (transcriptsChanged) notifyCanvasOverlayTranscript();
      const owned = new Set(host.listCanvasOverlays().map(entry => entry.overlay.id));
      let contentChanged = false;
      let openChanged = false;
      for (const id of canvasOverlayContents.keys()) if (!owned.has(id)) {
        canvasOverlayContents.delete(id); contentChanged = true;
      }
      for (const id of canvasOverlayDraftRestores.keys()) if (!owned.has(id)) {
        canvasOverlayDraftRestores.delete(id); contentChanged = true;
      }
      for (const id of canvasOverlayOpenRequests.keys()) if (!owned.has(id)) {
        canvasOverlayOpenRequests.delete(id); openChanged = true;
      }
      if (contentChanged) notifyCanvasOverlayContent();
      if (openChanged) notifyCanvasOverlayOpen();
      notify();
    },
    invokeCommand(commandId, invokeOptions = {}) {
      const { input, signal } = invokeOptions;
      const pluginId = host.commands.get(commandId)?.pluginId;
      const owner = pluginId && host.getPlugin(pluginId);
      const overlayId = owner ? owner.manifest.contributes.canvasOverlays?.find(overlay => overlay.commandId === commandId)?.id : undefined;
      const cancel = () => {
        if (!pluginId || !overlayId || host.getPlugin(pluginId) !== owner) return;
        // Pending state is host-owned. The current content already holds the Send snapshot
        // unless the plugin replaced it, including updates from the plugin's Stop command.
        canvasOverlayStatuses.set(overlayId, signal?.reason instanceof Error ? signal.reason.message : "Request stopped.");
        notifyCanvasOverlayStatus();
      };
      armedSelectionWarnings = invokeOptions.selectionWarnings;
      try {
        signal?.throwIfAborted();
        signal?.addEventListener("abort", cancel, { once: true });
        if (!signal) return input === undefined ? host.invokeCommand(commandId) : host.invokeCommand(commandId, { input });
        return host.invokeCommand(commandId, { input, signal }).finally(() => signal.removeEventListener("abort", cancel));
      } finally {
        // Unclaimed when the command is not a plugin's or failed before its context was built.
        armedSelectionWarnings = undefined;
      }
    },
    invokeAppHandoffMenuCommand(invocation, selectionWarnings, feedback) {
      if (feedback) handoffFeedback.set(invocation, feedback);
      armedSelectionWarnings = selectionWarnings;
      try {
        return host.invokeAppHandoffMenuCommand(invocation).finally(() => handoffFeedback.delete(invocation));
      } finally {
        armedSelectionWarnings = undefined;
      }
    },
    listCanvasOverlays: () => host.listCanvasOverlays(),
    getCanvasOverlayStatuses: () => new Map(canvasOverlayStatuses),
    getCanvasOverlayTranscripts: () => new Map(canvasOverlayTranscripts),
    getCanvasOverlayContents: () => new Map(canvasOverlayContents),
    getCanvasOverlayDraftRestore: overlayId => canvasOverlayDraftRestores.get(overlayId),
    clearCanvasOverlayDraftRestore(overlayId, expected) {
      if (expected && canvasOverlayDraftRestores.get(overlayId) !== expected) return false;
      if (!canvasOverlayDraftRestores.delete(overlayId)) return false;
      notifyCanvasOverlayContent();
      return true;
    },
    getCanvasOverlayOpenRequests: () => new Map(canvasOverlayOpenRequests),
    subscribeCanvasOverlayContent(listener) {
      canvasOverlayContentListeners.add(listener);
      return () => { canvasOverlayContentListeners.delete(listener); };
    },
    subscribeCanvasOverlayOpen(listener) {
      canvasOverlayOpenListeners.add(listener);
      return () => { canvasOverlayOpenListeners.delete(listener); };
    },
    subscribeCanvasOverlayTranscript(listener) {
      canvasOverlayTranscriptListeners.add(listener);
      return () => { canvasOverlayTranscriptListeners.delete(listener); };
    },
    subscribeCanvasOverlayStatus(listener) {
      canvasOverlayStatusListeners.add(listener);
      return () => {
        canvasOverlayStatusListeners.delete(listener);
      };
    },
    listPluginToolsets: () => [...toolsetsByPluginId.values()].flat(),
    listPluginCommandsWithHandlers: () => host.commands.list().filter(command => {
      const registration = command.pluginId && registrations.get(command.pluginId);
      return command.source === "plugin" && !!registration
        && typeof registration.options.commandHandlers?.[command.id] === "function";
    }),
    pluginIdForToolset: (toolsetId) => pluginIdByToolsetId.get(toolsetId),
    onDidChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    }
  };
  return runtime;
}

/**
 * Fallback document identity: the document's own id and creation time, both of which edits and undo
 * leave alone. It tells an opened file from the document it replaced, but NOT two documents created by
 * File > New in one session — those share `doc_001` and a fixed creation stamp — which is why an
 * embedder that can tell documents apart should pass `getActiveDocumentKey` instead.
 */
export function documentIdentityKey(document: ChemDraftDocument | undefined): string | undefined {
  return document === undefined ? undefined : `${document.id}\u0000${document.createdAt}`;
}

function pluginToolsetToDefinition(
  contribution: PluginToolsetContribution,
  commandHandlers: RegisterPluginOptions["commandHandlers"]
): DesktopToolsetDefinition {
  const groupIds = new Set(contribution.groups.flatMap(group => group.id === undefined ? [] : [group.id]));
  return {
    id: contribution.id,
    title: contribution.title,
    source: "plugin",
    defaultVisible: contribution.defaultVisible,
    defaultMode: "floating",
    groups: contribution.groups.map((group) => {
      let id = group.id;
      if (id === undefined) {
        const content = JSON.stringify([group.title, group.items.map(item => item.commandId).sort()]);
        let hash = 2166136261;
        for (let offset = 0; offset < content.length; offset++) {
          hash = Math.imul(hash ^ content.charCodeAt(offset), 16777619);
        }
        id = `${contribution.id}.group-content.${(hash >>> 0).toString(16)}`;
        while (groupIds.has(id)) id += "-";
        groupIds.add(id);
      }
      return {
        id,
        title: group.title,
        items: group.items.map((item) => ({
          commandId: item.commandId,
          title: item.title,
          // Named fallback keeps the type honest; the real icon rides on iconDataUri.
          icon: "palette",
          iconDataUri: item.iconDataUri,
          shortcutDisplay: item.shortcutDisplay,
          // The gallery omits handlerless commands. Detached palettes still receive their buttons.
          disabledReason: typeof commandHandlers?.[item.commandId] === "function"
            ? undefined : PLUGIN_COMMAND_WITHOUT_HANDLER,
          category: "plugin"
        }))
      };
    }),
    preferredWindowSize: contribution.preferredWindowSize
  };
}
