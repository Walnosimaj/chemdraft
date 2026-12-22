// The repaint pass that re-applies a tab's restored scroll (tabScrollRestore.ts). These tests pin the order and
// values of the writes and when the pass stops. They cannot show the fault it works around: WebKit painting its
// scrolling layer at an old position while scrollLeft/scrollTop read right needs a real compositor.
import { describe, expect, it, vi } from "vitest";
import { scheduleTabScrollRepaint, type AnimationFrameScheduler, type ScrollPosition, type TabScrollTarget } from "./tabScrollRestore";

/** A canvas whose scroll clamps to its range like a browser's, recording every write. */
function canvas(size: { scrollWidth: number; scrollHeight: number; clientWidth?: number; clientHeight?: number }) {
  const clientWidth = size.clientWidth ?? 1085, clientHeight = size.clientHeight ?? 705;
  let left = 0, top = 0;
  const writes: Array<["left" | "top", number]> = [];
  const clamp = (value: number, max: number) => Math.round(Math.min(Math.max(value, 0), Math.max(0, max)));
  const target = {
    isConnected: true,
    scrollWidth: size.scrollWidth, scrollHeight: size.scrollHeight, clientWidth, clientHeight,
    get scrollLeft() { return left; },
    set scrollLeft(value: number) { left = clamp(value, size.scrollWidth - clientWidth); writes.push(["left", value]); },
    get scrollTop() { return top; },
    set scrollTop(value: number) { top = clamp(value, size.scrollHeight - clientHeight); writes.push(["top", value]); },
    /** A scroll that does not go through the setters' log: the user, a zoom or a gesture. */
    scrollBy(dx: number, dy: number) { left += dx; top += dy; }
  };
  return { target, writes };
}

function manualFrames() {
  let nextHandle = 1;
  const queue = new Map<number, () => void>();
  const scheduler: AnimationFrameScheduler = {
    request: callback => { const handle = nextHandle++; queue.set(handle, callback); return handle; },
    cancel: handle => { queue.delete(handle); }
  };
  /** Runs one animation frame: every callback requested before it started. */
  const frame = () => {
    const due = [...queue.entries()];
    queue.clear();
    for (const [, callback] of due) callback();
  };
  return { scheduler, frame, pending: () => queue.size };
}

/** Writes the saved scroll at once, as the layout effect does, then starts the pass. */
function start(target: TabScrollTarget, saved: ScrollPosition, frames: AnimationFrameScheduler,
  options?: Parameters<typeof scheduleTabScrollRepaint>[3]) {
  target.scrollLeft = saved.left;
  target.scrollTop = saved.top;
  return scheduleTabScrollRepaint(target, saved, frames, options);
}

/** The stage the rulers-on layout gives a US Letter page at a zoom (MainWindow.tabScrollAfterPalette.dom.test.tsx). */
const stageAt = (scale: number) => ({ scrollWidth: Math.max(1085, 816 * scale + 136 + 100), scrollHeight: Math.max(1180, 1056 * scale + 120 + 76) });

describe("scheduleTabScrollRepaint", () => {
  it("waits for the painted frame, moves one pixel in the next and writes the saved position back in the one after", () => {
    const { target, writes } = canvas(stageAt(3));
    const frames = manualFrames();
    const onRestored = vi.fn();
    start(target, { left: 900, top: 1200 }, frames.scheduler, { onRestored });
    writes.length = 0;
    frames.frame();
    expect(writes, "nothing is written in the frame that paints the switch").toEqual([]);
    frames.frame();
    expect(writes).toEqual([["left", 901], ["top", 1201]]);
    expect({ left: target.scrollLeft, top: target.scrollTop }).toEqual({ left: 901, top: 1201 });
    expect(onRestored).not.toHaveBeenCalled();
    frames.frame();
    expect(writes).toEqual([["left", 901], ["top", 1201], ["left", 900], ["top", 1200]]);
    expect({ left: target.scrollLeft, top: target.scrollTop }).toEqual({ left: 900, top: 1200 });
    expect(onRestored).toHaveBeenCalledTimes(1);
    expect(frames.pending(), "the pass is over").toBe(0);
  });

  it.each([1.25, 1.5, 2, 3, 4, 8])("ends exactly at the saved position at %sx, also at the far edges", scale => {
    const size = stageAt(scale);
    const maxLeft = size.scrollWidth - 1085, maxTop = size.scrollHeight - 705;
    for (const saved of [
      { left: Math.round(maxLeft / 2), top: Math.round(maxTop / 3) },
      { left: maxLeft, top: maxTop },
      { left: maxLeft, top: 0 },
      { left: 0, top: maxTop },
      { left: 1, top: 1 }
    ]) {
      const { target, writes } = canvas(size);
      const frames = manualFrames();
      start(target, saved, frames.scheduler);
      writes.length = 0;
      frames.frame(); frames.frame();
      const nudged = { left: target.scrollLeft, top: target.scrollTop };
      expect(nudged, `nudge from ${JSON.stringify(saved)}`).not.toEqual(saved);
      expect(Math.abs(nudged.left - saved.left)).toBeLessThanOrEqual(1);
      expect(Math.abs(nudged.top - saved.top)).toBeLessThanOrEqual(1);
      // Every write is reachable, so none is clamped.
      for (const [axis, value] of writes) expect(value, axis).toBe(axis === "left" ? nudged.left : nudged.top);
      if (saved.left === maxLeft) expect(nudged.left, "+1 is out of range at the right edge").toBe(maxLeft - 1);
      frames.frame();
      expect({ left: target.scrollLeft, top: target.scrollTop }).toEqual(saved);
    }
  });

  it("writes nothing for a saved position of 0,0", () => {
    const { target, writes } = canvas(stageAt(3));
    const frames = manualFrames();
    start(target, { left: 0, top: 0 }, frames.scheduler);
    writes.length = 0;
    expect(frames.pending()).toBe(0);
    frames.frame(); frames.frame(); frames.frame();
    expect(writes).toEqual([]);
  });

  it("writes nothing when the canvas cannot scroll", () => {
    const { target, writes } = canvas({ scrollWidth: 1085, scrollHeight: 705 });
    const frames = manualFrames();
    scheduleTabScrollRepaint(target, { left: 40, top: 40 }, frames.scheduler);
    expect(frames.pending()).toBe(0);
    frames.frame(); frames.frame(); frames.frame();
    expect(writes).toEqual([]);
  });

  it.each([
    ["before the nudge", 1],
    ["between the nudge and the restore", 2]
  ])("a user scroll %s wins", (_when, framesBefore) => {
    const { target, writes } = canvas(stageAt(3));
    const frames = manualFrames();
    const onRestored = vi.fn();
    start(target, { left: 900, top: 1200 }, frames.scheduler, { onRestored });
    for (let index = 0; index < framesBefore; index += 1) frames.frame();
    target.scrollBy(0, 40);
    const scrolled = { left: target.scrollLeft, top: target.scrollTop };
    writes.length = 0;
    frames.frame(); frames.frame(); frames.frame();
    expect(writes).toEqual([]);
    expect({ left: target.scrollLeft, top: target.scrollTop }).toEqual(scrolled);
    expect(onRestored).not.toHaveBeenCalled();
    expect(frames.pending()).toBe(0);
  });

  it("stops when the view changed, even with the same scroll values", () => {
    const { target, writes } = canvas(stageAt(3));
    const frames = manualFrames();
    let current = true;
    start(target, { left: 900, top: 1200 }, frames.scheduler, { isCurrent: () => current });
    writes.length = 0;
    frames.frame(); frames.frame();
    current = false;
    writes.length = 0;
    frames.frame();
    expect(writes).toEqual([]);
    expect(frames.pending()).toBe(0);
  });

  it("stops when the canvas is gone", () => {
    const { target, writes } = canvas(stageAt(3));
    const frames = manualFrames();
    start(target, { left: 900, top: 1200 }, frames.scheduler);
    writes.length = 0;
    frames.frame();
    target.isConnected = false;
    frames.frame(); frames.frame();
    expect(writes).toEqual([]);
  });

  it("a second switch between frames cancels the first: only the second tab's position is written", () => {
    const { target, writes } = canvas(stageAt(3));
    const frames = manualFrames();
    const cancelFirst = start(target, { left: 900, top: 1200 }, frames.scheduler);
    frames.frame(); frames.frame();
    // The next switch cancels the pass, then writes its own tab's scroll and starts its own.
    cancelFirst();
    writes.length = 0;
    start(target, { left: 300, top: 500 }, frames.scheduler);
    frames.frame(); frames.frame(); frames.frame(); frames.frame();
    expect(writes).toEqual([["left", 300], ["top", 500], ["left", 301], ["top", 501], ["left", 300], ["top", 500]]);
    expect({ left: target.scrollLeft, top: target.scrollTop }).toEqual({ left: 300, top: 500 });
  });

  it("cancelling (unmount) drops the pending frame and writes nothing more; cancelling twice is safe", () => {
    const { target, writes } = canvas(stageAt(3));
    const frames = manualFrames();
    const cancel = start(target, { left: 900, top: 1200 }, frames.scheduler);
    frames.frame();
    expect(frames.pending()).toBe(1);
    cancel(); cancel();
    expect(frames.pending()).toBe(0);
    writes.length = 0;
    frames.frame(); frames.frame();
    expect(writes).toEqual([]);
  });
});
