// @vitest-environment jsdom
// text-edit-undo-skips-font-size: while a text box is being edited, a font-size change made from the style control
// amends the open edit (it is no Undo entry of its own), and Cmd/Ctrl+Z went to the textarea's native text undo,
// which holds only characters: the size stayed, and only leaving the box made it undoable. Now Undo in the open
// editor takes back the size change first, while nothing has been typed since it; the box stays open and every typed
// character is kept. Redo puts the size back. Run on every platform with its own Undo and Redo chords, and through
// the routed Edit > Undo command (how macOS delivers its menu key equivalent to a focused field).
import { act } from "react";
import { describe, expect, it } from "vitest";
import { type ChemDraftDocument, type TextObject } from "@chemdraft/chem-core";
import { createPhase4Document, insertNativeTextObject, selectDocumentObjects } from "./documentWorkflow";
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

async function type(host: SessionHost, value: string) {
  const textarea = editor(host);
  if (!textarea) throw new Error("Expected the text editor.");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, value);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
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

      // Cmd+Z on macOS, Ctrl+Z on Windows and Linux.
      await host.commandKey("z");
      expect(textObject(host).style.fontSizePx).toBe(typedSize);
      // The box exactly as it was typed: frame, style and runs.
      expect(textObject(host)).toEqual(typed);
      expectOpenWithText(host, "Hello world");

      // Redo: Shift+Cmd+Z on macOS, Shift+Ctrl+Z elsewhere (and Ctrl+Y off macOS).
      await host.redoKey();
      expect(textObject(host)).toEqual(sized);
      expectOpenWithText(host, "Hello world");
      if (platform !== "macos") {
        await host.commandKey("z");
        expect(textObject(host).style.fontSizePx).toBe(typedSize);
        await host.redoKey("y");
        expect(textObject(host)).toEqual(sized);
        expectOpenWithText(host, "Hello world");
      }

      // Undo again, then leave the box: the edit is one Undo entry holding the text at its original size.
      await host.commandKey("z");
      expect(textObject(host).style.fontSizePx).toBe(typedSize);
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

  it("typing after the size change leaves that typing to the text undo: Undo does not take the size back over it", async () => {
    const host = await mount();
    try {
      await openAndType(host, "Hello");
      await host.command(SIZE_24);
      await type(host, "Hello world");
      // The newest change is typing, which belongs to the textarea's own undo (not run in jsdom): the size stays.
      await host.commandKey("z");
      expect(textObject(host).style.fontSizePx).toBe(SIZE_24_PX);
      expectOpenWithText(host, "Hello world");
      // Once that typing is undone back to the text the size change was made on, Undo takes the size back.
      await type(host, "Hello");
      await host.commandKey("z");
      expect(textObject(host).style.fontSizePx).not.toBe(SIZE_24_PX);
      expectOpenWithText(host, "Hello");
    } finally { await host.dispose(); }
  });
});
