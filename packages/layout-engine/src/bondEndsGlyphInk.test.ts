// #655 b, rounds 12 and 13: bonds end a margin before each glyph's own ink, a bond between two labels keeps its
// floor (3 pt or 20% of the bond since r27, 40% in r18 to r26, 30% in r17, its margins giving way first), and a charge sign is drawn at 0.75 of its label, a "+" and a "-" each placed by its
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
  atomLabelBondMinimumDrawnLength,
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

describe("(2) a bond at a label keeps its floor, its margins giving way first down to half a line width (r17, r18, r27)", () => {
  // Until #655 b r17 a bond between two labels kept both margins whole and shrank to a 0.2-unit hair; the owner
  // rejected the stubs that left (nitrobenzene's N=O as two dashes). Now every line keeps 3 pt or 20% of its bond
  // (r27, measured against the owner's own ACS 1996 nitrobenzene, whose N-O lines are 3.05 to 4.27 pt; 40% in r18 to
  // r26, 30% in r17), wherever the labels' own ink leaves that much with half a line width at each end; where it does not,
  // the line keeps those least gaps and draws what is left.
  const floor = (length: number) => atomLabelBondMinimumDrawnLength(length) / pt;
  const leastGap = acs.bondStrokeWidthPx / 2 / pt;

  it("keeps 3 pt or 20% of the bond, whichever is more, and still a positive hair where the ink leaves no room", () => {
    // At ACS 1996's 14.4 pt bond 20% is 2.88 pt, so the 3 pt part holds; 20% passes it only past a 15 pt bond.
    expect(floor(L)).toBeCloseTo(3, 9);
    expect(floor(12.7 * pt)).toBeCloseTo(3, 9);
    expect(floor(20 * pt)).toBeCloseTo(0.2 * 20, 9);
    expect(floor(30 * pt)).toBeCloseTo(0.2 * 30, 9);
    expect(floor(7.5 * pt)).toBeCloseTo(3, 9);
    expect(floor(6 * pt)).toBeCloseTo(3, 9);
    expect(floor(2 * pt)).toBeCloseTo(2, 9);
    expect(leastGap).toBeCloseTo(0.3, 9);
    for (const length of [L, 12.7 * pt, 6 * pt]) {
      const hair = atomLabelBondMinimumVisibleLength(length);
      expect(hair).toBeGreaterThan(0);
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

  /**
   * Every line of `bondId` keeps the floor, or, where the labels' ink leaves less, keeps half a line width at both of
   * its ends (the line's least gaps) and draws what is left; each end keeps at least half a line width, at most its
   * margin. Returns each line's length and whether the ink crowded it.
   */
  const keepsFloor = (object: MoleculeObject, bondId: string) => {
    const bond = object.bonds.find((candidate) => candidate.id === bondId)!;
    const from = object.atoms.find((candidate) => candidate.id === bond.fromAtomId)!;
    const to = object.atoms.find((candidate) => candidate.id === bond.toAtomId)!;
    const lengths = strokeLengths(object, bondId);
    expect(lengths).toHaveLength(bond.order === "double" ? 2 : 1);
    const ends = endGaps(object, bondId);
    expect(ends.length).toBeGreaterThanOrEqual(2);
    for (const end of ends) expect(end.gap, `${bondId} at ${end.atomId}`).toBeGreaterThanOrEqual(leastGap - 2e-3);
    // At most its margin at each labelled end's nearest line. A double bond's other line may stand farther: its lines
    // draw no longer than the floor or their shortest's own length (#655 b r20), which at r27's floor is often the
    // shortest's.
    for (const atomId of new Set(ends.map((end) => end.atomId))) {
      expect(Math.min(...ends.filter((end) => end.atomId === atomId).map((end) => end.gap)), `${bondId} at ${atomId}`)
        .toBeLessThanOrEqual(1.75);
    }
    const bondFloor = floor(Math.hypot(to.x - from.x, to.y - from.y));
    // Crowded where, at each labelled end, the nearest of its lines keeps only the least gap (a double bond's lines are
    // clipped as one band, so one line's end may stand farther from the ink than the other's).
    const crowded = [...new Set(ends.map((end) => end.atomId))].every((atomId) =>
      Math.min(...ends.filter((end) => end.atomId === atomId).map((end) => end.gap)) <= leastGap + 2e-3);
    for (const length of lengths) {
      if (!crowded) expect(length, `${bondId}: drawn length`).toBeGreaterThanOrEqual(bondFloor - 1e-3);
      else expect(length, `${bondId}: crowded, so short of its floor`).toBeLessThanOrEqual(bondFloor + 1e-3);
    }
    return { lengths, crowded };
  };

  it("keeps the floor on methanesulfonanilide's S=O and S-N bonds", () => {
    const object = methanesulfonanilide();
    expect(planMoleculeAtomLabels(object).map((plan) => plan.label).sort()).toEqual(["NH", "O", "O", "S"]);
    for (const bondId of ["so1", "so2", "sn"]) keepsFloor(object, bondId);
    // At r18's 40% the S-N's floor (5.76 pt) was more than the "S" and "NH" ink leaves with half a line width at each
    // end; r27's 3 pt is not.
    expect(keepsFloor(object, "sn").crowded).toBe(false);
  });

  it("keeps the floor on the sulfonate's S=O and S-O- bonds", () => {
    const object = sulfonate();
    for (const bondId of ["so1", "so2", "sox"]) keepsFloor(object, bondId);
  });

  it("keeps the floor on nitrobenzene's N+-O- and N=O bonds", () => {
    const object = nitrobenzene();
    expect(planMoleculeAtomLabels(object).map((plan) => plan.label).sort()).toEqual(["N+", "O", "O-"]);
    for (const bondId of ["nox", "no"]) keepsFloor(object, bondId);
  });

  it.each([0, 30, 60, 90])("keeps the floor on a 12.7 pt N-O bond at %d degrees", (degrees) => {
    const o = at(200, 200, degrees, 12.7 * pt);
    const object = molecule([atom("n", "N", 200, 200, { hydrogenCount: 0 }), atom("o", "O", o.x, o.y, { hydrogenCount: 0 })],
      [{ id: "b", fromAtomId: "n", toAtomId: "o", order: "single" }]);
    keepsFloor(object, "b");
    // r16 kept both 1.6 pt margins and drew 1.2 pt at 60 degrees; r17's margins gave way to 3.81 pt (30%), r18's to
    // 5.08 pt (40%), r27's to 3 pt, where the ink leaves that much.
    if (degrees === 60 && !keepsFloor(object, "b").crowded) expect(strokeLengths(object, "b")[0]!).toBeCloseTo(3, 3);
  });

  it("gives the margins way only as far as the floor takes, and keeps half a line width where the ink crowds the bond", () => {
    // Horizontal N-O at 18 pt: 2.85 pt of N's ink, 3.5 pt of O's and two 1.6 pt margins leave 8.45 pt, more
    // than the 3.6 pt floor (7.2 pt at r18's 40%): both margins stay whole.
    const roomy = molecule([atom("n", "N", 200, 200, { hydrogenCount: 0 }), atom("o", "O", 200 + 18 * pt, 200, { hydrogenCount: 0 })],
      [{ id: "b", fromAtomId: "n", toAtomId: "o", order: "single" }]);
    expect(strokeLengths(roomy, "b")[0]!).toBeCloseTo(18 - 6.35 - 3.2, 2);
    // At 14.4 pt they leave 4.85 pt, more than the 3 pt floor (r27): both margins stay whole. (Under r18 to r26's
    // 5.76 pt floor they gave way to it; r17's 4.32 pt kept them whole too.)
    const standard = molecule([atom("n", "N", 200, 200, { hydrogenCount: 0 }), atom("o", "O", 200 + L, 200, { hydrogenCount: 0 })],
      [{ id: "b", fromAtomId: "n", toAtomId: "o", order: "single" }]);
    expect(strokeLengths(standard, "b")[0]!).toBeCloseTo(14.4 - 6.35 - 3.2, 2);
    for (const end of endGaps(standard, "b")) expect(end.gap).toBeCloseTo(1.6, 2);
    // At 12 pt they would leave 2.45 pt: the margins give way together, just to the 3 pt floor (4.8 pt at 40%).
    const short = molecule([atom("n", "N", 200, 200, { hydrogenCount: 0 }), atom("o", "O", 200 + 12 * pt, 200, { hydrogenCount: 0 })],
      [{ id: "b", fromAtomId: "n", toAtomId: "o", order: "single" }]);
    expect(strokeLengths(short, "b")[0]!).toBeCloseTo(3, 3);
    for (const end of endGaps(short, "b")) expect(end.gap).toBeCloseTo(1.6 - (3 - 2.45) / 2, 2);
    // At 9.65 pt the ink leaves 3.3 pt: less than the 3 pt floor and two 0.3 pt least gaps, so the gaps stay at
    // 0.3 pt and the line draws the 2.7 pt left.
    const crowded = molecule([atom("n", "N", 200, 200, { hydrogenCount: 0 }), atom("o", "O", 200 + 9.65 * pt, 200, { hydrogenCount: 0 })],
      [{ id: "b", fromAtomId: "n", toAtomId: "o", order: "single" }]);
    expect(strokeLengths(crowded, "b")[0]!).toBeCloseTo(9.65 - 6.35 - 0.6, 2);
    for (const end of endGaps(crowded, "b")) expect(end.gap).toBeCloseTo(leastGap, 2);
    // Labels that overlap along the bond still leave a hair drawn.
    const overlapping = molecule([atom("n", "N", 200, 200, { hydrogenCount: 0 }), atom("o", "O", 200 + 5 * pt, 200, { hydrogenCount: 0 })],
      [{ id: "b", fromAtomId: "n", toAtomId: "o", order: "single" }]);
    expect(strokeLengths(overlapping, "b")[0]!).toBeGreaterThan(0);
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
