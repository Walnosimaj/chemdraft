// Bonds to labels in a CLI document, drawn at the default ChemDraft Synthetic style: the bond keeps at most
// 0.2 em of the label's font clear of its ink (`atomLabelBondMarginPx`), not the preset's 6-unit margin
// (about 0.4 em), which cut bonds to labels down to stubs.

import { beforeAll, describe, expect, it } from "vitest";
import { nativeDrawingStyleFromObjectStyle } from "@chemdraft/chem-core";
import { atomLabelBondMinimumVisibleLength, planPageSvgRender, type PageSvgElementFragment } from "@chemdraft/layout-engine";
import { elementFragments } from "@chemdraft/layout-engine/testing";
import { buildSmilesDocument, depictSmiles } from "./document";

beforeAll(async () => { await depictSmiles("CCO"); });

const lineLength = (line: PageSvgElementFragment) =>
  Math.hypot(Number(line.attrs.x2) - Number(line.attrs.x1), Number(line.attrs.y2) - Number(line.attrs.y1));

describe("CLI bonds to labels at the default style", () => {
  it("keeps methanesulfonanilide's S=O double bonds and its S-N bond visibly long", async () => {
    const built = await buildSmilesDocument("CS(=O)(=O)Nc1ccccc1");
    const { molecule } = built;
    const drawingStyle = nativeDrawingStyleFromObjectStyle(molecule.style);
    expect(drawingStyle.bondMarginWidthPx).toBe(6);
    expect(drawingStyle.atomLabelFontSizePx).toBe(15);
    const page = built.document.pages.find((candidate) => candidate.objects.some((object) => object.id === molecule.id))!;
    const fragments = planPageSvgRender(page).fragments.flatMap(elementFragments);
    const element = new Map(molecule.atoms.map((atom) => [atom.id, atom.element]));
    const atomById = new Map(molecule.atoms.map((atom) => [atom.id, atom]));
    const bondLines = (bondId: string) => fragments.filter((fragment) =>
      fragment.tag === "line" && String(fragment.attrs.class).includes("native-bond-line") && fragment.attrs["data-bond-id"] === bondId);
    const between = (a: string, b: string) => molecule.bonds.filter((bond) => {
      const pair = [element.get(bond.fromAtomId), element.get(bond.toAtomId)].sort().join("-");
      return pair === [a, b].sort().join("-");
    });
    const bondLength = (bondId: string) => {
      const bond = molecule.bonds.find((candidate) => candidate.id === bondId)!;
      const from = atomById.get(bond.fromAtomId)!;
      const to = atomById.get(bond.toAtomId)!;
      return Math.hypot(to.x - from.x, to.y - from.y);
    };

    const sulfonyl = between("O", "S");
    expect(sulfonyl).toHaveLength(2);
    const doubleLengths = sulfonyl.map((bond) => bondLines(bond.id).map(lineLength));
    const [sn] = between("N", "S");
    const snLengths = bondLines(sn!.id).map(lineLength);
    console.info(JSON.stringify({
      depiction: "methanesulfonanilide, CLI default style",
      bondLength: bondLength(sulfonyl[0]!.id),
      sulfonylLineLengths: doubleLengths,
      sulfurNitrogenLength: snLengths
    }));
    // At the 6-unit margin every one of these bonds fell to its floor, 15% of the bond (4.2 of 28). At 0.2 em
    // (3 units at 15-unit labels) both lines of each S=O keep 6.76 and the S-N 6.70. What still shortens
    // them is the glyphs' own boxes, met at a corner by these 30- and 60-degree bonds.
    for (const [index, lengths] of doubleLengths.entries()) {
      expect(lengths).toHaveLength(2);
      const floor = atomLabelBondMinimumVisibleLength(bondLength(sulfonyl[index]!.id), drawingStyle);
      for (const length of lengths) {
        expect(length).toBeGreaterThan(floor * 1.5);
        expect(length).toBeGreaterThan(6.5);
      }
      expect(lengths[0]!).toBeCloseTo(lengths[1]!, 6);
    }
    expect(snLengths).toHaveLength(1);
    expect(snLengths[0]!).toBeGreaterThan(atomLabelBondMinimumVisibleLength(bondLength(sn!.id), drawingStyle) * 1.5);
  }, 20_000);
});
