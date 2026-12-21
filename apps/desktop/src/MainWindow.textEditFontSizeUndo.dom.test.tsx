// @vitest-environment jsdom
// text-edit-undo-skips-font-size: while a text box is being edited, a font-size change made from the style control
// amends the open edit (it is no Undo entry of its own), and Cmd/Ctrl+Z went to the textarea's native text undo,
// which holds only characters: the size stayed, and only leaving the box made it undoable. Now Undo in the open
// editor takes back the size change first, while nothing has been typed since it; the box stays open and every typed
// character is kept. Redo puts the size back. Run on every platform with its own Undo and Redo chords, and through
// the routed Edit > Undo command (how macOS delivers its menu key equivalent to a focused field).
//
// Round 2 (review): the formatting steps are ordered against the textarea's own text history by its input events,
// never by matching the box's value. Typing after a formatting step belongs to the textarea's undo (the key is let
// through, not cancelled) and ends in-editor Undo of that formatting: it stays in the box and in the edit's one
// document Undo entry. A new edit clears formatting Redo. The textarea's own Undo and Redo steps (`historyUndo` and
// `historyRedo` input) are counted, so formatting and native steps keep their order. jsdom has no native text undo:
// it is sent as the beforeinput and input events a browser sends, with their input types. While a native file panel
// owns the Edit commands on macOS, formatting history does nothing.
import { act } from "react";
import { describe, expect, it } from "vitest";
import { type ChemDraftDocument, type TextObject } from "@chemdraft/chem-core";
import { createPhase4Document, insertNativeTextObject, selectDocumentObjects } from "./documentWorkflow";
import { withOneFileDialog } from "./fileDialogGuard";
import { mountSessionHost, SESSION_PLATFORMS, type SessionHost } from "./testSupport/sessionDrivers";

const MOUSE = 1;
/** Text > Size > 24 pt, as the style control sends it. */
const SIZE_24 = "text.size.24";
const SIZE_24_PX = 32;

function textDocument(): ChemDraftDocument {
  const withText = insertNativeTextObject(createPhase4Document("Font size undo"), { x: 200, y: 200 }, "Note");
  return selectDocumentObjects(withText, withText.pages[0].id, []);
}

function textObject(host: SessionHost): TextObject {
  const object = host.document().pages[0].objects.find(candidate => candidate.type === "text");
  if (object?.type !== "text") throw new Error("Expected the text box.");
  return object;
}

function editor(host: SessionHost): HTMLTextAreaElement | null {
  return host.container.querySelector<HTMLTextAreaElement>(".text-object-editor");
}

function setValue(textarea: HTMLTextAreaElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, value);
}

/** Ordinary typing: the textarea's value becomes `value`, reported as typed text. */
async function type(host: SessionHost, value: string) {
  const textarea = editor(host);
  if (!textarea) throw new Error("Expected the text editor.");
  await act(async () => {
    setValue(textarea, value);
    textarea.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
  });
}

/**
 * One step of the textarea's own text history, as a browser reports it: beforeinput, the value it returns to, then
 * input, both with the history input type.
 */
async function nativeHistory(host: SessionHost, inputType: "historyUndo" | "historyRedo", value: string) {
  const textarea = editor(host);
  if (!textarea) throw new Error("Expected the text editor.");
  await act(async () => {
    textarea.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType }));
    setValue(textarea, value);
    textarea.dispatchEvent(new InputEvent("input", { bubbles: true, inputType }));
  });
}

/**
 * The platform's Undo or Redo chord pressed in the focused editor (Cmd+Z and Shift+Cmd+Z on macOS; Ctrl+Z, Shift+Ctrl+Z
 * and Ctrl+Y elsewhere). True when the app handled it and cancelled the key; false when the key was let through to the
 * textarea's own text history (and, on macOS, the routed menu command).
 */
async function historyChord(host: SessionHost, direction: "undo" | "redo", variant: "z" | "y" = "z"): Promise<boolean> {
  const mac = host.platform === "macos";
  const init: KeyboardEventInit = {
    key: variant, code: variant === "y" ? "KeyY" : "KeyZ", bubbles: true, cancelable: true,
    shiftKey: direction === "redo" && variant === "z", metaKey: mac, ctrlKey: !mac
  };
  const target = window.document.activeElement ?? window.document.body;
  const down = new KeyboardEvent("keydown", init);
  await act(async () => { target.dispatchEvent(down); });
  await act(async () => { target.dispatchEvent(new KeyboardEvent("keyup", init)); });
  return down.defaultPrevented;
}

/** Opens the box's editor with the Text tool (a press on its painted glyphs) and types `typed` into it. */
async function openAndType(host: SessionHost, typed: string) {
  await host.command("tool.text");
  const object = textObject(host);
  const glyph = host.container.querySelector(`[data-page-svg-object-visual="${object.id}"] text`);
  if (!glyph) throw new Error("Expected the painted text.");
  const point = { x: object.x + 8, y: object.y + object.height / 2 };
  await host.pointer(glyph, "pointerdown", point, MOUSE);
  await host.pointerToOwner("pointerup", point, MOUSE);
  expect(editor(host)).not.toBeNull();
  await type(host, typed);
  expect(window.document.activeElement).toBe(editor(host));
}

/** The editor is still open on the box, focused, holding `typed`, and the document holds it too. */
function expectOpenWithText(host: SessionHost, typed: string) {
  expect(editor(host)).not.toBeNull();
  expect(window.document.activeElement).toBe(editor(host));
  expect(editor(host)!.value).toBe(typed);
  expect(textObject(host).text).toBe(typed);
}

describe.each(SESSION_PLATFORMS)("Undo in an open text box takes back a font-size change (%s)", platform => {
  const mount = () => mountSessionHost({ document: textDocument(), platform });

  it("the platform's Undo chord reverts the size and keeps the box open with its text; Redo puts it back", async () => {
    const host = await mount();
    try {
      const original = textObject(host);
      await openAndType(host, "Hello world");
      const typed = textObject(host);
      const typedSize = typed.style.fontSizePx;
      expect(typedSize).toBe(original.style.fontSizePx);
      expect(typedSize).not.toBe(SIZE_24_PX);
      await host.command(SIZE_24);
      expect(textObject(host).style.fontSizePx).toBe(SIZE_24_PX);
      expectOpenWithText(host, "Hello world");
      const sized = textObject(host);

      // Cmd+Z on macOS, Ctrl+Z on Windows and Linux: handled, so the key is cancelled.
      expect(await historyChord(host, "undo")).toBe(true);
      expect(textObject(host).style.fontSizePx).toBe(typedSize);
      // The box exactly as it was typed: frame, style and runs.
      expect(textObject(host)).toEqual(typed);
      expectOpenWithText(host, "Hello world");

      // Redo: Shift+Cmd+Z on macOS, Shift+Ctrl+Z elsewhere (and Ctrl+Y off macOS).
      expect(await historyChord(host, "redo")).toBe(true);
      expect(textObject(host)).toEqual(sized);
      expectOpenWithText(host, "Hello world");
      if (platform !== "macos") {
        expect(await historyChord(host, "undo")).toBe(true);
        expect(textObject(host).style.fontSizePx).toBe(typedSize);
        expect(await historyChord(host, "redo", "y")).toBe(true);
        expect(textObject(host)).toEqual(sized);
        expectOpenWithText(host, "Hello world");
      }

      // Undo again, then leave the box: the edit is one Undo entry holding the text at its original size.
      expect(await historyChord(host, "undo")).toBe(true);
      expect(textObject(host).style.fontSizePx).toBe(typedSize);
      // Nothing more to take back in the editor: the next Undo is the textarea's own, let through.
      expect(await historyChord(host, "undo")).toBe(false);
      await host.key("Escape");
      expect(editor(host)).toBeNull();
      expect(textObject(host)).toMatchObject({ text: "Hello world", style: { fontSizePx: typedSize } });
      await host.historyStacks({ past: 1, future: 0 });
      await host.command("edit.undo");
      expect(textObject(host)).toMatchObject({ text: "Note", style: { fontSizePx: original.style.fontSizePx } });
    } finally { await host.dispose(); }
  });

  it("the routed Edit > Undo command with the editor focused reverts the size the same way", async () => {
    const host = await mount();
    try {
      const original = textObject(host);
      await openAndType(host, "Hello world");
      await host.command(SIZE_24);
      expect(textObject(host).style.fontSizePx).toBe(SIZE_24_PX);
      await host.command("edit.undo");
      expect(textObject(host).style.fontSizePx).toBe(original.style.fontSizePx);
      expectOpenWithText(host, "Hello world");
      await host.command("edit.redo");
      expect(textObject(host).style.fontSizePx).toBe(SIZE_24_PX);
      expectOpenWithText(host, "Hello world");
    } finally { await host.dispose(); }
  });

  it("typing after the size change is undone by the textarea; the size stays, and leaves with the whole edit", async () => {
    const host = await mount();
    try {
      const original = textObject(host);
      await openAndType(host, "Hello");
      await host.command(SIZE_24);
      await type(host, "Hello world");
      // The newest change is typing: the key goes to the textarea's own undo, and the size stays.
      expect(await historyChord(host, "undo")).toBe(false);
      expect(textObject(host).style.fontSizePx).toBe(SIZE_24_PX);
      await nativeHistory(host, "historyUndo", "Hello");
      expectOpenWithText(host, "Hello");
      expect(textObject(host).style.fontSizePx).toBe(SIZE_24_PX);
      // The size change came before that typing, so it is no longer the editor's to take back: the textarea undoes on.
      expect(await historyChord(host, "undo")).toBe(false);
      expect(textObject(host).style.fontSizePx).toBe(SIZE_24_PX);
      // It belongs to the edit's one document Undo entry, which takes back the typing and the size together.
      await host.key("Escape");
      expect(textObject(host)).toMatchObject({ text: "Hello", style: { fontSizePx: SIZE_24_PX } });
      await host.historyStacks({ past: 1, future: 0 });
      await host.command("edit.undo");
      expect(textObject(host)).toMatchObject({ text: "Note", style: { fontSizePx: original.style.fontSizePx } });
    } finally { await host.dispose(); }
  });

  it("a size change, then a character deleted and typed again: Undo takes back the typing, never the size", async () => {
    const host = await mount();
    try {
      await openAndType(host, "Hello");
      await host.command(SIZE_24);
      await type(host, "Hell");
      await type(host, "Hello");
      // The box is exactly as the size change left it again, but the newest change is the typing.
      expect(await historyChord(host, "undo")).toBe(false);
      expect(textObject(host).style.fontSizePx).toBe(SIZE_24_PX);
      expectOpenWithText(host, "Hello");
      await host.command("edit.undo");
      expect(textObject(host).style.fontSizePx).toBe(SIZE_24_PX);
      expectOpenWithText(host, "Hello");
    } finally { await host.dispose(); }
  });

  it("an edit after a formatting Undo clears formatting Redo, even when the box matches again", async () => {
    const host = await mount();
    try {
      const original = textObject(host);
      await openAndType(host, "Hello");
      await host.command(SIZE_24);
      expect(await historyChord(host, "undo")).toBe(true);
      expect(textObject(host).style.fontSizePx).toBe(original.style.fontSizePx);
      await type(host, "Hello!");
      await type(host, "Hello");
      // The abandoned size change stays abandoned: Redo is the textarea's own.
      expect(await historyChord(host, "redo")).toBe(false);
      expect(textObject(host).style.fontSizePx).toBe(original.style.fontSizePx);
      await host.command("edit.redo");
      expect(textObject(host).style.fontSizePx).toBe(original.style.fontSizePx);
      expectOpenWithText(host, "Hello");
    } finally { await host.dispose(); }
  });

  // The text passes through the same value twice ("ab", "a", "ab"), so only the order of the steps, never the box's
  // value, says whether the textarea or the formatting comes next.
  it("the textarea's own Undo and Redo steps keep their order with the formatting steps", async () => {
    const host = await mount();
    try {
      const original = textObject(host);
      await openAndType(host, "ab");
      await type(host, "a");
      await type(host, "ab");
      await host.command(SIZE_24);
      // Undo: the size first (handled), then the typing before it (the textarea's), back through "a" to the first "ab".
      expect(await historyChord(host, "undo")).toBe(true);
      expect(textObject(host).style.fontSizePx).toBe(original.style.fontSizePx);
      expect(await historyChord(host, "undo")).toBe(false);
      await nativeHistory(host, "historyUndo", "a");
      expect(await historyChord(host, "undo")).toBe(false);
      await nativeHistory(host, "historyUndo", "ab");
      expectOpenWithText(host, "ab");
      // Redo: the box reads as it did before the size change, but two text steps come first, both the textarea's.
      expect(await historyChord(host, "redo")).toBe(false);
      expect(textObject(host).style.fontSizePx).toBe(original.style.fontSizePx);
      await nativeHistory(host, "historyRedo", "a");
      expect(await historyChord(host, "redo")).toBe(false);
      await nativeHistory(host, "historyRedo", "ab");
      expectOpenWithText(host, "ab");
      // Then the size (handled), and back again the same way.
      expect(await historyChord(host, "redo")).toBe(true);
      expect(textObject(host).style.fontSizePx).toBe(SIZE_24_PX);
      expectOpenWithText(host, "ab");
      expect(await historyChord(host, "undo")).toBe(true);
      expect(textObject(host).style.fontSizePx).toBe(original.style.fontSizePx);
    } finally { await host.dispose(); }
  });

  it("a native text Undo that passes a size change still in effect leaves the formatting to the textarea", async () => {
    const host = await mount();
    try {
      await openAndType(host, "ab");
      await type(host, "a");
      await type(host, "ab");
      await host.command(SIZE_24);
      // The textarea's own Undo (its context menu, say) goes back past the size change, to the first "ab".
      await nativeHistory(host, "historyUndo", "a");
      await nativeHistory(host, "historyUndo", "ab");
      expectOpenWithText(host, "ab");
      // The histories no longer line up: the size stays with the edit, and Undo and Redo stay the textarea's.
      expect(await historyChord(host, "undo")).toBe(false);
      expect(await historyChord(host, "redo")).toBe(false);
      expect(textObject(host).style.fontSizePx).toBe(SIZE_24_PX);
      expectOpenWithText(host, "ab");
    } finally { await host.dispose(); }
  });

  it("while a native file panel owns the Edit commands, formatting Undo and Redo leave the drawing alone", async () => {
    const host = await mount();
    let closePanel: () => void = () => undefined;
    const panel = withOneFileDialog(() => new Promise<void>(resolve => { closePanel = resolve; }), undefined);
    try {
      const original = textObject(host);
      await openAndType(host, "Hello");
      await host.command(SIZE_24);
      const sized = host.document();
      // The macOS Edit menu still sends Undo behind a pending Save panel: the panel's field owns it.
      const owned = platform === "macos";
      if (owned) {
        await host.command("edit.undo");
        expect(host.document()).toBe(sized);
        expect(await historyChord(host, "undo")).toBe(false);
        expect(host.document()).toBe(sized);
        expect(textObject(host).style.fontSizePx).toBe(SIZE_24_PX);
      } else {
        // Windows and Linux route no Edit commands behind their file dialogs: the editor's Undo works as ever.
        await host.command("edit.undo");
        expect(textObject(host).style.fontSizePx).toBe(original.style.fontSizePx);
        expect(await historyChord(host, "redo")).toBe(true);
        expect(textObject(host).style.fontSizePx).toBe(SIZE_24_PX);
      }
      expectOpenWithText(host, "Hello");
      closePanel();
      await act(async () => { await panel; });
      // Once the panel closes, formatting Undo and Redo work again.
      expect(await historyChord(host, "undo")).toBe(true);
      expect(textObject(host).style.fontSizePx).toBe(original.style.fontSizePx);
      expect(await historyChord(host, "redo")).toBe(true);
      expect(textObject(host).style.fontSizePx).toBe(SIZE_24_PX);
    } finally {
      closePanel();
      await panel;
      await host.dispose();
    }
  });
});
