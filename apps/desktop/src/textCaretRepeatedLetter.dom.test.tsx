// @vitest-environment jsdom
// Does the "repeated letter" limitation pinned in documentWorkflow.typedScript.test.ts happen in the
// app, through the real text editor? These tests drive the editor with real events and record the
// runs the app actually produces.
//
// Finding (ChemDraft 1.2.5): yes. The editor reports the caret with every change
// (DocumentObjectView handleTextChange and the paste handler both pass `caret`), but
// MainWindow.updateTextObjectContent uses that caret only to check a script toggled at the caret
// (typedScriptInsertion). With nothing toggled, it calls updateNativeTextObjectText without a caret,
// and the prefix/suffix diff places a letter equal to its right neighbour after that neighbour.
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

  it("REPRODUCES: H, x2, 2, Left, 2 gives H then both 2s subscript (the limitation)", async () => {
    await hWithSubscript("2");
    await caretTo(1);
    await h.type("2");
    expect(h.object().text).toBe("H22");
    // Word's rule would give H, 2, then a subscript 2. The diff places the new 2 after the old one.
    expect(runs()).toEqual([["H", "normal"], ["22", "subscript"]]);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  it("does not happen when the typed letter differs: H, x2, 3, Left, 2 gives H2 then a subscript 3", async () => {
    // The Windows hands-on case: nothing to confuse the diff, so the left-letter rule holds.
    await hWithSubscript("3");
    await caretTo(1);
    await h.type("2");
    expect(h.object().text).toBe("H23");
    expect(runs()).toEqual([["H2", "normal"], ["3", "subscript"]]);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  it("reproduces through a plain-text paste into the editor", async () => {
    await hWithSubscript("2");
    await caretTo(1);
    await h.paste({ "text/plain": "2" }, platform === "macos" ? { metaKey: true } : { ctrlKey: true });
    expect(h.object().text).toBe("H22");
    expect(runs()).toEqual([["H", "normal"], ["22", "subscript"]]);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  it("reproduces through IME composition", async () => {
    await hWithSubscript("2");
    await caretTo(1);
    await h.compose(["2"]);
    expect(h.object().text).toBe("H22");
    expect(runs()).toEqual([["H", "normal"], ["22", "subscript"]]);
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

  it("REPRODUCES for bold too: H, bold A, caret between, type A gives H then both As bold", async () => {
    await h.mount("", { width: 200, mode: "auto" });
    await h.type("HA");
    await select(1, 2);
    await command("text.bold");
    expect(boldRuns()).toEqual([["H", "plain"], ["A", "bold"]]);
    await caretTo(1);
    await h.type("A");
    expect(h.object().text).toBe("HAA");
    // Word's rule would give H and A plain, then a bold A.
    expect(boldRuns()).toEqual([["H", "plain"], ["AA", "bold"]]);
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
