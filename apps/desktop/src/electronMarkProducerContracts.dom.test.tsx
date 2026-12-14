// @vitest-environment jsdom
// The mounted preview and 3D rows of the electron-mark producer contract (1.2.5 stage 1, package
// M-01c2): retained-preview, rotate-model, clean-3d and interactive-3d, each at 0°, 37°, 90° and 180°,
// each on a fresh MainWindow mount. This suite supplies only those four mounted callbacks (the Spin
// suite spinCarriedMarks.test.ts supplies spin and spin-preview) and runs them through the shared
// registry in testSupport/electronMarkContracts.ts. A callback closes over its own mounted window (its
// starting tab and page); the fixture it receives is the drawing that window was mounted with.
//
// Every real action runs in a hook. Ordinary tests prove the setup, the accepted movement, owners and
// chemistry (read back from a regenerated molfile); each it.fails holds the one unmet relationship its
// ledger id requires after the named flip stage.
//
// Stage 4 handoff (no production signature change now): the independent paths these rows observe
// enter at previewObjectDrag (retained-preview, objectIdsForRetainedMovePreview), at
// rotationInputDocumentFromDraft and commitLiveInputPreview (rotate-model), at
// cleanUpSelectedStructure3d (clean-3d) and at openInteractive3dWorkspace (interactive-3d). Numeric
// X/Y rotation opens today only for a molecule selected alone: the molecule with its own mark, or with
// another molecule's mark, is a group selection that offers no numeric entry, so those two selections
// reach no X/Y producer in the window (observed below, not inferred from the selection reader).
import { invoke } from "@tauri-apps/api/core";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  applyPatch, createEmptyDocument, type ChemDraftDocument, type DocumentObject, type ElectronMarkObject, type MoleculeObject
} from "@chemdraft/chem-core";
import { Engine3DProtocolVersion, type Engine3DCoordinate, type Engine3DRequest } from "@chemdraft/engine3d-api";
import { transformPointForObject } from "@chemdraft/layout-engine";
import { depictSmiles2D, ensureOclResources } from "@chemdraft/ocl-adapter";
import { ensureRdkit, rdkitConformerGenerator, resetRdkitForTesting, setRdkitModuleLoader } from "@chemdraft/rdkit-adapter";
import { legacyOwnerCases } from "../../../packages/document-workflow-core/test/electronMarkContractFixtures";
// The loader installDomRdkitLoader() sets by default (testSupport/rdkitIdentity.ts), reset with it.
import { resetRdkitForTesting as resetLinkedRdkitForTesting } from "../../../packages/rdkit-adapter/src/conformer";
import { MainWindow } from "./MainWindow";
import { structureInteractive3dCommandId, structureSpin3dCommandId } from "./commands";
import * as chemistryGuard from "./commitChemistryGuard";
import { PRESERVE_CHEMISTRY } from "./commitChemistryGuard";
import * as workflow from "./documentWorkflow";
import { rotateSpin3dXY } from "./documentWindow/gestures/transformInputMath";
import { setEngine3dTransportForTesting } from "./engine3dSidecar";
import { createEngine3dTestTransport, type Engine3dTestTransport } from "./engine3dTestTransport";
import { interactive3dPhaseLabel } from "./interactive3dStatus";
import { quatFromAxisAngle, type Quaternion } from "./interaction/rotation3d";
import { Spin3dStereoReference } from "./interaction/spin3dStereo";
import {
  ELECTRON_MARK_ANGLES,
  MOVE_DELTA,
  drawnAtom,
  drawnAtoms,
  editGuardRefusals,
  editOf,
  intrinsicCharges,
  literalLinkFailures,
  markCenter,
  markKey,
  markOf,
  moleculeGraph,
  moleculeOf,
  ownerTriples,
  pointDistance,
  refusalOfResult,
  regeneratedIdentity,
  runElectronMarkProducer,
  sameDrawing,
  turnPoint,
  withSelection,
  type ElectronMarkAdmissionResult,
  type ElectronMarkAngle,
  type ElectronMarkCallback,
  type ElectronMarkEditResult,
  type ElectronMarkMountedCallbacks,
  type ElectronMarkMountedProducerId,
  type ElectronMarkPreviewResult,
  type ElectronMarkProducerResult,
  type ElectronMarkRdkit,
  type ElectronMarkOwnerRecord,
  type ElectronMarkRefusalResult,
  type Point
} from "./testSupport/electronMarkContracts";
import { MemoryStorage } from "./testSupport/memoryStorage";
import { installDomRdkitLoader } from "./testSupport/rdkitIdentity";
import { DOM_COMMAND_EVENT } from "./window-manager";

vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("@tauri-apps/api/core", async original => ({ ...await original<typeof import("@tauri-apps/api/core")>(), invoke: vi.fn() }));
// The mocked invoke stands in for the desktop shell's status (a test transport stands in for the
// engine), so keep Interactive 3D as the desktop build does while its status is pending; jsdom alone
// looks like the browser build, which leaves the command out (sessionUnavailableCommands.ts).
vi.mock("./sessionUnavailableCommands", async original => ({
  ...await original<typeof import("./sessionUnavailableCommands")>(),
  useSessionUnavailableCommandIds: () => new Set<string>()
}));

type ActGlobal = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
/** The React act flag as this suite found it; set for the suite in beforeAll and restored in afterAll. */
let previousActEnvironment: boolean | undefined;
class TestResizeObserver { observe() {} unobserve() {} disconnect() {} }

/** The four mounted rows this suite runs; the Spin suite runs spin and spin-preview. */
const DOM_ROW_IDS = ["retained-preview", "rotate-model", "clean-3d", "interactive-3d"] as const satisfies readonly ElectronMarkMountedProducerId[];
type DomRowId = typeof DOM_ROW_IDS[number];

const ASPIRIN = "CC(=O)Oc1ccccc1C(=O)O";
const CIS_BUTENE = String.raw`C/C=C\C`;
/** MainWindow.spin3d.dom.test.tsx's stored model of cis-2-butene (recreated, not imported). */
const BUTENE_SEED = Float64Array.of(-0.7, 1, 0, 0, 0, 0, 1.33, 0, 0, 2, 1, 0);
const IDENTITY_ORIENTATION = quatFromAxisAngle([1, 0, 0], 0);
const positionMap = (ids: readonly string[], coords: Float64Array) => Object.fromEntries(ids.map((id, i) =>
  [id, { x: coords[3 * i], y: coords[3 * i + 1], z: coords[3 * i + 2] }]));
/** Numeric X/Y rotation: X = +31°, Y = 0°. */
const ROTATION_X_DEGREES = 31;
/** The edge-on X/Y entry the marked cis-2-butene's identity check refuses (X = 90°, Y = 0°). */
const EDGE_ON_X_DEGREES = 90;
/** The preview's refusal while the stereo readers are still loading (spin3dFlattenStereoOptions); the entry is retried. */
const STEREO_READERS_LOADING = "RDKit is unavailable for stereo verification";
const ROTATION_REFUSED = /^3D rotation not applied:/;
/** The marked cis-2-butene's edge-on refusal: the projected double bond's stereo (as a run shows it). */
const EDGE_ON_REFUSAL = "3D rotation not applied: the C2=C3 double bond would lose its Z geometry from this view. Rotate slightly and try again.";
/** Where the second molecule (a methoxide with its own '-') is inserted, clear of the host and the page edges. */
const OTHER_MOLECULE_AT = { x: 120, y: 130 } as const;
const REBUILDING_STATUS = "Rebuilding clean 2D layout…";

type Selection = "the molecule" | "the molecule and its own mark" | "the molecule and the other molecule's mark";
const SELECTIONS: readonly Selection[] = ["the molecule", "the molecule and its own mark", "the molecule and the other molecule's mark"];

let rdkit: ElectronMarkRdkit;

// ---------------------------------------------------------------------------------------------
// Fixtures (recreated in full here; no suite is imported for fixtures)
// ---------------------------------------------------------------------------------------------

/** A molecule with one '-' bound explicitly to `atomId`, a second molecule with its own '-', and the ids a row reads. */
interface MarkedHostFixture {
  readonly document: ChemDraftDocument;
  readonly hostId: string;
  readonly hostAtomId: string;
  readonly hostMarkId: string;
  readonly otherId: string;
  readonly otherMarkId: string;
  /** The numeric X entry rotate-model makes (ROTATION_X_DEGREES when absent). */
  readonly rotationXDegrees?: number;
}

/** The retained-preview fixture: the wide C–O host, its legacy bond-anchored '-' and a live atom-linked pair. */
interface RetainedFixture {
  readonly document: ChemDraftDocument;
  readonly hostId: "A";
  readonly legacyMarkId: "m";
  readonly pairId: "lp";
}

function firstMoleculeAfter(document: ChemDraftDocument, existing: ChemDraftDocument): MoleculeObject {
  const added = document.pages[0].objects.find((object): object is MoleculeObject =>
    object.type === "molecule" && !existing.pages[0].objects.some(old => old.id === object.id));
  if (!added) throw new TypeError("No molecule was inserted");
  return added;
}

function newMarkAfter(document: ChemDraftDocument, existing: ChemDraftDocument): ElectronMarkObject {
  const added = document.pages[0].objects.find((object): object is ElectronMarkObject =>
    object.type === "electron-mark" && !existing.pages[0].objects.some(old => old.id === object.id));
  if (!added) throw new TypeError("No mark was placed");
  return added;
}

/** A '-' placed on `atomId` the way the charge key places it, committed as the app commits it. */
function chargeAtom(document: ChemDraftDocument, objectId: string, atomId: string): { document: ChemDraftDocument; mark: ElectronMarkObject } {
  const charged = workflow.normalizeCommittedDocument(workflow.applyChargeToolAtNativeAtom(document, { kind: "charge", charge: -1 },
    { kind: "atom", objectId, atomId, distanceToPointer: 0 }));
  return { document: charged, mark: newMarkAfter(charged, document) };
}

/** `document` with molecule `moleculeId` turned `degrees` on the page and its mark turned with it, bound explicitly to `atomId`. */
function turnedOnPage(document: ChemDraftDocument, moleculeId: string, markId: string, atomId: string, degrees: ElectronMarkAngle): ChemDraftDocument {
  const molecule = moleculeOf(document, moleculeId);
  const mark = markOf(document, markId);
  const center = transformPointForObject({ ...molecule, rotation: degrees }, markCenter(mark));
  const turned = applyPatch(document, { op: "updateObject", objectId: moleculeId, changes: { rotation: degrees } });
  return workflow.normalizeCommittedDocument(applyPatch(turned, { op: "updateObject", objectId: markId, changes: {
    x: center.x - mark.width / 2, y: center.y - mark.height / 2, atomAssociation: "explicit",
    anchor: { kind: "atom", objectId: moleculeId, atomId }
  } }));
}

/** A methoxide (its O carrying its own '-') inserted beside the host. */
function withOtherMolecule(document: ChemDraftDocument): { document: ChemDraftDocument; otherId: string; otherMarkId: string } {
  const inserted = workflow.insertNativeMolfileMolecule(document, OTHER_MOLECULE_AT, depictSmiles2D("CO").molfile, "molfile-v2000");
  const other = firstMoleculeAfter(inserted, document);
  const oxygen = other.atoms.find(atom => atom.element === "O");
  if (!oxygen) throw new TypeError("The methoxide has no O");
  const charged = chargeAtom(inserted, other.id, oxygen.id);
  return { document: charged.document, otherId: other.id, otherMarkId: charged.mark.id };
}

function selectionIds(fixture: Omit<MarkedHostFixture, "document">, selection: Selection): string[] {
  return selection === "the molecule" ? [fixture.hostId]
    : selection === "the molecule and its own mark" ? [fixture.hostId, fixture.hostMarkId] : [fixture.hostId, fixture.otherMarkId];
}

async function seedConformer(molecule: MoleculeObject): Promise<Float64Array> {
  const coords3d = (await rdkitConformerGenerator.generate3DConformer(
    { molfile: workflow.analysisFacingStructure(molecule).structure }, { seed: 42, optimize: "none" }
  )).mapping.coords3dByOriginalAtom.slice(0, molecule.atoms.length * 3);
  if (coords3d.length !== molecule.atoms.length * 3) throw new Error("The seed 42 conformer does not cover every atom");
  return Float64Array.from(coords3d);
}

/**
 * Aspirin as the in-page paste lays it out, its '-' on the carboxylate O (bound explicitly), turned
 * `angle` on the page, a methoxide beside it, and the selection. With `model`, the real seed 42
 * conformer of the marked host is attached as its stored model; with `bent`, the drawing is bent
 * first so 3D cleanup has something to fix.
 */
async function aspirinFixture(angle: ElectronMarkAngle, selection: Selection, options: { model: boolean; bent: boolean }): Promise<MarkedHostFixture> {
  const empty = workflow.createPhase4Document("Electron-mark producer rows");
  let document = workflow.insertNativeMolfileMolecule(empty, { x: 300, y: 300 }, depictSmiles2D(ASPIRIN).molfile, "molfile-v2000");
  const plain = firstMoleculeAfter(document, empty);
  if (options.bent) {
    document = workflow.normalizeCommittedDocument(applyPatch(document, { op: "updateObject", objectId: plain.id, changes: {
      atoms: plain.atoms.map((atom, index) => ({ ...atom, x: atom.x + (index % 3) * 7, y: atom.y - (index % 2) * 9 }))
    } }));
  }
  // The carboxylate O: the last atom of this SMILES, singly bonded once.
  const acidOxygen = plain.atoms[plain.atoms.length - 1];
  if (acidOxygen?.element !== "O") throw new TypeError("The last aspirin atom is not the carboxylate O");
  const charged = chargeAtom(document, plain.id, acidOxygen.id);
  document = turnedOnPage(charged.document, plain.id, charged.mark.id, acidOxygen.id, angle);
  if (options.model) {
    document = workflow.attachSpin3dModelFromConformer(document, plain.id,
      { coords3d: await seedConformer(plain), orientation: IDENTITY_ORIENTATION });
  }
  const other = withOtherMolecule(document);
  const ids = { hostId: plain.id, hostAtomId: acidOxygen.id, hostMarkId: charged.mark.id, otherId: other.otherId, otherMarkId: other.otherMarkId };
  return { ...ids, document: withSelection(other.document, selectionIds(ids, selection)) };
}

/**
 * MainWindow.spin3d.dom.test.tsx's modeledDrawing (cis-2-butene with its stored seed model, recreated
 * here) with a '-' on its last C bound explicitly, turned `angle` on the page, a methoxide beside it,
 * and the selection. The '-' is placed before the model is attached, so the model signs the charged molecule.
 */
function buteneFixture(angle: ElectronMarkAngle, selection: Selection): MarkedHostFixture {
  const empty = workflow.createPhase4Document();
  const drawn = workflow.insertNativeMolfileMolecule(empty, { x: 300, y: 300 },
    depictSmiles2D(CIS_BUTENE, { openUnspecifiedDoubleBonds: true }).molfile, "molfile-v2000");
  const molecule = firstMoleculeAfter(drawn, empty);
  const lastCarbon = molecule.atoms[molecule.atoms.length - 1];
  if (lastCarbon?.element !== "C") throw new TypeError("The last butene atom is not a C");
  const charged = chargeAtom(drawn, molecule.id, lastCarbon.id);
  const turned = turnedOnPage(charged.document, molecule.id, charged.mark.id, lastCarbon.id, angle);
  const modeled = workflow.attachSpin3dModelFromConformer(turned, molecule.id, { coords3d: BUTENE_SEED, orientation: IDENTITY_ORIENTATION });
  const other = withOtherMolecule(modeled);
  const ids = { hostId: molecule.id, hostAtomId: lastCarbon.id, hostMarkId: charged.mark.id, otherId: other.otherId, otherMarkId: other.otherMarkId };
  return { ...ids, document: withSelection(other.document, selectionIds(ids, selection)) };
}

/**
 * The shared legacy far-proven drawing (wide C–O host, raw O at (240, 200) storing its −1, a legacy
 * bond-anchored '-' at (242, 195), a second molecule) with an explicit live atom-linked lone pair on
 * the O as the control, and only the molecule selected. No attached condition labels: those take the
 * page-preview branch.
 */
function retainedFixture(angle: ElectronMarkAngle): RetainedFixture {
  const legacy = legacyOwnerCases(angle).find(entry => entry.id === "bond-far-proven");
  if (!legacy) throw new TypeError("The shared fixtures have no bond-far-proven case");
  const center = turnPoint({ x: 236, y: 209 }, { x: 200, y: 200 }, angle);
  const pair: ElectronMarkObject = {
    id: "lp", type: "electron-mark", x: center.x - 4, y: center.y - 4, width: 8, height: 8, rotation: 0, style: {},
    markKind: "lone-pair", anchor: { kind: "atom", objectId: "A", atomId: "o" }, atomAssociation: "explicit"
  };
  const empty = createEmptyDocument({ pageId: legacy.page.id, now: new Date("2026-01-01T00:00:00.000Z") });
  const document: ChemDraftDocument = { ...empty, pages: [{ ...legacy.page, objects: [...legacy.page.objects, pair] }] };
  return { document: withSelection(document, ["A"]), hostId: "A", legacyMarkId: "m", pairId: "lp" };
}

// ---------------------------------------------------------------------------------------------
// The mounted window (the mount, pointer sequence and frame queue of MainWindow.dragTransform.dom.test.ts,
// and the native-session transport of MainWindow.spin3d.dom.test.tsx, recreated here)
// ---------------------------------------------------------------------------------------------

const frames = new Map<number, FrameRequestCallback>();
/** The task each automatically run frame is queued on, so a teardown can cancel it. */
const frameTimers = new Map<number, ReturnType<typeof setTimeout>>();
let frameId = 0;
/** While set, scheduled frames wait for `flushFrames`; otherwise each runs on the next task. */
let manualFrames = false;
const captureMethods = {
  set: Element.prototype.setPointerCapture, release: Element.prototype.releasePointerCapture,
  has: Element.prototype.hasPointerCapture
};

/** Drop every frame callback still pending, and the task queued to run it. */
function dropPendingFrames() {
  frameTimers.forEach(timer => clearTimeout(timer));
  frameTimers.clear();
  frames.clear();
}

async function flushFrames() {
  await act(async () => {
    const pending = [...frames.values()]; frames.clear();
    frameTimers.forEach(timer => clearTimeout(timer)); frameTimers.clear();
    pending.forEach(callback => callback(performance.now()));
  });
}

function pointer(target: EventTarget, type: string, point: Point) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0,
    buttons: type === "pointerup" ? 0 : 1, clientX: point.x, clientY: point.y });
  Object.defineProperties(event, { pointerId: { value: 1 }, isPrimary: { value: true }, pointerType: { value: "mouse" } });
  target.dispatchEvent(event);
}

interface MountedWindow {
  readonly container: HTMLDivElement;
  /** Every Interactive 3D request the session transport received (each start's and send's first line). */
  readonly requests: Engine3DRequest[];
  /** Every desktop-shell command the window invoked, by name. */
  readonly invokes: string[];
  snapshot(): ChemDraftDocument;
  status(): string;
  overlay(): SVGSVGElement | null;
  /** The tab's undo and redo availability, as the window publishes it. */
  history(): [string | null, string | null];
  command(commandId: string): Promise<void>;
  unmount(): Promise<void>;
}

type EmbedCoordinates = Readonly<Record<string, Engine3DCoordinate>>;

/**
 * The window's Interactive 3D session transport: the engine is available, every request is
 * answered, and createSession's embed answers with the fixture's coordinates (`embed`, keyed by the
 * fixture's atom ids), not with the request's own. The mocked invoke answers only the status read.
 */
function installSessionTransport(requests: Engine3DRequest[], invokes: string[], embed: EmbedCoordinates | undefined): Engine3dTestTransport {
  vi.mocked(invoke).mockImplementation(async name => {
    invokes.push(name);
    if (name === "engine3d_sidecar_status") return { available: true, source: "bundled", logEnabled: true };
    return undefined;
  });
  const transport = createEngine3dTestTransport(request => {
    if (!request) return [];
    requests.push(request);
    const envelope = { protocolVersion: Engine3DProtocolVersion, sessionId: "session", requestId: request.requestId };
    const stdoutLines = [JSON.stringify({ ...envelope, type: "response", ok: true, result: { sessionId: "session" } })];
    if (request.type === "createSession") {
      if (!embed) throw new Error("This mount's transport has no embed coordinates for a session");
      stdoutLines.push(JSON.stringify({ ...envelope, type: "event", eventType: "coordinatesChanged", reason: "embed",
        coordinateRevision: 1, coords3dByAtomId: embed }));
    }
    return stdoutLines;
  }, { processSessionId: () => "process" });
  setEngine3dTransportForTesting(transport);
  return transport;
}

async function mountWindow(document: ChemDraftDocument, embed?: EmbedCoordinates): Promise<MountedWindow> {
  const container = window.document.createElement("div");
  window.document.body.append(container);
  const root: Root = createRoot(container);
  const requests: Engine3DRequest[] = [];
  const invokes: string[] = [];
  const transport = installSessionTransport(requests, invokes, embed);
  window.history.replaceState(null, "", "/?agentBridge=1");
  await act(async () => root.render(createElement(MainWindow, {
    initialDocument: document, initialActiveToolCommandId: "tool.select", initialPaletteMode: "hidden",
    initialRulersVisible: false, initialCrosshairsVisible: false, nativePalette: true
  })));
  const { width, height } = document.pages[0];
  const page = container.querySelector<HTMLElement>(".page");
  if (!page) throw new Error("The window has no page");
  page.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: width, bottom: height, width, height, toJSON: () => ({}) });
  const agent = () => {
    const bridge = window.__CHEMDRAFT_AGENT__;
    if (!bridge) throw new Error("The agent bridge is not installed");
    return bridge;
  };
  const main = () => {
    const element = container.querySelector("main");
    if (!element) throw new Error("The window has no main element");
    return element;
  };
  return {
    container, requests, invokes,
    snapshot: () => agent().snapshot().document,
    status: () => container.querySelector("[data-status-message]")?.textContent ?? "",
    overlay: () => container.querySelector<SVGSVGElement>("[data-spin3d-overlay]"),
    history: () => [main().getAttribute("data-can-undo"), main().getAttribute("data-can-redo")],
    command: commandId => act(async () => {
      window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } }));
    }),
    unmount: async () => {
      try {
        if (requests.some(request => request.type === "createSession")) {
          // End an opened session as the user does (Escape ends the armed view) and wait until its stop
          // reaches the transport, before the next mount replaces the transport.
          await act(async () => {
            window.document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
          });
          await act(async () => vi.waitFor(() => {
            if (!transport.calls.some(call => call.kind === "stop")) throw new Error("The Interactive 3D session was not stopped");
          }, { timeout: 15000, interval: 20 }));
        }
      } finally {
        // Runs even when the stop wait rejects, so a failed session leaves nothing behind for the next row.
        try {
          await act(async () => root.unmount());
        } finally {
          dropPendingFrames();
          container.remove();
          window.history.replaceState(null, "", "/");
          delete window.__CHEMDRAFT_AGENT__;
        }
      }
    }
  };
}

// ---------------------------------------------------------------------------------------------
// Paint readers
// ---------------------------------------------------------------------------------------------

const NUMBER = String.raw`-?\d*\.?\d+(?:e[-+]?\d+)?`;
const SVG_NUMBER = String.raw`[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?`;

/** The retained CSS translation of an object element, in page px (zero when none is set). */
function cssTranslation(element: HTMLElement): Point {
  const values = [...element.style.translate.matchAll(new RegExp(`calc\\((${NUMBER})px`, "g"))].map(match => Number(match[1]));
  if (values.length === 0) return { x: 0, y: 0 };
  const [x, y] = values;
  if (x === undefined || y === undefined) throw new Error(`Unreadable translate ${element.style.translate}`);
  return { x, y };
}

/**
 * The retained translation on an object's page-SVG paint, in page px: zero only when the wrapper
 * `transform` is still `untranslated` (what it was before the drag); otherwise it must be one
 * finite `translate(dx dy)` put in front of `untranslated`, and anything else fails the setup.
 */
function svgTranslation(container: HTMLElement, objectId: string, untranslated: string | null): Point {
  const visual = container.querySelector(`[data-page-svg-object-visual="${objectId}"]`);
  if (!visual) throw new Error(`${objectId} is not painted in the page SVG`);
  const transform = visual.getAttribute("transform");
  if (transform === untranslated) return { x: 0, y: 0 };
  const match = new RegExp(`^translate\\((${SVG_NUMBER})(?:\\s*,\\s*|\\s+)(${SVG_NUMBER})\\)(.*)$`).exec(transform ?? "");
  const x = Number(match?.[1]);
  const y = Number(match?.[2]);
  if (!match || match[3] !== (untranslated ? ` ${untranslated}` : "") || !Number.isFinite(x) || !Number.isFinite(y)) {
    throw new Error(`${objectId}'s added paint translation is malformed: ${String(transform)} (before the drag: ${String(untranslated)})`);
  }
  return { x, y };
}

it.each(["translate(0x0 7)", "translate(0,,7)"]) ("rejects malformed SVG translation %s", transform => {
  const container = document.createElement("div");
  const visual = document.createElement("div");
  visual.setAttribute("data-page-svg-object-visual", "m");
  visual.setAttribute("transform", transform);
  container.append(visual);
  expect(() => svgTranslation(container, "m", null)).toThrow(/added paint translation is malformed/);
});

/** Each listed object's page-SVG paint wrapper `transform` attribute (null when it has none). */
function svgWrapperTransforms(container: HTMLElement, objectIds: readonly string[]): Map<string, string | null> {
  return new Map(objectIds.map(objectId => {
    const visual = container.querySelector(`[data-page-svg-object-visual="${objectId}"]`);
    if (!visual) throw new Error(`${objectId} is not painted in the page SVG`);
    return [objectId, visual.getAttribute("transform")];
  }));
}

/** `object` drawn `delta` page px away: a molecule's raw atoms and frame together, a mark's box. */
function translatedObject(object: DocumentObject, delta: Point): DocumentObject {
  if (delta.x === 0 && delta.y === 0) return object;
  if (object.type === "molecule") {
    return { ...object, x: object.x + delta.x, y: object.y + delta.y,
      atoms: object.atoms.map(atom => ({ ...atom, x: atom.x + delta.x, y: atom.y + delta.y })) };
  }
  if (object.type === "electron-mark") return { ...object, x: object.x + delta.x, y: object.y + delta.y };
  throw new TypeError(`No painted translation is read for a ${object.type}`);
}

/** The frame the window painted: the start document with each object moved by its observed paint translation. */
function paintedFrame(start: ChemDraftDocument, paint: ReadonlyMap<string, Point>): ChemDraftDocument {
  return { ...start, pages: start.pages.map((page, index) => index !== 0 ? page : {
    ...page, objects: page.objects.map(object => translatedObject(object, paint.get(object.id) ?? { x: 0, y: 0 }))
  }) };
}

const difference = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });

/**
 * `ownerTriples(document)` with mark `markId`'s stored link set to its committed owner: the owner and
 * link map a carry that links that mark explicitly to its owner leaves.
 */
function ownersWithMarkLinkedToOwner(document: ChemDraftDocument, markId: string): Map<string, ElectronMarkOwnerRecord> {
  const owners = ownerTriples(document);
  const key = markKey(document.pages[0].id, markId);
  const record = owners.get(key);
  if (!record) throw new Error(`${markId} has no owner record`);
  owners.set(key, { owner: record.owner, link: record.owner });
  return owners;
}

// ---------------------------------------------------------------------------------------------
// The callbacks (this package's partial record: exactly its four mounted rows)
// ---------------------------------------------------------------------------------------------

interface RetainedNotes {
  readonly start: ChemDraftDocument;
  readonly paint: ReadonlyMap<string, Point>;
  readonly during: ChemDraftDocument;
  readonly historyAfterRelease: [string | null, string | null];
  readonly previewTargetsAfterRelease: number;
  readonly hostTranslateBeforeDrag: string;
  readonly hostTranslateAfterRelease: string;
  /** Each mark's page-SVG wrapper transform before the drag, and after release. */
  readonly markTransformsBeforeDrag: ReadonlyMap<string, string | null>;
  readonly markTransformsAfterRelease: ReadonlyMap<string, string | null>;
  readonly undone: ChemDraftDocument;
  readonly historyAfterUndo: [string | null, string | null];
}

/** The window's own last assertSpin3dDocumentIdentity call of the preview (observed through a pass-through spy). */
interface IdentityCheck {
  readonly start: ChemDraftDocument;
  readonly document: ChemDraftDocument;
  readonly reference: unknown;
  readonly outcome: "return" | "throw" | "incomplete";
}

/** One policyChemistryRefusals call Keep made, observed through a pass-through spy. */
interface KeepGuardCheck {
  readonly policy: Parameters<typeof chemistryGuard.policyChemistryRefusals>[0];
  readonly check: Parameters<typeof chemistryGuard.policyChemistryRefusals>[1];
  readonly operation: string | undefined;
  readonly refusals: readonly string[] | undefined;
}

interface RotationNotes {
  readonly startOrientation: Quaternion;
  readonly previewStatus: string;
  /** The preview the window installed (the full agent snapshot). */
  readonly preview: ChemDraftDocument;
  readonly identityCheck?: IdentityCheck;
  /** Every selectionTransformChemistry call Keep made, with its arguments. */
  readonly keepPolicyCalls: readonly (readonly unknown[])[];
  /** Every policyChemistryRefusals call Keep made (the commit guard), with its arguments and what it returned. */
  readonly keepGuardChecks: readonly KeepGuardCheck[];
  /** Whether the X/Y entry form is still open after Keep. */
  readonly formOpenAfterKeep: boolean;
  readonly historyBefore: [string | null, string | null];
  readonly historyAfterKeep: [string | null, string | null];
  readonly undone?: ChemDraftDocument;
  readonly historyAfterUndo?: [string | null, string | null];
  readonly statusAfterUndo?: string;
}

interface CleanupNotes {
  readonly relayoutCalls: number;
  readonly historyAfter: [string | null, string | null];
  readonly undone?: ChemDraftDocument;
}

interface InteractiveNotes {
  readonly createSessions: readonly Extract<Engine3DRequest, { type: "createSession" }>[];
  readonly overlayArmed: boolean;
}

interface RowNotes {
  retained?: RetainedNotes;
  rotation?: RotationNotes;
  cleanup?: CleanupNotes;
  interactive?: InteractiveNotes;
}

/** What the callbacks read from the fixture besides the drawing: the host and mark ids. */
interface RowIds {
  readonly hostId: string;
  readonly hostAtomId?: string;
  readonly rotationXDegrees?: number;
}

function retainedPreviewCallback(w: MountedWindow, ids: RowIds, notes: RowNotes): ElectronMarkCallback {
  return async () => {
    manualFrames = true;
    try {
      const before = w.snapshot();
      const target = w.container.querySelector<HTMLElement>(`.native-molecule-object[data-object-id="${ids.hostId}"]`);
      if (!target) throw new Error("The host has no object move target");
      const press = drawnAtom(before, ids.hostId, "c");
      const end = { x: press.x + MOVE_DELTA.x, y: press.y + MOVE_DELTA.y };
      const markIds = before.pages[0].objects.flatMap(object => object.type === "electron-mark" ? [object.id] : []);
      const hostTranslateBeforeDrag = target.style.translate;
      const markTransformsBeforeDrag = svgWrapperTransforms(w.container, markIds);
      await act(async () => pointer(target, "pointerdown", press));
      await act(async () => pointer(target, "pointermove", end));
      await flushFrames();
      // The painted frame: each retained paint transform read before pointerup (zero when absent).
      const paint = new Map<string, Point>([[ids.hostId, cssTranslation(target)]]);
      for (const markId of markIds) {
        paint.set(markId, svgTranslation(w.container, markId, required(markTransformsBeforeDrag.get(markId), `${markId}'s transform before the drag`)));
      }
      const during = w.snapshot();
      await act(async () => pointer(target, "pointerup", end));
      await flushFrames();
      const release = w.snapshot();
      const releasedTarget = w.container.querySelector<HTMLElement>(`.native-molecule-object[data-object-id="${ids.hostId}"]`);
      const historyAfterRelease = w.history();
      const previewTargetsAfterRelease = w.container.querySelectorAll("[data-object-move-preview]").length;
      const hostTranslateAfterRelease = releasedTarget?.style.translate ?? "(no host element)";
      const markTransformsAfterRelease = svgWrapperTransforms(w.container, markIds);
      await w.command("edit.undo");
      notes.retained = { start: before, paint, during, historyAfterRelease, previewTargetsAfterRelease, hostTranslateBeforeDrag,
        hostTranslateAfterRelease, markTransformsBeforeDrag, markTransformsAfterRelease, undone: w.snapshot(), historyAfterUndo: w.history() };
      const preview: ElectronMarkPreviewResult = { kind: "preview", harness: "mounted",
        action: "drag the molecule from its object move target (retained move preview), then release",
        frames: [paintedFrame(before, paint)], release };
      return preview;
    } finally {
      manualFrames = false;
    }
  };
}

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  if (!setter) throw new Error("No value setter");
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function rotateModelCallback(w: MountedWindow, ids: RowIds, notes: RowNotes): ElectronMarkCallback {
  return async () => {
    const xDegrees = ids.rotationXDegrees ?? ROTATION_X_DEGREES;
    const action = `numeric X/Y rotation: X ${xDegrees}°, Y 0°, Keep`;
    const before = w.snapshot();
    const historyBefore = w.history();
    const startModel = workflow.validSpin3dModelFor(moleculeOf(before, ids.hostId));
    if (!startModel) throw new Error("The host has no valid stored model");
    // Pass-through spies: the window's own identity check of the preview, and the policy Keep commits under.
    const identity = vi.spyOn(workflow, "assertSpin3dDocumentIdentity");
    const policy = vi.spyOn(chemistryGuard, "selectionTransformChemistry");
    const guard = vi.spyOn(chemistryGuard, "policyChemistryRefusals");
    try {
      await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift", shiftKey: true, bubbles: true })));
      const handle = w.container.querySelector<HTMLElement>("[data-selection-tilt3d-handle]");
      if (!handle) throw new Error(`No X/Y rotation handle: ${w.status()}`);
      await act(async () => { handle.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true })); });
      const form = w.container.querySelector<HTMLFormElement>('[data-rotation-input-kind="xy"]');
      const x = form?.querySelector<HTMLInputElement>('input[aria-label="X rotation degrees"]');
      const y = form?.querySelector<HTMLInputElement>('input[aria-label="Y rotation degrees"]');
      if (!form || !x || !y) throw new Error(`The X/Y rotation entry did not open: ${w.status()}`);
      await act(async () => setInputValue(y, "0"));
      // The preview runs the stereo read-back, which refuses until the stereo readers have loaded;
      // the entry is made again until the window installs a preview or refuses the view itself.
      await vi.waitFor(async () => {
        await act(async () => setInputValue(x, ""));
        await act(async () => setInputValue(x, String(xDegrees)));
        const status = w.status();
        if (status.includes(STEREO_READERS_LOADING)) throw new Error(`The stereo readers have not loaded: ${status}`);
        if (w.snapshot() === before && !ROTATION_REFUSED.test(status)) throw new Error(`The X/Y preview was not installed: ${status}`);
      }, { timeout: 15000, interval: 50 });
      // The installed preview, read from the full agent snapshot, and the window's last identity check.
      const preview = w.snapshot();
      const previewStatus = w.status();
      const identityArgs = identity.mock.calls.at(-1);
      const identityResult = identity.mock.results.at(-1);
      const identityCheck: IdentityCheck | undefined = identityArgs && identityResult
        ? { start: identityArgs[0], document: identityArgs[1], reference: identityArgs[2], outcome: identityResult.type }
        : undefined;
      policy.mockClear();
      guard.mockClear();
      await act(async () => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
      const keepPolicyCalls = policy.mock.calls.map(args => [...args]);
      const keepGuardChecks: KeepGuardCheck[] = guard.mock.calls.map(([guardPolicy, check, operation], index) => {
        const returned = guard.mock.results[index];
        return { policy: guardPolicy, check, operation, refusals: returned?.type === "return" ? returned.value : undefined };
      });
      const formOpenAfterKeep = w.container.querySelector('[data-rotation-input-kind="xy"]') !== null;
      const keptPolicy = policy.mock.results.at(-1);
      const independentArgument = policy.mock.calls.at(-1)?.[1];
      const after = w.snapshot();
      const status = w.status();
      const historyAfterKeep = w.history();
      const observed = { startOrientation: startModel.orientation, previewStatus, preview, identityCheck, keepPolicyCalls, keepGuardChecks,
        formOpenAfterKeep, historyBefore, historyAfterKeep };
      if (ROTATION_REFUSED.test(status)) {
        notes.rotation = observed;
        const refusal: ElectronMarkRefusalResult = { kind: "refusal", harness: "mounted", action, before, after, message: status,
          historyUnchanged: after === before && historyAfterKeep[0] === historyBefore[0] && historyAfterKeep[1] === historyBefore[1] };
        return refusal;
      }
      if (keptPolicy?.type !== "return") throw new Error(`Keep committed under no observed policy: ${status}`);
      await w.command("edit.undo");
      notes.rotation = { ...observed, undone: w.snapshot(), historyAfterUndo: w.history(), statusAfterUndo: w.status() };
      const undid = /^Undid (.+)$/.exec(notes.rotation.statusAfterUndo ?? "");
      const edit: ElectronMarkEditResult = { kind: "edit", harness: "mounted", action, before, next: preview, after,
        policy: keptPolicy.value, status, ...(undid?.[1] ? { undoLabel: undid[1] } : {}),
        ...(independentArgument ? { independentlyMovedMarkIds: independentArgument } : {}) };
      return edit;
    } finally {
      identity.mockRestore();
      policy.mockRestore();
      guard.mockRestore();
    }
  };
}

function clean3dCallback(w: MountedWindow, notes: RowNotes): ElectronMarkCallback {
  return async () => {
    const before = w.snapshot();
    const historyBefore = w.history();
    const relayout = vi.spyOn(workflow, "applyNativeMoleculeEngineRelayout");
    try {
      await w.command("structure.cleanup3d");
      // The command refuses synchronously or starts its asynchronous OCL relayout; wait for the commit.
      await act(async () => vi.waitFor(() => {
        if (w.status() === REBUILDING_STATUS) throw new Error("3D cleanup is still rebuilding");
      }, { timeout: 15000, interval: 20 }));
      const after = w.snapshot();
      const status = w.status();
      const returned = relayout.mock.results.at(-1);
      const relayoutCalls = relayout.mock.calls.length;
      const historyAfter = w.history();
      if (returned?.type !== "return") {
        notes.cleanup = { relayoutCalls, historyAfter };
        const refusal: ElectronMarkRefusalResult = { kind: "refusal", harness: "mounted", action: "3D cleanup", before, after,
          message: status, historyUnchanged: after === before && historyAfter[0] === historyBefore[0] && historyAfter[1] === historyBefore[1] };
        return refusal;
      }
      await w.command("edit.undo");
      notes.cleanup = { relayoutCalls, historyAfter, undone: w.snapshot() };
      // `next` is the document the relayout itself returned, before the commit carried and normalized it.
      const edit: ElectronMarkEditResult = { kind: "edit", harness: "mounted", action: "3D cleanup", before, next: returned.value, after,
        policy: PRESERVE_CHEMISTRY, status };
      return edit;
    } finally {
      relayout.mockRestore();
    }
  };
}

function interactive3dCallback(w: MountedWindow, notes: RowNotes): ElectronMarkCallback {
  return async () => {
    const before = w.snapshot();
    const historyBefore = w.history();
    const statusBefore = w.status();
    w.requests.length = 0;
    await w.command(structureInteractive3dCommandId);
    const ready = `${interactive3dPhaseLabel("ready")} · `;
    // Admitted: the overlay is armed and the session is ready. Refused: the status changed with no overlay.
    await act(async () => vi.waitFor(() => {
      if (w.overlay() && w.status().includes(ready)) return;
      if (!w.overlay() && w.status() !== statusBefore) return;
      throw new Error(`Interactive 3D is still opening: ${w.status()}`);
    }, { timeout: 15000, interval: 20 }));
    const createSessions = w.requests.filter((request): request is Extract<Engine3DRequest, { type: "createSession" }> =>
      request.type === "createSession");
    const overlayArmed = w.overlay() !== null;
    notes.interactive = { createSessions, overlayArmed };
    const after = w.snapshot();
    if (!overlayArmed) {
      const historyAfter = w.history();
      const refusal: ElectronMarkRefusalResult = { kind: "refusal", harness: "mounted", action: "Interactive 3D", before, after,
        message: w.status(), historyUnchanged: after === before && historyAfter[0] === historyBefore[0] && historyAfter[1] === historyBefore[1] };
      return refusal;
    }
    const admission: ElectronMarkAdmissionResult = { kind: "admission", harness: "mounted", action: "Interactive 3D",
      sessionCalls: createSessions.length, sessionState: `overlay armed · ${w.status()}`, drawingBefore: before, drawingAfter: after };
    return admission;
  };
}

/** This package's partial callback record for one mounted window: exactly its four rows. */
function domCallbacks(w: MountedWindow, ids: RowIds, notes: RowNotes): ElectronMarkMountedCallbacks {
  return {
    "retained-preview": retainedPreviewCallback(w, ids, notes),
    "rotate-model": rotateModelCallback(w, ids, notes),
    "clean-3d": clean3dCallback(w, notes),
    "interactive-3d": interactive3dCallback(w, notes)
  };
}

interface RowRun<Fixture> {
  readonly fixture: Fixture;
  readonly result: ElectronMarkProducerResult;
  readonly notes: RowNotes;
  readonly callbackIds: readonly string[];
}

/** Mount `document` fresh (with `embed` as its session transport's embed), observe it with `observe`, unmount. */
async function withMountedWindow<T>(document: ChemDraftDocument, embed: EmbedCoordinates | undefined,
  observe: (w: MountedWindow) => Promise<T>): Promise<T> {
  const w = await mountWindow(document, embed);
  try {
    return await observe(w);
  } finally {
    await w.unmount();
  }
}

/** Mount `fixture` fresh, run row `id` through the shared runner with this package's callbacks closing over that window, unmount. */
async function runMounted<Fixture extends { readonly document: ChemDraftDocument } & RowIds>(
  id: DomRowId, angle: ElectronMarkAngle, fixture: Fixture, embed?: EmbedCoordinates
): Promise<RowRun<Fixture>> {
  return withMountedWindow(fixture.document, embed, async w => {
    const notes: RowNotes = {};
    const mounted = domCallbacks(w, fixture, notes);
    const result = await runElectronMarkProducer(id, { angle, fixture: fixture.document, mounted });
    if (result.kind === "edit" && sameDrawing(result.after, result.before)) throw new Error(`${id}: the accepted edit left the drawing unchanged`);
    return { fixture, result, notes, callbackIds: Object.keys(mounted) };
  });
}

/** What the mounted window offers for a numeric X/Y entry with its current selection (Shift held). */
interface OfferedXyEntry {
  /** The selection the window holds. */
  readonly selection: readonly string[];
  /** Whether the multi-object group frame is drawn. */
  readonly groupFrame: boolean;
  readonly tilt3dHandles: number;
  /** Whether the X/Y entry opened on a double-click of the 3D handle, or else of the group's rotate handle. */
  readonly xyEntryOpened: boolean;
}

async function observeOfferedXyEntry(w: MountedWindow): Promise<OfferedXyEntry> {
  await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift", shiftKey: true, bubbles: true })));
  const tilt3dHandles = w.container.querySelectorAll("[data-selection-tilt3d-handle]");
  const groupFrame = w.container.querySelector("[data-group-selection]") !== null;
  const handle = tilt3dHandles.item(0) ?? w.container.querySelector("[data-group-rotate-handle]");
  if (!handle) throw new Error(`The selection shows neither a 3D handle nor a group rotate handle: ${w.status()}`);
  await act(async () => { handle.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true })); });
  return {
    selection: [...w.snapshot().selection.objectIds], groupFrame, tilt3dHandles: tilt3dHandles.length,
    xyEntryOpened: w.container.querySelector('[data-rotation-input-kind="xy"]') !== null
  };
}

/** Spin 3D at the mounted command boundary: the drawing, the tab's history and the status around the command. */
interface SpinCommandObservation {
  readonly before: ChemDraftDocument;
  readonly after: ChemDraftDocument;
  readonly historyBefore: [string | null, string | null];
  readonly historyAfter: [string | null, string | null];
  readonly status: string;
  readonly overlay: boolean;
}

async function observeSpinCommand(w: MountedWindow): Promise<SpinCommandObservation> {
  const before = w.snapshot();
  const historyBefore = w.history();
  const statusBefore = w.status();
  await w.command(structureSpin3dCommandId);
  await act(async () => vi.waitFor(() => {
    if (w.status() === statusBefore && !w.overlay()) throw new Error(`Spin 3D has not answered: ${w.status()}`);
  }, { timeout: 15000, interval: 20 }));
  return { before, after: w.snapshot(), historyBefore, historyAfter: w.history(), status: w.status(), overlay: w.overlay() !== null };
}

function previewOf(result: ElectronMarkProducerResult): ElectronMarkPreviewResult {
  if (result.kind !== "preview") throw new TypeError(`${result.action}: expected a preview, got ${result.kind}`);
  return result;
}

function admissionOf(result: ElectronMarkProducerResult): ElectronMarkAdmissionResult {
  if (result.kind !== "admission") {
    throw new TypeError(`${result.action}: expected an admission, got ${result.kind}${result.kind === "refusal" ? ` (${result.message})` : ""}`);
  }
  return result;
}

function required<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`${what} was not observed`);
  return value;
}

/** The marks whose stored placement the commit changed. */
function movedMarkIds(before: ChemDraftDocument, after: ChemDraftDocument): string[] {
  return before.pages[0].objects.flatMap(object => {
    if (object.type !== "electron-mark") return [];
    const next = markOf(after, object.id);
    return next.x !== object.x || next.y !== object.y || next.rotation !== object.rotation ? [object.id] : [];
  });
}

/** The pre-edit chemistry agrees: the host '-''s committed owner is the atom its stored link names. */
function expectOwnerIsLink(document: ChemDraftDocument, markId: string) {
  const record = required(ownerTriples(document).get(markKey(document.pages[0].id, markId)), `${markId}'s owner record`);
  expect(record.link).not.toBeNull();
  expect(record.owner, "the owner is the atom the stored link names").toBe(record.link);
}

const atomPositions = (document: ChemDraftDocument, moleculeId: string) => moleculeOf(document, moleculeId).atoms.map(atom => [atom.x, atom.y]);

/** The refusal Spin 3D, 3D cleanup and Interactive 3D give a selection holding one mark of another molecule (literal). */
const FOREIGN_MARK_REFUSAL = (command: string) =>
  `${command} cannot keep the selected mark on an atom of this molecule. Deselect the mark, or move it onto one of the molecule's atoms.`;

/**
 * An accepted edit keeps the chemistry: the whole owner and link map, the literal link sums, every
 * intrinsic charge, the host's and the other molecule's graphs (atom and bond ids, orders, stereo,
 * mark charges and radicals) and regenerated identity, and the other molecule and its mark untouched.
 */
function expectEditKeepsChemistry(edit: ElectronMarkEditResult, fixture: MarkedHostFixture) {
  expect(ownerTriples(edit.after)).toStrictEqual(ownerTriples(edit.before));
  expect(literalLinkFailures(edit.after)).toStrictEqual([]);
  expect(intrinsicCharges(edit.after)).toStrictEqual(intrinsicCharges(edit.before));
  for (const moleculeId of [fixture.hostId, fixture.otherId]) {
    expect(moleculeGraph(moleculeOf(edit.after, moleculeId)), `${moleculeId}'s graph`).toStrictEqual(moleculeGraph(moleculeOf(edit.before, moleculeId)));
    expect(regeneratedIdentity(rdkit, moleculeOf(edit.after, moleculeId)), `${moleculeId}'s identity`)
      .toStrictEqual(regeneratedIdentity(rdkit, moleculeOf(edit.before, moleculeId)));
  }
  expect(moleculeOf(edit.after, fixture.otherId)).toStrictEqual(moleculeOf(edit.before, fixture.otherId));
  expect(markOf(edit.after, fixture.otherMarkId)).toStrictEqual(markOf(edit.before, fixture.otherMarkId));
}

// ---------------------------------------------------------------------------------------------
// Suite setup
// ---------------------------------------------------------------------------------------------

beforeAll(async () => {
  previousActEnvironment = (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT;
  (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = true;
  installDomRdkitLoader();
  installDomRdkitLoader(setRdkitModuleLoader);
  rdkit = await ensureRdkit();
  await ensureOclResources();
  vi.stubGlobal("localStorage", new MemoryStorage());
  vi.stubGlobal("ResizeObserver", TestResizeObserver);
  vi.stubGlobal("CSS", { escape: (value: string) => value });
  vi.spyOn(window, "requestAnimationFrame").mockImplementation(callback => {
    const id = ++frameId;
    frames.set(id, callback);
    if (!manualFrames) {
      frameTimers.set(id, setTimeout(() => {
        frameTimers.delete(id);
        const pending = frames.get(id);
        if (!pending) return;
        frames.delete(id);
        pending(performance.now());
      }, 0));
    }
    return id;
  });
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation(id => {
    frames.delete(id);
    clearTimeout(frameTimers.get(id));
    frameTimers.delete(id);
  });
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.hasPointerCapture = () => false;
});

afterAll(() => {
  dropPendingFrames();
  Element.prototype.setPointerCapture = captureMethods.set;
  Element.prototype.releasePointerCapture = captureMethods.release;
  Element.prototype.hasPointerCapture = captureMethods.has;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.mocked(invoke).mockReset();
  setEngine3dTransportForTesting();
  // Both loaders installDomRdkitLoader installed: the bare package's and the linked source module's.
  resetRdkitForTesting();
  resetLinkedRdkitForTesting();
  if (previousActEnvironment === undefined) delete (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT;
  else (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
});

/** The deadline of a hook that mounts the window once or three times (each mount is fresh). */
const ROW_TIMEOUT = 60_000;

// ---------------------------------------------------------------------------------------------
// retained-preview
// ---------------------------------------------------------------------------------------------

describe.each(ELECTRON_MARK_ANGLES)("retained-preview at %d°: drag the wide C–O host only, (13, 7) page px", angle => {
  let run: RowRun<RetainedFixture>;
  let preview: ElectronMarkPreviewResult;
  let notes: RetainedNotes;
  let before: ChemDraftDocument;
  let frame: ChemDraftDocument;
  let release: ChemDraftDocument;
  /** How far the legacy '-' was last painted from where release commits it. */
  let legacyPaintedGap = Number.NaN;

  beforeAll(async () => {
    run = await runMounted("retained-preview", angle, retainedFixture(angle));
    preview = previewOf(run.result);
    notes = required(run.notes.retained, "the retained drag");
    before = notes.start;
    frame = required(preview.frames[0], "the painted frame");
    release = required(preview.release, "the release");
    legacyPaintedGap = pointDistance(markCenter(markOf(frame, "m")), markCenter(markOf(release, "m")));
  }, ROW_TIMEOUT);

  it("the drag starts on the molecule alone, and the document stays at its start while it is painted", () => {
    expect(before.selection.objectIds).toEqual(["A"]);
    expect(notes.during).toStrictEqual(before);
  });

  it("the host and its live-linked pair are painted translated by (13, 7)", () => {
    for (const id of ["A", "lp"]) {
      const painted = required(notes.paint.get(id), `${id}'s paint`);
      expect(painted.x, `${id} x`).toBeCloseTo(MOVE_DELTA.x, 9);
      expect(painted.y, `${id} y`).toBeCloseTo(MOVE_DELTA.y, 9);
    }
    const atomsBefore = drawnAtoms(before, "A");
    drawnAtoms(frame, "A").forEach((point, index) => {
      const moved = difference(point, required(atomsBefore[index], `atom ${index}`));
      expect(moved.x).toBeCloseTo(MOVE_DELTA.x, 9);
      expect(moved.y).toBeCloseTo(MOVE_DELTA.y, 9);
    });
    const pair = difference(markCenter(markOf(frame, "lp")), markCenter(markOf(before, "lp")));
    expect(pair.x).toBeCloseTo(MOVE_DELTA.x, 9);
    expect(pair.y).toBeCloseTo(MOVE_DELTA.y, 9);
  });

  it("the legacy bond-anchored '-' is read from the painted frame at finite coordinates", () => {
    const painted = required(notes.paint.get("m"), "m's paint");
    expect(Number.isFinite(painted.x), "m's painted x").toBe(true);
    expect(Number.isFinite(painted.y), "m's painted y").toBe(true);
    const center = markCenter(markOf(frame, "m"));
    expect(Number.isFinite(center.x), "m's frame x").toBe(true);
    expect(Number.isFinite(center.y), "m's frame y").toBe(true);
    expect(Number.isFinite(legacyPaintedGap), "the gap to release").toBe(true);
  });

  it("release commits one undoable move: the host and both marks by (13, 7)", () => {
    expect(notes.historyAfterRelease).toEqual(["true", "false"]);
    const atomsBefore = drawnAtoms(before, "A");
    drawnAtoms(release, "A").forEach((point, index) => {
      const moved = difference(point, required(atomsBefore[index], `atom ${index}`));
      expect(moved.x).toBeCloseTo(MOVE_DELTA.x, 9);
      expect(moved.y).toBeCloseTo(MOVE_DELTA.y, 9);
    });
    for (const id of ["m", "lp"]) {
      const moved = difference(markCenter(markOf(release, id)), markCenter(markOf(before, id)));
      expect(moved.x, `${id} x`).toBeCloseTo(MOVE_DELTA.x, 9);
      expect(moved.y, `${id} y`).toBeCloseTo(MOVE_DELTA.y, 9);
    }
    expect(notes.historyAfterUndo).toEqual(["false", "true"]);
    expect(notes.undone).toStrictEqual(before);
  });

  it("release clears every transient transform", () => {
    expect(notes.previewTargetsAfterRelease).toBe(0);
    expect(notes.hostTranslateAfterRelease).toBe("");
    expect(notes.hostTranslateAfterRelease).toBe(notes.hostTranslateBeforeDrag);
    expect([...notes.markTransformsBeforeDrag.keys()].sort()).toEqual(["lp", "m"]);
    expect(notes.markTransformsAfterRelease).toStrictEqual(notes.markTransformsBeforeDrag);
  });

  it("release converts the carried legacy bond-anchored '-' to an explicit link to its owner O (the intended carry)", () => {
    const key = markKey(before.pages[0].id, "m");
    const o = JSON.stringify([before.pages[0].id, "A", "o"]);
    expect(markOf(before, "m").anchor).toStrictEqual({ kind: "bond", objectId: "A", bondId: "co" });
    expect(markOf(before, "m").atomAssociation).toBeUndefined();
    expect(ownerTriples(before).get(key)).toStrictEqual({ owner: o, link: null });
    expect(markOf(release, "m").anchor).toStrictEqual({ kind: "atom", objectId: "A", atomId: "o" });
    expect(markOf(release, "m").atomAssociation).toBe("explicit");
    expect(ownerTriples(release).get(key)).toStrictEqual({ owner: o, link: o });
  });

  it("release keeps every committed owner and the host's regenerated chemistry", () => {
    // The whole owner and link map: unchanged but for the carried legacy '-' now linked to its owner.
    expect(ownerTriples(release)).toStrictEqual(ownersWithMarkLinkedToOwner(before, "m"));
    expect(literalLinkFailures(release)).toStrictEqual([]);
    expect(intrinsicCharges(release)).toStrictEqual(intrinsicCharges(before));
    for (const moleculeId of ["A", "B"]) {
      expect(moleculeGraph(moleculeOf(release, moleculeId)), `${moleculeId}'s graph`).toStrictEqual(moleculeGraph(moleculeOf(before, moleculeId)));
      expect(regeneratedIdentity(rdkit, moleculeOf(release, moleculeId)), `${moleculeId}'s identity`)
        .toStrictEqual(regeneratedIdentity(rdkit, moleculeOf(before, moleculeId)));
    }
    expect(moleculeOf(release, "B")).toStrictEqual(moleculeOf(before, "B"));
    expect(markOf(release, "lp").anchor).toStrictEqual({ kind: "atom", objectId: "A", atomId: "o" });
  });

  it("supplies callbacks for exactly its own four mounted rows", () => {
    // The record this suite's own mounted run supplied (set up in this suite's beforeAll).
    expect([...run.callbackIds].sort()).toEqual([...DOM_ROW_IDS].sort());
  });

  it.fails(`marks-one-ownership-rule stage 3 retained-preview at ${angle}°: the legacy bond-anchored '-' is last painted where release commits it`, () => {
    expect(legacyPaintedGap).toBeLessThanOrEqual(1e-6);
  });
});

// ---------------------------------------------------------------------------------------------
// rotate-model: numeric X/Y rotation of the stored model
// ---------------------------------------------------------------------------------------------

describe.each(ELECTRON_MARK_ANGLES)("rotate-model at %d°: numeric X 31°, Y 0° on the marked aspirin's stored seed 42 model, Keep", angle => {
  let run: RowRun<MarkedHostFixture>;
  let edit: ElectronMarkEditResult;
  let notes: RotationNotes;

  beforeAll(async () => {
    run = await runMounted("rotate-model", angle, await aspirinFixture(angle, "the molecule", { model: true, bent: false }));
    edit = editOf(run.result);
    notes = required(run.notes.rotation, "the rotation entry");
  }, ROW_TIMEOUT);

  it("the preview is installed with no refusal and changes the projected atoms", () => {
    expect(edit.next).not.toBe(edit.before);
    expect(notes.preview).toBe(edit.next);
    expect(atomPositions(edit.next, run.fixture.hostId)).not.toEqual(atomPositions(edit.before, run.fixture.hostId));
    expect(notes.previewStatus).not.toMatch(/not applied/);
  });

  it("the original stereo reference accepts the installed preview (assertSpin3dDocumentIdentity)", () => {
    // The window's own call, observed through a pass-through spy: the start document, the installed preview, the reference.
    const check = required(notes.identityCheck, "the window's identity check");
    expect(check.start).toBe(edit.before);
    expect(check.document).toBe(edit.next);
    expect(check.reference).toBeInstanceOf(Spin3dStereoReference);
    expect(check.outcome).toBe("return");
    // The original reference: built from the host molecule of the start document, not from the rotated one.
    if (!(check.reference instanceof Spin3dStereoReference)) throw new TypeError("The identity check was given no stereo reference");
    expect(check.reference.source).toBe(moleculeOf(edit.before, run.fixture.hostId));
    expect(check.reference.source).not.toBe(moleculeOf(edit.next, run.fixture.hostId));
  });

  it("Keep commits the preview as one Undo entry, its status beginning 'Rotation applied'", () => {
    expect(edit.status).toMatch(/^Rotation applied/);
    expect(notes.historyBefore).toEqual(["false", "false"]);
    expect(notes.historyAfterKeep).toEqual(["true", "false"]);
    expect(atomPositions(edit.after, run.fixture.hostId)).toEqual(atomPositions(edit.next, run.fixture.hostId));
    expect(notes.historyAfterUndo).toEqual(["false", "true"]);
    expect(notes.statusAfterUndo).toBe(`Undid ${required(edit.undoLabel, "the undo label")}`);
    expect(edit.undoLabel).toBe("Rotate molecule");
    expect(atomPositions(required(notes.undone, "the undone drawing"), run.fixture.hostId)).toEqual(atomPositions(edit.before, run.fixture.hostId));
  });

  it("the saved orientation is rotateSpin3dXY(start, X 31°, Y 0°)", () => {
    const model = required(workflow.validSpin3dModelFor(moleculeOf(edit.after, run.fixture.hostId)), "the saved model");
    const expected = rotateSpin3dXY(notes.startOrientation, ROTATION_X_DEGREES * Math.PI / 180, 0);
    for (const axis of ["x", "y", "z", "w"] as const) expect(model.orientation[axis], axis).toBeCloseTo(expected[axis], 9);
  });

  it("no mark moves independently: the policy is selectionTransformChemistry(undefined, undefined) and the guard passes", () => {
    // Keep's own calls, observed through a pass-through spy, and the policy they returned.
    expect(notes.keepPolicyCalls).toStrictEqual([[undefined, undefined]]);
    expect(edit.policy).toStrictEqual({ kind: "preserve" });
    expect(edit.independentlyMovedMarkIds).toBeUndefined();
    expect(editGuardRefusals(edit)).toEqual([]);
    // Keep's own commit guard, observed through a pass-through spy: the policy it was given and the
    // start, preview and committed documents it compared, and no refusal.
    expect(notes.keepGuardChecks).toHaveLength(1);
    const guard = required(notes.keepGuardChecks[0], "Keep's commit guard");
    expect(guard.policy).toStrictEqual({ kind: "preserve" });
    expect(guard.check.before).toBe(edit.before);
    expect(guard.check.next).toBe(edit.next);
    expect(guard.check.after).toBe(edit.next);
    expect(guard.refusals).toEqual([]);
  });

  it("the '-' stays the carboxylate O's: committed owners and regenerated chemistry", () => {
    const hostAtomId = required(run.fixture.hostAtomId, "the host atom");
    expectOwnerIsLink(edit.before, run.fixture.hostMarkId);
    expect(markOf(edit.after, run.fixture.hostMarkId).anchor).toStrictEqual({ kind: "atom", objectId: run.fixture.hostId, atomId: hostAtomId });
    expectEditKeepsChemistry(edit, run.fixture);
  });

  it("the molecule alone: its own '-' is the only mark Keep moves, and the other molecule is untouched", () => {
    expect(movedMarkIds(edit.before, edit.after)).toEqual([run.fixture.hostMarkId]);
    expect(moleculeOf(edit.after, run.fixture.otherId)).toStrictEqual(moleculeOf(edit.before, run.fixture.otherId));
  });

  it("model check of the selection reader only (not a mounted run): singleMoleculeTransformSelection folds its own mark into the molecule and leaves the other's uncarried", () => {
    expect(workflow.singleMoleculeTransformSelection(withSelection(run.fixture.document, [run.fixture.hostId, run.fixture.hostMarkId])))
      .toStrictEqual({ objectIds: [run.fixture.hostId], uncarriedMarkIds: [] });
    expect(workflow.singleMoleculeTransformSelection(withSelection(run.fixture.document, [run.fixture.hostId, run.fixture.otherMarkId])))
      .toStrictEqual({ objectIds: [run.fixture.hostId, run.fixture.otherMarkId], uncarriedMarkIds: [run.fixture.otherMarkId] });
  });
});

describe.each(ELECTRON_MARK_ANGLES)("rotate-model at %d°: numeric X 90°, Y 0° (edge-on) on the marked cis-2-butene's stored model, refused, then Keep", angle => {
  let run: RowRun<MarkedHostFixture>;
  let refusal: ElectronMarkRefusalResult;
  let notes: RotationNotes;

  beforeAll(async () => {
    run = await runMounted("rotate-model", angle, { ...buteneFixture(angle, "the molecule"), rotationXDegrees: EDGE_ON_X_DEGREES });
    refusal = refusalOfResult(run.result);
    notes = required(run.notes.rotation, "the rotation entry");
  }, ROW_TIMEOUT);

  it("the edge-on preview is refused and nothing is installed", () => {
    expect(notes.previewStatus).toMatch(/^3D rotation not applied:/);
    expect(notes.preview).toBe(refusal.before);
    // The projected double bond's own stereo refusal, not only the generic prefix.
    expect(notes.previewStatus).toBe(EDGE_ON_REFUSAL);
  });

  it("Keep leaves the start document and no history", () => {
    expect(refusal.message).toMatch(/^3D rotation not applied:/);
    expect(refusal.after).toStrictEqual(refusal.before);
    expect(notes.historyBefore).toEqual(["false", "false"]);
    expect(notes.historyAfterKeep).toEqual(["false", "false"]);
    expect(refusal.historyUnchanged).toBe(true);
    expect(notes.keepPolicyCalls).toEqual([]);
    expect(notes.keepGuardChecks).toEqual([]);
  });

  it("Keep reports the projected double bond's stereo refusal and closes the X/Y entry", () => {
    expect(refusal.message).toBe(EDGE_ON_REFUSAL);
    expect(notes.formOpenAfterKeep).toBe(false);
  });
});

// Stage 4 handoff: in today's window the numeric X/Y entry opens only for a molecule selected alone.
// A selection of the molecule with a mark is a group selection, whose frame offers no numeric entry
// (MainWindow's GroupSelectionOverlay); the own-mark and foreign-mark selections reach no X/Y producer.
describe.each(ELECTRON_MARK_ANGLES)("rotate-model at %d°: what the mounted window offers for numeric X/Y, by selection", angle => {
  const offered = new Map<Selection, { fixture: MarkedHostFixture; entry: OfferedXyEntry }>();
  const offeredFor = (selection: Selection) => required(offered.get(selection), `the X/Y entry offered for ${selection}`);

  beforeAll(async () => {
    for (const selection of SELECTIONS) {
      const fixture = await aspirinFixture(angle, selection, { model: true, bent: false });
      offered.set(selection, { fixture, entry: await withMountedWindow(fixture.document, undefined, observeOfferedXyEntry) });
    }
  }, ROW_TIMEOUT);

  it("the molecule alone: its own 3D handle opens the X/Y entry", () => {
    const { fixture, entry } = offeredFor("the molecule");
    expect(entry.selection).toEqual([fixture.hostId]);
    expect(entry.groupFrame).toBe(false);
    expect(entry.tilt3dHandles).toBeGreaterThan(0);
    expect(entry.xyEntryOpened).toBe(true);
  });

  it.each(["the molecule and its own mark", "the molecule and the other molecule's mark"] as const)(
    "%s: the window holds a group selection, which offers no numeric X/Y entry", selection => {
      const { fixture, entry } = offeredFor(selection);
      expect(entry.selection).toEqual(selectionIds(fixture, selection));
      expect(entry.groupFrame).toBe(true);
      expect(entry.tilt3dHandles).toBe(0);
      expect(entry.xyEntryOpened).toBe(false);
    });
});

// ---------------------------------------------------------------------------------------------
// clean-3d: the real asynchronous 3D cleanup command
// ---------------------------------------------------------------------------------------------

describe.each(ELECTRON_MARK_ANGLES)("clean-3d at %d°: structure.cleanup3d on the bent, marked aspirin", angle => {
  const runs = new Map<Selection, RowRun<MarkedHostFixture>>();
  const runOf = (selection: Selection) => required(runs.get(selection), `clean-3d with ${selection}`);

  beforeAll(async () => {
    for (const selection of SELECTIONS) {
      runs.set(selection, await runMounted("clean-3d", angle, await aspirinFixture(angle, selection, { model: false, bent: true })));
    }
  }, ROW_TIMEOUT);

  it.each(["the molecule", "the molecule and its own mark"] as const)("%s: the asynchronous OCL relayout commits new coordinates", selection => {
    const run = runOf(selection);
    const edit = editOf(run.result);
    const notes = required(run.notes.cleanup, "the cleanup");
    expect(notes.relayoutCalls).toBeGreaterThan(0);
    expect(edit.status).toMatch(/^Rebuilt a clean 2D layout/);
    expect(atomPositions(edit.after, run.fixture.hostId)).not.toEqual(atomPositions(edit.before, run.fixture.hostId));
    expect(notes.historyAfter).toEqual(["true", "false"]);
    expect(atomPositions(required(notes.undone, "the undone drawing"), run.fixture.hostId)).toEqual(atomPositions(edit.before, run.fixture.hostId));
  });

  it.each(["the molecule", "the molecule and its own mark"] as const)("%s: chemistry and owners are unchanged, and the commit guard passes", selection => {
    const run = runOf(selection);
    const edit = editOf(run.result);
    const hostAtomId = required(run.fixture.hostAtomId, "the host atom");
    expectOwnerIsLink(edit.before, run.fixture.hostMarkId);
    expect(markOf(edit.after, run.fixture.hostMarkId).anchor).toStrictEqual({ kind: "atom", objectId: run.fixture.hostId, atomId: hostAtomId });
    expect(editGuardRefusals(edit)).toEqual([]);
    expectEditKeepsChemistry(edit, run.fixture);
  });

  it("the molecule and its own mark: the selection folds to the molecule, and its mark is the one carried", () => {
    const run = runOf("the molecule and its own mark");
    expect(workflow.singleMoleculeSelection(run.fixture.document)).toStrictEqual({ objectIds: [run.fixture.hostId], uncarriedMarkIds: [] });
    const edit = editOf(run.result);
    expect(movedMarkIds(edit.before, edit.after)).toEqual([run.fixture.hostMarkId]);
  });

  it("the molecule and the other molecule's mark: refused by name before any relayout, drawing and history unchanged", () => {
    const run = runOf("the molecule and the other molecule's mark");
    expect(workflow.singleMoleculeSelection(run.fixture.document)).toStrictEqual({
      objectIds: [run.fixture.hostId, run.fixture.otherMarkId], uncarriedMarkIds: [run.fixture.otherMarkId]
    });
    const refusal = refusalOfResult(run.result);
    expect(refusal.message).toBe(FOREIGN_MARK_REFUSAL("3D cleanup"));
    expect(refusal.historyUnchanged).toBe(true);
    expect(required(run.notes.cleanup, "the cleanup").relayoutCalls).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------
// interactive-3d: session admission through the native-session transport
// ---------------------------------------------------------------------------------------------

describe.each(ELECTRON_MARK_ANGLES)("interactive-3d at %d°: structure.openInteractive3d on the marked cis-2-butene's stored model", angle => {
  const runs = new Map<Selection, RowRun<MarkedHostFixture>>();
  const runOf = (selection: Selection) => required(runs.get(selection), `interactive-3d with ${selection}`);

  beforeAll(async () => {
    for (const selection of SELECTIONS) {
      const fixture = buteneFixture(angle, selection);
      // The embed answers with the stored seed, keyed by the fixture's own atom ids.
      const embed = positionMap(moleculeOf(fixture.document, fixture.hostId).atoms.map(atom => atom.id), BUTENE_SEED);
      runs.set(selection, await runMounted("interactive-3d", angle, fixture, embed));
    }
  }, ROW_TIMEOUT);

  it.each(["the molecule", "the molecule and its own mark"] as const)(
    "%s: admitted with one createSession from the fixture's atom ids, the overlay and session armed, no drawing edit", selection => {
      const run = runOf(selection);
      const admission = admissionOf(run.result);
      const notes = required(run.notes.interactive, "the session");
      expectOwnerIsLink(admission.drawingBefore, run.fixture.hostMarkId);
      expect(admission.sessionCalls).toBe(1);
      expect(notes.overlayArmed).toBe(true);
      expect(admission.sessionState).toContain(interactive3dPhaseLabel("ready"));
      const ids = moleculeOf(admission.drawingBefore, run.fixture.hostId).atoms.map(atom => atom.id);
      expect(required(notes.createSessions[0], "the createSession").input.coords3dByAtomId).toStrictEqual(positionMap(ids, BUTENE_SEED));
      expect(admission.drawingAfter).toStrictEqual(admission.drawingBefore);
    });

  it("the molecule and its own mark: the selection folds to the molecule", () => {
    const run = runOf("the molecule and its own mark");
    expect(workflow.singleMoleculeSelection(run.fixture.document)).toStrictEqual({ objectIds: [run.fixture.hostId], uncarriedMarkIds: [] });
  });

  it("the molecule and the other molecule's mark: refused by name before any session opens (zero createSession)", () => {
    const run = runOf("the molecule and the other molecule's mark");
    expect(workflow.singleMoleculeSelection(run.fixture.document)).toStrictEqual({
      objectIds: [run.fixture.hostId, run.fixture.otherMarkId], uncarriedMarkIds: [run.fixture.otherMarkId]
    });
    const refusal = refusalOfResult(run.result);
    expect(refusal.message).toBe(FOREIGN_MARK_REFUSAL("Interactive 3D"));
    expect(required(run.notes.interactive, "the session").createSessions).toHaveLength(0);
    expect(refusal.historyUnchanged).toBe(true);
    expect(refusal.after).toStrictEqual(refusal.before);
  });
});

// ---------------------------------------------------------------------------------------------
// spin (the Spin suite's row): the foreign-mark refusal observed at the mounted command boundary
// ---------------------------------------------------------------------------------------------

describe.each(ELECTRON_MARK_ANGLES)("spin at %d°: Spin 3D on the molecule and the other molecule's mark, at the mounted command", angle => {
  let observation: SpinCommandObservation;

  beforeAll(async () => {
    const fixture = await aspirinFixture(angle, "the molecule and the other molecule's mark", { model: false, bent: false });
    observation = await withMountedWindow(fixture.document, undefined, observeSpinCommand);
  }, ROW_TIMEOUT);

  it("refuses by name before opening: the refusal, no overlay, drawing and history unchanged", () => {
    expect(observation.status).toBe(FOREIGN_MARK_REFUSAL("Spin 3D"));
    expect(observation.overlay).toBe(false);
    expect(observation.after).toBe(observation.before);
    expect(observation.historyBefore).toEqual(["false", "false"]);
    expect(observation.historyAfter).toEqual(observation.historyBefore);
  });
});
