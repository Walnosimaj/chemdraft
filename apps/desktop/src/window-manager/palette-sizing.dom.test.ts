// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { broadcastToolsetZoom, contentPhysicalSize, currentWindowLogicalWorkArea, fitCurrentPaletteWindow, monitorLogicalBoundsAt, monitorLogicalWorkAreaAt, type ToolsetWindowSize } from "./index";
import { PaletteWindow } from "../PaletteWindow";
import { createDesktopToolsetRegistry, desktopToolsetRegistry, getToolsetItemGroups, initialToolsetWindowSize } from "../toolsets";
import type { ShortcutPlatform } from "@chemdraft/shortcut-engine";

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  workArea: vi.fn(),
  boundsAt: vi.fn(),
  resize: vi.fn(),
  clientSize: vi.fn(),
  workAreaEvents: new Map<string, () => void>()
}));
vi.mock("./tauriEvents", async original => ({
  ...await original<typeof import("./tauriEvents")>(),
  listenTauriEvent: async () => () => {},
  listenCurrentWindowEvent: async (name: string, handler: () => void) => {
    native.workAreaEvents.set(name, handler);
    // Only the handler still registered under this name: a re-run effect's late cleanup must not
    // drop the listener its successor installed.
    return () => { if (native.workAreaEvents.get(name) === handler) native.workAreaEvents.delete(name); };
  },
  // Another window's events, recorded as "<label>:<event>" (the document's restore: main:tauri://resize).
  listenWindowEvent: async (label: string, name: string, handler: () => void) => {
    const key = `${label}:${name}`;
    native.workAreaEvents.set(key, handler);
    return () => { if (native.workAreaEvents.get(key) === handler) native.workAreaEvents.delete(key); };
  }
}));

describe("palette work-area sizing", () => {
  beforeEach(() => {
    native.workAreaEvents.clear();
    native.workArea.mockReset().mockResolvedValue(null);
    native.boundsAt.mockReset().mockResolvedValue(null);
    native.resize.mockReset().mockImplementation((size: ToolsetWindowSize) => size);
    native.clientSize.mockReset();
    native.invoke.mockReset().mockImplementation(async (command, payload) => {
      if (command === "current_window_logical_work_area") return native.workArea();
      if (command === "monitor_logical_bounds_at") return native.boundsAt(payload);
      if (command === "resize_toolset_window") return native.resize(payload);
      if (command === "plugin:window|inner_size") return native.clientSize();
    });
    mockWindows("toolset-core-main");
    mockIPC(native.invoke);
  });

  afterEach(() => {
    vi.useRealTimers();
    clearMocks();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  // The scale conversion itself is tested in Rust (monitor_query.rs).
  it("uses the native work area, which excludes OS chrome", async () => {
    const area = { left: -1920, top: 24, right: 0, bottom: 1040, physicalHeight: 1270 };
    native.workArea.mockResolvedValue(area);
    expect(await currentWindowLogicalWorkArea()).toEqual(area);
    expect(native.invoke).toHaveBeenCalledWith("current_window_logical_work_area", {});
  });

  it.each([
    ["fails", () => native.workArea.mockRejectedValue(new Error("No monitor"))],
    ["finds no monitor", () => native.workArea.mockResolvedValue(null)]
  ])("uses available screen dimensions when the monitor query %s", async (_case, arrange) => {
    arrange();
    vi.spyOn(window.screen, "availHeight", "get").mockReturnValue(720);
    vi.spyOn(window.screen, "availWidth", "get").mockReturnValue(1280);
    expect(await currentWindowLogicalWorkArea()).toEqual({ left: 0, top: 0, right: 1280, bottom: 720 });
  });

  it("asks the native side for the monitor under a point", async () => {
    native.boundsAt.mockResolvedValue({ left: 1920, top: 0, right: 4480, bottom: 1440 });
    expect(await monitorLogicalBoundsAt(2000, 100)).toEqual({ left: 1920, top: 0, right: 4480, bottom: 1440 });
    expect(native.boundsAt).toHaveBeenCalledWith({ x: 2000, y: 100 });
    native.boundsAt.mockResolvedValue(null);
    expect(await monitorLogicalBoundsAt(9000, 0)).toBeUndefined();
    native.boundsAt.mockRejectedValue(new Error("no runtime"));
    expect(await monitorLogicalBoundsAt(0, 0)).toBeUndefined();
  });

  it("reads the work area of the monitor under a point, and keeps the bounds to the whole monitor", async () => {
    const bounds = { left: 1920, top: 0, right: 4480, bottom: 1440 };
    const workArea = { left: 1920, top: 24, right: 4480, bottom: 1400 };
    native.boundsAt.mockResolvedValue({ ...bounds, workArea });
    expect(await monitorLogicalWorkAreaAt(2000, 1430)).toEqual(workArea);
    expect(native.boundsAt).toHaveBeenCalledWith({ x: 2000, y: 1430 });
    expect(await monitorLogicalBoundsAt(2000, 1430)).toEqual(bounds);
    // An older native side without the work area: the whole monitor is the fallback.
    native.boundsAt.mockResolvedValue(bounds);
    expect(await monitorLogicalWorkAreaAt(2000, 100)).toEqual(bounds);
    native.boundsAt.mockResolvedValue({ ...bounds, workArea: { left: 1920 } });
    expect(await monitorLogicalWorkAreaAt(2000, 100)).toEqual(bounds);
    native.boundsAt.mockResolvedValue(null);
    expect(await monitorLogicalWorkAreaAt(9000, 0)).toBeUndefined();
    native.boundsAt.mockRejectedValue(new Error("no runtime"));
    expect(await monitorLogicalWorkAreaAt(0, 0)).toBeUndefined();
  });

  it("caps an oversized inspector without supplying a replacement origin", async () => {
    await fitCurrentPaletteWindow({ width: 553, height: 1214 }, { left: 0, top: 24, right: 1920, bottom: 1040 });
    expect(native.invoke).toHaveBeenCalledExactlyOnceWith("resize_toolset_window", { width: 553, height: 1016 });
  });

  it("re-clamps the resizable inspector after native moves, scale changes, and work-area resizes", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    native.workArea.mockResolvedValue({ left: 0, top: 0, right: 1920, bottom: 1000 });
    vi.useFakeTimers();
    const root = createRoot(document.createElement("div"));
    const clampCalls = () => native.invoke.mock.calls.filter(([name]) => name === "clamp_current_inspector_frame");
    try {
      await act(async () => root.render(createElement(PaletteWindow, { toolsetId: "core.molecularInspector", resizable: true })));
      expect(native.invoke).toHaveBeenCalledWith("current_window_logical_work_area", {});
      for (const notify of [
        () => native.workAreaEvents.get("tauri://move")?.(),
        () => native.workAreaEvents.get("tauri://scale-change")?.(),
        () => window.dispatchEvent(new Event("resize"))
      ]) {
        const previousCalls = clampCalls().length;
        notify();
        notify();
        expect(clampCalls()).toHaveLength(previousCalls);
        await act(async () => vi.advanceTimersByTimeAsync(200));
        expect(clampCalls()).toHaveLength(previousCalls + 1);
      }
      native.workArea.mockResolvedValue({ left: 0, top: 0, right: 900, bottom: 600 });
      const previousCalls = clampCalls().length;
      await act(async () => vi.advanceTimersByTimeAsync(1200));
      expect(clampCalls()).toHaveLength(previousCalls + 1);
      expect(native.invoke.mock.calls.some(([name]) => name === "resize_toolset_window")).toBe(false);
    } finally {
      await act(async () => root.unmount());
      vi.useRealTimers();
    }
    expect(native.workAreaEvents.has("tauri://move")).toBe(false);
  });

  it("grants the native inspector clamp command only to inspector windows", () => {
    const tauriDir = join(dirname(fileURLToPath(import.meta.url)), "../../src-tauri");
    const command = "clamp_current_inspector_frame";
    const permission = "allow-clamp-current-inspector-frame";
    const manifest = readFileSync(join(tauriDir, "build.rs"), "utf8");
    expect(manifest).toContain(`"${command}"`);
    const resize = JSON.parse(readFileSync(join(tauriDir, "capabilities/toolset-window-size.json"), "utf8"));
    expect(resize.windows).toEqual(["toolset-*"]);
    expect(resize.permissions).toEqual(["allow-resize-toolset-window"]);
    const capability = JSON.parse(readFileSync(join(tauriDir, "capabilities/inspector-window-clamp.json"), "utf8"));
    expect(capability.windows).toEqual([
      "toolset-core-molecularInspector", "toolset-core-drawnStructureSettings", "toolset-core-ringInspector"
    ]);
    expect(capability.windows).not.toContain("toolset-core-main");
    expect(capability.permissions).toEqual([permission]);
    const generated = readFileSync(join(tauriDir, "permissions/autogenerated", `${command}.toml`), "utf8");
    expect(generated).toContain(`identifier = "${permission}"`);
    expect(generated).toContain(`commands.allow = ["${command}"]`);
  });

  it("uses the calling palette's live position and native work area for grip-rail recovery", () => {
    const nativeSource = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../src-tauri/src/lib.rs"), "utf8");
    const resize = nativeSource.split("fn resize_toolset_window(")[1]!.split("/// Pre-build")[0]!;
    expect(resize).toMatch(
      /let area = monitor_logical_work_area\(&monitor\);[\s\S]*let position = window\.outer_position\(\)[^\n]*\n\s*let origin = \(position\.x, position\.y\);[\s\S]*?plan_toolset_content_fit\(\s*origin,[\s\S]*?\(width, height\),\s*scale,\s*area,\s*physical_size,/,
    );
    // The placement itself is computed by plan_toolset_content_fit, from the live origin unless the
    // fit memory gives another source.
    const plan = resize.split("fn plan_toolset_content_fit(")[1] ?? "";
    // Toolbars are judged by their visible frame on Windows, so the placement also gets
    // palette.visible_edges() (rustfmt may put one argument per line).
    expect(plan).toMatch(
      /\.unwrap_or\(origin\);\s*let mut placement =\s*toolset_content_placement\(\s*source,\s*content,\s*scale,\s*area,\s*physical_size,\s*palette\.visible_edges\(\),?\s*\);/,
    );
    // A palette ChemDraft fitted to a smaller work area starts from its saved position (B9).
    expect(resize).toMatch(/memory\s*\.fitted\s*\.then\(\|\| content_fit_saved_toolset_state\(app, label\)\)/);
    expect(resize.match(/let area = /g)).toHaveLength(1);
    const reopen = nativeSource.split("fn clamp_toolset_frame<")[1]!.split("fn toolset_frame_in_work_area")[0]!;
    expect(reopen).toMatch(/toolset_work_area_for_origin\([\s\S]*toolset_frame_in_work_area\(/);
  });

  it("checks full display bounds before grip-rail visibility when restoring a logical inspector frame", () => {
    const nativeSource = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../src-tauri/src/lib.rs"), "utf8");
    const restore = nativeSource.split("fn clamp_toolset_frame<")[1]!.split("fn toolset_frame_in_work_area")[0]!;
    expect(restore).toMatch(/monitor_logical_bounds\(monitor\)[\s\S]*toolset_work_area_for_origin\(/);
    expect(restore).toMatch(/\.find\(\|\(bounds, _\)\|[\s\S]*\.contains\(&position\.y\)[\s\S]*\.or_else\([\s\S]*contains_grip_rail\(/);
  });

  it("recovers the Windows inspector from its native physical origin and applies the destination frame", () => {
    const nativeSource = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../src-tauri/src/lib.rs"), "utf8");
    const recover = nativeSource.split("#[cfg(windows)]\nfn recover_offscreen_toolset_window<")[1]
      ?.split("fn persisted_toolset_position<")[0] ?? "";
    expect(recover).toMatch(/window\.outer_position\(\)[\s\S]*plan_windows_toolset_recovery\([\s\S]*position: physical,[\s\S]*panel_full_size::apply\(&window, placement,/);
    const plan = nativeSource.split("fn plan_windows_toolset_recovery(")[1]
      ?.split("fn recover_offscreen_toolset_window<")[0] ?? "";
    expect(plan).toMatch(/ToolsetFrameOrigin::Physical\(physical, scale\)/);
  });

  it("samples the visible native palette instead of persisting queued move coordinates", () => {
    const nativeSource = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../src-tauri/src/lib.rs"), "utf8");
    const moved = nativeSource.split("WindowEvent::Moved(_) => {")[1]!.split("WindowEvent::CloseRequested")[0]!;
    // The Moved arm ignores the event's coordinates (`Moved(_)`), samples the visible native
    // position, and hands that sampled `position` to the off-screen-guarded save.
    expect(moved).toMatch(
      /let Some\(position\) = visible_toolset_physical_position\(window\) else[\s\S]*?toolset_off_screen::persist_toolset_position_on_screen\(\s*window,\s*&toolset_id,\s*position,/,
    );
    // The guarded save persists exactly the position it was given (or refuses an off-screen one).
    const offScreenSource = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../src-tauri/src/toolset_off_screen.rs"), "utf8");
    const guardedSave = offScreenSource.split("fn persist_toolset_position_on_screen<")[1]!.split("\n}\n")[0]!;
    expect(guardedSave).toMatch(/physical: tauri::PhysicalPosition<i32>,/);
    expect(guardedSave).toMatch(/super::persist_toolset_position\(window\.app_handle\(\), toolset_id, physical, scale\)/);
    const sample = nativeSource.split("fn visible_toolset_physical_position<")[1]!.split("fn current_toolset_window_position<")[0]!;
    expect(sample).toMatch(/!window\.is_visible\(\)[\s\S]*toolset_frame_is_transient\([\s\S]*return None;[\s\S]*window\.outer_position\(\)/);
  });

  it("fits a restored inspector frame to the work area before creating or showing the window", () => {
    const nativeSource = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../src-tauri/src/lib.rs"), "utf8");
    const open = nativeSource.split("fn ensure_toolset_window<")[1]!.split("fn install_toolset_input_focus<")[0]!;
    expect(open).toMatch(
      /let moved_to =\s*recover_offscreen_toolset_window\(app, &window, resizable, TOOLSET_REOPEN_PATH\);(?:\s*\/\/[^\n]*)*\s*if !palette_first_paint::reopened\(&label\) \{(?:\s*\/\/[^\n]*)*\s*if hidden \{\s*pin_palette_for_map\(app, &window, resizable, moved_to, [^)]*\);\s*\}\s*window\.show\(/,
    );
    // The creation clamp (which also records a squeezed saved frame as a fit) runs before the
    // builder is given the frame, and is clamp_toolset_frame underneath.
    expect(open).toMatch(/let \(position, width, height\) = clamp_creation_toolset_frame\([\s\S]*?\.inner_size\(width, height\)/);
    const creationClamp = nativeSource.split("fn clamp_creation_toolset_frame<")[1]!.split("\n}\n")[0]!;
    expect(creationClamp).toMatch(/let \(position, width, height, adjusted\) =\s*clamp_toolset_frame\(app, label, requested, size, resizable\);/);
    // Windows: clamp, build hidden through palette_first_paint, place, then the reveal is armed.
    expect(open).toMatch(
      /clamp_windows_toolset_frame\([\s\S]*?palette_first_paint::builder_step\([\s\S]*?builder\.build\(\)[\s\S]*?panel_full_size::apply\([\s\S]*?palette_first_paint::arm_toolbar\(&target\)/,
    );
    // The new window is never shown directly: only palette_first_paint reveals it. The creation path
    // (everything from the builder on) has no `.show(` call on any receiver.
    const creationStart = open.indexOf("let builder = utility_window_builder(");
    expect(creationStart).toBeGreaterThan(open.indexOf("palette_first_paint::reopened(&label)"));
    const creation = open.slice(creationStart);
    expect(creation).toContain("builder.build()");
    expect(creation).not.toMatch(/\.show\s*\(/);
    expect(creation).not.toMatch(/\bshow\s*\(\s*&?(?:window|target)\b/);
  });

  it("sends the requested size unchanged when it fits within the work area", async () => {
    await fitCurrentPaletteWindow({ width: 520, height: 600 }, { left: 0, top: 24, right: 1920, bottom: 1040 });
    expect(native.invoke).toHaveBeenCalledExactlyOnceWith("resize_toolset_window", { width: 520, height: 600 });
  });

  describe("Linux content fit of a palette wider than its window: natural size, never scrolled (#304)", () => {
    // The Main toolbar's natural content is 1311 px wide. On a 1024x768 screen, or at 150% on a
    // 1920 px screen (a 1280 CSS px work area), it is wider than the window's reported viewport.
    // Owner rule for toolbars: a fixed palette keeps its natural size; it is never shrunk, scaled,
    // wrapped or given a scrollbar, it may run off the screen, and the user drags it. jsdom has no
    // layout, so the shell and content body report a model of what WebKitGTK lays out. A body capped
    // the #469 way (overflow-x auto with a max-width) would report the capped width and add a 15 px
    // classic horizontal scrollbar to its auto height, so the size requests below would show it.
    // The 14 px grip rail sits beside the body (no title row above it), so the shell is the rail
    // plus the body, as tall as the body.
    const NATURAL_WIDTH = 1311;
    const GRIP_WIDTH = 14;
    const BODY_WIDTH = NATURAL_WIDTH - GRIP_WIDTH;
    const ROW_HEIGHT = 58;
    const SCROLLBAR = 15;
    const NATURAL_SIZE = { width: NATURAL_WIDTH, height: ROW_HEIGHT };

    const scrollerOf = (element: Element) =>
      (element.classList.contains("palette-window-content") ? element : element.querySelector(".palette-window-content")) as HTMLElement | null;
    const scrolling = (scroller: HTMLElement | null) =>
      scroller?.style.overflowX === "auto" || scroller?.style.overflowX === "scroll";
    const cappedWidth = (scroller: HTMLElement) => Math.min(BODY_WIDTH, Number.parseFloat(scroller.style.maxWidth) || BODY_WIDTH);
    const rect = (width: number, height: number) =>
      ({ x: 0, y: 0, left: 0, top: 0, width, height, right: width, bottom: height, toJSON: () => ({}) }) as DOMRect;

    const installLayoutModel = (scrollbar: number) => {
      vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
        if (this.classList.contains("palette-title")) return rect(GRIP_WIDTH, ROW_HEIGHT);
        if (!this.classList.contains("palette-window-shell")) return rect(0, 0);
        const scroller = scrollerOf(this);
        if (!scroller || !scrolling(scroller)) return rect(NATURAL_WIDTH, ROW_HEIGHT);
        return rect(GRIP_WIDTH + cappedWidth(scroller), ROW_HEIGHT + scrollbar);
      });
      const isScroller = (element: Element) => element.classList.contains("palette-window-content");
      vi.spyOn(Element.prototype, "scrollWidth", "get").mockImplementation(function (this: Element) {
        return isScroller(this) ? BODY_WIDTH : 0;
      });
      vi.spyOn(Element.prototype, "clientWidth", "get").mockImplementation(function (this: Element) {
        if (!isScroller(this)) return 0;
        return scrolling(this as HTMLElement) ? cappedWidth(this as HTMLElement) : BODY_WIDTH;
      });
      vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(function (this: Element) {
        return isScroller(this) ? ROW_HEIGHT : 0;
      });
      vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(function (this: Element) {
        return isScroller(this) ? ROW_HEIGHT : 0;
      });
      vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
        if (!isScroller(this)) return 0;
        return ROW_HEIGHT + (scrolling(this) ? scrollbar : 0);
      });
    };

    const resizeRequests = () => native.invoke.mock.calls
      .filter(([name]) => name === "resize_toolset_window")
      .map(([, payload]) => payload as { width: number; height: number });
    // A size-effect rerun (registry or settings state landing) may resend an identical size, which
    // is harmless; the distinct sizes in order are what the window actually went through.
    const distinctSizes = () => resizeRequests().filter((size, index, all) =>
      index === 0 || size.width !== all[index - 1]!.width || size.height !== all[index - 1]!.height);

    // Mount Main at the given platform and reported viewport width, then stand in for the native
    // resize that follows the first fit. Stub devicePixelRatio before calling this for a scaled case.
    // Requests stay in CSS pixels; the native target and the readback are integer physical pixels of
    // the requested (natural) size, whatever the work area: Rust no longer caps a palette's width
    // (toolset_content_placement). A viewport narrower than the content stands in for a window that
    // runs off a narrow screen. `scrollbar` is the horizontal scrollbar's thickness (0 for overlay).
    const mountMain = async (platform: "linux" | "macos" | "windows", windowWidth: number, scrollbar = SCROLLBAR) => {
      vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
      if (platform !== "windows") vi.stubGlobal("innerWidth", windowWidth);
      vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => window.setTimeout(() => callback(0), 0));
      vi.stubGlobal("cancelAnimationFrame", (handle: number) => window.clearTimeout(handle));
      native.workArea.mockResolvedValue({ left: 0, top: 0, right: windowWidth, bottom: 768 });
      const physical = ({ width, height }: ToolsetWindowSize): ToolsetWindowSize => ({
        width: Math.ceil(width * window.devicePixelRatio), height: Math.ceil(height * window.devicePixelRatio)
      });
      let liveSize: ToolsetWindowSize;
      native.clientSize.mockImplementation(() => liveSize);
      if (platform === "windows") {
        vi.spyOn(window, "innerWidth", "get").mockImplementation(() =>
          liveSize ? Math.floor(liveSize.width / window.devicePixelRatio) : windowWidth);
        vi.spyOn(window, "innerHeight", "get").mockImplementation(() =>
          liveSize ? Math.floor(liveSize.height / window.devicePixelRatio) : 768);
      }
      native.resize.mockImplementation((size: ToolsetWindowSize & { physicalSize?: ToolsetWindowSize }) => {
        // Native readback sees the applied frame before the test delivers the webview resize.
        liveSize = platform === "windows" && size.physicalSize ? size.physicalSize : physical(size);
        return liveSize;
      });
      installLayoutModel(scrollbar);
      const container = document.createElement("div");
      document.body.append(container);
      const root = createRoot(container);
      const settle = async () => {
        await act(async () => { await new Promise(resolve => window.setTimeout(resolve, 75)); });
      };
      await act(async () => root.render(createElement(PaletteWindow, { toolsetId: "core.main", platform })));
      await settle();
      const nativeResize = async () => {
        window.dispatchEvent(new Event("resize"));
        await settle();
      };
      // The native window moves to a monitor with this work area; the viewport keeps its width (a
      // move alone never resizes it).
      const moveToWorkArea = async (right: number, bottom: number) => {
        native.workArea.mockResolvedValue({ left: 0, top: 0, right, bottom });
        native.workAreaEvents.get("tauri://move")?.();
        await settle();
      };
      // The webview reports a resize to this width. On macOS and Windows the native client frame
      // changed with it; on Linux only the reported viewport did (the native frame still matches the
      // target), which is what a window running off a narrow screen reports.
      const nativeResizeTo = async (width: number) => {
        if (platform !== "linux") liveSize = { ...liveSize, width: Math.ceil(width * window.devicePixelRatio) };
        if (platform !== "windows") vi.stubGlobal("innerWidth", width);
        await nativeResize();
      };
      // Actual stale native geometry: something outside the fit overwrote the client frame.
      const overwriteNativeFrame = (size: ToolsetWindowSize) => {
        liveSize = physical(size);
      };
      await nativeResize();
      const shell = container.querySelector<HTMLElement>(".palette-window-shell")!;
      const scroller = container.querySelector<HTMLElement>(".palette-window-content")!;
      const unmount = async () => {
        await act(async () => root.unmount());
        container.remove();
      };
      return {
        shell, scroller, settle, nativeResize, moveToWorkArea, nativeResizeTo, overwriteNativeFrame, unmount,
        liveSize: () => liveSize
      };
    };

    // Never the #469 sideways scroller, and never shrunk or scaled: the body keeps its natural box.
    const expectNaturalAndUnscrolled = (scroller: HTMLElement) => {
      expect(scroller.style.overflowX).toBe("");
      expect(scroller.style.maxWidth).toBe("");
      expect(scroller.style.width).toBe("");
      expect(scroller.style.transform).toBe("");
      expect(scroller.style.getPropertyValue("zoom")).toBe("");
      expect(scroller.hasAttribute("data-palette-horizontal-overflow")).toBe(false);
    };

    it.each([
      ["a 1024 px viewport at 100%", 1024, 1, { width: 1311, height: 58 }],
      // 1311 x 58 CSS px at 150% covers 1966.5 x 87 physical px: 1967 x 87 whole pixels.
      ["a 1280 px viewport at 150%", 1280, 1.5, { width: 1967, height: 87 }]
    ] as const)("keeps the fixed Linux Main toolbar at its natural size with no sideways scrollbar in %s", async (_case, windowWidth, scale, physicalSize) => {
      vi.stubGlobal("devicePixelRatio", scale);
      const html = document.documentElement;
      const page = document.body;
      // Distinct pre-mount values, so unmount must give each element back its own.
      html.style.overflow = "auto";
      page.style.overflow = "scroll";
      try {
        const { shell, scroller, nativeResize, liveSize, unmount } = await mountMain("linux", windowWidth);
        try {
          // After the resize event that follows the first fit.
          expectNaturalAndUnscrolled(scroller);
          // Every tool sits in the body at its natural place, none behind a scroll offset.
          const tools = shell.querySelectorAll<HTMLElement>("[data-command-id]");
          expect(tools.length).toBeGreaterThan(0);
          for (const tool of Array.from(tools)) expect(scroller.contains(tool)).toBe(true);
          expect(scroller.scrollLeft).toBe(0);
          // The palette's document clips an overhang rather than scrolling it.
          expect(html.style.overflow).toBe("hidden");
          expect(page.style.overflow).toBe("hidden");
          // Only the natural size is ever asked for: no capped width, no scrollbar height.
          expect(distinctSizes()).toEqual([NATURAL_SIZE]);
          expect(liveSize()).toEqual(physicalSize);
          // No resize loop: later resizes ask for nothing new.
          const settled = resizeRequests().length;
          await nativeResize();
          await nativeResize();
          expect(resizeRequests()).toHaveLength(settled);
          expect(distinctSizes()).toEqual([NATURAL_SIZE]);
          expectNaturalAndUnscrolled(scroller);
        } finally {
          await unmount();
        }
        // Unmounting gives each document element back its own overflow.
        expect(html.style.overflow).toBe("auto");
        expect(page.style.overflow).toBe("scroll");
      } finally {
        html.style.overflow = "";
        page.style.overflow = "";
      }
    });

    it.each(["macos", "windows"] as const)("leaves the same 1024 px window unchanged on %s", async platform => {
      const { scroller, nativeResize, unmount } = await mountMain(platform, 1024);
      try {
        await nativeResize();
        expectNaturalAndUnscrolled(scroller);
        expect(document.documentElement.style.overflow).toBe("");
        expect(document.body.style.overflow).toBe("");
        expect(distinctSizes()).toEqual([platform === "windows" ? { ...NATURAL_SIZE, physicalSize: NATURAL_SIZE } : NATURAL_SIZE]);
      } finally {
        await unmount();
      }
    });

    it("re-sends the natural size once when a Linux palette moves to a wider work area, and never scrolls", async () => {
      const { scroller, nativeResize, moveToWorkArea, nativeResizeTo, unmount } = await mountMain("linux", 1024);
      try {
        expectNaturalAndUnscrolled(scroller);
        const before = resizeRequests().length;
        await moveToWorkArea(1680, 1050);
        // The natural size did not change, but the monitor did: the size is re-sent once so Rust
        // re-runs its placement against the new work area.
        expect(resizeRequests().slice(before)).toEqual([NATURAL_SIZE]);
        await nativeResizeTo(NATURAL_WIDTH);
        expectNaturalAndUnscrolled(scroller);
        // Settled: the resize after the fit, and further moves on the same monitor, send nothing.
        await nativeResize();
        await moveToWorkArea(1680, 1050);
        expect(resizeRequests().slice(before)).toEqual([NATURAL_SIZE]);
        expectNaturalAndUnscrolled(scroller);
      } finally {
        await unmount();
      }
    });

    it("keeps the natural width when a Linux palette moves to a narrower work area", async () => {
      const { scroller, nativeResize, moveToWorkArea, nativeResizeTo, unmount } = await mountMain("linux", 1680);
      try {
        expectNaturalAndUnscrolled(scroller);
        const before = resizeRequests().length;
        await moveToWorkArea(1024, 768);
        // Re-sent for the new work area, still at the natural width.
        expect(resizeRequests().slice(before)).toEqual([NATURAL_SIZE]);
        // The viewport now reports the narrow screen; the native frame still matches its target.
        await nativeResizeTo(1024);
        await nativeResize();
        expect(resizeRequests().slice(before)).toEqual([NATURAL_SIZE]);
        expectNaturalAndUnscrolled(scroller);
      } finally {
        await unmount();
      }
    });

    it("re-sends a verified Linux fit only when the native frame itself goes stale, not for a viewport-only change", async () => {
      const { scroller, nativeResize, nativeResizeTo, overwriteNativeFrame, liveSize, unmount } = await mountMain("linux", 1680);
      try {
        const before = resizeRequests().length;
        // The reported viewport shrinks and grows while the native frame keeps its target.
        await nativeResizeTo(1024);
        await nativeResizeTo(1280);
        await nativeResizeTo(1680);
        expect(resizeRequests()).toHaveLength(before);
        expectNaturalAndUnscrolled(scroller);
        // The native frame itself was overwritten (in either dimension): the same natural size once.
        overwriteNativeFrame({ width: 1024, height: ROW_HEIGHT });
        await nativeResize();
        expect(resizeRequests().slice(before)).toEqual([NATURAL_SIZE]);
        expect(liveSize()).toEqual(NATURAL_SIZE);
        overwriteNativeFrame({ width: NATURAL_WIDTH, height: ROW_HEIGHT + SCROLLBAR });
        await nativeResize();
        expect(resizeRequests().slice(before)).toEqual([NATURAL_SIZE, NATURAL_SIZE]);
        // Settled again: nothing more.
        await nativeResize();
        await nativeResizeTo(1024);
        expect(resizeRequests()).toHaveLength(before + 2);
        expectNaturalAndUnscrolled(scroller);
      } finally {
        await unmount();
      }
    });

    // A panel added, removed or resized changes the work area with no move, resize or scale event.
    // Only the interval is faked, so the palette's frame callbacks still run on real timeouts.
    const withWorkAreaPoll = async (run: (pollTick: () => Promise<void>) => Promise<void>) => {
      vi.spyOn(document, "hidden", "get").mockReturnValue(false);
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
      const pollTick = async () => {
        await act(async () => {
          vi.advanceTimersByTime(1000);
          await new Promise(resolve => window.setTimeout(resolve, 75));
        });
      };
      try {
        await run(pollTick);
      } finally {
        vi.useRealTimers();
      }
    };

    it("re-fits a Linux palette once when only its work area changes", async () => {
      await withWorkAreaPoll(async pollTick => {
        const { scroller, nativeResizeTo, unmount } = await mountMain("linux", 1024);
        try {
          expectNaturalAndUnscrolled(scroller);
          const before = resizeRequests().length;
          // Unchanged work area: the poll asks for nothing.
          await pollTick();
          expect(resizeRequests()).toHaveLength(before);
          // A panel went away: the work area widens, but the window neither moves nor resizes.
          native.workArea.mockResolvedValue({ left: 0, top: 0, right: 1680, bottom: 1050 });
          await pollTick();
          expect(resizeRequests().slice(before)).toEqual([NATURAL_SIZE]);
          await nativeResizeTo(NATURAL_WIDTH);
          expectNaturalAndUnscrolled(scroller);
          // No loop: later polls of the same work area re-send nothing.
          await pollTick();
          await pollTick();
          expect(resizeRequests().slice(before)).toEqual([NATURAL_SIZE]);
          // A panel came back: re-fitted once more, still at the natural width, without being moved.
          native.workArea.mockResolvedValue({ left: 0, top: 0, right: 1024, bottom: 768 });
          await pollTick();
          expect(resizeRequests().slice(before)).toEqual([NATURAL_SIZE, NATURAL_SIZE]);
          expectNaturalAndUnscrolled(scroller);
        } finally {
          await unmount();
        }
      });
    });

    describe("a live resolution change that leaves the window where it is", () => {
      // 1.2.2 VM retest (KDE Plasma, XWayland): Main at x = 0, 1311 px wide, and 1680 -> 1280 or
      // 1024 neither moves nor resizes the window and fires no tauri://move, tauri://scale-change or
      // webview resize. Nothing re-ran the fit for 20 s and more, until the pointer entered it.
      const changeResolution = async (settle: () => Promise<void>, right: number, bottom: number) => {
        native.workArea.mockResolvedValue({ left: 0, top: 0, right, bottom });
        // No native event: the work area is all that changed.
        await settle();
      };

      it("refits a Linux Main toolbar within one poll, both ways, at its natural size, and then sends nothing more", async () => {
        await withWorkAreaPoll(async pollTick => {
          const { scroller, settle, nativeResize, nativeResizeTo, unmount } = await mountMain("linux", 1680);
          try {
            expectNaturalAndUnscrolled(scroller);
            const before = resizeRequests().length;

            // Silent shrink.
            await changeResolution(settle, 1024, 768);
            // Nothing else would ever re-run the fit: this is the gap the poll closes.
            expect(resizeRequests()).toHaveLength(before);
            await pollTick();
            expect(resizeRequests().slice(before)).toEqual([NATURAL_SIZE]);
            await nativeResizeTo(1024);
            expectNaturalAndUnscrolled(scroller);
            // Settled: further polls on the same work area and the resize after the fit send nothing.
            await nativeResize();
            await pollTick();
            await pollTick();
            expect(resizeRequests()).toHaveLength(before + 1);

            // Silent grow.
            await changeResolution(settle, 1680, 1050);
            expect(resizeRequests()).toHaveLength(before + 1);
            await pollTick();
            expect(resizeRequests().slice(before)).toEqual([NATURAL_SIZE, NATURAL_SIZE]);
            await nativeResizeTo(NATURAL_WIDTH);
            expectNaturalAndUnscrolled(scroller);
            await nativeResize();
            await pollTick();
            await pollTick();
            expect(resizeRequests()).toHaveLength(before + 2);
          } finally {
            await unmount();
          }
        });
      });

      it("refits directly when the window runs no animation frames", async () => {
        await withWorkAreaPoll(async pollTick => {
          const { settle, unmount } = await mountMain("linux", 1680);
          try {
            const before = resizeRequests().length;
            // A window the compositor is not repainting: requestAnimationFrame never calls back.
            const frames = vi.fn(() => 0);
            vi.stubGlobal("requestAnimationFrame", frames);
            await changeResolution(settle, 1024, 768);
            await pollTick();
            expect(resizeRequests().slice(before)).toEqual([NATURAL_SIZE]);
            expect(frames).not.toHaveBeenCalled();
            // Accepted: later polls on the same work area send nothing.
            await pollTick();
            await pollTick();
            expect(resizeRequests()).toHaveLength(before + 1);
          } finally {
            await unmount();
          }
        });
      });

      it("retries a refit the native side skipped on the next poll, and records the area only once it is accepted", async () => {
        await withWorkAreaPoll(async pollTick => {
          const { settle, unmount } = await mountMain("linux", 1680);
          try {
            const before = resizeRequests().length;
            // A transient frame (the document minimized mid-switch): resize_toolset_window skips the
            // resize once and returns no target.
            const answer = native.invoke.getMockImplementation()!;
            let refusals = 1;
            native.invoke.mockImplementation(async (command, payload) => {
              if (command === "resize_toolset_window" && refusals > 0) {
                refusals -= 1;
                return null;
              }
              return answer(command, payload);
            });
            await changeResolution(settle, 1024, 768);
            await pollTick();
            expect(refusals).toBe(0);
            await pollTick();
            expect(resizeRequests().slice(before)).toEqual([NATURAL_SIZE, NATURAL_SIZE]);
            // Accepted now: later polls on the same work area send nothing.
            await pollTick();
            await pollTick();
            expect(resizeRequests()).toHaveLength(before + 2);
          } finally {
            await unmount();
          }
        });
      });

      it("compares with the last accepted fit, so a silent return after a move between polls still refits", async () => {
        await withWorkAreaPoll(async pollTick => {
          const { moveToWorkArea, nativeResizeTo, settle, unmount } = await mountMain("linux", 1680);
          try {
            const before = resizeRequests().length;
            // Between two polls: a move fits Main to a 1024 screen, then the work area silently
            // returns to 1680 (no move, resize or scale event).
            await moveToWorkArea(1024, 768);
            await nativeResizeTo(1024);
            const afterMove = resizeRequests().length;
            expect(afterMove).toBeGreaterThan(before);
            await changeResolution(settle, 1680, 1050);
            expect(resizeRequests()).toHaveLength(afterMove);
            // The poll's earlier read was 1680, but the last accepted fit was for 1024: refit.
            await pollTick();
            expect(resizeRequests().slice(afterMove)).toEqual([NATURAL_SIZE]);
          } finally {
            await unmount();
          }
        });
      });

      it("records the area the accepted fit used, not the one the poll read", async () => {
        await withWorkAreaPoll(async pollTick => {
          const { settle, unmount } = await mountMain("linux", 1680);
          try {
            const before = resizeRequests().length;
            await changeResolution(settle, 1024, 768);
            // The poll reads the new 1024 area, but the fit it starts re-reads a stale 1280 one.
            native.workArea
              .mockResolvedValueOnce({ left: 0, top: 0, right: 1024, bottom: 768 })
              .mockResolvedValueOnce({ left: 0, top: 0, right: 1280, bottom: 768 });
            await pollTick();
            expect(resizeRequests().slice(before)).toEqual([NATURAL_SIZE]);
            // That fit was for 1280, so the 1024 read on the next poll is still a change.
            await pollTick();
            expect(resizeRequests().slice(before)).toEqual([NATURAL_SIZE, NATURAL_SIZE]);
            // Fitted to 1024 now: later polls send nothing.
            await pollTick();
            await pollTick();
            expect(resizeRequests()).toHaveLength(before + 2);
          } finally {
            await unmount();
          }
        });
      });

      it("refits directly on a scale change alone when the window runs no animation frames", async () => {
        await withWorkAreaPoll(async pollTick => {
          const { liveSize, unmount } = await mountMain("linux", 1680);
          try {
            const before = resizeRequests().length;
            const frames = vi.fn(() => 0);
            vi.stubGlobal("requestAnimationFrame", frames);
            // Same work area, new scale, and no tauri://scale-change reached the fit.
            vi.stubGlobal("devicePixelRatio", (window.devicePixelRatio || 1) * 2);
            await pollTick();
            expect(resizeRequests().slice(before)).toEqual([NATURAL_SIZE]);
            expect(liveSize()).toEqual({ width: NATURAL_WIDTH * 2, height: ROW_HEIGHT * 2 });
            expect(frames).not.toHaveBeenCalled();
            await pollTick();
            await pollTick();
            expect(resizeRequests()).toHaveLength(before + 1);
          } finally {
            await unmount();
          }
        });
      });

      it("polls nothing while the palette is hidden, and refits once it is shown", async () => {
        await withWorkAreaPoll(async pollTick => {
          const { settle, unmount } = await mountMain("linux", 1680);
          const hidden = vi.spyOn(document, "hidden", "get");
          try {
            const before = resizeRequests().length;
            hidden.mockReturnValue(true);
            await changeResolution(settle, 1024, 768);
            await pollTick();
            expect(resizeRequests()).toHaveLength(before);
            hidden.mockReturnValue(false);
            await pollTick();
            expect(resizeRequests().slice(before)).toEqual([NATURAL_SIZE]);
          } finally {
            await unmount();
          }
        });
      });
    });

    it.each(["macos", "windows"] as const)("does not poll a content-fit palette's work area on %s", async platform => {
      await withWorkAreaPoll(async pollTick => {
        const { unmount } = await mountMain(platform, 1024);
        try {
          const before = resizeRequests().length;
          const workAreaReads = native.workArea.mock.calls.length;
          native.workArea.mockResolvedValue({ left: 0, top: 0, right: 1680, bottom: 1050 });
          await pollTick();
          await pollTick();
          expect(resizeRequests()).toHaveLength(before);
          expect(native.workArea.mock.calls).toHaveLength(workAreaReads);
        } finally {
          await unmount();
        }
      });
    });

    it("asks for no scrollbar height with an overlay scrollbar either, narrow or wide", async () => {
      const { scroller, nativeResize, moveToWorkArea, nativeResizeTo, unmount } = await mountMain("linux", 1024, 0);
      try {
        await nativeResize();
        expectNaturalAndUnscrolled(scroller);
        expect(distinctSizes()).toEqual([NATURAL_SIZE]);
        await moveToWorkArea(1680, 1050);
        await nativeResizeTo(NATURAL_WIDTH);
        expectNaturalAndUnscrolled(scroller);
        expect(distinctSizes()).toEqual([NATURAL_SIZE]);
      } finally {
        await unmount();
      }
    });

    it.each(["macos", "windows"] as const)("only re-sends when a native resize changes the verified size on %s", async platform => {
      const { scroller, nativeResize, moveToWorkArea, nativeResizeTo, unmount } = await mountMain(platform, 1024);
      try {
        const before = resizeRequests().length;
        await moveToWorkArea(1680, 1050);
        native.workAreaEvents.get("tauri://scale-change")?.();
        await nativeResizeTo(NATURAL_WIDTH);
        await moveToWorkArea(1024, 768);
        expect(resizeRequests()).toHaveLength(before);
        await nativeResizeTo(1024);
        await nativeResize();
        // The overwritten native client width no longer matches the verified fit.
        expect(resizeRequests()).toHaveLength(before + 1);
        expectNaturalAndUnscrolled(scroller);
      } finally {
        await unmount();
      }
    });

    it("gives a Linux palette that fits its window no scrollbar", async () => {
      const { scroller, nativeResize, unmount } = await mountMain("linux", 1400);
      try {
        await nativeResize();
        expectNaturalAndUnscrolled(scroller);
        expect(distinctSizes()).toEqual([NATURAL_SIZE]);
      } finally {
        await unmount();
      }
    });
  });

  describe("fixed palette fit", () => {
    const main = desktopToolsetRegistry.require("core.main");
    // Main's shell with the grip-rail chrome (was 1423x85 with the title row): 22px shorter for the
    // removed title row and 3px for the top margin (7px -> 4px); 39px narrower for the left grip
    // column (23px -> 18px to the first tool) and the right edge (the trailing divider cell, its gap
    // and 10px padding, 38px, -> a 4px margin). Then 56px narrower (1384 -> 1328, derived, not
    // re-measured): Document Zoom spans four cells, not six, so its block before the first divider
    // loses two 24px columns and their 4px gaps. Then 28px narrower (1328 -> 1300, derived): the
    // style widget spans the 11 cells it draws, not 12, so one 24px column and its 4px gap go.
    const MAIN_FIT = { width: 1300, height: 60 };
    const WINDOWS_MAIN_FIT = { width: 1306, height: 60 };
    const SMALL_VIEWPORT = { width: 200, height: 400 };
    const TEXT_SCALE_FIT = { width: 2041, height: 94 };
    const windowsScales = [
      [1, 1, 1306, 60],
      [1, 1.25, 1633, 75],
      [1, 1.5, 1959, 90],
      [1.25, 1.5625, 2041, 94],
      [1.25, 1.875, 2449, 113],
      [2, 2, 2612, 120]
    ] as const;

    async function mountMain({
      platform = "macos",
      registry = desktopToolsetRegistry,
      initial,
      measured = MAIN_FIT,
      pageRatio = 2,
      displayScale,
      physicalWorkHeight,
      viewportOverride,
      nativeTarget,
      shouldApply = (_attempt: number) => true,
      appliedTarget = (target: ToolsetWindowSize, _attempt: number) => target
    }: {
      platform?: ShortcutPlatform;
      registry?: ReturnType<typeof createDesktopToolsetRegistry>;
      initial: ToolsetWindowSize;
      measured?: ToolsetWindowSize;
      pageRatio?: number;
      displayScale?: number;
      physicalWorkHeight?: number;
      viewportOverride?: ToolsetWindowSize;
      nativeTarget?: ToolsetWindowSize;
      shouldApply?: (attempt: number) => boolean;
      appliedTarget?: (target: ToolsetWindowSize, attempt: number) => ToolsetWindowSize;
    }) {
      // Load the native API before advancing fake time through the resize/readback sequence.
      await import("@tauri-apps/api/window");
      const physical = (size: ToolsetWindowSize) => {
        const width = size.width * window.devicePixelRatio;
        const height = size.height * window.devicePixelRatio;
        return platform === "windows" ? { width: Math.ceil(width), height: Math.ceil(height) } : { width, height };
      };
      vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
      vi.stubGlobal("devicePixelRatio", pageRatio);
      vi.spyOn(document, "hidden", "get").mockReturnValue(false);
      native.workArea.mockResolvedValue({
        left: 0, top: 0, right: 2560,
        bottom: physicalWorkHeight === undefined ? 1440 : physicalWorkHeight / (displayScale ?? pageRatio),
        ...(physicalWorkHeight === undefined ? {} : { physicalHeight: physicalWorkHeight })
      });
      // jsdom has no layout. Model the intrinsic shell and the cap on a scrollable body.
      vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
        if (!this.matches(".palette-window-shell")) return new DOMRect();
        const body = this.querySelector<HTMLElement>(".palette-window-content");
        const cap = physicalWorkHeight === undefined ? measured.height : Number.parseFloat(body?.style.maxHeight ?? "");
        return new DOMRect(0, 0, measured.width, Math.min(measured.height, cap));
      });
      if (physicalWorkHeight !== undefined) {
        vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(function (this: Element) {
          return this.matches(".palette-window-content") ? measured.height : 0;
        });
      }
      let live = physical(initial);
      const viewport = (axis: keyof ToolsetWindowSize) => {
        const css = live[axis] / window.devicePixelRatio;
        return platform === "windows" ? (viewportOverride?.[axis] ?? Math.floor(css)) : css;
      };
      vi.spyOn(window, "innerWidth", "get").mockImplementation(() => viewport("width"));
      vi.spyOn(window, "innerHeight", "get").mockImplementation(() => viewport("height"));
      native.clientSize.mockImplementation(() => live);
      native.resize.mockImplementation((size: ToolsetWindowSize & { physicalSize?: ToolsetWindowSize }) => {
        const scale = displayScale ?? window.devicePixelRatio;
        let target = { width: size.width * scale, height: size.height * scale };
        if (platform === "windows") {
          const requested = size.physicalSize ?? { width: Math.round(target.width), height: Math.round(target.height) };
          target = nativeTarget ?? {
            width: requested.width, height: Math.min(requested.height, physicalWorkHeight ?? Infinity)
          };
        }
        const attempt = native.resize.mock.calls.length;
        if (shouldApply(attempt)) {
          live = appliedTarget(target, attempt);
          window.dispatchEvent(new Event("resize"));
        }
        return target;
      });
      const container = document.createElement("div");
      document.body.append(container);
      const root = createRoot(container);
      const settle = (ms = 250) => act(async () => vi.advanceTimersByTimeAsync(ms));
      const unmount = async () => {
        await act(async () => root.unmount());
        container.remove();
      };
      vi.useFakeTimers();
      await act(async () => root.render(createElement(PaletteWindow, {
        toolsetId: main.id, platform, initialRegistry: registry
      })));
      return {
        container,
        settle,
        unmount,
        live: () => live,
        overwriteFrame: (size: ToolsetWindowSize) => {
          live = physical(size);
          native.workAreaEvents.get("tauri://resize")?.();
        }
      };
    }

    it.each(windowsScales)("fits Windows Main at display %s and page ratio %s in %s × %s physical pixels", async (displayScale, pageRatio, width, height) => {
      const physicalSize = { width, height };
      expect(contentPhysicalSize(WINDOWS_MAIN_FIT, pageRatio)).toEqual(physicalSize);
      const { live, settle, unmount } = await mountMain({
        platform: "windows", displayScale, pageRatio, initial: SMALL_VIEWPORT, measured: WINDOWS_MAIN_FIT
      });
      try {
        await settle();
        expect(live()).toEqual(physicalSize);
        expect(native.resize.mock.calls).toEqual([[{ ...WINDOWS_MAIN_FIT, physicalSize }]]);
        expect(window.innerWidth).toBeGreaterThanOrEqual(WINDOWS_MAIN_FIT.width);
        expect(window.innerHeight).toBeGreaterThanOrEqual(WINDOWS_MAIN_FIT.height);
      } finally {
        await unmount();
      }
    });

    it.each([0, -1, NaN, Infinity])("uses a 1:1 page ratio for invalid ratio %s", ratio => {
      expect(contentPhysicalSize(WINDOWS_MAIN_FIT, ratio)).toEqual(WINDOWS_MAIN_FIT);
    });

    it("fits 1306 × 60 CSS pixels on macOS at 2× with the logical payload", async () => {
      const { live, settle, unmount } = await mountMain({
        initial: SMALL_VIEWPORT, measured: WINDOWS_MAIN_FIT, displayScale: 2, pageRatio: 2
      });
      try {
        await settle();
        expect(live()).toEqual({ width: 2612, height: 120 });
        expect(native.resize.mock.calls).toEqual([[WINDOWS_MAIN_FIT]]);
      } finally {
        await unmount();
      }
    });

    it("caps the scrollable body using the physical work area and the Windows page ratio", async () => {
      const { container, live, settle, unmount } = await mountMain({
        platform: "windows", displayScale: 1.25, pageRatio: 1.5625, initial: SMALL_VIEWPORT,
        physicalWorkHeight: 1000, measured: { width: 1306, height: 900 }
      });
      try {
        await settle();
        const body = container.querySelector<HTMLElement>(".palette-window-content")!;
        expect(body.scrollHeight).toBe(900);
        expect(body.style.maxHeight).toBe("640px");
        expect(live().height).toBe(1000);
        expect(window.innerHeight).toBe(640);
        expect(native.resize.mock.calls).toEqual([[{
          width: 1306, height: 640, physicalSize: { width: 2041, height: 1000 }
        }]]);
      } finally {
        await unmount();
      }
    });

    it.each(["width", "height"] as const)("retries when the Windows client %s is one physical pixel short", async axis => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      const { live, settle, unmount } = await mountMain({
        platform: "windows", displayScale: 1.25, pageRatio: 1.5625, initial: SMALL_VIEWPORT,
        measured: WINDOWS_MAIN_FIT, viewportOverride: WINDOWS_MAIN_FIT, nativeTarget: TEXT_SCALE_FIT,
        appliedTarget: (target, attempt) => attempt === 1 ? { ...target, [axis]: target[axis] - 1 } : target
      });
      try {
        await settle();
        expect(native.resize).toHaveBeenCalledTimes(2);
        expect(live()).toEqual(TEXT_SCALE_FIT);
        expect([window.innerWidth, window.innerHeight]).toEqual([1306, 60]);
        expect(error).not.toHaveBeenCalled();
      } finally {
        await unmount();
      }
    });

    it("exhausts three fits if the Windows viewport stays short despite a matching native frame", async () => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      const { live, settle, unmount } = await mountMain({
        platform: "windows", displayScale: 1.25, pageRatio: 1.5625, initial: SMALL_VIEWPORT,
        measured: WINDOWS_MAIN_FIT, viewportOverride: { width: 1046, height: 48 }, nativeTarget: TEXT_SCALE_FIT
      });
      try {
        await settle();
        expect(live()).toEqual(TEXT_SCALE_FIT);
        expect(native.resize).toHaveBeenCalledTimes(3);
        for (let event = 0; event < 3; event += 1) {
          window.dispatchEvent(new Event("resize"));
          await settle();
        }
        expect(native.resize).toHaveBeenCalledTimes(3);
        expect(error).toHaveBeenCalledExactlyOnceWith(
          "[palette-size] core.main failed to fit after 3 attempts (target 2041x94 physical px, live 1046x48 CSS px (webview))"
        );
      } finally {
        await unmount();
      }
    });

    it("never verifies an earlier Windows target after a later attempt's WebView2 refresh failed", async () => {
      // win-toolbar-fit-edge-cases (Sol, round 2): the first attempt's frame has not settled when it
      // is read back; the second attempt's frame change lands, but its WebView2 bounds refresh fails.
      // The frame now matches the first attempt's target, which must not verify the fit: the page
      // may still be clipped, so a third attempt runs.
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      const { live, settle, unmount } = await mountMain({
        platform: "windows", displayScale: 1.25, pageRatio: 1.25, initial: SMALL_VIEWPORT,
        measured: WINDOWS_MAIN_FIT, shouldApply: attempt => attempt > 1
      });
      const applyFrame = native.resize.getMockImplementation()!;
      native.resize.mockImplementation((size: ToolsetWindowSize) => {
        const target = applyFrame(size);
        if (native.resize.mock.calls.length === 2) throw new Error("WebView2 bounds refresh failed");
        return target;
      });
      try {
        await settle();
        expect(live()).toEqual({ width: 1633, height: 75 });
        expect(native.resize).toHaveBeenCalledTimes(3);
        expect(error).not.toHaveBeenCalled();
      } finally {
        await unmount();
      }
    });

    it.each(["macos", "linux"] as const)("still verifies an earlier target settling after a later failed request on %s", async platform => {
      // win-toolbar-fit-edge-cases (round 3): the failed-attempt target reset is Windows-only (the
      // WebView2 refresh failure). Elsewhere the first attempt's frame settles during the second,
      // failed request and is verified as fitted, as before.
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      const { live, settle, unmount } = await mountMain({
        platform, initial: { width: 200, height: 400 }, shouldApply: attempt => attempt > 1
      });
      const applyFrame = native.resize.getMockImplementation()!;
      native.resize.mockImplementation((size: ToolsetWindowSize) => {
        const target = applyFrame(size);
        if (native.resize.mock.calls.length === 2) throw new Error("resize request failed");
        return target;
      });
      try {
        await settle();
        expect(live()).toEqual({ width: 2600, height: 120 });
        expect(native.resize).toHaveBeenCalledTimes(2);
        expect(error).not.toHaveBeenCalled();
      } finally {
        await unmount();
      }
    });

    it("refits an unchanged Windows shell after a page-only ratio change", async () => {
      const oldQuery = new EventTarget();
      const newQuery = new EventTarget();
      const removeOld = vi.spyOn(oldQuery, "removeEventListener");
      const removeNew = vi.spyOn(newQuery, "removeEventListener");
      const matchMedia = vi.fn((query: string) => query === "(resolution: 1.25dppx)" ? oldQuery : newQuery);
      vi.stubGlobal("matchMedia", matchMedia);
      const { live, settle, unmount } = await mountMain({
        platform: "windows", displayScale: 1.25, pageRatio: 1.25, initial: SMALL_VIEWPORT, measured: WINDOWS_MAIN_FIT
      });
      try {
        await settle();
        expect(live()).toEqual({ width: 1633, height: 75 });
        expect(native.resize).toHaveBeenCalledTimes(1);
        vi.stubGlobal("devicePixelRatio", 1.5625);
        oldQuery.dispatchEvent(new Event("change"));
        await settle();
        expect(live()).toEqual(TEXT_SCALE_FIT);
        // The first fit sends no rescale flag; the refit after the ratio change does, so native
        // placement can bring a toolbar that grew past the work area back inside it.
        expect(native.resize.mock.calls).toEqual([
          [{ ...WINDOWS_MAIN_FIT, physicalSize: { width: 1633, height: 75 } }],
          [{ ...WINDOWS_MAIN_FIT, physicalSize: TEXT_SCALE_FIT, rescaled: true }]
        ]);
        expect(matchMedia.mock.calls).toEqual([["(resolution: 1.25dppx)"], ["(resolution: 1.5625dppx)"]]);
        expect(removeOld).toHaveBeenCalledExactlyOnceWith("change", expect.any(Function));
        oldQuery.dispatchEvent(new Event("change"));
        newQuery.dispatchEvent(new Event("change"));
        newQuery.dispatchEvent(new Event("change"));
        await settle();
        expect(native.resize).toHaveBeenCalledTimes(2);
      } finally {
        await unmount();
      }
      expect(removeNew).toHaveBeenCalledExactlyOnceWith("change", expect.any(Function));
    });

    it("flags only the Windows fit that follows a page-ratio change", async () => {
      const { overwriteFrame, settle, unmount } = await mountMain({
        platform: "windows", displayScale: 1.25, pageRatio: 1.25, initial: SMALL_VIEWPORT, measured: WINDOWS_MAIN_FIT
      });
      const flags = () => native.resize.mock.calls.map(([payload]) => (payload as { rescaled?: boolean }).rescaled);
      try {
        await settle();
        // A native resize that overwrites the verified frame at the same ratio: no flag.
        overwriteFrame(SMALL_VIEWPORT);
        await settle();
        expect(flags()).toEqual([undefined, undefined]);
        // A live Text size change: the next fit carries the flag, once.
        vi.stubGlobal("devicePixelRatio", 1.5625);
        window.dispatchEvent(new Event("resize"));
        await settle();
        expect(flags()).toEqual([undefined, undefined, true]);
        overwriteFrame(SMALL_VIEWPORT);
        await settle();
        expect(flags()).toEqual([undefined, undefined, true, undefined]);
        expect(native.resize.mock.calls.map(([payload]) => "rescaled" in (payload as object)))
          .toEqual([false, false, true, false]);
      } finally {
        await unmount();
      }
    });

    describe("a Text size change made while ChemDraft is minimized", () => {
      const RESCALED_FIT = [{ ...WINDOWS_MAIN_FIT, physicalSize: TEXT_SCALE_FIT, rescaled: true }];
      const restoreDocument = () => native.workAreaEvents.get("main:tauri://resize")?.();
      const showPage = () => document.dispatchEvent(new Event("visibilitychange"));

      beforeEach(() => {
        vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
      });

      /** Mount Windows Main at page ratio 1.25 and fit it; then minimize (native skips every fit)
       * and change the ratio to 1.5625. Returns how many fits were requested by then. */
      async function changeRatioWhileMinimized() {
        const mounted = await mountMain({
          platform: "windows", displayScale: 1.25, pageRatio: 1.25, initial: SMALL_VIEWPORT, measured: WINDOWS_MAIN_FIT
        });
        await mounted.settle();
        expect(native.resize).toHaveBeenCalledTimes(1);
        const applyFit = native.resize.getMockImplementation()!;
        // toolset_frame_is_transient: a minimized document's palettes report no fit.
        native.resize.mockImplementation(() => null);
        vi.stubGlobal("devicePixelRatio", 1.5625);
        window.dispatchEvent(new Event("resize"));
        await mounted.settle();
        expect(mounted.live()).toEqual({ width: 1633, height: 75 });
        native.resize.mockImplementation(applyFit);
        return { ...mounted, skipped: native.resize.mock.calls.length };
      }

      it.each([
        ["the document's restore", restoreDocument],
        ["the page becoming visible", showPage]
      ])("refits a Windows toolbar once, rescaled, on %s", async (_trigger, restore) => {
        const { live, settle, skipped, unmount } = await changeRatioWhileMinimized();
        try {
          // Restoring sends the hidden toolbar no move, resize or ratio change of its own.
          await settle(1000);
          expect(native.resize).toHaveBeenCalledTimes(skipped);
          restore();
          await settle();
          expect(native.resize.mock.calls.slice(skipped)).toEqual([RESCALED_FIT]);
          expect(live()).toEqual(TEXT_SCALE_FIT);
          // Both signals again, at the fitted ratio: nothing more.
          restoreDocument();
          showPage();
          await settle();
          expect(native.resize).toHaveBeenCalledTimes(skipped + 1);
        } finally {
          await unmount();
        }
        expect(native.workAreaEvents.has("main:tauri://resize")).toBe(false);
      });

      it("sends no fit on restore when the page ratio did not change", async () => {
        const { settle, unmount } = await mountMain({
          platform: "windows", displayScale: 1.25, pageRatio: 1.25, initial: SMALL_VIEWPORT, measured: WINDOWS_MAIN_FIT
        });
        try {
          await settle();
          expect(native.resize).toHaveBeenCalledTimes(1);
          restoreDocument();
          showPage();
          await settle();
          expect(native.resize).toHaveBeenCalledTimes(1);
        } finally {
          await unmount();
        }
      });

      it("adds no restore refit on macOS", async () => {
        const { settle, unmount } = await mountMain({ initial: SMALL_VIEWPORT, measured: WINDOWS_MAIN_FIT, pageRatio: 2 });
        try {
          await settle();
          expect(native.resize).toHaveBeenCalledTimes(1);
          expect(native.workAreaEvents.has("main:tauri://resize")).toBe(false);
          vi.stubGlobal("devicePixelRatio", 1);
          showPage();
          await settle();
          expect(native.resize).toHaveBeenCalledTimes(1);
        } finally {
          await unmount();
        }
      });
    });

    it("never flags a macOS fit, whose page ratio follows the display", async () => {
      const { overwriteFrame, settle, unmount } = await mountMain({ initial: SMALL_VIEWPORT, measured: WINDOWS_MAIN_FIT, pageRatio: 2 });
      try {
        await settle();
        vi.stubGlobal("devicePixelRatio", 1);
        overwriteFrame(SMALL_VIEWPORT);
        await settle();
        expect(native.resize.mock.calls).toEqual([[WINDOWS_MAIN_FIT], [WINDOWS_MAIN_FIT]]);
      } finally {
        await unmount();
      }
    });

    it("starts a fresh Windows fit when the page ratio changes during readback", async () => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      const { settle, unmount } = await mountMain({
        platform: "windows", displayScale: 1.25, pageRatio: 1.25, initial: SMALL_VIEWPORT, measured: WINDOWS_MAIN_FIT
      });
      try {
        await settle(0);
        expect(native.resize).toHaveBeenCalledTimes(1);
        vi.stubGlobal("devicePixelRatio", 1.5625);
        await settle();
        expect(native.resize.mock.calls).toEqual([
          [{ ...WINDOWS_MAIN_FIT, physicalSize: { width: 1633, height: 75 } }],
          [{ ...WINDOWS_MAIN_FIT, physicalSize: TEXT_SCALE_FIT, rescaled: true }]
        ]);
        expect(error).not.toHaveBeenCalled();
      } finally {
        await unmount();
      }
    });

    it("converges from the shipped Main startup frame and holds its fit when zoom settles at 100%", async () => {
      const initial = initialToolsetWindowSize(main, getToolsetItemGroups(main.id));
      // One counted column (24px + 2px) fewer than 1254 now that Document Zoom spans four cells, and
      // one more (1228 -> 1202) now that the style widget spans eleven, not twelve.
      expect(initial).toEqual({ width: 1202, height: 58 });
      const { container, live, settle, unmount } = await mountMain({ initial, shouldApply: attempt => attempt > 1 });
      try {
        const select = container.querySelector<HTMLSelectElement>(".document-zoom-controls select")!;
        expect(select.value).toBe("current");
        expect(container.querySelector(".palette-title-label")?.textContent).toBe("Main");
        expect(container.querySelector('[data-toolbar-item-id="structure.spin3d"]')).not.toBeNull();
        expect(live()).toEqual({ width: 2404, height: 116 });
        await settle();
        // Twice MAIN_FIT at devicePixelRatio 2 (was 2846x170 with the title row).
        expect(live()).toEqual({ width: 2600, height: 120 });
        expect(native.resize.mock.calls).toEqual([[MAIN_FIT], [MAIN_FIT]]);
        await act(async () => broadcastToolsetZoom({ scale: 1, minZoom: 0.25, maxZoom: 8.5 }));
        expect(select.selectedOptions[0].textContent).toBe("100%");
        // Model a follow-up layout or resize notification with unchanged intrinsic dimensions.
        window.dispatchEvent(new Event("resize"));
        await settle();
        expect(live()).toEqual({ width: 2600, height: 120 });
        expect(native.resize).toHaveBeenCalledTimes(2);
      } finally {
        await unmount();
      }
    });

    it.each(["macos", "windows", "linux"] as const)("replaces Main's stale 860x124 client frame on %s", async platform => {
      const visibleItems = new Set(["widget.core.documentZoom", "tool.select", "tool.lasso", "tool.eraser", "tool.text"]);
      const registry = createDesktopToolsetRegistry({
        version: 1,
        mainToolbarDefaultsRevision: 2,
        toolsetOverrides: [{
          toolsetId: main.id,
          hiddenCommandIds: getToolsetItemGroups(main.id).flat().map(item => item.id).filter(id => !visibleItems.has(id))
        }]
      });
      const { container, live, settle, unmount } = await mountMain({
        // 180x60 (was 195x85): no 22px title row, a 4px top margin (was 7px), 5px less to the left of
        // the first tool, and a 4px right margin where the last group's 7px padding, divider and 6px
        // palette padding were. Then 124x60 (derived): the four-cell zoom is two 28px columns narrower.
        platform, registry, initial: { width: 860, height: 124 }, measured: { width: 124, height: 60 },
        shouldApply: attempt => attempt > 1
      });
      try {
        expect(new Set(Array.from(container.querySelectorAll("[data-toolbar-item-id]"),
          element => element.getAttribute("data-toolbar-item-id")))).toEqual(visibleItems);
        await settle();
        expect(live()).toEqual({ width: 248, height: 120 });
        const size = { width: 124, height: 60 };
        const expected = platform === "windows" ? { ...size, physicalSize: { width: 248, height: 120 } } : size;
        expect(native.resize.mock.calls).toEqual([[expected], [expected]]);
      } finally {
        await unmount();
      }
    });

    it("rechecks both dimensions and recovers after a verified native fit is later overwritten", async () => {
      const { live, overwriteFrame, settle, unmount } = await mountMain({
        initial: { width: 200, height: 400 },
        // An integer conversion may round one physical pixel away from the platform target.
        appliedTarget: target => ({ width: target.width, height: target.height + 1 })
      });
      try {
        await settle();
        expect(native.resize).toHaveBeenCalledTimes(1);
        // MAIN_FIT at 2x plus the one-pixel rounding (was 2846x171 with the title row).
        expect(live()).toEqual({ width: 2600, height: 121 });
        overwriteFrame({ width: MAIN_FIT.width, height: 400 });
        await settle();
        expect(live()).toEqual({ width: 2600, height: 121 });
        expect(native.resize).toHaveBeenCalledTimes(2);
      } finally {
        await unmount();
      }
    });

    it("logs one error and stops after three unapplied fits, even after resize events and Linux polls", async () => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      const { live, overwriteFrame, settle, unmount } = await mountMain({
        platform: "linux", initial: { width: 200, height: 400 }, shouldApply: () => false
      });
      try {
        await settle();
        expect(live()).toEqual({ width: 400, height: 800 });
        expect(native.resize).toHaveBeenCalledTimes(3);
        expect(error).toHaveBeenCalledExactlyOnceWith(
          "[palette-size] core.main failed to fit after 3 attempts (target 2600x120 physical px, live 400x800 physical px)"
        );
        for (let event = 0; event < 3; event += 1) {
          overwriteFrame({ width: 200, height: 400 });
          window.dispatchEvent(new Event("resize"));
          await settle(1000);
        }
        expect(native.resize).toHaveBeenCalledTimes(3);
        expect(error).toHaveBeenCalledTimes(1);
      } finally {
        await unmount();
      }
    });

    it.each(["macos", "windows", "linux"] as const)(
      "gives an exhausted fit three fresh attempts after a scale or work-area change on %s", async platform => {
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        let apply = false;
        const { live, settle, unmount } = await mountMain({
          platform, initial: { width: 200, height: 400 }, shouldApply: () => apply
        });
        try {
          await settle();
          expect(native.resize).toHaveBeenCalledTimes(3);
          expect(error).toHaveBeenCalledTimes(1);
          // Same content size, same monitor and scale: still no fourth attempt.
          native.workAreaEvents.get("tauri://resize")?.();
          window.dispatchEvent(new Event("resize"));
          await settle(1000);
          expect(native.resize).toHaveBeenCalledTimes(3);
          // A new display scale with the same natural content size gets three fresh attempts.
          vi.stubGlobal("devicePixelRatio", 3);
          native.workAreaEvents.get("tauri://scale-change")?.();
          await settle(1000);
          expect(native.resize).toHaveBeenCalledTimes(6);
          expect(error).toHaveBeenCalledTimes(2);
          native.workAreaEvents.get("tauri://scale-change")?.();
          await settle(1000);
          expect(native.resize).toHaveBeenCalledTimes(6);
          // Moving to another monitor (a new work area) tries again, and this time the frame takes.
          apply = true;
          native.workArea.mockResolvedValue({ left: 2560, top: 0, right: 4480, bottom: 1080 });
          native.workAreaEvents.get("tauri://move")?.();
          await settle(1000);
          expect(native.resize).toHaveBeenCalledTimes(7);
          expect(live()).toEqual({ width: MAIN_FIT.width * 3, height: MAIN_FIT.height * 3 });
          expect(error).toHaveBeenCalledTimes(2);
        } finally {
          await unmount();
        }
      });
  });

  // linux-hidpi-scale (1.2.5, Linux VM): KDE on XWayland at 150%, screen 1680 x 1050 physical. GTK's
  // window scale is 1, WebKitGTK draws each CSS pixel 1.5 physical pixels wide and devicePixelRatio
  // stays 1. Main's window stayed 1306 x 60 physical px, its 100% size, so only its top-left 870 x 40
  // CSS px showed. The native side is modelled as content_fit_physical_size and
  // toolset_content_placement: it takes the page's physical size where it disagrees with CSS x GTK
  // scale by more than a pixel, else the CSS size at GTK's scale.
  describe("Linux palette drawn at another ratio than GTK's scale (linux-hidpi-scale)", () => {
    const MAIN_CSS = { width: 1306, height: 60 };
    const mountScaledMain = async (drawRatio: number, gtkScale = 1, {
      toolsetId = "core.main", css = MAIN_CSS, initial = { width: 1138, height: 128 }, rounding = Math.floor
    }: { toolsetId?: string; css?: ToolsetWindowSize; initial?: ToolsetWindowSize; rounding?: (value: number) => number } = {}) => {
      vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
      vi.stubGlobal("devicePixelRatio", gtkScale);
      vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => window.setTimeout(() => callback(0), 0));
      vi.stubGlobal("cancelAnimationFrame", (handle: number) => window.clearTimeout(handle));
      native.workArea.mockResolvedValue({ left: 0, top: 0, right: 1680 / gtkScale, bottom: 981 / gtkScale, physicalHeight: 981 });
      vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
        return this.matches(".palette-window-shell") ? new DOMRect(0, 0, css.width, css.height) : new DOMRect();
      });
      // The window as created, before any fit.
      let live: ToolsetWindowSize = { ...initial };
      // The viewport WebKit reports: the frame in whole CSS pixels at the ratio it draws at.
      vi.spyOn(window, "innerWidth", "get").mockImplementation(() => rounding(live.width / drawRatio));
      vi.spyOn(window, "innerHeight", "get").mockImplementation(() => rounding(live.height / drawRatio));
      native.clientSize.mockImplementation(() => live);
      const base = native.invoke.getMockImplementation()!;
      native.invoke.mockImplementation(async (command: string, payload: unknown) =>
        command === "plugin:window|scale_factor" ? gtkScale : base(command, payload));
      native.resize.mockImplementation((size: ToolsetWindowSize & { physicalSize?: ToolsetWindowSize }) => {
        const css = { width: Math.ceil(size.width * gtkScale), height: Math.ceil(size.height * gtkScale) };
        const page = size.physicalSize;
        const target = page && (Math.abs(page.width - css.width) > 1 || Math.abs(page.height - css.height) > 1) ? page : css;
        live = { ...target };
        window.dispatchEvent(new Event("resize"));
        return target;
      });
      const container = document.createElement("div");
      document.body.append(container);
      const root = createRoot(container);
      const settle = async () => {
        for (let step = 0; step < 4; step += 1) {
          await act(async () => { await new Promise(resolve => window.setTimeout(resolve, 75)); });
        }
      };
      await act(async () => root.render(createElement(PaletteWindow, { toolsetId, platform: "linux" })));
      await settle();
      return {
        settle,
        live: () => live,
        requests: () => native.resize.mock.calls.map(([payload]) => payload as ToolsetWindowSize & { physicalSize?: ToolsetWindowSize }),
        unmount: async () => {
          await act(async () => root.unmount());
          container.remove();
        }
      };
    };

    it.each([
      [1, 1, { width: 1306, height: 60 }],
      [1.25, 1, { width: 1633, height: 75 }],
      [1.5, 1, { width: 1959, height: 90 }],
      [2, 1, { width: 2612, height: 120 }],
      [2, 2, { width: 2612, height: 120 }]
    ] as const)("gives Main the frame its content is drawn at: draw ratio %s, GTK scale %s", async (drawRatio, gtkScale, frame) => {
      const { settle, live, requests, unmount } = await mountScaledMain(drawRatio, gtkScale);
      try {
        expect(live()).toEqual(frame);
        // Every CSS pixel of the content is in the viewport: every button is inside the window.
        expect(window.innerWidth).toBeGreaterThanOrEqual(MAIN_CSS.width);
        expect(window.innerHeight).toBeGreaterThanOrEqual(MAIN_CSS.height);
        // Where GTK's scale is the page's (100%, and 200% at GTK scale 2) the request is the CSS size
        // alone, exactly as before.
        if (drawRatio === gtkScale) {
          for (const request of requests()) expect(request).toEqual(MAIN_CSS);
        } else {
          expect(requests().at(-1)).toEqual({ ...MAIN_CSS, physicalSize: frame });
        }
        // No resize loop: the fit's own resize, and later ones, ask for nothing new.
        const settled = requests().length;
        window.dispatchEvent(new Event("resize"));
        native.workAreaEvents.get("tauri://resize")?.();
        await settle();
        window.dispatchEvent(new Event("resize"));
        await settle();
        expect(requests()).toHaveLength(settled);
        expect(live()).toEqual(frame);
      } finally {
        await unmount();
      }
    });

    it("refits when the scale changes while the toolbar is open", async () => {
      let drawRatio = 1.5;
      const { settle, live, unmount } = await mountScaledMain(drawRatio);
      try {
        expect(live()).toEqual({ width: 1959, height: 90 });
        // KDE 150% -> 125%: WebKit redraws at the new font DPI; the viewport grows, the frame does not.
        drawRatio = 1.25;
        vi.spyOn(window, "innerWidth", "get").mockImplementation(() => Math.floor(live().width / drawRatio));
        vi.spyOn(window, "innerHeight", "get").mockImplementation(() => Math.floor(live().height / drawRatio));
        window.dispatchEvent(new Event("resize"));
        await settle();
        expect(live()).toEqual({ width: 1633, height: 75 });
        // And back to 100%: the CSS path again.
        drawRatio = 1;
        window.dispatchEvent(new Event("resize"));
        await settle();
        expect(live()).toEqual({ width: 1306, height: 60 });
        expect(native.resize.mock.calls.at(-1)?.[0]).toEqual(MAIN_CSS);
      } finally {
        await unmount();
      }
    });

    // Review of 393957a7: at 125% Arrows (74 x 60 CSS px, created 60 x 60) resized nine times in
    // 900 ms between 93 x 75 and 94 x 76, each frame's viewport measuring the other ratio.
    it.each([Math.floor, Math.round])("fits Arrows at 125%% once from its 60 x 60 first frame (viewport %o)", async rounding => {
      const { settle, live, requests, unmount } = await mountScaledMain(1.25, 1, {
        toolsetId: "core.arrows", css: { width: 74, height: 60 }, initial: { width: 60, height: 60 }, rounding
      });
      try {
        expect(live()).toEqual({ width: 93, height: 75 });
        const settled = requests().length;
        for (let event = 0; event < 3; event += 1) {
          window.dispatchEvent(new Event("resize"));
          native.workAreaEvents.get("tauri://resize")?.();
          await settle();
        }
        expect(requests()).toHaveLength(settled);
        expect(requests().filter(request => request.physicalSize)).toEqual([
          { width: 74, height: 60, physicalSize: { width: 93, height: 75 } }
        ]);
      } finally {
        await unmount();
      }
    });

    // Review of 393957a7: Main hidden at 100%, KDE set to 150% (no devicePixelRatio, frame or
    // work-area change), Main shown again: it stayed 1306 x 60 with 1959 x 90 px of content.
    it("measures again when a hidden toolbar is shown after a scale change", async () => {
      let visibility: DocumentVisibilityState = "visible";
      vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
      vi.spyOn(document, "hidden", "get").mockImplementation(() => visibility === "hidden");
      const { settle, live, unmount } = await mountScaledMain(1);
      try {
        expect(live()).toEqual({ width: 1306, height: 60 });
        visibility = "hidden";
        document.dispatchEvent(new Event("visibilitychange"));
        vi.spyOn(window, "innerWidth", "get").mockImplementation(() => Math.floor(live().width / 1.5));
        vi.spyOn(window, "innerHeight", "get").mockImplementation(() => Math.floor(live().height / 1.5));
        await settle();
        expect(live()).toEqual({ width: 1306, height: 60 });
        visibility = "visible";
        document.dispatchEvent(new Event("visibilitychange"));
        await settle();
        expect(live()).toEqual({ width: 1959, height: 90 });
      } finally {
        await unmount();
      }
    });

    it("measures again when the confirming reading of a live scale change fails", async () => {
      const { settle, live, unmount } = await mountScaledMain(1.5);
      try {
        expect(live()).toEqual({ width: 1959, height: 90 });
        // KDE 150% -> 125%: the viewport grows, the frame does not. The second size read fails.
        vi.spyOn(window, "innerWidth", "get").mockImplementation(() => Math.floor(live().width / 1.25));
        vi.spyOn(window, "innerHeight", "get").mockImplementation(() => Math.floor(live().height / 1.25));
        const reads = native.clientSize.getMockImplementation()!;
        let read = 0;
        native.clientSize.mockImplementation(() => {
          read += 1;
          if (read === 2) throw new Error("inner_size failed");
          return reads();
        });
        window.dispatchEvent(new Event("resize"));
        await settle();
        await settle();
        expect(read).toBeGreaterThan(2);
        expect(live()).toEqual({ width: 1633, height: 75 });
      } finally {
        await unmount();
      }
    });
  });

  it("reports a skipped native resize so the caller can retry the same measurement", async () => {
    native.invoke.mockResolvedValueOnce(null);
    const size = { width: 520, height: 600 };
    const area = { left: 0, top: 24, right: 1920, bottom: 1040 };
    // Native now returns null for a skipped fit and a physical target for verification otherwise.
    await expect(fitCurrentPaletteWindow(size, area)).resolves.toBeNull();
    await expect(fitCurrentPaletteWindow(size, area)).resolves.toEqual(size);
    expect(native.invoke.mock.calls).toEqual([
      ["resize_toolset_window", size],
      ["resize_toolset_window", size]
    ]);
  });
});
