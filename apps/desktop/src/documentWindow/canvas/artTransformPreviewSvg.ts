import {
  type ChemDraftDocument, type DocumentObject, type GraphicObject, type PictureDisplayPlan, isPictureShown, planDocumentPictureDisplay
} from "@chemdraft/chem-core";
import { type NativeArtPaintPlan, type NativeArtVisualPlan, planNativeArtVisual } from "@chemdraft/layout-engine";
import { formatSvgNumber } from "../canvasPrimitives";
import { graphicObjectIsFreehandPath } from "../documentLookup";
import type { ArtTransformDragPreviewProxy } from "./artTransformDragPreview";
import { svgEffectFilterRegionForPlan } from "./svgEffectRegion";

const ART_TRANSFORM_DRAG_PREVIEW_BOUNDS_ONLY = false;

/**
 * Drag previews for `objectIds`, the objects on page `pageId` (object ids are unique on a page, not in
 * the document); without `pageId`, each object on the first page that holds its id, as
 * `findDocumentObject` finds it (the editor's page comes first).
 */
export function createArtTransformDragPreviewProxies(
  document: ChemDraftDocument,
  objectIds: readonly string[],
  viewportScale: number,
  pageId?: string
): Record<string, ArtTransformDragPreviewProxy> | undefined {
  if (objectIds.length === 0) {
    return undefined;
  }

  const proxies: Record<string, ArtTransformDragPreviewProxy> = {};
  let pictureDisplay: PictureDisplayPlan | undefined;
  for (const objectId of objectIds) {
    const found = findPageObject(document, objectId, pageId);
    if (!found || found.object.type !== "graphic") {
      return undefined;
    }
    const object = found.object;
    if (object.graphicKind === "image" && object.data.image) {
      // A picture the display memory limit draws as a placeholder box drags as its bounds: the drag
      // must not decode the pixels the canvas turned away.
      pictureDisplay ??= planDocumentPictureDisplay(document.pages);
      if (!isPictureShown(pictureDisplay, found.pageId, object.id)) {
        proxies[objectId] = { kind: "bounds", width: Math.max(1, object.width), height: Math.max(1, object.height), rasterScale: Math.max(0.25, viewportScale) };
        continue;
      }
    }
    proxies[objectId] = createGraphicArtTransformDragPreviewProxy(object, viewportScale);
  }

  return proxies;
}

/** The object `objectId` on page `pageId`, or on the first page holding that id when no page is given, with its page's id. */
function findPageObject(document: ChemDraftDocument, objectId: string, pageId: string | undefined): { pageId: string; object: DocumentObject } | undefined {
  for (const page of document.pages) {
    if (pageId !== undefined && page.id !== pageId) continue;
    const object = page.objects.find(candidate => candidate.id === objectId);
    if (object) return { pageId: page.id, object };
  }
  return undefined;
}

function createGraphicArtTransformDragPreviewProxy(
  object: GraphicObject,
  viewportScale: number
): ArtTransformDragPreviewProxy {
  const rasterScale = Math.max(0.25, viewportScale);
  if (ART_TRANSFORM_DRAG_PREVIEW_BOUNDS_ONLY) {
    return {
      kind: "bounds",
      width: Math.max(1, object.width),
      height: Math.max(1, object.height),
      rasterScale
    };
  }

  const preview = graphicArtTransformPreviewSvgDataUrl(object);
  return preview
    ? { kind: "svg-image", ...preview, rasterScale }
    : { kind: "bounds", width: Math.max(1, object.width), height: Math.max(1, object.height), rasterScale };
}

export function graphicArtTransformPreviewSvgDataUrl(object: GraphicObject): {
  imageUrl: string;
  width: number;
  height: number;
} | undefined {
  if (object.graphicKind === "image" && object.data.image) {
    return {
      imageUrl: `data:${object.data.image.mimeType};base64,${object.data.image.dataBase64}`,
      width: object.width, height: object.height
    };
  }
  try {
    const plan = planNativeArtVisual(object, { coordinateSpace: "local" });
    const width = Math.max(1, plan.width);
    const height = Math.max(1, plan.height);
    const freehandPath = graphicObjectIsFreehandPath(object);
    const fillPaintId = `preview-fill-${object.id}`;
    const strokePaintId = `preview-stroke-${object.id}`;
    const glossPaintId = `preview-gloss-${object.id}`;
    const effectFilterId = `preview-effects-${object.id}`;
    const strokeAttrs = [
      previewSvgPaintAttrs("stroke", plan.stroke.paint, strokePaintId),
      `stroke-width="${xmlAttributeValue(plan.stroke.width)}"`,
      plan.stroke.dasharray ? `stroke-dasharray="${xmlAttributeValue(plan.stroke.dasharray)}"` : "",
      `stroke-linecap="${xmlAttributeValue(plan.stroke.lineCap)}"`,
      `stroke-linejoin="${xmlAttributeValue(plan.stroke.lineJoin)}"`,
      `stroke-miterlimit="${xmlAttributeValue(plan.stroke.miterLimit)}"`,
      `vector-effect="${plan.projectionTransform ? "none" : "non-scaling-stroke"}"`
    ].filter(Boolean).join(" ");
    const fillAttrs = plan.fill.mode === "gloss" && plan.glossGradient
      ? previewSvgGlossPaintAttrs(glossPaintId, plan.fill.opacity)
      : previewSvgPaintAttrs("fill", plan.fill.paint, fillPaintId);
    const definitions = [
      plan.fill.mode === "gloss" && plan.glossGradient
        ? previewSvgGlossDefinition(plan.glossGradient, glossPaintId)
        : previewSvgPaintDefinition(plan.fill.paint, fillPaintId),
      previewSvgPaintDefinition(plan.stroke.paint, strokePaintId),
      previewSvgEffectDefinition(plan, effectFilterId)
    ].filter(Boolean).join("");
    const pathD = plan.visiblePathD ?? plan.pathD;
    const projectionTransform = plan.projectionTransform
      ? ` transform="${xmlAttributeValue(plan.projectionTransform)}"`
      : "";
    let body = "";
    const closedFillEffectSource = plan.capabilities.supportsFill && !plan.capabilities.isOpenStroke;
    const pathFillEffectSource = freehandPath || closedFillEffectSource || !plan.capabilities.supportsStroke;

    if (plan.projectedShapePathD) {
      body = [
        previewSvgEffectSourcePath(plan, effectFilterId, plan.projectedShapePathD, closedFillEffectSource),
        `<path d="${xmlAttributeValue(plan.projectedShapePathD)}" ${fillAttrs} ${strokeAttrs}/>`
      ].filter(Boolean).join("");
    } else if (object.graphicKind === "path" && pathD) {
      const pathFillAttrs = freehandPath || plan.capabilities.supportsFill
        ? fillAttrs
        : `fill="none"`;
      body = [
        previewSvgEffectSourcePath(plan, effectFilterId, pathD, pathFillEffectSource, projectionTransform),
        `<path d="${xmlAttributeValue(pathD)}" ${pathFillAttrs} ${strokeAttrs}${projectionTransform}/>`
      ].filter(Boolean).join("");
    } else if (object.graphicKind === "line" && plan.visibleLine) {
      body = [
        previewSvgEffectSourceLine(plan, effectFilterId, plan.visibleLine, projectionTransform),
        `<line x1="${xmlAttributeValue(plan.visibleLine.x1)}" y1="${xmlAttributeValue(plan.visibleLine.y1)}" x2="${xmlAttributeValue(plan.visibleLine.x2)}" y2="${xmlAttributeValue(plan.visibleLine.y2)}" fill="none" ${strokeAttrs}${projectionTransform}/>`
      ].filter(Boolean).join("");
    } else if (object.graphicKind === "rect") {
      const rectGeometry = `x="${xmlAttributeValue(plan.stroke.width / 2)}" y="${xmlAttributeValue(plan.stroke.width / 2)}" width="${xmlAttributeValue(Math.max(width - plan.stroke.width, 0.5))}" height="${xmlAttributeValue(Math.max(height - plan.stroke.width, 0.5))}" rx="${xmlAttributeValue(plan.cornerRadius)}" ry="${xmlAttributeValue(plan.cornerRadius)}"`;
      body = [
        previewSvgEffectSourceShape(plan, effectFilterId, "rect", rectGeometry, closedFillEffectSource, projectionTransform),
        `<rect ${rectGeometry} ${fillAttrs} ${strokeAttrs}${projectionTransform}/>`
      ].filter(Boolean).join("");
    } else if (object.graphicKind === "ellipse") {
      const ellipseGeometry = `cx="${xmlAttributeValue(width / 2)}" cy="${xmlAttributeValue(height / 2)}" rx="${xmlAttributeValue(Math.max(width / 2 - plan.stroke.width / 2, 0.5))}" ry="${xmlAttributeValue(Math.max(height / 2 - plan.stroke.width / 2, 0.5))}"`;
      body = [
        previewSvgEffectSourceShape(plan, effectFilterId, "ellipse", ellipseGeometry, closedFillEffectSource, projectionTransform),
        `<ellipse ${ellipseGeometry} ${fillAttrs} ${strokeAttrs}${projectionTransform}/>`
      ].filter(Boolean).join("");
    }

    if (!body) {
      return undefined;
    }

    const opacity = plan.opacity === 1 ? "" : ` opacity="${xmlAttributeValue(plan.opacity)}"`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${xmlAttributeValue(width)}" height="${xmlAttributeValue(height)}" viewBox="0 0 ${xmlAttributeValue(width)} ${xmlAttributeValue(height)}"${opacity}>${definitions}${body}${previewSvgSketchEffects(plan, object.id)}</svg>`;
    return {
      imageUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
      width,
      height
    };
  } catch {
    return undefined;
  }
}

function previewSvgPaintAttrs(
  attribute: "fill" | "stroke",
  paint: NativeArtPaintPlan,
  id: string
): string {
  if (paint.kind === "none") {
    return `${attribute}="none"`;
  }
  if (paint.kind === "solid") {
    return [
      `${attribute}="${xmlAttributeValue(paint.color)}"`,
      paint.opacity === 1 ? "" : `${attribute}-opacity="${xmlAttributeValue(paint.opacity)}"`
    ].filter(Boolean).join(" ");
  }
  return `${attribute}="url(#${xmlAttributeValue(id)})"`;
}

function previewSvgPaintDefinition(paint: NativeArtPaintPlan, id: string): string {
  if (paint.kind === "linear-gradient") {
    return `<defs><linearGradient id="${xmlAttributeValue(id)}" x1="${xmlAttributeValue(paint.x1)}" y1="${xmlAttributeValue(paint.y1)}" x2="${xmlAttributeValue(paint.x2)}" y2="${xmlAttributeValue(paint.y2)}"${previewSvgGradientTransformAttr(paint.gradientTransform)} gradientUnits="userSpaceOnUse">${previewSvgGradientStops(paint.stops)}</linearGradient></defs>`;
  }
  if (paint.kind === "radial-gradient") {
    return `<defs><radialGradient id="${xmlAttributeValue(id)}" cx="${xmlAttributeValue(paint.cx)}" cy="${xmlAttributeValue(paint.cy)}" r="${xmlAttributeValue(paint.r)}"${typeof paint.fx === "number" ? ` fx="${xmlAttributeValue(paint.fx)}"` : ""}${typeof paint.fy === "number" ? ` fy="${xmlAttributeValue(paint.fy)}"` : ""}${previewSvgGradientTransformAttr(paint.gradientTransform)} gradientUnits="userSpaceOnUse">${previewSvgGradientStops(paint.stops)}</radialGradient></defs>`;
  }
  return "";
}

function previewSvgGlossPaintAttrs(id: string, opacity: number): string {
  return [
    `fill="url(#${xmlAttributeValue(id)})"`,
    opacity === 1 ? "" : `fill-opacity="${xmlAttributeValue(opacity)}"`
  ].filter(Boolean).join(" ");
}

function previewSvgGlossDefinition(
  gradient: NonNullable<NativeArtVisualPlan["glossGradient"]>,
  id: string
): string {
  return `<defs><radialGradient id="${xmlAttributeValue(id)}" cx="${xmlAttributeValue(gradient.cx)}" cy="${xmlAttributeValue(gradient.cy)}" r="${xmlAttributeValue(gradient.r)}"${previewSvgGradientTransformAttr(gradient.gradientTransform)} gradientUnits="userSpaceOnUse">${previewSvgGradientStops(gradient.stops)}</radialGradient></defs>`;
}

function previewSvgEffectSourceAttrs(
  plan: NativeArtVisualPlan,
  effectFilterId: string,
  includeFill: boolean
): string {
  const hasFilter = plan.effects.some((effect) => effect.kind === "shadow" || effect.kind === "glow");
  if (!hasFilter) {
    return "";
  }

  const fill = includeFill && plan.fill.paint.kind !== "none" ? "#000000" : "none";
  const stroke = plan.capabilities.supportsStroke && plan.stroke.paint.kind !== "none" ? "#000000" : "none";
  return [
    `class="graphic-glyph-effect-source"`,
    `data-graphic-effect-source="true"`,
    `fill="${fill}"`,
    `stroke="${stroke}"`,
    `stroke-width="${xmlAttributeValue(plan.stroke.width)}"`,
    plan.stroke.dasharray ? `stroke-dasharray="${xmlAttributeValue(plan.stroke.dasharray)}"` : "",
    `stroke-linecap="${xmlAttributeValue(plan.stroke.lineCap)}"`,
    `stroke-linejoin="${xmlAttributeValue(plan.stroke.lineJoin)}"`,
    `stroke-miterlimit="${xmlAttributeValue(plan.stroke.miterLimit)}"`,
    `vector-effect="${plan.projectionTransform ? "none" : "non-scaling-stroke"}"`,
    `pointer-events="none"`,
    `filter="url(#${xmlAttributeValue(effectFilterId)})"`
  ].filter(Boolean).join(" ");
}

function previewSvgEffectSourcePath(
  plan: NativeArtVisualPlan,
  effectFilterId: string,
  pathD: string,
  includeFill: boolean,
  transform = ""
): string {
  const attrs = previewSvgEffectSourceAttrs(plan, effectFilterId, includeFill);
  return attrs ? `<path d="${xmlAttributeValue(pathD)}" ${attrs}${transform}/>` : "";
}

function previewSvgEffectSourceLine(
  plan: NativeArtVisualPlan,
  effectFilterId: string,
  line: NonNullable<NativeArtVisualPlan["visibleLine"]>,
  transform = ""
): string {
  const attrs = previewSvgEffectSourceAttrs(plan, effectFilterId, false);
  return attrs
    ? `<line x1="${xmlAttributeValue(line.x1)}" y1="${xmlAttributeValue(line.y1)}" x2="${xmlAttributeValue(line.x2)}" y2="${xmlAttributeValue(line.y2)}" ${attrs}${transform}/>`
    : "";
}

function previewSvgEffectSourceShape(
  plan: NativeArtVisualPlan,
  effectFilterId: string,
  tag: "ellipse" | "rect",
  geometry: string,
  includeFill: boolean,
  transform = ""
): string {
  const attrs = previewSvgEffectSourceAttrs(plan, effectFilterId, includeFill);
  return attrs ? `<${tag} ${geometry} ${attrs}${transform}/>` : "";
}

function previewSvgEffectDefinition(plan: NativeArtVisualPlan, id: string): string {
  const effects = plan.effects.filter((effect): effect is Extract<NativeArtVisualPlan["effects"][number], { kind: "shadow" | "glow" }> =>
    effect.kind === "shadow" || effect.kind === "glow"
  );
  if (effects.length === 0) {
    return "";
  }

  const children: string[] = [];
  const mergeInputs: string[] = [];
  effects.forEach((effect) => {
    if (effect.kind === "shadow") {
      const blurResult = `${id}-shadow-blur`;
      const offsetResult = `${id}-shadow-offset`;
      const floodResult = `${id}-shadow-color`;
      const result = `${id}-shadow`;
      children.push(
        `<feGaussianBlur in="SourceAlpha" stdDeviation="${xmlAttributeValue(effect.blurPx)}" result="${xmlAttributeValue(blurResult)}"/>`,
        `<feOffset in="${xmlAttributeValue(blurResult)}" dx="${xmlAttributeValue(effect.offsetX)}" dy="${xmlAttributeValue(effect.offsetY)}" result="${xmlAttributeValue(offsetResult)}"/>`,
        `<feFlood flood-color="${xmlAttributeValue(effect.color)}" flood-opacity="${xmlAttributeValue(effect.opacity)}" result="${xmlAttributeValue(floodResult)}"/>`,
        `<feComposite in="${xmlAttributeValue(floodResult)}" in2="${xmlAttributeValue(offsetResult)}" operator="in" result="${xmlAttributeValue(result)}"/>`
      );
      mergeInputs.push(result);
      return;
    }

    const spreadResult = `${id}-glow-spread`;
    const blurInput = effect.spreadPx > 0 ? spreadResult : "SourceAlpha";
    const blurResult = `${id}-glow-blur`;
    const floodResult = `${id}-glow-color`;
    const compositeResult = `${id}-glow`;
    if (effect.spreadPx > 0) {
      children.push(`<feMorphology in="SourceAlpha" operator="dilate" radius="${xmlAttributeValue(effect.spreadPx)}" result="${xmlAttributeValue(spreadResult)}"/>`);
    }
    children.push(
      `<feGaussianBlur in="${xmlAttributeValue(blurInput)}" stdDeviation="${xmlAttributeValue(effect.blurPx)}" result="${xmlAttributeValue(blurResult)}"/>`,
      `<feFlood flood-color="${xmlAttributeValue(effect.color)}" flood-opacity="${xmlAttributeValue(effect.opacity)}" result="${xmlAttributeValue(floodResult)}"/>`,
      `<feComposite in="${xmlAttributeValue(floodResult)}" in2="${xmlAttributeValue(blurResult)}" operator="in" result="${xmlAttributeValue(compositeResult)}"/>`
    );
    mergeInputs.push(compositeResult);
  });

  const mergeNodes = [
    ...mergeInputs.map((input) => `<feMergeNode in="${xmlAttributeValue(input)}"/>`)
  ].join("");
  const region = svgEffectFilterRegionForPlan(plan);
  return [
    `<defs><filter id="${xmlAttributeValue(id)}" filterUnits="userSpaceOnUse"`,
    ` x="${xmlAttributeValue(region.x)}" y="${xmlAttributeValue(region.y)}"`,
    ` width="${xmlAttributeValue(region.width)}" height="${xmlAttributeValue(region.height)}"`,
    ` color-interpolation-filters="sRGB">${children.join("")}<feMerge>${mergeNodes}</feMerge></filter></defs>`
  ].join("");
}

function previewSvgSketchEffects(plan: NativeArtVisualPlan, objectId: string): string {
  const sketch = plan.effects.find((effect) => effect.kind === "sketch");
  if (!sketch) {
    return "";
  }

  const transform = plan.projectedShapePathD || !plan.projectionTransform
    ? ""
    : ` transform="${xmlAttributeValue(plan.projectionTransform)}"`;
  return sketch.paths.map((path, index) => [
    `<path class="graphic-glyph-sketch" data-preview-sketch="${xmlAttributeValue(`${objectId}-${index}`)}"`,
    ` d="${xmlAttributeValue(path.d)}"`,
    ` fill="${xmlAttributeValue(path.fill ?? "none")}"`,
    ` stroke="${xmlAttributeValue(path.stroke)}"`,
    ` stroke-width="${xmlAttributeValue(path.strokeWidth)}"`,
    sketch.opacity === 1 ? "" : ` stroke-opacity="${xmlAttributeValue(sketch.opacity)}"`,
    ` stroke-linecap="round" stroke-linejoin="round" pointer-events="none"${transform}/>`
  ].join("")).join("");
}

type PreviewSvgGradientStop = { offset: number; color: string; opacity: number };

function previewSvgGradientStops(stops: readonly PreviewSvgGradientStop[]): string {
  return stops.map((stop) => [
    `<stop offset="${xmlAttributeValue(`${Number((stop.offset * 100).toFixed(4))}%`)}"`,
    ` stop-color="${xmlAttributeValue(stop.color)}"`,
    stop.opacity === 1 ? "" : ` stop-opacity="${xmlAttributeValue(stop.opacity)}"`,
    "/>"
  ].join("")).join("");
}

function previewSvgGradientTransformAttr(transform: string | undefined): string {
  return transform ? ` gradientTransform="${xmlAttributeValue(transform)}"` : "";
}

function xmlAttributeValue(value: string | number | undefined): string {
  const text = typeof value === "number" ? String(formatSvgNumber(value)) : String(value ?? "");
  return text
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
