import {
  applyPatch,
  applyPatches,
  createEmptyDocument,
  electronMarkDerivedChanges,
  objectIdentity,
  toEngineDocument,
  type ChemDraftDocument,
  type DocumentObject,
  type ElectronMarkObject,
  type MoleculeObject,
  type TextObject
} from "@chemdraft/chem-core";
import { ProposedDocumentPatchSchema } from "@chemdraft/plugin-api";
import { describe, expect, it } from "vitest";
import { assertPluginDocumentWriteScope, assertPluginPatchWriteScope } from "./index";

// MK-04 controls: the plugin checks do not read electronMarkDerivedChanges yet, so a derived mark change
// passes and refuses exactly as today. Letting them skip those entries is MK-03b's.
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
// Page 2 holds a different mark object, also named "plus", on its own sodium.
const page2Plus: ElectronMarkObject = { ...plus, x: 209 };

function drawing(): ChemDraftDocument {
  const blank = createEmptyDocument({ now: "2026-12-09T00:00:00.000Z" });
  const page = blank.pages[0]!;
  return toEngineDocument({
    ...blank,
    pages: [
      { ...page, objects: [na, eth, plus, lp, t1] },
      { ...page, id: "page-2", objects: [{ ...na }, page2Plus] }
    ]
  });
}

const removeNa = ProposedDocumentPatchSchema.parse({ reason: "Remove sodium", patch: { op: "removeObject", objectId: "na" } });
const refusedPlus = 'Plugin write refused: electron-mark "plus" was removed, but was not selected when the command started.';
const markOf = (document: ChemDraftDocument, pageIndex: number, id: string) =>
  document.pages[pageIndex]!.objects.find(object => object.id === id);
/** The whole message `run` throws; vitest's string `toThrow` accepts any message that contains it. */
function refusalOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("expected the write to be refused");
}

describe("plugin write checks with derived electron-mark changes (MK-04 controls)", () => {
  it("plugin preflight removal | passes today", () => {
    const before = drawing();
    const validated = assertPluginPatchWriteScope(before, removeNa, ["na"]);
    expect(markOf(validated, 0, "na")).toBeUndefined();
    expect(markOf(validated, 0, "plus")).toBe(markOf(before, 0, "plus"));
  });

  it("final check refuses a mark removed with its atom, as today, though the description lists it", () => {
    const before = drawing();
    const after = applyPatches(before, [{ op: "removeObject", objectId: "na" }, { op: "removeObject", objectId: "plus" }]);
    expect(markOf(after, 0, "na")).toBeUndefined();
    expect(markOf(after, 0, "plus")).toBeUndefined();
    expect(electronMarkDerivedChanges(before, after).removedWithAtom).toEqual([
      { pageId: before.pages[0]!.id, markId: "plus", identity: objectIdentity(markOf(before, 0, "plus")!) }
    ]);
    expect(refusalOf(() => assertPluginDocumentWriteScope(before, after, removeNa, ["na"]))).toBe(refusedPlus);
  });

  it("final check refuses a mark removed while its atom stays", () => {
    const before = drawing();
    const after = applyPatch(before, { op: "removeObject", objectId: "plus" });
    expect(markOf(after, 0, "na")).toBe(markOf(before, 0, "na"));
    expect(electronMarkDerivedChanges(before, after).removedWithAtom).toEqual([]);
    expect(refusalOf(() => assertPluginDocumentWriteScope(before, after, removeNa, ["na"]))).toBe(refusedPlus);
  });

  it("final check refuses an unselected mark that gains the flag and also moves by 1 px", () => {
    const before = drawing();
    const after = applyPatch(before, { op: "updateObject", objectId: "lp", changes: { atomAssociation: "explicit", x: lp.x + 1 } });
    expect(markOf(after, 0, "lp")).toMatchObject({ atomAssociation: "explicit", x: lp.x + 1 });
    expect(electronMarkDerivedChanges(before, after).representationOnly).toEqual([]);
    expect(refusalOf(() => assertPluginDocumentWriteScope(before, after, removeNa, ["na"]))).toBe(
      'Plugin write refused: electron-mark "lp" was changed (x, atomAssociation), but was not selected when the command started.');
  });

  it("final check refuses a same-id mark removed on page 2 while page 1's atom goes", () => {
    const before = drawing();
    const [page1, page2] = before.pages as [typeof before.pages[0], typeof before.pages[0]];
    const after: ChemDraftDocument = {
      ...before,
      pages: [
        { ...page1, objects: page1.objects.filter((object: DocumentObject) => object.id !== "na") },
        { ...page2, objects: page2.objects.filter((object: DocumentObject) => object.id !== "plus") }
      ]
    };
    expect(markOf(after, 0, "plus")).toBe(markOf(before, 0, "plus"));
    expect(after.pages[1]!.objects.some(object => object.id === "plus")).toBe(false);
    // Page 2's sodium stays, so its mark was not removed with its atom; page 1's mark is still there.
    expect(electronMarkDerivedChanges(before, after)).toEqual({ removedWithAtom: [], representationOnly: [] });
    expect(refusalOf(() => assertPluginDocumentWriteScope(before, after, removeNa, ["na"]))).toBe(refusedPlus);
  });
});
