import type { Point } from "@chemdraft/chem-core";

/**
 * Outlines for the bioshape types ChemDraft draws. ChemDraft's own geometry: each shape is built
 * here from simple parts (straight edges, quarter-ellipse corners, half-ellipse pockets) sized from
 * the frame, never traced or copied from another program's art.
 *
 * Every outline is ONE closed path of cubic Bezier and straight segments, in the frame's own
 * coordinates: (0, 0) is its top-left corner and (width, height) its bottom-right, y down. Every
 * point AND every control point lies inside that rectangle, so the drawn curve (which stays inside
 * its control points' hull) does too. The nodes are the native editable path form
 * (`GraphicObjectData.pathNodes`, closed): a segment is a cubic when its start node has an
 * `outControl` or its end node an `inControl`, else a straight line, exactly as the art engine draws them.
 *
 * One outline, never several: `pathNodes` is a single node list with one `pathClosed` flag, so a graphic
 * holds exactly one subpath. A shape a drawing would make of separate pieces (a channel's subunits, a
 * membrane's lipids, DNA's two strands) is drawn as one outline that joins them: subunits share a gate,
 * lipids share the membrane's midplane, and DNA's strands are joined at both ends.
 *
 * Long shapes are bounded: a membrane draws at most `MEMBRANE_MAX_ELEMENTS` lipids per leaflet and DNA at
 * most `DNA_MAX_TURNS` turns (past that the elements widen instead of multiplying), so no outline has more
 * than `BIOSHAPE_MAX_OUTLINE_NODES` nodes. Each drawn bioshape stores its nodes twice (the path, and the
 * nodes as imported, from which export tells an edited outline from a moved one), in every saved document.
 */

export interface BioshapePathNode {
  point: Point;
  inControl?: Point;
  outControl?: Point;
}

/** The types drawn as real shapes. Every other type stays a placeholder box. */
export const DRAWN_BIOSHAPE_TYPES = [
  "Immunoglobin", "Receptor", "1SubstrateEnzyme", "2SubstrateEnzyme", "GProteinAlpha", "GProteinBeta", "GProteinGamma", "Cloud",
  "IonChannel", "MembraneLine", "DNA"
] as const;

/** Most lipids a membrane draws per leaflet: a longer membrane gets wider lipids, not more of them. */
export const MEMBRANE_MAX_ELEMENTS = 32;

/** Most helical turns DNA draws: a longer strand gets longer turns, not more of them. */
export const DNA_MAX_TURNS = 16;

/**
 * No drawn outline has more nodes than this, however long its frame: a membrane at its cap has
 * 16 x 32 - 4 = 508, DNA at its cap 2 x 129 strand nodes plus 2 per rung, at most 512.
 */
export const BIOSHAPE_MAX_OUTLINE_NODES = 520;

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
  /** Width of an ion channel's pore, in the frame's units; a sensible proportion when absent. */
  poreWidth?: number;
  /** Spacing of a membrane's lipids along its length, in the frame's units; a sensible proportion when absent. */
  elementSize?: number;
  /** Length of one full helical turn of DNA, in the frame's units; a sensible proportion when absent. */
  waveLength?: number;
  /** How far DNA's second strand is shifted along the axis from the first, in the frame's units (0 allowed). */
  waveOffset?: number;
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

/**
 * An ion channel spanning a membrane from top to bottom: two columns of subunits on either side of a
 * central pore. The pore opens at the top and the bottom with rounded ends and narrows to a closed gate
 * across the middle, where the two sides meet; a shallow groove across the top and bottom of each column
 * splits it into two subunits, four in all.
 */
function ionChannel({ width: w, height: h, poreWidth }: BioshapeOutlineOptions): BioshapePathNode[] {
  const g = clamp(usable(poreWidth) ? poreWidth / 2 : 0.08 * w, 0.02 * w, 0.2 * w);
  const column = w / 2 - g;
  const gate = 0.08 * h;
  const gateTop = h / 2 - gate, gateBottom = h / 2 + gate;
  const rc = Math.min(0.25 * column, 0.15 * h);
  const ri = Math.min(0.2 * column, 0.1 * h);
  const mouth = Math.min(g, 0.5 * (gateTop - ri));
  // The groove that splits a column in two. It always fits the column's flat edge: the pore is at most
  // 0.4 of the width, so a column is at least 0.3 of it, and the groove (at most 0.12 of the column each
  // side of its middle) stays clear of the outer corner (at most 0.25 of it) and the pore's (at most 0.2).
  // The gate's top is 0.42 of the height and the pore's corner at most 0.1 of it, so the depth is positive.
  const grooveHalf = Math.min(0.12 * column, 0.25 * h);
  const grooveDepth = Math.min(0.06 * h, 0.3 * (gateTop - ri));
  const topGroove = (outline: OutlineBuilder, cx: number) => outline.pocket(cx, 0, grooveHalf, grooveDepth);
  const bottomGroove = (outline: OutlineBuilder, cx: number) => outline.line({ x: cx + grooveHalf, y: h })
    .corner({ x: cx + grooveHalf, y: h - grooveDepth }, { x: cx, y: h - grooveDepth })
    .corner({ x: cx - grooveHalf, y: h - grooveDepth }, { x: cx - grooveHalf, y: h });
  const left = column / 2, right = w - column / 2, poreLeft = column, poreRight = w - column;
  const outline = new OutlineBuilder({ x: rc, y: 0 });
  topGroove(outline, left)
    .line({ x: poreLeft - ri, y: 0 })
    .corner({ x: poreLeft, y: 0 }, { x: poreLeft, y: ri })
    .line({ x: poreLeft, y: gateTop - mouth })
    .corner({ x: poreLeft, y: gateTop }, { x: w / 2, y: gateTop })
    .corner({ x: poreRight, y: gateTop }, { x: poreRight, y: gateTop - mouth })
    .line({ x: poreRight, y: ri })
    .corner({ x: poreRight, y: 0 }, { x: poreRight + ri, y: 0 });
  topGroove(outline, right)
    .line({ x: w - rc, y: 0 })
    .corner({ x: w, y: 0 }, { x: w, y: rc })
    .line({ x: w, y: h - rc })
    .corner({ x: w, y: h }, { x: w - rc, y: h });
  bottomGroove(outline, right)
    .line({ x: poreRight + ri, y: h })
    .corner({ x: poreRight, y: h }, { x: poreRight, y: h - ri })
    .line({ x: poreRight, y: gateBottom + mouth })
    .corner({ x: poreRight, y: gateBottom }, { x: w / 2, y: gateBottom })
    .corner({ x: poreLeft, y: gateBottom }, { x: poreLeft, y: gateBottom + mouth })
    .line({ x: poreLeft, y: h - ri })
    .corner({ x: poreLeft, y: h }, { x: poreLeft - ri, y: h });
  bottomGroove(outline, left)
    .line({ x: rc, y: h })
    .corner({ x: 0, y: h }, { x: 0, y: h - rc })
    .line({ x: 0, y: rc })
    .corner({ x: 0, y: 0 }, { x: rc, y: 0 });
  return outline.close();
}

/**
 * How far apart (a fraction of the longer side, and at least `NEAR_SQUARE_MIN` frame units) the sides
 * of a near-square frame may be and still count as square for `runsAlongWidth`. Far above what writing
 * a coordinate to CDXML (four decimals) or CDX (1/65536 point) or moving it can change.
 */
const NEAR_SQUARE_TOLERANCE = 1e-3;
const NEAR_SQUARE_MIN = 0.01;

/**
 * Whether a shape drawn along its frame's longer side runs along the width. A near-square frame
 * (sides within `NEAR_SQUARE_TOLERANCE` of each other) runs along the width, so a move, a CDXML write or
 * a CDX fixed-point round trip, which can change a side by a rounding error, never turns it by 90 degrees.
 */
export function runsAlongWidth(width: number, height: number): boolean {
  return width >= height - Math.max(NEAR_SQUARE_TOLERANCE * Math.max(width, height), NEAR_SQUARE_MIN);
}

/**
 * Build a shape that runs along its frame's longer side (`runsAlongWidth`): `build` draws it in a
 * `long` x `short` frame, and a frame taller than wide gets it turned onto its height (x and y swapped).
 * A near-square frame's `long` side may be a rounding error shorter than its `short` one.
 */
function alongLongerSide(width: number, height: number, build: (long: number, short: number) => BioshapePathNode[]): BioshapePathNode[] {
  if (runsAlongWidth(width, height)) return build(width, height);
  const swap = (point: Point): Point => ({ x: point.y, y: point.x });
  return build(height, width).map(node => ({
    point: swap(node.point),
    ...(node.inControl ? { inControl: swap(node.inControl) } : {}),
    ...(node.outControl ? { outControl: swap(node.outControl) } : {})
  }));
}

/** An open run of nodes traversed backwards and flipped top to bottom in a frame `height` high. */
function reversedMirror(nodes: readonly BioshapePathNode[], height: number): BioshapePathNode[] {
  const flip = (point: Point): Point => ({ x: point.x, y: height - point.y });
  return [...nodes].reverse().map(node => ({
    point: flip(node.point),
    ...(node.outControl ? { inControl: flip(node.outControl) } : {}),
    ...(node.inControl ? { outControl: flip(node.inControl) } : {})
  }));
}

/**
 * A lipid bilayer along the frame's longer side: two leaflets of lipids, heads outward, each lipid a
 * round head on a tail. Neighbouring heads nearly touch while the tails between them are parted by
 * slots that stop short of the midplane, so both leaflets hang on one thin central band and the whole
 * membrane is one outline. The lipids are `elementSize` apart (about a fifth of the membrane's
 * thickness when absent), at most `MEMBRANE_MAX_ELEMENTS` per leaflet.
 */
function membraneLine({ width, height, elementSize }: BioshapeOutlineOptions): BioshapePathNode[] {
  return alongLongerSide(width, height, (length, thickness) => {
    const leaflet = thickness / 2;
    const natural = usable(elementSize) ? elementSize : 0.42 * leaflet;
    const count = clamp(Math.round(length / natural), 1, MEMBRANE_MAX_ELEMENTS);
    const pitch = length / count;
    const rx = 0.46 * pitch, ry = Math.min(rx, 0.25 * leaflet);
    const tail = 0.5 * rx;
    // A head is an ellipse centred (cx, ry); its tail leaves it where the ellipse is `tail` from its centre line, 60 degrees below the horizontal.
    const neckAngle = Math.acos(tail / rx);
    const neck = ry + ry * Math.sin(neckAngle);
    const slotBottom = leaflet - 0.12 * leaflet;
    const slotHalf = pitch / 2 - tail;
    const slotRound = Math.min(slotHalf, 0.5 * (slotBottom - neck));
    const onHead = (cx: number, angle: number): Point => ({ x: cx + rx * Math.cos(angle), y: ry + ry * Math.sin(angle) });
    const tangent = (angle: number): Point => ({ x: -rx * Math.sin(angle), y: ry * Math.cos(angle) });
    const first = pitch / 2;
    const top = new OutlineBuilder({ x: first - tail, y: leaflet });
    for (let index = 0; index < count; index += 1) {
      const cx = first + index * pitch;
      top.line(onHead(cx, Math.PI - neckAngle));
      // Over the head, in arcs of at most a quarter turn, each control point inside the head's own box.
      const stops = [Math.PI - neckAngle, Math.PI, 1.5 * Math.PI, 2 * Math.PI, 2 * Math.PI + neckAngle];
      for (let arc = 0; arc + 1 < stops.length; arc += 1) {
        const from = stops[arc], to = stops[arc + 1];
        const k = 4 / 3 * Math.tan((to - from) / 4);
        top.curve(add(onHead(cx, from), tangent(from), k), add(onHead(cx, to), tangent(to), -k), onHead(cx, to));
      }
      if (index + 1 < count) {
        top.line({ x: cx + tail, y: slotBottom - slotRound })
          .corner({ x: cx + tail, y: slotBottom }, { x: cx + pitch / 2, y: slotBottom })
          .corner({ x: cx + pitch - tail, y: slotBottom }, { x: cx + pitch - tail, y: slotBottom - slotRound });
      } else top.line({ x: cx + tail, y: leaflet });
    }
    // The lower leaflet is the upper one flipped, traversed back; its two ends are the upper leaflet's.
    const bottom = reversedMirror(top.nodes, thickness).slice(1, -1);
    return [...top.nodes, ...bottom];
  });
}

/**
 * A DNA double helix along the frame's longer side: two strands winding about the axis, crossing each
 * other twice a turn, with base-pair rungs between them where they stand well apart. One outline: the
 * first strand runs left to right, a bar at the right end joins it to the second, which runs back, and
 * the closing segment is the bar at the left end. Rungs are drawn out and back along the same line, so
 * they enclose nothing. The strands cross, so the outline does too; under either fill rule every region
 * between the strands is filled. A turn is `waveLength` long (twice the helix's width when absent), at
 * least one turn and at most `DNA_MAX_TURNS` turns; the second strand is shifted `waveOffset` along the
 * axis (a fifth of a turn when absent), never near half a turn, which parts the grooves into wide and
 * narrow (`dnaDrawingParameters`).
 */
function dna({ width, height, waveLength, waveOffset }: BioshapeOutlineOptions): BioshapePathNode[] {
  return alongLongerSide(width, height, (length, thickness) => {
    const middle = thickness / 2;
    // Each strand is drawn as Hermite cubics an eighth of a turn or less long, whose control points
    // reach at most 3.4% past the wave's crest, so 0.48 keeps them inside the frame.
    const amplitude = 0.48 * thickness;
    const { turn, shift } = dnaDrawingParameters(length, thickness, waveLength, waveOffset);
    const steps = clamp(Math.ceil(8 * length / turn - 1e-9), 2, 8 * DNA_MAX_TURNS);
    const step = length / steps;
    const k = 2 * Math.PI / turn;
    const strandA = (x: number) => ({ y: middle + amplitude * Math.cos(k * x), slope: -amplitude * k * Math.sin(k * x) });
    const strandB = (x: number) => ({ y: middle - amplitude * Math.cos(k * (x - shift)), slope: amplitude * k * Math.sin(k * (x - shift)) });
    const xs = Array.from({ length: steps + 1 }, (_, index) => index === steps ? length : index * step);
    const strand = (wave: typeof strandA, outline: OutlineBuilder, order: readonly number[], rungs: boolean) => {
      for (let index = 1; index < order.length; index += 1) {
        const x0 = order[index - 1], x1 = order[index];
        const a = wave(x0), b = wave(x1), third = (x1 - x0) / 3;
        outline.curve({ x: x0 + third, y: a.y + a.slope * third }, { x: x1 - third, y: b.y - b.slope * third }, { x: x1, y: b.y });
        // A rung where the strands stand at least 0.7 amplitude apart, but not at the ends, which have their bars.
        if (!rungs || index + 1 === order.length) continue;
        const other = strandB(x1).y;
        if (Math.abs(other - b.y) >= 0.7 * amplitude) outline.line({ x: x1, y: other }).line({ x: x1, y: b.y });
      }
      return outline;
    };
    const outline = new OutlineBuilder({ x: 0, y: strandA(0).y });
    strand(strandA, outline, xs, true).line({ x: length, y: strandB(length).y });
    strand(strandB, outline, [...xs].reverse(), false);
    return outline.close();
  });
}

/** How far from half a turn (as a fraction of a turn) DNA's second strand is kept: at half a turn the strands coincide. */
const DNA_MIN_OFFSET_FROM_HALF_TURN = 0.2;

export interface DnaDrawingParameters {
  /** The length of a turn as drawn, in the frame's units: at most the helix's length, at least 1/DNA_MAX_TURNS of it. */
  turn: number;
  /** How far the second strand is shifted as drawn, in the frame's units, in [0, turn). */
  shift: number;
  /** The given wave length was longer than the helix, and is drawn as one turn along it. */
  waveLengthShortened: boolean;
  /** The given offset (as a fraction of the given turn) when it was too near half a turn and was moved away from it. */
  offsetMovedFrom?: number;
}

/**
 * The turn and strand shift DNA is drawn with, in a `length` x `thickness` frame (frame units). A turn
 * is `waveLength` (twice the thickness when absent), kept between 1/DNA_MAX_TURNS of the length and the
 * whole length, so the helix always shows at least one full turn and never a nearly solid band. The
 * second strand is shifted by the same fraction of a turn `waveOffset` is of `waveLength` (a fifth of a
 * turn when absent), kept at least `DNA_MIN_OFFSET_FROM_HALF_TURN` of a turn away from half a turn,
 * where both strands would lie on each other. Only the drawing uses these: the file's attributes are
 * written back as they were.
 */
export function dnaDrawingParameters(length: number, thickness: number, waveLength?: number, waveOffset?: number): DnaDrawingParameters {
  const natural = usable(waveLength) ? waveLength : 2 * thickness;
  const turn = Math.max(Math.min(natural, length), length / DNA_MAX_TURNS);
  const waveLengthShortened = usable(waveLength) && waveLength > length;
  const given = waveOffset !== undefined && Number.isFinite(waveOffset) && waveOffset >= 0;
  const fraction = given ? (waveOffset % natural) / natural : 0.2;
  const nearHalf = Math.abs(fraction - 0.5) < DNA_MIN_OFFSET_FROM_HALF_TURN;
  const drawn = nearHalf ? (fraction <= 0.5 ? 0.5 - DNA_MIN_OFFSET_FROM_HALF_TURN : 0.5 + DNA_MIN_OFFSET_FROM_HALF_TURN) : fraction;
  return { turn, shift: drawn * turn, waveLengthShortened, ...(nearHalf ? { offsetMovedFrom: fraction } : {}) };
}

const builders: Readonly<Record<DrawnBioshapeType, (options: BioshapeOutlineOptions) => BioshapePathNode[]>> = {
  Immunoglobin: immunoglobulin,
  Receptor: receptor,
  "1SubstrateEnzyme": oneSubstrateEnzyme,
  "2SubstrateEnzyme": twoSubstrateEnzyme,
  GProteinAlpha: gProteinAlpha,
  GProteinBeta: gProteinBeta,
  GProteinGamma: gProteinGamma,
  Cloud: cloud,
  IonChannel: ionChannel,
  MembraneLine: membraneLine,
  DNA: dna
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
