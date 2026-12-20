// Bonds end a margin short of a label's drawn ink (GitHub #655), not at its box, and no label draws an
// outline by default. At the ACS 1996 preset (19.2-unit bonds, 13.33-unit labels, and a 1.6 pt = 2.133-unit
// margin that the preset also stores as its molecule-wide bond clearance) a bond keeps the 1.6 pt margin
// from each glyph's own ink (its ink box, corners rounded to its outline: `atomLabelRunClipShapes`); a bond at a
// label keeps 3 pt or 20% of itself drawn (r27; 40% in r18 to r26, 30% in r17), its margins giving way first down to half a line width, and only
// where the ink itself crowds it does its line shrink further, down to a 0.2-unit hair, never removed.

import {
  Acs1996StylePreset,
  DefaultNativeDrawingStyle,
  ChemDraftSyntheticStylePreset,
  RscJournalStylePreset,
  createEmptyDocument,
  stylePresetToObjectStyle,
  type MoleculeAtom,
  type MoleculeBond,
  type MoleculeObject,
  type NativeDrawingStyle
} from "@chemdraft/chem-core";
import { describe, expect, it } from "vitest";
import {
  ATOM_LABEL_BOND_MARGIN_MAX_EM,
  atomLabelBondDirections,
  atomLabelBondGapPx,
  atomLabelBondMarginPx,
  atomLabelBondMinimumDrawnLength,
  atomLabelBondMinimumVisibleLength,
  atomLabelInkBoxes,
  atomLabelLayout,
  atomLabelLayoutsClearOfNeighbourLabels,
  atomLabelRunClipShapes,
  bandReachIntoBox,
  bandReachIntoEllipse,
  planMoleculeAtomLabels,
  planPageSvgRender,
  type AtomLabelPlan,
  type PageSvgElementFragment
} from "./index";
import { elementFragments } from "./testing";
import { chargeSignShapesOnPage, labelInkShapesOnPage, pointShapeGap, strokeEndLetterGap, strokeShapesGap } from "./chargeSignBondInk.fixture";

type Point = { x: number; y: number };
type Box = { x: number; y: number; width: number; height: number };

const acs = Acs1996StylePreset.drawing;
const bondLength = acs.bondLengthPx;
const margin = acs.bondMarginWidthPx;
/** The gap an ACS bond keeps from label ink: the margin, widened to the preset's stored clearance (equal to it). */
const gap = atomLabelBondGapPx(acs, acs, acs.atomLabelBondClearancePx);

function molecule(atoms: MoleculeAtom[], bonds: MoleculeBond[], style: MoleculeObject["style"] = {}): MoleculeObject {
  return {
    id: "m", type: "molecule", x: 0, y: 0, width: 400, height: 400, rotation: 0,
    structureFormat: "smiles", structure: "", superatoms: [], rGroups: [],
    style: { ...stylePresetToObjectStyle(Acs1996StylePreset), ...style }, atoms, bonds
  };
}

function rendered(object: MoleculeObject): PageSvgElementFragment[] {
  return planPageSvgRender({ ...createEmptyDocument({ now: "2026-12-18T00:00:00.000Z" }).pages[0]!, objects: [object] })
    .fragments.flatMap(elementFragments);
}

const bondLines = (fragments: readonly PageSvgElementFragment[], bondId: string) => fragments.filter((fragment) =>
  fragment.tag === "line" && String(fragment.attrs.class).includes("native-bond-line") && fragment.attrs["data-bond-id"] === bondId);
const ends = (line: PageSvgElementFragment): [Point, Point] => [
  { x: Number(line.attrs.x1), y: Number(line.attrs.y1) },
  { x: Number(line.attrs.x2), y: Number(line.attrs.y2) }
];
const lineLength = (line: PageSvgElementFragment) => {
  const [a, b] = ends(line);
  return Math.hypot(b.x - a.x, b.y - a.y);
};

/** Each drawn run's ink box on the page (`atomLabelInkBoxes`). */
const pageInk = (plan: AtomLabelPlan): Box[] =>
  atomLabelInkBoxes(plan).map((box) => ({ ...box, x: plan.anchor.x + box.x, y: plan.anchor.y + box.y }));

const pointBoxDistance = (point: Point, box: Box) => Math.hypot(
  Math.max(box.x - point.x, 0, point.x - box.x - box.width),
  Math.max(box.y - point.y, 0, point.y - box.y - box.height)
);
/** The distance from segment a-b to a box: zero where they meet (sampled finely enough for these sizes). */
const segmentBoxDistance = (a: Point, b: Point, box: Box) => Math.min(...Array.from({ length: 401 }, (_, step) =>
  pointBoxDistance({ x: a.x + (b.x - a.x) * step / 400, y: a.y + (b.y - a.y) * step / 400 }, box)));
const boxDistance = (a: Box, b: Box) => Math.hypot(
  Math.max(0, a.x - (b.x + b.width), b.x - (a.x + a.width)),
  Math.max(0, a.y - (b.y + b.height), b.y - (a.y + a.height))
);
/** The least gap between a drawn line's square end near `atom` and the label's glyphs (`labelInkShapesOnPage`). */
const endGlyphGap = (line: PageSvgElementFragment, plan: AtomLabelPlan) => {
  const [a, b] = ends(line);
  return strokeEndLetterGap({ bondId: String(line.attrs["data-bond-id"]), x1: a.x, y1: a.y, x2: b.x, y2: b.y,
    width: Number(line.attrs["stroke-width"]) }, plan.atom, labelInkShapesOnPage(plan));
};
/** The page x of the left edge of a label's first glyph's ink. */
const glyphInkLeft = (plan: AtomLabelPlan) => labelInkShapesOnPage(plan)[0]!.box.x;
const boxesOverlap = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

describe("bond ends against label ink at the ACS 1996 preset", () => {
  const atom = (id: string, element: string, x: number, y: number, formalCharge = 0): MoleculeAtom =>
    ({ id, element, x, y, formalCharge });

  it.each([0, 30, 90, 150])("a bond between two N labels at %d degrees keeps its floor, and each glyph at least half a line width", (degrees) => {
    const radians = (degrees * Math.PI) / 180;
    const object = molecule([
      atom("n1", "N", 200, 200),
      // Two-coordinate N labels with their hydrogens stated away (N=N is drawn bare).
      atom("n2", "N", 200 + bondLength * Math.cos(radians), 200 - bondLength * Math.sin(radians))
    ], [{ id: "b", fromAtomId: "n1", toAtomId: "n2", order: "single" }]);
    object.atoms = object.atoms.map((candidate) => ({ ...candidate, hydrogenCount: 0 }));
    const plans = planMoleculeAtomLabels(object);
    expect(plans.map((plan) => plan.label)).toEqual(["N", "N"]);
    const [line] = bondLines(rendered(object), "b");
    const [start, end] = ends(line!);
    // Since #655 b r17 the line keeps its floor (3 pt or, since r27, 20% of the bond, whichever is more: 4 units, 3 pt,
    // here; 40% and 7.68 units in r18 to r26; 30% and 5.76 units in r17), the margins giving way first, each down to
    // half a line width. Level, at 0 degrees, both margins whole leave 7.33 units: more than r17's floor and r27's, so
    // they stay whole (at r18's they gave way just to it).
    const floor = atomLabelBondMinimumDrawnLength(bondLength);
    expect(floor).toBeCloseTo(4, 9);
    expect(lineLength(line!)).toBeGreaterThanOrEqual(floor - 1e-3);
    for (const plan of plans) {
      const gap = endGlyphGap(line!, plan);
      expect(gap).toBeGreaterThanOrEqual(acs.bondStrokeWidthPx / 2 - 1e-3);
      if (lineLength(line!) > floor + 1e-3) expect(gap).toBeGreaterThanOrEqual(margin - 1e-3);
      // Its stroke keeps half a line width from the glyph's outline (`endGlyphGap`, above); held at the floor it may pass
      // a square ink box's empty corner by less, but its axis never enters the box.
      for (const box of pageInk(plan)) {
        expect(segmentBoxDistance(start, end, box) - (lineLength(line!) > floor + 1e-3 ? acs.bondStrokeWidthPx / 2 : 0)).toBeGreaterThan(0);
      }
    }
    if (degrees === 0) {
      // Both margins whole (r27; held at r18's floor through r26, 7.68 units).
      expect(lineLength(line!)).toBeGreaterThan(floor + 1);
      for (const plan of plans) expect(endGlyphGap(line!, plan)).toBeGreaterThanOrEqual(margin - 1e-3);
    }
  });

  it("ends a C-N bond the 1.6 pt margin past the N's ink, not at its label box", () => {
    const object = molecule([atom("c", "C", 200, 200), atom("n", "N", 200 + bondLength, 200)],
      [{ id: "b", fromAtomId: "c", toAtomId: "n", order: "single" }]);
    object.atoms[1] = { ...object.atoms[1]!, hydrogenCount: 0 };
    const [plan] = planMoleculeAtomLabels(object);
    expect(plan!.label).toBe("N");
    const [ink] = pageInk(plan!);
    const [line] = bondLines(rendered(object), "b");
    const [, end] = ends(line!);
    expect(end.y).toBeCloseTo(200, 9);
    // The preset's 1.6 pt margin (its stored clearance is the same), short of N's left ink edge: the glyph's own
    // ink, 0.076 em inside its advance (the run's box, which bonds were clipped at before).
    expect(gap).toBe(margin);
    expect(gap).toBeCloseTo(1.6 * 4 / 3, 9);
    expect(glyphInkLeft(plan!) - end.x).toBeCloseTo(gap, 6);
    expect(glyphInkLeft(plan!) - ink!.x).toBeCloseTo(0.076 * acs.atomLabelFontSizePx, 6);
    // Not at the padded layout box.
    const boxLeft = plan!.anchor.x + plan!.layout.bounds.x;
    expect(Math.abs(end.x - boxLeft)).toBeGreaterThan(0.1);
  });

  // A stored clearance (per atom or molecule-wide) is a minimum gap from the ink, never more than 0.2 em of the label.
  const capPx = ATOM_LABEL_BOND_MARGIN_MAX_EM * acs.atomLabelFontSizePx;
  const cnGap = (style: MoleculeObject["style"]) => {
    const object = molecule([atom("c", "C", 200, 200), atom("n", "N", 200 + bondLength, 200, 0)],
      [{ id: "b", fromAtomId: "c", toAtomId: "n", order: "single" }], style);
    object.atoms[1] = { ...object.atoms[1]!, hydrogenCount: 0 };
    const [line] = bondLines(rendered(object), "b");
    return glyphInkLeft(planMoleculeAtomLabels(object)[0]!) - ends(line!)[1].x;
  };

  it("keeps an explicit per-atom bond clearance as a minimum gap from the ink, under the 0.2 em cap", () => {
    expect(margin).toBeLessThan(capPx);
    // With no molecule-wide clearance, the per-atom value alone widens the margin.
    const own = (clearance: number) => cnGap({ atomLabelBondClearancePx: 0, atomLabelBondClearances: { n: clearance } });
    expect(own(2.5)).toBeCloseTo(Math.max(margin, 2.5), 6);
    expect(own(9)).toBeCloseTo(capPx, 6);
    // Below the margin it changes nothing.
    expect(own(1)).toBeCloseTo(margin, 6);
  });

  it("honours the molecule-wide bond clearance as a minimum gap", () => {
    // The preset stores its own margin as the clearance, so a fresh drawing keeps the 1.6 pt margin.
    expect(acs.atomLabelBondClearancePx).toBe(margin);
    expect(cnGap({})).toBeCloseTo(margin, 6);
    expect(cnGap({ atomLabelBondClearancePx: 0 })).toBeCloseTo(margin, 6);
    // A value between the margin and the cap moves the bond end away from the label, up to the cap and no further.
    expect(cnGap({ atomLabelBondClearancePx: 2.5 })).toBeCloseTo(2.5, 6);
    expect(cnGap({ atomLabelBondClearancePx: 2.5 })).toBeGreaterThan(cnGap({ atomLabelBondClearancePx: 0 }) + 0.3);
    expect(cnGap({ atomLabelBondClearancePx: 20 })).toBeCloseTo(capPx, 6);
    // Per atom, the larger of the two applies.
    expect(cnGap({ atomLabelBondClearancePx: 2.5, atomLabelBondClearances: { n: 1 } })).toBeCloseTo(2.5, 6);
    expect(cnGap({ atomLabelBondClearancePx: 2.4, atomLabelBondClearances: { n: 2.6 } })).toBeCloseTo(2.6, 6);
  });

  it("gives an older ACS 1996 drawing that stores the base 7-unit clearance the 0.2 em gap, a fresh one the 1.6 pt margin", () => {
    // Before the preset stored its margin as the clearance, every drawing stored the base style's 7. Those
    // documents keep the honoured clearance, capped at 0.2 em (2 pt): up to 0.4 pt shorter bonds to labels.
    expect(DefaultNativeDrawingStyle.atomLabelBondClearancePx).toBe(7);
    const old = cnGap({ atomLabelBondClearancePx: DefaultNativeDrawingStyle.atomLabelBondClearancePx });
    const fresh = cnGap({});
    expect(old).toBeCloseTo(capPx, 6);
    expect(old).toBeCloseTo(2 * 4 / 3, 6);
    expect(fresh).toBeCloseTo(1.6 * 4 / 3, 6);
    expect(old - fresh).toBeCloseTo(0.4 * 4 / 3, 6);
  });

  it("keeps the minimum visible bond under a large molecule-wide clearance", () => {
    const short = 13;
    const object = molecule([atom("a", "N", 200, 200), atom("b", "N", 200 + short, 200)],
      [{ id: "b", fromAtomId: "a", toAtomId: "b", order: "single" }], { atomLabelBondClearancePx: 40 });
    const [line] = bondLines(rendered(object), "b");
    expect(lineLength(line!)).toBeGreaterThanOrEqual(atomLabelBondMinimumVisibleLength(short) - 1e-6);
  });

  it("lets the margins give way before the ink on a crowded bond, and never lets a bond vanish", () => {
    // Two "O-" labels on a bond of 13 units: their ink leaves less than the 4-unit floor and two least gaps (half a
    // line width each), so both ends keep the least gap and the line draws what is left (r17; a 0.2-unit hair before).
    const short = 13;
    const object = molecule([atom("a", "O", 200, 200, -1), atom("b", "O", 200 + short, 200, -1)],
      [{ id: "b", fromAtomId: "a", toAtomId: "b", order: "single" }]);
    const plans = planMoleculeAtomLabels(object);
    const [line] = bondLines(rendered(object), "b");
    const [start, end] = ends(line!);
    expect(lineLength(line!)).toBeLessThan(atomLabelBondMinimumDrawnLength(short));
    expect(lineLength(line!)).toBeGreaterThan(10 * atomLabelBondMinimumVisibleLength(short));
    // Measured from each glyph's own ink (`labelInkShapesOnPage`): the run's coarser ink box (`atomLabelInkBoxes`)
    // stands 0.5 units past the O's outline here, nearer than the least gap.
    for (const plan of plans) expect(endGlyphGap(line!, plan)).toBeCloseTo(acs.bondStrokeWidthPx / 2, 3);
    expect(Math.hypot(end.x - start.x, end.y - start.y)).toBeCloseTo(lineLength(line!), 9);
    // Shorter than the two glyphs' own ink: the bond still keeps its floor.
    const tiny = molecule([atom("a", "N", 200, 200), atom("b", "N", 206, 200)],
      [{ id: "b", fromAtomId: "a", toAtomId: "b", order: "single" }]);
    const [tinyLine] = bondLines(rendered(tiny), "b");
    expect(lineLength(tinyLine!)).toBeCloseTo(atomLabelBondMinimumVisibleLength(6), 6);
    expect(lineLength(tinyLine!)).toBeGreaterThan(0);
  });

  it("ends every line of a double or triple bond on one plane, clear of the label's ink", () => {
    for (const order of ["double", "triple"] as const) {
      const object = molecule([atom("c", "C", 200, 200), atom("x", order === "double" ? "O" : "N", 200 + bondLength * 0.6, 200 + bondLength * 0.8)],
        [{ id: "b", fromAtomId: "c", toAtomId: "x", order }]);
      const [plan] = planMoleculeAtomLabels(object);
      const lines = bondLines(rendered(object), "b");
      expect(lines).toHaveLength(order === "double" ? 2 : 3);
      const unit = { x: 0.6, y: 0.8 };
      const reach = lines.map((line) => {
        const [, end] = ends(line);
        return (end.x - 200) * unit.x + (end.y - 200) * unit.y;
      });
      for (const value of reach) expect(value).toBeCloseTo(reach[0]!, 6);
      for (const line of lines) {
        for (const box of pageInk(plan!)) expect(segmentBoxDistance(...ends(line), box) - acs.bondStrokeWidthPx / 2).toBeGreaterThan(0);
      }
    }
  });

  it("draws hit targets on the drawn bond lines, so picking follows the new ends", () => {
    const object = molecule([atom("c", "C", 200, 200), atom("n", "N", 200 + bondLength, 200)],
      [{ id: "b", fromAtomId: "c", toAtomId: "n", order: "single" }]);
    const fragments = rendered(object);
    const [line] = bondLines(fragments, "b");
    const hit = fragments.find((fragment) => fragment.attrs.class === "native-bond-hit-target" && fragment.attrs["data-bond-id"] === "b")!;
    expect(ends(hit)).toEqual(ends(line!));
  });
});

describe("the margin a bond keeps from label ink is at most 0.2 em", () => {
  const synthetic = ChemDraftSyntheticStylePreset.drawing;
  const atom = (id: string, element: string, x: number, y: number): MoleculeAtom => ({ id, element, x, y, formalCharge: 0 });
  /** C-O-C with the C-O bond running along the x axis into O from the left, at `style`'s bond length. */
  const ether = (style: MoleculeObject["style"], length: number) => molecule([
    atom("c", "C", 200, 200),
    atom("o", "O", 200 + length, 200),
    atom("c2", "C", 200 + length * 1.5, 200 - length * Math.sqrt(3) / 2)
  ], [
    { id: "b", fromAtomId: "c", toAtomId: "o", order: "single" },
    { id: "b2", fromAtomId: "o", toAtomId: "c2", order: "single" }
  ], style);

  it("caps the margin at 0.2 em of the label's own font, and leaves ACS 1996 at its 1.6 pt", () => {
    // ChemDraft Synthetic: a 6-unit margin at 15-unit labels (0.4 em) clips at 3.
    expect(atomLabelBondMarginPx(synthetic, synthetic)).toBeCloseTo(3, 9);
    // ACS 1996: 1.6 pt at 10 pt labels is 0.16 em, under the cap.
    expect(atomLabelBondMarginPx(acs, acs)).toBe(acs.bondMarginWidthPx);
    // A per-atom label font size sets its own cap.
    expect(atomLabelBondMarginPx(synthetic, { ...synthetic, atomLabelFontSizePx: 40 })).toBe(synthetic.bondMarginWidthPx);
    // RSC: 1.6 pt at 7 pt labels is 0.229 em, so it clips at 0.2 em (1.4 pt).
    const rsc = RscJournalStylePreset.drawing;
    expect(atomLabelBondMarginPx(rsc, rsc)).toBeCloseTo(0.2 * rsc.atomLabelFontSizePx, 9);
  });

  it("keeps at least 13 of a 22-unit C-O bond at the default ChemDraft Synthetic style (10.2 at a 6-unit margin)", () => {
    const object = ether(stylePresetToObjectStyle(ChemDraftSyntheticStylePreset), synthetic.bondLengthPx);
    expect(synthetic.bondLengthPx).toBe(22);
    expect(object.style.bondMarginWidthPx).toBe(6);
    const plan = planMoleculeAtomLabels(object).find((candidate) => candidate.atom.id === "o")!;
    expect(plan.label).toBe("O");
    const [line] = bondLines(rendered(object), "b");
    const [, end] = ends(line!);
    // 13.75 visible: 22 less O's ink (5.25 from the atom: the glyph's own, 0.039 em inside its advance) and 0.2 em (3).
    expect(lineLength(line!)).toBeGreaterThanOrEqual(13);
    expect(lineLength(line!)).toBeCloseTo(13.75, 2);
    // Butt caps: the line's end is the stroke's end, 0.2 em short of O's ink.
    expect(synthetic.bondLineCap).toBe("butt");
    expect(glyphInkLeft(plan) - end.x).toBeCloseTo(0.2 * synthetic.atomLabelFontSizePx, 6);
  });

  it("clips a document that stored the 6-unit margin per molecule the same way", () => {
    // Older documents carry the margin and label size in the molecule's own style, with no preset id.
    const object = ether({ bondMarginWidthPx: 6, atomLabelFontSizePx: 15, bondLengthPx: 22, bondStrokeWidthPx: 2 }, 22);
    const [line] = bondLines(rendered(object), "b");
    expect(lineLength(line!)).toBeGreaterThanOrEqual(13);
  });

  it.each([0, 30, 90, 150, 225])("leaves the ACS 1996 clipping distance of a C-N bond at %d degrees at its 1.6 pt margin", (degrees) => {
    const radians = (degrees * Math.PI) / 180;
    const object = molecule([atom("c", "C", 200, 200), atom("n", "N", 200 + bondLength * Math.cos(radians), 200 - bondLength * Math.sin(radians))],
      [{ id: "b", fromAtomId: "c", toAtomId: "n", order: "single" }]);
    object.atoms[1] = { ...object.atoms[1]!, hydrogenCount: 0 };
    const [plan] = planMoleculeAtomLabels(object);
    const [line] = bondLines(rendered(object), "b");
    const [start, end] = ends(line!);
    const length = Math.hypot(end.x - start.x, end.y - start.y);
    const half = { x: -(end.y - start.y) / length * acs.bondStrokeWidthPx / 2, y: (end.x - start.x) / length * acs.bondStrokeWidthPx / 2 };
    // Butt caps: the stroke ends in a flat edge across the bond, which sits the 1.6 pt margin (the preset's
    // stored clearance is the same) from N's own ink.
    expect(acs.bondLineCap).toBe("butt");
    const edge: [Point, Point] = [{ x: end.x + half.x, y: end.y + half.y }, { x: end.x - half.x, y: end.y - half.y }];
    expect(endGlyphGap(line!, plan!)).toBeCloseTo(gap, 3);
    // Against the glyph's ink box itself, its corners not rounded: never farther than the gap, and nearer by at most
    // what rounding a corner takes off its diagonal ((sqrt 2 - 1) of the radius). Since #655 b r13 the box's corners
    // are read from Liberation Sans, whose N stops 0.03 em under the Core14 cap height the box reaches, so its top
    // corners round by about 0.05 em (they rounded by at most 0.003 em against Arial's and Helvetica's outlines).
    const shapes = labelInkShapesOnPage(plan!);
    const distance = Math.min(...shapes.map((shape) => segmentBoxDistance(...edge, shape.box)));
    const largestRadius = Math.max(...shapes.flatMap((shape) => shape.radii ?? [0]));
    expect(largestRadius).toBeLessThan(0.06 * acs.atomLabelFontSizePx);
    expect(distance).toBeLessThanOrEqual(gap + 0.01);
    expect(distance).toBeGreaterThanOrEqual(gap - (Math.SQRT2 - 1) * largestRadius - 0.01);
  });
});

describe("label outlines", () => {
  const nitrogen = (style: MoleculeObject["style"] = {}) => molecule([
    { id: "c", element: "C", x: 200, y: 200, formalCharge: 0 },
    { id: "n", element: "N", x: 200 + bondLength, y: 200, formalCharge: 0 }
  ], [{ id: "b", fromAtomId: "c", toAtomId: "n", order: "single" }], style);
  const halos = (fragments: readonly PageSvgElementFragment[]) =>
    fragments.filter((fragment) => fragment.attrs.class === "native-atom-label-halo");

  it("draws no outline by default, on the preset's stored paper-white background", () => {
    const object = nitrogen();
    expect(object.style.atomLabelBackgroundColor).toBe("#ffffff");
    const [plan] = planMoleculeAtomLabels(object);
    expect(plan!.backgroundVisible).toBe(false);
    expect(halos(rendered(object))).toHaveLength(0);
  });

  it.each([
    ["a molecule-wide colour", { atomLabelBackgroundColor: "#fff0c2" }, "#fff0c2"],
    ["a per-atom colour", { atomLabelBackgroundColors: { n: "#ccddee" } }, "#ccddee"],
    ["a per-atom paper white", { atomLabelBackgroundColors: { n: "#ffffff" } }, "#ffffff"]
  ] as const)("keeps the outline for %s the user set", (_name, style, color) => {
    const object = nitrogen(style);
    const [plan] = planMoleculeAtomLabels(object);
    expect(plan!.backgroundVisible).toBe(true);
    const outline = halos(rendered(object));
    expect(outline).toHaveLength(plan!.layout.runs.length);
    expect(outline.every((fragment) => fragment.attrs.stroke === color)).toBe(true);
  });
});

/** Nitrobenzene at the ACS preset, turned `degrees` about (200, 200): N+ with O- and =O. */
function nitrobenzene(degrees: number): MoleculeObject {
  const points: MoleculeAtom[] = Array.from({ length: 6 }, (_, index) => {
    const angle = Math.PI + (Math.PI / 3) * index;
    return { id: `c${index}`, element: "C", x: bondLength * Math.cos(angle), y: bondLength * Math.sin(angle), formalCharge: 0 };
  });
  points.push(
    { id: "n", element: "N", x: 2 * bondLength, y: 0, formalCharge: 1 },
    { id: "o1", element: "O", x: 2.5 * bondLength, y: -bondLength * Math.sqrt(3) / 2, formalCharge: -1 },
    { id: "o2", element: "O", x: 2.5 * bondLength, y: bondLength * Math.sqrt(3) / 2, formalCharge: 0 }
  );
  const radians = (degrees * Math.PI) / 180;
  const atoms = points.map((point) => ({
    ...point,
    x: 200 + point.x * Math.cos(radians) - point.y * Math.sin(radians),
    y: 200 + point.x * Math.sin(radians) + point.y * Math.cos(radians)
  }));
  const bonds: MoleculeBond[] = [
    ...Array.from({ length: 6 }, (_, index): MoleculeBond => ({
      id: `r${index}`, fromAtomId: `c${index}`, toAtomId: `c${(index + 1) % 6}`, order: index % 2 ? "double" : "single"
    })),
    { id: "cn", fromAtomId: "c3", toAtomId: "n", order: "single" },
    { id: "no1", fromAtomId: "n", toAtomId: "o1", order: "single" },
    { id: "no2", fromAtomId: "n", toAtomId: "o2", order: "double" }
  ];
  return molecule(atoms, bonds);
}

describe("nitrobenzene at the ACS preset, turned", () => {
  it.each([0, 45, 90, 135, 180, 225, 270, 315])("at %d degrees keeps every N-O and C-N bond and covers no charge sign", (degrees) => {
    const object = nitrobenzene(degrees);
    const before = structuredClone(object);
    const fragments = rendered(object);
    const plans = planMoleculeAtomLabels(object);
    expect(plans.map((plan) => plan.label).sort()).toEqual(["N+", "O", "O-"]);
    for (const bondId of ["cn", "no1", "no2"]) {
      const lines = bondLines(fragments, bondId);
      expect(lines.length).toBeGreaterThan(0);
      for (const line of lines) expect(lineLength(line)).toBeGreaterThan(0);
    }
    const allLines = fragments.filter((fragment) => fragment.tag === "line" && String(fragment.attrs.class).includes("native-bond-line"));
    const glyphs = plans.flatMap((plan) => pageInk(plan).map((box, index) => ({ plan, box, run: plan.layout.runs[index]! })));
    const signs = glyphs.filter((glyph) => glyph.run.script === "superscript");
    expect(signs.map((sign) => sign.run.text).sort()).toEqual(["+", "-"]);
    for (const sign of signs) {
      for (const line of allLines) {
        expect(segmentBoxDistance(...ends(line), sign.box) - Number(line.attrs["stroke-width"]) / 2, `${sign.plan.label} by ${String(line.attrs["data-bond-id"])}`)
          .toBeGreaterThan(0);
      }
      for (const other of glyphs.filter((glyph) => glyph.plan !== sign.plan)) {
        expect(boxesOverlap(sign.box, other.box), `${sign.plan.label} under ${other.plan.label}`).toBe(false);
        // And at least 0.06 em clear of every other label's ink.
        expect(boxDistance(sign.box, other.box), `${sign.plan.label} by ${other.plan.label}`)
          .toBeGreaterThanOrEqual(0.06 * sign.plan.drawingStyle.atomLabelFontSizePx - 1e-9);
      }
    }
    // No outline anywhere, so no label paints over another, a bond or a sign.
    expect(fragments.some((fragment) => fragment.attrs.class === "native-atom-label-halo")).toBe(false);
    // Display only.
    expect(object).toEqual(before);
  });

  it.each([0, 45, 90, 135, 180, 225, 270, 315])("at %d degrees lays its charged labels out as the Spin 3D overlay does", (degrees) => {
    const object = nitrobenzene(degrees);
    const atomById = new Map(object.atoms.map((candidate) => [candidate.id, candidate]));
    const plans = planMoleculeAtomLabels(object);
    // The overlay's own calls: each label laid out against its projected bonds, then every sign kept clear
    // of the other labels.
    const layouts = atomLabelLayoutsClearOfNeighbourLabels(plans.map((plan) => ({
      anchor: plan.anchor,
      label: plan.label,
      drawingStyle: plan.drawingStyle,
      labelAnchor: plan.labelAnchor,
      bondDirections: atomLabelBondDirections(plan.atom, object.bonds, atomById, plan.drawingStyle, { molecule: object }),
      layout: atomLabelLayout(plan.label, plan.drawingStyle, plan.labelAnchor,
        atomLabelBondDirections(plan.atom, object.bonds, atomById, plan.drawingStyle, { molecule: object }))
    })));
    plans.forEach((plan, index) => expect(layouts[index]).toEqual(plan.layout));
  });

  // This scenario was at 225 degrees until signs kept the label's bond gap from every bond's drawn ink, own and
  // passing bonds at their real widths (#655 b, r8), then at 230 degrees until the signs were drawn at 0.75 em
  // (r12), then at 238 degrees, where the bonds alone still put the two signs on each other. Since r13 a sign blocked
  // after its letter tries the lowered place on the same side before crossing over, and a "-" is placed by its own
  // ink (lower than a "+"): at no turn, in quarter degrees, do the bonds alone bring the two signs within 0.06 em,
  // so the neighbour pass has nothing to move here. It is still exercised where it does move a sign
  // (labelSignNeighbours.test.ts, "moves signs off their neighbours in these drawings").
  it("keeps the two signs at least 0.06 em apart at every turn, the bonds alone already doing so", () => {
    for (let degrees = 0; degrees < 360; degrees += 0.25) {
      const object = nitrobenzene(degrees);
      const atomById = new Map(object.atoms.map((candidate) => [candidate.id, candidate]));
      const plans = planMoleculeAtomLabels(object);
      const nitrogen = plans.find((plan) => plan.atom.id === "n")!;
      const oxide = plans.find((plan) => plan.atom.id === "o1")!;
      const em = nitrogen.drawingStyle.atomLabelFontSizePx;
      const bondsOnly = (plan: AtomLabelPlan): AtomLabelPlan => ({ ...plan, layout: atomLabelLayout(plan.label, plan.drawingStyle,
        undefined, atomLabelBondDirections(plan.atom, object.bonds, atomById, plan.drawingStyle, { molecule: object })) });
      const signGap = (a: AtomLabelPlan, b: AtomLabelPlan) => boxDistance(pageInk(a).at(-1)!, pageInk(b).at(-1)!);
      expect(signGap(bondsOnly(nitrogen), bondsOnly(oxide)), `${degrees} degrees, bonds alone`).toBeGreaterThanOrEqual(0.06 * em);
      expect(signGap(nitrogen, oxide), `${degrees} degrees`).toBeGreaterThanOrEqual(0.06 * em);
    }
  });

  it("moves N's sign off its own N-O bond through that place where keeping it would leave that bond a hair", () => {
    // Turned 45 degrees, the N-O single bond leaves N at 15 degrees above the right: through the "+". In #655 b r14
    // the sign stayed there and the bond, clipped past it at both labels' margins, kept only its 0.15 pt hair. Since
    // r15 the sign stays over its own bond only while that bond stays clearly drawn (1 pt, or two line widths), so
    // here it goes to the lowered place after the N, as before r14, and the bond keeps its gaps from both labels: its
    // margins whole, or, where they would leave less than its floor, given way to it. At r18's floor (40% of the bond)
    // they gave way; at r27's (3 pt here) they stay whole.
    const object = nitrobenzene(45);
    const plans = planMoleculeAtomLabels(object);
    const plan = plans.find((candidate) => candidate.atom.id === "n")!;
    const oxide = plans.find((candidate) => candidate.atom.id === "o1")!;
    const ordinary = atomLabelLayout(plan.label, plan.drawingStyle);
    expect(ordinary.runs.at(-1)).toMatchObject({ text: "+", textAnchor: "start" });
    const sign = plan.layout.runs.at(-1)!;
    expect(sign).toMatchObject({ text: "+", textAnchor: "start", x: ordinary.runs.at(-1)!.x });
    expect(sign.y).toBeGreaterThan(0);
    expect(plan.layout.runs.slice(0, -1)).toEqual(ordinary.runs.slice(0, -1));
    const fragments = rendered(object);
    const [line] = bondLines(fragments, "no1");
    const [from, to] = ends(line!);
    const stroke = { bondId: "no1", x1: from.x, y1: from.y, x2: to.x, y2: to.y, width: Number(line!.attrs["stroke-width"]) };
    // Drawn 4.55 pt, well past the least a kept bond draws (two 0.6 pt lines, 1.2 pt), not the hair.
    expect(lineLength(line!)).toBeGreaterThan(Math.max(2 * acs.bondStrokeWidthPx, 4 / 3));
    expect(lineLength(line!)).toBeGreaterThan(10 * atomLabelBondMinimumVisibleLength(bondLength));
    const atFloor = Math.abs(lineLength(line!) - atomLabelBondMinimumDrawnLength(bondLength)) < 1e-3;
    expect(lineLength(line!)).toBeGreaterThanOrEqual(atomLabelBondMinimumDrawnLength(bondLength) - 1e-3);
    expect(atFloor).toBe(false);
    for (const shapes of [chargeSignShapesOnPage(plan), labelInkShapesOnPage(plan).slice(0, -1),
      chargeSignShapesOnPage(oxide), labelInkShapesOnPage(oxide).slice(0, -1)]) {
      expect(strokeShapesGap(stroke, shapes)).toBeGreaterThanOrEqual((atFloor ? acs.bondStrokeWidthPx / 2 : gap) - 1e-3);
    }
  });
});

describe("bandReachIntoBox", () => {
  const box = { x: 2, y: -1, width: 4, height: 2 };
  it("measures how far a band along a direction reaches into a box, and its margin-grown copy", () => {
    expect(bandReachIntoBox(box, { x: 1, y: 0 }, -0.5, 0.5)).toBeCloseTo(6, 9);
    expect(bandReachIntoBox(box, { x: 1, y: 0 }, -0.5, 0.5, 1)).toBeCloseTo(7, 9);
    expect(bandReachIntoBox(box, { x: 1, y: 0 }, 2, 3)).toBe(Number.NEGATIVE_INFINITY);
    // Beside the box, within the margin: the rounded corner's reach.
    expect(bandReachIntoBox(box, { x: 1, y: 0 }, 1.5, 2, 1)).toBeCloseTo(6 + Math.sqrt(1 - 0.25), 9);
    // Behind the origin.
    expect(bandReachIntoBox(box, { x: -1, y: 0 }, -0.5, 0.5)).toBeCloseTo(-2, 9);
  });
});

describe("bandReachIntoEllipse", () => {
  const box = { x: 2, y: -1.5, width: 4, height: 3 };
  /** The reach by brute force: the ellipse's outline finely sampled, each point a disc of the radius. */
  const sampled = (direction: Point, low: number, high: number, radius: number) => {
    const normal = { x: -direction.y, y: direction.x };
    let best = Number.NEGATIVE_INFINITY;
    for (let step = 0; step < 20000; step++) {
      const angle = (2 * Math.PI * step) / 20000;
      const point = { x: 4 + 2 * Math.cos(angle), y: 1.5 * Math.sin(angle) };
      const offset = point.x * normal.x + point.y * normal.y;
      const near = Math.max(-radius, low - offset);
      const far = Math.min(radius, high - offset);
      if (near > far) continue;
      const nearest = Math.min(Math.max(0, near), far);
      best = Math.max(best, point.x * direction.x + point.y * direction.y + Math.sqrt(Math.max(0, radius * radius - nearest * nearest)));
    }
    return best;
  };

  it("measures how far a band reaches into the ellipse inscribed in a box, and its margin-grown copy", () => {
    // Head on through the middle: the box's own reach.
    expect(bandReachIntoEllipse(box, { x: 1, y: 0 }, -0.5, 0.5)).toBeCloseTo(6, 9);
    expect(bandReachIntoEllipse(box, { x: 1, y: 0 }, -0.5, 0.5, 1)).toBeCloseTo(7, 9);
    // Off the middle, short of the box's corner.
    expect(bandReachIntoEllipse(box, { x: 1, y: 0 }, 1, 1.2)).toBeCloseTo(4 + 2 * Math.sqrt(1 - (1 / 1.5) ** 2), 9);
    expect(bandReachIntoEllipse(box, { x: 1, y: 0 }, 1, 1.2)).toBeLessThan(bandReachIntoBox(box, { x: 1, y: 0 }, 1, 1.2));
    expect(bandReachIntoEllipse(box, { x: 1, y: 0 }, 2, 3)).toBe(Number.NEGATIVE_INFINITY);
    for (const angle of [0, 20, 45, 60, 90, 135, 200, 290]) {
      const direction = { x: Math.cos((angle * Math.PI) / 180), y: Math.sin((angle * Math.PI) / 180) };
      for (const [low, high] of [[-0.5, 0.5], [1.2, 1.6], [-3, -2.2], [-1.8, -1.1], [2.6, 3.4]] as const) {
        for (const radius of [0, 0.4, 1.5]) {
          const exact = bandReachIntoEllipse(box, direction, low, high, radius);
          const brute = sampled(direction, low, high, radius);
          if (brute === Number.NEGATIVE_INFINITY) {
            expect(exact, `${angle} ${low} ${high} ${radius}`).toBe(Number.NEGATIVE_INFINITY);
          } else {
            // Never short of the sampled outline, and never past it by more than the sampling.
            expect(exact, `${angle} ${low} ${high} ${radius}`).toBeGreaterThanOrEqual(brute - 1e-9);
            expect(exact - brute, `${angle} ${low} ${high} ${radius}`).toBeLessThan(2e-3);
          }
          // Inside the box's reach: a bond is never cut shorter than by the box.
          expect(exact).toBeLessThanOrEqual(bandReachIntoBox(box, direction, low, high, radius) + 1e-9);
        }
      }
    }
  });
});

describe("each glyph clips bonds at its own ink", () => {
  const synthetic = ChemDraftSyntheticStylePreset.drawing;
  const shapesOf = (label: string, style: NativeDrawingStyle = synthetic) => atomLabelRunClipShapes(atomLabelLayout(label, style).runs, style)!;

  it("gives every glyph of a regular Arial/Helvetica label its ink box, a round letter's corners rounded to its outline", () => {
    // Until #655 b's last round a run was clipped at its advance box, a round glyph at the ellipse inscribed in its
    // advance's share of it. Now each glyph has its own ink box, from Liberation Sans's outline and the AFM box.
    const size = synthetic.atomLabelFontSizePx;
    for (const label of ["O", "S", "C"]) {
      const [shape] = shapesOf(label);
      expect(shapesOf(label)).toHaveLength(1);
      // Every corner rounded by most of the half-width: nearly a stadium (S's lower left by 0.196 em).
      for (const radius of shape!.radii!) expect(radius).toBeGreaterThan(0.19 * size);
    }
    // N fills its box's lower corners: no rounding to speak of. Its upper corners round by about 0.05 em, where
    // Liberation Sans's N stops under the Core14 cap height its box reaches (#655 b r13).
    const [n] = shapesOf("N");
    expect(Math.max(n!.radii![2]!, n!.radii![3]!)).toBeLessThan(0.006 * size);
    expect(Math.max(n!.radii![0]!, n!.radii![1]!)).toBeLessThan(0.06 * size);
    // Its ink is narrower than its advance: 0.076 em in from the left, 0.076 em in from the right.
    expect(n!.box.width).toBeCloseTo(0.57 * size, 6);
    expect(n!.box.x).toBeCloseTo(-0.361 * size + 0.076 * size, 6);
    // Its height is the capital's (0.718 em above the baseline, 0.35 em below the run's middle), not 0.75 em.
    expect(n!.box.y).toBeCloseTo((0.35 - 0.718) * size, 6);
    expect(n!.box.height).toBeCloseTo(0.718 * size, 6);
    // "OH": the O and the H, each its own ink, the gap between them left open.
    const oh = shapesOf("OH");
    expect(oh).toHaveLength(2);
    expect(oh[0]!.radii).toBeDefined();
    const [ohInk] = atomLabelInkBoxes({ layout: atomLabelLayout("OH", synthetic), drawingStyle: synthetic, fontFamily: synthetic.atomLabelFontFamily } as AtomLabelPlan);
    expect(oh[0]!.box.x).toBeGreaterThan(ohInk!.x);
    expect(oh[1]!.box.x + oh[1]!.box.width).toBeLessThan(ohInk!.x + ohInk!.width);
    expect(oh[0]!.box.x + oh[0]!.box.width).toBeLessThan(oh[1]!.box.x);
    expect(oh[0]!.box.width).toBeCloseTo(0.7 * size, 6);
    // "SO3": S, O and the subscript 3, each its own.
    expect(shapesOf("SO3")).toHaveLength(3);
    expect(shapesOf("Cl")).toHaveLength(2);
  });

  it("keeps the ellipse in the advance box for a bold label, whose glyph ink is not tabulated", () => {
    expect(shapesOf("O", { ...synthetic, atomLabelFontWeight: 700 }).map((shape) => shape.round)).toEqual([true]);
    expect(shapesOf("N", { ...synthetic, atomLabelFontWeight: 700 }).map((shape) => shape.round)).toEqual([false]);
  });

  it("keeps boxes for italic, monospace and handwritten labels, whose outlines an ellipse does not follow", () => {
    expect(shapesOf("O", { ...synthetic, atomLabelFontStyle: "italic" }).map((shape) => shape.round)).toEqual([false]);
    expect(shapesOf("O", { ...synthetic, atomLabelFontFamily: "Courier New, monospace" }).map((shape) => shape.round)).toEqual([false]);
    expect(shapesOf("O", { ...synthetic, atomLabelFontFamily: "'Patrick Hand', Arial, Helvetica, sans-serif" })
      .map((shape) => shape.round)).toEqual([false]);
  });

  it.each([["ACS 1996", stylePresetToObjectStyle(Acs1996StylePreset)], ["ChemDraft Synthetic", stylePresetToObjectStyle(ChemDraftSyntheticStylePreset)]] as const)(
    "at %s ends single and double bonds into N, O and S a full gap from the glyph's ink, at every angle, never shorter than at its box",
    (_, style) => {
      const drawing = { ...Acs1996StylePreset.drawing, ...style } as typeof acs;
      const length = drawing.bondLengthPx;
      for (const element of ["N", "O", "S"]) {
        for (const order of ["single", "double"] as const) {
          for (let degrees = 0; degrees < 360; degrees += 15) {
            const radians = (degrees * Math.PI) / 180;
            const object = molecule([
              { id: "c", element: "C", x: 200, y: 200, formalCharge: 0 },
              { id: "x", element, x: 200 + length * Math.cos(radians), y: 200 - length * Math.sin(radians), formalCharge: 0, hydrogenCount: 0 }
            ], [{ id: "b", fromAtomId: "c", toAtomId: "x", order }], style);
            const [plan] = planMoleculeAtomLabels(object);
            expect(plan!.label).toBe(element);
            const [shape] = labelInkShapesOnPage(plan!);
            const page = shape!.box;
            const gap = atomLabelBondGapPx(drawing, plan!.drawingStyle, drawing.atomLabelBondClearancePx);
            const unit = { x: Math.cos(radians), y: -Math.sin(radians) };
            const lines = bondLines(rendered(object), "b");
            expect(lines).toHaveLength(order === "single" ? 1 : 2);
            for (const line of lines) {
              const [first, second] = ends(line);
              const end = Math.hypot(first.x - plan!.atom.x, first.y - plan!.atom.y) < Math.hypot(second.x - plan!.atom.x, second.y - plan!.atom.y)
                ? first : second;
              const half = Number(line.attrs["stroke-width"]) / 2;
              // Butt caps: the stroke's end is a flat edge across the line; every point of it keeps the gap.
              for (const side of [-1, -0.5, 0, 0.5, 1]) {
                const edge = { x: end.x - unit.y * half * side, y: end.y + unit.x * half * side };
                expect(pointShapeGap(edge, shape!), `${element} ${order} ${degrees}`).toBeGreaterThanOrEqual(gap - 2e-3);
              }
              // Never shorter than the box would leave: the end is no nearer the C than the box's gap plane.
              const boxBand = { low: -half, high: half };
              const boxReach = bandReachIntoBox({ ...page, x: page.x - plan!.atom.x, y: page.y - plan!.atom.y },
                { x: -unit.x, y: -unit.y }, -boxBand.high, -boxBand.low, gap);
              const endReach = (plan!.atom.x - end.x) * unit.x + (plan!.atom.y - end.y) * unit.y;
              if (order === "single") expect(endReach, `${element} ${degrees}`).toBeLessThanOrEqual(boxReach + 1e-3);
            }
          }
        }
      }
    }
  );
});
