import { describe, expect, it } from "vitest";
import {
  confirmedDrawRatio, drawRatioNeedsConfirmation, linuxDocumentContentScale, linuxDrawnContentScale, linuxPalettePixelRatio, linuxReadingPixelRatio,
  measurePaletteDrawRatio, paletteAvailableHeight, paletteFitPayload, readingFitsDrawRatio, sameDrawRatio,
  type DrawRatioReading, type PixelExtent
} from "./paletteDrawRatio";
import { contentPhysicalSize, cssToNativeLogicalFactor, paletteCssToNativeFactor } from "./index";

// linux-hidpi-scale (1.2.5): KDE on XWayland, screen 1680 x 1050 physical. GTK's scale is 1 at 100%,
// 125% and 150%; WebKitGTK draws a CSS pixel `ratio` physical pixels wide. Main measures 1306 x 60
// CSS px; the work area is 1680 x 981 physical (logical = physical at GTK scale 1).
const MAIN = { width: 1306, height: 60 };
const AREA = { left: 0, top: 0, right: 1680, bottom: 981, physicalHeight: 981 };
// What the page reports at `ratio` in a window of `physical` pixels: a whole-pixel viewport.
const viewportOf = (physical: { width: number; height: number }, ratio: number) =>
  ({ width: Math.floor(physical.width / ratio), height: Math.floor(physical.height / ratio) });

describe("Linux palette draw ratio", () => {
  it.each([
    [1, 1],
    [1.25, 1.25],
    [1.5, 1.5],
    [2, 2]
  ])("measures %s from Main's old 1306 x 60 window and the viewport it shows", (ratio, expected) => {
    // Before the fix the window stayed 1306 x 60 at every ratio; at 1.5 the page showed 870 x 40.
    expect(measurePaletteDrawRatio(MAIN, viewportOf(MAIN, ratio))).toBe(expected);
  });

  it("reads the VM's 150% numbers: 1306 x 60 physical showing 870 x 40 CSS px", () => {
    expect(measurePaletteDrawRatio({ width: 1306, height: 60 }, { width: 870, height: 40 })).toBe(1.5);
    expect(measurePaletteDrawRatio({ width: 1306, height: 60 }, { width: 871, height: 40 })).toBe(1.5);
  });

  it("measures nothing from a page that is not laid out, a missing frame or axes that disagree", () => {
    expect(measurePaletteDrawRatio(undefined, { width: 870, height: 40 })).toBeUndefined();
    expect(measurePaletteDrawRatio(MAIN, { width: 0, height: 0 })).toBeUndefined();
    expect(measurePaletteDrawRatio({ width: 0, height: 60 }, { width: 870, height: 40 })).toBeUndefined();
    // The frame grew in width only and the viewport has not followed yet.
    expect(measurePaletteDrawRatio({ width: 1959, height: 60 }, { width: 870, height: 40 })).toBeUndefined();
    // A viewport much wider than the frame (jsdom's 1024 x 768 default) is no reading at all.
    expect(measurePaletteDrawRatio({ width: 1311, height: 58 }, { width: 1024, height: 768 })).toBeUndefined();
  });

  it("asks to confirm a changed ratio, and takes it only from two readings of the same frame", () => {
    const frame = { width: 1306, height: 60 };
    const at = (ratio: number | undefined, physical = frame, nativeScale: number | undefined = 1) => ({ physical, ratio, nativeScale });
    const first = at(1.5);
    expect(drawRatioNeedsConfirmation("linux", undefined, first)).toBe(true);
    expect(drawRatioNeedsConfirmation("linux", 1.5, first)).toBe(false);
    expect(drawRatioNeedsConfirmation("linux", undefined, at(1))).toBe(false);
    expect(drawRatioNeedsConfirmation("linux", undefined, at(undefined))).toBe(false);
    // GTK scale 2 drawing at 2 (200%): nothing to take.
    expect(drawRatioNeedsConfirmation("linux", undefined, at(2, frame, 2))).toBe(false);
    expect(confirmedDrawRatio("linux", undefined, first, at(1.5, { ...frame }))).toBe(1.5);
    // The frame moved between the readings, or the second disagrees: the accepted ratio stays.
    expect(confirmedDrawRatio("linux", undefined, first, at(1.5, { width: 1959, height: 90 }))).toBeUndefined();
    expect(confirmedDrawRatio("linux", undefined, first, at(2.25))).toBeUndefined();
    expect(confirmedDrawRatio("linux", undefined, first, at(undefined))).toBeUndefined();
    expect(confirmedDrawRatio("linux", 1.5, at(2.25), at(1.5))).toBe(1.5);
    // A live change back to 100%: confirmed, it returns to the CSS path.
    expect(confirmedDrawRatio("linux", 1.5, at(1), at(1))).toBeUndefined();
    // A live change from 150% to 125%.
    expect(confirmedDrawRatio("linux", 1.5, at(1.25), at(1.25))).toBe(1.25);
    // Off Linux nothing is ever taken.
    expect(confirmedDrawRatio("macos", undefined, first, at(1.5))).toBeUndefined();
    expect(confirmedDrawRatio("windows", undefined, first, at(1.5))).toBeUndefined();
  });

  it("uses a ratio only on Linux and only where it disagrees with GTK's window scale", () => {
    expect(linuxPalettePixelRatio("linux", 1.5, 1)).toBe(1.5);
    expect(linuxPalettePixelRatio("linux", 1, 1)).toBeUndefined();
    expect(linuxPalettePixelRatio("linux", 1.001, 1)).toBeUndefined();
    expect(linuxPalettePixelRatio("linux", 2, 2)).toBeUndefined();
    expect(linuxPalettePixelRatio("linux", 3, 2)).toBe(3);
    expect(linuxPalettePixelRatio("linux", undefined, 1)).toBeUndefined();
    expect(linuxPalettePixelRatio("linux", 1.5, undefined)).toBeUndefined();
    expect(linuxPalettePixelRatio("macos", 1.5, 1)).toBeUndefined();
    expect(linuxPalettePixelRatio("windows", 1.5, 1)).toBeUndefined();
    expect(sameDrawRatio(1.5, 1.5 + 1 / 400)).toBe(true);
    expect(sameDrawRatio(1.5, 1.25)).toBe(false);
  });

  describe("Main's content fit, 1306 x 60 CSS px against a 1680 x 981 work area", () => {
    // GTK's window scale is 1 on XWayland at 100%, 125% and 150%. At 2 it is either 2 (the CSS path
    // already gives 2612 x 120, so nothing changes) or 1 (GDK_SCALE unset, font DPI 192).
    it.each([
      [1, 1, undefined],
      [1.25, 1, { width: 1633, height: 75 }],
      [1.5, 1, { width: 1959, height: 90 }],
      [2, 1, { width: 2612, height: 120 }],
      [2, 2, undefined]
    ] as const)("at page ratio %s and GTK scale %s asks for the frame its content is drawn at", (ratio, gtkScale, physicalSize) => {
      const linuxRatio = linuxPalettePixelRatio("linux", measurePaletteDrawRatio(MAIN, viewportOf(MAIN, ratio)), gtkScale);
      const height = Math.min(MAIN.height, paletteAvailableHeight(AREA, linuxRatio));
      const payload = paletteFitPayload({ width: MAIN.width, height }, AREA, undefined, linuxRatio);
      // At ratio 1 exactly the request it always was: CSS only, no physical size.
      expect(payload).toEqual(physicalSize ? { ...MAIN, physicalSize } : MAIN);
      // A second fit from the frame this one produced asks for exactly the same: no resize loop.
      const frame = physicalSize ?? MAIN;
      const again = linuxPalettePixelRatio("linux", measurePaletteDrawRatio(frame, viewportOf(frame, ratio)), gtkScale);
      expect(again).toBe(linuxRatio);
      expect(paletteFitPayload({ width: MAIN.width, height }, AREA, undefined, again)).toEqual(payload);
    });

    it("caps the CSS height at the work area's physical height over the ratio", () => {
      expect(paletteAvailableHeight(AREA, undefined)).toBe(981);
      expect(paletteAvailableHeight(AREA, 1.5)).toBe(654);
      expect(paletteAvailableHeight(AREA, 2)).toBe(490);
      expect(paletteAvailableHeight({ top: 24, bottom: 1000 }, 1.5)).toBe(976);
    });

    it("is unchanged for macOS and Windows inputs", () => {
      // macOS: CSS only, whatever ratio a Linux measurement would give.
      expect(paletteFitPayload(MAIN, AREA, undefined, linuxPalettePixelRatio("macos", 1.5, 1))).toEqual(MAIN);
      // Windows: device pixels at the page ratio, exactly the request it sent before.
      expect(paletteFitPayload(MAIN, AREA, { pixelRatio: 1.5 })).toEqual({ ...MAIN, physicalSize: contentPhysicalSize(MAIN, 1.5) });
      expect(paletteFitPayload(MAIN, AREA, { pixelRatio: 1.25, rescaled: true }))
        .toEqual({ ...MAIN, physicalSize: { width: 1633, height: 75 }, rescaled: true });
      expect(paletteFitPayload(MAIN, AREA, { pixelRatio: 1.25, rescaled: false })).not.toHaveProperty("rescaled");
    });
  });

  it("places popovers and tooltips from a Linux palette's coordinates at the measured ratio", () => {
    // GTK scale 1, drawn at 1.5: a button 900 CSS px from the window's left edge is 1350 px away.
    expect(paletteCssToNativeFactor("linux", 1, 1, 1.5)).toBe(1.5);
    expect(paletteCssToNativeFactor("linux", 1, 1, undefined)).toBe(1);
    // 200% with GTK scale 2 never measures a ratio other than GTK's: unchanged.
    expect(paletteCssToNativeFactor("linux", 2, 2, undefined)).toBe(1);
    for (const [pageRatio, scale] of [[1, 1], [1.5, 1.25], [2.5, 2]] as const) {
      expect(paletteCssToNativeFactor("windows", pageRatio, scale, 1.5)).toBe(cssToNativeLogicalFactor("windows", pageRatio, scale));
      expect(paletteCssToNativeFactor("macos", pageRatio, scale, 1.5)).toBe(1);
    }
  });
});

describe("Linux drawn content scale for popovers and tooltips (linux-hidpi-scale)", () => {
  it.each([
    // [page ratio measured, GTK scale, native logical px per CSS px]
    [1, 1, undefined],
    [1.25, 1, 1.25],
    [1.5, 1, 1.5],
    [1.75, 1, 1.75],
    [2, 1, 2],
    [2, 2, undefined],
    [2.5, 2, 1.25]
  ] as const)("gives page ratio %s at GTK scale %s a content scale of %s", (ratio, gtkScale, expected) => {
    const linuxPixelRatio = linuxPalettePixelRatio("linux", ratio, gtkScale);
    expect(linuxDrawnContentScale("linux", linuxPixelRatio, gtkScale)).toBe(expected);
    // The same number the palette places its popover anchors with.
    expect(paletteCssToNativeFactor("linux", 1, gtkScale, linuxPixelRatio)).toBe(expected ?? 1);
  });

  it("is absent on macOS and Windows, and without a ratio or a scale", () => {
    for (const platform of ["macos", "windows"] as const) {
      expect(linuxDrawnContentScale(platform, 1.5, 1)).toBeUndefined();
    }
    expect(linuxDrawnContentScale("linux", undefined, 1)).toBeUndefined();
    expect(linuxDrawnContentScale("linux", 1.5, undefined)).toBeUndefined();
    expect(linuxDrawnContentScale("linux", 1.5, 0)).toBeUndefined();
    expect(linuxDrawnContentScale("linux", Number.NaN, 1)).toBeUndefined();
  });
});

describe("no confirmation wait at 100% (linux-hidpi-scale)", () => {
  const reading = (physical: { width: number; height: number }, viewport: { width: number; height: number }, nativeScale = 1) =>
    ({ physical, viewport, nativeScale, ratio: measurePaletteDrawRatio(physical, viewport) });

  // A fit changed Main's width and WebKit's viewport has not followed yet. At 60 CSS px tall the
  // height allows ~1.9% of rounding, so 7 to 25 px of width change measured as a ratio on both axes.
  it.each([[1313, 60], [1320, 60], [1329, 60], [1306, 61]])(
    "treats a %s x %s frame over Main's lagging 1306 x 60 viewport as 100%%", (width, height) => {
      const lagging = reading({ width, height }, MAIN);
      expect(linuxReadingPixelRatio("linux", lagging)).toBeUndefined();
      expect(drawRatioNeedsConfirmation("linux", undefined, lagging)).toBe(false);
    }
  );

  it("measured the 1320 x 60 transient as a ratio before, which asked for a confirmation", () => {
    // Without the viewport, as the fit's reading was before: a ratio of 97/96 and a 50 ms wait.
    const { viewport: _, ...withoutViewport } = reading({ width: 1320, height: 60 }, MAIN);
    expect(withoutViewport.ratio).toBeCloseTo(97 / 96, 6);
    expect(drawRatioNeedsConfirmation("linux", undefined, withoutViewport)).toBe(true);
  });

  it.each([
    [1, 1, false],
    [1.25, 1, true],
    [1.5, 1, true],
    [1.75, 1, true],
    [2, 2, false]
  ] as const)("still measures a real ratio %s at GTK scale %s on every axis", (ratio, gtkScale, isNew) => {
    for (const css of [MAIN, { width: 260, height: 24 }, { width: 24, height: 400 }]) {
      const physical = { width: Math.round(css.width * ratio), height: Math.round(css.height * ratio) };
      const measured = reading(physical, viewportOf(physical, ratio), gtkScale);
      expect(linuxReadingPixelRatio("linux", measured)).toBe(isNew ? ratio : undefined);
      expect(drawRatioNeedsConfirmation("linux", undefined, measured)).toBe(isNew);
    }
  });

  it("confirms a real ratio exactly as before and never wins on macOS or Windows", () => {
    const physical = { width: 1959, height: 90 };
    const first = reading(physical, viewportOf(physical, 1.5));
    expect(confirmedDrawRatio("linux", undefined, first, first)).toBe(1.5);
    expect(confirmedDrawRatio("macos", undefined, first, first)).toBeUndefined();
    expect(confirmedDrawRatio("windows", undefined, first, first)).toBeUndefined();
  });
});

// linux-hidpi-scale resize loop (review of 393957a7): at 125% Arrows, created 60 x 60 physical with
// 74 x 60 CSS px of content, was fitted to 93 x 75, whose 74 x 60 viewport measured 121/96; that fit
// 94 x 76, whose 75 x 60 viewport measured 120/96 again: nine alternating resizes in 900 ms. The
// model below is the content fit (PaletteWindow's settle step: one reading, a second of the same
// frame to confirm a change) and Rust's content_fit_physical_size at GTK scale 1, with WebKit's
// viewport the frame over the real ratio in whole CSS px, rounded down or to the nearest.
describe("no resize loop at a fractional scale (linux-hidpi-scale)", () => {
  type Rounding = (value: number) => number;
  const settleFit = (realRatio: number, css: PixelExtent, initial: PixelExtent, rounding: Rounding, gtkScale = 1) => {
    let frame = initial;
    let accepted: number | undefined;
    let resizes = 0;
    let firstAccepted: number | undefined;
    const read = (): DrawRatioReading => {
      const viewport = { width: rounding(frame.width / realRatio), height: rounding(frame.height / realRatio) };
      return { physical: frame, viewport, nativeScale: gtkScale, ratio: measurePaletteDrawRatio(frame, viewport) };
    };
    for (let step = 0; step < 20; step += 1) {
      const first = read();
      if (drawRatioNeedsConfirmation("linux", accepted, first)) accepted = confirmedDrawRatio("linux", accepted, first, read());
      firstAccepted ??= accepted;
      const payload = paletteFitPayload(css, { top: 0, bottom: 100_000 }, undefined, accepted);
      const cssFrame = { width: Math.ceil(payload.width * gtkScale), height: Math.ceil(payload.height * gtkScale) };
      const page = payload.physicalSize;
      const target = page && (Math.abs(page.width - cssFrame.width) > 1 || Math.abs(page.height - cssFrame.height) > 1)
        ? page : cssFrame;
      if (target.width === frame.width && target.height === frame.height) return { resizes, frame, accepted, firstAccepted };
      frame = target;
      resizes += 1;
    }
    return { resizes: Infinity, frame, accepted, firstAccepted };
  };

  it("fits Arrows at 125% once, from its 60 x 60 first frame", () => {
    for (const rounding of [Math.floor, Math.round]) {
      const fit = settleFit(1.25, { width: 74, height: 60 }, { width: 60, height: 60 }, rounding);
      expect(fit).toEqual({ resizes: 1, frame: { width: 93, height: 75 }, accepted: 1.25, firstAccepted: 1.25 });
    }
  });

  it("keeps the accepted ratio for a reading that fits it on both axes, and measured the other ratio before", () => {
    // The 93 x 75 frame of Arrows' fit, over its 74 x 60 viewport.
    const fitted: DrawRatioReading = {
      physical: { width: 93, height: 75 }, viewport: { width: 74, height: 60 }, nativeScale: 1,
      ratio: measurePaletteDrawRatio({ width: 93, height: 75 }, { width: 74, height: 60 })
    };
    expect(readingFitsDrawRatio(fitted, 1.25)).toBe(true);
    expect(readingFitsDrawRatio(fitted, 1.5)).toBe(false);
    expect(drawRatioNeedsConfirmation("linux", 1.25, fitted)).toBe(false);
    expect(confirmedDrawRatio("linux", 1.25, fitted, fitted)).toBe(1.25);
    // A real change on the same frame still asks: KDE 125% -> 150%, the viewport shrinks.
    const changed = { ...fitted, viewport: { width: 62, height: 50 }, ratio: measurePaletteDrawRatio(fitted.physical!, { width: 62, height: 50 }) };
    expect(readingFitsDrawRatio(changed, 1.25)).toBe(false);
    expect(confirmedDrawRatio("linux", 1.25, changed, changed)).toBe(1.5);
  });

  it.each([1.25, 1.5, 1.75, 2])("settles every content size from 40 x 30 to 2000 x 600 at %s", ratio => {
    const sizes: PixelExtent[] = [];
    for (let width = 40; width <= 2000; width += 1) for (let height = 30; height <= 600; height += 19) sizes.push({ width, height });
    for (let height = 30; height <= 600; height += 1) for (let width = 40; width <= 2000; width += 23) sizes.push({ width, height });
    let refined = 0;
    let fits = 0;
    const failures: string[] = [];
    for (const rounding of [Math.floor, Math.round]) {
      for (const css of sizes) {
        // Created at a 60 x 60 frame (Arrows), or at the CSS size, as the CSS path at GTK scale 1 sized it.
        for (const initial of [{ width: 60, height: 60 }, css]) {
          const fit = settleFit(ratio, css, initial, rounding);
          fits += 1;
          if (fit.resizes > 1) refined += 1;
          // After the first accepted ratio the fit settles: one resize, or one more where the first
          // frame was too small to tell neighbouring 96ths apart. Never a loop. The settled frame
          // covers the content as drawn.
          if (fit.resizes > 2 || fit.accepted === undefined
            || fit.frame.width / ratio <= css.width - 1 || fit.frame.height / ratio <= css.height - 1) {
            failures.push(`${css.width} x ${css.height} from ${initial.width} x ${initial.height}: ${JSON.stringify(fit)}`);
          }
        }
      }
    }
    expect(failures.slice(0, 5)).toEqual([]);
    expect(refined / fits).toBeLessThan(0.001);
  });

  it("changes nothing at 100% and at GTK scale 2 with page ratio 2: the CSS path, one fit", () => {
    for (const [ratio, gtkScale] of [[1, 1], [2, 2]] as const) {
      for (const css of [{ width: 74, height: 60 }, MAIN, { width: 40, height: 600 }]) {
        const fit = settleFit(ratio, css, { width: 60 * gtkScale, height: 60 * gtkScale }, Math.floor, gtkScale);
        expect(fit).toEqual({ resizes: 1, accepted: undefined, firstAccepted: undefined,
          frame: { width: css.width * gtkScale, height: css.height * gtkScale } });
      }
    }
  });

  it("prefers a KDE scale step among the ratios a small frame allows", () => {
    // 60 x 60 physical over 34 x 34 CSS px fits 165/96 to 174/96; 175% is 168/96. Before, 169/96.
    expect(measurePaletteDrawRatio({ width: 60, height: 60 }, { width: 34, height: 34 })).toBe(1.75);
    // The 96 x 30 CSS palette's frames at 175% that measured 169/96 and 167/96 by turns.
    expect(measurePaletteDrawRatio({ width: 169, height: 53 }, { width: 97, height: 30 })).toBe(1.75);
    expect(measurePaletteDrawRatio({ width: 167, height: 53 }, { width: 95, height: 30 })).toBe(1.75);
    // A DPI that is no KDE step is still measured where the frame pins it down.
    expect(measurePaletteDrawRatio({ width: 1320, height: 60 }, MAIN)).toBeCloseTo(97 / 96, 9);
  });
});

// The E/Z menu opens from the document window, whose GTK menu bar is inside its native client area.
describe("Linux document window drawn scale (linux-hidpi-scale)", () => {
  const VIEWPORT = { width: 1200, height: 800 };
  const withMenuBar = (ratio: number, gtkScale = 1) =>
    ({ width: Math.round(VIEWPORT.width * ratio), height: Math.round(VIEWPORT.height * ratio) + 30 * gtkScale });

  it.each([1.25, 1.5, 1.75, 2])("measures %s from the width, which the menu bar spans", ratio => {
    expect(linuxDocumentContentScale("linux", withMenuBar(ratio).width, VIEWPORT.width, 1)).toBe(ratio);
    // Both axes, as a palette measures, give nothing: the menu bar's height is no part of the page.
    expect(measurePaletteDrawRatio(withMenuBar(ratio), VIEWPORT)).toBeUndefined();
  });

  it("is the CSS path at 100%, at GTK scale 2 with page ratio 2, off Linux and without a reading", () => {
    expect(linuxDocumentContentScale("linux", 1200, 1200, 1)).toBeUndefined();
    expect(linuxDocumentContentScale("linux", 2400, 1200, 2)).toBeUndefined();
    expect(linuxDocumentContentScale("macos", 1800, 1200, 1)).toBeUndefined();
    expect(linuxDocumentContentScale("windows", 1800, 1200, 1)).toBeUndefined();
    expect(linuxDocumentContentScale("linux", undefined, 1200, 1)).toBeUndefined();
    expect(linuxDocumentContentScale("linux", 1800, 0, 1)).toBeUndefined();
    expect(linuxDocumentContentScale("linux", 1800, 1200, undefined)).toBeUndefined();
    // GTK scale 2 with the page drawn at 3 (out of scope, but consistent): 1.5 logical px per CSS px.
    expect(linuxDocumentContentScale("linux", 3600, 1200, 2)).toBe(1.5);
  });
});
