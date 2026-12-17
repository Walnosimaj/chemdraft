import { describe, expect, it } from "vitest";
import { createViewportState, resolveZoomAnchor, resolveZoomAnchorAxis, restingScrollAxis, restingView, restingViewport } from "./index";

describe("resolveZoomAnchorAxis", () => {
  it("scrolls by the whole shift when the scroll range allows it, leaving no translate", () => {
    expect(resolveZoomAnchorAxis({ focal: 700, target: 640, scroll: 100, maxScroll: 1000, translate: 0 }))
      .toEqual({ scroll: 160, translate: 0 });
  });
  it("puts what the scroll range cannot take into the translate", () => {
    // A centred page that cannot scroll at all: the translate carries the shift.
    expect(resolveZoomAnchorAxis({ focal: 568, target: 640, scroll: 0, maxScroll: 0, translate: 0 }))
      .toEqual({ scroll: 0, translate: 72 });
    expect(resolveZoomAnchorAxis({ focal: 700, target: 640, scroll: 0, maxScroll: 0, translate: 0 }))
      .toEqual({ scroll: 0, translate: -60 });
    // Part scroll, part translate at the far end of the range.
    expect(resolveZoomAnchorAxis({ focal: 900, target: 640, scroll: 50, maxScroll: 200, translate: 0 }))
      .toEqual({ scroll: 200, translate: -110 });
  });
  it("trades an earlier translate back for scroll once the range can take it", () => {
    expect(resolveZoomAnchorAxis({ focal: 640, target: 640, scroll: 0, maxScroll: 500, translate: -120 }))
      .toEqual({ scroll: 120, translate: 0 });
    expect(resolveZoomAnchorAxis({ focal: 640, target: 640, scroll: 0, maxScroll: 50, translate: -120 }))
      .toEqual({ scroll: 50, translate: -70 });
  });
  it("keeps the anchored point's client position exact: translate minus scroll moves by the shift", () => {
    for (const input of [
      { focal: 10, target: 990, scroll: 30, maxScroll: 40, translate: 12 },
      { focal: 990, target: 10, scroll: 30, maxScroll: 40, translate: -12 },
      { focal: 500, target: 500, scroll: 0, maxScroll: -20, translate: 0 }
    ]) {
      const next = resolveZoomAnchorAxis(input);
      expect(next.scroll).toBeGreaterThanOrEqual(0);
      expect(next.scroll).toBeLessThanOrEqual(Math.max(0, input.maxScroll));
      expect(next.translate - next.scroll - (input.translate - input.scroll)).toBeCloseTo(input.target - input.focal, 9);
    }
  });
  it("resolves both axes independently", () => {
    expect(resolveZoomAnchor({
      focal: { x: 568, y: 300 }, target: { x: 640, y: 250 }, scroll: { x: 0, y: 10 },
      maxScroll: { x: 0, y: 400 }, translate: { x: 0, y: 0 }
    })).toEqual({ scroll: { x: 0, y: 60 }, translate: { x: 72, y: 0 } });
  });
});

describe("restingViewport", () => {
  it("puts the page translate back at 0 and keeps everything else", () => {
    const viewport = { ...createViewportState({ scale: 2.4, scrollOriginX: 7 }), translateX: -310, translateY: 42 };
    expect(restingViewport(viewport)).toEqual({ ...viewport, translateX: 0, translateY: 0 });
    expect(viewport.translateX).toBe(-310);
  });
  it("returns the viewport itself when the translate is already 0", () => {
    const viewport = createViewportState({ scale: 3 });
    expect(restingViewport(viewport)).toBe(viewport);
  });
  it("survives the session file's JSON round trip at translate 0", () => {
    const saved = JSON.parse(JSON.stringify({ viewport: restingViewport({ ...createViewportState(), translateX: 55, translateY: -9 }) }));
    expect(saved.viewport).toMatchObject({ translateX: 0, translateY: 0 });
  });
});

describe("restingView", () => {
  // `.page-stage` puts the page's top 44px down the stage; the translate moves it by +translate and
  // the stage sits `offset` past the scroll origin, so the page's top in a canvas is offset + 44 +
  // translate - scroll.
  const top = (view: { viewport: { translateY: number }; scrollTop: number }, offset = 0) =>
    offset + 44 + view.viewport.translateY - view.scrollTop;

  it("moves the scroll with the translate it removes, so the page stays in view", () => {
    // A 264px page (25%) in a 700px canvas whose stage scrolls 0..480: at translateY 354.5 and
    // scroll 300 the page is at 98.5..362.5. Zeroing the translate alone put it at -256..8.
    const view = { viewport: { ...createViewportState({ scale: 0.25 }), translateY: 354.5 }, scrollLeft: 0, scrollTop: 300 };
    const rest = restingView(view, { maxScroll: { x: 0, y: 480 } });
    expect(rest.viewport).toMatchObject({ translateX: 0, translateY: 0, scale: 0.25 });
    expect(rest.scrollTop).toBe(0);
    expect(top(rest)).toBeGreaterThanOrEqual(0);
    expect(top(rest) + 264).toBeLessThanOrEqual(700);
  });
  it("keeps the page where it was on screen wherever the resting scroll range can, the stage's reach shift included", () => {
    // A negative translate: the stage moved down by its reach shift (256 = -44 - -300) and the canvas
    // scroll counts it.
    const view = { viewport: { ...createViewportState({ scale: 4 }), translateX: 0, translateY: -300 }, scrollLeft: 120, scrollTop: 900 };
    const rest = restingView(view, { offset: { x: 0, y: 256 }, maxScroll: { x: 2000, y: 4000 } });
    expect(rest.scrollTop).toBe(944);
    expect(top(rest)).toBe(top(view, 256));
    // An axis whose translate is already 0 keeps its scroll.
    expect(rest.scrollLeft).toBe(120);
  });
  it("clamps the scroll to the resting layout's range", () => {
    expect(restingScrollAxis(400, -500, 0, 480)).toBe(480);
    expect(restingScrollAxis(400, 500, 0, 480)).toBe(0);
    expect(restingScrollAxis(400, -50)).toBe(450);
  });
  it("returns the view itself when the translate is already 0", () => {
    const view = { viewport: createViewportState({ scale: 3 }), scrollLeft: 9999, scrollTop: -5 };
    expect(restingView(view, { maxScroll: { x: 10, y: 10 } })).toBe(view);
  });
});
