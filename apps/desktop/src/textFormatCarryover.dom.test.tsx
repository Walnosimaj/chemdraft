// @vitest-environment jsdom
// Windows hands-on, ChemDraft 1.2.5: two text-formatting reports, probed on release/1.2.5.
//
// (b) Formatting carries over: bolding a selection in one text box makes the NEXT new text box
//     bold at the object level (style.fontWeight 700), although no letter in it was bolded.
//     Cause: the text-style command handler in MainWindow.tsx wrote every resolved patch into
//     `textStyleDefaults` (setTextStyleDefaults, before it knew what the patch targets), and a
//     Text-tool click inserts the next box with `insertNativeTextObject(..., textStyleDefaults)`.
//     Fixed: a change to selected letters no longer sets the defaults; whole-box Bold still does.
// (a) The Bold button did not follow the caret: `currentToolbarTextStyle` read the object's
//     style for a collapsed caret (only a range read the runs), while x2 and x² read
//     `textScriptForTypingAt` at the caret. Fixed: a collapsed caret reads the run typing there
//     takes (`textStyleForTypingAt`).
//
// Both are read from what the toolbars render from (the toolset text-style payload) and from the
// committed document through the agent bridge.
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { TextObject } from "@chemdraft/chem-core";
import { TOOLSET_TEXT_STYLE_EVENT, type ToolsetTextStylePayload } from "./window-manager";
import { TEXTBOX_TYPING_TEST_TIMEOUT, textboxHarness } from "./textbox123.testHelpers";

describe.each(["macos", "windows"] as const)("text formatting carryover (%s)", platform => {
  const h = textboxHarness(platform);
  let lastPayload: ToolsetTextStylePayload | undefined;
  const listener = (event: Event) => { lastPayload = (event as CustomEvent<ToolsetTextStylePayload>).detail; };
  beforeEach(async () => {
    lastPayload = undefined;
    window.addEventListener(TOOLSET_TEXT_STYLE_EVENT, listener);
    await h.setup();
  });
  afterEach(async () => {
    window.removeEventListener(TOOLSET_TEXT_STYLE_EVENT, listener);
    await h.teardown();
  });

  const command = async (id: string) => {
    await act(async () => { await window.__CHEMDRAFT_AGENT__!.command(id); });
  };
  const textObjects = () => window.__CHEMDRAFT_AGENT__!.snapshot().document.pages[0]!.objects
    .filter((object): object is TextObject => object.type === "text");
  const weights = () => (h.object().spans ?? []).map(span => [span.text, span.style?.fontWeight ?? null]);
  /** Bold as the toolbar draws it (ToolPalette.tsx and TextVariant.tsx: fontWeight >= 600). */
  const boldLit = () => (lastPayload?.currentTextStyle.fontWeight ?? 400) >= 600;
  const select = async (start: number, end: number) => {
    await act(async () => {
      const editor = h.editor();
      editor.setSelectionRange(start, end);
      editor.dispatchEvent(new KeyboardEvent("keyup", { key: "Shift", bubbles: true }));
    });
  };
  const caretAt = async (offset: number, key = "ArrowLeft") => {
    await act(async () => {
      const editor = h.editor();
      editor.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
      editor.setSelectionRange(offset, offset);
      editor.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true }));
    });
  };
  /** Bold the first letter of "HO" through the toolbar command, as a range selection. */
  const boldFirstLetter = async () => {
    await h.mount("HO", { width: 200, mode: "auto" });
    await select(0, 1);
    await command("text.bold");
    expect(weights()).toEqual([["H", 700], ["O", null]]);
    // The box itself stays regular: only the H was bolded.
    expect(h.object().style.fontWeight ?? 400).toBeLessThan(600);
  };
  /** Text-tool presses on empty page: the first ends the edit, the next places a new box. */
  const placeNewBox = async () => {
    const page = h.container.querySelector(".page")!;
    const before = new Set(textObjects().map(object => object.id));
    for (let attempt = 0; attempt < 3 && textObjects().every(object => before.has(object.id)); attempt += 1) {
      await h.pointer(page, "pointerdown", { x: 400, y: 600 }, { timeGap: 1000 });
      await h.pointer(page, "pointerup", { x: 400, y: 600 });
      await h.settle(100);
    }
    const created = textObjects().find(object => !before.has(object.id));
    if (!created) throw new Error("no new text box was placed");
    return created;
  };

  // Ledger (b): object-level fontWeight 700 used to carry into the next new box, because the
  // handler's setTextStyleDefaults ran for a range bold too.
  it("(b) a range bolded in one box does not make the next new box bold", async () => {
    await boldFirstLetter();
    const created = await placeNewBox();
    expect(created.style.fontWeight ?? 400).toBeLessThan(600);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  // Ledger (b), as the tester sees it: the new box opens for editing with Bold already lit.
  it("(b) after a range bold, the next new box opens with Bold unlit", async () => {
    await boldFirstLetter();
    await placeNewBox();
    expect(boldLit()).toBe(false);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  // Control: Bold with a collapsed caret bolds the WHOLE box, and that also sets the insertion
  // default (owner decision, 1.2.5: whole-box Bold keeps setting it).
  it("(b) control: a whole-object bold also sets the insertion default", async () => {
    await h.mount("HO", { width: 200, mode: "auto" });
    await caretAt(2, "End");
    await command("text.bold");
    expect(h.object().style.fontWeight).toBe(700);
    const created = await placeNewBox();
    expect(created.style.fontWeight).toBe(700);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  // Bold toggles from the selected letters' own weight, not the box's: on an already-bold range
  // in a regular box it un-bolds (Word), and on a mixed range it bolds every letter.
  it("Bold on an already-bold range in a regular box un-bolds it", async () => {
    await boldFirstLetter();
    await select(0, 1);
    expect(boldLit()).toBe(true);
    await command("text.bold");
    expect(h.object().text).toBe("HO");
    for (const span of h.object().spans ?? []) expect(span.style?.fontWeight ?? 400).toBeLessThan(600);
    expect(boldLit()).toBe(false);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  it("Bold on a range of bold and regular letters bolds them all, and Bold is unlit before", async () => {
    await boldFirstLetter();
    await select(0, 2);
    expect(boldLit()).toBe(false);
    await command("text.bold");
    expect((h.object().spans ?? []).map(span => [span.text, span.style?.fontWeight])).toEqual([["HO", 700]]);
    expect(boldLit()).toBe(true);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  /** Bold the LAST letter of "HO": a caret at the end types into the O's run (the run before it). */
  const boldLastLetter = async () => {
    await h.mount("HO", { width: 200, mode: "auto" });
    await select(1, 2);
    await command("text.bold");
    expect(weights()).toEqual([["H", null], ["O", 700]]);
    expect(h.object().style.fontWeight ?? 400).toBeLessThan(600);
  };

  // Ledger (a): the Bold button follows the caret. With the caret after the bold O at the end of
  // the box, typing is bold (control below), so Bold is lit; before the H it is not.
  it("(a) Bold is lit with the caret after a bold letter", async () => {
    await boldLastLetter();
    await caretAt(2, "End");
    expect(boldLit()).toBe(true);
    // Between H and O typing takes the plain H to the left (Word), so Bold is off there.
    await caretAt(1);
    expect(boldLit()).toBe(false);
    await caretAt(0, "Home");
    expect(boldLit()).toBe(false);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  it("(a) control: typing after the bold letter IS bold, and Bold follows the caret as x2 does", async () => {
    await boldLastLetter();
    await caretAt(2, "End");
    await h.type("x");
    expect(weights()).toEqual([["H", null], ["Ox", 700]]);
    // A range over the bold letters does light Bold (the range path reads the runs).
    await select(1, 3);
    expect(boldLit()).toBe(true);
    // The script buttons follow a collapsed caret through textScriptForTypingAt.
    await caretAt(3, "End");
    await command("text.script.subscript");
    await h.type("2");
    await caretAt(4, "End");
    expect(lastPayload?.currentTextScript).toBe("subscript");
    // ...and Bold, at the same caret after bold letters, is lit too (ledger (a), fixed).
    expect(boldLit()).toBe(true);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  // Bold at a collapsed caret toggles from what the button shows there (the run typing takes), so
  // pressing a lit Bold turns bold off. It still formats the whole box, and so still sets the
  // new-box default (owner decision, 1.2.5).
  it("a lit Bold at a caret after a bold letter in a regular box turns bold off", async () => {
    await boldLastLetter();
    await caretAt(2, "End");
    expect(boldLit()).toBe(true);
    await command("text.bold");
    expect(h.object().text).toBe("HO");
    expect(h.object().style.fontWeight ?? 400).toBeLessThan(600);
    for (const span of h.object().spans ?? []) expect(span.style?.fontWeight ?? 400).toBeLessThan(600);
    expect(boldLit()).toBe(false);
    const created = await placeNewBox();
    expect(created.style.fontWeight ?? 400).toBeLessThan(600);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  it("an unlit Bold at a caret after a regular letter in a bold box turns bold on", async () => {
    await h.mount("HO", { width: 200, mode: "auto" });
    await caretAt(2, "End");
    await command("text.bold");
    expect(h.object().style.fontWeight).toBe(700);
    // Un-bold only the O: the box stays bold, the O's run is regular.
    await select(1, 2);
    await command("text.bold");
    expect(h.object().style.fontWeight).toBe(700);
    expect((h.object().spans ?? []).find(span => span.text.includes("O"))?.style?.fontWeight ?? 700)
      .toBeLessThan(600);
    await caretAt(2, "End");
    expect(boldLit()).toBe(false);
    await command("text.bold");
    expect(h.object().text).toBe("HO");
    expect(h.object().style.fontWeight).toBe(700);
    for (const span of h.object().spans ?? []) expect(span.style?.fontWeight ?? 700).toBeGreaterThanOrEqual(600);
    expect(boldLit()).toBe(true);
    const created = await placeNewBox();
    expect(created.style.fontWeight).toBe(700);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  /** Bold the whole "HO" box, then un-bold only the O: a bold box with one regular letter. */
  const boldBoxUnboldO = async () => {
    await h.mount("HO", { width: 200, mode: "auto" });
    await caretAt(2, "End");
    await command("text.bold");
    expect(h.object().style.fontWeight).toBe(700);
    await select(1, 2);
    await command("text.bold");
    expect(h.object().style.fontWeight).toBe(700);
    expect((h.object().spans ?? []).find(span => span.text.includes("O"))?.style?.fontWeight ?? 700)
      .toBeLessThan(600);
  };
  /** Every letter's effective weight: its own run's, else the box's. */
  const effectiveWeights = () => {
    const boxWeight = h.object().style.fontWeight ?? 400;
    return (h.object().spans ?? []).flatMap(span =>
      [...span.text].map(letter => [letter, span.style?.fontWeight ?? boxWeight]));
  };

  // Ledger bold-mixed-selection-in-bold-box: a mixed range used to drop its mixed key, so the bold
  // box's own 700 showed through: Bold looked lit and pressing it made both letters regular.
  it("(a) a mixed range in a bold box shows Bold unlit, and Bold makes every letter bold", async () => {
    await boldBoxUnboldO();
    await select(0, 2);
    expect(boldLit()).toBe(false);
    await command("text.bold");
    expect(h.object().text).toBe("HO");
    expect(effectiveWeights()).toEqual([["H", 700], ["O", 700]]);
    expect(boldLit()).toBe(true);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  it("(b) a mixed range in a regular box shows Bold unlit, and Bold makes every letter bold", async () => {
    await boldFirstLetter();
    await select(0, 2);
    expect(boldLit()).toBe(false);
    await command("text.bold");
    expect(effectiveWeights()).toEqual([["H", 700], ["O", 700]]);
    expect(boldLit()).toBe(true);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  it("(c) a homogeneous bold range in a bold box lights Bold, and Bold un-bolds it", async () => {
    await boldBoxUnboldO();
    await select(0, 1);
    expect(boldLit()).toBe(true);
    await command("text.bold");
    expect(effectiveWeights()).toEqual([["H", 400], ["O", 400]]);
    expect(boldLit()).toBe(false);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);
});
