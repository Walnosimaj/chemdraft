// @vitest-environment jsdom
// table-column-drag-no-hold-windows, round 2: a column edge dragged with a real mouse, whose moves arrive in
// bursts (several per frame), while React renders on its own scheduler between frames as it does in a browser.
//
// The cause this pins down: each animation frame of the drag writes a new preview table and hands it to the
// main window, which renders it back to `TableColumnResizers` as its `table` prop. React commits that render in
// one scheduler task and yields to the browser right after the commit (it asks for a paint), so the component's
// passive `[table]` effect runs in a LATER task. When the next frame's callback runs in between (the main thread
// was busy long enough for a frame to come due, and the mouse kept moving, so a frame was pending), that callback
// has already written the next preview. The effect then sees the table the commit rendered, which is the drag's
// own earlier preview, neither the press's table nor the latest one. The guard used to accept only those two and
// ended the drag as if the document had changed under it: the moves after it went unhandled, the preview snapped
// back and the release committed nothing. The drag now records every preview it hands out in a set (`previews`),
// and the guard ignores any table in it. Scripted (DevTools) moves come far apart, so no frame is pending when
// the passive effect runs and the drag survives, which is what the Windows measurement showed.
//
// The test runs frames by hand and React outside `act`, on its real scheduler (setImmediate under Node), so that
// a frame runs between a preview's commit and its passive effects, exactly the interleaving above. What it does
// not prove: that WebView2's frame timing produces this interleaving on the measured machine; it proves the code
// ended the drag whenever it does, and no longer does.
import { act } from "react";
import { describe, expect, it } from "vitest";
import type { ChemDraftDocument, TableObject } from "@chemdraft/chem-core";
import { commitUserEditForTests } from "./testing/userEditCommit";
import { HELD_GESTURE_UNDO_STATUS, mountSessionHost, sessionDriver, type SessionHost } from "./testSupport/sessionDrivers";

const PLATFORMS = ["macos", "windows"] as const;
const POINTER = 1;

type ActGlobal = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
type FrameTarget = { requestAnimationFrame: typeof requestAnimationFrame; cancelAnimationFrame: typeof cancelAnimationFrame };

function tableOf(host: SessionHost): TableObject {
  const table = host.document().pages[0].objects.find(object => object.type === "table");
  if (!table || table.type !== "table") throw new Error("Expected the table.");
  return table;
}

function resizer(host: SessionHost): HTMLElement {
  const element = host.container.querySelector<HTMLElement>(`[data-table-column-resizer="${tableOf(host).columns[0].id}"]`);
  if (!element) throw new Error("Expected the first column's resizer.");
  return element;
}

function fire(target: EventTarget, type: string, x: number, y: number, buttons: number, pointer = true): Event {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, composed: true, button: 0, buttons,
    clientX: x, clientY: y, detail: 1 });
  if (pointer) Object.defineProperties(event, { isPrimary: { value: true }, pointerId: { value: POINTER },
    pointerType: { value: "mouse" }, pressure: { value: buttons ? 0.5 : 0 } });
  target.dispatchEvent(event);
  return event;
}

/** One turn of the event loop: React's scheduler task queued before it runs, and yields once it commits. */
const task = () => new Promise<void>(resolve => { setImmediate(resolve); });

/**
 * Runs `body` with React on its own scheduler (outside `act`) and animation frames under the test's control:
 * `frame()` runs the frame callbacks queued so far, as a browser does before it paints, and `slice()` gives React
 * one scheduler turn, in which it renders and commits but (having asked for a paint) leaves its passive effects
 * for a later turn. `settle()` lets every queued task run, as a pause in the mouse's movement does.
 */
async function withBrowserScheduling(host: SessionHost,
  body: (loop: { frame(): void; slice(): Promise<void>; settle(): Promise<void> }) => Promise<void>) {
  await host.flushFrames();
  const targets = [...new Set<object>([globalThis, window])] as unknown as FrameTarget[];
  const saved = targets.map(target => ({ target, request: target.requestAnimationFrame, cancel: target.cancelAnimationFrame }));
  const actGlobal = globalThis as ActGlobal;
  const savedAct = actGlobal.IS_REACT_ACT_ENVIRONMENT;
  const frames = new Map<number, FrameRequestCallback>();
  let next = 0;
  for (const target of targets) {
    target.requestAnimationFrame = (callback: FrameRequestCallback) => { next += 1; frames.set(next, callback); return next; };
    target.cancelAnimationFrame = (handle: number) => { frames.delete(handle); };
  }
  actGlobal.IS_REACT_ACT_ENVIRONMENT = false;
  const settle = async () => { for (let turn = 0; turn < 20; turn += 1) await task(); };
  try {
    await body({
      frame() {
        const pending = [...frames.values()];
        frames.clear();
        const now = performance.now();
        for (const callback of pending) callback(now);
      },
      // Two turns: the first lets React's microtask queue its scheduler task, the second runs after that task.
      async slice() { await task(); await task(); },
      settle
    });
    await settle();
  } finally {
    actGlobal.IS_REACT_ACT_ENVIRONMENT = savedAct;
    for (const { target, request, cancel } of saved) {
      target.requestAnimationFrame = request;
      target.cancelAnimationFrame = cancel;
    }
    // Anything still queued runs on the host's frames again.
    for (const callback of frames.values()) requestAnimationFrame(callback);
  }
}

describe.each(PLATFORMS)("table column edge, real mouse moves in bursts (%s)", platform => {
  it("holds through every burst, previews, and commits one Resize column at the final width", async () => {
    const driver = sessionDriver("table-column-drag");
    const host = await mountSessionHost({ document: driver.document(), platform, tool: driver.tool });
    try {
      const handle = resizer(host);
      expect(handle.style.left).toBe("97px");
      let canceled = false;
      await act(async () => {
        fire(handle, "pointerover", 200, 100, 0);
        fire(handle, "pointermove", 200, 100, 0);
        canceled = fire(handle, "pointerdown", 200, 100, 1).defaultPrevented;
      });
      expect(canceled).toBe(true);
      expect(host.captures.owner(POINTER)).toBe(handle);
      await act(async () => { fire(handle, "gotpointercapture", 200, 100, 1); });

      let x = 200;
      const handled: boolean[] = [];
      await withBrowserScheduling(host, async ({ frame, slice, settle }) => {
        // A real mouse: bursts of moves, several per frame, frames back to back while it moves, then a pause.
        for (const burst of [6, 6, 6]) {
          for (let frameIndex = 0; frameIndex < 4; frameIndex += 1) {
            for (let move = 0; move < burst; move += 1) {
              x += 1;
              handled.push(fire(host.captures.owner(POINTER) ?? handle, "pointermove", x, 100, 1).defaultPrevented);
            }
            frame();
            await slice();
          }
          frame();
          await settle();
          // The preview shows the latest width after every burst: the drag still holds.
          expect(resizer(host).style.left).toBe(`${97 + (x - 200)}px`);
        }
      });
      // Every move of the hold was handled by the drag; none fell through to the canvas.
      expect(handled.every(Boolean)).toBe(true);
      expect(tableOf(host).columns[0].width).toEqual({ mode: "fixed", px: 100 });
      // #680/#681: Undo is still refused while the column is held.
      await host.command("edit.undo");
      expect(host.status()).toBe(HELD_GESTURE_UNDO_STATUS);

      await act(async () => { fire(handle, "pointerup", x, 100, 0); });
      if (host.captures.owner(POINTER) === handle) await host.loseCapture(POINTER, handle);
      await act(async () => { fire(handle, "click", x, 100, 0, false); });
      await host.flushFrames();
      expect(tableOf(host).columns[0].width).toEqual({ mode: "fixed", px: 100 + (x - 200) });
      expect(host.status()).toBe("Resize column");
      await host.historyStacks({ past: 1, future: 0 });
      await host.command("edit.undo");
      expect(host.status()).toBe("Undid Resize column");
      expect(tableOf(host).columns[0].width).toEqual({ mode: "fixed", px: 100 });
    } finally { await host.dispose(); }
  });

  // table-column-guard-blind-during-preview: after several bursts of the drag's own previews (all ignored by the
  // guard), a write to the DOCUMENT's table that leaves the preview showing still ends the drag, on React's own
  // scheduler as in a browser: the preview clears, the release commits nothing, and the outside change survives.
  it("an outside write to the table after several bursts of previews ends the drag with nothing committed", async () => {
    const driver = sessionDriver("table-column-drag");
    const host = await mountSessionHost({ document: driver.document(), platform, tool: driver.tool });
    try {
      const handle = resizer(host);
      await act(async () => {
        fire(handle, "pointerover", 200, 100, 0);
        fire(handle, "pointermove", 200, 100, 0);
        fire(handle, "pointerdown", 200, 100, 1);
      });
      await act(async () => { fire(handle, "gotpointercapture", 200, 100, 1); });
      let x = 200;
      await withBrowserScheduling(host, async ({ frame, slice, settle }) => {
        for (const burst of [6, 6]) {
          for (let frameIndex = 0; frameIndex < 4; frameIndex += 1) {
            for (let move = 0; move < burst; move += 1) {
              x += 1;
              fire(host.captures.owner(POINTER) ?? handle, "pointermove", x, 100, 1);
            }
            frame();
            await slice();
          }
          frame();
          await settle();
          expect(resizer(host).style.left).toBe(`${97 + (x - 200)}px`);
        }
        const document: ChemDraftDocument = host.document();
        const written = { ...document, pages: document.pages.map((page, index) => index !== 0 ? page : { ...page,
          objects: page.objects.map(object => object.type !== "table" ? object : { ...object,
            columns: object.columns.map((column, columnIndex) => columnIndex !== 0 ? column
              : { ...column, width: { mode: "fixed" as const, px: 150 } }) }) }) };
        expect(commitUserEditForTests(written, "Outside resize")).toBe(true);
        await settle();
        // The drag ended: the window shows the document's table, and more moves preview nothing.
        expect(resizer(host).style.left).toBe("147px");
        for (let move = 0; move < 6; move += 1) {
          x += 1;
          fire(host.captures.owner(POINTER) ?? handle, "pointermove", x, 100, 1);
        }
        frame();
        await settle();
        expect(resizer(host).style.left).toBe("147px");
      });
      const landed = host.document();
      await act(async () => { fire(host.captures.owner(POINTER) ?? handle, "pointerup", x, 100, 0); });
      if (host.captures.owner(POINTER) === handle) await host.loseCapture(POINTER, handle);
      await act(async () => { fire(handle, "click", x, 100, 0, false); });
      await host.flushFrames();
      expect(host.document()).toBe(landed);
      expect(tableOf(host).columns[0].width).toEqual({ mode: "fixed", px: 150 });
      expect(host.status()).not.toBe("Resize column");
      await host.historyStacks({ past: 1, future: 0 });
    } finally { await host.dispose(); }
  });
});
