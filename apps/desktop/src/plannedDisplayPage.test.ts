import { describe, expect, it } from "vitest";
import type { MoleculeObject } from "@chemdraft/chem-core";
import { applyChargeToolAtNativeAtom, applyNativeAtomElementTarget, clearElectronMarksOfNewBonds, commitNativeAtomLabelTarget, createPhase4Document, insertNativeTemplateMolecule, insertNativeTextObject, nativeSingleBondToolAtPoint, selectDocumentObjects } from "./documentWorkflow";
import { planDisplayPage } from "./plannedDisplayPage";

function fixture() {
  const document = insertNativeTextObject(insertNativeTemplateMolecule(
    insertNativeTemplateMolecule(createPhase4Document(), { x: 300, y: 300 }, "cyclohexane"),
    { x: 500, y: 300 }, "benzene"), { x: 100, y: 100 }, "Unchanged text");
  const page = document.pages[0];
  const molecule = page.objects[0] as MoleculeObject;
  const target = { objectId: molecule.id, kind: "atom" as const, atomId: molecule.atoms[0]!.id, distanceToPointer: 0 };
  return { document, page, molecule, target };
}

describe("display page identity", () => {
  it("shows a relocated mark in the attachment preview", () => {
    const { document, target } = fixture();
    const marked = applyChargeToolAtNativeAtom(document, 1, target);
    const page = marked.pages[0];
    const oldMark = page.objects.find(object => object.type === "electron-mark")!;
    const preview = commitNativeAtomLabelTarget(marked, target, "OMe", { literal: true });
    const newMark = preview.document.pages[0].objects.find(object => object.id === oldMark.id)!;
    expect(newMark).not.toEqual(oldMark);
    expect(planDisplayPage(page, preview).objects.find(object => object.id === oldMark.id)).toEqual(newMark);
  });
  it("returns the exact page with no edit or double-bond hover", () => {
    const { page } = fixture();
    expect(planDisplayPage(page)).toBe(page);
  });
  it("returns the exact page for an ordinary relabel draft", () => {
    const { document, molecule, target } = fixture();
    const draft = applyNativeAtomElementTarget(document, target, "NMe", { literal: true });
    const page = draft.pages[0];
    const preview = commitNativeAtomLabelTarget(draft, target, "NMe", {
      literal: true, beforeAtom: molecule.atoms[0], beforeMolecule: molecule
    });
    expect(preview.target).toBe(target);
    expect(planDisplayPage(page, preview)).toBe(page);
  });
  it("changes only the edited molecule for a substituent preview", () => {
    const { document, page, target } = fixture();
    const preview = commitNativeAtomLabelTarget(document, target, "OMe", { literal: true });
    const display = planDisplayPage(page, preview);
    expect(display).not.toBe(page);
    expect(display.objects[0]).not.toBe(page.objects[0]);
    expect((display.objects[0] as MoleculeObject).atoms).toHaveLength(7);
    for (let i = 1; i < page.objects.length; i++) expect(display.objects[i]).toBe(page.objects[i]);
    expect((page.objects[0] as MoleculeObject).atoms).toHaveLength(6);
  });
  it("shows only the marks of a planned page (a held Bond tool drag's release), and keeps the page when none moved", () => {
    const { document, target } = fixture();
    const charged = applyChargeToolAtNativeAtom(document, 1, target);
    const marked = selectDocumentObjects(charged, charged.pages[0].id, [target.objectId]);
    const page = marked.pages[0];
    const mark = page.objects.find(object => object.type === "electron-mark")!;
    const atom = (page.objects[0] as MoleculeObject).atoms[0]!;
    const planned = clearElectronMarksOfNewBonds(marked, nativeSingleBondToolAtPoint(marked, { x: atom.x, y: atom.y }).document).pages[0];
    const plannedMark = planned.objects.find(object => object.id === mark.id)!;
    expect(plannedMark).not.toEqual(mark);
    const display = planDisplayPage(page, undefined, undefined, planned);
    expect(display.objects.map(object => object.id)).toEqual(page.objects.map(object => object.id));
    for (const object of display.objects) expect(object).toBe(object.id === mark.id ? plannedMark : page.objects.find(o => o.id === object.id));
    expect(planDisplayPage(page, undefined, undefined, page)).toBe(page);
    expect(planDisplayPage(page, undefined, undefined, { ...page, objects: page.objects.filter(object => object.id !== mark.id) })).toBe(page);
  });
});
