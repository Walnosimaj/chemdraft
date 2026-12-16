import { describe, expect, it } from "vitest";
import type { ShortcutPlatform } from "@chemdraft/shortcut-engine";
import { linuxDrawnContentScale, linuxPalettePixelRatio } from "./paletteDrawRatio";
import {
  drawnWindowLogicalSize, placePopoverForOpening, popoverLogicalSize, popoverScreenAnchor, type PlacementBounds,
  type PopoverPlacementAnchor
} from "./popoverPlacement";
import { paletteCssToNativeFactor } from "./index";
import { paletteTooltipWindowSize, placePaletteTooltip } from "../PaletteTooltipWindow";

// linux-hidpi-scale (1.2.5): KDE on XWayland, 1680 x 1050 physical, the work area 1680 x 981 physical.
// GTK's scale is 1 at 100% to 175% (logical = physical) and 2 at 200%; WebKitGTK draws each CSS px
// `ratio` physical px wide. A flyout and a color picker measure their content in CSS px.
const PHYSICAL_AREA = { width: 1680, height: 981 };
const FLYOUT = { width: 240, height: 180 };
const PICKER = { width: 252, height: 318 };
const TOOLTIP = { width: 105, height: 22 };
// A palette button, in the palette's CSS px from its window origin.
const BUTTON = { left: 10, top: 5, right: 34, bottom: 29 };

type Case = { ratio: number; gtkScale: number };
const PLACE = { right: "the right edge", bottom: "the bottom edge", both: "the bottom-right corner" } as const;
const CASES: Case[] = [
  { ratio: 1, gtkScale: 1 },
  { ratio: 1.25, gtkScale: 1 },
  { ratio: 1.5, gtkScale: 1 },
  { ratio: 1.75, gtkScale: 1 },
  { ratio: 2, gtkScale: 1 },
  { ratio: 2, gtkScale: 2 }
];

const workAreaOf = (gtkScale: number): PlacementBounds =>
  ({ left: 0, top: 0, right: PHYSICAL_AREA.width / gtkScale, bottom: PHYSICAL_AREA.height / gtkScale });

/** What the palette sends: its button converted to global logical px, with the drawn content scale. */
function paletteAnchor(
  { ratio, gtkScale }: Case, platform: ShortcutPlatform, corner: "right" | "bottom" | "both"
): { anchor: PopoverPlacementAnchor; button: PlacementBounds } {
  const linuxPixelRatio = linuxPalettePixelRatio(platform, ratio, gtkScale);
  const factor = paletteCssToNativeFactor(platform, 1, gtkScale, linuxPixelRatio);
  const area = workAreaOf(gtkScale);
  // The palette's origin puts the button 4 logical px from the work area's right and/or bottom edge.
  const origin = {
    x: corner === "bottom" ? area.left + 400 : area.right - 4 - BUTTON.right * factor,
    y: corner === "right" ? area.top + 40 : area.bottom - 4 - BUTTON.bottom * factor
  };
  const placed = popoverScreenAnchor(origin, BUTTON, factor);
  const linuxContentScale = linuxDrawnContentScale(platform, linuxPixelRatio, gtkScale);
  return {
    anchor: linuxContentScale === undefined ? placed : { ...placed, linuxContentScale },
    button: placed.rect!
  };
}

/** The physical extent WebKitGTK draws `css` at: what the window has to cover. */
const drawnPhysical = (css: { width: number; height: number }, ratio: number) =>
  ({ width: Math.ceil(css.width * ratio), height: Math.ceil(css.height * ratio) });

describe("Linux popover windows sized and placed at the drawn ratio", () => {
  for (const testCase of CASES) {
    const { ratio, gtkScale } = testCase;
    for (const corner of ["right", "bottom", "both"] as const) {
      for (const [name, css] of [["flyout", FLYOUT], ["color picker", PICKER]] as const) {
        it(`keeps a ${name} near ${PLACE[corner]} wholly inside at ratio ${ratio}, GTK scale ${gtkScale}`, async () => {
          const { anchor, button } = paletteAnchor(testCase, "linux", corner);
          const area = { ...workAreaOf(gtkScale), scale: gtkScale };
          // The window the popover gives itself (sizeToContent) and the extent it is placed with.
          const size = drawnWindowLogicalSize(css, "linux", anchor.linuxContentScale);
          expect(popoverLogicalSize(css, { platform: "linux", pageRatio: 1, monitorScale: gtkScale,
            linuxContentScale: anchor.linuxContentScale })).toEqual(size);
          // As large as its drawn content: every physical pixel of it is inside the window.
          expect(size.width * gtkScale).toBeGreaterThanOrEqual(drawnPhysical(css, ratio).width);
          expect(size.height * gtkScale).toBeGreaterThanOrEqual(drawnPhysical(css, ratio).height);
          expect(size.width * gtkScale - drawnPhysical(css, ratio).width).toBeLessThanOrEqual(gtkScale);
          const position = await placePopoverForOpening({ anchor, cssSize: css, platform: "linux", pageRatio: 1, area });
          // Wholly inside the work area.
          expect(position.x).toBeGreaterThanOrEqual(area.left);
          expect(position.y).toBeGreaterThanOrEqual(area.top);
          expect(position.x + size.width).toBeLessThanOrEqual(area.right + 1e-9);
          expect(position.y + size.height).toBeLessThanOrEqual(area.bottom + 1e-9);
          // Beside its button: over or under it, never over it, and still in its column.
          const overlapsVertically = position.y < button.bottom && position.y + size.height > button.top;
          expect(overlapsVertically).toBe(false);
          expect(position.x).toBeLessThanOrEqual(button.right);
          expect(position.x + size.width).toBeGreaterThanOrEqual(button.left);
          if (corner !== "right") {
            // No room below the button: flipped above it.
            expect(position.y + size.height).toBeLessThanOrEqual(button.top);
          }
        });
      }
    }
  }

  it("is the size and place of before at 100% and where GTK's scale is the page's", async () => {
    for (const testCase of [{ ratio: 1, gtkScale: 1 }, { ratio: 2, gtkScale: 2 }]) {
      const { anchor } = paletteAnchor(testCase, "linux", "both");
      expect(anchor.linuxContentScale).toBeUndefined();
      expect(drawnWindowLogicalSize({ width: 240.4, height: 180 }, "linux", anchor.linuxContentScale))
        .toEqual({ width: 241, height: 180 });
    }
  });

  it("covers the drawn content with no rounding pixel too many", () => {
    expect(drawnWindowLogicalSize({ width: 81.6, height: 100 }, "linux", 1.25)).toEqual({ width: 102, height: 125 });
    expect(drawnWindowLogicalSize({ width: 100.4, height: 0 }, "linux", 1.5)).toEqual({ width: 151, height: 0 });
    // GTK scale 2 drawing at 2.5: 1.25 logical px per CSS px, so 2 x 125 = 250 physical px.
    expect(drawnWindowLogicalSize({ width: 100, height: 52 }, "linux", 1.25)).toEqual({ width: 125, height: 65 });
  });

  it.each(["macos", "windows"] as const)("never applies a drawn scale on %s", async platform => {
    for (const testCase of CASES) {
      const { anchor } = paletteAnchor(testCase, platform, "both");
      expect(anchor.linuxContentScale).toBeUndefined();
      // Even if one arrived, the platform's own sizing stands.
      expect(drawnWindowLogicalSize(FLYOUT, platform, 1.5)).toEqual({ width: 240, height: 180 });
      expect(popoverLogicalSize(FLYOUT, { platform, pageRatio: 1.5, monitorScale: 1.5, linuxContentScale: 1.5 }))
        .toEqual(popoverLogicalSize(FLYOUT, { platform, pageRatio: 1.5, monitorScale: 1.5 }));
      const area = { ...workAreaOf(1), scale: 1 };
      const scaled = { ...anchor, linuxContentScale: 1.5 };
      await expect(placePopoverForOpening({ anchor: scaled, cssSize: FLYOUT, platform, pageRatio: 1, area }))
        .resolves.toEqual(await placePopoverForOpening({ anchor, cssSize: FLYOUT, platform, pageRatio: 1, area }));
    }
  });
});

describe("Linux tooltip window sized and placed at the drawn ratio", () => {
  for (const testCase of CASES) {
    const { ratio, gtkScale } = testCase;
    for (const corner of ["right", "bottom", "both"] as const) {
      it(`keeps a tooltip near ${PLACE[corner]} wholly inside at ratio ${ratio}, GTK scale ${gtkScale}`, () => {
        const { anchor, button } = paletteAnchor(testCase, "linux", corner);
        const size = paletteTooltipWindowSize(TOOLTIP, "linux", { linuxContentScale: anchor.linuxContentScale });
        expect(size.width * gtkScale).toBeGreaterThanOrEqual(drawnPhysical(TOOLTIP, ratio).width);
        expect(size.height * gtkScale).toBeGreaterThanOrEqual(drawnPhysical(TOOLTIP, ratio).height);
        const factor = anchor.linuxContentScale ?? 1;
        const bounds = workAreaOf(gtkScale);
        const position = placePaletteTooltip({
          anchorCenterX: (button.left + button.right) / 2,
          belowY: button.bottom + 2 * factor,
          aboveY: button.top - 2 * factor,
          ...size,
          bounds
        });
        expect(position.x).toBeGreaterThanOrEqual(bounds.left);
        expect(position.y).toBeGreaterThanOrEqual(bounds.top);
        expect(position.x + size.width).toBeLessThanOrEqual(bounds.right);
        expect(position.y + size.height).toBeLessThanOrEqual(bounds.bottom);
        // Not over its button.
        expect(position.y < button.bottom && position.y + size.height > button.top).toBe(false);
      });
    }
  }

  it("is the size of before at 100%, on macOS and on Windows", () => {
    expect(paletteTooltipWindowSize({ width: 104.2, height: 21.5 }, "linux")).toEqual({ width: 105, height: 22 });
    expect(paletteTooltipWindowSize({ width: 104.2, height: 21.5 }, "macos", { linuxContentScale: 1.5 }))
      .toEqual({ width: 105, height: 22 });
    expect(paletteTooltipWindowSize({ width: 104, height: 22 }, "windows", { windowsFactor: 1.25, linuxContentScale: 1.5 }))
      .toEqual({ width: 130, height: 27.5 });
  });
});

// Review of 393957a7: the native side never makes a popover window smaller than 96 x 56 logical px
// (lib.rs, toolset_popover_window_config). At 125% the Group flyout (74 x 40.8 CSS px, drawn 93 x 51)
// was placed for 93 px at the work area's right edge while its window was 96 wide: 3 px past it.
describe("Linux popovers smaller than the native minimum window (linux-hidpi-scale)", () => {
  const GROUP = { width: 74, height: 40.8 };
  const area = { left: 0, top: 0, right: 1680, bottom: 981, scale: 1 };
  // The Group button at the work area's right edge, in global logical px.
  const button = { left: 1650, top: 100, right: 1675, bottom: 125 };
  const anchor = (linuxContentScale?: number): PopoverPlacementAnchor => ({
    x: button.left, y: button.bottom + 5, flipY: button.top - 5, rect: button,
    ...(linuxContentScale === undefined ? {} : { linuxContentScale })
  });

  it("places with the window the native side really makes", async () => {
    expect(drawnWindowLogicalSize(GROUP, "linux", 1.25)).toEqual({ width: 93, height: 51 });
    expect(popoverLogicalSize(GROUP, { platform: "linux", pageRatio: 1, linuxContentScale: 1.25 })).toEqual({ width: 96, height: 56 });
    const placed = await placePopoverForOpening({ anchor: anchor(1.25), cssSize: GROUP, platform: "linux", pageRatio: 1, area });
    expect(placed.x + 96).toBeLessThanOrEqual(area.right);
    expect(placed.x).toBe(1680 - 96);
  });

  it("changes nothing at 100% or off Linux", () => {
    expect(popoverLogicalSize(GROUP, { platform: "linux", pageRatio: 1 })).toEqual({ width: 74, height: 41 });
    expect(popoverLogicalSize(GROUP, { platform: "macos", pageRatio: 2, linuxContentScale: 1.25 })).toEqual({ width: 74, height: 41 });
    expect(popoverLogicalSize(GROUP, { platform: "windows", pageRatio: 1, monitorScale: 1 })).toEqual({ width: 74, height: 41 });
  });
});
