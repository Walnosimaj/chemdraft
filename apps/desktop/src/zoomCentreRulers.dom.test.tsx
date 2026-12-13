// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MainWindow } from "./MainWindow";
import { createPhase4Document } from "./documentWorkflow";
import { MemoryStorage } from "./testSupport/memoryStorage";
import { DOM_COMMAND_EVENT } from "./window-manager";

/**
 * Centre zoom (toolbar buttons, the zoom menu's typed/preset values) with the rulers ON.
 *
 * Ledger bug zoom-wheel-residual-creep, second half: on Windows hands-on, toolbar and typed zoom
 * were reported to keep a point 16 CSS px left of and above the visible centre (half the 32px
 * ruler), at any scale. Every other zoom test mounts with the rulers off and hard-codes the
 * rulers-off stage padding (68/44), so this file models the rulers-on `.page-stage` geometry.
 *
 * jsdom has no layout engine, so the geometry is modelled, but from the real App.css: the stage's
 * padding, ruler floor, minimum width/height terms and the reach-shift `left`/`top` formulas are
 * parsed out of App.css below (a change there changes this model), and laid out the way a browser
 * lays them out with `* { box-sizing: border-box }` and `display: grid; justify-items: center;
 * align-items: start`:
 *   - the stage is max(100%, 900px, page + 136px) wide and max(100%, 1180px, page + 120px) tall,
 *     border-box, so its content box is that size less the padding (100 + 68 across, 76 + 76 down
 *     with the rulers on);
 *   - the page is centred in that content box while it fits, and starts at the content box's left
 *     edge (pad-left) when it does not (an `auto` grid track grows past the container and
 *     justify-content: normal keeps it at the start), so then it overflows the stage's right
 *     padding by up to 32px;
 *   - the page always starts at pad-top vertically;
 *   - the stage's `left`/`top` (reach shift) follow the App.css formulas, using the page's centred
 *     position as App.css assumes;
 *   - the canvas has `scrollbar-gutter: stable` (15px off the client width) and loses 15px of client
 *     height to a horizontal scrollbar while it overflows; scroll offsets clamp to the scroll range
 *     and snap to device pixels at `dpr`.
 * The visible centre is the centre of the canvas's client box less the 32px rulers on the top and
 * left, which is what a user sees as the middle of the drawing area.
 *
 * Result: this does NOT reproduce the 16px. With the rulers on, every toolbar and typed zoom keeps
 * the visible-centre page point to within one device pixel on both axes, in a 1600x1000 and a
 * 1100x720 canvas at DPR 1, 1.25 and 1.5, and the last test measures the zoom's fixed point at the
 * visible centre, not at the client-box centre 16px up and left of it (where the report puts it).
 * Run against a model whose visible centre ignores the rulers, all ten tests fail by 16px (4px per
 * step at 125%), so they would catch it.
 *
 * Why the stage geometry cannot cause it: the fix-up (MainWindow.tsx, the useLayoutEffect after
 * zoomCanvasAtClientPoint; zoomAnchor.ts documentZoomAnchorLayout) measures the page with
 * getBoundingClientRect once the new scale is laid out and scrolls by (focal - visible centre).
 * Where App.css puts the page therefore cannot move the anchor. Only the inset used for the visible
 * centre (documentZoom.ts documentZoomVisibleRect with RULER_THICKNESS 32, the same in the capture
 * and the target) or a scroll change after the layout effect can. The one App.css mismatch (an
 * overflowing page sits at pad-left = 100, not the 84 that the `left` formula assumes) matters only
 * for the reach shift under a negative pointer-zoom translate, never for a centre zoom, which sets
 * the translate to 0.
 */
vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("@scena/react-ruler", () => ({ default: () => <canvas /> }));
vi.mock("./window-manager", async original => ({
  ...await original<typeof import("./window-manager")>(),
  isDesktopRuntime: () => true,
  loadDocumentSession: async () => undefined,
  saveDocumentSession: vi.fn(async () => {}),
  loadToolsetLayoutState: async () => undefined,
  listToolsetWindowStates: async () => [],
  setToolbarsMenu: async () => {}
}));

/** The `.page-stage` numbers App.css gives, with the rulers off and on. */
function stageCss() {
  /** A clear failure, not a TypeError, when App.css no longer has what this model reads. */
  const missing = (what: string): never => {
    throw new Error(`App.css no longer has ${what}; update the .page-stage model in zoomCentreRulers.dom.test.tsx to match it`);
  };
  // Relative to the repository root, as PaletteWindow.syntheticHover.dom.test.tsx reads it (jsdom's
  // import.meta.url is not a file URL), so vitest has to start there.
  const cssPath = "apps/desktop/src/App.css";
  let css: string;
  try {
    css = readFileSync(cssPath, "utf8");
  } catch (error) {
    throw new Error(`Couldn't read ${cssPath} (${String(error)}); run vitest from the repository root`);
  }
  const found = (match: RegExpExecArray | null, what: string): RegExpExecArray => match ?? missing(what);
  const block = (selector: string) => {
    const start = css.indexOf(`\n${selector} {`);
    if (start < 0) missing(`a top-level "${selector} {" rule`);
    return css.slice(start, css.indexOf("\n}", start));
  };
  const px = (text: string, name: string): number | undefined => {
    const match = new RegExp(`${name}:\\s*(?:var\\(--ruler-thickness\\)|(-?[\\d.]+)px)`).exec(text);
    if (!match) return undefined;
    return match[1] === undefined ? ruler : Number(match[1]);
  };
  const ruler = Number(found(/--ruler-thickness:\s*([\d.]+)px/.exec(block(".canvas-region")), "--ruler-thickness in .canvas-region")[1]);
  const base = block(".page-stage"), on = block(".canvas-region.rulers-visible .page-stage");
  type Pads = { top: number; right: number; bottom: number; left: number; floor: number };
  const pads = (text: string, fallback?: Pads): Pads => {
    const pad = (name: string, key: keyof Pads) => px(text, name) ?? fallback?.[key] ?? missing(`${name} in .page-stage`);
    return {
      top: pad("--page-stage-pad-top", "top"),
      right: pad("--page-stage-pad-right", "right"),
      bottom: pad("--page-stage-pad-bottom", "bottom"),
      left: pad("--page-stage-pad-left", "left"),
      floor: pad("--page-stage-floor", "floor")
    };
  };
  const off = pads(base);
  const widthTerms = found(/--page-stage-width:\s*max\(100%,\s*([\d.]+)px,\s*calc\(\(var\(--page-layout-width\) \* var\(--page-scale\)\)\s*\+\s*([\d.]+)px\)\)/.exec(base),
    "the --page-stage-width max(100%, …px, calc(page width + …px)) in .page-stage");
  const heightTerms = found(/min-height:\s*max\(100%,\s*([\d.]+)px,\s*calc\(\(var\(--page-layout-height\) \* var\(--page-scale\)\)\s*\+\s*([\d.]+)px\)\)/.exec(base),
    "the min-height max(100%, …px, calc(page height + …px)) in .page-stage");
  // The reach-shift formulas this model implements; fail loudly if App.css changes them.
  expect(base.replace(/\s+/g, " ")).toContain("left: max(0px, calc(var(--page-stage-floor) - var(--page-translate-x, 0px) - (var(--page-stage-width) + var(--page-stage-pad-left) - var(--page-stage-pad-right) - (var(--page-layout-width) * var(--page-scale))) / 2));");
  expect(base.replace(/\s+/g, " ")).toContain("top: max(0px, calc(var(--page-stage-floor) - var(--page-stage-pad-top) - var(--page-translate-y, 0px)));");
  expect(base).toContain("justify-items: center");
  expect(base).toContain("align-items: start");
  expect(css).toMatch(/\n\* \{\s*box-sizing: border-box;/);
  return {
    ruler,
    minWidth: Number(widthTerms[1]), widthExtra: Number(widthTerms[2]),
    minHeight: Number(heightTerms[1]), heightExtra: Number(heightTerms[2]),
    off, on: pads(on, off)
  };
}

const CANVAS = { left: 140, top: 90 };
const SCROLLBAR = 15;

describe("centre zoom with the rulers on", () => {
  let container: HTMLDivElement, root: Root;
  const viewport = () => window.__CHEMDRAFT_AGENT__!.snapshot().viewport as { scale: number; translateX: number; translateY: number };
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("localStorage", new MemoryStorage());
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    vi.spyOn(window, "focus").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    window.history.replaceState(null, "", "/?agentBridge=1");
    container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount()); container.remove();
    vi.restoreAllMocks(); vi.unstubAllGlobals();
    window.history.replaceState(null, "", "/"); delete window.__CHEMDRAFT_AGENT__;
  });

  async function mount() {
    await act(async () => root.render(<MainWindow initialDocument={createPhase4Document("Start")} initialActiveToolCommandId="tool.select"
      initialPaletteMode="hidden" initialCrosshairsVisible={false} initialRulersVisible nativePalette />));
    for (let attempt = 0; attempt < 100 && window.__CHEMDRAFT_AGENT__?.snapshot().document.title !== "Start"; attempt += 1) {
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
    }
    expect(window.__CHEMDRAFT_AGENT__!.snapshot().document.title).toBe("Start");
  }

  /** Rulers-on `.page-stage` geometry from App.css (see the file comment). `size` is the canvas's border box. */
  function rulersOnGeometry(dpr: number, size: { width: number; height: number }) {
    const canvas = container.querySelector<HTMLElement>('[aria-label="Document workspace"]')!;
    const page = container.querySelector<HTMLElement>(".page")!;
    const stage = container.querySelector<HTMLElement>(".page-stage")!;
    expect(canvas.classList.contains("rulers-visible")).toBe(true);
    expect(container.querySelector(".document-rulers-overlay")).not.toBeNull();
    const rules = stageCss();
    const pad = rules.on;
    const css = (name: string) => parseFloat(stage.style.getPropertyValue(name)) || 0;
    const pageWidth = () => css("--page-layout-width") * css("--page-scale");
    const pageHeight = () => css("--page-layout-height") * css("--page-scale");
    const clientWidth = () => size.width - SCROLLBAR;
    const stageWidth = () => Math.max(clientWidth(), rules.minWidth, pageWidth() + rules.widthExtra);
    const contentWidth = () => stageWidth() - pad.left - pad.right;
    // Centred in the content box while it fits; at the track's start (pad-left) once it does not.
    const pageX = () => pad.left + Math.max(0, (contentWidth() - pageWidth()) / 2);
    const pageY = () => pad.top;
    const stageLeft = () => Math.max(0, pad.floor - css("--page-translate-x")
      - (stageWidth() + pad.left - pad.right - pageWidth()) / 2);
    const stageTop = () => Math.max(0, pad.floor - pad.top - css("--page-translate-y"));
    const scrollWidth = () => Math.max(clientWidth(), stageLeft() + stageWidth(), stageLeft() + pageX() + css("--page-translate-x") + pageWidth());
    const clientHeight = () => size.height - (scrollWidth() > clientWidth() ? SCROLLBAR : 0);
    const stageHeight = () => Math.max(clientHeight(), rules.minHeight, pageHeight() + rules.heightExtra);
    const scrollHeight = () => Math.max(clientHeight(), stageTop() + stageHeight(), stageTop() + pageY() + css("--page-translate-y") + pageHeight());
    const snap = (value: number, max: number) =>
      Number.isFinite(value) ? Math.round(Math.min(Math.max(value, 0), Math.max(0, max)) * dpr) / dpr : 0;
    let left = 0, top = 0;
    Object.defineProperties(canvas, {
      clientLeft: { value: 0 }, clientTop: { value: 0 }, clientWidth: { get: clientWidth }, clientHeight: { get: clientHeight },
      scrollWidth: { get: scrollWidth }, scrollHeight: { get: scrollHeight },
      scrollLeft: { get: () => left, set: (value: number) => { left = snap(value, scrollWidth() - clientWidth()); }, configurable: true },
      scrollTop: { get: () => top, set: (value: number) => { top = snap(value, scrollHeight() - clientHeight()); }, configurable: true }
    });
    Object.defineProperties(stage, {
      offsetWidth: { get: stageWidth }, offsetHeight: { get: stageHeight }, offsetLeft: { get: stageLeft }, offsetTop: { get: stageTop }
    });
    class Rect {
      constructor(private readonly l: number, private readonly t: number, private readonly w: number, private readonly h: number) {}
      get left() { return this.l; } get top() { return this.t; } get width() { return this.w; } get height() { return this.h; }
      get x() { return this.l; } get y() { return this.t; } get right() { return this.l + this.w; } get bottom() { return this.t + this.h; }
      toJSON() { return {}; }
    }
    canvas.getBoundingClientRect = () => new Rect(CANVAS.left, CANVAS.top, size.width, size.height) as unknown as DOMRect;
    page.getBoundingClientRect = () => new Rect(
      CANVAS.left + stageLeft() + pageX() + css("--page-translate-x") - left,
      CANVAS.top + stageTop() + pageY() + css("--page-translate-y") - top, pageWidth(), pageHeight()) as unknown as DOMRect;
    /** Middle of the drawing area: the client box less the rulers on the top and left. */
    const visibleCentre = () => ({
      x: CANVAS.left + rules.ruler + (clientWidth() - rules.ruler) / 2,
      y: CANVAS.top + rules.ruler + (clientHeight() - rules.ruler) / 2
    });
    /** Middle of the whole client box, rulers included: where a zoom without the ruler inset anchors. */
    const clientCentre = () => ({ x: CANVAS.left + clientWidth() / 2, y: CANVAS.top + clientHeight() / 2 });
    const pagePointAt = (client: { x: number; y: number }) => {
      const rect = page.getBoundingClientRect();
      return { x: (client.x - rect.left) / viewport().scale, y: (client.y - rect.top) / viewport().scale };
    };
    const clientAt = (point: { x: number; y: number }) => {
      const rect = page.getBoundingClientRect();
      return { x: rect.left + point.x * viewport().scale, y: rect.top + point.y * viewport().scale };
    };
    return { canvas, page, rules, visibleCentre, clientCentre, pagePointAt, clientAt };
  }

  const command = (commandId: string) =>
    act(async () => { window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } })); });

  /** Where `point` sits now, in CSS px from the visible centre. */
  function offsetFromCentre(geometry: ReturnType<typeof rulersOnGeometry>, point: { x: number; y: number }) {
    const at = geometry.clientAt(point), centre = geometry.visibleCentre();
    return { dx: at.x - centre.x, dy: at.y - centre.y };
  }
  /**
   * One centre zoom: the page point at the visible centre before it is at the visible centre after
   * it, to within one device pixel (the scroll snaps to device pixels). On an axis where the page
   * fits the drawing area the zoom centres the page instead, so there the page must be wholly in
   * view. Two documented exceptions, per axis: the visible centre was off the page before the zoom
   * (documentZoomCenterAnchor then anchors the middle of the page's visible part), or the scroll
   * ended at 0 or at its maximum (the point near a page edge cannot be scrolled to the centre).
   * Returns the offset so a caller can also bound the error carried across several zooms.
   */
  async function expectCentreZoom(geometry: ReturnType<typeof rulersOnGeometry>, commandId: string, dpr: number) {
    const centreBefore = geometry.visibleCentre(), pageBefore = geometry.page.getBoundingClientRect();
    const onPage = {
      x: centreBefore.x >= pageBefore.left && centreBefore.x <= pageBefore.right,
      y: centreBefore.y >= pageBefore.top && centreBefore.y <= pageBefore.bottom
    };
    const before = geometry.pagePointAt(centreBefore);
    await command(commandId);
    const c = geometry.canvas, edge = 1 / dpr + 1e-6;
    const clamped = {
      x: c.scrollLeft <= edge || c.scrollLeft >= c.scrollWidth - c.clientWidth - edge,
      y: c.scrollTop <= edge || c.scrollTop >= c.scrollHeight - c.clientHeight - edge
    };
    expect(viewport(), commandId).toMatchObject({ translateX: 0, translateY: 0 });
    const offset = offsetFromCentre(geometry, before);
    const rect = geometry.page.getBoundingClientRect();
    const canvas = geometry.canvas, ruler = geometry.rules.ruler, tolerance = 1 / dpr + 1e-6;
    const label = `${commandId} to ${viewport().scale * 100}%`;
    const axis = (delta: number, start: number, size: number, viewStart: number, viewSize: number, name: "x" | "y") => {
      if (!onPage[name] || clamped[name]) return;
      if (size <= viewSize) {
        expect(start, `${label} ${name}: fitting page in view`).toBeGreaterThanOrEqual(viewStart - tolerance);
        expect(start + size, `${label} ${name}: fitting page in view`).toBeLessThanOrEqual(viewStart + viewSize + tolerance);
      } else {
        expect(Math.abs(delta), `${label} d${name}=${delta}`).toBeLessThanOrEqual(tolerance);
      }
    };
    axis(offset.dx, rect.left, rect.width, CANVAS.left + ruler, canvas.clientWidth - ruler, "x");
    axis(offset.dy, rect.top, rect.height, CANVAS.top + ruler, canvas.clientHeight - ruler, "y");
    return offset;
  }

  it("models App.css: rulers-off padding is 68/44, rulers-on 100/76 with a 32px floor, and the resting page centres on the visible centre", async () => {
    await mount();
    const geometry = rulersOnGeometry(1, { width: 1600, height: 1000 });
    expect(geometry.rules.off).toMatchObject({ top: 44, right: 68, bottom: 76, left: 68, floor: 0 });
    expect(geometry.rules.on).toMatchObject({ top: 76, right: 68, bottom: 76, left: 100, floor: 32 });
    expect(geometry.rules).toMatchObject({ ruler: 32, minWidth: 900, widthExtra: 136, minHeight: 1180, heightExtra: 120 });
    expect(viewport()).toMatchObject({ scale: 1, translateX: 0, translateY: 0 });
    // The extra 32px of left padding moves the fitting page 16px right, onto the visible centre
    // (which is 16px right of the client box's centre because of the 32px vertical ruler).
    const rect = geometry.page.getBoundingClientRect();
    expect(rect.left + rect.width / 2).toBeCloseTo(geometry.visibleCentre().x, 9);
    expect(geometry.visibleCentre().x - geometry.clientCentre().x).toBe(16);
    expect(rect.top - CANVAS.top).toBe(76);
  }, 30_000);

  // A large window (the page fits across at 100-150%) and a small Windows-like one (the page
  // overflows across from 125%, so it sits at pad-left and overflows the stage's right padding).
  const sizes = [{ width: 1600, height: 1000 }, { width: 1100, height: 720 }];
  for (const size of sizes) {
    for (const dpr of [1, 1.25, 1.5]) {
      it(`toolbar zoom 100 -> 125 -> 150 -> 200 -> 300 -> 400 and back keeps the visible-centre page point (${size.width}x${size.height}, dpr ${dpr})`, async () => {
        await mount();
        const geometry = rulersOnGeometry(dpr, size);
        const start = geometry.pagePointAt(geometry.visibleCentre());
        for (const expected of [1.25, 1.5, 2, 3, 4]) {
          await expectCentreZoom(geometry, "view.zoomIn", dpr);
          expect(viewport().scale).toBeCloseTo(expected, 9);
          // Across all the zooms, the snapping error carried from step to step stays at a couple
          // of pixels (the first half of the ledger bug); it is nowhere near 16px.
          const carried = offsetFromCentre(geometry, start);
          expect(Math.hypot(carried.dx, carried.dy), `carried to ${expected * 100}%`).toBeLessThan(3);
        }
        expect(geometry.canvas.scrollLeft).toBeGreaterThan(0);
        expect(geometry.canvas.scrollTop).toBeGreaterThan(0);
        for (const expected of [3, 2, 1.5, 1.25]) {
          await expectCentreZoom(geometry, "view.zoomOut", dpr);
          expect(viewport().scale).toBeCloseTo(expected, 9);
        }
      }, 30_000);
    }

    it(`typed zoom 100 -> 200 -> 400 -> 75 -> 400 -> 50 -> 200 keeps the visible-centre page point (${size.width}x${size.height})`, async () => {
      await mount();
      const dpr = 1.25;
      const geometry = rulersOnGeometry(dpr, size);
      for (const percent of [200, 400, 75, 400, 50, 200]) {
        await expectCentreZoom(geometry, `view.zoomPercent.${percent}`, dpr);
        expect(viewport().scale).toBe(percent / 100);
      }
    }, 30_000);
  }

  /**
   * The report says the zoom's fixed point is 16px left of and above the visible centre, i.e. at
   * the centre of the canvas's client box with the rulers counted in. A centre zoom maps client x
   * to r * x + b (r the scale ratio); its fixed point is b / (1 - r) and is measured here from the
   * page's left/top edge before and after each zoom, mid-page so no scroll clamp applies.
   */
  it("the centre zoom's fixed point is the visible centre, not the client-box centre 16px up and left of it", async () => {
    await mount();
    const dpr = 1;
    const geometry = rulersOnGeometry(dpr, { width: 1100, height: 720 });
    await command("view.zoomPercent.200");
    // Mid-page at 200%, far from every scroll limit.
    await act(async () => { geometry.canvas.scrollLeft = 500; geometry.canvas.scrollTop = 700; });
    for (const commandId of ["view.zoomIn", "view.zoomPercent.400", "view.zoomOut", "view.zoomPercent.200", "view.zoomOut"]) {
      const before = geometry.page.getBoundingClientRect(), fromScale = viewport().scale;
      await command(commandId);
      const after = geometry.page.getBoundingClientRect(), ratio = viewport().scale / fromScale;
      const fixed = { x: (after.left - ratio * before.left) / (1 - ratio), y: (after.top - ratio * before.top) / (1 - ratio) };
      const centre = geometry.visibleCentre(), client = geometry.clientCentre();
      expect({ dx: client.x - centre.x, dy: client.y - centre.y }).toEqual({ dx: -16, dy: -16 });
      // Snapping moves the page by at most half a pixel, which moves the fixed point by that over |1 - r|.
      const tolerance = 0.5 / dpr / Math.abs(1 - ratio) + 1e-6;
      expect(Math.abs(fixed.x - centre.x), `${commandId} fixed x - visible centre`).toBeLessThanOrEqual(tolerance);
      expect(Math.abs(fixed.y - centre.y), `${commandId} fixed y - visible centre`).toBeLessThanOrEqual(tolerance);
    }
  }, 30_000);
});
