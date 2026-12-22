import { depictSmiles2D } from "@chemdraft/ocl-adapter";
import { annotationBondLines, estimateAnnotationTextWidth, layoutAtomAnnotationLabels, routeAtomAnnotationLeaders, type AnnotationLabelBox } from "@chemdraft/layout-engine";
import { describe, expect, it } from "vitest";
// Internal to the router module, deliberately not in the package index: the counted-work report.
import { ANNOTATION_LEADER_WORK_LIMITS, routeAtomAnnotationLeadersMeasured } from "../../../../packages/layout-engine/src/annotationLeaders";

type RouterInput = Parameters<typeof routeAtomAnnotationLeaders>[0];
const LIMITS = ANNOTATION_LEADER_WORK_LIMITS;

/** Route as the panel does, and prove the work limit never shaped this drawing: no label reached
 * it, and the costliest label stays at under a quarter of the per-label share. */
function route(input: RouterInput) {
  const measured = routeAtomAnnotationLeadersMeasured(input);
  expect(measured.limited.some(Boolean), "work limit reached on an ordinary drawing").toBe(false);
  expect(Math.max(0, ...measured.work)).toBeLessThan(LIMITS.perLabel / 4);
  const leaders = routeAtomAnnotationLeaders(input);
  expect(leaders).toEqual(measured.leaders);
  return leaders;
}

interface Point { x: number; y: number }
function visible(points: Point[]) {
  expect(points.length).toBeGreaterThanOrEqual(2);
  expect(points.every(p => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true);
  expect(new Set(points.map(p => `${p.x},${p.y}`)).size).toBeGreaterThanOrEqual(2);
}

// Independently test closed segment intersections, including collinear overlap.
function intersects(a: Point, b: Point, c: Point, d: Point): boolean {
  const cross = (p: Point, q: Point, r: Point) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  if (Math.max(a.x, b.x) < Math.min(c.x, d.x) - 1e-8 || Math.max(c.x, d.x) < Math.min(a.x, b.x) - 1e-8 ||
      Math.max(a.y, b.y) < Math.min(c.y, d.y) - 1e-8 || Math.max(c.y, d.y) < Math.min(a.y, b.y) - 1e-8) return false;
  return cross(a, b, c) * cross(a, b, d) <= 1e-8 && cross(c, d, a) * cross(c, d, b) <= 1e-8;
}

function boxCorners(box: AnnotationLabelBox): Point[] {
  return [{ x: box.x, y: box.y }, { x: box.x + box.width, y: box.y },
    { x: box.x + box.width, y: box.y + box.height }, { x: box.x, y: box.y + box.height }];
}

function insideRing(point: Point, ring: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a.y > point.y) !== (b.y > point.y) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

// Independent cycle oracle: shortest path after removing each bond, rather than the layout's
// planar face traversal. Covers both constituent rings of the fused naphthalene depiction.
function ringsOf(atoms: (Point & { index: number })[], bonds: { from: number; to: number }[]): Point[][] {
  const byIndex = new Map(atoms.map(atom => [atom.index, atom]));
  return bonds.flatMap(removed => {
    const paths = [[removed.from]], visited = new Set([removed.from]);
    for (const path of paths) {
      const last = path[path.length - 1];
      for (const bond of bonds) {
        if (bond === removed) continue;
        const next = bond.from === last ? bond.to : bond.to === last ? bond.from : undefined;
        if (next === undefined || visited.has(next)) continue;
        if (next === removed.to) return [[...path, next].map(index => byIndex.get(index)!)];
        visited.add(next);
        paths.push([...path, next]);
      }
    }
    return [];
  });
}


// Synthetic, public-safe crowded figure: a metal center carrying four phenyl rings that overlap
// in projection, with 13C labels. Geometry for layout only; the shifts are not predictions.
const CROWDED_ATOMS: [number, number, string][] = [
  [0, 0, "Pt"], [-17, -12, "P"], [17, -12, "P"], [-10, -30, "C"],
  [10, -30, "C"], [-14, 14, "Cl"], [14, 14, "N"], [24.5732, -45.4459, "C"],
  [14, 31, "C"], [30, 24, "C"], [-35.9574, -6.2887, "C"], [-50.382, -19.8502, "C"],
  [-69.3394, -14.1389, "C"], [-73.8721, 5.1338, "C"], [-59.4474, 18.6953, "C"], [-40.4901, 12.984, "C"],
  [-30.4415, -26.537, "C"], [-24.5732, -45.4459, "C"], [-38.0148, -59.9829, "C"], [-57.3246, -55.6111, "C"],
  [-63.1929, -36.7022, "C"], [-49.7514, -22.1652, "C"], [35.9574, -6.2887, "C"], [40.4901, 12.984, "C"],
  [59.4474, 18.6953, "C"], [73.8721, 5.1338, "C"], [69.3394, -14.1389, "C"], [50.382, -19.8502, "C"],
  [30.4415, -26.537, "C"], [49.7514, -22.1652, "C"], [63.1929, -36.7022, "C"], [57.3246, -55.6111, "C"],
  [38.0148, -59.9829, "C"], [28, 8, "H"]
];
const CROWDED_BONDS: [number, number, number][] = [
  [1, 0, 1], [2, 0, 1], [1, 3, 1], [3, 4, 1], [4, 2, 1], [0, 5, 1], [6, 0, 1], [6, 33, 1],
  [6, 8, 1], [6, 9, 1], [1, 10, 1], [10, 11, 2], [11, 12, 1], [12, 13, 2], [13, 14, 1], [14, 15, 2],
  [15, 10, 1], [1, 16, 1], [16, 17, 2], [17, 18, 1], [18, 19, 2], [19, 20, 1], [20, 21, 2], [21, 16, 1],
  [2, 22, 1], [22, 23, 2], [23, 24, 1], [24, 25, 2], [25, 26, 1], [26, 27, 2], [27, 22, 1], [2, 28, 1],
  [28, 29, 2], [29, 30, 1], [30, 31, 2], [31, 32, 1], [32, 7, 2], [7, 28, 1]
];
const CROWDED_PEAKS: { ppm: number; atomIndices: number[] }[] = [
  { ppm: 125, atomIndices: [7, 11, 15, 17, 21, 23, 27, 29] },
  { ppm: 30.51, atomIndices: [8, 9] },
  { ppm: 128.3, atomIndices: [12, 14, 18, 20, 24, 26, 30, 32] },
  { ppm: 128.15, atomIndices: [13, 19, 25, 31] }
];
// STRUCT_W and STRUCT_H in LinkedFigureView.tsx.
const STRUCT_W = 340, STRUCT_H = 260;

/** Router input built as layoutStructure in LinkedFigureView.tsx builds it. `copies` places
 * further copies of the figure side by side, for a larger crowded drawing. */
function crowdedFigure(copies = 1) {
  const n = CROWDED_ATOMS.length;
  const atoms = Array.from({ length: copies }, (_, copy) =>
    CROWDED_ATOMS.map(([x, y, element], i) => ({ index: copy * n + i, x: x + copy * 160, y, element }))).flat();
  const bonds = Array.from({ length: copies }, (_, copy) =>
    CROWDED_BONDS.map(([from, to, order]) => ({ from: copy * n + from, to: copy * n + to, order }))).flat();
  const peaks = Array.from({ length: copies }, (_, copy) =>
    CROWDED_PEAKS.map(peak => ({ ...peak, atomIndices: peak.atomIndices.map(index => copy * n + index) }))).flat();
  // Each atom of a peak gets that peak's ppm with two decimals; several peaks join with " / ".
  const shifts = new Map<number, string[]>();
  for (const peak of peaks) for (const index of peak.atomIndices) shifts.set(index, [...(shifts.get(index) ?? []), peak.ppm.toFixed(2)]);
  const placement = layoutAtomAnnotationLabels({
    atoms: atoms.map(atom => ({ ...atom, annotation: shifts.get(atom.index)?.join(" / ") })),
    bonds, width: STRUCT_W, height: STRUCT_H
  });
  const byIndex = new Map(placement.atoms.map(atom => [atom.index, atom]));
  const bondLines = bonds.flatMap(bond => {
    const a = byIndex.get(bond.from), b = byIndex.get(bond.to);
    return a && b ? annotationBondLines({ x: a.x, y: a.y }, { x: b.x, y: b.y }, bond.order, placement.fitScale) : [];
  });
  return { placement, byIndex, input: { ...placement, bonds, bondLines } };
}

function edgeDistance(label: AnnotationLabelBox, point: Point): number {
  return Math.min(...boxCorners(label).map((a, i, corners) => {
    const b = corners[(i + 1) % 4];
    const t = Math.max(0, Math.min(1, ((point.x - a.x) * (b.x - a.x) + (point.y - a.y) * (b.y - a.y)) /
      ((b.x - a.x) ** 2 + (b.y - a.y) ** 2)));
    return Math.hypot(point.x - a.x - t * (b.x - a.x), point.y - a.y - t * (b.y - a.y));
  }));
}

const boxesOverlap = (a: AnnotationLabelBox, b: AnnotationLabelBox) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** Independent check of a straight leader against bond strokes and axes, ignoring only the tiny
 * part beneath strokes incident at the leader's own atom. */
function straightCrossesBonds(input: RouterInput, a: Point, b: Point): boolean {
  const byIndex = new Map(input.atoms.map(atom => [atom.index, atom]));
  const from = { x: a.x + (b.x - a.x) * 1e-5, y: a.y + (b.y - a.y) * 1e-5 };
  if (input.bonds.some(bond => intersects(from, b, byIndex.get(bond.from)!, byIndex.get(bond.to)!))) return true;
  return input.bondLines.some(line => {
    let start = a;
    if (Math.min(Math.hypot(line.x1 - a.x, line.y1 - a.y), Math.hypot(line.x2 - a.x, line.y2 - a.y)) <= 4 * input.fitScale) {
      const fraction = Math.min(0.9, 4 * input.fitScale / Math.hypot(b.x - a.x, b.y - a.y));
      start = { x: a.x + (b.x - a.x) * fraction, y: a.y + (b.y - a.y) * fraction };
    }
    return intersects(start, b, { x: line.x1, y: line.y1 }, { x: line.x2, y: line.y2 });
  });
}

/** Every label keeps its atom, size and order, gets one finite leader from its own atom to its own
 * label edge, and no two final label boxes overlap. */
function expectCompleteRouting(input: RouterInput, leaders: ReturnType<typeof routeAtomAnnotationLeaders>) {
  expect(leaders.map(leader => leader.index)).toEqual(input.labels.map(label => label.index));
  const byIndex = new Map(input.atoms.map(atom => [atom.index, atom]));
  leaders.forEach((leader, i) => {
    visible(leader.points);
    const atom = byIndex.get(leader.index)!;
    expect(leader.points[0]).toEqual({ x: atom.x, y: atom.y });
    expect([leader.label.width, leader.label.height]).toEqual([input.labels[i].width, input.labels[i].height]);
    expect([leader.label.x, leader.label.y].every(Number.isFinite)).toBe(true);
    expect(edgeDistance(leader.label, leader.points[leader.points.length - 1]), `atom ${leader.index}: leader must end on its label`)
      .toBeLessThan(1e-6);
    for (const other of leaders.slice(i + 1)) {
      expect(boxesOverlap(leader.label, other.label), `labels ${leader.index} and ${other.index} overlap`).toBe(false);
    }
  });
}

describe("spectrum structure leaders", () => {
  it.each([
    { name: "toluene", smiles: "Cc1ccccc1", annotations: [21.40, 142.14, 128.54, 129.01, 125.60, 128.54, 129.01] },
    { name: "naphthalene", smiles: "c1ccc2ccccc2c1", annotations: [127.70, 126.43, 125.61, 132.73, 127.70, 126.43, 125.61, 127.70, 132.73, 126.43] }
  ].flatMap(molecule => [1, 2].flatMap(size => [1, -1].map(mirror => ({ ...molecule, size, mirror })))))(
    "connects $name labels to their actual edges outside every ring at panel scale $size (y scale $mirror)", ({ smiles, annotations, size, mirror }) => {
      const depiction = depictSmiles2D(smiles);
      // Display regressions using the reported shift strings; these tests do not predict shifts.
      const atoms = depiction.atoms.map((atom, index) => ({ ...atom, y: atom.y * mirror, index, annotation: annotations[index].toFixed(2) }));
      const bonds = depiction.bonds.map(bond => ({ ...bond, order: bond.order === "double" ? 2 : 1 }));
      const placement = layoutAtomAnnotationLabels({ atoms, bonds, width: 340 * size, height: 260 * size });
      const byIndex = new Map(placement.atoms.map(atom => [atom.index, atom]));
      const bondLines = bonds.flatMap(bond => annotationBondLines(byIndex.get(bond.from)!, byIndex.get(bond.to)!, bond.order, placement.fitScale));
      const rings = ringsOf(placement.atoms, bonds);
      const leaders = route({ ...placement, bonds, bondLines });
      for (const leader of leaders) {
        const { label, points } = leader;
        const end = points[points.length - 1];
        const edgeDistance = Math.min(...boxCorners(label).map((a, i, corners) => {
          const b = corners[(i + 1) % 4];
          const t = Math.max(0, Math.min(1, ((end.x - a.x) * (b.x - a.x) + (end.y - a.y) * (b.y - a.y)) /
            ((b.x - a.x) ** 2 + (b.y - a.y) ** 2)));
          return Math.hypot(end.x - a.x - t * (b.x - a.x), end.y - a.y - t * (b.y - a.y));
        }));
        expect(edgeDistance, `atom ${leader.index}: leader must reach the label edge`).toBeLessThan(1e-6);
        expect(points[0]).toEqual(expect.objectContaining({ x: byIndex.get(leader.index)!.x, y: byIndex.get(leader.index)!.y }));
        const atom = byIndex.get(leader.index)!;
        const nearest = { x: Math.max(label.x, Math.min(label.x + label.width, atom.x)),
          y: Math.max(label.y, Math.min(label.y + label.height, atom.y)) };
        expect(Math.hypot(nearest.x - atom.x, nearest.y - atom.y), `label ${leader.index} needlessly distant`)
          .toBeLessThan(45 * placement.fitScale);
        for (const ring of rings) {
          for (const point of [...boxCorners(label), { x: label.x + label.width / 2, y: label.y + label.height / 2 }]) {
            expect(insideRing(point, ring), `label ${leader.index} inside ring`).toBe(false);
          }
        }
        const clearance = 2 * placement.fitScale;
        const padded = { x: label.x - clearance, y: label.y - clearance, width: label.width + clearance * 2, height: label.height + clearance * 2 };
        for (const line of bondLines) {
          const a = { x: line.x1, y: line.y1 }, b = { x: line.x2, y: line.y2 };
          const contains = (p: Point) => p.x >= padded.x && p.x <= padded.x + padded.width && p.y >= padded.y && p.y <= padded.y + padded.height;
          expect(contains(a) || contains(b) || boxCorners(padded).some((p, i, corners) => intersects(a, b, p, corners[(i + 1) % 4])),
            `label ${leader.index} touches a bond`).toBe(false);
        }
      }
    }
  );
  it.each([
    { name: "toluene", smiles: "Cc1ccccc1" },
    { name: "naphthalene", smiles: "c1ccc2ccccc2c1" },
    { name: "pyridine with an atom label", smiles: "c1ccncc1" }
  ].flatMap(molecule => [1, 2].flatMap(size => [ { ...molecule, size, mirror: 1 }, { ...molecule, size, mirror: -1 } ])))(
    "routes $name from SMILES (y scale $mirror, panel scale $size) without crossing bonds, text or other leaders", ({ smiles, mirror, size }) => {
    const depiction = depictSmiles2D(smiles);
    // These are synthetic annotations to exercise layout, not predictions. Preserve OCL's atom
    // indices/coordinates, as the plugin's declarative structure and panel layout do.
    const atoms = depiction.atoms.map((atom, index) => ({ ...atom, y: atom.y * mirror, index, annotation: `${120 + index}.00` }));
    const bonds = depiction.bonds.map(bond => ({ ...bond, order: bond.order === "double" ? 2 : 1 }));
    const placement = layoutAtomAnnotationLabels({ atoms, bonds, width: 340 * size, height: 260 * size });
    const byIndex = new Map(placement.atoms.map(atom => [atom.index, atom]));
    const bondLines = bonds.flatMap(bond => annotationBondLines(byIndex.get(bond.from)!, byIndex.get(bond.to)!, bond.order, placement.fitScale));
    const before = structuredClone(placement);
    const input = { ...placement, bonds, bondLines };
    const leaders = route(input);
    expect(placement).toEqual(before);
    expect(leaders.map(leader => leader.index)).toEqual(placement.labels.map(label => label.index));
    expect(route(input)).toEqual(leaders);
    const segments = leaders.flatMap(leader => {
      visible(leader.points);
      expect(leader.crossesBonds, `unexpected fallback for atom ${leader.index}`).toBe(false);
      return leader.points.slice(1).map((b, i) => ({ index: leader.index, a: leader.points[i], b, initial: i === 0, terminal: i === leader.points.length - 2 }));
    });
    for (const segment of segments) {
      for (const bond of bonds) {
        let a = segment.a;
        // Only the first point may touch the leader's own atom.
        if (segment.initial && (bond.from === segment.index || bond.to === segment.index)) {
          a = { x: a.x + (segment.b.x - a.x) * 1e-5, y: a.y + (segment.b.y - a.y) * 1e-5 };
        }
        expect(intersects(a, segment.b, byIndex.get(bond.from)!, byIndex.get(bond.to)!),
          `leader ${segment.index} crosses bond ${bond.from}-${bond.to}`).toBe(false);
      }
      for (const line of bondLines) {
        let a = segment.a;
        if (segment.initial && Math.min(Math.hypot(line.x1 - a.x, line.y1 - a.y), Math.hypot(line.x2 - a.x, line.y2 - a.y)) <= 4 * placement.fitScale) {
          const fraction = Math.min(0.9, 4 * placement.fitScale / Math.hypot(segment.b.x - a.x, segment.b.y - a.y));
          a = { x: a.x + (segment.b.x - a.x) * fraction, y: a.y + (segment.b.y - a.y) * fraction };
        }
        expect(intersects(a, segment.b, { x: line.x1, y: line.y1 }, { x: line.x2, y: line.y2 }), `leader ${segment.index} crosses stroke`).toBe(false);
      }
      const boxes = [
        ...leaders.map(leader => ({ ...leader.label, index: leader.index })),
        ...placement.atoms.filter(atom => atom.element !== "C").map(atom => {
          const width = estimateAnnotationTextWidth(atom.element, placement.atomFontSize) + 4 * placement.fitScale;
          return { index: undefined, x: atom.x - width / 2, y: atom.y - 12 * placement.fitScale,
            width, height: 24 * placement.fitScale };
        })
      ];
      for (const box of boxes) {
        const corners = [
          { x: box.x, y: box.y }, { x: box.x + box.width, y: box.y },
          { x: box.x + box.width, y: box.y + box.height }, { x: box.x, y: box.y + box.height }
        ];
        // The final endpoint must touch its own box edge, but must never enter it.
        const end = segment.terminal && box.index === segment.index ? {
          x: segment.b.x + (segment.a.x - segment.b.x) * 1e-5,
          y: segment.b.y + (segment.a.y - segment.b.y) * 1e-5
        } : segment.b;
        expect(corners.some((p, i) => intersects(segment.a, end, p, corners[(i + 1) % 4])),
          `leader ${segment.index} crosses text`).toBe(false);
      }
      for (const other of segments) {
        if (other.index !== segment.index) expect(intersects(segment.a, segment.b, other.a, other.b),
          `leaders ${segment.index} and ${other.index} cross`).toBe(false);
      }
    }
  });

  it.each([true, false])("keeps every leader visible in a no-bond molecule (coincident: %s)", coincident => {
    const placement = layoutAtomAnnotationLabels({
      atoms: Array.from({ length: 10 }, (_, index) => ({ index, element: "C", x: coincident ? 0 : index * 20, y: 0, annotation: `${120 + index}.00` })),
      bonds: [], width: 340, height: 260
    });
    const leaders = route({ ...placement, bonds: [], bondLines: [] });
    expect(leaders.map(l => l.index)).toEqual(placement.labels.map(l => l.index));
    for (const leader of leaders) { visible(leader.points); expect(leader.crossesBonds).toBe(false); }
  });

  // Original geometry, not a chemistry prediction: a cage projection surrounding one atom.
  function cage() {
    const atoms = [
      { index: 0, x: 0, y: 0, element: "C" }, { index: 1, x: 60, y: 0, element: "C" },
      ...[[-10, -10], [10, -10], [10, 10], [-10, 10]].map(([x, y], i) => ({ index: i + 2, x, y, element: "C" }))
    ];
    const bonds = [[2, 3], [3, 4], [4, 5], [5, 2], [0, 2], [0, 3], [0, 4], [0, 5]].map(([from, to]) => ({ from, to }));
    const byIndex = new Map(atoms.map(a => [a.index, a]));
    const bondLines = bonds.flatMap(b => annotationBondLines(byIndex.get(b.from)!, byIndex.get(b.to)!, 1));
    return { atoms, bonds, bondLines, fitScale: 1, atomFontSize: 15 };
  }

  it("uses a visible flagged fallback only for the atom enclosed by the cage", () => {
    const input = { ...cage(), labels: [
      { index: 0, x: -20, y: 35, width: 40, height: 16 },
      { index: 1, x: 80, y: -8, width: 40, height: 16 }
    ] };
    const leaders = route(input);
    expect(leaders.map(l => l.crossesBonds)).toEqual([true, false]);
    for (const leader of leaders) visible(leader.points);
    expect(input.bondLines.some(line => intersects(leaders[0].points[0], leaders[0].points[1],
      { x: line.x1, y: line.y1 }, { x: line.x2, y: line.y2 }))).toBe(true);
  });

  it("keeps the enclosed fallback visible when the expanded target touches the atom", () => {
    const gap = 1.5;
    const input = { ...cage(), labels: [{ index: 0, x: -40 - 2 * gap, y: -8, width: 40, height: 16 }] };
    const [leader] = route(input);
    expect(leader.crossesBonds).toBe(true);
    expect(Math.hypot(leader.points[1].x, leader.points[1].y)).toBeGreaterThanOrEqual(2 * gap);
  });

  it("returns finite visible routes across seeded degenerate layouts", () => {
    let seed = 0x13c2026;
    const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 0x100000000; };
    for (let i = 0; i < 240; i++) {
      const enclosed = i % 24 === 0;
      const base = enclosed ? cage() : {
        atoms: [{ index: 0, x: 0, y: 0, element: "C" },
          { index: 1, x: i % 2 ? 0 : 30, y: 0, element: "C" }],
        bonds: [], bondLines: [], fitScale: 1, atomFontSize: 15
      };
      const width = 4 + random() * 40, height = 4 + random() * 20;
      const labels = [{ index: 0, x: (random() - 0.7) * width, y: (random() - 0.7) * height, width, height }];
      const leaders = route({ ...base, labels });
      expect(leaders).toHaveLength(1);
      for (const leader of leaders) {
        visible(leader.points);
        expect(Math.max(...leader.points.map(p => Math.hypot(p.x - leader.points[0].x, p.y - leader.points[0].y))))
          .toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("relocates an inaccessible label instead of crossing bonds for an exterior atom", () => {
    const input = { ...cage(), labels: [{ index: 1, x: -4, y: -4, width: 8, height: 8 }] };
    const before = structuredClone(input);
    const [leader] = route(input);
    visible(leader.points);
    expect(leader.index).toBe(1);
    expect(leader.crossesBonds).toBe(false);
    expect([leader.label.x, leader.label.y]).not.toEqual([input.labels[0].x, input.labels[0].y]);
    expect(input).toEqual(before);
    for (let i = 1; i < leader.points.length; i++) {
      for (const line of input.bondLines) expect(intersects(leader.points[i - 1], leader.points[i],
        { x: line.x1, y: line.y1 }, { x: line.x2, y: line.y2 })).toBe(false);
    }
  });

  describe("counted work limit", () => {
    it("routes every label of a crowded figure within the limit, the same way every run", { timeout: 20_000 }, () => {
      const { input } = crowdedFigure();
      expect(input.labels).toHaveLength(22);
      const measured = routeAtomAnnotationLeadersMeasured(input);
      expectCompleteRouting(input, measured.leaders);
      // Counted, never timed: each label stays within its share and the call within the total.
      expect(measured.work.every(work => work <= LIMITS.perLabel)).toBe(true);
      expect(measured.totalWork).toBeLessThanOrEqual(LIMITS.total + input.labels.length * LIMITS.reservePerLabel);
      // This figure is hopeless for a few labels, so the limit really is what ends their search.
      expect(measured.limited.some(Boolean)).toBe(true);
      expect(measured.limited.filter(limited => !limited).length).toBeGreaterThan(input.labels.length / 2);
      measured.leaders.forEach((leader, i) => {
        if (!measured.limited[i]) return;
        expect(leader.points, `atom ${leader.index}: a limited label is drawn straight`).toHaveLength(2);
        expect(leader.crossesBonds, `atom ${leader.index}: crossing flag`)
          .toBe(straightCrossesBonds(input, leader.points[0], leader.points[1]));
      });
      expect(routeAtomAnnotationLeadersMeasured(input)).toEqual(measured);
      expect(JSON.stringify(routeAtomAnnotationLeaders(crowdedFigure().input))).toBe(JSON.stringify(measured.leaders));
    });

    it("keeps a twice-as-large crowded figure within the same bound", { timeout: 20_000 }, () => {
      const { input } = crowdedFigure(2);
      expect(input.labels).toHaveLength(44);
      const measured = routeAtomAnnotationLeadersMeasured(input);
      expectCompleteRouting(input, measured.leaders);
      expect(measured.work.every(work => work <= LIMITS.perLabel)).toBe(true);
      expect(measured.totalWork).toBeLessThanOrEqual(LIMITS.total + input.labels.length * LIMITS.reservePerLabel);
      expect(routeAtomAnnotationLeadersMeasured(input)).toEqual(measured);
    });

    it("routes a 999-carbon zigzag with a shift on every atom inside the bound, counting only work it did", { timeout: 60_000 }, () => {
      const count = 999;
      const atoms = Array.from({ length: count }, (_, index) => ({
        index, element: "C", x: index * 26, y: index % 2 ? -15 : 0, annotation: `${(10 + index % 90).toFixed(1)}`
      }));
      const bonds = atoms.slice(1).map((_, index) => ({ from: index, to: index + 1, order: 1 }));
      const placement = layoutAtomAnnotationLabels({ atoms, bonds, width: 340, height: 260 });
      const byIndex = new Map(placement.atoms.map(atom => [atom.index, atom]));
      const bondLines = bonds.flatMap(bond => annotationBondLines(byIndex.get(bond.from)!, byIndex.get(bond.to)!, 1, placement.fitScale));
      const input = { ...placement, bonds, bondLines };
      expect(input.labels).toHaveLength(count);
      const measured = routeAtomAnnotationLeadersMeasured(input);
      expect(measured.leaders).toHaveLength(count);
      expect(measured.leaders.map(leader => leader.index)).toEqual(input.labels.map(label => label.index));
      for (const leader of measured.leaders) {
        expect(leader.points.length).toBeGreaterThanOrEqual(2);
        expect(leader.points.every(point => Number.isFinite(point.x) && Number.isFinite(point.y))).toBe(true);
        expect([leader.label.x, leader.label.y, leader.label.width, leader.label.height].every(Number.isFinite)).toBe(true);
      }
      expect(measured.work.every(work => work <= LIMITS.perLabel)).toBe(true);
      expect(measured.work.reduce((sum, work) => sum + work, 0)).toBe(measured.totalWork);
      expect(measured.totalWork).toBeLessThanOrEqual(LIMITS.total + count * LIMITS.reservePerLabel);
      // Work is charged before it starts. Most labels cannot afford their first detour build; they
      // stop before building it and report only the slot check they did (one unit plus one per
      // bond stroke and bond axis), not their whole share.
      const slotCheck = 1 + bondLines.length + bonds.length;
      expect(measured.work.filter((work, i) => measured.limited[i] && work === slotCheck).length).toBeGreaterThan(count / 2);
    });

    it.each([
      { name: "toluene", smiles: "Cc1ccccc1" },
      { name: "naphthalene", smiles: "c1ccc2ccccc2c1" },
      { name: "pyridine with an atom label", smiles: "c1ccncc1" }
    ])("draws $name with straight, non-overlapping leaders when no work is allowed", ({ smiles }) => {
      const depiction = depictSmiles2D(smiles);
      const atoms = depiction.atoms.map((atom, index) => ({ ...atom, index, annotation: `${120 + index}.00` }));
      const bonds = depiction.bonds.map(bond => ({ ...bond, order: bond.order === "double" ? 2 : 1 }));
      const placement = layoutAtomAnnotationLabels({ atoms, bonds, width: 340, height: 260 });
      const byIndex = new Map(placement.atoms.map(atom => [atom.index, atom]));
      const bondLines = bonds.flatMap(bond => annotationBondLines(byIndex.get(bond.from)!, byIndex.get(bond.to)!, bond.order, placement.fitScale));
      const input = { ...placement, bonds, bondLines };
      const measured = routeAtomAnnotationLeadersMeasured(input, { perLabel: 1, total: 0, reservePerLabel: 1 });
      expect(measured.limited.every(Boolean)).toBe(true);
      expectCompleteRouting(input, measured.leaders);
      for (const leader of measured.leaders) {
        expect(leader.points).toHaveLength(2);
        expect(leader.crossesBonds).toBe(straightCrossesBonds(input, leader.points[0], leader.points[1]));
      }
    });

    it("moves a limited label off another label rather than overlapping it", () => {
      const input = { ...cage(), labels: [
        { index: 1, x: 80, y: -8, width: 40, height: 16 },
        { index: 0, x: 90, y: -4, width: 40, height: 16 }
      ] };
      const measured = routeAtomAnnotationLeadersMeasured(input, { perLabel: 1, total: 0, reservePerLabel: 1 });
      expect(measured.limited).toEqual([true, true]);
      expectCompleteRouting(input, measured.leaders);
    });

    it("keeps a share for a quick label after a hopeless one", () => {
      // The enclosed atom routes first (its label is nearer) and cannot finish within its share.
      const input = { ...cage(), labels: [
        { index: 0, x: -20, y: 35, width: 40, height: 16 },
        { index: 1, x: 120, y: -8, width: 40, height: 16 }
      ] };
      const unlimited = routeAtomAnnotationLeadersMeasured(input, { perLabel: Infinity, total: Infinity, reservePerLabel: 0 });
      expect(unlimited.work[0]).toBeGreaterThan(20_000);
      expect(unlimited.work[1]).toBeLessThan(5_000);
      const shared = routeAtomAnnotationLeadersMeasured(input, { perLabel: 20_000, total: 20_000, reservePerLabel: 5_000 });
      expect(shared.limited).toEqual([true, false]);
      expect(shared.work[0]).toBeLessThanOrEqual(15_000);
      // The enclosed atom's straight leader is what an unlimited search ends with too.
      expect(shared.leaders).toEqual(unlimited.leaders);
      expect(shared.leaders[0].crossesBonds).toBe(true);
    });
  });
});
