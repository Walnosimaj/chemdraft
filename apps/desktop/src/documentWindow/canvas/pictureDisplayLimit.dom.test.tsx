// @vitest-environment jsdom
//
// The display memory limit on the canvas (chem-core's pictureDisplayBudget.ts): past 1.5 GiB of decoded
// picture surface, later pictures are drawn as placeholder boxes, earlier ones as pictures, and one
// notice says how many are not shown. The document itself (its data, selection, saving and export)
// is untouched.

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createImageGraphicObject, serializeDocument, type ChemDraftDocument, type GraphicObject } from "@chemdraft/chem-core";
import { MainWindow } from "../../MainWindow";
import { createPhase4Document, exportPhase4Svg, selectDocumentObjects } from "../../documentWorkflow";
import { createArtTransformDragPreviewProxies } from "./artTransformPreviewSvg";
import { documentPictureDisplayStatus, planCanvasPictureDisplay } from "./pictureDisplayLimit";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const pageRect = { x: 0, y: 0, left: 0, top: 0, right: 792, bottom: 612, width: 792, height: 612, toJSON: () => ({}) } as DOMRect;

/**
 * A PNG of `width` × `height` pixels whose file is a few dozen bytes: the picture checks read its chunk
 * framing, never its pixels. `pixelsPerMeter` keeps a large picture's frame small on the page.
 */
function png(width: number, height: number, bitDepth: number, colorType: number, pixelsPerMeter?: number): string {
  const chunks: { type: string; data: number[] }[] = [];
  const u32 = (value: number) => [value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
  chunks.push({ type: "IHDR", data: [...u32(width), ...u32(height), bitDepth, colorType, 0, 0, 0] });
  if (pixelsPerMeter) chunks.push({ type: "pHYs", data: [...u32(pixelsPerMeter), ...u32(pixelsPerMeter), 1] });
  if (colorType === 3) chunks.push({ type: "PLTE", data: [0, 0, 0, 255, 255, 255] });
  chunks.push({ type: "IDAT", data: [1, 2, 3] });
  chunks.push({ type: "IEND", data: [] });
  const bytes = [137, 80, 78, 71, 13, 10, 26, 10];
  for (const chunk of chunks) {
    bytes.push(...u32(chunk.data.length), ...[...chunk.type].map(character => character.charCodeAt(0)), ...chunk.data, 0, 0, 0, 0);
  }
  return Buffer.from(bytes).toString("base64");
}

function picture(id: string, index: number, width: number, height: number, bitDepth: number, colorType: number, pixelsPerMeter?: number,
  stored?: { pixelWidth: number; pixelHeight: number }): GraphicObject {
  return createImageGraphicObject({ id, mimeType: "image/png", dataBase64: png(width, height, bitDepth, colorType, pixelsPerMeter),
    center: { x: 80 + (index % 6) * 110, y: 120 + Math.floor(index / 6) * 120 }, ...stored });
}

/**
 * Seven 8192 × 8192 pictures (1-bit and palette PNGs, 256 MiB each on screen): six fill 1.5 GiB exactly.
 * With `stored`, each picture's stored pixel size says something else than its PNG header.
 */
function largePictureDocument(stored?: { pixelWidth: number; pixelHeight: number }): ChemDraftDocument {
  const document = createPhase4Document("Many large pictures");
  document.pages[0]!.objects = largePictures(7, stored);
  return document;
}

function largePictures(count: number, stored?: { pixelWidth: number; pixelHeight: number }, prefix = "big"): GraphicObject[] {
  return Array.from({ length: count }, (_, index) =>
    picture(`${prefix}-${index}`, index, 8192, 8192, index % 2 ? 8 : 1, index % 2 ? 3 : 0, 3_000_000, stored));
}

/** A second page holding `objects`. */
function withSecondPage(document: ChemDraftDocument, objects: GraphicObject[]): ChemDraftDocument {
  document.pages.push({ ...structuredClone(document.pages[0]!), id: "page-two", objects });
  return document;
}

describe("display memory limit on the canvas", { timeout: 30_000 }, () => {
  let container: HTMLDivElement;
  let root: Root;
  const captureMethods = {
    setPointerCapture: Element.prototype.setPointerCapture,
    releasePointerCapture: Element.prototype.releasePointerCapture,
    hasPointerCapture: Element.prototype.hasPointerCapture
  };

  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    vi.stubGlobal("Image", class { src = ""; async decode() {} });
    Element.prototype.setPointerCapture = () => {};
    Element.prototype.releasePointerCapture = () => {};
    Element.prototype.hasPointerCapture = () => false;
    window.history.replaceState(null, "", "/?agentBridge=1");
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    window.history.replaceState(null, "", "/");
    delete window.__CHEMDRAFT_AGENT__;
    Object.assign(Element.prototype, captureMethods);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function render(initialDocument: ChemDraftDocument) {
    await act(async () => root.render(createElement(MainWindow, {
      initialDocument, initialActiveToolCommandId: "tool.select", initialCrosshairsVisible: false,
      initialPaletteMode: "hidden", initialRulersVisible: false, nativePalette: true
    })));
    container.querySelector<HTMLElement>(".page")!.getBoundingClientRect = () => pageRect;
    const canvas = container.querySelector<HTMLElement>(".canvas-region")!;
    canvas.getBoundingClientRect = () => pageRect;
    Object.defineProperties(canvas, { clientWidth: { value: 792 }, clientHeight: { value: 612 } });
  }

  const snapshot = () => window.__CHEMDRAFT_AGENT__!.snapshot().document;
  /** The painted copy of one object: its ordered SVG run on the page surface. */
  const visual = (id: string) => container.querySelector(`[data-page-svg-object-visual="${id}"]`)!;
  const notices = () => container.querySelectorAll("[data-picture-display-limit-notice]");

  function pointer(target: EventTarget, type: string, x: number, y: number) {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === "pointerup" ? 0 : 1, clientX: x, clientY: y });
    Object.defineProperties(event, { pointerId: { value: 1 }, pointerType: { value: "mouse" }, isPrimary: { value: true } });
    target.dispatchEvent(event);
  }

  it("draws pictures past the limit as placeholder boxes at their frames, earlier ones as pictures, with one notice", async () => {
    const original = largePictureDocument();
    const pictures = original.pages[0]!.objects as GraphicObject[];
    expect(pictures.every(object => object.data.image!.dataBase64.length < 200)).toBe(true);
    const before = structuredClone(original);
    await render(original);

    for (const object of pictures.slice(0, 6)) {
      const image = visual(object.id).querySelector(".graphic-glyph-image")!;
      expect(image.getAttribute("href")).toBe(`data:image/png;base64,${object.data.image!.dataBase64}`);
      expect(visual(object.id).querySelector("[data-picture-display]")).toBeNull();
    }
    const skipped = pictures[6]!;
    const placeholder = visual(skipped.id).querySelector(".graphic-glyph-picture-placeholder")!;
    expect(visual(skipped.id).querySelector(".graphic-glyph-image")).toBeNull();
    expect(placeholder.closest("[data-picture-display]")!.getAttribute("data-picture-display")).toBe("memory-limit");
    // The box fills the picture's own frame.
    expect(placeholder.getAttribute("width")).toBe(String(skipped.width));
    expect(placeholder.getAttribute("height")).toBe(String(skipped.height));
    const frame = placeholder.closest("svg")!.parentElement!.closest("svg")!;
    expect([frame.getAttribute("x"), frame.getAttribute("y")]).toEqual([String(skipped.x), String(skipped.y)]);
    expect(visual(skipped.id).textContent).toContain("Picture not shown (memory limit)");
    // The rounded, stroked box is only drawn; the hit target is a transparent, unstroked rectangle exactly at the frame.
    expect(placeholder.getAttribute("pointer-events")).toBe("none");
    const hit = visual(skipped.id).querySelector(".graphic-glyph-picture-placeholder-hit")!;
    expect(["x", "y", "width", "height"].map(name => Number(hit.getAttribute(name)))).toEqual([0, 0, skipped.width, skipped.height]);
    expect(hit.getAttribute("rx")).toBeNull();
    expect([hit.getAttribute("fill"), hit.getAttribute("stroke"), hit.getAttribute("stroke-width"), hit.getAttribute("pointer-events")])
      .toEqual(["transparent", "none", "0", "fill"]);
    // The glyph maps its local frame onto the object frame one to one, so the hit rectangle is the frame on the page.
    const glyph = placeholder.closest("svg")!;
    expect(glyph.getAttribute("viewBox")).toBe(`0 0 ${skipped.width} ${skipped.height}`);
    expect(glyph.getAttribute("width")).toBeNull();
    expect([frame.getAttribute("width"), frame.getAttribute("height")]).toEqual([String(skipped.width), String(skipped.height)]);

    expect(notices()).toHaveLength(1);
    expect(notices()[0]!.textContent).toMatch(/^1 picture is not shown because of the display memory limit/);
    // A status notice pinned to the canvas viewport, outside the scrolled and zoomed page.
    expect(notices()[0]!.getAttribute("role")).toBe("status");
    expect(notices()[0]!.parentElement).toBe(container.querySelector(".canvas-region")!.parentElement);
    expect(notices()[0]!.closest(".canvas-region, .page")).toBeNull();

    // Only the painted copy can show a picture: the invisible edit-chrome copy carries no pixels at all.
    expect(container.querySelectorAll(".graphic-glyph-image")).toHaveLength(6);
    expect(container.querySelectorAll('.document-object-overlay [data-picture-display="none"]')).toHaveLength(7);

    // The document is unchanged: every picture and its data stay, and saving writes them all.
    expect(snapshot()).toEqual(before);
    expect(serializeDocument(snapshot())).toBe(serializeDocument(before));

    // A placeholder still takes the picture's hits: clicking it selects the picture.
    await act(async () => {
      pointer(hit, "pointerdown", skipped.x + 5, skipped.y + 5);
      pointer(container.querySelector(".page")!, "pointerup", skipped.x + 5, skipped.y + 5);
    });
    expect(snapshot().selection.objectIds).toEqual([skipped.id]);
    expect(snapshot().pages).toEqual(before.pages);
  });

  it("exports every picture, the ones the canvas does not show included", async () => {
    const document = largePictureDocument();
    const svg = new DOMParser().parseFromString((await exportPhase4Svg(document)).contents, "image/svg+xml");
    const objects = document.pages[0]!.objects as GraphicObject[];
    // One exported picture under each picture object's own id, so a dropped picture fails here even when
    // another picture carries the same data.
    for (const object of objects) {
      const groups = svg.querySelectorAll(`[data-object-id="${object.id}"]`);
      expect(groups).toHaveLength(1);
      const images = groups[0]!.querySelectorAll("image");
      expect(images).toHaveLength(1);
      expect(images[0]!.getAttribute("href")).toBe(`data:image/png;base64,${object.data.image!.dataBase64}`);
    }
    expect(svg.querySelectorAll("image")).toHaveLength(objects.length);
  });

  it("drags a picture the canvas does not show as its bounds, and a shown one as its picture", () => {
    const document = largePictureDocument();
    const proxies = createArtTransformDragPreviewProxies(document, ["big-6", "big-0"], 1)!;
    expect(proxies["big-6"]).toMatchObject({ kind: "bounds" });
    expect(proxies["big-6"]!.imageUrl).toBeUndefined();
    expect(proxies["big-0"]).toMatchObject({ kind: "svg-image" });
  });

  it("knows a picture by its page and id: the same id on a second page past the limit drags as its bounds", () => {
    // Page one: six pictures that fill the limit. Page two: a picture with the id of page one's first one.
    const document = withSecondPage(createPhase4Document("Two pages"), largePictures(1));
    document.pages[0]!.objects = largePictures(6);
    expect(createArtTransformDragPreviewProxies(document, ["big-0"], 1, "page-two")!["big-0"]).toMatchObject({ kind: "bounds" });
    expect(createArtTransformDragPreviewProxies(document, ["big-0"], 1, document.pages[0]!.id)!["big-0"]).toMatchObject({ kind: "svg-image" });
    // Without a page, the first page holding the id, as the editor finds it.
    expect(createArtTransformDragPreviewProxies(document, ["big-0"], 1)!["big-0"]).toMatchObject({ kind: "svg-image" });

    const plan = planCanvasPictureDisplay(document.pages[0]!, document.pages);
    expect(plan.skipped).toEqual([{ pageId: "page-two", objectId: "big-0" }]);
  });

  it("counts the pictures not shown on every page of the document", () => {
    // Page one: seven pictures, one past the limit. Page two: two more, both past it.
    const document = withSecondPage(largePictureDocument(), largePictures(2, undefined, "later"));
    const status = documentPictureDisplayStatus(document);
    expect(status.skippedCount).toBe(3);
    expect(status.notice).toMatch(/^3 pictures are not shown because of the display memory limit/);
    expect(planCanvasPictureDisplay(document.pages[0]!, document.pages).skippedCount).toBe(3);
    // The displayed page's copy stands in for its document page, and decides nothing else.
    const displayed = { ...document.pages[0]!, objects: document.pages[0]!.objects.slice(0, 6) };
    expect(planCanvasPictureDisplay(displayed, document.pages).skipped)
      .toEqual([{ pageId: "page-two", objectId: "later-0" }, { pageId: "page-two", objectId: "later-1" }]);
    expect(documentPictureDisplayStatus(createPhase4Document("Empty"))).toEqual({ skippedCount: 0 });
  });

  it("gives the document-wide count in the canvas notice, as MainWindow mounts the canvas", async () => {
    // Page one: seven pictures, one past the limit. Page two (not the page shown): two more, both past it.
    await render(withSecondPage(largePictureDocument(), largePictures(2, undefined, "later")));
    expect(notices()).toHaveLength(1);
    expect(notices()[0]!.getAttribute("data-picture-display-limit-notice")).toBe("3");
    expect(notices()[0]!.textContent).toMatch(/^3 pictures are not shown because of the display memory limit/);
    expect(container.querySelectorAll('[data-picture-display="memory-limit"]').length).toBeGreaterThan(0);
  });

  it("shows the notice on the first page when every picture not shown is on a later page", async () => {
    // Page one: six pictures that fill the limit exactly, all shown. Page two: two more, neither shown.
    const document = withSecondPage(createPhase4Document("Two pages"), largePictures(2, undefined, "later"));
    document.pages[0]!.objects = largePictures(6);
    await render(document);
    for (const object of document.pages[0]!.objects) expect(visual(object.id).querySelector(".graphic-glyph-image")).not.toBeNull();
    expect(container.querySelector('.page [data-picture-display="memory-limit"]')).toBeNull();
    expect(notices()).toHaveLength(1);
    expect(notices()[0]!.textContent).toMatch(/^2 pictures are not shown because of the display memory limit/);
  });

  it("reads no picture data again when a picture is nudged", async () => {
    const original = largePictureDocument();
    const document = selectDocumentObjects(original, original.pages[0]!.id, ["big-0"]);
    await render(document);
    const before = snapshot().pages[0]!.objects.find(object => object.id === "big-0")!;
    const atob = vi.spyOn(globalThis, "atob");
    const engine = Uint8Array as unknown as { fromBase64?: (value: string) => Uint8Array };
    const fromBase64 = engine.fromBase64 ? vi.spyOn(engine as { fromBase64: (value: string) => Uint8Array }, "fromBase64") : undefined;
    const canvas = container.querySelector<HTMLElement>(".canvas-region")!;
    await act(async () => canvas.focus());
    await act(async () => { canvas.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })); });
    const after = snapshot().pages[0]!.objects.find(object => object.id === "big-0")!;
    expect(after.x).toBe(before.x + 1);
    expect(atob).not.toHaveBeenCalled();
    expect(fromBase64?.mock.calls.length ?? 0).toBe(0);
    // The same pictures are shown after the nudge, and the same one is a placeholder.
    expect(visual("big-6").querySelector('[data-picture-display="memory-limit"]')).not.toBeNull();
    expect(container.querySelectorAll(".graphic-glyph-image")).toHaveLength(6);
  });

  it("charges pictures stored smaller than their data by the data's own size", async () => {
    // Seven 8192 × 8192 PNGs whose stored size says 1 × 1: the seventh is still a placeholder.
    const document = largePictureDocument({ pixelWidth: 1, pixelHeight: 1 });
    const pictures = document.pages[0]!.objects as GraphicObject[];
    expect(pictures.every(object => object.data.image!.pixelWidth === 1 && object.data.image!.pixelHeight === 1)).toBe(true);
    const before = structuredClone(document);
    await render(document);
    for (const object of pictures.slice(0, 6)) expect(visual(object.id).querySelector(".graphic-glyph-image")).not.toBeNull();
    expect(visual("big-6").querySelector('[data-picture-display="memory-limit"]')).not.toBeNull();
    expect(visual("big-6").querySelector(".graphic-glyph-image")).toBeNull();
    expect(notices()).toHaveLength(1);
    // The stored size is left as it is.
    expect(snapshot()).toEqual(before);
  });

  it("shows every picture of an ordinary multi-picture figure, with no notice", async () => {
    const document = createPhase4Document("Ordinary figure");
    // Twelve 4000 × 3000 photographs: about 550 MiB on screen together, far below the limit.
    document.pages[0]!.objects = Array.from({ length: 12 }, (_, index) => picture(`photo-${index}`, index, 4000, 3000, 8, 6, 60_000));
    const before = structuredClone(document);
    await render(document);
    for (const object of document.pages[0]!.objects) {
      expect(visual(object.id).querySelector(".graphic-glyph-image")).not.toBeNull();
    }
    expect(container.querySelector('[data-picture-display="memory-limit"]')).toBeNull();
    expect(notices()).toHaveLength(0);
    expect(snapshot()).toEqual(before);
  });
});
