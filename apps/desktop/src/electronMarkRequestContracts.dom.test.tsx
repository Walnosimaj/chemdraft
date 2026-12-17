// @vitest-environment jsdom
// The request-bound rows of the electron-mark producer contract (1.2.5 stage 1, package M-01c4):
// `plugin-write` and `assistant-write`, run mounted at 0°, 37°, 90° and 180° through the shared
// producer table (testSupport/electronMarkContracts.ts) with this suite's partial callback record.
//
// Each row mounts a fresh, empty document window with `?agentBridge=1`, serializes the row's fixture
// with only the text `t` selected, opens it through the `openDocumentText` hash payload and waits for
// the expected path and drawing. Then:
// - plugin-write: a plugin command (the Send) begins a public request, which captures only `t`, and
//   requests updateObject(t, style.color = "#123456") through `documents.applyRequestPatch`;
// - assistant-write: an assistant command (the Send) begins its assistant request, opens a tool
//   session and calls, through that session's `tools/call` bridge, a tool a second plugin contributes
//   with `document.write`; that handler applies the same text style patch to `t` through its bound
//   document API.
// Both run `verifyDesktopRequestWrite` before the gesture gate and `assertNormalizedWriteScope` as
// `history.checkFinal` inside it, before the write is installed. Pass-through spies record both calls
// and the gate's entry and exit; they change no behavior. jsdom has no native MCP session host, so the
// window's plugin runtime is given an in-test engine that records each session's listener and answers.
//
// The refusal control opens unselected neutral ethane B with a plain bond-anchored + 3 px above b0 and
// sends the same text-only patch: normalization would charge B, so the write is refused with the
// unselected-B sentence and the drawing and history stay as they were. The older assistant path's own
// `normalizeScopedWrite` (assistant/normalizedWrite.ts, behind the built-in tools of
// `AssistantToolsController.callTool`) is outside this row.
//
// Stage 4 handoff only (no production signature changes now): plugin-write registers at the public
// request's history port (`createRequestHistory`, opened by MainWindow's `openRequestHistory`) and
// assistant-write at the shared assistant tool binding's history (`AssistantToolsController`
// `invokeSharedTool`, writing through `writeAssistantTransaction`). Each takes its producer id there.
import { posix as posixPath, win32 as win32Path } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  applyPatch,
  createEmptyDocument,
  type ChemDraftDocument,
  type DocumentPatch,
  type ElectronMarkObject,
  type MoleculeAtom,
  type MoleculeBond,
  type MoleculeObject,
  type TextObject
} from "@chemdraft/chem-core";
import {
  createNativeTextObject,
  nativeSingleBondGraphMetadata,
  nativeSingleBondGraphSmiles,
  phase4Timestamp
} from "@chemdraft/document-workflow-core";
import {
  AssistantCapabilityPermissions,
  PluginApiVersion,
  PluginAssistantToolResultSchema,
  SharedAssistantToolPermission,
  type PluginAssistantToolResult,
  type PluginCommandContext,
  type PluginMcpToolResult
} from "@chemdraft/plugin-api";
import { ensureRdkit, resetRdkitForTesting } from "@chemdraft/rdkit-adapter";
import { electronMarkDrawing, storedMarkView } from "../../../packages/document-workflow-core/test/electronMarkContractFixtures";
import { MainWindow } from "./MainWindow";
import type { AgentSnapshot } from "./agentBridge";
import type { AssistantMcpEngine, McpBridgeRequest, McpBridgeResponse } from "./assistant/assistantMcpEngine";
import { getAssistantHistoryPort } from "./assistant/historyPort";
import { PLUGIN_WRITE } from "./commitChemistryGuard";
import * as workflow from "./documentWorkflow";
import type { PluginWriteGate } from "./plugins/applyPluginDocumentPatch";
import type { DesktopPluginRuntime, DesktopPluginRuntimeOptions } from "./plugins/createPluginRuntime";
import {
  ELECTRON_MARK_ANGLES,
  ELECTRON_MARK_PRODUCERS,
  atomShares,
  editOf,
  expectEditChemistry,
  expectEditOwners,
  firstPageOf,
  markOf,
  moleculeGraph,
  moleculeOf,
  ownerTriple,
  ownerTriples,
  markKey,
  pageObjects,
  refusalOfResult,
  regeneratedIdentity,
  runElectronMarkProducer,
  sameDrawing,
  smilesIdentity,
  type ElectronMarkAngle,
  type ElectronMarkCallbackInput,
  type ElectronMarkCheck,
  type ElectronMarkEditResult,
  type ElectronMarkMountedCallbacks,
  type ElectronMarkMountedProducerId,
  type ElectronMarkProducerResult,
  type ElectronMarkRdkit,
  type ElectronMarkRefusalResult
} from "./testSupport/electronMarkContracts";
import { installDomRdkitLoader } from "./testSupport/rdkitIdentity";
import { DOM_COMMAND_EVENT } from "./window-manager";

// ---------------------------------------------------------------------------------------------
// Pass-through probes: the plugin runtime (with an in-test MCP engine, since jsdom has no native
// session host), the shared verifier and final scope re-check, and the gesture gate.
// ---------------------------------------------------------------------------------------------

interface VerifyCall {
  readonly before: ChemDraftDocument;
  readonly draft: ChemDraftDocument;
  readonly scope: readonly string[];
}

interface CheckFinalCall {
  readonly before: ChemDraftDocument;
  readonly draft: ChemDraftDocument;
  readonly final: ChemDraftDocument;
  readonly scope: readonly string[];
  /** The request tab's installed document while the re-check ran. */
  readonly presentAtCall: ChemDraftDocument | undefined;
}

interface ProbeState {
  runtime: DesktopPluginRuntime | undefined;
  options: DesktopPluginRuntimeOptions | undefined;
  events: string[];
  verifyCalls: VerifyCall[];
  checkFinalCalls: CheckFinalCall[];
  readPresent: (() => ChemDraftDocument | undefined) | undefined;
}

const probe = vi.hoisted(() => {
  const listeners = new Map<string, (message: McpBridgeRequest) => void>();
  /** Pending `tools/call` waits, keyed by session and request id; the matching response resolves each. */
  const waiters = new Map<string, (response: McpBridgeResponse) => void>();
  let sessions = 0;
  const respond = vi.fn<AssistantMcpEngine["respond"]>(async (sessionId, requestId, response) => {
    waiters.get(JSON.stringify([sessionId, requestId]))?.(response);
  });
  const engine: AssistantMcpEngine = {
    open: async (_plugin, listener) => {
      sessions += 1;
      const sessionId = `contract-session-${sessions}`;
      listeners.set(sessionId, listener);
      return { sessionId, serverName: "chemdraft" };
    },
    close: async sessionId => { listeners.delete(sessionId); },
    respond,
    status: async () => ({ listening: true, sessionCount: listeners.size })
  };
  const state: ProbeState = {
    runtime: undefined, options: undefined, events: [], verifyCalls: [], checkFinalCalls: [], readPresent: undefined
  };
  return { listeners, waiters, respond, engine, state };
});

vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("@scena/react-ruler", () => ({ default: () => null }));

vi.mock("./plugins/createPluginRuntime", async original => {
  const actual = await original<typeof import("./plugins/createPluginRuntime")>();
  return {
    ...actual,
    createPluginRuntime: (options: DesktopPluginRuntimeOptions) => {
      const runtime = actual.createPluginRuntime({ ...options, assistantMcpEngine: probe.engine });
      probe.state.runtime = runtime;
      probe.state.options = options;
      return runtime;
    }
  };
});

vi.mock("./plugins/requestWrites/normalizedWrite", async original => {
  const actual = await original<typeof import("./plugins/requestWrites/normalizedWrite")>();
  const verifyDesktopRequestWrite: typeof actual.verifyDesktopRequestWrite = async (before, draft, scope, expected, signal) => {
    probe.state.events.push("verify:start");
    probe.state.verifyCalls.push({ before, draft, scope: [...scope] });
    try {
      const verified = await actual.verifyDesktopRequestWrite(before, draft, scope, expected, signal);
      probe.state.events.push("verify:end");
      return verified;
    } catch (error) {
      probe.state.events.push("verify:refused");
      throw error;
    }
  };
  const assertNormalizedWriteScope: typeof actual.assertNormalizedWriteScope = (before, patched, normalized, scope) => {
    probe.state.events.push("checkFinal");
    probe.state.checkFinalCalls.push({ before, draft: patched, final: normalized, scope: [...scope],
      presentAtCall: probe.state.readPresent?.() });
    return actual.assertNormalizedWriteScope(before, patched, normalized, scope);
  };
  return { ...actual, verifyDesktopRequestWrite, assertNormalizedWriteScope };
});

vi.mock("./plugins/applyPluginDocumentPatch", async original => {
  const actual = await original<typeof import("./plugins/applyPluginDocumentPatch")>();
  return {
    ...actual,
    createPluginWriteGate: (...args: Parameters<typeof actual.createPluginWriteGate>) => {
      const gate = actual.createPluginWriteGate(...args);
      const traced: PluginWriteGate = {
        ...gate,
        run<T>(apply: () => T): Promise<T> {
          return gate.run(() => {
            probe.state.events.push("gate:enter");
            try { return apply(); } finally { probe.state.events.push("gate:exit"); }
          });
        }
      };
      return traced;
    }
  };
});

// ---------------------------------------------------------------------------------------------
// Constants and suite-local fixtures (recreated here in full)
// ---------------------------------------------------------------------------------------------

type Platform = "macos" | "windows";
const PLATFORMS: readonly Platform[] = ["macos", "windows"];
const REQUEST_IDS = ["plugin-write", "assistant-write"] as const satisfies readonly ElectronMarkMountedProducerId[];
type RequestProducerId = typeof REQUEST_IDS[number];

const TEXT_ID = "t";
const CAPTION_POINT = { x: 60, y: 60 } as const;
const RECOLOR = "#123456";
const DRAWING_SMILES = { A: "C[O-]", B: "CC" } as const;
const B_REFUSAL = "refused: desktop normalization would change or remove unselected molecule B; choose another position.";
const BOND_LINK = { kind: "bond", objectId: "B", bondId: "bb" } as const;
const NEUTRAL_ETHANE = {
  b0: { formalCharge: 0, markCharge: 0, markRadicals: 0 },
  b1: { formalCharge: 0, markCharge: 0, markRadicals: 0 }
} as const;
interface HistoryFlags { readonly canUndo: string | null; readonly canRedo: string | null }
const NO_HISTORY: HistoryFlags = { canUndo: "false", canRedo: "false" };
/** The order of one accepted request write: verify, then the gate, inside which the final re-check runs. */
const ACCEPTED_EVENTS = ["verify:start", "verify:end", "gate:enter", "checkFinal", "gate:exit"] as const;
/** A refusal by the shared verifier: it never reaches the gate or the final re-check. */
const REFUSED_EVENTS = ["verify:start", "verify:refused"] as const;
/** The checks this suite runs on these rows (the accepted rows and the refusal control). */
const SUITE_CHECKS: readonly ElectronMarkCheck[] = ["commit-guard", "owners", "live-links", "literal-sums", "base-charge",
  "identity", "refusal-message", "unchanged-history"];

const PLUGIN_IDS = {
  recolor: "org.test.contract.recolor",
  assistant: "org.test.contract.assistant",
  styler: "org.test.contract.styler"
} as const;
const RECOLOR_COMMAND = "plugin.contract.recolor";
const SEND_COMMAND = "plugin.contract.send";
const SHARED_TOOL = "recolor_caption";

/** The caption `t`: an unrelated text the request may write. */
function captionFor(document: ChemDraftDocument): TextObject {
  return { ...createNativeTextObject(document, CAPTION_POINT, "caption"), id: TEXT_ID };
}

/** `document` plus the caption `t`, with `t` alone selected. */
function withCaptionSelected(document: ChemDraftDocument): ChemDraftDocument {
  const pageId = firstPageOf(document).id;
  const added = applyPatch(document, { op: "addObject", pageId, object: captionFor(document) }, { now: phase4Timestamp });
  return applyPatch(added, { op: "setSelection", pageId, objectIds: [TEXT_ID] }, { now: phase4Timestamp });
}

/** The shared drawing at `angle` (A with m and lp, neutral B, the free +) plus `t`, only `t` selected. */
function requestFixture(angle: ElectronMarkAngle): ChemDraftDocument {
  return withCaptionSelected(electronMarkDrawing(angle));
}

/**
 * The refusal control: unselected neutral ethane B, unturned, b0 = (400, 380), and a plain bond-anchored
 * + centered 3 px above b0 with zero stored shares, plus `t` alone selected.
 */
function refusalControlFixture(): ChemDraftDocument {
  const atoms: MoleculeAtom[] = [
    { id: "b0", element: "C", x: 400, y: 380, formalCharge: 0 },
    { id: "b1", element: "C", x: 422, y: 380, formalCharge: 0 }
  ];
  const bonds: MoleculeBond[] = [{ id: "bb", fromAtomId: "b0", toAtomId: "b1", order: "single" }];
  const ethane: MoleculeObject = {
    id: "B", type: "molecule", x: 400, y: 380, width: 22, height: 0, rotation: 0, style: {}, atoms, bonds,
    structureFormat: "smiles", structure: nativeSingleBondGraphSmiles(atoms, bonds),
    chemistry: nativeSingleBondGraphMetadata(atoms, bonds), superatoms: [], rGroups: []
  };
  const plus: ElectronMarkObject = {
    id: "plus", type: "electron-mark", x: 396, y: 373, width: 8, height: 8, rotation: 0, style: {},
    markKind: "charge", charge: 1, anchor: { kind: "bond", objectId: "B", bondId: "bb" }
  };
  const empty = createEmptyDocument({ pageId: "p", now: new Date("2026-01-01T00:00:00.000Z") });
  const document: ChemDraftDocument = {
    ...empty,
    pages: empty.pages.map((page, index) => index === 0 ? { ...page, objects: [ethane, plus] } : page)
  };
  return withCaptionSelected(document);
}

/** The permitted text-only patch: `t`'s style with color #123456. */
function recolorPatch(document: ChemDraftDocument): Extract<DocumentPatch, { op: "updateObject" }> {
  const caption = textOf(document, TEXT_ID);
  return { op: "updateObject", objectId: TEXT_ID, changes: { style: { ...caption.style, color: RECOLOR } } };
}

function textOf(document: ChemDraftDocument, id: string): TextObject {
  const found = pageObjects(document).find(object => object.type === "text" && object.id === id);
  if (found?.type !== "text") throw new TypeError(`Missing text ${id}`);
  return found;
}

/** A fresh file path per case, built by the injected platform's own path rules. */
function casePath(platform: Platform, base: string): { path: string; displayName: string } {
  const displayName = `${base}-${platform}.chemdraft`;
  const rules = platform === "windows" ? win32Path : posixPath;
  const root = platform === "windows" ? `C:${win32Path.sep}` : posixPath.sep;
  return { path: rules.join(root, "Users", "tester", "m01c4", displayName), displayName };
}

const objectIdsIn = (document: ChemDraftDocument) => document.pages.map(page => page.objects.map(object => object.id));

// ---------------------------------------------------------------------------------------------
// The mounted window
// ---------------------------------------------------------------------------------------------

/**
 * The one deadline a wait keeps: a guard against a hang (an open that never completes, a bridge call that is
 * never answered), never a pace. Every wait resolves from its own completion signal well before it.
 */
const COMPLETION_DEADLINE_MS = 30_000;

/** `pending`, or a rejection naming `label` once the deadline passes first. */
function withinDeadline<T>(pending: Promise<T>, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out waiting for ${label}`)), COMPLETION_DEADLINE_MS);
  });
  return Promise.race([pending, expired]).finally(() => clearTimeout(timer));
}

interface OpenedTab {
  /** The tab the open landed in. */
  readonly tabId: string;
}

interface MountedWindow {
  readonly platform: Platform;
  /** The tab the empty window started with. */
  readonly startingTabId: string;
  snapshot(): AgentSnapshot;
  runtime(): DesktopPluginRuntime;
  activeTabId(): string;
  /** The document a tab holds now (the tab's history present). */
  read(tabId: string): ChemDraftDocument;
  readOptional(tabId: string): ChemDraftDocument | undefined;
  tabCount(): number;
  history(): HistoryFlags;
  command(commandId: string): Promise<void>;
  openNativeEnvelope(contents: string, path: string, displayName: string): Promise<OpenedTab>;
}

async function withMountedWindow<T>(platform: Platform, body: (window: MountedWindow) => Promise<T>): Promise<T> {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("CSS", { escape: (value: string) => value });
  probe.state.runtime = undefined;
  probe.state.options = undefined;
  window.history.replaceState(null, "", "/?agentBridge=1");
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  const snapshot = (): AgentSnapshot => {
    const bridge = window.__CHEMDRAFT_AGENT__;
    if (!bridge) throw new Error("The agent bridge is not installed");
    return bridge.snapshot();
  };
  const runtime = (): DesktopPluginRuntime => {
    if (!probe.state.runtime) throw new Error("The plugin runtime was not created");
    return probe.state.runtime;
  };
  const activeTabId = (): string => {
    const tab = probe.state.options?.getActiveDocumentTab?.();
    if (!tab) throw new Error("The window reports no active document tab");
    return tab.id;
  };
  const readOptional = (tabId: string) => getAssistantHistoryPort().read(tabId);
  const read = (tabId: string): ChemDraftDocument => {
    const document = readOptional(tabId);
    if (!document) throw new Error(`Tab ${tabId} holds no document`);
    return document;
  };
  const tabCount = () => host.querySelectorAll('[role="tab"]').length;
  const history = (): HistoryFlags => {
    const main = host.querySelector("main");
    return { canUndo: main?.getAttribute("data-can-undo") ?? null, canRedo: main?.getAttribute("data-can-redo") ?? null };
  };
  const command = async (commandId: string) => {
    await act(async () => { window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } })); });
  };
  const mounted = (startingTabId: string): MountedWindow => ({
    platform, startingTabId, snapshot, runtime, activeTabId, read, readOptional, tabCount, history, command,
    async openNativeEnvelope(contents, path, displayName) {
      const expected = workflow.openNativeDocument(contents).document;
      if (!expected) throw new Error(`The envelope for ${displayName} does not open`);
      const expectedIds = objectIdsIn(expected);
      const expectedRecords = storedMarkView(expected);
      const params = new URLSearchParams();
      params.set("openDocumentText", contents);
      params.set("path", path);
      params.set("displayName", displayName);
      window.history.replaceState(null, "", `/?agentBridge=1#${params.toString()}`);
      // The window's hash open clears the hash once the open has completed: await that, not a poll.
      const replaceState = window.history.replaceState.bind(window.history);
      let markOpened: (() => void) | undefined;
      const opened = new Promise<void>(resolve => { markOpened = resolve; });
      const cleared = vi.spyOn(window.history, "replaceState").mockImplementation((data, unused, url) => {
        replaceState(data, unused, url);
        if (typeof url === "string" && !url.includes("#")) markOpened?.();
      });
      try {
        await act(async () => {
          window.dispatchEvent(new HashChangeEvent("hashchange"));
          await withinDeadline(opened, `the open of ${displayName}`);
        });
      } finally {
        cleared.mockRestore();
      }
      const current = snapshot();
      if (current.file.path !== path || !isDeepStrictEqual(objectIdsIn(current.document), expectedIds)
        || !isDeepStrictEqual(storedMarkView(current.document), expectedRecords)) {
        throw new Error(`The open of ${displayName} completed without the expected path and drawing`);
      }
      return { tabId: activeTabId() };
    }
  });
  try {
    await act(async () => reactRoot.render(createElement(MainWindow, {
      initialActiveToolCommandId: "tool.select", initialPaletteMode: "hidden", initialRulersVisible: false,
      initialCrosshairsVisible: false, nativePalette: false, shortcutPlatform: platform
    })));
    if (window.__CHEMDRAFT_AGENT__ === undefined || probe.state.runtime === undefined) {
      throw new Error("The mounted window installed no agent bridge or plugin runtime");
    }
    return await body(mounted(activeTabId()));
  } finally {
    try {
      await act(async () => reactRoot.unmount());
    } finally {
      host.remove();
      delete window.__CHEMDRAFT_AGENT__;
      window.history.replaceState(null, "", "/");
      probe.state.readPresent = undefined;
      probe.respond.mockClear();
      probe.listeners.clear();
      probe.waiters.clear();
      vi.unstubAllGlobals();
    }
  }
}

// ---------------------------------------------------------------------------------------------
// The two request-bound producers
// ---------------------------------------------------------------------------------------------

/** What a Send produced: the refusal text the write API returned, if it refused. */
interface SendOutcome {
  readonly refusal?: string;
  readonly sessionTools?: readonly string[];
  readonly toolResponse?: McpBridgeResponse;
}

/** Everything a row's callback saw besides its result, kept for the row's tests. */
interface RequestObservation {
  /** The window's starting tab, which the callback closes over and every read names. */
  readonly startingTabId: string;
  /** The tab the open of the fixture produced, the active tab after the write, and the window's tab count then. */
  readonly openedTabId: string;
  readonly activeTabAfter: string;
  readonly tabCountAfter: number;
  readonly fixture: ChemDraftDocument;
  readonly opened: ChemDraftDocument;
  readonly historyAtSend: HistoryFlags;
  readonly historyAfter: HistoryFlags;
  readonly events: readonly string[];
  readonly verifyCalls: readonly VerifyCall[];
  readonly checkFinalCalls: readonly CheckFinalCall[];
  readonly outcome: SendOutcome;
  /** One Edit > Undo after an accepted write: the document and history it leaves. */
  readonly afterOneUndo?: { readonly document: ChemDraftDocument; readonly history: HistoryFlags };
}

/** plugin-write: the Send captures only `t`; the request asks updateObject(t, style.color). */
async function sendPluginRequest(app: MountedWindow, before: ChemDraftDocument): Promise<SendOutcome> {
  const runtime = app.runtime();
  let refusal: string | undefined;
  const handler = async (context: PluginCommandContext) => {
    const requests = context.requests;
    const applyRequestPatch = context.documents.applyRequestPatch;
    if (!requests || !applyRequestPatch) throw new Error("The request API is unavailable");
    const begun = await requests.begin({ label: "Recolor t" });
    if (!begun.ok) throw new Error(`requests.begin refused: ${begun.error.message}`);
    const { requestId } = begun.value;
    const applied = await applyRequestPatch({ requestId, patch: recolorPatch(before) });
    if (!applied.ok) refusal = applied.error.message;
    const ended = await requests.end({ requestId });
    if (!ended.ok) throw new Error(`requests.end refused: ${ended.error.message}`);
  };
  await act(async () => {
    runtime.registerPlugin({
      id: PLUGIN_IDS.recolor, name: "Contract recolor", version: "1.0.0", apiVersion: `^${PluginApiVersion}`, entry: "test.js",
      permissions: ["document.read", "selection.read", "document.write", "chemistry.compute"],
      contributes: { commands: [{ id: RECOLOR_COMMAND, title: "Recolor t" }] }
    }, { commandHandlers: { [RECOLOR_COMMAND]: handler } });
  });
  await act(async () => { await runtime.invokeCommand(RECOLOR_COMMAND); });
  return refusal === undefined ? {} : { refusal };
}

let bridgeSequence = 0;

/**
 * A `tools/call` through a session's bridge, answered by the engine (the session listener and response of
 * AssistantToolsController.test.ts): the wait resolves from the response matching this session and request.
 */
async function callThroughSession(sessionId: string, name: string, input: unknown): Promise<McpBridgeResponse> {
  const listener = probe.listeners.get(sessionId);
  if (!listener) throw new Error(`No bridge listener for session ${sessionId}`);
  bridgeSequence += 1;
  const requestId = `contract-call-${bridgeSequence}`;
  const key = JSON.stringify([sessionId, requestId]);
  const answered = new Promise<McpBridgeResponse>(resolve => { probe.waiters.set(key, resolve); });
  try {
    listener({ sessionId, requestId, method: "tools/call", params: { name, arguments: input } });
    return await withinDeadline(answered, `the response to ${requestId}`);
  } finally {
    probe.waiters.delete(key);
  }
}

/** The tool result a bridge response carries, failing on a missing response or an MCP error envelope. */
function bridgeToolResult(response: McpBridgeResponse | undefined): PluginMcpToolResult {
  if (!response) throw new TypeError("The tools/call bridge gave no response");
  if (!("result" in response)) throw new TypeError(`The tools/call bridge answered with an error: ${response.error.message}`);
  return PluginAssistantToolResultSchema.parse(response.result);
}

/**
 * assistant-write: the Send captures only `t` and begins the assistant request; a tool session calls the
 * second plugin's contributed tool, whose handler applies the same text style patch through its bound
 * document API.
 */
async function sendAssistantRequest(app: MountedWindow, before: ChemDraftDocument): Promise<SendOutcome> {
  const runtime = app.runtime();
  let refusal: string | undefined;
  let sessionTools: readonly string[] | undefined;
  let toolResponse: McpBridgeResponse | undefined;
  const onAssistantToolCall = async (context: PluginCommandContext): Promise<PluginAssistantToolResult> => {
    const applyPatchApi = context.documents.applyPatch;
    if (!applyPatchApi) throw new Error("The shared tool has no bound document write");
    try {
      await applyPatchApi({ reason: "Recolor the caption", patch: recolorPatch(before) });
      return { content: [{ type: "text", text: "Recolored" }] };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      refusal = message;
      return { isError: true, content: [{ type: "text", text: message }] };
    }
  };
  await act(async () => {
    runtime.registerPlugin({
      id: PLUGIN_IDS.styler, name: "Contract styler", version: "1.0.0", apiVersion: `^${PluginApiVersion}`, entry: "worker.js",
      permissions: ["document.read", "selection.read", "document.write", "chemistry.compute", SharedAssistantToolPermission],
      contributes: { assistantTools: [{ name: SHARED_TOOL, description: "Recolor the selected caption.", inputSchema: { type: "object" } }] }
    }, { execution: "worker", onAssistantToolCall });
  });
  const send = async (context: PluginCommandContext) => {
    const assistant = context.assistant;
    if (!assistant) throw new Error("The assistant API is unavailable");
    const { requestId } = await assistant.beginRequest({ prompt: "Recolor the caption", label: "Recolor t" });
    const session = await assistant.createToolSession({ requestId });
    sessionTools = session.tools;
    toolResponse = await callThroughSession(session.sessionId, SHARED_TOOL, {});
    await assistant.closeToolSession({ sessionId: session.sessionId });
    await assistant.endRequest({ requestId });
  };
  await act(async () => {
    runtime.registerPlugin({
      id: PLUGIN_IDS.assistant, name: "Contract assistant", version: "1.0.0", apiVersion: `^${PluginApiVersion}`, entry: "test.js",
      permissions: [...AssistantCapabilityPermissions],
      contributes: { commands: [{ id: SEND_COMMAND, title: "Send" }] }
    }, { commandHandlers: { [SEND_COMMAND]: send } });
  });
  await act(async () => { await runtime.invokeCommand(SEND_COMMAND); });
  return { ...(refusal === undefined ? {} : { refusal }), ...(sessionTools ? { sessionTools } : {}),
    ...(toolResponse ? { toolResponse } : {}) };
}

let openSequence = 0;

/** Which row a callback serves: the shared drawing at an angle, or the refusal control. */
type RowKind = "drawing" | "control";

/**
 * The preconditions asserted before Send, on the document the open installed in the starting tab: the full
 * opened drawing is the fixture's, `t` alone is selected, B is stored neutral, the control's + keeps its
 * literal bond link, and history is empty. A failure here fails the row's setup, so every test of the row fails.
 */
function expectBeforeSend(kind: RowKind, opened: ChemDraftDocument, fixture: ChemDraftDocument, history: HistoryFlags) {
  expect(opened.pages, "before Send: the full opened drawing").toStrictEqual(fixture.pages);
  expect([...opened.selection.objectIds], "before Send: t alone is selected").toStrictEqual([TEXT_ID]);
  expect(atomShares(moleculeOf(opened, "B")), "before Send: B is stored neutral").toStrictEqual(NEUTRAL_ETHANE);
  if (kind === "control") expect(markOf(opened, "plus").anchor, "before Send: the literal bond link").toStrictEqual(BOND_LINK);
  expect(history, "before Send: history is empty").toStrictEqual(NO_HISTORY);
}

/**
 * One request-bound write from a fresh open of `input.fixture` into the window's starting tab: the edit
 * or the refusal. The callback closes over its window and starting tab; every read names that tab.
 */
async function runRequestWrite(app: MountedWindow, id: RequestProducerId, kind: RowKind, input: ElectronMarkCallbackInput,
  keep: (observation: RequestObservation) => void): Promise<ElectronMarkProducerResult> {
  openSequence += 1;
  const { path, displayName } = casePath(app.platform, `${id}-${input.angle}-${openSequence}`);
  const opened = await app.openNativeEnvelope(workflow.createNativeSavePayload(input.fixture).contents, path, displayName);
  const tabId = app.startingTabId;
  const before = app.read(tabId);
  const historyAtSend = app.history();
  expectBeforeSend(kind, before, input.fixture, historyAtSend);
  probe.state.events = [];
  probe.state.verifyCalls = [];
  probe.state.checkFinalCalls = [];
  probe.state.readPresent = () => app.readOptional(tabId);
  const outcome = id === "plugin-write" ? await sendPluginRequest(app, before) : await sendAssistantRequest(app, before);
  probe.state.readPresent = undefined;
  const after = app.read(tabId);
  const historyAfter = app.history();
  const events = [...probe.state.events];
  const verifyCalls = [...probe.state.verifyCalls];
  const checkFinalCalls = [...probe.state.checkFinalCalls];
  const verified = verifyCalls[0];
  if (!verified) throw new Error(`${id}: the shared verification never ran (${outcome.refusal ?? "no refusal"})`);
  const action = `${id}: updateObject(t, style.color = ${RECOLOR})`;
  const base = { startingTabId: tabId, openedTabId: opened.tabId, activeTabAfter: app.activeTabId(), tabCountAfter: app.tabCount(),
    fixture: input.fixture, opened: before, historyAtSend, historyAfter, events, verifyCalls, checkFinalCalls, outcome,
  };
  if (outcome.refusal !== undefined) {
    keep(base);
    const refusal: ElectronMarkRefusalResult = {
      kind: "refusal", harness: "mounted", action, before, after, message: outcome.refusal,
      historyUnchanged: isDeepStrictEqual(historyAfter, historyAtSend)
    };
    return refusal;
  }
  await app.command("edit.undo");
  const afterOneUndo = { document: app.read(tabId), history: app.history() };
  keep({ ...base, afterOneUndo });
  const edit: ElectronMarkEditResult = {
    kind: "edit", harness: "mounted", action, before, next: verified.draft, after, policy: PLUGIN_WRITE
  };
  return edit;
}

/** This package's partial callback record: exactly the two request-bound ids, closed over one window and its starting tab. */
function requestCallbacks(app: MountedWindow, kind: RowKind, keep: (observation: RequestObservation) => void): ElectronMarkMountedCallbacks {
  return {
    "plugin-write": input => runRequestWrite(app, "plugin-write", kind, input, keep),
    "assistant-write": input => runRequestWrite(app, "assistant-write", kind, input, keep)
  };
}

interface RowRun {
  readonly result: ElectronMarkProducerResult;
  readonly observation: RequestObservation;
  /** The ids the callback record supplied. */
  readonly callbackIds: readonly string[];
}

/** Mount a fresh window, build the callback record over it and run one producer through the shared table. */
async function runRow(platform: Platform, id: RequestProducerId, angle: ElectronMarkAngle, fixture: ChemDraftDocument,
  kind: RowKind): Promise<RowRun> {
  return withMountedWindow(platform, async app => {
    let observation: RequestObservation | undefined;
    const callbacks = requestCallbacks(app, kind, seen => { observation = seen; });
    const result = await runElectronMarkProducer(id, { angle, fixture, mounted: callbacks });
    if (!observation) throw new Error(`${id} at ${angle}°: the callback kept no observation`);
    return { result, observation, callbackIds: Object.keys(callbacks) };
  });
}

// ---------------------------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------------------------

let rdkit: ElectronMarkRdkit;
beforeAll(async () => {
  installDomRdkitLoader();
  rdkit = await ensureRdkit();
}, 60_000);
afterAll(() => {
  resetRdkitForTesting();
});

const ROW_TIMEOUT = 120_000;

describe("request-bound producer entries in the shared table", () => {
  for (const id of REQUEST_IDS) {
    it(`${id} is a mounted entry that may return an edit or a refusal and declares exactly the checks this suite runs`, () => {
      const producer = ELECTRON_MARK_PRODUCERS[id];
      expect(producer.family).toBe("mounted");
      expect(producer.harness).toBe("mounted");
      expect([...producer.results]).toStrictEqual(["edit", "refusal"]);
      expect([...producer.checks].sort()).toStrictEqual([...SUITE_CHECKS].sort());
    });

    it(`${id} fails on a missing mounted callback`, async () => {
      await expect(runElectronMarkProducer(id, { angle: 0, fixture: requestFixture(0), mounted: {} }))
        .rejects.toThrow(`No mounted callback for producer ${id}`);
    });
  }
});

/** Where the row's document a check reads was left: the accepted edit's, or the refused write's tab document. */
function installedDocument(result: ElectronMarkProducerResult): ChemDraftDocument | undefined {
  if (result.kind === "edit") return result.after;
  if (result.kind === "refusal") return result.after;
  return undefined;
}

/** The opened drawing's pages with only `t`'s style color changed to #123456: the one change an accepted write may make. */
function openedPagesRecolored(opened: ChemDraftDocument): ChemDraftDocument["pages"] {
  return opened.pages.map(page => ({
    ...page,
    objects: page.objects.map(object => object.type === "text" && object.id === TEXT_ID
      ? { ...object, style: { ...object.style, color: RECOLOR } }
      : object)
  }));
}

/** The stored style color of `t` in `document`, read without throwing. */
function captionColor(document: ChemDraftDocument | undefined): unknown {
  const caption = document && pageObjects(document).find(object => object.type === "text" && object.id === TEXT_ID);
  return caption?.type === "text" ? caption.style.color : undefined;
}

/**
 * The checks of an accepted request write, one assertion each, read from the row's observation (built in
 * its hook). They run at every angle; at 90° and 180°, where `lone-pair-link-moves-on-rotated-molecule`
 * used to refuse the write, the first is the ledger's own test of the fix and the rest run beside it.
 */
interface AcceptedCheck {
  readonly name: string;
  readonly check: (run: RowRun) => void;
}

const ACCEPTED_CHECKS: readonly AcceptedCheck[] = [
  {
    name: "the request write is accepted as an edit",
    check: ({ result }) => { expect(result.kind).toBe("edit"); }
  },
  {
    name: "the shared verification resolves before the gesture gate, and the final scope re-check runs inside it",
    check: ({ observation }) => { expect([...observation.events]).toStrictEqual([...ACCEPTED_EVENTS]); }
  },
  {
    name: "history.checkFinal (assertNormalizedWriteScope) runs once, on the Send scope {t}",
    check: ({ observation }) => {
      expect(observation.checkFinalCalls.map(call => [...call.scope])).toStrictEqual([[TEXT_ID]]);
    }
  },
  {
    name: "the final re-check judges the verified proposal before the write is installed, and passes the document installed",
    check: ({ result, observation }) => {
      const verified = observation.verifyCalls[0];
      const check = observation.checkFinalCalls[0];
      const presentAtCheck = check?.presentAtCall;
      const installed = installedDocument(result);
      expect({
        verifiedProposal: verified !== undefined && check !== undefined && sameDrawing(check.draft, verified.draft),
        notYetInstalled: presentAtCheck !== undefined && sameDrawing(presentAtCheck, observation.opened),
        installed: check !== undefined && installed !== undefined && sameDrawing(check.final, installed)
      }).toStrictEqual({ verifiedProposal: true, notYetInstalled: true, installed: true });
    }
  },
  {
    name: "the installed drawing is the opened drawing with only t's style color changed, coordinates included, and the selection is unchanged",
    check: ({ result, observation }) => {
      const installed = installedDocument(result);
      expect(installed && { pages: installed.pages, selection: installed.selection })
        .toStrictEqual({ pages: openedPagesRecolored(observation.opened), selection: observation.opened.selection });
    }
  },
  {
    name: "the guard: the shared verifier ran on the opened drawing and accepted, and the final scope re-check on {t} judged the opened drawing recolored",
    check: ({ observation }) => {
      const verified = observation.verifyCalls[0];
      const check = observation.checkFinalCalls[0];
      expect({
        verifierAccepted: observation.verifyCalls.length === 1 && observation.events.includes("verify:end")
          && verified !== undefined && sameDrawing(verified.before, observation.opened),
        reCheckBefore: check !== undefined && sameDrawing(check.before, observation.opened),
        reCheckScope: check ? [...check.scope] : undefined,
        reCheckFinal: check !== undefined && isDeepStrictEqual(check.final.pages, openedPagesRecolored(observation.opened))
      }).toStrictEqual({ verifierAccepted: true, reCheckBefore: true, reCheckScope: [TEXT_ID], reCheckFinal: true });
    }
  },
  {
    name: "t is recolored #123456 and stays selected alone",
    check: ({ result }) => {
      const installed = installedDocument(result);
      expect({ color: captionColor(installed), selection: installed ? [...installed.selection.objectIds] : undefined })
        .toStrictEqual({ color: RECOLOR, selection: [TEXT_ID] });
    }
  },
  {
    name: "the write records one history entry: one Edit > Undo restores the opened drawing and leaves nothing to undo",
    check: ({ observation }) => {
      const undone = observation.afterOneUndo;
      expect({
        afterWrite: observation.historyAfter,
        oneUndoRestoresOpened: undone !== undefined && sameDrawing(undone.document, observation.opened),
        afterOneUndo: undone?.history
      }).toStrictEqual({
        afterWrite: { canUndo: "true", canRedo: "false" },
        oneUndoRestoresOpened: true,
        afterOneUndo: { canUndo: "false", canRedo: "true" }
      });
    }
  },
  {
    // The shared helper's commit-guard call returns [] for the PLUGIN_WRITE exemption by construction
    // (commitChemistryGuard.ts), so it is not counted as evidence here: the guard is the check above.
    name: "object ids, literal links and sums, base charges, graphs and identity of A and B from regenerated molfiles",
    check: ({ result }) => {
      expect(() => expectEditChemistry(editOf(result), rdkit, { smiles: DRAWING_SMILES })).not.toThrow();
    }
  },
  {
    name: "every mark keeps its committed owner and stored link",
    check: ({ result }) => { expect(() => expectEditOwners(editOf(result), {})).not.toThrow(); }
  }
];

/**
 * Ledger entry lone-pair-link-moves-on-rotated-molecule, fixed by job rot-pin (2026-12-11): at 90° and
 * 180° the write's own normalization used to move the stored atom link of the lone pair lp (A/o to A/c),
 * so the shared verifier refused the text-only write ("Desktop normalization would change the atom
 * associated with electron mark "lp"."). The stored link wins: normalization keeps lp on A/o and the
 * write is accepted. There the former defect pin now proves why, the former expected failure is an
 * ordinary test, and the remaining accepted-write checks run as at 0° and 37°.
 */
const LONE_PAIR_DEFECT = "lone-pair-link-moves-on-rotated-molecule";
const LONE_PAIR_LINK_MOVES: ReadonlySet<ElectronMarkAngle> = new Set<ElectronMarkAngle>([90, 180]);

describe.each(PLATFORMS)("request-bound electron-mark producers, mounted (%s)", platform => {
  for (const id of REQUEST_IDS) {
    for (const angle of ELECTRON_MARK_ANGLES) {
      describe(`${id} | ${angle}°`, () => {
        const label = `${id} | ${angle}°`;
        let run: RowRun | undefined;
        beforeAll(async () => {
          run = await runRow(platform, id, angle, requestFixture(angle), "drawing");
        }, ROW_TIMEOUT);
        const seen = (): RowRun => {
          if (!run) throw new TypeError(`${label}: the row did not run`);
          return run;
        };

        it(`${label} | the callback record holds exactly plugin-write and assistant-write; the fixture opens into the starting tab, where the write stays`, () => {
          const { observation, callbackIds } = seen();
          expect({ callbackIds: [...callbackIds], opened: observation.openedTabId, active: observation.activeTabAfter,
            tabs: observation.tabCountAfter })
            .toStrictEqual({ callbackIds: [...REQUEST_IDS], opened: observation.startingTabId, active: observation.startingTabId, tabs: 1 });
        });

        it(`${label} | before Send (asserted by the callback before the command): the full opened drawing, t alone selected, B stored neutral, the stored links literal and history empty`, () => {
          const { observation } = seen();
          expect([...observation.opened.selection.objectIds]).toStrictEqual([TEXT_ID]);
          expect(atomShares(moleculeOf(observation.opened, "B"))).toStrictEqual(NEUTRAL_ETHANE);
          expect(storedMarkView(observation.opened)).toStrictEqual(storedMarkView(observation.fixture));
          expect(observation.historyAtSend).toStrictEqual(NO_HISTORY);
        });

        it(`${label} | shared verification (verifyDesktopRequestWrite) ran once on the Send scope {t}, with the authored proposal recoloring t`, () => {
          const { observation } = seen();
          expect(observation.verifyCalls).toHaveLength(1);
          const verified = observation.verifyCalls[0]!;
          expect([...verified.scope]).toStrictEqual([TEXT_ID]);
          expect(sameDrawing(verified.before, observation.opened)).toBe(true);
          expect(textOf(verified.draft, TEXT_ID).style.color).toBe(RECOLOR);
        });

        if (id === "assistant-write") {
          it(`${label} | the tool session lists the second plugin's contributed tool and its tools/call bridge answered`, () => {
            const { outcome } = seen().observation;
            expect([...(outcome.sessionTools ?? [])]).toContain(SHARED_TOOL);
            expect(() => bridgeToolResult(outcome.toolResponse)).not.toThrow();
          });
          if (!LONE_PAIR_LINK_MOVES.has(angle)) {
            it(`${label} | the accepted tool call answers exactly "Recolored", with no isError`, () => {
              expect(bridgeToolResult(seen().observation.outcome.toolResponse))
                .toStrictEqual({ content: [{ type: "text", text: "Recolored" }] });
            });
          }
        }

        if (LONE_PAIR_LINK_MOVES.has(angle)) {
          // Used to pin ledger lone-pair-link-moves-on-rotated-molecule (the verifier refused the write because
          // normalization moved lp's link from A/o to A/c). The stored link wins: normalization keeps lp on A/o.
          it(`${LONE_PAIR_DEFECT} (fixed) | ${label} | normalization keeps lp's link and owner on A/o, so the shared verifier accepts the write`, () => {
            const { result, observation } = seen();
            expect(result.kind).toBe("edit");
            expect([...observation.events]).toStrictEqual([...ACCEPTED_EVENTS]);
            const verified = observation.verifyCalls[0];
            if (!verified) throw new TypeError(`${label}: the shared verification never ran`);
            const pageId = firstPageOf(verified.draft).id;
            const ao = ownerTriple(pageId, "A", "o");
            expect(ownerTriples(verified.draft).get(markKey(pageId, "lp"))?.link).toBe(ao);
            const normalized = workflow.normalizeCommittedDocument(verified.draft);
            expect(ownerTriples(normalized).get(markKey(pageId, "lp"))).toStrictEqual({ owner: ao, link: ao });
            if (id === "assistant-write") {
              expect([...(observation.outcome.sessionTools ?? [])]).toContain(SHARED_TOOL);
              expect(bridgeToolResult(observation.outcome.toolResponse))
                .toStrictEqual({ content: [{ type: "text", text: "Recolored" }] });
            }
          });

          // Used to be the expected failure of ledger lone-pair-link-moves-on-rotated-molecule.
          it(`${LONE_PAIR_DEFECT} (fixed) | ${label} | the request write is accepted as an edit`, () => {
            expect(seen().result.kind).toBe("edit");
          });
          // The remaining accepted-write checks (the first is the test above).
          for (const { name, check } of ACCEPTED_CHECKS.slice(1)) {
            it(`${label} | ${name}`, () => { check(seen()); });
          }
        } else {
          for (const { name, check } of ACCEPTED_CHECKS) {
            it(`${label} | ${name}`, () => { check(seen()); });
          }
        }
      });
    }

    describe(`${id} | refusal control: unselected neutral B with a plain bond-anchored +`, () => {
      const label = `${id} | refusal control`;
      let run: RowRun | undefined;
      beforeAll(async () => {
        run = await runRow(platform, id, 0, refusalControlFixture(), "control");
      }, ROW_TIMEOUT);
      const seen = (): RowRun => {
        if (!run) throw new TypeError(`${label}: the row did not run`);
        return run;
      };
      const refused = (): ElectronMarkRefusalResult => refusalOfResult(seen().result);

      it(`${label} | before Send (asserted by the callback before the command): the full opened drawing, t alone selected, B stored neutral, the bond link literal and history empty`, () => {
        const { observation } = seen();
        expect([...observation.opened.selection.objectIds]).toStrictEqual([TEXT_ID]);
        expect(atomShares(moleculeOf(observation.opened, "B"))).toStrictEqual(NEUTRAL_ETHANE);
        expect(markOf(observation.opened, "plus").anchor).toStrictEqual(BOND_LINK);
        expect(storedMarkView(observation.opened)).toStrictEqual(storedMarkView(observation.fixture));
        expect(observation.historyAtSend).toStrictEqual(NO_HISTORY);
      });

      it(`${label} | normalizing the verified proposal charges B and keeps the + on its bond link`, () => {
        const { observation } = seen();
        const verified = observation.verifyCalls[0];
        if (!verified) throw new TypeError(`${label}: the shared verification never ran`);
        const normalized = workflow.normalizeCommittedDocument(verified.draft);
        expect(atomShares(moleculeOf(normalized, "B"))).toStrictEqual({
          b0: { formalCharge: 1, markCharge: 1, markRadicals: 0 },
          b1: { formalCharge: 0, markCharge: 0, markRadicals: 0 }
        });
        expect(markOf(normalized, "plus").anchor).toStrictEqual(BOND_LINK);
        const pageId = firstPageOf(normalized).id;
        expect(ownerTriples(normalized).get(markKey(pageId, "plus"))).toStrictEqual({ owner: ownerTriple(pageId, "B", "b0"), link: null });
      });

      it(`${label} | shared verification ran once on the Send scope {t} and refused before the gesture gate`, () => {
        const { observation } = seen();
        expect(observation.verifyCalls).toHaveLength(1);
        expect([...observation.verifyCalls[0]!.scope]).toStrictEqual([TEXT_ID]);
        expect([...observation.events]).toStrictEqual([...REFUSED_EVENTS]);
        expect(observation.checkFinalCalls).toHaveLength(0);
      });

      it(`${label} | the write is refused with the unselected-B sentence`, () => {
        expect(refused().message).toContain(B_REFUSAL);
      });

      if (id === "assistant-write") {
        it(`${label} | the tool session lists the shared tool and its tools/call bridge answers an error result with the unselected-B sentence`, () => {
          const { outcome } = seen().observation;
          expect([...(outcome.sessionTools ?? [])]).toContain(SHARED_TOOL);
          expect(bridgeToolResult(outcome.toolResponse))
            .toStrictEqual({ isError: true, content: [{ type: "text", text: expect.stringContaining(B_REFUSAL) }] });
        });
      }

      it(`${label} | t, B, the + and the history are unchanged`, () => {
        const { observation } = seen();
        const refusal = refused();
        const after = refusal.after;
        if (!after) throw new TypeError(`${label}: the refusal kept no document`);
        expect(after).toStrictEqual(refusal.before);
        expect(sameDrawing(after, refusal.before)).toBe(true);
        expect(textOf(after, TEXT_ID)).toStrictEqual(textOf(refusal.before, TEXT_ID));
        expect(moleculeGraph(moleculeOf(after, "B"))).toStrictEqual(moleculeGraph(moleculeOf(refusal.before, "B")));
        expect(atomShares(moleculeOf(after, "B"))).toStrictEqual(NEUTRAL_ETHANE);
        expect(regeneratedIdentity(rdkit, moleculeOf(after, "B"))).toStrictEqual(smilesIdentity(rdkit, DRAWING_SMILES.B));
        expect(markOf(after, "plus")).toStrictEqual(markOf(refusal.before, "plus"));
        expect(refusal.historyUnchanged).toBe(true);
        expect(observation.historyAfter).toStrictEqual(NO_HISTORY);
      });
    });
  }
});
