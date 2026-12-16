import type { ShortcutPlatform } from "@chemdraft/shortcut-engine";
import { contentPhysicalSize } from "./popoverPlacement";

/**
 * How many physical pixels a fixed palette's CSS pixel really takes on Linux, and the content-fit
 * request that follows from it. Pure, with the platform and ratio passed in, so every host tests it.
 *
 * linux-hidpi-scale (1.2.5, KDE on XWayland at 150%, 1680 x 1050 physical): GTK's window scale is
 * the whole number 1 there and the font DPI is 144, and WebKitGTK draws each CSS pixel 1.5 X pixels
 * wide. Rust turned the page's CSS size into a window size with GTK's scale only, so Main got a
 * 1306 x 60 physical window for 1959 x 90 physical pixels of content: the right-hand third and the
 * lower part of the second row were cut off. Every fixed palette had the same frame, one third too
 * small; Main is the one whose loss is plain to see.
 *
 * Whether `window.devicePixelRatio` reports that 1.5 is not known (WebKit may apply the font DPI as
 * a page zoom, which does not change it), so the ratio is measured instead: the native client size
 * in physical pixels over the page's viewport in CSS pixels. That holds whatever the source of the
 * scale, and is the identity wherever CSS and GTK pixels agree (100%, and GTK scale 2 at 200%).
 */

export interface PixelExtent {
  width: number;
  height: number;
}

/** Font DPI comes in whole dots per inch, so a real ratio is a whole number of 96ths. */
const RATIO_STEP = 96;
const MIN_RATIO = 0.5;
const MAX_RATIO = 8;
/** Below this the page is not laid out yet (or is a sliver), and one CSS pixel of rounding is too much. */
const MIN_VIEWPORT_EXTENT = 8;
/** Two ratios closer than half a DPI step are the same ratio. */
const SAME_RATIO_TOLERANCE = 0.5 / RATIO_STEP;

const finitePositive = (value: number) => Number.isFinite(value) && value > 0;

/**
 * Physical pixels per CSS pixel of a palette page, from its native client size (`physical`, as
 * `currentPaletteWindowSize` reads it) and its viewport (`innerWidth` x `innerHeight`). Undefined
 * when either is missing or not laid out, or when the two axes disagree: the native frame and the
 * viewport are read at different moments, and a frame that has just changed while the viewport has
 * not yet followed gives two different ratios (unless it changed in proportion, which a second
 * reading catches: see `confirmedDrawRatio`). Snapped to a whole number of 96ths when the
 * measurement allows it, since the viewport is reported in whole CSS pixels.
 */
export function measurePaletteDrawRatio(physical: PixelExtent | undefined, viewport: PixelExtent): number | undefined {
  if (!physical || !finitePositive(physical.width) || !finitePositive(physical.height)) return undefined;
  if (!(viewport.width >= MIN_VIEWPORT_EXTENT) || !(viewport.height >= MIN_VIEWPORT_EXTENT)
    || !Number.isFinite(viewport.width) || !Number.isFinite(viewport.height)) return undefined;
  const byWidth = physical.width / viewport.width;
  const byHeight = physical.height / viewport.height;
  // A whole-pixel viewport is up to one CSS pixel off its real extent on each axis.
  const widthSlack = byWidth / viewport.width;
  const heightSlack = byHeight / viewport.height;
  if (Math.abs(byWidth - byHeight) > widthSlack + heightSlack + 0.002) return undefined;
  // The longer axis carries the least rounding.
  const raw = viewport.width >= viewport.height ? byWidth : byHeight;
  if (raw < MIN_RATIO || raw > MAX_RATIO) return undefined;
  const step = consistentRatioStep([[physical.width, viewport.width], [physical.height, viewport.height]], raw);
  return step === undefined ? raw : step / RATIO_STEP;
}

/** KDE's global scale comes in steps of 5%, and its font DPI is 96 times that scale, rounded. */
const isScaleStep = (step: number) => Math.round(RATIO_STEP * Math.round(step / RATIO_STEP * 20) / 20) === step;

/**
 * The whole number of 96ths that fits a reading on both axes (each physical extent over the ratio
 * within one CSS pixel of its whole-pixel viewport), or undefined when none does. Where several fit
 * (a small frame: 60 x 60 physical over a 34 x 34 viewport fits 165/96 to 174/96), a KDE scale step
 * is taken over another DPI, then the one nearest the longer axis's measurement.
 *
 * linux-hidpi-scale resize loop (175%): the nearest step to the longer axis alone could sit on the
 * other side of the real ratio from the ratio the frame was fitted with. A 96 x 30 CSS palette fitted
 * at 169/96 (169 x 53) measured 167/96 (169 / 97 wide), whose fit (167 x 53) measured 169/96 again,
 * without end. Both readings fit 168/96, which is 175%.
 */
function consistentRatioStep(axes: readonly (readonly [number, number])[], raw: number): number | undefined {
  const low = Math.max(...axes.map(([extent, css]) => extent / (css + 1)));
  const high = Math.min(...axes.map(([extent, css]) => extent / (css - 1)));
  let best: number | undefined;
  const better = (step: number, than: number) => isScaleStep(step) !== isScaleStep(than)
    ? isScaleStep(step) : Math.abs(step - raw * RATIO_STEP) < Math.abs(than - raw * RATIO_STEP);
  for (let step = Math.floor(low * RATIO_STEP); step <= Math.ceil(high * RATIO_STEP); step += 1) {
    const ratio = step / RATIO_STEP;
    if (ratio <= low || ratio >= high) continue;
    if (best === undefined || better(step, best)) best = step;
  }
  return best;
}

export function sameDrawRatio(a: number, b: number): boolean {
  return Math.abs(a - b) < SAME_RATIO_TOLERANCE;
}

/**
 * The ratio a Linux palette's content fit uses, from the `measured` ratio and GTK's window scale
 * (`nativeScale`, tao's `scale_factor`): the measured ratio where the two disagree (a fractional KDE
 * scale), else undefined, the CSS path exactly as before: off Linux, when nothing could be measured
 * or the window's scale is unknown, at 100%, and at 200% where GTK's scale is 2 and so is the page's.
 */
export function linuxPalettePixelRatio(
  platform: ShortcutPlatform, measured: number | undefined, nativeScale: number | undefined
): number | undefined {
  if (platform !== "linux" || measured === undefined || nativeScale === undefined || !finitePositive(nativeScale)) return undefined;
  return sameDrawRatio(measured, nativeScale) ? undefined : measured;
}

/**
 * Linux: native logical px per CSS px the DOCUMENT window's page is drawn at (`linuxDrawnContentScale`),
 * for a popover it opens (the E/Z menu). Undefined, the CSS path as before, off Linux, at 100% and
 * wherever GTK's scale already matches the page.
 *
 * Measured on the width alone: `physicalWidth` is the native inner width (`currentPaletteWindowSize`),
 * `viewportWidth` the page's `innerWidth`. The document window carries GTK's menu bar above the webview
 * inside its client area, so its native inner height is the viewport's plus the menu bar's and gives
 * no ratio (a palette's two axes must agree: `measurePaletteDrawRatio`); the menu bar spans the full
 * width, so the width is the webview's. A document window is hundreds of CSS px wide, so one axis
 * pins the ratio down to a whole number of 96ths. It is read once per opening: the menu closes on
 * any resize of the document window, so no frame can move under it.
 */
export function linuxDocumentContentScale(
  platform: ShortcutPlatform, physicalWidth: number | undefined, viewportWidth: number, nativeScale: number | undefined
): number | undefined {
  if (platform !== "linux" || physicalWidth === undefined || !finitePositive(physicalWidth)
    || !(viewportWidth >= MIN_VIEWPORT_EXTENT) || !Number.isFinite(viewportWidth)
    || nativeScale === undefined || !finitePositive(nativeScale)) return undefined;
  // Exactly at GTK's scale: the CSS path (see anAxisAtNativeScale).
  if (Math.abs(physicalWidth - viewportWidth * nativeScale) < 0.5) return undefined;
  const raw = physicalWidth / viewportWidth;
  if (raw < MIN_RATIO || raw > MAX_RATIO) return undefined;
  const step = consistentRatioStep([[physicalWidth, viewportWidth]], raw);
  const ratio = step === undefined ? raw : step / RATIO_STEP;
  return linuxDrawnContentScale(platform, linuxPalettePixelRatio(platform, ratio, nativeScale), nativeScale);
}

/** Two Linux pixel ratios are the same: both the CSS path (undefined), or the same ratio. */
export const sameLinuxPixelRatio = (a: number | undefined, b: number | undefined) =>
  a === undefined || b === undefined ? a === b : sameDrawRatio(a, b);

/** One reading: the native client size and window scale it was taken with, the ratio measured,
 *  and the viewport it was measured against (when the reader kept it). */
export interface DrawRatioReading {
  physical: PixelExtent | undefined;
  ratio: number | undefined;
  nativeScale: number | undefined;
  viewport?: PixelExtent;
}

/**
 * Whether one axis of a reading, by itself, is drawn at GTK's scale: its physical extent is its
 * viewport times `nativeScale` to within half a physical pixel. Where the page really is drawn at
 * GTK's scale that axis is exact. A real fractional ratio (KDE's scales are 5% apart) misses it on
 * every axis a palette has (24 CSS px and more) by over a pixel.
 *
 * This catches the reading taken just after a content fit changed one side of the frame and before
 * WebKit's viewport followed: at 100% Main's height (60 CSS px) allows nearly two percent of
 * rounding, so a width change of 7 to 25 px with the height unchanged measured as a ratio of up to
 * 1.019 on both axes, which asked for a confirmation (and its wait) at 100%. The unchanged axis is
 * still exactly at GTK's scale, so such a reading is the identity. Only a frame whose two sides both
 * changed, in proportion to within a CSS pixel, can still ask for a confirmation at 100%.
 */
function anAxisAtNativeScale(reading: DrawRatioReading): boolean {
  const { physical, viewport, nativeScale } = reading;
  if (!physical || !viewport || nativeScale === undefined || !finitePositive(nativeScale)) return false;
  const exact = (extent: number, css: number) => Number.isFinite(css) && Math.abs(extent - css * nativeScale) < 0.5;
  return exact(physical.width, viewport.width) || exact(physical.height, viewport.height);
}

/** The Linux pixel ratio one reading gives (`linuxPalettePixelRatio`): undefined, the CSS path, also
 *  when either axis is exactly at GTK's scale (`anAxisAtNativeScale`). */
export function linuxReadingPixelRatio(platform: ShortcutPlatform, reading: DrawRatioReading): number | undefined {
  return anAxisAtNativeScale(reading) ? undefined : linuxPalettePixelRatio(platform, reading.ratio, reading.nativeScale);
}

/**
 * Native logical pixels per CSS pixel a Linux page is really drawn at: the measured Linux pixel
 * ratio (`linuxPalettePixelRatio`, physical px per CSS px) over GTK's window scale. Undefined, CSS
 * px = logical px as before, off Linux and wherever no ratio applies (100%, GTK scale 2 at 200%).
 *
 * A palette's popover and tooltip windows are WebKitGTK pages on the same X screen, drawn at the
 * same ratio, so a window sized to their CSS measurement in logical pixels was a third too small at
 * 150%. They size themselves with this scale, which the palette sends along (they are built hidden,
 * where they cannot measure their own frame reliably).
 */
export function linuxDrawnContentScale(
  platform: ShortcutPlatform, linuxPixelRatio: number | undefined, nativeScale: number | undefined
): number | undefined {
  if (platform !== "linux" || linuxPixelRatio === undefined || !finitePositive(linuxPixelRatio)
    || nativeScale === undefined || !finitePositive(nativeScale)) return undefined;
  const scale = linuxPixelRatio / nativeScale;
  return sameDrawRatio(scale, 1) ? undefined : scale;
}

/**
 * Whether a reading fits `ratio` on both axes: each physical extent, over the ratio, is within one
 * CSS pixel of the whole-pixel viewport WebKit reports for it (the viewport is that extent rounded,
 * down or to the nearest, so it is never a whole pixel off).
 *
 * linux-hidpi-scale resize loop (125%, Arrows): a 60 x 60 first frame gave 120/96, the 74 x 60 CSS
 * content was fitted to 93 x 75, whose 74 x 60 viewport measured 121/96 (93 / 74); that ratio fitted
 * 94 x 76, whose 75 x 60 viewport measured 120/96 again, and the palette resized back and forth nine
 * times in 900 ms. Each reading was only the other ratio within a CSS pixel of rounding. A reading
 * that fits the ratio already accepted is no evidence of a change, so it keeps that ratio.
 */
export function readingFitsDrawRatio(reading: DrawRatioReading, ratio: number | undefined): boolean {
  const { physical, viewport } = reading;
  if (!physical || !viewport || ratio === undefined || !finitePositive(ratio)) return false;
  const fits = (extent: number, css: number) =>
    Number.isFinite(extent) && finitePositive(css) && Math.abs(extent / ratio - css) < 1;
  return fits(physical.width, viewport.width) && fits(physical.height, viewport.height);
}

/** Whether `first` asks to replace the `accepted` ratio, so a second reading must confirm it. A
 *  reading that measured nothing never does, nor one that still fits the accepted (non-CSS) ratio
 *  on both axes within the viewport's rounding (`readingFitsDrawRatio`). */
export function drawRatioNeedsConfirmation(
  platform: ShortcutPlatform, accepted: number | undefined, first: DrawRatioReading
): boolean {
  if (first.ratio === undefined || sameLinuxPixelRatio(linuxReadingPixelRatio(platform, first), accepted)) return false;
  return !(platform === "linux" && readingFitsDrawRatio(first, accepted));
}

/**
 * The ratio after a second reading taken a moment after `first`. A new ratio is accepted only when
 * both readings give it from the same native frame; otherwise the frame or the viewport was still
 * moving (the native frame changes first and WebKit's viewport follows), and the `accepted` ratio
 * stays. Whatever was still moving sends its own resize event, which measures again, so a refused
 * change is never lost, and a resize this fit makes cannot by itself change the ratio (frame and
 * viewport scale together): no resize loop.
 */
export function confirmedDrawRatio(
  platform: ShortcutPlatform, accepted: number | undefined, first: DrawRatioReading, second: DrawRatioReading
): number | undefined {
  if (!drawRatioNeedsConfirmation(platform, accepted, first) || second.ratio === undefined) return accepted;
  if (!first.physical || !second.physical
    || first.physical.width !== second.physical.width || first.physical.height !== second.physical.height) return accepted;
  const candidate = linuxReadingPixelRatio(platform, first);
  const confirmed = linuxReadingPixelRatio(platform, second);
  return sameLinuxPixelRatio(candidate, confirmed) ? confirmed : accepted;
}

/** The CSS height a fixed palette may use on its work area: physical height over the page's ratio
 *  where a ratio applies (Windows' page ratio, a Linux measured ratio), else the logical height. */
export function paletteAvailableHeight(
  area: { top: number; bottom: number; physicalHeight?: number }, ratio: number | undefined
): number {
  return Math.floor(ratio !== undefined && area.physicalHeight !== undefined
    ? area.physicalHeight / ratio : area.bottom - area.top);
}

export type PaletteFitPayload = {
  width: number;
  height: number;
  physicalSize?: PixelExtent;
  rescaled?: true;
};

/**
 * The `resize_toolset_window` arguments for a fixed palette whose content measures `size` CSS px.
 * Windows (`windowsSizing`): device pixels at the page ratio, as before. Linux with a measured ratio
 * other than 1 (`linuxPixelRatio`): the CSS size with its height capped at the work area, as before,
 * plus the physical size it is really drawn at, which Rust takes where GTK's scale disagrees
 * (content_fit_physical_size). Everything else: the CSS size alone, as before.
 */
export function paletteFitPayload(
  size: PixelExtent,
  area: { top: number; bottom: number },
  windowsSizing?: { pixelRatio: number; rescaled?: boolean },
  linuxPixelRatio?: number
): PaletteFitPayload {
  if (windowsSizing) {
    return {
      width: size.width, height: size.height, physicalSize: contentPhysicalSize(size, windowsSizing.pixelRatio),
      ...(windowsSizing.rescaled ? { rescaled: true as const } : {})
    };
  }
  const height = Math.min(size.height, area.bottom - area.top);
  return linuxPixelRatio === undefined
    ? { width: size.width, height }
    : { width: size.width, height, physicalSize: contentPhysicalSize({ width: size.width, height }, linuxPixelRatio) };
}
