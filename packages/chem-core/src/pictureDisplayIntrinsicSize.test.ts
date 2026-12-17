import { describe, expect, it, vi } from "vitest";
import * as imageBytes from "./imageBytes";
import * as imageInfo from "./imageInfo";
import {
  createImageGraphicObject, pictureDisplayCandidates, pictureDisplayCostBytes, pictureIntrinsicPixelCount, planDocumentPictureDisplay,
  type DocumentObject, type GraphicObject
} from "./index";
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

/** Calls to the header readers, and to the base64 decoder (a full-data scan). */
function reads(): { headers: number; dataScans: number } {
  const headers = [imageInfo.readPngHeaderSize, imageInfo.readGifHeaderSize, imageInfo.readWebpHeaderSize, imageInfo.readSvgInfo,
    imageInfo.svgRootPixelInfo, jpegStructure.readJpegFrameSize];
  return { headers: headers.reduce((sum, reader) => sum + vi.mocked(reader).mock.calls.length, 0),
    dataScans: vi.mocked(imageBytes.decodeBase64Bytes).mock.calls.length };
}

/** A PNG of `width` × `height` whose chunk framing passes the picture checks; its pixels are never decoded. */
function png(width: number, height: number): string {
  const u32 = (value: number) => [value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
  const bytes = [137, 80, 78, 71, 13, 10, 26, 10];
  for (const [type, data] of [["IHDR", [...u32(width), ...u32(height), 8, 6, 0, 0, 0]], ["IDAT", [1, 2, 3]], ["IEND", []]] as const) {
    bytes.push(...u32(data.length), ...[...type].map(character => character.charCodeAt(0)), ...data, 0, 0, 0, 0);
  }
  return Buffer.from(bytes).toString("base64");
}

const svgData = (source: string) => ({ mimeType: "image/svg+xml" as const, dataBase64: Buffer.from(source, "utf8").toString("base64") });
const SVG = 'xmlns="http://www.w3.org/2000/svg"';

describe("an SVG picture's drawing size (no DOMParser: the root text is read)", () => {
  it("has no DOMParser here", () => {
    expect(typeof globalThis.DOMParser).toBe("undefined");
  });

  it("charges a vector SVG stored as 1 × 1 by its 8192 × 8192 root", () => {
    const object = createImageGraphicObject({ id: "vector", center: { x: 0, y: 0 }, pixelWidth: 1, pixelHeight: 1,
      ...svgData(`<svg ${SVG} width="8192" height="8192"><rect width="8192" height="8192"/></svg>`) });
    expect([object.data.image!.pixelWidth, object.data.image!.pixelHeight]).toEqual([1, 1]);
    const [candidate] = pictureDisplayCandidates([{ id: "p", objects: [object] }]);
    expect(candidate!.intrinsicPixels).toBe(8192 * 8192);
    expect(pictureDisplayCostBytes(candidate!)).toBe(8192 * 8192 * 4);
    // Seven of them pass the 1.5 GiB limit, as seven 8192 × 8192 rasters do.
    const objects = Array.from({ length: 7 }, (_, index) => ({ ...object, id: `vector-${index}` }));
    expect(planDocumentPictureDisplay([{ id: "p", objects }]).skippedCount).toBe(1);
  });

  it.each([
    ['width="300" height="200"', 300 * 200],
    ['width="300px" height="200px"', 300 * 200],
    ['width="72pt" height="36pt"', 96 * 48],
    ['width="1in" height="2in"', 96 * 192],
    ['width="2.54cm" height="25.4mm"', 96 * 96],
    ['width="100%" height="100%" viewBox="0 0 640 480"', 640 * 480],
    ['viewBox="0 0 640 480"', 640 * 480],
    ['width="320" viewBox="0 0 640 480"', 320 * 240]
  ])("reads the root size %s in CSS pixels", (attributes, pixels) => {
    expect(pictureIntrinsicPixelCount(svgData(`<svg ${SVG} ${attributes}/>`))).toBe(pixels);
  });

  it("does not count bitmaps embedded inside the SVG", () => {
    const image = `<image href="data:image/png;base64,${png(4000, 3000)}"/>`;
    expect(pictureIntrinsicPixelCount(svgData(`<svg ${SVG} width="100" height="100">${image}</svg>`))).toBe(100 * 100);
  });
});

describe("the intrinsic size cache", () => {
  it("reads nothing again after a nudge rebuilds the picture objects around the same data", () => {
    const objects: DocumentObject[] = [
      createImageGraphicObject({ id: "raster", center: { x: 100, y: 100 }, mimeType: "image/png", dataBase64: png(777, 555) }),
      createImageGraphicObject({ id: "vector", center: { x: 300, y: 100 }, ...svgData(`<svg ${SVG} width="321" height="123"/>`) })
    ];
    const first = planDocumentPictureDisplay([{ id: "p", objects }]);
    const before = reads();
    // A geometry-only patch: every wrapper (object, data, image) is new, the data string is the same.
    const nudged = objects.map(object => {
      const graphic = object as GraphicObject;
      return { ...graphic, x: graphic.x + 1, data: { ...graphic.data, image: { ...graphic.data.image! } } };
    });
    const again = planDocumentPictureDisplay([{ id: "p", objects: nudged }]);
    // Equal data in a fresh string (as a clone or a reload gives) is found too.
    const cloned = planDocumentPictureDisplay([{ id: "p", objects: structuredClone(nudged) }]);
    expect(reads()).toEqual(before);
    expect(again).toEqual(first);
    expect(cloned).toEqual(first);
    expect(pictureDisplayCandidates([{ id: "p", objects: nudged }]).map(candidate => candidate.intrinsicPixels)).toEqual([777 * 555, 321 * 123]);
  });

  it("reads again when the data changes", () => {
    const image = { mimeType: "image/png" as const, dataBase64: png(91, 19) };
    const before = reads();
    expect(pictureIntrinsicPixelCount(image)).toBe(91 * 19);
    const after = reads();
    expect(after.headers).toBeGreaterThan(before.headers);
    expect(pictureIntrinsicPixelCount(image)).toBe(91 * 19);
    expect(reads()).toEqual(after);
    expect(pictureIntrinsicPixelCount({ ...image, dataBase64: png(92, 19) })).toBe(92 * 19);
    expect(reads().headers).toBeGreaterThan(after.headers);
  });

  it("reads again when the same data is given another type", () => {
    const source = svgData(`<svg ${SVG} width="30" height="20"/>`);
    expect(pictureIntrinsicPixelCount(source)).toBe(600);
    expect(pictureIntrinsicPixelCount({ ...source, mimeType: "image/png" as const })).toBeUndefined();
    expect(pictureIntrinsicPixelCount({ ...source })).toBe(600);
  });
});
