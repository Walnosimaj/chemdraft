// #655 b, review of r9/r10: a bond whose own gap is 0 (a CDXML MarginWidth="0") still keeps a charge sign off
// its band, and the indexed read of the bonds near a label (`atomLabelBondIndex`) gives exactly the full scan.

import { DefaultNativeDrawingStyle, type MoleculeObject } from "@chemdraft/chem-core";
import { describe, expect, it } from "vitest";
import {
  atomLabelBondDirections,
  atomLabelBondIndex,
  atomLabelLayout,
  planMoleculeAtomLabels,
  type AtomLabelBondDirection,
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

/** The sign's glyph ink (`chargeSignGlyphInk`), which bonds keep their gap from since #655 b r14. */
const signInk = (_label: string, layout: AtomLabelPlan["layout"], drawingStyle = style): LayoutBounds =>
  chargeSignGlyphInk(layout, drawingStyle);

/** Whether the box meets a horizontal band at `y`, `halfWidth` either side. */
const meetsHorizontalBand = (box: LayoutBounds, y: number, halfWidth: number) =>
  box.y < y + halfWidth && box.y + box.height > y - halfWidth;

describe("a bond whose gap is 0 still keeps the sign off its band", () => {
  it("moves the sign off a passing bond through its ordinary place, at gap 0 as at a gap", () => {
    const ordinary = atomLabelLayout("O-", style);
    const ink = signInk("O-", ordinary);
    const y = ink.y + ink.height / 2;
    const passing = (gapPx: number): AtomLabelBondDirection =>
      ({ x: 1, y: 0, halfWidth: 0.5, from: { x: -60, y }, length: 120, gapPx, passing: true });
    for (const gapPx of [0, 1]) {
      const layout = atomLabelLayout("O-", style, undefined, [passing(gapPx)]);
      expect(layout.runs.at(-1), `gap ${gapPx}`).not.toEqual(ordinary.runs.at(-1));
      const moved = signInk("O-", layout);
      expect(meetsHorizontalBand(moved, y, 0.5 + gapPx - 1e-9), `gap ${gapPx}`).toBe(false);
    }
    // A band well clear of every place still leaves the sign where it was, at gap 0.
    expect(atomLabelLayout("O-", style, undefined, [{ ...passing(0), from: { x: -60, y: y - 200 } }]).runs.at(-1))
      .toEqual(ordinary.runs.at(-1));
  });

  it("in a molecule whose margin is 0, as a CDXML MarginWidth=\"0\" opens", () => {
    const ordinary = atomLabelLayout("O-", style);
    const ink = signInk("O-", ordinary);
    const y = ink.y + ink.height / 2;
    const object = moleculeOf([
      { id: "o", element: "O", x: 0, y: 0, formalCharge: -1 },
      { id: "c", element: "C", x: -style.bondLengthPx, y: 0, formalCharge: 0 },
      { id: "p1", element: "C", x: -25, y, formalCharge: 0 },
      { id: "p2", element: "C", x: 25, y, formalCharge: 0 }
    ], [
      { id: "co", fromAtomId: "c", toAtomId: "o", order: "single" },
      { id: "pp", fromAtomId: "p1", toAtomId: "p2", order: "single" }
    ], { bondMarginWidthPx: 0, atomLabelBondClearancePx: 0 });
    const plan = planMoleculeAtomLabels(object).find((candidate) => candidate.atom.id === "o")!;
    expect(plan.label).toBe("O-");
    const atomById = new Map(object.atoms.map((atom) => [atom.id, atom]));
    const passing = atomLabelBondDirections(object.atoms[0]!, object.bonds, atomById, plan.drawingStyle, { molecule: object })
      .find((direction) => direction.passing)!;
    expect(passing.gapPx).toBe(0);
    const moved = signInk(plan.label, plan.layout, plan.drawingStyle);
    expect(meetsHorizontalBand(moved, y, passing.halfWidth - 1e-9)).toBe(false);
    expect(plan.layout.runs.at(-1)).not.toEqual(atomLabelLayout("O-", plan.drawingStyle).runs.at(-1));
  });
});

describe("indexed bond reads give exactly the full scan", () => {
  const em = style.atomLabelFontSizePx;
  const object = moleculeOf([
    // A charged label drawn off its atom.
    { id: "n", element: "N", x: 0, y: 0, formalCharge: 1, labelOffset: { x: 0.8 * em, y: -0.5 * em } },
    { id: "c", element: "C", x: -style.bondLengthPx, y: 0, formalCharge: 0 },
    // A bond 60 em long passing just below the label, its atoms far outside the label's reach.
    { id: "l1", element: "C", x: -30 * em, y: 0.9 * em, formalCharge: 0 },
    { id: "l2", element: "C", x: 30 * em, y: 0.9 * em, formalCharge: 0 },
    // A zero-length bond near the label, and one at the label's atom.
    { id: "z1", element: "C", x: 0.5 * em, y: 0.5 * em, formalCharge: 0 },
    { id: "z2", element: "C", x: 0.5 * em, y: 0.5 * em, formalCharge: 0 },
    { id: "z3", element: "C", x: 0, y: 0, formalCharge: 0 },
    // A charged label with an ordinary bond, far from the rest.
    { id: "o", element: "O", x: 200 * em, y: 0, formalCharge: -1 },
    { id: "oc", element: "C", x: 200 * em - style.bondLengthPx, y: 0, formalCharge: 0 }
  ], [
    { id: "cn", fromAtomId: "c", toAtomId: "n", order: "single" },
    { id: "long", fromAtomId: "l1", toAtomId: "l2", order: "double" },
    { id: "zero", fromAtomId: "z1", toAtomId: "z2", order: "single" },
    { id: "zero-own", fromAtomId: "n", toAtomId: "z3", order: "single" },
    // Bonds to an atom the molecule does not hold: at the label's atom, and passing.
    { id: "ghost-own", fromAtomId: "n", toAtomId: "ghost", order: "single" },
    { id: "ghost-pass", fromAtomId: "ghost", toAtomId: "z1", order: "single" },
    { id: "oc", fromAtomId: "oc", toAtomId: "o", order: "single" },
    { id: "ghost-o", fromAtomId: "o", toAtomId: "missing", order: "single" }
  ]);
  const atomById = new Map(object.atoms.map((atom) => [atom.id, atom]));

  it.each([
    ["without the molecule", false],
    ["with the molecule", true]
  ] as const)("for every atom, %s", (_name, withMolecule) => {
    const index = atomLabelBondIndex(object.bonds, atomById, style);
    for (const atom of object.atoms) {
      const options = withMolecule ? { molecule: object } : {};
      const full = atomLabelBondDirections(atom, object.bonds, atomById, style, options);
      const indexed = atomLabelBondDirections(atom, object.bonds, atomById, style, { ...options, bondIndex: index });
      expect(indexed, atom.id).toEqual(full);
    }
    // The cases are really read: the labelled N sees its own bond and the long passing one, and nothing more.
    const n = atomLabelBondDirections(object.atoms[0]!, object.bonds, atomById, style, { bondIndex: index });
    expect(n.filter((direction) => !direction.passing)).toHaveLength(1);
    expect(n.filter((direction) => direction.passing).map((direction) => direction.length)).toEqual([60 * em]);
  });

  it("an index built from another bonds array is not read", () => {
    const index = atomLabelBondIndex(object.bonds.slice(0, 1), atomById, style);
    const atom = object.atoms[0]!;
    expect(atomLabelBondDirections(atom, object.bonds, atomById, style, { bondIndex: index }))
      .toEqual(atomLabelBondDirections(atom, object.bonds, atomById, style));
  });
});
