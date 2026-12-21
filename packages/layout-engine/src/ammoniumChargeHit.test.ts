// The "+" of an ammonium label is part of its atom: a click on the drawn sign must pick that atom wherever the
// label puts the sign. #544 did this only for a typed left-end "H3N+" (the sign moved clear of its bond, the one
// layout that set `AtomLabelLayout.chargeBounds`). A typed right-end or upper-right "NH3+", and an ammonium
// that is not typed text at all (a CDXML import or a pasted SMILES: element N with formal charge +1, whose
// "NH3+" or "H3N+" the planner derives), drew the same sign with no hit box. The boxes now come from the
// charge run of whichever layout drew it (`chargeHitBounds`); drawing and bond clipping do not read them.

import { describe, expect, it } from "vitest";
import {
  ChemDraftSyntheticStylePreset,
  createEmptyDocument,
  nativeDrawingStyleFromObjectStyle,
  stylePresetToObjectStyle,
  type MoleculeAtom,
  type MoleculeObject
} from "@chemdraft/chem-core";

import {
  atomLabelGlyphBounds,
  atomLabelLayout,
  nativeAtomHitRadiusPx,
  nativeAtomLabelChargeHitBoxes,
  planMoleculeAtomLabels,
  planPageSvgRender,
  type AtomLabelPlan
} from "./index";
import { elementFragments } from "./testing";

const style = { ...stylePresetToObjectStyle(ChemDraftSyntheticStylePreset), source: "chemdraft-native-drawing" as const };
const drawingStyle = nativeDrawingStyleFromObjectStyle(style);
const bondLength = 22;

/** The label atom "N" at (300, 300) bonded to one carbon `bondLength` away at `degrees` (0 = right, 90 = up). */
function ammonium(atom: Partial<MoleculeAtom>, degrees: number, bondDisplay?: { depthWeight: number }): MoleculeObject {
  const radians = (degrees * Math.PI) / 180;
  return {
    id: "mol", type: "molecule", x: 250, y: 250, width: 100, height: 100, rotation: 0, style,
    structureFormat: "smiles", structure: "", superatoms: [], rGroups: [],
    atoms: [
      { id: "N", element: "N", x: 300, y: 300, formalCharge: 1, ...atom },
      { id: "c1", element: "C", x: 300 + bondLength * Math.cos(radians), y: 300 - bondLength * Math.sin(radians), formalCharge: 0 }
    ],
    bonds: [{ id: "b1", fromAtomId: "N", toAtomId: "c1", order: "single", ...(bondDisplay ? { display: bondDisplay } : {}) }]
  };
}

const plan = (molecule: MoleculeObject): AtomLabelPlan =>
  planMoleculeAtomLabels(molecule).find((candidate) => candidate.atom.id === "N")!;

/** The centre of the charge run's ink, on the page, from the layout the canvas draws (before any depth cue). */
function drawnSignCentre(planned: AtomLabelPlan): { x: number; y: number } {
  const run = planned.layout.runs[planned.layout.runs.length - 1]!;
  expect(run.script).toBe("superscript");
  const box = atomLabelGlyphBounds({ ...planned, layout: { ...planned.layout, runs: [run] } });
  return { x: planned.anchor.x + box.x + box.width / 2, y: planned.anchor.y + box.y + box.height / 2 };
}

const contains = (box: { x: number; y: number; width: number; height: number }, point: { x: number; y: number }) =>
  point.x >= box.x && point.x <= box.x + box.width && point.y >= box.y && point.y <= box.y + box.height;

describe("the + of an ammonium label is a hit box of its atom, wherever the label draws it", () => {
  // [name, atom, bond direction, drawn label]
  const cases = [
    ["a typed left-end H3N+ (the #544 case)", { element: "NH3+", formalCharge: 0, labelLiteral: true }, 0, "H3N+"],
    ["a typed right-end NH3+", { element: "NH3+", formalCharge: 0, labelLiteral: true }, 180, "NH3+"],
    ["a typed right-end NH3 with formal charge +1", { element: "NH3", formalCharge: 1, labelLiteral: true }, 150, "NH3+"],
    ["a typed upper-right NH3+ (the label above and right of its bond)", { element: "NH3+", formalCharge: 0, labelLiteral: true }, 210, "NH3+"],
    ["an imported or pasted ammonium on a left end (element N, +1)", {}, 0, "H3N+"],
    ["an imported or pasted ammonium on a right end (element N, +1)", {}, 180, "NH3+"],
    ["an imported or pasted ammonium, label above and right of its bond", {}, 240, "NH3+"],
    ["an imported or pasted ammonium bonded straight up", {}, 90, "NH3+"]
  ] as const;

  it.each(cases)("%s: the box holds the centre of the drawn +", (_name, atom, degrees, label) => {
    const molecule = ammonium(atom, degrees);
    const planned = plan(molecule);
    expect(planned.label).toBe(label);
    const sign = drawnSignCentre(planned);
    // The sign is out of the atom's own hit circle, so only a box of its own can pick the atom there.
    expect(Math.hypot(sign.x - 300, sign.y - 300)).toBeGreaterThan(nativeAtomHitRadiusPx);
    const boxes = nativeAtomLabelChargeHitBoxes(molecule);
    expect(boxes.map((box) => box.atomId)).toEqual(["N"]);
    expect(contains(boxes[0]!, sign)).toBe(true);
    // It is the sign's box, not the whole label's: the label's far end is not a target.
    const run = planned.layout.runs[planned.layout.runs.length - 1]!;
    expect(boxes[0]!.width).toBeLessThan(drawingStyle.atomLabelFontSizePx);
    expect(boxes[0]!.x + boxes[0]!.width).toBeLessThanOrEqual(planned.anchor.x + run.x + drawingStyle.atomLabelFontSizePx);
  });

  it.each(cases)("%s: the box follows the depth cue the fill is drawn with", (_name, atom, degrees) => {
    const molecule = ammonium(atom, degrees, { depthWeight: 1 });
    const planned = plan(molecule);
    const sign = drawnSignCentre(planned);
    const scale = 1.08;
    // The label group is scaled about its anchor by the depth cue, so the drawn sign moves with it.
    const cued = {
      x: planned.anchor.x + (sign.x - planned.anchor.x) * scale,
      y: planned.anchor.y + (sign.y - planned.anchor.y) * scale
    };
    const [box] = nativeAtomLabelChargeHitBoxes(molecule);
    expect(box).toBeDefined();
    expect(contains(box!, cued)).toBe(true);
  });

  it.each(cases)("%s: the canvas draws the same box as the atom's hit target", (_name, atom, degrees) => {
    const molecule = ammonium(atom, degrees);
    const targets = planPageSvgRender({ ...createEmptyDocument({ now: "2026-12-18T00:00:00.000Z" }).pages[0]!, objects: [molecule] })
      .fragments.flatMap(elementFragments)
      .filter((fragment) => fragment.tag === "rect" && fragment.attrs.class === "native-atom-hit-target");
    const [box] = nativeAtomLabelChargeHitBoxes(molecule);
    expect(targets).toHaveLength(1);
    expect(targets[0]!.attrs["data-atom-id"]).toBe("N");
    expect(Number(targets[0]!.attrs.x)).toBeCloseTo(box!.x, 9);
    expect(Number(targets[0]!.attrs.y)).toBeCloseTo(box!.y, 9);
    expect(Number(targets[0]!.attrs.width)).toBeCloseTo(box!.width, 9);
    expect(Number(targets[0]!.attrs.height)).toBeCloseTo(box!.height, 9);
  });

  it("returns no boxes, and caches that, for a molecule with no charged label", () => {
    const neutral = ammonium({ element: "N", formalCharge: 0 }, 0);
    expect(nativeAtomLabelChargeHitBoxes(neutral)).toEqual([]);
    expect(nativeAtomLabelChargeHitBoxes(neutral)).toBe(nativeAtomLabelChargeHitBoxes(neutral));
    const plain = ammonium({ element: "O", formalCharge: 0 }, 180);
    expect(nativeAtomLabelChargeHitBoxes(plain)).toEqual([]);
  });

  it("gives no box to a sign wholly inside its atom's hit circle", () => {
    const tiny = { ...drawingStyle, atomLabelFontSizePx: 4 };
    const layout = atomLabelLayout("N+", tiny);
    const box = layout.chargeHitBounds!;
    expect(box).toBeDefined();
    expect(Math.max(Math.abs(box.x), Math.abs(box.x + box.width), Math.abs(box.y), Math.abs(box.y + box.height))).toBeLessThan(nativeAtomHitRadiusPx / 2);
    const molecule: MoleculeObject = { ...ammonium({ element: "N", formalCharge: 1 }, 180), style: { ...style, atomLabelFontSizePx: 4 } };
    expect(nativeAtomLabelChargeHitBoxes(molecule)).toEqual([]);
  });

  it("does not change a layout's runs, bounds or body bounds: only the hit box is new", () => {
    const run = (text: string, script: string, x: number, y: number, textAnchor: string) => ({ text, script, x, y, textAnchor });
    // #655 b drew every charge sign at 0.75 of the label (it was 0.88), its baseline 0.36 em above the label's (its
    // run at -0.2725 em, it was -0.48 em). Since r13 each sign is placed by its own ink: a "+" 0.3456 em above
    // (its run at -0.2581 em), a "-" 0.3230 em (at -0.2355 em); the bounds follow the signs. Since r14 a sign after a
    // label of one upright run ("OH-", "Cl-", "Fe2+") starts its ink its own gap past the last letter's ink (0.069 em
    // for a "-", 0.124 em for a "+"), not 0.08 em past a flat 0.62 em a letter, which put "Cl-"'s sign 3.9 px out.
    const plusY = -3.871875;
    const minusY = -3.5319374999999997;
    // The layouts as drawn before `chargeHitBounds` existed (fixed values, so a layout change fails here).
    const expected: Record<string, unknown> = {
      "NH3+": { bounds: { x: -11.3, y: -11.721875, width: 34.675, height: 24.437875000000002 },
        runs: [run("NH", "normal", 0, 0, "middle"), run("3", "subscript", 9.9, 5.1000000000000005, "start"), run("+", "superscript", 15.75, plusY, "start")] },
      "H3N+": { bounds: { x: -24.2498, y: -11.721875, width: 38.4898, height: 24.437875000000002 },
        runs: [run("H", "normal", -11.4198, 0, "end"), run("3", "subscript", -5.415, 5.1000000000000005, "end"),
          run("N", "normal", 0, 0, "middle"), run("+", "superscript", 6.615, plusY, "start")] },
      "OH-": { bounds: { x: -11.3, y: -11.3819375, width: 29.489500000000003, height: 21.4819375 },
        runs: [run("OH", "normal", 0, 0, "middle"), run("-", "superscript", 10.5645, minusY, "start")] },
      "Cl-": { bounds: { x: -11.3, y: -11.3819375, width: 25.54, height: 21.4819375 },
        runs: [run("Cl", "normal", 0, 0, "middle"), run("-", "superscript", 6.614999999999999, minusY, "start")] },
      "Fe2+": { bounds: { x: -11.3, y: -11.721875, width: 33.932125, height: 21.821875000000002 },
        runs: [run("Fe", "normal", 0, 0, "middle"), run("2+", "superscript", 9.382125, plusY, "start")] }
    };
    for (const label of Object.keys(expected)) {
      const { chargeHitBounds, ...rest } = atomLabelLayout(label, drawingStyle);
      expect(chargeHitBounds).toBeDefined();
      expect(JSON.parse(JSON.stringify(rest))).toEqual(expected[label]);
    }
    const { chargeHitBounds, ...neutral } = atomLabelLayout("NH3", drawingStyle);
    expect(chargeHitBounds).toBeUndefined();
    expect(neutral.runs.map((run) => run.text)).toEqual(["NH", "3"]);
  });
});
