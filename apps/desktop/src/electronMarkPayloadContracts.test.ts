// The payload, drawing and import rows of the electron-mark producer contract (1.2.5 stage 1,
// package M-01c3). This suite supplies the payload callbacks of the 18 delegated entries of
// ELECTRON_MARK_PRODUCERS (testSupport/electronMarkContracts.ts) and runs exactly those entries,
// each at 0°, 37°, 90° and 180°, through runElectronMarkProducer. Every callback calls the real
// producer with the fixture it is given (model callbacks get no tab), and an edit is committed the
// way prepareDocumentCommit commits it (carry, then normalize) under the policy its caller in
// MainWindow passes. Copy, Cut's payload and the import readers are judged by their own witnesses
// (the payload, the reader output, the admission), never by a global edit assertion.
//
// Stage 4 handoff (no production signature changes now): copy-whole and copy-parts register at
// createSelectionClipboardPayload, paste at pasteSelectionClipboardPayload, duplicate at
// duplicateSelectedDocumentObjects, cut at deleteClipboardSelection, and mol-import and cdxml-import
// at admission (STAGE_4_REGISTRATION below names each point; the row tests name it in their titles).
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  admitParsedDocument,
  createDocumentHistory,
  createEmptyDocument,
  moleculeToMolfileV3000,
  type ChemDraftDocument,
  type DocumentObject,
  type ElectronMarkObject,
  type MoleculeAtom,
  type MoleculeBond,
  type MoleculeObject
} from "@chemdraft/chem-core";
import type { ClipboardDetectedPayload } from "@chemdraft/clipboard-adapter";
import { nativeSingleBondGraphMetadata, nativeSingleBondGraphSmiles } from "@chemdraft/document-workflow-core";
import type { EditorSaveResult } from "@chemdraft/editor-adapter";
import { resetIsoSpecForTesting } from "@chemdraft/isospec-adapter";
import { nativeBondOrderResolution, nativeEnhancedStereoAtomIndicators, transformPointForObject } from "@chemdraft/layout-engine";
import { ensureOclResources } from "@chemdraft/ocl-adapter";
import { ensureRdkit, resetRdkitForTesting } from "@chemdraft/rdkit-adapter";
import { installNodeRdkitModuleLoader } from "@chemdraft/rdkit-adapter/node";
import { electronMarkDrawing, storedMarkView } from "../../../packages/document-workflow-core/test/electronMarkContractFixtures";
import {
  CHEMISTRY_EDIT,
  PRESERVE_CHEMISTRY,
  preserveChemistry,
  structureEditChemistry,
  structureEditorChemistry,
  type CommitChemistryPolicy
} from "./commitChemistryGuard";
import * as workflow from "./documentWorkflow";
import { applyEraserSweep, eraserSweepInSelectionRect, eraserSweepMoleculePart, type EraserSweep } from "./documentWindow/selection/regionSelection";
import {
  DISTANT_TEXT,
  ELECTRON_MARK_ANGLES,
  ELECTRON_MARK_PAYLOAD_IDS,
  ELECTRON_MARK_PRODUCERS,
  commitModelEdit,
  drawnAtom,
  drawnAtoms,
  editGuardRefusals,
  editOf,
  expectEditChemistry,
  expectEditOwners,
  firstPageOf,
  intrinsicCharges,
  literalLinkFailures,
  markAtomLink,
  markCenter,
  markKey,
  markOf,
  marksOf,
  moleculeGraph,
  moleculeOf,
  moleculesOf,
  ownerTriple,
  ownerTriples,
  pointDistance,
  pageObjects,
  regeneratedIdentity,
  runElectronMarkProducer,
  saveReopenAndInsertText,
  smilesIdentity,
  stableGraph,
  stereoBondStyle,
  textRecords,
  unmarkedOxygenDrawing,
  withSelection,
  type ElectronMarkAngle,
  type ElectronMarkAdmissionResult,
  type ElectronMarkCallback,
  type ElectronMarkCheck,
  type ElectronMarkEditExpectation,
  type ElectronMarkEditResult,
  type ElectronMarkOwnerRecord,
  type ElectronMarkPayloadCallbacks,
  type ElectronMarkPayloadProducerId,
  type ElectronMarkPayloadResult,
  type ElectronMarkProducerResult,
  type ElectronMarkRdkit,
  type Point
} from "./testSupport/electronMarkContracts";

vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));

const NOW = new Date("2026-01-01T00:00:00.000Z");
const PAGE = "p";
/** Page-coordinate equality for exact rigid maps (no stereo or projection tolerance). */
const EXACT = 1e-8;
const AO = ownerTriple(PAGE, "A", "o");
const UNOWNED: ElectronMarkOwnerRecord = { owner: null, link: null };
const ownedBy = (triple: string): ElectronMarkOwnerRecord => ({ owner: triple, link: triple });
const LONE_PAIR_DEFECT = "lone-pair-link-moves-on-rotated-molecule";
const STAGE_TO_BE_ASSIGNED = "stage to be assigned";
const EDITOR_SAVE_MARKED_REFUSAL =
  "This molecule has charge or radical marks; edit it on the canvas, or remove the marks first, then use the structure editor.";

/** Stage 4 handoff: where each copy, paste, Duplicate, Cut and import producer registers its id. */
const STAGE_4_REGISTRATION = {
  "copy-whole": "createSelectionClipboardPayload",
  "copy-parts": "createSelectionClipboardPayload",
  paste: "pasteSelectionClipboardPayload",
  duplicate: "duplicateSelectedDocumentObjects",
  cut: "deleteClipboardSelection",
  "mol-import": "admission of applyClipboardPastePayload's document (the paste commit)",
  "cdxml-import": "admission of the CDXML reader's document (normalizeCommittedDocument(admitParsedDocument(...)))"
} as const satisfies Readonly<Partial<Record<ElectronMarkPayloadProducerId, string>>>;

// =============================================================================================
// Suite-local fixtures (helpers copied, never imported from another suite)
// =============================================================================================

function turn(point: Point, pivot: Point, degrees: number): Point {
  const radians = degrees * Math.PI / 180;
  const x = point.x - pivot.x, y = point.y - pivot.y;
  return { x: pivot.x + x * Math.cos(radians) - y * Math.sin(radians), y: pivot.y + x * Math.sin(radians) + y * Math.cos(radians) };
}

function nativeMolecule(id: string, atoms: MoleculeAtom[], bonds: MoleculeBond[], rotation: number): MoleculeObject {
  const xs = atoms.map(atom => atom.x), ys = atoms.map(atom => atom.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return {
    id, type: "molecule", x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y,
    rotation, style: {}, atoms, bonds, structureFormat: "smiles",
    structure: nativeSingleBondGraphSmiles(atoms, bonds), chemistry: nativeSingleBondGraphMetadata(atoms, bonds),
    superatoms: [], rGroups: []
  };
}

/** `molecule` turned rigidly by `degrees` about `pivot`: its frame center moves to the turned point and its frame turns with it. */
function turnedRigidly(molecule: MoleculeObject, pivot: Point, degrees: number): MoleculeObject {
  const center = { x: molecule.x + molecule.width / 2, y: molecule.y + molecule.height / 2 };
  const moved = turn(center, pivot, degrees);
  const dx = moved.x - center.x, dy = moved.y - center.y;
  return { ...molecule, x: molecule.x + dx, y: molecule.y + dy, rotation: degrees,
    atoms: molecule.atoms.map(atom => ({ ...atom, x: atom.x + dx, y: atom.y + dy })) };
}

function markAt(id: string, center: Point, fields: Pick<ElectronMarkObject, "markKind" | "anchor"> &
  Partial<Pick<ElectronMarkObject, "charge" | "radical" | "atomAssociation">>): ElectronMarkObject {
  return { id, type: "electron-mark", x: center.x - 4, y: center.y - 4, width: 8, height: 8, rotation: 0, style: {}, ...fields };
}

/** Where `atomId` of `molecule` is drawn on the page. */
function drawnOf(molecule: MoleculeObject, atomId: string): Point {
  const atom = molecule.atoms.find(candidate => candidate.id === atomId);
  if (!atom) throw new TypeError(`Missing atom ${molecule.id}/${atomId}`);
  const point = transformPointForObject(molecule, atom);
  return { x: point.x, y: point.y };
}

/** A mark center `distance` px beyond `atomId`, along the drawn bond from `fromAtomId`. */
function beyond(molecule: MoleculeObject, fromAtomId: string, atomId: string, distance: number): Point {
  const from = drawnOf(molecule, fromAtomId), to = drawnOf(molecule, atomId);
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  return { x: to.x + distance * (to.x - from.x) / length, y: to.y + distance * (to.y - from.y) / length };
}

function withObjects(base: ChemDraftDocument, objects: readonly DocumentObject[]): ChemDraftDocument {
  return { ...base, pages: base.pages.map((page, index) => index === 0 ? { ...page, objects: [...objects] } : page) };
}

function withExtra(base: ChemDraftDocument, extra: readonly DocumentObject[]): ChemDraftDocument {
  return withObjects(base, [...pageObjects(base), ...extra]);
}

const single = (id: string, fromAtomId: string, toAtomId: string): MoleculeBond => ({ id, fromAtomId, toAtomId, order: "single" });

/** Unmarked sodium, alone. */
function sodium(angle: ElectronMarkAngle): MoleculeObject {
  return nativeMolecule("Na", [{ id: "na", element: "Na", x: 120, y: 480, formalCharge: 0 }], [], angle);
}

/** CN(C)C: N with three methyls at 120°, turned by `angle`. */
function trimethylamine(angle: ElectronMarkAngle): MoleculeObject {
  return nativeMolecule("T", [
    { id: "n", element: "N", x: 300, y: 560, formalCharge: 0 },
    { id: "t1", element: "C", x: 322, y: 560, formalCharge: 0 },
    { id: "t2", element: "C", x: 289, y: 579.0525588832576, formalCharge: 0 },
    { id: "t3", element: "C", x: 289, y: 540.9474411167424, formalCharge: 0 }
  ], [single("tn1", "n", "t1"), single("tn2", "n", "t2"), single("tn3", "n", "t3")], angle);
}

/** CCO turned by `angle`, with an explicit lone pair 9 px beyond O along C–O. */
function ethanolWithPair(angle: ElectronMarkAngle): { molecule: MoleculeObject; pair: ElectronMarkObject } {
  const molecule = nativeMolecule("E", [
    { id: "e0", element: "C", x: 160, y: 330, formalCharge: 0 },
    { id: "e1", element: "C", x: 179, y: 319, formalCharge: 0 },
    { id: "eo", element: "O", x: 198, y: 330, formalCharge: 0 }
  ], [single("e01", "e0", "e1"), single("e1o", "e1", "eo")], angle);
  return { molecule, pair: markAt("pair", beyond(molecule, "e1", "eo", 9), {
    markKind: "lone-pair", anchor: { kind: "atom", objectId: "E", atomId: "eo" }, atomAssociation: "explicit"
  }) };
}

const MERGE_PIVOT = { x: 193, y: 640 } as const;

/** Ethanes S (p0–p1) and Q (q0–q1) end to end, turned rigidly about their midpoint, an explicit lone pair beyond Q's far carbon q1. */
function mergeObjects(angle: ElectronMarkAngle): { source: MoleculeObject; target: MoleculeObject; pair: ElectronMarkObject } {
  const source = turnedRigidly(nativeMolecule("S", [
    { id: "p0", element: "C", x: 160, y: 640, formalCharge: 0 },
    { id: "p1", element: "C", x: 182, y: 640, formalCharge: 0 }
  ], [single("pp", "p0", "p1")], 0), MERGE_PIVOT, angle);
  const target = turnedRigidly(nativeMolecule("Q", [
    { id: "q0", element: "C", x: 204, y: 640, formalCharge: 0 },
    { id: "q1", element: "C", x: 226, y: 640, formalCharge: 0 }
  ], [single("qq", "q0", "q1")], 0), MERGE_PIVOT, angle);
  return { source, target, pair: markAt("pair", beyond(target, "q0", "q1", 9), {
    markKind: "lone-pair", anchor: { kind: "atom", objectId: "Q", atomId: "q1" }, atomAssociation: "explicit"
  }) };
}

/** `document` with A/o relabeled `element` (its stored graph rebuilt); its marks stay as they are. */
function relabeledOxygen(document: ChemDraftDocument, element: string): ChemDraftDocument {
  const A = moleculeOf(document, "A");
  const atoms = A.atoms.map(atom => atom.id === "o" ? { ...atom, element } : atom);
  const changed: MoleculeObject = { ...A, atoms, structure: nativeSingleBondGraphSmiles(atoms, A.bonds),
    chemistry: nativeSingleBondGraphMetadata(atoms, A.bonds) };
  return withObjects(document, pageObjects(document).map(object => object.id === "A" ? changed : object));
}

const ATOM_O: workflow.NativeMoleculeDeleteTarget = { objectId: "A", kind: "atom", atomId: "o", distanceToPointer: 0 };

/** The unmarked drawing with A/o an N carrying a + placed by the charge tool and normalized. */
function plusNitrogenDrawing(angle: ElectronMarkAngle): ChemDraftDocument {
  return workflow.normalizeCommittedDocument(workflow.applyChargeToolAtNativeAtom(
    relabeledOxygen(unmarkedOxygenDrawing(angle), "N"), 1, ATOM_O));
}

const ATOM_B0: workflow.NativeMoleculeDeleteTarget = { objectId: "B", kind: "atom", atomId: "b0", distanceToPointer: 0 };

/**
 * `document` with one explicitly associated radical dot on ethane B/b0, B's stored share normalized.
 * The radical tool places the dot (applyChargeToolAtNativeAtom); it marks the association explicit
 * itself only on a turned molecule (documentWorkflow.ts, `explicit: molecule.rotation !== 0`), so the
 * dot is made explicit here at every angle, as a direct drop records it. B and its dot are normalized on
 * a page of their own, so commit normalization touches nothing else of the drawing (at 90° and 180° it
 * used to move lp's link: ledger lone-pair-link-moves-on-rotated-molecule, fixed). Selection is cleared.
 */
function withExplicitDotOnB(document: ChemDraftDocument): ChemDraftDocument {
  const alone = withSelection(withObjects(document, [moleculeOf(document, "B")]), []);
  const placed = workflow.applyChargeToolAtNativeAtom(alone, { kind: "radical-dot" }, ATOM_B0);
  const dots = pageObjects(placed).filter((object): object is ElectronMarkObject => object.type === "electron-mark");
  const [dot] = dots;
  if (dots.length !== 1 || !dot || dot.markKind !== "radical-dot") throw new TypeError("The radical tool placed no single dot on B/b0");
  if (pageObjects(document).some(object => object.id === dot.id)) throw new TypeError(`The dot's id ${dot.id} is already taken`);
  const explicit: ElectronMarkObject = { ...dot, atomAssociation: "explicit" };
  const normalized = workflow.normalizeCommittedDocument(withObjects(placed, [moleculeOf(placed, "B"), explicit]));
  const B = moleculeOf(normalized, "B");
  return withSelection(withObjects(document, [...pageObjects(document).map(object => object.id === "B" ? B : object), markOf(normalized, dot.id)]), []);
}

/** The one radical dot linked to B in `document`. */
function dotOnB(document: ChemDraftDocument): ElectronMarkObject {
  const dots = marksOf(document).filter(mark => mark.markKind === "radical-dot" && markAtomLink(mark)?.objectId === "B");
  const [dot] = dots;
  if (dots.length !== 1 || !dot) throw new TypeError(`expected one dot on B, got ${dots.length}`);
  return dot;
}

/** The drawing at 0° with the explicit dot on ethane B/b0 (`withExplicitDotOnB`), and B selected. */
function radicalEthaneDrawing(): ChemDraftDocument {
  return withSelection(withExplicitDotOnB(electronMarkDrawing(0)), ["B"]);
}

const PAYLOAD_FIXTURES: { readonly [Id in ElectronMarkPayloadProducerId]: (angle: ElectronMarkAngle) => ChemDraftDocument } = {
  duplicate: angle => withSelection(electronMarkDrawing(angle), ["A"]),
  "copy-whole": angle => withSelection(electronMarkDrawing(angle), ["A"]),
  "copy-parts": angle => {
    const { molecule, pair } = ethanolWithPair(angle);
    return withSelection(withExtra(electronMarkDrawing(angle), [molecule, pair]), ["E"]);
  },
  paste: angle => withSelection(electronMarkDrawing(angle), ["A"]),
  cut: angle => withSelection(electronMarkDrawing(angle), ["A"]),
  delete: angle => withSelection(withExplicitDotOnB(withExtra(electronMarkDrawing(angle), [sodium(angle)])), ["Na"]),
  erase: angle => withExplicitDotOnB(withExtra(electronMarkDrawing(angle), [trimethylamine(angle)])),
  sweep: angle => withExplicitDotOnB(withExtra(electronMarkDrawing(angle), [trimethylamine(angle)])),
  "delete-parts": angle => withExplicitDotOnB(withExtra(electronMarkDrawing(angle), [trimethylamine(angle)])),
  "label-edit": unmarkedOxygenDrawing,
  "label-clear": angle => relabeledOxygen(unmarkedOxygenDrawing(angle), "N"),
  bond: electronMarkDrawing,
  chain: electronMarkDrawing,
  template: electronMarkDrawing,
  merge: angle => {
    const { source, target, pair } = mergeObjects(angle);
    return withExtra(electronMarkDrawing(angle), [source, target, pair]);
  },
  "editor-save": angle => withSelection(electronMarkDrawing(angle), ["B"]),
  "mol-import": electronMarkDrawing,
  "cdxml-import": () => createEmptyDocument({ pageId: PAGE, now: NOW })
};

const BOND_POINT = { x: 300, y: 120 } as const;
const CHAIN_START = { x: 200, y: 300 } as const;
const CHAIN_END = { x: 288, y: 300 } as const;
/**
 * The chain's expected page vertices (planNativeChainVertices in documentWorkflow.ts): a 22 px bond and
 * a 120° chain angle step 22·cos 30° along the drag axis per segment, so the 88 px drag rounds to five
 * segments, zig-zagging 11 px up first and back down.
 */
const CHAIN_VERTICES: readonly Point[] = Array.from({ length: 6 }, (_, index) =>
  ({ x: CHAIN_START.x + index * 22 * Math.cos(Math.PI / 6), y: CHAIN_START.y - (index % 2) * 11 }));
const TEMPLATE_POINT = { x: 300, y: 300 } as const;
const PASTE_OFFSET = { x: 90, y: 60 } as const;
const DUPLICATE_OFFSET = { x: 24, y: 24 } as const;
const MOL_PASTE_POINT = { x: 300, y: 680 } as const;
const IMPORT_POINTS = { one: { x: 100, y: 100 }, two: { x: 122, y: 100 }, pivot: { x: 111, y: 100 } } as const;
const EDITOR_OXYGEN = { x: 433, y: 360.9474411167424 } as const;

/** The two import atoms turned by `angle` about their midpoint, in page coordinates (y down). */
function importPoints(angle: ElectronMarkAngle): { one: Point; two: Point } {
  return { one: turn(IMPORT_POINTS.one, IMPORT_POINTS.pivot, angle), two: turn(IMPORT_POINTS.two, IMPORT_POINTS.pivot, angle) };
}

/** V2000 C–C with a doublet radical on atom 2 (M  RAD  1   2   2), its bond turned by `angle`; molfile y points up. */
function radicalMolfile(angle: ElectronMarkAngle): string {
  const { one, two } = importPoints(angle);
  const coordinate = (value: number) => (value / 22).toFixed(4).padStart(10);
  const atomLine = (point: Point) => `${coordinate(point.x)}${coordinate(-point.y)}${coordinate(0)} C   0  0  0  0  0  0  0  0  0  0  0  0`;
  return ["", "  ChemDraft", "", "  2  1  0  0  0  0  0  0  0  0999 V2000", atomLine(one), atomLine(two),
    "  1  2  1  0  0  0  0", "M  RAD  1   2   2", "M  END"].join("\n");
}

/** CDXML two singly bonded carbons with Radical="Doublet" on node two, turned by `angle`. */
function radicalCdxml(angle: ElectronMarkAngle): string {
  const { one, two } = importPoints(angle);
  const p = (point: Point) => `${point.x.toFixed(4)} ${point.y.toFixed(4)}`;
  return `<CDXML><page id="1"><fragment id="2">
  <n id="10" p="${p(one)}"/><n id="11" p="${p(two)}" Radical="Doublet"/>
  <b id="20" B="10" E="11"/>
</fragment></page></CDXML>`;
}

// =============================================================================================
// The payload callbacks and what they capture
// =============================================================================================

/** What a clipboard callback hands the payload to: a snapshot of its input taken before the producer ran, and the real payload. */
interface ClipboardCapture {
  readonly before: ChemDraftDocument;
  readonly payload: workflow.ChemDraftSelectionClipboardPayload;
}

/** What commitNativeAtomLabelTarget returned besides its document. */
interface LabelWitness {
  readonly target: workflow.NativeMoleculeDeleteTarget;
  readonly message: string | undefined;
  readonly refusal: string | undefined;
}

const captureKey = (name: string, angle: ElectronMarkAngle) => `${name}|${angle}`;
const clipboardCaptures = new Map<string, ClipboardCapture>();
const labelWitnesses = new Map<string, LabelWitness>();
const sweeps = new Map<string, EraserSweep>();
const editorWarnings = new Map<string, readonly workflow.EditorSaveLabelWarning[]>();

function requiredPayload(payload: workflow.ChemDraftSelectionClipboardPayload | undefined, action: string) {
  if (!payload) throw new TypeError(`${action}: createSelectionClipboardPayload returned no payload`);
  return payload;
}

function copyWhole(name: string, angle: ElectronMarkAngle, fixture: ChemDraftDocument) {
  const before = structuredClone(fixture);
  const payload = requiredPayload(workflow.createSelectionClipboardPayload(fixture), name);
  clipboardCaptures.set(captureKey(name, angle), { before, payload });
  return payload;
}

/** The fragment copy: the host's whole-object selection cleared, the terminal C and O with their bond passed as parts. */
const FRAGMENT = { objectId: "E", atomIds: ["e1", "eo"], bondIds: ["e1o"] } as const;

function labelEdit(name: string, angle: ElectronMarkAngle, fixture: ChemDraftDocument, label: string): ElectronMarkProducerResult {
  const action = `relabel A/o ${label}`;
  const result = workflow.commitNativeAtomLabelTarget(fixture, ATOM_O, label);
  labelWitnesses.set(captureKey(name, angle), { target: result.target, message: result.message, refusal: result.refusal });
  if (result.refusal) return { kind: "refusal", harness: "model", action, before: fixture, after: result.document, message: result.refusal };
  return commitModelEdit(action, fixture, result.document, CHEMISTRY_EDIT);
}

/** The structure editor's V3000 ethanol for B: b0, b1 and an O on b1, written by the native V3000 writer. */
function ethanolSave(fixture: ChemDraftDocument): EditorSaveResult {
  const B = moleculeOf(fixture, "B");
  const ethanol: MoleculeObject = { ...B, atoms: [...B.atoms, { id: "bo", element: "O", ...EDITOR_OXYGEN, formalCharge: 0 }],
    bonds: [...B.bonds, single("bbo", "b1", "bo")] };
  const molfile = moleculeToMolfileV3000(ethanol, {
    fromDocFrame: true, kekuleBondOrders: nativeBondOrderResolution(ethanol.atoms, ethanol.bonds).kekuleOrders
  }).contents;
  return { object: { ...B, structureFormat: "molfile-v3000", structure: molfile }, warnings: [] };
}

function editorSave(name: string, angle: ElectronMarkAngle, fixture: ChemDraftDocument): ElectronMarkProducerResult {
  const action = "structure-editor save of ethanol into B";
  const applied = workflow.applyEditorSaveResultWithLabelWarnings(fixture, ethanolSave(fixture));
  editorWarnings.set(captureKey(name, angle), applied.labelWarnings);
  if (applied.refusal) return { kind: "refusal", harness: "model", action, before: fixture, after: applied.document, message: applied.refusal };
  return commitModelEdit(action, fixture, applied.document, structureEditorChemistry("B"));
}

function molPaste(fixture: ChemDraftDocument, angle: ElectronMarkAngle) {
  const text = radicalMolfile(angle);
  const payload: ClipboardDetectedPayload = { kind: "molfile", format: "molfile-v2000", text, warnings: [] };
  return { text, result: workflow.applyClipboardPastePayload(fixture, payload, MOL_PASTE_POINT) };
}

function cdxmlOpen(angle: ElectronMarkAngle) {
  const text = radicalCdxml(angle);
  const opened = workflow.openNativeDocument(text);
  if (!opened.document) throw new TypeError("The CDXML reader returned no document");
  return { text, document: opened.document };
}

/** The 18 delegated payload callbacks: each calls its row's real producer with the fixture it is given. */
const PAYLOAD_CALLBACKS: { readonly [Id in ElectronMarkPayloadProducerId]: ElectronMarkCallback } = {
  "copy-whole": async ({ angle, fixture }) => {
    const payload = copyWhole("copy-whole", angle, fixture);
    return { kind: "payload", harness: "model", action: "copy A", source: fixture,
      payload: workflow.serializeSelectionClipboardPayload(payload) };
  },
  "copy-parts": async ({ angle, fixture }) => {
    const host = withSelection(fixture, []);
    const before = structuredClone(host);
    const payload = requiredPayload(workflow.createSelectionClipboardPayload(host, [FRAGMENT]), "copy-parts");
    clipboardCaptures.set(captureKey("copy-parts", angle), { before, payload });
    return { kind: "payload", harness: "model", action: "copy the terminal C–O of E", source: host,
      payload: workflow.serializeSelectionClipboardPayload(payload) };
  },
  paste: async ({ angle, fixture }) => {
    const payload = copyWhole("paste", angle, fixture);
    const warnings: string[] = [];
    const next = workflow.pasteSelectionClipboardPayload(fixture, payload,
      { x: payload.bounds.centerX + PASTE_OFFSET.x, y: payload.bounds.centerY + PASTE_OFFSET.y }, warnings);
    return commitModelEdit("paste A at its bounds center + (90,60)", fixture, next, preserveChemistry("paste"), { status: warnings.join("; ") });
  },
  duplicate: async ({ fixture }) => {
    const warnings: string[] = [];
    const next = workflow.duplicateSelectedDocumentObjects(fixture, undefined, warnings);
    return commitModelEdit("duplicate A", fixture, next, preserveChemistry("duplicate"), { status: warnings.join("; ") });
  },
  cut: async ({ angle, fixture }) => {
    const payload = copyWhole("cut", angle, fixture);
    const next = workflow.deleteClipboardSelection(fixture, payload, ["A"]);
    return commitModelEdit(`Cut ${workflow.serializeSelectionClipboardPayload(payload)}`, fixture, next, CHEMISTRY_EDIT);
  },
  delete: async ({ fixture }) => commitModelEdit("delete the selected Na", fixture, workflow.deleteSelectedDocumentObjects(fixture), CHEMISTRY_EDIT),
  erase: async ({ fixture }) => commitModelEdit("eraser click on T/n", fixture,
    workflow.applyNativeMoleculeDeleteTarget(fixture, { objectId: "T", kind: "atom", atomId: "n", distanceToPointer: 0 }), CHEMISTRY_EDIT),
  sweep: async ({ angle, fixture }) => {
    const sweep: EraserSweep = { objectIds: [], moleculeParts: [
      { objectId: "T", kind: "parts", ...eraserSweepMoleculePart(moleculeOf(fixture, "T"), ["n"], []) }
    ] };
    sweeps.set(captureKey("sweep", angle), sweep);
    return commitModelEdit("eraser sweep over T/n", fixture, applyEraserSweep(fixture, sweep), CHEMISTRY_EDIT);
  },
  "delete-parts": async ({ fixture }) => commitModelEdit("delete the parts selection T/n", fixture,
    workflow.applyNativeMoleculePartDeleteTarget(fixture, { objectId: "T", kind: "parts", atomIds: ["n"], bondIds: [] }), CHEMISTRY_EDIT),
  "label-edit": async ({ angle, fixture }) => labelEdit("label-edit", angle, fixture, "N"),
  "label-clear": async ({ fixture }) => commitModelEdit("clear the label of A/o", fixture,
    workflow.applyNativeAtomLabelClearTarget(fixture, ATOM_O), CHEMISTRY_EDIT),
  bond: async ({ fixture }) => commitModelEdit("insert C–C at (300,120)", fixture,
    workflow.nativeSingleBondToolAtPoint(fixture, BOND_POINT).document, structureEditChemistry("draw this bond")),
  chain: async ({ fixture }) => commitModelEdit("drag a chain (200,300)→(288,300)", fixture,
    workflow.applyNativeChainTool(fixture, CHAIN_START, CHAIN_END), structureEditChemistry("draw this chain")),
  template: async ({ fixture }) => commitModelEdit("place cyclohexane at (300,300)", fixture,
    workflow.applyNativeTemplateToolAtPoint(fixture, TEMPLATE_POINT, "cyclohexane"), structureEditChemistry("place this template")),
  merge: async ({ fixture }) => commitModelEdit("bond S/p1 to the drawn Q/q0", fixture,
    workflow.applyFreeformSingleBondToolAtPoint(fixture, "S", "p1", drawnOf(moleculeOf(fixture, "Q"), "q0")),
    structureEditChemistry("draw this bond")),
  "editor-save": async ({ angle, fixture }) => editorSave("editor-save", angle, fixture),
  "mol-import": async ({ angle, fixture }) => {
    const { text, result } = molPaste(fixture, angle);
    return { kind: "payload", harness: "model", action: "paste MOL V2000", source: fixture, payload: text, output: result.document };
  },
  "cdxml-import": async ({ angle, fixture }) => {
    const { text, document } = cdxmlOpen(angle);
    return { kind: "payload", harness: "model", action: "read CDXML", source: fixture, payload: text, output: document };
  }
};

/** What one admission handed its boundary: the fixture the callback was given, and every document the boundary returned. */
interface AdmissionCapture {
  readonly fixture: ChemDraftDocument;
  readonly returned: readonly ChemDraftDocument[];
}
const admissionCaptures = new Map<string, AdmissionCapture>();

/**
 * Runs `admit` with the model's admission boundary observed: commit normalization
 * (workflow.normalizeCommittedDocument), which prepareDocumentCommit calls for a commit and
 * resetDocumentHistory for an opened file. Every call made while `admit` runs is counted, and the
 * documents those calls returned are kept, in order.
 */
function atAdmissionBoundary<T>(admit: () => T): { value: T; returned: ChemDraftDocument[] } {
  const boundary = vi.spyOn(workflow, "normalizeCommittedDocument");
  try {
    const value = admit();
    const returned = boundary.mock.results.flatMap(call => call.type === "return" ? [call.value] : []);
    if (returned.length !== boundary.mock.calls.length) throw new TypeError("An admission call did not return");
    return { value, returned };
  } finally {
    boundary.mockRestore();
  }
}

/** The state a model admission installed, read from the document it returned: its page and object ids. */
function installedState(document: ChemDraftDocument): string {
  return document.pages.map(page => `${page.id}: ${page.objects.map(object => object.id).join(", ")}`).join("; ");
}

/** The document the boundary returned last: the one the history installs. */
function lastReturned(returned: readonly ChemDraftDocument[], action: string): ChemDraftDocument {
  const installed = returned[returned.length - 1];
  if (!installed) throw new TypeError(`${action}: the admission boundary was never called`);
  return installed;
}

/**
 * The import admissions. The model harness has no session; each import is admitted the way its app
 * path admits it: the MOL paste through the commit funnel under preserveChemistry('paste')
 * (commitClipboardPaste, then prepareDocumentCommit), the CDXML reader's document as
 * resetDocumentHistory installs an opened file (createDocumentHistory of the normalized admission).
 * The call count and the installed state are read at that boundary (`atAdmissionBoundary`).
 */
const ADMISSION_CALLBACKS: { readonly [Id in "mol-import" | "cdxml-import"]: ElectronMarkCallback } = {
  "mol-import": async ({ angle, fixture }) => {
    const action = "admit the MOL paste";
    const { result } = molPaste(fixture, angle);
    // The reader's document as it was before the commit, so a normalization that moves a record in
    // place shows as a difference between drawingBefore and drawingAfter (as the CDXML row does).
    const before = structuredClone(result.document);
    const { value: commit, returned } = atAdmissionBoundary(() =>
      commitModelEdit("commit the MOL paste", fixture, result.document, preserveChemistry("paste")));
    admissionCaptures.set(captureKey("mol-import admission", angle), { fixture, returned });
    const normalized = lastReturned(returned, action);
    // A model normalization check: the model commit (commitModelEdit, prepareDocumentCommit's carry
    // then normalize) keeps the document the normalization boundary returned. This row calls the
    // commit directly; it does not observe MainWindow's paste placement or its installation of the tab.
    const accepted = commit.after;
    if (accepted !== normalized) throw new TypeError(`${action}: the model commit kept another document than the normalization boundary returned`);
    const refusals = editGuardRefusals(commit);
    const admission: ElectronMarkAdmissionResult = { kind: "admission", harness: "model", action, sessionCalls: returned.length,
      sessionState: refusals.length === 0 ? `committed ${installedState(accepted)}` : `refused: ${refusals.join("; ")}`,
      drawingBefore: before, drawingAfter: accepted };
    return admission;
  },
  "cdxml-import": async ({ angle, fixture }) => {
    const action = "admit the opened CDXML";
    const { document } = cdxmlOpen(angle);
    const before = structuredClone(document);
    const { value: history, returned } = atAdmissionBoundary(() =>
      createDocumentHistory(workflow.normalizeCommittedDocument(admitParsedDocument(document), { preserveElectronMarks: true })));
    admissionCaptures.set(captureKey("cdxml-import admission", angle), { fixture, returned });
    const installed = lastReturned(returned, action);
    if (history.present !== installed) throw new TypeError(`${action}: the history installed another document than the boundary returned`);
    const admission: ElectronMarkAdmissionResult = { kind: "admission", harness: "model", action, sessionCalls: returned.length,
      sessionState: `installed ${installedState(history.present)}`, drawingBefore: before, drawingAfter: history.present };
    return admission;
  }
};

/** Variants a row also runs through its own producer, each with its own callbacks for that one id. */
interface PayloadVariant {
  readonly name: string;
  readonly id: ElectronMarkPayloadProducerId;
  readonly angles: readonly ElectronMarkAngle[];
  readonly fixture: (angle: ElectronMarkAngle) => ChemDraftDocument;
  readonly callbacks: ElectronMarkPayloadCallbacks;
}

const VARIANTS: readonly PayloadVariant[] = [
  { name: "label-edit + marked N to C", id: "label-edit", angles: ELECTRON_MARK_ANGLES, fixture: plusNitrogenDrawing,
    callbacks: { "label-edit": async ({ angle, fixture }) => labelEdit("label-edit + marked N to C", angle, fixture, "C") } },
  { name: "editor-save marked B", id: "editor-save", angles: [0], fixture: radicalEthaneDrawing,
    callbacks: { "editor-save": async ({ angle, fixture }) => editorSave("editor-save marked B", angle, fixture) } },
  { name: "mol-import admission", id: "mol-import", angles: ELECTRON_MARK_ANGLES, fixture: PAYLOAD_FIXTURES["mol-import"],
    callbacks: { "mol-import": ADMISSION_CALLBACKS["mol-import"] } },
  { name: "cdxml-import admission", id: "cdxml-import", angles: ELECTRON_MARK_ANGLES, fixture: PAYLOAD_FIXTURES["cdxml-import"],
    callbacks: { "cdxml-import": ADMISSION_CALLBACKS["cdxml-import"] } }
];

// =============================================================================================
// Running the rows
// =============================================================================================

let rdkit: ElectronMarkRdkit;
const results = new Map<string, ElectronMarkProducerResult>();
const resultKey = (name: string, angle: ElectronMarkAngle) => `${name}|${angle}`;

beforeAll(async () => {
  installNodeRdkitModuleLoader();
  rdkit = await ensureRdkit();
  await ensureOclResources();
  for (const id of ELECTRON_MARK_PAYLOAD_IDS) {
    for (const angle of ELECTRON_MARK_ANGLES) {
      results.set(resultKey(id, angle), await runElectronMarkProducer(id, { angle, fixture: PAYLOAD_FIXTURES[id](angle), payload: PAYLOAD_CALLBACKS }));
    }
  }
  for (const variant of VARIANTS) {
    for (const angle of variant.angles) {
      results.set(resultKey(variant.name, angle), await runElectronMarkProducer(variant.id,
        { angle, fixture: variant.fixture(angle), payload: variant.callbacks }));
    }
  }
}, 180_000);

afterAll(() => {
  resetRdkitForTesting();
  resetIsoSpecForTesting();
});

function resultOf(name: string, angle: ElectronMarkAngle): ElectronMarkProducerResult {
  const result = results.get(resultKey(name, angle));
  if (!result) throw new TypeError(`${name} at ${angle}° did not run`);
  return result;
}

const editAt = (name: string, angle: ElectronMarkAngle) => editOf(resultOf(name, angle));

function payloadAt(name: string, angle: ElectronMarkAngle): ElectronMarkPayloadResult {
  const result = resultOf(name, angle);
  if (result.kind !== "payload") throw new TypeError(`${name} at ${angle}°: expected a payload, got ${result.kind}`);
  return result;
}

function admissionAt(name: string, angle: ElectronMarkAngle): ElectronMarkAdmissionResult {
  const result = resultOf(name, angle);
  if (result.kind !== "admission") throw new TypeError(`${name} at ${angle}°: expected an admission, got ${result.kind}`);
  return result;
}

function clipboardAt(name: string, angle: ElectronMarkAngle): ClipboardCapture {
  const capture = clipboardCaptures.get(captureKey(name, angle));
  if (!capture) throw new TypeError(`${name} at ${angle}° captured no payload`);
  return capture;
}

function outputOf(result: ElectronMarkPayloadResult): ChemDraftDocument {
  if (!result.output) throw new TypeError(`${result.action}: no output document`);
  return result.output;
}

/** A document whose one page holds exactly the payload's objects (how its literal records read on their own). */
function payloadDocument(payload: workflow.ChemDraftSelectionClipboardPayload): ChemDraftDocument {
  const document = createEmptyDocument({ pageId: PAGE, now: NOW });
  document.pages[0]!.objects = structuredClone(payload.objects);
  return document;
}

function objectIn(objects: readonly DocumentObject[], id: string): DocumentObject {
  const found = objects.find(object => object.id === id);
  if (!found) throw new TypeError(`Missing object ${id}`);
  return found;
}

function moleculeIn(objects: readonly DocumentObject[], id: string): MoleculeObject {
  const found = objectIn(objects, id);
  if (found.type !== "molecule") throw new TypeError(`${id} is not a molecule`);
  return found;
}

function markIn(objects: readonly DocumentObject[], id: string): ElectronMarkObject {
  const found = objectIn(objects, id);
  if (found.type !== "electron-mark") throw new TypeError(`${id} is not an electron mark`);
  return found;
}

/** Objects of `after` whose ids `before` does not hold, in page order. */
function insertedObjects(before: ChemDraftDocument, after: ChemDraftDocument): DocumentObject[] {
  const known = new Set(pageObjects(before).map(object => object.id));
  return pageObjects(after).filter(object => !known.has(object.id));
}

/** The one molecule `after` adds, failing unless there is exactly one. */
function insertedMolecule(before: ChemDraftDocument, after: ChemDraftDocument): MoleculeObject {
  const added = insertedObjects(before, after).filter((object): object is MoleculeObject => object.type === "molecule");
  const [molecule] = added;
  if (added.length !== 1 || !molecule) throw new TypeError(`expected one inserted molecule, got ${added.length}`);
  return molecule;
}

/** True when every atom of `molecule` is reached from its first atom over its bonds. */
function connected(molecule: MoleculeObject): boolean {
  const first = molecule.atoms[0];
  if (!first) return false;
  const seen = new Set([first.id]);
  const queue = [first.id];
  while (queue.length > 0) {
    const atomId = queue.shift()!;
    for (const bond of molecule.bonds) {
      const next = bond.fromAtomId === atomId ? bond.toAtomId : bond.toAtomId === atomId ? bond.fromAtomId : undefined;
      if (next !== undefined && !seen.has(next)) { seen.add(next); queue.push(next); }
    }
  }
  return seen.size === molecule.atoms.length;
}

const shifted = (point: Point, delta: Point): Point => ({ x: point.x + delta.x, y: point.y + delta.y });
/** The mean of `points`. */
function centroid(points: readonly Point[]): Point {
  return { x: points.reduce((sum, point) => sum + point.x, 0) / points.length, y: points.reduce((sum, point) => sum + point.y, 0) / points.length };
}
/** The largest distance between paired points: one number for a single strict assertion. */
function largestMiss(actual: readonly Point[], expected: readonly Point[]): number {
  if (actual.length !== expected.length) return Infinity;
  return Math.max(...actual.map((point, index) => Math.hypot(point.x - expected[index]!.x, point.y - expected[index]!.y)));
}

// ---------------------------------------------------------------------------------------------
// The checks this suite runs per row, recorded while its tests are collected.
// ---------------------------------------------------------------------------------------------

const registeredChecks = new Map<ElectronMarkPayloadProducerId, Set<ElectronMarkCheck>>();
function registers(id: ElectronMarkPayloadProducerId, ...checks: readonly ElectronMarkCheck[]) {
  const set = registeredChecks.get(id) ?? new Set<ElectronMarkCheck>();
  for (const check of checks) set.add(check);
  registeredChecks.set(id, set);
}

// ---------------------------------------------------------------------------------------------
// The round trip (copied from the model suite's persisted view)
// ---------------------------------------------------------------------------------------------

type RoundTrip = ReturnType<typeof saveReopenAndInsertText>;

type StoredDrawingView = ReturnType<typeof storedMarkView>;
interface PersistedView { drawing: StoredDrawingView; texts: ReturnType<typeof textRecords> }

/**
 * The literal records a save and reopen must keep, compared whole with key presence (no key dropped
 * on either side). The serialization differences the native save makes to these records, written out:
 * none. Two runs over every accepted edit of this suite found no key that save and reopen drop or add
 * and no value they change, `undefined`-valued keys included, so the expected view after a reopen is the
 * accepted view itself; a serialization difference added later fails the row until it is written here.
 */
function persistedView(document: ChemDraftDocument): PersistedView {
  return { drawing: storedMarkView(document), texts: textRecords(document) };
}

function roundTripTests(id: ElectronMarkPayloadProducerId, label: string, accepted: () => ChemDraftDocument) {
  registers(id, "save-reopen");
  let trip: RoundTrip | undefined;
  beforeAll(() => { trip = saveReopenAndInsertText(accepted()); });
  it(`${label} | save, reopen and a distant text commit at (60,60) keep the accepted marks and chemistry`, () => {
    if (!trip) throw new TypeError("The round trip did not run");
    const { opened, result, refusals, textInstalled } = trip;
    expect(refusals).toStrictEqual([]);
    expect(textInstalled).toBe(true);
    const view = persistedView(accepted());
    expect(persistedView(opened), "on reopen").toStrictEqual(view);
    expect(persistedView(result.after), "after the distant text commit")
      .toStrictEqual({ ...view, texts: [...view.texts, { ...DISTANT_TEXT }] });
    for (const molecule of moleculesOf(accepted())) {
      expect(regeneratedIdentity(rdkit, moleculeOf(result.after, molecule.id)), `identity of ${molecule.id}`)
        .toStrictEqual(regeneratedIdentity(rdkit, molecule));
    }
  });
}


// ---------------------------------------------------------------------------------------------
// Ledger entry lone-pair-link-moves-on-rotated-molecule, fixed by job rot-pin (2026-12-11): at 90° and
// 180° a commit used to move the stored atom link of the shared drawing's lone pair lp to A/c, and a
// whole copy's payload read lp as owned by A/c while its link still named A/o. The stored link wins: lp
// stays linked to and owned by A/o. The rows where the defect showed keep their two ledger tests, now of
// the fixed record; every other check of the row stays ordinary. The copies of lp a paste or Duplicate
// inserts keep their link.
// ---------------------------------------------------------------------------------------------

/** The committed rows whose commit used to move lp's link to A/c at 90° and 180°. */
const LONE_PAIR_COMMIT_ROWS = ["paste", "duplicate", "delete", "erase", "sweep", "delete-parts", "label-edit", "label-clear",
  "label-edit + marked N to C", "bond", "chain", "template", "merge", "editor-save", "mol-import admission"] as const;

/**
 * lp's owner and stored link where the defect used to show, keyed by "row | lone pair | angle°": its
 * stored link A/o, owned by A/o (the stored link wins).
 */
const LONE_PAIR_PINS: Readonly<Record<string, ElectronMarkOwnerRecord>> = {
  // Used to pin ownedBy(A/c) (lone-pair-link-moves-on-rotated-molecule).
  ...Object.fromEntries(LONE_PAIR_COMMIT_ROWS.flatMap(name => ([90, 180] as const)
    .map((angle): [string, ElectronMarkOwnerRecord] => [`${name} | lp | ${angle}°`, ownedBy(AO)]))),
  // Used to pin ownedBy(mol_copy_006/c), Duplicate's commit giving lp to the copy's C (lone-pair-link-moves-on-rotated-molecule).
  "duplicate | lp | 90°": ownedBy(AO),
  // Used to pin owner A/c with link A/o (lone-pair-link-moves-on-rotated-molecule).
  "copy-whole | lp | 90°": ownedBy(AO),
  "copy-whole | lp | 180°": ownedBy(AO)
};

const lonePairPinned = (name: string, slotLabel: string, angle: ElectronMarkAngle) => `${name} | ${slotLabel} | ${angle}°` in LONE_PAIR_PINS;

/** A lone pair a row judges: how its title names it, and which mark it is and which link it must keep in the row's result. */
interface LonePairSlot {
  readonly label: string;
  readonly resolve: (result: ElectronMarkEditResult) => { markId: string; link: string };
}

const LP_OF_A: LonePairSlot = { label: "lp", resolve: () => ({ markId: "lp", link: AO }) };

/** The copy of lp a paste or Duplicate inserts, which must link to the copy's own O. */
const COPY_OF_LP: LonePairSlot = { label: "copy of lp", resolve: result => {
  const copy = insertedMolecule(result.before, result.after);
  const pairs = insertedObjects(result.before, result.after)
    .filter((object): object is ElectronMarkObject => object.type === "electron-mark" && object.markKind === "lone-pair");
  const [pair] = pairs;
  if (pairs.length !== 1 || !pair) throw new TypeError(`${result.action}: expected one inserted lone pair, got ${pairs.length}`);
  return { markId: pair.id, link: ownerTriple(PAGE, copy.id, "o") };
} };

/**
 * One lone pair's owner record against the link it must keep. The observation is built in a hook; a
 * missing record fails the hook, so the expected failure never reads a missing one.
 */
function lonePairTests(name: string, angle: ElectronMarkAngle, slotLabel: string,
  observe: () => { record: ElectronMarkOwnerRecord | undefined; expected: string }) {
  const label = `${name} | ${slotLabel} | ${angle}°`;
  let seen: { record: ElectronMarkOwnerRecord; expected: string } | undefined;
  beforeAll(() => {
    const { record, expected } = observe();
    if (!record) throw new TypeError(`${label}: no owner record`);
    seen = { record, expected };
  });
  const observed = () => {
    if (!seen) throw new TypeError(`${label}: the lone-pair observation was not built`);
    return seen;
  };
  const pinned = LONE_PAIR_PINS[label];
  if (pinned) {
    // Used to pin ledger lone-pair-link-moves-on-rotated-molecule (lp moved to A/c); now the fixed record, stored link A/o.
    it(`${LONE_PAIR_DEFECT} (fixed) | ${label} | owner and link | keeps the lone pair on O`, () => {
      expect(observed().record).toStrictEqual(pinned);
    });
    // Used to be the expected failure of lone-pair-link-moves-on-rotated-molecule.
    it(`${LONE_PAIR_DEFECT} (fixed) | ${name} | ${slotLabel} | ${angle}° | stays linked to and owned by its atom`, () => {
      expect(observed().record).toStrictEqual(ownedBy(observed().expected));
    });
  } else {
    it(`${label} | keeps its stored link`, () => {
      expect(observed().record.link).toBe(observed().expected);
    });
    it(`${label} | stays owned by its linked atom`, () => {
      expect(observed().record.owner).toBe(observed().expected);
    });
  }
}

// ---------------------------------------------------------------------------------------------
// The shared tests of an accepted edit
// ---------------------------------------------------------------------------------------------

interface CommittedRow {
  /** The row whose producer ran. */
  readonly id: ElectronMarkPayloadProducerId;
  /** The row id, or the variant's name. */
  readonly name: string;
  readonly angle: ElectronMarkAngle;
  readonly policy: CommitChemistryPolicy;
  readonly expectation: (result: ElectronMarkEditResult) => ElectronMarkEditExpectation;
  /** The expected owners, when the row reads them apart from its chemistry expectation; else the expectation's. */
  readonly owners?: (result: ElectronMarkEditResult) => ReadonlyMap<string, ElectronMarkOwnerRecord>;
  /** The lone pairs the ledger tests judge at 90° and 180° (and the row's own tests at 0° and 37°). */
  readonly lonePairs: readonly LonePairSlot[];
  /**
   * Set where a ledger defect alone keeps the chemistry and owner checks from holding at this angle:
   * the row's "defect, pinned" test pins today's values instead, and these two tests come back when it is fixed.
   */
  readonly chemistryAndOwnersPinnedBy?: string;
}

function committedRowTests(row: CommittedRow) {
  const { id, name, angle } = row;
  const label = `${name} | ${angle}°`;
  const edit = () => editAt(name, angle);
  registers(id, "commit-guard", "object-ids", "live-links", "literal-sums", "base-charge", "graph", "identity", "owners");

  it(`${label} | commits under its caller's policy`, () => {
    expect(edit().policy).toStrictEqual(row.policy);
  });

  const pinnedSlots = row.lonePairs.filter(slot => lonePairPinned(name, slot.label, angle));
  if (!row.chemistryAndOwnersPinnedBy) {
    it(`${label} | commit guard, object ids, literal links and sums, base charges, graphs and identity`, () => {
      expectEditChemistry(edit(), rdkit, row.expectation(edit()));
    });

    it(`${label} | owners and stored links${pinnedSlots.length ? ` (${pinnedSlots.map(slot => slot.label).join(", ")} judged by the ledger tests)` : ""}`, () => {
      const result = edit();
      const elsewhere = pinnedSlots.map(slot => slot.resolve(result).markId);
      expectEditOwners(result, { owners: row.owners ? row.owners(result) : row.expectation(result).owners, ownersJudgedElsewhere: elsewhere });
    });
  }

  for (const slot of row.lonePairs) {
    lonePairTests(name, angle, slot.label, () => {
      const result = edit();
      const { markId, link } = slot.resolve(result);
      return { record: ownerTriples(result.after).get(markKey(PAGE, markId)), expected: link };
    });
  }

  roundTripTests(id, label, () => edit().after);
}

/** The owners before the edit, less `remove` and with `add`. */
function ownersAfter(result: ElectronMarkEditResult, add: Readonly<Record<string, ElectronMarkOwnerRecord>> = {},
  remove: readonly string[] = []): Map<string, ElectronMarkOwnerRecord> {
  const owners = new Map(ownerTriples(result.before));
  for (const markId of remove) owners.delete(markKey(PAGE, markId));
  for (const [markId, record] of Object.entries(add)) owners.set(markKey(PAGE, markId), record);
  return owners;
}

const idsOf = (document: ChemDraftDocument) => pageObjects(document).map(object => object.id);

/** Every mark of the drawing (m and lp on A/o, the free +, the dot on B), less lp where the ledger judges it. */
function bystanderMarks(document: ChemDraftDocument, name: string, angle: ElectronMarkAngle): ElectronMarkObject[] {
  return marksOf(document).filter(mark => !(mark.id === "lp" && lonePairPinned(name, "lp", angle)));
}

/** The stored literal record of `id` (storedMarkView: every key the object holds, kept as it is). */
function storedRecord(document: ChemDraftDocument, id: string) {
  const found = storedMarkView(document).flatMap(page => page.objects).filter(record => "id" in record && record.id === id);
  const [record] = found;
  if (found.length !== 1 || !record) throw new TypeError(`expected one stored record ${id}, got ${found.length}`);
  return record;
}

/** A payload's own records as one page reads them: committed owner and stored link per mark. */
function payloadOwners(payload: workflow.ChemDraftSelectionClipboardPayload) {
  return ownerTriples(payloadDocument(payload));
}

const without = (owners: ReadonlyMap<string, ElectronMarkOwnerRecord>, markIds: readonly string[]) =>
  new Map([...owners].filter(([key]) => !markIds.some(markId => key === markKey(PAGE, markId))));

/** A mark's own fields but the named ones. */
function fieldsBut(mark: ElectronMarkObject, skipped: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(Object.entries(mark).filter(([key]) => !skipped.includes(key)));
}

/** Every atom of a payload keeps its source atom's base charge (formal charge less its mark share); `count` atoms are carried. */
function expectBaseChargesOf(document: ChemDraftDocument, source: ChemDraftDocument, count: number) {
  const carried = intrinsicCharges(document), stored = intrinsicCharges(source);
  expect(carried.size).toBe(count);
  for (const [key, value] of carried) expect(value, key).toBe(stored.get(key));
}

// =============================================================================================
// Whole copy and fragment copy: payloads, the drawing unchanged
// =============================================================================================

// ---------------------------------------------------------------------------------------------
// Ledger entry fragment-copy-leaves-pair-behind-on-rotated-molecule (stage to be assigned): a fragment
// Copy of a turned molecule rebuilds the fragment's frame, which moves the drawn O, while the pair
// keeps its stored page position. The copied pair's offset from the drawn O is compared in page
// coordinates before and after Copy; 0° is the control.
// ---------------------------------------------------------------------------------------------

const FRAGMENT_PAIR_DEFECT = "fragment-copy-leaves-pair-behind-on-rotated-molecule";
/** Today's measured change (px) of the copied pair's offset from the drawn O, at the angles where the defect shows. */
const FRAGMENT_PAIR_PINS: Readonly<Partial<Record<ElectronMarkAngle, number>>> = { 37: 10.153749004962958, 90: 22.627416997969522, 180: 32 };

const offsetOf = (point: Point, origin: Point): Point => ({ x: point.x - origin.x, y: point.y - origin.y });

/**
 * The pair's page offset from the drawn E/eo in the source drawing and in the fragment payload, and
 * how far (px) the pair and the drawn O each moved on the page.
 */
function fragmentPairOffsets(capture: ClipboardCapture) {
  const copied = payloadDocument(capture.payload);
  const pairBefore = markCenter(markOf(capture.before, "pair")), pairCopied = markCenter(markOf(copied, "pair"));
  const oBefore = drawnAtom(capture.before, "E", "eo"), oCopied = drawnAtom(copied, "E", "eo");
  return {
    before: offsetOf(pairBefore, oBefore), copied: offsetOf(pairCopied, oCopied),
    pairMoved: pointDistance(pairCopied, pairBefore), oMoved: pointDistance(oCopied, oBefore)
  };
}

describe("copy-whole / copy-parts", () => {
  for (const angle of ELECTRON_MARK_ANGLES) {
    registers("copy-whole", "payload-source", "owners", "live-links", "literal-sums", "base-charge", "identity");
    const whole = () => clipboardAt("copy-whole", angle);

    it(`copy-whole | ${angle}° | ${STAGE_4_REGISTRATION["copy-whole"]} returns the real payload and leaves the drawing deeply unchanged`, () => {
      const result = payloadAt("copy-whole", angle);
      expect(result.payload).toBe(workflow.serializeSelectionClipboardPayload(whole().payload));
      expect(result.source).toStrictEqual(whole().before);
    });

    it(`copy-whole | ${angle}° | the payload holds A, m and lp under their original ids and leaves out the unselected free sign`, () => {
      const { payload } = whole();
      expect(payload.objects.map(object => object.id)).toStrictEqual(["A", "m", "lp"]);
      expect(payload.selectionIds).toStrictEqual(["A"]);
    });

    it(`copy-whole | ${angle}° | A and m are carried whole, every atom, bond and object reference as stored`, () => {
      const { before, payload } = whole();
      expect(moleculeIn(payload.objects, "A")).toStrictEqual(moleculeOf(before, "A"));
      expect(markIn(payload.objects, "m")).toStrictEqual(markOf(before, "m"));
    });

    it(`copy-whole | ${angle}° | lp is carried under its own id with every field but its anchor as stored, its anchor still on an atom`, () => {
      const { before, payload } = whole();
      const carried = markIn(payload.objects, "lp");
      expect(fieldsBut(carried, ["anchor"])).toStrictEqual(fieldsBut(markOf(before, "lp"), ["anchor"]));
      expect(carried.anchor.kind).toBe("atom");
    });

    lonePairTests("copy-whole", angle, "lp", () => ({ record: payloadOwners(whole().payload).get(markKey(PAGE, "lp")), expected: AO }));

    const judged = lonePairPinned("copy-whole", "lp", angle) ? ["lp"] : [];
    it(`copy-whole | ${angle}° | the payload's owners${judged.length ? " (lp judged by the ledger tests)" : ""}`, () => {
      const expected = new Map([[markKey(PAGE, "m"), ownedBy(AO)], [markKey(PAGE, "lp"), ownedBy(AO)]]);
      expect(without(payloadOwners(whole().payload), judged)).toStrictEqual(without(expected, judged));
    });

    it(`copy-whole | ${angle}° | the payload's literal links and sums, base charges and identity (C[O-])`, () => {
      const { before, payload } = whole();
      const document = payloadDocument(payload);
      expect(literalLinkFailures(document)).toStrictEqual([]);
      expectBaseChargesOf(document, before, moleculeOf(before, "A").atoms.length);
      expect(regeneratedIdentity(rdkit, moleculeIn(payload.objects, "A"))).toStrictEqual(smilesIdentity(rdkit, "C[O-]"));
    });

    registers("copy-parts", "payload-source", "owners", "live-links", "literal-sums", "base-charge", "identity");
    const parts = () => clipboardAt("copy-parts", angle);

    it(`copy-parts | ${angle}° | ${STAGE_4_REGISTRATION["copy-parts"]} with the host's object selection cleared returns the real fragment payload and leaves the drawing deeply unchanged`, () => {
      const result = payloadAt("copy-parts", angle);
      expect(result.source.selection.objectIds).toStrictEqual([]);
      expect(result.payload).toBe(workflow.serializeSelectionClipboardPayload(parts().payload));
      expect(result.source).toStrictEqual(parts().before);
    });

    it(`copy-parts | ${angle}° | the payload holds only the fragment molecule E and its pair, under their original ids`, () => {
      const { payload } = parts();
      expect(payload.objects.map(object => object.id)).toStrictEqual(["E", "pair"]);
      expect(payload.selectionIds).toStrictEqual(["E"]);
    });

    it(`copy-parts | ${angle}° | E carries only the selected terminal C and O and their internal bond, as stored`, () => {
      const { before, payload } = parts();
      const source = moleculeOf(before, "E"), fragment = moleculeIn(payload.objects, "E");
      expect(fragment.atoms).toStrictEqual(source.atoms.filter(atom => FRAGMENT.atomIds.some(atomId => atomId === atom.id)));
      expect(fragment.bonds).toStrictEqual(source.bonds.filter(bond => bond.id === "e1o"));
      expect(fragment.rotation).toBe(source.rotation);
    });

    it(`copy-parts | ${angle}° | the pair is carried whole, its link to E/eo as stored`, () => {
      const { before, payload } = parts();
      expect(markIn(payload.objects, "pair")).toStrictEqual(markOf(before, "pair"));
    });

    it(`copy-parts | ${angle}° | the serialized payload decodes to E and its pair, the pair still linked to E/eo`, () => {
      const payload = payloadAt("copy-parts", angle).payload;
      if (typeof payload !== "string" || payload === "") {
        throw new TypeError(`copy-parts at ${angle}°: the serialized payload was not a nonempty string`);
      }
      const decoded = workflow.parseSelectionClipboardPayload(payload);
      if (!decoded) throw new TypeError(`copy-parts at ${angle}°: the serialized payload did not decode`);
      expect(decoded.objects.map(object => object.id)).toStrictEqual(["E", "pair"]);
      expect(markAtomLink(markIn(decoded.objects, "pair"))).toStrictEqual({ objectId: "E", atomId: "eo" });
    });

    let pairOffsets: ReturnType<typeof fragmentPairOffsets> | undefined;
    beforeAll(() => { pairOffsets = fragmentPairOffsets(clipboardAt("copy-parts", angle)); });
    const offsets = () => {
      if (!pairOffsets) throw new TypeError(`copy-parts at ${angle}°: the pair offset observation was not built`);
      return pairOffsets;
    };
    if (!FRAGMENT_PAIR_PINS[angle]) {
      it(`copy-parts | ${angle}° | the copied pair keeps its page offset from the drawn O`, () => {
        expect(pointDistance(offsets().copied, offsets().before)).toBeLessThanOrEqual(EXACT);
      });
    } else {
      it.fails(`${FRAGMENT_PAIR_DEFECT} | copy-parts | ${angle}° | (${STAGE_TO_BE_ASSIGNED}) | the copied pair keeps its page offset from the drawn O`, () => {
        expect(pointDistance(offsets().copied, offsets().before)).toBeLessThanOrEqual(EXACT);
      });
      // Ledger fragment-copy-leaves-pair-behind-on-rotated-molecule: today's measured drift at this angle. This pin is removed when the defect is fixed.
      it(`${FRAGMENT_PAIR_DEFECT} | copy-parts | ${angle}° | (${STAGE_TO_BE_ASSIGNED}) | the drawn O moves ${FRAGMENT_PAIR_PINS[angle]} px and the pair stays behind | defect, pinned`, () => {
        expect(pointDistance(offsets().copied, offsets().before), "the pair's offset from O").toBeCloseTo(FRAGMENT_PAIR_PINS[angle]!, 6);
        expect(offsets().oMoved, "the drawn O").toBeCloseTo(FRAGMENT_PAIR_PINS[angle]!, 6);
        expect(offsets().pairMoved, "the pair").toBeLessThanOrEqual(EXACT);
      });
    }

    it(`copy-parts | ${angle}° | the payload's owners, literal links and sums, base charges and identity (CO)`, () => {
      const { before, payload } = parts();
      const document = payloadDocument(payload);
      expect(payloadOwners(payload)).toStrictEqual(new Map([[markKey(PAGE, "pair"), ownedBy(ownerTriple(PAGE, "E", "eo"))]]));
      expect(literalLinkFailures(document)).toStrictEqual([]);
      expectBaseChargesOf(document, before, FRAGMENT.atomIds.length);
      expect(regeneratedIdentity(rdkit, moleculeIn(payload.objects, "E"))).toStrictEqual(smilesIdentity(rdkit, "CO"));
    });
  }
});

// =============================================================================================
// Paste and Duplicate: fresh drawing ids, remapped links, local atom ids
// =============================================================================================

/** The copy a paste or Duplicate inserted: the molecule and its two marks, by kind. */
function insertedCopy(result: ElectronMarkEditResult) {
  const inserted = insertedObjects(result.before, result.after);
  const molecule = insertedMolecule(result.before, result.after);
  const marks = inserted.filter((object): object is ElectronMarkObject => object.type === "electron-mark");
  const charge = marks.find(mark => mark.markKind === "charge"), pair = marks.find(mark => mark.markKind === "lone-pair");
  if (marks.length !== 2 || !charge || !pair) throw new TypeError(`${result.action}: expected a copied charge and lone pair`);
  return { inserted, molecule, charge, pair };
}

function copyExpectation(result: ElectronMarkEditResult): ElectronMarkEditExpectation {
  const { inserted, molecule, charge, pair } = insertedCopy(result);
  const copyO = ownerTriple(PAGE, molecule.id, "o");
  return {
    objectIds: [...idsOf(result.before), ...inserted.map(object => object.id)],
    smiles: { A: "C[O-]", B: "CC", [molecule.id]: "C[O-]" }, unchangedGraphs: ["A", "B"],
    owners: ownersAfter(result, { [charge.id]: ownedBy(copyO), [pair.id]: ownedBy(copyO) })
  };
}

function copyPlacementTests(name: "paste" | "duplicate", angle: ElectronMarkAngle, entry: string, offset: Point) {
  const label = `${name} | ${angle}°`;
  it(`${label} | ${entry} inserts the molecule and both marks under three unique fresh drawing ids, none of them an original id`, () => {
    const result = editAt(name, angle);
    const before = idsOf(result.before), after = idsOf(result.after);
    // The copy is read by its place on the page (after the originals, which keep theirs), not by its ids.
    expect(after.slice(0, before.length)).toStrictEqual(before);
    const added = pageObjects(result.after).slice(before.length);
    expect(added.map(object => object.type)).toStrictEqual(["molecule", "electron-mark", "electron-mark"]);
    const addedIds = added.map(object => object.id);
    expect(new Set(addedIds).size).toBe(3);
    expect(addedIds.filter(id => before.includes(id))).toStrictEqual([]);
  });

  it(`${label} | the copy keeps A's local atom and bond ids, and the copied + links to the copy's O`, () => {
    const result = editAt(name, angle);
    const { molecule, charge } = insertedCopy(result);
    const A = moleculeOf(result.before, "A");
    expect(molecule.atoms.map(atom => atom.id)).toStrictEqual(A.atoms.map(atom => atom.id));
    expect(molecule.bonds.map(bond => [bond.id, bond.fromAtomId, bond.toAtomId])).toStrictEqual(A.bonds.map(bond => [bond.id, bond.fromAtomId, bond.toAtomId]));
    expect(markAtomLink(charge)).toStrictEqual({ objectId: molecule.id, atomId: "o" });
    const placementAndIdentity = ["id", "anchor", "x", "y"];
    expect(fieldsBut(charge, placementAndIdentity)).toStrictEqual(fieldsBut(markOf(result.before, "m"), placementAndIdentity));
  });

  it(`${label} | the copy lands at the source + (${offset.x},${offset.y}) and no chemistry warning is raised`, () => {
    const result = editAt(name, angle);
    const { molecule, charge, pair } = insertedCopy(result);
    expect(largestMiss(drawnAtoms(result.after, molecule.id), drawnAtoms(result.before, "A").map(point => shifted(point, offset))))
      .toBeLessThanOrEqual(EXACT);
    expect(largestMiss([markCenter(charge), markCenter(pair)],
      [shifted(markCenter(markOf(result.before, "m")), offset), shifted(markCenter(markOf(result.before, "lp")), offset)])).toBeLessThanOrEqual(EXACT);
    expect(result.status).toBe("");
  });
}

describe("paste / duplicate", () => {
  for (const angle of ELECTRON_MARK_ANGLES) {
    copyPlacementTests("paste", angle, STAGE_4_REGISTRATION.paste, PASTE_OFFSET);
    committedRowTests({ id: "paste", name: "paste", angle, policy: preserveChemistry("paste"), expectation: copyExpectation,
      lonePairs: [LP_OF_A, COPY_OF_LP] });

    copyPlacementTests("duplicate", angle, STAGE_4_REGISTRATION.duplicate, DUPLICATE_OFFSET);
    committedRowTests({ id: "duplicate", name: "duplicate", angle, policy: preserveChemistry("duplicate"), expectation: copyExpectation,
      lonePairs: [LP_OF_A, COPY_OF_LP] });
  }
});

// =============================================================================================
// Cut: the copy payload, then the source and its carried marks removed
// =============================================================================================

describe("cut", () => {
  for (const angle of ELECTRON_MARK_ANGLES) {
    registers("cut", "payload-source");
    it(`cut | ${angle}° | ${STAGE_4_REGISTRATION.cut} removes A with its carried m and lp; B and the free + stay`, () => {
      const result = editAt("cut", angle);
      expect(idsOf(result.next)).toStrictEqual(["B", "free"]);
      expect(markOf(result.after, "free")).toStrictEqual(markOf(result.before, "free"));
    });

    it(`cut | ${angle}° | the action witness carries the payload, identical to the whole-copy payload, no id reminted`, () => {
      const result = editAt("cut", angle);
      const cut = clipboardAt("cut", angle).payload;
      expect(result.action).toBe(`Cut ${workflow.serializeSelectionClipboardPayload(cut)}`);
      expect(cut).toStrictEqual(clipboardAt("copy-whole", angle).payload);
      expect(cut.objects.map(object => object.id)).toStrictEqual(["A", "m", "lp"]);
    });

    committedRowTests({ id: "cut", name: "cut", angle, policy: CHEMISTRY_EDIT, lonePairs: [],
      expectation: () => ({ objectIds: ["B", "free"], smiles: { B: "CC" }, owners: new Map([[markKey(PAGE, "free"), UNOWNED]]) }) });
  }
});

// =============================================================================================
// Delete, eraser click, eraser sweep and part delete
// =============================================================================================

const B_B0 = ownerTriple(PAGE, "B", "b0");
/** Ethane B with its explicit dot on b0, as regenerated chemistry reads it. */
const DOTTED_B = "[CH2]C";
/** The sweep the eraser makes of T when its rectangle holds only N: N and the three bare carbons it leaves unbonded. */
const N_SWEEP: EraserSweep = { objectIds: [], moleculeParts: [{ objectId: "T", kind: "parts", atomIds: ["n", "t1", "t2", "t3"], bondIds: [] }] };
/** The same sweep as the rectangle path reports it: the rectangle around N also crosses N's three bonds. */
const N_RECTANGLE_SWEEP: EraserSweep = { objectIds: [], moleculeParts: [
  { objectId: "T", kind: "parts", atomIds: ["n", "t1", "t2", "t3"], bondIds: ["tn1", "tn2", "tn3"] }
] };
/** Half the side of the eraser rectangle drawn around T's N (page px). */
const SWEEP_HALF_SIDE = 4;

// Ledger entry sweep-rectangle-uses-unrotated-atom-coordinates (stage to be assigned):
// eraserSweepInSelectionRect compares the page points of the rectangle with the stored atom
// coordinates of a turned molecule (regionSelection.ts). At 90° the rectangle around the drawn N
// hits nothing; at 180° it hits t1 and tn1. The sweep row's deletion keeps the injected N hit; the
// rectangle-derived hit is its own row, written in the stage-1 form where the defect shows.
const SWEEP_DEFECT = "sweep-rectangle-uses-unrotated-atom-coordinates";
/** Today's rectangle sweep at the angles where the sweep defect shows. */
const SWEEP_DEFECT_PINS: Partial<Record<ElectronMarkAngle, EraserSweep>> = {
  90: { objectIds: [], moleculeParts: [] },
  180: { objectIds: [], moleculeParts: [{ objectId: "T", kind: "parts", atomIds: ["t1"], bondIds: ["tn1"] }] }
};

/** The rectangle-derived sweep of T's drawn N; the observation is built in a hook. */
function sweepRectangleTests(angle: ElectronMarkAngle) {
  const label = `sweep | ${angle}° | eraserSweepInSelectionRect over a ${2 * SWEEP_HALF_SIDE} px rectangle around T's drawn N`;
  let sweep: EraserSweep | undefined;
  beforeAll(() => {
    const fixture = editAt("sweep", angle).before;
    const n = drawnOf(moleculeOf(fixture, "T"), "n");
    sweep = eraserSweepInSelectionRect(pageObjects(fixture), { x: n.x - SWEEP_HALF_SIDE, y: n.y - SWEEP_HALF_SIDE },
      { x: n.x + SWEEP_HALF_SIDE, y: n.y + SWEEP_HALF_SIDE });
  });
  const observed = () => {
    if (!sweep) throw new TypeError(`${label}: the rectangle sweep was not built`);
    return sweep;
  };
  const pinned = SWEEP_DEFECT_PINS[angle];
  if (!pinned) {
    it(`${label} reports N and the three bare carbons it orphans`, () => {
      expect(observed()).toStrictEqual(N_RECTANGLE_SWEEP);
    });
  } else {
    it.fails(`${SWEEP_DEFECT} | sweep | ${angle}° | (${STAGE_TO_BE_ASSIGNED}) | the rectangle around T's drawn N reports N and the three bare carbons it orphans`, () => {
      expect(observed()).toStrictEqual(N_RECTANGLE_SWEEP);
    });
    // Ledger sweep-rectangle-uses-unrotated-atom-coordinates: today's rectangle sweep at this angle. This pin is removed when the defect is fixed.
    it(`${SWEEP_DEFECT} | sweep | ${angle}° | (${STAGE_TO_BE_ASSIGNED}) | ${angle === 90 ? "the rectangle hits nothing" : "the rectangle hits t1 and tn1"} | defect, pinned`, () => {
      expect(observed()).toStrictEqual(pinned);
    });
  }
}

/** The explicit dot on B keeps its id, its literal record, B/b0 as owner and link, and B its chemistry. */
function dotOnBTest(id: "delete" | "erase" | "sweep" | "delete-parts", angle: ElectronMarkAngle) {
  it(`${id} | ${angle}° | the explicit dot on B/b0 keeps its id, literal record and owner, and B its graph and chemistry (${DOTTED_B})`, () => {
    const result = editAt(id, angle);
    const dot = dotOnB(result.before);
    expect(dot.atomAssociation).toBe("explicit");
    expect(dotOnB(result.after).id).toBe(dot.id);
    expect(storedRecord(result.after, dot.id)).toStrictEqual(storedRecord(result.before, dot.id));
    expect(ownerTriples(result.before).get(markKey(PAGE, dot.id))).toStrictEqual(ownedBy(B_B0));
    expect(ownerTriples(result.after).get(markKey(PAGE, dot.id))).toStrictEqual(ownedBy(B_B0));
    const B = moleculeOf(result.after, "B");
    expect(moleculeGraph(B)).toStrictEqual(moleculeGraph(moleculeOf(result.before, "B")));
    expect(regeneratedIdentity(rdkit, B)).toStrictEqual(regeneratedIdentity(rdkit, moleculeOf(result.before, "B")));
    expect(regeneratedIdentity(rdkit, B)).toStrictEqual(smilesIdentity(rdkit, DOTTED_B));
  });
}

describe("delete / erase / sweep / delete-parts", () => {
  for (const angle of ELECTRON_MARK_ANGLES) {
    it(`delete | ${angle}° | the selected unmarked Na is gone and the bystanders' marks are intact`, () => {
      const result = editAt("delete", angle);
      expect(moleculesOf(result.after).flatMap(molecule => molecule.atoms.filter(atom => atom.element === "Na"))).toStrictEqual([]);
      expect(idsOf(result.after)).not.toContain("Na");
      expect(bystanderMarks(result.after, "delete", angle)).toStrictEqual(bystanderMarks(result.before, "delete", angle));
    });
    dotOnBTest("delete", angle);
    committedRowTests({ id: "delete", name: "delete", angle, policy: CHEMISTRY_EDIT, lonePairs: [LP_OF_A],
      expectation: result => ({ objectIds: idsOf(result.before).filter(id => id !== "Na"), smiles: { A: "C[O-]", B: DOTTED_B } }) });

    for (const id of ["erase", "delete-parts"] as const) {
      it(`${id} | ${angle}° | only T's N is gone: its three methyls stay, unbonded, and the bystanders' marks are intact`, () => {
        const result = editAt(id, angle);
        const T = moleculeOf(result.after, "T");
        expect(T.atoms.map(atom => [atom.id, atom.element])).toStrictEqual([["t1", "C"], ["t2", "C"], ["t3", "C"]]);
        expect(T.bonds).toStrictEqual([]);
        expect(bystanderMarks(result.after, id, angle)).toStrictEqual(bystanderMarks(result.before, id, angle));
      });
      dotOnBTest(id, angle);
      committedRowTests({ id, name: id, angle, policy: CHEMISTRY_EDIT, lonePairs: [LP_OF_A],
        expectation: () => ({ smiles: { A: "C[O-]", B: DOTTED_B, T: "C.C.C" }, unchangedGraphs: ["A", "B"] }) });
    }

    it(`sweep | ${angle}° | the eraser sweep over N removes N and the three bare carbons it orphans (n, t1, t2, t3), so T is gone; every other object and mark stays`, () => {
      const result = editAt("sweep", angle);
      expect(sweeps.get(captureKey("sweep", angle))).toStrictEqual(N_SWEEP);
      expect(moleculeOf(result.before, "T").atoms.map(atom => atom.id)).toStrictEqual(["n", "t1", "t2", "t3"]);
      expect(idsOf(result.after)).toStrictEqual(idsOf(result.before).filter(id => id !== "T"));
      expect(bystanderMarks(result.after, "sweep", angle)).toStrictEqual(bystanderMarks(result.before, "sweep", angle));
    });
    sweepRectangleTests(angle);
    dotOnBTest("sweep", angle);
    committedRowTests({ id: "sweep", name: "sweep", angle, policy: CHEMISTRY_EDIT, lonePairs: [LP_OF_A],
      expectation: result => ({ objectIds: idsOf(result.before).filter(id => id !== "T"), smiles: { A: "C[O-]", B: DOTTED_B } }) });
  }
});

// =============================================================================================
// Label edit and label clear
// =============================================================================================

describe("label-edit / label-clear", () => {
  for (const angle of ELECTRON_MARK_ANGLES) {
    it(`label-edit | ${angle}° | commitNativeAtomLabelTarget makes A/o an N under its own local id; its witness names that atom with no refusal`, () => {
      const result = editAt("label-edit", angle);
      expect(moleculeOf(result.after, "A").atoms.map(atom => [atom.id, atom.element])).toStrictEqual([["c", "C"], ["o", "N"]]);
      expect(labelWitnesses.get(captureKey("label-edit", angle))).toStrictEqual({ target: ATOM_O, message: undefined, refusal: undefined });
    });
    committedRowTests({ id: "label-edit", name: "label-edit", angle, policy: CHEMISTRY_EDIT, lonePairs: [LP_OF_A],
      expectation: () => ({ smiles: { A: "CN", B: "CC" }, unchangedGraphs: ["B"] }) });

    it(`label-clear | ${angle}° | applyNativeAtomLabelClearTarget makes the bonded N a C under its own local id`, () => {
      const result = editAt("label-clear", angle);
      expect(moleculeOf(result.before, "A").atoms.map(atom => [atom.id, atom.element])).toStrictEqual([["c", "C"], ["o", "N"]]);
      expect(moleculeOf(result.after, "A").atoms.map(atom => [atom.id, atom.element])).toStrictEqual([["c", "C"], ["o", "C"]]);
    });
    committedRowTests({ id: "label-clear", name: "label-clear", angle, policy: CHEMISTRY_EDIT, lonePairs: [LP_OF_A],
      expectation: () => ({ smiles: { A: "CC", B: "CC" }, unchangedGraphs: ["B"] }) });

    const plus = "label-edit + marked N to C";
    it(`${plus} | ${angle}° | the charge tool placed one + on A/o (N) and normalization stored its share`, () => {
      const result = editAt(plus, angle);
      const A = moleculeOf(result.before, "A");
      const charges = marksOf(result.before).filter(mark => mark.markKind === "charge" && mark.id !== "free");
      expect(charges.map(mark => [mark.charge, markAtomLink(mark)])).toStrictEqual([[1, { objectId: "A", atomId: "o" }]]);
      expect(A.atoms.map(atom => [atom.id, atom.element, atom.formalCharge, atom.markCharge ?? 0])).toStrictEqual([["c", "C", 0, 0], ["o", "N", 1, 1]]);
    });
    it(`${plus} | ${angle}° | the relabel makes A/o a C that keeps its + share, under its own local id, with no refusal`, () => {
      const result = editAt(plus, angle);
      expect(moleculeOf(result.after, "A").atoms.map(atom => [atom.id, atom.element])).toStrictEqual([["c", "C"], ["o", "C"]]);
      expect(labelWitnesses.get(captureKey(plus, angle))).toStrictEqual({ target: ATOM_O, message: undefined, refusal: undefined });
    });
    committedRowTests({ id: "label-edit", name: plus, angle, policy: CHEMISTRY_EDIT, lonePairs: [LP_OF_A],
      expectation: () => ({ smiles: { A: "C[CH2+]", B: "CC" }, unchangedGraphs: ["B"], atomChanges: { A: {} } }) });
  }
});

// ---------------------------------------------------------------------------------------------
// The merge, and ledger entry merge-onto-rotated-molecule-hits-wrong-atom (stage to be assigned):
// findForeignNativeMoleculeBondTarget passes the page point of the drop to findNativeMoleculeAtomHit,
// which compares it with the stored atom coordinates of a turned molecule (documentWorkflow.ts). At
// 90° the drawn q0 is outside the hit radius of every stored atom of Q, so Q survives and the bond
// grows a new carbon; at 180° the drawn q0 is where q1 is stored, so p1 joins q1. Where that defect
// alone keeps a check from holding, a "defect, pinned" test pins today's outcome and an expected
// failure holds the endpoint the merge must reach; every other merge check stays ordinary.
// ---------------------------------------------------------------------------------------------

const MERGE_DEFECT = "merge-onto-rotated-molecule-hits-wrong-atom";
/** The angles where the merge defect shows today. */
const MERGE_DEFECT_ANGLES: readonly ElectronMarkAngle[] = [90, 180];
const mergeDefectAt = (angle: ElectronMarkAngle) => MERGE_DEFECT_ANGLES.includes(angle);

/**
 * Where Q's atoms went in S, read from the bond topology, never from coordinates: the merge re-mints
 * Q's one bond (q0 → q1) between the two atoms it re-mints, keeping its direction, so the one new bond
 * of S whose two ends are both new atoms names q0's successor at its start and q1's at its end.
 * Undefined when S gained no such bond (Q was not absorbed).
 */
function absorbedSuccessors(result: ElectronMarkEditResult): { q0: string; q1: string } | undefined {
  const [qq] = moleculeOf(result.before, "Q").bonds;
  if (!qq || qq.fromAtomId !== "q0" || qq.toAtomId !== "q1") throw new TypeError("Q's bond does not run q0 → q1");
  const hostBefore = moleculeOf(result.before, "S");
  const oldAtoms = new Set(hostBefore.atoms.map(atom => atom.id)), oldBonds = new Set(hostBefore.bonds.map(bond => bond.id));
  const reminted = moleculeOf(result.after, "S").bonds.filter(bond =>
    !oldBonds.has(bond.id) && !oldAtoms.has(bond.fromAtomId) && !oldAtoms.has(bond.toAtomId));
  const [bond] = reminted;
  if (reminted.length > 1) throw new TypeError(`${result.action}: S gained ${reminted.length} bonds between new atoms`);
  return bond ? { q0: bond.fromAtomId, q1: bond.toAtomId } : undefined;
}

/** `absorbedSuccessors`, failing when Q was not absorbed. */
function requiredSuccessors(result: ElectronMarkEditResult): { q0: string; q1: string } {
  const successors = absorbedSuccessors(result);
  if (!successors) throw new TypeError(`${result.action}: Q's atoms have no successors in S`);
  return successors;
}

/** The endpoint of the merge's new bond and the atom q0 became, each as a (page, molecule, atom) triple. */
interface MergeObservation {
  /** The far end of the one new bond of S at p1. */
  readonly endpoint: string;
  /** q0's successor in S, or Q/q0 itself while Q still stands. */
  readonly q0Successor: string;
}

function mergeObservation(result: ElectronMarkEditResult): MergeObservation {
  const hostBefore = moleculeOf(result.before, "S");
  const oldBonds = new Set(hostBefore.bonds.map(bond => bond.id));
  const joining = moleculeOf(result.after, "S").bonds.filter(bond => !oldBonds.has(bond.id) && [bond.fromAtomId, bond.toAtomId].includes("p1"));
  const [bond] = joining;
  if (joining.length !== 1 || !bond) throw new TypeError(`${result.action}: S gained ${joining.length} bonds at p1`);
  const successors = absorbedSuccessors(result);
  const standing = idsOf(result.after).includes("Q") && moleculeOf(result.after, "Q").atoms.some(atom => atom.id === "q0");
  if (!successors && !standing) throw new TypeError(`${result.action}: q0 neither stands in Q nor has a successor in S`);
  return {
    endpoint: ownerTriple(PAGE, "S", bond.fromAtomId === "p1" ? bond.toAtomId : bond.fromAtomId),
    q0Successor: successors ? ownerTriple(PAGE, "S", successors.q0) : ownerTriple(PAGE, "Q", "q0")
  };
}

/** The merge's chemistry expectation, built without the atom mapping: Q is gone and S reads CCCC. */
function mergeExpectation(result: ElectronMarkEditResult): ElectronMarkEditExpectation {
  return { objectIds: idsOf(result.before).filter(id => id !== "Q"), smiles: { A: "C[O-]", B: "CC", S: "CCCC" }, unchangedGraphs: ["A", "B"] };
}

/** The merge's owners: the pair follows q1 to its successor in S; every other owner stays. */
function mergeOwners(result: ElectronMarkEditResult): Map<string, ElectronMarkOwnerRecord> {
  return ownersAfter(result, { pair: ownedBy(ownerTriple(PAGE, "S", requiredSuccessors(result).q1)) });
}

// Ledger entry merge-into-rotated-molecule-moves-atoms (stage to be assigned): merging into a turned
// molecule moves S's atoms on the page. mergeNativeMoleculeObjects copies Q's raw coordinates into S
// and refreshNativeSingleBondGraph recomputes S's frame (documentWorkflow.ts), so at 37° and 180°
// S's p0 and p1 and Q's absorbed q0 and q1 are drawn away from where they were. At 0° the check
// stays ordinary; at 90° the merge does not absorb Q (merge-onto-rotated-molecule-hits-wrong-atom).
const MERGE_MOVES_DEFECT = "merge-into-rotated-molecule-moves-atoms";

/** The largest page distance S's own atoms and Q's absorbed atoms moved in the merge. */
interface MergeMoves {
  /** S's p0 and p1. */
  readonly host: number;
  /** Q's q0 and q1, against their successors in S. */
  readonly absorbed: number;
}

/** Today's measured movement at the angles where the defect shows (two runs agreed). */
const MERGE_MOVES_PINS: Partial<Record<ElectronMarkAngle, MergeMoves>> = {
  37: { host: 13.961404881824096, absorbed: 13.961404881824096 },
  180: { host: 44, absorbed: 44 }
};

function mergeMoves(result: ElectronMarkEditResult): MergeMoves {
  const { q0, q1 } = requiredSuccessors(result);
  const S = moleculeOf(result.after, "S"), hostBefore = moleculeOf(result.before, "S"), Q = moleculeOf(result.before, "Q");
  return {
    host: largestMiss([drawnOf(S, "p0"), drawnOf(S, "p1")], [drawnOf(hostBefore, "p0"), drawnOf(hostBefore, "p1")]),
    absorbed: largestMiss([drawnOf(S, q0), drawnOf(S, q1)], [drawnOf(Q, "q0"), drawnOf(Q, "q1")])
  };
}

function mergeTests(angle: ElectronMarkAngle) {
  const label = `merge | ${angle}° | applyFreeformSingleBondToolAtPoint`;
  const pinned = mergeDefectAt(angle);
  const edit = () => editAt("merge", angle);
  let observation: MergeObservation | undefined;
  beforeAll(() => { observation = mergeObservation(edit()); });
  const observed = () => {
    if (!observation) throw new TypeError(`${label}: the merge observation was not built`);
    return observation;
  };

  if (angle !== 90) {
    it(`${label} | the freeform bond from S/p1 dropped on Q's drawn q0 absorbs Q: S holds 4 atoms and 3 bonds, Q is gone`, () => {
      const result = edit();
      expect(idsOf(result.after)).not.toContain("Q");
      const S = moleculeOf(result.after, "S");
      expect([S.atoms.length, S.bonds.length]).toStrictEqual([4, 3]);
    });
    it(`${label} | the pair on the absorbed far carbon q1 remaps to q1's new id in S`, () => {
      const result = edit();
      expect(markAtomLink(markOf(result.after, "pair"))).toStrictEqual({ objectId: "S", atomId: requiredSuccessors(result).q1 });
    });
    const movedPin = MERGE_MOVES_PINS[angle];
    if (!movedPin) {
      it(`${label} | S's own atoms and Q's absorbed q0 and q1 stay drawn where they were`, () => {
        const result = edit();
        const { q0, q1 } = requiredSuccessors(result);
        const S = moleculeOf(result.after, "S"), hostBefore = moleculeOf(result.before, "S"), Q = moleculeOf(result.before, "Q");
        expect(largestMiss([drawnOf(S, "p0"), drawnOf(S, "p1")], [drawnOf(hostBefore, "p0"), drawnOf(hostBefore, "p1")]), "S's p0 and p1")
          .toBeLessThanOrEqual(EXACT);
        expect(largestMiss([drawnOf(S, q0), drawnOf(S, q1)], [drawnOf(Q, "q0"), drawnOf(Q, "q1")]), "Q's q0 and q1").toBeLessThanOrEqual(EXACT);
      });
    } else {
      let moved: MergeMoves | undefined;
      beforeAll(() => { moved = mergeMoves(edit()); });
      const observedMoves = () => {
        if (!moved) throw new TypeError(`${label}: the merge movement observation was not built`);
        return moved;
      };
      it.fails(`${MERGE_MOVES_DEFECT} | merge | ${angle}° | (${STAGE_TO_BE_ASSIGNED}) | S's own atoms and Q's absorbed q0 and q1 stay drawn where they were`, () => {
        expect(Math.max(observedMoves().host, observedMoves().absorbed)).toBeLessThanOrEqual(EXACT);
      });
      // Ledger merge-into-rotated-molecule-moves-atoms: today's measured movement at this angle. This pin is removed when the defect is fixed.
      it(`${MERGE_MOVES_DEFECT} | merge | ${angle}° | (${STAGE_TO_BE_ASSIGNED}) | S's p0 and p1 and Q's q0 and q1 each move ${movedPin.host} px | defect, pinned`, () => {
        expect(observedMoves().host, "S's p0 and p1").toBeCloseTo(movedPin.host, 6);
        expect(observedMoves().absorbed, "Q's q0 and q1").toBeCloseTo(movedPin.absorbed, 6);
      });
    }
  }
  if (!pinned) {
    it(`${label} | the new bond joins S/p1 and the absorbed q0, the endpoint it was dropped on`, () => {
      expect(observed().endpoint).toBe(observed().q0Successor);
    });
  } else {
    it.fails(`${MERGE_DEFECT} | merge | ${angle}° | (${STAGE_TO_BE_ASSIGNED}) | the new bond from S/p1 ends on q0's successor`, () => {
      expect(observed().endpoint).toBe(observed().q0Successor);
    });
    // Ledger merge-onto-rotated-molecule-hits-wrong-atom: today's outcome at this angle. This pin is removed when the defect is fixed.
    it(`${MERGE_DEFECT} | merge | ${angle}° | (${STAGE_TO_BE_ASSIGNED}) | ${angle === 90 ? "Q survives and p1 grows a new carbon" : "p1 joins q1's successor atom_004"} | defect, pinned`, () => {
      const result = edit();
      if (angle === 90) {
        const S = moleculeOf(result.after, "S"), hostBefore = moleculeOf(result.before, "S");
        // The new carbon and bond, read from the graph: the ids S holds that it did not hold before.
        const newAtoms = S.atoms.filter(atom => !hostBefore.atoms.some(old => old.id === atom.id));
        const newBonds = S.bonds.filter(bond => !hostBefore.bonds.some(old => old.id === bond.id));
        expect([newAtoms.length, newBonds.length]).toStrictEqual([1, 1]);
        const newCarbon = newAtoms[0]!.id, newBond = newBonds[0]!.id;
        expect(observed()).toStrictEqual({ endpoint: ownerTriple(PAGE, "S", newCarbon), q0Successor: ownerTriple(PAGE, "Q", "q0") });
        expect(absorbedSuccessors(result)).toBeUndefined();
        expect(S.atoms.map(atom => [atom.id, atom.element])).toStrictEqual([["p0", "C"], ["p1", "C"], [newCarbon, "C"]]);
        expect(S.bonds.map(bond => [bond.id, bond.fromAtomId, bond.toAtomId])).toStrictEqual([["pp", "p0", "p1"], [newBond, "p1", newCarbon]]);
        expect(markAtomLink(markOf(result.after, "pair"))).toStrictEqual({ objectId: "Q", atomId: "q1" });
        // The chemistry and owner checks, at today's values: Q kept whole, S a propane.
        expectEditChemistry(result, rdkit, { objectIds: idsOf(result.before), smiles: { A: "C[O-]", B: "CC", S: "CCC", Q: "CC" },
          unchangedGraphs: ["A", "B", "Q"] });
        expectEditOwners(result, { owners: ownerTriples(result.before), ownersJudgedElsewhere: lonePairPinned("merge", "lp", angle) ? ["lp"] : [] });
      } else {
        expect(observed()).toStrictEqual({ endpoint: ownerTriple(PAGE, "S", "atom_004"), q0Successor: ownerTriple(PAGE, "S", "atom_003") });
        expect(requiredSuccessors(result)).toStrictEqual({ q0: "atom_003", q1: "atom_004" });
      }
    });
  }
  committedRowTests({ id: "merge", name: "merge", angle, policy: structureEditChemistry("draw this bond"), lonePairs: [LP_OF_A],
    expectation: mergeExpectation, owners: mergeOwners,
    ...(angle === 90 ? { chemistryAndOwnersPinnedBy: MERGE_DEFECT } : {}) });
}

// =============================================================================================
// Bond, chain and template placement, and a bond that merges two molecules
// =============================================================================================

describe("bond / chain / template / merge", () => {
  for (const angle of ELECTRON_MARK_ANGLES) {
    const placed = (name: "bond" | "chain" | "template") => {
      const result = editAt(name, angle);
      return { result, molecule: insertedMolecule(result.before, result.after) };
    };
    const placement = (result: ElectronMarkEditResult, smiles: string): ElectronMarkEditExpectation => {
      const molecule = insertedMolecule(result.before, result.after);
      return { objectIds: [...idsOf(result.before), molecule.id], smiles: { A: "C[O-]", B: "CC", [molecule.id]: smiles }, unchangedGraphs: ["A", "B"] };
    };

    it(`bond | ${angle}° | the bond tool at (300,120) inserts one standalone C–C: 2 atoms, 1 bond`, () => {
      const { molecule } = placed("bond");
      expect([molecule.atoms.length, molecule.bonds.length]).toStrictEqual([2, 1]);
    });
    it(`bond | ${angle}° | the new C–C is drawn centered on the clicked point (300,120)`, () => {
      const { result, molecule } = placed("bond");
      expect(largestMiss([centroid(drawnAtoms(result.after, molecule.id))], [BOND_POINT])).toBeLessThanOrEqual(EXACT);
    });
    committedRowTests({ id: "bond", name: "bond", angle, policy: structureEditChemistry("draw this bond"), lonePairs: [LP_OF_A],
      expectation: result => placement(result, "CC") });

    it(`chain | ${angle}° | the chain drag (200,300)→(288,300) inserts one connected chain of n > 2 atoms and n − 1 bonds`, () => {
      const { molecule } = placed("chain");
      expect(molecule.atoms.length).toBeGreaterThan(2);
      expect(molecule.bonds.length).toBe(molecule.atoms.length - 1);
      expect(connected(molecule)).toBe(true);
    });
    it(`chain | ${angle}° | the five-segment zigzag matches the six expected page vertices`, () => {
      const { result, molecule } = placed("chain");
      const drawn = drawnAtoms(result.after, molecule.id);
      expect(largestMiss(drawn.slice(0, 1), [CHAIN_START])).toBeLessThanOrEqual(EXACT);
      expect(largestMiss(drawn, CHAIN_VERTICES)).toBeLessThanOrEqual(EXACT);
    });
    committedRowTests({ id: "chain", name: "chain", angle, policy: structureEditChemistry("draw this chain"), lonePairs: [LP_OF_A],
      expectation: result => placement(result, "C".repeat(insertedMolecule(result.before, result.after).atoms.length)) });

    it(`template | ${angle}° | cyclohexane placed at (300,300) stands alone: 6 atoms, 6 bonds`, () => {
      const { molecule } = placed("template");
      expect([molecule.atoms.length, molecule.bonds.length]).toStrictEqual([6, 6]);
      expect(connected(molecule)).toBe(true);
    });
    it(`template | ${angle}° | the ring is drawn centered on the clicked point (300,300)`, () => {
      const { result, molecule } = placed("template");
      expect(largestMiss([centroid(drawnAtoms(result.after, molecule.id))], [TEMPLATE_POINT])).toBeLessThanOrEqual(EXACT);
    });
    committedRowTests({ id: "template", name: "template", angle, policy: structureEditChemistry("place this template"), lonePairs: [LP_OF_A],
      expectation: result => placement(result, "C1CCCCC1") });

    mergeTests(angle);
  }
});

// =============================================================================================
// Structure-editor save
// =============================================================================================

describe("editor-save", () => {
  for (const angle of ELECTRON_MARK_ANGLES) {
    it(`editor-save | ${angle}° | the real V3000 ethanol save makes unmarked B CCO: b0 and b1 keep their local ids, one O is added, no label warning`, () => {
      const result = editAt("editor-save", angle);
      const B = moleculeOf(result.after, "B");
      expect(B.atoms.map(atom => atom.element)).toStrictEqual(["C", "C", "O"]);
      expect(B.atoms.slice(0, 2).map(atom => atom.id)).toStrictEqual(["b0", "b1"]);
      expect(editorWarnings.get(captureKey("editor-save", angle))).toStrictEqual([]);
    });
    committedRowTests({ id: "editor-save", name: "editor-save", angle, policy: structureEditorChemistry("B"), lonePairs: [LP_OF_A],
      expectation: () => ({ smiles: { A: "C[O-]", B: "CCO" }, unchangedGraphs: ["A"] }) });
  }

  registers("editor-save", "refusal-message");
  const marked = "editor-save marked B";
  it(`${marked} | 0° | the radical tool put one explicitly associated dot anchored on the atom B/b0 and normalization stored one radical`, () => {
    const refusal = resultOf(marked, 0);
    if (refusal.kind !== "refusal") throw new TypeError(`expected a refusal, got ${refusal.kind}`);
    const dots = marksOf(refusal.before).filter(mark => mark.markKind === "radical-dot");
    expect(dots.map(mark => markAtomLink(mark))).toStrictEqual([{ objectId: "B", atomId: "b0" }]);
    expect(dots.map(mark => mark.atomAssociation)).toStrictEqual(["explicit"]);
    expect(ownerTriples(refusal.before).get(markKey(PAGE, dots[0]!.id))).toStrictEqual(ownedBy(ownerTriple(PAGE, "B", "b0")));
    expect(moleculeOf(refusal.before, "B").atoms.map(atom => [atom.id, atom.markRadicals ?? 0])).toStrictEqual([["b0", 1], ["b1", 0]]);
    expect(refusal.before.selection.objectIds).toStrictEqual(["B"]);
  });
  it(`${marked} | 0° | the save is refused with exactly the marked-molecule message, and the document is returned as it was`, () => {
    const refusal = resultOf(marked, 0);
    if (refusal.kind !== "refusal") throw new TypeError(`expected a refusal, got ${refusal.kind}`);
    expect(dotOnB(refusal.before).atomAssociation).toBe("explicit");
    expect(refusal.message).toBe(EDITOR_SAVE_MARKED_REFUSAL);
    expect(refusal.after).toBe(refusal.before);
    expect("historyUnchanged" in refusal).toBe(false);
  });
});

// =============================================================================================
// MOL and CDXML imports: the reader output, then its admission
// =============================================================================================

/** The molecule the import added, its dot, and the document the reader produced. */
function importedOf(before: ChemDraftDocument, after: ChemDraftDocument) {
  const molecule = insertedMolecule(before, after);
  const dots = marksOf(after).filter(mark => markAtomLink(mark)?.objectId === molecule.id);
  return { molecule, dots };
}

/** The full records of `ids` in `document`, in page order: each page object whole, `compatibility` included. */
function literalRecords(document: ChemDraftDocument, ids: readonly string[]) {
  return document.pages.map(page => page.objects.filter(record => ids.includes(record.id)));
}

/**
 * lp's anchor after a MOL admission at 90° and 180°: its stored link A/o (the stored link wins). Used to pin
 * the moved link A/c (lone-pair-link-moves-on-rotated-molecule). The source record with this anchor is what
 * the admission is held to.
 */
const LP_PINNED_ANCHOR: ElectronMarkObject["anchor"] = { kind: "atom", objectId: "A", atomId: "o" };

// The MOL admission's lone pair lp of A, judged by the ledger tests like a commit's.
for (const angle of ELECTRON_MARK_ANGLES) {
  lonePairTests("mol-import admission", angle, "lp", () => ({
    record: ownerTriples(admissionAt("mol-import admission", angle).drawingAfter).get(markKey(PAGE, "lp")), expected: AO
  }));
}

describe("mol-import / cdxml-import", () => {
  for (const id of ["mol-import", "cdxml-import"] as const) {
    for (const angle of ELECTRON_MARK_ANGLES) {
      registers(id, "payload-source", "owners", "live-links", "literal-sums", "base-charge", "identity", "session-admission");
      const label = `${id} | ${angle}°`;
      const reader = () => {
        const result = payloadAt(id, angle);
        return { result, output: outputOf(result), ...importedOf(result.source, outputOf(result)) };
      };

      it(`${label} | the reader output holds the text's C–C with one editable dot on atom two`, () => {
        const { result, molecule, dots } = reader();
        expect(result.payload).toBe(id === "mol-import" ? radicalMolfile(angle) : radicalCdxml(angle));
        expect(molecule.atoms.map(atom => atom.element)).toStrictEqual(["C", "C"]);
        expect(molecule.bonds.map(bond => [bond.fromAtomId, bond.toAtomId, bond.order]))
          .toStrictEqual([[molecule.atoms[0]!.id, molecule.atoms[1]!.id, "single"]]);
        expect(dots.map(dot => [dot.markKind, markAtomLink(dot)?.atomId])).toStrictEqual([["radical-dot", molecule.atoms[1]!.id]]);
        expect(molecule.atoms.map(atom => [atom.formalCharge, atom.markCharge ?? 0, atom.markRadicals ?? 0])).toStrictEqual([[0, 0, 0], [0, 0, 1]]);
      });

      if (id === "mol-import") {
        it(`${label} | the paste keeps the source's own objects as they were`, () => {
          const { result, output } = reader();
          const sourceIds = new Set(idsOf(result.source));
          expect(pageObjects(result.source).length).toBeGreaterThan(0);
          expect(pageObjects(output).filter(object => sourceIds.has(object.id))).toStrictEqual([...pageObjects(result.source)]);
        });
      } else {
        it(`${label} | the opened document has one page holding exactly the read C–C and its dot`, () => {
          const { output, molecule, dots } = reader();
          expect(output.pages.map(page => page.objects.map(object => [object.id, object.type])))
            .toStrictEqual([[[molecule.id, "molecule"], [dots[0]!.id, "electron-mark"]]]);
        });
      }

      it(`${label} | owners, literal links and sums, base charges, and identity C2H5 with net charge 0`, () => {
        const { result, output, molecule, dots } = reader();
        const pageId = firstPageOf(output).id;
        const expected = new Map(ownerTriples(result.source));
        expected.set(markKey(pageId, dots[0]!.id), ownedBy(ownerTriple(pageId, molecule.id, molecule.atoms[1]!.id)));
        expect(ownerTriples(output)).toStrictEqual(expected);
        expect(literalLinkFailures(output)).toStrictEqual([]);
        const sourceCharges = intrinsicCharges(result.source);
        for (const [key, value] of intrinsicCharges(output)) expect(value, key).toBe(sourceCharges.get(key) ?? 0);
        const identity = regeneratedIdentity(rdkit, molecule);
        expect(identity).toStrictEqual(smilesIdentity(rdkit, "[CH2]C"));
        expect([identity.formula, identity.charge, identity.radicals]).toStrictEqual(["C2H5", 0, 1]);
      });

      const name = `${id} admission`;
      const admitted = () => {
        const admission = admissionAt(name, angle);
        const capture = admissionCaptures.get(captureKey(name, angle));
        if (!capture) throw new TypeError(`${name} at ${angle}° captured nothing`);
        return { admission, capture, imported: importedOf(capture.fixture, admission.drawingBefore) };
      };
      /** lp of A, where the ledger judges it, is left to its own tests. */
      const judged = lonePairPinned(name, "lp", angle) ? ["lp"] : [];

      const boundaryCheck = id === "mol-import"
        ? "its returned document is the one the model commit keeps (a model normalization check, not the desktop's installation)"
        : "its returned document is the one installed";
      it(`${label} | ${STAGE_4_REGISTRATION[id]}: one call at the admission boundary, and ${boundaryCheck}`, () => {
        const { admission, capture, imported } = admitted();
        expect(admission.sessionCalls).toBe(1);
        expect(capture.returned[0]).toBe(admission.drawingAfter);
        const installed = `${firstPageOf(admission.drawingBefore).id}: ${[...idsOf(capture.fixture), imported.molecule.id, imported.dots[0]!.id].join(", ")}`;
        expect(admission.sessionState).toBe(id === "mol-import" ? `committed ${installed}` : `installed ${installed}`);
      });

      it(`${label} | the admission keeps the reader's molecule and dot as literal records, and every source mark and molecule whole${judged.length ? " (lp judged by the ledger tests)" : ""}`, () => {
        const { admission, capture, imported } = admitted();
        const importedIds = [imported.molecule.id, ...imported.dots.map(dot => dot.id)];
        expect(literalRecords(admission.drawingAfter, importedIds)).toStrictEqual(literalRecords(admission.drawingBefore, importedIds));
        // The CDXML source fixture is empty, so only the MOL paste has source records to hold.
        if (id === "mol-import") {
          const sourceIds = idsOf(capture.fixture);
          expect(sourceIds.length).toBeGreaterThan(0);
          // lp, where the ledger judges it, is held whole with its stored anchor A/o.
          const expected = literalRecords(capture.fixture, sourceIds).flat().map(record =>
            judged.includes(record.id) && record.type === "electron-mark" ? { ...record, anchor: LP_PINNED_ANCHOR } : record);
          expect(literalRecords(admission.drawingAfter, sourceIds).flat()).toStrictEqual(expected);
        }
      });

      it(`${label} | the admitted drawing's whole owner map: the source's owners and the dot on atom two${judged.length ? " (lp judged by the ledger tests)" : ""}`, () => {
        const { admission, capture, imported } = admitted();
        const after = importedOf(capture.fixture, admission.drawingAfter);
        expect(after.molecule.id).toBe(imported.molecule.id);
        const pageId = firstPageOf(admission.drawingAfter).id;
        const expected = without(ownerTriples(capture.fixture), judged);
        expected.set(markKey(pageId, imported.dots[0]!.id), ownedBy(ownerTriple(pageId, imported.molecule.id, imported.molecule.atoms[1]!.id)));
        expect(without(ownerTriples(admission.drawingAfter), judged)).toStrictEqual(expected);
      });

      it(`${label} | the admitted drawing's literal links and sums hold, and the imported C–C reads [CH2]C`, () => {
        const { admission, capture } = admitted();
        const after = importedOf(capture.fixture, admission.drawingAfter);
        expect(literalLinkFailures(admission.drawingAfter)).toStrictEqual([]);
        expect(regeneratedIdentity(rdkit, after.molecule)).toStrictEqual(smilesIdentity(rdkit, "[CH2]C"));
      });
    }
  }
});

// =============================================================================================
// The suite's own table: exactly the 18 delegated rows, with this suite's callbacks
// =============================================================================================

describe("literalLinkFailures", () => {
  /** One page holding E and its pair with the pair's anchor replaced, and a free point mark beside them. */
  function withPairAnchor(anchor: ElectronMarkObject["anchor"]): ChemDraftDocument {
    const { molecule, pair } = ethanolWithPair(0);
    const free = markAt("free", { x: 40, y: 40 }, { markKind: "lone-pair", anchor: { kind: "point", point: { x: 40, y: 40 } } });
    const document = createEmptyDocument({ pageId: PAGE, now: NOW });
    document.pages[0]!.objects = [molecule, { ...pair, anchor }, free];
    return document;
  }

  it("accepts a lone pair linked to a live atom beside a free point mark", () => {
    expect(literalLinkFailures(withPairAnchor({ kind: "atom", objectId: "E", atomId: "eo" }))).toStrictEqual([]);
  });

  it("reports an atom anchor without an atomId, even on a lone pair that adds nothing to the sums", () => {
    expect(literalLinkFailures(withPairAnchor({ kind: "atom", objectId: "E" }))).toStrictEqual([`${PAGE}/pair has an atom anchor without an atomId`]);
  });

  it("reports an atom anchor without an objectId", () => {
    expect(literalLinkFailures(withPairAnchor({ kind: "atom", atomId: "eo" }))).toStrictEqual([`${PAGE}/pair has an atom anchor without an objectId`]);
  });
});

describe("the payload suite and ELECTRON_MARK_PRODUCERS", () => {
  it("runs exactly the 18 delegated payload entries at 0°, 37°, 90° and 180°, each of the payload family on the model harness", () => {
    const mainKeys = [...results.keys()].filter(key => ELECTRON_MARK_PAYLOAD_IDS.some(id => key.startsWith(`${id}|`)));
    expect(mainKeys).toStrictEqual(ELECTRON_MARK_PAYLOAD_IDS.flatMap(id => ELECTRON_MARK_ANGLES.map(angle => resultKey(id, angle))));
    for (const id of ELECTRON_MARK_PAYLOAD_IDS) {
      expect([ELECTRON_MARK_PRODUCERS[id].family, ELECTRON_MARK_PRODUCERS[id].harness], id).toStrictEqual(["payload", "model"]);
    }
  });

  it("supplies a callback for each of its 18 ids and no other; each variant supplies only the one id it runs", () => {
    expect(Object.keys(PAYLOAD_CALLBACKS).sort()).toStrictEqual([...ELECTRON_MARK_PAYLOAD_IDS].sort());
    for (const variant of VARIANTS) expect(Object.keys(variant.callbacks), variant.name).toStrictEqual([variant.id]);
  });

  it("the registry fails each of the 18 ids without this suite's callback", async () => {
    for (const id of ELECTRON_MARK_PAYLOAD_IDS) {
      await expect(runElectronMarkProducer(id, { angle: 0, fixture: PAYLOAD_FIXTURES[id](0), payload: {} }))
        .rejects.toThrow(`No payload callback for producer ${id}`);
    }
  });

  it("every payload row declares exactly the checks this suite runs for it", () => {
    for (const id of ELECTRON_MARK_PAYLOAD_IDS) {
      const declared: readonly ElectronMarkCheck[] = ELECTRON_MARK_PRODUCERS[id].checks;
      expect([...(registeredChecks.get(id) ?? [])].sort(), id).toStrictEqual([...declared].sort());
    }
  });

  it("names the stage 4 registration point of every copy, paste, Duplicate, Cut and import row", () => {
    expect(Object.keys(STAGE_4_REGISTRATION).sort()).toStrictEqual(["copy-parts", "copy-whole", "cut", "duplicate", "mol-import", "paste", "cdxml-import"].sort());
  });
});

// =============================================================================================
// Controls for the two corrections to the shared support (sameDrawing, stereoBondStyle)
// =============================================================================================

describe("shared support controls", () => {
  /** `fixture` with molecule A replaced by `change(A)`. */
  const changedA = (fixture: ChemDraftDocument, change: (molecule: MoleculeObject) => MoleculeObject) =>
    withObjects(fixture, pageObjects(fixture).map(object => object.type === "molecule" && object.id === "A" ? change(object) : object));
  const asDuplicate = (result: ElectronMarkEditResult): ElectronMarkPayloadCallbacks => ({ duplicate: async () => result });

  it("a change to compatibility warnings only, on a page or a molecule, is not an edit", async () => {
    const fixture = electronMarkDrawing(0);
    const warning = { code: "contract-diagnostic", message: "Diagnostic metadata only." };
    const pageWarned = { ...fixture, pages: fixture.pages.map(page => ({ ...page, compatibility: { warnings: [warning], unknown: {} } })) };
    const moleculeWarned = changedA(fixture, molecule => ({ ...molecule, compatibility: { warnings: [warning], unknown: {} } }));
    for (const next of [pageWarned, moleculeWarned]) {
      expect(next.pages).not.toStrictEqual(fixture.pages);
      await expect(runElectronMarkProducer("duplicate", { angle: 0, fixture,
        payload: asDuplicate(commitModelEdit("warning only", fixture, next, PRESERVE_CHEMISTRY)) })).rejects.toThrow("empty edit observation");
    }
  });

  it("a change to the enhanced stereochemistry the layout engine reads from compatibility.unknown is an edit", async () => {
    const fixture = electronMarkDrawing(0);
    const next = changedA(fixture, molecule => ({ ...molecule, compatibility: { warnings: [], unknown: { enhancedStereoByAtomId: { c: "OR1" } } } }));
    expect(nativeEnhancedStereoAtomIndicators(moleculeOf(next, "A"))).toStrictEqual([{ atomId: "c", label: "OR1" }]);
    expect(nativeEnhancedStereoAtomIndicators(moleculeOf(fixture, "A"))).toStrictEqual([]);
    const edit = commitModelEdit("enhanced stereo", fixture, next, PRESERVE_CHEMISTRY);
    await expect(runElectronMarkProducer("duplicate", { angle: 0, fixture, payload: asDuplicate(edit) })).resolves.toBe(edit);
  });

  it("a change of the enhanced stereo label of an atom whose id is `warnings`, OR1 to AND1, is an edit", async () => {
    const fixture = electronMarkDrawing(0);
    /** A with its atom c renamed `warnings` (its bond rewired), carrying `label` in compatibility.unknown. */
    const labeled = (label: string) => changedA(fixture, molecule => ({
      ...molecule,
      atoms: molecule.atoms.map(atom => atom.id === "c" ? { ...atom, id: "warnings" } : atom),
      bonds: molecule.bonds.map(bond => ({ ...bond, fromAtomId: bond.fromAtomId === "c" ? "warnings" : bond.fromAtomId,
        toAtomId: bond.toAtomId === "c" ? "warnings" : bond.toAtomId })),
      compatibility: { warnings: [], unknown: { enhancedStereoByAtomId: { warnings: label } } }
    }));
    const or1 = labeled("OR1"), and1 = labeled("AND1");
    expect(nativeEnhancedStereoAtomIndicators(moleculeOf(or1, "A"))).toStrictEqual([{ atomId: "warnings", label: "OR1" }]);
    expect(nativeEnhancedStereoAtomIndicators(moleculeOf(and1, "A"))).toStrictEqual([{ atomId: "warnings", label: "AND1" }]);
    const edit = commitModelEdit("enhanced stereo of the atom `warnings`", or1, and1, PRESERVE_CHEMISTRY);
    await expect(runElectronMarkProducer("duplicate", { angle: 0, fixture: or1, payload: asDuplicate(edit) })).resolves.toBe(edit);
  });

  it("stereoBondStyle reads wedge, hash and wavy only on single bonds, as the molfile writer does; stableGraph still compares bond.stereo", () => {
    const bond = (order: MoleculeBond["order"], bondStyle: "wedge" | "hashed" | "wavy"): MoleculeBond =>
      ({ id: "b", fromAtomId: "x", toAtomId: "y", order, display: { bondStyle } });
    expect((["wedge", "hashed", "wavy"] as const).map(style => stereoBondStyle(bond("single", style)))).toStrictEqual(["wedge", "hashed", "wavy"]);
    expect((["double", "triple"] as const).flatMap(order => (["wedge", "hashed", "wavy"] as const).map(style => stereoBondStyle(bond(order, style)))))
      .toStrictEqual([undefined, undefined, undefined, undefined, undefined, undefined]);
    const alkene = nativeMolecule("Z", [
      { id: "x", element: "C", x: 0, y: 0, formalCharge: 0 }, { id: "y", element: "C", x: 22, y: 0, formalCharge: 0 }
    ], [{ id: "b", fromAtomId: "x", toAtomId: "y", order: "double" }], 0);
    const either: MoleculeObject = { ...alkene, bonds: [{ ...alkene.bonds[0]!, stereo: "either" }] };
    const wedged: MoleculeObject = { ...alkene, bonds: [{ ...alkene.bonds[0]!, display: { bondStyle: "wedge" } }] };
    expect(stableGraph(either)).not.toStrictEqual(stableGraph(alkene));
    expect(stableGraph(wedged)).toStrictEqual(stableGraph(alkene));
  });
});
