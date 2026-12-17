import { describe, expect, it } from "vitest";
import {
  createEmptyDocument,
  electronMarkDerivedChanges,
  objectIdentity,
  retainObjectIdentity,
  type ChemDraftDocument,
  type DocumentObject,
  type ElectronMarkObject,
  type MoleculeObject,
  type TextObject
} from "./index";

const na: MoleculeObject = {
  id: "na", type: "molecule", x: 200, y: 200, width: 0, height: 0, rotation: 0, style: {},
  structureFormat: "smiles", structure: "[Na+]",
  atoms: [{ id: "a0", element: "Na", x: 200, y: 200, formalCharge: 1, markCharge: 1 }],
  bonds: [], superatoms: [], rGroups: []
};
const eth: MoleculeObject = {
  id: "eth", type: "molecule", x: 226, y: 200, width: 22, height: 0, rotation: 0, style: {},
  structureFormat: "smiles", structure: "CC",
  atoms: [
    { id: "e0", element: "C", x: 226, y: 200, formalCharge: 0 },
    { id: "e1", element: "C", x: 248, y: 200, formalCharge: 0 }
  ],
  bonds: [{ id: "ee", fromAtomId: "e0", toAtomId: "e1", order: "single" }], superatoms: [], rGroups: []
};
const plus: ElectronMarkObject = {
  id: "plus", type: "electron-mark", markKind: "charge", charge: 1,
  anchor: { kind: "atom", objectId: "na", atomId: "a0" }, atomAssociation: "explicit",
  x: 208, y: 184, width: 12, height: 12, rotation: 0, style: {}
};
const lp: ElectronMarkObject = {
  id: "lp", type: "electron-mark", markKind: "lone-pair",
  anchor: { kind: "atom", objectId: "eth", atomId: "e1" },
  x: 250, y: 186, width: 12, height: 12, rotation: 0, style: {}
};
const t1: TextObject = {
  id: "t1", type: "text", text: "Unrelated", spans: [],
  x: 600, y: 500, width: 60, height: 20, rotation: 0, style: {}
};
// Page 2: a different molecule and a different mark object, reusing the ids "na" and "plus".
const na2: MoleculeObject = { ...na, atoms: na.atoms.map(atom => ({ ...atom })) };
const plus2: ElectronMarkObject = { ...plus, anchor: { kind: "atom", objectId: "na", atomId: "a0" } };

function drawing(page1Extra: readonly DocumentObject[] = []): ChemDraftDocument {
  const blank = createEmptyDocument({ now: "2026-12-09T00:00:00.000Z" });
  const page = blank.pages[0]!;
  return {
    ...blank,
    pages: [
      { ...page, objects: [na, eth, plus, lp, t1, ...page1Extra] },
      { ...page, id: "page-2", objects: [na2, plus2] }
    ]
  };
}

/** `document` with page `index`'s objects passed through `edit`; every other page kept by reference. */
function editPage(document: ChemDraftDocument, index: number,
  edit: (objects: readonly DocumentObject[]) => DocumentObject[]): ChemDraftDocument {
  return { ...document, pages: document.pages.map((page, i) => i === index ? { ...page, objects: edit(page.objects) } : page) };
}

/** An edited copy of `original` that keeps its host identity. */
function retained<T extends DocumentObject>(original: T, copy: T): T {
  retainObjectIdentity(original, copy);
  return copy;
}

const nothing = { removedWithAtom: [], representationOnly: [] };

describe("electronMarkDerivedChanges", () => {
  it("(i) lists a mark removed with its atom, on its own page only", () => {
    const before = drawing();
    const after = editPage(before, 0, objects => objects.filter(object => object.id !== "na" && object.id !== "plus"));
    const pageId = before.pages[0]!.id;
    expect(electronMarkDerivedChanges(before, after)).toEqual({
      removedWithAtom: [{ pageId, markId: "plus", identity: objectIdentity(plus) }],
      representationOnly: []
    });
    expect(after.pages[1]!.objects).toContain(plus2);
  });

  it("(i) does not list a same-id mark on another page whose own atom stays", () => {
    const before = drawing();
    const after = editPage(editPage(before, 0, objects => objects.filter(object => object.id !== "na" && object.id !== "plus")),
      1, objects => objects.filter(object => object.id !== "plus"));
    const result = electronMarkDerivedChanges(before, after);
    expect(result.removedWithAtom).toEqual([{ pageId: before.pages[0]!.id, markId: "plus", identity: objectIdentity(plus) }]);
    expect(result.removedWithAtom.some(change => change.pageId === "page-2")).toBe(false);
  });

  it("(ii) does not list a mark removed while its atom stays", () => {
    const before = drawing();
    const after = editPage(before, 0, objects => objects.filter(object => object.id !== "plus"));
    expect(electronMarkDerivedChanges(before, after)).toEqual(nothing);
  });

  it("does not list a mark removed when its molecule stays but loses another atom", () => {
    const before = drawing();
    const after = editPage(before, 0, objects => objects.filter(object => object.id !== "lp").map(object =>
      object === eth ? retained(eth, { ...eth, structure: "C", atoms: [eth.atoms[1]!], bonds: [] }) : object));
    expect(electronMarkDerivedChanges(before, after)).toEqual(nothing);
  });

  it("lists a mark removed when its molecule stays but loses the mark's atom", () => {
    const before = drawing();
    const after = editPage(before, 0, objects => objects.filter(object => object.id !== "lp").map(object =>
      object === eth ? retained(eth, { ...eth, structure: "C", atoms: [eth.atoms[0]!], bonds: [] }) : object));
    expect(electronMarkDerivedChanges(before, after)).toEqual({
      removedWithAtom: [{ pageId: before.pages[0]!.id, markId: "lp", identity: objectIdentity(lp) }],
      representationOnly: []
    });
  });

  it("(iii) lists a mark whose only change is gaining the explicit flag on the same link", () => {
    const before = drawing();
    const copy = retained(lp, { ...lp, atomAssociation: "explicit" });
    const after = editPage(before, 0, objects => objects.map(object => object === lp ? copy : object));
    expect(electronMarkDerivedChanges(before, after)).toEqual({
      removedWithAtom: [],
      representationOnly: [{ pageId: before.pages[0]!.id, markId: "lp", identity: objectIdentity(lp) }]
    });
  });

  it("(iv) does not list a mark that gains the flag and also moves by 1 px", () => {
    const before = drawing();
    const copy = retained(lp, { ...lp, atomAssociation: "explicit", x: lp.x + 1 });
    const after = editPage(before, 0, objects => objects.map(object => object === lp ? copy : object));
    expect(electronMarkDerivedChanges(before, after)).toEqual(nothing);
  });

  it("(v) lists a plain point mark that gains its frame center and the flag, frame unchanged", () => {
    const pt: ElectronMarkObject = {
      id: "pt", type: "electron-mark", markKind: "radical-dot", anchor: { kind: "point" },
      x: 400, y: 300, width: 10, height: 10, rotation: 0, style: {}
    };
    const before = drawing([pt]);
    const copy = retained(pt, { ...pt, anchor: { kind: "point", point: { x: 405, y: 305 } }, atomAssociation: "explicit" });
    const after = editPage(before, 0, objects => objects.map(object => object === pt ? copy : object));
    expect(electronMarkDerivedChanges(before, after)).toEqual({
      removedWithAtom: [],
      representationOnly: [{ pageId: before.pages[0]!.id, markId: "pt", identity: objectIdentity(pt) }]
    });
  });

  it("(v) does not list a plain point mark that gains a point other than its frame center", () => {
    const pt: ElectronMarkObject = {
      id: "pt", type: "electron-mark", markKind: "radical-dot", anchor: { kind: "point" },
      x: 400, y: 300, width: 10, height: 10, rotation: 0, style: {}
    };
    const before = drawing([pt]);
    const copy = retained(pt, { ...pt, anchor: { kind: "point", point: { x: 406, y: 305 } }, atomAssociation: "explicit" });
    const after = editPage(before, 0, objects => objects.map(object => object === pt ? copy : object));
    expect(electronMarkDerivedChanges(before, after)).toEqual(nothing);
  });

  it("(vi) does not list a mark relinked to another atom", () => {
    const before = drawing();
    const copy = retained(lp, { ...lp, anchor: { kind: "atom", objectId: "eth", atomId: "e0" }, atomAssociation: "explicit" });
    const after = editPage(before, 0, objects => objects.map(object => object === lp ? copy : object));
    expect(electronMarkDerivedChanges(before, after)).toEqual(nothing);
  });

  it("(vii) does not list a mark object with a different identity under the same id", () => {
    const before = drawing();
    const fresh: ElectronMarkObject = { ...lp, atomAssociation: "explicit" };
    expect(objectIdentity(fresh)).not.toBe(objectIdentity(lp));
    const sameAtoms = editPage(before, 0, objects => objects.map(object => object === lp ? fresh : object));
    expect(electronMarkDerivedChanges(before, sameAtoms)).toEqual(nothing);
  });

  it("lists the marks of a removed page whose atoms left with it, and nothing on the page kept", () => {
    const before = drawing();
    const after = { ...before, pages: [before.pages[1]!] };
    const pageId = before.pages[0]!.id;
    expect(after.pages[0]!.objects).toEqual([na2, plus2]);
    expect(electronMarkDerivedChanges(before, after)).toEqual({
      removedWithAtom: [
        { pageId, markId: "plus", identity: objectIdentity(plus) },
        { pageId, markId: "lp", identity: objectIdentity(lp) }
      ],
      representationOnly: []
    });
  });

  it("does not list a mark removed when its molecule is replaced by a text under the same id", () => {
    const before = drawing();
    const sodiumLabel: TextObject = { ...t1, id: "na", text: "Na+", x: 200, y: 200 };
    const after = editPage(before, 0, objects => objects.filter(object => object.id !== "plus")
      .map(object => object === na ? sodiumLabel : object));
    expect(after.pages[0]!.objects.filter(object => object.id === "na")).toEqual([sodiumLabel]);
    expect(electronMarkDerivedChanges(before, after)).toEqual(nothing);
  });

  it("does not list a mark that moved to another page with its molecule", () => {
    const before = drawing();
    const after = {
      ...before,
      pages: [
        { ...before.pages[0]!, objects: before.pages[0]!.objects.filter(object => object.id !== "na" && object.id !== "plus") },
        { ...before.pages[1]!, objects: [...before.pages[1]!.objects, na, plus] }
      ]
    };
    expect(electronMarkDerivedChanges(before, after)).toEqual(nothing);
  });

  it("lists nothing for an unchanged document", () => {
    const before = drawing();
    expect(electronMarkDerivedChanges(before, before)).toEqual(nothing);
  });
});
