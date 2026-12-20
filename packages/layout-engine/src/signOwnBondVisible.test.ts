// #655 b r15: a charge sign kept raised after its symbol over its own atom's bond leaving up and to the right (r14)
// stays there only while that bond, clipped at the sign's ink plus its margin, is still clearly drawn: at least 1 pt
// or two line widths, whichever is more. In r14 a single bond from a wide charged label ("Ca2+", "Fe3+") to a plain
// carbon, leaving 0.5 to 20 degrees above the right, shrank to the 0.15 pt hair and crossed the sign's ink by up to
// 1.5 pt, though at exactly 0 degrees the same bond drew 6.4 pt. Measured at the ACS 1996 preset (10 pt labels,
// 14.4 pt bonds, 0.6 pt lines, a 1.6 pt margin), on the planned bond strokes and each glyph's own ink.

import { Acs1996StylePreset, stylePresetToObjectStyle, type MoleculeObject } from "@chemdraft/chem-core";
import { describe, expect, it } from "vitest";
import { atomLabelBondGapPx, planMoleculeAtomLabels, type AtomLabelPlan } from "./index";
import { chargeSignShapesOnPage, labelInkShapesOnPage, strokeShapesGap } from "./chargeSignBondInk.fixture";
import { plannedBondStrokes } from "./testing";

const acs = Acs1996StylePreset.drawing;
const pt = 4 / 3;
/** The least a bond kept under a raised sign stays drawn: 1 pt, or two line widths where that is more. */
const visible = Math.max(2 * acs.bondStrokeWidthPx, 1 * pt);
const margin = atomLabelBondGapPx(acs, acs, acs.atomLabelBondClearancePx);

/** A single bond from a charged `element` label to an unlabelled carbon `degrees` above the right. */
function ionToCarbon(element: string, charge: number, degrees: number): MoleculeObject {
  const radians = (degrees * Math.PI) / 180;
  return {
    id: "m", type: "molecule", x: 0, y: 0, width: 400, height: 400, rotation: 0,
    structureFormat: "smiles", structure: "", superatoms: [], rGroups: [], style: stylePresetToObjectStyle(Acs1996StylePreset),
    atoms: [
      { id: "a", element, x: 200, y: 200, formalCharge: charge, hydrogenCount: 0 },
      { id: "c", element: "C", x: 200 + acs.bondLengthPx * Math.cos(radians), y: 200 - acs.bondLengthPx * Math.sin(radians), formalCharge: 0 }
    ],
    bonds: [{ id: "b", fromAtomId: "a", toAtomId: "c", order: "single" }]
  };
}

/** The bond's drawn length, and the least gap between its line's ink and the sign's and the letters' glyph ink. */
function measured(object: MoleculeObject) {
  const plan: AtomLabelPlan = planMoleculeAtomLabels(object).find((candidate) => candidate.atom.id === "a")!;
  const strokes = plannedBondStrokes(object);
  expect(strokes).toHaveLength(1);
  const stroke = strokes[0]!;
  return {
    plan,
    sign: plan.layout.runs.at(-1)!,
    length: Math.hypot(stroke.x2 - stroke.x1, stroke.y2 - stroke.y1),
    signGap: strokeShapesGap(stroke, chargeSignShapesOnPage(plan)),
    letterGap: strokeShapesGap(stroke, labelInkShapesOnPage(plan).slice(0, -1))
  };
}

const ions: [string, number, string][] = [["Ca", 2, "Ca2+"], ["Mg", 2, "Mg2+"], ["Fe", 2, "Fe2+"], ["Zn", 2, "Zn2+"], ["Fe", 3, "Fe3+"], ["Na", 1, "Na+"]];
const angles = [0, 0.5, 5, 10, 20, 45];

describe("a charge sign over its own bond leaving up and to the right keeps that bond clearly drawn (ACS 1996)", () => {
  it("measures at the preset this was reported at", () => {
    expect(acs.atomLabelFontSizePx).toBeCloseTo(10 * pt, 9);
    expect(acs.bondLengthPx).toBeCloseTo(14.4 * pt, 9);
    expect(margin).toBeCloseTo(1.6 * pt, 9);
    // Two 0.6 pt line widths, 1.2 pt, are more than 1 pt.
    expect(visible).toBeCloseTo(1.2 * pt, 9);
  });

  describe.each(ions)("%s%s+ (%s) to a carbon", (element, charge, label) => {
    it.each(angles)("at %d degrees: drawn at least 1.2 pt, and its margin from every glyph", (degrees) => {
      const { plan, sign, length, signGap, letterGap } = measured(ionToCarbon(element, charge, degrees));
      expect(plan.label).toBe(label);
      // Still after the symbol and above its middle line.
      expect(sign.textAnchor, `${label} at ${degrees}`).toBe("start");
      expect(length, `${label} at ${degrees}: drawn length`).toBeGreaterThanOrEqual(visible - 1e-9);
      expect(signGap, `${label} at ${degrees}: gap to the sign`).toBeGreaterThanOrEqual(margin - 0.05 * pt);
      expect(letterGap, `${label} at ${degrees}: gap to the letters`).toBeGreaterThanOrEqual(margin - 0.05 * pt);
    });

    it("draws the bond alike at 0 and 0.5 degrees: no step where it starts to rise", () => {
      const level = measured(ionToCarbon(element, charge, 0));
      const rising = measured(ionToCarbon(element, charge, 0.5));
      expect(rising.sign.textAnchor).toBe(level.sign.textAnchor);
      expect(Math.sign(rising.sign.y)).toBe(Math.sign(level.sign.y));
      expect(Math.abs(rising.length - level.length), label).toBeLessThan(0.1 * pt);
    });
  });

  it("draws an O-'s bond alike at 0 and 0.5 degrees, the sign rising clear of it at both", () => {
    const oxide = (degrees: number) => {
      const object = ionToCarbon("O", -1, degrees);
      return measured(object);
    };
    const level = oxide(0);
    const rising = oxide(0.5);
    expect(level.plan.label).toBe("O-");
    expect(rising.sign).toMatchObject({ textAnchor: "start", x: level.sign.x });
    expect(Math.abs(rising.length - level.length)).toBeLessThan(0.1 * pt);
    for (const { length, signGap, letterGap } of [level, rising]) {
      expect(length).toBeGreaterThanOrEqual(visible);
      expect(Math.min(signGap, letterGap)).toBeGreaterThanOrEqual(margin - 0.05 * pt);
    }
  });
});
