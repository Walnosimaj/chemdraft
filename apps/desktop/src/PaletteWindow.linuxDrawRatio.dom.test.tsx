// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import type { ToolsetWindowSize } from "./window-manager";
import { PaletteWindow } from "./PaletteWindow";
import { PALETTE_TOOLTIP_DOM_EVENT } from "./toolbars/toolbarTooltip";

// linux-hidpi-scale: the Linux draw-ratio reading of a palette (settleLinuxPixelRatio and the
// reading kept for openings), at a fractional KDE scale on XWayland: GTK's scale 1.
const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  resize: vi.fn(),
  clientSize: vi.fn()
}));
vi.mock("./window-manager/tauriEvents", async original => ({
  ...await original<typeof import("./window-manager/tauriEvents")>(),
  listenTauriEvent: async () => () => {},
  listenCurrentWindowEvent: async () => () => {},
  listenWindowEvent: async () => () => {}
}));

const MAIN_CSS = { width: 1306, height: 60 };

describe("Linux palette draw ratio", () => {
  let live: ToolsetWindowSize;
  let drawRatio: number;
  let visibility: DocumentVisibilityState;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("devicePixelRatio", 1);
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => window.setTimeout(() => callback(0), 0));
    vi.stubGlobal("cancelAnimationFrame", (handle: number) => window.clearTimeout(handle));
    visibility = "visible";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
    vi.spyOn(document, "hidden", "get").mockImplementation(() => visibility === "hidden");
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return this.matches(".palette-window-shell") ? new DOMRect(0, 0, MAIN_CSS.width, MAIN_CSS.height) : new DOMRect();
    });
    // The viewport WebKit reports: the frame in whole CSS pixels at the ratio it draws at.
    vi.spyOn(window, "innerWidth", "get").mockImplementation(() => Math.floor(live.width / drawRatio));
    vi.spyOn(window, "innerHeight", "get").mockImplementation(() => Math.floor(live.height / drawRatio));
    native.clientSize.mockReset().mockImplementation(() => live);
    native.resize.mockReset().mockImplementation((size: ToolsetWindowSize & { physicalSize?: ToolsetWindowSize }) => {
      const css = { width: Math.ceil(size.width), height: Math.ceil(size.height) };
      const page = size.physicalSize;
      const target = page && (Math.abs(page.width - css.width) > 1 || Math.abs(page.height - css.height) > 1) ? page : css;
      live = { ...target };
      window.dispatchEvent(new Event("resize"));
      return target;
    });
    native.invoke.mockReset().mockImplementation(async (command: string, payload: unknown) => {
      if (command === "current_window_logical_work_area") return { left: 0, top: 0, right: 1680, bottom: 981, physicalHeight: 981 };
      if (command === "resize_toolset_window") return native.resize(payload);
      if (command === "plugin:window|inner_size") return native.clientSize();
      if (command === "plugin:window|scale_factor") return 1;
      if (command === "window_logical_position") return { x: 0, y: 0, scale: 1 };
    });
    mockWindows("toolset-core-main");
    mockIPC(native.invoke);
  });

  afterEach(() => {
    clearMocks();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const settle = async () => {
    for (let step = 0; step < 4; step += 1) {
      await act(async () => { await new Promise(resolve => window.setTimeout(resolve, 75)); });
    }
  };
  const mount = async (props: { toolsetId?: string; resizable?: boolean } = {}) => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const render = (next: { toolsetId?: string; resizable?: boolean }) =>
      act(async () => root.render(createElement(PaletteWindow, { platform: "linux", ...next })));
    await render(props);
    await settle();
    return {
      render,
      unmount: async () => {
        await act(async () => root.unmount());
        container.remove();
      }
    };
  };
  const requests = () => native.resize.mock.calls.length;
  const readings = () => native.invoke.mock.calls.filter(([command]) => command === "plugin:window|scale_factor").length;
  const showTooltip = async () => {
    window.dispatchEvent(new CustomEvent(PALETTE_TOOLTIP_DOM_EVENT, {
      detail: { visible: true, ownerId: "probe", title: "Probe", anchor: { left: 10, top: 10, right: 30, bottom: 30 } }
    }));
    await settle();
  };
  const tooltipScale = () => {
    const shows = native.invoke.mock.calls.filter(([command, args]) =>
      command === "plugin:event|emit" && typeof (args as { event?: string })?.event === "string"
      && (args as { event: string }).event.includes("tooltip") && (args as { payload?: { title?: string } }).payload?.title === "Probe");
    const payload = (shows.at(-1)?.[1] as { payload?: { linuxContentScale?: number } } | undefined)?.payload;
    return { count: shows.length, scale: payload?.linuxContentScale };
  };

  // Main hidden at 100%, KDE set to 150%, Main shown: the one reading the show takes fails (a size
  // read error). Without a retry the toolbar kept its 100% frame with 150% content.
  it("measures again after a show whose only reading failed", async () => {
    live = { width: 1138, height: 128 };
    drawRatio = 1;
    const { unmount } = await mount();
    try {
      expect(live).toEqual({ width: 1306, height: 60 });
      visibility = "hidden";
      document.dispatchEvent(new Event("visibilitychange"));
      drawRatio = 1.5;
      await settle();
      expect(live).toEqual({ width: 1306, height: 60 });
      let failNext = true;
      native.clientSize.mockImplementation(() => {
        if (failNext) {
          failNext = false;
          throw new Error("inner_size failed");
        }
        return live;
      });
      visibility = "visible";
      document.dispatchEvent(new Event("visibilitychange"));
      await settle();
      await settle();
      expect(failNext).toBe(false);
      expect(live).toEqual({ width: 1959, height: 90 });
    } finally {
      await unmount();
    }
  });

  it("stops after the bounded retries where a reading never succeeds, with no extra resize or log", async () => {
    const error = vi.spyOn(console, "error");
    live = { width: 1138, height: 128 };
    drawRatio = 1;
    const { unmount } = await mount();
    try {
      expect(live).toEqual({ width: 1306, height: 60 });
      const fitted = requests();
      const before = readings();
      // From now on no reading measures a ratio (a viewport that is never laid out), while the
      // native frame still reads as fitted.
      vi.spyOn(window, "innerWidth", "get").mockReturnValue(0);
      vi.spyOn(window, "innerHeight", "get").mockReturnValue(0);
      visibility = "hidden";
      document.dispatchEvent(new Event("visibilitychange"));
      visibility = "visible";
      document.dispatchEvent(new Event("visibilitychange"));
      await settle();
      await settle();
      await settle();
      // The show's reading and its three retries, and then nothing more.
      expect(readings() - before).toBe(1 + 3);
      await settle();
      await settle();
      expect(readings() - before).toBe(1 + 3);
      expect(requests()).toBe(fitted);
      expect(error).not.toHaveBeenCalled();
    } finally {
      await unmount();
    }
  });

  it("never retries where no reading has ever measured a ratio", async () => {
    const error = vi.spyOn(console, "error");
    live = { width: 1138, height: 128 };
    drawRatio = 1;
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(0);
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(0);
    const { unmount } = await mount();
    try {
      await settle();
      await settle();
      // One fit at the CSS size, as before, and no reading beyond the ones the fit's own resize takes.
      expect(native.resize.mock.calls.map(([payload]) => payload)).toEqual([MAIN_CSS]);
      const taken = readings();
      expect(taken).toBeLessThanOrEqual(2);
      await settle();
      expect(readings()).toBe(taken);
      expect(error).not.toHaveBeenCalled();
    } finally {
      await unmount();
    }
  });

  // An effect restarted while its predecessor waited on the confirming reading: the older reading
  // came back after the new effect had settled the new ratio, and wrote the old one over it.
  it("keeps the ratio a restarted fit settled when the older fit's reading comes back late", async () => {
    live = { width: 1138, height: 128 };
    drawRatio = 1.5;
    const { render, unmount } = await mount({ toolsetId: "core.main" });
    try {
      expect(live).toEqual({ width: 1959, height: 90 });
      // KDE 150% -> 125% while the frame stays: the fit asks for a confirming reading, held here.
      let release: (() => void) | undefined;
      let read = 0;
      native.clientSize.mockImplementation(() => {
        read += 1;
        if (read !== 2) return live;
        return new Promise(resolve => { release = () => resolve(live); });
      });
      drawRatio = 1.25;
      window.dispatchEvent(new Event("resize"));
      await act(async () => { await new Promise(resolve => window.setTimeout(resolve, 100)); });
      expect(release).toBeDefined();
      // The sizing effect restarts (another toolset id) and settles 125% for itself.
      await render({ toolsetId: "core.arrows" });
      await settle();
      expect(live).toEqual({ width: 1633, height: 75 });
      // The older reading returns now, from the new frame.
      await act(async () => { release!(); });
      await settle();
      await showTooltip();
      expect(tooltipScale()).toEqual({ count: 1, scale: 1.25 });
    } finally {
      await unmount();
    }
  });

  // A resizable palette never runs the fit, so a reading kept for openings outlived a scale change
  // made while it was hidden (no resize follows one).
  it("takes a new opening reading on show in a resizable palette", async () => {
    live = { width: 600, height: 450 };
    drawRatio = 1.5;
    const { unmount } = await mount({ toolsetId: "core.molecularInspector", resizable: true });
    try {
      await showTooltip();
      expect(tooltipScale()).toEqual({ count: 1, scale: 1.5 });
      visibility = "hidden";
      document.dispatchEvent(new Event("visibilitychange"));
      drawRatio = 1.25;
      visibility = "visible";
      document.dispatchEvent(new Event("visibilitychange"));
      await showTooltip();
      expect(tooltipScale()).toEqual({ count: 2, scale: 1.25 });
    } finally {
      await unmount();
    }
  });
});
