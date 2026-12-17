/**
 * The JPEG reader a kept JPEG goes through: the structure walk, the segments it removes and the EXIF
 * orientation it reads. Moved here unchanged from `apps/desktop/src/imageDrop/jpegPicture.ts` (which
 * re-exports it and documents the policy) so that the CDX/CDXML importer, which may not import app
 * code or export-engine, reads an embedded JPEG with exactly the reader a dropped JPEG goes through.
 *
 * A kept JPEG carries only what decoding and colour need. Of the application segments (APP0-APP15)
 * three are kept, each only with its own signature: APP0 starting "JFIF\0" (the JFIF header), APP2
 * starting "ICC_PROFILE\0" (the colour profile) and APP14 starting "Adobe" (the colour transform flag
 * a decoder needs to read YCCK or CMYK data). Every other application segment is removed, and so are
 * comment segments and anything after the end-of-image marker. Every other byte (the tables, the
 * frame, the scans and their entropy-coded data, restart markers, DRI and DNL) is kept byte for byte.
 * A DRI segment whose payload is not exactly the two-byte restart interval makes the file damaged,
 * wherever it appears: decoders refuse it.
 */

import type { JpegOrientation } from "./jpegPicture";

export interface KeepableJpeg {
  /**
   * The file without its removed segments (`isRemovedSegment`) and, when complete, without any bytes
   * after its EOI; the very array it came in when there was nothing to remove.
   */
  bytes: Uint8Array;
  /** From the first Exif segment, or 1 when there is none. */
  orientation: JpegOrientation;
  /** Whether any segment, or anything after EOI, was removed. */
  strippedMetadata: boolean;
}

/** A JPEG read up to its first scan, and whether its image data from there on is complete. */
export interface JpegStructure extends KeepableJpeg {
  /**
   * Whether every scan's entropy-coded data runs to a marker (restart markers in order), every
   * segment after it lies inside the file, and the file ends with EOI. A truncated file, or one whose
   * markers are damaged, fails this even when a lenient decoder draws something from it (grey or
   * smeared rows): its bytes must not be kept as they are. The entropy-coded data itself is not
   * decoded, so damage inside it that leaves the markers whole is not found here.
   */
  complete: boolean;
}

const SOI = 0xd8;
const EOI = 0xd9;
const SOS = 0xda;
const COM = 0xfe;
const APP0 = 0xe0;
const APP1 = 0xe1;
const APP2 = 0xe2;
const APP14 = 0xee;
const APP15 = 0xef;
const TEM = 0x01;
const DRI = 0xdd;
/** A DRI segment's length field: itself and the two-byte restart interval. */
const DRI_LENGTH = 4;
/** Start-of-frame markers, as `readJpegHeaderSize` reads them. */
const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

/**
 * The most marker segments (each one with a length: tables, frame, scan headers, application
 * segments, comments) a kept JPEG may hold before its first scan and between its scans together.
 * Cameras and editors write a few dozen, a progressive file with many scans and a colour profile
 * split across APP2 segments a few hundred at most. A file with more is not kept as it is: it takes
 * the PNG conversion route, like a damaged one, so a file made of nothing but tiny segments (an
 * empty comment is 4 bytes) is never walked segment by segment to its end.
 */
export const MAX_JPEG_SEGMENTS = 4096;

const EXIF_HEADER = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00];
const ORIENTATION_TAG = 0x0112;
const TIFF_SHORT = 3;

const ascii = (text: string) => Array.from(text, character => character.charCodeAt(0));
const JFIF_SIGNATURE = ascii("JFIF\0");
const ICC_SIGNATURE = ascii("ICC_PROFILE\0");
const ADOBE_SIGNATURE = ascii("Adobe");

const startsWith = (payload: Uint8Array, signature: readonly number[]) =>
  payload.length >= signature.length && signature.every((byte, index) => payload[index] === byte);

/**
 * Whether a segment is removed from a kept JPEG, from its marker and its payload (the bytes after its
 * length): every comment (COM) and every application segment (APP0-APP15) except the three a decoder
 * reads for the picture or its colour, each recognised by its signature: APP0 "JFIF\0", APP2
 * "ICC_PROFILE\0" and APP14 "Adobe". Any other segment (tables, frame, scan headers, DRI, DNL) is
 * image data and stays. The one rule for segments before the first scan and between scans.
 */
function isRemovedSegment(marker: number, payload: Uint8Array): boolean {
  if (marker === COM) return true;
  if (marker < APP0 || marker > APP15) return false;
  if (marker === APP0) return !startsWith(payload, JFIF_SIGNATURE);
  if (marker === APP2) return !startsWith(payload, ICC_SIGNATURE);
  if (marker === APP14) return !startsWith(payload, ADOBE_SIGNATURE);
  return true;
}

/**
 * The orientation tag of one APP1 segment's payload (after its length), or undefined when the
 * segment is not Exif or the tag is absent or out of range.
 */
function exifOrientation(payload: Uint8Array): JpegOrientation | undefined {
  if (payload.length < EXIF_HEADER.length + 8 || EXIF_HEADER.some((byte, index) => payload[index] !== byte)) return undefined;
  const tiff = payload.subarray(EXIF_HEADER.length);
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  const order = String.fromCharCode(tiff[0]!, tiff[1]!);
  if (order !== "II" && order !== "MM") return undefined;
  const little = order === "II";
  if (view.getUint16(2, little) !== 42) return undefined;
  const ifd = view.getUint32(4, little);
  if (ifd < 8 || ifd + 2 > tiff.length) return undefined;
  const count = view.getUint16(ifd, little);
  for (let index = 0; index < count; index += 1) {
    const entry = ifd + 2 + index * 12;
    if (entry + 12 > tiff.length) return undefined;
    if (view.getUint16(entry, little) !== ORIENTATION_TAG) continue;
    if (view.getUint16(entry + 2, little) !== TIFF_SHORT || view.getUint32(entry + 4, little) < 1) return undefined;
    const value = view.getUint16(entry + 8, little);
    return value >= 1 && value <= 8 ? value as JpegOrientation : undefined;
  }
  return undefined;
}

/**
 * The JPEG without its removed segments (`isRemovedSegment`), with its EXIF orientation, when it can
 * be kept as it is: its structure is complete up to the first scan (a frame header, then a scan) and
 * its image data is complete to the end-of-image marker (`JpegStructure.complete`), and it holds no more
 * than `MAX_JPEG_SEGMENTS` segments. Undefined otherwise: such a file
 * takes the PNG conversion route, where the webview's decoder says why it fails.
 */
export function readKeepableJpeg(bytes: Uint8Array): KeepableJpeg | undefined {
  const structure = readJpegStructure(bytes);
  return structure?.complete
    ? { bytes: structure.bytes, orientation: structure.orientation, strippedMetadata: structure.strippedMetadata }
    : undefined;
}

/**
 * The JPEG without its removed segments (`isRemovedSegment`: comments and every application segment
 * but JFIF, the ICC profile and Adobe's) and with its EXIF orientation, read from the first Exif APP1
 * before the first scan, when its structure is complete up to the first scan: a frame header, then a
 * scan. Undefined otherwise (a header without image data, a segment running past the end, more than
 * `MAX_JPEG_SEGMENTS` segments before the first scan and between scans together). From the
 * first scan on, the file is checked (`complete`), and only the removed segments between scans and
 * anything after EOI go: the entropy-coded data and every other segment stay byte for byte.
 */
export function readJpegStructure(bytes: Uint8Array): JpegStructure | undefined {
  const result = walkJpeg(bytes, new SegmentWalk());
  return typeof result === "object" ? result.structure : undefined;
}

/**
 * Whether reading the JPEG stopped because it holds more than `MAX_JPEG_SEGMENTS` segments: then
 * `readJpegStructure`, `readKeepableJpeg` and `readKeepableJpegSource` are undefined for that reason,
 * not because the file is damaged. Walks the file again, up to that many segments.
 */
export function jpegHasTooManySegments(bytes: Uint8Array): boolean {
  return walkJpeg(bytes, new SegmentWalk()) === TOO_MANY_SEGMENTS;
}

/**
 * The size in a JPEG's first start-of-frame segment: the size a decoder allocates for it. Only the
 * segments before the frame are walked (no scan, no entropy-coded data), and nothing is decoded.
 * Undefined when there is no frame before the first scan, a segment runs past the end of `bytes`,
 * or the frame's height is 0 (left to a DNL marker after the scan).
 */
export function readJpegFrameSize(bytes: Uint8Array): { width: number; height: number } | undefined {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== SOI) return undefined;
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) return undefined;
    // Fill bytes may pad any marker.
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
    if (offset >= bytes.length) return undefined;
    const marker = bytes[offset]!;
    offset += 1;
    if (marker === TEM || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === EOI || marker === SOS) return undefined;
    if (offset + 2 > bytes.length) return undefined;
    const length = (bytes[offset]! << 8) | bytes[offset + 1]!;
    if (length < 2 || offset + length > bytes.length) return undefined;
    if (SOF.has(marker)) {
      if (length < 7) return undefined;
      const height = (bytes[offset + 3]! << 8) | bytes[offset + 4]!;
      const width = (bytes[offset + 5]! << 8) | bytes[offset + 6]!;
      return width > 0 && height > 0 ? { width, height } : undefined;
    }
    offset += length;
  }
  return undefined;
}

/** A marker segment the reader walked: its marker and where its payload (after the length) lies. */
export interface JpegSegment {
  marker: number;
  start: number;
  end: number;
}

/**
 * What `readKeepableJpeg` keeps, read by the very same walk, with what it walked: the byte ranges of
 * the file it leaves out, in order (the removed segments, fill bytes included, then anything after
 * EOI), so the file can be put back together from the kept bytes; and every marker segment with a
 * length it passed, in order, from the first after SOI to the last scan header. Undefined exactly
 * when `readKeepableJpeg` is.
 */
export interface KeepableJpegSource {
  jpeg: KeepableJpeg;
  removed: Array<[number, number]>;
  segments: JpegSegment[];
}

export function readKeepableJpegSource(bytes: Uint8Array): KeepableJpegSource | undefined {
  const walk = new SegmentWalk([]);
  const result = walkJpeg(bytes, walk);
  if (typeof result !== "object" || !result.structure.complete) return undefined;
  const { structure, end } = result;
  const removed = walk.removed.map(([start, stop]): [number, number] => [start, stop]);
  if (end < bytes.length) removed.push([end, bytes.length]);
  return {
    jpeg: { bytes: structure.bytes, orientation: structure.orientation, strippedMetadata: structure.strippedMetadata },
    removed, segments: walk.segments!
  };
}

function walkJpeg(bytes: Uint8Array, walk: SegmentWalk): { structure: JpegStructure; end: number } | typeof TOO_MANY_SEGMENTS | undefined {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== SOI) return undefined;
  let orientation: JpegOrientation | undefined;
  let frame = false;
  let offset = 2;
  while (offset < bytes.length) {
    if (bytes[offset] !== 0xff) return undefined;
    const segmentStart = offset;
    // Fill bytes may pad any marker.
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
    if (offset >= bytes.length) return undefined;
    const marker = bytes[offset]!;
    offset += 1;
    if (marker === TEM || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === EOI || marker === SOI || marker === 0x00) return undefined;
    if (offset + 2 > bytes.length) return undefined;
    const length = (bytes[offset]! << 8) | bytes[offset + 1]!;
    const segmentEnd = offset + length;
    if (length < 2 || segmentEnd > bytes.length) return undefined;
    if (marker === DRI && length !== DRI_LENGTH) return undefined;
    if (!walk.count()) return TOO_MANY_SEGMENTS;
    if (SOF.has(marker)) frame = true;
    walk.record(marker, offset + 2, segmentEnd);
    if (marker === SOS) {
      if (!frame) return undefined;
      const end = imageDataEnd(bytes, segmentEnd, walk);
      if (end === TOO_MANY_SEGMENTS) return TOO_MANY_SEGMENTS;
      const kept = end === undefined || end === bytes.length ? bytes : bytes.subarray(0, end);
      return {
        structure: {
          bytes: withoutRanges(kept, walk.removed), orientation: orientation ?? 1,
          strippedMetadata: walk.removed.length > 0 || kept.length < bytes.length,
          complete: end !== undefined
        },
        end: end ?? bytes.length
      };
    }
    const payload = bytes.subarray(offset + 2, segmentEnd);
    if (marker === APP1 && orientation === undefined) orientation = exifOrientation(payload);
    if (isRemovedSegment(marker, payload)) walk.remove(segmentStart, segmentEnd);
    offset = segmentEnd;
  }
  return undefined;
}

/**
 * The offset just past EOI when the image data from the end of the first scan header (`offset`) is
 * complete, or undefined: each scan's entropy-coded data runs to a marker, where a 0xFF byte is data
 * only when stuffed (0xFF00) and restart markers RST0-RST7 come in order from RST0 in every scan;
 * every segment between scans (tables, restart interval, comments, metadata, the next scan's header)
 * lies inside the file; and the data ends at EOI. Bytes after EOI are not image data and are not
 * judged. Each segment between scans is counted in `walk`, and each one `isRemovedSegment` removes is
 * added to its removed ranges (fill bytes included). `TOO_MANY_SEGMENTS` when the count passes
 * `MAX_JPEG_SEGMENTS`: the walk stops there.
 */
function imageDataEnd(bytes: Uint8Array, offset: number, walk: SegmentWalk): number | typeof TOO_MANY_SEGMENTS | undefined {
  let expectedRestart = 0;
  // Entropy-coded data: find the marker that ends it.
  for (;;) {
    const next = bytes.indexOf(0xff, offset);
    if (next < 0) return undefined;
    let at = next + 1;
    while (at < bytes.length && bytes[at] === 0xff) at += 1;
    if (at >= bytes.length) return undefined;
    const code = bytes[at]!;
    offset = at + 1;
    if (code === 0x00) continue;
    if (code >= 0xd0 && code <= 0xd7) {
      if (code - 0xd0 !== expectedRestart) return undefined;
      expectedRestart = (expectedRestart + 1) & 7;
      continue;
    }
    // A marker: the end of the image, or segments up to the next scan.
    let marker = code;
    let segmentStart = next;
    for (;;) {
      if (marker === EOI) return offset;
      if (marker === SOI || marker === TEM || marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7)) return undefined;
      if (offset + 2 > bytes.length) return undefined;
      const length = (bytes[offset]! << 8) | bytes[offset + 1]!;
      if (length < 2 || offset + length > bytes.length) return undefined;
      if (marker === DRI && length !== DRI_LENGTH) return undefined;
      if (!walk.count()) return TOO_MANY_SEGMENTS;
      walk.record(marker, offset + 2, offset + length);
      if (isRemovedSegment(marker, bytes.subarray(offset + 2, offset + length))) walk.remove(segmentStart, offset + length);
      offset += length;
      if (marker === SOS) break;
      if (offset >= bytes.length || bytes[offset] !== 0xff) return undefined;
      segmentStart = offset;
      while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
      if (offset >= bytes.length) return undefined;
      marker = bytes[offset]!;
      offset += 1;
    }
    expectedRestart = 0;
  }
}

const TOO_MANY_SEGMENTS = "too many segments";

/**
 * The segments walked so far, counted against `MAX_JPEG_SEGMENTS`, and the byte ranges removed, in
 * order. A removed range that starts where the previous one ends extends it, so a run of removed
 * segments costs one entry.
 */
class SegmentWalk {
  readonly removed: Array<[number, number]> = [];
  private counted = 0;

  /** `segments`, when given, receives every segment `record` is told of (`readKeepableJpegSource`). */
  constructor(readonly segments?: JpegSegment[]) {}

  /** Counts one more segment; false once the count passes `MAX_JPEG_SEGMENTS`. */
  count(): boolean {
    this.counted += 1;
    return this.counted <= MAX_JPEG_SEGMENTS;
  }

  record(marker: number, start: number, end: number): void {
    this.segments?.push({ marker, start, end });
  }

  remove(start: number, end: number): void {
    const last = this.removed[this.removed.length - 1];
    if (last && last[1] === start) last[1] = end;
    else this.removed.push([start, end]);
  }
}

function withoutRanges(bytes: Uint8Array, ranges: ReadonlyArray<[number, number]>): Uint8Array {
  if (!ranges.length) return bytes;
  const removedBytes = ranges.reduce((total, [start, end]) => total + end - start, 0);
  const out = new Uint8Array(bytes.length - removedBytes);
  let written = 0;
  let from = 0;
  for (const [start, end] of ranges) {
    out.set(bytes.subarray(from, start), written);
    written += start - from;
    from = end;
  }
  out.set(bytes.subarray(from), written);
  return out;
}
