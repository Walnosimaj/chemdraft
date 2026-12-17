import { describe, expect, it } from "vitest";
import { XMLParser } from "fast-xml-parser";
import type { ChemDraftDocument, MoleculeObject } from "@chemdraft/chem-core";
import { cdxElementFromOrderedTree, readCdx, writeCdx, type CdxElement } from "./cdxBinary";
import { exportDocumentToCdx, exportDocumentToCdxml, importCdx, openChemDraftPayload } from "./index";

const warningCode = "cdxml.connection_point_atom_not_drawn";
const parser = new XMLParser({ preserveOrder: true, ignoreAttributes: false, attributeNamePrefix: "", parseAttributeValue: false, trimValues: false });

function abbreviation(body: string, wrapperAttributes = ""): string {
  return `<CDXML><page id="1"><fragment id="2">
    <n id="9" p="0 0" NodeType="Nickname"${wrapperAttributes}><t><s>G</s></t><fragment id="19">${body}</fragment></n>
    <n id="3" p="30 0" Element="17"/><b id="4" B="9" E="3" Order="1"/>
  </fragment></page></CDXML>`;
}

function fixture(attributes = "", nodeType = "ExternalConnectionPoint", wrapperAttributes = ""): string {
  return abbreviation(`<n id="20" p="0 0" Element="8"/>
    <n id="25" p="-10 0" NodeType="${nodeType}"${attributes}/>
    <b id="26" B="25" E="20" Order="1"/>`, wrapperAttributes);
}

function moleculeOf(result: ReturnType<typeof openChemDraftPayload>): MoleculeObject {
  const document = result.document as ChemDraftDocument;
  const molecule = document.pages[0]?.objects.find((object): object is MoleculeObject => object.type === "molecule");
  if (!molecule) throw new Error("Expected a molecule");
  return molecule;
}

function chemistry(result: ReturnType<typeof openChemDraftPayload>) {
  const molecule = moleculeOf(result);
  const atomLabel = (id: string) => {
    const atom = molecule.atoms.find((candidate) => candidate.id === id)!;
    return `${atom.element}${atom.isotope === undefined ? "" : `[${atom.isotope}]`}`;
  };
  return {
    atoms: molecule.atoms.map((atom) => atomLabel(atom.id)).sort(),
    bonds: molecule.bonds.map((bond) => ({
      endpoints: [atomLabel(bond.fromAtomId), atomLabel(bond.toAtomId)].sort().join("-"),
      order: bond.order
    })).sort((left, right) => left.endpoints.localeCompare(right.endpoints) || left.order.localeCompare(right.order))
  };
}

function declaredAtomWarnings(result: ReturnType<typeof openChemDraftPayload>) {
  return result.warnings.filter((warning) => warning.code === warningCode);
}

function expectedWarning(element: string, isotope: string, extra = "") {
  return {
    code: warningCode,
    sourceObjectId: "25",
    message: `Connection point node 25 declares Element="${element}" and Isotope="${isotope}"${extra}; ` +
      "the declared atom was not drawn because the node is a connection point."
  };
}

function connectionPointInTree(root: CdxElement): CdxElement {
  const visit = (element: CdxElement): CdxElement | undefined => {
    if (element.name === "n" && ["ExternalConnectionPoint", "12"].includes(element.attrs.NodeType)) return element;
    return element.kids.map(visit).find((point) => point !== undefined);
  };
  const point = visit(root);
  if (!point) throw new Error("Expected a retained connection point");
  return point;
}

function connectionPointInCdxml(contents: string): CdxElement {
  return connectionPointInTree(cdxElementFromOrderedTree(parser.parse(contents)));
}

const clO = { atoms: ["Cl", "O"], bonds: [{ endpoints: "Cl-O", order: "single" }] };

describe("a connection point that declares an atom", () => {
  it("warns about a carbon-13 declaration while keeping the existing Cl-O import", () => {
    const result = openChemDraftPayload(fixture(' Element="6" Isotope="13"'));
    expect(chemistry(result)).toEqual(clO);
    expect(declaredAtomWarnings(result)).toEqual([expectedWarning("6", "13")]);
  });

  it.each(["6", "8"])("warns about Element=%s without an isotope", (element) => {
    const result = openChemDraftPayload(fixture(` Element="${element}"`));
    expect(chemistry(result)).toEqual(clO);
    expect(declaredAtomWarnings(result)).toEqual([expectedWarning(element, "<unset>")]);
  });

  it("warns about an isotope without an Element", () => {
    const result = openChemDraftPayload(fixture(' Isotope="13"'));
    expect(chemistry(result)).toEqual(clO);
    expect(declaredAtomWarnings(result)).toEqual([expectedWarning("<unset>", "13")]);
  });

  it.each(["D", "T"])("warns about Element %s without an Isotope on a base that reads it as text", (element) => {
    const result = openChemDraftPayload(fixture(` Element="${element}"`));
    expect(chemistry(result)).toEqual(clO);
    expect(declaredAtomWarnings(result)).toEqual([expectedWarning(element, "<unset>")]);
  });

  it.each([
    "",
    ' Element="0"',
    ' Isotope=""',
    ' Charge="0"',
    ' Radical="None"'
  ])("does not warn about a plain connection point with attributes %j", (attributes) => {
    const result = openChemDraftPayload(fixture(attributes));
    expect(chemistry(result)).toEqual(clO);
    expect(declaredAtomWarnings(result)).toEqual([]);
  });

  it("treats NodeType 12 exactly like ExternalConnectionPoint", () => {
    const result = openChemDraftPayload(fixture(' Element="6" Isotope="13"', "12"));
    expect(chemistry(result)).toEqual(clO);
    expect(declaredAtomWarnings(result)).toEqual([expectedWarning("6", "13")]);
  });

  it("warns about a charge that the filtered connection point carried", () => {
    const result = openChemDraftPayload(fixture(' Charge="1"'));
    expect(chemistry(result)).toEqual(clO);
    expect(declaredAtomWarnings(result)).toEqual([expectedWarning("<unset>", "<unset>", ' and Charge="1"')]);
  });

  it("warns about a fractional charge and names it as written", () => {
    const result = openChemDraftPayload(fixture(' Charge="-1.5"'));
    expect(chemistry(result)).toEqual(clO);
    expect(declaredAtomWarnings(result)).toEqual([expectedWarning("<unset>", "<unset>", ' and Charge="-1.5"')]);
  });

  it("warns about a radical that the filtered connection point carried", () => {
    const result = openChemDraftPayload(fixture(' Radical="Doublet"'));
    expect(chemistry(result)).toEqual(clO);
    expect(declaredAtomWarnings(result)).toEqual([expectedWarning("<unset>", "<unset>", ' and Radical="Doublet"')]);
  });

  it("warns at recursive abbreviation depth", () => {
    const result = openChemDraftPayload(abbreviation(`<n id="20" p="0 0" NodeType="Nickname"><t><s>H</s></t><fragment id="21">
      <n id="22" p="0 0" Element="8"/>
      <n id="25" p="-10 0" NodeType="ExternalConnectionPoint" Element="6" Isotope="13"/>
      <b id="26" B="25" E="22"/>
    </fragment></n>
    <n id="30" p="-20 0" NodeType="ExternalConnectionPoint"/><b id="31" B="30" E="20"/>`));
    expect(chemistry(result)).toEqual(clO);
    expect(declaredAtomWarnings(result)).toEqual([expectedWarning("6", "13")]);
  });

  // The rebuilt connection point carries the source point's declarations, so a reader of the
  // visible CDXML gets the same report the first import gave, not a silently plain point.
  it("exports the connection point with its declared atom and re-imports the same chemistry and report", () => {
    const first = openChemDraftPayload(fixture(' Element="6" Isotope="13"'));
    const exported = exportDocumentToCdxml(first.document!, { embedNativePayload: false });
    const connectionPoints = exported.contents.match(/<n\b[^>]*NodeType="ExternalConnectionPoint"[^>]*\/>/g) ?? [];
    expect(connectionPoints).toHaveLength(1);
    expect(connectionPoints[0]).toMatch(/\bElement="6"/);
    expect(connectionPoints[0]).toMatch(/\bIsotope="13"/);
    expect(exported.warnings.filter((warning) => warning.code === warningCode)).toEqual([]);

    const second = openChemDraftPayload(exported.contents);
    expect(chemistry(second)).toEqual(chemistry(first));
    expect(declaredAtomWarnings(second).map((warning) => warning.message.replace(/node \S+/, "node <id>")))
      .toEqual(declaredAtomWarnings(first).map((warning) => warning.message.replace(/node \S+/, "node <id>")));
  });

  it("compares bond orders as well as endpoints through export", () => {
    const source = fixture(' Element="6" Isotope="13"').replace('B="9" E="3" Order="1"', 'B="9" E="3" Order="2"');
    const first = openChemDraftPayload(source);
    expect(chemistry(first).bonds).toEqual([{ endpoints: "Cl-O", order: "double" }]);
    const exported = exportDocumentToCdxml(first.document!, { embedNativePayload: false });
    const second = openChemDraftPayload(exported.contents);
    expect(chemistry(second)).toEqual(chemistry(first));
  });

  it("uses the same warning on the binary CDX import path", () => {
    const bytes = writeCdx(cdxElementFromOrderedTree(parser.parse(fixture(' Element="6" Isotope="13"'))));
    const result = importCdx(bytes);
    expect(chemistry(result)).toEqual(clO);
    expect(declaredAtomWarnings(result)).toEqual([expectedWarning("6", "13")]);
  });
});

describe("an abbreviation whose expansion is refused", () => {
  const plainFragment = '<fragment id="40"><n id="41" Element="8"/><n id="42" NodeType="ExternalConnectionPoint"/><b id="43" B="42" E="41"/></fragment>';
  const declaredFragment = '<fragment id="50"><n id="51" Element="8"/><n id="25" NodeType="ExternalConnectionPoint" Element="6" Isotope="13"/><b id="52" B="25" E="51"/></fragment>';

  it("gives the same warnings for a two-fragment nickname in either fragment order", () => {
    const results = [true, false].map((declaredFirst) => {
      const fragments = declaredFirst ? declaredFragment + plainFragment : plainFragment + declaredFragment;
      const source = `<CDXML><page id="1"><fragment id="2">
        <n id="9" p="0 0" NodeType="Nickname"><t><s>G</s></t>${fragments}</n>
        <n id="3" p="30 0" Element="17"/><b id="4" B="9" E="3"/>
      </fragment></page></CDXML>`;
      return openChemDraftPayload(source);
    });
    for (const result of results) {
      expect(result.warnings.filter((warning) => [warningCode, "cdxml.abbreviation_not_expanded"].includes(warning.code))).toEqual([
        expect.objectContaining({
          code: "cdxml.abbreviation_not_expanded",
          sourceObjectId: "9",
          message: expect.stringContaining("more than one expanded fragment")
        })
      ]);
      expect(declaredAtomWarnings(result)).toEqual([]);
    }
    expect(results[0].warnings).toEqual(results[1].warnings);
  });

  it("gives only the structural warning for one point with two attachments", () => {
    const result = openChemDraftPayload(abbreviation(`<n id="20" Element="8"/>
      <n id="21" Element="6"/>
      <n id="25" NodeType="ExternalConnectionPoint" Element="6" Isotope="13"/>
      <b id="26" B="25" E="20"/><b id="28" B="25" E="21"/>`));
    expect(result.warnings.filter((warning) => [warningCode, "cdxml.abbreviation_not_expanded"].includes(warning.code))).toEqual([
      expect.objectContaining({
        code: "cdxml.abbreviation_not_expanded",
        sourceObjectId: "9",
        message: expect.stringContaining("external connection point does not have exactly one attachment bond")
      })
    ]);
    expect(declaredAtomWarnings(result)).toEqual([]);
  });

  it("writes an ordinary element symbol as an atomic number on a retained connection point", () => {
    const first = openChemDraftPayload(fixture(' Element="C" Isotope="13"', "ExternalConnectionPoint", ' Charge="1"'));
    expect(declaredAtomWarnings(first)).toEqual([]);

    const binary = exportDocumentToCdx(first.document!, { embedNativePayload: false });
    expect(binary.warnings.filter((warning) => warning.code === "cdx.unencodable_data")).toEqual([]);
    expect(connectionPointInTree(readCdx(binary.bytes)).attrs).toMatchObject({ Element: "6", Isotope: "13" });

    const reopened = importCdx(binary.bytes);
    const restoredXml = exportDocumentToCdxml(reopened.document!, { embedNativePayload: false });
    expect(connectionPointInCdxml(restoredXml.contents).attrs).toMatchObject({
      NodeType: "ExternalConnectionPoint",
      Element: "6",
      Isotope: "13"
    });
  });

  it("keeps a retained D/Isotope 3 connection point unchanged through CDXML and CDX", () => {
    const first = openChemDraftPayload(fixture(' Element="D" Isotope="3"', "ExternalConnectionPoint", ' Charge="1"'));
    expect(declaredAtomWarnings(first)).toEqual([]);

    const xml = exportDocumentToCdxml(first.document!, { embedNativePayload: false });
    expect(connectionPointInCdxml(xml.contents).attrs).toMatchObject({
      NodeType: "ExternalConnectionPoint",
      Element: "D",
      Isotope: "3"
    });

    const binary = exportDocumentToCdx(first.document!, { embedNativePayload: false });
    expect(binary.warnings.filter((warning) => warning.code === "cdx.unencodable_data")).toEqual([{
      code: "cdx.unencodable_data",
      sourceObjectId: "7",
      message: 'CDX export: unencodable attribute Element="D" in n object 7 was omitted'
    }]);
    const visiblePoint = connectionPointInTree(readCdx(binary.bytes));
    expect(visiblePoint.attrs.Isotope).toBe("3");
    expect(visiblePoint.attrs.Element).toBeUndefined();

    const saved = exportDocumentToCdx(first.document!, { embedNativePayload: true });
    const reopened = importCdx(saved.bytes);
    const restoredXml = exportDocumentToCdxml(reopened.document!, { embedNativePayload: false });
    expect(connectionPointInCdxml(restoredXml.contents).attrs).toMatchObject({
      NodeType: "ExternalConnectionPoint",
      Element: "D",
      Isotope: "3"
    });
  });
});
