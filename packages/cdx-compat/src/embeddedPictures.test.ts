import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  MAX_JPEG_SEGMENTS, jpegPictureSvg, readKeepableJpeg, serializeDocument, type ChemDraftDocument, type DocumentObject, type GraphicObject,
  type UnknownCompatibilityObject
} from "@chemdraft/chem-core";
import { CDX_NATIVE_ENVELOPE_ATTRIBUTE, readCdx, writeCdx } from "./cdxBinary";
import { cdxmlToCssPx } from "./coordinates";
import { MAX_EMBEDDED_JPEG_PICTURE_CHARS, MAX_EMBEDDED_PICTURE_TEXT_CHARS, embeddedPictureSourceText, readEmbeddedPicture } from "./embeddedPictures";
import {
  EMBEDDED_PICTURE_DATA_MARKER, embeddedObjectSourceElement, exportDocumentToCdx, exportDocumentToCdxml, importCdx, openChemDraftPayload,
  type ChemDraftOpenResult, type CompatibilityConversionWarning
} from "./index";
import {
  DHT, DQT, EOI, JFIF, SCAN, SOF0, SOS, cdxml, embedded, exif, hexLower, hexUpper, jpeg, jpegOf, png, resultOf, saveOf, segment,
  type FixtureCase, type ReleaseFixture, type ReleaseSaves
} from "./testSupport/embeddedPictureCases";

// "Release" below is release/1.2.5 before embedded pictures were shown (a64e7dbb): what it made of each
// case was captured from that build and is checked in (testSupport/embeddedPictureRelease.json).
const fixture = JSON.parse(readFileSync(new URL("./testSupport/embeddedPictureRelease.json", import.meta.url), "utf8")) as ReleaseFixture;
const releaseCase = (name: string) => {
  const found = fixture.cases.find(entry => entry.name === name);
  if (!found) throw new Error(`no fixture case "${name}"`);
  return found;
};
const api = { openChemDraftPayload, importCdx, exportDocumentToCdxml, exportDocumentToCdx, readCdx, writeCdx, CDX_NATIVE_ENVELOPE_ATTRIBUTE } as never;
// Whole saves (.chemdraft and CDX with ChemDraft data) release made of documents whose pictures are not shown.
const releaseSaves = JSON.parse(readFileSync(new URL("./testSupport/embeddedPictureReleaseSaves.json", import.meta.url), "utf8")) as ReleaseSaves;
const releaseSave = (name: string) => {
  const found = releaseSaves.cases.find(entry => entry.name === name);
  if (!found) throw new Error(`no saved case "${name}"`);
  return found;
};

function open(entry: FixtureCase): ChemDraftOpenResult {
  return entry.kind === "cdx" ? importCdx(Uint8Array.from(Buffer.from(entry.source, "base64"))) : openChemDraftPayload(entry.source);
}

function requireDocument(result: ChemDraftOpenResult): ChemDraftDocument {
  expect(result.document, JSON.stringify(result.warnings)).toBeDefined();
  return result.document!;
}

const allObjects = (pages: ReadonlyArray<{ objects: readonly DocumentObject[] }>) => pages.flatMap(page => page.objects);
const bySourceId = (objects: readonly DocumentObject[], id: string): DocumentObject => {
  const found = objects.find(object => object.compatibility?.originalId === id);
  expect(found, `object for source id ${id}`).toBeDefined();
  return found!;
};

function pictureOf(document: ChemDraftDocument, id: string): GraphicObject {
  const object = bySourceId(allObjects(document.pages), id);
  expect(object.type === "graphic" && object.graphicKind, `object ${id} is a picture`).toBe("image");
  return object as GraphicObject;
}

function placeholderOf(document: ChemDraftDocument, id: string): UnknownCompatibilityObject {
  const object = bySourceId(allObjects(document.pages), id);
  expect(object.type, `object ${id} is a placeholder box`).toBe("unknown-compatibility-object");
  return object as UnknownCompatibilityObject;
}

/** The placeholder release made of source id `id` in a case. */
function releasePlaceholder(name: string, id: string): UnknownCompatibilityObject {
  const pages = JSON.parse(releaseCase(name).result.pages!) as ChemDraftDocument["pages"];
  const object = bySourceId(allObjects(pages), id);
  expect(object.type).toBe("unknown-compatibility-object");
  return object as UnknownCompatibilityObject;
}

const frameOf = (object: DocumentObject) => ({ x: object.x, y: object.y, width: object.width, height: object.height });
const frame = (left: number, top: number, right: number, bottom: number) =>
  ({ x: cdxmlToCssPx(left), y: cdxmlToCssPx(top), width: cdxmlToCssPx(right - left), height: cdxmlToCssPx(bottom - top) });
const codes = (warnings: readonly CompatibilityConversionWarning[]) => warnings.map(warning => warning.code);

/** The CDXML with ChemDraft data, and the CDX with it, each opened again. */
function reopenedWithChemDraftData(document: ChemDraftDocument): ChemDraftDocument[] {
  return [
    openChemDraftPayload(exportDocumentToCdxml(document).contents),
    importCdx(exportDocumentToCdx(document, { embedNativePayload: true }).bytes)
  ].map(result => {
    expect(result.source).toBe("native-payload");
    return requireDocument(result);
  });
}

describe("PNG and JPEG embedded objects are shown as pictures, their source kept once (scope 1)", () => {
  const shown: Array<[string, string]> = [
    ["png upper hex", "40"], ["png lower hex", "40"], ["png hex in lines", "40"], ["png hex with uneven white space", "40"],
    ["png and jpeg", "40"], ["jpeg upper hex", "50"], ["jpeg lower hex", "50"], ["png binary cdx", "12"], ["jpeg binary cdx", "13"]
  ];

  it.each(shown)("%s: shown at release's placeholder frame; the source element rebuilds byte for byte as release kept it", (name, id) => {
    const entry = releaseCase(name);
    const result = open(entry);
    const document = requireDocument(result);
    const picture = pictureOf(document, id);
    const kept = releasePlaceholder(name, id);
    expect(frameOf(picture)).toEqual(frameOf(kept));
    expect(picture.rotation).toBe(0);
    expect(codes(result.warnings)).not.toContain("cdxml.embedded_picture_not_shown");

    const element = picture.compatibility?.unknown.cdxmlEmbeddedObject as { attributes: Record<string, string> };
    const attribute = (picture.compatibility?.unknown.cdxmlEmbeddedPictureSource as { attribute: string }).attribute;
    // The picture text is stored once: as the picture's data, not again in the kept element.
    expect(element.attributes[attribute]).toBe(EMBEDDED_PICTURE_DATA_MARKER);
    expect(JSON.stringify(picture.compatibility)).not.toContain((kept.raw as { attributes: Record<string, string> }).attributes[attribute]!.slice(0, 64));

    // Byte for byte release's `raw`: every attribute (the hex text in its case and white space, the
    // other formats, Z) and every child, in order.
    expect(JSON.stringify(embeddedObjectSourceElement(picture))).toBe(JSON.stringify(kept.raw));
    // And still after a save and reopen with ChemDraft data, as CDXML (a .chemdraft file) and as CDX.
    for (const reopened of reopenedWithChemDraftData(document)) {
      const after = pictureOf(reopened, id);
      expect(after.data.image).toEqual(picture.data.image);
      expect(frameOf(after)).toEqual(frameOf(picture));
      expect(JSON.stringify(embeddedObjectSourceElement(after))).toBe(JSON.stringify(kept.raw));
    }
  });

  it("a PNG is its own bytes; a JPEG is the SVG form a dropped JPEG is stored in, read by the same reader", () => {
    const pngPicture = pictureOf(requireDocument(open(releaseCase("png lower hex"))), "40");
    expect(pngPicture.data.image).toEqual({
      mimeType: "image/png", dataBase64: Buffer.from(png({ width: 5, height: 4 })).toString("base64"), pixelWidth: 5, pixelHeight: 4
    });
    // An Exif orientation of 6 (turned a quarter): stored 3 x 2, upright 2 x 3. A comment segment too.
    const bytes = jpeg(exif(6), segment(0xfe, Array.from("camera note", character => character.charCodeAt(0))));
    const picture = pictureOf(requireDocument(open(releaseCase("jpeg upper hex"))), "50");
    const keptJpeg = readKeepableJpeg(bytes)!;
    expect(keptJpeg.orientation).toBe(6);
    expect(keptJpeg.strippedMetadata).toBe(true);
    const svg = jpegPictureSvg(Buffer.from(keptJpeg.bytes).toString("base64"), 3, 2, 6);
    expect(picture.data.image).toEqual({ mimeType: "image/svg+xml", dataBase64: btoa(svg), pixelWidth: 2, pixelHeight: 3 });
    expect(frameOf(picture)).toEqual(frame(10, 20, 40, 65));
    // The picture holds no Exif or comment; the rebuilt source element has the file's own bytes.
    expect(atob(picture.data.image!.dataBase64)).not.toContain("Exif");
    expect(embeddedObjectSourceElement(picture)?.attributes.JPEG).toBe(hexUpper(bytes));
  });

  it("prefers the PNG when an object holds both, and keeps the JPEG text in the element as it is", () => {
    const picture = pictureOf(requireDocument(open(releaseCase("png and jpeg"))), "40");
    expect(picture.data.image?.mimeType).toBe("image/png");
    expect((picture.compatibility?.unknown.cdxmlEmbeddedObject as { attributes: Record<string, string> }).attributes.JPEG).toBe(hexUpper(jpeg()));
  });

  it("rebuilds no source element once the picture is no longer the one the file held", () => {
    const picture = pictureOf(requireDocument(open(releaseCase("png upper hex"))), "40");
    const replaced = { ...picture, data: { image: { ...picture.data.image!, dataBase64: Buffer.from(png({ width: 3, height: 3 })).toString("base64") } } };
    expect(embeddedObjectSourceElement(replaced)).toBeUndefined();
    const damaged = { ...picture, compatibility: { ...picture.compatibility!, unknown: { ...picture.compatibility!.unknown, cdxmlEmbeddedPictureSource: { attribute: "PNG" } } } };
    expect(embeddedObjectSourceElement(damaged)).toBeUndefined();
    expect(embeddedObjectSourceElement(releasePlaceholder("other: a GIF", "60"))).toBeUndefined();
  });

  it("gives a damaged record's result (no source element) when the record does not match the text it would rebuild", () => {
    const picture = pictureOf(requireDocument(open(releaseCase("png hex with uneven white space"))), "40");
    const source = picture.compatibility!.unknown.cdxmlEmbeddedPictureSource as Record<string, unknown>;
    const withSource = (changed: Record<string, unknown>) =>
      ({ ...picture, compatibility: { ...picture.compatibility!, unknown: { ...picture.compatibility!.unknown, cdxmlEmbeddedPictureSource: { ...source, ...changed } } } });
    expect(embeddedObjectSourceElement(withSource({}))).toBeDefined();
    expect(embeddedObjectSourceElement(withSource({ sha256: "0".repeat(64) }))).toBeUndefined();
    expect(embeddedObjectSourceElement(withSource({ byteLength: (source.byteLength as number) + 1 }))).toBeUndefined();
    expect(embeddedObjectSourceElement(withSource({ hexCase: undefined }))).toBeUndefined();
    expect(embeddedObjectSourceElement(withSource({ whitespace: [[0, "ZZ"]] }))).toBeUndefined();
    expect(embeddedObjectSourceElement(withSource({ whitespace: [[3, " "], [1, " "]] }))).toBeUndefined();
  });

  it("gives a damaged record's result when its hex case or white space is changed, though the picture's bytes still match", () => {
    for (const name of ["png hex in lines", "png hex with uneven white space", "png upper hex"]) {
      const picture = pictureOf(requireDocument(open(releaseCase(name))), "40");
      const source = picture.compatibility!.unknown.cdxmlEmbeddedPictureSource as Record<string, unknown>;
      const withSource = (changed: Record<string, unknown>) =>
        ({ ...picture, compatibility: { ...picture.compatibility!, unknown: { ...picture.compatibility!.unknown, cdxmlEmbeddedPictureSource: { ...source, ...changed } } } });
      expect(typeof source.textSha256).toBe("string");
      expect(embeddedObjectSourceElement(withSource({})), name).toBeDefined();
      // Every one of these still rebuilds the same bytes: only the text differs from the file's.
      expect(embeddedObjectSourceElement(withSource({ hexCase: source.hexCase === "upper" ? "lower" : "upper" })), name).toBeUndefined();
      if (source.whitespace) expect(embeddedObjectSourceElement(withSource({ whitespace: undefined })), name).toBeUndefined();
      expect(embeddedObjectSourceElement(withSource({ whitespace: { lead: " ", every: 0, separator: "", trail: "" } })), name).toBeUndefined();
      expect(embeddedObjectSourceElement(withSource({ textSha256: undefined })), name).toBeUndefined();
      expect(embeddedObjectSourceElement(withSource({ textSha256: "0".repeat(64) })), name).toBeUndefined();
    }
    const lines = pictureOf(requireDocument(open(releaseCase("png hex in lines"))), "40");
    const source = lines.compatibility!.unknown.cdxmlEmbeddedPictureSource as { whitespace: Record<string, unknown> };
    const changed = { ...source, whitespace: { ...source.whitespace, separator: "\n" } };
    expect(embeddedPictureSourceText(lines.data.image!, changed as never)).toBeUndefined();
  });

  it("checks the recorded text length against its byte count and white space before building any text", () => {
    for (const name of ["png hex in lines", "png hex with uneven white space", "png upper hex"]) {
      const picture = pictureOf(requireDocument(open(releaseCase(name))), "40");
      const source = picture.compatibility!.unknown.cdxmlEmbeddedPictureSource as Record<string, unknown>;
      const raw = (releasePlaceholder(name, "40").raw as { attributes: Record<string, string> }).attributes.PNG!;
      expect(source.textLength, name).toBe(raw.length);
      const textOf = (changed: Record<string, unknown>) => embeddedPictureSourceText(picture.data.image!, { ...source, ...changed } as never);
      expect(textOf({}), name).toBe(raw);
      // A length the byte count and white space do not give, or none at all, is a damaged record.
      expect(textOf({ textLength: raw.length + 1 }), name).toBeUndefined();
      expect(textOf({ textLength: undefined }), name).toBeUndefined();
    }
    // A separator after every digit as long as the record likes would build text of any size: a record
    // whose length passes the limit is refused before anything is built, whatever length it records.
    const lines = pictureOf(requireDocument(open(releaseCase("png hex in lines"))), "40");
    const source = lines.compatibility!.unknown.cdxmlEmbeddedPictureSource as Record<string, unknown>;
    const digits = 2 * (source.byteLength as number);
    const separator = " ".repeat(Math.ceil(MAX_EMBEDDED_PICTURE_TEXT_CHARS / (digits - 1)));
    const huge = { lead: "", every: 1, separator, trail: "" };
    const length = separator.length * (digits - 1) + digits;
    expect(length).toBeGreaterThan(MAX_EMBEDDED_PICTURE_TEXT_CHARS);
    const started = performance.now();
    expect(embeddedPictureSourceText(lines.data.image!, { ...source, whitespace: huge, textLength: length } as never)).toBeUndefined();
    expect(embeddedPictureSourceText(lines.data.image!, { ...source, whitespace: huge } as never)).toBeUndefined();
    expect(performance.now() - started).toBeLessThan(500);
    // White space that is not what `readEmbeddedPicture` writes gives no length, and no text.
    expect(embeddedPictureSourceText(lines.data.image!, { ...source, whitespace: { lead: "", every: 1.5, separator: " ", trail: "" } } as never)).toBeUndefined();
    expect(embeddedPictureSourceText(lines.data.image!, { ...source, whitespace: [[0, 7]] } as never)).toBeUndefined();
  });

  it("rebuilds hex text broken after every digit, of a large picture, exactly", { timeout: 60_000 }, () => {
    const digits = hexLower(png({ filler: 2 * 1024 * 1024 }));
    const text = `\n${digits.split("").join("\n")}\n`;
    const read = readEmbeddedPicture({ BoundingBox: "0 0 20 10", PNG: text });
    if (!read || !("picture" in read)) throw new Error(`not shown: ${JSON.stringify(read)}`);
    expect(read.picture.source.whitespace).toEqual({ lead: "\n", every: 1, separator: "\n", trail: "\n" });
    expect(embeddedPictureSourceText(read.picture.image, read.picture.source) === text).toBe(true);
  });

  it("shows pictures nested in groups where release finds the object, and nowhere new", () => {
    const document = requireDocument(open(releaseCase("nested groups")));
    const pictures = [pictureOf(document, "40"), pictureOf(document, "41")];
    const inner = document.pages[0]!.objects.find(object => object.type === "group" && object.compatibility?.originalId === "2");
    expect(inner?.type === "group" && inner.childObjectIds).toEqual(pictures.map(picture => picture.id));
    const outer = document.pages[0]!.objects.find(object => object.type === "group" && object.compatibility?.originalId === "1");
    expect(outer?.type === "group" && outer.childObjectIds).toEqual([inner!.id, placeholderOf(document, "42").id]);
    // An embedded object inside a fragment is not imported by release, and is not now either.
    const inFragment = requireDocument(open(releaseCase("in a fragment")));
    expect(JSON.stringify(inFragment.pages)).toBe(releaseCase("in a fragment").result.pages);
  });

  it("shows a RotationAngle of 0 and a box at least one page unit wide and high", () => {
    expect(pictureOf(requireDocument(open(releaseCase("rotation angle 0"))), "70").rotation).toBe(0);
    expect(frameOf(pictureOf(requireDocument(open(releaseCase("box at least one unit"))), "70"))).toEqual(frame(100, 100, 100.75, 100.75));
  });
});

describe("every other embedded object stays exactly as release keeps it (scope 1)", () => {
  it.each(fixture.cases.filter(entry => entry.name.startsWith("other: ")).map(entry => [entry.name] as const))(
    "%s: release's placeholder and release's warnings", (name) => {
      const entry = releaseCase(name);
      const now = open(entry);
      expect(JSON.stringify(requireDocument(now).pages)).toBe(entry.result.pages);
      expect(JSON.parse(JSON.stringify(now.warnings))).toEqual(entry.result.warnings);
    });
});

describe("PNG or JPEG data that cannot be shown stays a placeholder with a warning, never a throw (scopes 4 and 5)", () => {
  const reasons: Record<string, RegExp> = {
    "PNG that is not hex": /its PNG data is not valid hexadecimal text/,
    "PNG of an odd number of hex digits": /its PNG data is not valid hexadecimal text/,
    "empty PNG": /its PNG data is not valid hexadecimal text/,
    "PNG cut short": /its PNG data cannot be shown \(/,
    "JPEG bytes in the PNG property": /its PNG data cannot be shown \(/,
    "PNG whose IDAT is destroyed but whose CRCs are valid": /its PNG data cannot be shown \(its image data is damaged \(/,
    "PNG whose Adler-32 is wrong": /its PNG data cannot be shown \(its image data is damaged \(its Adler-32 checksum does not match\)\)/,
    // Its rows are read 49 bytes long where they are 25: the second row's filter byte is a pixel byte.
    "PNG whose IHDR gives the wrong bit depth": /its PNG data cannot be shown \(its image data is damaged \(a row has no valid filter byte\)\)/,
    "PNG whose IHDR gives more rows than its data holds": /its PNG data cannot be shown \(its image data inflates to 200 bytes, not the 225 its header gives\)/,
    "PNG whose data holds more rows than its IHDR gives": /its PNG data cannot be shown \(its image data inflates to more than the 1575 bytes its header gives\)/,
    "PNG whose IHDR gives a depth its colour type does not allow": /its PNG data cannot be shown \(its IHDR gives bit depth 4, which colour type 2 does not allow\)/,
    "PNG with a bad IDAT CRC": /its PNG data cannot be shown \(its IDAT chunk's CRC does not match its contents\)/,
    "PNG in mixed-case hex": /: its PNG data is kept but not shown because its data layout is unusual \(its hex digits mix upper and lower case\)\.$/,
    "JPEG cut short": /its JPEG data cannot be shown \(it is damaged, cut short/,
    "JPEG without its end-of-image marker": /its JPEG data cannot be shown \(it is damaged, cut short/,
    "JPEG whose scan holds no data": /its JPEG data cannot be shown \(its first scan holds no image data\)/,
    "JPEG with a 12-bit frame": /its JPEG data cannot be shown \(it is not an 8-bit greyscale or colour baseline or progressive JPEG/,
    "JPEG without quantization tables": /its JPEG data cannot be shown \(it has no quantization table \(DQT\)\)/,
    "JPEG without Huffman tables": /its JPEG data cannot be shown \(it has no Huffman table \(DHT\)\)/,
    "JPEG without an AC Huffman table": /its JPEG data cannot be shown \(it has no Huffman AC table 0 for component 1\)/,
    "JPEG whose scan has more components than its frame": /its JPEG data cannot be shown \(its scan header gives 3 components for a frame of 1\)/,
    "JPEG whose scan uses a component its frame lacks": /its JPEG data cannot be shown \(its scan uses component 9, which its frame does not have\)/,
    "CMYK JPEG": /: CMYK JPEG pictures are kept but not shown\.$/,
    "PNG bytes in the JPEG property": /its JPEG data cannot be shown/,
    "no BoundingBox": /it has no BoundingBox/,
    "a rotated object": /it is rotated \(RotationAngle "1966080"\), which ChemDraft cannot read/,
    "a BoundingBox of three numbers": /its BoundingBox "0 0 20" is not four numbers/,
    "a zero-width BoundingBox": /its BoundingBox is too small to show a picture in \(0 × 66.7 page units/,
    "a zero-height BoundingBox": /its BoundingBox is too small to show a picture in \(66.7 × 0 page units/,
    "a near-zero-width BoundingBox": /its BoundingBox is too small to show a picture in \(0.667 × 66.7 page units/
  };

  it("covers every failure case in the fixture", () => {
    expect(fixture.cases.filter(entry => entry.name.startsWith("not shown: ")).map(entry => entry.name.slice(11)).sort())
      .toEqual([...Object.keys(reasons), "a BoundingBox past the number range"].sort());
  });

  it.each(Object.entries(reasons))("%s", (name, reason) => {
    const entry = releaseCase(`not shown: ${name}`);
    let result: ChemDraftOpenResult | undefined;
    expect(() => { result = open(entry); }).not.toThrow();
    const document = requireDocument(result!);
    const placeholder = placeholderOf(document, "70");
    // Release's placeholder, unchanged, and release's warnings, with one more that says why.
    expect(JSON.stringify(document.pages)).toBe(entry.result.pages);
    const now = JSON.parse(JSON.stringify(result!.warnings)) as CompatibilityConversionWarning[];
    const added = now.filter(warning => !entry.result.warnings.some(old => JSON.stringify(old) === JSON.stringify(warning)));
    expect(now.filter(warning => !added.includes(warning))).toEqual(entry.result.warnings);
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ code: "cdxml.embedded_picture_not_shown", sourceObjectId: placeholder.id });
    expect(added[0]!.message).toMatch(/^CDXML embedded object 70 is kept as a placeholder box: /);
    expect(added[0]!.message).toMatch(reason);
  });

  it("a BoundingBox past the number range is refused as release refuses it", () => {
    const entry = releaseCase("not shown: a BoundingBox past the number range");
    const now = open(entry);
    expect(now.document).toBeUndefined();
    expect(entry.result.pages).toBeUndefined();
    expect(JSON.parse(JSON.stringify(now.warnings))).toEqual(entry.result.warnings);
  });

  it("a JPEG whose SVG form would pass the 20 MiB picture-source limit stays a placeholder that names the limit", { timeout: 60_000 }, () => {
    // About 15.8 MiB of scan data: its SVG form (base64, 4 characters per 3 bytes) passes 20 MiB.
    const scan = new Uint8Array(Math.ceil(MAX_EMBEDDED_JPEG_PICTURE_CHARS * 3 / 4) + 256 * 1024).fill(0x55);
    const bytes = Uint8Array.from([0xff, 0xd8, ...JFIF, ...DQT, ...SOF0, ...DHT, ...SOS]);
    const large = new Uint8Array(bytes.length + scan.length + EOI.length);
    large.set(bytes);
    large.set(scan, bytes.length);
    large.set(EOI, bytes.length + scan.length);
    const result = readEmbeddedPicture({ BoundingBox: "0 0 20 10", JPEG: Buffer.from(large).toString("hex") });
    expect(result && "reason" in result && result.reason).toMatch(/^its JPEG data is over the 20 MiB picture-source limit \(ChemDraft stores a JPEG picture as SVG text of at most 20 MiB; this one would take 20\.3 MiB\)$/);
    // Just under it is shown.
    const under = new Uint8Array(Math.floor(MAX_EMBEDDED_JPEG_PICTURE_CHARS * 3 / 4) - 4096).fill(0x55);
    const small = Uint8Array.from([...bytes, ...under, ...EOI]);
    expect(readEmbeddedPicture({ BoundingBox: "0 0 20 10", JPEG: hexLower(small) })).toHaveProperty("picture");
  });

  it("reports the CMYK warning through the importer in the words asked for", () => {
    const result = open(releaseCase("not shown: CMYK JPEG"));
    expect(result.warnings.find(warning => warning.code === "cdxml.embedded_picture_not_shown")?.message)
      .toBe("CDXML embedded object 70 is kept as a placeholder box: CMYK JPEG pictures are kept but not shown.");
  });

  it("accepts a progressive JPEG whose AC tables come between its scans, and an arithmetic-coded frame needs no Huffman tables", () => {
    const progressive = jpegOf(JFIF, DQT, segment(0xc2, [8, 0, 2, 0, 3, 1, 1, 0x11, 0]),
      segment(0xc4, [0x00, 0, 1, ...Array.from({ length: 14 }, () => 0), 0]), segment(0xda, [1, 1, 0x00, 0, 0, 0]),
      SCAN, segment(0xc4, [0x10, 0, 1, ...Array.from({ length: 14 }, () => 0), 0]), segment(0xda, [1, 1, 0x00, 1, 63, 0]));
    expect(readEmbeddedPicture({ BoundingBox: "0 0 20 10", JPEG: hexUpper(progressive) })).toHaveProperty("picture");
    // Arithmetic coding: past the table checks, refused as a frame export cannot embed.
    const arithmetic = jpegOf(JFIF, DQT, segment(0xc9, [8, 0, 2, 0, 3, 1, 1, 0x11, 0]), segment(0xda, [1, 1, 0x00, 0, 63, 0]));
    const result = readEmbeddedPicture({ BoundingBox: "0 0 20 10", JPEG: hexUpper(arithmetic) });
    expect(result && "reason" in result && result.reason).toMatch(/it is not an 8-bit greyscale or colour baseline or progressive JPEG/);
  });
});

/** A valid PNG of exactly `bytes` bytes: a small one with an ancillary chunk of filler before IEND. */
function pngOfSize(bytes: number): Uint8Array {
  return png({ width: 2, height: 1, filler: bytes - png().length - 12 });
}

describe("hex text that would not rebuild exactly stays release's placeholder, its text stored once", () => {
  const unusual = /^CDXML embedded object (\d+) is kept as a placeholder box: its PNG data is kept but not shown because its data layout is unusual \(/;
  const addedWarnings = (result: ChemDraftOpenResult) => result.warnings.filter(warning => warning.code === "cdxml.embedded_picture_not_shown");

  it("mixed-case hex: release's placeholder and raw, a warning that says why, and release's .chemdraft and CDX saves", () => {
    const name = "not shown: PNG in mixed-case hex";
    const entry = releaseCase(name);
    const result = open(entry);
    const document = requireDocument(result);
    const placeholder = placeholderOf(document, "70");
    const text = (placeholder.raw as { attributes: Record<string, string> }).attributes.PNG!;
    expect(/[a-f]/.test(text) && /[A-F]/.test(text)).toBe(true);
    expect(JSON.stringify(placeholder.raw)).toBe(JSON.stringify(releasePlaceholder(name, "70").raw));
    expect(JSON.stringify(document.pages)).toBe(entry.result.pages);
    expect(addedWarnings(result).map(warning => warning.message)).toEqual([
      "CDXML embedded object 70 is kept as a placeholder box: its PNG data is kept but not shown because its data layout is unusual "
        + "(its hex digits mix upper and lower case)."
    ]);
    // Release's whole .chemdraft and CDX saves, byte for byte: the pages, and the warnings stored in the
    // document (the added one is the user's, not the document's).
    const save = releaseSave("a PNG in mixed-case hex");
    expect(save.source).toBe(entry.source);
    expect(saveOf(api, entry)).toEqual(save.save);
  });

  it("hex text with too many uneven white space runs stays a placeholder with its text as it is", () => {
    const digits = hexUpper(png({ filler: 20_000 }));
    let text = "";
    for (let at = 0, step = 1; at < digits.length; at += step, step = step % 3 + 1) text += digits.slice(at, at + step) + " ";
    expect(text.split(" ").length).toBeGreaterThan(4096);
    expect(readEmbeddedPicture({ BoundingBox: "0 0 20 10", PNG: text })).toEqual({
      reason: "its PNG data is kept but not shown because its data layout is unusual (its hex text is broken by white space at irregular places)"
    });
    const result = openChemDraftPayload(cdxml(embedded("80", `BoundingBox="0 0 20 10" PNG="${text}"`)));
    expect((placeholderOf(requireDocument(result), "80").raw as { attributes: Record<string, string> }).attributes.PNG).toBe(text);
    expect(addedWarnings(result).map(warning => warning.message)).toEqual([expect.stringMatching(unusual)]);
    // Saved exactly as release saved it.
    const saved = releaseSave("a PNG broken by white space at irregular places");
    expect(saveOf(api, saved)).toEqual(saved.save);
    // Evenly broken text, however many lines, is rebuilt and shown instead.
    const even = readEmbeddedPicture({ BoundingBox: "0 0 20 10", PNG: digits.replace(/(.{2})/g, "$1\n") });
    expect(even && "picture" in even && even.picture.source).toMatchObject({ hexCase: "upper", whitespace: { every: 2, separator: "\n" } });
  });

  it("a 17 MiB PNG wrapped at alternating 256 and 128 digits: release's placeholder; .chemdraft and CDX saves as release's", { timeout: 300_000 }, () => {
    const n = 17 * 1024 * 1024;
    const digits = hexUpper(pngOfSize(n));
    const lines: string[] = [];
    for (let at = 0, wide = true; at < digits.length; wide = !wide) {
      const step = wide ? 256 : 128;
      lines.push(digits.slice(at, at + step));
      at += step;
    }
    const text = lines.join("\n");
    const source = cdxml(embedded("80", `BoundingBox="0 0 20 10" PNG="${text}"`));
    const result = openChemDraftPayload(source);
    const document = requireDocument(result);
    const placeholder = placeholderOf(document, "80");
    // Release's raw: the element as the file held it, and nothing else kept beside it.
    expect(placeholder.raw).toEqual({ name: "embeddedobject", attributes: { id: "80", BoundingBox: "0 0 20 10", PNG: text }, children: [] });
    expect(placeholder.compatibility?.unknown).toEqual({});
    expect(addedWarnings(result).map(warning => warning.message)).toEqual([expect.stringMatching(unusual)]);
    // Release's .chemdraft for this file (45.8 MiB) is 4/3 of its text as JSON (2N digits and each line
    // break escaped) and a small rest, and release saved its CDX: this text is stored once, as release stores it.
    const mib = (length: number) => (length / (1024 * 1024)).toFixed(1);
    const chemdraft = exportDocumentToCdxml(document).contents.length;
    const cdx = exportDocumentToCdx(document, { embedNativePayload: true }).bytes.length;
    console.info(`17 MiB PNG, irregular hex text: .chemdraft ${mib(chemdraft)} MiB (release 45.8), CDX ${mib(cdx)} MiB`);
    expect(chemdraft).toBeLessThan(4 / 3 * JSON.stringify(text).length + 64 * 1024);
    expect(chemdraft).toBeLessThan(45.9 * 1024 * 1024);
  });
});

describe("a shown picture's bytes are stored once, so saves are smaller than release's (scope 3)", () => {
  it("an N-byte PNG: ChemDraft data holds it once, as base64; the .chemdraft and CDX saves stay below release's", { timeout: 120_000 }, () => {
    const n = 3 * 1024 * 1024;
    const bytes = pngOfSize(n);
    expect(bytes.length).toBe(n);
    const document = requireDocument(openChemDraftPayload(cdxml(embedded("80", `BoundingBox="0 0 20 10" PNG="${hexUpper(bytes)}"`))));
    expect(pictureOf(document, "80").data.image?.dataBase64).toBe(Buffer.from(bytes).toString("base64"));
    // The native document: the picture once (4 characters per 3 bytes) and the small rest.
    const nativeDocument = serializeDocument(document).length;
    expect(nativeDocument).toBeLessThanOrEqual(1.4 * n + 64 * 1024);
    // Release kept the hex text (2 characters a byte) in the placeholder's raw, in both.
    expect(nativeDocument).toBeLessThan(2 * n);
    // A .chemdraft file is CDXML whose ChemDraft data is the native document as base64url (4 per 3):
    // release's formula is 4/3 of 2N; this is 4/3 of the 4/3 N above.
    const chemdraft = exportDocumentToCdxml(document).contents.length;
    expect(chemdraft).toBeLessThanOrEqual(4 / 3 * (1.4 * n + 64 * 1024));
    expect(chemdraft).toBeLessThan(4 / 3 * 2 * n);
    const cdx = exportDocumentToCdx(document, { embedNativePayload: true }).bytes.length;
    expect(cdx).toBeLessThan(4 / 3 * 2 * n);
  });

  it("shows every picture of a document whatever their total file size, each stored once", { timeout: 120_000 }, () => {
    const pictures = [pngOfSize(7 * 1024 * 1024), pngOfSize(7 * 1024 * 1024 + 3)];
    const source = cdxml(...pictures.map((bytes, index) => embedded(String(80 + index), `BoundingBox="0 0 20 10" PNG="${hexUpper(bytes)}"`)));
    const document = requireDocument(openChemDraftPayload(source));
    pictures.forEach((bytes, index) => {
      expect(pictureOf(document, String(80 + index)).data.image?.dataBase64).toBe(Buffer.from(bytes).toString("base64"));
    });
    const once = pictures.reduce((total, bytes) => total + Math.ceil(bytes.length / 3) * 4, 0);
    expect(serializeDocument(document).length).toBeLessThan(once + 64 * 1024);
  });
});

describe("visible CDX and CDXML export is byte-for-byte release's (scope 2)", () => {
  it.each(fixture.cases.filter(entry => entry.result.pages !== undefined).map(entry => [entry.name] as const))("%s", (name) => {
    const entry = releaseCase(name);
    const now = resultOf(api, entry);
    expect(now.cdxml).toBe(entry.result.cdxml);
    expect(now.cdxmlVisible).toBe(entry.result.cdxmlVisible);
    expect(now.cdx).toBe(entry.result.cdx);
    expect(now.cdxVisible).toBe(entry.result.cdxVisible);
  });

  it("the cases include shown pictures, so the comparison is not of identical imports", () => {
    const shownNow = fixture.cases.filter(entry => entry.result.pages !== undefined && JSON.stringify(requireDocument(open(entry)).pages) !== entry.result.pages);
    expect(shownNow.length).toBeGreaterThanOrEqual(10);
  });
});

describe("what an import says about pictures it does not show reaches the user, not the saved document", () => {
  it.each(releaseSaves.cases.map(entry => [entry.name] as const))("%s: its .chemdraft and CDX saves are release's, byte for byte", (name) => {
    const entry = releaseSave(name);
    const result = open(entry);
    expect(result.warnings.filter(warning => warning.code === "cdxml.embedded_picture_not_shown").length).toBeGreaterThan(0);
    expect(saveOf(api, entry)).toEqual(entry.save);
  });

  it("the reasons and the budget's count are in the open result's warnings, not in the document, nor after a reopen", () => {
    const entry = releaseSave("a PNG and a JPEG over the check budget");
    const result = open(entry);
    const notShown = result.warnings.filter(warning => warning.code === "cdxml.embedded_picture_not_shown").map(warning => warning.message);
    expect(notShown).toEqual([
      ...["80", "81", "82"].map(id => `CDXML embedded object ${id} is kept as a placeholder box: its PNG data cannot be shown `
        + "(its image data inflates to 100 bytes, not the 67117056 its header gives)."),
      "CDXML embedded object 83 is kept as a placeholder box: its PNG data is kept but not shown because this document's pictures together are too large to check when opening it.",
      "CDXML embedded object 84 is kept as a placeholder box: its JPEG data is kept but not shown because this document's pictures together are too large to check when opening it."
    ]);
    expect(result.warnings.filter(warning => warning.code === "cdxml.embedded_pictures_over_check_budget").map(warning => warning.message))
      .toEqual(["2 pictures are kept but not shown: together they are too large to check when opening this document."]);
    const pictureCodes = ["cdxml.embedded_picture_not_shown", "cdxml.embedded_pictures_over_check_budget"];
    const stored = requireDocument(result).compatibility.warnings.map(warning => warning.code);
    expect(stored.filter(code => pictureCodes.includes(code))).toEqual([]);
    expect(stored).toContain("cdxml.object_import_unsupported");
    const reopened = openChemDraftPayload(entry.save.chemdraft);
    expect(reopened.source).toBe("native-payload");
    expect(reopened.warnings.filter(warning => pictureCodes.includes(warning.code))).toEqual([]);
  });
});

describe("a JPEG refused for its number of segments says so", () => {
  it("names the limit, not damage", () => {
    const comment = segment(0xfe, [0x41]);
    // jpeg() walks five segments (JFIF, DQT, SOF0, DHT, SOS) besides the comments.
    const over = jpeg(...Array.from({ length: MAX_JPEG_SEGMENTS - 4 }, () => comment));
    const result = readEmbeddedPicture({ BoundingBox: "0 0 20 10", JPEG: hexUpper(over) });
    expect(result).toEqual({ reason: `its JPEG data cannot be shown (it has more than ${MAX_JPEG_SEGMENTS} marker segments, the most ChemDraft reads in a JPEG)` });
    const at = jpeg(...Array.from({ length: MAX_JPEG_SEGMENTS - 5 }, () => comment));
    expect(readEmbeddedPicture({ BoundingBox: "0 0 20 10", JPEG: hexUpper(at) })).toHaveProperty("picture");
    // A damaged JPEG within the limit is still called damaged.
    expect(readEmbeddedPicture({ BoundingBox: "0 0 20 10", JPEG: hexUpper(at.subarray(0, at.length - 2)) })).toEqual({
      reason: "its JPEG data cannot be shown (it is damaged, cut short or not a complete JPEG)"
    });
  });
});
