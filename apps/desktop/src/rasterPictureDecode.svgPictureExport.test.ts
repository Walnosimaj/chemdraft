// @vitest-environment jsdom
//
// Native raster export of a saved SVG picture that embeds a bitmap: the webview rasterises the
// picture (svgPicture/rasterEmbeddedBitmaps.ts) and hands its PNG to Rust as decoded pixels
// (rasterPictureDecode.ts). The display memory limit work leaves this path as it was at 437d0a90;
// the expected requests and bitmaps below are that commit's.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createImageGraphicObject, deserializeDocument, serializeDocument, type GraphicObject } from "@chemdraft/chem-core";
import type { SvgPictureRasterRequest } from "@chemdraft/export-engine/pdf";
import { createDefaultExportDialogState, createDialogExportResult } from "./MainWindow";
import { createPhase4Document } from "./documentWorkflow";
import { readPngSize } from "./rasterPictureDecode";
import { picturePngBase64 } from "./testSupport/imageFixture";

const native = vi.hoisted(() => ({ invoke: vi.fn() }));
const webview = vi.hoisted(() => ({ rasterize: vi.fn() }));
vi.mock("@tauri-apps/api/core", async original => ({
  ...await original<typeof import("@tauri-apps/api/core")>(), invoke: native.invoke }));
vi.mock("./window-manager", async original => ({
  ...await original<typeof import("./window-manager")>(), isDesktopRuntime: () => true
}));
// The webview rasteriser draws through an Image element and a canvas, which jsdom has not: a PNG
// header of the requested size stands in for its output.
vi.mock("./svgPicture/svgPictureRaster", async original => ({
  ...await original<typeof import("./svgPicture/svgPictureRaster")>(), rasterizeSvgPicture: webview.rasterize
}));
afterEach(() => { vi.clearAllMocks(); vi.unstubAllGlobals(); });

/** A PNG signature and IHDR declaring the size: all the export reads before its decoder runs. */
function pngOfSize(width: number, height: number): Uint8Array {
  const header = new Uint8Array(33);
  header.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(header.buffer).setUint32(16, width);
  new DataView(header.buffer).setUint32(20, height);
  return header;
}

/** The webview decoder: a bitmap of the PNG's declared size, read back as one RGBA colour. */
function stubWebviewDecoder(rgba: number[]) {
  vi.stubGlobal("createImageBitmap", vi.fn(async (blob: Blob) => {
    const size = readPngSize(new Uint8Array(await blob.arrayBuffer()))!;
    return { ...size, close: () => {} };
  }));
  vi.stubGlobal("OffscreenCanvas", class {
    constructor(public width: number, public height: number) {}
    getContext() {
      return {
        drawImage: () => {},
        getImageData: (_x: number, _y: number, w: number, h: number) =>
          ({ data: new Uint8ClampedArray(w * h * 4).map((_, index) => rgba[index % 4]) })
      };
    }
  });
}

/** An SVG picture of 60 × 30 that embeds a PNG through the data URL `href`. */
const bitmapSvg = (href: string) => '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="30">'
  + `<rect width="60" height="30" fill="#0a0"/><image x="5" y="5" width="50" height="20" href="${href}"/></svg>`;

/** A document holding the SVG picture, saved and opened again. */
function savedDocumentWithPicture(svg: string) {
  const document = createPhase4Document("SVG picture export");
  document.pages[0]!.objects.push(createImageGraphicObject({
    id: "svg-picture", mimeType: "image/svg+xml", dataBase64: btoa(svg), center: { x: 200, y: 200 }
  }));
  return deserializeDocument(serializeDocument(document));
}

async function exportPng(svg: string, scale: number) {
  const document = savedDocumentWithPicture(svg);
  const picture = document.pages[0]!.objects.find(object => object.id === "svg-picture") as GraphicObject;
  // The saved picture is still the SVG it was made from, embedded bitmap and all.
  expect(atob(picture.data.image!.dataBase64)).toContain(svg.match(/href="([^"]*)"/)![1]);
  native.invoke.mockResolvedValue({ bytes: [1], width: 1, height: 1, warnings: [] });
  webview.rasterize.mockImplementation(async (request: SvgPictureRasterRequest) => pngOfSize(request.pixelWidth, request.pixelHeight));
  const state = createDefaultExportDialogState(document);
  await createDialogExportResult(document, { ...state, format: "png", presentation: undefined, raster: { ...state.raster, scale } });
  const [command, { request }] = native.invoke.mock.calls.at(-1)!;
  expect(command).toBe("rasterize_svg");
  const image = new DOMParser().parseFromString(request.svg, "image/svg+xml").querySelector("image")!;
  return {
    rasterized: webview.rasterize.mock.calls.map(([call]) => ({
      svgIsThePicture: call.svg === svg, width: call.width, height: call.height, pixelWidth: call.pixelWidth, pixelHeight: call.pixelHeight
    })),
    href: image.getAttribute("href"),
    id: image.getAttribute("id"),
    pictures: (request.pictures as { id: string; width: number; height: number; rgbaBase64: string }[]).map(entry => ({
      id: entry.id, width: entry.width, height: entry.height,
      rgba: Uint8Array.from(atob(entry.rgbaBase64), char => char.charCodeAt(0))
    }))
  };
}

describe("native raster export of a saved SVG picture that embeds a bitmap", () => {
  it.each([
    ["a PNG data URL", `data:image/png;base64,${picturePngBase64}`],
    ["a PNG data URL with a charset parameter", `data:image/png;charset=utf-8;base64,${picturePngBase64}`]
  ])("prepares the same bitmap as before through %s, at 1x and 3x", async (_label, href) => {
    stubWebviewDecoder([10, 20, 30, 255]);
    const svg = bitmapSvg(href);
    for (const [scale, pixelWidth, pixelHeight] of [[1, 60, 30], [3, 180, 90]] as const) {
      const prepared = await exportPng(svg, scale);
      // The picture is rasterised once, at its frame size times the export scale, from its own SVG.
      expect(prepared.rasterized).toEqual([{ svgIsThePicture: true, width: 60, height: 30, pixelWidth, pixelHeight }]);
      // Rust gets that raster as RGBA pixels behind an empty stand-in, never the PNG or the SVG.
      expect(prepared.pictures).toHaveLength(1);
      const [picture] = prepared.pictures;
      expect(picture).toMatchObject({ id: prepared.id, width: pixelWidth, height: pixelHeight });
      expect(picture!.rgba).toHaveLength(pixelWidth * pixelHeight * 4);
      expect([...picture!.rgba.subarray(0, 8)]).toEqual([10, 20, 30, 255, 10, 20, 30, 255]);
      expect(prepared.href).toBe(`data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='${pixelWidth}'%20height='${pixelHeight}'`
        + `%3E%3Cpath%20id='${prepared.id}'%20d='M0%200H1V1H0Z'%20fill='none'/%3E%3C/svg%3E`);
      webview.rasterize.mockClear();
    }
  });
});
