// #655 b r17, measured in the SVG that Export SVG writes (`exportDocumentToSvg`), at the default style (ChemDraft
// Synthetic: 22-unit bonds, 2-unit lines, 15-unit labels) and at ACS 1996 (14.4 pt bonds, 0.6 pt lines, 10 pt labels).
// Every molecule is built here from coordinates written in the test, at ordinary 120-degree geometry; every number is
// read from the exported text (`exportedLabelInk.testUtils`: bond lines, label runs, and glyph ink from layout-engine's
// generated table; junction polygons parsed here), so these grade the export itself.
//
// (1) The owner rejected bonds next to crowded labels drawn as stubs (nitrobenzene's N=O as two dashes, its N-O- barely
// there, the N's "+" between N and the upper O). Every line of a bond that ends at a label keeps its floor, 3 pt or 30%
// of the bond, whichever is more (`atomLabelBondMinimumDrawnLength`); the margins give way first, never closer than half
// a line width to the letters' ink, and a charge sign moves off the bond rather than shorten it.
// (2) The owner rejected small round knobs at ring corners at thick widths: each unlabelled carbon's join was a disc
// half a line wide plus 8%, standing past the butt-ended lines' outer edges. The join is now the lines' miter (a bevel
// under 30 degrees), and no ink lies more than 0.05 pt outside the two lines' outline joined that way.
//
// Set CHEMDRAFT_REPORT_BOND_ENDS=1 to print every measured length, floor and gap.

import {
  Acs1996StylePreset,
  ChemDraftSyntheticStylePreset,
  applyPatch,
  createEmptyDocument,
  stylePresetToObjectStyle,
  type ChemDraftStylePreset,
  type MoleculeAtom,
  type MoleculeBond,
  type MoleculeObject
} from "@chemdraft/chem-core";
import { atomLabelBondMinimumDrawnLength } from "@chemdraft/layout-engine";
import { describe, expect, it } from "vitest";
import { exportedLabels, exportedLines, lineInkGap, pt, type ExportedLabel, type ExportedLine } from "./exportedLabelInk.testUtils";
import { exportDocumentToSvg } from "./svg";

type Point = { x: number; y: number };
const presets: [string, ChemDraftStylePreset][] = [["default", ChemDraftSyntheticStylePreset], ["acs1996", Acs1996StylePreset]];
const report = process.env.CHEMDRAFT_REPORT_BOND_ENDS === "1";
const timestamp = "2026-12-20T00:00:00.000Z";

/** A point `length` from `from` at `degrees` (counter-clockwise from the right; the page's y runs down). */
const at = (from: Point, degrees: number, length: number): Point =>
  ({ x: from.x + length * Math.cos((degrees * Math.PI) / 180), y: from.y - length * Math.sin((degrees * Math.PI) / 180) });
const atom = (id: string, element: string, point: Point, formalCharge = 0, extra: Partial<MoleculeAtom> = {}): MoleculeAtom =>
  ({ id, element, x: point.x, y: point.y, formalCharge, ...extra });
const bond = (id: string, fromAtomId: string, toAtomId: string, order: MoleculeBond["order"] = "single"): MoleculeBond =>
  ({ id, fromAtomId, toAtomId, order });

function moleculeOf(preset: ChemDraftStylePreset, atoms: MoleculeAtom[], bonds: MoleculeBond[]): MoleculeObject {
  return {
    id: "m", type: "molecule", x: 0, y: 0, width: 400, height: 400, rotation: 0,
    structureFormat: "smiles", structure: "", superatoms: [], rGroups: [], style: stylePresetToObjectStyle(preset), atoms, bonds
  };
}

function exported(object: MoleculeObject) {
  const document = applyPatch(createEmptyDocument({ now: timestamp }), { op: "addObject", pageId: "page_001", object }, { now: timestamp });
  const svg = exportDocumentToSvg(document).contents;
  const junctions = [...svg.matchAll(/<polygon\b([^>]*\bdata-atom-id="([^"]*)"[^>]*)\/?>/g)].map(([, attributes, atomId]) => ({
    atomId: atomId!,
    points: attributes!.match(/\bpoints="([^"]*)"/)![1]!.trim().split(/\s+/).map((pair) => {
      const [x, y] = pair.split(",").map(Number);
      return { x: x!, y: y! };
    })
  }));
  return { svg, labels: exportedLabels(svg), lines: exportedLines(svg), junctions };
}

/** A benzene ring around `centre`, atom `c0` at `startDegrees`, Kekulé bonds. */
function ring(prefix: string, centre: Point, startDegrees: number, length: number, elements: string[] = []) {
  const atoms = Array.from({ length: 6 }, (_, index) => atom(`${prefix}${index}`, elements[index] ?? "C", at(centre, startDegrees + 60 * index, length)));
  const bonds = atoms.map((_, index) => bond(`${prefix}b${index}`, `${prefix}${index}`, `${prefix}${(index + 1) % 6}`, index % 2 ? "double" : "single"));
  return { atoms, bonds };
}

/** Nitrobenzene, Ph-[N+](=O)[O-]: the ring around (200, 200), the nitro group on its carbon at `degrees`. */
function nitrobenzene(preset: ChemDraftStylePreset, degrees: number): MoleculeObject {
  const L = preset.drawing.bondLengthPx;
  const benzene = ring("c", { x: 200, y: 200 }, degrees, L);
  const n = at(benzene.atoms[0]!, degrees, L);
  return moleculeOf(preset, [
    ...benzene.atoms,
    atom("n", "N", n, 1),
    atom("o1", "O", at(n, degrees + 60, L)),
    atom("o2", "O", at(n, degrees - 60, L), -1)
  ], [...benzene.bonds, bond("cn", "c0", "n"), bond("no1", "n", "o1", "double"), bond("no2", "n", "o2")]);
}

/** Methanesulfonate, CS(=O)(=O)[O-], drawn flat with S's bonds at right angles, turned by `degrees`. */
function sulfonate(preset: ChemDraftStylePreset, degrees: number): MoleculeObject {
  const L = preset.drawing.bondLengthPx;
  const s = { x: 200, y: 200 };
  return moleculeOf(preset, [
    atom("s", "S", s), atom("me", "C", at(s, degrees + 180, L)),
    atom("o1", "O", at(s, degrees + 90, L)), atom("o2", "O", at(s, degrees + 270, L)), atom("ox", "O", at(s, degrees, L), -1)
  ], [bond("sme", "s", "me"), bond("so1", "s", "o1", "double"), bond("so2", "s", "o2", "double"), bond("sox", "s", "ox")]);
}

/** Methyl azide, CN=[N+]=[N-]: the azide straight, the methyl at 120 degrees, turned by `degrees`. */
function azide(preset: ChemDraftStylePreset, degrees: number): MoleculeObject {
  const L = preset.drawing.bondLengthPx;
  const c = { x: 200, y: 200 };
  const n1 = at(c, degrees + 30, L);
  const n2 = at(n1, degrees - 30, L);
  return moleculeOf(preset, [
    atom("c", "C", c), atom("n1", "N", n1), atom("n2", "N", n2, 1), atom("n3", "N", at(n2, degrees - 30, L), -1)
  ], [bond("cn", "c", "n1"), bond("nn1", "n1", "n2", "double"), bond("nn2", "n2", "n3", "double")]);
}

/** Pyridine N-oxide, [O-][n+]1ccccc1 (Kekulé): the N+ at `degrees` round the ring, its O- straight out. */
function pyridineOxide(preset: ChemDraftStylePreset, degrees: number): MoleculeObject {
  const L = preset.drawing.bondLengthPx;
  const pyridine = ring("r", { x: 200, y: 200 }, degrees, L, ["N"]);
  pyridine.atoms[0] = { ...pyridine.atoms[0]!, formalCharge: 1 };
  return moleculeOf(preset, [...pyridine.atoms, atom("o", "O", at(pyridine.atoms[0]!, degrees, L), -1)],
    [...pyridine.bonds, bond("no", "r0", "o")]);
}

/** Ca2+ bonded to a carbon at `degrees` above the right. */
function calciumCarbon(preset: ChemDraftStylePreset, degrees: number): MoleculeObject {
  const ca = { x: 200, y: 200 };
  return moleculeOf(preset, [atom("ca", "Ca", ca, 2, { hydrogenCount: 0 }), atom("c", "C", at(ca, degrees, preset.drawing.bondLengthPx))],
    [bond("b", "ca", "c")]);
}

const lengthOf = (line: ExportedLine) => Math.hypot(line.x2 - line.x1, line.y2 - line.y1);
/** The least gap between a drawn line and any glyph of a label (its letters and its sign), in document units. */
const labelGap = (line: ExportedLine, label: ExportedLabel) =>
  Math.min(...label.runs.flatMap((run) => run.clip.map((ink) => lineInkGap(line, ink))));

/**
 * Every bond with a labelled end, measured: each of its lines' drawn lengths, the floor, and each line's gap to each
 * labelled end's glyphs. Labels are matched to atoms by their position (a bare label is centred on its atom).
 */
function measureLabelBonds(object: MoleculeObject) {
  const { labels, lines } = exported(object);
  const atomById = new Map(object.atoms.map((candidate) => [candidate.id, candidate]));
  const labelAt = (atomId: string) => {
    const point = atomById.get(atomId)!;
    return labels.find((label) => Math.hypot(label.x - point.x, label.y - point.y) < 0.5);
  };
  return object.bonds.flatMap((candidate) => {
    const ends = [candidate.fromAtomId, candidate.toAtomId].flatMap((atomId) => {
      const label = labelAt(atomId);
      return label ? [{ atomId, label }] : [];
    });
    if (!ends.length) return [];
    const from = atomById.get(candidate.fromAtomId)!;
    const to = atomById.get(candidate.toAtomId)!;
    const bondLength = Math.hypot(to.x - from.x, to.y - from.y);
    const drawn = lines.filter((line) => line.bondId === candidate.id);
    return [{
      bond: candidate, bondLength, floor: atomLabelBondMinimumDrawnLength(bondLength), drawn,
      lines: drawn.map((line) => ({
        length: lengthOf(line),
        gaps: ends.map(({ atomId, label }) => ({ atomId, label: label.label, gap: labelGap(line, label) }))
      }))
    }];
  });
}

/** Asserts the floor and the least gap on every bond with a labelled end, and returns the measurements. */
function expectFloorAndGaps(name: string, object: MoleculeObject) {
  const lineWidth = object.style.bondStrokeWidthPx as number;
  const measured = measureLabelBonds(object);
  expect(measured.length, name).toBeGreaterThan(0);
  for (const { bond: { id, order }, floor, drawn, lines } of measured) {
    expect(drawn.length, `${name} ${id}`).toBe(order === "double" ? 2 : order === "triple" ? 3 : 1);
    for (const line of lines) {
      expect(line.length, `${name} ${id}: drawn length`).toBeGreaterThanOrEqual(floor - 2e-3);
      for (const { atomId, gap } of line.gaps) {
        expect(gap, `${name} ${id} at ${atomId}: gap to the label's ink`).toBeGreaterThanOrEqual(0.5 * lineWidth - 2e-3);
      }
    }
  }
  if (report) {
    for (const { bond: { id }, bondLength, floor, lines } of measured) {
      console.log(`${name} ${id}: bond ${(bondLength / pt).toFixed(2)} pt, floor ${(floor / pt).toFixed(2)} pt; ` + lines.map((line) =>
        `line ${(line.length / pt).toFixed(2)} pt [${line.gaps.map(({ label, gap }) => `${label} gap ${(gap / pt).toFixed(2)} pt`).join(", ")}]`).join("; "));
    }
  }
  return measured;
}

/**
 * Asserts a charged label's sign lies outside the corridor of every bond from its atom to another label (nitrobenzene's
 * N-O bonds): the bond's whole path from atom to atom, as wide as its lines are drawn across it. A sign may still stay
 * raised over its own bond to a plain carbon leaving up and to the right (#655 b r14), which keeps its floor.
 */
function expectSignOffBonds(name: string, object: MoleculeObject, atomId: string) {
  const { labels, lines } = exported(object);
  const centre = object.atoms.find((candidate) => candidate.id === atomId)!;
  const label = labels.find((candidate) => Math.hypot(candidate.x - centre.x, candidate.y - centre.y) < 0.5)!;
  const sign = label.runs.flatMap((run) => run.clip.filter((ink) => /[+\-]/.test(ink.character)));
  expect(sign.length, `${name}: ${label.label}'s sign`).toBeGreaterThan(0);
  let checked = 0;
  for (const candidate of object.bonds.filter((item) => item.fromAtomId === atomId || item.toAtomId === atomId)) {
    const other = object.atoms.find((item) => item.id === (candidate.fromAtomId === atomId ? candidate.toAtomId : candidate.fromAtomId))!;
    if (!labels.some((item) => Math.hypot(item.x - other.x, item.y - other.y) < 0.5)) continue;
    checked++;
    const length = Math.hypot(other.x - centre.x, other.y - centre.y);
    const drawn = lines.filter((line) => line.bondId === candidate.id);
    const offsets = drawn.map((line) => ((line.x1 - centre.x) * -(other.y - centre.y) + (line.y1 - centre.y) * (other.x - centre.x)) / length);
    const half = Math.max(...offsets.map(Math.abs)) + Math.max(...drawn.map((line) => line.width)) / 2;
    const corridor: ExportedLine = { bondId: candidate.id, x1: centre.x, y1: centre.y, x2: other.x, y2: other.y, width: 2 * half };
    for (const ink of sign) {
      expect(lineInkGap(corridor, ink), `${name}: ${label.label}'s sign to ${candidate.id}'s corridor`).toBeGreaterThan(0);
    }
  }
  expect(checked, `${name}: bonds from ${label.label} to another label`).toBeGreaterThan(0);
}

describe("(1) every line of a bond at a label keeps 3 pt or 30% of the bond, in the exported SVG", () => {
  it("states the floor", () => {
    expect(atomLabelBondMinimumDrawnLength(ChemDraftSyntheticStylePreset.drawing.bondLengthPx)).toBeCloseTo(0.3 * 22, 9);
    expect(atomLabelBondMinimumDrawnLength(Acs1996StylePreset.drawing.bondLengthPx) / pt).toBeCloseTo(0.3 * 14.4, 9);
    expect(atomLabelBondMinimumDrawnLength(10 * pt) / pt).toBeCloseTo(3, 9);
  });

  describe.each(presets)("at the %s preset", (presetName, preset) => {
    it.each([0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330])(
      "nitrobenzene, the nitro group at %d degrees: both N=O lines and the N-O- at least the floor, the + off both N-O bonds",
      (degrees) => {
        const name = `${presetName} nitrobenzene ${degrees}`;
        const object = nitrobenzene(preset, degrees);
        const measured = expectFloorAndGaps(name, object);
        expect(measured.find((entry) => entry.bond.id === "no1")!.drawn).toHaveLength(2);
        expectSignOffBonds(name, object, "n");
      }
    );

    it.each([0, 30, 45, 90])("methanesulfonate turned %d degrees: every S=O line and the S-O- at least the floor", (degrees) => {
      const name = `${presetName} sulfonate ${degrees}`;
      const object = sulfonate(preset, degrees);
      expectFloorAndGaps(name, object);
      expectSignOffBonds(name, object, "ox");
    });

    it.each([0, 30, 60, 90])("methyl azide turned %d degrees: both N=N bonds at least the floor, the signs off their bonds", (degrees) => {
      const name = `${presetName} azide ${degrees}`;
      const object = azide(preset, degrees);
      expectFloorAndGaps(name, object);
      expectSignOffBonds(name, object, "n2");
      expectSignOffBonds(name, object, "n3");
    });

    it.each([0, 30, 90, 150])("pyridine N-oxide, the N at %d degrees: the N-O- and the ring bonds at N at least the floor", (degrees) => {
      const name = `${presetName} pyridine N-oxide ${degrees}`;
      const object = pyridineOxide(preset, degrees);
      expectFloorAndGaps(name, object);
      expectSignOffBonds(name, object, "r0");
    });

    it.each([0, 30, 60])("Ca2+ bonded to a carbon at %d degrees: the bond at least the floor and half a line width from every glyph", (degrees) => {
      const object = calciumCarbon(preset, degrees);
      expect(exported(object).labels.map((label) => label.label)).toEqual(["Ca2+"]);
      expectFloorAndGaps(`${presetName} Ca2+-C ${degrees}`, object);
    });
  });
});

/** Distance from a point to a convex polygon (0 inside). */
function convexDistance(point: Point, polygon: readonly Point[]): number {
  let inside = true;
  let least = Number.POSITIVE_INFINITY;
  let sign = 0;
  for (let index = 0; index < polygon.length; index++) {
    const a = polygon[index]!;
    const b = polygon[(index + 1) % polygon.length]!;
    const cross = (b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x);
    if (Math.abs(cross) > 1e-12) {
      if (sign === 0) sign = Math.sign(cross);
      else if (Math.sign(cross) !== sign) inside = false;
    }
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    least = Math.min(least, Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy)));
  }
  return inside ? 0 : least;
}

/** A butt-ended stroked line's ink, as a rectangle's corners. */
function lineRectangle(line: ExportedLine): Point[] {
  const length = lengthOf(line);
  const nx = (-(line.y2 - line.y1) / length) * (line.width / 2);
  const ny = ((line.x2 - line.x1) / length) * (line.width / 2);
  return [
    { x: line.x1 + nx, y: line.y1 + ny }, { x: line.x2 + nx, y: line.y2 + ny },
    { x: line.x2 - nx, y: line.y2 - ny }, { x: line.x1 - nx, y: line.y1 - ny }
  ];
}

/**
 * The clean outline two lines meeting at `centre` make: both lines' rectangles, and across the outer side of the bend
 * the region out to where their outer edges meet (the miter), or, where they meet at under 30 degrees, the bevel
 * between their outer corners. Returned as convex pieces, and the miter point where there is one.
 */
function cleanJoinOutline(centre: Point, first: ExportedLine, second: ExportedLine) {
  const outward = (line: ExportedLine) => {
    const startHere = Math.hypot(line.x1 - centre.x, line.y1 - centre.y) < Math.hypot(line.x2 - centre.x, line.y2 - centre.y);
    const far = startHere ? { x: line.x2, y: line.y2 } : { x: line.x1, y: line.y1 };
    const length = Math.hypot(far.x - centre.x, far.y - centre.y);
    return { x: (far.x - centre.x) / length, y: (far.y - centre.y) / length, half: line.width / 2 };
  };
  const a = outward(first);
  const b = outward(second);
  // The outer side is away from the bisector of the two lines' directions.
  const bisector = { x: a.x + b.x, y: a.y + b.y };
  const outerNormal = (u: { x: number; y: number }) => {
    const normal = { x: -u.y, y: u.x };
    return normal.x * bisector.x + normal.y * bisector.y > 0 ? { x: -normal.x, y: -normal.y } : normal;
  };
  const na = outerNormal(a);
  const nb = outerNormal(b);
  const cornerA = { x: centre.x + na.x * a.half, y: centre.y + na.y * a.half };
  const cornerB = { x: centre.x + nb.x * b.half, y: centre.y + nb.y * b.half };
  const angle = Math.acos(Math.max(-1, Math.min(1, a.x * b.x + a.y * b.y)));
  const pieces: Point[][] = [lineRectangle(first), lineRectangle(second)];
  let miter: Point | undefined;
  if (angle >= (30 * Math.PI) / 180 && angle < Math.PI - 1e-6) {
    // Where the outer edges meet: cornerA + s * a == cornerB + t * b.
    const denominator = a.x * b.y - a.y * b.x;
    const s = ((cornerB.x - cornerA.x) * b.y - (cornerB.y - cornerA.y) * b.x) / denominator;
    miter = { x: cornerA.x + s * a.x, y: cornerA.y + s * a.y };
    pieces.push([centre, cornerA, miter, cornerB]);
  } else {
    pieces.push([centre, cornerA, cornerB]);
  }
  return { pieces, miter, angle };
}

/** Points over a convex polygon: its corners, along its edges every 0.01 units, and a grid across it. */
function samplePolygon(polygon: readonly Point[]): Point[] {
  const points: Point[] = [...polygon];
  polygon.forEach((a, index) => {
    const b = polygon[(index + 1) % polygon.length]!;
    const steps = Math.max(2, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 0.01));
    for (let step = 0; step <= steps; step++) points.push({ x: a.x + ((b.x - a.x) * step) / steps, y: a.y + ((b.y - a.y) * step) / steps });
  });
  const xs = polygon.map((point) => point.x);
  const ys = polygon.map((point) => point.y);
  for (let x = Math.min(...xs); x <= Math.max(...xs); x += 0.02) {
    for (let y = Math.min(...ys); y <= Math.max(...ys); y += 0.02) {
      if (convexDistance({ x, y }, polygon) === 0) points.push({ x, y });
    }
  }
  return points;
}

/** A zigzag chain of `count` carbons at 120 degrees. */
function zigzag(preset: ChemDraftStylePreset, count: number): MoleculeObject {
  const L = preset.drawing.bondLengthPx;
  const atoms: MoleculeAtom[] = [];
  let point = { x: 150, y: 200 };
  for (let index = 0; index < count; index++) {
    atoms.push(atom(`z${index}`, "C", point));
    point = at(point, index % 2 ? -30 : 30, L);
  }
  return moleculeOf(preset, atoms, atoms.slice(1).map((_, index) => bond(`zb${index}`, `z${index}`, `z${index + 1}`)));
}

describe("(2) ring corners and chain bends join cleanly, in the exported SVG", () => {
  describe.each(presets)("at the %s preset", (presetName, preset) => {
    it.each([
      ["benzene", (style: ChemDraftStylePreset) => {
        const benzene = ring("c", { x: 200, y: 200 }, 30, style.drawing.bondLengthPx);
        return moleculeOf(style, benzene.atoms, benzene.bonds);
      }],
      ["a zigzag chain", (style: ChemDraftStylePreset) => zigzag(style, 7)]
    ] as const)("%s: no ink more than 0.05 pt outside the lines' outline joined at the miter, and the miter filled", (name, build) => {
      const object = build(preset);
      const { svg, lines, junctions } = exported(object);
      // No disc anywhere in the molecule's ink.
      expect(svg).not.toMatch(/<circle\b[^>]*data-atom-id=/);
      const interior = object.atoms.filter((candidate) => object.bonds.filter((item) => item.fromAtomId === candidate.id || item.toAtomId === candidate.id).length === 2);
      expect(junctions.map((junction) => junction.atomId).sort()).toEqual(interior.map((candidate) => candidate.id).sort());
      const strokeWidth = preset.drawing.bondStrokeWidthPx;
      for (const junction of junctions) {
        const centre = object.atoms.find((candidate) => candidate.id === junction.atomId)!;
        // The two lines that end at this carbon (a ring double bond's inner line does not).
        const meeting = lines.filter((line) => Math.min(Math.hypot(line.x1 - centre.x, line.y1 - centre.y), Math.hypot(line.x2 - centre.x, line.y2 - centre.y)) < 1e-3);
        expect(meeting, `${presetName} ${name} at ${junction.atomId}`).toHaveLength(2);
        for (const line of meeting) expect(line.width).toBeCloseTo(strokeWidth, 3);
        const { pieces, miter, angle } = cleanJoinOutline(centre, meeting[0]!, meeting[1]!);
        expect(angle * 180 / Math.PI).toBeCloseTo(120, 1);
        let worst = 0;
        for (const point of samplePolygon(junction.points)) {
          worst = Math.max(worst, Math.min(...pieces.map((piece) => convexDistance(point, piece))));
        }
        expect(worst / pt, `${presetName} ${name} at ${junction.atomId}: ink outside the clean outline`).toBeLessThanOrEqual(0.05);
        // The notch between the butt ends is filled out to the miter: the join reaches it.
        expect(convexDistance(miter!, junction.points) / pt, `${presetName} ${name} at ${junction.atomId}: miter`).toBeLessThanOrEqual(0.05);
        // The disc it replaces stood past the lines' outer edges by 8% of the line width (at least 0.15 units).
        expect(Math.max(0.15, strokeWidth * 0.08)).toBeGreaterThan(0.05 * pt);
        if (report) console.log(`${presetName} ${name} ${junction.atomId}: join ${junction.points.length} points, worst outside ${(worst / pt).toFixed(4)} pt, miter ${(Math.hypot(miter!.x - centre.x, miter!.y - centre.y) / pt).toFixed(3)} pt from the atom`);
      }
    });
  });
});
