// @vitest-environment jsdom
// table-column-guard-blind-during-preview: a column edge drag that is showing a preview while something outside
// the drag writes the document's table (here the commit funnel, as an edit no gesture driver reaches; the same
// holds for an assistant or plugin write, an Undo through a route that is not refused, or a document replace).
// The drag's "did the table change?" guard used to read the table the window displays, which is the preview while
// one shows (`tableResizePreview ?? table` in MainWindow.tsx), so it never saw the document's table change: the
// drag went on, and its release committed a width computed from the stale table, overwriting the outside change.
// The guard now compares the DOCUMENT's table, by identity, with the press's table and the drag's own previews:
// the drag ends with nothing committed and the preview cleared, and the outside change survives.
import { act } from "react";
import { describe, expect, it } from "vitest";
import type { ChemDraftDocument, TableObject } from "@chemdraft/chem-core";
import { commitUserEditForTests } from "./testing/userEditCommit";
import { HELD_GESTURE_UNDO_STATUS, mountSessionHost, sessionDriver, type SessionHost } from "./testSupport/sessionDrivers";

const PLATFORMS = ["macos", "windows"] as const;
const POINTER = 1;

function tableOf(host: SessionHost): TableObject {
  const table = host.document().pages[0].objects.find(object => object.type === "table");
  if (!table || table.type !== "table") throw new Error("Expected the table.");
  return table;
}

/** The document with its table replaced by `edit(table)`: a new table object, as any outside write makes. */
function withTable(document: ChemDraftDocument, edit: (table: TableObject) => TableObject): ChemDraftDocument {
  return { ...document, pages: document.pages.map((page, index) => index !== 0 ? page : { ...page,
    objects: page.objects.map(object => object.type === "table" ? edit(object) : object) }) };
}

function fire(target: EventTarget, type: string, x: number, y: number, buttons: number,
  { bubbles = true, pointer = true }: { bubbles?: boolean; pointer?: boolean } = {}): Event {
  const event = new MouseEvent(type, { bubbles, cancelable: true, composed: true, button: 0, buttons,
    clientX: x, clientY: y, detail: 1 });
  if (pointer) Object.defineProperties(event, { isPrimary: { value: true }, pointerId: { value: POINTER },
    pointerType: { value: "mouse" }, pressure: { value: buttons ? 0.5 : 0 } });
  target.dispatchEvent(event);
  return event;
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

async function press(host: SessionHost, target: Element, x: number, y: number) {
  let canceled = false;
  await act(async () => {
    fire(target, "pointerover", x, y, 0);
    fire(target, "pointermove", x, y, 0);
    canceled = fire(target, "pointerdown", x, y, 1).defaultPrevented;
    if (!canceled) fire(target, "mousedown", x, y, 1, { pointer: false });
  });
  const owner = host.captures.owner(POINTER);
  if (owner) await act(async () => { fire(owner, "gotpointercapture", x, y, 1); });
  return { canceled };
}

async function dragTo(host: SessionHost, under: Element, x: number, y: number) {
  await act(async () => { fire(host.captures.owner(POINTER) ?? under, "pointermove", x, y, 1); });
  await host.flushFrames();
}

async function release(host: SessionHost, under: Element, x: number, y: number, canceled: boolean) {
  const owner = host.captures.owner(POINTER);
  const target = owner ?? under;
  await act(async () => {
    fire(target, "pointerup", x, y, 0);
    if (!canceled) fire(target, "mouseup", x, y, 0, { pointer: false });
  });
  if (owner && host.captures.owner(POINTER) === owner) await host.loseCapture(POINTER, owner);
  await act(async () => { fire(target, "click", x, y, 0, { pointer: false }); });
  await host.flushFrames();
}

describe.each(PLATFORMS)("table column edge, outside write during a held drag with a preview (%s)", platform => {
  it("ends the drag: nothing is committed on release and the outside change survives", async () => {
    const host = await mount(platform);
    try {
      const handle = resizer(host);
      expect(handle.style.left).toBe("97px");
      const { canceled } = await press(host, handle, 200, 100);
      expect(canceled).toBe(true);
      await dragTo(host, handle, 240, 100);
      expect(resizer(host).style.left).toBe("137px");
      expect(tableOf(host).columns[0].width).toEqual({ mode: "fixed", px: 100 });

      // An outside write replaces the document's table while the preview shows; it leaves the preview alone.
      const written = withTable(host.document(), table => ({ ...table, rows: table.rows.map((row, index) =>
        index !== 1 ? row : { ...row, cells: row.cells.map((cell, cellIndex) => cellIndex !== 0 ? cell : { ...cell, text: "outside" }) }) }));
      await act(async () => { expect(commitUserEditForTests(written, "Outside edit")).toBe(true); });
      await host.flushFrames();
      expect(tableOf(host).rows[1].cells[0].text).toBe("outside");
      // The drag ended: its preview is gone and the window shows the document's table again.
      expect(resizer(host).style.left).toBe("97px");

      // Further moves preview nothing, and the release commits nothing.
      await dragTo(host, handle, 260, 100);
      expect(resizer(host).style.left).toBe("97px");
      const landed = host.document();
      await release(host, handle, 260, 100, canceled);
      expect(host.document()).toBe(landed);
      expect(tableOf(host).columns[0].width).toEqual({ mode: "fixed", px: 100 });
      expect(tableOf(host).rows[1].cells[0].text).toBe("outside");
      expect(host.status()).not.toBe("Resize column");
      await host.historyStacks({ past: 1, future: 0 });
      await host.command("edit.undo");
      expect(host.status()).not.toBe(HELD_GESTURE_UNDO_STATUS);
      expect(tableOf(host).rows[1].cells[0].text).not.toBe("outside");
    } finally { await host.dispose(); }
  });

  it("an outside change after several previews still ends the drag", async () => {
    const host = await mount(platform);
    try {
      const handle = resizer(host);
      const { canceled } = await press(host, handle, 200, 100);
      // Several previews, each one handed out by the drag and rendered back to it.
      for (const [x, left] of [[205, "102px"], [215, "112px"], [225, "122px"], [240, "137px"]] as const) {
        await dragTo(host, handle, x, 100);
        expect(resizer(host).style.left).toBe(left);
      }
      // The outside write sets the same column, to a width the drag never previewed.
      const written = withTable(host.document(), table => ({ ...table, columns: table.columns.map((column, index) =>
        index !== 0 ? column : { ...column, width: { mode: "fixed", px: 150 } }) }));
      await act(async () => { expect(commitUserEditForTests(written, "Outside resize")).toBe(true); });
      await host.flushFrames();
      expect(tableOf(host).columns[0].width).toEqual({ mode: "fixed", px: 150 });
      expect(resizer(host).style.left).toBe("147px");
      await dragTo(host, handle, 280, 100);
      expect(resizer(host).style.left).toBe("147px");
      const landed = host.document();
      await release(host, handle, 280, 100, canceled);
      expect(host.document()).toBe(landed);
      expect(tableOf(host).columns[0].width).toEqual({ mode: "fixed", px: 150 });
      expect(host.status()).not.toBe("Resize column");
      await host.historyStacks({ past: 1, future: 0 });
    } finally { await host.dispose(); }
  });

  it("an outside write that lands in the same task as the release, before any render, is not overwritten", async () => {
    const host = await mount(platform);
    try {
      const handle = resizer(host);
      const { canceled } = await press(host, handle, 200, 100);
      await dragTo(host, handle, 220, 100);
      await dragTo(host, handle, 240, 100);
      expect(resizer(host).style.left).toBe("137px");
      const written = withTable(host.document(), table => ({ ...table, columns: table.columns.map((column, index) =>
        index !== 0 ? column : { ...column, width: { mode: "fixed", px: 150 } }) }));
      // No render runs between the write and the pointerup, so only the release's own read of the live document sees it.
      await act(async () => {
        expect(commitUserEditForTests(written, "Outside resize")).toBe(true);
        fire(host.captures.owner(POINTER) ?? handle, "pointerup", 240, 100, 0);
      });
      if (host.captures.owner(POINTER) === handle) await host.loseCapture(POINTER, handle);
      await act(async () => { fire(handle, "click", 240, 100, 0, { pointer: false }); });
      await host.flushFrames();
      expect(canceled).toBe(true);
      expect(tableOf(host).columns[0].width).toEqual({ mode: "fixed", px: 150 });
      expect(resizer(host).style.left).toBe("147px");
      expect(host.status()).not.toBe("Resize column");
      await host.historyStacks({ past: 1, future: 0 });
    } finally { await host.dispose(); }
  });

  it("after an outside write ends a drag, the next drag starts from the new table and commits", async () => {
    const host = await mount(platform);
    try {
      const handle = resizer(host);
      const first = await press(host, handle, 200, 100);
      await dragTo(host, handle, 230, 100);
      const written = withTable(host.document(), table => ({ ...table, columns: table.columns.map((column, index) =>
        index !== 0 ? column : { ...column, width: { mode: "fixed", px: 120 } }) }));
      await act(async () => { expect(commitUserEditForTests(written, "Outside resize")).toBe(true); });
      await host.flushFrames();
      await release(host, handle, 230, 100, first.canceled);
      expect(tableOf(host).columns[0].width).toEqual({ mode: "fixed", px: 120 });
      // A new press starts from the document's new table and commits normally.
      const next = resizer(host);
      expect(next.style.left).toBe("117px");
      const second = await press(host, next, 300, 100);
      await dragTo(host, next, 310, 100);
      expect(resizer(host).style.left).toBe("127px");
      await release(host, next, 310, 100, second.canceled);
      expect(tableOf(host).columns[0].width).toEqual({ mode: "fixed", px: 130 });
      expect(host.status()).toBe("Resize column");
      await host.historyStacks({ past: 2, future: 0 });
    } finally { await host.dispose(); }
  });
});
