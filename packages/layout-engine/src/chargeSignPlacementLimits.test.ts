// Where a bare element's charge sign goes at the edges of `elementChargeRunClearOfBonds` (#655 b, review of
// r8): an untrusted document's far-apart atoms and tiny label font cannot stall the lookup of the bonds near a
// label (`bondGrid`); when no place clears the bonds, the least-bad place keeps off other labels' ink;
// a bond ending inside the label's letters still keeps the sign off its path; a wedge, hashed or bold bond
// blocks at the width it draws; a label with more than one run keeps its sign where it always went; and the
// same drawing always places its signs the same way.

import { DefaultNativeDrawingStyle, type MoleculeBond, type MoleculeObject } from "@chemdraft/chem-core";
import { describe, expect, it } from "vitest";
import {
  atomLabelBondDirections,
  atomLabelBondGapPx,
  atomLabelLayout,
  planMoleculeAtomLabels,
  type AtomLabelBondDirection,
  type AtomLabelLayoutRun,
  type AtomLabelPlan,
  type LayoutBounds
} from "./index";
import { chargeSignGlyphInk } from "./chargeSignBondInk.fixture";

const style = DefaultNativeDrawingStyle;

function moleculeOf(atoms: MoleculeObject["atoms"], bonds: MoleculeObject["bonds"], objectStyle: MoleculeObject["style"] = {}): MoleculeObject {
  return {
    id: "m", type: "molecule", x: 0, y: 0, width: 10, height: 10, rotation: 0, style: objectStyle,
    structureFormat: "smiles", structure: "", superatoms: [], rGroups: [], atoms, bonds
  };
}

/** The sign's ink box relative to its label's anchor, for a layout of `label` at `drawingStyle`: its glyphs' own ink
 * (`chargeSignGlyphInk`), which bonds keep their gap from since #655 b r14. */
function signInk(_label: string, layout: AtomLabelPlan["layout"], drawingStyle = style): LayoutBounds {
  return chargeSignGlyphInk(layout, drawingStyle);
}

function boxGap(a: LayoutBounds, b: LayoutBounds): number {
  return Math.hypot(
    Math.max(0, a.x - (b.x + b.width), b.x - (a.x + a.width)),
    Math.max(0, a.y - (b.y + b.height), b.y - (a.y + a.height))
  );
}

/** What a plain pass over every bond gives the sign: `atomLabelBondDirections` read with all of them. */
function linearScanSign(object: MoleculeObject, plan: AtomLabelPlan): AtomLabelLayoutRun {
  const atom = object.atoms.find((candidate) => candidate.id === plan.atom.id)!;
  const atomById = new Map(object.atoms.map((candidate) => [candidate.id, candidate]));
  const directions = atomLabelBondDirections(atom, object.bonds, atomById, plan.drawingStyle, { molecule: object });
  return atomLabelLayout(plan.label, plan.drawingStyle, undefined, directions).runs.at(-1)!;
}

describe("the bonds near a label are looked up in bounded work", () => {
  /**
   * An O- with one bond, at a label font of 0.01 px, and bonds whose atoms lie 2e12 apart (one passing just
   * above the label), at 1e15 and at 1e300. The grid's cells are 3 em (0.03 px) wide, so registering the
   * passing bond in every cell of its box, as it used to be, would have taken some 6.7e13 cells, and a bond at
   * 1e15 was walked in cell indices too large for a step of one to move.
   */
  function farApart(passY: number, objectStyle: MoleculeObject["style"] = {}): MoleculeObject {
    return moleculeOf([
      { id: "o", element: "O", x: 0, y: 0, formalCharge: -1 },
      { id: "c", element: "C", x: -0.02, y: 0, formalCharge: 0 },
      { id: "p1", element: "C", x: -1e12, y: passY, formalCharge: 0 },
      { id: "p2", element: "C", x: 1e12, y: passY, formalCharge: 0 },
      { id: "q1", element: "C", x: 1e15, y: 1e15, formalCharge: 0 },
      { id: "q2", element: "C", x: 1e15 + 0.02, y: 1e15, formalCharge: 0 },
      { id: "z1", element: "C", x: 1e300, y: 1e300, formalCharge: 0 },
      { id: "z2", element: "C", x: -1e300, y: 1e300, formalCharge: 0 }
    ], [
      { id: "co", fromAtomId: "c", toAtomId: "o", order: "single" },
      { id: "pp", fromAtomId: "p1", toAtomId: "p2", order: "single" },
      { id: "qq", fromAtomId: "q1", toAtomId: "q2", order: "single" },
      { id: "zz", fromAtomId: "z1", toAtomId: "z2", order: "single" }
    ], {
      atomLabelFontSizePx: 0.01, bondStrokeWidthPx: 0.0008, bondBoldWidthPx: 0.002, bondLengthPx: 0.02,
      multipleBondGapPx: 0.002, atomLabelPaddingPx: 0.001, ...objectStyle
    });
  }

  it("finishes fast and places the sign as a pass over every bond does, the passing bond included", () => {
    // The passing bond 0.34 em above the atom (0.6 em before #655 b drew the sign smaller and lower, 0.5 em before
    // r13 placed a "-" by its own ink, 0.037 em lower still, 0.46 em before r14 kept bonds from the sign's glyph ink
    // rather than its run's taller box), where it blocks the sign's ordinary place.
    const object = farApart(-0.0034);
    const started = performance.now();
    const plan = planMoleculeAtomLabels(object).find((candidate) => candidate.atom.id === "o")!;
    expect(performance.now() - started).toBeLessThan(2000);
    expect(plan.label).toBe("O-");
    const sign = plan.layout.runs.at(-1)!;
    expect(sign).toEqual(linearScanSign(object, plan));
    // The bond passing above the label is found: without it the sign keeps its ordinary raised place.
    const ownOnly = atomLabelLayout(plan.label, plan.drawingStyle, undefined, atomLabelBondDirections(
      object.atoms[0]!, [object.bonds[0]!], new Map(object.atoms.map((atom) => [atom.id, atom])), plan.drawingStyle,
      { molecule: object }
    )).runs.at(-1)!;
    expect(ownOnly.y).toBeLessThan(0);
    expect(sign.y).toBeGreaterThan(0);
  });

  it("reads every bond where a label's font makes its lookup wider than the grid allows", () => {
    // The label font 1e6 px against the molecule's 0.01: a lookup 6e6 px across, 2e8 cells each way.
    const object = farApart(-0.006, { atomLabelFontSizes: { o: 1e6 } });
    const started = performance.now();
    const plan = planMoleculeAtomLabels(object).find((candidate) => candidate.atom.id === "o")!;
    expect(performance.now() - started).toBeLessThan(2000);
    expect(plan.layout.runs.at(-1)).toEqual(linearScanSign(object, plan));
  });
});

describe("the least-bad place when no place clears the bonds", () => {
  // Four wide bands, one through each place, the lower-left one narrowest: alone, the sign takes lower left.
  const diagonal = Math.SQRT1_2;
  const blocked: AtomLabelBondDirection[] = [
    { x: diagonal, y: -diagonal, halfWidth: 6 },
    { x: -diagonal, y: -diagonal, halfWidth: 6 },
    { x: diagonal, y: diagonal, halfWidth: 6 },
    { x: -diagonal, y: diagonal, halfWidth: 2 }
  ];

  it("never lands on another label's letters where a place off them exists", () => {
    const alone = atomLabelLayout("N+", style, undefined, blocked);
    const lowerLeft = signInk("N+", alone);
    expect(alone.runs.at(-1)!.textAnchor).toBe("end");
    expect(alone.runs.at(-1)!.y).toBeGreaterThan(0);
    // Another label's ink over the lower-left place and every move it may take (0.2 em each way).
    const reach = 0.2 * style.atomLabelFontSizePx + 1;
    const neighbour = {
      x: lowerLeft.x - reach, y: lowerLeft.y - 1,
      width: lowerLeft.width + 2 * reach, height: lowerLeft.height + reach + 1
    };
    const crowded = atomLabelLayout("N+", style, undefined, blocked, [neighbour]);
    const sign = signInk("N+", crowded);
    // Still on a bond (every place is), but off the other label's ink.
    expect(boxGap(sign, neighbour)).toBeGreaterThan(0);
    expect(crowded.runs.at(-1)).not.toEqual(alone.runs.at(-1));
  });

  it("breaks a tie in how far it reaches into the bonds by the gap to the other labels' ink", () => {
    // One band wide enough to hold every place and move whole: each reaches into it equally deep.
    const everywhere: AtomLabelBondDirection[] = [{ x: -1, y: 0, halfWidth: 1000, from: { x: 1000, y: 0 }, length: 1e4, passing: true }];
    const alone = atomLabelLayout("N+", style, undefined, everywhere).runs.at(-1)!;
    // The first place, raised after the symbol, unmoved.
    expect(alone).toEqual(atomLabelLayout("N+", style).runs.at(-1));
    // Another label's ink up and to the right: the sign goes as far from it as it can, lowered before the symbol.
    const away = atomLabelLayout("N+", style, undefined, everywhere, [{ x: 30, y: -32, width: 2, height: 2 }]).runs.at(-1)!;
    expect(away.textAnchor).toBe("end");
    expect(away.y).toBeGreaterThan(0);
  });
});

describe("a bond ending inside the label's letters", () => {
  it("still keeps the sign off its path: the band from the atom is kept at no gap", () => {
    // A bond leaving straight up, 8 px either side of its path, ending 4 px from the atom, inside the N's ink
    // (its top is 6 px above): it draws no ink past the letters, so only its path from the atom blocks.
    const short: AtomLabelBondDirection = { x: 0, y: -1, halfWidth: 8, length: 4 };
    const layout = atomLabelLayout("N+", style, undefined, [short]);
    const ordinary = atomLabelLayout("N+", style);
    const ink = signInk("N+", layout);
    // The ordinary sign's ink reaches down into the path's band (8 px each side, up to 4 px above the atom) ...
    const ordinaryInk = signInk("N+", ordinary);
    expect(ordinaryInk.x).toBeLessThan(8);
    expect(ordinaryInk.y + ordinaryInk.height).toBeGreaterThan(-4);
    // ... so the sign moves, up and just clear of it.
    expect(layout.runs.at(-1)).not.toEqual(ordinary.runs.at(-1));
    expect(ink.x >= 8 || ink.y + ink.height <= -4 + 1e-9).toBe(true);
    // A thin bond there does not reach the sign: it keeps its ordinary place.
    expect(atomLabelLayout("N+", style, undefined, [{ ...short, halfWidth: 1 }]).runs.at(-1)).toEqual(ordinary.runs.at(-1));
  });
});

describe("a wedge, hashed or bold bond blocks the sign at the width it draws", () => {
  /** An O- bonded left, and a bond 50 px long passing `passY` px above it (7.5: 12 before #655 b lowered the sign,
   * 8.6 before r13 placed a "-" by its own ink, 0.55 px lower, 8.1 before r14 kept bonds from the sign's glyph ink, to
   * keep its thicker drawings within reach and its plain line out of it), drawn `display`. */
  const passY = -7.5;
  function passingAbove(display?: MoleculeBond["display"]): MoleculeObject {
    return moleculeOf([
      { id: "o", element: "O", x: 0, y: 0, formalCharge: -1 },
      { id: "c", element: "C", x: -style.bondLengthPx, y: 0, formalCharge: 0 },
      { id: "p1", element: "C", x: -25, y: passY, formalCharge: 0 },
      { id: "p2", element: "C", x: 25, y: passY, formalCharge: 0 }
    ], [
      { id: "co", fromAtomId: "c", toAtomId: "o", order: "single" },
      { id: "pp", fromAtomId: "p1", toAtomId: "p2", order: "single", ...(display ? { display } : {}) }
    ]);
  }
  const passingHalfWidth = (object: MoleculeObject, plan: AtomLabelPlan) => atomLabelBondDirections(
    object.atoms[0]!, object.bonds, new Map(object.atoms.map((atom) => [atom.id, atom])), plan.drawingStyle, { molecule: object }
  ).find((direction) => direction.passing)!.halfWidth;
  const planOf = (object: MoleculeObject) => planMoleculeAtomLabels(object).find((plan) => plan.atom.id === "o")!;

  const plain = passingAbove();
  const plainPlan = planOf(plain);

  it("leaves the sign raised after the symbol past a plain bond, whose line is thinner", () => {
    expect(plainPlan.layout.runs.at(-1)!.y).toBeLessThan(0);
    expect(plainPlan.layout.runs.at(-1)).toEqual(atomLabelLayout("O-", plainPlan.drawingStyle).runs.at(-1));
  });

  it.each([
    ["wedge", { bondStyle: "wedge" }],
    ["hashed", { bondStyle: "hashed" }],
    ["bold", { bondStyle: "bold" }]
  ] as const)("moves it clear of a %s bond", (_name, display) => {
    const object = passingAbove(display as MoleculeBond["display"]);
    const plan = planOf(object);
    const halfWidth = passingHalfWidth(object, plan);
    expect(halfWidth).toBeGreaterThan(passingHalfWidth(plain, plainPlan));
    // Lowered, and its ink at least the label's bond gap from the band the bond draws.
    const sign = plan.layout.runs.at(-1)!;
    expect(sign.y).toBeGreaterThan(0);
    const ink = signInk(plan.label, plan.layout, plan.drawingStyle);
    const bandBottom = passY + halfWidth;
    expect(ink.y - bandBottom).toBeGreaterThanOrEqual(atomLabelBondGapPx(plan.drawingStyle, plan.drawingStyle) - 1e-9);
  });

  it("reads a wedge and a hashed wedge alike, at their broad end, wider than a bold bond, wider than a plain one", () => {
    const wedge = passingAbove({ bondStyle: "wedge" });
    const hashed = passingAbove({ bondStyle: "hashed" });
    const bold = passingAbove({ bondStyle: "bold" });
    expect(passingHalfWidth(wedge, planOf(wedge))).toBe(passingHalfWidth(hashed, planOf(hashed)));
    expect(passingHalfWidth(bold, planOf(bold))).toBeGreaterThan(passingHalfWidth(plain, plainPlan));
    expect(passingHalfWidth(wedge, planOf(wedge))).toBeGreaterThan(passingHalfWidth(bold, planOf(bold)));
  });
});

describe("a charged label of more than one run keeps its sign's ordinary place", () => {
  // Bands through all four places a bare element's sign may take.
  const diagonal = Math.SQRT1_2;
  const blocked: AtomLabelBondDirection[] = [
    { x: diagonal, y: -diagonal, halfWidth: 6 },
    { x: -diagonal, y: -diagonal, halfWidth: 6 },
    { x: diagonal, y: diagonal, halfWidth: 6 },
    { x: -diagonal, y: diagonal, halfWidth: 6 }
  ];

  it.each(["NH3+", "H3N+"])("%s", (label) => {
    const ordinary = atomLabelLayout(label, style);
    expect(atomLabelLayout(label, style, undefined, blocked)).toEqual(ordinary);
    expect(atomLabelLayout(label, style, undefined, blocked, [{ x: -20, y: -20, width: 40, height: 40 }])).toEqual(ordinary);
  });
});

describe("the same drawing places its signs the same way every time", () => {
  /** Two nitro groups and a carboxylate side by side, with a bond passing near them. */
  function crowded(): MoleculeObject {
    const length = style.bondLengthPx;
    const ring = Array.from({ length: 6 }, (_, index) => {
      const angle = (index * Math.PI) / 3;
      return { id: `c${index}`, element: "C", x: 200 + length * Math.cos(angle), y: 200 + length * Math.sin(angle), formalCharge: 0 };
    });
    const out = (index: number, distance: number) => {
      const angle = (index * Math.PI) / 3;
      return { x: 200 + (length + distance) * Math.cos(angle), y: 200 + (length + distance) * Math.sin(angle) };
    };
    const arm = (index: number, distance: number, turn: number) => {
      const base = out(index, distance);
      const angle = (index * Math.PI) / 3 + turn;
      return { x: base.x + length * Math.cos(angle), y: base.y + length * Math.sin(angle) };
    };
    return moleculeOf([
      ...ring,
      { id: "na", element: "N", formalCharge: 1, ...out(0, length) },
      { id: "na0", element: "O", formalCharge: -1, ...arm(0, length, -Math.PI / 3) },
      { id: "na1", element: "O", formalCharge: 0, ...arm(0, length, Math.PI / 3) },
      { id: "nb", element: "N", formalCharge: 1, ...out(1, length) },
      { id: "nb0", element: "O", formalCharge: 0, ...arm(1, length, -Math.PI / 3) },
      { id: "nb1", element: "O", formalCharge: -1, ...arm(1, length, Math.PI / 3) },
      { id: "cx", element: "C", formalCharge: 0, ...out(3, length) },
      { id: "cx0", element: "O", formalCharge: -1, ...arm(3, length, -Math.PI / 3) },
      { id: "cx1", element: "O", formalCharge: 0, ...arm(3, length, Math.PI / 3) },
      { id: "p1", element: "C", formalCharge: 0, x: 200 + 2 * length, y: 200 + 1.2 * length },
      { id: "p2", element: "C", formalCharge: 0, x: 200 + 2 * length, y: 200 + 2.2 * length }
    ], [
      ...ring.map((atom, index): MoleculeBond => ({
        id: `r${index}`, fromAtomId: atom.id, toAtomId: `c${(index + 1) % 6}`, order: index % 2 ? "double" : "single"
      })),
      ...(["na", "nb", "cx"] as const).flatMap((prefix, position): MoleculeBond[] => [
        { id: `${prefix}-ring`, fromAtomId: `c${[0, 1, 3][position]}`, toAtomId: prefix, order: "single" },
        { id: `${prefix}-0`, fromAtomId: prefix, toAtomId: `${prefix}0`, order: "single" },
        { id: `${prefix}-1`, fromAtomId: prefix, toAtomId: `${prefix}1`, order: "double" }
      ]),
      { id: "pp", fromAtomId: "p1", toAtomId: "p2", order: "single", display: { bondStyle: "wedge" } }
    ]);
  }

  it("planned twice, from the same molecule and from a fresh copy of it, the labels are identical", () => {
    const object = crowded();
    const first = planMoleculeAtomLabels(object);
    expect(first.filter((plan) => /[+-]$/.test(plan.label)).length).toBeGreaterThanOrEqual(5);
    expect(planMoleculeAtomLabels(object)).toEqual(first);
    expect(planMoleculeAtomLabels(crowded())).toEqual(first);
    expect(planMoleculeAtomLabels(structuredClone(object))).toEqual(first);
  });
});
