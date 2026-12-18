// Producer registry for the electron-mark contract suites (1.2.5 stage 1). Every producer the
// marks-one-ownership-rule contract covers is named here once, with its harness, its commit boundary,
// the checks its rows run and its driver. The model suite (electronMarkProducerContracts.test.ts)
// runs the 25 model rows; the payload suite runs the 18 delegated rows through its own callbacks; the
// mounted suites run the 19 mounted rows through theirs. A suite supplies only its own callbacks.
//
// Stage 4 handoff (no production signature changes now): `prepareDocumentCommit` and the commit
// wrappers will take a required `ElectronMarkProducerId`, and this table stays an exhaustive
// `Record<ElectronMarkProducerId, Driver>` (`ElectronMarkProducerTable`). The required boundary
// argument catches a missing id, the exhaustive table catches a missing driver, and review catches an
// id reused for another producer.
import { expect } from "vitest";
import {
  admitParsedDocument,
  applyPatch,
  applyPatches,
  createEmptyDocument,
  moleculeToMolfileV3000,
  RscJournalStylePreset,
  type ChemDraftDocument,
  type DocumentObject,
  type DocumentPage,
  type DocumentPatch,
  type ElectronMarkObject,
  type GroupObject,
  type MoleculeAtom,
  type MoleculeBond,
  type MoleculeObject,
  type TextObject
} from "@chemdraft/chem-core";
import {
  cleanUpMoleculeSelections2d,
  createNativeTextObject,
  createSmilesMolecule,
  nativeSingleBondGraphMetadata,
  nativeSingleBondGraphSmiles,
  phase4Timestamp,
  type CleanupMoleculeSelection,
  type ConstrainedCleanupEngines
} from "@chemdraft/document-workflow-core";
import { nativeBondOrderResolution, transformPointForObject } from "@chemdraft/layout-engine";
import {
  assertConstrainedLayoutIdentity,
  depictSmiles2D,
  perceiveDoubleBondStereoFromMolfile,
  perceiveStereoCentersFromMolfile,
  relayoutMolfile2D
} from "@chemdraft/ocl-adapter";
import { compositionFromRdkitJson, createRdkit2DRelayouts, type ensureRdkit, type RdkitJson } from "@chemdraft/rdkit-adapter";
import {
  bocGlycineTerminalCarbonRadicalIonDrawing,
  electronMarkDrawing,
  isolatedMethylRadicalDrawing,
  stereocenterDrawing,
  storedMarkView,
  type ElectronMarkAngle
} from "../../../../packages/document-workflow-core/test/electronMarkContractFixtures";
import {
  CHEMISTRY_EDIT,
  PRESERVE_CHEMISTRY,
  chemistryEditOf,
  flipChemistry,
  policyChemistryRefusals,
  preserveChemistry,
  selectionTransformChemistry,
  withIndependentlyMovedMarks,
  type CommitChemistryPolicy
} from "../commitChemistryGuard";
import { loadCleanUpStereoReader, type CleanUpStereoReader } from "../cleanUpStereoGuard";
import * as workflow from "../documentWorkflow";
import {
  dropElectronMark,
  dropElectronMarksInSelection,
  resolveElectronMarksAfterMoleculePartMove,
  resolveElectronMarksInSelectionTransform
} from "../electronMarkDrop";
import { nativeStylePresetPatchForSelection } from "../nativeStylePresetCommand";
import { electronMarkDropFixture } from "./electronMarkDropFixture";

export type { ElectronMarkAngle };
export const ELECTRON_MARK_ANGLES: readonly ElectronMarkAngle[] = [0, 37, 90, 180];

// ---------------------------------------------------------------------------------------------
// Producer ids
// ---------------------------------------------------------------------------------------------

/** The 25 entries the model suite drives itself. */
export const ELECTRON_MARK_MODEL_IDS = [
  "place-atom", "place-point", "drop-mark", "nudge-mark", "move-object", "move-selection", "move-group",
  "move-parts", "nudge-selection", "translate-inserted", "translate-page", "rotate", "rotate-parts", "flip",
  "flip-bond", "resize", "align", "distribute", "arrange", "spacing", "clean-2d", "clean-selection",
  "clean-engine", "style-preset", "stationary-redraw"
] as const;

/** The 18 model entries M-01c3 drives through its payload callbacks. */
export const ELECTRON_MARK_PAYLOAD_IDS = [
  "duplicate", "copy-whole", "copy-parts", "paste", "cut", "delete", "erase", "sweep", "delete-parts",
  "label-edit", "label-clear", "bond", "chain", "template", "merge", "editor-save", "mol-import", "cdxml-import"
] as const;

/** The 19 entries M-01c2 (Spin and Spin preview in its extended Spin suite), M-01c4 and M-01c5 drive mounted. */
export const ELECTRON_MARK_MOUNTED_IDS = [
  "retained-preview", "spin", "spin-preview", "rotate-model", "clean-3d", "interactive-3d", "plugin-write",
  "assistant-write", "save-open", "first-commit", "cancel", "live-preview", "undo", "redo", "export",
  "initial-document", "tab-restore", "session-restore", "refused-restore"
] as const;

export type ElectronMarkModelProducerId = typeof ELECTRON_MARK_MODEL_IDS[number];
export type ElectronMarkPayloadProducerId = typeof ELECTRON_MARK_PAYLOAD_IDS[number];
export type ElectronMarkMountedProducerId = typeof ELECTRON_MARK_MOUNTED_IDS[number];
export type ElectronMarkProducerId = ElectronMarkModelProducerId | ElectronMarkPayloadProducerId | ElectronMarkMountedProducerId;

// ---------------------------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------------------------

export type ElectronMarkHarness = "model" | "mounted";

/** An accepted edit: `after` is what the commit funnel keeps (carry, then normalize). */
export interface ElectronMarkEditResult {
  readonly kind: "edit";
  readonly harness: ElectronMarkHarness;
  readonly action: string;
  readonly before: ChemDraftDocument;
  readonly next: ChemDraftDocument;
  readonly after: ChemDraftDocument;
  readonly policy: CommitChemistryPolicy;
  readonly status?: string;
  readonly undoLabel?: string;
  readonly independentlyMovedMarkIds?: ReadonlySet<string>;
  /** Intermediate documents a row pins separately (a geometry stage before command acceptance). */
  readonly stages?: Readonly<Partial<Record<"geometry" | "transformed", ChemDraftDocument>>>;
}

/**
 * A refused command. `after` is the document the producer returned with its refusal; it is absent
 * when the producer threw and returned none. `historyUnchanged` is set only by a harness whose commit
 * boundary owns the history (the mounted suites, comparing the tab's real history before and after);
 * the model harness has no history and never sets it.
 */
export interface ElectronMarkRefusalResult {
  readonly kind: "refusal";
  readonly harness: ElectronMarkHarness;
  readonly action: string;
  readonly before: ChemDraftDocument;
  readonly after?: ChemDraftDocument;
  readonly message: string;
  readonly historyUnchanged?: boolean;
}

/** A preview: the frames that were painted, and the document a release commits, if any. */
export interface ElectronMarkPreviewResult {
  readonly kind: "preview";
  readonly harness: ElectronMarkHarness;
  readonly action: string;
  readonly frames: readonly ChemDraftDocument[];
  readonly release?: ChemDraftDocument;
}

/** A payload (clipboard, file or export) or the document read from one, with its source. */
export interface ElectronMarkPayloadResult {
  readonly kind: "payload";
  readonly harness: ElectronMarkHarness;
  readonly action: string;
  readonly source: ChemDraftDocument;
  readonly payload?: string | Uint8Array;
  readonly output?: ChemDraftDocument;
}

/** A session admission (open, restore): how often the session was called, the state it ended in, and the drawing. */
export interface ElectronMarkAdmissionResult {
  readonly kind: "admission";
  readonly harness: ElectronMarkHarness;
  readonly action: string;
  readonly sessionCalls: number;
  readonly sessionState: string;
  readonly drawingBefore: ChemDraftDocument;
  readonly drawingAfter: ChemDraftDocument;
}

export type ElectronMarkProducerResult = ElectronMarkEditResult | ElectronMarkRefusalResult |
  ElectronMarkPreviewResult | ElectronMarkPayloadResult | ElectronMarkAdmissionResult;
export type ElectronMarkResultKind = ElectronMarkProducerResult["kind"];

// ---------------------------------------------------------------------------------------------
// Drivers and callbacks
// ---------------------------------------------------------------------------------------------

/** What a suite's callback receives. Mounted callbacks close over their own starting tab and page. */
export interface ElectronMarkCallbackInput {
  readonly angle: ElectronMarkAngle;
  readonly fixture: ChemDraftDocument;
}
export type ElectronMarkCallback = (input: ElectronMarkCallbackInput) => Promise<ElectronMarkProducerResult>;
/** Keyed by the 19 mounted ids; each mounted suite (M-01c2, M-01c4, M-01c5) supplies only the ids it runs. */
export type ElectronMarkMountedCallbacks = Partial<Readonly<Record<ElectronMarkMountedProducerId, ElectronMarkCallback>>>;
/** Keyed by the 18 delegated payload ids; M-01c3 supplies them. */
export type ElectronMarkPayloadCallbacks = Partial<Readonly<Record<ElectronMarkPayloadProducerId, ElectronMarkCallback>>>;

export interface ElectronMarkDriverInput {
  readonly angle: ElectronMarkAngle;
  /** A fresh document; model drivers never receive a tab. */
  readonly fixture: ChemDraftDocument;
  readonly mounted?: ElectronMarkMountedCallbacks;
  readonly payload?: ElectronMarkPayloadCallbacks;
}
export type ElectronMarkDriver = (input: ElectronMarkDriverInput) => Promise<ElectronMarkProducerResult>;

/** The commit boundary a row is judged at: a commit policy, or an independent witness for rows that commit nothing. */
export type ElectronMarkBoundary =
  | { readonly kind: "policy"; readonly policy: string }
  | { readonly kind: "independent"; readonly witness: string };

export type ElectronMarkCheck =
  | "commit-guard" | "object-ids" | "owners" | "live-links" | "literal-sums" | "base-charge" | "graph"
  | "identity" | "near-owner" | "row-geometry" | "save-reopen" | "refusal-message" | "unchanged-history"
  | "painted-frames" | "payload-source" | "session-admission";

/**
 * The result kinds that carry what each check reads. A row may declare a check only when one of its
 * declared result kinds carries it: an edit check needs an accepted edit, a frame check painted
 * frames, a payload check a payload, an admission check a session admission, a refusal check a refusal.
 */
export const ELECTRON_MARK_CHECK_RESULTS: { readonly [Check in ElectronMarkCheck]: readonly ElectronMarkResultKind[] } = {
  "commit-guard": ["edit"], "object-ids": ["edit"], owners: ["edit", "payload", "admission"],
  "live-links": ["edit", "payload", "admission"], "literal-sums": ["edit", "payload", "admission"],
  "base-charge": ["edit", "payload"], graph: ["edit"], identity: ["edit", "payload", "admission"], "near-owner": ["edit"],
  "row-geometry": ["edit", "preview"], "save-reopen": ["edit"], "refusal-message": ["refusal"],
  "unchanged-history": ["refusal"], "painted-frames": ["preview"], "payload-source": ["payload"],
  "session-admission": ["admission"]
};

interface ElectronMarkProducerBase<Id extends ElectronMarkProducerId> {
  readonly id: Id;
  readonly harness: ElectronMarkHarness;
  readonly boundary: ElectronMarkBoundary;
  readonly checks: readonly ElectronMarkCheck[];
  /** The result kinds this producer may return; any other kind fails. */
  readonly results: readonly ElectronMarkResultKind[];
  readonly driver: ElectronMarkDriver;
}

export interface ElectronMarkModelProducer extends ElectronMarkProducerBase<ElectronMarkModelProducerId> {
  readonly family: "model";
  readonly harness: "model";
  /** A fresh fixture for this row at `angle`. */
  readonly fixture: (angle: ElectronMarkAngle) => ChemDraftDocument;
}
export interface ElectronMarkPayloadProducer extends ElectronMarkProducerBase<ElectronMarkPayloadProducerId> {
  readonly family: "payload";
  readonly harness: "model";
}
export interface ElectronMarkMountedProducer extends ElectronMarkProducerBase<ElectronMarkMountedProducerId> {
  readonly family: "mounted";
  readonly harness: "mounted";
}
export type ElectronMarkProducer = ElectronMarkModelProducer | ElectronMarkPayloadProducer | ElectronMarkMountedProducer;

type ProducerFor<Id extends ElectronMarkProducerId> =
  Id extends ElectronMarkModelProducerId ? ElectronMarkModelProducer & { readonly id: Id } :
  Id extends ElectronMarkPayloadProducerId ? ElectronMarkPayloadProducer & { readonly id: Id } :
  ElectronMarkMountedProducer & { readonly id: Id };
/** Exhaustive: a producer id without an entry does not compile. */
export type ElectronMarkProducerTable = { readonly [Id in ElectronMarkProducerId]: ProducerFor<Id> };

// ---------------------------------------------------------------------------------------------
// Small typed readers
// ---------------------------------------------------------------------------------------------

export type Point = { x: number; y: number };
export type ElectronMarkRdkit = Awaited<ReturnType<typeof ensureRdkit>>;

export const markCenter = (mark: ElectronMarkObject): Point => ({ x: mark.x + mark.width / 2, y: mark.y + mark.height / 2 });
export const pointDistance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

export function turnPoint(point: Point, pivot: Point, degrees: number): Point {
  const radians = degrees * Math.PI / 180;
  const x = point.x - pivot.x, y = point.y - pivot.y;
  return {
    x: pivot.x + x * Math.cos(radians) - y * Math.sin(radians),
    y: pivot.y + x * Math.sin(radians) + y * Math.cos(radians)
  };
}

export function firstPageOf(document: ChemDraftDocument): DocumentPage {
  const page = document.pages[0];
  if (!page) throw new TypeError("The contract document has no page");
  return page;
}

export function pageObjects(document: ChemDraftDocument): readonly DocumentObject[] {
  return firstPageOf(document).objects;
}

export function moleculeOf(document: ChemDraftDocument, id: string): MoleculeObject {
  const found = pageObjects(document).find(object => object.type === "molecule" && object.id === id);
  if (found?.type !== "molecule") throw new TypeError(`Missing molecule ${id}`);
  return found;
}

export function markOf(document: ChemDraftDocument, id: string): ElectronMarkObject {
  const found = pageObjects(document).find(object => object.type === "electron-mark" && object.id === id);
  if (found?.type !== "electron-mark") throw new TypeError(`Missing electron mark ${id}`);
  return found;
}

export function marksOf(document: ChemDraftDocument): ElectronMarkObject[] {
  return pageObjects(document).filter((object): object is ElectronMarkObject => object.type === "electron-mark");
}

export function moleculesOf(document: ChemDraftDocument): MoleculeObject[] {
  return pageObjects(document).filter((object): object is MoleculeObject => object.type === "molecule");
}

export function atomOf(molecule: MoleculeObject, atomId: string): MoleculeAtom {
  const atom = molecule.atoms.find(candidate => candidate.id === atomId);
  if (!atom) throw new TypeError(`Missing atom ${molecule.id}/${atomId}`);
  return atom;
}

/** Where `atomId` is drawn on the page. */
export function drawnAtom(document: ChemDraftDocument, moleculeId: string, atomId: string): Point {
  const molecule = moleculeOf(document, moleculeId);
  const point = transformPointForObject(molecule, atomOf(molecule, atomId));
  return { x: point.x, y: point.y };
}

/** Every atom of `moleculeId` where it is drawn, in atom order. */
export function drawnAtoms(document: ChemDraftDocument, moleculeId: string): Point[] {
  const molecule = moleculeOf(document, moleculeId);
  return molecule.atoms.map(atom => {
    const point = transformPointForObject(molecule, atom);
    return { x: point.x, y: point.y };
  });
}

/** The atom a mark's stored anchor names, or undefined for any other anchor. */
export function markAtomLink(mark: ElectronMarkObject): { objectId: string; atomId: string } | undefined {
  const anchor = mark.anchor;
  return anchor.kind === "atom" && anchor.objectId !== undefined && anchor.atomId !== undefined
    ? { objectId: anchor.objectId, atomId: anchor.atomId } : undefined;
}

/** The distance from a mark's center to the drawn atom its stored link names. */
export function linkedAtomDistance(document: ChemDraftDocument, markId: string): number {
  const mark = markOf(document, markId);
  const link = markAtomLink(mark);
  if (!link) throw new TypeError(`${markId} has no atom link`);
  return pointDistance(markCenter(mark), drawnAtom(document, link.objectId, link.atomId));
}

function documentOf(objects: DocumentObject[], pageId = "p"): ChemDraftDocument {
  const document = createEmptyDocument({ pageId, now: new Date("2026-01-01T00:00:00.000Z") });
  document.pages[0]!.objects = objects;
  return document;
}

function withObjects(document: ChemDraftDocument, objects: DocumentObject[]): ChemDraftDocument {
  return { ...document, pages: document.pages.map((page, index) => index === 0 ? { ...page, objects } : page) };
}

export function withSelection(document: ChemDraftDocument, objectIds: readonly string[]): ChemDraftDocument {
  return applyPatch(document, { op: "setSelection", pageId: firstPageOf(document).id, objectIds: [...objectIds] },
    { now: phase4Timestamp });
}

function nativeMolecule(id: string, atoms: MoleculeAtom[], bonds: MoleculeBond[], rotation = 0): MoleculeObject {
  const xs = atoms.map(atom => atom.x), ys = atoms.map(atom => atom.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return {
    id, type: "molecule", x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y,
    rotation, style: {}, atoms, bonds, structureFormat: "smiles",
    structure: nativeSingleBondGraphSmiles(atoms, bonds), chemistry: nativeSingleBondGraphMetadata(atoms, bonds),
    superatoms: [], rGroups: []
  };
}

function markAt(id: string, center: Point, fields: Pick<ElectronMarkObject, "markKind" | "anchor"> &
  Partial<Pick<ElectronMarkObject, "charge" | "radical" | "atomAssociation">>): ElectronMarkObject {
  return { id, type: "electron-mark", x: center.x - 4, y: center.y - 4, width: 8, height: 8, rotation: 0, style: {}, ...fields };
}

/** Translate a molecule's raw atoms and frame together: its drawn shape and turn are kept. */
function shiftedMolecule(molecule: MoleculeObject, delta: Point): MoleculeObject {
  return { ...molecule, x: molecule.x + delta.x, y: molecule.y + delta.y,
    atoms: molecule.atoms.map(atom => ({ ...atom, x: atom.x + delta.x, y: atom.y + delta.y })) };
}

function shiftedMark(mark: ElectronMarkObject, delta: Point): ElectronMarkObject {
  return { ...mark, x: mark.x + delta.x, y: mark.y + delta.y };
}

// ---------------------------------------------------------------------------------------------
// The commit funnel and the shared edit checks (shared with M-01c3)
// ---------------------------------------------------------------------------------------------

/** `prepareDocumentCommit` as the model sees it: carry marks with moved atoms, then normalize. */
export function commitModelEdit(
  action: string, before: ChemDraftDocument, next: ChemDraftDocument, policy: CommitChemistryPolicy,
  extra: Pick<ElectronMarkEditResult, "status" | "undoLabel" | "independentlyMovedMarkIds" | "stages"> = {}
): ElectronMarkEditResult {
  const after = workflow.normalizeCommittedDocument(workflow.carryElectronMarksWithMovedAtoms(before, next, policy));
  return { kind: "edit", harness: "model", action, before, next, after, policy, ...extra };
}

/** `commitChemistryRefusal`'s check for the edit: empty when the commit may proceed. */
export function editGuardRefusals(result: Pick<ElectronMarkEditResult, "before" | "next" | "after" | "policy">): string[] {
  return policyChemistryRefusals(result.policy, {
    before: result.before, next: result.next, after: result.after,
    normalize: workflow.committedNormalForm, markAtoms: workflow.committedElectronMarkAtoms
  });
}

/** Narrow a result to an accepted edit, failing with its kind otherwise. */
export function editOf(result: ElectronMarkProducerResult): ElectronMarkEditResult {
  if (result.kind !== "edit") {
    throw new TypeError(`${result.action}: expected an accepted edit, got ${result.kind}${result.kind === "refusal" ? ` (${result.message})` : ""}`);
  }
  return result;
}

/** Narrow a result to a refusal, failing with its kind otherwise. */
export function refusalOfResult(result: ElectronMarkProducerResult): ElectronMarkRefusalResult {
  if (result.kind !== "refusal") throw new TypeError(`${result.action}: expected a refusal, got ${result.kind}`);
  return result;
}

export const ownerTriple = (pageId: string, objectId: string, atomId: string) => JSON.stringify([pageId, objectId, atomId]);
export const markKey = (pageId: string, markId: string) => JSON.stringify([pageId, markId]);

/** A mark's committed owner and its stored atom link, each as a (page, molecule, atom) triple or null. */
export interface ElectronMarkOwnerRecord {
  readonly owner: string | null;
  readonly link: string | null;
}

/** Every mark's committed owner (commit normalization's assignment) and stored atom link, keyed by (page, mark). */
export function ownerTriples(document: ChemDraftDocument): Map<string, ElectronMarkOwnerRecord> {
  const owners = new Map<string, ElectronMarkOwnerRecord>();
  for (const page of document.pages) {
    const assignments = workflow.committedElectronMarkAssignments(page).anchorByMarkId;
    for (const object of page.objects) {
      if (object.type !== "electron-mark") continue;
      const owner = assignments.get(object.id);
      const link = markAtomLink(object);
      owners.set(markKey(page.id, object.id), {
        owner: owner ? ownerTriple(page.id, owner.objectId, owner.atomId) : null,
        link: link ? ownerTriple(page.id, link.objectId, link.atomId) : null
      });
    }
  }
  return owners;
}

/** Pair = (0,0), dot = (0,1), radical ion = (charge,1). */
export function literalContribution(mark: ElectronMarkObject): { charge: number; radicals: number } {
  if (mark.markKind === "radical-dot") return { charge: 0, radicals: 1 };
  if (mark.markKind === "charge") return { charge: mark.charge ?? 0, radicals: mark.radical === true ? 1 : 0 };
  return { charge: 0, radicals: 0 };
}

/**
 * Literal accounting, read only from the stored links: every atom link names a live atom, every bond
 * end is a live atom, and each atom's stored markCharge/markRadicals are the sums of the marks linked to it.
 */
export function literalLinkFailures(document: ChemDraftDocument): string[] {
  const failures: string[] = [];
  for (const page of document.pages) {
    const molecules = new Map<string, MoleculeObject>();
    for (const object of page.objects) if (object.type === "molecule") molecules.set(object.id, object);
    const sums = new Map<string, { charge: number; radicals: number }>();
    for (const object of page.objects) {
      if (object.type !== "electron-mark") continue;
      const anchor = object.anchor;
      // An atom anchor must name both its molecule and its atom: one without either links nothing,
      // and a lone pair (which adds nothing to the sums) would otherwise slip through unchecked.
      if (anchor.kind === "atom" && (anchor.objectId === undefined || anchor.atomId === undefined)) {
        failures.push(`${page.id}/${object.id} has an atom anchor without ${anchor.objectId === undefined ? "an objectId" : "an atomId"}`);
        continue;
      }
      const link = markAtomLink(object);
      if (!link) continue;
      const host = molecules.get(link.objectId);
      if (!host?.atoms.some(atom => atom.id === link.atomId)) {
        failures.push(`${page.id}/${object.id} links a missing atom ${link.objectId}/${link.atomId}`);
        continue;
      }
      const key = JSON.stringify([link.objectId, link.atomId]);
      const sum = sums.get(key) ?? { charge: 0, radicals: 0 };
      const contribution = literalContribution(object);
      sums.set(key, { charge: sum.charge + contribution.charge, radicals: sum.radicals + contribution.radicals });
    }
    for (const molecule of molecules.values()) {
      for (const atom of molecule.atoms) {
        const sum = sums.get(JSON.stringify([molecule.id, atom.id])) ?? { charge: 0, radicals: 0 };
        if ((atom.markCharge ?? 0) !== sum.charge) failures.push(`${page.id}/${molecule.id}/${atom.id} markCharge ${atom.markCharge ?? 0} != linked ${sum.charge}`);
        if ((atom.markRadicals ?? 0) !== sum.radicals) failures.push(`${page.id}/${molecule.id}/${atom.id} markRadicals ${atom.markRadicals ?? 0} != linked ${sum.radicals}`);
      }
      for (const bond of molecule.bonds) {
        if (!molecule.atoms.some(atom => atom.id === bond.fromAtomId) || !molecule.atoms.some(atom => atom.id === bond.toAtomId)) {
          failures.push(`${page.id}/${molecule.id}/${bond.id} has a missing end`);
        }
      }
    }
  }
  return failures;
}

/** formalCharge − markCharge for every atom, keyed by (page, molecule, atom). */
export function intrinsicCharges(document: ChemDraftDocument): Map<string, number> {
  const charges = new Map<string, number>();
  for (const page of document.pages) {
    for (const object of page.objects) {
      if (object.type !== "molecule") continue;
      for (const atom of object.atoms) charges.set(ownerTriple(page.id, object.id, atom.id), atom.formalCharge - (atom.markCharge ?? 0));
    }
  }
  return charges;
}

/** Atoms, isotopes, charges and bond ends/orders/stereo: the graph records of a molecule. */
export function moleculeGraph(molecule: MoleculeObject) {
  return {
    atoms: molecule.atoms.map(atom => ({
      id: atom.id, element: atom.element, isotope: atom.isotope, formalCharge: atom.formalCharge,
      markCharge: atom.markCharge ?? 0, markRadicals: atom.markRadicals ?? 0,
      intrinsicCharge: atom.formalCharge - (atom.markCharge ?? 0)
    })),
    bonds: molecule.bonds.map(bond => ({
      id: bond.id, fromAtomId: bond.fromAtomId, toAtomId: bond.toAtomId, order: bond.order, stereo: bond.stereo
    }))
  };
}

/** The drawn bond styles the molfile writer turns into stereo flags (wedge, hashed, wavy). */
export type ElectronMarkStereoBondStyle = "wedge" | "hashed" | "wavy";

/**
 * A bond's stereo-bearing drawn style, as the molfile writer reads it from `display.bondStyle`: only a
 * single bond's wedge, hash or wavy style is a stereo flag; any other style, and any style on another
 * bond order, is none (a double bond's stereo is its stored `bond.stereo`).
 */
export function stereoBondStyle(bond: MoleculeBond): ElectronMarkStereoBondStyle | undefined {
  if (bond.order !== "single") return undefined;
  const style = bond.display?.bondStyle;
  return style === "wedge" || style === "hashed" || style === "wavy" ? style : undefined;
}

/**
 * The stable graph a charge, radical or E/Z edit keeps: atom ids, elements and isotopes, and bond ids,
 * ends, orders, stored stereo and the stereo-bearing drawn style (wedge, hash, wavy). Charges and
 * radicals are compared on their own (`atomShares`).
 */
export function stableGraph(molecule: MoleculeObject) {
  return {
    atoms: molecule.atoms.map(atom => ({ id: atom.id, element: atom.element, isotope: atom.isotope })),
    bonds: molecule.bonds.map(bond => ({
      id: bond.id, fromAtomId: bond.fromAtomId, toAtomId: bond.toAtomId, order: bond.order, stereo: bond.stereo,
      stereoStyle: stereoBondStyle(bond)
    }))
  };
}

/** An atom's formal charge and the literal shares its marks contribute. */
export interface ElectronMarkAtomShares {
  readonly formalCharge: number;
  readonly markCharge: number;
  readonly markRadicals: number;
}

/** Every atom's formal charge and literal shares, keyed by atom id. */
export function atomShares(molecule: MoleculeObject): Record<string, ElectronMarkAtomShares> {
  return Object.fromEntries(molecule.atoms.map(atom => [atom.id,
    { formalCharge: atom.formalCharge, markCharge: atom.markCharge ?? 0, markRadicals: atom.markRadicals ?? 0 }]));
}

type StereoTags = { CIP_atoms?: [number, string][]; CIP_bonds?: [number, number, string][] };

function rdkitIdentityOf(rdkit: ElectronMarkRdkit, input: string) {
  const parsed = rdkit.get_mol(input);
  if (!parsed) throw new TypeError("RDKit could not read the structure");
  try {
    const tags = (parsed as typeof parsed & { get_stereo_tags(): string }).get_stereo_tags();
    const json = parsed.get_json?.();
    const smiles = parsed.get_smiles?.();
    if (json === undefined || smiles === undefined) throw new TypeError("RDKit returned no graph");
    const composition = compositionFromRdkitJson(JSON.parse(json) as RdkitJson);
    return {
      smiles, formula: composition.formula, charge: composition.formalCharge,
      radicals: composition.radicalElectronCount, stereo: JSON.parse(tags) as StereoTags,
      atoms: composition.atomCount, bonds: composition.bondCount
    };
  } finally { parsed.delete(); }
}

/** Chemistry read back from a regenerated molfile of the molecule, never from a stored string. */
export function regeneratedIdentity(rdkit: ElectronMarkRdkit, molecule: MoleculeObject) {
  const molfile = moleculeToMolfileV3000(molecule, {
    fromDocFrame: true, kekuleBondOrders: nativeBondOrderResolution(molecule.atoms, molecule.bonds).kekuleOrders
  }).contents;
  return rdkitIdentityOf(rdkit, molfile);
}

/** The same identity read from a SMILES the test writes down. */
export function smilesIdentity(rdkit: ElectronMarkRdkit, smiles: string) {
  return rdkitIdentityOf(rdkit, smiles);
}

export interface ElectronMarkEditExpectation {
  /** Expected committed owners after the edit; omitted, they equal the owners before it. */
  readonly owners?: ReadonlyMap<string, ElectronMarkOwnerRecord>;
  /** Expected isomeric SMILES of each named molecule after the edit (read from a regenerated molfile). */
  readonly smiles: Readonly<Record<string, string>>;
  /** Molecules whose graph records must equal the ones before the edit (all named in `smiles` by default). */
  readonly unchangedGraphs?: readonly string[];
  /** Expected object ids after the edit; omitted, they equal the ids before it. */
  readonly objectIds?: readonly string[];
  /** Marks whose owner records a separate test judges (a ledger entry's expected failure). */
  readonly ownersJudgedElsewhere?: readonly string[];
  /** Molecules whose stable graph (`stableGraph`) must equal the one before the edit, judged apart from charges. */
  readonly stableGraphs?: readonly string[];
  /**
   * The intended charge or radical change, per molecule: the atoms whose formal charge or shares the
   * edit changes, with their values after it. Every other atom of a named molecule keeps its values.
   */
  readonly atomChanges?: Readonly<Record<string, Readonly<Record<string, ElectronMarkAtomShares>>>>;
}

/**
 * The shared accepted-edit chemistry checks: the producer changed the document, the commit guard
 * passes, ids, live literal links, literal sums and intrinsic charges hold, and graphs and RDKit
 * identity read from regenerated molfiles match.
 */
export function expectEditChemistry(result: ElectronMarkEditResult, rdkit: ElectronMarkRdkit, expected: ElectronMarkEditExpectation) {
  expect(result.next, `${result.action}: the producer changed the document`).not.toBe(result.before);
  expect(editGuardRefusals(result), `${result.action}: commit guard`).toStrictEqual([]);
  expect(pageObjects(result.after).map(object => object.id), `${result.action}: object ids`)
    .toStrictEqual(expected.objectIds ? [...expected.objectIds] : pageObjects(result.before).map(object => object.id));
  expect(literalLinkFailures(result.after), `${result.action}: literal links and sums`).toStrictEqual([]);
  const beforeIntrinsic = intrinsicCharges(result.before);
  for (const [key, value] of intrinsicCharges(result.after)) {
    if (beforeIntrinsic.has(key)) expect(value, `${result.action}: intrinsic charge ${key}`).toBe(beforeIntrinsic.get(key));
  }
  for (const id of expected.unchangedGraphs ?? Object.keys(expected.smiles)) {
    expect(moleculeGraph(moleculeOf(result.after, id)), `${result.action}: graph of ${id}`)
      .toStrictEqual(moleculeGraph(moleculeOf(result.before, id)));
  }
  for (const id of expected.stableGraphs ?? []) {
    expect(stableGraph(moleculeOf(result.after, id)), `${result.action}: stable graph of ${id}`)
      .toStrictEqual(stableGraph(moleculeOf(result.before, id)));
  }
  for (const [id, changes] of Object.entries(expected.atomChanges ?? {})) {
    expect(atomShares(moleculeOf(result.after, id)), `${result.action}: charges and shares of ${id}`)
      .toStrictEqual({ ...atomShares(moleculeOf(result.before, id)), ...changes });
  }
  for (const [id, smiles] of Object.entries(expected.smiles)) {
    expect(regeneratedIdentity(rdkit, moleculeOf(result.after, id)), `${result.action}: identity of ${id}`)
      .toStrictEqual(smilesIdentity(rdkit, smiles));
  }
}

/** The shared owner check: every mark's committed owner and stored link, compared whole. */
export function expectEditOwners(result: ElectronMarkEditResult, expected: Pick<ElectronMarkEditExpectation, "owners" | "ownersJudgedElsewhere">) {
  const pageId = firstPageOf(result.after).id;
  const elsewhere = new Set((expected.ownersJudgedElsewhere ?? []).map(id => markKey(pageId, id)));
  const judged = (owners: ReadonlyMap<string, ElectronMarkOwnerRecord>) =>
    new Map([...owners].filter(([key]) => !elsewhere.has(key)));
  expect(judged(ownerTriples(result.after)), `${result.action}: owner triples`)
    .toStrictEqual(judged(expected.owners ?? ownerTriples(result.before)));
}

/** Both shared accepted-edit checks (M-01c3 calls this; the model suite runs the two halves as separate tests). */
export function expectAcceptedEdit(result: ElectronMarkEditResult, rdkit: ElectronMarkRdkit, expected: ElectronMarkEditExpectation) {
  expectEditChemistry(result, rdkit, expected);
  expectEditOwners(result, expected);
}

/** Literal mark records other than placement (kind, charge, radical, anchor, association, style, size). */
export function markRecordWithoutPlacement(document: ChemDraftDocument, markId: string): Record<string, unknown> {
  for (const page of storedMarkView(document)) {
    for (const record of page.objects) {
      if (record.kind === "mark" && "id" in record && record.id === markId) {
        return Object.fromEntries(Object.entries(record).filter(([key]) => key !== "x" && key !== "y" && key !== "rotation"));
      }
    }
  }
  throw new TypeError(`Missing stored mark ${markId}`);
}

/** Every text object of the first page: id, text and position, as stored. */
export function textRecords(document: ChemDraftDocument): { id: string; text: string; x: number; y: number }[] {
  return pageObjects(document).filter((object): object is TextObject => object.type === "text")
    .map(object => ({ id: object.id, text: object.text, x: object.x, y: object.y }));
}

/** The text the round trip commits after reopening, where it lands. */
export const DISTANT_TEXT = { id: "contract-text", text: "unrelated", x: 60, y: 60 } as const;

function addDistantText(document: ChemDraftDocument): ChemDraftDocument {
  const text = { ...createNativeTextObject(document, { x: DISTANT_TEXT.x, y: DISTANT_TEXT.y }, DISTANT_TEXT.text), id: DISTANT_TEXT.id };
  return applyPatch(document, { op: "addObject", pageId: firstPageOf(document).id, object: text }, { now: phase4Timestamp });
}

/** Save the accepted state, reopen it preserving marks, then commit a distant text at (60,60). */
export function saveReopenAndInsertText(accepted: ChemDraftDocument) {
  const payload = workflow.createNativeSavePayload(accepted);
  const read = workflow.openNativeDocument(payload.contents).document;
  if (!read) throw new TypeError("The saved payload did not reopen");
  const opened = workflow.normalizeCommittedDocument(admitParsedDocument(read), { preserveElectronMarks: true });
  const result = commitModelEdit("insert distant text", opened, addDistantText(opened), PRESERVE_CHEMISTRY);
  return {
    payload, opened, result, refusals: editGuardRefusals(result),
    textInstalled: pageObjects(result.after).some(object => object.type === "text" && object.id === DISTANT_TEXT.id)
  };
}

// ---------------------------------------------------------------------------------------------
// Row fixtures
// ---------------------------------------------------------------------------------------------

const STEREO_SHIFT = { x: 260, y: 0 };

/** The defined alanine stereocenter, moved clear of A and B, as an independent bystander. */
export function stereoBystander(): MoleculeObject {
  return shiftedMolecule(moleculeOf(stereocenterDrawing(), "stereo"), STEREO_SHIFT);
}

function drawingWith(angle: ElectronMarkAngle, extra: DocumentObject[]): ChemDraftDocument {
  const base = electronMarkDrawing(angle);
  return withObjects(base, [...pageObjects(base), ...extra]);
}

/** The angled drawing with O unmarked: no charge mark and no stored charge (C–O is methanol). */
export function unmarkedOxygenDrawing(angle: ElectronMarkAngle): ChemDraftDocument {
  const base = electronMarkDrawing(angle);
  return withObjects(base, pageObjects(base).flatMap(object => {
    if (object.id === "m") return [];
    if (object.type !== "molecule" || object.id !== "A") return [object];
    const changed: MoleculeObject = { ...object, atoms: object.atoms.map(atom => atom.id === "o"
      ? { id: atom.id, element: atom.element, x: atom.x, y: atom.y, formalCharge: 0 } : atom) };
    return [changed];
  }));
}

/** The angled drawing without its free point mark, so (540,430) is clear. */
function clearPointDrawing(angle: ElectronMarkAngle): ChemDraftDocument {
  const base = electronMarkDrawing(angle);
  return withObjects(base, pageObjects(base).filter(object => object.id !== "free"));
}

export const ISOLATED_ATOM = { x: 320, y: 120 } as const;

/** The angled drawing plus an isolated N (molecule I) turned by the angle. */
export function isolatedAtomDrawing(angle: ElectronMarkAngle): ChemDraftDocument {
  return drawingWith(angle, [nativeMolecule("I", [
    { id: "n", element: "N", x: ISOLATED_ATOM.x, y: ISOLATED_ATOM.y, formalCharge: 0 }
  ], [], angle)]);
}

export const GROUP_TEXT_POINT = { x: 160, y: 160 } as const;

function groupOf(id: string, members: readonly (MoleculeObject | TextObject)[]): GroupObject {
  const x = Math.min(...members.map(member => member.x)), y = Math.min(...members.map(member => member.y));
  return {
    id, type: "group", x, y,
    width: Math.max(...members.map(member => member.x + member.width)) - x,
    height: Math.max(...members.map(member => member.y + member.height)) - y,
    rotation: 0, style: {}, childObjectIds: members.map(member => member.id)
  };
}

/** `document` with `moleculeId` grouped with a text object: the group is `g`, the text `t`. */
function groupedWithText(document: ChemDraftDocument, moleculeId: string): ChemDraftDocument {
  const text = { ...createNativeTextObject(document, GROUP_TEXT_POINT, "label"), id: "t" };
  return withObjects(document, [...pageObjects(document), text, groupOf("g", [moleculeOf(document, moleculeId), text])]);
}

/** The angled drawing with A grouped with a text object. */
function groupedDrawing(angle: ElectronMarkAngle): ChemDraftDocument {
  return groupedWithText(electronMarkDrawing(angle), "A");
}

/** The angled drawing plus the stereocenter bystander. */
function stereoDrawing(angle: ElectronMarkAngle): ChemDraftDocument {
  return drawingWith(angle, [stereoBystander()]);
}

export const BOC = { moleculeId: "boc_glycine", nitrogenIndex: 7, carbonylOxygenIndex: 10, hydroxylIndex: 11 } as const;
export const ROTATE_PARTS_BEND = 9;

/**
 * Boc-glycine turned by `angle` about its frame center, its terminal acid O (index 11) bent by +9 in
 * local y, with a + placed on the terminal carbonyl O (index 10), the stereocenter bystander, and no
 * object selection (a part turn selects atoms, not objects).
 */
export function bocBranchDrawing(angle: ElectronMarkAngle): ChemDraftDocument {
  const { document, nitrogen } = electronMarkDropFixture({ kind: "charge", charge: 1 });
  const molecule = moleculeOf(document, BOC.moleculeId);
  const nitrogenMark = marksOf(document)[0];
  if (!nitrogenMark) throw new TypeError("The Boc-glycine fixture has no mark");
  const bent: MoleculeObject = { ...molecule, rotation: angle, atoms: molecule.atoms.map((atom, index) => {
    if (index === BOC.hydroxylIndex) return { ...atom, y: atom.y + ROTATE_PARTS_BEND };
    return atom.id === nitrogen.id ? { id: atom.id, element: atom.element, x: atom.x, y: atom.y, formalCharge: 0 } : atom;
  }) };
  const withoutMark = withObjects(document, pageObjects(document).flatMap(object =>
    object.id === nitrogenMark.id ? [] : object.id === molecule.id ? [bent] : [object]));
  const oxygen = bent.atoms[BOC.carbonylOxygenIndex]!;
  const placed = workflow.normalizeCommittedDocument(workflow.applyChargeToolAtNativeAtom(withoutMark, 1,
    { kind: "atom", objectId: BOC.moleculeId, atomId: oxygen.id, distanceToPointer: 0 }));
  return withSelection(withObjects(placed, [...pageObjects(placed), stereoBystander()]), []);
}

/** The atoms the part turn selects: Boc-glycine N (index 7) through the terminal acid O (index 11). */
export function bocBranchParts(document: ChemDraftDocument) {
  const molecule = moleculeOf(document, BOC.moleculeId);
  return { kind: "parts" as const, objectId: molecule.id,
    atomIds: molecule.atoms.slice(BOC.nitrogenIndex, BOC.hydroxylIndex + 1).map(atom => atom.id), bondIds: [] };
}

/** The stored double bond, its to-side carbon and that carbon's F (the component the E/Z flip reflects). */
export function flipBondFluorine(molecule: MoleculeObject): { bond: MoleculeBond; carbon: MoleculeAtom; atom: MoleculeAtom } {
  const bond = molecule.bonds.find(candidate => candidate.order === "double");
  if (!bond) throw new TypeError("F/C=C/F has no double bond");
  const carbon = atomOf(molecule, bond.toAtomId);
  const fluorineBond = molecule.bonds.find(candidate => candidate !== bond &&
    (candidate.fromAtomId === carbon.id || candidate.toAtomId === carbon.id));
  if (!fluorineBond) throw new TypeError("The to-side carbon has no F");
  const atom = atomOf(molecule, fluorineBond.fromAtomId === carbon.id ? fluorineBond.toAtomId : fluorineBond.fromAtomId);
  return { bond, carbon, atom };
}

export const FLIP_BOND_PAIR_DISTANCE = 9;

/** F/C=C/F as depicted, turned by `angle`, with an explicit lone pair on the F of the double bond's to-side; B distant. */
export function difluoroethyleneDrawing(angle: ElectronMarkAngle): ChemDraftDocument {
  const seed = createEmptyDocument({ pageId: "p", now: new Date("2026-01-01T00:00:00.000Z") });
  const depicted = createSmilesMolecule(seed, { x: 220, y: 220 }, depictSmiles2D("F/C=C/F"), "F/C=C/F", undefined, { bondLengthPx: 22 });
  const molecule: MoleculeObject = { ...depicted, id: "E", rotation: angle };
  const fluorine = flipBondFluorine(molecule);
  const carbonPoint = transformPointForObject(molecule, fluorine.carbon);
  const fluorinePoint = transformPointForObject(molecule, fluorine.atom);
  const length = pointDistance(carbonPoint, fluorinePoint);
  const center = {
    x: fluorinePoint.x + FLIP_BOND_PAIR_DISTANCE * (fluorinePoint.x - carbonPoint.x) / length,
    y: fluorinePoint.y + FLIP_BOND_PAIR_DISTANCE * (fluorinePoint.y - carbonPoint.y) / length
  };
  const B = nativeMolecule("B", [
    { id: "b0", element: "C", x: 400, y: 380, formalCharge: 0 },
    { id: "b1", element: "C", x: 422, y: 380, formalCharge: 0 }
  ], [{ id: "bb", fromAtomId: "b0", toAtomId: "b1", order: "single" }], angle);
  return documentOf([molecule, B, markAt("pair", center, {
    markKind: "lone-pair", anchor: { kind: "atom", objectId: "E", atomId: fluorine.atom.id }, atomAssociation: "explicit"
  })]);
}

export const ARRANGEMENT_CENTERS = { B: { x: 100, y: 180 }, A: { x: 245, y: 275 }, C: { x: 530, y: 310 } } as const;
export const ARRANGEMENT_SELECTION = ["B", "A", "m", "C"] as const;

/** B, A and C with frame centers at the arrangement points; A's marks travel with A; all three and A's mark selected. */
export function arrangementDrawing(angle: ElectronMarkAngle): ChemDraftDocument {
  const base = electronMarkDrawing(angle);
  const center = (molecule: MoleculeObject) => ({ x: molecule.x + molecule.width / 2, y: molecule.y + molecule.height / 2 });
  const A = moleculeOf(base, "A"), B = moleculeOf(base, "B");
  const aDelta = { x: ARRANGEMENT_CENTERS.A.x - center(A).x, y: ARRANGEMENT_CENTERS.A.y - center(A).y };
  const bDelta = { x: ARRANGEMENT_CENTERS.B.x - center(B).x, y: ARRANGEMENT_CENTERS.B.y - center(B).y };
  const C = nativeMolecule("C", [
    { id: "c0", element: "C", x: ARRANGEMENT_CENTERS.C.x - 11, y: ARRANGEMENT_CENTERS.C.y, formalCharge: 0 },
    { id: "c1", element: "C", x: ARRANGEMENT_CENTERS.C.x + 11, y: ARRANGEMENT_CENTERS.C.y, formalCharge: 0 }
  ], [{ id: "cc", fromAtomId: "c0", toAtomId: "c1", order: "single" }], angle);
  const objects = pageObjects(base).map(object => {
    if (object.type === "molecule" && object.id === "A") return shiftedMolecule(object, aDelta);
    if (object.type === "molecule" && object.id === "B") return shiftedMolecule(object, bDelta);
    if (object.type === "electron-mark" && (object.id === "m" || object.id === "lp")) return shiftedMark(object, aDelta);
    return object;
  });
  return withSelection(withObjects(base, [...objects, C]), ARRANGEMENT_SELECTION);
}

export const CLEAN_RING = [0, 1, 2, 3, 4, 5] as const;
export const CLEAN_SIDE_CHAIN = [6, 7, 8, 9] as const;
export const CLEAN_BOND_LENGTH = 22;

/**
 * c1ccccc1CCCC depicted at (300,250) with 22 px bonds, side-chain atoms 6–9 bent by +(14j,11j) for
 * j = 1..4, turned by `angle`; an explicit display lone pair on terminal atom 9 (left out with
 * `withPair` false); B distant.
 */
export function cleanUpDrawing(angle: ElectronMarkAngle, withPair = true): ChemDraftDocument {
  const seed = createEmptyDocument({ pageId: "p", now: new Date("2026-01-01T00:00:00.000Z") });
  const depicted = createSmilesMolecule(seed, { x: 300, y: 250 }, depictSmiles2D("c1ccccc1CCCC"), "c1ccccc1CCCC", undefined,
    { bondLengthPx: CLEAN_BOND_LENGTH });
  const atoms = depicted.atoms.map((atom, index) => {
    const j = CLEAN_SIDE_CHAIN.findIndex(sideIndex => sideIndex === index) + 1;
    return j > 0 ? { ...atom, x: atom.x + 14 * j, y: atom.y + 11 * j } : atom;
  });
  const xs = atoms.map(atom => atom.x), ys = atoms.map(atom => atom.y);
  const molecule: MoleculeObject = { ...depicted, id: "A", atoms, rotation: angle,
    x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
  const B = nativeMolecule("B", [
    { id: "b0", element: "C", x: 600, y: 600, formalCharge: 0 },
    { id: "b1", element: "C", x: 622, y: 600, formalCharge: 0 }
  ], [{ id: "bb", fromAtomId: "b0", toAtomId: "b1", order: "single" }]);
  if (!withPair) return documentOf([molecule, B]);
  const terminal = molecule.atoms[9]!, previous = molecule.atoms[8]!;
  const terminalPoint = transformPointForObject(molecule, terminal), previousPoint = transformPointForObject(molecule, previous);
  const length = pointDistance(terminalPoint, previousPoint);
  const center = { x: terminalPoint.x + 9 * (terminalPoint.x - previousPoint.x) / length,
    y: terminalPoint.y + 9 * (terminalPoint.y - previousPoint.y) / length };
  return documentOf([molecule, B, markAt("pair", center, {
    markKind: "lone-pair", anchor: { kind: "atom", objectId: "A", atomId: terminal.id }, atomAssociation: "explicit"
  })]);
}

export const STATIONARY = { nitrogenIndex: 7, neighborIndex: 8, nitrogen: { x: 228, y: 250 }, neighbor: { x: 250, y: 250 }, redrawLength: 40 } as const;

/**
 * The normalized Boc-glycine + drop fixture turned rigidly about N with its sign: raw atoms are kept,
 * the sign is turned about N by the same angle, and its link to N is made explicit. Frame recipe: at
 * 0° the unturned fixture's frame is kept as it is. A stored turn rotates about the frame center, so
 * for every other angle the frame keeps its size and is centered on N, the one placement that leaves
 * N where it is drawn.
 */
export function stationaryRedrawDrawing(angle: ElectronMarkAngle): ChemDraftDocument {
  const { document, nitrogen } = electronMarkDropFixture({ kind: "charge", charge: 1 });
  const molecule = moleculeOf(document, BOC.moleculeId);
  const mark = marksOf(document)[0];
  if (!mark) throw new TypeError("The drop fixture has no sign");
  const turned: MoleculeObject = angle === 0 ? molecule : { ...molecule, rotation: angle,
    x: nitrogen.x - molecule.width / 2, y: nitrogen.y - molecule.height / 2 };
  const center = turnPoint(markCenter(mark), nitrogen, angle);
  const sign: ElectronMarkObject = { ...mark, x: center.x - mark.width / 2, y: center.y - mark.height / 2,
    anchor: { kind: "atom", objectId: molecule.id, atomId: nitrogen.id }, atomAssociation: "explicit" };
  return withObjects(document, pageObjects(document).map(object =>
    object.id === molecule.id ? turned : object.id === mark.id ? sign : object));
}

/** The redrawn molecule: only atom 8 moves, to N plus 40 px toward the sign in drawn space (converted to raw). */
export function stationaryRedrawMolecule(document: ChemDraftDocument): MoleculeObject {
  const molecule = moleculeOf(document, BOC.moleculeId);
  const mark = marksOf(document)[0];
  if (!mark) throw new TypeError("The stationary fixture has no sign");
  const nitrogen = molecule.atoms[STATIONARY.nitrogenIndex]!;
  const drawnNitrogen = transformPointForObject(molecule, nitrogen);
  const center = workflow.nativeChargeMarkCenter(mark);
  const length = pointDistance(center, drawnNitrogen);
  const d = { x: (center.x - drawnNitrogen.x) / length, y: (center.y - drawnNitrogen.y) / length };
  const raw = workflow.moleculeFrameDelta(molecule, { x: STATIONARY.redrawLength * d.x, y: STATIONARY.redrawLength * d.y });
  return { ...molecule, atoms: molecule.atoms.map((atom, index) => index === STATIONARY.neighborIndex
    ? { ...atom, x: nitrogen.x + raw.x, y: nitrogen.y + raw.y } : atom) };
}

/** The angled drawing with A selected (style presets and selection transforms read the selection). */
export function selectedADrawing(angle: ElectronMarkAngle): ChemDraftDocument {
  return withSelection(electronMarkDrawing(angle), ["A"]);
}

/** `document` with `ids` removed and inserted again by addObject patches (a paste's freshly inserted objects). */
function reinserted(document: ChemDraftDocument, ids: readonly string[]): ChemDraftDocument {
  const inserted = new Set(ids);
  const without = withObjects(document, pageObjects(document).filter(object => !inserted.has(object.id)));
  return applyPatches(without, pageObjects(document).filter(object => inserted.has(object.id))
    .map(object => ({ op: "addObject" as const, pageId: firstPageOf(document).id, object })), { now: phase4Timestamp });
}

function insertedADrawing(angle: ElectronMarkAngle): ChemDraftDocument {
  return reinserted(electronMarkDrawing(angle), ["A", "m", "lp"]);
}

export interface ElectronMarkShareFixture {
  readonly name: string;
  readonly document: () => ChemDraftDocument;
  readonly moleculeId: string;
  readonly markId: string;
  readonly smiles: string;
}

/** The share fixtures rigid moves repeat on: the methyl dot and the terminal-carbon radical ion. */
export const SHARE_FIXTURES: readonly ElectronMarkShareFixture[] = [
  { name: "methyl dot", document: isolatedMethylRadicalDrawing, moleculeId: "A", markId: "dot", smiles: "[CH3]" },
  { name: "terminal-carbon radical ion", document: bocGlycineTerminalCarbonRadicalIonDrawing, moleculeId: "boc_glycine",
    markId: "m", smiles: "[CH-]C(C)(C)OC(=O)NCC(=O)O" }
];

// ---------------------------------------------------------------------------------------------
// Shared constants of the rows
// ---------------------------------------------------------------------------------------------

export const MOVE_DELTA = { x: 13, y: 7 } as const;
export const TRANSFORM_PIVOT = { x: 130, y: 140 } as const;
export const ROTATE_DEGREES = 31;
export const RESIZE_SCALE = 1.5;
// Publisher presets use page units: 12.2 pt at 0.75 pt per unit.
export const STYLE_TARGET_BOND_LENGTH = 12.2 * 4 / 3;
export const DROP_FREE_DISTANCE = 13.2;
export const DROP_BOUND_DISTANCE = 8;
export const SPACING_FACTOR = 1.1;
export const ARRANGE_GAP = 24;
export const PLACE_POINT = { x: 540, y: 430 } as const;
export const PARTIAL_CLEAN_UP_REFUSAL = "Clean Up Selection: can't move atoms with electron marks in a rotated or transformed structure yet. Clean up the whole structure, or remove the transform first.";
export const BOC_TRANSFER_STATUS = "Charge moved from N to O (O now OH, N now NH)";

export const CLEAN_UP_ENGINES: ConstrainedCleanupEngines = { relayout: relayoutMolfile2D, assertIdentity: assertConstrainedLayoutIdentity };

/** The real Clean Up stereo reader; a reader that does not load fails the row. */
export async function cleanUpStereoReader(): Promise<CleanUpStereoReader> {
  const reader = await loadCleanUpStereoReader();
  if (!reader) throw new TypeError("The clean-up stereo reader did not load");
  return reader;
}

/** Atom ids 6–9 of the clean-up molecule, no bond ids. */
export function cleanUpSelection(document: ChemDraftDocument): CleanupMoleculeSelection & { objectId: string } {
  const molecule = moleculeOf(document, "A");
  return { objectId: "A", atomIds: CLEAN_SIDE_CHAIN.map(index => molecule.atoms[index]!.id), bondIds: [] };
}

/** The constrained geometry stage of Clean Up Selection (no stereo guard). */
export function cleanUpGeometryStage(document: ChemDraftDocument, selection = cleanUpSelection(document)): ChemDraftDocument {
  return cleanUpMoleculeSelections2d(document, [selection], CLEAN_UP_ENGINES);
}

/** The guarded Clean Up Selection command (`cleanUpMoleculeSelections2dGuarded`) with its real stereo guard. */
export async function cleanUpSelectionGuarded(document: ChemDraftDocument, selection = cleanUpSelection(document)): Promise<ChemDraftDocument> {
  return workflow.cleanUpMoleculeSelections2dGuarded(document, [selection], CLEAN_UP_ENGINES,
    { deferPageOverlapCheck: true }, { stereoReader: await cleanUpStereoReader(), skipped: [] });
}

/** The style preset's own patches, label corrections included, as the command applies them. */
export function stylePresetPatches(before: ChemDraftDocument): DocumentPatch[] {
  return nativeStylePresetPatchForSelection(before, RscJournalStylePreset.id, []).patches;
}

/** The message a refused call threw. */
export function thrownMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A producer that refuses by throwing: only the message; it returned no document, and the model harness owns no history. */
function thrownRefusal(action: string, before: ChemDraftDocument, error: unknown): ElectronMarkRefusalResult {
  return { kind: "refusal", harness: "model", action, before, message: thrownMessage(error) };
}

/** A resolver refusal: its message and the document it returned (the model harness owns no history). */
function resolverRefusal(action: string, before: ChemDraftDocument,
  resolved: { document: ChemDraftDocument; status?: string }): ElectronMarkRefusalResult {
  return { kind: "refusal", harness: "model", action, before, after: resolved.document, message: resolved.status ?? "" };
}

// ---------------------------------------------------------------------------------------------
// Model drivers
// ---------------------------------------------------------------------------------------------

type ModelSpec = Omit<ElectronMarkModelProducer, "id" | "family" | "harness" | "driver"> & {
  readonly run: (input: ElectronMarkDriverInput) => ElectronMarkProducerResult | Promise<ElectronMarkProducerResult>;
};

/**
 * The checks the model suite runs on an accepted edit of a row. Each row lists exactly what its tests
 * run: `near-owner` only where a carried atom-linked mark on an uncrowded fixture is judged by its
 * unchanged distance (the Boc-glycine branch of rotate-parts is crowded), `refusal-message` only where
 * the row refuses. The model harness owns no
 * history, so no model row declares `unchanged-history`.
 */
const MODEL_EDIT_CHECKS: readonly ElectronMarkCheck[] = ["commit-guard", "object-ids", "owners", "live-links", "literal-sums",
  "base-charge", "graph", "identity", "row-geometry", "save-reopen"];
const NEAR_OWNER_EDIT_CHECKS: readonly ElectronMarkCheck[] = [...MODEL_EDIT_CHECKS, "near-owner"];

function model<Id extends ElectronMarkModelProducerId>(id: Id, spec: ModelSpec): ElectronMarkModelProducer & { readonly id: Id } {
  const { run, ...rest } = spec;
  return { id, family: "model", harness: "model", ...rest, driver: async input => run(input) };
}

/** A selection transform as MainWindow commits it: the transform, then the mark resolver, then the policy with its ids. */
export function selectionTransform(action: string, before: ChemDraftDocument, transformed: ChemDraftDocument,
  policyFor: (ids: ReadonlySet<string>) => CommitChemistryPolicy, follow: { motion?: workflow.AtomMotion } = {}): ElectronMarkProducerResult {
  const resolved = resolveElectronMarksInSelectionTransform(before, transformed, follow);
  if (resolved.refused) return resolverRefusal(action, before, resolved);
  return commitModelEdit(action, before, resolved.document, policyFor(resolved.independentlyMovedMarkIds), {
    status: resolved.status, independentlyMovedMarkIds: resolved.independentlyMovedMarkIds, stages: { transformed }
  });
}

/** A keyboard nudge of the current selection: `moveCanvasSelectionWithPositions`, then the resolver. */
export function nudgeSelection(action: string, fixture: ChemDraftDocument): ElectronMarkProducerResult {
  const moved = workflow.moveCanvasSelectionWithPositions(fixture, [], MOVE_DELTA);
  return selectionTransform(action, fixture, moved.document, ids => selectionTransformChemistry("move", ids));
}

/** Drop the free + at `distance` px outward (along the drawing's turn) from the isolated atom; the pointer is the translated center. */
export function dropFreeMark(fixture: ChemDraftDocument, angle: ElectronMarkAngle, distance: number): ElectronMarkProducerResult {
  const atom = drawnAtom(fixture, "I", "n");
  const radians = angle * Math.PI / 180;
  const center = { x: atom.x + distance * Math.cos(radians), y: atom.y + distance * Math.sin(radians) };
  return dropMarkAt(`drop + at ${distance} px`, fixture, "free", center);
}

/** `dropElectronMark` with the pointer at the translated center, committed with its own independent set. */
function dropMarkAt(action: string, fixture: ChemDraftDocument, markId: string, center: Point): ElectronMarkProducerResult {
  const mark = markOf(fixture, markId);
  const result = dropElectronMark(fixture, markId, { x: center.x - mark.width / 2, y: center.y - mark.height / 2 }, center);
  if (result.refused) return resolverRefusal(action, fixture, result);
  return commitModelEdit(action, fixture, result.document,
    withIndependentlyMovedMarks(CHEMISTRY_EDIT, result.independentlyMovedMarkIds),
    { status: result.status, undoLabel: result.undoLabel, independentlyMovedMarkIds: result.independentlyMovedMarkIds });
}

/** The unturned Boc-glycine sign dropped from N onto the drawn carbonyl O. */
export function dropBocSignOnCarbonylOxygen(): ElectronMarkProducerResult {
  const { document, carbonylOxygen } = electronMarkDropFixture();
  const mark = marksOf(document)[0];
  if (!mark) throw new TypeError("The drop fixture has no sign");
  return dropMarkAt("drop the sign on O", document, mark.id, drawnAtom(document, BOC.moleculeId, carbonylOxygen.id));
}

/** Place a mark with the charge tool on O of A (lone pairs and dots use the same producer). */
export function placeOnOxygen(fixture: ChemDraftDocument, spec: workflow.NativeElectronMarkSpec): ElectronMarkEditResult {
  const next = workflow.applyChargeToolAtNativeAtom(fixture, spec, { kind: "atom", objectId: "A", atomId: "o", distanceToPointer: 0 });
  return commitModelEdit(`place ${spec.kind} on O`, fixture, next, chemistryEditOf(["A"]));
}

function stylePresetEdit(before: ChemDraftDocument): ElectronMarkEditResult {
  return commitModelEdit("RSC journal style on A", before, applyPatches(before, stylePresetPatches(before), { now: phase4Timestamp }),
    PRESERVE_CHEMISTRY);
}

/** The stationary redraw: atom 8 moves, N and the frame stay, and the carried sign is placed beside N. */
function stationaryRedrawEdit(fixture: ChemDraftDocument): ElectronMarkEditResult {
  const molecule = moleculeOf(fixture, BOC.moleculeId);
  const redrawn: MoleculeObject = { ...molecule, atoms: stationaryRedrawMolecule(fixture).atoms };
  const next = applyPatches(fixture, [
    { op: "updateObject", objectId: molecule.id, changes: { atoms: redrawn.atoms } },
    ...workflow.carriedElectronMarkPatches(firstPageOf(fixture), molecule, redrawn)
  ], { now: phase4Timestamp });
  return commitModelEdit("redraw atom 8", fixture, next, PRESERVE_CHEMISTRY);
}

const MODEL_PRODUCERS = {
  "place-atom": model("place-atom", {
    boundary: { kind: "policy", policy: "chemistryEditOf([A]): a charge placed on an atom" },
    checks: NEAR_OWNER_EDIT_CHECKS, results: ["edit"], fixture: unmarkedOxygenDrawing,
    run: ({ fixture }) => placeOnOxygen(fixture, { kind: "charge", charge: -1 })
  }),
  "place-point": model("place-point", {
    boundary: { kind: "policy", policy: "CHEMISTRY_EDIT: the point-based charge tool" },
    checks: NEAR_OWNER_EDIT_CHECKS, results: ["edit"], fixture: clearPointDrawing,
    run: ({ fixture }) => commitModelEdit("place + at (540,430)", fixture,
      workflow.applyChargeToolAtPoint(fixture, 1, PLACE_POINT), CHEMISTRY_EDIT)
  }),
  "drop-mark": model("drop-mark", {
    boundary: { kind: "policy", policy: "withIndependentlyMovedMarks(CHEMISTRY_EDIT, result.independentlyMovedMarkIds)" },
    checks: NEAR_OWNER_EDIT_CHECKS, results: ["edit", "refusal"], fixture: isolatedAtomDrawing,
    run: ({ angle, fixture }) => dropFreeMark(fixture, angle, DROP_BOUND_DISTANCE)
  }),
  "nudge-mark": model("nudge-mark", {
    boundary: { kind: "policy", policy: "selectionTransformChemistry('move', resolved.independentlyMovedMarkIds)" },
    checks: NEAR_OWNER_EDIT_CHECKS, results: ["edit", "refusal"], fixture: angle => withSelection(electronMarkDrawing(angle), ["free"]),
    run: ({ fixture }) => nudgeSelection("nudge the free mark", fixture)
  }),
  "move-object": model("move-object", {
    boundary: { kind: "policy", policy: "selectionTransformChemistry('move'), no ids" },
    checks: NEAR_OWNER_EDIT_CHECKS, results: ["edit"], fixture: electronMarkDrawing,
    run: ({ fixture }) => moveObjectEdit(fixture, "A")
  }),
  "move-selection": model("move-selection", {
    boundary: { kind: "policy", policy: "selectionTransformChemistry('move', result.independentlyMovedMarkIds)" },
    checks: NEAR_OWNER_EDIT_CHECKS, results: ["edit"], fixture: electronMarkDrawing,
    run: ({ fixture }) => moveSelectionEdit(fixture, ["A", "B"], "A", "o")
  }),
  "move-group": model("move-group", {
    boundary: { kind: "policy", policy: "selectionTransformChemistry('move'), no ids" },
    checks: NEAR_OWNER_EDIT_CHECKS, results: ["edit"], fixture: groupedDrawing,
    run: ({ fixture }) => moveGroupEdit(fixture)
  }),
  "move-parts": model("move-parts", {
    boundary: { kind: "policy", policy: "preserveChemistry('move'), no ids" },
    checks: NEAR_OWNER_EDIT_CHECKS, results: ["edit"], fixture: electronMarkDrawing,
    run: ({ fixture }) => {
      const moved = workflow.moveNativeMoleculeParts(fixture, { kind: "parts", objectId: "A", atomIds: ["o"], bondIds: [] }, MOVE_DELTA);
      const resolved = resolveElectronMarksAfterMoleculePartMove(fixture, moved);
      return commitModelEdit("drag O", fixture, resolved.document, preserveChemistry("move"),
        { status: resolved.status, stages: { transformed: moved } });
    }
  }),
  "nudge-selection": model("nudge-selection", {
    boundary: { kind: "policy", policy: "selectionTransformChemistry('move', resolved.independentlyMovedMarkIds)" },
    checks: NEAR_OWNER_EDIT_CHECKS, results: ["edit", "refusal"], fixture: selectedADrawing,
    run: ({ fixture }) => nudgeSelection("nudge A", fixture)
  }),
  "translate-inserted": model("translate-inserted", {
    boundary: { kind: "policy", policy: "preserveChemistry('paste'), no ids" },
    checks: NEAR_OWNER_EDIT_CHECKS, results: ["edit"], fixture: insertedADrawing,
    run: ({ fixture }) => translateInsertedEdit(fixture, ["A", "m", "lp"])
  }),
  "translate-page": model("translate-page", {
    boundary: { kind: "policy", policy: "PRESERVE_CHEMISTRY, no ids" },
    checks: NEAR_OWNER_EDIT_CHECKS, results: ["edit"], fixture: electronMarkDrawing,
    run: ({ fixture }) => translatePageEdit(fixture)
  }),
  rotate: model("rotate", {
    boundary: { kind: "policy", policy: "selectionTransformChemistry('rotate', resolved.independentlyMovedMarkIds)" },
    checks: NEAR_OWNER_EDIT_CHECKS, results: ["edit", "refusal"], fixture: angle => withSelection(stereoDrawing(angle), ["A"]),
    run: ({ fixture }) => rotateEdit(fixture, "A")
  }),
  "rotate-parts": model("rotate-parts", {
    boundary: { kind: "policy", policy: "selectionTransformChemistry('rotate', resolved.independentlyMovedMarkIds)" },
    checks: MODEL_EDIT_CHECKS, results: ["edit", "refusal"], fixture: bocBranchDrawing,
    run: ({ fixture }) => selectionTransform("turn the acid branch 31°", fixture,
      workflow.rotateNativeMoleculeParts(fixture, bocBranchParts(fixture), ROTATE_DEGREES),
      ids => selectionTransformChemistry("rotate", ids), { motion: "turn" })
  }),
  flip: model("flip", {
    boundary: { kind: "policy", policy: "flipChemistry(undefined, resolved.independentlyMovedMarkIds)" },
    checks: NEAR_OWNER_EDIT_CHECKS, results: ["edit", "refusal"], fixture: angle => withSelection(stereoDrawing(angle), ["A"]),
    run: ({ fixture }) => flipEdit(fixture, "A")
  }),
  "flip-bond": model("flip-bond", {
    boundary: { kind: "policy", policy: "chemistryEditOf([host], \"change this double bond's E/Z\")" },
    checks: NEAR_OWNER_EDIT_CHECKS, results: ["edit", "refusal"], fixture: difluoroethyleneDrawing,
    run: ({ fixture }) => {
      const targets = [{ objectId: "E", bondId: flipBondFluorine(moleculeOf(fixture, "E")).bond.id }];
      const disabled = workflow.nativeBondStereoFlipDisabledReason(fixture, targets, perceiveDoubleBondStereoFromMolfile);
      if (disabled !== undefined) return { kind: "refusal", harness: "model", action: "flip E/Z", before: fixture, message: disabled };
      const next = workflow.applyMoleculeBondStereo(fixture, targets, "flipped", perceiveDoubleBondStereoFromMolfile);
      return commitModelEdit("flip E/Z", fixture, next, chemistryEditOf(["E"], "change this double bond's E/Z"));
    }
  }),
  resize: model("resize", {
    boundary: { kind: "policy", policy: "selectionTransformChemistry('resize', resolved.independentlyMovedMarkIds)" },
    checks: MODEL_EDIT_CHECKS, results: ["edit", "refusal"], fixture: selectedADrawing,
    run: ({ fixture }) => selectionTransform("resize A 1.5×", fixture,
      workflow.scaleDocumentObjectsAroundPoint(fixture, ["A"], TRANSFORM_PIVOT, RESIZE_SCALE, RESIZE_SCALE),
      ids => selectionTransformChemistry("resize", ids))
  }),
  align: model("align", {
    boundary: { kind: "policy", policy: "selectionTransformChemistry(undefined, resolved.independentlyMovedMarkIds)" },
    checks: NEAR_OWNER_EDIT_CHECKS, results: ["edit", "refusal"], fixture: arrangementDrawing,
    // MainWindow passes null warnings (geometry only; the mark checks run in the resolver), as here.
    run: ({ fixture }) => selectionTransform("align left", fixture, workflow.alignSelectedDocumentObjects(fixture, "left", null),
      ids => selectionTransformChemistry(undefined, ids))
  }),
  distribute: model("distribute", {
    boundary: { kind: "policy", policy: "selectionTransformChemistry(undefined, resolved.independentlyMovedMarkIds)" },
    checks: NEAR_OWNER_EDIT_CHECKS, results: ["edit", "refusal"], fixture: arrangementDrawing,
    run: ({ fixture }) => selectionTransform("distribute horizontally by centers", fixture,
      workflow.distributeSelectedDocumentObjects(fixture, "horizontal", "centers", null), ids => selectionTransformChemistry(undefined, ids))
  }),
  arrange: model("arrange", {
    boundary: { kind: "policy", policy: "selectionTransformChemistry(undefined, resolved.independentlyMovedMarkIds)" },
    checks: NEAR_OWNER_EDIT_CHECKS, results: ["edit", "refusal"], fixture: arrangementDrawing,
    run: ({ fixture }) => {
      const arranged = workflow.arrangeSelectedDocumentObjects(fixture, "row", { gap: ARRANGE_GAP });
      return withStatus(selectionTransform("arrange in a row", fixture, arranged.document,
        ids => selectionTransformChemistry(undefined, ids)), arranged.status);
    }
  }),
  spacing: model("spacing", {
    boundary: { kind: "policy", policy: "selectionTransformChemistry(undefined, resolved.independentlyMovedMarkIds)" },
    checks: NEAR_OWNER_EDIT_CHECKS, results: ["edit", "refusal"], fixture: arrangementDrawing,
    run: ({ fixture }) => {
      const spaced = workflow.adjustArrangementSpacing(fixture, SPACING_FACTOR);
      if (!spaced.ok) return { kind: "refusal", harness: "model", action: "spacing 1.1", before: fixture, after: spaced.document, message: spaced.status };
      return withStatus(selectionTransform("spacing 1.1", fixture, spaced.document, ids => selectionTransformChemistry(undefined, ids)), spaced.status);
    }
  }),
  "clean-2d": model("clean-2d", {
    boundary: { kind: "policy", policy: "PRESERVE_CHEMISTRY: guarded whole-molecule Clean Up (cleanUpNativeMolecules2dGuarded)" },
    checks: NEAR_OWNER_EDIT_CHECKS, results: ["edit"], fixture: angle => cleanUpDrawing(angle),
    run: async ({ fixture }) => {
      const next = await workflow.cleanUpNativeMolecules2dGuarded(fixture, ["A"], { stereoReader: await cleanUpStereoReader(), skipped: [] });
      return commitModelEdit("Clean Up A", fixture, next, PRESERVE_CHEMISTRY);
    }
  }),
  "clean-selection": model("clean-selection", {
    boundary: { kind: "policy", policy: "PRESERVE_CHEMISTRY: constrained geometry stage, then guarded Clean Up Selection" },
    checks: [...NEAR_OWNER_EDIT_CHECKS, "refusal-message"], results: ["edit", "refusal"], fixture: angle => cleanUpDrawing(angle),
    // The guarded command decides acceptance; the constrained geometry stage is pinned on its own
    // (`stages.geometry`) once the command accepts. The suite calls each stage directly as well.
    run: async ({ fixture }) => {
      const selection = cleanUpSelection(fixture);
      let next: ChemDraftDocument;
      try {
        next = await cleanUpSelectionGuarded(fixture, selection);
      } catch (error) {
        return thrownRefusal("Clean Up Selection", fixture, error);
      }
      return commitModelEdit("Clean Up Selection", fixture, next, PRESERVE_CHEMISTRY,
        { stages: { geometry: cleanUpGeometryStage(fixture, selection) } });
    }
  }),
  "clean-engine": model("clean-engine", {
    boundary: { kind: "policy", policy: "PRESERVE_CHEMISTRY: guarded engine candidate selection (prepareGuardedCleanUpEngineRelayout)" },
    checks: NEAR_OWNER_EDIT_CHECKS, results: ["edit"], fixture: angle => cleanUpDrawing(angle),
    run: async ({ fixture }) => {
      const warnings: string[] = [];
      const stereoReader = await cleanUpStereoReader();
      const next = await workflow.prepareGuardedCleanUpEngineRelayout(fixture, "A", relayoutMolfile2D, () => createRdkit2DRelayouts(),
        { targetBondLengthPx: CLEAN_BOND_LENGTH, warnings, perceiveStereo: perceiveStereoCentersFromMolfile },
        { stereoReader, skipped: [], verifiedByNativeGraph: new Set<string>() });
      return commitModelEdit("engine Clean Up A", fixture, next, PRESERVE_CHEMISTRY);
    }
  }),
  "style-preset": model("style-preset", {
    boundary: { kind: "policy", policy: "PRESERVE_CHEMISTRY: a style change" },
    checks: MODEL_EDIT_CHECKS, results: ["edit"], fixture: selectedADrawing,
    run: ({ fixture }) => stylePresetEdit(fixture)
  }),
  "stationary-redraw": model("stationary-redraw", {
    boundary: { kind: "policy", policy: "PRESERVE_CHEMISTRY" },
    checks: MODEL_EDIT_CHECKS, results: ["edit"], fixture: stationaryRedrawDrawing,
    run: ({ fixture }) => stationaryRedrawEdit(fixture)
  })
} as const satisfies { readonly [Id in ElectronMarkModelProducerId]: ElectronMarkModelProducer & { readonly id: Id } };

function withStatus(result: ElectronMarkProducerResult, status: string): ElectronMarkProducerResult {
  return result.kind === "edit" ? { ...result, status } : result;
}

function moveObjectEdit(fixture: ChemDraftDocument, moleculeId: string): ElectronMarkEditResult {
  const molecule = moleculeOf(fixture, moleculeId);
  return commitModelEdit(`move ${moleculeId}`, fixture, workflow.moveDocumentObject(fixture, moleculeId,
    { x: molecule.x + MOVE_DELTA.x, y: molecule.y + MOVE_DELTA.y }), selectionTransformChemistry("move"));
}

function moveSelectionEdit(fixture: ChemDraftDocument, objectIds: readonly string[], grabbedId: string, grabbedAtomId: string): ElectronMarkEditResult {
  const grab = drawnAtom(fixture, grabbedId, grabbedAtomId);
  const result = dropElectronMarksInSelection(fixture, objectIds, MOVE_DELTA,
    { grabbedObjectId: grabbedId, point: { x: grab.x + MOVE_DELTA.x, y: grab.y + MOVE_DELTA.y } });
  return commitModelEdit(`drag ${objectIds.join("+")}`, fixture, result.document,
    selectionTransformChemistry("move", result.independentlyMovedMarkIds),
    { status: result.status, independentlyMovedMarkIds: result.independentlyMovedMarkIds });
}

function moveGroupEdit(fixture: ChemDraftDocument): ElectronMarkEditResult {
  return commitModelEdit("move the molecule+text group", fixture,
    workflow.moveDocumentObjects(fixture, ["g"], MOVE_DELTA.x, MOVE_DELTA.y), selectionTransformChemistry("move"));
}

function translateInsertedEdit(fixture: ChemDraftDocument, ids: readonly string[]): ElectronMarkEditResult {
  return commitModelEdit("translate the inserted objects", fixture,
    workflow.translateInsertedDocumentObjects(fixture, ids, MOVE_DELTA.x, MOVE_DELTA.y), preserveChemistry("paste"));
}

function translatePageEdit(fixture: ChemDraftDocument): ElectronMarkEditResult {
  return commitModelEdit("translate the page", fixture,
    workflow.translateDocumentPage(fixture, firstPageOf(fixture).id, MOVE_DELTA.x, MOVE_DELTA.y), PRESERVE_CHEMISTRY);
}

function rotateEdit(fixture: ChemDraftDocument, moleculeId: string): ElectronMarkProducerResult {
  return selectionTransform(`turn ${moleculeId} 31°`, fixture,
    workflow.rotateDocumentObjectsAroundPoint(fixture, [moleculeId], TRANSFORM_PIVOT, ROTATE_DEGREES),
    ids => selectionTransformChemistry("rotate", ids), { motion: "turn" });
}

function flipEdit(fixture: ChemDraftDocument, moleculeId: string): ElectronMarkProducerResult {
  // "vertical" mirrors across the horizontal line through the pivot (y → 2·140 − y).
  return selectionTransform(`mirror ${moleculeId}`, fixture,
    workflow.flipDocumentObjectsAroundPoint(fixture, [moleculeId], TRANSFORM_PIVOT, "vertical"),
    ids => flipChemistry(undefined, ids), { motion: "mirror" });
}

/** The rigid moves the share fixtures repeat. */
export const SHARE_RIGID_IDS = ["move-object", "move-selection", "move-group", "nudge-selection", "translate-inserted",
  "translate-page", "rotate", "flip"] as const satisfies readonly ElectronMarkModelProducerId[];
export type ElectronMarkShareRigidId = typeof SHARE_RIGID_IDS[number];

/** One rigid move of a share fixture through the same producer and policy as its row. */
export function shareRigidMove(id: ElectronMarkShareRigidId, share: ElectronMarkShareFixture): ElectronMarkProducerResult {
  const base = share.document();
  const atomId = moleculeOf(base, share.moleculeId).atoms[0]!.id;
  switch (id) {
    case "move-object": return moveObjectEdit(base, share.moleculeId);
    case "move-selection": return moveSelectionEdit(base, [share.moleculeId], share.moleculeId, atomId);
    case "move-group": return moveGroupEdit(groupedWithText(base, share.moleculeId));
    case "nudge-selection": return nudgeSelection(`nudge ${share.name}`, withSelection(base, [share.moleculeId]));
    case "translate-inserted": return translateInsertedEdit(reinserted(base, [share.moleculeId, share.markId]), [share.moleculeId, share.markId]);
    case "translate-page": return translatePageEdit(base);
    case "rotate": return rotateEdit(withSelection(base, [share.moleculeId]), share.moleculeId);
    case "flip": return flipEdit(withSelection(base, [share.moleculeId]), share.moleculeId);
  }
}

// ---------------------------------------------------------------------------------------------
// Delegated entries
// ---------------------------------------------------------------------------------------------

// Check lists of the delegated rows, each named for what the suite that runs the row reads from its
// declared result kinds (ELECTRON_MARK_CHECK_RESULTS). The payload suite (M-01c3) and the mounted
// suites (M-01c2, M-01c4, M-01c5) run exactly these for their rows.
const COMMITTED_CHECKS: readonly ElectronMarkCheck[] = ["commit-guard", "object-ids", "owners", "live-links", "literal-sums",
  "base-charge", "graph", "identity", "save-reopen"];
const PAYLOAD_CONTENT_CHECKS: readonly ElectronMarkCheck[] = ["payload-source", "owners", "live-links", "literal-sums", "base-charge", "identity"];
const ADMITTED_CHECKS: readonly ElectronMarkCheck[] = ["session-admission", "owners", "live-links", "literal-sums", "identity"];
const MOUNTED_COMMIT_CHECKS: readonly ElectronMarkCheck[] = ["commit-guard", "owners", "live-links", "literal-sums", "base-charge", "identity"];

function payloadEntry<Id extends ElectronMarkPayloadProducerId>(id: Id, boundary: ElectronMarkBoundary,
  results: readonly ElectronMarkResultKind[], checks: readonly ElectronMarkCheck[]): ElectronMarkPayloadProducer & { readonly id: Id } {
  return { id, family: "payload", harness: "model", boundary, checks, results, driver: async input => {
    const callback = input.payload?.[id];
    if (!callback) throw new Error(`No payload callback for producer ${id}`);
    return callback({ angle: input.angle, fixture: input.fixture });
  } };
}

function mountedEntry<Id extends ElectronMarkMountedProducerId>(id: Id, boundary: ElectronMarkBoundary,
  results: readonly ElectronMarkResultKind[], checks: readonly ElectronMarkCheck[]): ElectronMarkMountedProducer & { readonly id: Id } {
  return { id, family: "mounted", harness: "mounted", boundary, checks, results, driver: async input => {
    const callback = input.mounted?.[id];
    if (!callback) throw new Error(`No mounted callback for producer ${id}`);
    return callback({ angle: input.angle, fixture: input.fixture });
  } };
}

const policy = (text: string): ElectronMarkBoundary => ({ kind: "policy", policy: text });
const independent = (witness: string): ElectronMarkBoundary => ({ kind: "independent", witness });

export const ELECTRON_MARK_PRODUCERS: ElectronMarkProducerTable = Object.freeze({
  ...MODEL_PRODUCERS,
  duplicate: payloadEntry("duplicate", policy("preserveChemistry('duplicate')"), ["edit"], COMMITTED_CHECKS),
  "copy-whole": payloadEntry("copy-whole", independent("clipboard payload of the whole molecule"), ["payload"], PAYLOAD_CONTENT_CHECKS),
  "copy-parts": payloadEntry("copy-parts", independent("clipboard payload of selected parts"), ["payload"], PAYLOAD_CONTENT_CHECKS),
  paste: payloadEntry("paste", policy("preserveChemistry('paste')"), ["edit"], COMMITTED_CHECKS),
  cut: payloadEntry("cut", policy("CHEMISTRY_EDIT: cut removes"), ["edit", "payload"], [...COMMITTED_CHECKS, "payload-source"]),
  delete: payloadEntry("delete", policy("CHEMISTRY_EDIT: delete"), ["edit"], COMMITTED_CHECKS),
  erase: payloadEntry("erase", policy("CHEMISTRY_EDIT: eraser click"), ["edit"], COMMITTED_CHECKS),
  sweep: payloadEntry("sweep", policy("CHEMISTRY_EDIT: eraser sweep"), ["edit"], COMMITTED_CHECKS),
  "delete-parts": payloadEntry("delete-parts", policy("CHEMISTRY_EDIT: part delete"), ["edit"], COMMITTED_CHECKS),
  // Stage 1 has no refusal fixture for label edit, label clear, bond, chain, template or merge: their
  // refusals (and the refusal-message check) are registered at stage 4. The rows declare only what runs.
  "label-edit": payloadEntry("label-edit", policy("CHEMISTRY_EDIT: label edit"), ["edit", "refusal"], COMMITTED_CHECKS),
  "label-clear": payloadEntry("label-clear", policy("CHEMISTRY_EDIT: label clear"), ["edit", "refusal"], COMMITTED_CHECKS),
  bond: payloadEntry("bond", policy("structureEditChemistry('bond')"), ["edit", "refusal"], COMMITTED_CHECKS),
  chain: payloadEntry("chain", policy("structureEditChemistry('chain')"), ["edit", "refusal"], COMMITTED_CHECKS),
  template: payloadEntry("template", policy("structureEditChemistry('template')"), ["edit", "refusal"], COMMITTED_CHECKS),
  merge: payloadEntry("merge", policy("structureEditChemistry('merge')"), ["edit", "refusal"], COMMITTED_CHECKS),
  "editor-save": payloadEntry("editor-save", policy("structureEditorChemistry(host)"), ["edit", "refusal"], [...COMMITTED_CHECKS, "refusal-message"]),
  "mol-import": payloadEntry("mol-import", independent("MOL reader output"), ["payload", "admission"], [...PAYLOAD_CONTENT_CHECKS, "session-admission"]),
  "cdxml-import": payloadEntry("cdxml-import", independent("CDXML reader output"), ["payload", "admission"], [...PAYLOAD_CONTENT_CHECKS, "session-admission"]),
  "retained-preview": mountedEntry("retained-preview", independent("painted frames of the retained preview"), ["preview"], ["painted-frames", "row-geometry"]),
  spin: mountedEntry("spin", policy("Spin 3D commit"), ["edit", "refusal"], [...MOUNTED_COMMIT_CHECKS, "refusal-message", "unchanged-history"]),
  "spin-preview": mountedEntry("spin-preview", independent("painted Spin frames"), ["preview"], ["painted-frames", "row-geometry"]),
  "rotate-model": mountedEntry("rotate-model", policy("3D model rotation commit"), ["edit", "preview", "refusal"],
    [...MOUNTED_COMMIT_CHECKS, "painted-frames", "refusal-message", "unchanged-history"]),
  "clean-3d": mountedEntry("clean-3d", policy("3D Clean Up commit"), ["edit", "refusal"], [...MOUNTED_COMMIT_CHECKS, "refusal-message", "unchanged-history"]),
  "interactive-3d": mountedEntry("interactive-3d", policy("Interactive 3D commit"), ["admission", "refusal"],
    ["session-admission", "refusal-message", "unchanged-history"]),
  "plugin-write": mountedEntry("plugin-write", policy("PLUGIN_WRITE"), ["edit", "refusal"], [...MOUNTED_COMMIT_CHECKS, "refusal-message", "unchanged-history"]),
  "assistant-write": mountedEntry("assistant-write", policy("PLUGIN_WRITE: assistant transaction"), ["edit", "refusal"],
    [...MOUNTED_COMMIT_CHECKS, "refusal-message", "unchanged-history"]),
  "save-open": mountedEntry("save-open", independent("saved payload and reopened tab"), ["payload", "admission"],
    ["payload-source", "session-admission", "owners", "live-links", "literal-sums", "identity"]),
  "first-commit": mountedEntry("first-commit", policy("first commit of an opened tab"), ["edit"], MOUNTED_COMMIT_CHECKS),
  cancel: mountedEntry("cancel", independent("unchanged drawing and history after cancel"), ["refusal", "preview"], ["painted-frames", "unchanged-history"]),
  "live-preview": mountedEntry("live-preview", independent("painted live frames"), ["preview"], ["painted-frames", "row-geometry"]),
  undo: mountedEntry("undo", independent("history step back"), ["edit"], ["owners", "live-links", "literal-sums", "identity"]),
  redo: mountedEntry("redo", independent("history step forward"), ["edit"], ["owners", "live-links", "literal-sums", "identity"]),
  export: mountedEntry("export", independent("export payload"), ["payload"], ["payload-source"]),
  "initial-document": mountedEntry("initial-document", independent("session admission of the first tab"), ["admission"], ADMITTED_CHECKS),
  "tab-restore": mountedEntry("tab-restore", independent("session admission of a restored tab"), ["admission"], ADMITTED_CHECKS),
  "session-restore": mountedEntry("session-restore", independent("session admission of a restored session"), ["admission"], ADMITTED_CHECKS),
  "refused-restore": mountedEntry("refused-restore", independent("refused session admission"), ["admission", "refusal"],
    ["session-admission", "refusal-message", "unchanged-history"])
});

/** The model entries, narrowed at run time. */
export function modelProducer(id: ElectronMarkModelProducerId): ElectronMarkModelProducer {
  const producer: ElectronMarkProducer = ELECTRON_MARK_PRODUCERS[id];
  if (producer.family !== "model") throw new TypeError(`${id} is not a model producer`);
  return producer;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** `record` without its `key`; the record itself when it has none. */
function withoutKey(record: Record<string, unknown>, key: string): Record<string, unknown> {
  if (!Object.prototype.hasOwnProperty.call(record, key)) return record;
  return Object.fromEntries(Object.entries(record).filter(([name]) => name !== key));
}

/**
 * A page's or object's `compatibility` record (CompatibilityMetadataSchema) without its diagnostic
 * `warnings`, or `undefined` when nothing else is left but the schema default (an empty `unknown`): such
 * a record reads the same as an absent one. Every other field (`sourceFormat`, `originalId` and the whole
 * `unknown` map, keys and values verbatim) is data: the layout engine reads enhanced stereochemistry from
 * `compatibility.unknown`, and the exporter reads `originalId` and `sourceFormat`.
 */
function compatibilityData(value: unknown): unknown {
  if (!isRecord(value)) return value;
  const data = withoutKey(value, "warnings");
  const onlyEmptyUnknown = Object.entries(data).every(([key, field]) => key === "unknown" && isRecord(field) && Object.keys(field).length === 0);
  return onlyEmptyUnknown ? undefined : data;
}

/** A record with `compatibility` reduced to its data (`compatibilityData`); the key goes when no data is left. */
function withCompatibilityData(record: Record<string, unknown>): Record<string, unknown> {
  // A compatibility key present with `undefined` is not a record: it stays, and still differs from an absent one.
  if (!isRecord(record.compatibility)) return record;
  const data = compatibilityData(record.compatibility);
  return data === undefined ? withoutKey(record, "compatibility") : { ...record, compatibility: data };
}

/** Each record of a list without its `warnings` key; anything that is not such a list is left as it is. */
function listWithoutWarnings(value: unknown): unknown {
  return Array.isArray(value) ? value.map(item => isRecord(item) ? withoutKey(item, "warnings") : item) : value;
}

/**
 * An object's drawing and chemistry data: its record with the diagnostic warning lists the schema
 * defines for it set aside, and nothing else. Those places are the object's compatibility warnings
 * (BaseObjectSchema), a molecule's chemistry metadata warnings (ChemicalMetadataSchema), each of its
 * superatoms' and R-group displays' warnings (SuperatomMetadataSchema, RGroupDisplaySchema), and a
 * mechanism arrow's own warnings (MechanismArrowObjectSchema). A key named `warnings` anywhere else
 * (an atom id in `compatibility.unknown`, say) is data and is compared.
 */
function objectDrawingData(object: unknown): unknown {
  if (!isRecord(object)) return object;
  let data = withCompatibilityData(object);
  if (data.type === "molecule") {
    if (isRecord(data.chemistry)) data = { ...data, chemistry: withoutKey(data.chemistry, "warnings") };
    if (Object.prototype.hasOwnProperty.call(data, "superatoms")) data = { ...data, superatoms: listWithoutWarnings(data.superatoms) };
    if (Object.prototype.hasOwnProperty.call(data, "rGroups")) data = { ...data, rGroups: listWithoutWarnings(data.rGroups) };
  }
  if (data.type === "mechanism-arrow") data = withoutKey(data, "warnings");
  return data;
}

/** A page's drawing and chemistry data: its compatibility warnings set aside, and each object's (`objectDrawingData`). */
function pageDrawingData(page: unknown): unknown {
  if (!isRecord(page)) return page;
  const data = withCompatibilityData(page);
  return Array.isArray(data.objects) ? { ...data, objects: data.objects.map(objectDrawingData) } : data;
}

/**
 * Structural equality that tells an absent key from one present with `undefined`, and an array hole
 * from an element present with `undefined`. It skips nothing: the diagnostic places are set aside
 * before it runs (`pageDrawingData`).
 */
function strictlyEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let index = 0; index < a.length; index += 1) {
      if ((index in a) !== (index in b) || !strictlyEqual(a[index], b[index])) return false;
    }
    return true;
  }
  if (!isRecord(a) || !isRecord(b)) return false;
  const aKeys = Object.keys(a), bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every(key => Object.prototype.hasOwnProperty.call(b, key) && strictlyEqual(a[key], b[key]));
}

/**
 * True when the two documents draw the same pages, comparing drawing and chemistry data only: a clone
 * of the drawing is not an edit, nor is one that changes only a diagnostic warning list at one of its
 * schema-defined places (`objectDrawingData`). A change to compatibility data the drawing or chemistry
 * reads (enhanced stereochemistry in `compatibility.unknown`, say) is a change, whatever its keys are named.
 */
export function sameDrawing(a: ChemDraftDocument, b: ChemDraftDocument): boolean {
  return strictlyEqual(a.pages.map(pageDrawingData), b.pages.map(pageDrawingData));
}

/** True when some page of the document holds an object. */
function hasDrawing(document: ChemDraftDocument): boolean {
  return document.pages.some(page => page.objects.length > 0);
}

/**
 * True when the result carries something to judge for its kind: an edit changes the drawing, a
 * refusal has a message, every painted frame draws something, a payload is not empty (`""` and a
 * zero-length byte array are not payloads) and an output drawing is not empty, an admission has a state.
 */
export function hasObservation(result: ElectronMarkProducerResult): boolean {
  switch (result.kind) {
    case "edit": return !sameDrawing(result.next, result.before);
    case "refusal": return result.message.length > 0;
    case "preview": return result.frames.length > 0 && result.frames.every(hasDrawing);
    case "payload": {
      if (result.payload !== undefined && result.payload.length === 0) return false;
      if (result.output !== undefined && !hasDrawing(result.output)) return false;
      return result.payload !== undefined || result.output !== undefined;
    }
    case "admission": return result.sessionState.length > 0;
  }
}

/** A lookup that may lack an entry (the exhaustive table never does; a suite's own table may). */
export type ElectronMarkProducerLookup = Readonly<Partial<Record<ElectronMarkProducerId, ElectronMarkProducer>>>;

/**
 * Run one producer: a missing entry or driver, a missing callback, an empty observation, a harness
 * that differs from the entry's or a result kind the entry does not declare fails.
 */
export async function runElectronMarkProducer(id: ElectronMarkProducerId, input: ElectronMarkDriverInput,
  table: ElectronMarkProducerLookup = ELECTRON_MARK_PRODUCERS): Promise<ElectronMarkProducerResult> {
  const producer = table[id];
  if (!producer || typeof producer.driver !== "function") throw new Error(`No driver for producer ${id}`);
  const result = await producer.driver(input);
  if (!producer.results.includes(result.kind)) throw new Error(`${id}: undeclared result kind ${result.kind}`);
  if (result.harness !== producer.harness) throw new Error(`${id}: harness ${result.harness} differs from ${producer.harness}`);
  if (!hasObservation(result)) throw new Error(`${id}: empty ${result.kind} observation`);
  return result;
}
