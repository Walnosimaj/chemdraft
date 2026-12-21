// Charge signs kept clear of other labels (`atomLabelLayoutsClearOfNeighbourLabels`): a subset of labels is
// planned exactly as the whole drawing plans it, while only the labels a requested sign can read are planned,
// and the pass, which measures each label's ink once and looks only near each sign, places every sign as a
// plain pass that reads and lays out everything would.

import {
  Acs1996StylePreset,
  stylePresetToObjectStyle,
  type MoleculeAtom,
  type MoleculeBond,
  type MoleculeObject
} from "@chemdraft/chem-core";
import { describe, expect, it } from "vitest";
import {
  atomLabelBondDirections,
  atomLabelInkBoxes,
  atomLabelLayout,
  atomLabelLayoutsClearOfNeighbourLabels,
  nativeAtomHitRadiusPx,
  nativeAtomLabelChargeHitBoxes,
  planMoleculeAtomLabels,
  type AtomLabelLayout,
  type AtomLabelNeighbourEntry,
  type AtomLabelPlan
} from "./index";

const acs = Acs1996StylePreset.drawing;
const bond = acs.bondLengthPx;

function molecule(atoms: MoleculeAtom[], bonds: MoleculeBond[], style: MoleculeObject["style"] = {}): MoleculeObject {
  return {
    id: "m", type: "molecule", x: 0, y: 0, width: 400, height: 400, rotation: 0,
    structureFormat: "smiles", structure: "", superatoms: [], rGroups: [],
    style: { ...stylePresetToObjectStyle(Acs1996StylePreset), ...style }, atoms, bonds
  };
}

/**
 * 1,2-Dinitrobenzene with a carboxylate at C4, turned by `degrees`: two nitro groups side by side, whose
 * signs and oxygens crowd one another, and an O- of its own.
 */
function crowded(degrees: number, style: MoleculeObject["style"] = {}): MoleculeObject {
  const turn = (degrees * Math.PI) / 180;
  const at = (x: number, y: number) => ({
    x: 200 + x * Math.cos(turn) - y * Math.sin(turn),
    y: 200 + x * Math.sin(turn) + y * Math.cos(turn)
  });
  const ring = Array.from({ length: 6 }, (_, index): MoleculeAtom => {
    const angle = (index * Math.PI) / 3;
    return { id: `c${index}`, element: "C", formalCharge: 0, ...at(bond * Math.cos(angle), bond * Math.sin(angle)) };
  });
  const out = (index: number, length: number) => {
    const angle = (index * Math.PI) / 3;
    return { x: (bond + length) * Math.cos(angle), y: (bond + length) * Math.sin(angle) };
  };
  // A substituent at ring atom `index`, with two arms at ±60 degrees off its own bond.
  const group = (index: number, prefix: string, centre: string, arms: [string, number][]): MoleculeAtom[] => {
    const angle = (index * Math.PI) / 3;
    const base = out(index, bond);
    return [
      { id: `${prefix}`, element: centre, formalCharge: centre === "N" ? 1 : 0, ...at(base.x, base.y) },
      ...arms.map(([element, charge], arm): MoleculeAtom => {
        const armAngle = angle + (arm === 0 ? -Math.PI / 3 : Math.PI / 3);
        return { id: `${prefix}${arm}`, element, formalCharge: charge,
          ...at(base.x + bond * Math.cos(armAngle), base.y + bond * Math.sin(armAngle)) };
      })
    ];
  };
  const atoms = [
    ...ring,
    ...group(0, "na", "N", [["O", -1], ["O", 0]]),
    ...group(1, "nb", "N", [["O", 0], ["O", -1]]),
    ...group(3, "cx", "C", [["O", -1], ["O", 0]])
  ];
  const bonds: MoleculeBond[] = [
    ...Array.from({ length: 6 }, (_, index): MoleculeBond => ({
      id: `r${index}`, fromAtomId: `c${index}`, toAtomId: `c${(index + 1) % 6}`, order: index % 2 ? "double" : "single"
    })),
    ...[["na", 0], ["nb", 1], ["cx", 3]].flatMap(([prefix, index]): MoleculeBond[] => [
      { id: `${prefix}-ring`, fromAtomId: `c${index}`, toAtomId: `${prefix}`, order: "single" },
      { id: `${prefix}-a`, fromAtomId: `${prefix}`, toAtomId: `${prefix}0`, order: atoms.find((atom) => atom.id === `${prefix}0`)!.formalCharge ? "single" : "double" },
      { id: `${prefix}-b`, fromAtomId: `${prefix}`, toAtomId: `${prefix}1`, order: atoms.find((atom) => atom.id === `${prefix}1`)!.formalCharge ? "single" : "double" }
    ])
  ];
  return molecule(atoms, bonds, style);
}

const degrees = Array.from({ length: 24 }, (_, index) => index * 15);

/** Each label's sign as placed against its own bonds alone, by atom id. */
function bondsOnlySigns(object: MoleculeObject): Map<string, AtomLabelLayout> {
  const atomById = new Map(object.atoms.map((atom) => [atom.id, atom]));
  return new Map(planMoleculeAtomLabels(object).map((plan) => [plan.atom.id, atomLabelLayout(plan.label, plan.drawingStyle,
    plan.labelAnchor, plan.labelAnchor ? undefined : atomLabelBondDirections(plan.atom, object.bonds, atomById, plan.drawingStyle))]));
}

describe("a subset of labels is planned as the whole drawing plans it", () => {
  it.each(degrees)("on crowded nitro groups turned %d degrees, for every atom, every bond and every charged set", (turn) => {
    const object = crowded(turn);
    const whole = new Map(planMoleculeAtomLabels(object).map((plan) => [plan.atom.id, plan]));
    const subsets: string[][] = [
      ...object.atoms.map((atom) => [atom.id]),
      ...object.bonds.map((candidate) => [candidate.fromAtomId, candidate.toAtomId]),
      object.atoms.filter((atom) => atom.formalCharge !== 0).map((atom) => atom.id),
      object.atoms.filter((atom) => atom.formalCharge !== 0).map((atom) => atom.id).reverse().slice(0, 2)
    ];
    for (const subset of subsets) {
      const planned = planMoleculeAtomLabels(object, undefined, new Set(subset));
      expect(planned.map((plan) => plan.atom.id), subset.join(",")).toEqual(
        object.atoms.filter((atom) => subset.includes(atom.id) && whole.has(atom.id)).map((atom) => atom.id));
      for (const plan of planned) expect(plan, `${plan.atom.id} of ${subset.join(",")}`).toEqual(whole.get(plan.atom.id));
    }
  });

  it("moves signs off their neighbours in these drawings, so the subsets above read other labels", () => {
    let moved = 0;
    for (const turn of degrees) {
      const object = crowded(turn);
      const bondsOnly = bondsOnlySigns(object);
      moved += planMoleculeAtomLabels(object).filter((plan) =>
        JSON.stringify(plan.layout.runs) !== JSON.stringify(bondsOnly.get(plan.atom.id)!.runs)).length;
    }
    expect(moved).toBeGreaterThan(0);
  });

  it.each([
    ["labels set off their atoms", { atomLabelPlacements: { na0: "above", nb1: "below" } }],
    ["a stated label offset", {}]
  ] as const)("with %s", (_, style) => {
    for (const turn of [0, 60, 135, 225, 300]) {
      const object = crowded(turn, style);
      if (!Object.keys(style).length) {
        object.atoms = object.atoms.map((atom) => atom.id === "cx0" ? { ...atom, labelOffset: { x: -14, y: 9 } } : atom);
      }
      const whole = new Map(planMoleculeAtomLabels(object).map((plan) => [plan.atom.id, plan]));
      for (const atom of object.atoms) {
        for (const plan of planMoleculeAtomLabels(object, undefined, new Set([atom.id]))) {
          expect(plan, `${turn} ${atom.id}`).toEqual(whole.get(plan.atom.id));
        }
      }
    }
  });
});

/**
 * The pass as its rule reads, with nothing skipped: each sign in order reads the ink within 2.5 em of its
 * anchor of every label anchored within 3 em, is laid out again against it, and keeps the new place where the
 * sign moved.
 */
function plainPass(labels: readonly AtomLabelNeighbourEntry[]): AtomLabelLayout[] {
  const layouts = labels.map((entry) => entry.layout);
  const inkOf = (index: number) => atomLabelInkBoxes({
    layout: layouts[index]!, drawingStyle: labels[index]!.drawingStyle, fontFamily: labels[index]!.drawingStyle.atomLabelFontFamily
  } as AtomLabelPlan);
  labels.forEach((entry, index) => {
    if (!entry.bondDirections || entry.labelAnchor || !/[+-]$/.test(entry.label)) return;
    const em = entry.drawingStyle.atomLabelFontSizePx;
    const neighbourInk = labels.flatMap((other, otherIndex) => {
      const dx = other.anchor.x - entry.anchor.x;
      const dy = other.anchor.y - entry.anchor.y;
      if (otherIndex === index || !(dx * dx + dy * dy < (3 * em) ** 2)) return [];
      return inkOf(otherIndex).map((box) => ({ x: box.x + dx, y: box.y + dy, width: box.width, height: box.height }))
        .filter((box) => Math.max(0, box.x, -(box.x + box.width)) ** 2 + Math.max(0, box.y, -(box.y + box.height)) ** 2 < (2.5 * em) ** 2);
    });
    if (!neighbourInk.length) return;
    const layout = atomLabelLayout(entry.label, entry.drawingStyle, undefined, entry.bondDirections, neighbourInk);
    const before = layouts[index]!.runs.at(-1)!;
    const after = layout.runs.at(-1)!;
    if (before.x !== after.x || before.y !== after.y || before.textAnchor !== after.textAnchor) layouts[index] = layout;
  });
  return layouts;
}

describe("atomLabelLayoutsClearOfNeighbourLabels", () => {
  it.each(degrees)("places every sign of crowded nitro groups turned %d degrees as a plain pass does", (turn) => {
    const object = crowded(turn);
    const atomById = new Map(object.atoms.map((atom) => [atom.id, atom]));
    const bondsOnly = bondsOnlySigns(object);
    const entries = planMoleculeAtomLabels(object).map((plan): AtomLabelNeighbourEntry => ({
      anchor: plan.anchor,
      label: plan.label,
      drawingStyle: plan.drawingStyle,
      ...(plan.labelAnchor ? { labelAnchor: plan.labelAnchor } : {}),
      bondDirections: atomLabelBondDirections(plan.atom, object.bonds, atomById, plan.drawingStyle),
      layout: bondsOnly.get(plan.atom.id)!
    }));
    const fast = atomLabelLayoutsClearOfNeighbourLabels(entries);
    expect(fast).toEqual(plainPass(entries));
    // A layout that stays put is the same object.
    fast.forEach((layout, index) => {
      if (JSON.stringify(layout) === JSON.stringify(entries[index]!.layout)) expect(layout).toBe(entries[index]!.layout);
    });
  });

  it("reads a label anchored within 3 em and not one anchored farther, however near its ink comes", () => {
    const style = { ...acs };
    const em = style.atomLabelFontSizePx;
    const sign = (x: number): AtomLabelNeighbourEntry => ({
      anchor: { x, y: 0 }, label: "N+", drawingStyle: style, bondDirections: [], layout: atomLabelLayout("N+", style, undefined, [])
    });
    // A long label whose ink runs back over the sign's place, anchored just inside and just outside 3 em.
    const long = (x: number): AtomLabelNeighbourEntry => {
      const layout = atomLabelLayout("CCCCCCCC", style);
      return { anchor: { x, y: -0.6 * em }, label: "CCCCCCCC", drawingStyle: style, layout: {
        ...layout, runs: layout.runs.map((run) => ({ ...run, x: run.x - 2.2 * em, textAnchor: "middle" as const })) } };
    };
    // Anchored 0.6 em up and 2.9 or 3.05 em across: 2.96 em away, then 3.11.
    const insideLabels = [sign(0), long(2.9 * em)];
    const outsideLabels = [sign(0), long(3.05 * em)];
    const inside = atomLabelLayoutsClearOfNeighbourLabels(insideLabels);
    const outside = atomLabelLayoutsClearOfNeighbourLabels(outsideLabels);
    expect(inside[0]!.runs.at(-1)).not.toEqual(insideLabels[0]!.layout.runs.at(-1));
    expect(inside).toEqual(plainPass(insideLabels));
    // Not read: the sign stays where its bonds put it, the same layout.
    expect(outside[0]).toBe(outsideLabels[0]!.layout);
    expect(outside).toEqual(plainPass(outsideLabels));
  });
});

// A click on a charge sign is tested against `AtomLabelLayout.chargeHitBounds`, read from the sign's run as
// placed. Every layout a sign can end up in carries it there: the sign kept clear of its bonds (each label's
// own plan), kept clear of other labels' ink (the neighbour pass), and the same labels planned as a subset.
describe("a moved sign's click box is where the sign is drawn", () => {
  /** Whether `outer` holds `inner`, to a hair. */
  const encloses = (outer: { x: number; y: number; width: number; height: number }, inner: typeof outer) =>
    outer.x <= inner.x + 1e-9 && outer.y <= inner.y + 1e-9
    && outer.x + outer.width >= inner.x + inner.width - 1e-9 && outer.y + outer.height >= inner.y + inner.height - 1e-9;

  it("on crowded nitro groups at every turn, whole and as each atom's subset, and moved both ways", () => {
    let movedOffBonds = 0;
    let movedOffNeighbours = 0;
    for (const turn of degrees) {
      const object = crowded(turn);
      const bondsOnly = bondsOnlySigns(object);
      const whole = planMoleculeAtomLabels(object);
      const hitBoxes = nativeAtomLabelChargeHitBoxes(object);
      for (const plan of whole) {
        if (!/[+-]$/.test(plan.label)) continue;
        const sign = plan.layout.runs.at(-1)!;
        expect(sign.text, `${turn} ${plan.atom.id}`).toMatch(/^[+-]$/);
        const box = plan.layout.chargeHitBounds;
        expect(box, `${turn} ${plan.atom.id}`).toBeDefined();
        // The box holds the sign's ink as drawn, wherever the sign went.
        expect(encloses(box!, atomLabelInkBoxes(plan).at(-1)!), `${turn} ${plan.atom.id}`).toBe(true);
        const unmoved = atomLabelLayout(plan.label, plan.drawingStyle);
        const bondsPlaced = bondsOnly.get(plan.atom.id)!;
        if (JSON.stringify(bondsPlaced.runs.at(-1)) !== JSON.stringify(unmoved.runs.at(-1))) movedOffBonds++;
        if (JSON.stringify(sign) !== JSON.stringify(bondsPlaced.runs.at(-1))) movedOffNeighbours++;
        if (JSON.stringify(sign) !== JSON.stringify(unmoved.runs.at(-1))) {
          // Moved: the box follows the sign, not its unmoved place.
          expect(box, `${turn} ${plan.atom.id}`).not.toEqual(unmoved.chargeHitBounds);
        }
        // The canvas's hit target and the click lookup read the same box, at the anchor.
        const target = hitBoxes.find((candidate) => candidate.atomId === plan.atom.id);
        if (target) {
          expect(target.x, `${turn} ${plan.atom.id}`).toBeCloseTo(plan.anchor.x + box!.x, 9);
          expect(target.y, `${turn} ${plan.atom.id}`).toBeCloseTo(plan.anchor.y + box!.y, 9);
        } else {
          // Only a sign wholly inside its atom's circle has none.
          const corners = [[box!.x, box!.y], [box!.x + box!.width, box!.y + box!.height]];
          for (const [x, y] of corners) {
            expect(Math.hypot(plan.anchor.x + x! - plan.atom.x, plan.anchor.y + y! - plan.atom.y)).toBeLessThanOrEqual(nativeAtomHitRadiusPx);
          }
        }
        // Planned alone, the label carries the same box.
        const [alone] = planMoleculeAtomLabels(object, undefined, new Set([plan.atom.id]));
        expect(alone!.layout.chargeHitBounds, `${turn} ${plan.atom.id} alone`).toEqual(box);
      }
    }
    // Both kinds of move happen here, so the checks above are not vacuous.
    expect(movedOffBonds).toBeGreaterThan(0);
    expect(movedOffNeighbours).toBeGreaterThan(0);
  });
});
