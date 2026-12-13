// @vitest-environment jsdom
// A letter typed before an equal letter, through the real text editor: these tests drive the editor
// with real events and record the runs the app actually produces.
//
// The editor reports the caret with every change (DocumentObjectView handleTextChange and the paste
// handler both pass `caret`). MainWindow.updateTextObjectContent places every pure insertion at that
// caret, so the new letter takes the letter to its left (Word's rule). Before ChemDraft 1.2.5 it used
// the caret only after a script toggle, and a prefix/suffix diff placed a letter equal to its right
// neighbor after that neighbor (H, x2, 2, Left, 2 gave H then both 2s subscript).
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TEXTBOX_TYPING_TEST_TIMEOUT, textboxHarness } from "./textbox123.testHelpers";

describe.each(["macos", "windows"] as const)("a letter typed before an equal letter (%s)", platform => {
  const h = textboxHarness(platform);
  beforeEach(h.setup);
  afterEach(h.teardown);

  const command = async (id: string) => {
    await act(async () => { await window.__CHEMDRAFT_AGENT__!.command(id); });
  };
  /** A collapsed caret move as an arrow key makes it: the selection, then the keyup the app reads. */
  const caretTo = async (offset: number, key = "ArrowLeft") => {
    await act(async () => {
      const editor = h.editor();
      editor.setSelectionRange(offset, offset);
      editor.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true }));
    });
  };
  const select = async (start: number, end: number) => {
    await act(async () => {
      const editor = h.editor();
      editor.setSelectionRange(start, end);
      editor.dispatchEvent(new KeyboardEvent("keyup", { key: "Shift", bubbles: true }));
    });
  };
  const runs = () => (h.object().spans ?? []).map(span => [span.text, span.script]);
  const boldRuns = () => (h.object().spans ?? []).map(span => [span.text, span.style?.fontWeight === 700 ? "bold" : "plain"]);
  /** New empty box, type H, subscript on, type the given digit: H then a subscript digit. */
  const hWithSubscript = async (digit: string) => {
    await h.mount("", { width: 200, mode: "auto" });
    await h.type("H");
    await command("text.script.subscript");
    await h.type(digit);
    expect(h.object().text).toBe(`H${digit}`);
    expect(runs()).toEqual([["H", "normal"], [digit, "subscript"]]);
  };

  it("H, x2, 2, Left, 2 gives H2 then a subscript 2 (Word's rule)", async () => {
    await hWithSubscript("2");
    await caretTo(1);
    await h.type("2");
    expect(h.object().text).toBe("H22");
    // The new 2 lands at the caret and takes the plain H to its left.
    expect(runs()).toEqual([["H2", "normal"], ["2", "subscript"]]);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  it("does not happen when the typed letter differs: H, x2, 3, Left, 2 gives H2 then a subscript 3", async () => {
    // The Windows hands-on case: nothing to confuse the diff, so the left-letter rule holds.
    await hWithSubscript("3");
    await caretTo(1);
    await h.type("2");
    expect(h.object().text).toBe("H23");
    expect(runs()).toEqual([["H2", "normal"], ["3", "subscript"]]);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  it("follows Word's rule through a plain-text paste into the editor", async () => {
    await hWithSubscript("2");
    await caretTo(1);
    await h.paste({ "text/plain": "2" }, platform === "macos" ? { metaKey: true } : { ctrlKey: true });
    expect(h.object().text).toBe("H22");
    expect(runs()).toEqual([["H2", "normal"], ["2", "subscript"]]);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  it("follows Word's rule through IME composition", async () => {
    await hWithSubscript("2");
    await caretTo(1);
    await h.compose(["2"]);
    expect(h.object().text).toBe("H22");
    expect(runs()).toEqual([["H2", "normal"], ["2", "subscript"]]);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  it("a bold A, caret before it, type A: both bold, which is also what Word's rule gives at offset 0", async () => {
    await h.mount("", { width: 200, mode: "auto" });
    await h.type("A");
    await select(0, 1);
    await command("text.bold");
    expect(boldRuns()).toEqual([["A", "bold"]]);
    await caretTo(0, "Home");
    await h.type("A");
    expect(h.object().text).toBe("AA");
    expect(boldRuns()).toEqual([["AA", "bold"]]);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  it("bold too: H, bold A, caret between, type A gives HA plain then a bold A (Word's rule)", async () => {
    await h.mount("", { width: 200, mode: "auto" });
    await h.type("HA");
    await select(1, 2);
    await command("text.bold");
    expect(boldRuns()).toEqual([["H", "plain"], ["A", "bold"]]);
    await caretTo(1);
    await h.type("A");
    expect(h.object().text).toBe("HAA");
    // The new A takes the plain H to its left.
    expect(boldRuns()).toEqual([["HA", "plain"], ["A", "bold"]]);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  // A paste that REPLACES a selection is not an insertion at the caret, even when the text before and
  // after looks like one: "bbb" over the first two b's of "abbbx" reads as one "b" typed at offset 3.
  it("a paste over a selection that looks like a one-letter insertion keeps the replaced styles", async () => {
    await h.mount("abbbx", { width: 200, mode: "auto" });
    await select(1, 2);
    await command("text.bold");
    await select(3, 4);
    await command("text.bold");
    const letterWeights = () => (h.object().spans ?? []).flatMap(span =>
      [...span.text].map(letter => [letter, span.style?.fontWeight === 700 ? 700 : 400]));
    expect(letterWeights()).toEqual([["a", 400], ["b", 700], ["b", 400], ["b", 700], ["x", 400]]);
    await select(1, 3);
    await h.paste({ "text/plain": "bbb" }, platform === "macos" ? { metaKey: true } : { ctrlKey: true });
    expect(h.object().text).toBe("abbbbx");
    // As ChemDraft styled it before the caret placement (release/1.2.5): the fourth b is bold.
    expect(letterWeights()).toEqual([["a", 400], ["b", 700], ["b", 400], ["b", 700], ["b", 700], ["x", 400]]);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  it("typing at the caret a replacing paste leaves still takes the letter to its left", async () => {
    await hWithSubscript("2");
    await select(0, 1);
    await h.paste({ "text/plain": "H" }, platform === "macos" ? { metaKey: true } : { ctrlKey: true });
    await h.type("2");
    expect(h.object().text).toBe("H22");
    expect(runs()).toEqual([["H2", "normal"], ["2", "subscript"]]);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  it("does not happen while a script toggled at that caret is pending (the caret is used then)", async () => {
    await hWithSubscript("2");
    await caretTo(1);
    // Subscript on then off again at the caret before the 2 leaves "normal" pending there, so
    // the typed 2 is placed at the editor's caret instead of by the diff.
    await command("text.script.subscript");
    await command("text.script.subscript");
    await h.type("2");
    expect(h.object().text).toBe("H22");
    expect(runs()).toEqual([["H2", "normal"], ["2", "subscript"]]);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);
});
