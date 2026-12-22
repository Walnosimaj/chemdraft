import { describe, expect, it } from "vitest";
import { applyPatch, createEmptyDocument, type ChemDraftDocument, type MoleculeBond, type MoleculeObject } from "@chemdraft/chem-core";
import { readCdx, type CdxElement } from "./cdxBinary";
import { exportDocumentToCdx, exportDocumentToCdxml, importCdx, openChemDraftPayload, type ChemDraftOpenResult } from "./index";

type BondStyle = NonNullable<MoleculeBond["display"]>["bondStyle"];

/** Propene's C=C as CDXML, with `attributes` on the double bond. */
function cdxml(attributes: string, order = "2"): string {
  return `<CDXML><page id="p"><fragment id="m">
    <n id="a" p="0 0"/><n id="b" p="30 0"/><n id="c" p="45 26"/>
    <b id="ab" B="a" E="b" Order="${order}" ${attributes}/>
    <b id="bc" B="b" E="c" Order="1"/>
  </fragment></page></CDXML>`;
}

const moleculeOf = (opened: ChemDraftOpenResult) =>
  opened.document!.pages[0]!.objects.find((object): object is MoleculeObject => object.type === "molecule")!;
const bondWarnings = (opened: ChemDraftOpenResult) => opened.warnings.filter(warning =>
  warning.code === "cdxml.bond_stereo_attribute_unsupported" || warning.code === "cdxml.bond_display_unsupported");

function nativeDocument(bondStyle: BondStyle, side: "left" | "right" | "center" = "right"): ChemDraftDocument {
  const object: MoleculeObject = {
    id: "m", type: "molecule", x: 0, y: 0, width: 80, height: 40, rotation: 0, style: {},
    structureFormat: "unknown", structure: "", superatoms: [], rGroups: [],
    atoms: [
      { id: "a", element: "C", x: 100, y: 100, formalCharge: 0 },
      { id: "b", element: "C", x: 130, y: 100, formalCharge: 0 },
      { id: "c", element: "C", x: 145, y: 126, formalCharge: 0 }
    ],
    bonds: [
      { id: "ab", fromAtomId: "a", toAtomId: "b", order: "double", display: { doubleBondSide: side, ...(bondStyle ? { bondStyle } : {}) } },
      { id: "bc", fromAtomId: "b", toAtomId: "c", order: "single" }
    ]
  };
  return applyPatch(createEmptyDocument(), { op: "addObject", pageId: "page_001", object });
}

describe("CDXML Display2 on a double bond", () => {
  it.each([["no Display", 'Display2="Dash"'], ["Display=\"Solid\"", 'Display="Solid" Display2="Dash"']])(
    "reads Display2=\"Dash\" with %s as one dashed line, without a warning", (_name, attributes) => {
      const opened = openChemDraftPayload(cdxml(attributes));
      const bond = moleculeOf(opened).bonds[0]!;
      expect(bond).toMatchObject({ order: "double", display: { bondStyle: "dashed-second-line" } });
      expect(bond).not.toHaveProperty("stereo");
      expect(bondWarnings(opened)).toEqual([]);
    });

  it("reads Display=\"Dash\" with Display2=\"Dash\" as both lines dashed, without a warning", () => {
    const opened = openChemDraftPayload(cdxml('Display="Dash" Display2="Dash"'));
    expect(moleculeOf(opened).bonds[0]).toMatchObject({ order: "double", display: { bondStyle: "dashed" } });
    expect(bondWarnings(opened)).toEqual([]);
  });

  it("keeps today's reading of Display=\"Dash\" alone", () => {
    const opened = openChemDraftPayload(cdxml('Display="Dash"'));
    expect(moleculeOf(opened).bonds[0]).toMatchObject({ order: "double", display: { bondStyle: "dashed" } });
    expect(bondWarnings(opened)).toEqual([]);
  });

  it("keeps Display=\"Wavy\" as E/Z unspecified and still warns about its Display2", () => {
    const opened = openChemDraftPayload(cdxml('Display="Wavy" Display2="Dash"'));
    const bond = moleculeOf(opened).bonds[0]!;
    expect(bond.stereo).toBe("either");
    expect(bond.display?.bondStyle).toBeUndefined();
    expect(bondWarnings(opened)).toEqual([expect.objectContaining({
      code: "cdxml.bond_stereo_attribute_unsupported",
      message: expect.stringContaining('attribute Display2="Dash" with Display="Wavy" is not mapped')
    })]);
  });

  it.each([
    ['Display="Bold" Display2="Dash"', "bold", 'Display2="Dash" with Display="Bold"'],
    ['Display2="Hash"', undefined, 'Display2="Hash" is not mapped'],
    ['Display="Dash" Display2="Bold"', "dashed", 'Display2="Bold" with Display="Dash"']
  ] as const)("warns as before for %s", (attributes, bondStyle, message) => {
    const opened = openChemDraftPayload(cdxml(attributes));
    expect(moleculeOf(opened).bonds[0]!.display?.bondStyle).toBe(bondStyle);
    expect(bondWarnings(opened)).toEqual([expect.objectContaining({
      code: "cdxml.bond_stereo_attribute_unsupported", bondIds: [expect.any(String)], message: expect.stringContaining(message)
    })]);
  });

  it("leaves Display2 on a single bond as it was", () => {
    const opened = openChemDraftPayload(cdxml('Display2="Dash"', "1"));
    const bond = moleculeOf(opened).bonds[0]!;
    expect(bond.order).toBe("single");
    expect(bond.display?.bondStyle).toBeUndefined();
    expect(bondWarnings(opened)).toEqual([]);
  });
});

describe("writing a double bond with one dashed line", () => {
  const bondElement = (contents: string) => contents.match(/<b [^>]*B="[^"]*"[^>]*Order="2"[^>]*\/>/)![0];

  it("writes Display2=\"Dash\" with no Display, and reads it back from the visible CDXML", () => {
    const exported = exportDocumentToCdxml(nativeDocument("dashed-second-line"), { embedNativePayload: false });
    const element = bondElement(exported.contents);
    expect(element).toContain('Display2="Dash"');
    expect(element).not.toMatch(/\sDisplay="/);
    expect(element).toContain('DoublePosition="Right"');
    const reopened = openChemDraftPayload(exported.contents);
    expect(moleculeOf(reopened).bonds[0]).toMatchObject({ order: "double",
      display: { bondStyle: "dashed-second-line", doubleBondSide: "right" } });
    expect(bondWarnings(reopened)).toEqual([]);
  });

  it.each([["dashed-second-line"], ["dashed"], ["bold"], [undefined]] as const)(
    "round-trips %s through visible CDXML and through the embedded payload", bondStyle => {
      for (const embedNativePayload of [false, true]) {
        const exported = exportDocumentToCdxml(nativeDocument(bondStyle), { embedNativePayload });
        const bond = moleculeOf(openChemDraftPayload(exported.contents)).bonds.find(candidate => candidate.order === "double")!;
        expect(bond.display?.bondStyle).toBe(bondStyle);
      }
      if (bondStyle !== "dashed-second-line") {
        expect(bondElement(exportDocumentToCdxml(nativeDocument(bondStyle), { embedNativePayload: false }).contents))
          .not.toContain("Display2");
      }
    });

  it("round-trips through binary CDX as the Display2 property, without the native payload", () => {
    const elements = (node: CdxElement): CdxElement[] => [node, ...node.kids.flatMap(elements)];
    for (const side of ["left", "right", "center"] as const) {
      const bytes = exportDocumentToCdx(nativeDocument("dashed-second-line", side)).bytes;
      const doubles = elements(readCdx(bytes)).filter(element => element.name === "b" && element.attrs.Order === "2");
      expect(doubles.map(element => [element.attrs.Display2, element.attrs.Display])).toEqual([["Dash", undefined]]);
      const opened = importCdx(bytes);
      const bond = moleculeOf(opened).bonds.find(candidate => candidate.order === "double")!;
      expect(bond.display).toMatchObject({ bondStyle: "dashed-second-line", doubleBondSide: side });
      expect(bondWarnings(opened)).toEqual([]);
    }
  });
});
