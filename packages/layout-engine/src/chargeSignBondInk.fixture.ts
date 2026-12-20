// Test-only measurements of a charge sign against the bonds as drawn (#655 b), worked out here independently
// of the planner: plain point, segment and box geometry, so a test does not grade the planner with its own code.

import { createEmptyDocument, type MoleculeObject } from "@chemdraft/chem-core";
import {
  atomLabelInkBoxes,
  atomLabelRunClipShapes,
  planMoleculeAtomLabels,
  planPageSvgRender,
  type AtomLabelClipShape,
  type AtomLabelPlan,
  type LayoutBounds,
  type LayoutPoint,
  type PageSvgFragment
} from "./index";

/** One stroked bond line as drawn: its ends and its stroke width (butt caps). */
export interface DrawnBondStroke {
  bondId: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  width: number;
}

function pointSegmentDistance(point: LayoutPoint, a: LayoutPoint, b: LayoutPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared));
  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
}

function pointBoxDistance(point: LayoutPoint, box: LayoutBounds): number {
  return Math.hypot(
    Math.max(0, box.x - point.x, point.x - (box.x + box.width)),
    Math.max(0, box.y - point.y, point.y - (box.y + box.height))
  );
}

/** Whether a segment meets a box (Liang-Barsky clipping). */
function segmentMeetsBox(a: LayoutPoint, b: LayoutPoint, box: LayoutBounds): boolean {
  let low = 0;
  let high = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const sides: [number, number][] = [
    [-dx, a.x - box.x], [dx, box.x + box.width - a.x], [-dy, a.y - box.y], [dy, box.y + box.height - a.y]
  ];
  for (const [p, q] of sides) {
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const t = q / p;
    if (p < 0) low = Math.max(low, t);
    else high = Math.min(high, t);
    if (low > high) return false;
  }
  return true;
}

/** The shortest distance between a box and a segment: zero where they meet. */
export function boxSegmentDistance(box: LayoutBounds, a: LayoutPoint, b: LayoutPoint): number {
  if (segmentMeetsBox(a, b, box)) return 0;
  const corners = [
    { x: box.x, y: box.y }, { x: box.x + box.width, y: box.y },
    { x: box.x, y: box.y + box.height }, { x: box.x + box.width, y: box.y + box.height }
  ];
  return Math.min(pointBoxDistance(a, box), pointBoxDistance(b, box), ...corners.map((corner) => pointSegmentDistance(corner, a, b)));
}

/**
 * The gap between a box and a stroked line's ink: the distance to its centre line less half its width. Never
 * more than the true gap (a butt end is square, not round), so asserting it at least some value is strict.
 * Negative where the box reaches into the stroke.
 */
export function boxStrokeGap(box: LayoutBounds, stroke: DrawnBondStroke): number {
  return boxSegmentDistance(box, { x: stroke.x1, y: stroke.y1 }, { x: stroke.x2, y: stroke.y2 }) - stroke.width / 2;
}

/** The bond lines a page plan draws for a molecule (`planPageSvgRender`, its `native-bond-line`s), as strokes. */
export function plannedBondStrokes(object: MoleculeObject): DrawnBondStroke[] {
  const page = createEmptyDocument({ now: "2026-12-19T00:00:00.000Z" }).pages[0]!;
  const strokes: DrawnBondStroke[] = [];
  const visit = (fragment: PageSvgFragment) => {
    if (fragment.kind === "text") return;
    const { attrs } = fragment;
    if (fragment.tag === "line" && attrs["data-bond-id"] !== undefined && String(attrs.class ?? "").split(/\s+/).includes("native-bond-line")) {
      strokes.push({
        bondId: String(attrs["data-bond-id"]),
        x1: Number(attrs.x1), y1: Number(attrs.y1), x2: Number(attrs.x2), y2: Number(attrs.y2),
        width: Number(attrs["stroke-width"])
      });
    }
    fragment.children.forEach(visit);
  };
  planPageSvgRender({ ...page, objects: [object] }).fragments.forEach(visit);
  return strokes;
}

/** A charged label's sign as drawn: its ink box on the page (the last run's, `atomLabelInkBoxes`). */
export function chargeSignInkOnPage(plan: AtomLabelPlan): LayoutBounds {
  const box = atomLabelInkBoxes(plan).at(-1)!;
  return { x: plan.anchor.x + box.x, y: plan.anchor.y + box.y, width: box.width, height: box.height };
}

/** A charged label's sign as its glyphs' ink on the page (`atomLabelRunClipShapes` of its last run: in a regular
 * upright Arial/Helvetica label each glyph's rounded ink box from the generated table, else the run's ink box). */
export function chargeSignShapesOnPage(plan: AtomLabelPlan): AtomLabelClipShape[] {
  const run = plan.layout.runs.at(-1)!;
  const shapes = atomLabelRunClipShapes([run], plan.drawingStyle) ?? [{ round: false, box: atomLabelInkBoxes(plan).at(-1)! }];
  return shapes.map((shape) => ({ ...shape, box: { ...shape.box, x: shape.box.x + plan.anchor.x, y: shape.box.y + plan.anchor.y } }));
}

/** A charge sign's glyph ink relative to its label's anchor, for a layout of `label` at `drawingStyle`: the box
 * enclosing its last run's `atomLabelRunClipShapes` (each glyph's ink box from the generated table in a regular
 * upright Arial/Helvetica label), what a bond keeps its gap from. */
export function chargeSignGlyphInk(layout: AtomLabelPlan["layout"], drawingStyle: AtomLabelPlan["drawingStyle"]): LayoutBounds {
  const run = layout.runs.at(-1)!;
  const shapes = atomLabelRunClipShapes([run], drawingStyle)!;
  const left = Math.min(...shapes.map((shape) => shape.box.x));
  const top = Math.min(...shapes.map((shape) => shape.box.y));
  return {
    x: left, y: top,
    width: Math.max(...shapes.map((shape) => shape.box.x + shape.box.width)) - left,
    height: Math.max(...shapes.map((shape) => shape.box.y + shape.box.height)) - top
  };
}

/** The gap between a stroked line's ink (a rectangle: butt ends, its stroke width across) and a set of shapes: the
 * least `pointShapeGap` over the rectangle's outline, sampled every 0.01 px or finer. Negative where they overlap. */
export function strokeShapesGap(stroke: DrawnBondStroke, shapes: readonly AtomLabelClipShape[]): number {
  const length = Math.hypot(stroke.x2 - stroke.x1, stroke.y2 - stroke.y1) || 1;
  const unit = { x: (stroke.x2 - stroke.x1) / length, y: (stroke.y2 - stroke.y1) / length };
  const half = { x: -unit.y * stroke.width / 2, y: unit.x * stroke.width / 2 };
  const corners = [
    { x: stroke.x1 + half.x, y: stroke.y1 + half.y }, { x: stroke.x2 + half.x, y: stroke.y2 + half.y },
    { x: stroke.x2 - half.x, y: stroke.y2 - half.y }, { x: stroke.x1 - half.x, y: stroke.y1 - half.y }
  ];
  let least = Number.POSITIVE_INFINITY;
  for (let side = 0; side < 4; side++) {
    const a = corners[side]!;
    const b = corners[(side + 1) % 4]!;
    const steps = Math.max(8, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 0.01));
    for (let step = 0; step <= steps; step++) {
      const point = { x: a.x + ((b.x - a.x) * step) / steps, y: a.y + ((b.y - a.y) * step) / steps };
      for (const shape of shapes) least = Math.min(least, pointShapeGap(point, shape));
    }
  }
  return least;
}

/** A label's ink shapes on the page (`atomLabelRunClipShapes`, every run, its sign included): boxes, ovals and
 * glyph ink boxes with rounded corners. */
export function labelInkShapesOnPage(plan: AtomLabelPlan): AtomLabelClipShape[] {
  const shapes = atomLabelRunClipShapes(plan.layout.runs, plan.drawingStyle) ?? [{ round: false, box: plan.layout.bounds }];
  return shapes.map((shape) => ({ ...shape, box: { ...shape.box, x: shape.box.x + plan.anchor.x, y: shape.box.y + plan.anchor.y } }));
}

/**
 * How far a point lies outside a letter's shape: positive outside, negative inside (by how deep). An oval is
 * the ellipse inscribed in its box, measured against 1440 points along its outline. A box with rounded corners
 * (`radii`) is measured from each corner's circle where the point lies in that corner's square.
 */
export function pointShapeGap(point: LayoutPoint, shape: AtomLabelClipShape): number {
  const { box } = shape;
  if (shape.radii) {
    const [topLeft, topRight, bottomRight, bottomLeft] = shape.radii;
    const right = box.x + box.width;
    const bottom = box.y + box.height;
    const corners = [
      { r: topLeft, x: box.x + topLeft, y: box.y + topLeft, sx: -1, sy: -1 },
      { r: topRight, x: right - topRight, y: box.y + topRight, sx: 1, sy: -1 },
      { r: bottomRight, x: right - bottomRight, y: bottom - bottomRight, sx: 1, sy: 1 },
      { r: bottomLeft, x: box.x + bottomLeft, y: bottom - bottomLeft, sx: -1, sy: 1 }
    ];
    for (const corner of corners) {
      if (corner.r > 0 && (point.x - corner.x) * corner.sx > 0 && (point.y - corner.y) * corner.sy > 0) {
        return Math.hypot(point.x - corner.x, point.y - corner.y) - corner.r;
      }
    }
  }
  if (!shape.round) {
    const outside = pointBoxDistance(point, box);
    if (outside > 0) return outside;
    return -Math.min(point.x - box.x, box.x + box.width - point.x, point.y - box.y, box.y + box.height - point.y);
  }
  const a = box.width / 2;
  const b = box.height / 2;
  const cx = box.x + a;
  const cy = box.y + b;
  let nearest = Number.POSITIVE_INFINITY;
  for (let step = 0; step < 1440; step++) {
    const angle = (step / 1440) * 2 * Math.PI;
    nearest = Math.min(nearest, Math.hypot(point.x - (cx + a * Math.cos(angle)), point.y - (cy + b * Math.sin(angle))));
  }
  const inside = ((point.x - cx) / a) ** 2 + ((point.y - cy) / b) ** 2 < 1;
  return inside ? -nearest : nearest;
}

/**
 * The gap between a bond line's end near `atom` and a label's letters: the least over points across the
 * line's square end (its stroke's width) of `pointShapeGap`. Negative where the end reaches inside a letter.
 */
export function strokeEndLetterGap(stroke: DrawnBondStroke, atom: LayoutPoint, shapes: readonly AtomLabelClipShape[]): number {
  const startNearer = Math.hypot(stroke.x1 - atom.x, stroke.y1 - atom.y) <= Math.hypot(stroke.x2 - atom.x, stroke.y2 - atom.y);
  const end = startNearer ? { x: stroke.x1, y: stroke.y1 } : { x: stroke.x2, y: stroke.y2 };
  const other = startNearer ? { x: stroke.x2, y: stroke.y2 } : { x: stroke.x1, y: stroke.y1 };
  const length = Math.hypot(other.x - end.x, other.y - end.y) || 1;
  const normal = { x: -(other.y - end.y) / length, y: (other.x - end.x) / length };
  let least = Number.POSITIVE_INFINITY;
  for (let step = 0; step <= 8; step++) {
    const offset = (step / 8 - 0.5) * stroke.width;
    const point = { x: end.x + normal.x * offset, y: end.y + normal.y * offset };
    for (const shape of shapes) least = Math.min(least, pointShapeGap(point, shape));
  }
  return least;
}

/** What a test reads about one charged label's sign against the molecule's drawn bonds. */
export interface ChargeSignBondReport {
  atomId: string;
  label: string;
  sign: LayoutBounds;
  /** The least gap between the sign's glyph ink (`chargeSignShapesOnPage`) and any bond line's ink, and that bond. */
  leastGap: number;
  nearestBondId: string;
  /** Whether the sign's ink meets the straight path from its atom to a bonded neighbour (atom centre to centre). */
  onOwnBondPath: boolean;
  /** Those bonds, and of them the ones leaving the atom up and to the right, over which a sign raised after its
   * symbol stays (#655 b r14). */
  onOwnBondPathIds: string[];
  risingBondIds: string[];
  /** Whether the sign is raised after its symbol: its ink right of the atom and its middle above the atom's. */
  raisedAfter: boolean;
}

/** Every charged single-element label's sign ("N+", "O-") in a molecule, measured against every drawn bond. */
export function chargeSignBondReports(object: MoleculeObject): ChargeSignBondReport[] {
  const strokes = plannedBondStrokes(object);
  const atomById = new Map(object.atoms.map((atom) => [atom.id, atom]));
  return planMoleculeAtomLabels(object).flatMap((plan) => {
    if (plan.labelAnchor || !/^[A-Z][a-z]?[0-9]*[+-]$/.test(plan.label)) return [];
    const sign = chargeSignInkOnPage(plan);
    const shapes = chargeSignShapesOnPage(plan);
    let leastGap = Number.POSITIVE_INFINITY;
    let nearestBondId = "";
    for (const stroke of strokes) {
      const gap = strokeShapesGap(stroke, shapes);
      if (gap < leastGap) {
        leastGap = gap;
        nearestBondId = stroke.bondId;
      }
    }
    const onOwnBondPathIds: string[] = [];
    const risingBondIds: string[] = [];
    for (const bond of object.bonds) {
      const otherId = bond.fromAtomId === plan.atom.id ? bond.toAtomId : bond.toAtomId === plan.atom.id ? bond.fromAtomId : undefined;
      const other = otherId === undefined ? undefined : atomById.get(otherId);
      if (!other) continue;
      if (other.x > plan.atom.x && other.y < plan.atom.y) risingBondIds.push(bond.id);
      if (boxSegmentDistance(sign, plan.atom, other) === 0) onOwnBondPathIds.push(bond.id);
    }
    const raisedAfter = sign.x > plan.anchor.x && sign.y + sign.height / 2 < plan.anchor.y;
    return [{ atomId: plan.atom.id, label: plan.label, sign, leastGap, nearestBondId, onOwnBondPath: onOwnBondPathIds.length > 0,
      onOwnBondPathIds, risingBondIds, raisedAfter }];
  });
}

/** Every bond line's end at a labelled atom, measured against that label's letters (`strokeEndLetterGap`). */
export function bondEndLabelInkGaps(object: MoleculeObject): { bondId: string; atomId: string; gap: number }[] {
  const strokes = plannedBondStrokes(object);
  const plans = new Map(planMoleculeAtomLabels(object).map((plan) => [plan.atom.id, plan]));
  return strokes.flatMap((stroke) => {
    const bond = object.bonds.find((candidate) => candidate.id === stroke.bondId);
    if (!bond) return [];
    return [bond.fromAtomId, bond.toAtomId].flatMap((atomId) => {
      const plan = plans.get(atomId);
      if (!plan) return [];
      return [{ bondId: stroke.bondId, atomId, gap: strokeEndLetterGap(stroke, plan.atom, labelInkShapesOnPage(plan)) }];
    });
  });
}

/**
 * The longest stretch of a bond line's axis, between its two atoms, that its stroke can be drawn on without
 * meeting either label's ink (`labelInkShapesOnPage`): the room the labels leave it. Sampled every 0.02 px along
 * it and at nine points across the stroke's width.
 */
export function bondLineRoomBetweenLabels(object: MoleculeObject, stroke: DrawnBondStroke): number {
  const bond = object.bonds.find((candidate) => candidate.id === stroke.bondId);
  const atomById = new Map(object.atoms.map((atom) => [atom.id, atom]));
  const from = bond && atomById.get(bond.fromAtomId);
  const to = bond && atomById.get(bond.toAtomId);
  if (!from || !to) return Number.NaN;
  const plans = new Map(planMoleculeAtomLabels(object).map((plan) => [plan.atom.id, plan]));
  const shapes = [from, to].flatMap((atom) => {
    const plan = plans.get(atom.id);
    return plan ? labelInkShapesOnPage(plan) : [];
  });
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const unit = { x: (to.x - from.x) / length, y: (to.y - from.y) / length };
  const normal = { x: -unit.y, y: unit.x };
  // The drawn line runs parallel to the atoms' axis, this far across it.
  const offset = (stroke.x1 - from.x) * normal.x + (stroke.y1 - from.y) * normal.y;
  let longest = 0;
  let run = 0;
  for (let along = 0; along <= length; along += 0.02) {
    let clear = true;
    for (let step = 0; clear && step <= 8; step++) {
      const across = offset + (step / 8 - 0.5) * stroke.width;
      const point = { x: from.x + unit.x * along + normal.x * across, y: from.y + unit.y * along + normal.y * across };
      clear = shapes.every((shape) => pointShapeGap(point, shape) > 0);
    }
    run = clear ? run + 0.02 : 0;
    longest = Math.max(longest, run);
  }
  return longest;
}
