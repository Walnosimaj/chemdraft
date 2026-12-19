import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createCustomPageLayout,
  createEmptyDocument,
  type ChemDraftDocument,
  type GraphicObject,
  type MoleculeObject
} from "@chemdraft/chem-core";
import { nativeSingleBondGraphSmiles } from "../../document-workflow-core/src/index";
import { resetRdkitForTesting } from "../../rdkit-adapter/src/conformer";
import { computeStructureIdentifiers } from "../../rdkit-adapter/src/identifiers";
import { installRealRdkitModuleLoader } from "../../rdkit-adapter/src/testing";
import { cdxElementFromOrderedTree, cdxElementToCdxml, readCdx, writeCdx, type CdxElement } from "./cdxBinary";
import { parseCdxml } from "./cdxmlXml";
import { exportDocumentToCdx, exportDocumentToCdxml, openChemDraftPayload } from "./index";
import { fitPageSetup } from "./pageSetup";

beforeAll(() => installRealRdkitModuleLoader());
afterAll(() => resetRdkitForTesting());

type Opened = ReturnType<typeof openChemDraftPayload>;
const plain = { embedNativePayload: false };
const page = (body: string) => `<CDXML><page id="1"><fragment id="2">${body}</fragment></page></CDXML>`;
const tree = (xml: string) => cdxElementFromOrderedTree(parseCdxml(xml));

function moleculeOf(result: Opened | { document?: ChemDraftDocument }): MoleculeObject {
  const molecule = result.document?.pages[0]?.objects.find((object): object is MoleculeObject => object.type === "molecule");
  if (!molecule) throw new Error("Expected a molecule");
  return molecule;
}

async function chemistry(result: Opened | { document?: ChemDraftDocument }) {
  const molecule = moleculeOf(result);
  const input = nativeSingleBondGraphSmiles(molecule.atoms, molecule.bonds);
  const identifiers = await computeStructureIdentifiers(input);
  if (!identifiers?.smiles) throw new Error(`RDKit could not canonicalize ${input}`);
  return {
    smiles: identifiers.smiles,
    atomCount: molecule.atoms.length,
    bondCount: molecule.bonds.length,
    atoms: molecule.atoms.map(atom => ({
      element: atom.element,
      isotope: atom.isotope ?? null,
      formalCharge: atom.formalCharge,
      labelLiteral: atom.labelLiteral === true
    })).sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right))),
    bonds: molecule.bonds.map(bond => bond.order).sort(),
    superatoms: (molecule.superatoms ?? []).map(group => group.label).sort()
  };
}

function nodes(root: CdxElement): CdxElement[] {
  return [...(root.name === "n" ? [root] : []), ...root.kids.flatMap(nodes)];
}

function graphics(root: CdxElement): CdxElement[] {
  return [...(root.name === "graphic" ? [root] : []), ...root.kids.flatMap(graphics)];
}

function textOf(element: CdxElement): string {
  return element.text + element.kids.map(textOf).join("");
}

function abbreviationWrapper(root: CdxElement): CdxElement {
  const wrapper = nodes(root).find(node => node.kids.some(kid => kid.name === "fragment"));
  if (!wrapper) throw new Error("Expected an abbreviation wrapper");
  return wrapper;
}

function ownLabel(node: CdxElement): string | undefined {
  const label = node.kids.find(kid => kid.name === "t");
  return label ? textOf(label) : undefined;
}

function abbreviationSource(label?: string, nodeType = "Nickname", element = "1x"): string {
  return page(`
    <n id="8" p="0 0" NodeType="${nodeType}" Element="${element}">${label === undefined ? "" : `<t><s>${label}</s></t>`}<fragment id="18">
      <n id="10" p="0 0" Element="8"/>
      <n id="11" p="-10 0" NodeType="ExternalConnectionPoint"/><b id="12" B="11" E="10" Order="1"/>
      <n id="9" p="10 0" Element="6"/><b id="13" B="10" E="9" Order="1"/>
    </fragment></n>
    <n id="3" p="30 0" Element="17"/><b id="4" B="8" E="3" Order="1"/>`);
}

function nestedAbbreviationSource(outerLabel: string, innerLabel?: string): string {
  return page(`
    <n id="30" p="0 0" NodeType="Nickname" Element="1x"><t><s>${outerLabel}</s></t><fragment id="39">
      <n id="20" p="0 0" NodeType="Nickname" Element="1x">${innerLabel === undefined ? "" : `<t><s>${innerLabel}</s></t>`}<fragment id="29">
        <n id="21" p="0 0" Element="8"/><n id="22" p="10 0" Element="6"/><b id="23" B="21" E="22" Order="1"/>
      </fragment></n>
      <n id="31" p="-10 0" NodeType="ExternalConnectionPoint"/><b id="32" B="31" E="20" Order="1"/>
    </fragment></n>
    <n id="3" p="30 0" Element="17"/><b id="4" B="30" E="3" Order="1"/>`);
}

function expectFlatAbbreviation(root: CdxElement): void {
  expect(nodes(root).filter(node => node.kids.some(kid => kid.name === "fragment"))).toEqual([]);
  expect(nodes(root).filter(node => node.attrs.NodeType === "Nickname" && ownLabel(node) === undefined)).toEqual([]);
}

function roundTrip(document: ChemDraftDocument) {
  const xml = exportDocumentToCdxml(document, plain);
  const xmlReopened = openChemDraftPayload(xml.contents);
  const binary = exportDocumentToCdx(document, plain);
  const decoded = readCdx(binary.bytes);
  const binaryReopened = openChemDraftPayload(cdxElementToCdxml(decoded));
  return { xml, xmlReopened, binary, decoded, binaryReopened };
}

const unchangedOch3Cdxml = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<!DOCTYPE CDXML SYSTEM "http://www.cambridgesoft.com/xml/cdxml.dtd">',
  '<CDXML CreationProgram="ChemDraft" PrintMargins="54 54 54 54">',
  "  <colortable>",
  '    <color r="1" g="1" b="1"/>',
  '    <color r="0" g="0" b="0"/>',
  '    <color r="1" g="0" b="0"/>',
  '    <color r="1" g="1" b="0"/>',
  '    <color r="0" g="1" b="0"/>',
  '    <color r="0" g="1" b="1"/>',
  '    <color r="0" g="0" b="1"/>',
  '    <color r="1" g="0" b="1"/>',
  "  </colortable>",
  '  <page id="page_001" BoundingBox="0 0 504 684" WidthPages="1" HeightPages="1" attrib4346="|x|5B32342C32345D">',
  '    <fragment id="1" BoundingBox="18 18 60 30">',
  "  ",
  "  ",
  '  <n id="4" p="54 24" Element="17"/>',
  '  <b id="5" B="7" E="4" Order="1"/>',
  "  ",
  '<n id="7" p="24 24" NodeType="Nickname" Element="1x"><t><s>OCH3</s></t><fragment id="14"><n id="2" p="24 24" Element="8"/><n id="3" p="34 24" Element="6"/><b id="6" B="2" E="3" Order="1"/>',
  "      ",
  "      ",
  '    <n id="15" NodeType="ExternalConnectionPoint"/><b id="16" B="15" E="2" Order="1"/></fragment></n></fragment>',
  "  </page>",
  "</CDXML>",
  ""
].join("\n");
const unchangedOch3CdxBase64 = "VmpDRDAxMDAEAwIBAAAAAAAAAAAAAACAAAAAAAMACwAAAENoZW1EcmFmdAIIEAAAADYAAAA2AAAANgAAADYAR0MDAHh5egADMgAIAP///////wAAAAAAAP//AAAAAP////8AAAAA//8AAAAA/////wAAAAD/////AAD//wGACAAAAAQCEAAAAAAAAAAAAAAArAIAAPgBDwgCAAEAEAgCAAEARkMHAFsyNCwyNF0DgAEAAAAEAhAAAAASAAAAEgAAAB4AAAA8AASABAAAAAACCAAAABgAAAA2AAIEAgARAAAABYAFAAAABAYEAAcAAAAFBgQABAAAAAAGAgABAAAABIAHAAAAAAIIAAAAGAAAABgAAAQCAAQABoAAAAAAAAcQAAEAAAD//wAAAAADAE9DSDMJBxAAAQAAAP//AAAAAAMAT0NIMwAAA4AOAAAABIACAAAAAAIIAAAAGAAAABgAAgQCAAgAAAAEgAMAAAAAAggAAAAYAAAAIgACBAIABgAAAAWABgAAAAQGBAACAAAABQYEAAMAAAAABgIAAQAAAASADwAAAAAEAgAMAAAABYAQAAAABAYEAA8AAAAFBgQAAgAAAAAGAgABAAAAAAAAAAAAAAAAAA==";

describe("CDX unlabelled expandable nodes", () => {
  it.each([
    ["Nickname", "1x"],
    ["Fragment", "Ac"],
    ["Unspecified", "+6"]
  ])("keeps NodeType=%s Element=%s as the same expansion through CDXML and CDX", async (nodeType, element) => {
    const source = abbreviationSource(undefined, nodeType, element);
    const imported = openChemDraftPayload(source);
    const expected = await chemistry(imported);
    expect(expected.superatoms).toEqual([]);

    const direct = writeCdx(tree(source));
    const directTree = readCdx(direct);
    expect(ownLabel(abbreviationWrapper(directTree))).toBeUndefined();
    expect(await chemistry(openChemDraftPayload(cdxElementToCdxml(directTree)))).toEqual(expected);

    const { xmlReopened, binaryReopened } = roundTrip(imported.document!);
    expect(await chemistry(xmlReopened)).toEqual(expected);
    expect(await chemistry(binaryReopened)).toEqual(expected);
  });

  it("keeps a genuine labelled OMe superatom and its label unchanged", async () => {
    const imported = openChemDraftPayload(abbreviationSource("OMe"));
    const expected = await chemistry(imported);
    expect(expected.superatoms).toEqual(["OMe"]);
    const { xml, xmlReopened, decoded, binaryReopened } = roundTrip(imported.document!);
    expect(ownLabel(abbreviationWrapper(tree(xml.contents)))).toBe("OMe");
    expect(ownLabel(abbreviationWrapper(decoded))).toBe("OMe");
    expect(await chemistry(xmlReopened)).toEqual(expected);
    expect(await chemistry(binaryReopened)).toEqual(expected);
  });

  it("leaves an untouched OCH3 abbreviation byte-for-byte unchanged in CDXML and CDX", async () => {
    const imported = openChemDraftPayload(abbreviationSource("OCH3"));
    const expected = await chemistry(imported);
    const { xml, xmlReopened, binary, decoded, binaryReopened } = roundTrip(imported.document!);
    expect(xml.contents).toBe(unchangedOch3Cdxml);
    expect(Buffer.from(binary.bytes).toString("base64")).toBe(unchangedOch3CdxBase64);
    expect(ownLabel(abbreviationWrapper(decoded))).toBe("OCH3");
    expect(await chemistry(xmlReopened)).toEqual(expected);
    expect(await chemistry(binaryReopened)).toEqual(expected);
  });

  it("preserves a formal charge inside an abbreviation through both formats", async () => {
    const document = structuredClone(openChemDraftPayload(abbreviationSource("OCH3")).document!);
    moleculeOf({ document }).atoms.find(atom => atom.element === "C")!.formalCharge = -1;
    const expected = await chemistry({ document });
    expect(expected.atoms).toContainEqual({ element: "C", isotope: null, formalCharge: -1, labelLiteral: false });
    const { xmlReopened, binaryReopened } = roundTrip(document);
    expect(await chemistry(xmlReopened)).toEqual(expected);
    expect(await chemistry(binaryReopened)).toEqual(expected);
  });
});

describe("abbreviation labels after an inner isotope edit", () => {
  it("writes a stale OCH3 group flat with its carbon-13 graph and a warning in CDXML and CDX", async () => {
    const document = structuredClone(openChemDraftPayload(abbreviationSource("OCH3")).document!);
    moleculeOf({ document }).atoms.find(atom => atom.element === "C")!.isotope = 13;
    const expected = { ...await chemistry({ document }), superatoms: [] };
    expect(expected.atoms).toContainEqual({ element: "C", isotope: 13, formalCharge: 0, labelLiteral: false });

    const { xml, xmlReopened, binary, decoded, binaryReopened } = roundTrip(document);
    expectFlatAbbreviation(tree(xml.contents));
    expectFlatAbbreviation(decoded);
    for (const exported of [xml, binary]) {
      expect(exported.warnings).toContainEqual(expect.objectContaining({
        code: "cdxml.superatom_not_collapsed",
        message: expect.stringContaining('Abbreviation "OCH3" is written as its live expanded atoms: its label can\'t carry the isotope.')
      }));
    }
    expect(await chemistry(xmlReopened)).toEqual(expected);
    expect(await chemistry(binaryReopened)).toEqual(expected);
  });

  it("keeps a user-relabelled O13CH3 group labelled in CDXML and CDX", async () => {
    const document = structuredClone(openChemDraftPayload(abbreviationSource("OCH3")).document!);
    const molecule = moleculeOf({ document });
    molecule.atoms.find(atom => atom.element === "C")!.isotope = 13;
    molecule.superatoms[0]!.label = "O13CH3";
    const expected = await chemistry({ document });

    const { xml, xmlReopened, binary, decoded, binaryReopened } = roundTrip(document);
    expect(ownLabel(abbreviationWrapper(tree(xml.contents)))).toBe("O13CH3");
    expect(ownLabel(abbreviationWrapper(decoded))).toBe("O13CH3");
    for (const exported of [xml, binary]) {
      expect(exported.warnings.some(warning => warning.code === "cdxml.superatom_not_collapsed")).toBe(false);
    }
    expect(await chemistry(xmlReopened)).toEqual(expected);
    expect(await chemistry(binaryReopened)).toEqual(expected);
  });

  it("writes an OH group flat after its inner hydrogen becomes deuterium", async () => {
    const source = page(`
      <n id="8" p="0 0" NodeType="Nickname"><t><s>OH</s></t><fragment id="18">
        <n id="10" p="0 0" Element="8"/>
        <n id="11" p="-10 0" NodeType="ExternalConnectionPoint"/><b id="12" B="11" E="10" Order="1"/>
        <n id="9" p="10 0" Element="1"/><b id="13" B="10" E="9" Order="1"/>
      </fragment></n>
      <n id="3" p="30 0" Element="17"/><b id="4" B="8" E="3" Order="1"/>`);
    const document = structuredClone(openChemDraftPayload(source).document!);
    const hydrogen = moleculeOf({ document }).atoms.find(atom => atom.element === "H")!;
    hydrogen.element = "D";
    delete hydrogen.isotope;
    const expected = { ...await chemistry({ document }), superatoms: [] };
    expect(expected.atoms).toContainEqual({ element: "D", isotope: null, formalCharge: 0, labelLiteral: false });

    const { xml, xmlReopened, binary, decoded, binaryReopened } = roundTrip(document);
    expectFlatAbbreviation(tree(xml.contents));
    expectFlatAbbreviation(decoded);
    for (const exported of [xml, binary]) {
      expect(exported.warnings).toContainEqual(expect.objectContaining({ code: "cdxml.superatom_not_collapsed" }));
    }
    expect(await chemistry(xmlReopened)).toEqual(expected);
    expect(await chemistry(binaryReopened)).toEqual(expected);
  });

  it("writes nested groups flat after an inner carbon-13 edit", async () => {
    const document = structuredClone(openChemDraftPayload(nestedAbbreviationSource("G", "OCH3")).document!);
    expect(moleculeOf({ document }).superatoms.map(group => group.label).sort()).toEqual(["G", "OCH3"]);
    moleculeOf({ document }).atoms.find(atom => atom.element === "C")!.isotope = 13;
    const expected = { ...await chemistry({ document }), superatoms: [] };

    const { xml, xmlReopened, binary, decoded, binaryReopened } = roundTrip(document);
    expectFlatAbbreviation(tree(xml.contents));
    expectFlatAbbreviation(decoded);
    for (const exported of [xml, binary]) {
      expect(exported.warnings).toContainEqual(expect.objectContaining({ code: "cdxml.superatom_not_collapsed" }));
    }
    expect(await chemistry(xmlReopened)).toEqual(expected);
    expect(await chemistry(binaryReopened)).toEqual(expected);
  });
});

describe("nested unlabelled CDX expansions", () => {
  it("excludes the outer connection bond from the inner expansion decision", async () => {
    const source = nestedAbbreviationSource("OR");
    const imported = openChemDraftPayload(source);
    const expected = await chemistry(imported);
    expect(expected.superatoms).toEqual(["OR"]);

    const directTree = readCdx(writeCdx(tree(source)));
    expect(nodes(directTree).filter(node => ownLabel(node) === "*")).toEqual([]);
    const directReopened = openChemDraftPayload(cdxElementToCdxml(directTree));
    expect(await chemistry(directReopened)).toEqual(expected);

    const { xmlReopened, binaryReopened } = roundTrip(imported.document!);
    expect(await chemistry(xmlReopened)).toEqual(expected);
    expect(await chemistry(binaryReopened)).toEqual(expected);
  });
});

describe("rectangle line widths", () => {
  it("writes default and non-default widths in points and reimports them through CDXML and CDX", async () => {
    const document = createEmptyDocument();
    const rectangle = (id: string, x: number, strokeWidth: number): GraphicObject => ({
      id, type: "graphic", graphicKind: "rect", x, y: 80, width: 120, height: 80, rotation: 0,
      style: { strokeColor: "#000000", fillColor: "none", strokeWidth }, data: {}
    });
    const widths = [0.8, 3.2];
    document.pages[0]!.objects = widths.map((width, index) => rectangle(`rectangle-${index}`, 40 + index * 180, width));

    const { xml, xmlReopened, decoded, binaryReopened } = roundTrip(document);
    for (const [root, precision] of [[tree(xml.contents), 6], [decoded, 4]] as const) {
      const lines = graphics(root).filter(graphic => graphic.attrs.GraphicType === "Rectangle");
      const writtenWidths = lines.map(line => Number(line.attrs.LineWidth));
      expect(writtenWidths.every(Number.isFinite)).toBe(true);
      expect(writtenWidths).toHaveLength(widths.length);
      writtenWidths.forEach((width, index) => expect(width).toBeCloseTo(widths[index]! * 0.75, precision));
    }
    for (const [reopened, precision] of [[xmlReopened, 6], [binaryReopened, 4]] as const) {
      const rectangles = reopened.document!.pages[0]!.objects.filter((object): object is GraphicObject => object.type === "graphic");
      expect(rectangles).toHaveLength(2);
      rectangles.forEach((graphic, index) => expect(graphic.style.strokeWidth).toBeCloseTo(widths[index]!, precision));
    }
  });
});

describe("margin-clipped page fitting", () => {
  const margins = { top: 96, left: 96, bottom: 96, right: 96 };
  const zeroMargins = { top: 0, left: 0, bottom: 0, right: 0 };
  const page = {
    ...createEmptyDocument().pages[0]!,
    width: 160,
    height: 120,
    margin: margins,
    layout: createCustomPageLayout(160, 120, "css-px", margins)
  };
  const bounds = { left: 12, top: 12, right: 96, bottom: 96 };
  const rectangle = (id: string, width: number, height: number): GraphicObject => ({
    id, type: "graphic", graphicKind: "rect", x: 16, y: 16, width, height, rotation: 0,
    style: { strokeColor: "#000000", fillColor: "none", strokeWidth: 0.8 }, data: {}
  });

  it("silently fits one finite page for the zero-layout-margin scoped-copy shape", () => {
    const scopedPage = { ...page, layout: createCustomPageLayout(160, 120, "css-px", zeroMargins) };
    const fitted = fitPageSetup(scopedPage, bounds, false);
    expect(fitted.unrepresentable).toBeUndefined();
    expect(fitted.marginsExceedPage).toBeUndefined();
    expect(fitted.attributes.WidthPages).toBe("1");
    expect(fitted.attributes.HeightPages).toBe("1");
    const box = fitted.attributes.BoundingBox.split(" ").map(Number);
    expect(box.every(Number.isFinite)).toBe(true);
    expect(box[2]).toBeGreaterThanOrEqual(bounds.right);
    expect(box[3]).toBeGreaterThanOrEqual(bounds.bottom);
  });

  it("warns and enlarges an ordinary page whose print margins exceed its size", () => {
    const fitted = fitPageSetup(page, bounds, false);
    expect(fitted.unrepresentable).toBeUndefined();
    expect(fitted.marginsExceedPage).toBe(true);
    expect(fitted.attributes.WidthPages).toBe("1");
    expect(fitted.attributes.HeightPages).toBe("1");

    const document = { ...createEmptyDocument(), pages: [{ ...page, objects: [rectangle("content", 112, 112)] }] };
    const exported = exportDocumentToCdxml(document, plain);
    expect(exported.warnings).toContainEqual(expect.objectContaining({
      code: "cdxml.page_margins_exceed_page",
      sourceObjectId: page.id,
      message: expect.stringContaining(`Page ${page.id}: its print margins are larger than the page`)
    }));
    expect(exported.warnings.map(warning => warning.code)).not.toContain("cdxml.page_fit_unrepresentable");
    const writtenPage = tree(exported.contents).kids.find(kid => kid.name === "page")!;
    expect(writtenPage.attrs.WidthPages).toBe("1");
    expect(writtenPage.attrs.HeightPages).toBe("1");
    const box = writtenPage.attrs.BoundingBox.split(" ").map(Number);
    expect(box.every(Number.isFinite)).toBe(true);
    expect(box[2]).toBeGreaterThanOrEqual(96);
    expect(box[3]).toBeGreaterThanOrEqual(96);
  });

  it("still rejects a non-finite content extent", () => {
    const fitted = fitPageSetup(page, { left: 0, top: 0, right: Infinity, bottom: 80 }, false);
    expect(fitted.unrepresentable).toBe(true);
    expect(fitted.marginsExceedPage).toBeUndefined();
  });

  it("keeps ordinary multi-page grid counts without a page-fit warning", () => {
    const document = createEmptyDocument();
    document.pages[0]!.objects = [rectangle("wide", 700, 80)];
    document.pages.push({ ...structuredClone(document.pages[0]!), id: "page_002",
      objects: [rectangle("tall", 80, 1000)] });

    const exported = exportDocumentToCdxml(document, plain);
    expect(exported.warnings.map(warning => warning.code)).not.toContain("cdxml.page_fit_unrepresentable");
    expect(exported.warnings.map(warning => warning.code)).not.toContain("cdxml.page_margins_exceed_page");
    const pages = tree(exported.contents).kids.filter(kid => kid.name === "page");
    expect(pages.map(page => [page.attrs.WidthPages, page.attrs.HeightPages])).toEqual([["2", "1"], ["1", "2"]]);
  });
});
