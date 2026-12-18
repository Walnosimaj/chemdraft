// The model rows of the electron-mark producer contract (1.2.5 stage 1, package M-01c1). Every row
// runs its real producer in a hook through the registry in testSupport/electronMarkContracts.ts, at
// 0°, 37°, 90° and 180°, and is committed the way prepareDocumentCommit commits it (carry, then
// normalize, then the commit chemistry guard). Ordinary tests prove the setup, the accepted movement,
// owners and chemistry; a "defect, pinned" test pins today's value where a ledger entry says it is
// wrong; each it.fails holds the one relationship its ledger entry requires after the named flip.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createEmptyDocument, nativeDrawingStyleFromObjectStyle, type ChemDraftDocument, type DocumentObject,
  type ElectronMarkObject, type MoleculeObject } from "@chemdraft/chem-core";
import { documentDrawingDefaults, nativeChargeAssociationRadiusPx, nativeElectronMarkAssignments } from "@chemdraft/document-workflow-core";
import { resetIsoSpecForTesting } from "@chemdraft/isospec-adapter";
import { electronMarkCentreClearOfAtomLabel, moleculeAnchorForArrangement, moleculeLayoutLabelBoxes,
  moleculeVisualBoundsForArrangement, transformPointForObject } from "@chemdraft/layout-engine";
import { ensureOclResources, perceiveDoubleBondStereoFromMolfile } from "@chemdraft/ocl-adapter";
import { ensureRdkit, resetRdkitForTesting } from "@chemdraft/rdkit-adapter";
import { installRealRdkitModuleLoader } from "@chemdraft/rdkit-adapter/testing";
import { installRealRdkitModuleLoader as installWorktreeRdkitModuleLoader } from "../../../packages/rdkit-adapter/src/testing";
import { electronMarkDrawing, storedMarkView } from "../../../packages/document-workflow-core/test/electronMarkContractFixtures";
import {
  CHEMISTRY_EDIT,
  PRESERVE_CHEMISTRY,
  chemistryEditOf,
  flipChemistry,
  preserveChemistry,
  selectionTransformChemistry,
  withIndependentlyMovedMarks,
  type CommitChemistryPolicy
} from "./commitChemistryGuard";
import * as workflow from "./documentWorkflow";
import { ELECTRON_MARK_DROP_CAPTURE_BOND_LENGTHS, electronMarkDropTarget } from "./electronMarkDrop";
import {
  ARRANGE_GAP,
  BOC,
  BOC_TRANSFER_STATUS,
  CLEAN_BOND_LENGTH,
  CLEAN_RING,
  CLEAN_SIDE_CHAIN,
  DISTANT_TEXT,
  DROP_BOUND_DISTANCE,
  DROP_FREE_DISTANCE,
  ELECTRON_MARK_ANGLES,
  ELECTRON_MARK_CHECK_RESULTS,
  ELECTRON_MARK_MODEL_IDS,
  ELECTRON_MARK_MOUNTED_IDS,
  ELECTRON_MARK_PAYLOAD_IDS,
  ELECTRON_MARK_PRODUCERS,
  MOVE_DELTA,
  PARTIAL_CLEAN_UP_REFUSAL,
  PLACE_POINT,
  RESIZE_SCALE,
  ROTATE_DEGREES,
  SHARE_FIXTURES,
  SHARE_RIGID_IDS,
  SPACING_FACTOR,
  STATIONARY,
  STYLE_TARGET_BOND_LENGTH,
  TRANSFORM_PIVOT,
  atomShares,
  cleanUpDrawing,
  cleanUpGeometryStage,
  cleanUpSelectionGuarded,
  commitModelEdit,
  drawnAtom,
  drawnAtoms,
  dropBocSignOnCarbonylOxygen,
  dropFreeMark,
  editGuardRefusals,
  editOf,
  expectEditChemistry,
  expectEditOwners,
  firstPageOf,
  flipBondFluorine,
  isolatedAtomDrawing,
  linkedAtomDistance,
  literalLinkFailures,
  markAtomLink,
  markCenter,
  markKey,
  markOf,
  markRecordWithoutPlacement,
  marksOf,
  modelProducer,
  moleculeOf,
  moleculesOf,
  nudgeSelection,
  ownerTriple,
  ownerTriples,
  pageObjects,
  placeOnOxygen,
  pointDistance,
  regeneratedIdentity,
  refusalOfResult,
  runElectronMarkProducer,
  saveReopenAndInsertText,
  shareRigidMove,
  smilesIdentity,
  textRecords,
  thrownMessage,
  turnPoint,
  unmarkedOxygenDrawing,
  withSelection,
  type ElectronMarkAngle,
  type ElectronMarkAtomShares,
  type ElectronMarkCheck,
  type ElectronMarkEditResult,
  type ElectronMarkModelProducerId,
  type ElectronMarkMountedCallbacks,
  type ElectronMarkOwnerRecord,
  type ElectronMarkPayloadCallbacks,
  type ElectronMarkPayloadResult,
  type ElectronMarkProducerResult,
  type ElectronMarkRdkit,
  type Point
} from "./testSupport/electronMarkContracts";
import { electronMarkDropFixture } from "./testSupport/electronMarkDropFixture";

vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));

const SQRT45 = Math.sqrt(45);
/** Page-coordinate equality for exact rigid maps (no stereo or projection tolerance). */
const EXACT = 1e-8;
const DRAWING_SMILES = { A: "C[O-]", B: "CC" } as const;
const STEREO_SMILES = "N[C@@H](C)C(=O)O";
const BOC_CHARGED_SMILES = "CC(C)(C)OC(=O)[NH2+]CC(=O)O";
const BOC_BRANCH_SMILES = "CC(C)(C)OC(=O)NCC(=[OH+])O";
const CLEAN_SMILES = "c1ccccc1CCCC";
const AO = ownerTriple("p", "A", "o");

let rdkit: ElectronMarkRdkit;
const results = new Map<string, ElectronMarkProducerResult>();
const resultKey = (id: ElectronMarkModelProducerId, angle: ElectronMarkAngle) => `${id}|${angle}`;

beforeAll(async () => {
  installRealRdkitModuleLoader();
  installWorktreeRdkitModuleLoader();
  rdkit = await ensureRdkit();
  await ensureOclResources();
  for (const id of ELECTRON_MARK_MODEL_IDS) {
    for (const angle of ELECTRON_MARK_ANGLES) {
      results.set(resultKey(id, angle), await runElectronMarkProducer(id, { angle, fixture: modelProducer(id).fixture(angle) }));
    }
  }
}, 180_000);

afterAll(() => {
  resetRdkitForTesting();
  resetIsoSpecForTesting();
});

function resultOf(id: ElectronMarkModelProducerId, angle: ElectronMarkAngle): ElectronMarkProducerResult {
  const result = results.get(resultKey(id, angle));
  if (!result) throw new TypeError(`${id} at ${angle}° did not run`);
  return result;
}

const editAt = (id: ElectronMarkModelProducerId, angle: ElectronMarkAngle) => editOf(resultOf(id, angle));

/** Rows whose fixture is the shared drawing (A with m and lp, B, free). */
const LONE_PAIR_ROWS: ReadonlySet<ElectronMarkModelProducerId> = new Set<ElectronMarkModelProducerId>([
  "place-atom", "place-point", "drop-mark", "nudge-mark", "move-object", "move-selection", "move-group", "move-parts",
  "nudge-selection", "translate-inserted", "translate-page", "rotate", "flip", "resize", "align", "distribute", "arrange",
  "spacing", "style-preset"
]);

/**
 * Ledger entry lone-pair-link-moves-on-rotated-molecule (fixed by job rot-pin, 2026-12-11): at 90° and
 * 180° a commit used to move the stored atom link of the lone pair lp. These are the rows (and the
 * accepted variants of a row, by name) and the angles where the ledger tests judge lp.
 */
const LONE_PAIR_LINK_MOVES: Readonly<Record<string, readonly ElectronMarkAngle[]>> = {
  "place-atom": [90, 180], "place-point": [90, 180], "drop-mark": [90, 180], "nudge-mark": [90, 180],
  "move-object": [90, 180], "move-selection": [90, 180], "move-group": [90, 180], "move-parts": [90],
  "nudge-selection": [90, 180], "translate-inserted": [90, 180], "translate-page": [90, 180], rotate: [90, 180],
  flip: [90, 180], align: [90, 180], distribute: [90, 180], arrange: [90, 180], spacing: [90, 180],
  "place-atom lone pair": [90, 180], "place-atom dot": [90, 180], "drop-mark at 13.2 px": [90, 180],
  "nudge-selection with m": [90, 180]
};

const UNOWNED: ElectronMarkOwnerRecord = { owner: null, link: null };
const ownedBy = (triple: string): ElectronMarkOwnerRecord => ({ owner: triple, link: triple });

/**
 * lp's committed owner and stored link where the ledger tests judge it, keyed by "name | angle°". The
 * stored link wins: lp stays linked to and owned by A/o. Each entry but rotate's used to pin the moved
 * record (lone-pair-link-moves-on-rotated-molecule): ownedBy(A/c), at align 90° ownedBy(C/c1), at
 * move-parts 90° UNOWNED.
 */
const LONE_PAIR_RECORDS: Readonly<Record<string, ElectronMarkOwnerRecord>> = {
  "place-atom | 90°": ownedBy(AO), "place-atom | 180°": ownedBy(AO),
  "place-point | 90°": ownedBy(AO), "place-point | 180°": ownedBy(AO),
  "drop-mark | 90°": ownedBy(AO), "drop-mark | 180°": ownedBy(AO),
  "nudge-mark | 90°": ownedBy(AO), "nudge-mark | 180°": ownedBy(AO),
  "move-object | 90°": ownedBy(AO), "move-object | 180°": ownedBy(AO),
  "move-selection | 90°": ownedBy(AO), "move-selection | 180°": ownedBy(AO),
  "move-group | 90°": ownedBy(AO), "move-group | 180°": ownedBy(AO),
  "move-parts | 90°": ownedBy(AO),
  "nudge-selection | 90°": ownedBy(AO), "nudge-selection | 180°": ownedBy(AO),
  "translate-inserted | 90°": ownedBy(AO), "translate-inserted | 180°": ownedBy(AO),
  "translate-page | 90°": ownedBy(AO), "translate-page | 180°": ownedBy(AO),
  // Used to pin rotate-rotated-molecule-atoms-leave-marks dropping lp's link (UNOWNED, refused by the guard);
  // the move step now pins lp, so the rotate lands with lp owned by and linked to A/o.
  "rotate | 90°": ownedBy(AO), "rotate | 180°": ownedBy(AO),
  "flip | 90°": ownedBy(AO), "flip | 180°": ownedBy(AO),
  "align | 90°": ownedBy(AO), "align | 180°": ownedBy(AO),
  "distribute | 90°": ownedBy(AO), "distribute | 180°": ownedBy(AO),
  "arrange | 90°": ownedBy(AO), "arrange | 180°": ownedBy(AO),
  "spacing | 90°": ownedBy(AO), "spacing | 180°": ownedBy(AO),
  "place-atom lone pair | 90°": ownedBy(AO), "place-atom lone pair | 180°": ownedBy(AO),
  "place-atom dot | 90°": ownedBy(AO), "place-atom dot | 180°": ownedBy(AO),
  "drop-mark at 13.2 px | 90°": ownedBy(AO), "drop-mark at 13.2 px | 180°": ownedBy(AO),
  "nudge-selection with m | 90°": ownedBy(AO), "nudge-selection with m | 180°": ownedBy(AO)
};

/**
 * The rows of LONE_PAIR_RECORDS whose commit used to lose lp (rotate-rotated-molecule-atoms-leave-marks).
 * The move step now pins lp to its stored link: it keeps A/o, made explicit, and may be drawn off O.
 */
const LONE_PAIR_PINNED_BY_ROTATE: ReadonlySet<string> = new Set(["rotate | 90°", "rotate | 180°"]);

/** At 90° and 180° the lone pair's owner and link are judged by the lone-pair ledger tests, not the row's owner check. */
const lonePairJudgedElsewhere = (id: ElectronMarkModelProducerId, angle: ElectronMarkAngle) =>
  LONE_PAIR_ROWS.has(id) && (angle === 90 || angle === 180);

const expectClose = (actual: number, expected: number, label: string, tolerance = EXACT) =>
  expect(Math.abs(actual - expected), `${label}: ${actual} vs ${expected}`).toBeLessThanOrEqual(tolerance);
const expectPoint = (actual: Point, expected: Point, label: string, tolerance = EXACT) =>
  expect(pointDistance(actual, expected), `${label}: (${actual.x}, ${actual.y}) vs (${expected.x}, ${expected.y})`)
    .toBeLessThanOrEqual(tolerance);
const shifted = (point: Point, delta: Point): Point => ({ x: point.x + delta.x, y: point.y + delta.y });
const mirrored = (point: Point): Point => ({ x: point.x, y: 2 * TRANSFORM_PIVOT.y - point.y });
const scaledAbout = (point: Point, pivot: Point, scale: number): Point =>
  ({ x: pivot.x + (point.x - pivot.x) * scale, y: pivot.y + (point.y - pivot.y) * scale });
/** The largest distance between paired points: one number for a single strict assertion. */
const largestMiss = (actual: readonly Point[], expected: readonly Point[]) => {
  if (actual.length !== expected.length) return Infinity;
  return Math.max(...actual.map((point, index) => pointDistance(point, expected[index]!)));
};

/** Drawn points of an object: a molecule's atoms, a mark's center, any other object's frame corner. */
function drawnPoints(document: ChemDraftDocument, id: string): Point[] {
  const object = pageObjects(document).find(candidate => candidate.id === id);
  if (!object) throw new TypeError(`Missing object ${id}`);
  if (object.type === "molecule") return drawnAtoms(document, id);
  if (object.type === "electron-mark") return [markCenter(object)];
  return [{ x: object.x, y: object.y }];
}

function expectMovedBy(before: ChemDraftDocument, after: ChemDraftDocument, ids: readonly string[], delta: Point, label: string) {
  for (const id of ids) {
    const was = drawnPoints(before, id), is = drawnPoints(after, id);
    expect(is.length, `${label}: ${id} point count`).toBe(was.length);
    was.forEach((point, index) => expectPoint(is[index]!, shifted(point, delta), `${label}: ${id}[${index}]`));
  }
}

function moleculeFrame(molecule: MoleculeObject) {
  return { width: molecule.width, height: molecule.height, rotation: molecule.rotation };
}

function atomById(molecule: MoleculeObject, atomId: string) {
  const atom = molecule.atoms.find(candidate => candidate.id === atomId);
  if (!atom) throw new TypeError(`Missing atom ${molecule.id}/${atomId}`);
  return atom;
}

/** An atom's raw (stored, unturned) coordinates. */
function atomPoint(molecule: MoleculeObject, atomId: string): Point {
  const atom = atomById(molecule, atomId);
  return { x: atom.x, y: atom.y };
}

/** The atom-linked marks of `before` the row carries, less the marks other tests judge (the lone pair at 90°/180°). */
function carriedMarkIds(before: ChemDraftDocument, skip: readonly string[]): string[] {
  const skipped = new Set(skip);
  return marksOf(before).filter(mark => markAtomLink(mark) !== undefined && !skipped.has(mark.id)).map(mark => mark.id);
}

/** The policy each row's own commit must use, built from the producer's declared return. */
const EXPECTED_POLICY: { readonly [Id in ElectronMarkModelProducerId]: (result: ElectronMarkEditResult) => CommitChemistryPolicy } = {
  "place-atom": () => chemistryEditOf(["A"]),
  "place-point": () => CHEMISTRY_EDIT,
  "drop-mark": result => withIndependentlyMovedMarks(CHEMISTRY_EDIT, result.independentlyMovedMarkIds),
  "nudge-mark": result => selectionTransformChemistry("move", result.independentlyMovedMarkIds),
  "move-object": () => selectionTransformChemistry("move"),
  "move-selection": result => selectionTransformChemistry("move", result.independentlyMovedMarkIds),
  "move-group": () => selectionTransformChemistry("move"),
  "move-parts": () => preserveChemistry("move"),
  "nudge-selection": result => selectionTransformChemistry("move", result.independentlyMovedMarkIds),
  "translate-inserted": () => preserveChemistry("paste"),
  "translate-page": () => PRESERVE_CHEMISTRY,
  rotate: result => selectionTransformChemistry("rotate", result.independentlyMovedMarkIds),
  "rotate-parts": result => selectionTransformChemistry("rotate", result.independentlyMovedMarkIds),
  flip: result => flipChemistry(undefined, result.independentlyMovedMarkIds),
  "flip-bond": () => chemistryEditOf(["E"], "change this double bond's E/Z"),
  resize: result => selectionTransformChemistry("resize", result.independentlyMovedMarkIds),
  align: result => selectionTransformChemistry(undefined, result.independentlyMovedMarkIds),
  distribute: result => selectionTransformChemistry(undefined, result.independentlyMovedMarkIds),
  arrange: result => selectionTransformChemistry(undefined, result.independentlyMovedMarkIds),
  spacing: result => selectionTransformChemistry(undefined, result.independentlyMovedMarkIds),
  "clean-2d": () => PRESERVE_CHEMISTRY,
  "clean-selection": () => PRESERVE_CHEMISTRY,
  "clean-engine": () => PRESERVE_CHEMISTRY,
  "style-preset": () => PRESERVE_CHEMISTRY,
  "stationary-redraw": () => PRESERVE_CHEMISTRY
};

/** Rows that pass no independent mark ids (pure carried translation, part drag, and the rows that move no mark by itself). */
const NO_INDEPENDENT_IDS: ReadonlySet<ElectronMarkModelProducerId> = new Set<ElectronMarkModelProducerId>([
  "place-atom", "place-point", "move-object", "move-group", "move-parts", "translate-inserted", "translate-page",
  "flip-bond", "clean-2d", "clean-selection", "clean-engine", "style-preset", "stationary-redraw"
]);

// ---------------------------------------------------------------------------------------------
// The checks this suite runs per row, recorded while its tests are collected; the registry tests
// compare them with each row's declared check list.
// ---------------------------------------------------------------------------------------------

const registeredChecks = new Map<ElectronMarkModelProducerId, Set<ElectronMarkCheck>>();
function registers(id: ElectronMarkModelProducerId, ...checks: readonly ElectronMarkCheck[]) {
  const set = registeredChecks.get(id) ?? new Set<ElectronMarkCheck>();
  for (const check of checks) set.add(check);
  registeredChecks.set(id, set);
}

// ---------------------------------------------------------------------------------------------
// Ledger entries of the transforms of a rotated molecule (provisional ids; stage to be assigned).
// Where one applies, the row's ordinary test becomes an expected failure holding the correct
// relationship, and a separate "defect, pinned" twin pins today's value to 1e-6 px.
// ---------------------------------------------------------------------------------------------

const ROTATE_DEFECT = "rotate-rotated-molecule-atoms-leave-marks";
const FLIP_DEFECT = "flip-rotated-molecule-atoms-leave-marks";
const FLIP_BOND_DEFECT = "flip-bond-rotated-molecule-pair-drifts";
const LONE_PAIR_DEFECT = "lone-pair-link-moves-on-rotated-molecule";
const STAGE_TO_BE_ASSIGNED = "(stage to be assigned)";
/** Pins compare today's measured page values to this tolerance. */
const PINNED = 1e-6;

/** Today's distance from each carried mark to the drawn atom its stored link named before the edit, keyed by "row | angle°". */
const DISTANCE_DEFECTS: Readonly<Record<string, { ledger: string; distances: Readonly<Record<string, number>> }>> = {
  "rotate | 37°": { ledger: ROTATE_DEFECT, distances: { m: 58.37039873256302, lp: 50.893920190845414 } },
  "rotate | 90°": { ledger: ROTATE_DEFECT, distances: { m: 127.06297651164954 } },
  "rotate | 180°": { ledger: ROTATE_DEFECT, distances: { m: 177.89041570584962 } },
  "flip | 37°": { ledger: FLIP_DEFECT, distances: { m: 30.227281608886322, lp: 28.630750477540232 } },
  "flip | 90°": { ledger: FLIP_DEFECT, distances: { m: 46.09772228646444 } },
  "flip-bond | 37°": { ledger: FLIP_BOND_DEFECT, distances: { pair: 35.956967257667095 } },
  "flip-bond | 90°": { ledger: FLIP_BOND_DEFECT, distances: { pair: 74.0001355671742 } },
  "flip-bond | 180°": { ledger: FLIP_BOND_DEFECT, distances: { pair: 36.38681079732049 } }
};

type AtomLink = { objectId: string; atomId: string };

/**
 * The stored link of each carried mark where a ledger entry used to say one is lost, keyed by "row | angle°".
 * rotate-rotated-molecule-atoms-leave-marks used to drop lp's link at 37° (lp: null); the move step now pins
 * lp, so both m and lp keep their stored link A/o, as they held it before the rotate.
 */
const LINK_PINNED: Readonly<Record<string, { ledger: string; links: Readonly<Record<string, AtomLink | null>> }>> = {
  "rotate | 37°": { ledger: ROTATE_DEFECT, links: { m: { objectId: "A", atomId: "o" }, lp: { objectId: "A", atomId: "o" } } }
};

/**
 * The committed owner and stored link of every mark where a ledger entry used to say one is lost, keyed by
 * "row | angle°". rotate-rotated-molecule-atoms-leave-marks used to leave lp UNOWNED at 37°; the move step
 * now pins lp, so m and lp stay owned by and linked to A/o and the free mark stays free, as before the rotate.
 */
const OWNER_PINNED: Readonly<Record<string, { ledger: string; owners: ReadonlyMap<string, ElectronMarkOwnerRecord> }>> = {
  "rotate | 37°": { ledger: ROTATE_DEFECT, owners: new Map([
    [markKey("p", "m"), ownedBy(AO)], [markKey("p", "lp"), ownedBy(AO)], [markKey("p", "free"), UNOWNED]
  ]) }
};

/**
 * Rows whose commit used to be refused for dropping O's lone pair (rotate-rotated-molecule-atoms-leave-marks):
 * rotating the turned molecule A 31° about the outside pivot (130,140) sets its stored rotation to 0 and
 * leaves its atoms about 50 px from their marks. The move step now pins lp to its stored link A/o, so the
 * rotate lands: O keeps its lone pair, and lp may be drawn off O, as m already is.
 */
const ROTATE_LANDS_WITH_LONE_PAIR: ReadonlySet<string> = new Set(["rotate | 37°", "rotate | 90°", "rotate | 180°"]);
/** Lone pairs whose stored link is A/o. */
const lonePairsOnO = (document: ChemDraftDocument) => marksOf(document).filter(mark =>
  mark.markKind === "lone-pair" && markAtomLink(mark)?.objectId === "A" && markAtomLink(mark)?.atomId === "o").length;

/**
 * Every atom's stored charge, mark charge and mark radicals, and the number of lone pairs whose stored link
 * names it, keyed by "molecule/atom". A lone pair linked to an atom that does not exist throws.
 */
function atomElectronCounts(document: ChemDraftDocument): Record<string, { formalCharge: number; markCharge: number; markRadicals: number; lonePairs: number }> {
  const counts: Record<string, { formalCharge: number; markCharge: number; markRadicals: number; lonePairs: number }> = {};
  for (const molecule of moleculesOf(document)) {
    for (const [atomId, shares] of Object.entries(atomShares(molecule))) counts[`${molecule.id}/${atomId}`] = { ...shares, lonePairs: 0 };
  }
  for (const mark of marksOf(document)) {
    if (mark.markKind !== "lone-pair") continue;
    const link = markAtomLink(mark);
    if (!link) continue;
    const entry = counts[`${link.objectId}/${link.atomId}`];
    if (!entry) throw new TypeError(`Lone pair ${mark.id} links to a missing atom ${link.objectId}/${link.atomId}`);
    entry.lonePairs += 1;
  }
  return counts;
}

/** The round trip every accepted persisted edit takes, built in a hook. */
type RoundTrip = ReturnType<typeof saveReopenAndInsertText>;

/** No key is kept when its value is `undefined`. */
const NO_KEPT_KEYS: ReadonlySet<string> = new Set();
/** The key a stored electron-mark record keeps even when its value is `undefined`. */
const MARK_KEPT_KEYS: ReadonlySet<string> = new Set(["atomAssociation"]);

/**
 * Drops keys whose value is `undefined`, at every depth, except the `kept` keys of the top-level record.
 * A key holding `undefined` is not stored data: the native save leaves it out, and that is correct
 * (an engine clean-up leaves `display: undefined` on bonds, for one). A key present with a defined value
 * is never dropped, so one present on one side and absent on the other still differs.
 */
function withoutUndefinedKeys<T>(value: T, kept: ReadonlySet<string> = NO_KEPT_KEYS): T {
  // The result keeps the input's shape (only undefined-valued keys go), so one cast restores its type.
  if (Array.isArray(value)) return value.map(item => withoutUndefinedKeys(item)) as T;
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>)
    .filter(([key, item]) => item !== undefined || kept.has(key))
    .map(([key, item]) => [key, withoutUndefinedKeys(item)])) as T;
}

/** The stored view of a document's pages, as the fixtures read it. */
type StoredDrawingView = ReturnType<typeof storedMarkView>;
/** What a save keeps and a reopen reads: the stored marks and molecules, and the text objects. */
interface PersistedView { drawing: StoredDrawingView; texts: ReturnType<typeof textRecords> }

/**
 * The persisted view with undefined-valued keys dropped. Only the stored electron-mark records (a
 * page's objects whose kind is "mark") keep their own `atomAssociation` when it is present with
 * `undefined`: absent and present-but-undefined still differ there and nowhere else.
 */
function persistedView(document: ChemDraftDocument): PersistedView {
  const drawing: StoredDrawingView = storedMarkView(document).map(page => ({
    pageId: page.pageId,
    objects: page.objects.map(record => withoutUndefinedKeys(record, record.kind === "mark" ? MARK_KEPT_KEYS : NO_KEPT_KEYS))
  }));
  return { drawing, texts: withoutUndefinedKeys(textRecords(document)) };
}

function roundTripTests(title: string, trip: () => RoundTrip, accepted: () => ChemDraftDocument) {
  it(`${title} | save, reopen and a distant text commit at (60,60) keep the accepted marks and chemistry`, () => {
    const { opened, result, refusals, textInstalled } = trip();
    expect(refusals).toStrictEqual([]);
    expect(textInstalled).toBe(true);
    // The literal views are compared strictly and whole, after withoutUndefinedKeys: a mark's
    // atomAssociation left out still differs from one present with undefined. Compared once on reopen,
    // and again after the distant text commit, whose text is at (60,60).
    const view = persistedView(accepted());
    expect(persistedView(opened), "on reopen").toStrictEqual(view);
    expect(persistedView(result.after), "after the distant text commit")
      .toStrictEqual({ ...view, texts: [...view.texts, { ...DISTANT_TEXT }] });
    for (const molecule of pageObjects(accepted()).filter((object): object is MoleculeObject => object.type === "molecule")) {
      expect(regeneratedIdentity(rdkit, moleculeOf(result.after, molecule.id)), `identity of ${molecule.id}`)
        .toStrictEqual(regeneratedIdentity(rdkit, molecule));
    }
  });
}

interface RowExpectation {
  smiles: Readonly<Record<string, string>>;
  unchangedGraphs?: readonly string[];
  objectIds?: readonly string[];
  owners?: ReadonlyMap<string, ElectronMarkOwnerRecord>;
  stableGraphs?: readonly string[];
  atomChanges?: Readonly<Record<string, Readonly<Record<string, ElectronMarkAtomShares>>>>;
}

/**
 * How a row relates each surviving atom-linked mark to its drawn owner: "unchanged" (a rigid or
 * carried move, or a mark the row does not touch), "judged-by-row" (the row's own tests state the
 * relation), or "no-survivor" (the fixture has no atom-linked mark judged here at this angle).
 */
type OwnerDistanceRelation = "unchanged" | "judged-by-row" | "no-survivor";

/** A row's accepted edit, or an accepted variant of it, and how the shared tests judge it. */
interface SharedEdit {
  /** The row whose policy, ledger entries and check list apply. */
  readonly id: ElectronMarkModelProducerId;
  /** The row id, or the variant's name. */
  readonly name: string;
  readonly angle: ElectronMarkAngle;
  readonly edit: () => ElectronMarkEditResult;
  readonly expectation: () => RowExpectation;
  readonly ownerDistance: OwnerDistanceRelation;
  /** Whether the fixture holds the shared drawing's lone pair lp (judged by its ledger tests at 90° and 180°). */
  readonly lonePair: boolean;
}

/**
 * Mark fields a row's own operation rewrites on every mark it carries, so they are not the lone pair's
 * to keep: resize scales each mark's frame, and the style preset pins each resolved anchor (which
 * makes it explicit).
 */
const ROW_REWRITTEN_MARK_FIELDS: Readonly<Partial<Record<ElectronMarkModelProducerId, readonly string[]>>> = {
  resize: ["width", "height"], "style-preset": ["atomAssociation"]
};

/** The lone pair's fields a moved link leaves alone: all but its placement, its anchor and the fields its row rewrites. */
function lonePairFields(document: ChemDraftDocument, rewritten: readonly string[]): Record<string, unknown> {
  const skipped = new Set(["anchor", ...rewritten]);
  return Object.fromEntries(Object.entries(markRecordWithoutPlacement(document, "lp")).filter(([key]) => !skipped.has(key)));
}

/**
 * Ledger entry lone-pair-link-moves-on-rotated-molecule at 90° and 180°. The hook reads lp's existing
 * mark and owner record; a missing one fails the hook, so the expected failure never reads a missing
 * record as null. The fields a moved link leaves alone are checked on their own.
 */
function lonePairTests(id: ElectronMarkModelProducerId, name: string, angle: ElectronMarkAngle, edit: () => ElectronMarkEditResult) {
  const label = `${name} | ${angle}°`;
  const rewritten = ROW_REWRITTEN_MARK_FIELDS[id] ?? [];
  const moves = (LONE_PAIR_LINK_MOVES[name] ?? []).includes(angle);
  const pinned = LONE_PAIR_RECORDS[label];
  if (moves && !pinned) throw new TypeError(`${label}: no pinned lone-pair record`);
  let observed: { record: ElectronMarkOwnerRecord; fieldsBefore: Record<string, unknown>; fieldsAfter: Record<string, unknown> } | undefined;
  beforeAll(() => {
    const result = edit();
    const record = ownerTriples(result.after).get(markKey(firstPageOf(result.after).id, "lp"));
    if (!record) throw new TypeError(`${label}: lp has no owner record`);
    observed = { record, fieldsBefore: lonePairFields(result.before, rewritten), fieldsAfter: lonePairFields(result.after, rewritten) };
  });
  const seen = () => {
    if (!observed) throw new TypeError(`${label}: the lone-pair observation was not built`);
    return observed;
  };

  if (LONE_PAIR_PINNED_BY_ROTATE.has(label)) {
    // rotate-rotated-molecule-atoms-leave-marks: the move step pins lp to its stored link A/o, which makes
    // that link explicit (the fixture's lp leaves atomAssociation out). Every other field stays as it was.
    it(`${label} | lp keeps its own fields (all but placement, anchor; atomAssociation becomes explicit, pinning A/o)`, () => {
      expect("atomAssociation" in seen().fieldsBefore).toBe(false);
      expect(seen().fieldsAfter).toStrictEqual({ ...seen().fieldsBefore, atomAssociation: "explicit" });
    });
  } else {
    it(`${label} | lp keeps its own fields (all but placement, anchor${rewritten.length ? ` and the ${rewritten.join(" and ")} this row rewrites on every mark` : ""})`, () => {
      expect(seen().fieldsAfter).toStrictEqual(seen().fieldsBefore);
    });
  }

  if (moves && pinned && LONE_PAIR_PINNED_BY_ROTATE.has(label)) {
    // Used to pin rotate-rotated-molecule-atoms-leave-marks dropping lp's link (UNOWNED) in a proposal the
    // guard refused; the rotate now lands and lp stays owned by and linked to A/o.
    it(`${ROTATE_DEFECT} (lone pair pinned) | ${label} | lp owner and link | keeps the lone pair on O`, () => {
      expect(seen().record).toStrictEqual(pinned);
      expect(pinned).toStrictEqual({ owner: AO, link: AO });
    });
    // Used to be the expected failure (it.fails) of lone-pair-link-moves-on-rotated-molecule for rotate.
    it(`${ROTATE_DEFECT} (lone pair pinned) | ${name} | ${angle}° | lp keeps its stored link to A/o`, () => {
      expect(seen().record.link).toBe(AO);
    });
  } else if (moves && pinned) {
    // Used to pin ledger lone-pair-link-moves-on-rotated-molecule (lp's moved record); the stored link A/o wins.
    it(`${LONE_PAIR_DEFECT} (fixed) | ${label} | lp owner and link | keeps the lone pair on O`, () => {
      expect(seen().record).toStrictEqual(pinned);
    });
    // Used to be the expected failure of lone-pair-link-moves-on-rotated-molecule.
    it(`${LONE_PAIR_DEFECT} (fixed) | ${name} | ${angle}° | lp keeps its stored link to A/o`, () => {
      expect(seen().record.link).toBe(AO);
    });
  } else {
    it(`${label} | lp keeps its stored link to A/o`, () => {
      expect(seen().record.link).toBe(AO);
    });
    it(`${label} | lp stays owned by A/o`, () => {
      expect(seen().record.owner).toBe(AO);
    });
  }
}

/** One carried mark as the hook measures it: its link before and after, and its distance to the drawn atom its link named before. */
interface CarriedMark {
  readonly markId: string;
  readonly linkBefore: AtomLink;
  readonly linkAfter: AtomLink | null;
  readonly distanceBefore: number;
  readonly distanceAfter: number;
  /** After the edit: the distance to the nearest drawn atom other than that owner. */
  readonly nearestOther: number;
  /** After the edit: an atom of another molecule lies within the association radius of the owner. */
  readonly ownerOverlaid: boolean;
}

/** The distance from a mark's center to the nearest drawn atom on the page other than `owner`. */
function nearestOtherAtom(document: ChemDraftDocument, markId: string, owner: AtomLink): number {
  const center = markCenter(markOf(document, markId));
  let nearest = Infinity;
  for (const molecule of moleculesOf(document)) {
    for (const atom of molecule.atoms) {
      if (molecule.id === owner.objectId && atom.id === owner.atomId) continue;
      nearest = Math.min(nearest, pointDistance(center, transformPointForObject(molecule, atom)));
    }
  }
  return nearest;
}

/** True when an atom of another molecule is drawn within the association radius of `owner`. */
function ownerOverlaid(document: ChemDraftDocument, owner: AtomLink): boolean {
  const point = drawnAtom(document, owner.objectId, owner.atomId);
  return moleculesOf(document).some(molecule => molecule.id !== owner.objectId && molecule.atoms.some(atom =>
    pointDistance(point, transformPointForObject(molecule, atom)) < nativeChargeAssociationRadiusPx));
}

/**
 * Strict nearness (a mark drawn strictly nearer its owner than any other drawn atom) holds only on
 * uncrowded fixtures. Crowded by design: the Boc-glycine branch of rotate-parts, whose + sits a full
 * 22 px bond length from its O among branch atoms spaced the same. Crowded by the edit: the marks
 * named here, whose owner the edit lays another molecule over (an atom of it within the association
 * radius of the owner), keyed by "name | angle°"; the test checks that list against the drawing.
 */
const CROWDED_FIXTURES: ReadonlySet<string> = new Set(["rotate-parts"]);
const OWNER_OVERLAID: Readonly<Record<string, readonly string[]>> = { "align | 90°": ["m"] };

/**
 * The surviving atom-linked marks of an "unchanged" row: their stored links, their distances to the
 * drawn atom their link named before the edit, and their strict nearness to it, as separate tests. The
 * distance is measured to the atom the link named before, so a lost link never satisfies a distance.
 */
function carriedMarkTests(shared: SharedEdit, skip: readonly string[]) {
  const { id, name, angle } = shared;
  const label = `${name} | ${angle}°`;
  let carried: readonly CarriedMark[] | undefined;
  beforeAll(() => {
    const result = shared.edit();
    carried = carriedMarkIds(result.before, skip).map(markId => {
      const linkBefore = markAtomLink(markOf(result.before, markId));
      if (!linkBefore) throw new TypeError(`${label}: ${markId} has no link before the edit`);
      const owner = drawnAtom(result.after, linkBefore.objectId, linkBefore.atomId);
      return { markId, linkBefore, linkAfter: markAtomLink(markOf(result.after, markId)) ?? null,
        distanceBefore: linkedAtomDistance(result.before, markId), distanceAfter: pointDistance(markCenter(markOf(result.after, markId)), owner),
        nearestOther: nearestOtherAtom(result.after, markId, linkBefore), ownerOverlaid: ownerOverlaid(result.after, linkBefore) };
    });
    if (carried.length === 0) throw new TypeError(`${label}: no carried atom-linked mark`);
  });
  const seen = () => {
    if (!carried) throw new TypeError(`${label}: the carried marks were not measured`);
    return carried;
  };
  const links = (side: "linkBefore" | "linkAfter") => Object.fromEntries(seen().map(mark => [mark.markId, mark[side]]));

  const linkPinned = LINK_PINNED[label];
  if (linkPinned) {
    // Used to pin rotate-rotated-molecule-atoms-leave-marks dropping lp's link (LINK_PINNED); the move step
    // now pins lp, so every carried mark keeps the stored link it held before the rotate.
    it(`${linkPinned.ledger} (lone pair pinned) | ${label} | carried mark links | m and lp keep A/o`, () => {
      expect(links("linkAfter")).toStrictEqual(linkPinned.links);
    });
    // Used to be an expected failure (it.fails) of rotate-rotated-molecule-atoms-leave-marks.
    it(`${linkPinned.ledger} (lone pair pinned) | ${name} | ${angle}° | surviving atom-linked marks keep their stored links`, () => {
      expect(links("linkAfter")).toStrictEqual(links("linkBefore"));
    });
  } else {
    it(`${label} | surviving atom-linked marks keep their stored links`, () => {
      expect(seen().length).toBeGreaterThan(0);
      expect(links("linkAfter")).toStrictEqual(links("linkBefore"));
    });
  }

  const distanceDefect = DISTANCE_DEFECTS[label];
  if (distanceDefect) {
    // Ledger rotate-rotated-molecule-atoms-leave-marks, flip-rotated-molecule-atoms-leave-marks or
    // flip-bond-rotated-molecule-pair-drifts, as DISTANCE_DEFECTS names it: today's distance from each
    // carried mark to the drawn atom its link named before the edit. This pin is removed when that
    // defect is fixed.
    it(`${distanceDefect.ledger} | ${label} | carried mark distances to their drawn owners | ${STAGE_TO_BE_ASSIGNED} defect, pinned`, () => {
      expect(seen().map(mark => mark.markId)).toStrictEqual(Object.keys(distanceDefect.distances));
      for (const mark of seen()) expectClose(mark.distanceAfter, distanceDefect.distances[mark.markId]!, `${mark.markId} owner distance`, PINNED);
    });
    it.fails(`${distanceDefect.ledger} | ${name} | ${STAGE_TO_BE_ASSIGNED} | ${angle}° | surviving atom-linked marks keep their distance to their drawn owners`, () => {
      expect(Math.max(...seen().map(mark => Math.abs(mark.distanceAfter - mark.distanceBefore)))).toBeLessThanOrEqual(EXACT);
    });
  } else {
    it(`${label} | surviving atom-linked marks keep their distance to their drawn owners`, () => {
      expect(seen().length).toBeGreaterThan(0);
      for (const mark of seen()) expectClose(mark.distanceAfter, mark.distanceBefore, `${mark.markId} owner distance`);
    });
    if (!CROWDED_FIXTURES.has(name)) {
      registers(id, "near-owner");
      it(`${label} | surviving atom-linked marks are drawn strictly nearer their owners than any other atom`, () => {
        expect(seen().filter(mark => mark.ownerOverlaid).map(mark => mark.markId)).toStrictEqual(OWNER_OVERLAID[label] ?? []);
        for (const mark of seen().filter(candidate => !candidate.ownerOverlaid)) {
          expect(mark.distanceAfter, `${mark.markId} owner vs nearest other atom`).toBeLessThan(mark.nearestOther);
        }
      });
    }
  }
}

/** The shared tests of an accepted edit: policy, chemistry, owners, the lone-pair ledger, carried marks and the round trip. */
function sharedEditTests(shared: SharedEdit) {
  const { id, name, angle, edit, expectation } = shared;
  const label = `${name} | ${angle}°`;
  const elsewhere = shared.lonePair && (angle === 90 || angle === 180) ? ["lp"] : [];
  registers(id, "commit-guard", "object-ids", "live-links", "literal-sums", "base-charge", "graph", "identity", "owners", "save-reopen");
  let trip: RoundTrip | undefined;
  beforeAll(() => { trip = saveReopenAndInsertText(edit().after); });

  it(`${label} | commits under its own policy`, () => {
    const result = edit();
    expect(result.policy).toStrictEqual(EXPECTED_POLICY[id](result));
    if (NO_INDEPENDENT_IDS.has(id)) expect("independentlyMovedMarkIds" in result.policy).toBe(false);
  });

  if (ROTATE_LANDS_WITH_LONE_PAIR.has(label)) {
    // Used to expect the commit guard to refuse this rotate for dropping O's lone pair
    // (rotate-rotated-molecule-atoms-leave-marks); the move step now pins lp to A/o and the rotate lands.
    it(`${ROTATE_DEFECT} (lone pair pinned) | ${label} | the rotate lands: O keeps its lone pair and every atom keeps its charge, radicals and lone pairs`, async () => {
      // A fresh rotate of the row's fixture, with a snapshot of that fixture taken BEFORE the rotate runs.
      const fixture = modelProducer(id).fixture(angle);
      const snapshot = structuredClone(fixture);
      const result = editOf(await runElectronMarkProducer(id, { angle, fixture }));
      expect(result.before).toStrictEqual(snapshot);
      // No refusal: the commit lands, and what lands is the proposed document.
      expect(editGuardRefusals(result)).toStrictEqual([]);
      const committed = result.after;
      expect(committed).not.toStrictEqual(snapshot);
      // O holds one lone pair (lp) before and after; A/o keeps its stored -1, m and lp keep their stored link A/o.
      expect(lonePairsOnO(snapshot)).toBe(1);
      expect(lonePairsOnO(committed)).toBe(1);
      expect(moleculeOf(committed, "A").atoms.find(atom => atom.id === "o")?.formalCharge).toBe(-1);
      expect(markAtomLink(markOf(committed, "m"))).toStrictEqual({ objectId: "A", atomId: "o" });
      expect(markAtomLink(markOf(committed, "lp"))).toStrictEqual({ objectId: "A", atomId: "o" });
      // Every atom's stored charge, mark charge, mark radicals and lone-pair count is the snapshot's.
      // Where lp is drawn is not judged here: it may sit off O, as m does (the known 1.3 geometry defect).
      expect(atomElectronCounts(snapshot)["A/o"]).toMatchObject({ formalCharge: -1, lonePairs: 1 });
      expect(atomElectronCounts(committed)).toStrictEqual(atomElectronCounts(snapshot));
      // The row's chemistry checks on what lands, against the snapshot.
      expectEditChemistry({ ...result, before: snapshot }, rdkit, expectation());
    });
  } else {
    it(`${label} | commit guard, literal links, base charges and chemistry`, () => {
      expectEditChemistry(edit(), rdkit, expectation());
    });
  }

  const ownerPinned = OWNER_PINNED[label];
  if (ownerPinned) {
    let owners: { actual: ReadonlyMap<string, ElectronMarkOwnerRecord>; expected: ReadonlyMap<string, ElectronMarkOwnerRecord> } | undefined;
    beforeAll(() => {
      const result = edit();
      owners = { actual: ownerTriples(result.after), expected: expectation().owners ?? ownerTriples(result.before) };
    });
    const seen = () => {
      if (!owners) throw new TypeError(`${label}: the owner observation was not built`);
      return owners;
    };
    // Used to pin rotate-rotated-molecule-atoms-leave-marks leaving lp UNOWNED (OWNER_PINNED); the move step
    // now pins lp, so every mark keeps the owner and stored link it had before the rotate.
    it(`${ownerPinned.ledger} (lone pair pinned) | ${label} | owners and stored links | m and lp stay on A/o`, () => {
      expect(seen().actual).toStrictEqual(ownerPinned.owners);
    });
    // Used to be an expected failure (it.fails) of rotate-rotated-molecule-atoms-leave-marks.
    it(`${ownerPinned.ledger} (lone pair pinned) | ${name} | ${angle}° | owners and stored links match the drawing before the rotate`, () => {
      expect(seen().actual).toStrictEqual(seen().expected);
    });
  } else {
    it(`${label} | owners and stored links`, () => {
      expectEditOwners(edit(), { owners: expectation().owners, ownersJudgedElsewhere: elsewhere });
    });
  }

  if (elsewhere.length > 0) lonePairTests(id, name, angle, edit);
  if (shared.ownerDistance === "unchanged") carriedMarkTests(shared, elsewhere);

  roundTripTests(label, () => {
    if (!trip) throw new TypeError("The round trip did not run");
    return trip;
  }, () => edit().after);
}

/** The shared tests of a row's own accepted edit at one angle. */
function sharedRowTests(id: ElectronMarkModelProducerId, angle: ElectronMarkAngle, expectation: () => RowExpectation,
  ownerDistance: OwnerDistanceRelation) {
  sharedEditTests({ id, name: id, angle, edit: () => editAt(id, angle), expectation, ownerDistance,
    lonePair: LONE_PAIR_ROWS.has(id) });
}

/** The shared tests of an accepted variant of a row, built by the describe's own hook. */
function variantEditTests(shared: Omit<SharedEdit, "edit"> & { readonly edit: () => ElectronMarkEditResult | undefined }) {
  sharedEditTests({ ...shared, edit: () => {
    const result = shared.edit();
    if (!result) throw new TypeError(`${shared.name} | ${shared.angle}° did not run`);
    return result;
  } });
}

// =============================================================================================
// Expected failures first: the three marks-one-ownership-rule 1.3 rows
// =============================================================================================

describe("marks-one-ownership-rule 1.3: resize", () => {
  registers("resize", "row-geometry");
  for (const angle of ELECTRON_MARK_ANGLES) {
    let observation: { centerBefore: Point; centerAfter: Point; distanceAfter: number; bondBefore: number; bondAfter: number } | undefined;
    beforeAll(() => {
      const result = editAt("resize", angle);
      observation = {
        centerBefore: markCenter(markOf(result.before, "m")), centerAfter: markCenter(markOf(result.after, "m")),
        distanceAfter: linkedAtomDistance(result.after, "m"),
        bondBefore: pointDistance(drawnAtom(result.before, "A", "c"), drawnAtom(result.before, "A", "o")),
        bondAfter: pointDistance(drawnAtom(result.after, "A", "c"), drawnAtom(result.after, "A", "o"))
      };
    });
    const seen = () => {
      if (!observation) throw new TypeError("The resize observation was not built");
      return observation;
    };

    it(`resize | ${angle}° | the fixture's mark sits √45 px from drawn O (offset (6,3) turned by the angle)`, () => {
      expectClose(linkedAtomDistance(editAt("resize", angle).before, "m"), SQRT45, "m before");
    });

    it(`resize | ${angle}° | A grows 1.5× about (130,140) in drawn space`, () => {
      const result = editAt("resize", angle);
      expectClose(seen().bondBefore, 40, "drawn C–O before");
      expectClose(seen().bondAfter, 40 * RESIZE_SCALE, "drawn C–O after");
      expect(moleculeFrame(moleculeOf(result.after, "A"))).not.toStrictEqual(moleculeFrame(moleculeOf(result.before, "A")));
      drawnAtoms(result.before, "A").forEach((point, index) =>
        expectPoint(drawnAtoms(result.after, "A")[index]!, scaledAbout(point, TRANSFORM_PIVOT, RESIZE_SCALE), `A atom ${index}`));
      expectMovedBy(result.before, result.after, ["B", "free"], { x: 0, y: 0 }, "stationary");
    });

    it(`resize | ${angle}° | m stays owned by A/o`, () => {
      expect(ownerTriples(editAt("resize", angle).after).get(markKey("p", "m"))).toStrictEqual({ owner: AO, link: AO });
    });

    // The 1.3 flip removes this temporary defect pin: today the whole-object resize scales the mark's offset.
    it(`marks-one-ownership-rule | resize | ${angle}° | 1.3 defect, pinned`, () => {
      expectPoint(seen().centerAfter, scaledAbout(seen().centerBefore, TRANSFORM_PIVOT, RESIZE_SCALE), "m center");
      expectClose(seen().distanceAfter, RESIZE_SCALE * SQRT45, "m owner distance");
    });

    it.fails(`marks-one-ownership-rule | resize | flip 1.3 | ${angle}°`, () => {
      expect(Math.abs(seen().distanceAfter - SQRT45)).toBeLessThanOrEqual(EXACT);
    });

    sharedRowTests("resize", angle, () => ({ smiles: DRAWING_SMILES }), "judged-by-row");
  }
});

/** The label-clearance radius clearScaledElectronMarksOfLabels derives from a bond length: max(25.3, bond × 1.15) × 0.95. */
const styleClearanceRadius = (bondLength: number) => Math.max(25.3, bondLength * 1.15) * 0.95;

/**
 * The scaled candidate planPageStyleUpdates computes, and clearScaledElectronMarksOfLabels' correction
 * of it, with the correct radius (from the new bond) and with the competing radius a planner reading
 * the unscaled molecule would use (the same formula on the 40 px bond before the preset), on the same
 * scaled page.
 */
function styleExpectation(result: ElectronMarkEditResult) {
  const A0 = moleculeOf(result.before, "A"), A1 = moleculeOf(result.next, "A");
  const measuredBefore = pointDistance(atomPoint(A0, "c"), atomPoint(A0, "o"));
  const scale = STYLE_TARGET_BOND_LENGTH / measuredBefore;
  const newBondLength = pointDistance(transformPointForObject(A1, atomById(A1, "c")), transformPointForObject(A1, atomById(A1, "o")));
  const styleBondLength = nativeDrawingStyleFromObjectStyle(A1.style).bondLengthPx;
  const radius = styleClearanceRadius(newBondLength);
  const competingRadius = styleClearanceRadius(measuredBefore);
  const rawOwners = nativeElectronMarkAssignments(firstPageOf(result.before)).anchorByMarkId;
  const candidates = new Map<string, ElectronMarkObject>();
  for (const mark of marksOf(result.before)) {
    const owner = rawOwners.get(mark.id);
    if (!owner || owner.objectId !== "A") continue;
    const previous = transformPointForObject(A0, atomById(A0, owner.atomId));
    const nextPosition = transformPointForObject(A1, atomById(A1, owner.atomId));
    const center = markCenter(mark);
    const candidate = { x: nextPosition.x + (center.x - previous.x) * scale, y: nextPosition.y + (center.y - previous.y) * scale };
    candidates.set(mark.id, { ...mark, x: candidate.x - mark.width / 2, y: candidate.y - mark.height / 2,
      anchor: { kind: "atom", objectId: "A", atomId: owner.atomId } });
  }
  const labelBoxes = moleculeLayoutLabelBoxes(A1);
  const pageWith = (marks: ReadonlyMap<string, ElectronMarkObject>) => {
    const page = firstPageOf(result.next);
    const objects: DocumentObject[] = page.objects.map(object => marks.get(object.id) ?? object);
    return { ...page, objects };
  };
  const owners = (marks: ReadonlyMap<string, ElectronMarkObject>) => new Map([...nativeElectronMarkAssignments(pageWith(marks)).anchorByMarkId]
    .map(([markId, owner]) => [markId, JSON.stringify(owner ?? null)] as const));
  const candidateOwners = owners(candidates);
  /** Where m lands when the candidates are cleared of the labels with `clearance` as the radius. */
  const placed = (clearance: number) => {
    const corrected = new Map<string, ElectronMarkObject>();
    for (const [markId, candidate] of candidates) {
      const atomId = markAtomLink(candidate)?.atomId;
      const cleared = atomId === undefined ? undefined : electronMarkCentreClearOfAtomLabel(A1, atomId, candidate, clearance, { labelBoxes });
      corrected.set(markId, cleared ? { ...candidate, x: cleared.x - candidate.width / 2, y: cleared.y - candidate.height / 2 } : candidate);
    }
    const correctedOwners = owners(corrected);
    const ownersPreserved = [...candidateOwners].every(([markId, owner]) => correctedOwners.get(markId) === owner);
    const m = (ownersPreserved ? corrected : candidates).get("m");
    if (!m) throw new TypeError("m has no style candidate");
    return { ownersPreserved, center: markCenter(m) };
  };
  const correct = placed(radius), competing = placed(competingRadius);
  return { measuredBefore, scale, newBondLength, styleBondLength, radius, competingRadius,
    ownersPreserved: correct.ownersPreserved, expectedCenter: correct.center, competingCenter: competing.center };
}

/**
 * Angles whose current label-clearance radius cannot be established: there the correct radius
 * (the 24.035 px cap) and the competing one (43.7 px from the 40 px bond) both exceed the label
 * exit, so the helper's cap never binds and both place m alike.
 */
const STYLE_RADIUS_UNSURE: readonly ElectronMarkAngle[] = [0, 37, 90, 180];

describe("marks-one-ownership-rule 1.3: style-preset", () => {
  registers("style-preset", "row-geometry");
  for (const angle of ELECTRON_MARK_ANGLES) {
    let observation: (ReturnType<typeof styleExpectation> & { centerBefore: Point; centerNext: Point; centerAfter: Point;
      distanceAfter: number }) | undefined;
    beforeAll(() => {
      const result = editAt("style-preset", angle);
      observation = { ...styleExpectation(result), centerBefore: markCenter(markOf(result.before, "m")),
        centerNext: markCenter(markOf(result.next, "m")), centerAfter: markCenter(markOf(result.after, "m")),
        distanceAfter: linkedAtomDistance(result.after, "m") };
    });
    const seen = () => {
      if (!observation) throw new TypeError("The style observation was not built");
      return observation;
    };

    it(`style-preset | ${angle}° | the RSC journal-style preset sets A's bonds to 12.2 × 4 / 3 page units and moves m`, () => {
      const result = editAt("style-preset", angle);
      expectClose(seen().measuredBefore, 40, "measured C–O before");
      expectClose(seen().newBondLength, STYLE_TARGET_BOND_LENGTH, "drawn C–O after", 1e-9);
      expectClose(pointDistance(drawnAtom(result.after, "A", "c"), drawnAtom(result.after, "A", "o")), STYLE_TARGET_BOND_LENGTH,
        "committed C–O", 1e-9);
      expect(moleculeOf(result.after, "A").atoms).not.toStrictEqual(moleculeOf(result.before, "A").atoms);
      expect(pointDistance(seen().centerAfter, seen().centerBefore)).toBeGreaterThan(0);
      expect(ownerTriples(result.after).get(markKey("p", "m"))).toStrictEqual({ owner: AO, link: AO });
    });

    it(`style-preset | ${angle}° | the angle is unsure exactly when the correct and the competing radius place m alike`, () => {
      expect(STYLE_RADIUS_UNSURE.includes(angle)).toBe(pointDistance(seen().expectedCenter, seen().competingCenter) <= EXACT);
    });

    if (!STYLE_RADIUS_UNSURE.includes(angle)) {
      it(`style-preset | ${angle}° | the label-clearance radius is max(25.3, new bond × 1.15) × 0.95 from the scaled style`, () => {
        expectClose(seen().styleBondLength, seen().newBondLength, "style bond length", 1e-9);
        expectClose(Math.max(nativeChargeAssociationRadiusPx, seen().styleBondLength * 1.15) * 0.95, seen().radius, "radius", 1e-12);
      });

      it(`style-preset | ${angle}° | m sits where the correct radius places it, not where the competing radius would`, () => {
        expectPoint(seen().centerAfter, seen().expectedCenter, "committed m center");
        expect(pointDistance(seen().centerAfter, seen().competingCenter)).toBeGreaterThan(EXACT);
      });
    }

    // The 1.3 flip removes this temporary defect pin: today the preset scales m's offset, then clears it of O's label.
    it(`marks-one-ownership-rule | style-preset | ${angle}° | 1.3 defect, pinned`, () => {
      expectPoint(seen().centerNext, seen().expectedCenter, "planned m center");
      expectPoint(seen().centerAfter, seen().expectedCenter, "committed m center");
    });

    it.fails(`marks-one-ownership-rule | style-preset | flip 1.3 | ${angle}°`, () => {
      expect(Math.abs(seen().distanceAfter - SQRT45)).toBeLessThanOrEqual(EXACT);
    });

    sharedRowTests("style-preset", angle, () => ({ smiles: DRAWING_SMILES }), "judged-by-row");
  }
});

/** The shortest distance from `point` to the segment from `a` to `b`. */
function segmentDistance(point: Point, a: Point, b: Point): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy)));
  return pointDistance(point, { x: a.x + t * dx, y: a.y + t * dy });
}

describe("marks-one-ownership-rule 1.3: stationary-redraw", () => {
  registers("stationary-redraw", "row-geometry");
  const unturned = electronMarkDropFixture({ kind: "charge", charge: 1 }).document;
  for (const angle of ELECTRON_MARK_ANGLES) {
    let observation: { signId: string; nBefore: Point; nNext: Point; atom8Before: Point; atom8Next: Point; expectedAtom8: Point;
      centerBefore: Point; centerNext: Point; centerAfter: Point; clearance: number } | undefined;
    beforeAll(() => {
      const result = editAt("stationary-redraw", angle);
      const sign = marksOf(result.before)[0];
      if (!sign) throw new TypeError("The stationary fixture has no sign");
      const nBefore = drawnAtoms(result.before, BOC.moleculeId)[STATIONARY.nitrogenIndex]!;
      const nNext = drawnAtoms(result.next, BOC.moleculeId)[STATIONARY.nitrogenIndex]!;
      const atom8Next = drawnAtoms(result.next, BOC.moleculeId)[STATIONARY.neighborIndex]!;
      const centerBefore = workflow.nativeChargeMarkCenter(sign);
      const length = pointDistance(centerBefore, nBefore);
      const d = { x: (centerBefore.x - nBefore.x) / length, y: (centerBefore.y - nBefore.y) / length };
      const centerNext = markCenter(markOf(result.next, sign.id));
      observation = {
        signId: sign.id, nBefore, nNext, atom8Before: drawnAtoms(result.before, BOC.moleculeId)[STATIONARY.neighborIndex]!, atom8Next,
        expectedAtom8: { x: nBefore.x + STATIONARY.redrawLength * d.x, y: nBefore.y + STATIONARY.redrawLength * d.y },
        centerBefore, centerNext, centerAfter: markCenter(markOf(result.after, sign.id)),
        clearance: segmentDistance(centerNext, nNext, atom8Next)
      };
    });
    const seen = () => {
      if (!observation) throw new TypeError("The stationary observation was not built");
      return observation;
    };

    it(`stationary-redraw | ${angle}° | the fixture is the unturned one turned rigidly about N, its sign linked explicitly`, () => {
      const before = editAt("stationary-redraw", angle).before;
      const unturnedMolecule = moleculeOf(unturned, BOC.moleculeId), molecule = moleculeOf(before, BOC.moleculeId);
      expect(molecule.atoms).toStrictEqual(unturnedMolecule.atoms);
      // Frame recipe: unchanged at 0°; at a stored turn, the same size centered on N (a turn rotates about the frame center).
      expect({ x: molecule.x, y: molecule.y, ...moleculeFrame(molecule) }).toStrictEqual(angle === 0
        ? { x: unturnedMolecule.x, y: unturnedMolecule.y, ...moleculeFrame(unturnedMolecule) }
        : { x: STATIONARY.nitrogen.x - unturnedMolecule.width / 2, y: STATIONARY.nitrogen.y - unturnedMolecule.height / 2,
          width: unturnedMolecule.width, height: unturnedMolecule.height, rotation: angle });
      if (angle === 0) expect(molecule).toStrictEqual(unturnedMolecule);
      expect(atomPoint(molecule, molecule.atoms[STATIONARY.nitrogenIndex]!.id)).toStrictEqual(STATIONARY.nitrogen);
      expect(atomPoint(molecule, molecule.atoms[STATIONARY.neighborIndex]!.id)).toStrictEqual(STATIONARY.neighbor);
      expectPoint(seen().nBefore, STATIONARY.nitrogen, "drawn N");
      const unturnedSign = marksOf(unturned)[0];
      if (!unturnedSign) throw new TypeError("The unturned fixture has no sign");
      expectPoint(seen().centerBefore, turnPoint(markCenter(unturnedSign), STATIONARY.nitrogen, angle), "sign turned about N");
      const sign = markOf(before, seen().signId);
      expect({ anchor: sign.anchor, atomAssociation: sign.atomAssociation }).toStrictEqual({
        anchor: { kind: "atom", objectId: BOC.moleculeId, atomId: molecule.atoms[STATIONARY.nitrogenIndex]!.id },
        atomAssociation: "explicit"
      });
    });

    it(`stationary-redraw | ${angle}° | atom 8 moves to N + 40 px toward the sign while N, the other atoms and the frame stay`, () => {
      expect(pointDistance(seen().atom8Next, seen().atom8Before)).toBeGreaterThan(0);
      expectPoint(seen().atom8Next, seen().expectedAtom8, "drawn atom 8", 1e-9);
      expectPoint(seen().nNext, seen().nBefore, "drawn N");
      const result = editAt("stationary-redraw", angle);
      const before = moleculeOf(result.before, BOC.moleculeId), next = moleculeOf(result.next, BOC.moleculeId);
      expect({ x: next.x, y: next.y, ...moleculeFrame(next) }).toStrictEqual({ x: before.x, y: before.y, ...moleculeFrame(before) });
      next.atoms.forEach((atom, index) => {
        if (index !== STATIONARY.neighborIndex) expect(atom, `atom ${index}`).toStrictEqual(before.atoms[index]);
      });
    });

    it(`stationary-redraw | ${angle}° | the carried sign moves and clears the new N–atom-8 bond`, () => {
      expect(pointDistance(seen().centerNext, seen().centerBefore)).toBeGreaterThan(0);
      expect(seen().clearance).toBeGreaterThan(0);
    });

    it(`stationary-redraw | ${angle}° | the sign stays owned by N`, () => {
      const result = editAt("stationary-redraw", angle);
      const pageId = firstPageOf(result.after).id;
      const n = ownerTriple(pageId, BOC.moleculeId, moleculeOf(result.before, BOC.moleculeId).atoms[STATIONARY.nitrogenIndex]!.id);
      expect(ownerTriples(result.after).get(markKey(pageId, seen().signId))).toStrictEqual({ owner: n, link: n });
    });

    // The 1.3 flip removes this temporary defect pin: today the preserving follow pass puts the sign back.
    it(`marks-one-ownership-rule | stationary-redraw | ${angle}° | 1.3 defect, pinned`, () => {
      expectPoint(seen().centerAfter, seen().centerBefore, "committed sign center");
    });

    it.fails(`marks-one-ownership-rule | stationary-redraw | flip 1.3 | ${angle}°`, () => {
      expect(pointDistance(seen().centerAfter, seen().centerNext)).toBeLessThanOrEqual(EXACT);
    });

    sharedRowTests("stationary-redraw", angle, () => ({ smiles: { [BOC.moleculeId]: BOC_CHARGED_SMILES } }), "judged-by-row");
  }
});

// =============================================================================================
// The registry
// =============================================================================================

describe("ELECTRON_MARK_PRODUCERS", () => {
  it("names every producer id once, keyed by its own id: 25 model, 18 payload and 19 mounted entries", () => {
    const ids = [...ELECTRON_MARK_MODEL_IDS, ...ELECTRON_MARK_PAYLOAD_IDS, ...ELECTRON_MARK_MOUNTED_IDS];
    expect([ELECTRON_MARK_MODEL_IDS.length, ELECTRON_MARK_PAYLOAD_IDS.length, ELECTRON_MARK_MOUNTED_IDS.length]).toStrictEqual([25, 18, 19]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(Object.keys(ELECTRON_MARK_PRODUCERS).sort()).toStrictEqual([...ids].sort());
    expect(Object.isFrozen(ELECTRON_MARK_PRODUCERS)).toBe(true);
    for (const id of ids) expect(ELECTRON_MARK_PRODUCERS[id].id).toBe(id);
  });

  it("declares a harness, a boundary, a check list, result kinds and a driver for every entry", () => {
    const families = { model: ELECTRON_MARK_MODEL_IDS, payload: ELECTRON_MARK_PAYLOAD_IDS, mounted: ELECTRON_MARK_MOUNTED_IDS };
    for (const [family, ids] of Object.entries(families)) {
      for (const id of ids) {
        const producer = ELECTRON_MARK_PRODUCERS[id];
        expect(producer.family, id).toBe(family);
        expect(producer.harness, id).toBe(family === "mounted" ? "mounted" : "model");
        expect(["policy", "independent"], id).toContain(producer.boundary.kind);
        expect(producer.checks.length, id).toBeGreaterThan(0);
        expect(producer.results.length, id).toBeGreaterThan(0);
        expect(typeof producer.driver, id).toBe("function");
      }
    }
  });

  it("every entry declares only checks one of its declared result kinds carries", () => {
    for (const id of [...ELECTRON_MARK_MODEL_IDS, ...ELECTRON_MARK_PAYLOAD_IDS, ...ELECTRON_MARK_MOUNTED_IDS]) {
      const producer = ELECTRON_MARK_PRODUCERS[id];
      expect(new Set(producer.checks).size, `${id} lists a check twice`).toBe(producer.checks.length);
      for (const check of producer.checks) {
        expect(ELECTRON_MARK_CHECK_RESULTS[check].some(kind => producer.results.includes(kind)), `${id}: ${check}`).toBe(true);
      }
    }
  });

  it("every model row declares exactly the checks this suite runs for it", () => {
    for (const id of ELECTRON_MARK_MODEL_IDS) {
      expect([...(registeredChecks.get(id) ?? [])].sort(), id).toStrictEqual([...modelProducer(id).checks].sort());
    }
  });

  it("the model suite ran exactly its 25 model rows at 0°, 37°, 90° and 180°", () => {
    expect([...results.keys()]).toStrictEqual(ELECTRON_MARK_MODEL_IDS.flatMap(id => ELECTRON_MARK_ANGLES.map(angle => resultKey(id, angle))));
    for (const id of ELECTRON_MARK_MODEL_IDS) expect(modelProducer(id).family).toBe("model");
  });

  it("a delegated entry fails without its suite's callback", async () => {
    const fixture = electronMarkDrawing(0);
    await expect(runElectronMarkProducer("duplicate", { angle: 0, fixture })).rejects.toThrow("No payload callback for producer duplicate");
    await expect(runElectronMarkProducer("spin", { angle: 0, fixture, payload: {} })).rejects.toThrow("No mounted callback for producer spin");
  });

  it("a missing driver, a wrong kind, a wrong harness or an empty observation fails", async () => {
    const fixture = electronMarkDrawing(0);
    const changed = commitModelEdit("move A", fixture, workflow.moveDocumentObject(fixture, "A", { x: 190, y: 210 }), PRESERVE_CHEMISTRY);
    const unchanged = commitModelEdit("nothing", fixture, fixture, PRESERVE_CHEMISTRY);
    const callbacks = (result: ElectronMarkProducerResult): ElectronMarkPayloadCallbacks => ({ duplicate: async () => result });
    await expect(runElectronMarkProducer("place-atom", { angle: 0, fixture }, {})).rejects.toThrow("No driver for producer place-atom");
    await expect(runElectronMarkProducer("duplicate", { angle: 0, fixture, payload: callbacks(changed) })).resolves.toBe(changed);
    await expect(runElectronMarkProducer("duplicate", { angle: 0, fixture, payload: callbacks({
      kind: "payload", harness: "model", action: "copy", source: fixture, payload: "contents" }) })).rejects.toThrow("undeclared result kind payload");
    await expect(runElectronMarkProducer("duplicate", { angle: 0, fixture, payload: callbacks({ ...changed, harness: "mounted" }) }))
      .rejects.toThrow("harness mounted differs from model");
    await expect(runElectronMarkProducer("duplicate", { angle: 0, fixture, payload: callbacks(unchanged) }))
      .rejects.toThrow("empty edit observation");
  });

  it("a cloned identical drawing, an empty payload, an empty output or an empty frame is not an observation", async () => {
    const fixture = electronMarkDrawing(0);
    const clone = commitModelEdit("clone", fixture, structuredClone(fixture), PRESERVE_CHEMISTRY);
    expect(clone.next).not.toBe(clone.before);
    await expect(runElectronMarkProducer("duplicate", { angle: 0, fixture, payload: { duplicate: async () => clone } }))
      .rejects.toThrow("empty edit observation");
    // A clone that changes only diagnostic metadata (a page compatibility warning) is not an edit either.
    const warnedClone = structuredClone(fixture);
    const warned: ChemDraftDocument = { ...warnedClone, pages: warnedClone.pages.map(page => ({ ...page,
      compatibility: { warnings: [{ code: "contract-diagnostic", message: "Diagnostic metadata only." }], unknown: {} } })) };
    expect(warned.pages).not.toStrictEqual(fixture.pages);
    const metadataOnly = commitModelEdit("metadata only", fixture, warned, PRESERVE_CHEMISTRY);
    expect(metadataOnly.next.pages).not.toStrictEqual(metadataOnly.before.pages);
    await expect(runElectronMarkProducer("duplicate", { angle: 0, fixture, payload: { duplicate: async () => metadataOnly } }))
      .rejects.toThrow("empty edit observation");
    const payload = (result: Partial<Pick<ElectronMarkPayloadResult, "payload" | "output">>): ElectronMarkPayloadCallbacks =>
      ({ "copy-whole": async () => ({ kind: "payload", harness: "model", action: "copy", source: fixture, ...result }) });
    await expect(runElectronMarkProducer("copy-whole", { angle: 0, fixture, payload: payload({ payload: "contents" }) }))
      .resolves.toMatchObject({ kind: "payload", payload: "contents" });
    await expect(runElectronMarkProducer("copy-whole", { angle: 0, fixture, payload: payload({ payload: "" }) }))
      .rejects.toThrow("empty payload observation");
    await expect(runElectronMarkProducer("copy-whole", { angle: 0, fixture, payload: payload({ payload: new Uint8Array(0) }) }))
      .rejects.toThrow("empty payload observation");
    await expect(runElectronMarkProducer("copy-whole", { angle: 0, fixture, payload: payload({ payload: "", output: fixture }) }))
      .rejects.toThrow("empty payload observation");
    await expect(runElectronMarkProducer("copy-whole", { angle: 0, fixture, payload: payload({ output: emptyDrawing() }) }))
      .rejects.toThrow("empty payload observation");
    const frames = (painted: readonly ChemDraftDocument[]): ElectronMarkMountedCallbacks =>
      ({ "live-preview": async () => ({ kind: "preview", harness: "mounted", action: "drag", frames: painted }) });
    await expect(runElectronMarkProducer("live-preview", { angle: 0, fixture, mounted: frames([fixture]) }))
      .resolves.toMatchObject({ kind: "preview" });
    await expect(runElectronMarkProducer("live-preview", { angle: 0, fixture, mounted: frames([]) }))
      .rejects.toThrow("empty preview observation");
    await expect(runElectronMarkProducer("live-preview", { angle: 0, fixture, mounted: frames([fixture, emptyDrawing()]) }))
      .rejects.toThrow("empty preview observation");
  });
});

/** A document whose one page draws nothing. */
function emptyDrawing(): ChemDraftDocument {
  return createEmptyDocument({ pageId: "p", now: new Date("2026-01-01T00:00:00.000Z") });
}

// =============================================================================================
// Placement and mark moves
// =============================================================================================

/** The one mark an edit added, failing unless there is exactly one. */
function addedMark(result: ElectronMarkEditResult): ElectronMarkObject {
  const known = new Set(pageObjects(result.before).map(object => object.id));
  const added = marksOf(result.after).filter(mark => !known.has(mark.id));
  const [mark] = added;
  if (added.length !== 1 || !mark) throw new TypeError(`${result.action} added ${added.length} marks`);
  return mark;
}

/** A placement's expected owners and ids: the owners before, and the placed mark owned by and linked to A/o. */
function placedOnOxygen(result: ElectronMarkEditResult) {
  const mark = addedMark(result);
  const owners = new Map(ownerTriples(result.before));
  owners.set(markKey("p", mark.id), { owner: AO, link: AO });
  return { owners, objectIds: [...pageObjects(result.before).map(object => object.id), mark.id] };
}

describe("place-atom / place-point", () => {
  registers("place-atom", "row-geometry");
  registers("place-point", "row-geometry");
  for (const angle of ELECTRON_MARK_ANGLES) {
    let observed: { placed: ElectronMarkObject; pair: ElectronMarkEditResult; dot: ElectronMarkEditResult;
      placedPair: ElectronMarkObject; placedDot: ElectronMarkObject } | undefined;
    beforeAll(() => {
      const pair = placeOnOxygen(unmarkedOxygenDrawing(angle), { kind: "lone-pair" });
      const dot = placeOnOxygen(unmarkedOxygenDrawing(angle), { kind: "radical-dot" });
      observed = { placed: addedMark(editAt("place-atom", angle)), pair, dot, placedPair: addedMark(pair), placedDot: addedMark(dot) };
    });
    const seen = () => {
      if (!observed) throw new TypeError("The placements did not run");
      return observed;
    };
    const lonePairSurvives = lonePairJudgedElsewhere("place-atom", angle) ? "no-survivor" : "unchanged";

    it(`place-atom | ${angle}° | −1 lands on O of the unmarked C–O as one new selected mark`, () => {
      const result = editAt("place-atom", angle);
      expect(regeneratedIdentity(rdkit, moleculeOf(result.before, "A"))).toStrictEqual(smilesIdentity(rdkit, "CO"));
      expect(marksOf(result.after).length).toBe(marksOf(result.before).length + 1);
      const { placed: mark } = seen();
      expect(result.after.selection.objectIds).toStrictEqual([mark.id]);
      expect({ markKind: mark.markKind, charge: mark.charge, link: markAtomLink(mark) })
        .toStrictEqual({ markKind: "charge", charge: -1, link: { objectId: "A", atomId: "o" } });
      const oxygen = atomById(moleculeOf(result.after, "A"), "o");
      expect({ formalCharge: oxygen.formalCharge, markCharge: oxygen.markCharge }).toStrictEqual({ formalCharge: -1, markCharge: -1 });
      expect(linkedAtomDistance(result.after, mark.id)).toBeLessThan(nativeChargeAssociationRadiusPx);
    });

    // The edited C–O: its stable graph is compared on its own, apart from the intended −1 on O.
    sharedRowTests("place-atom", angle, () => ({
      smiles: DRAWING_SMILES, unchangedGraphs: ["B"], stableGraphs: ["A", "B"],
      atomChanges: { A: { o: { formalCharge: -1, markCharge: -1, markRadicals: 0 } } }, ...placedOnOxygen(editAt("place-atom", angle))
    }), lonePairSurvives);

    variantEditTests({ id: "place-atom", name: "place-atom lone pair", angle, edit: () => observed?.pair,
      expectation: () => ({ smiles: { A: "CO", B: "CC" }, stableGraphs: ["A", "B"], ...placedOnOxygen(seen().pair) }),
      ownerDistance: lonePairSurvives, lonePair: true });
    variantEditTests({ id: "place-atom", name: "place-atom dot", angle, edit: () => observed?.dot,
      expectation: () => ({ smiles: { A: "C[O]", B: "CC" }, unchangedGraphs: ["B"], stableGraphs: ["A", "B"],
        atomChanges: { A: { o: { formalCharge: 0, markCharge: 0, markRadicals: 1 } } }, ...placedOnOxygen(seen().dot) }),
      ownerDistance: lonePairSurvives, lonePair: true });

    it(`place-atom | ${angle}° | a lone pair placed on O is explicit and linked to O`, () => {
      const { pair: result } = seen();
      expect(editGuardRefusals(result)).toStrictEqual([]);
      const known = new Set(pageObjects(result.before).map(object => object.id));
      expect(marksOf(result.after).filter(mark => !known.has(mark.id))
        .map(mark => ({ markKind: mark.markKind, atomAssociation: mark.atomAssociation, link: markAtomLink(mark) })))
        .toStrictEqual([{ markKind: "lone-pair", atomAssociation: "explicit", link: { objectId: "A", atomId: "o" } }]);
    });

    it(`place-atom | ${angle}° | a dot placed on O is linked to O and makes the methoxy radical`, () => {
      const { dot: result, placedDot } = seen();
      expect(editGuardRefusals(result)).toStrictEqual([]);
      expect(placedDot.markKind).toBe("radical-dot");
      expect(markAtomLink(placedDot)).toStrictEqual({ objectId: "A", atomId: "o" });
      expect(regeneratedIdentity(rdkit, moleculeOf(result.after, "A"))).toStrictEqual(smilesIdentity(rdkit, "C[O]"));
    });

    it(`place-atom | ${angle}° | the placed pair and dot are drawn strictly nearer O than any other atom`, () => {
      const O = { objectId: "A", atomId: "o" };
      expect(linkedAtomDistance(seen().pair.after, seen().placedPair.id)).toBeLessThan(nearestOtherAtom(seen().pair.after, seen().placedPair.id, O));
      expect(linkedAtomDistance(seen().dot.after, seen().placedDot.id)).toBeLessThan(nearestOtherAtom(seen().dot.after, seen().placedDot.id, O));
    });

    if (angle === 0) {
      // The stage 4 flip removes this temporary defect pin: a charge or dot first placed on an unturned atom is not explicit.
      it("unanchored-mark-rotated-molecule | place-atom | 0° | stage 4 defect, pinned", () => {
        expect("atomAssociation" in seen().placed).toBe(false);
        expect("atomAssociation" in seen().placedDot).toBe(false);
      });
      it.fails("unanchored-mark-rotated-molecule | place-atom charge | flip stage 4 | 0°", () => {
        expect(seen().placed.atomAssociation).toBe("explicit");
      });
      it.fails("unanchored-mark-rotated-molecule | place-atom dot | flip stage 4 | 0°", () => {
        expect(seen().placedDot.atomAssociation).toBe("explicit");
      });
    } else {
      it(`place-atom | ${angle}° | a charge or dot placed on the turned atom is already explicit`, () => {
        expect(seen().placed.atomAssociation).toBe("explicit");
        expect(seen().placedDot.atomAssociation).toBe("explicit");
      });
    }

    it(`place-point | ${angle}° | +1 at (540,430) on the clear page is one new selected free point mark`, () => {
      const result = editAt("place-point", angle);
      expect(pageObjects(result.before).some(object => object.id === "free")).toBe(false);
      const known = new Set(pageObjects(result.before).map(object => object.id));
      const added = marksOf(result.after).filter(mark => !known.has(mark.id));
      expect(added.length).toBe(1);
      const mark = added[0]!;
      expect(result.after.selection.objectIds).toStrictEqual([mark.id]);
      expect({ markKind: mark.markKind, charge: mark.charge, anchor: mark.anchor })
        .toStrictEqual({ markKind: "charge", charge: 1, anchor: { kind: "point", point: PLACE_POINT } });
      expectPoint(markCenter(mark), PLACE_POINT, "free point");
    });

    sharedRowTests("place-point", angle, () => {
      const result = editAt("place-point", angle);
      const known = new Set(pageObjects(result.before).map(object => object.id));
      const markId = marksOf(result.after).find(mark => !known.has(mark.id))?.id ?? "missing";
      const owners = new Map(ownerTriples(result.before));
      owners.set(markKey("p", markId), { owner: null, link: null });
      return { smiles: DRAWING_SMILES, owners, objectIds: [...pageObjects(result.before).map(object => object.id), markId] };
    }, "unchanged");
  }
});

/** The two ends of the Boc-glycine transfer, read from the document the row passes on: N's and O's charges and shares, and the sign's owner and link. */
function bocTransferEnds(result: ElectronMarkEditResult, document: ChemDraftDocument) {
  const molecule = moleculeOf(result.before, BOC.moleculeId);
  const nitrogen = molecule.atoms[BOC.nitrogenIndex]!.id, oxygen = molecule.atoms[BOC.carbonylOxygenIndex]!.id;
  const sign = marksOf(result.before)[0];
  if (!sign) throw new TypeError("The Boc drop has no sign");
  const shares = atomShares(moleculeOf(document, BOC.moleculeId));
  const pageId = firstPageOf(document).id;
  return {
    nitrogen: shares[nitrogen], oxygen: shares[oxygen],
    sign: ownerTriples(document).get(markKey(pageId, sign.id)), link: markAtomLink(markOf(document, sign.id))
  };
}

describe("drop-mark / nudge-mark", () => {
  registers("drop-mark", "row-geometry");
  registers("nudge-mark", "row-geometry");
  let boc: ElectronMarkEditResult | undefined;
  beforeAll(() => { boc = editOf(dropBocSignOnCarbonylOxygen()); });
  const bocSeen = () => {
    if (!boc) throw new TypeError("The Boc drop did not run");
    return boc;
  };
  const bocAtoms = () => {
    const molecule = moleculeOf(bocSeen().before, BOC.moleculeId);
    return { nitrogen: molecule.atoms[BOC.nitrogenIndex]!.id, oxygen: molecule.atoms[BOC.carbonylOxygenIndex]!.id };
  };

  it("drop-mark | 0° | the unturned Boc-glycine sign dropped from N onto the drawn carbonyl O moves the charge", () => {
    const result = bocSeen();
    expect(result.status).toBe(BOC_TRANSFER_STATUS);
    expect(result.policy).toStrictEqual(withIndependentlyMovedMarks(CHEMISTRY_EDIT, result.independentlyMovedMarkIds));
    expect(editGuardRefusals(result)).toStrictEqual([]);
    expect(literalLinkFailures(result.after)).toStrictEqual([]);
    expect(regeneratedIdentity(rdkit, moleculeOf(result.before, BOC.moleculeId))).toStrictEqual(smilesIdentity(rdkit, BOC_CHARGED_SMILES));
    expect(regeneratedIdentity(rdkit, moleculeOf(result.after, BOC.moleculeId))).toStrictEqual(smilesIdentity(rdkit, BOC_BRANCH_SMILES));
  });

  it("drop-mark | 0° | the Boc-glycine transfer moves formal charge, share and owner from N to O and relinks the sign to O", () => {
    const result = bocSeen();
    const { nitrogen, oxygen } = bocAtoms();
    const pageId = firstPageOf(result.after).id;
    const n = ownerTriple(pageId, BOC.moleculeId, nitrogen), o = ownerTriple(pageId, BOC.moleculeId, oxygen);
    expect(bocTransferEnds(result, result.before)).toStrictEqual({
      nitrogen: { formalCharge: 1, markCharge: 1, markRadicals: 0 }, oxygen: { formalCharge: 0, markCharge: 0, markRadicals: 0 },
      sign: ownedBy(n), link: { objectId: BOC.moleculeId, atomId: nitrogen }
    });
    expect(bocTransferEnds(result, result.after)).toStrictEqual({
      nitrogen: { formalCharge: 0, markCharge: 0, markRadicals: 0 }, oxygen: { formalCharge: 1, markCharge: 1, markRadicals: 0 },
      sign: ownedBy(o), link: { objectId: BOC.moleculeId, atomId: oxygen }
    });
  });

  variantEditTests({ id: "drop-mark", name: "drop-mark Boc-glycine sign onto O", angle: 0, edit: () => boc,
    expectation: () => {
      const result = bocSeen();
      const { nitrogen, oxygen } = bocAtoms();
      const pageId = firstPageOf(result.after).id;
      const sign = marksOf(result.before)[0]!;
      return { smiles: { [BOC.moleculeId]: BOC_BRANCH_SMILES }, unchangedGraphs: [], stableGraphs: [BOC.moleculeId],
        atomChanges: { [BOC.moleculeId]: {
          [nitrogen]: { formalCharge: 0, markCharge: 0, markRadicals: 0 }, [oxygen]: { formalCharge: 1, markCharge: 1, markRadicals: 0 }
        } },
        owners: new Map([[markKey(pageId, sign.id), ownedBy(ownerTriple(pageId, BOC.moleculeId, oxygen))]]) };
    }, ownerDistance: "judged-by-row", lonePair: false });

  for (const angle of ELECTRON_MARK_ANGLES) {
    let free: ElectronMarkEditResult | undefined;
    beforeAll(() => { free = editOf(dropFreeMark(isolatedAtomDrawing(angle), angle, DROP_FREE_DISTANCE)); });
    variantEditTests({ id: "drop-mark", name: "drop-mark at 13.2 px", angle, edit: () => free,
      expectation: () => ({ smiles: { ...DRAWING_SMILES, I: "N" }, stableGraphs: ["A", "B", "I"] }),
      ownerDistance: "unchanged", lonePair: true });

    it(`drop-mark | ${angle}° | the remote explicit free + starts far from the isolated N`, () => {
      const before = editAt("drop-mark", angle).before;
      const mark = markOf(before, "free");
      expect({ anchor: mark.anchor.kind, atomAssociation: mark.atomAssociation }).toStrictEqual({ anchor: "point", atomAssociation: "explicit" });
      expect(pointDistance(markCenter(mark), drawnAtom(before, "I", "n"))).toBeGreaterThan(100);
      // The real capture boundary: half the document's bond length, 11 px; 8 px falls inside it and 13.2 px outside.
      const capture = documentDrawingDefaults(before).bondLengthPx * ELECTRON_MARK_DROP_CAPTURE_BOND_LENGTHS;
      expect(capture).toBe(11);
      expect(DROP_BOUND_DISTANCE).toBeLessThan(capture);
      expect(DROP_FREE_DISTANCE).toBeGreaterThan(capture);
    });

    it(`drop-mark | ${angle}° | the drop target captures N just inside 11 px and not just outside`, () => {
      const before = editAt("drop-mark", angle).before;
      const atom = drawnAtom(before, "I", "n");
      const radians = angle * Math.PI / 180;
      const outward = (distance: number): Point => ({ x: atom.x + distance * Math.cos(radians), y: atom.y + distance * Math.sin(radians) });
      const inside = electronMarkDropTarget(before, outward(10.99));
      expect(inside && { kind: inside.kind, objectId: inside.objectId, atomId: inside.kind === "atom" ? inside.atomId : undefined })
        .toStrictEqual({ kind: "atom", objectId: "I", atomId: "n" });
      expect(inside?.distanceToPointer).toBeCloseTo(10.99, 6);
      expect(electronMarkDropTarget(before, outward(11.01))).toBeUndefined();
    });

    it(`drop-mark | ${angle}° | dropped 8 px outward (inside the 11 px capture radius) it binds explicitly to N`, () => {
      const result = editAt("drop-mark", angle);
      const mark = markOf(result.after, "free");
      expect({ link: markAtomLink(mark), atomAssociation: mark.atomAssociation })
        .toStrictEqual({ link: { objectId: "I", atomId: "n" }, atomAssociation: "explicit" });
      expect(result.independentlyMovedMarkIds).toStrictEqual(new Set(["free"]));
      expect(linkedAtomDistance(result.after, "free")).toBeLessThan(nativeChargeAssociationRadiusPx);
    });

    // The isolated N: its stable graph is compared on its own, apart from the intended +1 the bound mark gives it.
    sharedRowTests("drop-mark", angle, () => {
      const owners = new Map(ownerTriples(editAt("drop-mark", angle).before));
      owners.set(markKey("p", "free"), { owner: ownerTriple("p", "I", "n"), link: ownerTriple("p", "I", "n") });
      return { smiles: { ...DRAWING_SMILES, I: "[NH4+]" }, unchangedGraphs: ["A", "B"], stableGraphs: ["A", "B", "I"],
        atomChanges: { I: { n: { formalCharge: 1, markCharge: 1, markRadicals: 0 } } }, owners };
    }, "unchanged");

    it(`drop-mark | ${angle}° | dropped 13.2 px outward it stays an explicit free mark where the pointer left it`, () => {
      if (!free) throw new TypeError("The 13.2 px drop did not run");
      const atom = drawnAtom(free.before, "I", "n");
      const radians = angle * Math.PI / 180;
      const mark = markOf(free.after, "free");
      expect({ anchor: mark.anchor.kind, atomAssociation: mark.atomAssociation }).toStrictEqual({ anchor: "point", atomAssociation: "explicit" });
      expectPoint(markCenter(mark), { x: atom.x + DROP_FREE_DISTANCE * Math.cos(radians), y: atom.y + DROP_FREE_DISTANCE * Math.sin(radians) },
        "dropped center");
      expect(free.policy).toStrictEqual(withIndependentlyMovedMarks(CHEMISTRY_EDIT, free.independentlyMovedMarkIds));
      expect(editGuardRefusals(free)).toStrictEqual([]);
      expect(ownerTriples(free.after).get(markKey("p", "free"))).toStrictEqual({ owner: null, link: null });
      expect(regeneratedIdentity(rdkit, moleculeOf(free.after, "I"))).toStrictEqual(smilesIdentity(rdkit, "N"));
    });

    it(`nudge-mark | ${angle}° | only the selected free mark moves, by exactly (13,7)`, () => {
      const result = editAt("nudge-mark", angle);
      expect(result.before.selection.objectIds).toStrictEqual(["free"]);
      expectMovedBy(result.before, result.after, ["free"], MOVE_DELTA, "nudged");
      expectMovedBy(result.before, result.after, ["A", "B", "m", "lp"], { x: 0, y: 0 }, "stationary");
      expect(result.independentlyMovedMarkIds).toStrictEqual(new Set(["free"]));
      expect(result.status).toBeUndefined();
      expect(ownerTriples(result.after).get(markKey("p", "free"))).toStrictEqual({ owner: null, link: null });
    });

    sharedRowTests("nudge-mark", angle, () => ({ smiles: DRAWING_SMILES }), "unchanged");
  }
});

// =============================================================================================
// Translations and part drags
// =============================================================================================

const TRANSLATIONS: readonly { id: ElectronMarkModelProducerId; moved: readonly string[]; stationary: readonly string[] }[] = [
  { id: "move-object", moved: ["A", "m", "lp"], stationary: ["B", "free"] },
  { id: "move-selection", moved: ["A", "B", "m", "lp"], stationary: ["free"] },
  { id: "move-group", moved: ["A", "m", "lp", "t"], stationary: ["B", "free"] },
  { id: "nudge-selection", moved: ["A", "m", "lp"], stationary: ["B", "free"] },
  { id: "translate-inserted", moved: ["A", "m", "lp"], stationary: ["B", "free"] },
  { id: "translate-page", moved: ["A", "B", "m", "lp", "free"], stationary: [] }
];

describe("move-object / move-selection / move-group / move-parts / nudge-selection / translate-inserted / translate-page", () => {
  for (const { id } of TRANSLATIONS) registers(id, "row-geometry");
  registers("move-parts", "row-geometry");
  for (const { id, moved, stationary } of TRANSLATIONS) {
    for (const angle of ELECTRON_MARK_ANGLES) {
      it(`${id} | ${angle}° | moves its objects by exactly (13,7) in drawn space, once, and leaves the rest`, () => {
        const result = editAt(id, angle);
        if (id === "nudge-selection" || id === "move-selection") expect(result.status).toBeUndefined();
        expectMovedBy(result.before, result.after, moved, MOVE_DELTA, "moved");
        expectMovedBy(result.before, result.after, stationary, { x: 0, y: 0 }, "stationary");
      });
      sharedRowTests(id, angle, () => ({ smiles: DRAWING_SMILES }), "unchanged");
    }
  }

  for (const angle of ELECTRON_MARK_ANGLES) {
    let withMark: ElectronMarkEditResult | undefined;
    beforeAll(() => { withMark = editOf(nudgeSelection("nudge A with m", withSelection(electronMarkDrawing(angle), ["A", "m"]))); });
    variantEditTests({ id: "nudge-selection", name: "nudge-selection with m", angle, edit: () => withMark,
      expectation: () => ({ smiles: DRAWING_SMILES }), ownerDistance: "unchanged", lonePair: true });
    it(`nudge-selection | ${angle}° | with its carried mark also selected, A and m move by (13,7) once`, () => {
      if (!withMark) throw new TypeError("The nudge with m did not run");
      expectMovedBy(withMark.before, withMark.after, ["A", "m", "lp"], MOVE_DELTA, "moved");
      expectMovedBy(withMark.before, withMark.after, ["B", "free"], { x: 0, y: 0 }, "stationary");
      expect(editGuardRefusals(withMark)).toStrictEqual([]);
      expect(withMark.policy).toStrictEqual(selectionTransformChemistry("move", withMark.independentlyMovedMarkIds));
    });

    it(`move-group | ${angle}° | the group is a real A+text group`, () => {
      const group = pageObjects(editAt("move-group", angle).before).find(object => object.id === "g");
      expect(group?.type === "group" ? group.childObjectIds : undefined).toStrictEqual(["A", "t"]);
    });

    it(`translate-inserted | ${angle}° | A and its marks are the newly inserted objects`, () => {
      expect(pageObjects(editAt("translate-inserted", angle).before).map(object => object.id).slice(-3)).toStrictEqual(["A", "m", "lp"]);
    });

    it(`move-parts | ${angle}° | dragging O moves O and its marks by (13,7) and leaves C`, () => {
      const result = editAt("move-parts", angle);
      expectPoint(drawnAtom(result.after, "A", "o"), shifted(drawnAtom(result.before, "A", "o"), MOVE_DELTA), "O");
      expectPoint(drawnAtom(result.after, "A", "c"), drawnAtom(result.before, "A", "c"), "C");
      expectMovedBy(result.before, result.after, ["m", "lp"], MOVE_DELTA, "carried");
      expectMovedBy(result.before, result.after, ["B", "free"], { x: 0, y: 0 }, "stationary");
    });
    sharedRowTests("move-parts", angle, () => ({ smiles: DRAWING_SMILES }), "unchanged");
  }
});

// =============================================================================================
// Turns, mirrors and the E/Z flip
// =============================================================================================

function reflectAcross(point: Point, from: Point, to: Point): Point {
  const dx = to.x - from.x, dy = to.y - from.y;
  const t = ((point.x - from.x) * dx + (point.y - from.y) * dy) / (dx * dx + dy * dy);
  const foot = { x: from.x + t * dx, y: from.y + t * dy };
  return { x: 2 * foot.x - point.x, y: 2 * foot.y - point.y };
}

/** Today's drawn atoms of A after a whole-molecule turn or mirror, where a ledger entry says they miss it, keyed by "row | angle°". */
const DRAWN_ATOM_DEFECTS: Readonly<Record<string, { ledger: string; atoms: readonly Point[] }>> = {
  "rotate | 37°": { ledger: ROTATE_DEFECT, atoms: [{ x: 93.09929839678834, y: 208.83558833329408 }, { x: 108.08356213342482, y: 245.9229425159656 }] },
  "rotate | 90°": { ledger: ROTATE_DEFECT, atoms: [{ x: 52.818058212370545, y: 151.95608054050234 }, { x: 32.21653521596838, y: 186.24277256858684 }] },
  "rotate | 180°": { ledger: ROTATE_DEFECT, atoms: [{ x: 118.04391945949764, y: 62.818058212370545 }, { x: 83.75722743141314, y: 42.21653521596838 }] },
  "flip | 37°": { ledger: FLIP_DEFECT, atoms: [{ x: 184.02728979905413, y: 67.96369953695904 }, { x: 215.97271020094587, y: 92.03630046304096 }] },
  "flip | 90°": { ledger: FLIP_DEFECT, atoms: [{ x: 200, y: 60 }, { x: 200, y: 100 }] }
};

/**
 * A's drawn atoms under a whole-molecule turn or mirror: an ordinary test where the transform lands,
 * and where a ledger entry says it does not, an expected failure holding the transform with a pin of
 * today's drawn atoms beside it.
 */
function drawnAtomTests(id: "rotate" | "flip", angle: ElectronMarkAngle, map: (point: Point) => Point, relation: string) {
  const label = `${id} | ${angle}°`;
  let observed: { actual: Point[]; expected: Point[] } | undefined;
  beforeAll(() => {
    const result = editAt(id, angle);
    observed = { actual: drawnAtoms(result.after, "A"), expected: drawnAtoms(result.before, "A").map(map) };
  });
  const seen = () => {
    if (!observed) throw new TypeError(`${label}: the drawn atoms were not measured`);
    return observed;
  };
  const defect = DRAWN_ATOM_DEFECTS[label];
  if (!defect) {
    it(`${label} | ${relation}`, () => {
      seen().expected.forEach((point, index) => expectPoint(seen().actual[index]!, point, `A atom ${index}`, 1e-9));
    });
    return;
  }
  // Ledger rotate-rotated-molecule-atoms-leave-marks or flip-rotated-molecule-atoms-leave-marks, as
  // DRAWN_ATOM_DEFECTS names it: today's drawn atoms of A. This pin is removed when that defect is fixed.
  it(`${defect.ledger} | ${label} | A's drawn atoms | ${STAGE_TO_BE_ASSIGNED} defect, pinned`, () => {
    expect(seen().actual.length).toBe(defect.atoms.length);
    defect.atoms.forEach((point, index) => expectPoint(seen().actual[index]!, point, `A atom ${index}`, PINNED));
  });
  it.fails(`${defect.ledger} | ${id} | ${STAGE_TO_BE_ASSIGNED} | ${angle}° | ${relation}`, () => {
    expect(largestMiss(seen().actual, seen().expected)).toBeLessThanOrEqual(1e-9);
  });
}

describe("rotate / rotate-parts / flip / flip-bond", () => {
  for (const id of ["rotate", "rotate-parts", "flip", "flip-bond"] as const) registers(id, "row-geometry");
  for (const angle of ELECTRON_MARK_ANGLES) {
    drawnAtomTests("rotate", angle, point => turnPoint(point, TRANSFORM_PIVOT, ROTATE_DEGREES), "A's drawn atoms turn 31° about (130,140)");
    it(`rotate | ${angle}° | A's marks turn 31° about (130,140); B, free and the stereocenter bystander stay`, () => {
      const result = editAt("rotate", angle);
      for (const markId of ["m", "lp"]) {
        expectPoint(markCenter(markOf(result.after, markId)), turnPoint(markCenter(markOf(result.before, markId)), TRANSFORM_PIVOT, ROTATE_DEGREES),
          markId, 1e-9);
      }
      expectMovedBy(result.before, result.after, ["B", "free", "stereo"], { x: 0, y: 0 }, "stationary");
    });
    sharedRowTests("rotate", angle, () => ({ smiles: { ...DRAWING_SMILES, stereo: STEREO_SMILES } }), "unchanged");

    it(`rotate-parts | ${angle}° | raw N stays at (228,250) and the selected branch turns 31° about it`, () => {
      const result = editAt("rotate-parts", angle);
      const before = moleculeOf(result.before, BOC.moleculeId), after = moleculeOf(result.after, BOC.moleculeId);
      expect(atomPoint(after, after.atoms[BOC.nitrogenIndex]!.id)).toStrictEqual(STATIONARY.nitrogen);
      const selected = new Set(before.atoms.slice(BOC.nitrogenIndex, BOC.hydroxylIndex + 1).map(atom => atom.id));
      let moved = 0;
      for (const atom of before.atoms) {
        if (!selected.has(atom.id)) {
          expect(atomPoint(after, atom.id), `unselected raw ${atom.id}`).toStrictEqual(atomPoint(before, atom.id));
          continue;
        }
        expectPoint(atomPoint(after, atom.id), turnPoint(atomPoint(before, atom.id), STATIONARY.nitrogen, ROTATE_DEGREES), `raw ${atom.id}`, 1e-9);
        if (pointDistance(atomPoint(after, atom.id), atomPoint(before, atom.id)) > 1e-6) moved += 1;
      }
      expect(moved).toBeGreaterThan(0);
      // Drawn coordinates come from each document's own frame: the stored turn is kept, the frame may change.
      const drawnBefore = drawnAtoms(result.before, BOC.moleculeId), drawnAfter = drawnAtoms(result.after, BOC.moleculeId);
      const nBefore = drawnBefore[BOC.nitrogenIndex]!, nAfter = drawnAfter[BOC.nitrogenIndex]!;
      for (let index = BOC.nitrogenIndex + 1; index <= BOC.hydroxylIndex; index += 1) {
        const turned = turnPoint(drawnBefore[index]!, nBefore, ROTATE_DEGREES);
        expectPoint(drawnAfter[index]!, shifted(turned, { x: nAfter.x - nBefore.x, y: nAfter.y - nBefore.y }), `drawn atom ${index}`, 1e-9);
      }
    });
    it(`rotate-parts | ${angle}° | the fixture bends the terminal acid O and marks the terminal carbonyl O`, () => {
      const before = editAt("rotate-parts", angle).before;
      const molecule = moleculeOf(before, BOC.moleculeId);
      expect(atomPoint(molecule, molecule.atoms[BOC.hydroxylIndex]!.id)).toStrictEqual({ x: 294, y: 259 });
      expect(molecule.rotation).toBe(angle);
      expect(marksOf(before).map(mark => markAtomLink(mark))).toStrictEqual([{ objectId: BOC.moleculeId,
        atomId: molecule.atoms[BOC.carbonylOxygenIndex]!.id }]);
      expect(before.selection.objectIds).toStrictEqual([]);
    });
    sharedRowTests("rotate-parts", angle, () => ({ smiles: { [BOC.moleculeId]: BOC_BRANCH_SMILES, stereo: STEREO_SMILES } }), "unchanged");

    drawnAtomTests("flip", angle, mirrored, "A's drawn atoms mirror across the horizontal line through (130,140)");
    it(`flip | ${angle}° | A's marks mirror with it; B, free and the stereocenter bystander stay`, () => {
      const result = editAt("flip", angle);
      for (const markId of ["m", "lp"]) {
        expectPoint(markCenter(markOf(result.after, markId)), mirrored(markCenter(markOf(result.before, markId))), markId, 1e-9);
      }
      expectMovedBy(result.before, result.after, ["B", "free", "stereo"], { x: 0, y: 0 }, "stationary");
    });
    sharedRowTests("flip", angle, () => ({ smiles: { ...DRAWING_SMILES, stereo: STEREO_SMILES } }), "unchanged");

    it(`flip-bond | ${angle}° | E → Z reflects the to-side F across the C=C line and keeps connectivity`, () => {
      const result = editAt("flip-bond", angle);
      const before = moleculeOf(result.before, "E"), after = moleculeOf(result.after, "E");
      const { bond, atom: fluorine } = flipBondFluorine(before);
      expect(workflow.nativeBondStereoFlipDisabledReason(result.before, [{ objectId: "E", bondId: bond.id }],
        perceiveDoubleBondStereoFromMolfile)).toBeUndefined();
      expect(regeneratedIdentity(rdkit, before)).toStrictEqual(smilesIdentity(rdkit, "F/C=C/F"));
      expect(after.bonds.map(edge => [edge.id, edge.fromAtomId, edge.toAtomId, edge.order]))
        .toStrictEqual(before.bonds.map(edge => [edge.id, edge.fromAtomId, edge.toAtomId, edge.order]));
      // Raw points are compared together in one frame, so the stored turn plays no part in this geometry-only view.
      const from = atomPoint(before, bond.fromAtomId), to = atomPoint(before, bond.toAtomId);
      for (const atom of before.atoms) {
        const expected = atom.id === fluorine.id ? reflectAcross(atomPoint(before, atom.id), from, to) : atomPoint(before, atom.id);
        expectPoint(atomPoint(after, atom.id), expected, `raw ${atom.id}`, 1e-9);
      }
      expect(pointDistance(atomPoint(after, fluorine.id), atomPoint(before, fluorine.id))).toBeGreaterThan(1);
      expect(markAtomLink(markOf(result.before, "pair"))).toStrictEqual({ objectId: "E", atomId: fluorine.id });
    });
    // The flipped alkene: its stable graph is compared on its own, apart from the intended E → Z read back from its regenerated molfile.
    sharedRowTests("flip-bond", angle, () => ({ smiles: { E: "F/C=C\\F", B: "CC" }, unchangedGraphs: ["B"], stableGraphs: ["E", "B"] }),
      "unchanged");
  }
});

// =============================================================================================
// Align, distribute, arrange and spacing
// =============================================================================================

/** The bounds the layout commands read for one selected unit (A with its selected mark). */
function unitBounds(document: ChemDraftDocument, ids: readonly string[]) {
  const bounds = workflow.selectionBounds(pageObjects(document), ids);
  if (!bounds) throw new TypeError(`No bounds for ${ids.join("+")}`);
  return bounds;
}

const UNITS: readonly (readonly string[])[] = [["B"], ["A", "m"], ["C"]];
/** Arrangement units: a molecule with every mark anchored to it. */
const ARRANGEMENT_UNITS: readonly (readonly string[])[] = [["B"], ["A", "m", "lp"], ["C"]];

/** The box an arrangement places: a molecule's arrangement bounds joined with its marks' visual bounds. */
function arrangementBounds(document: ChemDraftDocument, ids: readonly string[]) {
  const boxes = ids.map(id => {
    const object = pageObjects(document).find(candidate => candidate.id === id);
    if (!object) throw new TypeError(`Missing object ${id}`);
    return object.type === "molecule" ? moleculeVisualBoundsForArrangement(object) : workflow.documentObjectVisualBounds(object, pageObjects(document));
  });
  const x = Math.min(...boxes.map(box => box.x)), y = Math.min(...boxes.map(box => box.y));
  return { x, y, width: Math.max(...boxes.map(box => box.x + box.width)) - x, height: Math.max(...boxes.map(box => box.y + box.height)) - y };
}

describe("align / distribute / arrange / spacing", () => {
  for (const id of ["align", "distribute", "arrange", "spacing"] as const) registers(id, "row-geometry");
  for (const angle of ELECTRON_MARK_ANGLES) {
    for (const id of ["align", "distribute", "arrange", "spacing"] as const) {
      it(`${id} | ${angle}° | A moves as one rigid unit with its marks and no dimension changes`, () => {
        const result = editAt(id, angle);
        expect(result.before.selection.objectIds).toStrictEqual(["B", "A", "m", "C"]);
        const was = drawnAtoms(result.before, "A"), is = drawnAtoms(result.after, "A");
        const delta = { x: is[0]!.x - was[0]!.x, y: is[0]!.y - was[0]!.y };
        expect(Math.hypot(delta.x, delta.y)).toBeGreaterThan(0.5);
        expectMovedBy(result.before, result.after, ["A", "m", "lp"], delta, "A unit");
        for (const moleculeId of ["A", "B", "C"]) {
          expect(moleculeFrame(moleculeOf(result.after, moleculeId)), moleculeId).toStrictEqual(moleculeFrame(moleculeOf(result.before, moleculeId)));
        }
        const markFrame = (mark: ElectronMarkObject) => ({ width: mark.width, height: mark.height, rotation: mark.rotation });
        for (const markId of ["m", "lp"]) {
          expect(markFrame(markOf(result.after, markId)), markId).toStrictEqual(markFrame(markOf(result.before, markId)));
        }
        expectMovedBy(result.before, result.after, ["free"], { x: 0, y: 0 }, "free");
      });
      sharedRowTests(id, angle, () => ({ smiles: { ...DRAWING_SMILES, C: "CC" } }), "unchanged");
    }

    it(`align | ${angle}° | the left edges of B, A (with its mark) and C agree`, () => {
      const after = editAt("align", angle).after;
      const left = UNITS.map(ids => unitBounds(after, ids).x);
      for (const edge of left) expectClose(edge, left[0]!, "left edge", 1e-9);
    });

    it(`distribute | ${angle}° | the middle center has equal gaps to its neighbors`, () => {
      const after = editAt("distribute", angle).after;
      const centers = UNITS.map(ids => unitBounds(after, ids).centerX).sort((a, b) => a - b);
      expectClose(centers[1]! - centers[0]!, centers[2]! - centers[1]!, "center gaps", 1e-9);
    });

    it(`arrange | ${angle}° | the three units stand in a row ${ARRANGE_GAP} px apart`, () => {
      const result = editAt("arrange", angle);
      expect(result.status).toBe("Arranged 3 objects in a row");
      const boxes = ARRANGEMENT_UNITS.map(ids => arrangementBounds(result.after, ids)).sort((a, b) => a.x - b.x);
      for (let index = 1; index < boxes.length; index += 1) {
        expectClose(boxes[index]!.x - (boxes[index - 1]!.x + boxes[index - 1]!.width), ARRANGE_GAP, `gap before unit ${index}`, 1e-6);
      }
      // A row places every unit's arrangement anchor (its molecule's) on one common y.
      const anchors = ["B", "A", "C"].map(moleculeId => moleculeAnchorForArrangement(moleculeOf(result.after, moleculeId)));
      for (const anchor of anchors) expectClose(anchor.y, anchors[0]!.y, "anchor y", 1e-9);
    });

    it(`spacing | ${angle}° | the anchor separations scale by 1.1`, () => {
      const result = editAt("spacing", angle);
      const anchors = (document: ChemDraftDocument) => ["B", "A", "C"].map(moleculeId => moleculeAnchorForArrangement(moleculeOf(document, moleculeId)));
      const was = anchors(result.before), is = anchors(result.after);
      for (const [i, j] of [[0, 1], [1, 2], [0, 2]] as const) {
        expectPoint({ x: is[j]!.x - is[i]!.x, y: is[j]!.y - is[i]!.y },
          { x: (was[j]!.x - was[i]!.x) * SPACING_FACTOR, y: (was[j]!.y - was[i]!.y) * SPACING_FACTOR }, `anchors ${i}–${j}`, 1e-9);
      }
    });
  }
});

// =============================================================================================
// Clean-up: three stages
// =============================================================================================

/** How far the farthest-moved atom of A moved in drawn space. */
function largestDrawnMove(before: ChemDraftDocument, after: ChemDraftDocument): number {
  const was = drawnAtoms(before, "A"), is = drawnAtoms(after, "A");
  if (was.length !== is.length) return Infinity;
  return Math.max(...was.map((point, index) => pointDistance(point, is[index]!)));
}

describe("clean-2d / clean-selection / clean-engine", () => {
  for (const id of ["clean-2d", "clean-selection", "clean-engine"] as const) registers(id, "row-geometry");
  registers("clean-selection", "refusal-message");
  for (const angle of ELECTRON_MARK_ANGLES) {
    it(`clean-2d | ${angle}° | guarded whole-molecule Clean Up (cleanUpNativeMolecules2dGuarded) redraws A`, () => {
      const result = editAt("clean-2d", angle);
      expect(regeneratedIdentity(rdkit, moleculeOf(result.before, "A"))).toStrictEqual(smilesIdentity(rdkit, CLEAN_SMILES));
      expect(largestDrawnMove(result.before, result.next)).toBeGreaterThan(1e-6);
    });
    sharedRowTests("clean-2d", angle, () => ({ smiles: { A: CLEAN_SMILES, B: "CC" } }), "unchanged");

    it(`clean-engine | ${angle}° | guarded engine candidate selection (prepareGuardedCleanUpEngineRelayout) returns a redrawn A`, () => {
      const result = editAt("clean-engine", angle);
      expect(largestDrawnMove(result.before, result.next)).toBeGreaterThan(1e-6);
      expectMovedBy(result.before, result.next, ["B"], { x: 0, y: 0 }, "B");
    });
    sharedRowTests("clean-engine", angle, () => ({ smiles: { A: CLEAN_SMILES, B: "CC" } }), "unchanged");
  }

  it("clean-selection | 0° | partial geometry stage (cleanUpMoleculeSelections2d): ring fixed, side chain redrawn at 22 px", () => {
    const result = editAt("clean-selection", 0);
    const geometry = result.stages?.geometry;
    if (!geometry) throw new TypeError("The geometry stage did not run");
    const before = moleculeOf(result.before, "A"), after = moleculeOf(geometry, "A");
    for (const index of CLEAN_RING) {
      expect(atomPoint(after, after.atoms[index]!.id), `ring atom ${index}`).toStrictEqual(atomPoint(before, before.atoms[index]!.id));
    }
    const changed = new Set(CLEAN_SIDE_CHAIN.map(index => before.atoms[index]!.id)
      .filter(atomId => pointDistance(atomPoint(after, atomId), atomPoint(before, atomId)) > 1e-6));
    expect(changed.size).toBeGreaterThan(0);
    const changedBonds = after.bonds.filter(edge => changed.has(edge.fromAtomId) || changed.has(edge.toAtomId));
    expect(changedBonds.length).toBeGreaterThan(0);
    for (const bond of changedBonds) {
      const length = pointDistance(atomPoint(after, bond.fromAtomId), atomPoint(after, bond.toAtomId));
      expect(Math.abs(length - CLEAN_BOND_LENGTH), `bond ${bond.id}`).toBeLessThanOrEqual(CLEAN_BOND_LENGTH * 0.01);
    }
  });

  it("clean-selection | 0° | guarded Clean Up Selection (cleanUpMoleculeSelections2dGuarded) accepts the geometry stage", () => {
    const result = editAt("clean-selection", 0);
    const geometry = result.stages?.geometry;
    if (!geometry) throw new TypeError("The geometry stage did not run");
    expect(moleculeOf(result.next, "A").atoms).toStrictEqual(moleculeOf(geometry, "A").atoms);
  });
  sharedRowTests("clean-selection", 0, () => ({ smiles: { A: CLEAN_SMILES, B: "CC" } }), "unchanged");

  for (const angle of [37, 90, 180] as const) {
    let control: { input: ChemDraftDocument; output: ChemDraftDocument } | undefined;
    // The direct geometry stage and the guarded command, each called on its own fresh turned molecule
    // with the pair on atom 9; each records what it threw, and the guarded call's input is snapshot first.
    let direct: { thrown?: string } | undefined;
    let guarded: { thrown?: string; input: ChemDraftDocument; snapshot: ChemDraftDocument } | undefined;
    beforeAll(async () => {
      const input = cleanUpDrawing(angle, false);
      control = { input, output: cleanUpGeometryStage(input) };
      try {
        cleanUpGeometryStage(cleanUpDrawing(angle));
        direct = {};
      } catch (error) {
        direct = { thrown: thrownMessage(error) };
      }
      const marked = cleanUpDrawing(angle);
      const snapshot = structuredClone(marked);
      try {
        await cleanUpSelectionGuarded(marked);
        guarded = { input: marked, snapshot };
      } catch (error) {
        guarded = { thrown: thrownMessage(error), input: marked, snapshot };
      }
    });
    it(`clean-selection | ${angle}° | partial geometry stage without a mark moves atom 9 of the turned molecule`, () => {
      if (!control) throw new TypeError("The no-mark control did not run");
      expect(marksOf(control.input)).toStrictEqual([]);
      const before = moleculeOf(control.input, "A"), after = moleculeOf(control.output, "A");
      expect(after.rotation).toBe(angle);
      expect(pointDistance(atomPoint(after, after.atoms[9]!.id), atomPoint(before, before.atoms[9]!.id))).toBeGreaterThan(1e-6);
    });
    it(`clean-selection | ${angle}° | with the pair on atom 9 the turned partial clean-up is refused and nothing lands`, () => {
      const refusal = refusalOfResult(resultOf("clean-selection", angle));
      expect(refusal.message).toBe(PARTIAL_CLEAN_UP_REFUSAL);
      // The command threw: it returned no document, and the model harness owns no history to compare.
      expect({ after: "after" in refusal, history: "historyUnchanged" in refusal }).toStrictEqual({ after: false, history: false });
    });
    it(`clean-selection | ${angle}° | the direct geometry stage (cleanUpMoleculeSelections2d) on the marked turned molecule throws the refusal`, () => {
      expect(direct).toStrictEqual({ thrown: PARTIAL_CLEAN_UP_REFUSAL });
    });
    it(`clean-selection | ${angle}° | guarded Clean Up Selection (cleanUpMoleculeSelections2dGuarded) throws the refusal and leaves its input as it was`, () => {
      if (!guarded) throw new TypeError("The guarded call did not run");
      expect(guarded.thrown).toBe(PARTIAL_CLEAN_UP_REFUSAL);
      expect(guarded.input).toStrictEqual(guarded.snapshot);
    });
  }
});

// =============================================================================================
// The share fixtures repeat the rigid moves
// =============================================================================================

describe("share fixtures: the methyl dot and the terminal-carbon radical ion under rigid moves", () => {
  for (const share of SHARE_FIXTURES) {
    for (const id of SHARE_RIGID_IDS) {
      let result: ElectronMarkEditResult | undefined;
      let trip: RoundTrip | undefined;
      beforeAll(() => {
        result = editOf(shareRigidMove(id, share));
        trip = saveReopenAndInsertText(result.after);
      });
      const seen = () => {
        if (!result) throw new TypeError(`${id} of ${share.name} did not run`);
        return result;
      };
      const title = `${id} | ${share.name}`;

      it(`${title} | commits under the row's policy with both share fields and the mark's own fields kept`, () => {
        const edit = seen();
        expect(edit.policy).toStrictEqual(EXPECTED_POLICY[id](edit));
        expectEditChemistry(edit, rdkit, { smiles: { [share.moleculeId]: share.smiles } });
        expectEditOwners(edit, {});
        expect(markRecordWithoutPlacement(edit.after, share.markId)).toStrictEqual(markRecordWithoutPlacement(edit.before, share.markId));
        const atom = moleculeOf(edit.after, share.moleculeId).atoms[0]!;
        expect({ markCharge: atom.markCharge ?? 0, markRadicals: atom.markRadicals ?? 0 })
          .toStrictEqual(share.markId === "dot" ? { markCharge: 0, markRadicals: 1 } : { markCharge: -1, markRadicals: 1 });
      });

      it(`${title} | the mark moves and keeps its distance to its drawn owner`, () => {
        const edit = seen();
        expect(pointDistance(markCenter(markOf(edit.after, share.markId)), markCenter(markOf(edit.before, share.markId)))).toBeGreaterThan(1);
        expectClose(linkedAtomDistance(edit.after, share.markId), linkedAtomDistance(edit.before, share.markId), "owner distance");
      });

      it(`${title} | the mark is drawn strictly nearer its owner than any other atom`, () => {
        const edit = seen();
        const link = markAtomLink(markOf(edit.before, share.markId));
        if (!link) throw new TypeError(`${share.markId} has no link`);
        expect(markAtomLink(markOf(edit.after, share.markId))).toStrictEqual(link);
        expect(linkedAtomDistance(edit.after, share.markId)).toBeLessThan(nearestOtherAtom(edit.after, share.markId, link));
      });

      roundTripTests(title, () => {
        if (!trip) throw new TypeError("The round trip did not run");
        return trip;
      }, () => seen().after);
    }
  }
});
