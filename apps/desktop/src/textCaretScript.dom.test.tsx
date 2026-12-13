// @vitest-environment jsdom
// Subscript/superscript toggled at a collapsed caret applies to the next typed characters, as in a
// word processor (RC5 report: H, x2, 2, x2, O gave a normal-size 2). Typing uses real events; the
// script toggle runs the registered command, as the Text style toolbar button does.
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TEXTBOX_TYPING_TEST_TIMEOUT, textboxHarness } from "./textbox123.testHelpers";

describe.each(["macos", "windows"] as const)("script toggled at a collapsed caret (%s)", platform => {
  const h = textboxHarness(platform);
  beforeEach(h.setup);
  afterEach(h.teardown);

  const command = async (id: string) => {
    await act(async () => { await window.__CHEMDRAFT_AGENT__!.command(id); });
  };
  const caretAtEnd = async () => {
    await act(async () => {
      const editor = h.editor();
      editor.setSelectionRange(editor.value.length, editor.value.length);
      editor.dispatchEvent(new KeyboardEvent("keyup", { key: "End", bubbles: true }));
    });
  };
  const runs = () => (h.object().spans ?? []).map(span => [span.text, span.script]);
  const status = () => h.container.querySelector('[role="status"]')?.textContent ?? "";

  it.each([
    ["text.script.subscript", "subscript"],
    ["text.script.superscript", "superscript"]
  ] as const)("%s at the caret styles the next characters, and toggling again goes back to normal", async (id, script) => {
    await h.mount("H", { width: 200, mode: "auto" });
    await caretAtEnd();
    await command(id);
    expect(runs()).toEqual([["H", "normal"]]);
    expect(status()).toMatch(/on for typing/);
    await h.type("2");
    expect(h.object().text).toBe("H2");
    expect(runs()).toEqual([["H", "normal"], ["2", script]]);
    // The script keeps applying while typing continues at the caret.
    await h.type("3");
    expect(runs()).toEqual([["H", "normal"], ["23", script]]);
    await command(id);
    expect(status()).toBe("Normal text for typing");
    await h.type("O");
    expect(h.object().text).toBe("H23O");
    expect(runs()).toEqual([["H", "normal"], ["23", script], ["O", "normal"]]);
    expect(h.editor()).not.toBeNull();
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  it("drops a toggled script when the caret moves before typing", async () => {
    await h.mount("HO", { width: 200, mode: "auto" });
    await caretAtEnd();
    await command("text.script.subscript");
    await act(async () => {
      const editor = h.editor();
      editor.setSelectionRange(1, 1);
      editor.dispatchEvent(new KeyboardEvent("keyup", { key: "ArrowLeft", bubbles: true }));
    });
    await h.type("2");
    expect(h.object().text).toBe("H2O");
    expect(runs()).toEqual([["H2O", "normal"]]);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  const caretTo = async (offset: number, key: string, report = true) => {
    await act(async () => {
      const editor = h.editor();
      editor.setSelectionRange(offset, offset);
      if (report) editor.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true }));
    });
  };

  it("drops a toggled script when End moves the caret, even past a repeated letter", async () => {
    // RC7 review: HO, caret after H, x2, End, O gave HOO with the original O subscripted.
    await h.mount("HO", { width: 200, mode: "auto" });
    await caretTo(1, "ArrowLeft");
    await command("text.script.subscript");
    await caretTo(2, "End");
    await h.type("O");
    expect(h.object().text).toBe("HOO");
    expect(runs()).toEqual([["HOO", "normal"]]);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  it("keeps the toggled script dropped after the caret moves away and back", async () => {
    await h.mount("HO", { width: 200, mode: "auto" });
    await caretTo(1, "ArrowLeft");
    await command("text.script.subscript");
    await caretTo(2, "ArrowRight");
    await caretTo(1, "ArrowLeft");
    await h.type("2");
    expect(h.object().text).toBe("H2O");
    expect(runs()).toEqual([["H2O", "normal"]]);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  it("styles the character typed at the real caret when the edit is ambiguous", async () => {
    // The caret move is not reported before the input arrives: the caret the input lands at,
    // not a guess from the text, says the O was typed at the end, away from the toggled caret.
    await h.mount("HO", { width: 200, mode: "auto" });
    await caretTo(1, "ArrowLeft");
    await command("text.script.subscript");
    await caretTo(2, "End", false);
    await h.type("O");
    expect(h.object().text).toBe("HOO");
    expect(runs()).toEqual([["HOO", "normal"]]);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  it("gives a repeated letter typed at the toggled caret the script there, not elsewhere", async () => {
    await h.mount("HH", { width: 200, mode: "auto" });
    await caretTo(1, "ArrowLeft");
    await command("text.script.subscript");
    await h.type("H");
    expect(h.object().text).toBe("HHH");
    expect(runs()).toEqual([["H", "normal"], ["H", "subscript"], ["H", "normal"]]);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  // Word's rule (ChemDraft 1.2.5): typing takes the style of the letter to the LEFT of the caret.
  it("types in the script of the letter to the left of the caret (H, x2, 2, Left, O)", async () => {
    await h.mount("H", { width: 200, mode: "auto" });
    await caretAtEnd();
    await command("text.script.subscript");
    await h.type("2");
    expect(runs()).toEqual([["H", "normal"], ["2", "subscript"]]);
    // Left of the 2: the letter to the left is the H, so the O is normal, not subscript.
    await caretTo(1, "ArrowLeft");
    await h.type("O");
    expect(h.object().text).toBe("HO2");
    expect(runs()).toEqual([["HO", "normal"], ["2", "subscript"]]);
    // Right of the 2 (the end): the left letter is the subscript 2, so the next letter follows it.
    await caretAtEnd();
    await h.type("3");
    expect(runs()).toEqual([["HO", "normal"], ["23", "subscript"]]);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  it("at offset 0 typing takes the style of the first letter", async () => {
    await h.mount("H", { width: 200, mode: "auto" });
    await caretAtEnd();
    await command("text.script.subscript");
    await h.type("2");
    // Make the H itself subscript, then type before it.
    await act(async () => {
      const editor = h.editor();
      editor.setSelectionRange(0, 1);
      editor.dispatchEvent(new KeyboardEvent("keyup", { key: "Shift", bubbles: true }));
    });
    await command("text.script.subscript");
    await caretTo(0, "Home");
    await h.type("x");
    expect(h.object().text).toBe("xH2");
    expect(runs()).toEqual([["xH2", "subscript"]]);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  it("right after a line break typing takes the letter to the right, not the line above", async () => {
    await h.mount("H", { width: 200, mode: "auto" });
    await caretAtEnd();
    await h.type("\n");
    await command("text.script.subscript");
    await h.type("2");
    expect(h.object().text).toBe("H\n2");
    // The caret goes back right after the line break, before the 2: the 2 is the right letter.
    await caretTo(2, "ArrowLeft");
    await h.type("x");
    expect(h.object().text).toBe("H\nx2");
    expect(runs()).toEqual([["H\n", "normal"], ["x2", "subscript"]]);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  it("a replacement keeps the style of the first replaced character", async () => {
    await h.mount("H2O", { width: 200, mode: "auto" });
    await act(async () => {
      const editor = h.editor();
      editor.setSelectionRange(1, 2);
      editor.dispatchEvent(new KeyboardEvent("keyup", { key: "Shift", bubbles: true }));
    });
    await command("text.script.subscript");
    // Select the subscript 2 and type over it.
    await act(async () => {
      const editor = h.editor();
      editor.setSelectionRange(1, 2);
      editor.dispatchEvent(new KeyboardEvent("keyup", { key: "Shift", bubbles: true }));
    });
    await h.type("3");
    expect(h.object().text).toBe("H3O");
    expect(runs()).toEqual([["H", "normal"], ["3", "subscript"], ["O", "normal"]]);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  /** A native textarea undo or redo restores value and caret, then fires input with its type. */
  const nativeHistory = async (inputType: "historyUndo" | "historyRedo", value: string, caret: number) => {
    await act(async () => {
      const editor = h.editor();
      h.setValue(editor, value);
      editor.setSelectionRange(caret, caret);
      editor.dispatchEvent(new InputEvent("input", { inputType, bubbles: true }));
    });
  };

  it("native undo then redo of a typed subscript brings it back as subscript", async () => {
    await h.mount("H", { width: 200, mode: "auto" });
    await caretAtEnd();
    await command("text.script.subscript");
    await h.type("2");
    expect(runs()).toEqual([["H", "normal"], ["2", "subscript"]]);
    await nativeHistory("historyUndo", "H", 1);
    expect(h.object().text).toBe("H");
    expect(runs()).toEqual([["H", "normal"]]);
    await nativeHistory("historyRedo", "H2", 2);
    expect(h.object().text).toBe("H2");
    expect(runs()).toEqual([["H", "normal"], ["2", "subscript"]]);
    // The script toggled at that caret is back too, so typing on continues in subscript.
    await h.type("3");
    expect(runs()).toEqual([["H", "normal"], ["23", "subscript"]]);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  it("native undo and redo keep a character typed normal after a subscript normal", async () => {
    await h.mount("H", { width: 200, mode: "auto" });
    await caretAtEnd();
    await command("text.script.subscript");
    await h.type("2");
    await command("text.script.subscript");
    await h.type("O");
    const typed = [["H", "normal"], ["2", "subscript"], ["O", "normal"]];
    expect(runs()).toEqual(typed);
    await nativeHistory("historyUndo", "H2", 2);
    expect(runs()).toEqual([["H", "normal"], ["2", "subscript"]]);
    // Undo past the subscript, then redo both steps: each state comes back exactly.
    await nativeHistory("historyUndo", "H", 1);
    expect(runs()).toEqual([["H", "normal"]]);
    await nativeHistory("historyRedo", "H2", 2);
    expect(runs()).toEqual([["H", "normal"], ["2", "subscript"]]);
    await nativeHistory("historyRedo", "H2O", 3);
    expect(h.object().text).toBe("H2O");
    expect(runs()).toEqual(typed);
    // Typing after the redo follows the restored runs: normal after the O.
    await h.type("H");
    expect(runs()).toEqual([["H", "normal"], ["2", "subscript"], ["OH", "normal"]]);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  it("still changes the script of selected text, and turns it off again", async () => {
    await h.mount("H2O", { width: 200, mode: "auto" });
    await act(async () => {
      const editor = h.editor();
      editor.setSelectionRange(1, 2);
      editor.dispatchEvent(new KeyboardEvent("keyup", { key: "Shift", bubbles: true }));
    });
    await command("text.script.subscript");
    expect(runs()).toEqual([["H", "normal"], ["2", "subscript"], ["O", "normal"]]);
    expect(status()).toBe("Updated selected text script");
    await command("text.script.subscript");
    expect(runs()).toEqual([["H2O", "normal"]]);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);
});
