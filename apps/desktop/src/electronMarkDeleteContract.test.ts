import { describe, expect, it } from "vitest";
import {
  applyPatches,
  createEmptyDocument,
  type ChemDraftDocument,
  type DocumentObject,
  type ElectronMarkObject,
  type MoleculeAtom,
  type MoleculeBond,
  type MoleculeObject
} from "@chemdraft/chem-core";
import { nativeSingleBondGraphMetadata, nativeSingleBondGraphSmiles } from "@chemdraft/document-workflow-core";
import {
  applyEditorSaveResultWithLabelWarnings,
  applyNativeAtomLabelClearTarget,
  applyNativeMoleculeDeleteTarget,
  applyNativeMoleculePartDeleteTarget,
  createSelectionClipboardPayload,
  deleteClipboardSelection,
  deleteSelectedDocumentObjects,
  normalizeCommittedDocument,
  selectDocumentObject,
  selectDocumentObjects
} from "./documentWorkflow";
import { applyEraserSweep } from "./documentWindow/selection/regionSelection";

const now = "2026-12-09T00:00:00.000Z";
const a0: MoleculeAtom = { id: "a0", element: "Na", x: 200, y: 200, formalCharge: 1, markCharge: 1 };
const e0: MoleculeAtom = { id: "e0", element: "C", x: 226, y: 200, formalCharge: 0 };
const e1: MoleculeAtom = { id: "e1", element: "C", x: 248, y: 200, formalCharge: 0 };
const ee: MoleculeBond = { id: "ee", fromAtomId: "e0", toAtomId: "e1", order: "single" };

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
    anchor: { kind: "point", point: center }, x: center.x - 6, y: center.y - 6,
    width: 12, height: 12, rotation: 0, style: {}, ...fields
  };
}

const na = molecule("na", [a0], []);
const eth = molecule("eth", [e0, e1], [ee]);
const plus = mark("plus", { x: 214, y: 190 }, { anchor: { kind: "atom", objectId: "na", atomId: "a0" } });
const lpE = mark("lpE", { x: 256, y: 192 }, {
  markKind: "lone-pair", charge: undefined, anchor: { kind: "atom", objectId: "eth", atomId: "e1" }
});
const free = mark("free", { x: 500, y: 500 });
const t1: DocumentObject = {
  id: "t1", type: "text", text: "Unrelated", spans: [],
  x: 600, y: 500, width: 60, height: 20, rotation: 0, style: {}
};

function drawing(objects: readonly DocumentObject[] = [na, eth, plus, lpE, free, t1]): ChemDraftDocument {
  const empty = createEmptyDocument({ now });
  const pageId = empty.pages[0]!.id;
  return normalizeCommittedDocument(applyPatches(empty,
    objects.map(object => ({ op: "addObject", pageId, object }) as const), { now }));
}

function objectOf<T extends DocumentObject>(document: ChemDraftDocument, id: string): T | undefined {
  return document.pages[0]!.objects.find(object => object.id === id) as T | undefined;
}

function identity(molecule: MoleculeObject) {
  return {
    formula: nativeSingleBondGraphMetadata(molecule.atoms, molecule.bonds).formula,
    smiles: nativeSingleBondGraphSmiles(molecule.atoms, molecule.bonds)
  };
}

function atomFields(molecule: MoleculeObject) {
  return molecule.atoms.map(atom => ({
    id: atom.id, element: atom.element, formalCharge: atom.formalCharge, markCharge: atom.markCharge
  }));
}

const expectedNa = molecule("expected-na", [a0], []);
const expectedNeutralEthane = molecule("expected-neutral-ethane", [e0, e1], [ee]);
const expectedChargedEthane = molecule("expected-charged-ethane", [
  { ...e0, formalCharge: 1, markCharge: 1 }, e1
], [ee]);

function removalObservation(run: (before: ChemDraftDocument) => ChemDraftDocument) {
  const before = drawing();
  const after = normalizeCommittedDocument(run(before));
  const afterEth = objectOf<MoleculeObject>(after, "eth")!;
  const afterNa = objectOf<MoleculeObject>(after, "na");
  return {
    before: {
      na: identity(objectOf<MoleculeObject>(before, "na")!),
      eth: identity(objectOf<MoleculeObject>(before, "eth")!)
    },
    after: { na: afterNa ? identity(afterNa) : undefined, eth: identity(afterEth) },
    ethAtoms: atomFields(afterEth),
    plusPresent: objectOf(after, "plus") !== undefined,
    lpEPresent: objectOf(after, "lpE") !== undefined,
    freePresent: objectOf(after, "free") !== undefined
  };
}

const neutralAfter = {
  na: undefined, eth: identity(expectedNeutralEthane)
};
const currentRemoval = {
  before: { na: identity(expectedNa), eth: identity(expectedNeutralEthane) },
  after: { na: undefined, eth: identity(expectedChargedEthane) },
  ethAtoms: [
    { id: "e0", element: "C", formalCharge: 1, markCharge: 1 },
    { id: "e1", element: "C", formalCharge: 0, markCharge: undefined }
  ],
  plusPresent: true, lpEPresent: true, freePresent: true
};
const futureRemoval = {
  ...currentRemoval, after: neutralAfter,
  ethAtoms: [
    { id: "e0", element: "C", formalCharge: 0, markCharge: undefined },
    { id: "e1", element: "C", formalCharge: 0, markCharge: undefined }
  ],
  plusPresent: false
};

const routes = [
  { name: "applyNativeMoleculeDeleteTarget", run: (document: ChemDraftDocument) =>
    applyNativeMoleculeDeleteTarget(document, { kind: "atom", objectId: "na", atomId: "a0", distanceToPointer: 0 }) },
  { name: "applyNativeMoleculePartDeleteTarget", run: (document: ChemDraftDocument) =>
    applyNativeMoleculePartDeleteTarget(document, { kind: "parts", objectId: "na", atomIds: ["a0"], bondIds: [] }) },
  { name: "applyEraserSweep", run: (document: ChemDraftDocument) =>
    applyEraserSweep(document, { objectIds: ["na"], moleculeParts: [] }) },
  { name: "deleteSelectedDocumentObjects", run: (document: ChemDraftDocument) =>
    deleteSelectedDocumentObjects(document, ["na"]) }
].map(route => ({ ...route, observation: removalObservation(route.run) }));

describe("desktop delete and clear routes", () => {
  for (const route of routes) {
    it(`delete-leaves-charge-mark | ${route.name} | removes the deleted atom's mark, ethane stays neutral`, () => {
      expect(route.observation).toEqual(futureRemoval);
    });
  }

  it("delete-leaves-charge-mark | deleteClipboardSelection (Cut) | carried mark is already removed", () => {
    const observation = removalObservation(before => {
      const selected = selectDocumentObjects(before, before.pages[0]!.id, ["na"]);
      const payload = createSelectionClipboardPayload(selected)!;
      return deleteClipboardSelection(selected, payload, ["na"]);
    });
    expect(observation).toEqual(futureRemoval);
  });

  it("delete-leaves-charge-mark | applyNativeAtomLabelClearTarget | charge stays on the surviving atom", () => {
    const m0: MoleculeAtom = { id: "m0", element: "C", x: 300, y: 300, formalCharge: 0 };
    const n0: MoleculeAtom = { id: "n0", element: "N", x: 322, y: 300, formalCharge: 1, markCharge: 1 };
    const mm: MoleculeBond = { id: "mm", fromAtomId: "m0", toAtomId: "n0", order: "single" };
    const mn = molecule("mn", [m0, n0], [mm]);
    const charge = mark("mn-plus", { x: 314, y: 290 }, {
      anchor: { kind: "atom", objectId: "mn", atomId: "n0" }
    });
    const before = drawing([mn, charge]);
    const after = normalizeCommittedDocument(applyNativeAtomLabelClearTarget(before,
      { kind: "atom", objectId: "mn", atomId: "n0", distanceToPointer: 0 }));
    const afterMn = objectOf<MoleculeObject>(after, "mn")!;
    const expected = molecule("expected-cleared", [m0, { ...n0, element: "C" }], [mm]);
    expect(atomFields(afterMn)).toEqual([
      { id: "m0", element: "C", formalCharge: 0, markCharge: undefined },
      { id: "n0", element: "C", formalCharge: 1, markCharge: 1 }
    ]);
    expect(identity(afterMn)).toEqual(identity(expected));
    expect(objectOf<ElectronMarkObject>(after, "mn-plus")!.anchor).toEqual({
      kind: "atom", objectId: "mn", atomId: "n0"
    });
  });
});

const c0: MoleculeAtom = { id: "c0", element: "C", x: 100, y: 100, formalCharge: 0 };
const c1: MoleculeAtom = { id: "c1", element: "C", x: 122, y: 100, formalCharge: 0 };
const oxygen: MoleculeAtom = { id: "o", element: "O", x: 144, y: 100, formalCharge: 0 };
const cc: MoleculeBond = { id: "cc", fromAtomId: "c0", toAtomId: "c1", order: "single" };
const co: MoleculeBond = { id: "co", fromAtomId: "c1", toAtomId: "o", order: "single" };
const cco = molecule("cco", [c0, c1, oxygen], [cc, co]);
const lp1 = mark("lp1", { x: 152, y: 92 }, {
  markKind: "lone-pair", charge: undefined, anchor: { kind: "atom", objectId: "cco", atomId: "o" }
});
const v3000Order: Record<MoleculeBond["order"], string> = {
  single: "1", double: "2", triple: "3", aromatic: "4"
} as Record<MoleculeBond["order"], string>;

function editorV3000(atoms: readonly MoleculeAtom[], bonds: readonly MoleculeBond[]): string {
  return [
    "-INDIGO-", "", "  0  0  0  0  0  0  0  0  0  0  0 V3000",
    "M  V30 BEGIN CTAB",
    `M  V30 COUNTS ${atoms.length} ${bonds.length} 0 0 0`,
    "M  V30 BEGIN ATOM",
    ...atoms.map((atom, index) => `M  V30 ${index + 1} ${atom.element} ${(atom.x / 30).toFixed(4)} ${(-atom.y / 30).toFixed(4)} 0.0 0${atom.formalCharge ? ` CHG=${atom.formalCharge}` : ""}`),
    "M  V30 END ATOM",
    "M  V30 BEGIN BOND",
    ...bonds.map((bond, index) => {
      const from = atoms.findIndex(atom => atom.id === bond.fromAtomId) + 1;
      const to = atoms.findIndex(atom => atom.id === bond.toAtomId) + 1;
      return `M  V30 ${index + 1} ${v3000Order[bond.order] ?? "1"} ${from} ${to}`;
    }),
    "M  V30 END BOND", "M  V30 END CTAB", "M  END"
  ].join("\n");
}

function save(document: ChemDraftDocument, atoms: readonly MoleculeAtom[], bonds: readonly MoleculeBond[]) {
  return applyEditorSaveResultWithLabelWarnings(document, {
    object: { ...cco, structureFormat: "molfile-v3000", structure: editorV3000(atoms, bonds) }, warnings: []
  });
}

const lonePairSaveRefusal = "The structure editor can't keep this molecule's lone pairs on the right atoms when atoms are added, removed or reordered. Remove the lone pairs first, or edit on the canvas.";

function editorSaveObservation(kind: "drop" | "reorder") {
  const before = drawing([cco, lp1]);
  const selected = selectDocumentObject(before, "cco");
  const applied = kind === "drop"
    ? save(selected, [c1, oxygen], [co])
    : save(selected, [oxygen, c1, c0], [cc, co]);
  const saved = objectOf<MoleculeObject>(applied.document, "cco")!;
  return {
    selected,
    document: applied.document,
    refusal: applied.refusal,
    returnedInput: applied.document === selected,
    savedHasO: saved.atoms.some(atom => atom.id === "o"),
    oElement: saved.atoms.find(atom => atom.id === "o")?.element,
    lpAnchor: objectOf<ElectronMarkObject>(applied.document, "lp1")!.anchor
  };
}

const editorSaves = (["drop", "reorder"] as const).map(kind => ({
  kind, route: kind === "drop" ? "structure-editor save drops lone-pair atom" : "structure-editor save reorders atoms",
  observation: editorSaveObservation(kind)
}));

describe("structure-editor saves with lone pairs", () => {
  for (const { kind, route, observation } of editorSaves) {
    it(`marks-one-ownership-rule | ${route} | MK-07 defect, pinned`, () => {
      expect(observation.refusal).toBeUndefined();
      expect(observation.returnedInput).toBe(false);
      expect(observation.savedHasO).toBe(kind === "reorder");
      expect(observation.oElement).toBe(kind === "reorder" ? "C" : undefined);
      expect(observation.lpAnchor).toEqual({ kind: "atom", objectId: "cco", atomId: "o" });
    });

    it.fails(`marks-one-ownership-rule | ${route} | flip MK-07`, () => {
      expect(observation.refusal).toBe(lonePairSaveRefusal);
      expect(observation.returnedInput).toBe(true);
      expect(observation.document).toBe(observation.selected);
    });
  }
});
