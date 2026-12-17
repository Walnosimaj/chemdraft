// delete-leaves-charge-mark: which marks a delete removes with its atoms. Owner is the commit's rule
// (`committedElectronMarkAssignments`) read once, on the page as the gesture found it.
import { describe, expect, it } from "vitest";
import {
  applyPatches, createEmptyDocument, DocumentObjectSchema, type ChemDraftDocument, type DocumentObject, type ElectronMarkObject,
  type MoleculeAtom, type MoleculeBond, type MoleculeObject
} from "@chemdraft/chem-core";
import { nativeSingleBondGraphMetadata, nativeSingleBondGraphSmiles } from "@chemdraft/document-workflow-core";
import {
  applyNativeMoleculeDeleteTarget, applyNativeMoleculePartDeleteTargets, deleteSelectedDocumentObjects, normalizeCommittedDocument,
  selectDocumentObjects
} from "./documentWorkflow";
import { applyEraserSweep } from "./documentWindow/selection/regionSelection";
import { electronMarkOwnerKeys, keptReusedIdMarkRefusal, removedElectronMarks, reusedTargetIdRefusal } from "./electronMarkDeleteScope";

const now = "2026-12-10T00:00:00.000Z";

function molecule(id: string, atoms: readonly MoleculeAtom[], bonds: readonly MoleculeBond[]): MoleculeObject {
  const xs = atoms.map(atom => atom.x), ys = atoms.map(atom => atom.y);
  return {
    id, type: "molecule", x: Math.min(...xs), y: Math.min(...ys),
    width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys),
    rotation: 0, style: {}, structureFormat: "smiles", structure: nativeSingleBondGraphSmiles(atoms, bonds),
    chemistry: nativeSingleBondGraphMetadata(atoms, bonds), atoms: [...atoms], bonds: [...bonds], superatoms: [], rGroups: []
  };
}

function mark(id: string, center: { x: number; y: number }, fields: Partial<ElectronMarkObject> = {}): ElectronMarkObject {
  return {
    id, type: "electron-mark", markKind: "charge", charge: 1, atomAssociation: "explicit",
    anchor: { kind: "point", point: center }, x: center.x - 6, y: center.y - 6, width: 12, height: 12, rotation: 0, style: {}, ...fields
  };
}

function page(objects: readonly DocumentObject[]): ChemDraftDocument {
  const empty = createEmptyDocument({ now });
  const pageId = empty.pages[0]!.id;
  return normalizeCommittedDocument(applyPatches(empty, objects.map(object => ({ op: "addObject", pageId, object }) as const), { now }));
}

const ids = (document: ChemDraftDocument) => document.pages[0]!.objects.map(object => object.id);
const atomOf = (document: ChemDraftDocument, moleculeId: string, atomId: string) =>
  (document.pages[0]!.objects.find(object => object.id === moleculeId) as MoleculeObject).atoms.find(atom => atom.id === atomId)!;

// A chain C(c0)-C(c1)-N+(n) with the + on n, an ethane E beside it, and a free + far away.
const chain = molecule("A", [
  { id: "c0", element: "C", x: 100, y: 200, formalCharge: 0 }, { id: "c1", element: "C", x: 122, y: 200, formalCharge: 0 },
  { id: "n", element: "N", x: 144, y: 200, formalCharge: 1, markCharge: 1 }
], [
  { id: "a01", fromAtomId: "c0", toAtomId: "c1", order: "single" }, { id: "a12", fromAtomId: "c1", toAtomId: "n", order: "single" }
]);
const ethane = molecule("E", [{ id: "e0", element: "C", x: 170, y: 200, formalCharge: 0 }, { id: "e1", element: "C", x: 192, y: 200, formalCharge: 0 }],
  [{ id: "ee", fromAtomId: "e0", toAtomId: "e1", order: "single" }]);
const nPlus = mark("plus", { x: 156, y: 190 }, { anchor: { kind: "atom", objectId: "A", atomId: "n" } });
const free = mark("free", { x: 500, y: 500 });

describe("delete builders remove the marks the deleted atoms owned", () => {
  const before = page([chain, ethane, nPlus, free]);

  it("each builder removes n's + with n and leaves the free mark", () => {
    const results = [
      applyNativeMoleculeDeleteTarget(before, { kind: "bond", objectId: "A", bondId: "a12", fromAtomId: "c1", toAtomId: "n", terminalAtomId: "n", distanceToPointer: 0 }),
      applyNativeMoleculePartDeleteTargets(before, [{ kind: "parts", objectId: "A", atomIds: ["n"], bondIds: [] }]),
      applyEraserSweep(before, { objectIds: [], moleculeParts: [{ objectId: "A", kind: "parts", atomIds: ["n"], bondIds: ["a12"] }] }),
      deleteSelectedDocumentObjects(before, ["A"])
    ];
    for (const after of results) {
      expect(ids(after)).not.toContain("plus");
      expect(ids(after)).toContain("free");
      const committed = normalizeCommittedDocument(after);
      expect(atomOf(committed, "E", "e0").formalCharge ?? 0).toBe(0);
    }
  });

  it("a delete that keeps n keeps its +", () => {
    const after = applyNativeMoleculePartDeleteTargets(before, [{ kind: "parts", objectId: "A", atomIds: ["c0"], bondIds: [] }]);
    expect(ids(after)).toContain("plus");
    expect(atomOf(normalizeCommittedDocument(after), "A", "n").formalCharge).toBe(1);
  });

  it("a multi-target delete decides ownership once, on the starting page", () => {
    // Deleting c1 first leaves n alone; the second target then deletes n. The + goes, decided on the
    // page the gesture started from, and the free mark is never touched.
    const after = applyNativeMoleculePartDeleteTargets(before, [
      { kind: "parts", objectId: "A", atomIds: ["c1"], bondIds: [] },
      { kind: "parts", objectId: "A", atomIds: ["n"], bondIds: [] }
    ]);
    expect(ids(after)).not.toContain("plus");
    expect(ids(after)).toContain("free");
  });

  it("an arrow drawn to a removed mark is left as it was, and the delete does not throw", () => {
    const arrow = DocumentObjectSchema.parse({ id: "arrow", type: "mechanism-arrow", arrowKind: "full-headed",
      x: 140, y: 150, width: 20, height: 40, source: { kind: "object", objectId: "plus" },
      target: { kind: "atom", objectId: "E", atomId: "e0" }, controlPoints: [{ x: 160, y: 150 }] });
    const withArrow = page([chain, ethane, nPlus, free, arrow]);
    const after = deleteSelectedDocumentObjects(withArrow, ["A"]);
    expect(ids(after)).toStrictEqual(["E", "free", "arrow"]);
  });
});

describe("electronMarkOwnerKeys", () => {
  const before = page([chain, ethane, nPlus, free]);

  it("names the surviving owner of a removed mark, and none for a removed owner or a free mark", () => {
    const markOnly = deleteSelectedDocumentObjects(before, ["plus"]);
    expect(removedElectronMarks(before, markOnly).map(({ mark }) => mark.id)).toStrictEqual(["plus"]);
    expect(electronMarkOwnerKeys(before, markOnly)).toStrictEqual([{ pageId: before.pages[0]!.id, moleculeId: "A" }]);
    expect(electronMarkOwnerKeys(before, deleteSelectedDocumentObjects(before, ["A"]))).toStrictEqual([]);
    expect(electronMarkOwnerKeys(before, deleteSelectedDocumentObjects(before, ["free"]))).toStrictEqual([]);
  });
});

const PLUS_REFUSAL = (operation: "delete" | "erase") =>
  `Cannot ${operation} without changing chemistry: charge mark "plus" shares its id with an object on another page`;

describe("a delete on one page never changes another page", () => {
  // Isolated N+ molecules: A on page 1 and B on page 2, each with an attached + whose id is "plus".
  const nOf = (moleculeId: string): MoleculeObject => molecule(moleculeId, [{ id: "n", element: "N", x: 200, y: 200, formalCharge: 1, markCharge: 1 }], []);
  const plusOn = (moleculeId: string) => mark("plus", { x: 212, y: 190 }, { anchor: { kind: "atom", objectId: moleculeId, atomId: "n" } });
  function twoPages(): ChemDraftDocument {
    const first = page([nOf("A"), plusOn("A")]);
    const second = page([nOf("B"), plusOn("B")]).pages[0]!;
    const document = { ...first, pages: [first.pages[0]!, { ...second, id: "page-2" }] };
    return selectDocumentObjects(normalizeCommittedDocument(document), "page-2", ["B"]);
  }
  const moleculeOn = (document: ChemDraftDocument, pageIndex: number, id: string) =>
    document.pages[pageIndex]!.objects.find(object => object.id === id && object.type === "molecule") as MoleculeObject | undefined;
  const marksOn = (document: ChemDraftDocument, pageIndex: number) =>
    document.pages[pageIndex]!.objects.filter((object): object is ElectronMarkObject => object.type === "electron-mark");

  it("selecting B on page 2 and deleting it leaves page 1 as it was and page 2's + in place", () => {
    const before = twoPages();
    expect(moleculeOn(before, 0, "A")!.atoms[0]).toMatchObject({ formalCharge: 1, markCharge: 1 });
    expect(moleculeOn(before, 1, "B")!.atoms[0]).toMatchObject({ formalCharge: 1, markCharge: 1 });
    const after = deleteSelectedDocumentObjects(before);
    expect(after.pages[0]).toStrictEqual(before.pages[0]);
    expect(moleculeOn(after, 1, "B")).toBeUndefined();
    expect(marksOn(after, 1).map(object => object.anchor)).toStrictEqual([{ kind: "atom", objectId: "B", atomId: "n" }]);
    expect(electronMarkOwnerKeys(before, after)).toStrictEqual([]);
    const committed = normalizeCommittedDocument(after);
    const a = moleculeOn(committed, 0, "A")!;
    expect(a.atoms[0]).toMatchObject({ formalCharge: 1, markCharge: 1 });
    expect(nativeSingleBondGraphSmiles(a.atoms, a.bonds)).toBe("[NH4+]");
    expect(marksOn(committed, 0).map(object => object.anchor)).toStrictEqual([{ kind: "atom", objectId: "A", atomId: "n" }]);
    // The kept + is page 2's, owned by the deleted N: the delete is refused (round 7).
    expect(keptReusedIdMarkRefusal("delete", before, after)).toBe(PLUS_REFUSAL("delete"));
  });

  it("B and the - of O selected on page 2: the kept reused-id + would charge O, so the delete is refused", () => {
    // Sol's round 6 input: page 2 also holds an O- (OM) whose - has a unique id, O within capture
    // distance of B's +. Deleting B and the - keeps the + (its id is reused on page 1); without the
    // refusal, the next save gives that + to O and O goes from -1 to +1 silently.
    const first = page([nOf("A"), plusOn("A")]);
    const oMinus = molecule("OM", [{ id: "o", element: "O", x: 228, y: 186, formalCharge: -1, markCharge: -1 }], []);
    const minus = mark("minus", { x: 240, y: 176 }, { charge: -1, anchor: { kind: "atom", objectId: "OM", atomId: "o" } });
    const second = page([nOf("B"), plusOn("B"), oMinus, minus]).pages[0]!;
    const before = selectDocumentObjects(normalizeCommittedDocument({ ...first, pages: [first.pages[0]!, { ...second, id: "page-2" }] }),
      "page-2", ["B", "minus"]);
    expect(moleculeOn(before, 1, "OM")!.atoms[0]).toMatchObject({ formalCharge: -1, markCharge: -1 });
    const after = deleteSelectedDocumentObjects(before);
    expect(after.pages[0]).toStrictEqual(before.pages[0]);
    expect(marksOn(after, 1).map(object => object.id)).toStrictEqual(["plus"]);
    expect(keptReusedIdMarkRefusal("delete", before, after)).toBe(PLUS_REFUSAL("delete"));
    expect(keptReusedIdMarkRefusal("erase", before, after)).toBe(PLUS_REFUSAL("erase"));
    // What committing it would have done: O's charge changed by a mark the delete never touched.
    expect(moleculeOn(normalizeCommittedDocument(after), 1, "OM")!.atoms[0]!.formalCharge).not.toBe(-1);
    // The refusal is about the + alone: the same delete with a unique id on B's + is not refused.
    const unique = selectDocumentObjects(normalizeCommittedDocument({ ...first, pages: [first.pages[0]!, { ...page([nOf("B"),
      mark("plusB", { x: 212, y: 190 }, { anchor: { kind: "atom", objectId: "B", atomId: "n" } }), oMinus, minus]).pages[0]!, id: "page-2" }] }),
    "page-2", ["B", "minus"]);
    const uniqueAfter = deleteSelectedDocumentObjects(unique);
    expect(marksOn(uniqueAfter, 1)).toStrictEqual([]);
    expect(keptReusedIdMarkRefusal("delete", unique, uniqueAfter)).toBeUndefined();
  });

  it("a delete that keeps a reused-id mark's owner, or a mark-only delete, is not refused", () => {
    const before = twoPages();
    const markOnly = deleteSelectedDocumentObjects(selectDocumentObjects(before, "page-2", ["plus"]));
    expect(keptReusedIdMarkRefusal("delete", before, markOnly)).toBeUndefined();
    expect(keptReusedIdMarkRefusal("delete", before, before)).toBeUndefined();
  });

  const TARGET_REFUSAL = (operation: "delete" | "erase", id: string) =>
    `Cannot ${operation} without changing chemistry: object "${id}" shares its id with an object on another page`;

  it("page 2's + selected and deleted, its id \"plus\" also page 1's +: refused for delete and erase", () => {
    const before = selectDocumentObjects(twoPages(), "page-2", ["plus"]);
    const after = deleteSelectedDocumentObjects(before);
    expect(after).not.toBe(before);
    // Removal by id resolves "plus" in document order: page 1's + is the one that would go.
    expect(marksOn(after, 0)).toStrictEqual([]);
    expect(marksOn(after, 1).map(object => object.id)).toStrictEqual(["plus"]);
    expect(reusedTargetIdRefusal("delete", before, after)).toBe(TARGET_REFUSAL("delete", "plus"));
    expect(reusedTargetIdRefusal("erase", before, after)).toBe(TARGET_REFUSAL("erase", "plus"));
    // Refused just the same had the removal taken page 2's + instead.
    const ownPage = { ...before, pages: [before.pages[0]!, { ...before.pages[1]!, objects: before.pages[1]!.objects.filter(object => object.id !== "plus") }] };
    expect(reusedTargetIdRefusal("delete", before, ownPage)).toBe(TARGET_REFUSAL("delete", "plus"));
  });

  it("a delete whose targets have unique ids is not refused by the reused-id target check", () => {
    // B (unique) selected on page 2: its kept + is round 7's case, not this one.
    const reusedMark = twoPages();
    const reusedMarkAfter = deleteSelectedDocumentObjects(reusedMark);
    expect(reusedTargetIdRefusal("delete", reusedMark, reusedMarkAfter)).toBeUndefined();
    expect(keptReusedIdMarkRefusal("delete", reusedMark, reusedMarkAfter)).toBe(PLUS_REFUSAL("delete"));
    expect(reusedTargetIdRefusal("delete", reusedMark, reusedMark)).toBeUndefined();
    // Two pages with every id unique: B and its + go, and so does a mark-only delete.
    const first = page([nOf("A"), plusOn("A")]);
    const second = page([nOf("B"), mark("plusB", { x: 212, y: 190 }, { anchor: { kind: "atom", objectId: "B", atomId: "n" } })]).pages[0]!;
    const unique = normalizeCommittedDocument({ ...first, pages: [first.pages[0]!, { ...second, id: "page-2" }] });
    for (const selected of [["B"], ["plusB"]]) {
      const before = selectDocumentObjects(unique, "page-2", selected);
      const after = deleteSelectedDocumentObjects(before);
      expect(after.pages[0]).toStrictEqual(before.pages[0]);
      expect(marksOn(after, 1)).toStrictEqual([]);
      expect(reusedTargetIdRefusal("delete", before, after)).toBeUndefined();
    }
    // A single page is never refused.
    const single = page([nOf("A"), plusOn("A")]);
    expect(reusedTargetIdRefusal("delete", single, deleteSelectedDocumentObjects(selectDocumentObjects(single, single.pages[0]!.id, ["plus"])))).toBeUndefined();
  });

  it("a page-1 mark removed by a page-2 delete would never exempt A: owner keys name nothing for a delete that changed two pages", () => {
    const before = twoPages();
    // What round 5 produced: B gone from page 2 and page 1's "plus" removed by id.
    const after = applyPatches(deleteSelectedDocumentObjects(before), [{ op: "removeObject", objectId: "plus" }], { now });
    expect(marksOn(after, 0)).toStrictEqual([]);
    expect(electronMarkOwnerKeys(before, after)).toStrictEqual([]);
  });

  it("a mark-only delete on page 2 names only page 2's owner, and none when the owner's id is also a molecule on page 1", () => {
    const pageTwo = (moleculeId: string): ChemDraftDocument => {
      const first = page([nOf("A"), plusOn("A")]);
      const second = page([nOf(moleculeId), mark("other", { x: 212, y: 190 }, { anchor: { kind: "atom", objectId: moleculeId, atomId: "n" } })]).pages[0]!;
      return selectDocumentObjects(normalizeCommittedDocument({ ...first, pages: [first.pages[0]!, { ...second, id: "page-2" }] }), "page-2", ["other"]);
    };
    const before = pageTwo("B");
    const markOnly = deleteSelectedDocumentObjects(before);
    expect(markOnly.pages[0]).toStrictEqual(before.pages[0]);
    expect(electronMarkOwnerKeys(before, markOnly)).toStrictEqual([{ pageId: "page-2", moleculeId: "B" }]);
    const shared = pageTwo("A");
    const sharedAfter = deleteSelectedDocumentObjects(shared);
    expect(marksOn(sharedAfter, 1)).toStrictEqual([]);
    expect(electronMarkOwnerKeys(shared, sharedAfter)).toStrictEqual([]);
  });
});
