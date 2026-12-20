// #655 b: a bond ends a margin before a label's letters, and an imported file's MarginWidth is that margin.
// The gap a bond end keeps from a label is the larger of the bond margin and the label's bond clearance, each
// capped at 0.2 em (`atomLabelBondGapPx`). CDXML import used to leave the base style in force (margin 6, clearance
// 7), so a file drawn with MarginWidth 1 or 1.6 pt opened with about 2 pt of gap; it now sets both to the file's
// margin. A rotated nitrobenzene's labels, placed by their text position and LabelJustification, used to open
// off their atoms (the text position read as the letter's centre), so the N-O bond ends reached into the letters.
//
// The CDXML is written here from the reporter's atom and label coordinates (points); no file is read. Each file
// opens through the app's own open path (`openNativeDocument`), and every gap is measured from layout-engine's
// plan: each drawn bond line's end against its label's letter shapes (`bondEndLabelInkGaps`).

import { describe, expect, it } from "vitest";
import { serializeDocument, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import { atomLabelBondGapPx, atomLabelBondMinimumVisibleLength, planMoleculeAtomLabels } from "@chemdraft/layout-engine";
import { bondEndLabelInkGaps, bondLineRoomBetweenLabels, plannedBondStrokes } from "@chemdraft/layout-engine/testing";
import { createNativeSavePayload, openNativeDocument } from "./documentWorkflow";

const pt = 4 / 3;

interface FileAtom { id: string; p: [number, number]; element?: number; charge?: number; hydrogens: number; label?: string; t?: [number, number] }

/** A one-fragment CDXML page at 14.4 pt bonds and 10 pt Arial labels, each label given only a text position and
 * LabelJustification="Left" (no BoundingBox), as the reporter's files are. */
function cdxml(atoms: readonly FileAtom[], bonds: readonly [string, string, number][], marginWidth?: string): string {
  const nodes = atoms.map((atom) => `<n id="${atom.id}" p="${atom.p.join(" ")}"`
    + (atom.element ? ` Element="${atom.element}"` : "") + (atom.charge ? ` Charge="${atom.charge}"` : "")
    + ` NumHydrogens="${atom.hydrogens}">`
    + (atom.label ? `<t p="${atom.t!.join(" ")}" LabelJustification="Left"><s font="3" size="10" face="96">${atom.label}</s></t>` : "")
    + "</n>").join("\n");
  const links = bonds.map(([from, to, order], index) => `<b id="${100 + index}" B="${from}" E="${to}" Order="${order}"/>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<CDXML BondLength="14.4" LabelFont="3" LabelSize="10" LabelFace="96"${marginWidth === undefined ? "" : ` MarginWidth="${marginWidth}"`}>
<fonttable><font id="3" charset="iso-8859-1" name="Arial"/></fonttable>
<page id="1"><fragment id="2">
${nodes}
${links}
</fragment></page></CDXML>`;
}

const nitroBonds: [string, string, number][] = [
  ["3", "4", 1], ["3", "8", 2], ["4", "5", 2], ["5", "6", 1], ["6", "7", 2], ["7", "8", 1], ["8", "9", 1], ["9", "10", 2], ["9", "11", 1]
];

/** The nitrobenzene at ideal angles (c-ideal-flat). */
const flatAtoms: FileAtom[] = [
  { id: "3", p: [47.2, 27.529], hydrogens: 1 }, { id: "4", p: [32.8, 27.529], hydrogens: 1 },
  { id: "5", p: [25.6, 40], hydrogens: 1 }, { id: "6", p: [32.8, 52.471], hydrogens: 1 },
  { id: "7", p: [47.2, 52.471], hydrogens: 1 }, { id: "8", p: [54.4, 40], hydrogens: 0 },
  { id: "9", p: [68.8, 40], element: 7, charge: 1, hydrogens: 0, label: "N", t: [65.2, 43.6] },
  { id: "10", p: [76, 52.47], element: 8, hydrogens: 0, label: "O", t: [72.4, 56.07] },
  { id: "11", p: [76, 27.53], element: 8, charge: -1, hydrogens: 0, label: "O", t: [72.4, 31.13] }
];

/** The rotated nitrobenzene, a 3D model's projection (a-export). */
const rotatedAtoms: FileAtom[] = [
  { id: "3", p: [40.9691, 19.7124], hydrogens: 1 }, { id: "4", p: [26.6534, 18], hydrogens: 1 },
  { id: "5", p: [18, 29.4638], hydrogens: 1 }, { id: "6", p: [23.5766, 42.66], hydrogens: 1 },
  { id: "7", p: [37.8405, 44.4909], hydrogens: 1 }, { id: "8", p: [46.5067, 32.9984], hydrogens: 0 },
  { id: "9", p: [61.5215, 34.8601], element: 7, charge: 1, hydrogens: 0, label: "N", t: [57.9115, 38.4401] },
  { id: "10", p: [65.9852, 46.7311], element: 8, hydrogens: 0, label: "O", t: [62.0952, 50.3111] },
  { id: "11", p: [68.8673, 24.4273], element: 8, charge: -1, hydrogens: 0, label: "O", t: [64.9773, 28.0073] }
];

function opened(contents: string): ChemDraftDocument {
  const result = openNativeDocument(contents);
  expect(result.document, JSON.stringify(result.warnings)).toBeDefined();
  return result.document!;
}

function moleculeOf(document: ChemDraftDocument): MoleculeObject {
  return document.pages[0]!.objects.find((object): object is MoleculeObject => object.type === "molecule")!;
}

const labelled = (molecule: MoleculeObject) => new Set(molecule.atoms.filter((atom) => atom.element !== "C").map((atom) => atom.id));

/** Every bond line's end at a label, its gap to the label's letters in points (negative inside a letter), and
 * whether the bond's other atom is labelled too. */
function gapsPt(molecule: MoleculeObject): { end: string; bondId: string; gap: number; betweenLabels: boolean }[] {
  const labels = labelled(molecule);
  return bondEndLabelInkGaps(molecule).map(({ bondId, atomId, gap }) => {
    const bond = molecule.bonds.find((candidate) => candidate.id === bondId)!;
    return { end: `${bondId}@${atomId}`, bondId, gap: gap / pt, betweenLabels: labels.has(bond.fromAtomId) && labels.has(bond.toAtomId) };
  });
}

/** The 0.2 em cap of the base style's 15 px label font, in points: the gap the base style's clearance 7 keeps. */
const baseCapPt = (0.2 * 15) / pt;

describe("an imported MarginWidth is the gap between bond ends and label letters (#655 b)", () => {
  it.each([["1", 1], ["1.6", 1.6]] as const)("MarginWidth=\"%s\" opens as the margin and the clearance, and bonds end that far from the letters", (marginWidth, marginPt) => {
    const molecule = moleculeOf(opened(cdxml(flatAtoms, nitroBonds, marginWidth)));
    expect(molecule.style.bondMarginWidthPx).toBeCloseTo(marginPt * pt, 4);
    expect(molecule.style.atomLabelBondClearancePx).toBeCloseTo(marginPt * pt, 4);
    // Nothing else of the style changes.
    expect(Object.keys(molecule.style).sort()).toEqual(["atomLabelBondClearancePx", "bondMarginWidthPx"]);
    for (const plan of planMoleculeAtomLabels(molecule).filter((candidate) => labelled(molecule).has(candidate.atom.id))) {
      expect(atomLabelBondGapPx(plan.drawingStyle, plan.drawingStyle, molecule.style.atomLabelBondClearancePx as number) / pt).toBeCloseTo(marginPt, 4);
    }
    const gaps = gapsPt(molecule);
    // The C-N bond ends the margin from the N (it measured 2.25 pt, the base style's 0.2 em, before).
    const toCarbon = gaps.filter((end) => !end.betweenLabels);
    expect(toCarbon.length).toBeGreaterThan(0);
    for (const { end, gap } of toCarbon) {
      expect(Math.abs(gap - marginPt), `${end}: ${gap} pt`).toBeLessThanOrEqual(0.1);
      expect(Math.abs(gap - baseCapPt), end).toBeGreaterThan(0.5);
    }
    // An N-O bond runs between two labels with less room than two margins and the least a bond keeps drawn, so
    // layout-engine's bond-end rule draws that least length centred between the letters, and its ends keep clear
    // of the ink by what is left over; none reaches into a letter.
    const strokes = plannedBondStrokes(molecule);
    for (const { end, bondId, gap } of gaps.filter((candidate) => candidate.betweenLabels)) {
      expect(gap, end).toBeGreaterThanOrEqual(0);
      const minimum = atomLabelBondMinimumVisibleLength(14.4 * pt, planMoleculeAtomLabels(molecule)[0]!.drawingStyle);
      for (const stroke of strokes.filter((candidate) => candidate.bondId === bondId)) {
        expect(Math.hypot(stroke.x2 - stroke.x1, stroke.y2 - stroke.y1), end).toBeGreaterThanOrEqual(minimum - 1e-6);
      }
    }
  });

  it("with no MarginWidth the base style stays in force, and the C-N bond keeps its 0.2 em gap", () => {
    const molecule = moleculeOf(opened(cdxml(flatAtoms, nitroBonds)));
    expect(molecule.style.bondMarginWidthPx).toBeUndefined();
    expect(molecule.style.atomLabelBondClearancePx).toBeUndefined();
    for (const { end, gap } of gapsPt(molecule).filter((candidate) => !candidate.betweenLabels)) expect(gap, end).toBeCloseTo(baseCapPt, 6);
  });

  it("an unusable MarginWidth is reported and not imported", () => {
    const result = openNativeDocument(cdxml(flatAtoms, nitroBonds, "-3"));
    expect(moleculeOf(result.document!).style.bondMarginWidthPx).toBeUndefined();
    expect(result.warnings.map((warning) => warning.code)).toContain("cdxml.margin_width_invalid");
  });
});

describe("a CDXML label placed by its text position and LabelJustification opens centred on its atom (#655 b)", () => {
  it.each([["the flat nitrobenzene", flatAtoms, 0.5], ["the rotated nitrobenzene", rotatedAtoms, 0.01]] as const)(
    "%s", (_name, atoms, within) => {
      const molecule = moleculeOf(opened(cdxml(atoms, nitroBonds)));
      const labels = molecule.atoms.filter((atom) => labelled(molecule).has(atom.id));
      expect(labels).toHaveLength(3);
      // Each text position is its letter's left baseline end: half the letter's advance left of the atom and
      // half its cap height below it. (The flat file rounds its O positions to 0.1 pt.) The label opens with its
      // letter where the file draws it: its origin is the line the renderer centres a run on, 0.35 em above the
      // baseline (#655 b round 12; it was half the cap height, 0.358 em), so 0.08 pt below the atom.
      for (const atom of labels) expect(Math.hypot(atom.labelOffset!.x, atom.labelOffset!.y - 0.08 * pt), atom.id).toBeLessThan(within);
    });

  it("in the rotated nitrobenzene no bond end reaches into a letter at the file's 10 pt label size", () => {
    const molecule = moleculeOf(opened(cdxml(rotatedAtoms, nitroBonds)));
    molecule.style = { ...molecule.style, atomLabelFontSizePx: 10 * pt };
    const gaps = gapsPt(molecule);
    expect(gaps.length).toBe(7);
    for (const { end, gap } of gaps) expect(gap, end).toBeGreaterThan(0.25);
  });

  it("in the rotated nitrobenzene at the base style's 15 px labels, a bond end reaches a letter only where the letters leave less than the least a bond keeps drawn", () => {
    // The N-O bonds are a 3D model's projection, 12.7 pt long: at 15 px the letters leave 3.3 to 3.9 px between
    // them. Layout-engine used to keep 4 px of such a bond drawn, its ends pushed into the letters; since #655 b
    // round 12 the line shrinks to a 0.2 px hair and both ends keep clear, so an end could reach a letter only
    // where the letters leave less than that hair.
    const molecule = moleculeOf(opened(cdxml(rotatedAtoms, nitroBonds)));
    const strokes = plannedBondStrokes(molecule);
    const minimum = atomLabelBondMinimumVisibleLength(14.4 * pt, planMoleculeAtomLabels(molecule)[0]!.drawingStyle);
    for (const { end, bondId, gap } of gapsPt(molecule)) {
      if (gap >= 0) continue;
      expect(gap, end).toBeGreaterThan(-0.25);
      expect(strokes.filter((stroke) => stroke.bondId === bondId).some((stroke) => bondLineRoomBetweenLabels(molecule, stroke) < minimum), end).toBe(true);
    }
  });
});

describe("an older drawing storing the base style's clearance 7", () => {
  it("opens with the 0.2 em gap, and open and save keep the stored clearance", () => {
    const source = opened(cdxml(flatAtoms, nitroBonds));
    moleculeOf(source).style = { bondMarginWidthPx: 6, atomLabelBondClearancePx: 7 };
    const json = serializeDocument(source);
    const reopened = moleculeOf(opened(json));
    expect(reopened.style).toEqual({ bondMarginWidthPx: 6, atomLabelBondClearancePx: 7 });
    for (const { end, gap } of gapsPt(reopened).filter((candidate) => !candidate.betweenLabels)) expect(gap, end).toBeCloseTo(baseCapPt, 6);
    const saved = createNativeSavePayload(opened(json));
    const resaved = moleculeOf(opened(saved.contents));
    expect(resaved.style).toEqual({ bondMarginWidthPx: 6, atomLabelBondClearancePx: 7 });
    for (const { end, gap } of gapsPt(resaved).filter((candidate) => !candidate.betweenLabels)) expect(gap, end).toBeCloseTo(baseCapPt, 6);
  });
});
