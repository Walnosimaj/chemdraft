import { describe, expect, it } from "vitest";
import { restingView, wheelDeltaToZoomFactor } from "@chemdraft/viewport-engine";
import { documentZoomCenterAnchor } from "./documentZoom";
import {
  applyDocumentZoomAnchorLayout, documentZoomAnchorLayout, documentZoomFitLayout, documentZoomFitTranslate, documentZoomPointerFocalPoint,
  documentZoomStageLayout
} from "./zoomAnchor";

// `.page-stage` in App.css: the page centred horizontally and at the top, inside 44px/68px/76px
// padding (76px top and 100px left with rulers), with a 900x1180 minimum. The board's translate
// moves the page and, when positive, extends the canvas's scrollable overflow; the browser clamps
// scroll to that overflow. A negative translate that would carry the page's left/top edge past the
// floor (0, or the 32px rulers) moves the whole stage right/down by the difference (its reach).
const PAGE = { width: 816, height: 1056 };
const CANVAS = { left: 40, top: 90 };

interface View { width: number; height: number; rulers?: boolean }
interface State { scale: number; scroll: { x: number; y: number }; translate: { x: number; y: number } }

function stage(view: View, scale: number, translate: { x: number; y: number }) {
  const pad = view.rulers ? { top: 76, left: 100, right: 68 } : { top: 44, left: 68, right: 68 };
  const floor = view.rulers ? 32 : 0;
  const width = PAGE.width * scale, height = PAGE.height * scale;
  const stageWidth = Math.max(view.width, 900, width + 136), stageHeight = Math.max(view.height, 1180, height + 120);
  const x = pad.left + (stageWidth - pad.left - pad.right - width) / 2, y = pad.top;
  return {
    width, height, x, y, stageWidth, stageHeight, floor,
    reachX: Math.max(0, floor - x - translate.x), reachY: Math.max(0, floor - y - translate.y)
  };
}
/** The page's edges in the canvas's scroll coordinates (what scrolling can bring into view). */
function pageExtent(view: View, state: State) {
  const s = stage(view, state.scale, state.translate);
  const left = s.reachX + s.x + state.translate.x, top = s.reachY + s.y + state.translate.y;
  return { left, top, right: left + s.width, bottom: top + s.height };
}
function maxScroll(view: View, state: State) {
  const s = stage(view, state.scale, state.translate), page = pageExtent(view, state);
  return {
    x: Math.max(0, Math.max(s.reachX + s.stageWidth, page.right) - view.width),
    y: Math.max(0, Math.max(s.reachY + s.stageHeight, page.bottom) - view.height)
  };
}
function pageRect(view: View, state: State) {
  const page = pageExtent(view, state);
  return {
    left: CANVAS.left + page.left - state.scroll.x, top: CANVAS.top + page.top - state.scroll.y,
    width: page.right - page.left, height: page.bottom - page.top
  };
}
const clamp = (value: number, max: number) => Math.min(Math.max(value, 0), max);

/** `.page-stage` as the fix-up sees it: its size, and the reach shift App.css gives the translate on it. */
function stageElement(view: View, scale: number, translate: { x: number; y: number }) {
  const style = new Map<string, string>([["--page-translate-x", `${translate.x}px`], ["--page-translate-y", `${translate.y}px`]]);
  const laidOut = () => stage(view, scale, {
    x: parseFloat(style.get("--page-translate-x")!), y: parseFloat(style.get("--page-translate-y")!)
  });
  return {
    get offsetWidth() { return laidOut().stageWidth; },
    get offsetHeight() { return laidOut().stageHeight; },
    get offsetLeft() { return laidOut().reachX; },
    get offsetTop() { return laidOut().reachY; },
    style: { setProperty: (name: string, value: string) => { style.set(name, value); } }
  };
}

/** One zoom through the app's sequence: re-layout, browser scroll clamp, then the anchor fix-up. */
function zoom(view: View, state: State, scale: number, target: { point: { x: number; y: number } } | "center",
  anchorClient: { x: number; y: number }): State {
  const before = pageRect(view, state);
  const pagePoint = { x: (anchorClient.x - before.left) / state.scale, y: (anchorClient.y - before.top) / state.scale };
  let next: State = { ...state, scale };
  const limit = maxScroll(view, next);
  next = { ...next, scroll: { x: clamp(next.scroll.x, limit.x), y: clamp(next.scroll.y, limit.y) } };
  const page = pageRect(view, next);
  const focal = { x: page.left + pagePoint.x * scale, y: page.top + pagePoint.y * scale };
  const canvas = {
    scrollLeft: next.scroll.x, scrollTop: next.scroll.y, clientWidth: view.width, clientHeight: view.height,
    scrollWidth: limit.x + view.width, scrollHeight: limit.y + view.height
  };
  const element = stageElement(view, scale, state.translate);
  const out = documentZoomAnchorLayout(canvas, element, page, focal,
    target === "center" ? { visible: { ...CANVAS, width: view.width, height: view.height } } : target,
    { translateX: state.translate.x, translateY: state.translate.y });
  // Unbounded here: whether the browser would keep it is checked below, against the new layout.
  const scroller = { scrollLeft: 0, scrollTop: 0 };
  applyDocumentZoomAnchorLayout(scroller, element, out);
  const applied: State = { scale, scroll: { x: scroller.scrollLeft, y: scroller.scrollTop }, translate: { x: out.translateX, y: out.translateY } };
  // The scroll asked for must be one the browser keeps as is.
  const allowed = maxScroll(view, applied);
  expect(applied.scroll.x).toBeGreaterThanOrEqual(-1e-9);
  expect(applied.scroll.y).toBeGreaterThanOrEqual(-1e-9);
  expect(applied.scroll.x).toBeLessThanOrEqual(allowed.x + 1e-9);
  expect(applied.scroll.y).toBeLessThanOrEqual(allowed.y + 1e-9);
  expectReachable(view, applied);
  return applied;
}

/**
 * Every part of the page can be scrolled to: its left/top edge at or past the floor (clear of the
 * rulers), its right/bottom edge inside the scroll range. And the reach shift only exists while part
 * of the page is out of view on that side, so it never adds a scrollbar with the page in full view.
 */
function expectReachable(view: View, state: State) {
  const s = stage(view, state.scale, state.translate), page = pageExtent(view, state), range = maxScroll(view, state);
  expect(page.left).toBeGreaterThanOrEqual(s.floor - 1e-9);
  expect(page.top).toBeGreaterThanOrEqual(s.floor - 1e-9);
  expect(page.right).toBeLessThanOrEqual(range.x + view.width + 1e-9);
  expect(page.bottom).toBeLessThanOrEqual(range.y + view.height + 1e-9);
  const rect = pageRect(view, state);
  if (s.reachX > 0) expect(rect.left).toBeLessThan(CANVAS.left + s.floor);
  if (s.reachY > 0) expect(rect.top).toBeLessThan(CANVAS.top + s.floor);
}

/** Client position of a page point (page pixels at 100%). */
function clientOf(view: View, state: State, point: { x: number; y: number }) {
  const page = pageRect(view, state);
  return { x: page.left + point.x * state.scale, y: page.top + point.y * state.scale };
}

const WHEEL_IN = wheelDeltaToZoomFactor(-100);
function sweep(from: number, to: number): number[] {
  const scales: number[] = [];
  let scale = from;
  const factor = to > from ? WHEEL_IN : 1 / WHEEL_IN;
  while (to > from ? scale * factor < to : scale * factor > to) scales.push(scale *= factor);
  scales.push(to);
  return scales;
}

// The page is narrower than the window through most of the range in the first view, exactly as wide
// as the stage allows at 100% in the second (816 + 136 = 952) and wider from about 45% in the third.
const VIEWS: Record<string, View> = {
  "narrower than": { width: 2400, height: 1600 },
  "equal to": { width: 952, height: 1176 },
  "wider than": { width: 500, height: 420 }
};
const POINTER_FRACTIONS = [0.03, 0.3, 0.5, 0.71, 0.97];

describe("wheel zoom keeps the page point under the pointer", () => {
  for (const [name, bare] of Object.entries(VIEWS)) for (const rulers of [false, true]) {
    const view = { ...bare, rulers };
    it(`over 25% → 400% → 25%, the page ${name} the window${rulers ? ", rulers shown" : ""}`, () => {
      for (const fx of POINTER_FRACTIONS) {
        for (const fy of POINTER_FRACTIONS) {
          const pointer = { x: CANVAS.left + view.width * fx, y: CANVAS.top + view.height * fy };
          for (const startScroll of ["start", "end"] as const) {
            let state: State = { scale: 0.25, scroll: { x: 0, y: 0 }, translate: { x: 0, y: 0 } };
            if (startScroll === "end") state = { ...state, scroll: maxScroll(view, state) };
            const start = pageRect(view, state);
            const point = { x: (pointer.x - start.left) / state.scale, y: (pointer.y - start.top) / state.scale };
            for (const scale of [...sweep(0.25, 4), ...sweep(4, 0.25)]) {
              state = zoom(view, state, scale, { point: pointer }, pointer);
              const at = clientOf(view, state, point);
              const label = `${name} ${fx},${fy} from ${startScroll} at ${(scale * 100).toFixed(1)}%`;
              expect(Math.abs(at.x - pointer.x), label).toBeLessThanOrEqual(0.5);
              expect(Math.abs(at.y - pointer.y), label).toBeLessThanOrEqual(0.5);
            }
          }
        }
      }
    });
  }

  it("holds the reported case: an atom at x 640 over 100% → 182% → 332% while the page is narrower", () => {
    const view = { width: 1600, height: 1000 };
    let state: State = { scale: 1, scroll: { x: 0, y: 0 }, translate: { x: 0, y: 0 } };
    const page = pageRect(view, state);
    const pointer = { x: 640, y: page.top + 300 };
    const atom = { x: (pointer.x - page.left), y: 300 };
    for (const scale of [1.82, 3.32]) {
      state = zoom(view, state, scale, { point: pointer }, pointer);
      expect(clientOf(view, state, atom).x).toBeCloseTo(640, 6);
      expect(clientOf(view, state, atom).y).toBeCloseTo(pointer.y, 6);
    }
  });

  it("leaves the translate at 0 while the page is wider than the window and scroll can carry the shift", () => {
    const view = VIEWS["wider than"]!;
    let state: State = { scale: 2, scroll: { x: 600, y: 900 }, translate: { x: 0, y: 0 } };
    const pointer = { x: CANVAS.left + 200, y: CANVAS.top + 150 };
    for (const scale of [2.5, 3, 2.2]) {
      state = zoom(view, state, scale, { point: pointer }, pointer);
      expect(state.translate).toEqual({ x: 0, y: 0 });
    }
  });

  it("returns an earlier translate to scroll once the page outgrows the window", () => {
    const view = { width: 1600, height: 1000 };
    let state: State = { scale: 0.5, scroll: { x: 0, y: 0 }, translate: { x: 0, y: 0 } };
    state = zoom(view, state, 0.25, { point: { x: CANVAS.left + 100, y: CANVAS.top + 100 } }, { x: CANVAS.left + 100, y: CANVAS.top + 100 });
    expect(state.translate.x).not.toBe(0);
    // Zoom in on the page's middle until the page is far wider than the window.
    const target = clientOf(view, state, { x: PAGE.width / 2, y: PAGE.height / 2 });
    for (const scale of sweep(0.25, 4)) state = zoom(view, state, scale, { point: target }, target);
    expect(state.translate.x).toBe(0);
  });
});

describe("every part of the page stays reachable by scrolling", () => {
  it("keeps the page's resting place: no reach at translate 0", () => {
    for (const view of [...Object.values(VIEWS), { width: 1600, height: 1000 }]) for (const rulers of [false, true]) {
      for (const scale of sweep(0.25, 4)) {
        expect(stage({ ...view, rulers }, scale, { x: 0, y: 0 })).toMatchObject({ reachX: 0, reachY: 0 });
      }
    }
  });

  for (const rulers of [false, true]) {
    it(`zooming in on the lower right of a small page${rulers ? ", rulers shown" : ""}`, () => {
      const view = { width: 2400, height: 1600, rulers };
      let state: State = { scale: 0.25, scroll: { x: 0, y: 0 }, translate: { x: 0, y: 0 } };
      const start = pageRect(view, state);
      const pointer = { x: start.left + start.width * 0.97, y: start.top + start.height * 0.97 };
      const point = { x: PAGE.width * 0.97, y: PAGE.height * 0.97 };
      const floor = rulers ? 32 : 0;
      let leastBareLeft = Infinity, leastBareTop = Infinity;
      for (const scale of sweep(0.25, 2.7)) {
        state = zoom(view, state, scale, { point: pointer }, pointer);
        expect(clientOf(view, state, point).x).toBeCloseTo(pointer.x, 6);
        expect(clientOf(view, state, point).y).toBeCloseTo(pointer.y, 6);
        // Where the page's edge would sit with no reach shift: the strip the old layout lost.
        const s = stage(view, scale, state.translate);
        leastBareLeft = Math.min(leastBareLeft, s.x + state.translate.x);
        leastBareTop = Math.min(leastBareTop, s.y + state.translate.y);
        // While the edge is still reachable on its own the layout is untouched: no extra scroll range.
        if (s.x + state.translate.x >= floor) expect(s.reachX).toBe(0);
        if (s.y + state.translate.y >= floor) expect(s.reachY).toBe(0);
      }
      expect(state.translate.x).toBeLessThan(0);
      expect(state.translate.y).toBeLessThan(0);
      expect(leastBareLeft).toBeLessThan(-500);
      expect(leastBareTop).toBeLessThan(-500);
      // Scrolled all the way back, the page's left and top edges are in view, clear of the rulers.
      const home: State = { ...state, scroll: { x: 0, y: 0 } };
      expect(pageRect(view, home).left).toBeCloseTo(CANVAS.left + floor, 6);
      expect(pageRect(view, home).top).toBeCloseTo(CANVAS.top + floor, 6);
      // And scrolled all the way on, the right and bottom edges.
      const end: State = { ...state, scroll: maxScroll(view, state) };
      expect(pageRect(view, end).left + pageRect(view, end).width).toBeLessThanOrEqual(CANVAS.left + view.width + 1e-9);
      expect(pageRect(view, end).top + pageRect(view, end).height).toBeLessThanOrEqual(CANVAS.top + view.height + 1e-9);
      // A zoom from the scrolled-back view still holds its anchor, and zooming back out to 25%
      // keeps it too: the translate is not reset when the page fits the window again.
      const near = { x: CANVAS.left + floor + 50, y: CANVAS.top + floor + 50 };
      const nearPoint = { x: (near.x - pageRect(view, home).left) / home.scale, y: (near.y - pageRect(view, home).top) / home.scale };
      state = home;
      for (const scale of [3.2, ...sweep(3.2, 0.25)]) {
        state = zoom(view, state, scale, { point: near }, near);
        expect(clientOf(view, state, nearPoint).x).toBeCloseTo(near.x, 6);
        expect(clientOf(view, state, nearPoint).y).toBeCloseTo(near.y, 6);
      }
    });
  }
});

describe("zoom about the visible centre (buttons, menu, typed values)", () => {
  const view = { width: 1000, height: 700 };
  const visible = { ...CANVAS, ...view };
  const center = { x: CANVAS.left + view.width / 2, y: CANVAS.top + view.height / 2 };

  it("anchors the visible centre when it is on the page", () => {
    const page = { left: CANVAS.left - 200, top: CANVAS.top - 300, width: 1632, height: 2112 };
    expect(documentZoomCenterAnchor(visible, page)).toEqual(center);
  });

  const pointAtCenter = (state: State) => {
    const page = pageRect(view, state);
    return { x: (center.x - page.left) / state.scale, y: (center.y - page.top) / state.scale };
  };

  it("typing 400% on a 25% page at the top of the view lands on the page's middle, not its bottom edge", () => {
    // A 25% page in its resting place: whole page visible, the view centre below it on the pasteboard.
    let state: State = { scale: 0.25, scroll: { x: 0, y: 0 }, translate: { x: 0, y: 0 } };
    const resting = pageRect(view, state);
    expect(center.y).toBeGreaterThan(resting.top + resting.height);
    state = zoom(view, state, 4, "center", documentZoomCenterAnchor(visible, resting));
    expect(pointAtCenter(state).x).toBeCloseTo(PAGE.width / 2, 6);
    expect(pointAtCenter(state).y).toBeCloseTo(PAGE.height / 2, 6);
  });

  it("uses the page's middle on an axis where none of the page is visible", () => {
    // Off to the right of the view horizontally; vertically the centre is on the page and stays.
    const page = { left: CANVAS.left + 2000, top: CANVAS.top + 100, width: 204, height: 264 };
    expect(documentZoomCenterAnchor(visible, page)).toEqual({ x: page.left + 102, y: center.y });
    // Above the centre and partly visible: the middle of its visible part.
    const above = { left: CANVAS.left + 300, top: CANVAS.top - 100, width: 204, height: 264 };
    expect(documentZoomCenterAnchor(visible, above)).toEqual({ x: center.x, y: CANVAS.top + 82 });
  });

  it("typing 25% from 100% puts the page back at its resting place, then 400% lands on its middle", () => {
    let state: State = { scale: 1, scroll: { x: 0, y: 0 }, translate: { x: 0, y: 0 } };
    state = zoom(view, state, 0.25, "center", documentZoomCenterAnchor(visible, pageRect(view, state)));
    // Scroll only, as before the pointer anchoring: a page that fits sits centred, at the top.
    expect(state).toEqual({ scale: 0.25, scroll: { x: 0, y: 0 }, translate: { x: 0, y: 0 } });
    const resting = pageRect(view, state);
    expect(resting.left + resting.width / 2).toBeCloseTo(center.x, 6);
    state = zoom(view, state, 4, "center", documentZoomCenterAnchor(visible, resting));
    expect(state.translate).toEqual({ x: 0, y: 0 });
    expect(pointAtCenter(state).x).toBeCloseTo(PAGE.width / 2, 6);
    expect(pointAtCenter(state).y).toBeCloseTo(PAGE.height / 2, 6);
  });

  it("keeps the visible centre's page point at the centre for typed values from a scrolled view, wherever scrolling can", () => {
    for (const percent of [25, 50, 75, 100, 200, 400]) {
      let state: State = { scale: 2, scroll: { x: 700, y: 1200 }, translate: { x: 0, y: 0 } };
      const page = pageRect(view, state);
      const anchor = documentZoomCenterAnchor(visible, page);
      expect(anchor).toEqual(center);
      const point = { x: (center.x - page.left) / 2, y: (center.y - page.top) / 2 };
      state = zoom(view, state, percent / 100, "center", anchor);
      expect(state.translate, `${percent}%`).toEqual({ x: 0, y: 0 });
      const at = clientOf(view, state, point), after = pageRect(view, state);
      // A page wider/taller than the view scrolls the point back to the centre; a page that fits
      // horizontally rests centred, and one that fits vertically keeps its middle in view.
      if (after.width > view.width) expect(Math.abs(at.x - center.x), `${percent}%`).toBeLessThanOrEqual(0.5);
      else expect(after.left + after.width / 2, `${percent}%`).toBeCloseTo(center.x, 6);
      if (after.height > view.height) expect(Math.abs(at.y - center.y), `${percent}%`).toBeLessThanOrEqual(0.5);
      else {
        expect(after.top + after.height / 2, `${percent}%`).toBeGreaterThanOrEqual(CANVAS.top);
        expect(after.top + after.height / 2, `${percent}%`).toBeLessThanOrEqual(CANVAS.top + view.height);
      }
    }
  });

  for (const rulers of [false, true]) {
    it(`takes a pointer zoom's translate back to 0 and re-centres a page that fits${rulers ? ", rulers shown" : ""}`, () => {
      const wide = { width: 1600, height: 1000, rulers };
      const wideVisible = rulers
        ? { left: CANVAS.left + 32, top: CANVAS.top + 32, width: wide.width - 32, height: wide.height - 32 }
        : { ...CANVAS, width: wide.width, height: wide.height };
      const corner = { x: CANVAS.left + 120, y: CANVAS.top + 110 };
      // Each centre command from an off-centre page: Zoom In, Zoom Out, a typed value, Actual Size
      // at the scale already shown.
      for (const [from, to] of [[0.25, 0.5], [0.5, 0.25], [0.25, 0.75], [1, 1]] as const) {
        let state: State = { scale: from * 1.6, scroll: { x: 0, y: 0 }, translate: { x: 0, y: 0 } };
        state = zoom(wide, state, from, { point: corner }, corner);
        expect(state.translate.x).not.toBe(0);
        state = zoom(wide, state, to, "center", documentZoomCenterAnchor(wideVisible, pageRect(wide, state)));
        const label = `${from} → ${to}`;
        expect(state.translate, label).toEqual({ x: 0, y: 0 });
        const page = pageRect(wide, state);
        expect(page.left + page.width / 2, label).toBeCloseTo(wideVisible.left + wideVisible.width / 2, 6);
        // Back at rest: no reach shift, so no scrollbar while the whole page is in view.
        expect(stage(wide, to, state.translate), label).toMatchObject({ reachX: 0, reachY: 0 });
        expect(maxScroll(wide, state).x, label).toBe(0);
      }
    });
  }
});

describe("documentZoomFitTranslate (window resize)", () => {
  const translate = { translateX: -240, translateY: 75 };
  it("sets the translate back to 0 on each axis where the page fits the visible area", () => {
    expect(documentZoomFitTranslate({ width: 400, height: 500 }, { width: 1000, height: 700 }, translate))
      .toEqual({ translateX: 0, translateY: 0 });
    expect(documentZoomFitTranslate({ width: 400, height: 900 }, { width: 1000, height: 700 }, translate))
      .toEqual({ translateX: 0, translateY: 75 });
    expect(documentZoomFitTranslate({ width: 1400, height: 500 }, { width: 1000, height: 700 }, translate))
      .toEqual({ translateX: -240, translateY: 0 });
  });
  it("keeps it where the page is larger than the visible area", () => {
    expect(documentZoomFitTranslate({ width: 1400, height: 900 }, { width: 1000, height: 700 }, translate)).toEqual(translate);
  });
});


describe("leaving a pointer zoom's translate: session save and window resize", () => {
  /** The canvas as the fix-up reads it, for a state laid out in `view`. */
  function canvasOf(view: View, state: State) {
    const s = stage(view, state.scale, state.translate), limit = maxScroll(view, state);
    return {
      scrollLeft: s.reachX + state.scroll.x, scrollTop: s.reachY + state.scroll.y,
      clientWidth: view.width, clientHeight: view.height, scrollWidth: limit.x + view.width, scrollHeight: limit.y + view.height
    };
  }
  /** The state after laying out `next` through applyDocumentZoomAnchorLayout. */
  function applied(view: View, state: State, next: { scrollLeft: number; scrollTop: number; translateX: number; translateY: number }): State {
    const element = stageElement(view, state.scale, state.translate), scroller = { scrollLeft: 0, scrollTop: 0 };
    applyDocumentZoomAnchorLayout(scroller, element, next);
    const translate = { x: next.translateX, y: next.translateY }, s = stage(view, state.scale, translate);
    return { scale: state.scale, translate, scroll: { x: scroller.scrollLeft - s.reachX, y: scroller.scrollTop - s.reachY } };
  }
  function expectInView(view: View, state: State) {
    const rect = pageRect(view, state);
    expect(rect.top).toBeGreaterThanOrEqual(CANVAS.top);
    expect(rect.top + rect.height).toBeLessThanOrEqual(CANVAS.top + view.height);
  }
  // A pointer zoom 100% -> 25% about y 650 from scroll 400 leaves translateY 354.5 at scroll 0;
  // scrolling to 300 then shows the whole 264px page at y 98.5..362.5.
  const view = { width: 1200, height: 700 };
  const zoomed: State = { scale: 0.25, scroll: { x: 0, y: 300 }, translate: { x: 0, y: 354.5 } };

  it("the reported state has the page in full view", () => {
    const after = zoom(view, { scale: 1, scroll: { x: 0, y: 400 }, translate: { x: 0, y: 0 } }, 0.25,
      { point: { x: CANVAS.left + 600, y: CANVAS.top + 650 } }, { x: CANVAS.left + 600, y: CANVAS.top + 650 });
    expect(after.translate.y).toBeCloseTo(354.5, 9);
    expect(pageRect(view, zoomed).top - CANVAS.top).toBeCloseTo(98.5, 9);
    expectInView(view, zoomed);
  });

  it("a saved view restores with the page at its resting place, in view", () => {
    const canvas = canvasOf(view, zoomed);
    const saved = restingView({ viewport: { translateX: zoomed.translate.x, translateY: zoomed.translate.y },
      scrollLeft: canvas.scrollLeft, scrollTop: canvas.scrollTop }, documentZoomStageLayout(canvas, stageElement(view, 0.25, zoomed.translate)));
    expect(saved).toEqual({ viewport: { translateX: 0, translateY: 0 }, scrollLeft: 0, scrollTop: 0 });
    const restored: State = { scale: 0.25, translate: { x: 0, y: 0 }, scroll: { x: saved.scrollLeft, y: saved.scrollTop } };
    expect(pageRect(view, restored).top - CANVAS.top).toBe(44);
    expectInView(view, restored);
  });

  it("the window growing from 700 to 710 clears the translate and moves the scroll with it", () => {
    const grown = { width: 1200, height: 710 };
    const next = documentZoomFitLayout(canvasOf(grown, zoomed), stageElement(grown, 0.25, zoomed.translate),
      pageRect(grown, zoomed), { width: grown.width, height: grown.height }, { translateX: 0, translateY: 354.5 });
    expect(next).toEqual({ scrollLeft: 0, scrollTop: 0, translateX: 0, translateY: 0 });
    const after = applied(grown, zoomed, next!);
    expect(pageRect(grown, after).top - CANVAS.top).toBe(44);
    expectInView(grown, after);
  });

  it("an axis whose page does not fit keeps its translate and its scroll", () => {
    // 816px wide at 100% in a 500px window: x keeps its translate (-200, so the stage has a reach
    // shift of 132) and its scroll. The page fits a 1100px height: y goes back to translate 0, and
    // its scroll moves with it, which here (resting range 0..80) keeps the page exactly where it was.
    const narrow = { width: 500, height: 1100 };
    const state: State = { scale: 1, scroll: { x: 300, y: 60 }, translate: { x: -200, y: 30 } };
    const canvas = canvasOf(narrow, state);
    expect(canvas.scrollLeft).toBe(432);
    const next = documentZoomFitLayout(canvas, stageElement(narrow, 1, state.translate), pageRect(narrow, state),
      { width: narrow.width, height: narrow.height }, { translateX: -200, translateY: 30 })!;
    expect(next).toEqual({ scrollLeft: 300, scrollTop: 30, translateX: -200, translateY: 0 });
    const after = applied(narrow, state, next);
    expect(canvasOf(narrow, after).scrollLeft).toBe(432);
    expect(pageRect(narrow, after)).toEqual(pageRect(narrow, state));
  });

  it("does nothing when no axis's translate changes", () => {
    const narrow = { width: 500, height: 600 };
    const state: State = { scale: 1, scroll: { x: 300, y: 100 }, translate: { x: -200, y: 80 } };
    expect(documentZoomFitLayout(canvasOf(narrow, state), stageElement(narrow, 1, state.translate), pageRect(narrow, state),
      { width: narrow.width, height: narrow.height }, { translateX: -200, translateY: 80 })).toBeUndefined();
  });
});


describe("documentZoomAnchorLayout without layout", () => {
  it("scrolls by the whole shift when nothing has a laid-out size", () => {
    const canvas = { scrollLeft: 180, scrollTop: 240, scrollWidth: 0, scrollHeight: 0, clientWidth: 1000, clientHeight: 700 };
    const page = { left: 0, top: 0, width: 816, height: 1056 };
    expect(documentZoomAnchorLayout(canvas, { offsetWidth: 0, offsetHeight: 0 }, page, { x: 900, y: 600 },
      { point: { x: 500, y: 350 } }, { translateX: 0, translateY: 0 }))
      .toEqual({ scrollLeft: 580, scrollTop: 490, translateX: 0, translateY: 0 });
  });
});

describe("documentZoomAnchorLayout with a DOMRect-shaped page", () => {
  // getBoundingClientRect returns a DOMRect, whose fields are prototype getters: an object spread
  // drops them. The centre path once spread it, scrolled to NaN, and the browser went to 0,0.
  class GetterRect {
    constructor(private readonly l: number, private readonly t: number, private readonly w: number, private readonly h: number) {}
    get left() { return this.l; } get top() { return this.t; } get width() { return this.w; } get height() { return this.h; }
  }
  it("a zoom about the visible centre scrolls by the same amount as for a plain rect", () => {
    const canvas = { scrollLeft: 0, scrollTop: 0, scrollWidth: 1768, scrollHeight: 2232, clientWidth: 1635, clientHeight: 925 };
    const stage = { offsetWidth: 1768, offsetHeight: 2232, offsetLeft: 0, offsetTop: 0 };
    const visible = { left: 0, top: 0, width: 1635, height: 925 };
    const focal = { x: 884, y: 896 };
    const plain = documentZoomAnchorLayout(canvas, stage, { left: 68, top: 44, width: 1632, height: 2112 }, focal, { visible },
      { translateX: 0, translateY: 0 });
    const fromGetters = documentZoomAnchorLayout(canvas, stage, new GetterRect(68, 44, 1632, 2112), focal, { visible },
      { translateX: 0, translateY: 0 });
    expect(plain).toEqual({ scrollLeft: 66.5, scrollTop: 433.5, translateX: 0, translateY: 0 });
    expect(fromGetters).toEqual(plain);
  });
});

describe("documentZoomPointerFocalPoint (zoom-wheel-residual-creep)", () => {
  const previous = { focalPagePoint: { x: 300, y: 200 }, clientPoint: { x: 700, y: 400 }, documentIdentity: 1 };
  it("keeps the previous notch's page point while the measured one is off only by scroll snapping", () => {
    // 0.9 client px at scale 2 is 0.45 page units.
    expect(documentZoomPointerFocalPoint({ x: 300.45, y: 199.6 }, { x: 700, y: 400 }, 1, 2, previous)).toBe(previous.focalPagePoint);
  });
  it("re-measures when the pointer moved, the document changed, or the page moved more than snapping can", () => {
    const measured = { x: 300.45, y: 199.6 };
    expect(documentZoomPointerFocalPoint(measured, { x: 701, y: 400 }, 1, 2, previous)).toBe(measured);
    expect(documentZoomPointerFocalPoint(measured, { x: 700, y: 400 }, 2, 2, previous)).toBe(measured);
    expect(documentZoomPointerFocalPoint(measured, { x: 700, y: 400 }, 1, 2, undefined)).toBe(measured);
    const scrolled = { x: 300, y: 210 }; // 20 client px at scale 2
    expect(documentZoomPointerFocalPoint(scrolled, { x: 700, y: 400 }, 1, 2, previous)).toBe(scrolled);
  });
});
