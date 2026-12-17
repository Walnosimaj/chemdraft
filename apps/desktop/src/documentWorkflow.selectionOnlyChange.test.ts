import { describe, expect, it } from "vitest";
import { applyPatch, type ChemDraftDocument } from "@chemdraft/chem-core";
import { phase4Timestamp } from "@chemdraft/document-workflow-core";
import {
  createPhase4Document,
  documentContentMatchesExceptSelection,
  insertNativeArtGraphicObject,
  insertNativeSingleBondMolecule,
  selectDocumentObject,
  selectDocumentObjects,
  setDocumentCustomPageSize,
  toggleDocumentObjectSelection
} from "./documentWorkflow";
import { dropMark, dropMolecule, electronMarkDropFixture } from "./testSupport/electronMarkDropFixture";

function drawing() {
  let document = createPhase4Document("Selection-only changes");
  document = insertNativeSingleBondMolecule(document, { x: 200, y: 200 });
  const moleculeId = document.selection.objectIds[0]!;
  document = insertNativeArtGraphicObject(document, { x: 400, y: 200 }, "tool.art.line");
  const graphicId = document.selection.objectIds[0]!;
  const pageId = document.pages[0]!.id;
  return { document: selectDocumentObjects(document, pageId, []), moleculeId, graphicId, pageId };
}

describe("documentContentMatchesExceptSelection", () => {
  it.each(["select", "deselect", "shift-select", "clear"] as const)("accepts %s without comparing the timestamp", operation => {
    const { document, moleculeId, graphicId, pageId } = drawing();
    const selected = selectDocumentObject(document, moleculeId);
    const shiftSelected = toggleDocumentObjectSelection(selected, pageId, graphicId);
    const before = operation === "select" ? document : operation === "clear" ? shiftSelected : selected;
    const next = operation === "select" ? selected
      : operation === "shift-select" ? shiftSelected
        : selectDocumentObjects(before, pageId, []);
    expect(documentContentMatchesExceptSelection(before, next)).toBe(true);
  });

  it("accepts a deep-equal copy whose selection differs", () => {
    const { document, moleculeId } = drawing();
    const next: ChemDraftDocument = { ...structuredClone(document), selection: { ...document.selection, objectIds: [moleculeId] } };
    expect(documentContentMatchesExceptSelection(document, next)).toBe(true);
  });

  it("rejects an object change", () => {
    const { document, moleculeId } = drawing();
    const next = applyPatch(document, { op: "updateObject", objectId: moleculeId, changes: { x: 201 } }, { now: phase4Timestamp });
    expect(documentContentMatchesExceptSelection(document, next)).toBe(false);
  });

  it.each(["mark", "atom"] as const)("rejects a selection change combined with a %s change", changed => {
    const fixture = electronMarkDropFixture();
    const pageId = fixture.document.pages[0]!.id;
    const before = selectDocumentObjects(fixture.document, pageId, []);
    const molecule = dropMolecule(before);
    const contentChanged = applyPatch(before, {
      op: "updateObject",
      objectId: changed === "mark" ? dropMark(before).id : molecule.id,
      changes: changed === "mark" ? { x: dropMark(before).x + 1 } : {
        atoms: molecule.atoms.map((atom, index) => index === 0 ? { ...atom, x: atom.x + 1 } : atom)
      }
    }, { now: phase4Timestamp });
    const next = selectDocumentObject(contentChanged, molecule.id);
    expect(documentContentMatchesExceptSelection(before, next)).toBe(false);
  });

  it("rejects an object-order change", () => {
    const { document } = drawing();
    const next = { ...document, pages: [{ ...document.pages[0]!, objects: [...document.pages[0]!.objects].reverse() }] };
    expect(documentContentMatchesExceptSelection(document, next)).toBe(false);
  });

  it("rejects a page-layout change", () => {
    const { document } = drawing();
    const next = setDocumentCustomPageSize(document, { width: 500, height: 500, unit: "css-px" });
    expect(documentContentMatchesExceptSelection(document, next)).toBe(false);
  });

  it("rejects an annotation change", () => {
    const { document, pageId } = drawing();
    const next = applyPatch(document, {
      op: "addAnnotation", pageId,
      annotation: { id: "note", type: "annotation", x: 0, y: 0, width: 10, height: 10, rotation: 0, style: {}, targetObjectIds: [], message: "note" }
    }, { now: phase4Timestamp });
    expect(documentContentMatchesExceptSelection(document, next)).toBe(false);
  });

  it.each(["added", "removed"] as const)("rejects a page %s", operation => {
    const { document } = drawing();
    const pages = operation === "added"
      ? [...document.pages, { ...document.pages[0]!, id: "second-page", objects: [] }]
      : document.pages.slice(1);
    expect(documentContentMatchesExceptSelection(document, { ...document, pages })).toBe(false);
  });

  it("rejects other document metadata changes", () => {
    const { document } = drawing();
    expect(documentContentMatchesExceptSelection(document, { ...document, title: "Changed" })).toBe(false);
  });
});
