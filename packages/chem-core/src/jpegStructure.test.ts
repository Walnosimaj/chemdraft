import { describe, expect, it } from "vitest";
import { MAX_JPEG_SEGMENTS, jpegHasTooManySegments, readJpegStructure, readKeepableJpeg, readKeepableJpegSource } from "./jpegStructure";

const segment = (marker: number, payload: readonly number[]) => [0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 0xff, ...payload];
const ascii = (text: string) => Array.from(text, character => character.charCodeAt(0));
const JFIF = segment(0xe0, [...ascii("JFIF\0"), 1, 1, 0, 0, 0x48, 0, 0x48, 0, 0]);
const DQT = segment(0xdb, [0x00, ...Array.from({ length: 64 }, () => 1)]);
const SOF2 = segment(0xc2, [8, 0, 2, 0, 3, 1, 1, 0x11, 0]);
const DHT = segment(0xc4, [0x00, 0, 1, ...Array.from({ length: 14 }, () => 0), 0]);
const COMMENT = segment(0xfe, ascii("note"));
const MAKER = segment(0xe5, ascii("maker"));
const SOS_DC = segment(0xda, [1, 1, 0x00, 0, 0, 0]);
const SOS_AC = segment(0xda, [1, 1, 0x00, 1, 63, 0]);

/** A progressive JPEG with removed segments before the first scan and between scans, and bytes after EOI. */
const SOURCE = Uint8Array.from([0xff, 0xd8, ...JFIF, ...COMMENT, ...MAKER, ...DQT, ...SOF2, ...DHT, ...SOS_DC, 0x12, 0x34,
  ...COMMENT, ...SOS_AC, 0x56, 0x78, 0xff, 0xd9, 1, 2, 3]);

function splice(kept: Uint8Array, removed: ReadonlyArray<[number, number]>, source: Uint8Array): Uint8Array {
  const out: number[] = [];
  let from = 0;
  let written = 0;
  for (const [start, end] of removed) {
    out.push(...kept.subarray(from, from + start - written), ...source.subarray(start, end));
    from += start - written;
    written = end;
  }
  out.push(...kept.subarray(from));
  return Uint8Array.from(out);
}

describe("readKeepableJpegSource", () => {
  it("keeps exactly what readKeepableJpeg keeps, and its removed ranges put the file back together", () => {
    const read = readKeepableJpegSource(SOURCE)!;
    expect(read.jpeg).toEqual(readKeepableJpeg(SOURCE));
    expect(readJpegStructure(SOURCE)).toEqual({ ...readKeepableJpeg(SOURCE), complete: true });
    // The comment and maker note before the first scan (one run), the comment between scans, and what follows EOI.
    expect(read.removed).toHaveLength(3);
    expect(read.removed[2]).toEqual([SOURCE.length - 3, SOURCE.length]);
    expect(Buffer.from(splice(read.jpeg.bytes, read.removed, SOURCE)).equals(Buffer.from(SOURCE))).toBe(true);
  });

  it("lists every segment it walked, in order, by payload", () => {
    const read = readKeepableJpegSource(SOURCE)!;
    expect(read.segments.map(entry => entry.marker)).toEqual([0xe0, 0xfe, 0xe5, 0xdb, 0xc2, 0xc4, 0xda, 0xfe, 0xda]);
    const dqt = read.segments[3]!;
    expect(Array.from(SOURCE.subarray(dqt.start, dqt.end))).toEqual(DQT.slice(4));
  });

  it("is undefined exactly where readKeepableJpeg is", () => {
    for (const bytes of [SOURCE.subarray(0, SOURCE.length - 6), SOURCE.subarray(0, 40), Uint8Array.from([0xff, 0xd8, 0xff, 0xd9])]) {
      expect(readKeepableJpeg(bytes)).toBeUndefined();
      expect(readKeepableJpegSource(bytes)).toBeUndefined();
    }
  });
});

describe("DRI segments", () => {
  const withDri = (payload: readonly number[], betweenScans: boolean) => Uint8Array.from(betweenScans
    ? [0xff, 0xd8, ...JFIF, ...DQT, ...SOF2, ...DHT, ...SOS_DC, 0x12, 0x34, ...segment(0xdd, payload), ...SOS_AC, 0x56, 0x78, 0xff, 0xd9]
    : [0xff, 0xd8, ...JFIF, ...DQT, ...SOF2, ...DHT, ...segment(0xdd, payload), ...SOS_DC, 0x12, 0x34, ...SOS_AC, 0x56, 0x78, 0xff, 0xd9]);

  it.each([false, true])("a restart interval of exactly two bytes is kept; any other length is damage (between scans: %s)", (betweenScans) => {
    expect(readKeepableJpeg(withDri([0, 8], betweenScans))).toBeDefined();
    for (const payload of [[], [8], [0, 0, 8], [0, 8, 0, 0]]) {
      expect(readKeepableJpeg(withDri(payload, betweenScans)), JSON.stringify(payload)).toBeUndefined();
      expect(readKeepableJpegSource(withDri(payload, betweenScans))).toBeUndefined();
      // Before the first scan the structure itself is damaged; after it, the image data is not complete.
      expect(readJpegStructure(withDri(payload, betweenScans))?.complete ?? false).toBe(false);
      expect(jpegHasTooManySegments(withDri(payload, betweenScans))).toBe(false);
    }
  });
});

describe("jpegHasTooManySegments", () => {
  it("says whether reading stopped at MAX_JPEG_SEGMENTS, before the first scan or between scans", () => {
    // SOURCE walks nine segments; each comment added is one more.
    const withComments = (count: number, betweenScans: boolean) => {
      const comments = Array.from({ length: count }, () => COMMENT).flat();
      const scan = SOURCE.indexOf(0xda, SOURCE.indexOf(0xda) + 1) - 1;
      return betweenScans
        ? Uint8Array.from([...SOURCE.subarray(0, scan), ...comments, ...SOURCE.subarray(scan)])
        : Uint8Array.from([0xff, 0xd8, ...comments, ...SOURCE.subarray(2)]);
    };
    for (const betweenScans of [false, true]) {
      expect(readKeepableJpeg(withComments(MAX_JPEG_SEGMENTS - 9, betweenScans))).toBeDefined();
      expect(jpegHasTooManySegments(withComments(MAX_JPEG_SEGMENTS - 9, betweenScans))).toBe(false);
      expect(readKeepableJpeg(withComments(MAX_JPEG_SEGMENTS - 8, betweenScans))).toBeUndefined();
      expect(jpegHasTooManySegments(withComments(MAX_JPEG_SEGMENTS - 8, betweenScans))).toBe(true);
    }
    // Damage is not the limit.
    expect(jpegHasTooManySegments(SOURCE.subarray(0, 40))).toBe(false);
  });
});
