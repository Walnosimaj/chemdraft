import { annotationLabelBoxesOverlap, annotationRingInteriorIndex, estimateAnnotationTextWidth, obstacleIndex, segmentIntersectsBox, type AnnotationAtom, type AnnotationLabelBox } from "./atomAnnotationLabels";

interface Point { x: number; y: number }
interface Segment { a: Point; b: Point }
export interface AnnotationLeader {
  index: number;
  points: Point[];
  /** True when the route crosses bond geometry: an atom enclosed by bonds, or a straight
   * work-limit fallback that crosses a bond. Paint such a route below bonds. */
  crossesBonds: boolean;
  /** Final slot; relocation preserves the label's atom assignment. */
  label: AnnotationLabelBox;
}

const cross = (a: Point, b: Point, c: Point) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);

/** Inclusive intersection: touching another vertex or a collinear stroke also obstructs a leader. */
function intersects(a: Point, b: Point, c: Point, d: Point): boolean {
  const epsilon = 1e-7;
  if (Math.max(a.x, b.x) < Math.min(c.x, d.x) - epsilon ||
      Math.max(c.x, d.x) < Math.min(a.x, b.x) - epsilon ||
      Math.max(a.y, b.y) < Math.min(c.y, d.y) - epsilon ||
      Math.max(c.y, d.y) < Math.min(a.y, b.y) - epsilon) return false;
  return cross(a, b, c) * cross(a, b, d) <= epsilon && cross(c, d, a) * cross(c, d, b) <= epsilon;
}

function corners(box: AnnotationLabelBox, margin = 0): Point[] {
  return [
    { x: box.x - margin, y: box.y - margin },
    { x: box.x + box.width + margin, y: box.y - margin },
    { x: box.x + box.width + margin, y: box.y + box.height + margin },
    { x: box.x - margin, y: box.y + box.height + margin }
  ];
}

function segmentBounds({ a, b }: Segment): AnnotationLabelBox {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
}

/** Largest unoccupied angular sectors first; break ties away from the molecule centroid. */
function freeDirections(atom: AnnotationAtom, neighbors: readonly Point[], center: Point): number[] {
  const outward = Math.atan2(atom.y - center.y, atom.x - center.x);
  if (!neighbors.length) return [outward];
  const angles = neighbors.map(p => Math.atan2(p.y - atom.y, p.x - atom.x)).sort((a, b) => a - b);
  return angles.map((angle, i) => {
    const gap = (angles[(i + 1) % angles.length] - angle + Math.PI * 2) % (Math.PI * 2) || Math.PI * 2;
    const direction = angle + gap / 2;
    return { direction, score: gap + 0.25 * Math.cos(direction - outward) };
  }).sort((a, b) => b.score - a.score).map(entry => entry.direction);
}

/** Counted work limits for routing. Units are obstruction tests, path-search scans and slot
 * checks, never elapsed time, so every machine draws the same picture for the same input.
 * Each label may spend at most `perLabel`. All labels share `total`, except that every label
 * still to route keeps `reservePerLabel` of it, so one hopeless label cannot starve labels that
 * would route quickly; the whole call spends at most total + labels × reservePerLabel. Work is
 * charged before it starts (a detour list or obstacle tree is paid for before it is built), so
 * a label never spends past its share and the reported units are the ones spent. A label
 * that runs out gets a straight leader to a label position that overlaps no other label.
 * Measured (2026-12): ordinary molecules use under 1,000 units per label; the most expensive
 * label in the existing tests (a degenerate seeded layout) uses 235,524. */
export const ANNOTATION_LEADER_WORK_LIMITS = { perLabel: 1_000_000, total: 4_000_000, reservePerLabel: 25_000 } as const;

class WorkLimitReached extends Error {}

/** Route fitted annotation geometry without changing label order or assignments.
 * Leaders leave through a free angular sector, then take a visibility path around labels, bond
 * strokes and earlier leaders. Relocate inaccessible slots before considering an enclosed atom
 * for a direct route beneath the bonds.
 * All coordinates use the same fitted geometry as annotationBondLines/layoutAtomAnnotationLabels.
 */
export function routeAtomAnnotationLeaders(input: AnnotationLeaderInput): AnnotationLeader[] {
  return routeAtomAnnotationLeadersMeasured(input).leaders;
}

interface AnnotationLeaderInput {
  atoms: readonly AnnotationAtom[];
  bonds: readonly { from: number; to: number }[];
  bondLines: readonly { x1: number; y1: number; x2: number; y2: number }[];
  labels: readonly (AnnotationLabelBox & { index: number })[];
  fitScale: number;
  atomFontSize: number;
}

/** Internal to this file's exports (not the package index): routes like
 * routeAtomAnnotationLeaders and reports the counted work. `work` and `limited` follow the
 * returned leaders. `limits` exists for tests of the limit path. */
export function routeAtomAnnotationLeadersMeasured(
  input: AnnotationLeaderInput,
  limits: { perLabel: number; total: number; reservePerLabel: number } = ANNOTATION_LEADER_WORK_LIMITS
): { leaders: AnnotationLeader[]; work: number[]; limited: boolean[]; totalWork: number } {
  const { atoms } = input;
  const labels = input.labels.map(label => ({ ...label }));
  if (!atoms.length) return { leaders: [], work: [], limited: [], totalWork: 0 };
  let totalWork = 0;
  let labelWork = 0;
  let labelLimit = 0;
  // Charged before the work it pays for: work that would pass the limit never starts, and the
  // count is what was actually spent.
  const charge = (units: number) => {
    if (labelWork + units > labelLimit) throw new WorkLimitReached();
    labelWork += units;
  };
  const workByIndex = new Map<number, { work: number; limited: boolean }>();
  const scale = input.fitScale;
  const gap = Math.max(0.05, 1.5 * scale);
  const minimumLength = 2 * gap;
  const byIndex = new Map(atoms.map(atom => [atom.index, atom]));
  const insideRing = annotationRingInteriorIndex(atoms, input.bonds);
  const center = {
    x: atoms.reduce((sum, atom) => sum + atom.x, 0) / atoms.length,
    y: atoms.reduce((sum, atom) => sum + atom.y, 0) / atoms.length
  };
  const atomBoxes = atoms.map(atom => {
    const width = atom.element === "C" ? 6 * scale : estimateAnnotationTextWidth(atom.element, input.atomFontSize) + 4 * scale;
    const height = atom.element === "C" ? 6 * scale : 26 * scale;
    return { index: atom.index, x: atom.x - width / 2, y: atom.y - height / 2, width, height };
  });
  const padded = (label: AnnotationLabelBox): AnnotationLabelBox => ({
    x: label.x - gap, y: label.y - gap, width: label.width + gap * 2, height: label.height + gap * 2
  });
  const labelBoxes = labels.map(padded);
  const targets = new Map(labels.flatMap((label, i) => {
    const atom = byIndex.get(label.index);
    const box = labelBoxes[i];
    return atom ? [[label.index, {
      x: Math.max(box.x - gap, Math.min(box.x + box.width + gap, atom.x)),
      y: Math.max(box.y - gap, Math.min(box.y + box.height + gap, atom.y))
    }] as const] : [];
  }));
  const strokes = input.bondLines.map(line => ({ a: { x: line.x1, y: line.y1 }, b: { x: line.x2, y: line.y2 } }));
  const bondAxes = input.bonds.flatMap(bond => {
    const a = byIndex.get(bond.from);
    const b = byIndex.get(bond.to);
    return a && b ? [{ a, b }] : [];
  });
  const strokeIndex = obstacleIndex(strokes, segmentBounds);
  const axisIndex = obstacleIndex(bondAxes, segmentBounds);
  const neighborsOf = (index: number) => input.bonds.flatMap(bond => {
    const other = bond.from === index ? bond.to : bond.to === index ? bond.from : undefined;
    const neighbor = other === undefined ? undefined : byIndex.get(other);
    return neighbor ? [neighbor] : [];
  });
  // Reserve every atom's outward departure before routing the first label. Otherwise an early
  // route can cut across a later departure and trap that atom against its ring.
  const departures = atoms.filter(atom => labels.some(label => label.index === atom.index)).map(atom => {
    const direction = freeDirections(atom, neighborsOf(atom.index), center)[0];
    return { index: atom.index, a: atom, b: { x: atom.x + Math.cos(direction) * 12 * scale, y: atom.y + Math.sin(direction) * 12 * scale } };
  });
  const previous: Segment[] = [];
  const result: AnnotationLeader[] = [];
  // Connect local annotations before long shelf routes, so a distant label cannot fence off
  // a whole side of a fused ring. Restore the caller's label order in the returned data.
  const distanceToLabel = (label: AnnotationLabelBox & { index: number }) => {
    const atom = byIndex.get(label.index);
    const target = targets.get(label.index);
    return atom && target ? Math.hypot(atom.x - target.x, atom.y - target.y) : Infinity;
  };
  const routingOrder = [...labels].sort((a, b) => distanceToLabel(a) - distanceToLabel(b));
  for (const [position, label] of routingOrder.entries()) {
    const atom = byIndex.get(label.index);
    if (!atom) continue;
    const ownBox = atomBoxes.find(box => box.index === atom.index)!;
    const visibleFallback = (): Point[] => {
      const start = { x: atom.x, y: atom.y };
      const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
      const edges = [
        { x: label.x, y: clamp(atom.y, label.y, label.y + label.height) },
        { x: label.x + label.width, y: clamp(atom.y, label.y, label.y + label.height) },
        { x: clamp(atom.x, label.x, label.x + label.width), y: label.y },
        { x: clamp(atom.x, label.x, label.x + label.width), y: label.y + label.height }
      ].filter(p => Number.isFinite(p.x) && Number.isFinite(p.y) && Math.hypot(p.x - atom.x, p.y - atom.y) >= minimumLength)
        .sort((a, b) => Math.hypot(a.x - atom.x, a.y - atom.y) - Math.hypot(b.x - atom.x, b.y - atom.y));
      const direction = freeDirections(atom, neighborsOf(atom.index), center)[0];
      return [start, edges[0] ?? { x: atom.x + Math.cos(direction) * minimumLength, y: atom.y + Math.sin(direction) * minimumLength }];
    };
    // Work-limit fallback helpers. Their cost is bounded by the drawing size, not by search.
    const straightCrossesBonds = (a: Point, b: Point): boolean => {
      const from = { x: a.x + (b.x - a.x) * 1e-5, y: a.y + (b.y - a.y) * 1e-5 };
      if (bondAxes.some(segment => intersects(from, b, segment.a, segment.b))) return true;
      return strokes.some(segment => {
        // Strokes incident to the atom: ignore only the tiny part beneath them at the origin.
        if (Math.min(Math.hypot(segment.a.x - atom.x, segment.a.y - atom.y),
          Math.hypot(segment.b.x - atom.x, segment.b.y - atom.y)) <= 4 * scale) {
          const fraction = Math.min(0.9, 4 * scale / Math.hypot(b.x - a.x, b.y - a.y));
          return intersects({ x: a.x + (b.x - a.x) * fraction, y: a.y + (b.y - a.y) * fraction }, b, segment.a, segment.b);
        }
        return intersects(a, b, segment.a, segment.b);
      });
    };
    const placeClearOfLabels = (slot: AnnotationLabelBox) => {
      const own = labels.indexOf(label);
      if (labels.every((other, i) => i === own || !annotationLabelBoxesOverlap(slot, other))) return;
      const extent = [...atoms, ...strokes.flatMap(s => [s.a, s.b]), ...labels.flatMap(box => corners(box))];
      const right = Math.max(...extent.map(p => p.x));
      const step = Math.max(slot.height + gap * 4, 12 * scale);
      const candidates: AnnotationLabelBox[] = [];
      for (let ring = 1; ring <= 6; ring++) {
        for (let direction = 0; direction < 32; direction++) {
          const angle = direction * Math.PI / 16;
          candidates.push({ ...slot, x: slot.x + Math.cos(angle) * ring * step, y: slot.y + Math.sin(angle) * ring * step });
        }
      }
      const clearOfLabels = (box: AnnotationLabelBox) => labelBoxes.every((other, i) => i === own || !annotationLabelBoxesOverlap(box, other));
      const chosen = candidates.find(candidate => {
        const box = padded(candidate);
        return clearOfLabels(box) && !insideRing(box) && !atomBoxes.some(other => annotationLabelBoxesOverlap(box, other)) &&
          !strokes.some(s => segmentIntersectsBox(s.a, s.b, box));
      }) ?? candidates.find(candidate => clearOfLabels(padded(candidate))) ??
        // Beyond every label, atom and stroke: always clear.
        { ...slot, x: right + gap * 4, y: atom.y - slot.height / 2 };
      Object.assign(slot, { x: chosen.x, y: chosen.y });
    };
    const search = (slot: AnnotationLabelBox, avoidLeaders = true, geometryOnly = false): Point[] => {
      const targetBox = padded(slot);
      const target = {
        x: Math.max(targetBox.x - gap, Math.min(targetBox.x + targetBox.width + gap, atom.x)),
        y: Math.max(targetBox.y - gap, Math.min(targetBox.y + targetBox.height + gap, atom.y))
      };
      const boxes = [
        ...(geometryOnly ? [] : labelBoxes.filter((_, i) => labels[i].index !== atom.index)), targetBox,
        ...(geometryOnly ? [] : atomBoxes.filter(box => box.index !== atom.index &&
          // Coincident vertices share a departure, rather than obstructing one another.
          Math.hypot(byIndex.get(box.index)!.x - atom.x, byIndex.get(box.index)!.y - atom.y) > gap)),
        ...(geometryOnly ? [] : [...targets]).filter(([index]) => index !== atom.index).map(([, point]) => ({
          x: point.x - gap / 2, y: point.y - gap / 2, width: gap, height: gap
        }))
      ];
      const neighbors = neighborsOf(atom.index);
      const directions = freeDirections(atom, neighbors, center);
      let ports = [target, ...corners(targetBox, gap),
        { x: targetBox.x + targetBox.width / 2, y: targetBox.y - gap },
        { x: targetBox.x + targetBox.width / 2, y: targetBox.y + targetBox.height + gap },
        { x: targetBox.x - gap, y: targetBox.y + targetBox.height / 2 },
        { x: targetBox.x + targetBox.width + gap, y: targetBox.y + targetBox.height / 2 }
      ];
      const reserved = departures.filter(segment => segment.index !== atom.index && Math.hypot(segment.a.x - atom.x, segment.a.y - atom.y) > gap);
      // Building the obstacle trees and detour list is linear in their sizes: charge it first.
      const detourCount = 4 * boxes.length + (avoidLeaders ? 4 * reserved.length + 8 * previous.length : 0) +
        8 * (strokes.length + bondAxes.length);
      charge(boxes.length + detourCount + reserved.length + previous.length);
      // Corners lie just outside the hard obstacles. Earlier bends also supply detour vertices.
      const detours = boxes.flatMap(box => corners(box, gap));
      const boxIndex = obstacleIndex(boxes, box => box);
      const reservedIndex = obstacleIndex(reserved, segmentBounds);
      const previousIndex = obstacleIndex(previous, segmentBounds);
      for (const segment of (avoidLeaders ? reserved : [])) detours.push(...corners({ ...segment.b, width: 0, height: 0 }, gap));
      for (const segment of (avoidLeaders ? previous : [])) {
        for (const p of [segment.a, segment.b]) detours.push(...corners({ ...p, width: 0, height: 0 }, gap / 2));
      }
      // Include bond tips in the visibility graph; label corners alone can miss an escape.
      for (const segment of [...strokes, ...bondAxes]) {
        for (const p of [segment.a, segment.b]) detours.push(...corners({ ...p, width: 0, height: 0 }, gap));
      }
      let unique: Point[] | undefined;
      const endpoint = (port: Point): Point => ({
        x: Math.max(slot.x, Math.min(slot.x + slot.width, port.x)),
        y: Math.max(slot.y, Math.min(slot.y + slot.height, port.y))
      });
      const unobstructed = (a: Point, b: Point, initial = false, terminal = false): boolean => {
        charge(1);
        const bounds = segmentBounds({ a, b });
        if (boxIndex(bounds, box => (charge(1), (!terminal || box !== targetBox) && segmentIntersectsBox(a, b, box)))) return false;
        if (avoidLeaders && reservedIndex(bounds, segment => (charge(1), intersects(a, b, segment.a, segment.b)))) return false;
        if (avoidLeaders && previousIndex(bounds, segment => (charge(1), intersects(a, b, segment.a, segment.b)))) return false;
        if (axisIndex(bounds, segment => {
          charge(1);
          const from = initial ? { x: a.x + (b.x - a.x) * 1e-5, y: a.y + (b.y - a.y) * 1e-5 } : a;
          return intersects(from, b, segment.a, segment.b);
        })) return false;
        return !strokeIndex(bounds, segment => {
          charge(1);
          // Centered parallel strokes extend either side of a vertex. Allow the tiny part
          // beneath those incident strokes at the origin, never an entry into the ring.
          if (initial && Math.min(
            Math.hypot(segment.a.x - atom.x, segment.a.y - atom.y),
            Math.hypot(segment.b.x - atom.x, segment.b.y - atom.y)
          ) <= 4 * scale) {
            const distance = Math.hypot(b.x - a.x, b.y - a.y);
            const fraction = Math.min(0.9, 4 * scale / distance);
            const trimmed = { x: a.x + (b.x - a.x) * fraction, y: a.y + (b.y - a.y) * fraction };
            return intersects(trimmed, b, segment.a, segment.b);
          }
          return intersects(a, b, segment.a, segment.b);
        });
      };
      // The visibility graph routes around padded obstacles. Its ports are waypoints, not
      // label endpoints: complete and validate the last segment to the actual drawn box.
      ports = ports.filter(port => unobstructed(port, endpoint(port), false, true));
      if (!ports.length) return [];
      const finish = (path: Point[]): Point[] => [...path, endpoint(path[path.length - 1])];
      const connections = new Map<string, boolean>();
      const clear = (a: Point, b: Point, initial = false): boolean => {
        charge(1);
        if (initial) return unobstructed(a, b, true);
        const from = `${a.x},${a.y}`, to = `${b.x},${b.y}`;
        const key = from < to ? `${from}/${to}` : `${to}/${from}`;
        let value = connections.get(key);
        if (value === undefined) { value = unobstructed(a, b); connections.set(key, value); }
        return value;
      };
      for (const departureLength of (avoidLeaders ? [12 * scale] : [12 * scale, gap / 4])) {
        const attempts = departureLength === 12 * scale ? directions : [...new Set([
          ...directions,
          ...Array.from({ length: 32 }, (_, i) => i * Math.PI / 16),
          ...detours.map(p => Math.atan2(p.y - atom.y, p.x - atom.x))
        ])];
        const departures: { start: Point; exit: Point }[] = [];
        for (const direction of attempts) {
          const dx = Math.cos(direction), dy = Math.sin(direction);
          const textRadius = atom.element === "C" ? 0 : Math.min(
            Math.abs(dx) > 1e-8 ? ownBox.width / 2 / Math.abs(dx) : Infinity,
            Math.abs(dy) > 1e-8 ? ownBox.height / 2 / Math.abs(dy) : Infinity
          ) + gap;
          const start = { x: atom.x + dx * textRadius, y: atom.y + dy * textRadius };
          const distance = Math.max(departureLength, textRadius + gap / 8);
          const exit = { x: atom.x + dx * distance, y: atom.y + dy * distance };
          charge(1);
          if (!clear(start, exit, true)) continue;
          charge(ports.length);
          const direct = [...ports].sort((a, b) =>
            Math.hypot(a.x - exit.x, a.y - exit.y) - Math.hypot(b.x - exit.x, b.y - exit.y)
          ).find(port => clear(exit, port));
          if (direct) return finish([start, exit, direct]);
          departures.push({ start, exit });
        }
        if (!departures.length) continue;
        // The deduplicated detours are no more than the detours already charged for.
        unique ??= [...new Map(detours.map(point => [`${point.x},${point.y}`, point])).values()];
        charge((departures.length + ports.length + unique.length) * (ports.length + 1));
        const nodes = [...departures.map(d => d.exit), ...ports, ...unique];
        const goalStart = departures.length, goalEnd = goalStart + ports.length;
        const distances = nodes.map((_, i) => i < goalStart ? Math.hypot(nodes[i].x - departures[i].start.x, nodes[i].y - departures[i].start.y) : Infinity);
        const parents = nodes.map(() => -1);
        const visited = new Set<number>();
        const remaining = nodes.map(point => Math.min(...ports.map(port => Math.hypot(point.x - port.x, point.y - port.y))));
        // Multi-source A*: explore all valid departures together, rather than repeating the
        // same visibility search for each angular sector of a crowded drawing.
        for (;;) {
          // One selection scan and one relaxation scan over the nodes.
          charge(nodes.length * 2);
          let current = -1;
          for (let i = 0; i < nodes.length; i++) {
            if (!visited.has(i) && Number.isFinite(distances[i]) &&
                (current < 0 || distances[i] + remaining[i] < distances[current] + remaining[current])) current = i;
          }
          if (current < 0) break;
          if (current >= goalStart && current < goalEnd) {
            const path = [nodes[current]];
            let root = current;
            while (parents[root] >= 0) { root = parents[root]; path.unshift(nodes[root]); }
            return finish([departures[root].start, ...path]);
          }
          visited.add(current);
          for (let i = goalStart; i < nodes.length; i++) {
            if (visited.has(i)) continue;
            const distance = distances[current] + Math.hypot(nodes[i].x - nodes[current].x, nodes[i].y - nodes[current].y);
            if (distance >= distances[i] || !clear(nodes[current], nodes[i])) continue;
            distances[i] = distance;
            parents[i] = current;
          }
        }
      }
      return [];
    };
    // Avoiding previous leaders is a preference within the strict bond/text search.
    const validSlot = (slot: AnnotationLabelBox) => (charge(1 + strokes.length + bondAxes.length), !insideRing(padded(slot))) &&
      !strokes.some(s => segmentIntersectsBox(s.a, s.b, padded(slot))) &&
      !bondAxes.some(s => segmentIntersectsBox(s.a, s.b, padded(slot)));
    // Each label may spend its share, but never more than what the total has left. A label that
    // runs out is drawn straight, so one hopeless label cannot starve the others.
    labelWork = 0;
    const laterReserve = (routingOrder.length - position - 1) * limits.reservePerLabel;
    labelLimit = Math.min(limits.perLabel, Math.max(limits.reservePerLabel, limits.total - totalWork - laterReserve));
    let points: Point[] = [];
    let crossesBonds = false;
    let limited = false;
    try {
      points = validSlot(label) ? search(label) : [];
      if (!points.length && validSlot(label)) points = search(label, false);
      if (!points.length) {
        const molecularBounds = {
          left: Math.min(...atoms.map(a => a.x)), right: Math.max(...atoms.map(a => a.x)),
          top: Math.min(...atoms.map(a => a.y)), bottom: Math.max(...atoms.map(a => a.y))
        };
        const extent = [...atoms, ...strokes.flatMap(s => [s.a, s.b]), ...labels.flatMap(box => corners(box))];
        const left = Math.min(...extent.map(p => p.x));
        const right = Math.max(...extent.map(p => p.x));
        const top = Math.min(...extent.map(p => p.y));
        const bottom = Math.max(...extent.map(p => p.y));
        const exterior = { ...label, x: right + gap * 8, y: bottom + gap * 8 };
        const escape = search(exterior, false, true);
        const step = Math.max(label.height + gap * 4, 12 * scale);
        const candidates: AnnotationLabelBox[] = [exterior];
        for (let ring = 1; ring <= 6; ring++) {
          for (let direction = 0; direction < 32; direction++) {
            const angle = direction * Math.PI / 16;
            candidates.push({ ...label, x: label.x + Math.cos(angle) * ring * step, y: label.y + Math.sin(angle) * ring * step });
          }
        }
        // All four exterior shelves are available, including beyond the original frame.
        for (let i = 0; i <= labels.length; i++) {
          candidates.push(
            { ...label, x: left - label.width - gap * 4 - i * step, y: atom.y - label.height / 2 },
            { ...label, x: right + gap * 4 + i * step, y: atom.y - label.height / 2 },
            { ...label, x: atom.x - label.width / 2, y: top - label.height - gap * 4 - i * step },
            { ...label, x: atom.x - label.width / 2, y: bottom + gap * 4 + i * step }
          );
        }
        const clearSlots = candidates.filter(slot => {
          charge(1 + labels.length + atomBoxes.length + strokes.length);
          const box = padded(slot);
          // An enclosed atom cannot reach an exterior slot. Still try slots inside the
          // molecule before deciding that a crossing is necessary.
          if (!escape.length && (box.x < molecularBounds.left ||
              box.y < molecularBounds.top ||
              box.x + box.width > molecularBounds.right ||
              box.y + box.height > molecularBounds.bottom)) return false;
          return validSlot(slot) && !labelBoxes.some((other, i) => labels[i].index !== atom.index && annotationLabelBoxesOverlap(box, other)) &&
            !atomBoxes.some(other => annotationLabelBoxesOverlap(box, other)) &&
            !strokes.some(s => segmentIntersectsBox(s.a, s.b, box));
        }).sort((a, b) => Math.hypot(a.x - label.x, a.y - label.y) - Math.hypot(b.x - label.x, b.y - label.y));
        for (const slot of clearSlots) {
          charge(1);
          // Existing leaders may cross in a degenerate drawing; bonds and text stay hard
          // obstacles. A previous route must never make an accessible atom look enclosed.
          points = search(slot, false);
          if (!points.length) continue;
          Object.assign(label, slot);
          break;
        }
        if (!points.length) {
          // Only bond geometry can justify a crossing, independently of prior routes or text.
          if (escape.length) {
            points = escape;
            Object.assign(label, exterior);
          } else {
            crossesBonds = true;
            points = visibleFallback();
          }
        }
        labelBoxes[labels.indexOf(label)] = padded(label);
      }
    } catch (error) {
      if (!(error instanceof WorkLimitReached)) throw error;
      limited = true;
      placeClearOfLabels(label);
      points = visibleFallback();
      crossesBonds = straightCrossesBonds(points[0], points[points.length - 1]);
      labelBoxes[labels.indexOf(label)] = padded(label);
    }
    totalWork += labelWork;
    workByIndex.set(atom.index, { work: labelWork, limited });
    // Guard every route, including short or degenerate visibility-graph paths.
    if (points.length < 2 || points.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y)) ||
        !points.some(p => Math.hypot(p.x - points[0].x, p.y - points[0].y) >= minimumLength)) {
      points = visibleFallback();
    }
    targets.set(atom.index, points[points.length - 1]);
    result.push({ index: atom.index, points, crossesBonds, label: { x: label.x, y: label.y, width: label.width, height: label.height } });
    for (let i = 1; i < points.length; i++) previous.push({ a: points[i - 1], b: points[i] });
  }
  const routes = new Map(result.map(route => [route.index, route]));
  const leaders = labels.flatMap(label => routes.has(label.index) ? [routes.get(label.index)!] : []);
  return {
    leaders,
    work: leaders.map(leader => workByIndex.get(leader.index)!.work),
    limited: leaders.map(leader => workByIndex.get(leader.index)!.limited),
    totalWork
  };
}
