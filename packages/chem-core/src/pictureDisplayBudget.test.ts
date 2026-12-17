import { describe, expect, it, vi } from "vitest";
import {
  createImageGraphicObject, isPictureShown, jpegPictureSvg, MAX_IMAGE_DECODED_BYTES, PICTURE_DISPLAY_MEMORY_LIMIT_BYTES,
  pictureDisplayCandidates, pictureDisplayCostBytes, pictureDisplayKey, pictureDisplayLimitNotice, pictureIntrinsicPixelCount,
  planDocumentPictureDisplay, planPictureDisplay, type DocumentObject, type GraphicObject, type PictureDisplayCandidate,
  type PictureDisplayPlan
} from "./index";

const MiB = 1024 * 1024;

/** A PNG whose chunk framing passes the picture checks; its pixels are never decoded here. */
function png(width: number, height: number, bitDepth: number, colorType: number, palette = false): Uint8Array {
  const chunks: { type: string; data: Uint8Array }[] = [];
  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width);
  ihdrView.setUint32(4, height);
  ihdr[8] = bitDepth;
  ihdr[9] = colorType;
  chunks.push({ type: "IHDR", data: ihdr });
  if (palette) chunks.push({ type: "PLTE", data: new Uint8Array([0, 0, 0, 255, 255, 255]) });
  chunks.push({ type: "IDAT", data: new Uint8Array([1, 2, 3]) });
  chunks.push({ type: "IEND", data: new Uint8Array() });
  const size = 8 + chunks.reduce((total, chunk) => total + 12 + chunk.data.length, 0);
  const bytes = new Uint8Array(size);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
  const view = new DataView(bytes.buffer);
  let offset = 8;
  for (const chunk of chunks) {
    view.setUint32(offset, chunk.data.length);
    bytes.set(new TextEncoder().encode(chunk.type), offset + 4);
    bytes.set(chunk.data, offset + 8);
    offset += 12 + chunk.data.length; // CRCs are not read by the picture checks.
  }
  return bytes;
}

function base64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}

function picture(id: string, pixelWidth: number, pixelHeight: number, mimeType: PictureDisplayCandidate["mimeType"] = "image/png"): PictureDisplayCandidate {
  return { pageId: "page-1", id, mimeType, pixelWidth, pixelHeight };
}

/** The object ids a plan shows, in the order they were admitted, and the ones it skips. */
const shownIds = (plan: PictureDisplayPlan) => [...plan.shownKeys].map(key => (JSON.parse(key) as [string, string])[1]);
const skippedIds = (plan: PictureDisplayPlan) => plan.skipped.map(ref => ref.objectId);

/** A picture of exactly `mib` MiB of display surface (1024 px wide, 4 bytes a pixel). */
function mibPicture(id: string, mib: number): PictureDisplayCandidate {
  return picture(id, 1024, 256 * mib);
}

describe("picture display memory limit", () => {
  it("is 1.5 GiB per document", () => {
    expect(PICTURE_DISPLAY_MEMORY_LIMIT_BYTES).toBe(1536 * MiB);
  });

  it("shows every picture under the limit", () => {
    const plan = planPictureDisplay([mibPicture("a", 256), mibPicture("b", 256), mibPicture("c", 256)]);
    expect(shownIds(plan)).toEqual(["a", "b", "c"]);
    expect(plan).toMatchObject({ skipped: [], skippedCount: 0, shownBytes: 768 * MiB });
  });

  it("shows pictures that reach the limit exactly", () => {
    const pictures = Array.from({ length: 6 }, (_, index) => mibPicture(`p${index}`, 256));
    const plan = planPictureDisplay(pictures);
    expect(plan.shownKeys.size).toBe(6);
    expect(plan.skippedCount).toBe(0);
    expect(plan.shownBytes).toBe(PICTURE_DISPLAY_MEMORY_LIMIT_BYTES);
  });

  it("draws pictures past the limit as placeholders, in document order, and lets a later small one fit", () => {
    const pictures = [
      ...Array.from({ length: 5 }, (_, index) => mibPicture(`p${index}`, 256)),
      mibPicture("big", 300), mibPicture("over", 257), mibPicture("small", 200), mibPicture("last", 100)
    ];
    const plan = planPictureDisplay(pictures);
    expect(shownIds(plan)).toEqual(["p0", "p1", "p2", "p3", "p4", "small"]);
    expect(skippedIds(plan)).toEqual(["big", "over", "last"]);
    expect(plan.skippedCount).toBe(3);
    expect(plan.shownBytes).toBe(1480 * MiB);
  });

  it("gives the same answer for the same document every time, and depends on order", () => {
    const pictures = [mibPicture("a", 1000), mibPicture("b", 1000), mibPicture("c", 400)];
    const first = planPictureDisplay(pictures);
    for (let run = 0; run < 5; run++) expect(planPictureDisplay(structuredClone(pictures))).toEqual(first);
    expect(shownIds(first)).toEqual(["a", "c"]);
    expect(shownIds(planPictureDisplay([...pictures].reverse()))).toEqual(["c", "b"]);
  });

  it("charges 1-bit and palette PNGs by their decoded surface, not their file size", () => {
    const oneBit = createImageGraphicObject({ id: "one-bit", mimeType: "image/png", center: { x: 0, y: 0 },
      dataBase64: base64(png(8192, 8192, 1, 0)) });
    const paletted = createImageGraphicObject({ id: "palette", mimeType: "image/png", center: { x: 0, y: 0 },
      dataBase64: base64(png(8192, 8192, 8, 3, true)) });
    for (const object of [oneBit, paletted]) {
      expect(object.data.image!.dataBase64.length).toBeLessThan(200);
      expect(pictureDisplayCostBytes(object.data.image!)).toBe(256 * MiB);
    }
    // Seven tiny files of 8192 × 8192 pixels: six fill the limit, the seventh is not shown.
    const objects: DocumentObject[] = Array.from({ length: 7 }, (_, index) => ({ ...(index % 2 ? paletted : oneBit), id: `pic-${index}` }));
    const plan = planDocumentPictureDisplay([{ id: "page-1", objects }]);
    expect(plan.shownKeys.size).toBe(6);
    expect(plan.skipped).toEqual([{ pageId: "page-1", objectId: "pic-6" }]);
  });

  it("charges SVG pictures, JPEGs kept as SVG included, by their stored raster size", () => {
    const svg = createImageGraphicObject({ id: "svg", mimeType: "image/svg+xml", center: { x: 0, y: 0 },
      dataBase64: base64(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="10" height="10"/></svg>')) });
    expect(svg.data.image).toMatchObject({ pixelWidth: 400, pixelHeight: 300 });
    expect(pictureDisplayCostBytes(svg.data.image!)).toBe(400 * 300 * 4);
    const jpeg = createImageGraphicObject({ id: "jpeg", mimeType: "image/svg+xml", center: { x: 0, y: 0 },
      dataBase64: base64(new TextEncoder().encode(jpegPictureSvg("AAAA", 6000, 4000, 6))) });
    expect(jpeg.data.image).toMatchObject({ pixelWidth: 4000, pixelHeight: 6000 });
    expect(pictureDisplayCostBytes(jpeg.data.image!)).toBe(6000 * 4000 * 4);
    expect(pictureDisplayCandidates([{ id: "page-1", objects: [svg, jpeg] }]).map(candidate => candidate.mimeType)).toEqual(["image/svg+xml", "image/svg+xml"]);
  });

  it("lists pictures in page order, then drawing order, and nothing that is not a picture", () => {
    const image = (id: string): DocumentObject => createImageGraphicObject({ id, mimeType: "image/png", center: { x: 0, y: 0 },
      dataBase64: base64(png(10, 10, 8, 6)) });
    const rect = { ...image("rect"), graphicKind: "rect", data: {} } as DocumentObject;
    const pages = [{ id: "one", objects: [image("b"), rect, image("a")] }, { id: "two", objects: [image("d"), image("c")] }];
    expect(pictureDisplayCandidates(pages).map(candidate => [candidate.pageId, candidate.id]))
      .toEqual([["one", "b"], ["one", "a"], ["two", "d"], ["two", "c"]]);
  });

  it("charges a picture without a usable pixel size the most one picture may take", () => {
    expect(pictureDisplayCostBytes({ pixelWidth: Number.NaN, pixelHeight: 10 })).toBe(MAX_IMAGE_DECODED_BYTES);
    expect(pictureDisplayCostBytes({ pixelWidth: 0, pixelHeight: 10 })).toBe(MAX_IMAGE_DECODED_BYTES);
  });

  it("charges a picture by the size its data decodes to when the stored size understates it", () => {
    // Seven 8192 × 8192 PNGs stored as 1 × 1: charged by their headers, six fill the limit, the seventh is a placeholder.
    const objects: DocumentObject[] = Array.from({ length: 7 }, (_, index) => createImageGraphicObject({
      id: `tiny-${index}`, mimeType: "image/png", center: { x: 0, y: 0 }, pixelWidth: 1, pixelHeight: 1,
      dataBase64: base64(png(8192, 8192, 1, 0))
    }));
    const saved = structuredClone(objects);
    for (const object of objects) expect((object as GraphicObject).data.image).toMatchObject({ pixelWidth: 1, pixelHeight: 1 });
    const candidates = pictureDisplayCandidates([{ id: "page-1", objects }]);
    expect(candidates.map(candidate => pictureDisplayCostBytes(candidate))).toEqual(Array(7).fill(256 * MiB));
    const plan = planDocumentPictureDisplay([{ id: "page-1", objects }]);
    expect(plan.shownKeys.size).toBe(6);
    expect(plan.skipped).toEqual([{ pageId: "page-1", objectId: "tiny-6" }]);
    expect(plan.shownBytes).toBe(PICTURE_DISPLAY_MEMORY_LIMIT_BYTES);
    // The saved metadata is not changed.
    expect(objects).toEqual(saved);
  });

  it("charges the larger of the stored and decoded sizes", () => {
    expect(pictureDisplayCostBytes({ pixelWidth: 100, pixelHeight: 100, intrinsicPixels: 10 })).toBe(100 * 100 * 4);
    expect(pictureDisplayCostBytes({ pixelWidth: 1, pixelHeight: 1, intrinsicPixels: 1000 })).toBe(4000);
    expect(pictureDisplayCostBytes({ pixelWidth: 10, pixelHeight: 10 })).toBe(400);
  });

  it("charges an SVG picture by its drawing size, not the bitmaps it embeds", () => {
    // SOI, an APP0, then a baseline frame of 0x2000 × 0x1000 (width × height): read without decoding anything.
    const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0x10, 0x00, 0x20, 0x00, 1, 1, 0x11, 0, 0xff, 0xda]);
    // A kept JPEG's SVG is written at the frame size, so its drawing size is the frame's.
    const jpegSvg = { mimeType: "image/svg+xml" as const,
      dataBase64: base64(new TextEncoder().encode(jpegPictureSvg(base64(jpegBytes), 0x2000, 0x1000, 1))) };
    expect(pictureIntrinsicPixelCount(jpegSvg)).toBe(0x2000 * 0x1000);
    // Embedded bitmaps are not counted yet: two PNGs in a 10 × 10 SVG are charged 10 × 10.
    const twoPngs = `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10">`
      + `<image href="data:image/png;base64,${base64(png(300, 200, 8, 6))}"/><image href="data:image/png;base64,\n${base64(png(100, 100, 8, 6))}"/></svg>`;
    expect(pictureIntrinsicPixelCount({ mimeType: "image/svg+xml", dataBase64: base64(new TextEncoder().encode(twoPngs)) })).toBe(100);
    expect(pictureIntrinsicPixelCount({ mimeType: "image/svg+xml",
      dataBase64: base64(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>')) })).toBe(100);
  });

  it("charges a picture whose header cannot be read by its stored size", () => {
    expect(pictureIntrinsicPixelCount({ mimeType: "image/png", dataBase64: base64(new Uint8Array([1, 2, 3, 4, 5, 6])) })).toBeUndefined();
    expect(pictureIntrinsicPixelCount({ mimeType: "image/png", dataBase64: "not base64!" })).toBeUndefined();
    const valid = createImageGraphicObject({ id: "x", mimeType: "image/png", center: { x: 0, y: 0 }, dataBase64: base64(png(10, 10, 8, 6)) });
    const damaged = { ...valid, data: { image: { mimeType: "image/png", dataBase64: base64(new Uint8Array([1, 2, 3])), pixelWidth: 40, pixelHeight: 30 } } } as DocumentObject;
    const [candidate] = pictureDisplayCandidates([{ id: "p", objects: [damaged] }]);
    expect(candidate!.intrinsicPixels).toBeUndefined();
    expect(pictureDisplayCostBytes(candidate!)).toBe(40 * 30 * 4);
  });

  it("reads each picture's header once, and again when its data changes", () => {
    const image = { mimeType: "image/png" as const, dataBase64: base64(png(64, 32, 8, 6)) };
    const atob = vi.spyOn(globalThis, "atob");
    const engine = Uint8Array as unknown as { fromBase64?: (value: string) => Uint8Array };
    const fromBase64 = engine.fromBase64 ? vi.spyOn(engine as { fromBase64: (value: string) => Uint8Array }, "fromBase64") : undefined;
    const reads = () => atob.mock.calls.length + (fromBase64?.mock.calls.length ?? 0);
    try {
      expect(pictureIntrinsicPixelCount(image)).toBe(64 * 32);
      const first = reads();
      expect(first).toBeGreaterThan(0);
      for (let run = 0; run < 5; run++) expect(pictureIntrinsicPixelCount(image)).toBe(64 * 32);
      expect(reads()).toBe(first);
      image.dataBase64 = base64(png(16, 16, 8, 6));
      expect(pictureIntrinsicPixelCount(image)).toBe(256);
      expect(reads()).toBeGreaterThan(first);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("keys pictures by page and object id, so the same id on two pages is two pictures", () => {
    const big = (id: string): DocumentObject => createImageGraphicObject({ id, mimeType: "image/png", center: { x: 0, y: 0 },
      dataBase64: base64(png(8192, 8192, 1, 0)) });
    // Page one fills the limit with six pictures; page two holds a picture with the id of one shown on page one.
    const pages = [
      { id: "one", objects: Array.from({ length: 6 }, (_, index) => big(`pic-${index}`)) },
      { id: "two", objects: [big("pic-0")] }
    ];
    const plan = planDocumentPictureDisplay(pages);
    expect(isPictureShown(plan, "one", "pic-0")).toBe(true);
    expect(isPictureShown(plan, "two", "pic-0")).toBe(false);
    expect(plan.skipped).toEqual([{ pageId: "two", objectId: "pic-0" }]);
    expect(plan.skippedCount).toBe(1);
    expect(pictureDisplayKey("a:b", "c")).not.toBe(pictureDisplayKey("a", "b:c"));
  });

  it("says how many pictures are not shown, and nothing when all are", () => {
    expect(pictureDisplayLimitNotice(0)).toBeUndefined();
    expect(pictureDisplayLimitNotice(1)).toMatch(/^1 picture is not shown because of the display memory limit/);
    expect(pictureDisplayLimitNotice(3)).toMatch(/^3 pictures are not shown because of the display memory limit/);
  });
});
