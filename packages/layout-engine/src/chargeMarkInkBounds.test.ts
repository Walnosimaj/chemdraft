import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Resvg } from "@resvg/resvg-js";
import { createEmptyDocument, type ElectronMarkObject } from "@chemdraft/chem-core";
import {
  electronMarkInkBounds, electronMarkInkRadius, objectFrameBoundsForPageFit, planPageSvgRender, sansSerifAdvanceEm,
  type LayoutBounds, type LayoutPoint, type PageSvgFragment
} from "./index";

const rotations = [0, 37, 90, 180];

function chargeMark(charge: number, size: number, strokeWidth: number | undefined, rotation: number,
  radical = true): ElectronMarkObject {
  return { id: "mark", type: "electron-mark", x: 200, y: 150, width: size, height: size, rotation,
    style: strokeWidth === undefined ? {} : { strokeWidth }, markKind: "charge", charge,
    ...(radical ? { radical: true } : {}),
    anchor: { kind: "point", point: { x: 200 + size / 2, y: 150 + size / 2 } } };
}

/** The drawn parts of the mark, as the page plan emits them: each carries the mark's turn. */
function renderedParts(object: ElectronMarkObject): (PageSvgFragment & { kind: "element" })[] {
  const parts = planPageSvgRender({ ...createEmptyDocument({ title: "ink" }).pages[0], objects: [object] })
    .fragments.filter((fragment): fragment is PageSvgFragment & { kind: "element" } =>
      fragment.kind === "element" && fragment.attrs["data-object-id"] === object.id);
  if (!parts.length) throw new Error("mark not rendered");
  return parts;
}

function rotateBy(transform: unknown): (point: LayoutPoint) => LayoutPoint {
  if (transform === undefined) return point => point;
  const match = /^rotate\(([-\d.e]+) ([-\d.e]+) ([-\d.e]+)\)$/.exec(String(transform));
  if (!match) throw new Error(`unexpected transform ${String(transform)}`);
  const [angle, cx, cy] = match.slice(1).map(Number);
  const radians = angle * Math.PI / 180, cos = Math.cos(radians), sin = Math.sin(radians);
  return ({ x, y }) => ({ x: cx + (x - cx) * cos - (y - cy) * sin, y: cy + (x - cx) * sin + (y - cy) * cos });
}

/** Points on the outline of every drawn part, read off the render plan and turned by its group. */
function drawnInkPoints(object: ElectronMarkObject,
  keep: (part: PageSvgFragment & { kind: "element" }) => boolean = () => true): LayoutPoint[] {
  const points: LayoutPoint[] = [];
  for (const part of renderedParts(object).filter(keep)) {
    const turn = rotateBy(part.attrs.transform);
    const around = (x: number, y: number, r: number) => {
      for (let step = 0; step < 720; step++) {
        const angle = step * Math.PI / 360;
        points.push(turn({ x: x + r * Math.cos(angle), y: y + r * Math.sin(angle) }));
      }
    };
    const a = part.attrs;
    const half = a.stroke !== undefined && a.stroke !== "none" ? Number(a["stroke-width"]) / 2 : 0;
    if (part.tag === "circle") around(Number(a.cx), Number(a.cy), Number(a.r) + half);
    if (part.tag === "line") { around(Number(a.x1), Number(a.y1), half); around(Number(a.x2), Number(a.y2), half); }
    if (part.tag === "text") {
      // The glyphs are as wide as the label metrics give, one em tall about the central baseline.
      const text = part.children.map(child => child.kind === "text" ? child.text : "").join("");
      const size = Number(a["font-size"]);
      const width = [...text].reduce((sum, character) => sum + (sansSerifAdvanceEm[character] ?? 0.62), 0) * size;
      expect(a["text-anchor"]).toBe("middle");
      for (const x of [Number(a.x) - width / 2, Number(a.x) + width / 2]) {
        for (const y of [Number(a.y) - size / 2, Number(a.y) + size / 2]) around(x, y, half);
      }
    }
  }
  return points;
}

// The page plan rounds its numbers to 1e-4 px; the measure reads them unrounded.
const holds = (bounds: LayoutBounds, point: LayoutPoint, slack = 1e-4) =>
  point.x >= bounds.x - slack && point.x <= bounds.x + bounds.width + slack &&
  point.y >= bounds.y - slack && point.y <= bounds.y + bounds.height + slack;

/** The page-axis box of the frame as drawn: a charge glyph is drawn upright, other marks turned. */
function frameBox(object: ElectronMarkObject): LayoutBounds {
  const turn = rotateBy(object.rotation === 0 || object.markKind === "charge" ? undefined :
    `rotate(${object.rotation} ${object.x + object.width / 2} ${object.y + object.height / 2})`);
  const corners = [[0, 0], [1, 0], [1, 1], [0, 1]]
    .map(([u, v]) => turn({ x: object.x + u * object.width, y: object.y + v * object.height }));
  const x = Math.min(...corners.map(p => p.x)), y = Math.min(...corners.map(p => p.y));
  return { x, y, width: Math.max(...corners.map(p => p.x)) - x, height: Math.max(...corners.map(p => p.y)) - y };
}

const radicalCases = [2, -3].flatMap(charge => [
  { charge, size: 18, stroke: undefined },
  { charge, size: 18, stroke: 5.5 },
  { charge, size: 72, stroke: 5.5 }
].flatMap(({ size, stroke }) => rotations.map(rotation => ({ charge, size, stroke, rotation }))));

describe("charge-mark ink bounds", () => {
  it.each(radicalCases)("holds every drawn point of a radical $charge mark at $size px, stroke $stroke, turned $rotation°",
    ({ charge, size, stroke, rotation }) => {
      const object = chargeMark(charge, size, stroke, rotation);
      const bounds = objectFrameBoundsForPageFit(object);
      const ink = drawnInkPoints(object);
      expect(ink.every(point => holds(bounds, point))).toBe(true);
      // The dot really is drawn past the upright frame at every rotation, so the frame alone would cut it.
      expect(ink.some(point => !holds(frameBox(object), point, 0.5))).toBe(true);
      // The box is tight to that ink where the ink leaves the frame.
      const left = Math.min(...ink.map(p => p.x)), right = Math.max(...ink.map(p => p.x));
      const top = Math.min(...ink.map(p => p.y)), bottom = Math.max(...ink.map(p => p.y));
      const frame = frameBox(object);
      expect(bounds.x).toBeCloseTo(Math.min(frame.x, left), 3);
      expect(bounds.y).toBeCloseTo(Math.min(frame.y, top), 3);
      expect(bounds.x + bounds.width).toBeCloseTo(Math.max(frame.x + frame.width, right), 3);
      expect(bounds.y + bounds.height).toBeCloseTo(Math.max(frame.y + frame.height, bottom), 3);
    });

  it("reaches the default 2+ radical's dot, 2.3 px past the frame, and the enlarged one's", () => {
    const small = objectFrameBoundsForPageFit(chargeMark(2, 18, undefined, 0));
    expect(200 - small.x).toBeCloseTo(18 * 0.42 * 1.35 * 0.6 + 3.1 + 2.1 - 9, 9);
    const large = objectFrameBoundsForPageFit(chargeMark(2, 72, 5.5, 0));
    expect(200 - large.x).toBeCloseTo(72 * 0.42 * 1.35 * 0.6 + 2 * (1.35 + 2.75) * 4 + 4 - 36, 9);
  });

  it.each(rotations)("keeps single-charge frames, and boxes non-radical marks by their ink, at %s°", rotation => {
    for (const [charge, radical] of [[1, true], [-1, true], [1, false], [-1, false], [2, false], [-3, false]] as const) {
      for (const [size, stroke] of [[18, undefined], [18, 5.5], [72, 5.5]] as const) {
        const object = chargeMark(charge, size, stroke, rotation, radical);
        const bounds = objectFrameBoundsForPageFit(object);
        const ink = drawnInkPoints(object);
        expect(ink.every(point => holds(bounds, point))).toBe(true);
        const frame = frameBox(object);
        // A single charge fits its frame; a circled 2+ or 3− under a heavy stroke overhangs it
        // by half that stroke, and the box grows by exactly that ink.
        const expected = Math.abs(charge) === 1 ? frame : {
          x: Math.min(frame.x, ...ink.map(p => p.x)), y: Math.min(frame.y, ...ink.map(p => p.y)),
          right: Math.max(frame.x + frame.width, ...ink.map(p => p.x)),
          bottom: Math.max(frame.y + frame.height, ...ink.map(p => p.y))
        };
        const right = "right" in expected ? expected.right : expected.x + expected.width;
        const bottom = "bottom" in expected ? expected.bottom : expected.y + expected.height;
        const digits = Math.abs(charge) === 1 ? 9 : 3;
        expect(bounds.x).toBeCloseTo(expected.x, digits);
        expect(bounds.y).toBeCloseTo(expected.y, digits);
        expect(bounds.x + bounds.width).toBeCloseTo(right, digits);
        expect(bounds.y + bounds.height).toBeCloseTo(bottom, digits);
      }
    }
  });

  it("is one measure: the reach and the box come from the same ink", () => {
    for (const rotation of rotations) {
      const object = chargeMark(-3, 72, 5.5, rotation);
      const bounds = electronMarkInkBounds(object);
      const reach = electronMarkInkRadius(object);
      const center = { x: 236, y: 186 };
      const farthest = Math.max(...drawnInkPoints(object).map(p => Math.hypot(p.x - center.x, p.y - center.y)));
      expect(reach).toBeCloseTo(farthest, 3);
      expect(bounds.x).toBeGreaterThanOrEqual(center.x - reach - 1e-9);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(center.x + reach + 1e-9);
    }
  });

  it("leaves lone pairs, radical dots and other objects on their frames", () => {
    const pair: ElectronMarkObject = { ...chargeMark(0, 18, undefined, 37, false), markKind: "lone-pair" };
    delete (pair as Partial<ElectronMarkObject>).charge;
    expect(objectFrameBoundsForPageFit(pair)).toEqual(frameBox(pair));
    // Their ink box is the footprint the carry keeps clear, a disc about the frame centre.
    const reach = electronMarkInkRadius(pair);
    const box = electronMarkInkBounds(pair);
    expect(box.x).toBeCloseTo(209 - reach, 9);
    expect(box.width).toBeCloseTo(2 * reach, 9);
  });
});

describe("a charge mark's page-fit bound with its upright glyph", () => {
  const turns = [0, 37, 90, 135];
  const frames = [{ width: 18, height: 18 }, { width: 54, height: 18 }];
  const withFrame = (object: ElectronMarkObject, frame: { width: number; height: number }): ElectronMarkObject =>
    ({ ...object, ...frame, anchor: { kind: "point", point: { x: object.x + frame.width / 2, y: object.y + frame.height / 2 } } });
  const parts = (object: ElectronMarkObject) => renderedParts(object);

  it.each(turns.flatMap(rotation => [-1, -2].map(charge => ({ rotation, charge }))))(
    "holds the upright sign and the dot of a radical anion $charge turned $rotation°", ({ rotation, charge }) => {
      for (const frame of frames) {
        const object = withFrame(chargeMark(charge, 18, undefined, rotation), frame);
        const bounds = objectFrameBoundsForPageFit(object);
        // The sign and the dot are drawn with no turn, exactly as at 0°.
        for (const part of parts(object)) expect(part.attrs.transform).toBeUndefined();
        const isDot = (part: PageSvgFragment & { kind: "element" }) => part.key.startsWith("charge-radical-");
        expect(parts(object).filter(isDot)).toHaveLength(1);
        const sign = drawnInkPoints(object, part => !isDot(part));
        const dotInk = drawnInkPoints(object, isDot);
        expect(sign.length).toBeGreaterThan(0);
        expect(dotInk.length).toBeGreaterThan(0);
        expect(sign.every(point => holds(bounds, point))).toBe(true);
        expect(dotInk.every(point => holds(bounds, point))).toBe(true);
        // The bound is the upright frame joined with that ink: the same at every stored rotation.
        expect(bounds).toEqual(objectFrameBoundsForPageFit({ ...object, rotation: 0 }));
        expect(bounds.x).toBeLessThanOrEqual(object.x);
        expect(bounds.y).toBeLessThanOrEqual(object.y);
        expect(bounds.x + bounds.width).toBeGreaterThanOrEqual(object.x + object.width);
        expect(bounds.y + bounds.height).toBeGreaterThanOrEqual(object.y + object.height);
      }
    });

  it.each(turns)("gives a plain charge its upright frame exactly at %s°", rotation => {
    for (const charge of [1, -1, 2, -3]) {
      for (const frame of frames) {
        const object = withFrame(chargeMark(charge, 18, undefined, rotation, false), frame);
        expect(objectFrameBoundsForPageFit(object)).toEqual({ x: 200, y: 150, ...frame });
      }
    }
  });

  it("still turns a lone pair's frame and ink", () => {
    const pair: ElectronMarkObject = { ...withFrame(chargeMark(0, 18, undefined, 90, false), { width: 54, height: 18 }),
      markKind: "lone-pair" };
    const bounds = objectFrameBoundsForPageFit(pair);
    expect(bounds.width).toBeCloseTo(18, 9);
    expect(bounds.height).toBeCloseTo(54, 9);
  });
});

describe("charge-mark ink bounds against the rasterised mark", () => {
  let fontDirectory: string | undefined;
  const fontFiles: string[] = [];
  beforeAll(() => {
    fontDirectory = mkdtempSync(join(tmpdir(), "chemdraft-charge-ink-fonts-"));
    for (const name of ["DejaVuSans", "DejaVuSans-Bold"]) {
      const source = readFileSync(new URL(`../../export-engine/src/fonts/${name}.ts`, import.meta.url), "utf8");
      const base64 = source.match(/export default "([A-Za-z0-9+/=]+)"/)?.[1];
      if (!base64) throw new Error(`Bundled font ${name} has no base64 TTF export`);
      const path = join(fontDirectory, `${name}.ttf`);
      writeFileSync(path, Buffer.from(base64, "base64"));
      fontFiles.push(path);
    }
  });
  afterAll(() => {
    if (fontDirectory) rmSync(fontDirectory, { recursive: true, force: true });
  });

  const svg = (fragment: PageSvgFragment): string => fragment.kind === "text"
    ? fragment.text.replace(/&/g, "&amp;").replace(/</g, "&lt;")
    : `<${fragment.tag} ${Object.entries(fragment.attrs).filter(([, value]) => value !== undefined)
      .map(([name, value]) => `${name}="${String(value)}"`).join(" ")}>${fragment.children.map(svg).join("")}</${fragment.tag}>`;

  it.each(radicalCases.filter(({ size, stroke }) => size === 72 || stroke === undefined))(
    "paints no pixel outside the box for radical $charge at $size px, stroke $stroke, turned $rotation°",
    ({ charge, size, stroke, rotation }) => {
      const object = chargeMark(charge, size, stroke, rotation);
      const bounds = objectFrameBoundsForPageFit(object);
      const scale = 4, margin = 40;
      const view = { x: 236 - size - margin, y: 186 - size - margin, size: 2 * (size + margin) };
      const pixelsWide = view.size * scale;
      const image = new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${pixelsWide}" height="${pixelsWide}" ` +
        `viewBox="${view.x} ${view.y} ${view.size} ${view.size}">${renderedParts(object).map(svg).join("")}</svg>`,
      { font: { fontFiles, loadSystemFonts: false, defaultFontFamily: "DejaVu Sans", sansSerifFamily: "DejaVu Sans" } })
        .render();
      // `pixels` copies the buffer on every read; read it once.
      const { pixels, width, height } = image;
      let painted = 0, outside = 0;
      for (let row = 0; row < height; row++) {
        for (let column = 0; column < width; column++) {
          if (pixels[(row * width + column) * 4 + 3] === 0) continue;
          painted++;
          // A pixel is painted when any part of it is covered; hold its nearest point.
          const point = { x: view.x + (column + 0.5) / scale, y: view.y + (row + 0.5) / scale };
          if (!holds(bounds, point, 0.5 / scale + 1e-4)) outside++;
        }
      }
      expect(painted).toBeGreaterThan(0);
      expect(outside).toBe(0);
    });
});
