// @vitest-environment jsdom
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { listen } from "@tauri-apps/api/event";
import { depictSmiles2D, ensureOclResources } from "@chemdraft/ocl-adapter";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PaletteWindow } from "../PaletteWindow";
import { createPhase4Document, getSelectedMolecule, insertNativeMolfileMolecule } from "../documentWorkflow";
import { PALETTE_TOOLTIP_DOM_EVENT, type PaletteTooltipDomDetail } from "../toolbars/toolbarTooltip";
import { useBondStereoPopover } from "../useBondStereoPopover";
import {
  cssToNativeLogicalFactor, currentWindowLogicalPosition, PALETTE_TOOLTIP_SHOW_EVENT, placePopoverWindow,
  requestToolsetPopoverContent, type PaletteTooltipPayload, type ToolsetPopoverAnchor, type ToolsetPopoverContentPayload
} from "./index";

const origin = { x: 200, y: 300 };
const rect = { x: 100, y: 28, left: 100, right: 140, top: 28, bottom: 40, width: 40, height: 12, toJSON() {} };
// Under the button (bottom 40 + 4 CSS px), or above it with the bottom edge at top 28 - 4 CSS px.
const anchor = { x: 325, y: 355, flipY: 330 };
const invoke = vi.fn((_command: string, _args?: unknown): unknown => undefined);
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("devicePixelRatio", 1.5625);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  mockWindows("toolset-core-main");
  invoke.mockReset().mockImplementation(command => {
    if (command === "window_logical_position") return { ...origin, scale: 1.25 };
  });
  mockIPC(invoke, { shouldMockEvents: true });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  clearMocks();
  vi.unstubAllGlobals();
});

it.each([
  ["windows", 1.25, 1.25, 100, 300, 340],
  ["windows", 1.5625, 1.25, 100, 325, 350],
  ["windows", 1.875, 1.25, 100, 350, 360],
  ["windows", 1.5625, 1.25, -8, 190, 350],
  ["macos", 2, 2, 100, 300, 340],
  ["linux", 2, 2, 100, 300, 340]
] as const)("uses %s page ratio %s and native scale %s for local x=%s", async (platform, ratio, scale, localX, x, y) => {
  invoke.mockReturnValue({ ...origin, scale });
  const position = await currentWindowLogicalPosition("outer", { includeScale: true });
  expect(invoke).toHaveBeenCalledExactlyOnceWith("window_logical_position", {});
  const factor = cssToNativeLogicalFactor(platform, ratio, position?.scale);
  expect.soft(position).toEqual({ ...origin, scale });
  expect({ x: position!.x + localX * factor, y: position!.y + 40 * factor }).toEqual({ x, y });
  expect({ x: position!.x + 0 * factor, y: position!.y + 0 * factor }).toEqual(origin);
});

it("keeps the position-only shape by default and accepts a legacy reply without scale", async () => {
  expect(await currentWindowLogicalPosition()).toEqual(origin);
  invoke.mockReturnValueOnce(origin);
  expect(await currentWindowLogicalPosition("inner", { includeScale: true })).toEqual(origin);
  expect(invoke.mock.calls).toEqual([["window_logical_position", {}], ["window_logical_position", { contentOrigin: true }]]);
});

it("uses a unit factor if the page ratio or native scale is unavailable or invalid", () => {
  for (const [ratio, scale] of [[1.25, undefined], [1, -1], [0, 1], [Infinity, 1], [1, NaN]] as const) {
    expect(cssToNativeLogicalFactor("windows", ratio, scale)).toBe(1);
  }
});

async function expectScaledFlyout(toolsetId: string, open: () => void, expected: ToolsetPopoverAnchor = anchor) {
  const anchor = expected;
  const content = vi.fn();
  const stop = await listen<ToolsetPopoverContentPayload>("chemdraft://toolset-popover-content", ({ payload }) => {
    content(payload.toolsetId, payload.anchor);
  });
  try {
    await act(async () => open());
    const opens = invoke.mock.calls.filter(([command]) => command === "open_toolset_popover");
    expect.soft(opens).toEqual([["open_toolset_popover", expect.objectContaining({ toolsetId, x: anchor.x, y: anchor.y })]]);
    expect.soft(content).toHaveBeenCalledExactlyOnceWith(toolsetId, anchor);
    await act(async () => { await requestToolsetPopoverContent(toolsetId); });
    expect.soft(content).toHaveBeenCalledTimes(2);
    expect(content).toHaveBeenLastCalledWith(toolsetId, anchor);
  } finally {
    stop();
  }
}

it("opens a toolbar flyout below its scaled button and replays the same anchor", async () => {
  await act(async () => root.render(createElement(PaletteWindow, { toolsetId: "core.main", platform: "windows" })));
  const button = container.querySelector<HTMLButtonElement>('button[data-command-id="tool.benzene"]')!;
  button.closest<HTMLElement>("[data-command-flyout]")!.getBoundingClientRect = () => rect;
  // The button's own scaled rectangle rides along, so the popover can place itself against it.
  await expectScaledFlyout("core.main", () => {
    button.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
  }, { ...anchor, rect: { left: 325, top: 335, right: 375, bottom: 350 } });
});

it("converts the toolbar hover center and both tooltip gaps", async () => {
  await act(async () => root.render(createElement(PaletteWindow, { toolsetId: "core.main", platform: "windows" })));
  const show = vi.fn<(payload: PaletteTooltipPayload) => void>();
  const stop = await listen<PaletteTooltipPayload>(PALETTE_TOOLTIP_SHOW_EVENT, event => show(event.payload));
  try {
    await act(async () => window.dispatchEvent(new CustomEvent<PaletteTooltipDomDetail>(PALETTE_TOOLTIP_DOM_EVENT, {
      detail: { visible: true, title: "Benzene", anchor: rect }
    })));
    expect(show).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      anchorCenterX: 350, belowY: 357.5, aboveY: 327.5, sourceToolsetId: "core.main"
    }));
  } finally {
    stop();
  }
});

async function renderBadge(badgeRect: typeof rect, platform: "windows" | "linux" = "windows") {
  await ensureOclResources();
  const { molfile } = depictSmiles2D("CC=CC", { openUnspecifiedDoubleBonds: true });
  const document = insertNativeMolfileMolecule(createPhase4Document(), { x: 250, y: 250 }, molfile, "molfile-v2000");
  const molecule = getSelectedMolecule(document)!;
  const bond = molecule.bonds.find(candidate => candidate.stereo === "either")!;
  function Badge() {
    const open = useBondStereoPopover({
      document, targets: [{ objectId: molecule.id, bondId: bond.id }], reader: undefined,
      select() {}, invoke() {}, focusCanvas() {}
    }, platform);
    return createElement("button", { onClick: () => open({ objectId: molecule.id, bondId: bond.id, rect: badgeRect, keyboard: false }) });
  }
  await act(async () => root.render(createElement(Badge)));
}

// The Windows hands-on: display 200% (scale 2), work area 2880x1210 physical = 1440x605 global
// logical. The document's inner origin is the work area's top-left; the E/Z menu is 196x229 CSS.
it.each([
  // Text 125: badge at CSS y 351; before this fix the menu opened at CSS 362-591 of a 484 CSS work area.
  [2.5, 351, { top: 362, bottom: 591 }, "flipped"],
  // Text 150: badge at CSS y 229; before, CSS 240-469 of a 403.3 CSS work area.
  [3, 229, { top: 240, bottom: 469 }, "clamped"]
] as const)("opens the E/Z menu at page ratio %s from a badge at CSS y %s fully inside a 2880x1210 work area",
  async (pageRatio, badgeTop, before, vertical) => {
    vi.stubGlobal("devicePixelRatio", pageRatio);
    invoke.mockImplementation(command => {
      if (command === "window_logical_position") return { x: 0, y: 0, scale: 2 };
    });
    const badge = { ...rect, x: 600, left: 600, right: 614, top: badgeTop, bottom: badgeTop + 7, y: badgeTop, width: 14, height: 7 };
    await renderBadge(badge);
    const factor = pageRatio / 2;
    const opened = { x: 600 * factor, y: (badgeTop + 11) * factor, flipY: (badgeTop - 4) * factor };
    await expectScaledFlyout("core.bondStereo", () => container.querySelector("button")!.click(), opened);
    expect({ top: opened.y / factor, bottom: opened.y / factor + 229 }).toEqual(before);
    // The popover window places that anchor with the shared rule.
    const placed = placePopoverWindow({ anchor: opened, cssSize: { width: 196, height: 229 }, platform: "windows", pageRatio,
      area: { workArea: { left: 0, top: 0, right: 1440, bottom: 605 }, scale: 2 } });
    expect(placed.vertical).toBe(vertical);
    const height = Math.ceil(229 * pageRatio);
    const top = Math.round(placed.y * 2);
    expect(top).toBeGreaterThanOrEqual(0);
    expect(top + height).toBeLessThanOrEqual(1210);
    expect(Math.round(placed.x * 2) + Math.ceil(196 * pageRatio)).toBeLessThanOrEqual(2880);
  });

it("opens the document E/Z flyout with scaled offsets from the inner origin", async () => {
  await ensureOclResources();
  const { molfile } = depictSmiles2D("CC=CC", { openUnspecifiedDoubleBonds: true });
  const document = insertNativeMolfileMolecule(createPhase4Document(), { x: 250, y: 250 }, molfile, "molfile-v2000");
  const molecule = getSelectedMolecule(document)!;
  const bond = molecule.bonds.find(candidate => candidate.stereo === "either")!;
  function Badge() {
    const open = useBondStereoPopover({
      document, targets: [{ objectId: molecule.id, bondId: bond.id }], reader: undefined,
      select() {}, invoke() {}, focusCanvas() {}
    }, "windows");
    return createElement("button", { onClick: () => open({ objectId: molecule.id, bondId: bond.id, rect, keyboard: false }) });
  }
  await act(async () => root.render(createElement(Badge)));
  await expectScaledFlyout("core.bondStereo", () => container.querySelector("button")!.click());
  expect(invoke).toHaveBeenCalledWith("window_logical_position", { contentOrigin: true });
});

// linux-hidpi-scale (1.2.5): KDE on XWayland. GTK's scale is 1 at 100% to 175%, and WebKitGTK draws
// each CSS px `ratio` physical px wide in the palette and in its popover and tooltip windows alike.
// The palette measures that ratio (native client size over its viewport) and sends it with every
// flyout anchor and tooltip, so those windows size themselves to their drawn content.
describe("Linux palette popovers and tooltips at the drawn ratio", () => {
  const css = { width: 1306, height: 60 };
  const mountLinux = async (ratio: number, { resizable = false, gtkScale = 1 } = {}) => {
    vi.stubGlobal("devicePixelRatio", gtkScale);
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => window.setTimeout(() => callback(0), 0));
    vi.stubGlobal("cancelAnimationFrame", (handle: number) => window.clearTimeout(handle));
    const physical = { width: Math.round(css.width * ratio), height: Math.round(css.height * ratio) };
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(Math.floor(physical.width / ratio));
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(Math.floor(physical.height / ratio));
    invoke.mockImplementation(command => {
      if (command === "window_logical_position") return { ...origin, scale: gtkScale };
      if (command === "plugin:window|inner_size") return physical;
      if (command === "plugin:window|scale_factor") return gtkScale;
    });
    await act(async () => root.render(createElement(PaletteWindow, { toolsetId: "core.main", platform: "linux", resizable })));
  };
  const settle = () => act(async () => { await new Promise(resolve => window.setTimeout(resolve, 200)); });
  const openFlyout = async (expected: ToolsetPopoverAnchor) => {
    const button = container.querySelector<HTMLButtonElement>('button[data-command-id="tool.benzene"]')!;
    button.closest<HTMLElement>("[data-command-flyout]")!.getBoundingClientRect = () => rect;
    await expectScaledFlyout("core.main", () => {
      button.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    }, expected);
  };
  const showTooltip = async () => {
    const show = vi.fn<(payload: PaletteTooltipPayload) => void>();
    const stop = await listen<PaletteTooltipPayload>(PALETTE_TOOLTIP_SHOW_EVENT, event => show(event.payload));
    try {
      await act(async () => window.dispatchEvent(new CustomEvent<PaletteTooltipDomDetail>(PALETTE_TOOLTIP_DOM_EVENT, {
        detail: { visible: true, title: "Benzene", anchor: rect }
      })));
      await act(async () => { await new Promise(resolve => window.setTimeout(resolve, 0)); });
      expect(show).toHaveBeenCalledOnce();
      return show.mock.calls[0]![0];
    } finally {
      stop();
    }
  };
  // The button (left 100, right 140, top 28, bottom 40 CSS px) from a palette at (200, 300).
  const scaledAnchor = (factor: number): ToolsetPopoverAnchor => ({
    x: origin.x + 100 * factor, y: origin.y + 44 * factor, flipY: origin.y + 24 * factor,
    rect: { left: origin.x + 100 * factor, top: origin.y + 28 * factor, right: origin.x + 140 * factor, bottom: origin.y + 40 * factor }
  });
  const sizeReads = () => invoke.mock.calls.filter(([command]) =>
    command === "plugin:window|inner_size" || command === "plugin:window|scale_factor");

  it.each([1.25, 1.5, 1.75, 2])("sends the drawn scale %s with a flyout's anchor and a tooltip", async ratio => {
    await mountLinux(ratio);
    await settle();
    await openFlyout({ ...scaledAnchor(ratio), linuxContentScale: ratio });
    expect(await showTooltip()).toEqual(expect.objectContaining({
      anchorCenterX: origin.x + 120 * ratio, belowY: origin.y + 46 * ratio, aboveY: origin.y + 22 * ratio,
      linuxContentScale: ratio, sourceToolsetId: "core.main"
    }));
  });

  it("sends the anchor and tooltip of before at 100% and at GTK scale 2, with no reading of their own", async () => {
    for (const gtkScale of [1, 2]) {
      await mountLinux(gtkScale, { gtkScale });
      await settle();
      invoke.mockClear();
      await openFlyout(scaledAnchor(1));
      const tooltip = await showTooltip();
      expect(tooltip).not.toHaveProperty("linuxContentScale");
      expect(tooltip).toEqual(expect.objectContaining({ anchorCenterX: 320, belowY: 346, aboveY: 322 }));
      // The fit has measured: opening reads no frame and no scale (no IPC added at 100%).
      expect(sizeReads()).toEqual([]);
      await act(async () => root.unmount());
      root = createRoot(container);
    }
  });

  it("measures for an opening before the palette has a ratio of its own", async () => {
    // A resizable palette never fits, so it never has the fit's ratio; one reading, alongside the
    // position read, serves the opening, and is kept for the next one.
    await mountLinux(1.5, { resizable: true });
    expect(sizeReads()).toEqual([]);
    await openFlyout({ ...scaledAnchor(1.5), linuxContentScale: 1.5 });
    expect(sizeReads()).toHaveLength(2);
    expect(await showTooltip()).toEqual(expect.objectContaining({ linuxContentScale: 1.5 }));
    expect(sizeReads()).toHaveLength(2);
  });
});

// Review of 393957a7: the E/Z menu opens from the DOCUMENT window, which sent factor 1 and no drawn
// scale, so at 125-200% on KDE XWayland the menu was a CSS size in logical px (too small) and its
// anchor was the badge's CSS offset from the document's origin (misplaced). The document window
// carries GTK's menu bar inside its client area, so only its width gives the ratio: here the native
// inner height is the viewport's plus a 30 px menu bar.
describe("Linux E/Z menu from the document window at the drawn ratio", () => {
  const VIEWPORT = { width: 1200, height: 800 };
  const MENU_BAR = 30;
  const badge = { ...rect, x: 600, left: 600, right: 614, top: 351, bottom: 358, y: 351, width: 14, height: 7 };
  const openAt = async (ratio: number, gtkScale = 1) => {
    vi.stubGlobal("devicePixelRatio", gtkScale);
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(VIEWPORT.width);
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(VIEWPORT.height);
    const physical = { width: Math.round(VIEWPORT.width * ratio), height: Math.round(VIEWPORT.height * ratio) + MENU_BAR };
    invoke.mockImplementation(command => {
      if (command === "window_logical_position") return { ...origin, scale: gtkScale };
      if (command === "plugin:window|inner_size") return physical;
    });
    await renderBadge(badge, "linux");
  };
  const expected = (factor: number, linuxContentScale?: number): ToolsetPopoverAnchor => ({
    x: origin.x + 600 * factor, y: origin.y + (358 + 4) * factor, flipY: origin.y + (351 - 4) * factor,
    ...(linuxContentScale === undefined ? {} : { linuxContentScale })
  });

  it.each([1.25, 1.5, 1.75, 2])("anchors and scales the E/Z menu at draw ratio %s, GTK scale 1", async ratio => {
    await openAt(ratio);
    await expectScaledFlyout("core.bondStereo", () => container.querySelector("button")!.click(), expected(ratio, ratio));
    // The menu (196 x 229 CSS px) is drawn and placed at that scale.
    const placed = placePopoverWindow({ anchor: expected(ratio, ratio), cssSize: { width: 196, height: 229 },
      platform: "linux", pageRatio: 1, area: { workArea: { left: 0, top: 0, right: 1680, bottom: 981 }, scale: 1 } });
    expect(placed.y + Math.ceil(229 * ratio)).toBeLessThanOrEqual(981);
  });

  it.each([[1, 1], [2, 2]])("sends the anchor of before at draw ratio %s, GTK scale %s", async (ratio, gtkScale) => {
    await openAt(ratio, gtkScale);
    await expectScaledFlyout("core.bondStereo", () => container.querySelector("button")!.click(), expected(1));
  });

  it("reads the native size only on Linux", async () => {
    invoke.mockImplementation(command => command === "window_logical_position" ? { ...origin, scale: 1.25 } : undefined);
    vi.stubGlobal("devicePixelRatio", 1.25);
    await renderBadge(badge, "windows");
    await expectScaledFlyout("core.bondStereo", () => container.querySelector("button")!.click(), expected(1));
    expect(invoke.mock.calls.filter(([command]) => command === "plugin:window|inner_size")).toEqual([]);
  });
});
