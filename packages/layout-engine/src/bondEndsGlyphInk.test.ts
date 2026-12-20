// #655 b, rounds 12 and 13: bonds end a margin before each glyph's own ink, a bond between two labels keeps both
// margins and shrinks to a hair, and a charge sign is drawn at 0.75 of its label, a "+" and a "-" each placed by its
// own ink. Every molecule here is built in the test at ChemDraft's own geometry (14.4 pt bonds, 120-degree angles,
// the ACS 1996 preset: 0.6 pt lines, 10 pt Arial labels, a 1.6 pt margin). 1 pt is 4/3 document units.

import {
  Acs1996StylePreset,
  createEmptyDocument,
  stylePresetToObjectStyle,
  type MoleculeAtom,
  type MoleculeBond,
  type MoleculeObject
} from "@chemdraft/chem-core";
import { describe, expect, it } from "vitest";
import {
  ATOM_LABEL_CHARGE_SIGN_INK_DROP_EM,
  ATOM_LABEL_CHARGE_SIGN_SCALE,
  atomLabelBondMinimumVisibleLength,
  atomLabelLayout,
  atomLabelRunFontSize,
  planMoleculeAtomLabels,
  planPageSvgRender,
  type AtomLabelPlan,
  type PageSvgElementFragment
} from "./index";
import { elementFragments } from "./testing";
import { bondEndLabelInkGaps, plannedBondStrokes } from "./chargeSignBondInk.fixture";
import { sansSerifLabelFontInk } from "./labelGlyphInk.generated";

const pt = 4 / 3;
const acs = Acs1996StylePreset.drawing;
const L = acs.bondLengthPx;
const margin = acs.bondMarginWidthPx;

function molecule(atoms: MoleculeAtom[], bonds: MoleculeBond[], style: MoleculeObject["style"] = {}): MoleculeObject {
  return {
    id: "m", type: "molecule", x: 0, y: 0, width: 400, height: 400, rotation: 0,
    structureFormat: "smiles", structure: "", superatoms: [], rGroups: [],
    style: { ...stylePresetToObjectStyle(Acs1996StylePreset), ...style }, atoms, bonds
  };
}
const atom = (id: string, element: string, x: number, y: number, extra: Partial<MoleculeAtom> = {}): MoleculeAtom =>
  ({ id, element, x, y, formalCharge: 0, ...extra });
/** A point `length` from (`x`, `y`) at `degrees` (counter-clockwise from the right, the page's y down). */
const at = (x: number, y: number, degrees: number, length = L) =>
  ({ x: x + length * Math.cos((degrees * Math.PI) / 180), y: y - length * Math.sin((degrees * Math.PI) / 180) });

function rendered(object: MoleculeObject): PageSvgElementFragment[] {
  return planPageSvgRender({ ...createEmptyDocument({ now: "2026-12-19T00:00:00.000Z" }).pages[0]!, objects: [object] })
    .fragments.flatMap(elementFragments);
}
/** Each end of `bondId` at a labelled atom: the least gap, in pt, between its stroke's square end and that label's glyphs. */
const endGaps = (object: MoleculeObject, bondId: string) =>
  bondEndLabelInkGaps(object).filter((end) => end.bondId === bondId).map((end) => ({ ...end, gap: end.gap / pt }));
const strokeLengths = (object: MoleculeObject, bondId: string) => plannedBondStrokes(object)
  .filter((stroke) => stroke.bondId === bondId).map((stroke) => Math.hypot(stroke.x2 - stroke.x1, stroke.y2 - stroke.y1) / pt);

describe("(1) a bond ends its margin before the glyph's ink, not its advance box", () => {
  /** C-X with X's label bare (no hydrogens), the bond reaching X from `degrees`. */
  const single = (element: string, degrees: number) => {
    const x = at(200, 200, degrees);
    return molecule([atom("x", element, 200, 200, { hydrogenCount: 0 }), atom("c", "C", x.x, x.y)],
      [{ id: "b", fromAtomId: "c", toAtomId: "x", order: "single" }]);
  };

  it.each(["N", "O", "S"])("keeps a 1.6 to 1.75 pt stroke-to-ink clearance at %s from 0 to 180 degrees", (element) => {
    for (const degrees of [0, 30, 60, 90, 120, 150, 180]) {
      const object = single(element, degrees);
      expect(planMoleculeAtomLabels(object)[0]!.label).toBe(element);
      const [end] = endGaps(object, "b");
      expect(end!.gap, `${element} at ${degrees}`).toBeGreaterThanOrEqual(1.6 - 2e-3);
      expect(end!.gap, `${element} at ${degrees}`).toBeLessThanOrEqual(1.75);
    }
  });

  it("clips C, Cl, F and P the same way", () => {
    for (const element of ["C", "Cl", "F", "P"]) {
      for (const degrees of [0, 90, 180, 270]) {
        const [end] = endGaps(single(element, degrees), "b");
        expect(end!.gap, `${element} at ${degrees}`).toBeGreaterThanOrEqual(1.6 - 2e-3);
        expect(end!.gap, `${element} at ${degrees}`).toBeLessThanOrEqual(1.75);
      }
    }
  });

  it("ends a horizontal bond into N 0.76 pt nearer than its advance box let it: its ink is 0.076 em inside", () => {
    const object = single("N", 180);
    const stroke = plannedBondStrokes(object).find((candidate) => candidate.bondId === "b")!;
    const end = Math.max(stroke.x1, stroke.x2);
    // N's advance is 0.722 em: its box's left edge 3.61 pt left of the atom; its ink 2.85 pt.
    expect((200 - end) / pt).toBeCloseTo(0.285 * 10 + 1.6, 6);
    expect((200 - end) / pt).toBeCloseTo(0.361 * 10 + 1.6 - 0.76, 6);
  });

  it("keeps single-letter labels where they were, and line widths, double-bond gaps and ring inner lines", () => {
    for (const element of ["N", "O", "S"]) {
      expect(atomLabelLayout(element, acs).runs).toEqual([{ text: element, script: "normal", x: 0, y: 0, textAnchor: "middle" }]);
    }
    // A carbonyl: both lines at the preset's width and gap apart; a benzene ring's inner lines too.
    const carbonyl = molecule([atom("c", "C", 200, 200), atom("o", "O", at(200, 200, 90).x, at(200, 200, 90).y),
      atom("c2", "C", at(200, 200, 210).x, at(200, 200, 210).y), atom("c3", "C", at(200, 200, 330).x, at(200, 200, 330).y)], [
      { id: "co", fromAtomId: "c", toAtomId: "o", order: "double" },
      { id: "c1", fromAtomId: "c", toAtomId: "c2", order: "single" },
      { id: "c2", fromAtomId: "c", toAtomId: "c3", order: "single" }
    ]);
    const lines = rendered(carbonyl).filter((fragment) => fragment.tag === "line" && fragment.attrs["data-bond-id"] === "co"
      && String(fragment.attrs.class).includes("native-bond-line"));
    expect(lines).toHaveLength(2);
    for (const line of lines) expect(Number(line.attrs["stroke-width"])).toBeCloseTo(acs.bondStrokeWidthPx, 9);
    expect(Math.abs(Number(lines[0]!.attrs.x1) - Number(lines[1]!.attrs.x1))).toBeCloseTo(acs.multipleBondGapPx, 6);
    const ring = Array.from({ length: 6 }, (_, index) => atom(`r${index}`, "C", at(200, 200, 30 + 60 * index).x, at(200, 200, 30 + 60 * index).y));
    const benzene = molecule(ring, ring.map((_, index) => ({ id: `b${index}`, fromAtomId: `r${index}`, toAtomId: `r${(index + 1) % 6}`,
      order: index % 2 ? "double" as const : "single" as const })));
    const inner = rendered(benzene).filter((fragment) => fragment.tag === "line" && fragment.attrs["data-bond-id"] === "b1"
      && String(fragment.attrs.class).includes("native-bond-line"));
    expect(inner).toHaveLength(2);
    const [a, b] = inner.map((line) => ({ x: (Number(line.attrs.x1) + Number(line.attrs.x2)) / 2, y: (Number(line.attrs.y1) + Number(line.attrs.y2)) / 2 }));
    expect(Math.hypot(a!.x - b!.x, a!.y - b!.y)).toBeCloseTo(acs.multipleBondGapPx, 6);
  });
});

describe("(2) a bond between two labels keeps both margins and shrinks its line to a hair at the least", () => {
  it("keeps a positive hair of at most 0.2 px (0.15 pt), never the old two strokes or 15%", () => {
    for (const length of [L, 12.7 * pt, 6 * pt]) {
      const hair = atomLabelBondMinimumVisibleLength(length);
      expect(hair).toBeGreaterThan(0);
      expect(hair).toBeLessThanOrEqual(0.2);
      expect(hair / pt).toBeCloseTo(0.15, 9);
    }
  });

  /** Methanesulfonanilide drawn flat: Me-S(=O)2-NH-Ph, S's bonds at right angles, the chain at 120 degrees. */
  function methanesulfonanilide(): MoleculeObject {
    const s = { x: 200, y: 200 };
    const n = at(s.x, s.y, 0);
    const ring0 = at(n.x, n.y, -60);
    const ring = Array.from({ length: 6 }, (_, index) => {
      const centre = at(ring0.x, ring0.y, -60);
      return at(centre.x, centre.y, 120 + 60 * index);
    });
    return molecule([
      atom("s", "S", s.x, s.y), atom("me", "C", at(s.x, s.y, 180).x, at(s.x, s.y, 180).y),
      atom("o1", "O", at(s.x, s.y, 90).x, at(s.x, s.y, 90).y), atom("o2", "O", at(s.x, s.y, 270).x, at(s.x, s.y, 270).y),
      atom("n", "N", n.x, n.y),
      ...ring.map((point, index) => atom(`r${index}`, "C", point.x, point.y))
    ], [
      { id: "sme", fromAtomId: "s", toAtomId: "me", order: "single" },
      { id: "so1", fromAtomId: "s", toAtomId: "o1", order: "double" },
      { id: "so2", fromAtomId: "s", toAtomId: "o2", order: "double" },
      { id: "sn", fromAtomId: "s", toAtomId: "n", order: "single" },
      { id: "nr", fromAtomId: "n", toAtomId: "r0", order: "single" },
      ...ring.map((_, index) => ({ id: `ring${index}`, fromAtomId: `r${index}`, toAtomId: `r${(index + 1) % 6}`,
        order: index % 2 ? "single" as const : "double" as const }))
    ]);
  }

  /** Nitrobenzene: the ring to the left of N+, O- up and right, =O down and right. */
  function nitrobenzene(): MoleculeObject {
    const n = { x: 200, y: 200 };
    const c = at(n.x, n.y, 180);
    const centre = at(c.x, c.y, 180);
    const ring = Array.from({ length: 6 }, (_, index) => at(centre.x, centre.y, 60 * index));
    return molecule([
      atom("n", "N", n.x, n.y, { formalCharge: 1 }),
      atom("ox", "O", at(n.x, n.y, 60).x, at(n.x, n.y, 60).y, { formalCharge: -1 }),
      atom("o", "O", at(n.x, n.y, -60).x, at(n.x, n.y, -60).y),
      ...ring.map((point, index) => atom(`r${index}`, "C", point.x, point.y))
    ], [
      { id: "cn", fromAtomId: "r0", toAtomId: "n", order: "single" },
      { id: "nox", fromAtomId: "n", toAtomId: "ox", order: "single" },
      { id: "no", fromAtomId: "n", toAtomId: "o", order: "double" },
      ...ring.map((_, index) => ({ id: `ring${index}`, fromAtomId: `r${index}`, toAtomId: `r${(index + 1) % 6}`,
        order: index % 2 ? "single" as const : "double" as const }))
    ]);
  }

  /** A methanesulfonate anion: Me-S(=O)2-O-. */
  function sulfonate(): MoleculeObject {
    const s = { x: 200, y: 200 };
    return molecule([
      atom("s", "S", s.x, s.y), atom("me", "C", at(s.x, s.y, 180).x, at(s.x, s.y, 180).y),
      atom("o1", "O", at(s.x, s.y, 90).x, at(s.x, s.y, 90).y), atom("o2", "O", at(s.x, s.y, 270).x, at(s.x, s.y, 270).y),
      atom("ox", "O", at(s.x, s.y, 0).x, at(s.x, s.y, 0).y, { formalCharge: -1 })
    ], [
      { id: "sme", fromAtomId: "s", toAtomId: "me", order: "single" },
      { id: "so1", fromAtomId: "s", toAtomId: "o1", order: "double" },
      { id: "so2", fromAtomId: "s", toAtomId: "o2", order: "double" },
      { id: "sox", fromAtomId: "s", toAtomId: "ox", order: "single" }
    ]);
  }

  const keepsBothMargins = (object: MoleculeObject, bondId: string) => {
    const ends = endGaps(object, bondId);
    expect(ends.length).toBeGreaterThanOrEqual(2);
    for (const end of ends) expect(end.gap, `${bondId} at ${end.atomId}`).toBeGreaterThanOrEqual(1.6 - 0.05);
    for (const length of strokeLengths(object, bondId)) expect(length, bondId).toBeGreaterThan(0);
  };

  it("keeps both margins on methanesulfonanilide's S=O and S-N bonds", () => {
    const object = methanesulfonanilide();
    expect(planMoleculeAtomLabels(object).map((plan) => plan.label).sort()).toEqual(["NH", "O", "O", "S"]);
    for (const bondId of ["so1", "so2", "sn"]) keepsBothMargins(object, bondId);
  });

  it("keeps both margins on the sulfonate's S=O and S-O- bonds", () => {
    const object = sulfonate();
    for (const bondId of ["so1", "so2", "sox"]) keepsBothMargins(object, bondId);
  });

  it("keeps both margins on nitrobenzene's N+-O- and N=O bonds", () => {
    const object = nitrobenzene();
    expect(planMoleculeAtomLabels(object).map((plan) => plan.label).sort()).toEqual(["N+", "O", "O-"]);
    for (const bondId of ["nox", "no"]) keepsBothMargins(object, bondId);
  });

  it.each([0, 30, 60, 90])("keeps both margins on a 12.7 pt N-O bond at %d degrees, the line shorter than the old floor where it must be", (degrees) => {
    const o = at(200, 200, degrees, 12.7 * pt);
    const object = molecule([atom("n", "N", 200, 200, { hydrogenCount: 0 }), atom("o", "O", o.x, o.y, { hydrogenCount: 0 })],
      [{ id: "b", fromAtomId: "n", toAtomId: "o", order: "single" }]);
    keepsBothMargins(object, "b");
    if (degrees === 60) {
      // Two strokes or 15% (1.9 pt) was kept before, at the margins' expense; now 1.2 pt is left, both margins whole.
      const [length] = strokeLengths(object, "b");
      expect(length!).toBeLessThan(0.15 * 12.7);
      expect(length!).toBeGreaterThan(1);
    }
  });

  it("shrinks the line to the hair where both margins leave less, giving way only that much", () => {
    // Horizontal N-O: 2.85 pt of N's ink, 3.5 pt of O's and two 1.6 pt margins fill 9.55 pt; at 9.65 pt 0.1 pt is
    // left, less than the hair, so each margin gives way 0.025 pt.
    const object = molecule([atom("n", "N", 200, 200, { hydrogenCount: 0 }), atom("o", "O", 200 + 9.65 * pt, 200, { hydrogenCount: 0 })],
      [{ id: "b", fromAtomId: "n", toAtomId: "o", order: "single" }]);
    const [length] = strokeLengths(object, "b");
    expect(length!).toBeCloseTo(atomLabelBondMinimumVisibleLength(9.65 * pt) / pt, 6);
    keepsBothMargins(object, "b");
    // Labels that overlap along the bond still leave a hair drawn.
    const crowded = molecule([atom("n", "N", 200, 200, { hydrogenCount: 0 }), atom("o", "O", 200 + 5 * pt, 200, { hydrogenCount: 0 })],
      [{ id: "b", fromAtomId: "n", toAtomId: "o", order: "single" }]);
    expect(strokeLengths(crowded, "b")[0]!).toBeGreaterThan(0);
  });
});

describe("(4) a charge sign is 0.75 of its label, its ink centred 0.93 pt (+) or 1.76 pt (-) below its letter's top", () => {
  // The targets at a 10 pt label (#655 b r13), each sign's ink centre below its letter's ink top: these are fixed
  // here, not read from the layout. Ink is Liberation Sans Regular's outline (`sansSerifLabelFontInk`, em above the
  // baseline), the one font the label ink table is read from.
  const targets = { plus: 0.93, minus: 1.76 };
  const middle = (character: string) => (sansSerifLabelFontInk[character]![1] + sansSerifLabelFontInk[character]![3]) / 2;
  const top = (character: string) => sansSerifLabelFontInk[character]![3];

  /** The sign's ink middle below the letter's ink top, in pt, for a bare `label` at `fontPt` points. */
  function signDrop(label: string, fontPt: number, letter: string, sign: string): number {
    const style = { ...acs, atomLabelFontSizePx: fontPt * pt };
    const layout = atomLabelLayout(label, style);
    const run = layout.runs.at(-1)!;
    const signSize = atomLabelRunFontSize(run, style)!;
    // Every run is drawn with dy = 0.35 em of its own size: its baseline that far below its y.
    const labelBaseline = layout.runs[0]!.y + 0.35 * style.atomLabelFontSizePx;
    const signBaseline = run.y + 0.35 * signSize;
    return ((signBaseline - middle(sign) * signSize) - (labelBaseline - top(letter) * style.atomLabelFontSizePx)) / pt;
  }

  it("reads the ink it places by from the table: a + stands far higher on its baseline than a - is thick", () => {
    // Liberation Sans: N's top 0.688 em, O's 0.698; a "+" from 0.088 to 0.577 em, a hyphen from 0.227 to 0.305.
    expect(top("N")).toBeCloseTo(0.688, 3);
    expect(top("O")).toBeCloseTo(0.698, 3);
    expect(middle("+")).toBeCloseTo(0.3325, 3);
    expect(middle("-")).toBeCloseTo(0.2656, 3);
  });

  it("draws the sign at 0.75 of the label, a mass number still at 0.88", () => {
    expect(ATOM_LABEL_CHARGE_SIGN_SCALE).toBe(0.75);
    for (const label of ["N+", "O-", "Ag+", "Fe2+"]) {
      const sign = atomLabelLayout(label, acs).runs.at(-1)!;
      expect(atomLabelRunFontSize(sign, acs)).toBeCloseTo(0.75 * acs.atomLabelFontSizePx, 9);
    }
    const object = molecule([atom("n", "N", 200, 200, { formalCharge: 1, hydrogenCount: 0 })], []);
    const run = rendered(object).find((fragment) => fragment.attrs["data-atom-label-run"] === "charge")!;
    expect(Number(run.attrs["font-size"])).toBeCloseTo(7.5 * pt, 9);
    const isotope = atomLabelLayout("13C", acs).runs[0]!;
    expect(isotope.script).toBe("superscript");
    expect(atomLabelRunFontSize(isotope, acs)).toBeCloseTo(0.88 * acs.atomLabelFontSizePx, 9);
  });

  it("centres a + 0.93 pt below N's top and a - 1.76 pt below O's at 10 pt, each by its own ink", () => {
    expect(ATOM_LABEL_CHARGE_SIGN_INK_DROP_EM).toEqual({ "+": 0.093, "-": 0.176 });
    const plus = signDrop("N+", 10, "N", "+");
    const minus = signDrop("O-", 10, "O", "-");
    expect(Math.abs(plus - targets.plus)).toBeLessThanOrEqual(0.1);
    expect(Math.abs(minus - targets.minus)).toBeLessThanOrEqual(0.1);
    // A count rides on its sign's baseline: "Fe2+" and "S2-" place their "2+" and "2-" by the sign's own ink, as "N+"
    // and "O-" do (each measured against a capital's top, N's and O's).
    expect(Math.abs(signDrop("Fe2+", 10, "N", "+") - targets.plus)).toBeLessThanOrEqual(0.1);
    expect(Math.abs(signDrop("S2-", 10, "O", "-") - targets.minus)).toBeLessThanOrEqual(0.1);
    // Not one baseline for both: a "-" sits lower on its baseline than a "+" would put it.
    expect(atomLabelLayout("O-", acs).runs.at(-1)!.y).toBeGreaterThan(atomLabelLayout("O+", acs).runs.at(-1)!.y);
    // Fractions of the font: twice the font, twice the drop.
    expect(signDrop("N+", 20, "N", "+")).toBeCloseTo(2 * plus, 9);
    expect(signDrop("O-", 20, "O", "-")).toBeCloseTo(2 * minus, 9);
  });

  it("still moves a sign off a bond through its place, its click box with it", () => {
    // N+ with its O- bond leaving at 15 degrees above the right, through the ordinary "+".
    const o = at(200, 200, 15);
    const c = at(200, 200, 180);
    const object = molecule([atom("n", "N", 200, 200, { formalCharge: 1 }), atom("o", "O", o.x, o.y, { formalCharge: -1 }),
      atom("c", "C", c.x, c.y)], [
      { id: "no", fromAtomId: "n", toAtomId: "o", order: "single" },
      { id: "cn", fromAtomId: "c", toAtomId: "n", order: "single" }
    ]);
    const plan: AtomLabelPlan = planMoleculeAtomLabels(object).find((candidate) => candidate.atom.id === "n")!;
    const ordinary = atomLabelLayout("N+", plan.drawingStyle).runs.at(-1)!;
    const moved = plan.layout.runs.at(-1)!;
    expect(moved).not.toEqual(ordinary);
    const size = atomLabelRunFontSize(moved, plan.drawingStyle)!;
    expect(size).toBeCloseTo(0.75 * plan.drawingStyle.atomLabelFontSizePx, 9);
    const hit = plan.layout.chargeHitBounds!;
    expect(hit.y).toBeCloseTo(moved.y - 0.52 * size, 9);
    expect(hit.height).toBeCloseTo(1.04 * size, 9);
    expect(moved.textAnchor === "end" ? hit.x + hit.width : hit.x).toBeCloseTo(moved.x, 9);
  });
});
