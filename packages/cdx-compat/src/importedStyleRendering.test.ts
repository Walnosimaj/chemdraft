// #655 b round 22 (review of round 21, M1): a document style taken from a CDXML or CDX file that matches no core
// preset (`imported.cdxml`) is drawn as the physical presets are. Before, layout-engine knew only the core preset
// ids, so such a file's wedges took the screen style's proportional width instead of the file's BoldWidth, and its
// double bonds the screen style's fixed inner-line inset instead of the publisher presets' geometric one.
//
// Round 23 (review of round 22, M1): such a style follows the rules of the core preset it is stated over (its base, the
// preset with its bond length, Document style when none has it). Over Document style its double bonds' inner lines
// take Document style's fixed inset, not the publisher presets' geometric one; over ACS 1996 or RSC journal the
// geometric one. Its bold bonds are resized as the base preset resizes them.
//
// Every CDXML here is written from this file's own coordinates (points). No file is read.

import { describe, expect, it } from "vitest";
import {
  Acs1996StylePreset, DocumentStylePreset, RscJournalStylePreset, cdxmlImportedStylePresetId, stylePresetToObjectStyle,
  type ChemDraftDocument, type MoleculeObject
} from "@chemdraft/chem-core";
import { nativeMoleculeBondDrawingStyle, planPageSvgRender } from "@chemdraft/layout-engine";
import { elementFragments } from "@chemdraft/layout-engine/testing";
import {
  CdxmlOpenedDocumentStylePresetId, cdxmlDocumentStyleFromNativeDrawing, cdxmlDocumentStyleHeader, openChemDraftPayload
} from "./index";

const pt = 4 / 3;

const acsRoot = 'BondLength="14.4" LineWidth="0.6" BoldWidth="2" HashSpacing="2.5" MarginWidth="1.6" BondSpacing="18" '
  + 'ChainAngle="120" LabelFont="3" LabelSize="10" LabelFace="96"';
/** ACS 1996 in every setting but the line width, just past the match tolerance (0.01 pt), so the file opens in its own style. */
const nearAcsRoot = acsRoot.replace('LineWidth="0.6"', 'LineWidth="0.611"');

type Atom = [id: string, x: number, y: number, label?: "N" | "O" | "OH"];
type Bond = [from: string, to: string, order: number, display?: string];

function cdxml(root: string, atoms: readonly Atom[], bonds: readonly Bond[]): string {
  const element = { N: 7, O: 8, OH: 8 } as const;
  const nodes = atoms.map(([id, x, y, label]) => `<n id="${id}" p="${x} ${y}"`
    + (label ? ` Element="${element[label]}" NumHydrogens="${label === "OH" ? 1 : 0}">`
      + `<t p="${x - 3.6} ${y + 3.6}" LabelJustification="Left"><s font="3" size="10" face="96">${label}</s></t></n>` : "/>")).join("\n");
  const links = bonds.map(([from, to, order, display], index) =>
    `<b id="${100 + index}" B="${from}" E="${to}" Order="${order}"${display ? ` Display="${display}"` : ""}/>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<CDXML ${root}>
<fonttable><font id="3" charset="iso-8859-1" name="Arial"/></fonttable>
<page id="1"><fragment id="2">
${nodes}
${links}
</fragment></page></CDXML>`;
}

/** A wedged 2-butanol and a benzaldehyde in one drawing, at `bond` points per bond: a wedge to a label, ring double
 *  bonds (inner lines) and an exocyclic C=O to a label. */
function picture(bond: number): { atoms: Atom[]; bonds: Bond[] } {
  const h = bond * Math.sqrt(3) / 2;
  const ring: Atom[] = [["1", 40, 40], ["2", 40 + h, 40 + bond / 2], ["3", 40 + h, 40 + 1.5 * bond], ["4", 40, 40 + 2 * bond],
    ["5", 40 - h, 40 + 1.5 * bond], ["6", 40 - h, 40 + bond / 2], ["7", 40, 40 - bond], ["8", 40 + h, 40 - 1.5 * bond, "O"]];
  const chain: Atom[] = [["11", 160, 60], ["12", 160 + h, 60 - bond / 2], ["13", 160 + 2 * h, 60], ["14", 160 + h, 60 - 1.5 * bond, "OH"]];
  return {
    atoms: [...ring, ...chain],
    bonds: [["1", "2", 2], ["2", "3", 1], ["3", "4", 2], ["4", "5", 1], ["5", "6", 2], ["6", "1", 1], ["1", "7", 1], ["7", "8", 2],
      ["11", "12", 1], ["12", "13", 1], ["12", "14", 1, "WedgeBegin"]]
  };
}

function open(contents: string): ChemDraftDocument {
  const result = openChemDraftPayload(contents);
  expect(result.document, JSON.stringify(result.warnings)).toBeDefined();
  return result.document!;
}

const moleculeOf = (document: ChemDraftDocument) =>
  document.pages[0]!.objects.find((object): object is MoleculeObject => object.type === "molecule")!;

/** The bond import made of the file's bond between `from` and `to`, by file atom order, which import keeps. */
function bondId(molecule: MoleculeObject, from: string, to: string, atoms: readonly Atom[]): string {
  const atom = (source: string) => molecule.atoms[atoms.findIndex(([id]) => id === source)]!.id;
  const [a, b] = [atom(from), atom(to)];
  return molecule.bonds.find((bond) => (bond.fromAtomId === a && bond.toAtomId === b) || (bond.fromAtomId === b && bond.toAtomId === a))!.id;
}

interface Drawn { wedgeWidth: number; innerLines: number[]; doubleGaps: number[] }

/** What the page plan draws: the wedge's broad end, and each double bond's inner (secondary) line length and its
 *  distance from the primary line. */
function drawn(document: ChemDraftDocument, bond: number, atoms: readonly Atom[]): Drawn {
  const molecule = moleculeOf(document);
  // Import keeps the file's atom order: each atom sits where the file put it, relative to the first.
  for (const [index, [, x, y]] of atoms.entries()) {
    expect(molecule.atoms[index]!.x - molecule.atoms[0]!.x).toBeCloseTo((x - atoms[0]![1]) * pt, 6);
    expect(molecule.atoms[index]!.y - molecule.atoms[0]!.y).toBeCloseTo((y - atoms[0]![2]) * pt, 6);
  }
  const fragments = planPageSvgRender(document.pages[0]!).fragments.flatMap(elementFragments);
  const wedge = fragments.find((fragment) => fragment.tag === "polygon" && fragment.attrs["data-bond-id"] === bondId(molecule, "12", "14", atoms))!;
  const points = String(wedge.attrs.points).trim().split(/\s+/).map((point) => point.split(",").map(Number) as [number, number]);
  // The broad end is the polygon's shortest side away from the tip: the two points farthest from the first.
  const [tip, ...rest] = points;
  const far = rest.sort((a, b) => Math.hypot(b[0] - tip![0], b[1] - tip![1]) - Math.hypot(a[0] - tip![0], a[1] - tip![1])).slice(0, 2);
  const wedgeWidth = Math.hypot(far[0]![0] - far[1]![0], far[0]![1] - far[1]![1]);
  const lines = (from: string, to: string) => fragments.filter((fragment) => fragment.tag === "line"
    && fragment.attrs["data-bond-id"] === bondId(molecule, from, to, atoms) && String(fragment.attrs.class ?? "").split(/\s+/).includes("native-bond-line"));
  const innerLines: number[] = [];
  const doubleGaps: number[] = [];
  for (const [from, to] of [["1", "2"], ["3", "4"], ["5", "6"], ["7", "8"]] as const) {
    const pair = lines(from, to);
    expect(pair).toHaveLength(2);
    const primary = pair.find((line) => line.attrs["data-bond-segment"] === "primary") ?? pair[0]!;
    const secondary = pair.find((line) => line !== primary)!;
    const [x1, y1, x2, y2] = ["x1", "y1", "x2", "y2"].map((key) => Number(secondary.attrs[key]));
    innerLines.push(Math.hypot(x2! - x1!, y2! - y1!) / (bond * pt));
    const [px1, py1, px2, py2] = ["x1", "y1", "x2", "y2"].map((key) => Number(primary.attrs[key]));
    const length = Math.hypot(px2! - px1!, py2! - py1!);
    doubleGaps.push(Math.abs((px2! - px1!) * (py1! - y1!) - (px1! - x1!) * (py2! - py1!)) / length);
  }
  return { wedgeWidth, innerLines, doubleGaps };
}

describe("a file's own drawing style is drawn as the physical presets are", () => {
  it("a BondLength 30 / BoldWidth 4 file draws its wedge at the stated width and its double bonds at the stated spacing", () => {
    const { atoms, bonds } = picture(30);
    const document = open(cdxml('BondLength="30" LineWidth="1" BoldWidth="4" HashSpacing="2.7" MarginWidth="2" BondSpacing="12" '
      + 'LabelFont="3" LabelSize="12"', atoms, bonds));
    expect(moleculeOf(document).style.stylePresetId).toBe(CdxmlOpenedDocumentStylePresetId);
    const { wedgeWidth, doubleGaps } = drawn(document, 30, atoms);
    expect(Math.abs(wedgeWidth - 4 * pt)).toBeLessThanOrEqual(0.05);
    // Each double bond's lines are the file's BondSpacing apart: 12 % of 30 pt.
    for (const gap of doubleGaps) expect(gap).toBeCloseTo(0.12 * 30 * pt, 2);
  });

  it("ACS 1996 settings just past the match tolerance draw wedges and inner lines within 2 % of the preset", () => {
    const { atoms, bonds } = picture(14.4);
    const acs = open(cdxml(acsRoot, atoms, bonds));
    const near = open(cdxml(nearAcsRoot, atoms, bonds));
    expect(moleculeOf(acs).style.stylePresetId).toBe(Acs1996StylePreset.id);
    // Stated over ACS 1996 (its bond length is ACS 1996's), so drawn by ACS 1996's rules.
    expect(moleculeOf(near).style.stylePresetId).toBe(cdxmlImportedStylePresetId(Acs1996StylePreset.id));
    const preset = drawn(acs, 14.4, atoms);
    const own = drawn(near, 14.4, atoms);
    expect(preset.wedgeWidth).toBeCloseTo(Acs1996StylePreset.drawing.bondBoldWidthPx, 2);
    expect(Math.abs(own.wedgeWidth / preset.wedgeWidth - 1)).toBeLessThanOrEqual(0.02);
    own.innerLines.forEach((fraction, index) => expect(Math.abs(fraction / preset.innerLines[index]! - 1)).toBeLessThanOrEqual(0.02));
    own.doubleGaps.forEach((gap, index) => expect(Math.abs(gap / preset.doubleGaps[index]! - 1)).toBeLessThanOrEqual(0.02));
  });
});

/** The root a file states for `preset`'s settings, as CDXML export writes them, with `overrides` over them. */
function presetRoot(preset: typeof DocumentStylePreset | typeof Acs1996StylePreset | typeof RscJournalStylePreset,
  overrides: Record<string, string>): string {
  const attributes = { ...cdxmlDocumentStyleHeader(cdxmlDocumentStyleFromNativeDrawing(preset.drawing)!, () => "3").attributes, ...overrides };
  return Object.entries(attributes).map(([name, value]) => `${name}="${value}"`).join(" ");
}

/** Each ring double bond's inner line, in px: the unlabelled ring's three. */
function ringInnerLinesPx(document: ChemDraftDocument, bond: number, atoms: readonly Atom[]): number[] {
  return drawn(document, bond, atoms).innerLines.slice(0, 3).map((fraction) => Number((fraction * bond * pt).toFixed(3)));
}

describe("a file's own style follows the rules of the core preset it is stated over (round 23)", () => {
  it("Document style's settings with LabelSize 12 draw benzene inner lines at Document style's length, 13.000 px", () => {
    const bond = DocumentStylePreset.drawing.bondLengthPx / pt;
    const { atoms, bonds } = picture(bond);
    const exact = open(cdxml(presetRoot(DocumentStylePreset, {}), atoms, bonds));
    const larger = open(cdxml(presetRoot(DocumentStylePreset, { LabelSize: "12" }), atoms, bonds));
    expect(moleculeOf(exact).style.stylePresetId).toBe(DocumentStylePreset.id);
    expect(moleculeOf(larger).style.stylePresetId).toBe(CdxmlOpenedDocumentStylePresetId);
    expect(moleculeOf(larger).style.stylePresetId).toBe(cdxmlImportedStylePresetId(DocumentStylePreset.id));
    // Document style's fixed inset at each end: 22 − 2 × 4.5 px. Round 22 drew the publisher presets' geometric line, 17.427 px.
    expect(ringInnerLinesPx(exact, bond, atoms)).toEqual([13, 13, 13]);
    expect(ringInnerLinesPx(larger, bond, atoms)).toEqual([13, 13, 13]);
  });

  it.each([Acs1996StylePreset, RscJournalStylePreset])("%s settings with LabelSize 12 draw its geometric inner lines", (preset) => {
    const bond = preset.drawing.bondLengthPx / pt;
    const { atoms, bonds } = picture(bond);
    const exact = open(cdxml(presetRoot(preset, {}), atoms, bonds));
    const larger = open(cdxml(presetRoot(preset, { LabelSize: "12" }), atoms, bonds));
    expect(moleculeOf(exact).style.stylePresetId).toBe(preset.id);
    expect(moleculeOf(larger).style.stylePresetId).toBe(cdxmlImportedStylePresetId(preset.id));
    expect(ringInnerLinesPx(larger, bond, atoms)).toEqual(ringInnerLinesPx(exact, bond, atoms));
    // The geometric rule, not Document style's fixed inset.
    for (const length of ringInnerLinesPx(larger, bond, atoms)) {
      expect(length).not.toBeCloseTo(preset.drawing.bondLengthPx - 2 * DocumentStylePreset.drawing.doubleBondInsetPx, 2);
    }
  });

  it.each([DocumentStylePreset, Acs1996StylePreset, RscJournalStylePreset])(
    "a bold bond in %s settings with LabelSize 12 is as wide as the preset draws it", (preset) => {
      const bond = preset.drawing.bondLengthPx / pt;
      const { atoms, bonds } = picture(bond);
      const boldBonds = bonds.map((entry): Bond => entry[0] === "11" && entry[1] === "12" ? ["11", "12", 1, "Bold"] : entry);
      const opened = moleculeOf(open(cdxml(presetRoot(preset, { LabelSize: "12" }), atoms, boldBonds)));
      expect(opened.style.stylePresetId).toBe(cdxmlImportedStylePresetId(preset.id));
      const id = bondId(opened, "11", "12", atoms);
      expect(opened.bonds.find((candidate) => candidate.id === id)!.display?.bondStyle).toBe("bold");
      const own = nativeMoleculeBondDrawingStyle(opened, id).bondBoldWidthPx;
      const core = nativeMoleculeBondDrawingStyle({ ...opened, style: stylePresetToObjectStyle(preset) }, id).bondBoldWidthPx;
      expect(own).toBe(core);
      // The core preset resizes its stored bold width to the line width and bond length; so does the file's style.
      // Round 22 kept the stored width: 3.4650 px where Document style draws 3.1185 px, 2.6667 where ACS 1996 draws
      // 2.5920, 2.1333 where RSC journal draws 2.1960.
      expect(own).not.toBe(preset.drawing.bondBoldWidthPx);
      expect(Number(own.toFixed(4))).toBe({ [DocumentStylePreset.id]: 3.1185, [Acs1996StylePreset.id]: 2.592,
        [RscJournalStylePreset.id]: 2.196 }[preset.id]);
    });
});
