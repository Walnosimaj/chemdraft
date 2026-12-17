import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { ChemDraftDocument, MoleculeObject } from "@chemdraft/chem-core";
import { cdxElementFromOrderedTree, readCdx, writeCdx, type CdxElement, type CdxWarning } from "./cdxBinary";
import { parseCdxml } from "./cdxmlXml";
import { cdxmlNodeLabelRead } from "./cdxmlNodeReading";
import { exportDocumentToCdx, exportDocumentToCdxml, importCdx, openChemDraftPayload } from "./index";

// Round 2 of the CDX/CDXML follow-ups (AGENTS.md §7, §11): a file reopens with the chemistry and
// label it was read with, or the export says what it could not keep.

type Opened = ReturnType<typeof openChemDraftPayload>;
const page = (body: string) => `<CDXML><page id="1"><fragment id="2">${body}</fragment></page></CDXML>`;
const tree = (xml: string) => cdxElementFromOrderedTree(parseCdxml(xml));
const codes = (result: { warnings: readonly { code: string }[] }) => result.warnings.map((warning) => warning.code);

function moleculeOf(result: Opened | { document?: unknown }): MoleculeObject {
  const document = result.document as ChemDraftDocument | undefined;
  const molecule = document?.pages[0]?.objects.find((object): object is MoleculeObject => object.type === "molecule");
  if (!molecule) throw new Error("Expected a molecule");
  return molecule;
}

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

const nodes = (root: CdxElement): CdxElement[] => [...(root.name === "n" ? [root] : []), ...root.kids.flatMap(nodes)];
const pointsOf = (root: CdxElement) => nodes(root).filter((node) => node.attrs.NodeType === "ExternalConnectionPoint");

/** An expanded OMe on a chlorine; `point` is its connection point's extra attributes. */
const ome = (point: string) => page(`
  <n id="9" p="0 0" NodeType="Nickname"><t><s>OMe</s></t><fragment id="19">
    <n id="20" p="0 0" Element="8"/><n id="21" p="10 0"/>
    <n id="25" p="-10 0" NodeType="ExternalConnectionPoint"${point}/>
    <b id="26" B="25" E="20" Order="1"/><b id="27" B="20" E="21" Order="1"/>
  </fragment></n>
  <n id="3" p="-30 0" Element="17"/><b id="4" B="9" E="3" Order="1"/>`);
const omeExpanded = { expansions: ["OMe:C,O"], bonds: ["C-O:single", "Cl-O:single"] };

describe("an expanded OMe whose connection point states an Element that names no element", () => {
  const source = ome(' Element="Foo"');

  it("imports as the OMe expansion, with no declared atom to report", () => {
    const opened = openChemDraftPayload(source);
    expect(chemistry(opened)).toMatchObject(omeExpanded);
    expect(codes(opened)).not.toContain("cdxml.connection_point_atom_not_drawn");
  });

  it("does not carry the Element onto the rebuilt connection point in visible CDXML", () => {
    const saved = exportDocumentToCdxml(openChemDraftPayload(source).document!, { embedNativePayload: false });
    expect(pointsOf(tree(saved.contents)).map((point) => point.attrs.Element)).toEqual([undefined]);
    expect(codes(saved)).not.toContain("cdxml.connection_point_declaration_not_written");
    expect(chemistry(openChemDraftPayload(saved.contents))).toMatchObject(omeExpanded);
  });

  it("survives a document save to CDX and reopens as the expansion, not a literal label", () => {
    const saved = exportDocumentToCdx(openChemDraftPayload(source).document!, { embedNativePayload: false });
    expect(codes(saved)).not.toContain("cdx.atom_label_unexpanded");
    expect(pointsOf(readCdx(saved.bytes))).toHaveLength(1);
    const reopened = importCdx(saved.bytes);
    expect(codes(reopened)).not.toContain("cdxml.abbreviation_not_expanded");
    expect(chemistry(reopened)).toMatchObject(omeExpanded);
  });

  it("keeps the connection point a connection point when the source CDXML is written to CDX", () => {
    const warnings: CdxWarning[] = [];
    const bytes = writeCdx(tree(source), warnings);
    expect(warnings.map((warning) => warning.code)).not.toContain("cdx.atom_label_unexpanded");
    const written = pointsOf(readCdx(bytes));
    expect(written).toHaveLength(1);
    expect(written[0]!.attrs.GenericNickname).toBeUndefined();
    expect(chemistry(importCdx(bytes))).toMatchObject(omeExpanded);
  });
});

describe("connection-point declarations the export cannot carry", () => {
  const notWritten = (result: { warnings: readonly { code: string; message: string }[] }) =>
    result.warnings.filter((warning) => warning.code === "cdxml.connection_point_declaration_not_written");

  it("warns when the declared Element names no element", () => {
    const source = ome(' Element="Foo" Isotope="13"');
    expect(codes(openChemDraftPayload(source))).toContain("cdxml.connection_point_atom_not_drawn");
    const saved = exportDocumentToCdxml(openChemDraftPayload(source).document!, { embedNativePayload: false });
    expect(notWritten(saved)).toEqual([expect.objectContaining({
      message: expect.stringContaining('its Element "Foo" names no element')
    })]);
    expect(pointsOf(tree(saved.contents))[0]!.attrs).toEqual({ id: expect.any(String), NodeType: "ExternalConnectionPoint" });
    const cdx = exportDocumentToCdx(openChemDraftPayload(source).document!, { embedNativePayload: false });
    expect(codes(cdx)).toContain("cdxml.connection_point_declaration_not_written");
    expect(chemistry(importCdx(cdx.bytes))).toMatchObject(omeExpanded);
  });

  it("warns when two source connection points share an id", () => {
    const source = page(`
      <n id="9" p="0 0" NodeType="Nickname"><t><s>OMe</s></t><fragment id="19">
        <n id="20" p="0 0" Element="8"/><n id="21" p="10 0"/>
        <n id="25" p="-10 0" NodeType="ExternalConnectionPoint" Element="6" Isotope="13"/>
        <n id="25" p="-10 5" NodeType="ExternalConnectionPoint"/>
        <b id="26" B="25" E="20" Order="1"/><b id="27" B="20" E="21" Order="1"/>
      </fragment></n>
      <n id="3" p="-30 0" Element="17"/><b id="4" B="9" E="3" Order="1"/>`);
    const opened = openChemDraftPayload(source);
    expect(chemistry(opened)).toMatchObject(omeExpanded);
    expect(codes(opened)).toContain("cdxml.connection_point_atom_not_drawn");
    const saved = exportDocumentToCdxml(opened.document!, { embedNativePayload: false });
    expect(notWritten(saved)).toEqual([expect.objectContaining({
      message: expect.stringContaining("has 2 source connection points sharing an id")
    })]);
    expect(pointsOf(tree(saved.contents)).map((point) => point.attrs.Isotope)).toEqual([undefined]);
  });

  it("warns when the group does not attach to the drawing", () => {
    const source = page(`
      <n id="9" p="0 0" NodeType="Nickname"><t><s>OMe</s></t><fragment id="19">
        <n id="20" p="0 0" Element="8"/><n id="21" p="10 0"/>
        <n id="25" p="-10 0" NodeType="ExternalConnectionPoint" Charge="1"/>
        <b id="27" B="20" E="21" Order="1"/>
      </fragment></n>`);
    const opened = openChemDraftPayload(source);
    expect(chemistry(opened).expansions).toEqual(["OMe:C,O"]);
    expect(codes(opened)).toContain("cdxml.connection_point_atom_not_drawn");
    const saved = exportDocumentToCdxml(opened.document!, { embedNativePayload: false });
    expect(notWritten(saved)).toEqual([expect.objectContaining({
      message: expect.stringContaining('abbreviation "OMe" does not attach to the drawing')
    })]);
    expect(pointsOf(tree(saved.contents))).toEqual([]);
  });

  it("carries a declaration it can write, without a warning", () => {
    const saved = exportDocumentToCdxml(openChemDraftPayload(ome(' Element="6" Isotope="13"')).document!, { embedNativePayload: false });
    expect(notWritten(saved)).toEqual([]);
    expect(pointsOf(tree(saved.contents))[0]!.attrs).toMatchObject({ Element: "6", Isotope: "13" });
  });
});

describe("one own-label rule (cdxmlNodeLabelRead)", () => {
  const read = (attributes: Record<string, string>, text?: string, hasFragment = false) =>
    cdxmlNodeLabelRead(attributes, { text, hasFragment });

  it("states when the node's own label is read", () => {
    expect(read({ Element: "Ar" }, "Ph")).toBeUndefined();
    expect(read({ Element: "Ar", GenericNickname: "Me" })).toBeUndefined();
    expect(read({ NodeType: "Unspecified", Element: "Ar" }, " Ph ")).toBe("Ph");
    expect(read({ NodeType: "Unspecified", Element: "8" }, "Ph")).toBeUndefined();
    expect(read({ NodeType: "Unspecified", Element: "Ar" })).toBeUndefined();
    expect(read({ NodeType: "Nickname", Element: "Ar" })).toBe("*");
    expect(read({ NodeType: "GenericNickname", GenericNickname: "Me" }, "")).toBe("Me");
    expect(read({ Element: "Ac", Charge: "1" }, "OMe", true)).toBe("OMe");
    expect(read({ Element: "Ac", Charge: "1" }, undefined, true)).toBeUndefined();
    expect(read({ NodeType: "Nickname", Element: "Pr", Isotope: "141" }, "Pr")).toBeUndefined();
  });
});

describe("a plain node with Element Ar or Ac and text of its own", () => {
  // No NodeType: the import reads the Element, not the node's text or GenericNickname.
  const plain = (attributes: string, label = "") =>
    page(`<n id="5" p="0 0" ${attributes}>${label}</n><n id="6" p="10 0" Element="17"/><b id="7" B="5" E="6" Order="1"/>`);
  const cases = [
    ["<t> text", plain('Element="Ar"', "<t><s>Ph</s></t>"), "Ar{literal}", "Ph"],
    ["GenericNickname", plain('Element="Ar" GenericNickname="Me"'), "Ar{literal}", "Me"],
    ["<t> text, acylium", plain('Element="Ac" Charge="1"', "<t><s>Ph</s></t>"), "Ac(1){literal}{group}", "Ph"],
    ["GenericNickname, acylium", plain('Element="Ac" Charge="1" GenericNickname="Me"'), "Ac(1){literal}{group}", "Me"]
  ] as const;

  describe.each(cases)("(%s)", (_name, source, imported, text) => {
    const reopened = imported.replace("{group}", "");

    it("imports the Element as the label", () => {
      expect(chemistry(openChemDraftPayload(source)).atoms).toEqual(["Cl", imported].sort());
    });

    it("writes the Element's label to CDX, says the text was not read, and reopens with the same label", () => {
      const warnings: CdxWarning[] = [];
      const bytes = writeCdx(tree(source), warnings);
      const message = warnings.find((warning) => warning.code === "cdx.atom_label_unexpanded")?.message;
      expect(message).toContain(`Its own text "${text}" is not read by ChemDraft`);
      const written = nodes(readCdx(bytes)).find((node) => node.attrs.NodeType === "GenericNickname");
      expect(written?.attrs.GenericNickname).toBe(imported.slice(0, 2));
      expect(chemistry(importCdx(bytes)).atoms).toEqual(["Cl", reopened].sort());
    });

    it("reopens with the same label after a document save to CDX", () => {
      const saved = exportDocumentToCdx(openChemDraftPayload(source).document!, { embedNativePayload: false });
      expect(chemistry(importCdx(saved.bytes)).atoms).toEqual(["Cl", reopened].sort());
      expect(codes(saved).includes("cdx.acylium_label_not_preserved")).toBe(imported.includes("{group}"));
    });

    it("keeps the label through a visible CDXML save", () => {
      const saved = exportDocumentToCdxml(openChemDraftPayload(source).document!, { embedNativePayload: false });
      expect(chemistry(openChemDraftPayload(saved.contents)).atoms).toEqual(["Cl", imported].sort());
    });
  });

  it("does not warn about the acylium ion on a label kind with no text, which imports as the unknown atom", () => {
    const source = page('<n id="9" p="0 0" NodeType="Nickname" Element="Ac" Charge="1"/>');
    expect(chemistry(openChemDraftPayload(source)).atoms).toEqual(["*(1){literal}"]);
    const warnings: CdxWarning[] = [];
    const bytes = writeCdx(tree(source), warnings);
    expect(warnings.map((warning) => warning.code)).not.toContain("cdx.acylium_label_not_preserved");
    expect(chemistry(importCdx(bytes)).atoms).toEqual(["*(1){literal}"]);
  });
});

describe("cdx.acylium_label_not_preserved wording", () => {
  const source = page('<n id="9" p="0 0" NodeType="Unspecified" Element="Ac" Charge="1"/>');

  it("is accurate on a CDX save that embeds the ChemDraft document, which reopens the acylium ion intact", () => {
    const saved = exportDocumentToCdx(openChemDraftPayload(source).document!, { embedNativePayload: true });
    const message = saved.warnings.find((warning) => warning.code === "cdx.acylium_label_not_preserved")?.message;
    expect(message).toContain("Where the file embeds the ChemDraft document, ChemDraft reopens the acylium ion intact");
    expect(message).toContain("other readers receive only that nickname with charge +1 and no atomic number");
    expect(message).not.toContain("actinium");
    expect(message).not.toContain("Save as CDXML to keep it");
    expect(chemistry(importCdx(saved.bytes)).atoms).toEqual(["Ac(1){literal}{group}"]);
  });

  it("is listed in the package README with the other warning codes", () => {
    const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
    expect(readme).toContain("`cdx.acylium_label_not_preserved`");
    expect(readme).toContain("`cdxml.connection_point_declaration_not_written`");
  });
});
