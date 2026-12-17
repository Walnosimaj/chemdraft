import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { XMLParser } from "fast-xml-parser";
import type { ChemDraftDocument, MoleculeObject } from "@chemdraft/chem-core";
import { nativeSingleBondGraphSmiles } from "../../document-workflow-core/src/index";
import { resetRdkitForTesting } from "../../rdkit-adapter/src/conformer";
import { computeStructureIdentifiers } from "../../rdkit-adapter/src/identifiers";
import { installRealRdkitModuleLoader } from "../../rdkit-adapter/src/testing";
import { cdxElementFromOrderedTree, readCdx, writeCdx, type CdxElement, type CdxWarning } from "./cdxBinary";
import { exportDocumentToCdx, exportDocumentToCdxml, importCdx, openChemDraftPayload } from "./index";

// A CDXML node must reopen from CDX as the node the CDXML import read: its NodeType and its
// Element are read by one shared rule on both sides (cdxmlNodeReading.ts).

beforeAll(() => installRealRdkitModuleLoader());
afterAll(() => resetRdkitForTesting());

const parser = new XMLParser({ preserveOrder: true, ignoreAttributes: false, attributeNamePrefix: "", parseAttributeValue: false, trimValues: false });
const tree = (xml: string) => cdxElementFromOrderedTree(parser.parse(xml));
type Opened = ReturnType<typeof openChemDraftPayload>;

function moleculeOf(result: Opened): MoleculeObject {
  const document = result.document as ChemDraftDocument | undefined;
  const molecule = document?.pages[0]?.objects.find((object): object is MoleculeObject => object.type === "molecule");
  if (!molecule) throw new Error(`Expected a molecule: ${JSON.stringify(result.warnings)}`);
  return molecule;
}

async function canonical(molecule: MoleculeObject): Promise<string> {
  const smiles = nativeSingleBondGraphSmiles(molecule.atoms, molecule.bonds);
  const result = await computeStructureIdentifiers(smiles);
  if (!result?.smiles) throw new Error(`RDKit could not canonicalize ${smiles}`);
  return result.smiles;
}

/**
 * Atoms, elements, isotopes, charges, literal-label and group flags, bonds, expansions and
 * canonical SMILES, order-free.
 */
async function chemistry(result: Opened) {
  const molecule = moleculeOf(result);
  const label = (id: string) => {
    const atom = molecule.atoms.find((candidate) => candidate.id === id)!;
    return `${atom.element}${atom.isotope === undefined ? "" : `[${atom.isotope}]`}${atom.formalCharge ? `(${atom.formalCharge})` : ""}` +
      `${atom.labelLiteral ? "{literal}" : ""}${atom.labelAsGroup ? "{group}" : ""}`;
  };
  return {
    atoms: molecule.atoms.map((atom) => label(atom.id)).sort(),
    bonds: molecule.bonds.map((bond) => `${[label(bond.fromAtomId), label(bond.toAtomId)].sort().join("-")}:${bond.order}`).sort(),
    expansions: (molecule.superatoms ?? []).map((superatom) =>
      `${superatom.label}:${(superatom.atomIds ?? []).map(label).sort().join(",")}`).sort(),
    smiles: await canonical(molecule)
  };
}

function nodes(root: CdxElement): CdxElement[] {
  return [...(root.name === "n" ? [root] : []), ...root.kids.flatMap(nodes)];
}

const page = (body: string) => `<CDXML><page id="1"><fragment id="2">${body}</fragment></page></CDXML>`;

describe("a nickname whose NodeType is written with a leading zero", () => {
  // CH2OMe, holding a nested OMe nickname whose NodeType is spelled "012". The import has always
  // read that spelling as no NodeType at all (an ordinary node), so the OMe expands.
  const nickname = (nodeType: string) => page(`
    <n id="8" p="0 0" NodeType="Nickname"><t><s>CH2OMe</s></t><fragment id="18">
      <n id="10" p="0 0" Element="6"/>
      <n id="11" p="-10 0" NodeType="ExternalConnectionPoint"/><b id="12" B="11" E="10"/>
      <n id="9" p="10 0" NodeType="${nodeType}"><t><s>OMe</s></t><fragment id="19">
        <n id="20" p="0 0" Element="8"/><n id="21" p="10 0"/>
        <n id="25" p="-10 0" NodeType="ExternalConnectionPoint"/>
        <b id="26" B="25" E="20"/><b id="27" B="20" E="21"/>
      </fragment></n>
      <b id="13" B="10" E="9"/>
    </fragment></n>
    <n id="3" p="30 0" Element="17"/><b id="4" B="8" E="3" Order="1"/>`);

  it("imports the nested nickname expanded, as it always has", async () => {
    const imported = await chemistry(openChemDraftPayload(nickname("012")));
    expect(imported).toEqual(await chemistry(openChemDraftPayload(nickname("Nickname"))));
    expect(imported.atoms).toEqual(["C", "C", "Cl", "O"]);
    expect(imported.smiles).toBe("COCCl");
  });

  it("keeps the expansion through a CDX save without the original payload and reopen", async () => {
    const first = openChemDraftPayload(nickname("012"));
    const saved = exportDocumentToCdx(first.document!, { embedNativePayload: false });
    const written = nodes(readCdx(saved.bytes));
    // Only the two real connection points are connection points in the CDX.
    expect(written.filter((node) => node.attrs.NodeType === "ExternalConnectionPoint")).toHaveLength(2);
    expect(saved.warnings).toContainEqual(expect.objectContaining({
      code: "cdx.node_type_not_written",
      message: expect.stringContaining('NodeType="012"')
    }));

    const reopened = importCdx(saved.bytes);
    expect(reopened.warnings.map((warning) => warning.code)).not.toContain("cdxml.abbreviation_not_expanded");
    expect(await chemistry(reopened)).toEqual(await chemistry(first));
  });

  it("writes the source CDXML to CDX with the node read as the import reads it", async () => {
    const warnings: CdxWarning[] = [];
    const bytes = writeCdx(tree(nickname("012")), warnings);
    expect(nodes(readCdx(bytes)).find((node) => node.attrs.id === "9")?.attrs.NodeType).toBeUndefined();
    expect(warnings.map((warning) => warning.code)).toContain("cdx.node_type_not_written");
    expect(await chemistry(importCdx(bytes))).toEqual(await chemistry(openChemDraftPayload(nickname("012"))));
  });

  it.each(["Nickname", "4", "12", "ExternalConnectionPoint"])("writes the canonical spelling %s unchanged", (nodeType) => {
    const warnings: CdxWarning[] = [];
    const bytes = writeCdx(tree(nickname(nodeType)), warnings);
    const expected = ["4", "Nickname"].includes(nodeType) ? "Nickname" : "ExternalConnectionPoint";
    expect(nodes(readCdx(bytes)).find((node) => node.attrs.id === "9")?.attrs.NodeType).toBe(expected);
    expect(warnings.map((warning) => warning.code)).not.toContain("cdx.node_type_not_written");
  });
});

describe("an Element that is also a group label on a kept connection point", () => {
  // The wrapper's charge keeps the abbreviation unexpanded, so the connection point is kept in
  // the source payload. Its Element can only name an atom: Ar is argon here, never aryl.
  // `nestedFragment`: whether the connection point itself holds a fragment, as some writers emit.
  const kept = (pointAttributes: string, nestedFragment = true) => page(`
    <n id="9" p="0 0" NodeType="Nickname" Charge="1"><t><s>G</s></t><fragment id="19">
      <n id="20" p="0 0" Element="8"/>
      <n id="25" p="-10 0" NodeType="ExternalConnectionPoint"${pointAttributes}>${nestedFragment ? '<fragment id="40"><n id="41" p="0 0" Element="6"/></fragment>' : ""}</n>
      <b id="26" B="25" E="20" Order="1"/>
    </fragment></n>
    <n id="3" p="30 0" Element="17"/><b id="4" B="9" E="3" Order="1"/>`);
  const pointOf = (root: CdxElement) => nodes(root).find((node) => node.attrs.NodeType === "ExternalConnectionPoint");
  const pointInCdxml = (contents: string) => pointOf(tree(contents));

  it.each([
    [' Element="Ar" Isotope="40"', { Element: "18", Isotope: "40" }],
    [' Element="Ar"', { Element: "18" }],
    [' Element="Ac"', { Element: "89" }],
    [' Element="Ts" Isotope="294"', { Element: "117", Isotope: "294" }],
    [' Element="Ts"', { Element: "117" }],
    [' Element="Pr"', { Element: "59" }]
  ])("keeps %s through a CDX save without the original payload and reopen", async (attributes, expected) => {
    await expectKeptPointSurvives(kept(attributes), expected);
  });

  it.each([
    [' Element="Ar"', { Element: "18" }],
    [' Element="Pr" Isotope="141"', { Element: "59", Isotope: "141" }]
  ])("keeps %s on a connection point holding no fragment through a CDX save and reopen", async (attributes, expected) => {
    await expectKeptPointSurvives(kept(attributes, false), expected);
  });

  async function expectKeptPointSurvives(source: string, expected: Record<string, string>) {
    const first = openChemDraftPayload(source);
    const saved = exportDocumentToCdx(first.document!, { embedNativePayload: false });
    expect(saved.warnings.map((warning) => warning.code)).not.toContain("cdx.atom_label_unexpanded");
    const writtenPoint = pointOf(readCdx(saved.bytes));
    expect(writtenPoint?.attrs).toMatchObject(expected);
    expect(writtenPoint?.attrs.GenericNickname).toBeUndefined();

    const reopened = importCdx(saved.bytes);
    expect(await chemistry(reopened)).toEqual(await chemistry(first));
    const restored = exportDocumentToCdxml(reopened.document!, { embedNativePayload: false });
    expect(pointInCdxml(restored.contents)?.attrs).toMatchObject({ NodeType: "ExternalConnectionPoint", ...expected });
  }

  it("writes the same connection point from the source CDXML", () => {
    const point = pointOf(readCdx(writeCdx(tree(kept(' Element="Ar"')))));
    expect(point?.attrs).toMatchObject({ NodeType: "ExternalConnectionPoint", Element: "18" });
  });

  it("still writes an ordinary bonded Ar node as a label", () => {
    const warnings: CdxWarning[] = [];
    const bytes = writeCdx(tree(page('<n id="5" p="0 0" Element="Ar"/><n id="6" p="10 0"/><b id="7" B="5" E="6"/>')), warnings);
    expect(nodes(readCdx(bytes)).find((node) => node.attrs.GenericNickname === "Ar")?.attrs.Element).toBeUndefined();
    expect(warnings.map((warning) => warning.code)).toContain("cdx.atom_label_unexpanded");
  });
});

describe("an expandable abbreviation whose connection point declares Element=\"Ar\"", () => {
  // OMe, expandable: the connection point is dropped on import, and the argon it declares is
  // reported as not drawn. A CDX save must keep both the expansion and that report.
  const source = page(`
    <n id="9" p="0 0" NodeType="Nickname"><t><s>OMe</s></t><fragment id="19">
      <n id="20" p="0 0" Element="8"/><n id="21" p="10 0"/>
      <n id="25" p="-10 0" NodeType="ExternalConnectionPoint" Element="Ar"/>
      <b id="26" B="25" E="20" Order="1"/><b id="27" B="20" E="21" Order="1"/>
    </fragment></n>
    <n id="3" p="-30 0" Element="17"/><b id="4" B="9" E="3" Order="1"/>`);
  const codes = (result: { warnings: readonly { code: string }[] }) => result.warnings.map((warning) => warning.code);

  it("imports the abbreviation expanded and reports the declared argon as not drawn", async () => {
    const first = openChemDraftPayload(source);
    expect(codes(first)).toContain("cdxml.connection_point_atom_not_drawn");
    expect(codes(first)).not.toContain("cdxml.abbreviation_not_expanded");
    const imported = await chemistry(first);
    expect(imported.expansions).toEqual(["OMe:C,O"]);
    expect(imported.smiles).toBe("COCl");
  });

  // A document save rebuilds an expanded abbreviation from the drawing; the rebuilt connection
  // point carries the source point's declared argon, so the report survives too.
  it("keeps the expansion and the report through a CDX save of the document without the original payload and reopen", async () => {
    const first = openChemDraftPayload(source);
    const reopened = importCdx(exportDocumentToCdx(first.document!, { embedNativePayload: false }).bytes);
    expect(codes(reopened)).toContain("cdxml.connection_point_atom_not_drawn");
    expect(codes(reopened)).not.toContain("cdxml.abbreviation_not_expanded");
    expect(await chemistry(reopened)).toEqual(await chemistry(first));
  });

  it("keeps the expansion and the report when the source CDXML is written to CDX and reopened", async () => {
    const warnings: CdxWarning[] = [];
    const reopened = importCdx(writeCdx(tree(source), warnings));
    expect(warnings.map((warning) => warning.code)).not.toContain("cdx.atom_label_unexpanded");
    expect(codes(reopened)).toContain("cdxml.connection_point_atom_not_drawn");
    expect(codes(reopened)).not.toContain("cdxml.abbreviation_not_expanded");
    expect(await chemistry(reopened)).toEqual(await chemistry(openChemDraftPayload(source)));
  });
});

describe("an Unspecified node whose Element is also a group label", () => {
  // NodeType="Unspecified" with Element="Ar" and the text "Ph": Ar here is the aryl label, not
  // argon, so the import keeps the node's text as a literal label. The CDX writer reads Ar the same
  // way, so a CDX save reopens with the same label rather than as argon or as "Ar".
  const unspecified = (element: string) => page(
    `<n id="5" p="0 0" NodeType="Unspecified" Element="${element}"><t><s>Ph</s></t></n><n id="6" p="10 0" Element="17"/><b id="7" B="5" E="6" Order="1"/>`);

  it.each(["Ar", "Ac", "Pr", "Ts"])("imports Element=\"%s\" as the literal label Ph", async (element) => {
    const imported = await chemistry(openChemDraftPayload(unspecified(element)));
    expect(imported.atoms).toEqual(["Cl", "Ph{literal}"]);
  });

  it.each(["Ar", "Ac", "Pr", "Ts"])("keeps Element=\"%s\" as the label Ph through a CDX save and reopen", async (element) => {
    const first = openChemDraftPayload(unspecified(element));
    const reopened = importCdx(exportDocumentToCdx(first.document!, { embedNativePayload: false }).bytes);
    expect(await chemistry(reopened)).toEqual(await chemistry(first));
  });

  it.each(["Ar", "Ac", "Pr", "Ts"])("writes the source CDXML with Element=\"%s\" to CDX as the import reads it", async (element) => {
    const reopened = importCdx(writeCdx(tree(unspecified(element))));
    expect(await chemistry(reopened)).toEqual(await chemistry(openChemDraftPayload(unspecified(element))));
  });

  // No <t>: the import reads the label from GenericNickname, so the writer must keep it.
  const nicknamed = (element: string) => page(
    `<n id="5" p="0 0" NodeType="Unspecified" Element="${element}" GenericNickname="Ph"/><n id="6" p="10 0" Element="17"/><b id="7" B="5" E="6" Order="1"/>`);

  it.each(["Ar", "Ac", "Pr", "Ts"])("imports Element=\"%s\" with GenericNickname Ph and no text as the label Ph", async (element) => {
    expect((await chemistry(openChemDraftPayload(nicknamed(element)))).atoms).toEqual(["Cl", "Ph{literal}"]);
  });

  it.each(["Ar", "Ac", "Pr", "Ts"])("writes Element=\"%s\" with GenericNickname Ph and no text to CDX as the import reads it", async (element) => {
    const warnings: CdxWarning[] = [];
    const bytes = writeCdx(tree(nicknamed(element)), warnings);
    const written = nodes(readCdx(bytes)).find((node) => node.attrs.id === "5");
    expect(written?.attrs).toMatchObject({ NodeType: "GenericNickname", GenericNickname: "Ph" });
    expect(written?.attrs.Element).toBeUndefined();
    const message = warnings.find((warning) => warning.code === "cdx.atom_label_unexpanded")?.message;
    expect(message).toContain('label "Ph" on node 5');
    expect(message).toContain(`Its Element "${element}" is read as a label, not an element, and was not written; the node's own label "Ph" was kept.`);
    expect(message).not.toContain(`label "${element}"`);
    expect(await chemistry(importCdx(bytes))).toEqual(await chemistry(openChemDraftPayload(nicknamed(element))));
  });

  it("names only the Element label when the node has no label of its own", () => {
    const warnings: CdxWarning[] = [];
    writeCdx(tree(page('<n id="5" p="0 0" Element="Ar"/><n id="6" p="10 0" Element="17"/><b id="7" B="5" E="6" Order="1"/>')), warnings);
    const message = warnings.find((warning) => warning.code === "cdx.atom_label_unexpanded")?.message;
    expect(message).toContain('label "Ar" on node 5');
    expect(message).not.toContain("was not written");
  });

  it("still imports an Unspecified node that names an element as that element", async () => {
    const imported = await chemistry(openChemDraftPayload(unspecified("8")));
    expect(imported.atoms).toEqual(["Cl", "O"]);
  });
});

describe("the warning for a NodeType the CDXML import does not read", () => {
  const written = (node: string) => {
    const warnings: CdxWarning[] = [];
    writeCdx(tree(page(`${node}<n id="6" p="10 0" Element="17"/><b id="7" B="5" E="6" Order="1"/>`)), warnings);
    return warnings.find((warning) => warning.code === "cdx.node_type_not_written")?.message;
  };

  it("says an ordinary node was written without a NodeType, and states the number range", () => {
    const message = written('<n id="5" p="0 0" NodeType="65536" Element="6"/>');
    expect(message).toContain('NodeType="65536"');
    expect(message).toContain("a plain number from 0 to 65535 without leading zeros");
    expect(message).toContain("so the node was written without a NodeType, as the ordinary node it imports as.");
  });

  it("says a label node was written as a generic nickname", () => {
    const message = written('<n id="5" p="0 0" NodeType="012" Element="Ar"/>');
    expect(message).toContain('NodeType="012"');
    expect(message).toContain('so the node was written with NodeType GenericNickname, because its Element "Ar" is read as a label, not an element.');
    expect(message).not.toContain("without a NodeType");
  });

  it("says a label node holding an expansion was written as a nickname", () => {
    const message = written('<n id="5" p="0 0" NodeType="nickname" Element="Ar"><fragment id="8"><n id="9" p="0 0" Element="6"/>' +
      '<n id="10" p="-10 0" NodeType="ExternalConnectionPoint"/><b id="11" B="10" E="9"/></fragment></n>');
    expect(message).toContain('so the node was written with NodeType Nickname, because its Element "Ar" is read as a label, not an element.');
  });
});
