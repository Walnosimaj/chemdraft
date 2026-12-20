// @vitest-environment jsdom
// #655 b r19: a dashed (dative) bond split into pieces by a bond crossing it draws the same whole dashes, where the
// uncrossed line draws them, on the canvas, in SVG, in PNG and in PDF. Through r18 each piece after a crossing gap
// continued the pattern by a fractional `stroke-dashoffset`, which the PDF writer (svg2pdf.js 2.7.0) reads with
// parseInt: in PDF the dashes after a gap moved by the dropped fraction and the cut ones changed length. Each piece's
// dasharray now lists its own dashes from its start, with no dashoffset. Every number here is read from the exports.

import { Resvg } from "@resvg/resvg-js";
import {
  Acs1996StylePreset,
  ChemDraftSyntheticStylePreset,
  applyPatch,
  createEmptyDocument,
  stylePresetToObjectStyle,
  type ChemDraftDocument,
  type ChemDraftStylePreset,
  type MoleculeObject
} from "@chemdraft/chem-core";
import { planPageSvgRender } from "@chemdraft/layout-engine";
import { elementFragments } from "@chemdraft/layout-engine/testing";
import { describe, expect, it, vi } from "vitest";
import { exportDocumentToPdf } from "./pdf";
import { exportDocumentToSvg } from "./svg";

const timestamp = "2026-12-20T00:00:00.000Z";
/** Each preset, and where along the dative bond the two bonds cross it: chosen so that at that preset's dash pattern the
 * second piece starts in a gap and the third in a dash, each well inside it. */
const presets: [string, ChemDraftStylePreset, readonly [number, number]][] = [
  ["default", ChemDraftSyntheticStylePreset, [0.27, 0.67]],
  ["acs1996", Acs1996StylePreset, [0.3, 0.72]]
];
type Interval = [number, number];

/**
 * A dative bond between carbons from (100, 200) level to the right, three bonds long, crossed (where `shares` are given)
 * by two plain bonds standing across it at those shares of its length, so it is drawn in three pieces.
 */
function crossedDative(preset: ChemDraftStylePreset, shares: readonly number[]): ChemDraftDocument {
  const L = preset.drawing.bondLengthPx;
  const length = 3 * L;
  const carbon = (id: string, x: number, y: number) => ({ id, element: "C", x, y, formalCharge: 0 });
  const crossings = shares.map((share) => 100 + share * length);
  const object: MoleculeObject = {
    id: "m", type: "molecule", x: 0, y: 0, width: 400, height: 400, rotation: 0,
    structureFormat: "smiles", structure: "", superatoms: [], rGroups: [],
    style: stylePresetToObjectStyle(preset),
    atoms: [
      carbon("a", 100, 200), carbon("b", 100 + length, 200),
      ...crossings.flatMap((x, index) => [carbon(`t${index}`, x, 200 - L / 2), carbon(`u${index}`, x, 200 + L / 2)])
    ],
    bonds: [
      { id: "ab", fromAtomId: "a", toAtomId: "b", order: "single", display: { bondStyle: "dashed" } },
      ...crossings.map((_, index) => ({ id: `x${index}`, fromAtomId: `t${index}`, toAtomId: `u${index}`, order: "single" as const }))
    ]
  };
  return applyPatch(createEmptyDocument({ now: timestamp }), { op: "addObject", pageId: "page_001", object }, { now: timestamp });
}

const attribute = (attributes: string, name: string) => attributes.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`))?.[1];

/** The dashes a pattern draws on a line `length` long from its start (SVG and PDF alike: the array repeats; an odd
 * one twice over), shifted by `phase`, as intervals along the line. */
function dashIntervals(pattern: readonly number[], length: number, phase = 0): Interval[] {
  const cycle = pattern.length % 2 ? [...pattern, ...pattern] : [...pattern];
  const period = cycle.reduce((sum, value) => sum + value, 0);
  expect(period).toBeGreaterThan(0);
  const intervals: Interval[] = [];
  let at = -(phase % period);
  for (let index = 0; at < length; index = (index + 1) % cycle.length) {
    const next = at + cycle[index]!;
    if (index % 2 === 0 && next > 0 && next > at) intervals.push([Math.max(0, at), Math.min(length, next)]);
    at = next;
  }
  return intervals;
}

/** The dative bond's lines in an exported SVG, in drawing order, each with its pattern and whatever offset it carries. */
function svgDativeLines(svg: string) {
  return [...svg.matchAll(/<line\b([^>]*\bdata-bond-id="ab"[^>]*)\/?>/g)].map(([, attributes]) => ({
    x1: Number(attribute(attributes!, "x1")), y1: Number(attribute(attributes!, "y1")),
    x2: Number(attribute(attributes!, "x2")), y2: Number(attribute(attributes!, "y2")),
    pattern: attribute(attributes!, "stroke-dasharray")!.split(/[\s,]+/).map(Number),
    offset: attribute(attributes!, "stroke-dashoffset")
  }));
}

/** Every dash the dative bond draws, as intervals of x along the level bond, from lines that start at `x1`. */
function dashesAlongBond(lines: readonly { x1: number; x2: number; pattern: readonly number[]; phase: number }[]): Interval[] {
  return lines.flatMap((line) => dashIntervals(line.pattern, line.x2 - line.x1, line.phase)
    .map(([from, to]): Interval => [line.x1 + from, line.x1 + to]));
}

/** The uncrossed line's dashes, cut where the crossed line's pieces are not drawn. */
function expectedDashes(uncrossed: readonly Interval[], pieces: readonly { x1: number; x2: number }[]): Interval[] {
  return pieces.flatMap((piece) => uncrossed.flatMap(([from, to]): Interval[] => {
    const start = Math.max(from, piece.x1);
    const end = Math.min(to, piece.x2);
    return end - start > 1e-6 ? [[start, end]] : [];
  }));
}

function expectSameDashes(name: string, actual: readonly Interval[], expected: readonly Interval[], tolerance = 0.01) {
  expect(actual.length, `${name}: dash count`).toBe(expected.length);
  actual.forEach(([from, to], index) => {
    expect(Math.abs(from - expected[index]![0]), `${name}: dash ${index} start`).toBeLessThanOrEqual(tolerance);
    expect(Math.abs(to - expected[index]![1]), `${name}: dash ${index} end`).toBeLessThanOrEqual(tolerance);
  });
}

/**
 * The stroked lines in an uncompressed PDF that jsPDF writes for svg2pdf.js: each `[dash array] phase d` (absent: no
 * dashes), then a scale `cm` and one `x y m x y l S` line, in the coordinates of the SVG (the dash pattern and the line
 * are both read in the user space the `cm` sets, as PDF strokes do).
 */
function pdfLines(pdf: string) {
  const blocks = [...pdf.matchAll(/q\n[\d.]+ w\n[\d.]+ G\n(?:\[([^\]]*)\] ([\d.]+) d\n)?([\d.-]+ [\d.-]+ [\d.-]+ [\d.-]+ [\d.-]+ [\d.-]+) cm\n([\d.-]+) ([\d.-]+) m\n([\d.-]+) ([\d.-]+) l\nS\n/g)];
  return blocks.map(([, dashes, phase, , x1, y1, x2, y2]) => ({
    pattern: dashes === undefined ? undefined : dashes.trim().split(/\s+/).map(Number),
    phase: Number(phase ?? 0),
    x1: Number(x1), y1: Number(y1), x2: Number(x2), y2: Number(y2)
  }));
}

describe("a dative bond crossed by two bonds draws the uncrossed line's dashes, whole, in every renderer", () => {
  describe.each(presets)("at the %s preset", (presetName, preset, shares) => {
    const crossed = crossedDative(preset, shares);
    const svg = exportDocumentToSvg(crossed).contents;
    const pieces = svgDativeLines(svg);
    const [uncrossedLine] = svgDativeLines(exportDocumentToSvg(crossedDative(preset, [])).contents);
    const uncrossed = dashIntervals(uncrossedLine!.pattern, uncrossedLine!.x2 - uncrossedLine!.x1)
      .map(([from, to]): Interval => [uncrossedLine!.x1 + from, uncrossedLine!.x1 + to]);
    const expected = expectedDashes(uncrossed, pieces);

    it("SVG: three pieces, no stroke-dashoffset, each piece's own dasharray, the dashes where the uncrossed line draws them", () => {
      expect(pieces).toHaveLength(3);
      expect(svg).not.toMatch(/stroke-dashoffset/);
      for (const piece of pieces) expect(piece.offset).toBeUndefined();
      // The uncrossed line: the fitted pattern, whole dashes from end to end.
      expect(uncrossedLine!.pattern).toHaveLength(2);
      expect(uncrossed.every(([from, to]) => Math.abs(to - from - uncrossedLine!.pattern[0]!) < 1e-9)).toBe(true);
      // The pieces after a crossing start where the pattern is (the second in a gap, after a zero-length dash; the third
      // in a dash, with what is left of it), not at its start.
      const [dash, gap] = uncrossedLine!.pattern as [number, number];
      expect(pieces[0]!.pattern).toEqual(uncrossedLine!.pattern);
      expect(pieces[1]!.pattern[0]).toBe(0);
      expect(pieces[1]!.pattern[1]).toBeGreaterThan(0.5);
      expect(pieces[1]!.pattern[1]).toBeLessThan(gap - 0.5);
      expect(pieces[2]!.pattern[0]).toBeGreaterThan(0.5);
      expect(pieces[2]!.pattern[0]).toBeLessThan(dash - 0.5);
      for (const piece of pieces.slice(1)) expect(piece.pattern.slice(2, 4)).toEqual([dash, gap]);
      for (const piece of pieces) expect(piece.pattern.length % 2).toBe(0);
      const drawn = dashesAlongBond(pieces.map((piece) => ({ ...piece, phase: 0 })));
      expectSameDashes(`${presetName} SVG`, drawn, expected);
      // Between the crossings every dash is whole.
      const [, middle] = pieces;
      const whole = drawn.filter(([from, to]) => from > middle!.x1 + 1e-6 && to < middle!.x2 - 1e-6);
      expect(whole.length).toBeGreaterThan(0);
      for (const [from, to] of whole) expect(to - from).toBeCloseTo(uncrossedLine!.pattern[0]!, 3);
    });

    it("canvas: the page plan draws the same pieces with the same patterns as Export SVG", () => {
      const lines = planPageSvgRender(crossed.pages[0]!).fragments.flatMap(elementFragments)
        .filter((fragment) => fragment.tag === "line" && fragment.attrs["data-bond-id"] === "ab" && fragment.attrs["data-bond-style"] === "dashed");
      expect(lines.map((line) => String(line.attrs["stroke-dasharray"]))).toEqual(pieces.map((piece) => piece.pattern.join(" ")));
      expect(lines.every((line) => line.attrs["stroke-dashoffset"] === undefined)).toBe(true);
    });

    it("PNG: the exported SVG rasterises to the same pixels as the expected dashes drawn one line each", () => {
      const width = Number(svg.match(/<svg\b[^>]*\bwidth="([\d.]+)/)![1]);
      const height = Number(svg.match(/<svg\b[^>]*\bheight="([\d.]+)/)![1]);
      const strokeWidth = preset.drawing.bondStrokeWidthPx;
      const reference = (lines: string) => new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${lines}</svg>`).render();
      const piecesSvg = pieces.map((piece) => `<line x1="${piece.x1}" y1="${piece.y1}" x2="${piece.x2}" y2="${piece.y2}" stroke="#000" stroke-width="${strokeWidth}" stroke-linecap="butt" stroke-dasharray="${piece.pattern.join(" ")}"/>`).join("");
      const dashesSvg = expected.map(([from, to]) => `<line x1="${from}" y1="200" x2="${to}" y2="200" stroke="#000" stroke-width="${strokeWidth}" stroke-linecap="butt"/>`).join("");
      const dashed = reference(piecesSvg).pixels;
      const separate = reference(dashesSvg).pixels;
      let differing = 0;
      let worst = 0;
      for (let index = 3; index < dashed.length; index += 4) {
        const difference = Math.abs(dashed[index]! - separate[index]!);
        if (difference > 0) differing++;
        worst = Math.max(worst, difference);
      }
      // Antialiasing of a dash's ends may differ by a step where a value was rounded to the 0.001 the SVG carries.
      expect(worst, `${presetName}: largest alpha difference`).toBeLessThanOrEqual(2);
      expect(differing, `${presetName}: pixels differing`).toBeLessThanOrEqual(2 * expected.length);
    });

    it("PDF (exportDocumentToPdf, as the app runs it): every dash at full length where the uncrossed line draws it", async () => {
      const canvasContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
      let pdf: string;
      try {
        const result = await exportDocumentToPdf(crossed, { domParser: new DOMParser(), compress: false });
        pdf = Buffer.from(result.bytes).toString("latin1");
      } finally { canvasContext.mockRestore(); }
      const dashed = pdfLines(pdf).filter((line) => line.pattern !== undefined && line.y1 === 200 && line.y2 === 200);
      expect(dashed).toHaveLength(3);
      dashed.forEach((line, index) => {
        expect(line.x1).toBeCloseTo(pieces[index]!.x1, 3);
        expect(line.x2).toBeCloseTo(pieces[index]!.x2, 3);
      });
      // Drawn as the PDF says, its dash phase included (through r18 the whole-number part of the SVG's dashoffset).
      const drawn = dashesAlongBond(dashed.map((line) => ({ ...line, pattern: line.pattern! })));
      expectSameDashes(`${presetName} PDF`, drawn, expected);
      for (const line of dashed) expect(line.phase).toBe(0);
      // Every dash the PDF draws is a whole dash of the pattern, except where a crossing gap or the line's end cuts it.
      const dash = uncrossedLine!.pattern[0]!;
      for (const [from, to] of drawn) {
        const cut = dashed.some((line) => Math.abs(from - line.x1) < 1e-6 || Math.abs(to - line.x2) < 1e-6);
        if (!cut) expect(to - from, `${presetName} PDF dash at ${from.toFixed(3)}`).toBeCloseTo(dash, 3);
      }
    });
  });
});
