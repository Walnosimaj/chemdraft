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

function roundTrip(document: ChemDraftDocument) {
  const xml = exportDocumentToCdxml(document, plain);
  const xmlReopened = openChemDraftPayload(xml.contents);
  const binary = exportDocumentToCdx(document, plain);
  const decoded = readCdx(binary.bytes);
  const binaryReopened = openChemDraftPayload(cdxElementToCdxml(decoded));
  return { xml, xmlReopened, binary, decoded, binaryReopened };
}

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
  it("drops the stale OCH3 wrapper label so CDXML and CDX readers use the carbon-13 expansion", async () => {
    const document = structuredClone(openChemDraftPayload(abbreviationSource("OCH3")).document!);
    moleculeOf({ document }).atoms.find(atom => atom.element === "C")!.isotope = 13;
    const expected = { ...await chemistry({ document }), superatoms: [] };
    expect(expected.atoms).toContainEqual({ element: "C", isotope: 13, formalCharge: 0, labelLiteral: false });

    const { xml, xmlReopened, decoded, binaryReopened } = roundTrip(document);
    expect(ownLabel(abbreviationWrapper(tree(xml.contents)))).toBeUndefined();
    expect(ownLabel(abbreviationWrapper(decoded))).toBeUndefined();
    expect(await chemistry(xmlReopened)).toEqual(expected);
    expect(await chemistry(binaryReopened)).toEqual(expected);
    expect((await chemistry(xmlReopened)).superatoms).toEqual([]);
    expect((await chemistry(binaryReopened)).superatoms).toEqual([]);
  });

  it("leaves an untouched OCH3 abbreviation label and expansion unchanged", async () => {
    const imported = openChemDraftPayload(abbreviationSource("OCH3"));
    const expected = await chemistry(imported);
    const { xml, xmlReopened, decoded, binaryReopened } = roundTrip(imported.document!);
    expect(ownLabel(abbreviationWrapper(tree(xml.contents)))).toBe("OCH3");
    expect(ownLabel(abbreviationWrapper(decoded))).toBe("OCH3");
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
    const widths = [1.5, 3.2];
    document.pages[0]!.objects = widths.map((width, index) => rectangle(`rectangle-${index}`, 40 + index * 180, width));

    const { xml, xmlReopened, decoded, binaryReopened } = roundTrip(document);
    for (const [root, precision] of [[tree(xml.contents), 6], [decoded, 4]] as const) {
      const lines = graphics(root).filter(graphic => graphic.attrs.GraphicType === "Rectangle");
      expect(lines.map(line => Number(line.attrs.LineWidth))).toHaveLength(2);
      lines.forEach((line, index) => expect(Number(line.attrs.LineWidth)).toBeCloseTo(widths[index]! * 0.75, precision));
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
  const page = {
    ...createEmptyDocument().pages[0]!,
    width: 160,
    height: 120,
    margin: margins,
    layout: createCustomPageLayout(160, 120, "css-px", margins)
  };

  it("fits one finite page when print margins consume the printable area", () => {
    const fitted = fitPageSetup(page, { left: 12, top: 12, right: 96, bottom: 80 }, false);
    expect(fitted.unrepresentable).toBeUndefined();
    expect(fitted.attributes.WidthPages).toBe("1");
    expect(fitted.attributes.HeightPages).toBe("1");
    const box = fitted.attributes.BoundingBox.split(" ").map(Number);
    expect(box.every(Number.isFinite)).toBe(true);
    expect(box[2]).toBeGreaterThanOrEqual(96);
    expect(box[3]).toBeGreaterThanOrEqual(80);
  });

  it("still rejects a non-finite content extent", () => {
    const fitted = fitPageSetup(page, { left: 0, top: 0, right: Infinity, bottom: 80 }, false);
    expect(fitted.unrepresentable).toBe(true);
  });
});
