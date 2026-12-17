import { describe, expect, it } from "vitest";
import type { ChemDraftDocument, MoleculeObject } from "@chemdraft/chem-core";
import { cdxElementFromOrderedTree, readCdx, writeCdx, type CdxElement, type CdxWarning } from "./cdxBinary";
import { parseCdxml } from "./cdxmlXml";
import { exportDocumentToCdx, exportDocumentToCdxml, importCdx, openChemDraftPayload } from "./index";

// A file must reopen with the chemistry and label it was read with, or the export must say what
// changed (AGENTS.md §7, §11). Each case below imports CDXML, writes CDXML or CDX, and reopens.

type Opened = ReturnType<typeof openChemDraftPayload>;
const page = (body: string) => `<CDXML><page id="1"><fragment id="2">${body}</fragment></page></CDXML>`;
// The parser the importer uses, so CDATA reaches the tree as the importer sees it.
const tree = (xml: string) => cdxElementFromOrderedTree(parseCdxml(xml));
const codes = (result: { warnings: readonly { code: string }[] }) => result.warnings.map((warning) => warning.code);

function moleculeOf(result: Opened | { document?: unknown }): MoleculeObject {
  const document = result.document as ChemDraftDocument | undefined;
  const molecule = document?.pages[0]?.objects.find((object): object is MoleculeObject => object.type === "molecule");
  if (!molecule) throw new Error("Expected a molecule");
  return molecule;
}

/** Atoms and bonds, order-free: element, isotope, charge, literal-label and group flags. */
function chemistry(result: Opened) {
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
      `${superatom.label}:${(superatom.atomIds ?? []).map(label).sort().join(",")}`).sort()
  };
}

function nodes(root: CdxElement): CdxElement[] {
  return [...(root.name === "n" ? [root] : []), ...root.kids.flatMap(nodes)];
}

describe("clearing the isotope on a kept Pr atom inside an abbreviation", () => {
  // The body atom states Element="Pr" and Isotope="141", so it is praseodymium-141, never n-propyl.
  // The abbreviation expands and the atom keeps its source record for the visible export.
  const source = page(`
    <n id="9" p="0 0" NodeType="Nickname"><t><s>G</s></t><fragment id="19">
      <n id="20" p="0 0" Element="Pr" Isotope="141"/>
      <n id="25" p="-10 0" NodeType="ExternalConnectionPoint"/><b id="26" B="25" E="20" Order="1"/>
    </fragment></n>
    <n id="3" p="30 0" Element="17"/><b id="4" B="9" E="3" Order="1"/>`);

  function clearedIsotope(): ChemDraftDocument {
    const document = structuredClone(openChemDraftPayload(source).document!) as ChemDraftDocument;
    const praseodymium = moleculeOf({ document }).atoms.find((atom) => atom.element === "Pr")!;
    delete praseodymium.isotope;
    return document;
  }
  const live = { atoms: ["Cl", "Pr"], bonds: ["Cl-Pr:single"] };

  it("imports praseodymium-141", () => {
    expect(chemistry(openChemDraftPayload(source))).toMatchObject({ atoms: ["Cl", "Pr[141]"], bonds: ["Cl-Pr[141]:single"] });
  });

  it("writes the live praseodymium as its atomic number in visible CDXML, which reopens as praseodymium", () => {
    const saved = exportDocumentToCdxml(clearedIsotope(), { embedNativePayload: false });
    const written = nodes(tree(saved.contents)).find((node) => node.attrs.Element === "59");
    expect(written?.attrs.Isotope).toBeUndefined();
    expect(nodes(tree(saved.contents)).some((node) => node.attrs.Element === "Pr")).toBe(false);
    expect(chemistry(openChemDraftPayload(saved.contents))).toMatchObject(live);
  });

  it("reopens from CDX as praseodymium, not as an n-propyl nickname", () => {
    const saved = exportDocumentToCdx(clearedIsotope(), { embedNativePayload: false });
    expect(codes(saved)).not.toContain("cdx.atom_label_unexpanded");
    expect(chemistry(importCdx(saved.bytes))).toMatchObject(live);
  });

  it("keeps an unedited source atom as written", () => {
    const saved = exportDocumentToCdxml(openChemDraftPayload(source).document!, { embedNativePayload: false });
    expect(nodes(tree(saved.contents)).find((node) => node.attrs.Isotope === "141")?.attrs.Element).toBe("Pr");
    expect(chemistry(openChemDraftPayload(saved.contents))).toMatchObject({ atoms: ["Cl", "Pr[141]"] });
  });
});

describe("an Element=\"Ac\" Charge=\"1\" acylium through CDX", () => {
  const acylium = { atoms: ["Ac(1){literal}{group}"] };
  // CDX holds only an atomic number in Element, so the acylium reading cannot be written. The
  // export says so, and the reopened node is the text label "Ac" without the group marker.
  const reopenedWithoutGroup = { atoms: ["Ac(1){literal}"] };
  const lostWarning = (node: string) => expect.objectContaining({
    code: "cdx.acylium_label_not_preserved",
    message: expect.stringContaining(`node ${node} has Element "Ac" with charge +1, which ChemDraft reads as the acylium ion`)
  });

  describe.each([
    ["a kept, unbonded node with a nested fragment", page(`
      <n id="9" p="0 0" Element="Ac" Charge="1"><fragment id="19">
        <n id="20" p="0 0" Element="8"/>
        <n id="25" p="-10 0" NodeType="ExternalConnectionPoint"/><b id="26" B="25" E="20" Order="1"/>
      </fragment></n>`)],
    ["an Element-only Unspecified node", page('<n id="9" p="0 0" NodeType="Unspecified" Element="Ac" Charge="1"/>')]
  ])("%s", (_name, source) => {
    it("imports the acylium ion as a group", () => {
      expect(chemistry(openChemDraftPayload(source))).toMatchObject(acylium);
    });

    it("warns when the source CDXML is written to CDX, and reopens without the group reading", () => {
      const warnings: CdxWarning[] = [];
      const bytes = writeCdx(tree(source), warnings);
      expect(warnings).toContainEqual(lostWarning("9"));
      expect(chemistry(importCdx(bytes))).toMatchObject(reopenedWithoutGroup);
    });

    it("warns when the document is saved to CDX, and reopens without the group reading", () => {
      const saved = exportDocumentToCdx(openChemDraftPayload(source).document!, { embedNativePayload: false });
      expect(codes(saved)).toContain("cdx.acylium_label_not_preserved");
      expect(chemistry(importCdx(saved.bytes))).toMatchObject(reopenedWithoutGroup);
    });

    it("keeps the acylium ion through a visible CDXML save", () => {
      const saved = exportDocumentToCdxml(openChemDraftPayload(source).document!, { embedNativePayload: false });
      expect(chemistry(openChemDraftPayload(saved.contents))).toMatchObject(acylium);
    });
  });

  it.each([
    ["a node whose own label the import reads", '<n id="9" p="0 0" NodeType="Unspecified" Element="Ac" GenericNickname="Ac" Charge="1"/>', "Ac(1){literal}"],
    ["an uncharged Ac label", '<n id="9" p="0 0" NodeType="Unspecified" Element="Ac"/>', "Ac{literal}"]
  ])("does not warn for %s, which is not read as the acylium ion", (_name, node, atom) => {
    const source = page(node);
    expect(chemistry(openChemDraftPayload(source)).atoms).toEqual([atom]);
    const warnings: CdxWarning[] = [];
    const bytes = writeCdx(tree(source), warnings);
    expect(warnings.map((warning) => warning.code)).not.toContain("cdx.acylium_label_not_preserved");
    expect(chemistry(importCdx(bytes)).atoms).toEqual([atom]);
  });
});

describe("a declared connection-point Element on a document save without the native payload", () => {
  // OMe expands; its connection point declares Element="Ar", which the import reports as not drawn.
  const source = page(`
    <n id="9" p="0 0" NodeType="Nickname"><t><s>OMe</s></t><fragment id="19">
      <n id="20" p="0 0" Element="8"/><n id="21" p="10 0"/>
      <n id="25" p="-10 0" NodeType="ExternalConnectionPoint" Element="Ar"/>
      <b id="26" B="25" E="20" Order="1"/><b id="27" B="20" E="21" Order="1"/>
    </fragment></n>
    <n id="3" p="-30 0" Element="17"/><b id="4" B="9" E="3" Order="1"/>`);
  const pointOf = (root: CdxElement) => nodes(root).find((node) => node.attrs.NodeType === "ExternalConnectionPoint");

  it("keeps the declared Element on the rebuilt connection point in visible CDXML, with the report on reopen", () => {
    const first = openChemDraftPayload(source);
    const saved = exportDocumentToCdxml(first.document!, { embedNativePayload: false });
    expect(pointOf(tree(saved.contents))?.attrs.Element).toBe("Ar");
    const reopened = openChemDraftPayload(saved.contents);
    expect(codes(reopened)).toContain("cdxml.connection_point_atom_not_drawn");
    expect(codes(reopened)).not.toContain("cdxml.abbreviation_not_expanded");
    expect(chemistry(reopened)).toEqual(chemistry(first));
  });

  it("keeps the declared Element as argon in CDX, with the report on reopen", () => {
    const first = openChemDraftPayload(source);
    const saved = exportDocumentToCdx(first.document!, { embedNativePayload: false });
    expect(pointOf(readCdx(saved.bytes))?.attrs.Element).toBe("18");
    const reopened = importCdx(saved.bytes);
    expect(codes(reopened)).toContain("cdxml.connection_point_atom_not_drawn");
    expect(chemistry(reopened)).toEqual(chemistry(first));
  });

  it("writes a plain connection point unchanged", () => {
    const plain = source.replace(' Element="Ar"', "");
    const saved = exportDocumentToCdxml(openChemDraftPayload(plain).document!, { embedNativePayload: false });
    expect(pointOf(tree(saved.contents))?.attrs).toEqual({ id: expect.any(String), NodeType: "ExternalConnectionPoint" });
    expect(codes(openChemDraftPayload(saved.contents))).not.toContain("cdxml.connection_point_atom_not_drawn");
  });
});

describe("a node label held in CDATA", () => {
  // Element="Ar" is the aryl label here, GenericNickname is "Me" and the node's text is Ph, in CDATA.
  // The import reads the text, Ph; the CDX writer must pick the same label.
  const source = page(`<n id="5" p="0 0" NodeType="Unspecified" Element="Ar" GenericNickname="Me"><t><s><![CDATA[Ph]]></s></t></n>` +
    '<n id="6" p="10 0" Element="17"/><b id="7" B="5" E="6" Order="1"/>');
  const ph = { atoms: ["Cl", "Ph{literal}"], bonds: ["Cl-Ph{literal}:single"] };

  it("imports the CDATA text as the label", () => {
    expect(chemistry(openChemDraftPayload(source))).toMatchObject(ph);
  });

  it("keeps the CDATA text in the codec tree", () => {
    const label = nodes(tree(source)).find((node) => node.attrs.id === "5")?.kids.find((kid) => kid.name === "t");
    expect(label?.kids[0]).toMatchObject({ name: "s", text: "Ph" });
  });

  it("writes the source CDXML to CDX with the same label, and names it in the warning", () => {
    const warnings: CdxWarning[] = [];
    const bytes = writeCdx(tree(source), warnings);
    const message = warnings.find((warning) => warning.code === "cdx.atom_label_unexpanded")?.message;
    expect(message).toContain('label "Ph" on node 5');
    expect(message).toContain('the node\'s own label "Ph" was kept');
    expect(message).not.toContain('"Me"');
    expect(chemistry(importCdx(bytes))).toMatchObject(ph);
  });

  it("reopens as Ph after a document save to CDX", () => {
    const saved = exportDocumentToCdx(openChemDraftPayload(source).document!, { embedNativePayload: false });
    expect(chemistry(importCdx(saved.bytes))).toMatchObject(ph);
  });
});
