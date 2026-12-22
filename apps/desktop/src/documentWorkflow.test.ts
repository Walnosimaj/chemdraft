import { defaultCases, bondDepiction, insertionDocument, expectDrawingDefaults } from "./drawingDefaults.testHelpers";
import { hitToleranceForScale } from "./interaction/hitTest";
import { rawMolfileFixture } from "@chemdraft/layout-engine/testing";
import { describe, expect, it, vi } from "vitest";
import { computeStructureIdentifiers } from "@chemdraft/rdkit-adapter/identifiers";
import { installNodeRdkitModuleLoader } from "@chemdraft/rdkit-adapter/node";
import { projectGraphicObjectPoint } from "@chemdraft/art-engine";
import { atomDisplayLabel, mechanismArrowGeometry, nativeMoleculeRings, representativeMoleculeBondLength, resolvePageAnchorPoint } from "@chemdraft/layout-engine";
import * as layoutEngine from "@chemdraft/layout-engine";
import { doubleBondStereoState } from "./interaction/doubleBondStereo";
import { signLabelGlyphInkGap, signLabelInkClearancePx } from "../../../packages/layout-engine/src/chargeSignLabelGlyphInk.fixture";
import {
  aromaticFixtures,
  type AromaticFixture,
  kekuleSearchWorkForTesting,
  testMoleculeFromSmiles,
  unresolvableAromaticRing
} from "@chemdraft/layout-engine/testing";
import { longestNativePathWorkForTesting } from "@chemdraft/document-workflow-core/testing";
import { createEmptyDocument as emptyPictureDocument, createImageGraphicObject } from "@chemdraft/chem-core";
import { openChemDraftPayload } from "@chemdraft/cdx-compat";
import * as workflowCore from "@chemdraft/document-workflow-core";
import { nativeSingleBondGraphMetadata } from "@chemdraft/document-workflow-core";
import { depictSmiles2D, perceiveStereoCentersFromMolfile, relayoutMolfile2D } from "@chemdraft/ocl-adapter";
import {
  DefaultNativeDrawingStyle,
  applyPatch,
  applyPatchWithHistory,
  applyPatches,
  nativeDrawingStyleFromObjectStyle,
  createDocumentHistory,
  createCustomPageLayout,
  deserializeDocument,
  inchesToCssPx,
  moleculeToMolfileV2000,
  mmToCssPx,
  redo,
  serializeDocument,
  undo,
  type ChemDraftDocument,
  type DocumentObject,
  type ElectronMarkObject,
  type MechanismArrowObject,
  type GraphicObject,
  type GraphicPaint,
  type GroupObject,
  type MoleculeAtom,
  type MoleculeBond,
  type MoleculeObject,
  type PlusObject,
  type TextObject,
  type ViewMatrix,
  type VisualEffect
} from "@chemdraft/chem-core";
import { decodeBase64UrlUtf8, exportDocumentToCdxml, sha256Utf8Hex } from "@chemdraft/cdx-compat";
import { inspectClipboardPayload } from "@chemdraft/clipboard-adapter";
import {
  applyChargeToolAtPoint,
  applyClipboardPastePayload,
  createSmilesMolecule,
  insertSmilesMolecule,
  insertSmilesMoleculeGrid,
  insertSmilesMoleculeGridStatus,
  type PastedStructureDepiction,
  pastedStructureDepictionFromMolfile,
  applyImportedPageFitRecommendation,
  applyChargeToolAtNativeAtom,
  applyObjectColorToDocumentObjects,
  applyGraphicObjectColorToSelection,
  applyGraphicObjectEyedropperToSelection,
  applyGraphicObjectEffectColorToSelection,
  applyGraphicObjectEffectOpacityToSelection,
  applyGraphicObjectEffectSizeToSelection,
  applyGraphicObjectEffectToSelection,
  applyVisualEffectColorToSelection,
  applyVisualEffectOpacityToSelection,
  applyVisualEffectSizeToSelection,
  applyVisualEffectToSelection,
  deactivateGraphicObjectEffectForSelection,
  deactivateVisualEffectForSelection,
  addGraphicObjectGradientStopForSelection,
  applyGraphicObjectGradientStopColorForSelection,
  applyGraphicObjectGradientStopOffsetForSelection,
  applyGraphicObjectGradientStopOpacityForSelection,
  deleteGraphicObjectGradientStopForSelection,
  deleteGraphicObjectGradientStopAtIndexForSelection,
  applyGraphicObjectNoneToSelection,
  applyGraphicObjectOpacityToSelection,
  applyGraphicObjectPaintTypeToSelection,
  applyGraphicObjectStrokeStyleToSelection,
  applyMoleculeObjectColorToSelection,
  applyMoleculeObjectOpacityToSelection,
  applyMoleculeObjectPaintTypeToSelection,
  applyMoleculeRingEffect,
  applyMoleculeRingFillColor,
  applyMoleculeRingFillOpacity,
  applyMoleculeBaseStylePatch,
  applyMoleculeAtomIndicatorStylePatch,
  applyMoleculeAtomLabelStylePatch,
  applyMoleculeBondStylePatch,
  applyMoleculeTargetBondLength,
  applyMoleculeTargetBondLengthToBonds,
  applyColorToNativeMoleculePart,
  clearMoleculeRingStyles,
  applyNativeArtBooleanOperationToSelection,
  applyToolbarColorToSelection,
  alignSelectedDocumentObjects,
  applyAnalysisToSelectedMolecule,
  applyEditorSaveResultToSelectedObject,
  applyEditorSaveResultWithLabelWarnings,
  applyFreeformSingleBondToolAtPoint,
  applyNativeBondDisplayStyleTarget,
  applyNativeAtomSproutTarget,
  commitNativeAtomLabelTarget,
  applyNativeCarbonylAtAtomTarget,
  applyNativeRingAttachAtAtomTarget,
  applyNativeRingFuseAtBondTarget,
  nativeRingHotkeyAttachAtAtomTarget,
  nativeRingHotkeyFuseAtBondTarget,
  nativeAtomSproutHotkeyTarget,
  applyNativeAtomElementTarget,
  applyNativeAtomLabelClearTarget,
  applyNativeAtomWarningSuppression,
  applyNativeWarningSuppressionToScope,
  nativeAtomHasExplicitLabel,
  applyNativeDoubleBondSideTarget,
  doubleBondSideForPoint,
  applyMoleculeDoubleBondPosition,
  applyNativeMoleculeBondOrderTarget,
  applyNativeMoleculeBondOrderValueTarget,
  applyNativeMoleculeDeleteTarget,
  applyNativeMoleculePartsDelete,
  applyNativeMoleculePartDeleteTarget,
  applyNativeTemplatePlacementPlan,
  applyNativeTemplateToolAtPoint,
  applyNativeTemplateToolAtTarget,
  applyDocumentObjectProjectedPlaneTilt,
  planNativeTemplatePlacement,
  nativeTemplatePlacementResult,
  applyNativeMoleculeEngineRelayout,
  prepareNativeMoleculeEngineRelayout,
  stereoPerceptionMolfile,
  applySingleBondToolAtPoint,
  applySingleBondToolAtNativeAtom,
  nativeSingleBondHotkeyAtAtomTarget,
  nativeSingleBondToolAtPoint,
  nativeFreeformSingleBondToolAtPoint,
  nativeBondDragSourceAtomId,
  cleanUpNativeMolecules2d,
  cleanUpSelectedNativeMolecule2d,
  moleculeHasFusedRingSystem,
  createNativeArtGraphicObject,
  createNativeFreehandGraphicObject,
  createNativeSavePayload,
  createNativeTextObject,
  createNativeTemplateMolecule,
  createNativeSingleBondMolecule,
  createNativeMolfileMolecule,
  createPhase4Document,
  insertTableIntoDocument,
  createSelectionClipboardPayload,
  formatElementList,
  nativeMoleculeUnmodeledMetalElements,
  deleteSelectedDocumentObjects,
  documentObjectVisualBounds,
  documentObjectInteractionBounds,
  distributeSelectedDocumentObjects,
  duplicateSelectedDocumentObjects,
  exportPhase4Cdxml,
  exportPhase4Svg,
  findNativeMoleculeDeleteHit,
  findNativeMoleculeAtomHit,
  flipDocumentObjectsAroundPoint,
  groupSelectedDocumentObjects,
  getSelectedMolecule,
  insertNativeArtGraphicObject,
  nativeArtToolIsLineDraw,
  nativeArtToolSupportsArrowHoverEdit,
  applyNativeArtLineToolAtPoint,
  applyNativeArtLineToolDefaultAtPoint,
  nativeArrowStyleDefaultFromGraphic,
  setNativeArrowStyleDefault,
  clearNativeArrowStyleDefaults,
  nativeArtLineDefaultLengthPx,
  insertAdapterFallbackMolecule,
  applyFormulaTextFormatting,
  applyNativeChainTool,
  applyReactionArrowToolAtPoint,
  bracketKindForToolCommand,
  insertNativeBracket,
  insertNativeReactionArrow,
  planNativeChainVertices,
  planNativeFlexibleChainVertices,
  type PagePoint,
  insertNativeSymbolGlyph,
  convertNativeTextObjectToAtom,
  convertNativeTextObjectToAtomLabel,
  selectedTextToAtomLabelResult,
  insertNativeTextObject,
  nativeArtToolForCommand,
  nativeBracketDefaultSize,
  nativeReactionArrowDefaultLengthPx,
  reactionArrowKindForToolCommand,
  stretchNativeReactionArrowTo,
  symbolGlyphForToolCommand,
  insertNativeMolfileMolecule,
  insertNativeSingleBondMolecule,
  insertNativeTemplateMolecule,
  getSelectedTextObject,
  nativeAtomHitRadiusPx,
  nativeBondLengthPx,
  nativeChargeAssociationRadiusPx,
  reconcileNativeChargeMarks,
  copyAsMolfile,
  copyAsScopeObjects,
  copyAsScopedDocument,
  copyAsSmiles,
  createMechanismArrowBetween,
  applyMechanismArrowControlPoint,
  mechanismArrowHandlePoints,
  nativeChargeMarkCenter,
  nativeChargeMarkMaxMagnitude,
  nativeChargeStackRefusal,
  nativeAtomChargeStackAtCap,
  nativeChargeMarkSizePx,
  nativeAtomValidationState,
  nativeBondStyleForToolCommand,
  nativeElementFromAtomLabel,
  nativeElementFromKeyboardKey,
  nativeTemplateForToolCommand,
  normalizeCommittedDocument,
  normalizeNativeAtomElementLabel,
  nativeMoleculeInvalidAtomStates,
  stereoPerceptionDistinctLabelLimit,
  flattenSpunMolecule,
  nativeElementSymbols,
  nativeElementMass,
  nativeMoleculeUnspellableLabels,
  nativeMoleculePartBounds,
  nativeMoleculeCenter,
  nativeMoleculeTransformState,
  nativeGraphicCornerRadiusEditPoint,
  nativeGraphicPathEditPoints,
  nativeArtToolIsFreehand,
  nativeFreehandStrokeDocument,
  nativeBezierPathDocument,
  nativePolylinePathDocument,
  openNativeDocument,
  prepareGraphicPathForDirectEdit,
  previewNativeMoleculeBondGrowth,
  previewNativeMoleculeFreeformBondGrowth,
  recommendImportedPageFit,
  setDocumentCustomPageSize,
  moveDocumentObject,
  moveNativeMoleculeParts,
  nativeTextObjectMinimumDimensions,
  nativeTextObjectSizeForText,
  reorderNativeMoleculeParts,
  reorderSelectedDocumentObject,
  resolveGroupedDocumentObjectIds,
  resolveToolbarColorSelection,
  resizeNativeMoleculeParts,
  rotateDocumentObject,
  rotateDocumentObjectsAroundPoint,
  rotateSelectedDocumentObjects90,
  rotateNativeMoleculeObjectAroundPoint,
  nativeMoleculePartRotationPivot,
  rotateNativeMoleculeParts,
  snapNativeMoleculePartDragDelta,
  snapNativeMoleculePartRotationDegrees,
  selectedGroupObjectIds,
  tiltNativeMoleculeProjectedPlane,
  tiltNativeMoleculeObjectsProjectedPlane,
  tiltNativeMoleculePartsProjectedPlane,
  tiltPointAroundPageAxis,
  resizeNativeMoleculeObject,
  resizeNativeTextObjectBox,
  moveDocumentObjects,
  reverseGraphicObjectGradientStopsForSelection,
  rotateGraphicObjectGradientStopsForSelection,
  scaleDocumentObjectsAroundPoint,
  proportionalGraphicScale,
  applyGraphicShaftMarkSizeToSelection,
  selectionBounds,
  selectAllDocumentObjects,
  selectedGraphicObjectIds,
  selectedLayerObjectIds,
  selectedVisualEffectObjectIds,
  selectedArtBooleanEligibleObjectIds,
  selectDocumentObject,
  selectDocumentObjectWithinGroup,
  parseSelectionClipboardPayload,
  pasteSelectionClipboardPayload,
  serializeSelectionClipboardPayload,
  swapGraphicObjectFillAndStroke,
  selectDocumentObjects,
  toggleDocumentObjectSelection,
  ungroupSelectedDocumentObjects,
  updateNativeTextObjectScript,
  updateNativeTextObjectScriptRange,
  updateNativeTextObjectStyle,
  updateNativeTextObjectStyleRange,
  updateNativeTextObjectText,
  updateNativeGraphicCornerRadius,
  updateNativeGraphicLinearGradientHandle,
  updateNativeGraphicMarkerHandle,
  updateNativeGraphicPathHandle,
  updateNativeGraphicRadialGradientHandle,
  nativeSingleBondGraphSmiles,
  nativeAtomLabelContextInMolecule,
  type NativeMoleculeDeleteTarget
} from "./documentWorkflow";
import * as OCL from "openchemlib";

function selectedMolecule(document: ChemDraftDocument): MoleculeObject {
  const molecule = getSelectedMolecule(document);
  if (!molecule) {
    throw new Error("Expected selected molecule.");
  }
  return molecule;
}

function orbitalLobeTip(object: GraphicObject): PagePoint {
  const point = object.data.pathNodes?.[0]?.point;
  if (!point) throw new Error("Expected orbital lobe tip node.");
  const center = { x: object.x + object.width / 2, y: object.y + object.height / 2 };
  const radians = object.rotation * Math.PI / 180;
  const dx = point.x - center.x;
  const dy = point.y - center.y;
  return {
    x: center.x + dx * Math.cos(radians) - dy * Math.sin(radians),
    y: center.y + dx * Math.sin(radians) + dy * Math.cos(radians)
  };
}

describe("insertTableIntoDocument", () => {
  it("stores the dimensions of the table layout", () => {
    let id = 0;
    const document = insertTableIntoDocument(createPhase4Document(), {
      columns: 4, rows: 6, headerRows: 1, preset: "grid", center: { x: 300, y: 300 },
      newId: prefix => `${prefix}-${id++}`
    });
    const table = document.pages[0].objects[0];
    if (table.type !== "table") throw new Error("Expected table");
    const layout = layoutEngine.planTableLayout(table);
    expect(table.tableStyle.autoColumnMinEm).toBe(3);
    expect(table.width).toBeCloseTo(layout.width);
    expect(table.height).toBeCloseTo(layout.height);
  });
});

describe("editing unknown-order bonds without storing lossy SMILES", () => {
  function unknownBondDocument(twoUnknownBonds: boolean): ChemDraftDocument {
    const base = createPhase4Document("Unknown Bond Repair");
    const molecule: MoleculeObject = {
      id: "mol_unknown", type: "molecule", x: 100, y: 100, width: 80, height: 20,
      rotation: 0, style: {}, structureFormat: "smiles", structure: "CCC",
      atoms: [
        { id: "a1", element: "C", x: 100, y: 100, formalCharge: 0 },
        { id: "a2", element: "C", x: 140, y: 100, formalCharge: 0 },
        { id: "a3", element: "C", x: 180, y: 100, formalCharge: 0 }
      ],
      bonds: [
        { id: "unknown_left", fromAtomId: "a1", toAtomId: "a2", order: "unknown" },
        { id: "unknown_right", fromAtomId: "a2", toAtomId: "a3", order: twoUnknownBonds ? "unknown" : "single" }
      ],
      superatoms: [], rGroups: []
    };
    return applyPatches(base, [
      { op: "addObject", pageId: base.pages[0].id, object: molecule },
      { op: "setSelection", pageId: base.pages[0].id, objectIds: [molecule.id] }
    ]);
  }

  it("edits a known bond while an unknown bond remains, clearing stale SMILES", async () => {
    const document = unknownBondDocument(false);
    const edited = setNativeBondOrder(document, "unknown_right", "double");
    const molecule = selectedMolecule(edited);
    expect(molecule.structureFormat).toBe("smiles");
    expect(molecule.structure).toBe("");
    expect(molecule.atoms).toEqual(selectedMolecule(document).atoms);
    expect(molecule.bonds).toMatchObject([
      { id: "unknown_left", order: "unknown" }, { id: "unknown_right", order: "double" }
    ]);
    expect(selectedMolecule(document).structure).toBe("CCC");
    expect(selectedMolecule(deserializeDocument(serializeDocument(edited))).structure).toBe("");
    await expect(workflowCore.moleculeSmiles(molecule, 0, [], undefined)).rejects.toThrow(
      "Cannot write SMILES: bond unknown_left has an unknown bond order."
    );
  });

  it("repairs two unknown bonds one at a time and restores SMILES only after both repairs", async () => {
    const document = unknownBondDocument(true);
    await expect(workflowCore.moleculeSmiles(selectedMolecule(document), 0, [], undefined)).rejects.toThrow(
      "Cannot write SMILES: bonds unknown_left, unknown_right have an unknown bond order."
    );

    const firstRepair = setNativeBondOrder(document, "unknown_left", "double");
    const partiallyRepaired = selectedMolecule(firstRepair);
    expect(partiallyRepaired.structure).toBe("");
    expect(partiallyRepaired.bonds).toMatchObject([
      { id: "unknown_left", order: "double" }, { id: "unknown_right", order: "unknown" }
    ]);
    await expect(workflowCore.moleculeSmiles(partiallyRepaired, 0, [], undefined)).rejects.toThrow(
      "Cannot write SMILES: bond unknown_right has an unknown bond order."
    );

    const secondRepair = setNativeBondOrder(firstRepair, "unknown_right", "double");
    const repaired = selectedMolecule(secondRepair);
    expect(repaired.structure).toBe("C=C=C");
    expect(repaired.bonds).toMatchObject([
      { id: "unknown_left", order: "double" }, { id: "unknown_right", order: "double" }
    ]);
    expect(repaired.chemistry).toMatchObject({ formula: "C3H4", atomCount: 3, bondCount: 2, totalCharge: 0 });
    expect(OCL.Molecule.fromSmiles(repaired.structure).getMolecularFormula().formula).toBe("C3H4");
    await expect(workflowCore.moleculeSmiles(repaired, 0, [], undefined)).resolves.toBe("C=C=C");
  });
});

function moleculeById(document: ChemDraftDocument, objectId: string): MoleculeObject {
  const molecule = document.pages
    .flatMap((page) => page.objects)
    .find((object): object is MoleculeObject => object.id === objectId && object.type === "molecule");
  if (!molecule) {
    throw new Error(`Expected molecule "${objectId}".`);
  }
  return molecule;
}

function benzeneRingMolecule(overrides: Partial<MoleculeObject> = {}): MoleculeObject {
  return {
    id: "mol_ring",
    type: "molecule",
    x: 150,
    y: 120,
    width: 120,
    height: 104,
    rotation: 0,
    style: { fillColor: "none" },
    structureFormat: "smiles",
    structure: "c1ccccc1",
    atoms: [
      { id: "atom_001", element: "C", x: 210, y: 120, formalCharge: 0 },
      { id: "atom_002", element: "C", x: 262, y: 150, formalCharge: 0 },
      { id: "atom_003", element: "C", x: 262, y: 210, formalCharge: 0 },
      { id: "atom_004", element: "C", x: 210, y: 240, formalCharge: 0 },
      { id: "atom_005", element: "C", x: 158, y: 210, formalCharge: 0 },
      { id: "atom_006", element: "C", x: 158, y: 150, formalCharge: 0 }
    ],
    bonds: [
      { id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single" },
      { id: "bond_002", fromAtomId: "atom_002", toAtomId: "atom_003", order: "single" },
      { id: "bond_003", fromAtomId: "atom_003", toAtomId: "atom_004", order: "single" },
      { id: "bond_004", fromAtomId: "atom_004", toAtomId: "atom_005", order: "single" },
      { id: "bond_005", fromAtomId: "atom_005", toAtomId: "atom_006", order: "single" },
      { id: "bond_006", fromAtomId: "atom_006", toAtomId: "atom_001", order: "single" }
    ],
    superatoms: [],
    rGroups: [],
    ...overrides
  } satisfies MoleculeObject;
}

function bondLength(molecule: MoleculeObject, bondId: string): number {
  const bond = molecule.bonds.find((candidate) => candidate.id === bondId);
  if (!bond) {
    throw new Error(`Expected bond "${bondId}".`);
  }
  const fromAtom = molecule.atoms.find((atom) => atom.id === bond.fromAtomId);
  const toAtom = molecule.atoms.find((atom) => atom.id === bond.toAtomId);
  if (!fromAtom || !toAtom) {
    throw new Error(`Expected atoms for bond "${bondId}".`);
  }
  return Math.hypot(toAtom.x - fromAtom.x, toAtom.y - fromAtom.y);
}

function moleculeAtomCenter(molecule: MoleculeObject): { x: number; y: number } {
  const xs = molecule.atoms.map((atom) => atom.x);
  const ys = molecule.atoms.map((atom) => atom.y);
  return {
    x: (Math.min(...xs) + Math.max(...xs)) / 2,
    y: (Math.min(...ys) + Math.max(...ys)) / 2
  };
}

function moleculeVisualEffects(document: ChemDraftDocument, objectId: string): VisualEffect[] | undefined {
  return moleculeById(document, objectId).style.visualEffects as VisualEffect[] | undefined;
}

function moleculeInactiveVisualEffects(document: ChemDraftDocument, objectId: string): VisualEffect[] | undefined {
  return moleculeById(document, objectId).style.inactiveVisualEffects as VisualEffect[] | undefined;
}

function graphicById(document: ChemDraftDocument, objectId: string): GraphicObject {
  const graphic = document.pages
    .flatMap((page) => page.objects)
    .find((object): object is GraphicObject => object.id === objectId && object.type === "graphic");
  if (!graphic) {
    throw new Error(`Expected graphic "${objectId}".`);
  }
  return graphic;
}

function objectStyleById(document: ChemDraftDocument, objectId: string): Record<string, unknown> {
  const object = document.pages
    .flatMap((page) => page.objects)
    .find((candidate) => candidate.id === objectId);
  if (!object) {
    throw new Error(`Expected object "${objectId}".`);
  }
  return object.style;
}

function exportedObjectTag(svg: string, objectId: string): string {
  const escapedObjectId = objectId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = svg.match(new RegExp(`<[^>]+data-object-id="${escapedObjectId}"[^>]*>`));
  if (!match) {
    throw new Error(`Expected exported SVG element for "${objectId}".`);
  }
  return match[0];
}

function exportedAttribute(tag: string, attributeName: string): string {
  const escapedAttributeName = attributeName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = tag.match(new RegExp(`\\s${escapedAttributeName}="([^"]+)"`));
  if (!match) {
    throw new Error(`Expected exported SVG attribute "${attributeName}".`);
  }
  return match[1];
}

function svgPathCoordinatePairs(pathD: string): { x: number; y: number }[] {
  const values = pathD.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  const pairs: { x: number; y: number }[] = [];
  for (let index = 0; index + 1 < values.length; index += 2) {
    pairs.push({ x: values[index], y: values[index + 1] });
  }
  return pairs;
}

function growFromAtom(document: ChemDraftDocument, atomId: string, angleDegrees: number): ChemDraftDocument {
  const molecule = selectedMolecule(document);
  const atom = molecule.atoms.find((candidate) => candidate.id === atomId);
  if (!atom) {
    throw new Error(`Expected atom "${atomId}".`);
  }

  const steerDistance = nativeAtomHitRadiusPx * 0.65;
  return applySingleBondToolAtPoint(document, {
    x: atom.x + Math.cos(angleDegrees * Math.PI / 180) * steerDistance,
    y: atom.y + Math.sin(angleDegrees * Math.PI / 180) * steerDistance
  });
}

function growHexaneChain(document: ChemDraftDocument): ChemDraftDocument {
  return [
    ["atom_002", -60],
    ["atom_003", 0],
    ["atom_004", 60],
    ["atom_005", 0]
  ].reduce((current, [atomId, angle]) => growFromAtom(current, String(atomId), Number(angle)), document);
}

function growHeptaneChain(document: ChemDraftDocument): ChemDraftDocument {
  return growFromAtom(growHexaneChain(document), "atom_006", -60);
}

function atomDegreeMap(molecule: MoleculeObject): ReadonlyMap<string, number> {
  const degrees = new Map(molecule.atoms.map((atom) => [atom.id, 0]));
  molecule.bonds.forEach((bond) => {
    degrees.set(bond.fromAtomId, (degrees.get(bond.fromAtomId) ?? 0) + 1);
    degrees.set(bond.toAtomId, (degrees.get(bond.toAtomId) ?? 0) + 1);
  });
  return degrees;
}

function longestPathLength(molecule: MoleculeObject): number {
  const adjacency = new Map(molecule.atoms.map((atom) => [atom.id, [] as string[]]));
  molecule.bonds.forEach((bond) => {
    adjacency.get(bond.fromAtomId)?.push(bond.toAtomId);
    adjacency.get(bond.toAtomId)?.push(bond.fromAtomId);
  });

  return Math.max(...molecule.atoms.flatMap((fromAtom) =>
    molecule.atoms.map((toAtom) => pathLength(fromAtom.id, toAtom.id, adjacency))
  ));
}

function pathLength(fromAtomId: string, toAtomId: string, adjacency: ReadonlyMap<string, readonly string[]>): number {
  const pending: Array<readonly string[]> = [[fromAtomId]];
  const visited = new Set<string>();

  while (pending.length > 0) {
    const path = pending.shift();
    const atomId = path?.[path.length - 1];
    if (!path || !atomId || visited.has(atomId)) {
      continue;
    }
    if (atomId === toAtomId) {
      return path.length;
    }
    visited.add(atomId);
    pending.push(...(adjacency.get(atomId) ?? []).filter((neighborId) => !visited.has(neighborId)).map((neighborId) => [...path, neighborId]));
  }

  return 0;
}

function expectNoDuplicateAtomPositions(molecule: MoleculeObject): void {
  molecule.atoms.forEach((atom, index) => {
    molecule.atoms.slice(index + 1).forEach((otherAtom) => {
      expect(Math.hypot(atom.x - otherAtom.x, atom.y - otherAtom.y)).toBeGreaterThan(nativeBondLengthPx * 0.25);
    });
  });
}

function pointDistance(left: { x: number; y: number }, right: { x: number; y: number }): number {
  return Math.hypot(left.x - right.x, left.y - right.y);
}

function translatedPoint(point: { x: number; y: number }, dx: number, dy: number): { x: number; y: number } {
  return {
    x: point.x + dx,
    y: point.y + dy
  };
}

function scaledPoint(
  point: { x: number; y: number },
  oldCenter: { x: number; y: number },
  newCenter: { x: number; y: number },
  scaleX: number,
  scaleY: number
): { x: number; y: number } {
  return {
    x: newCenter.x + (point.x - oldCenter.x) * scaleX,
    y: newCenter.y + (point.y - oldCenter.y) * scaleY
  };
}

function rotatedPointAround(
  point: { x: number; y: number },
  center: { x: number; y: number },
  degrees: number
): { x: number; y: number } {
  const radians = degToRad(degrees);
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const dx = point.x - center.x;
  const dy = point.y - center.y;
  return {
    x: center.x + dx * cos - dy * sin,
    y: center.y + dx * sin + dy * cos
  };
}

function projectGraphicVisualPoint(
  graphic: GraphicObject,
  point: { x: number; y: number }
): { x: number; y: number } {
  return rotatedPointAround(
    projectGraphicObjectPoint(graphic, point),
    {
      x: graphic.x + Math.max(graphic.width, 1) / 2,
      y: graphic.y + Math.max(graphic.height, 1) / 2
    },
    graphic.rotation
  );
}

function expectPointToBeClose(
  actual: { x: number; y: number } | undefined,
  expected: { x: number; y: number },
  precision = 6
): void {
  expect(actual?.x).toBeCloseTo(expected.x, precision);
  expect(actual?.y).toBeCloseTo(expected.y, precision);
}

function degToRad(degrees: number): number {
  return degrees * Math.PI / 180;
}

function pointOnGraphicEllipse(graphic: GraphicObject, radians: number): { x: number; y: number } {
  const center = graphic.data.arcCenter ?? {
    x: graphic.x + graphic.width / 2,
    y: graphic.y + graphic.height / 2
  };
  return {
    x: center.x + Math.cos(radians) * Math.max(graphic.data.arcRadiusX ?? graphic.width / 2 - 4, 1),
    y: center.y + Math.sin(radians) * Math.max(graphic.data.arcRadiusY ?? graphic.height / 2 - 4, 1)
  };
}

function boundsCenter(bounds: { x: number; y: number; width: number; height: number }): { x: number; y: number; z: number } {
  return {
    x: bounds.x + bounds.width / 2,
    y: bounds.y + bounds.height / 2,
    z: 0
  };
}

function expectedProjectedPlanePoint(
  atom: { x: number; y: number; z?: number },
  center: { x: number; y: number; z?: number },
  tiltXRad: number,
  tiltYRad: number,
  rotationDegrees = 0
): { x: number; y: number; z: number } {
  const cx = Math.cos(tiltXRad);
  const sx = Math.sin(tiltXRad);
  const cy = Math.cos(tiltYRad);
  const sy = Math.sin(tiltYRad);
  const zRad = degToRad(rotationDegrees);
  const cz = Math.cos(zRad);
  const sz = Math.sin(zRad);
  const dx = atom.x - center.x;
  const dy = atom.y - center.y;
  const dz = (atom.z ?? 0) - (center.z ?? 0);

  // Mirrors production projectedPlaneRotationMatrix: R_x · R_y · R_z (screen-space tilt).
  return {
    x: center.x + cy * cz * dx - cy * sz * dy + sy * dz,
    y: center.y + (cx * sz + sx * sy * cz) * dx + (cx * cz - sx * sy * sz) * dy - sx * cy * dz,
    z: (center.z ?? 0) + (sx * sz - cx * sy * cz) * dx + (sx * cz + cx * sy * sz) * dy + cx * cy * dz
  };
}

function moleculeAtom(molecule: MoleculeObject, atomId: string): MoleculeObject["atoms"][number] {
  const atom = molecule.atoms.find((candidate) => candidate.id === atomId);
  if (!atom) {
    throw new Error(`Expected atom "${atomId}".`);
  }

  return atom;
}

function moleculeBondLength(molecule: MoleculeObject, bondId: string): number {
  const bond = molecule.bonds.find((candidate) => candidate.id === bondId);
  if (!bond) {
    throw new Error(`Expected bond "${bondId}".`);
  }

  return pointDistance(moleculeAtom(molecule, bond.fromAtomId), moleculeAtom(molecule, bond.toAtomId));
}

function expectChairCyclohexaneSilhouette(molecule: MoleculeObject): void {
  molecule.bonds.forEach((bond) => {
    expect(moleculeBondLength(molecule, bond.id)).toBeCloseTo(nativeBondLengthPx, 3);
  });

  expectMoleculeHasChairCyclohexaneRing(molecule);
}

function expectMoleculeHasChairCyclohexaneRing(molecule: MoleculeObject): void {
  expect(testSixMemberCarbonRings(molecule).some((ring) => isChairCyclohexaneRing(molecule, ring))).toBe(true);
}

function isChairCyclohexaneRing(molecule: MoleculeObject, ring: TestRingCycle): boolean {
  const turns = ringTurnAngles(molecule, ring);
  const expectedTurns = [30, 30, 75, 75, 135, 135];

  return expectedTurns.every((expectedTurn, index) => {
    const turn = turns[index];
    return turn !== undefined && Math.abs(turn - expectedTurn) < 2;
  });
}

function ringTurnAngles(molecule: MoleculeObject, ring: TestRingCycle): number[] {
  const directions = ring.atomIds.map((atomId, index) => {
    const nextAtomId = ring.atomIds[(index + 1) % ring.atomIds.length] ?? atomId;
    const atom = moleculeAtom(molecule, atomId);
    const nextAtom = moleculeAtom(molecule, nextAtomId);
    return Math.atan2(nextAtom.y - atom.y, nextAtom.x - atom.x) * 180 / Math.PI;
  });

  return directions
    .map((direction, index) => Math.abs(normalizeSignedDegrees((directions[(index + 1) % directions.length] ?? direction) - direction)))
    .sort((left, right) => left - right);
}

function normalizeSignedDegrees(angle: number): number {
  const normalized = ((angle % 360) + 360) % 360;
  return normalized > 180 ? normalized - 360 : normalized;
}

function moleculeBond(molecule: MoleculeObject, bondId: string): MoleculeObject["bonds"][number] {
  const bond = molecule.bonds.find((candidate) => candidate.id === bondId);
  if (!bond) {
    throw new Error(`Expected bond "${bondId}".`);
  }

  return bond;
}

function pointCentroid(points: readonly { x: number; y: number }[]): { x: number; y: number } {
  return points.reduce(
    (sum, point) => ({ x: sum.x + point.x / points.length, y: sum.y + point.y / points.length }),
    { x: 0, y: 0 }
  );
}

function expectedDoubleBondSideTowardPoint(
  molecule: MoleculeObject,
  bondId: string,
  point: { x: number; y: number }
): "left" | "right" {
  const bond = moleculeBond(molecule, bondId);
  const fromAtom = moleculeAtom(molecule, bond.fromAtomId);
  const toAtom = moleculeAtom(molecule, bond.toAtomId);
  const dx = toAtom.x - fromAtom.x;
  const dy = toAtom.y - fromAtom.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) {
    return "left";
  }

  const normal = { x: -dy / length, y: dx / length };
  const midpoint = { x: (fromAtom.x + toAtom.x) / 2, y: (fromAtom.y + toAtom.y) / 2 };
  const score = (point.x - midpoint.x) * normal.x + (point.y - midpoint.y) * normal.y;
  return score >= 0 ? "left" : "right";
}

function expectDoubleBondInsideRing(
  molecule: MoleculeObject,
  bondId: string,
  ringAtomIds: readonly string[]
): void {
  const ringCenter = pointCentroid(ringAtomIds.map((atomId) => moleculeAtom(molecule, atomId)));
  const bond = moleculeBond(molecule, bondId);

  expect(bond.order).toBe("double");
  expect(bond.display?.doubleBondSide).toBe(expectedDoubleBondSideTowardPoint(molecule, bondId, ringCenter));
}

interface TestRingCycle {
  atomIds: string[];
  bondIds: string[];
}

function testSixMemberCarbonRings(molecule: MoleculeObject): TestRingCycle[] {
  const carbonAtomIds = new Set(molecule.atoms.filter((atom) => atom.element === "C").map((atom) => atom.id));
  const adjacency = new Map<string, { atomId: string; bondId: string }[]>();
  molecule.bonds.forEach((bond) => {
    if (!carbonAtomIds.has(bond.fromAtomId) || !carbonAtomIds.has(bond.toAtomId)) {
      return;
    }

    adjacency.set(bond.fromAtomId, [
      ...(adjacency.get(bond.fromAtomId) ?? []),
      { atomId: bond.toAtomId, bondId: bond.id }
    ]);
    adjacency.set(bond.toAtomId, [
      ...(adjacency.get(bond.toAtomId) ?? []),
      { atomId: bond.fromAtomId, bondId: bond.id }
    ]);
  });

  const rings = new Map<string, TestRingCycle>();
  const visit = (startAtomId: string, atomId: string, atomIds: string[], bondIds: string[]) => {
    if (atomIds.length === 6) {
      const closingBond = (adjacency.get(atomId) ?? []).find((edge) => edge.atomId === startAtomId);
      if (closingBond) {
        const nextBondIds = [...bondIds, closingBond.bondId];
        const key = [...nextBondIds].sort().join("|");
        rings.set(key, { atomIds, bondIds: nextBondIds });
      }
      return;
    }

    (adjacency.get(atomId) ?? []).forEach((edge) => {
      if (edge.atomId === startAtomId || atomIds.includes(edge.atomId)) {
        return;
      }

      visit(startAtomId, edge.atomId, [...atomIds, edge.atomId], [...bondIds, edge.bondId]);
    });
  };

  [...carbonAtomIds].forEach((atomId) => {
    visit(atomId, atomId, [atomId], []);
  });

  return [...rings.values()];
}

function expectAromaticDoubleBondsAreInternalPerimeterBonds(molecule: MoleculeObject): void {
  const rings = testSixMemberCarbonRings(molecule);
  const bondMembership = new Map<string, TestRingCycle[]>();
  rings.forEach((ring) => {
    ring.bondIds.forEach((bondId) => {
      bondMembership.set(bondId, [...(bondMembership.get(bondId) ?? []), ring]);
    });
  });

  molecule.bonds.filter((bond) => bond.order === "double").forEach((bond) => {
    const owningRings = bondMembership.get(bond.id) ?? [];
    expect(owningRings).toHaveLength(1);
    expectDoubleBondInsideRing(molecule, bond.id, owningRings[0]?.atomIds ?? []);
  });
}

/**
 * Every carbon carries exactly one double bond (a full Kekulé structure), and each double bond's
 * second line is drawn inside a six-membered ring it belongs to. Unlike the internal-perimeter
 * check, a double bond may sit on a fusion bond (job pk-b-02: a fusion keeps the clicked drawn
 * double bond where it was drawn).
 */
function expectKekuleDoubleBondsInsideRings(molecule: MoleculeObject): void {
  const rings = testSixMemberCarbonRings(molecule);
  molecule.atoms.forEach((atom) => {
    expect(molecule.bonds.filter((bond) => bond.order === "double" &&
      (bond.fromAtomId === atom.id || bond.toAtomId === atom.id)), `atom ${atom.id}`).toHaveLength(1);
  });
  molecule.bonds.filter((bond) => bond.order === "double").forEach((bond) => {
    const owning = rings.filter((ring) => ring.bondIds.includes(bond.id));
    expect(owning.length, `bond ${bond.id}`).toBeGreaterThan(0);
    const sides = owning.map((ring) => expectedDoubleBondSideTowardPoint(
      molecule, bond.id, pointCentroid(ring.atomIds.map((atomId) => moleculeAtom(molecule, atomId)))
    ));
    expect(sides, `bond ${bond.id}`).toContain(bond.display?.doubleBondSide);
  });
}

// job-pk-b-02, master ruling (b): a peri closure's shared carbons keep their double bonds in the older
// benzenoid ring, which is no longer exempt, so string 4 is the first true string (was string 6, sp3).
const periFusionWarning = "Fused ring is not benzene: a ring carbon's double bond points out of the ring. Check the structure.";

/** Ring carbons of an all-carbon polycycle that carry no double bond. */
function carbonsWithoutDoubleBond(molecule: MoleculeObject): string[] {
  return molecule.atoms
    .filter((atom) => atom.element === "C" && !molecule.bonds.some((bond) =>
      bond.order === "double" && (bond.fromAtomId === atom.id || bond.toAtomId === atom.id)))
    .map((atom) => atom.id);
}

function moleculeBondTarget(molecule: MoleculeObject, bondId: string) {
  const bond = moleculeBond(molecule, bondId);
  return {
    objectId: molecule.id,
    kind: "bond" as const,
    bondId: bond.id,
    fromAtomId: bond.fromAtomId,
    toAtomId: bond.toAtomId,
    distanceToPointer: 0
  };
}

function moleculeAtomTarget(molecule: MoleculeObject, atomId: string) {
  const atom = moleculeAtom(molecule, atomId);
  return {
    objectId: molecule.id,
    kind: "atom" as const,
    atomId: atom.id,
    distanceToPointer: 0
  };
}

function moleculeBondMidpoint(molecule: MoleculeObject, bondId: string): { x: number; y: number } {
  const bond = moleculeBond(molecule, bondId);
  const fromAtom = moleculeAtom(molecule, bond.fromAtomId);
  const toAtom = moleculeAtom(molecule, bond.toAtomId);

  return {
    x: (fromAtom.x + toAtom.x) / 2,
    y: (fromAtom.y + toAtom.y) / 2
  };
}

function rightmostSixMemberRingPerimeterBondId(molecule: MoleculeObject): string {
  const rings = testSixMemberCarbonRings(molecule);
  const membership = new Map<string, number>();
  rings.forEach((ring) => {
    ring.bondIds.forEach((bondId) => {
      membership.set(bondId, (membership.get(bondId) ?? 0) + 1);
    });
  });

  const perimeterBonds = molecule.bonds
    .filter((bond) => membership.get(bond.id) === 1)
    .map((bond) => ({ bond, midpoint: moleculeBondMidpoint(molecule, bond.id) }))
    .sort((a, b) => b.midpoint.x - a.midpoint.x || a.bond.id.localeCompare(b.bond.id));
  const bondId = perimeterBonds[0]?.bond.id;
  if (!bondId) {
    throw new Error("Expected at least one six-membered ring perimeter bond");
  }

  return bondId;
}

function atomDegree(molecule: MoleculeObject, atomId: string): number {
  return molecule.bonds.filter((bond) => bond.fromAtomId === atomId || bond.toAtomId === atomId).length;
}

function expectUsableNativeMoleculeGraph(
  molecule: MoleculeObject,
  context = molecule.id,
  options: { minimumAtomDistancePx?: number } = {}
): void {
  const atomIds = new Set(molecule.atoms.map((atom) => atom.id));
  const minimumAtomDistancePx = options.minimumAtomDistancePx ?? 0.5;

  expect(molecule.atoms.length).toBeGreaterThan(0);
  expect(molecule.bonds.length).toBeGreaterThan(0);
  expect(molecule.atoms.every((atom) =>
    atom.id.length > 0 &&
    atom.element.length > 0 &&
    Number.isFinite(atom.x) &&
    Number.isFinite(atom.y)
  )).toBe(true);
  expect(molecule.bonds.every((bond) =>
    bond.id.length > 0 &&
    bond.fromAtomId !== bond.toAtomId &&
    atomIds.has(bond.fromAtomId) &&
    atomIds.has(bond.toAtomId)
  )).toBe(true);
  expect(molecule.structure.length).toBeGreaterThan(0);
  expect(molecule.chemistry?.atomCount).toBe(molecule.atoms.length);
  expect(molecule.chemistry?.bondCount).toBe(molecule.bonds.length);
  molecule.atoms.forEach((atom, index) => {
    molecule.atoms.slice(index + 1).forEach((otherAtom) => {
      expect(
        Math.hypot(atom.x - otherAtom.x, atom.y - otherAtom.y),
        `${context} ${molecule.id} ${atom.id}/${otherAtom.id}`
      ).toBeGreaterThan(minimumAtomDistancePx);
    });
  });
}

function moleculeAngleDegrees(molecule: MoleculeObject, leftAtomId: string, centerAtomId: string, rightAtomId: string): number {
  const left = moleculeAtom(molecule, leftAtomId);
  const center = moleculeAtom(molecule, centerAtomId);
  const right = moleculeAtom(molecule, rightAtomId);
  const leftAngle = Math.atan2(left.y - center.y, left.x - center.x);
  const rightAngle = Math.atan2(right.y - center.y, right.x - center.x);
  const delta = Math.abs(((rightAngle - leftAngle) * 180 / Math.PI + 540) % 360 - 180);

  return delta;
}

function cyclopentaneVerticesFromBond(
  molecule: MoleculeObject
): Array<{ x: number; y: number }> {
  const firstAtom = molecule.atoms.find((atom) => atom.id === "atom_001");
  const secondAtom = molecule.atoms.find((atom) => atom.id === "atom_002");
  if (!firstAtom || !secondAtom) {
    throw new Error("Expected starting bond atoms.");
  }

  const bondLength = pointDistance(firstAtom, secondAtom);
  // Walk a regular pentagon off the seed bond: each edge turns +72° from the previous one,
  // measured from the seed bond's own direction (the seed rises at 30° now, not flat).
  const seedAngle = Math.atan2(secondAtom.y - firstAtom.y, secondAtom.x - firstAtom.x);
  const vertices: Array<{ x: number; y: number }> = [firstAtom, secondAtom];
  [1, 2, 3].forEach((step) => {
    const angle = seedAngle + step * (72 * Math.PI / 180);
    const previous = vertices[vertices.length - 1];
    vertices.push({
      x: previous.x + Math.cos(angle) * bondLength,
      y: previous.y + Math.sin(angle) * bondLength
    });
  });

  return vertices;
}

function setNativeAtomElement(
  document: ChemDraftDocument,
  atomId: string,
  element: string,
  options: { literal?: boolean } = {}
): ChemDraftDocument {
  const molecule = selectedMolecule(document);
  return applyNativeAtomElementTarget(document, {
    objectId: molecule.id,
    kind: "atom",
    atomId,
    distanceToPointer: 0
  }, element, options);
}

function cycleNativeBondOrder(document: ChemDraftDocument, bondId: string): ChemDraftDocument {
  const molecule = selectedMolecule(document);
  const bond = molecule.bonds.find((candidate) => candidate.id === bondId);
  if (!bond) {
    throw new Error(`Expected bond "${bondId}".`);
  }

  return applyNativeMoleculeBondOrderTarget(document, {
    objectId: molecule.id,
    kind: "bond",
    bondId: bond.id,
    fromAtomId: bond.fromAtomId,
    toAtomId: bond.toAtomId,
    distanceToPointer: 0
  });
}

function setNativeBondOrder(
  document: ChemDraftDocument,
  bondId: string,
  order: "double" | "triple"
): ChemDraftDocument {
  const molecule = selectedMolecule(document);
  const bond = molecule.bonds.find((candidate) => candidate.id === bondId);
  if (!bond) {
    throw new Error(`Expected bond "${bondId}".`);
  }

  return applyNativeMoleculeBondOrderValueTarget(document, {
    objectId: molecule.id,
    kind: "bond",
    bondId: bond.id,
    fromAtomId: bond.fromAtomId,
    toAtomId: bond.toAtomId,
    distanceToPointer: 0
  }, order);
}

function attachExplicitHydrogen(
  document: ChemDraftDocument,
  sourceAtomId: string,
  angleDegrees: number
): ChemDraftDocument {
  const molecule = selectedMolecule(document);
  const sourceAtom = molecule.atoms.find((atom) => atom.id === sourceAtomId);
  if (!sourceAtom) {
    throw new Error(`Expected source atom "${sourceAtomId}".`);
  }

  const hydrogenBondLength = nativeBondLengthPx * 0.7;
  const withHydrogenBond = applyFreeformSingleBondToolAtPoint(
    document,
    molecule.id,
    sourceAtomId,
    {
      x: sourceAtom.x + Math.cos(angleDegrees * Math.PI / 180) * hydrogenBondLength,
      y: sourceAtom.y + Math.sin(angleDegrees * Math.PI / 180) * hydrogenBondLength
    },
    { forceCustomLength: true }
  );
  const hydrogenAtomId = selectedMolecule(withHydrogenBond).atoms.at(-1)?.id;
  if (!hydrogenAtomId) {
    throw new Error("Expected explicit hydrogen atom.");
  }

  return setNativeAtomElement(withHydrogenBond, hydrogenAtomId, "H");
}

function averagePoint(points: readonly { x: number; y: number }[]): { x: number; y: number } {
  return {
    x: points.reduce((sum, point) => sum + point.x, 0) / points.length,
    y: points.reduce((sum, point) => sum + point.y, 0) / points.length
  };
}

const clipboardEtheneMolfile = [
  "Clipboard ethene",
  "  ChemDraft",
  "",
  "  2  1  0  0  0  0            999 V2000",
  "   -0.7500    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
  "    0.7500    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
  "  1  2  2  0  0  0  0",
  "M  END"
].join("\n");

const chemdrawMacClipboardMolfile = lengthPrefixedClipboardMolfile([
  "  ChemDraw06022613552D",
  "  6  5  0  0  0  0  0  0  0  0999 V2000",
  "   -1.7862   -0.2062    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
  "   -1.0717    0.2062    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
  "   -0.3572   -0.2062    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
  "    0.3572    0.2062    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
  "    1.0717   -0.2062    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
  "    1.7862    0.2062    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
  "  1  2  1  0        0",
  "  2  3  1  0        0",
  "  3  4  1  0        0",
  "  4  5  1  0        0",
  "  5  6  1  0        0",
  "M  END"
]);

const chemdrawMacClipboardRxnfile = lengthPrefixedClipboardMolfile([
  "$RXN",
  "      ChemDraw 0602202615382D",
  "  1  1",
  "$MOL",
  "  ChemDraw06022615382D",
  "  2  1  0  0  0  0            999 V2000",
  "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
  "    1.5600    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
  "  1  2  1  0        0",
  "M  END",
  "$MOL",
  "  ChemDraw06022615382D",
  "  2  1  0  0  0  0            999 V2000",
  "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
  "    1.5600    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
  "  1  2  2  0        0",
  "M  END"
]);

describe("SMILES molecule grid", () => {
  function entry(atomCount: number) {
    const depiction: PastedStructureDepiction = {
      atoms: Array.from({ length: atomCount }, (_, index) => ({ element: "C", x: index * 1.5, y: index * 1.5, charge: 0 })),
      bonds: Array.from({ length: atomCount - 1 }, (_, index) => ({ from: index, to: index + 1, order: "single", wedge: null }))
    };
    return { smiles: "C".repeat(atomCount), depiction };
  }

  function expectContainedAndSeparated(document: ChemDraftDocument) {
    const page = document.pages[0];
    for (const [index, molecule] of page.objects.entries()) {
      expect(molecule.x).toBeGreaterThanOrEqual(24);
      expect(molecule.y).toBeGreaterThanOrEqual(24);
      expect(molecule.x + molecule.width).toBeLessThanOrEqual(page.width - 24);
      expect(molecule.y + molecule.height).toBeLessThanOrEqual(page.height - 24);
      for (const other of page.objects.slice(index + 1)) {
        const overlaps = molecule.x < other.x + other.width && molecule.x + molecule.width > other.x
          && molecule.y < other.y + other.height && molecule.y + molecule.height > other.y;
        expect(overlaps).toBe(false);
      }
    }
  }

  it("centers six varied molecules in uniform row-major cells and selects all ids", () => {
    const document = createPhase4Document("SMILES grid");
    const entries = [11, 7, 9, 8, 10, 6].map(entry);
    const result = insertSmilesMoleculeGrid(document, { x: 800, y: 1000 }, entries);
    const objects = result.document.pages[0].objects;
    expect(result).toMatchObject({ columns: 3, rows: 2, pageResized: false });
    expect(result.document.selection.objectIds).toEqual(result.objectIds);
    expect(new Set(result.objectIds).size).toBe(6);
    expect(objects.map((object) => object.compatibility?.unknown?.smiles)).toEqual(entries.map((item) => item.smiles));
    expect(document.pages[0].objects).toEqual([]);
    expect(result.document.pages[0].layout).toEqual(document.pages[0].layout);
    const cellWidth = Math.max(...objects.map((object) => object.width)) + 32;
    const cellHeight = Math.max(...objects.map((object) => object.height)) + 32;
    objects.forEach((object, index) => {
      expect(object.x + object.width / 2).toBeCloseTo(24 + (index % 3 + 0.5) * cellWidth);
      expect(object.y + object.height / 2).toBeCloseTo(24 + (Math.floor(index / 3) + 0.5) * cellHeight);
      if (object.type !== "molecule") throw new Error("Expected a molecule");
      expect(object.style.bondLengthPx).toBe(nativeBondLengthPx);
      expect(Math.hypot(object.atoms[1].x - object.atoms[0].x, object.atoms[1].y - object.atoms[0].y))
        .toBeCloseTo(nativeBondLengthPx);
    });
    expectContainedAndSeparated(result.document);
    expect(insertSmilesMoleculeGridStatus(result, 2)).toBe("Pasted 6 SMILES structures in a 3 × 2 grid; 2 tokens skipped");
  });

  it("grows a Letter page for thirty structures without clamping overflowing rows together", () => {
    const document = createPhase4Document("Large grid");
    const result = insertSmilesMoleculeGrid(document, { x: 200, y: 200 }, Array.from({ length: 30 }, () => entry(11)));
    expect(result).toMatchObject({ columns: 3, rows: 10, pageResized: true });
    expect(result.document.pages[0].width).toBeGreaterThanOrEqual(document.pages[0].width);
    expect(result.document.pages[0].height).toBeGreaterThan(document.pages[0].height);
    expect(result.document.pages[0].layout).toMatchObject({ presetId: "custom", sourceUnit: "inch" });
    expect(result.document.selection.objectIds).toEqual(result.objectIds);
    expectContainedAndSeparated(result.document);
    expect(insertSmilesMoleculeGridStatus(result, 1, [], { document: result.document, decision: "enlarge", overflowObjectIds: [] })).toMatch(/^Pasted 30 SMILES structures in a 3 × 10 grid \(page grown to Custom 8\.5 × [\d.]+ in\); 1 token skipped$/);
  });

  it("uses origin when the whole grid fits there, including for single-atom depictions", () => {
    const result = insertSmilesMoleculeGrid(createPhase4Document("At origin"), { x: 100, y: 80 }, [entry(1), entry(2)], { gutterPx: 16 });
    expect(result).toMatchObject({ columns: 2, rows: 1, pageResized: false });
    const [first, second] = result.document.pages[0].objects;
    expect(first.x).toBeCloseTo(108);
    expect(first.y).toBeCloseTo(80 + (second.height + 16 - first.height) / 2);
    expect(second.x - first.x).toBeCloseTo(first.width + 16);
    expectContainedAndSeparated(result.document);
  });

  it("grows width for oversized cells, keeps the current unit and never shrinks height", () => {
    const document = setDocumentCustomPageSize(createPhase4Document("Metric grid"), { width: 100, height: 500, unit: "mm" });
    const result = insertSmilesMoleculeGrid(document, { x: 24, y: 24 }, [entry(40), entry(40)]);
    expect(result).toMatchObject({ columns: 1, rows: 2, pageResized: true });
    expect(result.document.pages[0].width).toBeGreaterThan(document.pages[0].width);
    expect(result.document.pages[0].height).toBeGreaterThanOrEqual(document.pages[0].height);
    expect(result.document.pages[0].layout.sourceUnit).toBe("mm");
    expectContainedAndSeparated(result.document);
  });

  it("preserves existing objects and chemistry while reserving unique ids for the entire batch", () => {
    const document = createPhase4Document("Existing molecule");
    const depiction = entry(4).depiction;
    const existing = createSmilesMolecule(document, { x: 400, y: 800 }, depiction, "CCCC");
    const seeded = applyPatch(document, { op: "addObject", pageId: document.pages[0].id, object: existing });
    const result = insertSmilesMoleculeGrid(seeded, { x: 24, y: 24 }, [entry(4), entry(4)]);
    expect(result.document.pages[0].objects[0]).toEqual(existing);
    expect(result.objectIds).not.toContain(existing.id);
    expect(new Set(result.objectIds).size).toBe(2);
    expect(result.document.selection.objectIds).toEqual(result.objectIds);
  });

  it("leaves the document alone for an empty list", () => {
    const document = createPhase4Document("Empty grid");
    expect(insertSmilesMoleculeGrid(document, { x: 24, y: 24 }, []))
      .toEqual({ document, objectIds: [], columns: 0, rows: 0, pageResized: false });
  });
});

describe("Phase 4 document workflow", () => {
  it("creates a real blank native document and inserts an adapter-backed fallback molecule", () => {
    const document = createPhase4Document("Phase 4 Fixture.chemdraft");
    const withObject = insertAdapterFallbackMolecule(document);

    expect(document.pages[0].objects).toEqual([]);
    expect(withObject.pages[0].objects).toHaveLength(1);
    expect(withObject.pages[0].objects[0]).toMatchObject({
      type: "molecule",
      structureFormat: "smiles",
      structure: "CCO",
      compatibility: {
        sourceFormat: "editor-adapter-fallback"
      }
    });
    expect(withObject.selection.objectIds).toEqual([withObject.pages[0].objects[0].id]);
    expect(getSelectedMolecule(withObject)?.structure).toBe("CCO");
  });

  it("saves and opens the Phase 4 native document subset", () => {
    const document = applySingleBondToolAtPoint(
      insertAdapterFallbackMolecule(createPhase4Document("Round Trip")),
      { x: 600, y: 600 }
    );
    const payload = createNativeSavePayload(document);
    const reopened = openNativeDocument(payload.contents);

    expect(payload.filename).toBe("Round-Trip.chemdraft");
    expect(payload.mimeType).toBe("chemical/x-cdxml");
    expect(payload.contents).toContain("<CDXML");
    expect(payload.warnings).toEqual([]);
    expect(reopened.source).toBe("native-payload");
    expect(reopened.warnings).toEqual([]);
    // JSON omits the unanalyzed fallback's chemistry: undefined; compare all serialized content.
    // Molecule preset IDs are preserved by 1.1.1 and require no compatibility header.
    expect(reopened.document).toEqual(JSON.parse(JSON.stringify(document)));
  });

  it("hashes the embedded native document, not the whole envelope", () => {
    const document = applySingleBondToolAtPoint(createPhase4Document("Hash"), { x: 600, y: 600 });
    const payload = createNativeSavePayload(document);
    const encoded = /Name="org\.chemdraft\/native-document"[^>]*Value="([^"]*)"/.exec(payload.contents)?.[1];
    expect(encoded).toBeDefined();
    const nativeJson = decodeBase64UrlUtf8(encoded!);
    expect(payload.payloadHash).toBe(sha256Utf8Hex(nativeJson));
    expect(payload.payloadHash).toBe(exportDocumentToCdxml(document).nativePayloadHash);
    expect(payload.payloadHash).not.toBe(sha256Utf8Hex(payload.contents));
  });

  it("builds a save payload once per engine document", () => {
    const document = applySingleBondToolAtPoint(createPhase4Document("Cached"), { x: 600, y: 600 });
    const first = createNativeSavePayload(document);
    // The same object back: the export did not run again.
    expect(createNativeSavePayload(document)).toBe(first);
    expect(Object.isFrozen(first)).toBe(true);

    const edited = applySingleBondToolAtPoint(document, { x: 300, y: 300 });
    const afterEdit = createNativeSavePayload(edited);
    expect(afterEdit).not.toBe(first);
    expect(afterEdit.contents).not.toBe(first.contents);
    expect(afterEdit.payloadHash).not.toBe(first.payloadHash);

    // A document the engine did not produce may be mutated between saves, so it is never cached.
    const handBuilt = { ...document, title: "Hand Built" };
    const handBuiltPayload = createNativeSavePayload(handBuilt);
    expect(createNativeSavePayload(handBuilt)).not.toBe(handBuiltPayload);
    expect(handBuiltPayload.filename).toBe("Hand-Built.chemdraft");
  });

  it("saves and opens per-ring molecule styles", () => {
    const base = createPhase4Document("Ring Style Round Trip");
    const molecule = benzeneRingMolecule();
    const ringKey = "bond_001|bond_002|bond_003|bond_004|bond_005|bond_006";
    const target = { objectId: molecule.id, kind: "ring" as const, ringKey };
    const document = applyPatches(base, [
      { op: "addObject", pageId: base.pages[0].id, object: molecule },
      { op: "setSelection", pageId: base.pages[0].id, objectIds: [molecule.id] }
    ]);
    const styled = applyMoleculeRingEffect(
      applyMoleculeRingFillOpacity(
        applyMoleculeRingFillColor(document, target, "#1f5fbf"),
        target,
        0.54
      ),
      target,
      "shadow"
    );

    const reopened = openNativeDocument(createNativeSavePayload(styled).contents);

    expect(reopened.source).toBe("native-payload");
    expect(reopened.warnings).toEqual([]);
    const reopenedMolecule = moleculeById(reopened.document!, molecule.id);
    const ringStyle = (reopenedMolecule.style.ringStyles as Record<string, Record<string, unknown>>)[ringKey];
    expect(reopenedMolecule.atoms).toEqual(molecule.atoms);
    expect(reopenedMolecule.bonds).toEqual(molecule.bonds);
    expect(ringStyle.fillColor).toBe("#1f5fbf");
    expect(ringStyle.fillOpacity).toBe(0.54);
    expect((ringStyle.visualEffects as VisualEffect[])[0]).toMatchObject({ kind: "shadow" });
  });

  it("recommends a custom page sized exactly to oversized imported content", () => {
    const document = createPhase4Document("Oversized Import");
    const oversizedMolecule: MoleculeObject = {
      id: "mol_oversized_import",
      type: "molecule",
      x: 96,
      y: 120,
      width: 2500,
      height: 1300,
      rotation: 0,
      style: {},
      structureFormat: "unknown",
      structure: "",
      atoms: [],
      bonds: [],
      superatoms: [],
      rGroups: []
    };
    const imported = {
      ...document,
      pages: [{
        ...document.pages[0],
        objects: [oversizedMolecule]
      }]
    };

    const recommendation = recommendImportedPageFit(imported);

    // A custom exact-fit, in the current page's unit (US Letter ⇒ inches), wider than tall.
    expect(recommendation).toMatchObject({
      currentPresetId: "letter",
      currentOrientation: "portrait",
      recommendedPresetId: "custom",
      recommendedOrientation: "landscape"
    });
    expect(recommendation?.recommendedPageTitle).toMatch(/^Custom .+ in$/);
    expect(recommendation?.recommendedLayout.sourceUnit).toBe("inch");
    // Existing non-minimum recommendations retain their exact-fit calculation.
    expect(recommendation).toMatchObject({
      requiredWidthPx: 2548,
      requiredHeightPx: 1348,
      recommendedPageTitle: "Custom 26.55 × 14.05 in"
    });
    // The custom layout fully contains the content (rounded up, never clipped).
    expect(recommendation!.recommendedLayout.widthPx).toBeGreaterThanOrEqual(recommendation!.requiredWidthPx);
    expect(recommendation!.recommendedLayout.heightPx).toBeGreaterThanOrEqual(recommendation!.requiredHeightPx);

    const resized = applyImportedPageFitRecommendation(imported, recommendation!);
    expect(resized.pages[0].layout.presetId).toBe("custom");
    expect(resized.pages[0].width).toBeGreaterThanOrEqual(recommendation!.requiredWidthPx);
    expect(resized.pages[0].height).toBeGreaterThanOrEqual(recommendation!.requiredHeightPx);
    // Identity/size preserved; the content is nudged onto the exactly-sized page so it fits.
    const placed = resized.pages[0].objects[0] as MoleculeObject;
    expect(placed).toMatchObject({ id: "mol_oversized_import", type: "molecule", width: 2500, height: 1300 });
    expect(placed.x).toBeGreaterThanOrEqual(0);
    expect(placed.y).toBeGreaterThanOrEqual(0);
    expect(placed.x + placed.width).toBeLessThanOrEqual(resized.pages[0].width + 1e-6);
    expect(placed.y + placed.height).toBeLessThanOrEqual(resized.pages[0].height + 1e-6);
  });

  it("keeps a long flat imported carbon chain at least as large as the smallest paper edge", () => {
    const atoms = Array.from({ length: 30 }, (_, index) => ({
      id: `atom_${index + 1}`,
      element: "C",
      x: index * 36,
      y: index % 2 === 0 ? 0 : 18,
      formalCharge: 0
    }));
    const bonds = atoms.slice(1).map((atom, index) => ({
      id: `bond_${index + 1}`,
      fromAtomId: atoms[index]!.id,
      toAtomId: atom.id,
      order: "single" as const
    }));
    const document = createPhase4Document("Flat Imported Chain");
    const imported = {
      ...document,
      pages: [{
        ...document.pages[0],
        objects: [{
          id: "mol_flat_chain",
          type: "molecule",
          x: -24,
          y: 300,
          width: 30 * 36,
          height: 18,
          rotation: 0,
          style: {},
          structureFormat: "unknown",
          structure: "",
          atoms,
          bonds,
          superatoms: [],
          rGroups: []
        } satisfies MoleculeObject]
      }]
    };

    const recommendation = recommendImportedPageFit(imported);

    // A10's 26 mm short edge is the codebase's smallest standard paper dimension.
    expect(recommendation?.requiredHeightPx).toBeGreaterThanOrEqual(mmToCssPx(26));
    expect(recommendation?.recommendedLayout.heightPx).toBeGreaterThanOrEqual(mmToCssPx(26));
  });

  it("fits an anchored mechanism arrow from its moved atoms instead of its stale rectangle", () => {
    let document = insertNativeSingleBondMolecule(createPhase4Document("Moved Arrow Import"), { x: 200, y: 300 });
    const source = selectedMolecule(document);
    document = insertNativeSingleBondMolecule(document, { x: 500, y: 300 });
    const target = selectedMolecule(document);
    const withArrow = createMechanismArrowBetween(document, "full-headed",
      { kind: "atom", objectId: source.id, atomId: "atom_001" },
      { kind: "atom", objectId: target.id, atomId: "atom_001" }
    );
    const arrow = withArrow.pages[0].objects.find((object): object is MechanismArrowObject =>
      object.type === "mechanism-arrow"
    )!;
    const moved = moveDocumentObject(
      withArrow,
      source.id,
      { x: source.x + 900, y: source.y },
      { clampToPage: false }
    );
    const page = moved.pages[0];
    const movedArrow = page.objects.find((object): object is MechanismArrowObject => object.id === arrow.id)!;
    const liveArrowBounds = documentObjectInteractionBounds(movedArrow, page.objects);
    const staleLeft = Math.min(arrow.x, ...page.objects.map((object) => object.x));

    const recommendation = recommendImportedPageFit(moved)!;

    expect(recommendation.contentBounds.x + recommendation.contentBounds.width).toBeCloseTo(
      Math.max(liveArrowBounds.x + liveArrowBounds.width, ...page.objects.map((object) => object.x + object.width)),
      6
    );
    // Its stale rectangle still reaches the source's old position; live anchors begin at the
    // unchanged target instead, so using stored geometry would make a wider recommendation.
    expect(recommendation.contentBounds.x).toBeGreaterThan(staleLeft);
  });

  it("applies a custom page size in inches or millimetres and round-trips through the schema", () => {
    const inches = setDocumentCustomPageSize(createPhase4Document("Custom in"), { width: 13, height: 9, unit: "inch" });
    expect(inches.pages[0].layout).toMatchObject({ presetId: "custom", sourceUnit: "inch", sourceWidth: 13, sourceHeight: 9, orientation: "landscape" });
    expect(inches.pages[0].width).toBeCloseTo(inchesToCssPx(13), 6);
    expect(inches.pages[0].height).toBeCloseTo(inchesToCssPx(9), 6);
    // Survives strict serialize → deserialize (the schema accepts the custom layout).
    expect(deserializeDocument(serializeDocument(inches)).pages[0].layout.sourceWidth).toBe(13);

    const metric = setDocumentCustomPageSize(createPhase4Document("Custom mm"), { width: 300, height: 400, unit: "mm" });
    expect(metric.pages[0].layout).toMatchObject({ presetId: "custom", sourceUnit: "mm", orientation: "portrait" });
    expect(metric.pages[0].width).toBeCloseTo(mmToCssPx(300), 6);
    expect(metric.pages[0].height).toBeCloseTo(mmToCssPx(400), 6);
  });

  it("creates and inserts a real native single-bond molecule through document patches", () => {
    const document = createPhase4Document("Bond Fixture");
    const molecule = createNativeSingleBondMolecule(document, { x: 200, y: 220 });
    const withBond = insertNativeSingleBondMolecule(document, { x: 200, y: 220 });

    // The seed bond rises left-to-right at the zig-zag half-angle derived from the preset the
    // molecule carries — (180° − chainAngleDegrees)/2, 30° for the default 120° — like
    // ChemDraw's first bond, instead of lying flat. Derived rather than hardcoded so a preset
    // with a different chain angle reshapes the first bond too.
    const firstBondHalfAngle = ((180 - DefaultNativeDrawingStyle.chainAngleDegrees) / 2) * (Math.PI / 180);
    expect(molecule).toMatchObject({
      type: "molecule",
      structureFormat: "smiles",
      structure: "CC",
      atoms: [
        {
          id: "atom_001",
          element: "C",
          x: 200 - (nativeBondLengthPx / 2) * Math.cos(firstBondHalfAngle),
          y: 220 + (nativeBondLengthPx / 2) * Math.sin(firstBondHalfAngle),
          formalCharge: 0
        },
        {
          id: "atom_002",
          element: "C",
          x: 200 + (nativeBondLengthPx / 2) * Math.cos(firstBondHalfAngle),
          y: 220 - (nativeBondLengthPx / 2) * Math.sin(firstBondHalfAngle),
          formalCharge: 0
        }
      ],
      bonds: [{ id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single" }],
      chemistry: {
        formula: "C2H6",
        atomCount: 2,
        bondCount: 1,
        totalCharge: 0
      },
      style: {
        stylePresetId: "chemdraft.synthetic",
        bondLengthPx: nativeBondLengthPx,
        source: "chemdraft-native-drawing",
        drawingPrimitive: "single-bond"
      }
    });
    expect(document.pages[0].objects).toEqual([]);
    expect(withBond.pages[0].objects).toHaveLength(1);
    expect(withBond.pages[0].objects[0]).toMatchObject({ id: "mol_bond_001", structure: "CC" });
    expect(withBond.selection.objectIds).toEqual(["mol_bond_001"]);
  });

  it("selects all canvas objects on the active page", () => {
    const blank = createPhase4Document("Select All Fixture");
    const withBond = insertNativeSingleBondMolecule(blank, { x: 200, y: 220 });
    const withText = insertNativeTextObject(withBond, { x: 280, y: 260 }, "note");
    const selected = selectAllDocumentObjects(withText, withText.pages[0].id);
    const objectIds = withText.pages[0].objects.map((object) => object.id);

    expect(selectAllDocumentObjects(blank, blank.pages[0].id)).toBe(blank);
    expect(selected.selection).toEqual({
      pageId: withText.pages[0].id,
      objectIds
    });
    expect(selectAllDocumentObjects(selected, selected.pages[0].id)).toBe(selected);
  });

  it("counts formula hydrogens with the same charge rule the drawn label uses", () => {
    // The label became charge-aware while the formula kept counting against the neutral valence,
    // so methoxide drew as "O-" with no hydrogen while the formula still reported one. A formula
    // that contradicts the structure beside it is worse than either being wrong on its own.
    const base = insertNativeSingleBondMolecule(createPhase4Document("Alkoxide"), { x: 200, y: 200 });
    const seed = base.pages[0].objects[0] as MoleculeObject;
    const charged = applyPatches(base, [{
      op: "updateObject",
      objectId: seed.id,
      changes: {
        atoms: seed.atoms.map((atom, index) => (
          index === 1 ? { ...atom, element: "O", formalCharge: -1 } : atom
        ))
      }
    }]);
    const molecule = charged.pages[0].objects[0] as MoleculeObject;
    const oxygen = molecule.atoms[1]!;

    // The drawn label: O- takes one bond, which this O already has, so no hydrogen.
    expect(atomDisplayLabel(oxygen, molecule.bonds, undefined, molecule.atoms)).toBe("O-");

    // The formula must agree. createNativeMolfileMolecule runs the same chemistry derivation the
    // app uses whenever a molecule is (re)built, so round-trip this graph through it.
    const molfile = moleculeToMolfileV2000(molecule, { kekuleBondOrders: new Map(), fromDocFrame: true }).contents;
    const rebuilt = createNativeMolfileMolecule(charged, { x: 200, y: 200 }, molfile, "molfile-v2000");
    expect(rebuilt.chemistry?.formula).toBe("CH3O");
  });

  it("carries aromatic and unknown bond orders through a pasted depiction", () => {
    // The depiction interface declares MoleculeBond["order"] and the insert path stores whatever
    // arrives, but the conversion collapsed aromatic/unknown to single — silently kekulizing an
    // un-kekulized ring into all-single bonds. The OCL adapter refuses this exact collapse citing
    // AGENTS.md section 5.7.
    const aromaticPair = [
      "aromatic-fragment",
      "",
      "",
      "  2  1  0  0  0  0  0  0  0  0999 V2000",
      "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
      "    1.4000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
      "  1  2  4  0  0  0  0",
      "M  END"
    ].join("\n");

    expect(pastedStructureDepictionFromMolfile(aromaticPair).bonds.map((bond) => bond.order)).toEqual([
      "aromatic"
    ]);
  });

  it("reports a malformed MOL paste instead of throwing out of the paste handler", () => {
    // Clipboard classification is a heuristic over text, so this branch can receive something that
    // is not a molfile. parseMolfileGraph throws on malformed input, and the exception escaped the
    // whole handler: paste did nothing at all, with no message. The RXN branch beside it already
    // caught and reported; this one now matches (AGENTS.md §13 Security, errors, and
    // performance: malformed input fails safely).
    const document = createPhase4Document("Malformed MOL Paste");
    const result = applyClipboardPastePayload(document, {
      kind: "molfile",
      format: "molfile-v3000",
      text: "Bruker V3000 spectrometer manual\nM  END",
      warnings: []
    }, { x: 200, y: 200 });

    expect(result.document).toBe(document);
    expect(result.warnings.map((warning) => warning.code)).toContain("clipboard.molfile_parse_failed");
    expect(result.status).toContain("could not parse");
  });

  it("retells the structure format when native editing rewrites an imported molfile as SMILES", () => {
    // Editing re-derives `structure` as SMILES. If the format kept saying molfile, the plugin
    // selection snapshot and the Ketcher adapter would hand SMILES text to a molfile parser.
    const pasted = applyClipboardPastePayload(createPhase4Document("Molfile Chain"), {
      kind: "molfile",
      format: "molfile-v2000",
      text: clipboardEtheneMolfile,
      warnings: []
    }, { x: 260, y: 260 });
    const imported = selectedMolecule(pasted.document);
    if (!imported) {
      throw new Error("Expected an imported molfile molecule");
    }
    expect(imported.structureFormat).toBe("molfile-v2000");

    const anchorAtom = imported.atoms[0];
    const grown = applyNativeChainTool(
      pasted.document,
      { x: anchorAtom.x, y: anchorAtom.y },
      { x: anchorAtom.x + 60, y: anchorAtom.y },
      { objectId: imported.id, atomId: anchorAtom.id }
    );
    const edited = grown.pages[0].objects.find((object) => object.id === imported.id);

    if (edited?.type !== "molecule") {
      throw new Error("Expected the edited molecule");
    }
    expect(edited.atoms.length).toBeGreaterThan(imported.atoms.length);
    expect(edited.structureFormat).toBe("smiles");
    expect(edited.structure).not.toContain("V2000");
  });

  it("plans zig-zag chain vertices from the drag vector and chain angle", () => {
    const single = planNativeChainVertices({
      start: { x: 100, y: 100 },
      bondLengthPx: 22,
      chainAngleDegrees: 120
    });
    expect(single).toHaveLength(2);

    const reach = 22 * Math.cos((Math.PI / 180) * 30);
    const dragged = planNativeChainVertices({
      start: { x: 100, y: 100 },
      dragPoint: { x: 100 + reach * 4, y: 100 },
      bondLengthPx: 22,
      chainAngleDegrees: 120
    });
    expect(dragged).toHaveLength(5);
    // Every segment has the bond length, and consecutive segments meet at the chain angle.
    for (let index = 1; index < dragged.length; index += 1) {
      const dx = dragged[index].x - dragged[index - 1].x;
      const dy = dragged[index].y - dragged[index - 1].y;
      expect(Math.hypot(dx, dy)).toBeCloseTo(22, 6);
    }
    // Zig-zag alternates above and below the horizontal drag axis.
    expect(dragged[1].y).toBeLessThan(100);
    expect(dragged[2].y).toBeCloseTo(100, 6);
    expect(dragged[3].y).toBeLessThan(100);

    const short = planNativeChainVertices({
      start: { x: 100, y: 100 },
      dragPoint: { x: 103, y: 100 },
      bondLengthPx: 22,
      chainAngleDegrees: 120
    });
    expect(short).toHaveLength(2);
  });

  it("stops a chain at the page edge instead of walking off it", () => {
    const blank = createPhase4Document("Chain Clamp Fixture");
    const page = blank.pages[0];
    // Start inside the bottom-right corner — with room for a few segments, but not the dozens the
    // drag asks for — and drag far past the corner, the way pointer capture allows. (Pressed right
    // up against the corner there is no room at all, which is the next test's case.)
    const drawn = applyNativeChainTool(
      blank,
      { x: page.width - 120, y: page.height - 120 },
      { x: page.width + 400, y: page.height + 400 }
    );
    const chain = drawn.pages[0].objects[0];

    if (chain.type !== "molecule") {
      throw new Error("Expected a chain molecule");
    }
    for (const atom of chain.atoms) {
      expect(atom.x).toBeGreaterThanOrEqual(0);
      expect(atom.y).toBeGreaterThanOrEqual(0);
      expect(atom.x).toBeLessThanOrEqual(page.width);
      expect(atom.y).toBeLessThanOrEqual(page.height);
    }

    // Without bounds the planner still refuses to run away unboundedly.
    expect(planNativeChainVertices({
      start: { x: 0, y: 0 },
      dragPoint: { x: 1_000_000, y: 0 },
      bondLengthPx: 22,
      chainAngleDegrees: 120
    }).length).toBeLessThanOrEqual(201);
  });

  it("draws a free chain molecule and appends an anchored chain to an existing molecule", () => {
    const blank = createPhase4Document("Chain Fixture");
    const reach = 22 * Math.cos((Math.PI / 180) * 30);
    const free = applyNativeChainTool(blank, { x: 200, y: 220 }, { x: 200 + reach * 3, y: 220 });
    const chain = free.pages[0].objects[0];

    expect(chain.type).toBe("molecule");
    if (chain.type === "molecule") {
      expect(chain.atoms).toHaveLength(4);
      expect(chain.bonds).toHaveLength(3);
      expect(chain.bonds.every((bond) => bond.order === "single")).toBe(true);
    }
    expect(free.selection.objectIds).toEqual([chain.id]);

    const seeded = insertNativeSingleBondMolecule(blank, { x: 300, y: 300 });
    const molecule = seeded.pages[0].objects[0];
    if (molecule.type !== "molecule") {
      throw new Error("Expected a molecule fixture");
    }
    const anchorAtom = molecule.atoms[molecule.atoms.length - 1];
    const grown = applyNativeChainTool(
      seeded,
      { x: anchorAtom.x, y: anchorAtom.y },
      { x: anchorAtom.x + reach * 2, y: anchorAtom.y },
      { objectId: molecule.id, atomId: anchorAtom.id }
    );
    const grownMolecule = grown.pages[0].objects[0];
    if (grownMolecule.type !== "molecule") {
      throw new Error("Expected the grown molecule");
    }
    expect(grownMolecule.atoms).toHaveLength(molecule.atoms.length + 2);
    expect(grownMolecule.bonds).toHaveLength(molecule.bonds.length + 2);
    expect(grown.selection.objectIds).toEqual([molecule.id]);

    expect(applyNativeChainTool(seeded, { x: 0, y: 0 }, undefined, { objectId: "missing", atomId: "atom_001" })).toBe(seeded);
  });

  it("plans a flexible chain that matches the straight planner on a straight path and bends on a curved one", () => {
    const reach = 22 * Math.cos((Math.PI / 180) * 30);

    // A straight pointer path reproduces the straight planner exactly.
    const straightPath = [0, 1, 2, 3, 4].map((step) => ({ x: 100 + reach * step, y: 100 }));
    const flexibleStraight = planNativeFlexibleChainVertices({
      start: { x: 100, y: 100 },
      path: straightPath,
      bondLengthPx: 22,
      chainAngleDegrees: 120
    });
    const straight = planNativeChainVertices({
      start: { x: 100, y: 100 },
      dragPoint: { x: 100 + reach * 4, y: 100 },
      bondLengthPx: 22,
      chainAngleDegrees: 120
    });
    expect(flexibleStraight).toHaveLength(straight.length);
    flexibleStraight.forEach((vertex, index) => {
      expect(vertex.x).toBeCloseTo(straight[index].x, 6);
      expect(vertex.y).toBeCloseTo(straight[index].y, 6);
    });

    // An L-shaped path bends the chain: every bond keeps its exact length, and the later
    // vertices head down the second leg instead of continuing along the first.
    const corner = { x: 100 + reach * 4, y: 100 };
    const lPath = [
      { x: 100, y: 100 },
      corner,
      { x: corner.x, y: 100 + reach * 4 }
    ];
    const bent = planNativeFlexibleChainVertices({
      start: { x: 100, y: 100 },
      path: lPath,
      bondLengthPx: 22,
      chainAngleDegrees: 120
    });
    expect(bent).toHaveLength(9);
    for (let index = 1; index < bent.length; index += 1) {
      expect(Math.hypot(bent[index].x - bent[index - 1].x, bent[index].y - bent[index - 1].y)).toBeCloseTo(22, 6);
    }
    // First leg runs along +x near y=100; the tail has turned to run down +y near x=corner.x.
    expect(bent[2].y).toBeCloseTo(100, 6);
    expect(bent[2].x).toBeGreaterThan(100);
    const tail = bent[bent.length - 1];
    expect(tail.y).toBeGreaterThan(corner.y + reach * 2);

    // A sub-threshold path behaves like the straight tool's single conventional segment.
    const short = planNativeFlexibleChainVertices({
      start: { x: 100, y: 100 },
      path: [{ x: 100, y: 100 }, { x: 103, y: 100 }],
      bondLengthPx: 22,
      chainAngleDegrees: 120
    });
    expect(short).toHaveLength(2);

    // The runaway cap holds for absurd paths too.
    expect(planNativeFlexibleChainVertices({
      start: { x: 0, y: 0 },
      path: [{ x: 0, y: 0 }, { x: 1_000_000, y: 0 }],
      bondLengthPx: 22,
      chainAngleDegrees: 120
    }).length).toBeLessThanOrEqual(201);
  });

  it.each([false, true])("keeps a curved flexible-chain path unchanged by placement modifiers (Alt: %s)", (placementAltKey) => {
    const blank = createPhase4Document("Curved chain placement");
    const start = { x: 200, y: 200 };
    const pathPoints = [start, { x: 350, y: 260 }, { x: 430, y: 400 }, { x: 320, y: 500 }];
    const end = pathPoints.at(-1)!;
    const expected = applyNativeChainTool(blank, start, end, undefined, { pathPoints });
    const placed = applyNativeChainTool(blank, start, end, undefined, { pathPoints, placementAltKey });
    expect(placed).toEqual(expected);
  });

  it("draws a flexible chain along the pointer path via applyNativeChainTool options", () => {
    const blank = createPhase4Document("Flexible Chain Fixture");
    const reach = 22 * Math.cos((Math.PI / 180) * 30);
    const start = { x: 200, y: 220 };
    const corner = { x: 200 + reach * 3, y: 220 };
    const end = { x: corner.x, y: 220 + reach * 3 };
    const drawn = applyNativeChainTool(blank, start, end, undefined, {
      pathPoints: [start, corner, end]
    });
    const chain = drawn.pages[0].objects[0];
    expect(chain.type).toBe("molecule");
    if (chain.type !== "molecule") {
      throw new Error("Expected a flexible chain molecule");
    }
    expect(chain.atoms).toHaveLength(7);
    expect(chain.bonds).toHaveLength(6);
    expect(chain.bonds.every((bond) => bond.order === "single")).toBe(true);
    // The chain actually turned the corner rather than riding the straight start→end axis: some
    // atoms sit near the first leg's y, and the last atoms sit near the second leg's x.
    const atoms = chain.atoms;
    expect(Math.abs(atoms[2].y - 220)).toBeLessThan(22);
    expect(Math.abs(atoms[atoms.length - 1].x - corner.x)).toBeLessThan(2 * 22);
    expect(atoms[atoms.length - 1].y).toBeGreaterThan(220 + reach);

    // Anchored growth follows the path too, appending to the existing molecule.
    const seeded = insertNativeSingleBondMolecule(blank, { x: 300, y: 300 });
    const molecule = seeded.pages[0].objects[0];
    if (molecule.type !== "molecule") {
      throw new Error("Expected a molecule fixture");
    }
    const anchorAtom = molecule.atoms[molecule.atoms.length - 1];
    const anchorCorner = { x: anchorAtom.x + reach * 2, y: anchorAtom.y };
    const grown = applyNativeChainTool(
      seeded,
      { x: anchorAtom.x, y: anchorAtom.y },
      { x: anchorCorner.x, y: anchorAtom.y + reach * 2 },
      { objectId: molecule.id, atomId: anchorAtom.id },
      { pathPoints: [{ x: anchorAtom.x, y: anchorAtom.y }, anchorCorner, { x: anchorCorner.x, y: anchorAtom.y + reach * 2 }] }
    );
    const grownMolecule = grown.pages[0].objects[0];
    if (grownMolecule.type !== "molecule") {
      throw new Error("Expected the grown molecule");
    }
    expect(grownMolecule.atoms).toHaveLength(molecule.atoms.length + 4);
    expect(grownMolecule.bonds).toHaveLength(molecule.bonds.length + 4);
  });

  it("never leaves a bond-less carbon when the chain cannot leave the page", () => {
    const blank = createPhase4Document("Chain Edge Fixture");
    const page = blank.pages[0];

    // Pressed hard against the top edge. The zig-zag's first step is conventionally the upward one,
    // which here goes straight off the page — but stopping at one vertex would seed a molecule of a
    // single bond-less carbon: an invisible speck the user has to hunt down and delete.
    const atTop = applyNativeChainTool(blank, { x: 300, y: 0 }, { x: 380, y: 0 });
    const seeded = atTop.pages[0].objects[0];
    expect(seeded?.type).toBe("molecule");
    if (seeded?.type === "molecule") {
      expect(seeded.atoms.length).toBeGreaterThanOrEqual(2);
      expect(seeded.bonds.length).toBe(seeded.atoms.length - 1);
      for (const atom of seeded.atoms) {
        expect(atom.y).toBeGreaterThanOrEqual(0);
      }
    }

    // A corner that leaves no room in either direction yields no object at all.
    const boxed = planNativeChainVertices({
      start: { x: 0, y: 0 },
      dragPoint: { x: -400, y: -400 },
      bondLengthPx: 22,
      chainAngleDegrees: 120,
      pageBounds: { width: page.width, height: page.height }
    });
    expect(boxed).toHaveLength(1);
    expect(applyNativeChainTool(blank, { x: 0, y: 0 }, { x: -400, y: -400 })).toBe(blank);
  });

  it("skips whole-molecule chemistry derivation for drag preview frames only", () => {
    const blank = createPhase4Document("Chain Preview Fixture");
    const seeded = insertNativeSingleBondMolecule(blank, { x: 300, y: 300 });
    const molecule = seeded.pages[0].objects[0];
    if (molecule.type !== "molecule") {
      throw new Error("Expected a molecule fixture");
    }
    const anchorAtom = molecule.atoms[molecule.atoms.length - 1];
    const reach = 22 * Math.cos((Math.PI / 180) * 30);
    const drag = { x: anchorAtom.x + reach * 3, y: anchorAtom.y };
    const anchor = { objectId: molecule.id, atomId: anchorAtom.id };

    const preview = applyNativeChainTool(seeded, anchorAtom, drag, anchor, { preview: true });
    const committed = applyNativeChainTool(seeded, anchorAtom, drag, anchor);
    const previewed = preview.pages[0].objects[0];
    const finished = committed.pages[0].objects[0];
    if (previewed.type !== "molecule" || finished.type !== "molecule") {
      throw new Error("Expected molecules");
    }

    // The frames the user drags through carry the same atoms and bonds — that is all the renderer
    // reads — so they are visually identical to the committed result.
    expect(previewed.atoms).toEqual(finished.atoms);
    expect(previewed.bonds).toEqual(finished.bonds);
    // What the preview skips is the whole-molecule SMILES walk, which is pure cost per pointermove.
    expect(previewed.structure).toBe(molecule.structure);
    // And the commit derives it, so nothing lands in the document under-derived.
    expect(finished.structure).not.toBe(molecule.structure);
    expect(finished.structureFormat).toBe("smiles");
  });

  it("skips the SMILES walk on free-chain drag frames, and the commit derives it", () => {
    // A free chain (dragged on empty canvas) ignored the preview flag, so every pointermove wrote
    // the whole chain's SMILES. The writer's longest-path search was super-cubic: 1.6 s per move
    // at 200 carbons.
    const blank = createPhase4Document("Free Chain Preview Fixture");
    const start = { x: 120, y: 400 };
    const drag = { x: 620, y: 400 };

    const before = longestNativePathWorkForTesting();
    const preview = applyNativeChainTool(blank, start, drag, undefined, { preview: true });
    expect(longestNativePathWorkForTesting() - before).toBe(0);
    const committed = applyNativeChainTool(blank, start, drag);
    expect(longestNativePathWorkForTesting() - before).toBeGreaterThan(0);

    const previewed = preview.pages[0].objects[0];
    const finished = committed.pages[0].objects[0];
    if (previewed?.type !== "molecule" || finished?.type !== "molecule") {
      throw new Error("Expected molecules");
    }
    expect(previewed.atoms.length).toBeGreaterThan(10);
    // The frame draws exactly what lands: same atoms, bonds and formula.
    expect(previewed.atoms).toEqual(finished.atoms);
    expect(previewed.bonds).toEqual(finished.bonds);
    expect(previewed.chemistry).toEqual(finished.chemistry);
    // A new chain has no earlier SMILES to keep, so a frame says "unavailable"; the commit derives it.
    expect(previewed.structure).toBe("");
    expect(finished.structureFormat).toBe("smiles");
    expect(finished.structure).toBe("C".repeat(finished.atoms.length));
  });

  it("does not resolve aromatic valence merely to admit a chain drag", () => {
    // The anchored drag re-checked valence against the whole grown molecule for every carbon it
    // added, re-kekulizing each aromatic ring per vertex: O(chain × molecule) per pointermove.
    // A fresh copy of the ring for every measurement: the bond-order resolution is cached per bonds
    // array, so reusing one document would let a later frame read the cache and cost nothing.
    const freshRing = (): MoleculeObject => {
      const ring = benzeneRingMolecule();
      return { ...ring, bonds: ring.bonds.map((bond) => ({ ...bond, order: "aromatic" as const })) };
    };

    // What resolving the ring once costs: the counter does see it.
    const unresolved = kekuleSearchWorkForTesting();
    const measured = freshRing();
    layoutEngine.nativeBondOrderResolution(measured.atoms, measured.bonds);
    const oneResolution = kekuleSearchWorkForTesting() - unresolved;
    expect(oneResolution).toBeGreaterThan(0);

    const frame = (reach: number): { work: number; added: number } => {
      const ring = freshRing();
      const base = createPhase4Document("Aromatic Anchor Fixture");
      const seeded = applyPatches(base, [{ op: "addObject", pageId: base.pages[0].id, object: ring }]);
      const anchorAtom = ring.atoms[1];
      const before = kekuleSearchWorkForTesting();
      const next = applyNativeChainTool(
        seeded,
        anchorAtom,
        { x: anchorAtom.x + reach, y: anchorAtom.y },
        { objectId: ring.id, atomId: anchorAtom.id },
        { preview: true }
      );
      return {
        work: kekuleSearchWorkForTesting() - before,
        added: moleculeById(next, ring.id).atoms.length - ring.atoms.length
      };
    };
    const short = frame(60);
    const long = frame(420);
    expect(short.added).toBeGreaterThan(0);
    expect(long.added).toBeGreaterThan(short.added * 4);
    // Preview admission is geometric; it no longer resolves valence at all.
    expect(short.work).toBe(0);
    expect(long.work).toBe(0);
  });

  it("applies formula formatting to selected text objects only", () => {
    const blank = createPhase4Document("Formula Fixture");
    const withText = insertNativeTextObject(blank, { x: 200, y: 200 }, "H2O");
    const formatted = applyFormulaTextFormatting(withText);
    const object = formatted.pages[0].objects[0];

    if (object.type !== "text") {
      throw new Error("Expected a text object");
    }
    expect(object.spans.map((span) => span.script)).toEqual(["normal", "subscript", "normal"]);

    // No selected text objects -> unchanged document.
    expect(applyFormulaTextFormatting(blank)).toBe(blank);
    // Re-applying the same formatting is a no-op.
    expect(applyFormulaTextFormatting(formatted)).toBe(formatted);
  });

  it("maps bracket tool commands and inserts a selected default pair", () => {
    expect(bracketKindForToolCommand("tool.bracket")).toBe("curly");
    expect(bracketKindForToolCommand("tool.squareBracket")).toBe("square");
    expect(bracketKindForToolCommand("tool.roundBracket")).toBe("round");
    expect(bracketKindForToolCommand("tool.text")).toBeUndefined();

    const blank = createPhase4Document("Bracket Fixture");
    const placed = insertNativeBracket(blank, { x: 200, y: 220 }, "curly");
    const object = placed.pages[0].objects[0];

    expect(object).toMatchObject({
      type: "bracket",
      bracketKind: "curly",
      width: nativeBracketDefaultSize.width,
      height: nativeBracketDefaultSize.height
    });
    if (object.type === "bracket") {
      // The default pair is centered on the click point.
      expect(object.x).toBe(160);
      expect(object.y).toBe(220 - nativeBracketDefaultSize.height / 2);
      expect(object.containedObjectIds).toEqual([]);
    }
    expect(placed.pages[0].objects).toHaveLength(2);
    expect(placed.selection.objectIds).toEqual(placed.pages[0].objects.map(item => item.id));
  });

  it("registers orbital tools as closed art shapes with chemistry command ids", () => {
    const lobe = nativeArtToolForCommand("tool.lobe");
    expect(lobe).toMatchObject({ id: "lobe", graphicKind: "path" });
    expect(lobe?.data.pathClosed).toBe(true);
    // Closed bezier fills need at least three nodes (art-engine pathKindSupportsClosedFill).
    expect(lobe?.data.pathNodes?.length ?? 0).toBeGreaterThanOrEqual(3);
    expect(nativeArtToolForCommand("tool.shadedLobe")?.data.pathNodes?.length ?? 0).toBeGreaterThanOrEqual(3);

    const shadedLobe = nativeArtToolForCommand("tool.shadedLobe");
    expect(shadedLobe?.style.fillMode).toBe("gloss");
    expect(shadedLobe?.data.pathClosed).toBe(true);

    const pOrbital = nativeArtToolForCommand("tool.pOrbital");
    // The closed p-orbital contour visits its shared centre once per lobe so their handles remain independent.
    expect(pOrbital?.data.pathNodes).toHaveLength(6);
    expect(pOrbital?.data.pathClosed).toBe(true);

    const sOrbital = nativeArtToolForCommand("tool.sOrbital");
    expect(sOrbital).toMatchObject({ graphicKind: "ellipse" });
    expect(sOrbital?.style.fillMode).toBe("gloss");
  });

  it("places a lobe tip on a cyclohexane vertex and points it radially away from the ring centre", () => {
    const withRing = insertNativeTemplateMolecule(createPhase4Document("Lobe Atom Placement"), { x: 400, y: 400 }, "cyclohexane");
    const molecule = selectedMolecule(withRing);
    const atom = molecule.atoms[0];
    if (!atom) throw new Error("Expected a two-bond ring atom.");
    const centre = moleculeAtomCenter(molecule);
    const radial = { x: atom.x - centre.x, y: atom.y - centre.y };
    const radialLength = Math.hypot(radial.x, radial.y);

    for (const commandId of ["tool.lobe", "tool.shadedLobe"]) {
      const lobe = createNativeArtGraphicObject(withRing, atom, commandId);
      if (!lobe) throw new Error("Expected orbital lobe.");
      const tip = orbitalLobeTip(lobe);
      expect(tip.x).toBeCloseTo(atom.x, 6);
      expect(tip.y).toBeCloseTo(atom.y, 6);
      expect(Math.cos(lobe.rotation * Math.PI / 180 - Math.PI / 2)).toBeCloseTo(radial.x / radialLength, 6);
      expect(Math.sin(lobe.rotation * Math.PI / 180 - Math.PI / 2)).toBeCloseTo(radial.y / radialLength, 6);
    }

    const pOrbital = createNativeArtGraphicObject(withRing, atom, "tool.pOrbital");
    if (!pOrbital) throw new Error("Expected p orbital.");
    expect(pOrbital.x + pOrbital.width / 2).toBeCloseTo(atom.x, 6);
    expect(pOrbital.y + pOrbital.height / 2).toBeCloseTo(atom.y, 6);
    const pAxis = pOrbital.rotation * Math.PI / 180 - Math.PI / 2;
    expect(Math.cos(pAxis) * radial.x / radialLength + Math.sin(pAxis) * radial.y / radialLength).toBeCloseTo(0, 6);
  });

  it("points a lobe directly away from a one-bond neighbour", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("One Bond Orbital Placement"), { x: 300, y: 300 });
    const molecule = selectedMolecule(document);
    const atom = molecule.atoms[0]!;
    const neighbour = molecule.atoms[1]!;
    const lobe = createNativeArtGraphicObject(document, atom, "tool.lobe");
    if (!lobe) throw new Error("Expected orbital lobe.");
    const away = { x: atom.x - neighbour.x, y: atom.y - neighbour.y };
    const awayLength = Math.hypot(away.x, away.y);
    const direction = lobe.rotation * Math.PI / 180 - Math.PI / 2;
    expect(Math.cos(direction)).toBeCloseTo(away.x / awayLength, 6);
    expect(Math.sin(direction)).toBeCloseTo(away.y / awayLength, 6);
  });

  it("points a lobe up at a bondless atom and centres a p orbital on its atom", () => {
    const empty = createPhase4Document("Bondless Orbital Placement");
    const seed = createNativeSingleBondMolecule(empty, { x: 300, y: 300 });
    const atom = seed.atoms[0]!;
    const loneAtom: MoleculeObject = {
      ...seed,
      atoms: [atom],
      bonds: [],
      x: atom.x,
      y: atom.y,
      width: 0,
      height: 0,
      structure: "C"
    };
    const document = applyPatches(empty, [{ op: "addObject", pageId: empty.pages[0].id, object: loneAtom }]);
    const lobe = createNativeArtGraphicObject(document, atom, "tool.shadedLobe");
    const pOrbital = createNativeArtGraphicObject(document, atom, "tool.pOrbital");
    if (!lobe || !pOrbital) throw new Error("Expected orbital art objects.");

    expect(orbitalLobeTip(lobe).x).toBeCloseTo(atom.x, 6);
    expect(orbitalLobeTip(lobe).y).toBeCloseTo(atom.y, 6);
    expect(lobe.rotation).toBeCloseTo(0, 6);
    expect(pOrbital.x + pOrbital.width / 2).toBeCloseTo(atom.x, 6);
    expect(pOrbital.y + pOrbital.height / 2).toBeCloseTo(atom.y, 6);
    expect(pOrbital.rotation).toBeCloseTo(0, 6);
  });

  it("keeps an atom-snapped lobe tip on an edge atom when the frame cannot fit the page", () => {
    const empty = createPhase4Document("Edge Orbital Placement");
    const seed = createNativeSingleBondMolecule(empty, { x: 300, y: 0 });
    const atom = seed.atoms[0]!;
    const loneAtom: MoleculeObject = { ...seed, atoms: [atom], bonds: [], x: atom.x, y: atom.y, width: 0, height: 0 };
    const document = applyPatches(empty, [{ op: "addObject", pageId: empty.pages[0].id, object: loneAtom }]);
    const lobe = createNativeArtGraphicObject(document, atom, "tool.lobe");
    if (!lobe) throw new Error("Expected orbital lobe.");
    expect(lobe.y).toBeLessThan(0);
    expect(orbitalLobeTip(lobe).x).toBeCloseTo(atom.x, 6);
    expect(orbitalLobeTip(lobe).y).toBeCloseTo(atom.y, 6);
  });

  it("places open-space lobes from their tip and holds lobe tips through snapped-drag and typed rotations", () => {
    const blank = createPhase4Document("Lobe Rotation");
    const openSpaceLobe = createNativeArtGraphicObject(blank, { x: 400, y: 320 }, "tool.lobe");
    if (!openSpaceLobe) throw new Error("Expected orbital lobe.");
    expect(openSpaceLobe.x + openSpaceLobe.width / 2).toBeCloseTo(400, 6);
    expect(openSpaceLobe.y + openSpaceLobe.height).toBeCloseTo(320, 6);
    expect(openSpaceLobe.rotation).toBe(0);

    for (const commandId of ["tool.lobe", "tool.shadedLobe"]) {
      const placed = insertNativeArtGraphicObject(blank, { x: 400, y: 320 }, commandId);
      const objectId = placed.selection.objectIds[0]!;
      const initialTip = orbitalLobeTip(graphicById(placed, objectId));
      // Rotate-handle drags pass their snapped delta (15° here) to this shared object rotate path.
      const dragRotated = rotateDocumentObject(placed, objectId, 15);
      const typedRotated = rotateDocumentObject(dragRotated, objectId, 32);

      [dragRotated, typedRotated].forEach((document) => {
        const tip = orbitalLobeTip(graphicById(document, objectId));
        expect(tip.x).toBeCloseTo(initialTip.x, 6);
        expect(tip.y).toBeCloseTo(initialTip.y, 6);
      });
    }
  });

  it("maps arrow tool commands to reaction-arrow kinds", () => {
    expect(reactionArrowKindForToolCommand("tool.reactionArrow")).toBe("forward");
    expect(reactionArrowKindForToolCommand("tool.resonanceArrow")).toBe("resonance");
    expect(reactionArrowKindForToolCommand("tool.equilibriumArrow")).toBe("equilibrium");
    expect(reactionArrowKindForToolCommand("tool.retroArrow")).toBe("retrosynthesis");
    expect(reactionArrowKindForToolCommand("tool.bond")).toBeUndefined();
  });

  it("inserts a default-length reaction arrow at the click point", () => {
    const blank = createPhase4Document("Arrow Click Fixture");
    const placed = applyReactionArrowToolAtPoint(blank, { x: 200, y: 220 }, "equilibrium");
    const object = placed.pages[0].objects[0];

    expect(object).toMatchObject({
      type: "reaction-arrow",
      arrowKind: "equilibrium",
      start: { kind: "point", point: { x: 200, y: 220 } },
      end: { kind: "point", point: { x: 200 + nativeReactionArrowDefaultLengthPx, y: 220 } }
    });
    expect(placed.selection.objectIds).toEqual([object.id]);
    if (object.type === "reaction-arrow") {
      expect(object.width).toBe(nativeReactionArrowDefaultLengthPx);
      expect(object.height).toBeGreaterThanOrEqual(24);
    }
  });

  it("stretches a placed reaction arrow to the drag point and ignores tiny drags", () => {
    const blank = createPhase4Document("Arrow Stretch Fixture");
    const placed = applyReactionArrowToolAtPoint(blank, { x: 200, y: 220 }, "forward");
    const objectId = placed.selection.objectIds[0];

    const stretched = stretchNativeReactionArrowTo(placed, objectId, { x: 200, y: 220 }, { x: 320, y: 300 });
    const arrow = stretched.pages[0].objects[0];
    expect(arrow).toMatchObject({
      type: "reaction-arrow",
      arrowKind: "forward",
      start: { kind: "point", point: { x: 200, y: 220 } },
      end: { kind: "point", point: { x: 320, y: 300 } }
    });
    if (arrow.type === "reaction-arrow") {
      expect(arrow.x).toBe(200);
      expect(arrow.width).toBe(120);
      expect(arrow.height).toBe(80);
    }

    expect(stretchNativeReactionArrowTo(placed, objectId, { x: 200, y: 220 }, { x: 203, y: 221 })).toBe(placed);
    expect(stretchNativeReactionArrowTo(placed, "missing_object", { x: 0, y: 0 }, { x: 90, y: 0 })).toBe(placed);
  });

  it("translates a reaction arrow's point anchors when the arrow object itself is dragged", () => {
    const blank = createPhase4Document("Arrow Drag Fixture");
    const placed = applyReactionArrowToolAtPoint(blank, { x: 200, y: 220 }, "forward");
    const objectId = placed.selection.objectIds[0];
    const before = placed.pages[0].objects[0];
    if (before.type !== "reaction-arrow") {
      throw new Error("Expected an arrow");
    }

    // Before the reaction-arrow branch existed, moveDocumentObject fell through to the generic
    // x/y-only path, leaving start/end (what the rendered line and arrowAnchorPointForObject
    // actually read) stale — the arrow stayed visually pinned while its selection box drifted.
    const dragged = moveDocumentObject(placed, objectId, { x: before.x + 60, y: before.y + 25 });
    const after = dragged.pages[0].objects[0];
    if (after.type !== "reaction-arrow") {
      throw new Error("Expected an arrow");
    }

    expect(after.x).toBeCloseTo(before.x + 60, 5);
    expect(after.y).toBeCloseTo(before.y + 25, 5);
    expect(after.start).toMatchObject({ kind: "point", point: { x: 260, y: 245 } });
    expect(after.end).toMatchObject({
      kind: "point",
      point: { x: 260 + nativeReactionArrowDefaultLengthPx, y: 245 }
    });
  });

  it("scales arrow endpoints with the frame instead of only the selection box", () => {
    const blank = createPhase4Document("Arrow Resize Fixture");
    const placed = applyReactionArrowToolAtPoint(blank, { x: 200, y: 300 }, "forward");
    const objectId = placed.selection.objectIds[0];
    const before = placed.pages[0].objects[0];
    if (before.type !== "reaction-arrow") {
      throw new Error("Expected an arrow");
    }

    const scaled = scaleDocumentObjectsAroundPoint(placed, [objectId], { x: 200, y: 300 }, 2, 2);
    const after = scaled.pages[0].objects[0];
    if (after.type !== "reaction-arrow") {
      throw new Error("Expected an arrow");
    }

    // The drawn arrow must double along with its box, not stay put inside a larger frame.
    expect(after.width).toBeCloseTo(before.width * 2, 6);
    const beforeSpan = (before.end.point?.x ?? 0) - (before.start.point?.x ?? 0);
    const afterSpan = (after.end.point?.x ?? 0) - (after.start.point?.x ?? 0);
    expect(afterSpan).toBeCloseTo(beforeSpan * 2, 6);
    // Anchored at the scale centre, so the tail stays put.
    expect(after.start.point?.x).toBeCloseTo(200, 6);
  });

  it("rotates and flips an arrow exactly once, counting the renderer's own transform", () => {
    // Both renderers draw the arrow at its absolute anchors inside a group carrying
    // rotate(object.rotation, centre). So the only honest check is where the endpoint actually lands
    // on screen: stored anchor, then the renderer's rotation. Baking the angle into the anchors
    // *and* incrementing `rotation` swings the arrow to double the angle asked for.
    const rendered = (document: ChemDraftDocument, objectId: string): { start: PagePoint; end: PagePoint } => {
      const object = document.pages[0].objects.find((candidate) => candidate.id === objectId);
      if (object?.type !== "reaction-arrow") {
        throw new Error("Expected an arrow");
      }
      const centre = { x: object.x + object.width / 2, y: object.y + object.height / 2 };
      const radians = (object.rotation * Math.PI) / 180;
      const place = (point: PagePoint): PagePoint => ({
        x: centre.x + (point.x - centre.x) * Math.cos(radians) - (point.y - centre.y) * Math.sin(radians),
        y: centre.y + (point.x - centre.x) * Math.sin(radians) + (point.y - centre.y) * Math.cos(radians)
      });
      return { start: place(object.start.point!), end: place(object.end.point!) };
    };

    const blank = createPhase4Document("Arrow Rotation Fixture");
    const placed = applyReactionArrowToolAtPoint(blank, { x: 200, y: 300 }, "forward");
    const objectId = placed.selection.objectIds[0];
    const before = rendered(placed, objectId);

    const pivot = { x: 400, y: 300 };
    const rotated = rotateDocumentObjectsAroundPoint(placed, [objectId], pivot, 90);
    const after = rendered(rotated, objectId);
    const turn = (point: PagePoint): PagePoint => ({
      x: pivot.x - (point.y - pivot.y),
      y: pivot.y + (point.x - pivot.x)
    });
    expect(after.start.x).toBeCloseTo(turn(before.start).x, 6);
    expect(after.start.y).toBeCloseTo(turn(before.start).y, 6);
    expect(after.end.x).toBeCloseTo(turn(before.end).x, 6);
    expect(after.end.y).toBeCloseTo(turn(before.end).y, 6);

    // A flip must reverse the arrow's direction, not mirror an empty box around it.
    const flipped = rendered(flipDocumentObjectsAroundPoint(placed, [objectId], pivot, "horizontal"), objectId);
    expect(flipped.start.x).toBeCloseTo(2 * pivot.x - before.start.x, 6);
    expect(flipped.start.y).toBeCloseTo(before.start.y, 6);
    expect(flipped.end.x).toBeCloseTo(2 * pivot.x - before.end.x, 6);
    expect(flipped.end.y).toBeCloseTo(before.end.y, 6);
    // The head was to the right of the tail; mirrored, it must be to the left.
    expect(flipped.end.x).toBeLessThan(flipped.start.x);

    const flippedVertically = rendered(
      flipDocumentObjectsAroundPoint(placed, [objectId], pivot, "vertical"),
      objectId
    );
    expect(flippedVertically.start.x).toBeCloseTo(before.start.x, 6);
    expect(flippedVertically.start.y).toBeCloseTo(2 * pivot.y - before.start.y, 6);
    expect(flippedVertically.end.x).toBeCloseTo(before.end.x, 6);
  });

  it("gives an axis-aligned arrow a frame wide enough to hold its glyph", () => {
    const blank = createPhase4Document("Vertical Arrow Fixture");
    // A straight vertical drag: the cross axis has no natural extent.
    const vertical = insertNativeReactionArrow(blank, { x: 300, y: 100 }, { x: 300, y: 260 }, "equilibrium");
    const object = vertical.pages[0].objects[0];

    if (object.type !== "reaction-arrow") {
      throw new Error("Expected an arrow");
    }
    expect(object.height).toBe(160);
    // Equilibrium shafts reach 7.5px either side of the axis; a 1px box would clip the handles.
    expect(object.width).toBeGreaterThanOrEqual(15);
    expect(object.x + object.width / 2).toBeCloseTo(300, 6);
  });

  it("maps symbol tool commands to their stamp glyphs", () => {
    expect(symbolGlyphForToolCommand("tool.dagger")).toBe("‡");
    expect(symbolGlyphForToolCommand("tool.symbol")).toBe("°");
    expect(symbolGlyphForToolCommand("tool.symbol.degree")).toBe("°");
    expect(symbolGlyphForToolCommand("tool.symbol.plusMinus")).toBe("±");
    expect(symbolGlyphForToolCommand("tool.symbol.angstrom")).toBe("Å");
    expect(symbolGlyphForToolCommand("tool.symbol.delta")).toBe("Δ");
    expect(symbolGlyphForToolCommand("tool.symbol.centerDot")).toBe("·");
    expect(symbolGlyphForToolCommand("tool.symbol.prime")).toBe("′");
    expect(symbolGlyphForToolCommand("tool.text")).toBeUndefined();
    expect(symbolGlyphForToolCommand("tool.bond")).toBeUndefined();
  });

  it("stamps a symbol glyph as a selected native text object centred on the click", () => {
    const blank = createPhase4Document("Symbol Stamp Fixture");
    const stamped = insertNativeSymbolGlyph(blank, { x: 240, y: 200 }, "‡");
    const object = stamped.pages[0].objects[0];

    expect(stamped.pages[0].objects).toHaveLength(1);
    expect(object).toMatchObject({ type: "text", text: "‡" });
    expect(stamped.selection.objectIds).toEqual([object.id]);
    // Brackets and art shapes centre on the click; a stamp is not a text caret, so it does too.
    expect(object.x + object.width / 2).toBeCloseTo(240, 6);
    expect(object.y + object.height / 2).toBeCloseTo(200, 6);
  });

  it("reorders the selected document object for layer controls", () => {
    const first = insertNativeSingleBondMolecule(createPhase4Document("Layer Fixture"), { x: 200, y: 220 });
    const second = insertNativeSingleBondMolecule(first, { x: 230, y: 220 });
    const selectedId = second.selection.objectIds[0];
    const backward = reorderSelectedDocumentObject(second, "backward");
    const front = reorderSelectedDocumentObject(backward, "front");

    expect(second.pages[0].objects.map((object) => object.id)).toEqual(["mol_bond_001", "mol_bond_002"]);
    expect(backward.pages[0].objects.map((object) => object.id)).toEqual(["mol_bond_002", "mol_bond_001"]);
    expect(backward.selection.objectIds).toEqual([selectedId]);
    expect(front.pages[0].objects.map((object) => object.id)).toEqual(["mol_bond_001", "mol_bond_002"]);
    expect(front.selection.objectIds).toEqual([selectedId]);
  });

  it("does not rewrite native molecule atom or bond parts for visual depth", () => {
    const base = createPhase4Document("Internal Depth Fixture");
    const molecule = {
      id: "mol_depth",
      type: "molecule",
      x: 100,
      y: 100,
      width: 120,
      height: 80,
      rotation: 0,
      style: {},
      structureFormat: "smiles",
      structure: "CCCC",
      atoms: [
        { id: "atom_001", element: "C", x: 112, y: 140, formalCharge: 0 },
        { id: "atom_002", element: "C", x: 148, y: 120, formalCharge: 0 },
        { id: "atom_003", element: "C", x: 184, y: 140, formalCharge: 0 },
        { id: "atom_004", element: "C", x: 220, y: 120, formalCharge: 0 }
      ],
      bonds: [
        { id: "bond_left", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single" },
        { id: "bond_bridge", fromAtomId: "atom_002", toAtomId: "atom_003", order: "single" },
        { id: "bond_right", fromAtomId: "atom_003", toAtomId: "atom_004", order: "single" }
      ],
      superatoms: [],
      rGroups: []
    } satisfies MoleculeObject;
    const document = applyPatches(base, [
      { op: "addObject", pageId: base.pages[0].id, object: molecule },
      { op: "setSelection", pageId: base.pages[0].id, objectIds: [molecule.id] }
    ]);
    const atomForward = reorderNativeMoleculeParts(document, {
      objectId: molecule.id,
      kind: "atom",
      atomId: "atom_002"
    }, "front");
    const bondBackward = reorderNativeMoleculeParts(atomForward, {
      objectId: molecule.id,
      kind: "bond",
      bondId: "bond_bridge"
    }, "back");

    expect(selectedMolecule(document).bonds.map((bond) => bond.id)).toEqual(["bond_left", "bond_bridge", "bond_right"]);
    expect(selectedMolecule(atomForward).bonds.map((bond) => bond.id)).toEqual(["bond_left", "bond_bridge", "bond_right"]);
    expect(selectedMolecule(bondBackward).bonds.map((bond) => bond.id)).toEqual(["bond_left", "bond_bridge", "bond_right"]);
    expect(selectedMolecule(bondBackward).atoms.map((atom) => atom.id)).toEqual(
      selectedMolecule(document).atoms.map((atom) => atom.id)
    );
    expect(selectedMolecule(bondBackward).bonds).toEqual(
      expect.arrayContaining(selectedMolecule(document).bonds.map((bond) => expect.objectContaining({ id: bond.id })))
    );
    expect(bondBackward.selection.objectIds).toEqual([molecule.id]);
  });

  it("moves selected native molecule atoms while connected unselected atoms stay anchored", () => {
    const base = createPhase4Document("Partial Molecule Drag Fixture");
    const molecule = {
      id: "mol_partial_drag",
      type: "molecule",
      x: 100,
      y: 100,
      width: 140,
      height: 80,
      rotation: 0,
      style: {},
      structureFormat: "smiles",
      structure: "C=CC=C",
      atoms: [
        { id: "atom_001", element: "C", x: 112, y: 140, formalCharge: 0 },
        { id: "atom_002", element: "C", x: 148, y: 120, formalCharge: 0 },
        { id: "atom_003", element: "C", x: 184, y: 140, formalCharge: 0 },
        { id: "atom_004", element: "C", x: 220, y: 120, formalCharge: 0 }
      ],
      bonds: [
        { id: "bond_left", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single" },
        { id: "bond_bridge", fromAtomId: "atom_002", toAtomId: "atom_003", order: "double" },
        { id: "bond_right", fromAtomId: "atom_003", toAtomId: "atom_004", order: "single" }
      ],
      superatoms: [],
      rGroups: []
    } satisfies MoleculeObject;
    const document = applyPatches(base, [
      { op: "addObject", pageId: base.pages[0].id, object: molecule },
      { op: "setSelection", pageId: base.pages[0].id, objectIds: [molecule.id] }
    ]);
    const moved = moveNativeMoleculeParts(document, {
      objectId: molecule.id,
      kind: "bond",
      bondId: "bond_bridge"
    }, { x: 64, y: -72 });
    const movedMolecule = selectedMolecule(moved);
    const originalAtomById = new Map(molecule.atoms.map((atom) => [atom.id, atom]));
    const atomById = new Map(movedMolecule.atoms.map((atom) => [atom.id, atom]));
    const originalAtom = (atomId: string) => {
      const atom = originalAtomById.get(atomId);
      if (!atom) {
        throw new Error(`Expected original atom "${atomId}".`);
      }
      return atom;
    };
    const movedAtom = (atomId: string) => {
      const atom = atomById.get(atomId);
      if (!atom) {
        throw new Error(`Expected moved atom "${atomId}".`);
      }
      return atom;
    };

    expect(movedAtom("atom_001")).toMatchObject({ x: 112, y: 140 });
    expect(movedAtom("atom_004")).toMatchObject({ x: 220, y: 120 });
    expect(movedAtom("atom_002")).toMatchObject({ x: 212, y: 48 });
    expect(movedAtom("atom_003")).toMatchObject({ x: 248, y: 68 });
    expect(pointDistance(movedAtom("atom_001"), movedAtom("atom_002"))).toBeGreaterThan(
      pointDistance(originalAtom("atom_001"), originalAtom("atom_002"))
    );
    expect(pointDistance(movedAtom("atom_003"), movedAtom("atom_004"))).toBeGreaterThan(
      pointDistance(originalAtom("atom_003"), originalAtom("atom_004"))
    );
    expect(movedMolecule.bonds).toEqual(molecule.bonds);
    expect(movedMolecule.structure).toBe(molecule.structure);
    expect(moved.selection.objectIds).toEqual([molecule.id]);
  });

  it("moves one native atom and stretches its connected bond", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Atom Drag Stretch"), { x: 200, y: 220 });
    const molecule = selectedMolecule(document);
    const atom1 = molecule.atoms.find((atom) => atom.id === "atom_001");
    const atom2 = molecule.atoms.find((atom) => atom.id === "atom_002");
    if (!atom1 || !atom2) {
      throw new Error("Expected single-bond atom fixture.");
    }

    const moved = moveNativeMoleculeParts(document, {
      objectId: molecule.id,
      kind: "atom",
      atomId: "atom_002"
    }, { x: 38, y: -26 });
    const movedMolecule = selectedMolecule(moved);
    const movedAtom1 = movedMolecule.atoms.find((atom) => atom.id === "atom_001");
    const movedAtom2 = movedMolecule.atoms.find((atom) => atom.id === "atom_002");
    if (!movedAtom1 || !movedAtom2) {
      throw new Error("Expected moved single-bond atom fixture.");
    }

    expect(movedAtom1).toMatchObject({ x: atom1.x, y: atom1.y });
    expect(movedAtom2).toMatchObject({ x: atom2.x + 38, y: atom2.y - 26 });
    expect(pointDistance(movedAtom1, movedAtom2)).toBeGreaterThan(pointDistance(atom1, atom2));
    expect(movedMolecule.bonds).toEqual(molecule.bonds);
    expect(movedMolecule.structure).toBe(molecule.structure);
    expect(movedMolecule.chemistry).toEqual(molecule.chemistry);
    expect(moved.selection.objectIds).toEqual([molecule.id]);
  });

  it("moves a native molecule object without detaching atoms from page coordinates", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Move Fixture"), { x: 200, y: 220 });
    const molecule = selectedMolecule(document);
    const moved = moveDocumentObject(document, molecule.id, { x: molecule.x + 80, y: molecule.y + 40 });
    const movedMolecule = selectedMolecule(moved);

    expect(movedMolecule.id).toBe(molecule.id);
    expect(movedMolecule.x).toBeCloseTo(molecule.x + 80, 3);
    expect(movedMolecule.y).toBeCloseTo(molecule.y + 40, 3);
    expect(movedMolecule.atoms.map((atom) => atom.id)).toEqual(molecule.atoms.map((atom) => atom.id));
    expect(movedMolecule.atoms[0]?.x).toBeCloseTo((molecule.atoms[0]?.x ?? 0) + 80, 3);
    expect(movedMolecule.atoms[0]?.y).toBeCloseTo((molecule.atoms[0]?.y ?? 0) + 40, 3);
    expect(movedMolecule.atoms[1]?.x).toBeCloseTo((molecule.atoms[1]?.x ?? 0) + 80, 3);
    expect(movedMolecule.atoms[1]?.y).toBeCloseTo((molecule.atoms[1]?.y ?? 0) + 40, 3);
    expect(movedMolecule.bonds).toEqual(molecule.bonds);
    expect(movedMolecule.chemistry).toEqual(molecule.chemistry);
    expect(moved.selection.objectIds).toEqual([molecule.id]);
  });

  it("rotates a selected native molecule around its center without changing chemical identity", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Rotate Fixture"), { x: 200, y: 220 });
    const molecule = selectedMolecule(document);
    const center = nativeMoleculeCenter(molecule);
    const rotated = rotateDocumentObject(document, molecule.id, 90);
    const rotatedMolecule = selectedMolecule(rotated);

    expect(rotatedMolecule.id).toBe(molecule.id);
    expect(rotatedMolecule.rotation).toBe(0);
    expect(nativeMoleculeTransformState(rotatedMolecule).rotationDegrees).toBe(90);
    expect(rotatedMolecule.atoms.map((atom) => atom.id)).toEqual(molecule.atoms.map((atom) => atom.id));
    expect(rotatedMolecule.bonds).toEqual(molecule.bonds);
    expect(rotatedMolecule.structure).toBe(molecule.structure);
    expect(rotatedMolecule.chemistry).toEqual(molecule.chemistry);
    expect(rotated.selection.objectIds).toEqual([molecule.id]);
    molecule.atoms.forEach((atom, index) => {
      const rotatedAtom = rotatedMolecule.atoms[index];
      expect(rotatedAtom?.x).toBeCloseTo(center.x - (atom.y - center.y), 3);
      expect(rotatedAtom?.y).toBeCloseTo(center.y + (atom.x - center.x), 3);
      expect(pointDistance(atom, center)).toBeCloseTo(pointDistance(rotatedAtom ?? atom, center), 3);
    });
  });

  it("keeps a freshly placed single bond chemically intact when rotated before placement commit", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Rotated Bond Placement"), { x: 200, y: 220 });
    const molecule = selectedMolecule(document);
    const center = {
      x: ((molecule.atoms[0]?.x ?? 0) + (molecule.atoms[1]?.x ?? 0)) / 2,
      y: ((molecule.atoms[0]?.y ?? 0) + (molecule.atoms[1]?.y ?? 0)) / 2
    };
    const rotated = rotateNativeMoleculeObjectAroundPoint(document, molecule.id, center, 90);
    const rotatedMolecule = selectedMolecule(rotated);

    expect(rotatedMolecule.atoms).toHaveLength(2);
    expect(rotatedMolecule.bonds).toEqual(molecule.bonds);
    expect(rotatedMolecule.structure).toBe(molecule.structure);
    expect(rotatedMolecule.chemistry).toEqual(molecule.chemistry);
    expect(nativeMoleculeTransformState(rotatedMolecule).rotationDegrees).toBe(90);
    molecule.atoms.forEach((atom, index) => {
      expect(rotatedMolecule.atoms[index]?.x).toBeCloseTo(center.x - (atom.y - center.y), 3);
      expect(rotatedMolecule.atoms[index]?.y).toBeCloseTo(center.y + (atom.x - center.x), 3);
    });
  });

  it("keeps a freshly placed ring template chemically intact when rotated before placement commit", () => {
    const document = insertNativeTemplateMolecule(
      createPhase4Document("Rotated Template Placement"),
      { x: 260, y: 260 },
      "cyclohexane"
    );
    const molecule = selectedMolecule(document);
    const rotated = rotateNativeMoleculeObjectAroundPoint(document, molecule.id, { x: 260, y: 260 }, 30);
    const rotatedMolecule = selectedMolecule(rotated);

    expect(rotatedMolecule.atoms.map((atom) => atom.id)).toEqual(molecule.atoms.map((atom) => atom.id));
    expect(rotatedMolecule.bonds).toEqual(molecule.bonds);
    expect(rotatedMolecule.structure).toBe(molecule.structure);
    expect(rotatedMolecule.chemistry).toEqual(molecule.chemistry);
    expect(nativeMoleculeTransformState(rotatedMolecule).rotationDegrees).toBe(30);
    expect(rotatedMolecule.atoms.some((atom, index) =>
      Math.abs(atom.x - (molecule.atoms[index]?.x ?? atom.x)) > 0.1 ||
      Math.abs(atom.y - (molecule.atoms[index]?.y ?? atom.y)) > 0.1
    )).toBe(true);
    rotatedMolecule.bonds.forEach((bond) => {
      expect(moleculeBondLength(rotatedMolecule, bond.id)).toBeCloseTo(nativeBondLengthPx, 3);
    });
  });

  it("keeps benzene double-bond secondary lines inside the ring after a 90-degree rotation", () => {
    const document = insertNativeTemplateMolecule(
      createPhase4Document("Rotated Benzene Display"),
      { x: 260, y: 260 },
      "benzene"
    );
    const molecule = selectedMolecule(document);
    const rotated = rotateNativeMoleculeObjectAroundPoint(document, molecule.id, { x: 260, y: 260 }, 90);
    const rotatedMolecule = selectedMolecule(rotated);

    expect(rotatedMolecule.atoms.map((atom) => atom.id)).toEqual(molecule.atoms.map((atom) => atom.id));
    expect(rotatedMolecule.structure).toBe(molecule.structure);
    expect(rotatedMolecule.chemistry).toEqual(molecule.chemistry);
    expectAromaticDoubleBondsAreInternalPerimeterBonds(rotatedMolecule);
  });

  it("refreshes cyclic double-bond sides after projected-plane rotation flips screen orientation", () => {
    const document = insertNativeTemplateMolecule(
      createPhase4Document("Projected Benzene Display"),
      { x: 260, y: 260 },
      "benzene"
    );
    const molecule = selectedMolecule(document);
    const initialSides = new Map(molecule.bonds.map((bond) => [bond.id, bond.display?.doubleBondSide]));
    const result = tiltNativeMoleculeProjectedPlane(
      document,
      molecule.id,
      { x: 260, y: 260 },
      0,
      0,
      { tiltYRad: degToRad(120), persistTransform: true }
    );
    const tiltedMolecule = selectedMolecule(result.document);

    expect(result.changed).toBe(true);
    expect(tiltedMolecule.structure).toBe(molecule.structure);
    expect(tiltedMolecule.chemistry).toEqual(molecule.chemistry);
    expect(tiltedMolecule.bonds.some((bond) =>
      bond.order === "double" && bond.display?.doubleBondSide !== initialSides.get(bond.id)
    )).toBe(true);
    expectAromaticDoubleBondsAreInternalPerimeterBonds(tiltedMolecule);
  });

  it("tilts a point around a horizontal page axis by rigid orthographic projection", () => {
    const tilt = degToRad(60);
    const point = tiltPointAroundPageAxis({ x: 12, y: 20 }, { x: 2, y: 5 }, 0, tilt);

    expect(point.x).toBeCloseTo(12, 6);
    expect(point.y).toBeCloseTo(5 + (20 - 5) * Math.cos(tilt), 6);
    expect(point.z).toBeCloseTo((20 - 5) * Math.sin(tilt), 6);
  });

  it("tilts a point around a vertical page axis by rigid orthographic projection", () => {
    const tilt = degToRad(45);
    const point = tiltPointAroundPageAxis({ x: 20, y: 18 }, { x: 8, y: 3 }, Math.PI / 2, tilt);

    expect(point.x).toBeCloseTo(8 + (20 - 8) * Math.cos(tilt), 6);
    expect(point.y).toBeCloseTo(18, 6);
    expect(point.z).toBeCloseTo(-(20 - 8) * Math.sin(tilt), 6);
  });

  it("tilts around an arbitrary page axis while preserving coordinates along the axis", () => {
    const axis = degToRad(32);
    const center = { x: 100, y: 120 };
    const along = 38;
    const point = {
      x: center.x + Math.cos(axis) * along,
      y: center.y + Math.sin(axis) * along
    };
    const tilted = tiltPointAroundPageAxis(point, center, axis, degToRad(70));

    expect(tilted.x).toBeCloseTo(point.x, 6);
    expect(tilted.y).toBeCloseTo(point.y, 6);
    expect(tilted.z).toBeCloseTo(0, 6);
  });

  it("applies a projected-plane tilt to a whole native molecule without changing chemical identity", () => {
    const document = growFromAtom(
      insertNativeSingleBondMolecule(createPhase4Document("Projected Plane Tilt"), { x: 200, y: 220 }),
      "atom_002",
      -60
    );
    const molecule = selectedMolecule(document);
    const chemistry = molecule.chemistry;
    if (!chemistry) {
      throw new Error("Expected native molecule chemistry metadata.");
    }
    const enriched = applyPatches(document, [{
      op: "updateObject",
      objectId: molecule.id,
      changes: {
        chemistry: {
          ...chemistry,
          warnings: chemistry.warnings ?? [],
          isotopeLabels: ["13C"],
          radicalCount: 1,
          stereochemistry: ["specified-test-center"]
        },
        atoms: molecule.atoms.map((atom, index) => ({
          ...atom,
          formalCharge: index === 1 ? 1 : atom.formalCharge,
          labelVisible: index === 1 ? true : atom.labelVisible
        }))
      }
    }]);
    const start = selectedMolecule(enriched);
    const center = boundsCenter(start);
    const result = tiltNativeMoleculeProjectedPlane(enriched, start.id, center, 0, degToRad(40));
    const tilted = selectedMolecule(result.document);

    expect(result.changed).toBe(true);
    expect(result.clamped).toBe(false);
    expect(tilted.id).toBe(start.id);
    expect(tilted.rotation).toBe(start.rotation);
    expect(tilted.transform).toEqual(start.transform);
    expect(tilted.atoms.map((atom) => atom.id)).toEqual(start.atoms.map((atom) => atom.id));
    expect(tilted.atoms.map((atom) => atom.element)).toEqual(start.atoms.map((atom) => atom.element));
    expect(tilted.atoms.map((atom) => atom.formalCharge)).toEqual(start.atoms.map((atom) => atom.formalCharge));
    expect(tilted.atoms.map((atom) => atom.labelVisible)).toEqual(start.atoms.map((atom) => atom.labelVisible));
    expect(tilted.bonds).toEqual(start.bonds);
    expect(tilted.structure).toBe(start.structure);
    expect(tilted.chemistry).toEqual(start.chemistry);
    expect(result.document.selection).toEqual(enriched.selection);
    start.atoms.forEach((atom, index) => {
      const nextAtom = tilted.atoms[index];
      expect(nextAtom?.x).toBeCloseTo(atom.x, 3);
      expect(nextAtom?.y).toBeCloseTo(center.y + (atom.y - center.y) * Math.cos(degToRad(40)), 3);
      expect(nextAtom?.z).toBeCloseTo((atom.y - center.y) * Math.sin(degToRad(40)), 3);
    });
  });

  it("wraps projected-plane tilt after a full turn", () => {
    const document = insertNativeTemplateMolecule(
      createPhase4Document("Projected Plane Wrap"),
      { x: 260, y: 260 },
      "cyclohexane"
    );
    const molecule = selectedMolecule(document);
    const center = boundsCenter(molecule);
    const result = tiltNativeMoleculeProjectedPlane(document, molecule.id, center, 0, degToRad(420), {
      persistTransform: true
    });
    const tilted = selectedMolecule(result.document);

    expect(result.changed).toBe(true);
    expect(result.clamped).toBe(false);
    expect(result.tiltRad).toBeCloseTo(degToRad(60), 6);
    expect(nativeMoleculeTransformState(tilted).tiltXDegrees).toBe(60);
    molecule.atoms.forEach((atom, index) => {
      const expected = expectedProjectedPlanePoint(atom, center, degToRad(60), 0);
      const nextAtom = tilted.atoms[index];
      expect(nextAtom?.x).toBeCloseTo(atom.x, 3);
      expect(nextAtom?.y).toBeCloseTo(expected.y, 3);
      expect(nextAtom?.z).toBeCloseTo(expected.z, 3);
    });
  });

  it("wraps projected-plane tilt even when clamp refusal is requested", () => {
    const document = insertNativeTemplateMolecule(
      createPhase4Document("Projected Plane Wrap Refusal"),
      { x: 260, y: 260 },
      "cyclohexane"
    );
    const molecule = selectedMolecule(document);
    const center = boundsCenter(molecule);
    const result = tiltNativeMoleculeProjectedPlane(
      document,
      molecule.id,
      center,
      0,
      degToRad(400),
      { mutateWhenClamped: false }
    );
    const tilted = selectedMolecule(result.document);

    expect(result.changed).toBe(true);
    expect(result.clamped).toBe(false);
    expect(result.tiltRad).toBeCloseTo(degToRad(40), 6);
    expect(tilted.atoms).not.toEqual(molecule.atoms);
  });

  it("persists projected-plane tilt so a reselected molecule can rotate back to zero", () => {
    const document = growFromAtom(
      insertNativeSingleBondMolecule(createPhase4Document("Projected Plane Persistent Tilt"), { x: 200, y: 220 }),
      "atom_002",
      -60
    );
    const molecule = selectedMolecule(document);
    const center = boundsCenter(molecule);
    const first = tiltNativeMoleculeProjectedPlane(
      document,
      molecule.id,
      center,
      0,
      degToRad(80),
      { persistTransform: true }
    );
    const tilted = selectedMolecule(first.document);
    const tiltedTransform = nativeMoleculeTransformState(tilted);
    const reselectedCenter = { x: tilted.x + tilted.width / 2, y: tilted.y + tilted.height / 2 };
    const restored = tiltNativeMoleculeProjectedPlane(
      first.document,
      molecule.id,
      reselectedCenter,
      0,
      degToRad(0),
      {
        fromTiltRad: degToRad(tiltedTransform.tiltXDegrees ?? 0),
        persistTransform: true
      }
    );
    const restoredMolecule = selectedMolecule(restored.document);

    expect(first.changed).toBe(true);
    expect(tiltedTransform.tiltXDegrees).toBe(80);
    expect(restored.changed).toBe(true);
    expect(nativeMoleculeTransformState(restoredMolecule).tiltXDegrees ?? 0).toBe(0);
    // Reselection recomputes the pivot from the tilted bounding box (pivots are interaction
    // state, not persisted), so restoring the tilt rigidly translates the molecule by a
    // constant offset. The molecule returns to a flat shape with its geometry intact, which we
    // assert centroid-relative for x/y and via coplanarity in z (same as the X/Y restore test).
    const originalCentroid = averagePoint(molecule.atoms);
    const restoredCentroid = averagePoint(restoredMolecule.atoms);
    const meanRestoredZ =
      restoredMolecule.atoms.reduce((sum, restoredAtom) => sum + (restoredAtom.z ?? 0), 0) /
      restoredMolecule.atoms.length;
    molecule.atoms.forEach((atom, index) => {
      const restoredAtom = restoredMolecule.atoms[index];
      expect((restoredAtom?.x ?? 0) - restoredCentroid.x).toBeCloseTo(atom.x - originalCentroid.x, 2);
      expect((restoredAtom?.y ?? 0) - restoredCentroid.y).toBeCloseTo(atom.y - originalCentroid.y, 2);
      expect((restoredAtom?.z ?? 0) - meanRestoredZ).toBeCloseTo(0, 2);
    });
  });

  it("applies and persists projected-plane X/Y tilt without changing chemical identity", () => {
    const document = growFromAtom(
      insertNativeSingleBondMolecule(createPhase4Document("Projected Plane Two Axis Tilt"), { x: 200, y: 220 }),
      "atom_002",
      -60
    );
    const molecule = selectedMolecule(document);
    const center = boundsCenter(molecule);
    const result = tiltNativeMoleculeProjectedPlane(
      document,
      molecule.id,
      center,
      0,
      degToRad(35),
      {
        tiltYRad: degToRad(-50),
        persistTransform: true
      }
    );
    const tilted = selectedMolecule(result.document);
    const transform = nativeMoleculeTransformState(tilted);

    expect(result.changed).toBe(true);
    expect(result.clamped).toBe(false);
    expect(result.tiltXRad).toBeCloseTo(degToRad(35), 6);
    expect(result.tiltYRad).toBeCloseTo(degToRad(-50), 6);
    expect(transform.tiltXDegrees).toBe(35);
    expect(transform.tiltYDegrees).toBe(-50);
    expect(tilted.atoms.map((atom) => atom.id)).toEqual(molecule.atoms.map((atom) => atom.id));
    expect(tilted.bonds).toEqual(molecule.bonds);
    expect(tilted.structure).toBe(molecule.structure);
    expect(tilted.chemistry).toEqual(molecule.chemistry);
    molecule.atoms.forEach((atom, index) => {
      const expected = expectedProjectedPlanePoint(atom, center, degToRad(35), degToRad(-50));
      const nextAtom = tilted.atoms[index];
      expect(nextAtom?.x).toBeCloseTo(expected.x, 3);
      expect(nextAtom?.y).toBeCloseTo(expected.y, 3);
      expect(nextAtom?.z).toBeCloseTo(expected.z, 3);
    });
  });

  it("wraps combined projected-plane X/Y tilt per axis", () => {
    const document = insertNativeTemplateMolecule(
      createPhase4Document("Projected Plane Vector Wrap"),
      { x: 260, y: 260 },
      "cyclopentane"
    );
    const molecule = selectedMolecule(document);
    const center = boundsCenter(molecule);
    const result = tiltNativeMoleculeProjectedPlane(
      document,
      molecule.id,
      center,
      0,
      degToRad(420),
      {
        tiltYRad: degToRad(-370),
        persistTransform: true
      }
    );
    const transform = nativeMoleculeTransformState(selectedMolecule(result.document));

    expect(result.changed).toBe(true);
    expect(result.clamped).toBe(false);
    expect(result.tiltXRad).toBeCloseTo(degToRad(60), 6);
    expect(result.tiltYRad).toBeCloseTo(degToRad(-10), 6);
    expect(transform.tiltXDegrees).toBe(60);
    expect(transform.tiltYDegrees).toBe(-10);
    expect(selectedMolecule(result.document).atoms.some((atom, index) =>
      Math.abs((atom.z ?? 0) - (molecule.atoms[index]?.z ?? 0)) > 0.1
    )).toBe(true);
  });

  it("tilts multiple native molecules around the shared selection bounds center", () => {
    const first = insertNativeTemplateMolecule(
      createPhase4Document("Projected Plane Group Tilt"),
      { x: 180, y: 220 },
      "cyclopentane"
    );
    const second = insertNativeTemplateMolecule(first, { x: 360, y: 260 }, "cyclohexane");
    const document = selectAllDocumentObjects(second, second.pages[0].id);
    const molecules = document.pages[0].objects.filter((object): object is MoleculeObject => object.type === "molecule");
    const objectIds = molecules.map((molecule) => molecule.id);
    const groupBounds = selectionBounds(document.pages[0].objects, objectIds);
    if (!groupBounds) {
      throw new Error("Expected group selection bounds.");
    }
    const groupCenter = {
      x: groupBounds.centerX,
      y: groupBounds.centerY,
      z: 0
    };
    const result = tiltNativeMoleculeObjectsProjectedPlane(
      document,
      objectIds,
      groupCenter,
      0,
      degToRad(30),
      { tiltYRad: degToRad(-20) }
    );

    expect(result.changed).toBe(true);
    expect(result.clamped).toBe(false);
    expect(result.document.selection).toEqual(document.selection);
    molecules.forEach((startMolecule) => {
      const tiltedMolecule = moleculeById(result.document, startMolecule.id);
      expect(tiltedMolecule.atoms.map((atom) => atom.id)).toEqual(startMolecule.atoms.map((atom) => atom.id));
      expect(tiltedMolecule.bonds).toEqual(startMolecule.bonds);
      startMolecule.atoms.forEach((atom, index) => {
        const expected = expectedProjectedPlanePoint(atom, groupCenter, degToRad(30), degToRad(-20));
        const nextAtom = tiltedMolecule.atoms[index];
        expect(nextAtom?.x).toBeCloseTo(expected.x, 3);
        expect(nextAtom?.y).toBeCloseTo(expected.y, 3);
        expect(nextAtom?.z).toBeCloseTo(expected.z, 3);
      });
    });

    const firstMolecule = molecules[0];
    const firstAtom = firstMolecule?.atoms[0];
    const firstTiltedAtom = firstMolecule ? moleculeById(result.document, firstMolecule.id).atoms[0] : undefined;
    if (!firstMolecule || !firstAtom || !firstTiltedAtom) {
      throw new Error("Expected first tilted atom.");
    }
    const localCenterExpected = expectedProjectedPlanePoint(firstAtom, boundsCenter(firstMolecule), degToRad(30), degToRad(-20));
    expect(firstTiltedAtom.x).not.toBeCloseTo(localCenterExpected.x, 1);
  });

  it("applies X/Y tilt in screen space independent of the molecule's Z rotation", () => {
    // Regression for the rotation-matrix order: a vertical/horizontal drag must tilt about
    // the screen axes no matter how the molecule is rotated in-plane. We tilt the same atoms
    // twice — once as a flat molecule (Z=0) and once as a 90°-rotated molecule (from=to=90) —
    // and require an identical screen-space displacement. With a local-frame matrix the
    // rotated molecule would foreshorten along a different axis and the results would diverge.
    const document = growFromAtom(
      insertNativeSingleBondMolecule(createPhase4Document("Screen Space Tilt"), { x: 200, y: 220 }),
      "atom_002",
      -60
    );
    const molecule = selectedMolecule(document);
    const center = boundsCenter(molecule);
    const flat = tiltNativeMoleculeProjectedPlane(document, molecule.id, center, 0, degToRad(60), {
      tiltYRad: degToRad(-25),
      fromRotationDegrees: 0,
      rotationDegrees: 0
    });
    const rotated = tiltNativeMoleculeProjectedPlane(document, molecule.id, center, 0, degToRad(60), {
      tiltYRad: degToRad(-25),
      fromRotationDegrees: 90,
      rotationDegrees: 90
    });
    const flatMolecule = selectedMolecule(flat.document);
    const rotatedMolecule = selectedMolecule(rotated.document);
    flatMolecule.atoms.forEach((atom, index) => {
      const rotatedAtom = rotatedMolecule.atoms[index];
      expect(rotatedAtom?.x).toBeCloseTo(atom.x, 6);
      expect(rotatedAtom?.y).toBeCloseTo(atom.y, 6);
      expect(rotatedAtom?.z).toBeCloseTo(atom.z ?? 0, 6);
    });
  });

  it("bakes group tilt into geometry without persisting per-member tilt", () => {
    const first = insertNativeTemplateMolecule(
      createPhase4Document("Group Tilt Geometry"),
      { x: 180, y: 220 },
      "cyclopentane"
    );
    const second = insertNativeTemplateMolecule(first, { x: 360, y: 260 }, "cyclohexane");
    const document = selectAllDocumentObjects(second, second.pages[0].id);
    const objectIds = document.pages[0].objects
      .filter((object): object is MoleculeObject => object.type === "molecule")
      .map((molecule) => molecule.id);
    const groupBounds = selectionBounds(document.pages[0].objects, objectIds);
    if (!groupBounds) {
      throw new Error("Expected group selection bounds.");
    }
    const groupCenter = { x: groupBounds.centerX, y: groupBounds.centerY, z: 0 };
    const tilted = tiltNativeMoleculeObjectsProjectedPlane(
      document,
      objectIds,
      groupCenter,
      0,
      degToRad(30),
      { tiltYRad: degToRad(-20) }
    );

    expect(tilted.changed).toBe(true);
    objectIds.forEach((objectId) => {
      const member = moleculeById(tilted.document, objectId);
      // The shared screen-space rotation is baked into geometry (atoms gain depth)...
      expect(member.atoms.some((atom) => Math.abs(atom.z ?? 0) > 0.001)).toBe(true);
      // ...but per-member tilt is NOT persisted: the group rotates about the group center,
      // not each molecule's own center, so persisting tilt would make a reselected member
      // swing about the stale group pivot. Leaving it unset re-tilts about its own center.
      const transform = nativeMoleculeTransformState(member);
      expect(transform.tiltXDegrees ?? 0).toBe(0);
      expect(transform.tiltYDegrees ?? 0).toBe(0);
    });
  });

  it("flattens per-atom depth when cleaning up a tilted molecule back to 2D", () => {
    const document = growFromAtom(
      insertNativeSingleBondMolecule(createPhase4Document("Cleanup Flatten Depth"), { x: 200, y: 220 }),
      "atom_002",
      -60
    );
    const molecule = selectedMolecule(document);
    const center = boundsCenter(molecule);
    const tiltedDocument = tiltNativeMoleculeProjectedPlane(document, molecule.id, center, 0, degToRad(60), {
      tiltYRad: degToRad(40),
      persistTransform: true
    }).document;
    const tiltedMolecule = selectedMolecule(tiltedDocument);
    expect(tiltedMolecule.atoms.some((atom) => Math.abs(atom.z ?? 0) > 0.001)).toBe(true);

    const cleanedDocument = cleanUpSelectedNativeMolecule2d(tiltedDocument);
    const cleanedMolecule = selectedMolecule(cleanedDocument);
    cleanedMolecule.atoms.forEach((atom) => {
      expect(atom.z ?? 0).toBe(0);
    });
    expect(nativeMoleculeTransformState(cleanedMolecule).tiltXDegrees ?? 0).toBe(0);
    expect(nativeMoleculeTransformState(cleanedMolecule).tiltYDegrees ?? 0).toBe(0);
  });

  it("applies and persists projected-plane X/Y/Z rotation without changing chemical identity", () => {
    const document = growFromAtom(
      insertNativeSingleBondMolecule(createPhase4Document("Projected Plane Three Axis Rotate"), { x: 200, y: 220 }),
      "atom_002",
      -60
    );
    const molecule = selectedMolecule(document);
    const center = boundsCenter(molecule);
    const result = tiltNativeMoleculeProjectedPlane(
      document,
      molecule.id,
      center,
      0,
      degToRad(35),
      {
        tiltYRad: degToRad(-50),
        rotationDegrees: 30,
        persistTransform: true
      }
    );
    const tilted = selectedMolecule(result.document);
    const transform = nativeMoleculeTransformState(tilted);

    expect(result.changed).toBe(true);
    expect(result.clamped).toBe(false);
    expect(result.rotationDegrees).toBe(30);
    expect(transform.rotationDegrees).toBe(30);
    expect(transform.tiltXDegrees).toBe(35);
    expect(transform.tiltYDegrees).toBe(-50);
    expect(tilted.atoms.map((atom) => atom.id)).toEqual(molecule.atoms.map((atom) => atom.id));
    expect(tilted.bonds).toEqual(molecule.bonds);
    expect(tilted.structure).toBe(molecule.structure);
    expect(tilted.chemistry).toEqual(molecule.chemistry);
    molecule.atoms.forEach((atom, index) => {
      const expected = expectedProjectedPlanePoint(atom, center, degToRad(35), degToRad(-50), 30);
      const nextAtom = tilted.atoms[index];
      expect(nextAtom?.x).toBeCloseTo(expected.x, 3);
      expect(nextAtom?.y).toBeCloseTo(expected.y, 3);
      expect(nextAtom?.z).toBeCloseTo(expected.z, 3);
    });
  });

  it("normalizes persisted projected-plane Z rotation after full-turn drags", () => {
    const document = growFromAtom(
      insertNativeSingleBondMolecule(createPhase4Document("Projected Plane Full Turn Z Rotate"), { x: 200, y: 220 }),
      "atom_002",
      -60
    );
    const molecule = selectedMolecule(document);
    const center = boundsCenter(molecule);
    const result = tiltNativeMoleculeProjectedPlane(
      document,
      molecule.id,
      center,
      0,
      0,
      {
        rotationDegrees: 450,
        persistTransform: true
      }
    );
    const tilted = selectedMolecule(result.document);
    const transform = nativeMoleculeTransformState(tilted);

    expect(result.changed).toBe(true);
    expect(result.rotationDegrees).toBe(90);
    expect(transform.rotationDegrees).toBe(90);
  });

  it("uses persisted projected-plane X/Y tilt to restore a reselected molecule to zero", () => {
    const document = growFromAtom(
      insertNativeSingleBondMolecule(createPhase4Document("Projected Plane Persistent Two Axis Tilt"), { x: 200, y: 220 }),
      "atom_002",
      -60
    );
    const molecule = selectedMolecule(document);
    const center = boundsCenter(molecule);
    const first = tiltNativeMoleculeProjectedPlane(
      document,
      molecule.id,
      center,
      0,
      degToRad(50),
      {
        tiltYRad: degToRad(-45),
        persistTransform: true
      }
    );
    const tilted = selectedMolecule(first.document);
    const tiltedTransform = nativeMoleculeTransformState(tilted);
    const reselectedCenter = { x: tilted.x + tilted.width / 2, y: tilted.y + tilted.height / 2 };
    const restored = tiltNativeMoleculeProjectedPlane(
      first.document,
      molecule.id,
      reselectedCenter,
      0,
      0,
      {
        fromTiltRad: degToRad(tiltedTransform.tiltXDegrees ?? 0),
        fromTiltYRad: degToRad(tiltedTransform.tiltYDegrees ?? 0),
        tiltYRad: 0,
        persistTransform: true
      }
    );
    const restoredMolecule = selectedMolecule(restored.document);

    expect(tiltedTransform.tiltXDegrees).toBe(50);
    expect(tiltedTransform.tiltYDegrees).toBe(-45);
    expect(restored.changed).toBe(true);
    expect(nativeMoleculeTransformState(restoredMolecule).tiltXDegrees ?? 0).toBe(0);
    expect(nativeMoleculeTransformState(restoredMolecule).tiltYDegrees ?? 0).toBe(0);
    // Reselection recomputes the pivot from the tilted bounding box (pivots are interaction
    // state, not persisted), so restoring a combined X/Y tilt rigidly translates the molecule
    // by a constant offset. The molecule is returned to a flat (coplanar) state with its
    // original shape intact, which we assert centroid-relative for x/y and via coplanarity in z.
    const originalCentroid = averagePoint(molecule.atoms);
    const restoredCentroid = averagePoint(restoredMolecule.atoms);
    const restoredZ = restoredMolecule.atoms.map((restoredAtom) => restoredAtom.z ?? 0);
    const meanRestoredZ = restoredZ.reduce((sum, z) => sum + z, 0) / restoredZ.length;
    molecule.atoms.forEach((atom, index) => {
      const restoredAtom = restoredMolecule.atoms[index];
      expect((restoredAtom?.x ?? 0) - restoredCentroid.x).toBeCloseTo(atom.x - originalCentroid.x, 2);
      expect((restoredAtom?.y ?? 0) - restoredCentroid.y).toBeCloseTo(atom.y - originalCentroid.y, 2);
      expect((restoredAtom?.z ?? 0) - meanRestoredZ).toBeCloseTo(0, 2);
    });
  });

  it("uses the current visual pivot when resetting persisted projected-plane X/Y/Z rotation", () => {
    const document = growFromAtom(
      insertNativeSingleBondMolecule(createPhase4Document("Projected Plane Persistent Three Axis Rotate"), { x: 200, y: 220 }),
      "atom_002",
      -60
    );
    const molecule = selectedMolecule(document);
    const center = boundsCenter(molecule);
    const first = tiltNativeMoleculeProjectedPlane(
      document,
      molecule.id,
      center,
      0,
      degToRad(50),
      {
        tiltYRad: degToRad(-45),
        rotationDegrees: 135,
        persistTransform: true
      }
    );
    const tilted = selectedMolecule(first.document);
    const tiltedTransform = nativeMoleculeTransformState(tilted);
    const restored = tiltNativeMoleculeProjectedPlane(
      first.document,
      molecule.id,
      { x: tilted.x + tilted.width / 2, y: tilted.y + tilted.height / 2 },
      0,
      0,
      {
        fromTiltRad: degToRad(tiltedTransform.tiltXDegrees ?? 0),
        fromTiltYRad: degToRad(tiltedTransform.tiltYDegrees ?? 0),
        tiltYRad: 0,
        fromRotationDegrees: tiltedTransform.rotationDegrees,
        rotationDegrees: 0,
        persistTransform: true
      }
    );
    const restoredMolecule = selectedMolecule(restored.document);

    expect(tiltedTransform.rotationDegrees).toBe(135);
    expect(tiltedTransform.tiltXDegrees).toBe(50);
    expect(tiltedTransform.tiltYDegrees).toBe(-45);
    expect(restored.changed).toBe(true);
    expect(nativeMoleculeTransformState(restoredMolecule).rotationDegrees).toBe(0);
    expect(nativeMoleculeTransformState(restoredMolecule).tiltXDegrees ?? 0).toBe(0);
    expect(nativeMoleculeTransformState(restoredMolecule).tiltYDegrees ?? 0).toBe(0);
    expect(restoredMolecule.atoms.map((atom) => atom.id)).toEqual(molecule.atoms.map((atom) => atom.id));
    expect(restoredMolecule.bonds).toEqual(molecule.bonds);
  });

  it("keeps projected-plane pivots as interaction state instead of persisted molecule state", () => {
    const document = growFromAtom(
      insertNativeSingleBondMolecule(createPhase4Document("Projected Plane Moved Center"), { x: 200, y: 220 }),
      "atom_002",
      -60
    );
    const molecule = selectedMolecule(document);
    const center = boundsCenter(molecule);
    const tiltedDocument = tiltNativeMoleculeProjectedPlane(
      document,
      molecule.id,
      center,
      0,
      degToRad(55),
      {
        tiltYRad: degToRad(45),
        persistTransform: true
      }
    ).document;
    const tilted = selectedMolecule(tiltedDocument);
    const tiltedTransform = nativeMoleculeTransformState(tilted);
    const movedDocument = moveDocumentObject(tiltedDocument, molecule.id, {
      x: tilted.x + 40,
      y: tilted.y + 28
    });
    const moved = selectedMolecule(movedDocument);
    const movedTransform = nativeMoleculeTransformState(moved);
    const restored = tiltNativeMoleculeProjectedPlane(
      movedDocument,
      molecule.id,
      boundsCenter(moved),
      0,
      0,
      {
        fromTiltRad: degToRad(movedTransform.tiltXDegrees ?? 0),
        fromTiltYRad: degToRad(movedTransform.tiltYDegrees ?? 0),
        tiltYRad: 0,
        persistTransform: true
      }
    );
    const restoredMolecule = selectedMolecule(restored.document);
    const restoredTransform = nativeMoleculeTransformState(restoredMolecule);

    // Tilt is persisted, but the pivot is not — it stays interaction state, so moving a
    // tilted molecule leaves its tilt metadata intact and it can still be restored to flat.
    expect(tiltedTransform.tiltXDegrees).toBe(55);
    expect(movedTransform.tiltXDegrees).toBe(55);
    expect(movedTransform.tiltYDegrees).toBe(45);
    expect(restored.changed).toBe(true);
    expect(restoredTransform.tiltXDegrees ?? 0).toBe(0);
    expect(restoredTransform.tiltYDegrees ?? 0).toBe(0);
  });

  it("applies projected-plane tilt to selected native molecule fragments while stretching boundary bonds", () => {
    const document = growFromAtom(
      insertNativeSingleBondMolecule(createPhase4Document("Projected Plane Fragment Tilt"), { x: 200, y: 220 }),
      "atom_002",
      -60
    );
    const molecule = selectedMolecule(document);
    const atom1 = moleculeAtom(molecule, "atom_001");
    const atom2 = moleculeAtom(molecule, "atom_002");
    const atom3 = moleculeAtom(molecule, "atom_003");
    const target = {
      objectId: molecule.id,
      kind: "bond",
      bondId: "bond_002"
    } as const;
    const bounds = nativeMoleculePartBounds(molecule, target);
    if (!bounds) {
      throw new Error("Expected selected fragment bounds.");
    }
    const center = boundsCenter(bounds);
    const result = tiltNativeMoleculePartsProjectedPlane(document, target, center, 0, degToRad(60));
    const tilted = selectedMolecule(result.document);

    expect(result.changed).toBe(true);
    expect(result.clamped).toBe(false);
    expect(tilted.atoms.map((atom) => atom.id)).toEqual(molecule.atoms.map((atom) => atom.id));
    expect(tilted.bonds).toEqual(molecule.bonds);
    expect(tilted.structure).toBe(molecule.structure);
    expect(tilted.chemistry).toEqual(molecule.chemistry);
    expect(result.document.selection).toEqual(document.selection);
    expect(moleculeAtom(tilted, "atom_001")).toEqual(atom1);
    expect(moleculeAtom(tilted, "atom_002").x).toBeCloseTo(atom2.x, 3);
    expect(moleculeAtom(tilted, "atom_002").y).toBeCloseTo(center.y + (atom2.y - center.y) * Math.cos(degToRad(60)), 3);
    expect(moleculeAtom(tilted, "atom_002").z).toBeCloseTo((atom2.y - center.y) * Math.sin(degToRad(60)), 3);
    expect(moleculeAtom(tilted, "atom_003").x).toBeCloseTo(atom3.x, 3);
    expect(moleculeAtom(tilted, "atom_003").y).toBeCloseTo(center.y + (atom3.y - center.y) * Math.cos(degToRad(60)), 3);
    expect(moleculeAtom(tilted, "atom_003").z).toBeCloseTo((atom3.y - center.y) * Math.sin(degToRad(60)), 3);
    expect(moleculeBondLength(tilted, "bond_001")).not.toBeCloseTo(moleculeBondLength(molecule, "bond_001"), 2);
  });

  it("applies projected-plane Z rotation to selected native molecule fragments while stretching boundary bonds", () => {
    const document = growFromAtom(
      insertNativeSingleBondMolecule(createPhase4Document("Projected Plane Fragment Z Rotate"), { x: 200, y: 220 }),
      "atom_002",
      -60
    );
    const molecule = selectedMolecule(document);
    const atom1 = moleculeAtom(molecule, "atom_001");
    const atom2 = moleculeAtom(molecule, "atom_002");
    const atom3 = moleculeAtom(molecule, "atom_003");
    const target = {
      objectId: molecule.id,
      kind: "parts" as const,
      atomIds: ["atom_002", "atom_003"],
      bondIds: ["bond_002"]
    };
    const center = {
      x: (atom2.x + atom3.x) / 2,
      y: (atom2.y + atom3.y) / 2
    };
    const result = tiltNativeMoleculePartsProjectedPlane(document, target, center, 0, 0, { rotationDegrees: 90 });
    const tilted = selectedMolecule(result.document);

    expect(result.changed).toBe(true);
    expect(result.rotationDegrees).toBe(90);
    expect(tilted.atoms.map((atom) => atom.id)).toEqual(molecule.atoms.map((atom) => atom.id));
    expect(tilted.bonds).toEqual(molecule.bonds);
    expect(moleculeAtom(tilted, "atom_001")).toEqual(atom1);
    expect(moleculeAtom(tilted, "atom_002").x).toBeCloseTo(center.x - (atom2.y - center.y), 3);
    expect(moleculeAtom(tilted, "atom_002").y).toBeCloseTo(center.y + (atom2.x - center.x), 3);
    expect(moleculeAtom(tilted, "atom_003").x).toBeCloseTo(center.x - (atom3.y - center.y), 3);
    expect(moleculeAtom(tilted, "atom_003").y).toBeCloseTo(center.y + (atom3.x - center.x), 3);
    expect(moleculeBondLength(tilted, "bond_001")).not.toBeCloseTo(moleculeBondLength(molecule, "bond_001"), 2);
  });

  it("wraps projected-plane fragment tilt after a full turn", () => {
    const document = growFromAtom(
      insertNativeSingleBondMolecule(createPhase4Document("Projected Plane Fragment Wrap"), { x: 200, y: 220 }),
      "atom_002",
      -60
    );
    const molecule = selectedMolecule(document);
    const target = {
      objectId: molecule.id,
      kind: "bond",
      bondId: "bond_002"
    } as const;
    const bounds = nativeMoleculePartBounds(molecule, target);
    if (!bounds) {
      throw new Error("Expected selected fragment bounds.");
    }
    const result = tiltNativeMoleculePartsProjectedPlane(
      document,
      target,
      { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 },
      0,
      degToRad(400),
      { mutateWhenClamped: false }
    );

    expect(result.changed).toBe(true);
    expect(result.clamped).toBe(false);
    expect(result.tiltRad).toBeCloseTo(degToRad(40), 6);
    expect(selectedMolecule(result.document).atoms).not.toEqual(molecule.atoms);
  });

  it("projected-plane tilt previews are stable when recomputed from the drag-start molecule", () => {
    const document = growFromAtom(
      insertNativeSingleBondMolecule(createPhase4Document("Projected Plane Stable Preview"), { x: 200, y: 220 }),
      "atom_002",
      -60
    );
    const molecule = selectedMolecule(document);
    const center = boundsCenter(molecule);
    const first = tiltNativeMoleculeProjectedPlane(document, molecule.id, center, 0, degToRad(25)).document;
    const recomputed = tiltNativeMoleculeProjectedPlane(document, molecule.id, center, 0, degToRad(55)).document;
    const accumulated = tiltNativeMoleculeProjectedPlane(first, molecule.id, center, 0, degToRad(55)).document;

    expect(selectedMolecule(recomputed).atoms).not.toEqual(selectedMolecule(accumulated).atoms);
    const secondRecompute = tiltNativeMoleculeProjectedPlane(document, molecule.id, center, 0, degToRad(55)).document;
    expect(selectedMolecule(secondRecompute).atoms).toEqual(selectedMolecule(recomputed).atoms);
  });

  it("resizes a selected native molecule symmetrically without changing chemical identity", () => {
    const document = growFromAtom(
      insertNativeSingleBondMolecule(createPhase4Document("Resize Molecule Fixture"), { x: 200, y: 220 }),
      "atom_002",
      -60
    );
    const molecule = selectedMolecule(document);
    const center = {
      x: molecule.x + molecule.width / 2,
      y: molecule.y + molecule.height / 2
    };
    const resized = resizeNativeMoleculeObject(document, molecule.id, { x: 1.5, y: 1.5 });
    const resizedMolecule = selectedMolecule(resized);

    expect(resizedMolecule.id).toBe(molecule.id);
    expect(resizedMolecule.atoms.map((atom) => atom.id)).toEqual(molecule.atoms.map((atom) => atom.id));
    expect(resizedMolecule.bonds).toEqual(molecule.bonds);
    expect(resizedMolecule.structure).toBe(molecule.structure);
    expect(resizedMolecule.chemistry).toEqual(molecule.chemistry);
    expect(nativeMoleculeTransformState(resizedMolecule)).toEqual({
      scaleX: 1.5,
      scaleY: 1.5,
      rotationDegrees: 0
    });
    expect(resized.selection.objectIds).toEqual([molecule.id]);
    molecule.atoms.forEach((atom, index) => {
      const resizedAtom = resizedMolecule.atoms[index];
      expect(resizedAtom?.x).toBeCloseTo(center.x + (atom.x - center.x) * 1.5, 3);
      expect(resizedAtom?.y).toBeCloseTo(center.y + (atom.y - center.y) * 1.5, 3);
    });
  });

  it("resizes selected native molecule fragments without breaking bonds", () => {
    const document = growFromAtom(
      insertNativeSingleBondMolecule(createPhase4Document("Resize Fragment Fixture"), { x: 200, y: 220 }),
      "atom_002",
      -60
    );
    const molecule = selectedMolecule(document);
    const atom1 = moleculeAtom(molecule, "atom_001");
    const atom2 = moleculeAtom(molecule, "atom_002");
    const atom3 = moleculeAtom(molecule, "atom_003");
    const resized = resizeNativeMoleculeParts(document, {
      objectId: molecule.id,
      kind: "bond",
      bondId: "bond_002"
    }, { x: 2, y: 0.6 });
    const resizedMolecule = selectedMolecule(resized);

    expect(resizedMolecule.atoms.map((atom) => atom.id)).toEqual(molecule.atoms.map((atom) => atom.id));
    expect(resizedMolecule.bonds).toEqual(molecule.bonds);
    expect(resizedMolecule.structure).toBe(molecule.structure);
    expect(resizedMolecule.chemistry).toEqual(molecule.chemistry);
    expect(moleculeAtom(resizedMolecule, "atom_001")).toEqual(atom1);
    expect(pointDistance(moleculeAtom(resizedMolecule, "atom_002"), atom2)).toBeGreaterThan(0);
    expect(pointDistance(moleculeAtom(resizedMolecule, "atom_003"), atom3)).toBeGreaterThan(0);
    expect(moleculeBondLength(resizedMolecule, "bond_001")).not.toBeCloseTo(nativeBondLengthPx, 2);
    expect(moleculeBondLength(resizedMolecule, "bond_002")).not.toBeCloseTo(nativeBondLengthPx, 2);

    const cleaned = cleanUpSelectedNativeMolecule2d(resized);
    const cleanedMolecule = selectedMolecule(cleaned);
    expect(cleanedMolecule.bonds).toEqual(molecule.bonds);
    expect(cleanedMolecule.structure).toBe(molecule.structure);
    cleanedMolecule.bonds.forEach((bond) => {
      expect(moleculeBondLength(cleanedMolecule, bond.id)).toBeCloseTo(nativeDrawingStyleFromObjectStyle(resizedMolecule.style).bondLengthPx, 2);
    });
    expect(moleculeAngleDegrees(cleanedMolecule, "atom_001", "atom_002", "atom_003")).toBeCloseTo(120, 2);
  });

  it("rotates selected native molecule fragments without breaking bonds", () => {
    const document = growFromAtom(
      insertNativeSingleBondMolecule(createPhase4Document("Rotate Fragment Fixture"), { x: 200, y: 220 }),
      "atom_002",
      -60
    );
    const molecule = selectedMolecule(document);
    const atom1 = moleculeAtom(molecule, "atom_001");
    const atom2 = moleculeAtom(molecule, "atom_002");
    const atom3 = moleculeAtom(molecule, "atom_003");
    const rotated = rotateNativeMoleculeParts(document, {
      objectId: molecule.id,
      kind: "bond",
      bondId: "bond_002"
    }, 90);
    const rotatedMolecule = selectedMolecule(rotated);

    expect(rotatedMolecule.atoms.map((atom) => atom.id)).toEqual(molecule.atoms.map((atom) => atom.id));
    expect(rotatedMolecule.bonds).toEqual(molecule.bonds);
    expect(rotatedMolecule.structure).toBe(molecule.structure);
    expect(rotatedMolecule.chemistry).toEqual(molecule.chemistry);
    // The selected fragment (atoms 2+3) meets the rest through atom_002 — its single junction —
    // so it rotates ABOUT atom_002, ChemDraw-style: the junction and its attachment bond to
    // atom_001 stay put, atom_003 sweeps 90° around the junction, and no bond stretches (the
    // old bbox-center pivot dragged atom_002 away from atom_001 and stretched bond_001).
    expect(moleculeAtom(rotatedMolecule, "atom_001")).toEqual(atom1);
    expect(moleculeAtom(rotatedMolecule, "atom_002").x).toBeCloseTo(atom2.x, 6);
    expect(moleculeAtom(rotatedMolecule, "atom_002").y).toBeCloseTo(atom2.y, 6);
    const swept90 = {
      x: atom2.x - (atom3.y - atom2.y),
      y: atom2.y + (atom3.x - atom2.x)
    };
    expect(moleculeAtom(rotatedMolecule, "atom_003").x).toBeCloseTo(swept90.x, 6);
    expect(moleculeAtom(rotatedMolecule, "atom_003").y).toBeCloseTo(swept90.y, 6);
    rotatedMolecule.bonds.forEach((bond) => {
      expect(moleculeBondLength(rotatedMolecule, bond.id)).toBeCloseTo(nativeBondLengthPx, 6);
    });

    const cleaned = cleanUpSelectedNativeMolecule2d(rotated);
    const cleanedMolecule = selectedMolecule(cleaned);
    expect(cleanedMolecule.bonds).toEqual(molecule.bonds);
    expect(cleanedMolecule.structure).toBe(molecule.structure);
    cleanedMolecule.bonds.forEach((bond) => {
      expect(moleculeBondLength(cleanedMolecule, bond.id)).toBeCloseTo(nativeBondLengthPx, 2);
    });
    expect(moleculeAngleDegrees(cleanedMolecule, "atom_001", "atom_002", "atom_003")).toBeCloseTo(120, 2);
  });

  it("fuses numeric-hotkey rings onto a hovered bond", () => {
    const seed = insertNativeSingleBondMolecule(createPhase4Document("Ring Fuse Hotkeys"), { x: 300, y: 300 });
    const molecule = selectedMolecule(seed);
    const bondTarget = {
      objectId: molecule.id,
      kind: "bond" as const,
      bondId: "bond_001",
      fromAtomId: "atom_001",
      toAtomId: "atom_002",
      distanceToPointer: 0
    };

    ([["cyclobutane", 4], ["cyclopentane", 5], ["cyclohexane", 6], ["cycloheptane", 7], ["cyclooctane", 8]] as const)
      .forEach(([templateId, size]) => {
        const fused = selectedMolecule(applyNativeRingFuseAtBondTarget(seed, bondTarget, templateId));
        expect(fused.atoms).toHaveLength(size);
        expect(fused.bonds).toHaveLength(size);
        expect(nativeMoleculeInvalidAtomStates(fused)).toHaveLength(0);
      });

    // Chairs fuse through their dedicated geometry.
    const chair = selectedMolecule(applyNativeRingFuseAtBondTarget(seed, bondTarget, "chairCyclohexaneA"));
    expect(chair.atoms).toHaveLength(6);
    expect(chair.bonds).toHaveLength(6);

    // Benzene fuses aromatically: three double bonds after normalization.
    const aromatic = selectedMolecule(applyNativeRingFuseAtBondTarget(seed, bondTarget, "benzene"));
    expect(aromatic.atoms).toHaveLength(6);
    expect(aromatic.bonds.filter((bond) => bond.order === "double")).toHaveLength(3);

    // Atom targets pass through untouched.
    expect(applyNativeRingFuseAtBondTarget(seed, {
      objectId: molecule.id,
      kind: "atom",
      atomId: "atom_001",
      distanceToPointer: 0
    }, "cyclohexane")).toBe(seed);
  });

  it("attaches numeric-hotkey rings at a hovered atom sharing that atom", () => {
    const seed = insertNativeSingleBondMolecule(createPhase4Document("Ring Attach Hotkeys"), { x: 300, y: 300 });
    const molecule = selectedMolecule(seed);
    const atomTarget = {
      objectId: molecule.id,
      kind: "atom" as const,
      atomId: "atom_002",
      distanceToPointer: 0
    };

    const withCyclohexyl = selectedMolecule(applyNativeRingAttachAtAtomTarget(seed, atomTarget, "cyclohexane"));
    expect(withCyclohexyl.atoms).toHaveLength(2 + 5);
    expect(withCyclohexyl.bonds).toHaveLength(1 + 6);
    // The hovered atom itself is a ring member: it now carries three bonds.
    const sharedDegree = withCyclohexyl.bonds.filter((bond) =>
      bond.fromAtomId === "atom_002" || bond.toAtomId === "atom_002"
    ).length;
    expect(sharedDegree).toBe(3);

    const withPhenylene = selectedMolecule(applyNativeRingAttachAtAtomTarget(seed, atomTarget, "benzene"));
    expect(withPhenylene.atoms).toHaveLength(7);
    expect(withPhenylene.bonds.filter((bond) => bond.order === "double").length).toBeGreaterThanOrEqual(2);
  });

  it("sprouts stereo bonds, methylidene, and gem-dimethyl from numeric hotkeys", () => {
    const seed = insertNativeSingleBondMolecule(createPhase4Document("Sprout Hotkeys"), { x: 300, y: 300 });
    const molecule = selectedMolecule(seed);
    const atomTarget = {
      objectId: molecule.id,
      kind: "atom" as const,
      atomId: "atom_002",
      distanceToPointer: 0
    };

    const wedge = selectedMolecule(applyNativeAtomSproutTarget(seed, atomTarget, "wedge"));
    expect(wedge.atoms).toHaveLength(3);
    expect(wedge.bonds.at(-1)?.display?.bondStyle).toBe("wedge");

    const hashed = selectedMolecule(applyNativeAtomSproutTarget(seed, atomTarget, "hashed"));
    expect(hashed.bonds.at(-1)?.display?.bondStyle).toBe("hashed");

    const methylidene = selectedMolecule(applyNativeAtomSproutTarget(seed, atomTarget, "methylidene"));
    expect(methylidene.atoms).toHaveLength(3);
    expect(methylidene.bonds.at(-1)?.order).toBe("double");
    expect(nativeMoleculeInvalidAtomStates(methylidene)).toHaveLength(0);

    const gem = selectedMolecule(applyNativeAtomSproutTarget(seed, atomTarget, "gemDimethyl"));
    expect(gem.atoms).toHaveLength(4);
    expect(gem.bonds.filter((bond) =>
      bond.fromAtomId === "atom_002" || bond.toAtomId === "atom_002"
    )).toHaveLength(3);

    // A methylidene also lands on the three-bond carbon, with a warning.
    const gemDocument = applyNativeAtomSproutTarget(seed, atomTarget, "gemDimethyl");
    const overfilled = selectedMolecule(applyNativeAtomSproutTarget(gemDocument, atomTarget, "methylidene"));
    expect(overfilled.bonds.at(-1)?.order).toBe("double");
    expect(nativeMoleculeInvalidAtomStates(overfilled).map(state => state.atomId)).toContain(atomTarget.atomId);
  });

  it("builds and closes a hexagon from repeated cyclic-bond (0) presses", () => {
    let document = insertNativeSingleBondMolecule(createPhase4Document("Cyclic Hotkey"), { x: 300, y: 300 });
    const objectId = selectedMolecule(document).id;
    // Press 0 on the fresh tip four times: each press grows one carbon, curling consistently.
    for (let press = 0; press < 4; press += 1) {
      const tip = selectedMolecule(document).atoms.at(-1);
      if (!tip) {
        throw new Error("Expected chain tip.");
      }
      document = applyNativeAtomSproutTarget(document, {
        objectId,
        kind: "atom",
        atomId: tip.id,
        distanceToPointer: 0
      }, "cyclic");
    }
    expect(selectedMolecule(document).atoms).toHaveLength(6);
    expect(selectedMolecule(document).bonds).toHaveLength(5);

    // The fifth press lands on the starting atom and closes the ring instead of stacking.
    const tip = selectedMolecule(document).atoms.at(-1);
    if (!tip) {
      throw new Error("Expected chain tip.");
    }
    const closed = selectedMolecule(applyNativeAtomSproutTarget(document, {
      objectId,
      kind: "atom",
      atomId: tip.id,
      distanceToPointer: 0
    }, "cyclic"));
    expect(closed.atoms).toHaveLength(6);
    expect(closed.bonds).toHaveLength(6);
    expect(closed.structure).toBe("C1CCCCC1");
  });

  it("closes a SQUARE from cyclic-bond presses when the molecule's chain angle is 90°", () => {
    let document = insertNativeSingleBondMolecule(createPhase4Document("Cyclic Square"), { x: 300, y: 300 });
    const objectId = selectedMolecule(document).id;
    // The cyclic (0) turn is the supplement of the molecule's OWN chain angle: 180° − 90° = 90°,
    // so repeated presses walk a square instead of the default 120° chain's hexagon.
    document = applyMoleculeBaseStylePatch(document, [objectId], { chainAngleDegrees: 90 });

    // Two presses grow the chain around two 90° turns: 4 atoms, 3 bonds.
    for (let press = 0; press < 2; press += 1) {
      const tip = selectedMolecule(document).atoms.at(-1);
      if (!tip) {
        throw new Error("Expected chain tip.");
      }
      document = applyNativeAtomSproutTarget(document, {
        objectId,
        kind: "atom",
        atomId: tip.id,
        distanceToPointer: 0
      }, "cyclic");
    }
    expect(selectedMolecule(document).atoms).toHaveLength(4);
    expect(selectedMolecule(document).bonds).toHaveLength(3);

    // The third press lands on the starting atom and closes the square instead of stacking.
    const tip = selectedMolecule(document).atoms.at(-1);
    if (!tip) {
      throw new Error("Expected chain tip.");
    }
    const closed = selectedMolecule(applyNativeAtomSproutTarget(document, {
      objectId,
      kind: "atom",
      atomId: tip.id,
      distanceToPointer: 0
    }, "cyclic"));
    expect(closed.atoms).toHaveLength(4);
    expect(closed.bonds).toHaveLength(4);
    expect(closed.structure).toBe("C1CCC1");
    expect(closed.chemistry).toMatchObject({ formula: "C4H8", atomCount: 4, bondCount: 4 });
  });

  it("leaves an already overfilled carbon unchanged for the branched alkyl command", () => {
    // A central carbon with seven bonds has ONE free growth slot (the growth limit is 8): the
    // first methyl would fit and the second cannot, so the pair must refuse together — the old
    // code committed the single methyl silently, and the caller's refusal signal (reference
    // equality → "Cannot add gem-dimethyl here") never fired.
    const base = createPhase4Document("Gem Refusal");
    const crowded: MoleculeObject = {
      id: "mol_crowded",
      type: "molecule",
      x: 200,
      y: 200,
      width: 200,
      height: 200,
      rotation: 0,
      style: { fillColor: "none" },
      structureFormat: "smiles",
      structure: "",
      atoms: [
        { id: "atom_001", element: "C", x: 300, y: 300, formalCharge: 0 },
        ...Array.from({ length: 7 }, (_, index) => ({
          id: `atom_${String(index + 2).padStart(3, "0")}`,
          element: "C",
          x: 300 + Math.cos((index * 2 * Math.PI) / 7) * nativeBondLengthPx,
          y: 300 + Math.sin((index * 2 * Math.PI) / 7) * nativeBondLengthPx,
          formalCharge: 0
        }))
      ],
      bonds: Array.from({ length: 7 }, (_, index) => ({
        id: `bond_${String(index + 1).padStart(3, "0")}`,
        fromAtomId: "atom_001",
        toAtomId: `atom_${String(index + 2).padStart(3, "0")}`,
        order: "single" as const
      })),
      superatoms: [],
      rGroups: []
    };
    const document = applyPatches(base, [{ op: "addObject", pageId: base.pages[0].id, object: crowded }]);

    expect(applyNativeAtomSproutTarget(document, {
      objectId: "mol_crowded",
      kind: "atom",
      atomId: "atom_001",
      distanceToPointer: 0
    }, "gemDimethyl")).toBe(document);
  });

  it("snaps a dragged atom onto canonical angles and the exact bond length", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Drag Snap"), { x: 200, y: 220 });
    const molecule = selectedMolecule(document);
    const anchor = moleculeAtom(molecule, "atom_001");
    const dragged = moleculeAtom(molecule, "atom_002");
    const target = { objectId: molecule.id, kind: "atom" as const, atomId: "atom_002" };
    const deltaTo = (point: { x: number; y: number }) => ({ x: point.x - dragged.x, y: point.y - dragged.y });
    const landing = (delta: { x: number; y: number }) => ({ x: dragged.x + delta.x, y: dragged.y + delta.y });

    // 4° off the horizontal grid direction and 1.5px short of the bond length: both snap.
    const nearFlat = deltaTo({
      x: anchor.x + Math.cos(4 * Math.PI / 180) * (nativeBondLengthPx - 1.5),
      y: anchor.y + Math.sin(4 * Math.PI / 180) * (nativeBondLengthPx - 1.5)
    });
    const snappedFlat = landing(snapNativeMoleculePartDragDelta(molecule, target, nearFlat));
    expect(snappedFlat.x).toBeCloseTo(anchor.x + nativeBondLengthPx, 6);
    expect(snappedFlat.y).toBeCloseTo(anchor.y, 6);

    // Angle snaps while a clearly non-canonical length is left alone.
    const nearFlatLong = deltaTo({
      x: anchor.x + Math.cos(-4 * Math.PI / 180) * 31,
      y: anchor.y + Math.sin(-4 * Math.PI / 180) * 31
    });
    const snappedDirection = landing(snapNativeMoleculePartDragDelta(molecule, target, nearFlatLong));
    expect(snappedDirection.y).toBeCloseTo(anchor.y, 6);
    expect(Math.hypot(snappedDirection.x - anchor.x, snappedDirection.y - anchor.y)).toBeCloseTo(31, 6);

    // 15° sits exactly between grid points (7.5° from each) and 30px is off-length: no snap.
    const offCanonical = deltaTo({
      x: anchor.x + Math.cos(15 * Math.PI / 180) * 30,
      y: anchor.y + Math.sin(15 * Math.PI / 180) * 30
    });
    expect(snapNativeMoleculePartDragDelta(molecule, target, offCanonical)).toEqual(offCanonical);
  });

  it("snaps a dragged atom at 120 degrees off an anchor's off-grid bond, and skips multi-boundary drags", () => {
    // Skew the anchor's other bond off the 30° grid, then drag the far atom near the ±120°
    // direction relative to it — the relative candidate must win over the grid.
    const chain = growFromAtom(
      insertNativeSingleBondMolecule(createPhase4Document("Relative Snap"), { x: 200, y: 220 }),
      "atom_002",
      -60
    );
    const skewed = moveNativeMoleculeParts(chain, {
      objectId: selectedMolecule(chain).id,
      kind: "atom",
      atomId: "atom_001"
    }, { x: 5, y: 9 });
    const molecule = selectedMolecule(skewed);
    const anchor = moleculeAtom(molecule, "atom_002");
    const base = moleculeAtom(molecule, "atom_001");
    const dragged = moleculeAtom(molecule, "atom_003");
    const baseAngle = Math.atan2(base.y - anchor.y, base.x - anchor.x) * 180 / Math.PI;
    const relativeAngle = baseAngle + 120;
    // 1.1° from the relative candidate (and >2.5° from any grid multiple by construction).
    const rawAngle = relativeAngle - 1.1;
    const proposed = {
      x: anchor.x + Math.cos(rawAngle * Math.PI / 180) * 27,
      y: anchor.y + Math.sin(rawAngle * Math.PI / 180) * 27
    };
    const delta = snapNativeMoleculePartDragDelta(molecule, {
      objectId: molecule.id,
      kind: "atom",
      atomId: "atom_003"
    }, { x: proposed.x - dragged.x, y: proposed.y - dragged.y });
    const snapped = { x: dragged.x + delta.x, y: dragged.y + delta.y };
    const snappedAngle = Math.atan2(snapped.y - anchor.y, snapped.x - anchor.x) * 180 / Math.PI;
    const wrappedDifference = Math.abs(((snappedAngle - relativeAngle + 540) % 360 + 360) % 360 - 180);
    expect(wrappedDifference).toBeCloseTo(0, 5);

    // A mid-chain slice touches the rest on BOTH sides; the boundary bond needing the smallest
    // nudge clicks onto canonical geometry (the slice itself stays rigid — one shared delta).
    const fourChain = growFromAtom(chain, "atom_003", 0);
    const fourMolecule = selectedMolecule(fourChain);
    const midSlice = {
      objectId: fourMolecule.id,
      kind: "parts" as const,
      atomIds: ["atom_002", "atom_003"] as const,
      bondIds: ["bond_002"] as const
    };
    const rawDelta = { x: 7.3, y: -4.1 };
    const snappedDelta = snapNativeMoleculePartDragDelta(fourMolecule, midSlice, rawDelta);
    expect(snappedDelta).not.toEqual(rawDelta);
    const gridDistance = (fromAtom: { x: number; y: number }, toAtom: { x: number; y: number }) => {
      const angle = Math.atan2(toAtom.y - fromAtom.y, toAtom.x - fromAtom.x) * 180 / Math.PI;
      const offGrid = ((angle % 30) + 30) % 30;
      return Math.min(offGrid, 30 - offGrid);
    };
    const slicedB = { x: moleculeAtom(fourMolecule, "atom_002").x + snappedDelta.x, y: moleculeAtom(fourMolecule, "atom_002").y + snappedDelta.y };
    const slicedC = { x: moleculeAtom(fourMolecule, "atom_003").x + snappedDelta.x, y: moleculeAtom(fourMolecule, "atom_003").y + snappedDelta.y };
    const boundaryGridDistances = [
      gridDistance(moleculeAtom(fourMolecule, "atom_001"), slicedB),
      gridDistance(moleculeAtom(fourMolecule, "atom_004"), slicedC)
    ];
    expect(Math.min(...boundaryGridDistances)).toBeCloseTo(0, 6);
  });

  it("snaps part rotations onto canonical directions", () => {
    // Junction-pivoted fragment: the rotating bond clicks onto the 30° grid.
    const chain = growFromAtom(
      insertNativeSingleBondMolecule(createPhase4Document("Rotate Snap"), { x: 200, y: 220 }),
      "atom_002",
      -60
    );
    const molecule = selectedMolecule(chain);
    const junction = moleculeAtom(molecule, "atom_002");
    const swinging = moleculeAtom(molecule, "atom_003");
    const referenceAngle = Math.atan2(swinging.y - junction.y, swinging.x - junction.x) * 180 / Math.PI;
    const fragment = { objectId: molecule.id, kind: "bond" as const, bondId: "bond_002" };
    const canonicalTarget = Math.round((referenceAngle + 40) / 30) * 30;
    const shortOfCanonical = canonicalTarget - referenceAngle - 2;
    expect(snapNativeMoleculePartRotationDegrees(molecule, fragment, shortOfCanonical))
      .toBeCloseTo(canonicalTarget - referenceAngle, 6);
    // Far from any canonical direction: unchanged (grid points sit 30° apart, 15 - 2 = 13° away).
    const betweenCanonicals = canonicalTarget - referenceAngle - 13;
    expect(snapNativeMoleculePartRotationDegrees(molecule, fragment, betweenCanonicals)).toBe(betweenCanonicals);
    expect(snapNativeMoleculePartRotationDegrees(molecule, fragment, 22, true)).toBe(15);

    // Center-pivoted selection (a ring bond) clicks at 15° steps.
    const ring = insertNativeTemplateMolecule(createPhase4Document("Rotate Snap Ring"), { x: 300, y: 300 }, "cyclohexane");
    const ringMolecule = selectedMolecule(ring);
    const ringBond = { objectId: ringMolecule.id, kind: "bond" as const, bondId: ringMolecule.bonds[0].id };
    expect(snapNativeMoleculePartRotationDegrees(ringMolecule, ringBond, 13.8)).toBe(15);
    expect(snapNativeMoleculePartRotationDegrees(ringMolecule, ringBond, 22)).toBe(22);
    expect(snapNativeMoleculePartRotationDegrees(ringMolecule, ringBond, -44)).toBe(-45);
    expect(snapNativeMoleculePartRotationDegrees(ringMolecule, ringBond, 22, true)).toBe(15);
  });

  it("keeps the bbox-center pivot for part rotations with zero or multiple junctions", () => {
    // Whole-molecule part selection: no unselected remainder, no junction — center pivot.
    const seed = insertNativeSingleBondMolecule(createPhase4Document("Pivot Fallbacks"), { x: 200, y: 220 });
    const seedMolecule = selectedMolecule(seed);
    expect(nativeMoleculePartRotationPivot(seedMolecule, {
      objectId: seedMolecule.id,
      kind: "parts",
      atomIds: seedMolecule.atoms.map((atom) => atom.id),
      bondIds: seedMolecule.bonds.map((bond) => bond.id)
    })).toBeUndefined();

    // A ring bond touches the rest of the ring through BOTH its atoms — two junctions, so a
    // rigid swing must distort something either way; the pivot stays the selection center.
    const ring = insertNativeTemplateMolecule(createPhase4Document("Pivot Ring"), { x: 300, y: 300 }, "cyclohexane");
    const ringMolecule = selectedMolecule(ring);
    expect(nativeMoleculePartRotationPivot(ringMolecule, {
      objectId: ringMolecule.id,
      kind: "bond",
      bondId: ringMolecule.bonds[0].id
    })).toBeUndefined();

    // A terminal fragment with one junction pivots exactly on its own junction atom (the
    // selected atom the boundary bond touches), so the attachment bond never moves.
    const chain = growFromAtom(
      insertNativeSingleBondMolecule(createPhase4Document("Pivot Chain"), { x: 200, y: 220 }),
      "atom_002",
      -60
    );
    const chainMolecule = selectedMolecule(chain);
    const junction = moleculeAtom(chainMolecule, "atom_002");
    expect(nativeMoleculePartRotationPivot(chainMolecule, {
      objectId: chainMolecule.id,
      kind: "bond",
      bondId: "bond_002"
    })).toEqual({ x: junction.x, y: junction.y });
  });

  it("stretches a selected native molecule independently on X and Y without changing bonds", () => {
    const document = growFromAtom(
      insertNativeSingleBondMolecule(createPhase4Document("Stretch Molecule Fixture"), { x: 200, y: 220 }),
      "atom_002",
      -60
    );
    const molecule = selectedMolecule(document);
    const center = {
      x: molecule.x + molecule.width / 2,
      y: molecule.y + molecule.height / 2
    };
    const stretched = resizeNativeMoleculeObject(document, molecule.id, { x: 1.75, y: 0.6 });
    const stretchedMolecule = selectedMolecule(stretched);

    expect(stretchedMolecule.bonds).toEqual(molecule.bonds);
    expect(stretchedMolecule.structure).toBe(molecule.structure);
    expect(nativeMoleculeTransformState(stretchedMolecule)).toEqual({
      scaleX: 1.75,
      scaleY: 0.6,
      rotationDegrees: 0
    });
    molecule.atoms.forEach((atom, index) => {
      const stretchedAtom = stretchedMolecule.atoms[index];
      expect(stretchedAtom?.x).toBeCloseTo(center.x + (atom.x - center.x) * 1.75, 3);
      expect(stretchedAtom?.y).toBeCloseTo(center.y + (atom.y - center.y) * 0.6, 3);
    });
  });

  it("cleans up a stretched native carbon chain to 120-degree 2D geometry", () => {
    const document = growFromAtom(
      insertNativeSingleBondMolecule(createPhase4Document("Cleanup Chain Fixture"), { x: 200, y: 220 }),
      "atom_002",
      -60
    );
    const molecule = selectedMolecule(document);
    const stretched = resizeNativeMoleculeObject(document, molecule.id, { x: 2.2, y: 0.35 });
    const stretchedMolecule = selectedMolecule(stretched);
    const cleaned = cleanUpSelectedNativeMolecule2d(stretched);
    const cleanedMolecule = selectedMolecule(cleaned);

    expect(cleanedMolecule.id).toBe(molecule.id);
    expect(cleanedMolecule.atoms.map((atom) => atom.id)).toEqual(stretchedMolecule.atoms.map((atom) => atom.id));
    expect(cleanedMolecule.bonds).toEqual(stretchedMolecule.bonds);
    expect(cleanedMolecule.structure).toBe(stretchedMolecule.structure);
    expect(cleanedMolecule.chemistry).toEqual(stretchedMolecule.chemistry);
    expect(cleaned.selection.objectIds).toEqual([molecule.id]);
    expect(nativeMoleculeTransformState(cleanedMolecule)).toEqual({
      scaleX: 1,
      scaleY: 1,
      rotationDegrees: 0
    });
    cleanedMolecule.bonds.forEach((bond) => {
      expect(moleculeBondLength(cleanedMolecule, bond.id)).toBeCloseTo(nativeDrawingStyleFromObjectStyle(stretchedMolecule.style).bondLengthPx, 2);
    });
    expect(moleculeAngleDegrees(cleanedMolecule, "atom_001", "atom_002", "atom_003")).toBeCloseTo(120, 2);
  });

  it("cleans up every selected native molecule instead of only the first selected structure", () => {
    let document = growFromAtom(
      insertNativeSingleBondMolecule(createPhase4Document("Cleanup Multi-Selection Fixture"), { x: 200, y: 220 }),
      "atom_002",
      -60
    );
    const firstMoleculeId = selectedMolecule(document).id;

    document = growFromAtom(
      insertNativeSingleBondMolecule(document, { x: 360, y: 320 }),
      "atom_002",
      60
    );
    const secondMoleculeId = selectedMolecule(document).id;

    const distorted = applyPatches(
      resizeNativeMoleculeObject(
        resizeNativeMoleculeObject(document, firstMoleculeId, { x: 2.4, y: 0.35 }),
        secondMoleculeId,
        { x: 0.45, y: 2.2 }
      ),
      [{ op: "setSelection", pageId: document.pages[0].id, objectIds: [firstMoleculeId, secondMoleculeId] }]
    );
    const cleaned = cleanUpSelectedNativeMolecule2d(distorted);
    const firstCleaned = moleculeById(cleaned, firstMoleculeId);
    const secondCleaned = moleculeById(cleaned, secondMoleculeId);

    expect(cleaned.selection.objectIds).toEqual([firstMoleculeId, secondMoleculeId]);
    [firstCleaned, secondCleaned].forEach((molecule) => {
      expect(nativeMoleculeTransformState(molecule)).toEqual({
        scaleX: 1,
        scaleY: 1,
        rotationDegrees: 0
      });
      molecule.bonds.forEach((bond) => {
        expect(moleculeBondLength(molecule, bond.id)).toBeCloseTo(nativeDrawingStyleFromObjectStyle(moleculeById(distorted, molecule.id).style).bondLengthPx, 2);
      });
      expect(moleculeAngleDegrees(molecule, "atom_001", "atom_002", "atom_003")).toBeCloseTo(120, 2);
    });
  });

  it("cleans up a selected fragment owner even when object selection is empty", () => {
    const document = growFromAtom(
      insertNativeSingleBondMolecule(createPhase4Document("Cleanup Fragment Fixture"), { x: 200, y: 220 }),
      "atom_002",
      -60
    );
    const molecule = selectedMolecule(document);
    const distorted = applyPatches(
      resizeNativeMoleculeObject(document, molecule.id, { x: 2.1, y: 0.4 }),
      [{ op: "setSelection", pageId: document.pages[0].id, objectIds: [] }]
    );
    const cleaned = cleanUpNativeMolecules2d(distorted, [molecule.id]);
    const cleanedMolecule = moleculeById(cleaned, molecule.id);

    expect(cleaned.selection.objectIds).toEqual([]);
    expect(nativeMoleculeTransformState(cleanedMolecule)).toEqual({
      scaleX: 1,
      scaleY: 1,
      rotationDegrees: 0
    });
    cleanedMolecule.bonds.forEach((bond) => {
      expect(moleculeBondLength(cleanedMolecule, bond.id)).toBeCloseTo(nativeDrawingStyleFromObjectStyle(moleculeById(distorted, molecule.id).style).bondLengthPx, 2);
    });
  });

  it("cleanup strips perspective depth weights left by a 3D flatten", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Cleanup Depth Weights"), { x: 200, y: 220 });
    const molecule = selectedMolecule(document);
    const weighted = applyPatches(document, [{
      op: "updateObject",
      objectId: molecule.id,
      changes: {
        bonds: molecule.bonds.map((bond) => ({
          ...bond,
          display: { ...(bond.display ?? {}), depthWeight: 0.9 }
        }))
      }
    }]);
    const cleaned = cleanUpNativeMolecules2d(weighted, [molecule.id]);
    const cleanedMolecule = moleculeById(cleaned, molecule.id);

    expect(cleanedMolecule.bonds.every((bond) => bond.display?.depthWeight === undefined)).toBe(true);
  });

  it("2D cleanup's polygon pass idealises to the molecule style's bond length — the same standard as the engine route", () => {
    const inserted = insertNativeTemplateMolecule(createPhase4Document("Style Length"), { x: 300, y: 300 }, "cyclohexane");
    const molecule = selectedMolecule(inserted);
    // A style whose bond is half again as long as the default: cleanup used to ignore it and
    // idealise every polygon-pass molecule to the default length regardless.
    const styled = applyPatches(inserted, [{
      op: "updateObject",
      objectId: molecule.id,
      changes: { style: { ...molecule.style, bondLengthPx: 33 } }
    }]);
    const cleaned = cleanUpNativeMolecules2d(styled, [molecule.id]);
    const cleanedMolecule = moleculeById(cleaned, molecule.id);
    cleanedMolecule.bonds.forEach((bond) => expect(moleculeBondLength(cleanedMolecule, bond.id)).toBeCloseTo(33, 0));
  });

  describe("fused-ring cleanup contract (2D preserves, engine re-layout rebuilds)", () => {
    function fusedDistortedFixture() {
      let document = insertNativeTemplateMolecule(
        createPhase4Document("Fused Cleanup Fixture"),
        { x: 300, y: 300 },
        "cyclohexane"
      );
      let molecule = selectedMolecule(document);
      const fuseBondId = molecule.bonds[0]?.id ?? "bond_001";
      document = applyNativeTemplateToolAtTarget(
        document,
        moleculeBondTarget(molecule, fuseBondId),
        moleculeBondMidpoint(molecule, fuseBondId),
        "benzene"
      );
      molecule = selectedMolecule(document);
      // A lopsided resize is the "complex structure got worse over time" starting point.
      document = resizeNativeMoleculeObject(document, molecule.id, { x: 1.7, y: 0.55 });
      molecule = selectedMolecule(document);
      return { document, molecule };
    }

    it("2D cleanup preserves a fused-ring system exactly as drawn (the shearing relaxer is gone)", () => {
      const { document, molecule } = fusedDistortedFixture();
      expect(moleculeHasFusedRingSystem(molecule)).toBe(true);

      const cleaned = cleanUpNativeMolecules2d(document, [molecule.id]);
      const cleanedMolecule = moleculeById(cleaned, molecule.id);
      cleanedMolecule.bonds.forEach((bond) => {
        expect(moleculeBondLength(cleanedMolecule, bond.id)).toBeCloseTo(moleculeBondLength(molecule, bond.id), 4);
      });
    }, 30_000);

    it("engine re-layout rebuilds the fused system with uniform bonds at the drawing's own scale", () => {
      const { document, molecule } = fusedDistortedFixture();
      const currentLengths = molecule.bonds.map((bond) => moleculeBondLength(molecule, bond.id));
      const currentMean = currentLengths.reduce((sum, value) => sum + value, 0) / currentLengths.length;

      const relaid = applyNativeMoleculeEngineRelayout(document, molecule.id, relayoutMolfile2D);
      const relaidMolecule = moleculeById(relaid, molecule.id);

      const lengths = relaidMolecule.bonds.map((bond) => moleculeBondLength(relaidMolecule, bond.id));
      const mean = lengths.reduce((sum, value) => sum + value, 0) / lengths.length;
      // Uniform geometry, scaled to what the user had (mean bond length preserved).
      expect(mean).toBeCloseTo(currentMean, 1);
      lengths.forEach((length) => expect(Math.abs(length - mean) / mean).toBeLessThan(0.05));
      expectUsableNativeMoleculeGraph(relaidMolecule, "engine relayout", {
        minimumAtomDistancePx: mean * 0.5
      });
    }, 30_000);

    /** A tetrakis(2-methylimidazole)zinc complex as a user drew it: four imidazole rings on
     *  dative (dashed) bonds to one Zn. Four separate rings joined through the metal give the
     *  component a cyclomatic number of 4, so the polygon+tree pass declines it; before the
     *  engine route existed, 2D cleanup did nothing at all on drawings like this. */
    function zincTetrakisImidazoleFixture(): { document: ChemDraftDocument; molecule: MoleculeObject } {
      const atomRows: ReadonlyArray<readonly [string, string, number, number]> = [
        ["atom_003", "C", 194.3, 84.3], ["atom_004", "N", 201.5, 105.1], ["atom_005", "C", 184.0, 118.4],
        ["atom_006", "N", 166.0, 105.8], ["atom_007", "C", 172.3, 84.8], ["atom_008", "Zn", 237.9, 126.0],
        ["atom_009", "N", 256.9, 115.0], ["atom_010", "C", 259.2, 93.2], ["atom_011", "C", 280.8, 88.6],
        ["atom_012", "N", 291.8, 107.6], ["atom_013", "C", 277.0, 124.0], ["atom_014", "N", 163.5, 188.8],
        ["atom_015", "N", 280.8, 195.9], ["atom_016", "C", 165.1, 210.7], ["atom_017", "C", 144.7, 219.0],
        ["atom_018", "N", 130.5, 202.2], ["atom_019", "C", 142.1, 183.5], ["atom_020", "C", 302.8, 197.6],
        ["atom_021", "N", 308.0, 219.0], ["atom_022", "C", 289.2, 230.5], ["atom_023", "C", 272.5, 216.2],
        ["atom_024", "C", 184.5, 140.4], ["atom_025", "C", 133.8, 163.1], ["atom_026", "C", 317.0, 180.8],
        ["atom_027", "C", 281.6, 145.5]
      ];
      const bondRows: ReadonlyArray<readonly [string, string, string, "single" | "double", boolean]> = [
        ["bond_001", "atom_003", "atom_004", "single", false], ["bond_002", "atom_004", "atom_005", "single", false],
        ["bond_003", "atom_005", "atom_006", "double", false], ["bond_004", "atom_006", "atom_007", "single", false],
        ["bond_005", "atom_007", "atom_003", "double", false], ["bond_006", "atom_004", "atom_008", "single", true],
        ["bond_007", "atom_008", "atom_009", "single", true], ["bond_008", "atom_009", "atom_010", "single", false],
        ["bond_009", "atom_010", "atom_011", "double", false], ["bond_010", "atom_011", "atom_012", "single", false],
        ["bond_011", "atom_012", "atom_013", "double", false], ["bond_012", "atom_013", "atom_009", "single", false],
        ["bond_013", "atom_008", "atom_014", "single", true], ["bond_014", "atom_008", "atom_015", "single", true],
        ["bond_015", "atom_014", "atom_016", "single", false], ["bond_016", "atom_016", "atom_017", "double", false],
        ["bond_017", "atom_017", "atom_018", "single", false], ["bond_018", "atom_018", "atom_019", "double", false],
        ["bond_019", "atom_019", "atom_014", "single", false], ["bond_020", "atom_015", "atom_020", "single", false],
        ["bond_021", "atom_020", "atom_021", "double", false], ["bond_022", "atom_021", "atom_022", "single", false],
        ["bond_023", "atom_022", "atom_023", "double", false], ["bond_024", "atom_023", "atom_015", "single", false],
        ["bond_025", "atom_005", "atom_024", "single", false], ["bond_026", "atom_019", "atom_025", "single", false],
        ["bond_027", "atom_020", "atom_026", "single", false], ["bond_028", "atom_013", "atom_027", "single", false]
      ];
      const molecule: MoleculeObject = {
        id: "mol_zinc_imidazoles",
        type: "molecule",
        x: 130,
        y: 84,
        width: 190,
        height: 150,
        rotation: 0,
        style: { fillColor: "none" },
        structureFormat: "smiles",
        structure: "C=1N(C(=NC1)C)[Zn](N1C=CN=C1C)(N1C=CN=C1C)N1C(=NC=C1)C",
        atoms: atomRows.map(([id, element, x, y]) => ({ id, element, x, y, formalCharge: 0 })),
        bonds: bondRows.map(([id, fromAtomId, toAtomId, order, dashed]) => ({
          id, fromAtomId, toAtomId, order, ...(dashed ? { display: { bondStyle: "dashed" as const } } : {})
        })),
        superatoms: [],
        rGroups: []
      };
      const base = createPhase4Document("Zinc Cluster");
      const document = applyPatches(base, [
        { op: "addObject", pageId: base.pages[0].id, object: molecule },
        { op: "setSelection", pageId: base.pages[0].id, objectIds: [molecule.id] }
      ]);
      return { document, molecule: moleculeById(document, molecule.id) };
    }

    /**
     * A dative-bridged polymer, in miniature: three 1,3,5-tris(ethynylthio)benzene dendrons, each
     * with three arms reaching a bond and a half out, joined tip-to-tip by gold. Removing the
     * metals leaves THREE separate fragments with nothing covalent between them — the shape the
     * chemist drew lives entirely in where those fragments sit.
     */
    function goldBridgedPolymerFixture(): { document: ChemDraftDocument; molecule: MoleculeObject } {
      const L = 28;
      const atoms: MoleculeAtom[] = [];
      const bonds: MoleculeBond[] = [];
      const atomId = () => `atom_${String(atoms.length + 1).padStart(3, "0")}`;
      const bondId = () => `bond_${String(bonds.length + 1).padStart(3, "0")}`;
      const addAtom = (element: string, x: number, y: number): string => {
        const id = atomId();
        atoms.push({ id, element, x: Number(x.toFixed(3)), y: Number(y.toFixed(3)), formalCharge: 0 });
        return id;
      };
      const addBond = (from: string, to: string, order: "single" | "double" | "triple", dashed = false) => {
        bonds.push({
          id: bondId(),
          fromAtomId: from,
          toAtomId: to,
          order,
          ...(dashed ? { display: { bondStyle: "dashed" as const } } : {})
        });
      };

      /** One dendron: a benzene ring with three -C#C-S arms, at the given ring angles. */
      const addDendron = (centerX: number, centerY: number, armAngles: readonly number[]): string[] => {
        const ring = [0, 1, 2, 3, 4, 5].map((step) => {
          const angle = (armAngles[0] + step * 60) * Math.PI / 180;
          return addAtom("C", centerX + L * Math.cos(angle), centerY + L * Math.sin(angle));
        });
        ring.forEach((id, index) => addBond(id, ring[(index + 1) % 6], index % 2 === 0 ? "double" : "single"));
        return armAngles.map((armAngle) => {
          const angle = armAngle * Math.PI / 180;
          const step = (multiple: number) => ({
            x: centerX + (L + multiple * L) * Math.cos(angle),
            y: centerY + (L + multiple * L) * Math.sin(angle)
          });
          const ringAtom = ring[Math.round(((armAngle - armAngles[0]) % 360 + 360) % 360 / 60) % 6];
          const first = addAtom("C", step(1).x, step(1).y);
          const second = addAtom("C", step(2).x, step(2).y);
          const sulfur = addAtom("S", step(3).x, step(3).y);
          addBond(ringAtom, first, "single");
          addBond(first, second, "triple");
          addBond(second, sulfur, "single");
          return sulfur;
        });
      };

      // Three dendrons, each arm tip 2L from the tip it faces, with a gold atom in between.
      const armReach = 4 * L;
      const centreGap = 2 * armReach + 2 * L;
      const first = { x: 240, y: 260 };
      const second = { x: first.x + centreGap, y: first.y };
      const third = {
        x: first.x + centreGap * Math.cos(120 * Math.PI / 180),
        y: first.y + centreGap * Math.sin(120 * Math.PI / 180)
      };
      const firstArms = addDendron(first.x, first.y, [0, 120, 240]);
      const secondArms = addDendron(second.x, second.y, [180, 300, 60]);
      const thirdArms = addDendron(third.x, third.y, [300, 60, 180]);

      const bridge = (donorA: string, donorB: string) => {
        const a = atoms.find((atom) => atom.id === donorA)!;
        const b = atoms.find((atom) => atom.id === donorB)!;
        const gold = addAtom("Au", (a.x + b.x) / 2, (a.y + b.y) / 2);
        addBond(gold, donorA, "single", true);
        addBond(gold, donorB, "single", true);
      };
      bridge(firstArms[0], secondArms[0]);
      bridge(firstArms[1], thirdArms[0]);

      const xs = atoms.map((atom) => atom.x);
      const ys = atoms.map((atom) => atom.y);
      const molecule: MoleculeObject = {
        id: "mol_gold_polymer",
        type: "molecule",
        x: Math.min(...xs),
        y: Math.min(...ys),
        width: Math.max(...xs) - Math.min(...xs),
        height: Math.max(...ys) - Math.min(...ys),
        rotation: 0,
        style: { fillColor: "none" },
        structureFormat: "smiles",
        structure: "SC#Cc1cc(C#CS)cc(C#CS)c1",
        atoms,
        bonds,
        superatoms: [],
        rGroups: []
      };
      const base = createPhase4Document("Gold Polymer");
      const document = applyPatches(base, [
        { op: "addObject", pageId: base.pages[0].id, object: molecule },
        { op: "setSelection", pageId: base.pages[0].id, objectIds: [molecule.id] }
      ]);
      return { document, molecule: moleculeById(document, molecule.id) };
    }

      it("names the metals no force field here can place in 3D", () => {
      const { molecule } = goldBridgedPolymerFixture();
      expect(nativeMoleculeUnmodeledMetalElements(molecule)).toEqual(["Au"]);

      // An ordinary organic has nothing to flag.
      const organic = insertNativeTemplateMolecule(
        createPhase4Document("Organic"),
        { x: 300, y: 300 },
        "cyclohexane"
      );
      expect(nativeMoleculeUnmodeledMetalElements(selectedMolecule(organic))).toEqual([]);

      // Every metal is named once, in order, however many atoms carry it.
      const twoMetals: MoleculeObject = {
        ...molecule,
        atoms: [
          ...molecule.atoms,
          { id: "atom_zn1", element: "Zn", x: 10, y: 10, formalCharge: 0 },
          { id: "atom_zn2", element: "Zn", x: 20, y: 10, formalCharge: 0 }
        ]
      };
      expect(nativeMoleculeUnmodeledMetalElements(twoMetals)).toEqual(["Au", "Zn"]);

      expect(formatElementList([])).toBe("");
      expect(formatElementList(["Au"])).toBe("Au");
      expect(formatElementList(["Zn", "Au"])).toBe("Zn and Au");
      expect(formatElementList(["Fe", "Zn", "Au"])).toBe("Fe, Zn and Au");
    });

    it("reads a bonded typed Ac, Pr or Ts as the group, not the metal; a lone typed Ac and an Ac from a file stay metals", () => {
      // The bond tool's ethane, a third atom grown from atom_002, and `label` typed on it through the
      // Text tool's commit (`commitNativeAtomLabelTarget`, literal).
      const typedOn = (document: ChemDraftDocument, atomId: string, label: string) => {
        const molecule = selectedMolecule(document);
        const result = commitNativeAtomLabelTarget(document, { kind: "atom", objectId: molecule.id, atomId, distanceToPointer: 0 }, label, { literal: true });
        expect(result.refusal, `typing ${label}`).toBeUndefined();
        const typed = normalizeCommittedDocument(result.document);
        expect(selectedMolecule(typed).atoms.find(atom => atom.id === atomId)).toMatchObject({ element: label, labelLiteral: true });
        return typed;
      };
      const ethane = normalizeCommittedDocument(insertNativeSingleBondMolecule(createPhase4Document("Groups"), { x: 300, y: 300 }));
      const end = selectedMolecule(ethane).atoms.find(atom => atom.id === "atom_002")!;
      const grown = normalizeCommittedDocument(nativeSingleBondToolAtPoint(
        selectDocumentObject(ethane, selectedMolecule(ethane).id), { x: end.x, y: end.y }).document);
      const third = selectedMolecule(grown).atoms.find(atom => atom.id !== "atom_001" && atom.id !== "atom_002")!.id;
      for (const label of ["Ac", "Pr", "Ts"]) {
        // Terminal: the group expands (acetyl, propyl, tosyl).
        const typed = selectedMolecule(typedOn(grown, third, label));
        expect(workflowCore.expandNativeMoleculeLabelGroups(typed).expansions.map(({ atomId }) => atomId)).toEqual([third]);
        expect(nativeMoleculeUnmodeledMetalElements(typed), label).toEqual([]);
        // Its bond made double, it no longer fits the group: a flagged placeholder, still never the metal.
        const overfilled: MoleculeObject = { ...typed, bonds: typed.bonds.map(bond =>
          bond.fromAtomId === third || bond.toAtomId === third ? { ...bond, order: "double" as const } : bond) };
        expect(workflowCore.expandNativeMoleculeLabelGroups(overfilled).placeholderAtoms.has(third)).toBe(true);
        expect(nativeMoleculeUnmodeledMetalElements(overfilled), `${label} on a double bond`).toEqual([]);
      }

      // The same letters from a structure file (no labelLiteral) are the element, bonded or not.
      const fromFile = (atomLines: string[], bondLines: string[]) => selectedMolecule(insertNativeMolfileMolecule(createPhase4Document("File"), { x: 300, y: 300 }, [
        "", "  ChemDraft", "",
        `${String(atomLines.length).padStart(3)}${String(bondLines.length).padStart(3)}  0  0  0  0  0  0  0  0999 V2000`,
        ...atomLines, ...bondLines, "M  END"
      ].join("\n"), "molfile-v2000"));
      const atomLine = (x: number, symbol: string) => `${x.toFixed(4).padStart(10)}${(0).toFixed(4).padStart(10)}${(0).toFixed(4).padStart(10)} ${symbol.padEnd(3)} 0  0  0  0  0  0  0  0  0  0  0  0`;
      const ethylActinium = fromFile([atomLine(0, "C"), atomLine(1.5, "C"), atomLine(3, "Ac")], ["  1  2  1  0", "  2  3  1  0"]);
      expect(ethylActinium.atoms.map(atom => [atom.element, atom.labelLiteral === true])).toEqual([["C", false], ["C", false], ["Ac", false]]);
      expect(nativeMoleculeUnmodeledMetalElements(ethylActinium)).toEqual(["Ac"]);
      for (const symbol of ["Pr", "Ts"]) {
        expect(nativeMoleculeUnmodeledMetalElements(fromFile([atomLine(0, "C"), atomLine(1.5, "C"), atomLine(3, symbol)], ["  1  2  1  0", "  2  3  1  0"]))).toEqual([symbol]);
      }

      // A lone typed Ac (no bond, no group marker) is the element: ethane from a file with a separate Ac, typed.
      const loneDocument = insertNativeMolfileMolecule(createPhase4Document("Lone"), { x: 300, y: 300 }, [
        "", "  ChemDraft", "", "  3  1  0  0  0  0  0  0  0  0999 V2000",
        atomLine(0, "C"), atomLine(1.5, "C"), atomLine(4, "C"), "  1  2  1  0", "M  END"
      ].join("\n"), "molfile-v2000");
      const loneId = selectedMolecule(loneDocument).atoms[2]!.id;
      const lone = selectedMolecule(typedOn(loneDocument, loneId, "Ac"));
      expect(nativeMoleculeUnmodeledMetalElements(lone)).toEqual(["Ac"]);
    });

  // Heavy fused-ring cleanup regression can exceed Vitest's default on busy CI hosts.
  it("keeps a dative-bridged polymer's dendrons where they were drawn instead of packing them together", () => {
      // The engine is handed the ligand skeleton with the metals taken out. For a polymer that is
      // several disconnected fragments, and the engine packs them however it likes — so recentring
      // the whole engine layout on one drawn centroid kept the engine's packing, and the folding
      // pass then curled every arm inward chasing each metal's two donors. Each fragment is placed
      // on its own drawn position instead.
      const { document, molecule } = goldBridgedPolymerFixture();
      const dendronIds = [0, 1, 2].map((index) =>
        molecule.atoms.slice(index * 15, index * 15 + 15).map((atom) => atom.id)
      );
      const centroid = (target: MoleculeObject, ids: readonly string[]) => {
        const members = target.atoms.filter((atom) => ids.includes(atom.id));
        return {
          x: members.reduce((sum, atom) => sum + atom.x, 0) / members.length,
          y: members.reduce((sum, atom) => sum + atom.y, 0) / members.length
        };
      };
      const dendronGaps = (target: MoleculeObject) => [[0, 1], [0, 2], [1, 2]].map(([a, b]) => {
        const first = centroid(target, dendronIds[a]);
        const second = centroid(target, dendronIds[b]);
        return Math.hypot(first.x - second.x, first.y - second.y);
      });

      const relaid = applyNativeMoleculeEngineRelayout(document, molecule.id, relayoutMolfile2D);
      const relaidMolecule = moleculeById(relaid, molecule.id);

      const covalent = relaidMolecule.bonds.filter((bond) => bond.display?.bondStyle !== "dashed");
      const meanBondLength = covalent
        .map((bond) => moleculeBondLength(relaidMolecule, bond.id))
        .reduce((sum, value) => sum + value, 0) / covalent.length;

      // Each pair of dendrons stays about as far apart as it was drawn.
      const drawnGaps = dendronGaps(molecule);
      const crossings = (target: MoleculeObject): number => {
        const byId = new Map(target.atoms.map((atom) => [atom.id, atom]));
        const side = (p: { x: number; y: number }, q: { x: number; y: number }, r: { x: number; y: number }) =>
          (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
        let total = 0;
        target.bonds.forEach((first, index) => {
          target.bonds.slice(index + 1).forEach((second) => {
            if ([first.fromAtomId, first.toAtomId].some((id) => id === second.fromAtomId || id === second.toAtomId)) {
              return;
            }
            const a1 = byId.get(first.fromAtomId);
            const a2 = byId.get(first.toAtomId);
            const b1 = byId.get(second.fromAtomId);
            const b2 = byId.get(second.toAtomId);
            if (!a1 || !a2 || !b1 || !b2) {
              return;
            }
            const d1 = side(b1, b2, a1);
            const d2 = side(b1, b2, a2);
            const d3 = side(a1, a2, b1);
            const d4 = side(a1, a2, b2);
            if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
              total += 1;
            }
          });
        });
        return total;
      };

      // No bond crosses another: the drawing came in clean and stays clean. Without per-fragment
      // placement the engine's packing put two dendrons on top of each other (their centres 76 px
      // apart instead of 280) and two bonds crossed.
      expect(crossings(molecule)).toBe(0);
      expect(crossings(relaidMolecule)).toBe(0);

      // The two dendrons a gold atom holds by BOTH its donors keep the separation they were drawn
      // with. (The third dendron hangs off a single donor, so the monodentate pass is free to swing
      // it to another slot around its metal — that is its job, and it keeps the structure legible.)
      expect(dendronGaps(relaidMolecule)[0]).toBeGreaterThan(drawnGaps[0] * 0.8);

      // Every dative link comes out the same length — the reported drawing had gold sitting 22 px
      // from one pair of sulfurs and 52 px from another, at a 22 px bond length.
      const dativeLengths = relaidMolecule.bonds
        .filter((bond) => bond.display?.bondStyle === "dashed")
        .map((bond) => moleculeBondLength(relaidMolecule, bond.id));
      dativeLengths.forEach((length) => {
        expect(length / meanBondLength).toBeGreaterThan(0.85);
        expect(length / meanBondLength).toBeLessThan(1.15);
      });

      // And every donor is bent, not pointing its metal straight out along its own bond. A
      // coordinated sulfur keeps two lone pairs; 180 degrees is the shape nothing has.
      const donorAngles = relaidMolecule.bonds
        .filter((bond) => bond.display?.bondStyle === "dashed")
        .map((bond) => {
          const metalId = [bond.fromAtomId, bond.toAtomId]
            .find((id) => relaidMolecule.atoms.find((atom) => atom.id === id)?.element === "Au")!;
          const donorId = bond.fromAtomId === metalId ? bond.toAtomId : bond.fromAtomId;
          const donor = relaidMolecule.atoms.find((atom) => atom.id === donorId)!;
          const metal = relaidMolecule.atoms.find((atom) => atom.id === metalId)!;
          const neighborId = relaidMolecule.bonds
            .filter((candidate) => candidate.display?.bondStyle !== "dashed")
            .map((candidate) => candidate.fromAtomId === donorId ? candidate.toAtomId
              : candidate.toAtomId === donorId ? candidate.fromAtomId : undefined)
            .find((id): id is string => id !== undefined)!;
          const neighbor = relaidMolecule.atoms.find((atom) => atom.id === neighborId)!;
          const toNeighbor = Math.atan2(neighbor.y - donor.y, neighbor.x - donor.x);
          const toMetal = Math.atan2(metal.y - donor.y, metal.x - donor.x);
          return Math.abs(((toNeighbor - toMetal) * 180 / Math.PI + 540) % 360 - 180);
        });
      donorAngles.forEach((angle) => expect(angle).toBeLessThan(150));

      // And nothing collides: no two unbonded atoms inside half a bond length.
      const bonded = new Set(relaidMolecule.bonds.map((bond) => [bond.fromAtomId, bond.toAtomId].sort().join("|")));
      relaidMolecule.atoms.forEach((atom, index) => {
        relaidMolecule.atoms.slice(index + 1).forEach((other) => {
          if (bonded.has([atom.id, other.id].sort().join("|"))) {
            return;
          }
          expect(Math.hypot(atom.x - other.x, atom.y - other.y), `${atom.id}/${other.id}`)
            .toBeGreaterThan(meanBondLength * 0.5);
        });
      });

      // Running it again changes nothing: a polymer is a fixed point like a chelate, so repeated
      // cleanups do not walk it across the page.
      const twice = moleculeById(
        applyNativeMoleculeEngineRelayout(relaid, molecule.id, relayoutMolfile2D),
        molecule.id
      );
      // A bridged structure settles on the second pass and then stops: the first pass moves the
      // fragments into line, the second finds a few pixels left in it, and the third changes
      // nothing at all. (A chelate is a fixed point from the first pass — see the test below.)
      const secondRunShift = Math.max(...twice.atoms.map((atom, index) =>
        Math.hypot(atom.x - relaidMolecule.atoms[index].x, atom.y - relaidMolecule.atoms[index].y)));
      expect(secondRunShift).toBeLessThan(meanBondLength / 2);

      const thrice = moleculeById(
        applyNativeMoleculeEngineRelayout(
          applyNativeMoleculeEngineRelayout(relaid, molecule.id, relayoutMolfile2D),
          molecule.id,
          relayoutMolfile2D
        ),
        molecule.id
      );
      const thirdRunShift = Math.max(...thrice.atoms.map((atom, index) =>
        Math.hypot(atom.x - twice.atoms[index].x, atom.y - twice.atoms[index].y)));
      expect(thirdRunShift).toBeLessThan(1);
    }, 30_000);

    it("engine re-layout of a zinc coordination complex: clean ligands around a centred metal, dative bonds kept", () => {
      const { document, molecule } = zincTetrakisImidazoleFixture();
      // Four rings joined through the metal: the polygon+tree pass declines this (cleanup routes it
      // to the engine), and the routing predicate must say so.
      expect(moleculeHasFusedRingSystem(molecule)).toBe(true);
      expect(cleanUpNativeMolecules2d(document, [molecule.id])).toBe(document);

      const relaid = applyNativeMoleculeEngineRelayout(document, molecule.id, relayoutMolfile2D);
      const relaidMolecule = moleculeById(relaid, molecule.id);
      const isDative = (bond: MoleculeBond) => bond.display?.bondStyle === "dashed";

      // The four dative bonds survive on their endpoints; nothing else gained or lost a style.
      expect(relaidMolecule.bonds.filter(isDative).map((bond) => bond.id).sort()).toEqual(["bond_006", "bond_007", "bond_013", "bond_014"]);

      // Covalent bonds are uniform and scaled to the drawing's own covalent mean — the long
      // metal-ligand bonds must not drag that scale down.
      const covalentBefore = molecule.bonds.filter((bond) => !isDative(bond)).map((bond) => moleculeBondLength(molecule, bond.id));
      const meanBefore = covalentBefore.reduce((sum, value) => sum + value, 0) / covalentBefore.length;
      const covalentAfter = relaidMolecule.bonds.filter((bond) => !isDative(bond)).map((bond) => moleculeBondLength(relaidMolecule, bond.id));
      const meanAfter = covalentAfter.reduce((sum, value) => sum + value, 0) / covalentAfter.length;
      expect(meanAfter).toBeCloseTo(meanBefore, 0);
      covalentAfter.forEach((length) => expect(Math.abs(length - meanAfter) / meanAfter).toBeLessThan(0.1));

      // No ligand collides with another (sent as plain single bonds, the engine tangled them):
      // no two atoms closer than half a bond length. (The hand-built fixture carries no chemistry
      // metadata, so the shared usability helper is not used here.)
      relaidMolecule.atoms.forEach((atom, index) => {
        relaidMolecule.atoms.slice(index + 1).forEach((other) => {
          expect(Math.hypot(atom.x - other.x, atom.y - other.y), `${atom.id}/${other.id}`).toBeGreaterThan(meanAfter * 0.5);
        });
      });

      // The metal sits in its donor pocket (the engine alone parks it to one side on long dashed
      // bonds): it is near the donor centroid, every Zn–N reach is of the same order, and the
      // donors spread around it rather than clustering on one side.
      const zinc = relaidMolecule.atoms.find((atom) => atom.element === "Zn")!;
      const donors = relaidMolecule.bonds.filter(isDative).map((bond) =>
        relaidMolecule.atoms.find((atom) => atom.id === (bond.fromAtomId === zinc.id ? bond.toAtomId : bond.fromAtomId))!
      );
      const reach = donors.map((donor) => Math.hypot(donor.x - zinc.x, donor.y - zinc.y));
      const meanReach = reach.reduce((sum, value) => sum + value, 0) / reach.length;
      const centroid = { x: donors.reduce((sum, donor) => sum + donor.x, 0) / donors.length, y: donors.reduce((sum, donor) => sum + donor.y, 0) / donors.length };
      expect(Math.hypot(centroid.x - zinc.x, centroid.y - zinc.y)).toBeLessThan(meanReach * 0.5);
      reach.forEach((value) => expect(value / meanReach).toBeGreaterThan(0.5));
      reach.forEach((value) => expect(value / meanReach).toBeLessThan(1.6));
      const angles = donors.map((donor) => Math.atan2(donor.y - zinc.y, donor.x - zinc.x)).sort((left, right) => left - right);
      const gaps = angles.map((angle, index) => (index === angles.length - 1 ? angles[0] + 2 * Math.PI : angles[index + 1]) - angle);
      gaps.forEach((gap) => expect(gap).toBeGreaterThan(Math.PI / 4));
    });

    /** Zinc on a tris(2-pyridylmethyl)amine (TPA) ligand, drawn with the three arms splayed
     *  straight out so no donor is anywhere near the metal. A chelate like this is the case the
     *  engine alone gets wrong: it lays the ligand out flat and parks the metal to one side. */
    function zincTpaSplayedFixture(): { document: ChemDraftDocument; molecule: MoleculeObject } {
      const atoms: MoleculeAtom[] = [{ id: "n_amine", element: "N", x: 300, y: 300, formalCharge: 0 }];
      const bonds: MoleculeBond[] = [];
      [-90, 30, 150].forEach((degrees, arm) => {
        const radians = degrees * Math.PI / 180;
        const bond = 28;
        const along = (k: number) => ({ x: 300 + Math.cos(radians) * bond * k, y: 300 + Math.sin(radians) * bond * k });
        const ch2 = along(1);
        // A regular hexagon two bonds out along the arm: ring atom 0 (C2) faces the CH2, atom 1 is
        // the pyridine N. Sane input geometry matters — the engine partly keeps coordinates it
        // considers reasonable, so a deliberately broken ring would come back distorted.
        const center = along(3);
        const ids = ["c_ch2", "c_py2", "n_py", "c_py3", "c_py4", "c_py5", "c_py6"].map((name) => `${name}_${arm}`);
        atoms.push({ id: ids[0], element: "C", x: ch2.x, y: ch2.y, formalCharge: 0 });
        const ringIds = ids.slice(1);
        ringIds.forEach((id, index) => {
          const angle = radians + Math.PI + index * Math.PI / 3;
          atoms.push({ id, element: index === 1 ? "N" : "C", x: center.x + Math.cos(angle) * bond, y: center.y + Math.sin(angle) * bond, formalCharge: 0 });
        });
        bonds.push({ id: `b_amine_${arm}`, fromAtomId: "n_amine", toAtomId: ids[0], order: "single" });
        bonds.push({ id: `b_ch2_${arm}`, fromAtomId: ids[0], toAtomId: ids[1], order: "single" });
        ringIds.forEach((id, index) => {
          const next = ringIds[(index + 1) % ringIds.length];
          bonds.push({ id: `b_ring_${arm}_${index}`, fromAtomId: id, toAtomId: next, order: index % 2 === 0 ? "double" : "single" });
        });
        bonds.push({ id: `b_zn_${arm}`, fromAtomId: "zn", toAtomId: ids[2], order: "single", display: { bondStyle: "dashed" } });
      });
      atoms.push({ id: "zn", element: "Zn", x: 300, y: 420, formalCharge: 0 });
      bonds.push({ id: "b_zn_amine", fromAtomId: "zn", toAtomId: "n_amine", order: "single", display: { bondStyle: "dashed" } });
      const molecule: MoleculeObject = {
        id: "mol_zn_tpa", type: "molecule", x: 100, y: 100, width: 400, height: 400, rotation: 0,
        style: { fillColor: "none" }, structureFormat: "smiles", structure: "", atoms, bonds, superatoms: [], rGroups: []
      };
      const base = createPhase4Document("Zinc TPA");
      const document = applyPatches(base, [
        { op: "addObject", pageId: base.pages[0].id, object: molecule },
        { op: "setSelection", pageId: base.pages[0].id, objectIds: [molecule.id] }
      ]);
      return { document, molecule: moleculeById(document, molecule.id) };
    }

    it("2D cleanup's engine route is a fixed point: a second run changes nothing, and a shrunk drawing comes back to the style's bond length", () => {
      const { document, molecule } = zincTetrakisImidazoleFixture();
      const styleBondLength = nativeDrawingStyleFromObjectStyle(molecule.style).bondLengthPx;
      // Shrink the drawing to two thirds, the way repeated runs of an earlier build had left the
      // owner's complex: the 2D route must bring it back, not preserve the drift.
      const shrunk = applyPatches(document, [{
        op: "updateObject",
        objectId: molecule.id,
        changes: { atoms: molecule.atoms.map((atom) => ({ ...atom, x: 200 + (atom.x - 200) * 2 / 3, y: 150 + (atom.y - 150) * 2 / 3 })) }
      }]);
      const once = applyNativeMoleculeEngineRelayout(shrunk, molecule.id, relayoutMolfile2D, { targetBondLengthPx: styleBondLength });
      const onceMolecule = moleculeById(once, molecule.id);
      const covalent = onceMolecule.bonds.filter((bond) => bond.display?.bondStyle !== "dashed").map((bond) => moleculeBondLength(onceMolecule, bond.id));
      covalent.forEach((length) => expect(length).toBeCloseTo(styleBondLength, 0));

      // Running again from the cleaned state moves nothing: the metal is not re-settled against
      // the engine's fresh row of ligands (that walked the molecule a step per run), and the
      // scale is the style's, not whatever the previous run happened to leave.
      const twice = applyNativeMoleculeEngineRelayout(once, molecule.id, relayoutMolfile2D, { targetBondLengthPx: styleBondLength });
      const twiceMolecule = moleculeById(twice, molecule.id);
      onceMolecule.atoms.forEach((atom, index) => {
        expect(twiceMolecule.atoms[index]!.x, atom.id).toBeCloseTo(atom.x, 1);
        expect(twiceMolecule.atoms[index]!.y, atom.id).toBeCloseTo(atom.y, 1);
      });
    });

    it("2D metal placement clears substituent crossings while allowing only its metal/donor label contacts", () => {
      const { document, molecule } = zincTetrakisImidazoleFixture();
      const target = nativeDrawingStyleFromObjectStyle(molecule.style).bondLengthPx;
      const shrunk = applyPatches(document, [{ op: "updateObject", objectId: molecule.id,
        changes: { atoms: molecule.atoms.map(atom => ({ ...atom,
          x: 200 + (atom.x - 200) * 2 / 3, y: 150 + (atom.y - 150) * 2 / 3 })) } }]);
      const warnings: string[] = [];
      const result = applyNativeMoleculeEngineRelayout(shrunk, molecule.id, relayoutMolfile2D,
        { targetBondLengthPx: target, warnings });
      expect(result).not.toBe(shrunk);
      const after = moleculeById(result, molecule.id);
      const ids = new Map(after.atoms.map((atom, i) => [atom.id, i]));
      const bonds = after.bonds.filter(b => b.display?.bondStyle !== "dashed")
        .map(b => ({ from: ids.get(b.fromAtomId)!, to: ids.get(b.toAtomId)! }));
      const q = layoutEngine.evaluateLayoutQuality(after.atoms, bonds, target, undefined, undefined,
        layoutEngine.moleculeLayoutLabelBoxes(after));
      // Glyph extents no longer touch for the Zn/donor pairs at default font size.
      expect(q.labelLabelOverlaps.map(pair => pair.map(i => after.atoms[i].id)))
        .toEqual([]);
      expect(q.labelBondOverlaps).toEqual([]);
      expect(q.overlappingAtoms).toEqual([]);
      expect(q.atomBondOverlaps).toEqual([]);
      expect(q.collinearBondOverlaps).toEqual([]);
      expect(q.crossings).toEqual([]);
      expect(warnings).toEqual([]);
      expect(after.atoms.map(({ x: _x, y: _y, ...atom }) => atom))
        .toEqual(molecule.atoms.map(({ x: _x, y: _y, ...atom }) => atom));
      // Cleanup chooses double-bond label sides; bond identity and dative styling stay intact.
      const bondIdentity = (m: MoleculeObject) => m.bonds.map(bond => ({ ...bond,
        display: { ...bond.display, doubleBondSide: undefined } }));
      expect(bondIdentity(after)).toEqual(bondIdentity(molecule));
    });

    it("2D metal placement still refuses a non-metal ligand label collision", () => {
      const { document, molecule } = zincTetrakisImidazoleFixture();
      const target = nativeDrawingStyleFromObjectStyle(molecule.style).bondLengthPx;
      // This non-donor N is in the ligand skeleton; enlarging it must not gain a metal exemption.
      const crowded = applyPatches(document, [{ op: "updateObject", objectId: molecule.id,
        changes: { style: { ...molecule.style, atomLabelFontSizes: { atom_012: 80 } } } }]);
      const placed = moleculeById(applyNativeMoleculeEngineRelayout(document, molecule.id, relayoutMolfile2D,
        { targetBondLengthPx: target }), molecule.id);
      const labeled = { ...placed, style: moleculeById(crowded, molecule.id).style };
      const ids = new Map(labeled.atoms.map((atom, i) => [atom.id, i]));
      const q = layoutEngine.evaluateLayoutQuality(labeled.atoms, labeled.bonds
        .filter(b => b.display?.bondStyle !== "dashed")
        .map(b => ({ from: ids.get(b.fromAtomId)!, to: ids.get(b.toAtomId)! })), target, undefined, undefined,
      layoutEngine.moleculeLayoutLabelBoxes(labeled));
      expect(q.labelLabelOverlaps.some(pair => pair.every(i => labeled.atoms[i].element !== "Zn"))).toBe(true);
      const warnings: string[] = [];
      expect(applyNativeMoleculeEngineRelayout(crowded, molecule.id, relayoutMolfile2D,
        { targetBondLengthPx: target, warnings })).toBe(crowded);
      expect(warnings).toEqual(["Clean Up kept the drawn layout of this structure: the generated layouts overlapped atom labels."]);
    });

    it("2D cleanup of a chelate is a fixed point as well: the metal stays where it was drawn and a second run reproduces the first", () => {
      const { document, molecule } = zincTpaSplayedFixture();
      const styleBondLength = nativeDrawingStyleFromObjectStyle(molecule.style).bondLengthPx;
      const zincDrawn = molecule.atoms.find((atom) => atom.element === "Zn")!;
      const once = applyNativeMoleculeEngineRelayout(document, molecule.id, relayoutMolfile2D, { targetBondLengthPx: styleBondLength });
      const onceMolecule = moleculeById(once, molecule.id);
      // The ligand is rebuilt around the metal; the metal is not carried off to wherever the fold
      // left the ligand's centroid. The zinc is exactly where the user drew it.
      const zincOnce = onceMolecule.atoms.find((atom) => atom.element === "Zn")!;
      expect(zincOnce.x).toBeCloseTo(zincDrawn.x, 1);
      expect(zincOnce.y).toBeCloseTo(zincDrawn.y, 1);
      // A chelate used to walk across the page by the fold's centroid shift on every run.
      const twice = applyNativeMoleculeEngineRelayout(once, molecule.id, relayoutMolfile2D, { targetBondLengthPx: styleBondLength });
      const twiceMolecule = moleculeById(twice, molecule.id);
      onceMolecule.atoms.forEach((atom, index) => {
        expect(twiceMolecule.atoms[index]!.x, atom.id).toBeCloseTo(atom.x, 1);
        expect(twiceMolecule.atoms[index]!.y, atom.id).toBeCloseTo(atom.y, 1);
      });
    });

    it("engine re-layout keeps a drawn stereocentre on a folded arm: no fold rotation pivots on it, and the read-back guard agrees", () => {
      const { document, molecule } = zincTpaSplayedFixture();
      // A wedged methyl on the first arm's CH2 makes that carbon a stereocentre sitting right on
      // two hinges (amine–CH2 and CH2–pyridine).
      const ch2 = molecule.atoms.find((atom) => atom.id === "c_ch2_0")!;
      const chiral = applyPatches(document, [{
        op: "updateObject",
        objectId: molecule.id,
        changes: {
          atoms: [...molecule.atoms, { id: "c_me", element: "C", x: ch2.x + 28, y: ch2.y, formalCharge: 0 }],
          bonds: [...molecule.bonds, { id: "b_me", fromAtomId: "c_ch2_0", toAtomId: "c_me", order: "single", display: { bondStyle: "wedge" } }]
        }
      }]);
      const chiralMolecule = moleculeById(chiral, molecule.id);
      const centreIndex = chiralMolecule.atoms.findIndex((atom) => atom.id === "c_ch2_0");
      const before = perceiveStereoCentersFromMolfile(stereoPerceptionMolfile(chiralMolecule))[centreIndex]!;
      expect(before.isStereoCenter).toBe(true);
      expect(["R", "S"]).toContain(before.descriptor);

      // Geometry alone, no perceiver: the pivot lock has to be enough on its own.
      const relaid = applyNativeMoleculeEngineRelayout(chiral, molecule.id, relayoutMolfile2D);
      const relaidMolecule = moleculeById(relaid, molecule.id);
      expect(relaidMolecule.atoms.map((atom) => `${atom.x},${atom.y}`)).not.toEqual(chiralMolecule.atoms.map((atom) => `${atom.x},${atom.y}`));
      expect(perceiveStereoCentersFromMolfile(stereoPerceptionMolfile(relaidMolecule))[centreIndex]!.descriptor).toBe(before.descriptor);
      // With the guard (the app's path), the same answer.
      const guarded = applyNativeMoleculeEngineRelayout(chiral, molecule.id, relayoutMolfile2D, { perceiveStereo: perceiveStereoCentersFromMolfile });
      const guardedMolecule = moleculeById(guarded, molecule.id);
      expect(perceiveStereoCentersFromMolfile(stereoPerceptionMolfile(guardedMolecule))[centreIndex]!.descriptor).toBe(before.descriptor);
    });

    it("engine re-layout keeps a drawn imine E/Z: no fold rotation pivots on an end of an acyclic double bond", () => {
      // 2-pyridyl–CH=N–CH2–CH2–NH2, drawn as a chain with the imine E, chelating a zinc through
      // the pyridine N, the imine N and the amine N. Folding the arms toward the zinc must not swing
      // the CH2 arm around the imine nitrogen — that would be the Z isomer.
      const ring = Array.from({ length: 6 }, (_, index) => {
        const radians = index * Math.PI / 3;
        return { x: 200 + Math.cos(radians) * 28, y: 300 + Math.sin(radians) * 28 };
      });
      const ringIds = ["c2", "n1", "c6", "c5", "c4", "c3"];
      const atoms: MoleculeAtom[] = [
        ...ringIds.map((id, index) => ({ id, element: id === "n1" ? "N" : "C", x: ring[index]!.x, y: ring[index]!.y, formalCharge: 0 })),
        { id: "c_im", element: "C", x: 256, y: 300, formalCharge: 0 },
        { id: "n_im", element: "N", x: 280, y: 314, formalCharge: 0 },
        { id: "c_a", element: "C", x: 304, y: 300, formalCharge: 0 },
        { id: "c_b", element: "C", x: 328, y: 314, formalCharge: 0 },
        { id: "n_am", element: "N", x: 352, y: 300, formalCharge: 0 },
        { id: "zn", element: "Zn", x: 280, y: 380, formalCharge: 0 }
      ];
      const bonds: MoleculeBond[] = [
        ...ringIds.map((id, index) => ({
          id: `r${index}`, fromAtomId: id, toAtomId: ringIds[(index + 1) % 6]!, order: (index % 2 === 0 ? "double" : "single") as MoleculeBond["order"]
        })),
        { id: "b1", fromAtomId: "c2", toAtomId: "c_im", order: "single" },
        { id: "b2", fromAtomId: "c_im", toAtomId: "n_im", order: "double" },
        { id: "b3", fromAtomId: "n_im", toAtomId: "c_a", order: "single" },
        { id: "b4", fromAtomId: "c_a", toAtomId: "c_b", order: "single" },
        { id: "b5", fromAtomId: "c_b", toAtomId: "n_am", order: "single" },
        { id: "d1", fromAtomId: "zn", toAtomId: "n1", order: "single", display: { bondStyle: "dashed" } },
        { id: "d2", fromAtomId: "zn", toAtomId: "n_im", order: "single", display: { bondStyle: "dashed" } },
        { id: "d3", fromAtomId: "zn", toAtomId: "n_am", order: "single", display: { bondStyle: "dashed" } }
      ];
      const molecule: MoleculeObject = {
        id: "mol_imine", type: "molecule", x: 150, y: 250, width: 250, height: 150, rotation: 0,
        style: { fillColor: "none" }, structureFormat: "smiles", structure: "", atoms, bonds, superatoms: [], rGroups: []
      };
      const base = createPhase4Document("Imine Chelate");
      const document = applyPatches(base, [{ op: "addObject", pageId: base.pages[0].id, object: molecule }]);
      type Point = { x: number; y: number };
      const sideOf = (point: Point, from: Point, to: Point) =>
        Math.sign((to.x - from.x) * (point.y - from.y) - (to.y - from.y) * (point.x - from.x));
      // −1: the substituents on the two ends sit on opposite sides of the C=N line (E).
      const imineGeometry = (target: MoleculeObject) => {
        const at = (id: string) => target.atoms.find((atom) => atom.id === id)!;
        return sideOf(at("c2"), at("c_im"), at("n_im")) * sideOf(at("c_a"), at("c_im"), at("n_im"));
      };
      expect(imineGeometry(molecule)).toBe(-1);

      const relaid = applyNativeMoleculeEngineRelayout(document, molecule.id, relayoutMolfile2D);
      const relaidMolecule = moleculeById(relaid, molecule.id);
      expect(imineGeometry(relaidMolecule)).toBe(-1);
      // The fold still did its job around the lock: every donor is within reach of the zinc.
      const zinc = relaidMolecule.atoms.find((atom) => atom.id === "zn")!;
      ["n1", "n_im", "n_am"].forEach((id) => {
        const donor = relaidMolecule.atoms.find((atom) => atom.id === id)!;
        expect(Math.hypot(donor.x - zinc.x, donor.y - zinc.y), id).toBeLessThan(28 * 2.5);
      });
    });

    it("arranging monodentate ligands keeps each ligand's drawn handedness — a ligand not yet placed is no obstacle", () => {
      const { document, molecule } = zincTetrakisImidazoleFixture();
      const relaid = applyNativeMoleculeEngineRelayout(document, molecule.id, relayoutMolfile2D);
      const relaidMolecule = moleculeById(relaid, molecule.id);
      // Handedness at a donor: the sign of the turn from its first ring neighbour to its second.
      const handedness = (target: MoleculeObject, donorId: string) => {
        const at = (id: string) => target.atoms.find((atom) => atom.id === id)!;
        const donor = at(donorId);
        const neighbors = target.bonds
          .filter((bond) => bond.display?.bondStyle !== "dashed" && (bond.fromAtomId === donorId || bond.toAtomId === donorId))
          .map((bond) => at(bond.fromAtomId === donorId ? bond.toAtomId : bond.fromAtomId));
        expect(neighbors).toHaveLength(2);
        const [first, second] = neighbors as [MoleculeAtom, MoleculeAtom];
        return Math.sign((first.x - donor.x) * (second.y - donor.y) - (first.y - donor.y) * (second.x - donor.x));
      };
      ["atom_004", "atom_009", "atom_014", "atom_015"].forEach((donorId) => {
        expect(handedness(relaidMolecule, donorId), donorId).toBe(handedness(molecule, donorId));
      });
    });

    it("engine re-layout folds a chelating ligand around its metal instead of parking the metal to one side", () => {
      const { document, molecule } = zincTpaSplayedFixture();
      const relaid = applyNativeMoleculeEngineRelayout(document, molecule.id, relayoutMolfile2D);
      const relaidMolecule = moleculeById(relaid, molecule.id);
      const isDative = (bond: MoleculeBond) => bond.display?.bondStyle === "dashed";

      const covalentBonds = relaidMolecule.bonds.filter((bond) => !isDative(bond));
      const covalent = covalentBonds.map((bond) => moleculeBondLength(relaidMolecule, bond.id));
      const L = covalent.reduce((sum, value) => sum + value, 0) / covalent.length;
      // Rigid hinge moves only: every covalent bond keeps exactly the proportion the engine gave
      // it. (The engine's own output for this star-shaped ligand is not perfectly uniform — it
      // shears two rings to keep three identical arms apart — so the check is against the engine's
      // bare-ligand layout, not against a single ideal length.)
      const ligandAtoms = molecule.atoms.filter((atom) => atom.element !== "Zn");
      const ligandBonds = molecule.bonds.filter((bond) => !isDative(bond));
      const engineOnly = relayoutMolfile2D(moleculeToMolfileV2000({ ...molecule, atoms: ligandAtoms, bonds: ligandBonds }, { kekuleBondOrders: new Map(), fromDocFrame: true }).contents);
      const engineLengths = engineOnly.bonds.map((bond) => Math.hypot(engineOnly.atoms[bond.to].x - engineOnly.atoms[bond.from].x, engineOnly.atoms[bond.to].y - engineOnly.atoms[bond.from].y));
      const engineMean = engineLengths.reduce((sum, value) => sum + value, 0) / engineLengths.length;
      covalentBonds.forEach((bond, index) => {
        const engineIndex = engineOnly.bonds.findIndex((candidate) =>
          (ligandAtoms[candidate.from].id === bond.fromAtomId && ligandAtoms[candidate.to].id === bond.toAtomId) ||
          (ligandAtoms[candidate.to].id === bond.fromAtomId && ligandAtoms[candidate.from].id === bond.toAtomId));
        expect(engineIndex, bond.id).toBeGreaterThanOrEqual(0);
        expect(covalent[index] / L).toBeCloseTo(engineLengths[engineIndex] / engineMean, 2);
      });

      // All four donors end up around the metal at roughly bond length — the pocket exists — and
      // nothing was folded on top of anything else.
      const zinc = relaidMolecule.atoms.find((atom) => atom.element === "Zn")!;
      const reach = relaidMolecule.bonds.filter(isDative).map((bond) => {
        const donor = relaidMolecule.atoms.find((atom) => atom.id === (bond.fromAtomId === zinc.id ? bond.toAtomId : bond.fromAtomId))!;
        return Math.hypot(donor.x - zinc.x, donor.y - zinc.y) / L;
      });
      expect(reach).toHaveLength(4);
      reach.forEach((value) => expect(value).toBeGreaterThan(0.6));
      reach.forEach((value) => expect(value).toBeLessThan(2));
      relaidMolecule.atoms.forEach((atom, index) => {
        relaidMolecule.atoms.slice(index + 1).forEach((other) => {
          expect(Math.hypot(atom.x - other.x, atom.y - other.y), `${atom.id}/${other.id}`).toBeGreaterThan(L * 0.5);
        });
      });
    });

    it("maps the engine frame back faithfully: y flips, engine wedges replace old ones, other styles survive", () => {
      const document = insertNativeSingleBondMolecule(createPhase4Document("Relayout Mapping"), { x: 200, y: 220 });
      const molecule = selectedMolecule(document);
      const styled = applyPatches(document, [{
        op: "updateObject",
        objectId: molecule.id,
        changes: {
          bonds: molecule.bonds.map((bond) => ({
            ...bond,
            display: { bondStyle: "dashed" as const, depthWeight: 0.9 }
          }))
        }
      }]);

      const engineWedge = applyNativeMoleculeEngineRelayout(styled, molecule.id, () => ({
        atoms: [
          { element: "C", x: 0, y: 0, charge: 0 },
          { element: "C", x: 1.5, y: 0.5, charge: 0 }
        ],
        bonds: [{ from: 0, to: 1, order: "single", wedge: "hashed" }]
      }));
      const wedged = moleculeById(engineWedge, molecule.id);
      // Engine y is UP: the second atom sits ABOVE-right of the first on screen (document y-down).
      expect(wedged.atoms[1].x).toBeGreaterThan(wedged.atoms[0].x);
      expect(wedged.atoms[1].y).toBeLessThan(wedged.atoms[0].y);
      // The engine's parity-derived wedge replaces the old style; depth weights never survive.
      expect(wedged.bonds[0]?.display?.bondStyle).toBe("hashed");
      expect(wedged.bonds[0]?.display?.depthWeight).toBeUndefined();

      const engineNoWedge = applyNativeMoleculeEngineRelayout(styled, molecule.id, () => ({
        atoms: [
          { element: "C", x: 0, y: 0, charge: 0 },
          { element: "C", x: 1.5, y: 0, charge: 0 }
        ],
        bonds: [{ from: 0, to: 1, order: "single", wedge: null }]
      }));
      const unwedged = moleculeById(engineNoWedge, molecule.id);
      // No stereo verdict from the engine → the user's non-stereo decoration is preserved.
      expect(unwedged.bonds[0]?.display?.bondStyle).toBe("dashed");
    });

    it("keeps OCL's directed wedge end so a valid R/S center stays specified", () => {
      const base = createPhase4Document("Directed Stereo Relayout");
      const molecule: MoleculeObject = {
        id: "directed_stereo",
        type: "molecule",
        x: 180.86,
        y: 189,
        width: 38.28,
        height: 33,
        rotation: 0,
        style: {},
        structureFormat: "molfile-v2000",
        structure: "",
        atoms: [
          { id: "center", element: "C", x: 200, y: 200, formalCharge: 0 },
          { id: "fluorine", element: "F", x: 219.14, y: 189, formalCharge: 0 },
          { id: "chlorine", element: "Cl", x: 180.86, y: 189, formalCharge: 0 },
          { id: "bromine", element: "Br", x: 200, y: 222, formalCharge: 0 }
        ],
        bonds: [
          // This ordinary bond is deliberately stored F→C. OCL chooses it as the fresh stereo
          // bond and reverses it to C→F; losing that direction makes the center unspecified.
          { id: "cf", fromAtomId: "fluorine", toAtomId: "center", order: "single" },
          { id: "ccl", fromAtomId: "center", toAtomId: "chlorine", order: "single", display: { bondStyle: "wedge" } },
          { id: "cbr", fromAtomId: "center", toAtomId: "bromine", order: "single" }
        ],
        superatoms: [],
        rGroups: []
      };
      const document = applyPatches(base, [
        { op: "addObject", pageId: base.pages[0].id, object: molecule },
        { op: "setSelection", pageId: base.pages[0].id, objectIds: [molecule.id] }
      ]);
      const before = perceiveStereoCentersFromMolfile(moleculeToMolfileV2000(molecule, { kekuleBondOrders: new Map(), fromDocFrame: true }).contents);
      expect(before[0]?.descriptor).not.toBe("unspecified");

      const relaid = applyNativeMoleculeEngineRelayout(document, molecule.id, relayoutMolfile2D);
      const result = moleculeById(relaid, molecule.id);
      const after = perceiveStereoCentersFromMolfile(moleculeToMolfileV2000(result, { kekuleBondOrders: new Map(), fromDocFrame: true }).contents);

      expect(after).toEqual(before);
      expect(result.bonds.find((bond) => bond.id === "cf")).toMatchObject({
        fromAtomId: "center",
        toAtomId: "fluorine",
        display: { bondStyle: expect.stringMatching(/^(wedge|hashed)$/) }
      });
    });

    it("re-lays out a molecule selected on a later page instead of silently no-oping", () => {
      const base = createPhase4Document("Later-page Relayout");
      const molecule = createNativeSingleBondMolecule(base, { x: 200, y: 220 });
      const firstPage = base.pages[0];
      const document: ChemDraftDocument = {
        ...base,
        pages: [firstPage, { ...firstPage, id: "page_002", objects: [molecule] }],
        selection: { pageId: "page_002", objectIds: [molecule.id] }
      };

      const relaid = applyNativeMoleculeEngineRelayout(document, molecule.id, () => ({
        atoms: [
          { element: "C", x: 0, y: 0, charge: 0 },
          { element: "C", x: 1, y: 1, charge: 0 }
        ],
        bonds: [{ from: 0, to: 1, order: "single", wedge: null }]
      }));

      expect(relaid).not.toBe(document);
      expect(relaid.pages[0].objects).toEqual([]);
      expect(moleculeById(relaid, molecule.id).atoms[1]?.y).not.toBe(molecule.atoms[1]?.y);
    });

    it("raises a collapsed nonzero bond to the minimum drawable cleanup scale", () => {
      const base = createPhase4Document("Collapsed Relayout");
      const source = createNativeSingleBondMolecule(base, { x: 200, y: 220 });
      const molecule: MoleculeObject = {
        ...source,
        x: 200,
        y: 220,
        width: 0.002,
        height: 0,
        atoms: [
          { ...source.atoms[0], x: 200, y: 220 },
          { ...source.atoms[1], x: 200.002, y: 220 }
        ]
      };
      const document = applyPatches(base, [
        { op: "addObject", pageId: base.pages[0].id, object: molecule },
        { op: "setSelection", pageId: base.pages[0].id, objectIds: [molecule.id] }
      ]);

      const relaid = applyNativeMoleculeEngineRelayout(document, molecule.id, () => ({
        atoms: [
          { element: "C", x: 0, y: 0, charge: 0 },
          { element: "C", x: 1, y: 0, charge: 0 }
        ],
        bonds: [{ from: 0, to: 1, order: "single", wedge: null }]
      }));
      const result = moleculeById(relaid, molecule.id);
      expect(moleculeBondLength(result, result.bonds[0]?.id ?? "bond_001")).toBeCloseTo(4.5, 3);
    });

    it("commits bond-only cleanup changes even when engine coordinates already match", () => {
      const document = insertNativeSingleBondMolecule(createPhase4Document("Bond-only Relayout"), { x: 200, y: 220 });
      const molecule = selectedMolecule(document);
      const styled = applyPatches(document, [{
        op: "updateObject",
        objectId: molecule.id,
        changes: {
          bonds: molecule.bonds.map((bond) => ({ ...bond, display: { bondStyle: "dashed" as const, depthWeight: 0.8 } }))
        }
      }]);
      const relaid = applyNativeMoleculeEngineRelayout(styled, molecule.id, () => ({
        atoms: molecule.atoms.map((atom) => ({ element: atom.element, x: atom.x, y: -atom.y, charge: atom.formalCharge })),
        bonds: [{ from: 1, to: 0, order: "single", wedge: "wedge" }]
      }));
      const result = moleculeById(relaid, molecule.id);

      expect(relaid).not.toBe(styled);
      expect(result.bonds[0]).toMatchObject({
        fromAtomId: molecule.bonds[0]?.toAtomId,
        toAtomId: molecule.bonds[0]?.fromAtomId,
        display: { bondStyle: "wedge" }
      });
      expect(result.bonds[0]?.display?.depthWeight).toBeUndefined();
    });

    it("refuses an engine result it cannot trust to map back", () => {
      const document = insertNativeSingleBondMolecule(createPhase4Document("Relayout Guard"), { x: 200, y: 220 });
      const molecule = selectedMolecule(document);
      expect(() =>
        applyNativeMoleculeEngineRelayout(document, molecule.id, () => ({
          atoms: [{ element: "C", x: 0, y: 0, charge: 0 }],
          bonds: []
        }))
      ).toThrow(/atoms/);
    });
  });

  it("cleans up sp1 native geometry as linear while preserving chemistry", () => {
    const document = growFromAtom(
      insertNativeSingleBondMolecule(createPhase4Document("Cleanup Alkyne Fixture"), { x: 200, y: 220 }),
      "atom_002",
      -60
    );
    const molecule = selectedMolecule(document);
    const alkyne = applyNativeMoleculeBondOrderValueTarget(document, {
      objectId: molecule.id,
      kind: "bond",
      bondId: "bond_002",
      fromAtomId: "atom_002",
      toAtomId: "atom_003",
      distanceToPointer: 0
    }, "triple");
    const stretched = resizeNativeMoleculeObject(alkyne, molecule.id, { x: 1.7, y: 0.45 });
    const cleaned = cleanUpSelectedNativeMolecule2d(stretched);
    const cleanedMolecule = selectedMolecule(cleaned);

    expect(cleanedMolecule.bonds.find((bond) => bond.id === "bond_002")?.order).toBe("triple");
    expect(cleanedMolecule.structure).toBe(selectedMolecule(stretched).structure);
    cleanedMolecule.bonds.forEach((bond) => {
      expect(moleculeBondLength(cleanedMolecule, bond.id)).toBeCloseTo(nativeDrawingStyleFromObjectStyle(selectedMolecule(stretched).style).bondLengthPx, 2);
    });
    expect(moleculeAngleDegrees(cleanedMolecule, "atom_001", "atom_002", "atom_003")).toBeCloseTo(180, 3);
  });

  it("cleans up allene central sp native geometry as linear", () => {
    const document = growFromAtom(
      insertNativeSingleBondMolecule(createPhase4Document("Cleanup Allene Fixture"), { x: 200, y: 220 }),
      "atom_002",
      -60
    );
    const firstDouble = setNativeBondOrder(document, "bond_001", "double");
    const allene = setNativeBondOrder(firstDouble, "bond_002", "double");
    const stretched = resizeNativeMoleculeObject(allene, selectedMolecule(allene).id, { x: 1.45, y: 0.5 });
    const cleaned = cleanUpSelectedNativeMolecule2d(stretched);
    const cleanedMolecule = selectedMolecule(cleaned);

    expect(cleanedMolecule.structure).toBe("C=C=C");
    expect(cleanedMolecule.chemistry?.formula).toBe("C3H4");
    expect(cleanedMolecule.bonds).toEqual(selectedMolecule(allene).bonds);
    cleanedMolecule.bonds.forEach((bond) => {
      expect(moleculeBondLength(cleanedMolecule, bond.id)).toBeCloseTo(nativeDrawingStyleFromObjectStyle(selectedMolecule(stretched).style).bondLengthPx, 2);
    });
    expect(moleculeAngleDegrees(cleanedMolecule, "atom_001", "atom_002", "atom_003")).toBeCloseTo(180, 2);
  });

  it("cleans up a distorted cyclohexane ring as a regular 2D ring", () => {
    const openRing = [
      ["atom_002", 60],
      ["atom_003", 120],
      ["atom_004", 180],
      ["atom_005", 240]
    ].reduce(
      (current, [atomId, angle]) => growFromAtom(current, String(atomId), Number(angle)),
      insertNativeSingleBondMolecule(createPhase4Document("Cleanup Cyclohexane"), { x: 300, y: 300 })
    );
    const ring = selectedMolecule(openRing);
    const firstAtom = moleculeAtom(ring, "atom_001");
    const terminalAtom = moleculeAtom(ring, "atom_006");
    const closingAngle = Math.atan2(firstAtom.y - terminalAtom.y, firstAtom.x - terminalAtom.x);
    const closingPoint = {
      x: terminalAtom.x + Math.cos(closingAngle) * nativeAtomHitRadiusPx * 0.65,
      y: terminalAtom.y + Math.sin(closingAngle) * nativeAtomHitRadiusPx * 0.65
    };
    const closedRing = applySingleBondToolAtPoint(openRing, closingPoint);
    const closedMolecule = selectedMolecule(closedRing);
    const distorted = resizeNativeMoleculeObject(closedRing, closedMolecule.id, { x: 1.9, y: 0.55 });
    const cleaned = cleanUpSelectedNativeMolecule2d(distorted);
    const cleanedMolecule = selectedMolecule(cleaned);

    expect(cleanedMolecule.atoms.map((atom) => atom.id)).toEqual(closedMolecule.atoms.map((atom) => atom.id));
    expect(cleanedMolecule.bonds).toEqual(closedMolecule.bonds);
    expect(cleanedMolecule.structure).toBe("C1CCCCC1");
    cleanedMolecule.bonds.forEach((bond) => {
      expect(moleculeBondLength(cleanedMolecule, bond.id)).toBeCloseTo(nativeDrawingStyleFromObjectStyle(selectedMolecule(distorted).style).bondLengthPx, 2);
    });
    expect(moleculeAngleDegrees(cleanedMolecule, "atom_002", "atom_001", "atom_006")).toBeCloseTo(120, 2);
    expect(nativeMoleculeTransformState(cleanedMolecule)).toEqual({
      scaleX: 1,
      scaleY: 1,
      rotationDegrees: 0
    });
  });

  it("cleans up a distorted cyclohexene ring as a regular 2D ring", () => {
    const openRing = [
      ["atom_002", 60],
      ["atom_003", 120],
      ["atom_004", 180],
      ["atom_005", 240]
    ].reduce(
      (current, [atomId, angle]) => growFromAtom(current, String(atomId), Number(angle)),
      insertNativeSingleBondMolecule(createPhase4Document("Cleanup Cyclohexene"), { x: 300, y: 300 })
    );
    const ring = selectedMolecule(openRing);
    const firstAtom = moleculeAtom(ring, "atom_001");
    const terminalAtom = moleculeAtom(ring, "atom_006");
    const closingAngle = Math.atan2(firstAtom.y - terminalAtom.y, firstAtom.x - terminalAtom.x);
    const closingPoint = {
      x: terminalAtom.x + Math.cos(closingAngle) * nativeAtomHitRadiusPx * 0.65,
      y: terminalAtom.y + Math.sin(closingAngle) * nativeAtomHitRadiusPx * 0.65
    };
    const closedRing = applySingleBondToolAtPoint(openRing, closingPoint);
    const closedMolecule = selectedMolecule(closedRing);
    const cyclohexene = applyNativeMoleculeBondOrderValueTarget(closedRing, {
      objectId: closedMolecule.id,
      kind: "bond",
      bondId: "bond_001",
      fromAtomId: "atom_001",
      toAtomId: "atom_002",
      distanceToPointer: 0
    }, "double");
    const distorted = rotateNativeMoleculeParts(
      resizeNativeMoleculeParts(cyclohexene, {
        objectId: closedMolecule.id,
        kind: "bond",
        bondId: "bond_001"
      }, { x: 4.19, y: 4.19 }),
      {
        objectId: closedMolecule.id,
        kind: "bond",
        bondId: "bond_001"
      },
      -48
    );
    const cleaned = cleanUpSelectedNativeMolecule2d(distorted);
    const cleanedMolecule = selectedMolecule(cleaned);

    expect(cleanedMolecule.atoms.map((atom) => atom.id)).toEqual(closedMolecule.atoms.map((atom) => atom.id));
    expect(cleanedMolecule.bonds).toEqual(selectedMolecule(cyclohexene).bonds);
    expect(cleanedMolecule.structure).toBe("C1=CCCCC1");
    cleanedMolecule.bonds.forEach((bond) => {
      expect(moleculeBondLength(cleanedMolecule, bond.id)).toBeCloseTo(nativeDrawingStyleFromObjectStyle(selectedMolecule(distorted).style).bondLengthPx, 2);
    });
    expect(moleculeAngleDegrees(cleanedMolecule, "atom_002", "atom_001", "atom_006")).toBeCloseTo(120, 2);
    expect(nativeMoleculeTransformState(cleanedMolecule)).toEqual({
      scaleX: 1,
      scaleY: 1,
      rotationDegrees: 0
    });
  });

  it("keeps native molecule transform readouts cumulative across repeated operations", () => {
    const document = growFromAtom(
      insertNativeSingleBondMolecule(createPhase4Document("Cumulative Transform Fixture"), { x: 200, y: 220 }),
      "atom_002",
      -60
    );
    const molecule = selectedMolecule(document);
    const firstResize = resizeNativeMoleculeObject(document, molecule.id, { x: 2, y: 2 });
    const firstMolecule = selectedMolecule(firstResize);
    expect(nativeMoleculeTransformState(firstMolecule)).toEqual({
      scaleX: 2,
      scaleY: 2,
      rotationDegrees: 0
    });

    const secondResize = resizeNativeMoleculeObject(firstResize, molecule.id, { x: 1.5, y: 0.5 });
    const secondMolecule = selectedMolecule(secondResize);
    expect(nativeMoleculeTransformState(secondMolecule)).toEqual({
      scaleX: 3,
      scaleY: 1,
      rotationDegrees: 0
    });

    const firstRotate = rotateDocumentObject(secondResize, molecule.id, 45);
    const firstRotatedMolecule = selectedMolecule(firstRotate);
    expect(nativeMoleculeTransformState(firstRotatedMolecule)).toEqual({
      scaleX: 3,
      scaleY: 1,
      rotationDegrees: 45
    });

    const secondRotate = rotateDocumentObject(firstRotate, molecule.id, 30);
    const secondRotatedMolecule = selectedMolecule(secondRotate);
    expect(nativeMoleculeTransformState(secondRotatedMolecule)).toEqual({
      scaleX: 3,
      scaleY: 1,
      rotationDegrees: 75
    });
    expect(secondRotatedMolecule.atoms.map((atom) => atom.id)).toEqual(molecule.atoms.map((atom) => atom.id));
    expect(secondRotatedMolecule.bonds).toEqual(molecule.bonds);
    expect(secondRotatedMolecule.structure).toBe(molecule.structure);
  });

  it("rotates selected text boxes in the page plane", () => {
    const document = insertNativeTextObject(createPhase4Document("Rotate Text"), { x: 120, y: 140 }, "label");
    const text = getSelectedTextObject(document);
    if (!text) {
      throw new Error("Expected selected text object.");
    }
    const rotated = rotateDocumentObject(document, text.id, 37.5);
    const rotatedText = getSelectedTextObject(rotated);

    expect(rotatedText).toMatchObject({
      id: text.id,
      type: "text",
      text: "label",
      x: text.x,
      y: text.y,
      width: text.width,
      height: text.height,
      rotation: 37.5
    });
  });

  it("extends the selected native single bond into one connected molecule graph", () => {
    const withBond = insertNativeSingleBondMolecule(createPhase4Document("Chain Fixture"), { x: 200, y: 220 });
    const seed = selectedMolecule(withBond);
    const seedFirst = seed.atoms[0];
    const seedSecond = seed.atoms[1];
    const extended = growFromAtom(withBond, "atom_002", 0);
    // Steered rightward from the 30°-rising seed bond, growth continues the zig-zag: the third
    // atom descends at 30° below horizontal off atom_002.
    const expectedThirdAtom = {
      x: seedSecond.x + Math.cos(30 * Math.PI / 180) * nativeBondLengthPx,
      y: seedSecond.y + Math.sin(30 * Math.PI / 180) * nativeBondLengthPx
    };

    expect(extended.pages[0].objects).toHaveLength(1);
    expect(extended.selection.objectIds).toEqual(["mol_bond_001"]);
    expect(getSelectedMolecule(extended)).toMatchObject({
      id: "mol_bond_001",
      structure: "CCC",
      atoms: [
        { id: "atom_001", element: "C", x: seedFirst.x, y: seedFirst.y },
        { id: "atom_002", element: "C", x: seedSecond.x, y: seedSecond.y },
        { id: "atom_003", element: "C" }
      ],
      bonds: [
        { id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single" },
        { id: "bond_002", fromAtomId: "atom_002", toAtomId: "atom_003", order: "single" }
      ],
      chemistry: {
        formula: "C3H8",
        atomCount: 3,
        bondCount: 2,
        totalCharge: 0
      }
    });
    expect(getSelectedMolecule(extended)?.atoms[2]?.x).toBeCloseTo(expectedThirdAtom.x, 3);
    expect(getSelectedMolecule(extended)?.atoms[2]?.y).toBeCloseTo(expectedThirdAtom.y, 3);
    expect(getSelectedMolecule(withBond)?.structure).toBe("CC");
  });

  it("starts a separate bond when a selected molecule click does not hit an extendable atom", () => {
    const withBond = insertNativeSingleBondMolecule(createPhase4Document("Atom-only Growth"), { x: 200, y: 220 });
    const next = applySingleBondToolAtPoint(withBond, { x: 200, y: 220 });

    expect(next.pages[0].objects).toHaveLength(2);
    expect(next.selection.objectIds).toEqual(["mol_bond_002"]);
  });

  it("highlights hovered atoms for native bond growth even when later edits may exceed valence", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Atom Hit"), { x: 200, y: 220 });
    const molecule = selectedMolecule(document);
    const terminalAtom = molecule.atoms.find((atom) => atom.id === "atom_002");

    expect(findNativeMoleculeAtomHit(molecule, terminalAtom ?? { x: 0, y: 0 })).toMatchObject({
      atomId: "atom_002",
      degree: 1,
      availableBonds: Number.POSITIVE_INFINITY
    });
    expect(findNativeMoleculeAtomHit(molecule, {
      x: terminalAtom?.x ?? 0,
      y: (terminalAtom?.y ?? 0) + nativeAtomHitRadiusPx + 1
    })).toBeUndefined();
  });

  it("previews the exact steered growth direction that a click will commit", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Steered Preview"), { x: 200, y: 220 });
    const molecule = selectedMolecule(document);
    const terminalAtom = molecule.atoms.find((atom) => atom.id === "atom_002");
    if (!terminalAtom) {
      throw new Error("Expected terminal atom.");
    }
    const upwardPoint = { x: terminalAtom.x + 4, y: terminalAtom.y - 4 };
    const downwardPoint = { x: terminalAtom.x + 4, y: terminalAtom.y + 4 };
    const upwardPreview = previewNativeMoleculeBondGrowth(molecule, upwardPoint, 816, 1056);
    const downwardPreview = previewNativeMoleculeBondGrowth(molecule, downwardPoint, 816, 1056);
    const upwardDocument = applySingleBondToolAtPoint(document, upwardPoint);
    const downwardDocument = applySingleBondToolAtPoint(document, downwardPoint);
    const upwardAtom = selectedMolecule(upwardDocument).atoms.at(-1);
    const downwardAtom = selectedMolecule(downwardDocument).atoms.at(-1);

    expect(upwardPreview).toMatchObject({ atomId: "atom_002", availableBonds: Number.POSITIVE_INFINITY });
    expect(downwardPreview).toMatchObject({ atomId: "atom_002", availableBonds: Number.POSITIVE_INFINITY });
    expect(upwardPreview?.candidateDirections).toHaveLength(2);
    expect(downwardPreview?.candidateDirections).toHaveLength(2);
    expect(upwardPreview?.candidateDirections.some((direction) => direction.y < 0)).toBe(true);
    expect(upwardPreview?.candidateDirections.some((direction) => direction.y > 0)).toBe(true);
    expect(upwardPreview?.newAtomPoint.y).toBeLessThan(220);
    expect(downwardPreview?.newAtomPoint.y).toBeGreaterThan(220);
    expect(upwardAtom).toMatchObject(upwardPreview?.newAtomPoint ?? {});
    expect(downwardAtom).toMatchObject(downwardPreview?.newAtomPoint ?? {});
  });

  it("lets the ghost terminal direction commit when it points into soft-crowded geometry", () => {
    const document = [
      ["atom_002", -60],
      ["atom_003", 0],
      ["atom_004", 60]
    ].reduce(
      (current, [atomId, angle]) => growFromAtom(current, String(atomId), Number(angle)),
      insertNativeSingleBondMolecule(createPhase4Document("Crowded Ghost Direction"), { x: 240, y: 260 })
    );
    const molecule = selectedMolecule(document);
    const terminalAtom = molecule.atoms.find((atom) => atom.id === "atom_005");
    const neighborAtom = molecule.atoms.find((atom) => atom.id === "atom_004");
    if (!terminalAtom || !neighborAtom) {
      throw new Error("Expected chain terminal atoms.");
    }

    const neighborAngle = Math.atan2(neighborAtom.y - terminalAtom.y, neighborAtom.x - terminalAtom.x);
    const ghostAngle = neighborAngle + 120 * Math.PI / 180;
    const clickPoint = {
      x: terminalAtom.x + Math.cos(ghostAngle) * nativeAtomHitRadiusPx * 0.65,
      y: terminalAtom.y + Math.sin(ghostAngle) * nativeAtomHitRadiusPx * 0.65
    };
    const preview = previewNativeMoleculeBondGrowth(molecule, clickPoint, 816, 1056);
    const next = applySingleBondToolAtPoint(document, clickPoint);
    const nextAtom = selectedMolecule(next).atoms.at(-1);

    expect(preview?.candidateDirections.length).toBeGreaterThanOrEqual(2);
    expect(preview?.direction.x).toBeCloseTo(Math.cos(ghostAngle), 3);
    expect(preview?.direction.y).toBeCloseTo(Math.sin(ghostAngle), 3);
    expect(nextAtom).toMatchObject(preview?.newAtomPoint ?? {});
  });

  it("previews and commits free-angle drag at the default C-C bond length before breakaway", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Freeform Bond"), { x: 200, y: 220 });
    const molecule = selectedMolecule(document);
    const sourceAtom = molecule.atoms.find((atom) => atom.id === "atom_002");
    if (!sourceAtom) {
      throw new Error("Expected source atom.");
    }
    const releasePoint = { x: sourceAtom.x + 14, y: sourceAtom.y + 6 };
    const preview = previewNativeMoleculeFreeformBondGrowth(molecule, "atom_002", releasePoint, 816, 1056);
    const freeform = applyFreeformSingleBondToolAtPoint(document, molecule.id, "atom_002", releasePoint);
    const freeformMolecule = selectedMolecule(freeform);
    const newAtom = freeformMolecule.atoms.at(-1);

    expect(preview).toMatchObject({
      atomId: "atom_002",
      availableBonds: Number.POSITIVE_INFINITY,
      customLength: false,
      lengthAngstrom: 1.56
    });
    expect(pointDistance(preview?.newAtomPoint ?? releasePoint, molecule.atoms[1])).toBeCloseTo(nativeBondLengthPx, 3);
    expect(preview?.newAtomPoint).not.toEqual(releasePoint);
    expect(newAtom).toMatchObject({
      element: "C",
      x: preview?.newAtomPoint.x,
      y: preview?.newAtomPoint.y
    });
    expect(freeformMolecule.bonds.at(-1)).toMatchObject({
      fromAtomId: "atom_002",
      toAtomId: newAtom?.id,
      order: "single"
    });
    expect(freeformMolecule.structure).toBe("CCC");
  });

  it("bonds across molecule objects by merging them — a typed metal coordinates to its ligand", () => {
    // A drawn ethane and a text-typed naked Zn: two separate molecule objects.
    const withLigand = insertNativeSingleBondMolecule(createPhase4Document("Zinc Coordination"), { x: 300, y: 300 });
    const ligand = selectedMolecule(withLigand);
    const targetAtom = ligand.atoms.find((atom) => atom.id === "atom_002");
    if (!targetAtom) {
      throw new Error("Expected ligand atom.");
    }
    const znText = insertNativeTextObject(withLigand, { x: 460, y: 300 }, "Zn");
    const znTextObject = znText.pages[0].objects.find((object) => object.type === "text");
    const document = convertNativeTextObjectToAtom(znText, znTextObject?.id ?? "");
    const znMolecule = document.pages[0].objects.find((object): object is MoleculeObject =>
      object.type === "molecule" && object.atoms.some((atom) => atom.element === "Zn")
    );
    if (!znMolecule) {
      throw new Error("Expected zinc molecule object.");
    }
    expect(document.pages[0].objects.filter((object) => object.type === "molecule")).toHaveLength(2);

    // Dragging a dashed bond from the Zn onto the ligand atom merges the objects and bonds them.
    const bonded = applyFreeformSingleBondToolAtPoint(
      document,
      znMolecule.id,
      znMolecule.atoms[0].id,
      { x: targetAtom.x, y: targetAtom.y },
      { bondStyle: "dashed" }
    );
    const molecules = bonded.pages[0].objects.filter((object): object is MoleculeObject => object.type === "molecule");
    expect(molecules).toHaveLength(1);
    const merged = molecules[0];

    // Ids re-minted without collisions (both objects started at atom_001).
    expect(new Set(merged.atoms.map((atom) => atom.id)).size).toBe(merged.atoms.length);
    expect(new Set(merged.bonds.map((bond) => bond.id)).size).toBe(merged.bonds.length);
    const seamBond = merged.bonds.find((bond) => bond.display?.bondStyle === "dashed");
    const seamElements = [
      merged.atoms.find((atom) => atom.id === seamBond?.fromAtomId)?.element,
      merged.atoms.find((atom) => atom.id === seamBond?.toAtomId)?.element
    ].sort();
    expect(seamElements).toEqual(["C", "Zn"]);
    // The dashed coordinate bond is dative: no valence complaints anywhere, and the carbon
    // keeps its full hydrogen count (formula still counts ethane's six H plus the zinc).
    expect(nativeMoleculeInvalidAtomStates(merged)).toEqual([]);
    expect(merged.chemistry).toMatchObject({ formula: "C2H6Zn", atomCount: 3 });

    // The reverse drag (ligand atom onto the metal) merges the same way.
    const reverseBonded = applyFreeformSingleBondToolAtPoint(
      document,
      ligand.id,
      "atom_002",
      { x: znMolecule.atoms[0].x, y: znMolecule.atoms[0].y },
      { bondStyle: "dashed" }
    );
    const reverseMolecules = reverseBonded.pages[0].objects.filter((object): object is MoleculeObject => object.type === "molecule");
    expect(reverseMolecules).toHaveLength(1);
    expect(reverseMolecules[0].atoms.map((atom) => atom.element).sort()).toEqual(["C", "C", "Zn"]);
  });

  it("re-anchors charge marks from an absorbed molecule onto the merged host", () => {
    const withLigand = insertNativeSingleBondMolecule(createPhase4Document("Anchored Merge"), { x: 300, y: 300 });
    const ligand = selectedMolecule(withLigand);
    const znText = insertNativeTextObject(withLigand, { x: 460, y: 300 }, "Zn");
    const znTextObject = znText.pages[0].objects.find((object) => object.type === "text");
    const converted = convertNativeTextObjectToAtom(znText, znTextObject?.id ?? "");
    const znMolecule = converted.pages[0].objects.find((object): object is MoleculeObject =>
      object.type === "molecule" && object.atoms.some((atom) => atom.element === "Zn")
    );
    if (!znMolecule) {
      throw new Error("Expected zinc molecule object.");
    }
    const document = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(converted, 1, {
      objectId: znMolecule.id,
      kind: "atom",
      atomId: znMolecule.atoms[0].id,
      distanceToPointer: 0
    }));
    const mark = document.pages[0].objects.find((object): object is ElectronMarkObject =>
      object.type === "electron-mark"
    );
    expect(mark?.anchor).toMatchObject({ objectId: znMolecule.id });

    // Drag from the ligand onto the Zn: the Zn molecule is absorbed, and the mark follows.
    const bonded = applyFreeformSingleBondToolAtPoint(
      document,
      ligand.id,
      "atom_002",
      { x: znMolecule.atoms[0].x, y: znMolecule.atoms[0].y },
      { bondStyle: "dashed" }
    );
    const mergedMark = bonded.pages[0].objects.find((object): object is ElectronMarkObject =>
      object.type === "electron-mark"
    );
    const merged = bonded.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule");
    const mergedZn = merged?.atoms.find((atom) => atom.element === "Zn");
    expect(mergedMark?.anchor).toMatchObject({ objectId: ligand.id, atomId: mergedZn?.id });
    expect(mergedZn).toMatchObject({ formalCharge: 1 });
  });

  it("fits Copy As page bounds to a rotated charge mark's upright frame", () => {
    const pageId = createPhase4Document("Charge copy bounds").pages[0].id;
    const chargeMark = (rotation: number): ElectronMarkObject => ({
      id: "charge_copy_bounds", type: "electron-mark", x: 200, y: 160, width: 40, height: 10, rotation,
      style: {}, markKind: "charge", anchor: { kind: "point", point: { x: 220, y: 165 } }, charge: 1
    });
    const scopedSize = (rotation: number) => {
      const document = selectAllDocumentObjects(applyPatches(createPhase4Document("Charge copy bounds"),
        [{ op: "addObject", pageId, object: chargeMark(rotation) }]), pageId);
      const page = copyAsScopedDocument(document).pages[0];
      return { width: page.width, height: page.height };
    };
    // The glyph is drawn upright, so a 45-degree stored rotation must not widen the crop.
    expect(scopedSize(45)).toEqual({ width: 40 + 32, height: 10 + 32 });
    expect(scopedSize(45)).toEqual(scopedSize(0));
  });

  it("stacks the charge tool into multi-magnitude marks — a Zn earns its 2+", () => {
    const withLigand = insertNativeSingleBondMolecule(createPhase4Document("Zinc 2+"), { x: 300, y: 300 });
    const znText = insertNativeTextObject(withLigand, { x: 460, y: 300 }, "Zn");
    const znTextObject = znText.pages[0].objects.find((object) => object.type === "text");
    const converted = convertNativeTextObjectToAtom(znText, znTextObject?.id ?? "");
    const znMolecule = converted.pages[0].objects.find((object): object is MoleculeObject =>
      object.type === "molecule" && object.atoms.some((atom) => atom.element === "Zn")
    );
    if (!znMolecule) {
      throw new Error("Expected zinc molecule.");
    }
    const target = { objectId: znMolecule.id, kind: "atom" as const, atomId: znMolecule.atoms[0].id, distanceToPointer: 0 };
    const marks = (document: ChemDraftDocument) =>
      document.pages[0].objects.filter((object): object is ElectronMarkObject =>
        object.type === "electron-mark" && object.markKind === "charge"
      );

    // First + places the mark; the second + bumps the SAME mark to 2+ instead of stacking a twin.
    const once = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(converted, 1, target));
    const twice = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(once, 1, target));
    expect(marks(twice)).toHaveLength(1);
    expect(marks(twice)[0]).toMatchObject({ charge: 2 });
    const chargedZn = (twice.pages[0].objects.find((object): object is MoleculeObject =>
      object.id === znMolecule.id
    ))?.atoms[0];
    expect(chargedZn).toMatchObject({ element: "Zn", formalCharge: 2, markCharge: 2 });

    // − steps back down, and the final − removes the mark entirely.
    const down = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(twice, -1, target));
    expect(marks(down)[0]).toMatchObject({ charge: 1 });
    const cleared = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(down, -1, target));
    expect(marks(cleared)).toHaveLength(0);

    // A metal keeps its charge even when covalently bonded: merge Zn onto the ligand with a
    // SOLID bond, re-apply 2+, and the association still holds (variable oxidation states).
    const ligand = selectedMolecule(withLigand);
    const bonded = applyFreeformSingleBondToolAtPoint(
      converted,
      znMolecule.id,
      znMolecule.atoms[0].id,
      { x: ligand.atoms.find((atom) => atom.id === "atom_002")?.x ?? 0, y: ligand.atoms.find((atom) => atom.id === "atom_002")?.y ?? 0 }
    );
    const merged = bonded.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule");
    const mergedZn = merged?.atoms.find((atom) => atom.element === "Zn");
    if (!merged || !mergedZn) {
      throw new Error("Expected merged zinc.");
    }
    const mergedTarget = { objectId: merged.id, kind: "atom" as const, atomId: mergedZn.id, distanceToPointer: 0 };
    const charged = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(
      reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(bonded, 1, mergedTarget)),
      1,
      mergedTarget
    ));
    const solidBondedZn = charged.pages[0].objects
      .filter((object): object is MoleculeObject => object.type === "molecule")[0]
      ?.atoms.find((atom) => atom.element === "Zn");
    expect(solidBondedZn).toMatchObject({ formalCharge: 2 });
  });

  it("keeps unsupported stacked charges on their intended atoms with warnings", () => {
    const chargeMarks = (document: ChemDraftDocument) =>
      document.pages[0].objects.filter((object): object is ElectronMarkObject =>
        object.type === "electron-mark" && object.markKind === "charge"
      );

    // Unsupported charges land; reconciliation must retain the same atom and mark.
    const ethane = insertNativeSingleBondMolecule(createPhase4Document("Stack Refusal"), { x: 300, y: 300 });
    const methane = applyNativeMoleculeDeleteTarget(ethane, {
      objectId: selectedMolecule(ethane).id, kind: "bond", bondId: "bond_001",
      fromAtomId: "atom_001", toAtomId: "atom_002", terminalAtomId: "atom_002", distanceToPointer: 0
    });
    const carbon = { objectId: selectedMolecule(methane).id, kind: "atom" as const, atomId: "atom_001", distanceToPointer: 0 };
    let document = methane;
    for (let press = 0; press < 4; press += 1) {
      expect(nativeChargeStackRefusal(document, 1, carbon)).toBeUndefined();
      document = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(document, 1, carbon));
    }
    expect(moleculeById(document, carbon.objectId).atoms[0]).toMatchObject({ formalCharge: 4, markCharge: 4 });
    expect(nativeChargeStackRefusal(document, 1, carbon)).toBeUndefined();
    document = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(document, 1, carbon));
    expect(moleculeById(document, carbon.objectId).atoms[0]).toMatchObject({ formalCharge: 5, markCharge: 5 });
    expect(nativeMoleculeInvalidAtomStates(moleculeById(document, carbon.objectId))).toHaveLength(1);
    // The mark keeps its anchor, and minus still steps down.
    expect(chargeMarks(document)[0].anchor.kind).toBe("atom");
    expect(nativeChargeStackRefusal(document, -1, carbon)).toBeUndefined();

    // Ammonium becomes N2+ on the second press, retaining all four bonds and its anchor.
    const quaternary = [-120, 120, 180].reduce(
      (current, angle) => growFromAtom(current, "atom_001", angle),
      insertNativeSingleBondMolecule(createPhase4Document("Ammonium Refusal"), { x: 300, y: 300 })
    );
    const nitrogenDocument = setNativeAtomElement(quaternary, "atom_001", "N");
    const nitrogen = { objectId: selectedMolecule(nitrogenDocument).id, kind: "atom" as const, atomId: "atom_001", distanceToPointer: 0 };
    const ammonium = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(nitrogenDocument, 1, nitrogen));
    expect(moleculeById(ammonium, nitrogen.objectId).atoms.find((atom) => atom.id === "atom_001")).toMatchObject({ formalCharge: 1 });
    expect(nativeMoleculeInvalidAtomStates(moleculeById(ammonium, nitrogen.objectId))).toEqual([]);
    expect(nativeChargeStackRefusal(ammonium, 1, nitrogen)).toBeUndefined();
    const twice = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(ammonium, 1, nitrogen));
    expect(moleculeById(twice, nitrogen.objectId).atoms.find((atom) => atom.id === nitrogen.atomId))
      .toMatchObject({ formalCharge: 2, markCharge: 2 });
    expect(nativeMoleculeInvalidAtomStates(moleculeById(twice, nitrogen.objectId)).map(state => state.atomId)).toContain(nitrogen.atomId);
    expect(chargeMarks(twice)).toHaveLength(1);
    expect(chargeMarks(twice)[0].anchor).toMatchObject({ kind: "atom", atomId: nitrogen.atomId });
  });

  it("never bumps a mark that belongs to a neighbouring atom", () => {
    // A three-bond centre in 120° geometry: its mark lands at the growth slot, one bond length
    // from the centre AND one bond length from two neighbours — inside the association radius.
    // Pressing − on such a neighbour used to find the centre's ⊕ through the proximity
    // fallback, sum +1 + (−1) = 0, and DELETE it; the neighbour never got its charge.
    const center = [-120, 120].reduce(
      (current, angle) => growFromAtom(current, "atom_001", angle),
      insertNativeSingleBondMolecule(createPhase4Document("Neighbour Mark"), { x: 300, y: 300 })
    );
    const molecule = selectedMolecule(center);
    const centerTarget = { objectId: molecule.id, kind: "atom" as const, atomId: "atom_001", distanceToPointer: 0 };
    const charged = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(center, 1, centerTarget));
    const centerMark = charged.pages[0].objects.find((object): object is ElectronMarkObject =>
      object.type === "electron-mark" && object.markKind === "charge"
    );
    if (!centerMark) {
      throw new Error("Expected the centre's charge mark.");
    }

    // The precondition that makes this test mean something: a neighbour really is in radius.
    const markCenter = nativeChargeMarkCenter(centerMark);
    const radius = Math.max(nativeChargeAssociationRadiusPx, nativeBondLengthPx * 1.15);
    const neighbour = moleculeById(charged, molecule.id).atoms
      .filter((atom) => atom.id !== "atom_001")
      .map((atom) => ({ atom, gap: Math.hypot(atom.x - markCenter.x, atom.y - markCenter.y) }))
      .sort((left, right) => left.gap - right.gap)[0];
    expect(neighbour.gap).toBeLessThanOrEqual(radius);

    const pressed = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(charged, -1, {
      objectId: molecule.id, kind: "atom", atomId: neighbour.atom.id, distanceToPointer: 0
    }));
    const marks = pressed.pages[0].objects.filter((object): object is ElectronMarkObject =>
      object.type === "electron-mark" && object.markKind === "charge"
    );
    expect(marks).toHaveLength(2);
    expect(moleculeById(pressed, molecule.id).atoms.find((atom) => atom.id === "atom_001")).toMatchObject({ formalCharge: 1 });
    expect(moleculeById(pressed, molecule.id).atoms.find((atom) => atom.id === neighbour.atom.id)).toMatchObject({ formalCharge: -1 });
  });

  it("stacking a radical ion back to neutral leaves its unpaired electron behind as a radical dot", () => {
    const seed = () => {
      const text = insertNativeTextObject(createPhase4Document("Radical To Zero"), { x: 300, y: 300 }, "Zn");
      const textObject = text.pages[0].objects.find((object) => object.type === "text");
      const seeded = convertNativeTextObjectToAtom(text, textObject?.id ?? "");
      const molecule = selectedMolecule(seeded);
      return { seeded, target: { objectId: molecule.id, kind: "atom" as const, atomId: molecule.atoms[0].id, distanceToPointer: 0 } };
    };
    const marksOf = (document: ChemDraftDocument) => document.pages[0].objects.filter((object): object is ElectronMarkObject =>
      object.type === "electron-mark"
    );
    const stack = (document: ChemDraftDocument, spec: Parameters<typeof applyChargeToolAtNativeAtom>[1], target: NativeMoleculeDeleteTarget) =>
      reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(document, spec, target));

    // •+ then −: the charge goes, the electron stays. Removing the mark outright used to take the
    // unpaired electron with it, which no press asked for.
    const radical = seed();
    let document = stack(radical.seeded, { kind: "charge", charge: 1, radical: true }, radical.target);
    document = stack(document, -1, radical.target);
    expect(marksOf(document).map((mark) => mark.markKind)).toEqual(["radical-dot"]);
    expect(marksOf(document)[0]!.anchor).toMatchObject({ kind: "atom", atomId: radical.target.atomId });
    expect(moleculeById(document, radical.target.objectId).atoms[0]).toMatchObject({ formalCharge: 0, markRadicals: 1 });

    // A plain ⊕ stacked back to neutral leaves nothing behind, as before.
    const plain = seed();
    document = stack(plain.seeded, 1, plain.target);
    document = stack(document, -1, plain.target);
    expect(marksOf(document)).toHaveLength(0);
    expect(moleculeById(document, plain.target.objectId).atoms[0]).toMatchObject({ formalCharge: 0 });
  });

  it("moves only the magnitude when stacking — the mark keeps its own identity", () => {
    const zincDocument = () => {
      const text = insertNativeTextObject(createPhase4Document("Mark Identity"), { x: 300, y: 300 }, "Zn");
      const textObject = text.pages[0].objects.find((object) => object.type === "text");
      const seeded = convertNativeTextObjectToAtom(text, textObject?.id ?? "");
      const molecule = selectedMolecule(seeded);
      return { seeded, target: { objectId: molecule.id, kind: "atom" as const, atomId: molecule.atoms[0].id, distanceToPointer: 0 } };
    };
    const onlyMark = (document: ChemDraftDocument) => {
      const marks = document.pages[0].objects.filter((object): object is ElectronMarkObject =>
        object.type === "electron-mark" && object.markKind === "charge"
      );
      expect(marks).toHaveLength(1);
      return marks[0];
    };
    const stack = (document: ChemDraftDocument, spec: Parameters<typeof applyChargeToolAtNativeAtom>[1], target: NativeMoleculeDeleteTarget) =>
      reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(document, spec, target));

    // A radical cation bumped by the plain + tool stays a radical: the press adds charge, it
    // does not take the unpaired electron away.
    const radicalFirst = zincDocument();
    let document = stack(radicalFirst.seeded, { kind: "charge", charge: 1, radical: true }, radicalFirst.target);
    document = stack(document, 1, radicalFirst.target);
    expect(onlyMark(document)).toMatchObject({ charge: 2, radical: true });
    expect(moleculeById(document, radicalFirst.target.objectId).atoms[0]).toMatchObject({ formalCharge: 2, markRadicals: 1 });

    // A plain ⊕ bumped by the •+ tool stays plain: the press must never add an unpaired
    // electron — and a bonding slot — to an atom that did not have one.
    const plainFirst = zincDocument();
    document = stack(plainFirst.seeded, 1, plainFirst.target);
    document = stack(document, { kind: "charge", charge: 1, radical: true }, plainFirst.target);
    expect(onlyMark(document)).toMatchObject({ charge: 2 });
    expect(onlyMark(document).radical).toBeUndefined();
    expect(moleculeById(document, plainFirst.target.objectId).atoms[0].markRadicals ?? 0).toBe(0);

    // An uncircled sign bumped by the default (circled) tool keeps its style.
    const uncircled = zincDocument();
    document = stack(uncircled.seeded, { kind: "charge", charge: 1, chargeStyle: "plain" }, uncircled.target);
    document = stack(document, 1, uncircled.target);
    expect(onlyMark(document)).toMatchObject({ charge: 2, chargeStyle: "plain" });
  });

  it("does not carry a dismissed valence warning onto a relabelled atom", () => {
    // Three bonds on atom_001, labelled F with the text tool: flagged, then dismissed.
    const threeBonds = [-120, 120].reduce(
      (current, angle) => growFromAtom(current, "atom_001", angle),
      insertNativeSingleBondMolecule(createPhase4Document("Dismissal Scope"), { x: 300, y: 300 })
    );
    const fluorine = setNativeAtomElement(threeBonds, "atom_001", "F", { literal: true });
    const target = { objectId: selectedMolecule(fluorine).id, kind: "atom" as const, atomId: "atom_001", distanceToPointer: 0 };
    expect(nativeMoleculeInvalidAtomStates(selectedMolecule(fluorine)).map((state) => state.atomId)).toEqual(["atom_001"]);
    const dismissed = applyNativeAtomWarningSuppression(fluorine, target, true);
    expect(nativeMoleculeInvalidAtomStates(selectedMolecule(dismissed))).toEqual([
      expect.objectContaining({ atomId: "atom_001", valid: false, warningSuppressed: true })
    ]);

    // Relabelled to a (still invalid) three-bond oxygen: a different atom, its own badge. The
    // dismissal used to ride along and silence an error the user never saw, for good.
    const oxygen = setNativeAtomElement(dismissed, "atom_001", "O", { literal: true });
    const oxygenAtom = selectedMolecule(oxygen).atoms.find((atom) => atom.id === "atom_001");
    expect(oxygenAtom).toMatchObject({ element: "O" });
    expect(oxygenAtom?.warningSuppressed).toBeUndefined();
    expect(nativeMoleculeInvalidAtomStates(selectedMolecule(oxygen)).map((state) => state.atomId)).toEqual(["atom_001"]);

    // Retyping the SAME element changes nothing about the atom, so the dismissal stays.
    const retyped = setNativeAtomElement(dismissed, "atom_001", "F", { literal: true });
    expect(selectedMolecule(retyped).atoms.find((atom) => atom.id === "atom_001")?.warningSuppressed).toBe(true);

    // Delete-to-carbon is a relabel too: the skeleton carbon starts with a clean slate.
    const cleared = selectedMolecule(applyNativeAtomLabelClearTarget(dismissed, target));
    expect(cleared.atoms.find((atom) => atom.id === "atom_001")).toMatchObject({ element: "C" });
    expect(cleared.atoms.find((atom) => atom.id === "atom_001")?.warningSuppressed).toBeUndefined();
  });

  it("leaves a bond-less labelled atom for the atom delete instead of turning it into methane", () => {
    // A typed "Zn" is a one-atom molecule. Delete used to strip the label to a bare carbon — which
    // draws as CH4 — and only a second Delete removed it.
    const znText = insertNativeTextObject(createPhase4Document("Naked Delete"), { x: 300, y: 300 }, "Zn");
    const znTextObject = znText.pages[0].objects.find((object) => object.type === "text");
    const document = convertNativeTextObjectToAtom(znText, znTextObject?.id ?? "");
    const molecule = selectedMolecule(document);
    const target = { objectId: molecule.id, kind: "atom" as const, atomId: molecule.atoms[0].id, distanceToPointer: 0 };
    expect(nativeAtomHasExplicitLabel(molecule.atoms[0])).toBe(true);
    expect(applyNativeAtomLabelClearTarget(document, target)).toBe(document);
    // The real delete the caller falls through to removes the atom outright.
    const deleted = applyNativeMoleculeDeleteTarget(document, target);
    expect(deleted.pages[0].objects.some((object) => object.id === molecule.id && object.type === "molecule"
      && (object as MoleculeObject).atoms.length > 0)).toBe(false);
  });

  it("weighs every element the formula lists — no atom is silently skipped", () => {
    // CH3Li: the L hotkey's lithium used to weigh nothing (a 32% error), the formula still said CH3Li.
    const ethane = insertNativeSingleBondMolecule(createPhase4Document("Alkali Mass"), { x: 300, y: 300 });
    const methyllithium = selectedMolecule(setNativeAtomElement(ethane, "atom_002", "Li"));
    expect(methyllithium.chemistry).toMatchObject({ formula: "CH3Li", averageMass: 21.975, exactMass: 22.03948 });

    // An MgBr nickname counts Mg + Br through the condensed-label parser and now weighs both.
    const grignard = selectedMolecule(setNativeAtomElement(ethane, "atom_002", "MgBr"));
    expect(grignard.chemistry).toMatchObject({ averageMass: 119.244, exactMass: 117.92685 });

    // The table is complete over the parser's element list; a symbol it lacked would throw
    // rather than weigh nothing.
    nativeElementSymbols.forEach((symbol) => {
      const mass = nativeElementMass(symbol);
      expect(mass.average).toBeGreaterThan(0);
      expect(mass.exact).toBeGreaterThan(0);
    });
    expect(() => nativeElementMass("Xx")).toThrow(/No atomic mass/);
  });

  it("judges a bond-order change next to a dative bond with the dative bond counting for nothing, and never raises the dative bond itself", () => {
    // An N with two covalent bonds, then a dashed (dative) bond to a Zn.
    const threeBonds = growFromAtom(
      insertNativeSingleBondMolecule(createPhase4Document("Dative Order"), { x: 300, y: 300 }),
      "atom_001",
      -120
    );
    const nitrogen = setNativeAtomElement(threeBonds, "atom_001", "N");
    const ligand = selectedMolecule(nitrogen);
    const znText = insertNativeTextObject(nitrogen, { x: 300, y: 180 }, "Zn");
    const znTextObject = znText.pages[0].objects.find((object) => object.type === "text");
    const converted = convertNativeTextObjectToAtom(znText, znTextObject?.id ?? "");
    const zn = converted.pages[0].objects.find((object): object is MoleculeObject =>
      object.type === "molecule" && object.atoms.some((atom) => atom.element === "Zn")
    );
    if (!zn) {
      throw new Error("Expected zinc molecule.");
    }
    const complex = applyFreeformSingleBondToolAtPoint(converted, ligand.id, "atom_001", { x: zn.atoms[0].x, y: zn.atoms[0].y }, { bondStyle: "dashed" });
    const merged = moleculeById(complex, ligand.id);
    const dative = merged.bonds.find((bond) => bond.display?.bondStyle === "dashed");
    if (!dative) {
      throw new Error("Expected the dashed bond.");
    }
    expect(nativeMoleculeInvalidAtomStates(merged)).toEqual([]);

    // A covalent bond on that N can go to double: the N reads as a valid neutral =N– with the
    // dative bond contributing 0 before and after (the old arithmetic counted it into the usage
    // map as 0 and then subtracted a real order from it, and asked the neutral-valence table about
    // the Zn, refusing every bond that touched a metal).
    const covalent = merged.bonds.find((bond) => bond.display?.bondStyle !== "dashed" && (bond.fromAtomId === "atom_001" || bond.toAtomId === "atom_001"));
    if (!covalent) {
      throw new Error("Expected a covalent bond on the nitrogen.");
    }
    const raised = applyNativeMoleculeBondOrderValueTarget(complex, {
      objectId: ligand.id, kind: "bond", bondId: covalent.id, fromAtomId: covalent.fromAtomId, toAtomId: covalent.toAtomId,
      terminalAtomId: covalent.toAtomId, distanceToPointer: 0
    }, "double");
    expect(raised).not.toBe(complex);
    expect(moleculeById(raised, ligand.id).bonds.find((bond) => bond.id === covalent.id)).toMatchObject({ order: "double" });
    expect(nativeMoleculeInvalidAtomStates(moleculeById(raised, ligand.id))).toEqual([]);

    // An explicit ordinary-order request also converts a bond to a metal, dropping its dative style.
    const dativeRaised = applyNativeMoleculeBondOrderValueTarget(complex, {
      objectId: ligand.id, kind: "bond", bondId: dative.id, fromAtomId: dative.fromAtomId, toAtomId: dative.toAtomId,
      terminalAtomId: dative.toAtomId, distanceToPointer: 0
    }, "double");
    expect(moleculeById(dativeRaised, ligand.id).bonds.find(bond => bond.id === dative.id))
      .toMatchObject({ order: "double" });
    expect(moleculeById(dativeRaised, ligand.id).bonds.find(bond => bond.id === dative.id)?.display?.bondStyle).toBeUndefined();
  });

  it("lands a bond-order change that invalidates an endpoint, including a suppressed warning", () => {
    // A neutral N with three covalent bonds: raising any of them to double needs an N⁺.
    const threeBonds = [-120, 120].reduce(
      (current, angle) => growFromAtom(current, "atom_001", angle),
      insertNativeSingleBondMolecule(createPhase4Document("Order Refusal"), { x: 300, y: 300 })
    );
    const nitrogen = setNativeAtomElement(threeBonds, "atom_001", "N");
    const molecule = selectedMolecule(nitrogen);
    const bond = molecule.bonds.find((candidate) => candidate.id === "bond_001")!;
    const target = {
      objectId: molecule.id, kind: "bond" as const, bondId: bond.id, fromAtomId: bond.fromAtomId, toAtomId: bond.toAtomId,
      terminalAtomId: bond.toAtomId, distanceToPointer: 0
    };
    const doubled = selectedMolecule(applyNativeMoleculeBondOrderValueTarget(nitrogen, target, "double"));
    expect(moleculeBond(doubled, bond.id).order).toBe("double");
    expect(nativeMoleculeInvalidAtomStates(doubled).map(state => state.atomId)).toEqual(["atom_001"]);

    // Suppression hides only the badge; the requested order and raw warning still land.
    const dismissed = applyNativeAtomWarningSuppression(nitrogen, { objectId: molecule.id, kind: "atom", atomId: "atom_001", distanceToPointer: 0 }, true);
    expect(selectedMolecule(dismissed).atoms.find((atom) => atom.id === "atom_001")?.warningSuppressed).toBe(true);
    const hidden = selectedMolecule(applyNativeMoleculeBondOrderValueTarget(dismissed, target, "double"));
    expect(moleculeBond(hidden, bond.id).order).toBe("double");
    expect(hidden.chemistry?.warnings.some(warning => warning.code === "chemistry.invalid_valence")).toBe(true);

    // An endpoint that is ALREADY flagged stays editable: a typed lone "N" with one bond is
    // hypovalent before and after, so the change breaks nothing and goes through.
    const ethane = insertNativeSingleBondMolecule(createPhase4Document("Already Flagged"), { x: 300, y: 300 });
    const literal = setNativeAtomElement(ethane, "atom_001", "N", { literal: true });
    const literalMolecule = selectedMolecule(literal);
    expect(nativeMoleculeInvalidAtomStates(literalMolecule).map((state) => state.atomId)).toEqual(["atom_001"]);
    const literalBond = literalMolecule.bonds[0]!;
    const raised = applyNativeMoleculeBondOrderValueTarget(literal, {
      objectId: literalMolecule.id, kind: "bond", bondId: literalBond.id, fromAtomId: literalBond.fromAtomId,
      toAtomId: literalBond.toAtomId, terminalAtomId: literalBond.toAtomId, distanceToPointer: 0
    }, "double");
    expect(moleculeById(raised, literalMolecule.id).bonds[0]).toMatchObject({ order: "double" });
  });

  it("drops a dismissal when the same element is retyped under the other label rule", () => {
    // A typed lone "N" is judged as spelled (hypovalent, flagged); the n hotkey's N fills with
    // hydrogens. Same symbol, different rule — a dismissal made under one must not silence the other.
    const nText = insertNativeTextObject(createPhase4Document("Literal Flip"), { x: 300, y: 300 }, "N");
    const textObject = nText.pages[0].objects.find((object) => object.type === "text");
    const document = convertNativeTextObjectToAtom(nText, textObject?.id ?? "");
    const molecule = selectedMolecule(document);
    const target = { objectId: molecule.id, kind: "atom" as const, atomId: "atom_001", distanceToPointer: 0 };
    const dismissed = applyNativeAtomWarningSuppression(document, target, true);
    expect(selectedMolecule(dismissed).atoms[0]).toMatchObject({ labelLiteral: true, warningSuppressed: true });

    const skeletal = setNativeAtomElement(dismissed, "atom_001", "N");
    expect(skeletal).not.toBe(dismissed);
    expect(selectedMolecule(skeletal).atoms[0].labelLiteral).toBeUndefined();
    expect(selectedMolecule(skeletal).atoms[0].warningSuppressed).toBeUndefined();
  });

  it("refuses to flatten a wedged drawing with more abbreviated labels than the read-back can tell apart", () => {
    const identity: Parameters<typeof flattenSpunMolecule>[3] = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    const starWith = (labelCount: number): MoleculeObject => {
      // A wedged center whose substituents and a tail chain carry `labelCount` distinct
      // abbreviations ("Abv1"…): nothing an element table knows.
      const atoms: MoleculeObject["atoms"] = [
        { id: "center", element: "C", x: 300, y: 300, formalCharge: 0 },
        { id: "cl", element: "Cl", x: 340, y: 300, formalCharge: 0 }
      ];
      const bonds: MoleculeObject["bonds"] = [
        { id: "wedge", fromAtomId: "center", toAtomId: "cl", order: "single", display: { bondStyle: "wedge" } }
      ];
      let previous = "center";
      for (let index = 1; index <= labelCount; index += 1) {
        const id = `abv${index}`;
        atoms.push({ id, element: `Abv${index}`, x: 300 - index * 30, y: 300 + (index % 2) * 20, formalCharge: 0 });
        bonds.push({ id: `b${index}`, fromAtomId: previous, toAtomId: id, order: "single" });
        previous = id;
      }
      return benzeneRingMolecule({ id: "mol_abv", atoms, bonds, structure: "" });
    };
    const flattenOf = (mol: MoleculeObject) => {
      const base = createPhase4Document("Label Limit");
      const document = applyPatches(base, [
        { op: "addObject", pageId: base.pages[0].id, object: mol },
        { op: "setSelection", pageId: base.pages[0].id, objectIds: [mol.id] }
      ]);
      return flattenSpunMolecule(document, mol.id, new Float64Array(mol.atoms.length * 3), identity);
    };

    const seventeen = flattenOf(starWith(stereoPerceptionDistinctLabelLimit + 1));
    expect(seventeen.status).toBe("refused");
    expect(seventeen.refusalReasons.join()).toMatch(/17 distinct abbreviated labels/);
    // At the limit this gate stays open (whatever the zeroed conformer does further on).
    expect(flattenOf(starWith(stereoPerceptionDistinctLabelLimit)).refusalReasons.join()).not.toMatch(/abbreviated labels/);
  });

  it("carries every per-atom, per-bond and per-ring style override of an absorbed molecule", () => {
    const base = createPhase4Document("Merge Styles");
    const ring = benzeneRingMolecule();
    const ringKey = "bond_001|bond_002|bond_003|bond_004|bond_005|bond_006";
    const withRing = applyPatches(base, [
      { op: "addObject", pageId: base.pages[0].id, object: ring },
      { op: "setSelection", pageId: base.pages[0].id, objectIds: [ring.id] }
    ]);
    const styledRing = applyMoleculeRingFillColor(
      applyPatches(withRing, [{
        op: "updateObject", objectId: ring.id,
        changes: { style: {
          ...ring.style,
          atomLabelColors: { atom_002: "#c75c12" },
          atomLabelFontSizes: { atom_002: 18 },
          atomIndicatorShowAtomNumbersByAtomId: { atom_003: true },
          bondBoldWidths: { bond_001: 4.5 },
          bondColors: { bond_004: "#1f5fbf" },
          bondIndicatorShowQueryByBondId: { bond_005: false }
        } }
      }]),
      { objectId: ring.id, kind: "ring", ringKey },
      "#d02626"
    );
    const ringStyleBefore = (moleculeById(styledRing, ring.id).style.ringStyles as Record<string, unknown>)[ringKey];
    expect(ringStyleBefore).toBeDefined();

    // The host: an ethane far from the ring, with a per-bond override of its own that must survive.
    const withEthane = insertNativeSingleBondMolecule(styledRing, { x: 560, y: 560 });
    const ethane = selectedMolecule(withEthane);
    const hostStyled = applyPatches(withEthane, [{
      op: "updateObject", objectId: ethane.id,
      changes: { style: { ...ethane.style, bondBoldWidths: { bond_001: 2.5 } } }
    }]);

    // Drag a bond from the ethane onto ring atom_001: the ring is absorbed into the ethane.
    const ringAtom = ring.atoms[0];
    const bonded = applyFreeformSingleBondToolAtPoint(hostStyled, ethane.id, "atom_002", { x: ringAtom.x, y: ringAtom.y });
    expect(bonded.pages[0].objects.some((object) => object.id === ring.id)).toBe(false);
    const merged = moleculeById(bonded, ethane.id);
    expect(merged.atoms).toHaveLength(8);
    const mergedAtomIds = new Set(merged.atoms.map((atom) => atom.id));
    const mergedBondIds = new Set(merged.bonds.map((bond) => bond.id));
    const style = merged.style as Record<string, Record<string, unknown>>;

    // Each absorbed map arrives keyed by the ring parts' NEW ids (never the colliding old ones),
    // with the value intact. Before, only the two colour maps did; the rest vanished.
    const onlyEntry = (map: Record<string, unknown> | undefined, ids: Set<string>, excluded?: string) => {
      const entries = Object.entries(map ?? {}).filter(([id]) => id !== excluded);
      expect(entries).toHaveLength(1);
      expect(ids.has(entries[0]![0])).toBe(true);
      return entries[0]!;
    };
    expect(onlyEntry(style.atomLabelColors, mergedAtomIds)[1]).toBe("#c75c12");
    expect(onlyEntry(style.atomLabelFontSizes, mergedAtomIds)[1]).toBe(18);
    expect(onlyEntry(style.atomIndicatorShowAtomNumbersByAtomId, mergedAtomIds)[1]).toBe(true);
    expect(onlyEntry(style.bondColors, mergedBondIds)[1]).toBe("#1f5fbf");
    expect(onlyEntry(style.bondIndicatorShowQueryByBondId, mergedBondIds)[1]).toBe(false);
    // The font size and colour landed on the same (relabelled) atom, as they started.
    expect(Object.keys(style.atomLabelFontSizes!)).toEqual(Object.keys(style.atomLabelColors!));
    // The host's own per-bond entry is kept beside the absorbed one.
    expect(style.bondBoldWidths!.bond_001).toBe(2.5);
    expect(onlyEntry(style.bondBoldWidths, mergedBondIds, "bond_001")[1]).toBe(4.5);

    // The ring style is re-keyed to the ring's new bond ids — the key the layout engine now
    // looks it up by — so the fill survives the merge instead of being pruned as stale.
    const mergedRing = nativeMoleculeRings(merged);
    expect(mergedRing).toHaveLength(1);
    expect(Object.keys(style.ringStyles!)).toEqual([mergedRing[0]!.ringKey]);
    expect(style.ringStyles![mergedRing[0]!.ringKey]).toEqual(ringStyleBefore);
    expect(mergedRing[0]!.ringKey).not.toBe(ringKey);
  });

  it("reports the ±9 stacking cap so the caller can name it instead of misreporting a refusal", () => {
    // A naked Zn atom: metals sit outside the covalent valence tables, so every increment through
    // ±9 is carried (a carbon is refused past +4 — see the valence-refusal test — and would never
    // reach the cap).
    const znTextDocument = insertNativeTextObject(createPhase4Document("Charge Cap"), { x: 300, y: 300 }, "Zn");
    const znTextObject = znTextDocument.pages[0].objects.find((object) => object.type === "text");
    const seeded = convertNativeTextObjectToAtom(znTextDocument, znTextObject?.id ?? "");
    const molecule = seeded.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule");
    if (!molecule) {
      throw new Error("Expected zinc molecule.");
    }
    const target = { objectId: molecule.id, kind: "atom" as const, atomId: molecule.atoms[0].id, distanceToPointer: 0 };

    // No mark yet: nothing to cap.
    expect(nativeAtomChargeStackAtCap(seeded, 1, target)).toBe(false);

    // Stack to the cap; each press is still legal through +9.
    let document = seeded;
    for (let press = 0; press < nativeChargeMarkMaxMagnitude; press += 1) {
      expect(nativeAtomChargeStackAtCap(document, 1, target)).toBe(false);
      const next = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(document, 1, target));
      expect(next).not.toBe(document);
      document = next;
    }
    const marks = document.pages[0].objects.filter((object): object is ElectronMarkObject =>
      object.type === "electron-mark" && object.markKind === "charge"
    );
    expect(marks).toHaveLength(1);
    expect(marks[0]).toMatchObject({ charge: nativeChargeMarkMaxMagnitude });

    // At +9: another + is the capped refusal (and the apply returns the document unchanged),
    // while − — which steps back down — is not capped.
    expect(nativeAtomChargeStackAtCap(document, 1, target)).toBe(true);
    expect(applyChargeToolAtNativeAtom(document, 1, target)).toBe(document);
    expect(nativeAtomChargeStackAtCap(document, -1, target)).toBe(false);

    // The mirror image at −9, and non-charge specs / non-atom targets never report a cap.
    let negative = seeded;
    for (let press = 0; press < nativeChargeMarkMaxMagnitude; press += 1) {
      negative = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(negative, -1, target));
    }
    expect(nativeAtomChargeStackAtCap(negative, -1, target)).toBe(true);
    expect(nativeAtomChargeStackAtCap(negative, 1, target)).toBe(false);
    expect(nativeAtomChargeStackAtCap(document, { kind: "lone-pair" }, target)).toBe(false);
    expect(nativeAtomChargeStackAtCap(document, 1, {
      objectId: molecule.id,
      kind: "bond",
      bondId: "bond_001",
      fromAtomId: "atom_001",
      toAtomId: "atom_002",
      distanceToPointer: 0
    })).toBe(false);
  });

  it("never bumps another molecule's charge mark through the proximity fallback", () => {
    // Two adjacent molecules in the tight geometry of a coordination complex: A's + mark sits
    // within the association radius of B's atom. Charging B's atom must create B's OWN mark —
    // the pre-fix fallback reached across all page objects and bumped A's mark to 2+ instead.
    const documentA = insertNativeSingleBondMolecule(createPhase4Document("Adjacent Charge Marks"), { x: 300, y: 300 });
    const moleculeA = selectedMolecule(documentA);
    const targetA = { objectId: moleculeA.id, kind: "atom" as const, atomId: "atom_002", distanceToPointer: 0 };
    const withMarkA = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(documentA, 1, targetA));
    const markA = withMarkA.pages[0].objects.find((object): object is ElectronMarkObject =>
      object.type === "electron-mark" && object.markKind === "charge"
    );
    if (!markA) {
      throw new Error("Expected molecule A's charge mark.");
    }
    const markACenter = {
      x: markA.x + nativeChargeMarkSizePx / 2,
      y: markA.y + nativeChargeMarkSizePx / 2
    };

    // B's atom_002 lands 23px right of A's mark — inside the association radius (≈25.3px at the
    // default 22px bond length), so the unfiltered proximity fallback would have found A's mark.
    const firstBondHalfAngle = ((180 - DefaultNativeDrawingStyle.chainAngleDegrees) / 2) * (Math.PI / 180);
    const halfDx = (nativeBondLengthPx / 2) * Math.cos(firstBondHalfAngle);
    const halfDy = (nativeBondLengthPx / 2) * Math.sin(firstBondHalfAngle);
    const withB = insertNativeSingleBondMolecule(withMarkA, {
      x: markACenter.x + 23 - halfDx,
      y: markACenter.y + halfDy
    });
    const moleculeB = withB.pages[0].objects.find((object): object is MoleculeObject =>
      object.type === "molecule" && object.id !== moleculeA.id
    );
    const atomB = moleculeB?.atoms.find((atom) => atom.id === "atom_002");
    if (!moleculeB || !atomB) {
      throw new Error("Expected second molecule.");
    }
    // Setup invariant: B's atom really is inside the radius of A's mark.
    expect(Math.hypot(atomB.x - markACenter.x, atomB.y - markACenter.y))
      .toBeLessThanOrEqual(nativeChargeAssociationRadiusPx);

    const charged = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(withB, 1, {
      objectId: moleculeB.id,
      kind: "atom",
      atomId: atomB.id,
      distanceToPointer: 0
    }));
    const marksAfter = charged.pages[0].objects.filter((object): object is ElectronMarkObject =>
      object.type === "electron-mark" && object.markKind === "charge"
    );

    // A's mark is untouched at 1+; B's atom gets its own anchored mark.
    expect(marksAfter).toHaveLength(2);
    expect(marksAfter.find((mark) => mark.id === markA.id)).toMatchObject({ charge: 1 });
    expect(marksAfter.find((mark) => mark.id !== markA.id)?.anchor)
      .toMatchObject({ kind: "atom", objectId: moleculeB.id, atomId: atomB.id });
    const moleculeAAfter = charged.pages[0].objects.find((object): object is MoleculeObject =>
      object.id === moleculeA.id
    );
    const moleculeBAfter = charged.pages[0].objects.find((object): object is MoleculeObject =>
      object.id === moleculeB.id
    );
    expect(moleculeAAfter?.atoms.find((atom) => atom.id === "atom_002")).toMatchObject({ formalCharge: 1 });
    expect(moleculeBAfter?.atoms.find((atom) => atom.id === atomB.id)).toMatchObject({ formalCharge: 1 });
  });

  it("clears and restores an atom's valence warning", () => {
    const znText = insertNativeTextObject(createPhase4Document("Warning Suppression"), { x: 300, y: 300 }, "N");
    const textObject = znText.pages[0].objects.find((object) => object.type === "text");
    const document = convertNativeTextObjectToAtom(znText, textObject?.id ?? "");
    const molecule = selectedMolecule(document);
    const target = { objectId: molecule.id, kind: "atom" as const, atomId: "atom_001", distanceToPointer: 0 };

    // The literal typed lone N is flagged...
    expect(nativeMoleculeInvalidAtomStates(molecule)).toHaveLength(1);
    expect(molecule.chemistry?.warnings).toHaveLength(1);

    // ...Clear Warning hides only the badge; raw validation and stored warnings remain...
    const cleared = applyNativeAtomWarningSuppression(document, target, true);
    const clearedMolecule = selectedMolecule(cleared);
    expect(clearedMolecule.atoms[0]).toMatchObject({ warningSuppressed: true });
    expect(nativeMoleculeInvalidAtomStates(clearedMolecule)).toEqual([
      expect.objectContaining({ valid: false, warningSuppressed: true })
    ]);
    expect(clearedMolecule.chemistry?.warnings).toEqual(molecule.chemistry?.warnings);

    // ...and Restore Warning brings it back.
    const restored = applyNativeAtomWarningSuppression(cleared, target, false);
    const restoredMolecule = selectedMolecule(restored);
    expect(restoredMolecule.atoms[0].warningSuppressed).toBeUndefined();
    expect(nativeMoleculeInvalidAtomStates(restoredMolecule)).toHaveLength(1);
  });

  it("clears warnings across a selection scope — whole molecule or just the selected atoms", () => {
    // Ethane with BOTH atoms literal-labeled N: two hypovalent flags in one molecule.
    const ethane = insertNativeSingleBondMolecule(createPhase4Document("Scoped Warnings"), { x: 300, y: 300 });
    const document = setNativeAtomElement(
      setNativeAtomElement(ethane, "atom_001", "N", { literal: true }),
      "atom_002",
      "N",
      { literal: true }
    );
    const molecule = selectedMolecule(document);
    expect(nativeMoleculeInvalidAtomStates(molecule)).toHaveLength(2);

    // Partial scope: only the listed atom is silenced; the other keeps its badge.
    const partial = applyNativeWarningSuppressionToScope(document, [{ objectId: molecule.id, atomIds: ["atom_001"] }], true);
    const partialMolecule = selectedMolecule(partial);
    expect(partialMolecule.atoms.find((atom) => atom.id === "atom_001")?.warningSuppressed).toBe(true);
    expect(partialMolecule.atoms.find((atom) => atom.id === "atom_002")?.warningSuppressed).toBeUndefined();
    expect(nativeMoleculeInvalidAtomStates(partialMolecule)).toMatchObject([
      { atomId: "atom_001", valid: false, warningSuppressed: true }, { atomId: "atom_002", valid: false }
    ]);

    // Whole-molecule scope: every badge hides, while both raw diagnostics remain.
    const whole = applyNativeWarningSuppressionToScope(document, [{ objectId: molecule.id }], true);
    expect(nativeMoleculeInvalidAtomStates(selectedMolecule(whole))).toHaveLength(2);
    expect(nativeMoleculeInvalidAtomStates(selectedMolecule(whole)).every(state => state.warningSuppressed)).toBe(true);
    const restored = applyNativeWarningSuppressionToScope(whole, [{ objectId: molecule.id }], false);
    expect(nativeMoleculeInvalidAtomStates(selectedMolecule(restored))).toHaveLength(2);

    // Clearing suppresses only atoms that CURRENTLY warn: a valid carbon in scope keeps its
    // voice for future mistakes.
    const mixed = setNativeAtomElement(document, "atom_002", "C");
    const mixedCleared = applyNativeWarningSuppressionToScope(mixed, [{ objectId: molecule.id }], true);
    const mixedMolecule = selectedMolecule(mixedCleared);
    expect(mixedMolecule.atoms.find((atom) => atom.id === "atom_001")?.warningSuppressed).toBe(true);
    expect(mixedMolecule.atoms.find((atom) => atom.id === "atom_002")?.warningSuppressed).toBeUndefined();
  });

  it("applies nickname labels verbatim and counts the group each one stands for", () => {
    const ethane = insertNativeSingleBondMolecule(createPhase4Document("Nickname Label"), { x: 300, y: 300 });

    // The label stays "Et" in the document and on the canvas; the chemistry reads the ethyl group
    // it names, so CH3–Et is propane, and its one bond fills the group's free valence.
    const ethyl = setNativeAtomElement(ethane, "atom_002", "Et");
    const ethylMolecule = selectedMolecule(ethyl);
    const ethylAtom = ethylMolecule.atoms.find((atom) => atom.id === "atom_002");
    expect(ethylAtom).toMatchObject({ element: "Et" });
    expect(atomDisplayLabel(ethylAtom!, ethylMolecule.bonds, undefined, ethylMolecule.atoms)).toBe("Et");
    expect(nativeMoleculeInvalidAtomStates(ethylMolecule)).toEqual([]);
    expect(ethylMolecule.chemistry).toMatchObject({ formula: "C3H8" });
    expect(ethylMolecule.structure).toBe("CCC");

    // Condensed nickname that spells real elements: CF3 counts in the formula.
    const trifluoromethyl = setNativeAtomElement(ethane, "atom_002", "CF3");
    expect(selectedMolecule(trifluoromethyl).chemistry).toMatchObject({ formula: "C2H3F3" });

    // "MgBr" parses as magnesium + bromine — the Grignard label carries its formula.
    const grignard = setNativeAtomElement(ethane, "atom_002", "MgBr");
    expect(selectedMolecule(grignard).chemistry).toMatchObject({ formula: "CH3BrMg" });
  });

  it("keeps an anchored charge when its atom is relabeled to a nickname", () => {
    const ethane = insertNativeSingleBondMolecule(createPhase4Document("Charged Nickname"), { x: 300, y: 300 });
    const molecule = selectedMolecule(ethane);
    const target = {
      objectId: molecule.id,
      kind: "atom" as const,
      atomId: "atom_002",
      distanceToPointer: 0
    };
    const charged = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(ethane, 1, target));
    const relabeled = reconcileNativeChargeMarks(applyNativeAtomElementTarget(charged, target, "Me"));
    const relabeledMolecule = moleculeById(relabeled, molecule.id);
    const mark = relabeled.pages[0].objects.find((object): object is ElectronMarkObject =>
      object.type === "electron-mark" && object.markKind === "charge"
    );

    expect(relabeledMolecule.atoms.find((atom) => atom.id === "atom_002")).toMatchObject({
      element: "Me",
      formalCharge: 1,
      markCharge: 1
    });
    expect(mark?.anchor).toMatchObject({ kind: "atom", objectId: molecule.id, atomId: "atom_002" });
  });

  it("associates a positive charge with an N3 nickname and writes the charged dummy atom", () => {
    const ethane = insertNativeSingleBondMolecule(createPhase4Document("Charged N3"), { x: 300, y: 300 });
    const labeled = setNativeAtomElement(ethane, "atom_002", "N3");
    const molecule = selectedMolecule(labeled);
    const charged = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(labeled, 1, {
      objectId: molecule.id,
      kind: "atom",
      atomId: "atom_002",
      distanceToPointer: 0
    }));
    const chargedMolecule = moleculeById(charged, molecule.id);

    expect(chargedMolecule.atoms.find((atom) => atom.id === "atom_002")).toMatchObject({
      element: "N3",
      formalCharge: 1,
      markCharge: 1
    });
    expect(nativeSingleBondGraphSmiles(chargedMolecule.atoms, chargedMolecule.bonds)).toBe("C[*+]");
  });

  it("retains a third positive charge on a two-bond carbon with a warning", () => {
    const propane = growFromAtom(
      insertNativeSingleBondMolecule(createPhase4Document("Carbon Charge Refusal"), { x: 300, y: 300 }),
      "atom_002",
      0
    );
    const molecule = selectedMolecule(propane);
    const target = {
      objectId: molecule.id,
      kind: "atom" as const,
      atomId: "atom_002",
      distanceToPointer: 0
    };
    const once = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(propane, 1, target));
    const twice = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(once, 1, target));
    // The third charge stays on the same carbon, even though it is unsupported.
    const thirdAttempt = applyChargeToolAtNativeAtom(twice, 1, target);
    expect(thirdAttempt).not.toBe(twice);
    expect(nativeChargeStackRefusal(twice, 1, target)).toBeUndefined();
    const carbon = moleculeById(reconcileNativeChargeMarks(thirdAttempt), molecule.id).atoms.find((atom) => atom.id === "atom_002");
    const mark = thirdAttempt.pages[0].objects.find((object): object is ElectronMarkObject =>
      object.type === "electron-mark" && object.markKind === "charge"
    );

    expect(moleculeById(twice, molecule.id).atoms.find((atom) => atom.id === "atom_002")).toMatchObject({ formalCharge: 2 });
    expect(carbon).toMatchObject({ element: "C", formalCharge: 3, markCharge: 3 });
    expect(nativeMoleculeInvalidAtomStates(moleculeById(reconcileNativeChargeMarks(thirdAttempt), molecule.id)).map(state => state.atomId)).toContain(target.atomId);
    expect(mark?.anchor).toMatchObject({ kind: "atom", atomId: "atom_002" });
  });

  it("treats dashed bonds as dative for valence and drawn hydrogens", () => {
    const bond = (id: string, to: string, order: "single" | "double" = "single", dashed = false) => ({
      id, fromAtomId: "a1", toAtomId: to, order,
      ...(dashed ? { display: { bondStyle: "dashed" as const } } : {})
    });
    const nitrogen = { id: "a1", element: "N", x: 0, y: 0, formalCharge: 0 };

    // Pyridine-style N (three covalent bonds) plus a dashed coordinate bond: still valid, still "N".
    const coordinated = [bond("b1", "c1"), bond("b2", "c2", "double"), bond("b3", "zn", "single", true)];
    expect(nativeAtomValidationState(nitrogen, coordinated)).toMatchObject({ valid: true, valenceUsed: 3 });
    // A fourth COVALENT bond still correctly demands the +1.
    const quaternized = [bond("b1", "c1"), bond("b2", "c2", "double"), bond("b3", "c3")];
    expect(nativeAtomValidationState(nitrogen, [...quaternized, bond("b4", "c4")])).toMatchObject({ valid: false });

    // The drawn hydrogen count ignores the dashed contact too: an amine N dash-bonded to a
    // metal keeps its NH2.
    expect(atomDisplayLabel(nitrogen, [bond("b1", "c1"), bond("b2", "zn", "single", true)], undefined, [])).toBe("NH2");
  });

  it("breaks freeform drag into custom length after a larger pull", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Custom Freeform Bond"), { x: 200, y: 220 });
    const molecule = selectedMolecule(document);
    const sourceAtom = molecule.atoms.find((atom) => atom.id === "atom_002");
    if (!sourceAtom) {
      throw new Error("Expected source atom.");
    }
    const releasePoint = { x: sourceAtom.x + 46, y: sourceAtom.y + 16 };
    const preview = previewNativeMoleculeFreeformBondGrowth(molecule, "atom_002", releasePoint, 816, 1056);
    const freeform = applyFreeformSingleBondToolAtPoint(document, molecule.id, "atom_002", releasePoint);
    const newAtom = selectedMolecule(freeform).atoms.at(-1);

    expect(preview).toMatchObject({
      atomId: "atom_002",
      newAtomPoint: releasePoint,
      customLength: true
    });
    expect(preview?.lengthAngstrom).toBeCloseTo(
      pointDistance(sourceAtom, releasePoint) / nativeBondLengthPx * 1.56,
      2
    );
    expect(newAtom).toMatchObject(releasePoint);
  });

  it.each([false, true])("keeps custom-length placement aim snapped unless Alt is held (Alt: %s)", (placementAltKey) => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Snapped custom length"), { x: 200, y: 220 });
    const molecule = selectedMolecule(document);
    const source = molecule.atoms[1];
    const radians = 23 * Math.PI / 180;
    const point = { x: source.x + 240 * Math.cos(radians), y: source.y + 240 * Math.sin(radians) };
    const preview = previewNativeMoleculeFreeformBondGrowth(molecule, source.id, point, 816, 1056, { placementAltKey })!;
    expect(preview.customLength).toBe(true);
    expect(preview.length).toBeCloseTo(240, 8);
    expect(Math.atan2(preview.newAtomPoint.y - source.y, preview.newAtomPoint.x - source.x) * 180 / Math.PI).toBeCloseTo(placementAltKey ? 23 : 30, 8);
    const placed = applyFreeformSingleBondToolAtPoint(document, molecule.id, source.id, point, { placementAltKey });
    expect(selectedMolecule(placed).atoms.at(-1)).toMatchObject(preview.newAtomPoint);
    expect(selectedMolecule(placed).chemistry).toMatchObject({ formula: "C3H8", atomCount: 3, bondCount: 2 });
  });

  it("keeps unlocked freeform drag custom so it can make shorter bonds", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Short Custom Freeform Bond"), { x: 200, y: 220 });
    const molecule = selectedMolecule(document);
    const sourceAtom = molecule.atoms.find((atom) => atom.id === "atom_002");
    if (!sourceAtom) {
      throw new Error("Expected source atom.");
    }
    const releasePoint = { x: sourceAtom.x + 6, y: sourceAtom.y + 2 };
    const preview = previewNativeMoleculeFreeformBondGrowth(molecule, "atom_002", releasePoint, 816, 1056, {
      forceCustomLength: true
    });
    const freeform = applyFreeformSingleBondToolAtPoint(document, molecule.id, "atom_002", releasePoint, {
      forceCustomLength: true
    });
    const freeformMolecule = selectedMolecule(freeform);
    const newAtom = freeformMolecule.atoms.at(-1);

    expect(preview).toMatchObject({
      atomId: "atom_002",
      customLength: true,
      newAtomPoint: releasePoint
    });
    expect(preview?.lengthAngstrom).toBeLessThan(1.56);
    expect(pointDistance(newAtom ?? releasePoint, molecule.atoms[1])).toBeLessThan(nativeBondLengthPx);
    expect(newAtom).toMatchObject(releasePoint);
    expect(freeformMolecule.chemistry).toMatchObject({ formula: "C3H8", atomCount: 3, bondCount: 2 });
  });

  it("snaps unlocked freeform drag to another eligible atom instead of adding a carbon", () => {
    const butane = growFromAtom(
      growFromAtom(
        insertNativeSingleBondMolecule(createPhase4Document("Freeform Connect"), { x: 220, y: 260 }),
        "atom_002",
        -60
      ),
      "atom_003",
      0
    );
    const molecule = selectedMolecule(butane);
    const split = applyNativeMoleculeDeleteTarget(butane, {
      objectId: molecule.id,
      kind: "bond",
      bondId: "bond_002",
      fromAtomId: "atom_002",
      toAtomId: "atom_003",
      distanceToPointer: 0
    });
    const splitMolecule = selectedMolecule(split);
    const targetAtom = splitMolecule.atoms.find((atom) => atom.id === "atom_003");
    if (!targetAtom) {
      throw new Error("Expected atom_003.");
    }

    const preview = previewNativeMoleculeFreeformBondGrowth(
      splitMolecule,
      "atom_002",
      targetAtom,
      816,
      1056,
      { forceCustomLength: true }
    );
    const reconnected = applyFreeformSingleBondToolAtPoint(
      split,
      splitMolecule.id,
      "atom_002",
      targetAtom,
      { forceCustomLength: true }
    );
    const nextMolecule = selectedMolecule(reconnected);

    expect(splitMolecule.structure).toBe("CC.CC");
    expect(preview).toMatchObject({
      atomId: "atom_002",
      targetAtomId: "atom_003",
      customLength: true,
      newAtomPoint: { x: targetAtom.x, y: targetAtom.y }
    });
    expect(nextMolecule.atoms).toHaveLength(4);
    expect(nextMolecule.bonds).toHaveLength(3);
    expect(nextMolecule.bonds.at(-1)).toMatchObject({
      fromAtomId: "atom_002",
      toAtomId: "atom_003",
      order: "single"
    });
    expect(nextMolecule.structure).toBe("CCCC");
    expect(nextMolecule.chemistry).toMatchObject({ formula: "C4H10", atomCount: 4, bondCount: 3 });
  });

  it("lets guided 120-degree growth close cyclohexane or grow away from the ring", () => {
    const openRing = [
      ["atom_002", 60],
      ["atom_003", 120],
      ["atom_004", 180],
      ["atom_005", 240]
    ].reduce(
      (current, [atomId, angle]) => growFromAtom(current, String(atomId), Number(angle)),
      insertNativeSingleBondMolecule(createPhase4Document("Guided Cyclohexane"), { x: 300, y: 300 })
    );
    const molecule = selectedMolecule(openRing);
    const firstAtom = molecule.atoms.find((atom) => atom.id === "atom_001");
    const terminalAtom = molecule.atoms.find((atom) => atom.id === "atom_006");
    if (!firstAtom || !terminalAtom) {
      throw new Error("Expected open cyclohexane terminal atoms.");
    }

    const steerDistance = nativeAtomHitRadiusPx * 0.65;
    const closingAngle = Math.atan2(firstAtom.y - terminalAtom.y, firstAtom.x - terminalAtom.x);
    const outwardAngle = Math.PI;
    const closingPoint = {
      x: terminalAtom.x + Math.cos(closingAngle) * steerDistance,
      y: terminalAtom.y + Math.sin(closingAngle) * steerDistance
    };
    const outwardPoint = {
      x: terminalAtom.x + Math.cos(outwardAngle) * steerDistance,
      y: terminalAtom.y + Math.sin(outwardAngle) * steerDistance
    };
    const closingPreview = previewNativeMoleculeBondGrowth(
      molecule,
      closingPoint,
      openRing.pages[0].width,
      openRing.pages[0].height
    );
    const outwardPreview = previewNativeMoleculeBondGrowth(
      molecule,
      outwardPoint,
      openRing.pages[0].width,
      openRing.pages[0].height
    );
    const closed = applySingleBondToolAtPoint(openRing, closingPoint);
    const grownAway = applySingleBondToolAtPoint(openRing, outwardPoint);
    const closedMolecule = selectedMolecule(closed);
    const grownAwayMolecule = selectedMolecule(grownAway);

    expect(closingPreview).toMatchObject({ atomId: "atom_006", targetAtomId: "atom_001" });
    expect(outwardPreview?.targetAtomId).toBeUndefined();
    expect(closedMolecule.atoms).toHaveLength(6);
    expect(closedMolecule.bonds).toHaveLength(6);
    expect(closedMolecule.bonds.at(-1)).toMatchObject({
      fromAtomId: "atom_006",
      toAtomId: "atom_001",
      order: "single"
    });
    expect(closedMolecule.structure).toBe("C1CCCCC1");
    expect(closedMolecule.chemistry).toMatchObject({ formula: "C6H12", atomCount: 6, bondCount: 6 });
    expectNoDuplicateAtomPositions(closedMolecule);
    expect(grownAwayMolecule.atoms).toHaveLength(7);
    expect(grownAwayMolecule.bonds).toHaveLength(6);
  });

  it("builds cyclopentane as a closed freeform ring without deleting bonds", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Cyclopentane"), { x: 260, y: 260 });
    const vertices = cyclopentaneVerticesFromBond(selectedMolecule(document));
    const withThirdAtom = applyFreeformSingleBondToolAtPoint(
      document,
      "mol_bond_001",
      "atom_002",
      vertices[2],
      { forceCustomLength: true }
    );
    const withFourthAtom = applyFreeformSingleBondToolAtPoint(
      withThirdAtom,
      "mol_bond_001",
      "atom_003",
      vertices[3],
      { forceCustomLength: true }
    );
    const withFifthAtom = applyFreeformSingleBondToolAtPoint(
      withFourthAtom,
      "mol_bond_001",
      "atom_004",
      vertices[4],
      { forceCustomLength: true }
    );
    const preview = previewNativeMoleculeFreeformBondGrowth(
      selectedMolecule(withFifthAtom),
      "atom_005",
      vertices[0],
      816,
      1056,
      { forceCustomLength: true }
    );
    const closed = applyFreeformSingleBondToolAtPoint(
      withFifthAtom,
      "mol_bond_001",
      "atom_005",
      vertices[0],
      { forceCustomLength: true }
    );
    const molecule = selectedMolecule(closed);
    const degrees = atomDegreeMap(molecule);
    const atomById = new Map(molecule.atoms.map((atom) => [atom.id, atom]));
    const bondLengths = molecule.bonds.map((bond) => {
      const fromAtom = atomById.get(bond.fromAtomId);
      const toAtom = atomById.get(bond.toAtomId);
      if (!fromAtom || !toAtom) {
        throw new Error("Expected cyclopentane bond atoms.");
      }
      return pointDistance(fromAtom, toAtom);
    });

    expect(preview).toMatchObject({
      atomId: "atom_005",
      targetAtomId: "atom_001",
      customLength: true
    });
    expect(molecule.atoms).toHaveLength(5);
    expect(molecule.bonds).toHaveLength(5);
    expect([...degrees.values()]).toEqual([2, 2, 2, 2, 2]);
    expect(molecule.structure).toBe("C1CCCC1");
    expect(molecule.chemistry).toMatchObject({ formula: "C5H10", atomCount: 5, bondCount: 5 });
    bondLengths.forEach((length) => expect(length).toBeCloseTo(nativeBondLengthPx, 1));
    expectNoDuplicateAtomPositions(molecule);
  });

  it("builds tetrahydrofuran with explicit hydrogen labels without deleting bonds", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Tetrahydrofuran"), { x: 260, y: 260 });
    const vertices = cyclopentaneVerticesFromBond(selectedMolecule(document));
    const withThirdAtom = applyFreeformSingleBondToolAtPoint(
      document,
      "mol_bond_001",
      "atom_002",
      vertices[2],
      { forceCustomLength: true }
    );
    const withFourthAtom = applyFreeformSingleBondToolAtPoint(
      withThirdAtom,
      "mol_bond_001",
      "atom_003",
      vertices[3],
      { forceCustomLength: true }
    );
    const withFifthAtom = applyFreeformSingleBondToolAtPoint(
      withFourthAtom,
      "mol_bond_001",
      "atom_004",
      vertices[4],
      { forceCustomLength: true }
    );
    const closedRing = applyFreeformSingleBondToolAtPoint(
      withFifthAtom,
      "mol_bond_001",
      "atom_005",
      vertices[0],
      { forceCustomLength: true }
    );
    const oxygenRing = setNativeAtomElement(closedRing, "atom_003", "O");
    const ringCenter = averagePoint(
      selectedMolecule(oxygenRing).atoms
        .filter((atom) => ["atom_001", "atom_002", "atom_003", "atom_004", "atom_005"].includes(atom.id))
        .map((atom) => ({ x: atom.x, y: atom.y }))
    );
    const thf = ["atom_001", "atom_002", "atom_004", "atom_005"].reduce((current, atomId) => {
      const atom = selectedMolecule(current).atoms.find((candidate) => candidate.id === atomId);
      if (!atom) {
        throw new Error(`Expected THF ring atom "${atomId}".`);
      }

      const outwardAngle = Math.atan2(atom.y - ringCenter.y, atom.x - ringCenter.x) * 180 / Math.PI;
      return [outwardAngle - 28, outwardAngle + 28].reduce(
        (withHydrogens, angle) => attachExplicitHydrogen(withHydrogens, atomId, angle),
        current
      );
    }, oxygenRing);
    const molecule = selectedMolecule(thf);
    const degrees = atomDegreeMap(molecule);

    expect(molecule.atoms).toHaveLength(13);
    expect(molecule.bonds).toHaveLength(13);
    expect(molecule.atoms.filter((atom) => atom.element === "C")).toHaveLength(4);
    expect(molecule.atoms.filter((atom) => atom.element === "O")).toHaveLength(1);
    expect(molecule.atoms.filter((atom) => atom.element === "H")).toHaveLength(8);
    expect(molecule.chemistry).toMatchObject({ formula: "C4H8O", atomCount: 13, bondCount: 13 });
    expect(molecule.structure).toBe("C1([H])([H])C([H])([H])OC([H])([H])C1([H])([H])");
    expect(degrees.get("atom_003")).toBe(2);
    ["atom_001", "atom_002", "atom_004", "atom_005"].forEach((atomId) => {
      expect(degrees.get(atomId)).toBe(4);
    });
    molecule.atoms
      .filter((atom) => atom.element === "H")
      .forEach((atom) => expect(degrees.get(atom.id)).toBe(1));
    expectNoDuplicateAtomPositions(molecule);
  });

  it("freeform-grows over-valent atoms with warnings but still rejects too-short drags", () => {
    const neopentane = [-120, 120, 180].reduce(
      (current, angle) => growFromAtom(current, "atom_001", angle),
      insertNativeSingleBondMolecule(createPhase4Document("Freeform Rejects"), { x: 300, y: 300 })
    );
    const saturated = selectedMolecule(neopentane);
    const saturatedAttempt = applyFreeformSingleBondToolAtPoint(neopentane, saturated.id, "atom_001", { x: 300, y: 420 });
    const overValentMolecule = selectedMolecule(saturatedAttempt);
    const shortBaseline = insertNativeSingleBondMolecule(createPhase4Document("Short Freeform"), { x: 200, y: 220 });
    const shortSourceAtom = selectedMolecule(shortBaseline).atoms.find((atom) => atom.id === "atom_002");
    if (!shortSourceAtom) {
      throw new Error("Expected short freeform source atom.");
    }
    const shortAttempt = applyFreeformSingleBondToolAtPoint(
      shortBaseline,
      "mol_bond_001",
      "atom_002",
      { x: shortSourceAtom.x + 2, y: shortSourceAtom.y + 1 }
    );

    expect(overValentMolecule.atoms).toHaveLength(6);
    expect(overValentMolecule.bonds).toHaveLength(5);
    expect(atomDegreeMap(overValentMolecule).get("atom_001")).toBe(5);
    expect(nativeMoleculeInvalidAtomStates(overValentMolecule)).toMatchObject([
      { atomId: "atom_001", element: "C", valenceUsed: 5, valid: false }
    ]);
    expect(overValentMolecule.chemistry?.warnings).toContainEqual({
      code: "chemistry.invalid_valence",
      message: "C atom atom_001 has unsupported valence 5.",
      objectId: "atom_001"
    });
    expect(shortAttempt).toEqual(shortBaseline);
  });

  it("sets a hovered native atom to a one-letter element through a document patch", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Element Key"), { x: 200, y: 220 });
    const molecule = selectedMolecule(document);
    const updated = applyNativeAtomElementTarget(document, {
      objectId: molecule.id,
      kind: "atom",
      atomId: "atom_002",
      distanceToPointer: 0
    }, "O");
    const nextMolecule = selectedMolecule(updated);

    expect(nextMolecule.atoms.find((atom) => atom.id === "atom_002")).toMatchObject({ element: "O" });
    expect(nextMolecule.structure).toBe("CO");
    expect(nextMolecule.chemistry).toMatchObject({ formula: "CH4O", atomCount: 2, bondCount: 1 });
    expect(selectedMolecule(document).atoms.find((atom) => atom.id === "atom_002")).toMatchObject({ element: "C" });
  });

  it("makes hovered carbon labels explicit when pressing C", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Explicit Carbon"), { x: 200, y: 220 });
    const molecule = selectedMolecule(document);
    const explicitCarbon = applyNativeAtomElementTarget(document, {
      objectId: molecule.id,
      kind: "atom",
      atomId: "atom_001",
      distanceToPointer: 0
    }, "C");
    const nextMolecule = selectedMolecule(explicitCarbon);
    const atom = nextMolecule.atoms.find((candidate) => candidate.id === "atom_001");
    if (!atom) {
      throw new Error("Expected explicit carbon atom.");
    }

    expect(atom).toMatchObject({ element: "C", labelVisible: true });
    // A hotkey relabel is an ordinary implicit-hydrogen atom: the explicit terminal carbon
    // draws its hydrogens, unlike a text-typed literal label; with its bond on the right they
    // lead ("H3C").
    expect(atomDisplayLabel(atom, nextMolecule.bonds, undefined, nextMolecule.atoms)).toBe("H3C");
    expect(nextMolecule.chemistry).toMatchObject({ formula: "C2H6", atomCount: 2, bondCount: 1 });
  });

  it("clears an atom's label back to a skeleton carbon instead of deleting the atom", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Label Delete"), { x: 300, y: 300 });
    const molecule = selectedMolecule(document);
    const withOxygen = setNativeAtomElement(document, "atom_002", "O");
    const target = {
      objectId: molecule.id,
      kind: "atom" as const,
      atomId: "atom_002",
      distanceToPointer: 0
    };

    const cleared = selectedMolecule(applyNativeAtomLabelClearTarget(withOxygen, target));
    // The atom survives with its bond; only the label reverts to an invisible carbon.
    expect(cleared.atoms).toHaveLength(2);
    expect(cleared.bonds).toHaveLength(1);
    expect(cleared.atoms.find((atom) => atom.id === "atom_002")).toMatchObject({ element: "C" });
    expect(cleared.atoms.find((atom) => atom.id === "atom_002")?.labelVisible).toBeUndefined();
    expect(cleared.structure).toBe("CC");

    // An explicit C label clears the same way (back to the invisible vertex)…
    const explicitCarbon = applyNativeAtomElementTarget(document, target, "C");
    expect(selectedMolecule(explicitCarbon).atoms.find((atom) => atom.id === "atom_002")?.labelVisible).toBe(true);
    const hiddenAgain = applyNativeAtomLabelClearTarget(explicitCarbon, target);
    expect(selectedMolecule(hiddenAgain).atoms.find((atom) => atom.id === "atom_002")?.labelVisible).toBeUndefined();

    // …while a plain skeleton carbon has no label to clear, so the caller falls through to the
    // real atom delete.
    expect(applyNativeAtomLabelClearTarget(document, target)).toBe(document);
    expect(nativeAtomHasExplicitLabel({ id: "a", element: "C", x: 0, y: 0, formalCharge: 0 })).toBe(false);
    expect(nativeAtomHasExplicitLabel({ id: "a", element: "O", x: 0, y: 0, formalCharge: 0 })).toBe(true);
    expect(nativeAtomHasExplicitLabel({ id: "a", element: "C", x: 0, y: 0, formalCharge: 0, labelVisible: true })).toBe(true);
  });

  it("converts committed element-symbol text into a naked flagged atom", () => {
    const document = insertNativeTextObject(createPhase4Document("Text To Atom"), { x: 300, y: 300 }, "C");
    const textObject = document.pages[0].objects.find((object) => object.type === "text");
    if (!textObject) {
      throw new Error("Expected text object.");
    }

    const converted = convertNativeTextObjectToAtom(document, textObject.id);
    const molecule = selectedMolecule(converted);
    expect(converted.pages[0].objects.some((object) => object.id === textObject.id)).toBe(false);
    expect(molecule.atoms).toHaveLength(1);
    expect(molecule.atoms[0]).toMatchObject({ element: "C", labelVisible: true, formalCharge: 0 });
    expect(molecule.bonds).toHaveLength(0);
    // Bare label + the incomplete-valence flag: the user's naked carbon.
    expect(atomDisplayLabel(molecule.atoms[0], molecule.bonds, undefined, molecule.atoms)).toBe("C");
    expect(nativeMoleculeInvalidAtomStates(molecule)).toHaveLength(1);

    // Exact-capitalization two-letter symbols convert; Fe has no valence table entry,
    // so it converts without a flag.
    const ironText = insertNativeTextObject(createPhase4Document("Iron Text"), { x: 300, y: 300 }, "Fe");
    const ironObject = ironText.pages[0].objects.find((object) => object.type === "text");
    const iron = selectedMolecule(convertNativeTextObjectToAtom(ironText, ironObject?.id ?? ""));
    expect(iron.atoms[0]).toMatchObject({ element: "Fe" });

    // Non-element text stays a text object.
    const prose = insertNativeTextObject(createPhase4Document("Prose Text"), { x: 300, y: 300 }, "hello");
    const proseObject = prose.pages[0].objects.find((object) => object.type === "text");
    expect(convertNativeTextObjectToAtom(prose, proseObject?.id ?? "")).toBe(prose);
  });

  it.each(["OMe", "CH3", "NO2", "O"])("converts text %s at a chain end through the literal label path", (label) => {
    const base = insertNativeSingleBondMolecule(createPhase4Document("Text label"), { x: 300, y: 300 });
    const original = selectedMolecule(base);
    const atom = original.atoms[1]!;
    const withText = insertNativeTextObject(base, atom, label);
    const textId = withText.selection.objectIds[0]!;
    const target = { objectId: original.id, kind: "atom" as const, atomId: atom.id, distanceToPointer: 0 };
    const expected = applyNativeAtomElementTarget(withText, target, label, { literal: true });
    const result = convertNativeTextObjectToAtomLabel(withText, textId);
    expect(result.document.pages[0].objects).toHaveLength(1);
    expect(selectedMolecule(result.document)).toEqual(expected.pages[0].objects.find((object) => object.id === original.id));
    expect(selectedMolecule(result.document).bonds).toEqual(original.bonds);
    expect(selectedMolecule(result.document).atoms[0]).toEqual(original.atoms[0]);
    expect(selectedMolecule(result.document).atoms[1]).toMatchObject({ id: atom.id, x: atom.x, y: atom.y });
    expect(result.target).toEqual(target);
    expect(result.message).toContain(label);
  });

  it.each(["OMe", "CH3", "NO2"])("keeps %s in open space as text", (label) => {
    const base = insertNativeSingleBondMolecule(createPhase4Document(), { x: 300, y: 300 });
    const withText = insertNativeTextObject(base, { x: 100, y: 100 }, label);
    expect(convertNativeTextObjectToAtom(withText, withText.selection.objectIds[0]!)).toBe(withText);
  });

  it("keeps rejected empty labels on the atom with an explanation", () => {
    const base = insertNativeSingleBondMolecule(createPhase4Document(), { x: 300, y: 300 });
    const withText = insertNativeTextObject(base, selectedMolecule(base).atoms[1]!, "   ");
    const result = convertNativeTextObjectToAtomLabel(withText, withText.selection.objectIds[0]!);
    expect(result.document).toBe(withText);
    expect(result.message).toBe("Text kept: Atom labels cannot be empty");
    expect(convertNativeTextObjectToAtom(withText, withText.selection.objectIds[0]!)).toBe(withText);
  });

  it("removes redundant text even when the atom already has the same literal label", () => {
    const base = insertNativeSingleBondMolecule(createPhase4Document(), { x: 300, y: 300 });
    const molecule = selectedMolecule(base);
    const atom = molecule.atoms[1]!;
    const labeled = applyNativeAtomElementTarget(base, {
      objectId: molecule.id, kind: "atom", atomId: atom.id, distanceToPointer: 0
    }, "OMe", { literal: true });
    const withText = insertNativeTextObject(labeled, atom, "OMe");
    const result = convertNativeTextObjectToAtomLabel(withText, withText.selection.objectIds[0]!);
    expect(result.disabledReason).toBeUndefined();
    expect(result.document.pages[0].objects).toEqual(labeled.pages[0].objects);
  });

  it("explicit conversion chooses the nearest atom within one bond length, beyond the hover radius", () => {
    const base = insertNativeSingleBondMolecule(createPhase4Document(), { x: 300, y: 300 });
    const atom = selectedMolecule(base).atoms[1]!;
    const withText = insertNativeTextObject(base, { x: atom.x, y: atom.y + 15 }, "OMe");
    expect(convertNativeTextObjectToAtom(withText, withText.selection.objectIds[0]!)).toBe(withText);
    const result = selectedTextToAtomLabelResult(withText);
    expect(result.target?.kind === "atom" && result.target.atomId).toBe(atom.id);
    expect(result.document.pages[0].objects).toHaveLength(1);
  });

  it("labels literal typed atoms bare and flags them hypovalent; drawn atoms stay hydrides", () => {
    // Only the text tool creates literal atoms: bare symbol, no invented hydrogens, and the
    // incomplete-valence badge until real bonds arrive.
    const literal = (element: string) => ({ id: "atom_001", element, x: 0, y: 0, formalCharge: 0, labelLiteral: true });
    expect(atomDisplayLabel(literal("C"), [], undefined, [])).toBe("C");
    expect(atomDisplayLabel(literal("N"), [], undefined, [])).toBe("N");
    expect(atomDisplayLabel(literal("O"), [], undefined, [])).toBe("O");
    expect(nativeAtomValidationState(literal("C"), [])).toMatchObject({
      valid: false,
      invalidReason: expect.stringContaining("has 0 of 4 bonds")
    });
    expect(nativeAtomValidationState(literal("N"), [])).toMatchObject({ valid: false });

    // A drawn (non-literal) lone atom keeps the skeletal convention: it reads as the implicit
    // hydride and is never invalid — hotkeys and deletes cannot create flagged atoms.
    const drawn = { id: "atom_001", element: "N", x: 0, y: 0, formalCharge: 0 };
    expect(atomDisplayLabel(drawn, [], undefined, [])).toBe("NH3");
    expect(nativeAtomValidationState(drawn, [])).toMatchObject({ valid: true });
  });

  it("checks transition metals only against their coordination ceiling", () => {
    const bonds = (count: number) => Array.from({ length: count }, (_, index) => ({
      id: `b_${index}`,
      fromAtomId: "atom_001",
      toAtomId: `c${index}`,
      order: "single" as const
    }));
    const vanadium = (literal: boolean) => ({
      id: "atom_001", element: "V", x: 0, y: 0, formalCharge: 0, ...(literal ? { labelLiteral: true } : {})
    });

    // Metals have no single correct valence — V(II) through V(V) and V(CO)6 are all real —
    // so any plausible coordination passes, a naked typed metal is a legitimate species
    // (catalysts), and only a bond count beyond anything known earns the badge.
    expect(nativeAtomValidationState(vanadium(false), bonds(4))).toMatchObject({ valid: true });
    expect(nativeAtomValidationState(vanadium(false), bonds(6))).toMatchObject({ valid: true });
    expect(nativeAtomValidationState(vanadium(true), [])).toMatchObject({ valid: true });
    expect(nativeAtomValidationState(vanadium(false), bonds(8))).toMatchObject({
      valid: false,
      invalidReason: expect.stringContaining("not known beyond 7-coordinate")
    });
    // No phantom hydrogens on metals, ever.
    expect(atomDisplayLabel(vanadium(false), [], undefined, [])).toBe("V");

    // Group ceilings differ: Pd caps at 6 while Re reaches the 9-coordinate hydride.
    const metal = (element: string) => ({ id: "atom_001", element, x: 0, y: 0, formalCharge: 0 });
    expect(nativeAtomValidationState(metal("Pd"), bonds(7))).toMatchObject({ valid: false });
    expect(nativeAtomValidationState(metal("Re"), bonds(9))).toMatchObject({ valid: true });

    // Dashed contacts contribute no covalent valence, but each ligand still occupies one
    // coordination site at the metal ceiling.
    const dashedBonds = (count: number) => bonds(count).map((bond) => ({
      ...bond,
      display: { bondStyle: "dashed" as const }
    }));
    expect(nativeAtomValidationState(metal("Zn"), dashedBonds(6))).toMatchObject({
      valid: true,
      valenceUsed: 0
    });
    expect(nativeAtomValidationState(metal("Zn"), dashedBonds(7))).toMatchObject({
      valid: false,
      valenceUsed: 0,
      invalidReason: expect.stringContaining("not known beyond 6-coordinate")
    });
  });

  it("accepts hypervalent heavy halogens and chalcogens at their real oxidation states", () => {
    const bonds = (count: number, orders: ("single" | "double")[] = []) =>
      Array.from({ length: count }, (_, index) => ({
        id: `b_${index}`,
        fromAtomId: "atom_001",
        toAtomId: `c${index}`,
        order: orders[index] ?? "single" as const
      }));
    const atomOf = (element: string, formalCharge = 0) => ({ id: "atom_001", element, x: 0, y: 0, formalCharge });

    // Lambda-3 iodanes (PhI(OAc)2) and lambda-5 periodinanes (DMP) are reagents, not errors.
    expect(nativeAtomValidationState(atomOf("I"), bonds(3))).toMatchObject({ valid: true });
    expect(nativeAtomValidationState(atomOf("I"), bonds(5))).toMatchObject({ valid: true });
    // Even valences on a neutral halogen still need a charge (iodonium is I+ with two bonds).
    expect(nativeAtomValidationState(atomOf("I"), bonds(2))).toMatchObject({ valid: false });
    expect(nativeAtomValidationState(atomOf("I", 1), bonds(2))).toMatchObject({ valid: true });

    // Selenoxide-style Se(IV) and selenone Se(VI) pass; Se(III) neutral does not.
    expect(nativeAtomValidationState(atomOf("Se"), bonds(4))).toMatchObject({ valid: true });
    expect(nativeAtomValidationState(atomOf("Se"), bonds(6))).toMatchObject({ valid: true });
    expect(nativeAtomValidationState(atomOf("Se"), bonds(3))).toMatchObject({ valid: false });

    // The selenium analog of a thiol draws its hydrogen; a literal typed "Se" stays bare and
    // flagged until its two bonds arrive.
    expect(atomDisplayLabel(atomOf("Se"), bonds(1), undefined, [])).toBe("SeH");
    expect(nativeAtomValidationState({ ...atomOf("Se"), labelLiteral: true }, [])).toMatchObject({
      valid: false,
      invalidReason: expect.stringContaining("has 0 of 2 bonds")
    });
  });

  it("allows hovered atom element changes that exceed valence and marks them invalid", () => {
    const neopentane = [-120, 120, 180].reduce(
      (current, angle) => growFromAtom(current, "atom_001", angle),
      insertNativeSingleBondMolecule(createPhase4Document("Valence Reject"), { x: 300, y: 300 })
    );
    const molecule = selectedMolecule(neopentane);
    const changed = applyNativeAtomElementTarget(neopentane, {
      objectId: molecule.id,
      kind: "atom",
      atomId: "atom_001",
      distanceToPointer: 0
    }, "O");
    const changedMolecule = selectedMolecule(changed);

    expect(changedMolecule.atoms.find((atom) => atom.id === "atom_001")).toMatchObject({ element: "O" });
    expect(nativeMoleculeInvalidAtomStates(changedMolecule)).toMatchObject([
      { atomId: "atom_001", element: "O", valenceUsed: 4, valid: false }
    ]);
    expect(findNativeMoleculeAtomHit(changedMolecule, molecule.atoms.find((atom) => atom.id === "atom_001") ?? { x: 0, y: 0 }))
      .toMatchObject({ atomId: "atom_001", availableBonds: Number.POSITIVE_INFINITY });
  });

  it.each(["O", "N", "S"])("creates automatic C=%s through order cycling and the 2-key path", (element) => {
    const original = insertNativeSingleBondMolecule(createPhase4Document("C=X defaults"), { x: 200, y: 220 });
    const mol = selectedMolecule(original);
    const document = applyNativeAtomElementTarget(original, {
      objectId: mol.id, kind: "atom", atomId: mol.atoms[1].id, distanceToPointer: 0
    }, element);
    for (const changed of [cycleNativeBondOrder(document, "bond_001"), setNativeBondOrder(document, "bond_001", "double")]) {
      const next = selectedMolecule(changed);
      expect(next.bonds[0].order).toBe("double");
      expect(next.bonds[0].display).toBeUndefined();
    }
  });

  it("leaves SMILES and name native carbonyls automatic while retaining alkene defaults", () => {
    const document = createPhase4Document("Imported defaults");
    const depiction: PastedStructureDepiction = {
      atoms: [
        { element: "C", x: 0, y: 0, charge: 0 }, { element: "C", x: 1, y: 1, charge: 0 },
        { element: "C", x: 2, y: 1, charge: 0 }, { element: "C", x: 3, y: 0, charge: 0 },
        { element: "O", x: 4, y: 0, charge: 0 }
      ],
      bonds: [
        { from: 0, to: 1, order: "single", wedge: null }, { from: 1, to: 2, order: "double", wedge: null },
        { from: 2, to: 3, order: "single", wedge: null }, { from: 3, to: 4, order: "double", wedge: null }
      ]
    };
    const nameSource = { objectIdPrefix: "name", styleSource: "name", warningCode: "name.generated", warningMessage: "Generated from name." };
    for (const object of [
      createSmilesMolecule(document, { x: 100, y: 100 }, depiction, "CC=CC=O"),
      createSmilesMolecule(document, { x: 100, y: 100 }, depiction, "CC=CC=O", nameSource),
      selectedMolecule(insertSmilesMolecule(document, { x: 100, y: 100 }, depiction, "CC=CC=O"))
    ]) {
      expect(object.type).toBe("molecule");
      const molecule = object as MoleculeObject;
      expect(molecule.bonds[3].display).toBeUndefined();
      expect(["left", "right"]).toContain(molecule.bonds[1].display?.doubleBondSide);
      expect(molecule.atoms.map((atom) => atom.element)).toEqual(["C", "C", "C", "C", "O"]);
      expect(molecule.bonds.map((bond) => bond.order)).toEqual(["single", "double", "single", "double"]);
    }
  });

  it.each(["S", "P", "N"])("creates terminal %s=O automatically and keeps it automatic through relayout", (element) => {
    const seeded = insertNativeSingleBondMolecule(createPhase4Document("Terminal heteroatom defaults"), { x: 200, y: 220 });
    const changed = setNativeAtomElement(setNativeAtomElement(seeded, "atom_001", element), "atom_002", "O");
    for (const document of [cycleNativeBondOrder(changed, "bond_001"), setNativeBondOrder(changed, "bond_001", "double")]) {
      const original = selectedMolecule(document);
      expect(original.bonds[0].order).toBe("double");
      expect(original.bonds[0].display).toBeUndefined();
      const relaid = applyNativeMoleculeEngineRelayout(document, original.id, relayoutMolfile2D);
      expect(selectedMolecule(relaid).bonds[0].display).toBeUndefined();
      expect(selectedMolecule(relaid).atoms.map((atom) => atom.element)).toEqual([element, "O"]);
      expect(selectedMolecule(relaid).bonds[0].order).toBe("double");
    }
  });

  it("cycles a hovered carbon-carbon bond from single to double to triple and back to single", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Bond Orders"), { x: 200, y: 220 });
    const doubleBond = cycleNativeBondOrder(document, "bond_001");
    const tripleBond = cycleNativeBondOrder(doubleBond, "bond_001");
    const singleBond = cycleNativeBondOrder(tripleBond, "bond_001");

    expect(selectedMolecule(doubleBond)).toMatchObject({
      structure: "C=C",
      bonds: [{ id: "bond_001", order: "double", display: { doubleBondSide: "left" } }],
      chemistry: { formula: "C2H4", atomCount: 2, bondCount: 1 }
    });
    expect(selectedMolecule(tripleBond)).toMatchObject({
      structure: "C#C",
      bonds: [{ id: "bond_001", order: "triple" }],
      chemistry: { formula: "C2H2", atomCount: 2, bondCount: 1 }
    });
    expect(selectedMolecule(tripleBond).bonds[0].display).toBeUndefined();
    expect(selectedMolecule(singleBond)).toMatchObject({
      structure: "CC",
      bonds: [{ id: "bond_001", order: "single" }],
      chemistry: { formula: "C2H6", atomCount: 2, bondCount: 1 }
    });
    expect(selectedMolecule(singleBond).bonds[0].display).toBeUndefined();
  });

  it("sets hovered bond order directly from numeric keys", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Direct Bond Orders"), { x: 200, y: 220 });
    const doubleBond = setNativeBondOrder(document, "bond_001", "double");
    const tripleBond = setNativeBondOrder(doubleBond, "bond_001", "triple");

    expect(selectedMolecule(doubleBond)).toMatchObject({
      structure: "C=C",
      bonds: [{ id: "bond_001", order: "double", display: { doubleBondSide: "left" } }],
      chemistry: { formula: "C2H4", atomCount: 2, bondCount: 1 }
    });
    expect(selectedMolecule(tripleBond)).toMatchObject({
      structure: "C#C",
      bonds: [{ id: "bond_001", order: "triple" }],
      chemistry: { formula: "C2H2", atomCount: 2, bondCount: 1 }
    });
  });

  it("moves the secondary line side of a double bond without changing chemistry", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Double Bond Side"), { x: 200, y: 220 });
    const doubleBond = cycleNativeBondOrder(document, "bond_001");
    const molecule = selectedMolecule(doubleBond);
    const changed = applyNativeDoubleBondSideTarget(
      doubleBond,
      {
        objectId: molecule.id,
        kind: "bond",
        bondId: "bond_001",
        fromAtomId: "atom_001",
        toAtomId: "atom_002",
        distanceToPointer: 0
      },
      { x: 200, y: 190 }
    );

    expect(selectedMolecule(changed).bonds[0]).toMatchObject({
      id: "bond_001",
      order: "double",
      display: { doubleBondSide: "right" }
    });
    expect(selectedMolecule(changed).structure).toBe(selectedMolecule(doubleBond).structure);
    expect(selectedMolecule(changed).chemistry).toEqual(selectedMolecule(doubleBond).chemistry);
  });

  it.each([
    ["left", { x: 120, y: 140 }],
    ["right", { x: 120, y: 100 }],
    ["center", { x: 120, y: 120 }]
  ] as const)("keeps an imported stereochemical graph byte-for-byte intact when dragging the second line %s", (side, point) => {
    const base = createPhase4Document("Imported stereo double bond side");
    const imported: MoleculeObject = {
      id: "imported_stereo",
      type: "molecule",
      x: 100,
      y: 100,
      width: 80,
      height: 40,
      rotation: 0,
      style: {},
      // This imported molfile retains wedge/hash stereo that native SMILES serialization cannot
      // represent. Moving a parallel double-bond line must never replace it with a SMILES graph.
      structureFormat: "molfile-v2000",
      structure: [
        "Imported stereochemical molfile",
        "  ChemDraft",
        "",
        "  4  3  0  0  0  0            999 V2000",
        "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
        "    1.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
        "   -0.5000    0.8660    0.0000 F   0  0  0  0  0  0  0  0  0  0  0  0",
        "    1.5000    0.8660    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
        "  1  2  2  0  0  0  0",
        "  1  3  1  1  0  0  0",
        "  2  4  1  6  0  0  0",
        "M  END"
      ].join("\n"),
      chemistry: {
        formula: "C2H3F",
        atomCount: 4,
        bondCount: 3,
        isotopeLabels: [],
        stereochemistry: ["a1: wedge/hash stereo retained only by the imported molfile"],
        warnings: []
      },
      atoms: [
        { id: "a1", element: "C", x: 100, y: 120, formalCharge: 0, labelOffset: { x: 1, y: -2 } },
        { id: "a2", element: "C", x: 140, y: 120, formalCharge: 0, hydrogenCount: 1 },
        { id: "a3", element: "F", x: 90, y: 100, formalCharge: 0 },
        { id: "a4", element: "C", x: 150, y: 100, formalCharge: 0 }
      ],
      bonds: [
        { id: "double", fromAtomId: "a1", toAtomId: "a2", order: "double" },
        { id: "wedge", fromAtomId: "a1", toAtomId: "a3", order: "single", display: { bondStyle: "wedge" } },
        { id: "hashed", fromAtomId: "a2", toAtomId: "a4", order: "single", display: { bondStyle: "hashed" } }
      ],
      superatoms: [],
      rGroups: []
    };
    const document = applyPatches(base, [
      { op: "addObject", pageId: base.pages[0].id, object: imported },
      { op: "setSelection", pageId: base.pages[0].id, objectIds: [imported.id] }
    ]);
    const before = selectedMolecule(document);
    const changed = applyNativeDoubleBondSideTarget(document, {
      objectId: imported.id,
      kind: "bond",
      bondId: "double",
      fromAtomId: "a1",
      toAtomId: "a2",
      distanceToPointer: 0
    }, point);
    const result = selectedMolecule(changed);

    expect(result.bonds.find((bond) => bond.id === "double")?.display?.doubleBondSide).toBe(side);
    expect(result.structure).toBe(before.structure);
    expect(result.structureFormat).toBe(before.structureFormat);
    expect(result.chemistry).toEqual(before.chemistry);
    expect(JSON.stringify(result.atoms)).toBe(JSON.stringify(before.atoms));
    for (const beforeBond of before.bonds) {
      const after = result.bonds.find((bond) => bond.id === beforeBond.id);
      const { display: _beforeDisplay, ...beforeNonDisplay } = beforeBond;
      const { display: _afterDisplay, ...afterNonDisplay } = after ?? {};
      expect(JSON.stringify(afterNonDisplay)).toBe(JSON.stringify(beforeNonDisplay));
    }
    expect(result.bonds.find((bond) => bond.id === "wedge")).toEqual(before.bonds[1]);
    expect(result.bonds.find((bond) => bond.id === "hashed")).toEqual(before.bonds[2]);

    // The drag commit records this one complete display patch as its one undo entry.
    const history = { past: [document], present: changed, future: [] };
    expect(history.past).toHaveLength(1);
    expect(undo(history).present).toBe(document);
    expect(redo(undo(history)).present).toBe(changed);
  });

  it.each([0.5, 1, 2])("shares preview and commit Center zones at zoom %s", (scale) => {
    const document = setNativeBondOrder(insertNativeSingleBondMolecule(createPhase4Document("Zoom position"), { x: 200, y: 220 }), "bond_001", "double");
    const molecule = selectedMolecule(document);
    const bond = molecule.bonds[0];
    const [a, b] = molecule.atoms;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const normal = { x: -(b.y - a.y) / length, y: (b.x - a.x) / length };
    const gap = layoutEngine.nativeMultipleBondGapPx(layoutEngine.nativeMoleculeBondDrawingStyle(molecule, bond.id));
    const tolerance = hitToleranceForScale(scale);
    const radius = Math.max(gap / 2, tolerance.bondHitRadius!);
    const target = { objectId: molecule.id, kind: "bond" as const, bondId: bond.id, fromAtomId: a.id, toAtomId: b.id, distanceToPointer: 0 };
    for (const [offset, expected] of [[radius - 0.1, "center"], [radius + 0.1, "left"], [-radius - 0.1, "right"]] as const) {
      const point = { x: (a.x + b.x) / 2 + normal.x * offset, y: (a.y + b.y) / 2 + normal.y * offset };
      expect(doubleBondSideForPoint(molecule, bond, point, tolerance)).toBe(expected);
      expect(selectedMolecule(applyNativeDoubleBondSideTarget(document, target, point, tolerance)).bonds[0].display?.doubleBondSide).toBe(expected);
    }
    // The half-gap still governs when the drawing style uses a wider separation.
    const wide = { ...molecule, style: { ...molecule.style, multipleBondGapPx: radius * 4 } };
    const wideGap = layoutEngine.nativeMultipleBondGapPx(layoutEngine.nativeMoleculeBondDrawingStyle(wide, bond.id));
    const point = { x: (a.x + b.x) / 2 + normal.x * wideGap * 0.49, y: (a.y + b.y) / 2 + normal.y * wideGap * 0.49 };
    expect(doubleBondSideForPoint(wide, bond, point, tolerance)).toBe("center");
  });

  it("reaches Center by dragging to the axis, preserving defaults, chemistry, save and clipboard", () => {
    const seeded = insertNativeSingleBondMolecule(createPhase4Document("Centered bond"), { x: 200, y: 220 });
    const document = setNativeBondOrder(seeded, "bond_001", "double");
    const original = selectedMolecule(document);
    expect(original.bonds[0].display?.doubleBondSide).toBe("left");
    const [a, b] = original.atoms;
    const centered = applyNativeDoubleBondSideTarget(document, {
      objectId: original.id, kind: "bond", bondId: "bond_001",
      fromAtomId: a.id, toAtomId: b.id, distanceToPointer: 0
    }, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    expect(selectedMolecule(centered).bonds[0].display?.doubleBondSide).toBe("center");
    expect(selectedMolecule(centered).atoms).toEqual(original.atoms);
    expect(selectedMolecule(centered).chemistry).toEqual(original.chemistry);
    expect(selectedMolecule(centered).structure).toBe(original.structure);
    const opened = deserializeDocument(serializeDocument(centered));
    expect(selectedMolecule(opened).bonds[0].display?.doubleBondSide).toBe("center");
    for (const payload of [createSelectionClipboardPayload(opened), createSelectionClipboardPayload(
      selectDocumentObjects(opened, opened.pages[0].id, []),
      [{ objectId: original.id, atomIds: original.atoms.map((atom) => atom.id), bondIds: ["bond_001"] }]
    )]) {
      const parsed = parseSelectionClipboardPayload(serializeSelectionClipboardPayload(payload!))!;
      const pasted = pasteSelectionClipboardPayload(createPhase4Document("Pasted"), parsed, { x: 300, y: 300 });
      expect(selectedMolecule(pasted).bonds[0].display?.doubleBondSide).toBe("center");
    }
  });

  it.each([undefined, "left", "center"] as const)("preserves carbonyl %s through native save and whole/fragment paste", (side) => {
    const seeded = insertNativeSingleBondMolecule(createPhase4Document("Carbonyl clipboard"), { x: 200, y: 220 });
    const changed = setNativeAtomElement(seeded, "atom_002", "O");
    const automatic = setNativeBondOrder(changed, "bond_001", "double");
    const original = selectedMolecule(automatic);
    const document = side ? applyMoleculeDoubleBondPosition(automatic, [{ objectId: original.id, bondId: "bond_001" }], side) : automatic;
    const relaid = applyNativeMoleculeEngineRelayout(document, original.id, relayoutMolfile2D);
    expect(selectedMolecule(relaid).bonds[0].display?.doubleBondSide).toBe(side);
    const opened = deserializeDocument(serializeDocument(document));
    expect(selectedMolecule(opened).bonds[0].display?.doubleBondSide).toBe(side);
    for (const payload of [createSelectionClipboardPayload(opened), createSelectionClipboardPayload(
      selectDocumentObjects(opened, opened.pages[0].id, []),
      [{ objectId: original.id, atomIds: original.atoms.map((atom) => atom.id), bondIds: ["bond_001"] }]
    )]) {
      const parsed = parseSelectionClipboardPayload(serializeSelectionClipboardPayload(payload!))!;
      const pasted = pasteSelectionClipboardPayload(createPhase4Document("Pasted"), parsed, { x: 300, y: 300 });
      const molecule = selectedMolecule(pasted);
      expect(molecule.bonds[0].display?.doubleBondSide).toBe(side);
      expect(molecule.atoms.map((atom) => atom.element)).toEqual(["C", "O"]);
      expect(molecule.bonds[0].order).toBe("double");
    }
  });

  it("changes only selected double-bond display values in a batch and preserves selection", () => {
    const document = insertNativeTemplateMolecule(createPhase4Document("Batch position"), { x: 300, y: 300 }, "benzene");
    const original = selectedMolecule(document);
    const doubles = original.bonds.filter((bond) => bond.order === "double").slice(0, 2);
    const single = original.bonds.find((bond) => bond.order === "single")!;
    const targets = [...doubles, single].map((bond) => ({ objectId: original.id, bondId: bond.id }));
    const changed = applyMoleculeDoubleBondPosition(document, targets, "center");
    for (const bond of selectedMolecule(changed).bonds) {
      if (doubles.some((target) => target.id === bond.id)) expect(bond.display?.doubleBondSide).toBe("center");
      else expect(bond).toEqual(original.bonds.find((candidate) => candidate.id === bond.id));
    }
    expect(changed.selection).toEqual(document.selection);
    expect(selectedMolecule(changed).structure).toBe(original.structure);
    expect(selectedMolecule(changed).chemistry).toEqual(original.chemistry);
    expect(applyMoleculeDoubleBondPosition(changed, targets, "center")).toBe(changed);
    expect(selectedMolecule(applyMoleculeDoubleBondPosition(changed, targets, "automatic")).bonds.find((bond) => bond.id === doubles[0].id)?.display?.doubleBondSide).toBeUndefined();
  });

  it("defaults cyclic double-bond secondary lines toward the ring interior", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Cyclopentene Display"), { x: 260, y: 260 });
    const vertices = cyclopentaneVerticesFromBond(selectedMolecule(document));
    const withThirdAtom = applyFreeformSingleBondToolAtPoint(
      document,
      "mol_bond_001",
      "atom_002",
      vertices[2],
      { forceCustomLength: true }
    );
    const withFourthAtom = applyFreeformSingleBondToolAtPoint(
      withThirdAtom,
      "mol_bond_001",
      "atom_003",
      vertices[3],
      { forceCustomLength: true }
    );
    const withFifthAtom = applyFreeformSingleBondToolAtPoint(
      withFourthAtom,
      "mol_bond_001",
      "atom_004",
      vertices[4],
      { forceCustomLength: true }
    );
    const closedRing = applyFreeformSingleBondToolAtPoint(
      withFifthAtom,
      "mol_bond_001",
      "atom_005",
      vertices[0],
      { forceCustomLength: true }
    );
    const cyclopentene = cycleNativeBondOrder(closedRing, "bond_001");

    expect(selectedMolecule(cyclopentene).bonds.find((bond) => bond.id === "bond_001")).toMatchObject({
      order: "double",
      display: { doubleBondSide: "left" }
    });
  });

  it("builds a ketone and lets further order cycling overfill oxygen with a warning", () => {
    const propane = growFromAtom(
      insertNativeSingleBondMolecule(createPhase4Document("Ketone"), { x: 240, y: 260 }),
      "atom_002",
      0
    );
    const molecule = selectedMolecule(propane);
    const carbonylCarbon = molecule.atoms.find((atom) => atom.id === "atom_002");
    if (!carbonylCarbon) {
      throw new Error("Expected center carbon.");
    }

    const withOxygen = applyFreeformSingleBondToolAtPoint(
      propane,
      molecule.id,
      carbonylCarbon.id,
      { x: carbonylCarbon.x, y: carbonylCarbon.y - nativeBondLengthPx },
      { forceCustomLength: true }
    );
    const oxygenAtomId = selectedMolecule(withOxygen).atoms.at(-1)?.id;
    if (!oxygenAtomId) {
      throw new Error("Expected oxygen atom target.");
    }

    const alcohol = setNativeAtomElement(withOxygen, oxygenAtomId, "O");
    const ketone = cycleNativeBondOrder(alcohol, "bond_003");
    const capped = cycleNativeBondOrder(ketone, "bond_003");

    expect(selectedMolecule(ketone).bonds.find((bond) => bond.id === "bond_003")).toMatchObject({ order: "double" });
    expect(selectedMolecule(ketone).structure).toContain("=O");
    expect(selectedMolecule(ketone).chemistry).toMatchObject({ formula: "C3H6O", atomCount: 4, bondCount: 3 });
    expect(selectedMolecule(capped).bonds.find(bond => bond.id === "bond_003")?.order).toBe("triple");
    expect(nativeMoleculeInvalidAtomStates(selectedMolecule(capped)).map(state => state.atomId)).toContain(oxygenAtomId);
  });

  it("adds a carbonyl from a hovered carbon with K without over-valencing carbon", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Carbonyl Key"), { x: 240, y: 260 });
    const molecule = selectedMolecule(document);
    const carbon = molecule.atoms.find((atom) => atom.id === "atom_001");
    if (!carbon) {
      throw new Error("Expected carbonyl source atom.");
    }

    const carbonyl = applyNativeCarbonylAtAtomTarget(document, {
      objectId: molecule.id,
      kind: "atom",
      atomId: carbon.id,
      distanceToPointer: 0
    });
    const carbonylMolecule = selectedMolecule(carbonyl);
    const oxygen = carbonylMolecule.atoms.find((atom) => atom.element === "O");
    const carbonylBond = carbonylMolecule.bonds.find((bond) =>
      bond.order === "double" && bond.fromAtomId === carbon.id && bond.toAtomId === oxygen?.id
    );
    const secondAttempt = applyNativeCarbonylAtAtomTarget(carbonyl, {
      objectId: carbonylMolecule.id,
      kind: "atom",
      atomId: carbon.id,
      distanceToPointer: 0
    });

    expect(oxygen).toBeDefined();
    expect(carbonylBond).toMatchObject({ order: "double" });
    expect(carbonylBond?.display?.doubleBondSide).toBeUndefined();
    expect(oxygen?.y).toBeLessThan(carbon.y);
    expect(carbonylMolecule.structure).toContain("=O");
    expect(carbonylMolecule.chemistry).toMatchObject({ formula: "C2H4O", atomCount: 3, bondCount: 2 });
    // The carbonyl carbon can't take a second C=O, so — like ChemDraw's carbonyl hotkey — the
    // repeat press sprouts a new carbon along the open direction and puts the C=O on it, never
    // over-valencing the hovered carbon.
    const secondMolecule = selectedMolecule(secondAttempt);
    expect(secondMolecule.atoms).toHaveLength(carbonylMolecule.atoms.length + 2);
    expect(secondMolecule.atoms.filter((atom) => atom.element === "O")).toHaveLength(2);
    expect(nativeMoleculeInvalidAtomStates(secondMolecule)).toHaveLength(0);
  });

  it("builds furan-like ring valence with oxygen and two double bonds", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Furan"), { x: 260, y: 260 });
    const vertices = cyclopentaneVerticesFromBond(selectedMolecule(document));
    const withThirdAtom = applyFreeformSingleBondToolAtPoint(
      document,
      "mol_bond_001",
      "atom_002",
      vertices[2],
      { forceCustomLength: true }
    );
    const withFourthAtom = applyFreeformSingleBondToolAtPoint(
      withThirdAtom,
      "mol_bond_001",
      "atom_003",
      vertices[3],
      { forceCustomLength: true }
    );
    const withFifthAtom = applyFreeformSingleBondToolAtPoint(
      withFourthAtom,
      "mol_bond_001",
      "atom_004",
      vertices[4],
      { forceCustomLength: true }
    );
    const closedRing = applyFreeformSingleBondToolAtPoint(
      withFifthAtom,
      "mol_bond_001",
      "atom_005",
      vertices[0],
      { forceCustomLength: true }
    );
    const oxygenRing = setNativeAtomElement(closedRing, "atom_003", "O");
    const firstDouble = cycleNativeBondOrder(oxygenRing, "bond_001");
    const furan = cycleNativeBondOrder(firstDouble, "bond_004");
    const oxygenDoubleAttempt = cycleNativeBondOrder(furan, "bond_002");
    const molecule = selectedMolecule(furan);

    expect(molecule.bonds.find((bond) => bond.id === "bond_001")).toMatchObject({ order: "double" });
    expect(molecule.bonds.find((bond) => bond.id === "bond_004")).toMatchObject({ order: "double" });
    expect(molecule.chemistry).toMatchObject({ formula: "C4H4O", atomCount: 5, bondCount: 5 });
    expect(molecule.structure).toContain("=");
    expect(selectedMolecule(oxygenDoubleAttempt).bonds.find(bond => bond.id === "bond_002")?.order).toBe("double");
    expect(nativeMoleculeInvalidAtomStates(selectedMolecule(oxygenDoubleAttempt)).map(state => state.atomId)).toContain("atom_003");
  });

  it("maps only common single-letter atom keys", () => {
    expect(nativeElementFromKeyboardKey("b")).toBe("B");
    expect(nativeElementFromKeyboardKey("N")).toBe("N");
    expect(nativeElementFromKeyboardKey("o")).toBe("O");
    expect(nativeElementFromKeyboardKey("f")).toBe("F");
    expect(nativeElementFromKeyboardKey("i")).toBe("I");
    expect(nativeElementFromKeyboardKey("v")).toBeUndefined();
    expect(nativeElementFromKeyboardKey("Cl")).toBeUndefined();
    expect(nativeElementFromKeyboardKey("x")).toBeUndefined();
  });

  it("normalizes full atom labels and validates real element symbols", () => {
    expect(normalizeNativeAtomElementLabel("cl")).toBe("Cl");
    expect(normalizeNativeAtomElementLabel("iPr")).toBe("iPr");
    expect(nativeElementFromAtomLabel("cl")).toBe("Cl");
    expect(nativeElementFromAtomLabel("Br")).toBe("Br");
    expect(nativeElementFromAtomLabel("Xx")).toBeUndefined();
  });

  it("updates hovered atom labels to full element symbols, accepts generic labels and flags unrecognized text", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Atom Labels"), { x: 300, y: 300 });
    const molecule = selectedMolecule(document);
    const target = {
      objectId: molecule.id,
      kind: "atom",
      atomId: "atom_001",
      distanceToPointer: 0
    } as const;
    const chloride = applyNativeAtomElementTarget(document, target, "cl");
    const labeled = selectedMolecule(chloride);
    const generic = applyNativeAtomElementTarget(chloride, target, "X");
    const genericMolecule = selectedMolecule(generic);
    const unrecognized = applyNativeAtomElementTarget(generic, target, "Xx");
    const unrecognizedMolecule = selectedMolecule(unrecognized);
    const yttrium = applyNativeAtomElementTarget(unrecognized, target, "Y");
    const yMolecule = selectedMolecule(yttrium);

    expect(labeled.atoms.find((atom) => atom.id === "atom_001")).toMatchObject({ element: "Cl" });
    expect(atomDisplayLabel(labeled.atoms[0], labeled.bonds, undefined, labeled.atoms)).toBe("Cl");
    expect(nativeMoleculeInvalidAtomStates(labeled)).toEqual([]);
    // A deliberate placeholder is not a mistake.
    expect(genericMolecule.atoms.find((atom) => atom.id === "atom_001")).toMatchObject({ element: "X" });
    expect(nativeMoleculeInvalidAtomStates(genericMolecule)).toEqual([]);
    // Unrecognized text is still applied verbatim, and flagged as text rather than structure.
    expect(unrecognizedMolecule.atoms.find((atom) => atom.id === "atom_001")).toMatchObject({ element: "Xx" });
    expect(atomDisplayLabel(unrecognizedMolecule.atoms[0], unrecognizedMolecule.bonds, undefined, unrecognizedMolecule.atoms)).toBe("Xx");
    expect(nativeMoleculeInvalidAtomStates(unrecognizedMolecule)).toMatchObject([{ atomId: "atom_001", unrecognizedLabel: true }]);
    // "Y" is yttrium: elements win over every other reading.
    expect(yMolecule.atoms.find((atom) => atom.id === "atom_001")).toMatchObject({ element: "Y" });
    expect(nativeMoleculeInvalidAtomStates(yMolecule)).toEqual([]);
  });

  it("keeps actual element labels valence-checked after atom relabeling", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Atom Label Valence"), { x: 300, y: 300 });
    const molecule = selectedMolecule(document);
    const withBranches = [45, 135, -90].reduce(
      (current, angle) => growFromAtom(current, "atom_001", angle),
      document
    );
    const target = {
      objectId: molecule.id,
      kind: "atom",
      atomId: "atom_001",
      distanceToPointer: 0
    } as const;
    const nitrogen = applyNativeAtomElementTarget(withBranches, target, "N");
    const nitrogenMolecule = selectedMolecule(nitrogen);

    expect(nitrogenMolecule.atoms.find((atom) => atom.id === "atom_001")).toMatchObject({ element: "N" });
    expect(nativeMoleculeInvalidAtomStates(nitrogenMolecule)[0]).toMatchObject({
      atomId: "atom_001",
      element: "N",
      valid: false
    });
  });

  it("creates and edits native text objects without changing chemistry objects", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Text Objects"), { x: 300, y: 300 });
    const withText = insertNativeTextObject(document, { x: 120, y: 140 }, "Yield 82%", {
      fontFamily: "Times New Roman, Times, serif",
      fontSizePx: 24,
      color: "#b3261e",
      textAlign: "center"
    });
    const textObject = getSelectedTextObject(withText);
    if (!textObject) {
      throw new Error("Expected inserted text object to be selected.");
    }
    const renamed = updateNativeTextObjectText(withText, textObject.id, "Yield 91%");
    const styled = updateNativeTextObjectStyle(renamed, textObject.id, {
      letterSpacingPx: 0.8,
      lineHeight: 1.55,
      paragraphSpacingPx: 4,
      fontWeight: 700
    });
    const molecule = styled.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule");
    const editedText = styled.pages[0].objects.find((object): object is TextObject => object.id === textObject.id);

    expect(editedText).toMatchObject({
      type: "text",
      text: "Yield 91%",
      style: {
        fontFamily: "Times New Roman, Times, serif",
        fontSizePx: 24,
        color: "#b3261e",
        textAlign: "center",
        letterSpacingPx: 0.8,
        lineHeight: 1.55,
        paragraphSpacingPx: 4,
        fontWeight: 700
      }
    });
    expect(molecule?.atoms).toHaveLength(2);
    expect(molecule?.bonds).toHaveLength(1);
  });

  it("updates native text script spans without changing chemistry objects", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Text Script"), { x: 300, y: 300 });
    const withText = insertNativeTextObject(document, { x: 120, y: 140 }, "H2O");
    const textObject = getSelectedTextObject(withText);
    if (!textObject) {
      throw new Error("Expected inserted text object to be selected.");
    }

    const scripted = updateNativeTextObjectScript(withText, textObject.id, "subscript");
    const typed = updateNativeTextObjectText(scripted, textObject.id, "H2SO4");
    const molecule = scripted.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule");
    const scriptedText = getSelectedTextObject(scripted);
    const typedText = getSelectedTextObject(typed);

    expect(scriptedText?.spans).toEqual([{ text: "H2O", script: "subscript", style: {} }]);
    expect(typedText?.spans).toEqual([{ text: "H2SO4", script: "subscript", style: {} }]);
    expect(scriptedText?.text).toBe("H2O");
    expect(molecule?.atoms).toHaveLength(2);
    expect(molecule?.bonds).toHaveLength(1);
  });

  it.each(["subscript", "superscript", "normal"] as const)(
    "preserves character styles when setting the entire text box to %s",
    script => {
      const withText = insertNativeTextObject(createPhase4Document("Text Script Style"), { x: 120, y: 140 }, "ABC");
      const textObject = getSelectedTextObject(withText);
      if (!textObject) throw new Error("Expected inserted text object to be selected.");

      const bold = updateNativeTextObjectStyleRange(withText, textObject.id, { start: 1, end: 2 }, { fontWeight: 700 });
      const scripted = updateNativeTextObjectScript(bold, textObject.id, script);
      expect(getSelectedTextObject(scripted)?.spans).toEqual([
        { text: "A", script, style: {} },
        { text: "B", script, style: { fontWeight: 700 } },
        { text: "C", script, style: {} }
      ]);
    }
  );

  it("updates only the selected text range and preserves mixed spans while typing", () => {
    const withText = insertNativeTextObject(createPhase4Document("Text Range Style"), { x: 120, y: 140 }, "H2SO4");
    const textObject = getSelectedTextObject(withText);
    if (!textObject) {
      throw new Error("Expected inserted text object to be selected.");
    }

    const scripted = updateNativeTextObjectScriptRange(withText, textObject.id, { start: 1, end: 2 }, "subscript");
    const colored = updateNativeTextObjectStyleRange(scripted, textObject.id, { start: 3, end: 4 }, { color: "#b3261e" });
    const typed = updateNativeTextObjectText(colored, textObject.id, "H2SO4+");
    const updated = getSelectedTextObject(typed);

    expect(updated?.spans).toEqual([
      { text: "H", script: "normal", style: {} },
      { text: "2", script: "subscript", style: {} },
      { text: "S", script: "normal", style: {} },
      { text: "O", script: "normal", style: { color: "#b3261e" } },
      { text: "4+", script: "normal", style: {} }
    ]);
  });

  it("applies a selected color to selected molecule drawing and selected text", () => {
    const withMolecule = insertNativeSingleBondMolecule(
      createPhase4Document("Selected Color"),
      { x: 300, y: 300 }
    );
    const molecule = selectedMolecule(withMolecule);
    const withText = insertNativeTextObject(withMolecule, { x: 120, y: 140 }, "label");
    const textObject = getSelectedTextObject(withText);
    if (!textObject) {
      throw new Error("Expected inserted text object to be selected.");
    }

    const selected = applyPatches(withText, [{
      op: "setSelection",
      pageId: withText.pages[0].id,
      objectIds: [molecule.id, textObject.id]
    }]);
    const colored = applyObjectColorToDocumentObjects(selected, "#1f5fbf");
    const coloredMolecule = moleculeById(colored, molecule.id);
    const coloredText = colored.pages[0].objects.find((object): object is TextObject => object.id === textObject.id && object.type === "text");

    expect(coloredMolecule.style).toMatchObject({
      bondColor: "#1f5fbf",
      atomLabelColor: "#1f5fbf"
    });
    expect(coloredText?.style).toMatchObject({ color: "#1f5fbf" });
    expect(colored.selection.objectIds).toEqual([molecule.id, textObject.id]);
  });

  it("keeps native art graphics editable, persistent, undoable, and warning-backed", async () => {
    const document = createPhase4Document("Native Graphic Workflow");
    const inserted = insertNativeArtGraphicObject(document, { x: 220, y: 180 }, "tool.art.roundedRectGloss");
    const objectId = inserted.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted art object to be selected.");
    }

    const insertedGraphic = graphicById(inserted, objectId);
    expect(insertedGraphic).toMatchObject({
      type: "graphic",
      graphicKind: "rect",
      data: {
        artToolId: "roundedRectGloss",
        cornerRadiusPx: 7
      },
      style: {
        source: "chemdraft-native-art",
        artToolCommandId: "tool.art.roundedRectGloss",
        fillMode: "gloss",
        strokeColor: "#111111",
        fillColor: "#111111"
      }
    });

    const insertionCandidate = createNativeArtGraphicObject(document, { x: 360, y: 200 }, "tool.art.lineWavy");
    if (!insertionCandidate) {
      throw new Error("Expected native art tool to create a graphic object.");
    }
    const insertedHistory = applyPatchWithHistory(
      createDocumentHistory(document),
      { op: "addObject", pageId: document.pages[0].id, object: insertionCandidate }
    );
    expect(undo(insertedHistory).present.pages[0].objects).toHaveLength(0);
    expect(redo(undo(insertedHistory)).present.pages[0].objects[0]).toMatchObject({
      type: "graphic",
      graphicKind: "path",
      data: {
        artPathKind: "wavy"
      }
    });

    const colored = applyObjectColorToDocumentObjects(inserted, "#1d7f68");
    const coloredGraphic = graphicById(colored, objectId);
    expect(coloredGraphic.style).toMatchObject({
      color: "#1d7f68",
      strokeColor: "#1d7f68",
      fillColor: "#1d7f68"
    });
    const colorHistory = {
      past: [inserted],
      present: colored,
      future: []
    };
    expect(graphicById(undo(colorHistory).present, objectId).style.strokeColor).toBe("#111111");
    expect(graphicById(redo(undo(colorHistory)).present, objectId).style.strokeColor).toBe("#1d7f68");

    const center = {
      x: coloredGraphic.x + coloredGraphic.width / 2,
      y: coloredGraphic.y + coloredGraphic.height / 2
    };
    const stretched = scaleDocumentObjectsAroundPoint(colored, [objectId], center, 1.5, 0.5);
    const stretchedGraphic = graphicById(stretched, objectId);
    expect(stretchedGraphic.width).toBeCloseTo(108, 3);
    expect(stretchedGraphic.height).toBeCloseTo(20, 3);

    const rotated = rotateDocumentObject(stretched, objectId, 37);
    expect(graphicById(rotated, objectId).rotation).toBeCloseTo(37, 3);

    const tilted = applyDocumentObjectProjectedPlaneTilt(rotated, objectId, 21, -13);
    const tiltedGraphic = graphicById(tilted, objectId);
    expect(tiltedGraphic.style).toMatchObject({
      tiltXDegrees: 21,
      tiltYDegrees: -13
    });
    const beyondSixtyTilted = applyDocumentObjectProjectedPlaneTilt(rotated, objectId, 180, -180);
    expect(graphicById(beyondSixtyTilted, objectId).style).toMatchObject({
      tiltXDegrees: 180,
      tiltYDegrees: -180
    });
    const wrappedTilted = applyDocumentObjectProjectedPlaneTilt(rotated, objectId, 420, -370);
    expect(graphicById(wrappedTilted, objectId).style).toMatchObject({
      tiltXDegrees: 60,
      tiltYDegrees: -10
    });
    const transformHistory = {
      past: [colored],
      present: tilted,
      future: []
    };
    expect(graphicById(undo(transformHistory).present, objectId).width).toBeCloseTo(72, 3);
    expect(graphicById(redo(undo(transformHistory)).present, objectId).style.tiltYDegrees).toBe(-13);

    const payload = createNativeSavePayload(tilted);
    const reopened = openNativeDocument(payload.contents);
    expect(reopened.source).toBe("native-payload");
    expect(graphicById(reopened.document ?? document, objectId)).toEqual(tiltedGraphic);

    const svg = (await exportPhase4Svg(tilted, { includeWarnings: true }));
    expect(svg.contents).toContain('data-object-id="' + objectId + '"');
    expect(svg.contents).toContain('id="graphic-gloss-' + objectId + '"');
    expect(svg.contents).toContain('gradientUnits="userSpaceOnUse"');
    expect(svg.contents).toContain('gradientTransform="matrix(');
    expect(svg.contents).toContain('fill="url(#graphic-gloss-' + objectId + ')"');
    expect(svg.warnings).toEqual([]);

    const cdxml = exportPhase4Cdxml(tilted);
    const graphicCdxmlWarnings = cdxml.warnings.filter((warning) => warning.code.startsWith("cdxml.graphic_"));
    expect(cdxml.contents).toContain('GraphicType="Rectangle"');
    expect(cdxml.contents).toContain('RectangleType="RoundEdge Filled"');
    expect(cdxml.contents).toContain('CornerRadius="525"');
    const colorTable = cdxml.contents.match(/<colortable>([\s\S]*?)<\/colortable>/)?.[1] ?? "";
    const colors = [...colorTable.matchAll(/<color\b[^>]*>/g)].map(([entry]) =>
      "#" + ["r", "g", "b"].map((channel) =>
        Math.round(Number(entry.match(new RegExp(`${channel}="([^"]+)"`))?.[1]) * 255).toString(16).padStart(2, "0")).join(""));
    const colorIndex = colors.indexOf("#1d7f68");
    expect(colorIndex).toBeGreaterThanOrEqual(0);
    expect(cdxml.contents).toMatch(new RegExp(`<graphic\\b[^>]*color="${colorIndex + 2}"`));
    expect(graphicCdxmlWarnings.map((warning) => warning.code)).toEqual([
      "cdxml.graphic_gloss_payload_only",
      "cdxml.graphic_tilt_payload_only"
    ]);
    expect(graphicCdxmlWarnings.every((warning) => warning.objectId === objectId)).toBe(true);
  });

  it("inserts native art arrows as path graphics with an end marker", () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Native Art Arrow"),
      { x: 220, y: 180 },
      "tool.art.arrow"
    );
    const objectId = inserted.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted arrow to be selected.");
    }

    expect(graphicById(inserted, objectId)).toMatchObject({
      type: "graphic",
      graphicKind: "path",
      data: {
        artPathKind: "line",
        artToolId: "arrow",
        markerEnd: { kind: "filled-arrow", sizePx: 16 }
      },
      style: {
        artToolCommandId: "tool.art.arrow",
        strokeLineCap: "butt"
      }
    });
  });

  it("lets a dashed arrow tool remember an explicitly solid default", () => {
    try {
      // The dashed reaction-arrow tool ships strokeDasharray "6 6". Making one solid and saving it
      // as the default must clear that base dash — capturing only present strings left the saved
      // style with no instruction to clear it, so the next arrow came back dashed.
      const dashedDoc = applyNativeArtLineToolAtPoint(
        createPhase4Document("Dashed Default Solid"),
        { x: 100, y: 300 },
        { x: 220, y: 300 },
        "tool.art.reactionArrowDashed"
      );
      const dashedId = dashedDoc.selection.objectIds[0]!;
      expect(graphicById(dashedDoc, dashedId).style.strokeDasharray).toBe("6 6");

      const solidDoc = applyPatches(dashedDoc, [{
        op: "updateObject",
        objectId: dashedId,
        changes: { style: { ...graphicById(dashedDoc, dashedId).style, strokeDasharray: undefined } }
      }]);
      const captured = nativeArrowStyleDefaultFromGraphic(graphicById(solidDoc, dashedId));
      if (!captured) {
        throw new Error("Expected the dashed arrow to yield a default style.");
      }
      // Explicitly solid is recorded, not merely omitted.
      expect(captured.style.strokeDasharray).toBeNull();
      setNativeArrowStyleDefault(captured.toolId, captured.style);

      const nextDashed = applyNativeArtLineToolAtPoint(
        createPhase4Document("Dashed Default Applied"),
        { x: 100, y: 340 },
        { x: 220, y: 340 },
        "tool.art.reactionArrowDashed"
      );
      expect(graphicById(nextDashed, nextDashed.selection.objectIds[0]!).style.strokeDasharray).toBeUndefined();

      // And the reverse still works: a dash captured from a solid tool applies to new arrows.
      const solidToolDoc = applyNativeArtLineToolAtPoint(
        createPhase4Document("Solid Default Dashed"),
        { x: 100, y: 380 },
        { x: 220, y: 380 },
        "tool.art.reactionArrow"
      );
      const solidToolId = solidToolDoc.selection.objectIds[0]!;
      const nowDashed = applyPatches(solidToolDoc, [{
        op: "updateObject",
        objectId: solidToolId,
        changes: { style: { ...graphicById(solidToolDoc, solidToolId).style, strokeDasharray: "4 3" } }
      }]);
      const dashCapture = nativeArrowStyleDefaultFromGraphic(graphicById(nowDashed, solidToolId));
      setNativeArrowStyleDefault(dashCapture!.toolId, dashCapture!.style);
      const nextSolidTool = applyNativeArtLineToolAtPoint(
        createPhase4Document("Solid Default Dashed Applied"),
        { x: 100, y: 420 },
        { x: 220, y: 420 },
        "tool.art.reactionArrow"
      );
      expect(graphicById(nextSolidTool, nextSolidTool.selection.objectIds[0]!).style.strokeDasharray).toBe("4 3");
    } finally {
      clearNativeArrowStyleDefaults();
    }
  });

  it("captures a right-clicked arrow's style as the tool default and applies it to new arrows", () => {
    try {
      // A resized retro arrow becomes the default: subsequent retros draw at that heft.
      const retroDoc = applyNativeArtLineToolDefaultAtPoint(
        createPhase4Document("Arrow Default Retro"),
        { x: 120, y: 200 },
        "tool.art.retroArrow"
      );
      const retroId = retroDoc.selection.objectIds[0]!;
      const scaledRetroDoc = applyPatches(retroDoc, [{
        op: "updateObject",
        objectId: retroId,
        changes: { data: { ...graphicById(retroDoc, retroId).data, dualShaftScale: 2.5 } }
      }]);
      const captured = nativeArrowStyleDefaultFromGraphic(graphicById(scaledRetroDoc, retroId));
      if (!captured) {
        throw new Error("Expected the retro arrow to yield a default style.");
      }
      expect(captured.toolId).toBe("retroArrow");
      expect(captured.style.dualShaftScale).toBe(2.5);
      setNativeArrowStyleDefault(captured.toolId, captured.style);

      const nextRetro = applyNativeArtLineToolDefaultAtPoint(
        createPhase4Document("Arrow Default Retro Applied"),
        { x: 140, y: 220 },
        "tool.art.retroArrow"
      );
      expect(graphicById(nextRetro, nextRetro.selection.objectIds[0]!).data.dualShaftScale).toBe(2.5);

      // A bent reaction arrow with a grown head: new reaction arrows bow proportionally and keep the
      // head size, at any drawn length.
      const reactionDoc = applyNativeArtLineToolAtPoint(
        createPhase4Document("Arrow Default Reaction"),
        { x: 100, y: 300 },
        { x: 220, y: 300 },
        "tool.art.reactionArrow"
      );
      const reactionId = reactionDoc.selection.objectIds[0]!;
      const bentDoc = applyPatches(reactionDoc, [{
        op: "updateObject",
        objectId: reactionId,
        changes: {
          data: {
            ...graphicById(reactionDoc, reactionId).data,
            artPathKind: "quadratic",
            pathControlPoint: { x: 160, y: 270 },
            markerEnd: { kind: "filled-arrow", sizePx: 24 }
          }
        }
      }]);
      const reactionCaptured = nativeArrowStyleDefaultFromGraphic(graphicById(bentDoc, reactionId));
      if (!reactionCaptured) {
        throw new Error("Expected the reaction arrow to yield a default style.");
      }
      expect(reactionCaptured.style.markerEndSizePx).toBe(24);
      expect(reactionCaptured.style.bowFrac).toBeCloseTo(0.25, 3);
      setNativeArrowStyleDefault(reactionCaptured.toolId, reactionCaptured.style);

      const nextReaction = applyNativeArtLineToolAtPoint(
        createPhase4Document("Arrow Default Reaction Applied"),
        { x: 100, y: 400 },
        { x: 340, y: 400 },
        "tool.art.reactionArrow"
      );
      const drawn = graphicById(nextReaction, nextReaction.selection.objectIds[0]!);
      expect(drawn.data.markerEnd).toEqual({ kind: "filled-arrow", sizePx: 24 });
      expect(drawn.data.artPathKind).toBe("quadratic");
      // Bow scales with the drawn length: 0.25 x 240 = 60 above the midpoint (240, 400).
      expect(drawn.data.pathControlPoint?.x).toBeCloseTo(220, 3);
      expect(drawn.data.pathControlPoint?.y).toBeCloseTo(340, 3);

      // Curved (arc) arrows: sweep and head size carry through the click-placement path.
      const curvedDoc = insertNativeArtGraphicObject(
        createPhase4Document("Arrow Default Curved"),
        { x: 200, y: 200 },
        "tool.art.curvedArrow90"
      );
      const curvedId = curvedDoc.selection.objectIds[0]!;
      const sweptDoc = applyPatches(curvedDoc, [{
        op: "updateObject",
        objectId: curvedId,
        changes: {
          data: {
            ...graphicById(curvedDoc, curvedId).data,
            arcSweepRadians: Math.PI * 1.2
          }
        }
      }]);
      const curvedCaptured = nativeArrowStyleDefaultFromGraphic(graphicById(sweptDoc, curvedId));
      if (!curvedCaptured) {
        throw new Error("Expected the curved arrow to yield a default style.");
      }
      setNativeArrowStyleDefault(curvedCaptured.toolId, curvedCaptured.style);
      const nextCurved = insertNativeArtGraphicObject(
        createPhase4Document("Arrow Default Curved Applied"),
        { x: 260, y: 260 },
        "tool.art.curvedArrow90"
      );
      expect(graphicById(nextCurved, nextCurved.selection.objectIds[0]!).data.arcSweepRadians)
        .toBeCloseTo(Math.PI * 1.2, 6);

      // Non-arrow art objects never offer the capture.
      const lobeDoc = insertNativeArtGraphicObject(
        createPhase4Document("Arrow Default Lobe"),
        { x: 200, y: 200 },
        "tool.lobe"
      );
      expect(nativeArrowStyleDefaultFromGraphic(graphicById(lobeDoc, lobeDoc.selection.objectIds[0]!)))
        .toBeUndefined();
    } finally {
      clearNativeArrowStyleDefaults();
    }
  });

  it("draws reaction/resonance art arrows between two dragged endpoints", () => {
    const start = { x: 200, y: 300 };
    const end = { x: 520, y: 360 };
    const drawn = applyNativeArtLineToolAtPoint(
      createPhase4Document("Native Art Reaction Arrow"),
      start,
      end,
      "tool.art.reactionArrow"
    );
    const objectId = drawn.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected drawn reaction arrow to be selected.");
    }

    const object = graphicById(drawn, objectId);
    // The tail follows the press and the head follows the release, so length + angle track the drag —
    // exactly what a fixed-box plop cannot express.
    expect(object.data.lineStart).toEqual(start);
    expect(object.data.lineEnd).toEqual(end);
    expect(object.data.artToolId).toBe("reactionArrow");
    expect(object.data.markerEnd).toEqual({ kind: "filled-arrow", sizePx: 16 });
    expect(object.data.markerStart).toBeUndefined();
    // Bounding box encloses both endpoints (plus stroke/arrowhead padding).
    expect(object.x).toBeLessThanOrEqual(start.x);
    expect(object.y).toBeLessThanOrEqual(start.y);
    expect(object.x + object.width).toBeGreaterThanOrEqual(end.x);
    expect(object.y + object.height).toBeGreaterThanOrEqual(end.y);

    const resonance = applyNativeArtLineToolAtPoint(
      createPhase4Document("Native Art Resonance Arrow"),
      start,
      end,
      "tool.art.resonanceArrow"
    );
    const resonanceObject = graphicById(resonance, resonance.selection.objectIds[0]!);
    expect(resonanceObject.data.artToolId).toBe("resonanceArrow");
    expect(resonanceObject.data.markerStart).toEqual({ kind: "filled-arrow", sizePx: 16 });
    expect(resonanceObject.data.markerEnd).toEqual({ kind: "filled-arrow", sizePx: 16 });
  });

  it("drops a default horizontal art arrow on a plain click (no drag)", () => {
    const clicked = applyNativeArtLineToolDefaultAtPoint(
      createPhase4Document("Native Art Default Arrow"),
      { x: 240, y: 260 },
      "tool.art.reactionArrow"
    );
    const object = graphicById(clicked, clicked.selection.objectIds[0]!);
    const startPoint = object.data.lineStart!;
    const endPoint = object.data.lineEnd!;
    // Horizontal, default length, tail at the press point.
    expect(startPoint).toEqual({ x: 240, y: 260 });
    expect(endPoint.y).toBe(260);
    expect(endPoint.x - startPoint.x).toBe(nativeArtLineDefaultLengthPx);
  });

  it("defines the preconfigured arrow variants with their expected geometry", () => {
    const document = createPhase4Document("Preconfigured Arrow Variants");
    const byTool = (commandId: string) => {
      const inserted = insertNativeArtGraphicObject(document, { x: 220, y: 180 }, commandId);
      const objectId = inserted.selection.objectIds[0];
      if (!objectId) {
        throw new Error(`Expected ${commandId} to insert and select an object.`);
      }
      return graphicById(inserted, objectId);
    };

    const bold = byTool("tool.art.reactionArrowBold");
    expect(bold.data.markerEnd).toEqual({ kind: "filled-arrow", sizePx: 24 });
    expect(bold.data.artPathKind).toBe("line");

    const dashed = byTool("tool.art.reactionArrowDashed");
    expect(dashed.style.strokeDasharray).toBe("6 6");
    expect(dashed.data.markerEnd).toEqual({ kind: "filled-arrow", sizePx: 16 });

    const curved = byTool("tool.art.curvedArrow180");
    expect(curved.data.artPathKind).toBe("arc");
    expect(curved.data.markerEnd).toEqual({ kind: "filled-arrow", sizePx: 16 });

    const fishhook = byTool("tool.art.fishhookArrow");
    expect(fishhook.data.markerEnd).toEqual({ kind: "half-arrow", sizePx: 16 });

    const fishhookCurved = byTool("tool.art.fishhookCurved");
    expect(fishhookCurved.data.artPathKind).toBe("arc");
    expect(fishhookCurved.data.markerEnd).toEqual({ kind: "half-arrow", sizePx: 16 });

    const noReaction = byTool("tool.art.noReactionArrow");
    expect(noReaction.data.shaftMark).toBe("cross");
    expect(noReaction.data.markerEnd).toEqual({ kind: "filled-arrow", sizePx: 16 });
  });

  it("classifies arrow-family tools for arrow-mode hover editing", () => {
    // Line-family arrows and lines: hover-editable and drag-to-draw.
    expect(nativeArtToolSupportsArrowHoverEdit("tool.art.reactionArrowBold")).toBe(true);
    expect(nativeArtToolSupportsArrowHoverEdit("tool.art.reactionArrowDashed")).toBe(true);
    expect(nativeArtToolSupportsArrowHoverEdit("tool.art.fishhookArrow")).toBe(true);
    expect(nativeArtToolSupportsArrowHoverEdit("tool.art.noReactionArrow")).toBe(true);
    // Arrow-family arcs: hover-editable but not drag-to-draw (preset arc placement).
    expect(nativeArtToolSupportsArrowHoverEdit("tool.art.curvedArrow90")).toBe(true);
    expect(nativeArtToolSupportsArrowHoverEdit("tool.art.curvedArrow180")).toBe(true);
    expect(nativeArtToolSupportsArrowHoverEdit("tool.art.fishhookCurved")).toBe(true);
    expect(nativeArtToolIsLineDraw("tool.art.curvedArrow180")).toBe(false);
    // Plain arcs and shapes stay excluded.
    expect(nativeArtToolSupportsArrowHoverEdit("tool.art.arc180")).toBe(false);
    expect(nativeArtToolSupportsArrowHoverEdit("tool.art.rect")).toBe(false);
  });

  it("classifies only line/wavy art tools as drag-to-draw", () => {
    expect(nativeArtToolIsLineDraw("tool.art.reactionArrow")).toBe(true);
    expect(nativeArtToolIsLineDraw("tool.art.resonanceArrow")).toBe(true);
    expect(nativeArtToolIsLineDraw("tool.art.arrow")).toBe(true);
    expect(nativeArtToolIsLineDraw("tool.art.line")).toBe(true);
    expect(nativeArtToolIsLineDraw("tool.art.lineWavy")).toBe(true);
    // Arcs, closed shapes, and node-path tools keep fixed-box / multi-click placement.
    expect(nativeArtToolIsLineDraw("tool.art.arc180")).toBe(false);
    expect(nativeArtToolIsLineDraw("tool.art.rect")).toBe(false);
    expect(nativeArtToolIsLineDraw("tool.art.polyline")).toBe(false);
    expect(nativeArtToolIsLineDraw("tool.art.pen")).toBe(false);
  });

  it("inserts native art polylines as path-node graphics", () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Native Art Polyline"),
      { x: 220, y: 180 },
      "tool.art.polyline"
    );
    const objectId = inserted.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted polyline to be selected.");
    }

    expect(graphicById(inserted, objectId)).toMatchObject({
      type: "graphic",
      graphicKind: "path",
      x: 172,
      y: 144,
      width: 96,
      height: 72,
      data: {
        artPathKind: "polyline",
        artToolId: "polyline",
        pathNodes: [
          { point: { x: 180, y: 202 } },
          { point: { x: 216, y: 158 } },
          { point: { x: 260, y: 190 } }
        ]
      },
      style: {
        artToolCommandId: "tool.art.polyline",
        strokeColor: "#111111",
        fillColor: "none"
      }
    });
  });

  it("creates native art polylines from clicked path points", () => {
    const inserted = nativePolylinePathDocument(
      createPhase4Document("Native Polyline Path"),
      [
        { x: 160, y: 140 },
        { x: 220, y: 168 },
        { x: 204, y: 224 }
      ],
      "tool.art.polyline"
    );
    const objectId = inserted.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected clicked polyline to be selected.");
    }

    const graphic = graphicById(inserted, objectId);
    expect(graphic).toMatchObject({
      type: "graphic",
      graphicKind: "path",
      data: {
        artPathKind: "polyline",
        artToolId: "polyline",
        pathClosed: false,
        pathNodes: [
          { point: { x: 160, y: 140 } },
          { point: { x: 220, y: 168 } },
          { point: { x: 204, y: 224 } }
        ]
      },
      style: {
        artToolCommandId: "tool.art.polyline",
        strokeColor: "#111111",
        fillColor: "none"
      }
    });
    expect(graphic.x).toBeLessThanOrEqual(160);
    expect(graphic.y).toBeLessThanOrEqual(140);
    expect(graphic.x + graphic.width).toBeGreaterThanOrEqual(220);
    expect(graphic.y + graphic.height).toBeGreaterThanOrEqual(224);
  });

  it("creates native Bezier paths from Pen nodes and controls", () => {
    const inserted = nativeBezierPathDocument(
      createPhase4Document("Native Pen Path"),
      [
        {
          point: { x: 160, y: 140 },
          outControl: { x: 188, y: 116 }
        },
        {
          point: { x: 240, y: 188 },
          inControl: { x: 212, y: 164 },
          outControl: { x: 268, y: 212 }
        },
        {
          point: { x: 292, y: 148 },
          inControl: { x: 272, y: 172 }
        }
      ],
      "tool.art.pen"
    );
    const objectId = inserted.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected Pen path to be selected.");
    }

    const graphic = graphicById(inserted, objectId);
    expect(graphic).toMatchObject({
      type: "graphic",
      graphicKind: "path",
      data: {
        artPathKind: "bezier",
        artToolId: "pen",
        pathClosed: false,
        pathNodes: [
          {
            point: { x: 160, y: 140 },
            outControl: { x: 188, y: 116 }
          },
          {
            point: { x: 240, y: 188 },
            inControl: { x: 212, y: 164 },
            outControl: { x: 268, y: 212 }
          },
          {
            point: { x: 292, y: 148 },
            inControl: { x: 272, y: 172 }
          }
        ]
      },
      style: {
        artToolCommandId: "tool.art.pen",
        strokeColor: "#111111",
        fillColor: "none"
      }
    });
    expect(graphic.x).toBeLessThanOrEqual(160);
    expect(graphic.y).toBeLessThanOrEqual(116);
    expect(graphic.x + graphic.width).toBeGreaterThanOrEqual(292);
    expect(graphic.y + graphic.height).toBeGreaterThanOrEqual(212);
  });

  it("creates native freehand pencil and brush strokes from raw pressure points", () => {
    const document = createPhase4Document("Native Freehand Stroke");
    const points = [
      { x: 180, y: 180, pressure: 0.2 },
      { x: 210, y: 194, pressure: 0.85 },
      { x: 244, y: 178, pressure: 0.5 }
    ];

    const pencil = nativeFreehandStrokeDocument(document, points, "tool.art.pencil");
    const objectId = pencil.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted freehand stroke to be selected.");
    }
    const pencilGraphic = graphicById(pencil, objectId);
    const brushGraphic = createNativeFreehandGraphicObject(document, points, "tool.art.brush");

    expect(nativeArtToolIsFreehand("tool.art.pencil")).toBe(true);
    expect(nativeArtToolIsFreehand("tool.art.brush")).toBe(true);
    expect(pencilGraphic).toMatchObject({
      type: "graphic",
      graphicKind: "path",
      data: {
        artPathKind: "freehand",
        artToolId: "pencil",
        freehandOptions: {
          size: 5,
          simulatePressure: false
        },
        freehandPoints: points,
        cachedFreehandPathD: expect.stringMatching(/^M /),
        cachedFreehandPathRevision: expect.any(String)
      },
      style: {
        artToolCommandId: "tool.art.pencil",
        strokeColor: "#111111"
      }
    });
    expect(brushGraphic?.data.freehandOptions?.size).toBeGreaterThan(pencilGraphic.data.freehandOptions?.size ?? 0);
    expect(brushGraphic?.width).toBeGreaterThan(pencilGraphic.width);
    expect(brushGraphic?.height).toBeGreaterThan(pencilGraphic.height);
    expect(nativeFreehandStrokeDocument(document, points.slice(0, 1), "tool.art.pencil")).toBe(document);
  });

  it("moves and scales native freehand point geometry with the object frame", () => {
    const document = createPhase4Document("Native Freehand Transform");
    const points = [
      { x: 180, y: 180, pressure: 0.2 },
      { x: 210, y: 194, pressure: 0.85 },
      { x: 244, y: 178, pressure: 0.5 }
    ];
    const inserted = nativeFreehandStrokeDocument(document, points, "tool.art.pencil");
    const objectId = inserted.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted freehand stroke to be selected.");
    }
    const graphic = graphicById(inserted, objectId);
    const dx = 36;
    const dy = -18;

    const moved = moveDocumentObject(inserted, objectId, { x: graphic.x + dx, y: graphic.y + dy });
    const movedGraphic = graphicById(moved, objectId);

    expect(movedGraphic.data.freehandPoints).toHaveLength(points.length);
    movedGraphic.data.freehandPoints?.forEach((point, index) => {
      const expected = translatedPoint(points[index]!, dx, dy);
      expectPointToBeClose(point, expected);
      expect(point.pressure).toBe(points[index]!.pressure);
    });
    expect(movedGraphic.data.cachedFreehandPathD).toBeUndefined();
    expect(movedGraphic.data.cachedFreehandPathRevision).toBeUndefined();

    const oldCenter = {
      x: movedGraphic.x + movedGraphic.width / 2,
      y: movedGraphic.y + movedGraphic.height / 2
    };
    const scaleX = 1.4;
    const scaleY = 0.6;
    const scaled = scaleDocumentObjectsAroundPoint(moved, [objectId], oldCenter, scaleX, scaleY);
    const scaledGraphic = graphicById(scaled, objectId);
    const newCenter = {
      x: scaledGraphic.x + scaledGraphic.width / 2,
      y: scaledGraphic.y + scaledGraphic.height / 2
    };

    expect(scaledGraphic.data.freehandPoints).toHaveLength(points.length);
    scaledGraphic.data.freehandPoints?.forEach((point, index) => {
      const expected = scaledPoint(movedGraphic.data.freehandPoints![index]!, oldCenter, newCenter, scaleX, scaleY);
      expectPointToBeClose(point, expected);
      expect(point.pressure).toBe(points[index]!.pressure);
    });
    expect(scaledGraphic.data.cachedFreehandPathD).toBeUndefined();
    expect(scaledGraphic.data.cachedFreehandPathRevision).toBeUndefined();
  });

  it("flips native freehand point geometry on the requested axis only", () => {
    const document = createPhase4Document("Native Freehand Flip");
    const points = [
      { x: 180, y: 180, pressure: 0.2 },
      { x: 210, y: 194, pressure: 0.85 },
      { x: 244, y: 178, pressure: 0.5 }
    ];
    const inserted = nativeFreehandStrokeDocument(document, points, "tool.art.pencil");
    const objectId = inserted.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted freehand stroke to be selected.");
    }
    const graphic = graphicById(inserted, objectId);
    const center = {
      x: graphic.x + graphic.width / 2,
      y: graphic.y + graphic.height / 2
    };

    const horizontal = flipDocumentObjectsAroundPoint(inserted, [objectId], center, "horizontal");
    const vertical = flipDocumentObjectsAroundPoint(inserted, [objectId], center, "vertical");
    const horizontalGraphic = graphicById(horizontal, objectId);
    const verticalGraphic = graphicById(vertical, objectId);

    horizontalGraphic.data.freehandPoints?.forEach((point, index) => {
      const source = graphic.data.freehandPoints![index]!;
      expectPointToBeClose(point, { x: center.x - (source.x - center.x), y: source.y });
      expect(point.pressure).toBe(source.pressure);
    });
    verticalGraphic.data.freehandPoints?.forEach((point, index) => {
      const source = graphic.data.freehandPoints![index]!;
      expectPointToBeClose(point, { x: source.x, y: center.y - (source.y - center.y) });
      expect(point.pressure).toBe(source.pressure);
    });
    expect(horizontalGraphic.data.freehandPoints?.map((point) => point.x)).not.toEqual(
      verticalGraphic.data.freehandPoints?.map((point) => point.x)
    );
    expect(horizontalGraphic.data.freehandPoints?.map((point) => point.y)).not.toEqual(
      verticalGraphic.data.freehandPoints?.map((point) => point.y)
    );
    expect(horizontalGraphic.rotation).toBe(graphic.rotation);
    expect(verticalGraphic.rotation).toBe(graphic.rotation);
    expect(horizontalGraphic.data.cachedFreehandPathD).toBeUndefined();
    expect(verticalGraphic.data.cachedFreehandPathD).toBeUndefined();
  });

  it("applies freehand color through stroke style instead of the filled-outline implementation detail", () => {
    const document = createPhase4Document("Native Freehand Stroke Color");
    const inserted = nativeFreehandStrokeDocument(document, [
      { x: 180, y: 180, pressure: 0.2 },
      { x: 210, y: 194, pressure: 0.85 },
      { x: 244, y: 178, pressure: 0.5 }
    ], "tool.art.pencil");
    const objectId = inserted.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted freehand stroke to be selected.");
    }

    const fillAttempt = applyGraphicObjectColorToSelection(inserted, "fill", "#b3261e");
    const stroked = applyGraphicObjectColorToSelection(fillAttempt, "stroke", "#1d7f68");
    const graphic = graphicById(stroked, objectId);

    expect(graphic.style.fillColor).toBe("none");
    expect(graphic.style.strokeColor).toBe("#1d7f68");
    expect(graphic.style.strokePaint).toEqual({ kind: "solid", color: "#1d7f68", opacity: 1 });
    expect(graphic.style.fillPaint).toBeUndefined();
  });

  it("edits native art arrowhead marker size through workflow helpers", () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Native Art Arrow Marker Edit"),
      { x: 220, y: 180 },
      "tool.art.arrow"
    );
    const objectId = inserted.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted arrow to be selected.");
    }
    const arrow = graphicById(inserted, objectId);
    const end = { x: arrow.x + arrow.width - 3, y: arrow.y + arrow.height - 3 };
    const edited = updateNativeGraphicMarkerHandle(inserted, objectId, "markerEnd", {
      x: end.x - 26,
      y: end.y - 26
    });

    const marker = graphicById(edited, objectId).data.markerEnd;
    expect(marker?.kind).toBe("filled-arrow");
    // Arrowhead size snaps to 4px steps: the ~36.77px drag distance rounds to 36.
    expect(marker?.sizePx).toBe(36);
    expect(edited.selection.objectIds).toEqual([objectId]);
  });

  it("applies object-style commands to selected graphics without mutating text or molecules", () => {
    const withGraphic = insertNativeArtGraphicObject(
      createPhase4Document("Graphic Style Selection"),
      { x: 220, y: 180 },
      "tool.art.rect"
    );
    const objectId = withGraphic.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted art object to be selected.");
    }
    const withMolecule = insertNativeSingleBondMolecule(withGraphic, { x: 300, y: 260 });
    const molecule = selectedMolecule(withMolecule);
    const withText = insertNativeTextObject(withMolecule, { x: 120, y: 140 }, "label");
    const textObject = getSelectedTextObject(withText);
    if (!textObject) {
      throw new Error("Expected text object.");
    }
    const selected = applyPatches(withText, [{
      op: "setSelection",
      pageId: withText.pages[0].id,
      objectIds: [objectId, molecule.id, textObject.id]
    }]);

    expect(selectedGraphicObjectIds(selected)).toEqual([objectId]);

    const filled = applyGraphicObjectColorToSelection(selected, "fill", "#1D7F68");
    expect(graphicById(filled, objectId).style).toMatchObject({
      fillColor: "#1d7f68",
      fillPaint: { kind: "solid", color: "#1d7f68", opacity: 1 },
      strokeColor: "#111111"
    });
    expect(moleculeById(filled, molecule.id).style).not.toMatchObject({ fillColor: "#1d7f68" });
    expect(filled.pages[0].objects.find((object): object is TextObject => object.id === textObject.id && object.type === "text")?.style.color).toBe(textObject.style.color);

    const noStroke = applyGraphicObjectNoneToSelection(filled, "stroke");
    expect(graphicById(noStroke, objectId).style).toMatchObject({
      strokeColor: "none",
      strokePaint: { kind: "none" }
    });

    const stroked = applyGraphicObjectColorToSelection(noStroke, "stroke", "#abc");
    const styled = applyGraphicObjectStrokeStyleToSelection(stroked, {
      strokeWidth: 5,
      strokeDasharray: "8 6",
      strokeLineCap: "square",
      strokeLineJoin: "bevel",
      strokeMiterLimit: 6
    });
    expect(graphicById(styled, objectId).style).toMatchObject({
      strokeColor: "#aabbcc",
      strokePaint: { kind: "solid", color: "#aabbcc", opacity: 1 },
      strokeWidth: 5,
      strokeDasharray: "8 6",
      strokeLineCap: "square"
    });
    expect(graphicById(styled, objectId).style.strokeLineJoin).toBeUndefined();
    expect(graphicById(styled, objectId).style.strokeMiterLimit).toBeUndefined();

    const transparent = applyGraphicObjectOpacityToSelection(styled, "fillOpacity", 0.35);
    expect(graphicById(transparent, objectId).style.fillOpacity).toBe(0.35);

    const swapped = swapGraphicObjectFillAndStroke(transparent);
    expect(graphicById(swapped, objectId).style).toMatchObject({
      fillColor: "#aabbcc",
      strokeColor: "#1d7f68"
    });

    const history = { past: [selected], present: swapped, future: [] };
    expect(graphicById(undo(history).present, objectId).style.fillColor).not.toBe("#aabbcc");
    expect(graphicById(redo(undo(history)).present, objectId).style.fillColor).toBe("#aabbcc");
  });

  it("applies Art-toolbar molecule fill, stroke, and opacity without using the main color route", () => {
    const document = insertNativeSingleBondMolecule(
      createPhase4Document("Molecule Art Fill"),
      { x: 260, y: 220 }
    );
    const molecule = selectedMolecule(document);

    const filled = applyMoleculeObjectColorToSelection(document, "fill", "#1D7F68");
    expect(moleculeById(filled, molecule.id).style).toMatchObject({
      fillColor: "#1d7f68",
      fillPaint: { kind: "solid", color: "#1d7f68", opacity: 1 }
    });

    const linear = applyMoleculeObjectPaintTypeToSelection(filled, "fill", "linear-gradient");
    expect(moleculeById(linear, molecule.id).style.fillPaint).toMatchObject({
      kind: "linear-gradient",
      units: "object",
      stops: [
        { offset: 0, color: "#1d7f68" },
        { offset: 1, color: "#ffffff" }
      ]
    });

    const movedLinearEnd = updateNativeGraphicLinearGradientHandle(linear, molecule.id, "fill", "end", {
      x: molecule.width * 0.2,
      y: molecule.height * 0.8
    });
    const movedLinearPaint = moleculeById(movedLinearEnd, molecule.id).style.fillPaint as GraphicPaint | undefined;
    expect(movedLinearPaint).toMatchObject({
      kind: "linear-gradient",
      x1: 0,
      y1: 0
    });
    expect(movedLinearPaint?.kind === "linear-gradient" ? movedLinearPaint.y2 : undefined).toBeCloseTo(0.8, 6);
    expect(movedLinearPaint?.kind === "linear-gradient" ? movedLinearPaint.x2 : undefined).toBeCloseTo(0.2, 6);

    const addedStop = addGraphicObjectGradientStopForSelection(movedLinearEnd, "fill", [molecule.id]);
    const movedMiddleStop = applyGraphicObjectGradientStopOffsetForSelection(addedStop, "fill", 1, 0.37, [molecule.id]);
    expect(moleculeById(movedMiddleStop, molecule.id).style.fillPaint).toMatchObject({
      kind: "linear-gradient",
      stops: [
        { offset: 0, color: "#1d7f68" },
        { offset: 0.37 },
        { offset: 1, color: "#ffffff" }
      ]
    });

    const radial = applyMoleculeObjectPaintTypeToSelection(filled, "fill", "radial-gradient");
    const radialMolecule = moleculeById(radial, molecule.id);
    const movedRadialRadius = updateNativeGraphicRadialGradientHandle(radial, molecule.id, "fill", "radius", {
      x: radialMolecule.width * 0.38 + Math.max(radialMolecule.width, radialMolecule.height, 1) * 0.25,
      y: radialMolecule.height * 0.32
    });
    const movedRadialPaint = moleculeById(movedRadialRadius, molecule.id).style.fillPaint as GraphicPaint | undefined;
    expect(movedRadialPaint).toMatchObject({
      kind: "radial-gradient",
      cx: 0.38,
      cy: 0.32
    });
    expect(movedRadialPaint?.kind === "radial-gradient" ? movedRadialPaint.r : undefined).toBeCloseTo(0.25, 6);

    const translucent = applyMoleculeObjectOpacityToSelection(movedMiddleStop, "fillOpacity", 0.42);
    expect(moleculeById(translucent, molecule.id).style.fillOpacity).toBe(0.42);

    const stroked = applyMoleculeObjectColorToSelection(translucent, "stroke", "#B3261E");
    expect(moleculeById(stroked, molecule.id).style).toMatchObject({
      bondColor: "#b3261e",
      atomLabelColor: "#b3261e",
      strokeColor: "#b3261e"
    });

    const fadedStroke = applyMoleculeObjectOpacityToSelection(stroked, "strokeOpacity", 0.55);
    expect(moleculeById(fadedStroke, molecule.id).style.strokeOpacity).toBe(0.55);

    const mainToolbarColored = applyObjectColorToDocumentObjects(fadedStroke, "#1648FF", [molecule.id]);
    expect(moleculeById(mainToolbarColored, molecule.id).style).toMatchObject({
      bondColor: "#1648FF",
      atomLabelColor: "#1648FF",
      fillOpacity: 0.42,
      fillPaint: { kind: "linear-gradient" }
    });
    expect(moleculeById(mainToolbarColored, molecule.id).style.fillColor).not.toBe("#1648FF");
  });

  it("applies native gradient paint types to selected graphics and exports matching SVG paint defs", async () => {
    const withGraphic = insertNativeArtGraphicObject(
      createPhase4Document("Graphic Gradient Paint Selection"),
      { x: 220, y: 180 },
      "tool.art.rect"
    );
    const objectId = withGraphic.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted art object to be selected.");
    }

    const linearFilled = applyGraphicObjectPaintTypeToSelection(withGraphic, "fill", "linear-gradient");
    expect(graphicById(linearFilled, objectId).style).toMatchObject({
      fillColor: "#111111",
      fillMode: "solid",
      fillPaint: {
        kind: "linear-gradient",
        units: "object",
        x1: 0,
        y1: 0,
        x2: 1,
        y2: 1,
        stops: [
          { offset: 0, color: "#111111" },
          { offset: 1, color: "#ffffff" }
        ]
      }
    });

    const recoloredLinear = applyGraphicObjectColorToSelection(linearFilled, "fill", "#b3261e");
    expect(graphicById(recoloredLinear, objectId).style).toMatchObject({
      fillColor: "#b3261e",
      fillMode: "solid",
      fillPaint: {
        kind: "linear-gradient",
        stops: [
          { offset: 0, color: "#b3261e" },
          { offset: 1, color: "#ffffff" }
        ]
      }
    });
    const reversedLinear = reverseGraphicObjectGradientStopsForSelection(recoloredLinear, "fill");
    expect(graphicById(reversedLinear, objectId).style).toMatchObject({
      fillColor: "#b3261e",
      fillMode: "solid",
      fillPaint: {
        kind: "linear-gradient",
        stops: [
          { offset: 0, color: "#ffffff" },
          { offset: 1, color: "#b3261e" }
        ]
      }
    });
    const addedLinearStop = addGraphicObjectGradientStopForSelection(recoloredLinear, "fill");
    expect(graphicById(addedLinearStop, objectId).style.fillPaint).toMatchObject({
      kind: "linear-gradient",
      stops: [
        { offset: 0, color: "#b3261e" },
        { offset: 0.5, color: "#d9938f" },
        { offset: 1, color: "#ffffff" }
      ]
    });
    const editedLinearStopColor = applyGraphicObjectGradientStopColorForSelection(addedLinearStop, "fill", 1, "#1d7f68");
    expect(graphicById(editedLinearStopColor, objectId).style.fillPaint).toMatchObject({
      kind: "linear-gradient",
      stops: [
        { offset: 0, color: "#b3261e" },
        { offset: 0.5, color: "#1d7f68" },
        { offset: 1, color: "#ffffff" }
      ]
    });
    const editedLinearStopOpacity = applyGraphicObjectGradientStopOpacityForSelection(editedLinearStopColor, "fill", 1, 0.42);
    expect(graphicById(editedLinearStopOpacity, objectId).style.fillPaint).toMatchObject({
      kind: "linear-gradient",
      stops: [
        { offset: 0, color: "#b3261e" },
        { offset: 0.5, color: "#1d7f68", opacity: 0.42 },
        { offset: 1, color: "#ffffff" }
      ]
    });
    const editedLinearStopOffset = applyGraphicObjectGradientStopOffsetForSelection(editedLinearStopOpacity, "fill", 1, 0.37);
    expect(graphicById(editedLinearStopOffset, objectId).style.fillPaint).toMatchObject({
      kind: "linear-gradient",
      stops: [
        { offset: 0, color: "#b3261e" },
        { offset: 0.37, color: "#1d7f68", opacity: 0.42 },
        { offset: 1, color: "#ffffff" }
      ]
    });
    const rotatedLinearStops = rotateGraphicObjectGradientStopsForSelection(editedLinearStopOffset, "fill");
    expect(graphicById(rotatedLinearStops, objectId).style.fillPaint).toMatchObject({
      kind: "linear-gradient",
      stops: [
        { offset: 0, color: "#ffffff" },
        { offset: 0.37, color: "#b3261e" },
        { offset: 1, color: "#1d7f68", opacity: 0.42 }
      ]
    });
    const linearGradientGraphic = graphicById(rotatedLinearStops, objectId);
    const movedLinearGradientStart = updateNativeGraphicLinearGradientHandle(
      rotatedLinearStops,
      objectId,
      "fill",
      "start",
      { x: linearGradientGraphic.width * 0.25, y: linearGradientGraphic.height * 0.75 }
    );
    expect(graphicById(movedLinearGradientStart, objectId).style.fillPaint).toMatchObject({
      kind: "linear-gradient",
      x1: 0.25,
      y1: 0.75,
      x2: 1,
      y2: 1,
      stops: [
        { offset: 0, color: "#ffffff" },
        { offset: 0.37, color: "#b3261e" },
        { offset: 1, color: "#1d7f68", opacity: 0.42 }
      ]
    });
    const movedLinearGradientEnd = updateNativeGraphicLinearGradientHandle(
      movedLinearGradientStart,
      objectId,
      "fill",
      "end",
      { x: linearGradientGraphic.width * 1.5, y: -12 }
    );
    expect(graphicById(movedLinearGradientEnd, objectId).style.fillPaint).toMatchObject({
      kind: "linear-gradient",
      x1: 0.25,
      y1: 0.75,
      x2: 1,
      y2: 0
    });
    const deletedSelectedLinearStop = deleteGraphicObjectGradientStopAtIndexForSelection(editedLinearStopOpacity, "fill", 1);
    expect(graphicById(deletedSelectedLinearStop, objectId).style.fillPaint).toMatchObject({
      kind: "linear-gradient",
      stops: [
        { offset: 0, color: "#b3261e" },
        { offset: 1, color: "#ffffff" }
      ]
    });
    const deletedLinearStop = deleteGraphicObjectGradientStopForSelection(addedLinearStop, "fill");
    expect(graphicById(deletedLinearStop, objectId).style.fillPaint).toMatchObject({
      kind: "linear-gradient",
      stops: [
        { offset: 0, color: "#b3261e" },
        { offset: 1, color: "#ffffff" }
      ]
    });

    const transparentFill = applyGraphicObjectOpacityToSelection(linearFilled, "fillOpacity", 0.35);
    const transparentGraphic = graphicById(transparentFill, objectId);
    const linearSvg = (await exportPhase4Svg(transparentFill, { includeWarnings: true }));
    expect(linearSvg.contents).toContain(`<linearGradient id="graphic-fill-${objectId}"`);
    expect(linearSvg.contents).toContain(`x1="${transparentGraphic.x}"`);
    expect(linearSvg.contents).toContain(`y1="${transparentGraphic.y}"`);
    expect(linearSvg.contents).toContain(`x2="${transparentGraphic.x + transparentGraphic.width}"`);
    expect(linearSvg.contents).toContain(`y2="${transparentGraphic.y + transparentGraphic.height}"`);
    expect(linearSvg.contents).toContain('stop-opacity="0.35"');
    expect(linearSvg.contents).toContain(`fill="url(#graphic-fill-${objectId})"`);
    expect(linearSvg.warnings).toEqual([]);

    const radialStroked = applyGraphicObjectPaintTypeToSelection(transparentFill, "stroke", "radial-gradient");
    expect(graphicById(radialStroked, objectId).style.strokePaint).toMatchObject({
      kind: "radial-gradient",
      units: "object",
      cx: 0.5,
      cy: 0.5,
      r: 0.72,
      fx: 0.32,
      fy: 0.28,
      stops: [
        { offset: 0, color: "#ffffff" },
        { offset: 1, color: "#111111" }
      ]
    });

    const greenRadialStroke = applyGraphicObjectColorToSelection(radialStroked, "stroke", "#1d7f68");
    expect(graphicById(greenRadialStroke, objectId).style.strokePaint).toMatchObject({
      kind: "radial-gradient",
      stops: [
        { offset: 0, color: "#ffffff" },
        { offset: 1, color: "#1d7f68" }
      ]
    });
    const reversedRadialStroke = reverseGraphicObjectGradientStopsForSelection(greenRadialStroke, "stroke");
    expect(graphicById(reversedRadialStroke, objectId).style.strokePaint).toMatchObject({
      kind: "radial-gradient",
      stops: [
        { offset: 0, color: "#1d7f68" },
        { offset: 1, color: "#ffffff" }
      ]
    });

    const radialGradientGraphic = graphicById(greenRadialStroke, objectId);
    const movedRadialCenter = updateNativeGraphicRadialGradientHandle(
      greenRadialStroke,
      objectId,
      "stroke",
      "center",
      { x: radialGradientGraphic.width * 0.25, y: radialGradientGraphic.height * 0.7 }
    );
    expect(graphicById(movedRadialCenter, objectId).style.strokePaint).toMatchObject({
      kind: "radial-gradient",
      cx: 0.25,
      cy: 0.7,
      r: 0.72,
      fx: 0.32,
      fy: 0.28,
      stops: [
        { offset: 0, color: "#ffffff" },
        { offset: 1, color: "#1d7f68" }
      ]
    });
    const movedRadialFocus = updateNativeGraphicRadialGradientHandle(
      movedRadialCenter,
      objectId,
      "stroke",
      "focus",
      { x: radialGradientGraphic.width * 0.65, y: radialGradientGraphic.height * 0.2 }
    );
    expect(graphicById(movedRadialFocus, objectId).style.strokePaint).toMatchObject({
      kind: "radial-gradient",
      cx: 0.25,
      cy: 0.7,
      fx: 0.65,
      fy: 0.2
    });
    const resizedRadial = updateNativeGraphicRadialGradientHandle(
      movedRadialFocus,
      objectId,
      "stroke",
      "radius",
      {
        x: radialGradientGraphic.width * 0.25 + Math.max(radialGradientGraphic.width, radialGradientGraphic.height, 1) * 0.4,
        y: radialGradientGraphic.height * 0.7
      }
    );
    const resizedRadialPaint = graphicById(resizedRadial, objectId).style.strokePaint;
    expect(resizedRadialPaint).toMatchObject({
      kind: "radial-gradient",
      cx: 0.25,
      cy: 0.7,
      fx: 0.65,
      fy: 0.2
    });
    expect(resizedRadialPaint?.kind === "radial-gradient" ? resizedRadialPaint.r : undefined).toBeCloseTo(0.4, 6);

    const radialSvg = (await exportPhase4Svg(radialStroked, { includeWarnings: true }));
    const radialGraphic = graphicById(radialStroked, objectId);
    expect(radialSvg.contents).toContain(`<radialGradient id="graphic-stroke-${objectId}"`);
    expect(radialSvg.contents).toContain(`cx="${radialGraphic.x + radialGraphic.width * 0.5}"`);
    expect(radialSvg.contents).toContain(`cy="${radialGraphic.y + radialGraphic.height * 0.5}"`);
    expect(radialSvg.contents).toContain(`r="${Number((Math.max(radialGraphic.width, radialGraphic.height, 1) * 0.72).toFixed(4))}"`);
    expect(radialSvg.contents).toContain(`stroke="url(#graphic-stroke-${objectId})"`);
    expect(radialSvg.warnings).toEqual([]);

    const glossed = applyGraphicObjectPaintTypeToSelection(radialStroked, "fill", "gloss");
    expect(graphicById(glossed, objectId).style.fillMode).toBe("gloss");

    const recoloredGloss = applyGraphicObjectColorToSelection(glossed, "fill", "#1d7f68");
    expect(graphicById(recoloredGloss, objectId).style).toMatchObject({
      fillColor: "#1d7f68",
      fillMode: "gloss",
      fillPaint: { kind: "solid", color: "#1d7f68", opacity: 0.35 }
    });

    const noFill = applyGraphicObjectPaintTypeToSelection(recoloredGloss, "fill", "none");
    expect(graphicById(noFill, objectId).style).toMatchObject({
      fillColor: "none",
      fillPaint: { kind: "none" }
    });
    expect(graphicById(noFill, objectId).style.fillMode).toBeUndefined();
  });

  it("moves linear gradient endpoint handles when endpoint stop offsets move", () => {
    const withGraphic = insertNativeArtGraphicObject(
      createPhase4Document("Graphic Gradient Endpoint Stop Handles"),
      { x: 220, y: 180 },
      "tool.art.rect"
    );
    const objectId = withGraphic.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted art object to be selected.");
    }

    const linearFilled = applyGraphicObjectPaintTypeToSelection(withGraphic, "fill", "linear-gradient");
    const threeStopGradient = addGraphicObjectGradientStopForSelection(linearFilled, "fill");
    const movedStart = applyGraphicObjectGradientStopOffsetForSelection(threeStopGradient, "fill", 0, 0.25);
    const movedStartPaint = graphicById(movedStart, objectId).style.fillPaint;
    expect(movedStartPaint).toMatchObject({
      kind: "linear-gradient",
      x1: 0.25,
      y1: 0.25,
      x2: 1,
      y2: 1
    });
    if (movedStartPaint?.kind !== "linear-gradient") {
      throw new Error("Expected moved start linear gradient paint.");
    }
    expect(movedStartPaint.stops[0]?.offset).toBe(0);
    expect(movedStartPaint.stops[1]?.offset).toBeCloseTo(1 / 3, 6);
    expect(movedStartPaint.stops[2]?.offset).toBe(1);

    const movedEnd = applyGraphicObjectGradientStopOffsetForSelection(threeStopGradient, "fill", 2, 0.75);
    const movedEndPaint = graphicById(movedEnd, objectId).style.fillPaint;
    expect(movedEndPaint).toMatchObject({
      kind: "linear-gradient",
      x1: 0,
      y1: 0,
      x2: 0.75,
      y2: 0.75
    });
    if (movedEndPaint?.kind !== "linear-gradient") {
      throw new Error("Expected moved end linear gradient paint.");
    }
    expect(movedEndPaint.stops[0]?.offset).toBe(0);
    expect(movedEndPaint.stops[1]?.offset).toBeCloseTo(2 / 3, 6);
    expect(movedEndPaint.stops[2]?.offset).toBe(1);
  });

  it("preserves radial sphere shading when changing blue to red", () => {
    const document = insertNativeArtGraphicObject(
      createPhase4Document("Recolor Radial Sphere"),
      { x: 220, y: 180 },
      "tool.art.rect"
    );
    const objectId = document.selection.objectIds[0]!;
    const paint = {
      kind: "radial-gradient" as const,
      units: "object" as const,
      cx: 0.5, cy: 0.5, r: 0.72, fx: 0.32, fy: 0.28,
      stops: [
        { offset: 0, color: "#99bbdd", opacity: 0.8 },
        { offset: 0.5, color: "#336699" },
        { offset: 1, color: "#224466" }
      ]
    };
    const painted = applyPatches(document, [{
      op: "updateObject", objectId,
      changes: { style: { fillPaint: paint, fillColor: "#224466" } }
    }]);
    const recolored = applyGraphicObjectColorToSelection(painted, "fill", "#aa2222");
    expect(graphicById(recolored, objectId).style.fillPaint).toEqual({
      ...paint,
      stops: [
        { offset: 0, color: "#eca2a2", opacity: 0.8 },
        { offset: 0.5, color: "#d52e2e" },
        { offset: 1, color: "#aa2222" }
      ]
    });
    expect(graphicById(recolored, objectId).style.fillColor).toBe("#aa2222");
  });

  it("leaves radial sphere stops unchanged when recoloring with its base color", () => {
    const document = insertNativeArtGraphicObject(
      createPhase4Document("Recolor Radial Sphere"),
      { x: 220, y: 180 },
      "tool.art.rect"
    );
    const objectId = document.selection.objectIds[0]!;
    const paint = {
      kind: "radial-gradient" as const,
      units: "object" as const,
      cx: 0.5, cy: 0.5, r: 0.72, fx: 0.32, fy: 0.28,
      stops: [
        { offset: 0, color: "#99bbdd", opacity: 0.8 },
        { offset: 0.5, color: "#336699" },
        { offset: 1, color: "#224466" }
      ]
    };
    const painted = applyPatches(document, [{
      op: "updateObject", objectId,
      changes: { style: { fillPaint: paint, fillColor: "#224466" } }
    }]);
    const recolored = applyGraphicObjectColorToSelection(painted, "fill", "#224466");
    expect(graphicById(recolored, objectId).style.fillPaint).toEqual(paint);
  });

  it("restores every radial sphere stop across repeated color round trips", () => {
    for (const [baseColor, highlightColor] of [
      ["#667788", "#99bbdd"],
      ["#887766", "#ddbb99"],
      ["#668877", "#99ddbb"],
      ["#224466", "#99bbdd"]
    ] as const) {
      const document = insertNativeArtGraphicObject(
        createPhase4Document("Recolor Radial Sphere"),
        { x: 220, y: 180 },
        "tool.art.rect"
      );
      const objectId = document.selection.objectIds[0]!;
      const paint = {
        kind: "radial-gradient" as const,
        units: "object" as const,
        cx: 0.5, cy: 0.5, r: 0.72, fx: 0.32, fy: 0.28,
        stops: [
          { offset: 0, color: highlightColor, opacity: 0.8 },
          { offset: 0.5, color: baseColor === "#224466" ? "#336699" : baseColor },
          { offset: 1, color: baseColor }
        ]
      };
      let recolored = applyPatches(document, [{
        op: "updateObject", objectId,
        changes: { style: { fillPaint: paint, fillColor: baseColor } }
      }]);
      let firstRoundTripColors: string[] | undefined;
      for (let cycle = 0; cycle < 3; cycle += 1) {
        recolored = applyGraphicObjectColorToSelection(recolored, "fill", "#aa2222");
        recolored = applyGraphicObjectColorToSelection(recolored, "fill", baseColor);
        const restoredPaint = graphicById(recolored, objectId).style.fillPaint;
        expect(restoredPaint?.kind).toBe("radial-gradient");
        if (restoredPaint?.kind !== "radial-gradient") throw new Error("Expected radial gradient");
        expect(restoredPaint.stops).toHaveLength(paint.stops.length);
        for (const [index, stop] of restoredPaint.stops.entries()) {
          const original = paint.stops[index]!;
          expect(stop.offset).toBe(original.offset);
          expect(stop.opacity).toBe(original.opacity);
          for (const channel of [1, 3, 5]) {
            expect(Math.abs(
              parseInt(stop.color.slice(channel, channel + 2), 16)
              - parseInt(original.color.slice(channel, channel + 2), 16)
            )).toBeLessThanOrEqual(1);
          }
        }
        const colors = restoredPaint.stops.map((stop) => stop.color);
        if (firstRoundTripColors) expect(colors).toEqual(firstRoundTripColors);
        else firstRoundTripColors = colors;
      }
    }
  });

  it("flips native graphic gradient coordinates with the art object", () => {
    const document = insertNativeArtGraphicObject(
      createPhase4Document("Graphic Gradient Flip"),
      { x: 220, y: 180 },
      "tool.art.rect"
    );
    const objectId = document.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted art object to be selected.");
    }
    const painted = applyPatches(document, [{
      op: "updateObject",
      objectId,
      changes: {
        style: {
          fillPaint: {
            kind: "linear-gradient",
            units: "object",
            x1: 0.15,
            y1: 0.2,
            x2: 0.85,
            y2: 0.7,
            stops: [
              { offset: 0, color: "#b3261e" },
              { offset: 1, color: "#ffffff" }
            ]
          },
          strokePaint: {
            kind: "radial-gradient",
            units: "object",
            cx: 0.3,
            cy: 0.4,
            r: 0.55,
            fx: 0.2,
            fy: 0.8,
            stops: [
              { offset: 0, color: "#ffffff" },
              { offset: 1, color: "#1d7f68" }
            ]
          }
        }
      }
    }]);
    const graphic = graphicById(painted, objectId);
    const center = {
      x: graphic.x + graphic.width / 2,
      y: graphic.y + graphic.height / 2
    };

    const horizontal = flipDocumentObjectsAroundPoint(painted, [objectId], center, "horizontal");
    const horizontalGraphic = graphicById(horizontal, objectId);
    expect(horizontalGraphic.style.fillPaint).toMatchObject({
      kind: "linear-gradient",
      x1: 0.85,
      y1: 0.2,
      x2: 0.15,
      y2: 0.7,
      stops: [
        { offset: 0, color: "#b3261e" },
        { offset: 1, color: "#ffffff" }
      ]
    });
    expect(horizontalGraphic.style.strokePaint).toMatchObject({
      kind: "radial-gradient",
      cx: 0.7,
      cy: 0.4,
      r: 0.55,
      fx: 0.8,
      fy: 0.8,
      stops: [
        { offset: 0, color: "#ffffff" },
        { offset: 1, color: "#1d7f68" }
      ]
    });

    const vertical = flipDocumentObjectsAroundPoint(painted, [objectId], center, "vertical");
    const verticalGraphic = graphicById(vertical, objectId);
    expect(verticalGraphic.style.fillPaint).toMatchObject({
      kind: "linear-gradient",
      x1: 0.15,
      y1: 0.8,
      x2: 0.85,
      y2: 0.3
    });
    expect(verticalGraphic.style.strokePaint).toMatchObject({
      kind: "radial-gradient",
      cx: 0.3,
      cy: 0.6,
      r: 0.55,
      fx: 0.2,
      fy: 0.2
    });
  });

  it("skips fill and corner-only style fields for open-stroke graphics", () => {
    const withLine = insertNativeArtGraphicObject(
      createPhase4Document("Graphic Open Stroke Style"),
      { x: 220, y: 180 },
      "tool.art.line"
    );
    const objectId = withLine.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted line graphic to be selected.");
    }

    const fillAttempt = applyGraphicObjectColorToSelection(withLine, "fill", "#1d7f68");
    expect(graphicById(fillAttempt, objectId).style.fillColor).toBe("none");
    expect(graphicById(fillAttempt, objectId).style.fillPaint).toBeUndefined();

    const stroked = applyGraphicObjectColorToSelection(fillAttempt, "stroke", "#a94324");
    expect(graphicById(stroked, objectId).style).toMatchObject({
      strokeColor: "#a94324",
      strokePaint: { kind: "solid", color: "#a94324", opacity: 1 }
    });

    const fillOpacityAttempt = applyGraphicObjectOpacityToSelection(stroked, "fillOpacity", 0.25);
    expect(graphicById(fillOpacityAttempt, objectId).style.fillOpacity).toBeUndefined();

    const lineEnded = applyGraphicObjectStrokeStyleToSelection(fillOpacityAttempt, {
      strokeLineCap: "square"
    });
    expect(graphicById(lineEnded, objectId).style.strokeLineCap).toBe("square");

    const cornerAttempt = applyGraphicObjectStrokeStyleToSelection(lineEnded, {
      strokeLineJoin: "bevel",
      strokeMiterLimit: 6
    });
    expect(graphicById(cornerAttempt, objectId).style.strokeLineJoin).toBeUndefined();
    expect(graphicById(cornerAttempt, objectId).style.strokeMiterLimit).toBeUndefined();
  });

  it("uses distinct dashed and dotted stroke presets and round dots", () => {
    const withLine = insertNativeArtGraphicObject(
      createPhase4Document("Graphic Dash Presets"),
      { x: 220, y: 180 },
      "tool.art.line"
    );
    const objectId = withLine.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted line graphic to be selected.");
    }

    const dashed = applyGraphicObjectStrokeStyleToSelection(withLine, {
      strokeDasharray: "8 6"
    });
    const dotted = applyGraphicObjectStrokeStyleToSelection(dashed, {
      strokeDasharray: "0 6",
      strokeLineCap: "round"
    });

    expect(graphicById(dashed, objectId).style.strokeDasharray).toBe("8 6");
    expect(graphicById(dotted, objectId).style.strokeDasharray).toBe("0 6");
    expect(graphicById(dotted, objectId).style.strokeDasharray).not.toBe(graphicById(dashed, objectId).style.strokeDasharray);
    expect(graphicById(dotted, objectId).style.strokeLineCap).toBe("round");
  });

  it("applies mixed graphic style commands only to supported objects", () => {
    const withLine = insertNativeArtGraphicObject(
      createPhase4Document("Mixed Graphic Styles"),
      { x: 220, y: 180 },
      "tool.art.line"
    );
    const lineId = withLine.selection.objectIds[0];
    const withCircle = insertNativeArtGraphicObject(withLine, { x: 320, y: 180 }, "tool.art.circle");
    const circleId = withCircle.selection.objectIds[0];
    if (!lineId || !circleId) {
      throw new Error("Expected line and circle graphics.");
    }
    const selected = applyPatches(withCircle, [{
      op: "setSelection",
      pageId: withCircle.pages[0].id,
      objectIds: [lineId, circleId]
    }]);

    const filled = applyGraphicObjectColorToSelection(selected, "fill", "#1d7f68");
    expect(graphicById(filled, lineId).style.fillColor).toBe("none");
    expect(graphicById(filled, lineId).style.fillPaint).toBeUndefined();
    expect(graphicById(filled, circleId).style).toMatchObject({
      fillColor: "#1d7f68",
      fillPaint: { kind: "solid", color: "#1d7f68", opacity: 1 }
    });

    const stroked = applyGraphicObjectColorToSelection(filled, "stroke", "#b3261e");
    expect(graphicById(stroked, lineId).style.strokeColor).toBe("#b3261e");
    expect(graphicById(stroked, circleId).style.strokeColor).toBe("#b3261e");

    const lineEnded = applyGraphicObjectStrokeStyleToSelection(stroked, {
      strokeLineCap: "square"
    });
    expect(graphicById(lineEnded, lineId).style.strokeLineCap).toBe("square");
    expect(graphicById(lineEnded, circleId).style.strokeLineCap).toBeUndefined();

    const dotted = applyGraphicObjectStrokeStyleToSelection(lineEnded, {
      strokeDasharray: "0 6",
      strokeLineCap: "round"
    });
    expect(graphicById(dotted, lineId).style).toMatchObject({
      strokeDasharray: "0 6",
      strokeLineCap: "round"
    });
    expect(graphicById(dotted, circleId).style).toMatchObject({
      strokeDasharray: "0 6",
      strokeLineCap: "round"
    });
  });

  it("toggles object selection while preserving explicit order", () => {
    const withRect = insertNativeArtGraphicObject(
      createPhase4Document("Selection Toggle Order"),
      { x: 220, y: 180 },
      "tool.art.rectFilled"
    );
    const rectId = withRect.selection.objectIds[0];
    const withLine = insertNativeArtGraphicObject(withRect, { x: 320, y: 220 }, "tool.art.line");
    const lineId = withLine.selection.objectIds[0];
    if (!rectId || !lineId) {
      throw new Error("Expected a rectangle and line.");
    }
    const pageId = withLine.pages[0].id;
    const rectSelected = applyPatches(withLine, [{
      op: "setSelection",
      pageId,
      objectIds: [rectId]
    }]);

    const bothSelected = toggleDocumentObjectSelection(rectSelected, pageId, lineId);
    const lineOnly = toggleDocumentObjectSelection(bothSelected, pageId, rectId);

    expect(bothSelected.selection.objectIds).toEqual([rectId, lineId]);
    expect(lineOnly.selection.objectIds).toEqual([lineId]);
  });

  it("applies native art boolean union and exports the result as SVG", async () => {
    const withFirst = insertNativeArtGraphicObject(
      createPhase4Document("Boolean Art Union"),
      { x: 220, y: 180 },
      "tool.art.rectFilled"
    );
    const firstId = withFirst.selection.objectIds[0];
    const withSecond = insertNativeArtGraphicObject(withFirst, { x: 260, y: 196 }, "tool.art.rectFilled");
    const secondId = withSecond.selection.objectIds[0];
    if (!firstId || !secondId) {
      throw new Error("Expected two art rectangles.");
    }
    const selected = applyPatches(withSecond, [{
      op: "setSelection",
      pageId: withSecond.pages[0].id,
      objectIds: [firstId, secondId]
    }]);

    expect(selectedArtBooleanEligibleObjectIds(selected)).toEqual([firstId, secondId]);
    const result = applyNativeArtBooleanOperationToSelection(selected, "union");
    const resultId = result.resultObjectIds[0];
    if (!resultId) {
      throw new Error("Expected boolean union result.");
    }
    const graphic = graphicById(result.document, resultId);
    const svg = (await exportPhase4Svg(result.document, { includeWarnings: true }));
    const exportedTag = exportedObjectTag(svg.contents, resultId);
    const exportedPathD = exportedAttribute(exportedTag, "d");
    const exportedPoints = svgPathCoordinatePairs(exportedPathD);
    const exportedXs = exportedPoints.map((point) => point.x);
    const exportedYs = exportedPoints.map((point) => point.y);

    expect(result.changed).toBe(true);
    expect(result.status).toBe("Unioned 2 closed art shapes");
    expect(result.document.selection.objectIds).toEqual([resultId]);
    expect(result.document.pages[0].objects.some((object) => object.id === firstId || object.id === secondId)).toBe(false);
    expect(graphic).toMatchObject({
      type: "graphic",
      graphicKind: "path",
      style: {
        fillColor: "#111111",
        artToolCommandId: "art.boolean.union"
      },
      data: {
        artToolId: "boolean-union"
      }
    });
    expect(graphic.data.pathD).toMatch(/^M /);
    expect(svg.contents).toContain(`data-object-id="${resultId}"`);
    expect(exportedPathD).not.toBe(graphic.data.pathD);
    expect(Math.min(...exportedXs)).toBeCloseTo(graphic.x, 3);
    expect(Math.min(...exportedYs)).toBeCloseTo(graphic.y, 3);
    expect(svg.contents).toContain("<path");
    expect(svg.warnings).toEqual([]);

    const rotated = rotateDocumentObject(result.document, resultId, 12);
    const rotatedSvg = (await exportPhase4Svg(rotated, { includeWarnings: true }));
    const rotatedTag = exportedObjectTag(rotatedSvg.contents, resultId);
    expect(exportedAttribute(rotatedTag, "transform")).toContain("rotate(12");
  });

  it("applies native art boolean subtract, intersect, split, and open-shape skips", () => {
    const withRect = insertNativeArtGraphicObject(
      createPhase4Document("Boolean Art Operations"),
      { x: 220, y: 180 },
      "tool.art.rectFilled"
    );
    const rectId = withRect.selection.objectIds[0];
    const withCircle = insertNativeArtGraphicObject(withRect, { x: 220, y: 180 }, "tool.art.circleFilled");
    const circleId = withCircle.selection.objectIds[0];
    if (!rectId || !circleId) {
      throw new Error("Expected a rectangle and circle.");
    }
    const selectedForSubtract = applyPatches(withCircle, [{
      op: "setSelection",
      pageId: withCircle.pages[0].id,
      objectIds: [rectId, circleId]
    }]);

    const subtracted = applyNativeArtBooleanOperationToSelection(selectedForSubtract, "subtract");
    const subtractGraphic = graphicById(subtracted.document, subtracted.resultObjectIds[0] ?? "");
    expect(subtracted.changed).toBe(true);
    expect(subtracted.status).toBe("Subtracted 1 closed art shape from first selected shape");
    expect((subtractGraphic.data.pathD?.match(/M /g) ?? [])).toHaveLength(2);
    expect(subtractGraphic.data.pathD).toContain("Z");

    const withFirstEllipse = insertNativeArtGraphicObject(
      createPhase4Document("Boolean Art Intersect Ellipses"),
      { x: 220, y: 180 },
      "tool.art.ellipseFilled"
    );
    const firstEllipseId = withFirstEllipse.selection.objectIds[0];
    const withSecondEllipse = insertNativeArtGraphicObject(withFirstEllipse, { x: 250, y: 180 }, "tool.art.ellipseFilled");
    const secondEllipseId = withSecondEllipse.selection.objectIds[0];
    if (!firstEllipseId || !secondEllipseId) {
      throw new Error("Expected intersect ellipses.");
    }
    const selectedForIntersect = applyPatches(withSecondEllipse, [{
      op: "setSelection",
      pageId: withSecondEllipse.pages[0].id,
      objectIds: [firstEllipseId, secondEllipseId]
    }]);
    const intersected = applyNativeArtBooleanOperationToSelection(selectedForIntersect, "intersect");
    const intersectGraphic = graphicById(intersected.document, intersected.resultObjectIds[0] ?? "");
    expect(intersected.changed).toBe(true);
    expect(intersectGraphic.width).toBeGreaterThan(0);
    expect(intersectGraphic.height).toBeGreaterThan(0);
    expect(intersectGraphic.data.pathD).toContain("Z");

    const withFirstSplitRect = insertNativeArtGraphicObject(
      createPhase4Document("Boolean Art Split"),
      { x: 220, y: 180 },
      "tool.art.rectFilled"
    );
    const firstSplitId = withFirstSplitRect.selection.objectIds[0];
    const withSecondSplitRect = insertNativeArtGraphicObject(withFirstSplitRect, { x: 252, y: 180 }, "tool.art.rectFilled");
    const secondSplitId = withSecondSplitRect.selection.objectIds[0];
    if (!firstSplitId || !secondSplitId) {
      throw new Error("Expected split rectangles.");
    }
    const selectedForSplit = applyPatches(withSecondSplitRect, [{
      op: "setSelection",
      pageId: withSecondSplitRect.pages[0].id,
      objectIds: [firstSplitId, secondSplitId]
    }]);
    const split = applyNativeArtBooleanOperationToSelection(selectedForSplit, "split");
    expect(split.changed).toBe(true);
    expect(split.resultObjectIds.length).toBeGreaterThanOrEqual(2);
    expect(split.document.selection.objectIds).toEqual(split.resultObjectIds);

    const withOpenLine = insertNativeArtGraphicObject(withRect, { x: 320, y: 220 }, "tool.art.line");
    const lineId = withOpenLine.selection.objectIds[0];
    if (!lineId) {
      throw new Error("Expected an open art line.");
    }
    const selectedWithLine = applyPatches(withOpenLine, [{
      op: "setSelection",
      pageId: withOpenLine.pages[0].id,
      objectIds: [rectId, lineId]
    }]);
    const skipped = applyNativeArtBooleanOperationToSelection(selectedWithLine, "union");
    expect(skipped.changed).toBe(false);
    expect(skipped.document).toBe(selectedWithLine);
    expect(skipped.skippedInputs).toEqual([{ objectId: lineId, reason: "open-shape" }]);
    expect(skipped.status).toBe("Boolean union needs at least two closed art shapes; skipped 1 open art object");
  });

  it("copies graphic fill, stroke, markers, and full appearance with the eyedropper helper", () => {
    const withTarget = insertNativeArtGraphicObject(
      createPhase4Document("Graphic Eyedropper"),
      { x: 220, y: 180 },
      "tool.art.circle"
    );
    const targetId = withTarget.selection.objectIds[0];
    const withSource = insertNativeArtGraphicObject(withTarget, { x: 340, y: 180 }, "tool.art.rect");
    const sourceId = withSource.selection.objectIds[0];
    if (!targetId || !sourceId) {
      throw new Error("Expected eyedropper target and source graphics.");
    }
    const paintedSource = applyPatches(withSource, [
      {
        op: "updateObject",
        objectId: sourceId,
        changes: {
          style: {
            ...graphicById(withSource, sourceId).style,
            fillColor: "#1d7f68",
            fillOpacity: 0.42,
            fillMode: "solid",
            fillPaint: {
              kind: "linear-gradient",
              units: "object",
              x1: 0,
              y1: 0,
              x2: 1,
              y2: 1,
              stops: [
                { offset: 0, color: "#ffffff" },
                { offset: 1, color: "#1d7f68", opacity: 0.42 }
              ]
            },
            strokeColor: "#b3261e",
            strokeWidth: 5
          }
        }
      },
      { op: "setSelection", pageId: withSource.pages[0].id, objectIds: [targetId] }
    ]);

    const copiedFill = applyGraphicObjectEyedropperToSelection(paintedSource, sourceId, "fill");
    expect(graphicById(copiedFill, targetId).style).toMatchObject({
      fillColor: "#1d7f68",
      fillOpacity: 0.42,
      fillPaint: {
        kind: "linear-gradient",
        stops: [
          { offset: 0, color: "#ffffff" },
          { offset: 1, color: "#1d7f68", opacity: 0.42 }
        ]
      }
    });
    expect(graphicById(copiedFill, targetId).style.strokeWidth).not.toBe(5);

    const withLineTarget = insertNativeArtGraphicObject(
      createPhase4Document("Graphic Eyedropper Stroke"),
      { x: 220, y: 180 },
      "tool.art.line"
    );
    const lineTargetId = withLineTarget.selection.objectIds[0];
    const withArrowSource = insertNativeArtGraphicObject(withLineTarget, { x: 360, y: 180 }, "tool.art.arrow");
    const arrowSourceId = withArrowSource.selection.objectIds[0];
    if (!lineTargetId || !arrowSourceId) {
      throw new Error("Expected eyedropper line target and arrow source.");
    }
    const styledArrowSource = applyPatches(withArrowSource, [
      {
        op: "updateObject",
        objectId: arrowSourceId,
        changes: {
          style: {
            ...graphicById(withArrowSource, arrowSourceId).style,
            strokeColor: "#6046a8",
            strokeOpacity: 0.6,
            strokeWidth: 7,
            strokeDasharray: "8 6",
            strokeLineCap: "square"
          }
        }
      },
      { op: "setSelection", pageId: withArrowSource.pages[0].id, objectIds: [lineTargetId] }
    ]);
    const copiedStroke = applyGraphicObjectEyedropperToSelection(styledArrowSource, arrowSourceId, "stroke");
    expect(graphicById(copiedStroke, lineTargetId).style).toMatchObject({
      strokeColor: "#6046a8",
      strokeOpacity: 0.6,
      strokeWidth: 7,
      strokeDasharray: "8 6",
      strokeLineCap: "square"
    });
    expect(graphicById(copiedStroke, lineTargetId).data.markerEnd).toEqual({ kind: "filled-arrow", sizePx: 16 });
    expect(graphicById(copiedStroke, lineTargetId).style.fillColor).toBe("none");

    const fullAppearanceTarget = applyPatches(paintedSource, [
      {
        op: "updateObject",
        objectId: sourceId,
        changes: {
          style: {
            ...graphicById(paintedSource, sourceId).style,
            opacity: 0.7,
            effect: "shadow",
            effects: [{ kind: "sketch", seed: 3919 }],
            tiltXDegrees: 35
          }
        }
      },
      { op: "setSelection", pageId: paintedSource.pages[0].id, objectIds: [targetId] }
    ]);
    const copiedFull = applyGraphicObjectEyedropperToSelection(
      fullAppearanceTarget,
      sourceId,
      "fill",
      { fullAppearance: true }
    );
    expect(graphicById(copiedFull, targetId).style).toMatchObject({
      fillColor: "#1d7f68",
      strokeColor: "#b3261e",
      strokeWidth: 5,
      opacity: 0.7,
      effect: "shadow",
      effects: [
        { kind: "sketch", seed: 3919 }
      ]
    });
    expect(graphicById(copiedFull, targetId).style.tiltXDegrees).toBeUndefined();
  });

  it("applies and clears native art effect metadata through workflow helpers", () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Native Art Effects"),
      { x: 220, y: 180 },
      "tool.art.rect"
    );
    const objectId = inserted.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted rectangle art object to be selected.");
    }

    const shadowed = applyGraphicObjectEffectToSelection(inserted, "shadow");
    expect(graphicById(shadowed, objectId).style.effects).toEqual([
      { kind: "shadow", color: "#52616b", opacity: 0.28, offsetX: 6, offsetY: 6, blurPx: 3 }
    ]);

    const sketched = applyGraphicObjectEffectToSelection(shadowed, "sketch");
    expect(graphicById(sketched, objectId).style.effects?.map((effect) => effect.kind)).toEqual(["shadow", "sketch"]);
    expect(graphicById(sketched, objectId).style.effects?.find((effect) => effect.kind === "sketch")).toMatchObject({
      seed: expect.any(Number),
      roughness: 1.25,
      bowing: 0.8,
      strokeWidth: 1.5
    });

    const recolored = applyGraphicObjectEffectColorToSelection(sketched, "shadow", "#123456");
    expect(graphicById(recolored, objectId).style.fillColor).toBe("none");
    expect(graphicById(recolored, objectId).style.strokeColor).toBe("#111111");
    expect(graphicById(recolored, objectId).style.effects?.find((effect) => effect.kind === "shadow")).toMatchObject({
      color: "#123456",
      opacity: 0.28,
      offsetX: 6,
      offsetY: 6,
      blurPx: 3
    });

    const resized = applyGraphicObjectEffectSizeToSelection(recolored, "glow", 0.5);
    expect(graphicById(resized, objectId).style.effects?.find((effect) => effect.kind === "glow")).toMatchObject({
      kind: "glow",
      color: "#fdd835",
      opacity: 0.42,
      blurPx: 9,
      spreadPx: 2
    });

    const faded = applyGraphicObjectEffectOpacityToSelection(resized, "glow", 0.72);
    expect(graphicById(faded, objectId).style.effects?.find((effect) => effect.kind === "glow")).toMatchObject({
      opacity: 0.72,
      blurPx: 9,
      spreadPx: 2
    });

    const disabledGlow = deactivateGraphicObjectEffectForSelection(faded, "glow");
    expect(graphicById(disabledGlow, objectId).style.effects?.map((effect) => effect.kind)).toEqual(["shadow", "sketch"]);
    expect(graphicById(disabledGlow, objectId).style.inactiveEffects).toEqual([
      { kind: "glow", color: "#fdd835", opacity: 0.72, blurPx: 9, spreadPx: 2 }
    ]);

    const restoredGlow = applyGraphicObjectEffectToSelection(disabledGlow, "glow");
    expect(graphicById(restoredGlow, objectId).style.effects?.find((effect) => effect.kind === "glow")).toMatchObject({
      color: "#fdd835",
      opacity: 0.72,
      blurPx: 9,
      spreadPx: 2
    });
    expect(graphicById(restoredGlow, objectId).style.inactiveEffects).toBeUndefined();

    const activeClickAgain = applyGraphicObjectEffectToSelection(restoredGlow, "glow");
    expect(graphicById(activeClickAgain, objectId).style.effects?.find((effect) => effect.kind === "glow")).toMatchObject({
      color: "#fdd835",
      opacity: 0.72,
      blurPx: 9,
      spreadPx: 2
    });

    const cleared = applyGraphicObjectEffectToSelection(activeClickAgain, "none");
    expect(graphicById(cleared, objectId).style.effect).toBeUndefined();
    expect(graphicById(cleared, objectId).style.effects).toBeUndefined();
    expect(graphicById(cleared, objectId).style.inactiveEffects?.map((effect) => effect.kind)).toEqual(["shadow", "sketch", "glow"]);

    const restoredAfterClear = applyGraphicObjectEffectToSelection(cleared, "shadow");
    expect(graphicById(restoredAfterClear, objectId).style.effects).toEqual([
      { kind: "shadow", color: "#123456", opacity: 0.28, offsetX: 6, offsetY: 6, blurPx: 3 }
    ]);
    expect(graphicById(restoredAfterClear, objectId).style.inactiveEffects?.map((effect) => effect.kind)).toEqual(["sketch", "glow"]);
  });

  it("applies shared visual effects to selected molecules without changing chemistry", () => {
    const inserted = insertNativeSingleBondMolecule(
      createPhase4Document("Native Molecule Visual Effects"),
      { x: 260, y: 220 }
    );
    const objectId = inserted.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted native molecule to be selected.");
    }
    const originalMolecule = moleculeById(inserted, objectId);

    expect(selectedVisualEffectObjectIds(inserted)).toEqual([objectId]);

    const glowing = applyVisualEffectToSelection(inserted, "glow");
    expect(moleculeVisualEffects(glowing, objectId)).toEqual([
      { kind: "glow", color: "#fdd835", opacity: 0.42, blurPx: 7, spreadPx: 1.2 }
    ]);

    const recolored = applyVisualEffectColorToSelection(glowing, "glow", "#ffee66");
    const resized = applyVisualEffectSizeToSelection(recolored, "glow", 0.5);
    const faded = applyVisualEffectOpacityToSelection(resized, "glow", 0.7);
    expect(moleculeVisualEffects(faded, objectId)?.[0]).toMatchObject({
      kind: "glow",
      color: "#ffee66",
      opacity: 0.7,
      blurPx: 9,
      spreadPx: 2
    });

    const disabled = deactivateVisualEffectForSelection(faded, "glow");
    expect(moleculeVisualEffects(disabled, objectId)).toBeUndefined();
    expect(moleculeInactiveVisualEffects(disabled, objectId)).toEqual([
      { kind: "glow", color: "#ffee66", opacity: 0.7, blurPx: 9, spreadPx: 2 }
    ]);

    const restored = applyVisualEffectToSelection(disabled, "glow");
    expect(moleculeVisualEffects(restored, objectId)).toEqual([
      { kind: "glow", color: "#ffee66", opacity: 0.7, blurPx: 9, spreadPx: 2 }
    ]);
    const restoredMolecule = moleculeById(restored, objectId);
    expect(restoredMolecule.atoms).toEqual(originalMolecule.atoms);
    expect(restoredMolecule.bonds).toEqual(originalMolecule.bonds);
    expect(restoredMolecule.structure).toBe(originalMolecule.structure);
    expect(restoredMolecule.chemistry).toEqual(originalMolecule.chemistry);
  });

  it("does not apply visual effect metadata to selected text, plus signs, or charge symbols", () => {
    const withMolecule = insertNativeSingleBondMolecule(
      createPhase4Document("Visual Effects Ignore Symbols"),
      { x: 260, y: 220 }
    );
    const moleculeId = withMolecule.selection.objectIds[0];
    if (!moleculeId) {
      throw new Error("Expected inserted native molecule to be selected.");
    }

    const pageId = withMolecule.pages[0].id;
    const textObject: TextObject = {
      id: "text_visual_effect_guard",
      type: "text",
      x: 120,
      y: 140,
      width: 80,
      height: 28,
      rotation: 0,
      style: { color: "#111111" },
      text: "N",
      spans: []
    };
    const plusObject: PlusObject = {
      id: "plus_visual_effect_guard",
      type: "plus",
      x: 180,
      y: 140,
      width: 24,
      height: 24,
      rotation: 0,
      style: {}
    };
    const chargeObject: ElectronMarkObject = {
      id: "charge_visual_effect_guard",
      type: "electron-mark",
      x: 220,
      y: 140,
      width: 18,
      height: 18,
      rotation: 0,
      style: {},
      markKind: "charge",
      anchor: { kind: "point", point: { x: 229, y: 149 } },
      charge: 1
    };
    const mixedSelection = selectAllDocumentObjects(
      applyPatches(withMolecule, [
        { op: "addObject", pageId, object: textObject },
        { op: "addObject", pageId, object: plusObject },
        { op: "addObject", pageId, object: chargeObject }
      ]),
      pageId
    );

    expect(selectedVisualEffectObjectIds(mixedSelection)).toEqual([moleculeId]);

    const sketched = applyVisualEffectToSelection(mixedSelection, "sketch");
    expect(moleculeVisualEffects(sketched, moleculeId)?.map((effect) => effect.kind)).toEqual(["sketch"]);
    for (const objectId of [textObject.id, plusObject.id, chargeObject.id]) {
      expect(objectStyleById(sketched, objectId).visualEffects).toBeUndefined();
      expect(objectStyleById(sketched, objectId).effects).toBeUndefined();
    }
  });

  it("edits rectangle corner radius through native graphic workflow helpers", () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Native Corner Radius Edit"),
      { x: 220, y: 180 },
      "tool.art.rect"
    );
    const objectId = inserted.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted rectangle art object to be selected.");
    }
    const rect = graphicById(inserted, objectId);

    expect(nativeGraphicCornerRadiusEditPoint(rect)).toEqual({ x: 0, y: 0 });

    const maxed = updateNativeGraphicCornerRadius(inserted, objectId, { x: 200, y: 0 });
    const maxedRect = graphicById(maxed, objectId);
    expect(maxedRect.data.cornerRadiusPx).toBeCloseTo(Math.min(rect.width, rect.height) / 2, 3);
    expect(maxedRect.graphicKind).toBe("rect");
    expect(maxedRect.x).toBe(rect.x);
    expect(maxedRect.y).toBe(rect.y);
    expect(maxedRect.width).toBe(rect.width);
    expect(maxedRect.height).toBe(rect.height);

    const reset = updateNativeGraphicCornerRadius(maxed, objectId, { x: -20, y: 0 });
    expect(graphicById(reset, objectId).data.cornerRadiusPx).toBe(0);

    const ellipseInserted = insertNativeArtGraphicObject(reset, { x: 320, y: 180 }, "tool.art.circle");
    const ellipseId = ellipseInserted.selection.objectIds[0];
    if (!ellipseId) {
      throw new Error("Expected inserted ellipse art object.");
    }
    expect(nativeGraphicCornerRadiusEditPoint(graphicById(ellipseInserted, ellipseId))).toBeUndefined();
    expect(updateNativeGraphicCornerRadius(ellipseInserted, ellipseId, { x: 12, y: 0 })).toBe(ellipseInserted);

    const radiusHistory = {
      past: [inserted],
      present: maxed,
      future: []
    };
    expect(graphicById(undo(radiusHistory).present, objectId).data.cornerRadiusPx).toBeUndefined();
    expect(graphicById(redo(undo(radiusHistory)).present, objectId).data.cornerRadiusPx).toBe(maxedRect.data.cornerRadiusPx);

    const reopened = openNativeDocument(createNativeSavePayload(maxed).contents);
    expect(graphicById(reopened.document ?? inserted, objectId).data.cornerRadiusPx).toBe(maxedRect.data.cornerRadiusPx);
  });

  it("edits native graphic path endpoints and bends straight lines into freeform curves", () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Native Path Edit"),
      { x: 220, y: 180 },
      "tool.art.line"
    );
    const objectId = inserted.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted line art object to be selected.");
    }

    const originalGraphic = graphicById(inserted, objectId);
    const originalPoints = nativeGraphicPathEditPoints(originalGraphic);
    if (!originalPoints) {
      throw new Error("Expected line art object to expose path edit points.");
    }

    const extendedEnd = {
      x: originalPoints.end.x + 64,
      y: originalPoints.end.y + 12
    };
    const endpointEdited = updateNativeGraphicPathHandle(inserted, objectId, "end", extendedEnd);
    const endpointGraphic = graphicById(endpointEdited, objectId);
    expect(endpointGraphic.data).toMatchObject({
      artPathKind: "line",
      lineStart: originalPoints.start,
      lineEnd: extendedEnd
    });
    expect(endpointGraphic.width).toBeGreaterThan(originalGraphic.width);
    expect(endpointGraphic.height).toBeGreaterThan(originalGraphic.height);
    expect(endpointEdited.selection.objectIds).toEqual([objectId]);

    const bentControl = {
      x: (originalPoints.start.x + extendedEnd.x) / 2,
      y: originalPoints.start.y - 48
    };
    const bent = updateNativeGraphicPathHandle(endpointEdited, objectId, "middle", bentControl);
    const bentGraphic = graphicById(bent, objectId);
    const bentPoints = nativeGraphicPathEditPoints(bentGraphic);
    expect(bentGraphic.data.artPathKind).toBe("quadratic");
    expect(bentGraphic.data.arcCenter).toBeUndefined();
    expect(bentGraphic.data.arcRadiusX).toBeUndefined();
    expect(bentGraphic.data.arcRadiusY).toBeUndefined();
    expect(bentGraphic.data.arcStartRadians).toBeUndefined();
    expect(bentGraphic.data.arcSweepRadians).toBeUndefined();
    expect(bentGraphic.data.lineStart).toEqual(originalPoints.start);
    expect(bentGraphic.data.lineEnd).toEqual(extendedEnd);
    expect(bentGraphic.data.pathControlPoint).toEqual(bentControl);
    expect(bentPoints?.middle.x).toBeCloseTo(bentControl.x, 3);
    expect(bentPoints?.middle.y).toBeCloseTo(bentControl.y, 3);
    expect(bentGraphic.y).toBeLessThan(endpointGraphic.y);

    const pathEditHistory = {
      past: [endpointEdited],
      present: bent,
      future: []
    };
    expect(graphicById(undo(pathEditHistory).present, objectId).data.artPathKind).toBe("line");
    expect(nativeGraphicPathEditPoints(graphicById(redo(undo(pathEditHistory)).present, objectId))?.middle.x).toBeCloseTo(bentControl.x, 3);
  });

  it("moves edited line graphic endpoints with the object", () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Move Edited Line"),
      { x: 220, y: 180 },
      "tool.art.line"
    );
    const objectId = inserted.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted line art object to be selected.");
    }
    const points = nativeGraphicPathEditPoints(graphicById(inserted, objectId));
    if (!points) {
      throw new Error("Expected line art object to expose path edit points.");
    }
    const endpointEdited = updateNativeGraphicPathHandle(
      inserted,
      objectId,
      "end",
      { x: points.end.x + 42, y: points.end.y + 12 }
    );
    const editedGraphic = graphicById(endpointEdited, objectId);
    const dx = 36;
    const dy = 22;

    const moved = moveDocumentObject(endpointEdited, objectId, {
      x: editedGraphic.x + dx,
      y: editedGraphic.y + dy
    });
    const movedGraphic = graphicById(moved, objectId);

    expect(movedGraphic.x).toBeCloseTo(editedGraphic.x + dx, 6);
    expect(movedGraphic.y).toBeCloseTo(editedGraphic.y + dy, 6);
    expect(movedGraphic.data.lineStart).toEqual(translatedPoint(editedGraphic.data.lineStart!, dx, dy));
    expect(movedGraphic.data.lineEnd).toEqual(translatedPoint(editedGraphic.data.lineEnd!, dx, dy));
    expect(movedGraphic.data.pathControlPoint).toBeUndefined();
  });

  it("moves quadratic graphic explicit points with the object", () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Move Quadratic Graphic"),
      { x: 220, y: 180 },
      "tool.art.line"
    );
    const objectId = inserted.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted line art object to be selected.");
    }
    const points = nativeGraphicPathEditPoints(graphicById(inserted, objectId));
    if (!points) {
      throw new Error("Expected line art object to expose path edit points.");
    }
    const bent = updateNativeGraphicPathHandle(
      inserted,
      objectId,
      "middle",
      { x: points.middle.x + 8, y: points.middle.y - 44 }
    );
    const bentGraphic = graphicById(bent, objectId);
    const beforePoints = nativeGraphicPathEditPoints(bentGraphic);
    const dx = 28;
    const dy = -18;

    const moved = moveDocumentObject(bent, objectId, {
      x: bentGraphic.x + dx,
      y: bentGraphic.y + dy
    });
    const movedGraphic = graphicById(moved, objectId);
    const movedPoints = nativeGraphicPathEditPoints(movedGraphic);

    expect(movedGraphic.data.artPathKind).toBe("quadratic");
    expect(movedGraphic.data.lineStart).toEqual(translatedPoint(bentGraphic.data.lineStart!, dx, dy));
    expect(movedGraphic.data.lineEnd).toEqual(translatedPoint(bentGraphic.data.lineEnd!, dx, dy));
    expect(movedGraphic.data.pathControlPoint).toEqual(translatedPoint(bentGraphic.data.pathControlPoint!, dx, dy));
    expect(movedPoints?.start).toEqual(translatedPoint(beforePoints!.start, dx, dy));
    expect(movedPoints?.middle).toEqual(translatedPoint(beforePoints!.middle, dx, dy));
    expect(movedPoints?.end).toEqual(translatedPoint(beforePoints!.end, dx, dy));
  });

  it("moves legacy quadratic arc explicit points with the object", () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Move Legacy Quadratic Arc"),
      { x: 220, y: 180 },
      "tool.art.line"
    );
    const objectId = inserted.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted line art object to be selected.");
    }
    const points = nativeGraphicPathEditPoints(graphicById(inserted, objectId));
    if (!points) {
      throw new Error("Expected line art object to expose path edit points.");
    }
    const bent = updateNativeGraphicPathHandle(
      inserted,
      objectId,
      "middle",
      { x: points.middle.x + 10, y: points.middle.y - 36 }
    );
    const legacy = applyPatch(bent, {
      op: "updateObject",
      objectId,
      changes: {
        data: {
          ...graphicById(bent, objectId).data,
          artPathKind: "arc"
        }
      }
    });
    const legacyGraphic = graphicById(legacy, objectId);
    const dx = 18;
    const dy = 24;

    const moved = moveDocumentObject(legacy, objectId, {
      x: legacyGraphic.x + dx,
      y: legacyGraphic.y + dy
    });
    const movedGraphic = graphicById(moved, objectId);

    expect(movedGraphic.data.artPathKind).toBe("arc");
    expect(movedGraphic.data.lineStart).toEqual(translatedPoint(legacyGraphic.data.lineStart!, dx, dy));
    expect(movedGraphic.data.lineEnd).toEqual(translatedPoint(legacyGraphic.data.lineEnd!, dx, dy));
    expect(movedGraphic.data.pathControlPoint).toEqual(translatedPoint(legacyGraphic.data.pathControlPoint!, dx, dy));
  });

  it("moves semantic arc center with the object", () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Move Semantic Arc"),
      { x: 220, y: 180 },
      "tool.art.arc270"
    );
    const objectId = inserted.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted arc art object to be selected.");
    }
    const points = nativeGraphicPathEditPoints(graphicById(inserted, objectId));
    if (!points) {
      throw new Error("Expected arc art object to expose path edit points.");
    }
    const edited = updateNativeGraphicPathHandle(inserted, objectId, "end", points.start);
    const editedGraphic = graphicById(edited, objectId);
    const dx = 31;
    const dy = 17;

    const moved = moveDocumentObject(edited, objectId, {
      x: editedGraphic.x + dx,
      y: editedGraphic.y + dy
    });
    const movedGraphic = graphicById(moved, objectId);

    expect(editedGraphic.data.arcCenter).toBeDefined();
    expect(movedGraphic.data.artPathKind).toBe("arc");
    expect(movedGraphic.data.arcCenter).toEqual(translatedPoint(editedGraphic.data.arcCenter!, dx, dy));
    expect(movedGraphic.data.pathControlPoint).toBeUndefined();
  });

  it("moves unedited line graphics through object bounds fallback", () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Move Unedited Line"),
      { x: 220, y: 180 },
      "tool.art.line"
    );
    const objectId = inserted.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted line art object to be selected.");
    }
    const graphic = graphicById(inserted, objectId);
    const beforePoints = nativeGraphicPathEditPoints(graphic);
    if (!beforePoints) {
      throw new Error("Expected line art object to expose path edit points.");
    }
    const dx = 40;
    const dy = -12;

    const moved = moveDocumentObject(inserted, objectId, {
      x: graphic.x + dx,
      y: graphic.y + dy
    });
    const movedGraphic = graphicById(moved, objectId);
    const movedPoints = nativeGraphicPathEditPoints(movedGraphic);

    expect(movedGraphic.data.lineStart).toBeUndefined();
    expect(movedGraphic.data.lineEnd).toBeUndefined();
    expect(movedGraphic.data.pathControlPoint).toBeUndefined();
    expect(movedPoints?.start).toEqual(translatedPoint(beforePoints.start, dx, dy));
    expect(movedPoints?.middle).toEqual(translatedPoint(beforePoints.middle, dx, dy));
    expect(movedPoints?.end).toEqual(translatedPoint(beforePoints.end, dx, dy));
  });

  it("scales edited line graphic endpoints with the frame", () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Scale Edited Line"),
      { x: 220, y: 180 },
      "tool.art.line"
    );
    const objectId = inserted.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted line art object to be selected.");
    }
    const points = nativeGraphicPathEditPoints(graphicById(inserted, objectId));
    if (!points) {
      throw new Error("Expected line art object to expose path edit points.");
    }
    const endpointEdited = updateNativeGraphicPathHandle(
      inserted,
      objectId,
      "end",
      { x: points.end.x + 42, y: points.end.y + 12 }
    );
    const editedGraphic = graphicById(endpointEdited, objectId);
    const oldCenter = {
      x: editedGraphic.x + editedGraphic.width / 2,
      y: editedGraphic.y + editedGraphic.height / 2
    };
    const scaleX = 1.5;
    const scaleY = 0.5;

    const scaled = scaleDocumentObjectsAroundPoint(endpointEdited, [objectId], oldCenter, scaleX, scaleY);
    const scaledGraphic = graphicById(scaled, objectId);
    const newCenter = {
      x: scaledGraphic.x + scaledGraphic.width / 2,
      y: scaledGraphic.y + scaledGraphic.height / 2
    };

    expect(scaledGraphic.width).toBeCloseTo(editedGraphic.width * scaleX, 6);
    expect(scaledGraphic.height).toBeCloseTo(editedGraphic.height * scaleY, 6);
    expectPointToBeClose(scaledGraphic.data.lineStart, scaledPoint(editedGraphic.data.lineStart!, oldCenter, newCenter, scaleX, scaleY));
    expectPointToBeClose(scaledGraphic.data.lineEnd, scaledPoint(editedGraphic.data.lineEnd!, oldCenter, newCenter, scaleX, scaleY));
    expect(scaledGraphic.data.pathControlPoint).toBeUndefined();
  });

  it("scales quadratic graphic explicit points with the frame", () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Scale Quadratic Graphic"),
      { x: 220, y: 180 },
      "tool.art.line"
    );
    const objectId = inserted.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted line art object to be selected.");
    }
    const points = nativeGraphicPathEditPoints(graphicById(inserted, objectId));
    if (!points) {
      throw new Error("Expected line art object to expose path edit points.");
    }
    const bent = updateNativeGraphicPathHandle(
      inserted,
      objectId,
      "middle",
      { x: points.middle.x + 8, y: points.middle.y - 44 }
    );
    const bentGraphic = graphicById(bent, objectId);
    const beforePoints = nativeGraphicPathEditPoints(bentGraphic);
    const oldCenter = {
      x: bentGraphic.x + bentGraphic.width / 2,
      y: bentGraphic.y + bentGraphic.height / 2
    };
    const scaleX = 1.35;
    const scaleY = 0.6;

    const scaled = scaleDocumentObjectsAroundPoint(bent, [objectId], oldCenter, scaleX, scaleY);
    const scaledGraphic = graphicById(scaled, objectId);
    const scaledPoints = nativeGraphicPathEditPoints(scaledGraphic);
    const newCenter = {
      x: scaledGraphic.x + scaledGraphic.width / 2,
      y: scaledGraphic.y + scaledGraphic.height / 2
    };

    expect(scaledGraphic.data.artPathKind).toBe("quadratic");
    expectPointToBeClose(scaledGraphic.data.lineStart, scaledPoint(bentGraphic.data.lineStart!, oldCenter, newCenter, scaleX, scaleY));
    expectPointToBeClose(scaledGraphic.data.lineEnd, scaledPoint(bentGraphic.data.lineEnd!, oldCenter, newCenter, scaleX, scaleY));
    expectPointToBeClose(scaledGraphic.data.pathControlPoint, scaledPoint(bentGraphic.data.pathControlPoint!, oldCenter, newCenter, scaleX, scaleY));
    expectPointToBeClose(scaledPoints?.start, scaledPoint(beforePoints!.start, oldCenter, newCenter, scaleX, scaleY));
    expectPointToBeClose(scaledPoints?.middle, scaledPoint(beforePoints!.middle, oldCenter, newCenter, scaleX, scaleY));
    expectPointToBeClose(scaledPoints?.end, scaledPoint(beforePoints!.end, oldCenter, newCenter, scaleX, scaleY));
  });

  it("scales legacy quadratic arc explicit points with the frame", () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Scale Legacy Quadratic Arc"),
      { x: 220, y: 180 },
      "tool.art.line"
    );
    const objectId = inserted.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted line art object to be selected.");
    }
    const points = nativeGraphicPathEditPoints(graphicById(inserted, objectId));
    if (!points) {
      throw new Error("Expected line art object to expose path edit points.");
    }
    const bent = updateNativeGraphicPathHandle(
      inserted,
      objectId,
      "middle",
      { x: points.middle.x + 10, y: points.middle.y - 36 }
    );
    const legacy = applyPatch(bent, {
      op: "updateObject",
      objectId,
      changes: {
        data: {
          ...graphicById(bent, objectId).data,
          artPathKind: "arc"
        }
      }
    });
    const legacyGraphic = graphicById(legacy, objectId);
    const oldCenter = {
      x: legacyGraphic.x + legacyGraphic.width / 2,
      y: legacyGraphic.y + legacyGraphic.height / 2
    };
    const scaleX = 0.8;
    const scaleY = 1.4;

    const scaled = scaleDocumentObjectsAroundPoint(legacy, [objectId], oldCenter, scaleX, scaleY);
    const scaledGraphic = graphicById(scaled, objectId);
    const newCenter = {
      x: scaledGraphic.x + scaledGraphic.width / 2,
      y: scaledGraphic.y + scaledGraphic.height / 2
    };

    expect(scaledGraphic.data.artPathKind).toBe("arc");
    expectPointToBeClose(scaledGraphic.data.lineStart, scaledPoint(legacyGraphic.data.lineStart!, oldCenter, newCenter, scaleX, scaleY));
    expectPointToBeClose(scaledGraphic.data.lineEnd, scaledPoint(legacyGraphic.data.lineEnd!, oldCenter, newCenter, scaleX, scaleY));
    expectPointToBeClose(scaledGraphic.data.pathControlPoint, scaledPoint(legacyGraphic.data.pathControlPoint!, oldCenter, newCenter, scaleX, scaleY));
  });

  it("scales semantic arc center and radii with the frame", () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Scale Semantic Arc"),
      { x: 220, y: 180 },
      "tool.art.arc270"
    );
    const objectId = inserted.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted arc art object to be selected.");
    }
    const points = nativeGraphicPathEditPoints(graphicById(inserted, objectId));
    if (!points) {
      throw new Error("Expected arc art object to expose path edit points.");
    }
    const edited = updateNativeGraphicPathHandle(inserted, objectId, "end", points.start);
    const editedGraphic = graphicById(edited, objectId);
    const oldCenter = {
      x: editedGraphic.x + editedGraphic.width / 2,
      y: editedGraphic.y + editedGraphic.height / 2
    };
    const scaleX = 1.25;
    const scaleY = 0.75;

    const scaled = scaleDocumentObjectsAroundPoint(edited, [objectId], oldCenter, scaleX, scaleY);
    const scaledGraphic = graphicById(scaled, objectId);
    const newCenter = {
      x: scaledGraphic.x + scaledGraphic.width / 2,
      y: scaledGraphic.y + scaledGraphic.height / 2
    };

    expect(editedGraphic.data.arcCenter).toBeDefined();
    expect(scaledGraphic.data.artPathKind).toBe("arc");
    expectPointToBeClose(scaledGraphic.data.arcCenter, scaledPoint(editedGraphic.data.arcCenter!, oldCenter, newCenter, scaleX, scaleY));
    expect(scaledGraphic.data.arcRadiusX).toBeCloseTo((editedGraphic.data.arcRadiusX ?? 0) * scaleX, 6);
    expect(scaledGraphic.data.arcRadiusY).toBeCloseTo((editedGraphic.data.arcRadiusY ?? 0) * scaleY, 6);
    expect(scaledGraphic.data.pathControlPoint).toBeUndefined();
  });

  it("scales unedited line graphics through object bounds fallback", () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Scale Unedited Line"),
      { x: 220, y: 180 },
      "tool.art.line"
    );
    const objectId = inserted.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted line art object to be selected.");
    }
    const graphic = graphicById(inserted, objectId);
    const beforePoints = nativeGraphicPathEditPoints(graphic);
    if (!beforePoints) {
      throw new Error("Expected line art object to expose path edit points.");
    }
    const oldCenter = {
      x: graphic.x + graphic.width / 2,
      y: graphic.y + graphic.height / 2
    };
    const scaleX = 1.4;
    const scaleY = 0.7;

    const scaled = scaleDocumentObjectsAroundPoint(inserted, [objectId], oldCenter, scaleX, scaleY);
    const scaledGraphic = graphicById(scaled, objectId);
    const scaledPoints = nativeGraphicPathEditPoints(scaledGraphic);

    expect(scaledGraphic.data.lineStart).toBeUndefined();
    expect(scaledGraphic.data.lineEnd).toBeUndefined();
    expect(scaledGraphic.data.pathControlPoint).toBeUndefined();
    expect(scaledGraphic.width).toBeCloseTo(graphic.width * scaleX, 6);
    expect(scaledGraphic.height).toBeCloseTo(graphic.height * scaleY, 6);
    for (const point of [scaledPoints?.start, scaledPoints?.middle, scaledPoints?.end]) {
      expect(point?.x).toBeGreaterThanOrEqual(scaledGraphic.x);
      expect(point?.x).toBeLessThanOrEqual(scaledGraphic.x + scaledGraphic.width);
      expect(point?.y).toBeGreaterThanOrEqual(scaledGraphic.y);
      expect(point?.y).toBeLessThanOrEqual(scaledGraphic.y + scaledGraphic.height);
    }
    expect(pointDistance(scaledPoints!.start, beforePoints.start)).toBeGreaterThan(0.5);
    expect(pointDistance(scaledPoints!.end, beforePoints.end)).toBeGreaterThan(0.5);
  });

  it("grows an arrow's head and stroke proportionally when the frame is resized", () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Scale Arrow Proportionally"),
      { x: 220, y: 180 },
      "tool.art.reactionArrow"
    );
    const objectId = inserted.selection.objectIds[0] ?? "";
    const graphic = graphicById(inserted, objectId);
    const startHead = graphic.data.markerEnd?.sizePx ?? 0;
    const startStroke = typeof graphic.style.strokeWidth === "number" ? graphic.style.strokeWidth : 0;
    expect(startHead).toBeGreaterThan(0);
    expect(startStroke).toBeGreaterThan(0);
    const oldCenter = { x: graphic.x + graphic.width / 2, y: graphic.y + graphic.height / 2 };

    // Uniform 2× → head and stroke both ~2×, not just the geometry.
    const doubled = graphicById(
      scaleDocumentObjectsAroundPoint(inserted, [objectId], oldCenter, 2, 2),
      objectId
    );
    expect(doubled.data.markerEnd?.sizePx).toBeCloseTo(startHead * 2, 3);
    expect(doubled.style.strokeWidth).toBeCloseTo(startStroke * 2, 3);

    // A one-axis stretch still enlarges the head — by the geometric mean, √(1.6·1.0), so a long thin
    // stretch keeps the arrow looking like an arrow rather than a fixed head on a stretched shaft.
    const stretched = graphicById(
      scaleDocumentObjectsAroundPoint(inserted, [objectId], oldCenter, 1.6, 1),
      objectId
    );
    const meanScale = Math.sqrt(1.6);
    expect(stretched.data.markerEnd?.sizePx).toBeCloseTo(startHead * meanScale, 3);
    expect(stretched.style.strokeWidth).toBeCloseTo(startStroke * meanScale, 3);
  });

  it("sets, clamps, scales, and clears the no-reaction ✗ size", () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("No-Reaction Mark Size"),
      { x: 220, y: 180 },
      "tool.art.noReactionArrow"
    );
    const objectId = inserted.selection.objectIds[0] ?? "";
    expect(graphicById(inserted, objectId).data.shaftMark).toBe("cross");
    // Fresh arrows have no explicit size — the render derives it from stroke width.
    expect(graphicById(inserted, objectId).data.shaftMarkSizePx).toBeUndefined();

    const sized = applyGraphicShaftMarkSizeToSelection(inserted, 20, [objectId]);
    expect(graphicById(sized, objectId).data.shaftMarkSizePx).toBe(20);

    // Out-of-range requests clamp to the engine bounds rather than storing nonsense.
    const clamped = applyGraphicShaftMarkSizeToSelection(inserted, 500, [objectId]);
    expect(graphicById(clamped, objectId).data.shaftMarkSizePx).toBe(64);

    // A frame resize scales the explicit size with the arrow, like the heads.
    const center = {
      x: graphicById(sized, objectId).x + graphicById(sized, objectId).width / 2,
      y: graphicById(sized, objectId).y + graphicById(sized, objectId).height / 2
    };
    const doubled = graphicById(scaleDocumentObjectsAroundPoint(sized, [objectId], center, 2, 2), objectId);
    expect(doubled.data.shaftMarkSizePx).toBeCloseTo(40, 3);

    // Auto (undefined) deletes the override entirely.
    const cleared = applyGraphicShaftMarkSizeToSelection(sized, undefined, [objectId]);
    expect(graphicById(cleared, objectId).data.shaftMarkSizePx).toBeUndefined();
    expect("shaftMarkSizePx" in graphicById(cleared, objectId).data).toBe(false);

    // A plain reaction arrow has no shaft mark, so the command leaves it untouched.
    const plainArrow = insertNativeArtGraphicObject(
      createPhase4Document("Plain Arrow Untouched"),
      { x: 220, y: 180 },
      "tool.art.reactionArrow"
    );
    const plainId = plainArrow.selection.objectIds[0] ?? "";
    const afterPlain = applyGraphicShaftMarkSizeToSelection(plainArrow, 20, [plainId]);
    expect(afterPlain).toBe(plainArrow);
  });

  it("computes the proportional graphic scale as the geometric mean of the two axes", () => {
    expect(proportionalGraphicScale(2, 2)).toBeCloseTo(2, 6);
    expect(proportionalGraphicScale(1.6, 1)).toBeCloseTo(Math.sqrt(1.6), 6);
    expect(proportionalGraphicScale(4, 0.25)).toBeCloseTo(1, 6);
    // Degenerate axes fall back to 1 rather than collapsing the size.
    expect(proportionalGraphicScale(0, 3)).toBe(1);
    expect(proportionalGraphicScale(Number.NaN, 2)).toBeCloseTo(Math.sqrt(2), 6);
  });

  it("leaves a plain rectangle's stroke width unchanged when resized", () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Scale Plain Rect"),
      { x: 220, y: 180 },
      "tool.art.rect"
    );
    const objectId = inserted.selection.objectIds[0] ?? "";
    const graphic = graphicById(inserted, objectId);
    const startStroke = typeof graphic.style.strokeWidth === "number" ? graphic.style.strokeWidth : 0;
    const oldCenter = { x: graphic.x + graphic.width / 2, y: graphic.y + graphic.height / 2 };

    // Non-arrow art keeps its existing behaviour: a bigger rectangle keeps its line weight.
    const scaled = graphicById(
      scaleDocumentObjectsAroundPoint(inserted, [objectId], oldCenter, 2, 2),
      objectId
    );
    expect(scaled.style.strokeWidth).toBe(startStroke);
  });

  it("scales native polyline path nodes with the frame", () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Scale Native Polyline"),
      { x: 220, y: 180 },
      "tool.art.polyline"
    );
    const objectId = inserted.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted polyline art object to be selected.");
    }
    const graphic = graphicById(inserted, objectId);
    const beforeNodes = graphic.data.pathNodes;
    if (!beforeNodes) {
      throw new Error("Expected inserted polyline art object to store path nodes.");
    }
    const oldCenter = {
      x: graphic.x + graphic.width / 2,
      y: graphic.y + graphic.height / 2
    };
    const scaleX = 1.5;
    const scaleY = 0.45;

    const scaled = scaleDocumentObjectsAroundPoint(inserted, [objectId], oldCenter, scaleX, scaleY);
    const scaledGraphic = graphicById(scaled, objectId);
    const afterNodes = scaledGraphic.data.pathNodes;
    const newCenter = {
      x: scaledGraphic.x + scaledGraphic.width / 2,
      y: scaledGraphic.y + scaledGraphic.height / 2
    };

    expect(scaledGraphic.data.artPathKind).toBe("polyline");
    expect(scaledGraphic.width).toBeCloseTo(graphic.width * scaleX, 6);
    expect(scaledGraphic.height).toBeCloseTo(graphic.height * scaleY, 6);
    expect(afterNodes).toHaveLength(beforeNodes.length);
    beforeNodes.forEach((node, index) => {
      expectPointToBeClose(afterNodes?.[index]?.point, scaledPoint(node.point, oldCenter, newCenter, scaleX, scaleY));
    });
  });

  it("does not rewrite local pathD data while scaling graphic frames", () => {
    const baseDocument = createPhase4Document("Scale Local Path D");
    const page = baseDocument.pages[0];
    if (!page) {
      throw new Error("Expected a page.");
    }
    const graphic: GraphicObject = {
      type: "graphic",
      id: "local_path_d",
      x: 180,
      y: 160,
      width: 96,
      height: 54,
      rotation: 0,
      graphicKind: "path",
      style: {
        strokeColor: "#111111",
        fillColor: "none",
        strokeWidth: 3
      },
      data: {
        pathD: "M 0 0 C 12 24 48 24 96 54"
      }
    };
    const document = applyPatches(baseDocument, [
      { op: "addObject", pageId: page.id, object: graphic },
      { op: "setSelection", pageId: page.id, objectIds: [graphic.id] }
    ]);
    const oldCenter = {
      x: graphic.x + graphic.width / 2,
      y: graphic.y + graphic.height / 2
    };

    const scaled = scaleDocumentObjectsAroundPoint(document, [graphic.id], oldCenter, 1.5, 0.5);
    const scaledGraphic = graphicById(scaled, graphic.id);

    expect(scaledGraphic.width).toBeCloseTo(graphic.width * 1.5, 6);
    expect(scaledGraphic.height).toBeCloseTo(graphic.height * 0.5, 6);
    expect(scaledGraphic.data.pathD).toBe(graphic.data.pathD);
  });

  it("rotates a single edited graphic line around its object box center without rewriting explicit geometry", () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Single Graphic Rotation Pivot"),
      { x: 220, y: 180 },
      "tool.art.line"
    );
    const objectId = inserted.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted line art object to be selected.");
    }
    const points = nativeGraphicPathEditPoints(graphicById(inserted, objectId));
    if (!points) {
      throw new Error("Expected line art object to expose path edit points.");
    }
    const bent = updateNativeGraphicPathHandle(
      inserted,
      objectId,
      "middle",
      { x: points.middle.x + 12, y: points.middle.y - 36 }
    );
    const bentGraphic = graphicById(bent, objectId);
    const oldCenter = {
      x: bentGraphic.x + bentGraphic.width / 2,
      y: bentGraphic.y + bentGraphic.height / 2
    };

    const rotated = rotateDocumentObject(bent, objectId, 47);
    const rotatedGraphic = graphicById(rotated, objectId);
    const newCenter = {
      x: rotatedGraphic.x + rotatedGraphic.width / 2,
      y: rotatedGraphic.y + rotatedGraphic.height / 2
    };

    expectPointToBeClose(newCenter, oldCenter);
    expect(rotatedGraphic.rotation).toBeCloseTo(47, 6);
    expect(rotatedGraphic.width).toBeCloseTo(bentGraphic.width, 6);
    expect(rotatedGraphic.height).toBeCloseTo(bentGraphic.height, 6);
    expectPointToBeClose(rotatedGraphic.data.lineStart, bentGraphic.data.lineStart!);
    expectPointToBeClose(rotatedGraphic.data.lineEnd, bentGraphic.data.lineEnd!);
    expectPointToBeClose(rotatedGraphic.data.pathControlPoint, bentGraphic.data.pathControlPoint!);
  });

  it("prepares a rotated straight graphic line for direct editing without moving visible endpoints", () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Prepare Rotated Line"),
      { x: 220, y: 180 },
      "tool.art.line"
    );
    const objectId = inserted.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted line art object to be selected.");
    }
    const rotated = rotateDocumentObject(inserted, objectId, 42);
    const rotatedGraphic = graphicById(rotated, objectId);
    const rotatedPoints = nativeGraphicPathEditPoints(rotatedGraphic);
    if (!rotatedPoints) {
      throw new Error("Expected rotated line edit points.");
    }
    const projectedStart = projectGraphicVisualPoint(rotatedGraphic, rotatedPoints.start);
    const projectedEnd = projectGraphicVisualPoint(rotatedGraphic, rotatedPoints.end);

    const prepared = prepareGraphicPathForDirectEdit(rotated, objectId);
    const preparedGraphic = graphicById(prepared, objectId);
    const preparedPoints = nativeGraphicPathEditPoints(preparedGraphic);

    expect(preparedGraphic.rotation).toBe(0);
    expect(preparedGraphic.data.artPathKind).toBe("line");
    expectPointToBeClose(preparedGraphic.data.lineStart, projectedStart);
    expectPointToBeClose(preparedGraphic.data.lineEnd, projectedEnd);
    expect(preparedGraphic.data.pathControlPoint).toBeUndefined();
    expectPointToBeClose(preparedPoints?.start, projectedStart);
    expectPointToBeClose(preparedPoints?.end, projectedEnd);
  });

  it("prepares rotated quadratic and legacy quadratic graphics as unrotated explicit curves", () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Prepare Rotated Quadratic"),
      { x: 220, y: 180 },
      "tool.art.line"
    );
    const objectId = inserted.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted line art object to be selected.");
    }
    const points = nativeGraphicPathEditPoints(graphicById(inserted, objectId));
    if (!points) {
      throw new Error("Expected line art object to expose path edit points.");
    }
    const bent = updateNativeGraphicPathHandle(
      inserted,
      objectId,
      "middle",
      { x: points.middle.x + 10, y: points.middle.y - 34 }
    );
    const legacy = applyPatch(bent, {
      op: "updateObject",
      objectId,
      changes: {
        rotation: 32,
        data: {
          ...graphicById(bent, objectId).data,
          artPathKind: "arc"
        }
      }
    });
    const rotatedGraphic = graphicById(legacy, objectId);
    const rotatedPoints = nativeGraphicPathEditPoints(rotatedGraphic);
    if (!rotatedPoints) {
      throw new Error("Expected rotated quadratic edit points.");
    }
    const projectedStart = projectGraphicVisualPoint(rotatedGraphic, rotatedPoints.start);
    const projectedMiddle = projectGraphicVisualPoint(rotatedGraphic, rotatedPoints.middle);
    const projectedEnd = projectGraphicVisualPoint(rotatedGraphic, rotatedPoints.end);

    const prepared = prepareGraphicPathForDirectEdit(legacy, objectId);
    const preparedGraphic = graphicById(prepared, objectId);
    const preparedPoints = nativeGraphicPathEditPoints(preparedGraphic);

    expect(preparedGraphic.rotation).toBe(0);
    expect(preparedGraphic.data.artPathKind).toBe("quadratic");
    expectPointToBeClose(preparedGraphic.data.lineStart, projectedStart);
    expectPointToBeClose(preparedGraphic.data.pathControlPoint, projectedMiddle);
    expectPointToBeClose(preparedGraphic.data.lineEnd, projectedEnd);
    expect(preparedGraphic.data.arcCenter).toBeUndefined();
    expectPointToBeClose(preparedPoints?.start, projectedStart);
    expectPointToBeClose(preparedPoints?.middle, projectedMiddle);
    expectPointToBeClose(preparedPoints?.end, projectedEnd);
  });

  it("edits circular art arcs by changing radian sweep around the same ellipse", () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Native Circular Arc Edit"),
      { x: 220, y: 180 },
      "tool.art.arc270"
    );
    const objectId = inserted.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted arc art object to be selected.");
    }

    const originalGraphic = graphicById(inserted, objectId);
    const originalPoints = nativeGraphicPathEditPoints(originalGraphic);
    if (!originalPoints) {
      throw new Error("Expected arc art object to expose path edit points.");
    }

    const completed = updateNativeGraphicPathHandle(
      inserted,
      objectId,
      "end",
      originalPoints.start
    );
    const completedGraphic = graphicById(completed, objectId);
    const originalCenter = {
      x: originalGraphic.x + originalGraphic.width / 2,
      y: originalGraphic.y + originalGraphic.height / 2
    };

    expect(completedGraphic.data.artPathKind).toBe("arc");
    expect(completedGraphic.data.arcCenter).toEqual(originalCenter);
    expect(completedGraphic.data.arcRadiusX).toBeCloseTo(originalGraphic.width / 2 - 4, 6);
    expect(completedGraphic.data.arcRadiusY).toBeCloseTo(originalGraphic.height / 2 - 4, 6);
    expect(completedGraphic.data.arcStartRadians).toBeCloseTo(degToRad(-225), 6);
    expect(completedGraphic.data.arcSweepRadians).toBeGreaterThan(degToRad(358));
    expect(completedGraphic.data.lineStart).toBeUndefined();
    expect(completedGraphic.data.lineEnd).toBeUndefined();
    expect(completedGraphic.data.pathControlPoint).toBeUndefined();
    expect(completed.selection.objectIds).toEqual([objectId]);
  });

  it("rotates circular art arcs with the middle path handle instead of bending them", () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Native Circular Arc Rotate"),
      { x: 220, y: 180 },
      "tool.art.arc270"
    );
    const objectId = inserted.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted arc art object to be selected.");
    }

    const originalGraphic = graphicById(inserted, objectId);
    const rotated = updateNativeGraphicPathHandle(
      inserted,
      objectId,
      "middle",
      pointOnGraphicEllipse(originalGraphic, 0)
    );
    const rotatedGraphic = graphicById(rotated, objectId);
    const rotatedPoints = nativeGraphicPathEditPoints(rotatedGraphic);
    if (!rotatedPoints) {
      throw new Error("Expected rotated arc art object to expose path edit points.");
    }

    expect(rotatedGraphic.data.artPathKind).toBe("arc");
    expect(rotatedGraphic.data.arcStartRadians).toBeCloseTo(degToRad(-135), 6);
    expect(rotatedGraphic.data.arcSweepRadians).toBeCloseTo(degToRad(270), 6);
    expect(rotatedGraphic.data.pathControlPoint).toBeUndefined();
    expect(rotatedPoints.middle.x).toBeCloseTo(pointOnGraphicEllipse(originalGraphic, 0).x, 3);
    expect(rotatedPoints.middle.y).toBeCloseTo(pointOnGraphicEllipse(originalGraphic, 0).y, 3);
  });

  it("keeps a rectangular circular arc middle handle attached through document workflow edits", () => {
    const baseDocument = createPhase4Document("Native Rectangular Circular Arc Attachment");
    const page = baseDocument.pages[0];
    if (!page) {
      throw new Error("Expected a page.");
    }
    const arcSweepRadians = Math.PI * 1.36;
    const graphic: GraphicObject = {
      type: "graphic",
      id: "rectangular_arc",
      x: 180,
      y: 160,
      width: 96,
      height: 54,
      rotation: 0,
      graphicKind: "path",
      style: {
        strokeColor: "#111111",
        fillColor: "none",
        strokeWidth: 3
      },
      data: {
        artPathKind: "arc",
        arcStartRadians: Math.PI * 0.18,
        arcSweepRadians
      }
    };
    const document = applyPatches(baseDocument, [
      { op: "addObject", pageId: page.id, object: graphic },
      { op: "setSelection", pageId: page.id, objectIds: [graphic.id] }
    ]);
    const originalPoints = nativeGraphicPathEditPoints(graphic);
    if (!originalPoints) {
      throw new Error("Expected rectangular arc edit points.");
    }
    const target = {
      x: originalPoints.middle.x + 31,
      y: originalPoints.middle.y - 17
    };

    const edited = updateNativeGraphicPathHandle(document, graphic.id, "middle", target);
    const editedPoints = nativeGraphicPathEditPoints(graphicById(edited, graphic.id));

    expect(editedPoints?.middle.x).toBeCloseTo(target.x, 3);
    expect(editedPoints?.middle.y).toBeCloseTo(target.y, 3);
    expect(graphicById(edited, graphic.id).data.arcSweepRadians).toBeCloseTo(arcSweepRadians, 6);
  });

  it("expands circular art arc radius from the middle handle and preserves edits through history and reopen", () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Native Circular Arc Radius"),
      { x: 220, y: 180 },
      "tool.art.arc270"
    );
    const objectId = inserted.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted arc art object to be selected.");
    }

    const originalGraphic = graphicById(inserted, objectId);
    const originalPoints = nativeGraphicPathEditPoints(originalGraphic);
    if (!originalPoints) {
      throw new Error("Expected arc art object to expose path edit points.");
    }
    const center = {
      x: originalGraphic.x + originalGraphic.width / 2,
      y: originalGraphic.y + originalGraphic.height / 2
    };
    const dx = originalPoints.middle.x - center.x;
    const dy = originalPoints.middle.y - center.y;
    const length = Math.max(Math.hypot(dx, dy), 1);
    const outwardMiddle = {
      x: center.x + dx / length * (length + 26),
      y: center.y + dy / length * (length + 26)
    };

    const expanded = updateNativeGraphicPathHandle(inserted, objectId, "middle", outwardMiddle);
    const expandedGraphic = graphicById(expanded, objectId);

    expect(expandedGraphic.width).toBeGreaterThan(originalGraphic.width);
    expect(expandedGraphic.height).toBeGreaterThan(originalGraphic.height);
    expect(expandedGraphic.data.arcCenter).toEqual(center);
    expect(expandedGraphic.data.arcRadiusX).toBeCloseTo(length + 26, 3);
    expect(expandedGraphic.data.arcRadiusY).toBeCloseTo(length + 26, 3);
    expect(expandedGraphic.data.arcSweepRadians).toBeCloseTo(degToRad(270), 6);
    expect(expandedGraphic.data.pathControlPoint).toBeUndefined();

    const radiusHistory = {
      past: [inserted],
      present: expanded,
      future: []
    };
    expect(graphicById(undo(radiusHistory).present, objectId).width).toBeCloseTo(originalGraphic.width, 3);
    expect(graphicById(redo(undo(radiusHistory)).present, objectId).width).toBeCloseTo(expandedGraphic.width, 3);

    const reopened = openNativeDocument(createNativeSavePayload(expanded).contents);
    expect(graphicById(reopened.document ?? inserted, objectId)).toEqual(expandedGraphic);

    const transformed = applyDocumentObjectProjectedPlaneTilt(
      rotateDocumentObject(expanded, objectId, 24),
      objectId,
      18,
      -12
    );
    const transformedGraphic = graphicById(transformed, objectId);
    const transformedPoints = nativeGraphicPathEditPoints(transformedGraphic);
    if (!transformedPoints) {
      throw new Error("Expected transformed arc art object to remain editable.");
    }
    const transformedCenter = transformedGraphic.data.arcCenter ?? {
      x: transformedGraphic.x + transformedGraphic.width / 2,
      y: transformedGraphic.y + transformedGraphic.height / 2
    };
    const transformedDx = transformedPoints.middle.x - transformedCenter.x;
    const transformedDy = transformedPoints.middle.y - transformedCenter.y;
    const transformedLength = Math.max(Math.hypot(transformedDx, transformedDy), 1);
    const transformedOutwardMiddle = {
      x: transformedCenter.x + transformedDx / transformedLength * (transformedLength + 16),
      y: transformedCenter.y + transformedDy / transformedLength * (transformedLength + 16)
    };
    const editedAfterTransform = updateNativeGraphicPathHandle(
      transformed,
      objectId,
      "middle",
      transformedOutwardMiddle
    );

    expect(graphicById(editedAfterTransform, objectId).width).toBeGreaterThan(transformedGraphic.width);
    expect(nativeGraphicPathEditPoints(graphicById(editedAfterTransform, objectId))).toBeDefined();
  });

  it("applies selected colors to native molecule atom labels and bonds without recoloring the whole molecule", () => {
    const document = insertNativeSingleBondMolecule(
      createPhase4Document("Selected Part Color"),
      { x: 300, y: 300 }
    );
    const molecule = selectedMolecule(document);
    const atomId = molecule.atoms[0]?.id;
    const bondId = molecule.bonds[0]?.id;
    if (!atomId || !bondId) {
      throw new Error("Expected native molecule atom and bond.");
    }

    const atomColored = applyColorToNativeMoleculePart(document, {
      objectId: molecule.id,
      kind: "atom",
      atomId
    }, "#c75c12");
    const bondColored = applyColorToNativeMoleculePart(atomColored, {
      objectId: molecule.id,
      kind: "bond",
      bondId
    }, "#b3261e");
    const coloredMolecule = selectedMolecule(bondColored);

    expect(coloredMolecule.style).toMatchObject({
      atomLabelColors: { [atomId]: "#c75c12" },
      bondColors: { [bondId]: "#b3261e" }
    });
    expect(coloredMolecule.style.bondColor).toBe(molecule.style.bondColor);
    expect(coloredMolecule.style.atomLabelColor).toBe(molecule.style.atomLabelColor);
  });

  it("applies toolbar colors to a selected molecule object", () => {
    const document = insertNativeSingleBondMolecule(
      createPhase4Document("Toolbar Molecule Color"),
      { x: 300, y: 300 }
    );
    const molecule = selectedMolecule(document);
    const result = applyToolbarColorToSelection(document, "#b3261e", {
      objectIds: [molecule.id]
    });
    const coloredMolecule = moleculeById(result.document, molecule.id);

    expect(result.targetedSelection).toBe(true);
    expect(result.changed).toBe(true);
    expect(coloredMolecule.style).toMatchObject({
      bondColor: "#b3261e",
      atomLabelColor: "#b3261e"
    });
  });

  it("applies toolbar colors to a selected native molecule fragment", () => {
    const document = insertNativeSingleBondMolecule(
      createPhase4Document("Toolbar Fragment Color"),
      { x: 300, y: 300 }
    );
    const molecule = selectedMolecule(document);
    const atomId = molecule.atoms[0]?.id;
    const bondId = molecule.bonds[0]?.id;
    if (!atomId || !bondId) {
      throw new Error("Expected native molecule atom and bond.");
    }

    const result = applyToolbarColorToSelection(document, "#c75c12", {
      objectIds: [],
      moleculePart: { objectId: molecule.id, kind: "parts", atomIds: [atomId], bondIds: [bondId] }
    });
    const coloredMolecule = moleculeById(result.document, molecule.id);

    expect(result.targetedSelection).toBe(true);
    expect(result.changed).toBe(true);
    expect(coloredMolecule.style).toMatchObject({
      atomLabelColors: { [atomId]: "#c75c12" },
      bondColors: { [bondId]: "#c75c12" }
    });
    expect(coloredMolecule.style.bondColor).toBe(molecule.style.bondColor);
  });

  it("applies toolbar colors to a selected text range only", () => {
    const document = insertNativeTextObject(
      createPhase4Document("Toolbar Text Range Color"),
      { x: 120, y: 140 },
      "H2O"
    );
    const textObject = getSelectedTextObject(document);
    if (!textObject) {
      throw new Error("Expected inserted text object to be selected.");
    }

    const result = applyToolbarColorToSelection(document, "#1f5fbf", {
      objectIds: [],
      textRange: { objectId: textObject.id, range: { start: 1, end: 2 } }
    });
    const coloredText = result.document.pages[0].objects.find(
      (object): object is TextObject => object.id === textObject.id && object.type === "text"
    );

    expect(result.targetedSelection).toBe(true);
    expect(result.changed).toBe(true);
    expect(coloredText?.style.color).toBe(textObject.style.color);
    expect(coloredText?.spans).toEqual([
      { text: "H", script: "normal", style: {} },
      { text: "2", script: "normal", style: { color: "#1f5fbf" } },
      { text: "O", script: "normal", style: {} }
    ]);
  });

  it("resolves toolbar color fallback selections only while targets still exist", () => {
    const document = insertNativeSingleBondMolecule(
      createPhase4Document("Toolbar Fallback Color"),
      { x: 300, y: 300 }
    );
    const molecule = selectedMolecule(document);
    const fallback = { objectIds: [molecule.id] };

    expect(resolveToolbarColorSelection(document, { objectIds: [] }, fallback)).toEqual(fallback);

    const deleted = applyPatches(document, [{ op: "removeObject", objectId: molecule.id }]);
    expect(resolveToolbarColorSelection(deleted, { objectIds: [] }, fallback)).toEqual({ objectIds: [] });
    expect(resolveToolbarColorSelection(document, { objectIds: [] })).toEqual({ objectIds: [] });
  });

  it("pastes ordinary clipboard text as an editable text object", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Clipboard Text"), { x: 300, y: 300 });
    const result = applyClipboardPastePayload(document, {
      kind: "plain-text",
      text: "reaction conditions: rt, 1 h",
      warnings: []
    }, { x: 96, y: 112 }, {
      fontSizePx: 18,
      color: "#1f5fbf"
    });
    const textObject = getSelectedTextObject(result.document);
    const molecule = result.document.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule");

    expect(result).toMatchObject({
      status: "Pasted editable text",
      kind: "plain-text",
      editTextObjectId: textObject?.id
    });
    expect(textObject).toMatchObject({
      type: "text",
      text: "reaction conditions: rt, 1 h",
      style: {
        fontSizePx: 18,
        color: "#1f5fbf"
      }
    });
    expect(molecule?.atoms).toHaveLength(2);
    expect(molecule?.bonds).toHaveLength(1);
  });

  it("serializes and pastes ChemDraft selections with fresh object and group ids", () => {
    const withMolecule = insertNativeSingleBondMolecule(
      createPhase4Document("ChemDraft Selection Clipboard"),
      { x: 240, y: 220 }
    );
    const molecule = selectedMolecule(withMolecule);
    const withGraphic = insertNativeArtGraphicObject(withMolecule, { x: 360, y: 240 }, "tool.art.rect");
    const graphicId = withGraphic.selection.objectIds[0];
    if (!graphicId) {
      throw new Error("Expected inserted art object to be selected.");
    }
    const selected = applyPatch(withGraphic, {
      op: "setSelection",
      pageId: withGraphic.pages[0].id,
      objectIds: [molecule.id, graphicId]
    });
    const grouped = groupSelectedDocumentObjects(selected);
    const group = grouped.pages[0].objects.find((object): object is GroupObject =>
      object.type === "group" && grouped.selection.objectIds.includes(object.id)
    );
    if (!group) {
      throw new Error("Expected copied selection to be grouped.");
    }

    const payload = createSelectionClipboardPayload(grouped);
    if (!payload) {
      throw new Error("Expected selection clipboard payload.");
    }
    const parsed = parseSelectionClipboardPayload(serializeSelectionClipboardPayload(payload));
    if (!parsed) {
      throw new Error("Expected serialized selection payload to parse.");
    }

    const pasted = pasteSelectionClipboardPayload(grouped, parsed, { x: 560, y: 520 });
    const pastedGroupId = pasted.selection.objectIds[0];
    const pastedGroup = pasted.pages[0].objects.find((object): object is GroupObject =>
      object.type === "group" && object.id === pastedGroupId
    );
    expect(pastedGroup).toBeDefined();
    expect(pastedGroup?.id).not.toBe(group.id);
    expect(pastedGroup?.childObjectIds).toHaveLength(2);
    expect(pastedGroup?.childObjectIds).not.toEqual(group.childObjectIds);
    expect(pasted.pages[0].objects.filter((object) => object.type === "molecule")).toHaveLength(2);
    expect(pasted.pages[0].objects.filter((object) => object.type === "graphic")).toHaveLength(2);
  });

  it("copies a lassoed fragment as just that fragment, not the whole molecule", () => {
    // A lasso/marquee fragment selection deliberately leaves `selection.objectIds` empty (it
    // names atoms and bonds, not objects), so Copy used to see an empty selection: nothing went
    // on the clipboard and the previous whole-molecule copy pasted again.
    const withRing = insertNativeTemplateMolecule(
      createPhase4Document("Fragment Clipboard"),
      { x: 300, y: 300 },
      "cyclohexane"
    );
    const ring = selectedMolecule(withRing);
    const pageId = withRing.pages[0].id;
    const document = selectDocumentObjects(withRing, pageId, []);
    const halfAtomIds = ring.atoms.slice(0, 3).map((atom) => atom.id);

    expect(createSelectionClipboardPayload(document)).toBeUndefined();

    const payload = createSelectionClipboardPayload(document, [
      { objectId: ring.id, atomIds: halfAtomIds, bondIds: [] }
    ]);
    if (!payload) {
      throw new Error("Expected a fragment clipboard payload.");
    }

    const copiedMolecule = payload.objects[0];
    if (copiedMolecule?.type !== "molecule") {
      throw new Error("Expected the fragment payload to carry a molecule.");
    }
    expect(copiedMolecule.atoms.map((atom) => atom.id)).toEqual(halfAtomIds);
    // Two bonds, not three: the bond back to the fourth ring atom has only one end in the
    // fragment. Bonds ride along whenever BOTH ends were selected, so a lassoed ring stays a ring.
    expect(copiedMolecule.bonds).toHaveLength(2);
    expect(copiedMolecule.bonds.every((bond) =>
      halfAtomIds.includes(bond.fromAtomId) && halfAtomIds.includes(bond.toAtomId)
    )).toBe(true);

    const pasted = pasteSelectionClipboardPayload(document, payload, { x: 480, y: 460 });
    const molecules = pasted.pages[0].objects.filter((object): object is MoleculeObject =>
      object.type === "molecule"
    );
    expect(molecules).toHaveLength(2);
    const pastedMolecule = molecules.find((molecule) => molecule.id !== ring.id);
    expect(pastedMolecule?.atoms).toHaveLength(3);
    expect(pastedMolecule?.bonds).toHaveLength(2);
  });

  it("carries a selected bond's own atoms into a fragment copy", () => {
    const withRing = insertNativeTemplateMolecule(
      createPhase4Document("Fragment Bond Clipboard"),
      { x: 300, y: 300 },
      "cyclohexane"
    );
    const ring = selectedMolecule(withRing);
    const document = selectDocumentObjects(withRing, withRing.pages[0].id, []);
    const bond = ring.bonds[0]!;

    const payload = createSelectionClipboardPayload(document, [
      { objectId: ring.id, atomIds: [], bondIds: [bond.id] }
    ]);
    const copiedMolecule = payload?.objects[0];
    if (copiedMolecule?.type !== "molecule") {
      throw new Error("Expected the fragment payload to carry a molecule.");
    }
    expect(copiedMolecule.atoms.map((atom) => atom.id).sort()).toEqual(
      [bond.fromAtomId, bond.toAtomId].sort()
    );
    expect(copiedMolecule.bonds).toHaveLength(1);
  });

  it("sizes pasted text boxes to the text block instead of a fixed placeholder frame", () => {
    const document = createPhase4Document("Auto-fit Text Paste");
    const shortResult = applyClipboardPastePayload(document, {
      kind: "plain-text",
      text: "rt",
      warnings: []
    }, { x: 80, y: 90 }, { fontSizePx: 18 });
    const longResult = applyClipboardPastePayload(document, {
      kind: "plain-text",
      text: "reaction conditions: room temperature\nthen reflux overnight",
      warnings: []
    }, { x: 80, y: 90 }, { fontSizePx: 18 });
    const shortText = getSelectedTextObject(shortResult.document);
    const longText = getSelectedTextObject(longResult.document);

    expect(shortText?.width).toBeGreaterThanOrEqual(nativeTextObjectMinimumDimensions.width);
    expect(shortText?.height).toBeGreaterThanOrEqual(nativeTextObjectMinimumDimensions.height);
    expect(shortText?.width).toBeLessThan(80);
    expect(longText?.width).toBeGreaterThan(shortText?.width ?? 0);
    expect(longText?.height).toBeGreaterThan(shortText?.height ?? 0);
  });

  it("lets text boxes stretch from the sides and reflows text within the resized width", () => {
    const document = insertNativeTextObject(
      createPhase4Document("Resizable Text"),
      { x: 120, y: 140 },
      "long reaction note that should wrap after the box is narrowed",
      { fontSizePx: 18 }
    );
    const text = getSelectedTextObject(document);
    if (!text) {
      throw new Error("Expected selected text object.");
    }
    const naturalSize = nativeTextObjectSizeForText(text.text, text.style, {
      maxWidth: document.pages[0].width - text.x
    });
    const narrowed = resizeNativeTextObjectBox(document, text.id, { x: text.x + 24, width: 72 });
    const narrowedText = getSelectedTextObject(narrowed);
    if (!narrowedText) {
      throw new Error("Expected selected resized text object.");
    }
    const shortened = updateNativeTextObjectText(narrowed, narrowedText.id, "short note");
    const shortenedText = getSelectedTextObject(shortened);

    expect(text.width).toEqual(naturalSize.width);
    expect(narrowedText.x).toBe(text.x + 24);
    expect(narrowedText.width).toBe(72);
    expect(narrowedText.height).toBeGreaterThan(text.height);
    expect(narrowedText.style.textBoxSizingMode).toBe("fixed-width");
    expect(shortenedText?.width).toBe(72);
    expect(shortenedText?.height).toBeLessThan(narrowedText.height);
  });

  it("lets text boxes stretch vertically and preserves an explicit text area while text changes", () => {
    const document = insertNativeTextObject(
      createPhase4Document("Resizable Text Height"),
      { x: 120, y: 140 },
      "short note",
      { fontSizePx: 18 }
    );
    const text = getSelectedTextObject(document);
    if (!text) {
      throw new Error("Expected selected text object.");
    }
    const taller = resizeNativeTextObjectBox(document, text.id, { y: text.y - 18, height: text.height + 48 });
    const tallerText = getSelectedTextObject(taller);
    if (!tallerText) {
      throw new Error("Expected selected resized text object.");
    }
    const changed = updateNativeTextObjectText(taller, tallerText.id, "a much longer note that would normally reflow");
    const changedText = getSelectedTextObject(changed);

    expect(tallerText.y).toBe(text.y - 18);
    expect(tallerText.height).toBe(text.height + 48);
    expect(tallerText.style.textBoxSizingMode).toBe("fixed-size");
    expect(changedText?.width).toBe(tallerText.width);
    expect(changedText?.height).toBe(tallerText.height);
  });

  it("deletes selected native text objects without touching chemistry objects", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Delete Text"), { x: 300, y: 300 });
    const withText = insertNativeTextObject(document, { x: 120, y: 140 }, "delete me");
    const text = getSelectedTextObject(withText);
    if (!text) {
      throw new Error("Expected selected text object.");
    }
    const deleted = deleteSelectedDocumentObjects(withText);

    expect(deleted.pages[0].objects.some((object) => object.id === text.id)).toBe(false);
    expect(deleted.pages[0].objects.filter((object): object is MoleculeObject => object.type === "molecule")).toHaveLength(1);
    expect(deleted.selection.objectIds).toEqual([]);
  });

  it("pastes MOL clipboard payloads as native molecule geometry", () => {
    const document = createPhase4Document("Clipboard MOL");
    const result = applyClipboardPastePayload(document, {
      kind: "molfile",
      format: "molfile-v2000",
      text: clipboardEtheneMolfile,
      warnings: []
    }, { x: 260, y: 260 });
    const molecule = selectedMolecule(result.document);

    expect(result).toMatchObject({
      status: "Pasted editable MOL V2000 structure",
      kind: "molfile",
      selectedObjectId: molecule?.id
    });
    expect(molecule?.structureFormat).toBe("molfile-v2000");
    expect(molecule?.structure).toBe(clipboardEtheneMolfile);
    expect(molecule?.atoms).toHaveLength(2);
    expect(molecule?.atoms.map((atom) => atom.element)).toEqual(["C", "O"]);
    expect(molecule?.bonds).toEqual([
      { id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "double" }
    ]);
    expect(molecule?.compatibility?.warnings.map((warning) => warning.code)).toContain("clipboard.molfile_imported");
  });

  it("pastes ChemDraw Mac MOL clipboard payloads as native molecule geometry", () => {
    const detectedPayload = inspectClipboardPayload({
      types: [
        "com.adobe.pdf",
        "com.revvity.chemdraw.cdx-clipboard",
        "com.mdli.molfile",
        "org.opensmiles.smiles"
      ],
      textItems: [
        { type: "com.mdli.molfile", text: chemdrawMacClipboardMolfile },
        { type: "org.opensmiles.smiles", text: "CCOOCC\0" }
      ]
    });
    const result = applyClipboardPastePayload(
      createPhase4Document("ChemDraw Clipboard MOL"),
      detectedPayload,
      { x: 260, y: 260 }
    );
    const molecule = selectedMolecule(result.document);

    expect(result).toMatchObject({
      status: "Pasted editable MOL V2000 structure",
      kind: "molfile",
      selectedObjectId: molecule.id
    });
    expect(molecule.atoms.map((atom) => atom.element)).toEqual(["C", "C", "O", "O", "C", "C"]);
    expect(molecule.bonds).toHaveLength(5);
    expect(molecule.structure).toContain("\nM  END");
    expectNoDuplicateAtomPositions(molecule);
  });

  it("lets ChemDraw Mac MOL paste use native atom and bond editing tools", () => {
    const detectedPayload = inspectClipboardPayload({
      types: [
        "com.adobe.pdf",
        "com.revvity.chemdraw.cdx-clipboard",
        "com.mdli.molfile",
        "org.opensmiles.smiles"
      ],
      textItems: [
        { type: "com.mdli.molfile", text: chemdrawMacClipboardMolfile },
        { type: "org.opensmiles.smiles", text: "CCOOCC\0" }
      ]
    });
    const result = applyClipboardPastePayload(
      createPhase4Document("Editable ChemDraw Paste"),
      detectedPayload,
      { x: 260, y: 260 }
    );
    const molecule = selectedMolecule(result.document);
    const degrees = atomDegreeMap(molecule);
    const terminalCarbon = molecule.atoms.find((atom) => atom.element === "C" && (degrees.get(atom.id) ?? 0) <= 1);
    const carbonCarbonBond = molecule.bonds.find((bond) => {
      const fromAtom = molecule.atoms.find((atom) => atom.id === bond.fromAtomId);
      const toAtom = molecule.atoms.find((atom) => atom.id === bond.toAtomId);
      return bond.order === "single" && fromAtom?.element === "C" && toAtom?.element === "C";
    });
    if (!terminalCarbon || !carbonCarbonBond) {
      throw new Error("Expected terminal carbon and C-C bond in pasted ChemDraw MOL fixture.");
    }

    expect(molecule.style.source).toBe("clipboard-molfile");
    expect(findNativeMoleculeAtomHit(molecule, terminalCarbon)).toMatchObject({
      atomId: terminalCarbon.id,
      distance: 0
    });

    const cycledBondDocument = applyNativeMoleculeBondOrderTarget(result.document, {
      objectId: molecule.id,
      kind: "bond",
      bondId: carbonCarbonBond.id,
      fromAtomId: carbonCarbonBond.fromAtomId,
      toAtomId: carbonCarbonBond.toAtomId,
      distanceToPointer: 0
    });
    const cycledBondMolecule = selectedMolecule(cycledBondDocument);
    expect(cycledBondMolecule.bonds.find((bond) => bond.id === carbonCarbonBond.id)?.order).toBe("double");

    const grownDocument = applySingleBondToolAtNativeAtom(result.document, {
      objectId: molecule.id,
      kind: "atom",
      atomId: terminalCarbon.id,
      distanceToPointer: 0
    });
    const grown = selectedMolecule(grownDocument);
    const newAtom = grown.atoms.find((atom) => !molecule.atoms.some((previous) => previous.id === atom.id));
    if (!newAtom) {
      throw new Error("Expected native bond growth to add an atom to pasted molecule.");
    }

    expect(grown.atoms).toHaveLength(molecule.atoms.length + 1);
    expect(grown.bonds).toHaveLength(molecule.bonds.length + 1);
    expect(grown.bonds.at(-1)).toMatchObject({
      fromAtomId: terminalCarbon.id,
      toAtomId: newAtom.id,
      order: "single"
    });

    const relabeledDocument = applyNativeAtomElementTarget(grownDocument, {
      objectId: grown.id,
      kind: "atom",
      atomId: newAtom.id,
      distanceToPointer: 0
    }, "N");
    const relabeled = selectedMolecule(relabeledDocument);
    expect(relabeled.atoms.find((atom) => atom.id === newAtom.id)).toMatchObject({ element: "N" });

    const withCharge = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(relabeledDocument, 1, {
      objectId: relabeled.id,
      kind: "atom",
      atomId: newAtom.id,
      distanceToPointer: 0
    }));
    const chargeMark = withCharge.pages[0].objects.find((object): object is ElectronMarkObject =>
      object.type === "electron-mark" && object.markKind === "charge"
    );
    expect(chargeMark).toMatchObject({ charge: 1, anchor: { kind: "atom", atomId: newAtom.id } });
    expect(withCharge.selection.objectIds).toEqual([chargeMark?.id]);
    const chargedPasted = withCharge.pages[0].objects.find((object): object is MoleculeObject =>
      object.id === relabeled.id && object.type === "molecule"
    );
    expect(chargedPasted?.atoms.find((atom) => atom.id === newAtom.id)).toMatchObject({
      element: "N",
      formalCharge: 1,
      markCharge: 1
    });

    const deletedDocument = applyNativeMoleculeDeleteTarget(relabeledDocument, {
      objectId: relabeled.id,
      kind: "atom",
      atomId: newAtom.id,
      distanceToPointer: 0
    });
    const deleted = selectedMolecule(deletedDocument);
    expect(deleted.atoms).toHaveLength(molecule.atoms.length);
    expect(deleted.bonds).toHaveLength(molecule.bonds.length);
    expect(deleted.atoms.some((atom) => atom.id === newAtom.id)).toBe(false);
  });

  it("pastes editable molecule blocks from ChemDraw Mac RXN wrapper clipboard payloads", () => {
    const detectedPayload = inspectClipboardPayload({
      types: [
        "com.adobe.pdf",
        "com.revvity.chemdraw.cdx-clipboard",
        "com.mdli.molfile",
        "org.opensmiles.smiles"
      ],
      textItems: [
        { type: "com.mdli.molfile", text: chemdrawMacClipboardRxnfile },
        { type: "org.opensmiles.smiles", text: "CO.CC\0" }
      ]
    });
    const result = applyClipboardPastePayload(
      createPhase4Document("ChemDraw Clipboard RXN"),
      detectedPayload,
      { x: 260, y: 260 }
    );
    const molecules = result.document.pages[0].objects
      .filter((object): object is MoleculeObject => object.type === "molecule");

    expect(result).toMatchObject({
      status: "Pasted 2 editable RXN molecule blocks",
      kind: "rxnfile",
      selectedObjectId: molecules[1].id
    });
    expect(result.warnings.map((warning) => warning.code)).toContain("clipboard.rxn_mol_blocks_imported");
    expect(molecules).toHaveLength(2);
    expect(molecules[0].atoms.map((atom) => atom.element)).toEqual(["C", "O"]);
    expect(molecules[1].bonds[0]?.order).toBe("double");
    expectNoDuplicateAtomPositions(molecules[0]);
    expectNoDuplicateAtomPositions(molecules[1]);
  });

  it("lets extracted ChemDraw RXN molecule blocks use native graph editing tools", () => {
    const detectedPayload = inspectClipboardPayload({
      types: [
        "com.adobe.pdf",
        "com.revvity.chemdraw.cdx-clipboard",
        "com.mdli.molfile",
        "org.opensmiles.smiles"
      ],
      textItems: [
        { type: "com.mdli.molfile", text: chemdrawMacClipboardRxnfile },
        { type: "org.opensmiles.smiles", text: "CO.CC\0" }
      ]
    });
    const result = applyClipboardPastePayload(
      createPhase4Document("Editable RXN Paste"),
      detectedPayload,
      { x: 260, y: 260 }
    );
    const molecule = selectedMolecule(result.document);
    const atom = molecule.atoms[0];
    const bond = molecule.bonds[0];
    if (!atom || !bond) {
      throw new Error("Expected selected RXN molecule block with atoms and bonds.");
    }

    expect(molecule.style.source).toBe("clipboard-molfile");
    expect(findNativeMoleculeAtomHit(molecule, atom)).toMatchObject({ atomId: atom.id });

    const withGrownBond = applySingleBondToolAtNativeAtom(result.document, {
      objectId: molecule.id,
      kind: "atom",
      atomId: atom.id,
      distanceToPointer: 0
    });
    expect(selectedMolecule(withGrownBond).atoms).toHaveLength(molecule.atoms.length + 1);

    const withCycledBond = applyNativeMoleculeBondOrderTarget(result.document, {
      objectId: molecule.id,
      kind: "bond",
      bondId: bond.id,
      fromAtomId: bond.fromAtomId,
      toAtomId: bond.toAtomId,
      distanceToPointer: 0
    });
    expect(selectedMolecule(withCycledBond).bonds.find((candidate) => candidate.id === bond.id)?.order).toBe("triple");
  });

  it("can insert MOL clipboard payloads directly", () => {
    const document = insertNativeMolfileMolecule(
      createPhase4Document("Direct MOL Paste"),
      { x: 240, y: 240 },
      clipboardEtheneMolfile,
      "molfile-v2000"
    );
    const molecule = selectedMolecule(document);

    expect(molecule.atoms).toHaveLength(2);
    expect(molecule.bonds[0]?.order).toBe("double");
    expectNoDuplicateAtomPositions(molecule);
  });

  it("does not fake unsupported CDX, CDXML, RXN, or vector-only clipboard payloads", () => {
    const document = createPhase4Document("Unsupported Clipboard");
    const unsupportedPayloads = [
      {
        kind: "cdxml" as const,
        text: "<CDXML />",
        warnings: [{ code: "clipboard.cdxml_not_implemented", message: "CDXML not implemented." }]
      },
      {
        kind: "cdx" as const,
        warnings: [{ code: "clipboard.cdx_not_implemented", message: "CDX not implemented." }]
      },
      {
        kind: "rxnfile" as const,
        text: "$RXN",
        warnings: [{ code: "clipboard.rxn_not_implemented", message: "RXN not implemented." }]
      },
      {
        kind: "vector-only" as const,
        warnings: [{ code: "clipboard.vector_only", message: "Vector-only payload." }]
      }
    ];

    unsupportedPayloads.forEach((payload) => {
      const result = applyClipboardPastePayload(document, payload, { x: 100, y: 100 });
      expect(result.document).toBe(document);
      expect(result.status).toBe(payload.warnings[0].message);
      expect(result.warnings).toEqual(payload.warnings);
    });
  });

  it("adds a native single bond directly from a hovered atom target", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Hovered Bond Growth"), { x: 300, y: 300 });
    const molecule = selectedMolecule(document);
    const withBond = applySingleBondToolAtNativeAtom(document, {
      objectId: molecule.id,
      kind: "atom",
      atomId: "atom_002",
      distanceToPointer: 0
    });
    const grown = selectedMolecule(withBond);

    expect(grown.atoms).toHaveLength(3);
    expect(grown.bonds).toHaveLength(2);
    expect(grown.bonds.at(-1)).toMatchObject({ fromAtomId: "atom_002", toAtomId: "atom_003", order: "single" });
    expect(grown.chemistry).toMatchObject({ formula: "C3H8", atomCount: 3, bondCount: 2 });
  });

  it("shortcut-grows a native single bond by pure geometry, deterministic per atom", () => {
    // The pointer's grip offset used to steer the sprout, making the direction effectively
    // random near the atom center and disagreeing with the hover arrow. Growth now plans from
    // the atom itself: repeated calls agree, the new bond keeps the exact bond length, and it
    // continues the zig-zag at the chain angle from the existing bond.
    const document = insertNativeSingleBondMolecule(createPhase4Document("Shortcut Bond Geometry"), { x: 300, y: 300 });
    const molecule = selectedMolecule(document);
    const terminalAtom = molecule.atoms.find((atom) => atom.id === "atom_002");
    const neighborAtom = molecule.atoms.find((atom) => atom.id === "atom_001");
    if (!terminalAtom || !neighborAtom) {
      throw new Error("Expected seed bond atoms.");
    }
    const target = {
      objectId: molecule.id,
      kind: "atom" as const,
      atomId: terminalAtom.id,
      distanceToPointer: 0
    };
    const first = applySingleBondToolAtNativeAtom(document, target);
    const second = applySingleBondToolAtNativeAtom(document, target);
    const firstAtom = selectedMolecule(first).atoms.at(-1);
    const secondAtom = selectedMolecule(second).atoms.at(-1);
    if (!firstAtom || !secondAtom) {
      throw new Error("Expected grown atoms.");
    }

    expect(firstAtom.id).toBe("atom_003");
    expect(secondAtom.x).toBeCloseTo(firstAtom.x, 6);
    expect(secondAtom.y).toBeCloseTo(firstAtom.y, 6);
    // Exact bond length…
    expect(Math.hypot(firstAtom.x - terminalAtom.x, firstAtom.y - terminalAtom.y)).toBeCloseTo(nativeBondLengthPx, 6);
    // …at the 120° chain angle from the existing bond.
    const neighborAngle = Math.atan2(neighborAtom.y - terminalAtom.y, neighborAtom.x - terminalAtom.x);
    const grownAngle = Math.atan2(firstAtom.y - terminalAtom.y, firstAtom.x - terminalAtom.x);
    const separation = Math.abs(((grownAngle - neighborAngle) * 180 / Math.PI + 540) % 360 - 180);
    expect(separation).toBeCloseTo(120, 5);
  });

  it("finds atom delete hits before nearby bond hits", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Delete Hit"), { x: 200, y: 220 });
    const molecule = selectedMolecule(document);
    const terminalAtom = molecule.atoms.find((atom) => atom.id === "atom_002");
    if (!terminalAtom) {
      throw new Error("Expected terminal atom.");
    }

    expect(findNativeMoleculeDeleteHit(molecule, terminalAtom)).toEqual({
      kind: "atom",
      atomId: "atom_002",
      distanceToPointer: 0
    });
    // 4px below the bond's midpoint; the 30°-inclined seed bond makes the perpendicular
    // distance 4·cos(30°).
    expect(findNativeMoleculeDeleteHit(molecule, { x: 200, y: 224 })).toMatchObject({
      kind: "bond",
      bondId: "bond_001",
      terminalAtomId: expect.any(String),
      distanceToPointer: expect.closeTo(4 * Math.cos(Math.PI / 6), 5)
    });
  });

  it("deletes a hovered atom and its incident bonds through a document patch", () => {
    const butane = growFromAtom(
      growFromAtom(
        insertNativeSingleBondMolecule(createPhase4Document("Delete Atom"), { x: 220, y: 260 }),
        "atom_002",
        -60
      ),
      "atom_003",
      0
    );
    const deleted = applyNativeMoleculeDeleteTarget(butane, {
      objectId: selectedMolecule(butane).id,
      kind: "atom",
      atomId: "atom_002",
      distanceToPointer: 0
    });
    const molecule = selectedMolecule(deleted);

    expect(molecule.atoms.map((atom) => atom.id)).toEqual(["atom_001", "atom_003", "atom_004"]);
    expect(molecule.bonds).toEqual([
      { id: "bond_003", fromAtomId: "atom_003", toAtomId: "atom_004", order: "single" }
    ]);
    expect(molecule.structure).toBe("C.CC");
    expect(molecule.chemistry).toMatchObject({ formula: "C3H10", atomCount: 3, bondCount: 1 });
    expect(getSelectedMolecule(butane)?.atoms).toHaveLength(4);
  });

  it("deletes selected native molecule parts as one fragment", () => {
    const butane = growFromAtom(
      growFromAtom(
        insertNativeSingleBondMolecule(createPhase4Document("Delete Fragment"), { x: 220, y: 260 }),
        "atom_002",
        -60
      ),
      "atom_003",
      0
    );
    const molecule = selectedMolecule(butane);
    const deleted = applyNativeMoleculePartDeleteTarget(butane, {
      objectId: molecule.id,
      kind: "parts",
      atomIds: ["atom_003", "atom_004"],
      bondIds: ["bond_003"]
    });
    const nextMolecule = selectedMolecule(deleted);

    expect(nextMolecule.atoms.map((atom) => atom.id)).toEqual(["atom_001", "atom_002"]);
    expect(nextMolecule.bonds.map((bond) => bond.id)).toEqual(["bond_001"]);
    expect(nextMolecule.structure).toBe("CC");
    expect(nextMolecule.chemistry).toMatchObject({ formula: "C2H6", atomCount: 2, bondCount: 1 });
    expect(getSelectedMolecule(butane)?.atoms).toHaveLength(4);
  });

  it("deletes a terminal bond and the terminal atom together", () => {
    const propane = growFromAtom(
      insertNativeSingleBondMolecule(createPhase4Document("Delete Terminal Bond"), { x: 220, y: 260 }),
      "atom_002",
      -60
    );
    const molecule = selectedMolecule(propane);
    const deleted = applyNativeMoleculeDeleteTarget(propane, {
      objectId: molecule.id,
      kind: "bond",
      bondId: "bond_002",
      fromAtomId: "atom_002",
      toAtomId: "atom_003",
      terminalAtomId: "atom_003",
      distanceToPointer: 0
    });
    const nextMolecule = selectedMolecule(deleted);

    expect(nextMolecule.atoms.map((atom) => atom.id)).toEqual(["atom_001", "atom_002"]);
    expect(nextMolecule.bonds.map((bond) => bond.id)).toEqual(["bond_001"]);
    expect(nextMolecule.structure).toBe("CC");
    expect(nextMolecule.chemistry).toMatchObject({ formula: "C2H6", atomCount: 2, bondCount: 1 });
  });

  it("deletes a middle bond without deleting either carbon", () => {
    const butane = growFromAtom(
      growFromAtom(
        insertNativeSingleBondMolecule(createPhase4Document("Delete Middle Bond"), { x: 220, y: 260 }),
        "atom_002",
        -60
      ),
      "atom_003",
      0
    );
    const molecule = selectedMolecule(butane);
    const deleted = applyNativeMoleculeDeleteTarget(butane, {
      objectId: molecule.id,
      kind: "bond",
      bondId: "bond_002",
      fromAtomId: "atom_002",
      toAtomId: "atom_003",
      distanceToPointer: 0
    });
    const nextMolecule = selectedMolecule(deleted);

    expect(nextMolecule.atoms).toHaveLength(4);
    expect(nextMolecule.bonds.map((bond) => bond.id)).toEqual(["bond_001", "bond_003"]);
    expect(nextMolecule.structure).toBe("CC.CC");
    expect(nextMolecule.chemistry).toMatchObject({ formula: "C4H12", atomCount: 4, bondCount: 2 });
  });

  it("keeps a single carbon after deleting the only bond, then removes the object when that atom is deleted", () => {
    const ethane = insertNativeSingleBondMolecule(createPhase4Document("Delete To Empty"), { x: 220, y: 260 });
    const methane = applyNativeMoleculeDeleteTarget(ethane, {
      objectId: selectedMolecule(ethane).id,
      kind: "bond",
      bondId: "bond_001",
      fromAtomId: "atom_001",
      toAtomId: "atom_002",
      terminalAtomId: "atom_002",
      distanceToPointer: 0
    });
    const methaneMolecule = selectedMolecule(methane);

    expect(methaneMolecule.atoms.map((atom) => atom.id)).toEqual(["atom_001"]);
    expect(methaneMolecule.bonds).toEqual([]);
    expect(methaneMolecule.structure).toBe("C");
    expect(methaneMolecule.chemistry).toMatchObject({ formula: "CH4", atomCount: 1, bondCount: 0 });

    const empty = applyNativeMoleculeDeleteTarget(methane, {
      objectId: methaneMolecule.id,
      kind: "atom",
      atomId: "atom_001",
      distanceToPointer: 0
    });

    expect(empty.pages[0].objects).toEqual([]);
    expect(empty.selection.objectIds).toEqual([]);
  });

  it("counts condensed atom labels verbatim in the formula instead of inventing hydrogens", () => {
    const ethane = insertNativeSingleBondMolecule(createPhase4Document("Condensed Label Formula"), { x: 220, y: 260 });

    // A typed "CH3" label IS its own recipe: no implicit H on top, no empty contribution.
    const naked = applyNativeMoleculeDeleteTarget(ethane, {
      objectId: selectedMolecule(ethane).id,
      kind: "bond",
      bondId: "bond_001",
      fromAtomId: "atom_001",
      toAtomId: "atom_002",
      terminalAtomId: "atom_002",
      distanceToPointer: 0
    });
    const methyl = setNativeAtomElement(naked, "atom_001", "CH3");
    expect(selectedMolecule(methyl).chemistry).toMatchObject({ formula: "CH3", atomCount: 1 });

    // Bonded condensed label: CH3–CO2H reads as acetic acid (the skeleton carbon still gets
    // its implicit hydrogens; the label contributes exactly what it spells).
    const aceticAcid = setNativeAtomElement(ethane, "atom_002", "CO2H");
    expect(selectedMolecule(aceticAcid).chemistry).toMatchObject({ formula: "C2H4O2", atomCount: 2 });

    // A lone abbreviation is an open fragment (CH3O with its bond missing): flagged, and counted as
    // nothing until its bond arrives — the empty-formula sentinel here.
    const abbreviation = setNativeAtomElement(naked, "atom_001", "OMe");
    expect(selectedMolecule(abbreviation).chemistry).toMatchObject({ formula: "C0H0", atomCount: 1 });
    expect(nativeMoleculeInvalidAtomStates(selectedMolecule(abbreviation))).toMatchObject([{ atomId: "atom_001" }]);
  });

  it("deletes a lassoed fragment (atoms plus their incident bonds) and rebuilds the remaining graph", () => {
    const hexane = growHexaneChain(
      insertNativeSingleBondMolecule(createPhase4Document("Parts Delete Fragment"), { x: 240, y: 320 })
    );
    const trimmed = applyNativeMoleculePartsDelete(hexane, {
      objectId: selectedMolecule(hexane).id,
      atomIds: ["atom_004", "atom_005", "atom_006"],
      bondIds: []
    });
    const molecule = selectedMolecule(trimmed);

    expect(selectedMolecule(hexane).atoms).toHaveLength(6);
    expect(molecule.atoms.map((atom) => atom.id)).toEqual(["atom_001", "atom_002", "atom_003"]);
    expect(molecule.bonds).toHaveLength(2);
    expect(molecule.structure).toBe("CCC");
    expect(molecule.chemistry).toMatchObject({ atomCount: 3, bondCount: 2 });
  });

  it("removes the molecule object when a parts delete clears every atom", () => {
    const ethane = insertNativeSingleBondMolecule(createPhase4Document("Parts Delete Empty"), { x: 220, y: 260 });
    const empty = applyNativeMoleculePartsDelete(ethane, {
      objectId: selectedMolecule(ethane).id,
      atomIds: ["atom_001", "atom_002"],
      bondIds: []
    });

    expect(empty.pages[0].objects).toEqual([]);
    expect(empty.selection.objectIds).toEqual([]);
  });

  it("stress-tests repeated hover-style bond deletion without corrupting carbon counts", () => {
    const hexane = growHexaneChain(
      insertNativeSingleBondMolecule(createPhase4Document("Delete Stress"), { x: 240, y: 320 })
    );
    const split = applyNativeMoleculeDeleteTarget(hexane, {
      objectId: selectedMolecule(hexane).id,
      kind: "bond",
      bondId: "bond_003",
      fromAtomId: "atom_003",
      toAtomId: "atom_004",
      distanceToPointer: 0
    });
    const trimmed = applyNativeMoleculeDeleteTarget(split, {
      objectId: selectedMolecule(split).id,
      kind: "bond",
      bondId: "bond_005",
      fromAtomId: "atom_005",
      toAtomId: "atom_006",
      terminalAtomId: "atom_006",
      distanceToPointer: 0
    });
    const molecule = selectedMolecule(trimmed);
    const degrees = atomDegreeMap(molecule);

    expect(selectedMolecule(hexane).atoms).toHaveLength(6);
    expect(selectedMolecule(split).atoms).toHaveLength(6);
    expect(selectedMolecule(split).bonds).toHaveLength(4);
    expect(selectedMolecule(split).structure).toBe("CCC.CCC");
    expect(molecule.atoms).toHaveLength(5);
    expect(molecule.bonds).toHaveLength(3);
    expect(molecule.structure).toBe("CCC.CC");
    expect(molecule.chemistry).toMatchObject({ formula: "C5H14", atomCount: 5, bondCount: 3 });
    expect(Math.max(...degrees.values())).toBeLessThanOrEqual(4);
  });

  it("builds 2-methylhexane as a branched carbon graph without deleting atoms", () => {
    const hexane = growHexaneChain(
      insertNativeSingleBondMolecule(createPhase4Document("2-methylhexane"), { x: 240, y: 320 })
    );
    const branched = growFromAtom(hexane, "atom_002", 90);
    const molecule = selectedMolecule(branched);
    const degrees = atomDegreeMap(molecule);

    expect(molecule.atoms).toHaveLength(7);
    expect(molecule.bonds).toHaveLength(6);
    expect(molecule.chemistry).toMatchObject({ formula: "C7H16", atomCount: 7, bondCount: 6 });
    expect(degrees.get("atom_002")).toBe(3);
    expect(Math.max(...degrees.values())).toBeLessThanOrEqual(4);
    expect(longestPathLength(molecule)).toBe(6);
    expect(molecule.structure).toBe("CC(C)CCCC");
    expectNoDuplicateAtomPositions(molecule);
  });

  it("builds neopentane around a tetravalent center without rejecting the fourth carbon bond", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Neopentane"), { x: 300, y: 300 });
    const withThreeBranches = [
      -120,
      120,
      180
    ].reduce((current, angle) => growFromAtom(current, "atom_001", angle), document);
    const molecule = selectedMolecule(withThreeBranches);
    const degrees = atomDegreeMap(molecule);

    expect(molecule.atoms).toHaveLength(5);
    expect(molecule.bonds).toHaveLength(4);
    expect(molecule.chemistry).toMatchObject({ formula: "C5H12", atomCount: 5, bondCount: 4 });
    expect(degrees.get("atom_001")).toBe(4);
    expect([...degrees.values()].filter((degree) => degree === 1)).toHaveLength(4);
    expect(molecule.structure).toBe("CC(C)(C)C");
    expectNoDuplicateAtomPositions(molecule);
    const overValent = growFromAtom(withThreeBranches, "atom_001", 0);
    const overValentMolecule = selectedMolecule(overValent);

    expect(overValentMolecule.atoms).toHaveLength(6);
    expect(overValentMolecule.bonds).toHaveLength(5);
    expect(atomDegreeMap(overValentMolecule).get("atom_001")).toBe(5);
    expect(overValentMolecule.chemistry).toMatchObject({ formula: "C6H15", totalCharge: 0 });
    expect(nativeMoleculeInvalidAtomStates(overValentMolecule)).toMatchObject([
      { atomId: "atom_001", element: "C", valenceUsed: 5, valid: false }
    ]);
  });

  it("flags an implausibly large formal charge on an unbonded atom instead of treating zero used valence as trivially valid for any magnitude", () => {
    const ethane = insertNativeSingleBondMolecule(createPhase4Document("Bare Carbon Charge"), { x: 220, y: 260 });
    const methane = applyNativeMoleculeDeleteTarget(ethane, {
      objectId: selectedMolecule(ethane).id,
      kind: "bond",
      bondId: "bond_001",
      fromAtomId: "atom_001",
      toAtomId: "atom_002",
      terminalAtomId: "atom_002",
      distanceToPointer: 0
    });
    const bareCarbon = selectedMolecule(methane);
    expect(bareCarbon.atoms).toEqual([expect.objectContaining({ id: "atom_001" })]);

    // A carbon with no bonds trivially satisfies "0 used <= 0 room" for ANY charge whose
    // magnitude pushes the octet-derived capacity to 0 — the exact gap a repeated charge-tool
    // click (or a hand-edited/pasted MOL V3000 CHG value) could reach.
    const implausible = applyPatches(methane, [{
      op: "updateObject",
      objectId: bareCarbon.id,
      changes: { atoms: bareCarbon.atoms.map((atom) => ({ ...atom, formalCharge: 7 })) }
    }]);

    expect(nativeMoleculeInvalidAtomStates(selectedMolecule(implausible))).toMatchObject([
      { atomId: "atom_001", element: "C", valid: false }
    ]);

    // A real, drawable single ionic charge on the same bare atom stays valid.
    const plausible = applyPatches(methane, [{
      op: "updateObject",
      objectId: bareCarbon.id,
      changes: { atoms: bareCarbon.atoms.map((atom) => ({ ...atom, formalCharge: 1 })) }
    }]);
    expect(nativeMoleculeInvalidAtomStates(selectedMolecule(plausible))).toEqual([]);
  });

  it("deletes neopentane's central carbon into four implicit methanes", () => {
    const neopentane = [-120, 120, 180].reduce(
      (current, angle) => growFromAtom(current, "atom_001", angle),
      insertNativeSingleBondMolecule(createPhase4Document("Delete Neopentane Center"), { x: 300, y: 300 })
    );
    const deleted = applyNativeMoleculeDeleteTarget(neopentane, {
      objectId: selectedMolecule(neopentane).id,
      kind: "atom",
      atomId: "atom_001",
      distanceToPointer: 0
    });
    const molecule = selectedMolecule(deleted);

    expect(molecule.atoms.map((atom) => atom.id)).toEqual(["atom_002", "atom_003", "atom_004", "atom_005"]);
    expect(molecule.bonds).toEqual([]);
    expect(molecule.structure).toBe("C.C.C.C");
    expect(molecule.chemistry).toMatchObject({ formula: "C4H16", atomCount: 4, bondCount: 0, totalCharge: 0 });
    // Drawn atoms keep the skeletal convention even when orphaned: each lone carbon reads as
    // an implicit methane with no valence flag — only text-typed literal atoms can be invalid.
    expect(molecule.atoms.map((atom) => atomDisplayLabel(atom, molecule.bonds, undefined, molecule.atoms))).toEqual([
      "CH4",
      "CH4",
      "CH4",
      "CH4"
    ]);
    expect(nativeMoleculeInvalidAtomStates(molecule)).toEqual([]);
    expect(molecule.atoms.some((atom) => atom.element === "H")).toBe(false);
  });

  it("marks neutral tetravalent nitrogen invalid until the user resolves the charge", () => {
    const neopentane = [-120, 120, 180].reduce(
      (current, angle) => growFromAtom(current, "atom_001", angle),
      insertNativeSingleBondMolecule(createPhase4Document("Tetravalent Nitrogen"), { x: 300, y: 300 })
    );
    const neutralHypervalent = setNativeAtomElement(neopentane, "atom_001", "N");
    const hypervalentMolecule = selectedMolecule(neutralHypervalent);
    const nitrogen = hypervalentMolecule.atoms.find((atom) => atom.id === "atom_001");

    expect(nitrogen).toMatchObject({ element: "N", formalCharge: 0 });
    expect(hypervalentMolecule.structure).not.toContain("[N+]");
    expect(hypervalentMolecule.chemistry).toMatchObject({ formula: "C4H12N", totalCharge: 0 });
    expect(hypervalentMolecule.chemistry?.warnings).toContainEqual({
      code: "chemistry.invalid_valence",
      message: "N atom atom_001 has charge 0, expected 1 for valence 4.",
      objectId: "atom_001"
    });
    expect(nativeMoleculeInvalidAtomStates(hypervalentMolecule)).toMatchObject([
      { atomId: "atom_001", element: "N", valenceUsed: 4, formalCharge: 0, expectedFormalCharge: 1, valid: false }
    ]);
    expect(atomDisplayLabel(nitrogen!, hypervalentMolecule.bonds, undefined, hypervalentMolecule.atoms)).toBe("N");

    const neutralAmine = applyNativeMoleculeDeleteTarget(neutralHypervalent, {
      objectId: hypervalentMolecule.id,
      kind: "atom",
      atomId: "atom_002",
      distanceToPointer: 0
    });
    const neutralMolecule = selectedMolecule(neutralAmine);
    const neutralNitrogen = neutralMolecule.atoms.find((atom) => atom.id === "atom_001");

    expect(neutralNitrogen).toMatchObject({ element: "N", formalCharge: 0 });
    expect(neutralMolecule.chemistry).toMatchObject({ formula: "C3H9N", totalCharge: 0 });
    expect(atomDisplayLabel(neutralNitrogen!, neutralMolecule.bonds, undefined, neutralMolecule.atoms)).toBe("N");
    expect(neutralMolecule.atoms.find((atom) => atom.id === "atom_002")).toBeUndefined();
  });

  it("associates a placed charge mark with the nearby hypervalent nitrogen and releases it when moved away", () => {
    const neopentane = [-120, 120, 180].reduce(
      (current, angle) => growFromAtom(current, "atom_001", angle),
      insertNativeSingleBondMolecule(createPhase4Document("Movable Charge Resolution"), { x: 300, y: 300 })
    );
    const neutralHypervalent = setNativeAtomElement(neopentane, "atom_001", "N");
    const hypervalentMolecule = selectedMolecule(neutralHypervalent);
    const nitrogen = hypervalentMolecule.atoms.find((atom) => atom.id === "atom_001");
    if (!nitrogen) {
      throw new Error("Expected hypervalent nitrogen.");
    }
    expect(nativeMoleculeInvalidAtomStates(hypervalentMolecule)).toHaveLength(1);

    const withCharge = reconcileNativeChargeMarks(applyChargeToolAtPoint(neutralHypervalent, 1, {
      x: nitrogen.x,
      y: nitrogen.y - 15
    }));
    const chargeMark = withCharge.pages[0].objects.find((object): object is ElectronMarkObject =>
      object.type === "electron-mark" && object.markKind === "charge"
    );
    const resolvedMolecule = withCharge.pages[0].objects.find((object): object is MoleculeObject =>
      object.id === hypervalentMolecule.id && object.type === "molecule"
    );
    if (!chargeMark || !resolvedMolecule) {
      throw new Error("Expected inserted charge mark and molecule.");
    }

    expect(withCharge.selection.objectIds).toEqual([chargeMark.id]);
    expect(chargeMark.charge).toBe(1);
    expect(chargeMark.anchor).toMatchObject({ kind: "atom", objectId: resolvedMolecule.id, atomId: "atom_001" });
    const chargedNitrogen = resolvedMolecule.atoms.find((atom) => atom.id === "atom_001");
    expect(chargedNitrogen).toMatchObject({ element: "N", formalCharge: 1, markCharge: 1 });
    // The floating mark already draws the plus, so the label does not repeat it — but the
    // charge is real: validity and the formula both carry it.
    expect(atomDisplayLabel(chargedNitrogen!, resolvedMolecule.bonds, undefined, resolvedMolecule.atoms)).toBe("N");
    expect(resolvedMolecule.chemistry).toMatchObject({ totalCharge: 1 });
    expect(nativeMoleculeInvalidAtomStates(resolvedMolecule)).toEqual([]);

    // Reconciliation is idempotent: a second pass changes nothing.
    expect(reconcileNativeChargeMarks(withCharge)).toBe(withCharge);

    const movedAway = reconcileNativeChargeMarks(
      moveDocumentObject(withCharge, chargeMark.id, { x: nitrogen.x + 120, y: nitrogen.y + 80 })
    );
    const movedCharge = movedAway.pages[0].objects.find((object): object is ElectronMarkObject =>
      object.id === chargeMark.id && object.type === "electron-mark"
    );
    const movedMolecule = movedAway.pages[0].objects.find((object): object is MoleculeObject =>
      object.id === hypervalentMolecule.id && object.type === "molecule"
    );
    if (!movedCharge || !movedMolecule) {
      throw new Error("Expected moved charge and molecule.");
    }

    expect(movedCharge.anchor.kind).toBe("point");
    expect(movedMolecule.atoms.find((atom) => atom.id === "atom_001")).toMatchObject({ formalCharge: 0 });
    expect(movedMolecule.atoms.find((atom) => atom.id === "atom_001")?.markCharge).toBeUndefined();
    expect(nativeMoleculeInvalidAtomStates(movedMolecule)).toHaveLength(1);
  });

  it("places a movable mark for atom-targeted charges whose association resolves the hypervalence", () => {
    const neopentane = [-120, 120, 180].reduce(
      (current, angle) => growFromAtom(current, "atom_001", angle),
      insertNativeSingleBondMolecule(createPhase4Document("Atom Target Charge"), { x: 300, y: 300 })
    );
    const neutralHypervalent = setNativeAtomElement(neopentane, "atom_001", "N");
    const hypervalentMolecule = selectedMolecule(neutralHypervalent);
    const nitrogen = hypervalentMolecule.atoms.find((atom) => atom.id === "atom_001");
    if (!nitrogen) {
      throw new Error("Expected hypervalent nitrogen.");
    }

    const withCharge = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(neutralHypervalent, 1, {
      objectId: hypervalentMolecule.id,
      kind: "atom",
      atomId: nitrogen.id,
      distanceToPointer: 0
    }));
    const chargeMark = withCharge.pages[0].objects.find((object): object is ElectronMarkObject =>
      object.type === "electron-mark" && object.markKind === "charge"
    );
    const resolvedMolecule = withCharge.pages[0].objects.find((object): object is MoleculeObject =>
      object.id === hypervalentMolecule.id && object.type === "molecule"
    );
    if (!chargeMark || !resolvedMolecule) {
      throw new Error("Expected atom-targeted charge mark and molecule.");
    }

    expect(withCharge.selection.objectIds).toEqual([chargeMark.id]);
    // The sign says which atom is charged (J3): 14 px from N and 19.29 px from either neighbour, never a tie,
    // its ink 1.97 px clear of the N label (by glyph ink), within the association radius.
    const signCenter = nativeChargeMarkCenter(chargeMark);
    const ownDistance = pointDistance(signCenter, nitrogen);
    const neighborIds = new Set(resolvedMolecule.bonds.flatMap((bond) =>
      bond.fromAtomId === nitrogen.id ? [bond.toAtomId] : bond.toAtomId === nitrogen.id ? [bond.fromAtomId] : []));
    expect(neighborIds.size).toBe(4);
    for (const neighbor of resolvedMolecule.atoms.filter((atom) => neighborIds.has(atom.id))) {
      expect(pointDistance(signCenter, neighbor) - ownDistance).toBeGreaterThan(0.5);
    }
    expect(signLabelGlyphInkGap([resolvedMolecule], signCenter, layoutEngine.electronMarkInkRadius(chargeMark)))
      .toBeGreaterThanOrEqual(signLabelInkClearancePx);
    expect(ownDistance).toBeLessThanOrEqual(nativeChargeAssociationRadiusPx);
    expect(chargeMark.anchor).toMatchObject({ kind: "atom", atomId: nitrogen.id });
    expect(resolvedMolecule.atoms.find((atom) => atom.id === nitrogen.id)).toMatchObject({ formalCharge: 1, markCharge: 1 });
    expect(nativeMoleculeInvalidAtomStates(resolvedMolecule)).toEqual([]);
  });

  it("deprotonates a drawn hydroxyl while its charge mark is close and hands the proton back when it leaves", () => {
    const methanol = setNativeAtomElement(
      insertNativeSingleBondMolecule(createPhase4Document("Alkoxide Charge"), { x: 300, y: 300 }),
      "atom_002",
      "O"
    );
    const molecule = selectedMolecule(methanol);
    const oxygen = molecule.atoms.find((atom) => atom.id === "atom_002");
    if (!oxygen) {
      throw new Error("Expected hydroxyl oxygen.");
    }
    // Hotkey relabels never create literal atoms, so show the drawn atom's implicit hydrogen to
    // watch the proton come and go on the label itself (the formula tracks the model regardless).
    const showHydrogens = { ...DefaultNativeDrawingStyle, atomLabelHideImplicitHydrogens: false };
    expect(atomDisplayLabel(oxygen, molecule.bonds, showHydrogens, molecule.atoms)).toBe("OH");
    expect(molecule.chemistry).toMatchObject({ formula: "CH4O", totalCharge: 0 });

    const withCharge = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(methanol, -1, {
      objectId: molecule.id,
      kind: "atom",
      atomId: oxygen.id,
      distanceToPointer: 0
    }));
    const chargeMark = withCharge.pages[0].objects.find((object): object is ElectronMarkObject =>
      object.type === "electron-mark" && object.markKind === "charge"
    );
    const alkoxide = withCharge.pages[0].objects.find((object): object is MoleculeObject =>
      object.id === molecule.id && object.type === "molecule"
    );
    if (!chargeMark || !alkoxide) {
      throw new Error("Expected alkoxide molecule and its charge mark.");
    }
    const chargedOxygen = alkoxide.atoms.find((atom) => atom.id === oxygen.id);

    expect(chargedOxygen).toMatchObject({ element: "O", formalCharge: -1, markCharge: -1 });
    // Proton removed; the minus is drawn by the mark, not repeated in the label.
    expect(atomDisplayLabel(chargedOxygen!, alkoxide.bonds, showHydrogens, alkoxide.atoms)).toBe("O");
    expect(alkoxide.chemistry).toMatchObject({ formula: "CH3O", totalCharge: -1 });
    expect(nativeMoleculeInvalidAtomStates(alkoxide)).toEqual([]);

    // Drag the mark out of the association radius: the oxygen is neutral OH again — no error
    // badge, because a bare mark on the canvas is just an annotation.
    const movedAway = reconcileNativeChargeMarks(
      moveDocumentObject(withCharge, chargeMark.id, { x: oxygen.x + 140, y: oxygen.y + 90 })
    );
    const neutralMolecule = movedAway.pages[0].objects.find((object): object is MoleculeObject =>
      object.id === molecule.id && object.type === "molecule"
    );
    const neutralOxygen = neutralMolecule?.atoms.find((atom) => atom.id === oxygen.id);

    expect(neutralOxygen).toMatchObject({ formalCharge: 0 });
    expect(neutralOxygen?.markCharge).toBeUndefined();
    expect(atomDisplayLabel(neutralOxygen!, neutralMolecule!.bonds, showHydrogens, neutralMolecule!.atoms)).toBe("OH");
    expect(neutralMolecule?.chemistry).toMatchObject({ formula: "CH4O", totalCharge: 0 });
    expect(nativeMoleculeInvalidAtomStates(neutralMolecule!)).toEqual([]);

    // Deleting the selected mark restores the proton the same way.
    const deleted = reconcileNativeChargeMarks(deleteSelectedDocumentObjects(withCharge));
    const deletedMolecule = deleted.pages[0].objects.find((object): object is MoleculeObject =>
      object.id === molecule.id && object.type === "molecule"
    );
    expect(deleted.pages[0].objects.some((object) => object.type === "electron-mark")).toBe(false);
    expect(deletedMolecule?.atoms.find((atom) => atom.id === oxygen.id)).toMatchObject({ formalCharge: 0 });
    expect(deletedMolecule?.chemistry).toMatchObject({ formula: "CH4O", totalCharge: 0 });
  });

  it("carries an anchored charge mark along when the molecule (not the mark) is dragged", () => {
    const methanol = setNativeAtomElement(
      insertNativeSingleBondMolecule(createPhase4Document("Drag Molecule With Charge"), { x: 300, y: 300 }),
      "atom_002",
      "O"
    );
    const molecule = selectedMolecule(methanol);
    const oxygen = molecule.atoms.find((atom) => atom.id === "atom_002");
    if (!oxygen) {
      throw new Error("Expected hydroxyl oxygen.");
    }

    const withCharge = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(methanol, -1, {
      objectId: molecule.id,
      kind: "atom",
      atomId: oxygen.id,
      distanceToPointer: 0
    }));
    const chargeMark = withCharge.pages[0].objects.find((object): object is ElectronMarkObject =>
      object.type === "electron-mark" && object.markKind === "charge"
    );
    if (!chargeMark) {
      throw new Error("Expected an alkoxide charge mark.");
    }

    // Select and drag the whole molecule — the ordinary "reposition my structure" gesture —
    // rather than the mark. The mark must ride along, not get left behind and lose its charge.
    const dragged = reconcileNativeChargeMarks(
      moveDocumentObject(withCharge, molecule.id, { x: molecule.x + 400, y: molecule.y + 400 })
    );
    const draggedMolecule = dragged.pages[0].objects.find((object): object is MoleculeObject =>
      object.id === molecule.id && object.type === "molecule"
    );
    const draggedMark = dragged.pages[0].objects.find((object): object is ElectronMarkObject =>
      object.id === chargeMark.id && object.type === "electron-mark"
    );
    const draggedOxygen = draggedMolecule?.atoms.find((atom) => atom.id === oxygen.id);

    expect(draggedOxygen).toMatchObject({ element: "O", formalCharge: -1, markCharge: -1 });
    expect(draggedMark?.anchor).toMatchObject({ kind: "atom", objectId: molecule.id, atomId: oxygen.id });
    expect(draggedMolecule?.chemistry).toMatchObject({ formula: "CH3O", totalCharge: -1 });
  });

  it("moves an anchored mark exactly once when molecule and mark are group-dragged together", () => {
    const methanol = setNativeAtomElement(
      insertNativeSingleBondMolecule(createPhase4Document("Group Drag Both"), { x: 300, y: 300 }),
      "atom_002",
      "O"
    );
    const molecule = selectedMolecule(methanol);
    const withCharge = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(methanol, -1, {
      objectId: molecule.id,
      kind: "atom",
      atomId: "atom_002",
      distanceToPointer: 0
    }));
    const mark = withCharge.pages[0].objects.find((object): object is ElectronMarkObject =>
      object.type === "electron-mark"
    );
    if (!mark) {
      throw new Error("Expected an anchored charge mark.");
    }
    const markStart = { x: mark.x, y: mark.y };

    // Select-all then drag: the molecule's mark cascade and the mark's own translate must not
    // BOTH move it — a double move strands it outside the association radius and the next
    // reconciliation silently strips the charge.
    const dragged = reconcileNativeChargeMarks(
      moveDocumentObjects(withCharge, [molecule.id, mark.id], 50, 40)
    );
    const draggedMark = dragged.pages[0].objects.find((object): object is ElectronMarkObject =>
      object.id === mark.id && object.type === "electron-mark"
    );
    const draggedOxygen = (dragged.pages[0].objects.find((object): object is MoleculeObject =>
      object.id === molecule.id && object.type === "molecule"
    ))?.atoms.find((atom) => atom.id === "atom_002");

    expect(draggedMark!.x - markStart.x).toBeCloseTo(50, 5);
    expect(draggedMark!.y - markStart.y).toBeCloseTo(40, 5);
    expect(draggedOxygen).toMatchObject({ formalCharge: -1, markCharge: -1 });
  });

  it("carries an anchored mark along in a group drag even when only the molecule is in the id list", () => {
    const methanol = setNativeAtomElement(
      insertNativeSingleBondMolecule(createPhase4Document("Group Drag Molecule Only"), { x: 300, y: 300 }),
      "atom_002",
      "O"
    );
    const molecule = selectedMolecule(methanol);
    const withCharge = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(methanol, -1, {
      objectId: molecule.id,
      kind: "atom",
      atomId: "atom_002",
      distanceToPointer: 0
    }));
    const mark = withCharge.pages[0].objects.find((object): object is ElectronMarkObject =>
      object.type === "electron-mark"
    )!;
    const markStart = { x: mark.x, y: mark.y };

    const dragged = reconcileNativeChargeMarks(moveDocumentObjects(withCharge, [molecule.id], 60, 0));
    const draggedMark = dragged.pages[0].objects.find((object): object is ElectronMarkObject =>
      object.id === mark.id && object.type === "electron-mark"
    );
    const draggedOxygen = (dragged.pages[0].objects.find((object): object is MoleculeObject =>
      object.id === molecule.id && object.type === "molecule"
    ))?.atoms.find((atom) => atom.id === "atom_002");

    expect(draggedMark!.x - markStart.x).toBeCloseTo(60, 5);
    expect(draggedOxygen).toMatchObject({ formalCharge: -1, markCharge: -1 });
  });

  it("translates a fully anchored arrow's controls in a group drag that moves its molecule too", () => {
    const ethane = insertNativeSingleBondMolecule(createPhase4Document("Group Drag Arrow"), { x: 300, y: 300 });
    const molecule = selectedMolecule(ethane);
    const withArrow = createMechanismArrowBetween(ethane, "full-headed",
      { kind: "atom", objectId: molecule.id, atomId: "atom_001" },
      { kind: "atom", objectId: molecule.id, atomId: "atom_002" }
    );
    const arrow = withArrow.pages[0].objects.find((object): object is MechanismArrowObject =>
      object.type === "mechanism-arrow"
    )!;
    const controlStart = arrow.controlPoints[0];

    // Molecule and arrow group-dragged together: the atoms the arrow anchors to move by the
    // delta, so the Bezier controls must ride along — the single-drag no-op guard must not fire.
    const dragged = moveDocumentObjects(withArrow, [molecule.id, arrow.id], 80, 0);
    const draggedArrow = dragged.pages[0].objects.find((object): object is MechanismArrowObject =>
      object.id === arrow.id && object.type === "mechanism-arrow"
    );

    expect(draggedArrow!.controlPoints[0].x - controlStart.x).toBeCloseTo(80, 5);
    expect(draggedArrow!.controlPoints[0].y - controlStart.y).toBeCloseTo(0, 5);
  });

  it("carries an anchored charge mark along when the molecule (not the mark) is rotated", () => {
    const methanol = setNativeAtomElement(
      insertNativeSingleBondMolecule(createPhase4Document("Rotate Molecule With Charge"), { x: 300, y: 300 }),
      "atom_002",
      "O"
    );
    const molecule = selectedMolecule(methanol);
    const oxygen = molecule.atoms.find((atom) => atom.id === "atom_002");
    if (!oxygen) {
      throw new Error("Expected hydroxyl oxygen.");
    }

    const withCharge = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(methanol, -1, {
      objectId: molecule.id,
      kind: "atom",
      atomId: oxygen.id,
      distanceToPointer: 0
    }));
    const chargeMark = withCharge.pages[0].objects.find((object): object is ElectronMarkObject =>
      object.type === "electron-mark" && object.markKind === "charge"
    );
    if (!chargeMark) {
      throw new Error("Expected an alkoxide charge mark.");
    }
    const markStart = nativeChargeMarkCenter(chargeMark);

    // Rotate 90° about a pivot well outside the molecule — the same path the "rotate 90" toolbar
    // action uses. Only the molecule is in the id list; the mark must ride along via the atom
    // cascade or the next reconciliation sees it stranded and silently strips the charge.
    const pivot = { x: oxygen.x + 260, y: oxygen.y - 180 };
    const rotatedRaw = rotateDocumentObjectsAroundPoint(withCharge, [molecule.id], pivot, 90);
    const rawMark = rotatedRaw.pages[0].objects.find((object): object is ElectronMarkObject =>
      object.id === chargeMark.id && object.type === "electron-mark"
    );

    // The atom anchor must survive untouched — the mark never stopped pointing at this atom.
    expect(rawMark?.anchor).toEqual(chargeMark.anchor);

    const turn = (point: PagePoint): PagePoint => ({
      x: pivot.x - (point.y - pivot.y),
      y: pivot.y + (point.x - pivot.x)
    });
    const expectedCenter = turn(markStart);
    const rawCenter = rawMark ? nativeChargeMarkCenter(rawMark) : undefined;
    expect(rawCenter?.x).toBeCloseTo(expectedCenter.x, 5);
    expect(rawCenter?.y).toBeCloseTo(expectedCenter.y, 5);
    // The mark's own glyph turns with the drawing, same as a directly-rotated mark would.
    expect(rawMark?.rotation).toBe(90);

    const rotated = reconcileNativeChargeMarks(rotatedRaw);
    const rotatedOxygen = rotated.pages[0].objects.find((object): object is MoleculeObject =>
      object.id === molecule.id && object.type === "molecule"
    )?.atoms.find((atom) => atom.id === oxygen.id);
    expect(rotatedOxygen).toMatchObject({ element: "O", formalCharge: -1, markCharge: -1 });
  });

  it("carries an anchored charge mark along when the molecule (not the mark) is scaled", () => {
    const methanol = setNativeAtomElement(
      insertNativeSingleBondMolecule(createPhase4Document("Scale Molecule With Charge"), { x: 300, y: 300 }),
      "atom_002",
      "O"
    );
    const molecule = selectedMolecule(methanol);
    const oxygen = molecule.atoms.find((atom) => atom.id === "atom_002");
    if (!oxygen) {
      throw new Error("Expected hydroxyl oxygen.");
    }

    const withCharge = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(methanol, -1, {
      objectId: molecule.id,
      kind: "atom",
      atomId: oxygen.id,
      distanceToPointer: 0
    }));
    const chargeMark = withCharge.pages[0].objects.find((object): object is ElectronMarkObject =>
      object.type === "electron-mark" && object.markKind === "charge"
    );
    if (!chargeMark) {
      throw new Error("Expected an alkoxide charge mark.");
    }
    const markStart = nativeChargeMarkCenter(chargeMark);

    const pivot = { x: oxygen.x - 220, y: oxygen.y + 140 };
    const scaledRaw = scaleDocumentObjectsAroundPoint(withCharge, [molecule.id], pivot, 1.2, 1.1);
    const rawMark = scaledRaw.pages[0].objects.find((object): object is ElectronMarkObject =>
      object.id === chargeMark.id && object.type === "electron-mark"
    );

    expect(rawMark?.anchor).toEqual(chargeMark.anchor);

    const expectedCenter = {
      x: pivot.x + (markStart.x - pivot.x) * 1.2,
      y: pivot.y + (markStart.y - pivot.y) * 1.1
    };
    const rawCenter = rawMark ? nativeChargeMarkCenter(rawMark) : undefined;
    expect(rawCenter?.x).toBeCloseTo(expectedCenter.x, 5);
    expect(rawCenter?.y).toBeCloseTo(expectedCenter.y, 5);
    // The glyph resizes with the drawing, same as a directly-scaled mark's box would.
    expect(rawMark?.width).toBeCloseTo(chargeMark.width * 1.2, 5);
    expect(rawMark?.height).toBeCloseTo(chargeMark.height * 1.1, 5);

    const scaled = reconcileNativeChargeMarks(scaledRaw);
    const scaledOxygen = scaled.pages[0].objects.find((object): object is MoleculeObject =>
      object.id === molecule.id && object.type === "molecule"
    )?.atoms.find((atom) => atom.id === oxygen.id);
    expect(scaledOxygen).toMatchObject({ element: "O", formalCharge: -1, markCharge: -1 });
  });

  it("carries an anchored charge mark along when the molecule (not the mark) is flipped", () => {
    const methanol = setNativeAtomElement(
      insertNativeSingleBondMolecule(createPhase4Document("Flip Molecule With Charge"), { x: 300, y: 300 }),
      "atom_002",
      "O"
    );
    const molecule = selectedMolecule(methanol);
    const oxygen = molecule.atoms.find((atom) => atom.id === "atom_002");
    if (!oxygen) {
      throw new Error("Expected hydroxyl oxygen.");
    }

    const withCharge = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(methanol, -1, {
      objectId: molecule.id,
      kind: "atom",
      atomId: oxygen.id,
      distanceToPointer: 0
    }));
    const chargeMark = withCharge.pages[0].objects.find((object): object is ElectronMarkObject =>
      object.type === "electron-mark" && object.markKind === "charge"
    );
    if (!chargeMark) {
      throw new Error("Expected an alkoxide charge mark.");
    }
    const markStart = nativeChargeMarkCenter(chargeMark);

    const pivot = { x: oxygen.x + 90, y: oxygen.y - 60 };
    const flippedRaw = flipDocumentObjectsAroundPoint(withCharge, [molecule.id], pivot, "horizontal");
    const rawMark = flippedRaw.pages[0].objects.find((object): object is ElectronMarkObject =>
      object.id === chargeMark.id && object.type === "electron-mark"
    );

    expect(rawMark?.anchor).toEqual(chargeMark.anchor);

    const expectedCenter = { x: 2 * pivot.x - markStart.x, y: markStart.y };
    const rawCenter = rawMark ? nativeChargeMarkCenter(rawMark) : undefined;
    expect(rawCenter?.x).toBeCloseTo(expectedCenter.x, 5);
    expect(rawCenter?.y).toBeCloseTo(expectedCenter.y, 5);
    // Mirroring a glyph at angle θ leaves it at 180−θ, the same rule a directly-flipped mark gets.
    expect(rawMark?.rotation).toBe(180);

    const flipped = reconcileNativeChargeMarks(flippedRaw);
    const flippedOxygen = flipped.pages[0].objects.find((object): object is MoleculeObject =>
      object.id === molecule.id && object.type === "molecule"
    )?.atoms.find((atom) => atom.id === oxygen.id);
    expect(flippedOxygen).toMatchObject({ element: "O", formalCharge: -1, markCharge: -1 });
  });

  it("rotates an anchored mark exactly once when molecule and mark are group-rotated together", () => {
    const methanol = setNativeAtomElement(
      insertNativeSingleBondMolecule(createPhase4Document("Group Rotate Both"), { x: 300, y: 300 }),
      "atom_002",
      "O"
    );
    const molecule = selectedMolecule(methanol);
    const withCharge = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(methanol, -1, {
      objectId: molecule.id,
      kind: "atom",
      atomId: "atom_002",
      distanceToPointer: 0
    }));
    const mark = withCharge.pages[0].objects.find((object): object is ElectronMarkObject =>
      object.type === "electron-mark"
    );
    if (!mark) {
      throw new Error("Expected an anchored charge mark.");
    }
    const markStart = nativeChargeMarkCenter(mark);

    // Select-all then rotate: the molecule's atom cascade and the mark's own around-point
    // rotation must not BOTH fire — a double rotation would land the mark 180° off (twice the
    // intended 90°) instead of riding along by exactly the one turn the rest of the group takes.
    const pivot = { x: molecule.x - 200, y: molecule.y + 150 };
    const rotated = reconcileNativeChargeMarks(
      rotateDocumentObjectsAroundPoint(withCharge, [molecule.id, mark.id], pivot, 90)
    );
    const rotatedMark = rotated.pages[0].objects.find((object): object is ElectronMarkObject =>
      object.id === mark.id && object.type === "electron-mark"
    );
    const rotatedOxygen = rotated.pages[0].objects.find((object): object is MoleculeObject =>
      object.id === molecule.id && object.type === "molecule"
    )?.atoms.find((atom) => atom.id === "atom_002");

    const turn = (point: PagePoint): PagePoint => ({
      x: pivot.x - (point.y - pivot.y),
      y: pivot.y + (point.x - pivot.x)
    });
    const expectedCenter = turn(markStart);
    const rotatedCenter = rotatedMark ? nativeChargeMarkCenter(rotatedMark) : undefined;
    expect(rotatedCenter?.x).toBeCloseTo(expectedCenter.x, 5);
    expect(rotatedCenter?.y).toBeCloseTo(expectedCenter.y, 5);
    expect(rotatedOxygen).toMatchObject({ formalCharge: -1, markCharge: -1 });
  });

  it("keeps a lone-pair mark's dot pair oriented with the drawing through group rotate and flip", () => {
    const methanol = setNativeAtomElement(
      insertNativeSingleBondMolecule(createPhase4Document("Rotate Lone Pair Orientation"), { x: 300, y: 300 }),
      "atom_002",
      "O"
    );
    const molecule = selectedMolecule(methanol);
    const withLonePair = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(methanol, { kind: "lone-pair" }, {
      objectId: molecule.id,
      kind: "atom",
      atomId: "atom_002",
      distanceToPointer: 0
    }));
    const mark = withLonePair.pages[0].objects.find((object): object is ElectronMarkObject =>
      object.type === "electron-mark" && object.markKind === "lone-pair"
    );
    if (!mark) {
      throw new Error("Expected an anchored lone-pair mark.");
    }
    const markStart = nativeChargeMarkCenter(mark);

    // A lone pair renders as a dot pair under the mark's own rotation, so the cascade must turn
    // the glyph with the drawing — carrying only x/y would leave the dots pointing at the lobe
    // the molecule no longer occupies. Select-all makes this also exercise the dedup skip.
    const pivot = { x: molecule.x - 180, y: molecule.y + 120 };
    const rotated = rotateDocumentObjectsAroundPoint(withLonePair, [molecule.id, mark.id], pivot, 90);
    const rotatedMark = rotated.pages[0].objects.find((object): object is ElectronMarkObject =>
      object.id === mark.id && object.type === "electron-mark"
    );
    const rotatedCenter = rotatedMark ? nativeChargeMarkCenter(rotatedMark) : undefined;
    expect(rotatedCenter?.x).toBeCloseTo(pivot.x - (markStart.y - pivot.y), 5);
    expect(rotatedCenter?.y).toBeCloseTo(pivot.y + (markStart.x - pivot.x), 5);
    // New lone pairs start tangent to their atom, so group rotation adds to that authored angle.
    expect(rotatedMark?.rotation).toBe(Number(((mark.rotation + 90) % 360).toFixed(3)));
    expect(rotatedMark?.anchor).toEqual(mark.anchor);

    const flipped = flipDocumentObjectsAroundPoint(withLonePair, [molecule.id, mark.id], pivot, "vertical");
    const flippedMark = flipped.pages[0].objects.find((object): object is ElectronMarkObject =>
      object.id === mark.id && object.type === "electron-mark"
    );
    const flippedCenter = flippedMark ? nativeChargeMarkCenter(flippedMark) : undefined;
    expect(flippedCenter?.x).toBeCloseTo(markStart.x, 5);
    expect(flippedCenter?.y).toBeCloseTo(2 * pivot.y - markStart.y, 5);
    // New lone pairs start tangent to their atom, so a vertical flip negates that authored angle.
    expect(flippedMark?.rotation).toBe(Number(((360 - mark.rotation) % 360).toFixed(3)));
  });

  it("still group-transforms a selected mark whose atom anchor is stale instead of freezing it", () => {
    const methanol = setNativeAtomElement(
      insertNativeSingleBondMolecule(createPhase4Document("Rotate Stale Anchor Mark"), { x: 300, y: 300 }),
      "atom_002",
      "O"
    );
    const molecule = selectedMolecule(methanol);
    const withCharge = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(methanol, -1, {
      objectId: molecule.id,
      kind: "atom",
      atomId: "atom_002",
      distanceToPointer: 0
    }));
    const mark = withCharge.pages[0].objects.find((object): object is ElectronMarkObject =>
      object.type === "electron-mark"
    );
    if (!mark) {
      throw new Error("Expected an anchored charge mark.");
    }

    // Point the anchor at an atom id the molecule doesn't have. The molecule's cascade won't
    // carry this mark, so the group transform must fall back to transforming it directly —
    // skipping it in both places would freeze a selected object in place.
    const stale = applyPatch(withCharge, {
      op: "updateObject",
      objectId: mark.id,
      changes: { anchor: { kind: "atom", objectId: molecule.id, atomId: "atom_gone" } }
    });
    const staleMark = stale.pages[0].objects.find((object): object is ElectronMarkObject =>
      object.id === mark.id && object.type === "electron-mark"
    );
    const markStart = nativeChargeMarkCenter(staleMark!);

    const pivot = { x: molecule.x + 240, y: molecule.y - 160 };
    const rotated = rotateDocumentObjectsAroundPoint(stale, [molecule.id, mark.id], pivot, 90);
    const rotatedMark = rotated.pages[0].objects.find((object): object is ElectronMarkObject =>
      object.id === mark.id && object.type === "electron-mark"
    );
    const rotatedCenter = rotatedMark ? nativeChargeMarkCenter(rotatedMark) : undefined;
    expect(rotatedCenter?.x).toBeCloseTo(pivot.x - (markStart.y - pivot.y), 5);
    expect(rotatedCenter?.y).toBeCloseTo(pivot.y + (markStart.x - pivot.x), 5);
  });

  it("accepts an ionic charge on an element outside the octet table", () => {
    const sodium = setNativeAtomElement(
      insertNativeSingleBondMolecule(createPhase4Document("Sodium Cation"), { x: 300, y: 300 }),
      "atom_002",
      "Na"
    );
    const molecule = selectedMolecule(sodium);
    const deleted = applyNativeMoleculeDeleteTarget(sodium, {
      objectId: molecule.id,
      kind: "bond",
      bondId: "bond_001",
      fromAtomId: "atom_001",
      toAtomId: "atom_002",
      terminalAtomId: "atom_001",
      distanceToPointer: 0
    });
    const bareNa = selectedMolecule(deleted);
    expect(bareNa.atoms.map((atom) => atom.element)).toEqual(["Na"]);

    // Metals have no octet arithmetic — the expressibility bound only applies to tabled
    // elements, so the charge tool must still make an Na+ out of a bare sodium atom.
    const charged = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(deleted, 1, {
      objectId: bareNa.id,
      kind: "atom",
      atomId: "atom_002",
      distanceToPointer: 0
    }));
    const chargedMolecule = charged.pages[0].objects.find((object): object is MoleculeObject =>
      object.id === bareNa.id && object.type === "molecule"
    );
    const sodiumAtom = chargedMolecule?.atoms.find((atom) => atom.id === "atom_002");
    expect(sodiumAtom).toMatchObject({ element: "Na", formalCharge: 1, markCharge: 1 });
  });

  it("places atom-targeted charge marks at the chain-growth slot, one bond length out", () => {
    const methanol = setNativeAtomElement(
      insertNativeSingleBondMolecule(createPhase4Document("Charge Placement"), { x: 300, y: 300 }),
      "atom_002",
      "O"
    );
    const molecule = selectedMolecule(methanol);
    const oxygen = molecule.atoms.find((atom) => atom.id === "atom_002");
    if (!oxygen) {
      throw new Error("Expected oxygen.");
    }

    const withCharge = applyChargeToolAtNativeAtom(methanol, -1, {
      objectId: molecule.id,
      kind: "atom",
      atomId: oxygen.id,
      distanceToPointer: 0
    });
    const chargeMark = withCharge.pages[0].objects.find((object): object is ElectronMarkObject =>
      object.type === "electron-mark" && object.markKind === "charge"
    );
    if (!chargeMark) {
      throw new Error("Expected placed charge mark.");
    }

    // The mark lands where the next chain atom would go: a full bond length from the atom.
    expect(pointDistance(nativeChargeMarkCenter(chargeMark), oxygen)).toBeCloseTo(nativeBondLengthPx, 0);
    // Default presentation is the circled glyph — no explicit style override needed.
    expect(chargeMark.chargeStyle).toBeUndefined();
    expect(chargeMark.radical).toBeUndefined();
  });

  it("takes one implicit hydrogen for an associated radical dot and counts it in the formula", () => {
    const ethane = insertNativeSingleBondMolecule(createPhase4Document("Ethyl Radical"), { x: 300, y: 300 });
    const molecule = selectedMolecule(ethane);
    expect(molecule.chemistry).toMatchObject({ formula: "C2H6", radicalCount: 0 });

    const withRadical = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(ethane, { kind: "radical-dot" }, {
      objectId: molecule.id,
      kind: "atom",
      atomId: "atom_002",
      distanceToPointer: 0
    }));
    const radicalMolecule = withRadical.pages[0].objects.find((object): object is MoleculeObject =>
      object.id === molecule.id && object.type === "molecule"
    );
    const radicalCarbon = radicalMolecule?.atoms.find((atom) => atom.id === "atom_002");

    expect(radicalCarbon).toMatchObject({ formalCharge: 0, markRadicals: 1 });
    expect(radicalMolecule?.chemistry).toMatchObject({ formula: "C2H5", radicalCount: 1, totalCharge: 0 });
    expect(nativeMoleculeInvalidAtomStates(radicalMolecule!)).toEqual([]);

    // On a labeled heteroatom the hydrogen loss is visible: an alkoxy radical draws "O", not "OH".
    const methanol = setNativeAtomElement(
      insertNativeSingleBondMolecule(createPhase4Document("Alkoxy Radical"), { x: 300, y: 300 }),
      "atom_002",
      "O"
    );
    const methanolMolecule = selectedMolecule(methanol);
    const withOxygenRadical = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(methanol, { kind: "radical-dot" }, {
      objectId: methanolMolecule.id,
      kind: "atom",
      atomId: "atom_002",
      distanceToPointer: 0
    }));
    const alkoxyMolecule = withOxygenRadical.pages[0].objects.find((object): object is MoleculeObject =>
      object.id === methanolMolecule.id && object.type === "molecule"
    );
    const alkoxyOxygen = alkoxyMolecule?.atoms.find((atom) => atom.id === "atom_002");

    expect(alkoxyOxygen).toMatchObject({ formalCharge: 0, markRadicals: 1 });
    expect(atomDisplayLabel(alkoxyOxygen!, alkoxyMolecule!.bonds, undefined, alkoxyMolecule!.atoms)).toBe("O");
    expect(alkoxyMolecule?.chemistry).toMatchObject({ formula: "CH3O", radicalCount: 1, totalCharge: 0 });
    expect(nativeMoleculeInvalidAtomStates(alkoxyMolecule!)).toEqual([]);

    const markObject = withRadical.pages[0].objects.find((object): object is ElectronMarkObject =>
      object.type === "electron-mark"
    );
    expect(markObject).toMatchObject({ markKind: "radical-dot", anchor: { kind: "atom", atomId: "atom_002" } });
  });

  it("applies a radical cation mark as one charge plus one unpaired electron", () => {
    const trimethylamine = setNativeAtomElement(
      [-120, 120].reduce(
        (current, angle) => growFromAtom(current, "atom_001", angle),
        insertNativeSingleBondMolecule(createPhase4Document("Aminium Radical"), { x: 300, y: 300 })
      ),
      "atom_001",
      "N"
    );
    const molecule = selectedMolecule(trimethylamine);
    expect(molecule.chemistry).toMatchObject({ formula: "C3H9N" });

    const withRadicalCation = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(
      trimethylamine,
      { kind: "charge", charge: 1, radical: true },
      { objectId: molecule.id, kind: "atom", atomId: "atom_001", distanceToPointer: 0 }
    ));
    const chargedMolecule = withRadicalCation.pages[0].objects.find((object): object is MoleculeObject =>
      object.id === molecule.id && object.type === "molecule"
    );
    const nitrogen = chargedMolecule?.atoms.find((atom) => atom.id === "atom_001");

    // Trimethylaminium radical cation: N keeps its three bonds, the charge takes the lone pair's
    // place, and the radical electron consumes the fourth slot — so no N-H appears.
    expect(nitrogen).toMatchObject({ formalCharge: 1, markCharge: 1, markRadicals: 1 });
    expect(atomDisplayLabel(nitrogen!, chargedMolecule!.bonds, undefined, chargedMolecule!.atoms)).toBe("N");
    expect(chargedMolecule?.chemistry).toMatchObject({ formula: "C3H9N", totalCharge: 1, radicalCount: 1 });
    expect(nativeMoleculeInvalidAtomStates(chargedMolecule!)).toEqual([]);

    const markObject = withRadicalCation.pages[0].objects.find((object): object is ElectronMarkObject =>
      object.type === "electron-mark"
    );
    expect(markObject).toMatchObject({ markKind: "charge", charge: 1, radical: true });
  });

  it("anchors lone pairs for positioning without touching the chemistry", () => {
    const methanol = setNativeAtomElement(
      insertNativeSingleBondMolecule(createPhase4Document("Lone Pair"), { x: 300, y: 300 }),
      "atom_002",
      "O"
    );
    const molecule = selectedMolecule(methanol);

    const withLonePair = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(methanol, { kind: "lone-pair" }, {
      objectId: molecule.id,
      kind: "atom",
      atomId: "atom_002",
      distanceToPointer: 0
    }));
    const annotated = withLonePair.pages[0].objects.find((object): object is MoleculeObject =>
      object.id === molecule.id && object.type === "molecule"
    );
    const markObject = withLonePair.pages[0].objects.find((object): object is ElectronMarkObject =>
      object.type === "electron-mark"
    );

    expect(markObject).toMatchObject({ markKind: "lone-pair", anchor: { kind: "atom", atomId: "atom_002" } });
    const oxygen = annotated?.atoms.find((atom) => atom.id === "atom_002");
    expect(oxygen).toMatchObject({ formalCharge: 0 });
    expect(oxygen?.markCharge).toBeUndefined();
    expect(oxygen?.markRadicals).toBeUndefined();
    expect(annotated?.chemistry).toMatchObject({ formula: "CH4O", totalCharge: 0, radicalCount: 0 });
  });

  it("anchors electron-push arrows to atoms with handle counts that follow the reach", () => {
    const ethane = insertNativeSingleBondMolecule(createPhase4Document("Electron Push"), { x: 300, y: 300 });
    const molecule = selectedMolecule(ethane);

    // Short hop: one Bezier handle.
    const shortArrowDocument = createMechanismArrowBetween(ethane, "full-headed",
      { kind: "atom", objectId: molecule.id, atomId: "atom_001" },
      { kind: "atom", objectId: molecule.id, atomId: "atom_002" }
    );
    const shortArrow = shortArrowDocument.pages[0].objects.find((object): object is MechanismArrowObject =>
      object.type === "mechanism-arrow"
    );
    if (!shortArrow) {
      throw new Error("Expected short mechanism arrow.");
    }
    expect(shortArrowDocument.selection.objectIds).toEqual([shortArrow.id]);
    expect(shortArrow.arrowKind).toBe("full-headed");
    expect(shortArrow.source).toMatchObject({ kind: "atom", atomId: "atom_001" });
    expect(shortArrow.target).toMatchObject({ kind: "atom", atomId: "atom_002" });
    expect(shortArrow.controlPoints).toHaveLength(1);
    expect(mechanismArrowHandlePoints(shortArrowDocument.pages[0], shortArrow)).toHaveLength(1);

    // Long reach (a grown chain far away): two handles so the curve can snake.
    const stretched = growHeptaneChain(ethane);
    const stretchedMolecule = selectedMolecule(stretched);
    const lastAtomId = stretchedMolecule.atoms.at(-1)!.id;
    const longArrowDocument = createMechanismArrowBetween(stretched, "half-headed",
      { kind: "atom", objectId: stretchedMolecule.id, atomId: "atom_001" },
      { kind: "atom", objectId: stretchedMolecule.id, atomId: lastAtomId }
    );
    const longArrow = longArrowDocument.pages[0].objects.find((object): object is MechanismArrowObject =>
      object.type === "mechanism-arrow"
    );
    expect(longArrow?.arrowKind).toBe("half-headed");
    expect(longArrow?.controlPoints).toHaveLength(2);

    // Same endpoint on both ends is refused.
    expect(createMechanismArrowBetween(ethane, "full-headed",
      { kind: "atom", objectId: molecule.id, atomId: "atom_001" },
      { kind: "atom", objectId: molecule.id, atomId: "atom_001" }
    )).toBe(ethane);
  });

  it("keeps electron-push arrows attached as the molecule moves and lets handles reshape them", () => {
    const ethane = insertNativeSingleBondMolecule(createPhase4Document("Anchored Push"), { x: 300, y: 300 });
    const molecule = selectedMolecule(ethane);
    const withArrow = createMechanismArrowBetween(ethane, "full-headed",
      { kind: "atom", objectId: molecule.id, atomId: "atom_001" },
      { kind: "atom", objectId: molecule.id, atomId: "atom_002" }
    );
    const arrow = withArrow.pages[0].objects.find((object): object is MechanismArrowObject =>
      object.type === "mechanism-arrow"
    );
    if (!arrow) {
      throw new Error("Expected mechanism arrow.");
    }

    const before = resolvePageAnchorPoint(withArrow.pages[0], arrow.source);
    const movedDocument = moveDocumentObject(withArrow, molecule.id, { x: molecule.x + 90, y: molecule.y + 40 });
    const movedArrow = movedDocument.pages[0].objects.find((object): object is MechanismArrowObject =>
      object.id === arrow.id && object.type === "mechanism-arrow"
    );
    const after = resolvePageAnchorPoint(movedDocument.pages[0], movedArrow!.source);

    // The endpoints resolve through the atom anchors, so they follow the molecule.
    expect(after!.x - before!.x).toBeCloseTo(90, 1);
    expect(after!.y - before!.y).toBeCloseTo(40, 1);
    expect(mechanismArrowGeometry(movedDocument.pages[0], movedArrow!)).toBeDefined();

    // Dragging a handle reshapes the stored curve.
    const reshaped = applyMechanismArrowControlPoint(withArrow, arrow.id, 0, { x: 500, y: 180 });
    const reshapedArrow = reshaped.pages[0].objects.find((object): object is MechanismArrowObject =>
      object.id === arrow.id && object.type === "mechanism-arrow"
    );
    expect(reshapedArrow?.controlPoints[0]).toMatchObject({ x: 500, y: 180 });
    // The bounding box grows to include the new control point.
    expect(reshapedArrow!.x + reshapedArrow!.width).toBeGreaterThanOrEqual(500);
    expect(reshapedArrow!.y).toBeLessThanOrEqual(180);
  });

  it("does not warp a fully atom-anchored arrow's curve when the arrow itself (not its molecule) is dragged", () => {
    const ethane = insertNativeSingleBondMolecule(createPhase4Document("Drag Arrow Body"), { x: 300, y: 300 });
    const molecule = selectedMolecule(ethane);
    const withArrow = createMechanismArrowBetween(ethane, "full-headed",
      { kind: "atom", objectId: molecule.id, atomId: "atom_001" },
      { kind: "atom", objectId: molecule.id, atomId: "atom_002" }
    );
    const arrow = withArrow.pages[0].objects.find((object): object is MechanismArrowObject =>
      object.type === "mechanism-arrow"
    );
    if (!arrow) {
      throw new Error("Expected mechanism arrow.");
    }

    // Both ends are atom-anchored and neither atom moved, so dragging the arrow object itself
    // (its own x/y, not one of its atoms) has nothing sensible to translate: it must be a no-op
    // rather than sliding just the control points away from a chord that stayed put.
    const dragged = moveDocumentObject(withArrow, arrow.id, { x: arrow.x + 150, y: arrow.y });
    expect(dragged).toBe(withArrow);
  });

  it("translates a fully atom-anchored arrow's control points during a bulk uniform translate", () => {
    const ethane = insertNativeSingleBondMolecule(createPhase4Document("Bulk Translate Arrow"), { x: 300, y: 300 });
    const molecule = selectedMolecule(ethane);
    const withArrow = createMechanismArrowBetween(ethane, "full-headed",
      { kind: "atom", objectId: molecule.id, atomId: "atom_001" },
      { kind: "atom", objectId: molecule.id, atomId: "atom_002" }
    );
    const arrow = withArrow.pages[0].objects.find((object): object is MechanismArrowObject =>
      object.type === "mechanism-arrow"
    );
    if (!arrow) {
      throw new Error("Expected mechanism arrow.");
    }
    const originalControlPoint = arrow.controlPoints[0];

    // copyAsScopedDocument's shape: translate every scoped object — including the molecule the
    // arrow is anchored to — by the same delta. Here only the arrow itself is moved (the
    // molecule's atoms are left in place) to isolate translateAnchoredGeometry's effect, so the
    // opt-in must move the control point by the given delta rather than no-op it.
    const translated = moveDocumentObject(
      withArrow,
      arrow.id,
      { x: arrow.x + 20, y: arrow.y + 30 },
      { clampToPage: false, translateAnchoredGeometry: true }
    );
    const translatedArrow = translated.pages[0].objects.find((object): object is MechanismArrowObject =>
      object.id === arrow.id && object.type === "mechanism-arrow"
    );
    expect(translatedArrow?.controlPoints[0].x).toBeCloseTo(originalControlPoint.x + 20, 5);
    expect(translatedArrow?.controlPoints[0].y).toBeCloseTo(originalControlPoint.y + 30, 5);
  });

  it("accepts a charge mark as an electron-push endpoint", () => {
    const methanol = setNativeAtomElement(
      insertNativeSingleBondMolecule(createPhase4Document("Charge To Atom Push"), { x: 300, y: 300 }),
      "atom_002",
      "O"
    );
    const molecule = selectedMolecule(methanol);
    const withCharge = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(methanol, -1, {
      objectId: molecule.id,
      kind: "atom",
      atomId: "atom_002",
      distanceToPointer: 0
    }));
    const chargeMark = withCharge.pages[0].objects.find((object): object is ElectronMarkObject =>
      object.type === "electron-mark"
    );
    if (!chargeMark) {
      throw new Error("Expected charge mark.");
    }

    const withArrow = createMechanismArrowBetween(withCharge, "full-headed",
      { kind: "object", objectId: chargeMark.id },
      { kind: "atom", objectId: molecule.id, atomId: "atom_001" }
    );
    const arrow = withArrow.pages[0].objects.find((object): object is MechanismArrowObject =>
      object.type === "mechanism-arrow"
    );

    expect(arrow?.source).toMatchObject({ kind: "object", objectId: chargeMark.id });
    const geometry = mechanismArrowGeometry(withArrow.pages[0], arrow!);
    expect(geometry?.source).toBeDefined();
    expect(geometry?.target).toBeDefined();
  });

  it("serializes the Copy As scope: selection when present, the whole page otherwise", async () => {
    const methanol = setNativeAtomElement(
      insertNativeSingleBondMolecule(createPhase4Document("Copy As Scope"), { x: 300, y: 300 }),
      "atom_002",
      "O"
    );
    const withEthane = insertNativeSingleBondMolecule(methanol, { x: 500, y: 300 });
    const molecules = withEthane.pages[0].objects.filter((object): object is MoleculeObject =>
      object.type === "molecule"
    );
    expect(molecules).toHaveLength(2);

    // Second molecule (plain ethane) is selected → scope is just that molecule.
    expect(await copyAsSmiles(withEthane)).toBe("CC");

    // Nothing selected → the whole page, molecules joined with a dot.
    const deselected = { ...withEthane, selection: { ...withEthane.selection, objectIds: [] } };
    expect(await copyAsSmiles(deselected)).toBe("CO.CC");

    // A multi-molecule scope merges into one CTAB with every atom present.
    const merged = copyAsMolfile(deselected, "v2000");
    expect(merged).toContain("  4  2"); // 4 atoms, 2 bonds in the counts line
  });

  it("round-trips Copy As MOL V3000 text through the app's own paste path, charges included", () => {
    const methanolate = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(
      setNativeAtomElement(
        insertNativeSingleBondMolecule(createPhase4Document("Copy As V3000"), { x: 300, y: 300 }),
        "atom_002",
        "O"
      ),
      -1,
      { objectId: "mol_bond_001", kind: "atom", atomId: "atom_002", distanceToPointer: 0 }
    ));
    const scoped = { ...methanolate, selection: { ...methanolate.selection, objectIds: [] } };

    const v3000 = copyAsMolfile(scoped, "v3000");
    expect(v3000).toContain("V30 BEGIN CTAB");
    expect(v3000).toContain("CHG=-1");

    const pasted = applyClipboardPastePayload(
      createPhase4Document("V3000 Paste Target"),
      inspectClipboardPayload({
        types: ["com.mdli.molfile"],
        textItems: [{ type: "com.mdli.molfile", text: v3000! }]
      }),
      { x: 260, y: 260 }
    );
    const pastedMolecule = pasted.document.pages[0].objects.find((object): object is MoleculeObject =>
      object.type === "molecule"
    );

    expect(pastedMolecule?.atoms).toHaveLength(2);
    expect(pastedMolecule?.atoms.some((atom) => atom.element === "O" && atom.formalCharge === -1)).toBe(true);
  });

  describe("Copy As serialization warnings (dative bonds, condensed labels)", () => {
    // Typed Zn dash-bonded onto ethane: the merged coordination complex from the review.
    const dativeZincDocument = (): ChemDraftDocument => {
      const withLigand = insertNativeSingleBondMolecule(createPhase4Document("Copy Dative"), { x: 300, y: 300 });
      const ligand = selectedMolecule(withLigand);
      const ligandAtom = ligand.atoms.find((atom) => atom.id === "atom_002") ?? ligand.atoms[0];
      const znText = insertNativeTextObject(withLigand, { x: 460, y: 300 }, "Zn");
      const znTextObject = znText.pages[0].objects.find((object) => object.type === "text");
      const converted = convertNativeTextObjectToAtom(znText, znTextObject?.id ?? "");
      const znMolecule = converted.pages[0].objects.find((object): object is MoleculeObject =>
        object.type === "molecule" && object.atoms.some((atom) => atom.element === "Zn")
      );
      if (!znMolecule) {
        throw new Error("Expected zinc molecule object.");
      }
      const bonded = applyFreeformSingleBondToolAtPoint(
        converted,
        znMolecule.id,
        znMolecule.atoms[0].id,
        { x: ligandAtom.x, y: ligandAtom.y },
        { bondStyle: "dashed" }
      );
      // Nothing selected → the whole page is the copy scope.
      return { ...bonded, selection: { ...bonded.selection, objectIds: [] } };
    };

    it("keeps the dative bond in SMILES (no dot-disconnect) and warns about the flattening", async () => {
      const document = dativeZincDocument();
      const warnings: string[] = [];
      const smiles = await copyAsSmiles(document, warnings);

      expect(smiles).toBe("[Zn]CC");
      expect(smiles).not.toContain(".");
      // Without an engine the native valence table cannot verify the metal's radical state.
      expect(warnings).toHaveLength(2);
      expect(warnings[0]).toContain("dative");
      expect(warnings[1]).toContain("(Zn) is drawn with 0 radical electrons");
      expect(warnings[1]).toContain("cannot be reliably determined without the structure engine");
    });

    it("writes V3000 with coordination bond type 9 and no warning; V2000 flattens with a warning", () => {
      const document = dativeZincDocument();

      const v3000Warnings: string[] = [];
      const v3000 = copyAsMolfile(document, "v3000", v3000Warnings);
      expect(v3000).toMatch(/M {2}V30 \d+ 9 \d+ \d+/);
      expect(v3000Warnings).toEqual([]);

      const v2000Warnings: string[] = [];
      const v2000 = copyAsMolfile(document, "v2000", v2000Warnings);
      expect(v2000).not.toContain("V30");
      expect(v2000Warnings).toHaveLength(1);
      expect(v2000Warnings[0]).toContain("V2000 has no coordination bond type");
    });

    it("pastes the V3000 coordination bond back as a connected bond, not a dropped one", () => {
      const document = dativeZincDocument();
      const v3000 = copyAsMolfile(document, "v3000");
      const pasted = applyClipboardPastePayload(
        createPhase4Document("Dative Paste Target"),
        inspectClipboardPayload({
          types: ["com.mdli.molfile"],
          textItems: [{ type: "com.mdli.molfile", text: v3000! }]
        }),
        { x: 260, y: 260 }
      );
      const pastedMolecule = pasted.document.pages[0].objects.find((object): object is MoleculeObject =>
        object.type === "molecule"
      );

      expect(pastedMolecule?.atoms).toHaveLength(3);
      expect(pastedMolecule?.bonds).toHaveLength(2);
      // The clipboard adapter maps V3000 bond type 9 back to the native dative representation:
      // a single bond with the dashed display style — the copy/paste round-trip keeps it dative.
      const dative = pastedMolecule?.bonds.find((bond) => bond.display?.bondStyle === "dashed");
      expect(dative).toMatchObject({ order: "single" });
      // The ordinary C–C bond stays a plain single with no display style.
      const plain = pastedMolecule?.bonds.find((bond) => bond.id !== dative?.id);
      expect(plain).toMatchObject({ order: "single" });
      expect(plain?.display?.bondStyle).toBeUndefined();
    });

    it("copies an abbreviation as its atoms with a superatom S-group, and unrecognized text as a warned dummy atom", async () => {
      const seeded = insertNativeSingleBondMolecule(createPhase4Document("Copy Condensed"), { x: 300, y: 300 });
      const molecule = selectedMolecule(seeded);
      const target = { objectId: molecule.id, kind: "atom", atomId: "atom_002", distanceToPointer: 0 } as const;
      const labeled = applyNativeAtomElementTarget(seeded, target, "Ph", { literal: true });
      const scoped = { ...labeled, selection: { ...labeled.selection, objectIds: [] } };

      // C–Ph is toluene: the native writer spells the phenyl's Kekulé ring (no RDKit in this test).
      const smilesWarnings: string[] = [];
      expect(await copyAsSmiles(scoped, smilesWarnings)).toBe("C1(C)=CC=CC=C1");
      expect(smilesWarnings).toEqual(["Abbreviation \"Ph\" was written out as the atoms it stands for."]);

      const molfileWarnings: string[] = [];
      const v3000 = copyAsMolfile(scoped, "v3000", molfileWarnings)!;
      expect(molfileWarnings).toEqual([]);
      expect(v3000).toContain("M  V30 COUNTS 7 7 1 0 0");
      expect(v3000).toContain("M  V30 1 SUP 0 ATOMS=(6 2 3 4 5 6 7) XBONDS=(1 1) LABEL=Ph");
      expect(copyAsMolfile(scoped, "v2000")).toContain("M  SMT   1 Ph");

      // "Phe" is no known group: it stays a placeholder with its warning.
      const unrecognized = applyNativeAtomElementTarget(seeded, target, "Phe", { literal: true });
      const unrecognizedScoped = { ...unrecognized, selection: { ...unrecognized.selection, objectIds: [] } };
      const placeholderWarnings: string[] = [];
      expect(await copyAsSmiles(unrecognizedScoped, placeholderWarnings)).toBe("C[*]");
      expect(placeholderWarnings).toHaveLength(1);
      expect(placeholderWarnings[0]).toContain("\"Phe\"");
      const placeholderMolfileWarnings: string[] = [];
      copyAsMolfile(unrecognizedScoped, "v3000", placeholderMolfileWarnings);
      expect(placeholderMolfileWarnings.some((warning) => warning.includes("\"Phe\""))).toBe(true);
    });
  });

  it("carries anchored charge marks and push arrows along with a selected molecule in Copy As", async () => {
    // Methanolate with its ⊖ mark, plus an electron-push arrow from the mark to the carbon.
    const methanolate = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(
      setNativeAtomElement(
        insertNativeSingleBondMolecule(createPhase4Document("Copy As Annotations"), { x: 300, y: 300 }),
        "atom_002",
        "O"
      ),
      -1,
      { objectId: "mol_bond_001", kind: "atom", atomId: "atom_002", distanceToPointer: 0 }
    ));
    const chargeMark = methanolate.pages[0].objects.find((object): object is ElectronMarkObject =>
      object.type === "electron-mark"
    );
    const withArrow = createMechanismArrowBetween(methanolate, "full-headed",
      { kind: "object", objectId: chargeMark!.id },
      { kind: "atom", objectId: "mol_bond_001", atomId: "atom_001" }
    );

    // Select ONLY the molecule: the mark (anchored to it) and the arrow (both ends in scope)
    // must still travel with the copy.
    const moleculeSelected = {
      ...withArrow,
      selection: { ...withArrow.selection, objectIds: ["mol_bond_001"] }
    };
    const scopeTypes = copyAsScopeObjects(moleculeSelected).map((object) => object.type).sort();
    expect(scopeTypes).toEqual(["electron-mark", "mechanism-arrow", "molecule"]);

    const scoped = copyAsScopedDocument(moleculeSelected);
    const svg = (await exportPhase4Svg(scoped, { includeWarnings: false })).contents;
    expect(svg).toContain('data-mark-kind="charge"');
    expect(svg).toContain('data-mechanism-arrow-kind="full-headed"');

    // The scoped document is built in one patch batch; it must equal moving the scoped objects one
    // at a time, as it once did, on the fitted page it builds.
    const scopeObjects = copyAsScopeObjects(moleculeSelected);
    const scopeMinX = Math.min(...scopeObjects.map((object) => object.x));
    const scopeMinY = Math.min(...scopeObjects.map((object) => object.y));
    const oneAtATime = scopeObjects.reduce((current, object) => moveDocumentObject(
      current,
      object.id,
      { x: object.x + 16 - scopeMinX, y: object.y + 16 - scopeMinY },
      { clampToPage: false, translateAnchoredGeometry: true, cascadeAnchoredMarks: false }
    ), {
      ...moleculeSelected,
      pages: [{ ...scoped.pages[0], objects: [...scopeObjects] }],
      selection: { ...moleculeSelected.selection, objectIds: [] }
    } as ChemDraftDocument);
    expect(scoped).toEqual(oneAtATime);

    // The arrow's Bezier control must ride along with the translation onto the fitted page —
    // a stale control rendered wild arcs sweeping outside the copied image.
    const scopedArrow = scoped.pages[0].objects.find((object): object is MechanismArrowObject =>
      object.type === "mechanism-arrow"
    );
    scopedArrow!.controlPoints.forEach((control) => {
      expect(control.x).toBeGreaterThanOrEqual(0);
      expect(control.x).toBeLessThanOrEqual(scoped.pages[0].width);
      expect(control.y).toBeGreaterThanOrEqual(0);
      expect(control.y).toBeLessThanOrEqual(scoped.pages[0].height);
    });

    // Labels export as a halo copy UNDER a fill copy — never paint-order, which Illustrator
    // ignores (it painted the white halo stroke over the fill, hiding every label).
    expect(svg).not.toContain("paint-order");
    expect(svg).not.toContain("dominant-baseline");
    expect(svg).toContain('dy="0.35em"');
  });

  it("includes a reaction arrow whose both ends resolve inside a selected pair of molecules", () => {
    const twoMolecules = insertNativeSingleBondMolecule(
      insertNativeSingleBondMolecule(createPhase4Document("Reaction Scheme"), { x: 300, y: 300 }),
      { x: 620, y: 300 }
    );
    const [reactant, product] = twoMolecules.pages[0].objects.filter(
      (object): object is MoleculeObject => object.type === "molecule"
    );
    const arrow: DocumentObject = {
      id: "reaction_arrow_scheme",
      type: "reaction-arrow",
      x: 420,
      y: 300,
      width: 100,
      height: 24,
      rotation: 0,
      style: {},
      arrowKind: "forward",
      start: { kind: "object", objectId: reactant.id },
      end: { kind: "object", objectId: product.id },
      labels: []
    };
    const withArrow = applyPatches(twoMolecules, [
      { op: "addObject", pageId: twoMolecules.pages[0].id, object: arrow }
    ]);

    // Select just the two structures — a natural workflow, since the arrow is a thin target —
    // and confirm the connecting reaction arrow travels with the copy instead of being dropped.
    const bothSelected = {
      ...withArrow,
      selection: { ...withArrow.selection, objectIds: [reactant.id, product.id] }
    };
    const scopeTypes = copyAsScopeObjects(bothSelected).map((object) => object.type).sort();
    expect(scopeTypes).toEqual(["molecule", "molecule", "reaction-arrow"]);
  });

  it("pulls a reaction arrow's anchored molecules into scope when only the arrow is selected", () => {
    const twoMolecules = insertNativeSingleBondMolecule(
      insertNativeSingleBondMolecule(createPhase4Document("Reaction Scheme Arrow Only"), { x: 300, y: 300 }),
      { x: 620, y: 300 }
    );
    const [reactant, product] = twoMolecules.pages[0].objects.filter(
      (object): object is MoleculeObject => object.type === "molecule"
    );
    const arrow: DocumentObject = {
      id: "reaction_arrow_scheme_2",
      type: "reaction-arrow",
      x: 420,
      y: 300,
      width: 100,
      height: 24,
      rotation: 0,
      style: {},
      arrowKind: "forward",
      start: { kind: "object", objectId: reactant.id },
      end: { kind: "object", objectId: product.id },
      labels: []
    };
    const withArrow = applyPatches(twoMolecules, [
      { op: "addObject", pageId: twoMolecules.pages[0].id, object: arrow }
    ]);

    // Click directly on the arrow (selecting only it) and Copy As: the arrow needs the
    // molecules it's anchored to in scope, or it has nothing to resolve its endpoints against.
    const arrowSelected = {
      ...withArrow,
      selection: { ...withArrow.selection, objectIds: [arrow.id] }
    };
    const scopeIds = copyAsScopeObjects(arrowSelected).map((object) => object.id).sort();
    expect(scopeIds).toEqual([arrow.id, product.id, reactant.id].sort());
  });

  it("leaves an unrelated free-floating reaction arrow out of a molecule's Copy As scope", () => {
    const withMolecule = insertNativeSingleBondMolecule(createPhase4Document("Free Arrow Exclusion"), { x: 300, y: 300 });
    const molecule = selectedMolecule(withMolecule);
    // A plain arrow-tool arrow far away: point-point anchors reference nothing in the scope.
    const freeArrow = applyReactionArrowToolAtPoint(withMolecule, { x: 700, y: 700 }, "forward");
    const moleculeSelected = {
      ...freeArrow,
      selection: { ...freeArrow.selection, objectIds: [molecule.id] }
    };

    // Point endpoints ride along but never QUALIFY an arrow for auto-include on their own —
    // otherwise every free arrow on the page would leak into every copy and inflate its bounds.
    const scopeTypes = copyAsScopeObjects(moleculeSelected).map((object) => object.type);
    expect(scopeTypes).toEqual(["molecule"]);
  });

  it("brings a reverse-pulled molecule's charge marks along when only the arrow is selected", () => {
    const methanolate = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(
      setNativeAtomElement(
        insertNativeSingleBondMolecule(createPhase4Document("Arrow Pulls Marks"), { x: 300, y: 300 }),
        "atom_002",
        "O"
      ),
      -1,
      { objectId: "mol_bond_001", kind: "atom", atomId: "atom_002", distanceToPointer: 0 }
    ));
    const withArrow = createMechanismArrowBetween(methanolate, "full-headed",
      { kind: "atom", objectId: "mol_bond_001", atomId: "atom_002" },
      { kind: "atom", objectId: "mol_bond_001", atomId: "atom_001" }
    );
    const arrow = withArrow.pages[0].objects.find((object): object is MechanismArrowObject =>
      object.type === "mechanism-arrow"
    )!;

    // Selecting ONLY the arrow pulls in its anchored molecule — and that molecule's charge mark
    // must come too, or the copy renders an alkoxide oxygen with no visible minus anywhere.
    const arrowSelected = {
      ...withArrow,
      selection: { ...withArrow.selection, objectIds: [arrow.id] }
    };
    const scopeTypes = copyAsScopeObjects(arrowSelected).map((object) => object.type).sort();
    expect(scopeTypes).toEqual(["electron-mark", "mechanism-arrow", "molecule"]);
  });

  it("fits the Copy As scoped document page to the selection", async () => {
    const twoMolecules = insertNativeSingleBondMolecule(
      insertNativeSingleBondMolecule(createPhase4Document("Copy As Fit"), { x: 300, y: 300 }),
      { x: 620, y: 500 }
    );
    const scoped = copyAsScopedDocument(twoMolecules); // second molecule is selected

    expect(scoped.pages[0].objects).toHaveLength(1);
    const [only] = scoped.pages[0].objects;
    // Translated to the padded page origin, page fitted to the object.
    expect(only.x).toBeCloseTo(16, 3);
    expect(only.y).toBeCloseTo(16, 3);
    expect(scoped.pages[0].width).toBeCloseTo(only.width + 32, 3);
    expect(scoped.pages[0].height).toBeCloseTo(only.height + 32, 3);
    // The SVG of the scoped document renders without warnings machinery blowing up.
    expect((await exportPhase4Svg(scoped, { includeWarnings: false })).contents).toContain("<svg");
  });

  it("keeps intrinsic drawn or imported charges out of the mark reconciliation", () => {
    const intrinsicAnion = applyPatches(
      setNativeAtomElement(
        insertNativeSingleBondMolecule(createPhase4Document("Intrinsic Anion"), { x: 300, y: 300 }),
        "atom_002",
        "O"
      ),
      []
    );
    const molecule = selectedMolecule(intrinsicAnion);
    const withIntrinsicCharge = applyPatches(
      intrinsicAnion,
      [{
        op: "updateObject",
        objectId: molecule.id,
        changes: {
          atoms: molecule.atoms.map((atom) =>
            atom.id === "atom_002" ? { ...atom, formalCharge: -1 } : atom
          )
        }
      }]
    );

    // No marks anywhere: reconciliation must not touch an intrinsic charge (e.g. OPSIN import).
    expect(reconcileNativeChargeMarks(withIntrinsicCharge)).toBe(withIntrinsicCharge);

    // A copied molecule that carries markCharge but lost its mark sheds the contribution.
    const orphaned = applyPatches(
      withIntrinsicCharge,
      [{
        op: "updateObject",
        objectId: molecule.id,
        changes: {
          atoms: selectedMolecule(withIntrinsicCharge).atoms.map((atom) =>
            atom.id === "atom_002" ? { ...atom, formalCharge: -2, markCharge: -1 } : atom
          )
        }
      }]
    );
    const reconciled = reconcileNativeChargeMarks(orphaned);
    const reconciledOxygen = selectedMolecule(reconciled).atoms.find((atom) => atom.id === "atom_002");

    expect(reconciledOxygen).toMatchObject({ formalCharge: -1 });
    expect(reconciledOxygen?.markCharge).toBeUndefined();
  });

  it("reconciles charge marks on every page, not just the first", () => {
    const methanolate = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(
      setNativeAtomElement(
        insertNativeSingleBondMolecule(createPhase4Document("Later-page Charge"), { x: 300, y: 300 }),
        "atom_002",
        "O"
      ),
      -1,
      { objectId: "mol_bond_001", kind: "atom", atomId: "atom_002", distanceToPointer: 0 }
    ));
    const firstPage = createPhase4Document("Later-page Charge — blank first page").pages[0];

    // Move the already-reconciled molecule + mark onto page 2, then re-run reconciliation from
    // an artificially-stale state (the mark contribution zeroed out, as if the atoms had just
    // been pasted or imported without their mark) — a real page-2 pass must still recompute it.
    const staleAtoms = methanolate.pages[0].objects.map((object) =>
      object.type === "molecule"
        ? { ...object, atoms: object.atoms.map((atom) => ({ ...atom, formalCharge: 0, markCharge: undefined })) }
        : object
    );
    const document: ChemDraftDocument = {
      ...methanolate,
      pages: [firstPage, { ...firstPage, id: "page_002", objects: staleAtoms }],
      selection: { pageId: "page_002", objectIds: [] }
    };

    const reconciled = reconcileNativeChargeMarks(document);
    expect(reconciled.pages[0]).toBe(firstPage); // untouched, no marks there
    const reconciledMolecule = reconciled.pages[1].objects.find(
      (object): object is MoleculeObject => object.type === "molecule"
    );
    const reconciledOxygen = reconciledMolecule?.atoms.find((atom) => atom.id === "atom_002");
    expect(reconciledOxygen).toMatchObject({ formalCharge: -1, markCharge: -1 });
  });

  it("accepts drawn anions whose charge explains the open valence instead of flagging them", () => {
    const benzoateArm = setNativeAtomElement(
      insertNativeSingleBondMolecule(createPhase4Document("Benzoate Oxygen"), { x: 300, y: 300 }),
      "atom_002",
      "O"
    );
    const molecule = selectedMolecule(benzoateArm);

    const neutralStates = molecule.atoms.map((atom) => nativeAtomValidationState(atom, molecule.bonds));
    expect(neutralStates.every((state) => state.valid)).toBe(true);

    const anionState = nativeAtomValidationState(
      molecule.atoms.find((atom) => atom.id === "atom_002")!,
      molecule.bonds,
      -1
    );
    expect(anionState).toMatchObject({ element: "O", valenceUsed: 1, formalCharge: -1, valid: true });

    const dianionState = nativeAtomValidationState(
      molecule.atoms.find((atom) => atom.id === "atom_002")!,
      molecule.bonds,
      -2
    );
    expect(dianionState).toMatchObject({ valid: false, expectedFormalCharge: 0 });
  });

  it("uses negative charge marks to resolve neutral tetravalent boron", () => {
    const neopentane = [-120, 120, 180].reduce(
      (current, angle) => growFromAtom(current, "atom_001", angle),
      insertNativeSingleBondMolecule(createPhase4Document("Boron Charge Resolution"), { x: 300, y: 300 })
    );
    const neutralBorate = setNativeAtomElement(neopentane, "atom_001", "B");
    const molecule = selectedMolecule(neutralBorate);
    const boron = molecule.atoms.find((atom) => atom.id === "atom_001");
    if (!boron) {
      throw new Error("Expected hypervalent boron.");
    }

    expect(nativeMoleculeInvalidAtomStates(molecule)).toMatchObject([
      { atomId: "atom_001", element: "B", valenceUsed: 4, formalCharge: 0, expectedFormalCharge: -1, valid: false }
    ]);

    const withNegativeCharge = reconcileNativeChargeMarks(applyChargeToolAtPoint(neutralBorate, -1, {
      x: boron.x,
      y: boron.y - 15
    }));
    const resolvedMolecule = withNegativeCharge.pages[0].objects.find((object): object is MoleculeObject =>
      object.id === molecule.id && object.type === "molecule"
    );
    if (!resolvedMolecule) {
      throw new Error("Expected resolved boron molecule.");
    }

    expect(resolvedMolecule.atoms.find((atom) => atom.id === "atom_001")).toMatchObject({
      formalCharge: -1,
      markCharge: -1
    });
    expect(nativeMoleculeInvalidAtomStates(resolvedMolecule)).toEqual([]);
  });

  it("builds 3-methyl-4-tert-butylheptane with correct connectivity and geometry slots", () => {
    const heptane = growHeptaneChain(
      insertNativeSingleBondMolecule(createPhase4Document("3-methyl-4-tert-butylheptane"), { x: 320, y: 420 })
    );
    const withMethyl = growFromAtom(heptane, "atom_003", 240);
    const withTertButylStem = growFromAtom(withMethyl, "atom_004", -60);
    const tertButylCenterId = selectedMolecule(withTertButylStem).atoms.at(-1)?.id;
    if (!tertButylCenterId) {
      throw new Error("Expected tert-butyl branch center.");
    }
    const finalDocument = [0, 120, 240].reduce(
      (current, angle) => growFromAtom(current, tertButylCenterId, angle),
      withTertButylStem
    );
    const molecule = selectedMolecule(finalDocument);
    const degrees = atomDegreeMap(molecule);

    expect(molecule.atoms).toHaveLength(12);
    expect(molecule.bonds).toHaveLength(11);
    expect(molecule.chemistry).toMatchObject({ formula: "C12H26", atomCount: 12, bondCount: 11 });
    expect(degrees.get("atom_003")).toBe(3);
    expect(degrees.get("atom_004")).toBe(3);
    expect(degrees.get(tertButylCenterId)).toBe(4);
    expect(Math.max(...degrees.values())).toBeLessThanOrEqual(4);
    expect(longestPathLength(molecule)).toBe(7);
    expect(molecule.structure).toBe("CCC(C)C(C(C)(C)(C))CCC");
    expectNoDuplicateAtomPositions(molecule);
  });

  it("starts a separate bond when the click is away from the selected molecule terminals", () => {
    const withBond = insertNativeSingleBondMolecule(createPhase4Document("Separate Bonds"), { x: 200, y: 220 });
    const next = applySingleBondToolAtPoint(withBond, { x: 600, y: 600 });

    expect(next.pages[0].objects).toHaveLength(2);
    expect(next.pages[0].objects.map((object) => object.id)).toEqual(["mol_bond_001", "mol_bond_002"]);
    expect(next.selection.objectIds).toEqual(["mol_bond_002"]);
  });

  it("maps native stereobond and template toolbar commands onto owned drawing behavior", () => {
    expect(nativeBondStyleForToolCommand("tool.bond")).toBe("solid");
    expect(nativeBondStyleForToolCommand("tool.wedgeBond")).toBe("wedge");
    expect(nativeBondStyleForToolCommand("tool.hashedBond")).toBe("hashed");
    expect(nativeBondStyleForToolCommand("tool.dashedBond")).toBe("dashed");
    expect(nativeBondStyleForToolCommand("tool.boldBond")).toBe("bold");
    expect(nativeTemplateForToolCommand("tool.cyclopentane")).toBe("cyclopentane");
    expect(nativeTemplateForToolCommand("tool.cyclohexane")).toBe("cyclohexane");
    expect(nativeTemplateForToolCommand("tool.benzene")).toBe("benzene");
    expect(nativeTemplateForToolCommand("tool.chairCyclohexaneA")).toBe("chairCyclohexaneA");
    expect(nativeTemplateForToolCommand("tool.chairCyclohexaneB")).toBe("chairCyclohexaneB");
  });

  it("preserves styled bond display metadata when placing and restyling native bonds", () => {
    const document = insertNativeSingleBondMolecule(
      createPhase4Document("Wedge Bond"),
      { x: 200, y: 220 },
      { bondStyle: "wedge" }
    );
    const molecule = selectedMolecule(document);

    expect(molecule.bonds[0].display?.bondStyle).toBe("wedge");
    expect(molecule.chemistry).toMatchObject({ formula: "C2H6" });

    const bond = molecule.bonds[0];
    const dashed = applyNativeBondDisplayStyleTarget(document, {
      objectId: molecule.id,
      kind: "bond",
      bondId: bond.id,
      fromAtomId: bond.fromAtomId,
      toAtomId: bond.toAtomId,
      distanceToPointer: 0
    }, "dashed");

    expect(selectedMolecule(dashed).bonds[0].display?.bondStyle).toBe("dashed");
    // C2H8 is by design for a dative dash: neither endpoint spends covalent valence, and the
    // hovered-bond status explicitly discloses that chemistry change to the user.
    expect(selectedMolecule(dashed).chemistry).toMatchObject({ formula: "C2H8" });
  });

  it("refuses to apply dative dashed display to a non-single bond", () => {
    const document = insertNativeSingleBondMolecule(
      createPhase4Document("Double Bond Dative Refusal"),
      { x: 200, y: 220 }
    );
    const bond = selectedMolecule(document).bonds[0];
    const doubleBondDocument = setNativeBondOrder(document, bond.id, "double");
    const doubleBond = selectedMolecule(doubleBondDocument).bonds[0];
    const dashed = applyNativeBondDisplayStyleTarget(doubleBondDocument, {
      objectId: selectedMolecule(doubleBondDocument).id,
      kind: "bond",
      bondId: doubleBond.id,
      fromAtomId: doubleBond.fromAtomId,
      toAtomId: doubleBond.toAtomId,
      distanceToPointer: 0
    }, "dashed");

    expect(dashed).toBe(doubleBondDocument);
  });

  it("applies styled bond metadata to freeform native bond growth", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Hashed Growth"), { x: 200, y: 220 });
    const molecule = selectedMolecule(document);
    const sourceAtom = molecule.atoms.find((atom) => atom.id === "atom_002");
    if (!sourceAtom) {
      throw new Error("Expected source atom.");
    }

    const next = applyFreeformSingleBondToolAtPoint(
      document,
      molecule.id,
      sourceAtom.id,
      { x: sourceAtom.x + nativeBondLengthPx, y: sourceAtom.y },
      { forceCustomLength: true, bondStyle: "hashed" }
    );
    const grown = selectedMolecule(next);

    expect(grown.bonds).toHaveLength(2);
    expect(grown.bonds[1].display?.bondStyle).toBe("hashed");
  });

  it("inserts native ring and chair templates as real molecule graphs", () => {
    const cyclopentane = selectedMolecule(insertNativeTemplateMolecule(
      createPhase4Document("Cyclopentane Template"),
      { x: 260, y: 260 },
      "cyclopentane"
    ));
    const cyclohexane = selectedMolecule(insertNativeTemplateMolecule(
      createPhase4Document("Cyclohexane Template"),
      { x: 260, y: 260 },
      "cyclohexane"
    ));
    const benzene = selectedMolecule(insertNativeTemplateMolecule(
      createPhase4Document("Benzene Template"),
      { x: 260, y: 260 },
      "benzene"
    ));
    const chair = selectedMolecule(insertNativeTemplateMolecule(
      createPhase4Document("Chair Template"),
      { x: 260, y: 260 },
      "chairCyclohexaneA"
    ));
    const alternateChair = selectedMolecule(insertNativeTemplateMolecule(
      createPhase4Document("Alternate Chair Template"),
      { x: 260, y: 260 },
      "chairCyclohexaneB"
    ));

    expect(cyclopentane.atoms).toHaveLength(5);
    expect(cyclopentane.bonds).toHaveLength(5);
    expect(cyclopentane.chemistry?.formula).toBe("C5H10");
    expect(cyclohexane.atoms).toHaveLength(6);
    expect(cyclohexane.bonds).toHaveLength(6);
    expect(cyclohexane.chemistry?.formula).toBe("C6H12");
    expect(benzene.atoms).toHaveLength(6);
    expect(benzene.bonds.filter((bond) => bond.order === "double")).toHaveLength(3);
    expect(benzene.chemistry?.formula).toBe("C6H6");
    expectAromaticDoubleBondsAreInternalPerimeterBonds(benzene);
    expect(chair.bonds).toHaveLength(6);
    expect(chair.chemistry?.formula).toBe("C6H12");
    expect(alternateChair.bonds).toHaveLength(6);
    expect(alternateChair.chemistry?.formula).toBe("C6H12");
    expectChairCyclohexaneSilhouette(chair);
    expectChairCyclohexaneSilhouette(alternateChair);
  });

  it("fuses benzene template bond clicks into naphthalene and anthracene graphs", () => {
    let document = insertNativeTemplateMolecule(
      createPhase4Document("Anthracene Template Stress"),
      { x: 360, y: 320 },
      "benzene"
    );
    const benzene = selectedMolecule(document);

    document = applyNativeTemplateToolAtTarget(
      document,
      moleculeBondTarget(benzene, "bond_001"),
      moleculeBondMidpoint(benzene, "bond_001"),
      "benzene"
    );
    const naphthalene = selectedMolecule(document);

    expect(document.pages[0].objects.filter((object) => object.type === "molecule")).toHaveLength(1);
    expect(naphthalene.atoms).toHaveLength(10);
    expect(naphthalene.bonds).toHaveLength(11);
    expect(naphthalene.bonds.filter((bond) => bond.order === "double")).toHaveLength(5);
    expect(naphthalene.chemistry).toMatchObject({ formula: "C10H8", atomCount: 10, bondCount: 11 });
    naphthalene.bonds.forEach((bond) => {
      expect(moleculeBondLength(naphthalene, bond.id)).toBeCloseTo(nativeBondLengthPx, 2);
    });
    // Job pk-b-02: the template benzene draws bond_001 double. Every fusion candidate is ranked,
    // and among the benzene ones the fewest drawn bonds changed wins, so the clicked double bond
    // stays double on the fusion bond (it used to be re-paired single, moving five drawn bonds).
    expect(moleculeBond(naphthalene, "bond_001").order).toBe("double");
    expectKekuleDoubleBondsInsideRings(naphthalene);
    expectNoDuplicateAtomPositions(naphthalene);

    const naphthaleneExtensionBondId = rightmostSixMemberRingPerimeterBondId(naphthalene);
    document = applyNativeTemplateToolAtTarget(
      document,
      moleculeBondTarget(naphthalene, naphthaleneExtensionBondId),
      moleculeBondMidpoint(naphthalene, naphthaleneExtensionBondId),
      "benzene"
    );
    const anthracene = selectedMolecule(document);

    expect(document.pages[0].objects.filter((object) => object.type === "molecule")).toHaveLength(1);
    expect(anthracene.atoms).toHaveLength(14);
    expect(anthracene.bonds).toHaveLength(16);
    expect(anthracene.bonds.filter((bond) => bond.order === "double")).toHaveLength(7);
    expect(anthracene.chemistry).toMatchObject({ formula: "C14H10", atomCount: 14, bondCount: 16 });
    anthracene.bonds.forEach((bond) => {
      expect(moleculeBondLength(anthracene, bond.id)).toBeCloseTo(nativeBondLengthPx, 2);
    });
    // Job pk-b-02: the extension bond keeps its drawn order (see naphthalene above).
    expect(moleculeBond(anthracene, naphthaleneExtensionBondId).order).toBe(moleculeBond(naphthalene, naphthaleneExtensionBondId).order);
    expectKekuleDoubleBondsInsideRings(anthracene);
    expectNoDuplicateAtomPositions(anthracene);

    const anthraceneExtensionBondId = rightmostSixMemberRingPerimeterBondId(anthracene);
    document = applyNativeTemplateToolAtTarget(
      document,
      moleculeBondTarget(anthracene, anthraceneExtensionBondId),
      moleculeBondMidpoint(anthracene, anthraceneExtensionBondId),
      "benzene"
    );
    const tetracene = selectedMolecule(document);

    expect(document.pages[0].objects.filter((object) => object.type === "molecule")).toHaveLength(1);
    expect(tetracene.atoms).toHaveLength(18);
    expect(tetracene.bonds).toHaveLength(21);
    expect(tetracene.bonds.filter((bond) => bond.order === "double")).toHaveLength(9);
    expect(tetracene.chemistry).toMatchObject({ formula: "C18H12", atomCount: 18, bondCount: 21 });
    expect(moleculeBond(tetracene, anthraceneExtensionBondId).order).toBe(moleculeBond(anthracene, anthraceneExtensionBondId).order);
    expectKekuleDoubleBondsInsideRings(tetracene);
    expectNoDuplicateAtomPositions(tetracene);
  });

  it("fuses benzene onto an exposed terminal worm bond instead of closing inward as a no-op", () => {
    let document = insertNativeTemplateMolecule(createPhase4Document("Benzene Worm"), { x: 400, y: 360 }, "benzene");
    const first = selectedMolecule(document);
    document = applyNativeTemplateToolAtTarget(
      document,
      moleculeBondTarget(first, "bond_001"),
      moleculeBondMidpoint(first, "bond_001"),
      "benzene"
    );
    for (let index = 0; index < 3; index += 1) {
      const molecule = selectedMolecule(document);
      const bondId = rightmostSixMemberRingPerimeterBondId(molecule);
      document = applyNativeTemplateToolAtTarget(document, moleculeBondTarget(molecule, bondId), moleculeBondMidpoint(molecule, bondId), "benzene");
    }

    const molecule = selectedMolecule(document);
    const targetBondId = "bond_022";
    const targetBond = moleculeBond(molecule, targetBondId);
    expect(atomDegree(molecule, targetBond.fromAtomId)).toBe(3);
    expect(atomDegree(molecule, targetBond.toAtomId)).toBe(2);

    const plan = planNativeTemplatePlacement(
      document,
      { point: moleculeBondMidpoint(molecule, targetBondId), target: moleculeBondTarget(molecule, targetBondId) },
      "benzene"
    );
    expect(plan?.kind).toBe("fused-closure");
    expect(plan?.addedAtomIds).toHaveLength(3);
    expect(plan?.addedBondIds.length).toBeGreaterThan(0);
    expect(nativeMoleculeInvalidAtomStates(plan!.molecule)).toEqual([]);
    // Job pk-b-02: this peri closure must leave one carbon without a double bond; it is one the
    // tool added (never a drawn carbon that had one), and the status line says so.
    const wormGaps = carbonsWithoutDoubleBond(plan!.molecule);
    expect(wormGaps).toHaveLength(1);
    expect(plan!.addedAtomIds).toContain(wormGaps[0]);
    expect(plan!.fusionWarning).toBe(periFusionWarning);

    const extended = selectedMolecule(applyNativeTemplatePlacementPlan(document, plan!));
    expect(extended.atoms.length).toBe(molecule.atoms.length + 3);
    expect(extended.bonds.length).toBeGreaterThan(molecule.bonds.length);
    expectNoDuplicateAtomPositions(extended);
  });

  it("grows benzene from a legal bay bond even when the first side candidate is degenerate", () => {
    const bondLength = nativeBondLengthPx;
    const origin = { x: 360, y: 320 };
    const targetFrom = { id: "atom_001", element: "C", x: origin.x, y: origin.y, formalCharge: 0 };
    const targetTo = { id: "atom_002", element: "C", x: origin.x + bondLength, y: origin.y, formalCharge: 0 };
    const degenerateClosure = {
      id: "atom_003",
      element: "C",
      x: origin.x + bondLength * 1.5,
      y: origin.y - bondLength * Math.sqrt(3) / 2,
      formalCharge: 0
    };
    const crowdedScaffold = [
      { id: "atom_004", element: "C", x: origin.x + bondLength * 1.5, y: origin.y + bondLength * 4, formalCharge: 0 },
      { id: "atom_005", element: "C", x: origin.x + bondLength * 2.5, y: origin.y + bondLength * 4.25, formalCharge: 0 },
      { id: "atom_006", element: "C", x: origin.x + bondLength * 0.5, y: origin.y + bondLength * 4.5, formalCharge: 0 }
    ];
    const molecule = {
      id: "mol_bay",
      type: "molecule",
      x: origin.x,
      y: origin.y,
      width: bondLength * 3,
      height: bondLength * 5,
      rotation: 0,
      style: {},
      structureFormat: "smiles",
      structure: "C",
      atoms: [targetFrom, targetTo, degenerateClosure, ...crowdedScaffold],
      bonds: [
        { id: "bond_target", fromAtomId: targetFrom.id, toAtomId: targetTo.id, order: "single" },
        { id: "bond_scaffold_1", fromAtomId: degenerateClosure.id, toAtomId: "atom_004", order: "single" },
        { id: "bond_scaffold_2", fromAtomId: degenerateClosure.id, toAtomId: "atom_005", order: "single" },
        { id: "bond_scaffold_3", fromAtomId: degenerateClosure.id, toAtomId: "atom_006", order: "single" }
      ],
      superatoms: [],
      rGroups: []
    } satisfies MoleculeObject;
    const base = createPhase4Document("Bay Bond Benzene Growth");
    const document = applyPatches(base, [
      { op: "addObject", pageId: base.pages[0].id, object: molecule },
      { op: "setSelection", pageId: base.pages[0].id, objectIds: [molecule.id] }
    ]);

    const plan = planNativeTemplatePlacement(
      document,
      { point: moleculeBondMidpoint(molecule, "bond_target"), target: moleculeBondTarget(molecule, "bond_target") },
      "benzene"
    );

    expect(plan?.kind).toBe("fuse-bond");
    expect(plan?.addedAtomIds).toHaveLength(4);
    expect(plan?.addedBondIds.length).toBeGreaterThan(0);
    expect(nativeMoleculeInvalidAtomStates(plan!.molecule)).toEqual([]);
    const addedAtoms = plan!.molecule.atoms.filter((atom) => plan!.addedAtomIds.includes(atom.id));
    const addedCentroidY = addedAtoms.reduce((sum, atom) => sum + atom.y, 0) / addedAtoms.length;
    expect(addedCentroidY).toBeGreaterThan(origin.y);
  });

  it("plans a standalone ring (no target) and applies it identically to direct insertion", () => {
    const document = createPhase4Document("Plan Standalone");
    const point = { x: 260, y: 260 };
    const plan = planNativeTemplatePlacement(document, { point }, "benzene");

    expect(plan?.kind).toBe("standalone");
    expect(plan?.objectId).toBeUndefined();
    expect(plan?.addedAtomIds).toHaveLength(6);
    expect(plan?.addedBondIds).toHaveLength(6);
    // The plan's standalone apply must match the pre-refactor insertion path exactly.
    expect(applyNativeTemplatePlacementPlan(document, plan!)).toEqual(
      insertNativeTemplateMolecule(document, point, "benzene")
    );
  });

  it("plans a bond fusion and commits exactly the previewed graph (preview == commit)", () => {
    const document = insertNativeTemplateMolecule(createPhase4Document("Plan Fuse"), { x: 360, y: 320 }, "benzene");
    const benzene = selectedMolecule(document);
    const target = moleculeBondTarget(benzene, "bond_001");
    const point = moleculeBondMidpoint(benzene, "bond_001");
    const plan = planNativeTemplatePlacement(document, { point, target }, "benzene");

    expect(plan?.kind).toBe("fuse-bond");
    expect(plan?.objectId).toBe(benzene.id);
    expect(plan?.addedAtomIds).toHaveLength(4); // benzene -> naphthalene adds four atoms
    // The committed molecule must equal the plan's molecule — the preview/commit invariant.
    const committed = selectedMolecule(applyNativeTemplatePlacementPlan(document, plan!));
    expect(committed.atoms).toEqual(plan!.molecule.atoms);
    expect(committed.bonds).toEqual(plan!.molecule.bonds);
    // And the wrapper tool path is unchanged by the refactor.
    expect(applyNativeTemplateToolAtTarget(document, target, point, "benzene"))
      .toEqual(applyNativeTemplatePlacementPlan(document, plan!));
  });

  it("plans an atom attachment (spiro) for an atom target", () => {
    const document = insertNativeTemplateMolecule(createPhase4Document("Plan Attach"), { x: 360, y: 320 }, "cyclohexane");
    const ring = selectedMolecule(document);
    const target = moleculeAtomTarget(ring, "atom_001");
    const plan = planNativeTemplatePlacement(document, { point: moleculeAtom(ring, "atom_001"), target }, "cyclohexane");

    expect(plan?.kind).toBe("attach-atom");
    expect(plan?.objectId).toBe(ring.id);
    expect(plan?.addedAtomIds).toHaveLength(5); // cyclohexane spiro shares one atom, adds five
  });

  it("attaches a spiro ring to a pseudo-atom label without inventing a valence limit", () => {
    const seed = insertNativeTemplateMolecule(createPhase4Document("Pseudo-atom spiro"), { x: 360, y: 320 }, "cyclohexane");
    const original = selectedMolecule(seed);
    const atom = original.atoms[0]!;
    const document = applyPatches(seed, [{
      op: "updateObject",
      objectId: original.id,
      changes: { ...original, atoms: original.atoms.map((candidate) =>
        candidate.id === atom.id ? { ...candidate, element: "R" } : candidate
      ) }
    }]);
    const plan = planNativeTemplatePlacement(
      document,
      { point: { x: atom.x, y: atom.y }, target: moleculeAtomTarget(original, atom.id) },
      "cyclohexane"
    );

    expect(plan?.kind).toBe("attach-atom");
    expect(plan?.fallbackReason).toBeUndefined();
  });

  it("diagnoses radical valence after allowing a spiro ring", () => {
    const seed = insertNativeTemplateMolecule(createPhase4Document("Radical spiro"), { x: 360, y: 320 }, "cyclohexane");
    const original = selectedMolecule(seed);
    const atom = original.atoms[0]!;
    const document = applyPatches(seed, [{
      op: "updateObject",
      objectId: original.id,
      changes: { ...original, atoms: original.atoms.map((candidate) =>
        candidate.id === atom.id ? { ...candidate, markRadicals: 1 } : candidate
      ) }
    }]);
    const plan = planNativeTemplatePlacement(
      document,
      { point: { x: atom.x, y: atom.y }, target: moleculeAtomTarget(original, atom.id) },
      "cyclohexane"
    );

    expect(plan).toMatchObject({ kind: "attach-atom" });
    expect(nativeMoleculeInvalidAtomStates(plan!.molecule).map(state => state.atomId)).toContain(atom.id);
  });

  it("returns no plan when an empty-canvas standalone tool path produces nothing new", () => {
    // Sanity: the standalone path always yields a plan, and the wrapper matches it.
    const document = createPhase4Document("Plan Wrapper");
    const point = { x: 300, y: 300 };
    expect(applyNativeTemplateToolAtPoint(document, point, "cyclopentane")).toEqual(
      applyNativeTemplatePlacementPlan(
        document,
        planNativeTemplatePlacement(document, { point }, "cyclopentane")!
      )
    );
  });

  it("makes an aromatic spiro with warnings instead of placing a separate ring", () => {
    const benzeneDocument = insertNativeTemplateMolecule(createPhase4Document("Spiro Benzene"), { x: 360, y: 320 }, "benzene");
    const benzene = selectedMolecule(benzeneDocument);
    const benzeneSpiro = planNativeTemplatePlacement(
      benzeneDocument,
      { point: moleculeAtom(benzene, "atom_001"), target: moleculeAtomTarget(benzene, "atom_001") },
      "benzene"
    );
    expect(benzeneSpiro).toMatchObject({ kind: "attach-atom" });
    expect(benzeneSpiro!.molecule.atoms).toHaveLength(11);
    expect(nativeMoleculeInvalidAtomStates(benzeneSpiro!.molecule).map(state => state.atomId)).toContain("atom_001");

    const cyclohexaneDocument = insertNativeTemplateMolecule(createPhase4Document("Spiro Cyclohexane"), { x: 360, y: 320 }, "cyclohexane");
    const cyclohexane = selectedMolecule(cyclohexaneDocument);
    const cyclohexaneSpiro = planNativeTemplatePlacement(
      cyclohexaneDocument,
      { point: moleculeAtom(cyclohexane, "atom_001"), target: moleculeAtomTarget(cyclohexane, "atom_001") },
      "cyclohexane"
    );
    expect(cyclohexaneSpiro?.kind).toBe("attach-atom");
    // A degree-4 sp3 spiro carbon is perfectly valid — the ghost must stay neutral.
    expect(nativeMoleculeInvalidAtomStates(cyclohexaneSpiro!.molecule)).toEqual([]);
  });

  it("fuses a ring outward even when the click lands inside the existing ring", () => {
    // Regression: clicking a hair inside the ring used to let the small click-side term flip
    // the new ring onto the SAME side as the existing one, dropping a second benzene on top
    // of the first (coincident atoms). Crowding must win so the fusion always goes outward.
    const document = insertNativeTemplateMolecule(
      createPhase4Document("Inside-Click Fusion"),
      { x: 360, y: 320 },
      "benzene"
    );
    const benzene = selectedMolecule(document);
    const centroid = {
      x: benzene.atoms.reduce((sum, atom) => sum + atom.x, 0) / benzene.atoms.length,
      y: benzene.atoms.reduce((sum, atom) => sum + atom.y, 0) / benzene.atoms.length
    };
    const midpoint = moleculeBondMidpoint(benzene, "bond_001");
    // A click pushed from the shared bond toward the ring centre — i.e. "inside" the ring.
    const insideClick = {
      x: midpoint.x + (centroid.x - midpoint.x) * 0.4,
      y: midpoint.y + (centroid.y - midpoint.y) * 0.4
    };

    const naphthalene = selectedMolecule(applyNativeTemplateToolAtTarget(
      document,
      moleculeBondTarget(benzene, "bond_001"),
      insideClick,
      "benzene"
    ));

    expect(naphthalene.atoms).toHaveLength(10);
    expect(naphthalene.bonds).toHaveLength(11);
    expect(naphthalene.chemistry).toMatchObject({ formula: "C10H8", atomCount: 10, bondCount: 11 });
    // The decisive assertion: no new atom landed on top of an existing one (no overlap).
    expectNoDuplicateAtomPositions(naphthalene);
    // And the new ring sits on the far side of the shared bond from the original centre.
    const newRingAtoms = naphthalene.atoms.filter((atom) =>
      !benzene.atoms.some((original) => original.id === atom.id)
    );
    const newCentroidY = newRingAtoms.reduce((sum, atom) => sum + atom.y, 0) / newRingAtoms.length;
    expect(Math.sign(newCentroidY - midpoint.y)).toBe(Math.sign(midpoint.y - centroid.y));
  });

  it("fuses to the clicked side of an isolated bond, where crowding can't break the tie", () => {
    // A lone bond has no other atoms, so the crowding signal is 0 and the click side is the ONLY
    // thing nativeTemplateSideForBond can use — its fallback branch. Each perpendicular click must
    // drop the new ring on its own side (the branch the outward-fusion test never reaches).
    const document = insertNativeSingleBondMolecule(createPhase4Document("Lone Bond Side"), { x: 220, y: 240 });
    const molecule = selectedMolecule(document);
    const bond = molecule.bonds[0];
    const from = moleculeAtom(molecule, bond.fromAtomId);
    const to = moleculeAtom(molecule, bond.toAtomId);
    const midpoint = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    const normal = { x: -(to.y - from.y) / length, y: (to.x - from.x) / length };

    // Signed distance of the new ring's centroid along the click normal, for a click `sign` * 8px
    // off the midpoint on that normal.
    const newRingOffsetForClick = (sign: 1 | -1): number => {
      const click = { x: midpoint.x + normal.x * 8 * sign, y: midpoint.y + normal.y * 8 * sign };
      const fused = selectedMolecule(
        applyNativeTemplateToolAtTarget(document, moleculeBondTarget(molecule, bond.id), click, "benzene")
      );
      const newAtoms = fused.atoms.filter((atom) => !molecule.atoms.some((original) => original.id === atom.id));
      const centroid = {
        x: newAtoms.reduce((sum, atom) => sum + atom.x, 0) / newAtoms.length,
        y: newAtoms.reduce((sum, atom) => sum + atom.y, 0) / newAtoms.length
      };
      return (centroid.x - midpoint.x) * normal.x + (centroid.y - midpoint.y) * normal.y;
    };

    expect(Math.sign(newRingOffsetForClick(1))).toBe(1);
    expect(Math.sign(newRingOffsetForClick(-1))).toBe(-1);
  });

  it("closes a fused ring onto an existing rim atom instead of duplicating it", () => {
    let document = insertNativeTemplateMolecule(createPhase4Document("Closure Snap"), { x: 400, y: 360 }, "benzene");
    const central = selectedMolecule(document);

    // First outer ring on a central bond — open space, so nothing snaps (plain naphthalene).
    document = applyNativeTemplateToolAtTarget(
      document,
      moleculeBondTarget(central, "bond_001"),
      moleculeBondMidpoint(central, "bond_001"),
      "benzene"
    );
    const afterFirst = selectedMolecule(document);
    expect(afterFirst.atoms).toHaveLength(10);

    // Second outer ring on the ADJACENT central bond. One of its proposed vertices lands on the
    // first outer ring's rim atom, so closure must reuse it: 6 + 4 + 3 = 13 atoms, not 14.
    const plan = planNativeTemplatePlacement(
      document,
      { point: moleculeBondMidpoint(afterFirst, "bond_002"), target: moleculeBondTarget(afterFirst, "bond_002") },
      "benzene"
    );
    expect(plan?.kind).toBe("fused-closure");
    expect(plan?.addedAtomIds).toHaveLength(3);
    // Job pk-b-02: the odd (phenalene) closure's carbon without a double bond is one this step
    // added, and the status line says so.
    const rimGaps = carbonsWithoutDoubleBond(plan!.molecule);
    expect(rimGaps).toHaveLength(1);
    expect(plan!.addedAtomIds).toContain(rimGaps[0]);
    expect(plan!.fusionWarning).toBe(periFusionWarning);

    const closed = selectedMolecule(applyNativeTemplatePlacementPlan(document, plan!));
    expect(closed.atoms).toHaveLength(13);
    expectNoDuplicateAtomPositions(closed);
    // The reused rim atom now belongs to both outer rings (degree 3), never duplicated.
    closed.atoms.forEach((atom) => expect(atomDegree(closed, atom.id)).toBeLessThanOrEqual(3));
  });

  it("builds coronene by fusing six benzene rings around a central ring", () => {
    let document = insertNativeTemplateMolecule(createPhase4Document("Coronene"), { x: 400, y: 360 }, "benzene");

    for (let bondIndex = 1; bondIndex <= 6; bondIndex += 1) {
      const central = selectedMolecule(document);
      const bondId = `bond_00${bondIndex}`;
      const plan = planNativeTemplatePlacement(
        document,
        { point: moleculeBondMidpoint(central, bondId), target: moleculeBondTarget(central, bondId) },
        "benzene"
      );
      // Job pk-b-02: steps 2 and 4 close odd (phenalene-type) systems, so one carbon must stay
      // without a double bond; it is one that step added, and the status line says so. The
      // other steps leave none and stay silent.
      const gaps = carbonsWithoutDoubleBond(plan!.molecule);
      if (bondIndex === 2 || bondIndex === 4) {
        expect(gaps, `step ${bondIndex}`).toHaveLength(1);
        expect(plan!.addedAtomIds, `step ${bondIndex}`).toContain(gaps[0]);
        expect(plan!.fusionWarning, `step ${bondIndex}`).toBe(periFusionWarning);
      } else {
        expect(gaps, `step ${bondIndex}`).toEqual([]);
        expect(plan!.fusionWarning, `step ${bondIndex}`).toBeUndefined();
      }
      document = applyNativeTemplateToolAtTarget(
        document,
        moleculeBondTarget(central, bondId),
        moleculeBondMidpoint(central, bondId),
        "benzene"
      );
    }

    const coronene = selectedMolecule(document);
    expect(document.pages[0].objects.filter((object) => object.type === "molecule")).toHaveLength(1);
    // Naive (non-merging) fusion would leave 6 + 6*4 = 30 atoms with six duplicated rim pairs;
    // closure reuses the rim atoms to give coronene's 24 carbons.
    expect(coronene.atoms).toHaveLength(24);
    expectNoDuplicateAtomPositions(coronene);
    coronene.atoms.forEach((atom) => expect(atomDegree(coronene, atom.id)).toBeLessThanOrEqual(3));

    // Every carbon must carry exactly one double bond — a valid Kekulé structure / full
    // aromaticity. The inner six carbons used to be left with none (they read as sp3) because
    // their bonds are all ring-shared; closure must still hand the inner ring its double bonds.
    const doubleBondCountByAtom = new Map<string, number>();
    coronene.bonds
      .filter((bond) => bond.order === "double")
      .forEach((bond) => {
        doubleBondCountByAtom.set(bond.fromAtomId, (doubleBondCountByAtom.get(bond.fromAtomId) ?? 0) + 1);
        doubleBondCountByAtom.set(bond.toAtomId, (doubleBondCountByAtom.get(bond.toAtomId) ?? 0) + 1);
      });
    coronene.atoms.forEach((atom) => {
      expect(doubleBondCountByAtom.get(atom.id) ?? 0, `atom ${atom.id} double-bond count`).toBe(1);
    });
    // Coronene's Kekulé needs exactly 12 double bonds across 24 carbons.
    expect(coronene.bonds.filter((bond) => bond.order === "double")).toHaveLength(12);
  });

  it.each([
    ["coronene by alternate central bonds", ["bond_001", "bond_003", "bond_005", "bond_002", "bond_004", "bond_006"]],
    ["pyrene by three central bonds", ["bond_001", "bond_003", "bond_002"]]
  ] as const)("builds %s from benzene without ever leaving a carbon without a double bond (job pk-b-02)", (_name, bondIds) => {
    let document = insertNativeTemplateMolecule(createPhase4Document("Sequence"), { x: 400, y: 360 }, "benzene");
    for (const bondId of bondIds) {
      const molecule = selectedMolecule(document);
      const plan = planNativeTemplatePlacement(
        document,
        { point: moleculeBondMidpoint(molecule, bondId), target: moleculeBondTarget(molecule, bondId) },
        "benzene"
      );
      expect(carbonsWithoutDoubleBond(plan!.molecule), bondId).toEqual([]);
      expect(plan!.fusionWarning, bondId).toBeUndefined();
      document = applyNativeTemplatePlacementPlan(document, plan!);
    }
  });

  it("fuses benzene onto saturated cyclohexane as an aromatic ring with internal double bonds", () => {
    let document = insertNativeTemplateMolecule(
      createPhase4Document("Benzene Fused Cyclohexane"),
      { x: 360, y: 320 },
      "cyclohexane"
    );
    const cyclohexane = selectedMolecule(document);

    document = applyNativeTemplateToolAtTarget(
      document,
      moleculeBondTarget(cyclohexane, "bond_001"),
      moleculeBondMidpoint(cyclohexane, "bond_001"),
      "benzene"
    );
    const fused = selectedMolecule(document);
    const benzeneRingAtomIds = ["atom_001", "atom_002", "atom_007", "atom_008", "atom_009", "atom_010"];

    expect(document.pages[0].objects.filter((object) => object.type === "molecule")).toHaveLength(1);
    expect(fused.atoms).toHaveLength(10);
    expect(fused.bonds).toHaveLength(11);
    expect(fused.bonds.filter((bond) => bond.order === "double")).toHaveLength(3);
    expect(moleculeBond(fused, "bond_001").order).toBe("single");
    expect(fused.chemistry).toMatchObject({ formula: "C10H12", atomCount: 10, bondCount: 11 });
    expectAromaticDoubleBondsAreInternalPerimeterBonds(fused);
    fused.bonds.filter((bond) => bond.order === "double").forEach((bond) => {
      expectDoubleBondInsideRing(fused, bond.id, benzeneRingAtomIds);
    });
    expectNoDuplicateAtomPositions(fused);
  });

  it("fuses cyclohexane template bond clicks and creates spiro rings from atom clicks", () => {
    let document = insertNativeTemplateMolecule(
      createPhase4Document("Cyclohexane Template Fusion"),
      { x: 360, y: 320 },
      "cyclohexane"
    );
    const cyclohexane = selectedMolecule(document);

    document = applyNativeTemplateToolAtTarget(
      document,
      moleculeBondTarget(cyclohexane, "bond_001"),
      moleculeBondMidpoint(cyclohexane, "bond_001"),
      "cyclohexane"
    );
    const fusedCyclohexane = selectedMolecule(document);

    expect(fusedCyclohexane.atoms).toHaveLength(10);
    expect(fusedCyclohexane.bonds).toHaveLength(11);
    expect(fusedCyclohexane.chemistry).toMatchObject({ formula: "C10H18", atomCount: 10, bondCount: 11 });
    expect(atomDegree(fusedCyclohexane, "atom_001")).toBe(3);
    expect(atomDegree(fusedCyclohexane, "atom_002")).toBe(3);
    expectNoDuplicateAtomPositions(fusedCyclohexane);

    const spiroDocument = applyNativeTemplateToolAtTarget(
      insertNativeTemplateMolecule(
        createPhase4Document("Cyclohexane Spiro Template"),
        { x: 360, y: 320 },
        "cyclohexane"
      ),
      moleculeAtomTarget(cyclohexane, "atom_001"),
      moleculeAtom(cyclohexane, "atom_001"),
      "cyclohexane"
    );
    const spiroCyclohexane = selectedMolecule(spiroDocument);

    expect(spiroCyclohexane.atoms).toHaveLength(11);
    expect(spiroCyclohexane.bonds).toHaveLength(12);
    expect(spiroCyclohexane.chemistry).toMatchObject({ formula: "C11H20", atomCount: 11, bondCount: 12 });
    expect(atomDegree(spiroCyclohexane, "atom_001")).toBe(4);
    expectNoDuplicateAtomPositions(spiroCyclohexane);
  });

  it("applies chair templates to bond and atom targets as chair silhouettes", () => {
    let fusedDocument = insertNativeTemplateMolecule(
      createPhase4Document("Chair Template Fusion"),
      { x: 360, y: 320 },
      "cyclohexane"
    );
    const baseCyclohexane = selectedMolecule(fusedDocument);

    fusedDocument = applyNativeTemplateToolAtTarget(
      fusedDocument,
      moleculeBondTarget(baseCyclohexane, "bond_001"),
      moleculeBondMidpoint(baseCyclohexane, "bond_001"),
      "chairCyclohexaneA"
    );
    const fusedChair = selectedMolecule(fusedDocument);

    expect(fusedChair.atoms).toHaveLength(10);
    expect(fusedChair.bonds).toHaveLength(11);
    expect(fusedChair.chemistry).toMatchObject({ formula: "C10H18", atomCount: 10, bondCount: 11 });
    expect(atomDegree(fusedChair, "atom_001")).toBe(3);
    expect(atomDegree(fusedChair, "atom_002")).toBe(3);
    expectMoleculeHasChairCyclohexaneRing(fusedChair);
    expectNoDuplicateAtomPositions(fusedChair);

    let spiroDocument = insertNativeTemplateMolecule(
      createPhase4Document("Chair Template Spiro"),
      { x: 360, y: 320 },
      "cyclohexane"
    );
    const spiroBase = selectedMolecule(spiroDocument);

    spiroDocument = applyNativeTemplateToolAtTarget(
      spiroDocument,
      moleculeAtomTarget(spiroBase, "atom_001"),
      moleculeAtom(spiroBase, "atom_001"),
      "chairCyclohexaneB"
    );
    const spiroChair = selectedMolecule(spiroDocument);

    expect(spiroChair.atoms).toHaveLength(11);
    expect(spiroChair.bonds).toHaveLength(12);
    expect(spiroChair.chemistry).toMatchObject({ formula: "C11H20", atomCount: 11, bondCount: 12 });
    expect(atomDegree(spiroChair, "atom_001")).toBe(4);
    expectMoleculeHasChairCyclohexaneRing(spiroChair);
    expectNoDuplicateAtomPositions(spiroChair);
  });

  it("stress-tests 100 mixed native drawing, transform, color, and cleanup workflows", () => {
    const baseTemplates = ["cyclohexane", "benzene", "chairCyclohexaneA", "chairCyclohexaneB"] as const;
    const fusedTemplates = ["benzene", "chairCyclohexaneA", "chairCyclohexaneB", "cyclohexane"] as const;
    const colors = ["#1d7f68", "#b3261e", "#1f5fbf", "#c75c12", "#4f5f68"] as const;

    Array.from({ length: 100 }, (_, index) => {
      let document = insertNativeTemplateMolecule(
        createPhase4Document(`Native UX Stress ${index + 1}`),
        { x: 300 + index % 5 * 12, y: 300 + index % 4 * 10 },
        baseTemplates[index % baseTemplates.length]
      );
      let molecule = selectedMolecule(document);
      const fusedBondId = molecule.bonds[index % molecule.bonds.length]?.id ?? "bond_001";

      document = applyNativeTemplateToolAtTarget(
        document,
        moleculeBondTarget(molecule, fusedBondId),
        moleculeBondMidpoint(molecule, fusedBondId),
        fusedTemplates[index % fusedTemplates.length]
      );
      molecule = selectedMolecule(document);

      const spiroAtom = molecule.atoms.find((atom) => atomDegree(molecule, atom.id) < 4);
      if (spiroAtom && index % 3 === 0) {
        const target = moleculeAtomTarget(molecule, spiroAtom.id);
        const point = moleculeAtom(molecule, spiroAtom.id);
        const templateId = fusedTemplates[(index + 1) % fusedTemplates.length];
        const plan = planNativeTemplatePlacement(document, { point, target }, templateId);
        // This fixture only exercises transformed fused systems. A rejected attachment is
        // covered directly above; selecting its standalone fallback would change its premise.
        if (plan?.kind === "attach-atom") {
          document = applyNativeTemplatePlacementPlan(document, plan);
          molecule = selectedMolecule(document);
        }
      }

      const editableBond = molecule.bonds[index % molecule.bonds.length];
      if (editableBond && index % 4 === 0) {
        document = applyNativeMoleculeBondOrderValueTarget(document, {
          objectId: molecule.id,
          kind: "bond",
          bondId: editableBond.id,
          fromAtomId: editableBond.fromAtomId,
          toAtomId: editableBond.toAtomId,
          distanceToPointer: 0
        }, index % 8 === 0 ? "double" : "single");
        molecule = selectedMolecule(document);
      }

      document = resizeNativeMoleculeObject(document, molecule.id, {
        x: 0.7 + index % 5 * 0.22,
        y: 0.65 + index % 7 * 0.16
      });
      molecule = selectedMolecule(document);
      document = rotateNativeMoleculeObjectAroundPoint(
        document,
        molecule.id,
        { x: molecule.x + molecule.width / 2, y: molecule.y + molecule.height / 2 },
        (index % 12) * 17 - 90
      );
      molecule = selectedMolecule(document);

      const fragmentBond = molecule.bonds[(index + 1) % molecule.bonds.length];
      if (fragmentBond) {
        document = rotateNativeMoleculeParts(document, {
          objectId: molecule.id,
          kind: "bond",
          bondId: fragmentBond.id
        }, (index % 9) * 11 - 44);
        document = resizeNativeMoleculeParts(document, {
          objectId: molecule.id,
          kind: "bond",
          bondId: fragmentBond.id
        }, {
          x: 0.85 + index % 4 * 0.18,
          y: 0.75 + index % 3 * 0.22
        });
        molecule = selectedMolecule(document);
      }

      const objectColor = applyToolbarColorToSelection(document, colors[index % colors.length], {
        objectIds: [molecule.id]
      });
      expect(objectColor.changed).toBe(true);
      document = objectColor.document;
      molecule = selectedMolecule(document);

      const atomId = molecule.atoms[index % molecule.atoms.length]?.id;
      const bondId = molecule.bonds[index % molecule.bonds.length]?.id;
      if (atomId && bondId) {
        const partColor = applyToolbarColorToSelection(document, colors[(index + 2) % colors.length], {
          objectIds: [],
          moleculePart: { objectId: molecule.id, kind: "parts", atomIds: [atomId], bondIds: [bondId] }
        });
        expect(partColor.changed).toBe(true);
        document = partColor.document;
        molecule = selectedMolecule(document);
      }

      if (index % 2 === 0) {
        const beforeCleanup = molecule;
        document = cleanUpSelectedNativeMolecule2d(document);
        molecule = selectedMolecule(document);
        // Every stress case fuses at least one extra ring, so these are all multi-ring systems —
        // the 2D pass deliberately preserves them as drawn (its polygon+tree layout would shear
        // them; the old length-relaxer did exactly that). Geometry must carry through unchanged;
        // the engine-backed 3D Cleanup is the full re-layout for these shapes.
        molecule.bonds.forEach((bond) => {
          expect(moleculeBondLength(molecule, bond.id), `stress case ${index + 1} bond ${bond.id}`).toBeCloseTo(
            moleculeBondLength(beforeCleanup, bond.id),
            2
          );
        });
      }

      expectUsableNativeMoleculeGraph(molecule, `stress case ${index + 1}`, {
        minimumAtomDistancePx: 0.5
      });
      return molecule;
    });
  });

  it("exports the Phase 4 subset as SVG", async () => {
    const document = insertAdapterFallbackMolecule(createPhase4Document("SVG Fixture"));
    const result = (await exportPhase4Svg(document));

    expect(result.format).toBe("svg");
    expect(result.contents).toContain('aria-label="SVG Fixture"');
    expect(result.contents).toContain('data-object-type="molecule"');
    expect(result.contents).toContain("CCO");
  });

  it("exports the Phase 4 subset as a CDXML compatibility text result", () => {
    const document = insertAdapterFallbackMolecule(createPhase4Document("CDXML Fixture"));
    const result = exportPhase4Cdxml(document);

    expect(result.format).toBe("cdxml");
    expect(result.kind).toBe("text");
    expect(result.extension).toBe("cdxml");
    expect(result.mimeType).toBe("chemical/x-cdxml");
    expect(result.contents).toContain("<CDXML");
    expect(result.contents).toContain('CreationProgram="ChemDraft"');
    expect(result.contents).toContain('Name="org.chemdraft/native-document"');
  });

  it("exports native single-bond molecules as bond geometry", async () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Bond SVG"), { x: 200, y: 220 });
    const result = (await exportPhase4Svg(document));

    expect(result.contents).toContain('data-chem-primitive="single-bond"');
    expect(result.contents).toContain('data-structure="CC"');
    expect(result.contents).toContain("<line");
    expect(result.contents).not.toContain(">CC</text>");
  });

  it("exports connected native molecule graphs as connected bond geometry", async () => {
    const document = growFromAtom(
      insertNativeSingleBondMolecule(createPhase4Document("Chain SVG"), { x: 200, y: 220 }),
      "atom_002",
      0
    );
    const result = (await exportPhase4Svg(document));

    expect(result.contents).toContain('data-chem-primitive="connected-carbon-chain"');
    expect(result.contents).toContain('data-structure="CCC"');
    expect(result.contents).toContain('data-atom-count="3"');
    expect(result.contents).toContain('data-bond-count="2"');
    expect(result.contents.match(/data-bond-id="/g)?.length).toBe(2);
    expect(result.contents.match(/stroke="#ffffff"/g)?.length ?? 0).toBe(0);
    expect(result.contents.match(/stroke="#000000"/g)?.length).toBe(2);
  });

  it("applies Phase 5 chemistry analysis to the selected molecule through a document patch", () => {
    const document = insertAdapterFallbackMolecule(createPhase4Document("Analysis Fixture"));
    const analyzed = applyAnalysisToSelectedMolecule(document, {
      input: { format: "smiles", value: "CCO" },
      validation: { valid: true, errors: [], warnings: [] },
      properties: {
        formula: "C2H6O",
        averageMass: 46.069,
        exactMass: 46.0419,
        totalCharge: 0,
        atomCount: 3,
        bondCount: 2,
        stereochemistry: []
      },
      warnings: []
    });

    expect(getSelectedMolecule(analyzed)?.chemistry).toMatchObject({
      formula: "C2H6O",
      averageMass: 46.069,
      exactMass: 46.0419,
      atomCount: 3,
      bondCount: 2,
      totalCharge: 0
    });
    expect(getSelectedMolecule(document)?.chemistry).toBeUndefined();
  });

  it("keeps native chemistry when validation analyzed dummy atoms for an unspellable label", () => {
    const ethane = insertNativeSingleBondMolecule(createPhase4Document("Placeholder Analysis"), { x: 300, y: 300 });
    // A generic placeholder has no structure for an engine to read, so its result must not stick.
    const labeled = setNativeAtomElement(ethane, "atom_002", "R");
    const chemistryBefore = selectedMolecule(labeled).chemistry;
    const analyzed = applyAnalysisToSelectedMolecule(labeled, {
      input: { format: "smiles", value: "C[*]" },
      validation: { valid: true, errors: [], warnings: [] },
      properties: {
        formula: "CH3",
        averageMass: 15.035,
        exactMass: 15.0235,
        totalCharge: 0,
        atomCount: 2,
        bondCount: 1,
        stereochemistry: []
      },
      warnings: []
    });

    expect(analyzed).toBe(labeled);
    expect(selectedMolecule(analyzed).chemistry).toEqual(chemistryBefore);
    expect(selectedMolecule(analyzed).chemistry).toMatchObject({ formula: "CH3" });

    // An abbreviation on its one bond is real structure: its stored SMILES spells the group, so
    // the engine reads the same molecule the drawing means and its result may apply.
    const trifluoroethane = setNativeAtomElement(ethane, "atom_002", "CF3");
    expect(selectedMolecule(trifluoroethane).structure).toBe("CC(F)(F)F");
    expect(selectedMolecule(trifluoroethane).chemistry).toMatchObject({ formula: "C2H3F3" });
    const engineRead = applyAnalysisToSelectedMolecule(trifluoroethane, {
      input: { format: "smiles", value: "CC(F)(F)F" },
      validation: { valid: true, errors: [], warnings: [] },
      properties: {
        formula: "C2H3F3",
        averageMass: 84.041,
        exactMass: 84.0187,
        totalCharge: 0,
        atomCount: 5,
        bondCount: 4,
        stereochemistry: []
      },
      warnings: []
    });
    expect(selectedMolecule(engineRead).chemistry).toMatchObject({ formula: "C2H3F3" });
  });

  it("identifies exactly the labels that SMILES has to replace with dummy atoms", () => {
    const ethane = insertNativeSingleBondMolecule(createPhase4Document("Unspellable Labels"), { x: 300, y: 300 });
    const withLabel = (label: string): MoleculeObject => selectedMolecule(setNativeAtomElement(ethane, "atom_002", label));

    // Spelled one-heavy-atom labels and abbreviations on their one bond are written as atoms.
    expect(nativeMoleculeUnspellableLabels(withLabel("CH3"))).toEqual([]);
    expect(nativeMoleculeUnspellableLabels(withLabel("NH2"))).toEqual([]);
    expect(nativeMoleculeUnspellableLabels(withLabel("CF3"))).toEqual([]);
    expect(nativeMoleculeUnspellableLabels(withLabel("Ph"))).toEqual([]);
    expect(nativeMoleculeUnspellableLabels(withLabel("NMe2"))).toEqual([]);
    // Placeholders, bare formulas and unrecognized text are not.
    expect(nativeMoleculeUnspellableLabels(withLabel("R"))).toEqual(["R"]);
    expect(nativeMoleculeUnspellableLabels(withLabel("CONH2"))).toEqual(["CONH2"]);
    expect(nativeMoleculeUnspellableLabels(withLabel("Ome"))).toEqual(["Ome"]);
    // Nor is an abbreviation its bonds do not fit: a lone "Ph" is an open fragment.
    const lone: MoleculeObject = { ...withLabel("Ph"), bonds: [] };
    expect(nativeMoleculeUnspellableLabels({ ...lone, atoms: lone.atoms.filter((atom) => atom.id === "atom_002") }))
      .toEqual(["Ph"]);
  });

  it("applies an editor adapter save result through a selected-object document patch", () => {
    const document = insertAdapterFallbackMolecule(createPhase4Document("Editor Fixture"));
    const selected = getSelectedMolecule(document);
    if (!selected) {
      throw new Error("Expected fixture molecule to be selected.");
    }

    const updated = applyEditorSaveResultToSelectedObject(document, {
      object: {
        ...selected,
        structureFormat: "molfile-v3000",
        structure: "updated-molfile"
      },
      warnings: []
    });

    expect(getSelectedMolecule(updated)).toMatchObject({
      id: selected.id,
      structureFormat: "molfile-v3000",
      structure: "updated-molfile"
    });
    expect(getSelectedMolecule(document)).toMatchObject({
      id: selected.id,
      structureFormat: "smiles",
      structure: "CCO"
    });
  });

  it("applies editor saves only to the selected molecule while preserving page state", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Editor Preserve"), { x: 200, y: 220 });
    const selected = getSelectedMolecule(document);
    if (!selected) {
      throw new Error("Expected fixture molecule to be selected.");
    }
    const conditionText: TextObject = {
      id: "text_001",
      type: "text",
      x: 420,
      y: 220,
      width: 160,
      height: 30,
      rotation: 0,
      style: {},
      text: "rt, 1 h",
      spans: []
    };
    const withOtherObject = applyPatches(document, [
      { op: "addObject", pageId: document.pages[0].id, object: conditionText },
      { op: "setSelection", pageId: document.pages[0].id, objectIds: [selected.id] }
    ]);

    const updated = applyEditorSaveResultWithLabelWarnings(withOtherObject, {
      object: {
        ...selected,
        structureFormat: "molfile-v3000",
        structure: "edited-molfile-v3000"
      },
      warnings: []
    }).document;

    expect(updated.pages[0].layout).toEqual(withOtherObject.pages[0].layout);
    expect(updated.pages[0].objects).toHaveLength(2);
    expect(updated.pages[0].objects[1]).toEqual(conditionText);
    expect(updated.selection).toEqual(withOtherObject.selection);
    expect(getSelectedMolecule(updated)).toMatchObject({
      id: selected.id,
      structureFormat: "molfile-v3000",
      structure: "edited-molfile-v3000"
    });
    expect(getSelectedMolecule(withOtherObject)?.structure).toBe("CC");
  });

  it("mirrors a parametric arc's sweep when it is flipped", () => {
    // Flipping mirrored arcCenter and scaled the radii but left arcStartRadians/arcSweepRadians
    // alone, so a curved pushing arrow kept curving the same way after a mirror — and for those
    // arrows the sweep direction IS the chemistry being asserted.
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Arc Flip Sweep"),
      { x: 200, y: 200 },
      "tool.art.curvedArrow90"
    );
    const objectId = inserted.selection.objectIds[0]!;
    // A click-placed arc derives its geometry from the frame; store the parametric form explicitly
    // so the angles under test are the ones actually being carried through the flip.
    const parametric = applyPatches(inserted, [{
      op: "updateObject",
      objectId,
      changes: {
        data: {
          ...graphicById(inserted, objectId).data,
          arcCenter: { x: 240, y: 230 },
          arcRadiusX: 40,
          arcRadiusY: 25,
          arcStartRadians: 0.6,
          arcSweepRadians: 1.9
        }
      }
    }]);
    const before = graphicById(parametric, objectId);
    expect(before.data.artPathKind).toBe("arc");

    const pivot = { x: before.x + before.width / 2, y: before.y + before.height / 2 };
    const flipped = graphicById(
      flipDocumentObjectsAroundPoint(parametric, [objectId], pivot, "horizontal"),
      objectId
    );

    // One axis flipped, so the traversal direction reverses.
    expect(flipped.data.arcSweepRadians).toBeCloseTo(-(before.data.arcSweepRadians ?? 0), 9);

    // Both parametric endpoints must land on the mirror of where they were. This is what catches a
    // sweep remap that traces the right curve but swaps which end is "start" — that would silently
    // move the arrowhead to the other end of the arc.
    const arcPoint = (object: typeof before, t: number): PagePoint => ({
      x: (object.data.arcCenter?.x ?? 0) + (object.data.arcRadiusX ?? 0) * Math.cos(t),
      y: (object.data.arcCenter?.y ?? 0) + (object.data.arcRadiusY ?? 0) * Math.sin(t)
    });
    const startOf = (object: typeof before): number => object.data.arcStartRadians ?? 0;
    const endOf = (object: typeof before): number => startOf(object) + (object.data.arcSweepRadians ?? 0);

    const mirroredStart = arcPoint(before, startOf(before));
    const mirroredEnd = arcPoint(before, endOf(before));
    expectPointToBeClose(arcPoint(flipped, startOf(flipped)), {
      x: 2 * pivot.x - mirroredStart.x,
      y: mirroredStart.y
    });
    expectPointToBeClose(arcPoint(flipped, endOf(flipped)), {
      x: 2 * pivot.x - mirroredEnd.x,
      y: mirroredEnd.y
    });

    // Flipping both axes is a 180-degree rotation, not a mirror: the sweep must survive intact.
    const bothAxes = graphicById(
      flipDocumentObjectsAroundPoint(
        flipDocumentObjectsAroundPoint(parametric, [objectId], pivot, "horizontal"),
        [objectId],
        pivot,
        "vertical"
      ),
      objectId
    );
    expect(bothAxes.data.arcSweepRadians).toBeCloseTo(before.data.arcSweepRadians ?? 0, 9);
  });

  it("mirrors a rotated graphic's rendered geometry when it is flipped", () => {
    // `rotation` is a render transform about the object's centre, so a true mirror is R(-theta)
    // over the mirrored interior. Graphics were carved out of that rule and kept R(theta) -- the
    // exact case this branch created by turning every arrow into a graphic -- so a 30-degree arrow
    // flipped horizontally rendered at 210 degrees instead of 150. The interior mirrored and the
    // frame moved, so the bug reads as "the arrow flipped, but at the wrong angle".
    const angle = 30;
    const placed = applyNativeArtLineToolAtPoint(
      createPhase4Document("Rotated Graphic Flip"),
      { x: 200, y: 300 },
      { x: 320, y: 300 },
      "tool.art.reactionArrow"
    );
    const objectId = placed.selection.objectIds[0]!;
    const graphic = graphicById(placed, objectId);
    const pivot = { x: graphic.x + graphic.width / 2, y: graphic.y + graphic.height / 2 };
    const rotated = rotateDocumentObjectsAroundPoint(placed, [objectId], pivot, angle);
    const before = graphicById(rotated, objectId);

    const flipped = graphicById(
      flipDocumentObjectsAroundPoint(rotated, [objectId], pivot, "horizontal"),
      objectId
    );

    // Negating is the exact rotation of the mirrored shape: 30 degrees mirrors to 330, not 30.
    expect(flipped.rotation).toBeCloseTo(330, 6);

    // The claim that matters is what the user sees: apply each object's own rotation to its
    // endpoints and the resulting world points must be mirrored about the pivot.
    const worldEnds = (object: typeof before): { start: PagePoint; end: PagePoint } => {
      const centre = { x: object.x + object.width / 2, y: object.y + object.height / 2 };
      const radians = (object.rotation * Math.PI) / 180;
      const place = (point: PagePoint): PagePoint => {
        const dx = point.x - centre.x;
        const dy = point.y - centre.y;
        return {
          x: centre.x + dx * Math.cos(radians) - dy * Math.sin(radians),
          y: centre.y + dx * Math.sin(radians) + dy * Math.cos(radians)
        };
      };
      return { start: place(object.data.lineStart!), end: place(object.data.lineEnd!) };
    };

    const beforeEnds = worldEnds(before);
    const flippedEnds = worldEnds(flipped);
    expect(flippedEnds.start.x).toBeCloseTo(2 * pivot.x - beforeEnds.start.x, 6);
    expect(flippedEnds.start.y).toBeCloseTo(beforeEnds.start.y, 6);
    expect(flippedEnds.end.x).toBeCloseTo(2 * pivot.x - beforeEnds.end.x, 6);
    expect(flippedEnds.end.y).toBeCloseTo(beforeEnds.end.y, 6);
    // The head pointed right-and-down of the tail; mirrored it must point left-and-down.
    expect(flippedEnds.end.x).toBeLessThan(flippedEnds.start.x);
  });

  it("syncs Ketcher V3000 saves into the selected molecule preview graph", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Ketcher Sync"), { x: 200, y: 220 });
    const selected = getSelectedMolecule(document);
    if (!selected) {
      throw new Error("Expected fixture molecule to be selected.");
    }

    const v3000 = [
      "-INDIGO-05312621362D",
      "",
      "  0  0  0  0  0  0  0  0  0  0  0 V3000",
      "M  V30 BEGIN CTAB",
      "M  V30 COUNTS 3 2 0 0 0",
      "M  V30 BEGIN ATOM",
      "M  V30 1 C 7.81996 -2.80117 0.0 0",
      "M  V30 2 C 8.81996 -2.80117 0.0 0",
      "M  V30 3 C 9.81996 -2.80117 0.0 0",
      "M  V30 END ATOM",
      "M  V30 BEGIN BOND",
      "M  V30 1 1 1 2",
      "M  V30 2 1 2 3",
      "M  V30 END BOND",
      "M  V30 END CTAB",
      "M  END"
    ].join("\n");

    const updated = applyEditorSaveResultWithLabelWarnings(document, {
      object: {
        ...selected,
        structureFormat: "molfile-v3000",
        structure: v3000
      },
      warnings: []
    }).document;
    const molecule = getSelectedMolecule(updated);
    const previewCenterX = selected.x + selected.width / 2;

    expect(molecule).toMatchObject({
      id: selected.id,
      structureFormat: "molfile-v3000",
      structure: v3000,
      style: { source: "ketcher-adapter" },
      bonds: [
        { id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single" },
        { id: "bond_002", fromAtomId: "atom_002", toAtomId: "atom_003", order: "single" }
      ]
    });
    // Positions to float tolerance — the diagonal seed frame makes the centering arithmetic
    // differ from this test's own by an ulp.
    const syncedAtoms = molecule?.atoms ?? [];
    expect(syncedAtoms.map((atom) => atom.id)).toEqual(["atom_001", "atom_002", "atom_003"]);
    expect(syncedAtoms.every((atom) => atom.element === "C")).toBe(true);
    [previewCenterX - nativeBondLengthPx, previewCenterX, previewCenterX + nativeBondLengthPx].forEach((expectedX, index) => {
      expect(syncedAtoms[index]?.x).toBeCloseTo(expectedX, 6);
      expect(syncedAtoms[index]?.y).toBeCloseTo(220, 6);
    });
    expect(molecule?.style.drawingPrimitive).toBeUndefined();
    expect(molecule?.chemistry).toBeUndefined();
    expect(updated.selection).toEqual(document.selection);
  });

  it("rejects editor saves when the selected object is not a molecule", () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Wrong Selection"), { x: 200, y: 220 });
    const selected = getSelectedMolecule(document);
    if (!selected) {
      throw new Error("Expected fixture molecule to be selected.");
    }
    const conditionText: TextObject = {
      id: "text_001",
      type: "text",
      x: 420,
      y: 220,
      width: 160,
      height: 30,
      rotation: 0,
      style: {},
      text: "rt, 1 h",
      spans: []
    };
    const withTextSelected = applyPatches(document, [
      { op: "addObject", pageId: document.pages[0].id, object: conditionText },
      { op: "setSelection", pageId: document.pages[0].id, objectIds: [conditionText.id] }
    ]);

    expect(() =>
      applyEditorSaveResultWithLabelWarnings(withTextSelected, {
        object: {
          ...selected,
          structureFormat: "molfile-v3000",
          structure: "edited-molfile-v3000"
        },
        warnings: []
      }).document
    ).toThrow("no molecule is selected");
    expect(withTextSelected.pages[0].objects[0]).toEqual(selected);
  });
});

function lengthPrefixedClipboardMolfile(lines: readonly string[]): string {
  return lines.map((line) => `\0${String.fromCharCode(line.length)}${line}`).join("");
}

describe("group transforms (multi-object selection)", () => {
  const moleculeAtomTotal = (document: ChemDraftDocument) =>
    document.pages[0].objects.reduce(
      (total, object) => total + (object.type === "molecule" ? object.atoms.length : 0),
      0
    );

  const twoMolecules = () => {
    const first = insertNativeSingleBondMolecule(createPhase4Document("Group"), { x: 200, y: 200 });
    const document = insertNativeSingleBondMolecule(first, { x: 360, y: 320 });
    const [m1, m2] = document.pages[0].objects;
    return { document, ids: [m1.id, m2.id], m1, m2 };
  };

  it("computes the union bounding box and center of the selection", () => {
    const { document, ids, m1, m2 } = twoMolecules();
    const bounds = selectionBounds(document.pages[0].objects, ids);
    expect(bounds).toBeDefined();
    expect(bounds!.x).toBeCloseTo(Math.min(m1.x, m2.x));
    expect(bounds!.y).toBeCloseTo(Math.min(m1.y, m2.y));
    expect(bounds!.x + bounds!.width).toBeCloseTo(Math.max(m1.x + m1.width, m2.x + m2.width));
    expect(bounds!.centerX).toBeCloseTo(bounds!.x + bounds!.width / 2);
    expect(bounds!.centerY).toBeCloseTo(bounds!.y + bounds!.height / 2);
  });

  it("moves the whole selection by one delta, preserving relative offsets and identity", () => {
    const { document, ids, m1, m2 } = twoMolecules();
    const atomsBefore = moleculeAtomTotal(document);
    const moved = moveDocumentObjects(document, ids, 40, -25);
    const n1 = moved.pages[0].objects.find((object) => object.id === m1.id)!;
    const n2 = moved.pages[0].objects.find((object) => object.id === m2.id)!;
    expect(n1.x - m1.x).toBeCloseTo(40);
    expect(n1.y - m1.y).toBeCloseTo(-25);
    expect(n2.x - m2.x).toBeCloseTo(40);
    expect(n2.y - m2.y).toBeCloseTo(-25);
    expect(n2.x - n1.x).toBeCloseTo(m2.x - m1.x); // relative layout unchanged
    expect(moleculeAtomTotal(moved)).toBe(atomsBefore);
  });

  it("creates invisible group metadata and resolves it to child objects", () => {
    const { document, ids } = twoMolecules();
    const selected = applyPatches(document, [
      { op: "setSelection", pageId: document.pages[0].id, objectIds: ids }
    ]);
    const beforeBounds = selectionBounds(selected.pages[0].objects, ids);
    if (!beforeBounds) {
      throw new Error("Expected selected group bounds.");
    }

    const grouped = groupSelectedDocumentObjects(selected);
    const group = grouped.pages[0].objects.find((object): object is GroupObject => object.type === "group");

    expect(group).toBeDefined();
    expect(group?.childObjectIds).toEqual(ids);
    expect(grouped.selection.objectIds).toEqual([group?.id]);
    expect(selectedGroupObjectIds(grouped)).toEqual([group?.id]);
    expect(resolveGroupedDocumentObjectIds(grouped.pages[0].objects, grouped.selection.objectIds)).toEqual(ids);
    expect(selectionBounds(grouped.pages[0].objects, grouped.selection.objectIds)).toEqual(beforeBounds);
  });

  it("promotes grouped child selection gestures back to the group id", () => {
    const { document, ids } = twoMolecules();
    const pageId = document.pages[0].id;
    const grouped = groupSelectedDocumentObjects(applyPatches(document, [
      { op: "setSelection", pageId, objectIds: ids }
    ]));
    const groupId = selectedGroupObjectIds(grouped)[0];
    if (!groupId) {
      throw new Error("Expected selected group.");
    }

    expect(selectDocumentObject(grouped, ids[0]).selection.objectIds).toEqual([groupId]);
    expect(selectDocumentObjects(grouped, pageId, ids).selection.objectIds).toEqual([groupId]);

    const emptySelection = selectDocumentObjects(grouped, pageId, []);
    expect(toggleDocumentObjectSelection(emptySelection, pageId, ids[0]).selection.objectIds).toEqual([groupId]);
    expect(toggleDocumentObjectSelection(grouped, pageId, ids[0]).selection.objectIds).toEqual([]);

    const directChildSelection = selectDocumentObjectWithinGroup(grouped, ids[0]);
    expect(directChildSelection.selection.objectIds).toEqual([ids[0]]);

    const movedChild = moveDocumentObjects(directChildSelection, directChildSelection.selection.objectIds, 30, 0);
    const movedFirst = movedChild.pages[0].objects.find((object) => object.id === ids[0]);
    const movedSecond = movedChild.pages[0].objects.find((object) => object.id === ids[1]);
    const originalFirst = grouped.pages[0].objects.find((object) => object.id === ids[0]);
    const originalSecond = grouped.pages[0].objects.find((object) => object.id === ids[1]);
    if (!movedFirst || !movedSecond || !originalFirst || !originalSecond) {
      throw new Error("Expected grouped child fixtures.");
    }
    expect(movedFirst.x - originalFirst.x).toBeCloseTo(30);
    expect(movedSecond.x).toBeCloseTo(originalSecond.x);
    expect(selectedGroupObjectIds(movedChild)).toEqual([]);
    expect(movedChild.pages[0].objects.find((object) => object.id === groupId)).toBeDefined();

    const cleared = selectDocumentObjects(movedChild, pageId, []);
    expect(selectDocumentObject(cleared, ids[0]).selection.objectIds).toEqual([groupId]);
  });

  it("moves and rotates selected group children through the group id", () => {
    const { document, ids, m1, m2 } = twoMolecules();
    const grouped = groupSelectedDocumentObjects(applyPatches(document, [
      { op: "setSelection", pageId: document.pages[0].id, objectIds: ids }
    ]));
    const groupId = selectedGroupObjectIds(grouped)[0];
    if (!groupId) {
      throw new Error("Expected selected group.");
    }

    const moved = moveDocumentObjects(grouped, grouped.selection.objectIds, 40, -25);
    const movedFirst = moved.pages[0].objects.find((object) => object.id === m1.id)!;
    const movedSecond = moved.pages[0].objects.find((object) => object.id === m2.id)!;
    expect(moved.selection.objectIds).toEqual([groupId]);
    expect(movedFirst.x - m1.x).toBeCloseTo(40);
    expect(movedSecond.y - m2.y).toBeCloseTo(-25);

    const beforeRotateBounds = selectionBounds(grouped.pages[0].objects, grouped.selection.objectIds);
    if (!beforeRotateBounds) {
      throw new Error("Expected grouped selection bounds.");
    }
    const expectedRotated = rotateDocumentObjectsAroundPoint(
      grouped,
      ids,
      { x: beforeRotateBounds.centerX, y: beforeRotateBounds.centerY },
      90
    );
    const rotated = rotateSelectedDocumentObjects90(grouped);
    const expectedFirst = expectedRotated.pages[0].objects.find((object) => object.id === m1.id)!;
    const expectedSecond = expectedRotated.pages[0].objects.find((object) => object.id === m2.id)!;
    const rotatedFirst = rotated.pages[0].objects.find((object) => object.id === m1.id)!;
    const rotatedSecond = rotated.pages[0].objects.find((object) => object.id === m2.id)!;
    expect(rotated.selection.objectIds).toEqual([groupId]);
    expect(rotatedFirst).toEqual(expectedFirst);
    expect(rotatedSecond).toEqual(expectedSecond);
  });

  it("ungroups selected group metadata back to its children", () => {
    const { document, ids } = twoMolecules();
    const grouped = groupSelectedDocumentObjects(applyPatches(document, [
      { op: "setSelection", pageId: document.pages[0].id, objectIds: ids }
    ]));
    const groupId = selectedGroupObjectIds(grouped)[0];
    if (!groupId) {
      throw new Error("Expected selected group.");
    }

    const ungrouped = ungroupSelectedDocumentObjects(grouped);

    expect(ungrouped.pages[0].objects.some((object) => object.id === groupId)).toBe(false);
    expect(ungrouped.selection.objectIds).toEqual(ids);
  });

  it("duplicates a selected group as a new grouped copy", () => {
    const { document, ids } = twoMolecules();
    const grouped = groupSelectedDocumentObjects(applyPatches(document, [
      { op: "setSelection", pageId: document.pages[0].id, objectIds: ids }
    ]));

    const duplicated = duplicateSelectedDocumentObjects(grouped);
    const duplicateGroupId = selectedGroupObjectIds(duplicated)[0];
    const duplicateChildIds = resolveGroupedDocumentObjectIds(duplicated.pages[0].objects, duplicated.selection.objectIds);

    expect(duplicateGroupId).toBeDefined();
    expect(duplicated.selection.objectIds).toEqual([duplicateGroupId]);
    expect(duplicateChildIds).toHaveLength(ids.length);
    expect(duplicateChildIds.some((objectId) => ids.includes(objectId))).toBe(false);
  });

  it("duplicates a group nested inside a selected group with the same nesting", () => {
    // Nested groups arrive through CDXML import; the duplicate used to flatten them to loose objects.
    const document = createPhase4Document("Nested Group Duplicate");
    const pageId = document.pages[0].id;
    const text = (id: string, x: number): TextObject => ({
      id, type: "text", x, y: 180, width: 60, height: 30, rotation: 0, style: {}, text: id, spans: []
    });
    const group = (id: string, childObjectIds: string[]): GroupObject => ({
      id, type: "group", x: 100, y: 180, width: 300, height: 30, rotation: 0, style: {}, childObjectIds
    });
    const selected = applyPatches(document, [
      ...[text("m1", 100), text("m2", 200), text("m3", 300), group("inner", ["m1", "m2"]), group("outer", ["inner", "m3"])]
        .map((object) => ({ op: "addObject" as const, pageId, object })),
      { op: "setSelection" as const, pageId, objectIds: ["outer"] }
    ]);

    const duplicated = duplicateSelectedDocumentObjects(selected);
    const objects = duplicated.pages[0].objects;
    const originals = new Set(["m1", "m2", "m3", "inner", "outer"]);
    const copies = objects.filter((object) => !originals.has(object.id));
    const groupCopies = copies.filter((object): object is GroupObject => object.type === "group");
    expect(copies).toHaveLength(5);
    expect(groupCopies).toHaveLength(2);

    const [outerCopyId] = duplicated.selection.objectIds;
    expect(duplicated.selection.objectIds).toHaveLength(1);
    const outerCopy = groupCopies.find((candidate) => candidate.id === outerCopyId)!;
    const innerCopy = groupCopies.find((candidate) => candidate.id !== outerCopyId)!;
    expect(outerCopy.childObjectIds).toHaveLength(2);
    expect(outerCopy.childObjectIds[0]).toBe(innerCopy.id);
    const textById = new Map(copies.map((object) => [object.id, object]));
    expect(innerCopy.childObjectIds.map((id) => (textById.get(id) as TextObject).text)).toEqual(["m1", "m2"]);
    expect((textById.get(outerCopy.childObjectIds[1]!) as TextObject).text).toBe("m3");
    // The originals keep their own structure.
    expect(objects.find((object) => object.id === "outer")).toMatchObject({ childObjectIds: ["inner", "m3"] });
    // Every copied leaf moved by the duplicate offset.
    expect(copies.filter((object) => object.type === "text").map((object) => object.x).sort((a, b) => a - b))
      .toEqual([124, 224, 324]);
  });

  it("deletes the ids it is given in place of the selection, sharing what it keeps", () => {
    // Cut deletes what it captured, which may no longer be the selection; handing the ids over keeps
    // the document an engine document instead of a spread the engine would copy wholesale.
    const document = createPhase4Document("Delete Given Ids");
    const pageId = document.pages[0].id;
    const text = (id: string, x: number): TextObject => ({
      id, type: "text", x, y: 180, width: 60, height: 30, rotation: 0, style: {}, text: id, spans: []
    });
    const base = applyPatches(document, [
      ...[text("a", 100), text("b", 200), text("c", 300)].map((object) => ({ op: "addObject" as const, pageId, object })),
      { op: "setSelection" as const, pageId, objectIds: ["c"] }
    ]);

    const deleted = deleteSelectedDocumentObjects(base, ["a", "b"]);
    expect(deleted.pages[0].objects.map((object) => object.id)).toEqual(["c"]);
    expect(deleted.pages[0].objects[0]).toBe(base.pages[0].objects[2]);
    expect(deleted.selection.objectIds).toEqual(["c"]);
    expect(deleteSelectedDocumentObjects(base, ["missing"])).toBe(base);
  });

  it("moves selected group children through layer order as a visible block", () => {
    const document = createPhase4Document("Group Layer Order");
    const pageId = document.pages[0].id;
    const text = (id: string, x: number): TextObject => ({
      id,
      type: "text",
      x,
      y: 180,
      width: 60,
      height: 30,
      rotation: 0,
      style: {},
      text: id,
      spans: []
    });
    const objects = [
      text("behind", 100),
      text("child_a", 180),
      text("child_b", 260),
      text("blocker", 340)
    ];
    const selected = applyPatches(document, [
      ...objects.map((object) => ({ op: "addObject" as const, pageId, object })),
      { op: "setSelection" as const, pageId, objectIds: ["child_a", "child_b"] }
    ]);
    const grouped = groupSelectedDocumentObjects(selected);
    const groupId = selectedGroupObjectIds(grouped)[0];
    if (!groupId) {
      throw new Error("Expected selected group.");
    }

    expect(selectedLayerObjectIds(grouped)).toEqual(["child_a", "child_b", groupId]);

    const forward = reorderSelectedDocumentObject(grouped, "forward");
    expect(forward.pages[0].objects.map((object) => object.id)).toEqual([
      "behind",
      "blocker",
      "child_a",
      "child_b",
      groupId
    ]);
    expect(forward.selection.objectIds).toEqual([groupId]);

    const back = reorderSelectedDocumentObject(forward, "back");
    expect(back.pages[0].objects.map((object) => object.id)).toEqual([
      "child_a",
      "child_b",
      groupId,
      "behind",
      "blocker"
    ]);
    expect(back.selection.objectIds).toEqual([groupId]);
  });

  it("moves multi-selected objects through layer order together while preserving their order", () => {
    const document = createPhase4Document("Multi Layer Order");
    const pageId = document.pages[0].id;
    const objects: TextObject[] = ["back", "left", "right", "front"].map((id, index) => ({
      id,
      type: "text",
      x: 120 + index * 72,
      y: 220,
      width: 48,
      height: 24,
      rotation: 0,
      style: {},
      text: id,
      spans: []
    }));
    const selected = applyPatches(document, [
      ...objects.map((object) => ({ op: "addObject" as const, pageId, object })),
      { op: "setSelection" as const, pageId, objectIds: ["left", "right"] }
    ]);

    const forward = reorderSelectedDocumentObject(selected, "forward");
    expect(forward.pages[0].objects.map((object) => object.id)).toEqual([
      "back",
      "front",
      "left",
      "right"
    ]);
    expect(forward.selection.objectIds).toEqual(["left", "right"]);

    const toBack = reorderSelectedDocumentObject(forward, "back");
    expect(toBack.pages[0].objects.map((object) => object.id)).toEqual([
      "left",
      "right",
      "back",
      "front"
    ]);
    expect(toBack.selection.objectIds).toEqual(["left", "right"]);
  });

  it("brings one object to front on a 2,000-object page as a single whole-page order patch", () => {
    const document = createPhase4Document("Large Layer Fixture");
    const pageId = document.pages[0].id;
    const objects = Array.from({ length: 2000 }, (_, index) => ({
      id: `text_${index}`, type: "text" as const, x: index, y: 0, width: 10, height: 10, rotation: 0, style: {}, text: "t", spans: []
    }));
    const selected = applyPatches(document, [
      ...objects.map((object) => ({ op: "addObject" as const, pageId, object })),
      { op: "setSelection" as const, pageId, objectIds: ["text_500"] }
    ]);

    const front = reorderSelectedDocumentObject(selected, "front");
    const expectedOrder = [...objects.map((object) => object.id).filter((id) => id !== "text_500"), "text_500"];
    expect(front.pages[0].objects.map((object) => object.id)).toEqual(expectedOrder);
    expect(front.selection.objectIds).toEqual(["text_500"]);
    // Every object moved, none was re-created, and the result is exactly one setObjectOrder patch's.
    expect(front.pages[0].objects[1999]).toBe(selected.pages[0].objects[500]);
    const onePatch = applyPatches(selected, [{ op: "setObjectOrder", pageId, objectIds: expectedOrder }], {
      now: front.updatedAt
    });
    expect(front).toEqual(onePatch);
  });

  it("deletes a selected group and its child objects", () => {
    const { document, ids } = twoMolecules();
    const grouped = groupSelectedDocumentObjects(applyPatches(document, [
      { op: "setSelection", pageId: document.pages[0].id, objectIds: ids }
    ]));

    const deleted = deleteSelectedDocumentObjects(grouped);

    expect(deleted.pages[0].objects.filter((object) => ids.includes(object.id))).toHaveLength(0);
    expect(selectedGroupObjectIds(deleted)).toEqual([]);
  });

  it("aligns mixed selected objects to the shared selection bounds", () => {
    const withMolecule = insertNativeSingleBondMolecule(
      createPhase4Document("Align Selection"),
      { x: 220, y: 180 }
    );
    const molecule = selectedMolecule(withMolecule);
    const withLine = insertNativeArtGraphicObject(withMolecule, { x: 420, y: 260 }, "tool.art.line");
    const lineId = withLine.selection.objectIds[0];
    if (!lineId) {
      throw new Error("Expected inserted line object to be selected.");
    }
    const withText = insertNativeTextObject(withLine, { x: 560, y: 340 }, "Align");
    const textId = withText.selection.objectIds[0];
    if (!textId) {
      throw new Error("Expected inserted text object to be selected.");
    }
    const ids = [molecule.id, lineId, textId];
    const selected = applyPatches(withText, [
      { op: "setSelection", pageId: withText.pages[0].id, objectIds: ids }
    ]);
    const bounds = selectionBounds(selected.pages[0].objects, ids);
    if (!bounds) {
      throw new Error("Expected selected object bounds.");
    }
    const selectedObjectsIn = (document: ChemDraftDocument) =>
      ids.map((id) => {
        const object = document.pages[0].objects.find((candidate) => candidate.id === id);
        if (!object) {
          throw new Error(`Expected selected object ${id}.`);
        }
        return object;
      });

    const leftAligned = alignSelectedDocumentObjects(selected, "left");
    selectedObjectsIn(leftAligned).forEach((object) => {
      expect(object.x).toBeCloseTo(bounds.x, 6);
    });

    const centerAligned = alignSelectedDocumentObjects(selected, "center");
    selectedObjectsIn(centerAligned).forEach((object) => {
      expect(object.x + object.width / 2).toBeCloseTo(bounds.centerX, 6);
    });

    const bottomAligned = alignSelectedDocumentObjects(selected, "bottom");
    selectedObjectsIn(bottomAligned).forEach((object) => {
      expect(object.y + object.height).toBeCloseTo(bounds.y + bounds.height, 6);
    });
  });

  it("distributes selected objects by centers or equal gaps while preserving the outer anchors", () => {
    const document = createPhase4Document("Distribute Selection");
    const pageId = document.pages[0].id;
    const objects: TextObject[] = [
      { id: "text_left", type: "text", x: 100, y: 180, width: 40, height: 24, rotation: 0, style: {}, text: "A", spans: [] },
      { id: "text_middle", type: "text", x: 260, y: 500, width: 20, height: 24, rotation: 0, style: {}, text: "B", spans: [] },
      { id: "text_right", type: "text", x: 520, y: 260, width: 60, height: 24, rotation: 0, style: {}, text: "C", spans: [] }
    ];
    const ids = objects.map((object) => object.id);
    const selected = applyPatches(document, [
      ...objects.map((object) => ({ op: "addObject" as const, pageId, object })),
      { op: "setSelection" as const, pageId, objectIds: ids }
    ]);
    const objectById = (current: ChemDraftDocument, id: string): TextObject => {
      const object = current.pages[0].objects.find((candidate): candidate is TextObject =>
        candidate.id === id && candidate.type === "text"
      );
      if (!object) {
        throw new Error(`Expected text object ${id}.`);
      }
      return object;
    };
    const centerX = (current: ChemDraftDocument, id: string) => {
      const object = objectById(current, id);
      return object.x + object.width / 2;
    };
    const centerY = (current: ChemDraftDocument, id: string) => {
      const object = objectById(current, id);
      return object.y + object.height / 2;
    };
    const rightEdge = (current: ChemDraftDocument, id: string) => {
      const object = objectById(current, id);
      return object.x + object.width;
    };
    const bottomEdge = (current: ChemDraftDocument, id: string) => {
      const object = objectById(current, id);
      return object.y + object.height;
    };

    const horizontal = distributeSelectedDocumentObjects(selected, "horizontal");
    expect(centerX(horizontal, "text_left")).toBeCloseTo(centerX(selected, "text_left"), 6);
    expect(centerX(horizontal, "text_right")).toBeCloseTo(centerX(selected, "text_right"), 6);
    expect(centerX(horizontal, "text_middle")).toBeCloseTo(
      (centerX(selected, "text_left") + centerX(selected, "text_right")) / 2,
      6
    );

    const vertical = distributeSelectedDocumentObjects(selected, "vertical");
    expect(centerY(vertical, "text_left")).toBeCloseTo(centerY(selected, "text_left"), 6);
    expect(centerY(vertical, "text_middle")).toBeCloseTo(centerY(selected, "text_middle"), 6);
    expect(centerY(vertical, "text_right")).toBeCloseTo(
      (centerY(selected, "text_left") + centerY(selected, "text_middle")) / 2,
      6
    );

    const horizontalGaps = distributeSelectedDocumentObjects(selected, "horizontal", "spacing");
    expect(objectById(horizontalGaps, "text_left").x).toBeCloseTo(objectById(selected, "text_left").x, 6);
    expect(rightEdge(horizontalGaps, "text_right")).toBeCloseTo(rightEdge(selected, "text_right"), 6);
    const leftToMiddleGap = objectById(horizontalGaps, "text_middle").x - rightEdge(horizontalGaps, "text_left");
    const middleToRightGap = objectById(horizontalGaps, "text_right").x - rightEdge(horizontalGaps, "text_middle");
    expect(leftToMiddleGap).toBeCloseTo(middleToRightGap, 6);

    const verticalGaps = distributeSelectedDocumentObjects(selected, "vertical", "spacing");
    expect(objectById(verticalGaps, "text_left").y).toBeCloseTo(objectById(selected, "text_left").y, 6);
    expect(bottomEdge(verticalGaps, "text_middle")).toBeCloseTo(bottomEdge(selected, "text_middle"), 6);
    const topToMiddleGap = objectById(verticalGaps, "text_right").y - bottomEdge(verticalGaps, "text_left");
    const middleToBottomGap = objectById(verticalGaps, "text_middle").y - bottomEdge(verticalGaps, "text_right");
    expect(topToMiddleGap).toBeCloseTo(middleToBottomGap, 6);
  });

  it("distributes rotated art by visible bounds instead of hidden object boxes", () => {
    const document = createPhase4Document("Visual Bounds Distribute");
    const pageId = document.pages[0].id;
    const objects: GraphicObject[] = [
      {
        id: "visual_top",
        type: "graphic",
        graphicKind: "rect",
        x: 180,
        y: 100,
        width: 76,
        height: 185,
        rotation: -6,
        style: { strokeColor: "#111111", strokeWidth: 2, fillPaint: { kind: "none" } },
        data: {}
      },
      {
        id: "visual_middle",
        type: "graphic",
        graphicKind: "ellipse",
        x: 190,
        y: 360,
        width: 72,
        height: 72,
        rotation: 0,
        style: { strokeColor: "#111111", strokeWidth: 2, fillPaint: { kind: "none" } },
        data: {}
      },
      {
        id: "visual_bottom",
        type: "graphic",
        graphicKind: "rect",
        x: 170,
        y: 650,
        width: 108,
        height: 88,
        rotation: 0,
        style: { strokeColor: "#111111", strokeWidth: 2, fillPaint: { kind: "none" } },
        data: {}
      }
    ];
    const selected = applyPatches(document, [
      ...objects.map((object) => ({ op: "addObject" as const, pageId, object })),
      { op: "setSelection" as const, pageId, objectIds: objects.map((object) => object.id) }
    ]);
    const objectById = (current: ChemDraftDocument, id: string): GraphicObject => {
      const object = current.pages[0].objects.find((candidate): candidate is GraphicObject =>
        candidate.id === id && candidate.type === "graphic"
      );
      if (!object) {
        throw new Error(`Expected graphic object ${id}.`);
      }
      return object;
    };
    const visualCenterY = (current: ChemDraftDocument, id: string) => {
      const bounds = documentObjectVisualBounds(objectById(current, id));
      return bounds.y + bounds.height / 2;
    };
    const visualGap = (current: ChemDraftDocument, upperId: string, lowerId: string) => {
      const upper = documentObjectVisualBounds(objectById(current, upperId));
      const lower = documentObjectVisualBounds(objectById(current, lowerId));
      return lower.y - (upper.y + upper.height);
    };

    const centers = distributeSelectedDocumentObjects(selected, "vertical", "centers");
    const equalGaps = distributeSelectedDocumentObjects(selected, "vertical", "spacing");

    expect(objectById(centers, "visual_middle").y).not.toBeCloseTo(objectById(equalGaps, "visual_middle").y, 3);
    expect(visualCenterY(centers, "visual_middle")).toBeCloseTo(
      (visualCenterY(selected, "visual_top") + visualCenterY(selected, "visual_bottom")) / 2,
      3
    );
    expect(visualGap(equalGaps, "visual_top", "visual_middle")).toBeCloseTo(
      visualGap(equalGaps, "visual_middle", "visual_bottom"),
      3
    );
  });

  it("duplicates selected objects as offset copies and selects the duplicates", () => {
    const withMolecule = insertNativeSingleBondMolecule(
      createPhase4Document("Duplicate Selection"),
      { x: 220, y: 180 }
    );
    const molecule = selectedMolecule(withMolecule);
    const withLine = insertNativeArtGraphicObject(withMolecule, { x: 420, y: 260 }, "tool.art.line");
    const lineId = withLine.selection.objectIds[0];
    if (!lineId) {
      throw new Error("Expected inserted line object to be selected.");
    }
    const linePoints = nativeGraphicPathEditPoints(graphicById(withLine, lineId));
    if (!linePoints) {
      throw new Error("Expected line object to expose edit points.");
    }
    const editedLine = updateNativeGraphicPathHandle(
      withLine,
      lineId,
      "end",
      { x: linePoints.end.x + 18, y: linePoints.end.y + 12 }
    );
    const selected = applyPatches(editedLine, [
      { op: "setSelection", pageId: editedLine.pages[0].id, objectIds: [molecule.id, lineId] }
    ]);
    const beforeLine = graphicById(selected, lineId);
    const beforeBounds = selectionBounds(selected.pages[0].objects, selected.selection.objectIds);
    if (!beforeBounds) {
      throw new Error("Expected selected object bounds.");
    }

    const duplicated = duplicateSelectedDocumentObjects(selected);
    const duplicateIds = duplicated.selection.objectIds;
    const duplicateObjects = duplicated.pages[0].objects.filter((object) => duplicateIds.includes(object.id));
    const duplicateMolecule = duplicateObjects.find((object): object is MoleculeObject => object.type === "molecule");
    const duplicateLine = duplicateObjects.find((object): object is GraphicObject => object.type === "graphic");
    const duplicateBounds = selectionBounds(duplicated.pages[0].objects, duplicateIds);

    expect(duplicated.pages[0].objects).toHaveLength(selected.pages[0].objects.length + 2);
    expect(duplicateIds).toHaveLength(2);
    expect(duplicateIds).not.toContain(molecule.id);
    expect(duplicateIds).not.toContain(lineId);
    expect(duplicateMolecule).toBeDefined();
    expect(duplicateLine).toBeDefined();
    expect(duplicateBounds?.centerX).toBeCloseTo(beforeBounds.centerX + 24, 6);
    expect(duplicateBounds?.centerY).toBeCloseTo(beforeBounds.centerY + 24, 6);
    expect(duplicateMolecule?.atoms[0]?.x).toBeCloseTo(molecule.atoms[0].x + 24, 6);
    expect(duplicateMolecule?.atoms[0]?.y).toBeCloseTo(molecule.atoms[0].y + 24, 6);
    expectPointToBeClose(duplicateLine?.data.lineStart, translatedPoint(beforeLine.data.lineStart!, 24, 24));
    expectPointToBeClose(duplicateLine?.data.lineEnd, translatedPoint(beforeLine.data.lineEnd!, 24, 24));
  });

  it("rotates the selected objects 90 degrees around the shared selection center", () => {
    const withLine = insertNativeArtGraphicObject(
      createPhase4Document("Rotate 90 Selection"),
      { x: 260, y: 190 },
      "tool.art.line"
    );
    const lineId = withLine.selection.objectIds[0];
    if (!lineId) {
      throw new Error("Expected inserted line object to be selected.");
    }
    const withText = insertNativeTextObject(withLine, { x: 480, y: 280 }, "90");
    const textId = withText.selection.objectIds[0];
    if (!textId) {
      throw new Error("Expected inserted text object to be selected.");
    }
    const selected = applyPatches(withText, [
      { op: "setSelection", pageId: withText.pages[0].id, objectIds: [lineId, textId] }
    ]);
    const beforeLine = graphicById(selected, lineId);
    const beforeText = selected.pages[0].objects.find((object): object is TextObject => object.id === textId && object.type === "text");
    const bounds = selectionBounds(selected.pages[0].objects, selected.selection.objectIds);
    if (!beforeText || !bounds) {
      throw new Error("Expected text object and selection bounds.");
    }
    const groupCenter = { x: bounds.centerX, y: bounds.centerY };
    const beforeLineCenter = { x: beforeLine.x + beforeLine.width / 2, y: beforeLine.y + beforeLine.height / 2 };
    const beforeTextCenter = { x: beforeText.x + beforeText.width / 2, y: beforeText.y + beforeText.height / 2 };

    const rotated = rotateSelectedDocumentObjects90(selected);
    const rotatedLine = graphicById(rotated, lineId);
    const rotatedText = rotated.pages[0].objects.find((object): object is TextObject => object.id === textId && object.type === "text");

    expect(rotated.selection.objectIds).toEqual([lineId, textId]);
    expect(rotatedLine.rotation).toBeCloseTo(90, 6);
    expect(rotatedText?.rotation).toBeCloseTo(90, 6);
    expectPointToBeClose(
      { x: rotatedLine.x + rotatedLine.width / 2, y: rotatedLine.y + rotatedLine.height / 2 },
      rotatedPointAround(beforeLineCenter, groupCenter, 90)
    );
    expectPointToBeClose(
      rotatedText ? { x: rotatedText.x + rotatedText.width / 2, y: rotatedText.y + rotatedText.height / 2 } : undefined,
      rotatedPointAround(beforeTextCenter, groupCenter, 90)
    );
  });

  it("group-moves edited line graphic path geometry with the object", () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Group Move Edited Line"),
      { x: 220, y: 180 },
      "tool.art.line"
    );
    const objectId = inserted.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted line art object to be selected.");
    }
    const points = nativeGraphicPathEditPoints(graphicById(inserted, objectId));
    if (!points) {
      throw new Error("Expected line art object to expose path edit points.");
    }
    const edited = updateNativeGraphicPathHandle(
      inserted,
      objectId,
      "end",
      { x: points.end.x + 44, y: points.end.y + 18 }
    );
    const withText = insertNativeTextObject(edited, { x: 420, y: 260 }, "Group");
    const textId = withText.selection.objectIds[0];
    if (!textId) {
      throw new Error("Expected inserted text object to be selected.");
    }
    const editedGraphic = graphicById(withText, objectId);
    const text = withText.pages[0].objects.find((object) => object.id === textId);
    if (!text) {
      throw new Error("Expected text object.");
    }
    const dx = 34;
    const dy = -21;

    const moved = moveDocumentObjects(withText, [objectId, textId], dx, dy);
    const movedGraphic = graphicById(moved, objectId);
    const movedText = moved.pages[0].objects.find((object) => object.id === textId);

    expect(movedGraphic.x).toBeCloseTo(editedGraphic.x + dx, 6);
    expect(movedGraphic.y).toBeCloseTo(editedGraphic.y + dy, 6);
    expect(movedGraphic.data.lineStart).toEqual(translatedPoint(editedGraphic.data.lineStart!, dx, dy));
    expect(movedGraphic.data.lineEnd).toEqual(translatedPoint(editedGraphic.data.lineEnd!, dx, dy));
    expect(movedText?.x).toBeCloseTo(text.x + dx, 6);
    expect(movedText?.y).toBeCloseTo(text.y + dy, 6);
  });

  it("group-moves semantic arc center with the object", () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Group Move Semantic Arc"),
      { x: 220, y: 180 },
      "tool.art.arc270"
    );
    const objectId = inserted.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted arc art object to be selected.");
    }
    const points = nativeGraphicPathEditPoints(graphicById(inserted, objectId));
    if (!points) {
      throw new Error("Expected arc art object to expose path edit points.");
    }
    const edited = updateNativeGraphicPathHandle(inserted, objectId, "end", points.start);
    const withText = insertNativeTextObject(edited, { x: 420, y: 260 }, "Arc group");
    const textId = withText.selection.objectIds[0];
    if (!textId) {
      throw new Error("Expected inserted text object to be selected.");
    }
    const editedGraphic = graphicById(withText, objectId);
    const dx = -26;
    const dy = 33;

    const moved = moveDocumentObjects(withText, [objectId, textId], dx, dy);
    const movedGraphic = graphicById(moved, objectId);

    expect(editedGraphic.data.arcCenter).toBeDefined();
    expect(movedGraphic.data.arcCenter).toEqual(translatedPoint(editedGraphic.data.arcCenter!, dx, dy));
    expect(movedGraphic.data.pathControlPoint).toBeUndefined();
  });

  it("group-resizes edited graphic path geometry with the selection frame", () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Group Resize Edited Line"),
      { x: 220, y: 180 },
      "tool.art.line"
    );
    const objectId = inserted.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted line art object to be selected.");
    }
    const points = nativeGraphicPathEditPoints(graphicById(inserted, objectId));
    if (!points) {
      throw new Error("Expected line art object to expose path edit points.");
    }
    const bent = updateNativeGraphicPathHandle(
      inserted,
      objectId,
      "middle",
      { x: points.middle.x + 8, y: points.middle.y - 38 }
    );
    const withText = insertNativeTextObject(bent, { x: 420, y: 260 }, "Group");
    const textId = withText.selection.objectIds[0];
    if (!textId) {
      throw new Error("Expected inserted text object to be selected.");
    }
    const bentGraphic = graphicById(withText, objectId);
    const beforePoints = nativeGraphicPathEditPoints(bentGraphic);
    const bounds = selectionBounds(withText.pages[0].objects, [objectId, textId]);
    if (!bounds || !beforePoints) {
      throw new Error("Expected group bounds and quadratic edit points.");
    }
    const scaleX = 1.3;
    const scaleY = 0.65;
    const groupCenter = { x: bounds.centerX, y: bounds.centerY };
    const oldCenter = {
      x: bentGraphic.x + bentGraphic.width / 2,
      y: bentGraphic.y + bentGraphic.height / 2
    };

    const scaled = scaleDocumentObjectsAroundPoint(withText, [objectId, textId], groupCenter, scaleX, scaleY);
    const scaledGraphic = graphicById(scaled, objectId);
    const scaledPoints = nativeGraphicPathEditPoints(scaledGraphic);
    const newCenter = {
      x: scaledGraphic.x + scaledGraphic.width / 2,
      y: scaledGraphic.y + scaledGraphic.height / 2
    };

    expect(scaledGraphic.width).toBeCloseTo(bentGraphic.width * scaleX, 6);
    expect(scaledGraphic.height).toBeCloseTo(bentGraphic.height * scaleY, 6);
    expectPointToBeClose(scaledGraphic.data.lineStart, scaledPoint(bentGraphic.data.lineStart!, oldCenter, newCenter, scaleX, scaleY));
    expectPointToBeClose(scaledGraphic.data.lineEnd, scaledPoint(bentGraphic.data.lineEnd!, oldCenter, newCenter, scaleX, scaleY));
    expectPointToBeClose(scaledGraphic.data.pathControlPoint, scaledPoint(bentGraphic.data.pathControlPoint!, oldCenter, newCenter, scaleX, scaleY));
    expectPointToBeClose(scaledPoints?.start, scaledPoint(beforePoints.start, oldCenter, newCenter, scaleX, scaleY));
    expectPointToBeClose(scaledPoints?.middle, scaledPoint(beforePoints.middle, oldCenter, newCenter, scaleX, scaleY));
    expectPointToBeClose(scaledPoints?.end, scaledPoint(beforePoints.end, oldCenter, newCenter, scaleX, scaleY));
  });

  it("group-flips edited graphic path geometry with positive frame dimensions", () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Group Flip Edited Line"),
      { x: 220, y: 180 },
      "tool.art.line"
    );
    const objectId = inserted.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted line art object to be selected.");
    }
    const points = nativeGraphicPathEditPoints(graphicById(inserted, objectId));
    if (!points) {
      throw new Error("Expected line art object to expose path edit points.");
    }
    const bent = updateNativeGraphicPathHandle(
      inserted,
      objectId,
      "middle",
      { x: points.middle.x + 8, y: points.middle.y - 38 }
    );
    const withText = insertNativeTextObject(bent, { x: 420, y: 260 }, "Group");
    const textId = withText.selection.objectIds[0];
    if (!textId) {
      throw new Error("Expected inserted text object to be selected.");
    }
    const bentGraphic = graphicById(withText, objectId);
    const beforePoints = nativeGraphicPathEditPoints(bentGraphic);
    const bounds = selectionBounds(withText.pages[0].objects, [objectId, textId]);
    if (!bounds || !beforePoints) {
      throw new Error("Expected group bounds and quadratic edit points.");
    }
    const groupCenter = { x: bounds.centerX, y: bounds.centerY };
    const oldCenter = {
      x: bentGraphic.x + bentGraphic.width / 2,
      y: bentGraphic.y + bentGraphic.height / 2
    };

    const flipped = flipDocumentObjectsAroundPoint(withText, [objectId, textId], groupCenter, "horizontal");
    const flippedGraphic = graphicById(flipped, objectId);
    const flippedPoints = nativeGraphicPathEditPoints(flippedGraphic);
    const newCenter = {
      x: flippedGraphic.x + flippedGraphic.width / 2,
      y: flippedGraphic.y + flippedGraphic.height / 2
    };

    expectPointToBeClose(newCenter, { x: groupCenter.x - (oldCenter.x - groupCenter.x), y: oldCenter.y });
    expect(flippedGraphic.width).toBeCloseTo(bentGraphic.width, 6);
    expect(flippedGraphic.height).toBeCloseTo(bentGraphic.height, 6);
    expect(flippedGraphic.rotation).toBeCloseTo(bentGraphic.rotation, 6);
    expectPointToBeClose(flippedGraphic.data.lineStart, scaledPoint(bentGraphic.data.lineStart!, oldCenter, newCenter, -1, 1));
    expectPointToBeClose(flippedGraphic.data.lineEnd, scaledPoint(bentGraphic.data.lineEnd!, oldCenter, newCenter, -1, 1));
    expectPointToBeClose(flippedGraphic.data.pathControlPoint, scaledPoint(bentGraphic.data.pathControlPoint!, oldCenter, newCenter, -1, 1));
    expectPointToBeClose(flippedPoints?.start, scaledPoint(beforePoints.start, oldCenter, newCenter, -1, 1));
    expectPointToBeClose(flippedPoints?.middle, scaledPoint(beforePoints.middle, oldCenter, newCenter, -1, 1));
    expectPointToBeClose(flippedPoints?.end, scaledPoint(beforePoints.end, oldCenter, newCenter, -1, 1));
  });

  it("flips semantic arc radii without negative values", () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Flip Semantic Arc"),
      { x: 220, y: 180 },
      "tool.art.arc270"
    );
    const objectId = inserted.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted arc art object to be selected.");
    }
    const points = nativeGraphicPathEditPoints(graphicById(inserted, objectId));
    if (!points) {
      throw new Error("Expected arc art object to expose path edit points.");
    }
    const edited = updateNativeGraphicPathHandle(inserted, objectId, "end", points.start);
    const editedGraphic = graphicById(edited, objectId);
    const oldCenter = {
      x: editedGraphic.x + editedGraphic.width / 2,
      y: editedGraphic.y + editedGraphic.height / 2
    };

    const flipped = flipDocumentObjectsAroundPoint(edited, [objectId], oldCenter, "horizontal");
    const flippedGraphic = graphicById(flipped, objectId);
    const newCenter = {
      x: flippedGraphic.x + flippedGraphic.width / 2,
      y: flippedGraphic.y + flippedGraphic.height / 2
    };

    expect(editedGraphic.data.arcCenter).toBeDefined();
    expect(flippedGraphic.data.artPathKind).toBe("arc");
    expect(flippedGraphic.data.arcRadiusX).toBeCloseTo(editedGraphic.data.arcRadiusX ?? 0, 6);
    expect(flippedGraphic.data.arcRadiusY).toBeCloseTo(editedGraphic.data.arcRadiusY ?? 0, 6);
    expect(flippedGraphic.data.arcRadiusX).toBeGreaterThan(0);
    expect(flippedGraphic.data.arcRadiusY).toBeGreaterThan(0);
    expectPointToBeClose(flippedGraphic.data.arcCenter, scaledPoint(editedGraphic.data.arcCenter!, oldCenter, newCenter, -1, 1));
  });

  it("group-rotates edited graphic path geometry by moving explicit data with the object center only", () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Group Rotate Edited Line"),
      { x: 220, y: 180 },
      "tool.art.line"
    );
    const objectId = inserted.selection.objectIds[0];
    if (!objectId) {
      throw new Error("Expected inserted line art object to be selected.");
    }
    const points = nativeGraphicPathEditPoints(graphicById(inserted, objectId));
    if (!points) {
      throw new Error("Expected line art object to expose path edit points.");
    }
    const bent = updateNativeGraphicPathHandle(
      inserted,
      objectId,
      "middle",
      { x: points.middle.x + 12, y: points.middle.y - 36 }
    );
    const withText = insertNativeTextObject(bent, { x: 420, y: 260 }, "Group");
    const textId = withText.selection.objectIds[0];
    if (!textId) {
      throw new Error("Expected inserted text object to be selected.");
    }
    const bentGraphic = graphicById(withText, objectId);
    const beforePoints = nativeGraphicPathEditPoints(bentGraphic);
    const bounds = selectionBounds(withText.pages[0].objects, [objectId, textId]);
    if (!bounds || !beforePoints) {
      throw new Error("Expected group bounds and quadratic edit points.");
    }
    const groupCenter = { x: bounds.centerX, y: bounds.centerY };
    const oldCenter = {
      x: bentGraphic.x + bentGraphic.width / 2,
      y: bentGraphic.y + bentGraphic.height / 2
    };
    const oldStartVector = {
      x: bentGraphic.data.lineStart!.x - oldCenter.x,
      y: bentGraphic.data.lineStart!.y - oldCenter.y
    };
    const oldControlVector = {
      x: bentGraphic.data.pathControlPoint!.x - oldCenter.x,
      y: bentGraphic.data.pathControlPoint!.y - oldCenter.y
    };

    const rotated = rotateDocumentObjectsAroundPoint(withText, [objectId, textId], groupCenter, 90);
    const rotatedGraphic = graphicById(rotated, objectId);
    const rotatedPoints = nativeGraphicPathEditPoints(rotatedGraphic);
    const newCenter = {
      x: rotatedGraphic.x + rotatedGraphic.width / 2,
      y: rotatedGraphic.y + rotatedGraphic.height / 2
    };
    const expectedCenter = rotatedPointAround(oldCenter, groupCenter, 90);
    const expectedStart = translatedPoint(bentGraphic.data.lineStart!, newCenter.x - oldCenter.x, newCenter.y - oldCenter.y);
    const expectedEnd = translatedPoint(bentGraphic.data.lineEnd!, newCenter.x - oldCenter.x, newCenter.y - oldCenter.y);
    const expectedControl = translatedPoint(
      bentGraphic.data.pathControlPoint!,
      newCenter.x - oldCenter.x,
      newCenter.y - oldCenter.y
    );

    expectPointToBeClose(newCenter, expectedCenter);
    expect(rotatedGraphic.rotation).toBeCloseTo(90, 6);
    expect(rotatedGraphic.width).toBeCloseTo(bentGraphic.width, 6);
    expect(rotatedGraphic.height).toBeCloseTo(bentGraphic.height, 6);
    expectPointToBeClose(rotatedGraphic.data.lineStart, expectedStart);
    expectPointToBeClose(rotatedGraphic.data.lineEnd, expectedEnd);
    expectPointToBeClose(rotatedGraphic.data.pathControlPoint, expectedControl);
    expectPointToBeClose(rotatedPoints?.start, expectedStart);
    expectPointToBeClose(rotatedPoints?.middle, expectedControl);
    expectPointToBeClose(rotatedPoints?.end, expectedEnd);
    expect((rotatedGraphic.data.lineStart?.x ?? 0) - newCenter.x).toBeCloseTo(oldStartVector.x, 6);
    expect((rotatedGraphic.data.lineStart?.y ?? 0) - newCenter.y).toBeCloseTo(oldStartVector.y, 6);
    expect((rotatedGraphic.data.pathControlPoint?.x ?? 0) - newCenter.x).toBeCloseTo(oldControlVector.x, 6);
    expect((rotatedGraphic.data.pathControlPoint?.y ?? 0) - newCenter.y).toBeCloseTo(oldControlVector.y, 6);
  });

  it("rotates the selection 180° about the group center: members reverse and move, identity preserved", () => {
    const { document, ids, m1 } = twoMolecules();
    const mol1 = m1 as MoleculeObject;
    const [a0, a1] = mol1.atoms;
    const beforeVector = { x: a1.x - a0.x, y: a1.y - a0.y };
    const beforeObjCenter = { x: m1.x + m1.width / 2, y: m1.y + m1.height / 2 };
    const bounds = selectionBounds(document.pages[0].objects, ids)!;
    const atomsBefore = moleculeAtomTotal(document);

    const rotated = rotateDocumentObjectsAroundPoint(document, ids, { x: bounds.centerX, y: bounds.centerY }, 180);
    const obj1 = rotated.pages[0].objects.find((object) => object.id === m1.id) as MoleculeObject;
    const r0 = obj1.atoms.find((atom) => atom.id === a0.id)!;
    const r1 = obj1.atoms.find((atom) => atom.id === a1.id)!;

    // 180° rigid rotation reverses every internal vector (frame-independent).
    expect(r1.x - r0.x).toBeCloseTo(-beforeVector.x, 1);
    expect(r1.y - r0.y).toBeCloseTo(-beforeVector.y, 1);
    // Rotating about the GROUP center (not each molecule's own) moves the member.
    const afterObjCenter = { x: obj1.x + obj1.width / 2, y: obj1.y + obj1.height / 2 };
    expect(Math.hypot(afterObjCenter.x - beforeObjCenter.x, afterObjCenter.y - beforeObjCenter.y)).toBeGreaterThan(20);
    expect(moleculeAtomTotal(rotated)).toBe(atomsBefore);
  });

  it("keeps group molecule rotation separate from later single-molecule rotation", () => {
    const { document, ids, m1 } = twoMolecules();
    const molecule = m1 as MoleculeObject;
    const groupBounds = selectionBounds(document.pages[0].objects, ids)!;
    const groupRotated = rotateDocumentObjectsAroundPoint(
      document,
      ids,
      { x: groupBounds.centerX, y: groupBounds.centerY },
      90
    );
    const groupRotatedMolecule = moleculeById(groupRotated, molecule.id);
    const singleCenterBefore = nativeMoleculeCenter(groupRotatedMolecule);

    expect(nativeMoleculeTransformState(groupRotatedMolecule).rotationDegrees).toBe(0);

    const singleRotated = rotateDocumentObject(groupRotated, molecule.id, 45);
    const singleRotatedMolecule = moleculeById(singleRotated, molecule.id);
    const singleCenterAfter = nativeMoleculeCenter(singleRotatedMolecule);

    expect(nativeMoleculeTransformState(singleRotatedMolecule).rotationDegrees).toBe(45);
    expect(singleCenterAfter.x).toBeCloseTo(singleCenterBefore.x, 3);
    expect(singleCenterAfter.y).toBeCloseTo(singleCenterBefore.y, 3);
    expect(moleculeAtomTotal(singleRotated)).toBe(moleculeAtomTotal(document));
  });

  it("scales the selection about the group center: internal vectors double, union grows, identity preserved", () => {
    const { document, ids, m1 } = twoMolecules();
    const mol1 = m1 as MoleculeObject;
    const [a0, a1] = mol1.atoms;
    const beforeVector = { x: a1.x - a0.x, y: a1.y - a0.y };
    const before = selectionBounds(document.pages[0].objects, ids)!;
    const atomsBefore = moleculeAtomTotal(document);

    const scaled = scaleDocumentObjectsAroundPoint(document, ids, { x: before.centerX, y: before.centerY }, 2, 2);
    const obj1 = scaled.pages[0].objects.find((object) => object.id === m1.id) as MoleculeObject;
    const s0 = obj1.atoms.find((atom) => atom.id === a0.id)!;
    const s1 = obj1.atoms.find((atom) => atom.id === a1.id)!;

    // Scale by 2 doubles every internal vector (frame-independent).
    expect(s1.x - s0.x).toBeCloseTo(2 * beforeVector.x, 1);
    expect(s1.y - s0.y).toBeCloseTo(2 * beforeVector.y, 1);
    const after = selectionBounds(scaled.pages[0].objects, ids)!;
    expect(after.width).toBeGreaterThan(before.width * 1.5);
    expect(after.height).toBeGreaterThan(before.height * 1.5);
    expect(moleculeAtomTotal(scaled)).toBe(atomsBefore);
  });

  it("flips selected molecules about the group center while preserving identity", () => {
    const { document, ids, m1 } = twoMolecules();
    const mol1 = m1 as MoleculeObject;
    const [a0, a1] = mol1.atoms;
    const beforeVector = { x: a1.x - a0.x, y: a1.y - a0.y };
    const bounds = selectionBounds(document.pages[0].objects, ids)!;
    const atomsBefore = moleculeAtomTotal(document);

    const flipped = flipDocumentObjectsAroundPoint(document, ids, { x: bounds.centerX, y: bounds.centerY }, "horizontal");
    const obj1 = flipped.pages[0].objects.find((object) => object.id === m1.id) as MoleculeObject;
    const f0 = obj1.atoms.find((atom) => atom.id === a0.id)!;
    const f1 = obj1.atoms.find((atom) => atom.id === a1.id)!;

    expectPointToBeClose(f0, { x: bounds.centerX - (a0.x - bounds.centerX), y: a0.y }, 1);
    expectPointToBeClose(f1, { x: bounds.centerX - (a1.x - bounds.centerX), y: a1.y }, 1);
    expect(f1.x - f0.x).toBeCloseTo(-beforeVector.x, 1);
    expect(f1.y - f0.y).toBeCloseTo(beforeVector.y, 1);
    expect(moleculeAtomTotal(flipped)).toBe(atomsBefore);
  });
});

describe("PR #7 review regression fixes", () => {
  it("rejects a clipboard selection payload whose object is missing type-specific fields (#4)", () => {
    const malformed = JSON.stringify({
      kind: "chemdraft-selection",
      version: 1,
      // base fields present, but a reaction-arrow without the required start/end anchors
      objects: [{ id: "arrow_bad", type: "reaction-arrow", x: 10, y: 10, width: 40, height: 10, rotation: 0, style: {} }],
      selectionIds: ["arrow_bad"],
      bounds: { x: 10, y: 10, width: 40, height: 10, centerX: 30, centerY: 15 }
    });
    expect(parseSelectionClipboardPayload(malformed)).toBeUndefined();
  });

  it("offsets reaction-arrow point anchors when pasting so the arrow keeps its shape (#5)", () => {
    const base = createPhase4Document("Arrow Paste");
    const pageId = base.pages[0].id;
    const arrow = {
      id: "arrow_1",
      type: "reaction-arrow" as const,
      arrowKind: "forward" as const,
      x: 100,
      y: 100,
      width: 80,
      height: 20,
      rotation: 0,
      style: {},
      start: { kind: "point" as const, point: { x: 100, y: 110 } },
      end: { kind: "point" as const, point: { x: 180, y: 110 } },
      labels: []
    };
    const withArrow = applyPatches(base, [
      { op: "addObject", pageId, object: arrow },
      { op: "setSelection", pageId, objectIds: ["arrow_1"] }
    ]);
    const payload = createSelectionClipboardPayload(withArrow);
    if (!payload) {
      throw new Error("Expected arrow clipboard payload.");
    }

    const pasted = pasteSelectionClipboardPayload(withArrow, payload, {
      x: payload.bounds.centerX + 100,
      y: payload.bounds.centerY + 100
    });
    const pastedArrow = pasted.pages[0].objects.find(
      (object): object is Extract<DocumentObject, { type: "reaction-arrow" }> =>
        object.type === "reaction-arrow" && object.id !== "arrow_1"
    );
    if (!pastedArrow) {
      throw new Error("Expected a pasted reaction arrow.");
    }
    // The frame and both point anchors shift by the same delta, so each anchor keeps its original
    // offset from the frame (the renderer positions anchors relative to x/y).
    expect(pastedArrow.start.point?.x).toBeCloseTo(arrow.start.point.x + (pastedArrow.x - arrow.x), 6);
    expect(pastedArrow.start.point?.y).toBeCloseTo(arrow.start.point.y + (pastedArrow.y - arrow.y), 6);
    expect((pastedArrow.start.point?.x ?? 0) - pastedArrow.x).toBeCloseTo(arrow.start.point.x - arrow.x, 6);
    expect((pastedArrow.end.point?.x ?? 0) - pastedArrow.x).toBeCloseTo(arrow.end.point.x - arrow.x, 6);
  });

  it("deletes selected objects that live on a later page (#7)", () => {
    const base = createPhase4Document("Multi Page Delete");
    const firstPage = base.pages[0];
    const graphic = {
      id: "rect_p2",
      type: "graphic" as const,
      graphicKind: "rect" as const,
      x: 50,
      y: 50,
      width: 40,
      height: 30,
      rotation: 0,
      style: {},
      data: {}
    };
    const twoPage = {
      ...base,
      pages: [firstPage, { ...firstPage, id: "page_002", objects: [graphic] }],
      selection: { ...base.selection, pageId: "page_002", objectIds: ["rect_p2"] }
    };

    const deleted = deleteSelectedDocumentObjects(twoPage);
    expect(deleted.pages[1].objects.find((object) => object.id === "rect_p2")).toBeUndefined();
  });

  it("aligns a selected group as one unit, preserving its internal layout (#15)", () => {
    let document = insertNativeArtGraphicObject(createPhase4Document("Group Align"), { x: 120, y: 120 }, "tool.art.rect");
    document = insertNativeArtGraphicObject(document, { x: 180, y: 160 }, "tool.art.circle");
    const pageId = document.pages[0].id;
    const artIds = document.pages[0].objects.filter((object) => object.type === "graphic").map((object) => object.id);
    const grouped = groupSelectedDocumentObjects(applyPatches(document, [{ op: "setSelection", pageId, objectIds: artIds }]));
    const groupId = grouped.selection.objectIds[0];
    const childXById = (current: ChemDraftDocument) =>
      new Map(artIds.map((id) => [id, current.pages[0].objects.find((object) => object.id === id)?.x ?? 0]));
    const relativeBefore = (() => {
      const positions = childXById(grouped);
      return (positions.get(artIds[1]) ?? 0) - (positions.get(artIds[0]) ?? 0);
    })();

    const withFar = insertNativeArtGraphicObject(grouped, { x: 520, y: 320 }, "tool.art.line");
    const farId = withFar.selection.objectIds[0];
    const selected = applyPatches(withFar, [{ op: "setSelection", pageId, objectIds: [groupId, farId] }]);

    const aligned = alignSelectedDocumentObjects(selected, "left");
    const positionsAfter = childXById(aligned);
    const relativeAfter = (positionsAfter.get(artIds[1]) ?? 0) - (positionsAfter.get(artIds[0]) ?? 0);
    // The group moved as a whole: its children kept their relative spacing instead of collapsing to
    // a single x (which is what aligning the expanded children individually would do).
    expect(relativeAfter).toBeCloseTo(relativeBefore, 6);
  });

  it("applies toolbar color to a group's children, not the invisible group wrapper (#16)", () => {
    let document = insertNativeArtGraphicObject(createPhase4Document("Group Color"), { x: 120, y: 120 }, "tool.art.rect");
    document = insertNativeArtGraphicObject(document, { x: 200, y: 120 }, "tool.art.circle");
    const pageId = document.pages[0].id;
    const artIds = document.pages[0].objects.filter((object) => object.type === "graphic").map((object) => object.id);
    const grouped = groupSelectedDocumentObjects(applyPatches(document, [{ op: "setSelection", pageId, objectIds: artIds }]));
    const groupId = grouped.selection.objectIds[0];

    const result = applyToolbarColorToSelection(grouped, "#1f5fbf", { objectIds: [groupId] });

    expect(result.changed).toBe(true);
    const children = result.document.pages[0].objects.filter(
      (object): object is GraphicObject => object.type === "graphic"
    );
    expect(children).toHaveLength(2);
    for (const child of children) {
      expect(child.style.strokeColor?.toLowerCase()).toBe("#1f5fbf");
    }
    const group = result.document.pages[0].objects.find((object) => object.id === groupId);
    expect((group?.style as Record<string, unknown> | undefined)?.strokeColor).toBeUndefined();
  });

  it("styles native molecule rings without mutating chemical identity", () => {
    const base = createPhase4Document("Ring Style");
    const molecule = benzeneRingMolecule();
    const ringKey = "bond_001|bond_002|bond_003|bond_004|bond_005|bond_006";
    const target = { objectId: molecule.id, kind: "ring" as const, ringKey };
    const document = applyPatches(base, [
      { op: "addObject", pageId: base.pages[0].id, object: molecule },
      { op: "setSelection", pageId: base.pages[0].id, objectIds: [molecule.id] }
    ]);

    const colored = applyMoleculeRingFillColor(document, target, "#d02626");
    const translucent = applyMoleculeRingFillOpacity(colored, target, 0.42);
    const effected = applyMoleculeRingEffect(translucent, target, "glow");
    const next = moleculeById(effected, molecule.id);
    const ringStyle = (next.style.ringStyles as Record<string, Record<string, unknown>>)[ringKey];

    expect(next.atoms).toEqual(molecule.atoms);
    expect(next.bonds).toEqual(molecule.bonds);
    expect(next.structure).toBe(molecule.structure);
    expect(ringStyle.fillColor).toBe("#d02626");
    expect(ringStyle.fillOpacity).toBe(0.42);
    expect((ringStyle.visualEffects as VisualEffect[])[0]).toMatchObject({ kind: "glow" });
    expect(applyMoleculeRingFillColor(document, { ...target, ringKey: "missing" }, "#111111")).toBe(document);
  });

  it("applies molecule base style patches without disturbing sparse part overrides", () => {
    const base = createPhase4Document("Molecule Base Style Patch");
    const molecule = benzeneRingMolecule({
      style: {
        fillColor: "none",
        bondColors: { bond_001: "#b3261e" },
        atomLabelColors: { atom_001: "#1f5fbf" }
      }
    });
    const document = applyPatches(base, [
      { op: "addObject", pageId: base.pages[0].id, object: molecule }
    ]);

    const patched = applyMoleculeBaseStylePatch(document, [molecule.id], {
      chainAngleDegrees: 109.5,
      bondColor: "#263238",
      bondBoldWidthPx: 5.2,
      bondSpacingMode: "percent",
      bondSpacingPercent: 18,
      bondHashSpacingPx: 2.5,
      atomIndicatorShowAtomNumbers: true,
      bondIndicatorShowReaction: false,
      atomLabelColor: "#263238"
    });
    const next = moleculeById(patched, molecule.id);

    expect(next.style).toMatchObject({
      chainAngleDegrees: 109.5,
      bondColor: "#263238",
      bondBoldWidthPx: 5.2,
      bondSpacingMode: "percent",
      bondSpacingPercent: 18,
      bondHashSpacingPx: 2.5,
      atomIndicatorShowAtomNumbers: true,
      bondIndicatorShowReaction: false,
      atomLabelColor: "#263238",
      bondColors: { bond_001: "#b3261e" },
      atomLabelColors: { atom_001: "#1f5fbf" }
    });
    expect(applyMoleculeBaseStylePatch(patched, [molecule.id], {
      bondColor: "#263238",
      atomLabelColor: "#263238"
    })).toBe(patched);
  });

  it("applies atom label style patches only to targeted atoms", () => {
    const base = createPhase4Document("Atom Label Style Patch");
    const molecule = benzeneRingMolecule({
      atoms: [
        { id: "atom_oh", element: "O", x: 120, y: 160, formalCharge: 0 },
        { id: "atom_nh", element: "N", x: 180, y: 160, formalCharge: 0 }
      ],
      bonds: [
        { id: "bond_001", fromAtomId: "atom_oh", toAtomId: "atom_nh", order: "single" }
      ],
      style: {
        atomLabelFontSizePx: 12,
        atomLabelColor: "#111111",
        atomLabelColors: { atom_nh: "#b3261e" }
      }
    });
    const document = applyPatches(base, [
      { op: "addObject", pageId: base.pages[0].id, object: molecule }
    ]);

    const patched = applyMoleculeAtomLabelStylePatch(
      document,
      [{ objectId: molecule.id, atomId: "atom_oh" }],
      {
        atomLabelFontSizePx: 18,
        atomLabelColor: "#1f5fbf",
        atomLabelPlacement: "above",
        atomLabelHideImplicitHydrogens: true
      }
    );
    const next = moleculeById(patched, molecule.id);

    expect(next.style.atomLabelFontSizePx).toBe(12);
    expect(next.style.atomLabelColor).toBe("#111111");
    expect(next.style.atomLabelFontSizes).toEqual({ atom_oh: 18 });
    expect(next.style.atomLabelColors).toEqual({ atom_nh: "#b3261e", atom_oh: "#1f5fbf" });
    expect(next.style.atomLabelPlacements).toEqual({ atom_oh: "above" });
    expect(next.style.atomLabelHideImplicitHydrogensByAtomId).toEqual({ atom_oh: true });
    expect(applyMoleculeAtomLabelStylePatch(patched, [{ objectId: molecule.id, atomId: "atom_oh" }], {
      atomLabelFontSizePx: 18,
      atomLabelColor: "#1f5fbf"
    })).toBe(patched);
  });

  it("applies bond style patches only to targeted bonds", () => {
    const base = createPhase4Document("Bond Style Patch");
    const molecule = benzeneRingMolecule({
      style: {
        bondColor: "#111111",
        bondStrokeWidthPx: 2,
        bondColors: { bond_002: "#b3261e" }
      }
    });
    const document = applyPatches(base, [
      { op: "addObject", pageId: base.pages[0].id, object: molecule }
    ]);

    const patched = applyMoleculeBondStylePatch(
      document,
      [{ objectId: molecule.id, bondId: "bond_001" }],
      {
        bondColor: "#1f5fbf",
        bondStrokeWidthPx: 7,
        bondLineCap: "round",
        multipleBondGapPx: 6.5,
        bondIndicatorShowStereochemistry: true
      }
    );
    const next = moleculeById(patched, molecule.id);

    expect(next.style.bondColor).toBe("#111111");
    expect(next.style.bondStrokeWidthPx).toBe(2);
    expect(next.style.bondColors).toEqual({ bond_002: "#b3261e", bond_001: "#1f5fbf" });
    expect(next.style.bondStrokeWidths).toEqual({ bond_001: 7 });
    expect(next.style.bondLineCaps).toEqual({ bond_001: "round" });
    expect(next.style.bondMultipleBondGaps).toEqual({ bond_001: 6.5 });
    expect(next.style.bondIndicatorShowStereochemistryByBondId).toEqual({ bond_001: true });
    expect(applyMoleculeBondStylePatch(patched, [{ objectId: molecule.id, bondId: "bond_001" }], {
      bondColor: "#1f5fbf",
      bondStrokeWidthPx: 7
    })).toBe(patched);
  });

  it("applies atom indicator patches only to targeted atoms", () => {
    const base = createPhase4Document("Atom Indicator Style Patch");
    const molecule = benzeneRingMolecule({
      style: {
        atomIndicatorShowAtomNumbers: false
      }
    });
    const document = applyPatches(base, [
      { op: "addObject", pageId: base.pages[0].id, object: molecule }
    ]);

    const patched = applyMoleculeAtomIndicatorStylePatch(
      document,
      [{ objectId: molecule.id, atomId: "atom_001" }],
      {
        atomIndicatorShowAtomNumbers: true,
        atomIndicatorShowQuery: false
      }
    );
    const next = moleculeById(patched, molecule.id);

    expect(next.style.atomIndicatorShowAtomNumbers).toBe(false);
    expect(next.style.atomIndicatorShowAtomNumbersByAtomId).toEqual({ atom_001: true });
    expect(next.style.atomIndicatorShowQueryByAtomId).toEqual({ atom_001: false });
    expect(applyMoleculeAtomIndicatorStylePatch(patched, [{ objectId: molecule.id, atomId: "atom_001" }], {
      atomIndicatorShowAtomNumbers: true
    })).toBe(patched);
  });

  it("scales selected molecules to a target bond length around each molecule center", () => {
    const base = createPhase4Document("Target Bond Length");
    const first = benzeneRingMolecule();
    const second = benzeneRingMolecule({
      id: "mol_ring_shifted",
      x: 430,
      atoms: benzeneRingMolecule().atoms.map((atom) => ({
        ...atom,
        id: `${atom.id}_b`,
        x: atom.x + 280,
        y: atom.y + 30,
        labelOffset: atom.id === "atom_001" ? { x: 8, y: -4 } : atom.labelOffset
      })),
      bonds: benzeneRingMolecule().bonds.map((bond) => ({
        ...bond,
        id: `${bond.id}_b`,
        fromAtomId: `${bond.fromAtomId}_b`,
        toAtomId: `${bond.toAtomId}_b`
      })),
      style: {
        fillColor: "none",
        ringStyles: {
          "bond_001_b|bond_002_b|bond_003_b|bond_004_b|bond_005_b|bond_006_b": {
            fillColor: "#d02626"
          }
        }
      }
    });
    const document = applyPatches(base, [
      { op: "addObject", pageId: base.pages[0].id, object: first },
      { op: "addObject", pageId: base.pages[0].id, object: second }
    ]);
    const firstBeforeLength = bondLength(first, "bond_001");
    const secondBeforeLength = bondLength(second, "bond_001_b");
    const firstCenter = moleculeAtomCenter(first);
    const secondCenter = moleculeAtomCenter(second);

    const scaled = applyMoleculeTargetBondLength(document, [first.id, second.id], 96);
    const scaledFirst = moleculeById(scaled, first.id);
    const scaledSecond = moleculeById(scaled, second.id);

    expect(bondLength(scaledFirst, "bond_001")).toBeCloseTo(96, 6);
    expect(bondLength(scaledSecond, "bond_001_b")).toBeCloseTo(96, 6);
    expect(moleculeAtomCenter(scaledFirst)).toEqual(firstCenter);
    expect(moleculeAtomCenter(scaledSecond)).toEqual(secondCenter);
    expect(scaledFirst.style.bondLengthPx).toBe(96);
    expect(scaledSecond.style.bondLengthPx).toBe(96);
    expect(scaledFirst.atoms[0]?.id).toBe(first.atoms[0]?.id);
    expect(scaledSecond.bonds[0]?.id).toBe(second.bonds[0]?.id);
    expect(scaledSecond.atoms[0]?.labelOffset).toEqual({ x: 8 * (96 / secondBeforeLength), y: -4 * (96 / secondBeforeLength) });
    expect(scaledFirst.atoms[0]?.x).toBeCloseTo(
      firstCenter.x + (first.atoms[0]!.x - firstCenter.x) * (96 / firstBeforeLength),
      6
    );
    expect(scaledSecond.style.ringStyles).toEqual(second.style.ringStyles);
  });

  it("scales selected bonds to a target length without scaling the whole molecule", () => {
    const base = createPhase4Document("Selected Bond Target Length");
    const molecule = benzeneRingMolecule();
    const document = applyPatches(base, [
      { op: "addObject", pageId: base.pages[0].id, object: molecule }
    ]);
    const untouchedBefore = bondLength(molecule, "bond_003");

    const scaled = applyMoleculeTargetBondLengthToBonds(
      document,
      [{ objectId: molecule.id, bondId: "bond_001" }],
      96
    );
    const next = moleculeById(scaled, molecule.id);

    expect(bondLength(next, "bond_001")).toBeCloseTo(96, 6);
    expect(bondLength(next, "bond_003")).toBeCloseTo(untouchedBefore, 6);
    expect(next.style.bondLengthPx).toBe(representativeMoleculeBondLength(next));
    expect(next.style.bondLengths).toEqual({ bond_001: 96 });
    expect(next.bonds.map((bond) => bond.id)).toEqual(molecule.bonds.map((bond) => bond.id));
  });

  it("reaches the target length on both selected bonds that share an atom", () => {
    const base = createPhase4Document("Adjacent Selected Bond Target Length");
    const molecule = benzeneRingMolecule();
    const document = applyPatches(base, [
      { op: "addObject", pageId: base.pages[0].id, object: molecule }
    ]);

    // bond_001 (atom_001-atom_002) and bond_002 (atom_002-atom_003) share atom_002.
    const scaled = applyMoleculeTargetBondLengthToBonds(
      document,
      [
        { objectId: molecule.id, bondId: "bond_001" },
        { objectId: molecule.id, bondId: "bond_002" }
      ],
      96
    );
    const next = moleculeById(scaled, molecule.id);

    // Both bonds end at the requested length; the shared atom is not clobbered by the
    // second bond overwriting the first.
    expect(bondLength(next, "bond_001")).toBeCloseTo(96, 6);
    expect(bondLength(next, "bond_002")).toBeCloseTo(96, 6);
    expect(next.style.bondLengths).toEqual({ bond_001: 96, bond_002: 96 });
  });

  it("clears molecule ring styles without changing base molecule style or chemistry", () => {
    const base = createPhase4Document("Ring Style Clear");
    const molecule = benzeneRingMolecule();
    const ringKey = "bond_001|bond_002|bond_003|bond_004|bond_005|bond_006";
    const target = { objectId: molecule.id, kind: "ring" as const, ringKey };
    const document = applyPatches(base, [
      { op: "addObject", pageId: base.pages[0].id, object: molecule },
      { op: "setSelection", pageId: base.pages[0].id, objectIds: [molecule.id] }
    ]);
    const styled = applyMoleculeRingFillOpacity(
      applyMoleculeRingFillColor(document, target, "#d02626"),
      target,
      0.42
    );

    const cleared = clearMoleculeRingStyles(styled, [molecule.id]);
    const next = moleculeById(cleared, molecule.id);

    expect(next.style.ringStyles).toBeUndefined();
    expect(next.atoms).toEqual(molecule.atoms);
    expect(next.bonds).toEqual(molecule.bonds);
    expect(next.structure).toBe(molecule.structure);
    expect(clearMoleculeRingStyles(cleared, [molecule.id])).toBe(cleared);
  });

  it("prunes ring styles when a topology edit removes that ring", () => {
    const base = createPhase4Document("Ring Prune");
    const molecule = benzeneRingMolecule();
    const ringKey = "bond_001|bond_002|bond_003|bond_004|bond_005|bond_006";
    const target = { objectId: molecule.id, kind: "ring" as const, ringKey };
    const document = applyPatches(base, [
      { op: "addObject", pageId: base.pages[0].id, object: molecule }
    ]);
    const styled = applyMoleculeRingFillColor(document, target, "#2c7a3f");

    const broken = applyNativeMoleculeDeleteTarget(styled, {
      objectId: molecule.id,
      kind: "bond",
      bondId: "bond_001",
      fromAtomId: "atom_001",
      toAtomId: "atom_002",
      distanceToPointer: 0
    });

    expect(moleculeById(broken, molecule.id).style.ringStyles).toBeUndefined();
  });
});

describe("nativeSingleBondGraphSmiles general graph writer", () => {
  // Fused bicyclic (naphthalene/decalin) skeleton: two six-membered rings sharing the a05-a10
  // edge, 10 carbons and 11 bonds. Only the bond orders vary between the aromatic and the
  // saturated forms, so callers pass the set of edges that should be double bonds.
  const fusedBicyclicSkeleton = (
    doubleBondPairs: ReadonlyArray<readonly [string, string]>
  ): { atoms: MoleculeAtom[]; bonds: MoleculeBond[] } => {
    const atomIds = ["a01", "a02", "a03", "a04", "a05", "a06", "a07", "a08", "a09", "a10"];
    const atoms: MoleculeAtom[] = atomIds.map((id, index) => ({
      id,
      element: "C",
      x: index * 10,
      y: 0,
      formalCharge: 0
    }));
    const edges: ReadonlyArray<readonly [string, string]> = [
      ["a01", "a02"], ["a02", "a03"], ["a03", "a04"], ["a04", "a05"],
      ["a05", "a10"], ["a05", "a06"], ["a06", "a07"], ["a07", "a08"],
      ["a08", "a09"], ["a09", "a10"], ["a10", "a01"]
    ];
    const pairKey = (from: string, to: string): string => [from, to].sort().join("::");
    const doubleBonds = new Set(doubleBondPairs.map(([from, to]) => pairKey(from, to)));
    const bonds: MoleculeBond[] = edges.map(([from, to], index) => ({
      id: `bond_${String(index + 1).padStart(3, "0")}`,
      fromAtomId: from,
      toAtomId: to,
      order: doubleBonds.has(pairKey(from, to)) ? "double" : "single"
    }));
    return { atoms, bonds };
  };

  const reparse = (smiles: string): { formula: string; ringCount: number } => {
    const molecule = OCL.Molecule.fromSmiles(smiles);
    molecule.ensureHelperArrays(OCL.Molecule.cHelperRings);
    return {
      formula: molecule.getMolecularFormula().formula,
      ringCount: molecule.getRingSet().getSize()
    };
  };

  const reparseFormulaAndCharge = (smiles: string): { formula: string; totalCharge: number } => {
    const molecule = OCL.Molecule.fromSmiles(smiles);
    let totalCharge = 0;
    for (let atom = 0; atom < molecule.getAllAtoms(); atom += 1) {
      totalCharge += molecule.getAtomCharge(atom);
    }
    return { formula: molecule.getMolecularFormula().formula, totalCharge };
  };

  const aromaticRing = (elements: readonly string[]): { atoms: MoleculeAtom[]; bonds: MoleculeBond[] } => {
    const atoms: MoleculeAtom[] = elements.map((element, index) => ({
      id: `r${index + 1}`, element, x: index * 10, y: 0, formalCharge: 0
    }));
    const bonds: MoleculeBond[] = atoms.map((atom, index) => ({
      id: `rb${index + 1}`,
      fromAtomId: atom.id,
      toAtomId: atoms[(index + 1) % atoms.length].id,
      order: "aromatic"
    }));
    return { atoms, bonds };
  };

  it("kekulizes an aromatic six-ring instead of writing cyclohexane", () => {
    // Every bond drawn `aromatic` (a molfile type-4 import) used to reach the writer as single,
    // so benzene exported as C6H12. The writer now resolves the ring into alternating orders.
    const { atoms, bonds } = aromaticRing(["C", "C", "C", "C", "C", "C"]);
    const warnings: string[] = [];
    const smiles = nativeSingleBondGraphSmiles(atoms, bonds, warnings);
    expect(smiles.match(/=/g)).toHaveLength(3);
    expect(smiles).not.toMatch(/[a-z:~]/);
    expect(reparse(smiles)).toEqual({ formula: "C6H6", ringCount: 1 });
    expect(warnings).toEqual([]);
  });

  it("kekulizes a fused aromatic pair to naphthalene", () => {
    const { atoms, bonds } = fusedBicyclicSkeleton([]);
    const aromatic = bonds.map((bond): MoleculeBond => ({ ...bond, order: "aromatic" }));
    const smiles = nativeSingleBondGraphSmiles(atoms, aromatic);
    expect(smiles.match(/=/g)).toHaveLength(5);
    expect(reparse(smiles)).toEqual({ formula: "C10H8", ringCount: 2 });
  });

  const heteroaromaticCases: [string[], string, string][] = [
    [["C", "C", "C", "C", "C", "N"], "C5H5N", "pyridine's N takes a double bond"],
    [["C", "C", "C", "C", "N"], "C4H5N", "pyrrole's N keeps its hydrogen"],
    [["C", "N", "C", "N", "C"], "C3H4N2", "imidazole gets exactly one N–H"],
    [["C", "C", "C", "C", "O"], "C4H4O", "furan's oxygen never takes a double bond"],
    [["C", "C", "C", "C", "S"], "C4H4S", "thiophene's sulfur never takes a double bond"]
  ];
  it.each(heteroaromaticCases)("resolves aromatic heteroatoms: %s → %s (%s)", (elements, formula) => {
    const { atoms, bonds } = aromaticRing(elements);
    const smiles = nativeSingleBondGraphSmiles(atoms, bonds);
    expect(reparse(smiles).formula).toBe(formula);
  });

  it("writes an aromatic bond outside any ring as single and says so", () => {
    const atoms: MoleculeAtom[] = [
      { id: "k1", element: "C", x: 0, y: 0, formalCharge: 0 },
      { id: "k2", element: "C", x: 10, y: 0, formalCharge: 0 },
      { id: "k3", element: "C", x: 20, y: 0, formalCharge: 0 }
    ];
    const bonds: MoleculeBond[] = [
      { id: "kb1", fromAtomId: "k1", toAtomId: "k2", order: "aromatic" },
      { id: "kb2", fromAtomId: "k2", toAtomId: "k3", order: "triple" }
    ];
    const warnings: string[] = [];
    const smiles = nativeSingleBondGraphSmiles(atoms, bonds, warnings);
    expect(reparse(smiles).formula).toBe("C3H4");
    expect(warnings).toEqual(["1 aromatic bond outside any aromatic ring written to SMILES as single."]);
  });

  it("writes a ring system with no Kekulé pattern as single, reports it, and leaves other rings alone", () => {
    // An all-carbon aromatic five-ring cannot alternate (five atoms that each need a double
    // bond); a benzene in the same molecule object still kekulizes.
    const five = aromaticRing(["C", "C", "C", "C", "C"]);
    const six = aromaticRing(["C", "C", "C", "C", "C", "C"]);
    const atoms: MoleculeAtom[] = [
      ...five.atoms,
      ...six.atoms.map((atom) => ({ ...atom, id: `s${atom.id}` }))
    ];
    const bonds: MoleculeBond[] = [
      ...five.bonds,
      ...six.bonds.map((bond) => ({ ...bond, id: `s${bond.id}`, fromAtomId: `s${bond.fromAtomId}`, toAtomId: `s${bond.toAtomId}` }))
    ];
    const warnings: string[] = [];
    const smiles = nativeSingleBondGraphSmiles(atoms, bonds, warnings);
    // Cyclopentane (C5H10) plus benzene (C6H6), as two components.
    expect(reparse(smiles).formula).toBe("C11H16");
    expect(warnings).toEqual([
      "5 aromatic bonds could not be resolved into alternating single and double bonds; written to SMILES as single."
    ]);
  });

  const chargedAromaticCases: [string, string[], number[], string][] = [
    ["cyclopentadienyl anion keeps its C⁻ hydrogen", ["C", "C", "C", "C", "C"], [0, 0, 0, 0, -1], "C5H5"],
    ["pyrylium's O⁺ takes a double bond", ["C", "C", "C", "C", "C", "O"], [0, 0, 0, 0, 0, 1], "C5H5O"],
    ["tropylium's C⁺ is the atom left out", ["C", "C", "C", "C", "C", "C", "C"], [0, 0, 0, 0, 0, 0, 1], "C7H7"]
  ];
  it.each(chargedAromaticCases)("%s", (_name, elements, charges, formula) => {
    const { atoms, bonds } = aromaticRing(elements);
    const charged = atoms.map((atom, index) => ({ ...atom, formalCharge: charges[index] ?? 0 }));
    const smiles = nativeSingleBondGraphSmiles(charged, bonds);
    expect(reparseFormulaAndCharge(smiles)).toEqual({ formula, totalCharge: charges.reduce((sum, charge) => sum + charge, 0) });
  });

  const adjacentNitrogenCases: [string[], string, string][] = [
    [["C", "C", "C", "C", "N", "N"], "C4H4N2", "pyridazine: adjacent nitrogens pair with each other"],
    [["C", "N", "C", "C", "N", "C"], "C4H4N2", "pyrazine"],
    [["C", "N", "N", "N", "N"], "CH2N4", "tetrazole: exactly one N–H"]
  ];
  it.each(adjacentNitrogenCases)("resolves %s → %s (%s)", (elements, formula) => {
    const ring = aromaticRing(elements);
    const smiles = nativeSingleBondGraphSmiles(ring.atoms, ring.bonds);
    expect(reparse(smiles).formula).toBe(formula);
  });

  it("resolves purine's fused system with exactly one N–H across four nitrogens", () => {
    // Six-ring N1-C2-N3-C4-C5-C6 fused to five-ring C4-C5-N7-C8-N9 along the C4–C5 bond.
    const ids = ["N1", "C2", "N3", "C4", "C5", "C6", "N7", "C8", "N9"];
    const atoms: MoleculeAtom[] = ids.map((id, index) => ({ id, element: id[0]!, x: index * 10, y: 0, formalCharge: 0 }));
    const edges: [string, string][] = [
      ["N1", "C2"], ["C2", "N3"], ["N3", "C4"], ["C4", "C5"], ["C5", "C6"], ["C6", "N1"],
      ["C4", "N9"], ["N9", "C8"], ["C8", "N7"], ["N7", "C5"]
    ];
    const bonds: MoleculeBond[] = edges.map(([from, to], index) => ({ id: `pb${index}`, fromAtomId: from, toAtomId: to, order: "aromatic" }));
    const smiles = nativeSingleBondGraphSmiles(atoms, bonds);
    expect(reparse(smiles)).toEqual({ formula: "C5H4N4", ringCount: 2 });
  });

  it("gives a cationic carbon the left-out slot, not a neutral nitrogen, whatever the bond order", () => {
    // Azatropylium: N takes a double bond and the C⁺ keeps its hydrogen. With C⁺ and N both
    // "flexible" the search could hand the hydrogen to the nitrogen instead, and the answer
    // flipped with the order of the bond array.
    const ring = aromaticRing(["C", "C", "C", "N", "C", "C", "C"]);
    const atoms = ring.atoms.map((atom, index) => ({ ...atom, formalCharge: index === 6 ? 1 : 0 }));
    for (const bonds of [ring.bonds, [...ring.bonds].reverse()]) {
      const smiles = nativeSingleBondGraphSmiles(atoms, bonds);
      expect(smiles).toContain("[CH+]");
      expect(smiles).not.toMatch(/\[NH/);
      expect(reparseFormulaAndCharge(smiles)).toEqual({ formula: "C6H6N", totalCharge: 1 });
    }
  });

  it("resolves a large nitrogen-rich fused system without inventing hydrogens or tautomer ambiguity", () => {
    // A 45-atom ladder of fused five-rings, four nitrogens in five atoms: far too many open
    // nitrogens to compare every arrangement. The resolver places them greedily (each step one
    // polynomial matching test), badges every one of them as a guess rather than handing back a
    // silent answer, and the outcome does not depend on bond order or atom ids.
    const elements = ("NNCC".repeat(11) + "N").split("");
    const build = (prefix: string) => {
      const atoms: MoleculeAtom[] = elements.map((element, index) => ({ id: `${prefix}${String(index).padStart(3, "0")}`, element, x: index * 10, y: 0, formalCharge: 0 }));
      const edges: [number, number][] = [[0, 1], [1, 2], [2, 3], [3, 4], [4, 0]];
      let shared: [number, number] = [3, 4];
      for (let j = 5; j + 3 < elements.length; j += 4) {
        edges.push([shared[0], j], [j, j + 1], [j + 1, j + 2], [j + 2, j + 3], [j + 3, shared[1]]);
        shared = [j + 1, j + 2];
      }
      const bonds: MoleculeBond[] = edges.map(([from, to], index) => ({ id: `${prefix}b${index}`, fromAtomId: atoms[from]!.id, toAtomId: atoms[to]!.id, order: "aromatic" }));
      return { atoms, bonds };
    };
    const forward = build("a");
    const renamed = build("z");
    const results = [forward, { atoms: forward.atoms, bonds: [...forward.bonds].reverse() }, renamed].map(({ atoms, bonds }) => {
      const warnings: string[] = [];
      const smiles = nativeSingleBondGraphSmiles(atoms, bonds, warnings);
      return { smiles, warnings: warnings.map((warning) => warning.replace(/\b[az](\d{3})\b/g, "#$1")) };
    });
    expect(results[0]!.smiles).toContain("=");
    // Every flexible N can be matched: no N–H placement is ambiguous at the baseline count.
    expect(results[0]!.warnings).toEqual([]);
    expect(results[1]).toEqual(results[0]);
    expect(results[2]).toEqual(results[0]);
    const guessed = nativeSingleBondGraphMetadata(forward.atoms, forward.bonds).warnings
      .filter((warning) => warning.code === "chemistry.aromatic_tautomer_guessed");
    expect(guessed).toEqual([]);
  });

  it("treats a boron anion as carbon-like: boratabenzene keeps its ring double bonds", () => {
    const ring = aromaticRing(["B", "C", "C", "C", "C", "C"]);
    const atoms = ring.atoms.map((atom, index) => ({ ...atom, formalCharge: index === 0 ? -1 : 0 }));
    const warnings: string[] = [];
    const smiles = nativeSingleBondGraphSmiles(atoms, ring.bonds, warnings);
    expect(warnings).toEqual([]);
    expect(smiles.match(/=/g)).toHaveLength(3);
    expect(reparseFormulaAndCharge(smiles)).toEqual({ formula: "C5H6B", totalCharge: -1 });
  });

  it("solves independent aromatic rings separately, so twenty benzenes finish at once", () => {
    // Twenty benzene rings joined in a chain by single bonds: an exhaustive search that
    // multiplied the rings' assignments took seconds here; per-system solving with an early
    // stop is milliseconds.
    const atoms: MoleculeAtom[] = [];
    const bonds: MoleculeBond[] = [];
    for (let ring = 0; ring < 20; ring += 1) {
      const ids = Array.from({ length: 6 }, (_, index) => `p${ring}_${index}`);
      ids.forEach((id, index) => atoms.push({ id, element: "C", x: ring * 100 + index * 10, y: 0, formalCharge: 0 }));
      ids.forEach((id, index) => bonds.push({
        id: `${id}_b`, fromAtomId: id, toAtomId: ids[(index + 1) % 6]!, order: "aromatic"
      }));
      if (ring > 0) bonds.push({ id: `link${ring}`, fromAtomId: `p${ring - 1}_3`, toAtomId: `p${ring}_0`, order: "single" });
    }
    const started = performance.now();
    const warnings: string[] = [];
    const smiles = nativeSingleBondGraphSmiles(atoms, bonds, warnings);
    expect(performance.now() - started).toBeLessThan(500);
    expect(warnings).toEqual([]);
    expect(reparse(smiles)).toEqual({ formula: "C120H82", ringCount: 20 });
  });

  it("refuses an unknown-order chain bond and names it", () => {
    const atoms: MoleculeAtom[] = [
      { id: "u1", element: "C", x: 0, y: 0, formalCharge: 0 },
      { id: "u2", element: "C", x: 10, y: 0, formalCharge: 0 },
      { id: "u3", element: "C", x: 20, y: 0, formalCharge: 0 }
    ];
    const bonds: MoleculeBond[] = [
      { id: "ub1", fromAtomId: "u1", toAtomId: "u2", order: "unknown" },
      { id: "ub2", fromAtomId: "u2", toAtomId: "u3", order: "single" }
    ];
    const warnings: string[] = [];
    expect(() => nativeSingleBondGraphSmiles(atoms, bonds, warnings)).toThrow(
      "Cannot write SMILES: bond ub1 has an unknown bond order."
    );
    expect(warnings).toEqual([]);
  });

  it("linearizes fused naphthalene into a two-ring SMILES that OpenChemLib reparses to C10H8", () => {
    const { atoms, bonds } = fusedBicyclicSkeleton([
      ["a01", "a02"], ["a03", "a04"], ["a05", "a10"], ["a06", "a07"], ["a08", "a09"]
    ]);

    const smiles = nativeSingleBondGraphSmiles(atoms, bonds);

    // The old fallback concatenated bare atom symbols, collapsing naphthalene to the decane
    // chain "CCCCCCCCCC" — no ring closures, no bonds preserved.
    expect(smiles).not.toBe("CCCCCCCCCC");
    expect(smiles).toMatch(/\d/);
    expect(reparse(smiles)).toEqual({ formula: "C10H8", ringCount: 2 });
  });

  it("linearizes saturated decalin into a two-ring SMILES that OpenChemLib reparses to C10H18", () => {
    const { atoms, bonds } = fusedBicyclicSkeleton([]);

    const smiles = nativeSingleBondGraphSmiles(atoms, bonds);

    expect(smiles).not.toContain("=");
    expect(smiles).toMatch(/\d/);
    expect(reparse(smiles)).toEqual({ formula: "C10H18", ringCount: 2 });
  });

  it("joins a ringed component and a chain component with a dot instead of fusing them", () => {
    const { atoms: ringAtoms, bonds: ringBonds } = fusedBicyclicSkeleton([]);
    const chainAtoms: MoleculeAtom[] = [
      { id: "z1", element: "C", x: 0, y: 100, formalCharge: 0 },
      { id: "z2", element: "C", x: 10, y: 100, formalCharge: 0 }
    ];
    const chainBonds: MoleculeBond[] = [
      { id: "chain_bond", fromAtomId: "z1", toAtomId: "z2", order: "single" }
    ];

    const smiles = nativeSingleBondGraphSmiles([...ringAtoms, ...chainAtoms], [...ringBonds, ...chainBonds]);

    expect(smiles.split(".")).toHaveLength(2);
    expect(reparse(smiles)).toEqual({ formula: "C12H24", ringCount: 2 });
  });

  it("keeps the ring-closure bond order on a single-ring Kekulé benzene", () => {
    // Six carbons, alternating single/double, with the 6→1 closure bond being the double one.
    // The single-cycle fast path used to write a bare "1" for the closure, dropping its "=",
    // so drawn benzene came out as cyclohexa-1,3-diene "C1C=CC=CC1" (C6H8, two double bonds).
    const atomIds = ["b1", "b2", "b3", "b4", "b5", "b6"];
    const atoms: MoleculeAtom[] = atomIds.map((id, index) => ({
      id,
      element: "C",
      x: index * 10,
      y: 0,
      formalCharge: 0
    }));
    const bonds: MoleculeBond[] = [
      { id: "bb1", fromAtomId: "b1", toAtomId: "b2", order: "single" },
      { id: "bb2", fromAtomId: "b2", toAtomId: "b3", order: "double" },
      { id: "bb3", fromAtomId: "b3", toAtomId: "b4", order: "single" },
      { id: "bb4", fromAtomId: "b4", toAtomId: "b5", order: "double" },
      { id: "bb5", fromAtomId: "b5", toAtomId: "b6", order: "single" },
      { id: "bb6", fromAtomId: "b6", toAtomId: "b1", order: "double" }
    ];

    const smiles = nativeSingleBondGraphSmiles(atoms, bonds);

    expect(smiles).not.toBe("C1C=CC=CC1");
    expect(smiles.match(/=/g)).toHaveLength(3);
    expect(reparse(smiles)).toEqual({ formula: "C6H6", ringCount: 1 });
  });

  it("brackets a text-typed literal atom so reparsing adds NO hydrogens to it", () => {
    // A typed literal C bonded to a drawn C: the literal contributes exactly C, the drawn carbon
    // keeps the skeletal convention (CH3). Bare emission ("CC") would reparse as ethane, C2H6.
    const atoms: MoleculeAtom[] = [
      { id: "a1", element: "C", x: 0, y: 0, formalCharge: 0 },
      { id: "a2", element: "C", x: 22, y: 0, formalCharge: 0, labelLiteral: true }
    ];
    const bonds: MoleculeBond[] = [{ id: "b1", fromAtomId: "a1", toAtomId: "a2", order: "single" }];

    const smiles = nativeSingleBondGraphSmiles(atoms, bonds);

    expect(smiles).toContain("[C]");
    expect(reparse(smiles)).toEqual({ formula: "C2H3", ringCount: 0 });
  });

  it("emits a lone literal atom with zero implicit hydrogens — typed 'C' is [C], not methane", () => {
    const smiles = nativeSingleBondGraphSmiles(
      [{ id: "a1", element: "C", x: 0, y: 0, formalCharge: 0, labelLiteral: true }],
      []
    );

    expect(smiles).toBe("[C]");
    expect(reparse(smiles)).toEqual({ formula: "C", ringCount: 0 });
  });

  it("brackets elements outside the organic subset so the SMILES stays valid", () => {
    // The merged-Zn coordination case from the review: bare "ZnCC" is not SMILES at all
    // (OpenChemLib throws "unknown element label"), so the metal must bracket.
    const atoms: MoleculeAtom[] = [
      { id: "a1", element: "Zn", x: 0, y: 0, formalCharge: 0 },
      { id: "a2", element: "C", x: 22, y: 0, formalCharge: 0 },
      { id: "a3", element: "C", x: 44, y: 0, formalCharge: 0 }
    ];
    const bonds: MoleculeBond[] = [
      { id: "b1", fromAtomId: "a1", toAtomId: "a2", order: "single" },
      { id: "b2", fromAtomId: "a2", toAtomId: "a3", order: "single" }
    ];

    const smiles = nativeSingleBondGraphSmiles(atoms, bonds);

    expect(smiles).toBe("[Zn]CC");
    expect(reparse(smiles)).toEqual({ formula: "C2H5Zn", ringCount: 0 });
    // Li/Si hotkey atoms bracket too (Li has no implicit hydrogens to spell).
    expect(nativeSingleBondGraphSmiles(
      [{ id: "a1", element: "Li", x: 0, y: 0, formalCharge: 0 }],
      []
    )).toBe("[Li]");
    // Multi-magnitude charges write in SMILES order — sign THEN count ([Zn+2]); the display
    // order ("2+") is not SMILES and OpenChemLib rejects it.
    const zincIon = nativeSingleBondGraphSmiles(
      [{ id: "a1", element: "Zn", x: 0, y: 0, formalCharge: 2 }],
      []
    );
    expect(zincIon).toBe("[Zn+2]");
    expect(reparse(zincIon)).toEqual({ formula: "Zn", ringCount: 0 });
    expect(() => reparse("[Zn2+]")).toThrow();
  });

  it("spells implicit hydrogens inside the bracket for drawn non-subset elements", () => {
    // A drawn Si with one bond is silane-like: the formula path counts SiH3, and a bracket atom
    // gets no implicit hydrogens from the parser, so the SMILES must spell them.
    const atoms: MoleculeAtom[] = [
      { id: "a1", element: "Si", x: 0, y: 0, formalCharge: 0 },
      { id: "a2", element: "C", x: 22, y: 0, formalCharge: 0 }
    ];
    const bonds: MoleculeBond[] = [{ id: "b1", fromAtomId: "a1", toAtomId: "a2", order: "single" }];

    const smiles = nativeSingleBondGraphSmiles(atoms, bonds);

    expect(smiles).toBe("[SiH3]C");
    expect(reparse(smiles)).toEqual({ formula: "CH6Si", ringCount: 0 });
  });

  it("spells charged bracket-atom hydrogens so OpenChemLib preserves formula and charge", () => {
    const ethylammoniumAtoms: MoleculeAtom[] = [
      { id: "c1", element: "C", x: 0, y: 0, formalCharge: 0 },
      { id: "c2", element: "C", x: 22, y: 0, formalCharge: 0 },
      { id: "n1", element: "N", x: 44, y: 0, formalCharge: 1 }
    ];
    const ethylammoniumBonds: MoleculeBond[] = [
      { id: "b1", fromAtomId: "c1", toAtomId: "c2", order: "single" },
      { id: "b2", fromAtomId: "c2", toAtomId: "n1", order: "single" }
    ];
    const ethylammonium = nativeSingleBondGraphSmiles(ethylammoniumAtoms, ethylammoniumBonds);
    expect(ethylammonium).toBe("CC[NH3+]");
    expect(reparseFormulaAndCharge(ethylammonium)).toEqual({ formula: "C2H8N", totalCharge: 1 });

    const methoxide = nativeSingleBondGraphSmiles([
      { id: "c1", element: "C", x: 0, y: 0, formalCharge: 0 },
      { id: "o1", element: "O", x: 22, y: 0, formalCharge: -1 }
    ], [{ id: "b1", fromAtomId: "c1", toAtomId: "o1", order: "single" }]);
    expect(methoxide).toBe("C[O-]");
    expect(reparseFormulaAndCharge(methoxide)).toEqual({ formula: "CH3O", totalCharge: -1 });

    const ammoniumRadicalCation = nativeSingleBondGraphSmiles([
      { id: "n1", element: "N", x: 0, y: 0, formalCharge: 1, markRadicals: 1 }
    ], []);
    expect(ammoniumRadicalCation).toBe("[NH3+]");
    expect(reparseFormulaAndCharge(ammoniumRadicalCation)).toEqual({ formula: "H3N", totalCharge: 1 });
  });

  it("spells a one-heavy-element condensed label exactly ('CH3' → [CH3], ethane when bonded)", () => {
    const atoms: MoleculeAtom[] = [
      { id: "a1", element: "C", x: 0, y: 0, formalCharge: 0 },
      { id: "a2", element: "CH3", x: 22, y: 0, formalCharge: 0 }
    ];
    const bonds: MoleculeBond[] = [{ id: "b1", fromAtomId: "a1", toAtomId: "a2", order: "single" }];

    const smiles = nativeSingleBondGraphSmiles(atoms, bonds);

    expect(smiles).toBe("C[CH3]");
    expect(reparse(smiles)).toEqual({ formula: "C2H6", ringCount: 0 });
  });

  it("emits a dummy atom for a condensed label no single SMILES atom can spell", () => {
    // "CO2H" is two heavy elements — one atom cannot say it, so the writer emits [*] instead of
    // the bare label (which a parser would read as C + garbage) and the Copy As path warns.
    const smiles = nativeSingleBondGraphSmiles(
      [{ id: "a1", element: "CO2H", x: 0, y: 0, formalCharge: 0 }],
      []
    );

    expect(smiles).toBe("[*]");
  });
});

describe("ring hotkeys on nickname atoms", () => {
  it("attaches a ring at a nickname label and warns", () => {
    const base = insertNativeSingleBondMolecule(createPhase4Document("Nickname ring"), { x: 200, y: 200 });
    const molecule = selectedMolecule(base);
    const target = { objectId: molecule.id, kind: "atom" as const, atomId: molecule.atoms[1]!.id, distanceToPointer: 0 };
    const labeled = applyNativeAtomElementTarget(base, target, "Ph");
    const attached = selectedMolecule(applyNativeRingAttachAtAtomTarget(labeled, target, "benzene"));
    expect(attached.atoms).toHaveLength(molecule.atoms.length + 5);
    expect(nativeMoleculeInvalidAtomStates(attached).map(state => state.atomId)).toContain(target.atomId);
    // An element label at the same atom still grows the ring.
    const carbon = applyNativeAtomElementTarget(labeled, target, "C");
    expect(applyNativeRingAttachAtAtomTarget(carbon, target, "benzene")).not.toBe(carbon);
  });
});

describe("engine re-layout keeps covalently bound metals in the skeleton", () => {
  it("does not drag a ZnCl2 into the pocket of its imidazole donors", () => {
    // Zn with two covalent chlorides and two dative imidazoles: the metal is part of the skeleton
    // the engine lays out, so its Zn–Cl bonds must keep the engine's length.
    const atoms: MoleculeAtom[] = [
      { id: "zn", element: "Zn", x: 300, y: 300, formalCharge: 0 },
      { id: "cl1", element: "Cl", x: 270, y: 280, formalCharge: 0 },
      { id: "cl2", element: "Cl", x: 330, y: 280, formalCharge: 0 }
    ];
    const bonds: MoleculeBond[] = [
      { id: "b_cl1", fromAtomId: "zn", toAtomId: "cl1", order: "single" },
      { id: "b_cl2", fromAtomId: "zn", toAtomId: "cl2", order: "single" }
    ];
    [0, 1].forEach((arm) => {
      const ox = 240 + arm * 120;
      const ids = ["n1", "c2", "n3", "c4", "c5"].map((name) => `${name}_${arm}`);
      const ring = [0, 1, 2, 3, 4].map((k) => ({ x: ox + Math.cos(-Math.PI / 2 + k * 2 * Math.PI / 5) * 24, y: 380 + Math.sin(-Math.PI / 2 + k * 2 * Math.PI / 5) * 24 }));
      ids.forEach((id, index) => atoms.push({ id, element: index === 0 || index === 2 ? "N" : "C", x: ring[index].x, y: ring[index].y, formalCharge: 0 }));
      bonds.push({ id: `r1_${arm}`, fromAtomId: ids[0], toAtomId: ids[1], order: "single" });
      bonds.push({ id: `r2_${arm}`, fromAtomId: ids[1], toAtomId: ids[2], order: "double" });
      bonds.push({ id: `r3_${arm}`, fromAtomId: ids[2], toAtomId: ids[3], order: "single" });
      bonds.push({ id: `r4_${arm}`, fromAtomId: ids[3], toAtomId: ids[4], order: "double" });
      bonds.push({ id: `r5_${arm}`, fromAtomId: ids[4], toAtomId: ids[0], order: "single" });
      bonds.push({ id: `d_${arm}`, fromAtomId: "zn", toAtomId: ids[0], order: "single", display: { bondStyle: "dashed" } });
    });
    const molecule: MoleculeObject = {
      id: "mol_zncl2", type: "molecule", x: 200, y: 250, width: 200, height: 160, rotation: 0,
      style: { fillColor: "none" }, structureFormat: "smiles", structure: "", atoms, bonds, superatoms: [], rGroups: []
    };
    const base = createPhase4Document("ZnCl2 imidazoles");
    const document = applyPatches(base, [
      { op: "addObject", pageId: base.pages[0].id, object: molecule },
      { op: "setSelection", pageId: base.pages[0].id, objectIds: [molecule.id] }
    ]);

    const relaid = moleculeById(applyNativeMoleculeEngineRelayout(document, molecule.id, relayoutMolfile2D), molecule.id);
    const covalent = relaid.bonds.filter((bond) => bond.display?.bondStyle !== "dashed").map((bond) => moleculeBondLength(relaid, bond.id));
    const L = covalent.reduce((sum, value) => sum + value, 0) / covalent.length;
    ["b_cl1", "b_cl2"].forEach((bondId) => expect(Math.abs(moleculeBondLength(relaid, bondId) - L) / L).toBeLessThan(0.15));
    relaid.atoms.forEach((atom, index) => {
      relaid.atoms.slice(index + 1).forEach((other) => {
        expect(Math.hypot(atom.x - other.x, atom.y - other.y), `${atom.id}/${other.id}`).toBeGreaterThan(L * 0.5);
      });
    });
  });
});

describe("dative donors and their hydrogens", () => {
  function complexDocument(kind: "imidazole" | "amine"): { document: ChemDraftDocument; objectId: string } {
    const atoms: MoleculeAtom[] = kind === "imidazole"
      ? [
          { id: "n1", element: "N", x: 100, y: 100, formalCharge: 0 },
          { id: "c2", element: "C", x: 130, y: 80, formalCharge: 0 },
          { id: "n3", element: "N", x: 160, y: 100, formalCharge: 0 },
          { id: "c4", element: "C", x: 150, y: 135, formalCharge: 0 },
          { id: "c5", element: "C", x: 110, y: 135, formalCharge: 0 },
          { id: "zn", element: "Zn", x: 70, y: 70, formalCharge: 0 }
        ]
      : [
          { id: "c1", element: "C", x: 100, y: 100, formalCharge: 0 },
          { id: "n1", element: "N", x: 130, y: 100, formalCharge: 0 },
          { id: "zn", element: "Zn", x: 160, y: 100, formalCharge: 0 }
        ];
    const bonds: MoleculeBond[] = kind === "imidazole"
      ? [
          { id: "b1", fromAtomId: "n1", toAtomId: "c2", order: "single" },
          { id: "b2", fromAtomId: "c2", toAtomId: "n3", order: "double" },
          { id: "b3", fromAtomId: "n3", toAtomId: "c4", order: "single" },
          { id: "b4", fromAtomId: "c4", toAtomId: "c5", order: "double" },
          { id: "b5", fromAtomId: "c5", toAtomId: "n1", order: "single" },
          { id: "b_zn", fromAtomId: "n1", toAtomId: "zn", order: "single" }
        ]
      : [
          { id: "b1", fromAtomId: "c1", toAtomId: "n1", order: "single" },
          { id: "b_zn", fromAtomId: "n1", toAtomId: "zn", order: "single" }
        ];
    const molecule: MoleculeObject = {
      id: `mol_${kind}`, type: "molecule", x: 60, y: 60, width: 120, height: 90, rotation: 0,
      style: { fillColor: "none" }, structureFormat: "smiles", structure: "", atoms, bonds, superatoms: [], rGroups: []
    };
    const base = createPhase4Document("Dative donors");
    const document = applyPatches(base, [
      { op: "addObject", pageId: base.pages[0].id, object: molecule },
      { op: "setSelection", pageId: base.pages[0].id, objectIds: [molecule.id] }
    ]);
    return { document, objectId: molecule.id };
  }
  const hydrogenCount = (molecule: MoleculeObject) => Number((/H(\d*)/.exec(molecule.chemistry?.formula ?? "")?.[1] ?? (molecule.chemistry?.formula?.includes("H") ? "1" : "0")) || 0);
  const makeDative = (document: ChemDraftDocument, objectId: string) =>
    applyNativeBondDisplayStyleTarget(document, { objectId, kind: "bond", bondId: "b_zn", fromAtomId: "n1", toAtomId: "zn", distanceToPointer: 0 }, "dashed");

  it("an imidazole N–H donating to zinc loses its proton: label N, one fewer H in the formula, still neutral", () => {
    const { document, objectId } = complexDocument("imidazole");
    // Solid N–Zn as the reference: the nitrogen has three covalent bonds and no hydrogen.
    const solid = makeDative(document, objectId);
    // Turning that bond dative must NOT give the hydrogen back — the dashed bond is imidazolate binding.
    const reference = applyNativeBondDisplayStyleTarget(solid, { objectId, kind: "bond", bondId: "b_zn", fromAtomId: "n1", toAtomId: "zn", distanceToPointer: 0 }, "bold");
    const dative = moleculeById(solid, objectId);
    const bold = moleculeById(reference, objectId);
    expect(hydrogenCount(dative)).toBe(hydrogenCount(bold));
    expect(dative.atoms.find((atom) => atom.id === "n1")?.formalCharge).toBe(0);
    // The SMILES agrees with the formula: reparsed through OpenChemLib, the dative form has the
    // same composition as the solid-bonded form (no hydrogen invented for the nitrogen).
    const reparse = (smiles: string) => OCL.Molecule.fromSmiles(smiles).getMolecularFormula().formula;
    expect(reparse(nativeSingleBondGraphSmiles(dative.atoms, dative.bonds)))
      .toBe(reparse(nativeSingleBondGraphSmiles(bold.atoms, bold.bonds)));
    expect(nativeMoleculeInvalidAtomStates(dative)).toEqual([]);
  });

  it("an amine NH2 donating to zinc keeps both hydrogens", () => {
    const { document, objectId } = complexDocument("amine");
    const dativeDocument = makeDative(document, objectId);
    // The hand-built fixture carries no chemistry until an edit refreshes it, so the solid
    // reference is the same bond with a bold style rather than the raw fixture.
    const solid = moleculeById(applyNativeBondDisplayStyleTarget(dativeDocument, { objectId, kind: "bond", bondId: "b_zn", fromAtomId: "n1", toAtomId: "zn", distanceToPointer: 0 }, "bold"), objectId);
    const dative = moleculeById(dativeDocument, objectId);
    // Solid C–N–Zn leaves one H on the nitrogen; the dative bond frees a slot, so NH2.
    expect(hydrogenCount(dative)).toBe(hydrogenCount(solid) + 1);
  });
});

describe("clipboard and chemistry review regressions", () => {
  // A lone neutral D or T is one atom, a radical (D•, T•; owner decision 2026-11-23): the bare
  // isotope, as RDKit reads the molfile's zero-valence D/T; a charged one is the bare ion.
  it.each([["D", 0, "[2H]"], ["T", 0, "[3H]"], ["D", 1, "[2H+]"], ["T", -1, "[3H-]"]] as const)(
    "spells isotope label %s with charge %s as %s", (element, formalCharge, expected) => {
      const molecule = createNativeSingleBondMolecule(createPhase4Document("Isotope"), { x: 200, y: 200 });
      molecule.atoms = [{ ...molecule.atoms[0], element, formalCharge }];
      molecule.bonds = [];
      expect(nativeSingleBondGraphSmiles(molecule.atoms, molecule.bonds)).toBe(expected);
      expect(nativeMoleculeUnspellableLabels(molecule)).toEqual([]);
    }
  );

  it("counts D and T in the formula and mass, matching the SMILES spelling", () => {
    const seeded = insertNativeSingleBondMolecule(createPhase4Document("Deuterated"), { x: 200, y: 200 });
    const labeled = applyNativeAtomElementTarget(
      seeded,
      { objectId: selectedMolecule(seeded).id, kind: "atom", atomId: "atom_002", distanceToPointer: 0 },
      "D"
    );
    const molecule = selectedMolecule(labeled);
    expect(molecule.atoms[1].element).toBe("D");
    expect(molecule.chemistry).toMatchObject({ formula: "CH3D" });
    expect(molecule.chemistry?.averageMass).toBeCloseTo(12.011 + 3 * 1.008 + 2.014, 2);
  });

  it("keeps a merged molecule inside the group that held the absorbed one", () => {
    const withLigand = insertNativeSingleBondMolecule(createPhase4Document("Grouped Merge"), { x: 300, y: 300 });
    const ligand = selectedMolecule(withLigand);
    const znText = insertNativeTextObject(withLigand, { x: 460, y: 300 }, "Zn");
    const znTextObject = znText.pages[0].objects.find((object) => object.type === "text");
    const converted = convertNativeTextObjectToAtom(znText, znTextObject?.id ?? "");
    const znMolecule = converted.pages[0].objects.find((object): object is MoleculeObject =>
      object.type === "molecule" && object.atoms.some((atom) => atom.element === "Zn")
    );
    if (!znMolecule) {
      throw new Error("Expected zinc molecule object.");
    }
    const grouped = groupSelectedDocumentObjects(applyPatch(converted, {
      op: "setSelection", pageId: converted.pages[0].id, objectIds: [ligand.id, znMolecule.id]
    }));
    const group = grouped.pages[0].objects.find((object): object is GroupObject => object.type === "group");
    expect(group?.childObjectIds).toEqual(expect.arrayContaining([ligand.id, znMolecule.id]));

    const bonded = applyFreeformSingleBondToolAtPoint(
      grouped, ligand.id, "atom_002", { x: znMolecule.atoms[0].x, y: znMolecule.atoms[0].y }, { bondStyle: "dashed" }
    );
    const mergedGroup = bonded.pages[0].objects.find((object): object is GroupObject => object.type === "group");
    // The absorbed id is replaced by the host, once — no dangling child.
    expect(mergedGroup?.childObjectIds).toEqual([ligand.id]);
    expect(bonded.pages[0].objects.some((object) => object.id === znMolecule.id)).toBe(false);
  });

  it("refuses aluminium in 3D even though it sits in the covalent valence table", () => {
    const seeded = setNativeAtomElement(
      insertNativeSingleBondMolecule(createPhase4Document("Alane"), { x: 200, y: 200 }), "atom_002", "Al"
    );
    expect(nativeMoleculeUnmodeledMetalElements(selectedMolecule(seeded))).toEqual(["Al"]);
  });

  it("keeps a dashed double bond's valence and formula", () => {
    const seeded = setNativeAtomElement(
      insertNativeSingleBondMolecule(createPhase4Document("Dashed carbonyl"), { x: 200, y: 200 }),
      "atom_002", "O"
    );
    const molecule = selectedMolecule(seeded);
    const document = applyPatch(seeded, {
      op: "updateObject", objectId: molecule.id,
      changes: { bonds: [{ ...molecule.bonds[0], order: "double", display: { bondStyle: "dashed" } }] }
    });
    // Fragment reconstruction refreshes the formula using the app's own valence count.
    const payload = createSelectionClipboardPayload(selectDocumentObjects(document, document.pages[0].id, []), [{
      objectId: molecule.id, atomIds: molecule.atoms.map((atom) => atom.id), bondIds: []
    }])!;
    const carbonyl = payload.objects[0] as MoleculeObject;
    expect(nativeAtomValidationState(carbonyl.atoms[1], carbonyl.bonds)).toMatchObject({ valenceUsed: 2 });
    expect(atomDisplayLabel(carbonyl.atoms[1], carbonyl.bonds, undefined, carbonyl.atoms)).toBe("O");
    expect(carbonyl.chemistry?.formula).toBe("CH2O");
  });

  it.each([false, true])("keeps charge and radical marks when copying a molecule (fragment: %s)", (fragment) => {
    for (const spec of [-1, { kind: "radical-dot" as const }] as const) {
      const seeded = setNativeAtomElement(
        insertNativeSingleBondMolecule(createPhase4Document("Marked clipboard"), { x: 200, y: 200 }),
        "atom_002", "O"
      );
      const molecule = selectedMolecule(seeded);
      const marked = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(seeded, spec, {
        objectId: molecule.id, kind: "atom", atomId: "atom_002", distanceToPointer: 0
      }));
      const document = selectDocumentObjects(marked, marked.pages[0].id, fragment ? [] : [molecule.id]);
      const payload = createSelectionClipboardPayload(document, fragment ? [
        { objectId: molecule.id, atomIds: ["atom_002"], bondIds: [] }
      ] : []);
      expect(payload?.objects.filter((object) => object.type === "electron-mark")).toHaveLength(1);
      const parsedPayload = parseSelectionClipboardPayload(serializeSelectionClipboardPayload(payload!))!;
      // A clipboard need not put the molecule before its marks.
      parsedPayload.objects.reverse();
      const beforeReconcile = pasteSelectionClipboardPayload(document, parsedPayload, { x: 480, y: 420 });
      const pasted = reconcileNativeChargeMarks(beforeReconcile);
      const copied = pasted.pages[0].objects.find((object): object is MoleculeObject =>
        object.type === "molecule" && object.id !== molecule.id
      )!;
      const oxygen = copied.atoms.find((atom) => atom.element === "O")!;
      expect(beforeReconcile.pages[0].objects.some((object) => object.type === "electron-mark" &&
        object.anchor.kind === "atom" && object.anchor.objectId === copied.id && object.anchor.atomId === oxygen.id
      )).toBe(true);
      expect(oxygen).toMatchObject(typeof spec === "number"
        ? { formalCharge: -1, markCharge: -1 }
        : { formalCharge: 0, markRadicals: 1 });
      expect(pasted.pages[0].objects.filter((object) => object.type === "electron-mark" &&
        object.anchor.kind === "atom" && object.anchor.objectId === copied.id && object.anchor.atomId === oxygen.id
      )).toHaveLength(1);
      expect(reconcileNativeChargeMarks(pasted)).toBe(pasted);
    }
  });

  it("copies whole objects and fragments together without duplicating a whole selected molecule", () => {
    const seeded = insertNativeSingleBondMolecule(createPhase4Document("Mixed clipboard"), { x: 200, y: 200 });
    const molecule = selectedMolecule(seeded);
    const document = insertNativeTextObject(seeded, { x: 100, y: 100 }, "Caption");
    const fragment = { objectId: molecule.id, atomIds: ["atom_002"], bondIds: [] };
    const payload = createSelectionClipboardPayload(document, [fragment])!;
    expect(payload.objects.map((object) => object.type)).toEqual(["text", "molecule"]);
    expect((payload.objects[1] as MoleculeObject).atoms).toHaveLength(1);
    const whole = selectDocumentObjects(document, document.pages[0].id, [...document.selection.objectIds, molecule.id]);
    const wholePayload = createSelectionClipboardPayload(whole, [fragment])!;
    expect(wholePayload.objects.filter((object) => object.type === "molecule")).toHaveLength(1);
    expect((wholePayload.objects.find((object) => object.type === "molecule") as MoleculeObject).atoms).toHaveLength(2);
  });

  it("cleans up a Ph nickname through the real OCL adapter without changing the label", () => {
    const seeded = insertNativeSingleBondMolecule(createPhase4Document("Nickname cleanup"), { x: 200, y: 200 });
    const molecule = selectedMolecule(seeded);
    const document = applyNativeAtomElementTarget(seeded, {
      objectId: molecule.id, kind: "atom", atomId: "atom_002", distanceToPointer: 0
    }, "Ph", { literal: true });
    expect(moleculeById(document, molecule.id).atoms[1].element).toBe("Ph");
    const cleaned = moleculeById(applyNativeMoleculeEngineRelayout(document, molecule.id, relayoutMolfile2D), molecule.id);
    expect(cleaned.atoms.map(({ element, formalCharge, labelLiteral }) => ({ element, formalCharge, labelLiteral })))
      .toEqual(moleculeById(document, molecule.id).atoms.map(({ element, formalCharge, labelLiteral }) => ({ element, formalCharge, labelLiteral })));
    expect(cleaned.bonds).toEqual(moleculeById(document, molecule.id).bonds);
    expect(cleaned.atoms.every((atom) => Number.isFinite(atom.x) && Number.isFinite(atom.y))).toBe(true);
  });

  it.each(["D", "T"])("cleans up a molecule with a %s atom through the real OCL adapter", (isotope) => {
    // The writer now emits D/T verbatim and OCL hands back plain H for them; the label survives.
    const seeded = insertNativeSingleBondMolecule(createPhase4Document("Isotope cleanup"), { x: 200, y: 200 });
    const molecule = selectedMolecule(seeded);
    const document = applyNativeAtomElementTarget(seeded, {
      objectId: molecule.id, kind: "atom", atomId: "atom_002", distanceToPointer: 0
    }, isotope);
    expect(moleculeById(document, molecule.id).atoms[1].element).toBe(isotope);
    const cleaned = moleculeById(applyNativeMoleculeEngineRelayout(document, molecule.id, relayoutMolfile2D), molecule.id);
    expect(cleaned.atoms.map((atom) => atom.element)).toEqual(["C", isotope]);
    expect(cleaned.atoms.every((atom) => Number.isFinite(atom.x) && Number.isFinite(atom.y))).toBe(true);
  });

  it("grows an ordinary bond when the foreign drop target has no editable graph", () => {
    const seeded = insertNativeSingleBondMolecule(createPhase4Document("Foreign preview"), { x: 200, y: 200 });
    const molecule = selectedMolecule(seeded);
    const foreign = createNativeSingleBondMolecule(seeded, { x: 400, y: 300 });
    foreign.bonds[0].toAtomId = "missing-preview-atom";
    const document = applyPatch(seeded, { op: "addObject", pageId: seeded.pages[0].id, object: foreign });
    const grown = applyFreeformSingleBondToolAtPoint(document, molecule.id, "atom_002", foreign.atoms[0]);
    expect(moleculeById(grown, molecule.id).atoms).toHaveLength(3);
    expect(moleculeById(grown, molecule.id).bonds).toHaveLength(2);
    expect(moleculeById(grown, foreign.id)).toEqual(foreign);
  });
});

// Aromatic bonds (MOL/RXN type 4, CDXML Order=1.5, a Ketcher V3000 save) used to be counted two
// ways: the formula/valence copy in document-workflow-core took 1 per bond (benzene stored C6H12,
// and the carbonyl hotkey put a C=O straight onto a ring carbon: C1(=O)CCCCC1), while layout-engine's
// label copy took 1.5 (pyrrole's N–H drew as a bare N). Both now count one resolution: each
// aromatic bond at its Kekulé order, computed once per molecule in layout-engine.
describe("aromatic bond orders: one count for the formula, the label and the valence check", () => {
  const formulaHydrogens = (formula: string): number => {
    const match = formula.match(/H(\d*)/);
    return match ? (match[1] ? Number(match[1]) : 1) : 0;
  };
  const labelHydrogens = (label: string | undefined): number => {
    const match = label?.match(/H(\d*)/);
    return match ? (match[1] ? Number(match[1]) : 1) : 0;
  };
  const visibleCarbons = (atoms: readonly MoleculeAtom[]): MoleculeAtom[] =>
    atoms.map((atom) => (atom.element === "C" ? { ...atom, labelVisible: true } : atom));
  const fixtureMolecule = (fixture: Pick<AromaticFixture, "atoms">, bonds: readonly MoleculeBond[], id = "mol_fixture"): MoleculeObject => ({
    id,
    type: "molecule",
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    rotation: 0,
    style: {},
    structureFormat: "molfile-v2000",
    structure: "",
    atoms: fixture.atoms.map((atom) => ({ ...atom, x: 200 + atom.x * 3, y: 200 + atom.y * 3 })),
    bonds: [...bonds],
    superatoms: [],
    rGroups: []
  });
  /** Paste the fixture as a V2000 molfile, so its ring bonds arrive as type 4 exactly as a user's would. */
  const pasted = (fixture: Pick<AromaticFixture, "atoms">, bonds: readonly MoleculeBond[]): ChemDraftDocument => {
    const molfile = rawMolfileFixture(fixture.atoms, bonds);
    return insertNativeMolfileMolecule(createPhase4Document("Aromatic paste"), { x: 240, y: 240 }, molfile, "molfile-v2000");
  };
  const reparsedFormula = (smiles: string): string => OCL.Molecule.fromSmiles(smiles).getMolecularFormula().formula;
  const cases = aromaticFixtures.map((fixture) => [fixture.name, fixture] as const);
  // These fixture labels explicitly identify the H inferred from an otherwise unhinted N.
  // Five-ring inference and six-ring closed-shell exceptions now both require a badge.
  const inferredNitrogenIds = (fixture: AromaticFixture): string[] =>
    Object.entries(fixture.heteroatomLabels).filter(([, label]) => label === "NH").map(([id]) => id);

  it.each(cases)("%s: the formula is the chemist's formula", (_name, fixture) => {
    expect(nativeSingleBondGraphMetadata(fixture.atoms, fixture.aromatic).formula).toBe(fixture.formula);
  });

  it.each(cases)("%s: a type-4 MOL paste stores that formula and badges only inferred N–H", (_name, fixture) => {
    const molecule = selectedMolecule(pasted(fixture, fixture.aromatic));
    expect(molecule.bonds.some((bond) => bond.order === "aromatic")).toBe(true);
    expect(molecule.chemistry?.formula).toBe(fixture.formula);
    const states = nativeMoleculeInvalidAtomStates(molecule);
    expect(states).toHaveLength(inferredNitrogenIds(fixture).length);
    for (const state of states) expect(state).toMatchObject({ element: "N", tautomerGuessed: true });
  });

  it.each(cases)("%s: the drawn labels carry exactly the formula's hydrogens", (_name, fixture) => {
    const atoms = visibleCarbons(fixture.atoms);
    const drawn = atoms.reduce(
      (sum, atom) => sum + labelHydrogens(atomDisplayLabel(atom, fixture.aromatic, DefaultNativeDrawingStyle, atoms)),
      0
    );
    const formula = nativeSingleBondGraphMetadata(atoms, fixture.aromatic).formula ?? "";
    expect(formula).toBe(fixture.formula);
    expect(drawn).toBe(formulaHydrogens(formula));
    for (const [atomId, label] of Object.entries(fixture.heteroatomLabels)) {
      const atom = atoms.find((candidate) => candidate.id === atomId)!;
      expect(atomDisplayLabel(atom, fixture.aromatic, DefaultNativeDrawingStyle, atoms), atomId).toBe(label);
    }
  });

  it.each(cases)("%s: only unstated N–H is badged (S, O, fused and C=O carbons stay valid)", (_name, fixture) => {
    const guessed = inferredNitrogenIds(fixture);
    for (const atom of fixture.atoms) {
      expect(nativeAtomValidationState(atom, fixture.aromatic, atom.formalCharge, fixture.atoms), atom.id)
        .toMatchObject(guessed.includes(atom.id) ? { valid: false, tautomerGuessed: true } : { valid: true });
    }
    expect(nativeSingleBondGraphMetadata(fixture.atoms, fixture.aromatic).warnings.map(({ code, objectId }) => ({ code, objectId })))
      .toEqual(guessed.map((objectId) => ({ code: "chemistry.aromatic_tautomer_guessed", objectId })));
  });

  it.each(cases)("%s: the Kekulé form counts exactly as before, and both SMILES reparse to the formula", (_name, fixture) => {
    const { warnings, ...aromaticMetadata } = nativeSingleBondGraphMetadata(fixture.atoms, fixture.aromatic);
    const { warnings: kekuleWarnings, ...kekuleMetadata } = nativeSingleBondGraphMetadata(fixture.atoms, fixture.kekule);
    expect(aromaticMetadata).toEqual(kekuleMetadata);
    expect(warnings).toHaveLength(inferredNitrogenIds(fixture).length);
    expect(kekuleWarnings).toEqual([]);
    expect(reparsedFormula(nativeSingleBondGraphSmiles(fixture.atoms, fixture.aromatic))).toBe(fixture.formula);
    expect(reparsedFormula(nativeSingleBondGraphSmiles(fixture.atoms, fixture.kekule))).toBe(fixture.formula);
    for (const atom of visibleCarbons(fixture.atoms)) {
      expect(atomDisplayLabel(atom, fixture.aromatic, DefaultNativeDrawingStyle, fixture.atoms))
        .toBe(atomDisplayLabel(atom, fixture.kekule, DefaultNativeDrawingStyle, fixture.atoms));
    }
  });

  it("puts the carbonyl hotkey's C=O on a new carbon, never straight onto an aromatic ring carbon", () => {
    const benzene = aromaticFixtures.find((fixture) => fixture.name === "benzene")!;
    const document = pasted(benzene, benzene.aromatic);
    const molecule = selectedMolecule(document);
    expect(molecule.chemistry?.formula).toBe("C6H6");
    const ringCarbon = molecule.atoms[0]!;

    const result = selectedMolecule(applyNativeCarbonylAtAtomTarget(document, {
      objectId: molecule.id,
      kind: "atom",
      atomId: ringCarbon.id,
      distanceToPointer: 0
    }));

    const oxygen = result.atoms.find((atom) => atom.element === "O")!;
    const carbonyl = result.bonds.find((bond) => bond.order === "double" && (bond.fromAtomId === oxygen.id || bond.toAtomId === oxygen.id))!;
    const carbonylCarbon = carbonyl.fromAtomId === oxygen.id ? carbonyl.toAtomId : carbonyl.fromAtomId;
    expect(carbonylCarbon).not.toBe(ringCarbon.id);
    expect(result.chemistry?.formula).toBe("C7H6O");
    expect(result.structureFormat).toBe("smiles");
    expect(reparsedFormula(result.structure ?? "")).toBe("C7H6O");
    expect(nativeMoleculeInvalidAtomStates(result)).toEqual([]);
  });

  it("lands methylidene on an aromatic ring carbon and warns", () => {
    const benzene = aromaticFixtures.find((fixture) => fixture.name === "benzene")!;
    const document = pasted(benzene, benzene.aromatic);
    const molecule = selectedMolecule(document);
    const target = { objectId: molecule.id, kind: "atom" as const, atomId: molecule.atoms[0]!.id, distanceToPointer: 0 };
    const grown = selectedMolecule(applyNativeAtomSproutTarget(document, target, "methylidene"));
    expect(grown.atoms).toHaveLength(molecule.atoms.length + 1);
    expect(grown.bonds.at(-1)?.order).toBe("double");
    expect(nativeMoleculeInvalidAtomStates(grown).map(state => state.atomId)).toContain(target.atomId);
  });

  it("badges every atom of an aromatic ring with no Kekulé pattern, and says why", () => {
    const ring = unresolvableAromaticRing();
    const molecule = selectedMolecule(pasted(ring, ring.bonds));
    const states = nativeMoleculeInvalidAtomStates(molecule);
    expect(states.map((state) => state.atomId).sort()).toEqual(molecule.atoms.map((atom) => atom.id).sort());
    expect(states.every((state) => state.unresolvedAromatic === true)).toBe(true);
    expect(states[0]!.invalidReason).toContain("don't resolve into single and double bonds");
    expect(states[0]!.invalidDetail).toContain("could not be resolved into alternating single and double bonds");
    // Counted single, as the SMILES writer writes it, so the stored formula and SMILES agree.
    expect(molecule.chemistry?.formula).toBe("C5H10");
    expect(molecule.chemistry?.warnings.filter((warning) => warning.code === "chemistry.unresolved_aromatic")).toHaveLength(5);
  });

  it("lets a pasted aromatic ring's bond be redrawn double without breaking its atoms", () => {
    const benzene = aromaticFixtures.find((fixture) => fixture.name === "benzene")!;
    const molecule = fixtureMolecule(benzene, benzene.aromatic);
    const redrawn = molecule.bonds.map((bond, index): MoleculeBond => (index === 0 ? { ...bond, order: "double" } : bond));
    for (const atom of molecule.atoms) {
      expect(nativeAtomValidationState(atom, redrawn, 0, molecule.atoms), atom.id).toMatchObject({ valid: true, valenceUsed: 3 });
    }
  });

  describe("typed atoms on pasted aromatic rings keep their valence in every stored or engine molfile", () => {
    const polygonMolecule = (smiles: string, id: string, literalElement: string): MoleculeObject => {
      const graph = testMoleculeFromSmiles(smiles);
      const count = graph.atoms.length;
      let literalDone = false;
      return fixtureMolecule({
        atoms: graph.atoms.map((atom, index) => {
          const literal = !literalDone && atom.element === literalElement;
          literalDone ||= literal;
          return {
            ...atom,
            x: 10 * Math.cos((2 * Math.PI * index) / count),
            y: 10 * Math.sin((2 * Math.PI * index) / count),
            ...(literal ? { labelLiteral: true } : {})
          };
        })
      }, graph.bonds, id);
    };
    const inDocument = (molecule: MoleculeObject): ChemDraftDocument => {
      const base = createPhase4Document("Aromatic literal");
      return applyPatches(base, [{ op: "addObject", pageId: base.pages[0]!.id, object: molecule }]);
    };
    /** The V2000 valence field (vvv) of the first atom line with this symbol. */
    const molfileValence = (molfile: string, symbol: string): string | undefined =>
      molfile.split("\n").slice(4).map((line) => line.trim().split(/\s+/)).find((fields) => fields[3] === symbol)?.[9];
    const identityView: ViewMatrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

    it("flatten stores a typed N's valence on a pasted pyridine", () => {
      const molecule = polygonMolecule("c1ccncc1", "mol_flat_literal", "N");
      const coords3d = molecule.atoms.flatMap((atom) => [atom.x, -atom.y, 0]);
      const outcome = flattenSpunMolecule(inDocument(molecule), molecule.id, coords3d, identityView);
      expect(outcome.status, outcome.refusalReasons.join("; ")).toBe("committed");
      const stored = outcome.document.pages[0]!.objects.find((object) => object.id === molecule.id) as MoleculeObject;
      expect(molfileValence(stored.structure, "N")).toBe("3");
      expect(outcome.warnings.filter((warning) => warning.code === "stored-structure-lossy")).toEqual([]);
    });

    it("flatten reports, rather than swallows, a typed atom's valence the stored molfile cannot carry", () => {
      // Five aromatic carbons have no Kekulé pattern, so the typed C's valence cannot be counted.
      const molecule = polygonMolecule("c1cccc1", "mol_flat_lossy", "C");
      const coords3d = molecule.atoms.flatMap((atom) => [atom.x, -atom.y, 0]);
      const outcome = flattenSpunMolecule(inDocument(molecule), molecule.id, coords3d, identityView);
      expect(outcome.status, outcome.refusalReasons.join("; ")).toBe("committed");
      const lossy = outcome.warnings.filter((warning) => warning.code === "stored-structure-lossy");
      expect(lossy).toHaveLength(1);
      expect(lossy[0]!.message).toContain("no resolved Kekulé order");
    });

    it("the engine relayout hands the engine a typed N's valence", () => {
      const molecule = polygonMolecule("c1ccncc1", "mol_relayout_literal", "N");
      const seen: string[] = [];
      applyNativeMoleculeEngineRelayout(inDocument(molecule), molecule.id, (molfile) => {
        seen.push(molfile);
        return relayoutMolfile2D(molfile);
      });
      expect(seen).toHaveLength(1);
      expect(molfileValence(seen[0]!, "N")).toBe("3");
    });
  });

  it("a CDXML file's NumHydrogens settles which ring N carries the H; without it the guess is badged", () => {
    const imidazole = (n1Attributes: string): MoleculeObject => openChemDraftPayload(`<CDXML><page id="1"><fragment id="2">
      <n id="c2" p="0 0"/><n id="n3" p="10 0" Element="7"/><n id="c4" p="14 10"/><n id="c5" p="5 16"/>
      <n id="n1" p="-4 10" Element="7" ${n1Attributes}/><n id="me" p="24 14"/>
      <b id="b1" B="c2" E="n3" Order="1.5"/><b id="b2" B="n3" E="c4" Order="1.5"/><b id="b3" B="c4" E="c5" Order="1.5"/>
      <b id="b4" B="c5" E="n1" Order="1.5"/><b id="b5" B="n1" E="c2" Order="1.5"/><b id="b6" B="c4" E="me"/>
    </fragment></page></CDXML>`).document!.pages[0]!.objects[0] as MoleculeObject;
    const nitrogens = (molecule: MoleculeObject) => molecule.atoms.filter((atom) => atom.element === "N");

    const stated = imidazole('NumHydrogens="1"');
    expect(nativeSingleBondGraphMetadata(stated.atoms, stated.bonds)).toMatchObject({ formula: "C4H6N2", warnings: [] });
    expect(nativeMoleculeInvalidAtomStates(stated)).toEqual([]);
    const [n3, n1] = nitrogens(stated);
    expect(atomDisplayLabel(n1!, stated.bonds, undefined, stated.atoms)).toBe("NH");
    expect(atomDisplayLabel(n3!, stated.bonds, undefined, stated.atoms)).toBe("N");

    const silent = imidazole("");
    expect(nativeSingleBondGraphMetadata(silent.atoms, silent.bonds).formula).toBe("C4H6N2");
    const states = nativeMoleculeInvalidAtomStates(silent);
    expect(states.map((state) => state.atomId).sort()).toEqual(nitrogens(silent).map((atom) => atom.id).sort());
    expect(states.every((state) => state.tautomerGuessed === true)).toBe(true);
    expect(states[0]!.invalidReason).toContain("hydrogen count guessed");
    expect(states[0]!.invalidDetail).toContain("hydrogen count was guessed");
  });

  it.each(["methyl", "dative"] as const)("clears a CDXML pyrrole NumHydrogens hint when adding a %s bond", (kind) => {
    const opened = openChemDraftPayload(`<CDXML><page id="1"><fragment id="2">
      <n id="n" p="100 100" Element="7" NumHydrogens="1"/>
      <n id="c1" p="120 100"/><n id="c2" p="125 120"/><n id="c3" p="110 130"/><n id="c4" p="95 120"/>
      <b id="b1" B="n" E="c1" Order="1.5"/><b id="b2" B="c1" E="c2" Order="1.5"/>
      <b id="b3" B="c2" E="c3" Order="1.5"/><b id="b4" B="c3" E="c4" Order="1.5"/>
      <b id="b5" B="c4" E="n" Order="1.5"/>
    </fragment></page></CDXML>`).document!;
    const molecule = opened.pages[0]!.objects[0] as MoleculeObject;
    const nitrogen = molecule.atoms.find((atom) => atom.element === "N")!;
    expect(nitrogen.hydrogenCount).toBe(1);
    let edited: ChemDraftDocument;
    if (kind === "methyl") {
      edited = applySingleBondToolAtNativeAtom(opened, {
        objectId: molecule.id, kind: "atom", atomId: nitrogen.id, distanceToPointer: 0
      });
    } else {
      const zinc = { id: "added-zinc", element: "Zn", x: nitrogen.x - 60, y: nitrogen.y - 60, formalCharge: 0 };
      const withZinc = applyPatches(opened, [{
        op: "updateObject", objectId: molecule.id, changes: { atoms: [...molecule.atoms, zinc] }
      }]);
      edited = applyFreeformSingleBondToolAtPoint(withZinc, molecule.id, nitrogen.id, zinc, { bondStyle: "dashed" });
    }
    const after = edited.pages[0]!.objects.find((object) => object.id === molecule.id) as MoleculeObject;
    expect(after.bonds).toHaveLength(6);
    expect(after.atoms.find((atom) => atom.id === nitrogen.id)!.hydrogenCount).toBeUndefined();
    expect(nativeMoleculeInvalidAtomStates(after)).toEqual([]);
    expect(after.chemistry?.warnings).toEqual([]);
    expect(after.chemistry?.formula).toBe(kind === "methyl" ? "C5H7N" : "C4H4NZn");
    expect(atomDisplayLabel(after.atoms.find((atom) => atom.id === nitrogen.id)!, after.bonds, undefined, after.atoms)).toBe("N");
  });

  it("a copied N plus one neighbour of a CDXML pyrrole pastes as NH2 with no stated-count badge", () => {
    const opened = openChemDraftPayload(`<CDXML><page id="1"><fragment id="2">
      <n id="n" p="100 100" Element="7" NumHydrogens="1"/>
      <n id="c1" p="120 100"/><n id="c2" p="125 120"/><n id="c3" p="110 130"/><n id="c4" p="95 120"/>
      <b id="b1" B="n" E="c1" Order="1.5"/><b id="b2" B="c1" E="c2" Order="1.5"/>
      <b id="b3" B="c2" E="c3" Order="1.5"/><b id="b4" B="c3" E="c4" Order="1.5"/>
      <b id="b5" B="c4" E="n" Order="1.5"/>
    </fragment></page></CDXML>`).document!;
    const molecule = opened.pages[0]!.objects[0] as MoleculeObject;
    const nitrogen = molecule.atoms.find((atom) => atom.element === "N")!;
    expect(nitrogen.hydrogenCount).toBe(1);
    const bond = molecule.bonds.find((candidate) => candidate.fromAtomId === nitrogen.id || candidate.toAtomId === nitrogen.id)!;
    const neighbour = bond.fromAtomId === nitrogen.id ? bond.toAtomId : bond.fromAtomId;
    const lasso = createSelectionClipboardPayload(opened, [{ objectId: molecule.id, atomIds: [nitrogen.id, neighbour], bondIds: [bond.id] }])!;
    // The same fragment as a payload built elsewhere (another window, an older build) that never
    // went through the fragment rebuild: the stale count arrives on the atom and must still go.
    const lassoFragment = lasso.objects[0] as MoleculeObject;
    const raw = structuredClone(lasso);
    (raw.objects[0] as MoleculeObject).atoms = lassoFragment.atoms.map((atom) =>
      atom.element === "N" ? { ...atom, hydrogenCount: 1 } : atom);

    for (const payload of [lasso, raw]) {
      const pasted = pasteSelectionClipboardPayload(opened, payload, { x: 300, y: 300 }).pages[0]!.objects.at(-1) as MoleculeObject;
      const pastedNitrogen = pasted.atoms.find((atom) => atom.element === "N")!;
      expect(pasted.atoms).toHaveLength(2);
      expect(pastedNitrogen.hydrogenCount).toBeUndefined();
      // Its one bond leaves to the right, so the hydrogens lead: H2N, two of them, no stale count.
      expect(atomDisplayLabel(pastedNitrogen, pasted.bonds, undefined, pasted.atoms)).toBe("H2N");
      expect(pasted.chemistry?.formula).toBe("CH5N");
      const states = nativeMoleculeInvalidAtomStates(pasted);
      expect(states.some((state) => state.invalidReason?.includes("NumHydrogens"))).toBe(false);
      // What remains is the cut ring itself: the kept bond is still marked aromatic and is
      // counted single, which the unresolved-aromatic rule flags on both of its atoms.
      expect(states.every((state) => state.unresolvedAromatic === true)).toBe(true);
    }
  });

  it("the stated-count check badges a disagreeing count on an atom with no aromatic bond", () => {
    // Owner ruling (1.2.3): such a count is the source's count for the atom, kept and badged.
    const graph = testMoleculeFromSmiles("CN");
    const atoms = graph.atoms.map((atom) => (atom.element === "N" ? { ...atom, hydrogenCount: 1 } : atom));
    const molecule = { ...fixtureMolecule(graph, graph.bonds, "mol_stated_hint"), atoms };
    const nitrogen = atoms.find((atom) => atom.element === "N")!;
    expect(nativeMoleculeInvalidAtomStates(molecule)).toEqual([expect.objectContaining({
      atomId: nitrogen.id, statedHydrogens: { stated: 1, derived: 2 }, invalidReason: "N states 1 H, but its bonds and charge give 2."
    })]);
    // An agreeing count is no problem at all.
    const agreeing = { ...molecule, atoms: graph.atoms.map((atom) => (atom.element === "N" ? { ...atom, hydrogenCount: 2 } : atom)) };
    expect(nativeMoleculeInvalidAtomStates(agreeing)).toEqual([]);
  });

  it("relabeling an atom to another element drops a hydrogen count stated for the old one", () => {
    const graph = testMoleculeFromSmiles("c1c[nH]cn1");
    const molecule = fixtureMolecule(graph, graph.bonds, "mol_relabel_hint");
    const base = createPhase4Document("Relabel");
    const document = applyPatches(base, [{ op: "addObject", pageId: base.pages[0]!.id, object: molecule }]);
    const target = { objectId: molecule.id, kind: "atom" as const, atomId: "a2", distanceToPointer: 0 };
    expect(molecule.atoms[2]!.hydrogenCount).toBe(1);
    const atomAfter = (next: ChemDraftDocument): MoleculeAtom =>
      (next.pages[0]!.objects.find((object) => object.id === molecule.id) as MoleculeObject).atoms
        .find((atom) => atom.id === "a2")!;
    expect(atomAfter(applyNativeAtomElementTarget(document, target, "C")).hydrogenCount).toBeUndefined();
    // Typing the label drawn for it ("NH", its stated H included) says nothing new: still the atom
    // the count was stated for, so the commit changes nothing (master decision 2026-11-22, refined).
    expect(atomDisplayLabel(molecule.atoms[2]!, molecule.bonds, undefined, molecule.atoms)).toBe("NH");
    const same = commitNativeAtomLabelTarget(document, target, "NH", { literal: true, replaceElement: true });
    expect(same.document).toBe(document);
    expect(atomAfter(same.document)).toMatchObject({ element: "N", hydrogenCount: 1 });
    expect(atomAfter(same.document).labelLiteral).toBeUndefined();
    // Typed text that differs from the drawn label wins, even as the same element: a literal "N" drops
    // the count. The ring then kekulizes only with the H guessed onto the other N, which is badged.
    const typedN = applyNativeAtomElementTarget(document, target, "N", { literal: true });
    const retyped = atomAfter(typedN);
    expect(retyped).toMatchObject({ element: "N", labelLiteral: true });
    expect(retyped.hydrogenCount).toBeUndefined();
    const typedMolecule = typedN.pages[0]!.objects.find((object) => object.id === molecule.id) as MoleculeObject;
    const otherNitrogen = typedMolecule.atoms.find((atom) => atom.element === "N" && atom.id !== "a2")!;
    expect(nativeMoleculeInvalidAtomStates(typedMolecule)).toEqual([expect.objectContaining({ atomId: otherNitrogen.id, tautomerGuessed: true })]);
  });

  it("allows a bond-order edit on an imported CH3 and validates the new H count", () => {
    const graph = testMoleculeFromSmiles("CC");
    const molecule = fixtureMolecule({ atoms: graph.atoms.map((atom) => ({ ...atom, hydrogenCount: 3 })) }, graph.bonds);
    const base = createPhase4Document("Imported ethane");
    const document = applyPatches(base, [{ op: "addObject", pageId: base.pages[0]!.id, object: molecule }]);
    const bond = molecule.bonds[0]!;
    const next = applyNativeMoleculeBondOrderValueTarget(document, {
      objectId: molecule.id, kind: "bond", bondId: bond.id,
      fromAtomId: bond.fromAtomId, toAtomId: bond.toAtomId, distanceToPointer: 0
    }, "double");
    const edited = next.pages[0]!.objects[0] as MoleculeObject;
    expect(edited.bonds[0]!.order).toBe("double");
    expect(edited.atoms.every((atom) => atom.hydrogenCount === undefined)).toBe(true);
    expect(edited.chemistry?.formula).toBe("C2H4");
    expect(nativeMoleculeInvalidAtomStates(edited)).toEqual([]);
  });

  it("keeps one implementation: document-workflow-core re-exports layout-engine's helpers", () => {
    const shared = [
      "atomBondOrderUsageMap",
      "nativeAtomBondOrderUsage",
      "nativeBondOrderResolution",
      "nativeBondOrderValue",
      "nativeBondValenceContribution",
      "nativeElementFromAtomLabel",
      "nativeElementSymbols",
      "normalizeNativeAtomElementLabel",
      "clamp",
      "distance"
    ] as const;
    for (const name of shared) {
      expect(workflowCore[name], name).toBe(layoutEngine[name]);
    }
  });

  it("writes a text-typed furan O with molfile valence 2 in the app's own molfiles, not 1.5 per bond's 3", () => {
    const furan = aromaticFixtures.find((fixture) => fixture.name === "furan")!;
    const molecule = fixtureMolecule(furan, furan.aromatic);
    const literal = { ...molecule, atoms: molecule.atoms.map((atom) => (atom.id === "a0" ? { ...atom, labelLiteral: true } : atom)) };
    const oxygenLine = (molfile: string): string => {
      const lines = molfile.split("\n");
      return lines[lines.findIndex((line) => line.includes("V2000")) + 1]!;
    };
    expect(oxygenLine(stereoPerceptionMolfile(literal)).slice(48, 51)).toBe("  2");

    const base = createPhase4Document("Literal furan");
    const pageId = base.pages[0]!.id;
    const document = applyPatches(
      base,
      [
        { op: "addObject", pageId, object: literal },
        { op: "setSelection", pageId, objectIds: [literal.id] }
      ],
      { now: "2026-05-29T00:00:00.000Z" }
    );
    const warnings: string[] = [];
    expect(oxygenLine(copyAsMolfile(document, "v2000", warnings)!).slice(48, 51)).toBe("  2");
    expect(copyAsMolfile(document, "v3000", warnings)).toMatch(/ O [^\n]* VAL=2\n/);
    expect(warnings.filter((warning) => warning.includes("Kekulé"))).toEqual([]);
  });
});

describe("ring placement chemistry warnings", () => {
  const L = nativeBondLengthPx;
  type GuardAtom = readonly [id: string, element: string, x: number, y: number, formalCharge?: number];
  type GuardBond = readonly [from: string, to: string, order?: "single" | "double"];

  // One hand-drawn molecule on its own page; its chemistry is derived from the graph so formula
  // comparisons are honest.
  function guardDocument(atoms: readonly GuardAtom[], bonds: readonly GuardBond[]): { document: ChemDraftDocument; molecule: MoleculeObject } {
    const seed = insertNativeSingleBondMolecule(createPhase4Document("Ring valence guard"), { x: 300, y: 300 });
    const base = selectedMolecule(seed);
    const graphAtoms = atoms.map(([id, element, x, y, formalCharge]) => ({ id, element, x, y, formalCharge: formalCharge ?? 0 }));
    const graphBonds = bonds.map(([fromAtomId, toAtomId, order], index) => ({
      id: `gb${index + 1}`, fromAtomId, toAtomId, order: order ?? "single" as const
    }));
    const molecule: MoleculeObject = {
      ...base,
      atoms: graphAtoms,
      bonds: graphBonds,
      chemistry: nativeSingleBondGraphMetadata(graphAtoms, graphBonds)
    };
    const document = applyPatches(seed, [{ op: "updateObject", objectId: base.id, changes: molecule }]);
    return { document, molecule: moleculeById(document, base.id) };
  }

  // Neopentane: a four-bond carbon "q" with methyls on all four sides.
  function neopentane(centerElement = "C", centerCharge = 0) {
    return guardDocument([
      ["q", centerElement, 300, 300, centerCharge],
      ["m1", "C", 300 + L, 300], ["m2", "C", 300, 300 + L], ["m3", "C", 300 - L, 300], ["m4", "C", 300, 300 - L]
    ], [["q", "m1"], ["q", "m2"], ["q", "m3"], ["q", "m4"]]);
  }

  // A centre with three neighbours (the fourth slot open): bond q-m1 is the fusion target.
  function threeBondCenter(element: string, formalCharge: number) {
    return guardDocument([
      ["q", element, 300, 300, formalCharge],
      ["m1", "C", 300 + L, 300], ["m3", "C", 300 - L, 300], ["m4", "C", 300, 300 - L]
    ], [["q", "m1"], ["q", "m3"], ["q", "m4"]]);
  }

  function bondPlan(
    document: ChemDraftDocument,
    molecule: MoleculeObject,
    bondId: string,
    templateId: Parameters<typeof planNativeTemplatePlacement>[2],
    point = moleculeBondMidpoint(molecule, bondId)
  ) {
    return planNativeTemplatePlacement(document, { point, target: moleculeBondTarget(molecule, bondId) }, templateId);
  }

  function expectAttachedWithWarning(
    document: ChemDraftDocument,
    molecule: MoleculeObject,
    plan: ReturnType<typeof planNativeTemplatePlacement>,
    formerRefusal: string
  ) {
    expect(plan, formerRefusal).toBeDefined();
    expect(plan!.kind, formerRefusal).not.toBe("standalone");
    expect(plan!.fallbackReason).toBeUndefined();
    const placed = applyNativeTemplatePlacementPlan(document, plan!);
    expect(placed.pages[0].objects.filter(object => object.type === "molecule")).toHaveLength(1);
    expect(nativeMoleculeInvalidAtomStates(moleculeById(placed, molecule.id)).length, formerRefusal).toBeGreaterThan(0);
    for (const atom of molecule.atoms) {
      const { labelBondSide: _oldSide, ...authored } = atom;
      expect(plan!.molecule.atoms.find(candidate => candidate.id === atom.id)).toMatchObject(authored);
    }
  }

  function expectHotkeyWarning(result: { document: ChemDraftDocument; refusal?: string }, before: ChemDraftDocument) {
    expect(result.refusal).toBeUndefined();
    expect(result.document).not.toBe(before);
    expect(nativeMoleculeInvalidAtomStates(selectedMolecule(result.document)).length).toBeGreaterThan(0);
  }

  it("fuses each ring at a saturated carbon endpoint with a warning", () => {
    const { document, molecule } = neopentane();
    for (const templateId of ["cyclohexane", "benzene", "cyclopentane", "cyclopropane", "chairCyclohexaneA"] as const) {
      expectAttachedWithWarning(document, molecule, bondPlan(document, molecule, "gb1", templateId), "bond-atom-no-free-valence");
    }
  });

  it("fuses a ring when both endpoints are saturated and warns", () => {
    // 2,2,3,3-tetramethylbutane, fused on the central C-C bond.
    const { document, molecule } = guardDocument([
      ["a", "C", 300, 300], ["b", "C", 300 + L, 300],
      ["a1", "C", 300, 300 - L], ["a2", "C", 300 - L, 300], ["a3", "C", 300, 300 + L],
      ["b1", "C", 300 + L, 300 - L], ["b2", "C", 300 + 2 * L, 300], ["b3", "C", 300 + L, 300 + L]
    ], [["a", "b"], ["a", "a1"], ["a", "a2"], ["a", "a3"], ["b", "b1"], ["b", "b2"], ["b", "b3"]]);
    expectAttachedWithWarning(document, molecule, bondPlan(document, molecule, "gb1", "cyclohexane"), "bond-atom-no-free-valence");
  });

  it("judges a charged endpoint at its own charge", () => {
    // An ammonium N+ with three bonds takes a fourth: the ring fuses onto it.
    const ammonium = threeBondCenter("N", 1);
    const fused = bondPlan(ammonium.document, ammonium.molecule, "gb1", "cyclohexane");
    expect(fused?.kind).toBe("fuse-bond");
    expect(fused?.fallbackReason).toBeUndefined();
    expect(nativeMoleculeInvalidAtomStates(fused!.molecule)).toEqual([]);
    expect(fused!.molecule.atoms.filter((atom) => atom.element === "N")).toEqual([
      expect.objectContaining({ id: "q", formalCharge: 1 })
    ]);

    // Neutral three-bond carbon takes a fourth without warning; carbanion warns.
    expect(bondPlan(threeBondCenter("C", 0).document, threeBondCenter("C", 0).molecule, "gb1", "cyclohexane")?.kind).toBe("fuse-bond");
    const carbanion = threeBondCenter("C", -1);
    expectAttachedWithWarning(
      carbanion.document,
      carbanion.molecule,
      bondPlan(carbanion.document, carbanion.molecule, "gb1", "cyclohexane"),
      "bond-atom-no-free-valence"
    );
    // A four-bond ammonium has no room either.
    const tetramethylammonium = neopentane("N", 1);
    expectAttachedWithWarning(
      tetramethylammonium.document,
      tetramethylammonium.molecule,
      bondPlan(tetramethylammonium.document, tetramethylammonium.molecule, "gb1", "cyclohexane"),
      "bond-atom-no-free-valence"
    );
  });

  it("closes benzene across an s-cis diene's central bond instead of overfilling an endpoint", () => {
    // s-cis buta-1,3-diene, both terminal CH2 above the central bond; the ring goes below it.
    const butadiene = () => guardDocument([
      ["c1", "C", 300 - L / 2, 300 - L * Math.sqrt(3) / 2], ["a", "C", 300, 300],
      ["b", "C", 300 + L, 300], ["c4", "C", 300 + 1.5 * L, 300 - L * Math.sqrt(3) / 2]
    ], [["c1", "a", "double"], ["a", "b"], ["b", "c4", "double"]]);
    const below = { x: 300 + L / 2, y: 300 + L };
    const { document, molecule } = butadiene();
    // Each endpoint has room for the one ring bond it gains (2 + 1 + 1 = 4); only doubling the
    // shared a-b bond would push them to five. Changed by job pk-b-02 (it used to commit the
    // overfilled pairing below the bond): both sides of the clicked bond are ranked by one rule.
    // Below, no carbon may gain a second multiple bond, so the ring there cannot be a benzene;
    // above, the hexagon closes onto both terminal CH2 and the diene's C=C bonds complete a
    // benzene, which wins: C6H6, every valence valid, no warning.
    const benzenePlan = bondPlan(document, molecule, "gb2", "benzene", below);
    expect(benzenePlan?.kind).toBe("fused-closure");
    expect(benzenePlan?.fallbackReason).toBeUndefined();
    expect(benzenePlan!.addedAtomIds).toHaveLength(2);
    expect(nativeMoleculeInvalidAtomStates(benzenePlan!.molecule)).toEqual([]);
    expect(benzenePlan!.molecule.chemistry?.formula).toBe("C6H6");
    expect(moleculeBond(benzenePlan!.molecule, "gb2").order).toBe("single");
    expect(benzenePlan!.fusionWarning).toBeUndefined();

    // The same bond takes a saturated ring: no order changes, both endpoints end at four.
    const cyclohexanePlan = bondPlan(document, molecule, "gb2", "cyclohexane", below);
    expect(cyclohexanePlan?.kind).toBe("fuse-bond");
    expect(nativeMoleculeInvalidAtomStates(cyclohexanePlan!.molecule)).toEqual([]);
    expect(cyclohexanePlan!.molecule.chemistry?.formula).toBe("C8H12");
  });

  it("closes a fused ring onto an overfilled neighbouring atom with a warning", () => {
    let document = insertNativeTemplateMolecule(createPhase4Document("Closure valence"), { x: 400, y: 360 }, "cyclohexane");
    const central = selectedMolecule(document);
    document = applyNativeTemplateToolAtTarget(
      document, moleculeBondTarget(central, "bond_001"), moleculeBondMidpoint(central, "bond_001"), "cyclohexane"
    );
    const decalin = selectedMolecule(document);
    const closure = bondPlan(document, decalin, "bond_002", "cyclohexane");
    // Sanity: with carbon everywhere this is a legal closure that reuses one rim atom.
    expect(closure?.kind).toBe("fused-closure");
    expect(nativeMoleculeInvalidAtomStates(closure!.molecule)).toEqual([]);
    const shared = moleculeBond(decalin, "bond_002");
    const reused = decalin.atoms.filter((atom) =>
      atom.id !== shared.fromAtomId && atom.id !== shared.toAtomId &&
      atomDegree(closure!.molecule, atom.id) > atomDegree(decalin, atom.id)
    );
    expect(reused).toHaveLength(1);

    // Make the reused rim atom a full oxygen: closure lands and diagnoses it.
    const oxa: MoleculeObject = {
      ...decalin,
      atoms: decalin.atoms.map((atom) => atom.id === reused[0]!.id ? { ...atom, element: "O" } : atom)
    };
    const oxaDocument = applyPatches(document, [{ op: "updateObject", objectId: decalin.id, changes: oxa }]);
    const oxaMolecule = moleculeById(oxaDocument, decalin.id);
    expectAttachedWithWarning(oxaDocument, oxaMolecule, bondPlan(oxaDocument, oxaMolecule, "bond_002", "cyclohexane"), "closure-atom-no-free-valence");
  });

  it("allows generic and group endpoints, diagnosing group overfill", () => {
    const generic = neopentane("R");
    const plan = bondPlan(generic.document, generic.molecule, "gb1", "cyclohexane");
    expect(plan?.kind).toBe("fuse-bond");
    expect(plan?.fallbackReason).toBeUndefined();
    // "Ph" means phenyl (#83), which takes one bond: a fused ring would over-fill it further.
    const phenyl = neopentane("Ph");
    expectAttachedWithWarning(phenyl.document, phenyl.molecule, bondPlan(phenyl.document, phenyl.molecule, "gb1", "cyclohexane"), "bond-atom-no-free-valence");
  });

  it("still fuses benzene into naphthalene, cyclohexane into decalin, and a spiro ring on a two-bond carbon", () => {
    const benzeneDocument = insertNativeTemplateMolecule(createPhase4Document("Naphthalene"), { x: 360, y: 320 }, "benzene");
    const benzene = selectedMolecule(benzeneDocument);
    const naphthalene = bondPlan(benzeneDocument, benzene, "bond_001", "benzene");
    expect(naphthalene?.kind).toBe("fuse-bond");
    expect(naphthalene!.molecule.chemistry).toMatchObject({ formula: "C10H8", atomCount: 10, bondCount: 11 });

    const cyclohexaneDocument = insertNativeTemplateMolecule(createPhase4Document("Decalin"), { x: 360, y: 320 }, "cyclohexane");
    const cyclohexane = selectedMolecule(cyclohexaneDocument);
    const decalin = bondPlan(cyclohexaneDocument, cyclohexane, "bond_001", "cyclohexane");
    expect(decalin?.kind).toBe("fuse-bond");
    expect(decalin!.molecule.chemistry).toMatchObject({ formula: "C10H18", atomCount: 10, bondCount: 11 });

    const spiro = planNativeTemplatePlacement(
      cyclohexaneDocument,
      { point: moleculeAtom(cyclohexane, "atom_001"), target: moleculeAtomTarget(cyclohexane, "atom_001") },
      "cyclohexane"
    );
    expect(spiro?.kind).toBe("attach-atom");
    expect(spiro!.molecule.chemistry).toMatchObject({ formula: "C11H20", atomCount: 11, bondCount: 12 });
  });

  const valenceUse = (molecule: MoleculeObject, atomId: string) => molecule.bonds
    .filter((bond) => bond.fromAtomId === atomId || bond.toAtomId === atomId)
    .reduce((sum, bond) => sum + (bond.order === "double" ? 2 : bond.order === "triple" ? 3 : 1), 0);

  it("attaches spiro rings at S(IV), P(V) and overfilled atoms with diagnostics", () => {
    // A neutral S with one bond: the aromatic spiro ring adds a single and a double bond, S(IV).
    const thio = guardDocument([["s", "S", 300, 300], ["m1", "C", 300 + L, 300]], [["s", "m1"]]);
    const thioTarget = moleculeAtomTarget(thio.molecule, "s");
    const thioPlan = planNativeTemplatePlacement(thio.document, { point: { x: 300 - L, y: 300 }, target: thioTarget }, "benzene");
    expect(thioPlan).toMatchObject({ kind: "attach-atom" });
    expect(thioPlan?.fallbackReason).toBeUndefined();
    expect(valenceUse(thioPlan!.molecule, "s")).toBe(4);
    expect(nativeMoleculeInvalidAtomStates(thioPlan!.molecule)).toEqual([]);
    const thioHotkey = nativeRingHotkeyAttachAtAtomTarget(thio.document, thioTarget, "benzene");
    expect(thioHotkey.refusal).toBeUndefined();
    expect(valenceUse(moleculeById(thioHotkey.document, thio.molecule.id), "s")).toBe(4);

    // A neutral P with two bonds becomes P(V).
    const phospha = guardDocument([
      ["p", "P", 300, 300], ["m1", "C", 300 + L, 300], ["m2", "C", 300 - L / 2, 300 + L * Math.sqrt(3) / 2]
    ], [["p", "m1"], ["p", "m2"]]);
    const phosphaTarget = moleculeAtomTarget(phospha.molecule, "p");
    const phosphaPlan = planNativeTemplatePlacement(
      phospha.document, { point: { x: 300 - L / 2, y: 300 - L * Math.sqrt(3) / 2 }, target: phosphaTarget }, "benzene"
    );
    expect(phosphaPlan).toMatchObject({ kind: "attach-atom" });
    expect(phosphaPlan?.fallbackReason).toBeUndefined();
    expect(valenceUse(phosphaPlan!.molecule, "p")).toBe(5);
    expect(nativeMoleculeInvalidAtomStates(phosphaPlan!.molecule)).toEqual([]);
    expect(nativeRingHotkeyAttachAtAtomTarget(phospha.document, phosphaTarget, "benzene").refusal).toBeUndefined();

    // Ring carbon and two-bond N also accept the spiro, with their own diagnostics.
    const ringDocument = insertNativeTemplateMolecule(createPhase4Document("Ring spiro"), { x: 360, y: 320 }, "cyclohexane");
    const ring = selectedMolecule(ringDocument);
    expectAttachedWithWarning(ringDocument, ring, planNativeTemplatePlacement(
      ringDocument, { point: moleculeAtom(ring, "atom_001"), target: moleculeAtomTarget(ring, "atom_001") }, "benzene"
    ), "atom-no-free-valence");
    const amine = guardDocument([
      ["n", "N", 300, 300], ["m1", "C", 300 + L, 300], ["m2", "C", 300 - L / 2, 300 + L * Math.sqrt(3) / 2]
    ], [["n", "m1"], ["n", "m2"]]);
    expectAttachedWithWarning(amine.document, amine.molecule, planNativeTemplatePlacement(
      amine.document, { point: { x: 300 - L / 2, y: 300 - L * Math.sqrt(3) / 2 }, target: moleculeAtomTarget(amine.molecule, "n") }, "benzene"
    ), "atom-no-free-valence");
    expectHotkeyWarning(nativeRingHotkeyAttachAtAtomTarget(amine.document, moleculeAtomTarget(amine.molecule, "n"), "benzene"), amine.document);
  });

  it("fuses benzene beside a dienone without re-pairing the dienone ring", async () => {
    await installNodeRdkitModuleLoader();
    // cyclohexa-2,4-dien-1-one (r1 carries the C=O) with a two-carbon arm on r6. Fusing benzene on
    // the arm's far bond used to re-pair every six-carbon ring with two double bonds: the dienone
    // ring gained a third double bond and r1 went pentavalent (a double-bond-overfill warning).
    // Only the new ring is aromatic now; the dienone keeps its bonds, so the fusion is clean.
    const at = (degrees: number, radius: number = L) => [
      300 + Math.cos(degrees * Math.PI / 180) * radius, 300 + Math.sin(degrees * Math.PI / 180) * radius
    ] as const;
    const { document, molecule } = guardDocument([
      ["r1", "C", ...at(-90)], ["r2", "C", ...at(-30)], ["r3", "C", ...at(30)],
      ["r4", "C", ...at(90)], ["r5", "C", ...at(150)], ["r6", "C", ...at(210)],
      ["o", "O", ...at(-90, 2 * L)],
      ["c1", "C", 300 - L * Math.sqrt(3), 300 - L], ["c2", "C", 300 - L * Math.sqrt(3), 300 - 2 * L]
    ], [
      ["r1", "r2"], ["r2", "r3", "double"], ["r3", "r4"], ["r4", "r5", "double"], ["r5", "r6"], ["r6", "r1"],
      ["r1", "o", "double"], ["r6", "c1"], ["c1", "c2"]
    ]);
    const canonical = (graph: MoleculeObject) => workflowCore.moleculeSmiles(graph, 0, [], computeStructureIdentifiers);
    const away = { x: 300 - L * Math.sqrt(3) - L, y: 300 - 1.5 * L };
    const plan = bondPlan(document, molecule, "gb9", "benzene", away);
    expect(plan?.kind).toBe("fuse-bond");
    expect(plan?.fallbackReason).toBeUndefined();
    const placed = moleculeById(applyNativeTemplatePlacementPlan(document, plan!), molecule.id);
    expect(nativeMoleculeInvalidAtomStates(placed)).toEqual([]);
    // 6-phenylcyclohexa-2,4-dien-1-one (the dienone ring unchanged, C12H10O), not a phenol/benzene.
    const expectedSmiles = "O=C1C=CC=CC1c1ccccc1";
    const expected = await canonical(selectedMolecule(
      insertSmilesMolecule(createPhase4Document("Expected dienone"), { x: 400, y: 400 }, depictSmiles2D(expectedSmiles), expectedSmiles)
    ));
    expect(await canonical(placed)).toBe(expected);
    const hotkey = nativeRingHotkeyFuseAtBondTarget(document, moleculeBondTarget(molecule, "gb9"), "benzene");
    expect(hotkey.refusal).toBeUndefined();
    expect(nativeMoleculeInvalidAtomStates(selectedMolecule(hotkey.document))).toEqual([]);
    expect(await canonical(selectedMolecule(hotkey.document))).toBe(expected);
    // A saturated ring changes no bond order and fuses.
    expect(bondPlan(document, molecule, "gb9", "cyclohexane", away)?.kind).toBe("fuse-bond");
    // The closure onto a full rim atom (the oxa-decalin test above) keeps the closure reason.
  });

  it("closes a cyclic bond onto saturated carbon and warns", () => {
    let document = insertNativeSingleBondMolecule(createPhase4Document("Cyclic closure guard"), { x: 300, y: 300 });
    const objectId = selectedMolecule(document).id;
    const tipTarget = () => {
      const tip = selectedMolecule(document).atoms.at(-1)!;
      return { objectId, kind: "atom" as const, atomId: tip.id, distanceToPointer: 0 };
    };
    for (let press = 0; press < 4; press += 1) {
      document = applyNativeAtomSproutTarget(document, tipTarget(), "cyclic");
    }
    const open = selectedMolecule(document);
    const target = tipTarget();
    // The ordinary closure still closes the hexagon.
    const ordinary = nativeAtomSproutHotkeyTarget(document, target, "cyclic");
    expect(ordinary.refusal).toBeUndefined();
    expect(moleculeById(ordinary.document, objectId).structure).toBe("C1CCCCC1");

    // Saturate the first atom with three methyls pointing out of the ring.
    const first = open.atoms[0]!;
    const center = {
      x: open.atoms.reduce((sum, atom) => sum + atom.x, 0) / open.atoms.length,
      y: open.atoms.reduce((sum, atom) => sum + atom.y, 0) / open.atoms.length
    };
    const outward = Math.atan2(first.y - center.y, first.x - center.x);
    const methyls = [-50, 0, 50].map((degrees, index) => ({
      id: `me${index}`, element: "C", formalCharge: 0,
      x: first.x + Math.cos(outward + degrees * Math.PI / 180) * L,
      y: first.y + Math.sin(outward + degrees * Math.PI / 180) * L
    }));
    const saturated = applyPatches(document, [{ op: "updateObject", objectId, changes: {
      ...open,
      atoms: [...open.atoms, ...methyls],
      bonds: [...open.bonds, ...methyls.map((methyl, index) => ({
        id: `meb${index}`, fromAtomId: first.id, toAtomId: methyl.id, order: "single" as const
      }))]
    } }]);
    const closed = nativeAtomSproutHotkeyTarget(saturated, target, "cyclic");
    expectHotkeyWarning(closed, saturated);
    expect(atomDegree(selectedMolecule(closed.document), first.id)).toBe(5);
  });

  it("keeps malformed-target refusals and allows labels and high-degree closure", () => {
    // An abbreviation label has no element to judge.
    const chain = guardDocument([["a", "C", 300, 300], ["b", "C", 300 + L, 300]], [["a", "b"]]);
    const labeled = applyNativeAtomElementTarget(chain.document, moleculeAtomTarget(chain.molecule, "b"), "Ph");
    expectHotkeyWarning(nativeRingHotkeyAttachAtAtomTarget(labeled, moleculeAtomTarget(chain.molecule, "b"), "benzene"), labeled);

    // A molecule the native editor cannot edit (an atom with a blank label).
    const blank = guardDocument([["a", "C", 300, 300], ["b", "C", 300 + L, 300], ["c", " ", 300, 300 + 3 * L]], [["a", "b"]]);
    expect(nativeRingHotkeyFuseAtBondTarget(blank.document, moleculeBondTarget(blank.molecule, "gb1"), "cyclohexane")).toEqual({
      document: blank.document, refusal: "structure-not-editable"
    });
    expect(nativeRingHotkeyAttachAtAtomTarget(blank.document, moleculeAtomTarget(blank.molecule, "a"), "cyclohexane")).toEqual({
      document: blank.document, refusal: "structure-not-editable"
    });

    // A target that no longer exists.
    const missingAtom = { ...moleculeAtomTarget(chain.molecule, "a"), atomId: "gone" };
    expect(nativeRingHotkeyAttachAtAtomTarget(chain.document, missingAtom, "benzene")).toEqual({
      document: chain.document, refusal: "target-unavailable"
    });
    const missingMolecule = { ...moleculeBondTarget(chain.molecule, "gb1"), objectId: "gone" };
    expect(nativeRingHotkeyFuseAtBondTarget(chain.document, missingMolecule, "benzene")).toEqual({
      document: chain.document, refusal: "target-unavailable"
    });

    // A reused three-bond corner is allowed; the old degree-3 cap was a chemistry veto.
    const corner = (id: string, x: number, y: number, side: 1 | -1): GuardAtom[] => [
      [id, "C", x, y], [`${id}1`, "C", x - L * 0.87, y + side * L / 2], [`${id}2`, "C", x, y + side * L], [`${id}3`, "C", x - L * 0.87, y - side * L / 2]
    ];
    const crowded = guardDocument(
      [["a", "C", 300, 300], ["b", "C", 300 + L, 300], ...corner("u", 300, 300 - L, -1), ...corner("d", 300, 300 + L, 1)],
      [["a", "b"], ["u", "u1"], ["u", "u2"], ["u", "u3"], ["d", "d1"], ["d", "d2"], ["d", "d3"]]
    );
    const reused = nativeRingHotkeyFuseAtBondTarget(crowded.document, moleculeBondTarget(crowded.molecule, "gb1"), "cyclobutane");
    expect(reused.refusal).toBeUndefined();
    expect(reused.document).not.toBe(crowded.document);
  });

  it("lands ring hotkeys with the same warnings as template placement", () => {
    const { document, molecule } = neopentane();
    const bondTarget = moleculeBondTarget(molecule, "gb1");
    expect(applyNativeRingFuseAtBondTarget(document, bondTarget, "cyclohexane")).not.toBe(document);
    expectHotkeyWarning(nativeRingHotkeyFuseAtBondTarget(document, bondTarget, "benzene"), document);

    // Hotkey spiro onto an aromatic carbon makes it five and warns.
    const benzeneDocument = insertNativeTemplateMolecule(createPhase4Document("Hotkey spiro"), { x: 360, y: 320 }, "benzene");
    const benzene = selectedMolecule(benzeneDocument);
    expectHotkeyWarning(nativeRingHotkeyAttachAtAtomTarget(benzeneDocument, moleculeAtomTarget(benzene, "atom_001"), "cyclohexane"), benzeneDocument);

    // A legal hotkey fusion still commits.
    const legal = threeBondCenter("C", 0);
    const fused = nativeRingHotkeyFuseAtBondTarget(legal.document, moleculeBondTarget(legal.molecule, "gb1"), "cyclohexane");
    expect(fused.refusal).toBeUndefined();
    expect(fused.document).not.toBe(legal.document);
    expect(nativeMoleculeInvalidAtomStates(moleculeById(fused.document, legal.molecule.id))).toEqual([]);
  });

  // A group label means its group (#83): "OMe" takes exactly one bond, "NMe" two. A label at the
  // end of a two-carbon chain: bond gb1 joins it to c1.
  function labelledChain(label: string) {
    return guardDocument([
      ["g", label, 300, 300], ["c1", "C", 300 + L, 300], ["c2", "C", 300 + L * 1.5, 300 + L * Math.sqrt(3) / 2]
    ], [["g", "c1"], ["c1", "c2"]]);
  }
  const spiroPoint = { x: 300 - L / 2, y: 300 - L * Math.sqrt(3) / 2 };

  it("attaches and fuses rings at OMe with warnings", () => {
    const { document, molecule } = labelledChain("OMe");
    expectAttachedWithWarning(document, molecule, bondPlan(document, molecule, "gb1", "cyclohexane"), "bond-atom-no-free-valence");
    expectAttachedWithWarning(document, molecule, planNativeTemplatePlacement(
      document, { point: spiroPoint, target: moleculeAtomTarget(molecule, "g") }, "cyclohexane"
    ), "atom-no-free-valence");
    expectHotkeyWarning(nativeRingHotkeyFuseAtBondTarget(document, moleculeBondTarget(molecule, "gb1"), "cyclohexane"), document);
  });

  it("lets NMe take one bond without warning and two with a warning", () => {
    const { document, molecule } = labelledChain("NMe");
    expectAttachedWithWarning(document, molecule, planNativeTemplatePlacement(
      document, { point: spiroPoint, target: moleculeAtomTarget(molecule, "g") }, "cyclohexane"
    ), "atom-no-free-valence");
    const fused = bondPlan(document, molecule, "gb1", "cyclohexane");
    expect(fused).toMatchObject({ kind: "fuse-bond" });
    expect(fused?.fallbackReason).toBeUndefined();
    expect(fused!.molecule.bonds.filter((bond) => bond.fromAtomId === "g" || bond.toAtomId === "g")).toHaveLength(2);
    expect(valenceUse(fused!.molecule, "g")).toBe(2);
  });

  // "SCN" reads by its bond side (#83): thiocyanate with the bond on its left, a bare formula with
  // it on the right. labelledChain puts the neighbour to the label's right; this mirror puts it on
  // the left. A recorded labelBondSide overrides the geometry either way.
  function mirroredLabelledChain(label: string) {
    return guardDocument([
      ["g", label, 300, 300], ["c1", "C", 300 - L, 300], ["c2", "C", 300 - L * 1.5, 300 + L * Math.sqrt(3) / 2]
    ], [["g", "c1"], ["c1", "c2"]]);
  }
  function withRecordedSide(chain: { document: ChemDraftDocument; molecule: MoleculeObject }, side: "left" | "right") {
    const atoms = chain.molecule.atoms.map((atom) => atom.id === "g" ? { ...atom, labelBondSide: { side, atomId: "c1" } } : atom);
    const document = applyPatches(chain.document, [{ op: "updateObject", objectId: chain.molecule.id, changes: { atoms } }]);
    return { document, molecule: moleculeById(document, chain.molecule.id) };
  }
  const scnLeft = () => [mirroredLabelledChain("SCN"), withRecordedSide(labelledChain("SCN"), "left")];
  const scnRight = () => [labelledChain("SCN"), withRecordedSide(mirroredLabelledChain("SCN"), "right")];

  it("fuses at left-bond thiocyanate SCN with a warning", () => {
    for (const { document, molecule } of scnLeft()) {
      expect(nativeAtomLabelContextInMolecule(molecule.atoms.find((atom) => atom.id === "g")!, molecule, true).bondSide).toBe("left");
      expectAttachedWithWarning(document, molecule, bondPlan(document, molecule, "gb1", "cyclohexane"), "bond-atom-no-free-valence");
      expectHotkeyWarning(nativeRingHotkeyFuseAtBondTarget(document, moleculeBondTarget(molecule, "gb1"), "cyclohexane"), document);
    }
  });

  it("preserves right-bond SCN reading and diagnoses the fused result", () => {
    for (const { document, molecule } of scnRight()) {
      const atom = molecule.atoms.find((candidate) => candidate.id === "g")!;
      const context = nativeAtomLabelContextInMolecule(atom, molecule, true);
      expect(context.bondSide).toBe("right");
      expect(workflowCore.nativeAtomLabelReading("SCN", context).kind).not.toBe("group");
      expect(workflowCore.nativeAtomLabelFreeValence("SCN", 0, context)).toBeUndefined();
      // With two bonds the label has no side, reads as thiocyanate, and is badged over-full.
      expectAttachedWithWarning(document, molecule, bondPlan(document, molecule, "gb1", "cyclohexane"), "bond-atom-no-free-valence");
    }
  });

  it("keeps label readings independent of growth and ring admission", () => {
    const cases = [
      ...["OMe", "NMe", "Ph", "R"].map((label) => ({ label, chain: labelledChain(label) })),
      ...scnLeft().map((chain) => ({ label: "SCN left", chain })),
      ...scnRight().map((chain) => ({ label: "SCN right", chain }))
    ];
    const verdicts = cases.map(({ label, chain: { document, molecule } }) => {
      const atom = molecule.atoms.find((candidate) => candidate.id === "g")!;
      const freeValence = workflowCore.nativeAtomLabelFreeValence(
        atom.element, atom.formalCharge, nativeAtomLabelContextInMolecule(atom, molecule, true)
      );
      const availableBonds = findNativeMoleculeAtomHit(molecule, atom)?.availableBonds ?? 0;
      const plan = bondPlan(document, molecule, "gb1", "cyclohexane");
      expect(availableBonds, label).toBe(Number.POSITIVE_INFINITY);
      expect(plan?.kind, label).toBe("fuse-bond");
      expect(plan?.fallbackReason, label).toBeUndefined();
      return [label, freeValence];
    });
    expect(verdicts).toEqual([
      ["OMe", 1], ["NMe", 2], ["Ph", 1], ["R", undefined],
      ["SCN left", 1], ["SCN left", 1],
      ["SCN right", undefined], ["SCN right", undefined]
    ]);
  });

  it("still skips a generic R placeholder", () => {
    const { document, molecule } = labelledChain("R");
    const spiro = planNativeTemplatePlacement(document, { point: spiroPoint, target: moleculeAtomTarget(molecule, "g") }, "cyclohexane");
    expect(spiro).toMatchObject({ kind: "attach-atom" });
    expect(spiro?.fallbackReason).toBeUndefined();
    const fused = bondPlan(document, molecule, "gb1", "cyclohexane");
    expect(fused).toMatchObject({ kind: "fuse-bond" });
    expect(fused?.fallbackReason).toBeUndefined();
  });
});


describe("resized molecule drawing size", () => {
  function fixture() {
    const seed = insertNativeTemplateMolecule(createPhase4Document("Resize style"), { x: 360, y: 320 }, "cyclohexane");
    const molecule = selectedMolecule(seed);
    return applyPatch(seed, { op: "updateObject", objectId: molecule.id, changes: {
      style: { ...molecule.style, bondStrokeWidthPx: 1.7, atomLabelFontSizePx: 17,
        bondColor: "#123456", bondStrokeWidths: { bond_001: 2.1 } }
    } });
  }

  const resizePaths = ["object", "parts", "selection"] as const;
  describe.each(resizePaths)("%s resize", path => {
    it.each([2.5, 0.6])("updates only the measured style length at %sx in one undo step", factor => {
      const seed = fixture();
      const original = selectedMolecule(seed);
      const document = insertNativeSingleBondMolecule(seed, { x: 650, y: 600 });
      const untouched = selectedMolecule(document);
      const resized = path === "object"
        ? resizeNativeMoleculeObject(document, original.id, { x: factor, y: factor })
        : path === "parts"
          ? resizeNativeMoleculeParts(document, { objectId: original.id, kind: "parts",
              atomIds: original.atoms.map(atom => atom.id), bondIds: [] }, { x: factor, y: factor })
          : scaleDocumentObjectsAroundPoint(document, [original.id], { x: 360, y: 320 }, factor, factor);
      const molecule = resized.pages[0]!.objects.find(object => object.id === original.id) as MoleculeObject;
      const measured = representativeMoleculeBondLength(molecule)!;
      expect(measured).toBeCloseTo(representativeMoleculeBondLength(original)! * factor, 2);
      expect(molecule.style).toEqual({ ...original.style, bondLengthPx: measured });
      expect(resized.pages[0]!.objects.find(object => object.id === untouched.id)).toEqual(untouched);
      expect(molecule.bonds).toEqual(original.bonds);
      expect(molecule.chemistry).toEqual(original.chemistry);
      // MainWindow commits the complete resize result as one history snapshot.
      const history = { past: [document], present: resized, future: [] };
      const restored = undo(history);
      expect(restored.present).toEqual(document);
      expect(redo(restored).present).toEqual(resized);
    });

    it("measures nonuniform stretches and partial selections rather than multiplying the old style", () => {
      const seed = fixture();
      const original = selectedMolecule(seed);
      const resized = path === "object"
        ? resizeNativeMoleculeObject(seed, original.id, { x: 2.5, y: 0.6 })
        : path === "parts"
          ? resizeNativeMoleculeParts(seed, { objectId: original.id, kind: "bond", bondId: "bond_001" }, { x: 2.5, y: 0.6 })
          : scaleDocumentObjectsAroundPoint(seed, [original.id], { x: 360, y: 320 }, 2.5, 0.6);
      const molecule = selectedMolecule(resized);
      expect(molecule.style).toEqual({ ...original.style, bondLengthPx: representativeMoleculeBondLength(molecule) });
    });
  });

  it.each([2.5, 0.6])("keeps the growth length truthful after an inspector bond resize of %sx", factor => {
    const seed = fixture();
    const original = selectedMolecule(seed);
    const targetLength = representativeMoleculeBondLength(original)! * factor;
    const resized = applyMoleculeTargetBondLengthToBonds(seed,
      original.bonds.map(bond => ({ objectId: original.id, bondId: bond.id })), targetLength);
    const molecule = selectedMolecule(resized);
    expect(molecule.style).toEqual({ ...original.style,
      bondLengths: Object.fromEntries(original.bonds.map(bond => [bond.id, targetLength])),
      bondLengthPx: representativeMoleculeBondLength(molecule) });
    expect(molecule.bonds).toEqual(original.bonds);
    expect(undo({ past: [seed], present: resized, future: [] }).present).toEqual(seed);
  });

  describe.each([2.5, 0.6])("additions after %sx corner resize", factor => {
    it.each(["cyclohexane", "chairCyclohexaneA", "chairCyclohexaneB"] as const)(
      "keeps %s atom attachment at the resized size", templateId => {
        const seed = fixture();
        const original = selectedMolecule(seed);
        const resized = resizeNativeMoleculeObject(seed, original.id, { x: factor, y: factor });
        const molecule = selectedMolecule(resized);
        const measured = representativeMoleculeBondLength(molecule)!;
        expect(molecule.style).toEqual({ ...original.style, bondLengthPx: measured });
        const source = molecule.atoms[0]!;
        for (const result of [
          applyNativeTemplateToolAtTarget(resized, moleculeAtomTarget(molecule, source.id), source, templateId),
          applyNativeRingAttachAtAtomTarget(resized, moleculeAtomTarget(molecule, source.id), templateId)
        ]) {
          const attached = selectedMolecule(result);
          const added = attached.bonds.filter(bond => !molecule.bonds.some(old => old.id === bond.id));
          expect(added).toHaveLength(6);
          for (const bond of added) expect(Math.abs(bondLength(attached, bond.id) - measured)).toBeLessThan(0.1);
          expect(attached.style).toEqual(molecule.style);
        }
      }
    );

    it.each(["bond", "sprout", "cyclic", "chain", "label", "carbonyl", "freeform"] as const)(
      "sizes the %s addition from the resized molecule", tool => {
        const seed = fixture();
        const original = selectedMolecule(seed);
        const resized = resizeNativeMoleculeObject(seed, original.id, { x: factor, y: factor });
        const molecule = selectedMolecule(resized);
        const source = molecule.atoms[0]!;
        const target = moleculeAtomTarget(molecule, source.id);
        const measured = representativeMoleculeBondLength(molecule)!;
        const point = { x: source.x, y: source.y - measured };
        const result = tool === "bond" ? applySingleBondToolAtPoint(resized, source)
          : tool === "sprout" ? applyNativeAtomSproutTarget(resized, target, "wedge")
          : tool === "cyclic" ? applyNativeAtomSproutTarget(resized, target, "cyclic")
          : tool === "chain" ? applyNativeChainTool(resized, source, { x: source.x, y: source.y - measured * 3 }, target)
          : tool === "label" ? commitNativeAtomLabelTarget(resized, target, "OMe").document
          : tool === "carbonyl" ? applyNativeCarbonylAtAtomTarget(resized, target)
          : applyFreeformSingleBondToolAtPoint(resized, molecule.id, source.id, point);
        const grown = selectedMolecule(result);
        const added = grown.bonds.filter(bond => !molecule.bonds.some(old => old.id === bond.id));
        expect(added.length).toBeGreaterThan(0);
        for (const bond of added) expect(Math.abs(bondLength(grown, bond.id) - measured)).toBeLessThan(0.1);
        if (tool === "freeform") {
          const preview = previewNativeMoleculeFreeformBondGrowth(molecule, source.id, point, 1000, 1000)!;
          expect(Math.abs(preview.length - measured)).toBeLessThan(0.1);
          expect(preview.lengthAngstrom).toBeCloseTo(1.56, 2);
        }
      }
    );

    it("snaps a dragged endpoint to the resized length", () => {
      const seed = insertNativeSingleBondMolecule(createPhase4Document("Resized snap"), { x: 360, y: 320 });
      const resized = resizeNativeMoleculeObject(seed, selectedMolecule(seed).id, { x: factor, y: factor });
      const molecule = selectedMolecule(resized);
      const anchor = molecule.atoms[0]!;
      const dragged = molecule.atoms[1]!;
      const measured = representativeMoleculeBondLength(molecule)!;
      const unit = { x: (dragged.x - anchor.x) / measured, y: (dragged.y - anchor.y) / measured };
      const delta = snapNativeMoleculePartDragDelta(molecule, { objectId: molecule.id, kind: "atom", atomId: dragged.id },
        { x: unit.x * 2, y: unit.y * 2 });
      expect(Math.hypot(dragged.x + delta.x - anchor.x, dragged.y + delta.y - anchor.y)).toBeCloseTo(measured, 2);
    });
  });

  it("keeps the spiro ghost at the same atom and orientation as a nearby click on a shrunk molecule", () => {
    const seed = fixture();
    const resized = resizeNativeMoleculeObject(seed, selectedMolecule(seed).id, { x: 0.6, y: 0.6 });
    const molecule = selectedMolecule(resized);
    const atom = molecule.atoms[0]!;
    const target = moleculeAtomTarget(molecule, atom.id);
    const click = { x: atom.x, y: atom.y + 6 };
    expect(findNativeMoleculeAtomHit(molecule, click)?.atomId).toBe(atom.id);
    // Successful hover plans are cached per target while the pointer moves inside its hit area.
    const ghost = planNativeTemplatePlacement(resized, { point: atom, target }, "cyclohexane")!;
    const committed = selectedMolecule(applyNativeTemplateToolAtTarget(resized, target, click, "cyclohexane"));
    expect(ghost.kind).toBe("attach-atom");
    expect(committed.atoms).toEqual(ghost.molecule.atoms);
    expect(committed.bonds).toEqual(ghost.molecule.bonds);
  });
});

describe("document drawing defaults for native insertions", () => {
  it.each(["cyclohexane", "benzene", "chairCyclohexaneA", "chairCyclohexaneB"] as const)(
    "attaches and fuses %s at the actual bond length after a corner-handle resize", templateId => {
      const document = createPhase4Document("Geometrically resized attachment");
      document.styles.drawing = { bondLengthPx: 22 };
      const inserted = insertNativeSingleBondMolecule(document, { x: 360, y: 320 });
      const original = selectedMolecule(inserted);
      const originalLength = representativeMoleculeBondLength(original)!;
      // Ring attachment also handles imported molecules whose drawing style is stale.
      const resized = resizeNativeMoleculeObject(inserted, original.id, { x: 2.5, y: 2.5 });
      const truthful = selectedMolecule(resized);
      const stale = applyPatch(resized, { op: "updateObject", objectId: truthful.id, changes: { style: original.style } });
      const molecule = selectedMolecule(stale);
      const measuredLength = representativeMoleculeBondLength(molecule)!;
      expect(originalLength).toBeCloseTo(22, 2);
      expect(measuredLength).toBeCloseTo(originalLength * 2.5, 6);
      expect(measuredLength).toBeCloseTo(55, 1);
      expect(molecule.style.bondLengthPx).toBe(22);
      expect(molecule.style).toEqual(original.style);

      const atomTarget = moleculeAtomTarget(molecule, "atom_001");
      const bondTarget = moleculeBondTarget(molecule, "bond_001");
      const results = [
        applyNativeTemplateToolAtTarget(stale, atomTarget, moleculeAtom(molecule, "atom_001"), templateId),
        applyNativeTemplateToolAtTarget(stale, bondTarget, moleculeBondMidpoint(molecule, "bond_001"), templateId),
        applyNativeRingAttachAtAtomTarget(stale, atomTarget, templateId),
        applyNativeRingFuseAtBondTarget(stale, bondTarget, templateId)
      ];
      for (const result of results) {
        const attached = selectedMolecule(result);
        const addedBonds = attached.bonds.filter(bond => !molecule.bonds.some(existing => existing.id === bond.id));
        expect(attached.atoms).toHaveLength(molecule.atoms.length + (addedBonds.length === 6 ? 5 : 4));
        expect(addedBonds.length).toBeGreaterThanOrEqual(5);
        for (const bond of addedBonds) {
          expect(Math.abs(bondLength(attached, bond.id) - measuredLength)).toBeLessThan(0.1);
        }
        expect(attached.style).toEqual(molecule.style);
        expect(attached.atoms.slice(0, molecule.atoms.length)).toEqual(molecule.atoms);
      }
    }
  );
  it("uses custom defaults for adapter fallback and chemical-text clipboard placeholders", () => {
    const document = insertionDocument(defaultCases[1]!);
    const existing = structuredClone(document.pages[0]!.objects);
    const fallback = selectedMolecule(insertAdapterFallbackMolecule(document));
    const clipboard = selectedMolecule(applyClipboardPastePayload(document, {
      kind: "smiles", text: "CCO", warnings: []
    }, { x: 350, y: 350 }).document);
    for (const molecule of [fallback, clipboard]) {
      expect(molecule.style).toEqual({
        ...DefaultNativeDrawingStyle, ...defaultCases[1]!,
        source: molecule === fallback ? "editor-adapter-fallback" : "clipboard-chemical-text"
      });
    }
    expect(document.pages[0]!.objects).toEqual(existing);
  });
  describe.each([
    { targetLength: 30, documentLength: 22 },
    { targetLength: 28, documentLength: 22 },
    { targetLength: 22, documentLength: 30 }
  ])("attachments at $targetLength px with $documentLength px document defaults", ({ targetLength, documentLength }) => {
    it.each(["cyclohexane", "benzene", "chairCyclohexaneA", "chairCyclohexaneB"] as const)(
      "uses the target's geometry and preserves its style for atom and bond anchored %s", templateId => {
        const document = createPhase4Document("Attachment defaults");
        document.styles.drawing = { bondLengthPx: targetLength };
        // Benzene needs a terminal atom: an aromatic spiro junction would exceed valence.
        const inserted = templateId === "benzene"
          ? insertNativeSingleBondMolecule(document, { x: 360, y: 320 })
          : insertNativeTemplateMolecule(document, { x: 360, y: 320 }, "cyclohexane");
        const seed = { ...inserted, styles: { ...inserted.styles, drawing: { bondLengthPx: documentLength } } };
        const molecule = selectedMolecule(seed);
        const original = structuredClone(molecule);
        const atomTarget = moleculeAtomTarget(molecule, "atom_001");
        const bondTarget = moleculeBondTarget(molecule, "bond_001");
        const results = [
          applyNativeTemplateToolAtTarget(seed, atomTarget, moleculeAtom(molecule, "atom_001"), templateId),
          applyNativeTemplateToolAtTarget(seed, bondTarget, moleculeBondMidpoint(molecule, "bond_001"), templateId),
          applyNativeRingAttachAtAtomTarget(seed, atomTarget, templateId),
          applyNativeRingFuseAtBondTarget(seed, bondTarget, templateId)
        ];
        for (const result of results) {
          const attached = selectedMolecule(result);
          const addedBonds = attached.bonds.filter(bond => !molecule.bonds.some(existing => existing.id === bond.id));
          expect(addedBonds).toHaveLength(attached.atoms.length - molecule.atoms.length + 1);
          expect(addedBonds.length).toBeGreaterThan(0);
          for (const bond of addedBonds) {
            const from = moleculeAtom(attached, bond.fromAtomId);
            const to = moleculeAtom(attached, bond.toAtomId);
            expect(Math.abs(Math.hypot(to.x - from.x, to.y - from.y) - targetLength)).toBeLessThan(0.05);
          }
          expect(attached.style).toEqual(original.style);
        }
        expect(selectedMolecule(seed)).toEqual(original);
      }
    );
  });
  it.each(defaultCases)("uses $bondLengthPx px for new molecules and leaves existing objects intact", style => {
    const document = insertionDocument(style);
    const existing = structuredClone(document.pages[0]!.objects);
    const single = insertSmilesMolecule(document, { x: 350, y: 350 }, bondDepiction, "CO");
    expectDrawingDefaults(single.pages[0]!.objects.at(-1), style);
    expect(single.pages[0]!.objects.slice(0, 2)).toEqual(existing);
    const grid = insertSmilesMoleculeGrid(document, { x: 350, y: 350 }, [
      { smiles: "CO", depiction: bondDepiction }, { smiles: "CO", depiction: bondDepiction }
    ]).document;
    grid.pages[0]!.objects.slice(2).forEach(object => expectDrawingDefaults(object, style));
    expect(grid.pages[0]!.objects.slice(0, 2)).toEqual(existing);
    const firstBond = createNativeSingleBondMolecule(document, { x: 350, y: 350 });
    expectDrawingDefaults(firstBond, style);
    const inserted = applyPatches(document, [{ op: "addObject", pageId: document.pages[0]!.id, object: firstBond }]);
    expect(inserted.pages[0]!.objects.slice(0, 2)).toEqual(existing);
    for (const template of ["cyclohexane", "chairCyclohexaneA", "benzene"] as const) {
      expectDrawingDefaults(createNativeTemplateMolecule(document, { x: 350, y: 350 }, template), style);
    }
    const chain = applyNativeChainTool(document, { x: 350, y: 350 }, { x: 450, y: 400 });
    expectDrawingDefaults(chain.pages[0]!.objects.at(-1), style);
    expect(chain.pages[0]!.objects.slice(0, 2)).toEqual(existing);
    const molfile = moleculeToMolfileV2000(firstBond, { fromDocFrame: true,
      kekuleBondOrders: layoutEngine.nativeBondOrderResolution(firstBond.atoms, firstBond.bonds).kekuleOrders }).contents;
    const pastedMolfile = createNativeMolfileMolecule(document, { x: 350, y: 350 }, molfile, "molfile-v2000");
    expectDrawingDefaults(pastedMolfile, style);
    const withTypedText = applyPatch(document, { op: "addObject", pageId: document.pages[0]!.id,
      object: { ...createNativeTextObject(document, { x: 350, y: 350 }, "N"), id: "typed" } });
    const typed = convertNativeTextObjectToAtom(withTypedText, "typed", { skipAtomLabel: true });
    expectDrawingDefaults(typed.pages[0]!.objects.at(-1), style);
    expect(typed.pages[0]!.objects.slice(0, 2)).toEqual(existing);
    expect(document.pages[0]!.objects).toEqual(existing);
  });
});

describe("2D engine cleanup candidate gate", () => {
  const chain = (points: [number, number][]): PastedStructureDepiction => ({
    atoms: points.map(([x, y]) => ({ element: "C", charge: 0, x, y })),
    bonds: points.slice(1).map((_, i) => ({ from: i, to: i + 1, order: "single", wedge: null }))
  });
  const good = chain([[0, 0], [1, 0], [2, 0], [3, 0]]);
  const overlap = chain([[0, 0], [1, 0], [2, 0], [0.3, 0]]);
  const fixture = () => {
    const document = insertSmilesMolecule(createPhase4Document("Quality gate"), { x: 400, y: 400 }, good, "CCCC");
    return { document, molecule: selectedMolecule(document) };
  };

  it("keeps a passing primary unchanged and never invokes an alternate", async () => {
    const { document, molecule } = fixture();
    const alternate = vi.fn(() => overlap);
    const options = { targetBondLengthPx: 22, alternateRelayouts: [alternate] };
    const chosen = applyNativeMoleculeEngineRelayout(document, molecule.id, () => good, options);
    expect(chosen).toEqual(applyNativeMoleculeEngineRelayout(document, molecule.id, () => good));
    expect(alternate).not.toHaveBeenCalled();
    const load = vi.fn(async () => [alternate]);
    expect(await prepareNativeMoleculeEngineRelayout(document, molecule.id, () => good, load, options)).toEqual(chosen);
    expect(load).not.toHaveBeenCalled();
  });

  it("skips failed/mismapped alternates and stops at the first passing one", () => {
    const { document, molecule } = fixture();
    const passing = vi.fn(() => chain([[0, 0], [0, 1], [1, 1], [1, 2]]));
    const unused = vi.fn(() => good);
    const warnings: string[] = [];
    const chosen = applyNativeMoleculeEngineRelayout(document, molecule.id, () => overlap, {
      targetBondLengthPx: 22, warnings,
      alternateRelayouts: [() => { throw new Error("engine failed"); },
        () => ({ ...good, atoms: good.atoms.slice(1) }),
        () => ({ ...good, atoms: good.atoms.map(a => ({ ...a, element: "N" })) }), passing, unused]
    });
    expect(passing).toHaveBeenCalledOnce();
    expect(unused).not.toHaveBeenCalled();
    expect(warnings).toEqual([]);
    expect(chosen).toEqual(applyNativeMoleculeEngineRelayout(document, molecule.id, passing));
    expect(chosen.selection).toEqual(document.selection);
  });

  it("retains the exact drawing with a specific warning when it has fewer hard defects", () => {
    const { document, molecule } = fixture();
    const warnings: string[] = [];
    const chosen = applyNativeMoleculeEngineRelayout(document, molecule.id, () => overlap, {
      targetBondLengthPx: 22, warnings, alternateRelayouts: [() => { throw new Error("unavailable"); }]
    });
    expect(chosen).toBe(document);
    expect(warnings).toEqual(["Clean Up kept the drawn layout of this structure: the generated layouts put atoms on top of each other."]);
  });

  it("survives an alternate loader failure and still protects the original drawing", async () => {
    const { document, molecule } = fixture();
    const warnings: string[] = [];
    expect(await prepareNativeMoleculeEngineRelayout(document, molecule.id, () => overlap,
      async () => { throw new Error("RDKit unavailable"); }, { targetBondLengthPx: 22, warnings })).toBe(document);
    expect(warnings).toContain("Clean Up could not load alternate layouts: RDKit unavailable");
    expect(warnings).toContainEqual(expect.stringMatching(/^Clean Up kept the drawn layout/));
  });

  it("protects a collision-free ordinary drawing when every candidate still fails the soft limits", () => {
    const { document, molecule } = fixture();
    const warnings: string[] = [];
    const distorted = chain([[0, 0], [0.6, 0], [1.6, 0], [2.6, 0]]);
    expect(applyNativeMoleculeEngineRelayout(document, molecule.id, () => distorted,
      { targetBondLengthPx: 22, warnings })).toBe(document);
    expect(warnings).toEqual(["Clean Up kept the drawn layout of this structure: the generated layouts distorted bonds or rings beyond the cleanup limits."]);
  });

  it("commits the best collision-free soft improvement only when it clears the fixed margin", () => {
    const original = chain([[0, 0], [0.6, 0], [1.6, 0], [2.6, 0]]);
    const document = insertSmilesMolecule(createPhase4Document("Soft score margin"), { x: 400, y: 400 }, original, "CCCC");
    const molecule = selectedMolecule(document);
    const marginal = chain([[0, 0], [0.61, 0], [1.61, 0], [2.61, 0]]);
    const improved = chain([[0, 0], [0.8, 0], [1.8, 0], [2.8, 0]]);
    const warnings: string[] = [];
    expect(layoutEngine.evaluateLayoutQuality(improved.atoms, improved.bonds).passesRelaxed).toBe(false);
    expect(applyNativeMoleculeEngineRelayout(document, molecule.id, () => marginal,
      { targetBondLengthPx: 22, warnings })).toBe(document);
    expect(warnings).toContainEqual(expect.stringMatching(/^Clean Up kept the drawn layout/));
    warnings.length = 0;
    const chosen = applyNativeMoleculeEngineRelayout(document, molecule.id, () => marginal,
      { targetBondLengthPx: 22, warnings, alternateRelayouts: [() => improved] });
    expect(chosen).not.toBe(document);
    expect(chosen).toEqual(applyNativeMoleculeEngineRelayout(document, molecule.id, () => improved,
      { targetBondLengthPx: 22 }));
    expect(warnings).toEqual([]);
  });

  it("refuses a hard-defect reduction that still overlaps atoms", () => {
    const bad = chain([[0, 0], [1, 0], [0.1, 0], [0.2, 0]]);
    const document = insertSmilesMolecule(createPhase4Document("Hard defects"), { x: 400, y: 400 }, bad, "CCCC");
    const molecule = selectedMolecule(document);
    expect(layoutEngine.evaluateLayoutQuality(bad.atoms, bad.bonds).hardDefects).toBeGreaterThan(1);
    expect(layoutEngine.evaluateLayoutQuality(overlap.atoms, overlap.bonds).overlappingAtoms).toHaveLength(1);
    const warnings: string[] = [];
    const chosen = applyNativeMoleculeEngineRelayout(document, molecule.id, () => overlap, { targetBondLengthPx: 22, warnings });
    // Fewer collisions still leave unreadable atoms; preserve the original exactly.
    expect(chosen).toBe(document);
    expect(warnings).toEqual(["Clean Up kept the drawn layout of this structure: the generated layouts put atoms on top of each other."]);
    const lessDistorted = chain([[0, 0], [0.8, 0], [1.8, 0], [2.8, 0]]);
    const withoutDefects = applyNativeMoleculeEngineRelayout(document, molecule.id, () => overlap,
      { targetBondLengthPx: 22, alternateRelayouts: [() => lessDistorted] });
    expect(withoutDefects).toEqual(applyNativeMoleculeEngineRelayout(document, molecule.id, () => lessDistorted,
      { targetBondLengthPx: 22 }));
  });

  it("refuses a hard-defect reduction that still places atoms on overlapping bonds", () => {
    const bad = chain([[0, 0], [1, 0], [0.1, 0], [0.2, 0]]);
    const candidate = chain([[0, 0], [1.08, 0], [0.54, 0], [0.54, 0.92]]);
    const document = insertSmilesMolecule(createPhase4Document("Bond contacts"), { x: 400, y: 400 }, bad, "CCCC");
    const molecule = selectedMolecule(document);
    const quality = layoutEngine.evaluateLayoutQuality(candidate.atoms, candidate.bonds);
    expect(quality.overlappingAtoms).toHaveLength(0);
    expect(quality.atomBondOverlaps.length).toBeGreaterThan(0);
    expect(quality.collinearBondOverlaps.length).toBeGreaterThan(0);
    const warnings: string[] = [];
    const chosen = applyNativeMoleculeEngineRelayout(document, molecule.id, () => candidate, { targetBondLengthPx: 22, warnings });
    expect(chosen).toBe(document);
    expect(warnings).toEqual(["Clean Up kept the drawn layout of this structure: the generated layouts put atoms on bonds."]);
  });

  const linkedRings = (stretch: number): PastedStructureDepiction => {
    const hexagon = Array.from({ length: 6 }, (_, i) => ({ element: "C", charge: 0,
      x: Math.cos(i * Math.PI / 3), y: Math.sin(i * Math.PI / 3) }));
    const ringBonds = Array.from({ length: 6 }, (_, from) => ({ from, to: (from + 1) % 6,
      order: "single" as const, wedge: null }));
    return { atoms: [...hexagon, ...hexagon.map(a => ({ ...a, x: a.x + 2 + stretch }))],
      bonds: [...ringBonds, ...ringBonds.map(b => ({ ...b, from: b.from + 6, to: b.to + 6 })),
        { from: 0, to: 9, order: "single", wedge: null }] };
  };

  const pendantPhenyl = (degrees: number): PastedStructureDepiction => {
    const source = linkedRings(1);
    const angle = degrees * Math.PI / 180;
    return { atoms: [...source.atoms.map((a, i) => i < 6 ? a : { ...a,
      x: 1 + (a.x - 1) * Math.cos(angle) - a.y * Math.sin(angle),
      y: (a.x - 1) * Math.sin(angle) + a.y * Math.cos(angle)
    }), { element: "C", charge: 0, x: 1.5, y: Math.sqrt(3) / 2 }],
    bonds: [...source.bonds, { from: 1, to: 12, order: "single", wedge: null }] };
  };

  it("tries every unmodified strict candidate before a passing rigid repair", () => {
    const strict = pendantPhenyl(0), colliding = pendantPhenyl(35);
    const document = insertSmilesMolecule(createPhase4Document("Rigid repair priority"), { x: 400, y: 400 }, strict, "CC1CCCCC1C1CCCCC1");
    const molecule = selectedMolecule(document);
    const alternate = vi.fn(() => strict);
    const warnings: string[] = [];
    const chosen = applyNativeMoleculeEngineRelayout(document, molecule.id, () => colliding,
      { targetBondLengthPx: 22, alternateRelayouts: [alternate], warnings });
    expect(alternate).toHaveBeenCalledOnce();
    // Alternate winners now receive a conventional rotation; the primary remains untouched.
    const orientation = layoutEngine.conventionalLayoutOrientations(strict.atoms, strict.bonds, -1)[0];
    const oriented = { ...strict, atoms: strict.atoms.map((atom, i) => ({ ...atom, ...orientation.atoms[i] })) };
    expect(chosen).toEqual(applyNativeMoleculeEngineRelayout(document, molecule.id, () => oriented, { targetBondLengthPx: 22 }));
    const repaired = applyNativeMoleculeEngineRelayout(document, molecule.id, () => colliding,
      { targetBondLengthPx: 22, warnings });
    expect(repaired).not.toBe(document);
    const after = selectedMolecule(repaired);
    const indices = new Map(after.atoms.map((a, i) => [a.id, i]));
    expect(layoutEngine.evaluateLayoutQuality(after.atoms, after.bonds.map(b => ({
      from: indices.get(b.fromAtomId)!, to: indices.get(b.toAtomId)!
    }))).passes).toBe(true);
    expect(warnings).toEqual([]);
  });

  it("rejects passing rigid repairs when stereo cannot be read back", () => {
    const strict = pendantPhenyl(0), colliding = pendantPhenyl(35);
    const document = insertSmilesMolecule(createPhase4Document("Rigid repair stereo"), { x: 400, y: 400 }, strict, "CC1CCCCC1C1CCCCC1");
    const molecule = selectedMolecule(document);
    const reference = stereoPerceptionMolfile(molecule);
    let rejectedRepairs = 0;
    const perceiveStereo = (molfile: string) => {
      const depiction = pastedStructureDepictionFromMolfile(molfile);
      const repaired = molfile !== reference && layoutEngine.evaluateLayoutQuality(depiction.atoms, depiction.bonds).hardDefects === 0;
      if (repaired) rejectedRepairs++;
      return depiction.atoms.map((_, i) => ({ isStereoCenter: i === 0,
        descriptor: repaired ? "unspecified" as const : "R" as const }));
    };
    const warnings: string[] = [];
    const chosen = applyNativeMoleculeEngineRelayout(document, molecule.id, () => colliding,
      { targetBondLengthPx: 22, perceiveStereo, warnings });
    expect(rejectedRepairs).toBeGreaterThan(0);
    expect(chosen).toBe(document);
    expect(warnings).toEqual(["Clean Up kept the drawn layout of this structure: the generated layouts put atoms on top of each other."]);
  });

  it("rejects a geometrically passing repair that changes drawn E/Z", () => {
    const alkene = (points: [number, number][]): PastedStructureDepiction => {
      const depiction = chain(points);
      return { ...depiction, bonds: depiction.bonds.map((b, i) => ({ ...b, order: i === 1 ? "double" : "single" })) };
    };
    const h = Math.sin(Math.PI / 9), w = Math.cos(Math.PI / 9);
    const trans = alkene([[-w, -h], [0, 0], [1, 0], [1 + w, h]]);
    const cis = alkene([[-w, -h], [0, 0], [1, 0], [1 + w, -h]]);
    const colliding = alkene([[-w, -h], [0, 0], [1, 0], [-0.7, -0.4]]);
    const document = insertSmilesMolecule(createPhase4Document("Rigid repair E/Z"), { x: 400, y: 400 }, trans, "C/C=C/C");
    const molecule = selectedMolecule(document);
    // Inject a passing geometry to exercise the integration boundary independently of the
    // fragment search. Its altered alkene must never be accepted just for passing quality.
    const search = vi.spyOn(layoutEngine, "repairLayoutOverlaps").mockReturnValue([{
      atoms: [...cis.atoms], quality: layoutEngine.evaluateLayoutQuality(cis.atoms, cis.bonds),
      kind: "substituent swing", pivot: 2, movedAtoms: [3], angleDegrees: -40
    }]);
    try {
      const warnings: string[] = [];
      const chosen = applyNativeMoleculeEngineRelayout(document, molecule.id, () => colliding,
        { targetBondLengthPx: 22, warnings });
      expect(search).toHaveBeenCalledOnce();
      expect(chosen).toBe(document);
      expect(warnings).toEqual(["Clean Up kept the drawn layout of this structure: the generated layouts put atoms on top of each other."]);
    } finally { search.mockRestore(); }
  });

  it.each([
    { name: "benzene Kekulé", size: 6, kekule: true, exempt: true },
    { name: "cyclohexene", size: 6, kekule: false, exempt: true },
    { name: "cycloheptene", size: 7, kekule: false, exempt: true },
    { name: "cyclooctene", size: 8, kekule: false, exempt: false }
  ])("uses only ring topology for the $name repair geometry exemption", ({ size, kekule, exempt }) => {
    const radius = 1 / (2 * Math.sin(Math.PI / size));
    const regular: PastedStructureDepiction = {
      atoms: Array.from({ length: size }, (_, i) => ({ element: "C", charge: 0,
        x: radius * Math.cos(2 * Math.PI * i / size), y: radius * Math.sin(2 * Math.PI * i / size) })),
      bonds: Array.from({ length: size }, (_, from) => ({ from, to: (from + 1) % size,
        order: from === 0 || (kekule && from % 2 === 0) ? "double" : "single", wedge: null }))
    };
    // Reflect only one ligand across the tested double bond, giving it the opposite sign.
    // The proposed repair restores a regular ring; no engine decides whether it is exempt.
    const a = regular.atoms[0], b = regular.atoms[1], ligand = regular.atoms[size - 1];
    const dx = b.x - a.x, dy = b.y - a.y;
    const projection = ((ligand.x - a.x) * dx + (ligand.y - a.y) * dy) / (dx * dx + dy * dy);
    const original = { ...regular, atoms: regular.atoms.map((atom, i) => i !== size - 1 ? atom : {
      ...atom, x: 2 * (a.x + projection * dx) - atom.x, y: 2 * (a.y + projection * dy) - atom.y
    }) };
    const document = insertSmilesMolecule(createPhase4Document("Ring topology repair"), { x: 400, y: 400 },
      original, kekule ? "C1=CC=CC=C1" : `C1=${"C".repeat(size - 1)}1`);
    const molecule = selectedMolecule(document);
    const candidate = { ...molecule, atoms: molecule.atoms.map((atom, i) => ({
      ...atom, x: regular.atoms[i].x, y: -regular.atoms[i].y
    })) };
    const doubleId = molecule.bonds[0].id;
    expect(doubleBondStereoState(molecule).get(doubleId)).toBe(-1);
    expect(doubleBondStereoState(candidate).get(doubleId)).toBe(1);
    const colliding = { ...regular, atoms: regular.atoms.map((atom, i) => i === size - 2 ? regular.atoms[size - 3] : atom) };
    const search = vi.spyOn(layoutEngine, "repairLayoutOverlaps").mockReturnValue([{
      atoms: [...regular.atoms], quality: layoutEngine.evaluateLayoutQuality(regular.atoms, regular.bonds),
      kind: "substituent swing", pivot: 0, movedAtoms: [size - 1], angleDegrees: 40
    }]);
    try {
      const warnings: string[] = [];
      const chosen = applyNativeMoleculeEngineRelayout(document, molecule.id, () => colliding,
        { targetBondLengthPx: 22, warnings });
      expect(search).toHaveBeenCalledOnce();
      if (exempt) {
        expect(chosen).not.toBe(document);
        expect(doubleBondStereoState(selectedMolecule(chosen)).get(doubleId))
          .toBe(doubleBondStereoState(candidate).get(doubleId));
        expect(warnings).toEqual([]);
      } else {
        expect(chosen).toBe(document);
        expect(warnings).toContainEqual(expect.stringMatching(/^Clean Up kept the drawn layout/));
      }
    } finally { search.mockRestore(); }
  });

  it("ranks relaxed candidates by soft score, commits ties with the original, and still prefers a later strict pass", () => {
    const relaxed = linkedRings(1.3);
    const worseRelaxed = linkedRings(1.5);
    const strict = linkedRings(1);
    const document = insertSmilesMolecule(createPhase4Document("Bridge cleanup"), { x: 400, y: 400 }, relaxed, "C1CCCCC1C1CCCCC1");
    const molecule = selectedMolecule(document);
    const warnings: string[] = [];
    const selectedRelaxed = applyNativeMoleculeEngineRelayout(document, molecule.id, () => worseRelaxed,
      { targetBondLengthPx: 22, warnings, alternateRelayouts: [() => relaxed] });
    expect(selectedRelaxed).not.toBe(document);
    expect(selectedRelaxed).toEqual(applyNativeMoleculeEngineRelayout(document, molecule.id, () => relaxed, { targetBondLengthPx: 22 }));
    expect(warnings).toEqual([]);
    const selectedStrict = applyNativeMoleculeEngineRelayout(document, molecule.id, () => relaxed,
      { targetBondLengthPx: 22, alternateRelayouts: [() => worseRelaxed, () => strict] });
    expect(selectedStrict).toEqual(applyNativeMoleculeEngineRelayout(document, molecule.id, () => strict, { targetBondLengthPx: 22 }));
  });

  it("still refuses the only candidate when its atom mapping cannot be trusted", () => {
    const { document, molecule } = fixture();
    expect(() => applyNativeMoleculeEngineRelayout(document, molecule.id, () => ({ ...good, atoms: [] }),
      { targetBondLengthPx: 22 })).toThrow(/atoms/);
  });

  it("still cleans up a bridged graph when a perfect polygon layout is impossible", () => {
    const source = testMoleculeFromSmiles("C1CC2CCC1C2"); // norbornane
    const base = createPhase4Document("Cage cleanup");
    const molecule: MoleculeObject = {
      ...createNativeSingleBondMolecule(base, { x: 400, y: 400 }), ...source,
      atoms: source.atoms.map(a => ({ ...a, x: a.x * 30 + 400, y: a.y * 30 + 400 }))
    };
    const document = applyPatches(base, [
      { op: "addObject", pageId: base.pages[0].id, object: molecule },
      { op: "setSelection", pageId: base.pages[0].id, objectIds: [molecule.id] }
    ]);
    const before = selectedMolecule(document);
    const warnings: string[] = [];
    const chosen = applyNativeMoleculeEngineRelayout(document, before.id, relayoutMolfile2D, { targetBondLengthPx: 22, warnings });
    const after = selectedMolecule(chosen);
    expect(after.atoms).not.toEqual(before.atoms);
    expect(after.atoms.map(a => [a.id, a.element])).toEqual(before.atoms.map(a => [a.id, a.element]));
    expect(after.bonds.map(b => b.order)).toEqual(before.bonds.map(b => b.order));
    expect(warnings).toEqual([]);
  });
});

describe("terminal geometry by hotkey and tool click", () => {
  function terminalMolecule(document: ChemDraftDocument): MoleculeObject {
    const object = document.pages[0].objects.find((candidate) => candidate.type === "molecule");
    if (!object || object.type !== "molecule") throw new Error("Missing terminal-geometry molecule");
    return object;
  }
  function terminalAtom(molecule: MoleculeObject, id: string): MoleculeAtom {
    const found = molecule.atoms.find((candidate) => candidate.id === id);
    if (!found) throw new Error(`Missing atom ${id}`);
    return found;
  }
  function seededBond(order: "single" | "double" | "triple", rotationDegrees = 0): ChemDraftDocument {
    const inserted = insertNativeSingleBondMolecule(createPhase4Document("Terminal geometry"), { x: 300, y: 300 });
    let molecule = terminalMolecule(inserted);
    // Turn the bond about its first atom so the cases do not all lean on one page direction.
    const [pivot, end] = molecule.atoms;
    const radians = rotationDegrees * Math.PI / 180;
    const turned = applyPatch(inserted, { op: "updateObject", objectId: molecule.id, changes: {
      atoms: [pivot!, {
        ...end!,
        x: pivot!.x + (end!.x - pivot!.x) * Math.cos(radians) - (end!.y - pivot!.y) * Math.sin(radians),
        y: pivot!.y + (end!.x - pivot!.x) * Math.sin(radians) + (end!.y - pivot!.y) * Math.cos(radians)
      }]
    } });
    molecule = terminalMolecule(turned);
    const bond = molecule.bonds[0]!;
    return applyNativeMoleculeBondOrderValueTarget(turned, {
      objectId: molecule.id, kind: "bond", bondId: bond.id,
      fromAtomId: bond.fromAtomId, toAtomId: bond.toAtomId, distanceToPointer: 0
    }, order);
  }
  const atomTarget = (molecule: MoleculeObject, atomId = "atom_002") =>
    ({ objectId: molecule.id, kind: "atom" as const, atomId, distanceToPointer: 0 });
  function separationDegrees(origin: MoleculeAtom, left: MoleculeAtom, right: MoleculeAtom): number {
    const first = Math.atan2(left.y - origin.y, left.x - origin.x);
    const second = Math.atan2(right.y - origin.y, right.x - origin.x);
    return Math.abs(((second - first) * 180 / Math.PI + 540) % 360 - 180);
  }

  // Toluene, methylcyclohexane and methylcyclopentane drawn from a C–C bond: the methyl sits on the
  // ring's exterior bisector, 120° from both hexagon bonds or 126° from both pentagon bonds.
  const ringCases = [
    ["single", "benzene", 6],
    ["single", "cyclohexane", 6],
    ["single", "cyclopentane", 5],
    ["double", "cyclohexane", 6],
    ["double", "cyclopentane", 5]
  ] as const;
  for (const method of ["hotkey", "tool click"] as const) {
    for (const rotation of [0, 37, -90]) {
      it.each(ringCases)(`${method} on a %s bond turned ${rotation}°: %s bisects the exterior angle`, (order, template, size) => {
        const document = seededBond(order, rotation);
        const before = terminalMolecule(document);
        const source = terminalAtom(before, "atom_002");
        const after = terminalMolecule(method === "hotkey"
          ? applyNativeRingAttachAtAtomTarget(document, atomTarget(before), template)
          : applyNativeTemplateToolAtTarget(document, atomTarget(before), source, template));
        expect(after.atoms).toHaveLength(before.atoms.length + size - 1);
        expect(after.bonds).toHaveLength(before.bonds.length + size);
        expect(after.bonds.find((bond) => bond.id === before.bonds[0]!.id)).toEqual(before.bonds[0]);
        const ringNeighbors = after.bonds
          .filter((bond) => bond.id !== before.bonds[0]!.id && (bond.fromAtomId === source.id || bond.toAtomId === source.id))
          .map((bond) => terminalAtom(after, bond.fromAtomId === source.id ? bond.toAtomId : bond.fromAtomId));
        expect(ringNeighbors).toHaveLength(2);
        const exteriorHalf = 90 + 180 / size;
        const angles = ringNeighbors
          .map((neighbor) => separationDegrees(terminalAtom(after, source.id), terminalAtom(after, "atom_001"), neighbor));
        expect(angles).toEqual([expect.closeTo(exteriorHalf, 1), expect.closeTo(exteriorHalf, 1)]);
      });
    }
  }

  it("keeps the exterior bisector when the hotkey commits a displayed growth arrow", () => {
    const document = seededBond("single");
    const before = terminalMolecule(document);
    const source = terminalAtom(before, "atom_002");
    const parent = terminalAtom(before, "atom_001");
    const arrow = Math.atan2(parent.y - source.y, parent.x - source.x) + 2 * Math.PI / 3;
    const after = terminalMolecule(applyNativeRingAttachAtAtomTarget(document, atomTarget(before), "cyclohexane", {
      newAtomPoint: { x: source.x + Math.cos(arrow) * 40, y: source.y + Math.sin(arrow) * 40 },
      direction: { x: Math.cos(arrow), y: Math.sin(arrow) }
    }));
    const neighbors = after.bonds
      .filter((bond) => bond.id !== before.bonds[0]!.id && (bond.fromAtomId === source.id || bond.toAtomId === source.id))
      .map((bond) => terminalAtom(after, bond.fromAtomId === source.id ? bond.toAtomId : bond.fromAtomId));
    expect(neighbors.map((neighbor) => separationDegrees(source, parent, neighbor)))
      .toEqual([expect.closeTo(120, 1), expect.closeTo(120, 1)]);
  });

  function edgeRingBond(y = 300): ChemDraftDocument {
    const document = seededBond("single");
    const molecule = terminalMolecule(document);
    expect(document.pages[0].width).toBe(816);
    return applyPatch(document, { op: "updateObject", objectId: molecule.id, changes: {
      atoms: molecule.atoms.map((atom) => ({ ...atom, x: atom.id === "atom_001" ? 761 : 783, y }))
    } });
  }

  for (const method of ["hotkey", "tool click"] as const) {
    it.each([
      ["3", "benzene"],
      ["6", "cyclohexane"],
      ["7", "cyclopentane"]
    ] as const)(`${method} %s: refuses the %s ring 33 units from the right page edge and leaves the document unchanged`, (_key, template) => {
      // No turn of the ring fits the page with every angle at the source at 90 degrees or more.
      const document = edgeRingBond();
      const snapshot = structuredClone(document);
      const before = terminalMolecule(document);
      const source = terminalAtom(before, "atom_002");
      if (method === "hotkey") {
        expect(nativeRingHotkeyAttachAtAtomTarget(document, atomTarget(before), template))
          .toEqual({ document, refusal: "sprout-page-edge" });
      } else {
        expect(applyNativeTemplateToolAtTarget(document, atomTarget(before), source, template)).toBe(document);
      }
      expect(document).toEqual(snapshot);
    });
  }

  // The right carbon of an ethane drawn left to right, `edge` units from the page's right edge.
  function ethaneAtRightEdge(edge: number): ChemDraftDocument {
    const seed = edgeRingBond();
    const molecule = terminalMolecule(seed);
    return applyPatch(seed, { op: "updateObject", objectId: molecule.id, changes: {
      atoms: molecule.atoms.map((atom) => ({ ...atom, x: atom.id === "atom_001" ? 816 - edge - 22 : 816 - edge }))
    } });
  }
  // Angles, in degrees, between the old bond and each of the two new ring bonds at the source.
  function attachmentAngles(after: MoleculeObject): number[] {
    const source = terminalAtom(after, "atom_002");
    return after.bonds
      .filter((bond) => bond.id !== "bond_001" && (bond.fromAtomId === source.id || bond.toAtomId === source.id))
      .map((bond) => terminalAtom(after, bond.fromAtomId === source.id ? bond.toAtomId : bond.fromAtomId))
      .map((neighbor) => separationDegrees(source, terminalAtom(after, "atom_001"), neighbor));
  }

  // A hexagon needs about 38 units of room to sit turned, with its two bonds at the source 90 and
  // 150 degrees from the old bond (a pentagon sits at 126 and 126). Nearer the edge no turn gives
  // every angle at the source 90 degrees or more, so the ring is refused and nothing changes.
  // Coordinates are rounded to 0.1, so the angles are checked to half a degree.
  const ringAtEdgeCases = [
    ["3", "benzene", 6, 38.5, [90, 150]],
    ["6", "cyclohexane", 6, 38.5, [90, 150]],
    ["7", "cyclopentane", 5, 38.5, [126, 126]]
  ] as const;
  const ringRefusedAtEdgeCases = [
    ["3", "benzene", 28.5], ["3", "benzene", 21.5],
    ["6", "cyclohexane", 28.5], ["6", "cyclohexane", 21.5],
    ["7", "cyclopentane", 28.5], ["7", "cyclopentane", 21.5]
  ] as const;
  for (const method of ["hotkey", "tool click"] as const) {
    it.each(ringAtEdgeCases)(`${method} %s: %s attaches on the page about one bond from the right edge (%s units, angles %j)`, (_key, template, size, edge, expectedAngles) => {
      const document = ethaneAtRightEdge(edge);
      const before = terminalMolecule(document);
      const source = terminalAtom(before, "atom_002");
      const result = method === "hotkey"
        ? nativeRingHotkeyAttachAtAtomTarget(document, atomTarget(before), template)
        : { document: applyNativeTemplateToolAtTarget(document, atomTarget(before), source, template), refusal: undefined };
      expect(result.refusal).toBeUndefined();
      const after = terminalMolecule(result.document);
      expect(after.atoms).toHaveLength(size + 1);
      expect(after.bonds).toHaveLength(size + 1);
      expect(after.atoms.slice(0, 2)).toEqual(before.atoms);
      expect(after.bonds[0]).toEqual(before.bonds[0]);
      const { width, height } = document.pages[0];
      for (const atom of after.atoms) {
        expect(atom.x).toBeGreaterThanOrEqual(0);
        expect(atom.x).toBeLessThanOrEqual(width);
        expect(atom.y).toBeGreaterThanOrEqual(0);
        expect(atom.y).toBeLessThanOrEqual(height);
      }
      const angles = attachmentAngles(after).sort((left, right) => left - right);
      expect(angles).toHaveLength(2);
      angles.forEach((angle, index) => expect(angle).toBeCloseTo(expectedAngles[index]!, 0));
      for (const angle of angles) expect(angle).toBeGreaterThanOrEqual(90 - 0.5);
    });

    it.each(ringRefusedAtEdgeCases)(`${method} %s: %s is refused about one bond from the right edge (%s units) and the document is unchanged`, (_key, template, edge) => {
      const document = ethaneAtRightEdge(edge);
      const snapshot = structuredClone(document);
      const before = terminalMolecule(document);
      const source = terminalAtom(before, "atom_002");
      if (method === "hotkey") {
        expect(nativeRingHotkeyAttachAtAtomTarget(document, atomTarget(before), template))
          .toEqual({ document, refusal: "sprout-page-edge" });
      } else {
        expect(applyNativeTemplateToolAtTarget(document, atomTarget(before), source, template)).toBe(document);
      }
      expect(document).toEqual(snapshot);
    });
  }

  it.each(["hotkey", "tool click"] as const)("%s refuses a ring one bond from the edge when atoms block every turn", (method) => {
    const seed = ethaneAtRightEdge(21.5);
    const molecule = terminalMolecule(seed);
    const source = terminalAtom(molecule, "atom_002");
    const document = applyPatch(seed, { op: "updateObject", objectId: molecule.id, changes: {
      atoms: [...molecule.atoms,
        { id: "atom_003", element: "C", x: source.x, y: source.y - 22, formalCharge: 0 },
        { id: "atom_004", element: "C", x: source.x, y: source.y + 22, formalCharge: 0 }]
    } });
    const snapshot = structuredClone(document);
    const target = atomTarget(terminalMolecule(document));
    for (const template of ["benzene", "cyclohexane", "cyclopentane"] as const) {
      if (method === "hotkey") {
        expect(nativeRingHotkeyAttachAtAtomTarget(document, target, template))
          .toEqual({ document, refusal: "sprout-page-edge" });
      } else {
        expect(applyNativeTemplateToolAtTarget(document, target, source, template)).toBe(document);
      }
    }
    expect(document).toEqual(snapshot);
  });

  it.each(["hotkey", "tool click"] as const)("%s routes a rotated ring around atoms blocking the turns that pass the angle rule", (method) => {
    // 38.5 units from the edge: the +/-30 turns reach 90 degrees, so only clearance can reject them.
    const seed = ethaneAtRightEdge(38.5);
    const molecule = terminalMolecule(seed);
    const attach = (document: ChemDraftDocument) => {
      const before = terminalMolecule(document);
      const source = terminalAtom(before, "atom_002");
      return method === "hotkey"
        ? nativeRingHotkeyAttachAtAtomTarget(document, atomTarget(before), "cyclohexane")
        : { document: applyNativeTemplateToolAtTarget(document, atomTarget(before), source, "cyclohexane"), refusal: undefined };
    };
    const withObstacle = (document: ChemDraftDocument, atom: { x: number; y: number }, id: string) => {
      const current = terminalMolecule(document);
      return applyPatch(document, { op: "updateObject", objectId: current.id, changes: {
        atoms: [...current.atoms, { id, element: "C", x: atom.x, y: atom.y, formalCharge: 0 }]
      } });
    };
    const ringAtoms = (document: ChemDraftDocument) => terminalMolecule(document).atoms.filter((atom) => atom.id !== "atom_001" && atom.id !== "atom_002");
    const first = attach(seed);
    expect(first.refusal).toBeUndefined();
    const firstAtoms = ringAtoms(first.document);
    expect(firstAtoms).toHaveLength(5);
    // Block the first placement's far atom: the mirrored turn must be used instead.
    const blockedOnce = withObstacle(seed, firstAtoms[2]!, "atom_900");
    const second = attach(blockedOnce);
    expect(second.refusal).toBeUndefined();
    const secondAtoms = ringAtoms(second.document).filter((atom) => atom.id !== "atom_900");
    expect(secondAtoms).toHaveLength(5);
    expect(secondAtoms.some((atom) => Math.hypot(atom.x - firstAtoms[2]!.x, atom.y - firstAtoms[2]!.y) < 1)).toBe(false);
    // Block the second placement too: no turn is both 90 degrees and clear, so the ring is refused.
    const blockedTwice = withObstacle(blockedOnce, secondAtoms[2]!, "atom_901");
    const snapshot = structuredClone(blockedTwice);
    const target = atomTarget(terminalMolecule(blockedTwice));
    if (method === "hotkey") {
      expect(nativeRingHotkeyAttachAtAtomTarget(blockedTwice, target, "cyclohexane"))
        .toEqual({ document: blockedTwice, refusal: "sprout-page-edge" });
    } else {
      expect(applyNativeTemplateToolAtTarget(blockedTwice, target, terminalAtom(terminalMolecule(blockedTwice), "atom_002"), "cyclohexane")).toBe(blockedTwice);
    }
    expect(blockedTwice).toEqual(snapshot);
    expect(molecule.atoms).toHaveLength(2);
  });

  it.each(["hotkey", "tool click"] as const)("%s refuses a ring near the top and right edges when no turn reaches 90 degrees", (method) => {
    // 20 units from the top, 33 from the right: every turn that fits the page leaves an angle under 90.
    const document = edgeRingBond(20);
    const snapshot = structuredClone(document);
    const before = terminalMolecule(document);
    const source = terminalAtom(before, "atom_002");
    if (method === "hotkey") {
      expect(nativeRingHotkeyAttachAtAtomTarget(document, atomTarget(before), "benzene"))
        .toEqual({ document, refusal: "sprout-page-edge" });
    } else {
      expect(applyNativeTemplateToolAtTarget(document, atomTarget(before), source, "benzene")).toBe(document);
    }
    expect(document).toEqual(snapshot);
  });

  it.each(["hotkey", "tool click"] as const)("%s refuses a ring at a two-bond atom near the page edge when no turn reaches 90 degrees", (method) => {
    const seed = edgeRingBond();
    const molecule = terminalMolecule(seed);
    const document = applyPatch(seed, { op: "updateObject", objectId: molecule.id, changes: {
      atoms: [...molecule.atoms, { id: "atom_003", element: "C", x: 783, y: 278, formalCharge: 0 }],
      bonds: [...molecule.bonds, { id: "bond_002", fromAtomId: "atom_002", toAtomId: "atom_003", order: "single" }]
    } });
    const snapshot = structuredClone(document);
    const before = terminalMolecule(document);
    const source = terminalAtom(before, "atom_002");
    // The widest gap overflows; the narrow gap and every turn that fits leave an angle under 90.
    if (method === "hotkey") {
      expect(nativeRingHotkeyAttachAtAtomTarget(document, atomTarget(before), "cyclohexane"))
        .toEqual({ document, refusal: "sprout-page-edge" });
    } else {
      expect(applyNativeTemplateToolAtTarget(document, atomTarget(before), source, "cyclohexane")).toBe(document);
    }
    expect(document).toEqual(snapshot);
  });

  for (const method of ["hotkey", "tool click"] as const) {
    it.each([[-23, -1], [839, 817]])(`${method} allows an existing source outside the page when every new atom fits (%s, %s)`, (parentX, sourceX) => {
      const seed = edgeRingBond();
      const molecule = terminalMolecule(seed);
      const document = applyPatch(seed, { op: "updateObject", objectId: molecule.id, changes: {
        atoms: molecule.atoms.map((atom) => ({ ...atom, x: atom.id === "atom_001" ? parentX : sourceX }))
      } });
      const before = terminalMolecule(document);
      const source = terminalAtom(before, "atom_002");
      const after = terminalMolecule(method === "hotkey"
        ? applyNativeRingAttachAtAtomTarget(document, atomTarget(before), "cyclohexane")
        : applyNativeTemplateToolAtTarget(document, atomTarget(before), source, "cyclohexane"));
      expect(after.atoms).toHaveLength(7);
      expect(after.chemistry?.formula).toBe("C7H14");
      expect(after.atoms.slice(0, 2)).toEqual(before.atoms);
      expect(after.bonds[0]).toEqual(before.bonds[0]);
      expect(after.atoms.slice(2).every((atom) => atom.x >= 0 && atom.x <= 816
        && atom.y >= 0 && atom.y <= document.pages[0].height)).toBe(true);
    });
  }

  it.each(["atom overlap", "bond crossing"] as const)("refuses page-fitting fallbacks blocked by %s", (obstruction) => {
    const seed = edgeRingBond();
    const molecule = terminalMolecule(seed);
    const obstacles: MoleculeAtom[] = obstruction === "atom overlap"
      // Atoms to the right, above and below: a ring turned to fit the page still lands on one.
      ? [{ id: "atom_003", element: "C", x: 805, y: 300, formalCharge: 0 },
        { id: "atom_004", element: "C", x: 783, y: 278, formalCharge: 0 },
        { id: "atom_005", element: "C", x: 783, y: 322, formalCharge: 0 }]
      : [{ id: "atom_003", element: "C", x: 800, y: 200, formalCharge: 0 },
        { id: "atom_004", element: "C", x: 800, y: 400, formalCharge: 0 }];
    const document = applyPatch(seed, { op: "updateObject", objectId: molecule.id, changes: {
      atoms: [...molecule.atoms, ...obstacles],
      bonds: [...molecule.bonds, ...(obstruction === "bond crossing"
        ? [{ id: "bond_002", fromAtomId: "atom_003", toAtomId: "atom_004", order: "single" as const }] : [])]
    } });
    const snapshot = structuredClone(document);
    const target = atomTarget(molecule);
    const point = terminalAtom(molecule, "atom_002");
    expect(nativeRingHotkeyAttachAtAtomTarget(document, target, "cyclohexane"))
      .toEqual({ document, refusal: "sprout-page-edge" });
    expect(nativeTemplatePlacementResult(document, { point, target }, "cyclohexane"))
      .toEqual({ refusal: "sprout-page-edge" });
    expect(planNativeTemplatePlacement(document, { point, target }, "cyclohexane")).toBeUndefined();
    expect(applyNativeTemplateToolAtTarget(document, target, point, "cyclohexane")).toBe(document);
    expect(document).toEqual(snapshot);
  });

  it.each(["benzene", "cyclohexane", "cyclopentane"] as const)("refuses %s with the existing page-edge reason when no orientation fits", (template) => {
    const seed = edgeRingBond(11);
    const before = terminalMolecule(seed);
    const positioned = applyPatch(seed, { op: "updateObject", objectId: before.id, changes: {
      atoms: before.atoms.map((atom) => ({ ...atom, x: atom.id === "atom_001" ? 0 : 22 }))
    } });
    const document = { ...positioned, pages: positioned.pages.map((page) => ({
      ...page, width: 22, height: 22,
      layout: createCustomPageLayout(22 / 96, 22 / 96, "inch", { top: 0, right: 0, bottom: 0, left: 0 })
    })) };
    const snapshot = structuredClone(document);
    const target = atomTarget(terminalMolecule(document));
    const result = nativeRingHotkeyAttachAtAtomTarget(document, target, template);
    expect(result.refusal).toBe("sprout-page-edge");
    expect(result.document).toBe(document);
    expect(applyNativeTemplateToolAtTarget(document, target, terminalAtom(terminalMolecule(document), "atom_002"), template)).toBe(document);
    expect(document).toEqual(snapshot);
  });

  for (const method of ["hotkey 1", "single-bond tool click"] as const) {
    it.each([0, 37, -90])(`${method}: ethyne turned %s° grows propyne straight through the sp carbon`, (rotation) => {
      const document = seededBond("triple", rotation);
      const before = terminalMolecule(document);
      const after = terminalMolecule(method === "hotkey 1"
        ? applySingleBondToolAtNativeAtom(document, atomTarget(before))
        : applySingleBondToolAtPoint(document, terminalAtom(before, "atom_002")));
      expect(after.atoms).toHaveLength(3);
      expect(after.bonds.map((bond) => bond.order)).toEqual(["triple", "single"]);
      expect(after.chemistry?.formula).toBe("C3H4");
      expect(separationDegrees(terminalAtom(after, "atom_002"), terminalAtom(after, "atom_001"), terminalAtom(after, "atom_003")))
        .toBeCloseTo(180, 1);
    });
  }

  it.each(["single", "double"] as const)("hotkey 1 still grows a %s-bond end at the chain angle", (order) => {
    const document = seededBond(order);
    const after = terminalMolecule(applySingleBondToolAtNativeAtom(document, atomTarget(terminalMolecule(document))));
    expect(separationDegrees(terminalAtom(after, "atom_002"), terminalAtom(after, "atom_001"), terminalAtom(after, "atom_003")))
      .toBeCloseTo(120, 1);
  });

  it("offers only the straight-through direction on an alkyne end's growth arrow", () => {
    const document = seededBond("triple");
    const molecule = terminalMolecule(document);
    const source = terminalAtom(molecule, "atom_002");
    const parent = terminalAtom(molecule, "atom_001");
    const preview = previewNativeMoleculeBondGrowth(molecule, source, document.pages[0].width, document.pages[0].height)!;
    expect(preview.candidateDirections).toHaveLength(1);
    const away = Math.atan2(source.y - parent.y, source.x - parent.x);
    expect(preview.direction.x).toBeCloseTo(Math.cos(away), 6);
    expect(preview.direction.y).toBeCloseTo(Math.sin(away), 6);
  });

  // A bond dragged off atom_002, one bond length out, with the pointer `bondAngleDegrees` from the
  // existing bond to atom_001; `altKey` is Alt/Option, the placement tools' free-angle modifier on
  // both platforms. Returns the absolute page aims of the pointer and of the bond that landed.
  function dragFromEnd(document: ChemDraftDocument, bondAngleDegrees: number, altKey: boolean) {
    const before = terminalMolecule(document);
    const source = terminalAtom(before, "atom_002");
    const parent = terminalAtom(before, "atom_001");
    const length = Math.hypot(source.x - parent.x, source.y - parent.y);
    const pointerAim = Math.atan2(parent.y - source.y, parent.x - source.x) * 180 / Math.PI + bondAngleDegrees;
    const radians = pointerAim * Math.PI / 180;
    const point = { x: source.x + Math.cos(radians) * length, y: source.y + Math.sin(radians) * length };
    const after = terminalMolecule(applyFreeformSingleBondToolAtPoint(document, before.id, source.id, point, { placementAltKey: altKey }));
    const grown = terminalAtom(after, "atom_003");
    const aim = Math.atan2(grown.y - source.y, grown.x - source.x) * 180 / Math.PI;
    const turn = (degrees: number) => ((degrees % 360) + 540) % 360 - 180;
    return { after, source, parent, grown, length, pointerAim: turn(pointerAim), aim: turn(aim) };
  }

  it.each([0, 37, -90])("a drag off an ethyne end turned %s° and aimed 140° from it snaps collinear", (rotation) => {
    const { after, grown, source, parent, length } = dragFromEnd(seededBond("triple", rotation), 140, false);
    expect(after.bonds.map((bond) => bond.order)).toEqual(["triple", "single"]);
    expect(after.chemistry?.formula).toBe("C3H4");
    expect(separationDegrees(source, parent, grown)).toBeCloseTo(180, 6);
    expect(Math.hypot(grown.x - source.x, grown.y - source.y)).toBeCloseTo(length, 6);
  });

  // Ethyne flush with the right edge of the 816-wide page (atoms at x 776 and 816): the
  // straight-through position lies off the page and would clamp back onto the sp carbon itself, a
  // zero-length bond and an invisible extra carbon.
  const seededBondLength = (() => {
    const [first, second] = terminalMolecule(seededBond("triple", 0)).atoms;
    return Math.hypot(second!.x - first!.x, second!.y - first!.y);
  })();
  function edgeEthyne(): ChemDraftDocument {
    const document = seededBond("triple", 0);
    expect(document.pages[0].width).toBe(816);
    const molecule = terminalMolecule(document);
    return applyPatch(document, { op: "updateObject", objectId: molecule.id, changes: {
      atoms: molecule.atoms.map((atom) => ({ ...atom, x: atom.id === "atom_001" ? 776 : 816, y: 300 }))
    } });
  }
  function expectVisibleBondOffEdge(after: MoleculeObject) {
    const source = terminalAtom(after, "atom_002");
    const grown = terminalAtom(after, "atom_003");
    expect(after.bonds.map((bond) => bond.order)).toEqual(["triple", "single"]);
    expect(after.chemistry?.formula).toBe("C3H4");
    expect(Math.hypot(grown.x - source.x, grown.y - source.y)).toBeGreaterThanOrEqual(seededBondLength * 0.5);
    expect(grown.x).toBeLessThanOrEqual(816);
    expect(separationDegrees(source, terminalAtom(after, "atom_001"), grown)).toBeLessThan(150);
  }

  it("hotkey 1 on an ethyne end at the page edge grows a visible angled bond, never a zero-length one", () => {
    const document = edgeEthyne();
    expectVisibleBondOffEdge(terminalMolecule(applySingleBondToolAtNativeAtom(document, atomTarget(terminalMolecule(document)))));
  });

  it("a drag off an ethyne end at the page edge grows a visible angled bond, never a zero-length one", () => {
    const document = edgeEthyne();
    const before = terminalMolecule(document);
    const after = terminalMolecule(applyFreeformSingleBondToolAtPoint(
      document, before.id, "atom_002", { x: 836, y: 265 }, { placementAltKey: false }
    ));
    expectVisibleBondOffEdge(after);
    expect(terminalAtom(after, "atom_003").y).toBeLessThan(300);
  });

  // Ethyne tucked into the bottom-right corner of the page, its bond running up and left: the
  // straight-through position and both chain-angle positions all clamp to under half a bond.
  function cornerEthyne(): ChemDraftDocument {
    const document = seededBond("triple", 0);
    const { width, height } = document.pages[0];
    expect(width).toBe(816);
    const molecule = terminalMolecule(document);
    const leg = seededBondLength / Math.SQRT2;
    return applyPatch(document, { op: "updateObject", objectId: molecule.id, changes: {
      atoms: molecule.atoms.map((atom) => atom.id === "atom_001"
        ? { ...atom, x: width - leg, y: height - leg }
        : { ...atom, x: width, y: height })
    } });
  }

  it("hotkey 1 on an ethyne end boxed in by the page edge adds nothing and says the page edge blocks it", () => {
    const document = cornerEthyne();
    const before = terminalMolecule(document);
    expect(previewNativeMoleculeBondGrowth(before, terminalAtom(before, "atom_002"), document.pages[0].width, document.pages[0].height))
      .toBeUndefined();
    const result = nativeSingleBondHotkeyAtAtomTarget(document, atomTarget(before));
    expect(result.document).toBe(document);
    expect(result.refusal).toBe("sprout-page-edge");
  });

  it("a bond-tool click on an ethyne end boxed in by the page edge adds no bond and says the page edge blocks it", () => {
    const document = cornerEthyne();
    const selected = selectDocumentObject(document, terminalMolecule(document).id);
    const point = terminalAtom(terminalMolecule(selected), "atom_002");
    const result = nativeSingleBondToolAtPoint(selected, point);
    expect(result.document).toBe(selected);
    expect(result.refusal).toBe("sprout-page-edge");
    expect(applySingleBondToolAtPoint(selected, point)).toBe(selected);
  });

  it("the growth arrow at the page edge previews the direction the placed bond takes", () => {
    const document = edgeEthyne();
    const before = terminalMolecule(document);
    const source = terminalAtom(before, "atom_002");
    const preview = previewNativeMoleculeBondGrowth(before, source, document.pages[0].width, document.pages[0].height)!;
    const grown = terminalAtom(terminalMolecule(applySingleBondToolAtNativeAtom(document, atomTarget(before))), "atom_003");
    const length = Math.hypot(grown.x - source.x, grown.y - source.y);
    const placed = { x: (grown.x - source.x) / length, y: (grown.y - source.y) / length };
    expect(preview.direction.x).toBeCloseTo(placed.x, 6);
    expect(preview.direction.y).toBeCloseTo(placed.y, 6);
    expect(preview.candidateDirections[0]!.x).toBeCloseTo(placed.x, 6);
    expect(preview.candidateDirections[0]!.y).toBeCloseTo(placed.y, 6);
    // No option points off the page: the source sits on its right edge.
    for (const direction of preview.candidateDirections) {
      expect(direction.x).toBeLessThan(1e-6);
    }
  });

  it("a drag off an ethyne end at the page edge falls back to the style's chain angle", () => {
    // The ethyne stands upright 0.4 bond lengths below the top edge, so the straight-through aim
    // clamps to under half a bond; a 105° chain angle keeps the fallback bond on the page.
    const inserted = seededBond("triple", 0);
    const molecule = terminalMolecule(inserted);
    const document = applyPatch(inserted, { op: "updateObject", objectId: molecule.id, changes: {
      style: { ...molecule.style, chainAngleDegrees: 105 },
      atoms: molecule.atoms.map((atom) => ({
        ...atom, x: 400, y: atom.id === "atom_001" ? seededBondLength * 1.4 : seededBondLength * 0.4
      }))
    } });
    const after = terminalMolecule(applyFreeformSingleBondToolAtPoint(
      document, molecule.id, "atom_002", { x: 440, y: 0 }, { placementAltKey: false }
    ));
    const source = terminalAtom(after, "atom_002");
    const grown = terminalAtom(after, "atom_003");
    expect(after.bonds.map((bond) => bond.order)).toEqual(["triple", "single"]);
    expect(grown.x).toBeGreaterThan(source.x);
    expect(grown.y).toBeGreaterThanOrEqual(0);
    expect(Math.hypot(grown.x - source.x, grown.y - source.y)).toBeCloseTo(seededBondLength, 6);
    expect(separationDegrees(source, terminalAtom(after, "atom_001"), grown)).toBeCloseTo(105, 6);
  });

  it("a bond-tool press on an ethyne end boxed in by the page edge can still start an Alt/Option drag inward", () => {
    const document = cornerEthyne();
    const selected = selectDocumentObject(document, terminalMolecule(document).id);
    const before = terminalMolecule(selected);
    const source = terminalAtom(before, "atom_002");
    const { width, height } = selected.pages[0];
    // No default click growth here, yet the press still picks the atom as a drag source.
    expect(previewNativeMoleculeBondGrowth(before, source, width, height)).toBeUndefined();
    expect(nativeBondDragSourceAtomId(before, source)).toBe("atom_002");
    // Released without dragging, the click still refuses with the page-edge reason.
    expect(nativeSingleBondToolAtPoint(selected, source).refusal).toBe("sprout-page-edge");
    // Dragged straight left with Alt/Option, along the bottom edge: room, and the aim is kept.
    const result = nativeFreeformSingleBondToolAtPoint(
      selected, before.id, "atom_002", { x: source.x - seededBondLength, y: source.y }, { placementAltKey: true }
    );
    expect(result.refusal).toBeUndefined();
    const after = terminalMolecule(result.document);
    const grown = terminalAtom(after, "atom_003");
    expect(after.bonds.map((bond) => bond.order)).toEqual(["triple", "single"]);
    expect(grown.y).toBeCloseTo(source.y, 6);
    expect(source.x - grown.x).toBeCloseTo(seededBondLength, 6);
  });

  it("a bond-tool press on a full group label remains a drag source", () => {
    const document = cornerEthyne();
    const molecule = terminalMolecule(document);
    const saturated: MoleculeObject = { ...molecule, atoms: molecule.atoms.map((atom) =>
      atom.id === "atom_002" ? { ...atom, element: "OMe" } : atom
    ) };
    // Growth eligibility is independent of the group label's valence.
    expect(nativeBondDragSourceAtomId(saturated, terminalAtom(saturated, "atom_002"))).toBe("atom_002");
  });

  it("an Alt/Option drag off an ethyne end at the page edge never swaps the aim for another angle", () => {
    const document = selectDocumentObject(edgeEthyne(), terminalMolecule(edgeEthyne()).id);
    const molecule = terminalMolecule(document);
    // Straight through, past the right edge: the user's own aim, so it is refused, not bent.
    const free = nativeFreeformSingleBondToolAtPoint(
      document, molecule.id, "atom_002", { x: 816 + seededBondLength, y: 300 }, { placementAltKey: true }
    );
    expect(free.document).toBe(document);
    expect(free.refusal).toBe("sprout-page-edge");
    // Up and right, past the edge: still refused rather than redirected.
    const upRight = nativeFreeformSingleBondToolAtPoint(
      document, molecule.id, "atom_002", { x: 836, y: 265 }, { placementAltKey: true }
    );
    expect(upRight.document).toBe(document);
    expect(upRight.refusal).toBe("sprout-page-edge");
    // Default mode, same drag: the straight-through snap still gives way to the chain angle.
    const snapped = nativeFreeformSingleBondToolAtPoint(
      document, molecule.id, "atom_002", { x: 836, y: 265 }, { placementAltKey: false }
    );
    expect(snapped.refusal).toBeUndefined();
    expectVisibleBondOffEdge(terminalMolecule(snapped.document));
  });

  it("a drag off an ethyne end with Alt/Option follows the pointer", () => {
    const { aim, pointerAim, grown, source, parent } = dragFromEnd(seededBond("triple", 37), 140, true);
    expect(aim).toBeCloseTo(pointerAim, 6);
    expect(separationDegrees(source, parent, grown)).toBeCloseTo(140, 6);
  });

  it.each(["single", "double"] as const)("a drag off a %s-bond end keeps the 15° placement grid; Alt/Option frees it", (order) => {
    const snapped = dragFromEnd(seededBond(order, 37), 140, false);
    expect(snapped.aim / 15).toBeCloseTo(Math.round(snapped.pointerAim / 15), 6);
    expect(snapped.aim).not.toBeCloseTo(snapped.pointerAim, 1);
    const free = dragFromEnd(seededBond(order, 37), 140, true);
    expect(free.aim).toBeCloseTo(free.pointerAim, 6);
  });
});

describe("stored text frame preservation", () => {
  it("does not remeasure any text width when loading or normalizing existing documents", () => {
    let drawing = createPhase4Document("Old text frames");
    for (const [index, mode] of [undefined, "auto", "fixed-width", "fixed-size"].entries()) {
      drawing = structuredClone(insertNativeTextObject(drawing, { x: 100, y: 100 + index * 50 }, "CCCCCCCCC",
        { fontSizePx: 18 }));
      const object = drawing.pages[0]!.objects.at(-1)! as TextObject;
      object.width = 106.44 + index;
      if (mode) object.style.textBoxSizingMode = mode;
      else delete object.style.textBoxSizingMode;
    }
    const widths = (document: ChemDraftDocument) => document.pages.flatMap(page => page.objects)
      .filter((object): object is TextObject => object.type === "text").map(object => [object.id, object.width]);
    const loaded = deserializeDocument(serializeDocument(drawing));
    expect(widths(loaded)).toEqual(widths(drawing));
    const normalized = normalizeCommittedDocument(loaded);
    expect(widths(normalized)).toEqual(widths(drawing));
    expect(widths(normalizeCommittedDocument(normalized))).toEqual(widths(drawing));
  });
});

describe("picture aspect ratio under resize", () => {
  // A real 1 × 1 PNG, drawn at 120 × 60 page units and rotated.
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
  function pictureDocument() {
    const document = emptyPictureDocument({ title: "Pictures" });
    const picture = { ...createImageGraphicObject({ id: "image-1", mimeType: "image/png", dataBase64: png, center: { x: 200, y: 200 } }),
      x: 140, y: 170, width: 120, height: 60, rotation: 30 };
    const rect = { ...picture, id: "rect-1", graphicKind: "rect" as const, data: {}, x: 300, y: 300, rotation: 0 };
    return applyPatches(document, [
      { op: "addObject", pageId: document.pages[0]!.id, object: picture },
      { op: "addObject", pageId: document.pages[0]!.id, object: rect }
    ]);
  }
  const frame = (document: ChemDraftDocument, id: string) => {
    const object = document.pages[0]!.objects.find(candidate => candidate.id === id)!;
    return { x: object.x, y: object.y, width: object.width, height: object.height, rotation: object.rotation };
  };

  it("scales a stretched picture uniformly by the mean factor, keeping rotation, while other graphics stretch", () => {
    const stretched = scaleDocumentObjectsAroundPoint(pictureDocument(), ["image-1", "rect-1"], { x: 0, y: 0 }, 2, 0.5);
    const picture = frame(stretched, "image-1");
    expect(picture.width / picture.height).toBeCloseTo(2, 10);
    expect(picture.width).toBeCloseTo(120, 10);
    expect(picture.rotation).toBe(30);
    // The centre still follows the stretch, so a picture keeps its place inside a stretched group.
    expect({ x: picture.x + picture.width / 2, y: picture.y + picture.height / 2 }).toEqual({ x: 400, y: 100 });
    expect(frame(stretched, "rect-1")).toMatchObject({ width: 240, height: 30 });
  });

  it("scales a picture exactly under a uniform resize", () => {
    const scaled = scaleDocumentObjectsAroundPoint(pictureDocument(), ["image-1"], { x: 200, y: 200 }, 1.5, 1.5);
    expect(frame(scaled, "image-1")).toEqual({ x: 110, y: 155, width: 180, height: 90, rotation: 30 });
  });
});
