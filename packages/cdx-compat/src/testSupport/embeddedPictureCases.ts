/**
 * The inputs of `embeddedPictures.test.ts`, and what release did with them.
 *
 * `embeddedPictureRelease.json` holds, for every case below, the source and what release 1.2.5 before
 * embedded pictures were shown (commit a64e7dbb, release/1.2.5) made of it: the opened pages, the
 * warnings and the four visible exports. The test compares today's importer against those frozen
 * results, never against the same tree with the feature switched off. To capture them again (only
 * ever from that release commit), run `captureReleaseFixture` with release's own cdx-compat:
 *
 *   git archive a64e7dbb packages vitest.config.ts vitest.setup.ts tsconfig.base.json | tar -x -C <dir>
 *   ln -s "$PWD/node_modules" <dir>/node_modules
 *   # <dir>/packages/cdx-compat/src/capture.test.ts:
 *   #   import { writeFileSync } from "node:fs"; import { it } from "vitest";
 *   #   import * as release from "./index"; import { readCdx, writeCdx, CDX_NATIVE_ENVELOPE_ATTRIBUTE } from "./cdxBinary";
 *   #   import { captureReleaseFixture, captureReleaseSaves } from "<this repo>/packages/cdx-compat/src/testSupport/embeddedPictureCases";
 *   #   it("capture", () => { writeFileSync("<this repo>/…/embeddedPictureRelease.json",
 *   #     JSON.stringify(captureReleaseFixture({ ...release, readCdx, writeCdx, CDX_NATIVE_ENVELOPE_ATTRIBUTE }), null, 1) + "\n"); });
 *   #   it("capture saves", () => { writeFileSync("<this repo>/…/embeddedPictureReleaseSaves.json",
 *   #     JSON.stringify(captureReleaseSaves({ ...release, readCdx, writeCdx, CDX_NATIVE_ENVELOPE_ATTRIBUTE }), null, 1) + "\n"); });
 *   (cd <dir> && npx vitest run packages/cdx-compat/src/capture.test.ts)
 *
 * The sources are built here once and stored in the JSON with the results, so a change to this file
 * (or to zlib) cannot drift from what release was given: the test reads the sources from the JSON.
 * `embeddedPictureReleaseSaves.json` holds, the same way, whole saves (a .chemdraft file and a CDX
 * file with ChemDraft data) of documents whose pictures are not shown.
 */

import { deflateSync } from "node:zlib";

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

const u32 = (value: number) => [value >>> 24 & 255, value >>> 16 & 255, value >>> 8 & 255, value & 255];
const ascii = (text: string) => Array.from(text, character => character.charCodeAt(0));

/** One PNG chunk with its length and a correct CRC. */
export function pngChunk(type: string, data: Uint8Array | readonly number[]): Uint8Array {
  const body = Uint8Array.from([...ascii(type), ...data]);
  return Uint8Array.from([...u32(data.length), ...body, ...u32(crc32(body))]);
}

export interface PngOptions {
  width?: number;
  height?: number;
  /** Written in IHDR; the pixels are always 8-bit RGB. */
  bitDepth?: number;
  /** The height IHDR gives, when it is not the height of the pixels. */
  ihdrHeight?: number;
  colourType?: number;
  /** Changes the zlib stream after it is made (each chunk's CRC is still correct). */
  damage?: (zlib: Uint8Array) => Uint8Array;
  /** An ancillary chunk of this many filler bytes before IEND. */
  filler?: number;
}

/** A real PNG (zlib-compressed 8-bit RGB rows, every CRC correct) of `width` × `height` pixels. */
export function png(options: PngOptions = {}): Uint8Array {
  const { width = 2, height = 1, bitDepth = 8, colourType = 2 } = options;
  const rows = new Uint8Array(height * (1 + 3 * width));
  for (let y = 0; y < height; y += 1) {
    rows[y * (1 + 3 * width)] = y % 5;
    for (let x = 0; x < 3 * width; x += 1) rows[y * (1 + 3 * width) + 1 + x] = (x * 37 + y * 11) & 0xff;
  }
  let zlib: Uint8Array = Uint8Array.from(deflateSync(rows));
  if (options.damage) zlib = options.damage(zlib);
  const parts = [
    Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", [...u32(width), ...u32(options.ihdrHeight ?? height), bitDepth, colourType, 0, 0, 0]),
    pngChunk("IDAT", zlib),
    ...(options.filler ? [fillerChunk(options.filler)] : []),
    pngChunk("IEND", [])
  ];
  return concat(parts);
}

function fillerChunk(length: number): Uint8Array {
  const data = new Uint8Array(length);
  for (let index = 0; index < length; index += 1) data[index] = (index * 131) & 0xff;
  return pngChunk("zzZz", data);
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

export const segment = (marker: number, payload: readonly number[]) => [0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 0xff, ...payload];
export const JFIF = segment(0xe0, [...ascii("JFIF\0"), 1, 1, 0, 0, 0x48, 0, 0x48, 0, 0]);
export const DQT = segment(0xdb, [0x00, ...Array.from({ length: 64 }, () => 1)]);
export const SOF0 = segment(0xc0, [8, 0, 2, 0, 3, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0]);
/** A DC and an AC Huffman table 0, each of one code. */
export const DHT = segment(0xc4, [0x00, 0, 1, ...Array.from({ length: 14 }, () => 0), 0, 0x10, 0, 1, ...Array.from({ length: 14 }, () => 0), 0]);
export const DHT_DC_ONLY = segment(0xc4, [0x00, 0, 1, ...Array.from({ length: 14 }, () => 0), 0]);
export const SOS = segment(0xda, [3, 1, 0, 2, 0, 3, 0, 0, 0x3f, 0]);
export const SCAN = [0x12, 0x34, 0x56, 0x78];
export const EOI = [0xff, 0xd9];
/** Exif APP1 holding only an orientation tag (little-endian TIFF). */
export function exif(orientation: number): number[] {
  return segment(0xe1, [...ascii("Exif\0\0"), 0x49, 0x49, 42, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, orientation, 0, 0, 0, 0, 0, 0, 0]);
}
/** A structurally complete 3 x 2 baseline JPEG (nothing here decodes it), with `extra` segments after JFIF. */
export function jpeg(...extra: number[][]): Uint8Array {
  return Uint8Array.from([0xff, 0xd8, ...JFIF, ...extra.flat(), ...DQT, ...SOF0, ...DHT, ...SOS, ...SCAN, ...EOI]);
}
/** A JPEG from its segments after SOI, with scan data and EOI after them. */
export function jpegOf(...segments: number[][]): Uint8Array {
  return Uint8Array.from([0xff, 0xd8, ...segments.flat(), ...SCAN, ...EOI]);
}

export const hexUpper = (bytes: Uint8Array | readonly number[]) => Buffer.from(bytes as Uint8Array).toString("hex").toUpperCase();
export const hexLower = (bytes: Uint8Array | readonly number[]) => Buffer.from(bytes as Uint8Array).toString("hex");

export function cdxml(...objects: string[]): string {
  return `<?xml version="1.0" encoding="UTF-8" ?>\n<CDXML><page id="1" BoundingBox="0 0 612 792">${objects.join("")}</page></CDXML>`;
}

export function embedded(id: string, attributes: string, children = ""): string {
  return `<embeddedobject id="${id}" ${attributes}>${children}</embeddedobject>`;
}

/** A binary CDX document of one page holding one embedded object with `properties` (tag, bytes). */
export function cdxWithEmbeddedObject(id: number, properties: ReadonlyArray<[number, Uint8Array | readonly number[]]>): Uint8Array {
  const u16 = (value: number) => [value & 255, value >>> 8 & 255];
  const le32 = (value: number) => [...u16(value), ...u16(value >>> 16)];
  const header = [...ascii("VjCD0100"), 4, 3, 2, 1, ...Array(10).fill(0)];
  const property = (tag: number, bytes: Uint8Array | readonly number[]) => [...u16(tag), ...u16(bytes.length), ...bytes];
  const object = (tag: number, objectId: number, ...inner: number[][]) => [...u16(tag), ...le32(objectId), ...inner.flat(), 0, 0];
  const coord = (value: number) => le32(Math.round(value * 65536));
  // Binary rectangles are top/left/bottom/right.
  const rectangle = (top: number, left: number, bottom: number, right: number) => property(0x0204, [top, left, bottom, right].flatMap(coord));
  return new Uint8Array([...header, ...object(0x8000, 0,
    object(0x8001, 1, rectangle(0, 0, 612, 792),
      object(0x8009, id, rectangle(150, 220, 170, 400), ...properties.map(([tag, bytes]) => property(tag, bytes)))))]);
}

export interface FixtureCase {
  name: string;
  /** CDXML text, or a binary CDX as base64. */
  kind: "cdxml" | "cdx";
  source: string;
}

/** A PNG whose IDAT data is replaced by bytes that are not deflate data (CRCs still correct). */
const destroyedIdat = png({ width: 8, height: 8, damage: zlib => Uint8Array.from([zlib[0]!, zlib[1]!, ...Array.from({ length: zlib.length - 2 }, (_, index) => (index * 97 + 13) & 0xff)]) });
/** A PNG whose Adler-32 is wrong (CRCs still correct). */
const wrongAdler = png({ width: 8, height: 8, damage: zlib => Uint8Array.from(zlib.map((byte, index) => index === zlib.length - 1 ? byte ^ 0xff : byte)) });
const caption = (id: string, x: number, text: string) =>
  `<t id="${id}" p="${x} 300" BoundingBox="${x} 290 ${x + 40} 302"><s font="3" size="10" face="0">${text}</s></t>`;

/** Every case, by name. Built once (`captureReleaseFixture`); tests read them from the fixture. */
export function fixtureCases(): FixtureCase[] {
  const PNG = png();
  const JPEG = jpeg();
  const pngAttribute = `PNG="${hexUpper(PNG)}"`;
  const xml = (name: string, source: string): FixtureCase => ({ name, kind: "cdxml", source });
  const failure = (name: string, attributes: string) => xml(`not shown: ${name}`, cdxml(embedded("70", attributes)));
  const cmykFrame = segment(0xc0, [8, 0, 2, 0, 3, 4, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0, 4, 0x11, 0]);
  const cmykScan = segment(0xda, [4, 1, 0, 2, 0, 3, 0, 4, 0, 0, 0x3f, 0]);
  const adobe = segment(0xee, [...ascii("Adobe"), 0, 100, 0, 0, 0, 0, 0]);
  const wrapped = hexUpper(png({ width: 4, height: 3 })).replace(/(.{16})/g, "$1\n      ");
  const irregular = (() => {
    const text = hexLower(png({ width: 4, height: 3 }));
    return `\n  ${text.slice(0, 10)} ${text.slice(10, 50)}\t\t${text.slice(50, 51)}\r\n${text.slice(51)}  `;
  })();
  return [
    // Shown pictures: the importer rebuilds each source element exactly as release kept it.
    xml("png upper hex", cdxml(embedded("40", `BoundingBox="100 120 160 150" Z="3" ${pngAttribute} EnhancedMetafile="0102"`,
      '<objecttag id="41" Name="note" Value="kept"/>'))),
    xml("png lower hex", cdxml(embedded("40", `BoundingBox="100 120 160 150" PNG="${hexLower(png({ width: 5, height: 4 }))}"`))),
    xml("png hex in lines", cdxml(embedded("40", `BoundingBox="0 0 20 10" PNG="${wrapped}"`))),
    xml("png hex with uneven white space", cdxml(embedded("40", `BoundingBox="0 0 20 10" PNG="${irregular}"`))),
    xml("png and jpeg", cdxml(embedded("40", `BoundingBox="0 0 20 10" JPEG="${hexUpper(JPEG)}" ${pngAttribute}`))),
    xml("jpeg upper hex", cdxml(embedded("50", `BoundingBox="10 20 40 65" JPEG="${hexUpper(jpeg(exif(6), segment(0xfe, ascii("camera note"))))}"`))),
    xml("jpeg lower hex", cdxml(embedded("50", `BoundingBox="10 20 40 65" JPEG="${hexLower(Uint8Array.from([...jpeg(segment(0xe5, ascii("maker"))), 1, 2, 3]))}"`))),
    { name: "png binary cdx", kind: "cdx", source: Buffer.from(cdxWithEmbeddedObject(12, [[0x0a70, png({ width: 3, height: 2 })]])).toString("base64") },
    { name: "jpeg binary cdx", kind: "cdx", source: Buffer.from(cdxWithEmbeddedObject(13, [[0x0a71, jpeg(exif(3))]])).toString("base64") },
    xml("nested groups", cdxml(`<group id="1"><group id="2">${embedded("40", `BoundingBox="100 120 160 150" ${pngAttribute}`)}`
      + `${embedded("41", `BoundingBox="200 120 260 150" JPEG="${hexUpper(JPEG)}"`)}</group>${embedded("42", 'BoundingBox="0 0 20 10" GIF="00"')}</group>`)),
    xml("in a fragment", cdxml(
      `<fragment id="5"><n id="6" p="100 100"/><n id="7" p="114 100"/><b id="8" B="6" E="7"/>${embedded("9", `BoundingBox="0 0 20 10" ${pngAttribute}`)}</fragment>`)),
    xml("caption", cdxml(caption("10", 50, "Caption"), embedded("11", `BoundingBox="50 310 110 340" ${pngAttribute}`))),
    xml("nested group with caption", cdxml(`<group id="1"><group id="2">${embedded("40", `BoundingBox="100 120 160 150" ${pngAttribute}`)}${caption("3", 100, "Fig. 1")}</group>`
      + `${embedded("41", `BoundingBox="200 120 260 150" JPEG="${hexUpper(JPEG)}"`)}</group>`)),
    xml("everything at once", cdxml(
      `<fragment id="5"><n id="6" p="300 100"/><n id="7" p="314 100"/><b id="8" B="6" E="7"/></fragment>`,
      embedded("40", `BoundingBox="100 120 160 150" ${pngAttribute}`),
      embedded("50", `BoundingBox="10 20 40 65" JPEG="${hexUpper(jpeg(exif(3)))}"`),
      embedded("60", 'BoundingBox="400 400 460 450" EnhancedMetafile="01000000"'),
      embedded("61", `BoundingBox="400 500 400 550" ${pngAttribute}`),
      embedded("62", 'BoundingBox="400 600 460 650" PNG="00"'),
      `<group id="20">${embedded("21", `BoundingBox="500 120 560 150" ${pngAttribute}`)}${caption("22", 500, "In a group")}</group>`,
      caption("30", 50, "Caption"))),
    xml("box at least one unit", cdxml(embedded("70", `BoundingBox="100 100 100.75 100.75" ${pngAttribute}`))),
    xml("rotation angle 0", cdxml(embedded("70", `BoundingBox="0 0 20 10" RotationAngle="0" ${pngAttribute}`))),

    // Every other embedded object.
    xml("other: no picture data", cdxml(embedded("60", 'BoundingBox="100 120 160 150" '))),
    xml("other: an enhanced metafile", cdxml(embedded("60", 'BoundingBox="100 120 160 150" EnhancedMetafile="01000000"'))),
    xml("other: a GIF", cdxml(embedded("60", 'BoundingBox="100 120 160 150" GIF="474946383961"'))),
    xml("other: a compressed OLE object", cdxml(embedded("60", 'BoundingBox="100 120 160 150" CompressedOLEObject="0011" UncompressedOLEObjectSize="4"'))),

    // PNG or JPEG data that cannot be shown.
    failure("PNG that is not hex", `BoundingBox="0 0 20 10" PNG="89504EZZ"`),
    failure("PNG of an odd number of hex digits", `BoundingBox="0 0 20 10" PNG="89504"`),
    failure("empty PNG", `BoundingBox="0 0 20 10" PNG=""`),
    failure("PNG cut short", `BoundingBox="0 0 20 10" PNG="${hexUpper(PNG.subarray(0, 40))}"`),
    failure("JPEG bytes in the PNG property", `BoundingBox="0 0 20 10" PNG="${hexUpper(JPEG)}"`),
    failure("PNG whose IDAT is destroyed but whose CRCs are valid", `BoundingBox="0 0 20 10" PNG="${hexUpper(destroyedIdat)}"`),
    failure("PNG whose Adler-32 is wrong", `BoundingBox="0 0 20 10" PNG="${hexUpper(wrongAdler)}"`),
    failure("PNG whose IHDR gives the wrong bit depth", `BoundingBox="0 0 20 10" PNG="${hexUpper(png({ width: 8, height: 8, bitDepth: 16 }))}"`),
    failure("PNG whose IHDR gives more rows than its data holds", `BoundingBox="0 0 20 10" PNG="${hexUpper(png({ width: 8, height: 8, ihdrHeight: 9 }))}"`),
    // 64 KiB more than the picture uses, the most the drop path accepts too, and one row more.
    failure("PNG whose data holds more rows than its IHDR gives", `BoundingBox="0 0 20 10" PNG="${hexUpper(png({ width: 8, height: 2700, ihdrHeight: 63 }))}"`),
    failure("PNG whose IHDR gives a depth its colour type does not allow", `BoundingBox="0 0 20 10" PNG="${hexUpper(png({ width: 8, height: 8, bitDepth: 4 }))}"`),
    // The 2 x 1 "PNG" of index.test.ts: its IDAT CRC and its Adler-32 are both wrong.
    failure("PNG with a bad IDAT CRC", `BoundingBox="0 0 20 10" PNG="${hexUpper(Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEklEQVR4nGP8z8Dwn4GBgYEBAA8GAgGDGUQvAAAAAElFTkSuQmCC", "base64"))}"`),
    failure("PNG in mixed-case hex", `BoundingBox="0 0 20 10" PNG="${hexUpper(PNG).replace(/A/g, "a")}"`),
    failure("JPEG cut short", `BoundingBox="0 0 20 10" JPEG="${hexUpper(JPEG.subarray(0, JPEG.length - 3))}"`),
    failure("JPEG without its end-of-image marker", `BoundingBox="0 0 20 10" JPEG="${hexUpper(JPEG.subarray(0, JPEG.length - 2))}"`),
    failure("JPEG whose scan holds no data", `BoundingBox="0 0 20 10" JPEG="${hexUpper([0xff, 0xd8, ...JFIF, ...DQT, ...SOF0, ...DHT, ...SOS, ...EOI])}"`),
    failure("JPEG with a 12-bit frame", `BoundingBox="0 0 20 10" JPEG="${hexUpper(jpegOf(JFIF, DQT,
      segment(0xc1, [12, 0, 2, 0, 3, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0]), DHT, SOS))}"`),
    failure("JPEG without quantization tables", `BoundingBox="0 0 20 10" JPEG="${hexUpper(jpegOf(JFIF, SOF0, DHT, SOS))}"`),
    failure("JPEG without Huffman tables", `BoundingBox="0 0 20 10" JPEG="${hexUpper(jpegOf(JFIF, DQT, SOF0, SOS))}"`),
    failure("JPEG without an AC Huffman table", `BoundingBox="0 0 20 10" JPEG="${hexUpper(jpegOf(JFIF, DQT, SOF0, DHT_DC_ONLY, SOS))}"`),
    failure("JPEG whose scan has more components than its frame", `BoundingBox="0 0 20 10" JPEG="${hexUpper(jpegOf(JFIF, DQT,
      segment(0xc0, [8, 0, 2, 0, 3, 1, 1, 0x11, 0]), DHT, SOS))}"`),
    failure("JPEG whose scan uses a component its frame lacks", `BoundingBox="0 0 20 10" JPEG="${hexUpper(jpegOf(JFIF, DQT, SOF0, DHT,
      segment(0xda, [3, 1, 0, 2, 0, 9, 0, 0, 0x3f, 0])))}"`),
    failure("CMYK JPEG", `BoundingBox="0 0 20 10" JPEG="${hexUpper(jpegOf(adobe, DQT, cmykFrame, DHT, cmykScan))}"`),
    failure("PNG bytes in the JPEG property", `BoundingBox="0 0 20 10" JPEG="${hexUpper(PNG)}"`),
    failure("no BoundingBox", pngAttribute),
    failure("a rotated object", `BoundingBox="0 0 20 10" RotationAngle="1966080" ${pngAttribute}`),
    failure("a BoundingBox of three numbers", `BoundingBox="0 0 20" ${pngAttribute}`),
    failure("a zero-width BoundingBox", `BoundingBox="100 100 100 150" ${pngAttribute}`),
    failure("a zero-height BoundingBox", `BoundingBox="100 100 150 100" JPEG="${hexUpper(JPEG)}"`),
    failure("a near-zero-width BoundingBox", `BoundingBox="100 100 100.5 150" ${pngAttribute}`),
    failure("a BoundingBox past the number range", `BoundingBox="-1e308 0 1e308 10" ${pngAttribute}`)
  ];
}

/** What release made of one case. */
export interface ReleaseResult {
  /** `JSON.stringify` of the opened document's pages, or undefined when it did not open. */
  pages?: string;
  warnings: unknown[];
  /** CDXML without ChemDraft data. */
  cdxml?: string;
  /** CDXML with ChemDraft data, its ChemDraft data tags blanked (`visibleCdxml`). */
  cdxmlVisible?: string;
  /** CDX without ChemDraft data, base64. */
  cdx?: string;
  /** CDX with ChemDraft data, its envelope removed and written again, base64. */
  cdxVisible?: string;
}

export interface ReleaseFixture {
  release: string;
  cases: Array<FixtureCase & { result: ReleaseResult }>;
}

/** The parts of a cdx-compat build the capture needs. */
export interface CdxCompatApi {
  openChemDraftPayload(contents: string): { document?: unknown; warnings: unknown[] };
  importCdx(bytes: Uint8Array): { document?: unknown; warnings: unknown[] };
  exportDocumentToCdxml(document: never, options?: { embedNativePayload?: boolean }): { contents: string };
  exportDocumentToCdx(document: never, options?: { embedNativePayload?: boolean }): { bytes: Uint8Array };
  readCdx(bytes: Uint8Array): { attrs: Record<string, unknown> };
  writeCdx(root: never): Uint8Array;
  CDX_NATIVE_ENVELOPE_ATTRIBUTE: string;
}

/** The CDXML of every ChemDraft data tag blanked: what is left is the visible layer, byte for byte. */
export function visibleCdxml(contents: string): string {
  return contents.replace(/(<objecttag Name="org\.chemdraft\/[^"]*" Persistent="yes" TagType="String" Value=")[^"]*"/g, '$1"');
}

/** The CDX without its ChemDraft data envelope, written again: its visible layer. */
export function visibleCdx(api: Pick<CdxCompatApi, "readCdx" | "writeCdx" | "CDX_NATIVE_ENVELOPE_ATTRIBUTE">, bytes: Uint8Array): Uint8Array {
  const root = api.readCdx(bytes);
  if (root.attrs[api.CDX_NATIVE_ENVELOPE_ATTRIBUTE] === undefined) throw new Error("no ChemDraft data envelope");
  delete root.attrs[api.CDX_NATIVE_ENVELOPE_ATTRIBUTE];
  return api.writeCdx(root as never);
}

/** What `api` makes of one case: the opened pages, the warnings and the visible exports. */
export function resultOf(api: CdxCompatApi, fixture: FixtureCase): ReleaseResult {
  const opened = fixture.kind === "cdx" ? api.importCdx(Uint8Array.from(Buffer.from(fixture.source, "base64"))) : api.openChemDraftPayload(fixture.source);
  const warnings = JSON.parse(JSON.stringify(opened.warnings)) as unknown[];
  const document = opened.document as { pages: unknown } | undefined;
  if (!document) return { warnings };
  const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
  return {
    pages: JSON.stringify(document.pages), warnings,
    cdxml: api.exportDocumentToCdxml(document as never, { embedNativePayload: false }).contents,
    cdxmlVisible: visibleCdxml(api.exportDocumentToCdxml(document as never).contents),
    cdx: base64(api.exportDocumentToCdx(document as never).bytes),
    cdxVisible: base64(visibleCdx(api, api.exportDocumentToCdx(document as never, { embedNativePayload: true }).bytes))
  };
}

/** Run once, with release's cdx-compat (see the top of this file). */
export function captureReleaseFixture(api: CdxCompatApi): ReleaseFixture {
  return { release: "a64e7dbb (release/1.2.5, before embedded pictures were shown)", cases: fixtureCases().map(fixture => ({ ...fixture, result: resultOf(api, fixture) })) };
}

/**
 * Documents whose PNG and JPEG pictures are all kept as placeholder boxes: damaged ones, and ones the
 * import's check budget turns away (three 8192 × 8192 PNGs that are charged and refused leave too
 * little for a fourth and for a JPEG of 8000 × 3000 pixels). Their saves must be release's, byte for byte.
 */
export function savedPlaceholderCases(): FixtureCase[] {
  const PNG = png();
  const big = (() => {
    // 8192 × 8192 greyscale, about 64 MiB of image data by its IHDR, holding 100 bytes of it.
    const parts = [
      Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
      pngChunk("IHDR", [...u32(8192), ...u32(8192), 8, 0, 0, 0, 0]),
      pngChunk("IDAT", Uint8Array.from(deflateSync(new Uint8Array(100)))),
      pngChunk("IEND", [])
    ];
    return concat(parts);
  })();
  const bigJpeg = jpegOf(JFIF, DQT, segment(0xc0, [8, 3000 >> 8, 3000 & 255, 8000 >> 8, 8000 & 255, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0]), DHT, SOS);
  return [
    { name: "a damaged PNG and a damaged JPEG", kind: "cdxml", source: cdxml(
      embedded("70", `BoundingBox="0 0 20 10" PNG="${hexUpper(PNG.subarray(0, 40))}"`),
      embedded("71", `BoundingBox="30 0 50 10" JPEG="${hexUpper(jpeg().subarray(0, jpeg().length - 3))}"`)) },
    { name: "a PNG and a JPEG over the check budget", kind: "cdxml", source: cdxml(
      ...["80", "81", "82", "83"].map((id, index) => embedded(id, `BoundingBox="${30 * index} 0 ${30 * index + 20} 10" PNG="${hexUpper(big)}"`)),
      embedded("84", `BoundingBox="0 30 20 40" JPEG="${hexUpper(bigJpeg)}"`)) },
    { name: "a damaged PNG in a binary CDX", kind: "cdx", source: Buffer.from(cdxWithEmbeddedObject(12, [[0x0a70, PNG.subarray(0, 40)]])).toString("base64") },
    // Whole pictures whose hex text would not rebuild exactly: kept because their data layout is unusual.
    { name: "a PNG in mixed-case hex", kind: "cdxml", source: cdxml(embedded("70", `BoundingBox="0 0 20 10" PNG="${hexUpper(PNG).replace(/A/g, "a")}"`)) },
    { name: "a PNG broken by white space at irregular places", kind: "cdxml", source: cdxml(embedded("70", `BoundingBox="0 0 20 10" PNG="${(() => {
      const digits = hexUpper(png({ filler: 20_000 }));
      let text = "";
      for (let at = 0, step = 1; at < digits.length; at += step, step = step % 3 + 1) text += digits.slice(at, at + step) + " ";
      return text;
    })()}"`)) }
  ];
}

/** Release's whole saves of one `savedPlaceholderCases` case. */
export interface ReleaseSave {
  /** The .chemdraft file: CDXML with ChemDraft data. */
  chemdraft: string;
  /** CDX with ChemDraft data, base64. */
  cdx: string;
}

export interface ReleaseSaves {
  release: string;
  cases: Array<FixtureCase & { save: ReleaseSave }>;
}

/** What `api` saves of one case: undefined when it does not open. */
export function saveOf(api: CdxCompatApi, fixture: FixtureCase): ReleaseSave | undefined {
  const opened = fixture.kind === "cdx" ? api.importCdx(Uint8Array.from(Buffer.from(fixture.source, "base64"))) : api.openChemDraftPayload(fixture.source);
  if (!opened.document) return undefined;
  return {
    chemdraft: api.exportDocumentToCdxml(opened.document as never).contents,
    cdx: Buffer.from(api.exportDocumentToCdx(opened.document as never, { embedNativePayload: true }).bytes).toString("base64")
  };
}

/** Run once, with release's cdx-compat (see the top of this file). */
export function captureReleaseSaves(api: CdxCompatApi): ReleaseSaves {
  return {
    release: "a64e7dbb (release/1.2.5, before embedded pictures were shown)",
    cases: savedPlaceholderCases().map(fixture => ({ ...fixture, save: saveOf(api, fixture)! }))
  };
}
