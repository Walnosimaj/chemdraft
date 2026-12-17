import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cdxElementFromOrderedTree, readCdx, writeCdx, type CdxElement, type CdxWarning } from "./cdxBinary";
import { parseCdxml } from "./cdxmlXml";
import { exportDocumentToCdx, exportDocumentToCdxml, openChemDraftPayload } from "./index";

// Round 3 of the CDX/CDXML follow-ups (AGENTS.md §7): warnings name what the files hold and say
// what the import actually shows.

const page = (body: string) => `<CDXML><page id="1"><fragment id="2">${body}</fragment></page></CDXML>`;
const tree = (xml: string) => cdxElementFromOrderedTree(parseCdxml(xml));
const nodes = (root: CdxElement): CdxElement[] => [...(root.name === "n" ? [root] : []), ...root.kids.flatMap(nodes)];

/** An expanded OMe on a chlorine with two connection points, the first declaring carbon-13. */
const twoPoints = (first: string, second: string) => page(`
  <n id="9" p="0 0" NodeType="Nickname"><t><s>OMe</s></t><fragment id="19">
    <n id="20" p="0 0" Element="8"/><n id="21" p="10 0"/>
    <n${first} p="-10 0" NodeType="ExternalConnectionPoint" Element="6" Isotope="13"/>
    <n${second} p="-10 5" NodeType="ExternalConnectionPoint"/>
    <b id="26" B="25" E="20" Order="1"/><b id="27" B="20" E="21" Order="1"/>
  </fragment></n>
  <n id="3" p="-30 0" Element="17"/><b id="4" B="9" E="3" Order="1"/>`);

const notWritten = (result: { warnings: readonly { code: string; message: string; sourceObjectId?: string }[] }) =>
  result.warnings.filter((warning) => warning.code === "cdxml.connection_point_declaration_not_written");

describe("cdxml.connection_point_declaration_not_written names the source's own id", () => {
  it("names the id the source file gives the connection point when the group does not attach", () => {
    const source = page(`
      <n id="9" p="0 0" NodeType="Nickname"><t><s>OMe</s></t><fragment id="19">
        <n id="20" p="0 0" Element="8"/><n id="21" p="10 0"/>
        <n id="25" p="-10 0" NodeType="ExternalConnectionPoint" Charge="1"/>
        <b id="27" B="20" E="21" Order="1"/>
      </fragment></n>`);
    const saved = exportDocumentToCdxml(openChemDraftPayload(source).document!, { embedNativePayload: false });
    const warnings = notWritten(saved);
    expect(warnings).toEqual([expect.objectContaining({ sourceObjectId: "25" })]);
    expect(warnings[0]!.message).toMatch(/^Connection point node 25 declares an atom \(Charge="1"\)/);
  });

  it("names the shared id the source file uses when two connection points share it", () => {
    const saved = exportDocumentToCdxml(openChemDraftPayload(twoPoints(' id="25"', ' id="25"')).document!, { embedNativePayload: false });
    expect(notWritten(saved).map((warning) => warning.sourceObjectId)).toEqual(["25"]);
    expect(notWritten(saved)[0]!.message).toMatch(/^Connection point node 25 declares an atom/);
    expect(notWritten(saved)[0]!.message).toContain("has 2 source connection points sharing an id");
  });

  it("does not say that connection points without ids share one", () => {
    const opened = openChemDraftPayload(twoPoints(' id="25"', ' id="25"'));
    // Remove the connection points' ids from the stored source, as an edited native document may.
    const stripIds = (value: unknown): void => {
      if (Array.isArray(value)) { value.forEach(stripIds); return; }
      if (!value || typeof value !== "object") return;
      const record = value as Record<string, unknown>;
      for (const key of ["attrs", ":@"]) {
        const attributes = record[key] as Record<string, unknown> | undefined;
        if (attributes && Object.entries(attributes).some(([name, text]) => /NodeType$/.test(name) && text === "ExternalConnectionPoint")) {
          for (const name of Object.keys(attributes)) if (/(^|_)id$/.test(name)) delete attributes[name];
        }
      }
      Object.values(record).forEach(stripIds);
    };
    const document = opened.document as { pages: { objects: { compatibility?: { unknown: Record<string, unknown> } }[] }[] };
    const stored = document.pages[0]!.objects[0]!.compatibility!.unknown.cdxmlAbbreviations;
    stripIds(stored);
    expect(JSON.stringify(stored)).not.toMatch(/"(@_)?id":"25"/);
    const saved = exportDocumentToCdxml(opened.document!, { embedNativePayload: false });
    const warnings = notWritten(saved);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]!.message).toMatch(/^Connection point node <unnamed> declares an atom/);
    expect(warnings[0]!.message).toContain("has 2 source connection points, ");
    expect(warnings[0]!.message).not.toContain("sharing an id");
  });
});

/** A plain node (no NodeType) with `element` as its Element and the text Ph, bonded to a chlorine. */
const plain = (element: string) =>
  page(`<n id="5" p="0 0" Element="${element}"><t><s>Ph</s></t></n><n id="6" p="10 0" Element="17"/><b id="7" B="5" E="6" Order="1"/>`);
const textNotRead = (result: { warnings: readonly { code: string; message: string; sourceObjectId?: string }[] }) =>
  result.warnings.filter((warning) => warning.code === "cdxml.atom_label_text_not_read");

describe("a plain node's own text the import does not read", () => {
  it("is named, with the node, when the Element is read as the label", () => {
    expect(textNotRead(openChemDraftPayload(plain("Ar")))).toEqual([{
      code: "cdxml.atom_label_text_not_read", sourceObjectId: "5",
      message: `CDXML node 5's own text "Ph" was not imported: the node was imported with its Element "Ar" as the label.`
    }]);
  });

  it("is named, and says the node is the unknown atom, when the Element names no element", () => {
    expect(textNotRead(openChemDraftPayload(plain("1x")))).toEqual([{
      code: "cdxml.atom_label_text_not_read", sourceObjectId: "5",
      message: `CDXML node 5's own text "Ph" was not imported: its Element "1x" names no element, so the node was imported as the unknown atom (*).`
    }]);
  });

  it("names a GenericNickname the import does not read", () => {
    const source = page('<n id="5" p="0 0" Element="Ar" GenericNickname="Me"/>');
    expect(textNotRead(openChemDraftPayload(source)).map((warning) => warning.message)).toEqual([
      `CDXML node 5's own text "Me" was not imported: the node was imported with its Element "Ar" as the label.`
    ]);
  });

  it("is silent when the node's text is its label, when the text is read, and on an ordinary element label", () => {
    for (const source of [
      page('<n id="5" p="0 0" Element="Ar"><t><s>Ar</s></t></n>'),
      page('<n id="5" p="0 0" NodeType="Unspecified" Element="Ar"><t><s>Ph</s></t></n>'),
      page('<n id="5" p="0 0" NodeType="Nickname" Element="Ar"><t><s>Ph</s></t></n>'),
      page('<n id="5" p="0 0" Element="8" NumHydrogens="1"><t><s>OH</s></t></n>'),
      page('<n id="5" p="0 0" Element="Ar"/>')
    ]) expect(textNotRead(openChemDraftPayload(source))).toEqual([]);
  });

  it("is not reported for a node inside an expanded abbreviation, whose stored source keeps the text", () => {
    const source = page(`
      <n id="9" p="0 0" NodeType="Nickname"><t><s>OAr</s></t><fragment id="19">
        <n id="20" p="0 0" Element="8"/><n id="21" p="10 0" Element="Ar"><t><s>Ph</s></t></n>
        <n id="25" p="-10 0" NodeType="ExternalConnectionPoint"/>
        <b id="26" B="25" E="20" Order="1"/><b id="27" B="20" E="21" Order="1"/>
      </fragment></n>
      <n id="3" p="-30 0" Element="17"/><b id="4" B="9" E="3" Order="1"/>`);
    const opened = openChemDraftPayload(source);
    expect(textNotRead(opened)).toEqual([]);
    // Nothing is discarded: a CDXML save writes the nested node's text back from the stored source.
    const saved = exportDocumentToCdxml(opened.document!, { embedNativePayload: false }).contents;
    expect(saved).toMatch(/<n [^>]*Element="Ar"[^>]*><t><s>Ph<\/s><\/t><\/n>/);
  });

  it("is listed in the package README", () => {
    const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
    expect(readme).toContain("`cdxml.atom_label_text_not_read`");
  });
});

describe("the CDX writer's unread-text wording matches the import", () => {
  const unexpanded = (source: string) => {
    const warnings: CdxWarning[] = [];
    writeCdx(tree(source), warnings);
    return warnings.find((warning) => warning.code === "cdx.atom_label_unexpanded")?.message;
  };

  it("says an Element naming no element imports as the unknown atom, as the import shows it", () => {
    const message = unexpanded(plain("1x"));
    expect(message).toContain(`Its own text "Ph" is not read by ChemDraft, which imports the node as the unknown atom "*" ` +
      `because its Element "1x" names no element; "*" was written in place of the text.`);
    expect(message).not.toContain("as the label");
    const imported = openChemDraftPayload(plain("1x"));
    const document = imported.document as { pages: { objects: { atoms?: { element: string }[] }[] }[] };
    expect(document.pages[0]!.objects[0]!.atoms!.map((atom) => atom.element)).toEqual(["*", "Cl"]);
  });

  it("says an Element read as a label is the label", () => {
    expect(unexpanded(plain("Ar"))).toContain(
      `Its own text "Ph" is not read by ChemDraft, which reads its Element "Ar" as the label, so "Ar" was written in its place.`);
  });
});

describe("cdx.acylium_label_not_preserved says what other readers receive", () => {
  const source = page('<n id="9" p="0 0" NodeType="Unspecified" Element="Ac" Charge="1"/>');

  it("names the nickname and charge without an atomic number, as the CDX holds them", () => {
    const saved = exportDocumentToCdx(openChemDraftPayload(source).document!, { embedNativePayload: false });
    const message = saved.warnings.find((warning) => warning.code === "cdx.acylium_label_not_preserved")?.message;
    expect(message).toContain("other readers receive only that nickname with charge +1 and no atomic number");
    expect(message).not.toContain("actinium");
    const written = nodes(readCdx(saved.bytes)).find((node) => node.attrs.GenericNickname === "Ac");
    expect(written?.attrs).toMatchObject({ Charge: "1", NodeType: "GenericNickname" });
    expect(written?.attrs.Element).toBeUndefined();
  });

  it("is worded the same in the README", () => {
    const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8").replace(/\s+/g, " ");
    expect(readme).toContain("other readers receive only that nickname with charge +1 and no atomic number");
    expect(readme).not.toContain("other readers see actinium");
  });
});
