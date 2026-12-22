// A clean carbon join (`carbonJunctionJoin`) where lines of unequal width meet nearly straight. Flattening from Spin
// 3D gives neighbouring bonds slightly different widths (the depth cue); their outer edges are then nearly parallel
// and cross very far away, and through 1.2.6 that far point became a corner of a filled piece: after 2-butyne was
// flattened a stray line ran to x = -105,821, in the canvas and in Copy As SVG alike. A join now never reaches past
// the ink of the lines it joins, and no seam opens between them.
import { describe, expect, it } from "vitest";
import {
  ChemDraftSyntheticStylePreset,
  createEmptyDocument,
  stylePresetToObjectStyle,
  type MoleculeAtom,
  type MoleculeBond,
  type MoleculeObject,
  type NativeBondLineCap
} from "@chemdraft/chem-core";
import { depthCuedBondStrokeWidth, planPageSvgRender } from "./index";
import { elementFragments } from "./testing";

type Point = { x: number; y: number };

const BASE_WIDTH = stylePresetToObjectStyle(ChemDraftSyntheticStylePreset).bondStrokeWidthPx as number;
const BOND_LENGTH = 30;
const CENTRE: Point = { x: 200, y: 200 };

let serial = 0;

function molecule(atoms: MoleculeAtom[], bonds: MoleculeBond[], cap: NativeBondLineCap): MoleculeObject {
  return {
    // A new id each time: plans cache immutable objects.
    id: `mol_straight_${serial++}`,
    type: "molecule",
    x: 100,
    y: 100,
    width: 200,
    height: 200,
    rotation: 0,
    style: { ...stylePresetToObjectStyle(ChemDraftSyntheticStylePreset), source: "chemdraft-native-drawing", bondLineCap: cap },
    structureFormat: "smiles",
    structure: "CC",
    atoms,
    bonds,
    chemistry: {
      formula: "C",
      atomCount: atoms.length,
      bondCount: bonds.length,
      totalCharge: 0,
      radicalCount: 0,
      isotopeLabels: [],
      stereochemistry: [],
      warnings: []
    },
    superatoms: [],
    rGroups: [],
    metadata: {}
  } as MoleculeObject;
}

/** The pieces of the join drawn at one atom, read back from its path; undefined where it is a disc. */
function joinPieces(object: MoleculeObject, atomId: string): Point[][] | undefined {
  const page = { ...createEmptyDocument({ now: "2026-12-22T00:00:00.000Z" }).pages[0]!, objects: [object] };
  const junction = planPageSvgRender(page).fragments.flatMap(elementFragments)
    .find((fragment) => fragment.attrs.class === "native-carbon-junction" && fragment.attrs["data-atom-id"] === atomId);
  expect(junction).toBeDefined();
  if (junction!.tag !== "path") return undefined;
  return String(junction!.attrs.d).split("Z").map((part) => part.trim()).filter(Boolean).map((part) => {
    const numbers = part.replace(/[ML]/g, " ").trim().split(/\s+/).map(Number);
    return numbers.flatMap((value, index) => index % 2 ? [] : [{ x: value, y: numbers[index + 1]! }]);
  });
}

/** The depth weight giving a line `factor` times the base width (`depthCuedBondStrokeWidth`). */
const weightFor = (factor: number) => (factor - 0.6) / 0.8;

interface Arm { angle: number; weight: number }

/** A carbon at `CENTRE` with one carbon at the far end of each arm, every line a plain single bond. */
function star(arms: readonly Arm[], cap: NativeBondLineCap): MoleculeObject {
  const atoms: MoleculeAtom[] = [{ id: "centre", element: "C", x: CENTRE.x, y: CENTRE.y, formalCharge: 0 }];
  const bonds: MoleculeBond[] = [];
  arms.forEach(({ angle, weight }, index) => {
    atoms.push({ id: `end_${index}`, element: "C", x: CENTRE.x + Math.cos(angle) * BOND_LENGTH,
      y: CENTRE.y + Math.sin(angle) * BOND_LENGTH, formalCharge: 0 });
    bonds.push({ id: `bond_${index}`, fromAtomId: "centre", toAtomId: `end_${index}`, order: "single",
      display: { depthWeight: weight } });
  });
  return molecule(atoms, bonds, cap);
}

function insideConvex(polygon: readonly Point[], point: Point): boolean {
  let sign = 0;
  for (let index = 0; index < polygon.length; index += 1) {
    const a = polygon[index]!;
    const b = polygon[(index + 1) % polygon.length]!;
    const turn = (b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x);
    if (Math.abs(turn) <= 1e-7) continue;
    if (sign === 0) sign = Math.sign(turn);
    else if (Math.sign(turn) !== sign) return false;
  }
  return true;
}

/** Whether `point` is in the ink a line drawn from the atom along `angle` with half-width `half` lays near the atom. */
function inLineInk(point: Point, atom: Point, angle: number, half: number, cap: NativeBondLineCap): boolean {
  const along = (point.x - atom.x) * Math.cos(angle) + (point.y - atom.y) * Math.sin(angle);
  const across = -(point.x - atom.x) * Math.sin(angle) + (point.y - atom.y) * Math.cos(angle);
  return along >= (cap === "square" ? -half : 0) - 1e-7 && Math.abs(across) <= half + 1e-7;
}

/**
 * Asserts the join at `atom` stays at the atom (every corner of every piece within `reachLimit` of it) and leaves no
 * seam: every point within the narrowest half-width of the atom is ink, a line's or the join's.
 */
function expectCleanJoin(pieces: readonly Point[][], atom: Point, lines: readonly { angle: number; half: number }[],
  cap: NativeBondLineCap, reachLimit: number) {
  const farthest = Math.max(...pieces.flat().map((point) => Math.hypot(point.x - atom.x, point.y - atom.y)));
  expect(farthest).toBeLessThanOrEqual(reachLimit);
  const narrowest = Math.min(...lines.map(({ half }) => half));
  for (let ring = 1; ring <= 4; ring += 1) {
    const radius = (narrowest * 0.98 * ring) / 4;
    for (let step = 0; step < 720; step += 1) {
      const turn = (step / 720) * 2 * Math.PI;
      const point = { x: atom.x + Math.cos(turn) * radius, y: atom.y + Math.sin(turn) * radius };
      const covered = lines.some(({ angle, half }) => inLineInk(point, atom, angle, half, cap)) ||
        pieces.some((piece) => insideConvex(piece, point));
      if (!covered) expect.fail(`seam at ${radius.toFixed(3)} from the atom, ${(turn * 180 / Math.PI).toFixed(2)} degrees`);
    }
  }
}

const DEGREE = Math.PI / 180;
const OFF_STRAIGHT = [0, 0.0001, 0.01, 0.5, 2, 10];
const RATIOS = [1, 1.05, 2];
const CAPS: NativeBondLineCap[] = ["butt", "square"];
const PAGE_ROTATIONS = [0, 0.37, 1.8, 3.9];

describe("carbon join of nearly straight lines (Spin 3D depth widths)", () => {
  const cases = OFF_STRAIGHT.flatMap((off) => (off === 0 ? [1] : [1, -1]).flatMap((side) =>
    RATIOS.flatMap((ratio) => CAPS.flatMap((cap) => [{ off: off * side, ratio, cap }]))));

  it.each(cases)("two lines $off degrees off straight, widths 1 : $ratio, $cap caps", ({ off, ratio, cap }) => {
    // Narrow first, then wide, then the other way round.
    for (const [firstFactor, secondFactor] of [[0.7, 0.7 * ratio], [0.7 * ratio, 0.7]] as const) {
      for (const rotation of PAGE_ROTATIONS) {
        const arms = [
          { angle: rotation, weight: weightFor(firstFactor) },
          { angle: rotation + Math.PI + off * DEGREE, weight: weightFor(secondFactor) }
        ];
        const pieces = joinPieces(star(arms, cap), "centre");
        expect(pieces).toBeDefined();
        const lines = arms.map(({ angle, weight }) => ({ angle, half: depthCuedBondStrokeWidth(BASE_WIDTH, weight) / 2 }));
        const widest = Math.max(...lines.map(({ half }) => half));
        // Nearly straight, a join is each line's first half-width and at most a sliver beside it: nothing past the
        // corners of those squares.
        expectCleanJoin(pieces!, CENTRE, lines, cap, Math.SQRT2 * widest + 1e-3);
      }
    }
  });

  it.each(CAPS)("three lines, two of them nearly straight, $0 caps", (cap) => {
    for (const off of OFF_STRAIGHT.flatMap((value) => [value, -value])) {
      for (const ratio of RATIOS) {
        for (const rotation of PAGE_ROTATIONS) {
          for (const branch of [90, 60, -75]) {
            const arms = [
              { angle: rotation, weight: weightFor(0.7) },
              { angle: rotation + Math.PI + off * DEGREE, weight: weightFor(0.7 * ratio) },
              { angle: rotation + branch * DEGREE, weight: weightFor(1) }
            ];
            const pieces = joinPieces(star(arms, cap), "centre");
            expect(pieces).toBeDefined();
            const lines = arms.map(({ angle, weight }) => ({ angle, half: depthCuedBondStrokeWidth(BASE_WIDTH, weight) / 2 }));
            const widest = Math.max(...lines.map(({ half }) => half));
            // A miter at 30 degrees, the sharpest drawn, stands 1 / sin 15 degrees half-widths from the atom.
            expectCleanJoin(pieces!, CENTRE, lines, cap, widest / Math.sin(15 * DEGREE) + 1e-3);
          }
        }
      }
    }
  });

  it("keeps the miter where unequal lines bend well away from straight", () => {
    // A chain bend of 120 degrees at widths 1 : 2: the outer edges meet close behind both ends, and the join still
    // reaches that miter rather than bevelling.
    const arms = [{ angle: 0, weight: weightFor(0.7) }, { angle: 120 * DEGREE, weight: weightFor(1.4) }];
    const pieces = joinPieces(star(arms, "butt"), "centre")!;
    const lines = arms.map(({ angle, weight }) => ({ angle, half: depthCuedBondStrokeWidth(BASE_WIDTH, weight) / 2 }));
    const [narrow, wide] = lines.map(({ half }) => half) as [number, number];
    // The point on the outer side at distance `narrow` from the first line (below it) and `wide` from the second.
    const sine = Math.sin(120 * DEGREE), cosine = Math.cos(120 * DEGREE);
    const miterDistance = Math.sqrt(narrow ** 2 + wide ** 2 + 2 * narrow * wide * cosine) / sine;
    const miter = pieces.flat().find((point) =>
      Math.abs(Math.hypot(point.x - CENTRE.x, point.y - CENTRE.y) - miterDistance) < 1e-3 &&
      Math.abs(point.y - CENTRE.y + narrow) < 1e-3);
    expect(miter).toBeDefined();
  });
});

/**
 * The depth weights flattening writes (`apps/desktop/src/documentWorkflow.ts`, `depthWeightFor`), mirrored here
 * because the flatten itself lives in the app: each bond's depth is the mean of its atoms', scaled over the bonds'
 * spread and rounded to hundredths.
 */
function flattenDepthWeights(depths: readonly number[], bonds: readonly [number, number][]): number[] {
  const bondDepths = bonds.map(([from, to]) => (depths[from]! + depths[to]!) / 2);
  const minimum = Math.min(...bondDepths);
  const span = Math.max(...bondDepths) - minimum;
  return bondDepths.map((depth) => Math.round(((depth - minimum) / span) * 100) / 100);
}

/**
 * A straight molecule turned in depth and flattened: atoms along the page's x axis at `bondLength` apart, each nudged
 * across by `wobble` (a conformer is never exactly straight), with depth rising along the chain.
 */
function flattenedChain(elements: readonly string[], orders: readonly MoleculeBond["order"][], wobble: readonly number[],
  cap: NativeBondLineCap): MoleculeObject {
  const bondLength = 19.2;
  const tilt = 40 * DEGREE;
  const atoms: MoleculeAtom[] = elements.map((element, index) => ({
    id: `atom_${index}`, element, x: 150 + index * bondLength * Math.cos(tilt), y: 200 + wobble[index]!, formalCharge: 0
  }));
  const pairs = orders.map((_, index) => [index, index + 1] as [number, number]);
  const weights = flattenDepthWeights(elements.map((_, index) => index * bondLength * Math.sin(tilt)), pairs);
  const bonds: MoleculeBond[] = orders.map((order, index) => ({
    id: `bond_${index}`, fromAtomId: `atom_${index}`, toAtomId: `atom_${index + 1}`, order,
    display: { depthWeight: weights[index]! }
  }));
  return molecule(atoms, bonds, cap);
}

describe("flattened straight molecules", () => {
  it.each(CAPS)("2-butyne (CC#CC) draws no stray line, $0 caps", (cap) => {
    for (const wobble of [[0, 0.02, -0.01, 0.03], [0, -0.0004, 0.0003, 0], [0, 0.15, -0.1, 0.05], [0, 0, 0, 0]]) {
      const object = flattenedChain(["C", "C", "C", "C"], ["single", "triple", "single"], wobble, cap);
      for (const atomId of ["atom_1", "atom_2"]) {
        const pieces = joinPieces(object, atomId);
        expect(pieces).toBeDefined();
        const atom = object.atoms.find((candidate) => candidate.id === atomId)!;
        const widest = Math.max(...object.bonds.map((bond) => depthCuedBondStrokeWidth(BASE_WIDTH, bond.display?.depthWeight))) / 2;
        for (const point of pieces!.flat()) {
          expect(Math.hypot(point.x - atom.x, point.y - atom.y)).toBeLessThanOrEqual(Math.SQRT2 * widest + 1e-3);
        }
      }
    }
  });

  it.each(CAPS)("acetonitrile (CC#N) draws no stray line, $0 caps", (cap) => {
    for (const wobble of [[0, 0.02, -0.01], [0, -0.0004, 0.0003], [0, 0.15, -0.1]]) {
      const object = flattenedChain(["C", "C", "N"], ["single", "triple"], wobble, cap);
      const pieces = joinPieces(object, "atom_1");
      expect(pieces).toBeDefined();
      const atom = object.atoms[1]!;
      const widest = Math.max(...object.bonds.map((bond) => depthCuedBondStrokeWidth(BASE_WIDTH, bond.display?.depthWeight))) / 2;
      for (const point of pieces!.flat()) {
        expect(Math.hypot(point.x - atom.x, point.y - atom.y)).toBeLessThanOrEqual(Math.SQRT2 * widest + 1e-3);
      }
    }
  });
});
