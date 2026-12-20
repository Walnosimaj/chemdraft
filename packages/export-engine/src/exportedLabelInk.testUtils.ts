// Test-only reading of atom labels and bond lines from an exported SVG (#655 b r14): every number comes from the
// SVG text that `exportDocumentToSvg` writes (each label group's translation and font size, each run's x, y, dy,
// font-size and text-anchor, each bond line's ends and stroke width), with glyph ink from layout-engine's generated
// table. Nothing is read from the planner, so a test of these numbers grades the export, not the model.

import { sansSerifAdvanceEm, sansSerifLabelFontInk, sansSerifLabelGlyphInk } from "@chemdraft/layout-engine";

/** 1 pt is 4/3 document units. */
export const pt = 4 / 3;

/** A glyph's ink on the page, y down: `left`, `top`, `right`, `bottom`, and from the glyph table its corner radii
 * (top-left, top-right, bottom-right, bottom-left). */
export interface PageGlyphInk {
  character: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
  radii: readonly [number, number, number, number];
}

export interface ExportedRun {
  text: string;
  /** Run origin on the page: the group's translation plus the run's x, y and dy. */
  x: number;
  baseline: number;
  fontSize: number;
  anchor: "start" | "middle" | "end";
  /** Each glyph's ink: `font` from the font's own outline extents (`sansSerifLabelFontInk`), `clip` the rounded
   * box bonds are clipped at (`sansSerifLabelGlyphInk`). */
  font: PageGlyphInk[];
  clip: PageGlyphInk[];
}

export interface ExportedLabel {
  label: string;
  x: number;
  y: number;
  runs: ExportedRun[];
}

export interface ExportedLine {
  bondId: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  width: number;
}

const attribute = (attributes: string, name: string): string | undefined =>
  attributes.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`))?.[1];

/** A length attribute in document units, an `em` value at `fontSize`. */
function length(value: string | undefined, fontSize: number): number {
  if (!value) return 0;
  return value.endsWith("em") ? Number(value.slice(0, -2)) * fontSize : Number(value);
}

/** Each atom label group of the exported SVG, with its runs' glyph ink on the page. */
export function exportedLabels(svg: string): ExportedLabel[] {
  return [...svg.matchAll(/<g\b([^>]*\bdata-atom-label="[^"]*"[^>]*)>([\s\S]*?)<\/g>/g)].map(([, groupAttributes, body]) => {
    const [, tx, ty] = attribute(groupAttributes!, "transform")!.match(/translate\(([-\d.e]+)[ ,]+([-\d.e]+)\)/)!;
    const groupSize = Number(attribute(groupAttributes!, "font-size"));
    const x = Number(tx);
    const y = Number(ty);
    const runs = [...body!.matchAll(/<text\b([^>]*\bdata-atom-label-run="[^"]*"[^>]*)>([^<]*)<\/text>/g)].map(([, attributes, text]) => {
      const fontSize = Number(attribute(attributes!, "font-size") ?? groupSize);
      const anchor = (attribute(attributes!, "text-anchor") ?? "start") as ExportedRun["anchor"];
      const runX = x + length(attribute(attributes!, "x"), fontSize) + length(attribute(attributes!, "dx"), fontSize);
      const baseline = y + length(attribute(attributes!, "y"), fontSize) + length(attribute(attributes!, "dy"), fontSize);
      const characters = [...text!];
      const advance = characters.reduce((sum, character) => sum + sansSerifAdvanceEm[character]!, 0) * fontSize;
      let pen = runX - (anchor === "middle" ? advance / 2 : anchor === "end" ? advance : 0);
      const font: PageGlyphInk[] = [];
      const clip: PageGlyphInk[] = [];
      for (const character of characters) {
        const [fl, fb, fr, ft] = sansSerifLabelFontInk[character]!;
        const [cl, cb, cr, ct, ...radii] = sansSerifLabelGlyphInk[character]!;
        font.push({ character, left: pen + fl * fontSize, top: baseline - ft * fontSize, right: pen + fr * fontSize,
          bottom: baseline - fb * fontSize, radii: [0, 0, 0, 0] });
        clip.push({ character, left: pen + cl * fontSize, top: baseline - ct * fontSize, right: pen + cr * fontSize,
          bottom: baseline - cb * fontSize, radii: radii.map((radius) => radius * fontSize) as unknown as PageGlyphInk["radii"] });
        pen += sansSerifAdvanceEm[character]! * fontSize;
      }
      return { text: text!, x: runX, baseline, fontSize, anchor, font, clip };
    });
    return { label: attribute(groupAttributes!, "data-atom-label")!, x, y, runs };
  });
}

/** Each bond line of the exported SVG. */
export function exportedLines(svg: string): ExportedLine[] {
  return [...svg.matchAll(/<line\b([^>]*\bdata-bond-id="[^"]*"[^>]*)\/?>/g)].map(([, attributes]) => ({
    bondId: attribute(attributes!, "data-bond-id")!,
    x1: Number(attribute(attributes!, "x1")), y1: Number(attribute(attributes!, "y1")),
    x2: Number(attribute(attributes!, "x2")), y2: Number(attribute(attributes!, "y2")),
    width: Number(attribute(attributes!, "stroke-width"))
  }));
}

/** How far a point lies outside a glyph's rounded ink box: positive outside, negative inside. */
function pointInkGap(x: number, y: number, ink: PageGlyphInk): number {
  const [topLeft, topRight, bottomRight, bottomLeft] = ink.radii;
  const corners = [
    { r: topLeft, cx: ink.left + topLeft, cy: ink.top + topLeft, sx: -1, sy: -1 },
    { r: topRight, cx: ink.right - topRight, cy: ink.top + topRight, sx: 1, sy: -1 },
    { r: bottomRight, cx: ink.right - bottomRight, cy: ink.bottom - bottomRight, sx: 1, sy: 1 },
    { r: bottomLeft, cx: ink.left + bottomLeft, cy: ink.bottom - bottomLeft, sx: -1, sy: 1 }
  ];
  for (const corner of corners) {
    if (corner.r > 0 && (x - corner.cx) * corner.sx > 0 && (y - corner.cy) * corner.sy > 0) {
      return Math.hypot(x - corner.cx, y - corner.cy) - corner.r;
    }
  }
  const outside = Math.hypot(Math.max(0, ink.left - x, x - ink.right), Math.max(0, ink.top - y, y - ink.bottom));
  return outside > 0 ? outside : -Math.min(x - ink.left, ink.right - x, y - ink.top, ink.bottom - y);
}

/** The gap between a stroked line (a rectangle: butt ends, its stroke width across) and a glyph's rounded ink box,
 * in document units: the least over its outline, sampled finely. Negative where they overlap. */
export function lineInkGap(line: ExportedLine, ink: PageGlyphInk): number {
  const dx = line.x2 - line.x1;
  const dy = line.y2 - line.y1;
  const lineLength = Math.hypot(dx, dy);
  const ux = dx / lineLength;
  const uy = dy / lineLength;
  const nx = -uy * line.width / 2;
  const ny = ux * line.width / 2;
  const corners = [
    { x: line.x1 + nx, y: line.y1 + ny }, { x: line.x2 + nx, y: line.y2 + ny },
    { x: line.x2 - nx, y: line.y2 - ny }, { x: line.x1 - nx, y: line.y1 - ny }
  ];
  let least = Number.POSITIVE_INFINITY;
  for (let side = 0; side < 4; side++) {
    const a = corners[side]!;
    const b = corners[(side + 1) % 4]!;
    for (let step = 0; step <= 2000; step++) {
      const t = step / 2000;
      least = Math.min(least, pointInkGap(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, ink));
    }
  }
  return least;
}
