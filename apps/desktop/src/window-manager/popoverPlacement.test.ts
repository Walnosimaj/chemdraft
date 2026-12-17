import { describe, expect, it, vi } from "vitest";
import type { ShortcutPlatform } from "@chemdraft/shortcut-engine";
import {
  contentPhysicalSize, onScreenRowWidth, placeAnchoredPopover, placePopoverForOpening, placePopoverInWorkArea,
  placePopoverWindow, popoverAnchorProbe, popoverAnchorRect, popoverLogicalSize, popoverScreenAnchor, resolveAnchoredPopoverPosition,
  type PlacementBounds, type PopoverFrameInsets, type PopoverPlacementAnchor, type PopoverWorkArea
} from "./popoverPlacement";

// The Windows hands-on machine: display 200% (DPI 192), work area 2880x1210 physical, which is
// 1440x605 in the global logical space (each monitor divided by its own scale).
const SCALE = 2;
const WORK_AREA: PlacementBounds = { left: 0, top: 0, right: 1440, bottom: 605 };
const PHYSICAL_WORK_AREA = { width: 2880, height: 1210 };

type CssRect = { left: number; top: number; right: number; bottom: number };

/** Open a popover of `cssSize` under the CSS rectangle `anchor` of a window whose inner origin is
 *  the work area's top-left, as the openers do: native origin plus CSS offsets times the factor. */
function openUnder(anchor: CssRect, cssSize: { width: number; height: number }, pageRatio: number, {
  platform = "windows", scale = SCALE, workArea = WORK_AREA, origin
}: { platform?: ShortcutPlatform; scale?: number; workArea?: PlacementBounds; origin?: { x: number; y: number } } = {}) {
  origin ??= { x: workArea.left, y: workArea.top };
  const factor = platform === "windows" ? pageRatio / scale : 1;
  const placementAnchor: PopoverPlacementAnchor = {
    x: origin.x + anchor.left * factor, y: origin.y + (anchor.bottom + 4) * factor, flipY: origin.y + (anchor.top - 4) * factor
  };
  const placed = placePopoverWindow({ anchor: placementAnchor, cssSize, platform, pageRatio, area: { workArea, scale } });
  const physical = platform === "windows" ? contentPhysicalSize(cssSize, pageRatio)
    : { width: Math.ceil(cssSize.width) * scale, height: Math.ceil(cssSize.height) * scale };
  // What the page reports in CSS px from the work area's top, as the hands-on measured it.
  const css = (logicalY: number) => (logicalY - workArea.top) / factor;
  const before = { top: css(placementAnchor.y), bottom: css(placementAnchor.y) + cssSize.height };
  const after = { top: css(placed.y), bottom: css(placed.y) + cssSize.height };
  // Native placement rounds the global logical point to physical pixels with the monitor's scale.
  const frame = {
    left: Math.round(placed.x * scale), top: Math.round(placed.y * scale),
    right: Math.round(placed.x * scale) + physical.width, bottom: Math.round(placed.y * scale) + physical.height
  };
  return { placed, before, after, frame };
}

function expectInsideWorkArea(frame: { left: number; top: number; right: number; bottom: number },
  workArea = WORK_AREA, scale = SCALE) {
  expect(frame.left).toBeGreaterThanOrEqual(Math.round(workArea.left * scale));
  expect(frame.top).toBeGreaterThanOrEqual(Math.round(workArea.top * scale));
  expect(frame.right).toBeLessThanOrEqual(Math.round(workArea.right * scale));
  expect(frame.bottom).toBeLessThanOrEqual(Math.round(workArea.bottom * scale));
}

describe("placePopoverInWorkArea", () => {
  const size = { width: 200, height: 300 };

  it("keeps the preferred place under the anchor when it fits", () => {
    expect(placePopoverInWorkArea({ anchor: { x: 100, y: 100, flipY: 70 }, size, workArea: WORK_AREA }))
      .toEqual({ x: 100, y: 100, horizontal: "preferred", vertical: "preferred" });
  });

  it("flips above the anchor when the bottom overflows and it fits above", () => {
    expect(placePopoverInWorkArea({ anchor: { x: 100, y: 400, flipY: 370 }, size, workArea: WORK_AREA }))
      .toEqual({ x: 100, y: 70, horizontal: "preferred", vertical: "flipped" });
  });

  it("clamps into the work area when there is no room above either", () => {
    expect(placePopoverInWorkArea({ anchor: { x: 100, y: 400, flipY: 250 }, size, workArea: WORK_AREA }))
      .toEqual({ x: 100, y: 305, horizontal: "preferred", vertical: "clamped" });
    // An anchor without a flip edge clamps too.
    expect(placePopoverInWorkArea({ anchor: { x: 100, y: 400 }, size, workArea: WORK_AREA }).y).toBe(305);
  });

  it("shifts left when the right edge overflows, and flips a side-opening popover", () => {
    expect(placePopoverInWorkArea({ anchor: { x: 1400, y: 100 }, size, workArea: WORK_AREA }))
      .toEqual({ x: 1240, y: 100, horizontal: "clamped", vertical: "preferred" });
    expect(placePopoverInWorkArea({ anchor: { x: 1400, y: 100, flipX: 1300 }, size, workArea: WORK_AREA }))
      .toMatchObject({ x: 1100, horizontal: "flipped" });
    // A side flip that does not fit either is clamped.
    expect(placePopoverInWorkArea({ anchor: { x: 1400, y: 100, flipX: 150 }, size, workArea: WORK_AREA }))
      .toMatchObject({ x: 1240, horizontal: "clamped" });
    // A preferred start past the LEFT edge is clamped right, never flipped.
    expect(placePopoverInWorkArea({ anchor: { x: -30, y: 100, flipX: 900 }, size, workArea: WORK_AREA }))
      .toMatchObject({ x: 0, horizontal: "clamped" });
  });

  it("pins a popover larger than the work area to its top-left edge without shrinking it", () => {
    const placed = placePopoverInWorkArea({ anchor: { x: 300, y: 400, flipY: 380 }, size: { width: 1600, height: 700 }, workArea: WORK_AREA });
    expect(placed).toEqual({ x: 0, y: 0, horizontal: "pinned", vertical: "pinned" });
    // Exactly the work area's size fits only at its edge.
    expect(placePopoverInWorkArea({ anchor: { x: 30, y: 30 }, size: { width: 1440, height: 605 }, workArea: WORK_AREA }))
      .toMatchObject({ x: 0, y: 0 });
  });

  it("keeps a margin while it fits and gives it up before overflowing", () => {
    expect(placePopoverInWorkArea({ anchor: { x: 1400, y: 590 }, size, workArea: WORK_AREA, margin: 4 }))
      .toMatchObject({ x: 1236, y: 301 });
    expect(placePopoverInWorkArea({ anchor: { x: 1400, y: 590 }, size: { width: 1438, height: 603 }, workArea: WORK_AREA, margin: 4 }))
      .toMatchObject({ x: 1, y: 1 });
  });

  it("places at the anchor when its monitor is unknown", () => {
    expect(placePopoverInWorkArea({ anchor: { x: 5000, y: 5000, flipY: 4000 }, size }))
      .toEqual({ x: 5000, y: 5000, horizontal: "preferred", vertical: "preferred" });
  });

  it("uses a negative-origin second monitor's own work area", () => {
    // A 100% monitor LEFT of the 200% primary (logical -1920..0) with a 40 px taskbar.
    const left = { left: -1920, top: 0, right: 0, bottom: 1040 };
    // A picker opened near its right edge stays on it instead of running onto the primary.
    expect(placePopoverInWorkArea({ anchor: { x: -100, y: 900, flipY: 870 }, size: { width: 310, height: 186 }, workArea: left }))
      .toEqual({ x: -310, y: 684, horizontal: "clamped", vertical: "flipped" });
    // A monitor ABOVE the primary (negative y).
    const above = { left: 0, top: -1080, right: 1920, bottom: -40 };
    expect(placePopoverInWorkArea({ anchor: { x: 10, y: -100, flipY: -130 }, size: { width: 310, height: 186 }, workArea: above }))
      .toMatchObject({ y: -316, vertical: "flipped" });
  });
});

describe("popoverLogicalSize", () => {
  it.each([
    [2, { width: 196, height: 229 }, { width: 196, height: 229 }],
    [2.5, { width: 196, height: 229 }, { width: 245, height: 286.5 }],
    [3, { width: 196, height: 229 }, { width: 294, height: 343.5 }]
  ])("spans the Windows device pixels over the monitor scale at page ratio %s", (pageRatio, css, logical) => {
    expect(popoverLogicalSize(css, { platform: "windows", pageRatio, monitorScale: 2 })).toEqual(logical);
  });

  it("sizes macOS and Linux windows in whole CSS pixels, whatever the scale", () => {
    for (const platform of ["macos", "linux"] as const) {
      expect(popoverLogicalSize({ width: 310.2, height: 185.5 }, { platform, pageRatio: 2, monitorScale: 2 }))
        .toEqual({ width: 311, height: 186 });
    }
  });

  it("assumes no Text scaling on Windows when the monitor scale is unknown", () => {
    expect(popoverLogicalSize({ width: 100, height: 52 }, { platform: "windows", pageRatio: 1.25 }))
      .toEqual({ width: 100, height: 52 });
  });
});

describe("popoverAnchorProbe", () => {
  it("finds the monitor inside the anchor, not at the popover's preferred corner", () => {
    expect(popoverAnchorProbe({ x: 10, y: 1084, flipY: 1050 })).toEqual({ x: 10, y: 1067 });
    expect(popoverAnchorProbe({ x: 120, y: 20, flipX: 80 })).toEqual({ x: 100, y: 20 });
    expect(popoverAnchorProbe({ x: 10, y: 20 })).toEqual({ x: 10, y: 20 });
  });
});

// The four cases the Windows hands-on reported at display 200%, 2880x1210 physical work area.
describe("Windows display 200% hands-on cases", () => {
  const EZ = { width: 196, height: 229 };
  const PICKER = { width: 310, height: 186 };

  it("E/Z at Text 125: flips above the badge instead of running off-screen", () => {
    // Work area 484 CSS tall. Before: 362-591 CSS, all three choices off-screen.
    const { before, after, frame, placed } = openUnder({ left: 600, top: 351, right: 614, bottom: 358 }, EZ, 2.5);
    expect(before).toEqual({ top: 362, bottom: 591 });
    expect(placed.vertical).toBe("flipped");
    expect(after.top).toBeCloseTo(117.8, 5);
    expect(after.bottom).toBeCloseTo(346.8, 5);
    expectInsideWorkArea(frame);
  });

  it("E/Z at Text 150: no room above either, so it is clamped fully inside", () => {
    // Work area 403.3 CSS tall. Before: 240-469 CSS, two choices under the taskbar.
    const { before, after, frame, placed } = openUnder({ left: 600, top: 229, right: 614, bottom: 236 }, EZ, 3);
    expect(before).toEqual({ top: 240, bottom: 469 });
    expect(placed.vertical).toBe("clamped");
    expect(after.top).toBeCloseTo(PHYSICAL_WORK_AREA.height / 3 - 229, 5);
    expect(after.bottom).toBeCloseTo(PHYSICAL_WORK_AREA.height / 3, 5);
    expect(frame.bottom).toBe(PHYSICAL_WORK_AREA.height);
    expectInsideWorkArea(frame);
  });

  it("Art color picker at Text 125: flips above its button instead of running 101 CSS px below", () => {
    const { before, after, frame, placed } = openUnder({ left: 40, top: 371, right: 68, bottom: 395 }, PICKER, 2.5);
    expect(before).toEqual({ top: 399, bottom: 585 });
    expect(before.bottom - PHYSICAL_WORK_AREA.height / 2.5).toBe(101);
    expect(placed.vertical).toBe("flipped");
    expect(after).toEqual({ top: 181, bottom: 367 });
    expectInsideWorkArea(frame);
  });

  it("Art color picker at Text 150: flips above its button instead of 8 px under the taskbar", () => {
    const buttonBottom = PHYSICAL_WORK_AREA.height / 3 + 8 - 186 - 4;
    const { before, after, frame, placed } = openUnder({ left: 40, top: buttonBottom - 28, right: 68, bottom: buttonBottom }, PICKER, 3);
    expect(before.bottom - PHYSICAL_WORK_AREA.height / 3).toBeCloseTo(8, 5);
    expect(placed.vertical).toBe("flipped");
    expect(after.bottom).toBeCloseTo(buttonBottom - 28 - 4, 5);
    expectInsideWorkArea(frame);
  });

  it.each([2, 2.5, 3])("keeps E/Z and the picker fully inside at page ratio %s from anywhere on screen", pageRatio => {
    const cssHeight = PHYSICAL_WORK_AREA.height / pageRatio;
    const cssWidth = PHYSICAL_WORK_AREA.width / pageRatio;
    for (const size of [EZ, PICKER]) {
      for (let top = 0; top < cssHeight - 10; top += 17) {
        for (const left of [0, cssWidth / 2, cssWidth - 20]) {
          const { frame } = openUnder({ left, top, right: left + 14, bottom: top + 7 }, size, pageRatio);
          expectInsideWorkArea(frame);
        }
      }
    }
  });

  it("is the same rule on macOS, whose work area excludes the menu bar and Dock", () => {
    // A 1512x982 point Retina display with a 33 pt menu bar and a 70 pt Dock.
    const workArea = { left: 0, top: 33, right: 1512, bottom: 912 };
    const { placed, frame } = openUnder({ left: 1450, top: 820, right: 1478, bottom: 848 }, PICKER, 2,
      { platform: "macos", workArea, origin: { x: 0, y: 0 } });
    expect(placed).toMatchObject({ x: 1512 - 310, horizontal: "clamped", y: 820 - 4 - 186, vertical: "flipped" });
    expectInsideWorkArea(frame, workArea);
  });
});

// Round 3 hands-on: display 200% (DPI 192), screen 3304x2074, work area 0,0-3304,1978 physical.
// A popover window's position is its OUTER rectangle: an invisible resize border, then a visible
// border around the content. Measured for the Text-150 ring flyout: outer 296x285 at x 3034,
// client 270x270, DWM visible frame 3045..3319, so the visible frame starts 11 px after the
// position and runs 4 px past the content (top and bottom assumed 1 and 4).
describe("placement keeps the VISIBLE frame inside the work area", () => {
  const SCALE_200 = 2;
  const PHYSICAL = { left: 0, top: 0, right: 3304, bottom: 1978 };
  const AREA: PlacementBounds = {
    left: PHYSICAL.left / SCALE_200, top: PHYSICAL.top / SCALE_200,
    right: PHYSICAL.right / SCALE_200, bottom: PHYSICAL.bottom / SCALE_200
  };
  const PHYSICAL_INSETS = { left: 11, top: 1, right: 4, bottom: 4 };
  // What the native side reports: physical insets over the window's scale.
  const FRAME: PopoverFrameInsets = {
    left: PHYSICAL_INSETS.left / SCALE_200, top: PHYSICAL_INSETS.top / SCALE_200,
    right: PHYSICAL_INSETS.right / SCALE_200, bottom: PHYSICAL_INSETS.bottom / SCALE_200
  };
  const RING = { width: 90, height: 90 };
  const COLOR_PICKER = { width: 310, height: 186 };

  /** Place a Windows popover and return its visible frame in physical pixels, as DWM reports it. */
  function visibleFrame(anchor: PopoverPlacementAnchor, cssSize: { width: number; height: number }, pageRatio: number,
    frame?: PopoverFrameInsets) {
    const placed = placePopoverWindow({
      anchor, cssSize, platform: "windows", pageRatio, area: { workArea: AREA, scale: SCALE_200 }, frame
    });
    const client = contentPhysicalSize(cssSize, pageRatio);
    const outerLeft = Math.round(placed.x * SCALE_200);
    const outerTop = Math.round(placed.y * SCALE_200);
    // The window as Windows draws it, whatever placement assumed.
    const left = outerLeft + PHYSICAL_INSETS.left;
    const top = outerTop + PHYSICAL_INSETS.top;
    return {
      placed,
      visible: { left, top, right: left + client.width + PHYSICAL_INSETS.right, bottom: top + client.height + PHYSICAL_INSETS.bottom }
    };
  }

  function expectVisibleInside(visible: { left: number; top: number; right: number; bottom: number }) {
    expect(visible.left).toBeGreaterThanOrEqual(PHYSICAL.left);
    expect(visible.top).toBeGreaterThanOrEqual(PHYSICAL.top);
    expect(visible.right).toBeLessThanOrEqual(PHYSICAL.right);
    expect(visible.bottom).toBeLessThanOrEqual(PHYSICAL.bottom);
  }

  // A ring button 40 px from the right edge of the work area; its flyout opens below it.
  const nearRight = (pageRatio: number): PopoverPlacementAnchor =>
    ({ x: AREA.right - 40, y: 300, flipY: 300 - 40 * pageRatio / SCALE_200 });

  it.each([
    [3, { left: 3045, right: 3319 }, { left: 3030, right: 3304 }],
    [2.5, { left: 3090, right: 3319 }, { left: 3075, right: 3304 }]
  ])("pulls the Main toolbar ring flyout at page ratio %s back inside the right edge", (pageRatio, before, after) => {
    // Round 2, which clamped the content alone: the visible frame ended 15 px past the work area.
    const old = visibleFrame(nearRight(pageRatio), RING, pageRatio);
    expect(old.visible).toMatchObject(before);
    expect(old.visible.right - PHYSICAL.right).toBe(15);
    const fixed = visibleFrame(nearRight(pageRatio), RING, pageRatio, FRAME);
    expect(fixed.placed.horizontal).toBe("clamped");
    expect(fixed.visible).toMatchObject(after);
    expectVisibleInside(fixed.visible);
  });

  it("pulls the Text toolbar Color picker back inside the right edge", () => {
    const anchor = { x: AREA.right - 100, y: 300, flipY: 280 };
    expect(visibleFrame(anchor, COLOR_PICKER, 3).visible).toMatchObject({ left: 2385, right: 3319 });
    const { visible, placed } = visibleFrame(anchor, COLOR_PICKER, 3, FRAME);
    expect(placed.horizontal).toBe("clamped");
    expect(visible).toMatchObject({ left: 2370, right: 3304 });
    expectVisibleInside(visible);
  });

  it.each([2.5, 3])("clamps the visible frame at the left, top and bottom edges at page ratio %s", pageRatio => {
    for (const size of [RING, COLOR_PICKER]) {
      // Left: the anchor sits past the work area's left edge.
      const left = visibleFrame({ x: AREA.left - 30, y: 300 }, size, pageRatio, FRAME);
      expect(left.placed.horizontal).toBe("clamped");
      expect(left.visible.left).toBe(PHYSICAL.left);
      expectVisibleInside(left.visible);
      // Top: the anchor sits above the work area's top edge.
      const top = visibleFrame({ x: 400, y: AREA.top - 30 }, size, pageRatio, FRAME);
      expect(top.placed.vertical).toBe("clamped");
      expect(top.visible.top).toBe(PHYSICAL.top);
      expectVisibleInside(top.visible);
      // Bottom: no room below and nowhere to flip.
      const bottom = visibleFrame({ x: 400, y: AREA.bottom - 10 }, size, pageRatio, FRAME);
      expect(bottom.placed.vertical).toBe("clamped");
      expect(bottom.visible.bottom).toBe(PHYSICAL.bottom);
      expectVisibleInside(bottom.visible);
    }
  });

  it.each([2.5, 3])("keeps every visible frame inside from anywhere on screen at page ratio %s", pageRatio => {
    for (const size of [RING, COLOR_PICKER, { width: 196, height: 229 }]) {
      for (let y = AREA.top - 20; y < AREA.bottom + 20; y += 23) {
        for (let x = AREA.left - 20; x < AREA.right + 20; x += 37) {
          const { visible } = visibleFrame({ x, y, flipY: y - 20, flipX: x - 10 }, size, pageRatio, FRAME);
          expectVisibleInside(visible);
        }
      }
    }
  });

  it("keeps the preferred position and the flip when the visible frame fits", () => {
    // Away from every edge nothing moves: the anchor is still the window's position.
    const free = visibleFrame({ x: 600, y: 300, flipY: 280 }, RING, 3, FRAME);
    expect(free.placed).toMatchObject({ x: 600, y: 300, horizontal: "preferred", vertical: "preferred" });
    // Near the bottom the flip still puts the content's bottom at flipY.
    const flipped = visibleFrame({ x: 600, y: AREA.bottom - 50, flipY: AREA.bottom - 80 }, RING, 3, FRAME);
    expect(flipped.placed.vertical).toBe("flipped");
    expect(flipped.placed.y).toBe(AREA.bottom - 80 - 135);
    expectVisibleInside(flipped.visible);
  });

  it("pins a visible frame larger than the work area at its start edge", () => {
    const placed = placePopoverInWorkArea({
      anchor: { x: 100, y: 100 }, size: { width: 2000, height: 1200 }, workArea: AREA, frame: FRAME
    });
    expect(placed).toMatchObject({ x: AREA.left - FRAME.left, y: AREA.top - FRAME.top, horizontal: "pinned", vertical: "pinned" });
  });

  it("keeps the tooltip margin from the visible frame", () => {
    const placed = placePopoverInWorkArea({
      anchor: { x: AREA.right - 20, y: 300 }, size: { width: 120, height: 26 }, workArea: AREA, margin: 4, frame: FRAME
    });
    expect(placed.x + FRAME.left + 120 + FRAME.right).toBe(AREA.right - 4);
  });

  it("treats missing or broken insets as no frame", () => {
    const anchor = { x: AREA.right - 40, y: 300 };
    const none = placePopoverInWorkArea({ anchor, size: { width: 135, height: 135 }, workArea: AREA });
    expect(placePopoverInWorkArea({
      anchor, size: { width: 135, height: 135 }, workArea: AREA, frame: { left: Number.NaN, top: 0, right: 2, bottom: 2 }
    })).toEqual(none);
    expect(none.x).toBe(AREA.right - 135);
  });
});

const screen = { left: 0, top: 0, right: 1920, bottom: 1040 };
const button = (left: number, top: number, size = 22): PlacementBounds => ({ left, top, right: left + size, bottom: top + size });
function inside(frame: { x: number; y: number }, size: { width: number; height: number }, area: typeof screen) {
  return frame.x >= area.left && frame.y >= area.top &&
    frame.x + size.width <= area.right && frame.y + size.height <= area.bottom;
}

describe("placeAnchoredPopover", () => {
  it("opens below the anchor when it fits", () => {
    expect(placeAnchoredPopover({ anchor: button(100, 100), size: { width: 240, height: 187 }, workArea: screen }))
      .toEqual({ x: 100, y: 126, side: "below" });
  });

  it("flips above the anchor near the bottom of the work area", () => {
    // 900 + 22 + 4 + 187 = 1113 > 1040, while 900 - 4 - 187 = 709 fits.
    expect(placeAnchoredPopover({ anchor: button(100, 900), size: { width: 240, height: 187 }, workArea: screen }))
      .toEqual({ x: 100, y: 709, side: "above" });
  });

  it("shifts onto the roomier side when neither side fits whole", () => {
    const area = { left: 0, top: 0, right: 800, bottom: 300 };
    // Room below 300 - 176 = 124, above 150 - 4 = 146: above wins, then shifts down to the top.
    const above = placeAnchoredPopover({ anchor: button(10, 150), size: { width: 100, height: 250 }, workArea: area });
    expect(above).toEqual({ x: 10, y: 0, side: "above" });
    // Room below 300 - 76 = 224, above 50 - 4 = 46: below wins, then shifts up to fit.
    const below = placeAnchoredPopover({ anchor: button(10, 50), size: { width: 100, height: 250 }, workArea: area });
    expect(below).toEqual({ x: 10, y: 50, side: "below" });
    expect(inside(below, { width: 100, height: 250 }, area)).toBe(true);
  });

  it("shifts left at the right edge and right at the left edge", () => {
    const size = { width: 240, height: 187 };
    expect(placeAnchoredPopover({ anchor: button(1900, 100), size, workArea: screen }).x).toBe(1920 - 240);
    expect(placeAnchoredPopover({ anchor: button(-30, 100), size, workArea: screen }).x).toBe(0);
  });

  it("keeps the frame off the menu bar and the Dock or taskbar", () => {
    // macOS: a 25 pt menu bar on top and a Dock at the bottom; Windows/Linux: a bottom taskbar.
    const area = { left: 0, top: 25, right: 1512, bottom: 905 };
    const size = { width: 240, height: 187 };
    const nearDock = placeAnchoredPopover({ anchor: button(300, 860), size, workArea: area });
    expect(nearDock.side).toBe("above");
    expect(inside(nearDock, size, area)).toBe(true);
    const nearMenuBar = placeAnchoredPopover({ anchor: button(300, 26), size, workArea: area });
    expect(nearMenuBar).toEqual({ x: 300, y: 52, side: "below" });
  });

  it("pins a popover larger than the work area to its top-left", () => {
    const area = { left: 0, top: 0, right: 200, bottom: 150 };
    expect(placeAnchoredPopover({ anchor: button(50, 50), size: { width: 300, height: 400 }, workArea: area }))
      .toMatchObject({ x: 0, y: 0 });
  });

  it("works on a secondary monitor with a negative or offset origin", () => {
    // A monitor left of and below the primary: logical work area -1920..0 × 1080..2120.
    const area = { left: -1920, top: 1080, right: 0, bottom: 2120 };
    const size = { width: 240, height: 187 };
    const nearBottom = placeAnchoredPopover({ anchor: button(-100, 2050), size, workArea: area });
    expect(nearBottom).toEqual({ x: -240, y: 2050 - 4 - 187, side: "above" });
    expect(inside(nearBottom, size, area)).toBe(true);
    const nearTopLeft = placeAnchoredPopover({ anchor: button(-1930, 1070), size, workArea: area });
    expect(nearTopLeft).toEqual({ x: -1920, y: 1096, side: "below" });
  });

  it.each([1, 1.25, 1.5])("stays inside the work area on the physical pixel grid at scale %s", (scale) => {
    // A 2560×1440 panel at this scale with a 48 px taskbar: the work area in logical points.
    const area = { left: 0, top: 0, right: 2560 / scale, bottom: (1440 - 48) / scale };
    const size = { width: 241, height: 187 };
    for (const anchor of [button(5, 5), button(area.right - 3, 3), button(3, area.bottom - 25),
      button(area.right - 30, area.bottom - 24), button(area.right / 2 + 0.3, area.bottom / 2 + 0.7)]) {
      const frame = placeAnchoredPopover({ anchor, size, workArea: area, scale });
      const physical = { x: Math.round(frame.x * scale), y: Math.round(frame.y * scale) };
      // Whole physical pixels: the conversion back cannot round the frame out of the work area.
      expect(Math.abs(frame.x * scale - physical.x)).toBeLessThan(1e-6);
      expect(Math.abs(frame.y * scale - physical.y)).toBeLessThan(1e-6);
      expect(physical.x).toBeGreaterThanOrEqual(0);
      expect(physical.y).toBeGreaterThanOrEqual(0);
      expect(physical.x + Math.ceil(size.width * scale)).toBeLessThanOrEqual(2560);
      expect(physical.y + Math.ceil(size.height * scale)).toBeLessThanOrEqual(1440 - 48);
    }
  });

  it("uses a 1.5 scale secondary monitor's own grid and origin", () => {
    // Physical origin (-3456, 0), 3456×2160 at 150% with a 72 px taskbar.
    const scale = 1.5;
    const area = { left: -3456 / scale, top: 0, right: 0, bottom: (2160 - 72) / scale };
    const size = { width: 240, height: 187 };
    const frame = placeAnchoredPopover({ anchor: button(-20, area.bottom - 30), size, workArea: area, scale });
    expect(frame.side).toBe("above");
    expect(frame.x).toBe(-240);
    expect(inside(frame, size, area)).toBe(true);
  });
});

describe("Effect color popover at the bottom of a Windows work area (1.2.4 report)", () => {
  // Reported: popover top y 1208, height 187, availHeight 1296 — 99 px under the taskbar.
  const area = { left: 0, top: 0, right: 2304, bottom: 1296 };
  // The Effect swatch whose bottom + 4 gave that top: bottom 1204, a 22 pt control.
  const swatch = { left: 1500, top: 1182, right: 1522, bottom: 1204 };
  const size = { width: 252, height: 187 };

  it.each([1, 1.25, 1.5])("flips above the swatch and is fully inside at scale %s", (scale) => {
    const frame = placeAnchoredPopover({ anchor: swatch, size, workArea: area, scale });
    expect(frame.side).toBe("above");
    expect(frame.y + size.height).toBeLessThanOrEqual(1296);
    expect(frame.y + size.height).toBeLessThanOrEqual(swatch.top);
    expect(inside(frame, size, area)).toBe(true);
  });

  it("resolves the popover payload's anchor against the work area under the swatch", async () => {
    const readArea = vi.fn(async () => ({ ...area, scale: 1.5 }));
    const anchor = { x: swatch.left, y: swatch.bottom + 4, rect: swatch };
    const position = await resolveAnchoredPopoverPosition(anchor, size, readArea);
    expect(readArea).toHaveBeenCalledWith(1511, 1193);
    expect(position.y).toBeLessThanOrEqual(1296 - 187);
    expect(position.y + 187).toBeLessThanOrEqual(swatch.top);
  });

  it("keeps the bare below-anchor point only when no work area is known", async () => {
    const position = await resolveAnchoredPopoverPosition({ x: 1500, y: 1208 }, size, async () => undefined);
    expect(position).toEqual({ x: 1500, y: 1208 });
  });

  it("treats a payload without a rect as a zero-height anchor at its point", () => {
    expect(popoverAnchorRect({ x: 10, y: 30 })).toEqual({ left: 10, top: 26, right: 10, bottom: 26 });
  });
});

// The one dispatcher every popover opening (reveal and refit) places itself with. The suites above
// call placePopoverWindow, placeAnchoredPopover and the resolver directly, so only these cases
// catch a dispatcher that picks the wrong rule.
describe("placePopoverForOpening", () => {
  // The toolbar replay anchor of palette-overlay-scale.dom.test.ts: a button at CSS (100, 28)-(140, 40)
  // of a window at (200, 300) with a CSS-to-native factor of 1.25, so its 4 CSS px gap is 5.
  const T: PopoverPlacementAnchor = { x: 325, y: 355, flipY: 330, rect: { left: 325, top: 335, right: 375, bottom: 350 } };
  const area = (right: number, bottom: number, extra: Omit<PopoverWorkArea, keyof PlacementBounds> = {}): PopoverWorkArea =>
    ({ left: 0, top: 0, right, bottom, ...extra });

  it("builds the toolbar anchor from the opener's origin, trigger and factor, and probes the trigger's center", () => {
    expect(popoverScreenAnchor({ x: 200, y: 300 }, { left: 100, top: 28, right: 140, bottom: 40 }, 1.25)).toEqual(T);
    // A partial older trigger keeps only the fields it can give.
    expect(popoverScreenAnchor({ x: 200, y: 300 }, { left: 100, top: Number.NaN, right: 140, bottom: 40 }, 1.25))
      .toEqual({ x: 325, y: 355 });
    expect(popoverAnchorProbe(T)).toEqual({ x: 350, y: 342.5 });
    expect(popoverAnchorProbe({ x: 750, y: 452.5, flipY: 433.75 })).toEqual({ x: 750, y: 443.125 });
  });

  it("(a) places an unscaled Windows rectangle on the monitor's pixel grid, on its roomier side", async () => {
    const cssSize = { width: 220, height: 340 };
    expect(await placePopoverForOpening({ anchor: T, cssSize, platform: "windows", pageRatio: 2, area: area(1440, 380, { scale: 2 }) }))
      .toEqual({ x: 325, y: 0 });
    // The visible-frame rule would have kept it 40 lower.
    expect(placePopoverWindow({ anchor: T, cssSize, platform: "windows", pageRatio: 2,
      area: { workArea: area(1440, 380), scale: 2 } }).y).toBe(40);
  });

  it("(b) places a rectangle by the visible-frame rule when only an estimated scale is known", async () => {
    expect(await placePopoverForOpening({
      anchor: T, cssSize: { width: 220, height: 340 }, platform: "windows", pageRatio: 2, area: area(1440, 380, { estimatedScale: 2 })
    })).toEqual({ x: 325, y: 40 });
  });

  it("(c) keeps the gap the opener encoded, not a fixed one", async () => {
    const cssSize = { width: 220, height: 64 };
    expect(await placePopoverForOpening({ anchor: T, cssSize, platform: "macos", pageRatio: 2, area: area(1440, 400, { scale: 2 }) }))
      .toEqual({ x: 325, y: 266 });
    expect(placeAnchoredPopover({ anchor: T.rect!, size: cssSize, workArea: area(1440, 400), scale: 2 }).y).toBe(267);
  });

  it("(d) keeps a Text-scaled, framed Windows popover's visible right edge on the work area's", async () => {
    const anchor = { x: 1612, y: 300, rect: { left: 1612, top: 280, right: 1640, bottom: 296 } };
    const frame = { left: 5.5, top: 0.5, right: 2, bottom: 2 };
    const cssSize = { width: 90, height: 90 };
    const placed = await placePopoverForOpening({
      anchor, cssSize, platform: "windows", pageRatio: 3, area: area(1652, 989, { scale: 2, frame })
    });
    expect(placed).toEqual({ x: 1509.5, y: 300 });
    const width = popoverLogicalSize(cssSize, { platform: "windows", pageRatio: 3, monitorScale: 2 }).width;
    expect((placed.x + frame.left + width + frame.right) * 2).toBe(3304);
    // The pixel-grid rule ignores the frame and would leave the visible border past the edge.
    expect(placeAnchoredPopover({ anchor: anchor.rect, size: { width, height: width }, workArea: area(1652, 989), scale: 2 }).x)
      .toBe(1517);
    // Without a flip edge of its own, a rectangle flips to end the same gap above its control.
    expect(await placePopoverForOpening({
      anchor, cssSize, platform: "windows", pageRatio: 3, area: area(1652, 400, { scale: 2, frame })
    })).toEqual({ x: 1509.5, y: 276 - width });
  });

  it("(e) keeps a point and flip anchor where it prefers when only an estimated scale is known", async () => {
    const anchor = { x: 750, y: 452.5, flipY: 433.75 };
    const input = { anchor, cssSize: { width: 90, height: 90 }, platform: "windows" as const, pageRatio: 2.5 };
    expect(await placePopoverForOpening({ ...input, area: area(800, 500, { estimatedScale: 2.5 }) })).toEqual({ x: 750, y: 452.5 });
    expect(await placePopoverForOpening(input)).toEqual({ x: 750, y: 452.5 });
    // A measured scale is a real monitor: the same anchor is then kept inside it.
    expect(await placePopoverForOpening({ ...input, area: area(800, 500, { scale: 2.5 }) })).toEqual({ x: 710, y: 343.75 });
    // An older native side's monitor reply has bounds and neither scale field: it is still a monitor.
    expect(await placePopoverForOpening({ ...input, area: area(800, 500, {}) })).toEqual({ x: 710, y: 343.75 });
  });
});

describe("onScreenRowWidth", () => {
  // Display 200%: a 1652-point work area; the window's content starts 14 CSS px inside its outer left.
  const area: PlacementBounds = { left: 0, top: 0, right: 1652, bottom: 989 };

  it("caps a row at the CSS width left between the content's left and the work area's right", () => {
    expect(onScreenRowWidth(0, 14, area, 1)).toBe(1638); // Text 100%
    expect(onScreenRowWidth(0, 14, area, 1.25)).toBe(1307); // Text 125%
    expect(onScreenRowWidth(0, 14, area, 1.5)).toBe(1087); // Text 150%
  });

  it("follows the window's outer left, down to nothing when the window starts past the edge", () => {
    expect(onScreenRowWidth(-100, 14, area, 1)).toBe(1738);
    expect(onScreenRowWidth(1652, 14, area, 1)).toBe(0);
  });

  it("gives no width for unusable input", () => {
    expect(onScreenRowWidth(Number.NaN, 14, area, 1)).toBeUndefined();
    expect(onScreenRowWidth(0, Number.NaN, area, 1)).toBeUndefined();
    expect(onScreenRowWidth(0, 14, { ...area, right: Number.NaN }, 1)).toBeUndefined();
    expect(onScreenRowWidth(0, 14, area, Number.NaN)).toBeUndefined();
    expect(onScreenRowWidth(0, 14, area, 0)).toBeUndefined();
  });
});
