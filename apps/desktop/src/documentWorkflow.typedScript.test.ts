// A script toggled at a collapsed caret applies to the characters typed there. The insertion's
// offset is known, so the existing runs on both sides must survive even when the typed letter
// repeats its neighbours and a text diff alone would place it somewhere else.
import { describe, expect, it } from "vitest";
import type { TextObject } from "@chemdraft/chem-core";
import {
  canAutoConvertNativeTextObjectToAtom, createPhase4Document, insertNativeTextObject, textScriptForTypingAt,
  updateNativeTextObjectText
} from "./documentWorkflow";

function withRuns(spans: TextObject["spans"]) {
  const document = structuredClone(insertNativeTextObject(createPhase4Document("Typed script"), { x: 100, y: 100 }, "x"));
  const object = document.pages[0]!.objects.find(candidate => candidate.type === "text") as TextObject;
  Object.assign(object, { text: spans.map(span => span.text).join(""), spans });
  const find = (current: typeof document) =>
    current.pages[0]!.objects.find(candidate => candidate.id === object.id) as TextObject;
  return { document, id: object.id, find };
}

describe("typing after a caret-toggled script", () => {
  it("keeps a subscript H when a superscript H is typed before it (HH, first H subscript)", () => {
    const { document, id, find } = withRuns([
      { text: "H", script: "subscript", style: {} },
      { text: "H", script: "normal", style: {} }
    ]);
    const edited = find(updateNativeTextObjectText(document, id, "HHH", undefined,
      { range: { start: 0, end: 1 }, script: "superscript" }));
    expect(edited.text).toBe("HHH");
    expect(edited.spans).toEqual([
      { text: "H", script: "superscript", style: {} },
      { text: "H", script: "subscript", style: {} },
      { text: "H", script: "normal", style: {} }
    ]);
  });

  // Changed with the left-letter rule (Word): the superscript H typed at offset 1 used to copy the
  // style of the bold subscript H to its right (fontWeight 700); it now copies the plain H to its
  // left, so it is not bold. The subscript H after it keeps its bold.
  it("keeps the runs after a caret placed before a run boundary in the middle of the text", () => {
    const { document, id, find } = withRuns([
      { text: "H", script: "normal", style: {} },
      { text: "H", script: "subscript", style: { fontWeight: 700 } },
      { text: "H", script: "normal", style: {} }
    ]);
    const edited = find(updateNativeTextObjectText(document, id, "HHHH", undefined,
      { range: { start: 1, end: 2 }, script: "superscript" }));
    expect(edited.text).toBe("HHHH");
    expect(edited.spans).toEqual([
      { text: "H", script: "normal", style: {} },
      { text: "H", script: "superscript", style: {} },
      { text: "H", script: "subscript", style: { fontWeight: 700 } },
      { text: "H", script: "normal", style: {} }
    ]);
  });

  it("splices several typed characters at the toggled caret", () => {
    const { document, id, find } = withRuns([
      { text: "O", script: "normal", style: {} },
      { text: "2", script: "subscript", style: {} }
    ]);
    const edited = find(updateNativeTextObjectText(document, id, "O22", undefined,
      { range: { start: 1, end: 2 }, script: "superscript" }));
    expect(edited.spans).toEqual([
      { text: "O", script: "normal", style: {} },
      { text: "2", script: "superscript", style: {} },
      { text: "2", script: "subscript", style: {} }
    ]);
  });

  it("falls back to reconciling the runs when the edit is not an insertion at the toggled caret", () => {
    const { document, id, find } = withRuns([
      { text: "H", script: "subscript", style: {} },
      { text: "O", script: "normal", style: {} }
    ]);
    // The range says one character went in at 0, but the text lost one instead.
    const edited = find(updateNativeTextObjectText(document, id, "H", undefined,
      { range: { start: 0, end: 1 }, script: "superscript" }));
    expect(edited.text).toBe("H");
    expect(edited.spans).toEqual([{ text: "H", script: "superscript", style: {} }]);
  });
});

// Word's rule: typing takes the style of the letter to the LEFT of the caret; at offset 0 or right
// after a line break, the letter to the right. It holds for every run property, not only script.
describe("the style typed text takes follows the letter to the left of the caret", () => {
  const sub = (text: string, style = {}) => ({ text, script: "subscript" as const, style });
  const plain = (text: string, style = {}) => ({ text, script: "normal" as const, style });

  it("reports the left letter's script for the buttons (H, subscript 2)", () => {
    const { find, document, id } = withRuns([plain("H"), sub("2")]);
    const object = find(document);
    expect(id).toBe(object.id);
    expect(textScriptForTypingAt(object, 2)).toBe("subscript");
    expect(textScriptForTypingAt(object, 1)).toBe("normal");
    expect(textScriptForTypingAt(object, 0)).toBe("normal");
  });

  it("types the left letter's script, not the right one's (H2, caret before the 2, type O)", () => {
    const { document, id, find } = withRuns([plain("H"), sub("2")]);
    const edited = find(updateNativeTextObjectText(document, id, "HO2"));
    expect(edited.spans).toEqual([plain("HO"), sub("2")]);
  });

  it("types after a subscript in subscript (H2, caret after the 2, type 3)", () => {
    const { document, id, find } = withRuns([plain("H"), sub("2")]);
    const edited = find(updateNativeTextObjectText(document, id, "H23"));
    expect(edited.spans).toEqual([plain("H"), sub("23")]);
  });

  it("takes every run property from the left letter (font, size, color, bold)", () => {
    const left = { fontFamily: "Courier", fontSize: 20, color: "#ff0000", fontWeight: 700 };
    const right = { fontFamily: "Arial", fontSize: 10, color: "#0000ff" };
    const { document, id, find } = withRuns([plain("A", left), plain("B", right)]);
    const edited = find(updateNativeTextObjectText(document, id, "AxB"));
    expect(edited.spans).toEqual([plain("Ax", left), plain("B", right)]);
  });

  it("at offset 0 takes the first letter's style", () => {
    const { document, id, find } = withRuns([sub("2", { fontWeight: 700 }), plain("H")]);
    expect(textScriptForTypingAt(find(document), 0)).toBe("subscript");
    const edited = find(updateNativeTextObjectText(document, id, "x2H"));
    expect(edited.spans).toEqual([sub("x2", { fontWeight: 700 }), plain("H")]);
  });

  it("right after a line break takes the letter to the right, not the line before", () => {
    const { document, id, find } = withRuns([plain("H\n"), sub("2")]);
    const object = find(document);
    expect(textScriptForTypingAt(object, 2)).toBe("subscript");
    expect(textScriptForTypingAt(object, 1)).toBe("normal");
    const edited = find(updateNativeTextObjectText(document, id, "H\nx2"));
    expect(edited.spans).toEqual([plain("H\n"), sub("x2")]);
  });

  it("at the end after a trailing line break falls back to the letter before", () => {
    const { document, find } = withRuns([sub("2\n")]);
    expect(textScriptForTypingAt(find(document), 2)).toBe("subscript");
  });

  it("a replacement keeps the style of the first replaced character", () => {
    // "2" (subscript) replaced by "x": the first replaced character is the subscript 2.
    const { document, id, find } = withRuns([plain("H"), sub("2"), plain("O")]);
    const edited = find(updateNativeTextObjectText(document, id, "HxO"));
    expect(edited.spans).toEqual([plain("H"), sub("x"), plain("O")]);
    // And the replaced run's own style wins over the letter to its left.
    const bold = withRuns([plain("A", { fontWeight: 700 }), plain("BC")]);
    const replaced = bold.find(updateNativeTextObjectText(bold.document, bold.id, "AxC"));
    expect(replaced.spans).toEqual([plain("A", { fontWeight: 700 }), plain("xC")]);
  });

  // A text diff alone cannot tell where a character equal to its right neighbor went: H2 (subscript
  // 2), caret before the 2, type "2" looks like a 2 typed after the existing 2. The editor's caret
  // (passed as the insertion range, as MainWindow and the table cell editor do for every pure
  // insertion) places it at offset 1, so it takes the plain H to its left: H2, then a subscript 2.
  it("a typed letter equal to the one on its right lands at the editor caret (Word's rule)", () => {
    const { document, id, find } = withRuns([plain("H"), sub("2")]);
    const edited = find(updateNativeTextObjectText(document, id, "H22", undefined, undefined, undefined,
      { start: 1, end: 2 }));
    expect(edited.text).toBe("H22");
    expect(edited.spans).toEqual([plain("H2"), sub("2")]);
    // Bold the same way: H, bold A, caret between, type A.
    const bold = withRuns([plain("H"), plain("A", { fontWeight: 700 })]);
    const typed = bold.find(updateNativeTextObjectText(bold.document, bold.id, "HAA", undefined, undefined, undefined,
      { start: 1, end: 2 }));
    expect(typed.spans).toEqual([plain("HA"), plain("A", { fontWeight: 700 })]);
  });

  it("ignores an insertion range that does not describe the edit and falls back to the diff", () => {
    const { document, id, find } = withRuns([plain("H"), sub("2")]);
    // The text lost a character, so the range cannot be an insertion.
    const edited = find(updateNativeTextObjectText(document, id, "H", undefined, undefined, undefined,
      { start: 1, end: 2 }));
    expect(edited.spans).toEqual([plain("H")]);
  });

  it("does not change what converts to an atom label (the conversion reads the text)", () => {
    const { document, id } = withRuns([plain("N")]);
    const typed = updateNativeTextObjectText(document, id, "Na");
    expect(canAutoConvertNativeTextObjectToAtom(typed, id)).toBe(true);
    const notAnElement = updateNativeTextObjectText(document, id, "Nq");
    expect(canAutoConvertNativeTextObjectToAtom(notAnElement, id)).toBe(false);
  });
});
