import { describe, expect, it } from "vitest";
import {
  applyPatches,
  createEmptyDocument,
  type ChemDraftDocument,
  type DocumentObject,
  type DocumentPatch,
  type ElectronMarkObject,
  type MoleculeAtom,
  type MoleculeObject
} from "./index";

const now = "2026-12-09T00:00:00.000Z";
const a0: MoleculeAtom = { id: "a0", element: "Na", x: 200, y: 200, formalCharge: 1, markCharge: 1 };
const e0: MoleculeAtom = { id: "e0", element: "C", x: 226, y: 200, formalCharge: 0 };
const e1: MoleculeAtom = { id: "e1", element: "C", x: 248, y: 200, formalCharge: 0 };
const na: MoleculeObject = {
  id: "na", type: "molecule", x: 200, y: 200, width: 0, height: 0, rotation: 0, style: {},
  structureFormat: "smiles", structure: "[Na+]", atoms: [a0], bonds: [], superatoms: [], rGroups: []
};
const eth: MoleculeObject = {
  id: "eth", type: "molecule", x: 226, y: 200, width: 22, height: 0, rotation: 0, style: {},
  structureFormat: "smiles", structure: "CC", atoms: [e0, e1],
  bonds: [{ id: "ee", fromAtomId: "e0", toAtomId: "e1", order: "single" }], superatoms: [], rGroups: []
};
const plus: ElectronMarkObject = {
  id: "plus", type: "electron-mark", markKind: "charge", charge: 1,
  anchor: { kind: "atom", objectId: "na", atomId: "a0" }, atomAssociation: "explicit",
  x: 208, y: 184, width: 12, height: 12, rotation: 0, style: {}
};
const lpE: ElectronMarkObject = {
  id: "lpE", type: "electron-mark", markKind: "lone-pair",
  anchor: { kind: "atom", objectId: "eth", atomId: "e1" }, atomAssociation: "explicit",
  x: 250, y: 186, width: 12, height: 12, rotation: 0, style: {}
};
const free: ElectronMarkObject = {
  id: "free", type: "electron-mark", markKind: "charge", charge: 1,
  anchor: { kind: "point", point: { x: 500, y: 500 } }, atomAssociation: "explicit",
  x: 494, y: 494, width: 12, height: 12, rotation: 0, style: {}
};
const t1: DocumentObject = {
  id: "t1", type: "text", text: "Unrelated", spans: [],
  x: 600, y: 500, width: 60, height: 20, rotation: 0, style: {}
};

function drawing(extra: readonly DocumentObject[] = []): ChemDraftDocument {
  const empty = createEmptyDocument({ now });
  const pageId = empty.pages[0]!.id;
  return applyPatches(empty, [
    ...[na, eth, plus, lpE, free, t1, ...extra].map(object => ({ op: "addObject", pageId, object }) as const),
    { op: "setSelection", pageId, objectIds: ["na", "plus"] }
  ], { now });
}

function objectOf<T extends DocumentObject>(document: ChemDraftDocument, id: string): T | undefined {
  return document.pages[0]!.objects.find(object => object.id === id) as T | undefined;
}

interface RemovalCase {
  route: string;
  before: ChemDraftDocument;
  after: ChemDraftDocument;
  markId: "plus" | "lpE";
  anchor: ElectronMarkObject["anchor"];
  selected: boolean;
  ethAtoms: readonly MoleculeAtom[];
}

function removalCase(route: string, patches: readonly DocumentPatch[], markId: "plus" | "lpE" = "plus",
  options: { deferGroupCleanup?: boolean } = {}): RemovalCase {
  const before = drawing();
  const after = applyPatches(before, [...patches], { now, ...options });
  return {
    route, before, after, markId,
    anchor: markId === "plus" ? plus.anchor : lpE.anchor,
    selected: markId === "plus",
    ethAtoms: patches.some(patch => patch.op === "updateObject" && patch.objectId === "eth") ? [e0] : [e0, e1]
  };
}

function observation(item: RemovalCase) {
  const mark = objectOf<ElectronMarkObject>(item.after, item.markId);
  return {
    markPresent: mark !== undefined,
    anchor: mark?.anchor,
    selected: item.after.selection.objectIds.includes(item.markId),
    ethAtoms: objectOf<MoleculeObject>(item.after, "eth")!.atoms,
    freePresent: objectOf(item.after, "free") !== undefined
  };
}

const removalCases = [
  removalCase("chem-core removeObject", [{ op: "removeObject", objectId: "na" }]),
  removalCase("chem-core removal run", [
    { op: "removeObject", objectId: "na" }, { op: "removeObject", objectId: "t1" }
  ]),
  removalCase("chem-core updateObject drops linked atom", [
    { op: "updateObject", objectId: "eth", changes: { atoms: [e0], bonds: [] } }
  ], "lpE"),
  removalCase("chem-core deferGroupCleanup", [{ op: "removeObject", objectId: "na" }], "plus",
    { deferGroupCleanup: true })
];

describe("chem-core electron-mark removal contract", () => {
  for (const item of removalCases) {
    const actual = observation(item);
    const current = {
      markPresent: true, anchor: item.anchor, selected: item.selected,
      ethAtoms: item.ethAtoms, freePresent: true
    };
    const future = { ...current, markPresent: false, anchor: undefined, selected: false };

    it(`delete-leaves-charge-mark | ${item.route} | MK-09 defect, pinned`, () => {
      expect(actual).toEqual(current);
      expect(objectOf(item.after, "na") === undefined).toBe(item.route !== "chem-core updateObject drops linked atom");
    });

    it.fails(`delete-leaves-charge-mark | ${item.route} | flip MK-09`, () => {
      expect(actual).toEqual(future);
    });
  }

  it("delete-leaves-charge-mark | chem-core merge-shaped re-link | mark keeps its new owner", () => {
    const before = drawing();
    const after = applyPatches(before, [
      { op: "updateObject", objectId: "plus", changes: { anchor: { kind: "atom", objectId: "eth", atomId: "e0" } } },
      { op: "removeObject", objectId: "na" }
    ], { now });
    expect(objectOf<ElectronMarkObject>(after, "plus")).toMatchObject({
      anchor: { kind: "atom", objectId: "eth", atomId: "e0" }, atomAssociation: "explicit"
    });
    expect(after.selection.objectIds).toContain("plus");
    expect(objectOf<MoleculeObject>(after, "eth")!.atoms).toEqual([e0, e1]);
    expect(objectOf(after, "free")).toBeDefined();
  });

  it("delete-leaves-charge-mark | chem-core previously dangling link | unrelated removal preserves the mark", () => {
    const old: ElectronMarkObject = {
      ...plus, id: "old", anchor: { kind: "atom", objectId: "gone", atomId: "missing" }
    };
    const before = drawing([old]);
    const after = applyPatches(before, [{ op: "removeObject", objectId: "t1" }], { now });
    expect(objectOf(after, "old")).toEqual(objectOf(before, "old"));
    expect(objectOf<MoleculeObject>(after, "eth")!.atoms).toEqual([e0, e1]);
    expect(objectOf(after, "free")).toBeDefined();
  });
});
