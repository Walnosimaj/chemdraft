import { inverseTransformPointForObject, transformPointForObject } from "@chemdraft/layout-engine";
import { rotatePointAroundCenter } from "../../graphicHandleGeometry";
import type { ChemDraftDocument, DocumentObject, GroupObject, MoleculeObject, TextObject } from "@chemdraft/chem-core";
import { moleculeSelectionBounds } from "@chemdraft/layout-engine";
import {
  type SelectionBounds, documentObjectVisualBounds, nativeMoleculePartBounds, promoteDocumentObjectIdsToSelectableGroups,
  resolveGroupedDocumentObjectIds
} from "../../documentWorkflow";
import { degreesToRadians } from "../canvasPrimitives";
import { isNativeMoleculeGraph } from "../documentLookup";
import type { ClientPoint } from "../types/canvasTypes";
import type { MoleculeTransformFrame, ObjectResizeCorner, ObjectTransformPreviewState } from "../types/gestureStateTypes";
import type { ContextMenuSelection, NativeMoleculeSelectionPart, NativeMoleculeTransformableSelectionPart } from "../types/selectionTypes";
import { pointInRect } from "./hitGeometry";
import { nativeRingSelectionItems, nativeSelectionCoveredAtomIds, nativeTransformableSelectionPart } from "./nativeSelectionParts";
import { objectBounds } from "./regionSelection";

export function selectionChromeConsumesPointerTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false;
  }

  return target.closest([
    "[data-selection-rotate-handle='true']",
    "[data-selection-tilt3d-handle='true']",
    "[data-object-resize-corner]",
    "[data-graphic-corner-radius-handle='true']",
    "[data-graphic-path-handle]",
    "[data-graphic-marker-handle]",
    "[data-rotation-input-popover='true']",
    "[data-scale-input-popover='true']"
  ].join(",")) !== null;
}

export function parentGroupForDocumentObject(
  objects: readonly DocumentObject[],
  objectId: string
): GroupObject | undefined {
  return objects.find((object): object is GroupObject =>
    object.type === "group" && object.childObjectIds.includes(objectId)
  );
}

export function selectableDocumentObjectIdForPointer(document: ChemDraftDocument, objectId: string): string {
  return promoteDocumentObjectIdsToSelectableGroups(document.pages[0]?.objects ?? [], [objectId])[0] ?? objectId;
}

export function groupedDragObjectIdsForPointer(document: ChemDraftDocument, objectId: string): string[] | undefined {
  const objects = document.pages[0]?.objects ?? [];
  if (document.selection.objectIds.length === 1 && document.selection.objectIds.includes(objectId)) {
    return undefined;
  }

  const resolvedSelectionIds = resolveGroupedDocumentObjectIds(objects, document.selection.objectIds);
  if (resolvedSelectionIds.length > 1 && resolvedSelectionIds.includes(objectId)) {
    return resolvedSelectionIds;
  }

  const parentGroup = parentGroupForDocumentObject(objects, objectId);
  if (!parentGroup) {
    return undefined;
  }

  const groupObjectIds = resolveGroupedDocumentObjectIds(objects, [parentGroup.id]);
  return groupObjectIds.length > 1 ? groupObjectIds : undefined;
}

export function visualSelectionBounds(
  objects: readonly DocumentObject[],
  ids: readonly string[]
): SelectionBounds | undefined {
  const selectedIds = new Set(resolveGroupedDocumentObjectIds(objects, ids));
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let count = 0;

  for (const object of objects) {
    if (!selectedIds.has(object.id)) {
      continue;
    }

    const bounds = documentObjectVisualBounds(object, objects);
    minX = Math.min(minX, bounds.x);
    minY = Math.min(minY, bounds.y);
    maxX = Math.max(maxX, bounds.x + bounds.width);
    maxY = Math.max(maxY, bounds.y + bounds.height);
    count += 1;
  }

  if (count === 0) {
    return undefined;
  }

  return {
    x: minX,
    y: minY,
    width: maxX - minX,
    height: maxY - minY,
    centerX: (minX + maxX) / 2,
    centerY: (minY + maxY) / 2
  };
}

/** Whether a non-molecule object's frame (text: its rotated box) covers the point. */
export function contextMenuObjectOccupiesPoint(
  object: DocumentObject, objects: readonly DocumentObject[], point: ClientPoint
): boolean {
  return object.type === "text" ? textObjectAtPoint([object], point) !== undefined
    : pointInRect(point, documentObjectVisualBounds(object, objects));
}

/** Use the selection frames from the topmost object down. */
export function contextMenuSelectionAtPoint(
  objects: readonly DocumentObject[],
  selectedIds: ReadonlySet<string>,
  partsByObjectId: ReadonlyMap<string, NativeMoleculeSelectionPart>,
  point: ClientPoint,
  groupFrame?: SelectionBounds
): ContextMenuSelection | undefined {
  if (selectedIds.size === 0 && partsByObjectId.size === 0) return undefined;
  for (let layer = objects.length - 1; layer >= 0; layer--) {
    const object = objects[layer]!;
    const part = partsByObjectId.get(object.id);
    if (!part && !selectedIds.has(object.id)) continue;
    if (object.type === "molecule" && isNativeMoleculeGraph(object)) {
      const localPoint = inverseTransformPointForObject(object, point);
      const rings = nativeRingSelectionItems(part);
      if (rings.length > 0) {
        if (rings.some(ring => {
          const bounds = nativeMoleculePartBounds(object, { ...ring, objectId: object.id, kind: "parts" });
          return bounds && pointInRect(localPoint, bounds);
        })) return { objectId: object.id, part };
        continue;
      }
      const target = nativeTransformableSelectionPart(part);
      const bounds = target && nativeMoleculePartBounds(object, target);
      if (part && !bounds) continue;
      const atomIds = part && new Set(nativeSelectionCoveredAtomIds(object, part));
      const frame = moleculeTransformFrameForSelection(object, bounds, atomIds);
      if (pointInRect(localPoint, { ...frame, x: object.x + frame.x, y: object.y + frame.y })) {
        return { objectId: object.id, part };
      }
    } else if (contextMenuObjectOccupiesPoint(object, objects, point)) {
      return { objectId: object.id };
    }
  }
  // Bare paper between whole-selected objects, inside the group frame that is drawn around them.
  if (groupFrame && pointInRect(point, groupFrame)) {
    for (let layer = objects.length - 1; layer >= 0; layer--) {
      if (selectedIds.has(objects[layer]!.id)) return { objectId: objects[layer]!.id };
    }
  }
  return undefined;
}

/** The group frame GroupSelectionOverlay draws, and its pre-preview bounds, for a multi-object selection. */
export function displayedGroupSelectionBounds(
  objects: readonly DocumentObject[],
  resolvedSelectionObjectIds: readonly string[],
  selectionChromeActive: boolean,
  preview: ObjectTransformPreviewState | undefined
): { raw?: SelectionBounds; shown?: SelectionBounds } {
  if (!selectionChromeActive || resolvedSelectionObjectIds.length <= 1) return {};
  const raw = visualSelectionBounds(objects, resolvedSelectionObjectIds);
  if (!raw) return {};
  return { raw, shown: previewedGroupSelectionBounds(raw, resolvedSelectionObjectIds, preview) };
}

function previewedGroupSelectionBounds(
  bounds: SelectionBounds,
  selectedIds: readonly string[],
  preview: ObjectTransformPreviewState | undefined
): SelectionBounds {
  if (preview?.mode !== "move" || !objectTransformPreviewCoversSelection(preview, selectedIds)) {
    return bounds;
  }

  return {
    x: bounds.x + preview.translateX,
    y: bounds.y + preview.translateY,
    width: bounds.width,
    height: bounds.height,
    centerX: bounds.centerX + preview.translateX,
    centerY: bounds.centerY + preview.translateY
  };
}

function objectTransformPreviewCoversSelection(
  preview: ObjectTransformPreviewState,
  selectedIds: readonly string[]
): boolean {
  if (preview.objectIds.length !== selectedIds.length) {
    return false;
  }

  const previewIds = new Set(preview.objectIds);
  return selectedIds.every((id) => previewIds.has(id));
}

function pointInsideObjectBounds(
  point: ClientPoint,
  object: DocumentObject,
  paddingPx = 0
): boolean {
  const bounds = objectBounds(object);
  return (
    point.x >= bounds.x - paddingPx &&
    point.x <= bounds.x + bounds.width + paddingPx &&
    point.y >= bounds.y - paddingPx &&
    point.y <= bounds.y + bounds.height + paddingPx
  );
}

export function textObjectAtPoint(
  objects: readonly DocumentObject[],
  point: ClientPoint
): TextObject | undefined {
  for (let index = objects.length - 1; index >= 0; index -= 1) {
    const object = objects[index];
    if (object.type !== "text") {
      continue;
    }
    // Text's CSS box (and selection frame) rotates around its center. Test in that
    // local frame, rather than the unrotated box or a larger rotated bounding box.
    const rotationRad = degreesToRadians(-object.rotation);
    const localPoint = Math.abs(object.rotation) < 0.001 ? point : rotatePointAroundCenter(
      point,
      { x: object.x + object.width / 2, y: object.y + object.height / 2 },
      Math.cos(rotationRad),
      Math.sin(rotationRad)
    );
    if (pointInRect(localPoint, documentObjectVisualBounds(object))) {
      return object;
    }
  }
  return undefined;
}

export function nativeMoleculeObjectAtPoint(
  objects: readonly DocumentObject[],
  point: ClientPoint
): MoleculeObject | undefined {
  for (let index = objects.length - 1; index >= 0; index -= 1) {
    const object = objects[index];
    if (object.type === "molecule" && isNativeMoleculeGraph(object) && pointInsideObjectBounds(point, object, 4)) {
      return object;
    }
  }
  return undefined;
}

/**
 * The point a molecule's corner resize measures its scale about (`objectResizeScaleFromDrag`). The resize scales the
 * stored frame, or the selected part's `partBounds`, about its centre; the corner the pointer pressed is drawn on the
 * selection frame, which reaches past that frame to hold a wide atom label (`moleculeSelectionBounds`, #766). That
 * centre moved by the drawn corner's offset from the scaled frame's corner measures the pointer's travel from where it
 * pressed as travel of the scaled frame's corner, so the drawn corner keeps up with the pointer as an unlabeled
 * molecule's does. With no label past the frame it is the frame's centre.
 */
export function moleculeResizeScaleCenter(
  object: MoleculeObject,
  corner: ObjectResizeCorner,
  partBounds?: { x: number; y: number; width: number; height: number },
  part?: NativeMoleculeTransformableSelectionPart
): ClientPoint {
  const frame = partBounds ?? object;
  const center = { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 };
  const drawn = moleculeSelectionBounds(object, frame, partBounds && part ? new Set(nativeSelectionCoveredAtomIds(object, part)) : undefined);
  if (drawn === frame) return center;
  const right = corner.endsWith("right"), bottom = corner.startsWith("bottom");
  const cornerOf = (box: { x: number; y: number; width: number; height: number }) => transformPointForObject(object,
    { x: right ? box.x + box.width : box.x, y: bottom ? box.y + box.height : box.y });
  const from = cornerOf(frame), to = cornerOf(drawn);
  return { x: center.x + to.x - from.x, y: center.y + to.y - from.y };
}

export function moleculeTransformFrameForSelection(
  object: MoleculeObject,
  selectedPartBounds: { x: number; y: number; width: number; height: number } | undefined,
  selectedAtomIds?: ReadonlySet<string>
): MoleculeTransformFrame {
  const bounds = moleculeSelectionBounds(object, selectedPartBounds ?? object,
    selectedPartBounds ? selectedAtomIds : undefined);
  const rawFrame = {
    x: bounds.x - object.x,
    y: bounds.y - object.y,
    width: bounds.width,
    height: bounds.height
  };
  const minSize = 28;
  const width = Math.max(rawFrame.width, minSize);
  const height = Math.max(rawFrame.height, minSize);
  const center = {
    x: rawFrame.x + rawFrame.width / 2,
    y: rawFrame.y + rawFrame.height / 2
  };

  return {
    x: center.x - width / 2,
    y: center.y - height / 2,
    width,
    height
  };
}
