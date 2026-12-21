// @vitest-environment jsdom
// text-tool-drag-box-ignored: with the Text tool, dragging out a box about 4 inches wide was ignored, and the press left
// a small default "Text" box at the drag start. The dragged rectangle now sets the new box's position (its top-left
// corner) and its wrap width, through the same fixed-width frame an edge drag of the box sets (`textBoxSizingMode`
// "fixed-width"), so the box wraps at that width. A plain click, below the drag threshold, still places today's
// default box. The box, its frame and its typing are one Undo entry. Real pointer events through the mounted main
// window (sessionDrivers), on every platform.
import { act } from "react";
import { describe, expect, it } from "vitest";
import { type ChemDraftDocument, type TextObject } from "@chemdraft/chem-core";
import { createPhase4Document, insertNativeTextObject } from "./documentWorkflow";
import { mountSessionHost, SESSION_PLATFORMS, type SessionHost, type SessionPoint } from "./testSupport/sessionDrivers";

const MOUSE = 1;
/** About 4 inches at 96 CSS px per inch. */
const FOUR_INCHES = 384;
const INSERTED_STATUS = "Inserted text - type to replace placeholder";
const LONG_TEXT = "A sentence long enough to need several lines inside a box four inches wide, as typed notes are.";

function texts(host: SessionHost): TextObject[] {
  return host.document().pages[0].objects.filter((object): object is TextObject => object.type === "text");
}

function onlyText(host: SessionHost): TextObject {
  const all = texts(host);
  expect(all).toHaveLength(1);
  return all[0]!;
}

function editor(host: SessionHost): HTMLTextAreaElement | null {
  return host.container.querySelector<HTMLTextAreaElement>(".text-object-editor");
}

/** The box a click with the Text tool places at `point`, as the document builder makes it. */
function defaultBoxAt(point: SessionPoint): TextObject {
  const placed = insertNativeTextObject(createPhase4Document("Reference"), point, "Text");
  return placed.pages[0].objects.find((object): object is TextObject => object.type === "text")!;
}

/** A Text tool press at `from`, moved through `moves`, released at the last point. */
async function drag(host: SessionHost, from: SessionPoint, moves: SessionPoint[]) {
  await host.command("tool.text");
  host.separatePresses();
  await host.pointer(host.page(), "pointerdown", from, MOUSE);
  for (const point of moves) {
    await host.pointerToOwner("pointermove", point, MOUSE);
    await host.flushFrames();
  }
  await host.pointerToOwner("pointerup", moves.at(-1) ?? from, MOUSE);
  await host.flushFrames();
}

async function type(host: SessionHost, value: string) {
  const textarea = editor(host);
  if (!textarea) throw new Error("Expected the text editor.");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, value);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** Escape closes the new box's editor, keeping it, so Undo and Redo reach the drawing's history. */
async function closeEditor(host: SessionHost) {
  await host.key("Escape");
  expect(editor(host)).toBeNull();
}

describe.each(SESSION_PLATFORMS)("dragging out a text box with the Text tool (%s)", platform => {
  const mount = (document: ChemDraftDocument = createPhase4Document("Drag out")) =>
    mountSessionHost({ document, platform });

  it("a 4-inch drag gives a box at the drag's corner whose wrap width is the dragged width", async () => {
    const host = await mount();
    try {
      const from = { x: 100, y: 120 };
      const to = { x: from.x + FOUR_INCHES, y: 170 };
      await drag(host, from, [{ x: 160, y: 140 }, to]);
      const box = onlyText(host);
      expect(box).toMatchObject({ x: from.x, y: from.y, width: FOUR_INCHES, text: "Text" });
      expect(box.style.textBoxSizingMode).toBe("fixed-width");
      // The new box is open for typing, its placeholder pending, as after a click.
      expect(editor(host)).not.toBeNull();
      expect(host.status()).toBe(INSERTED_STATUS);
      expect(host.captures.owner(MOUSE)).toBeUndefined();

      // It wraps at that width: a long line keeps the width and grows the box downward.
      const oneLineHeight = box.height;
      await type(host, LONG_TEXT);
      const typed = onlyText(host);
      expect(typed).toMatchObject({ x: from.x, y: from.y, width: FOUR_INCHES, text: LONG_TEXT });
      expect(typed.height).toBeGreaterThan(oneLineHeight * 1.5);

      // Placement, frame and typing are one Undo entry.
      await closeEditor(host);
      await host.historyStacks({ past: 1, future: 0 });
      await host.command("edit.undo");
      expect(texts(host)).toEqual([]);
      await host.command("edit.redo");
      expect(onlyText(host)).toMatchObject({ x: from.x, y: from.y, width: FOUR_INCHES, text: LONG_TEXT });
    } finally { await host.dispose(); }
  });

  it("a drag up and to the left places the box at the rectangle's top-left corner", async () => {
    const host = await mount();
    try {
      await drag(host, { x: 500, y: 300 }, [{ x: 400, y: 280 }, { x: 200, y: 250 }]);
      const box = onlyText(host);
      expect(box).toMatchObject({ x: 200, y: 250, width: 300 });
      expect(box.style.textBoxSizingMode).toBe("fixed-width");
      await closeEditor(host);
      await host.historyStacks({ past: 1, future: 0 });
    } finally { await host.dispose(); }
  });

  it("a plain click still places today's default box at the press", async () => {
    const host = await mount();
    try {
      const at = { x: 140, y: 160 };
      await drag(host, at, []);
      const box = onlyText(host);
      const expected = defaultBoxAt(at);
      expect(box).toMatchObject({ x: expected.x, y: expected.y, width: expected.width, height: expected.height, text: "Text" });
      expect(box.style.textBoxSizingMode).toBe("auto");
      expect(editor(host)).not.toBeNull();
      expect(host.status()).toBe(INSERTED_STATUS);
      await closeEditor(host);
      await host.historyStacks({ past: 1, future: 0 });
    } finally { await host.dispose(); }
  });

  it("a jitter below the drag threshold is a click: the default box", async () => {
    const host = await mount();
    try {
      const at = { x: 140, y: 160 };
      await drag(host, at, [{ x: 142, y: 161 }]);
      const expected = defaultBoxAt(at);
      expect(onlyText(host)).toMatchObject({ x: expected.x, y: expected.y, width: expected.width });
      expect(onlyText(host).style.textBoxSizingMode).toBe("auto");
    } finally { await host.dispose(); }
  });

  it("a bare press holds nothing: Undo works before the release, as after a click", async () => {
    const host = await mount();
    try {
      await host.command("tool.text");
      await host.pointer(host.page(), "pointerdown", { x: 140, y: 160 }, MOUSE);
      expect(texts(host)).toHaveLength(1);
      await closeEditor(host);
      await host.command("edit.undo");
      expect(texts(host)).toEqual([]);
      await host.pointerToOwner("pointerup", { x: 140, y: 160 }, MOUSE);
      expect(texts(host)).toEqual([]);
    } finally { await host.dispose(); }
  });

  it("typing while the drag is still held ends the drag there and keeps every typed character", async () => {
    const host = await mount();
    try {
      const from = { x: 100, y: 120 };
      await host.command("tool.text");
      await host.pointer(host.page(), "pointerdown", from, MOUSE);
      await host.pointerToOwner("pointermove", { x: from.x + FOUR_INCHES, y: 150 }, MOUSE);
      expect(onlyText(host).width).toBe(FOUR_INCHES);
      await type(host, "Hello");
      expect(onlyText(host)).toMatchObject({ text: "Hello", width: FOUR_INCHES });
      // Later moves, the release and a cancel write nothing over the typing.
      await host.pointerToOwner("pointermove", { x: from.x + 40, y: 150 }, MOUSE);
      expect(onlyText(host)).toMatchObject({ text: "Hello", width: FOUR_INCHES, x: from.x, y: from.y });
      await host.pointerToOwner("pointerup", { x: from.x + 40, y: 150 }, MOUSE);
      await host.flushFrames();
      expect(onlyText(host)).toMatchObject({ text: "Hello", width: FOUR_INCHES, x: from.x, y: from.y });
      expect(editor(host)?.value).toBe("Hello");
      await closeEditor(host);
      await host.historyStacks({ past: 1, future: 0 });
    } finally { await host.dispose(); }
  });

  it("a canceled drag leaves the default box, still one Undo entry", async () => {
    const host = await mount();
    try {
      const at = { x: 140, y: 160 };
      await host.command("tool.text");
      await host.pointer(host.page(), "pointerdown", at, MOUSE);
      await host.pointerToOwner("pointermove", { x: at.x + FOUR_INCHES, y: at.y + 30 }, MOUSE);
      expect(onlyText(host).width).toBe(FOUR_INCHES);
      await host.pointerToOwner("pointercancel", { x: at.x + FOUR_INCHES, y: at.y + 30 }, MOUSE);
      await host.flushFrames();
      const expected = defaultBoxAt(at);
      expect(onlyText(host)).toMatchObject({ x: expected.x, y: expected.y, width: expected.width });
      await closeEditor(host);
      await host.historyStacks({ past: 1, future: 0 });
    } finally { await host.dispose(); }
  });
});
