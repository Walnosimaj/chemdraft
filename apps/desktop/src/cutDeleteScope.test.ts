// The delete half of a Cut deletes exactly what the same delete would have deleted from the drawing the copy read
// (`cutDeleteFromCopiedDrawing`): a dependent attached or detached since, or a group the delete would change that is
// not as it was copied, refuses it.
import { describe, expect, it } from "vitest";
import { applyPatches, type ChemDraftDocument } from "@chemdraft/chem-core";
import { setReactionArrowConditions } from "@chemdraft/document-workflow-core";
import { cutDeleteFromCopiedDrawing } from "./documentWindow/clipboard/cutDeleteScope";
import {
  createNativeArtLineGraphicObject, createPhase4Document, createSelectionClipboardPayload, insertNativeSingleBondMolecule,
  selectDocumentObjects
} from "./documentWorkflow";

const CONDITIONS = { side: "above" as const, spans: [{ text: "80 °C", script: "normal" as const }] };

function arrowDrawing(): { drawing: ChemDraftDocument; arrowId: string } {
  let drawing = createPhase4Document("Cut scope");
  const arrow = createNativeArtLineGraphicObject(drawing, { x: 150, y: 300 }, { x: 390, y: 300 }, "tool.art.reactionArrow")!;
  drawing = applyPatches(drawing, [{ op: "addObject", pageId: drawing.pages[0]!.id, object: arrow }]);
  return { drawing: selectDocumentObjects(drawing, drawing.pages[0]!.id, [arrow.id]), arrowId: arrow.id };
}
const ids = (document: ChemDraftDocument) => document.pages.flatMap(page => page.objects.map(object => object.id));

describe("cutDeleteFromCopiedDrawing", () => {
  it("deletes on an unchanged drawing, and on an equal copy of it", () => {
    const { drawing, arrowId } = arrowDrawing();
    const payload = createSelectionClipboardPayload(drawing)!;
    expect(ids(cutDeleteFromCopiedDrawing(drawing, drawing, payload, [arrowId])!)).not.toContain(arrowId);
    const copy = structuredClone(drawing);
    expect(ids(cutDeleteFromCopiedDrawing(drawing, copy, payload, [arrowId])!)).not.toContain(arrowId);
  });

  it("refuses when a label was attached to the cut arrow since the copy", () => {
    const { drawing, arrowId } = arrowDrawing();
    const payload = createSelectionClipboardPayload(drawing)!;
    const labelled = setReactionArrowConditions(drawing, arrowId, CONDITIONS);
    expect(ids(labelled).length).toBe(2);
    expect(cutDeleteFromCopiedDrawing(drawing, labelled, payload, [arrowId])).toBeUndefined();
  });

  it("refuses when the copied arrow's label was removed since the copy", () => {
    const { drawing: bare, arrowId } = arrowDrawing();
    const labelled = setReactionArrowConditions(bare, arrowId, CONDITIONS);
    const copied = selectDocumentObjects(labelled, labelled.pages[0]!.id, [arrowId]);
    const payload = createSelectionClipboardPayload(copied)!;
    const unlabelled = setReactionArrowConditions(copied, arrowId, { side: "above", spans: [] });
    expect(ids(unlabelled)).toEqual([arrowId]);
    expect(cutDeleteFromCopiedDrawing(copied, unlabelled, payload, [arrowId])).toBeUndefined();
    // The label as copied: deleted with its arrow.
    expect(ids(cutDeleteFromCopiedDrawing(copied, copied, payload, [arrowId])!)).toEqual([]);
  });

  it("refuses when a crossing override on a cut molecule's bond was added since the copy, and keeps it", () => {
    let drawing = insertNativeSingleBondMolecule(createPhase4Document("Cut scope"), { x: 200, y: 200 });
    drawing = insertNativeSingleBondMolecule(drawing, { x: 210, y: 210 });
    const page = drawing.pages[0]!;
    const [cut, kept] = page.objects.map(object => object as Extract<typeof object, { type: "molecule" }>);
    const copied = selectDocumentObjects(drawing, page.id, [cut!.id]);
    const payload = createSelectionClipboardPayload(copied)!;
    const cutBond = { objectId: cut!.id, bondId: cut!.bonds[0]!.id };
    const keptBond = { objectId: kept!.id, bondId: kept!.bonds[0]!.id };
    const live = applyPatches(copied, [{ op: "setCrossingOverride", pageId: page.id, crossing: { bonds: [cutBond, keptBond], front: cutBond } }]);
    expect(live.pages[0]!.crossings).toHaveLength(1);
    expect(cutDeleteFromCopiedDrawing(copied, live, payload, [cut!.id])).toBeUndefined();
    // Without the override, the same Cut goes ahead.
    expect(ids(cutDeleteFromCopiedDrawing(copied, structuredClone(copied), payload, [cut!.id])!)).toEqual([kept!.id]);
  });

  it("deletes from the copy's page when the selection moved to another page of the document during the write", () => {
    const { drawing: bare, arrowId } = arrowDrawing();
    const labelled = setReactionArrowConditions(bare, arrowId, CONDITIONS);
    const twoPages: ChemDraftDocument = { ...labelled, pages: [...labelled.pages, { ...labelled.pages[0]!, id: "page-2", objects: [], crossings: [] }] };
    const copied = selectDocumentObjects(twoPages, twoPages.pages[0]!.id, [arrowId]);
    const payload = createSelectionClipboardPayload(copied)!;
    const live = applyPatches(copied, [{ op: "setSelection", pageId: "page-2", objectIds: [] }]);
    const next = cutDeleteFromCopiedDrawing(copied, live, payload, [arrowId]);
    expect(next).toBeDefined();
    expect(ids(next!)).toEqual([]);
    expect(next!.selection.pageId).toBe("page-2");
  });
});
