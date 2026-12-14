import type { Point } from "@chemdraft/chem-core";

/**
 * Outlines for the bioshape types ChemDraft draws. ChemDraft's own geometry: each shape is built
 * here from simple parts (straight edges, quarter-ellipse corners, half-ellipse pockets) sized from
 * the frame, never traced or copied from another program's art.
 *
 * Every outline is one closed path of cubic Bezier and straight segments, in the frame's own
 * coordinates: (0, 0) is its top-left corner and (width, height) its bottom-right, y down. Every
 * point AND every control point lies inside that rectangle, so the drawn curve (which stays inside
 * its control points' hull) does too. The nodes are the native editable path form
 * (`GraphicObjectData.pathNodes`, closed): a segment is a cubic when its start node has an
 * `outControl` or its end node an `inControl`, else a straight line, exactly as the art engine draws them.
 */

export interface BioshapePathNode {
  point: Point;
  inControl?: Point;
  outControl?: Point;
}

/** The types drawn as real shapes. Every other type stays a placeholder box. */
export const DRAWN_BIOSHAPE_TYPES = [
  "Immunoglobin", "Receptor", "1SubstrateEnzyme", "2SubstrateEnzyme", "GProteinAlpha", "GProteinBeta", "GProteinGamma", "Cloud"
] as const;

export type DrawnBioshapeType = typeof DRAWN_BIOSHAPE_TYPES[number];

export function isDrawnBioshapeType(name: string | undefined): name is DrawnBioshapeType {
  return (DRAWN_BIOSHAPE_TYPES as readonly string[]).includes(name ?? "");
}

export interface BioshapeOutlineOptions {
  width: number;
  height: number;
  /** Stem width of an antibody or receptor, in the frame's units; a sensible proportion when absent. */
  neckWidth?: number;
  /** Width of a receptor's or enzyme's binding pocket, in the frame's units; a sensible proportion when absent. */
  pocketWidth?: number;
  /** Mirror top to bottom (an axis-placed shape whose minor axis turns the other way). */
  mirrored?: boolean;
}

/** Control-point factor for a quarter ellipse drawn as one cubic. */
const KAPPA = 0.5522847498;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const usable = (value: number | undefined): value is number => value !== undefined && Number.isFinite(value) && value > 0;
const lerp = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const add = (a: Point, b: Point, scale = 1): Point => ({ x: a.x + b.x * scale, y: a.y + b.y * scale });

class OutlineBuilder {
  readonly nodes: BioshapePathNode[] = [];

  constructor(start: Point) {
    this.nodes.push({ point: start });
  }

  private get last(): BioshapePathNode {
    return this.nodes[this.nodes.length - 1];
  }

  line(to: Point): this {
    const from = this.last.point;
    if (Math.hypot(to.x - from.x, to.y - from.y) > 1e-9) this.nodes.push({ point: to });
    return this;
  }

  curve(c1: Point, c2: Point, to: Point): this {
    this.last.outControl = c1;
    this.nodes.push({ point: to, inControl: c2 });
    return this;
  }

  /** A quarter-ellipse turn from the current point to `to` around the corner `corner` they share. */
  corner(corner: Point, to: Point): this {
    const from = this.last.point;
    return this.curve(lerp(from, corner, KAPPA), lerp(to, corner, KAPPA), to);
  }

  /** A pocket cut down into a horizontal top edge: half an ellipse from (cx - halfWidth, y) through (cx, y + depth). */
  pocket(cx: number, y: number, halfWidth: number, depth: number): this {
    return this.line({ x: cx - halfWidth, y })
      .corner({ x: cx - halfWidth, y: y + depth }, { x: cx, y: y + depth })
      .corner({ x: cx + halfWidth, y: y + depth }, { x: cx + halfWidth, y });
  }

  /** Close back to the first node: a final node on the start point is merged into it. */
  close(): BioshapePathNode[] {
    const first = this.nodes[0];
    const last = this.last;
    if (this.nodes.length > 1 && Math.hypot(last.point.x - first.point.x, last.point.y - first.point.y) <= 1e-9) {
      this.nodes.pop();
      if (last.inControl) first.inControl = last.inControl;
    }
    return this.nodes;
  }
}

/** A rounded rectangle with elliptical corners, its top edge optionally carrying pockets (drawn left to right). */
function roundedBody(width: number, height: number, rx: number, ry: number, topEdge?: (builder: OutlineBuilder) => void): BioshapePathNode[] {
  const outline = new OutlineBuilder({ x: rx, y: 0 });
  topEdge?.(outline);
  return outline.line({ x: width - rx, y: 0 })
    .corner({ x: width, y: 0 }, { x: width, y: ry })
    .line({ x: width, y: height - ry })
    .corner({ x: width, y: height }, { x: width - rx, y: height })
    .line({ x: rx, y: height })
    .corner({ x: 0, y: height }, { x: 0, y: height - ry })
    .line({ x: 0, y: ry })
    .corner({ x: 0, y: 0 }, { x: rx, y: 0 })
    .close();
}

/** Where the lines a + s·u and b + t·v meet (u, v not parallel). */
function intersect(a: Point, u: Point, b: Point, v: Point): Point {
  const denominator = u.x * v.y - u.y * v.x;
  const s = ((b.x - a.x) * v.y - (b.y - a.y) * v.x) / denominator;
  return add(a, u, s);
}

/**
 * An antibody: a stem rising from the bottom centre that forks into two arms reaching for the top
 * corners, each arm and the stem with rounded ends.
 */
function immunoglobulin({ width: w, height: h, neckWidth }: BioshapeOutlineOptions): BioshapePathNode[] {
  const m = Math.min(w, h);
  // Half widths: the stem from NeckWidth, the arms as wide as the stem, both kept to what the frame can hold.
  const s = clamp(usable(neckWidth) ? neckWidth / 2 : 0.11 * w, 0.03 * w, Math.min(0.2 * w, 0.16 * m));
  const t = Math.min(s, 0.16 * m);
  const fork = { x: w / 2, y: 0.52 * h };
  // Each arm's end cap stays within a square of half side t·√2 around its tip, so this keeps it inside the frame.
  const inset = 1.45 * t;
  const tip = { x: inset, y: inset };
  const length = Math.hypot(tip.x - fork.x, tip.y - fork.y);
  const d = { x: (tip.x - fork.x) / length, y: (tip.y - fork.y) / length };
  const outer = { x: d.y, y: -d.x };
  const inner = { x: -d.y, y: d.x };
  const stemLeft = w / 2 - s;
  const armOuterFoot = intersect(add(tip, outer, t), d, { x: stemLeft, y: 0 }, { x: 0, y: 1 });
  const crotch = intersect(add(tip, inner, t), d, { x: w / 2, y: 0 }, { x: 0, y: 1 });
  const footRadius = Math.min(0.6 * s, 0.08 * h);
  const capOuter = add(tip, outer, t);
  const capEnd = add(tip, d, t);
  const capInner = add(tip, inner, t);
  const mirror = (point: Point): Point => ({ x: w - point.x, y: point.y });

  const left = {
    foot: armOuterFoot, capOuter, capEnd, capInner,
    cornerOuter: add(capOuter, d, t), cornerInner: add(capInner, d, t)
  };
  const outline = new OutlineBuilder({ x: stemLeft, y: h - footRadius })
    .line(left.foot)
    .line(left.capOuter)
    .corner(left.cornerOuter, left.capEnd)
    .corner(left.cornerInner, left.capInner)
    .line(crotch)
    .line(mirror(left.capInner))
    .corner(mirror(left.cornerInner), mirror(left.capEnd))
    .corner(mirror(left.cornerOuter), mirror(left.capOuter))
    .line(mirror(left.foot))
    .line({ x: w - stemLeft, y: h - footRadius })
    .corner({ x: w - stemLeft, y: h }, { x: w - stemLeft - footRadius, y: h })
    .line({ x: stemLeft + footRadius, y: h })
    .corner({ x: stemLeft, y: h }, { x: stemLeft, y: h - footRadius });
  return outline.close();
}

/**
 * A membrane receptor: a broad head with a rounded binding pocket open at the top, on a narrow
 * stem that runs to the bottom of the frame.
 */
function receptor({ width: w, height: h, neckWidth, pocketWidth }: BioshapeOutlineOptions): BioshapePathNode[] {
  const m = Math.min(w, h);
  const head = 0.42 * h;
  const rc = Math.min(0.18 * m, 0.45 * head, 0.2 * w);
  const n = clamp(usable(neckWidth) ? neckWidth / 2 : 0.12 * w, 0.04 * w, w / 2 - rc);
  const p = clamp(usable(pocketWidth) ? pocketWidth / 2 : 0.2 * w, 0.05 * w, 0.92 * (w / 2 - rc));
  const depth = Math.min(1.1 * p, 0.7 * head);
  const foot = Math.min(0.6 * n, 0.4 * (h - head));
  const outline = new OutlineBuilder({ x: rc, y: 0 })
    .pocket(w / 2, 0, p, depth)
    .line({ x: w - rc, y: 0 })
    .corner({ x: w, y: 0 }, { x: w, y: rc })
    .line({ x: w, y: head - rc })
    .corner({ x: w, y: head }, { x: w - rc, y: head })
    .line({ x: w / 2 + n, y: head })
    .line({ x: w / 2 + n, y: h - foot })
    .corner({ x: w / 2 + n, y: h }, { x: w / 2 + n - foot, y: h })
    .line({ x: w / 2 - n + foot, y: h })
    .corner({ x: w / 2 - n, y: h }, { x: w / 2 - n, y: h - foot })
    .line({ x: w / 2 - n, y: head })
    .line({ x: rc, y: head })
    .corner({ x: 0, y: head }, { x: 0, y: head - rc })
    .line({ x: 0, y: rc })
    .corner({ x: 0, y: 0 }, { x: rc, y: 0 });
  return outline.close();
}

/** An enzyme with one substrate pocket: a soft oval body with a rounded pocket in the middle of its top. */
function oneSubstrateEnzyme({ width: w, height: h, pocketWidth }: BioshapeOutlineOptions): BioshapePathNode[] {
  const rx = 0.3 * w, ry = 0.45 * h;
  const flat = w - 2 * rx;
  const q = clamp(usable(pocketWidth) ? pocketWidth / 2 : 0.16 * w, 0.03 * w, 0.42 * flat);
  const depth = Math.min(1.2 * q, 0.5 * h);
  return roundedBody(w, h, rx, ry, outline => outline.pocket(w / 2, 0, q, depth));
}

/**
 * An enzyme with two substrate pockets side by side in its top: a rounded one on the left and a
 * pointed one on the right, so the two sites read as different.
 */
function twoSubstrateEnzyme({ width: w, height: h, pocketWidth }: BioshapeOutlineOptions): BioshapePathNode[] {
  const rx = 0.22 * w, ry = 0.42 * h;
  const flat = w - 2 * rx;
  const q = clamp(usable(pocketWidth) ? pocketWidth / 2 : 0.1 * w, 0.02 * w, 0.85 * flat / 4);
  const depth = Math.min(1.3 * q, 0.5 * h);
  const leftCentre = w / 2 - flat / 4, rightCentre = w / 2 + flat / 4;
  return roundedBody(w, h, rx, ry, outline => outline
    .pocket(leftCentre, 0, q, depth)
    .line({ x: rightCentre - q, y: 0 })
    .line({ x: rightCentre, y: depth })
    .line({ x: rightCentre + q, y: 0 }));
}

/** G protein alpha subunit: a bean, two lobes across the top with a shallow dip between them. */
function gProteinAlpha({ width: w, height: h }: BioshapeOutlineOptions): BioshapePathNode[] {
  const side = 0.55 * h, dip = 0.16 * h;
  const leftLobe = { x: 0.3 * w, y: 0 }, rightLobe = { x: 0.7 * w, y: 0 };
  const outline = new OutlineBuilder({ x: 0, y: side })
    .curve({ x: 0, y: side * (1 - KAPPA) }, { x: leftLobe.x * (1 - KAPPA), y: 0 }, leftLobe)
    .curve({ x: leftLobe.x + 0.08 * w, y: 0 }, { x: 0.42 * w, y: dip }, { x: 0.5 * w, y: dip })
    .curve({ x: 0.58 * w, y: dip }, { x: rightLobe.x - 0.08 * w, y: 0 }, rightLobe)
    .curve({ x: rightLobe.x + (w - rightLobe.x) * KAPPA, y: 0 }, { x: w, y: side * (1 - KAPPA) }, { x: w, y: side })
    .curve({ x: w, y: side + (h - side) * KAPPA }, { x: w / 2 + (w / 2) * KAPPA, y: h }, { x: w / 2, y: h })
    .curve({ x: w / 2 - (w / 2) * KAPPA, y: h }, { x: 0, y: side + (h - side) * KAPPA }, { x: 0, y: side });
  return outline.close();
}

/** G protein beta subunit: a bowl, flat across the top with softened corners and a round bottom. */
function gProteinBeta({ width: w, height: h }: BioshapeOutlineOptions): BioshapePathNode[] {
  const rc = 0.15 * Math.min(w, h);
  const shoulder = 0.4 * h;
  const outline = new OutlineBuilder({ x: rc, y: 0 })
    .line({ x: w - rc, y: 0 })
    .corner({ x: w, y: 0 }, { x: w, y: rc })
    .line({ x: w, y: shoulder })
    .corner({ x: w, y: h }, { x: w / 2, y: h })
    .corner({ x: 0, y: h }, { x: 0, y: shoulder })
    .line({ x: 0, y: rc })
    .corner({ x: 0, y: 0 }, { x: rc, y: 0 });
  return outline.close();
}

/** G protein gamma subunit: a slender capsule along the frame's longer side. */
function gProteinGamma({ width: w, height: h }: BioshapeOutlineOptions): BioshapePathNode[] {
  const radius = Math.min(w, h) / 2;
  return roundedBody(w, h, radius, radius);
}

/**
 * A cloud: round puffs around an ellipse. The puffs meet in notches on an inner ellipse; each puff's
 * control points sit on the frame's own ellipse, just inside the puff's own span, so it swells
 * outward (never looping back past its ends) and stays inside the frame. More puffs on a longer outline.
 */
function cloud({ width: w, height: h }: BioshapeOutlineOptions): BioshapePathNode[] {
  const centre = { x: w / 2, y: h / 2 };
  const a = w / 2, b = h / 2;
  const perimeter = Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b)));
  const count = clamp(Math.round(perimeter / (0.5 * Math.min(w, h) + 1e-9)), 7, 16);
  const step = 2 * Math.PI / count;
  const start = -Math.PI / 2;
  const inner = 0.7;
  const onEllipse = (angle: number, scale: number): Point => ({ x: centre.x + a * scale * Math.cos(angle), y: centre.y + b * scale * Math.sin(angle) });
  const outline = new OutlineBuilder(onEllipse(start, inner));
  for (let index = 0; index < count; index += 1) {
    const from = start + index * step;
    const to = from + step;
    outline.curve(onEllipse(from + 0.08 * step, 1), onEllipse(to - 0.08 * step, 1), index === count - 1 ? onEllipse(start, inner) : onEllipse(to, inner));
  }
  return outline.close();
}

const builders: Readonly<Record<DrawnBioshapeType, (options: BioshapeOutlineOptions) => BioshapePathNode[]>> = {
  Immunoglobin: immunoglobulin,
  Receptor: receptor,
  "1SubstrateEnzyme": oneSubstrateEnzyme,
  "2SubstrateEnzyme": twoSubstrateEnzyme,
  GProteinAlpha: gProteinAlpha,
  GProteinBeta: gProteinBeta,
  GProteinGamma: gProteinGamma,
  Cloud: cloud
};

/**
 * The closed outline of a drawn type in a `width` x `height` frame (frame-local coordinates).
 * Width and height below 1 are taken as 1.
 */
export function bioshapeOutline(type: DrawnBioshapeType, options: BioshapeOutlineOptions): BioshapePathNode[] {
  const width = Math.max(1, Number.isFinite(options.width) ? options.width : 1);
  const height = Math.max(1, Number.isFinite(options.height) ? options.height : 1);
  const nodes = builders[type]({ ...options, width, height });
  if (!options.mirrored) return nodes;
  const flip = (point: Point): Point => ({ x: point.x, y: height - point.y });
  return nodes.map(node => ({
    point: flip(node.point),
    ...(node.inControl ? { inControl: flip(node.inControl) } : {}),
    ...(node.outControl ? { outControl: flip(node.outControl) } : {})
  }));
}

/** The nodes moved by `offset` (frame-local to page coordinates). */
export function translateBioshapeNodes(nodes: readonly BioshapePathNode[], offset: Point): BioshapePathNode[] {
  const move = (point: Point): Point => ({ x: point.x + offset.x, y: point.y + offset.y });
  return nodes.map(node => ({
    point: move(node.point),
    ...(node.inControl ? { inControl: move(node.inControl) } : {}),
    ...(node.outControl ? { outControl: move(node.outControl) } : {})
  }));
}
