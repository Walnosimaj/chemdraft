// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PaletteTooltipWindow } from "./PaletteTooltipWindow";
import type { PaletteTooltipPayload } from "./window-manager";

const native = vi.hoisted(() => ({
  show: undefined as undefined | ((payload: PaletteTooltipPayload) => void),
  hide: undefined as undefined | (() => void),
  invoke: vi.fn(async () => {}),
  bounds: vi.fn(async () => ({ left: 0, top: 0, right: 1920, bottom: 1080 })),
  position: vi.fn(async () => ({ x: 0, y: 0, scale: 1 })),
  setSize: vi.fn(async () => {})
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: native.invoke }));
vi.mock("./window-manager", async importOriginal => ({
  ...await importOriginal<typeof import("./window-manager")>(),
  currentWindowLogicalPosition: native.position,
  listenForPaletteTooltipShow: async (callback: typeof native.show) => { native.show = callback; return () => {}; },
  listenForPaletteTooltipHide: async (callback: typeof native.hide) => { native.hide = callback; return () => {}; },
  // The tooltip keeps inside the anchor monitor's WORK AREA (taskbar, menu bar and Dock excluded).
  monitorLogicalWorkAreaAt: native.bounds,
  setCurrentWindowLogicalSize: native.setSize
}));
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: Root;
const payload = (title: string): PaletteTooltipPayload => ({ title, anchorCenterX: 200, belowY: 100, aboveY: 60 });

beforeEach(async () => {
  vi.clearAllMocks();
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    x: 0, y: 0, left: 0, top: 0, right: 100, bottom: 26, width: 100, height: 26, toJSON: () => undefined
  });
  container = document.createElement("div"); document.body.append(container);
  root = createRoot(container);
  // Start on the macOS path, which resizes from the webview before showing at a position.
  await act(async () => root.render(createElement(PaletteTooltipWindow, { platform: "macos" })));
});
afterEach(async () => {
  await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

it("does not let A's queued native hide hide B's same-tick show", async () => {
  await act(async () => native.show!(payload("A")));
  native.invoke.mockClear();
  await act(async () => {
    native.hide!();
    native.show!(payload("B"));
  });
  expect(container.textContent).toBe("B");
  expect(native.invoke).toHaveBeenCalledExactlyOnceWith("show_toolset_tooltip_window", { x: 150, y: 100 });
  await act(async () => native.hide!());
  expect(container.textContent).toBe("");
  expect(native.invoke).toHaveBeenLastCalledWith("hide_toolset_tooltip_window");
});

it("does not reveal a tooltip whose measurement finished after it was hidden", async () => {
  let finish!: (bounds: { left: number; top: number; right: number; bottom: number }) => void;
  native.bounds.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await act(async () => native.show!(payload("A")));
  await act(async () => native.hide!());
  await act(async () => finish({ left: 0, top: 0, right: 1920, bottom: 1080 }));
  expect(native.invoke).toHaveBeenCalledExactlyOnceWith("hide_toolset_tooltip_window");
  expect(container.textContent).toBe("");
});

it("sends the palette that asked with a reveal that finished measuring after its palette closed", async () => {
  // A keyboard or programmatic close sends no hide here. The reveal still names its palette, so
  // show_toolset_tooltip_window refuses it once that palette is closed (hidden) on every platform.
  let finish!: (bounds: { left: number; top: number; right: number; bottom: number }) => void;
  native.bounds.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await act(async () => native.show!({ ...payload("A"), sourceToolsetId: "core.art" }));
  expect(native.invoke).not.toHaveBeenCalled();
  await act(async () => finish({ left: 0, top: 0, right: 1920, bottom: 1080 }));
  expect(native.invoke).toHaveBeenCalledExactlyOnceWith(
    "show_toolset_tooltip_window",
    { x: 150, y: 100, sourceToolsetId: "core.art" }
  );
});

it("keeps resizing from the webview before showing on macOS", async () => {
  await act(async () => native.show!(payload("A")));
  expect(native.setSize).toHaveBeenCalledExactlyOnceWith({ width: 100, height: 26 });
  expect(native.invoke).toHaveBeenCalledExactlyOnceWith("show_toolset_tooltip_window", { x: 150, y: 100 });
});

it.each([
  [{ left: 0, top: 0, right: 1920, bottom: 1080 }, 100],
  [{ left: 0, top: 0, right: 400, bottom: 125 }, 53]
])("places and shows a Windows tooltip with its native logical size in %j", async (bounds, y) => {
  vi.stubGlobal("devicePixelRatio", 1.25);
  native.bounds.mockResolvedValueOnce(bounds);
  await act(async () => root.render(createElement(PaletteTooltipWindow, { platform: "windows" })));
  vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockReturnValue({
    x: 0, y: 0, left: 0, top: 0, right: 105, bottom: 22, width: 105, height: 22, toJSON: () => undefined
  });
  await act(async () => native.show!({ title: "Orbital Lobe Tool", anchorCenterX: 300, belowY: 100, aboveY: 80 }));
  expect.soft(native.setSize).not.toHaveBeenCalled();
  expect.soft(native.invoke).toHaveBeenCalledExactlyOnceWith(
    "show_toolset_tooltip_window", { x: 234, y, width: 131.25, height: 27.5 }
  );
  expect(native.position).toHaveBeenCalledExactlyOnceWith("outer", { includeScale: true });
});

it("on Linux sizes each tooltip in the show command, shrinking after a larger one", async () => {
  await act(async () => root.render(createElement(PaletteTooltipWindow, { platform: "linux" })));
  const rect = vi.mocked(HTMLElement.prototype.getBoundingClientRect);
  rect.mockReturnValue({
    x: 0, y: 0, left: 0, top: 0, right: 220, bottom: 64, width: 220, height: 64, toJSON: () => undefined
  });
  await act(async () => native.show!(payload("Single Bond")));
  rect.mockReturnValue({
    x: 0, y: 0, left: 0, top: 0, right: 104.4, bottom: 21.2, width: 104.4, height: 21.2, toJSON: () => undefined
  });
  await act(async () => native.show!(payload("Orbital Lobe Tool")));
  // No separate resize from the webview: Rust pins and applies the size before mapping.
  expect(native.setSize).not.toHaveBeenCalled();
  expect(native.invoke.mock.calls).toEqual([
    ["show_toolset_tooltip_window", { x: 90, y: 100, width: 220, height: 64 }],
    ["show_toolset_tooltip_window", { x: 148, y: 100, width: 105, height: 22 }]
  ]);
});

it("asks for the work area of its palette's monitor, naming the palette", async () => {
  // Where mixed-DPI monitors overlap, the palette's scale picks the monitor, as it does for the move.
  await act(async () => native.show!({ ...payload("A"), sourceToolsetId: "core.art" }));
  expect(native.bounds).toHaveBeenCalledExactlyOnceWith(200, 80, "core.art");
});

// Review of 393957a7: the tooltip's Linux size at a fractional scale was tested only through the pure
// size helper, so restoring the old component (CSS px as logical px) left every test green. This
// drives the real show command: KDE on XWayland at 150%, GTK's scale 1, the palette's drawn scale
// 1.5 sent with the tooltip.
it.each([
  [1.5, { x: 125, y: 100, width: 150, height: 39 }],
  [1.25, { x: 138, y: 100, width: 125, height: 33 }],
  [undefined, { x: 150, y: 100, width: 100, height: 26 }]
] as const)("shows a Linux tooltip at drawn scale %s with the size it is drawn at", async (linuxContentScale, args) => {
  await act(async () => root.render(createElement(PaletteTooltipWindow, { platform: "linux" })));
  native.invoke.mockClear();
  await act(async () => native.show!({ ...payload("Benzene"), ...(linuxContentScale === undefined ? {} : { linuxContentScale }),
    sourceToolsetId: "core.main" }));
  expect(native.invoke).toHaveBeenCalledExactlyOnceWith("show_toolset_tooltip_window", { ...args, sourceToolsetId: "core.main" });
  expect(native.setSize).not.toHaveBeenCalled();
});

it("keeps a Linux tooltip at 150% inside the work area with its drawn size", async () => {
  native.bounds.mockResolvedValue({ left: 0, top: 0, right: 260, bottom: 1080 });
  await act(async () => root.render(createElement(PaletteTooltipWindow, { platform: "linux" })));
  native.invoke.mockClear();
  await act(async () => native.show!({ ...payload("Benzene"), linuxContentScale: 1.5 }));
  // 150 px wide drawn: its right edge 4 px inside the 260 px work area, not the 100 px CSS width's.
  expect(native.invoke).toHaveBeenCalledExactlyOnceWith("show_toolset_tooltip_window", { x: 106, y: 100, width: 150, height: 39 });
});
