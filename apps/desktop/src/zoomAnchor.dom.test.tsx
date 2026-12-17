// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createViewportState } from "@chemdraft/viewport-engine";
import { MainWindow } from "./MainWindow";
import { createPhase4Document } from "./documentWorkflow";
import { buildDocumentSessionEnvelope, createDocumentSessionSource, DOCUMENT_SESSION_SAVE_DEBOUNCE_MS } from "./documentSession";
import { MemoryStorage } from "./testSupport/memoryStorage";
import { DOM_COMMAND_EVENT } from "./window-manager";

/**
 * The page translate holds a pointer zoom's anchor (Cmd/Ctrl+wheel, pinch) and nothing else: a
 * zoom about the visible centre sets it back to 0 and the page returns to its resting place, a
 * window resize does the same on each axis where the page fits, and the session file never stores
 * or restores an off-centre page.
 */
const native = vi.hoisted(() => ({ session: undefined as unknown, saveSession: vi.fn<(value: unknown) => Promise<void>>() }));
vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("@scena/react-ruler", () => ({ default: () => <canvas /> }));
vi.mock("./window-manager", async original => ({
  ...await original<typeof import("./window-manager")>(),
  isDesktopRuntime: () => true,
  loadDocumentSession: async () => native.session,
  saveDocumentSession: native.saveSession,
  loadToolsetLayoutState: async () => undefined,
  listToolsetWindowStates: async () => [],
  setToolbarsMenu: async () => {}
}));

const CANVAS = { left: 140, top: 90, width: 1600, height: 1000 };

describe("page translate after zooms, resizes and session restore", () => {
  let container: HTMLDivElement, root: Root;
  const snapshot = () => window.__CHEMDRAFT_AGENT__!.snapshot();
  const viewport = () => snapshot().viewport as { scale: number; translateX: number; translateY: number };
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("localStorage", new MemoryStorage());
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    vi.spyOn(window, "focus").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    native.session = undefined; native.saveSession.mockReset(); native.saveSession.mockResolvedValue();
    window.history.replaceState(null, "", "/?agentBridge=1");
    container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount()); container.remove();
    vi.restoreAllMocks(); vi.unstubAllGlobals();
    window.history.replaceState(null, "", "/"); delete window.__CHEMDRAFT_AGENT__;
  });

  async function mount(title: string) {
    await act(async () => root.render(<MainWindow initialDocument={createPhase4Document("Start")} initialActiveToolCommandId="tool.select"
      initialPaletteMode="hidden" initialCrosshairsVisible={false} initialRulersVisible={false} nativePalette />));
    for (let attempt = 0; attempt < 100 && snapshot().document.title !== title; attempt += 1) {
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
    }
    expect(snapshot().document.title).toBe(title);
  }

  /** The `.page-stage` geometry jsdom lacks: centred page, 68px side and 44px top padding. */
  function geometry() {
    const canvas = container.querySelector<HTMLElement>('[aria-label="Document workspace"]')!;
    const page = container.querySelector<HTMLElement>(".page")!;
    const stage = container.querySelector<HTMLElement>(".page-stage")!;
    const scale = () => Number(stage.style.getPropertyValue("--page-scale"));
    const stageWidth = () => Math.max(CANVAS.width, 900, 816 * scale() + 136);
    const rect = (left: number, top: number, width: number, height: number) =>
      ({ left, top, width, height, x: left, y: top, right: left + width, bottom: top + height, toJSON: () => ({}) });
    Object.defineProperties(canvas, {
      clientLeft: { value: 0 }, clientTop: { value: 0 }, clientWidth: { value: CANVAS.width }, clientHeight: { value: CANVAS.height }
    });
    Object.defineProperties(stage, {
      offsetWidth: { get: stageWidth }, offsetHeight: { get: () => Math.max(CANVAS.height, 1180, 1056 * scale() + 120) },
      offsetLeft: { value: 0 }, offsetTop: { value: 0 }
    });
    canvas.getBoundingClientRect = () => rect(CANVAS.left, CANVAS.top, CANVAS.width, CANVAS.height);
    page.getBoundingClientRect = () => {
      const width = 816 * scale(), height = 1056 * scale();
      const tx = parseFloat(stage.style.getPropertyValue("--page-translate-x")) || 0;
      const ty = parseFloat(stage.style.getPropertyValue("--page-translate-y")) || 0;
      return rect(CANVAS.left + 68 + (stageWidth() - 136 - width) / 2 - canvas.scrollLeft + tx,
        CANVAS.top + 44 - canvas.scrollTop + ty, width, height);
    };
    canvas.scrollLeft = 0; canvas.scrollTop = 0;
    return { canvas, page };
  }

  /**
   * Browser-like `.page-stage` geometry (App.css): the page rect is a DOMRect-shaped object whose
   * fields are prototype getters, as the app gets from getBoundingClientRect (an object spread
   * drops them); a horizontal scrollbar takes 15px from the client height when the stage
   * overflows; the stage moves by its reach shift; and scrollLeft/scrollTop clamp to the scroll
   * range, snap to device pixels at `dpr`, and turn NaN into 0, as a browser does. `size` is the
   * canvas's size, read on every access so a test can resize the window. `snapping` "floor" snaps
   * down, a biased snap like WebView2's whole-pixel scroll (zoom-wheel-residual-creep); "round" has
   * no bias.
   */
  function browserGeometry(dpr = 1, size: { width: number; height: number } = { width: CANVAS.width, height: CANVAS.height },
    snapping: "round" | "floor" = "round") {
    const canvas = container.querySelector<HTMLElement>('[aria-label="Document workspace"]')!;
    const page = container.querySelector<HTMLElement>(".page")!;
    const stage = container.querySelector<HTMLElement>(".page-stage")!;
    const css = (name: string) => parseFloat(stage.style.getPropertyValue(name)) || 0;
    const scale = () => css("--page-scale");
    const clientWidthOf = () => size.width - 15; // scrollbar-gutter: stable
    const pageWidth = () => 816 * scale(), pageHeight = () => 1056 * scale();
    const stageWidth = () => Math.max(clientWidthOf(), 900, pageWidth() + 136);
    const stageLeft = () => Math.max(0, -css("--page-translate-x") - (stageWidth() - pageWidth()) / 2);
    const stageTop = () => Math.max(0, -44 - css("--page-translate-y"));
    const pageX = () => 68 + (stageWidth() - 136 - pageWidth()) / 2;
    // A translated page's own box adds to the scrollable overflow, as transforms do.
    const scrollWidth = () => Math.max(clientWidthOf(), stageLeft() + stageWidth(), stageLeft() + pageX() + css("--page-translate-x") + pageWidth());
    const clientHeight = () => size.height - (scrollWidth() > clientWidthOf() ? 15 : 0);
    const stageHeight = () => Math.max(clientHeight(), 1180, pageHeight() + 120);
    const scrollHeight = () => Math.max(clientHeight(), stageTop() + stageHeight(), stageTop() + 44 + css("--page-translate-y") + pageHeight());
    const snapDevice = snapping === "floor" ? Math.floor : Math.round;
    const snap = (value: number, max: number) =>
      Number.isFinite(value) ? snapDevice(Math.min(Math.max(value, 0), Math.max(0, max)) * dpr) / dpr : 0;
    let left = 0, top = 0;
    Object.defineProperties(canvas, {
      clientLeft: { value: 0 }, clientTop: { value: 0 }, clientWidth: { get: clientWidthOf }, clientHeight: { get: clientHeight },
      scrollWidth: { get: scrollWidth }, scrollHeight: { get: scrollHeight },
      scrollLeft: { get: () => left, set: (value: number) => { left = snap(value, scrollWidth() - clientWidthOf()); }, configurable: true },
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
      CANVAS.top + stageTop() + 44 + css("--page-translate-y") - top, pageWidth(), pageHeight()) as unknown as DOMRect;
    /** The page point at a client point, in page units. */
    const pagePointAt = (client: { x: number; y: number }) => {
      const rect = page.getBoundingClientRect();
      return { x: (client.x - rect.left) / viewport().scale, y: (client.y - rect.top) / viewport().scale };
    };
    const visibleCentre = () => ({ x: CANVAS.left + clientWidthOf() / 2, y: CANVAS.top + clientHeight() / 2 });
    return { canvas, page, pagePointAt, centrePoint: () => pagePointAt(visibleCentre()) };
  }

  async function wheelOut(canvas: HTMLElement, at: { x: number; y: number }, deltaY = 100) {
    await act(async () => {
      canvas.dispatchEvent(new WheelEvent("wheel", { ctrlKey: true, deltaY, clientX: at.x, clientY: at.y, bubbles: true, cancelable: true }));
    });
  }
  const command = (commandId: string) =>
    act(async () => { window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } })); });

  function sessionWith(view: object) {
    const document = createPhase4Document("Zoomed");
    return { ...buildDocumentSessionEnvelope(createDocumentSessionSource(document), { dirty: false }, "Zoomed", false), view };
  }

  it("a centre zoom takes a pointer zoom's translate back to 0 and re-centres the page", async () => {
    await mount("Start");
    const { canvas, page } = geometry();
    const pointer = { x: 600, y: 300 };
    const before = page.getBoundingClientRect();
    const point = { x: (pointer.x - before.left) / viewport().scale, y: (pointer.y - before.top) / viewport().scale };
    await wheelOut(canvas, pointer);
    // The page fits the window after the wheel: the translate holds the point under the pointer.
    expect(viewport().translateX).not.toBe(0);
    expect(viewport().translateY).not.toBe(0);
    const held = page.getBoundingClientRect();
    expect(held.left + point.x * viewport().scale).toBeCloseTo(pointer.x, 6);
    expect(held.top + point.y * viewport().scale).toBeCloseTo(pointer.y, 6);
    for (const commandId of ["view.zoomIn", "view.zoomPercent.50", "view.zoomPercent.50"]) {
      await command(commandId);
      expect(viewport(), commandId).toMatchObject({ translateX: 0, translateY: 0 });
      const rect = page.getBoundingClientRect();
      expect(rect.left + rect.width / 2, commandId).toBeCloseTo(CANVAS.left + CANVAS.width / 2, 6);
      await wheelOut(canvas, pointer);
      expect(viewport().translateX).not.toBe(0);
    }
  }, 30_000);

  /** Within 1 CSS px at the current scale. */
  function expectSamePoint(actual: { x: number; y: number }, expected: { x: number; y: number }, label: string) {
    const scale = viewport().scale;
    expect(Math.abs(actual.x - expected.x) * scale, `${label} x`).toBeLessThanOrEqual(1);
    expect(Math.abs(actual.y - expected.y) * scale, `${label} y`).toBeLessThanOrEqual(1);
  }

  for (const dpr of [1, 1.5, 3]) {
    it(`toolbar zoom-in 100 -> 125 -> 150 -> 200 -> 300 keeps the visible-centre page point (dpr ${dpr})`, async () => {
      await mount("Start");
      const { canvas, centrePoint } = browserGeometry(dpr);
      const start = centrePoint();
      for (const expected of [1.25, 1.5, 2, 3]) {
        await command("view.zoomIn");
        expect(viewport().scale).toBeCloseTo(expected, 9);
        expectSamePoint(centrePoint(), start, `${expected * 100}%`);
      }
      expect(canvas.scrollLeft).toBeGreaterThan(0);
      expect(canvas.scrollTop).toBeGreaterThan(0);
      // Zoom-out still brings the page back to its resting place once it fits.
      for (let step = 0; step < 4; step += 1) await command("view.zoomOut");
      expect(viewport()).toMatchObject({ scale: 1, translateX: 0, translateY: 0 });
      expectSamePoint(centrePoint(), start, "back at 100%");
    }, 30_000);
  }

  it("typed zoom 100 -> 400 keeps the visible-centre page point", async () => {
    await mount("Start");
    const { centrePoint } = browserGeometry(1.5);
    const start = centrePoint();
    await command("view.zoomPercent.400");
    expect(viewport().scale).toBe(4);
    expectSamePoint(centrePoint(), start, "400%");
  }, 30_000);

  it("typed zoom 25 -> 400 brings the page centre (the anchor while the centre is off the page) to the visible centre", async () => {
    await mount("Start");
    const { centrePoint } = browserGeometry(1.5);
    await command("view.zoomPercent.25");
    expect(viewport().scale).toBe(0.25);
    await command("view.zoomPercent.400");
    expect(viewport().scale).toBe(4);
    expectSamePoint(centrePoint(), { x: 408, y: 528 }, "400%");
  }, 30_000);

  for (const dpr of [1.5, 3]) {
    it(`ten wheel notches in and ten out do not creep at dpr ${dpr}`, async () => {
      await mount("Start");
      const { canvas, pagePointAt } = browserGeometry(dpr);
      await command("view.zoomPercent.200");
      const pointer = { x: 700.3, y: 400.7 };
      const start = pagePointAt(pointer);
      for (let notch = 0; notch < 10; notch += 1) await wheelOut(canvas, pointer, -50);
      expect(viewport().scale).toBeCloseTo(2 * Math.exp(1), 6);
      expectSamePoint(pagePointAt(pointer), start, "after ten in");
      for (let notch = 0; notch < 10; notch += 1) await wheelOut(canvas, pointer, 50);
      expect(viewport().scale).toBeCloseTo(2, 6);
      expectSamePoint(pagePointAt(pointer), start, "after ten out");
    }, 30_000);
  }

  // zoom-wheel-residual-creep: WebView2 snaps the scroll to whole device pixels, always the same
  // way. Each notch used to re-measure its anchor from the snapped layout, so the error of every
  // notch became the next notch's start and added up (about 0.9 px a notch, never undone on the
  // way back out). Consecutive notches at the same pointer now keep the anchor's page point.
  for (const dpr of [1, 1.25, 1.5, 3]) {
    it(`ten wheel notches in and ten out drift at most 1 px with biased (floor) snapping at dpr ${dpr}`, async () => {
      await mount("Start");
      const { canvas, pagePointAt } = browserGeometry(dpr, undefined, "floor");
      await command("view.zoomPercent.200");
      const pointer = { x: 700, y: 400 };
      const start = pagePointAt(pointer);
      const drift = () => {
        const now = pagePointAt(pointer), scale = viewport().scale;
        return { x: Math.abs(now.x - start.x) * scale, y: Math.abs(now.y - start.y) * scale };
      };
      for (let notch = 0; notch < 10; notch += 1) {
        await wheelOut(canvas, pointer, -50);
        const now = drift();
        expect(now.x, `notch ${notch + 1} in, x drift`).toBeLessThanOrEqual(1);
        expect(now.y, `notch ${notch + 1} in, y drift`).toBeLessThanOrEqual(1);
      }
      for (let notch = 0; notch < 10; notch += 1) {
        await wheelOut(canvas, pointer, 50);
        const now = drift();
        expect(now.x, `notch ${notch + 1} out, x drift`).toBeLessThanOrEqual(1);
        expect(now.y, `notch ${notch + 1} out, y drift`).toBeLessThanOrEqual(1);
      }
      expect(viewport().scale).toBeCloseTo(2, 6);
    }, 30_000);
  }

  it("a scroll between notches at the same pointer re-anchors on what is under the pointer now", async () => {
    await mount("Start");
    const { canvas, pagePointAt } = browserGeometry(1.25, undefined, "floor");
    await command("view.zoomPercent.200");
    const pointer = { x: 700, y: 400 };
    await wheelOut(canvas, pointer, -50);
    // The user scrolls the page 120 px: the next notch must keep the point now under the pointer,
    // not pull the old one back.
    await act(async () => { canvas.scrollTop += 120; canvas.scrollLeft += 80; });
    const moved = pagePointAt(pointer);
    await wheelOut(canvas, pointer, -50);
    const now = pagePointAt(pointer), scale = viewport().scale;
    expect(Math.abs(now.x - moved.x) * scale).toBeLessThanOrEqual(1);
    expect(Math.abs(now.y - moved.y) * scale).toBeLessThanOrEqual(1);
  }, 30_000);

  it("a window resize sets the translate back to 0 where the page fits", async () => {
    await mount("Start");
    const { canvas, page } = geometry();
    await wheelOut(canvas, { x: 600, y: 300 });
    expect(viewport().translateX).not.toBe(0);
    await act(async () => { window.dispatchEvent(new Event("resize")); });
    expect(viewport()).toMatchObject({ translateX: 0, translateY: 0 });
    const rect = page.getBoundingClientRect();
    expect(rect.left + rect.width / 2).toBeCloseTo(CANVAS.left + CANVAS.width / 2, 6);
  }, 30_000);

  /**
   * The reported case: in a 700px-tall canvas scrolled to 400, a pointer zoom 100% -> 25% about y 650
   * leaves the page translated down (translateY 354.5, scroll 0); scrolling to 300 then shows the
   * whole 264px page at y 98.5..362.5. Its resting place is in view too (scroll 0, top at 44).
   */
  async function pointerZoomedOutAndScrolled() {
    await mount("Start");
    const size = { width: CANVAS.width, height: 700 };
    const { canvas, page } = browserGeometry(1, size);
    await act(async () => { canvas.scrollTop = 400; });
    await wheelOut(canvas, { x: 600, y: CANVAS.top + 650 }, 700);
    expect(viewport().scale).toBe(0.25);
    expect(viewport().translateY).toBeCloseTo(354.5, 6);
    await act(async () => { canvas.scrollTop = 300; });
    const rect = page.getBoundingClientRect();
    expect(rect.top - CANVAS.top).toBeCloseTo(98.5, 6);
    expect(rect.bottom - CANVAS.top).toBeCloseTo(362.5, 6);
    return { canvas, page, size };
  }

  it("saves a pointer-zoomed view with its scroll moved with the translate, so the restored page is in view", async () => {
    await pointerZoomedOutAndScrolled();
    native.saveSession.mockClear();
    await act(async () => { await new Promise(resolve => setTimeout(resolve, DOCUMENT_SESSION_SAVE_DEBOUNCE_MS + 200)); });
    const saved = JSON.parse(JSON.stringify(native.saveSession.mock.calls.at(-1)![0])) as
      { tabs: { view: { viewport: { translateX: number; translateY: number }; scrollTop: number } }[] };
    const view = saved.tabs[0]!.view;
    expect(view.viewport).toMatchObject({ translateX: 0, translateY: 0 });
    // Restored at translate 0, the page's top sits 44px down the stage, less the scroll. Saving the
    // old scroll (300) with translate 0 put it at -256..8, above the canvas.
    expect(view.scrollTop).toBe(0);
    const top = 44 - view.scrollTop;
    expect(top).toBeGreaterThanOrEqual(0);
    expect(top + 264).toBeLessThanOrEqual(700);
  }, 30_000);

  it("a window resize that clears the translate moves the scroll with it, keeping the page in view", async () => {
    const { canvas, page, size } = await pointerZoomedOutAndScrolled();
    size.height = 710;
    await act(async () => { window.dispatchEvent(new Event("resize")); });
    expect(viewport()).toMatchObject({ translateX: 0, translateY: 0 });
    // Clearing the translate alone kept scroll 300 and put the page at -256..8.
    expect(canvas.scrollTop).toBe(0);
    const rect = page.getBoundingClientRect();
    expect(rect.top - CANVAS.top).toBeCloseTo(44, 6);
    expect(rect.bottom - CANVAS.top).toBeLessThanOrEqual(710);
  }, 30_000);

  it("restores a session at translate 0 and saves translate 0 while a pointer zoom holds one", async () => {
    native.session = sessionWith({
      viewport: { ...createViewportState({ scale: 0.5 }), translateX: -180, translateY: 64 }, scrollLeft: 0, scrollTop: 0
    });
    await mount("Zoomed");
    expect(viewport()).toMatchObject({ scale: 0.5, translateX: 0, translateY: 0 });
    const { canvas } = geometry();
    await wheelOut(canvas, { x: 600, y: 300 });
    // The tab keeps its translate on screen; the session file does not.
    expect(viewport().translateX).not.toBe(0);
    native.saveSession.mockClear();
    await act(async () => { await new Promise(resolve => setTimeout(resolve, DOCUMENT_SESSION_SAVE_DEBOUNCE_MS + 200)); });
    expect(native.saveSession).toHaveBeenCalled();
    const saved = JSON.parse(JSON.stringify(native.saveSession.mock.calls.at(-1)![0])) as { tabs: { view: { viewport: object } }[] };
    expect(saved.tabs[0]!.view.viewport).toMatchObject({ translateX: 0, translateY: 0 });
    expect(viewport().translateX).not.toBe(0);
  }, 30_000);
});
