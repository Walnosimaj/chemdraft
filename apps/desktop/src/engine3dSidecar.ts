import { atomicNumberForElementSymbol, isDativeBond, molfileWritableBonds, UnknownBondOrderError, type MoleculeObject } from "@chemdraft/chem-core";
import { expandNativeMoleculeLabelGroups, nativeAtomChargeSupportsValence } from "@chemdraft/document-workflow-core";
// One static import. Each function here used to run its own `import("@tauri-apps/api/core")`, and
// the fire-and-forget one in logEngine3dDiagnostic overlapped the session start's; under Vitest's
// module mocker the overlapping import resolved to the real module, not the test's mock. The browser
// build loads this module too: `invoke` throws only when called, and every caller here handles that.
import { invoke } from "@tauri-apps/api/core";
import { nativeBondOrderResolution, nativeSingleHeavyElementLabelValence } from "@chemdraft/layout-engine";
import { serializeSpin3dStoredMolfile } from "./interaction/spin3dStereo";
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
  source: "bundled" | "missing" | string;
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
 * How the session functions reach the 3D engine: the WebAssembly module's transport
 * (`createDefaultEngine3dTransport`), one worker per session, unless a test installs its own. A
 * session keeps the transport it started on for every later call
 * (`Engine3dWorkspaceSessionState.transport`).
 */
export interface Engine3dTransport {
  /**
   * `signal`, when given, abandons the session: a transport that can end it before the start answers
   * (the module's) does so as soon as the signal aborts, at any time until the session ends, and a
   * start still out then resolves with the ended session.
   */
  start(lines: string[], options: { tabId?: string; signal?: AbortSignal }): Promise<{ handle: Engine3dSessionHandle; output: Engine3dSidecarSessionOutput }>;
  send(handle: Engine3dSessionHandle, lines: string[]): Promise<Engine3dSidecarSessionOutput>;
  poll(handle: Engine3dSessionHandle): Promise<Engine3dSidecarSessionOutput>;
  stop(handle: Engine3dSessionHandle): Promise<Engine3dSidecarSessionOutput>;
  /**
   * True while a request is unanswered or held by the transport. A transport that replaces a held
   * updateDrag with a newer one changes the path the engine relaxes along, so the settled shape can
   * differ; that may happen only when a reply takes over 250 ms, and each replacement must be
   * counted in the diagnostic log.
   */
  busy(handle: Engine3dSessionHandle): boolean;
}

export interface Engine3dWorkspaceSessionState {
  processSessionId: string;
  /** The transport's handle for this session; a state built by hand has none until its first call. */
  handle?: Engine3dSessionHandle;
  /**
   * The transport the session started on. Every later poll, send and stop uses it, never a
   * transport chosen anew; a state built by hand takes the current one at its first call and keeps it.
   */
  transport?: Engine3dTransport;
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
  /**
   * The atom of the drag this session has begun and not yet ended: set when a beginDrag is sent,
   * whatever its reply, and cleared only when an endDrag is sent. A reseed's createSession does not
   * clear it. While it is set, ending the gesture always sends endDrag (unless the session closed).
   */
  heldDragAtomId?: string;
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

// Shell-wide, not document state: whether the shell's diagnostic is on, and the engine switches set
// in its environment, both from the last `engine3d_status` reply.
let engine3dDiagnosticsEnabled = false;
let engine3dShellSwitches: Record<string, string> = {};

/** The engine switches the last status reply carried, verbatim: each new worker's `init` gets them. */
function engine3dSwitchesFromShell(): Record<string, string> {
  return { ...engine3dShellSwitches };
}

/**
 * Interactive 3D's status, from the shell's `engine3d_status`: whether this build offers it (the
 * shell holds the one rule, and its Structure menu reads the same answer), the build target and the
 * diagnostic flag. The engine is the WebAssembly module built into the app. `undefined` without a
 * desktop shell (the browser build) or a usable reply.
 */
export async function readEngine3dSidecarStatus(): Promise<Engine3dSidecarStatus | undefined> {
  let reply: unknown;
  try {
    reply = await invoke<unknown>("engine3d_status");
  } catch {
    return undefined;
  }
  const shell = isRecord(reply) ? reply : undefined;
  engine3dDiagnosticsEnabled = shell?.logEnabled === true;
  engine3dShellSwitches = stringEntries(shell?.switches);
  if (!shell) return undefined;
  const targetTriple = typeof shell.targetTriple === "string" ? shell.targetTriple : "";
  const available = shell.available === true;
  return {
    available,
    protocolVersion: Engine3DProtocolVersion,
    source: available ? "bundled" : "missing",
    bundledBinaryName: "avogadro3d.wasm",
    targetTriple,
    logEnabled: shell.logEnabled === true
  };
}

/** The string-valued entries of a reply's record, values unchanged; anything else is left out. */
function stringEntries(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string")
  );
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
    await invoke("engine3d_status", { diagnostic: line });
  })().catch(() => undefined);
}

/**
 * Why Interactive 3D cannot start, or `undefined` when it can (or when there is no desktop shell to
 * ask). `readEngine3dSidecarStatus` reports `available: false` only where the shell's rule leaves
 * Interactive 3D out (aarch64 Linux). Toolbars and menus then leave it out
 * (`sessionUnavailableCommandIds`); this reason is the status line for a click that arrives before
 * the status did.
 */
export function engine3dSidecarDisabledReason(status: Engine3dSidecarStatus | undefined): string | undefined {
  if (!status || status.available) return undefined;
  const triple = status.targetTriple ?? "";
  const platform = triple.includes("linux") ? "Linux "
    : triple.includes("apple-darwin") ? "macOS "
      : triple.includes("windows") ? "Windows "
        : "";
  return `Interactive 3D isn't available in this ${platform}build yet`;
}

/**
 * The WebAssembly module's transport, the default: each session in a worker of its own running the
 * vendored module, its `init` carrying the engine switches set in the shell's environment (from the
 * last status read), logging through `logEngine3dDiagnostic` and stopping a session that does not
 * answer within 12 s. The worker factory's default is the literal
 * `new Worker(new URL("./engine3dWorker.ts", import.meta.url), { type: "module" })`
 * (`createEngine3dModuleWorker`), the one form Vite bundles a worker from.
 */
export function createDefaultEngine3dTransport(workerFactory: () => Worker = createEngine3dModuleWorker): Engine3dTransport {
  return createEngine3dModuleTransport({
    workerFactory,
    log: logEngine3dDiagnostic,
    deadlineMs: Engine3dWorkspaceReadyTimeoutMs,
    env: engine3dSwitchesFromShell
  });
}

// Which transport a new session starts on. Each value holds a transport object, never a session:
// sessions, their handles and the transport each started on live in the caller's state.
let engine3dTestTransport: Engine3dTransport | undefined;
let engine3dDefaultTransport: Engine3dTransport | undefined;

/**
 * Install a transport for tests; without an argument, drop it, and the default transport too, so
 * the next session starts on a fresh module transport. A session already open keeps its own.
 */
export function setEngine3dTransportForTesting(transport?: Engine3dTransport): void {
  engine3dTestTransport = transport;
  if (!transport) engine3dDefaultTransport = undefined;
}

/** The transport a new session starts on: a test's, else the module's. */
function engine3dTransportForNewSession(): Engine3dTransport {
  if (engine3dTestTransport) return engine3dTestTransport;
  engine3dDefaultTransport ??= createDefaultEngine3dTransport();
  return engine3dDefaultTransport;
}

/** The transport the session started on; a state built by hand takes the one a new session would. */
function engine3dSessionTransport(state: Engine3dWorkspaceSessionState): Engine3dTransport {
  return state.transport ?? engine3dTransportForNewSession();
}

/** The state's handle, or one for a state built by hand around its process session id. */
function engine3dSessionHandle(state: Engine3dWorkspaceSessionState): Engine3dSessionHandle {
  return state.handle ?? { processSessionId: state.processSessionId };
}

/**
 * Typed labels the storage spelling would write as their one heavy element (`OH`, `NH2`, `CH3`:
 * `nativeSingleHeavyElementLabelValence`) whose bonds, stated hydrogens and radicals are more than
 * that element can hold at the atom's charge (a typed "NH3" or "OH2" on one bond, an "NH2" with
 * charge -1, an "OH" on a double bond, a typed "NH3" or "BH3" on a dative bond), each with the reason.
 *
 * Bonds are counted exactly as the V2000 writer counts them into the explicit valence it writes
 * (`literalAtomValences` in chem-core's molfile writer): every bond it writes, at its order, with an
 * aromatic bond at its Kekulé order. V2000 has no coordination bond, so a dative (dashed) bond is
 * written as a plain single bond and counts 1 at both ends, where the canvas's own valence badge
 * (`nativeBondOrderResolution`, `nativeAtomChargeSupportsValence`) counts it as 0. An atom whose
 * valence the writer leaves out (an unresolved aromatic bond) is not spelled with a valence, so it
 * is not listed. Spelled, a listed atom would carry an explicit valence RDKit refuses: RDKit's embed
 * of the molfile fails, and the conformer worker re-embeds it on OpenChemLib with no warning at all,
 * so the view would open on the fallback engine without saying why. Labels the live reading writes
 * out as a group, or marks as a placeholder, are not spelled and are not listed.
 */
function overfilledSpelledLabels(molecule: MoleculeObject): Map<string, string> {
  const overfilled = new Map<string, string>();
  let groupAtomIds: Set<string> | undefined;
  let written: Map<string, { order: number; dative: number; unresolved: boolean }> | undefined;
  let resolution: ReturnType<typeof nativeBondOrderResolution> | undefined;
  for (const atom of molecule.atoms) {
    // A molfile symbol is written as itself, never spelled (chem-core's molfile writer).
    if (atom.element === "D" || atom.element === "T" || atom.element === "*" ||
        atomicNumberForElementSymbol(atom.element) !== undefined) continue;
    const spelled = nativeSingleHeavyElementLabelValence(atom.element);
    if (!spelled) continue;
    if (!groupAtomIds) {
      const { expansions, placeholderAtoms } = expandNativeMoleculeLabelGroups(molecule);
      groupAtomIds = new Set([...placeholderAtoms.keys(), ...expansions.map(({ atomId }) => atomId)]);
    }
    if (groupAtomIds.has(atom.id)) continue;
    resolution ??= nativeBondOrderResolution(molecule.atoms, molecule.bonds);
    written ??= writtenBondValences(molecule, resolution.kekuleOrders);
    const bonds = written.get(atom.id) ?? { order: 0, dative: 0, unresolved: false };
    if (bonds.unresolved) continue;
    const radicals = atom.markRadicals ?? 0;
    const total = bonds.order + spelled.hydrogens + radicals;
    if (nativeAtomChargeSupportsValence(spelled.element, total, atom.formalCharge)) continue;
    // The canvas counts a dative bond as 0, so it badges the label only if it overfills without them.
    const canvasTotal = (resolution.bondOrderUsage.get(atom.id) ?? 0) + spelled.hydrogens + radicals;
    const canvasFlags = !nativeAtomChargeSupportsValence(spelled.element, canvasTotal, atom.formalCharge);
    overfilled.set(atom.id, overfilledLabelWarning(atom.element.trim(), spelled, atom.formalCharge, bonds, radicals, canvasFlags));
  }
  return overfilled;
}

/**
 * Per atom, the bond orders the V2000 writer adds into an explicit valence (`bondValenceIncrements`
 * without V3000 metal handling): each bond it writes (`molfileWritableBonds`) at its order, an aromatic
 * bond at its Kekulé order or, without one, marking its atoms unresolved (the writer then writes them
 * no valence); `dative` counts the dashed bonds among them, written as single.
 */
function writtenBondValences(molecule: MoleculeObject, kekuleOrders: ReadonlyMap<string, number>) {
  const byAtom = new Map<string, { order: number; dative: number; unresolved: boolean }>();
  const entry = (id: string) => {
    let value = byAtom.get(id);
    if (!value) byAtom.set(id, value = { order: 0, dative: 0, unresolved: false });
    return value;
  };
  for (const bond of molfileWritableBonds(molecule)) {
    const kekule = bond.order === "aromatic" ? kekuleOrders.get(bond.id) : undefined;
    const order = bond.order === "aromatic" ? (kekule === 1 || kekule === 2 ? kekule : undefined)
      : bond.order === "single" ? 1 : bond.order === "double" ? 2 : bond.order === "triple" ? 3 : undefined;
    for (const id of [bond.fromAtomId, bond.toAtomId]) {
      const value = entry(id);
      if (order === undefined) { value.unresolved = true; continue; }
      value.order += order;
      if (isDativeBond(bond)) value.dative += 1;
    }
  }
  return byAtom;
}

/**
 * The warning for one overfilled label, each count named for what it is: bonds to other atoms, dative
 * bonds (with why they count), stated hydrogens, and radicals, which are unpaired electrons and never
 * bonds. "Fix the label or its charge" is advised only when the canvas flags the label too.
 */
function overfilledLabelWarning(
  label: string,
  spelled: { element: string; hydrogens: number },
  formalCharge: number,
  bonds: { order: number; dative: number },
  radicals: number,
  canvasFlags: boolean
): string {
  const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;
  const otherOrder = bonds.order - bonds.dative;
  const parts = [
    ...(otherOrder > 0 || bonds.dative === 0 ? [`${otherOrder} to other atoms`] : []),
    ...(bonds.dative > 0 ? [plural(bonds.dative, "dative bond")] : []),
    `${spelled.hydrogens} H`
  ];
  const holder = formalCharge === 0 ? `a neutral ${spelled.element}`
    : `${spelled.element} with charge ${formalCharge > 0 ? "+" : ""}${formalCharge}`;
  return `Atom label "${label}" puts ${bonds.order + spelled.hydrogens} bonds on ${spelled.element} (${parts.join(" + ")})` +
    (radicals > 0 ? ` and carries ${plural(radicals, "radical")}` : "") +
    `, more than ${holder} can hold` +
    (bonds.dative > 0 ? ` once the 3D engine's molfile writes ${bonds.dative === 1 ? "its dative bond" : "its dative bonds"} as single` : "") +
    "; written as a dummy atom (*), so the 3D engine places it without its hydrogens." +
    (canvasFlags ? " Fix the label or its charge to model it." : "");
}

/** The most atoms, and the most bonds, a molecule the 3D views send their engines may have. */
export const ENGINE3D_MOLFILE_MAX_COUNT = 999;

/**
 * Why `molecule` is too large for either 3D view, or undefined when it fits: the engine molfile is
 * V2000, whose counts line holds at most 999 atoms and 999 bonds. Both views decline such a molecule
 * up front, before any stereo perception or embed starts, and say so with this text (the V2000
 * writer's own wording, as both views reported it before the engine molfile could switch to V3000).
 * A V3000 molfile would carry it, but then numbered dummies are lost (RDKit's V3000 reader drops
 * `MASS=` on a "*"), so the conformer engine could again swap two typed groups at random, and an embed
 * that large is slow enough to look hung.
 */
export function engine3dMoleculeSizeLimitReason(molecule: Pick<MoleculeObject, "atoms" | "bonds">): string | undefined {
  const bondCount = molfileWritableBonds(molecule).length;
  if (molecule.atoms.length <= ENGINE3D_MOLFILE_MAX_COUNT && bondCount <= ENGINE3D_MOLFILE_MAX_COUNT) return undefined;
  return `V2000 supports at most ${ENGINE3D_MOLFILE_MAX_COUNT} atoms and ${ENGINE3D_MOLFILE_MAX_COUNT} bonds ` +
    `(got ${molecule.atoms.length} atoms, ${bondCount} bonds).`;
}

/**
 * The molfile both 3D views send their engine: Spin 3D's conformer request and speculative prefetch,
 * and Interactive 3D's session. It is the storage spelling a flatten keeps
 * (`serializeSpin3dStoredMolfile`), so the 3D views read typed labels the way the flatten stores
 * them: a typed label naming one heavy element and its hydrogens ("OH", "NH2", "CH3") goes as that
 * element with an explicit valence; a group the live reading writes out as one atom ("Me") as that
 * atom; a label standing for a larger group ("Et", "Ph", "OMe"; a bonded typed "Ac", "Pr" or "Ts",
 * acetyl, propyl or tosyl there, never the element) as the dummy "*", with the writer's warning.
 * A one-element label whose hydrogens overfill its element as the molfile counts bonds
 * (`overfilledSpelledLabels`; a dative bond counts there) goes as "*" too, with its own warning,
 * rather than as an atom RDKit cannot read.
 *
 * Each dummy a typed label is sent as carries its label's number (`numberLabelDummies`), so two
 * different groups on one alkene carbon or stereocentre ("Et" and "OMe") are different ligands to the
 * conformer engine, as they are to the Spin 3D stereo check, and the embed keeps the drawn E/Z and R/S.
 *
 * One molfile atom per drawn atom, in drawn order: spelling and the dummy atom add no atom, so
 * molfile index i is molecule.atoms[i] and the conformer maps back unchanged. The same molecule
 * always gives the same text (the conformer worker caches by it). Unknown-order bonds are refused,
 * never written, and so is a molecule past 999 atoms or bonds (`engine3dMoleculeSizeLimitReason`):
 * the text is always V2000.
 */
export function serializeEngine3dMolfile(molecule: MoleculeObject, warnings?: string[]): string {
  const unknownBondIds = molecule.bonds.filter((bond) => bond.order === "unknown").map((bond) => bond.id);
  if (unknownBondIds.length > 0) throw new UnknownBondOrderError(unknownBondIds);
  const tooLarge = engine3dMoleculeSizeLimitReason(molecule);
  if (tooLarge) throw new Error(tooLarge);
  const overfilled = overfilledSpelledLabels(molecule);
  if (overfilled.size === 0) return numberLabelDummies(molecule, serializeSpin3dStoredMolfile(molecule, warnings));
  warnings?.push(...overfilled.values());
  // Element, charge, isotope and radical record stay as drawn; only the symbol becomes the dummy
  // atom, and its stated count goes with the label it belonged to.
  const sent: MoleculeObject = {
    ...molecule,
    atoms: molecule.atoms.map((atom) => overfilled.has(atom.id) ? { ...atom, element: "*", hydrogenCount: undefined } : atom)
  };
  return numberLabelDummies(molecule, serializeSpin3dStoredMolfile(sent, warnings));
}

/**
 * `molfile` (written for `molecule`, one atom line per drawn atom) with each dummy atom ("*") that
 * stands for a typed label numbered in its mass field (`M  ISO`), as RDKit numbers R-group dummies
 * ([1*], [2*]): one number per distinct label, keyed by everything a reading of the label could tell
 * apart (its text, isotope, charge, radicals and stated hydrogens), so the same label always has the
 * same number and different labels never share one.
 *
 * Why: the Spin 3D stereo check reads the drawing with each group written out
 * (`Spin3dStereoReference`), so "Et" beside "OMe" on an alkene carbon is an E/Z it holds the 3D view
 * to. Sent as two bare "*", the conformer engine saw two identical ligands there, no E/Z, and placed
 * them either way round: the open check then refused about half of all embeds at random. Numbered,
 * RDKit ranks them apart as the check does, reads the drawn E/Z or R/S from the 2D coordinates, and
 * ETKDG keeps it. Two typed "Et" share a number and stay one ligand, as the check reads them. A
 * number can only add a distinction the 2D drawing already fixes, never remove one.
 *
 * A "*" drawn as such names no group and keeps its own mass field; numbers skip any mass a drawn "*"
 * carries, so a label never reads as a drawn dummy. Only a molfile with dummies of two or more kinds
 * (distinct labels, or a label beside a drawn "*") changes: a number breaks ties between dummies
 * only, so with one kind every dummy already reads alike and the text stays as written. Nothing but
 * the conformer engine reads the number: the Interactive 3D session reads atom symbols and charges only
 * (engine3d_session.cpp), the stored structure is `serializeSpin3dStoredMolfile` itself, and CIP
 * perception spells its own file.
 *
 * Limits, both measured: RDKit's ETKDG embeds no conformer for a stereocentre whose three heavy
 * ligands are all such dummies (a CH carrying typed Et, OMe and Ph); the conformer worker then falls
 * back to OpenChemLib, which keeps the drawn hand, as it does for any structure RDKit cannot embed.
 * And RDKit's V3000 reader drops `MASS=` on a "*", so numbering needs V2000: a molecule past 999
 * atoms or bonds, which only V3000 could carry, is refused before it gets here
 * (`engine3dMoleculeSizeLimitReason`), and any other molfile is left as written.
 */
function numberLabelDummies(molecule: MoleculeObject, molfile: string): string {
  const lines = molfile.split("\n");
  // V2000 only (see above); its atom block is lines 4.. in drawn order.
  if (!lines[3]?.endsWith(" V2000") || Number(lines[3].slice(0, 3)) !== molecule.atoms.length) return molfile;
  const symbolAt = (atomIndex: number) => lines[4 + atomIndex]!.slice(31, 34).trim();
  const drawnDummyMasses = new Set(molecule.atoms.flatMap((atom) => atom.element.trim() === "*" && atom.isotope !== undefined ? [atom.isotope] : []));
  const numberByLabel = new Map<string, number>();
  const numbered = new Map<number, number>();
  let next = 1;
  molecule.atoms.forEach((atom, atomIndex) => {
    if (symbolAt(atomIndex) !== "*" || atom.element.trim() === "*") return;
    const label = JSON.stringify([atom.element.trim(), atom.isotope ?? null, atom.formalCharge, atom.markRadicals ?? 0,
      atom.hydrogenCount ?? null]);
    let number = numberByLabel.get(label);
    if (number === undefined) {
      while (drawnDummyMasses.has(next)) next++;
      number = next++;
      numberByLabel.set(label, number);
    }
    numbered.set(atomIndex, number);
  });
  const drawnDummy = molecule.atoms.some((atom, atomIndex) => atom.element.trim() === "*" && symbolAt(atomIndex) === "*");
  if (numberByLabel.size + (drawnDummy ? 1 : 0) < 2) return molfile;
  // The mass of every atom, the writer's own `M  ISO` entries kept, rewritten as one block.
  const masses = new Map<number, number>();
  const isotopeLines = lines.flatMap((line, index) => line.startsWith("M  ISO") ? [index] : []);
  for (const index of isotopeLines) {
    const line = lines[index]!;
    const count = Number(line.slice(6, 9));
    for (let pair = 0; pair < count; pair++) {
      const at = 9 + pair * 8;
      masses.set(Number(line.slice(at, at + 4)), Number(line.slice(at + 4, at + 8)));
    }
  }
  for (const [atomIndex, number] of numbered) masses.set(atomIndex + 1, number);
  const entries = [...masses].sort(([a], [b]) => a - b);
  const block: string[] = [];
  for (let start = 0; start < entries.length; start += 8) {
    const chunk = entries.slice(start, start + 8);
    block.push(`M  ISO${String(chunk.length).padStart(3)}${chunk.map(([atom, mass]) =>
      `${String(atom).padStart(4)}${String(mass).padStart(4)}`).join("")}`);
  }
  const insertAt = isotopeLines[0] ?? lines.indexOf("M  END");
  if (insertAt < 0) return molfile;
  const kept = lines.filter((_, index) => !isotopeLines.includes(index));
  // Every line removed sits at or after `insertAt`, so it is the same place in `kept`.
  kept.splice(insertAt, 0, ...block);
  return kept.join("\n");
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
    // Geometry spelling for the 3D engine, the one Spin 3D sends (`serializeEngine3dMolfile`): a
    // one-element label ("OH", "NH2", "CH3") as its element with its hydrogens, a one-atom group
    // ("Me") as its carbon, a larger group ("Et", "Ph", a bonded typed "Ac") or an overfilled label as
    // the dummy "*" the engine can place, with a warning naming it. The engine models heavy atoms
    // only and adds no hydrogens for any atom. Spelling never adds an atom, so molfile index i is
    // still molecule.atoms[i] and atomIdByMolfileIndex holds. CIP perception spells its own molfile
    // (stereoPerceptionMolfile, R-groups) and never reads this one.
    molfile: serializeEngine3dMolfile(molecule, options.warnings),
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
  const transport = engine3dTransportForNewSession();
  // Until the start answers there is no handle to stop: the transport takes the signal and ends the
  // session itself when it aborts (the module transport does, at once, here and during the polls
  // below; one that cannot is stopped at the next check after it answers).
  const { handle, output: started } = await transport.start(
    [engine3dProtocolLine(createRequest)], { ...(tabId === undefined ? {} : { tabId }), ...(signal ? { signal } : {}) });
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
    transport,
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
  const transport = engine3dSessionTransport(state);
  return reduceEngine3dSidecarOutput({ ...state, handle, transport }, await transport.poll(handle));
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
  if (!state.sessionId || state.closed || state.exited) {
    return state;
  }
  // A tug the guard blocked sent nothing more, but the engine still holds its drag and the reducer
  // ignores its frames until the next beginDrag. The release ends the gesture, so its rejection
  // budget ends too: the session restarts from the last valid frame, then ends the drag and settles.
  if (engine3dDragStereoBlocked(state)) state = { ...state, stereo: { ...state.stereo!, rejected: 0, needsReseed: true } };
  state = await reseedEngine3dWorkspaceIfNeeded(state, atomId);
  if (!state.sessionId || state.closed || state.exited) return state;
  // The one rule for every path that reaches here: a drag the engine began always gets its endDrag,
  // whatever the reseed did and whether its retried beginDrag came back rejected. The settle's frame
  // still goes through the stereo guard, which keeps the last valid frame if it would flip the stereo.
  // With no drag begun, a session that still needs a reseed has nothing valid to settle.
  if (!state.heldDragAtomId && (state.stereo?.needsReseed || engine3dDragStereoBlocked(state))) return state;
  return sendEngine3dEndDragAndSettle(state, atomId, cancelled);
}

/**
 * Ends, as cancelled, a drag the session began and never ended: a pull replaced before its release
 * ran. It sends endDrag as it stands, with no reseed (the next pull's beginDrag reseeds if it needs
 * to); the settle's frame still goes through the stereo guard. A session holding no drag, or closed,
 * is returned as it is.
 */
export async function endEngine3dWorkspaceHeldDrag(
  state: Engine3dWorkspaceSessionState
): Promise<Engine3dWorkspaceSessionState> {
  if (!state.heldDragAtomId || !state.sessionId || state.closed || state.exited) return state;
  return sendEngine3dEndDragAndSettle(state, state.heldDragAtomId, true);
}

async function sendEngine3dEndDragAndSettle(
  state: Engine3dWorkspaceSessionState,
  atomId: string,
  cancelled: boolean
): Promise<Engine3dWorkspaceSessionState> {
  const request: Engine3DEndDragRequest = {
    protocolVersion: Engine3DProtocolVersion,
    type: "endDrag",
    requestId: nextEngine3dRequestId(state),
    sessionId: state.sessionId!,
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
  const transport = engine3dSessionTransport(state);
  const handle = engine3dSessionHandle(state);
  let nextState = state.handle && state.transport ? state : { ...state, handle, transport };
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
  const transport = engine3dSessionTransport(state);
  const nextState = { ...state, handle, transport, requestSerial: state.requestSerial + 1 };
  if (request.type === "beginDrag") nextState.heldDragAtomId = request.atomId;
  if (request.type === "endDrag") delete nextState.heldDragAtomId;
  const output = await transport.send(handle, [engine3dProtocolLine(request)]);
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
