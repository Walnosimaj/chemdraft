// Job rot-pin (AGENTS.md section 7: an operation that cannot preserve chemical meaning must warn or
// fail, never degrade quietly). Probe report mrot-live-check-1.2.5: on a molecule with a stored frame
// rotation, a charge, radical or lone-pair mark linked to an atom but not flagged explicit was
// re-matched against the atom's UNTURNED stored coordinates on every commit, so an unrelated commit,
// a rotate or a flip silently moved or dropped lone pairs and formal charges. Two rules are pinned:
// (1) an atom-linked mark on a molecule with a stored rotation stays on its stored link, explicit or
// not; (2) the commit chemistry guard compares lone-pair counts per atom too.
// Every expected value below is written by hand from the chemistry: methoxide keeps its -1 and its
// lone pair on O; carbon never gains either.
import { describe, expect, it } from "vitest";
import {
  applyPatch, applyPatches, createEmptyDocument, type ChemDraftDocument, type DocumentObject, type ElectronMarkObject,
  type MoleculeAtom, type MoleculeBond, type MoleculeObject
} from "@chemdraft/chem-core";
import {
  createNativeTextObject, nativeChargeAssociationRadiusPx, nativeChargeMarkCenter, nativeSingleBondGraphMetadata,
  nativeSingleBondGraphSmiles, phase4Timestamp
} from "@chemdraft/document-workflow-core";
import * as workflow from "./documentWorkflow";
import { resolveElectronMarksInSelectionTransform } from "./electronMarkDrop";
import {
  CHEMISTRY_EDIT, PRESERVE_CHEMISTRY, commitChemistryRefusals, flipChemistry, policyChemistryRefusals, preserveChemistry,
  selectionTransformChemistry, structureEditorChemistry, type CommitChemistryPolicy
} from "./commitChemistryGuard";
import { electronMarkDrawing } from "../../../packages/document-workflow-core/test/electronMarkContractFixtures";

type Doc = ChemDraftDocument;

const page = (document: Doc) => document.pages[0]!;
function molecule(document: Doc, id: string): MoleculeObject {
  const found = page(document).objects.find((object): object is MoleculeObject => object.type === "molecule" && object.id === id);
  if (!found) throw new TypeError(`No molecule ${id}`);
  return found;
}
function atom(document: Doc, moleculeId: string, atomId: string): MoleculeAtom {
  const found = molecule(document, moleculeId).atoms.find(candidate => candidate.id === atomId);
  if (!found) throw new TypeError(`No atom ${atomId} in ${moleculeId}`);
  return found;
}
function mark(document: Doc, id: string): ElectronMarkObject {
  const found = page(document).objects.find((object): object is ElectronMarkObject => object.type === "electron-mark" && object.id === id);
  if (!found) throw new TypeError(`No electron mark ${id}`);
  return found;
}
const marks = (document: Doc) =>
  page(document).objects.filter((object): object is ElectronMarkObject => object.type === "electron-mark");
/** Lone pairs whose stored link is this atom. */
const lonePairs = (document: Doc, moleculeId: string, atomId: string) => marks(document).filter(candidate =>
  candidate.markKind === "lone-pair" && candidate.anchor.kind === "atom" &&
  candidate.anchor.objectId === moleculeId && candidate.anchor.atomId === atomId).length;
const chemistryOf = (document: Doc, moleculeId: string, atomId: string) => {
  const found = atom(document, moleculeId, atomId);
  return { q: found.formalCharge, lp: lonePairs(document, moleculeId, atomId) };
};

/** MainWindow's commit funnel: carry marks with their atoms, normalize, then the chemistry guard. */
function funnel(before: Doc, next: Doc, policy: CommitChemistryPolicy) {
  const after = workflow.normalizeCommittedDocument(workflow.carryElectronMarksWithMovedAtoms(before, next, policy));
  const refusals = policyChemistryRefusals(policy, {
    before, next, after, normalize: workflow.committedNormalForm, markAtoms: workflow.committedElectronMarkAtoms
  });
  return { after, refusals };
}
const select = (document: Doc, ids: readonly string[]) => workflow.selectDocumentObjects(document, page(document).id, [...ids]);

/** An unrelated commit: a text "note" added at (60, 60). */
function addText(document: Doc) {
  const next = applyPatch(document, { op: "addObject", pageId: page(document).id,
    object: createNativeTextObject(document, { x: 60, y: 60 }, "note") }, { now: phase4Timestamp });
  return funnel(document, next, PRESERVE_CHEMISTRY);
}
/** Save to the native envelope, open it again, then commit a text. */
function saveReopenText(document: Doc) {
  const reopened = workflow.openNativeDocument(workflow.createNativeSavePayload(document).contents).document;
  if (!reopened) throw new Error("The saved envelope does not open");
  return addText(reopened);
}
const centerOf = (object: MoleculeObject) => ({ x: object.x + object.width / 2, y: object.y + object.height / 2 });
/** Rotate the selected molecule and its marks by `degrees` about its centre, as the rotate commands commit. */
function rotate(document: Doc, ids: readonly string[], moleculeId: string, degrees: number) {
  const selected = select(document, ids);
  const turned = workflow.rotateDocumentObjectsAroundPoint(selected, ids, centerOf(molecule(selected, moleculeId)), degrees);
  const resolved = resolveElectronMarksInSelectionTransform(selected, turned, { motion: "turn" });
  expect(resolved.refused).toBeFalsy();
  return funnel(selected, resolved.document, selectionTransformChemistry("rotate", resolved.independentlyMovedMarkIds));
}
/** Flip Horizontal of the selected molecule and its marks, as the Flip command commits. */
function flip(document: Doc, ids: readonly string[]) {
  const selected = select(document, ids);
  const flipped = workflow.flipSelectedDocumentObjects(selected, "horizontal");
  const resolved = resolveElectronMarksInSelectionTransform(selected, flipped, { motion: "mirror" });
  expect(resolved.refused).toBeFalsy();
  return funnel(selected, resolved.document, flipChemistry("flip", resolved.independentlyMovedMarkIds));
}
/** Rotate every atom of the molecule as one selected part by `degrees` (a part rotate keeps the stored frame). */
function rotateAtoms(document: Doc, moleculeId: string, degrees: number) {
  const host = molecule(document, moleculeId);
  const turned = workflow.rotateNativeMoleculeParts(document, { objectId: moleculeId, kind: "parts",
    atomIds: host.atoms.map(item => item.id), bondIds: host.bonds.map(item => item.id) }, degrees);
  const resolved = resolveElectronMarksInSelectionTransform(document, turned, { motion: "turn" });
  expect(resolved.refused).toBeFalsy();
  return funnel(document, resolved.document, selectionTransformChemistry("rotate", resolved.independentlyMovedMarkIds));
}
/** A frame turn: the molecule's stored rotation grows by `degrees`; the commit funnel carries its marks. */
function frameTurn(document: Doc, moleculeId: string, degrees: number) {
  const next = applyPatch(document, { op: "updateObject", objectId: moleculeId,
    changes: { rotation: molecule(document, moleculeId).rotation + degrees } }, { now: phase4Timestamp });
  return funnel(document, next, PRESERVE_CHEMISTRY);
}
/** One arrow-key press (ArrowLeft, 1 px) on the selected mark, as the nudge commits it. */
function nudge(document: Doc, ids: readonly string[]) {
  const selected = select(document, ids);
  const moved = workflow.moveCanvasSelectionWithPositions(selected, [], { x: -1, y: 0 }).document;
  const resolved = resolveElectronMarksInSelectionTransform(selected, moved);
  expect(resolved.refused).toBeFalsy();
  return funnel(selected, resolved.document, selectionTransformChemistry("move", resolved.independentlyMovedMarkIds));
}

/** The contract fixture with the charge mark's explicit flag removed, as an older or plugin file has it. */
function nonExplicitCharge(angle: 90 | 180): Doc {
  const document = electronMarkDrawing(angle);
  const { atomAssociation: _flag, ...rest } = mark(document, "m");
  return { ...document, pages: [{ ...page(document), objects: page(document).objects.map(object => object.id === "m" ? rest : object) }] };
}

// F/C=C/CO drawn as a 22 px zigzag (F and the CH2 trans across C=C), its frame turned 37 degrees.
function fluoroallylAlcohol(rotation: number): Doc {
  const atoms: MoleculeAtom[] = [
    { id: "f", element: "F", x: 160, y: 211, formalCharge: 0 },
    { id: "c1", element: "C", x: 179.05, y: 200, formalCharge: 0 },
    { id: "c2", element: "C", x: 198.1, y: 211, formalCharge: 0 },
    { id: "c3", element: "C", x: 217.15, y: 200, formalCharge: 0 },
    { id: "o", element: "O", x: 236.2, y: 211, formalCharge: 0 }
  ];
  const bonds: MoleculeBond[] = [
    { id: "fc", fromAtomId: "f", toAtomId: "c1", order: "single" },
    { id: "cc", fromAtomId: "c1", toAtomId: "c2", order: "double" },
    { id: "c2c3", fromAtomId: "c2", toAtomId: "c3", order: "single" },
    { id: "co", fromAtomId: "c3", toAtomId: "o", order: "single" }
  ];
  const xs = atoms.map(item => item.x), ys = atoms.map(item => item.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  const M: MoleculeObject = {
    id: "M", type: "molecule", x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y, rotation, style: {},
    atoms, bonds, structureFormat: "smiles", structure: nativeSingleBondGraphSmiles(atoms, bonds),
    chemistry: nativeSingleBondGraphMetadata(atoms, bonds), superatoms: [], rGroups: []
  };
  const document = createEmptyDocument({ pageId: "p", now: new Date("2026-01-01T00:00:00.000Z") });
  page(document).objects = [M as DocumentObject];
  return document;
}

describe("rot-pin case 1: ordinary UI route at stored rotation 37", () => {
  it("tool lone pair on O, two arrow nudges, a text commit, then rotate 31: O keeps lp 1 and charge -1", () => {
    let document = workflow.normalizeCommittedDocument(fluoroallylAlcohol(37));
    const target = { kind: "atom" as const, objectId: "M", atomId: "o", distanceToPointer: 0 };
    document = funnel(document, workflow.applyChargeToolAtNativeAtom(document, -1, target), CHEMISTRY_EDIT).after;
    // The lone-pair tool dragged out to the east of O (page direction 0 rad).
    document = funnel(document, workflow.applyChargeToolAtNativeAtom(document, { kind: "lone-pair" }, target, 0), CHEMISTRY_EDIT).after;
    const pair = marks(document).find(candidate => candidate.markKind === "lone-pair")!;
    const charge = marks(document).find(candidate => candidate.markKind === "charge")!;
    expect(pair.atomAssociation).toBe("explicit");
    expect(chemistryOf(document, "M", "o")).toStrictEqual({ q: -1, lp: 1 });

    for (let press = 0; press < 2; press += 1) {
      const nudged = nudge(document, [pair.id]);
      expect(nudged.refusals).toStrictEqual([]);
      document = nudged.after;
    }
    // The route the report found: the nudge left the pair linked to O without its explicit flag.
    expect(mark(document, pair.id).anchor).toStrictEqual({ kind: "atom", objectId: "M", atomId: "o" });
    expect(mark(document, pair.id).atomAssociation).toBeUndefined();
    expect(chemistryOf(document, "M", "o")).toStrictEqual({ q: -1, lp: 1 });

    const text = addText(document);
    expect(text.refusals).toStrictEqual([]);
    expect(chemistryOf(text.after, "M", "o")).toStrictEqual({ q: -1, lp: 1 });

    const turned = rotateAtoms(select(text.after, ["M", pair.id, charge.id]), "M", 31);
    expect(turned.refusals).toStrictEqual([]);
    expect(molecule(turned.after, "M").rotation).toBe(37);
    expect(chemistryOf(turned.after, "M", "o")).toStrictEqual({ q: -1, lp: 1 });
    expect(mark(turned.after, pair.id).anchor).toStrictEqual({ kind: "atom", objectId: "M", atomId: "o" });
    for (const other of ["f", "c1", "c2", "c3"]) expect(chemistryOf(turned.after, "M", other)).toStrictEqual({ q: 0, lp: 0 });
  });

  it("contract fixture at 37: a 31 degree frame turn keeps the lone pair on O", () => {
    const turned = frameTurn(electronMarkDrawing(37), "A", 31);
    expect(turned.refusals).toStrictEqual([]);
    expect(molecule(turned.after, "A").rotation).toBe(68);
    expect(chemistryOf(turned.after, "A", "o")).toStrictEqual({ q: -1, lp: 1 });
    expect(chemistryOf(turned.after, "A", "c")).toStrictEqual({ q: 0, lp: 0 });
    expect(mark(turned.after, "lp").anchor).toStrictEqual({ kind: "atom", objectId: "A", atomId: "o" });
  });
});

describe.each([90, 180] as const)("rot-pin case 2: contract fixture at stored rotation %i", angle => {
  it("an unrelated text commit keeps the non-explicit lone pair linked to O", () => {
    const text = addText(electronMarkDrawing(angle));
    expect(text.refusals).toStrictEqual([]);
    expect(mark(text.after, "lp").anchor).toStrictEqual({ kind: "atom", objectId: "A", atomId: "o" });
    expect(chemistryOf(text.after, "A", "o")).toStrictEqual({ q: -1, lp: 1 });
    expect(chemistryOf(text.after, "A", "c")).toStrictEqual({ q: 0, lp: 0 });
  });

  it("after save, reopen and a text commit the lone pair is still on O", () => {
    const first = addText(electronMarkDrawing(angle));
    const again = saveReopenText(first.after);
    expect(again.refusals).toStrictEqual([]);
    expect(mark(again.after, "lp").anchor).toStrictEqual({ kind: "atom", objectId: "A", atomId: "o" });
    expect(chemistryOf(again.after, "A", "o")).toStrictEqual({ q: -1, lp: 1 });
    expect(chemistryOf(again.after, "A", "c")).toStrictEqual({ q: 0, lp: 0 });
  });
});

describe("rot-pin case 3: contract fixture with a non-explicit charge mark", () => {
  const edits = {
    "an unrelated text commit": (document: Doc) => addText(document),
    "rotate 31": (document: Doc) => rotate(document, ["A", "m", "lp"], "A", 31),
    "flip horizontal": (document: Doc) => flip(document, ["A", "m", "lp"])
  };
  for (const angle of [90, 180] as const) {
    for (const [name, edit] of Object.entries(edits)) {
      it(`at ${angle}: ${name} keeps the -1 on O and never on C`, () => {
        const start = nonExplicitCharge(angle);
        expect(mark(start, "m").atomAssociation).toBeUndefined();
        const result = edit(start);
        expect(result.refusals).toStrictEqual([]);
        expect(mark(result.after, "m").anchor).toStrictEqual({ kind: "atom", objectId: "A", atomId: "o" });
        expect(atom(result.after, "A", "o")).toMatchObject({ formalCharge: -1, markCharge: -1 });
        expect(atom(result.after, "A", "c").formalCharge).toBe(0);
        expect(atom(result.after, "A", "c").markCharge ?? 0).toBe(0);
      });
    }
  }
});

describe("rot-pin: the chemistry guard compares lone-pair counts", () => {
  const identity = (document: Doc) => document;
  const markAtoms = workflow.committedElectronMarkAtoms;
  const target = { kind: "atom" as const, objectId: "A", atomId: "o", distanceToPointer: 0 };
  /** A committed CH3-O(-) (unturned) with one explicit lone pair on O. */
  function withPairOnO(): Doc {
    const document = applyPatch(workflow.normalizeCommittedDocument(electronMarkDrawing(0)), { op: "updateObject", objectId: "lp",
      changes: { anchor: { kind: "atom", objectId: "A", atomId: "o" }, atomAssociation: "explicit" } }, { now: phase4Timestamp });
    expect(chemistryOf(document, "A", "o")).toStrictEqual({ q: -1, lp: 1 });
    return document;
  }

  it("refuses a planted commit that moves a lone pair from O to C; the lone-pair tool on O still lands", () => {
    const before = withPairOnO();
    const after = applyPatch(before, { op: "updateObject", objectId: "lp",
      changes: { anchor: { kind: "atom", objectId: "A", atomId: "c" } } }, { now: phase4Timestamp });
    expect(chemistryOf(after, "A", "c")).toStrictEqual({ q: 0, lp: 1 });
    const refusals = commitChemistryRefusals({ before, next: after, after, normalize: identity, markAtoms, operation: "add this text" });
    expect(refusals).toStrictEqual([
      'Cannot add this text without changing the chemistry of molecule "A": its atom "c" would have 1 lone pair instead of 0.',
      'Cannot add this text without changing the chemistry of molecule "A": its atom "o" would have 0 lone pairs instead of 1.'
    ]);

    // The tool targets O: a second lone pair lands, as a chemistry edit and as a scoped edit of A.
    const placed = workflow.applyChargeToolAtNativeAtom(before, { kind: "lone-pair" }, target);
    const added = funnel(before, placed, CHEMISTRY_EDIT);
    expect(added.refusals).toStrictEqual([]);
    expect(chemistryOf(added.after, "A", "o")).toStrictEqual({ q: -1, lp: 2 });
    expect(funnel(before, placed, { kind: "preserve", editedMoleculeIds: ["A"] }).refusals).toStrictEqual([]);
    // An unrelated commit that leaves every lone pair where it was passes.
    expect(addText(before).refusals).toStrictEqual([]);
  });

  it("refuses a planted commit that unlinks a lone pair; deleting the pair still lands", () => {
    const before = withPairOnO();
    const after = applyPatch(before, { op: "updateObject", objectId: "lp",
      changes: { anchor: { kind: "point", point: { x: 217, y: 207 } }, atomAssociation: "explicit" } }, { now: phase4Timestamp });
    expect(chemistryOf(after, "A", "o")).toStrictEqual({ q: -1, lp: 0 });
    expect(commitChemistryRefusals({ before, next: after, after, normalize: identity, markAtoms })).toStrictEqual([
      'Cannot complete this edit without changing the chemistry of molecule "A": its atom "o" would have 0 lone pairs instead of 1.'
    ]);

    const removed = applyPatches(before, [{ op: "removeObject", objectId: "lp" }], { now: phase4Timestamp });
    for (const policy of [CHEMISTRY_EDIT, { kind: "preserve", editedMoleculeIds: ["A"] } as const]) {
      const removal = funnel(before, removed, policy);
      expect(removal.refusals).toStrictEqual([]);
      expect(chemistryOf(removal.after, "A", "o")).toStrictEqual({ q: -1, lp: 0 });
    }
  });
});

// Round 3 of job rot-pin. The lone-pair comparison accounts for the operation's own pairs pair by
// pair, compares molecules that moved to another page, and the charge-follows rule pins lone pairs.
// Every expected value is written by hand from the copy policy and from "the stored link wins; the
// stored charge, radical and lone-pair values are the truth".

/** A lone pair at `center` (8 x 8, as the contract fixture draws one). */
const pairAt = (id: string, center: { x: number; y: number }, fields: Partial<ElectronMarkObject> = {}): ElectronMarkObject => ({
  id, type: "electron-mark", x: center.x - 4, y: center.y - 4, width: 8, height: 8, rotation: 0, style: {},
  markKind: "lone-pair", anchor: { kind: "atom", objectId: "A", atomId: "o" }, ...fields
});
const withObjects = (document: Doc, objects: (objects: DocumentObject[]) => DocumentObject[]): Doc =>
  ({ ...document, pages: [{ ...page(document), objects: objects(page(document).objects) }] });
const distanceTo = (point: { x: number; y: number }, target: { x: number; y: number }) => Math.hypot(point.x - target.x, point.y - target.y);
/** Every atom of A and B with its stored lone-pair count, as one record. */
const pairCounts = (document: Doc) => ({
  c: lonePairs(document, "A", "c"), o: lonePairs(document, "A", "o"), b0: lonePairs(document, "B", "b0"), b1: lonePairs(document, "B", "b1")
});

describe("rot-pin round 3: paste and Duplicate of a lone pair land as on release", () => {
  it("paste of a lone pair beside C: the copy is the copy policy's, and lands on C", () => {
    // Unturned CH3-O(-), lp explicitly on O.
    const before = applyPatch(workflow.normalizeCommittedDocument(electronMarkDrawing(0)), { op: "updateObject", objectId: "lp",
      changes: { anchor: { kind: "atom", objectId: "A", atomId: "o" }, atomAssociation: "explicit" } }, { now: phase4Timestamp });
    const payload = workflow.createSelectionClipboardPayload(select(before, ["lp"]));
    if (!payload) throw new Error("No clipboard payload for lp");
    const pasted = workflow.pasteSelectionClipboardPayload(before, payload, { x: 180, y: 215 });
    const copy = marks(pasted).find(candidate => candidate.markKind === "lone-pair" && candidate.id !== "lp")!;
    // The copy lands 15 px below C (180,200), within C's association radius and beyond O's (220,200).
    const center = nativeChargeMarkCenter(copy);
    expect(distanceTo(center, { x: 180, y: 200 })).toBeLessThan(nativeChargeAssociationRadiusPx);
    expect(distanceTo(center, { x: 220, y: 200 })).toBeGreaterThan(nativeChargeAssociationRadiusPx);
    const result = funnel(before, pasted, preserveChemistry("paste"));
    // Release: paste resets a pasted pair to a non-explicit point at its new center
    // (electronMarkMoveAssociation, operation "paste"), so commit associates it with the nearest atom
    // in radius, C. The commit lands; O keeps its pair and its -1.
    expect(result.refusals).toStrictEqual([]);
    expect(mark(result.after, copy.id).anchor).toStrictEqual({ kind: "atom", objectId: "A", atomId: "c" });
    expect(pairCounts(result.after)).toStrictEqual({ c: 1, o: 1, b0: 0, b1: 0 });
    expect(chemistryOf(result.after, "A", "o")).toStrictEqual({ q: -1, lp: 1 });
  });

  it("Duplicate of a lone pair on an unturned molecule: the copy keeps its link to O, within radius, and lands", () => {
    // lp explicitly on O, 21.2 px up and left of it; the copy lands 24 px right and down: 12.7 px from O.
    const before = withObjects(workflow.normalizeCommittedDocument(electronMarkDrawing(0)), objects => objects.map(object =>
      object.id === "lp" ? pairAt("lp", { x: 205, y: 185 }, { atomAssociation: "explicit" }) : object));
    const duplicated = workflow.duplicateSelectedDocumentObjects(select(before, ["lp"]));
    const copy = marks(duplicated).find(candidate => candidate.markKind === "lone-pair" && candidate.id !== "lp")!;
    expect(distanceTo(nativeChargeMarkCenter(copy), { x: 220, y: 200 })).toBeLessThan(nativeChargeAssociationRadiusPx);
    const result = funnel(select(before, ["lp"]), duplicated, preserveChemistry("duplicate"));
    // Release: a standalone copied pair keeps its source's atom link without the explicit flag
    // (remapCopiedElectronMarkAssociations, standalone policy); it is in O's radius, so it stays on O.
    expect(result.refusals).toStrictEqual([]);
    expect(mark(result.after, copy.id).anchor).toStrictEqual({ kind: "atom", objectId: "A", atomId: "o" });
    expect(pairCounts(result.after)).toStrictEqual({ c: 0, o: 2, b0: 0, b1: 0 });
    expect(atom(result.after, "A", "o").formalCharge).toBe(-1);
  });

  for (const angle of [90, 180] as const) {
    it(`Duplicate of a lone pair on a molecule at stored rotation ${angle}: the copy keeps its stored link to O and lands`, () => {
      const before = electronMarkDrawing(angle);
      const duplicated = workflow.duplicateSelectedDocumentObjects(select(before, ["lp"]));
      const copy = marks(duplicated).find(candidate => candidate.markKind === "lone-pair" && candidate.id !== "lp")!;
      expect(copy.anchor).toStrictEqual({ kind: "atom", objectId: "A", atomId: "o" });
      const result = funnel(select(before, ["lp"]), duplicated, preserveChemistry("duplicate"));
      // Release accepted the commit. The copy policy keeps the copy's stored link to O (standalone
      // copy, flag dropped); on a turned molecule the stored link wins, so it stays on O.
      expect(result.refusals).toStrictEqual([]);
      expect(mark(result.after, copy.id).anchor).toStrictEqual({ kind: "atom", objectId: "A", atomId: "o" });
      expect(mark(result.after, "lp").anchor).toStrictEqual({ kind: "atom", objectId: "A", atomId: "o" });
      expect(pairCounts(result.after)).toStrictEqual({ c: 0, o: 2, b0: 0, b1: 0 });
      expect(atom(result.after, "A", "o").formalCharge).toBe(-1);
    });
  }
});

describe("rot-pin round 3: a molecule moved beside a floating lone pair does not take it", () => {
  /** The unturned contract drawing with a floating, non-explicit lone pair fp at `center`. */
  function withFloatingPair(center: { x: number; y: number }): Doc {
    const document = workflow.normalizeCommittedDocument(withObjects(electronMarkDrawing(0), objects =>
      [...objects, pairAt("fp", center, { anchor: { kind: "point", point: center } })]));
    expect(mark(document, "fp").anchor.kind).toBe("point");
    expect(pairCounts(document)).toStrictEqual({ c: 0, o: 1, b0: 0, b1: 0 });
    return document;
  }
  /** Some atom of B within the association radius of fp in `document`. */
  const bReachesPair = (document: Doc) => molecule(document, "B").atoms.some(item =>
    distanceTo(item, nativeChargeMarkCenter(mark(document, "fp"))) <= nativeChargeAssociationRadiusPx);
  function expectLanded(result: ReturnType<typeof funnel>) {
    expect(result.refusals).toStrictEqual([]);
    expect(mark(result.after, "fp").anchor.kind).toBe("point");
    expect(pairCounts(result.after)).toStrictEqual({ c: 0, o: 1, b0: 0, b1: 0 });
    expect(atom(result.after, "A", "o").formalCharge).toBe(-1);
  }

  it("move: B moved 10 px right, b1 within reach of fp", () => {
    // fp 28 px right of b1 (422,380): beyond its radius until B moves right.
    const before = select(withFloatingPair({ x: 450, y: 380 }), ["B"]);
    expect(bReachesPair(before)).toBe(false);
    const moved = workflow.moveCanvasSelectionWithPositions(before, [], { x: 10, y: 0 }).document;
    expect(bReachesPair(moved)).toBe(true);
    const resolved = resolveElectronMarksInSelectionTransform(before, moved);
    expectLanded(funnel(before, resolved.document, selectionTransformChemistry("move", resolved.independentlyMovedMarkIds)));
  });

  it("nudge: one 1 px press of B to the right", () => {
    // fp 25.8 px right of b1: one pixel beyond its radius.
    const before = select(withFloatingPair({ x: 447.8, y: 380 }), ["B"]);
    expect(bReachesPair(before)).toBe(false);
    const moved = workflow.moveCanvasSelectionWithPositions(before, [], { x: 1, y: 0 }).document;
    expect(bReachesPair(moved)).toBe(true);
    const resolved = resolveElectronMarksInSelectionTransform(before, moved);
    expectLanded(funnel(before, resolved.document, selectionTransformChemistry("move", resolved.independentlyMovedMarkIds)));
  });

  it("align top: B rises to A's top, beside fp", () => {
    const before = select(withFloatingPair({ x: 411, y: 205 }), ["A", "B"]);
    expect(bReachesPair(before)).toBe(false);
    const aligned = workflow.alignSelectedDocumentObjects(before, "top", null);
    expect(bReachesPair(aligned)).toBe(true);
    const resolved = resolveElectronMarksInSelectionTransform(before, aligned);
    expectLanded(funnel(before, resolved.document, selectionTransformChemistry("align", resolved.independentlyMovedMarkIds)));
  });
});

describe("rot-pin round 3: the lone-pair guard accounts pair by pair", () => {
  const identity = (document: Doc) => document;
  const markAtoms = workflow.committedElectronMarkAtoms;
  /** Unturned CH3-O(-) with two explicit lone pairs on O, none on C. */
  function twoPairsOnO(): Doc {
    const document = workflow.normalizeCommittedDocument(withObjects(electronMarkDrawing(0), objects => [
      ...objects.filter(object => object.id !== "lp"),
      pairAt("lp1", { x: 217, y: 207 }, { atomAssociation: "explicit" }),
      pairAt("lp2", { x: 217, y: 193 }, { atomAssociation: "explicit" })
    ]));
    expect(pairCounts(document)).toStrictEqual({ c: 0, o: 2, b0: 0, b1: 0 });
    return document;
  }
  /** lp1 dropped on C, explicitly, as the mark-move policy places it. */
  const lp1OnC = { op: "updateObject" as const, objectId: "lp1",
    changes: { x: 176, y: 207, anchor: { kind: "atom" as const, objectId: "A", atomId: "c" }, atomAssociation: "explicit" as const } };

  it("refuses a declared move of lp1 from O to C that also removes or unlinks lp2 undeclared", () => {
    const before = twoPairsOnO();
    for (const lp2 of [
      { op: "removeObject" as const, objectId: "lp2" },
      { op: "updateObject" as const, objectId: "lp2", changes: { anchor: { kind: "point" as const, point: { x: 217, y: 193 } } } }
    ]) {
      const after = applyPatches(before, [lp1OnC, lp2], { now: phase4Timestamp });
      expect(pairCounts(after)).toStrictEqual({ c: 1, o: 0, b0: 0, b1: 0 });
      // lp1 accounts for C's +1 and one of O's -1; nothing accounts for O's other -1.
      expect(commitChemistryRefusals({ before, next: after, after, normalize: identity, markAtoms, operation: "move",
        independentlyMovedMarkIds: new Set(["lp1"]) })).toStrictEqual([
        'Cannot move without changing the chemistry of molecule "A": its atom "o" would have 0 lone pairs instead of 2.'
      ]);
    }
  });

  it("a declared move of lp1 alone from O to C still lands", () => {
    const before = twoPairsOnO();
    const after = applyPatches(before, [lp1OnC], { now: phase4Timestamp });
    expect(pairCounts(after)).toStrictEqual({ c: 1, o: 1, b0: 0, b1: 0 });
    expect(commitChemistryRefusals({ before, next: after, after, normalize: identity, markAtoms, operation: "move",
      independentlyMovedMarkIds: new Set(["lp1"]) })).toStrictEqual([]);
  });
});

describe("rot-pin round 3: the lone-pair guard compares molecules moved to another page", () => {
  const identity = (document: Doc) => document;
  const markAtoms = workflow.committedElectronMarkAtoms;
  /** p1 holds A (unturned CH3-O(-)) and lp explicitly on O; p2 is empty. */
  function twoPages(): Doc {
    const one = applyPatch(workflow.normalizeCommittedDocument(electronMarkDrawing(0)), { op: "updateObject", objectId: "lp",
      changes: { anchor: { kind: "atom", objectId: "A", atomId: "o" }, atomAssociation: "explicit" } }, { now: phase4Timestamp });
    const p1 = { ...page(one), id: "p1", objects: page(one).objects.filter(object => object.id === "A" || object.id === "lp") };
    return { ...one, pages: [p1, { ...p1, id: "p2", objects: [] }] };
  }
  /** A, unchanged, and lp moved from p1 to p2; lp linked to `atomId`. */
  function movedToP2(before: Doc, atomId: string): Doc {
    const [p1, p2] = before.pages as [Doc["pages"][number], Doc["pages"][number]];
    const A = p1.objects.find(object => object.id === "A")!;
    const lp = p1.objects.find((object): object is ElectronMarkObject => object.id === "lp" && object.type === "electron-mark")!;
    return { ...before, pages: [{ ...p1, objects: [] },
      { ...p2, objects: [A, { ...lp, anchor: { kind: "atom", objectId: "A", atomId } }] }] };
  }

  it("refuses A moved unchanged to p2 with its lone pair relinked from O to C", () => {
    const before = twoPages();
    const after = movedToP2(before, "c");
    expect(commitChemistryRefusals({ before, next: after, after, normalize: identity, markAtoms, operation: "move to page" })).toStrictEqual([
      'Cannot move to page without changing the chemistry of molecule "A": its atom "c" would have 1 lone pair instead of 0.',
      'Cannot move to page without changing the chemistry of molecule "A": its atom "o" would have 0 lone pairs instead of 1.'
    ]);
  });

  it("A moved to p2 with its lone pair still on O lands", () => {
    const before = twoPages();
    const after = movedToP2(before, "o");
    expect(commitChemistryRefusals({ before, next: after, after, normalize: identity, markAtoms, operation: "move to page" })).toStrictEqual([]);
  });
});

describe.each([90, 180] as const)("rot-pin round 3: radical dot on a molecule at stored rotation %i", angle => {
  /** The contract drawing as CH3-O(radical): no charge mark, O neutral with markRadicals 1, a non-explicit dot linked to O. */
  function methoxyl(): Doc {
    const radians = angle * Math.PI / 180;
    // The dot at (226,195) in the unturned frame, turned about the drawing's pivot (200,200).
    const center = { x: 200 + 26 * Math.cos(radians) + 5 * Math.sin(radians), y: 200 + 26 * Math.sin(radians) - 5 * Math.cos(radians) };
    return withObjects(electronMarkDrawing(angle), objects => [
      ...objects.filter(object => object.id !== "m").map(object => object.id === "A" && object.type === "molecule"
        ? { ...object, atoms: object.atoms.map(item => item.id === "o" ? { ...item, formalCharge: 0, markCharge: undefined, markRadicals: 1 } : item) }
        : object),
      { ...pairAt("dot", center), markKind: "radical-dot" }
    ]);
  }

  it("an unrelated text commit keeps the dot on O and O's radical; C gains none", () => {
    const text = addText(methoxyl());
    expect(text.refusals).toStrictEqual([]);
    expect(mark(text.after, "dot").anchor).toStrictEqual({ kind: "atom", objectId: "A", atomId: "o" });
    expect(atom(text.after, "A", "o").markRadicals).toBe(1);
    expect(atom(text.after, "A", "o").formalCharge).toBe(0);
    expect(atom(text.after, "A", "c").markRadicals ?? 0).toBe(0);
    expect(atom(text.after, "A", "c").formalCharge).toBe(0);
  });
});

describe("rot-pin round 3: a structure-editor save that reorders the atoms of a molecule holding only lone pairs", () => {
  const order: Record<string, string> = { single: "1", double: "2" };
  /** The molecule as the structure editor saves it: a V3000 of these atoms and bonds in order, y up. */
  function editorV3000(atoms: readonly MoleculeAtom[], bonds: readonly MoleculeBond[]): string {
    return ["-INDIGO-", "", "  0  0  0  0  0  0  0  0  0  0  0 V3000", "M  V30 BEGIN CTAB",
      `M  V30 COUNTS ${atoms.length} ${bonds.length} 0 0 0`, "M  V30 BEGIN ATOM",
      ...atoms.map((item, index) => `M  V30 ${index + 1} ${item.element} ${(item.x / 30).toFixed(4)} ${(-item.y / 30).toFixed(4)} 0.0 0`),
      "M  V30 END ATOM", "M  V30 BEGIN BOND",
      ...bonds.map((bond, index) => `M  V30 ${index + 1} ${order[bond.order] ?? "1"} ` +
        `${atoms.findIndex(item => item.id === bond.fromAtomId) + 1} ${atoms.findIndex(item => item.id === bond.toAtomId) + 1}`),
      "M  V30 END BOND", "M  V30 END CTAB", "M  END"].join("\n");
  }
  /** Methanol C-O (O neutral, no charge or radical mark) with two non-explicit lone pairs linked to O, drawn beside it. */
  function methanolWithPairs(rotation: number): Doc {
    const atoms: MoleculeAtom[] = [
      { id: "c", element: "C", x: 180, y: 200, formalCharge: 0 }, { id: "o", element: "O", x: 220, y: 200, formalCharge: 0 }
    ];
    const bonds: MoleculeBond[] = [{ id: "co", fromAtomId: "c", toAtomId: "o", order: "single" }];
    const A: MoleculeObject = { id: "A", type: "molecule", x: 180, y: 200, width: 40, height: 0, rotation, style: {}, atoms, bonds,
      structureFormat: "smiles", structure: nativeSingleBondGraphSmiles(atoms, bonds),
      chemistry: nativeSingleBondGraphMetadata(atoms, bonds), superatoms: [], rGroups: [] };
    const radians = rotation * Math.PI / 180;
    const turned = (point: { x: number; y: number }) => ({
      x: 200 + (point.x - 200) * Math.cos(radians) - (point.y - 200) * Math.sin(radians),
      y: 200 + (point.x - 200) * Math.sin(radians) + (point.y - 200) * Math.cos(radians)
    });
    const document = createEmptyDocument({ pageId: "p", now: new Date("2026-01-01T00:00:00.000Z") });
    page(document).objects = [A as DocumentObject, pairAt("lp1", turned({ x: 226, y: 193 })), pairAt("lp2", turned({ x: 226, y: 207 }))];
    return workflow.normalizeCommittedDocument(document);
  }
  /** Save A with its atoms listed O first: the save reuses ids by index, so O takes id "c" and C takes id "o". */
  function reorderSave(rotation: number) {
    const before = select(methanolWithPairs(rotation), ["A"]);
    const host = molecule(before, "A");
    const [carbon, oxygen] = host.atoms as [MoleculeAtom, MoleculeAtom];
    const applied = workflow.applyEditorSaveResultWithLabelWarnings(before, {
      object: { ...host, structureFormat: "molfile-v3000", structure: editorV3000([oxygen, carbon], host.bonds) }, warnings: []
    });
    expect(applied.refusal).toBeUndefined();
    const result = funnel(before, applied.document, structureEditorChemistry("A"));
    expect(result.refusals).toStrictEqual([]);
    const saved = molecule(result.after, "A");
    expect(saved.rotation).toBe(rotation);
    const idOf = (element: string) => saved.atoms.find(item => item.element === element)!.id;
    expect([idOf("O"), idOf("C")]).toStrictEqual(["c", "o"]);
    return { after: result.after, oxygen: idOf("O"), carbon: idOf("C") };
  }

  it("unturned: both lone pairs stay with the oxygen, now atom c", () => {
    const { after, oxygen, carbon } = reorderSave(0);
    expect(lonePairs(after, "A", oxygen)).toBe(2);
    expect(lonePairs(after, "A", carbon)).toBe(0);
  });

  /** Save A through the structure editor with its atoms in `order` (element symbols), as listed in the V3000. */
  function editorSave(rotation: number, order: readonly ("C" | "O")[]) {
    const before = select(methanolWithPairs(rotation), ["A"]);
    const snapshot = structuredClone(before);
    const host = molecule(before, "A");
    const atoms = order.map(element => host.atoms.find(item => item.element === element)!);
    const applied = workflow.applyEditorSaveResultWithLabelWarnings(before, {
      object: { ...host, structureFormat: "molfile-v3000", structure: editorV3000(atoms, host.bonds) }, warnings: []
    });
    return { before, snapshot, applied };
  }

  for (const rotation of [37, 90, 180]) {
    // rot-pin 1.3: structure-editor save reuses atom ids by index. On a turned molecule the pinned pairs keep
    // their stored link "o", which the reordered save gives to the carbon (release 7aaa1e8b4 kept them on O at
    // 37°, so at 37° this was a regression). The save carries no atom identity to remap by, so it is refused.
    // Used to be it.fails at 90° and 180° ("both lone pairs stay with the oxygen, now atom c").
    it(`at stored rotation ${rotation}: the reordering save is refused and both lone pairs stay with the oxygen, atom o`, () => {
      const { before, snapshot, applied } = editorSave(rotation, ["O", "C"]);
      expect(applied.refusal).toBe(workflow.EDITOR_SAVE_ROTATED_LONE_PAIR_REFUSAL);
      expect(applied.refusal)
        .toBe("Structure editor: saving would move lone pairs to other atoms on a rotated molecule; rotate it upright first");
      // The document is unchanged: the very same document comes back, equal to a snapshot taken before the save.
      expect(applied.document).toBe(before);
      expect(applied.document).toStrictEqual(snapshot);
      expect(atom(applied.document, "A", "o").element).toBe("O");
      expect(atom(applied.document, "A", "c").element).toBe("C");
      expect(lonePairs(applied.document, "A", "o")).toBe(2);
      expect(lonePairs(applied.document, "A", "c")).toBe(0);
      expect(chemistryOf(applied.document, "A", "o")).toStrictEqual({ q: 0, lp: 2 });
      expect(chemistryOf(applied.document, "A", "c")).toStrictEqual({ q: 0, lp: 0 });
    });

    // The refusal is only for a save that gives a lone pair's atom id to another atom: the same atoms in the
    // same order land, and both pairs stay on the oxygen, atom o.
    it(`at stored rotation ${rotation}: a save that keeps the atom order lands and both lone pairs stay on the oxygen, atom o`, () => {
      const { before, applied } = editorSave(rotation, ["C", "O"]);
      expect(applied.refusal).toBeUndefined();
      const result = funnel(before, applied.document, structureEditorChemistry("A"));
      expect(result.refusals).toStrictEqual([]);
      expect(molecule(result.after, "A").rotation).toBe(rotation);
      expect(atom(result.after, "A", "o").element).toBe("O");
      expect(atom(result.after, "A", "c").element).toBe("C");
      expect(chemistryOf(result.after, "A", "o")).toStrictEqual({ q: 0, lp: 2 });
      expect(chemistryOf(result.after, "A", "c")).toStrictEqual({ q: 0, lp: 0 });
    });
  }
});
