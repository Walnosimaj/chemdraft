/**
 * The display memory limit: how many of a document's pictures the canvas shows.
 *
 * Every picture the canvas shows costs the window a decoded surface of about width × height × 4 bytes
 * (RGBA), whatever the size of its file: a 1-bit or palette PNG of 8192 × 8192 pixels is a few
 * kilobytes on disk and 256 MiB on screen. The per-picture limits (`MAX_IMAGE_SIDE`,
 * `MAX_IMAGE_DECODED_BYTES`) bound each picture; this limit bounds their total in one document.
 *
 * Pictures are admitted in document order (page order, then drawing order on the page), each one if
 * its cost fits in what is left of `PICTURE_DISPLAY_MEMORY_LIMIT_BYTES`, so the same document always
 * shows the same pictures. A picture that does not fit is drawn as a placeholder box at its own frame,
 * and the canvas says how many pictures are not shown because of the limit.
 *
 * Display only. The document is not changed: the pictures, their data, selection, hit testing,
 * undo, saving and every export (which writes every picture, as before) never consult this.
 *
 * The cost is the larger of the picture's stored pixel size (`pixelWidth` × `pixelHeight`, the size
 * the per-picture limit checks) and the size its own data decodes to (`pictureIntrinsicPixelCount`:
 * a PNG's IHDR; for an SVG picture, its root's drawing size, read with the importer's XML parser),
 * × 4. The stored size alone can understate a picture: it and the data's header are checked apart,
 * and the picture builder takes size overrides, while the webview decodes the data at its header's
 * size. A picture whose data cannot be read is charged by its stored size.
 *
 * SVG pictures are charged by their drawing size; bitmaps embedded inside an SVG picture are not
 * counted yet. (A kept JPEG's SVG is written at the JPEG's frame size, so it is charged that.)
 *
 * Object ids are unique on a page, not in the document, so each picture is known by its page id and
 * object id together (`pictureDisplayKey`, `isPictureShown`).
 */
import type { DocumentObject, ImageObjectData } from "./schemas";
import { MAX_IMAGE_DECODED_BYTES } from "./imageInfo";
import { pictureIntrinsicPixelCount } from "./pictureDisplayIntrinsicSize";

/** The most decoded picture surface one document shows on the canvas: 1.5 GiB. Ordinary figures stay far below it. */
export const PICTURE_DISPLAY_MEMORY_LIMIT_BYTES = 1.5 * 1024 * 1024 * 1024;

/** Bytes per displayed pixel: one decoded RGBA surface. */
const DISPLAY_BYTES_PER_PIXEL = 4;

export interface PictureDisplayCandidate {
  /** The id of the page the picture is on: object ids are unique on a page, not in the document. */
  pageId: string;
  /** The picture object's id. */
  id: string;
  mimeType: ImageObjectData["mimeType"];
  /** The stored pixel size (`ImageObjectData.pixelWidth` × `pixelHeight`). */
  pixelWidth: number;
  pixelHeight: number;
  /** The pixel count the picture's data decodes to, from its headers; undefined when they cannot be read. */
  intrinsicPixels?: number;
}

/** A picture's place in the document: its page and its object id. */
export interface PictureDisplayRef {
  pageId: string;
  objectId: string;
}

export interface PictureDisplayPlan {
  /** The pictures the canvas shows, by `pictureDisplayKey(pageId, objectId)`; ask with `isPictureShown`. */
  shownKeys: ReadonlySet<string>;
  /** The pictures drawn as placeholder boxes because of the limit, in document order. */
  skipped: readonly PictureDisplayRef[];
  /** How many pictures in the document are not shown because of the limit (`skipped.length`). */
  skippedCount: number;
  /** Decoded bytes the shown pictures take together. */
  shownBytes: number;
}

/** The key one picture has in `PictureDisplayPlan.shownKeys`: its page id and object id, unambiguously joined. */
export function pictureDisplayKey(pageId: string, objectId: string): string {
  return JSON.stringify([pageId, objectId]);
}

/** Whether the canvas shows the picture `objectId` on page `pageId`. */
export function isPictureShown(plan: PictureDisplayPlan, pageId: string, objectId: string): boolean {
  return plan.shownKeys.has(pictureDisplayKey(pageId, objectId));
}

/**
 * The decoded surface one picture takes on the canvas: the larger of its stored pixel count and the
 * pixel count its data decodes to (`intrinsicPixels`, when known), × 4 bytes. A stored size that is
 * not a positive finite number (a document the schema did not check) counts as the most one picture
 * may take, so it can never slip through uncounted.
 */
export function pictureDisplayCostBytes(picture: Pick<PictureDisplayCandidate, "pixelWidth" | "pixelHeight" | "intrinsicPixels">): number {
  const { pixelWidth, pixelHeight, intrinsicPixels } = picture;
  const stored = !Number.isFinite(pixelWidth) || !Number.isFinite(pixelHeight) || pixelWidth <= 0 || pixelHeight <= 0
    ? MAX_IMAGE_DECODED_BYTES
    : pixelWidth * pixelHeight * DISPLAY_BYTES_PER_PIXEL;
  const intrinsic = intrinsicPixels !== undefined && Number.isFinite(intrinsicPixels) && intrinsicPixels > 0
    ? intrinsicPixels * DISPLAY_BYTES_PER_PIXEL : 0;
  return Math.max(stored, intrinsic);
}

/**
 * The pictures on `pages`, in page order and then drawing order (each page's object order), each with
 * the pixel count its data decodes to (read once per picture data and cached).
 */
export function pictureDisplayCandidates(pages: ReadonlyArray<{ id: string; objects: readonly DocumentObject[] }>): PictureDisplayCandidate[] {
  const candidates: PictureDisplayCandidate[] = [];
  for (const page of pages) {
    for (const object of page.objects) {
      if (object.type !== "graphic" || object.graphicKind !== "image" || !object.data.image) continue;
      const image = object.data.image;
      const intrinsicPixels = pictureIntrinsicPixelCount(image);
      candidates.push({ pageId: page.id, id: object.id, mimeType: image.mimeType, pixelWidth: image.pixelWidth, pixelHeight: image.pixelHeight,
        ...(intrinsicPixels === undefined ? {} : { intrinsicPixels }) });
    }
  }
  return candidates;
}

/**
 * Which pictures to show: each picture in the order given is shown when its cost fits in what is left
 * of `limitBytes`, and drawn as a placeholder box otherwise (a later, smaller picture may still fit).
 * A total exactly at the limit fits. Pure: the same list always gives the same answer.
 */
export function planPictureDisplay(
  pictures: readonly PictureDisplayCandidate[],
  limitBytes: number = PICTURE_DISPLAY_MEMORY_LIMIT_BYTES
): PictureDisplayPlan {
  const shownKeys = new Set<string>();
  const skipped: PictureDisplayRef[] = [];
  let shownBytes = 0;
  for (const picture of pictures) {
    const cost = pictureDisplayCostBytes(picture);
    if (shownBytes + cost <= limitBytes) {
      shownKeys.add(pictureDisplayKey(picture.pageId, picture.id));
      shownBytes += cost;
    } else {
      skipped.push({ pageId: picture.pageId, objectId: picture.id });
    }
  }
  return { shownKeys, skipped, skippedCount: skipped.length, shownBytes };
}

/** `planPictureDisplay` for the pictures on `pages` (a document's pages, all of them), in document order. */
export function planDocumentPictureDisplay(
  pages: ReadonlyArray<{ id: string; objects: readonly DocumentObject[] }>,
  limitBytes: number = PICTURE_DISPLAY_MEMORY_LIMIT_BYTES
): PictureDisplayPlan {
  return planPictureDisplay(pictureDisplayCandidates(pages), limitBytes);
}

/** The canvas notice: how many pictures are not shown because of the display memory limit. */
export function pictureDisplayLimitNotice(skippedCount: number): string | undefined {
  if (skippedCount <= 0) return undefined;
  const pictures = skippedCount === 1 ? "1 picture is" : `${skippedCount} pictures are`;
  return `${pictures} not shown because of the display memory limit (1.5 GiB of pictures per document). `
    + "They stay in the document and are saved and exported as usual.";
}
