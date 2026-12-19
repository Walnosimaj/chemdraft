// @vitest-environment jsdom
// GitHub #304, owner rule for toolbars ("wide OK, hidden verboten"): a fixed toolbar's content never
// scrolls, by wheel, trackpad, focus, scrollIntoView or script, and is never pushed out of view; the
// window keeps the content's full width and the user drags a toolbar that runs off the screen.
// Resizable inspectors keep their scrolling. jsdom has no layout and never scrolls on its own, so
// these tests read the real App.css cascade, cancelled wheels, and what a scroll event leaves behind.
import { readFileSync } from "node:fs";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ShortcutPlatform } from "@chemdraft/shortcut-engine";
import { PaletteWindow } from "./PaletteWindow";

vi.mock("./window-manager", async importOriginal => ({
  ...await importOriginal<typeof import("./window-manager")>(),
  setPaletteCommandHitBoxes: vi.fn(async () => {}),
  setCurrentWindowLogicalSize: vi.fn(async () => {}),
  setCurrentWindowLogicalPosition: vi.fn(async () => {})
}));
vi.mock("./plugins/pluginPanelInputFocus", async importOriginal => ({
  ...await importOriginal<typeof import("./plugins/pluginPanelInputFocus")>(),
  installPaletteInputFocus: () => () => {}
}));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const appCssText = readFileSync("apps/desktop/src/App.css", "utf8");
const NON_SCROLLING = ["clip", "hidden"];
const SCROLLING = ["auto", "scroll", "overlay"];
const platforms = ["macos", "windows", "linux"] as const;

let container: HTMLDivElement;
let root: Root | undefined;
let appCss: HTMLStyleElement;

beforeEach(() => {
  appCss = document.createElement("style");
  appCss.textContent = appCssText;
  document.head.append(appCss);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  container.remove();
  appCss.remove();
  for (const element of [document.documentElement, document.body]) {
    element.scrollLeft = 0;
    element.scrollTop = 0;
  }
  vi.restoreAllMocks();
});

async function renderPalette(platform: ShortcutPlatform, toolsetId = "core.main", resizable = false) {
  await act(async () => root!.render(createElement(PaletteWindow, { toolsetId, platform, resizable })));
  const shell = container.querySelector<HTMLElement>("main.palette-window-shell")!;
  const body = shell.querySelector<HTMLElement>(":scope > .palette-window-content")!;
  expect(body).not.toBeNull();
  return { shell, body };
}

/** Both axes of `element`'s computed overflow. jsdom keeps the shorthand and leaves the longhands
 *  at `visible` unless they are declared, so a declared longhand wins over the shorthand. */
function overflowAxes(element: Element): { x: string; y: string } {
  const style = getComputedStyle(element);
  const [shortX = "visible", shortY = shortX] = style.overflow.split(/\s+/).filter(Boolean);
  return {
    x: style.overflowX && style.overflowX !== "visible" ? style.overflowX : shortX,
    y: style.overflowY && style.overflowY !== "visible" ? style.overflowY : shortY
  };
}

function wheel(target: Element, init: WheelEventInit = { deltaY: 120 }): WheelEvent {
  const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

/** What a scroll the engine performed (wheel thread, focus move, scrollIntoView, script) looks like
 *  to the page: the offset changes, then a scroll event reaches the document before the frame paints. */
async function scrollBy(element: Element, left: number, top: number) {
  await act(async () => {
    element.scrollLeft = left;
    element.scrollTop = top;
    const viewport = element === document.documentElement || element === document.scrollingElement;
    (viewport ? document : element).dispatchEvent(new Event("scroll", { bubbles: viewport }));
  });
}

function firstTool(shell: HTMLElement): HTMLElement {
  const tool = shell.querySelector<HTMLElement>("[data-command-id]");
  expect(tool).not.toBeNull();
  return tool!;
}

describe.each(platforms)("a fixed toolbar's content never scrolls on %s (#304)", platform => {
  it("gives the Main toolbar's content body overflow that cannot scroll in either axis", async () => {
    const { shell, body } = await renderPalette(platform);
    expect(shell.hasAttribute("data-fixed-toolbar")).toBe(true);
    const axes = overflowAxes(body);
    expect(NON_SCROLLING).toContain(axes.x);
    expect(NON_SCROLLING).toContain(axes.y);
    // The toolbar strip itself does not scroll either (horizontal toolbars are overflow visible).
    const palette = body.querySelector<HTMLElement>(":scope > .tool-palette")!;
    expect(SCROLLING).not.toContain(overflowAxes(palette).x);
    expect(SCROLLING).not.toContain(overflowAxes(palette).y);
  });

  it("gives a vertical toolbar (Structure) a strip and body that cannot scroll in either axis", async () => {
    const { shell, body } = await renderPalette(platform, "core.structure");
    expect(shell.hasAttribute("data-fixed-toolbar")).toBe(true);
    const palette = body.querySelector<HTMLElement>(":scope > .tool-palette")!;
    expect(palette.classList.contains("horizontal")).toBe(false);
    // `.tool-palette.floating` alone would make this strip `overflow-y: auto`, a hidden-scrollbar
    // scroll container; under a fixed toolbar it is clipped instead, in both axes.
    for (const element of [body, palette]) {
      const axes = overflowAxes(element);
      expect(NON_SCROLLING).toContain(axes.x);
      expect(NON_SCROLLING).toContain(axes.y);
    }
    expect(overflowAxes(palette)).toEqual({ x: "clip", y: "clip" });
    for (const target of [firstTool(shell), palette, body]) {
      expect(wheel(target).defaultPrevented).toBe(true);
      expect(wheel(target, { deltaX: 80 }).defaultPrevented).toBe(true);
      // Ctrl+wheel is cancelled too, by design: zooming a content-fit toolbar would break its fit.
      expect(wheel(target, { deltaY: -120, ctrlKey: true }).defaultPrevented).toBe(true);
    }
    for (const element of [palette, body]) {
      await scrollBy(element, 40, 200);
      expect(element.scrollLeft).toBe(0);
      expect(element.scrollTop).toBe(0);
    }
  });

  it("clips the Ring Inspector's tab panel so focus cannot scroll it, and pins it at 0", async () => {
    const { shell, body } = await renderPalette(platform, "core.ringInspector");
    expect(shell.hasAttribute("data-fixed-toolbar")).toBe(true);
    const panel = body.querySelector<HTMLElement>(".molecule-inspector-tab-panel")!;
    expect(panel).not.toBeNull();
    expect(overflowAxes(panel)).toEqual({ x: "clip", y: "clip" });
    await scrollBy(panel, 30, 90);
    expect(panel.scrollLeft).toBe(0);
    expect(panel.scrollTop).toBe(0);
  });

  it("cancels a mouse wheel or trackpad swipe over the toolbar and leaves every offset at 0", async () => {
    const { shell, body } = await renderPalette(platform);
    const palette = body.querySelector<HTMLElement>(":scope > .tool-palette")!;
    for (const init of [{ deltaY: 120 }, { deltaX: 80 }, { deltaY: 3, deltaMode: WheelEvent.DOM_DELTA_LINE }, { deltaY: 40, shiftKey: true }]) {
      for (const target of [firstTool(shell), palette, body, shell, document.body]) {
        expect(wheel(target, init).defaultPrevented).toBe(true);
      }
    }
    for (const element of [document.documentElement, document.body, shell, body, palette]) {
      expect(element.scrollLeft).toBe(0);
      expect(element.scrollTop).toBe(0);
    }
  });

  it("puts a scripted, focus or scrollIntoView scroll of the viewport, shell, body or toolbar strip back at 0", async () => {
    const { shell, body } = await renderPalette(platform);
    const palette = body.querySelector<HTMLElement>(":scope > .tool-palette")!;
    for (const element of [document.documentElement, document.body, container, shell, body, palette]) {
      await scrollBy(element, 640, 30);
      expect(element.scrollLeft).toBe(0);
      expect(element.scrollTop).toBe(0);
    }
  });

  it("keeps every button in the body at the content's full width, none hidden, shrunk or wrapped by the change", async () => {
    const { shell, body } = await renderPalette(platform);
    // Every top-level button; a closed flyout's items are hidden until it opens, as before.
    const tools = Array.from(shell.querySelectorAll<HTMLElement>("[data-command-id]"))
      .filter(tool => !tool.closest("[role='menu']"));
    expect(tools.length).toBeGreaterThan(10);
    for (const tool of tools) {
      expect(body.contains(tool)).toBe(true);
      for (let element: HTMLElement | null = tool; element && element !== shell; element = element.parentElement) {
        const style = getComputedStyle(element);
        expect(style.display).not.toBe("none");
        expect(style.visibility).not.toBe("hidden");
      }
    }
    // Nothing caps, scales or wraps the content: the shell still hugs its natural width.
    expect(getComputedStyle(shell).width).toBe("max-content");
    expect(body.style.maxWidth).toBe("");
    expect(body.style.width).toBe("");
    expect(body.style.transform).toBe("");
    expect(getComputedStyle(body.querySelector(":scope > .tool-palette")!).flexWrap).not.toBe("wrap");
    expect(shell.hasAttribute("data-resizable")).toBe(false);
  });

  it("leaves a wheel over a nested scroller with something to scroll, and its offset, to that scroller", async () => {
    const { body } = await renderPalette(platform);
    const list = document.createElement("div");
    list.style.overflowY = "auto";
    list.append(document.createElement("span"));
    body.append(list);
    vi.spyOn(list, "scrollHeight", "get").mockReturnValue(400);
    vi.spyOn(list, "clientHeight", "get").mockReturnValue(100);
    expect(wheel(list.firstElementChild!).defaultPrevented).toBe(false);
    await scrollBy(list, 0, 120);
    expect(list.scrollTop).toBe(120);
    list.remove();
  });

  it("leaves a wheel over a text field to the field", async () => {
    const { body } = await renderPalette(platform);
    const field = document.createElement("input");
    body.append(field);
    expect(wheel(field).defaultPrevented).toBe(false);
    field.remove();
  });
});

describe("a fixed toolbar taller than the work area", () => {
  it("keeps only its vertical scroll, so no tool is out of reach, and never scrolls sideways", async () => {
    // Off the desktop runtime the work area falls back to the screen: 300 CSS px tall here, while the
    // content measures 900 px, as a long vertical toolbar can on a small screen.
    vi.spyOn(window.screen, "availHeight", "get").mockReturnValue(300);
    vi.spyOn(window.screen, "availWidth", "get").mockReturnValue(1280);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const tall = this.parentElement?.classList.contains("palette-window-content");
      return new DOMRect(0, 0, tall ? 60 : 0, tall ? 900 : 0);
    });
    const { shell, body } = await renderPalette("linux", "core.structure");
    await vi.waitFor(() => expect(body.hasAttribute("data-palette-taller-than-work-area")).toBe(true));
    expect(body.style.maxHeight).toBe("300px");
    const axes = overflowAxes(body);
    expect(axes.y).toBe("auto");
    expect(NON_SCROLLING).toContain(axes.x);
    expect(wheel(firstTool(shell)).defaultPrevented).toBe(false);
    await scrollBy(body, 40, 200);
    expect(body.scrollTop).toBe(200);
    expect(body.scrollLeft).toBe(0);
  });

  it("turns the vertical scroll on when the content grows past the work area while the body is at its cap", async () => {
    vi.spyOn(window.screen, "availHeight", "get").mockReturnValue(300);
    vi.spyOn(window.screen, "availWidth", "get").mockReturnValue(1280);
    let contentHeight = 200;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const content = this.parentElement?.classList.contains("palette-window-content");
      return new DOMRect(0, 0, content ? 60 : 0, content ? contentHeight : 0);
    });
    // jsdom has no ResizeObserver: record what the fit watches and stand in for its callbacks.
    const watched = new Set<Element>();
    const callbacks: ResizeObserverCallback[] = [];
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: ResizeObserverCallback) { callbacks.push(callback); }
      observe(element: Element) { watched.add(element); }
      unobserve(element: Element) { watched.delete(element); }
      disconnect() { watched.clear(); }
    });
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => window.setTimeout(() => callback(0), 0));
    vi.stubGlobal("cancelAnimationFrame", (handle: number) => window.clearTimeout(handle));
    try {
      const { body } = await renderPalette("linux", "core.structure");
      await vi.waitFor(() => expect(body.style.maxHeight).toBe("300px"));
      expect(body.hasAttribute("data-palette-taller-than-work-area")).toBe(false);
      const palette = body.querySelector(":scope > .tool-palette")!;
      // The shell stays at the cap, so only the watched content reports the growth.
      expect(watched.has(palette)).toBe(true);
      contentHeight = 900;
      await act(async () => { for (const callback of callbacks) callback([], {} as ResizeObserver); });
      await vi.waitFor(() => expect(body.hasAttribute("data-palette-taller-than-work-area")).toBe(true));
      expect(overflowAxes(body).y).toBe("auto");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("goes back to a body that cannot scroll once the content fits the work area", async () => {
    vi.spyOn(window.screen, "availHeight", "get").mockReturnValue(1000);
    vi.spyOn(window.screen, "availWidth", "get").mockReturnValue(1280);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const tall = this.parentElement?.classList.contains("palette-window-content");
      return new DOMRect(0, 0, tall ? 60 : 0, tall ? 900 : 0);
    });
    const { body } = await renderPalette("linux", "core.structure");
    await vi.waitFor(() => expect(body.style.maxHeight).toBe("1000px"));
    expect(body.hasAttribute("data-palette-taller-than-work-area")).toBe(false);
    expect(NON_SCROLLING).toContain(overflowAxes(body).y);
  });
});

describe.each(platforms)("resizable inspectors keep their scrolling on %s", platform => {
  it.each([
    ["the Molecular Inspector opened resizable", "core.molecularInspector", true],
    ["Drawn Structure Settings opened resizable", "core.drawnStructureSettings", true],
    // Resizable by identity, so it keeps its scrolling whichever way its window was opened.
    ["Drawn Structure Settings opened without the flag", "core.drawnStructureSettings", false]
  ] as const)("lets %s scroll its content and take the wheel", async (_case, toolsetId, resizable) => {
    const { shell, body } = await renderPalette(platform, toolsetId, resizable);
    expect(shell.hasAttribute("data-fixed-toolbar")).toBe(false);
    expect(SCROLLING).toContain(overflowAxes(body).y);
    expect(wheel(body).defaultPrevented).toBe(false);
    await scrollBy(body, 0, 150);
    expect(body.scrollTop).toBe(150);
  });
});

describe.each(platforms)("the page viewport of a palette window on %s", platform => {
  // Linux only: the window manager may refuse a frame as wide as Main, so a fixed toolbar's page
  // hides its viewport overflow instead of showing a scrollbar. Gated on the same fixedToolbar as
  // the clip and pin, so an inspector keeps its viewport even when opened without the flag.
  it.each([
    ["Main", "core.main", false, true],
    ["Structure (vertical)", "core.structure", false, true],
    ["the Ring Inspector", "core.ringInspector", false, true],
    ["Drawn Structure Settings opened without the flag", "core.drawnStructureSettings", false, false],
    ["Drawn Structure Settings opened resizable", "core.drawnStructureSettings", true, false],
    ["the Molecular Inspector opened without the flag", "core.molecularInspector", false, false],
    ["the Molecular Inspector opened resizable", "core.molecularInspector", true, false]
  ] as const)("hides the viewport overflow for %s only where it is a fixed toolbar on Linux", async (_case, toolsetId, resizable, fixed) => {
    await renderPalette(platform, toolsetId, resizable);
    const hidden = platform === "linux" && fixed;
    expect(document.documentElement.style.overflow).toBe(hidden ? "hidden" : "");
    expect(document.body.style.overflow).toBe(hidden ? "hidden" : "");
    await act(async () => root!.unmount());
    root = undefined;
    expect(document.documentElement.style.overflow).toBe("");
    expect(document.body.style.overflow).toBe("");
  });
});

describe.each(platforms)("Drawn Structure Settings' tab panel on %s", platform => {
  it("keeps its own rules in the resizable window: the panel body inside it still scrolls", async () => {
    const { body } = await renderPalette(platform, "core.drawnStructureSettings", true);
    const panel = body.querySelector<HTMLElement>(".molecule-inspector-tab-panel")!;
    expect(panel).not.toBeNull();
    // Not a fixed toolbar, so not clipped: `overflow: hidden` as before, inside a window that scrolls.
    expect(overflowAxes(panel)).toEqual({ x: "hidden", y: "hidden" });
    expect(SCROLLING).toContain(overflowAxes(body).y);
    const panelBody = panel.querySelector<HTMLElement>(".molecule-inspector-panel-body");
    if (panelBody) expect(SCROLLING).toContain(overflowAxes(panelBody).y);
  });
});

describe("outside a fixed toolbar's window", () => {
  it("leaves the wheel and scrolling alone once the toolbar is gone, as in the document window", async () => {
    await renderPalette("linux");
    await act(async () => root!.unmount());
    root = undefined;
    const canvas = document.createElement("div");
    document.body.append(canvas);
    expect(wheel(canvas, { deltaY: -120, ctrlKey: true }).defaultPrevented).toBe(false);
    expect(wheel(canvas).defaultPrevented).toBe(false);
    await scrollBy(document.documentElement, 0, 80);
    expect(document.documentElement.scrollTop).toBe(80);
    canvas.remove();
  });
});
