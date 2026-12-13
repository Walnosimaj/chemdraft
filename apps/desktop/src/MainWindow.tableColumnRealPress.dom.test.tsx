// @vitest-environment jsdom
// table-column-drag-no-hold-windows: a column edge pressed and dragged with every event a browser sends for a
// real mouse, in its order (pointerover, pointerenter up the tree, hover moves, pointerdown, compat mouse events
// only when the pointerdown was not canceled, gotpointercapture, captured moves, pointerup, lostpointercapture,
// click), all dispatched on the element a browser targets. The events are dispatched synchronously, as scripted
// input is. The press that ends an open table cell draft failed that way: the edge's pointerdown handler started
// the drag from the table its last render saw, and the table-change guard ended it when the commit rendered. A
// browser's trusted events get a microtask flush between listeners, so this is likely not what a real mouse hit;
// the real-mouse cause was the `[table]` guard in tableCellEditor.tsx (see the burst-moves test).
import { act } from "react";
import { describe, expect, it } from "vitest";
import type { TableObject } from "@chemdraft/chem-core";
import { HELD_GESTURE_UNDO_STATUS, mountSessionHost, sessionDriver, type SessionHost } from "./testSupport/sessionDrivers";

const PLATFORMS = ["macos", "windows"] as const;
const POINTER = 1;

function tableOf(host: SessionHost): TableObject {
  const table = host.document().pages[0].objects.find(object => object.type === "table");
  if (!table || table.type !== "table") throw new Error("Expected the table.");
  return table;
}

/** One event as a browser builds it: pointer events carry the pointer fields, compat mouse events do not. */
function fire(target: EventTarget, type: string, x: number, y: number, buttons: number,
  { bubbles = true, pointer = true, detail = 1 }: { bubbles?: boolean; pointer?: boolean; detail?: number } = {}): Event {
  const event = new MouseEvent(type, { bubbles, cancelable: true, composed: true, button: 0, buttons,
    clientX: x, clientY: y, detail });
  if (pointer) Object.defineProperties(event, { isPrimary: { value: true }, pointerId: { value: POINTER },
    pointerType: { value: "mouse" }, pressure: { value: buttons ? 0.5 : 0 } });
  target.dispatchEvent(event);
  return event;
}

/** What a real mouse sends when it moves onto `target` and rests there: boundary events, then a hover move. */
async function hoverOnto(target: Element, x: number, y: number) {
  await act(async () => {
    fire(target, "pointerover", x, y, 0);
    const chain: Element[] = [];
    for (let node: Element | null = target; node; node = node.parentElement) chain.unshift(node);
    for (const node of chain) fire(node, "pointerenter", x, y, 0, { bubbles: false });
    fire(target, "mouseover", x, y, 0, { pointer: false });
    for (const node of chain) fire(node, "mouseenter", x, y, 0, { bubbles: false, pointer: false });
    fire(target, "pointermove", x, y, 0);
    fire(target, "mousemove", x, y, 0, { pointer: false });
  });
}

/** A press as a browser delivers it; compat mousedown only when no pointerdown listener canceled it. */
async function press(host: SessionHost, target: Element, x: number, y: number, detail = 1) {
  let canceled = false;
  await act(async () => {
    canceled = fire(target, "pointerdown", x, y, 1, { detail }).defaultPrevented;
    if (!canceled) fire(target, "mousedown", x, y, 1, { pointer: false, detail });
  });
  // The browser sends gotpointercapture to the new owner before the next pointer event.
  const owner = host.captures.owner(POINTER);
  if (owner) await act(async () => { fire(owner, "gotpointercapture", x, y, 1); });
  return { canceled };
}

/** Moves while the button is held, sent where a browser sends them: the capture owner, else what is under it. */
async function dragTo(host: SessionHost, under: Element, x: number, y: number) {
  await act(async () => { fire(host.captures.owner(POINTER) ?? under, "pointermove", x, y, 1); });
  await host.flushFrames();
}

/** Release: pointerup and (uncanceled press only) mouseup at the owner, the implicit capture loss, then click. */
async function release(host: SessionHost, under: Element, x: number, y: number, canceled: boolean, detail = 1) {
  const owner = host.captures.owner(POINTER);
  const target = owner ?? under;
  await act(async () => {
    fire(target, "pointerup", x, y, 0, { detail });
    if (!canceled) fire(target, "mouseup", x, y, 0, { pointer: false, detail });
  });
  // pointerup ends the capture by itself; the browser says so with lostpointercapture, then sends click.
  if (owner && host.captures.owner(POINTER) === owner) await host.loseCapture(POINTER, owner);
  await act(async () => { fire(target, "click", x, y, 0, { pointer: false, detail }); });
  await host.flushFrames();
}

async function mount(platform: typeof PLATFORMS[number]) {
  const driver = sessionDriver("table-column-drag");
  return mountSessionHost({ document: driver.document(), platform, tool: driver.tool });
}

function resizer(host: SessionHost): HTMLElement {
  const element = host.container.querySelector<HTMLElement>(`[data-table-column-resizer="${tableOf(host).columns[0].id}"]`);
  if (!element) throw new Error("Expected the first column's resizer.");
  return element;
}

/** Opens the first body cell's editor with a real double-click and types into it, leaving the draft open. */
async function typeIntoCell(host: SessionHost, text: string): Promise<HTMLTextAreaElement> {
  const hit = host.container.querySelector("[data-table-hit-target]");
  if (!hit) throw new Error("Expected the table hit target.");
  const point = { x: 120, y: 130 };
  for (const detail of [1, 2]) {
    await hoverOnto(hit, point.x, point.y);
    const { canceled } = await press(host, hit, point.x, point.y, detail);
    await release(host, host.captures.owner(POINTER) ?? hit, point.x, point.y, canceled, detail);
  }
  await act(async () => { fire(hit, "dblclick", point.x, point.y, 0, { pointer: false, detail: 2 }); });
  const editor = host.container.querySelector<HTMLTextAreaElement>("[data-table-cell-editor] textarea");
  if (!editor) throw new Error("Expected the table cell editor.");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(editor, text);
    editor.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(host.status()).toBe("Editing table cell");
  host.separatePresses();
  return editor;
}

describe.each(PLATFORMS)("table column edge, real mouse event order (%s)", platform => {
  it("holds, previews and commits one Undo entry", async () => {
    const host = await mount(platform);
    try {
      const handle = resizer(host);
      expect(handle.style.left).toBe("97px");
      await hoverOnto(handle, 200, 100);
      const { canceled } = await press(host, handle, 200, 100);
      expect(canceled).toBe(true);
      expect(host.captures.owner(POINTER)).toBe(handle);
      await dragTo(host, handle, 210, 100);
      expect(resizer(host).style.left).toBe("107px");
      await dragTo(host, handle, 240, 100);
      expect(resizer(host).style.left).toBe("137px");
      expect(tableOf(host).columns[0].width).toEqual({ mode: "fixed", px: 100 });
      await host.command("edit.undo");
      expect(host.status()).toBe(HELD_GESTURE_UNDO_STATUS);
      await release(host, handle, 240, 100, canceled);
      expect(tableOf(host).columns[0].width).toEqual({ mode: "fixed", px: 140 });
      expect(host.status()).toBe("Resize column");
      await host.historyStacks({ past: 1, future: 0 });
      await host.command("edit.undo");
      expect(host.status()).toBe("Undid Resize column");
      expect(tableOf(host).columns[0].width).toEqual({ mode: "fixed", px: 100 });
    } finally { await host.dispose(); }
  });

  it("a press on the edge that ends a typed cell draft commits the draft, then holds, previews and commits the drag", async () => {
    const host = await mount(platform);
    try {
      await typeIntoCell(host, "42");
      const handle = resizer(host);
      await hoverOnto(handle, 200, 100);
      const { canceled } = await press(host, handle, 200, 100);
      // The draft is committed by the press, as before; the drag starts from the committed table.
      expect(host.container.querySelector("[data-table-cell-editor]")).toBeNull();
      expect(tableOf(host).rows[1].cells[0].text).toBe("42");
      expect(host.captures.owner(POINTER)).toBe(resizer(host));
      await dragTo(host, handle, 210, 100);
      expect(resizer(host).style.left).toBe("107px");
      await dragTo(host, handle, 240, 100);
      expect(resizer(host).style.left).toBe("137px");
      expect(tableOf(host).columns[0].width).toEqual({ mode: "fixed", px: 100 });
      // #680/#681: Undo and Redo are refused during the hold, and another pointer's press starts nothing.
      await host.command("edit.undo");
      expect(host.status()).toBe(HELD_GESTURE_UNDO_STATUS);
      await host.command("edit.redo");
      expect(host.status()).toBe(HELD_GESTURE_UNDO_STATUS);
      const before = host.document();
      await host.pointer(host.page(), "pointerdown", { x: 400, y: 300 }, 2);
      await host.pointer(host.page(), "pointerup", { x: 400, y: 300 }, 2);
      expect(host.document()).toBe(before);
      expect(resizer(host).style.left).toBe("137px");
      await release(host, handle, 240, 100, canceled);
      const committed = tableOf(host);
      expect(committed.columns[0].width).toEqual({ mode: "fixed", px: 140 });
      expect(committed.rows[1].cells[0].text).toBe("42");
      expect(host.status()).toBe("Resize column");
      // One entry for the cell, one for the column.
      await host.historyStacks({ past: 2, future: 0 });
      await host.command("edit.undo");
      expect(host.status()).toBe("Undid Resize column");
      expect(tableOf(host).columns[0].width).toEqual({ mode: "fixed", px: 100 });
      expect(tableOf(host).rows[1].cells[0].text).toBe("42");
    } finally { await host.dispose(); }
  });

  it("Escape cancels a hold that began by ending a typed cell draft", async () => {
    const host = await mount(platform);
    try {
      await typeIntoCell(host, "7");
      const handle = resizer(host);
      await hoverOnto(handle, 200, 100);
      const { canceled } = await press(host, handle, 200, 100);
      await dragTo(host, handle, 240, 100);
      expect(resizer(host).style.left).toBe("137px");
      await host.key("Escape");
      await host.flushFrames();
      expect(resizer(host).style.left).toBe("97px");
      await release(host, handle, 240, 100, canceled);
      expect(tableOf(host).columns[0].width).toEqual({ mode: "fixed", px: 100 });
      expect(tableOf(host).rows[1].cells[0].text).toBe("7");
      await host.historyStacks({ past: 1, future: 0 });
    } finally { await host.dispose(); }
  });
});
