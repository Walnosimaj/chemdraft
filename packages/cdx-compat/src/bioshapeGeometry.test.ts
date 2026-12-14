import { describe, expect, it } from "vitest";
import type { GraphicObject, Point } from "@chemdraft/chem-core";
import { planNativeArtVisual } from "@chemdraft/layout-engine";
import { BIOSHAPE_MAX_OUTLINE_NODES, DNA_MAX_TURNS, DRAWN_BIOSHAPE_TYPES, MEMBRANE_MAX_ELEMENTS, bioshapeOutline, dnaDrawingParameters, isDrawnBioshapeType, runsAlongWidth, type BioshapePathNode } from "./bioshapeGeometry";
import { bioshapePathNodes, bioshapePlacement } from "./bioshapes";
import { cdxmlToCssPx } from "./coordinates";

/** Width x height pairs: upright, wide, very tall, very wide, square and tiny frames, and 50:1 both ways. */
const FRAMES: readonly [number, number][] = [[60, 80], [80, 60], [30, 100], [100, 30], [200, 40], [50, 50], [12, 12], [1, 1], [500, 10], [10, 500]];

/** The types piece C added: long, thin shapes made of repeated parts. */
const LONG_TYPES = ["IonChannel", "MembraneLine", "DNA"] as const;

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

/**
 * The area the renderer fills (nonzero rule, the default for SVG, canvas and PDF paths): on each of
 * `rows` scanlines across the frame, the length where the outline's winding number is not zero. A
 * signed shoelace area would not do: DNA's strands cross, so its outline winds both ways and the
 * signed areas of neighbouring loops cancel.
 */
function filledArea(polygon: readonly Point[], height: number, rows = 400): number {
  let total = 0;
  for (let row = 0; row < rows; row += 1) {
    const y = (row + 0.5) * height / rows;
    const crossings: { x: number; direction: number }[] = [];
    for (let index = 0; index < polygon.length; index += 1) {
      const a = polygon[index], b = polygon[(index + 1) % polygon.length];
      if ((a.y <= y) === (b.y <= y)) continue;
      crossings.push({ x: a.x + (y - a.y) / (b.y - a.y) * (b.x - a.x), direction: b.y > a.y ? 1 : -1 });
    }
    crossings.sort((left, right) => left.x - right.x);
    let wind = 0;
    for (let index = 0; index < crossings.length; index += 1) {
      wind += crossings[index].direction;
      if (wind !== 0 && index + 1 < crossings.length) total += crossings[index + 1].x - crossings[index].x;
    }
  }
  return total * height / rows;
}

function bounds(points: readonly Point[]) {
  const xs = points.map(point => point.x), ys = points.map(point => point.y);
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
}

describe("bioshape outlines", () => {
  it("names the eleven drawn types", () => {
    expect([...DRAWN_BIOSHAPE_TYPES]).toEqual(["Immunoglobin", "Receptor", "1SubstrateEnzyme", "2SubstrateEnzyme", "GProteinAlpha", "GProteinBeta", "GProteinGamma", "Cloud",
      "IonChannel", "MembraneLine", "DNA"]);
    expect(isDrawnBioshapeType("DNA")).toBe(true);
    expect(isDrawnBioshapeType("HelixProtein")).toBe(false);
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
          expect(filledArea(drawn, height)).toBeGreaterThan(0.1 * width * height);
          expect(nodes.length).toBeLessThanOrEqual(BIOSHAPE_MAX_OUTLINE_NODES);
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

describe("ion channel, membrane and DNA outlines", () => {
  const inFrame = (nodes: readonly BioshapePathNode[], frame: { x: number; y: number; width: number; height: number }) => {
    const tolerance = 1e-9 * Math.max(1, frame.width, frame.height, Math.abs(frame.x), Math.abs(frame.y));
    for (const point of everyPoint(nodes)) {
      expect(Number.isFinite(point.x) && Number.isFinite(point.y)).toBe(true);
      expect(point.x).toBeGreaterThanOrEqual(frame.x - tolerance);
      expect(point.x).toBeLessThanOrEqual(frame.x + frame.width + tolerance);
      expect(point.y).toBeGreaterThanOrEqual(frame.y - tolerance);
      expect(point.y).toBeLessThanOrEqual(frame.y + frame.height + tolerance);
    }
  };

  it.each(LONG_TYPES)("keeps a %s closed, finite and inside its frame at 50:1 and 1:50, placed by a box and by axes", type => {
    // Box placement: 500 x 10 points and 10 x 500 points.
    for (const box of ["100 100 600 110", "100 100 110 600"]) {
      const attributes = { BioShapeType: type, BoundingBox: box, MembraneElementSize: "4", DNAWaveLength: "12" };
      const placement = bioshapePlacement(attributes)!;
      expect(placement.placedBy).toBe("box");
      const nodes = bioshapePathNodes(placement, attributes);
      inFrame(nodes, placement.frame);
      expect(drawnPathD(nodes, placement.frame.width, placement.frame.height).trim()).toMatch(/^M[^MZ]+Z$/i);
      expect(nodes.length).toBeLessThanOrEqual(BIOSHAPE_MAX_OUTLINE_NODES);
    }
    // Axis placement: a 50:1 frame turned 30 degrees, a 1:50 one, and a mirrored one.
    const axes: [string, string, string][] = [
      ["300 300 0", `${300 + 250 * Math.cos(Math.PI / 6)} ${300 + 250 * Math.sin(Math.PI / 6)} 0`, `${300 - 5 * Math.sin(Math.PI / 6)} ${300 + 5 * Math.cos(Math.PI / 6)} 0`],
      ["300 300 0", "305 300 0", "300 550 0"],
      ["300 300 0", "550 300 0", "300 295 0"]
    ];
    for (const [Center3D, MajorAxisEnd3D, MinorAxisEnd3D] of axes) {
      const attributes = { BioShapeType: type, Center3D, MajorAxisEnd3D, MinorAxisEnd3D };
      const placement = bioshapePlacement(attributes)!;
      expect(placement.placedBy).toBe("axes");
      const nodes = bioshapePathNodes(placement, attributes);
      inFrame(nodes, placement.frame);
      expect(nodes).toEqual(translateLocal(bioshapeOutline(type, { width: placement.frame.width, height: placement.frame.height, mirrored: placement.mirrored }), placement.frame));
      expect(nodes.length).toBeLessThanOrEqual(BIOSHAPE_MAX_OUTLINE_NODES);
    }
    expect(bioshapePlacement({ BioShapeType: type, Center3D: "300 300 0", MajorAxisEnd3D: "550 300 0", MinorAxisEnd3D: "300 295 0" })!.mirrored).toBe(true);
  });

  it("caps a very long membrane at MEMBRANE_MAX_ELEMENTS lipids per leaflet, and DNA at DNA_MAX_TURNS turns", () => {
    for (const [width, height] of [[100000, 10], [10, 100000], [1e7, 1]]) {
      for (const type of LONG_TYPES) {
        const nodes = bioshapeOutline(type, { width, height, elementSize: 0.01, waveLength: 0.01 });
        expect(nodes.length).toBeLessThanOrEqual(BIOSHAPE_MAX_OUTLINE_NODES);
        for (const point of everyPoint(nodes)) expect(Number.isFinite(point.x) && Number.isFinite(point.y)).toBe(true);
      }
      // One head top per lipid on each face of the membrane.
      const membrane = bioshapeOutline("MembraneLine", { width, height });
      const thin = width >= height ? "y" : "x", thickness = Math.min(width, height);
      expect(membrane.filter(node => Math.abs(node.point[thin]) < 1e-9 * thickness).length).toBe(MEMBRANE_MAX_ELEMENTS);
      expect(membrane.filter(node => Math.abs(node.point[thin] - thickness) < 1e-9 * thickness).length).toBe(MEMBRANE_MAX_ELEMENTS);
      // Eight nodes a turn on each strand, plus the rungs' out-and-back nodes.
      const helix = bioshapeOutline("DNA", { width, height });
      expect(helix.length).toBeLessThanOrEqual(2 * (8 * DNA_MAX_TURNS + 1) + 2 * 8 * DNA_MAX_TURNS);
      expect(helix.length).toBeGreaterThanOrEqual(2 * (8 * DNA_MAX_TURNS + 1));
    }
  });

  it("spaces a membrane's lipids by its element size, and turns DNA by its wave length and offset", () => {
    const heads = (elementSize?: number) => bioshapeOutline("MembraneLine", { width: 300, height: 30, elementSize })
      .filter(node => Math.abs(node.point.y) < 1e-9).length;
    expect(heads(10)).toBe(30);
    expect(heads(20)).toBe(15);
    expect(heads(1000)).toBe(1);
    expect(heads(0.5)).toBe(MEMBRANE_MAX_ELEMENTS);
    // Absent, the lipids are 0.42 of a leaflet (here 15) apart: 300 / 6.3 would be 48, over the cap.
    expect(heads()).toBe(MEMBRANE_MAX_ELEMENTS);
    expect(bioshapeOutline("MembraneLine", { width: 63, height: 30 }).filter(node => Math.abs(node.point.y) < 1e-9)).toHaveLength(10);
    const strandNodes = (waveLength?: number) => bioshapeOutline("DNA", { width: 240, height: 40, waveLength, waveOffset: 0 }).length;
    expect(strandNodes(40)).toBeGreaterThan(strandNodes(120));
    expect(bioshapeOutline("DNA", { width: 240, height: 40, waveLength: 60, waveOffset: 0 }))
      .not.toEqual(bioshapeOutline("DNA", { width: 240, height: 40, waveLength: 60, waveOffset: 10 }));
    // With no offset the second strand is the first flipped: the strands cross on the axis.
    const symmetric = bioshapeOutline("DNA", { width: 240, height: 40, waveLength: 60, waveOffset: 0 });
    expect(symmetric[0].point).toEqual({ x: 0, y: 20 + 0.48 * 40 });
  });

  it("widens an ion channel's pore with its pore width, and keeps it a single closed outline", () => {
    const pore = (poreWidth?: number) => {
      const nodes = bioshapeOutline("IonChannel", { width: 60, height: 100, poreWidth });
      // The pore's walls where they turn into the gate (the gate's top is at y = 42).
      const walls = nodes.filter(node => node.point.y > 15 && node.point.y < 40).map(node => node.point.x);
      expect(walls).toHaveLength(2);
      return Math.max(...walls) - Math.min(...walls);
    };
    expect(pore(16)).toBeGreaterThan(pore(6));
    for (const type of LONG_TYPES) {
      const pathD = drawnPathD(bioshapeOutline(type, { width: 120, height: 40 }), 120, 40);
      expect(pathD.match(/M/gi)).toHaveLength(1);
      expect(pathD.match(/Z/gi)).toHaveLength(1);
    }
  });
});

/** Same nodes, point for point and control for control, to nine decimals. */
function expectSameNodes(actual: readonly BioshapePathNode[], expected: readonly BioshapePathNode[]) {
  expect(actual).toHaveLength(expected.length);
  const close = (a: Point | undefined, b: Point | undefined) => {
    expect(a === undefined).toBe(b === undefined);
    if (a && b) { expect(a.x).toBeCloseTo(b.x, 9); expect(a.y).toBeCloseTo(b.y, 9); }
  };
  actual.forEach((node, index) => { close(node.point, expected[index].point); close(node.inControl, expected[index].inControl); close(node.outControl, expected[index].outControl); });
}

describe("DNA's drawing parameters", () => {
  it("keeps the second strand away from half a turn, and at least one turn along the helix", () => {
    // Offset half the wave length: both strands would coincide; drawn 0.3 of a turn along instead.
    expect(dnaDrawingParameters(240, 40, 40, 20)).toEqual({ turn: 40, shift: 0.3 * 40, waveLengthShortened: false, offsetMovedFrom: 0.5 });
    expect(dnaDrawingParameters(240, 40, 40, 22).shift / 40).toBeCloseTo(0.7, 12);
    expect(dnaDrawingParameters(240, 40, 40, 60).offsetMovedFrom).toBe(0.5);
    // Offsets clear of half a turn are drawn as given.
    expect(dnaDrawingParameters(240, 40, 40, 8)).toEqual({ turn: 40, shift: 8, waveLengthShortened: false });
    expect(dnaDrawingParameters(240, 40, 40, 0)).toEqual({ turn: 40, shift: 0, waveLengthShortened: false });
    // A turn far longer than the helix is drawn as one turn along it, the offset kept as a fraction of the turn.
    expect(dnaDrawingParameters(240, 40, 100000)).toEqual({ turn: 240, shift: 0.2 * 240, waveLengthShortened: true });
    expect(dnaDrawingParameters(240, 40, 1000, 100)).toEqual({ turn: 240, shift: 0.1 * 240, waveLengthShortened: true });
    // With no wave length the default (twice the thickness) is also kept to the helix's length, without a note.
    expect(dnaDrawingParameters(50, 50)).toEqual({ turn: 50, shift: 10, waveLengthShortened: false });
    // A very short turn is still widened to DNA_MAX_TURNS along the helix.
    expect(dnaDrawingParameters(1600, 40, 1).turn).toBe(1600 / DNA_MAX_TURNS);
  });

  it("never collapses the helix for a valid wave length and offset", () => {
    const width = 240, height = 40;
    // Between the strands at least a quarter of the frame is filled: two coincident strands fill almost none.
    for (const waveLength of [10, 40, 120, 240, 1000, 1e6]) {
      for (let tenth = 0; tenth < 20; tenth += 1) {
        const nodes = bioshapeOutline("DNA", { width, height, waveLength, waveOffset: tenth / 20 * waveLength });
        expect(filledArea(sampled(nodes), height), `wave length ${waveLength}, offset ${tenth / 20} of a turn`).toBeGreaterThan(0.25 * width * height);
      }
    }
    // Offset at half a turn draws as 0.3 of a turn, and a turn longer than the helix as one turn along it.
    expectSameNodes(bioshapeOutline("DNA", { width, height, waveLength: 40, waveOffset: 20 }), bioshapeOutline("DNA", { width, height, waveLength: 40, waveOffset: 12 }));
    expectSameNodes(bioshapeOutline("DNA", { width, height, waveLength: 1e6 }), bioshapeOutline("DNA", { width, height, waveLength: width }));
  });
});

describe("near-square frames", () => {
  it("run along the width unless the height is longer by more than a rounding error", () => {
    expect(runsAlongWidth(40, 40)).toBe(true);
    expect(runsAlongWidth(53.333333333333314, 53.33333333333337)).toBe(true);
    expect(runsAlongWidth(40, 40.03)).toBe(true);
    expect(runsAlongWidth(40, 40.1)).toBe(false);
    expect(runsAlongWidth(40, 60)).toBe(false);
    expect(runsAlongWidth(1, 1.005)).toBe(true);
    expect(runsAlongWidth(1, 1.02)).toBe(false);
  });

  it.each(["MembraneLine", "DNA"] as const)("draw a %s the same way when a side differs by a rounding error either way", type => {
    const square = bioshapeOutline(type, { width: 53.333333333333314, height: 53.333333333333314 });
    expectSameNodes(bioshapeOutline(type, { width: 53.333333333333314, height: 53.33333333333337 }), square);
    expectSameNodes(bioshapeOutline(type, { width: 53.33333333333337, height: 53.333333333333314 }), square);
    // A frame clearly taller than wide is drawn upright.
    const upright = bioshapeOutline(type, { width: 40, height: 80 });
    expect(Math.max(...upright.map(node => node.point.y)) - Math.min(...upright.map(node => node.point.y))).toBeGreaterThan(70);
  });
});

describe("ion channel grooves", () => {
  it.each(FRAMES)("splits each column into two subunits in a %s x %s frame, whatever the pore width", (width, height) => {
    for (const poreWidth of [undefined, 0, 0.001 * width, 0.4 * width, 10 * width]) {
      const nodes = bioshapeOutline("IonChannel", { width, height, poreWidth });
      // A groove bottom on the top edge and one on the bottom edge of each column: four, on the column's middle.
      const column = width / 2 - Math.min(Math.max(poreWidth !== undefined && poreWidth > 0 ? poreWidth / 2 : 0.08 * width, 0.02 * width), 0.2 * width);
      const grooveBottoms = nodes.filter(node => [column / 2, width - column / 2].some(x => Math.abs(node.point.x - x) < 1e-9 * width)
        && node.point.y > 1e-9 * height && node.point.y < height * (1 - 1e-9));
      expect(grooveBottoms).toHaveLength(4);
    }
  });
});

function translateLocal(nodes: readonly BioshapePathNode[], frame: { x: number; y: number }): BioshapePathNode[] {
  const move = (point: Point): Point => ({ x: point.x + frame.x, y: point.y + frame.y });
  return nodes.map(node => ({ point: move(node.point), ...(node.inControl ? { inControl: move(node.inControl) } : {}), ...(node.outControl ? { outControl: move(node.outControl) } : {}) }));
}
