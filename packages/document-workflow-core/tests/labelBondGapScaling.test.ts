// A restyled document scales every *Px style value with the page (`scalePageGeometry`, which
// `applyDocumentStyle` uses), the stored molecule-wide bond clearance included (ACS 1996 stores its 1.6 pt
// margin there). The gap a bond keeps from a label's ink must scale with it, exactly as the drawing does.

import { describe, expect, it } from "vitest";
import {
  Acs1996StylePreset, createEmptyDocument, stylePresetToObjectStyle,
  type DocumentPage, type MoleculeAtom, type MoleculeObject
} from "@chemdraft/chem-core";
import { atomLabelInkBoxes, planMoleculeAtomLabels, planPageSvgRender, scalePageGeometry } from "@chemdraft/layout-engine";
import { elementFragments } from "@chemdraft/layout-engine/testing";

type Point = { x: number; y: number };
type Box = { x: number; y: number; width: number; height: number };

const length = Acs1996StylePreset.drawing.bondLengthPx;
const atom = (id: string, element: string, x: number, y: number, extra: Partial<MoleculeAtom> = {}): MoleculeAtom =>
  ({ id, element, x, y, formalCharge: 0, ...extra });

/** Dimethylformamide and a methoxide, at ACS 1996, with a per-atom clearance between margin and cap on one O. */
function acsPage(): DocumentPage {
  const half = length * Math.sqrt(3) / 2;
  const molecule: MoleculeObject = {
    id: "m", type: "molecule", x: 0, y: 0, width: 300, height: 300, rotation: 0,
    structureFormat: "smiles", structure: "", superatoms: [], rGroups: [],
    style: { ...stylePresetToObjectStyle(Acs1996StylePreset), atomLabelBondClearances: { o2: 2.4 } },
    atoms: [
      atom("n", "N", 150, 150, { hydrogenCount: 0 }),
      atom("c1", "C", 150 - half, 150 - length / 2),
      atom("c2", "C", 150 - half, 150 + length / 2),
      atom("c3", "C", 150 + half, 150 - length / 2),
      atom("o1", "O", 150 + 2 * half, 150, { hydrogenCount: 0 }),
      atom("c4", "C", 100, 220),
      atom("o2", "O", 100 + length, 220, { formalCharge: -1, hydrogenCount: 0 })
    ],
    bonds: [
      { id: "b1", fromAtomId: "n", toAtomId: "c1", order: "single" },
      { id: "b2", fromAtomId: "n", toAtomId: "c2", order: "single" },
      { id: "b3", fromAtomId: "n", toAtomId: "c3", order: "single" },
      { id: "b4", fromAtomId: "c3", toAtomId: "o1", order: "double" },
      { id: "b5", fromAtomId: "c4", toAtomId: "o2", order: "single" }
    ]
  };
  return { ...createEmptyDocument({ now: "2026-12-18T00:00:00.000Z" }).pages[0]!, objects: [molecule] };
}

const pointBoxDistance = (point: Point, box: Box) => Math.hypot(
  Math.max(box.x - point.x, 0, point.x - box.x - box.width),
  Math.max(box.y - point.y, 0, point.y - box.y - box.height)
);

/** For every bond line end at a label: the distance from the end to the label's nearest ink box. */
function labelGaps(page: DocumentPage): Map<string, number> {
  const molecule = page.objects[0] as MoleculeObject;
  const plans = new Map(planMoleculeAtomLabels(molecule).map((plan) => [plan.atom.id, plan]));
  const lines = planPageSvgRender(page).fragments.flatMap(elementFragments).filter((fragment) =>
    fragment.tag === "line" && String(fragment.attrs.class).includes("native-bond-line"));
  const gaps = new Map<string, number>();
  lines.forEach((line, index) => {
    const bond = molecule.bonds.find((candidate) => candidate.id === line.attrs["data-bond-id"])!;
    const ends = [{ x: Number(line.attrs.x1), y: Number(line.attrs.y1) }, { x: Number(line.attrs.x2), y: Number(line.attrs.y2) }];
    for (const atomId of [bond.fromAtomId, bond.toAtomId]) {
      const plan = plans.get(atomId);
      if (!plan) continue;
      const end = ends.reduce((best, point) =>
        Math.hypot(point.x - plan.atom.x, point.y - plan.atom.y) < Math.hypot(best.x - plan.atom.x, best.y - plan.atom.y) ? point : best);
      const ink = atomLabelInkBoxes(plan).map((box) => ({ ...box, x: plan.anchor.x + box.x, y: plan.anchor.y + box.y }));
      gaps.set(`${bond.id}#${index}@${atomId}`, Math.min(...ink.map((box) => pointBoxDistance(end, box))));
    }
  });
  return gaps;
}

describe("bond-to-label gaps in a rescaled document", () => {
  it.each([1.5, 0.6])("scale with the page at %s, the stored molecule-wide clearance and per-atom clearances included", (scale) => {
    const page = acsPage();
    const scaled = scalePageGeometry(page, scale);
    const scaledStyle = (scaled.objects[0] as MoleculeObject).style;
    // The page-scaling path scales the stored clearance and the per-atom map with everything else.
    expect(Acs1996StylePreset.drawing.atomLabelBondClearancePx).toBe(Acs1996StylePreset.drawing.bondMarginWidthPx);
    expect(scaledStyle.atomLabelBondClearancePx).toBeCloseTo(Acs1996StylePreset.drawing.atomLabelBondClearancePx * scale, 9);
    expect(scaledStyle.bondMarginWidthPx).toBeCloseTo(Acs1996StylePreset.drawing.bondMarginWidthPx * scale, 9);
    expect(scaledStyle.atomLabelBondClearances).toEqual({ o2: 2.4 * scale });

    const before = labelGaps(page);
    const after = labelGaps(scaled);
    // N's three bonds, both lines of the C=O, and the C-O-.
    expect([...before.keys()]).toHaveLength(6);
    expect([...after.keys()]).toEqual([...before.keys()]);
    for (const [key, gap] of before) {
      // Every end clear of the label's run box. The C=O's second line is clipped a margin from the O's own ink (its
      // ink box, corners rounded to its outline, #655 b round 12; before, the oval in its advance box), which sits
      // inside the run's box, so it ends nearer that box (about 0.056 units at ACS 1996's 1.6 pt margin, the nearest
      // of the six; it was 0.35 at the oval, and 0.13 until #655 b r13 read the O's corners from Liberation Sans,
      // which round by 0.349 em, not 0.34: the line still ends its margin from the O's ink).
      expect(gap, key).toBeGreaterThan(0.04);
      expect(after.get(key)!, key).toBeCloseTo(gap * scale, 3);
    }
  });
});
