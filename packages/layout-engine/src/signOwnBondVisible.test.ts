// #655 b r15: a charge sign kept raised after its symbol over its own atom's bond leaving up and to the right (r14)
// stays there only while that bond, clipped at the sign's ink plus its margin, is still clearly drawn: at least 1 pt
// or two line widths, whichever is more. In r14 a single bond from a wide charged label ("Ca2+", "Fe3+") to a plain
// carbon, leaving 0.5 to 20 degrees above the right, shrank to the 0.15 pt hair and crossed the sign's ink by up to
// 1.5 pt, though at exactly 0 degrees the same bond drew 6.4 pt. Measured at the ACS 1996 preset (10 pt labels,
// 14.4 pt bonds, 0.6 pt lines, a 1.6 pt margin), on the planned bond strokes and each glyph's own ink. Since r17 the
// least is every label bond's floor (`atomLabelBondMinimumDrawnLength`: 3 pt or 30% of the bond), and short of it
// the sign moves off the bond.

import { Acs1996StylePreset, stylePresetToObjectStyle, type MoleculeObject } from "@chemdraft/chem-core";
import { describe, expect, it } from "vitest";
import {
  atomLabelBondGapPx,
  atomLabelBondMinimumDrawnLength,
  atomLabelBondMinimumGapPx,
  planMoleculeAtomLabels,
  type AtomLabelPlan
} from "./index";
import { chargeSignShapesOnPage, labelInkShapesOnPage, strokeShapesGap, type DrawnBondStroke } from "./chargeSignBondInk.fixture";
import { plannedBondStrokes } from "./testing";

const acs = Acs1996StylePreset.drawing;
const pt = 4 / 3;
/** The least a bond kept under a raised sign stays drawn: 1 pt, or two line widths where that is more. */
const visible = Math.max(2 * acs.bondStrokeWidthPx, 1 * pt);
/** Since #655 b r17 every bond at a label keeps 3 pt or 30% of itself (`atomLabelBondMinimumDrawnLength`): 4.32 pt here. */
const bondFloor = atomLabelBondMinimumDrawnLength(acs.bondLengthPx);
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
    expect(bondFloor).toBeCloseTo(0.3 * 14.4 * pt, 9);
  });

  describe.each(ions)("%s%s+ (%s) to a carbon", (element, charge, label) => {
    it.each(angles)("at %d degrees: drawn at least its 4.32 pt floor (r17), and its margin from every glyph", (degrees) => {
      const { plan, sign, length, signGap, letterGap } = measured(ionToCarbon(element, charge, degrees));
      expect(plan.label).toBe(label);
      // Still after the symbol and above its middle line.
      expect(sign.textAnchor, `${label} at ${degrees}`).toBe("start");
      expect(length, `${label} at ${degrees}: drawn length`).toBeGreaterThanOrEqual(bondFloor - 1e-9);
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
      expect(length).toBeGreaterThanOrEqual(bondFloor);
      expect(Math.min(signGap, letterGap)).toBeGreaterThanOrEqual(margin - 0.05 * pt);
    }
  });
});

// #655 b r16: the sweep the r15 angles sample, at every degree from level to straight up.
describe("a charged label's single bond to a carbon, at every degree from 0 to 90 (ACS 1996)", () => {
  const swept: [string, number, string][] = [["Ca", 2, "Ca2+"], ["Na", 1, "Na+"], ["Fe", 3, "Fe3+"], ["O", -1, "O-"]];
  const degrees = Array.from({ length: 91 }, (_, degree) => degree);
  it.each(swept)("%s%s (%s): drawn at least its 4.32 pt floor (r17) and its margin from every glyph at each degree", (element, charge, label) => {
    for (const degree of degrees) {
      const { plan, length, signGap, letterGap } = measured(ionToCarbon(element, charge, degree));
      expect(plan.label).toBe(label);
      expect(length, `${label} at ${degree}: drawn length`).toBeGreaterThanOrEqual(bondFloor - 1e-9);
      expect(signGap, `${label} at ${degree}: gap to the sign`).toBeGreaterThanOrEqual(margin - 0.05 * pt);
      expect(letterGap, `${label} at ${degree}: gap to the letters`).toBeGreaterThanOrEqual(margin - 0.05 * pt);
    }
  });
});

// #655 b r16: whether a sign stays raised over its own bond leaving up and to the right reads how far short of its
// other atom the bond stops. Where that atom is a charged label too, its own sign counts: crowded by its bonds, it may
// find no place clear of them and fall back beside this bond, which it then shortens. Read without it (r15), a Ca2+'s
// sign stayed over this bond while the far Na+'s sign cut it to the 0.15 pt hair; here the estimate includes it.
describe("a sign kept over a bond to another charged label reads that label's sign too (ACS 1996)", () => {
  /** Ca2+ bonded `degrees` above the right, two bond lengths off, to an Na+ carrying nine carbons every 30 degrees
   * (but the three toward the Ca2+): the Na+'s sign has no place clear of its bonds and falls back. */
  function ionPair(degrees: number): MoleculeObject {
    const radians = (degrees * Math.PI) / 180;
    const far = { x: 200 + 2 * acs.bondLengthPx * Math.cos(radians), y: 200 - 2 * acs.bondLengthPx * Math.sin(radians) };
    const arms = [0, 30, 60, 90, 120, 150, 270, 300, 330].map((arm) => ((arm + degrees) * Math.PI) / 180);
    return {
      id: "m", type: "molecule", x: 0, y: 0, width: 400, height: 400, rotation: 0,
      structureFormat: "smiles", structure: "", superatoms: [], rGroups: [], style: stylePresetToObjectStyle(Acs1996StylePreset),
      atoms: [
        { id: "a", element: "Ca", x: 200, y: 200, formalCharge: 2, hydrogenCount: 0 },
        { id: "f", element: "Na", ...far, formalCharge: 1, hydrogenCount: 0 },
        ...arms.map((arm, index) => ({
          id: `c${index}`, element: "C", x: far.x + acs.bondLengthPx * Math.cos(arm), y: far.y - acs.bondLengthPx * Math.sin(arm), formalCharge: 0
        }))
      ],
      bonds: [
        { id: "b", fromAtomId: "a", toAtomId: "f", order: "single" },
        ...arms.map((_, index) => ({ id: `d${index}`, fromAtomId: "f", toAtomId: `c${index}`, order: "single" as const }))
      ]
    };
  }
  function pair(degrees: number) {
    const object = ionPair(degrees);
    const plans = planMoleculeAtomLabels(object);
    const near = plans.find((plan) => plan.atom.id === "a")!;
    const far = plans.find((plan) => plan.atom.id === "f")!;
    const strokes = plannedBondStrokes(object).filter((stroke) => stroke.bondId === "b");
    expect(strokes).toHaveLength(1);
    const stroke = strokes[0]!;
    // The bond's whole path, atom to atom, as wide as its line: what a sign beside it is measured against.
    const path: DrawnBondStroke = { ...stroke, x1: 200, y1: 200, x2: object.atoms[1]!.x, y2: object.atoms[1]!.y };
    const sign = near.layout.runs.at(-1)!;
    return {
      near, far, length: Math.hypot(stroke.x2 - stroke.x1, stroke.y2 - stroke.y1),
      /** Whether the Ca2+'s sign is still raised after its symbol, over the bond. */
      kept: sign.textAnchor === "start" && sign.y < 0 && strokeShapesGap(path, chargeSignShapesOnPage(near)) < margin,
      farSignToPath: strokeShapesGap(path, chargeSignShapesOnPage(far)),
      gaps: [near, far].map((plan) => strokeShapesGap(stroke, labelInkShapesOnPage(plan)))
    };
  }
  const angles = Array.from({ length: 21 }, (_, step) => 10 + step * 0.5);

  it("the far Na+'s sign falls back within the margin of the bond's path", () => {
    for (const degrees of [12.5, 13, 15, 17]) {
      const { far, farSignToPath } = pair(degrees);
      expect(far.label).toBe("Na+");
      expect(farSignToPath, `at ${degrees}`).toBeLessThan(margin);
    }
  });

  // Since #655 b r17 the bond keeps its floor (`atomLabelBondMinimumDrawnLength`: 30% of its 25.6 pt, 7.68 pt): the
  // Ca2+'s sign moves off it wherever staying would leave less, and where the far Na+'s sign, with no place clear of
  // its own bonds, still crowds it, the margins give way just enough to keep the floor, never past half a line width.
  const floor = atomLabelBondMinimumDrawnLength(2 * acs.bondLengthPx);
  const leastGap = atomLabelBondMinimumGapPx(acs);

  it.each(angles)("at %d degrees the bond keeps its floor, and its margin from both labels unless the floor takes it", (degrees) => {
    const { near, length, gaps } = pair(degrees);
    expect(near.label).toBe("Ca2+");
    expect(length, `at ${degrees}: drawn length`).toBeGreaterThanOrEqual(floor - 1e-3);
    for (const gap of gaps) {
      expect(gap, `at ${degrees}`).toBeGreaterThanOrEqual(leastGap - 0.05 * pt);
      if (gap < margin - 0.05 * pt) expect(length, `at ${degrees}: a margin given way`).toBeLessThanOrEqual(floor + 1e-3);
    }
  });

  it("moves the sign off the bond where staying would leave less than the floor", () => {
    // In r16 the sign stayed raised over the bond at 12 degrees, the bond then drawn at least 1.2 pt; that is under
    // the floor now, so it moves, and the bond is drawn its whole way between the two labels' margins (18.33 units).
    const room = pair(12);
    expect(room.kept).toBe(false);
    expect(room.length).toBeGreaterThan(1.5 * floor);
    for (const gap of room.gaps) expect(gap).toBeCloseTo(margin, 2);
    for (const degrees of [10, 12.5, 13, 15, 20]) {
      const crowded = pair(degrees);
      expect(crowded.kept, `at ${degrees}`).toBe(false);
      expect(crowded.length, `at ${degrees}`).toBeGreaterThanOrEqual(floor - 1e-3);
    }
  });
});
