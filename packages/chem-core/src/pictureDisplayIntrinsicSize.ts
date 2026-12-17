/**
 * The pixels a picture's own data decodes to, read from the data's headers without decoding pixels.
 *
 * A picture's stored `pixelWidth` × `pixelHeight` can understate what the webview decodes: the stored
 * size and the data's header are checked apart when a document is read, and the picture builder takes
 * size overrides. The webview decodes the data at its header's size whatever the stored size says, so
 * the display memory limit (`pictureDisplayBudget.ts`) charges the larger of the two.
 *
 * - A PNG: its IHDR chunk. A JPEG (or GIF, WebP) found in the data: its frame header.
 * - An SVG picture: its root's drawing size, width × height in CSS pixels. The root is read with the
 *   XML parser the SVG picture importer uses (the webview's `DOMParser`), so character references,
 *   entities and units resolve as they do on import; the size rules are `readSvgInfo`'s
 *   (`svgRootPixelInfo`: px, unitless, pt, in, cm, mm; a percentage or missing length from the
 *   viewBox). A kept JPEG's root is written at its frame size, so it is charged that size. Where no
 *   `DOMParser` exists (Node, without a DOM), `readSvgInfo` reads the root text itself.
 *
 *   Bitmaps embedded inside an SVG picture are not counted yet: an SVG picture is charged by its
 *   drawing size alone.
 *
 * Each picture's data is read once. The answer is kept in a bounded `Map` keyed by the data string
 * itself, so an edit that rebuilds the picture object around the same data (a nudge, a resize) reads
 * nothing again. A JavaScript engine keeps a string's hash once it has computed it, and two keys that
 * are the same string compare equal at once, so looking up the same data string again does not scan
 * it. A `WeakMap` against the object holding the data answers repeat renders without touching the
 * `Map`, and keeps answering when the `Map` has let an entry go. Undefined when nothing can be read
 * (damaged or unknown data): such a picture is charged by its stored size alone.
 */
import { decodeBase64Bytes } from "./imageBytes";
import {
  readGifHeaderSize, readPngHeaderSize, readSvgInfo, readWebpHeaderSize, svgRootPixelInfo, type ImagePixelInfo, type RasterHeaderSize
} from "./imageInfo";
import { readJpegFrameSize } from "./jpegStructure";
import type { ImageObjectData } from "./schemas";

/** Bytes decoded first when looking for a header; a JPEG frame after large metadata reads the whole file. */
const HEADER_PREFIX_BYTES = 64 * 1024;
/** The most data strings the `Map` keeps; the least recently used goes first. */
const MAX_CACHED_DATA = 1024;
/**
 * The most characters of data the `Map` keeps alive between them (128 Mi, about five of the largest
 * pictures). Data longer than this is answered by the `WeakMap` alone.
 */
const MAX_CACHED_DATA_CHARS = 128 * 1024 * 1024;

type PictureData = Pick<ImageObjectData, "mimeType" | "dataBase64">;
interface Answer { mimeType: string; pixels: number | undefined }

/** Per object holding picture data: the data it was read with and the answer. */
const byHolder = new WeakMap<object, Answer & { dataBase64: string }>();
/** Per data string: the answer. Insertion order is recency; a hit moves to the end. */
const byData = new Map<string, Answer>();
let cachedDataChars = 0;

/** The pixel count the picture's data decodes to (width × height; for an SVG, its drawing size), cached by the data string. */
export function pictureIntrinsicPixelCount(image: PictureData): number | undefined {
  const { mimeType, dataBase64 } = image;
  if (typeof dataBase64 !== "string") return undefined;
  const held = byHolder.get(image);
  if (held && held.dataBase64 === dataBase64 && held.mimeType === mimeType) return held.pixels;
  let answer = byData.get(dataBase64);
  if (answer && answer.mimeType === mimeType) {
    byData.delete(dataBase64);
    byData.set(dataBase64, answer);
  } else {
    answer = { mimeType, pixels: readIntrinsicPixelCount(image) };
    remember(dataBase64, answer);
  }
  byHolder.set(image, { ...answer, dataBase64 });
  return answer.pixels;
}

/**
 * Keeps an answer, letting the least recently used go past either bound. After eviction a picture is
 * read again once: the next picture object built around that data misses both caches, reads its header
 * (or parses its SVG root) and is remembered again.
 */
function remember(dataBase64: string, answer: Answer): void {
  if (byData.has(dataBase64)) {
    byData.delete(dataBase64);
    cachedDataChars -= dataBase64.length;
  }
  if (dataBase64.length > MAX_CACHED_DATA_CHARS) return;
  while (byData.size > 0 && (byData.size >= MAX_CACHED_DATA || cachedDataChars + dataBase64.length > MAX_CACHED_DATA_CHARS)) {
    const oldest = byData.keys().next().value!;
    byData.delete(oldest);
    cachedDataChars -= oldest.length;
  }
  byData.set(dataBase64, answer);
  cachedDataChars += dataBase64.length;
}

function readIntrinsicPixelCount(image: PictureData): number | undefined {
  const raster = rasterSizeFromBase64(image.dataBase64);
  if (raster) return raster.width * raster.height;
  if (image.mimeType !== "image/svg+xml") return undefined;
  const bytes = decodeBase64OrUndefined(image.dataBase64);
  if (!bytes) return undefined;
  const root = readSvgRoot(new TextDecoder().decode(bytes));
  return root ? root.pixelWidth * root.pixelHeight : undefined;
}

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
/**
 * The namespaces a browser's XML parser writes its own `parsererror` report in: XHTML (Chromium,
 * WebKit) and Mozilla's (Firefox, jsdom). A `parsererror` element in any other namespace, the SVG one
 * included, is the author's own content.
 */
const PARSER_ERROR_NAMESPACES: ReadonlySet<string | null> = new Set([
  "http://www.w3.org/1999/xhtml", "http://www.mozilla.org/newlayout/xml/parsererror.xml"
]);

/**
 * An SVG source's root size, parsed as the importer parses it (`DOMParser`, "image/svg+xml").
 * Undefined when it is not well-formed XML or its root is not an SVG-namespace `svg` element.
 */
function readSvgRoot(source: string): ImagePixelInfo | undefined {
  const Parser = globalThis.DOMParser;
  if (typeof Parser !== "function") return readSvgInfo(source);
  const root = new Parser().parseFromString(source, "image/svg+xml").documentElement;
  // A failed parse shows as the browsers report it: Firefox (and jsdom) replace the whole document
  // with their `parsererror` element, so the root is not `svg`; Chromium and WebKit insert theirs
  // into the root element, as a child of it, or wrap the content in an XHTML document.
  if (!root || root.namespaceURI !== SVG_NAMESPACE || root.localName !== "svg") return undefined;
  for (const child of Array.from(root.children)) {
    if (child.localName === "parsererror" && PARSER_ERROR_NAMESPACES.has(child.namespaceURI)) return undefined;
  }
  return svgRootPixelInfo(name => root.getAttribute(name) ?? undefined);
}

/** A PNG, JPEG, GIF or WebP size from base64 data, decoding only a prefix where the header lies in it. */
function rasterSizeFromBase64(base64: string): RasterHeaderSize | undefined {
  const prefixLength = Math.ceil(HEADER_PREFIX_BYTES / 3) * 4;
  const prefix = decodeBase64OrUndefined(base64.length > prefixLength ? base64.slice(0, prefixLength) : base64);
  if (!prefix) return undefined;
  const size = rasterHeaderSize(prefix);
  if (size || base64.length <= prefixLength) return size;
  // A JPEG's frame or a GIF's first image can lie past large metadata: read the whole file.
  const isJpeg = prefix[0] === 0xff && prefix[1] === 0xd8;
  const isGif = prefix[0] === 0x47 && prefix[1] === 0x49 && prefix[2] === 0x46;
  if (!isJpeg && !isGif) return undefined;
  const whole = decodeBase64OrUndefined(base64);
  return whole ? rasterHeaderSize(whole) : undefined;
}

function rasterHeaderSize(bytes: Uint8Array): RasterHeaderSize | undefined {
  return readPngHeaderSize(bytes) ?? readJpegFrameSize(bytes) ?? readGifHeaderSize(bytes) ?? readWebpHeaderSize(bytes);
}

function decodeBase64OrUndefined(base64: string): Uint8Array | undefined {
  try {
    return decodeBase64Bytes(base64);
  } catch {
    return undefined;
  }
}
