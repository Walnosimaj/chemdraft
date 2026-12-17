import { describe, expect, it } from "vitest";
import type { ChemDraftDocument, MoleculeObject } from "@chemdraft/chem-core";
import { cdxElementFromOrderedTree, readCdx, writeCdx, type CdxElement, type CdxWarning } from "./cdxBinary";
import { parseCdxml } from "./cdxmlXml";
import { exportDocumentToCdx, exportDocumentToCdxml, importCdx, openChemDraftPayload } from "./index";

// CDXML import -> CDXML or CDX save -> reopen must give the structure and labels the import gave,
// or the save must say what changed (AGENTS.md §7, §11).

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

const elements = (result: Opened) => moleculeOf(result).atoms.map((atom) => atom.element).sort();

/** Atoms, order-free: element, isotope, charge, literal-label and group flags. */
const atoms = (result: Opened | { document?: unknown }) => moleculeOf(result).atoms.map((atom) =>
  `${atom.element}${atom.isotope === undefined ? "" : `[${atom.isotope}]`}${atom.formalCharge ? `(${atom.formalCharge})` : ""}` +
  `${atom.labelLiteral ? "{literal}" : ""}${atom.labelAsGroup ? "{group}" : ""}`).sort();

function nodes(root: CdxElement): CdxElement[] {
  return [...(root.name === "n" ? [root] : []), ...root.kids.flatMap(nodes)];
}

const textOf = (element: CdxElement): string => element.text + element.kids.map(textOf).join("");
/** Each node's own label text (its <t>), for nodes that carry one. */
const labels = (root: CdxElement) => nodes(root).flatMap((node) => node.kids.filter((kid) => kid.name === "t").map(textOf));

/** A ChemDraft document edited after import: the molecule's atoms pass through `edit`. */
function edited(source: string, edit: (atom: MoleculeObject["atoms"][number]) => void) {
  const document = structuredClone(openChemDraftPayload(source).document) as ChemDraftDocument;
  const molecule = moleculeOf({ document });
  molecule.atoms.forEach(edit);
  return document;
}

describe("a typed node whose Element is text naming no element", () => {
  // A connection point is missing, so the bonded node cannot be expanded and is kept as one atom.
  // Its Element "1x" names no element, so the import shows the unknown atom "*", never the text.
  const keptNode = (nodeType: string) => page(`
    <n id="3" p="0 0" NodeType="${nodeType}" Element="1x"><fragment id="19">
      <n id="20" p="0 0" Element="8"/><n id="21" p="10 0"/><b id="27" B="20" E="21"/>
    </fragment></n>
    <n id="4" p="30 0" Element="17"/><b id="5" B="3" E="4"/>`);

  describe.each(["Nickname", "Fragment", "Unspecified"])("NodeType %s with a kept nested fragment", (nodeType) => {
    const source = keptNode(nodeType);

    it("imports as the unknown atom", () => {
      expect(elements(openChemDraftPayload(source))).toEqual(["*", "Cl"]);
    });

    it("reopens as the unknown atom when the source CDXML is written to CDX, and says the Element was not written", () => {
      const warnings: CdxWarning[] = [];
      const bytes = writeCdx(tree(source), warnings);
      expect(labels(readCdx(bytes))).toEqual(["*"]);
      expect(elements(importCdx(bytes))).toEqual(["*", "Cl"]);
      expect(warnings).toContainEqual(expect.objectContaining({
        code: "cdx.element_spelling_not_written",
        message: expect.stringContaining('Element="1x" on node 3 names no element as the CDXML import reads it, so it was not written; ' +
          'the node holds a fragment and no label of its own, so it was written with the label "*": ChemDraft imports it as the unknown atom "*" ' +
          'when the fragment is not expanded')
      }));
    });

    it("reopens as the unknown atom after a document save to CDX or CDXML", () => {
      const document = openChemDraftPayload(source).document!;
      const cdx = exportDocumentToCdx(document, { embedNativePayload: false });
      expect(codes(cdx)).toContain("cdx.element_spelling_not_written");
      expect(elements(importCdx(cdx.bytes))).toEqual(["*", "Cl"]);
      const cdxml = exportDocumentToCdxml(document, { embedNativePayload: false });
      expect(elements(openChemDraftPayload(cdxml.contents))).toEqual(["*", "Cl"]);
    });
  });

  it("says an expanded abbreviation with no label imports as its atoms with no label, not as \"*\"", () => {
    const source = page(`
      <n id="3" p="0 0" NodeType="Nickname" Element="1x"><fragment id="19">
        <n id="20" p="0 0" Element="8"/><n id="21" p="10 0"/><n id="22" p="20 0" NodeType="ExternalConnectionPoint"/>
        <b id="27" B="20" E="21"/><b id="28" B="21" E="22"/>
      </fragment></n>
      <n id="4" p="30 0" Element="17"/><b id="5" B="3" E="4"/>`);
    const imported = openChemDraftPayload(source);
    expect(elements(imported)).toEqual(["C", "Cl", "O"]);
    expect(moleculeOf(imported).superatoms ?? []).toEqual([]);
    const warnings: CdxWarning[] = [];
    const bytes = writeCdx(tree(source), warnings);
    const reopened = importCdx(bytes);
    expect(elements(reopened)).toEqual(["C", "Cl", "O"]);
    expect(moleculeOf(reopened).superatoms?.map((superatom) => superatom.label)).toEqual(["*"]);
    expect(warnings.filter((warning) => warning.code === "cdx.element_spelling_not_written").map((warning) => warning.message)).toEqual([
      'CDX export: Element="1x" on node 3 names no element as the CDXML import reads it, so it was not written; ' +
        'the node holds a fragment and no label of its own, so it was written with the label "*": ChemDraft imports it as the unknown atom "*" ' +
        'when the fragment is not expanded, and otherwise as the fragment\'s atoms with no label, which reopen from CDX as an abbreviation labelled "*".'
    ]);
  });

  it("writes a plain node's Element \"1x\" as the unknown atom it imports as, not as the label \"1x\"", () => {
    const source = page('<n id="3" p="0 0" Element="1x"/><n id="4" p="30 0" Element="17"/><b id="5" B="3" E="4"/>');
    expect(elements(openChemDraftPayload(source))).toEqual(["*", "Cl"]);
    const warnings: CdxWarning[] = [];
    const bytes = writeCdx(tree(source), warnings);
    expect(labels(readCdx(bytes))).toEqual(["*"]);
    expect(elements(importCdx(bytes))).toEqual(["*", "Cl"]);
    expect(warnings.map((warning) => warning.code)).toContain("cdx.element_spelling_not_written");
  });

  it("keeps a label-kind node's own label and does not report its Element twice", () => {
    // A Nickname with no text reads as "*" through its label kind; nothing new is written or warned.
    const source = page('<n id="3" p="0 0" NodeType="Nickname" Element="1x"/><n id="4" p="30 0" Element="17"/><b id="5" B="3" E="4"/>');
    const warnings: CdxWarning[] = [];
    const bytes = writeCdx(tree(source), warnings);
    expect(elements(importCdx(bytes))).toEqual(elements(openChemDraftPayload(source)));
    expect(warnings.map((warning) => warning.code)).not.toContain("cdx.element_spelling_not_written");
  });

  it("still writes text the import reads as an element symbol (\"Foo\") as that label", () => {
    const source = keptNode("Nickname").replace('Element="1x"', 'Element="Foo"');
    const warnings: CdxWarning[] = [];
    const bytes = writeCdx(tree(source), warnings);
    expect(elements(importCdx(bytes))).toEqual(elements(openChemDraftPayload(source)));
    expect(elements(importCdx(bytes))).toEqual(["Cl", "Foo"]);
    expect(warnings.map((warning) => warning.code)).not.toContain("cdx.element_spelling_not_written");
  });

  // An empty label object (<t/>, or runs holding only whitespace) must not reopen from CDX as
  // carbon: the label the writer chose ("*") is written into it, as the warning says.
  describe.each([
    ["<t/>", '<t id="30"/>'],
    ["an empty run", '<t id="30"><s font="3" size="10"></s></t>'],
    ["a whitespace run", '<t id="30"><s font="3" size="10">  </s></t>']
  ])("a kept nested fragment and %s", (_shape, labelObject) => {
    describe.each([["with", ' Charge="1"'], ["without", ""]])("%s a charge", (_has, charge) => {
      it.each(["Nickname", "Fragment", "Unspecified"])("NodeType %s reopens from CDX as the unknown atom, as the warning says", (nodeType) => {
        const source = keptNode(nodeType).replace('Element="1x">', `Element="1x"${charge}>${labelObject}`);
        const imported = openChemDraftPayload(source);
        expect(elements(imported)).toEqual(["*", "Cl"]);
        const warnings: CdxWarning[] = [];
        const bytes = writeCdx(tree(source), warnings);
        expect(labels(readCdx(bytes))).toEqual(["*"]);
        const reopened = importCdx(bytes);
        expect(elements(reopened)).toEqual(["*", "Cl"]);
        const charges = (result: Opened | { document?: unknown }) => moleculeOf(result).atoms.map((atom) => `${atom.element}(${atom.formalCharge ?? 0})`).sort();
        expect(charges(reopened)).toEqual(charges(imported));
        expect(charges(reopened)).toContain(charge ? "*(1)" : "*(0)");
        expect(warnings).toContainEqual(expect.objectContaining({
          code: "cdx.element_spelling_not_written",
          message: expect.stringContaining('Element="1x" on node 3 names no element as the CDXML import reads it, so it was not written; ' +
            'the node holds a fragment and no label of its own, so it was written with the label "*"')
        }));
      });
    });
  });

  it("writes the unknown atom into a plain node's empty <t/>", () => {
    const source = page('<n id="3" p="0 0" Element="1x"><t id="30"/></n><n id="4" p="30 0" Element="17"/><b id="5" B="3" E="4"/>');
    expect(elements(openChemDraftPayload(source))).toEqual(["*", "Cl"]);
    const warnings: CdxWarning[] = [];
    const bytes = writeCdx(tree(source), warnings);
    expect(labels(readCdx(bytes))).toEqual(["*"]);
    expect(elements(importCdx(bytes))).toEqual(["*", "Cl"]);
    expect(warnings.map((warning) => warning.code)).toContain("cdx.element_spelling_not_written");
  });

  it("writes an Element read as a label into an empty <t/> (\"Foo\" with a kept fragment)", () => {
    const source = keptNode("Nickname").replace('Element="1x">', 'Element="Foo"><t id="30"/>');
    const warnings: CdxWarning[] = [];
    const bytes = writeCdx(tree(source), warnings);
    expect(labels(readCdx(bytes))).toEqual(["Foo"]);
    expect(elements(importCdx(bytes))).toEqual(elements(openChemDraftPayload(source)));
    expect(elements(importCdx(bytes))).toEqual(["Cl", "Foo"]);
  });
});

describe("an unbonded typed group node with a nested fragment, once an edit makes it expandable", () => {
  // Its charge keeps the group unexpanded on import. Clearing the charge would make the kept
  // fragment expand on reopen, so the fragment is not written; the node must keep its typed kind,
  // or its text "Ar" reopens as carbon (no Element) or as its Element "Ac".
  const body = `<fragment id="19">
      <n id="20" p="0 0" Element="8"/><n id="21" p="10 0"/>
      <n id="25" p="-10 0" NodeType="ExternalConnectionPoint"/><b id="26" B="25" E="20"/><b id="27" B="20" E="21"/>
    </fragment>`;
  const group = (nodeType: string, element: string) =>
    page(`<n id="3" p="0 0" NodeType="${nodeType}"${element} Charge="1"><t><s>Ar</s></t>${body}</n>`);

  describe.each([
    ["Nickname", ""], ["Fragment", ""], ["Unspecified", ""],
    ["Nickname", ' Element="Ac"'], ["Fragment", ' Element="Ac"'], ["Unspecified", ' Element="Ac"']
  ])("NodeType %s%s", (nodeType, element) => {
    const source = group(nodeType, element);
    const unchargedDocument = () => edited(source, (atom) => { atom.formalCharge = 0; });

    it("imports the label, unexpanded", () => {
      expect(atoms(openChemDraftPayload(source))).toEqual(["Ar(1){literal}"]);
    });

    it("keeps its kind and label through a CDXML save, without the stale fragment", () => {
      const saved = exportDocumentToCdxml(unchargedDocument(), { embedNativePayload: false });
      const written = nodes(tree(saved.contents)).find((node) => node.kids.some((kid) => kid.name === "t"))!;
      expect(written.attrs.NodeType).toBe(nodeType);
      expect(written.kids.some((kid) => kid.name === "fragment")).toBe(false);
      expect(codes(saved)).toContain("cdxml.abbreviation_expansion_not_written");
      expect(atoms(openChemDraftPayload(saved.contents))).toEqual(["Ar{literal}"]);
    });

    it("keeps its label through a CDX save", () => {
      const saved = exportDocumentToCdx(unchargedDocument(), { embedNativePayload: false });
      expect(atoms(importCdx(saved.bytes))).toEqual(["Ar{literal}"]);
    });
  });

  it("writes the live atom when the source kind cannot hold it: an element node reopens as that element", () => {
    const source = page(`<n id="3" p="0 0" NodeType="Nickname" Element="8" Charge="1">${body}</n>`);
    expect(atoms(openChemDraftPayload(source))).toEqual(["O(1)"]);
    const saved = exportDocumentToCdxml(edited(source, (atom) => { atom.formalCharge = 0; }), { embedNativePayload: false });
    expect(atoms(openChemDraftPayload(saved.contents))).toEqual(["O"]);
  });

  describe.each(["Nickname", "Fragment", "Unspecified"])("the acylium ion on NodeType %s", (nodeType) => {
    // Unchanged by an edit, the group marker stays in CDXML; CDX cannot hold it and says so.
    const source = page(`<n id="3" p="0 0" NodeType="${nodeType}" Element="Ac" Charge="1">${body}</n>`);

    it("keeps the group marker through a CDXML save and warns in CDX", () => {
      const document = openChemDraftPayload(source).document!;
      expect(atoms({ document })).toEqual(["Ac(1){literal}{group}"]);
      const cdxml = exportDocumentToCdxml(document, { embedNativePayload: false });
      expect(atoms(openChemDraftPayload(cdxml.contents))).toEqual(["Ac(1){literal}{group}"]);
      const cdx = exportDocumentToCdx(document, { embedNativePayload: false });
      expect(codes(cdx)).toContain("cdx.acylium_label_not_preserved");
      const warnings: CdxWarning[] = [];
      writeCdx(tree(source), warnings);
      expect(warnings.map((warning) => warning.code)).toContain("cdx.acylium_label_not_preserved");
    });
  });
});

describe("a kept label after its atom's isotope is edited", () => {
  // The methyl carbon is a node inside the expanded O13CH3, so its source node and text are kept.
  const methoxy = (label: string) => page(`
    <n id="8" p="0 0" NodeType="Nickname"><t><s>O13CH3</s></t><fragment id="18">
      <n id="10" p="0 0" Element="8"/>
      <n id="11" p="-10 0" NodeType="ExternalConnectionPoint"/><b id="12" B="11" E="10"/>
      <n id="9" p="10 0" Element="6" Isotope="13"><t>${label}</t></n><b id="13" B="10" E="9"/>
    </fragment></n>
    <n id="3" p="30 0" Element="17"/><b id="4" B="8" E="3" Order="1"/>`);
  const methyl = (label: string, isotope: number | undefined) => edited(methoxy(label), (atom) => {
    if (atom.isotope === undefined) return;
    if (isotope === undefined) delete atom.isotope; else atom.isotope = isotope;
  });
  const methylLabel = (root: CdxElement) => labels(root).filter((text) => text !== "O13CH3");

  it.each([
    [14, ["14CH3"], ["C[14]", "Cl", "O"]],
    [undefined, ["CH3"], ["C", "Cl", "O"]]
  ] as const)("writes the label for isotope %s in CDXML and CDX", (isotope, label, reopened) => {
    const document = methyl("<s>13CH3</s>", isotope);
    const cdxml = exportDocumentToCdxml(document, { embedNativePayload: false });
    expect(methylLabel(tree(cdxml.contents))).toEqual(label);
    expect(atoms(openChemDraftPayload(cdxml.contents))).toEqual(reopened);
    expect(codes(cdxml)).not.toContain("cdxml.atom_snapshot_attribute_not_written");
    const cdx = exportDocumentToCdx(document, { embedNativePayload: false });
    expect(methylLabel(readCdx(cdx.bytes))).toEqual(label);
    expect(atoms(importCdx(cdx.bytes))).toEqual(reopened);
  });

  it("rewrites a superscript mass run in place and keeps its formatting", () => {
    const changed = exportDocumentToCdxml(methyl('<s face="64">13</s><s>CH3</s>', 14), { embedNativePayload: false });
    const node = nodes(tree(changed.contents)).find((candidate) => candidate.attrs.Isotope === "14")!;
    const runs = node.kids.find((kid) => kid.name === "t")!.kids.filter((kid) => kid.name === "s");
    expect(runs.map((run) => [run.attrs.face, textOf(run)])).toEqual([["64", "14"], [undefined, "CH3"]]);

    const cleared = exportDocumentToCdxml(methyl('<s face="64">13</s><s>CH3</s>', undefined), { embedNativePayload: false });
    expect(methylLabel(tree(cleared.contents))).toEqual(["CH3"]);
  });

  it("rewrites Unicode superscript digits as superscript digits", () => {
    const saved = exportDocumentToCdxml(methyl("<s>¹³CH3</s>", 14), { embedNativePayload: false });
    expect(methylLabel(tree(saved.contents))).toEqual(["¹⁴CH3"]);
  });

  it("leaves text that draws no mass number as written", () => {
    const saved = exportDocumentToCdxml(methyl("<s>CH3</s>", 14), { embedNativePayload: false });
    expect(methylLabel(tree(saved.contents))).toEqual(["CH3"]);
    expect(codes(saved)).not.toContain("cdxml.atom_snapshot_attribute_not_written");
  });

  it("warns when the label cannot be read as the element's label, and writes it unchanged", () => {
    const saved = exportDocumentToCdxml(methyl("<s>13Me</s>", 14), { embedNativePayload: false });
    expect(methylLabel(tree(saved.contents))).toEqual(["13Me"]);
    expect(saved.warnings).toContainEqual(expect.objectContaining({
      code: "cdxml.atom_snapshot_attribute_not_written",
      message: expect.stringContaining('the isotope was changed to 14, but its label text "13Me" cannot be read as a label of C, ' +
        "so ChemDraft could not check or rewrite any mass number in it; it was written unchanged and may not show the atom's mass number 14.")
    }));
  });

  it("says unreadable text may still show the old mass number once the isotope is cleared", () => {
    const saved = exportDocumentToCdxml(methyl("<s>13Me</s>", undefined), { embedNativePayload: false });
    expect(methylLabel(tree(saved.contents))).toEqual(["13Me"]);
    expect(saved.warnings).toContainEqual(expect.objectContaining({
      code: "cdxml.atom_snapshot_attribute_not_written",
      message: expect.stringContaining('the isotope was cleared, but its label text "13Me" cannot be read as a label of C, ' +
        "so ChemDraft could not check or rewrite any mass number in it; it was written unchanged and may still show a mass number the atom no longer has.")
    }));
  });
});
