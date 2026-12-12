import { describe, expect, it } from "vitest";
import type { DocumentObject, ElectronMarkObject, MoleculeObject } from "@chemdraft/chem-core";
import {
  electronMarkMaxSearchRings, electronMarkPlacementPointForAtom, electronMarkSearchRingCount, nativeRadicalDotNearDistancePx,
  nativeRadicalPlacementPointForAtom, planNativeRadicalDots, radicalDotOverlapsAtomText
} from "./index";

function carbene(x: number, y: number, markRadicals = 2): MoleculeObject {
  return { id: "molecule", type: "molecule", x: x - 24, y: y - 12, width: 48, height: 24,
    rotation: 0, style: {}, structureFormat: "smiles", structure: "", atoms: [
      { id: "left", element: "C", formalCharge: 0, x: x - 24, y: y + 12 },
      { id: "atom", element: "C", formalCharge: 0, x, y, markRadicals },
      { id: "right", element: "C", formalCharge: 0, x: x + 24, y: y + 12 }
    ], bonds: [
      { id: "b1", fromAtomId: "left", toAtomId: "atom", order: "single" },
      { id: "b2", fromAtomId: "atom", toAtomId: "right", order: "single" }
    ], superatoms: [], rGroups: [] };
}

function dot(id: string, x: number, y: number): ElectronMarkObject {
  return { id, type: "electron-mark", markKind: "radical-dot", x, y, width: 18, height: 18, rotation: 0,
    style: {}, anchor: { kind: "atom", objectId: "molecule", atomId: "atom" } };
}

const overlaps = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.abs(a.x - b.x) < 18 && Math.abs(a.y - b.y) < 18;

describe("planNativeRadicalDots", () => {
  it("places two distinct dots on a carbene, on the page and away from each other", () => {
    const plans = planNativeRadicalDots(carbene(300, 300), [], { width: 792, height: 612 });
    expect(plans).toHaveLength(2);
    expect(plans.map(plan => [plan.atomId, plan.atomIndex, plan.ordinal, plan.defaulted]))
      .toEqual([["atom", 1, 1, false], ["atom", 1, 2, false]]);
    expect(overlaps(plans[0]!, plans[1]!)).toBe(false);
  });

  it("numbers a missing dot after the dots the page already carries", () => {
    const molecule = carbene(300, 300);
    const existing = planNativeRadicalDots({ ...molecule, atoms: molecule.atoms.map(atom =>
      atom.id === "atom" ? { ...atom, markRadicals: 1 } : atom) }, [], { width: 792, height: 612 })[0]!;
    const plans = planNativeRadicalDots(molecule, [dot("kept", existing.x, existing.y)], { width: 792, height: 612 });
    expect(plans).toMatchObject([{ atomId: "atom", ordinal: 2, defaulted: false }]);
    expect(overlaps(plans[0]!, existing)).toBe(false);
  });

  it("places unbounded dots where a page that does not reach them would place them", () => {
    // Far from the page's top-left corner, a page large enough to hold every candidate gives the same frames.
    const onPage = planNativeRadicalDots(carbene(1000, 1000), [], { width: 4000, height: 4000 });
    const unbounded = planNativeRadicalDots(carbene(1000, 1000), [], "unbounded");
    expect(unbounded).toHaveLength(2);
    unbounded.forEach((plan, index) => {
      expect(plan.x).toBeCloseTo(onPage[index]!.x, 9);
      expect(plan.y).toBeCloseTo(onPage[index]!.y, 9);
    });
  });

  it("does not clamp unbounded dots at the page origin", () => {
    const plans = planNativeRadicalDots(carbene(0, 0), [], "unbounded");
    expect(plans).toHaveLength(2);
    expect(plans.some(plan => plan.x < 0 || plan.y < 0)).toBe(true);
    expect(overlaps(plans[0]!, plans[1]!)).toBe(false);
  });

  it("returns nothing for a closed-shell molecule", () => {
    expect(planNativeRadicalDots(carbene(300, 300, 0), [], "unbounded")).toEqual([]);
  });
});

/** A straight chain of `count` carbons along y = `y`, starting at x = `x0`, with a radical on each listed index. */
function chain(count: number, x0: number, y: number, radicalIndices: readonly number[]): MoleculeObject {
  const atoms = Array.from({ length: count }, (_, index) => ({
    id: `a${index + 1}`, element: "C", formalCharge: 0, x: x0 + index * 24, y: y + (index % 2 ? 12 : 0),
    ...(radicalIndices.includes(index) ? { markRadicals: 1 } : {})
  }));
  return { id: "chain", type: "molecule", x: x0, y, width: count * 24, height: 12, rotation: 0, style: {},
    structureFormat: "smiles", structure: "", atoms,
    bonds: atoms.slice(1).map((atom, index) => ({ id: `b${index + 1}`, fromAtomId: atoms[index]!.id, toAtomId: atom.id, order: "single" as const })),
    superatoms: [], rGroups: [] };
}

describe("radical dots clamped to the page edge", () => {
  const page = { width: 816, height: 1056 };
  const frameOverlaps = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    Math.abs(a.x - b.x) < 20 && Math.abs(a.y - b.y) < 20;

  it("keeps the dots of atoms past the page edge distinct and marks each distant", () => {
    // Atoms 71, 73, 75 and 77 lie far past the right edge, so their dots can only be clamped onto it.
    const molecule = chain(78, 0, 535, [70, 72, 74, 76]);
    const plans = planNativeRadicalDots(molecule, [], page);
    expect(plans).toHaveLength(4);
    for (const [index, plan] of plans.entries()) {
      expect(plan.x).toBeGreaterThanOrEqual(0);
      expect(plan.x + plan.width).toBeLessThanOrEqual(page.width);
      for (const other of plans.slice(index + 1)) expect(frameOverlaps(plan, other), `${plan.atomId} / ${other.atomId}`).toBe(false);
      const atom = molecule.atoms[plan.atomIndex]!;
      expect(plan.distancePx).toBeCloseTo(Math.hypot(plan.x + 9 - atom.x, plan.y + 9 - atom.y), 9);
      expect(plan.distant).toBe(true);
      expect(plan.clamped).toBe(true);
    }
  });

  it("marks a dot the clamp moved only a short way", () => {
    // Atom 35 lies 16 px past the right edge, so the clamp pulls its dot back onto the page.
    const molecule = chain(35, 16, 535, [34]);
    const [plan, ...rest] = planNativeRadicalDots(molecule, [], page);
    expect(rest).toEqual([]);
    expect(plan).toMatchObject({ atomIndex: 34, clamped: true, distant: false, crowded: false });
    expect(plan!.x + plan!.width).toBe(page.width);
  });

  it("clears marks already on the page when it clamps", () => {
    const molecule = chain(78, 0, 535, [76]);
    const first = planNativeRadicalDots(molecule, [], page)[0]!;
    const kept: ElectronMarkObject = { ...dot("kept", first.x, first.y), anchor: { kind: "atom", objectId: "other", atomId: "x" } };
    const plans = planNativeRadicalDots(molecule, [kept], page);
    expect(plans).toHaveLength(1);
    expect(frameOverlaps(plans[0]!, kept)).toBe(false);
  });

  it("does not mark a dot beside an on-page atom as distant", () => {
    const plans = planNativeRadicalDots(carbene(300, 300), [], page);
    const molecule = carbene(300, 300);
    for (const plan of plans) {
      expect(plan.distant).toBe(false);
      expect(plan.clamped).toBe(false);
      expect(plan.distancePx).toBeLessThanOrEqual(nativeRadicalDotNearDistancePx(molecule));
    }
  });
});

describe("radicalDotOverlapsAtomText", () => {
  const frame = (x: number, y: number) => ({ x: x - 9, y: y - 9, width: 18, height: 18 });
  const own = { moleculeId: "molecule", atomId: "atom" };
  /** Methanol as O–C, the O at (`x`, `y`): the O draws the label "HO", whose glyph box spans x − 16.7 to x + 5.8. */
  const methanol = (x: number, y: number): MoleculeObject => ({ ...carbene(x, y, 0), id: "other", atoms: [
    { id: "o", element: "O", formalCharge: 0, x, y },
    { id: "c", element: "C", formalCharge: 0, x: x + 24, y: y + 12 }
  ], bonds: [{ id: "b", fromAtomId: "o", toAtomId: "c", order: "single" }] });

  it("reports a frame over any atom's point, its own atom's included", () => {
    const molecule = carbene(300, 300);
    expect(radicalDotOverlapsAtomText(frame(300, 300), [molecule], own)).toBe(true);
    expect(radicalDotOverlapsAtomText(frame(276, 312), [molecule], own)).toBe(true);
    // 24 px above its own atom, 43 px from either neighbour: clear.
    expect(radicalDotOverlapsAtomText(frame(300, 276), [molecule], own)).toBe(false);
  });

  it("reports a dot nearer another atom's point than its own atom's, even with that point outside the frame", () => {
    const molecule = carbene(300, 300);
    // 15.6 px from its own atom, 12.2 px from the left carbon, whose point lies 3 px outside the frame.
    expect(radicalDotOverlapsAtomText(frame(288, 310), [molecule], own)).toBe(true);
    // Owned by the left carbon, the same dot is nearer its own atom than any other: clear.
    expect(radicalDotOverlapsAtomText(frame(288, 310), [molecule], { moleculeId: "molecule", atomId: "left" })).toBe(false);
  });

  it("reports a dot nearer another molecule's atom label than its own atom, with every atom point farther", () => {
    const molecule = carbene(300, 300);
    // The dot is 24 px from its own atom. The HO label's glyph box starts 18.3 px from it; the O point is 35 px away.
    expect(radicalDotOverlapsAtomText(frame(300, 276), [molecule, methanol(335, 276)], own)).toBe(true);
    // Moved 15 px farther, the label's box is 33.3 px away: clear.
    expect(radicalDotOverlapsAtomText(frame(300, 276), [molecule, methanol(350, 276)], own)).toBe(false);
  });

  it("does not count the dot's own atom's label", () => {
    const other = methanol(500, 300);
    // 16 px above its O, 6 px above the HO glyph box. Owned by the O, the label is its own: clear.
    expect(radicalDotOverlapsAtomText(frame(500, 284), [other], { moleculeId: "other", atomId: "o" })).toBe(false);
    // The same frame owned by the C (36.9 px away) lies nearer the O's label: reported.
    expect(radicalDotOverlapsAtomText(frame(500, 284), [other], { moleculeId: "other", atomId: "c" })).toBe(true);
  });

  it("refuses an owner that is not among the molecules checked", () => {
    expect(() => radicalDotOverlapsAtomText(frame(300, 276), [carbene(300, 300)], { moleculeId: "molecule", atomId: "missing" }))
      .toThrow('Radical dot owner atom "missing" of molecule "molecule" is not among the molecules checked.');
  });
});

describe("placement ring count", () => {
  it.each([
    [816, 1056],
    [1e6, 1e6],
    [1e15, 1e15],
    [Number.MAX_VALUE, Number.MAX_VALUE],
    [Infinity, Infinity]
  ])("stays finite and capped for a %s x %s page", (width, height) => {
    const rings = electronMarkSearchRingCount(width, height, 20);
    expect(Number.isInteger(rings)).toBe(true);
    expect(rings).toBeGreaterThanOrEqual(1);
    expect(rings).toBeLessThanOrEqual(electronMarkMaxSearchRings);
  });

  it("keeps the full reach of an ordinary page", () => {
    expect(electronMarkSearchRingCount(816, 1056, 20)).toBe(1 + Math.ceil(Math.hypot(816, 1056) / 20));
  });

  it("ends a search with no free spot on a very large finite page", () => {
    const molecule = carbene(300, 300);
    const cover = { x: -1e16, y: -1e16, width: 2e16, height: 2e16, rotation: 0 };
    const started = performance.now();
    expect(electronMarkPlacementPointForAtom(molecule, "atom", [molecule], 1e15, 1e15, { occupiedMarks: [cover] })).toBeUndefined();
    expect(performance.now() - started).toBeLessThan(5000);
  });
});

describe("radical placement on a page without a finite size", () => {
  it("ends the second dot's search at an infinite page size", () => {
    const molecule = carbene(300, 300);
    const objects: DocumentObject[] = [molecule, dot("first", 291, 270)];
    const point = nativeRadicalPlacementPointForAtom(molecule, "atom", objects, Infinity, Infinity);
    expect(point).toBeDefined();
    expect(overlaps({ x: point!.x - 9, y: point!.y - 9 }, { x: 291, y: 270 })).toBe(false);
  });

  it("ends when no candidate is free at an infinite page size", () => {
    // Every candidate of every ring is covered, so only a finite reach lets the search end.
    const molecule = carbene(300, 300);
    const cover: ElectronMarkObject = { ...dot("cover", -1e7, -1e7), width: 2e7, height: 2e7 };
    expect(nativeRadicalPlacementPointForAtom(molecule, "atom", [molecule, cover], Infinity, Infinity)).toBeUndefined();
  });

  it("declines a page size that is not a number", () => {
    const molecule = carbene(300, 300);
    expect(nativeRadicalPlacementPointForAtom(molecule, "atom", [molecule, dot("first", 291, 270)], NaN, 612)).toBeUndefined();
  });
});

describe("a radical dot on a labelled atom (besideLabels: desktop single SMILES paste only)", () => {
  /** A nitroxide fragment C–N(–C)–O•, the O at (`x`, `y`), bond length 28: the O draws the label "O". */
  function nitroxide(x: number, y: number): MoleculeObject {
    const atoms = [
      { id: "o", element: "O", formalCharge: 0, x, y, markRadicals: 1 },
      { id: "n", element: "N", formalCharge: 0, x, y: y + 28 },
      { id: "c1", element: "C", formalCharge: 0, x: x - 24.2, y: y + 42 },
      { id: "c2", element: "C", formalCharge: 0, x: x + 24.2, y: y + 42 },
      // A methyl on c1, toward the slot a charge on O would take (the next bond position).
      { id: "m", element: "C", formalCharge: 0, x: x - 30, y: y + 14 }
    ];
    return { id: "molecule", type: "molecule", x: x - 30, y, width: 55, height: 42, rotation: 0, style: { bondLengthPx: 28 },
      structureFormat: "smiles", structure: "", atoms, superatoms: [], rGroups: [], bonds: [
        { id: "b1", fromAtomId: "o", toAtomId: "n", order: "single" },
        { id: "b2", fromAtomId: "n", toAtomId: "c1", order: "single" },
        { id: "b3", fromAtomId: "n", toAtomId: "c2", order: "single" },
        { id: "b4", fromAtomId: "c1", toAtomId: "m", order: "single" }
      ] };
  }

  it("sits just outside the label, at the mark distance, not a bond length out between its atom and a neighbour", () => {
    const molecule = nitroxide(300, 300);
    const [plan, ...rest] = planNativeRadicalDots(molecule, [], { width: 792, height: 612 }, { besideLabels: true });
    expect(rest).toEqual([]);
    const centre = { x: plan!.x + 9, y: plan!.y + 9 };
    const own = Math.hypot(centre.x - 300, centre.y - 300);
    expect(plan).toMatchObject({ atomId: "o", defaulted: false, distant: false, crowded: false, clamped: false });
    expect(own).toBeGreaterThanOrEqual(10);
    expect(own).toBeLessThan(16);
    expect(own).toBeLessThan(28 * 0.75);
    for (const atom of molecule.atoms.slice(1)) expect(Math.hypot(centre.x - atom.x, centre.y - atom.y)).toBeGreaterThan(own * 1.5);
    // Its frame clears the atom's own point, so nothing reads it as covering its atom.
    expect(radicalDotOverlapsAtomText(plan!, [molecule], { moleculeId: "molecule", atomId: "o" })).toBe(false);
  });

  it("places the dot exactly as release does without besideLabels", () => {
    const molecule = nitroxide(300, 300);
    const page = { width: 792, height: 612 };
    expect(planNativeRadicalDots(molecule, [], page)).toEqual(planNativeRadicalDots(molecule, [], page, {}));
    expect(planNativeRadicalDots(molecule, [], page)[0]).toEqual(expect.objectContaining({ atomId: "o" }));
    expect(planNativeRadicalDots(molecule, [], page)).not.toEqual(planNativeRadicalDots(molecule, [], page, { besideLabels: true }));
  });

  it("gives each of two unpaired electrons on a bare labelled atom its own dot beside the label", () => {
    const oxygen: MoleculeObject = { ...carbene(300, 300, 0), atoms: [{ id: "atom", element: "O", formalCharge: 0, x: 300, y: 300, markRadicals: 2 }],
      bonds: [] };
    const plans = planNativeRadicalDots(oxygen, [], { width: 792, height: 612 }, { besideLabels: true });
    expect(plans).toHaveLength(2);
    expect(overlaps(plans[0]!, plans[1]!)).toBe(false);
    for (const plan of plans) {
      expect(Math.hypot(plan.x + 9 - 300, plan.y + 9 - 300)).toBeLessThan(16);
      expect(plan.defaulted).toBe(false);
    }
  });
});
