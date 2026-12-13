// The delete half of a Cut deletes exactly what the same delete would have deleted from the drawing the copy read
// (`cutDeleteFromCopiedDrawing`): a dependent attached or detached since, or a group the delete would change that is
// not as it was copied, refuses it.
import { describe, expect, it } from "vitest";
import { applyPatches, type ChemDraftDocument } from "@chemdraft/chem-core";
import { setReactionArrowConditions } from "@chemdraft/document-workflow-core";
import { cutDeleteFromCopiedDrawing } from "./documentWindow/clipboard/cutDeleteScope";
import { createNativeArtLineGraphicObject, createPhase4Document, createSelectionClipboardPayload, selectDocumentObjects } from "./documentWorkflow";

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
});
