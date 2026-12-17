import type { ChemDraftDocument, DocumentHistory, DocumentObject, MoleculeObject } from "@chemdraft/chem-core";
import { placementAimDegrees } from "@chemdraft/layout-engine";
import { projectedPlaneTiltMaxRadians, wrapProjectedPlaneTiltVectorRadians } from "../../documentWorkflow";
import { recordHistoryEntry } from "../../documentHistoryBudget";
import { type Quaternion, type Vec3, quatFromAxisAngle, quatMultiply, quatNormalize } from "../../interaction/rotation3d";
import { findDocumentObject, isNativeMoleculeGraph } from "../documentLookup";
import type { ClientPoint } from "../types/canvasTypes";
import type { ObjectResizeDragState, ObjectResizeScale } from "../types/gestureStateTypes";

const PROJECTED_PLANE_TILT_DRAG_PX = 360;

const OBJECT_RESIZE_MIN_SCALE = 0.12;

// Unit axes (math frame: x right, y up, z toward viewer) for composing the per-drag
// rotation quaternion that 3D-backed X/Y/Z rotation feeds into flattenSpunMolecule.
const SPIN_AXIS_X: Vec3 = [1, 0, 0];
const SPIN_AXIS_Y: Vec3 = [0, 1, 0];
export const SPIN_AXIS_Z: Vec3 = [0, 0, 1];

export function nativeMoleculeObjectIdsForGroupProjectedPlaneTilt(
  objects: readonly DocumentObject[],
  objectIds: readonly string[]
): string[] {
  if (objectIds.length <= 1) {
    return [];
  }
  const selected = new Set(objectIds);
  const molecules = objects.filter((object): object is MoleculeObject => selected.has(object.id) && object.type === "molecule");
  if (molecules.length !== objectIds.length) {
    return [];
  }
  return molecules.every((object) => isNativeMoleculeGraph(object) && object.atoms.length > 0)
    ? molecules.map((object) => object.id)
    : [];
}

export function parseRotationInputDegrees(value: string): number | undefined {
  const trimmed = value.trim();
  // A trailing decimal point ("1.") is still being typed; it must not preview or be kept.
  if (trimmed.length === 0 || trimmed.endsWith(".")) {
    return undefined;
  }
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function rotationInputDraftDegrees(degrees: number): string {
  return `${Number(degrees.toFixed(3))}`;
}

export function rotationInputHomeDraftDegrees(kind: "z"): { draftZDegrees: string };
export function rotationInputHomeDraftDegrees(kind: "xy"): { draftXDegrees: string; draftYDegrees: string };
export function rotationInputHomeDraftDegrees(kind: "z" | "xy") {
  return kind === "z"
    ? { draftZDegrees: "0" }
    : { draftXDegrees: "0", draftYDegrees: "0" };
}

export function parseObjectResizeInputPercent(value: string): number | undefined {
  const trimmed = value.trim();
  // A trailing decimal point ("1.") is still being typed; it must not preview or be kept.
  if (trimmed.length === 0 || trimmed.endsWith(".")) {
    return undefined;
  }
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

export function objectResizeInputDraftPercent(scale: number): string {
  return `${objectResizeReadoutPercent(scale)}`;
}

export function manualRotationDeltaDegrees(fromDegrees: number, toDegrees: number): number {
  let delta = normalizeRotationInputDegrees(toDegrees) - normalizeRotationInputDegrees(fromDegrees);
  if (delta > 180) {
    delta -= 360;
  }
  if (delta < -180) {
    delta += 360;
  }
  return Number(delta.toFixed(3));
}

function normalizeRotationInputDegrees(degrees: number): number {
  let normalized = degrees % 360;
  if (normalized < 0) {
    normalized += 360;
  }
  return Number(normalized.toFixed(3));
}

export function nativePlacementRotationDegrees(start: ClientPoint, latest: ClientPoint): number {
  const dx = latest.x - start.x;
  const dy = latest.y - start.y;
  if (Math.hypot(dx, dy) <= 0.001) {
    return 0;
  }

  return placementAimDegrees(start, latest);
}

export function projectedPlaneTiltRadiansFromDrag(start: ClientPoint, latest: ClientPoint): number {
  const rawTilt = (start.y - latest.y) / PROJECTED_PLANE_TILT_DRAG_PX * projectedPlaneTiltMaxRadians;
  return Number(wrapProjectedPlaneTiltVectorRadians(rawTilt, 0).tiltXRad.toFixed(6));
}

export function projectedPlaneTiltVectorFromDrag(start: ClientPoint, latest: ClientPoint): { xRad: number; yRad: number } {
  const rawXTilt = (start.y - latest.y) / PROJECTED_PLANE_TILT_DRAG_PX * projectedPlaneTiltMaxRadians;
  const rawYTilt = (latest.x - start.x) / PROJECTED_PLANE_TILT_DRAG_PX * projectedPlaneTiltMaxRadians;
  const wrapped = wrapProjectedPlaneTiltVectorRadians(rawXTilt, rawYTilt);
  return {
    xRad: Number(wrapped.tiltXRad.toFixed(6)),
    yRad: Number(wrapped.tiltYRad.toFixed(6))
  };
}

export function rotateSpin3dXY(startOrientation: Quaternion, xRad: number, yRad: number): Quaternion {
  const delta = quatMultiply(quatFromAxisAngle(SPIN_AXIS_Y, yRad), quatFromAxisAngle(SPIN_AXIS_X, xRad));
  return quatNormalize(quatMultiply(delta, startOrientation));
}

export function documentObjectProjectedPlaneTiltVectorFromDrag(
  start: ClientPoint,
  latest: ClientPoint
): { xRad: number; yRad: number } {
  return projectedPlaneTiltVectorFromDrag(start, latest);
}

export function projectedPlaneTiltReadoutDegrees(tiltRad: number): number {
  return Math.round(Math.abs(tiltRad) * 180 / Math.PI);
}

function projectedPlaneTiltSignedReadoutDegrees(tiltRad: number): number {
  const degrees = Math.round(tiltRad * 180 / Math.PI);
  return Object.is(degrees, -0) ? 0 : degrees;
}

export function projectedPlaneTiltReadoutLabel(tiltXRad: number, tiltYRad = 0): string {
  const xDegrees = projectedPlaneTiltSignedReadoutDegrees(tiltXRad);
  const yDegrees = projectedPlaneTiltSignedReadoutDegrees(tiltYRad);
  if (yDegrees === 0) {
    return `${Math.abs(xDegrees)}°`;
  }
  if (xDegrees === 0) {
    return `Y ${yDegrees}°`;
  }
  // Both axes are non-zero here (the single-axis cases returned above).
  return `X ${xDegrees}° / Y ${yDegrees}°`;
}

export function projectedPlaneTiltCommitHistory(
  currentHistory: DocumentHistory,
  startDocument: ChemDraftDocument,
  nextDocument: ChemDraftDocument
): DocumentHistory {
  return recordHistoryEntry(currentHistory, startDocument, nextDocument);
}

export function rotationReadoutDegrees(angleDegrees: number): number {
  const normalized = ((angleDegrees % 360) + 360) % 360;
  const rounded = Math.round(normalized);
  if (rounded === 0 && Math.abs(angleDegrees) >= 0.5) {
    return 360;
  }
  return rounded === 360 ? 360 : rounded;
}

export function cumulativeRotationReadoutDegrees(startDegrees: number, deltaDegrees: number): number {
  return rotationReadoutDegrees(startDegrees + deltaDegrees);
}

/** Pictures keep their aspect ratio: Shift (stretch) resizes a picture uniformly, from any corner. */
export function objectResizeStretches(drag: Pick<ObjectResizeDragState, "startDocument" | "objectId" | "target">, stretching: boolean): boolean {
  if (!stretching || drag.target) return stretching;
  const object = findDocumentObject(drag.startDocument, drag.objectId);
  return !(object?.type === "graphic" && object.graphicKind === "image");
}

export function objectResizeScaleFromDrag(
  center: ClientPoint,
  start: ClientPoint,
  latest: ClientPoint,
  stretch: boolean
): ObjectResizeScale {
  const startVector = {
    x: start.x - center.x,
    y: start.y - center.y
  };
  const latestVector = {
    x: latest.x - center.x,
    y: latest.y - center.y
  };
  const startLengthSquared = startVector.x * startVector.x + startVector.y * startVector.y;
  if (startLengthSquared <= 0.001) {
    return { x: 1, y: 1 };
  }

  if (!stretch) {
    const projectedScale =
      (latestVector.x * startVector.x + latestVector.y * startVector.y) / startLengthSquared;
    const uniformScale = clampObjectResizeScale(projectedScale);
    return { x: uniformScale, y: uniformScale };
  }

  return {
    x: clampObjectResizeScale(Math.abs(startVector.x) <= 0.001 ? 1 : latestVector.x / startVector.x),
    y: clampObjectResizeScale(Math.abs(startVector.y) <= 0.001 ? 1 : latestVector.y / startVector.y)
  };
}

export function objectResizeReadoutPercent(scale: number): number {
  return Math.round(scale * 100);
}

export function cumulativeObjectResizeScale(
  startScale: ObjectResizeScale,
  deltaScale: ObjectResizeScale
): ObjectResizeScale {
  return {
    x: Number((startScale.x * deltaScale.x).toFixed(4)),
    y: Number((startScale.y * deltaScale.y).toFixed(4))
  };
}

function clampObjectResizeScale(scale: number): number {
  return Number(Math.max(OBJECT_RESIZE_MIN_SCALE, scale).toFixed(4));
}
