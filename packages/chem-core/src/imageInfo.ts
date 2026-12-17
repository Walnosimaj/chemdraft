import { CSS_PX_PER_INCH } from "./page-layout";

export interface ImagePixelInfo {
  pixelWidth: number;
  pixelHeight: number;
  pixelsPerMeter?: { x: number; y: number };
  /** Exact SVG viewport size in page units (96 per inch), before metadata rounding. */
  physicalSize?: { width: number; height: number };
}

export const MAX_IMAGE_SIDE = 16_384;
export const MAX_IMAGE_DECODED_BYTES = 256 * 1024 * 1024;

/** Inspect chunk framing without decompressing pixels or checking CRCs. */
function inspectPng(bytes: Uint8Array): { info?: ImagePixelInfo; error?: string } {
  const invalid = { error: "the PNG has invalid structure." };
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.length < 33 || !signature.every((value, index) => bytes[index] === value)) return invalid;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunkType = (offset: number) => String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
  if (view.getUint32(8) !== 13 || chunkType(8) !== "IHDR") return invalid;
  const pixelWidth = view.getUint32(16);
  const pixelHeight = view.getUint32(20);
  if (pixelWidth === 0 || pixelHeight === 0 || pixelWidth > 0x7fffffff || pixelHeight > 0x7fffffff) return invalid;
  const info: ImagePixelInfo = { pixelWidth, pixelHeight };
  let hasData = false;
  for (let offset = 33; offset < bytes.length;) {
    if (offset + 12 > bytes.length) return invalid;
    const length = view.getUint32(offset);
    if (length > bytes.length - offset - 12) return invalid;
    const type = chunkType(offset);
    if (type === "IHDR") return invalid;
    if (type === "pHYs") {
      if (length !== 9) return invalid;
      const x = view.getUint32(offset + 8);
      const y = view.getUint32(offset + 12);
      if (bytes[offset + 16] === 1 && x > 0 && y > 0) info.pixelsPerMeter = { x, y };
    }
    if (type === "IDAT" && length > 0) hasData = true;
    if (type === "IEND") {
      if (length !== 0) return invalid;
      return hasData ? { info } : { error: "the PNG has no image data." };
    }
    offset += length + 12;
  }
  return hasData ? invalid : { error: "the PNG has no image data." };
}

export function readPngInfo(bytes: Uint8Array): ImagePixelInfo | undefined {
  return inspectPng(bytes).info;
}

export function imagePixelLimitError(width: number, height: number): string | undefined {
  if (width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE) {
    return `Couldn't paste the picture: it is ${width} x ${height} pixels; the limit is ${MAX_IMAGE_SIDE} pixels on a side.`;
  }
  if (width * height * 4 > MAX_IMAGE_DECODED_BYTES) {
    return `Couldn't paste the picture: it is ${width} x ${height} pixels; the decoded limit is 256 MiB.`;
  }
  return undefined;
}

export function validatePngImage(bytes: Uint8Array): { info?: ImagePixelInfo; error?: string } {
  const result = inspectPng(bytes);
  if (result.error) return { error: `Couldn't paste the picture: ${result.error}` };
  const info = result.info!;
  const error = imagePixelLimitError(info.pixelWidth, info.pixelHeight);
  return error ? { error } : { info };
}

/** Find an SVG root after its XML prolog without interpreting entities or fetching URLs. */
function svgRootSource(source: string): string {
  let rest = source.trimStart();
  const prolog = /^(?:<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE(?:[^>"'\[]|"[^"]*"|'[^']*'|\[[\s\S]*?\])*>)/i;
  for (let match = rest.match(prolog); match; match = rest.match(prolog)) {
    rest = rest.slice(match[0].length).trimStart();
  }
  return rest;
}

/** Includes incomplete SVG source, which must never become an ordinary text box. */
export function isSvgImageSource(source: string): boolean {
  return /^<(?:[A-Za-z_][\w.-]*:)?svg(?=[\s/>])/.test(svgRootSource(source));
}

/** Check the root is complete, ignoring apparent closing tags inside comments, CDATA or attributes. */
function completeSvgRoot(rest: string): RegExpMatchArray | undefined {
  const root = rest.match(/^<((?:[A-Za-z_][\w.-]*:)?svg)(?=[\s/>])((?:[^<>"']|"[^"]*"|'[^']*')*)>/);
  if (!root) return undefined;
  let depth = 0;
  const tags = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<((?:[^<>"']|"[^"]*"|'[^']*')*)>/g;
  for (const tag of rest.matchAll(tags)) {
    const openName = tag[0].match(/^<([^\s/>]+)(?=[\s/>])/);
    const closeName = tag[0].match(/^<\/([^\s/>]+)\s*>$/);
    if (openName?.[1] === root[1] && !/\/>$/.test(tag[0])) depth++;
    if (closeName?.[1] === root[1]) depth--;
    if (depth === 0) {
      // Only whitespace, comments and processing instructions may follow the root.
      const tail = rest.slice(tag.index + tag[0].length);
      return /^(?:\s|<!--[\s\S]*?-->|<\?[\s\S]*?\?>)*$/.test(tail) ? root : undefined;
    }
  }
  return undefined;
}

export function validateSvgImage(source: string): { info?: ImagePixelInfo; error?: string } {
  const info = readSvgInfo(source);
  if (!info) return { error: "Couldn't paste the picture: the SVG is incomplete." };
  const error = imagePixelLimitError(info.pixelWidth, info.pixelHeight);
  return error ? { error } : { info };
}

/** SVG image pixels follow the paste default of 96 dpi; absolute units retain their physical size. */
export function readSvgInfo(source: string): ImagePixelInfo | undefined {
  const root = completeSvgRoot(svgRootSource(source));
  if (!root) return undefined;
  const attributes = new Map([...root[2].matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)]
    .map((match) => [match[1], match[2] ?? match[3]]));
  return svgRootPixelInfo((name) => attributes.get(name));
}

/**
 * An SVG root's size from its `width`, `height` and `viewBox` attribute values, by the rules
 * `readSvgInfo` applies: px, unitless, pt, in, cm and mm lengths; a percentage or missing length
 * from the viewBox (keeping its aspect ratio when the other length is given); 300 × 150 otherwise.
 */
export function svgRootPixelInfo(attribute: (name: "width" | "height" | "viewBox") => string | undefined): ImagePixelInfo {
  const length = (value: string | undefined): number | undefined => {
    const match = value?.trim().match(/^([+]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*(px|pt|in|mm|cm)?$/i);
    if (!match) return undefined;
    const scale: Record<string, number> = {
      px: 1, pt: CSS_PX_PER_INCH / 72, in: CSS_PX_PER_INCH,
      mm: CSS_PX_PER_INCH / 25.4, cm: CSS_PX_PER_INCH / 2.54
    };
    const result = Number(match[1]) * scale[(match[2] ?? "px").toLowerCase()];
    return Number.isFinite(result) && result > 0 ? result : undefined;
  };
  const viewBox = attribute("viewBox")?.trim().split(/[\s,]+/).map(Number);
  const box = viewBox?.length === 4 && viewBox.every(Number.isFinite) && viewBox[2] > 0 && viewBox[3] > 0
    ? { width: viewBox[2], height: viewBox[3] } : undefined;
  let width = length(attribute("width"));
  let height = length(attribute("height"));
  if (box) {
    if (width === undefined && height !== undefined) width = height * box.width / box.height;
    if (height === undefined && width !== undefined) height = width * box.height / box.width;
    width ??= box.width;
    height ??= box.height;
  }
  // SVG's default viewport is 300 × 150 when no usable dimensions/viewBox are provided.
  const physicalSize = { width: width ?? 300, height: height ?? 150 };
  return { pixelWidth: Math.max(1, Math.round(physicalSize.width)),
    pixelHeight: Math.max(1, Math.round(physicalSize.height)), physicalSize };
}

/** A raster's pixel size, read from its own header without decoding any pixels. */
export interface RasterHeaderSize {
  width: number;
  height: number;
}

const u32At = (bytes: Uint8Array, offset: number) =>
  ((bytes[offset]! << 24) >>> 0) + (bytes[offset + 1]! << 16) + (bytes[offset + 2]! << 8) + bytes[offset + 3]!;
const asciiAt = (bytes: Uint8Array, offset: number, length: number) =>
  offset + length <= bytes.length ? String.fromCharCode(...bytes.subarray(offset, offset + length)) : "";

/**
 * A PNG's size from its IHDR chunk alone: the size a decoder allocates for it. Unlike `readPngInfo`,
 * the rest of the file (its chunk framing) is not checked, so a PNG whose later chunks are damaged
 * still gives the size a lenient decoder would draw it at. Needs only the first 24 bytes.
 */
export function readPngHeaderSize(bytes: Uint8Array): RasterHeaderSize | undefined {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.length < 24 || !signature.every((value, index) => bytes[index] === value)) return undefined;
  if (u32At(bytes, 8) !== 13 || asciiAt(bytes, 12, 4) !== "IHDR") return undefined;
  const width = u32At(bytes, 16);
  const height = u32At(bytes, 20);
  return width > 0 && height > 0 ? { width, height } : undefined;
}

/**
 * A GIF's logical screen, widened by its first frame when that frame reaches past it (the size a
 * decoder allocates). Undefined when the file ends before the first image descriptor.
 */
export function readGifHeaderSize(bytes: Uint8Array): RasterHeaderSize | undefined {
  if (bytes.length < 13 || !/^GIF8[79]a$/.test(asciiAt(bytes, 0, 6))) return undefined;
  const u16 = (offset: number) => bytes[offset]! | (bytes[offset + 1]! << 8);
  let width = u16(6);
  let height = u16(8);
  const flags = bytes[10]!;
  let offset = 13 + ((flags & 0x80) ? 3 * (1 << ((flags & 7) + 1)) : 0);
  for (;;) {
    if (offset >= bytes.length) return undefined;
    const block = bytes[offset]!;
    if (block === 0x2c) {
      if (offset + 10 > bytes.length) return undefined;
      width = Math.max(width, u16(offset + 1) + u16(offset + 5));
      height = Math.max(height, u16(offset + 3) + u16(offset + 7));
      break;
    }
    if (block !== 0x21 || offset + 2 > bytes.length) return undefined;
    offset += 2;
    // Extension sub-blocks end with a zero-length block.
    for (;;) {
      if (offset >= bytes.length) return undefined;
      const size = bytes[offset]!;
      offset += 1 + size;
      if (size === 0) break;
    }
  }
  return width > 0 && height > 0 ? { width, height } : undefined;
}

/** A WebP's size from its first chunk: simple lossy (VP8), lossless (VP8L) or extended (VP8X canvas). */
export function readWebpHeaderSize(bytes: Uint8Array): RasterHeaderSize | undefined {
  if (asciiAt(bytes, 0, 4) !== "RIFF" || asciiAt(bytes, 8, 4) !== "WEBP") return undefined;
  const chunk = asciiAt(bytes, 12, 4);
  if (chunk === "VP8 ") {
    if (bytes.length < 30 || bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return undefined;
    const width = (bytes[26]! | (bytes[27]! << 8)) & 0x3fff;
    const height = (bytes[28]! | (bytes[29]! << 8)) & 0x3fff;
    return width > 0 && height > 0 ? { width, height } : undefined;
  }
  if (chunk === "VP8L") {
    if (bytes.length < 25 || bytes[20] !== 0x2f) return undefined;
    const bits = bytes[21]! | (bytes[22]! << 8) | (bytes[23]! << 16) | (bytes[24]! << 24);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (chunk === "VP8X") {
    if (bytes.length < 30) return undefined;
    const u24 = (offset: number) => bytes[offset]! | (bytes[offset + 1]! << 8) | (bytes[offset + 2]! << 16);
    return { width: u24(24) + 1, height: u24(27) + 1 };
  }
  return undefined;
}
