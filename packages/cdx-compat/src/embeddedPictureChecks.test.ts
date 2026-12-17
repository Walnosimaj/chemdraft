import { readFileSync } from "node:fs";
import { deflateSync, inflateSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readKeepableJpegSource } from "@chemdraft/chem-core";
import { MAX_PNG_IDAT_CHUNKS, jpegFirstScanReason, jpegTablesReason, pngImageDataReason } from "./embeddedPictureChecks";
import { readEmbeddedPicture } from "./embeddedPictures";
import { CDX_NATIVE_ENVELOPE_ATTRIBUTE, readCdx, writeCdx } from "./cdxBinary";
import { exportDocumentToCdx, exportDocumentToCdxml, importCdx, openChemDraftPayload } from "./index";
import { DQT, EOI, JFIF, SOF0, SOS, hexUpper, pngChunk, resultOf, segment, type ReleaseFixture } from "./testSupport/embeddedPictureCases";

const u32 = (value: number) => [value >>> 24 & 255, value >>> 16 & 255, value >>> 8 & 255, value & 255];
const concat = (parts: ReadonlyArray<Uint8Array | readonly number[]>) => Uint8Array.from(parts.flatMap(part => [...part]));
const ADAM7 = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] as const;
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

interface PngSpec {
  width: number;
  height: number;
  colourType: number;
  bitDepth: number;
  interlaced?: boolean;
  /** Entries of the PLTE chunk (written before the image data). */
  palette?: number;
  /** A PLTE chunk of exactly this many bytes, whole entries or not (written before the image data). */
  paletteBytes?: number;
  /** zlib compression level; 0 writes stored blocks. */
  level?: number;
  /** Lengths of the IDAT chunks the zlib stream (and `trailing`) is split into, the last taking the rest. */
  idatSplits?: number[];
  /** Bytes written after the zlib stream's Adler-32, in the IDAT data. */
  trailing?: number[];
  /** Changes the zlib stream (each chunk's CRC is still correct). */
  damage?: (zlib: Uint8Array) => Uint8Array;
  /** Chunks written just before IEND. */
  extra?: Uint8Array[];
}

/**
 * A PNG of any colour type, bit depth and interlace: patterned pixel bytes (palette indices below the
 * palette's size), each row filtered with each filter type in turn, as an encoder filters them, so a
 * decoder unfilters them back to exactly those pixels.
 */
function pngOf(spec: PngSpec): Uint8Array {
  const bitsPerPixel = CHANNELS[spec.colourType]! * spec.bitDepth;
  const step = Math.max(1, bitsPerPixel / 8);
  const passes = spec.interlaced
    ? ADAM7.map(([x, y, stepX, stepY]) => [Math.ceil((spec.width - x) / stepX), Math.ceil((spec.height - y) / stepY)] as const)
      .filter(([columns, rows]) => columns > 0 && rows > 0)
    : [[spec.width, spec.height] as const];
  const rows: number[] = [];
  let row = 0;
  for (const [columns, count] of passes) {
    const length = Math.ceil(columns * bitsPerPixel / 8);
    // Each pass starts with a prior row of zeros (PNG section 9.2).
    let prior = new Uint8Array(length);
    for (let y = 0; y < count; y += 1, row += 1) {
      const pixels = Uint8Array.from({ length }, (_, x) => spec.colourType === 3 ? (x + row) % 2 : (x * 37 + row * 11) & 0xff);
      rows.push(row % 5, ...filterRow(row % 5, pixels, prior, step));
      prior = pixels;
    }
  }
  let zlib: Uint8Array = Uint8Array.from(deflateSync(Uint8Array.from(rows), { level: spec.level ?? 6 }));
  if (spec.damage) zlib = spec.damage(zlib);
  const data = concat([zlib, spec.trailing ?? []]);
  const idats: Uint8Array[] = [];
  let at = 0;
  for (const length of spec.idatSplits ?? []) {
    idats.push(pngChunk("IDAT", data.subarray(at, at + length)));
    at += length;
  }
  idats.push(pngChunk("IDAT", data.subarray(at)));
  return concat([
    [137, 80, 78, 71, 13, 10, 26, 10],
    pngChunk("IHDR", [...u32(spec.width), ...u32(spec.height), spec.bitDepth, spec.colourType, 0, 0, spec.interlaced ? 1 : 0]),
    ...(spec.palette ? [pngChunk("PLTE", Array.from({ length: 3 * spec.palette }, (_, index) => (index * 53) & 0xff))] : []),
    ...(spec.paletteBytes !== undefined ? [pngChunk("PLTE", Array.from({ length: spec.paletteBytes }, (_, index) => (index * 53) & 0xff))] : []),
    ...idats,
    ...(spec.extra ?? []),
    pngChunk("IEND", [])
  ]);
}

/** A row's bytes filtered with `type` (0 None to 4 Paeth), `step` bytes a pixel (at least 1). */
function filterRow(type: number, pixels: Uint8Array, prior: Uint8Array, step: number): number[] {
  return Array.from(pixels, (value, x) => {
    const left = x >= step ? pixels[x - step]! : 0;
    const up = prior[x]!;
    const upLeft = x >= step ? prior[x - step]! : 0;
    const predicted = type === 0 ? 0 : type === 1 ? left : type === 2 ? up : type === 3 ? (left + up) >> 1 : paeth(left, up, upLeft);
    return (value - predicted) & 0xff;
  });
}

function paeth(left: number, up: number, upLeft: number): number {
  const estimate = left + up - upLeft;
  const toLeft = Math.abs(estimate - left);
  const toUp = Math.abs(estimate - up);
  const toUpLeft = Math.abs(estimate - upLeft);
  return toLeft <= toUp && toLeft <= toUpLeft ? left : toUp <= toUpLeft ? up : upLeft;
}

/** `bytes` with the byte at `index` changed (its lowest bit flipped). */
const flip = (bytes: Uint8Array, index: number) => Uint8Array.from(bytes, (byte, at) => at === index ? byte ^ 1 : byte);

/** Where the NLEN of each stored block of a zlib stream of nothing but stored blocks (level 0) is. */
function storedBlockNlenOffsets(zlib: Uint8Array): number[] {
  const offsets: number[] = [];
  for (let at = 2; ;) {
    // Each block's three header bits take its first byte; LEN and NLEN follow on the byte boundary.
    expect(zlib[at]! & 6, "a stored block").toBe(0);
    offsets.push(at + 3);
    const length = zlib[at + 1]! | (zlib[at + 2]! << 8);
    if (zlib[at]! & 1) return offsets;
    at += 5 + length;
  }
}

const shown = (attribute: "PNG" | "JPEG", bytes: Uint8Array) => readEmbeddedPicture({ BoundingBox: "0 0 20 10", [attribute]: hexUpper(bytes) });
const reasonOf = (attribute: "PNG" | "JPEG", bytes: Uint8Array) => {
  const result = shown(attribute, bytes);
  return result && "reason" in result ? result.reason : undefined;
};

describe("PNG image data checks accept every valid layout", () => {
  const valid: Array<[string, PngSpec]> = [
    ["Adam7-interlaced RGB", { width: 13, height: 11, colourType: 2, bitDepth: 8, interlaced: true }],
    ["Adam7-interlaced, so small some passes are empty", { width: 3, height: 2, colourType: 6, bitDepth: 8, interlaced: true }],
    ["Adam7-interlaced 2-bit grey", { width: 9, height: 9, colourType: 0, bitDepth: 2, interlaced: true }],
    ["16-bit RGB", { width: 7, height: 5, colourType: 2, bitDepth: 16 }],
    ["16-bit grey and alpha", { width: 7, height: 5, colourType: 4, bitDepth: 16 }],
    ["16-bit RGBA, interlaced", { width: 10, height: 6, colourType: 6, bitDepth: 16, interlaced: true }],
    ["8-bit palette with PLTE", { width: 6, height: 4, colourType: 3, bitDepth: 8, palette: 2 }],
    ["4-bit palette with PLTE", { width: 7, height: 4, colourType: 3, bitDepth: 4, palette: 2 }],
    ["1-bit palette with PLTE, interlaced", { width: 11, height: 7, colourType: 3, bitDepth: 1, palette: 2, interlaced: true }],
    ["1-bit grey", { width: 13, height: 3, colourType: 0, bitDepth: 1 }],
    ["2-bit grey", { width: 13, height: 3, colourType: 0, bitDepth: 2 }],
    ["4-bit grey", { width: 13, height: 3, colourType: 0, bitDepth: 4 }],
    ["image data in many IDAT chunks, the first holding one byte of the zlib header", { width: 40, height: 30, colourType: 2, bitDepth: 8, idatSplits: [1, 1, 7, 0, 100] }],
    ["stored (uncompressed) deflate blocks over several IDAT chunks", { width: 300, height: 200, colourType: 2, bitDepth: 8, level: 0, idatSplits: [2, 70_000, 5] }],
    ["bytes after the zlib stream (libpng reads past them)", { width: 8, height: 8, colourType: 2, bitDepth: 8, trailing: [1, 2, 3, 4, 5, 6, 7] }],
    ["many kilobytes after the zlib stream, over later IDAT chunks", { width: 8, height: 8, colourType: 2, bitDepth: 8, idatSplits: [60, 100_000], trailing: Array(300_000).fill(9) }],
    ["an unknown ancillary chunk (lower-case first letter)", { width: 4, height: 4, colourType: 2, bitDepth: 8, extra: [pngChunk("prVt", [1, 2, 3])] }],
    ["a 4-bit palette of all 16 entries", { width: 7, height: 4, colourType: 3, bitDepth: 4, palette: 16 }],
    ["a 1-bit palette of both its 2 entries", { width: 7, height: 4, colourType: 3, bitDepth: 1, palette: 2 }],
    ["an 8-bit palette of 256 entries", { width: 7, height: 4, colourType: 3, bitDepth: 8, palette: 256 }],
    ["a truecolour PNG with a suggested palette", { width: 7, height: 4, colourType: 2, bitDepth: 8, palette: 5 }],
    ["a truecolour PNG with alpha and a suggested palette of 256 entries", { width: 7, height: 4, colourType: 6, bitDepth: 16, palette: 256 }],
    ["image data in one IDAT chunk per byte", { width: 40, height: 30, colourType: 2, bitDepth: 8, idatSplits: Array(400).fill(1) }],
    ["stored blocks in one IDAT chunk per byte", { width: 30, height: 10, colourType: 2, bitDepth: 8, level: 0, idatSplits: Array(1000).fill(1) }]
  ];

  it.each(valid)("%s", (_name, spec) => {
    const bytes = pngOf(spec);
    expect(pngImageDataReason(bytes)).toBeUndefined();
    expect(shown("PNG", bytes)).toHaveProperty("picture");
  });

  it("splits the Adler-32 itself across IDAT chunks", () => {
    const whole = pngOf({ width: 8, height: 8, colourType: 2, bitDepth: 8 });
    const zlibLength = whole.length - 8 - 25 - 12 - 12;
    const bytes = pngOf({ width: 8, height: 8, colourType: 2, bitDepth: 8, idatSplits: [zlibLength - 2] });
    expect(pngImageDataReason(bytes)).toBeUndefined();
  });
});

describe("PNG image data checks refuse what a decoder cannot draw whole", () => {
  const base = { width: 8, height: 8, colourType: 2, bitDepth: 8 };
  const refused: Array<[string, PngSpec, RegExp]> = [
    ["an unknown critical chunk (upper-case first letter)", { ...base, extra: [pngChunk("CHRM", [1, 2, 3])] },
      /^its CHRM chunk is critical \(its type starts with an upper-case letter\) and PNG does not define it$/],
    ["a chunk type that is not four letters", { ...base, extra: [pngChunk("a1b2", [1])] }, /^a chunk's type is not four ASCII letters$/],
    ["a zlib stream that ends without its Adler-32", { ...base, damage: zlib => zlib.subarray(0, zlib.length - 4) },
      /^its image data is cut short \(its zlib stream has no Adler-32 checksum\)$/],
    ["a zlib stream whose Adler-32 is cut to two bytes", { ...base, damage: zlib => zlib.subarray(0, zlib.length - 2) },
      /^its image data is cut short \(its zlib stream has no Adler-32 checksum\)$/],
    ["a wrong Adler-32 followed by more bytes (the last four bytes are not read as the checksum)",
      { ...base, damage: zlib => Uint8Array.from(zlib.map((byte, index) => index === zlib.length - 1 ? byte ^ 1 : byte)), trailing: [0, 0, 0, 0] },
      /^its image data is damaged \(its Adler-32 checksum does not match\)$/],
    ["a deflate stream cut before its final block ends", { ...base, level: 0, damage: zlib => zlib.subarray(0, 40) }, /^its image data is damaged \(/],
    ["a zlib header asking for a preset dictionary", { ...base, damage: zlib => Uint8Array.from([0x78, 0xbb, ...zlib.subarray(2)]) },
      /^its image data is damaged \(it does not start with a zlib header PNG allows\)$/],
    ["a zlib header of another compression method", { ...base, damage: zlib => Uint8Array.from([0x79, zlib[1]!, ...zlib.subarray(2)]) },
      /^its image data is damaged \(it does not start with a zlib header PNG allows\)$/],
    ["a palette of more entries than 1-bit pixels can index", { width: 7, height: 4, colourType: 3, bitDepth: 1, palette: 3 },
      /^its PLTE chunk has 3 entries, more than its 1-bit pixels can index \(2\)$/],
    ["a palette of more entries than 4-bit pixels can index", { width: 7, height: 4, colourType: 3, bitDepth: 4, palette: 17 },
      /^its PLTE chunk has 17 entries, more than its 4-bit pixels can index \(16\)$/],
    ["a palette in a greyscale PNG", { width: 7, height: 4, colourType: 0, bitDepth: 8, palette: 2 },
      /^its PLTE chunk is in a greyscale PNG \(colour type 0\), which has no palette$/],
    ["a palette in a greyscale PNG with alpha", { width: 7, height: 4, colourType: 4, bitDepth: 8, palette: 2 },
      /^its PLTE chunk is in a greyscale PNG \(colour type 4\), which has no palette$/],
    ["a truecolour PNG's palette that is not whole entries", { width: 7, height: 4, colourType: 2, bitDepth: 8, paletteBytes: 7 },
      /^its PLTE chunk is not a whole palette$/],
    ["a truecolour PNG's palette of more than 256 entries", { width: 7, height: 4, colourType: 6, bitDepth: 8, paletteBytes: 3 * 257 },
      /^its PLTE chunk is not a whole palette$/],
    ["an empty palette", { width: 7, height: 4, colourType: 2, bitDepth: 8, paletteBytes: 0 }, /^its PLTE chunk is not a whole palette$/],
    ["a stored block whose NLEN is not the complement of its LEN", { ...base, level: 0, damage: zlib => flip(zlib, 5) },
      /^its image data is damaged \(its deflate data has a stored block's length and its check \(NLEN\) do not match\)$/],
    // 300 x 200 RGB is 180,200 bytes, in several stored blocks; the second one's NLEN is damaged.
    ["a later stored block whose NLEN is not the complement of its LEN", { width: 300, height: 200, colourType: 2, bitDepth: 8, level: 0,
      damage: zlib => flip(zlib, storedBlockNlenOffsets(zlib)[1]!) },
    /^its image data is damaged \(its deflate data has a stored block's length and its check \(NLEN\) do not match\)$/]
  ];

  it.each(refused)("%s", (_name, spec, reason) => {
    const bytes = pngOf(spec);
    expect(pngImageDataReason(bytes)).toMatch(reason);
    expect(reasonOf("PNG", bytes)).toBe(`its PNG data cannot be shown (${pngImageDataReason(bytes)})`);
  });

  it("a deflate stream whose blocks hold every row but none of which is the final block", () => {
    // One stored block, BFINAL clear, holding all the rows, and then nothing: no final block, no Adler-32.
    const notFinal = (zlib: Uint8Array) => {
      const rows = inflateSync(zlib);
      return Uint8Array.from([0x78, 0x01, 0x00, rows.length & 255, rows.length >> 8, ~rows.length & 255, ~rows.length >> 8 & 255, ...rows]);
    };
    expect(pngImageDataReason(pngOf({ ...base, damage: notFinal }))).toBe("its image data is cut short (its deflate stream has no final block)");
  });

  it("finds the Adler-32 where the stream ends, so trailing bytes that happen to end in the right checksum do not hide a wrong one", () => {
    const good = pngOf(base);
    const zlibEnd = good.length - 12 - 4;
    const adler = [...good.subarray(zlibEnd - 4, zlibEnd)];
    const bytes = pngOf({ ...base, damage: zlib => Uint8Array.from(zlib.map((byte, index) => index === zlib.length - 2 ? byte ^ 1 : byte)), trailing: adler });
    expect(pngImageDataReason(bytes)).toBe("its image data is damaged (its Adler-32 checksum does not match)");
  });
});

// A real JPEG written by a camera-style encoder (libjpeg through Pillow 10.1): 24 x 16 RGB, 4:2:0,
// progressive, standard tables.
const PROGRESSIVE_JPEG = Buffer.from(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAUDBAQEAwUEBAQFBQUGBwwIBwcHBw8LCwkMEQ8SEhEPERETFhwXExQaFRERGCEYGh0dHx8fExciJCIeJBweHx7/2wBDAQUFBQcGBw4ICA4eFBEUHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh7/wgARCAAQABgDASIAAhEBAxEB/8QAFwAAAwEAAAAAAAAAAAAAAAAAAAUGB//EABYBAQEBAAAAAAAAAAAAAAAAAAQCBv/aAAwDAQACEAMQAAABz5xSuaBMl6M2X//EABgQAAMBAQAAAAAAAAAAAAAAAAADBAER/9oACAEBAAEFAlSCpBUgqQVILl5n/8QAGREAAwADAAAAAAAAAAAAAAAAAAEFAgRh/9oACAEDAQE/AZ9npr128D//xAAaEQACAgMAAAAAAAAAAAAAAAABAwACBSFx/9oACAECAQE/AUtlsghOmXA6Z//EABcQAQEBAQAAAAAAAAAAAAAAAAAxARH/2gAIAQEABj8CiIiO6//EABcQAAMBAAAAAAAAAAAAAAAAAAABESD/2gAIAQEAAT8hzJJFQIkf/9oADAMBAAIAAwAAABBnP//EABcRAAMBAAAAAAAAAAAAAAAAAAABETH/2gAIAQMBAT8QwCBHT//EABgRAQEBAQEAAAAAAAAAAAAAAAERACGB/9oACAECAQE/ENyX72AM9d//xAAYEAADAQEAAAAAAAAAAAAAAAAAATHBEf/aAAgBAQABPxCWSWSWSWSWThih1to//9k=",
  "base64");
/** A real baseline JPEG (the drop path's fixture). */
const BASELINE_JPEG = readFileSync(new URL("../../../apps/desktop/src/imageDrop/fixtures/quadrants-64x32.jpg", import.meta.url));

const zeros = (count: number) => Array.from({ length: count }, () => 0);
/** A Huffman table segment's body for one table: class and id, the 16 counts, then the values. */
const huffman = (classAndId: number, counts: readonly number[], values: readonly number[]) => [classAndId, ...counts, ...zeros(16 - counts.length), ...values];
const GOOD_DHT = segment(0xc4, [...huffman(0x00, [0, 1], [0]), ...huffman(0x10, [0, 1], [0])]);
/** A synthetic 3 x 2 JPEG (nothing here decodes it) with the given segments before its scan, and scan data. */
const jpegWith = (before: number[][], scan: readonly number[]) => Uint8Array.from([0xff, 0xd8, ...JFIF, ...DQT, ...SOF0, ...before.flat(), ...SOS, ...scan, ...EOI]);
/** One MCU of a three-component 8 x 8 frame coded with `GOOD_DHT`: three blocks of 00 (DC 0) 00 (EOB), padded. */
const MINIMAL_MCU = [0x00, 0x0f];
/** A valid 24 x 8 baseline JPEG of three MCUs with a restart marker after each but the last. */
const RESTART_JPEG = Uint8Array.from([0xff, 0xd8, ...JFIF, ...DQT, ...segment(0xc0, [8, 0, 8, 0, 24, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0]),
  ...GOOD_DHT, ...segment(0xdd, [0, 1]), ...SOS, ...MINIMAL_MCU, 0xff, 0xd0, ...MINIMAL_MCU, 0xff, 0xd1, ...MINIMAL_MCU, ...EOI]);
const checksOf = (bytes: Uint8Array) => {
  const read = readKeepableJpegSource(bytes);
  expect(read, "the release reader accepts its structure").toBeDefined();
  return jpegTablesReason(bytes, read!.segments) ?? jpegFirstScanReason(bytes, read!.segments);
};

describe("JPEG checks accept valid files", () => {
  it("a real progressive JPEG and a real baseline JPEG", () => {
    for (const bytes of [PROGRESSIVE_JPEG, BASELINE_JPEG]) {
      expect(checksOf(bytes)).toBeUndefined();
      expect(shown("JPEG", bytes)).toHaveProperty("picture");
    }
  });

  it("a minimal valid JPEG: 3 x 2, three components, one MCU of three blocks in 12 bits (2 bytes)", () => {
    // Each block is a DC difference of 0 (code 00) and an end of block (code 00): a uniform grey picture
    // any decoder reads. The last byte is padded with one bits.
    const bytes = jpegWith([GOOD_DHT], MINIMAL_MCU);
    expect(checksOf(bytes)).toBeUndefined();
    expect(shown("JPEG", bytes)).toHaveProperty("picture");
  });

  it("restart markers: a DRI segment and RSTn markers in order through the scan data", () => {
    // 24 x 8: three MCUs, a restart interval of one MCU, so RST0 and RST1 between them.
    expect(checksOf(RESTART_JPEG)).toBeUndefined();
    expect(shown("JPEG", RESTART_JPEG)).toHaveProperty("picture");
  });

  it("a Huffman table that fills its lengths up to, not including, the all-ones code; and 1-bit codes", () => {
    // One 1-bit code (0), then codes 10 and 110: 111 is left unused.
    const bytes = jpegWith([segment(0xc4, [...huffman(0x00, [1, 1, 1], [0, 1, 2]), ...huffman(0x10, [1, 1, 1], [0, 1, 0x11])])], [0x12, 0x34]);
    expect(checksOf(bytes)).toBeUndefined();
  });
});

describe("JPEG checks refuse tables a decoder cannot build and a first scan too short for its blocks", () => {
  const refused: Array<[string, Uint8Array, string]> = [
    ["two 1-bit codes (the second is the all-ones code)", jpegWith([segment(0xc4, [...huffman(0x00, [2], [0, 1]), ...huffman(0x10, [0, 1], [0])])], [1, 2]),
      "its Huffman DC table 0 has more codes than its code lengths hold"],
    ["codes filling every 2-bit code after a 1-bit one (11 is all ones)", jpegWith([segment(0xc4, [...huffman(0x00, [0, 1], [0]), ...huffman(0x10, [1, 2], [0, 1, 2])])], [1, 2]),
      "its Huffman AC table 0 has more codes than its code lengths hold"],
    ["more codes than the lengths hold (Kraft sum above 1)", jpegWith([segment(0xc4, [...huffman(0x00, [0, 5], [0, 1, 2, 3, 4]), ...huffman(0x10, [0, 1], [0])])], [1, 2]),
      "its Huffman DC table 0 has more codes than its code lengths hold"],
    ["a DC value above 15 in a baseline frame", jpegWith([segment(0xc4, [...huffman(0x00, [0, 1], [16]), ...huffman(0x10, [0, 1], [0])])], [1, 2]),
      "its Huffman DC table 0 has a value above 15"],
    ["a DC value above 16", jpegWith([segment(0xc4, [...huffman(0x00, [0, 1], [17]), ...huffman(0x10, [0, 1], [0])])], [1, 2]),
      "its Huffman DC table 0 has a value above 16"]
  ];

  it.each(refused)("%s", (_name, bytes, reason) => {
    expect(checksOf(bytes)).toBe(reason);
    expect(reasonOf("JPEG", bytes)).toBe(`its JPEG data cannot be shown (${reason})`);
  });

  it("a first scan with no data, or fewer bytes than its blocks take at the least", () => {
    expect(checksOf(jpegWith([GOOD_DHT], []))).toBe("its first scan holds no image data");
    // 64 x 64, three components, no subsampling: 3 x 64 blocks, each at least a 2-bit DC code and a 2-bit
    // AC code (GOOD_DHT's shortest, with no extra bits): 768 bits, 96 bytes.
    const sof = segment(0xc0, [8, 0, 64, 0, 64, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0]);
    const large = (scan: readonly number[], dht = GOOD_DHT) => Uint8Array.from([0xff, 0xd8, ...JFIF, ...DQT, ...sof, ...dht, ...SOS, ...scan, ...EOI]);
    expect(checksOf(large(Array(95).fill(0x55)))).toBe("its first scan holds 95 bytes of image data, fewer than the 96 its blocks take at the least, so it has been cut short");
    expect(reasonOf("JPEG", large(Array(95).fill(0x55)))).toMatch(/^its JPEG data cannot be shown \(its first scan holds 95 bytes/);
    expect(checksOf(large(Array(96).fill(0x55)))).toBeUndefined();
    // Restart markers are not data; a stuffed 0xFF00 is one byte.
    expect(checksOf(large([...Array(94).fill(0x55), 0xff, 0xd0]))).toMatch(/holds 94 bytes/);
    expect(checksOf(large([...Array(95).fill(0x55), 0xff, 0x00]))).toBeUndefined();
    // A code's extra bits count: a DC table whose only code (2 bits) has value 3 takes 5 bits a block,
    // with the 2-bit AC code 7 bits: 192 x 7 = 1344 bits, 168 bytes.
    const extraBits = segment(0xc4, [...huffman(0x00, [0, 1], [3]), ...huffman(0x10, [0, 1], [0])]);
    expect(checksOf(large(Array(167).fill(0x55), extraBits))).toMatch(/holds 167 bytes of image data, fewer than the 168/);
    expect(checksOf(large(Array(168).fill(0x55), extraBits))).toBeUndefined();
    // The tables in force when the scan starts: one redefined before it counts as redefined.
    const redefined = [...GOOD_DHT, ...segment(0xc4, [...huffman(0x00, [1], [0]), ...huffman(0x10, [1], [0])])];
    expect(checksOf(large(Array(48).fill(0x55), redefined))).toBeUndefined();
    expect(checksOf(large(Array(47).fill(0x55), redefined))).toMatch(/fewer than the 48/);
    // A progressive first scan (DC only) takes a DC code a block: 192 x 2 bits, 48 bytes.
    const progressiveSof = segment(0xc2, [8, 0, 64, 0, 64, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0]);
    const dcScan = segment(0xda, [3, 1, 0, 2, 0, 3, 0, 0, 0, 0]);
    const progressive = (scan: readonly number[]) => Uint8Array.from([0xff, 0xd8, ...JFIF, ...DQT, ...progressiveSof, ...GOOD_DHT, ...dcScan, ...scan, ...EOI]);
    expect(checksOf(progressive(Array(47).fill(0x55)))).toMatch(/holds 47 bytes of image data, fewer than the 48/);
    expect(checksOf(progressive(Array(48).fill(0x55)))).toBeUndefined();
  });

  it("three blocks in one byte of entropy data: refused (each block takes at least 4 bits with these tables)", () => {
    // One bit a code would allow 6 bits, one byte; the tables' shortest codes take 12 bits, two bytes.
    expect(checksOf(jpegWith([GOOD_DHT], [0x00]))).toBe(
      "its first scan holds 1 byte of image data, fewer than the 2 its blocks take at the least, so it has been cut short");
    expect(checksOf(jpegWith([GOOD_DHT], MINIMAL_MCU))).toBeUndefined();
  });

  it("a progressive scan codes the DC coefficients alone, or one component's AC band", () => {
    const sof = segment(0xc2, [8, 0, 8, 0, 8, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0]);
    const progressive = (...scans: number[][]) =>
      Uint8Array.from([0xff, 0xd8, ...JFIF, ...DQT, ...sof, ...GOOD_DHT, ...scans.flatMap(scan => [...scan, 0x55, 0x55, 0x55])].concat(EOI));
    const dcScan = segment(0xda, [3, 1, 0, 2, 0, 3, 0, 0, 0, 0]);
    const acScan = (id: number) => segment(0xda, [1, id, 0, 1, 63, 0]);
    expect(checksOf(progressive(dcScan, acScan(1), acScan(2), acScan(3)))).toBeUndefined();
    // A DC scan (Ss 0) that runs into the AC coefficients (Se 63).
    expect(checksOf(progressive(segment(0xda, [3, 1, 0, 2, 0, 3, 0, 0, 63, 0])))).toBe("its progressive scan codes DC and AC coefficients together");
    // An AC scan (Ss 1) of all three components.
    const interleavedAc = segment(0xda, [3, 1, 0, 2, 0, 3, 0, 1, 63, 0]);
    expect(checksOf(progressive(dcScan, interleavedAc))).toBe("its progressive AC scan has 3 components, not one");
    expect(reasonOf("JPEG", progressive(dcScan, interleavedAc))).toBe("its JPEG data cannot be shown (its progressive AC scan has 3 components, not one)");
  });

  it("a lossless frame (SOF3) may use DC value 16, and is then refused as a frame ChemDraft does not keep", () => {
    const lossless = Uint8Array.from([0xff, 0xd8, ...JFIF, ...segment(0xc3, [8, 0, 2, 0, 3, 1, 1, 0x11, 0]),
      ...segment(0xc4, huffman(0x00, [0, 1], [16])), ...segment(0xda, [1, 1, 0x00, 1, 0, 0]), 0x12, 0x34, ...EOI]);
    expect(checksOf(lossless)).toBeUndefined();
    expect(reasonOf("JPEG", lossless)).toMatch(/it is not an 8-bit greyscale or colour baseline or progressive JPEG/);
  });
});

describe("a PNG whose image data is split into more IDAT chunks than ChemDraft reads", () => {
  /** A small PNG whose image data (its zlib stream, then filler bytes) is split into `chunks` IDAT chunks of one byte, the last taking the rest. */
  const splitInto = (chunks: number) => pngOf({ width: 8, height: 8, colourType: 2, bitDepth: 8, idatSplits: Array(chunks - 1).fill(1), trailing: Array(chunks).fill(9) });
  const limitReason = "it is split into more than 65,536 parts (IDAT chunks), the most ChemDraft reads in a PNG";

  afterEach(() => { vi.restoreAllMocks(); });

  it("the limit is 65,536 chunks", () => {
    expect(MAX_PNG_IDAT_CHUNKS).toBe(65536);
  });

  it("70,000 one-byte IDAT chunks: refused, naming the limit, with at most the limit's views kept and nothing joined", () => {
    const bytes = splitInto(70_000);
    const original = Uint8Array.prototype.subarray;
    let dataViews = 0;
    vi.spyOn(Uint8Array.prototype, "subarray").mockImplementation(function (this: Uint8Array, start?: number, end?: number) {
      const view = original.call(this, start, end);
      // One-byte views of the file are the IDAT data kept for joining (chunk types and CRC ranges are 4 bytes or more).
      if (this === bytes && view.length === 1) dataViews += 1;
      return view;
    });
    const originalSet = Uint8Array.prototype.set;
    let joinedBytes = 0;
    vi.spyOn(Uint8Array.prototype, "set").mockImplementation(function (this: Uint8Array, array: ArrayLike<number>, offset?: number) {
      joinedBytes += array.length;
      originalSet.call(this, array, offset);
    });
    const reason = pngImageDataReason(bytes);
    vi.restoreAllMocks();
    expect(reason).toBe(limitReason);
    expect(dataViews).toBeLessThanOrEqual(MAX_PNG_IDAT_CHUNKS);
    expect(joinedBytes).toBe(0);
    expect(reasonOf("PNG", bytes)).toBe(`its PNG data cannot be shown (${limitReason})`);
  });

  it("exactly 65,536 IDAT chunks are still shown, and one more is refused", () => {
    expect(pngImageDataReason(splitInto(MAX_PNG_IDAT_CHUNKS))).toBeUndefined();
    expect(pngImageDataReason(splitInto(MAX_PNG_IDAT_CHUNKS + 1))).toBe(limitReason);
  });

  it("1,000 IDAT chunks are shown", () => {
    const bytes = splitInto(1000);
    expect(pngImageDataReason(bytes)).toBeUndefined();
    expect(shown("PNG", bytes)).toHaveProperty("picture");
  });

  it("in a document, the picture stays release's placeholder: the same pages, warnings and exports, one warning added", () => {
    // Release never read inside the PNG data: what it made of a damaged PNG it makes of this one, its hex text in place of the other.
    const fixture = JSON.parse(readFileSync(new URL("./testSupport/embeddedPictureRelease.json", import.meta.url), "utf8")) as ReleaseFixture;
    const entry = fixture.cases.find(found => found.name === "not shown: PNG with a bad IDAT CRC")!;
    const releaseText = /PNG="([0-9A-F]+)"/.exec(entry.source)![1]!;
    const text = hexUpper(splitInto(70_000));
    const api = { openChemDraftPayload, importCdx, exportDocumentToCdxml, exportDocumentToCdx, readCdx, writeCdx, CDX_NATIVE_ENVELOPE_ATTRIBUTE } as never;
    const now = resultOf(api, { ...entry, source: entry.source.replace(releaseText, text) });
    const release = entry.result;
    expect(now.pages).toBe(release.pages!.replace(releaseText, text));
    expect(now.cdxml).toBe(release.cdxml);
    expect(now.cdxmlVisible).toBe(release.cdxmlVisible);
    expect(now.cdx).toBe(release.cdx);
    expect(now.cdxVisible).toBe(release.cdxVisible);
    const added = now.warnings.filter(warning => !release.warnings.some(old => JSON.stringify(old) === JSON.stringify(warning)));
    expect(now.warnings.filter(warning => !added.includes(warning))).toEqual(release.warnings);
    expect(added).toEqual([expect.objectContaining({
      code: "cdxml.embedded_picture_not_shown",
      message: `CDXML embedded object 70 is kept as a placeholder box: its PNG data cannot be shown (${limitReason}).`
    })]);
    // Its saves keep the text as the file held it: each reopens to the same placeholder.
    const document = openChemDraftPayload(entry.source.replace(releaseText, text)).document!;
    for (const reopened of [
      openChemDraftPayload(exportDocumentToCdxml(document).contents),
      importCdx(exportDocumentToCdx(document, { embedNativePayload: true }).bytes)
    ]) {
      expect(reopened.source).toBe("native-payload");
      expect(JSON.stringify(reopened.document!.pages)).toBe(JSON.stringify(document.pages));
    }
  });
});
