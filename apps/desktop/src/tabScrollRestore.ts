// Re-applies a tab's restored canvas scroll after the new tab has been laid out and painted.
//
// tab-blank-after-palette-value (1.2.6, macOS): switching to a tab zoomed to 300% while a palette
// window held the keyboard left the canvas gray with one corner of page showing. The page's own
// scrollLeft/scrollTop were right (rulers and hit testing agreed with them); only the painted scroll
// position was wrong, and one wheel notch repainted it. WebKit's separate scrolling layer kept an
// old position, clamped to the previous tab's smaller content, because the page set the scroll in
// the same turn that the content grew. Writing an equal value again is a no-op for the engine, so
// this moves one pixel to a reachable neighbour in one frame and writes the saved position back in
// the next, which makes the engine move its layer. It runs on every platform (Linux uses WebKit too).
//
// Frames, each requested from the previous one:
//   1. the commit that installed the tab has been painted; nothing is written;
//   2. each scrollable axis moves one pixel (+1, or -1 where +1 is out of range);
//   3. the saved position is written back and `onRestored` runs (the rulers re-read the canvas).
// Before frames 2 and 3 the pass stops, leaving the scroll alone, if the target is gone, `isCurrent`
// says the tab or view changed, or the scroll is no longer the exact value this pass wrote last (the
// user scrolled, or a zoom or a gesture moved it).

export interface ScrollPosition {
  left: number;
  top: number;
}

/** The parts of the canvas element this pass reads and writes. */
export interface TabScrollTarget {
  scrollLeft: number;
  scrollTop: number;
  readonly scrollWidth: number;
  readonly scrollHeight: number;
  readonly clientWidth: number;
  readonly clientHeight: number;
  readonly isConnected: boolean;
}

/** requestAnimationFrame and cancelAnimationFrame, passed in so the pass can be tested without a browser. */
export interface AnimationFrameScheduler {
  request(callback: () => void): number;
  cancel(handle: number): void;
}

export interface TabScrollRepaintOptions {
  /** False once the active tab or its view changed; the pass then stops without writing. */
  isCurrent?: () => boolean;
  /** Runs after the saved position has been written back. */
  onRestored?: () => void;
}

/** The one-pixel neighbour of `value` within [0, max], or undefined when the axis cannot move. */
function neighbour(value: number, max: number): number | undefined {
  if (!(max >= 1)) return undefined;
  if (value + 1 <= max) return value + 1;
  if (value - 1 >= 0) return value - 1;
  return undefined;
}

/**
 * Schedules the repaint pass for a scroll position that has just been written to `target`. Returns a
 * cancel function (safe to call more than once). Schedules nothing when `saved` is 0,0 or the target
 * cannot scroll.
 */
export function scheduleTabScrollRepaint(
  target: TabScrollTarget,
  saved: ScrollPosition,
  frames: AnimationFrameScheduler,
  options: TabScrollRepaintOptions = {}
): () => void {
  const idle = () => {};
  if (saved.left === 0 && saved.top === 0) return idle;
  if (target.scrollWidth - target.clientWidth < 1 && target.scrollHeight - target.clientHeight < 1) return idle;
  // What the element reports for this pass's immediate write; anything else later means something else moved it.
  let last: ScrollPosition = { left: target.scrollLeft, top: target.scrollTop };
  let handle: number | undefined;
  let done = false;
  const stop = () => {
    if (handle !== undefined) frames.cancel(handle);
    handle = undefined;
    done = true;
  };
  const untouched = () => !done && target.isConnected && (options.isCurrent?.() ?? true)
    && target.scrollLeft === last.left && target.scrollTop === last.top;
  const write = (position: ScrollPosition) => {
    target.scrollLeft = position.left;
    target.scrollTop = position.top;
    last = { left: target.scrollLeft, top: target.scrollTop };
  };
  const next = (step: () => void) => {
    handle = frames.request(() => {
      handle = undefined;
      if (!untouched()) { stop(); return; }
      step();
    });
  };
  next(() => next(() => {
    const left = neighbour(last.left, target.scrollWidth - target.clientWidth);
    const top = neighbour(last.top, target.scrollHeight - target.clientHeight);
    if (left === undefined && top === undefined) { stop(); return; }
    write({ left: left ?? last.left, top: top ?? last.top });
    next(() => {
      write(saved);
      done = true;
      options.onRestored?.();
    });
  }));
  return stop;
}
