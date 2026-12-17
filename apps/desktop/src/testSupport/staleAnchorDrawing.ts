import { expect } from "vitest";
import { applyPatch, applyPatches, type ElectronMarkObject, type MoleculeObject } from "@chemdraft/chem-core";
import { transformPointForObject } from "@chemdraft/layout-engine";
import { phase4Timestamp } from "@chemdraft/document-workflow-core";
import {
  committedElectronMarkAssignments, committedNormalForm, createNativeTemplateMolecule, normalizeCommittedDocument, selectDocumentObjects,
  type NativeElectronMarkSpec
} from "../documentWorkflow";
import { electronMarkDropFixture } from "./electronMarkDropFixture";

/**
 * Glycine A (its N's mark) and benzene B, with the mark edited the way an opened file can keep it:
 * still anchored to A's N, but not explicitly, and sitting where `place` puts it. The open path keeps
 * stored marks as they are (`preserveElectronMarks`), so the stale anchor survives; the committed
 * assignment resolver, which the rotation cascade follows, decides the mark's real owner.
 *
 * `consistent: true` gives A and B the atom fields the commit derives (their objects from
 * `normalizeCommittedDocument`) while the mark stays as stored, so N no longer stores the mark and the
 * drawing is its own commit normal form: a file saved after the mark was moved, then reopened.
 * Without it N still stores the mark, as an older, inconsistent file does.
 */
export function staleAnchorDrawing(spec: NativeElectronMarkSpec, place: (benzene: MoleculeObject) => { x: number; y: number },
  association: ElectronMarkObject["atomAssociation"] = undefined, options: { consistent?: boolean } = {}) {
  const { document: source } = electronMarkDropFixture(spec);
  const sourceMolecule = source.pages[0].objects.find(object => object.type === "molecule") as MoleculeObject;
  const sourceMark = source.pages[0].objects.find(object => object.type === "electron-mark") as ElectronMarkObject;
  expect(sourceMark.anchor).toMatchObject({ kind: "atom", objectId: sourceMolecule.id });
  const marked = selectDocumentObjects(source, source.pages[0].id, []);
  const moleculeId = sourceMolecule.id, markId = sourceMark.id;
  const pageId = marked.pages[0].id;
  const benzene = createNativeTemplateMolecule(marked, { x: 500, y: 450 }, "benzene");
  const withBenzene = applyPatches(marked, [{ op: "addObject", pageId, object: benzene }], { now: phase4Timestamp });
  const mark = withBenzene.pages[0].objects.find(object => object.id === markId) as ElectronMarkObject;
  const center = place(withBenzene.pages[0].objects.find(object => object.id === benzene.id) as MoleculeObject);
  const preserved = normalizeCommittedDocument(applyPatch(withBenzene, { op: "updateObject", objectId: markId,
    changes: { atomAssociation: association, x: center.x - mark.width / 2, y: center.y - mark.height / 2 } },
    { now: phase4Timestamp }), { preserveElectronMarks: true });
  let opened = preserved;
  if (options.consistent) {
    const derived = normalizeCommittedDocument(preserved).pages[0].objects;
    opened = applyPatches(preserved, [moleculeId, benzene.id].map(objectId => {
      const { id: _id, type: _type, ...changes } = derived.find(object => object.id === objectId) as MoleculeObject;
      return { op: "updateObject" as const, objectId, changes };
    }), { now: phase4Timestamp });
    const nitrogenId = sourceMolecule.atoms[7].id;
    expect(sourceMark.anchor).toMatchObject({ atomId: nitrogenId });
    const kept = opened.pages[0].objects.find(object => object.id === markId) as ElectronMarkObject;
    expect(kept).toEqual(preserved.pages[0].objects.find(object => object.id === markId));
    expect(kept.anchor).toEqual({ kind: "atom", objectId: moleculeId, atomId: nitrogenId });
    expect(kept.atomAssociation).toBe(association);
    const atomFields = (document: typeof opened) => document.pages[0].objects.flatMap(object =>
      object.type === "molecule" ? [{ id: object.id, atoms: object.atoms }] : []);
    expect(atomFields(committedNormalForm(opened))).toEqual(atomFields(opened));
  }
  const stored = opened.pages[0].objects.find(object => object.id === markId) as ElectronMarkObject;
  expect(stored.anchor).toMatchObject({ kind: "atom", objectId: moleculeId });
  expect(stored.atomAssociation).toBe(association);
  const select = (ids: string[]) => selectDocumentObjects(opened, pageId, ids);
  const owner = committedElectronMarkAssignments(opened.pages[0]).anchorByMarkId.get(markId);
  return { document: opened, select, moleculeId, markId, benzeneId: benzene.id, owner };
}

/** A point 12 below the first benzene atom: inside that atom's association radius, far from A. */
export const nearBenzeneAtom = (benzene: MoleculeObject) => {
  const atom = transformPointForObject(benzene, benzene.atoms[0]);
  return { x: atom.x, y: atom.y + 12 };
};
export const farFromEveryAtom = () => ({ x: 720, y: 60 });
