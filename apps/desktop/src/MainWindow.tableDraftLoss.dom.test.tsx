// @vitest-environment jsdom
// Text typed into an open table cell editor (its draft) is never silently lost, and is never committed in the
// middle of a held gesture that refuses other input:
// - table-draft-lost-pressing-graphic: a press on another object commits the draft; the press then works from the
//   committed document, so the text survives.
// - marquee-release-loses-table-draft: a bare marquee (pressed on blank paper, not moved) is held when Enter opens
//   a cell; its release keeps the typed text.
// - contextmenu-commits-table-draft-during-hold: during that hold a right-click from another pointer is refused like
//   its pointerdown is: no commit, no Undo entry, the editor stays open. Owner decision (round 2): right-click is
//   ignored while ANY canvas gesture is held, whoever sends it (the holder's own chord, a WebView2 pointer event).
// - lasso-release-loses-table-draft / eraser-sweep-loses-table-draft: a bare lasso or eraser held when Enter opens
//   a cell ends the draft through the same helper as the marquee, so the text is kept as its own Undo entry.
// Events are real pointer events through the mounted main window, as in MainWindow.tableColumnRealPress.
import { act } from "react";
import { describe, expect, it } from "vitest";
import { applyPatches, type ChemDraftDocument, type GraphicObject, type TableObject } from "@chemdraft/chem-core";
import { buildTableObject } from "@chemdraft/document-workflow-core";
import { createPhase4Document, insertNativeArtGraphicObject } from "./documentWorkflow";
import { HELD_GESTURE_UNDO_STATUS as HELD_GESTURE_EDIT_STATUS, mountSessionHost, type SessionHost } from "./testSupport/sessionDrivers";

const PLATFORMS = ["macos", "windows"] as const;
const MOUSE = 1;
const OTHER = 2;
const CELL = { x: 120, y: 130 };
const BLANK = { x: 600, y: 520 };

function tableDocument(): ChemDraftDocument {
  const ids = { next: 0 };
  const table = buildTableObject({ columns: [{ widthPx: 100 }, { widthPx: 110 }],
    rows: [["", ""], ["", ""]], style: { fontFamily: "Georgia", fontSizePx: 18 } },
  { id: "table-test", x: 80, y: 90, newId: prefix => `${prefix}-${++ids.next}` }).object;
  const doc = insertNativeArtGraphicObject(createPhase4Document("Table drafts"), { x: 450, y: 200 }, "tool.art.rect");
  return applyPatches(doc, [{ op: "addObject", pageId: doc.pages[0].id, object: table },
    { op: "setSelection", pageId: doc.pages[0].id, objectIds: [table.id] }]);
}

function tableOf(host: SessionHost): TableObject {
  const table = host.document().pages[0].objects.find(object => object.type === "table");
  if (!table || table.type !== "table") throw new Error("Expected the table.");
  return table;
}

function graphicOf(host: SessionHost): GraphicObject {
  const graphic = host.document().pages[0].objects.find(object => object.type === "graphic");
  if (!graphic || graphic.type !== "graphic") throw new Error("Expected the graphic.");
  return graphic;
}

function editor(host: SessionHost): HTMLTextAreaElement | null {
  return host.container.querySelector<HTMLTextAreaElement>("[data-table-cell-editor] textarea");
}

async function type(host: SessionHost, text: string) {
  const textarea = editor(host);
  if (!textarea) throw new Error("Expected the table cell editor.");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, text);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function hitTarget(host: SessionHost): Element {
  const hit = host.container.querySelector("[data-table-hit-target]");
  if (!hit) throw new Error("Expected the table hit target.");
  return hit;
}

/** Opens the first body cell with a real double-click and types into it, leaving the draft open. */
async function typeIntoCell(host: SessionHost, text: string) {
  const hit = hitTarget(host);
  for (const detail of [1, 2]) {
    await host.pointer(hit, "pointerdown", CELL, MOUSE, { detail });
    await host.pointerToOwner("pointerup", CELL, MOUSE, { detail });
  }
  await act(async () => {
    hit.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, detail: 2,
      clientX: CELL.x, clientY: CELL.y }));
  });
  await type(host, text);
  expect(host.status()).toBe("Editing table cell");
  host.separatePresses();
}

/** The text of the first column's cell in row `row`. */
function cellText(host: SessionHost, row: number): string {
  return tableOf(host).rows[row].cells[0].text;
}

/**
 * Holds a bare marquee on blank paper (pressed, not moved), opens the active cell with Enter and types. Enter opens
 * the table's default active cell, the header row's first cell.
 */
async function typeDuringBareMarquee(host: SessionHost, text: string, pressTool?: string) {
  if (pressTool) await host.command(pressTool);
  await host.pointer(host.page(), "pointerdown", BLANK, MOUSE);
  expect(host.captures.owner(MOUSE)).toBeDefined();
  // The cell editor shows with the selection tool only: a lasso or eraser press is held while the tool switches back.
  if (pressTool) await host.command("tool.select");
  await host.key("Enter");
  expect(host.status()).toBe("Editing table cell");
  const cell = host.container.querySelector("[data-table-cell-editor]");
  expect(cell?.getAttribute("data-row-id")).toBe(tableOf(host).rows[0].id);
  expect(cell?.getAttribute("data-column-id")).toBe(tableOf(host).columns[0].id);
  await type(host, text);
  expect(editor(host)?.value).toBe(text);
}

/**
 * A right-click with no pointerdown of its own: the holding pointer's chorded right button, or a macOS Ctrl-click.
 * `pointerId` set models WebView2, whose contextmenu is a pointer event; left out it is WebKit's plain mouse event.
 */
async function contextMenuOnly(host: SessionHost, target: Element, point: { x: number; y: number }, pointerId?: number) {
  await act(async () => {
    const menu = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, buttons: 3,
      clientX: point.x, clientY: point.y });
    if (pointerId !== undefined) Object.defineProperty(menu, "pointerId", { value: pointerId });
    target.dispatchEvent(menu);
  });
}

/** The draft is untouched: same document, nothing to undo, editor open with the text, no menu, the hold status. */
function expectRefusedMenu(host: SessionHost, before: ChemDraftDocument, text: string) {
  expect(host.document()).toBe(before);
  expect(cellText(host, 0)).toBe("");
  expect(editor(host)?.value).toBe(text);
  expect(host.canUndo()).toBe(false);
  expect(host.container.querySelector("[role='menu']")).toBeNull();
  expect(host.status()).toBe(HELD_GESTURE_EDIT_STATUS);
}

/** A right-click as a browser sends it from a second pointer: pointerdown (button 2), then contextmenu. */
async function rightClick(host: SessionHost, target: Element, point: { x: number; y: number }) {
  await act(async () => {
    const down = new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 2, buttons: 2,
      clientX: point.x, clientY: point.y });
    Object.defineProperties(down, { isPrimary: { value: false }, pointerId: { value: OTHER },
      pointerType: { value: "pen" } });
    target.dispatchEvent(down);
    target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, buttons: 2,
      clientX: point.x, clientY: point.y }));
  });
}

describe.each(PLATFORMS)("table cell drafts are never lost (%s)", platform => {
  const mount = () => mountSessionHost({ document: tableDocument(), platform });

  it("ordinary click outside: a press on blank paper commits the draft once", async () => {
    const host = await mount();
    try {
      await typeIntoCell(host, "Hello");
      await host.pointer(host.page(), "pointerdown", BLANK, MOUSE);
      await host.pointerToOwner("pointerup", BLANK, MOUSE);
      await host.flushFrames();
      expect(editor(host)).toBeNull();
      expect(cellText(host, 1)).toBe("Hello");
      await host.historyStacks({ past: 1, future: 0 });
      await host.command("edit.undo");
      expect(cellText(host, 1)).toBe("");
    } finally { await host.dispose(); }
  });

  it("table-draft-lost-pressing-graphic: pressing another graphic commits the draft and keeps it", async () => {
    const host = await mount();
    try {
      await typeIntoCell(host, "Hello");
      const graphic = graphicOf(host);
      const center = { x: graphic.x + graphic.width / 2, y: graphic.y + graphic.height / 2 };
      await host.pointer(host.objectElement(graphic.id), "pointerdown", center, MOUSE);
      await host.pointerToOwner("pointerup", center, MOUSE);
      await host.flushFrames();
      expect(editor(host)).toBeNull();
      expect(cellText(host, 1)).toBe("Hello");
      expect(host.document().selection.objectIds).toEqual([graphic.id]);
      // One entry for the text; the press only selected the graphic.
      await host.historyStacks({ past: 1, future: 0 });
      await host.command("edit.undo");
      expect(cellText(host, 1)).toBe("");
    } finally { await host.dispose(); }
  });

  it("marquee-release-loses-table-draft: releasing a held bare marquee keeps the typed text", async () => {
    const host = await mount();
    try {
      await typeDuringBareMarquee(host, "Hello");
      await host.pointerToOwner("pointerup", BLANK, MOUSE);
      await host.flushFrames();
      // The release ends the draft as a press on blank paper does: one labelled Undo entry, then no selection.
      expect(editor(host)).toBeNull();
      expect(cellText(host, 0)).toBe("Hello");
      expect(host.document().selection.objectIds).toEqual([]);
      await host.historyStacks({ past: 1, future: 0 });
      await host.command("edit.undo");
      expect(host.status()).toBe("Undid Edit cell");
      expect(cellText(host, 0)).toBe("");
    } finally { await host.dispose(); }
  });

  it("contextmenu-commits-table-draft-during-hold: another pointer's right-click during a hold is refused", async () => {
    const host = await mount();
    try {
      await typeDuringBareMarquee(host, "Hello");
      const before = host.document();
      await rightClick(host, hitTarget(host), CELL);
      expect(host.document()).toBe(before);
      expect(cellText(host, 0)).toBe("");
      expect(editor(host)?.value).toBe("Hello");
      expect(host.canUndo()).toBe(false);
      expect(host.container.querySelector("[role='menu']")).toBeNull();
      expect(host.status()).toBe(HELD_GESTURE_EDIT_STATUS);
      // The draft is still there for the held gesture's own release, which ends it once.
      await host.pointerToOwner("pointerup", BLANK, MOUSE);
      await host.flushFrames();
      expect(cellText(host, 0)).toBe("Hello");
      await host.historyStacks({ past: 1, future: 0 });
    } finally { await host.dispose(); }
  });

  it("lasso-release-loses-table-draft: releasing a held bare lasso keeps the typed text", async () => {
    const host = await mount();
    try {
      await typeDuringBareMarquee(host, "Hello", "tool.lasso");
      await host.pointerToOwner("pointerup", BLANK, MOUSE);
      await host.flushFrames();
      // As the marquee: one labelled Undo entry for the text, then the release clears the selection.
      expect(editor(host)).toBeNull();
      expect(cellText(host, 0)).toBe("Hello");
      expect(host.document().selection.objectIds).toEqual([]);
      await host.historyStacks({ past: 1, future: 0 });
      await host.command("edit.undo");
      expect(host.status()).toBe("Undid Edit cell");
      expect(cellText(host, 0)).toBe("");
    } finally { await host.dispose(); }
  });

  it("eraser-sweep-loses-table-draft: an eraser sweep over the table commits the draft before it erases", async () => {
    const host = await mount();
    try {
      await typeDuringBareMarquee(host, "Hello", "tool.eraser");
      // Back to the eraser, whose sweep is still held: the switch ends the draft (the editor shows with the
      // selection tool only), and the release erases with the text already its own Undo entry.
      await host.command("tool.eraser");
      expect(editor(host)).toBeNull();
      expect(cellText(host, 0)).toBe("Hello");
      // Sweep over the whole drawing, table included.
      await host.pointerToOwner("pointermove", { x: 400, y: 300 }, MOUSE);
      await host.flushFrames();
      await host.pointerToOwner("pointermove", { x: 40, y: 40 }, MOUSE);
      await host.flushFrames();
      await host.pointerToOwner("pointerup", { x: 40, y: 40 }, MOUSE);
      await host.flushFrames();
      expect(editor(host)).toBeNull();
      expect(host.document().pages[0].objects.some(object => object.type === "table")).toBe(false);
      // The text is its own Undo entry under the erase: undoing the erase brings the table back with it.
      await host.historyStacks({ past: 2, future: 0 });
      await host.command("edit.undo");
      expect(cellText(host, 0)).toBe("Hello");
      await host.command("edit.undo");
      expect(host.status()).toBe("Undid Edit cell");
      expect(cellText(host, 0)).toBe("");
    } finally { await host.dispose(); }
  });

  it("the holding pointer's own right-click during the hold is refused and commits nothing", async () => {
    const host = await mount();
    try {
      await typeDuringBareMarquee(host, "Hello");
      const before = host.document();
      await contextMenuOnly(host, hitTarget(host), CELL);
      expectRefusedMenu(host, before, "Hello");
      await host.pointerToOwner("pointerup", BLANK, MOUSE);
      await host.flushFrames();
      expect(cellText(host, 0)).toBe("Hello");
      await host.historyStacks({ past: 1, future: 0 });
    } finally { await host.dispose(); }
  });

  it("a contextmenu that is a pointer event (WebView2) during a hold is refused, whichever pointer it names", async () => {
    const host = await mount();
    try {
      await typeDuringBareMarquee(host, "Hello");
      const before = host.document();
      for (const pointerId of [MOUSE, OTHER]) {
        await contextMenuOnly(host, hitTarget(host), CELL, pointerId);
        expectRefusedMenu(host, before, "Hello");
      }
    } finally { await host.dispose(); }
  });

  it("after the hold is released, a right-click opens the menu normally", async () => {
    const host = await mount();
    try {
      await typeDuringBareMarquee(host, "Hello");
      await contextMenuOnly(host, hitTarget(host), CELL);
      expect(host.container.querySelector("[role='menu']")).toBeNull();
      await host.pointerToOwner("pointerup", BLANK, MOUSE);
      await host.flushFrames();
      expect(cellText(host, 0)).toBe("Hello");
      await contextMenuOnly(host, hitTarget(host), CELL, MOUSE);
      await host.flushFrames();
      expect(host.container.querySelector("[role='menu']")).not.toBeNull();
      expect(host.status()).not.toBe(HELD_GESTURE_EDIT_STATUS);
    } finally { await host.dispose(); }
  });
});
