// #655 b, review of r10: a CDXML MarginWidth="0" opens to a molecule whose bonds keep no gap from a label, and
// a charge sign still keeps off such a bond's band; and the CDXML export writes a molecule's bond margin as its
// fragment's MarginWidth, whether it came from an opened file or from a style preset.

import { describe, expect, it } from "vitest";
import { Acs1996StylePreset, stylePresetToObjectStyle, type MoleculeObject } from "@chemdraft/chem-core";
import { atomLabelBondDirections, planMoleculeAtomLabels, type LayoutBounds } from "@chemdraft/layout-engine";
import { chargeSignGlyphInk } from "@chemdraft/layout-engine/testing";
import { cdxmlMarginWidthFromMoleculeStyle } from "./documentStyle";
import { exportDocumentToCdxml, openChemDraftPayload } from "./index";

const pt = 4 / 3;

const openMolecule = (contents: string): MoleculeObject => {
  const opened = openChemDraftPayload(contents);
  expect(opened.document, JSON.stringify(opened.warnings)).toBeDefined();
  return opened.document!.pages[0]!.objects.find((object): object is MoleculeObject => object.type === "molecule")!;
};

/** An O- bonded to a C, the O at (24.4, 10) pt, with a C-C bond from (`passFrom`) to (`passTo`) pt when given. */
const oxide = (rootAttributes: string, pass?: { y: number }) => `<CDXML${rootAttributes}><page id="1"><fragment id="2">
<n id="3" p="10 10"/><n id="4" p="24.4 10" Element="8" Charge="-1" NumHydrogens="0"/><b id="5" B="3" E="4"/>${pass ? `
<n id="6" p="4.4 ${pass.y}"/><n id="7" p="44.4 ${pass.y}"/><b id="8" B="6" E="7"/>` : ""}
</fragment></page></CDXML>`;

const oxygenPlan = (molecule: MoleculeObject) => {
  const oxygen = molecule.atoms.find((atom) => atom.element === "O")!;
  return planMoleculeAtomLabels(molecule).find((plan) => plan.atom.id === oxygen.id)!;
};

/** The sign's glyph ink, relative to its label's anchor: what bonds keep their gap from (#655 b r14). */
const signInk = (plan: ReturnType<typeof oxygenPlan>): LayoutBounds => chargeSignGlyphInk(plan.layout, plan.drawingStyle);

describe("CDXML MarginWidth=\"0\": a charge sign keeps off a bond with no gap", () => {
  it("opens with a margin of 0, and moves the sign off a bond through its ordinary place", () => {
    const alone = openMolecule(oxide(` MarginWidth="0"`));
    expect(alone.style).toEqual({ bondMarginWidthPx: 0, atomLabelBondClearancePx: 0 });
    const alonePlan = oxygenPlan(alone);
    expect(alonePlan.label).toBe("O-");
    const ordinary = signInk(alonePlan);
    // Through the middle of the sign's ordinary ink, relative to the O at y = 10 pt.
    const passY = 10 + (ordinary.y + ordinary.height / 2) / pt;
    const crossed = openMolecule(oxide(` MarginWidth="0"`, { y: passY }));
    const plan = oxygenPlan(crossed);
    const oxygen = crossed.atoms.find((atom) => atom.element === "O")!;
    const passing = atomLabelBondDirections(oxygen, crossed.bonds, new Map(crossed.atoms.map((atom) => [atom.id, atom])),
      plan.drawingStyle, { molecule: crossed }).find((direction) => direction.passing)!;
    expect(passing.gapPx).toBe(0);
    expect(plan.layout.runs.at(-1)).not.toEqual(alonePlan.layout.runs.at(-1));
    const moved = signInk(plan);
    const bandY = (passY - 10) * pt;
    const meets = moved.y < bandY + passing.halfWidth - 1e-9 && moved.y + moved.height > bandY - passing.halfWidth + 1e-9;
    expect(meets).toBe(false);
  });
});

describe("CDXML export of MarginWidth", () => {
  const hydroxy = (rootAttributes: string) => `<CDXML${rootAttributes}><page id="1"><fragment id="2">
<n id="3" p="10 10"/><n id="4" p="24.4 10" Element="8" NumHydrogens="1"/><b id="5" B="3" E="4"/>
</fragment></page></CDXML>`;

  it.each(["0", "0.75", "1.6", "2"])("an opened MarginWidth=\"%s\" goes back on the fragment and reopens the same", (width) => {
    const opened = openMolecule(hydroxy(` MarginWidth="${width}"`));
    const exported = exportDocumentToCdxml(openChemDraftPayload(hydroxy(` MarginWidth="${width}"`)).document!, { embedNativePayload: false }).contents;
    expect(exported).toMatch(new RegExp(`<fragment [^>]*MarginWidth="${width.replace(".", "\\.")}"`));
    const reopened = openMolecule(exported);
    expect(reopened.style).toEqual(opened.style);
    expect(cdxmlMarginWidthFromMoleculeStyle(reopened.style)).toBe(width);
  });

  it("writes a preset's stored margin (ACS 1996, 1.6 pt) as the fragment's MarginWidth", () => {
    const presetStyle = stylePresetToObjectStyle(Acs1996StylePreset);
    expect(cdxmlMarginWidthFromMoleculeStyle(presetStyle)).toBe("1.6");
    const document = openChemDraftPayload(hydroxy("")).document!;
    const molecule = document.pages[0]!.objects.find((object): object is MoleculeObject => object.type === "molecule")!;
    molecule.style = presetStyle;
    const exported = exportDocumentToCdxml(document, { embedNativePayload: false }).contents;
    expect(exported).toMatch(/<fragment [^>]*MarginWidth="1\.6"/);
    expect(openMolecule(exported).style.bondMarginWidthPx).toBeCloseTo(Acs1996StylePreset.drawing.bondMarginWidthPx, 4);
  });

  it("writes none for a style without a usable margin", () => {
    expect(cdxmlMarginWidthFromMoleculeStyle({})).toBeUndefined();
    expect(cdxmlMarginWidthFromMoleculeStyle({ bondMarginWidthPx: Number.NaN })).toBeUndefined();
    expect(cdxmlMarginWidthFromMoleculeStyle({ bondMarginWidthPx: -1 })).toBeUndefined();
    expect(cdxmlMarginWidthFromMoleculeStyle({ bondMarginWidthPx: 100 * pt })).toBeUndefined();
  });
});
