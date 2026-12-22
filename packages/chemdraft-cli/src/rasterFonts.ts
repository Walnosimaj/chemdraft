import { createHash } from "node:crypto";
import { Resvg, type ResvgRenderOptions } from "@resvg/resvg-js";

/**
 * Fonts for the PNGs the command line draws with @resvg/resvg-js 2.6.
 *
 * Drawings name `Arial, Helvetica, sans-serif`. resvg-js 2.6 points every generic family at its
 * `defaultFontFamily` (empty by default), and when that is not installed, at the first font face it
 * loaded, so on a computer without Arial (most Linux systems) labels are drawn in whatever font happens
 * to load first: an icon font draws symbols in place of N. With no fonts at all they are not drawn.
 * resvg-js cannot list fonts, so a probe draws a few letters in named families and compares the
 * pictures: a family that is not installed draws exactly like the fallback.
 *
 * When Arial is installed the options stay exactly as before, so nothing changes on macOS and Windows.
 */

/** Installed stand-ins for Arial, tried in order when Arial is not installed (as `fonts.rs` in the app). */
export const SANS_SERIF_STAND_INS = [
  "Liberation Sans", "Arimo", "Nimbus Sans", "DejaVu Sans", "Noto Sans", "Adwaita Sans", "Cantarell", "Open Sans"
] as const;

export const NO_TEXT_FONT_MESSAGE = "Could not export PNG: no font for text is installed. Install a font such as Liberation Sans and try again.";

/** A family name no computer has: it always draws in the fallback. */
const MISSING_FAMILY = "ChemDraft Probe Missing Family";

/**
 * Draws one row of letters per family and returns a signature per row, "" for a row with no ink.
 * `fallbackFamily` is what the generic and default families are set to; undefined keeps resvg-js's
 * defaults. Rows that draw the same signature were drawn in the same font.
 */
export type RasterFontProbe = (families: readonly string[], fallbackFamily: string | undefined) => string[];

export type RasterFontChoice =
  /** Arial is installed, or nothing better than today's fallback is: keep the options as they are. */
  | { kind: "unchanged" }
  /** Arial is missing: draw with this installed family instead. */
  | { kind: "stand-in"; family: string }
  /** No font draws text at all. */
  | { kind: "none" };

export type ResvgFontOptions = NonNullable<ResvgRenderOptions["font"]>;

/** Decide which font stands in for Arial, from at most two probes. */
export function chooseRasterFont(probe: RasterFontProbe): RasterFontChoice {
  const candidates = SANS_SERIF_STAND_INS;
  const [fallback = "", arial = "", ...candidateRows] = probe([MISSING_FAMILY, "Arial", ...candidates], undefined);
  if (fallback === "") {
    // Nothing drew in the fallback; take any candidate that draws on its own.
    const drawn = candidates.find((_, index) => (candidateRows[index] ?? "") !== "");
    return drawn ? { kind: "stand-in", family: drawn } : { kind: "none" };
  }
  // Arial draws differently from the fallback, so it is installed.
  if (arial !== fallback) return { kind: "unchanged" };
  // Arial is missing, or is itself the fallback (the first font loaded). A candidate that draws
  // differently from the fallback is installed; with it as the fallback, Arial and the earlier
  // candidates show whether they are installed.
  const found = candidates.findIndex((_, index) => (candidateRows[index] ?? "") !== "" && candidateRows[index] !== fallback);
  if (found < 0) return { kind: "unchanged" };
  const reference = candidates[found]!;
  const earlier = candidates.slice(0, found);
  const [referenceRow = "", arialRow = "", ...earlierRows] = probe([MISSING_FAMILY, "Arial", ...earlier], reference);
  if (arialRow !== referenceRow) return { kind: "unchanged" };
  // An earlier candidate drawing like the first fallback, not like the reference, is installed: prefer it.
  const preferred = earlier.find((_, index) => earlierRows[index] !== referenceRow);
  return { kind: "stand-in", family: preferred ?? reference };
}

const PROBE_TEXT = "NRGag1";
const PROBE_ROW_HEIGHT = 40;
const PROBE_WIDTH = 160;

const xmlAttribute = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/'/g, "&apos;");

/** The real probe: one resvg render with a row per family. `baseFont` is for tests (`loadSystemFonts: false`). */
export function createResvgFontProbe(baseFont: ResvgFontOptions = {}): RasterFontProbe {
  return (families, fallbackFamily) => {
    const rows = families.map((family, index) =>
      `<text x="4" y="${index * PROBE_ROW_HEIGHT + 28}" font-size="24" font-family="'${xmlAttribute(family)}'">${PROBE_TEXT}</text>`).join("");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${PROBE_WIDTH}" height="${families.length * PROBE_ROW_HEIGHT}">${rows}</svg>`;
    const font: ResvgFontOptions = fallbackFamily === undefined ? baseFont
      : { ...baseFont, ...standInFontOptions(fallbackFamily), monospaceFamily: fallbackFamily, cursiveFamily: fallbackFamily, fantasyFamily: fallbackFamily };
    const pixels = new Resvg(svg, Object.keys(font).length > 0 ? { font, logLevel: "off" } : { logLevel: "off" }).render().pixels;
    const rowBytes = PROBE_WIDTH * PROBE_ROW_HEIGHT * 4;
    return families.map((_, index) => {
      const row = pixels.subarray(index * rowBytes, (index + 1) * rowBytes);
      let ink = false;
      for (let alpha = 3; alpha < row.length && !ink; alpha += 4) ink = row[alpha] !== 0;
      return ink ? createHash("sha256").update(row).digest("hex") : "";
    });
  };
}

function standInFontOptions(family: string): ResvgFontOptions {
  return { sansSerifFamily: family, serifFamily: family, defaultFontFamily: family };
}

/** Whether the SVG has a `<text>` element with non-blank text. */
export function svgHasText(svg: string): boolean {
  for (const match of svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text\s*>/g)) {
    if (/\S/.test(match[1]!.replace(/<[^>]*>/g, ""))) return true;
  }
  return false;
}

export interface RasterFontOptionsRequest {
  /** Throw when the SVG has text and no font draws it (the default). Pictures inside a drawing pass false. */
  refuseWithoutFont?: boolean;
}

/** `chooseRasterFont`, except that a probe that throws counts as Arial installed, so an export that would work is never broken. */
function safeChooseRasterFont(probe: RasterFontProbe): RasterFontChoice {
  try {
    return chooseRasterFont(probe);
  } catch {
    return { kind: "unchanged" };
  }
}

/**
 * Font options for drawing `svg` with resvg-js, or undefined to keep resvg-js's defaults. The probe runs
 * the first time an SVG with text is drawn and its answer is kept, except "no font", which is probed again
 * next time so that a long-running process finds a font installed later.
 */
export function createRasterFontOptions(probe: RasterFontProbe = createResvgFontProbe()) {
  let choice: RasterFontChoice | undefined;
  return (svg: string, { refuseWithoutFont = true }: RasterFontOptionsRequest = {}): ResvgFontOptions | undefined => {
    if (!svgHasText(svg)) return undefined;
    if (choice === undefined || choice.kind === "none") choice = safeChooseRasterFont(probe);
    if (choice.kind === "stand-in") return standInFontOptions(choice.family);
    if (choice.kind === "none" && refuseWithoutFont) throw new Error(NO_TEXT_FONT_MESSAGE);
    return undefined;
  };
}

/** The process-wide font options for resvg-js renders. */
export const rasterFontOptions = createRasterFontOptions();
