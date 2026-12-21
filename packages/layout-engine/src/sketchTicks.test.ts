import { createHash } from "node:crypto";
import { createEmptyDocument, type MoleculeObject } from "@chemdraft/chem-core";
import { describe, expect, it } from "vitest";
import { planPageSvgRender } from "./index";
import { sketchRegressionMolecule } from "./sketchRegression.fixture";
import { moleculeSketchTickPath } from "./sketchTicks";
import { elementFragments } from "./testing";

const render = (object: MoleculeObject) => planPageSvgRender({
  ...createEmptyDocument({ now: "2026-01-01T00:00:00.000Z" }).pages[0]!, objects: [object]
});
const fragments = (object: MoleculeObject) => render(object).fragments.flatMap(elementFragments);
const marks = (object: MoleculeObject) => fragments(object).filter((f) => f.attrs.class === "native-molecule-sketch");
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const points = (d: unknown) => {
  const numbers = String(d).match(/-?\d+(?:\.\d+)?/g)!.map(Number);
  return Array.from({ length: numbers.length / 2 }, (_, i) => ({ x: numbers[2 * i]!, y: numbers[2 * i + 1]! }));
};
const tickCenterline = (hull: ReturnType<typeof points>) => ({
  start: { x: (hull[0]!.x + hull[7]!.x) / 2, y: (hull[0]!.y + hull[7]!.y) / 2 },
  end: { x: (hull[3]!.x + hull[4]!.x) / 2, y: (hull[3]!.y + hull[4]!.y) / 2 }
});

function tickMolecule(style: "hashed" | "dashed", seed = 7, roughness = 1.25, length = 60, label = false) {
  const object = sketchRegressionMolecule(true);
  object.atoms = object.atoms.slice(0, 2);
  object.atoms[1] = { ...object.atoms[1]!, x: 40 + length, element: label ? "N" : "C" };
  object.bonds = [{ ...object.bonds[0]!, display: { bondStyle: style } }];
  object.style.visualEffects = [{ kind: "sketch", seed, roughness, bowing: 1 }];
  return object;
}

describe("seeded sketch hash/dash ink", () => {
  for (const style of ["hashed", "dashed"] as const) {
    it(`${style}: deterministic, seed-sensitive, with no clean underdrawing or chemistry changes`, () => {
      const object = tickMolecule(style);
      const before = JSON.stringify(object);
      expect(render(object)).toEqual(render(structuredClone(object)));
      expect(marks(object)).not.toEqual(marks(tickMolecule(style, 8)));
      expect(marks(object).length).toBeGreaterThan(1);
      // Default Sketch ink retains its original appearance under the Synthetic preset.
      expect(marks(object).every((f) => f.attrs.stroke === "none" && f.attrs.fill === "#111111")).toBe(true);
      expect(fragments(object).some((f) => f.attrs.class === "native-bond-hash" || f.attrs["stroke-dasharray"])).toBe(false);
      expect(JSON.stringify(object)).toBe(before);
      const off = structuredClone(object); off.style.visualEffects = [];
      const targets = (o: MoleculeObject) => fragments(o).filter((f) => String(f.attrs.class).includes("hit-target") || f.attrs.class === "native-bond-hover-decorator");
      expect(targets(object)).toEqual(targets(off));
    });

    it(`${style}: zero roughness uses precisely the unjittered source marks`, () => {
      const object = tickMolecule(style, 7, 0);
      const off = structuredClone(object); off.style.visualEffects = [];
      const clean = fragments(off).filter((f) => f.attrs.class === "native-bond-hash");
      if (style === "hashed") {
        const rounded = (value: unknown) => Number(Number(value).toFixed(3));
        expect(marks(object).map((f) => f.attrs.d)).toEqual(clean.map((f) =>
          `M ${rounded(f.attrs.x1)} ${rounded(f.attrs.y1)} L ${rounded(f.attrs.x2)} ${rounded(f.attrs.y2)}`
        ));
      } else {
        // Since #655 b r18 the 4.4/3.6 pattern is fitted to the 60-unit line, dash and gap shrunk together so its eighth
        // dash ends whole at the line's end (it was cut to 4 units): 4.37 and 3.576.
        expect(marks(object).map((f) => f.attrs.d)).toEqual(Array.from({ length: 8 }, (_, i) =>
          `M ${Number((40 + i * 7.946).toFixed(3))} 40 L ${Number((40 + i * 7.946 + 4.37).toFixed(3))} 40`
        ));
      }
      expect(marks(object).every((f) => f.attrs.fill === "none")).toBe(true);
    });

    it(`${style}: control hulls never touch, widen monotonically for hashes, and respect label cutoffs`, () => {
      for (const length of [6, 12, 28, 60, 120]) {
        for (const label of [false, true]) {
          for (const roughness of [0.1, 1.25, 5]) {
            for (const seed of [1, 7, 23, 91]) {
              const object = tickMolecule(style, seed, roughness, length, label);
              const hit = fragments(object).find((f) => f.attrs.class === "native-bond-hit-target");
              if (!hit) continue; // A bond completely hidden by a label has no visible ink.
              let previousMaxX = -Infinity;
              let previousWidth = 0;
              for (const mark of marks(object)) {
                const hull = points(mark.attrs.d);
                const minX = Math.min(...hull.map((p) => p.x));
                const maxX = Math.max(...hull.map((p) => p.x));
                expect(minX).toBeGreaterThan(previousMaxX);
                expect(minX).toBeGreaterThanOrEqual(Number(hit.attrs.x1) - 0.001);
                expect(maxX).toBeLessThanOrEqual(Number(hit.attrs.x2) + 0.001);
                previousMaxX = maxX;
                if (style === "hashed") {
                  const width = Math.max(...hull.map((p) => p.y)) - Math.min(...hull.map((p) => p.y));
                  // Very short native hashes already have equal widths (the pen is wider
                  // than their nominal flare); never reverse either profile.
                  expect(width).toBeGreaterThanOrEqual(previousWidth - 0.001);
                  previousWidth = width;
                }
              }
            }
          }
        }
      }
    });
  }

  it("recolours hash/dash ink and atom labels while retaining default ink and seeded geometry elsewhere", () => {
    const object = sketchRegressionMolecule(true);
    const before = marks(object);
    const recoloured = { ...object, style: { ...object.style,
      bondColors: { hash: "#ab1234", dash: "#000000" }, atomLabelColors: { c: "#267a38" }
    } };
    const after = marks(recoloured);
    expect(after.map(mark => mark.attrs.d)).toEqual(before.map(mark => mark.attrs.d));
    const inks = after.map(mark => {
      const hull = points(mark.attrs.d);
      const expected = Math.min(...hull.map(point => point.y)) >= 100 ? "#111111"
        : Math.max(...hull.map(point => point.x)) <= 100 ? "#ab1234" : "#000000";
      const ink = mark.attrs.stroke === "none" ? mark.attrs.fill : mark.attrs.stroke;
      expect(ink).toBe(expected);
      return ink;
    });
    expect(new Set(inks)).toEqual(new Set(["#111111", "#ab1234", "#000000"]));
    expect(fragments(recoloured).find(fragment => fragment.key === "label-sketch-regression-c")?.attrs.fill).toBe("#267a38");
  });

  it("keeps disjoint ink cells on rotated and reversed bonds", () => {
    for (const style of ["hashed", "dashed"] as const) {
      for (const degrees of [-135, -45, 90, 180]) {
        const radians = degrees * Math.PI / 180;
        const ux = Math.cos(radians), uy = Math.sin(radians);
        const object = tickMolecule(style);
        object.atoms[1] = { ...object.atoms[1]!, x: 40 + 60 * ux, y: 40 + 60 * uy };
        let previousEnd = -Infinity;
        for (const mark of marks(object)) {
          const distances = points(mark.attrs.d).map((p) => (p.x - 40) * ux + (p.y - 40) * uy);
          expect(Math.min(...distances)).toBeGreaterThan(previousEnd);
          expect(Math.min(...distances)).toBeGreaterThanOrEqual(-0.002);
          expect(Math.max(...distances)).toBeLessThanOrEqual(60.002);
          previousEnd = Math.max(...distances);
        }
      }
    }
  });

  it("replaces a joined terminal hash polygon with one bounded pen mark", () => {
    const object = tickMolecule("hashed");
    object.style.bondLengthPx = 28;
    object.style.bondHashSpacingPx = 9;
    object.atoms = [
      { ...object.atoms[0]!, x: 275.1499818530336, y: 337.37075656112074 },
      { ...object.atoms[1]!, x: 292.3483233769756, y: 359.4537761410923 },
      { id: "next", element: "C", x: 320.3566949143234, y: 359.68028607004834, formalCharge: 0 }
    ];
    object.bonds.push({ id: "next-bond", fromAtomId: "b", toAtomId: "next", order: "single" });
    const off = structuredClone(object); off.style.visualEffects = [];
    const clean = fragments(off).filter((f) => f.attrs.class === "native-bond-hash");
    expect(clean).toHaveLength(5);
    expect(clean[4]!.tag).toBe("polygon");
    const ink = marks(object).filter((f) => f.attrs.fill !== "none");
    expect(ink).toHaveLength(5);
    const ux = (object.atoms[1]!.x - object.atoms[0]!.x) / 28;
    const uy = (object.atoms[1]!.y - object.atoms[0]!.y) / 28;
    let previousEnd = -Infinity;
    for (const mark of ink) {
      const distances = points(mark.attrs.d).map((p) => (p.x - object.atoms[0]!.x) * ux + (p.y - object.atoms[0]!.y) * uy);
      expect(Math.min(...distances)).toBeGreaterThan(previousEnd);
      previousEnd = Math.max(...distances);
    }
    expect(fragments(object).some((f) => f.attrs.class === "native-bond-hash")).toBe(false);
  });

  it("keeps angular, relative length, axial and weight jitter independent of mark length", () => {
    const centerline = (length: number, roughness: number) => {
      const path = moleculeSketchTickPath({
        source: { x1: 50 - length / 2, y1: 0, x2: 50 + length / 2, y2: 0 },
        axis: { x1: 0, y1: 0, x2: 100, y2: 0 }, cellStart: 0, cellEnd: 100,
        lengthVariation: length * 0.25, identity: "bond:0", hashed: false
      }, { seed: 7, roughness, bowing: 1, color: "#111111", strokeWidth: 1.5 });
      const p = points(path.d);
      const { start, end } = tickCenterline(p);
      return {
        angle: Math.atan2(end.y - start.y, end.x - start.x),
        ratio: Math.hypot(end.x - start.x, end.y - start.y) / length,
        shift: (start.x + end.x) / 2 - 50,
        weights: [Math.hypot(p[0]!.x - p[7]!.x, p[0]!.y - p[7]!.y), Math.hypot(p[3]!.x - p[4]!.x, p[3]!.y - p[4]!.y)]
      };
    };
    const short = centerline(4, 1.25), long = centerline(12, 1.25), half = centerline(12, 0.625);
    expect(short.angle).toBeCloseTo(long.angle, 3);
    expect(short.ratio).toBeCloseTo(long.ratio, 3);
    expect(short.shift).toBeCloseTo(long.shift, 3);
    expect(short.weights[0]).toBeCloseTo(long.weights[0]!, 2);
    expect(short.weights[1]).toBeCloseTo(long.weights[1]!, 2);
    expect(Math.abs(long.angle)).toBeLessThanOrEqual(14.1 * Math.PI / 180);
    expect(long.ratio).toBeGreaterThanOrEqual(0.75);
    expect(long.ratio).toBeLessThanOrEqual(1.25);
    expect(Math.abs(long.shift)).toBeLessThanOrEqual(1.3);
    for (const weight of long.weights) {
      expect(weight).toBeGreaterThanOrEqual(1.5 * 0.6 - 0.002);
      expect(weight).toBeLessThanOrEqual(1.5 * 1.4 + 0.002);
    }
    expect(half.angle).toBeCloseTo(long.angle / 2, 3);
    expect(half.ratio - 1).toBeCloseTo((long.ratio - 1) / 2, 3);
    expect(half.shift).toBeCloseTo(long.shift / 2, 3);
    expect(half.weights[0]! - 1.5).toBeCloseTo((long.weights[0]! - 1.5) / 2, 2);
  });

  it("keeps zero-length hash and dash sources finite", () => {
    for (const hashed of [true, false]) {
      const path = moleculeSketchTickPath({
        source: { x1: 50, y1: 0, x2: 50, y2: 0 },
        axis: { x1: 0, y1: 0, x2: 100, y2: 0 },
        // A narrow hash cell drives its tilt-fit bisection to zero, exercising the degenerate
        // source direction used by the hashed axial-coordinate calculation.
        cellStart: hashed ? 49.5 : 0, cellEnd: hashed ? 50.5 : 100,
        lengthVariation: 4, identity: `zero:${hashed}`, hashed
      }, { seed: 7, roughness: 1.25, bowing: 1, color: "#111111", strokeWidth: 1.5 });
      expect(path.d).not.toMatch(/NaN|Infinity/);
    }
  });

  it("saturates tick jitter at roughness 2.5 and caps tilt at 28 degrees", () => {
    const tick = (hashed: boolean) => ({
      source: hashed
        ? { x1: 50, y1: -10, x2: 50, y2: 10 }
        : { x1: 40, y1: 0, x2: 60, y2: 0 },
      axis: { x1: 0, y1: 0, x2: 100, y2: 0 },
      cellStart: 0, cellEnd: 100, lengthVariation: 20, identity: `saturation:${hashed}`, hashed
    });
    const parameters = (seed: number, roughness: number) =>
      ({ seed, roughness, bowing: 1, color: "#111111", strokeWidth: 1.5 });

    for (const hashed of [true, false]) {
      expect(moleculeSketchTickPath(tick(hashed), parameters(7, 2.5)))
        .toEqual(moleculeSketchTickPath(tick(hashed), parameters(7, 10)));
    }

    const tilts = Array.from({ length: 512 }, (_, seed) => {
      const { start, end } = tickCenterline(points(moleculeSketchTickPath(
        tick(false), parameters(seed, 2.5)
      ).d));
      return Math.abs(Math.atan2(end.y - start.y, end.x - start.x) * 180 / Math.PI);
    });
    expect(Math.max(...tilts)).toBeLessThanOrEqual(28.1);
  });

  it("realises wild tilt and length variation on a penicillin-sized hash without flattening or touching", () => {
    const object = tickMolecule("hashed", 7, 1.25, 28);
    object.style.bondLengthPx = 28;
    object.style.bondBoldWidths = { hash: 12 };
    object.style.bondHashSpacings = { hash: 8 };
    const off = structuredClone(object); off.style.visualEffects = [];
    const clean = fragments(off).filter((f) => f.attrs.class === "native-bond-hash");
    const ink = marks(object);
    expect(ink).toHaveLength(5);
    expect(ink).toHaveLength(clean.length);
    const angles: number[] = [], lengthRatios: number[] = [];
    let previousEnd = -Infinity, previousWidth = 0;
    ink.forEach((mark, index) => {
      const hull = points(mark.attrs.d);
      const { start, end } = tickCenterline(hull);
      angles.push(Math.atan2(end.x - start.x, start.y - end.y) * 180 / Math.PI);
      const source = clean[index]!.attrs;
      const originalLength = Math.hypot(Number(source.x2) - Number(source.x1), Number(source.y2) - Number(source.y1));
      lengthRatios.push(Math.hypot(end.x - start.x, end.y - start.y) / originalLength);
      const minX = Math.min(...hull.map((p) => p.x)), maxX = Math.max(...hull.map((p) => p.x));
      const width = Math.max(...hull.map((p) => p.y)) - Math.min(...hull.map((p) => p.y));
      expect(minX).toBeGreaterThan(previousEnd);
      expect(minX).toBeGreaterThanOrEqual(40);
      expect(maxX).toBeLessThanOrEqual(68);
      expect(width).toBeGreaterThanOrEqual(previousWidth - 0.001);
      expect(Math.abs(angles[index]!)).toBeLessThanOrEqual(14.1);
      // End caps fit as a whole: they remain parallel to the bond, never point-clipped.
      expect(hull[0]!.y).toBe(hull[7]!.y);
      expect(hull[3]!.y).toBe(hull[4]!.y);
      previousEnd = maxX; previousWidth = width;
    });
    expect(Math.max(...angles) - Math.min(...angles)).toBeGreaterThanOrEqual(10);
    expect(Math.max(...lengthRatios) - Math.min(...lengthRatios)).toBeGreaterThanOrEqual(0.2);
    expect(render(object)).toEqual(render(structuredClone(object)));
    expect(marks(object)).not.toEqual(marks({ ...object, style: {
      ...object.style, visualEffects: [{ kind: "sketch", seed: 8, roughness: 1.25, bowing: 1 }]
    } }));
  });

  it("matches render digests with original default Sketch ink and preserves seeded stroke geometry", () => {
    // #655 b changed these three digests: the N and O labels' bonds end a margin from each glyph's own ink. In
    // r17 the first changed again, only in its unlabelled carbons' joins (a miter or bevel polygon, not a disc). In
    // r18 all three changed again: each join is drawn as a path (a bend's one pentagon out to the miter, a branch
    // point's polygon through the lines' corners), and the dashed bond's pattern is fitted to its line (seven whole
    // dashes of 3.972 where six of 4.4 ended in a cut one); with seven dashes the sketch's seeded stream, which runs
    // over every mark of the molecule's base path, gives every stroke new jitter. The third holds marks alone, no
    // join, so only the dashes changed it.
    expect(digest(render(sketchRegressionMolecule(false)))).toBe("71d80feda2d8e697126486741609e06c0d783ea1a07c6f86458fe1f4f3b12329");
    const noTicks = sketchRegressionMolecule(true); noTicks.bonds = noTicks.bonds.slice(2);
    // With no per-bond recolouring, retain the original #111111 Sketch render byte for byte (in r17 its carbon joins
    // alone changed, from discs to miter or bevel polygons; in r18 again those joins alone, now paths).
    expect(digest(render(noTicks))).toBe("c27f162d077bba879792366c7beeb854b528119e7be238a26cff0689528946de");
    // Ordinary/wedge/double/triple/ring strokes AFTER hashes/dashes retain their random stream.
    const mixed = marks(sketchRegressionMolecule(true)).flatMap((f) => String(f.attrs.d).split("M")
      .filter((p) => p.trim() && Number(p.trim().split(/\s+/)[1]) >= 100).map((p) => "M" + p));
    expect(digest(mixed)).toBe("467a22ccfe396f2b57873e1d5a1edb29e036e64035f0b867a0c949bb81060e00");
  });
});
