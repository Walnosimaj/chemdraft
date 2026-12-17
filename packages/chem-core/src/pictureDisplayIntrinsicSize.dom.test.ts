// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi, type MockInstance } from "vitest";
import * as imageBytes from "./imageBytes";
import * as imageInfo from "./imageInfo";
import { createImageGraphicObject, pictureIntrinsicPixelCount, planDocumentPictureDisplay, type DocumentObject, type GraphicObject } from "./index";
import * as jpegStructure from "./jpegStructure";

// Every header reader and the base64 decoder (the one call that reads the whole data) are counted.
vi.mock("./imageInfo", async importOriginal => {
  const actual = await importOriginal<typeof import("./imageInfo")>();
  return { ...actual, readPngHeaderSize: vi.fn(actual.readPngHeaderSize), readGifHeaderSize: vi.fn(actual.readGifHeaderSize),
    readWebpHeaderSize: vi.fn(actual.readWebpHeaderSize), readSvgInfo: vi.fn(actual.readSvgInfo), svgRootPixelInfo: vi.fn(actual.svgRootPixelInfo) };
});
vi.mock("./jpegStructure", async importOriginal => {
  const actual = await importOriginal<typeof import("./jpegStructure")>();
  return { ...actual, readJpegFrameSize: vi.fn(actual.readJpegFrameSize) };
});
vi.mock("./imageBytes", async importOriginal => {
  const actual = await importOriginal<typeof import("./imageBytes")>();
  return { ...actual, decodeBase64Bytes: vi.fn(actual.decodeBase64Bytes) };
});

const svgData = (source: string) => ({ mimeType: "image/svg+xml" as const, dataBase64: Buffer.from(source, "utf8").toString("base64") });
const SVG = 'xmlns="http://www.w3.org/2000/svg"';

let parse: MockInstance<DOMParser["parseFromString"]> | undefined;
afterEach(() => {
  parse?.mockRestore();
  parse = undefined;
});

describe("an SVG picture's drawing size, read with the importer's XML parser", () => {
  it("has a DOMParser here", () => {
    expect(typeof globalThis.DOMParser).toBe("function");
  });

  it("charges a root whose width and height are written with character references their real size", () => {
    parse = vi.spyOn(DOMParser.prototype, "parseFromString");
    // "8192" as &#56;192 and &#x38;192: the importer's parser reads both as 8192.
    expect(pictureIntrinsicPixelCount(svgData(`<svg ${SVG} width="&#56;192" height="&#x38;&#x31;92"/>`))).toBe(8192 * 8192);
    expect(pictureIntrinsicPixelCount(svgData(`<svg ${SVG} width="&#49;0&#48;px" height="5&#x30;" viewBox="&#48; 0 4 3"/>`))).toBe(100 * 50);
    expect(parse).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['width="300" height="200"', 300 * 200],
    ['width="72pt" height="36pt"', 96 * 48],
    ['width="1in" height="2in"', 96 * 192],
    ['width="2.54cm" height="25.4mm"', 96 * 96],
    ['width="100%" height="100%" viewBox="0 0 640 480"', 640 * 480],
    ['viewBox="0 0 640 480"', 640 * 480],
    ['width="320" viewBox="0 0 640 480"', 320 * 240],
    ["", 300 * 150]
  ])("reads the root size %s in CSS pixels, as readSvgInfo does", (attributes, pixels) => {
    const source = `<svg ${SVG} ${attributes}/>`;
    expect(pictureIntrinsicPixelCount(svgData(source))).toBe(pixels);
    const info = imageInfo.readSvgInfo(source)!;
    expect(info.pixelWidth * info.pixelHeight).toBe(pixels);
  });

  it("charges an SVG that is not well-formed, or whose root is not svg, by its stored size", () => {
    expect(pictureIntrinsicPixelCount(svgData(`<svg ${SVG} width="9000" height="9000"><g></svg>`))).toBeUndefined();
    expect(pictureIntrinsicPixelCount(svgData(`<html width="9000" height="9000"/>`))).toBeUndefined();
    // A root named svg outside the SVG namespace is not an SVG drawing either.
    expect(pictureIntrinsicPixelCount(svgData(`<svg width="9000" height="9000"/>`))).toBeUndefined();
  });

  it("charges an SVG whose own content holds a parsererror element by its root size", () => {
    // A metadata element the author named parsererror, in the SVG namespace or one of their own: ordinary content.
    expect(pictureIntrinsicPixelCount(svgData(
      `<svg ${SVG} width="8192" height="8192"><metadata><parsererror>notes</parsererror></metadata></svg>`))).toBe(8192 * 8192);
    expect(pictureIntrinsicPixelCount(svgData(
      `<svg ${SVG} width="8192" height="8191"><parsererror/><a:parsererror xmlns:a="urn:example"/></svg>`))).toBe(8192 * 8191);
  });

  it("falls back to the stored size when the parser reports an error as Chromium and WebKit place it", () => {
    // Chromium and WebKit keep the svg root and insert an XHTML parsererror into it.
    const original = DOMParser.prototype.parseFromString;
    parse = vi.spyOn(DOMParser.prototype, "parseFromString").mockImplementation(function (this: DOMParser, source, type) {
      const document = original.call(this, source, type);
      const report = document.createElementNS("http://www.w3.org/1999/xhtml", "parsererror");
      document.documentElement.insertBefore(report, document.documentElement.firstChild);
      return document;
    });
    expect(pictureIntrinsicPixelCount(svgData(`<svg ${SVG} width="8190" height="8190"><g/></svg>`))).toBeUndefined();
    expect(parse).toHaveBeenCalledTimes(1);
  });
});

/** String and byte methods a scan of the data could go through; each call is checked for the data string. */
const STRING_SCANS = ["at", "charAt", "charCodeAt", "codePointAt", "concat", "endsWith", "includes", "indexOf", "lastIndexOf",
  "localeCompare", "match", "matchAll", "normalize", "padEnd", "padStart", "repeat", "replace", "replaceAll", "search", "slice",
  "split", "startsWith", "substr", "substring", "toLowerCase", "toUpperCase", "trim", "trimEnd", "trimStart"] as const;

/**
 * Counts every call that reads one of `watched` (the picture data strings) through a string method, its
 * iterator, a regular expression, a text encoder or a base64 decoder. A checksum or hash loop over the
 * data reaches it through one of these; only indexing (`data[i]`) does not.
 */
function watchDataScans(watched: readonly string[]): () => number {
  let scans = 0;
  const lengths = new Set(watched.map(value => value.length));
  const isData = (value: unknown) => typeof value === "string" && lengths.has(value.length) && watched.includes(value);
  const wrap = <T extends object>(target: T, key: PropertyKey) => {
    const original = Reflect.get(target, key) as (...args: unknown[]) => unknown;
    vi.spyOn(target as Record<PropertyKey, (...args: unknown[]) => unknown>, key as never).mockImplementation(function (this: unknown, ...args: unknown[]) {
      if (isData(typeof this === "object" && this instanceof String ? this.valueOf() : this) || args.some(isData)) scans += 1;
      return original.apply(this, args);
    } as never);
  };
  for (const key of STRING_SCANS) wrap(String.prototype, key);
  wrap(String.prototype, Symbol.iterator);
  wrap(RegExp.prototype, "exec");
  wrap(RegExp.prototype, "test");
  wrap(TextEncoder.prototype, "encode");
  wrap(globalThis, "atob");
  wrap(Array, "from");
  wrap(Buffer, "from");
  const engine = Uint8Array as unknown as { fromBase64?: unknown };
  if (typeof engine.fromBase64 === "function") wrap(engine, "fromBase64");
  return () => scans;
}

describe("the intrinsic size cache", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("parses, reads and scans nothing again after a nudge rebuilds the picture objects around the same data", () => {
    // Long data, so a scan of it would be work in proportion to the picture: an SVG and a PNG.
    const padding = `<!--${"x".repeat(200_000)}-->`;
    const chunk = (type: string, data: Buffer) => {
      const length = Buffer.alloc(4);
      length.writeUInt32BE(data.length);
      return Buffer.concat([length, Buffer.from(type, "latin1"), data, Buffer.alloc(4)]);
    };
    const header = Buffer.from([0, 0, 0, 30, 0, 0, 0, 20, 8, 6, 0, 0, 0]);
    const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", Buffer.alloc(150_000, 1)),
      chunk("IEND", Buffer.alloc(0))]).toString("base64");
    const objects: DocumentObject[] = [
      createImageGraphicObject({ id: "vector", center: { x: 300, y: 100 }, ...svgData(`<svg ${SVG} width="&#50;10" height="40">${padding}</svg>`) }),
      createImageGraphicObject({ id: "bitmap", center: { x: 100, y: 100 }, mimeType: "image/png", dataBase64: png })
    ];
    const first = planDocumentPictureDisplay([{ id: "p", objects }]);
    const data = objects.map(object => (object as GraphicObject).data.image!.dataBase64);
    // The watch sees a scan: one checksum pass over each data string is counted.
    const probe = watchDataScans(data);
    for (const value of data) for (let index = 0, sum = 0; index < 3; index += 1) sum += value.charCodeAt(index);
    expect(probe()).toBe(3 * data.length);
    vi.restoreAllMocks();
    parse = vi.spyOn(DOMParser.prototype, "parseFromString");
    const counted = () => [imageInfo.readPngHeaderSize, imageInfo.readGifHeaderSize, imageInfo.readWebpHeaderSize, imageInfo.readSvgInfo,
      imageInfo.svgRootPixelInfo, jpegStructure.readJpegFrameSize, imageBytes.decodeBase64Bytes]
      .map(reader => vi.mocked(reader).mock.calls.length);
    const before = counted();
    const nudged = objects.map(object => {
      const graphic = object as GraphicObject;
      return { ...graphic, x: graphic.x + 1, data: { ...graphic.data, image: { ...graphic.data.image! } } };
    });
    const scans = watchDataScans(data);
    expect(planDocumentPictureDisplay([{ id: "p", objects: nudged }])).toEqual(first);
    expect(scans()).toBe(0);
    expect(counted()).toEqual(before);
    expect(parse).not.toHaveBeenCalled();
    expect(pictureIntrinsicPixelCount((nudged[0] as GraphicObject).data.image!)).toBe(210 * 40);
    expect(pictureIntrinsicPixelCount((nudged[1] as GraphicObject).data.image!)).toBe(30 * 20);
  });
});
