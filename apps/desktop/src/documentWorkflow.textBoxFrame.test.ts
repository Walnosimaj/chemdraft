// The text box frame (docs/plans/textbox-behavior.md H1, H3, W1): formatting re-measures the box,
// a fixed-width box keeps its own width at the page edge, and only a box the user placed in this
// session wraps at the page's right margin.
import { describe, expect, it } from "vitest";
import { applyPatch, pageMarginFromLayout, type ChemDraftDocument, type TextObject } from "@chemdraft/chem-core";
import { createNativeTextObject } from "@chemdraft/document-workflow-core";
import { planNativeTextEditorLayout } from "@chemdraft/layout-engine";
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
});
