// A charge sign keeps the label's bond gap from every bond's drawn ink (#655 b). The reporter's nitrobenzenes,
// opened from CDXML, draw each label off its atom (the label's `labelOffset`, read from the file's text
// position): the sign used to be placed as if the bonds left the label's own origin, so a rotated nitro group
// kept its N+ sign on the N-O(-) bond, and a flat one moved it left of N onto the C-N bond's end. The
// molecules here are built from those files' atom and label coordinates (points, at the import's 4/3 scale),
// not read from them; the measurements are plain geometry (`chargeSignBondInk.fixture`).

import {
  Acs1996StylePreset,
  DefaultNativeDrawingStyle,
  nativeDrawingStyleFromObjectStyle,
  stylePresetToObjectStyle,
  type MoleculeAtom,
  type MoleculeBond,
  type MoleculeObject
} from "@chemdraft/chem-core";
import { describe, expect, it } from "vitest";
import {
  atomLabelBondGapPx,
  atomLabelBondMinimumDrawnLength,
  atomLabelBondMinimumGapPx,
  atomLabelBondMinimumVisibleLength,
  atomLabelLayout,
  planMoleculeAtomLabels,
  type AtomLabelBondDirection
} from "./index";
import {
  bondEndLabelInkGaps,
  bondLineRoomBetweenLabels,
  chargeSignBondReports,
  chargeSignInkOnPage,
  plannedBondStrokes
} from "./testing";

const pt = 4 / 3;

interface FileAtom {
  id: string;
  element?: string;
  charge?: number;
  /** The atom's position in the file, in points. */
  p: [number, number];
  /** Its label's text position in the file, in points (the import draws the label there). */
  t?: [number, number];
}

function molecule(id: string, atoms: readonly FileAtom[], bonds: readonly [string, string, MoleculeBond["order"]][]): MoleculeObject {
  const built: MoleculeAtom[] = atoms.map((atom) => ({
    id: atom.id,
    element: atom.element ?? "C",
    x: atom.p[0] * pt,
    y: atom.p[1] * pt,
    formalCharge: atom.charge ?? 0,
    ...(atom.t ? { labelOffset: { x: (atom.t[0] - atom.p[0]) * pt, y: (atom.t[1] - atom.p[1]) * pt } } : {})
  }));
  const xs = built.map((atom) => atom.x);
  const ys = built.map((atom) => atom.y);
  return {
    id, type: "molecule", rotation: 0, style: {},
    x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys),
    structureFormat: "smiles", structure: "", superatoms: [], rGroups: [],
    atoms: built,
    bonds: bonds.map(([from, to, order], index) => ({ id: `bond_${index + 1}`, fromAtomId: from, toAtomId: to, order }))
  };
}

const nitroBonds: [string, string, MoleculeBond["order"]][] = [
  ["c1", "c2", "single"], ["c1", "c6", "double"], ["c2", "c3", "double"], ["c3", "c4", "single"],
  ["c4", "c5", "double"], ["c5", "c6", "single"], ["c6", "n", "single"], ["n", "o", "double"], ["n", "ox", "single"]
];

/** a-export: the rotated nitrobenzene (a 3D model's 2D projection), its labels at the file's text positions. */
function rotatedNitrobenzene(): MoleculeObject {
  return molecule("mol_rotated", [
    { id: "c1", p: [40.9691, 19.7124] }, { id: "c2", p: [26.6534, 18] }, { id: "c3", p: [18, 29.4638] },
    { id: "c4", p: [23.5766, 42.66] }, { id: "c5", p: [37.8405, 44.4909] }, { id: "c6", p: [46.5067, 32.9984] },
    { id: "n", element: "N", charge: 1, p: [61.5215, 34.8601], t: [57.9115, 38.4401] },
    { id: "o", element: "O", p: [65.9852, 46.7311], t: [62.0952, 50.3111] },
    { id: "ox", element: "O", charge: -1, p: [68.8673, 24.4273], t: [64.9773, 28.0073] }
  ], nitroBonds);
}

/** c-ideal-flat: the same nitrobenzene laid flat at ideal angles, labels again at the file's text positions. */
function flatNitrobenzene(): MoleculeObject {
  return molecule("mol_flat", [
    { id: "c1", p: [47.2, 27.529] }, { id: "c2", p: [32.8, 27.529] }, { id: "c3", p: [25.6, 40] },
    { id: "c4", p: [32.8, 52.471] }, { id: "c5", p: [47.2, 52.471] }, { id: "c6", p: [54.4, 40] },
    { id: "n", element: "N", charge: 1, p: [68.8, 40], t: [65.2, 43.6] },
    { id: "o", element: "O", p: [76, 52.47], t: [72.4, 56.07] },
    { id: "ox", element: "O", charge: -1, p: [76, 27.53], t: [72.4, 31.13] }
  ], nitroBonds);
}

/** d-sulfonate: a silver methanesulfonate, Ag+ dative to the O-, labels at the file's text positions. */
function silverSulfonate(): MoleculeObject {
  const object = molecule("mol_sulfonate", [
    { id: "me", p: [46.5085, 26.5747] },
    { id: "s", element: "S", p: [35.0694, 29.0993], t: [31.7344, 32.6793] },
    { id: "o1", element: "O", p: [37.8906, 39.5374], t: [34.0006, 43.1174] },
    { id: "o2", element: "O", p: [31.7497, 18], t: [27.8597, 21.58] },
    { id: "ox", element: "O", charge: -1, p: [24.4775, 33.0627], t: [20.5875, 36.6427] },
    { id: "ag", element: "Ag", charge: 1, p: [18, 49.6768], t: [11.885, 53.2568] }
  ], [["me", "s", "single"], ["s", "o1", "double"], ["s", "o2", "double"], ["s", "ox", "single"], ["ox", "ag", "single"]]);
  return { ...object, bonds: object.bonds.map((bond) => bond.id === "bond_5" ? { ...bond, display: { bondStyle: "dashed" } } : bond) };
}

/** Nitrobenzene at ideal angles with every label on its atom, in the default style. */
function defaultNitrobenzene(): MoleculeObject {
  const length = DefaultNativeDrawingStyle.bondLengthPx;
  const ring = Array.from({ length: 6 }, (_, index) => {
    const angle = Math.PI + (Math.PI / 3) * index;
    return { id: `c${index + 1}`, element: "C", x: 200 + length * Math.cos(angle), y: 200 + length * Math.sin(angle), formalCharge: 0 };
  });
  return {
    id: "mol_default", type: "molecule", x: 160, y: 160, width: 120, height: 80, rotation: 0, style: {},
    structureFormat: "smiles", structure: "", superatoms: [], rGroups: [],
    atoms: [
      ...ring,
      { id: "n", element: "N", x: 200 + 2 * length, y: 200, formalCharge: 1 },
      { id: "ox", element: "O", x: 200 + 2.5 * length, y: 200 - length * Math.sqrt(3) / 2, formalCharge: -1 },
      { id: "o", element: "O", x: 200 + 2.5 * length, y: 200 + length * Math.sqrt(3) / 2, formalCharge: 0 }
    ],
    bonds: [
      ...ring.map((atom, index) => ({
        id: `r${index}`, fromAtomId: atom.id, toAtomId: `c${(index + 1) % 6 + 1}`, order: index % 2 ? "double" as const : "single" as const
      })),
      { id: "cn", fromAtomId: "c4", toAtomId: "n", order: "single" },
      { id: "no1", fromAtomId: "n", toAtomId: "ox", order: "single" },
      { id: "no2", fromAtomId: "n", toAtomId: "o", order: "double" }
    ]
  };
}

/** The label's bond gap at this molecule's style: what a bond end keeps from the label's letters. */
function labelBondGap(object: MoleculeObject, atomId: string): number {
  const plan = planMoleculeAtomLabels(object).find((candidate) => candidate.atom.id === atomId)!;
  return atomLabelBondGapPx(plan.drawingStyle, plan.drawingStyle, object.style.atomLabelBondClearancePx as number | undefined);
}

describe("a charge sign keeps the label's bond gap from every bond's drawn ink", () => {
  it.each([
    ["the rotated nitrobenzene (a-export)", rotatedNitrobenzene],
    ["the flat nitrobenzene (c-ideal-flat)", flatNitrobenzene],
    ["the silver sulfonate (d-sulfonate)", silverSulfonate],
    ["default-style nitrobenzene", defaultNitrobenzene]
  ])("in %s", (_name, build) => {
    const object = build();
    const reports = chargeSignBondReports(object);
    expect(reports.length).toBeGreaterThan(0);
    for (const report of reports) {
      const gap = labelBondGap(object, report.atomId);
      // Off every bond's path from its atom, but for its own bond leaving up and to the right, over which a sign
      // raised after its symbol stays (#655 b r14); and at least the label's bond gap from every bond line's ink.
      for (const bondId of report.onOwnBondPathIds) {
        expect(report.risingBondIds, `${report.label} on its own bond ${bondId}'s path`).toContain(bondId);
        expect(report.raisedAfter, `${report.label} on its own bond ${bondId}'s path`).toBe(true);
      }
      // A bond between two labels whose letters and sign leave it no room for both gaps shrinks to the hair it
      // keeps (`atomLabelBondMinimumVisibleLength`), and its gaps give way equally: it still meets no ink.
      const lines = plannedBondStrokes(object).filter((stroke) => stroke.bondId === report.nearestBondId);
      const shortest = Math.min(...lines.map((line) => Math.hypot(line.x2 - line.x1, line.y2 - line.y1)));
      if (shortest <= atomLabelBondMinimumVisibleLength(Number.POSITIVE_INFINITY) + 1e-6) {
        expect(report.leastGap, `${report.label} sign to ${report.nearestBondId}, a hair`).toBeGreaterThan(0);
      } else {
        expect(report.leastGap, `${report.label} sign to ${report.nearestBondId}`).toBeGreaterThanOrEqual(gap - 1e-6);
      }
    }
  });

  it("moves the rotated nitro group's N+ sign off its N-O(-) bond, which used to run through it", () => {
    const object = rotatedNitrobenzene();
    const [nitrogen] = chargeSignBondReports(object).filter((report) => report.atomId === "n");
    expect(nitrogen).toBeDefined();
    // Before: the sign stayed raised after the N, on the N-O(-) bond (`bond_9`), whose line ran through it.
    expect(nitrogen!.leastGap).toBeGreaterThan(0);
    expect(nitrogen!.nearestBondId === "bond_9" && nitrogen!.leastGap <= 0).toBe(false);
  });

  it("moves the flat nitro group's N+ sign off the C-N bond's end, which used to touch it", () => {
    const object = flatNitrobenzene();
    const plan = planMoleculeAtomLabels(object).find((candidate) => candidate.atom.id === "n")!;
    const sign = chargeSignInkOnPage(plan);
    const [nitrogen] = chargeSignBondReports(object).filter((report) => report.atomId === "n");
    // Before: the sign sat left of N, its ink meeting the C-N bond's drawn end (`bond_7`).
    expect(nitrogen!.leastGap).toBeGreaterThanOrEqual(labelBondGap(object, "n") - 1e-6);
    // The C-N bond runs along the atom's own line (y of N), from the ring; the sign is now nowhere on it.
    const atom = object.atoms.find((candidate) => candidate.id === "n")!;
    expect(sign.y > atom.y + 1 + labelBondGap(object, "n") - 1e-6 || sign.y + sign.height < atom.y - 1 - labelBondGap(object, "n") + 1e-6).toBe(true);
  });

  it.each([
    ["the rotated nitrobenzene (a-export)", rotatedNitrobenzene],
    ["the flat nitrobenzene (c-ideal-flat)", flatNitrobenzene],
    ["the silver sulfonate (d-sulfonate)", silverSulfonate],
    ["default-style nitrobenzene", defaultNitrobenzene]
  ])("ends no bond inside a label's ink in %s, its margins giving way only to keep the bond's floor", (_name, build) => {
    const object = build();
    const strokes = plannedBondStrokes(object);
    const atomById = new Map(object.atoms.map((atom) => [atom.id, atom]));
    for (const { bondId, atomId, gap } of bondEndLabelInkGaps(object)) {
      const bond = object.bonds.find((candidate) => candidate.id === bondId)!;
      const from = atomById.get(bond.fromAtomId)!;
      const to = atomById.get(bond.toAtomId)!;
      const floor = atomLabelBondMinimumDrawnLength(Math.hypot(to.x - from.x, to.y - from.y));
      const leastGap = atomLabelBondMinimumGapPx(nativeDrawingStyleFromObjectStyle(object.style));
      const lines = strokes.filter((stroke) => stroke.bondId === bondId);
      const shortest = Math.min(...lines.map((line) => Math.hypot(line.x2 - line.x1, line.y2 - line.y1)));
      if (gap >= labelBondGap(object, atomId) - 0.01) {
        // Room to spare: the end keeps the label's bond gap from its ink, sign included (a hair under it where the
        // ink is an oval, sampled at 1440 points).
        continue;
      }
      // Since #655 b r17 a margin gives way only to keep the bond's floor (`atomLabelBondMinimumDrawnLength`), and
      // never past half a line width (`atomLabelBondMinimumGapPx`) from the ink: the line is then no longer than
      // its floor.
      expect(shortest, `${bondId} at ${atomId}: a margin given way`).toBeLessThanOrEqual(floor + 1e-3);
      if (gap < leastGap - 0.01) {
        // Nearer than that only where the two labels' ink leaves the line less room than its floor and both least
        // gaps; never inside the ink.
        expect(gap, `${bondId} end at ${atomId}`).toBeGreaterThan(0);
        for (const line of lines) {
          expect(bondLineRoomBetweenLabels(object, line), `${bondId} end at ${atomId}`).toBeLessThan(floor + 2 * leastGap);
        }
      }
    }
  });

  it("no longer drives the rotated nitro group's N-O(-) bond into its O: the line keeps the least gap at both ends", () => {
    const object = rotatedNitrobenzene();
    const ends = bondEndLabelInkGaps(object).filter((end) => end.bondId === "bond_9");
    // Before, the N+ sign on the bond clipped its N end back past the sign (11.8 px from N), and the least
    // visible length then pushed its O end 4.5 px inside the O's outline, 1.8 px from the letter's centre.
    const oxygenEnd = ends.find((end) => end.atomId === "ox")!;
    const nitrogenEnd = ends.find((end) => end.atomId === "n")!;
    // The file's geometry (each label drawn at its text position) leaves the line 4.28 px between the N's and the
    // O's ink, less than the two 3 px gaps. Through #655 b r16 the gaps gave way just enough for a 0.2 px hair. Since
    // r17 the bond keeps its floor (`atomLabelBondMinimumDrawnLength`: since r18 40% of its 17 px, 6.8 px) where it can; here
    // the ink alone leaves less than that, so both ends keep only the least gap, half a line width
    // (`atomLabelBondMinimumGapPx`), and the line draws what is left. Neither end reaches a letter. (At r27's floor, 3 pt
    // or 20%: 4 px here, the ink still leaves less.)
    const [line] = plannedBondStrokes(object).filter((stroke) => stroke.bondId === "bond_9");
    const room = bondLineRoomBetweenLabels(object, line!);
    const floor = atomLabelBondMinimumDrawnLength(17);
    const leastGap = atomLabelBondMinimumGapPx(nativeDrawingStyleFromObjectStyle(object.style));
    expect(floor).toBeCloseTo(4, 9);
    expect(room).toBeLessThan(floor + 2 * leastGap);
    expect(room).toBeLessThan(labelBondGap(object, "n") + labelBondGap(object, "ox") + floor);
    expect(Math.hypot(line!.x2 - line!.x1, line!.y2 - line!.y1)).toBeCloseTo(room - 2 * leastGap, 1);
    expect(Math.hypot(line!.x2 - line!.x1, line!.y2 - line!.y1)).toBeGreaterThan(10 * atomLabelBondMinimumVisibleLength(17));
    for (const end of [oxygenEnd, nitrogenEnd]) {
      expect(end.gap).toBeGreaterThan(0);
      expect(end.gap).toBeGreaterThanOrEqual(leastGap - 0.05);
    }
  });
});

describe("where a sign goes when a bond blocks its places", () => {
  const style = DefaultNativeDrawingStyle;
  const signOf = (bonds: readonly AtomLabelBondDirection[]) => atomLabelLayout("N+", style, undefined, bonds).runs.at(-1)!;
  const ordinary = atomLabelLayout("N+", style).runs.at(-1)!;

  it("keeps its ordinary place, raised after the symbol, where no bond comes near", () => {
    expect(signOf([{ x: -1, y: 0, halfWidth: 1 }])).toEqual(ordinary);
  });

  it("lifts the upper-left place just clear of a bond running left under it, rather than drop it below", () => {
    // Nitrobenzene's N: the ring bond leaves left, the N-O bonds upper and lower right.
    const bonds = [
      { x: -1, y: 0, halfWidth: 1 },
      { x: 0.5, y: -Math.sqrt(3) / 2, halfWidth: 1 },
      { x: 0.5, y: Math.sqrt(3) / 2, halfWidth: 1 + 4.8 }
    ];
    const sign = signOf(bonds);
    // Before N. Since #655 b r13 a sign blocked raised after its symbol tries the lowered place after it before
    // either place before it; here that is blocked too (the wide lower-right band runs through it), so the sign
    // still crosses to the raised place before N, as it did.
    expect(sign.textAnchor).toBe("end");
    expect(sign.x).toBeCloseTo(-ordinary.x, 6);
    // Raised further than the ordinary sign. Since #655 b round 12 the sign sits lower (its baseline 0.36 em above
    // the label's), so the lift is 0.3 em, within the 0.4 em a sign may rise; it was at most 0.2 em before.
    expect(sign.y).toBeLessThan(ordinary.y);
    expect(ordinary.y - sign.y).toBeGreaterThan(0.2 * style.atomLabelFontSizePx);
    expect(ordinary.y - sign.y).toBeLessThanOrEqual(0.4 * style.atomLabelFontSizePx + 1e-9);
  });

  it("raises an O-'s sign clear of its own bond leaving up-right where a rise alone does, and never leaves it over that bond", () => {
    // #655 b r13 moved the "-" under a bond leaving up and to the right at 25 to 50 degrees (the lowered place
    // after the O); before that it crossed to the left of the O. From r14 to r17 the sign stayed raised after the O over
    // such a bond while the bond, clipped past it, stayed clearly drawn. Since r18 it is never left over its own bond:
    // it rises clear of the bond where a rise alone does (at 20 degrees, as over a level bond), and otherwise takes
    // the first of its other places clear of every bond, as for a bond to a label. Since r27 it stays where it is,
    // beside the O, where its ink keeps half a line width from the bond (at 40 and 50 degrees, the bond passing above
    // it), as the owner's ACS 1996 drawing sets a sign; the bond is then clipped past it (its gap from the sign kept).
    const acs = Acs1996StylePreset.drawing;
    const places = [20, 30, 40, 50].map((degrees) => {
      const radians = (degrees * Math.PI) / 180;
      const object: MoleculeObject = {
        id: "m", type: "molecule", x: 0, y: 0, width: 400, height: 400, rotation: 0,
        structureFormat: "smiles", structure: "", superatoms: [], rGroups: [], style: stylePresetToObjectStyle(Acs1996StylePreset),
        atoms: [
          { id: "o", element: "O", x: 200, y: 200, formalCharge: -1, hydrogenCount: 0 },
          { id: "c", element: "C", x: 200 + acs.bondLengthPx * Math.cos(radians), y: 200 - acs.bondLengthPx * Math.sin(radians), formalCharge: 0 }
        ],
        bonds: [{ id: "b", fromAtomId: "o", toAtomId: "c", order: "single" }]
      };
      const plan = planMoleculeAtomLabels(object).find((candidate) => candidate.atom.id === "o")!;
      expect(plan.label).toBe("O-");
      const sign = plan.layout.runs.at(-1)!;
      const ordinary = atomLabelLayout("O-", plan.drawingStyle).runs.at(-1)!;
      const [report] = chargeSignBondReports(object);
      // Off the bond's path, and its gap from the bond's ink kept.
      expect(report!.onOwnBondPath, `${degrees} degrees`).toBe(false);
      expect(report!.leastGap, `${degrees} degrees`).toBeGreaterThanOrEqual(labelBondGap(object, "o") - 0.01);
      const [line] = plannedBondStrokes(object);
      const length = Math.hypot(line!.x2 - line!.x1, line!.y2 - line!.y1);
      expect(length, `${degrees} degrees`).toBeGreaterThanOrEqual(atomLabelBondMinimumDrawnLength(acs.bondLengthPx) - 1e-3);
      const raised = sign.textAnchor === "start" && sign.x === ordinary.x && sign.y <= ordinary.y;
      return { degrees, risen: raised && sign.y < ordinary.y, raisedUnmoved: raised && sign.y === ordinary.y };
    });
    // Risen clear at 20 degrees; at 30 degrees a rise alone no longer clears the bond, and the sign goes elsewhere; at
    // 40 and 50 degrees the bond passes clear of it beside the O (r27; through r26 it moved off by the whole gap).
    expect(places.map((place) => place.risen)).toEqual([true, false, false, false]);
    expect(places.map((place) => place.raisedUnmoved)).toEqual([false, false, true, true]);
    // The same with the bare directions, at the default style.
    for (const degrees of [20, 30, 40, 50]) {
      const radians = (degrees * Math.PI) / 180;
      const sign = atomLabelLayout("O-", style, undefined, [{ x: Math.cos(radians), y: -Math.sin(radians), halfWidth: 1 }]).runs.at(-1)!;
      expect(sign.textAnchor, `${degrees} degrees, default style`).toBe("start");
    }
  });

  it("reads each bond from where it leaves: a label drawn off its atom does not take the bonds with it", () => {
    // The atom lies up and right of the label's origin, so a bond leaving it to the left runs at the height
    // of the ordinary upper-left place.
    const from = { x: 4.8, y: -4.8 };
    const leftward = { x: -1, y: 0, halfWidth: 1, from };
    const upperRight = { x: 0.5, y: -Math.sqrt(3) / 2, halfWidth: 1, from };
    const lowerRight = { x: 0.5, y: Math.sqrt(3) / 2, halfWidth: 1 + 4.8, from };
    const sign = signOf([leftward, upperRight, lowerRight]);
    // Not raised on either side: lowered, before the symbol.
    expect(sign.textAnchor).toBe("end");
    expect(sign.y).toBeGreaterThan(0);
  });

  it("takes the least-bad place when every place is blocked: the one reaching least into a bond", () => {
    // Four wide bands, one through each place, the lower-left one narrowest.
    const diagonal = Math.SQRT1_2;
    const bonds = [
      { x: diagonal, y: -diagonal, halfWidth: 6 },
      { x: -diagonal, y: -diagonal, halfWidth: 6 },
      { x: diagonal, y: diagonal, halfWidth: 6 },
      { x: -diagonal, y: diagonal, halfWidth: 2 }
    ];
    const sign = signOf(bonds);
    expect(sign.textAnchor).toBe("end");
    expect(sign.y).toBeGreaterThan(0);
  });
});
