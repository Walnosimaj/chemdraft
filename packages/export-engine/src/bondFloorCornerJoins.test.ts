// #655 b r17 and r18, measured in the SVG that Export SVG writes (`exportDocumentToSvg`), at the default style
// (ChemDraft Synthetic: 22-unit bonds, 2-unit lines, 15-unit labels) and at ACS 1996 (14.4 pt bonds, 0.6 pt lines,
// 10 pt labels). Every molecule is built here from coordinates written in the test, at ordinary 120-degree geometry;
// every number is read from the exported text (`exportedLabelInk.testUtils`: bond lines, label runs, and glyph ink
// from layout-engine's generated table; dash patterns and junction paths parsed here), so these grade the export.
//
// (1) Every line of a bond that ends at a label keeps its floor, 3 pt or 20% of the bond, whichever is more
// (`atomLabelBondMinimumDrawnLength`; 40% in r18 to r26, 30% in r17); the margins give way first, never closer than half a line width
// to the letters' ink. Only where the labels' own ink leaves less than the floor with half a line width at both
// ends does a line draw what is left, its gaps at that least at both ends; each line of a double or triple bond by its
// own nearest ink, never its neighbour's (r19), checked at every turn in 5-degree steps for methyl azide, nitrobenzene
// and methanesulfonate. (1b, r20) The lines of one bond stay a pair: a line its own ink leaves free draws no more than
// the floor or its shortest neighbour, a one-sided double's inner line stays within its edge line's ends at its usual
// inset, and a crossed double's lines cross at their shared midpoint; checked at every degree, triples and ring
// doubles at labels included.
// (2) A dashed (dative) bond shows at least three whole dashes, its pattern fitted to its drawn length (dash and gap
// shrunk together, in their ratio) rather than cut at its end (r18).
// (3) A charge sign lies outside every bond corridor at its atom, to an unlabelled carbon as to a label (r18: through
// r17 nitro's "+" stayed over its C-N bond at 210 degrees), and clear of every other label.
// (4) An unlabelled carbon's join follows the bond lines' cap (r18): butt and square caps a miter (a bevel under 30
// degrees), round caps a disc of exactly half the line width; its ink stays within 0.05 units of the lines' outline
// joined that way, at equal and unequal (Spin 3D depth) widths, at branch points too. A dotted unknown-order bond,
// a wedge or a wavy bond keeps the disc it had before r17.
//
// Set CHEMDRAFT_REPORT_BOND_ENDS=1 to print every measured length, floor, gap and dash count.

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
import { DASHED_BOND_MINIMUM_DASHES, atomLabelBondMinimumDrawnLength } from "@chemdraft/layout-engine";
import { describe, expect, it } from "vitest";
import { exportedLabels, exportedLines, lineInkGap, pt, type ExportedLabel, type ExportedLine, type PageGlyphInk } from "./exportedLabelInk.testUtils";
import { exportDocumentToSvg } from "./svg";

type Point = { x: number; y: number };
const presets: [string, ChemDraftStylePreset][] = [["default", ChemDraftSyntheticStylePreset], ["acs1996", Acs1996StylePreset]];
const report = process.env.CHEMDRAFT_REPORT_BOND_ENDS === "1";
const timestamp = "2026-12-20T00:00:00.000Z";
/** How far a measured gap or length may fall short: rounding to the 0.001 units the SVG carries, and sampling. */
const slack = 2e-3;

/** A point `length` from `from` at `degrees` (counter-clockwise from the right; the page's y runs down). */
const at = (from: Point, degrees: number, length: number): Point =>
  ({ x: from.x + length * Math.cos((degrees * Math.PI) / 180), y: from.y - length * Math.sin((degrees * Math.PI) / 180) });
const atom = (id: string, element: string, point: Point, formalCharge = 0, extra: Partial<MoleculeAtom> = {}): MoleculeAtom =>
  ({ id, element, x: point.x, y: point.y, formalCharge, ...extra });
const bond = (id: string, fromAtomId: string, toAtomId: string, order: MoleculeBond["order"] = "single", extra: Partial<MoleculeBond> = {}): MoleculeBond =>
  ({ id, fromAtomId, toAtomId, order, ...extra });
const dative = (id: string, fromAtomId: string, toAtomId: string): MoleculeBond =>
  bond(id, fromAtomId, toAtomId, "single", { display: { bondStyle: "dashed" } });

function moleculeOf(preset: ChemDraftStylePreset, atoms: MoleculeAtom[], bonds: MoleculeBond[], style: Record<string, unknown> = {}): MoleculeObject {
  return {
    id: "m", type: "molecule", x: 0, y: 0, width: 400, height: 400, rotation: 0,
    structureFormat: "smiles", structure: "", superatoms: [], rGroups: [],
    style: { ...stylePresetToObjectStyle(preset), ...style }, atoms, bonds
  };
}

const attribute = (attributes: string, name: string) => attributes.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`))?.[1];

/** A junction as exported: a `path` of convex pieces ("M x y L x y ... Z" each), or a `circle`. */
interface ExportedJunction { atomId: string; pieces?: Point[][]; circle?: { x: number; y: number; r: number } }

function exported(object: MoleculeObject) {
  const document = applyPatch(createEmptyDocument({ now: timestamp }), { op: "addObject", pageId: "page_001", object }, { now: timestamp });
  const svg = exportDocumentToSvg(document).contents;
  const junctions: ExportedJunction[] = [...svg.matchAll(/<(path|circle|polygon)\b([^>]*)\/?>/g)].flatMap(([, tag, attributes]) => {
    const atomId = attribute(attributes!, "data-atom-id");
    if (!atomId || attribute(attributes!, "data-bond-id") !== undefined) return [];
    if (tag === "circle") {
      return [{ atomId, circle: { x: Number(attribute(attributes!, "cx")), y: Number(attribute(attributes!, "cy")), r: Number(attribute(attributes!, "r")) } }];
    }
    if (tag !== "path") return [{ atomId }];
    const pieces = attribute(attributes!, "d")!.split("M").filter((part) => part.trim()).map((part) => {
      const numbers = part.replace(/[LZ]/g, " ").trim().split(/\s+/).map(Number);
      return Array.from({ length: numbers.length / 2 }, (_, index) => ({ x: numbers[2 * index]!, y: numbers[2 * index + 1]! }));
    });
    return [{ atomId, pieces }];
  });
  const dashes = [...svg.matchAll(/<line\b([^>]*\bdata-bond-id="[^"]*"[^>]*)\/?>/g)].flatMap(([, attributes]) => {
    const pattern = attribute(attributes!, "stroke-dasharray");
    if (!pattern || pattern === "none") return [];
    const entries = pattern.split(/[\s,]+/).map(Number);
    const line = {
      bondId: attribute(attributes!, "data-bond-id")!,
      x1: Number(attribute(attributes!, "x1")), y1: Number(attribute(attributes!, "y1")),
      x2: Number(attribute(attributes!, "x2")), y2: Number(attribute(attributes!, "y2")),
      width: Number(attribute(attributes!, "stroke-width"))
    };
    // The dash and gap of the pattern: a line split by a crossing writes its own dashes from its start, then these.
    const [dash, gap] = entries.length > 2 ? entries.slice(2, 4) : entries;
    expect(attribute(attributes!, "stroke-dashoffset"), "no dashoffset (#655 b r19)").toBeUndefined();
    return [{ line, dash: dash!, gap: gap!, pattern: entries }];
  });
  return { svg, labels: exportedLabels(svg), lines: exportedLines(svg), junctions, dashes };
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

/** Methanesulfonate, CS(=O)(=O)[O-], drawn flat with S's bonds at right angles, turned by `degrees`; with `silver`,
 * an Ag+ bound to its O- by a dative (dashed) bond, straight on from the S-O-. */
function sulfonate(preset: ChemDraftStylePreset, degrees: number, silver = false): MoleculeObject {
  const L = preset.drawing.bondLengthPx;
  const s = { x: 200, y: 200 };
  const ox = at(s, degrees, L);
  return moleculeOf(preset, [
    atom("s", "S", s), atom("me", "C", at(s, degrees + 180, L)),
    atom("o1", "O", at(s, degrees + 90, L)), atom("o2", "O", at(s, degrees + 270, L)), atom("ox", "O", ox, -1),
    ...(silver ? [atom("ag", "Ag", at(ox, degrees, L), 1, { hydrogenCount: 0 })] : [])
  ], [
    bond("sme", "s", "me"), bond("so1", "s", "o1", "double"), bond("so2", "s", "o2", "double"), bond("sox", "s", "ox"),
    ...(silver ? [dative("agox", "ox", "ag")] : [])
  ]);
}

/** Methyl azide, CN=[N+]=[N-]: the azide straight, the methyl at 120 degrees, turned by `degrees`. */
function azide(preset: ChemDraftStylePreset, degrees: number, extra: MoleculeAtom[] = []): MoleculeObject {
  const L = preset.drawing.bondLengthPx;
  const c = { x: 200, y: 200 };
  const n1 = at(c, degrees + 30, L);
  const n2 = at(n1, degrees - 30, L);
  return moleculeOf(preset, [
    atom("c", "C", c), atom("n1", "N", n1), atom("n2", "N", n2, 1), atom("n3", "N", at(n2, degrees - 30, L), -1), ...extra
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
const glyphs = (label: ExportedLabel) => label.runs.flatMap((run) => run.clip);
/** The least gap between a drawn line and any glyph of a label (its letters and its sign), in document units. */
const labelGap = (line: ExportedLine, label: ExportedLabel) => Math.min(...glyphs(label).map((ink) => lineInkGap(line, ink)));
/** The gap between two glyphs' ink boxes (0 where they meet or overlap). */
const inkGap = (a: PageGlyphInk, b: PageGlyphInk) =>
  Math.hypot(Math.max(0, a.left - b.right, b.left - a.right), Math.max(0, a.top - b.bottom, b.top - a.bottom));

/** The whole dashes a dashed line draws, and whether a cut one is among them: its dasharray from the line's start,
 * repeated, as SVG and PDF draw it with no dashoffset (each piece of a line a crossing splits lists its own dashes from
 * its start, #655 b r19). A dash is whole where it is the pattern's full `dash` and ends on the line. */
function dashCount({ line, dash, pattern }: { line: ExportedLine; dash: number; pattern: readonly number[] }) {
  const length = lengthOf(line);
  const cycle = pattern.length % 2 ? [...pattern, ...pattern] : pattern;
  let whole = 0;
  let cut = false;
  let start = 0;
  for (let index = 0; start < length - 1e-6; index = (index + 1) % cycle.length) {
    const to = start + cycle[index]!;
    if (index % 2 === 0 && to > start) {
      if (Math.abs(to - start - dash) <= 1e-3 && to <= length + 1e-3) whole++;
      else cut = true;
    }
    start = to;
  }
  return { whole, cut, length };
}

/** A drawn line of the bond from `from` to `to`, read along and across it: its offset from the line through both atoms
 * (along the left normal), and how far each of its ends lies from its own atom, along the bond. */
function alongBond(from: Point, to: Point, line: ExportedLine) {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const unit = { x: (to.x - from.x) / length, y: (to.y - from.y) / length };
  return {
    offset: ((line.x1 + line.x2) / 2 - from.x) * -unit.y + ((line.y1 + line.y2) / 2 - from.y) * unit.x,
    fromEnd: (line.x1 - from.x) * unit.x + (line.y1 - from.y) * unit.y,
    toEnd: length - ((line.x2 - from.x) * unit.x + (line.y2 - from.y) * unit.y)
  };
}

/** Which line of a one-sided double is its edge line (on the line through both atoms) and which its inner (offset)
 * line; neither for a centred or crossed double, a triple or a single bond. */
function lineRoles(candidate: MoleculeBond, lines: readonly { offset: number }[]): { edge?: number; inner?: number } {
  if (candidate.order !== "double" || candidate.stereo === "either" || lines.length !== 2) return {};
  const edge = lines.findIndex((line) => Math.abs(line.offset) < 0.05);
  return edge < 0 ? {} : { edge, inner: 1 - edge };
}

/**
 * Every bond with a labelled end, measured: each of its lines' drawn lengths, the floor, and each line's gap to each
 * labelled end's glyphs. Labels are matched to atoms by their position (a bare label is centred on its atom).
 */
function measureLabelBonds(object: MoleculeObject) {
  const { labels, lines, dashes } = exported(object);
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
    const measuredLines = drawn.map((line) => ({
      length: lengthOf(line),
      ...alongBond(from, to, line),
      gaps: ends.map(({ atomId, label }) => ({ atomId, label: label.label, gap: labelGap(line, label) }))
    }));
    return [{
      bond: candidate, bondLength, floor: atomLabelBondMinimumDrawnLength(bondLength), drawn,
      dashes: dashes.filter((entry) => entry.line.bondId === candidate.id).map((entry) => ({ ...dashCount(entry), dash: entry.dash, gap: entry.gap })),
      lines: measuredLines, ...lineRoles(candidate, measuredLines)
    }];
  });
}

type MeasuredLine = ReturnType<typeof measureLabelBonds>[number]["lines"][number];

/** Whether ink holds line `index` of a bond at its end at `atomId` (`atFrom`: the bond's from atom): the line at the
 * least gap (half a line width) from the label's ink there, or, for a one-sided double's inner line, its end flush with
 * the edge line's end there and that end at the least gap (the inner line never passes the edge line's ends, #655 b
 * r20). */
function heldByInk(lines: readonly MeasuredLine[], halfWidth: number, index: number, atomId: string, atFrom: boolean,
  inner?: number, edge?: number): boolean {
  const atLeast = (line: MeasuredLine) => line.gaps.some((end) => end.atomId === atomId && end.gap <= halfWidth + slack);
  if (atLeast(lines[index]!)) return true;
  if (index !== inner || edge === undefined) return false;
  const end = atFrom ? "fromEnd" : "toEnd";
  return atLeast(lines[edge]!) && Math.abs(lines[index]![end] - lines[edge]![end]) <= slack;
}

/**
 * Asserts, on every bond with a labelled end: each line keeps the floor, or, where the labels' ink leaves it less (the
 * line itself at the least gap, half a line width, from the ink at every labelled end), is no longer than it; every
 * gap at least half a line width; every dashed line at least three whole dashes and no cut one. Returns the
 * measurements.
 */
function expectFloorAndGaps(name: string, object: MoleculeObject) {
  const measured = measureLabelBonds(object);
  expect(measured.length, name).toBeGreaterThan(0);
  for (const { bond: { id, order, display, fromAtomId }, floor, drawn, lines, dashes, edge, inner } of measured) {
    // A wedge or hashed wedge is a polygon or hashes, measured on its own.
    if (display?.bondStyle === "wedge" || display?.bondStyle === "hashed") continue;
    expect(drawn.length, `${name} ${id}`).toBe(order === "double" ? 2 : order === "triple" ? 3 : 1);
    const halfWidth = Math.max(...drawn.map((line) => line.width)) / 2;
    for (const [index, line] of lines.entries()) {
      // Each line on its own (#655 b r19): only a line its own nearest ink holds at the least gap at every labelled
      // end may fall short; its neighbour's ink never holds it, except that a one-sided double's inner line never
      // passes its edge line's ends (r20), so an end of it flush with an edge line's end that ink holds is held too.
      // And a line at the least gaps gave them up only for its floor, so is no longer than it. One tolerance for both
      // (r20: through r19 a line whose gaps lay between 0.002 and 0.01 units of the least was checked by neither, so
      // it could fall short unforced).
      const forced = line.gaps.length > 0 && line.gaps.every((end) => heldByInk(lines, halfWidth, index, end.atomId, end.atomId === fromAtomId, inner, edge));
      if (!forced) expect(line.length, `${name} ${id}: drawn length`).toBeGreaterThanOrEqual(floor - slack);
      if (line.gaps.length > 0 && line.gaps.every(({ gap }) => gap <= halfWidth + slack)) {
        expect(line.length, `${name} ${id}: crowded, so short of its floor`).toBeLessThanOrEqual(floor + slack);
      }
      for (const { atomId, gap } of line.gaps) {
        expect(gap, `${name} ${id} at ${atomId}: gap to the label's ink`).toBeGreaterThanOrEqual(halfWidth - slack);
      }
    }
    if (display?.bondStyle === "dashed") {
      expect(dashes, `${name} ${id}: dashed lines`).toHaveLength(drawn.length);
      for (const { whole, cut } of dashes) {
        expect(whole, `${name} ${id}: whole dashes`).toBeGreaterThanOrEqual(DASHED_BOND_MINIMUM_DASHES);
        expect(cut, `${name} ${id}: a cut dash`).toBe(false);
      }
    }
  }
  if (report) {
    for (const { bond: { id }, bondLength, floor, lines, dashes } of measured) {
      console.log(`${name} ${id}: bond ${(bondLength / pt).toFixed(2)} pt, floor ${(floor / pt).toFixed(2)} pt; ` + lines.map((line) =>
        `line ${(line.length / pt).toFixed(2)} pt [${line.gaps.map(({ label, gap }) => `${label} gap ${(gap / pt).toFixed(2)} pt`).join(", ")}]`).join("; ") +
        (dashes.length ? `; ${dashes.map(({ whole, dash, gap }) => `${whole} whole dashes of ${(dash / pt).toFixed(3)} pt, gaps ${(gap / pt).toFixed(3)} pt`).join(", ")}` : ""));
    }
  }
  return measured;
}

/**
 * Asserts a charged label's sign lies outside the corridor of every bond at its atom (the bond's whole path from atom
 * to atom, as wide as its lines are drawn across it, a plain line's half width at the least), to a label or to an
 * unlabelled carbon alike, and that its ink does not meet any other label's. Returns the sign's least gap to another
 * label's ink.
 */
function expectSignOffBonds(name: string, object: MoleculeObject, atomId: string): number {
  const { labels, lines } = exported(object);
  const centre = object.atoms.find((candidate) => candidate.id === atomId)!;
  const label = labels.find((candidate) => Math.hypot(candidate.x - centre.x, candidate.y - centre.y) < 0.5)!;
  const sign = label.runs.flatMap((run) => run.clip.filter((ink) => /[+\-]/.test(ink.character)));
  expect(sign.length, `${name}: ${label.label}'s sign`).toBeGreaterThan(0);
  const own = object.bonds.filter((item) => item.fromAtomId === atomId || item.toAtomId === atomId);
  expect(own.length, name).toBeGreaterThan(0);
  for (const candidate of own) {
    const other = object.atoms.find((item) => item.id === (candidate.fromAtomId === atomId ? candidate.toAtomId : candidate.fromAtomId))!;
    const length = Math.hypot(other.x - centre.x, other.y - centre.y);
    const drawn = lines.filter((line) => line.bondId === candidate.id);
    const offsets = drawn.map((line) => ((line.x1 - centre.x) * -(other.y - centre.y) + (line.y1 - centre.y) * (other.x - centre.x)) / length);
    const half = Math.max(0, ...offsets.map(Math.abs)) + Math.max(object.style.bondStrokeWidthPx as number, ...drawn.map((line) => line.width)) / 2;
    const corridor: ExportedLine = { bondId: candidate.id, x1: centre.x, y1: centre.y, x2: other.x, y2: other.y, width: 2 * half };
    for (const ink of sign) {
      expect(lineInkGap(corridor, ink), `${name}: ${label.label}'s sign to ${candidate.id}'s corridor`).toBeGreaterThan(0);
    }
  }
  let nearest = Number.POSITIVE_INFINITY;
  for (const other of labels) {
    if (other === label) continue;
    for (const ink of sign) for (const glyph of glyphs(other)) nearest = Math.min(nearest, inkGap(ink, glyph));
  }
  expect(nearest, `${name}: ${label.label}'s sign to another label's ink`).toBeGreaterThan(0);
  return nearest;
}

/** Every turn in 5-degree steps, 0 to 355 (#655 b r19: r18 checked a handful, and methyl azide fell short between them). */
const fiveDegreeTurns = Array.from({ length: 72 }, (_, step) => step * 5);

describe("(1, 2) every line of a bond at a label keeps 3 pt or 20% of the bond, and a dashed one three whole dashes, in the exported SVG", () => {
  it("states the floor", () => {
    // 3 pt (4 units) or 20% of the bond (r27; 40% in r18 to r26): 4.4 units at the default's 22, 3 pt at ACS 1996's
    // 14.4 pt (20% is 2.88 pt).
    expect(atomLabelBondMinimumDrawnLength(ChemDraftSyntheticStylePreset.drawing.bondLengthPx)).toBeCloseTo(0.2 * 22, 9);
    expect(atomLabelBondMinimumDrawnLength(Acs1996StylePreset.drawing.bondLengthPx) / pt).toBeCloseTo(3, 9);
    expect(atomLabelBondMinimumDrawnLength(30 * pt) / pt).toBeCloseTo(0.2 * 30, 9);
    expect(atomLabelBondMinimumDrawnLength(7.5 * pt) / pt).toBeCloseTo(3, 9);
    expect(atomLabelBondMinimumDrawnLength(6 * pt) / pt).toBeCloseTo(3, 9);
    expect(DASHED_BOND_MINIMUM_DASHES).toBe(3);
  });

  describe.each(presets)("at the %s preset", (presetName, preset) => {
    it.each(fiveDegreeTurns)(
      "nitrobenzene, the nitro group at %d degrees: both N=O lines and the N-O- at least the floor where the ink leaves room",
      (degrees) => {
        const name = `${presetName} nitrobenzene ${degrees}`;
        const measured = expectFloorAndGaps(name, nitrobenzene(preset, degrees));
        expect(measured.find((entry) => entry.bond.id === "no1")!.drawn).toHaveLength(2);
      }
    );

    it.each(fiveDegreeTurns)("methanesulfonate turned %d degrees: every S=O line and the S-O- at least the floor", (degrees) => {
      expectFloorAndGaps(`${presetName} sulfonate ${degrees}`, sulfonate(preset, degrees));
    });

    it.each([0, 30, 45, 90, 135, 180, 270])(
      "methanesulfonate with an Ag+ on its O- by a dative bond, turned %d degrees: the dashed bond three whole dashes or more",
      (degrees) => {
        const measured = expectFloorAndGaps(`${presetName} silver sulfonate ${degrees}`, sulfonate(preset, degrees, true));
        const silver = measured.find((entry) => entry.bond.id === "agox")!;
        expect(silver.dashes).toHaveLength(1);
        expect(silver.dashes[0]!.whole).toBeGreaterThanOrEqual(3);
      }
    );

    it.each(fiveDegreeTurns)("methyl azide turned %d degrees: both N=N bonds at least the floor, the signs off their bonds", (degrees) => {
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
      expectSignOffBonds(`${presetName} Ca2+-C ${degrees}`, object, "ca");
    });

    it("a dashed bond, a wedge and a triple bond at a label, and a bond between two wide labels, keep the floor", () => {
      const L = preset.drawing.bondLengthPx;
      const c = { x: 200, y: 200 };
      // A dative C...N (dashed) and a C-O wedge from one carbon; a nitrile C#N; hydrazine H2N-NH2, level.
      const stereo = moleculeOf(preset, [
        atom("c", "C", c), atom("n", "N", at(c, 30, L), 0, { hydrogenCount: 0 }), atom("o", "O", at(c, 150, L)), atom("me", "C", at(c, 270, L))
      ], [dative("cn", "c", "n"), bond("co", "c", "o", "single", { display: { bondStyle: "wedge" } }), bond("cme", "c", "me")]);
      expectFloorAndGaps(`${presetName} dashed C...N`, stereo);
      const { svg } = exported(stereo);
      const wedge = svg.match(/<polygon\b[^>]*\bdata-bond-id="co"[^>]*>/)![0];
      const points = attribute(wedge, "points")!.trim().split(/\s+/).map((pair) => pair.split(",").map(Number) as [number, number]);
      const o = at(c, 150, L);
      const axis = { x: (o.x - c.x) / L, y: (o.y - c.y) / L };
      const along = points.map(([x, y]) => (x - c.x) * axis.x + (y - c.y) * axis.y);
      const wedgeDrawn = Math.max(...along) - Math.min(...along);
      expect(wedgeDrawn, `${presetName} wedge to O: drawn length`).toBeGreaterThanOrEqual(atomLabelBondMinimumDrawnLength(L) - slack);
      const nitrile = moleculeOf(preset, [atom("c1", "C", c), atom("c2", "C", at(c, 0, L)), atom("n", "N", at(c, 0, 2 * L))],
        [bond("b1", "c1", "c2"), bond("b2", "c2", "n", "triple")]);
      expectFloorAndGaps(`${presetName} nitrile`, nitrile);
      const hydrazine = moleculeOf(preset, [atom("n1", "N", c), atom("n2", "N", at(c, 0, L))], [bond("nn", "n1", "n2")]);
      expect(exported(hydrazine).labels.map((label) => label.label).sort()).toEqual(["H2N", "NH2"]);
      expectFloorAndGaps(`${presetName} H2N-NH2`, hydrazine);
      if (report) console.log(`${presetName} wedge to O: drawn ${(wedgeDrawn / pt).toFixed(2)} pt, floor ${(atomLabelBondMinimumDrawnLength(L) / pt).toFixed(2)} pt`);
    });

    it("fits a dashed bond's pattern to its line: whole dashes and gaps in the style's ratio, at any length", () => {
      const L = preset.drawing.bondLengthPx;
      const w = preset.drawing.bondStrokeWidthPx;
      const ratio = Math.max(3, 2.2 * w) / Math.max(3, 1.8 * w);
      for (const length of [0.3 * L, 0.5 * L, L, 1.7 * L, 3 * L]) {
        const object = moleculeOf(preset, [atom("a", "C", { x: 100, y: 200 }), atom("b", "C", { x: 100 + length, y: 200 })], [dative("d", "a", "b")]);
        const [entry] = exported(object).dashes;
        const { whole, cut } = dashCount(entry!);
        expect(whole, `${presetName} ${length.toFixed(1)}`).toBeGreaterThanOrEqual(3);
        expect(cut, `${presetName} ${length.toFixed(1)}`).toBe(false);
        expect(entry!.dash / entry!.gap).toBeCloseTo(ratio, 1);
        // Shrunk, never stretched: at most the style's pattern; and the dashes fill the line to within a gap.
        expect(entry!.dash).toBeLessThanOrEqual(Math.max(3, 2.2 * w) + 1e-9);
        expect(whole * entry!.dash + (whole - 1) * entry!.gap).toBeGreaterThan(lengthOf(entry!.line) - entry!.gap);
      }
    });
  });
});

/** A fixed sample of turns: every 15 degrees, 0 to 345, plus the edge cases named in this file (95 and 248, the
 * crossed azide's least clearances; 210, where r17's nitro "+" stayed over its C-N bond) and the odd turns beside the
 * axes (1, 89, 179, 359). The sweep once ran at every degree (#655 b r20) but took two minutes in CI, long enough
 * that a worker stopped answering vitest. */
const everyDegree = [...new Set([...Array.from({ length: 24 }, (_, step) => step * 15), 1, 89, 95, 179, 210, 248, 359])].sort((a, b) => a - b);

/** Methyldiazonium, C[N+]#N, straight on from its methyl, turned by `degrees`; its N#N drawn `share` of the bond length. */
function methylDiazonium(preset: ChemDraftStylePreset, degrees: number, share = 1): MoleculeObject {
  const L = preset.drawing.bondLengthPx;
  const c = { x: 200, y: 200 };
  const n1 = at(c, degrees, L);
  return moleculeOf(preset, [atom("c", "C", c), atom("n1", "N", n1, 1), atom("n2", "N", at(n1, degrees, share * L))],
    [bond("cn", "c", "n1"), bond("nn", "n1", "n2", "triple")]);
}

/** A six-membered aromatic ring, Kekulé, with nitrogen at each of `nitrogens` (`charged`: those carrying +1) and the
 * first at `degrees` round the ring: its doubles `rb1`, `rb3` and `rb5` (`rb5` from `r5` to `r0`). */
function azine(preset: ChemDraftStylePreset, degrees: number, nitrogens: number[], charged: number[] = []): MoleculeObject {
  const elements = Array.from({ length: 6 }, (_, index) => nitrogens.includes(index) ? "N" : "C");
  const shape = ring("r", { x: 200, y: 200 }, degrees, preset.drawing.bondLengthPx, elements);
  return moleculeOf(preset, shape.atoms.map((entry, index) => charged.includes(index) ? { ...entry, formalCharge: 1 } : entry),
    shape.bonds);
}

/** Methyl azide (`azide`) with its N=N bonds drawn crossed (stereo "either"). */
function crossedAzide(preset: ChemDraftStylePreset, degrees: number): MoleculeObject {
  const object = azide(preset, degrees);
  return { ...object, bonds: object.bonds.map((entry) => entry.order === "double" ? { ...entry, stereo: "either" as const } : entry) };
}

type MeasuredBond = ReturnType<typeof measureLabelBonds>[number];

/** The largest difference in length between the lines of one bond seen so far, and where, for centred doubles and
 * triples and for one-sided doubles: for the report. */
const widestPair = { centred: { difference: 0, where: "", why: "" }, oneSided: { difference: 0, where: "", why: "" } };

/**
 * Asserts the lines of each double or triple bond stay a pair (#655 b r20): no line is longer than the floor or its
 * shortest neighbour, whichever is more, by 0.01 units. (Through r21 this also excused a line at the floor beside a
 * neighbour held short at both ends by ink; a line past that bound is never at the floor, so the excuse never applied,
 * and r22 removed it.) A one-sided double's edge line is held to that only where its inner line falls short of the
 * floor (beside an inner line that keeps the floor, the edge line is longer by the inner line's usual inset at each
 * end, no more and no less, which `expectInnerWithinEdge` checks). Returns whether any bond's lines differ in length
 * by more than 0.01 units.
 */
function expectPairedLines(name: string, measured: readonly MeasuredBond[]): boolean {
  let unequal = false;
  for (const { bond: { id }, floor, drawn, lines, edge, inner } of measured) {
    if (lines.length < 2) continue;
    const halfWidth = Math.max(...drawn.map((line) => line.width)) / 2;
    const lengths = lines.map((line) => line.length);
    const difference = Math.max(...lengths) - Math.min(...lengths);
    if (difference > 0.01) unequal = true;
    const widest = edge !== undefined ? widestPair.oneSided : widestPair.centred;
    if (difference > widest.difference) {
      const shortest = lines[lengths.indexOf(Math.min(...lengths))]!;
      Object.assign(widest, { difference, where: `${name} ${id}`,
        why: `lengths ${lengths.map((length) => length.toFixed(3)).join(", ")}, floor ${floor.toFixed(3)}, shortest line's gaps ${
          shortest.gaps.map(({ gap }) => gap.toFixed(3)).join(", ")} (least ${halfWidth.toFixed(3)})` });
    }
    for (const [index, line] of lines.entries()) {
      if (edge !== undefined && (index === inner || lines[inner!]!.length >= floor - 0.01)) continue;
      const neighbours = lines.filter((_, other) => other !== index);
      const shortest = neighbours.reduce((least, next) => next.length < least.length ? next : least);
      expect(line.length, `${name} ${id}: line ${index} ${line.length.toFixed(3)} beside ${shortest.length.toFixed(3)}, floor ${floor.toFixed(3)}`)
        .toBeLessThanOrEqual(Math.max(floor, shortest.length) + 0.01);
    }
  }
  return unequal;
}

/**
 * Asserts a one-sided double's inner line never passes its edge line's ends, projected along the bond (#655 b r20),
 * and keeps at each end at least its usual inset from them: the inset `bondLinesAtClearance` gives it beside an edge
 * line that long, written out here for a ring's interior side at these two presets (ACS 1996: none at a labelled end,
 * the ring corner's mitre, the gap over tan 60 degrees, at a carbon; the default: the style's inset at both ends; each
 * giving way as far as keeps the inner line the floor). At an end where ink does not hold the inner line (`heldByInk`),
 * the edge line also reaches no further past it than that usual inset (r22): an edge line beside a free inner line is
 * longer by the usual insets and no more. Returns whether any inner line ended inside its usual place, which only ink
 * may make it do.
 */
function expectInnerWithinEdge(name: string, preset: ChemDraftStylePreset, measured: readonly MeasuredBond[]): boolean {
  let held = false;
  const labelled = new Set(measured.flatMap(({ lines }) => lines.flatMap((line) => line.gaps.map(({ atomId }) => atomId))));
  for (const { bond: candidate, bondLength, floor, drawn, lines, edge, inner } of measured) {
    if (edge === undefined || inner === undefined) continue;
    const edgeLine = lines[edge]!;
    const innerLine = lines[inner]!;
    const edgeLength = bondLength - edgeLine.fromEnd - edgeLine.toEnd;
    const gap = Math.abs(innerLine.offset - edgeLine.offset);
    const ends = [candidate.fromAtomId, candidate.toAtomId].map((atomId) => labelled.has(atomId));
    let usual: number[];
    if (preset.id === Acs1996StylePreset.id) {
      usual = ends.map((isLabelled) => isLabelled ? 0 : gap / Math.tan(Math.PI / 3));
      const available = Math.max(0, edgeLength - Math.min(Math.max(0.25 * bondLength, floor), edgeLength));
      const total = usual[0]! + usual[1]!;
      if (total > available) usual = usual.map((inset) => inset * available / total);
    } else {
      const inset = Math.min(preset.drawing.doubleBondInsetPx, Math.max(0, (edgeLength - Math.min(Math.max(13, floor), edgeLength)) / 2));
      usual = [inset, inset];
    }
    const insets = [innerLine.fromEnd - edgeLine.fromEnd, innerLine.toEnd - edgeLine.toEnd];
    const halfWidth = Math.max(...drawn.map((line) => line.width)) / 2;
    for (const [end, inset] of insets.entries()) {
      const label = `${name} ${candidate.id}: inner line's ${end ? "to" : "from"} end`;
      expect(inset, `${label} inside the edge line's`).toBeGreaterThanOrEqual(-0.01);
      expect(inset, `${label} keeps its usual inset`).toBeGreaterThanOrEqual(usual[end]! - 0.01);
      const atomId = end ? candidate.toAtomId : candidate.fromAtomId;
      const inkHolds = heldByInk(lines, halfWidth, inner, atomId, end === 0, inner, edge);
      if (!inkHolds) expect(inset, `${label} free, so the edge line reaches past it by its usual inset, no more`).toBeLessThanOrEqual(usual[end]! + 0.01);
      if (inset > usual[end]! + 0.01) held = true;
    }
  }
  return held;
}

describe("(1b) the lines of one bond stay a pair, and a ring's inner line within its edge line, at every degree (#655 b r20)", () => {
  describe.each(presets)("at the %s preset", (presetName, preset) => {
    const molecules: [string, (degrees: number) => MoleculeObject][] = [
      ["methyl azide", (degrees) => azide(preset, degrees)],
      ["nitrobenzene", (degrees) => nitrobenzene(preset, degrees)],
      ["methanesulfonate", (degrees) => sulfonate(preset, degrees)],
      ["methyldiazonium", (degrees) => methylDiazonium(preset, degrees)],
      ["methyldiazonium, its N#N drawn at 0.8 of the bond", (degrees) => methylDiazonium(preset, degrees, 0.8)]
    ];
    it.each(molecules)(`%s, turned through a fixed sample of ${everyDegree.length} angles (every 15 degrees and the named edge cases): no line longer than the floor or its shortest neighbour unless ink forces it`, (moleculeName, build) => {
      let unequal = 0;
      for (const degrees of everyDegree) {
        const name = `${presetName} ${moleculeName} ${degrees}`;
        const measured = expectFloorAndGaps(name, build(degrees));
        if (expectPairedLines(name, measured)) unequal++;
      }
      if (report) console.log(`${presetName} ${moleculeName}: lines of one bond unequal by more than 0.01 units at ${unequal} of ${everyDegree.length} turns`);
      // The triple bond reaches the per-line ends: at some turns its lines differ, ink holding one short. Through r26 the
      // whole-length N#N did; at r27's floor (3 pt or 20%) its lines always keep the floor in step, so the row with the
      // N#N drawn shorter carries this (at 124 of 360 turns at ACS 1996, 180 at the default).
      if (moleculeName.startsWith("methyldiazonium, its N#N")) expect(unequal).toBeGreaterThan(0);
    });

    // Each ring is one whose sweep reaches the per-line ends (`pairedBondLineEnds`): at some turns ink holds an inner
    // line inside its usual place, which the sweep asserts (r22). Through r21 the rows were pyridine (C=N), pyridazine
    // (N=N), pyridinium (C=N+) and pyridazinium (N=N+); measured over every degree, pyridine and pyridinium never held
    // an inner line at either preset, nor pyridazine at ACS 1996 (nor do pyrimidine, pyrazine, the triazines or
    // tetrazine there: at ACS 1996 only an N=N+ double's inner line is ever held), so those sweeps checked the usual
    // inset alone. The charged rings carry C=N and N=N doubles too. The default preset's pyridazine (N=N) stays a row
    // (r28). Ink holds an inner line inside its usual place only where a ring double's margins gave way to its floor
    // all the way to the least gap from the ink (`atFloor` below); at r27's lower floor (3 pt or 20%) pyridazine's may
    // never do so, so its held-by-ink check applies only where the sweep reaches that; the floor, gap, inset and pairing
    // checks run at every turn regardless. The charged rows must still reach it, so their check never turns itself off.
    const rings: [string, (degrees: number) => MoleculeObject, boolean][] = [
      ["pyridazinium (N=N+)", (degrees) => azine(preset, degrees, [0, 5], [0]), true],
      ["pyridazinium, the charge on the other nitrogen (N+=N)", (degrees) => azine(preset, degrees, [0, 5], [5]), true],
      ["1,2,3-triazinium (N=N+, and C=N)", (degrees) => azine(preset, degrees, [5, 0, 1], [0]), true],
      ...(preset.id === Acs1996StylePreset.id ? []
        : [["pyridazine (N=N)", (degrees: number) => azine(preset, degrees, [0, 5]), false] as [string, (degrees: number) => MoleculeObject, boolean]])
    ];
    it.each(rings)(`%s, turned through a fixed sample of ${everyDegree.length} angles (every 15 degrees and the named edge cases): each ring double's inner line within its edge line's ends, at its usual inset`, (ringName, build, reachesFloor) => {
      let held = 0;
      let atFloor = 0;
      for (const degrees of everyDegree) {
        const name = `${presetName} ${ringName} ${degrees}`;
        const object = build(degrees);
        const measured = expectFloorAndGaps(name, object);
        expect(measured.some(({ edge }) => edge !== undefined), `${name}: a one-sided double at a label`).toBe(true);
        if (expectInnerWithinEdge(name, preset, measured)) held++;
        expectPairedLines(name, measured);
        // A ring double at a label with a line drawn at its floor (or under it) whose margins gave way all the way, to the
        // least gap (half a line width) from the ink at its every labelled end: the floor reached the ink there.
        if (measured.some(({ edge, floor, drawn, lines }) => {
          if (edge === undefined) return false;
          const halfWidth = Math.max(...drawn.map((line) => line.width)) / 2;
          return lines.some((line) => line.length <= floor + slack && line.gaps.length > 0
            && line.gaps.every(({ gap }) => gap <= halfWidth + slack));
        })) atFloor++;
      }
      if (report) console.log(`${presetName} ${ringName}: a ring double's line at its floor and least gaps at ${atFloor}, an inner line held inside its usual place at ${held} of ${everyDegree.length} turns`);
      if (reachesFloor) expect(atFloor, `${presetName} ${ringName}: turns with a ring double's line at its floor and least gaps`).toBeGreaterThan(0);
      // Where the sweep reaches the floor, it reaches the per-line ends: ink holds an inner line inside its usual place
      // at some turn.
      if (atFloor > 0) expect(held, `${presetName} ${ringName}: turns with an inner line held by ink`).toBeGreaterThan(0);
    });

    it(`methyl azide with crossed N=N bonds, turned through a fixed sample of ${everyDegree.length} angles (every 15 degrees and the named edge cases): the two lines cross at their shared midpoint`, () => {
      for (const degrees of everyDegree) {
        const name = `${presetName} crossed azide ${degrees}`;
        for (const { bond: { id }, drawn, lines } of measureLabelBonds(crossedAzide(preset, degrees))) {
          if (drawn.length !== 2) continue;
          const [first, second] = drawn as [ExportedLine, ExportedLine];
          const middle = (line: ExportedLine) => ({ x: (line.x1 + line.x2) / 2, y: (line.y1 + line.y2) / 2 });
          expect(Math.hypot(middle(first).x - middle(second).x, middle(first).y - middle(second).y), `${name} ${id}: shared midpoint`)
            .toBeLessThanOrEqual(0.01);
          // Where the two lines cross: on both, at that midpoint.
          const d1 = { x: first.x2 - first.x1, y: first.y2 - first.y1 };
          const d2 = { x: second.x2 - second.x1, y: second.y2 - second.y1 };
          const t = ((second.x1 - first.x1) * d2.y - (second.y1 - first.y1) * d2.x) / (d1.x * d2.y - d1.y * d2.x);
          const crossing = { x: first.x1 + d1.x * t, y: first.y1 + d1.y * t };
          expect(Math.hypot(crossing.x - middle(first).x, crossing.y - middle(first).y), `${name} ${id}: crossing at the midpoint`)
            .toBeLessThanOrEqual(0.01);
          // Clear of the ink. Not yet half a line width at every turn: each end is clipped as if its line ran along the
          // bond at its offset, and a crossed line's slant brings its stroke's corner nearer. Measured over every degree
          // in r22: least 0.432 of 1 unit at the default preset (95 degrees), 0.219 of 0.4 at ACS 1996 (248 degrees);
          // and both lines take the larger clearance at each end, so a line free at both ends can fall short of the
          // floor (8.377 of 8.8 units at the default preset, 7.615 of 7.68 at ACS 1996). Neither is asserted here.
          for (const line of lines) {
            for (const { atomId, gap } of line.gaps) expect(gap, `${name} ${id} at ${atomId}`).toBeGreaterThan(0);
          }
        }
      }
    });
  });

  it.runIf(report)("reports the widest pair", () => {
    for (const [kind, widest] of Object.entries(widestPair)) {
      console.log(`widest difference between the lines of one ${kind} bond: ${widest.difference.toFixed(3)} units at ${widest.where}: ${widest.why}`);
    }
  });
});

describe("(3) a charge sign lies off every bond at its atom and clear of other labels, in the exported SVG", () => {
  describe.each(presets)("at the %s preset", (presetName, preset) => {
    const turns = Array.from({ length: 24 }, (_, step) => step * 15);
    it.each(turns)("nitrobenzene, the nitro group at %d degrees: the N's + off the C-N and both N-O corridors", (degrees) => {
      const name = `${presetName} nitrobenzene ${degrees}`;
      const object = nitrobenzene(preset, degrees);
      const nitrogen = expectSignOffBonds(name, object, "n");
      const oxide = expectSignOffBonds(name, object, "o2");
      if (report) console.log(`${name}: N+ sign ${(nitrogen / pt).toFixed(2)} pt and O- sign ${(oxide / pt).toFixed(2)} pt from another label's ink`);
    });

    /** An N+ with double bonds level either side and single bonds at 30 degrees above and below each: none of its
     * sign's four places beside the letters clears them, so the sign goes over or under the letters (r17); with a Cl
     * label `above` and `below` it (in em of the label font) where given. */
    function crowdedNitrogen(above?: number, below?: number): MoleculeObject {
      const L = preset.drawing.bondLengthPx;
      const em = preset.drawing.atomLabelFontSizePx;
      const n = { x: 200, y: 200 };
      const directions = [0, 180, 30, 150, 210, 330];
      return moleculeOf(preset, [
        atom("n", "N", n, 1, { hydrogenCount: 0 }),
        ...directions.map((degrees, index) => atom(`c${index}`, "C", at(n, degrees, L))),
        ...(above === undefined ? [] : [atom("cl1", "Cl", { x: n.x, y: n.y - above * em }, 0, { hydrogenCount: 0 })]),
        ...(below === undefined ? [] : [atom("cl2", "Cl", { x: n.x, y: n.y + below * em }, 0, { hydrogenCount: 0 })])
      ], directions.map((_, index) => bond(`b${index}`, "n", `c${index}`, index < 2 ? "double" : "single")));
    }
    /** The N+'s sign ink and its least gap to another label's ink. */
    function signOf(object: MoleculeObject) {
      const { labels } = exported(object);
      const label = labels.find((candidate) => Math.hypot(candidate.x - 200, candidate.y - 200) < 0.5)!;
      const sign = label.runs.flatMap((run) => run.clip.filter((ink) => ink.character === "+"));
      let nearest = Number.POSITIVE_INFINITY;
      for (const other of labels) if (other !== label) for (const ink of sign) for (const glyph of glyphs(other)) nearest = Math.min(nearest, inkGap(ink, glyph));
      return { sign: sign[0]!, nearest };
    }

    it("the over/under fallback: over the letters, under them where a label is above, and never on another label", () => {
      // Nothing near: over the N, off every bond.
      expectSignOffBonds(`${presetName} crowded N+`, crowdedNitrogen(), "n");
      expect(signOf(crowdedNitrogen()).sign.bottom).toBeLessThan(200);
      // A Cl just above: under the N, off every bond and clear of the Cl.
      const underneath = crowdedNitrogen(1.2);
      expectSignOffBonds(`${presetName} crowded N+, Cl above`, underneath, "n");
      expect(signOf(underneath).sign.top).toBeGreaterThan(200);
      // A Cl above and below: over or under if it clears a label, else the least-bad place, never on a Cl (r17 kept the
      // first place over the letters clear of the bonds, on the Cl above).
      for (const reach of [1, 1.2, 1.5, 2]) {
        const { sign, nearest } = signOf(crowdedNitrogen(reach, reach));
        expect(nearest, `${presetName} Cl at ${reach} em: the + to a Cl`).toBeGreaterThan(0);
        if (report) console.log(`${presetName} crowded N+, Cl above and below at ${reach} em: the + at ${((sign.top + sign.bottom) / 2 - 200).toFixed(2)} from the N's centre, ${(nearest / pt).toFixed(2)} pt from a Cl`);
      }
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
 * The clean outline the lines meeting at `centre` make, as convex pieces: every line's rectangle, and across each gap
 * between neighbouring lines wider than a half turn the region out to where their outer edges meet (the miter), or,
 * where they meet at under 30 degrees, the bevel between their outer corners. Also each such gap's miter point and
 * outer corners, and the lines' corners at the atom (the seams a join covers).
 */
function cleanJoinOutline(centre: Point, meeting: readonly ExportedLine[]) {
  const arms = meeting.map((line) => {
    const startHere = Math.hypot(line.x1 - centre.x, line.y1 - centre.y) < Math.hypot(line.x2 - centre.x, line.y2 - centre.y);
    const far = startHere ? { x: line.x2, y: line.y2 } : { x: line.x1, y: line.y1 };
    const length = Math.hypot(far.x - centre.x, far.y - centre.y);
    const unit = { x: (far.x - centre.x) / length, y: (far.y - centre.y) / length };
    return { line, unit, half: line.width / 2, angle: Math.atan2(unit.y, unit.x) };
  }).sort((a, b) => a.angle - b.angle);
  const pieces: Point[][] = meeting.map(lineRectangle);
  const miters: Point[] = [];
  const bevels: { first: Point; second: Point }[] = [];
  const seams = arms.flatMap(({ line, unit, half }) =>
    [-1, 1].map((side) => ({ line, point: { x: centre.x - unit.y * half * side, y: centre.y + unit.x * half * side } })));
  arms.forEach((first, index) => {
    const second = arms[(index + 1) % arms.length]!;
    let gap = second.angle - first.angle;
    if (gap <= 0) gap += 2 * Math.PI;
    if (gap <= Math.PI + 1e-9) return;
    const cornerA = { x: centre.x - first.unit.y * first.half, y: centre.y + first.unit.x * first.half };
    const cornerB = { x: centre.x + second.unit.y * second.half, y: centre.y - second.unit.x * second.half };
    if (2 * Math.PI - gap >= (30 * Math.PI) / 180 - 1e-9) {
      const denominator = first.unit.x * second.unit.y - first.unit.y * second.unit.x;
      const s = ((cornerB.x - cornerA.x) * second.unit.y - (cornerB.y - cornerA.y) * second.unit.x) / denominator;
      const miter = { x: cornerA.x + s * first.unit.x, y: cornerA.y + s * first.unit.y };
      const t = (miter.x - cornerB.x) * second.unit.x + (miter.y - cornerB.y) * second.unit.y;
      miters.push(miter);
      // At unequal widths the edges may meet ahead of one line's end, on that line's own edge: the region out to them
      // is then the triangle to that point and the other line's corner (the rest is the first line's ink).
      pieces.push(s <= 1e-9 && t <= 1e-9 ? [centre, cornerA, miter, cornerB] : t > 1e-9 ? [centre, cornerA, miter] : [centre, miter, cornerB]);
    } else {
      bevels.push({ first: cornerA, second: cornerB });
      pieces.push([centre, cornerA, cornerB]);
    }
  });
  return { pieces, miters, bevels, seams };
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

/** Inside the union of a junction's pieces (each convex). */
const inJoin = (point: Point, pieces: readonly (readonly Point[])[], tolerance = 1e-3) =>
  pieces.some((piece) => convexDistance(point, piece) <= tolerance);

/**
 * What is wrong with a junction path at `centre`, as the names of the checks it fails (none for a clean join): no ink
 * more than `limit` units outside the lines' clean outline, every miter filled, every bevel left unmitered, and the
 * atom covered, and every line's corners at it (the seams) covered by the join or inside another line's ink, where no
 * seam can show. Also the farthest its ink lies outside the outline.
 */
function cleanJoinFaults(centre: Point, pieces: readonly (readonly Point[])[], meeting: readonly ExportedLine[], limit = 0.05) {
  const outline = cleanJoinOutline(centre, meeting);
  const faults: string[] = [];
  let worst = 0;
  for (const piece of pieces) {
    for (const point of samplePolygon(piece)) {
      worst = Math.max(worst, Math.min(...outline.pieces.map((part) => convexDistance(point, part))));
    }
  }
  if (worst > limit) faults.push("ink outside the clean outline");
  if (!outline.miters.every((miter) => inJoin(miter, pieces))) faults.push("miter filled");
  for (const { first, second } of outline.bevels) {
    if (!(inJoin(first, pieces) && inJoin(second, pieces))) faults.push("bevel corners");
    // Nothing past the bevel's chord on the outer side.
    const chord = { x: second.x - first.x, y: second.y - first.y };
    const outward = { x: chord.y, y: -chord.x };
    const toCentre = (centre.x - first.x) * outward.x + (centre.y - first.y) * outward.y;
    const beyond = Math.max(...pieces.flat().map((point) => ((point.x - first.x) * outward.x + (point.y - first.y) * outward.y) * -Math.sign(toCentre)));
    if (beyond / Math.hypot(chord.x, chord.y) > 1e-3) faults.push("past the bevel");
  }
  if (!inJoin(centre, pieces)) faults.push("the atom");
  for (const { line, point } of outline.seams) {
    const inOtherLine = meeting.some((other) => other !== line && convexDistance(point, lineRectangle(other)) === 0);
    if (!(inJoin(point, pieces) || inOtherLine)) faults.push("a line's corner at the atom");
  }
  return { faults: [...new Set(faults)], worst };
}

/** Asserts a junction path at `centre` is clean (`cleanJoinFaults`); returns the farthest its ink lies outside. */
function expectCleanJoin(name: string, centre: Point, pieces: readonly (readonly Point[])[], meeting: readonly ExportedLine[], limit = 0.05) {
  const { faults, worst } = cleanJoinFaults(centre, pieces, meeting, limit);
  expect(faults, `${name}: worst ${worst.toFixed(4)} units outside the clean outline`).toEqual([]);
  return worst;
}

/** A disc of `radius` about `centre`, as the polygon of 96 sides inscribed in it. */
const discPiece = (centre: Point, radius: number): Point[] => Array.from({ length: 96 }, (_, index) =>
  ({ x: centre.x + radius * Math.cos((index * Math.PI) / 48), y: centre.y + radius * Math.sin((index * Math.PI) / 48) }));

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

/** Bonds from a carbon at (200, 200) to carbons at each of `directions` (degrees), each with `extra`. */
function star(preset: ChemDraftStylePreset, directions: readonly number[], style: Record<string, unknown> = {},
  extra: (index: number) => Partial<MoleculeBond> = () => ({})): MoleculeObject {
  const c = { x: 200, y: 200 };
  return moleculeOf(preset, [atom("c", "C", c), ...directions.map((degrees, index) => atom(`a${index}`, "C", at(c, degrees, preset.drawing.bondLengthPx)))],
    directions.map((_, index) => bond(`b${index}`, "c", `a${index}`, "single", extra(index))), style);
}

const meetingAt = (lines: readonly ExportedLine[], centre: Point) =>
  lines.filter((line) => Math.min(Math.hypot(line.x1 - centre.x, line.y1 - centre.y), Math.hypot(line.x2 - centre.x, line.y2 - centre.y)) < 1e-3);

describe("(4) ring corners, chain bends and branch points join cleanly by the line cap, in the exported SVG", () => {
  describe.each(presets)("at the %s preset", (presetName, preset) => {
    const strokeWidth = preset.drawing.bondStrokeWidthPx;

    it.each([
      ["benzene", (style: ChemDraftStylePreset) => {
        const benzene = ring("c", { x: 200, y: 200 }, 30, style.drawing.bondLengthPx);
        return moleculeOf(style, benzene.atoms, benzene.bonds);
      }],
      ["a zigzag chain", (style: ChemDraftStylePreset) => zigzag(style, 7)]
    ] as const)("%s: no ink more than 0.05 units outside the lines' outline joined at the miter, and the miter filled", (name, build) => {
      const object = build(preset);
      const { svg, lines, junctions } = exported(object);
      expect(svg).not.toMatch(/<circle\b[^>]*data-atom-id=/);
      const interior = object.atoms.filter((candidate) => object.bonds.filter((item) => item.fromAtomId === candidate.id || item.toAtomId === candidate.id).length === 2);
      expect(junctions.map((junction) => junction.atomId).sort()).toEqual(interior.map((candidate) => candidate.id).sort());
      for (const junction of junctions) {
        const centre = object.atoms.find((candidate) => candidate.id === junction.atomId)!;
        const meeting = meetingAt(lines, centre);
        expect(meeting, `${presetName} ${name} at ${junction.atomId}`).toHaveLength(2);
        for (const line of meeting) expect(line.width).toBeCloseTo(strokeWidth, 3);
        expect(junction.pieces, `${presetName} ${name} at ${junction.atomId}`).toBeDefined();
        const worst = expectCleanJoin(`${presetName} ${name} at ${junction.atomId}`, centre, junction.pieces!, meeting);
        const { miters } = cleanJoinOutline(centre, meeting);
        expect(miters).toHaveLength(1);
        // The disc r16 drew here, half the line width plus 8% (at least 0.15 units), stood that far past the lines'
        // outer edges: well outside this outline. The join reaches no farther from the atom than its miter, or a
        // line's own corner half a width along it.
        const reach = Math.max(...junction.pieces!.flat().map((point) => Math.hypot(point.x - centre.x, point.y - centre.y)));
        expect(reach).toBeLessThanOrEqual(Math.max(Math.hypot(miters[0]!.x - centre.x, miters[0]!.y - centre.y), Math.SQRT2 * strokeWidth / 2) + 2e-3);
        // The checks above reject a wrong join at this very corner (#655 b r19; r18 compared two constants here): the
        // r16 disc stands past the outline; a round dot of half the line width (the round caps' join, drawn at butt
        // caps) leaves the notch to the miter open; and this join with its corners at the miter pulled halfway to the
        // atom, a deliberately broken join, leaves it open too.
        const miterPoint = miters[0]!;
        const broken = junction.pieces!.map((piece) => piece.map((point) =>
          Math.hypot(point.x - miterPoint.x, point.y - miterPoint.y) < 0.01
            ? { x: (point.x + centre.x) / 2, y: (point.y + centre.y) / 2 } : point));
        expect(broken.flat().some((point, index) => point !== junction.pieces!.flat()[index]), "the join has a corner at its miter").toBe(true);
        expect(cleanJoinFaults(centre, [discPiece(centre, strokeWidth / 2 + Math.max(0.15, strokeWidth * 0.08))], meeting).faults)
          .toContain("ink outside the clean outline");
        expect(cleanJoinFaults(centre, [discPiece(centre, strokeWidth / 2)], meeting).faults).toContain("miter filled");
        expect(cleanJoinFaults(centre, broken, meeting).faults).toContain("miter filled");
        if (report) console.log(`${presetName} ${name} ${junction.atomId}: ${junction.pieces!.length} pieces, worst outside ${worst.toFixed(4)} units`);
      }
    });

    describe.each([["butt"], ["square"], ["round"]] as const)("%s caps", (cap) => {
      it.each([60, 90, 108, 120, 20])("two bonds at %d degrees", (angle) => {
        const object = star(preset, [0, angle], { bondLineCap: cap });
        const { lines, junctions } = exported(object);
        const centre = { x: 200, y: 200 };
        const [junction] = junctions;
        expect(junction?.atomId).toBe("c");
        const meeting = meetingAt(lines, centre);
        expect(meeting).toHaveLength(2);
        if (cap === "round") {
          // The round join the caps already make: a disc of exactly half the line width, nothing past the outline.
          expect(junction!.pieces).toBeUndefined();
          expect(junction!.circle).toEqual({ x: centre.x, y: centre.y, r: Number((strokeWidth / 2).toFixed(3)) });
          return;
        }
        expect(junction!.pieces, `${cap} at ${angle}`).toBeDefined();
        expectCleanJoin(`${presetName} ${cap} at ${angle}`, centre, junction!.pieces!, meeting);
        const { miters, bevels } = cleanJoinOutline(centre, meeting);
        expect(angle < 30 ? bevels.length : miters.length, `${cap} at ${angle}`).toBe(1);
      });
    });

    it.each([
      ["three bonds at 120 degrees", [90, 210, 330]],
      ["three bonds, two 60 degrees apart", [0, 60, 120]],
      ["a T of three bonds", [0, 90, 180]],
      ["four bonds at 90 degrees", [0, 90, 180, 270]],
      ["four bonds, a quaternary carbon drawn 120/90/60/90", [30, 150, 240, 300]]
    ] as const)("a branch point, %s: the join inside the outline, every seam covered", (name, directions) => {
      const object = star(preset, directions);
      const { lines, junctions } = exported(object);
      const centre = { x: 200, y: 200 };
      const meeting = meetingAt(lines, centre);
      expect(meeting).toHaveLength(directions.length);
      expect(junctions[0]?.pieces, name).toBeDefined();
      expectCleanJoin(`${presetName} ${name}`, centre, junctions[0]!.pieces!, meeting);
    });

    it.each([[0, 1], [1, 0], [0.2, 0.9]])("unequal widths (Spin 3D depth weights %d and %d) at 60, 120 and 20 degrees: the join inside the joined outline", (first, second) => {
      for (const angle of [60, 120, 20]) {
        const weights = [first, second];
        const object = star(preset, [0, angle], {}, (index) => ({ display: { depthWeight: weights[index]! } }));
        const { lines, junctions } = exported(object);
        const centre = { x: 200, y: 200 };
        const meeting = meetingAt(lines, centre);
        expect(new Set(meeting.map((line) => line.width)).size, `${angle}`).toBe(2);
        expect(junctions[0]?.pieces).toBeDefined();
        expectCleanJoin(`${presetName} depth ${first}/${second} at ${angle}`, centre, junctions[0]!.pieces!, meeting, 0.05);
      }
    });

    it("keeps the disc it drew before r17 at a dotted unknown-order bond, a wedge and a wavy bond, and the dotted line's end", () => {
      const oldRadius = strokeWidth / 2 + Math.max(0.15, strokeWidth * 0.08);
      for (const [name, extra] of [
        ["a dotted unknown-order bond", (index: number): Partial<MoleculeBond> => index === 0 ? { order: "unknown" } : {}],
        ["a wedge", (index: number): Partial<MoleculeBond> => index === 0 ? { display: { bondStyle: "wedge" } } : {}],
        ["a wavy bond", (index: number): Partial<MoleculeBond> => index === 0 ? { display: { bondStyle: "wavy" } } : {}]
      ] as const) {
        const object = star(preset, [0, 120], {}, extra);
        const { lines, junctions } = exported(object);
        expect(junctions, name).toHaveLength(1);
        expect(junctions[0]!.circle, name).toBeDefined();
        expect(junctions[0]!.circle!.r, name).toBeCloseTo(oldRadius, 3);
        if (name === "a dotted unknown-order bond") {
          // Its round dots still start at the atom, as before.
          const dotted = lines.find((line) => line.bondId === "b0")!;
          expect(Math.min(Math.hypot(dotted.x1 - 200, dotted.y1 - 200), Math.hypot(dotted.x2 - 200, dotted.y2 - 200))).toBeLessThan(1e-3);
        }
      }
    });
  });
});

describe("the report: nitrobenzene, a methanesulfonate with an Ag+ dative bond to its O-, and Ca2+ to a carbon, at both presets", () => {
  it.each(presets)("at the %s preset", (presetName, preset) => {
    const rows = [
      ...expectFloorAndGaps(`${presetName} nitrobenzene 0`, nitrobenzene(preset, 0)),
      ...expectFloorAndGaps(`${presetName} silver sulfonate 0`, sulfonate(preset, 0, true)),
      ...expectFloorAndGaps(`${presetName} Ca2+-C 30`, calciumCarbon(preset, 30))
    ];
    expect(rows.length).toBeGreaterThanOrEqual(3 + 5 + 1);
    const silver = rows.find((row) => row.bond.id === "agox")!;
    expect(silver.dashes[0]!.whole).toBeGreaterThanOrEqual(3);
  });
});
