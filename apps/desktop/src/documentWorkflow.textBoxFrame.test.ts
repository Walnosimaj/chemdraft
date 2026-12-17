// The text box frame (docs/plans/textbox-behavior.md H1, H3, W1): formatting re-measures the box,
// a fixed-width box keeps its own width at the page edge, and only a box the user placed in this
// session wraps at the page's right margin.
import { describe, expect, it } from "vitest";
import { applyPatch, pageMarginFromLayout, type ChemDraftDocument, type TextObject } from "@chemdraft/chem-core";
import { createNativeTextObject } from "@chemdraft/document-workflow-core";
import { planNativeTextEditorLayout, textVisualBoundsForArrangement } from "@chemdraft/layout-engine";
import {
  createPhase4Document, insertNativeTextObject, isNewNativeTextBox, updateNativeTextObjectScript,
  updateNativeTextObjectScriptRange, updateNativeTextObjectStyle, updateNativeTextObjectStyleRange, updateNativeTextObjectText
} from "./documentWorkflow";

const LONG_LINE = "now is the time for all good men to come to the aid of their party and do other things in this day and age";

const textObject = (document: ChemDraftDocument, id: string) =>
  document.pages[0]!.objects.find(candidate => candidate.id === id) as TextObject;

/** A box as a file stores it: the document is a copy (as opened), so the box is not new. */
function storedBox(text: string, frame: Partial<Pick<TextObject, "x" | "y" | "width" | "height" | "rotation">>,
  mode: "auto" | "fixed-width" = "fixed-width") {
  const document = structuredClone(insertNativeTextObject(createPhase4Document("Frame"), { x: 100, y: 100 }, text));
  const object = document.pages[0]!.objects.find(candidate => candidate.type === "text") as TextObject;
  Object.assign(object, frame);
  object.style = { ...object.style, textBoxSizingMode: mode };
  return { document, id: object.id, find: (current: ChemDraftDocument) => textObject(current, object.id) };
}

const frameOf = (object: TextObject) => ({ x: object.x, y: object.y, width: object.width, height: object.height });

describe("text box frame after formatting (H1)", () => {
  it("raises a fixed-width box's height when a range format adds a wrapped line, and restores it when undone by format", () => {
    const text = "alpha beta gamma delta";
    const { document, id, find } = storedBox(text, { width: 320 });
    // Re-measure the stored box first, so its height is the estimate for its one line.
    const start = updateNativeTextObjectText(document, id, text);
    const before = find(start);
    expect(planNativeTextEditorLayout(before).lines).toHaveLength(1);

    const largerDocument = updateNativeTextObjectStyleRange(start, id, { start: 6, end: 16 }, { fontSizePx: 48 });
    const larger = find(largerDocument);
    expect(planNativeTextEditorLayout(larger).lines.length).toBeGreaterThan(1);
    expect(larger.height).toBeGreaterThan(before.height);
    expect([larger.x, larger.y, larger.width]).toEqual([before.x, before.y, before.width]);
    expect(larger.text).toBe(text);

    // Formatting the range back to the box's own size takes the wrapped line away again.
    const restored = find(updateNativeTextObjectStyleRange(largerDocument, id, { start: 6, end: 16 },
      { fontSizePx: before.style.fontSizePx as number }));
    expect(frameOf(restored)).toEqual(frameOf(before));
  });

  it("re-measures after a range script change and restores the frame when the script is toggled back", () => {
    const text = "H2O and CO2 and more words here";
    const { document, id, find } = storedBox(text, { width: 120 });
    const start = updateNativeTextObjectText(document, id, text);
    const before = find(start);
    const subscript = updateNativeTextObjectScriptRange(start, id, { start: 1, end: 2 }, "subscript");
    // The smaller subscript glyph changes where the narrow box wraps, so its height changes (H1).
    expect(find(subscript).height).not.toBe(before.height);
    expect(find(subscript).width).toBe(before.width);
    const toggledBack = find(updateNativeTextObjectScriptRange(subscript, id, { start: 1, end: 2 }, "normal"));
    expect(frameOf(toggledBack)).toEqual(frameOf(before));
    expect(toggledBack.text).toBe(text);
  });

  it("re-measures an auto box after a whole-box script change, keeping its baseline anchor", () => {
    const { document, id, find } = storedBox("subscript me", { width: 36, height: 24 }, "auto");
    const before = find(document);
    const scripted = find(updateNativeTextObjectScript(document, id, "subscript"));
    // The stored 36 x 24 frame was not this text's size; the script change measures it.
    expect(frameOf(scripted)).not.toEqual(frameOf(before));
    expect(scripted.width).toBeGreaterThan(36);
    expect(scripted.x).toBe(before.x);
    expect(scripted.text).toBe("subscript me");
  });

  it("leaves an imported box's stored size alone for a color-only range change", () => {
    // An imported caption keeps a stored size that differs from ChemDraft's own estimate.
    const { document, id, find } = storedBox("Imported caption", { width: 77.5, height: 99.25 }, "auto");
    const colored = find(updateNativeTextObjectStyleRange(document, id, { start: 0, end: 8 }, { color: "#ff0000" }));
    expect(frameOf(colored)).toEqual(frameOf(find(document)));
    expect(colored.spans[0]).toMatchObject({ text: "Imported", style: { color: "#ff0000" } });
    const fixed = storedBox("Imported caption", { width: 77.5, height: 99.25 });
    const fixedColored = fixed.find(updateNativeTextObjectStyleRange(fixed.document, fixed.id, { start: 0, end: 8 }, { color: "#00ff00" }));
    expect(frameOf(fixedColored)).toEqual(frameOf(fixed.find(fixed.document)));
  });
});

describe("format toggled back on an auto box that moves (H1)", () => {
  // Center-aligned, right-aligned and rotated auto boxes move when they resize, to keep their
  // baseline anchor. Turning a format on and off again must give back the exact frame, or the
  // file turns dirty and an "Edit Text" undo entry appears.
  const cases = [
    { name: "center-aligned", style: { textAlign: "center" as const }, rotation: 0 },
    { name: "right-aligned", style: { textAlign: "right" as const }, rotation: 0 },
    { name: "rotated", style: {}, rotation: 37 },
    { name: "rotated and centered", style: { textAlign: "center" as const }, rotation: 90 }
  ];
  const positions = [{ x: 100, y: 100 }, { x: 57.91, y: 203.37 }, { x: 121.13, y: 249.71 }, { x: 251.07, y: 127.29 },
    { x: 333.33, y: 411.11 }, { x: 1000 / 3, y: 2000 / 7 }, // the last as a pointer leaves it, at full precision
    // More typed positions (hundredths) and pointer positions (full precision), spread over the
    // page but clear of its edges, where the page would cap the width.
    ...Array.from({ length: 24 }, (_, i) => i % 2
      ? { x: 100 + ((i * 7919) % 50000) / 100, y: 100 + ((i * 104729) % 80000) / 100 }
      : { x: 100 + ((i * 37.3) / 1.7) % 500, y: 100 + ((i * 51.9) / 1.3) % 800 })];
  for (const { name, style, rotation } of cases) {
    it(`restores a ${name} box's frame exactly after subscript on then off`, () => {
      for (const point of positions) {
        const text = "H2O and CO2";
        let document = structuredClone(insertNativeTextObject(createPhase4Document("Frame"), point, text, style));
        const id = document.selection.objectIds[0]!;
        Object.assign(textObject(document, id), { x: point.x, y: point.y, rotation });
        // Measure the box for its text first, as an edit would.
        document = updateNativeTextObjectText(document, id, text);
        const before = frameOf(textObject(document, id));

        const ranged = updateNativeTextObjectScriptRange(document, id, { start: 4, end: 7 }, "subscript");
        // A subscript reaching below the line makes the box taller (H1).
        expect(textObject(ranged, id).height).toBeGreaterThan(before.height);
        const rangeBack = updateNativeTextObjectScriptRange(ranged, id, { start: 4, end: 7 }, "normal");
        expect(frameOf(textObject(rangeBack, id)), `range at ${JSON.stringify(point)}`).toEqual(before);

        const whole = updateNativeTextObjectScript(document, id, "subscript");
        expect(frameOf(textObject(whole, id))).not.toEqual(before);
        const wholeBack = updateNativeTextObjectScript(whole, id, "normal");
        expect(frameOf(textObject(wholeBack, id)), `whole box at ${JSON.stringify(point)}`).toEqual(before);

        // A larger run widens the box, which moves along the line to keep its anchor.
        const larger = updateNativeTextObjectStyleRange(document, id, { start: 4, end: 7 }, { fontSizePx: 30 });
        expect(textObject(larger, id).width).toBeGreaterThan(before.width);
        expect([textObject(larger, id).x, textObject(larger, id).y]).not.toEqual([before.x, before.y]);
        const sizeBack = updateNativeTextObjectStyleRange(larger, id, { start: 4, end: 7 },
          { fontSizePx: textObject(document, id).style.fontSizePx as number });
        expect(frameOf(textObject(sizeBack, id)), `font size at ${JSON.stringify(point)}`).toEqual(before);
      }
    });
  }

  it("keeps the stored frame exactly when a format leaves the measured size unchanged", () => {
    const text = "Caption";
    let document = structuredClone(insertNativeTextObject(createPhase4Document("Frame"), { x: 57.91, y: 203.37 }, text,
      { textAlign: "center" }));
    const id = document.selection.objectIds[0]!;
    Object.assign(textObject(document, id), { rotation: 37 });
    document = updateNativeTextObjectText(document, id, text);
    const before = frameOf(textObject(document, id));
    const colored = updateNativeTextObjectStyleRange(document, id, { start: 0, end: 3 }, { color: "#ff0000" });
    expect(frameOf(textObject(colored, id))).toEqual(before);
    expect(frameOf(textObject(updateNativeTextObjectText(colored, id, text), id))).toEqual(before);
  });
});

describe("fixed-width box at the page edge", () => {
  it("keeps a rotated fixed-width box's width when it is edited flush to the right edge", () => {
    const page = createPhase4Document("Frame").pages[0]!;
    // Turned 90 degrees, the box is drawn inside the page while its unrotated x + width is past it.
    const { document, id, find } = storedBox("rotated", { x: page.width - 150, y: 200, width: 200, rotation: 90 });
    const edited = find(updateNativeTextObjectText(document, id, "rotated text"));
    expect(edited.width).toBe(200);
    expect([edited.x, edited.y]).toEqual([page.width - 150, 200]);
    const restyled = find(updateNativeTextObjectStyle(document, id, { fontWeight: 700 }));
    expect(restyled.width).toBe(200);
  });
});

describe("new text boxes wrap at the right margin (H3)", () => {
  it("makes a new box typed past the margin fixed-width at the margin, wrapping there", () => {
    const placed = insertNativeTextObject(createPhase4Document("Frame"), { x: 100, y: 100 }, "Text");
    const id = placed.selection.objectIds[0]!;
    expect(isNewNativeTextBox(textObject(placed, id))).toBe(true);
    const page = placed.pages[0]!;
    const marginWidth = page.width - pageMarginFromLayout(page.layout).right - 100;

    // Short text stays an auto box.
    const short = textObject(updateNativeTextObjectText(placed, id, "short"), id);
    expect(short.style.textBoxSizingMode).toBe("auto");

    const typed = updateNativeTextObjectText(placed, id, LONG_LINE);
    const wrapped = textObject(typed, id);
    expect(wrapped.text).toBe(LONG_LINE);
    expect(wrapped.spans.map(span => span.text).join("")).toBe(LONG_LINE);
    expect(wrapped.style.textBoxSizingMode).toBe("fixed-width");
    expect(wrapped.x).toBe(100);
    expect(wrapped.y).toBe(100);
    expect(wrapped.width).toBeCloseTo(marginWidth, 2);
    expect(wrapped.width).toBeLessThanOrEqual(marginWidth);
    expect(planNativeTextEditorLayout(wrapped).lines.length).toBeGreaterThan(1);
    expect(wrapped.height).toBeGreaterThan(short.height);

    // Still new after the edit, and further typing keeps the margin width.
    expect(isNewNativeTextBox(wrapped)).toBe(true);
    const more = textObject(updateNativeTextObjectText(typed, id, `${LONG_LINE} and more`), id);
    expect(more.width).toBe(wrapped.width);
    expect(more.style.textBoxSizingMode).toBe("fixed-width");
  });

  it("does not wrap an opened auto box typed past the margin", () => {
    const placed = insertNativeTextObject(createPhase4Document("Frame"), { x: 100, y: 100 }, "Text");
    // Saved and opened again: a copy of the document, whose box is not new.
    const opened = structuredClone(placed);
    const id = opened.selection.objectIds[0]!;
    expect(isNewNativeTextBox(textObject(opened, id))).toBe(false);
    const typed = textObject(updateNativeTextObjectText(opened, id, LONG_LINE), id);
    expect(typed.style.textBoxSizingMode).toBe("auto");
    expect(planNativeTextEditorLayout(typed).lines).toHaveLength(1);
  });

  it("does not wrap an imported or pasted auto box typed past the margin", () => {
    const base = createPhase4Document("Frame");
    const caption = { ...createNativeTextObject(base, { x: 100, y: 100 }, "Caption"), id: "imported_caption" };
    const document = applyPatch(base, { op: "addObject", pageId: base.pages[0]!.id, object: caption });
    expect(isNewNativeTextBox(textObject(document, caption.id))).toBe(false);
    const typed = textObject(updateNativeTextObjectText(document, caption.id, LONG_LINE), caption.id);
    expect(typed.style.textBoxSizingMode).toBe("auto");
    expect(planNativeTextEditorLayout(typed).lines).toHaveLength(1);
  });

  it("Undo of the edit that made a new box wrap returns it to auto sizing with its old width", () => {
    // The app's Undo puts back the document from before the edit; the box in it is still new.
    const inserted = insertNativeTextObject(createPhase4Document("Frame"), { x: 100, y: 100 }, "Text");
    const id = inserted.selection.objectIds[0]!;
    const placed = updateNativeTextObjectText(inserted, id, "short");
    const before = textObject(placed, id);
    expect(before.style.textBoxSizingMode).toBe("auto");
    const typed = updateNativeTextObjectText(placed, id, LONG_LINE);
    expect(textObject(typed, id).style.textBoxSizingMode).toBe("fixed-width");

    const undone = textObject(placed, id);
    expect(undone.style.textBoxSizingMode).toBe("auto");
    expect(frameOf(undone)).toEqual(frameOf(before));
    expect(isNewNativeTextBox(undone)).toBe(true);
    // Typed past the margin again, it wraps again.
    expect(textObject(updateNativeTextObjectText(placed, id, LONG_LINE), id).style.textBoxSizingMode).toBe("fixed-width");
  });

  it("wraps a new right-aligned box at the page's left edge, keeping its right edge", () => {
    const placed = insertNativeTextObject(createPhase4Document("Frame"), { x: 300, y: 100 }, "Text", { textAlign: "right" });
    const id = placed.selection.objectIds[0]!;
    const start = textObject(placed, id);
    const rightEdge = start.x + start.width;
    const page = placed.pages[0]!;
    expect(pageMarginFromLayout(page.layout).left).toBeGreaterThan(0);

    const wrapped = textObject(updateNativeTextObjectText(placed, id, LONG_LINE), id);
    expect(wrapped.style.textBoxSizingMode).toBe("fixed-width");
    expect(planNativeTextEditorLayout(wrapped).lines.length).toBeGreaterThan(1);
    // The right edge stays where the box was placed; the left edge reaches the page edge, not the
    // left margin (H3).
    expect(wrapped.x + wrapped.width).toBeCloseTo(rightEdge, 6);
    expect(wrapped.x).toBeGreaterThanOrEqual(0);
    expect(wrapped.x).toBeLessThan(0.01 + 1e-9);
  });

  it("wraps a new box turned 90 degrees at the page's bottom edge", () => {
    // Placed low enough that the line, run down the page, passes the bottom edge.
    let document = insertNativeTextObject(createPhase4Document("Frame"), { x: 300, y: 400 }, "Text");
    const id = document.selection.objectIds[0]!;
    document = applyPatch(document, { op: "updateObject", objectId: id, changes: { rotation: 90 } });
    expect(isNewNativeTextBox(textObject(document, id))).toBe(true);
    const page = document.pages[0]!;

    const wrapped = textObject(updateNativeTextObjectText(document, id, LONG_LINE), id);
    expect(wrapped.style.textBoxSizingMode).toBe("fixed-width");
    expect(planNativeTextEditorLayout(wrapped).lines.length).toBeGreaterThan(1);
    // Turned 90 degrees, the line runs down the page: it wraps at the page's bottom edge (the
    // right margin does not apply), keeping its top where it was placed.
    const bounds = textVisualBoundsForArrangement(wrapped);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(page.height + 1e-6);
    expect(bounds.y + bounds.height).toBeCloseTo(page.height, 1);
  });

  it("does not wrap a new box within 36 px of the page edge, and uses the page edge inside the margin", () => {
    const base = createPhase4Document("Frame");
    const page = base.pages[0]!;
    const marginX = page.width - pageMarginFromLayout(page.layout).right;
    // Inside the right margin: the box wraps at the page edge instead.
    const inside = insertNativeTextObject(base, { x: marginX + 4, y: 100 }, "Text");
    const insideId = inside.selection.objectIds[0]!;
    expect(page.width - textObject(inside, insideId).x).toBeGreaterThanOrEqual(36);
    const wrapped = textObject(updateNativeTextObjectText(inside, insideId, LONG_LINE), insideId);
    expect(wrapped.style.textBoxSizingMode).toBe("fixed-width");
    expect(wrapped.x + wrapped.width).toBeLessThanOrEqual(page.width + 1e-6);
    expect(wrapped.x + wrapped.width).toBeCloseTo(page.width, 1);
    // Moved to within 36 px of the page edge (a move keeps the box new): it never wraps.
    const placedEdge = insertNativeTextObject(base, { x: 100, y: 100 }, "Text");
    const edgeId = placedEdge.selection.objectIds[0]!;
    const edge = applyPatch(placedEdge, { op: "updateObject", objectId: edgeId, changes: { x: page.width - 30 } });
    expect(isNewNativeTextBox(textObject(edge, edgeId))).toBe(true);
    const typed = textObject(updateNativeTextObjectText(edge, edgeId, LONG_LINE), edgeId);
    expect(typed.style.textBoxSizingMode).toBe("auto");
    expect(planNativeTextEditorLayout(typed).lines).toHaveLength(1);
  });
});
