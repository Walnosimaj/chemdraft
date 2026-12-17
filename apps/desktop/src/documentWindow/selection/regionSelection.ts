import { graphicObjectIntersectsPolygon, graphicObjectIntersectsRect } from "@chemdraft/art-engine";
import {
  type ChemDraftDocument, type DocumentObject, type DocumentPatch, type MoleculeAtom, type MoleculeObject, applyPatches
} from "@chemdraft/chem-core";
import { planNativeArtVisual } from "@chemdraft/layout-engine";
import {
  documentObjectInteractionBounds, documentObjectVisualBounds, nativeMoleculePartDeletePatch, promoteDocumentObjectIdsToSelectableGroups,
  withOwnedElectronMarksRemoved
} from "../../documentWorkflow";
import { clientPointDistance } from "../canvasPrimitives";
import { isNativeMoleculeGraph } from "../documentLookup";
import type { ClientPoint } from "../types/canvasTypes";
import type { NativeMoleculeSelectionPart, SelectionLassoState } from "../types/selectionTypes";
import {
  lineIntersectsPolygon, lineIntersectsRect, normalizedRect, pointInPolygon, pointInRect, polygonContainsRect, polygonIntersectsRect,
  rectangleContainsRect, rectangleIntersectsRect
} from "./hitGeometry";

export function lassoPointsForPreview(points: readonly ClientPoint[], latestPoint: ClientPoint): ClientPoint[] {
  if (points.length === 0) {
    return [latestPoint];
  }
  const lastPoint = points[points.length - 1];
  return clientPointDistance(lastPoint, latestPoint) > 0.001
    ? [...points, latestPoint]
    : [...points];
}

export function lassoPointsForSelection(lasso: SelectionLassoState, latestPoint: ClientPoint): ClientPoint[] {
  const points = lassoPointsForPreview(lasso.points, latestPoint);
  return points.length >= 3 ? points : [];
}

export function selectionInSelectionRect(
  objects: readonly DocumentObject[],
  startPoint: ClientPoint,
  latestPoint: ClientPoint
): { objectIds: string[]; nativeSelection?: NativeMoleculeSelectionPart } {
  const rect = normalizedRect(startPoint, latestPoint);
  const objectIds: string[] = [];
  let nativeSelection: NativeMoleculeSelectionPart | undefined;

  for (const object of objects) {
    if (object.type === "group") {
      continue;
    }

    if (object.type === "molecule" && isNativeMoleculeGraph(object)) {
      const moleculeSelection = nativeMoleculeSelectionInRect(object, rect);
      if (!moleculeSelection) {
        continue;
      }

      if (nativeMoleculeSelectionCoversWholeObject(object, moleculeSelection)) {
        objectIds.push(object.id);
        continue;
      }

      nativeSelection ??= moleculeSelection;
      continue;
    }

    if (object.type === "graphic") {
      if (graphicObjectIntersectsRect(object, rect)) {
        objectIds.push(object.id);
      }
      continue;
    }

    if (rectangleContainsRect(rect, objectBounds(object, objects))) {
      objectIds.push(object.id);
    }
  }

  return promotedSelectionForGroupedObjects(objects, objectIds, nativeSelection);
}

export type EraserMoleculePart = { objectId: string; kind: "parts"; atomIds: readonly string[]; bondIds: readonly string[] };
export type EraserSweep = { objectIds: string[]; moleculeParts: EraserMoleculePart[] };

/**
 * What one eraser marquee removes. Shapes, text and other objects it touches go whole. A native
 * molecule loses only what the rectangle touched: the atoms inside it and the bonds it crosses.
 * Erasing three bonds of a forty-carbon chain must not take the other thirty-seven atoms with it.
 */
export function eraserSweepInSelectionRect(
  objects: readonly DocumentObject[],
  startPoint: ClientPoint,
  latestPoint: ClientPoint
): EraserSweep {
  const rect = normalizedRect(startPoint, latestPoint);
  const objectIds: string[] = [];
  const moleculeParts: EraserMoleculePart[] = [];

  for (const object of objects) {
    if (object.type === "group") {
      continue;
    }

    if (object.type === "molecule" && isNativeMoleculeGraph(object)) {
      const hitAtomIds = object.atoms.filter((atom) => pointInRect(atom, rect)).map((atom) => atom.id);
      const hitBondIds = object.bonds.filter((bond) => nativeBondIntersectsRect(object, bond, rect)).map((bond) => bond.id);
      if (hitAtomIds.length > 0 || hitBondIds.length > 0) {
        moleculeParts.push({ objectId: object.id, kind: "parts", ...eraserSweepMoleculePart(object, hitAtomIds, hitBondIds) });
      }
      continue;
    }

    if (object.type === "graphic") {
      const plan = planNativeArtVisual(object, { coordinateSpace: "local" });
      if (
        plan.capabilities.isOpenStroke
          ? graphicObjectIntersectsRect(object, rect)
          : rectangleIntersectsRect(rect, documentObjectVisualBounds(object))
      ) {
        objectIds.push(object.id);
      }
      continue;
    }

    if (rectangleIntersectsRect(rect, objectBounds(object, objects))) {
      objectIds.push(object.id);
    }
  }

  return { objectIds, moleculeParts };
}

/**
 * The atoms and bonds one eraser sweep removes from `molecule`, given what the rectangle hit:
 * `hitAtomIds` are the atoms inside it, `hitBondIds` the bonds it crosses. Removing an atom also
 * removes its bonds (`applyNativeMoleculePartDeleteTarget`), so only extra atoms need adding here.
 *
 * An atom the sweep cuts loose (it had bonds, none survive) goes too when it is a bare skeleton
 * carbon, which would otherwise be drawn as a stray "CH4". A labelled, charged or radical atom
 * carries chemistry the user stated, so it stays as a visible fragment to erase on purpose
 * (AGENTS.md §7: never change chemistry silently). An atom that had no bonds before is untouched.
 */
export function eraserSweepMoleculePart(
  molecule: MoleculeObject,
  hitAtomIds: readonly string[],
  hitBondIds: readonly string[]
): { atomIds: string[]; bondIds: string[] } {
  const hitAtoms = new Set(hitAtomIds);
  const hitBonds = new Set(hitBondIds);
  const formerDegree = new Map<string, number>();
  const survivingDegree = new Map<string, number>();
  for (const bond of molecule.bonds) {
    const survives = !hitBonds.has(bond.id) && !hitAtoms.has(bond.fromAtomId) && !hitAtoms.has(bond.toAtomId);
    for (const atomId of [bond.fromAtomId, bond.toAtomId]) {
      formerDegree.set(atomId, (formerDegree.get(atomId) ?? 0) + 1);
      if (survives) {
        survivingDegree.set(atomId, (survivingDegree.get(atomId) ?? 0) + 1);
      }
    }
  }
  const orphanedBareCarbonIds = molecule.atoms
    .filter((atom) =>
      !hitAtoms.has(atom.id) &&
      (formerDegree.get(atom.id) ?? 0) > 0 &&
      (survivingDegree.get(atom.id) ?? 0) === 0 &&
      isBareSkeletonCarbon(atom))
    .map((atom) => atom.id);
  return { atomIds: [...hitAtomIds, ...orphanedBareCarbonIds], bondIds: [...hitBondIds] };
}

function isBareSkeletonCarbon(atom: MoleculeAtom): boolean {
  return atom.element === "C" &&
    (atom.formalCharge ?? 0) === 0 &&
    !atom.markRadicals &&
    atom.labelLiteral !== true &&
    atom.labelVisible !== true;
}

/**
 * Apply an eraser sweep as one document change: whole objects first, then each molecule's touched
 * parts. A molecule the part-delete path refuses (not an editable native graph) is removed whole,
 * as the eraser always did. The electron marks the erased atoms owned, by the commit's owner rule
 * read on the page before the sweep, go in the same change (`withOwnedElectronMarksRemoved`).
 */
export function applyEraserSweep(document: ChemDraftDocument, sweep: EraserSweep): ChemDraftDocument {
  const wholeObjects = new Set(sweep.objectIds);
  const patches: DocumentPatch[] = [...wholeObjects].map(objectId => ({ op: "removeObject", objectId }));
  const touched = [...wholeObjects];
  for (const part of sweep.moleculeParts) {
    if (wholeObjects.has(part.objectId) || (!part.atomIds.length && !part.bondIds.length)) continue;
    patches.push(nativeMoleculePartDeletePatch(document, part) ?? { op: "removeObject", objectId: part.objectId });
    touched.push(part.objectId);
  }
  return withOwnedElectronMarksRemoved(document, applyPatches(document, patches), touched);
}

export function eraserSweepStatus(sweep: EraserSweep): string {
  const atomCount = sweep.moleculeParts.reduce((sum, part) => sum + part.atomIds.length, 0);
  const bondCount = sweep.moleculeParts.reduce((sum, part) => sum + part.bondIds.length, 0);
  const counted = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;
  const pieces = [
    ...(atomCount > 0 ? [counted(atomCount, "atom")] : []),
    ...(bondCount > 0 ? [counted(bondCount, "bond")] : []),
    ...(sweep.objectIds.length > 0 ? [counted(sweep.objectIds.length, "object")] : [])
  ];
  return pieces.length === 0 ? "Nothing erased" : `Erased ${pieces.join(", ")}`;
}

export function selectionInSelectionLasso(
  objects: readonly DocumentObject[],
  points: readonly ClientPoint[]
): { objectIds: string[]; nativeSelection?: NativeMoleculeSelectionPart } {
  if (points.length < 3) {
    return { objectIds: [], nativeSelection: undefined };
  }

  const objectIds: string[] = [];
  let nativeSelection: NativeMoleculeSelectionPart | undefined;

  for (const object of objects) {
    if (object.type === "group") {
      continue;
    }

    if (object.type === "molecule" && isNativeMoleculeGraph(object)) {
      const moleculeSelection = nativeMoleculeSelectionInPolygon(object, points);
      if (!moleculeSelection) {
        continue;
      }

      if (nativeMoleculeSelectionCoversWholeObject(object, moleculeSelection)) {
        objectIds.push(object.id);
        continue;
      }

      nativeSelection ??= moleculeSelection;
      continue;
    }

    if (object.type === "graphic") {
      if (graphicObjectIntersectsPolygon(object, points)) {
        objectIds.push(object.id);
      }
      continue;
    }

    if (polygonIntersectsRect(points, objectBounds(object, objects))) {
      objectIds.push(object.id);
    }
  }

  return promotedSelectionForGroupedObjects(objects, objectIds, nativeSelection);
}

function promotedSelectionForGroupedObjects(
  objects: readonly DocumentObject[],
  objectIds: readonly string[],
  nativeSelection: NativeMoleculeSelectionPart | undefined
): { objectIds: string[]; nativeSelection?: NativeMoleculeSelectionPart } {
  const selectableObjectIds = promoteDocumentObjectIdsToSelectableGroups(objects, objectIds);
  if (!nativeSelection) {
    return { objectIds: selectableObjectIds, nativeSelection: undefined };
  }

  const nativeSelectableId = promoteDocumentObjectIdsToSelectableGroups(objects, [nativeSelection.objectId])[0];
  if (!nativeSelectableId || nativeSelectableId === nativeSelection.objectId) {
    return { objectIds: selectableObjectIds, nativeSelection };
  }

  return {
    objectIds: selectableObjectIds.includes(nativeSelectableId)
      ? selectableObjectIds
      : [...selectableObjectIds, nativeSelectableId],
    nativeSelection: undefined
  };
}

export function selectionInSelectionPolygon(
  objects: readonly DocumentObject[],
  polygon: readonly ClientPoint[]
): { objectIds: string[]; nativeSelection?: NativeMoleculeSelectionPart } {
  if (polygon.length < 3) {
    return { objectIds: [] };
  }

  const objectIds: string[] = [];
  let nativeSelection: NativeMoleculeSelectionPart | undefined;

  for (const object of objects) {
    if (object.type === "molecule" && isNativeMoleculeGraph(object)) {
      const moleculeSelection = nativeMoleculeSelectionInPolygon(object, polygon);
      if (!moleculeSelection) {
        continue;
      }

      // If the lasso caught every atom and bond, it enclosed the whole molecule —
      // select it as an object (resize/rotate as a unit). Testing atom/bond coverage
      // is what the user actually drew around; gating on the padded bounding rect on
      // top of that just made "lasso around everything" unpredictably fall to a
      // fragment selection instead.
      if (nativeMoleculeSelectionCoversWholeObject(object, moleculeSelection)) {
        objectIds.push(object.id);
        continue;
      }

      nativeSelection ??= moleculeSelection;
      continue;
    }

    if (polygonContainsRect(polygon, objectBounds(object, objects))) {
      objectIds.push(object.id);
    }
  }

  return { objectIds, nativeSelection };
}

function nativeMoleculeSelectionCoversWholeObject(
  object: MoleculeObject,
  selection: NativeMoleculeSelectionPart
): boolean {
  if (selection.kind === "atom") {
    return object.atoms.length === 1 && object.bonds.length === 0;
  }
  if (selection.kind === "bond") {
    return object.atoms.length === 0 && object.bonds.length === 1;
  }

  if (selection.kind === "ring" || selection.kind === "rings") {
    return false;
  }

  return (
    selection.atomIds.length === object.atoms.length &&
    selection.bondIds.length === object.bonds.length
  );
}

export function objectBounds(
  object: DocumentObject,
  objects: readonly DocumentObject[] = [object]
): { x: number; y: number; width: number; height: number } {
  return documentObjectInteractionBounds(object, objects);
}

function nativeMoleculeSelectionInRect(
  object: MoleculeObject,
  rect: { x: number; y: number; width: number; height: number }
): NativeMoleculeSelectionPart | undefined {
  const atomIds = object.atoms
    .filter((atom) => pointInRect(atom, rect))
    .map((atom) => atom.id);
  const bondIds = object.bonds
    .filter((bond) => nativeBondIntersectsRect(object, bond, rect))
    .map((bond) => bond.id);

  if (atomIds.length === 0 && bondIds.length === 0) {
    return undefined;
  }

  if (atomIds.length === 1 && bondIds.length === 0) {
    return { objectId: object.id, kind: "atom", atomId: atomIds[0] };
  }

  if (atomIds.length === 0 && bondIds.length === 1) {
    return { objectId: object.id, kind: "bond", bondId: bondIds[0] };
  }

  return { objectId: object.id, kind: "parts", atomIds, bondIds };
}

function nativeMoleculeSelectionInPolygon(
  object: MoleculeObject,
  polygon: readonly ClientPoint[]
): NativeMoleculeSelectionPart | undefined {
  const atomIds = object.atoms
    .filter((atom) => pointInPolygon(atom, polygon))
    .map((atom) => atom.id);
  const bondIds = object.bonds
    .filter((bond) => nativeBondIntersectsPolygon(object, bond, polygon))
    .map((bond) => bond.id);

  if (atomIds.length === 0 && bondIds.length === 0) {
    return undefined;
  }

  if (atomIds.length === 1 && bondIds.length === 0) {
    return { objectId: object.id, kind: "atom", atomId: atomIds[0] };
  }

  if (atomIds.length === 0 && bondIds.length === 1) {
    return { objectId: object.id, kind: "bond", bondId: bondIds[0] };
  }

  return { objectId: object.id, kind: "parts", atomIds, bondIds };
}

function nativeBondIntersectsRect(
  object: MoleculeObject,
  bond: MoleculeObject["bonds"][number],
  rect: { x: number; y: number; width: number; height: number }
): boolean {
  const fromAtom = object.atoms.find((atom) => atom.id === bond.fromAtomId);
  const toAtom = object.atoms.find((atom) => atom.id === bond.toAtomId);
  if (!fromAtom || !toAtom) {
    return false;
  }

  return (
    pointInRect(fromAtom, rect) ||
    pointInRect(toAtom, rect) ||
    lineIntersectsRect(fromAtom, toAtom, rect)
  );
}

function nativeBondIntersectsPolygon(
  object: MoleculeObject,
  bond: MoleculeObject["bonds"][number],
  polygon: readonly ClientPoint[]
): boolean {
  const fromAtom = object.atoms.find((atom) => atom.id === bond.fromAtomId);
  const toAtom = object.atoms.find((atom) => atom.id === bond.toAtomId);
  if (!fromAtom || !toAtom) {
    return false;
  }

  return (
    pointInPolygon(fromAtom, polygon) ||
    pointInPolygon(toAtom, polygon) ||
    lineIntersectsPolygon(fromAtom, toAtom, polygon)
  );
}
