// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { PalettePopoverWindow } from "./PalettePopoverWindow";
import { installNativeFlyoutKeyboard } from "./nativeFlyoutKeyboard";
import type {
  AcceptedToolsetPopoverOpening, ToolsetFlyoutKey, ToolsetFlyoutSession, ToolsetPopoverContentPayload,
  ToolsetPopoverDismissPayload
} from "./window-manager";

const native = vi.hoisted(() => ({
  content: new Set<(payload: ToolsetPopoverContentPayload) => void>(),
  accepted: undefined as undefined | ((payload: AcceptedToolsetPopoverOpening) => void),
  receiveClose: undefined as undefined | ((payload: ToolsetFlyoutSession) => void),
  dismiss: undefined as undefined | ((payload?: ToolsetPopoverDismissPayload) => void),
  key: undefined as undefined | ((payload: ToolsetFlyoutKey) => void),
  release: undefined as undefined | ((payload: { toolsetId: string; releasedAt: number }) => void),
  resized: undefined as undefined | (() => void),
  scaleChanged: undefined as undefined | (() => void),
  show: vi.fn<typeof import("./window-manager").showCurrentToolsetPopoverWindow>(async () => true), size: vi.fn(async () => {}),
  setSize: vi.fn(async (_size: { width: number; height: number }) => {}),
  position: vi.fn(async (_anchor: { x: number; y: number }) => {}),
  invoke: vi.fn(async (_command: string, _args?: Record<string, unknown>): Promise<unknown> => undefined),
  visible: vi.fn(async () => true),
  command: vi.fn<typeof import("./window-manager").sendPaletteCommand>(async () => {}),
  closed: vi.fn(async () => {}), flyoutClosed: vi.fn(async () => {}),
  sendKey: vi.fn(async (_payload: ToolsetFlyoutKey) => {})
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: native.invoke }));
class PhysicalSize {
  constructor(readonly width: number, readonly height: number) {}
}
class LogicalSize {
  constructor(readonly width: number, readonly height: number) {}
}
vi.mock("@tauri-apps/api/window", () => ({
  PhysicalSize, LogicalSize,
  getCurrentWindow: () => ({ hide: async () => {}, setFocus: async () => {}, setSize: native.setSize })
}));
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ setFocus: async () => {} }) }));
vi.mock("./window-manager/tauriEvents", async importOriginal => ({
  ...await importOriginal<typeof import("./window-manager/tauriEvents")>(),
  listenCurrentWindowEvent: async (name: string, handler: () => void) => {
    if (name === "tauri://scale-change") native.scaleChanged = handler;
    return () => { if (native.scaleChanged === handler) native.scaleChanged = undefined; };
  }
}));
vi.mock("./plugins/pluginPanelInputFocus", async importOriginal => ({
  ...await importOriginal<typeof import("./plugins/pluginPanelInputFocus")>(),
  installPaletteInputFocus: () => () => {}
}));
vi.mock("./window-manager", async importOriginal => ({
  ...await importOriginal<typeof import("./window-manager")>(),
  isToolsetPopoverVisible: native.visible,
  listenForToolsetPopoverContent: vi.fn(async handler => {
    native.content.add(handler);
    return () => { native.content.delete(handler); };
  }),
  listenForAcceptedToolsetPopoverContent: vi.fn(async handler => {
    native.accepted = handler;
    return () => { native.accepted = undefined; };
  }),
  notifyToolsetPopoverContentAccepted: async (opening: AcceptedToolsetPopoverOpening) => native.accepted?.(opening),
  listenForToolsetPopoverRelease: vi.fn(async handler => { native.release = handler; return () => {}; }),
  listenForToolsetFlyoutKeys: vi.fn(async handler => { native.key = handler; return () => {}; }),
  listenForToolsetFlyoutClosed: vi.fn(async handler => { native.receiveClose = handler; return () => {}; }),
  sendToolsetFlyoutKey: native.sendKey,
  notifyToolsetPopoverClosed: native.closed, notifyToolsetFlyoutClosed: native.flyoutClosed,
  sendPaletteCommand: native.command,
  listenForToolsetPopoverDismiss: vi.fn(async handler => { native.dismiss = handler; return () => {}; }),
  listenForBondStereoPopoverActions: vi.fn(async () => () => {}),
  listenForToolsetTextStyle: vi.fn(async () => () => {}),
  requestToolsetPopoverContent: vi.fn(async () => {}), requestToolsetTextStyle: vi.fn(async () => {}),
  setCurrentWindowLogicalSize: native.size, setCurrentWindowLogicalPosition: native.position,
  showCurrentToolsetPopoverWindow: native.show
}));

let root: Root, container: HTMLDivElement;
const host = window as typeof window & { __TAURI__?: unknown };
beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.clearAllMocks();
  vi.useFakeTimers();
  host.__TAURI__ = {};
  vi.stubGlobal("__WORKTREE_LABEL__", "flyout [test]");
  vi.stubGlobal("visualViewport", { offsetTop: 28, height: 62 });
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { native.resized = callback; }
    observe() {} disconnect() {}
  });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    top: 0, left: 0, width: 90, height: 90, bottom: 90, right: 90, x: 0, y: 0, toJSON() {}
  });
  Object.defineProperty(document, "scrollingElement", { configurable: true, value: document.documentElement });
  container = document.createElement("div"); container.id = "root";
  document.body.append(container); root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount()); container.remove(); delete host.__TAURI__;
  vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers();
});
const rings: ToolsetPopoverContentPayload = { toolsetId: "core.main", kind: "flyout", openedAt: 1,
  flyout: { flyoutId: "rings", title: "Rings", columns: 3, commands: Array.from({ length: 9 }, (_, i) => ({
    id: `ring-${i}`, title: `Ring ${i}`, enabled: true, active: false
  })) } };
const ringSession = { toolsetId: rings.toolsetId, flyoutId: rings.flyout.flyoutId, openedAt: 1 };
function pushContent(payload: ToolsetPopoverContentPayload) {
  native.content.forEach(listener => listener(payload));
}
function acceptContent(payload: ToolsetPopoverContentPayload) {
  native.accepted?.({ toolsetId: payload.toolsetId, openedAt: payload.openedAt!, generation: payload.generation,
    flyoutId: payload.kind === "flyout" ? payload.flyout.flyoutId : undefined });
}
function pressFlyoutArrow() {
  const event = new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}
function elements() {
  return [document.documentElement, document.body, container,
    container.querySelector<HTMLElement>(".palette-popover-shell")!,
    container.querySelector<HTMLElement>('[role="menu"]')!].filter(Boolean);
}
function offset() { for (const element of elements()) { element.scrollTop = 28; element.scrollLeft = 8; } }
function expectReset() { for (const element of elements()) { expect(element.scrollTop).toBe(0); expect(element.scrollLeft).toBe(0); } }
function records() {
  return native.invoke.mock.calls.filter(([command]) => command === "perf_log_append")
    .map(call => JSON.parse((call as unknown as [string, { line: string }])[1].line));
}

it.each(["windows", "macos", "linux"] as const)("fits the measured shell before showing and on resize on %s", async platform => {
  const anchor = { x: 325, y: 355 };
  vi.stubGlobal("devicePixelRatio", platform === "windows" ? 1.5625 : 2);
  vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockReturnValue({
    top: 0, left: 0, width: 220, height: 64, bottom: 64, right: 220, x: 0, y: 0, toJSON() {}
  });
  await act(async () => root.render(createElement(PalettePopoverWindow, { toolsetId: "core.main", kind: "flyout", prewarm: true, platform })));
  const setter = platform === "windows" ? native.setSize : native.size;
  const expectedSize = platform === "windows" ? new PhysicalSize(344, 100) : { width: 220, height: 64 };
  for (const generation of [1, 2]) {
    setter.mockClear();
    native.position.mockClear();
    native.show.mockClear();
    await act(async () => pushContent({ ...rings, generation, anchor }));
    expect(setter).toHaveBeenCalledExactlyOnceWith(expectedSize);
    expect(native.position).toHaveBeenLastCalledWith(anchor, "core.main");
    expect(setter.mock.invocationCallOrder[0]).toBeLessThan(native.position.mock.invocationCallOrder.at(-1)!);
    expect(native.position.mock.invocationCallOrder.at(-1)!).toBeLessThan(native.show.mock.invocationCallOrder[0]);
  }
  await act(async () => native.resized?.());
  expect(setter).toHaveBeenCalledTimes(2);
  expect(setter).toHaveBeenLastCalledWith(expectedSize);
  if (platform === "windows") {
    expect(native.size).not.toHaveBeenCalled();
    for (const [size] of native.setSize.mock.calls) expect(size).toBeInstanceOf(PhysicalSize);
  } else {
    expect(native.setSize).not.toHaveBeenCalled();
  }
});

// The Windows hands-on: display 200% (scale 2), work area 2880x1210 physical = 1440x605 global
// logical. The E/Z menu (196x229 CSS) opens from a canvas badge whose document origin is the work
// area's top-left. Round 1 sized it right but left it under the taskbar or off-screen.
const handsOnArea = {
  left: 0, top: 0, right: 1440, bottom: 653, workArea: { left: 0, top: 0, right: 1440, bottom: 605 },
  unitsPerLogicalPixel: 1, scale: 2
};
const ezContent = (anchor: ToolsetPopoverContentPayload["anchor"]): ToolsetPopoverContentPayload => ({
  toolsetId: "core.bondStereo", kind: "flyout", openedAt: 1, anchor,
  flyout: { id: "session-1", flyoutId: "core.bondStereo", title: "E/Z not specified", variant: "bondStereo", commands: [
    { id: "molecule.bondStereo:geometry", title: "Use drawn geometry (E)", enabled: true, active: false },
    { id: "molecule.bondStereo:flipped", title: "Use the other geometry (Z)", enabled: true, active: false }
  ] }
});
function physicalFrame(position: { x: number; y: number }, size: InstanceType<typeof PhysicalSize>, scale = 2) {
  const left = Math.round(position.x * scale), top = Math.round(position.y * scale);
  return { left, top, right: left + size.width, bottom: top + size.height };
}

it.each([
  // Text 125: badge at CSS y 351 of a 484 CSS work area; round 1 opened it at CSS 362-591.
  { pageRatio: 2.5, badgeTop: 351, beforeCss: [362, 591], afterCss: [117.8, 346.8] },
  // Text 150: badge at CSS y 229 of a 403.3 CSS work area; round 1 opened it at CSS 240-469.
  { pageRatio: 3, badgeTop: 229, beforeCss: [240, 469], afterCss: [1210 / 3 - 229, 1210 / 3] }
])("places the E/Z menu at page ratio $pageRatio fully inside a 2880x1210 work area", async ({ pageRatio, badgeTop, beforeCss, afterCss }) => {
  vi.stubGlobal("devicePixelRatio", pageRatio);
  vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockReturnValue({
    top: 0, left: 0, width: 196, height: 229, bottom: 229, right: 196, x: 0, y: 0, toJSON() {}
  });
  native.invoke.mockImplementation(async command => command === "monitor_logical_bounds_at" ? handsOnArea : undefined);
  try {
    await act(async () => root.render(createElement(PalettePopoverWindow, { toolsetId: "core.bondStereo", kind: "flyout", prewarm: true, platform: "windows" })));
    const factor = pageRatio / 2;
    const anchor = { x: 600 * factor, y: (badgeTop + 7 + 4) * factor, flipY: (badgeTop - 4) * factor };
    expect([anchor.y / factor, anchor.y / factor + 229]).toEqual(beforeCss);
    await act(async () => pushContent(ezContent(anchor)));
    const size = new PhysicalSize(Math.ceil(196 * pageRatio), Math.ceil(229 * pageRatio));
    expect(native.setSize).toHaveBeenCalledExactlyOnceWith(size);
    // The work area comes from the monitor under the badge itself.
    expect(native.invoke).toHaveBeenCalledWith("monitor_logical_bounds_at", {
      x: anchor.x, y: (anchor.y + anchor.flipY) / 2, toolsetId: "core.bondStereo"
    });
    const [placed] = native.position.mock.lastCall!;
    expect(placed.x).toBe(anchor.x);
    expect(placed.y / factor).toBeCloseTo(afterCss[0], 5);
    expect(placed.y / factor + 229).toBeCloseTo(afterCss[1], 5);
    const frame = physicalFrame(placed, size);
    expect(frame.top).toBeGreaterThanOrEqual(0);
    expect(frame.bottom).toBeLessThanOrEqual(1210);
    expect(frame.right).toBeLessThanOrEqual(2880);
    expect(native.position.mock.invocationCallOrder.at(-1)!).toBeLessThan(native.show.mock.invocationCallOrder[0]);
  } finally {
    native.invoke.mockReset();
  }
});

it("re-places a revealed Windows popover inside the work area when the page ratio changes", async () => {
  vi.stubGlobal("matchMedia", vi.fn(() => new EventTarget()));
  vi.stubGlobal("devicePixelRatio", 2);
  vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockReturnValue({
    top: 0, left: 0, width: 196, height: 229, bottom: 229, right: 196, x: 0, y: 0, toJSON() {}
  });
  native.invoke.mockImplementation(async command => command === "monitor_logical_bounds_at" ? handsOnArea : undefined);
  try {
    await act(async () => root.render(createElement(PalettePopoverWindow, { toolsetId: "core.bondStereo", kind: "flyout", prewarm: true, platform: "windows" })));
    // Anchored by the opener at Text 100 (factor 1): badge 351-358 CSS fits below at 362-591 of 605.
    const anchor = { x: 600, y: 362, flipY: 347 };
    await act(async () => pushContent(ezContent(anchor)));
    expect(native.position).toHaveBeenLastCalledWith({ x: 600, y: 362 }, "core.bondStereo");
    // Text size goes to 150%: the window refits to 687 px tall and no longer fits below.
    vi.stubGlobal("devicePixelRatio", 3);
    await act(async () => {
      native.scaleChanged?.();
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(native.setSize).toHaveBeenLastCalledWith(new PhysicalSize(588, 687));
    const [placed] = native.position.mock.lastCall!;
    expect(placed).toEqual({ x: 600, y: 347 - 343.5 });
    expect(physicalFrame(placed, new PhysicalSize(588, 687)).bottom).toBeLessThanOrEqual(1210);
  } finally {
    native.invoke.mockReset();
  }
});

it("places at the anchor when the native side reports no monitor", async () => {
  vi.stubGlobal("devicePixelRatio", 2.5);
  await act(async () => root.render(createElement(PalettePopoverWindow, { toolsetId: "core.bondStereo", kind: "flyout", prewarm: true, platform: "windows" })));
  await act(async () => pushContent(ezContent({ x: 750, y: 452.5, flipY: 433.75 })));
  expect(native.position).toHaveBeenLastCalledWith({ x: 750, y: 452.5 }, "core.bondStereo");
});

// No monitor under the anchor, but the calling window's own work area answers: its page ratio is only
// an estimate of the scale, so a point and flip anchor keeps its place, while a toolbar rectangle
// (the replay anchor of palette-overlay-scale.dom.test.ts) is kept inside the fallback bounds.
it.each([
  ["the E/Z point anchor", ezContent({ x: 750, y: 452.5, flipY: 433.75 }), { x: 750, y: 452.5 }],
  ["a ring flyout's toolbar rectangle", { ...rings, anchor: {
    x: 325, y: 355, flipY: 330, rect: { left: 325, top: 335, right: 375, bottom: 350 }
  } }, { x: 310, y: 240 }]
] as const)("places %s from the calling window's work area when no monitor answers on Windows", async (_case, payload, placed) => {
  vi.stubGlobal("devicePixelRatio", 2.5);
  native.invoke.mockImplementation(async command => command === "current_window_logical_work_area"
    ? { left: 0, top: 0, right: 400, bottom: 380 } : command === "monitor_logical_bounds_at" ? null : undefined);
  try {
    await act(async () => root.render(createElement(PalettePopoverWindow, {
      toolsetId: payload.toolsetId, kind: "flyout", prewarm: true, platform: "windows"
    })));
    await act(async () => pushContent(payload));
    expect(native.invoke).toHaveBeenCalledWith("monitor_logical_bounds_at", expect.objectContaining({ toolsetId: payload.toolsetId }));
    expect(native.invoke).toHaveBeenCalledWith("current_window_logical_work_area");
    expect(native.position).toHaveBeenLastCalledWith(placed, payload.toolsetId);
    expect(native.position.mock.invocationCallOrder.at(-1)!).toBeLessThan(native.show.mock.invocationCallOrder[0]);
  } finally {
    native.invoke.mockReset();
  }
});

it("refits a revealed Windows popover when the native scale or page ratio changes", async () => {
  const resolutions: EventTarget[] = [];
  vi.stubGlobal("matchMedia", vi.fn(() => {
    const resolution = new EventTarget();
    resolutions.push(resolution);
    return resolution;
  }));
  vi.stubGlobal("devicePixelRatio", 1.5625);
  vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockReturnValue({
    top: 0, left: 0, width: 220, height: 64, bottom: 64, right: 220, x: 0, y: 0, toJSON() {}
  });
  await act(async () => root.render(createElement(PalettePopoverWindow, { toolsetId: "core.main", kind: "flyout", prewarm: true, platform: "windows" })));
  await act(async () => pushContent(rings));
  native.setSize.mockClear();
  vi.stubGlobal("devicePixelRatio", 1.875);
  await act(async () => {
    native.scaleChanged?.();
    window.dispatchEvent(new Event("resize"));
    await vi.advanceTimersByTimeAsync(50);
  });
  expect(native.setSize).toHaveBeenCalledExactlyOnceWith(new PhysicalSize(413, 120));
  vi.stubGlobal("devicePixelRatio", 1.25);
  await act(async () => {
    resolutions.at(-1)?.dispatchEvent(new Event("change"));
    await vi.advanceTimersByTimeAsync(50);
  });
  expect(native.setSize).toHaveBeenCalledTimes(2);
  expect(native.setSize).toHaveBeenLastCalledWith(new PhysicalSize(275, 80));
  expect(native.show).toHaveBeenCalledTimes(1);
});

it.each(["replaced", "dismissed"])("keeps a Windows popover %s during sizing from showing its old opening", async action => {
  const oldAnchor = { x: 100, y: 200 };
  const newAnchor = { x: 325, y: 355 };
  await act(async () => root.render(createElement(PalettePopoverWindow, { toolsetId: "core.main", kind: "flyout", prewarm: true, platform: "windows" })));
  let finishSizing!: () => void;
  native.setSize.mockImplementationOnce(() => new Promise(resolve => { finishSizing = resolve; }));
  await act(async () => pushContent({ ...rings, generation: 1, anchor: oldAnchor }));
  expect(native.setSize).toHaveBeenCalledOnce();
  expect(native.show).not.toHaveBeenCalled();
  if (action === "replaced") {
    await act(async () => pushContent({ ...rings, generation: 2, anchor: newAnchor }));
  } else {
    await act(async () => native.dismiss?.({ requestedAt: 2 }));
  }
  expect(native.show).not.toHaveBeenCalled();
  await act(async () => finishSizing());
  if (action === "replaced") {
    expect(native.position).toHaveBeenCalledExactlyOnceWith(newAnchor, "core.main");
    expect(native.show).toHaveBeenCalledExactlyOnceWith("preserve", "flyout", { ...ringSession, generation: 2 });
  } else {
    expect(native.position).not.toHaveBeenCalled();
    expect(native.show).not.toHaveBeenCalled();
  }
});

it("clears retained document/root/shell scrolling on content update, fit and reveal", async () => {
  await act(async () => root.render(createElement(PalettePopoverWindow, { toolsetId: "core.main", kind: "flyout", prewarm: true })));
  offset();
  let finishReveal!: (shown: boolean) => void;
  native.show.mockImplementationOnce(() => new Promise<boolean>(resolve => { finishReveal = resolve; }));
  await act(async () => pushContent(rings));
  expectReset();
  expect(container.querySelectorAll('[role="menuitem"]')).toHaveLength(9);
  offset();
  await act(async () => finishReveal(true));
  expectReset();
  expect(records().filter(record => record.geometry.phase === "reveal")).toEqual([
    expect.objectContaining({ event: "toolset-popover-geometry", geometry: {
      phase: "reveal",
      beforeReset: expect.objectContaining({ scrollTop: 28, shellScrollTop: 28 }),
      afterReset: expect.objectContaining({ scrollTop: 0, shellTop: 0, shellHeight: 90,
        innerHeight: window.innerHeight, scrollY: 0, documentTop: 0,
        visualViewportOffsetTop: 28, visualViewportHeight: 62 })
    } })]);
  offset();
  await act(async () => native.resized?.());
  expectReset();
  offset();
  await act(async () => pushContent({ ...rings, generation: 2, flyout: { ...rings.flyout, title: "Updated rings" } }));
  expectReset();
});

it("samples the owner's release offset before resetting it, and ignores another palette's release", async () => {
  await act(async () => root.render(createElement(PalettePopoverWindow, { toolsetId: "core.main", kind: "flyout", prewarm: true })));
  await act(async () => pushContent(rings));
  offset();
  await act(async () => { native.release?.({ toolsetId: "core.art", releasedAt: 2 }); await vi.advanceTimersByTimeAsync(0); });
  expect(records()).toHaveLength(1);
  await act(async () => { native.release?.({ toolsetId: "core.main", releasedAt: 2 }); await vi.advanceTimersByTimeAsync(0); });
  expect(records()[1].geometry).toMatchObject({ phase: "release",
    beforeReset: { scrollTop: 28, shellScrollTop: 28 }, afterReset: { scrollTop: 0, shellScrollTop: 0 } });
  expectReset();
  offset();
  document.documentElement.dispatchEvent(new Event("scroll"));
  expectReset();
  expect(records().at(-1).geometry).toMatchObject({ phase: "guard",
    beforeReset: { scrollTop: 28, shellScrollTop: 28 }, afterReset: { scrollTop: 0, shellScrollTop: 0 } });
  await act(async () => { native.release?.({ toolsetId: "core.main", releasedAt: 3 }); await vi.advanceTimersByTimeAsync(0); });
  // A capture-phase repair before release must leave its original offset in the preceding record.
  expect(records().at(-1).geometry).toMatchObject({ phase: "release", beforeReset: { scrollTop: 0 } });
});

it("keeps scroll guards active but diagnostics silent in an unlabelled stable build", async () => {
  vi.stubGlobal("__WORKTREE_LABEL__", "");
  await act(async () => root.render(createElement(PalettePopoverWindow, { toolsetId: "core.main", kind: "flyout", prewarm: true })));
  await act(async () => pushContent(rings));
  offset();
  document.documentElement.dispatchEvent(new Event("scroll"));
  expectReset();
  await act(async () => { native.release?.({ toolsetId: "core.main", releasedAt: 2 }); await vi.advanceTimersByTimeAsync(0); });
  expect(records()).toEqual([]);
});

it("sends the live content kind on each reveal of a prewarmed Art popover", async () => {
  await act(async () => root.render(createElement(PalettePopoverWindow, { toolsetId: "core.art", kind: "artColor", prewarm: true })));
  expect(native.show).not.toHaveBeenCalled();
  await act(async () => pushContent({ toolsetId: "core.art", kind: "artColor", openedAt: 0 }));
  expect(native.show).toHaveBeenLastCalledWith("focus", "artColor");
  await act(async () => pushContent({ ...rings, toolsetId: "core.art" }));
  // Command navigation is routed from the document; even a failed native reveal
  // must not fall back to an activating show for this flyout.
  expect(native.show).toHaveBeenLastCalledWith("preserve", "flyout", { ...ringSession, toolsetId: "core.art" });
  await act(async () => pushContent({ toolsetId: "core.art", kind: "artColor", openedAt: 2 }));
  expect(native.show).toHaveBeenLastCalledWith("focus", "artColor");
});

it("closes both flyout channels and resets keyboard navigation for a newer opening at the same timestamp", async () => {
  await act(async () => root.render(createElement(PalettePopoverWindow, { toolsetId: "core.main", kind: "flyout", prewarm: true })));
  const first = { ...rings, generation: 1 };
  const key = { toolsetId: "core.main", flyoutId: "rings", openedAt: 1, generation: 1, key: "ArrowDown" };
  await act(async () => pushContent(first));
  await act(async () => native.key?.(key));
  expect(container.querySelector('[data-keyboard-highlighted="true"]')?.getAttribute("data-command-id")).toBe("ring-0");
  await act(async () => {
    native.key?.({ ...key, key: "Enter" });
    native.key?.({ ...key, key: "Enter" });
  });
  expect(native.command).toHaveBeenCalledExactlyOnceWith("ring-0", { flyoutOpening: { ...ringSession, generation: 1 } });
  expect(native.closed).toHaveBeenCalledExactlyOnceWith("core.main", 1, 1);
  expect(native.flyoutClosed).toHaveBeenCalledExactlyOnceWith({ toolsetId: "core.main", flyoutId: "rings", openedAt: 1, generation: 1 });
  const reveals = native.show.mock.calls.length;
  await act(async () => pushContent(first));
  expect(native.show).toHaveBeenCalledTimes(reveals);
  await act(async () => pushContent({ ...first, generation: 2 }));
  expect(native.show).toHaveBeenCalledTimes(reveals + 1);
  expect(native.show).toHaveBeenLastCalledWith("preserve", "flyout", { ...ringSession, generation: 2 });
  expect(container.querySelector('[data-keyboard-highlighted="true"]')).toBeNull();
  await act(async () => native.key?.({ ...key, generation: 2 }));
  expect(container.querySelector('[data-keyboard-highlighted="true"]')?.getAttribute("data-command-id")).toBe("ring-0");
});

it.each(["before", "after"])("routes keys to a newer same-time flyout when the old close arrives %s its opening", async order => {
  const stop = installNativeFlyoutKeyboard();
  const press = () => {
    const event = new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  try {
    const current = { toolsetId: rings.toolsetId, flyoutId: rings.flyout.flyoutId, openedAt: 1, generation: 2 };
    const closeOld = () => native.receiveClose?.({ ...current, generation: 1 });
    acceptContent({ ...rings, generation: 1 });
    if (order === "before") closeOld();
    acceptContent({ ...rings, generation: 2 });
    if (order === "after") closeOld();
    await act(async () => expect(press()).toBe(true));
    expect(native.sendKey).toHaveBeenCalledOnce();
    native.receiveClose?.(current);
    expect(press()).toBe(false);
    acceptContent({ ...rings, generation: 3 });
    expect(press()).toBe(true);
    // A timestamp-only legacy notice cannot identify the stamped opening.
    native.receiveClose?.({ toolsetId: current.toolsetId, flyoutId: current.flyoutId, openedAt: current.openedAt });
    expect(press()).toBe(true);
    native.receiveClose?.({ ...current, generation: 3 });
    expect(press()).toBe(false);
  } finally { stop(); }
});

it.each(["rings", "other"])("retires a superseded flyout when the newer %s close arrives before its content", flyoutId => {
  const stop = installNativeFlyoutKeyboard();
  const replacement = { ...rings, flyout: { ...rings.flyout, flyoutId } };
  try {
    acceptContent({ ...rings, generation: 1 });
    expect(pressFlyoutArrow()).toBe(true);
    native.receiveClose?.({ ...ringSession, flyoutId, generation: 2 });
    const routedBeforeContent = pressFlyoutArrow();
    acceptContent({ ...replacement, generation: 2 });
    expect([routedBeforeContent, pressFlyoutArrow()]).toEqual([false, false]);
    acceptContent({ ...replacement, generation: 3 });
    expect(pressFlyoutArrow()).toBe(true);
  } finally { stop(); }
});

it("scopes same-time opening and close generations to each toolset", async () => {
  const { flyoutId } = ringSession;
  const toolsetId = "core.art";
  const stop = installNativeFlyoutKeyboard();
  try {
    acceptContent({ ...rings, generation: 9 });
    const next = { ...rings, toolsetId, generation: 1, flyout: { ...rings.flyout, flyoutId } };
    acceptContent(next);
    await act(async () => expect(pressFlyoutArrow()).toBe(true));
    expect(native.sendKey).toHaveBeenLastCalledWith(expect.objectContaining({ toolsetId, flyoutId }));
    acceptContent({ ...rings, generation: 9 });
    await act(async () => expect(pressFlyoutArrow()).toBe(true));
    expect(native.sendKey).toHaveBeenLastCalledWith(expect.objectContaining({ toolsetId, flyoutId }));
    native.receiveClose?.({ ...ringSession, generation: 9 });
    acceptContent(next);
    await act(async () => expect(pressFlyoutArrow()).toBe(true));
    expect(native.sendKey).toHaveBeenLastCalledWith(expect.objectContaining({ toolsetId, flyoutId }));
  } finally { stop(); }
});

it("keeps the newer menu when an older menu from the same toolset arrives late", async () => {
  const stop = installNativeFlyoutKeyboard();
  try {
    acceptContent({ ...rings, generation: 2 });
    const delayed = { ...rings, generation: 1, flyout: { ...rings.flyout, flyoutId: "other" } };
    acceptContent(delayed);
    await act(async () => expect(pressFlyoutArrow()).toBe(true));
    expect(native.sendKey).toHaveBeenCalledExactlyOnceWith({ ...ringSession, generation: 2, key: "ArrowDown" });
  } finally { stop(); }
});

it("retains the generation through a legacy replay so queued Enter cannot choose from a replacement", async () => {
  await act(async () => root.render(createElement(PalettePopoverWindow, { toolsetId: rings.toolsetId, kind: "flyout", prewarm: true })));
  const stop = installNativeFlyoutKeyboard();
  try {
    await act(async () => {
      for (const opening of [{ ...rings, generation: 2 }, rings]) pushContent(opening);
    });
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
    const [queuedEnter] = native.sendKey.mock.lastCall!;
    await act(async () => pushContent({ ...rings, generation: 3 }));
    await act(async () => native.key?.({ ...ringSession, generation: 3, key: "ArrowDown" }));
    expect(container.querySelector('[data-keyboard-highlighted="true"]')?.getAttribute("data-command-id")).toBe("ring-0");
    await act(async () => native.key?.(queuedEnter));
    expect(native.command).not.toHaveBeenCalled();
    expect(queuedEnter.generation).toBe(2);
  } finally { stop(); }
});

it("forwards keys with the generation of the active flyout", async () => {
  const stop = installNativeFlyoutKeyboard();
  try {
    acceptContent({ ...rings, generation: 2 });
    await act(async () => expect(pressFlyoutArrow()).toBe(true));
    expect(native.sendKey).toHaveBeenCalledExactlyOnceWith({ ...ringSession, generation: 2, key: "ArrowDown" });
  } finally { stop(); }
});

it("ignores queued arrow and activation keys from a stale flyout generation", async () => {
  await act(async () => root.render(createElement(PalettePopoverWindow, { toolsetId: rings.toolsetId, kind: "flyout", prewarm: true })));
  await act(async () => pushContent({ ...rings, generation: 2 }));
  await act(async () => native.key?.({ ...ringSession, generation: 1, key: "ArrowDown" }));
  expect(container.querySelector('[data-keyboard-highlighted="true"]')).toBeNull();
  await act(async () => native.key?.({ ...ringSession, generation: 2, key: "ArrowDown" }));
  expect(container.querySelector('[data-keyboard-highlighted="true"]')?.getAttribute("data-command-id")).toBe("ring-0");
  await act(async () => native.key?.({ ...ringSession, generation: 1, key: "Enter" }));
  expect(native.command).not.toHaveBeenCalled();
  await act(async () => native.key?.({ ...ringSession, generation: 2, key: "Enter" }));
  expect(native.command).toHaveBeenCalledExactlyOnceWith("ring-0", { flyoutOpening: { ...ringSession, generation: 2 } });
});

it.each(["macos", "windows"] as const)("refuses Enter at native dispatch when the flyout hides during a delayed visibility reply on %s", async platform => {
  const manager = await vi.importActual<typeof import("./window-manager")>("./window-manager");
  let visible = false;
  let shownOpening: unknown;
  const delivered = vi.fn();
  native.invoke.mockImplementation(async (command, args) => {
    if (command === "show_toolset_popover_window") {
      shownOpening = args?.flyoutOpening;
      return visible = true;
    }
    if (command === "route_toolset_command") {
      const opening = args?.flyoutOpening;
      // Model the native dispatch boundary. The ordinary palette route has no opening.
      if (!opening || (visible && isDeepStrictEqual(opening, shownOpening))) delivered(args?.commandId);
    }
  });
  native.show.mockImplementationOnce(manager.showCurrentToolsetPopoverWindow);
  native.command.mockImplementationOnce(manager.sendPaletteCommand);
  let reply!: () => void;
  native.visible.mockImplementationOnce(() => new Promise(resolve => {
    const sampledVisibility = visible;
    reply = () => resolve(sampledVisibility);
  }));
  try {
    await act(async () => root.render(createElement(PalettePopoverWindow, { toolsetId: rings.toolsetId, kind: "flyout", prewarm: true, platform })));
    await act(async () => pushContent({ ...rings, generation: 2 }));
    await act(async () => native.key?.({ ...ringSession, generation: 2, key: "ArrowDown" }));
    expect(container.querySelector('[data-keyboard-highlighted="true"]')?.getAttribute("data-command-id")).toBe("ring-0");
    await act(async () => native.key?.({ ...ringSession, generation: 2, key: "Enter" }));
    expect(visible).toBe(true);
    visible = false;
    await act(async () => reply());
    expect(delivered).not.toHaveBeenCalled();
    const flyoutOpening = { ...ringSession, generation: 2 };
    expect(shownOpening).toEqual(flyoutOpening);
    expect(native.invoke).toHaveBeenCalledWith("route_toolset_command", { commandId: "ring-0", flyoutOpening });
  } finally {
    native.invoke.mockReset();
  }
});

it.each([1, undefined])("retains a newer same-time flyout after targeted Escape generation %s and honors broadcasts", generation => {
  const stop = installNativeFlyoutKeyboard();
  const target = { toolsetId: rings.toolsetId, openedAt: 1 };
  try {
    acceptContent({ ...rings, generation: 2 });
    native.dismiss?.({ requestedAt: 2, reason: "escape", openings: [{ ...target, generation }] });
    expect(pressFlyoutArrow()).toBe(true);
    native.dismiss?.({ requestedAt: 2, reason: "escape", openings: [{ ...target, toolsetId: "core.art", generation: 2 }] });
    expect(pressFlyoutArrow()).toBe(true);
    native.dismiss?.({ requestedAt: 2, reason: "escape", openings: [{ ...target, generation: 2 }] });
    expect(pressFlyoutArrow()).toBe(false);
    acceptContent({ ...rings, generation: 2 });
    expect(pressFlyoutArrow()).toBe(false);
    acceptContent({ ...rings, generation: 3 });
    expect(pressFlyoutArrow()).toBe(true);
    native.dismiss?.({ requestedAt: 1 });
    expect(pressFlyoutArrow()).toBe(false);
  } finally { stop(); }
});

it("focuses keyboard flyout choices and traverses Tab without scrolling", async () => {
  const focus = vi.spyOn(HTMLElement.prototype, "focus");
  await act(async () => root.render(createElement(PalettePopoverWindow, { toolsetId: "core.bondStereo", kind: "flyout", prewarm: true })));
  await act(async () => pushContent({ ...rings, toolsetId: "core.bondStereo",
    flyout: { ...rings.flyout, id: "stereo", variant: "bondStereo", keyboardOpen: true } }));
  expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
  await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true })); });
  expect(focus).toHaveBeenCalledTimes(2);
  expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
});

it("disables overflow and scroll anchoring only in the popover document and shell", () => {
  const css = readFileSync("apps/desktop/src/App.css", "utf8");
  for (const selector of ["body.palette-popover-window-body #root", ".palette-popover-shell"]) {
    const rule = css.slice(css.indexOf(`${selector} {`)).split("}")[0];
    expect(rule).toContain("overflow: hidden");
    expect(rule).toContain("overflow-anchor: none");
  }
});
