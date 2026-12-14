import { describe, expect, it } from "vitest";
import type { GraphicObject, Point } from "@chemdraft/chem-core";
import { planNativeArtVisual } from "@chemdraft/layout-engine";
import { DRAWN_BIOSHAPE_TYPES, bioshapeOutline, isDrawnBioshapeType, type BioshapePathNode } from "./bioshapeGeometry";
import { bioshapePathNodes, bioshapePlacement } from "./bioshapes";
import { cdxmlToCssPx } from "./coordinates";

/** Width x height pairs: upright, wide, very tall, very wide, square and tiny frames. */
const FRAMES: readonly [number, number][] = [[60, 80], [80, 60], [30, 100], [100, 30], [200, 40], [50, 50], [12, 12], [1, 1]];

/** The path the art engine draws for the nodes as a closed Bezier graphic in a width x height frame. */
function drawnPathD(nodes: BioshapePathNode[], width: number, height: number): string {
  const graphic: GraphicObject = { id: "outline", type: "graphic", graphicKind: "path", x: 0, y: 0, width, height, rotation: 0,
    style: {}, data: { artPathKind: "bezier", pathNodes: nodes, pathClosed: true } };
  return planNativeArtVisual(graphic, { coordinateSpace: "page" }).pathD ?? "";
}

function everyPoint(nodes: readonly BioshapePathNode[]): Point[] {
  return nodes.flatMap(node => [node.point, ...(node.inControl ? [node.inControl] : []), ...(node.outControl ? [node.outControl] : [])]);
}

function cubic(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point {
  const u = 1 - t;
  return {
    x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
    y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y
  };
}

/** The closed outline sampled as a polygon, segment by segment as the art engine draws it. */
function sampled(nodes: readonly BioshapePathNode[], steps = 16): Point[] {
  const points: Point[] = [];
  for (let index = 0; index < nodes.length; index += 1) {
    const from = nodes[index], to = nodes[(index + 1) % nodes.length];
    if (from.outControl || to.inControl) {
      for (let step = 0; step < steps; step += 1) points.push(cubic(from.point, from.outControl ?? from.point, to.inControl ?? to.point, to.point, step / steps));
    } else points.push(from.point);
  }
  return points;
}

function area(polygon: readonly Point[]): number {
  let sum = 0;
  for (let index = 0; index < polygon.length; index += 1) {
    const a = polygon[index], b = polygon[(index + 1) % polygon.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

function bounds(points: readonly Point[]) {
  const xs = points.map(point => point.x), ys = points.map(point => point.y);
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
}

describe("bioshape outlines", () => {
  it("names the eight drawn types", () => {
    expect([...DRAWN_BIOSHAPE_TYPES]).toEqual(["Immunoglobin", "Receptor", "1SubstrateEnzyme", "2SubstrateEnzyme", "GProteinAlpha", "GProteinBeta", "GProteinGamma", "Cloud"]);
    expect(isDrawnBioshapeType("Cloud")).toBe(true);
    expect(isDrawnBioshapeType("Golgi")).toBe(false);
    expect(isDrawnBioshapeType(undefined)).toBe(false);
  });

  for (const type of DRAWN_BIOSHAPE_TYPES) {
    describe(type, () => {
      it.each(FRAMES)("is a closed, finite path inside a %d x %d frame, filling it", (width, height) => {
        for (const mirrored of [false, true]) {
          const nodes = bioshapeOutline(type, { width, height, mirrored });
          expect(nodes.length).toBeGreaterThanOrEqual(3);
          const points = everyPoint(nodes);
          const tolerance = 1e-9 * Math.max(width, height);
          for (const point of points) {
            expect(Number.isFinite(point.x) && Number.isFinite(point.y)).toBe(true);
            // Every point and control point is inside the frame, so the curve (inside their hull) is too.
            expect(point.x).toBeGreaterThanOrEqual(-tolerance);
            expect(point.y).toBeGreaterThanOrEqual(-tolerance);
            expect(point.x).toBeLessThanOrEqual(width + tolerance);
            expect(point.y).toBeLessThanOrEqual(height + tolerance);
          }
          // Closed: the art engine draws one subpath, ending in Z, with no node repeated at its end.
          const pathD = drawnPathD(nodes, width, height);
          expect(pathD.trim()).toMatch(/^M[^MZ]+Z$/i);
          expect(pathD).not.toMatch(/NaN|Infinity/);
          const first = nodes[0].point, last = nodes[nodes.length - 1].point;
          expect(Math.hypot(first.x - last.x, first.y - last.y)).toBeGreaterThan(0);
          // It is a shape, not a sliver: it spans most of the frame and encloses real area.
          const drawn = sampled(nodes);
          const box = bounds(drawn);
          expect(box.right - box.left).toBeGreaterThan(0.75 * width);
          expect(box.bottom - box.top).toBeGreaterThan(0.75 * height);
          expect(area(drawn)).toBeGreaterThan(0.1 * width * height);
        }
      });
    });
  }

  it("mirrors top to bottom", () => {
    const upright = bioshapeOutline("Receptor", { width: 50, height: 90 });
    const mirrored = bioshapeOutline("Receptor", { width: 50, height: 90, mirrored: true });
    expect(mirrored.map(node => node.point)).toEqual(upright.map(node => ({ x: node.point.x, y: 90 - node.point.y })));
  });

  it("widens an antibody's stem with NeckWidth and a receptor's pocket with its pocket width", () => {
    const stemWidth = (neckWidth?: number) => {
      const bottom = bioshapeOutline("Immunoglobin", { width: 60, height: 80, neckWidth }).filter(node => Math.abs(node.point.y - 80) < 1e-9);
      return Math.max(...bottom.map(node => node.point.x)) - Math.min(...bottom.map(node => node.point.x));
    };
    expect(stemWidth(16)).toBeGreaterThan(stemWidth(6));
    const pocketDepth = (pocketWidth: number) => Math.max(...bioshapeOutline("Receptor", { width: 50, height: 90, pocketWidth })
      .filter(node => Math.abs(node.point.x - 25) < 1e-9).map(node => node.point.y).filter(y => y < 40));
    expect(pocketDepth(20)).toBeGreaterThan(pocketDepth(8));
  });

  it("is the same outline every time", () => {
    for (const type of DRAWN_BIOSHAPE_TYPES) {
      expect(bioshapeOutline(type, { width: 70, height: 45 })).toEqual(bioshapeOutline(type, { width: 70, height: 45 }));
    }
  });
});

describe("bioshape placement", () => {
  const rotate = (point: Point, centre: Point, degrees: number): Point => {
    const radians = degrees * Math.PI / 180, cos = Math.cos(radians), sin = Math.sin(radians);
    return { x: centre.x + (point.x - centre.x) * cos - (point.y - centre.y) * sin, y: centre.y + (point.x - centre.x) * sin + (point.y - centre.y) * cos };
  };
  const px = (point: Point): Point => ({ x: cdxmlToCssPx(point.x), y: cdxmlToCssPx(point.y) });

  it("draws in the BoundingBox, unturned: a box alone is the area the shape occupies", () => {
    const placed = { type: "Receptor", frame: { x: cdxmlToCssPx(130), y: cdxmlToCssPx(40), width: cdxmlToCssPx(50), height: cdxmlToCssPx(90) },
      rotation: 0, mirrored: false, placedBy: "box" };
    expect(bioshapePlacement({ BioShapeType: "Receptor", BoundingBox: "130 40 180 130" })).toEqual(placed);
    expect(bioshapePlacement({ BioShapeType: "Receptor", BoundingBox: "130 40 180 130", RotationAngle: "30" })).toEqual(placed);
  });

  it.each([
    // Turned 53.13 degrees; the minor axis at right angles, clockwise of the major one.
    ["Receptor", "120 320 0", "144 352 0", "96 338 0", 40, 30, Math.atan2(32, 24) * 180 / Math.PI, false],
    // Pointing left: a half turn.
    ["Cloud", "300 320 0", "250 320 0", "300 300 0", 50, 20, 180, false],
    // Pointing up with the minor axis on the other side: mirrored.
    ["Immunoglobin", "450 320 0", "450 280 0", "420 320 0", 40, 30, -90, true]
  ] as const)("draws a %s placed by axes centred on Center3D, along the major axis", (type, centre, major, minor, halfMajor, halfMinor, rotation, mirrored) => {
    const attributes = { BioShapeType: type, Center3D: centre, MajorAxisEnd3D: major, MinorAxisEnd3D: minor };
    const placement = bioshapePlacement(attributes)!;
    expect(placement.type).toBe(type);
    expect(placement.placedBy).toBe("axes");
    expect(placement.rotation).toBeCloseTo(rotation, 9);
    expect(placement.mirrored).toBe(mirrored);
    const [cx, cy] = centre.split(" ").map(Number);
    const c = px({ x: cx, y: cy });
    expect(placement.frame.x + placement.frame.width / 2).toBeCloseTo(c.x, 9);
    expect(placement.frame.y + placement.frame.height / 2).toBeCloseTo(c.y, 9);
    expect(placement.frame.width).toBeCloseTo(cdxmlToCssPx(2 * halfMajor), 9);
    expect(placement.frame.height).toBeCloseTo(cdxmlToCssPx(2 * halfMinor), 9);
    // Turned about its centre, the frame's right-edge midpoint lands on MajorAxisEnd3D and its
    // bottom-edge midpoint (top, when mirrored) on MinorAxisEnd3D: the outline faces the way the axes do.
    const [mx, my] = major.split(" ").map(Number);
    const [nx, ny] = minor.split(" ").map(Number);
    const rightMid = rotate({ x: placement.frame.x + placement.frame.width, y: c.y }, c, placement.rotation);
    expect(rightMid.x).toBeCloseTo(px({ x: mx, y: my }).x, 6);
    expect(rightMid.y).toBeCloseTo(px({ x: mx, y: my }).y, 6);
    const minorMid = rotate({ x: c.x, y: mirrored ? placement.frame.y : placement.frame.y + placement.frame.height }, c, placement.rotation);
    expect(minorMid.x).toBeCloseTo(px({ x: nx, y: ny }).x, 6);
    expect(minorMid.y).toBeCloseTo(px({ x: nx, y: ny }).y, 6);
    // The page-space nodes are the outline in that frame, mirrored when the axes say so.
    const nodes = bioshapePathNodes(placement, attributes);
    const local = bioshapeOutline(type, { width: placement.frame.width, height: placement.frame.height, mirrored });
    expect(nodes.map(node => node.point)).toEqual(local.map(node => ({ x: node.point.x + placement.frame.x, y: node.point.y + placement.frame.y })));
    for (const point of everyPoint(nodes)) {
      expect(point.x).toBeGreaterThanOrEqual(placement.frame.x - 1e-9);
      expect(point.x).toBeLessThanOrEqual(placement.frame.x + placement.frame.width + 1e-9);
    }
  });

  it("takes a missing minor axis as long as the major one, and prefers the axes to a BoundingBox", () => {
    const placement = bioshapePlacement({ BioShapeType: "Cloud", Center3D: "100 100 0", MajorAxisEnd3D: "130 100 0", BoundingBox: "0 0 10 10" })!;
    expect(placement.frame.width).toBeCloseTo(cdxmlToCssPx(60), 9);
    expect(placement.frame.height).toBeCloseTo(cdxmlToCssPx(60), 9);
    expect(placement.mirrored).toBe(false);
  });

  it("gives no placement to an undrawn type or to a drawn type with no area to draw in", () => {
    expect(bioshapePlacement({ BioShapeType: "Golgi", BoundingBox: "0 0 50 50" })).toBeUndefined();
    expect(bioshapePlacement({ BioShapeType: "Cloud", p: "10 10" })).toBeUndefined();
    expect(bioshapePlacement({ BioShapeType: "Cloud", Head3D: "10 10 0", Tail3D: "60 10 0" })).toBeUndefined();
    expect(bioshapePlacement({ BioShapeType: "Cloud", BoundingBox: "10 10 60 10" })).toBeUndefined();
    expect(bioshapePlacement({ BioShapeType: "Cloud", Center3D: "10 10 0", MajorAxisEnd3D: "10 10 0" })).toBeUndefined();
    expect(bioshapePlacement({ BioShapeType: "Cloud" })).toBeUndefined();
  });

  it("reads NeckWidth and EnzymeReceptorSize in points", () => {
    const placement = bioshapePlacement({ BioShapeType: "Immunoglobin", BoundingBox: "0 0 60 80" })!;
    const narrow = bioshapePathNodes(placement, { NeckWidth: "4" });
    const wide = bioshapePathNodes(placement, { NeckWidth: "12" });
    expect(narrow).toEqual(bioshapeOutline("Immunoglobin", { width: placement.frame.width, height: placement.frame.height, neckWidth: cdxmlToCssPx(4) }));
    expect(wide).not.toEqual(narrow);
    // A malformed or non-positive value is ignored.
    expect(bioshapePathNodes(placement, { NeckWidth: "-3" })).toEqual(bioshapePathNodes(placement, {}));
  });
});
