import { electronMarkInteractionFrames } from "../../electronMarkInteraction";
import { rotatedGraphicLocalBounds } from "../../graphicHandleGeometry";
import type { CSSProperties } from "react";
import type { DocumentObject, GraphicObject, TextObject } from "@chemdraft/chem-core";
import {
  planNativeArtVisual, projectedPlaneMatrix as documentObjectProjectedPlaneMatrix, textContentFrame
} from "@chemdraft/layout-engine";
import { documentObjectProjectedPlaneTilt } from "../../documentWorkflow";
import { formatSvgNumber, pageScaledCssPx } from "../canvasPrimitives";
import type { ObjectTransformPreviewState } from "../types/gestureStateTypes";

export type DocumentObjectProjectionMatrix = { a: number; b: number; c: number; d: number };

export interface DocumentObjectProjection {
  frameStyle?: CSSProperties;
  matrix?: DocumentObjectProjectionMatrix;
}

export function documentObjectSupportsArtTransform(object: DocumentObject, directElectronMarkEditing = false): boolean {
  return object.type === "graphic" || object.type === "bracket" || object.type === "reaction-arrow" || (directElectronMarkEditing && object.type === "electron-mark");
}

export function textSelectionFrame(object: TextObject) {
  if (object.style.textBoxSizingMode === "fixed-width" || object.style.textBoxSizingMode === "fixed-size" ||
      object.arrowAttachment?.kind === "conditions" || object.style.reactionPlus === true) return object;
  const frame = textContentFrame(object);
  if (frame.x === object.x && frame.y === object.y && frame.width === object.width && frame.height === object.height) return object;
  // Round expanded edges outward to accommodate fractional font descent.
  return { ...frame, width: Math.ceil(frame.width), height: Math.ceil(frame.height) };
}

export function documentObjectOuterCssTransform(
  object: DocumentObject,
  projection: DocumentObjectProjection | undefined,
  preview: ObjectTransformPreviewState | undefined
): string | undefined {
  if (preview) {
    return object.type === "graphic"
      ? objectTransformPreviewCssTransform(preview, { includeRotation: false })
      : objectTransformPreviewCssTransform(preview);
  }

  // A charge glyph is always drawn upright (chargeMarkFragment), so the outline, hover outline and
  // handle frame around it stay upright too. Lone pairs and radical dots still turn with their rotation.
  if (object.type === "graphic" || (object.type === "electron-mark" && object.markKind === "charge") ||
      projection?.matrix || Math.abs(object.rotation) < 0.001) {
    return undefined;
  }

  return `rotate(${object.rotation}deg)`;
}

export function documentObjectOuterCssTransformOrigin(
  object: DocumentObject,
  preview: ObjectTransformPreviewState | undefined
): string | undefined {
  if (!preview || (object.type === "graphic" && preview.mode === "rotate")) {
    return undefined;
  }

  return objectTransformPreviewCssOrigin(object, preview);
}

function objectTransformPreviewCssTransform(
  preview: ObjectTransformPreviewState,
  options: { includeRotation?: boolean } = {}
): string {
  const includeRotation = options.includeRotation ?? true;
  const transforms: string[] = [];
  if (Math.abs(preview.translateX) > 0.001 || Math.abs(preview.translateY) > 0.001) {
    transforms.push(`translate(${pageScaledCssPx(formatSvgNumber(preview.translateX))}, ${pageScaledCssPx(formatSvgNumber(preview.translateY))})`);
  }
  if (includeRotation && Math.abs(preview.rotationDegrees) > 0.001) {
    transforms.push(`rotate(${formatSvgNumber(preview.rotationDegrees)}deg)`);
  }
  if (Math.abs(preview.scaleX - 1) > 0.001 || Math.abs(preview.scaleY - 1) > 0.001) {
    transforms.push(`scale(${formatSvgNumber(preview.scaleX)}, ${formatSvgNumber(preview.scaleY)})`);
  }
  return transforms.join(" ");
}

export function graphicVisualCssRotationDegrees(
  object: GraphicObject,
  preview: ObjectTransformPreviewState | undefined
): number {
  const committedRotation = object.rotation;
  const previewRotation = preview?.mode === "rotate" ? preview.rotationDegrees : 0;
  return committedRotation + previewRotation;
}

export function graphicVisualCssStyle(rotationDegrees: number): CSSProperties | undefined {
  if (Math.abs(rotationDegrees) < 0.001) {
    return undefined;
  }

  return {
    transform: `rotate(${formatSvgNumber(rotationDegrees)}deg)`
  };
}

export function objectTransformPreviewCssOrigin(
  object: Pick<DocumentObject, "x" | "y" | "width" | "height">,
  preview: ObjectTransformPreviewState
): string | undefined {
  if (preview.mode === "move") {
    return undefined;
  }

  const originX = object.width > 0.001
    ? ((preview.origin.x - object.x) / object.width) * 100
    : 50;
  const originY = object.height > 0.001
    ? ((preview.origin.y - object.y) / object.height) * 100
    : 50;
  return `${formatSvgNumber(originX)}% ${formatSvgNumber(originY)}%`;
}

export function documentObjectProjectedPlaneProjection(object: DocumentObject): DocumentObjectProjection | undefined {
  const tilt = documentObjectProjectedPlaneTilt(object);
  if (
    Math.abs(tilt.tiltXDegrees) < 0.001 &&
    Math.abs(tilt.tiltYDegrees) < 0.001 &&
    Math.abs(object.rotation) < 0.001
  ) {
    return undefined;
  }

  if (object.type === "graphic") {
    const plan = planNativeArtVisual(object, { coordinateSpace: "local" });
    if (!plan.projectionMatrix) {
      return undefined;
    }

    return {
      frameStyle: {
        left: pageScaledCssPx(plan.frameBounds.x),
        top: pageScaledCssPx(plan.frameBounds.y),
        width: pageScaledCssPx(plan.frameBounds.width),
        height: pageScaledCssPx(plan.frameBounds.height)
      },
      matrix: plan.projectionMatrix
    };
  }

  const matrix = documentObjectProjectedPlaneMatrix(tilt.tiltXDegrees, tilt.tiltYDegrees, object.rotation);
  const bounds = documentObjectProjectedPlaneBounds(object.width, object.height, matrix);
  return {
    frameStyle: {
      left: pageScaledCssPx(bounds.x),
      top: pageScaledCssPx(bounds.y),
      width: pageScaledCssPx(bounds.width),
      height: pageScaledCssPx(bounds.height)
    },
    matrix
  };
}

export function documentObjectArtTransformFrameStyle(
  object: DocumentObject,
  projection: DocumentObjectProjection | undefined,
  preview: ObjectTransformPreviewState | undefined,
  pageScale = 1
): CSSProperties | undefined {
  if (object.type === "electron-mark") {
    const frame = electronMarkInteractionFrames(object, pageScale).controls;
    return { left: pageScaledCssPx(frame.x), top: pageScaledCssPx(frame.y),
      width: pageScaledCssPx(frame.width), height: pageScaledCssPx(frame.height) };
  }
  if (object.type !== "graphic") {
    return projection?.frameStyle;
  }

  const plan = planNativeArtVisual(object, { coordinateSpace: "local" });
  const bounds = rotatedGraphicLocalBounds(
    object,
    plan.frameBounds,
    graphicVisualCssRotationDegrees(object, preview)
  );
  return {
    left: pageScaledCssPx(bounds.x),
    top: pageScaledCssPx(bounds.y),
    width: pageScaledCssPx(bounds.width),
    height: pageScaledCssPx(bounds.height)
  };
}

export function documentObjectProjectedPlaneBounds(
  width: number,
  height: number,
  matrix: DocumentObjectProjectionMatrix
): { x: number; y: number; width: number; height: number } {
  const halfWidth = Math.max(width, 1) / 2;
  const halfHeight = Math.max(height, 1) / 2;
  const corners = [
    { x: -halfWidth, y: -halfHeight },
    { x: halfWidth, y: -halfHeight },
    { x: halfWidth, y: halfHeight },
    { x: -halfWidth, y: halfHeight }
  ].map((point) => ({
    x: matrix.a * point.x + matrix.c * point.y,
    y: matrix.b * point.x + matrix.d * point.y
  }));
  const minX = Math.min(...corners.map((point) => point.x));
  const maxX = Math.max(...corners.map((point) => point.x));
  const minY = Math.min(...corners.map((point) => point.y));
  const maxY = Math.max(...corners.map((point) => point.y));

  return {
    x: roundCssCoordinate(halfWidth + minX),
    y: roundCssCoordinate(halfHeight + minY),
    width: roundCssCoordinate(maxX - minX),
    height: roundCssCoordinate(maxY - minY)
  };
}

function roundCssCoordinate(value: number): number {
  return Number(value.toFixed(4));
}

export function formatCssNumber(value: number): string {
  return `${roundCssCoordinate(value)}`;
}

export function projectArtPoint(
  point: { x: number; y: number },
  width: number,
  height: number,
  matrix: DocumentObjectProjectionMatrix | undefined
): { x: number; y: number } {
  if (!matrix) {
    return point;
  }

  const halfWidth = Math.max(width, 1) / 2;
  const halfHeight = Math.max(height, 1) / 2;
  const dx = point.x - halfWidth;
  const dy = point.y - halfHeight;
  return {
    x: halfWidth + matrix.a * dx + matrix.c * dy,
    y: halfHeight + matrix.b * dx + matrix.d * dy
  };
}

export function artProjectionSvgTransform(
  width: number,
  height: number,
  matrix: DocumentObjectProjectionMatrix
): string {
  const halfWidth = Math.max(width, 1) / 2;
  const halfHeight = Math.max(height, 1) / 2;
  const e = halfWidth - matrix.a * halfWidth - matrix.c * halfHeight;
  const f = halfHeight - matrix.b * halfWidth - matrix.d * halfHeight;
  return [
    "matrix(",
    formatCssNumber(matrix.a),
    " ",
    formatCssNumber(matrix.b),
    " ",
    formatCssNumber(matrix.c),
    " ",
    formatCssNumber(matrix.d),
    " ",
    formatCssNumber(e),
    " ",
    formatCssNumber(f),
    ")"
  ].join("");
}

export function artTransformQaProjectedCorners(object: GraphicObject): Array<{ x: number; y: number }> {
  const projection = documentObjectProjectedPlaneProjection(object);
  const corners = [
    { x: 0, y: 0 },
    { x: object.width, y: 0 },
    { x: object.width, y: object.height },
    { x: 0, y: object.height }
  ];
  return corners.map((corner) => {
    const point = projectArtPoint(corner, object.width, object.height, projection?.matrix);
    return {
      x: object.x + point.x,
      y: object.y + point.y
    };
  });
}
