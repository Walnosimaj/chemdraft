import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  ChemDraftDocumentSchema,
  DocumentSchemaVersion,
  createEmptyDocument,
  createImageGraphicObject,
  elementSymbols,
  deserializeDocument,
  parseDocument,
  serializeDocument,
  type ArrowObject,
  type ChemDraftDocument,
  type GraphicObject,
  type GroupObject,
  type MoleculeObject,
  type TextObject
} from "@chemdraft/chem-core";
import { cdxmlFixtures } from "@chemdraft/fixtures";
import { nativeSingleBondGraphMetadata, nativeSingleBondGraphSmiles } from "../../document-workflow-core/src/index";
import {
  CdxmlEnvelopeCodecVersion,
  CdxmlEnvelopeCodecVersionV1,
  ChemDraftObjectTags,
  canonicalVisibleCdxml,
  decodeBase64UrlBytes,
  decodeBase64UrlUtf8,
  encodeBase64UrlBytes,
  encodeBase64UrlUtf8,
  exportDocumentToCdx,
  exportDocumentToCdxml,
  importCdx,
  legacyVisibleCdxmlHash,
  openChemDraftPayload,
  sha256Utf8Hex,
  visibleHashForCdxml
} from "./index";
import { sha256Hex, utf8Bytes } from "./sha256";

it("omits empty preserved id lists without changing nonempty source lists", () => {
  const opened = openChemDraftPayload(`<CDXML><page id="1">
    <group id="80" BasisObjects="" BondOrdering=" " ConnectionOrder=" 20  30 ">
      <t id="20" p="0 0"><s>first</s></t><t id="30" p="30 0"><s>second</s></t>
    </group>
    <curve id="40" CurvePoints="0 10 10 10 20 10 30 10" BasisObjects=""/>
  </page></CDXML>`);
  expect(opened.document).toBeDefined();
  const exported = exportDocumentToCdxml(opened.document!);
  expect(exported.contents).not.toMatch(/\b(?:BasisObjects|BondOrdering)="\s*"/);
  expect(exported.contents).toContain('ConnectionOrder=" 20  30 "');
  // Visible-list cleanup must not change compatibility data in the embedded native document.
  expect(openChemDraftPayload(exported.contents).document).toEqual({
    ...opened.document, formatVersion: "1.2.0", minAppVersion: "1.2.0"
  });
});

it("warns that a picture is kept for ChemDraft only, and retains the native payload", () => {
  const picture = createImageGraphicObject({ id: "g12", mimeType: "image/svg+xml", center: { x: 30, y: 40 },
    dataBase64: btoa('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="3"/>') });
  const document = createEmptyDocument();
  document.pages[0].objects = [picture];
  const exported = exportDocumentToCdxml(document);
  expect(exported.warnings).toContainEqual({ code: "cdxml.picture_not_saved", sourceObjectId: "g12",
    message: "CDXML export: picture g12 is kept for ChemDraft in this file's embedded ChemDraft data; other programs that open this CDXML will not show it" });
  expect(exported.contents).not.toContain("<graphic");
  expect(openChemDraftPayload(exported.contents).document?.pages[0].objects).toEqual([picture]);
});

it("says a picture is lost when no ChemDraft data is embedded, in CDXML and CDX", () => {
  const picture = createImageGraphicObject({ id: "g12", mimeType: "image/svg+xml", center: { x: 30, y: 40 },
    dataBase64: btoa('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="3"/>') });
  const document = createEmptyDocument();
  document.pages[0].objects = [picture];
  expect(exportDocumentToCdxml(document, { embedNativePayload: false }).warnings).toContainEqual({ code: "cdxml.picture_not_saved", sourceObjectId: "g12",
    message: "CDXML export: picture g12 is not saved in this CDXML (no ChemDraft data is embedded), so it is lost when the file is reopened" });
  expect(exportDocumentToCdx(document).warnings).toContainEqual({ code: "cdxml.picture_not_saved", sourceObjectId: "g12",
    message: "CDX export: picture g12 is not saved in this CDX (no ChemDraft data is embedded), so it is lost when the file is reopened" });
  expect(exportDocumentToCdx(document, { embedNativePayload: true }).warnings).toContainEqual({ code: "cdxml.picture_not_saved", sourceObjectId: "g12",
    message: "CDX export: picture g12 is kept for ChemDraft in this file's embedded ChemDraft data; other programs that open this CDX will not show it" });
});

describe("pictures through every save format", () => {
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEklEQVR4nGP8z8Dwn4GBgYEBAA8GAgGDGUQvAAAAAElFTkSuQmCC";
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20" viewBox="0 0 40 20" preserveAspectRatio="xMinYMid slice"><rect width="40" height="20" fill="#d00"/></svg>';
  /** Two pictures, rotated, resized and opacity-styled, with a text object between them: z-order is array order. */
  function pictureDocument(): ChemDraftDocument {
    const png1 = { ...createImageGraphicObject({ id: "png-picture", mimeType: "image/png", center: { x: 0, y: 0 }, dataBase64: png }),
      x: 120.5, y: 80.25, width: 150, height: 75.5, rotation: 33.5 };
    const svg1 = { ...createImageGraphicObject({ id: "svg-picture", mimeType: "image/svg+xml", center: { x: 0, y: 0 }, dataBase64: btoa(svg) }),
      x: 60, y: 70, width: 210, height: 90, rotation: 300, style: { opacity: 0.6 } };
    const text: TextObject = { id: "between", type: "text", x: 40, y: 300, width: 100, height: 20, rotation: 0, text: "between", spans: [], style: {} };
    const document = createEmptyDocument();
    document.pages[0].objects = [svg1, text, png1];
    return document;
  }
  const pictures = (document: ChemDraftDocument) => document.pages[0].objects.filter((object) => object.type === "graphic");

  it("keeps both pictures, their frames and their order through CDXML export and reopen", () => {
    const document = pictureDocument();
    const reopened = openChemDraftPayload(exportDocumentToCdxml(document).contents);
    expect(reopened.source).toBe("native-payload");
    expect(reopened.document?.pages[0].objects.map((object) => object.id)).toEqual(["svg-picture", "between", "png-picture"]);
    expect(pictures(reopened.document!)).toEqual(pictures(document));
    expect(reopened.document?.pages[0].objects).toEqual(document.pages[0].objects);
  });

  it("keeps both pictures through binary CDX when the ChemDraft data is embedded, and drops them when it is not", () => {
    const document = pictureDocument();
    const embedded = importCdx(exportDocumentToCdx(document, { embedNativePayload: true }).bytes);
    expect(embedded.source).toBe("native-payload");
    expect(embedded.document?.pages[0].objects).toEqual(document.pages[0].objects);
    // Without the embedded data (the default) the CDX is interchange only: the pictures are not in it.
    const plain = importCdx(exportDocumentToCdx(document).bytes);
    expect(plain.document ? pictures(plain.document) : []).toEqual([]);
  });

  it("keeps both pictures exactly through the native JSON", () => {
    const document = pictureDocument();
    const reopened = deserializeDocument(serializeDocument(document));
    expect(reopened.pages[0].objects).toEqual(document.pages[0].objects);
  });
});

describe("files that are not CDXML", () => {
  it("directs binary CDX text to the byte import API", () => {
    const opened = openChemDraftPayload("VjCD0100\u0004\u0003\u0002\u0001�\u0000");
    expect(opened.document).toBeUndefined();
    expect(opened.warnings?.[0]).toMatchObject({ code: "cdx.binary_not_supported" });
    expect(opened.warnings?.[0].message).toContain("importCdx");
    // The same file base64-encoded, as some interchange files carry it.
    expect(openChemDraftPayload("VmpDRDAxMDAEAwIBAAAAAAAA").warnings?.[0]).toMatchObject({ code: "cdx.binary_not_supported" });
  });

  it("names the root element of XML that is not CDXML", () => {
    const opened = openChemDraftPayload('<?xml version="1.0" encoding="utf-8"?>\n<PowerShellMetadata><Class/></PowerShellMetadata>');
    expect(opened.document).toBeUndefined();
    expect(opened.warnings?.[0]).toMatchObject({ code: "cdxml.not_cdxml_xml" });
    expect(opened.warnings?.[0].message).toContain("<PowerShellMetadata>");
  });

  it("still opens CDXML whatever the root element's case", () => {
    const opened = openChemDraftPayload('<?xml version="1.0"?><cdxml><page id="1"><t p="0 0"><s>Hi</s></t></page></cdxml>');
    expect(opened.document).toBeDefined();
  });
});

describe("CDXML character references", () => {
  it.each([
    ["&nbsp; &copy; &NewLine; &Tab;", "&nbsp; &copy; &NewLine; &Tab;"],
    ["A&#10;B&#13;C&#9;D&#xA;E&#xD;F&#x9;G&#x1F9EA;", "A\nB\rC\tD\nE\rF\tG🧪"],
    ["&amp;#10; &amp;#xD; &amp;copy;", "&#10; &#xD; &copy;"],
    ["&amp; &lt; &gt; &quot; &apos;", "& < > \" '"]
  ])("decodes only XML and numeric references once in text and attributes: %s", (source, expected) => {
    const opened = openChemDraftPayload(`<CDXML><page id="1"><group id="g" Label="${source}">
      <t id="2" p="0 0"><s>${source}</s></t><t id="3" p="0 20"><s>other</s></t>
      </group></page></CDXML>`);
    expect(opened.document).toBeDefined();
    const objects = opened.document!.pages[0].objects;
    expect(objects.find(object => object.type === "text")).toMatchObject({ text: expected });
    expect(objects.find(object => object.type === "group")?.compatibility?.unknown.attributes).toEqual({ Label: expected });
  });

  it("preserves CR, TAB and LF through repeated visible CDXML saves and reopens", () => {
    const expected = "A\rB\tC\nD";
    let document = openChemDraftPayload(`<CDXML><page id="1"><group id="g" Label="A&#13;B&#9;C&#10;D">
      <t id="2" p="0 0"><s>A&#13;B&#9;C&#10;D</s></t><t id="3" p="0 20"><s>other</s></t>
      </group></page></CDXML>`).document!;
    for (let iteration = 0; iteration < 3; iteration++) {
      expect(document).toBeDefined();
      expect(document.pages[0].objects.find(object => object.type === "text")).toMatchObject({ text: expected });
      expect(document.pages[0].objects.find(object => object.type === "group")?.compatibility?.unknown.attributes).toEqual({ Label: expected });
      const xml = exportDocumentToCdxml(document).contents;
      expect(xml).toContain('Label="A&#13;B&#9;C&#10;D"');
      expect(xml).toContain("A&#13;B\tC\nD");
      // Strip the native payload so it cannot hide a lossy visible serialization.
      document = openChemDraftPayload(xml.replace(/<objecttag\b[^>]*\/>/g, "")).document!;
    }
  });
});

describe("CDXML groups", () => {
  const fragment = (id: string, x: number) =>
    `<fragment id="${id}"><n id="${id}a" p="${x} 0"/><n id="${id}b" p="${x + 14} 0"/><b id="${id}c" B="${id}a" E="${id}b"/></fragment>`;

  it("imports the molecules inside a group and ties them with a native group", () => {
    const opened = openChemDraftPayload(`<CDXML><page id="1"><group id="g1" Z="7" Integral="yes">${fragment("m1", 0)}${fragment("m2", 40)}</group></page></CDXML>`);
    const objects = opened.document?.pages[0].objects ?? [];
    const molecules = objects.filter((object) => object.type === "molecule");
    const groups = objects.filter((object): object is GroupObject => object.type === "group");
    expect(molecules).toHaveLength(2);
    expect(groups).toHaveLength(1);
    expect(groups[0].childObjectIds).toEqual(molecules.map((molecule) => molecule.id));
    expect(opened.warnings?.some(({ message }) => message.includes('"group"'))).toBe(false);
    // The group element's own attributes, which have no native field, are kept rather than dropped.
    expect(groups[0].compatibility?.unknown).toEqual({ attributes: { Z: "7", Integral: "yes" } });
    // The group encloses its members.
    for (const molecule of molecules) {
      expect(molecule.x).toBeGreaterThanOrEqual(groups[0].x);
      expect(molecule.x + molecule.width).toBeLessThanOrEqual(groups[0].x + groups[0].width + 1e-9);
    }
  });

  it("keeps nested groups nested, and stands a lone member on the page", () => {
    const nested = openChemDraftPayload(
      `<CDXML><page id="1"><group id="outer"><group id="inner">${fragment("m1", 0)}${fragment("m2", 40)}</group>${fragment("m3", 80)}</group></page></CDXML>`
    );
    const objects = nested.document?.pages[0].objects ?? [];
    const groups = objects.filter((object): object is GroupObject => object.type === "group");
    expect(objects.filter((object) => object.type === "molecule")).toHaveLength(3);
    expect(groups).toHaveLength(2);
    const [inner, outer] = groups;
    expect(outer.childObjectIds).toContain(inner.id);
    expect(inner.childObjectIds).toHaveLength(2);

    const lone = openChemDraftPayload(`<CDXML><page id="1"><group id="g">${fragment("m1", 0)}</group></page></CDXML>`);
    const loneObjects = lone.document?.pages[0].objects ?? [];
    expect(loneObjects.map((object) => object.type)).toEqual(["molecule"]);
    expect(lone.warnings?.map(({ code }) => code)).toContain("cdxml.group_not_preserved");
  });

  it("imports a group of a hundred thousand members without overflowing", () => {
    const members = Array.from({ length: 100_000 }, (_, index) => `<t id="t${index}" p="${index % 500} ${Math.floor(index / 500)}"><s>x</s></t>`).join("");
    const opened = openChemDraftPayload(`<CDXML><page id="1"><group id="g">${members}</group></page></CDXML>`);
    const groups = (opened.document?.pages[0].objects ?? []).filter((object): object is GroupObject => object.type === "group");
    expect(groups).toHaveLength(1);
    expect(groups[0].childObjectIds).toHaveLength(100_000);
  }, 60_000);
});

describe("hostile CDXML", () => {
  it("skips bonds that do not join two different atoms, and says so", () => {
    const opened = openChemDraftPayload(`<CDXML><page id="1"><fragment id="f">
      <n id="a" p="0 0"/><n id="b" p="14 0"/>
      <b id="ok" B="a" E="b"/><b id="dangling" B="a" E="missing"/><b id="ghost" B="x" E="y"/><b id="self" B="a" E="a"/>
    </fragment></page></CDXML>`);
    const molecule = opened.document?.pages[0].objects[0] as MoleculeObject;
    expect(molecule.bonds).toHaveLength(1);
    const atomIds = new Set(molecule.atoms.map((atom) => atom.id));
    expect(molecule.bonds.every((bond) => atomIds.has(bond.fromAtomId) && atomIds.has(bond.toAtomId))).toBe(true);
    expect(opened.warnings?.find(({ code }) => code === "cdxml.bond_endpoints_invalid")?.message).toContain("Skipped 3");
  });

  it("refuses coordinates too large to represent with a message, not an exception", () => {
    const open = () =>
      openChemDraftPayload(`<CDXML><page id="1"><fragment id="f"><n id="a" p="1e308 1e308"/><n id="b" p="-1e308 5"/><b id="c" B="a" E="b"/></fragment></page></CDXML>`);
    expect(open).not.toThrow();
    const opened = open();
    expect(opened.document).toBeUndefined();
    expect(opened.warnings?.[0]).toMatchObject({ code: "cdxml.values_out_of_range" });
  });

  it("does not expand entity bombs or read external entities", () => {
    let entities = '<!ENTITY l0 "lol">';
    for (let i = 1; i <= 9; i++) entities += `<!ENTITY l${i} "${`&l${i - 1};`.repeat(10)}">`;
    const bomb = openChemDraftPayload(`<?xml version="1.0"?><!DOCTYPE CDXML [${entities}]><CDXML><page id="1"><t p="0 0"><s>&l9;</s></t></page></CDXML>`);
    const text = JSON.stringify(bomb.document ?? {});
    expect(text.length).toBeLessThan(100_000);
    const xxe = openChemDraftPayload('<?xml version="1.0"?><!DOCTYPE CDXML [<!ENTITY x SYSTEM "file:///C:/Windows/win.ini">]><CDXML><page id="1"><t p="0 0"><s>&x;</s></t></page></CDXML>');
    expect(xxe.document).toBeUndefined();
  });
});

describe("large documents", () => {
  it("exports, saves, and reopens a document whose payload is megabytes long", () => {
    // 3,000 molecules: the base64 payload attribute runs to megabytes, which overflowed the XML
    // validator's per-character recursion — the export threw, and so did reopening the saved file.
    const fragments = Array.from({ length: 3000 }, (_, index) => {
      const x = (index % 60) * 30;
      const y = Math.floor(index / 60) * 30;
      return `<fragment id="f${index}"><n id="a${index}" p="${x} ${y}"/><n id="b${index}" p="${x + 14} ${y}"/><b id="c${index}" B="a${index}" E="b${index}"/></fragment>`;
    }).join("");
    const opened = openChemDraftPayload(`<CDXML><page id="1">${fragments}</page></CDXML>`);
    expect(opened.document?.pages[0].objects).toHaveLength(3000);
    const exported = exportDocumentToCdxml(opened.document!).contents;
    expect(exported.length).toBeGreaterThan(1_000_000);
    const reopened = openChemDraftPayload(exported);
    expect(reopened.source).toBe("native-payload");
    expect(reopened.document?.pages[0].objects).toHaveLength(3000);
  });

  it("reopens a large save whose captions hold raw quotes", () => {
    // Text is written with quotes unescaped, so a caption like n ='3 puts a lone apostrophe ahead of
    // the payload attribute. A scan that read quotes outside tags paired it with the next one and
    // left the payload unshortened: the app refused to reopen its own save.
    const fragments = Array.from({ length: 3000 }, (_, index) => {
      const x = (index % 60) * 30;
      const y = Math.floor(index / 60) * 30 + 60;
      return `<fragment id="f${index}"><n id="a${index}" p="${x} ${y}"/><n id="b${index}" p="${x + 14} ${y}"/><b id="c${index}" B="a${index}" E="b${index}"/></fragment>`;
    }).join("");
    const captions = `<t id="t1" p="10 10"><s>n ='3</s></t><t id="t2" p="10 30"><s>pH = "7</s></t>`;
    const opened = openChemDraftPayload(`<CDXML><page id="1">${captions}${fragments}</page></CDXML>`);
    expect(opened.document?.pages[0].objects).toHaveLength(3002);
    const exported = exportDocumentToCdxml(opened.document!).contents;
    const reopened = openChemDraftPayload(exported);
    expect(reopened.warnings?.map(({ code }) => code) ?? []).not.toContain("cdxml.malformed_xml");
    expect(reopened.source).toBe("native-payload");
    expect(reopened.document?.pages[0].objects).toHaveLength(3002);
  });
});

describe("CDXML dative bonds", () => {
  const dativeCdxml = `<CDXML><page id="1"><fragment id="f">
    <n id="n" p="0 0" Element="7"/><n id="m" p="14 0" Element="29"/>
    <b id="b" B="n" E="m" Order="dative"/>
  </fragment></page></CDXML>`;

  it("imports Order=\"dative\" as the native dative bond (single, dashed) without a warning", () => {
    const opened = openChemDraftPayload(dativeCdxml);
    const molecule = opened.document?.pages[0].objects[0] as MoleculeObject;
    // Element 29 is copper: the importer once knew only H–Ca, Br and I, and read this acceptor as C.
    expect(molecule.atoms.map((atom) => atom.element)).toEqual(["N", "Cu"]);
    expect(molecule.bonds[0]).toMatchObject({ order: "single", display: { bondStyle: "dashed" } });
    expect(opened.warnings?.some(({ code }) => code === "cdxml.bond_order_import_unsupported")).toBe(false);
  });

  it("says so when it reads a ChemDraw dashed single bond as dative", () => {
    const opened = openChemDraftPayload(`<CDXML><page id="1"><fragment id="f">
      <n id="o" p="0 0" Element="8"/><n id="h" p="14 0" Element="1"/>
      <b id="b" B="o" E="h" Display="Dash"/>
    </fragment></page></CDXML>`);
    const bond = (opened.document?.pages[0].objects[0] as MoleculeObject).bonds[0];
    expect(bond).toMatchObject({ order: "single", display: { bondStyle: "dashed" } });
    expect(opened.warnings?.map(({ code }) => code)).toContain("cdxml.dashed_single_read_as_dative");
    // A bond written as dative needs no such note: it is what it says.
    expect(openChemDraftPayload(dativeCdxml).warnings?.map(({ code }) => code) ?? []).not.toContain("cdxml.dashed_single_read_as_dative");
  });

  it("keeps a dative bond's donor-to-acceptor direction when its display was a wedge", () => {
    const opened = openChemDraftPayload(`<CDXML><page id="1"><fragment id="f">
      <n id="n" p="0 0" Element="7"/><n id="m" p="14 0" Element="29"/>
      <b id="b" B="n" E="m" Order="dative" Display="WedgeEnd"/>
    </fragment></page></CDXML>`);
    const molecule = opened.document?.pages[0].objects[0] as MoleculeObject;
    const nitrogen = molecule.atoms.find((atom) => atom.element === "N")!;
    expect(molecule.bonds[0]).toMatchObject({ fromAtomId: nitrogen.id, display: { bondStyle: "dashed" } });
    expect(opened.warnings?.some(({ code, message }) => code === "cdxml.bond_display_unsupported" && message.includes("WedgeEnd"))).toBe(true);
  });

  it("writes a native dative bond back as Order=\"dative\"", () => {
    const opened = openChemDraftPayload(dativeCdxml);
    const exported = exportDocumentToCdxml(opened.document!).contents;
    expect(exported).toMatch(/<b [^>]*Order="dative"/);
    const reopened = openChemDraftPayload(canonicalVisibleCdxml(exported));
    const bond = (reopened.document?.pages[0].objects[0] as MoleculeObject).bonds[0];
    expect(bond).toMatchObject({ order: "single", display: { bondStyle: "dashed" } });
  });
});

describe("CDXML element numbers", () => {
  /** One fragment: a chain of nodes with the given Element attributes (undefined = no attribute). */
  const chainCdxml = (elements: readonly (string | undefined)[]): string => `<CDXML><page id="1"><fragment id="f">
    ${elements.map((element, index) => `<n id="a${index}" p="${index * 14} 0"${element === undefined ? "" : ` Element="${element}"`}/>`).join("\n    ")}
    ${elements.slice(1).map((_, index) => `<b id="b${index}" B="a${index}" E="a${index + 1}"/>`).join("\n    ")}
  </fragment></page></CDXML>`;
  const elementsOf = (opened: ReturnType<typeof openChemDraftPayload>): string[] =>
    (opened.document?.pages[0].objects[0] as MoleculeObject).atoms.map((atom) => atom.element);
  const unknownElementWarnings = (opened: ReturnType<typeof openChemDraftPayload>) =>
    (opened.warnings ?? []).filter(({ code }) => code === "cdxml.atom_element_unknown");
  // Metals and heavier main-group elements a chemist draws every day; every one of them used to
  // import as carbon, without a word.
  const everyday = [
    ["Fe", 26], ["Zn", 30], ["Cu", 29], ["Ni", 28], ["Pd", 46],
    ["Pt", 78], ["Sn", 50], ["Se", 34], ["Hg", 80], ["Au", 79]
  ] as const;

  it("imports Fe, Zn, Cu, Ni, Pd, Pt, Sn, Se, Hg and Au by atomic number", () => {
    const opened = openChemDraftPayload(chainCdxml(everyday.map(([, number]) => String(number))));
    expect(elementsOf(opened)).toEqual(everyday.map(([symbol]) => symbol));
    expect(unknownElementWarnings(opened)).toEqual([]);
  });

  it("reads every atomic number from 1 to 118", () => {
    const opened = openChemDraftPayload(chainCdxml(elementSymbols.map((_, index) => String(index + 1))));
    expect(elementsOf(opened)).toEqual([...elementSymbols]);
    expect(unknownElementWarnings(opened)).toEqual([]);
  });

  it("keeps a node with no Element attribute as carbon, the CDXML default, without a warning", () => {
    const opened = openChemDraftPayload(chainCdxml([undefined, "8", undefined]));
    expect(elementsOf(opened)).toEqual(["C", "O", "C"]);
    expect(unknownElementWarnings(opened)).toEqual([]);
  });

  it("takes non-numeric text as written: element symbols, D, T, *, and labels", () => {
    // Labels are what this package's exporter writes as text for an atom with no atomic number;
    // they always imported as labels, and still do.
    const written = ["Fe", "D", "T", "Og", "*", "Ph", "OMe", "Xx"];
    const opened = openChemDraftPayload(chainCdxml(written));
    expect(elementsOf(opened)).toEqual(written);
    expect(unknownElementWarnings(opened)).toEqual([]);
  });

  it("keeps Ph and OMe label atoms through export and a visible-layer re-import", () => {
    const labelled: MoleculeObject = {
      ...singleBondMolecule(),
      atoms: [
        { id: "atom_001", element: "Ph", x: 100, y: 100, formalCharge: 0 },
        { id: "atom_002", element: "O", x: 148, y: 100, formalCharge: 0 },
        { id: "atom_003", element: "OMe", x: 196, y: 100, formalCharge: 0 }
      ],
      bonds: [
        { id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single" },
        { id: "bond_002", fromAtomId: "atom_002", toAtomId: "atom_003", order: "single" }
      ]
    };
    const exported = exportDocumentToCdxml(documentWithObjects([labelled]));
    expect(exported.contents).toContain('Element="Ph"');
    expect(exported.contents).toContain('Element="OMe"');
    const reopened = openChemDraftPayload(canonicalVisibleCdxml(exported.contents));
    const molecule = reopened.document?.pages[0].objects[0] as MoleculeObject;
    expect(molecule.atoms.map((atom) => atom.element)).toEqual(["Ph", "O", "OMe"]);
    // As before this change: the text comes back as the element, with no literal flag invented.
    expect(molecule.atoms.some((atom) => atom.labelLiteral)).toBe(false);
    expect(unknownElementWarnings(reopened)).toEqual([]);
  });

  it.each(["0", "119", "26.5", "-6", "", "0x1A", "1e1", "+6"])(
    "imports Element=\"%s\" as an unknown atom with its bonds, warns naming the node, never carbon",
    (value) => {
      const opened = openChemDraftPayload(chainCdxml(["8", value, "7"]));
      const molecule = opened.document?.pages[0].objects[0] as MoleculeObject;
      expect(molecule.atoms.map((atom) => atom.element)).toEqual(["O", "*", "N"]);
      expect(molecule.bonds).toHaveLength(2);
      const warnings = unknownElementWarnings(opened);
      expect(warnings).toHaveLength(1);
      expect(warnings[0].message).toContain("CDXML atom a1");
      expect(warnings[0].message).toContain(`Element="${value}"`);
      expect(warnings[0].sourceObjectId).toBe(molecule.id);
    }
  );

  it("opens the ten-metals fixture with every metal named, none as carbon", () => {
    const opened = openChemDraftPayload(cdxmlFixtures["ten-metals.cdxml"]);
    const molecules = (opened.document?.pages[0].objects ?? []) as MoleculeObject[];
    expect(molecules.map((molecule) => molecule.atoms.map((atom) => atom.element).join("-")))
      .toEqual(everyday.map(([symbol]) => `C-${symbol}-Cl`));
    expect(unknownElementWarnings(opened)).toEqual([]);
  });

  it("opens the invalid-element fixture with an unknown atom and a warning naming it", () => {
    const opened = openChemDraftPayload(cdxmlFixtures["invalid-element.cdxml"]);
    expect(elementsOf(opened)).toEqual(["O", "*", "N"]);
    expect(unknownElementWarnings(opened).map(({ message }) => message)).toEqual([
      "CDXML atom a2 has Element=\"119\", which names no element; imported as an unknown atom (*)."
    ]);
  });

  it("writes atomic numbers on export and reads them back unchanged", () => {
    const opened = openChemDraftPayload(chainCdxml(everyday.map(([, number]) => String(number))));
    const exported = exportDocumentToCdxml(opened.document!);
    for (const [, number] of everyday) {
      expect(exported.contents).toContain(`Element="${number}"`);
    }
    // No element is spelled out as text any more; only a non-element label would be.
    expect(exported.warnings.map(({ code }) => code)).not.toContain("cdxml.atom_element_symbol_exported");
    // The visible layer alone, as another program would read it: same elements, no warnings.
    const reopened = openChemDraftPayload(canonicalVisibleCdxml(exported.contents));
    expect(elementsOf(reopened)).toEqual(everyday.map(([symbol]) => symbol));
    expect(unknownElementWarnings(reopened)).toEqual([]);
  });
});

/** Imidazole with Order=1.5 ring bonds and a methyl, as a CDXML fragment. */
function aromaticImidazoleCdxml(n1Attributes = ""): string {
  return `<CDXML><page id="1"><fragment id="2">
    <n id="c2" p="0 0"/>
    <n id="n3" p="10 0" Element="7"/>
    <n id="c4" p="14 10"/>
    <n id="c5" p="5 16"/>
    <n id="n1" p="-4 10" Element="7" ${n1Attributes}/>
    <n id="me" p="24 14" NumHydrogens="3"/>
    <b id="b1" B="c2" E="n3" Order="1.5"/>
    <b id="b2" B="n3" E="c4" Order="1.5"/>
    <b id="b3" B="c4" E="c5" Order="1.5"/>
    <b id="b4" B="c5" E="n1" Order="1.5"/>
    <b id="b5" B="n1" E="c2" Order="1.5"/>
    <b id="b6" B="c4" E="me"/>
  </fragment></page></CDXML>`;
}

describe("CDXML NumHydrogens on aromatic rings", () => {
  // Order=1.5 bonds cannot say which ring N carries the H; the file's NumHydrogens can, and the
  // Kekulé resolution in layout-engine honours it (hydrogenCount).
  it("keeps a stated hydrogen count on an atom of an aromatic bond", () => {
    const graph = openChemDraftPayload(aromaticImidazoleCdxml('NumHydrogens="1"')).document?.pages[0].objects[0] as MoleculeObject;
    expect(graph.atoms.map((atom) => atom.hydrogenCount)).toEqual([undefined, undefined, undefined, undefined, 1, undefined]);
    expect(graph.bonds.filter((bond) => bond.order === "aromatic")).toHaveLength(5);
    expect(() => ChemDraftDocumentSchema.parse(openChemDraftPayload(aromaticImidazoleCdxml('NumHydrogens="1"')).document)).not.toThrow();
  });

  it("records nothing where the file states nothing, and nothing off the aromatic bonds", () => {
    const graph = openChemDraftPayload(aromaticImidazoleCdxml()).document?.pages[0].objects[0] as MoleculeObject;
    expect(graph.atoms.every((atom) => atom.hydrogenCount === undefined)).toBe(true);
  });

  it.each([0, 1])("preserves NumHydrogens=%i and the methylimidazole tautomer through the visible layer only", (hydrogens) => {
    const original = openChemDraftPayload(aromaticImidazoleCdxml(`NumHydrogens="${hydrogens}"`)).document!;
    const before = original.pages[0].objects[0] as MoleculeObject;
    const exported = exportDocumentToCdxml(original);
    expect(exported.contents).toContain(`NumHydrogens="${hydrogens}"`);
    const visibleOnly = exported.contents.replace(/<objecttag Name="org\.chemdraft\/[^>]*\/>/g, "");
    const reopened = openChemDraftPayload(visibleOnly);
    expect(reopened.source).toBe("external-cdxml");
    const after = reopened.document!.pages[0].objects[0] as MoleculeObject;
    expect(after.atoms.map((atom) => atom.hydrogenCount)).toEqual(before.atoms.map((atom) => atom.hydrogenCount));
    expect(nativeSingleBondGraphSmiles(after.atoms, after.bonds)).toBe(nativeSingleBondGraphSmiles(before.atoms, before.bonds));
    const metadata = nativeSingleBondGraphMetadata(after.atoms, after.bonds);
    expect(metadata.formula).toBe("C4H6N2");
    // A stated zero settles n1 only: n3's forced N–H is still inferred and keeps its badge.
    expect(metadata.warnings.map(({ code, objectId }) => ({ code, objectId }))).toEqual(hydrogens === 0
      ? [{ code: "chemistry.aromatic_tautomer_guessed", objectId: after.atoms[1]!.id }]
      : []);
  });
});

describe("CDXML abbreviation fallbacks", () => {
  function openAbbreviation(body: string, label = "<s>SO3</s>", attributes = "") {
    return openChemDraftPayload(`<CDXML><page id="1"><fragment id="2">
      <n id="carbon" p="0 0"/>
      <n id="group" p="30 0" NodeType="Fragment" ${attributes}>
        <fragment id="nested">${body}</fragment><t>${label}</t>
      </n>
      <b id="outer" B="carbon" E="group"/>
    </fragment></page></CDXML>`);
  }

  const attachedBody = `<n id="sulfur" p="30 0" Element="16"/>
    <n id="connection" NodeType="ExternalConnectionPoint"/>
    <b id="attachment" B="connection" E="sulfur"/>`;

  it("keeps a charged abbreviation as a literal label with its charge and outer bond", () => {
    const opened = openAbbreviation(attachedBody, "<s>SO3</s>", 'Charge="-1"');
    const graph = opened.document?.pages[0].objects[0] as MoleculeObject;
    expect(graph.atoms.map(({ element, formalCharge }) => ({ element, formalCharge }))).toEqual([
      { element: "C", formalCharge: 0 }, { element: "SO3", formalCharge: -1 }
    ]);
    expect(graph.atoms[1].labelLiteral).toBe(true);
    expect(graph.bonds[0].toAtomId).toBe(graph.atoms[1].id);
    expect(opened.warnings?.find(({ code }) => code === "cdxml.abbreviation_not_expanded")?.message).toContain("charge -1");
  });

  it.each([
    ["<s>SO</s><s>3</s>", "SO3"],
    ["<s>CO</s><s>2</s><s>H</s>", "CO2H"]
  ])("keeps numeric runs in an unexpanded label: %s", (runs, expected) => {
    const opened = openAbbreviation("", runs);
    const graph = opened.document?.pages[0].objects[0] as MoleculeObject;
    expect(graph.atoms[1]).toMatchObject({ element: expected, labelLiteral: true });
  });

  it("preserves numeric and boolean runs in standalone imported text too", () => {
    const opened = openChemDraftPayload('<CDXML><page id="1"><t id="2"><s>SO</s><s>3</s><s>true</s></t></page></CDXML>');
    expect((opened.document?.pages[0].objects[0] as TextObject).text).toBe("SO3true");
  });

  it("keeps the deepest label with a warning when abbreviation nesting exceeds the guard", () => {
    let node = '<n id="end" Element="8"/>';
    for (let depth = 6; depth >= 0; depth -= 1) {
      node = `<n id="node${depth}" NodeType="Fragment"><fragment id="fragment${depth}">${node}</fragment><t><s>SO</s><s>3</s></t></n>`;
    }
    const opened = openChemDraftPayload(`<CDXML><page id="1"><fragment id="2">${node}</fragment></page></CDXML>`);
    const graph = opened.document?.pages[0].objects[0] as MoleculeObject;
    expect(graph.atoms).toHaveLength(1);
    expect(graph.atoms[0]).toMatchObject({ element: "SO3", labelLiteral: true });
    expect(opened.warnings?.find(({ code }) => code === "cdxml.abbreviation_not_expanded")?.message).toContain("nesting");
  });

  it("keeps a label when the attachment bond names an atom outside the body", () => {
    const opened = openAbbreviation(attachedBody.replace('E="sulfur"', 'E="missing"'));
    const graph = opened.document?.pages[0].objects[0] as MoleculeObject;
    expect(graph.atoms.map(({ element }) => element)).toEqual(["C", "SO3"]);
    expect(graph.atoms[1].labelLiteral).toBe(true);
    expect(graph.bonds).toHaveLength(1);
    expect(graph.bonds[0].toAtomId).toBe(graph.atoms[1].id);
    expect(opened.warnings?.find(({ code }) => code === "cdxml.abbreviation_not_expanded")?.message).toContain("body atom");
  });

  it("distinguishes a connection point without an attachment bond", () => {
    const opened = openAbbreviation('<n id="sulfur" Element="16"/><n id="connection" NodeType="ExternalConnectionPoint"/>');
    expect(opened.warnings?.find(({ code }) => code === "cdxml.abbreviation_not_expanded")?.message).toContain("no attachment bond");
    const graph = opened.document?.pages[0].objects[0] as MoleculeObject;
    expect(graph.atoms[1]).toMatchObject({ element: "SO3", labelLiteral: true });
  });

  it("describes the carbon fallback when an empty abbreviation also has no label", () => {
    const opened = openAbbreviation("", "");
    const graph = opened.document?.pages[0].objects[0] as MoleculeObject;
    expect(graph.atoms[1].element).toBe("C");
    expect(opened.warnings?.find(({ code }) => code === "cdxml.abbreviation_not_expanded")?.message).toContain("as a carbon atom");
  });
});

describe("CDXML-compatible ChemDraft envelope", () => {
  it.each([
    [
      '<CDXML b="2" a="A&#13;B&#9;C&#10;D"><page id="1"><t p="0 0"><s>A&#13;B&#9;C&#10;D &amp; &lt; &gt; &quot; &apos; &amp;#10;</s></t></page></CDXML>',
      '<CDXML a="A&amp;#13;B&amp;#9;C&amp;#10;D" b="2"><page id="1"><t p="0 0"><s>A&amp;#13;B&amp;#9;C&amp;#10;D &amp; &lt; &gt; " \' &amp;#10;</s></t></page></CDXML>'
    ],
    [
      '<CDXML a="A\rB\tC\nD"><page id="1"><!-- ignored --><t p="0 0"><s>A\rB\tC\n    D</s></t></page></CDXML>',
      '<CDXML a="A\nB\tC\nD"><page id="1"><t p="0 0"><s>A\nB\tC\n    D</s></t></page></CDXML>'
    ],
    [
      '<?xml version="1.0"?><CDXML><page id="1"><t><![CDATA[A & B]]></t><objecttag Name="org.chemdraft/visible-cdxml-hash" Value="ignored"/></page></CDXML>',
      '<CDXML><page id="1"><t>A &amp; B</t></page></CDXML>'
    ]
  ])("freezes the released app's visible hash semantics for %s", (xml, legacyCanonicalXml) => {
    expect(legacyVisibleCdxmlHash(xml)).toBe(createHash("sha256").update(legacyCanonicalXml, "utf8").digest("hex"));
  });

  it.each([
    ["literal controls", "before\n    middle\rtab\tend", "Legacy\nattribute\rvalue\tend"],
    ["numeric references", "before&#10;    middle&#13;tab&#9;end", "Legacy&#10;attribute&#13;value&#9;end"]
  ])("restores unchanged legacy CDXML with %s, but conflicts after text or attribute edits", (_name, visibleText, visibleAttribute) => {
    const document = documentWithObjects([{
      id: "legacy_text", type: "text", x: 20, y: 30, width: 200, height: 60,
      rotation: 0, style: {}, text: "before\nmiddle\rtab\tend", spans: []
    }]);
    // Retain a real native envelope, but serialize its visible text/attribute as a released
    // writer did, including per-line indentation inside text and literal attribute controls.
    const saved = exportDocumentToCdxml(document).contents
      .replace(' attrib4345="|x|32"', "")
      .replace(/(<t\b[^>]*>)[\s\S]*?(<\/t>)/, `$1${visibleText}$2`)
      .replace('CreationProgram="ChemDraft"', `CreationProgram="${visibleAttribute}"`);
    const legacyHash = legacyVisibleCdxmlHash(saved);
    expect(legacyHash).not.toBe(visibleHashForCdxml(saved));
    const legacy = replaceObjectTag(saved, ChemDraftObjectTags.visibleCdxmlHash, legacyHash);
    const opened = openChemDraftPayload(legacy);
    expect(opened.source).toBe("native-payload");
    expect(opened.document).toEqual(document);
    expect(opened.conflict).toBeUndefined();
    expect(opened.warnings).toEqual([]);

    for (const edited of [legacy.replace(">before", ">Before"), legacy.replace('CreationProgram="Legacy', 'CreationProgram="legacy')]) {
      expect(edited).not.toBe(legacy);
      expect(legacyVisibleCdxmlHash(edited)).not.toBe(legacyHash);
      expect(visibleHashForCdxml(edited)).not.toBe(legacyHash);
      const conflicted = openChemDraftPayload(edited);
      expect(conflicted.document).toBeUndefined();
      expect(conflicted.conflict?.kind).toBe("visible-layer-modified");
      expect(conflicted.conflict?.embeddedDocument).toEqual(document);
      expect(conflicted.warnings.some(({ code }) => code === "cdxml.visible_layer_modified")).toBe(true);
    }
  });

  it.each([
    ["known, accepted limitation: a legacy CDXML numeric-reference substitution opens without conflict", "legacy"],
    ["conflicts on a cross-semantics text substitution in a v2 CDXML envelope", "current"]
  ] as const)("%s", (_name, version) => {
    const document = documentWithObjects([{
      id: "hash_text", type: "text", x: 20, y: 30, width: 200, height: 60,
      rotation: 0, style: {}, text: version === "legacy" ? "A\nB" : "A&#10;B", spans: []
    }]);
    let saved = exportDocumentToCdxml(document).contents;
    if (version === "legacy") {
      saved = saved.replace(' attrib4345="|x|32"', "").replace("A\nB", "A&#10;B");
      saved = replaceObjectTag(saved, ChemDraftObjectTags.visibleCdxmlHash, legacyVisibleCdxmlHash(saved));
    }
    const unchanged = openChemDraftPayload(saved);
    expect(unchanged.document).toEqual(document);
    expect(unchanged.conflict).toBeUndefined();
    const edited = version === "legacy"
      ? saved.replace("A&#10;B", "A&amp;#10;B")
      : saved.replace("A&amp;#10;B", "A&#10;B");
    expect(edited).not.toBe(saved);
    // The legacy canonicalizer aliases the numeric reference and its escaped literal.
    const alternateHash = version === "legacy" ? visibleHashForCdxml : legacyVisibleCdxmlHash;
    expect(alternateHash(edited)).toBe(extractObjectTag(saved, ChemDraftObjectTags.visibleCdxmlHash));
    const opened = openChemDraftPayload(edited);
    if (version === "legacy") {
      expect(legacyVisibleCdxmlHash(edited)).toBe(legacyVisibleCdxmlHash(saved));
      expect(opened.source).toBe("native-payload");
      expect(opened.document).toEqual(document);
      expect(opened.conflict).toBeUndefined();
      expect(opened.warnings).toEqual([]);
      return;
    }
    expect(opened.document).toBeUndefined();
    expect(opened.conflict?.embeddedDocument).toEqual(document);
    expect(opened.conflict?.visibleDocument?.pages[0].objects[0]).toMatchObject({
      text: "A\nB"
    });
    expect(opened.warnings.some(({ code }) => code === "cdxml.visible_layer_modified")).toBe(true);
  });

  it.each([undefined, "|x|31", "|x|33", "", "2"])("rejects a stripped or altered hash version %j even with a cross-semantics edit", (version) => {
    const document = documentWithObjects([{
      id: "hash_text", type: "text", x: 20, y: 30, width: 200, height: 60,
      rotation: 0, style: {}, text: "A&#10;B", spans: []
    }]);
    const saved = exportDocumentToCdxml(document).contents;
    expect(saved).toContain(' attrib4345="|x|32"');
    const altered = saved.replace(' attrib4345="|x|32"', version === undefined ? "" : ` attrib4345="${version}"`);
    for (const candidate of [altered, altered.replace("A&amp;#10;B", "A&#10;B")]) {
      const opened = openChemDraftPayload(candidate);
      expect(opened.document).toBeUndefined();
      expect(opened.conflict?.embeddedDocument).toEqual(document);
      expect(opened.warnings.some(({ code }) => code === "cdxml.visible_layer_modified")).toBe(true);
    }
  });

  it("never accepts an unknown hash version even when the current visible hash agrees", () => {
    let saved = exportDocumentToCdxml(documentWithObjects([singleBondMolecule()])).contents
      .replace(' attrib4345="|x|32"', ' attrib4345="|x|33"');
    saved = replaceObjectTag(saved, ChemDraftObjectTags.visibleCdxmlHash, visibleHashForCdxml(saved));
    expect(openChemDraftPayload(saved).conflict?.kind).toBe("visible-layer-modified");
  });

  it("rejects upgrading a legacy selector to authorize a cross-semantics edit", () => {
    const document = documentWithObjects([{
      id: "hash_text", type: "text", x: 20, y: 30, width: 200, height: 60,
      rotation: 0, style: {}, text: "A\nB", spans: []
    }]);
    let saved = exportDocumentToCdxml(document).contents
      .replace(' attrib4345="|x|32"', "").replace("A\nB", "A&#10;B");
    saved = replaceObjectTag(saved, ChemDraftObjectTags.visibleCdxmlHash, legacyVisibleCdxmlHash(saved));
    const edited = saved.replace("A&#10;B", "A&amp;#10;B").replace("<CDXML ", '<CDXML attrib4345="|x|32" ');
    expect(openChemDraftPayload(edited).conflict?.embeddedDocument).toEqual(document);
  });

  it("hashes UTF-8 bytes with the bundled SHA-256 helper", () => {
    expect(sha256Hex(utf8Bytes("abc"))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
  });

  it("agrees with node:crypto on every length around the block and padding boundaries, and on large input", () => {
    // Stored in every saved file, so the fast implementation must match the standard bit for bit —
    // including the lengths where padding spills into an extra block (55, 56, 63, 64, 119, 120 …).
    const bytes = new Uint8Array(300);
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = (index * 131 + 7) & 0xff;
    }
    for (let length = 0; length <= bytes.length; length += 1) {
      const slice = bytes.subarray(0, length);
      expect(sha256Hex(slice)).toBe(createHash("sha256").update(slice).digest("hex"));
    }
    const large = new Uint8Array(3 * 1024 * 1024 + 17);
    for (let index = 0; index < large.length; index += 1) {
      large[index] = (index * 2654435761) >>> 24;
    }
    expect(sha256Hex(large)).toBe(createHash("sha256").update(large).digest("hex"));
  });

  it("encodes base64url exactly as the original encoder did, and as Node's unpadded base64url does", () => {
    // Every saved file carries this encoding, so the fast encoder must match the character-by-character
    // one it replaced bit for bit, including the one- and two-byte tails.
    const bytes = new Uint8Array(300);
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = (index * 197 + 13) & 0xff;
    }
    for (let length = 0; length <= bytes.length; length += 1) {
      const slice = bytes.subarray(0, length);
      const encoded = encodeBase64UrlBytes(slice);
      expect(encoded).toBe(referenceEncodeBase64UrlBytes(slice));
      expect(encoded).toBe(Buffer.from(slice).toString("base64url"));
      expect(decodeBase64UrlBytes(encoded)).toEqual(slice);
      expect(decodeBase64UrlBytes(encoded)).toEqual(referenceDecodeBase64UrlBytes(encoded));
    }
    const large = new Uint8Array(3 * 1024 * 1024 + 2);
    for (let index = 0; index < large.length; index += 1) {
      large[index] = (index * 2654435761) >>> 24;
    }
    // Compared as booleans: a failing toBe/toEqual would try to diff megabytes.
    const encodedLarge = encodeBase64UrlBytes(large);
    expect(encodedLarge === referenceEncodeBase64UrlBytes(large)).toBe(true);
    expect(encodedLarge === Buffer.from(large).toString("base64url")).toBe(true);
    expect(Buffer.from(decodeBase64UrlBytes(encodedLarge)).equals(Buffer.from(large))).toBe(true);
    expect(Buffer.from(referenceDecodeBase64UrlBytes(encodedLarge)).equals(Buffer.from(large))).toBe(true);
  }, 30_000);

  it("rejects base64url that no encoder produces", () => {
    expect(() => decodeBase64UrlBytes("A")).toThrow(/Invalid base64url/);
    expect(() => decodeBase64UrlBytes("AAAAA")).toThrow(/Invalid base64url/);
    for (const invalid of ["AB+C", "AB/C", "AB=C", "ABC=", "AB C", "ABé", "AB\u{1F600}"]) {
      expect(() => decodeBase64UrlBytes(invalid)).toThrow(/Invalid base64url/);
    }
  });

  it("exports a deterministic CDXML envelope with hidden native payload metadata", () => {
    const document = createEmptyDocument({ title: "Escaped & Quoted", now: "2026-06-06T00:00:00.000Z" });
    const result = exportDocumentToCdxml(document, { creationProgram: 'Test "Build" & Check' });
    // The embedded JSON is compact: it lives base64-encoded in an attribute, where indentation was
    // pure file size.
    const nativeJson = JSON.stringify(parseDocument(document));

    expect(result.warnings).toEqual([]);
    expect(result.contents).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(result.contents).toContain('<!DOCTYPE CDXML SYSTEM "http://www.cambridgesoft.com/xml/cdxml.dtd">');
    expect(result.contents).toContain('CreationProgram="Test &quot;Build&quot; &amp; Check"');
    expect(result.contents).toContain(`<objecttag Name="${ChemDraftObjectTags.nativeDocument}"`);
    expect(result.contents).toContain('Persistent="yes" TagType="String" Value="');
    expect(result.contents).not.toContain("<fragment");

    expect(extractObjectTag(result.contents, ChemDraftObjectTags.codecVersion)).toBe(CdxmlEnvelopeCodecVersion);
    expect(extractObjectTag(result.contents, ChemDraftObjectTags.schemaVersion)).toBe(DocumentSchemaVersion);
    expect(extractObjectTag(result.contents, ChemDraftObjectTags.nativePayloadHash)).toBe(sha256Utf8Hex(nativeJson));
    expect(decodeBase64UrlUtf8(extractObjectTag(result.contents, ChemDraftObjectTags.nativeDocument))).toBe(nativeJson);
    expect(extractObjectTag(result.contents, ChemDraftObjectTags.visibleCdxmlHash)).toBe(visibleHashForCdxml(result.contents));
  });

  it("reports the hash of the embedded native JSON, the same value the envelope's hash tag carries", () => {
    const result = exportDocumentToCdxml(documentWithObjects([singleBondMolecule()]));
    const embeddedJson = decodeBase64UrlUtf8(extractObjectTag(result.contents, ChemDraftObjectTags.nativeDocument));

    expect(result.nativePayloadHash).toBe(createHash("sha256").update(embeddedJson, "utf8").digest("hex"));
    expect(extractObjectTag(result.contents, ChemDraftObjectTags.nativePayloadHash)).toBe(result.nativePayloadHash);
  });

  it("embeds compact native JSON, and still opens an envelope an older build wrote with indented JSON", () => {
    const document = documentWithObjects([singleBondMolecule()]);
    const result = exportDocumentToCdxml(document);
    const embeddedJson = decodeBase64UrlUtf8(extractObjectTag(result.contents, ChemDraftObjectTags.nativeDocument));
    expect(embeddedJson).not.toContain("\n");
    expect(embeddedJson).toBe(JSON.stringify(JSON.parse(embeddedJson)));

    // Rebuild the envelope the way older builds did: serializeDocument's indented JSON, hashed over
    // its own bytes. Only the two native tags change, so the visible hash still matches.
    const prettyJson = serializeDocument(document);
    const older = result.contents
      .replace(
        `Value="${extractObjectTag(result.contents, ChemDraftObjectTags.nativeDocument)}"`,
        `Value="${encodeBase64UrlUtf8(prettyJson)}"`
      )
      .replace(`Value="${result.nativePayloadHash}"`, `Value="${sha256Utf8Hex(prettyJson)}"`);
    expect(older).not.toBe(result.contents);

    const opened = openChemDraftPayload(older);
    expect(opened.source).toBe("native-payload");
    expect(opened.warnings).toEqual([]);
    expect(opened.document).toEqual(openChemDraftPayload(result.contents).document);
  });

  it("escapes XML-special characters in text content and reopens the same text", () => {
    const text = "a < b & c > d";
    const document = documentWithObjects([
      {
        id: "text_specials",
        type: "text",
        x: 120,
        y: 140,
        width: 220,
        height: 42,
        rotation: 0,
        style: {},
        text,
        spans: []
      }
    ]);
    const result = exportDocumentToCdxml(document);
    expect(result.contents).toContain("a &lt; b &amp; c &gt; d");
    expect(result.contents).not.toContain(text);

    const reopened = openChemDraftPayload(result.contents);
    expect(reopened.source).toBe("native-payload");
    expect((reopened.document?.pages[0].objects[0] as TextObject).text).toBe(text);
    // The visible layer alone — what ChemDraw would read — carries the same text.
    const visibleOnly = openChemDraftPayload(
      result.contents.replace(/<objecttag Name="org\.chemdraft\/native-document"[^>]*\/>/, "")
    );
    expect(visibleOnly.source).toBe("external-cdxml");
    const visibleTexts = (visibleOnly.document?.pages[0].objects ?? []).filter((object): object is TextObject => object.type === "text");
    expect(visibleTexts.map((object) => object.text)).toContain(text);
  });

  it("preserves non-ASCII native text through UTF-8 base64url payload encoding", () => {
    const document = documentWithObjects([
      {
        id: "text_unicode",
        type: "text",
        x: 120,
        y: 140,
        width: 220,
        height: 42,
        rotation: 0,
        style: {},
        text: "Delta G = -5.2 kJ mol-1; cafe; snowman; ΔG° café ☃",
        spans: []
      }
    ]);
    const result = exportDocumentToCdxml(document, { creationProgram: "Unicode Test" });

    expect(openChemDraftPayload(result.contents).document).toEqual(document);
  });

  it("canonicalizes writer and reader visible projections through the same parsed tree path", () => {
    const document = documentWithObjects([singleBondMolecule()]);
    const result = exportDocumentToCdxml(document, { creationProgram: "Canonical Test" });
    const visibleHash = extractObjectTag(result.contents, ChemDraftObjectTags.visibleCdxmlHash);

    expect(visibleHash).toBe(visibleHashForCdxml(result.contents));
    expect(canonicalVisibleCdxml(result.contents)).toContain("<fragment");
    expect(result.contents).toContain('p="111 75"');
    expect(canonicalVisibleCdxml(result.contents)).not.toContain("org.chemdraft/native-document");
  });

  it("exports visible CDXML page and atom coordinates in spec order (x then y)", () => {
    const document = documentWithObjects([
      {
        ...singleBondMolecule(),
        id: "mol_coordinate_order",
        x: 160,
        y: 190,
        width: 72,
        height: 104,
        atoms: [
          { id: "atom_001", element: "C", x: 174.5, y: 210.20703125, formalCharge: 0 },
          { id: "atom_002", element: "C", x: 196.5, y: 210.20703125, formalCharge: 0 },
          { id: "atom_003", element: "C", x: 203.84375090314296, y: 230.94514405402793, formalCharge: 0 }
        ],
        bonds: [
          { id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single" },
          { id: "bond_002", fromAtomId: "atom_002", toAtomId: "atom_003", order: "single" }
        ]
      }
    ]);
    const result = exportDocumentToCdxml(document, { creationProgram: "Coordinate Order Test" });

    // A portrait Letter page is 612 wide x 792 tall; "left top right bottom" must say so, or every
    // spec-conforming reader (ChemDraw, RDKit, ChemAxon) sees the page as landscape.
    expect(result.contents).toContain('<page id="page_001" BoundingBox="0 0 612 792">');
    expect(result.contents).toContain('p="130.875 157.6553"');
    expect(result.contents).toContain('p="147.375 157.6553"');
    expect(result.contents).toContain('p="152.8828 173.2089"');
    // The y-first order ChemDraft wrote through codec v1 must not come back.
    expect(result.contents).not.toContain('p="157.6553 130.875"');
  });

  it("canonicalizes equivalent visible XML despite comments, whitespace, CDATA, and attribute ordering", () => {
    const withNoise = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<CDXML b="2" a="1">',
      '  <?chemdraft-test ignored?>',
      '  <page id="p1">',
      '    <!-- ignored -->',
      '    <t p="1 2" id="t1"><![CDATA[A & B]]></t>',
      '  </page>',
      '</CDXML>'
    ].join("\n");
    const clean = '<CDXML a="1" b="2"><page id="p1"><t id="t1" p="1 2">A &amp; B</t></page></CDXML>';

    expect(canonicalVisibleCdxml(withNoise)).toBe(canonicalVisibleCdxml(clean));
    expect(visibleHashForCdxml(withNoise)).toBe(visibleHashForCdxml(clean));
  });

  it("reports each export compatibility warning once while reusing the hashed visible projection", () => {
    const document = documentWithObjects([
      {
        ...singleBondMolecule(),
        bonds: [{ id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "aromatic" }]
      }
    ]);
    const result = exportDocumentToCdxml(document, { creationProgram: "Warning Test" });

    expect(result.warnings.filter((item) => item.code === "cdxml.aromatic_bond_approximation")).toHaveLength(1);
    expect(extractObjectTag(result.contents, ChemDraftObjectTags.visibleCdxmlHash)).toBe(visibleHashForCdxml(result.contents));
  });

  it("warns when the visible CDXML text layer drops character formatting", () => {
    const document = documentWithObjects([{
      id: "styled_text",
      type: "text",
      x: 96, y: 112, width: 120, height: 24, rotation: 0,
      style: {},
      text: "H2O",
      spans: [
        { text: "H", script: "normal", style: {} },
        { text: "2", script: "subscript", style: { fontWeight: 700, fontSizePx: 18 } },
        { text: "O", script: "normal", style: {} }
      ]
    }, {
      id: "bold_box",
      type: "text",
      x: 96, y: 150, width: 120, height: 24, rotation: 0,
      style: { fontWeight: 700 },
      text: "Bold",
      spans: []
    }]);
    const result = exportDocumentToCdxml(document);
    const formattingWarnings = result.warnings.filter(item => item.code === "cdxml.text_format_native_only");
    expect(formattingWarnings.map(item => item.sourceObjectId)).toEqual(["styled_text", "bold_box"]);
    expect(formattingWarnings[1]!.message).toContain("but not formatting applied to the whole text box (font, size, bold, italic, alignment, spacing)");
  });

  it("exports text, plus signs, reaction arrows and native reaction steps", () => {
    const document = documentWithObjects([
      {
        id: "text_001",
        type: "text",
        x: 96,
        y: 112,
        width: 120,
        height: 24,
        rotation: 0,
        style: {},
        text: "A + B",
        spans: []
      },
      {
        id: "plus_001",
        type: "plus",
        x: 140,
        y: 112,
        width: 16,
        height: 16,
        rotation: 0,
        style: {}
      },
      {
        id: "arrow_001",
        type: "reaction-arrow",
        x: 180,
        y: 112,
        width: 80,
        height: 16,
        rotation: 0,
        style: {},
        arrowKind: "forward",
        start: { kind: "point", point: { x: 180, y: 120 } },
        end: { kind: "point", point: { x: 260, y: 120 } },
        labels: []
      },
      {
        id: "reaction_001",
        type: "reaction",
        x: 90,
        y: 100,
        width: 190,
        height: 40,
        rotation: 0,
        style: {},
        components: [],
        conditionsTextObjectIds: [],
        mappingState: "unknown"
      },
      {
        id: "mechanism_001",
        type: "mechanism-arrow",
        x: 96,
        y: 170,
        width: 64,
        height: 40,
        rotation: 0,
        style: {},
        arrowKind: "full-headed",
        source: { kind: "point", point: { x: 96, y: 170 } },
        target: { kind: "point", point: { x: 160, y: 210 } },
        controlPoints: [],
        warnings: []
      }
    ]);
    const result = exportDocumentToCdxml(document, { creationProgram: "Visible Objects Test" });

    expect(result.contents).toContain("<t ");
    expect(result.contents).toContain(">A + B</t>");
    expect(result.contents).toContain(">+</t>");
    expect(result.contents).toContain('<arrow id="');
    expect(result.contents).toContain('<arrow ');
    expect(result.contents).toContain('ArrowheadHead="Full"');
    expect(result.contents).toContain("<scheme ");
    expect(result.contents).toContain("<step ");
    expect(result.warnings.map((item) => item.code)).toEqual([
      "cdxml.mechanism_payload_only",
      "cdxml.reaction_mapping_payload_only"
    ]);
  });

  it("warns only for native graphic style that visible CDXML cannot represent", () => {
    const graphic = {
      id: "art_cdxml_effects",
      type: "graphic",
      x: 120,
      y: 140,
      width: 72,
      height: 40,
      rotation: 0,
      style: {
        strokeColor: "#111111",
        fillColor: "#1d7f68",
        strokeWidth: 2,
        strokeDasharray: "3 4",
        fillMode: "gloss",
        effect: "shadow",
        tiltXDegrees: 20,
        tiltYDegrees: -10
      },
      graphicKind: "rect",
      data: {
        cornerRadiusPx: 7,
        artToolId: "roundedRectGloss"
      }
    } satisfies GraphicObject;
    const document = documentWithObjects([graphic]);
    const result = exportDocumentToCdxml(document, { creationProgram: "Graphic Warning Test" });

    expect(result.contents).toContain('<graphic id="');
    expect(result.contents).toContain('GraphicType="Rectangle"');
    expect(result.contents).toContain('RectangleType="RoundEdge Shadow Dashed Filled"');
    expect(result.contents).toContain('CornerRadius="525"');
    expect(result.warnings.map((item) => item.code)).toEqual([
      "cdxml.graphic_gloss_payload_only",
      "cdxml.graphic_tilt_payload_only",
      "cdxml.graphic_single_color"
    ]);
    expect(openChemDraftPayload(result.contents).document?.pages[0].objects[0]).toMatchObject({
      type: "graphic",
      style: { fillMode: "gloss", effect: "shadow" },
      data: { cornerRadiusPx: 7, artToolId: "roundedRectGloss" }
    });
  });

  it("exports a native graphic path bend as a real CDXML curve", () => {
    const graphic = {
      id: "art_cdxml_bent_line",
      type: "graphic",
      x: 94,
      y: 84,
      width: 132,
      height: 92,
      rotation: 0,
      style: {
        strokeColor: "#000000",
        strokeWidth: 2
      },
      graphicKind: "path",
      data: {
        artPathKind: "quadratic",
        lineStart: { x: 100, y: 170 },
        pathControlPoint: { x: 160, y: 90 },
        lineEnd: { x: 220, y: 170 }
      }
    } satisfies GraphicObject;
    const result = exportDocumentToCdxml(documentWithObjects([graphic]), {
      creationProgram: "Graphic Bend Warning Test"
    });

    expect(result.contents).toContain('<curve ');
    expect(result.contents).toContain('CurvePoints="75 127.5 105 47.5 135 47.5 165 127.5"');
    expect(openChemDraftPayload(result.contents).document?.pages[0].objects[0]).toMatchObject({
      type: "graphic",
      data: {
        pathControlPoint: { x: 160, y: 90 }
      }
    });
    expect(result.warnings.map((item) => item.code)).not.toContain("cdxml.graphic_path_control_payload_only");
  });

  it("exports circular graphic arcs from native radian sweep metadata", () => {
    const graphic = {
      id: "art_cdxml_circle_arc",
      type: "graphic",
      x: 40,
      y: 60,
      width: 58,
      height: 58,
      rotation: 0,
      style: {
        strokeColor: "#000000",
        strokeWidth: 2
      },
      graphicKind: "path",
      data: {
        artPathKind: "arc",
        arcStartRadians: 0,
        arcSweepRadians: Math.PI * 1.5
      }
    } satisfies GraphicObject;
    const result = exportDocumentToCdxml(documentWithObjects([graphic]), {
      creationProgram: "Graphic Circular Arc Export Test"
    });

    expect(result.contents).toContain('GraphicType="Arc"');
    expect(result.contents).toContain('AngularSize="270"');
    // Centre (51.75, 66.75), r 18.75: angle 0 leaves the centre's y untouched, and a 270-degree
    // sweep lands straight above it — both only true when the pair reads "x y".
    expect(result.contents).toContain('Start="70.5 66.75"');
    expect(result.contents).toContain('End="51.75 48"');
    expect(result.warnings).toEqual([]);
  });

  it("expands a CDXML abbreviation into the atoms it stands for, and re-points the bond that reached it", () => {
    // ChemDraw writes SO3 (or Ph, or Boc) as a node carrying its own little molecule: the real
    // atoms plus an ExternalConnectionPoint marking where it joins the drawing. Read as an ordinary
    // node it has no Element attribute at all, so it used to import as a carbon — a real NSF figure
    // opened with its sulfonate silently turned into a CH2.
    const opened = openChemDraftPayload(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE CDXML SYSTEM "https://static.chemistry.revvitycloud.com/cdxml/CDXML.dtd">
<CDXML CreationProgram="Abbreviation Import Test">
  <page id="20" BoundingBox="0 0 540 720">
    <fragment id="1">
      <n id="2" p="100 100"/>
      <n id="3" p="120 100" NodeType="Fragment">
        <fragment id="10">
          <n id="11" p="120 100" Element="16"/>
          <n id="12" p="130 90" Element="8"/>
          <n id="13" p="130 110" Element="8"/>
          <n id="14" p="140 100" Element="8" Charge="-1"/>
          <n id="15" p="110 100" NodeType="ExternalConnectionPoint"/>
          <b id="16" B="11" E="12" Order="2"/>
          <b id="17" B="11" E="13" Order="2"/>
          <b id="18" B="11" E="14"/>
          <b id="19" B="15" E="11"/>
        </fragment>
        <t p="118 103"><s font="70" size="8">SO3</s></t>
      </n>
      <b id="4" B="2" E="3"/>
    </fragment>
  </page>
</CDXML>`);
    const molecule = opened.document?.pages[0].objects[0] as MoleculeObject | undefined;
    if (!molecule) {
      throw new Error("Expected the fragment to import.");
    }

    // One carbon plus the sulfonate's four atoms: the placeholder node is gone, not counted twice.
    expect(molecule.atoms.map((atom) => atom.element)).toEqual(["C", "S", "O", "O", "O"]);
    expect(molecule.atoms.find((atom) => atom.formalCharge === -1)?.element).toBe("O");

    const byId = new Map(molecule.atoms.map((atom) => [atom.id, atom]));
    const describe = (bondIndex: number) => {
      const bond = molecule.bonds[bondIndex];
      const separator = bond.order === "double" ? "=" : "-";
      return `${byId.get(bond.fromAtomId)?.element}${separator}${byId.get(bond.toAtomId)?.element}`;
    };
    // The bond that pointed at the abbreviation now lands on its sulfur, and the connection
    // point's own bond is gone with it.
    expect(molecule.bonds.map((_, index) => describe(index)).sort())
      .toEqual(["C-S", "S-O", "S=O", "S=O"]);
    expect(molecule.atoms.every((atom) => atom.labelLiteral === undefined)).toBe(true);
  });

  it("keeps an abbreviation it cannot expand as its own label, and says so", () => {
    // Two attachment points: which outer bond meets which atom is not in the file, and guessing
    // would invent chemistry. A label a chemist can see and correct beats a carbon nobody notices.
    const opened = openChemDraftPayload(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE CDXML SYSTEM "https://static.chemistry.revvitycloud.com/cdxml/CDXML.dtd">
<CDXML CreationProgram="Abbreviation Import Test">
  <page id="20" BoundingBox="0 0 540 720">
    <fragment id="1">
      <n id="2" p="100 100"/>
      <n id="3" p="120 100" NodeType="Fragment">
        <fragment id="10">
          <n id="11" p="120 100" Element="8"/>
          <n id="12" p="130 100" Element="8"/>
          <n id="15" p="110 100" NodeType="ExternalConnectionPoint"/>
          <n id="16" p="140 100" NodeType="ExternalConnectionPoint"/>
          <b id="17" B="11" E="12"/>
          <b id="18" B="15" E="11"/>
          <b id="19" B="16" E="12"/>
        </fragment>
        <t p="118 103"><s font="70" size="8">OO</s></t>
      </n>
      <b id="4" B="2" E="3"/>
    </fragment>
  </page>
</CDXML>`);
    const molecule = opened.document?.pages[0].objects[0] as MoleculeObject | undefined;

    expect(molecule?.atoms.map((atom) => atom.element)).toEqual(["C", "OO"]);
    // Literal: "OO" means what it says, so no implicit hydrogens are invented for it.
    expect(molecule?.atoms[1].labelLiteral).toBe(true);
    expect(molecule?.bonds).toHaveLength(1);
    const warning = opened.warnings?.find((item) => item.code === "cdxml.abbreviation_not_expanded");
    expect(warning?.message).toContain("\"OO\"");
    expect(warning?.message).toContain("2 points");
  });

  it("imports CDXML arcs as circular native graphic arcs with radian angles", () => {
    const opened = openChemDraftPayload(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE CDXML SYSTEM "https://static.chemistry.revvitycloud.com/cdxml/CDXML.dtd">
<CDXML CreationProgram="Arc Import Test">
  <page id="20" BoundingBox="0 0 540 720">
    <graphic id="7" BoundingBox="30 45 73.5 88.5" GraphicType="Arc" AngularSize="270" Start="70.5 66.75" End="51.75 48"/>
  </page>
</CDXML>`);
    const graphic = opened.document?.pages[0].objects[0] as GraphicObject | undefined;

    expect(opened.source).toBe("external-cdxml");
    expect(graphic).toMatchObject({
      type: "graphic",
      graphicKind: "path",
      data: {
        artPathKind: "arc"
      }
    });
    expect(graphic?.data.arcStartRadians).toBeCloseTo(0, 6);
    expect(graphic?.data.arcSweepRadians).toBeCloseTo(Math.PI * 1.5, 6);
    expect(graphic?.data.lineStart).toBeUndefined();
    expect(graphic?.data.lineEnd).toBeUndefined();
  });

  it("round-trips a clockwise (negative sweep) graphic arc without flipping direction", () => {
    const graphic = {
      id: "art_cdxml_cw_arc",
      type: "graphic",
      x: 40,
      y: 60,
      width: 58,
      height: 58,
      rotation: 0,
      style: { strokeColor: "#000000", strokeWidth: 2 },
      graphicKind: "path",
      data: {
        artPathKind: "arc",
        arcStartRadians: 0,
        arcSweepRadians: -Math.PI / 2
      }
    } satisfies GraphicObject;
    const result = exportDocumentToCdxml(documentWithObjects([graphic]), {
      creationProgram: "Clockwise Arc Round Trip"
    });

    expect(result.contents).toContain('AngularSize="-90"');

    const reopened = openChemDraftPayload(result.contents).document?.pages[0].objects[0] as
      | GraphicObject
      | undefined;
    expect(reopened?.data.arcSweepRadians).toBeCloseTo(-Math.PI / 2, 6);
  });

  it("exports the fill color (not stroke) for filled graphic shapes", () => {
    const graphic = {
      id: "art_cdxml_filled_rect",
      type: "graphic",
      x: 40,
      y: 60,
      width: 80,
      height: 50,
      rotation: 0,
      style: {
        strokeColor: "#000000",
        fillColor: "#00ff00",
        strokeWidth: 2
      },
      graphicKind: "rect",
      data: {}
    } satisfies GraphicObject;
    const result = exportDocumentToCdxml(documentWithObjects([graphic]), {
      creationProgram: "Filled Shape Color Export"
    });

    expect(result.contents).toContain('RectangleType="Filled"');
    // Pure green resolves to CDXML color index 6 (table slot 4, offset by the reserved black/white).
    expect(result.contents).toContain('color="6"');
    expect(result.warnings.map((item) => item.code)).toContain("cdxml.graphic_single_color");

    const reopened = openChemDraftPayload(result.contents).document?.pages[0].objects[0] as
      | GraphicObject
      | undefined;
    expect(reopened?.style.fillColor?.toLowerCase()).toBe("#00ff00");
  });

  // `graphicDataFromCdxmlShape` already reads `LineType="Wavy"` into `artPathKind` for every line
  // graphic, and `exportSemanticReactionArrowGraphic` already WRITES `LineType` on reaction arrows —
  // so a wavy reaction arrow is representable at both ends of this codec. The two semantic-arrow
  // importers threw it away with a hard `artPathKind: "line"`, straightening the shaft on the way in.
  // The `<arrow>` importer beside them defaults the kind (`?? "line"`) for exactly this reason.
  it("keeps a wavy shaft on an imported reaction arrow instead of straightening it", () => {
    const cdxml = (extra: string) => `<?xml version="1.0" encoding="UTF-8"?>
<CDXML CreationProgram="ChemDraw 26.0.0.6599">
  <page id="20" BoundingBox="0 0 540 720">
    <graphic id="9" BoundingBox="120 200 260 200" Z="1" GraphicType="Line" LineType="Wavy" ${extra} Start="120 200" End="260 200"/>
  </page>
</CDXML>`;

    // Baseline: with no ArrowType the very same element imports wavy, so the attribute is read.
    const plainLine = openChemDraftPayload(cdxml("")).document?.pages[0].objects[0] as GraphicObject;
    expect(plainLine.data.artPathKind).toBe("wavy");

    // Naming the chemistry must not cost the geometry — for a reaction arrow…
    const reaction = openChemDraftPayload(cdxml('ArrowType="FullHead"')).document?.pages[0].objects[0] as GraphicObject;
    expect(reaction.data.artToolId).toBe("reactionArrow");
    expect(reaction.data.artPathKind).toBe("wavy");

    // …nor for the single-barbed fishhook, whose importer had the same hard assignment.
    const fishhook = openChemDraftPayload(cdxml('ArrowType="HalfHead"')).document?.pages[0].objects[0] as GraphicObject;
    expect(fishhook.data.artToolId).toBe("fishhookArrow");
    expect(fishhook.data.artPathKind).toBe("wavy");

    // But NOT on the two-shaft arrows. The wavy generator emits one shaft and ignores `dualShaft`,
    // so keeping the kind there would collapse an equilibrium's opposed pair — and a retro arrow's
    // parallel pair plus its "=>" head — into a single wavy line while `dualShaft` still said
    // otherwise. Straightening loses the wave; keeping it would lose the arrow. Reported either way.
    for (const [arrowType, tool] of [["Equilibrium", "equilibriumArrow"], ["RetroSynthetic", "retroArrow"]]) {
      const opened = openChemDraftPayload(cdxml(`ArrowType="${arrowType}"`));
      const arrow = opened.document?.pages[0].objects[0] as GraphicObject;
      expect(arrow.data.artToolId).toBe(tool);
      expect(arrow.data.dualShaft).toBe(true);
      expect(arrow.data.artPathKind).toBe("line");
      expect(opened.warnings.map((entry) => entry.code)).toContain("cdxml.wavy_dual_shaft_arrow_straightened");
    }

    // A straight two-shaft arrow is not reported — the warning is about actual loss, not shape.
    const straightEquilibrium = openChemDraftPayload(`<?xml version="1.0" encoding="UTF-8"?>
<CDXML CreationProgram="ChemDraw 26.0.0.6599">
  <page id="20" BoundingBox="0 0 540 720">
    <graphic id="9" BoundingBox="120 200 260 200" Z="1" GraphicType="Line" ArrowType="Equilibrium" Start="120 200" End="260 200"/>
  </page>
</CDXML>`);
    expect(straightEquilibrium.warnings.map((entry) => entry.code)).not.toContain("cdxml.wavy_dual_shaft_arrow_straightened");

    // A straight arrow stays straight: the fix defaults the kind, it does not invent one.
    const straight = openChemDraftPayload(`<?xml version="1.0" encoding="UTF-8"?>
<CDXML CreationProgram="ChemDraw 26.0.0.6599">
  <page id="20" BoundingBox="0 0 540 720">
    <graphic id="9" BoundingBox="120 200 260 200" Z="1" GraphicType="Line" ArrowType="FullHead" Start="120 200" End="260 200"/>
  </page>
</CDXML>`).document?.pages[0].objects[0] as GraphicObject;
    expect(straight.data.artPathKind).toBe("line");
  });

  // The loss above is reachable through ChemDraft's OWN writer, which is what makes it data loss
  // rather than an interop approximation: the exporter emits `LineType="Wavy"` for this object, and
  // re-opening the file it just wrote gave back a straight arrow.
  it("round-trips a wavy reaction arrow through its own exporter", () => {
    const document = createEmptyDocument({ title: "Wavy Arrow", now: "2026-06-06T00:00:00.000Z" });
    const wavyArrow: GraphicObject = {
      id: "graphic_wavy_arrow",
      type: "graphic",
      x: 120,
      y: 190,
      width: 140,
      height: 20,
      rotation: 0,
      style: { strokeColor: "#000000", strokeWidth: 2 },
      graphicKind: "path",
      data: {
        artPathKind: "wavy",
        artToolId: "reactionArrow",
        lineStart: { x: 120, y: 200 },
        lineEnd: { x: 260, y: 200 },
        markerEnd: { kind: "filled-arrow", sizePx: 16 }
      }
    };
    document.pages[0].objects.push(wavyArrow);

    const exported = exportDocumentToCdxml(document, { creationProgram: "Wavy Arrow Round Trip" });
    expect(exported.contents).toContain('ArrowheadHead="Full"');
    expect(exported.contents).toContain('LineType="Wavy"');

    // Reopen as a foreign file, so the VISIBLE CDXML is what gets read. The embedded native payload
    // rides in `<objecttag Name="org.chemdraft/…">` elements and restores the object verbatim, which
    // would mask the loss for ChemDraft while every other reader of the same file saw a straight
    // arrow. Assert the source too, so this can never quietly pass through the payload again.
    const visibleOnly = exported.contents.replace(/<objecttag Name="org\.chemdraft\/[^>]*\/>/g, "");
    const reopened = openChemDraftPayload(visibleOnly);
    expect(reopened.source).toBe("external-cdxml");
    const arrow = reopened.document?.pages[0].objects.find(
      (object) => object.type === "graphic"
    ) as GraphicObject | undefined;
    expect(arrow?.data.artToolId).toBe("reactionArrow");
    expect(arrow?.data.artPathKind).toBe("wavy");
  });

  it("imports and exports ChemDraw shape graphics as native graphic objects", () => {
    const opened = openChemDraftPayload(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE CDXML SYSTEM "https://static.chemistry.revvitycloud.com/cdxml/CDXML.dtd">
<CDXML CreationProgram="ChemDraw 26.0.0.6599">
  <colortable>
    <color r="1" g="1" b="1"/>
    <color r="0" g="0" b="0"/>
    <color r="1" g="0" b="0"/>
    <color r="1" g="1" b="0"/>
    <color r="0" g="1" b="0"/>
    <color r="0" g="1" b="1"/>
    <color r="0" g="0" b="1"/>
    <color r="1" g="0" b="1"/>
  </colortable>
  <page id="20" BoundingBox="0 0 540 720">
    <graphic id="7" BoundingBox="202.34 192 121 192" Z="1" color="8" GraphicType="Oval" OvalType="Circle Shaded" Center3D="121 192 0" MajorAxisEnd3D="202.34 192 0" MinorAxisEnd3D="121 273.34 0"/>
    <graphic id="10" SupersededBy="22" BoundingBox="329.66 376.34 201 505" Z="4" color="9" LineType="Wavy" GraphicType="Line"/>
    <arrow id="22" BoundingBox="200.08 375.42 330.58 505.92" Z="4" color="9" LineType="Wavy" FillType="None" ArrowheadType="Solid" Head3D="329.66 376.34 0" Tail3D="201 505 0" Center3D="265.33 440.67 0" MajorAxisEnd3D="447.28 440.67 0" MinorAxisEnd3D="265.33 622.62 0"/>
    <graphic id="17" BoundingBox="491 168 441.95 76.95" Z="11" color="4" GraphicType="Rectangle" RectangleType="Filled" Center3D="466.47 122.47 0" MajorAxisEnd3D="491 122.47 0" MinorAxisEnd3D="466.47 168 0"/>
  </page>
</CDXML>`);
    const objects = opened.document?.pages[0].objects ?? [];
    const [circle, wavy, rectangle] = objects as GraphicObject[];

    expect(opened.source).toBe("external-cdxml");
    expect(objects.map((object) => object.type)).toEqual(["graphic", "graphic", "graphic"]);
    expect(circle).toMatchObject({
      graphicKind: "ellipse",
      style: {
        strokeColor: "#0000ff",
        fillColor: "#0000ff",
        fillMode: "gloss"
      }
    });
    expect(wavy).toMatchObject({
      graphicKind: "path",
      style: {
        strokeColor: "#ff00ff"
      },
      data: {
        artPathKind: "wavy"
      }
    });
    expect(wavy.data.lineStart?.x).toBeCloseTo(268, 6);
    expect(wavy.data.lineStart?.y).toBeCloseTo(673.3333333333334, 6);
    expect(wavy.data.lineEnd?.x).toBeCloseTo(439.5466666666667, 6);
    expect(wavy.data.lineEnd?.y).toBeCloseTo(501.7866666666667, 6);
    expect(wavy.x).toBeCloseTo(266.7733333333333, 6);
    expect(wavy.y).toBeCloseTo(500.56, 6);
    expect(wavy.width).toBeCloseTo(174, 6);
    expect(wavy.height).toBeCloseTo(174, 6);
    expect(rectangle).toMatchObject({
      graphicKind: "rect",
      style: {
        strokeColor: "#ff0000",
        fillColor: "#ff0000",
        fillMode: "solid"
      }
    });

    const exported = exportDocumentToCdxml(opened.document ?? documentWithObjects([]), { creationProgram: "Shape Round Trip Test" });
    expect(exported.contents).toContain("<colortable>");
    expect(exported.contents).toContain('GraphicType="Oval"');
    expect(exported.contents).toContain('OvalType="Circle Shaded"');
    expect(exported.contents).toContain('color="8"');
    expect(exported.contents).toContain("<arrow ");
    expect(exported.contents).toContain('LineType="Wavy"');
    expect(exported.contents).toContain('color="9"');
    expect(exported.contents).toContain('GraphicType="Rectangle"');
    expect(exported.contents).toContain('RectangleType="Filled"');
    expect(exported.contents).toContain('color="4"');
    expect(exported.warnings).toEqual([]);
  });

  it("opens legacy JSON with a BOM and leading whitespace", () => {
    const document = documentWithObjects([singleBondMolecule()]);
    const result = openChemDraftPayload(`\uFEFF  ${serializeDocument(document)}`);

    expect(result.source).toBe("legacy-json");
    expect(result.warnings).toEqual([]);
    expect(result.document).toEqual(document);
  });

  it("returns warning results for empty or unrecognized payloads", () => {
    const empty = openChemDraftPayload("\uFEFF  ");
    const unrecognized = openChemDraftPayload("not a document");

    expect(empty.document).toBeUndefined();
    expect(empty.warnings.map((item) => item.code)).toContain("cdxml.empty_payload");
    expect(unrecognized.document).toBeUndefined();
    expect(unrecognized.warnings.map((item) => item.code)).toContain("cdxml.unrecognized_payload");
  });

  it("detects tampered embedded native payloads", () => {
    const document = documentWithObjects([singleBondMolecule()]);
    const result = exportDocumentToCdxml(document, { creationProgram: "Tamper Test" });
    const payload = extractObjectTag(result.contents, ChemDraftObjectTags.nativeDocument);
    const tampered = result.contents.replace(payload, `${payload.slice(0, -1)}A`);
    const opened = openChemDraftPayload(tampered);

    expect(opened.document).toBeUndefined();
    expect(opened.warnings.map((item) => item.code)).toContain("cdxml.native_payload_hash_mismatch");
  });

  it("detects visible-layer modification and returns a conflict instead of silently restoring stale JSON", () => {
    const document = documentWithObjects([singleBondMolecule()]);
    const result = exportDocumentToCdxml(document, { creationProgram: "Conflict Test" });
    const externallyEdited = result.contents.replace("</fragment>", "</fragment><t id=\"999\" p=\"0 0\">Edited elsewhere</t>");
    const opened = openChemDraftPayload(externallyEdited);

    expect(opened.document).toBeUndefined();
    expect(opened.conflict?.kind).toBe("visible-layer-modified");
    expect(opened.conflict?.embeddedDocument).toEqual(document);
    expect(opened.conflict?.visibleDocument?.pages[0].objects.some((object) => object.type === "text")).toBe(true);
    expect(opened.warnings.map((item) => item.code)).toContain("cdxml.visible_layer_modified");
  });

  it("still opens codec-v1 envelopes ChemDraft already wrote", () => {
    // v1 is every .cdxml this app shipped before the coordinate order was corrected. Its embedded
    // payload is native JSON and was always right, so accepting the version is the whole migration:
    // drop v1 from the supported set and every existing document fails to open.
    const document = createEmptyDocument({ now: "2026-06-06T00:00:00.000Z" });
    const molecule = singleBondMolecule();
    const withMolecule: ChemDraftDocument = {
      ...document,
      pages: [{ ...document.pages[0], objects: [molecule] }]
    };
    const exported = exportDocumentToCdxml(withMolecule, { creationProgram: "V1 Compatibility" });
    const asV1 = replaceObjectTag(exported.contents, ChemDraftObjectTags.codecVersion, CdxmlEnvelopeCodecVersionV1);
    const opened = openChemDraftPayload(asV1);

    expect(opened.source).toBe("native-payload");
    expect(opened.warnings.map((item) => item.code)).not.toContain("cdxml.codec_version_unsupported");
    expect(opened.document?.pages[0].objects[0]).toEqual(molecule);
  });

  it("transposes the visible layer of a codec-v1 envelope whose payload is gone", () => {
    // A v1 file stripped of its payload leaves only a visible layer ChemDraft wrote y-first.
    // Reading it with the corrected parsers yields the exact transpose, so swapping back recovers
    // the true geometry: p="75 111" was authored as (x 111, y 75) — a horizontal bond.
    const opened = openChemDraftPayload(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE CDXML SYSTEM "http://www.cambridgesoft.com/xml/cdxml.dtd">
<CDXML CreationProgram="ChemDraft 0.1.0">
  <page id="p1" BoundingBox="0 0 792 612">
    <objecttag Name="${ChemDraftObjectTags.codecVersion}" Persistent="yes" TagType="String" Value="${CdxmlEnvelopeCodecVersionV1}"/>
    <fragment id="f1">
      <n id="a1" p="75 75"/>
      <n id="a2" p="75 111"/>
      <b id="b1" B="a1" E="a2" Order="1"/>
    </fragment>
  </page>
</CDXML>`);
    const molecule = opened.document?.pages[0].objects[0] as MoleculeObject | undefined;

    expect(molecule?.atoms).toHaveLength(2);
    expect(molecule?.atoms[0]?.x).toBeCloseTo(100);
    expect(molecule?.atoms[0]?.y).toBeCloseTo(100);
    expect(molecule?.atoms[1]?.x).toBeCloseTo(148);
    expect(molecule?.atoms[1]?.y).toBeCloseTo(100);
  });

  it("transposes only the parts of a codec-v1 layer that were written y-first", () => {
    // Codec v1 was MIXED, which is what makes a blanket transpose wrong. `formatPoint` wrote atom
    // and text `p` y-first, but `formatXyPoint` (Head3D/Tail3D/Center3D) and `formatXyBoundingBox`
    // (graphic/arrow BoundingBox) wrote x-first. `importShapeGraphic` tags everything it builds
    // with `cdxmlCoordinateSpace: "xy"`, and that tag is what says "already spec order, leave it".
    const opened = openChemDraftPayload(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE CDXML SYSTEM "http://www.cambridgesoft.com/xml/cdxml.dtd">
<CDXML CreationProgram="ChemDraft 0.1.0">
  <page id="p1" BoundingBox="0 0 792 612">
    <objecttag Name="${ChemDraftObjectTags.codecVersion}" Persistent="yes" TagType="String" Value="${CdxmlEnvelopeCodecVersionV1}"/>
    <fragment id="f1">
      <n id="a1" p="75 75"/>
      <n id="a2" p="75 111"/>
      <b id="b1" B="a1" E="a2" Order="1"/>
    </fragment>
    <arrow id="34" BoundingBox="200 296 320 304" Head3D="320 300 0" Tail3D="200 300 0" ArrowheadHead="Full" ArrowheadType="Solid"/>
  </page>
</CDXML>`);
    const objects = opened.document?.pages[0].objects ?? [];
    const molecule = objects.find((object) => object.type === "molecule") as MoleculeObject | undefined;
    const arrow = objects.find((object) => object.type === "graphic") as GraphicObject | undefined;

    // The atoms WERE y-first, so they transpose: p="75 111" was authored as (x 111, y 75).
    expect(molecule?.atoms[0]?.x).toBeCloseTo(100);
    expect(molecule?.atoms[0]?.y).toBeCloseTo(100);
    expect(molecule?.atoms[1]?.x).toBeCloseTo(148);
    expect(molecule?.atoms[1]?.y).toBeCloseTo(100);

    // The arrow was ALREADY x-first, so it must be left alone: tail (200,300) -> head (320,300)
    // is horizontal, and transposing it would stand it up vertically.
    expect(arrow?.data.lineStart?.y).toBeCloseTo(arrow?.data.lineEnd?.y ?? Number.NaN, 6);
    expect((arrow?.data.lineEnd?.x ?? 0) - (arrow?.data.lineStart?.x ?? 0)).toBeCloseTo(120 * (4 / 3), 6);
    expect(arrow!.width).toBeGreaterThan(arrow!.height);
  });

  it("returns a friendly unsupported-version warning for forward codec versions", () => {
    const document = createEmptyDocument({ now: "2026-06-06T00:00:00.000Z" });
    const result = exportDocumentToCdxml(document, { creationProgram: "Future Test" });
    const future = replaceObjectTag(result.contents, ChemDraftObjectTags.codecVersion, "chemdraft.cdxml.v999");
    const opened = openChemDraftPayload(future);

    expect(opened.document).toBeUndefined();
    expect(opened.warnings.map((item) => item.code)).toContain("cdxml.codec_version_unsupported");
  });

  it("returns a friendly unsupported-version warning for forward legacy JSON schemas", () => {
    const document = createEmptyDocument({ now: "2026-06-06T00:00:00.000Z" });
    const futureJson = JSON.stringify({ ...document, schema: "chemdraft.document.v999" }, null, 2);
    const opened = openChemDraftPayload(futureJson);

    expect(opened.document).toBeUndefined();
    expect(opened.source).toBe("legacy-json");
    expect(opened.warnings.map((item) => item.code)).toContain("cdxml.schema_version_unsupported");
  });

  it("reports external CDXML without a supported visible subset instead of crashing", () => {
    const opened = openChemDraftPayload(cdxmlFixture("empty-page.cdxml"));

    expect(opened.source).toBe("external-cdxml");
    expect(opened.document).toBeUndefined();
    expect(opened.warnings.map((item) => item.code)).toContain("cdxml.external_import_not_implemented");
  });

  it("returns a warning result for malformed XML", () => {
    const opened = openChemDraftPayload("<CDXML><page></CDXML>");

    expect(opened.document).toBeUndefined();
    expect(opened.warnings.map((item) => item.code)).toContain("cdxml.malformed_xml");
  });

  it("imports a synthetic visible CDXML molecule subset as a valid native molecule", () => {
    const opened = openChemDraftPayload(cdxmlFixture("heteroatom-double.cdxml"));

    expect(opened.document).toBeDefined();
    const molecule = opened.document?.pages[0].objects[0] as MoleculeObject | undefined;
    expect(molecule).toMatchObject({
      type: "molecule",
      structureFormat: "unknown",
      structure: "",
      atoms: [
        { element: "C", x: 100, y: 100, formalCharge: 0 },
        { element: "O", x: 148, y: 100, formalCharge: -1 }
      ],
      bonds: [{ fromAtomId: "atom_001", toAtomId: "atom_002", order: "double" }]
    });
    expect(opened.warnings.map((item) => item.code)).toContain("cdxml.structure_string_not_derived");
  });

  it("imports CDXML p and BoundingBox coordinates in spec order (x then y)", () => {
    // Two fragments stacked vertically at the same x, with a label below both. Written in spec
    // order — "x y" points, "left top right bottom" boxes — so the imported layout must agree.
    const opened = openChemDraftPayload(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE CDXML SYSTEM "http://www.cambridgesoft.com/xml/cdxml.dtd">
<CDXML CreationProgram="ChemDraft Synthetic Fixture">
  <page id="p1" BoundingBox="0 0 540 720">
    <fragment id="top" BoundingBox="100 120 100 156">
      <n id="a1" p="100 120"/>
      <n id="a2" p="100 156"/>
      <b id="b1" B="a1" E="a2" Order="1"/>
    </fragment>
    <fragment id="bottom" BoundingBox="100 320 100 356">
      <n id="a3" p="100 320"/>
      <n id="a4" p="100 356"/>
      <b id="b2" B="a3" E="a4" Order="1"/>
    </fragment>
    <t id="label" p="100 520">vertical stack</t>
  </page>
</CDXML>`);

    const [top, bottom, label] = opened.document?.pages[0].objects ?? [];

    expect(top?.type).toBe("molecule");
    expect(bottom?.type).toBe("molecule");
    expect(label?.type).toBe("text");
    expect(top?.x).toBeCloseTo(bottom?.x ?? 0);
    expect(bottom?.y ?? 0).toBeGreaterThan((top?.y ?? 0) + 100);
    expect(label?.y ?? 0).toBeGreaterThan((bottom?.y ?? 0) + 100);
  });

  it("imports ChemDraw CDXML faithfully — no rotation, no mirror", () => {
    const opened = openChemDraftPayload(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE CDXML SYSTEM "https://static.chemistry.revvitycloud.com/cdxml/CDXML.dtd">
<CDXML CreationProgram="ChemDraw 26.0.0.6599">
  <page id="p1" BoundingBox="0 0 540 720">
    <fragment id="vertical" BoundingBox="100 120 100 156">
      <n id="a1" p="100 120" Element="8" NumHydrogens="1"><t p="96 118" BoundingBox="94 112 102 124">OH</t></n>
      <n id="a2" p="100 156"/>
      <b id="b1" B="a1" E="a2" Order="1"/>
    </fragment>
  </page>
</CDXML>`);

    const molecule = opened.document?.pages[0].objects[0] as MoleculeObject | undefined;

    // p="100 120" and p="100 156" are (x, y): a vertical bond at x=100, imported at the 4/3 scale.
    expect(molecule?.atoms[0]?.x).toBeCloseTo(133.33333333333334);
    expect(molecule?.atoms[0]?.y).toBeCloseTo(160);
    expect(molecule?.atoms[1]?.x).toBeCloseTo(133.33333333333334);
    expect(molecule?.atoms[1]?.y).toBeCloseTo(208);
    // The OH label box "94 112 102 124" centres at (98, 118), up-and-LEFT of its atom at (100, 120).
    // The old CCW-90 compensation turned that into +x — the mirror, baked into the expectation. (A bare element
    // symbol such as "Cl" is centred on its atom whatever its box says since #655 b r14, so this reads "OH"; the Cl
    // case is the next test's.)
    expect(molecule?.atoms[0]?.labelOffset?.x).toBeCloseTo(-2.666666666666657);
    expect(molecule?.atoms[0]?.labelOffset?.y).toBeCloseTo(-2.666666666666657);
    expect((molecule?.height ?? 0)).toBeGreaterThan(molecule?.width ?? 0);
  });

  it("reads a Cl label's box offset unmirrored where the Cl is a nickname, and centres a plain Cl element on its atom", () => {
    const opened = (node: string) => openChemDraftPayload(`<?xml version="1.0" encoding="UTF-8"?>
<CDXML CreationProgram="ChemDraw 26.0.0.6599">
  <page id="p1" BoundingBox="0 0 540 720">
    <fragment id="vertical" BoundingBox="100 120 100 156">
      <n id="a1" p="100 120" ${node}><t p="96 118" BoundingBox="94 112 102 124">Cl</t></n>
      <n id="a2" p="100 156"/>
      <b id="b1" B="a1" E="a2" Order="1"/>
    </fragment>
  </page>
</CDXML>`).document?.pages[0].objects[0] as MoleculeObject | undefined;
    // The Cl label box "94 112 102 124" centres at (98, 118), up-and-LEFT of its atom at (100, 120): a nickname spelled
    // "Cl" keeps that offset, the mirror of which the old CCW-90 compensation baked in (#655 b r15: in r14 every
    // label spelled as one element symbol was centred on its atom, a nickname too).
    const nickname = opened(`NodeType="Nickname" NickName="Cl"`);
    expect(nickname?.atoms[0]?.labelOffset?.x).toBeCloseTo(-2.666666666666657);
    expect(nickname?.atoms[0]?.labelOffset?.y).toBeCloseTo(-2.666666666666657);
    // A plain chlorine node is one element symbol: centred on its atom whatever its box says (#655 b r14).
    const chlorine = opened(`Element="17"`);
    expect(chlorine?.atoms[0]?.element).toBe("Cl");
    expect(chlorine?.atoms[0]?.x).toBeCloseTo(133.33333333333334);
    expect(chlorine?.atoms[0]?.y).toBeCloseTo(160);
    expect(chlorine?.atoms[0]?.labelOffset).toBeUndefined();
  });

  it("imports a renamed ChemDraw CDXML file from the visible layer when ChemDraft payload tags are absent", () => {
    const opened = openChemDraftPayload(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE CDXML SYSTEM "http://www.cambridgesoft.com/xml/cdxml.dtd">
<CDXML CreationProgram="External CDXML Fixture">
  <page id="page_001" BoundingBox="0 0 792 612">
    <fragment id="1" BoundingBox="145.6553 124.875 224.6208 168.0677">
      <n id="2" p="157.6553 130.875"/>
      <n id="3" p="157.6553 147.375"/>
      <n id="4" p="173.2089 152.8828"/>
      <n id="5" p="183.5926 140.0599"/>
      <n id="6" p="199.1462 145.5677"/>
      <n id="7" p="199.1462 162.0677"/>
      <n id="8" p="212.6208 136.0448"/>
      <b id="9" B="2" E="3" Order="1"/>
      <b id="10" B="3" E="4" Order="1"/>
      <b id="11" B="4" E="5" Order="1"/>
      <b id="12" B="5" E="6" Order="1"/>
      <b id="13" B="6" E="7" Order="1"/>
      <b id="14" B="6" E="8" Order="1"/>
    </fragment>
  </page>
</CDXML>`);

    const molecule = opened.document?.pages[0].objects[0] as MoleculeObject | undefined;
    expect(opened.source).toBe("external-cdxml");
    expect(molecule?.atoms).toHaveLength(7);
    expect(molecule?.bonds).toHaveLength(6);
    // A real ChemDraw file: p="157.6553 130.875" is already (x, y), so the import is a plain 4/3
    // scale with no swap. The three round-trip assertions at the end of this test are the proof
    // that the reader and the writer agree on that order.
    expect(molecule?.atoms[0]?.element).toBe("C");
    expect(molecule?.atoms[0]?.x).toBeCloseTo(210.20706666666667);
    expect(molecule?.atoms[0]?.y).toBeCloseTo(174.5);
    expect(molecule?.atoms[5]?.element).toBe("C");
    expect(molecule?.atoms[5]?.x).toBeCloseTo(265.52826666666665);
    expect(molecule?.atoms[5]?.y).toBeCloseTo(216.0896);
    expect(molecule?.bonds[5]).toMatchObject({
      fromAtomId: "atom_005",
      toAtomId: "atom_007",
      order: "single"
    });
    expect(opened.warnings.map((item) => item.code)).toContain("cdxml.external_subset_imported");

    const exported = exportDocumentToCdxml(opened.document!);
    expect(exported.contents).toContain('p="157.6553 130.875"');
    expect(exported.contents).toContain('p="199.1462 162.0677"');
    expect(exported.contents).toContain('p="212.6208 136.0448"');
  });

  it("infers ring double-bond side from ChemDraw circular ordering", () => {
    const opened = openChemDraftPayload(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE CDXML SYSTEM "http://www.cambridgesoft.com/xml/cdxml.dtd">
<CDXML CreationProgram="ChemDraft Synthetic Fixture">
  <page id="p1" BoundingBox="0 0 540 720">
    <fragment id="ring" BoundingBox="80 80 170 170">
      <n id="a1" p="100 100"/>
      <n id="a2" p="136 100"/>
      <n id="a3" p="154 132"/>
      <n id="a4" p="136 164"/>
      <n id="a5" p="100 164"/>
      <n id="a6" p="82 132"/>
      <b id="b12" B="a1" E="a2" Order="2" BondCircularOrdering="b61 0 0 b23"/>
      <b id="b23" B="a2" E="a3"/>
      <b id="b34" B="a3" E="a4" Order="2" DoublePosition="Left"/>
      <b id="b45" B="a4" E="a5"/>
      <b id="b56" B="a5" E="a6"/>
      <b id="b61" B="a6" E="a1"/>
    </fragment>
  </page>
</CDXML>`);

    const molecule = opened.document?.pages[0].objects[0] as MoleculeObject | undefined;

    // Orientation pin: a1 p="100 100" and a2 p="136 100" share a y and run left-to-right. The
    // inward check below is mirror-invariant on its own, so the hexagon's pose is asserted here.
    expect(molecule?.atoms[0]?.y).toBeCloseTo(molecule?.atoms[1]?.y ?? Number.NaN);
    expect(molecule?.atoms[1]?.x).toBeGreaterThan(molecule?.atoms[0]?.x ?? Number.NaN);
    expect(molecule?.bonds[0].order).toBe("double");
    expect(molecule?.bonds[2].order).toBe("double");
    expectRingDoubleBondsPointInward(molecule);
  });

  it("keeps imported cyclic double-bond secondary lines inside the ring", () => {
    const opened = openChemDraftPayload(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE CDXML SYSTEM "http://www.cambridgesoft.com/xml/cdxml.dtd">
<CDXML CreationProgram="ChemDraft Synthetic Fixture">
  <page id="p1" BoundingBox="0 0 540 720">
    <fragment id="ring" BoundingBox="80 80 170 170">
      <n id="a1" p="100 100"/>
      <n id="a2" p="136 100"/>
      <n id="a3" p="154 132"/>
      <n id="a4" p="136 164"/>
      <n id="a5" p="100 164"/>
      <n id="a6" p="82 132"/>
      <b id="b12" B="a1" E="a2" Order="2"/>
      <b id="b23" B="a2" E="a3"/>
      <b id="b34" B="a3" E="a4" Order="2" DoublePosition="Left"/>
      <b id="b45" B="a4" E="a5"/>
      <b id="b56" B="a5" E="a6"/>
      <b id="b61" B="a6" E="a1"/>
    </fragment>
  </page>
</CDXML>`);

    const molecule = opened.document?.pages[0].objects[0] as MoleculeObject | undefined;

    expect(molecule?.bonds[0].order).toBe("double");
    expect(molecule?.bonds[2].order).toBe("double");
    expectRingDoubleBondsPointInward(molecule);
  });

  it("imports synthetic single and triple bond fixtures", () => {
    const single = openChemDraftPayload(cdxmlFixture("single-bond.cdxml"));
    const triple = openChemDraftPayload(cdxmlFixture("triple-bond.cdxml"));

    expect((single.document?.pages[0].objects[0] as MoleculeObject | undefined)?.bonds[0].order).toBe("single");
    expect((triple.document?.pages[0].objects[0] as MoleculeObject | undefined)?.bonds[0].order).toBe("triple");
    expect((triple.document?.pages[0].objects[0] as MoleculeObject | undefined)?.atoms[1].element).toBe("N");
  });

  it("imports aromatic and visible bond display fixture paths", () => {
    const aromatic = openChemDraftPayload(cdxmlFixture("aromatic-bond.cdxml"));
    const displays = openChemDraftPayload(cdxmlFixture("wedge-hash-dash-bold.cdxml"));
    const displayMolecule = displays.document?.pages[0].objects[0] as MoleculeObject | undefined;

    expect((aromatic.document?.pages[0].objects[0] as MoleculeObject | undefined)?.bonds[0].order).toBe("aromatic");
    expect(aromatic.warnings.map((item) => item.code)).toContain("cdxml.aromatic_bond_import_approximation");
    expect(displayMolecule?.bonds.map((bond) => bond.display?.bondStyle)).toEqual([
      "wedge",
      "hashed",
      "dashed",
      "bold"
    ]);
    expect(displays.warnings.map((item) => item.code)).not.toContain("cdxml.bond_display_unsupported");
  });

  it("imports ChemDraw wedge/hash stereo bonds with the narrow end kept at the stereocenter", () => {
    const opened = openChemDraftPayload(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE CDXML SYSTEM "http://www.cambridgesoft.com/xml/cdxml.dtd">
<CDXML CreationProgram="ChemDraft Synthetic Fixture">
  <page id="p1" BoundingBox="0 0 540 720">
    <fragment id="stereocenter">
      <n id="c0" p="150 150"/>
      <n id="n1" p="186 150"/>
      <n id="n2" p="114 150"/>
      <n id="n3" p="150 186"/>
      <b id="bw" B="c0" E="n1" Order="1" Display="WedgeBegin"/>
      <b id="bh" B="c0" E="n2" Order="1" Display="WedgedHashBegin"/>
      <b id="be" B="n3" E="c0" Order="1" Display="WedgeEnd"/>
    </fragment>
  </page>
</CDXML>`);

    const molecule = opened.document?.pages[0].objects[0] as MoleculeObject | undefined;

    // c0 (atom_001) is the stereocenter, so every wedge/hash narrow end (fromAtomId)
    // is atom_001, including WedgeEnd which imports with B/E swapped.
    expect(molecule?.bonds[0]).toMatchObject({
      fromAtomId: "atom_001",
      toAtomId: "atom_002",
      order: "single",
      display: { bondStyle: "wedge" }
    });
    expect(molecule?.bonds[1]).toMatchObject({
      fromAtomId: "atom_001",
      toAtomId: "atom_003",
      order: "single",
      display: { bondStyle: "hashed" }
    });
    expect(molecule?.bonds[2]).toMatchObject({
      fromAtomId: "atom_001",
      toAtomId: "atom_004",
      order: "single",
      display: { bondStyle: "wedge" }
    });
    const survivingWedges = molecule?.bonds.filter((bond) => bond.display?.bondStyle).length ?? 0;
    expect(survivingWedges).toBe(3);
    expect(opened.warnings.map((item) => item.code)).not.toContain("cdxml.bond_display_unsupported");
  });

  it("preserves CDXML atom R/S assignments as aggregate molecule stereochemistry", () => {
    const opened = openChemDraftPayload(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE CDXML SYSTEM "http://www.cambridgesoft.com/xml/cdxml.dtd">
<CDXML CreationProgram="ChemDraw 26.0.0.6599">
  <page id="p1" BoundingBox="0 0 540 720">
    <fragment id="rs-centers">
      <n id="c0" p="150 150" Geometry="Tetrahedral" AS="S"/>
      <n id="c1" p="186 150" Geometry="Tetrahedral" AS="R"/>
      <n id="n1" p="150 186" AS="N"/>
      <b id="bw" B="c0" E="n1" Order="1" Display="WedgeBegin"/>
      <b id="bh" B="c1" E="n1" Order="1" Display="WedgedHashBegin"/>
    </fragment>
  </page>
</CDXML>`);

    const molecule = opened.document?.pages[0].objects[0] as MoleculeObject | undefined;

    expect(molecule?.chemistry?.stereochemistry).toEqual(["atom_001:S", "atom_002:R"]);
    expect(molecule?.compatibility?.unknown.cdxmlAtomStereochemistryByAtomId).toEqual({
      atom_001: { assignment: "S", cdxmlAtomId: "c0", geometry: "Tetrahedral" },
      atom_002: { assignment: "R", cdxmlAtomId: "c1", geometry: "Tetrahedral" }
    });
    expect(molecule?.chemistry?.atomCount).toBe(3);
    expect(molecule?.chemistry?.bondCount).toBe(2);
    expect(opened.warnings.map((item) => item.code)).not.toContain("cdxml.bond_display_unsupported");
  });

  it("exports native wedge and hash bonds as ChemDraw Begin-variant Display values", () => {
    const document = documentWithObjects([
      {
        ...singleBondMolecule(),
        atoms: [
          { id: "atom_001", element: "C", x: 100, y: 100, formalCharge: 0 },
          { id: "atom_002", element: "C", x: 148, y: 100, formalCharge: 0 },
          { id: "atom_003", element: "O", x: 100, y: 148, formalCharge: 0 }
        ],
        bonds: [
          { id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single", display: { bondStyle: "wedge" } },
          { id: "bond_002", fromAtomId: "atom_001", toAtomId: "atom_003", order: "single", display: { bondStyle: "hashed" } }
        ]
      }
    ]);
    const result = exportDocumentToCdxml(document, { creationProgram: "Stereo Export Test" });

    expect(result.warnings).toEqual([]);
    expect(result.contents).toContain('Display="WedgeBegin"');
    expect(result.contents).toContain('Display="WedgedHashBegin"');
    expect(result.contents).not.toContain('Display="wedge"');
  });

  it("imports synthetic reciprocal CrossingBonds as native page crossing overrides", () => {
    const opened = openChemDraftPayload(cdxmlFixture("crossing-bonds.cdxml"));

    expect(opened.document?.pages[0].objects.map((object) => object.type)).toEqual([
      "molecule",
      "molecule",
      "bracket",
      "unknown-compatibility-object"
    ]);
    expect(opened.document?.pages[0].crossings).toEqual([{
      bonds: [
        { objectId: "cdxml_molecule_1_1", bondId: "bond_001" },
        { objectId: "cdxml_molecule_1_2", bondId: "bond_001" }
      ],
      front: { objectId: "cdxml_molecule_1_2", bondId: "bond_001" }
    }]);
    expect(opened.warnings.map((item) => item.code)).toEqual(
      expect.arrayContaining([
        "cdxml.bracket_group_preserved"
      ])
    );
    expect(opened.warnings.map((item) => item.code)).not.toContain("cdxml.bond_display_unsupported");
  });

  it("keeps a BactVue-style visible subset fixture for integrated CDXML interop checks", () => {
    const opened = openChemDraftPayload(cdxmlFixture("bactvue-visible-subset.cdxml"));

    expect(opened.document?.pages[0].objects.map((object) => object.type)).toEqual([
      "text",
      "graphic",
      "molecule",
      "molecule",
      "molecule",
      "bracket",
      "unknown-compatibility-object"
    ]);
    expect((opened.document?.pages[0].objects[0] as TextObject | undefined)?.text).toBe("DIPEA, DMSO");
    // The FullHead reaction arrow imports as an editable art arrow tagged with its chemical identity.
    expect((opened.document?.pages[0].objects[1] as GraphicObject | undefined)?.data.artToolId).toBe("reactionArrow");
    expect(opened.warnings.map((item) => item.code)).not.toContain("cdxml.bond_display_unsupported");
    expect(opened.warnings.map((item) => item.code)).toContain("cdxml.bracket_group_preserved");
  });

  it("exports native crossing overrides as visible reciprocal CrossingBonds and coherent Z values", () => {
    const back = {
      ...singleBondMolecule(),
      id: "mol_back",
      atoms: [
        { id: "atom_001", element: "C", x: 100, y: 100, formalCharge: 0 },
        { id: "atom_002", element: "C", x: 180, y: 180, formalCharge: 0 }
      ]
    };
    const front = {
      ...singleBondMolecule(),
      id: "mol_front",
      atoms: [
        { id: "atom_001", element: "C", x: 180, y: 100, formalCharge: 0 },
        { id: "atom_002", element: "C", x: 100, y: 180, formalCharge: 0 }
      ]
    };
    const base = documentWithObjects([back, front]);
    const document = ChemDraftDocumentSchema.parse({
      ...base,
      pages: [{
        ...base.pages[0],
        crossings: [{
          bonds: [
            { objectId: "mol_back", bondId: "bond_001" },
            { objectId: "mol_front", bondId: "bond_001" }
          ],
          front: { objectId: "mol_front", bondId: "bond_001" }
        }]
      }]
    });
    const exported = exportDocumentToCdxml(document, { creationProgram: "Crossing Export Test" });

    expect(exported.contents).toContain("CrossingBonds=");
    expect(exported.contents).toContain('Z="1"');
    expect(exported.contents).toContain('Z="2"');
    expect(exported.contents).not.toContain("native-crossing-hit-target");
    expect(openChemDraftPayload(exported.contents).document?.pages[0].crossings).toEqual(document.pages[0].crossings);
  });

  it("imports synthetic text, plus text, molecule, and reaction arrow fixtures", () => {
    const textPlusMolecule = openChemDraftPayload(cdxmlFixture("text-plus-molecule.cdxml"));
    const reactionArrow = openChemDraftPayload(cdxmlFixture("reaction-arrow.cdxml"));

    expect(textPlusMolecule.document?.pages[0].objects.map((object) => object.type)).toEqual([
      "text",
      "text",
      "molecule"
    ]);
    expect((textPlusMolecule.document?.pages[0].objects[0] as TextObject | undefined)?.text).toBe("  reagent & label  ");
    expect((textPlusMolecule.document?.pages[0].objects[1] as TextObject | undefined)?.text).toBe("+");
    // A reaction (FullHead) arrow imports as an editable art arrow carrying its chemical identity.
    expect((reactionArrow.document?.pages[0].objects[0] as GraphicObject | undefined)?.data.artToolId).toBe("reactionArrow");
  });

  it("warns for approximated brackets and exports curved art as a real curve", () => {
    const bracket = exportDocumentToCdxml(documentWithObjects([
      {
        id: "bracket_001",
        type: "bracket",
        x: 144, y: 126, width: 16, height: 64, rotation: 30, style: {},
        bracketKind: "square", side: "open", pairId: "bracket_pair",
        containedObjectIds: []
      },
      {
        id: "bracket_002",
        type: "bracket",
        x: 244, y: 126, width: 16, height: 64, rotation: 30, style: {},
        bracketKind: "square", side: "close", pairId: "bracket_pair",
        containedObjectIds: []
      }
    ]), { creationProgram: "T" });

    // Rotated pairs retain their group with an axis-aligned glyph approximation.
    expect(bracket.contents).toContain("<bracketedgroup");
    expect(bracket.contents).toContain('GraphicType="Bracket"');
    expect(bracket.warnings.map((warning) => warning.code)).toContain("cdxml.bracket_geometry_approximated");

    const orbital = exportDocumentToCdxml(documentWithObjects([
      {
        id: "graphic_lobe",
        type: "graphic",
        x: 100, y: 100, width: 40, height: 60, rotation: 0,
        style: { strokeColor: "#000000", fillColor: "none" },
        graphicKind: "path",
        data: {
          artPathKind: "bezier",
          pathClosed: true,
          pathNodes: [
            { point: { x: 20, y: 56 } },
            { point: { x: 6, y: 16 } },
            { point: { x: 34, y: 16 } }
          ]
        }
      }
    ]), { creationProgram: "T" });

    expect(orbital.contents).toContain('<curve ');
    expect(orbital.contents).toContain('Closed="yes"');
    expect(orbital.contents).not.toContain('GraphicType="Unknown"');
    expect(orbital.warnings.map((warning) => warning.code)).not.toContain("cdxml.graphic_shape_payload_only");

    // A shape CDXML can represent stays quiet.
    const oval = exportDocumentToCdxml(documentWithObjects([
      {
        id: "graphic_oval",
        type: "graphic",
        x: 100, y: 100, width: 48, height: 48, rotation: 0,
        style: { strokeColor: "#000000" },
        graphicKind: "ellipse",
        data: {}
      }
    ]), { creationProgram: "T" });
    expect(oval.contents).toContain('GraphicType="Oval"');
    expect(oval.warnings.map((warning) => warning.code)).not.toContain("cdxml.graphic_shape_payload_only");
  });

  it("imports semantic reaction arrows with a frame that matches their endpoints", () => {
    // CDXRectangle is "left top right bottom" and CDXPoint2D is "x y". Reading either transposed
    // detaches the frame from the line: the arrow still draws between its endpoints, but selection
    // and transform geometry describe the mirrored shape. Assert the frame spans the endpoints.
    const arrowCdxml = (arrowType: string, horizontal: boolean) => {
      const box = horizontal ? "120 120 216 120" : "120 120 120 216";
      const start = "120 120";
      const end = horizontal ? "216 120" : "120 216";
      return `<?xml version="1.0" encoding="UTF-8"?>
<CDXML CreationProgram="Arrow Frame Test">
  <page id="1" BoundingBox="0 0 540 720">
    <graphic id="a1" GraphicType="Line" ArrowType="${arrowType}" BoundingBox="${box}" Start="${start}" End="${end}"/>
  </page>
</CDXML>`;
    };

    for (const arrowType of ["FullHead", "Resonance", "Equilibrium", "RetroSynthetic"]) {
      const horizontal = openChemDraftPayload(arrowCdxml(arrowType, true)).document?.pages[0].objects[0] as GraphicObject;
      expect(horizontal.width, `${arrowType} horizontal width`).toBeGreaterThan(horizontal.height);
      // The frame must span the endpoints it drew between, not their transpose.
      expect(horizontal.width).toBeCloseTo(Math.abs((horizontal.data.lineEnd?.x ?? 0) - (horizontal.data.lineStart?.x ?? 0)), 6);

      const vertical = openChemDraftPayload(arrowCdxml(arrowType, false)).document?.pages[0].objects[0] as GraphicObject;
      expect(vertical.height, `${arrowType} vertical height`).toBeGreaterThan(vertical.width);
      expect(vertical.height).toBeCloseTo(Math.abs((vertical.data.lineEnd?.y ?? 0) - (vertical.data.lineStart?.y ?? 0)), 6);
    }
  });

  it("imports a half-headed arrow as a fishhook, and says so", () => {
    // A single-barbed arrow moves ONE electron; a full head moves two. Importing HalfHead as a
    // reaction arrow asserted the wrong chemistry, and a re-export then wrote ArrowType="FullHead"
    // — laundering it with nothing said. The native fishhook head is the honest mapping, and the
    // handedness that native fishhooks do not carry is reported rather than silently dropped.
    const opened = openChemDraftPayload(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE CDXML SYSTEM "http://www.cambridgesoft.com/xml/cdxml.dtd">
<CDXML CreationProgram="Half Head Import Test">
  <page id="p1" BoundingBox="0 0 540 720">
    <graphic id="a1" GraphicType="Line" ArrowType="HalfHead" BoundingBox="120 120 216 120" Start="120 120" End="216 120"/>
  </page>
</CDXML>`);
    const arrow = opened.document?.pages[0].objects[0] as GraphicObject | undefined;

    expect(arrow?.data.artToolId).toBe("fishhookArrow");
    expect(arrow?.data.markerEnd).toMatchObject({ kind: "half-arrow" });
    expect(opened.warnings.map((item) => item.code)).toContain("cdxml.half_head_arrow_import_approximation");

    // And it must not be re-emitted as a full-headed reaction arrow.
    const exported = exportDocumentToCdxml(opened.document!);
    expect(exported.contents).not.toContain('ArrowheadHead="Full"');
  });

  it("round-trips a half-headed arrow as an Arrow with HalfLeft head", () => {
    // Importing honestly is only half the job: exporting the fishhook as a plain line still loses
    // the arrow's chemical identity, so a ChemDraw file opened and re-saved came back as a
    // decorative stroke. HalfHead is a real CDXML spelling and the fishhook is exactly what it
    // means, so the pair must survive a full lap.
    const source = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE CDXML SYSTEM "http://www.cambridgesoft.com/xml/cdxml.dtd">
<CDXML CreationProgram="Half Head Round Trip">
  <page id="p1" BoundingBox="0 0 540 720">
    <graphic id="a1" GraphicType="Line" ArrowType="HalfHead" BoundingBox="120 120 216 120" Start="120 120" End="216 120"/>
  </page>
</CDXML>`;
    const opened = openChemDraftPayload(source);
    const exported = exportDocumentToCdxml(opened.document!);

    // The visible Arrow's HalfLeft head preserves the fishhook's single-barb chemistry.
    const visibleGraphic = exported.contents
      .split("\n")
      .find((line) => line.includes("<arrow "));
    expect(visibleGraphic).toBeDefined();
    expect(visibleGraphic).toContain('ArrowheadHead="HalfLeft"');

    // Reopening the export must land on the same fishhook, not drift a second time.
    const reopened = openChemDraftPayload(exported.contents);
    const arrow = reopened.document?.pages[0].objects[0] as GraphicObject | undefined;
    expect(arrow?.data.artToolId).toBe("fishhookArrow");
    expect(arrow?.data.markerEnd).toMatchObject({ kind: "half-arrow" });
  });

  it("imports a ChemDraw <arrow> element as a real native arrow, not a bare shape", () => {
    // ChemDraw writes reaction arrows as standalone <arrow> elements; ChemDraft writes them as
    // <graphic GraphicType="Line" ArrowType=...>. Only the second path tagged the result, so an
    // imported ChemDraw arrow arrived as an untagged graphicKind:"line" — a generic shape to the
    // rest of the app. The Main toolbar offered it the SHAPE layout (fill colour, on a line),
    // `graphicObjectSupportsMarkers` returned false so its own head could not be edited, "Set as
    // Default Arrow Style" did not recognise it, and it re-exported as a decorative stroke.
    const importArrow = (attributes: string) => {
      const opened = openChemDraftPayload(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE CDXML SYSTEM "http://www.cambridgesoft.com/xml/cdxml.dtd">
<CDXML CreationProgram="Arrow Element Test">
  <page id="p1" BoundingBox="0 0 540 720">
    <arrow id="a1" BoundingBox="200 296 320 304" Head3D="320 300 0" Tail3D="200 300 0" ${attributes}/>
  </page>
</CDXML>`);
      return opened.document?.pages[0].objects[0] as GraphicObject | undefined;
    };

    // A plain forward arrow: head at one end only.
    const forward = importArrow('ArrowheadHead="Full" ArrowheadType="Solid"');
    expect(forward?.graphicKind).toBe("path");
    expect(forward?.data.artPathKind).toBe("line");
    expect(forward?.data.artToolId).toBe("reactionArrow");
    expect(forward?.data.markerEnd).toMatchObject({ kind: "filled-arrow" });

    // Heads at BOTH ends is a resonance arrow.
    const resonance = importArrow('ArrowheadHead="Full" ArrowheadTail="Full" ArrowheadType="Solid"');
    expect(resonance?.data.artToolId).toBe("resonanceArrow");
    expect(resonance?.data.markerStart).toMatchObject({ kind: "filled-arrow" });

    // A single barb is one-electron chemistry, same as ArrowType="HalfHead".
    const fishhook = importArrow('ArrowheadHead="HalfRight" ArrowheadType="Solid"');
    expect(fishhook?.data.artToolId).toBe("fishhookArrow");
    expect(fishhook?.data.markerEnd).toMatchObject({ kind: "half-arrow" });

    // A headless <arrow> is just a line: still a path so a head CAN be added, but not tagged as a
    // chemical arrow, because it does not claim to be one.
    const headless = importArrow("");
    expect(headless?.graphicKind).toBe("path");
    expect(headless?.data.artToolId).toBeUndefined();
  });

  it("reads a ChemDraw <arrow> frame consistently with its unambiguous 3D endpoints", () => {
    // Head3D/Tail3D are "x y z" in every CDX dialect, so they pin the arrow's true direction with
    // no convention to argue about. A real ChemDraw 26 document was inspected to settle this: its
    // arrow's BoundingBox agreed with its Head3D/Tail3D only when read left-top-right-bottom, and
    // its page box read portrait only when read x-first. This fixture is hand-authored to carry
    // the same discriminating shape — a horizontal arrow inside a thin band centred on its axis.
    const opened = openChemDraftPayload(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE CDXML SYSTEM "http://www.cambridgesoft.com/xml/cdxml.dtd">
<CDXML CreationProgram="ChemDraw Shaped Fixture">
  <page id="33" BoundingBox="0 0 540 720">
    <arrow id="34" BoundingBox="200 296 320 304" ArrowheadHead="Full" ArrowheadType="Solid" Head3D="320 300 0" Tail3D="200 300 0"/>
    <graphic id="35" GraphicType="Rectangle" BoundingBox="200 296 320 304"/>
  </page>
</CDXML>`);
    const arrow = opened.document?.pages[0].objects[0] as GraphicObject | undefined;
    const rectangle = opened.document?.pages[0].objects[1] as GraphicObject | undefined;

    // The arrow's frame is derived from Head3D/Tail3D: tail (200, 300) -> head (320, 300), so it
    // must import horizontal and 120 units long at the 4/3 scale.
    expect(arrow).toBeDefined();
    expect(arrow!.data.lineStart?.y).toBeCloseTo(arrow!.data.lineEnd?.y ?? Number.NaN, 6);
    expect((arrow!.data.lineEnd?.x ?? 0) - (arrow!.data.lineStart?.x ?? 0)).toBeCloseTo(120 * (4 / 3), 6);
    expect(arrow!.width).toBeGreaterThan(arrow!.height);

    // The rectangle's frame comes only from the BoundingBox, so it is what pins the box order:
    // "200 296 320 304" is a 120x8 band read left-top-right-bottom, and a 8x120 one transposed.
    expect(rectangle).toBeDefined();
    expect(rectangle!.width).toBeCloseTo(120 * (4 / 3), 6);
    expect(rectangle!.height).toBeCloseTo(8 * (4 / 3), 6);
    expect(rectangle!.x).toBeCloseTo(200 * (4 / 3), 6);
    expect(rectangle!.y).toBeCloseTo(296 * (4 / 3), 6);
  });

  it("reads a standalone <arrow>'s heads from ArrowheadHead/ArrowheadTail and writes them back", () => {
    // A standalone <arrow> carries neither GraphicType nor ArrowType, so keying the arrowhead off
    // those — the reaction-arrow spelling — dropped the head from every arrow ChemDraw writes: a
    // solid-headed arrow imported as a bare line. An <arrow>'s heads live in ArrowheadHead and
    // ArrowheadTail (which ends are headed) crossed with ArrowheadType (how they are drawn).
    const opened = openChemDraftPayload(cdxmlFixture("arrow-heads.cdxml"));
    const [solid, angle, half, doubleEnded, headless] = (opened.document?.pages[0].objects ?? []) as GraphicObject[];

    expect(solid.data.markerEnd).toEqual({ kind: "filled-arrow", sizePx: 16 });
    expect(solid.data.markerStart).toBeUndefined();
    expect(angle.data.markerEnd).toEqual({ kind: "open-arrow", sizePx: 16 });
    expect(half.data.markerEnd).toEqual({ kind: "half-arrow", sizePx: 14 });
    expect(doubleEnded.data.markerEnd).toEqual({ kind: "filled-arrow", sizePx: 16 });
    expect(doubleEnded.data.markerStart).toEqual({ kind: "filled-arrow", sizePx: 16 });

    // ArrowheadType with no ArrowheadHead is how ChemDraw writes a plain line arrow, so the type
    // alone must not conjure a head.
    expect(headless.data.markerEnd).toBeUndefined();
    expect(headless.data.markerStart).toBeUndefined();

    const exported = exportDocumentToCdxml(opened.document ?? documentWithObjects([]), {
      creationProgram: "Arrowhead Round Trip Test"
    });
    expect(exported.warnings).toEqual([]);
    expect(exported.contents).toContain('ArrowheadHead="Full" ArrowheadType="Solid"');
    expect(exported.contents).toContain('ArrowheadHead="Full" ArrowheadType="Angle"');
    expect(exported.contents).toContain('ArrowheadHead="HalfLeft" ArrowheadType="Solid"');
    expect(exported.contents).toContain('ArrowheadHead="Full" ArrowheadTail="Full" ArrowheadType="Solid"');

    // Close the loop through the reader — the writer's own arrows, read back as a foreign document,
    // must carry the same heads. Reopening the exported envelope would only prove the embedded
    // native payload survived, which says nothing about the visible layer other programs see.
    const arrows = exported.contents.match(/<arrow [^>]*\/>/g) ?? [];
    expect(arrows).toHaveLength(5);
    const reopened = openChemDraftPayload(`<?xml version="1.0" encoding="UTF-8"?>
<CDXML CreationProgram="Arrowhead Round Trip Test">
  <page id="p1" BoundingBox="0 0 612 792">
    ${arrows.join("\n    ")}
  </page>
</CDXML>`);
    const reopenedHeads = (reopened.document?.pages[0].objects ?? [])
      .map((object) => (object as GraphicObject).data.markerEnd?.kind);
    expect(reopenedHeads).toEqual(["filled-arrow", "open-arrow", "half-arrow", "filled-arrow", undefined]);
  });

  it.each([
    'ArrowheadHead="Half" ArrowheadType="Solid"',
    'ArrowheadHead="Full" ArrowheadType="Half"',
    'ArrowheadHead="Angle" ArrowheadType="Solid"'
  ])("keeps the legacy standalone <arrow> mapping for %s", attributes => {
    // These tokens historically used the full-head fallback on <arrow>. Curve-specific aliases
    // must not change either that import or the resulting standard CDXML export.
    const opened = openChemDraftPayload(`<CDXML><page><arrow id="a1"
      Head3D="120 30 0" Tail3D="30 30 0" ${attributes}/></page></CDXML>`);
    const arrow = opened.document!.pages[0].objects[0] as GraphicObject;
    expect(arrow.data.markerEnd).toEqual({ kind: "filled-arrow", sizePx: 16 });
    expect(arrow.data.markerStart).toBeUndefined();
    expect(arrow.data.artToolId).toBe("reactionArrow");
    const exported = exportDocumentToCdxml(opened.document!);
    expect(exported.warnings).toEqual([]);
    expect(exported.contents).toContain("<arrow ");
    expect(exported.contents).toContain('ArrowheadHead="Full" ArrowheadType="Solid"');
    const after = openChemDraftPayload(canonicalVisibleCdxml(exported.contents));
    expect((after.document!.pages[0].objects[0] as GraphicObject).data.markerEnd).toEqual(arrow.data.markerEnd);
  });

  it("warns instead of inventing a CDXML spelling for decorative arrowheads", () => {
    // CDXML's arrowhead enum is full/half/unfilled and nothing else, so a dot or diamond head has no
    // spelling. Exporting it as a full head would claim the user drew something they didn't.
    const decorated = (kind: GraphicObject["data"]["markerEnd"]): ChemDraftDocument => documentWithObjects([
      {
        id: "art_decorated",
        type: "graphic",
        x: 100, y: 158, width: 120, height: 4, rotation: 0,
        style: { strokeColor: "#000000", strokeWidth: 2 },
        graphicKind: "line",
        data: { artPathKind: "line", lineStart: { x: 100, y: 160 }, lineEnd: { x: 220, y: 160 }, markerEnd: kind },
        compatibility: { sourceFormat: "cdxml", warnings: [], unknown: { cdxmlElementName: "arrow" } }
      } satisfies GraphicObject
    ]);

    const diamond = exportDocumentToCdxml(decorated({ kind: "diamond", sizePx: 16 }), { creationProgram: "T" });
    expect(diamond.warnings.map((warning) => warning.code)).toContain("cdxml.arrow_marker_payload_only");
    expect(diamond.contents).not.toContain("ArrowheadHead=");

    // An explicitly removed head is a faithful export, not a loss.
    const bare = exportDocumentToCdxml(decorated({ kind: "none" }), { creationProgram: "T" });
    expect(bare.warnings).toEqual([]);
  });

  it("warns when a decorative art arrow's head or shaft mark cannot be exported", () => {
    // A no-reaction arrow is a crossed shaft: it asserts the reaction does NOT proceed. Standard
    // CDXML has no spelling for it, so it takes the generic <graphic> path, which writes only
    // Start/End — the cross AND the head both vanish and the line reads as an ordinary one. Losing
    // it is unavoidable; losing it SILENTLY is not (AGENTS.md §7 Chemistry invariants, and the two
    // sibling arrow paths already warn for exactly this class).
    const noReaction = documentWithObjects([{
      id: "art_no_reaction",
      type: "graphic",
      x: 100, y: 88, width: 120, height: 24, rotation: 0,
      style: { strokeColor: "#000000", strokeWidth: 2 },
      graphicKind: "path",
      data: {
        artPathKind: "line",
        artToolId: "noReactionArrow",
        lineStart: { x: 100, y: 100 },
        lineEnd: { x: 220, y: 100 },
        markerEnd: { kind: "filled-arrow", sizePx: 16 },
        shaftMark: "cross",
        shaftMarkSizePx: 12
      }
    } satisfies GraphicObject]);

    const exported = exportDocumentToCdxml(noReaction, { creationProgram: "T" });
    expect(exported.warnings.map((warning) => warning.code)).toContain("cdxml.graphic_marker_payload_only");

    // A plain decorative stroke with no head and no mark stays quiet.
    const plainLine = documentWithObjects([{
      id: "art_plain",
      type: "graphic",
      x: 100, y: 88, width: 120, height: 24, rotation: 0,
      style: { strokeColor: "#000000", strokeWidth: 2 },
      graphicKind: "path",
      data: { artPathKind: "line", lineStart: { x: 100, y: 100 }, lineEnd: { x: 220, y: 100 } }
    } satisfies GraphicObject]);
    expect(exportDocumentToCdxml(plainLine, { creationProgram: "T" }).warnings.map((w) => w.code))
      .not.toContain("cdxml.graphic_marker_payload_only");

    // And a semantic reaction arrow keeps using its own head-loss warning, not this one.
    const reaction = documentWithObjects([{
      id: "art_reaction",
      type: "graphic",
      x: 100, y: 88, width: 120, height: 24, rotation: 0,
      style: { strokeColor: "#000000", strokeWidth: 2 },
      graphicKind: "path",
      data: {
        artPathKind: "line",
        artToolId: "reactionArrow",
        lineStart: { x: 100, y: 100 },
        lineEnd: { x: 220, y: 100 },
        markerEnd: { kind: "filled-arrow", sizePx: 16 }
      }
    } satisfies GraphicObject]);
    expect(exportDocumentToCdxml(reaction, { creationProgram: "T" }).warnings.map((w) => w.code))
      .not.toContain("cdxml.graphic_marker_payload_only");
  });

  it("keeps colour, dash, and actual heads on semantic Arrow export", () => {
    const arrow = (style: GraphicObject["style"], data: GraphicObject["data"]): ChemDraftDocument =>
      documentWithObjects([
        {
          id: "art_semantic",
          type: "graphic",
          x: 100, y: 88, width: 120, height: 24, rotation: 0,
          style,
          graphicKind: "path",
          data: { artPathKind: "line", artToolId: "reactionArrow", ...data }
        } satisfies GraphicObject
      ]);

    // Dash and colour reach standard CDXML instead of silently reopening as default solid black.
    const dashed = exportDocumentToCdxml(
      arrow({ strokeColor: "#ff0000", strokeWidth: 2, strokeDasharray: "6 6" }, { markerEnd: { kind: "filled-arrow", sizePx: 16 } }),
      { creationProgram: "T" }
    );
    expect(dashed.contents).toContain('LineType="Dashed"');
    expect(dashed.contents).toMatch(/<arrow[^>]*color="[^>]*ArrowheadHead="Full"/);

    // A real Arrow can state a removed head without substituting the default full head.
    const headless = exportDocumentToCdxml(
      arrow({ strokeColor: "#000000", strokeWidth: 2 }, {}),
      { creationProgram: "T" }
    );
    expect(headless.warnings).toEqual([]);
    expect(headless.contents).not.toContain("ArrowheadHead=");

    // The ordinary case still exports clean.
    const plain = exportDocumentToCdxml(
      arrow({ strokeColor: "#000000", strokeWidth: 2 }, { markerEnd: { kind: "filled-arrow", sizePx: 16 } }),
      { creationProgram: "T" }
    );
    expect(plain.warnings.map((warning) => warning.code)).not.toContain("cdxml.arrow_head_payload_only");
  });

  it("writes directed CDXML Arrow heads and reads foreign and legacy ArrowType spellings", () => {
    // The previous test asserted our own lowercase output against our own reader, so it passed
    // while real CDXML imported as "unknown". Assert the wire spellings directly.
    const arrowAt = (arrowKind: ArrowObject["arrowKind"]) => documentWithObjects([
      {
        id: "arrow_wire",
        type: "reaction-arrow",
        x: 100, y: 88, width: 120, height: 24, rotation: 0, style: {},
        arrowKind,
        start: { kind: "point", point: { x: 100, y: 100 } },
        end: { kind: "point", point: { x: 220, y: 100 } },
        labels: []
      }
    ]);

    expect(exportDocumentToCdxml(arrowAt("forward"), { creationProgram: "T" }).contents)
      .toContain('ArrowheadHead="Full"');
    expect(exportDocumentToCdxml(arrowAt("resonance"), { creationProgram: "T" }).contents)
      .toContain('ArrowheadHead="Full" ArrowheadTail="Full"');
    expect(exportDocumentToCdxml(arrowAt("equilibrium"), { creationProgram: "T" }).contents)
      .toContain('ArrowheadHead="HalfLeft" ArrowheadTail="HalfLeft" ArrowheadType="Solid" ArrowShaftSpacing="300"');
    expect(exportDocumentToCdxml(arrowAt("retrosynthesis"), { creationProgram: "T" }).contents)
      .toContain('ArrowheadHead="Full" ArrowheadType="Angle" ArrowShaftSpacing="600"');

    // Foreign CDXML — the spellings another program writes. `bactvue-visible-subset` is a real
    // third-party fixture already carrying ArrowType="FullHead"; substituting into it keeps the
    // reader on genuinely foreign input rather than on our own output.
    // The imported semantic arrow kind, regardless of representation: every named arrow kind now
    // arrive as tagged art arrows (graphic + artToolId), unknown as a legacy reaction-arrow object.
    const ART_ARROW_KINDS: Readonly<Record<string, ArrowObject["arrowKind"]>> = {
      reactionArrow: "forward",
      resonanceArrow: "resonance",
      equilibriumArrow: "equilibrium",
      retroArrow: "retrosynthesis"
    };
    const foreign = (arrowType: string) => {
      const cdxml = cdxmlFixture("bactvue-visible-subset.cdxml")
        .replace('ArrowType="FullHead"', `ArrowType="${arrowType}"`);
      const objects = openChemDraftPayload(cdxml).document?.pages[0].objects ?? [];
      const artArrow = objects.find(
        (object): object is GraphicObject =>
          object.type === "graphic" &&
          typeof object.data.artToolId === "string" &&
          object.data.artToolId in ART_ARROW_KINDS
      );
      if (artArrow) {
        return ART_ARROW_KINDS[artArrow.data.artToolId as string];
      }
      return objects.find((object): object is ArrowObject => object.type === "reaction-arrow")?.arrowKind;
    };

    expect(foreign("FullHead")).toBe("forward");
    // HalfHead is a single-barbed fishhook — one electron, not two — so it deliberately does NOT
    // land on "forward" any more. It has its own assertion below.
    expect(foreign("HalfHead")).toBeUndefined();
    expect(foreign("Resonance")).toBe("resonance");
    expect(foreign("Equilibrium")).toBe("equilibrium");
    expect(foreign("RetroSynthetic")).toBe("retrosynthesis");
    // Legacy ChemDraft output still reads, so documents this app already wrote survive.
    expect(foreign("forward")).toBe("forward");
    expect(foreign("retrosynthesis")).toBe("retrosynthesis");
    expect(foreign("Nonsense")).toBe("unknown");

    // An arrow whose type this build did not recognize on the way in must not acquire one on the
    // way out. Writing FullHead would turn "we could not tell" into a positive claim that the arrow
    // is a plain forward reaction arrow — and that claim survives every later round trip.
    const degraded = exportDocumentToCdxml(arrowAt("unknown"), { creationProgram: "T" });
    expect(degraded.contents).toContain('GraphicType="Line"');
    expect(degraded.contents).not.toContain("ArrowType=");
    expect(degraded.warnings.map((warning) => warning.code)).toContain("cdxml.arrow_type_unknown");
  });

  it("exports reaction/resonance art arrows as standard CDXML reaction arrows (interop half of the round trip)", () => {
    const marker = { kind: "filled-arrow" as const, sizePx: 10 };
    const artArrow = (artToolId: "reactionArrow" | "resonanceArrow", double: boolean): GraphicObject => ({
      id: `art_${artToolId}`,
      type: "graphic",
      x: 100,
      y: 158,
      width: 120,
      height: 4,
      rotation: 0,
      style: { strokeColor: "#111111", fillColor: "none", strokeWidth: 2, strokeLineCap: "butt" },
      graphicKind: "path",
      data: {
        artPathKind: "line",
        lineStart: { x: 100, y: 160 },
        lineEnd: { x: 220, y: 160 },
        markerEnd: marker,
        ...(double ? { markerStart: marker } : {}),
        artToolId
      }
    });

    // Reaction/resonance art arrows emit standard Arrow elements with per-end heads.
    const reactionCdxml = exportDocumentToCdxml(
      documentWithObjects([artArrow("reactionArrow", false)]),
      { creationProgram: "T" }
    ).contents;
    expect(reactionCdxml).toContain('<arrow ');
    expect(reactionCdxml).toContain('ArrowheadHead="Full"');

    const resonanceCdxml = exportDocumentToCdxml(
      documentWithObjects([artArrow("resonanceArrow", true)]),
      { creationProgram: "T" }
    ).contents;
    expect(resonanceCdxml).toContain('ArrowheadHead="Full" ArrowheadTail="Full"');
  });

  it("exports the preconfigured bold/dashed reaction arrow variants as forward reaction arrows", () => {
    const variantArrow = (artToolId: string, sizePx: number): GraphicObject => ({
      id: `art_${artToolId}`,
      type: "graphic",
      x: 100,
      y: 158,
      width: 120,
      height: 4,
      rotation: 0,
      style: { strokeColor: "#111111", fillColor: "none", strokeWidth: 2, strokeLineCap: "butt" },
      graphicKind: "path",
      data: {
        artPathKind: "line",
        lineStart: { x: 100, y: 160 },
        lineEnd: { x: 220, y: 160 },
        markerEnd: { kind: "filled-arrow", sizePx },
        artToolId
      }
    });

    for (const artToolId of ["reactionArrowBold", "reactionArrowDashed"]) {
      const cdxml = exportDocumentToCdxml(
        documentWithObjects([variantArrow(artToolId, artToolId === "reactionArrowBold" ? 24 : 16)]),
        { creationProgram: "T" }
      ).contents;
      expect(cdxml).toContain('<arrow ');
      expect(cdxml).toContain('ArrowheadHead="Full"');
    }

    // A fishhook uses the standard per-end HalfLeft head, retaining its one-electron meaning.
    const fishhookCdxml = exportDocumentToCdxml(
      documentWithObjects([{
        ...variantArrow("fishhookArrow", 16),
        data: {
          ...variantArrow("fishhookArrow", 16).data,
          markerEnd: { kind: "half-arrow", sizePx: 16 }
        }
      }]),
      { creationProgram: "T" }
    ).contents;
    expect(fishhookCdxml).toContain('ArrowheadHead="HalfLeft"');
    expect(fishhookCdxml).not.toContain('ArrowheadHead="Full"');

    // A no-reaction arrow really has no CDXML equivalent — its crossed shaft is not in the
    // ArrowType enum at all — so it stays a generic graphic and round-trips via the payload.
    const noReactionCdxml = exportDocumentToCdxml(
      documentWithObjects([variantArrow("noReactionArrow", 16)]),
      { creationProgram: "T" }
    ).contents;
    expect(noReactionCdxml).not.toContain("ArrowType=");

    // Curved fishhooks stay graphics too: this exporter writes a Start/End pair, so naming one
    // would trade its curvature — the point of a curved pushing arrow — for a label.
    const curvedFishhookCdxml = exportDocumentToCdxml(
      documentWithObjects([variantArrow("fishhookCurved", 16)]),
      { creationProgram: "T" }
    ).contents;
    expect(curvedFishhookCdxml).not.toContain("ArrowType=");
  });

  it("round-trips a resonance reaction arrow through CDXML", () => {
    const document = documentWithObjects([
      {
        id: "arrow_res",
        type: "reaction-arrow",
        x: 100,
        y: 88,
        width: 120,
        height: 24,
        rotation: 0,
        style: {},
        arrowKind: "resonance",
        start: { kind: "point", point: { x: 100, y: 100 } },
        end: { kind: "point", point: { x: 220, y: 100 } },
        labels: []
      }
    ]);
    const exported = exportDocumentToCdxml(document, { creationProgram: "Resonance Arrow Test" });

    expect(exported.contents).toContain('ArrowheadHead="Full" ArrowheadTail="Full"');
    const reopened = openChemDraftPayload(exported.contents);
    const arrow = reopened.document?.pages[0].objects.find(
      (object): object is ArrowObject => object.type === "reaction-arrow"
    );
    expect(arrow?.arrowKind).toBe("resonance");
    expect(arrow?.start).toEqual({ kind: "point", point: { x: 100, y: 100 } });
    expect(arrow?.end).toEqual({ kind: "point", point: { x: 220, y: 100 } });
  });

  it("preserves unsupported synthetic CDXML objects as unknown compatibility objects", () => {
    const opened = openChemDraftPayload(cdxmlFixture("unsupported-step.cdxml"));

    expect(opened.document?.pages[0].objects[0]).toMatchObject({
      type: "unknown-compatibility-object",
      sourceFormat: "cdxml",
      sourceObjectType: "step"
    });
    expect(opened.warnings).toContainEqual(expect.objectContaining({
      code: "cdxml.reaction_step_preserved", message: expect.stringContaining("step1")
    }));
  });
});

/**
 * Asserts every double bond in a single-ring molecule carries its secondary line toward the ring
 * interior, derived from the imported coordinates rather than a hard-coded "left"/"right". The
 * normal and the sign convention mirror `doubleBondSideTowardRingInterior` in the layout engine:
 * normal = (-dy, dx)/len, and "left" offsets toward +normal.
 */
function expectRingDoubleBondsPointInward(molecule: MoleculeObject | undefined): void {
  expect(molecule).toBeDefined();
  const atoms = molecule!.atoms;
  const centroidX = atoms.reduce((sum, atom) => sum + atom.x, 0) / atoms.length;
  const centroidY = atoms.reduce((sum, atom) => sum + atom.y, 0) / atoms.length;
  const atomById = new Map(atoms.map((atom) => [atom.id, atom]));
  const doubleBonds = molecule!.bonds.filter((bond) => bond.order === "double");
  expect(doubleBonds.length).toBeGreaterThan(0);
  for (const bond of doubleBonds) {
    const from = atomById.get(bond.fromAtomId);
    const to = atomById.get(bond.toAtomId);
    expect(from).toBeDefined();
    expect(to).toBeDefined();
    const dx = to!.x - from!.x;
    const dy = to!.y - from!.y;
    const length = Math.hypot(dx, dy);
    const dot =
      (centroidX - (from!.x + to!.x) / 2) * (-dy / length) +
      (centroidY - (from!.y + to!.y) / 2) * (dx / length);
    expect(Math.abs(dot)).toBeGreaterThan(1e-9);
    expect({ bond: bond.id, side: bond.display?.doubleBondSide }).toEqual({
      bond: bond.id,
      side: dot > 0 ? "left" : "right"
    });
  }
}

describe("visible CDXML colours", () => {
  const standard = ["#ffffff", "#000000", "#ff0000", "#ffff00", "#00ff00", "#00ffff", "#0000ff", "#ff00ff"];
  const text = (color?: string): TextObject => ({
    id: "colour_text", type: "text", x: 10, y: 20, width: 80, height: 24, rotation: 0,
    style: color ? { color } : {}, text: "H2O", spans: []
  });
  const shape = (id: string, color?: string, filled = false): GraphicObject => ({
    id, type: "graphic", graphicKind: "rect", x: 50, y: 60, width: 40, height: 30, rotation: 0,
    style: { ...(color ? { strokeColor: color } : {}), fillColor: filled ? color : "none" }, data: {}
  });
  const arrow = (color?: string): GraphicObject => ({
    ...shape("colour_arrow", color), graphicKind: "path",
    data: { artToolId: "reactionArrow", artPathKind: "line", markerEnd: { kind: "filled-arrow", sizePx: 16 } }
  });
  const tableColors = (xml: string) => [...xml.match(/<colortable>([\s\S]*?)<\/colortable>/)![1].matchAll(/<color\b[^>]*>/g)]
    .map(([entry]) => "#" + ["r", "g", "b"].map(channel =>
      Math.round(Number(entry.match(new RegExp(`${channel}="([^"]+)"`))![1]) * 255).toString(16).padStart(2, "0")).join(""));
  const visible = (document: ChemDraftDocument) => exportDocumentToCdxml(document).contents.replace(/<objecttag\b[^>]*\/>/g, "");

  it("deduplicates colours across pages in first-use order after the standard entries", () => {
    const molecule = singleBondMolecule();
    // Object-key insertion order must not determine the table: nodes are written before bonds.
    molecule.style = { bondColors: { bond_001: "#0a0b0c" }, atomLabelColors: { atom_002: "#12AB34" } };
    const rich = text("#1f5fbf");
    rich.spans = [{ text: "H", script: "normal", style: { color: "#12ab34" } },
      { text: "2O", script: "normal", style: { color: "#ff0000" } }];
    const document = documentWithObjects([molecule, rich, arrow("#0A0B0C"), shape("filled", "#1f5fbf", true)]);
    document.pages.push({ ...document.pages[0], id: "second_page", objects: [shape("last", "#abcdef"), { ...text("#12ab34"), id: "repeat" }] });
    const xml = visible(document);
    expect(tableColors(xml)).toEqual([...standard, "#12ab34", "#0a0b0c", "#1f5fbf", "#abcdef"]);
    expect(xml).toMatch(/<n\b[^>]*Element="8"[^>]*color="10"|<n\b[^>]*color="10"[^>]*Element="8"/);
    expect(xml).toMatch(/<b\b[^>]*color="11"/);
    expect(xml).toMatch(/<t\b[^>]*color="12"/);
    expect(xml).toContain('<s color="10">H</s>');
    expect(xml).toContain('<s color="4">2O</s>');
    expect(xml).toMatch(/<arrow\b[^>]*color="11"/);
    expect(xml).toMatch(/<graphic\b[^>]*color="13"/);
    expect(visible(document)).toBe(xml);
  });

  it.each(["#12AB34", "#0a0b0c", "#1f5fbf", "#ff0000", "#ffffff"])("round-trips %s on atoms, bonds, text, runs, arrows and filled shapes", color => {
    const molecule = singleBondMolecule();
    molecule.style = { atomLabelColors: { atom_002: color }, bondColors: { bond_001: color } };
    const rich = { ...text(), id: "rich", spans: [
      { text: "H", script: "normal" as const, style: {} },
      { text: "2", script: "subscript" as const, style: { color } },
      { text: "O", script: "normal" as const, style: {} }
    ] };
    const result = exportDocumentToCdxml(documentWithObjects([molecule, text(color), rich, arrow(color), shape("outline", color), shape("filled", color, true)]));
    expect(result.warnings).toEqual([]);
    const opened = openChemDraftPayload(result.contents.replace(/<objecttag\b[^>]*\/>/g, ""));
    expect(opened.source).toBe("external-cdxml");
    const [mol, whole, runs, artArrow, outline, filled] = opened.document!.pages[0].objects;
    const normalized = color.toLowerCase();
    expect(mol.style).toEqual({ atomLabelColors: { atom_002: normalized }, bondColors: { bond_001: normalized } });
    expect(whole.style.color).toBe(normalized);
    expect(runs).toMatchObject({ text: "H2O", spans: [
      { text: "H", style: {} }, { text: "2", script: "subscript", style: { color: normalized } }, { text: "O", style: {} }
    ] });
    expect(artArrow.style.strokeColor).toBe(normalized);
    expect(outline.style.strokeColor).toBe(normalized);
    expect(filled.style).toMatchObject({ strokeColor: normalized, fillColor: normalized });
  });

  it("uses molecule-wide colours as fallbacks for individual atoms and bonds", () => {
    const molecule = singleBondMolecule();
    molecule.style = { atomLabelColor: "#12AB34", bondColor: "#1f5fbf", atomLabelColors: { atom_002: "#0a0b0c" } };
    const reopened = openChemDraftPayload(visible(documentWithObjects([molecule]))).document!.pages[0].objects[0];
    expect(reopened.style).toEqual({ atomLabelColors: { atom_001: "#12ab34", atom_002: "#0a0b0c" }, bondColors: { bond_001: "#1f5fbf" } });
  });

  it("keeps default black implicit on objects and runs", () => {
    const molecule = singleBondMolecule();
    molecule.style = { atomLabelColor: "#000000", bondColor: "#000000" };
    const rich = text("#000000");
    rich.spans = [{ text: "H2O", script: "normal", style: { color: "#000000" } }];
    const xml = visible(documentWithObjects([molecule, rich, arrow("#000000"), shape("default", "#000000", true)]));
    expect(xml).not.toMatch(/\bcolor="/);
    expect(tableColors(xml)).toEqual(standard);
  });

  it("lets a black run override a coloured parent and leaves other runs inherited", () => {
    const rich = text("#12ab34");
    rich.spans = [{ text: "H", script: "normal", style: {} },
      { text: "2", script: "normal", style: { color: "#000000" } },
      { text: "O", script: "normal", style: { color: "#12AB34" } }];
    const xml = visible(documentWithObjects([rich]));
    expect(xml).toContain('<s>H</s><s color="3">2</s><s>O</s>');
    const reopened = openChemDraftPayload(xml).document!.pages[0].objects[0] as TextObject;
    expect(reopened.style.color).toBe("#12ab34");
    expect(reopened.spans.map(span => span.style.color ?? reopened.style.color)).toEqual(["#12ab34", "#000000", "#12ab34"]);
  });

  it("reads atom label text/run colours and reserved black/white indices", () => {
    const opened = openChemDraftPayload(`<CDXML><page><fragment>
      <n id="a" p="0 0" Element="8"><t color="4"><s color="8">O</s></t></n>
      <n id="b" p="20 0" color="1"/><b B="a" E="b" color="0"/>
      </fragment></page></CDXML>`);
    expect(opened.document!.pages[0].objects[0].style).toEqual({ atomLabelColors: { atom_001: "#0000ff", atom_002: "#ffffff" }, bondColors: { bond_001: "#000000" } });
  });

  it("keeps referenced colours even when an arrow type is unknown", () => {
    const opened = openChemDraftPayload('<CDXML><page><graphic GraphicType="Line" ArrowType="Unrecognized" BoundingBox="0 0 30 10" color="4"/></page></CDXML>');
    expect(opened.document!.pages[0].objects[0]).toMatchObject({ type: "reaction-arrow", arrowKind: "unknown", style: { strokeColor: "#ff0000" } });
  });

  it.each(["oops", "999", "-1", "4.5", "", "0x4"])("warns and uses defaults for invalid index %j on every imported kind", index => {
    const opened = openChemDraftPayload(`<CDXML><page><fragment>
      <n id="a" p="0 0" color="${index}"/><n id="b" p="20 0"/>
      <b B="a" E="b" color="${index}"/></fragment>
      <t color="${index}"><s color="${index}">H2O</s></t>
      <graphic GraphicType="Rectangle" BoundingBox="0 0 30 30" color="${index}"/>
      <graphic GraphicType="Line" ArrowType="FullHead" BoundingBox="0 0 30 10" color="${index}"/>
      </page></CDXML>`);
    expect(opened.document).toBeDefined();
    expect(opened.warnings.filter(({ code }) => code === "cdxml.color_index_invalid")).toHaveLength(6);
    const [molecule, plain, rectangle, artArrow] = opened.document!.pages[0].objects;
    expect(molecule.style).toEqual({});
    expect(plain).toMatchObject({ style: {}, spans: [{ style: {} }] });
    expect(rectangle.style.strokeColor).toBe("#000000");
    expect(artArrow.style.strokeColor).toBe("#000000");
  });

  it("preserves atom identity, charge, isotope, bond order, stereo display and coordinates through the visible layer", () => {
    const molecule = singleBondMolecule();
    molecule.atoms[0].isotope = 13;
    molecule.atoms[1].formalCharge = -1;
    molecule.bonds[0].display = { bondStyle: "wedge" };
    molecule.style = { atomLabelColor: "#12ab34", bondColor: "#1f5fbf" };
    const before = structuredClone(molecule);
    const reopened = openChemDraftPayload(visible(documentWithObjects([molecule]))).document!.pages[0].objects[0] as MoleculeObject;
    expect(reopened.atoms).toEqual(before.atoms);
    expect(reopened.bonds).toEqual(before.bonds);
    expect(molecule).toEqual(before);
  });
});

function documentWithObjects(objects: ChemDraftDocument["pages"][number]["objects"]): ChemDraftDocument {
  const base = createEmptyDocument({ title: "Round Trip", now: "2026-06-06T00:00:00.000Z" });
  return ChemDraftDocumentSchema.parse({
    ...base,
    pages: [
      {
        ...base.pages[0],
        objects
      }
    ],
    selection: {
      objectIds: objects.length > 0 ? [objects[0].id] : []
    }
  });
}

function singleBondMolecule(): MoleculeObject {
  return {
    id: "mol_001",
    type: "molecule",
    x: 92,
    y: 92,
    width: 72,
    height: 16,
    rotation: 0,
    style: {},
    structureFormat: "smiles",
    structure: "CO",
    atoms: [
      { id: "atom_001", element: "C", x: 100, y: 100, formalCharge: 0 },
      { id: "atom_002", element: "O", x: 148, y: 100, formalCharge: 0 }
    ],
    bonds: [{ id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single" }],
    superatoms: [],
    rGroups: []
  };
}

// The encoder and decoder as they were before they moved to preallocated byte arrays, kept as the
// oracle that the rewrite must reproduce exactly.
const referenceBase64UrlAlphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

function referenceEncodeBase64UrlBytes(bytes: Uint8Array): string {
  let encoded = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index];
    const second = bytes[index + 1];
    const third = bytes[index + 2];
    const triple = (first << 16) | ((second ?? 0) << 8) | (third ?? 0);
    encoded += referenceBase64UrlAlphabet[(triple >> 18) & 0x3f];
    encoded += referenceBase64UrlAlphabet[(triple >> 12) & 0x3f];
    if (index + 1 < bytes.length) {
      encoded += referenceBase64UrlAlphabet[(triple >> 6) & 0x3f];
    }
    if (index + 2 < bytes.length) {
      encoded += referenceBase64UrlAlphabet[triple & 0x3f];
    }
  }
  return encoded;
}

function referenceDecodeBase64UrlBytes(value: string): Uint8Array {
  const sextet = (char: string | undefined) => referenceBase64UrlAlphabet.indexOf(char ?? "");
  const bytes: number[] = [];
  for (let index = 0; index < value.length; index += 4) {
    const a = sextet(value[index]);
    const b = sextet(value[index + 1]);
    const c = value[index + 2] === undefined ? 0 : sextet(value[index + 2]);
    const d = value[index + 3] === undefined ? 0 : sextet(value[index + 3]);
    const triple = (a << 18) | (b << 12) | (c << 6) | d;
    bytes.push((triple >> 16) & 0xff);
    if (value[index + 2] !== undefined) {
      bytes.push((triple >> 8) & 0xff);
    }
    if (value[index + 3] !== undefined) {
      bytes.push(triple & 0xff);
    }
  }
  return new Uint8Array(bytes);
}

function extractObjectTag(contents: string, name: string): string {
  const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const tagMatch = contents.match(new RegExp(`<objecttag[^>]*Name="${escapedName}"[^>]*(?:/>|>.*?</objecttag>)`, "s"));
  const valueMatch = tagMatch?.[0].match(/\sValue="([^"]*)"/);
  if (valueMatch) {
    return valueMatch[1];
  }
  const match = tagMatch?.[0].match(/>(.*?)<\/objecttag>/s);
  if (!match) {
    throw new Error(`Missing objecttag ${name}`);
  }
  return match[1];
}

function replaceObjectTag(contents: string, name: string, value: string): string {
  const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return contents.replace(new RegExp(`(<objecttag[^>]*Name="${escapedName}"[^>]*Value=")[^"]*(")`, "s"), `$1${value}$2`);
}

function cdxmlFixture(name: string): string {
  const fixture = cdxmlFixtures[name];
  if (!fixture) {
    throw new Error(`Missing CDXML fixture ${name}`);
  }
  return fixture;
}

describe("CDXML import warnings name their atoms and bonds", () => {
  // The app lists open-time warnings and selects what each one is about, so a warning about one
  // atom or bond carries its native id as well as naming the CDXML node in its message.
  const opened = openChemDraftPayload(`<CDXML><page id="1"><fragment id="f">
    <n id="a0" p="0 0"/>
    <n id="a1" p="14 0" Element="119"/>
    <n id="a2" p="28 0"/>
    <n id="a3" p="42 0"/>
    <n id="a4" p="56 0"/>
    <b id="b0" B="a0" E="a1" Order="1.5"/>
    <b id="b1" B="a1" E="a2" Order="7"/>
    <b id="b2" B="a2" E="a3" Display="NoSuchDisplay"/>
    <b id="b3" B="a3" E="a4" Display="Dash"/>
  </fragment></page></CDXML>`);
  const molecule = opened.document?.pages[0].objects[0] as MoleculeObject;
  const warning = (code: string) => {
    const found = opened.warnings.filter((candidate) => candidate.code === code);
    expect(found).toHaveLength(1);
    return found[0];
  };

  it("an unknown Element names the atom it became", () => {
    expect(warning("cdxml.atom_element_unknown")).toMatchObject({ sourceObjectId: molecule.id, atomIds: [molecule.atoms[1].id] });
    expect(molecule.atoms[1].element).toBe("*");
  });

  it("an aromatic or unsupported bond order names its bond", () => {
    expect(warning("cdxml.aromatic_bond_import_approximation")).toMatchObject({ sourceObjectId: molecule.id, bondIds: [molecule.bonds[0].id] });
    expect(warning("cdxml.bond_order_import_unsupported")).toMatchObject({ sourceObjectId: molecule.id, bondIds: [molecule.bonds[1].id] });
  });

  it("an unsupported display and a dashed single bond name their bonds", () => {
    expect(warning("cdxml.bond_display_unsupported")).toMatchObject({ sourceObjectId: molecule.id, bondIds: [molecule.bonds[2].id] });
    expect(warning("cdxml.dashed_single_read_as_dative")).toMatchObject({ sourceObjectId: molecule.id, bondIds: [molecule.bonds[3].id] });
  });

  it("names only bonds that were imported: a bond skipped for a missing endpoint is not named", () => {
    const skipped = openChemDraftPayload(`<CDXML><page id="1"><fragment id="f">
      <n id="a0" p="0 0"/>
      <n id="a1" p="14 0"/>
      <b id="b0" B="a0" E="a1" Order="1.5"/>
      <b id="b1" B="a1" E="missing" Order="1.5"/>
      <b id="b2" B="a0" E="gone" Display="Dash"/>
    </fragment></page></CDXML>`);
    const kept = skipped.document?.pages[0].objects[0] as MoleculeObject;
    expect(kept.bonds.map((bond) => bond.id)).toEqual(["bond_001"]);
    expect(skipped.warnings.some(({ code }) => code === "cdxml.bond_endpoints_invalid")).toBe(true);
    const aromatic = skipped.warnings.filter(({ code }) => code === "cdxml.aromatic_bond_import_approximation");
    expect(aromatic.map((item) => item.bondIds)).toEqual([["bond_001"], undefined]);
    expect(aromatic.every((item) => item.sourceObjectId === kept.id)).toBe(true);
    const dashed = skipped.warnings.find(({ code }) => code === "cdxml.dashed_single_read_as_dative");
    expect(dashed).toMatchObject({ sourceObjectId: kept.id });
    expect(dashed && "bondIds" in dashed).toBe(false);
  });

  it("keeps the document's stored warnings to code, message and object", () => {
    // Atom and bond ids are for the open-time list only; the saved compatibility record is unchanged.
    const stored = opened.document?.compatibility?.warnings ?? [];
    expect(stored.map(({ code }) => code)).toEqual(expect.arrayContaining(["cdxml.atom_element_unknown", "cdxml.dashed_single_read_as_dative"]));
    for (const item of stored) {
      expect(Object.keys(item).sort()).toEqual(item.objectId === undefined ? ["code", "message"] : ["code", "message", "objectId"]);
    }
  });
});
