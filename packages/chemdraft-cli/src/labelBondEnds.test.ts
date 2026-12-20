// Bonds to labels in a CLI document, drawn at the default ChemDraft Synthetic style: the bond keeps at most
// 0.2 em of the label's font clear of its ink (`atomLabelBondMarginPx`), not the preset's 6-unit margin
// (about 0.4 em), which cut bonds to labels down to stubs.

import { beforeAll, describe, expect, it } from "vitest";
import { Acs1996StylePreset, nativeDrawingStyleFromObjectStyle, stylePresetToObjectStyle, type MoleculeObject } from "@chemdraft/chem-core";
import {
  atomLabelBondMarginPx,
  atomLabelBondMinimumDrawnLength,
  atomLabelBondMinimumGapPx,
  atomLabelBondMinimumVisibleLength,
  atomLabelRunClipShapes,
  planMoleculeAtomLabels,
  planPageSvgRender,
  type PageSvgElementFragment
} from "@chemdraft/layout-engine";
import { elementFragments } from "@chemdraft/layout-engine/testing";
import { buildSmilesDocument, depictSmiles } from "./document";

beforeAll(async () => { await depictSmiles("CCO"); });

const lineLength = (line: PageSvgElementFragment) =>
  Math.hypot(Number(line.attrs.x2) - Number(line.attrs.x1), Number(line.attrs.y2) - Number(line.attrs.y1));

type Point = { x: number; y: number };
type Box = { x: number; y: number; width: number; height: number };
/** How far a point lies outside a box whose corners are rounded by `radii` (top-left, top-right, bottom-right,
 * bottom-left): from a corner's circle where the point lies past its centre on both axes, else from the box. */
function roundedBoxDistance(point: Point, box: Box, radii: readonly [number, number, number, number]): number {
  const right = box.x + box.width;
  const bottom = box.y + box.height;
  const corners = [
    { r: radii[0], x: box.x + radii[0], y: box.y + radii[0], sx: -1, sy: -1 },
    { r: radii[1], x: right - radii[1], y: box.y + radii[1], sx: 1, sy: -1 },
    { r: radii[2], x: right - radii[2], y: bottom - radii[2], sx: 1, sy: 1 },
    { r: radii[3], x: box.x + radii[3], y: bottom - radii[3], sx: -1, sy: 1 }
  ];
  for (const corner of corners) {
    if (corner.r > 0 && (point.x - corner.x) * corner.sx > 0 && (point.y - corner.y) * corner.sy > 0) {
      return Math.hypot(point.x - corner.x, point.y - corner.y) - corner.r;
    }
  }
  return Math.hypot(Math.max(box.x - point.x, 0, point.x - right), Math.max(box.y - point.y, 0, point.y - bottom));
}

/** The least distance from a drawn line's square end near a label's atom to the label's glyph shapes
 * (`atomLabelRunClipShapes`), at nine points across the stroke. */
function lineEndGlyphGap(line: PageSvgElementFragment, plan: ReturnType<typeof planMoleculeAtomLabels>[number]): number {
  const points = [{ x: Number(line.attrs.x1), y: Number(line.attrs.y1) }, { x: Number(line.attrs.x2), y: Number(line.attrs.y2) }];
  const [end, other] = Math.hypot(points[0]!.x - plan.atom.x, points[0]!.y - plan.atom.y) < Math.hypot(points[1]!.x - plan.atom.x, points[1]!.y - plan.atom.y)
    ? [points[0]!, points[1]!] : [points[1]!, points[0]!];
  const length = Math.hypot(other.x - end.x, other.y - end.y);
  const half = Number(line.attrs["stroke-width"]) / 2;
  let least = Number.POSITIVE_INFINITY;
  for (const shape of atomLabelRunClipShapes(plan.layout.runs, plan.drawingStyle)!) {
    const box = { ...shape.box, x: plan.anchor.x + shape.box.x, y: plan.anchor.y + shape.box.y };
    for (let step = 0; step <= 8; step++) {
      const offset = (step / 8 - 0.5) * 2 * half;
      const edge = { x: end.x - ((other.y - end.y) / length) * offset, y: end.y + ((other.x - end.x) / length) * offset };
      const distance = shape.radii ? roundedBoxDistance(edge, box, shape.radii)
        : Math.hypot(Math.max(box.x - edge.x, 0, edge.x - box.x - box.width), Math.max(box.y - edge.y, 0, edge.y - box.y - box.height));
      least = Math.min(least, distance);
    }
  }
  return least;
}

describe("CLI bonds to labels at the default style", () => {
  it("keeps methanesulfonanilide's S=O double bonds and its S-N bond visibly long", async () => {
    const built = await buildSmilesDocument("CS(=O)(=O)Nc1ccccc1");
    const { molecule } = built;
    const drawingStyle = nativeDrawingStyleFromObjectStyle(molecule.style);
    expect(drawingStyle.bondMarginWidthPx).toBe(6);
    expect(drawingStyle.atomLabelFontSizePx).toBe(15);
    const page = built.document.pages.find((candidate) => candidate.objects.some((object) => object.id === molecule.id))!;
    const fragments = planPageSvgRender(page).fragments.flatMap(elementFragments);
    const element = new Map(molecule.atoms.map((atom) => [atom.id, atom.element]));
    const atomById = new Map(molecule.atoms.map((atom) => [atom.id, atom]));
    const bondLines = (bondId: string) => fragments.filter((fragment) =>
      fragment.tag === "line" && String(fragment.attrs.class).includes("native-bond-line") && fragment.attrs["data-bond-id"] === bondId);
    const between = (a: string, b: string) => molecule.bonds.filter((bond) => {
      const pair = [element.get(bond.fromAtomId), element.get(bond.toAtomId)].sort().join("-");
      return pair === [a, b].sort().join("-");
    });
    const bondLength = (bondId: string) => {
      const bond = molecule.bonds.find((candidate) => candidate.id === bondId)!;
      const from = atomById.get(bond.fromAtomId)!;
      const to = atomById.get(bond.toAtomId)!;
      return Math.hypot(to.x - from.x, to.y - from.y);
    };

    const sulfonyl = between("O", "S");
    expect(sulfonyl).toHaveLength(2);
    const doubleLengths = sulfonyl.map((bond) => bondLines(bond.id).map(lineLength));
    const [sn] = between("N", "S");
    const snLengths = bondLines(sn!.id).map(lineLength);
    // At the 6-unit margin every one of these bonds fell to its floor, 15% of the bond (4.2 of 28). At 0.2 em
    // (3 units at 15-unit labels), clipped at the glyphs' own boxes, both lines of each S=O kept 6.76 (24%)
    // and the S-N 6.70 (24%): these 30- and 60-degree bonds met a box's corner where the letter has no ink.
    // The S and O then clipped as the ellipses inscribed in their boxes, so each S=O line kept 10.93 (39.0%) and
    // the S-N 8.60 (30.7%), and this test pinned at least 38% and 30%, and 1.5 times the least visible length of
    // a bond between two labels (then two strokes or 15%). Since #655 b round 12 every glyph clips at its own ink
    // (its ink box, corners rounded to its outline: `atomLabelRunClipShapes`), and a bond between two labels keeps
    // both margins whole, its line shrinking to a 0.2-unit hair at the least instead of keeping a floor. So the
    // rule pinned here is that each end keeps the margin from both labels' glyphs and the line stays drawn; the
    // lengths that leaves are 11.11 and 11.53 for the two S=O (39.7% and 41.2%: the S's outline is not
    // symmetric, so its corners round differently) and 9.28 for the S-N (33.1%: the bond meets the N of the
    // centred NH run beside its H). They were 11.03, 11.33 and 9.14 until r13 read the glyph ink from Liberation
    // Sans Regular in place of Arial's and Helvetica's outlines, whose corners round differently, and the first
    // 11.12 and 9.26 until r14 read it from Liberation Sans Regular 2.1.5 (an S corner 0.002 em rounder). Since
    // #655 b r18 every bond at a label keeps a floor (`atomLabelBondMinimumDrawnLength`), its margins giving way
    // first: in r18 to r26 40% of itself (11.2 of 28; 30% in r17), at which the first S=O (11.11) and the S-N (9.28)
    // were drawn. Since r27 it is 3 pt or 20% (5.6 of 28), which neither reaches: all keep both margins whole again.
    const floor = atomLabelBondMinimumDrawnLength(28);
    expect(floor).toBeCloseTo(5.6, 9);
    expect(doubleLengths.flat().map((length) => Number(length.toFixed(2)))).toEqual([11.11, 11.11, 11.53, 11.53]);
    expect(Number(snLengths[0]!.toFixed(2))).toBe(9.28);
    const plans = new Map(planMoleculeAtomLabels(molecule).map((plan) => [plan.atom.id, plan]));
    const margin = atomLabelBondMarginPx(drawingStyle, drawingStyle);
    for (const bond of [...sulfonyl, sn!]) {
      const lines = bondLines(bond.id);
      expect(lines).toHaveLength(bond.order === "double" ? 2 : 1);
      for (const line of lines) {
        expect(lineLength(line)).toBeGreaterThan(atomLabelBondMinimumVisibleLength(bondLength(bond.id)));
        for (const atomId of [bond.fromAtomId, bond.toAtomId]) {
          // The margin, or where the floor took some of it, at least half a line width.
          expect(lineEndGlyphGap(line, plans.get(atomId)!), `${bond.id} at ${atomId}`).toBeGreaterThanOrEqual(
            lineLength(line) <= floor + 2e-3 ? atomLabelBondMinimumGapPx(drawingStyle) - 2e-3 : margin - 2e-3);
        }
      }
    }
  }, 20_000);

  it("at ACS 1996 keeps every bond to a label at its floor or longer, and every end a margin clear unless the floor took it", async () => {
    const built = await buildSmilesDocument("CS(=O)(=O)Nc1ccccc1");
    const scale = Acs1996StylePreset.drawing.bondLengthPx / 28;
    const molecule: MoleculeObject = {
      ...built.molecule,
      style: { ...built.molecule.style, ...stylePresetToObjectStyle(Acs1996StylePreset) },
      atoms: built.molecule.atoms.map((atom) => ({ ...atom, x: atom.x * scale, y: atom.y * scale }))
    };
    const page = built.document.pages.find((candidate) => candidate.objects.some((object) => object.id === molecule.id))!;
    const fragments = planPageSvgRender({ ...page, objects: page.objects.map((object) => object.id === molecule.id ? molecule : object) })
      .fragments.flatMap(elementFragments);
    const atomById = new Map(molecule.atoms.map((atom) => [atom.id, atom]));
    const linesOf = (bondId: string) => fragments.filter((fragment) =>
      fragment.tag === "line" && String(fragment.attrs.class).includes("native-bond-line") && fragment.attrs["data-bond-id"] === bondId);
    const pair = (bondId: string) => {
      const bond = molecule.bonds.find((candidate) => candidate.id === bondId)!;
      return [atomById.get(bond.fromAtomId)!.element, atomById.get(bond.toAtomId)!.element].join("-");
    };
    const shortest: Record<string, number> = {};
    for (const bond of molecule.bonds) {
      const key = pair(bond.id);
      if (key === "C-C") continue;
      for (const line of linesOf(bond.id)) shortest[key] = Math.min(shortest[key] ?? Number.POSITIVE_INFINITY, lineLength(line));
    }
    // At the 1.6 pt margin (the preset stores it as its clearance too), clipped at the glyphs' boxes: S=O 2.88,
    // S-N 2.88, C-S 10.66, N-C 7.44 (of 19.2). The ellipses in the advance boxes gave S=O 5.10, S-N 3.39 and
    // C-S 12.16, the N-C 7.44. Since #655 b round 12 each glyph clips at its own ink box, corners rounded to its
    // outline: S=O 5.18, S-N 3.86, N-C 8.42 (N's ink is 0.076 em inside its advance), and C-S 12.06 (0.1 shorter:
    // at its 30-degree approach the S's rounded ink box reaches past the old ellipse, where the S's own
    // terminal does). Since r13 the corners are rounded to Liberation Sans Regular's outline (the boxes still hold
    // the Core14 AFM boxes): S=O 5.26, S-N 3.98, N-C 8.45, and C-S 11.84 (0.22 shorter: Liberation's S fills its
    // lower left corner more than Arial's and Helvetica's did, so that corner rounds by 0.196 em, not 0.248).
    // Since #655 b r17 every bond at a label keeps its floor (`atomLabelBondMinimumDrawnLength`), the margins giving
    // way first. In r18 to r26 it was 40% of the bond (7.68 of 19.2; 30% and 5.76 in r17), and the S-N (3.98 with both
    // margins whole) and the S=O lines (5.26) were drawn at it. Since r27 it is 3 pt or 20%, 4 units here: the S-N is
    // lifted just to it, the S=O lines keep both margins whole (5.25). The C-S and N-C, long enough, are unchanged.
    expect(molecule.style.atomLabelBondClearancePx).toBe(Acs1996StylePreset.drawing.bondMarginWidthPx);
    const floor = atomLabelBondMinimumDrawnLength(Acs1996StylePreset.drawing.bondLengthPx);
    expect(floor).toBeCloseTo(4, 9);
    const sulfonyl = shortest["S-O"] ?? shortest["O-S"]!;
    const sulfurNitrogen = shortest["S-N"] ?? shortest["N-S"]!;
    expect(sulfonyl).toBeCloseTo(5.25, 2);
    expect(sulfurNitrogen).toBeCloseTo(floor, 2);
    expect(sulfurNitrogen).toBeGreaterThan(atomLabelBondMinimumVisibleLength(Acs1996StylePreset.drawing.bondLengthPx));
    expect(shortest["C-S"] ?? shortest["S-C"]!).toBeGreaterThanOrEqual(11.83);
    expect(shortest["N-C"] ?? shortest["C-N"]!).toBeGreaterThanOrEqual(8.45);

    // Every line end at a label keeps the margin from each of its clip shapes, sampled along the shape.
    const plans = planMoleculeAtomLabels(molecule);
    const drawingStyle = nativeDrawingStyleFromObjectStyle(molecule.style);
    const ellipseDistance = (point: { x: number; y: number }, box: { x: number; y: number; width: number; height: number }) => {
      let best = Number.POSITIVE_INFINITY;
      for (let step = 0; step < 2000; step++) {
        const angle = (2 * Math.PI * step) / 2000;
        best = Math.min(best, Math.hypot(box.x + (box.width / 2) * (1 + Math.cos(angle)) - point.x,
          box.y + (box.height / 2) * (1 + Math.sin(angle)) - point.y));
      }
      return best;
    };
    const boxDistance = (point: { x: number; y: number }, box: { x: number; y: number; width: number; height: number }) =>
      Math.hypot(Math.max(box.x - point.x, 0, point.x - box.x - box.width), Math.max(box.y - point.y, 0, point.y - box.y - box.height));
    let checked = 0;
    for (const plan of plans) {
      const margin = atomLabelBondMarginPx(drawingStyle, plan.drawingStyle);
      const shapes = atomLabelRunClipShapes(plan.layout.runs, plan.drawingStyle)!;
      for (const bond of molecule.bonds.filter((candidate) => candidate.fromAtomId === plan.atom.id || candidate.toAtomId === plan.atom.id)) {
        for (const line of linesOf(bond.id)) {
          const points = [{ x: Number(line.attrs.x1), y: Number(line.attrs.y1) }, { x: Number(line.attrs.x2), y: Number(line.attrs.y2) }];
          const end = Math.hypot(points[0]!.x - plan.atom.x, points[0]!.y - plan.atom.y) < Math.hypot(points[1]!.x - plan.atom.x, points[1]!.y - plan.atom.y)
            ? points[0]! : points[1]!;
          const along = { x: points[1]!.x - points[0]!.x, y: points[1]!.y - points[0]!.y };
          const length = Math.hypot(along.x, along.y);
          const half = Number(line.attrs["stroke-width"]) / 2;
          for (const side of [-1, 0, 1]) {
            const edge = { x: end.x - (along.y / length) * half * side, y: end.y + (along.x / length) * half * side };
            for (const shape of shapes) {
              const box = { ...shape.box, x: plan.anchor.x + shape.box.x, y: plan.anchor.y + shape.box.y };
              const distance = shape.radii ? roundedBoxDistance(edge, box, shape.radii)
                : shape.round ? ellipseDistance(edge, box) : boxDistance(edge, box);
              // The margin, or where the bond's floor took some of it, at least half a line width.
              expect(distance, `${plan.label} ${bond.id}`).toBeGreaterThanOrEqual(
                length <= floor + 2e-3 ? atomLabelBondMinimumGapPx(drawingStyle) - 2e-3 : margin - 2e-3);
            }
            checked += 1;
          }
        }
      }
    }
    // S: C-S, both S=O (two lines each), S-N; each O: its two lines; N: S-N and N-C. Three points per end.
    expect(checked).toBe(3 * (6 + 2 * 2 + 2));
  }, 20_000);
});
