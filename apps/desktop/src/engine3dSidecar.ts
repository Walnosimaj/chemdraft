import { moleculeToMolfileV2000, type MoleculeObject } from "@chemdraft/chem-core";
// One static import. Each function here used to run its own `import("@tauri-apps/api/core")`, and
// the fire-and-forget one in logEngine3dDiagnostic overlapped the session start's; under Vitest's
// module mocker the overlapping import resolved to the real module, not the test's mock. The browser
// build loads this module too: `invoke` throws only when called, and every caller here handles that.
import { invoke } from "@tauri-apps/api/core";
import { nativeBondOrderResolution } from "@chemdraft/layout-engine";
import {
  Engine3DProtocolVersion,
  createEngine3DBondSignature,
  createEngine3DGraphSignature,
  formatEngine3DMessage,
  parseEngine3DMessageLine,
  type Engine3DBeginDragRequest,
  type Engine3DCoordinate,
  type Engine3DCoordinateReason,
  type Engine3DCreateSessionRequest,
  type Engine3DEndDragRequest,
  type Engine3DEvent,
  type Engine3DForceFieldReport,
  type Engine3DReadyCapabilities,
  type Engine3DRequest,
  type Engine3DSessionInput,
  type Engine3DSessionRequest,
  type Engine3DUpdateDragRequest
} from "@chemdraft/engine3d-api";
import { refineWorkspaceSeed } from "./conformerClient";
// The module host only: it imports no adapter, loader, glue or wasm. Those are reached only from
// the worker it starts (engine3dWasm/engine3dWorker.ts), so nothing heavy loads at startup.
import { createEngine3dModuleTransport, createEngine3dModuleWorker } from "./engine3dWasm/engine3dModuleHost";

export interface Engine3dSidecarStatus {
  available: boolean;
  protocolVersion: number;
  source: "environment" | "bundled" | "missing" | string;
  envVar: string;
  envOverridePath?: string;
  resolvedPath?: string;
  bundledBinaryName: string;
  targetTriple: string;
  /** The shell was started with CHEMDRAFT_ENGINE3D_LOG=1 (see `logEngine3dDiagnostic`). */
  logEnabled?: boolean;
}

export interface Engine3dSidecarSessionOutput {
  processSessionId: string;
  stdoutLines: string[];
  stderr: string;
  exited: boolean;
  exitCode?: number;
  /**
   * The reply's number on its session handle, from 1 in the order its requests were dispatched. The
   * reducer drops a reply whose number is not above the state's `lastSeq`, so the late reply to an
   * earlier request never overwrites the reply to a newer one.
   */
  seq?: number;
  /**
   * The transport stopped waiting for the engine: a deadline passed, no reply came. The reducer
   * closes the session; a start that gets it fails as one that never became ready.
   */
  timedOut?: boolean;
}

/** One running session on a transport. It travels in the state the caller owns, never in a module-level map. */
export interface Engine3dSessionHandle {
  readonly processSessionId: string;
}

/**
 * How the session functions reach the 3D engine. The Tauri transport sends each request to the
 * native helper through the shell's four session commands and runs every session; the module's
 * transport (`createDefaultEngine3dTransport`) is built in but chosen only by a status `source`
 * of exactly "module", which the shell never reports.
 */
export interface Engine3dTransport {
  start(lines: string[], options: { tabId?: string }): Promise<{ handle: Engine3dSessionHandle; output: Engine3dSidecarSessionOutput }>;
  send(handle: Engine3dSessionHandle, lines: string[]): Promise<Engine3dSidecarSessionOutput>;
  poll(handle: Engine3dSessionHandle): Promise<Engine3dSidecarSessionOutput>;
  stop(handle: Engine3dSessionHandle): Promise<Engine3dSidecarSessionOutput>;
  /**
   * True while a request is unanswered or held by the transport. The Tauri transport holds
   * nothing: the helper processes every update. A transport that replaces a held updateDrag with
   * a newer one changes the path the engine relaxes along, so the settled shape can differ; that
   * may happen only when a reply takes over 250 ms, and each replacement must be counted in the
   * diagnostic log.
   */
  busy(handle: Engine3dSessionHandle): boolean;
}

export interface Engine3dWorkspaceSessionState {
  processSessionId: string;
  /** The transport's handle for this session; a state built by hand has none until its first call. */
  handle?: Engine3dSessionHandle;
  /** The document tab the session was opened for. */
  tabId?: string;
  /** The `seq` of the newest reply applied. */
  lastSeq?: number;
  sessionId?: string;
  requestSerial: number;
  capabilities?: Engine3DReadyCapabilities;
  coords3dByAtomId?: Readonly<Record<string, Engine3DCoordinate>>;
  coordinateRevision: number;
  lastCoordinateReason?: Engine3DCoordinateReason;
  energy?: number;
  forceField?: Engine3DForceFieldReport;
  stderr?: string;
  closed: boolean;
  exited: boolean;
  exitCode?: number;
  selectedAtomIds: readonly string[];
  warnings: string[];
  errors: string[];
  stereo?: Engine3dSessionStereoGuard;
}

export interface Engine3dWorkspaceStartOptions {
  input: Engine3DSessionInput;
  warnings?: readonly string[];
  checkStereo?: (coords: Readonly<Record<string, Engine3DCoordinate>>) => string | undefined;
  /** The document tab the session is for; handed to the transport's start. */
  tabId?: string;
  /** Abandons the start: a start that has not answered yet is stopped as soon as it does. */
  signal?: AbortSignal;
}

interface Engine3dSessionStereoGuard {
  input: Engine3DSessionInput;
  check: NonNullable<Engine3dWorkspaceStartOptions["checkStereo"]>;
  rejected: number;
  needsReseed: boolean;
  previousValidCoords?: Engine3dCoords;
  failedSeeds: { coords: Engine3dCoords; reason: string }[];
  warning?: { reason: string };
}

type Engine3dCoords = NonNullable<Engine3dWorkspaceSessionState["coords3dByAtomId"]>;

export interface Engine3dMoleculeSessionOptions {
  warnings?: string[];
  selectedAtomIds?: readonly string[];
  coords3dByAtomId?: Readonly<Record<string, Engine3DCoordinate>>;
}

const Engine3dWorkspaceReadyTimeoutMs = 12_000;
const Engine3dWorkspaceReadyPollMs = 80;
const Engine3dWorkspaceSettleTimeoutMs = 2_000;
const WorkspaceSeedRefinementWarning = "Could not refine the 3D starting shape. The structure may look bent.";
const Engine3dSettleTimedOutReason = "the sidecar timed out settling the tug";

let engine3dDiagnosticsEnabled = false;
// Whether the last status read selected the WebAssembly module. The shell's `source` is only ever
// "missing", "environment" or "bundled", so this stays false and the native helper runs every
// session. It is a value read at run time, not a constant, so the bundler keeps the worker branch
// and every build emits the engine3d worker.
let engine3dStatusSelectsModule = false;

/** Which engine a status reply's `source` selects: the module only for exactly `"module"`. */
export function engine3dEngineForStatusSource(source: unknown): "native" | "module" {
  return source === "module" ? "module" : "native";
}

export async function readEngine3dSidecarStatus(): Promise<Engine3dSidecarStatus | undefined> {
  try {
    const status = await invoke<Engine3dSidecarStatus>("engine3d_sidecar_status");
    engine3dDiagnosticsEnabled = status?.logEnabled === true;
    engine3dStatusSelectsModule = engine3dEngineForStatusSource(status?.source) === "module";
    return status;
  } catch {
    return undefined;
  }
}

/**
 * The webview's half of the opt-in Interactive 3D diagnostic (CHEMDRAFT_ENGINE3D_LOG=1, read by the
 * shell): session phases and how each press on the 3D view was routed (rotate, pull, flatten or
 * ignored), so a tester's stderr shows whether input reached the view at all next to the shell's
 * protocol lines. A no-op unless the last status read reported the log enabled. The line travels on
 * the status command because the app's command set is fixed by its ACL (build.rs, capabilities).
 */
export function logEngine3dDiagnostic(line: string): void {
  if (!engine3dDiagnosticsEnabled) return;
  void (async () => {
    await invoke("engine3d_sidecar_status", { diagnostic: line });
  })().catch(() => undefined);
}

/**
 * Why Interactive 3D cannot start, or `undefined` when it can (or when there is no desktop shell to
 * ask). The shell reports `available: false` when the bundled sidecar is missing or is one of the
 * `binaries/` placeholders (the files carrying "avogadro3d-sidecar placeholder"), on every platform.
 * Toolbars and menus then leave Interactive 3D out (`sessionUnavailableCommandIds`); this reason is
 * the status line for a click that arrives before the status did.
 */
export function engine3dSidecarDisabledReason(status: Engine3dSidecarStatus | undefined): string | undefined {
  if (!status || status.available) return undefined;
  if (status.envOverridePath?.trim()) {
    return `Interactive 3D isn't available: ${status.envVar} doesn't point to a runnable 3D engine`;
  }
  const triple = status.targetTriple ?? "";
  const platform = triple.includes("linux") ? "Linux "
    : triple.includes("apple-darwin") ? "macOS "
      : triple.includes("windows") ? "Windows "
        : "";
  return `Interactive 3D isn't available in this ${platform}build yet`;
}

async function startEngine3dSidecarSession(lines: string[] = []): Promise<Engine3dSidecarSessionOutput> {
  return await invoke<Engine3dSidecarSessionOutput>("engine3d_sidecar_start_session", { lines });
}

async function sendEngine3dSidecarSession(
  processSessionId: string,
  lines: string[]
): Promise<Engine3dSidecarSessionOutput> {
  return await invoke<Engine3dSidecarSessionOutput>("engine3d_sidecar_send_session", { processSessionId, lines });
}

async function pollEngine3dSidecarSession(processSessionId: string): Promise<Engine3dSidecarSessionOutput> {
  return await invoke<Engine3dSidecarSessionOutput>("engine3d_sidecar_poll_session", { processSessionId });
}

async function stopEngine3dSidecarSession(processSessionId: string): Promise<Engine3dSidecarSessionOutput> {
  return await invoke<Engine3dSidecarSessionOutput>("engine3d_sidecar_stop_session", { processSessionId });
}

/** The Tauri handle carries its own request counter, so each session numbers its replies from 1. */
interface TauriEngine3dSessionHandle extends Engine3dSessionHandle {
  replies?: number;
}

/**
 * Number a request on its handle as it is dispatched, and give its reply that number when it
 * arrives: a reply that arrives after the reply to a later request is then stale.
 */
async function numberTauriEngine3dReply(
  handle: TauriEngine3dSessionHandle, reply: () => Promise<Engine3dSidecarSessionOutput>
): Promise<Engine3dSidecarSessionOutput> {
  handle.replies = (handle.replies ?? 0) + 1;
  const seq = handle.replies;
  return { ...await reply(), seq };
}

/**
 * The shell's four session commands, unchanged. The helper answers every request, so the
 * transport holds nothing (never busy) and has no deadline of its own (never `timedOut`).
 */
export const tauriEngine3dTransport: Engine3dTransport = {
  async start(lines) {
    const output = await startEngine3dSidecarSession(lines);
    // The start is the handle's first request: nothing else can be sent before it has answered.
    const handle: TauriEngine3dSessionHandle = { processSessionId: output.processSessionId, replies: 1 };
    return { handle, output: { ...output, seq: 1 } };
  },
  send(handle, lines) {
    return numberTauriEngine3dReply(handle, () => sendEngine3dSidecarSession(handle.processSessionId, lines));
  },
  poll(handle) {
    return numberTauriEngine3dReply(handle, () => pollEngine3dSidecarSession(handle.processSessionId));
  },
  stop(handle) {
    return numberTauriEngine3dReply(handle, () => stopEngine3dSidecarSession(handle.processSessionId));
  },
  busy() {
    return false;
  }
};

/**
 * The WebAssembly module's transport: each session in a worker of its own running the vendored
 * module, logging through `logEngine3dDiagnostic` and stopping a session that does not answer
 * within the same 12 s the helper's start gets. The worker factory's default is the literal
 * `new Worker(new URL("./engine3dWorker.ts", import.meta.url), { type: "module" })`
 * (`createEngine3dModuleWorker`), the one form Vite bundles a worker from.
 */
export function createDefaultEngine3dTransport(workerFactory: () => Worker = createEngine3dModuleWorker): Engine3dTransport {
  return createEngine3dModuleTransport({ workerFactory, log: logEngine3dDiagnostic, deadlineMs: Engine3dWorkspaceReadyTimeoutMs });
}

// Which transport. Each value holds a transport object, never a session: sessions and their
// handles live in the caller's state.
let engine3dTestTransport: Engine3dTransport | undefined;
let engine3dModuleTransport: Engine3dTransport | undefined;

/** Install a transport for tests; without an argument, restore the default choice (the Tauri transport). */
export function setEngine3dTransportForTesting(transport?: Engine3dTransport): void {
  engine3dTestTransport = transport;
}

/** A test's transport; else the module's when the last status read selected it; else the Tauri transport. */
function currentEngine3dTransport(): Engine3dTransport {
  if (engine3dTestTransport) return engine3dTestTransport;
  if (engine3dStatusSelectsModule) {
    engine3dModuleTransport ??= createDefaultEngine3dTransport();
    return engine3dModuleTransport;
  }
  return tauriEngine3dTransport;
}

/** The state's handle, or one for a state built by hand around its process session id. */
function engine3dSessionHandle(state: Engine3dWorkspaceSessionState): Engine3dSessionHandle {
  return state.handle ?? { processSessionId: state.processSessionId };
}

export function createEngine3dSessionInputFromMolecule(
  molecule: MoleculeObject,
  options: Engine3dMoleculeSessionOptions = {}
): Engine3DSessionInput {
  const atomIdByMolfileIndex = molecule.atoms.map((atom) => atom.id);
  const bonds = molecule.bonds.map((bond) => ({
    id: bond.id,
    fromAtomId: bond.fromAtomId,
    toAtomId: bond.toAtomId,
    order: bond.order
  }));

  return {
    // Geometry spelling for the 3D engine: an abbreviated label goes as the dummy "*" it can
    // place. CIP perception spells its own molfile (stereoPerceptionMolfile, R-groups) and never
    // reads this one.
    molfile: moleculeToMolfileV2000(molecule, {
      unknownBondOrders: "refuse",
      fromDocFrame: true,
      warnings: options.warnings,
      kekuleBondOrders: nativeBondOrderResolution(molecule.atoms, molecule.bonds).kekuleOrders
    }).contents,
    format: "molfile-v2000",
    atomIdByMolfileIndex,
    graphSignature: createEngine3DGraphSignature({
      atoms: molecule.atoms.map((atom) => ({ id: atom.id, element: atom.element })),
      bonds
    }),
    bondSignature: createEngine3DBondSignature(bonds),
    selectedAtomIds: options.selectedAtomIds,
    coords3dByAtomId: options.coords3dByAtomId ?? initialEngine3dCoordsFromMolecule2d(molecule)
  };
}

export async function openEngine3dWorkspaceSession(
  options: Engine3dWorkspaceStartOptions
): Promise<Engine3dWorkspaceSessionState> {
  const warnings = [...(options.warnings ?? [])];
  const { signal, tabId } = options;
  if (signal?.aborted) throw engine3dWorkspaceStartAbandoned();
  const input = await prepareEngine3dWorkspaceInput(options, warnings);
  if (signal?.aborted) throw engine3dWorkspaceStartAbandoned();
  const createRequest: Engine3DCreateSessionRequest = {
    protocolVersion: Engine3DProtocolVersion,
    type: "createSession",
    requestId: "engine3d-1",
    input
  };
  const transport = currentEngine3dTransport();
  // A start cannot be stopped before it answers: until then there is no handle to stop.
  const { handle, output: started } = await transport.start(
    [engine3dProtocolLine(createRequest)], tabId === undefined ? {} : { tabId });
  const abandon = async () => {
    try {
      await transport.stop(handle);
    } catch {
      // The session may already have exited.
    }
    return engine3dWorkspaceStartAbandoned();
  };
  if (signal?.aborted) throw await abandon();
  let state = reduceEngine3dSidecarOutput({
    ...createInitialEngine3dWorkspaceSessionState(started.processSessionId),
    handle,
    ...(tabId === undefined ? {} : { tabId }),
    warnings,
    stereo: options.checkStereo ? {
      input, check: options.checkStereo, rejected: 0, needsReseed: false,
      failedSeeds: []
    } : undefined
  }, started);
  // The reducer runs the caller's stereo check, which may abort: an abort during it still stops the session.
  if (signal?.aborted) throw await abandon();
  if (started.timedOut) throw engine3dWorkspaceNotReady();
  if (engine3dWorkspaceSessionSettled(state)) {
    return finalizeEngine3dWorkspaceSession(state);
  }

  const deadline = Date.now() + Engine3dWorkspaceReadyTimeoutMs;
  while (Date.now() < deadline) {
    await sleepEngine3dWorkspaceReadyPoll();
    if (signal?.aborted) throw await abandon();
    let polled: Engine3dSidecarSessionOutput;
    try {
      polled = await transport.poll(handle);
    } catch (error) {
      // An abort while the poll was out wins over the poll's own failure, and still stops the session.
      if (signal?.aborted) throw await abandon();
      throw error;
    }
    if (signal?.aborted) throw await abandon();
    // A stale reply is dropped whole, its timeout included: it cannot end a start a newer reply kept alive.
    const fresh = engine3dReplyIsFresh(state, polled);
    state = reduceEngine3dSidecarOutput(state, polled);
    // Checked again after the reducer, whose stereo check may abort: never resolve an abandoned start.
    if (signal?.aborted) throw await abandon();
    if (fresh && polled.timedOut) throw engine3dWorkspaceNotReady();
    if (engine3dWorkspaceSessionSettled(state)) {
      return finalizeEngine3dWorkspaceSession(state);
    }
  }

  try {
    state = reduceEngine3dSidecarOutput(state, await transport.stop(handle));
  } catch {
    // The session may have exited while the renderer was waiting for startup output.
  }
  throw engine3dWorkspaceNotReady();
}

function engine3dWorkspaceNotReady(): Error {
  return new Error(`Interactive 3D sidecar did not become ready within ${Engine3dWorkspaceReadyTimeoutMs / 1000} seconds.`);
}

/** An abandoned start fails as a session that closed before it sent coordinates. */
function engine3dWorkspaceStartAbandoned(): Error {
  return new Error("Interactive 3D sidecar failed to start: the sidecar session closed before sending coordinates");
}

async function prepareEngine3dWorkspaceInput(
  { input, checkStereo }: Engine3dWorkspaceStartOptions,
  warnings: string[]
): Promise<Engine3DSessionInput> {
  const { atomIdByMolfileIndex, coords3dByAtomId, molfile } = input;
  const seed = coords3dByAtomId && engine3dCoordsInAtomOrder(atomIdByMolfileIndex, coords3dByAtomId);
  if (!seed?.length) return input;

  // The sidecar's short UFF startup pass cannot repair some warped ETKDG
  // macrocycles. Reuse the worker's refinement of this exact embed before UFF.
  const outcome = await refineWorkspaceSeed(molfile, seed);
  if (!outcome || outcome.status === "skipped") return input;

  if (outcome.status === "refined" && outcome.coords.length === seed.length && outcome.coords.every(Number.isFinite)) {
    const refined = outcome.coords;
    const positions = Object.fromEntries(atomIdByMolfileIndex.map((id, i) => [id, {
      x: refined[3 * i], y: refined[3 * i + 1], z: refined[3 * i + 2]
    }]));
    if (!checkStereo?.(positions)) return { ...input, coords3dByAtomId: positions };
  }
  warnings.push(WorkspaceSeedRefinementWarning);
  return input;
}

export async function pollEngine3dWorkspaceSessionState(
  state: Engine3dWorkspaceSessionState
): Promise<Engine3dWorkspaceSessionState> {
  if (state.closed || state.exited) {
    return state;
  }
  const handle = engine3dSessionHandle(state);
  return reduceEngine3dSidecarOutput({ ...state, handle }, await currentEngine3dTransport().poll(handle));
}

export async function beginEngine3dWorkspaceDrag(
  state: Engine3dWorkspaceSessionState,
  atomId: string,
  reseed = false
): Promise<Engine3dWorkspaceSessionState> {
  if (!state.sessionId || state.closed || state.exited) {
    return state;
  }
  if (state.stereo) state = {
    ...state, stereo: { ...state.stereo, rejected: 0, warning: undefined, needsReseed: reseed || state.stereo.needsReseed }
  };
  state = await reseedEngine3dWorkspaceIfNeeded(state);
  return beginEngine3dWorkspaceDragFromState(state, atomId);
}

async function beginEngine3dWorkspaceDragFromState(
  state: Engine3dWorkspaceSessionState, atomId: string
): Promise<Engine3dWorkspaceSessionState> {
  if (!state.sessionId || state.closed || state.exited || state.stereo?.needsReseed || engine3dDragStereoBlocked(state)) return state;
  const request: Engine3DBeginDragRequest = {
    protocolVersion: Engine3DProtocolVersion,
    type: "beginDrag",
    requestId: nextEngine3dRequestId(state),
    sessionId: state.sessionId,
    atomId
  };
  return sendEngine3dWorkspaceRequest(state, request);
}

export async function updateEngine3dWorkspaceDrag(
  state: Engine3dWorkspaceSessionState,
  atomId: string,
  target: Engine3DCoordinate
): Promise<Engine3dWorkspaceSessionState> {
  if (!state.sessionId || state.closed || state.exited || engine3dDragStereoBlocked(state)) {
    return state;
  }
  state = await reseedEngine3dWorkspaceIfNeeded(state, atomId);
  if (!state.sessionId || state.closed || state.exited || state.stereo?.needsReseed || engine3dDragStereoBlocked(state)) return state;
  const request: Engine3DUpdateDragRequest = {
    protocolVersion: Engine3DProtocolVersion,
    type: "updateDrag",
    requestId: nextEngine3dRequestId(state),
    sessionId: state.sessionId,
    atomId,
    target
  };
  return sendEngine3dWorkspaceRequest(state, request);
}

export async function endEngine3dWorkspaceDrag(
  state: Engine3dWorkspaceSessionState,
  atomId: string,
  cancelled = false
): Promise<Engine3dWorkspaceSessionState> {
  if (!state.sessionId || state.closed || state.exited || engine3dDragStereoBlocked(state)) {
    return state;
  }
  state = await reseedEngine3dWorkspaceIfNeeded(state, atomId);
  if (!state.sessionId || state.closed || state.exited || state.stereo?.needsReseed || engine3dDragStereoBlocked(state)) return state;
  const request: Engine3DEndDragRequest = {
    protocolVersion: Engine3DProtocolVersion,
    type: "endDrag",
    requestId: nextEngine3dRequestId(state),
    sessionId: state.sessionId,
    atomId,
    cancelled
  };
  let next = await sendEngine3dWorkspaceRequest(state, request);
  const deadline = Date.now() + Engine3dWorkspaceSettleTimeoutMs;
  // A long settle can finish after the native send's output window. Drain it
  // under the same gesture's guard, before the next beginDrag resets its budget.
  const awaitingSettle = () => next.stereo && !next.closed && !next.exited && next.errors.length === state.errors.length &&
    !(next.coordinateRevision > state.coordinateRevision && next.lastCoordinateReason === "settle");
  while (awaitingSettle() && Date.now() < deadline) {
    await sleepEngine3dWorkspaceReadyPoll();
    next = await pollEngine3dWorkspaceSessionState(next);
  }
  if (awaitingSettle()) {
    // Retire this session before allowing the next action to consume coordinates.
    // Keep the validated frame at the deadline, even if shutdown delivers a late reply.
    const retired = await closeEngine3dWorkspaceSession(next);
    next = { ...next, closed: true, exited: retired.exited, errors: retired.errors, stereo: {
      ...next.stereo!, warning: { reason: Engine3dSettleTimedOutReason }
    } };
  }
  return next;
}

export function engine3dDragStereoBlocked(state: Engine3dWorkspaceSessionState): boolean {
  return (state.stereo?.rejected ?? 0) >= 2;
}

async function reseedEngine3dWorkspaceIfNeeded(
  state: Engine3dWorkspaceSessionState, draggedAtomId?: string
): Promise<Engine3dWorkspaceSessionState> {
  if (!state.stereo?.needsReseed) return state;
  const lastValid = state.coords3dByAtomId;
  let next = state;
  let reason = state.stereo.warning?.reason ?? "the solver couldn't preserve stereochemistry";
  // A rejected UFF initial relaxation is deterministic for the same seed.
  // Try the most recent distinct validated frame when the current one fails.
  for (const seed of [lastValid, state.stereo.previousValidCoords]) {
    const stereo = next.stereo!;
    if (!seed) continue;
    const failed = stereo.failedSeeds.find(failure => sameEngine3dCoords(failure.coords, seed));
    if (failed) {
      reason = failed.reason;
      continue;
    }
    next = await restartEngine3dWorkspace(next, seed);
    // A timeout is terminal: keep the frame the reducer validated and its warning, not the pre-reseed shape.
    if (engine3dSessionTimedOut(next)) return next;
    if (next.closed || next.exited || next.errors.length !== state.errors.length) break;
    if (!next.stereo?.needsReseed) {
      next = { ...next, stereo: { ...next.stereo!, rejected: state.stereo.rejected, warning: state.stereo.warning } };
      return draggedAtomId ? beginEngine3dWorkspaceDragFromState(next, draggedAtomId) : next;
    }
    reason = next.stereo.warning?.reason ?? reason;
    next = { ...next, stereo: {
      ...next.stereo, failedSeeds: [...next.stereo.failedSeeds.slice(-1), { coords: seed, reason }]
    } };
  }
  return {
    ...next, coords3dByAtomId: lastValid, stereo: {
      ...next.stereo!, rejected: 2, needsReseed: true,
      previousValidCoords: state.stereo.previousValidCoords,
      warning: { reason: `the solver could not restart the tug without changing stereochemistry (${reason})` }
    }
  };
}

async function restartEngine3dWorkspace(state: Engine3dWorkspaceSessionState, seed: Engine3dCoords) {
  // createSession resets the solver (including its drag reference) in the existing
  // process. The protocol has no command for overwriting coordinates mid-session.
  const request: Engine3DCreateSessionRequest = {
    protocolVersion: Engine3DProtocolVersion,
    type: "createSession",
    requestId: nextEngine3dRequestId(state),
    sessionId: state.sessionId,
    input: { ...state.stereo!.input, coords3dByAtomId: seed }
  };
  let next = await sendEngine3dWorkspaceRequest({
    ...state, lastCoordinateReason: undefined, forceField: undefined,
    stereo: { ...state.stereo!, rejected: 0, warning: undefined, needsReseed: true }
  }, request);
  const deadline = Date.now() + Engine3dWorkspaceSettleTimeoutMs;
  while (waitingForEngine3dInitialRelax(next) && next.errors.length === state.errors.length &&
         !next.closed && !next.exited && Date.now() < deadline) {
    await sleepEngine3dWorkspaceReadyPoll();
    next = await pollEngine3dWorkspaceSessionState(next);
  }
  if (engine3dSessionTimedOut(next)) return next;
  if (waitingForEngine3dInitialRelax(next)) {
    return { ...next, stereo: { ...next.stereo!, needsReseed: true, warning: { reason: "initial relaxation did not finish" } } };
  }
  return next;
}

/**
 * The session was closed by a timed-out reply (see reduceEngine3dSidecarOutput). Only a timeout sets
 * this warning on a closed session, and the restart clears the warning before it sends.
 */
function engine3dSessionTimedOut(state: Engine3dWorkspaceSessionState): boolean {
  return state.closed && state.stereo?.warning?.reason === Engine3dSettleTimedOutReason;
}

function waitingForEngine3dInitialRelax(state: Engine3dWorkspaceSessionState): boolean {
  return state.capabilities?.forceField === "UFF" && state.lastCoordinateReason !== "initial-relax" && !state.forceField;
}

function sameEngine3dCoords(a: Engine3dCoords, b: Engine3dCoords): boolean {
  return a === b || Object.entries(a).every(([id, point]) => {
    const other = b[id];
    return other && point.x === other.x && point.y === other.y && point.z === other.z;
  });
}

export function engine3dCoordsInAtomOrder(
  ids: readonly string[], coords: Readonly<Record<string, Engine3DCoordinate>>
): Float64Array | undefined {
  const result = new Float64Array(ids.length * 3);
  for (const [i, id] of ids.entries()) {
    const point = coords[id];
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(point.z)) return undefined;
    result.set([point.x, point.y, point.z], i * 3);
  }
  return result;
}

export async function closeEngine3dWorkspaceSession(
  state: Engine3dWorkspaceSessionState
): Promise<Engine3dWorkspaceSessionState> {
  const transport = currentEngine3dTransport();
  const handle = engine3dSessionHandle(state);
  let nextState = state.handle ? state : { ...state, handle };
  // A busy transport is still working on (or holding) a request; stop alone ends the session.
  if (state.sessionId && !state.closed && !state.exited && !transport.busy(handle)) {
    const request: Engine3DSessionRequest = {
      protocolVersion: Engine3DProtocolVersion,
      type: "dispose",
      requestId: nextEngine3dRequestId(state),
      sessionId: state.sessionId
    };
    nextState = { ...nextState, requestSerial: nextState.requestSerial + 1 };
    try {
      nextState = reduceEngine3dSidecarOutput(
        nextState,
        await transport.send(handle, [engine3dProtocolLine(request)])
      );
    } catch (error) {
      nextState = appendEngine3dSessionError(nextState, String(error));
    }
  }
  try {
    return reduceEngine3dSidecarOutput(nextState, await transport.stop(handle));
  } catch (error) {
    return appendEngine3dSessionError({ ...nextState, closed: true }, String(error));
  }
}

export function reduceEngine3dSidecarOutput(
  state: Engine3dWorkspaceSessionState,
  output: Engine3dSidecarSessionOutput
): Engine3dWorkspaceSessionState {
  // Replies are numbered per handle in dispatch order: one not above the newest applied is stale.
  if (!engine3dReplyIsFresh(state, output)) {
    return state;
  }
  let nextState: Engine3dWorkspaceSessionState = {
    ...state,
    processSessionId: output.processSessionId,
    stderr: output.stderr ? appendEngine3dText(state.stderr, output.stderr) : state.stderr,
    exited: output.exited,
    exitCode: output.exitCode
  };

  for (const line of output.stdoutLines) {
    const parsed = parseEngine3DMessageLine(line);
    if (!parsed.ok) {
      nextState = appendEngine3dSessionError(nextState, parsed.error);
      continue;
    }
    nextState = reduceEngine3dMessage(nextState, parsed.message);
  }

  const lastSeq = output.seq ?? state.lastSeq;
  if (lastSeq !== undefined) nextState = { ...nextState, lastSeq };
  if (output.timedOut) {
    // The stereo guard has already kept the last valid frame in coords3dByAtomId.
    nextState = {
      ...nextState,
      closed: true,
      ...(nextState.stereo ? { stereo: { ...nextState.stereo, warning: { reason: Engine3dSettleTimedOutReason } } } : {})
    };
  }
  return nextState;
}

function engine3dReplyIsFresh(state: Engine3dWorkspaceSessionState, output: Engine3dSidecarSessionOutput): boolean {
  return output.seq === undefined || state.lastSeq === undefined || output.seq > state.lastSeq;
}

export function describeEngine3dWorkspaceSession(state: Engine3dWorkspaceSessionState): string {
  if (state.errors.length > 0) {
    return state.errors.at(-1) ?? "Engine 3D protocol error";
  }
  if (state.coords3dByAtomId) {
    const reason = state.lastCoordinateReason ? ` · ${state.lastCoordinateReason}` : "";
    return `${Object.keys(state.coords3dByAtomId).length} atoms · coord rev ${state.coordinateRevision}${reason}`;
  }
  if (state.capabilities?.headlessPhysics) {
    return "Sidecar ready for headless physics";
  }
  return state.sessionId ? "Sidecar session ready" : "Starting sidecar session";
}

export function initialEngine3dCoordsFromMolecule2d(
  molecule: MoleculeObject
): Readonly<Record<string, Engine3DCoordinate>> {
  if (molecule.atoms.length === 0) {
    return {};
  }
  const centroid = molecule.atoms.reduce((acc, atom) => ({
    x: acc.x + atom.x,
    y: acc.y + atom.y
  }), { x: 0, y: 0 });
  centroid.x /= molecule.atoms.length;
  centroid.y /= molecule.atoms.length;

  const medianBondLength = medianEngine3dBondLength2d(molecule);
  const scale = medianBondLength > 1e-6 && Number.isFinite(medianBondLength)
    ? 1.45 / medianBondLength
    : 1;

  return Object.fromEntries(molecule.atoms.map((atom, index) => [
    atom.id,
    {
      x: (atom.x - centroid.x) * scale,
      y: -(atom.y - centroid.y) * scale,
      z: ((index % 7) - 3) * 0.045
    }
  ]));
}

function reduceEngine3dMessage(
  state: Engine3dWorkspaceSessionState,
  message: Engine3DRequest | Engine3DEvent | { type: "response"; ok: boolean; result?: unknown; error?: string; sessionId?: string }
): Engine3dWorkspaceSessionState {
  if (message.sessionId && !state.sessionId) {
    state = { ...state, sessionId: message.sessionId };
  }

  if (message.type === "response") {
    if (!message.ok) {
      return appendEngine3dSessionError(state, message.error ?? "Engine 3D sidecar returned an error.");
    }
    const result = isRecord(message.result) ? message.result : {};
    const sessionId = typeof result?.sessionId === "string" ? result.sessionId : state.sessionId;
    return {
      ...state,
      sessionId
    };
  }

  if (message.type !== "event") {
    return state;
  }

  switch (message.eventType) {
    case "ready":
      return {
        ...reduceEngine3dCoordinates(state, message),
        capabilities: message.capabilities ?? state.capabilities
      };
    case "coordinatesChanged":
      return reduceEngine3dCoordinates(state, message);
    case "energyChanged":
      return {
        ...state,
        // Preserve the last known energy when a frame omits it (a non-finite UFF energy is emitted
        // without the field) instead of clearing the readout, matching the ?? merge used elsewhere.
        energy: message.energy ?? state.energy,
        forceField: message.forceField ?? state.forceField
      };
    case "selectionChanged":
      return {
        ...state,
        selectedAtomIds: message.selectedAtomIds ?? state.selectedAtomIds
      };
    case "warning":
      return {
        ...state,
        warnings: message.message ? [...state.warnings, message.message] : state.warnings
      };
    case "error":
      return appendEngine3dSessionError(state, message.message ?? "Engine 3D sidecar emitted an error.");
    case "closed":
      return {
        ...state,
        closed: true
      };
    case "heartbeat":
      return state;
    default:
      // Fail closed on an unknown/typoed event variant (protocol drift) rather than falling off
      // the switch and returning undefined, which would corrupt the session state to undefined.
      return state;
  }
}

function reduceEngine3dCoordinates(state: Engine3dWorkspaceSessionState, message: Engine3DEvent): Engine3dWorkspaceSessionState {
  const coords = message.coords3dByAtomId;
  const revision = message.coordinateRevision ?? state.coordinateRevision;
  const stereo = state.stereo;
  const next = {
    ...state,
    coordinateRevision: revision,
    lastCoordinateReason: message.reason ?? state.lastCoordinateReason
  };
  if (!coords) return next;
  if (!stereo) return { ...next, coords3dByAtomId: coords };
  if (engine3dDragStereoBlocked(state)) return next;
  const reason = stereo.check(coords);
  if (!reason) {
    const prior = state.coords3dByAtomId;
    const previousValidCoords = prior && !sameEngine3dCoords(prior, coords) ? prior : stereo.previousValidCoords;
    return { ...next, coords3dByAtomId: coords, stereo: { ...stereo, previousValidCoords, needsReseed: false } };
  }
  // ready and embed carry the same first snapshot. Count coordinate revisions
  // so that duplicate delivery cannot stop a gesture.
  const duplicateEmbed = stereo.needsReseed && message.reason === "embed" && revision === state.coordinateRevision;
  const rejected = stereo.rejected + (duplicateEmbed ? 0 : 1);
  const reportRejection = rejected >= 2 || message.reason === "settle" || message.reason === "initial-relax";
  const seed = stereo.input.coords3dByAtomId;
  return {
    ...next,
    coords3dByAtomId: state.coords3dByAtomId ?? (seed && !stereo.check(seed) ? seed : undefined),
    stereo: {
      ...stereo,
      rejected,
      needsReseed: true,
      warning: stereo.warning ?? (reportRejection ? { reason } : undefined)
    }
  };
}

function createInitialEngine3dWorkspaceSessionState(processSessionId: string): Engine3dWorkspaceSessionState {
  return {
    processSessionId,
    requestSerial: 2,
    coordinateRevision: 0,
    selectedAtomIds: [],
    closed: false,
    exited: false,
    warnings: [],
    errors: []
  };
}

/**
 * The startup poll stops once the session has SETTLED: either it produced coordinates (usable) or
 * it reached a terminal failure (error / closed / exited). "Settled" is not the same as "usable" —
 * see finalizeEngine3dWorkspaceSession, which decides success vs. failure.
 */
function engine3dWorkspaceSessionSettled(state: Engine3dWorkspaceSessionState): boolean {
  return Boolean(
    (state.coords3dByAtomId && (!state.stereo || !waitingForEngine3dInitialRelax(state))) ||
    state.errors.length > 0 ||
    state.closed ||
    state.exited
  );
}

/**
 * Resolve a settled session ONLY when it is actually usable — coordinates arrived and the native
 * process is still alive. Otherwise throw, so the caller reports a clean startup failure instead of
 * marking a dead/errored session tug-ready (a later drag would then no-op against a gone process).
 */
function finalizeEngine3dWorkspaceSession(
  state: Engine3dWorkspaceSessionState
): Engine3dWorkspaceSessionState {
  if (state.coords3dByAtomId && state.errors.length === 0 && !state.exited && !state.closed) {
    return state;
  }
  const detail = state.errors.at(-1)
    ?? (state.exited
      ? "the sidecar process exited before sending coordinates"
      : state.closed
        ? "the sidecar session closed before sending coordinates"
        : "the sidecar produced no coordinates");
  throw new Error(`Interactive 3D sidecar failed to start: ${detail}`);
}

function sleepEngine3dWorkspaceReadyPoll(): Promise<void> {
  return new Promise((resolve) => globalThis.setTimeout(resolve, Engine3dWorkspaceReadyPollMs));
}

async function sendEngine3dWorkspaceRequest(
  state: Engine3dWorkspaceSessionState,
  request: Engine3DRequest
): Promise<Engine3dWorkspaceSessionState> {
  const handle = engine3dSessionHandle(state);
  const nextState = { ...state, handle, requestSerial: state.requestSerial + 1 };
  const output = await currentEngine3dTransport().send(handle, [engine3dProtocolLine(request)]);
  return reduceEngine3dSidecarOutput(nextState, output);
}

function nextEngine3dRequestId(state: Engine3dWorkspaceSessionState): string {
  return `engine3d-${state.requestSerial}`;
}

function engine3dProtocolLine(message: Engine3DRequest): string {
  return formatEngine3DMessage(message).trimEnd();
}

function appendEngine3dSessionError(
  state: Engine3dWorkspaceSessionState,
  error: string
): Engine3dWorkspaceSessionState {
  return {
    ...state,
    errors: [...state.errors, error]
  };
}

function appendEngine3dText(previous: string | undefined, next: string): string {
  return previous ? `${previous}\n${next}` : next;
}

function medianEngine3dBondLength2d(molecule: MoleculeObject): number {
  const atomById = new Map(molecule.atoms.map((atom) => [atom.id, atom]));
  const lengths = molecule.bonds
    .map((bond) => {
      const from = atomById.get(bond.fromAtomId);
      const to = atomById.get(bond.toAtomId);
      if (!from || !to) {
        return undefined;
      }
      const dx = from.x - to.x;
      const dy = from.y - to.y;
      const length = Math.sqrt(dx * dx + dy * dy);
      return Number.isFinite(length) && length > 1e-6 ? length : undefined;
    })
    .filter((length): length is number => length !== undefined)
    .sort((left, right) => left - right);
  if (lengths.length === 0) {
    return 1;
  }
  const middle = Math.floor(lengths.length / 2);
  return lengths.length % 2 === 0
    ? (lengths[middle - 1] + lengths[middle]) / 2
    : lengths[middle];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
