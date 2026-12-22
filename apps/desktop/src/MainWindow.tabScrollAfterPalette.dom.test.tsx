// @vitest-environment jsdom
// tab-blank-after-palette-value (1.2.6, reported on macOS with a detached Drawn Structure Settings palette). Tab A at
// 100%, tab B zoomed to 300% with the zoom button and never scrolled by hand. A value is typed in the palette's
// Target bond length box in tab A, Return is not pressed, and tab B is clicked. Reported: tab B is gray with only a
// corner of the page at the bottom right, the rulers show tab B's saved spot, and one scroll notch paints the page and
// jumps to another spot.
//
// This file pins what the document window itself does in that sequence, with the palette's commit reaching the main
// window before the tab click, during it (after the switch, before React renders) and after it. jsdom has no layout,
// so the canvas, `.page-stage` and `.page` get the rulers-on geometry of App.css (as zoomCentreRulers.dom.test.tsx
// models it), driven by the stage's CSS variables as rendered, and a scrollLeft/scrollTop that clamps to the scroll
// range of the zoom the DOM shows at the moment of the write. Every write to the canvas scroll is recorded in order.
//
// Result: none of the three orders reproduces the report here. In each, the only writes after the click are the tab
// restore's (MainWindow.tsx, the layout effect that consumes pendingTabScrollRef), made once tab B's 300% stage is
// rendered, so nothing is clamped; the canvas ends at tab B's saved scroll; and the rulers' scroll positions are the
// ones the canvas's laid-out page gives. Nothing belonging to tab A writes the canvas scroll after the click.
//
// Hand checks then showed the fault is in what WebKit paints, not in these values: at the blank the rulers and hit
// testing match the saved spot, and one wheel notch repaints the page. WebKit's scrolling layer kept a position
// clamped to tab A's smaller content, because the scroll was set in the same turn the content grew to 300%. The tab
// restore now writes the position again after the new size is painted: one pixel to a reachable neighbour in one
// frame, the saved position in the next (tabScrollRestore.ts). jsdom has no compositor, so these tests cannot show the
// paint fault or its cure; they pin the writes, that the canvas ends at the saved scroll with the rulers agreeing, and
// that a user scroll, another switch or an unmount between the frames wins. Animation frames run only when a test
// calls frame().
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MoleculeObject } from "@chemdraft/chem-core";
import { createRulerRenderState } from "@chemdraft/viewport-engine";
import { MainWindow } from "./MainWindow";
import { PaletteWindow } from "./PaletteWindow";
import { createPhase4Document } from "./documentWorkflow";
import { PALETTE_COMMAND_COMMIT_EVENT, type ToolsetCommandPayload } from "./window-manager";
import { MemoryStorage } from "./testSupport/memoryStorage";

vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
// The rulers' inputs, readable from the DOM.
vi.mock("@scena/react-ruler", () => ({
  default: (props: { type: string; scrollPos: number; zoom: number }) =>
    <canvas data-ruler={props.type} data-scroll-pos={String(props.scrollPos)} data-zoom={String(props.zoom)} />
}));
class TestResizeObserver { observe() {} unobserve() {} disconnect() {} }
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The canvas's border box, and App.css's rulers-on `.page-stage` numbers (zoomCentreRulers.dom.test.tsx reads them from App.css). */
const CANVAS = { left: 0, top: 90, width: 1100, height: 720 };
const SCROLLBAR = 15;
const RULER = 32;
const PAD = { top: 76, right: 68, left: 100, floor: 32 };
const STAGE = { minWidth: 900, widthExtra: 136, minHeight: 1180, heightExtra: 120 };
const LABEL = "Target bond length";

type ScrollWrite = { axis: "left" | "top"; requested: number; result: number; renderedScale: number };

describe.each(["macos", "windows", "linux"] as const)("tab scroll after a palette value (%s)", platform => {
  let root: Root, container: HTMLDivElement, paletteRoot: Root | undefined, paletteContainer: HTMLDivElement | undefined;
  let held: ToolsetCommandPayload[];
  let holdCommits: boolean;
  let writes: ScrollWrite[];
  let frameQueue: Map<number, FrameRequestCallback>;
  const released = new WeakSet<ToolsetCommandPayload>();
  // Holds the palette's commits back, to reach the main window later, as a native palette's commit crosses IPC.
  const onCommit = (event: Event) => {
    const detail = (event as CustomEvent<ToolsetCommandPayload>).detail;
    if (released.has(detail) || !holdCommits) return;
    held.push(detail);
    event.stopImmediatePropagation();
  };
  const release = () => {
    for (const detail of held.splice(0)) {
      released.add(detail);
      window.dispatchEvent(new CustomEvent(PALETTE_COMMAND_COMMIT_EVENT, { detail }));
    }
  };
  beforeEach(() => {
    held = []; holdCommits = false; writes = []; frameQueue = new Map();
    window.addEventListener(PALETTE_COMMAND_COMMIT_EVENT, onCommit);
    vi.stubGlobal("localStorage", new MemoryStorage());
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    HTMLElement.prototype.setPointerCapture ??= () => {};
    HTMLElement.prototype.releasePointerCapture ??= () => {};
    HTMLElement.prototype.hasPointerCapture ??= () => false;
    window.history.replaceState(null, "", "/?agentBridge=1");
  });
  afterEach(async () => {
    window.removeEventListener(PALETTE_COMMAND_COMMIT_EVENT, onCommit);
    if (paletteRoot) { await act(async () => paletteRoot!.unmount()); paletteContainer!.remove(); }
    paletteRoot = undefined; paletteContainer = undefined;
    await act(async () => root.unmount()); container.remove();
    window.history.replaceState(null, "", "/"); delete window.__CHEMDRAFT_AGENT__;
    vi.restoreAllMocks(); vi.unstubAllGlobals();
  });
  const snapshot = () => window.__CHEMDRAFT_AGENT__!.snapshot();
  const viewport = () => snapshot().viewport as Parameters<typeof createRulerRenderState>[0];
  const molecules = () => snapshot().document.pages[0].objects.filter((object): object is MoleculeObject => object.type === "molecule");
  const command = (id: string) => act(async () => { await window.__CHEMDRAFT_AGENT__!.command(id); });
  const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 40)); });
  /** From here on animation frames run only when a test calls frame(), so writes between frames can be ordered. */
  function holdFrames() {
    let nextHandle = 1;
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(callback => {
      const handle = nextHandle++;
      frameQueue.set(handle, callback);
      return handle;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(handle => { frameQueue.delete(handle); });
  }
  /** One animation frame: every callback requested before it, then the scroll events its writes queue. */
  async function frame() {
    const due = [...frameQueue.values()];
    frameQueue.clear();
    await act(async () => { for (const callback of due) callback(performance.now()); });
    await settle();
  }
  async function frames(count: number) { for (let index = 0; index < count; index += 1) await frame(); }
  const scrollOf = (canvas: HTMLElement) => ({ left: canvas.scrollLeft, top: canvas.scrollTop });
  const requested = () => writes.map(write => [write.axis, write.requested] as const);

  /** App.css's rulers-on layout, from the stage's CSS variables as rendered now. */
  function installGeometry() {
    const canvas = container.querySelector<HTMLElement>(".canvas-region")!;
    const page = container.querySelector<HTMLElement>(".page")!;
    const stage = container.querySelector<HTMLElement>(".page-stage")!;
    expect(canvas.classList.contains("rulers-visible")).toBe(true);
    const css = (name: string) => parseFloat(stage.style.getPropertyValue(name)) || 0;
    const pageWidth = () => css("--page-layout-width") * css("--page-scale");
    const pageHeight = () => css("--page-layout-height") * css("--page-scale");
    const clientWidth = () => CANVAS.width - SCROLLBAR;
    const stageWidth = () => Math.max(clientWidth(), STAGE.minWidth, pageWidth() + STAGE.widthExtra);
    const pageX = () => PAD.left + Math.max(0, (stageWidth() - PAD.left - PAD.right - pageWidth()) / 2);
    const stageLeft = () => Math.max(0, PAD.floor - css("--page-translate-x") - (stageWidth() + PAD.left - PAD.right - pageWidth()) / 2);
    const stageTop = () => Math.max(0, PAD.floor - PAD.top - css("--page-translate-y"));
    const scrollWidth = () => Math.max(clientWidth(), stageLeft() + stageWidth(),
      stageLeft() + pageX() + css("--page-translate-x") + pageWidth());
    const clientHeight = () => CANVAS.height - (scrollWidth() > clientWidth() ? SCROLLBAR : 0);
    const stageHeight = () => Math.max(clientHeight(), STAGE.minHeight, pageHeight() + STAGE.heightExtra);
    const scrollHeight = () => Math.max(clientHeight(), stageTop() + stageHeight(),
      stageTop() + PAD.top + css("--page-translate-y") + pageHeight());
    // A browser clamps a scroll write to the range of the layout it shows when the write happens.
    const clamp = (value: number, max: number) => Number.isFinite(value) ? Math.round(Math.min(Math.max(value, 0), Math.max(0, max))) : 0;
    let left = 0, top = 0;
    const write = (axis: ScrollWrite["axis"], requested: number, result: number, was: number) => {
      writes.push({ axis, requested, result, renderedScale: css("--page-scale") });
      // The browser reports a scroll change asynchronously; MainWindow updates the rulers from it.
      if (result !== was) setTimeout(() => canvas.dispatchEvent(new Event("scroll")));
    };
    Object.defineProperties(canvas, {
      clientLeft: { value: 0 }, clientTop: { value: 0 }, clientWidth: { get: clientWidth }, clientHeight: { get: clientHeight },
      scrollWidth: { get: scrollWidth }, scrollHeight: { get: scrollHeight },
      scrollLeft: { get: () => left, configurable: true, set: (value: number) => {
        const was = left; left = clamp(value, scrollWidth() - clientWidth()); write("left", value, left, was);
      } },
      scrollTop: { get: () => top, configurable: true, set: (value: number) => {
        const was = top; top = clamp(value, scrollHeight() - clientHeight()); write("top", value, top, was);
      } }
    });
    Object.defineProperties(stage, {
      offsetWidth: { get: stageWidth }, offsetHeight: { get: stageHeight }, offsetLeft: { get: stageLeft }, offsetTop: { get: stageTop }
    });
    const rect = (l: number, t: number, w: number, h: number) =>
      ({ left: l, top: t, width: w, height: h, x: l, y: t, right: l + w, bottom: t + h, toJSON: () => ({}) }) as DOMRect;
    canvas.getBoundingClientRect = () => rect(CANVAS.left, CANVAS.top, CANVAS.width, CANVAS.height);
    page.getBoundingClientRect = () => rect(CANVAS.left + stageLeft() + pageX() + css("--page-translate-x") - left,
      CANVAS.top + stageTop() + PAD.top + css("--page-translate-y") - top, pageWidth(), pageHeight());
    return { canvas, page };
  }

  /** What the rulers must show for the page as the canvas lays it out now (MainWindow updateRulerFrame). */
  function expectRulersAgreeWithCanvas(geometry: ReturnType<typeof installGeometry>) {
    const canvasRect = geometry.canvas.getBoundingClientRect(), pageRect = geometry.page.getBoundingClientRect();
    const page = snapshot().document.pages[0]!;
    const expected = {
      horizontal: createRulerRenderState(viewport(), page.width, (canvasRect.left + RULER - pageRect.left) / viewport().scale),
      vertical: createRulerRenderState(viewport(), page.height, (canvasRect.top + RULER - pageRect.top) / viewport().scale)
    };
    for (const type of ["horizontal", "vertical"] as const) {
      const ruler = container.querySelector<HTMLElement>(`[data-ruler="${type}"]`)!;
      expect(Number(ruler.dataset.scrollPos), `${type} ruler scroll`).toBeCloseTo(expected[type].scrollPos, 6);
      expect(Number(ruler.dataset.zoom), `${type} ruler zoom`).toBeCloseTo(expected[type].zoom, 6);
    }
  }

  async function mount() {
    container = document.createElement("div"); document.body.append(container); root = createRoot(container);
    await act(async () => root.render(<MainWindow initialDocument={createPhase4Document("Tab A")} initialActiveToolCommandId="tool.select"
      initialPaletteMode="hidden" initialRulersVisible initialCrosshairsVisible={false} nativePalette={false}
      shortcutPlatform={platform === "macos" ? "macos" : "windows"} />));
    const geometry = installGeometry();
    // Tab A: a molecule, selected, at 100%.
    await command("tool.bond");
    await act(async () => { await window.__CHEMDRAFT_AGENT__!.click({ page: { x: 200, y: 200 } }); });
    await command("tool.select");
    // Tab B: its own molecule, selected, zoomed to 300% with the zoom button (100, 125, 150, 200, 300), never scrolled.
    await command("document.new");
    await command("tool.bond");
    await act(async () => { await window.__CHEMDRAFT_AGENT__!.click({ page: { x: 500, y: 400 } }); });
    await command("tool.select");
    for (let step = 0; step < 4; step += 1) await command("view.zoomIn");
    expect(viewport().scale).toBe(3);
    const savedB = { left: geometry.canvas.scrollLeft, top: geometry.canvas.scrollTop };
    expect(savedB.left, "the 300% zoom scrolled tab B").toBeGreaterThan(0);
    expect(savedB.top).toBeGreaterThan(0);
    await command("document.previousTab");
    expect(snapshot().document.title).toBe("Tab A");
    expect(viewport().scale).toBe(1);
    expect(molecules()).toHaveLength(1);
    expect(snapshot().document.selection.objectIds).toEqual([molecules()[0]!.id]);
    // The detached Drawn Structure Settings palette, wired by the window events the desktop build carries over IPC.
    paletteContainer = document.createElement("div"); document.body.append(paletteContainer);
    paletteRoot = createRoot(paletteContainer);
    await act(async () => paletteRoot!.render(createElement(PaletteWindow, { toolsetId: "core.drawnStructureSettings", platform })));
    await act(async () => { await Promise.resolve(); });
    return { geometry, savedB };
  }

  const field = () => paletteContainer!.querySelector<HTMLInputElement>(`input[type="number"][aria-label="${LABEL}"]`)!;
  /** Types a value that differs from tab A's (so the blur commits it), without Return. */
  async function typeDraft() {
    const input = field();
    expect(input, "the box renders").not.toBeNull();
    expect(input.disabled).toBe(false);
    const typed = String(Number(input.value) + 8);
    await act(async () => {
      input.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true }));
      input.focus();
    });
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, typed);
      input.dispatchEvent(new InputEvent("input", { inputType: "insertText", bubbles: true }));
    });
    expect(input.value).toBe(typed);
  }
  /** The click on tab B: the main window takes focus back from the palette, then the press and the click. */
  function clickTab(tab: HTMLButtonElement) {
    window.dispatchEvent(new FocusEvent("focus"));
    tab.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, isPrimary: true }));
    tab.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    tab.focus();
    tab.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, isPrimary: true }));
    tab.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
    tab.click();
  }

  it.each(["before", "during", "after"] as const)(
    "the palette's commit arrives %s the click on tab B: the canvas shows tab B's saved scroll and the rulers agree",
    async order => {
      const { geometry, savedB } = await mount();
      const tabA = structuredClone(molecules());
      await typeDraft();
      // The palette blurs as the main window takes the click; its commit names tab A.
      holdCommits = order !== "before";
      await act(async () => { field().blur(); window.dispatchEvent(new FocusEvent("blur")); });
      holdCommits = false;
      expect(held, "a held commit is waiting").toHaveLength(order === "before" ? 0 : 1);
      if (order === "before") expect(molecules(), "the commit landed on tab A before the switch").not.toEqual(tabA);

      writes = [];
      holdFrames();
      const tabB = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')][1]!;
      // "during": after the switch has run, before React renders it.
      await act(async () => { clickTab(tabB); if (order === "during") release(); });
      if (order === "after") await act(async () => { release(); });
      await settle();
      // The restore is written at once; the frame after the paint writes nothing, the next moves one pixel, the
      // one after writes the saved position back.
      expect(requested()).toEqual([["left", savedB.left], ["top", savedB.top]]);
      await frame();
      expect(requested()).toHaveLength(2);
      await frame();
      const nudge = requested().slice(2);
      expect(nudge.map(([axis]) => axis)).toEqual(["left", "top"]);
      expect(Math.abs(nudge[0]![1] - savedB.left)).toBe(1);
      expect(Math.abs(nudge[1]![1] - savedB.top)).toBe(1);
      await frame();
      expect(requested().slice(4)).toEqual([["left", savedB.left], ["top", savedB.top]]);
      await frames(2);
      expect(requested(), "nothing more is written").toHaveLength(6);

      expect(snapshot().document.title).not.toBe("Tab A");
      expect(viewport().scale).toBe(3);
      expect(molecules(), "tab B's molecule is untouched").toHaveLength(1);
      // Every write after the click is made with tab B's 300% stage rendered, and none is clamped.
      expect(writes.length, "the switch restored the scroll").toBeGreaterThan(0);
      for (const write of writes) {
        expect(write.renderedScale, `${write.axis} written at the rendered zoom`).toBe(3);
        expect(write.result, `${write.axis} ${write.requested} not clamped`).toBe(write.requested);
      }
      expect({ left: geometry.canvas.scrollLeft, top: geometry.canvas.scrollTop }).toEqual(savedB);
      expectRulersAgreeWithCanvas(geometry);
    }, 30_000);
  /** Tab B clicked while the palette held the keyboard, with frames held. */
  async function switchToB() {
    const mounted = await mount();
    await typeDraft();
    await act(async () => { field().blur(); window.dispatchEvent(new FocusEvent("blur")); });
    holdFrames();
    writes = [];
    const tabB = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')][1]!;
    await act(async () => { clickTab(tabB); });
    await settle();
    expect(viewport().scale).toBe(3);
    expect(scrollOf(mounted.geometry.canvas)).toEqual(mounted.savedB);
    return mounted;
  }

  it("a user scroll between the frames wins: the restore stops and leaves it alone", async () => {
    const { geometry, savedB } = await switchToB();
    await frames(2);
    expect(scrollOf(geometry.canvas), "the one-pixel move").not.toEqual(savedB);
    // A wheel notch: the browser moves the canvas and reports the scroll.
    await act(async () => { geometry.canvas.scrollTop = savedB.top - 120; });
    const scrolled = scrollOf(geometry.canvas);
    await settle();
    writes = [];
    await frames(3);
    expect(writes, "the restore wrote nothing after the user's scroll").toEqual([]);
    expect(scrollOf(geometry.canvas)).toEqual(scrolled);
    expectRulersAgreeWithCanvas(geometry);
  }, 30_000);

  it("another switch between the frames cancels the first: tab A keeps its own scroll", async () => {
    const { geometry } = await switchToB();
    await frame();
    // A click, as the bridge's commands wait for animation frames, which this test holds.
    await act(async () => { clickTab([...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')][0]!); });
    await settle();
    expect(snapshot().document.title).toBe("Tab A");
    expect(viewport().scale).toBe(1);
    const tabA = scrollOf(geometry.canvas);
    writes = [];
    await frames(4);
    // Tab A's own pass (if its scroll is not 0,0) ends at tab A's scroll; nothing of tab B's pass is written.
    expect(scrollOf(geometry.canvas)).toEqual(tabA);
    for (const write of writes) expect(write.result, `${write.axis} stays within tab A's 100% range`).toBe(write.requested);
    expectRulersAgreeWithCanvas(geometry);
  }, 30_000);

  it("unmounting between the frames cancels them", async () => {
    const { geometry } = await switchToB();
    await frame();
    const before = scrollOf(geometry.canvas);
    await act(async () => root.unmount());
    writes = [];
    await frames(3);
    expect(writes).toEqual([]);
    expect(scrollOf(geometry.canvas)).toEqual(before);
  }, 30_000);
});
