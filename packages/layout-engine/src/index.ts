export * from "./layoutQuality";
export * from "./electronMarkPlacement";
export * from "./electronMarkCarry";
export { BoldBondStyle } from "./boldBonds";
import { boldBondWidth, boldBondPolygonPoints, boldBondEdgeOffsets,
  type BoldBondNeighbor, type BoldBondJoin, type BoldBondJointCache } from "./boldBonds";
import { nativeChargeMarkSizePx, nativeAtomHitRadiusPx } from "./electronMarkPlacement";
import { carriedElectronMarkInkRadius, carriedMarkLabelDepth, carryElectronMarksWithAtoms, type CarriedMarkLabelBox } from "./electronMarkCarry";
export { graphicObjectVisualBounds, rotatedGraphicLocalBounds } from "./graphicBounds";
import type { LayoutLabelBox } from "./layoutQuality";
import { bondsOverlap } from "./layoutQuality";
export * from "./layoutRepair";
export * from "./layoutBranchReflection";
export { routeAtomAnnotationLeaders, type AnnotationLeader } from "./annotationLeaders";
export { DocumentStyleScale, documentStylePointBounds, FigureStyles, type FigureStyle } from "./documentStyle";
export {
  planTableLayout, planTableObjectSvg, tableCellElementId, tableVisualBoundsForArrangement, type TableLayout
} from "./table";
export { textAdvanceEm, measureTextRun, measureNativeTextSpanLineWidth, isPatrickHandFont } from "./textMetrics";
export { planTextObjectPlacement, planTextObjectEditorPlacement, cssTextFirstBaseline, type NativeTextCssMetrics } from "./textPlacement";
export { medianLength, representativeMoleculeBondLength, scalePageGeometry } from "./pageScale";
export {
  layoutAtomAnnotationLabels, estimateAnnotationTextWidth, annotationLabelBoxesOverlap, annotationBondLines,
  type AnnotationAtom, type AnnotationLabelBox
} from "./atomAnnotationLabels";
export {
  nativeTextMetrics, nativeTextCharacterWidthFactor, nativeTextSubscriptBottomEm,
  nativeTextScriptFontScale, nativeTextSubscriptOffsetEm, nativeTextSuperscriptOffsetEm
} from "./textMetrics";

import {
  ChemDraftSyntheticStylePreset,
  DefaultNativeDrawingStyle,
  NativeStylePresets,
  DocumentStylePreset,
  Acs1996StylePreset,
  RscJournalStylePreset,
  cdxmlImportedStyleBasePresetId,
  atomImpliedRadicalCount,
  atomStatedHydrogenCount,
  drawnLabelBondSide,
  isDativeBond,
  isMetalSymbol,
  nativeDrawingStyleFromObjectStyle,
  nativeTextStyleFromObjectStyle,
  rotatePointAboutCenter as rotatePoint,
  type BondRef,
  type BracketObject,
  type CrossingOverride,
  type DocumentObject,
  type DocumentPage,
  type ElectronMarkObject,
  type ArrowObject,
  type GraphicPaint,
  type GraphicObject,
  type MechanismArrowObject,
  type MoleculeAtom,
  type MoleculeBond as CoreMoleculeBond,
  type MoleculeObject,
  type NativeDrawingStyle,
  type TextObject,
  type TextSpan
} from "@chemdraft/chem-core";
export * from "./arrowAttachments";
export * from "./reactionConditionsLayout";
import { resolveArrowAttachments } from "./arrowAttachments";
import {
  graphicArrowAttachmentFrame,
  svgPathSamplePoints,
  planNativeArtVisual as planNativeArtVisualFromArtEngine,
  visualEffectPlansForStyle,
  visualEffectsForStyle
} from "@chemdraft/art-engine";
import type {
  NativeArtEffectPlan,
  NativeArtFillPlan,
  NativeArtGradientStopPlan,
  NativeArtGlossGradientPlan,
  NativeArtMarkerPlan,
  NativeArtPaintPlan,
  NativeArtProjectionMatrix,
  NativeArtSketchLineOverrides,
  NativeArtSketchPathPlan,
  NativeArtStrokePlan,
  NativeArtStrokeTerminalPlan,
  NativeArtVisualCoordinateSpace,
  NativeArtVisualPlan
} from "@chemdraft/art-engine";

export type {
  NativeArtEffectPlan,
  NativeArtFillPlan,
  NativeArtGradientStopPlan,
  NativeArtGlossGradientPlan,
  NativeArtMarkerPlan,
  NativeArtPaintPlan,
  NativeArtProjectionMatrix,
  NativeArtStrokePlan,
  NativeArtStrokeTerminalPlan,
  NativeArtVisualCoordinateSpace,
  NativeArtVisualPlan
} from "@chemdraft/art-engine";

import {
  nativeAtomValenceForCharge,
  nativeBondOrderResolution,
  nativeElementFromAtomLabel,
  type NativeBondOrderResolution,
  type NativeElementSymbol
} from "./valence";
import { planTableObjectSvg, tableVisualBoundsForArrangement } from "./table";
import { textAdvanceEm, measureTextRun, measureNativeTextSpanLineWidth, nativeTextMetrics, isPatrickHandFont, patrickHandTextAdvanceEm, patrickHandTextInkBoundsEm } from "./textMetrics";
import { planTextObjectPlacement } from "./textPlacement";
import { formatNumber } from "./formatNumber";
import { atomLabelPlanningWork, atomLabelSignRelocationEnabled } from "./atomLabelSignRelocation";
import { atomLabelOvalClippingEnabled } from "./atomLabelOvalClipping";
import { bondEndsFastPathEnabled, bondEndsFastPathWork } from "./bondEndsFastPath";
import { sansSerifLabelFontInk, sansSerifLabelGlyphInk } from "./labelGlyphInk.generated";
export { sansSerifLabelFontInk, sansSerifLabelGlyphInk } from "./labelGlyphInk.generated";
import {
  nativeTextObjectLineMetrics, nativeTextSpanLayout, nativeTextRenderedSpanFont, nativeTextRenderedSpanMetrics, nativeTextSpanMetrics,
  textObjectSpanLayout, textObjectSpanLines,
  textObjectSpansForRendering, textObjectWrapsAtWidth
} from "./textLayout";
export {
  nativeTextObjectLineMetrics, nativeTextSpanLayout, nativeTextRenderedSpanFont, nativeTextRenderedSpanMetrics, nativeTextSpanMetrics,
  textObjectSpanLayout, textObjectSpanLines,
  textObjectSpansForRendering, textObjectWrapsAtWidth, type NativeTextLayoutLine
} from "./textLayout";
export * from "./textEditorLayout";
import { nativeTextScriptFontScale, nativeTextSubscriptOffsetEm } from "./textMetrics";
import { nativeAtomLabelReading as readAtomLabel, nativeGroupLabelDisplay, type AtomLabelAnchor } from "./labelGrammar";
import { moleculeSketchTickPath, type MoleculeSketchTick } from "./sketchTicks";

export {
  ArrangementLayouts, ArrangementGridAlignments, planObjectArrangement,
  type ArrangementLayout, type ArrangementGridAlignment, type ArrangementItem, type ArrangementOptions, type ArrangementPlan
} from "./arrangement";
export {
  combinedLayoutBounds, planObjectAlignment, planObjectDistribution,
  type ObjectAlignMode, type ObjectDistributeAxis, type ObjectDistributeMode
} from "./alignment";

export {
  atomBondOrderUsageMap,
  nativeAtomBondOrderUsage,
  nativeAtomChargeIsExpressible,
  nativeAtomValenceForCharge,
  nativeBondOrderResolution,
  type NativeBondOrderResolution,
  nativeBondOrderValue,
  nativeBondValenceContribution,
  nativeElementFromAtomLabel,
  type NativeElementSymbol,
  nativeElementSymbols,
  normalizeNativeAtomElementLabel
} from "./valence";

export {
  type AtomLabelAnchor,
  nativeAtomLabelReading,
  nativeHoverAtomLabelCanContinue,
  nativeHoverAtomLabelCompletion,
  type NativeAtomLabelContext,
  type NativeAtomLabelReading,
  nativeAtomMaxValence,
  nativeAtomValence,
  nativeElementWithChargeLabel,
  nativeTypedChargedLabel,
  type NativeTypedChargedLabel,
  nativeGroupLabelDisplay,
  nativeLabelGroupAttachment,
  type NativeLabelGroup,
  type NativeLabelGroupAttachment,
  nativeLabelReadingDependsOnBondSide,
  type NativeLabelWord,
  nativeLabelWords,
  nativeRelabelElementAndCharge,
  nativeTypedLabelIsAcylium,
  nativeTypedLabelSetsCharge,
  nativeSingleHeavyElementLabelValence,
  parseCondensedLabelFormula,
  TypedAcyliumLabel
} from "./labelGrammar";

export type LayoutCommandId =
  | "layout.group"
  | "layout.ungroup"
  | "layout.align"
  | "layout.distribute"
  | "layout.rotate"
  | "layout.flip";

export interface LayoutOperationRequest {
  commandId: LayoutCommandId;
  objectIds: readonly string[];
}

export interface LayoutPoint {
  x: number;
  y: number;
}

export interface LayoutBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MoleculeLayoutAtom extends LayoutPoint {
  id: string;
}

export interface MoleculeLayoutBond {
  id?: string;
  fromAtomId: string;
  toAtomId: string;
  /** Read only to keep an sp atom linear (`bondGrowthAngleDegrees`); absent counts as single. */
  order?: string;
}

export interface BondExtensionPlan {
  sourceAtomId: string;
  terminalAtomId: string;
  neighborAtomIds: readonly string[];
  neighborAtomId?: string;
  targetAtomId?: string;
  newAtomPoint: LayoutPoint;
  direction: LayoutPoint;
  distanceToClick: number;
  lengthMode?: "default" | "custom";
}

export interface BondExtensionPlanningInput {
  atoms: readonly MoleculeLayoutAtom[];
  bonds: readonly MoleculeLayoutBond[];
  clickPoint: LayoutPoint;
  bondLength: number;
  hitRadius: number;
  pageBounds: LayoutBounds;
  objectBounds?: LayoutBounds;
  preferredAtomId?: string;
  /** Set false when the caller must place a new atom instead of closing onto an existing atom. */
  allowExistingTarget?: boolean;
  /** @deprecated Drawing accepts any degree; retained for source compatibility and ignored. */
  maxBondsPerAtom?: number;
  targetBondAngleDegrees?: number;
  collisionRadius?: number;
}

const defaultTargetBondAngleDegrees = 120;
const defaultTargetBondAngleToleranceDegrees = 6;

export interface FreeformBondExtensionPlanningInput {
  atoms: readonly MoleculeLayoutAtom[];
  bonds: readonly MoleculeLayoutBond[];
  sourceAtomId: string;
  endPoint: LayoutPoint;
  bondLength: number;
  pageBounds: LayoutBounds;
  /** @deprecated Drawing accepts any degree; retained for source compatibility and ignored. */
  maxBondsPerAtom?: number;
  minimumBondLength?: number;
  customLengthBreakawayDistance?: number;
  forceCustomLength?: boolean;
  snapHitRadius?: number;
  /** Placement may supply an absolute aim and keep new bonds at the standard length. */
  directionDegrees?: number;
  /**
   * `directionDegrees` is the user's own aim (Alt/Option), not a snap. It is kept exactly — shortened
   * along its ray at the page edge — or the plan declines; it never gives way to another angle.
   */
  freeAngle?: boolean;
  standardLength?: boolean;
  /**
   * The style's chain angle, for the fallback when an sp end's straight-through aim cannot be drawn
   * inside the page (defaults to 120°).
   */
  targetBondAngleDegrees?: number;
}

/** Absolute pointer aim in the page coordinate system, shared by placement tools. */
export function placementAimDegrees(start: LayoutPoint, end: LayoutPoint): number {
  return Math.atan2(end.y - start.y, end.x - start.x) * 180 / Math.PI;
}

/** Turn a vertex plan about its first vertex so its first bond has the requested absolute aim. */
export function aimPlacementVertices(
  points: readonly LayoutPoint[],
  degrees: number,
  bounds?: LayoutBounds
): LayoutPoint[] {
  if (points.length < 2) return [...points];
  const origin = points[0];
  const angle = (degrees - placementAimDegrees(origin, points[1])) * Math.PI / 180;
  const aimed = points.map((point) => rotatePoint(point, origin, angle));
  const outside = aimed.findIndex((point) => bounds &&
    (point.x < bounds.x || point.y < bounds.y || point.x > bounds.x + bounds.width || point.y > bounds.y + bounds.height));
  return outside < 0 ? aimed : aimed.slice(0, outside);
}

export interface AtomHitPlanningInput {
  atoms: readonly MoleculeLayoutAtom[];
  bonds: readonly MoleculeLayoutBond[];
  point: LayoutPoint;
  hitRadius: number;
  /** @deprecated Drawing accepts any degree; retained for source compatibility and ignored. */
  maxBondsPerAtom?: number;
}

export interface AtomHit {
  atomId: string;
  degree: number;
  /** Unbounded for drawing; chemistry warnings never remove a hit. */
  availableBonds: number;
  distance: number;
}

export interface NearestAtomHit {
  atomId: string;
  distance: number;
}

export interface BondHitPlanningInput {
  atoms: readonly MoleculeLayoutAtom[];
  bonds: readonly MoleculeLayoutBond[];
  point: LayoutPoint;
  hitRadius: number;
}

export interface BondHit {
  bondId?: string;
  fromAtomId: string;
  toAtomId: string;
  distance: number;
  terminalAtomIds: readonly string[];
  nearestTerminalAtomId?: string;
}

/**
 * The angle a new bond makes with the bonds already on `atomId`. An atom carrying a triple bond, or
 * two double bonds (an allene or cumulene centre), is sp and linear, so the new bond continues
 * straight through it at 180°; any other atom takes the style's chain angle. Geometry only: the
 * bond orders are read, never changed.
 */
export function bondGrowthAngleDegrees(
  atomId: string,
  bonds: readonly MoleculeLayoutBond[],
  chainAngleDegrees: number = defaultTargetBondAngleDegrees
): number {
  let doubleBonds = 0;
  for (const bond of bonds) {
    if (bond.fromAtomId !== atomId && bond.toAtomId !== atomId) {
      continue;
    }
    if (bond.order === "triple") {
      return 180;
    }
    if (bond.order === "double") {
      doubleBonds += 1;
    }
  }
  return doubleBonds >= 2 ? 180 : chainAngleDegrees;
}

/**
 * The absolute aim (page degrees, `placementAimDegrees` convention) that keeps a bond grown off an
 * sp end collinear with its one existing bond, or `undefined` when `atomId` is not an sp atom
 * (`bondGrowthAngleDegrees` below 180) or does not carry exactly one bond. A dragged bond snaps to
 * this aim unless the user frees the angle. Geometry only: bond orders are read, never changed.
 */
export function linearBondGrowthAimDegrees(
  atomId: string,
  atoms: readonly MoleculeLayoutAtom[],
  bonds: readonly MoleculeLayoutBond[]
): number | undefined {
  if (bondGrowthAngleDegrees(atomId, bonds) !== 180) {
    return undefined;
  }
  const neighbors = bondedNeighbors(atoms, bonds, atomId);
  const atom = atoms.find((candidate) => candidate.id === atomId);
  if (!atom || neighbors.length !== 1) {
    return undefined;
  }
  return placementAimDegrees(neighbors[0], atom);
}

export function planBondExtension(input: BondExtensionPlanningInput): BondExtensionPlan | undefined {
  if (input.bondLength <= 0 || input.hitRadius < 0) {
    return undefined;
  }

  const source = preferredOrNearestEligibleAtom(input);
  if (!source) {
    return undefined;
  }
  const targetBondAngleDegrees = bondGrowthAngleDegrees(
    source.atom.id,
    input.bonds,
    input.targetBondAngleDegrees ?? defaultTargetBondAngleDegrees
  );
  const nearObject =
    input.objectBounds !== undefined && pointInsideExpandedBounds(input.clickPoint, input.objectBounds, input.hitRadius);
  if (!nearObject && source.distance > input.hitRadius) {
    return undefined;
  }

  const neighbors = bondedNeighbors(input.atoms, input.bonds, source.atom.id);
  const directionInput: ExtensionDirectionInput = {
    sourceAtom: source.atom,
    neighbors,
    clickPoint: input.clickPoint,
    atoms: input.atoms,
    bonds: input.bonds,
    bondLength: input.bondLength,
    pageBounds: input.pageBounds,
    targetBondAngleDegrees,
    collisionRadius: input.collisionRadius ?? input.bondLength * 0.45
  };
  // Candidates best first. Each is judged where it lands AFTER the page clamp: the straight-through
  // aim off an sp end at the page edge clamps back onto its own atom, so it gives way to the style's
  // chain-angle candidates rather than drawing a zero-length bond (a silent extra carbon).
  const chainAngleDegrees = input.targetBondAngleDegrees ?? defaultTargetBondAngleDegrees;
  const candidates = [
    ...extensionDirections(directionInput).map((direction) => ({ direction, angleDegrees: targetBondAngleDegrees })),
    ...(targetBondAngleDegrees === chainAngleDegrees
      ? []
      : extensionDirections({ ...directionInput, targetBondAngleDegrees: chainAngleDegrees })
        .map((direction) => ({ direction, angleDegrees: chainAngleDegrees })))
  ];
  for (const candidate of candidates) {
    const plannedNewAtomPoint = clampPointToBounds({
      x: source.atom.x + candidate.direction.x * input.bondLength,
      y: source.atom.y + candidate.direction.y * input.bondLength
    }, input.pageBounds);
    const targetAtom = input.allowExistingTarget === false ? undefined : guidedBondTargetAtom({
      atoms: input.atoms,
      bonds: input.bonds,
      sourceAtom: source.atom,
      neighbors,
      plannedPoint: plannedNewAtomPoint,
      bondLength: input.bondLength,
      hitRadius: Math.min(input.hitRadius, input.bondLength * 0.3),
      targetBondAngleDegrees: candidate.angleDegrees
    });
    const newAtomPoint = targetAtom ? clampPointToBounds(targetAtom, input.pageBounds) : plannedNewAtomPoint;
    if (!usableGrowthEndpoint(input.atoms, source.atom, newAtomPoint, input.bondLength, targetAtom !== undefined)) {
      continue;
    }
    const resolvedDirection = targetAtom
      ? normalize({
          x: targetAtom.x - source.atom.x,
          y: targetAtom.y - source.atom.y
        })
      : candidate.direction;

    return {
      sourceAtomId: source.atom.id,
      terminalAtomId: source.atom.id,
      neighborAtomIds: neighbors.map((neighbor) => neighbor.id),
      neighborAtomId: neighbors[0]?.id,
      targetAtomId: targetAtom?.id,
      newAtomPoint,
      direction: resolvedDirection,
      distanceToClick: source.distance
    };
  }
  // No direction leaves a visible bond inside the page: decline rather than draw one.
  return undefined;
}

/** New-atom placement for a click centered on an existing atom, using the bond tool's planner. */
export function planNativeNewBondForAtom(
  molecule: MoleculeObject,
  atomId: string,
  pageBounds: LayoutBounds
): BondExtensionPlan | undefined {
  const atom = molecule.atoms.find(candidate => candidate.id === atomId);
  if (!atom) return undefined;
  const style = nativeDrawingStyleFromObjectStyle(molecule.style);
  return planBondExtension({
    atoms: molecule.atoms,
    bonds: molecule.bonds,
    clickPoint: atom,
    preferredAtomId: atomId,
    allowExistingTarget: false,
    bondLength: style.bondLengthPx,
    targetBondAngleDegrees: style.chainAngleDegrees,
    hitRadius: nativeAtomHitRadiusPx,
    pageBounds
  });
}

/** Rotation step of the ring-attachment search, in degrees. */
const RING_ATTACHMENT_ROTATION_STEP_DEGREES = 15;
/** A turned ring is accepted only if every angle at the attachment atom between an existing bond and a new ring bond reaches this. */
const RING_ATTACHMENT_PREFERRED_MIN_ANGLE_DEGREES = 90;

/** Direction (radians) from the attachment atom to the centroid of the ring atoms added there. */
export function ringAttachmentCenterAngle(
  sourceAtom: LayoutPoint,
  addedAtoms: readonly LayoutPoint[]
): number | undefined {
  if (addedAtoms.length === 0) return undefined;
  const centroid = {
    x: addedAtoms.reduce((sum, atom) => sum + atom.x, 0) / addedAtoms.length,
    y: addedAtoms.reduce((sum, atom) => sum + atom.y, 0) / addedAtoms.length
  };
  return angleBetweenPoints(sourceAtom, centroid);
}

/**
 * Aim points that turn a ring about its attachment atom: the preferred orientation first, then
 * 15 degrees to either side in growing steps (negative turn before positive) up to a half turn.
 * Each aim lies `aimDistance` from the atom along the ring-centre direction.
 */
export function ringAttachmentRotationAims(input: {
  sourceAtom: LayoutPoint;
  centerAngle: number;
  aimDistance: number;
}): Array<{ rotationDegrees: number; point: LayoutPoint }> {
  const steps = Math.round(180 / RING_ATTACHMENT_ROTATION_STEP_DEGREES);
  const rotations = [0];
  for (let step = 1; step < steps; step += 1) {
    rotations.push(-step * RING_ATTACHMENT_ROTATION_STEP_DEGREES, step * RING_ATTACHMENT_ROTATION_STEP_DEGREES);
  }
  rotations.push(180);
  return rotations.map((rotationDegrees) => {
    const angle = input.centerAngle + rotationDegrees * Math.PI / 180;
    return {
      rotationDegrees,
      point: {
        x: input.sourceAtom.x + Math.cos(angle) * input.aimDistance,
        y: input.sourceAtom.y + Math.sin(angle) * input.aimDistance
      }
    };
  });
}

/**
 * How a ring bonded at `sourceAtomId` sits against the bonds already there. `minAngleDegrees` is
 * the smallest angle between any existing bond and either of the ring's two bonds at the atom;
 * `asymmetryDegrees` totals, over the existing bonds, how unequally that bond splits the ring
 * bonds (0 when each existing bond bisects the ring's exterior angle). Undefined unless the ring
 * has exactly two bonds at the atom.
 */
export function ringAttachmentAngleMetrics(input: {
  atoms: readonly MoleculeLayoutAtom[];
  bonds: readonly MoleculeLayoutBond[];
  addedAtoms: readonly MoleculeLayoutAtom[];
  addedBonds: readonly MoleculeLayoutBond[];
  sourceAtomId: string;
}): { minAngleDegrees: number; asymmetryDegrees: number } | undefined {
  const sourceAtom = input.atoms.find((atom) => atom.id === input.sourceAtomId);
  if (!sourceAtom) return undefined;
  const atomById = new Map([...input.atoms, ...input.addedAtoms].map((atom) => [atom.id, atom]));
  const ringNeighbors = bondedNeighbors(
    [...input.atoms, ...input.addedAtoms], input.addedBonds, input.sourceAtomId
  );
  if (ringNeighbors.length !== 2) return undefined;
  const existingNeighbors = bondedNeighbors(input.atoms, input.bonds, input.sourceAtomId)
    .map((neighbor) => atomById.get(neighbor.id) ?? neighbor);
  const separation = (left: LayoutPoint, right: LayoutPoint) => {
    const difference = Math.abs(angleBetweenPoints(sourceAtom, left) - angleBetweenPoints(sourceAtom, right));
    return Math.min(difference, Math.PI * 2 - difference) * 180 / Math.PI;
  };
  let minAngleDegrees = 180;
  let asymmetryDegrees = 0;
  for (const existing of existingNeighbors) {
    const first = separation(existing, ringNeighbors[0]!);
    const second = separation(existing, ringNeighbors[1]!);
    minAngleDegrees = Math.min(minAngleDegrees, first, second);
    asymmetryDegrees += Math.abs(first - second);
  }
  return { minAngleDegrees, asymmetryDegrees };
}

/**
 * Pick among rotations that already fit the page and are clear. Only those whose every attachment
 * angle reaches 90 degrees qualify; of them take the one closest to the symmetric placement (then
 * the smallest turn from the preferred orientation, a negative turn first). Returns an index into
 * `candidates`, or undefined when none qualifies.
 */
export function selectRingAttachmentRotation(
  candidates: ReadonlyArray<{ rotationDegrees: number; minAngleDegrees: number; asymmetryDegrees: number }>
): number | undefined {
  // Vertices are rounded to 0.001, so an exact 90-degree turn measures a few thousandths short.
  const epsilon = 0.01;
  return candidates.map((_, index) => index)
    .filter((index) => candidates[index]!.minAngleDegrees >= RING_ATTACHMENT_PREFERRED_MIN_ANGLE_DEGREES - epsilon)
    .sort((left, right) => {
      const a = candidates[left]!;
      const b = candidates[right]!;
      return (Math.abs(a.asymmetryDegrees - b.asymmetryDegrees) > epsilon
          ? a.asymmetryDegrees - b.asymmetryDegrees : 0)
        || Math.abs(a.rotationDegrees) - Math.abs(b.rotationDegrees)
        || a.rotationDegrees - b.rotationDegrees;
    })[0];
}

/** Whole-geometry page check: attachments must fit without clamping or distorting any vertex. */
export function layoutPointsFitBounds(points: readonly LayoutPoint[], bounds: LayoutBounds): boolean {
  return points.every((point) => pointInsideExpandedBounds(point, bounds, 0));
}

/** Only judge added geometry: existing overlaps must not veto a new ring elsewhere. */
export function ringAttachmentIsClear(input: {
  atoms: readonly MoleculeLayoutAtom[];
  bonds: readonly MoleculeLayoutBond[];
  addedAtoms: readonly MoleculeLayoutAtom[];
  addedBonds: readonly MoleculeLayoutBond[];
  sourceAtomId: string;
  bondLength: number;
}): boolean {
  // Match the growth planner's collision radius (rather than accepting near-duplicate atoms).
  if (input.addedAtoms.some((point) =>
    nearestOtherAtomDistance(input.atoms, input.sourceAtomId, point) < input.bondLength * 0.45
  )) return false;

  const atomById = new Map([...input.atoms, ...input.addedAtoms].map((atom) => [atom.id, atom]));
  // A narrow gap can wrap the new ring around an existing small ring: no atom is too close and no
  // bond crosses, yet the existing atoms sit inside the new polygon.
  const newRing = addedRingPolygon(atomById, input.addedBonds, input.sourceAtomId);
  if (newRing && input.atoms.some((atom) =>
    atom.id !== input.sourceAtomId && pointInPolygon(atom, newRing)
  )) return false;

  return input.addedBonds.every((added) => input.bonds.every((existing) => {
    const from = atomById.get(added.fromAtomId);
    const to = atomById.get(added.toAtomId);
    const existingFrom = atomById.get(existing.fromAtomId);
    const existingTo = atomById.get(existing.toAtomId);
    // bondsOverlap permits a shared endpoint but rejects crossings and collinear overlap.
    return from !== undefined && to !== undefined && existingFrom !== undefined && existingTo !== undefined
      && !bondsOverlap(from, to, existingFrom, existingTo, input.bondLength);
  }));
}

/** The new ring's vertices in order, walked from the source atom; undefined unless it is one simple cycle. */
function addedRingPolygon(
  atomById: ReadonlyMap<string, MoleculeLayoutAtom>,
  addedBonds: readonly MoleculeLayoutBond[],
  sourceAtomId: string
): LayoutPoint[] | undefined {
  const neighbors = new Map<string, string[]>();
  for (const bond of addedBonds) {
    neighbors.set(bond.fromAtomId, [...(neighbors.get(bond.fromAtomId) ?? []), bond.toAtomId]);
    neighbors.set(bond.toAtomId, [...(neighbors.get(bond.toAtomId) ?? []), bond.fromAtomId]);
  }
  if (!neighbors.has(sourceAtomId) || [...neighbors.values()].some((ids) => ids.length !== 2)) {
    return undefined;
  }
  const ids = [sourceAtomId];
  let previous = sourceAtomId;
  let current = neighbors.get(sourceAtomId)![0]!;
  while (current !== sourceAtomId) {
    if (ids.includes(current)) return undefined;
    ids.push(current);
    const next = neighbors.get(current)!.find((id) => id !== previous);
    if (next === undefined) return undefined;
    previous = current;
    current = next;
  }
  if (ids.length < 3 || ids.length !== neighbors.size) return undefined;
  const points = ids.map((id) => atomById.get(id));
  return points.every((point) => point !== undefined) ? (points as LayoutPoint[]) : undefined;
}

/**
 * Whether a bond grown from `source` to `point` (already clamped to the page) is one the user can
 * see: at least half a bond length long, and not on top of another atom unless it bonds to that
 * atom on purpose (`bondsToExistingAtom`, a ring closure). A clamp at the page edge can shorten a
 * planned bond to nothing; such a plan must never be committed.
 */
function usableGrowthEndpoint(
  atoms: readonly MoleculeLayoutAtom[],
  source: MoleculeLayoutAtom,
  point: LayoutPoint,
  bondLength: number,
  bondsToExistingAtom: boolean
): boolean {
  if (distance(source, point) < bondLength * 0.5) {
    return false;
  }
  return bondsToExistingAtom || nearestOtherAtomDistance(atoms, source.id, point) >= bondLength * 0.25;
}

export function planFreeformBondExtension(input: FreeformBondExtensionPlanningInput): BondExtensionPlan | undefined {
  const configuredMinimumBondLength = input.minimumBondLength ?? 12;
  const minimumBondLength = input.forceCustomLength
    ? Math.min(configuredMinimumBondLength, 1)
    : configuredMinimumBondLength;
  if (input.bondLength <= 0 || minimumBondLength < 0) {
    return undefined;
  }

  const source = input.atoms.find((atom) => atom.id === input.sourceAtomId);
  if (!source) {
    return undefined;
  }

  const pointerDistance = distance(source, input.endPoint);
  if (pointerDistance < minimumBondLength) {
    return undefined;
  }

  const breakawayDistance = input.customLengthBreakawayDistance ?? input.bondLength * 1.4;
  const lengthMode = input.forceCustomLength || (!input.standardLength && pointerDistance >= breakawayDistance) ? "custom" : "default";
  const snapTarget = lengthMode === "custom" || input.standardLength || input.directionDegrees !== undefined
    ? nearestFreeformSnapTarget({
        atoms: input.atoms,
        bonds: input.bonds,
        sourceAtom: source,
        endPoint: input.endPoint,
        snapHitRadius: input.snapHitRadius ?? 18,
      })
    : undefined;
  if (snapTarget) {
    const neighbors = bondedNeighbors(input.atoms, input.bonds, source.id);
    return {
      sourceAtomId: source.id,
      terminalAtomId: source.id,
      targetAtomId: snapTarget.id,
      neighborAtomIds: neighbors.map((neighbor) => neighbor.id),
      neighborAtomId: neighbors[0]?.id,
      newAtomPoint: clampPointToBounds(snapTarget, input.pageBounds),
      direction: normalize({
        x: snapTarget.x - source.x,
        y: snapTarget.y - source.y
      }),
      distanceToClick: pointerDistance,
      lengthMode
    };
  }

  const pointerDirection = input.directionDegrees !== undefined
    ? directionFromAngle(input.directionDegrees * Math.PI / 180)
    : normalize({
        x: input.endPoint.x - source.x,
        y: input.endPoint.y - source.y
      });
  const plannedLength = lengthMode === "custom" ? pointerDistance : input.bondLength;
  const plannedEndPoint = lengthMode === "custom" && input.directionDegrees === undefined
    ? input.endPoint
    : {
        x: source.x + pointerDirection.x * plannedLength,
        y: source.y + pointerDirection.y * plannedLength
      };
  // Shorten aimed placement along its ray at the page edge, preserving the supplied angle.
  let newAtomPoint = input.directionDegrees !== undefined
    ? clampAimedEndpointToBounds(source, plannedEndPoint, input.pageBounds, minimumBondLength)
    : clampPointToBounds(plannedEndPoint, input.pageBounds);
  // The straight-through aim off an sp end (`linearBondGrowthAimDegrees`) is a snap, not the user's
  // aim. Where the page edge cuts it short or it lands on another atom, it gives way to the best
  // chain-angle direction on the pointer's side, as the bond hotkey does (`planBondExtension`).
  // A free-angle aim that happens to equal it is still the user's: it is kept or the plan declines.
  const linearAim = input.directionDegrees !== undefined && !input.freeAngle
    ? linearBondGrowthAimDegrees(source.id, input.atoms, input.bonds)
    : undefined;
  if (
    linearAim !== undefined &&
    angularDistance(degreesToRadians(linearAim), degreesToRadians(input.directionDegrees!)) < 1e-6 &&
    (!newAtomPoint || !usableGrowthEndpoint(input.atoms, source, newAtomPoint, Math.min(plannedLength, input.bondLength), false))
  ) {
    newAtomPoint = angledFreeformFallbackPoint(input, source);
  }
  if (!newAtomPoint) {
    return undefined;
  }
  const direction = normalize({
    x: newAtomPoint.x - source.x,
    y: newAtomPoint.y - source.y
  });
  const neighbors = bondedNeighbors(input.atoms, input.bonds, source.id);

  return {
    sourceAtomId: source.id,
    terminalAtomId: source.id,
    neighborAtomIds: neighbors.map((neighbor) => neighbor.id),
    neighborAtomId: neighbors[0]?.id,
    newAtomPoint,
    direction,
    distanceToClick: pointerDistance,
    lengthMode
  };
}

/** The best chain-angle endpoint off `source` steered by the pointer that `usableGrowthEndpoint` accepts. */
function angledFreeformFallbackPoint(
  input: FreeformBondExtensionPlanningInput,
  source: MoleculeLayoutAtom
): LayoutPoint | undefined {
  const directions = extensionDirections({
    sourceAtom: source,
    neighbors: bondedNeighbors(input.atoms, input.bonds, source.id),
    clickPoint: input.endPoint,
    atoms: input.atoms,
    bonds: input.bonds,
    bondLength: input.bondLength,
    pageBounds: input.pageBounds,
    targetBondAngleDegrees: input.targetBondAngleDegrees ?? defaultTargetBondAngleDegrees,
    collisionRadius: input.bondLength * 0.45
  });
  for (const direction of directions) {
    const point = clampPointToBounds({
      x: source.x + direction.x * input.bondLength,
      y: source.y + direction.y * input.bondLength
    }, input.pageBounds);
    if (usableGrowthEndpoint(input.atoms, source, point, input.bondLength, false)) {
      return point;
    }
  }
  return undefined;
}

function nearestFreeformSnapTarget(input: {
  atoms: readonly MoleculeLayoutAtom[];
  bonds: readonly MoleculeLayoutBond[];
  sourceAtom: MoleculeLayoutAtom;
  endPoint: LayoutPoint;
  snapHitRadius: number;
}): MoleculeLayoutAtom | undefined {
  if (input.snapHitRadius < 0) {
    return undefined;
  }

  const sourceNeighborIds = new Set(
    input.bonds.flatMap((bond) => {
      if (bond.fromAtomId === input.sourceAtom.id) {
        return [bond.toAtomId];
      }
      if (bond.toAtomId === input.sourceAtom.id) {
        return [bond.fromAtomId];
      }
      return [];
    })
  );

  return input.atoms
    .filter((atom) => atom.id !== input.sourceAtom.id)
    .filter((atom) => !sourceNeighborIds.has(atom.id))
    .map((atom) => ({ atom, distance: distance(atom, input.endPoint) }))
    .filter((hit) => hit.distance <= input.snapHitRadius)
    .sort((left, right) => left.distance - right.distance || left.atom.id.localeCompare(right.atom.id))[0]?.atom;
}

function guidedBondTargetAtom(input: {
  atoms: readonly MoleculeLayoutAtom[];
  bonds: readonly MoleculeLayoutBond[];
  sourceAtom: MoleculeLayoutAtom;
  neighbors: readonly MoleculeLayoutAtom[];
  plannedPoint: LayoutPoint;
  bondLength: number;
  hitRadius: number;
  targetBondAngleDegrees: number;
}): MoleculeLayoutAtom | undefined {
  if (input.neighbors.length === 0 || input.hitRadius < 0) {
    return undefined;
  }

  const sourceNeighborIds = new Set(input.neighbors.map((neighbor) => neighbor.id));
  const targetAngle = degreesToRadians(input.targetBondAngleDegrees);
  const angleTolerance = degreesToRadians(defaultTargetBondAngleToleranceDegrees);
  const lengthTolerance = Math.max(input.hitRadius, input.bondLength * 0.12);

  return input.atoms
    .filter((atom) => atom.id !== input.sourceAtom.id)
    .filter((atom) => !sourceNeighborIds.has(atom.id))
    .filter((atom) => !input.bonds.some((bond) =>
      (bond.fromAtomId === input.sourceAtom.id && bond.toAtomId === atom.id) ||
      (bond.fromAtomId === atom.id && bond.toAtomId === input.sourceAtom.id)
    ))
    .map((atom) => ({
      atom,
      plannedDistance: distance(atom, input.plannedPoint),
      bondLengthError: Math.abs(distance(input.sourceAtom, atom) - input.bondLength),
      angleError: nearestTargetAngleError(input.sourceAtom, input.neighbors, atom, targetAngle)
    }))
    .filter((candidate) =>
      candidate.plannedDistance <= lengthTolerance &&
      candidate.bondLengthError <= lengthTolerance &&
      candidate.angleError <= angleTolerance
    )
    .sort((left, right) =>
      left.plannedDistance - right.plannedDistance ||
      left.angleError - right.angleError ||
      left.atom.id.localeCompare(right.atom.id)
    )[0]?.atom;
}

function nearestTargetAngleError(
  sourceAtom: MoleculeLayoutAtom,
  neighbors: readonly MoleculeLayoutAtom[],
  targetAtom: MoleculeLayoutAtom,
  targetAngle: number
): number {
  const targetDirectionAngle = angleBetweenPoints(sourceAtom, targetAtom);
  return Math.min(...neighbors.map((neighbor) =>
    Math.abs(angularDistance(targetDirectionAngle, angleBetweenPoints(sourceAtom, neighbor)) - targetAngle)
  ));
}

export function findNearestAtomHit(input: AtomHitPlanningInput): AtomHit | undefined {
  const degrees = atomDegrees(input.atoms, input.bonds);
  if (input.hitRadius < 0) {
    return undefined;
  }

  return input.atoms
    .map((atom) => ({
      atomId: atom.id,
      degree: degrees.get(atom.id) ?? 0,
      availableBonds: Number.POSITIVE_INFINITY,
      distance: distance(atom, input.point)
    }))
    .filter((hit) => hit.distance <= input.hitRadius)
    .sort((left, right) => left.distance - right.distance || left.atomId.localeCompare(right.atomId))[0];
}

export function findNearestAtomAtPoint(input: {
  atoms: readonly MoleculeLayoutAtom[];
  point: LayoutPoint;
  hitRadius: number;
}): NearestAtomHit | undefined {
  if (input.hitRadius < 0) {
    return undefined;
  }

  return input.atoms
    .map((atom) => ({
      atomId: atom.id,
      distance: distance(atom, input.point)
    }))
    .filter((hit) => hit.distance <= input.hitRadius)
    .sort((left, right) => left.distance - right.distance || left.atomId.localeCompare(right.atomId))[0];
}

export function findNearestBondHit(input: BondHitPlanningInput): BondHit | undefined {
  if (input.hitRadius < 0) {
    return undefined;
  }

  const degrees = atomDegrees(input.atoms, input.bonds);
  const atomById = new Map(input.atoms.map((atom) => [atom.id, atom]));

  return input.bonds
    .map((bond): BondHit | undefined => {
      const fromAtom = atomById.get(bond.fromAtomId);
      const toAtom = atomById.get(bond.toAtomId);
      if (!fromAtom || !toAtom) {
        return undefined;
      }

      const terminalAtomIds = [bond.fromAtomId, bond.toAtomId].filter((atomId) => (degrees.get(atomId) ?? 0) <= 1);
      const nearestTerminalAtomId = terminalAtomIds
        .map((atomId) => {
          const atom = atomById.get(atomId);
          return atom ? { atomId, distance: distance(atom, input.point) } : undefined;
        })
        .filter((hit): hit is { atomId: string; distance: number } => hit !== undefined)
        .sort((left, right) => left.distance - right.distance || left.atomId.localeCompare(right.atomId))[0]?.atomId;

      const hit: BondHit = {
        fromAtomId: bond.fromAtomId,
        toAtomId: bond.toAtomId,
        distance: distanceToSegment(input.point, fromAtom, toAtom),
        terminalAtomIds
      };
      if (bond.id !== undefined) {
        hit.bondId = bond.id;
      }
      if (nearestTerminalAtomId !== undefined) {
        hit.nearestTerminalAtomId = nearestTerminalAtomId;
      }

      return hit;
    })
    .filter((hit): hit is BondHit => hit !== undefined && hit.distance <= input.hitRadius)
    .sort((left, right) =>
      left.distance - right.distance ||
      (left.bondId ?? `${left.fromAtomId}.${left.toAtomId}`).localeCompare(
        right.bondId ?? `${right.fromAtomId}.${right.toAtomId}`
      )
    )[0];
}

export function atomDegrees(
  atoms: readonly MoleculeLayoutAtom[],
  bonds: readonly MoleculeLayoutBond[]
): ReadonlyMap<string, number> {
  const degrees = new Map(atoms.map((atom) => [atom.id, 0]));
  bonds.forEach((bond) => {
    degrees.set(bond.fromAtomId, (degrees.get(bond.fromAtomId) ?? 0) + 1);
    degrees.set(bond.toAtomId, (degrees.get(bond.toAtomId) ?? 0) + 1);
  });

  return degrees;
}

function preferredOrNearestEligibleAtom(
  input: BondExtensionPlanningInput
): { atom: MoleculeLayoutAtom; distance: number } | undefined {
  if (input.preferredAtomId) {
    const preferred = input.atoms.find((atom) => atom.id === input.preferredAtomId);
    if (!preferred) {
      return undefined;
    }
    return { atom: preferred, distance: distance(preferred, input.clickPoint) };
  }

  return input.atoms
    .map((atom) => ({ atom, distance: distance(atom, input.clickPoint) }))
    .sort((left, right) => left.distance - right.distance || left.atom.id.localeCompare(right.atom.id))[0];
}

function bondedNeighbors(
  atoms: readonly MoleculeLayoutAtom[],
  bonds: readonly MoleculeLayoutBond[],
  atomId: string
): MoleculeLayoutAtom[] {
  const atomById = new Map(atoms.map((atom) => [atom.id, atom]));
  return bonds
    .map((bond) => {
      if (bond.fromAtomId === atomId) {
        return atomById.get(bond.toAtomId);
      }
      if (bond.toAtomId === atomId) {
        return atomById.get(bond.fromAtomId);
      }
      return undefined;
    })
    .filter((atom): atom is MoleculeLayoutAtom => atom !== undefined);
}

interface ExtensionDirectionInput {
  sourceAtom: MoleculeLayoutAtom;
  neighbors: readonly MoleculeLayoutAtom[];
  clickPoint: LayoutPoint;
  atoms: readonly MoleculeLayoutAtom[];
  bonds: readonly MoleculeLayoutBond[];
  bondLength: number;
  pageBounds: LayoutBounds;
  targetBondAngleDegrees: number;
  collisionRadius: number;
}

/** Growth directions for `planBondExtension`, best first; never empty. */
function extensionDirections(input: ExtensionDirectionInput): LayoutPoint[] {
  const clickDirection = normalizeOrUndefined({
    x: input.clickPoint.x - input.sourceAtom.x,
    y: input.clickPoint.y - input.sourceAtom.y
  });
  const candidates = directionCandidates(input.sourceAtom, input.neighbors, clickDirection, input.targetBondAngleDegrees);
  const scored = candidates
    .map((angle) => ({
      angle,
      direction: directionFromAngle(angle),
      score: scoreDirectionCandidate(angle, input, clickDirection)
    }))
    .sort((left, right) => {
      const scoreDifference = right.score - left.score;
      if (Math.abs(scoreDifference) > 1e-9) {
        return scoreDifference;
      }
      // Exact ties (the symmetric ± chain-angle pair on an unsteered atom) break UPWARD —
      // page y grows downward, so the smaller y-component wins — matching how ChemDraw's
      // hotkey sprouts rise by default rather than droop.
      if (Math.abs(left.direction.y - right.direction.y) > 1e-9) {
        return left.direction.y - right.direction.y;
      }
      return left.angle - right.angle;
    });

  return scored.length > 0 ? scored.map((candidate) => candidate.direction) : [clickDirection ?? { x: 1, y: 0 }];
}

function directionCandidates(
  sourceAtom: MoleculeLayoutAtom,
  neighbors: readonly MoleculeLayoutAtom[],
  clickDirection: LayoutPoint | undefined,
  targetBondAngleDegrees: number
): number[] {
  if (neighbors.length === 0) {
    // A bare atom's first bond sprouts up-and-to-the-right at the zig-zag half-angle
    // (30° above horizontal for the default 120° chain angle) — matching ChemDraw's first
    // bond, instead of a flat horizontal stick.
    const firstBondAngle = -(Math.PI - degreesToRadians(targetBondAngleDegrees)) / 2;
    return [clickDirection ? angleFromDirection(clickDirection) : firstBondAngle];
  }

  const targetAngle = degreesToRadians(targetBondAngleDegrees);
  const neighborAngles = neighbors.map((neighbor) => angleBetweenPoints(sourceAtom, neighbor));
  const rawCandidates = neighborAngles.flatMap((angle) => [angle + targetAngle, angle - targetAngle]);

  if (neighbors.length > 1) {
    rawCandidates.push(oppositeAverageAngle(neighborAngles));
    rawCandidates.push(...largestGapBisectors(neighborAngles));
  }

  return uniqueAngles(rawCandidates);
}

function scoreDirectionCandidate(
  angle: number,
  input: ExtensionDirectionInput,
  clickDirection: LayoutPoint | undefined
): number {
  const direction = directionFromAngle(angle);
  const neighborAngles = input.neighbors.map((neighbor) => angleBetweenPoints(input.sourceAtom, neighbor));
  const minClearance = neighborAngles.length > 0
    ? Math.min(...neighborAngles.map((neighborAngle) => angularDistance(angle, neighborAngle)))
    : Math.PI;
  const clickAlignment = clickDirection ? dot(direction, clickDirection) : 0;
  const plannedPoint = {
    x: input.sourceAtom.x + direction.x * input.bondLength,
    y: input.sourceAtom.y + direction.y * input.bondLength
  };
  const nearestCollisionDistance = nearestOtherAtomDistance(input.atoms, input.sourceAtom.id, plannedPoint);
  const guidedTargetAtPlannedPoint = guidedBondTargetAtom({
    atoms: input.atoms,
    bonds: input.bonds,
    sourceAtom: input.sourceAtom,
    neighbors: input.neighbors,
    plannedPoint,
    bondLength: input.bondLength,
    hitRadius: Math.min(input.collisionRadius, input.bondLength * 0.3),
    targetBondAngleDegrees: input.targetBondAngleDegrees
  });
  const duplicatePenalty =
    nearestCollisionDistance < input.bondLength * 0.25 && guidedTargetAtPlannedPoint === undefined ? 20 : 0;
  const collisionPenalty =
    duplicatePenalty === 0 &&
    nearestCollisionDistance < input.collisionRadius &&
    clickAlignment < 0.9
      ? 10
      : 0;
  const boundsPenalty = pointInsideExpandedBounds(plannedPoint, input.pageBounds, 0) ? 0 : 3;

  return minClearance * 10 + clickAlignment * 4 - duplicatePenalty - collisionPenalty - boundsPenalty;
}

function nearestOtherAtomDistance(
  atoms: readonly MoleculeLayoutAtom[],
  sourceAtomId: string,
  point: LayoutPoint
): number {
  const distances = atoms
    .filter((atom) => atom.id !== sourceAtomId)
    .map((atom) => distance(atom, point));

  return distances.length > 0 ? Math.min(...distances) : Number.POSITIVE_INFINITY;
}

function largestGapBisectors(angles: readonly number[]): number[] {
  if (angles.length < 2) {
    return [];
  }

  const normalized = angles.map(normalizeAngle).sort((left, right) => left - right);
  const gaps = normalized.map((angle, index) => {
    const next = normalized[(index + 1) % normalized.length] ?? angle;
    const gap = index === normalized.length - 1 ? next + Math.PI * 2 - angle : next - angle;
    return { angle, gap };
  });
  const largestGap = Math.max(...gaps.map((gap) => gap.gap));

  return gaps
    .filter((gap) => Math.abs(gap.gap - largestGap) < 0.0001)
    .map((gap) => gap.angle + gap.gap / 2);
}

function oppositeAverageAngle(angles: readonly number[]): number {
  const sum = angles.reduce(
    (current, angle) => ({
      x: current.x + Math.cos(angle),
      y: current.y + Math.sin(angle)
    }),
    { x: 0, y: 0 }
  );

  return angleFromDirection(normalize({ x: -sum.x, y: -sum.y }));
}

function uniqueAngles(angles: readonly number[]): number[] {
  return angles.reduce<number[]>((unique, angle) => {
    const normalized = normalizeAngle(angle);
    if (!unique.some((existing) => angularDistance(existing, normalized) < degreesToRadians(2))) {
      unique.push(normalized);
    }
    return unique;
  }, []);
}

function pointInsideExpandedBounds(point: LayoutPoint, bounds: LayoutBounds, expansion: number): boolean {
  return (
    point.x >= bounds.x - expansion &&
    point.x <= bounds.x + bounds.width + expansion &&
    point.y >= bounds.y - expansion &&
    point.y <= bounds.y + bounds.height + expansion
  );
}

function clampPointToBounds(point: LayoutPoint, bounds: LayoutBounds): LayoutPoint {
  return {
    x: clamp(point.x, bounds.x, bounds.x + bounds.width),
    y: clamp(point.y, bounds.y, bounds.y + bounds.height)
  };
}

function clampAimedEndpointToBounds(
  start: LayoutPoint,
  end: LayoutPoint,
  bounds: LayoutBounds,
  minimumBondLength: number
): LayoutPoint | undefined {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  let fraction = 1;
  if (dx > 0) fraction = Math.min(fraction, (bounds.x + bounds.width - start.x) / dx);
  if (dx < 0) fraction = Math.min(fraction, (bounds.x - start.x) / dx);
  if (dy > 0) fraction = Math.min(fraction, (bounds.y + bounds.height - start.y) / dy);
  if (dy < 0) fraction = Math.min(fraction, (bounds.y - start.y) / dy);
  const clampedEnd = clampPointToBounds({
    x: start.x + dx * Math.max(0, fraction),
    y: start.y + dy * Math.max(0, fraction)
  }, bounds);
  return distance(start, clampedEnd) < minimumBondLength ? undefined : clampedEnd;
}

export function distance(left: LayoutPoint, right: LayoutPoint): number {
  return Math.hypot(left.x - right.x, left.y - right.y);
}

export function distanceToSegment(point: LayoutPoint, start: LayoutPoint, end: LayoutPoint): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) {
    return distance(point, start);
  }

  const t = clamp(
    ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared,
    0,
    1
  );
  return distance(point, {
    x: start.x + dx * t,
    y: start.y + dy * t
  });
}

function normalize(vector: LayoutPoint): LayoutPoint {
  const length = Math.hypot(vector.x, vector.y);
  if (length < 0.0001) {
    return { x: 1, y: 0 };
  }
  return { x: vector.x / length, y: vector.y / length };
}

function normalizeOrUndefined(vector: LayoutPoint): LayoutPoint | undefined {
  const length = Math.hypot(vector.x, vector.y);
  if (length < 0.0001) {
    return undefined;
  }
  return { x: vector.x / length, y: vector.y / length };
}

function dot(left: LayoutPoint, right: LayoutPoint): number {
  return left.x * right.x + left.y * right.y;
}

function directionFromAngle(angle: number): LayoutPoint {
  return {
    x: Math.cos(angle),
    y: Math.sin(angle)
  };
}

function angleBetweenPoints(origin: LayoutPoint, point: LayoutPoint): number {
  return Math.atan2(point.y - origin.y, point.x - origin.x);
}

function angleFromDirection(direction: LayoutPoint): number {
  return Math.atan2(direction.y, direction.x);
}

function angularDistance(left: number, right: number): number {
  const difference = Math.abs(normalizeAngle(left) - normalizeAngle(right));
  return Math.min(difference, Math.PI * 2 - difference);
}

function normalizeAngle(angle: number): number {
  const turn = Math.PI * 2;
  return ((angle % turn) + turn) % turn;
}

function degreesToRadians(degrees: number): number {
  return degrees * Math.PI / 180;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export type PageSvgAttributeValue = string | number | boolean | undefined;

export interface PageSvgTextFragment {
  kind: "text";
  key: string;
  text: string;
}

export interface PageSvgElementFragment {
  kind: "element";
  key: string;
  tag: string;
  attrs: Record<string, PageSvgAttributeValue>;
  children: PageSvgFragment[];
}

export type PageSvgFragment = PageSvgElementFragment | PageSvgTextFragment;

export interface PageSvgRenderWarning {
  code: string;
  message: string;
  objectId?: string;
}

export interface NativeMoleculeRing {
  ringKey: string;
  atomIds: readonly string[];
  bondIds: readonly string[];
  center: LayoutPoint;
  points: readonly LayoutPoint[];
  area: number;
  pathD: string;
}

export interface ResolvedBondCrossing {
  key: string;
  bonds: [BondRef, BondRef];
  front: BondRef;
  back: BondRef;
  point: LayoutPoint;
  clearancePx: number;
  hasOverride: boolean;
}

export interface PageSvgRenderPlan {
  fragments: PageSvgElementFragment[];
  crossings: ResolvedBondCrossing[];
  warnings: PageSvgRenderWarning[];
}

type DoubleBondSide = NonNullable<CoreMoleculeBond["display"]>["doubleBondSide"];
type BondDisplayStyle = NonNullable<CoreMoleculeBond["display"]>["bondStyle"];

interface PageBondLineSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  segment: "primary" | "secondary" | "outer";
  doubleBondSide?: DoubleBondSide;
  boldSide?: "left" | "right";
}

type PageMoleculeBondSegment = PageBondLineSegment & { bond: CoreMoleculeBond; key: string };

interface PageMoleculeBondSegmentGroup {
  bond: CoreMoleculeBond;
  drawingStyle: NativeDrawingStyle;
  segments: PageMoleculeBondSegment[];
}

interface NativeCarbonJunctionPlan {
  atomId: string;
  x: number;
  y: number;
  /** The clean join (`carbonJunctionJoin`) where every bond meeting here is a plain stroked line ending at the atom
   * with butt or square caps: convex pieces, each inside the lines' outline joined at the miter (or bevel), whose
   * union fills the notch between their ends and covers the seam between them. Drawn as one path, so they fill as
   * one shape. */
  pieces?: readonly (readonly LayoutPoint[])[];
  /** Otherwise the disc that covers the seam: for round-capped lines exactly half the widest line's width, their own
   * round join (`carbonJunctionJoin`); for a wedge, wavy, bold or unknown-order bond, or a line moved off the atom by
   * a centred double's join, as before r17. */
  radius: number;
  fill: string;
}

export interface BondDepthCandidate {
  ref: BondRef;
  objectLayerIndex: number;
  bondIndex: number;
}

export interface BondDepthContext {
  overrides?: readonly CrossingOverride[];
}

interface PageNativeBondCandidate extends BondDepthCandidate {
  object: MoleculeObject;
  bond: CoreMoleculeBond;
  fromAtom: MoleculeAtom;
  toAtom: MoleculeAtom;
  start: LayoutPoint;
  end: LayoutPoint;
  localStart: LayoutPoint;
  localEnd: LayoutPoint;
  drawingStyle: NativeDrawingStyle;
}

interface InternalResolvedBondCrossing extends ResolvedBondCrossing {
  backLocalPoint: LayoutPoint;
  frontCandidate: PageNativeBondCandidate;
  backCandidate: PageNativeBondCandidate;
}

interface BondCrossingGap {
  point: LayoutPoint;
  clearancePx: number;
}

/** Shortest secondary line for presets that use the fixed double-bond inset. */
const doubleBondMinimumVisibleSegmentPx = 13;
const crossingIntersectionEpsilon = 0.000001;
const crossingEndpointEpsilon = 0.0001;
const crossingHitRadiusPx = 10;
const minimumCrossingClearancePx = 7;
const maximumCrossingClearancePx = 30;
const minimumCrossingAngleSin = 0.28;

export function bondRefKey(ref: BondRef): string {
  return `${ref.objectId}::${ref.bondId}`;
}

export function crossingPairKey(bonds: [BondRef, BondRef]): string {
  return canonicalBondRefs(bonds).map(bondRefKey).join("|");
}

export function compareBondDepth(
  left: BondDepthCandidate,
  right: BondDepthCandidate,
  context: BondDepthContext = {}
): number {
  const crossingKey = crossingPairKey([left.ref, right.ref]);
  const override = context.overrides?.find((candidate) => crossingPairKey(candidate.bonds) === crossingKey);
  return compareBondDepthWithOverride(left, right, override);
}

function compareBondDepthWithOverride(
  left: BondDepthCandidate,
  right: BondDepthCandidate,
  override: CrossingOverride | undefined
): number {
  if (override) {
    if (sameBondRef(override.front, left.ref)) {
      return 1;
    }
    if (sameBondRef(override.front, right.ref)) {
      return -1;
    }
  }

  if (left.objectLayerIndex !== right.objectLayerIndex) {
    return left.objectLayerIndex - right.objectLayerIndex;
  }

  if (left.ref.objectId === right.ref.objectId && left.bondIndex !== right.bondIndex) {
    return left.bondIndex - right.bondIndex;
  }

  return bondRefKey(left.ref).localeCompare(bondRefKey(right.ref));
}

function resolvePageBondCrossings(
  page: DocumentPage,
  warnings: PageSvgRenderWarning[]
): InternalResolvedBondCrossing[] {
  const candidateKeys = new Set<string>();
  let uniqueBondKeys = true;
  const candidates = page.objects.flatMap((object, objectLayerIndex) =>
    object.type === "molecule" && isNativeMoleculeGraph(object)
      ? nativeBondCandidates(object, objectLayerIndex).map((candidate) => {
          const key = bondRefKey(candidate.ref);
          if (candidateKeys.has(key)) uniqueBondKeys = false;
          candidateKeys.add(key);
          return candidate;
        })
      : []
  );
  const resolved: InternalResolvedBondCrossing[] = [];
  const overrides = new Map<string, CrossingOverride>();
  for (const override of page.crossings) {
    const key = crossingPairKey(override.bonds);
    // Preserve Array.find's first-match behavior even for duplicate pair overrides.
    if (!overrides.has(key)) {
      overrides.set(key, override);
    }
  }

  forEachCandidatePairOverlappingInX(candidates, (leftIndex, rightIndex) => {
    const left = candidates[leftIndex];
    const right = candidates[rightIndex];
    if (!left || !right || crossingCandidatesShareAtom(left, right)) {
      return;
    }
    const intersection = segmentIntersection(left.start, left.end, right.start, right.end);
    if (!intersection) {
      return;
    }
    const key = crossingPairKey([left.ref, right.ref]);
    const override = overrides.get(key);
    const depth = compareBondDepthWithOverride(left, right, override);
    const frontCandidate = depth >= 0 ? left : right;
    const backCandidate = depth >= 0 ? right : left;
    const clearancePx = crossingClearancePx(frontCandidate, backCandidate, intersection.angleSin, override);
    resolved.push({
      key,
      bonds: canonicalBondRefs([left.ref, right.ref]),
      front: frontCandidate.ref,
      back: backCandidate.ref,
      point: intersection.point,
      backLocalPoint: inverseTransformPointForObject(backCandidate.object, intersection.point),
      clearancePx,
      hasOverride: override !== undefined,
      frontCandidate,
      backCandidate
    });
  });

  warnForDepthCycles(resolved, warnings, uniqueBondKeys);
  return resolved.sort((left, right) => left.key.localeCompare(right.key));
}

/**
 * Visit every candidate pair whose bond segments overlap in x, as `(lower index, higher index)` —
 * the order the all-pairs loop used, which decides depth ties. Sweep and prune: sorted by left edge,
 * a pair is visited while the next segment starts no further right than this one ends (inclusive,
 * matching the inclusive bounding-box test). Every pair the old O(n²) loop kept overlaps in x, so
 * the result is identical; a page of a few thousand bonds no longer compares millions of far-apart pairs.
 * Invalid or zero-length segments are rejected once here rather than for every overlapping pair;
 * NaN cannot be sorted. The sweep also checks y bounds before visiting a pair, so the visitor need
 * only reject shared-atom junctions before the intersection test.
 */
function forEachCandidatePairOverlappingInX(
  candidates: readonly PageNativeBondCandidate[],
  visit: (leftIndex: number, rightIndex: number) => void
): void {
  const spans = candidates.flatMap((candidate, index) => {
    if (!finiteSegment(candidate.start, candidate.end)) {
      return [];
    }
    const minX = Math.min(candidate.start.x, candidate.end.x);
    const maxX = Math.max(candidate.start.x, candidate.end.x);
    const minY = Math.min(candidate.start.y, candidate.end.y);
    const maxY = Math.max(candidate.start.y, candidate.end.y);
    return [{ index, minX, maxX, minY, maxY }];
  });
  spans.sort((left, right) => left.minX - right.minX || left.index - right.index);
  for (let i = 0; i < spans.length; i += 1) {
    const current = spans[i]!;
    for (let j = i + 1; j < spans.length && spans[j]!.minX <= current.maxX; j += 1) {
      const other = spans[j]!;
      // On a tall page most x-overlapping pairs are rows apart. Check the precomputed bounds here
      // rather than recomputing both bounding boxes in the visitor.
      if (other.minY > current.maxY || other.maxY < current.minY) {
        continue;
      }
      visit(Math.min(current.index, other.index), Math.max(current.index, other.index));
    }
  }
}

function nativeBondCandidates(object: MoleculeObject, objectLayerIndex: number): PageNativeBondCandidate[] {
  const atomById = new Map(object.atoms.map((atom) => [atom.id, atom]));
  const drawingStyle = nativeDrawingStyleFromObjectStyle(object.style);
  return object.bonds.flatMap((bond, bondIndex) => {
    const fromAtom = atomById.get(bond.fromAtomId);
    const toAtom = atomById.get(bond.toAtomId);
    if (!fromAtom || !toAtom) {
      return [];
    }
    const localStart = { x: fromAtom.x, y: fromAtom.y };
    const localEnd = { x: toAtom.x, y: toAtom.y };
    const start = transformPointForObject(object, localStart);
    const end = transformPointForObject(object, localEnd);
    return [{
      ref: { objectId: object.id, bondId: bond.id },
      objectLayerIndex,
      bondIndex,
      object,
      bond,
      fromAtom,
      toAtom,
      start,
      end,
      localStart,
      localEnd,
      drawingStyle: nativeMoleculeBondDrawingStyle(object, bond.id, drawingStyle)
    }];
  });
}

function crossingCandidatesShareAtom(left: PageNativeBondCandidate, right: PageNativeBondCandidate): boolean {
  return left.ref.objectId === right.ref.objectId && (
    left.bond.fromAtomId === right.bond.fromAtomId ||
    left.bond.fromAtomId === right.bond.toAtomId ||
    left.bond.toAtomId === right.bond.fromAtomId ||
    left.bond.toAtomId === right.bond.toAtomId
  );
}

function finiteSegment(start: LayoutPoint, end: LayoutPoint): boolean {
  return Number.isFinite(start.x) &&
    Number.isFinite(start.y) &&
    Number.isFinite(end.x) &&
    Number.isFinite(end.y) &&
    distance(start, end) > crossingIntersectionEpsilon;
}

function segmentIntersection(
  leftStart: LayoutPoint,
  leftEnd: LayoutPoint,
  rightStart: LayoutPoint,
  rightEnd: LayoutPoint
): { point: LayoutPoint; angleSin: number } | undefined {
  const leftVector = { x: leftEnd.x - leftStart.x, y: leftEnd.y - leftStart.y };
  const rightVector = { x: rightEnd.x - rightStart.x, y: rightEnd.y - rightStart.y };
  const denominator = cross(leftVector, rightVector);
  if (Math.abs(denominator) <= crossingIntersectionEpsilon) {
    return undefined;
  }

  const originDelta = { x: rightStart.x - leftStart.x, y: rightStart.y - leftStart.y };
  const leftT = cross(originDelta, rightVector) / denominator;
  const rightT = cross(originDelta, leftVector) / denominator;
  if (
    leftT <= crossingEndpointEpsilon ||
    leftT >= 1 - crossingEndpointEpsilon ||
    rightT <= crossingEndpointEpsilon ||
    rightT >= 1 - crossingEndpointEpsilon
  ) {
    return undefined;
  }

  const point = {
    x: leftStart.x + leftVector.x * leftT,
    y: leftStart.y + leftVector.y * leftT
  };
  const angleSin = Math.abs(denominator) / (Math.hypot(leftVector.x, leftVector.y) * Math.hypot(rightVector.x, rightVector.y));
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(angleSin)) {
    return undefined;
  }
  return { point, angleSin };
}

function crossingClearancePx(
  front: PageNativeBondCandidate,
  back: PageNativeBondCandidate,
  angleSin: number,
  override: CrossingOverride | undefined
): number {
  if (override?.clearancePx !== undefined) {
    return clamp(override.clearancePx, minimumCrossingClearancePx, maximumCrossingClearancePx);
  }

  const frontFootprint = nativeBondFootprintPx(front.bond, front.drawingStyle);
  const backStroke = nativeBondDisplayStyle(back.bond) === "wavy"
    ? nativeBondFootprintPx(back.bond, back.drawingStyle) : nativeBondStrokeWidth(back.bond, back.drawingStyle);
  const angleFactor = Math.max(minimumCrossingAngleSin, Math.abs(angleSin));
  return clamp(
    (frontFootprint + backStroke + back.drawingStyle.bondOverlapClearancePx * 0.75) / angleFactor,
    minimumCrossingClearancePx,
    maximumCrossingClearancePx
  );
}

function nativeBondFootprintPx(bond: CoreMoleculeBond, drawingStyle: NativeDrawingStyle): number {
  const bondStyle = nativeBondDisplayStyle(bond);
  if (bondStyle === "wedge" || bondStyle === "hashed") {
    return nativeWedgeWidth(drawingStyle);
  }
  if (bondStyle === "wavy") {
    return nativeWavyBondAmplitude(drawingStyle, drawingStyle.bondLengthPx) * 2 + nativeBondStrokeWidth(bond, drawingStyle);
  }
  const gap = nativeMultipleBondGapPx(drawingStyle);
  if (bondStyle === "bold" && bond.order !== "unknown") {
    const depth = depthCuedBondStrokeWidth(1, bond.display?.depthWeight);
    const line = drawingStyle.bondStrokeWidthPx * depth;
    const band = drawingStyle.bondBoldWidthPx * depth;
    // Crossing gaps are centered on the atom axis. Reserve both sides of the
    // furthest possible edge, including outward growth away from a fixed pi line.
    if (bond.order === "double") return 2 * Math.max(gap, band + line * 1.5 - gap / 2) + line;
    if (bond.order === "triple") return 2 * Math.max(gap, band / 2 + line * 1.5) + line;
    return Math.max(band, 2 * band - line);
  }
  if (bond.order === "triple") {
    return gap * 2 + nativeBondStrokeWidth(bond, drawingStyle);
  }
  if (bond.order === "double") {
    return gap + nativeBondStrokeWidth(bond, drawingStyle);
  }
  return nativeBondStrokeWidth(bond, drawingStyle);
}

function warnForDepthCycles(
  crossings: readonly InternalResolvedBondCrossing[],
  warnings: PageSvgRenderWarning[],
  uniqueBondKeys: boolean
): void {
  // Default depth strictly orders instances, but duplicate ids or composite-key collisions can
  // merge them into one graph vertex. Only unique keys prove every cycle needs an override.
  if (uniqueBondKeys && !crossings.some((crossing) => crossing.hasOverride)) {
    return;
  }
  const edges = crossings.map((crossing) => ({
    from: bondRefKey(crossing.front),
    to: bondRefKey(crossing.back),
    hasOverride: crossing.hasOverride
  }));
  // Prefix the source length so ids containing "->" cannot alias a different edge.
  const edgeKey = (from: string, to: string) => `${from.length}:${from}->${to}`;
  const edgeKeys = new Set<string>();
  const adjacency = new Map<string, string[]>();
  for (const { from, to } of edges) {
    edgeKeys.add(edgeKey(from, to));
    const targets = adjacency.get(from) ?? [];
    targets.push(to);
    adjacency.set(from, targets);
  }

  // Keep the existing three-edge-cycle semantics: only visit actual two-edge paths, and look up
  // their closing edge in constant time instead of scanning all crossings for both steps.
  for (const first of edges) {
    // A three-edge cycle can be rotated to start at any of its override edges.
    if (uniqueBondKeys && !first.hasOverride) {
      continue;
    }
    for (const target of adjacency.get(first.to) ?? []) {
      if (edgeKeys.has(edgeKey(target, first.from))) {
        warnings.push({
          code: "crossing.depth_cycle",
          message: "The page contains a cyclic over/under relationship that may not be realizable as a 3D weave."
        });
        return;
      }
    }
  }
}

function crossingHitTargetFragment(crossing: ResolvedBondCrossing): PageSvgElementFragment {
  return elementFragment("circle", `crossing-hit-${crossing.key}`, {
    class: "native-crossing-hit-target",
    "data-hit-target": "crossing",
    "data-crossing-key": crossing.key,
    "data-crossing-front-object-id": crossing.front.objectId,
    "data-crossing-front-bond-id": crossing.front.bondId,
    "data-crossing-back-object-id": crossing.back.objectId,
    "data-crossing-back-bond-id": crossing.back.bondId,
    "data-object-id": crossing.front.objectId,
    cx: crossing.point.x,
    cy: crossing.point.y,
    r: crossingHitRadiusPx,
    fill: "transparent",
    stroke: "transparent"
  });
}

function canonicalBondRefs(bonds: [BondRef, BondRef]): [BondRef, BondRef] {
  const [left, right] = bonds;
  return bondRefKey(left).localeCompare(bondRefKey(right)) <= 0 ? [left, right] : [right, left];
}

export function sameBondRef(left: BondRef, right: BondRef): boolean {
  return left.objectId === right.objectId && left.bondId === right.bondId;
}

function cross(left: LayoutPoint, right: LayoutPoint): number {
  return left.x * right.y - left.y * right.x;
}

export function planPageSvgRender(
  page: DocumentPage,
  options: {
    /**
     * The page anchored objects (mechanism arrows) resolve against. The editor surface renders a
     * FILTERED page — native molecules paint on their own overlay — so an arrow anchored to an
     * atom must look the atom up in the unfiltered page.
     */
    anchorResolutionPage?: DocumentPage;
    /** Opt-in rendering for default-sized electron marks; stored custom styling always renders. */
    directElectronMarkEditing?: boolean;
  } = {}
): PageSvgRenderPlan {
  if (!options.anchorResolutionPage) page = resolveArrowAttachments(page);
  const warnings: PageSvgRenderWarning[] = [];
  const crossings = resolvePageBondCrossings(page, warnings);
  const gapsByBondKey = crossings.reduce<Map<string, BondCrossingGap[]>>((byBond, crossing) => {
    const key = bondRefKey(crossing.back);
    const gaps = byBond.get(key) ?? [];
    gaps.push({ point: crossing.backLocalPoint, clearancePx: crossing.clearancePx });
    byBond.set(key, gaps);
    return byBond;
  }, new Map());
  const crossingHitTargets = crossings.map((crossing) => crossingHitTargetFragment(crossing));
  const objectIdsWithGaps = new Set(crossings.map((crossing) => crossing.back.objectId));

  return {
    fragments: page.objects.flatMap((object, layerIndex) => {
      if (object.type === "molecule") {
        return plannedMoleculeFragments(object, layerIndex, gapsByBondKey, objectIdsWithGaps);
      }
      const fragment = planDocumentObjectSvg(object, layerIndex, warnings, gapsByBondKey, options.anchorResolutionPage ?? page, options.directElectronMarkEditing);
      return fragment ? flattenDocumentObjectSvg(fragment) : [];
    }).concat(crossingHitTargets),
    crossings,
    warnings
  };
}

/**
 * A molecule's plan is a pure function of the object, its layer index, and the crossing gaps on its
 * own bonds, so it is cached per object. The patch engine shares unchanged objects between document
 * versions, so an edit to one molecule of a 5,000-molecule page re-plans that one: re-planning every
 * molecule cost ~60 ms per edit. Planned fragments are treated as immutable by every consumer.
 *
 * Keyed by object id and layer index, one entry each, and checked against the object's identity: a
 * WeakMap keyed by the object kept a plan alive for every molecule version an undo snapshot still
 * held, which grew the heap by hundreds of megabytes on a large page. The layer index is in the key
 * because the editor plans a filtered page and the full page each render, where one molecule sits at
 * two depths and would evict itself on every plan. Ids of deleted objects linger, so the map is
 * dropped whenever it outgrows `MOLECULE_PLAN_CACHE_LIMIT`.
 */
const MOLECULE_PLAN_CACHE_LIMIT = 50_000;
const moleculePlanCache = new Map<
  string,
  { object: MoleculeObject; gaps: string; fragments: readonly PageSvgElementFragment[] }
>();

function plannedMoleculeFragments(
  object: MoleculeObject,
  layerIndex: number,
  gapsByBondKey: ReadonlyMap<string, readonly BondCrossingGap[]>,
  objectIdsWithGaps: ReadonlySet<string>
): readonly PageSvgElementFragment[] {
  const key = `${layerIndex}:${object.id}`;
  // Only a molecule some crossing cuts has gaps to sign; the rest skip a walk over their bonds.
  const gaps = objectIdsWithGaps.has(object.id) ? moleculeGapSignature(object, gapsByBondKey) : "";
  const cached = moleculePlanCache.get(key);
  if (cached && cached.object === object && cached.gaps === gaps) {
    return cached.fragments;
  }
  const fragments = flattenDocumentObjectSvg(planMoleculeObjectSvg(object, layerIndex, gapsByBondKey));
  if (moleculePlanCache.size >= MOLECULE_PLAN_CACHE_LIMIT && !moleculePlanCache.has(key)) {
    moleculePlanCache.clear();
  }
  moleculePlanCache.set(key, { object, gaps, fragments });
  return fragments;
}

function moleculeGapSignature(
  object: MoleculeObject,
  gapsByBondKey: ReadonlyMap<string, readonly BondCrossingGap[]>
): string {
  if (gapsByBondKey.size === 0) {
    return "";
  }
  let signature = "";
  for (const bond of object.bonds) {
    const gaps = gapsByBondKey.get(bondRefKey({ objectId: object.id, bondId: bond.id }));
    if (gaps) {
      for (const gap of gaps) {
        signature += `${bond.id}@${gap.point.x},${gap.point.y},${gap.clearancePx};`;
      }
    }
  }
  return signature;
}

function flattenDocumentObjectSvg(fragment: PageSvgElementFragment): PageSvgElementFragment[] {
  if (fragment.tag !== "g" || typeof fragment.attrs["data-object-id"] !== "string") {
    return [fragment];
  }

  if (fragment.children.some((child) => child.kind === "text")) {
    return [fragment];
  }

  return fragment.children.map((child) => inheritObjectSvgAttributes(fragment, child));
}

function inheritObjectSvgAttributes(
  parent: PageSvgElementFragment,
  child: PageSvgFragment
): PageSvgElementFragment {
  if (child.kind === "text") {
    throw new Error("Cannot flatten a text node out of an object SVG wrapper.");
  }

  const parentTransform = stringAttribute(parent.attrs.transform);
  const childTransform = stringAttribute(child.attrs.transform);
  const attrs = {
    ...parent.attrs,
    ...child.attrs,
    transform: mergedTransform(parentTransform, childTransform)
  };

  return {
    ...child,
    attrs
  };
}

function stringAttribute(value: PageSvgAttributeValue): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function mergedTransform(parentTransform: string | undefined, childTransform: string | undefined): string | undefined {
  return [parentTransform, childTransform].filter((value): value is string => value !== undefined).join(" ") || undefined;
}

function planDocumentObjectSvg(
  object: DocumentObject,
  layerIndex: number,
  warnings: PageSvgRenderWarning[],
  gapsByBondKey: ReadonlyMap<string, readonly BondCrossingGap[]>,
  page?: DocumentPage,
  directElectronMarkEditing = false
): PageSvgElementFragment | undefined {
  switch (object.type) {
    case "molecule":
      return planMoleculeObjectSvg(object, layerIndex, gapsByBondKey);
    case "text":
      return planTextObjectSvg(object, layerIndex);
    case "table":
      return planTableObjectSvg(object, layerIndex);
    case "plus":
      return centeredTextFragment(object, "+", 24, 700, layerIndex);
    case "mechanism-arrow":
      return page
        ? mechanismArrowFragment(object, page, layerIndex)
        : fallbackObjectFragmentWithWarning(object, warnings, layerIndex);
    case "electron-mark":
      if (object.markKind === "charge") {
        return chargeMarkFragment(object, layerIndex, electronMarkUsesScaledGeometry(object, directElectronMarkEditing));
      }
      if (object.markKind === "lone-pair" || object.markKind === "radical-dot") {
        return electronDotMarkFragment(object, layerIndex, electronMarkUsesScaledGeometry(object, directElectronMarkEditing));
      }
      return fallbackObjectFragmentWithWarning(object, warnings, layerIndex);
    case "reaction-arrow":
      return reactionArrowFragment(object, layerIndex);
    case "bracket":
      return bracketObjectFragment(object, layerIndex);
    case "graphic":
      return graphicObjectFragment(object, warnings, layerIndex);
    case "group":
    case "reaction":
      // Containers reference the page's drawables; painting them adds geometry absent from the source.
      return undefined;
    default:
      return fallbackObjectFragmentWithWarning(object, warnings, layerIndex);
  }
}

function planMoleculeObjectSvg(
  object: MoleculeObject,
  layerIndex: number,
  gapsByBondKey: ReadonlyMap<string, readonly BondCrossingGap[]>
): PageSvgElementFragment {
  if (isNativeMoleculeGraph(object)) {
    return planNativeMoleculeGraphSvg(object, layerIndex, gapsByBondKey);
  }

  const label = object.structureFormat === "smiles" ? object.structure : `${object.structureFormat} object`;
  const formula = object.chemistry?.warnings.length
    ? "warnings"
    : object.chemistry ? "validated" : "adapter-backed";
  return elementFragment("g", `object-${object.id}`, objectAttributes(object, layerIndex, {
    transform: rotationTransform(object)
  }), [
    elementFragment("rect", `fallback-molecule-box-${object.id}`, {
      x: object.x,
      y: object.y,
      width: object.width,
      height: object.height,
      rx: 4,
      fill: "#ffffff",
      stroke: "#2f3b42",
      "stroke-width": 1.5
    }),
    elementFragment("text", `fallback-molecule-label-${object.id}`, {
      x: object.x + 12,
      y: object.y + 34,
      "font-family": "Arial, sans-serif",
      "font-size": 22,
      fill: "#172026"
    }, [textFragment(`fallback-molecule-label-text-${object.id}`, label)]),
    elementFragment("text", `fallback-molecule-formula-${object.id}`, {
      x: object.x + 12,
      y: object.y + object.height - 16,
      "font-family": "Arial, sans-serif",
      "font-size": 11,
      fill: "#52616b"
    }, [textFragment(`fallback-molecule-formula-text-${object.id}`, formula)]),
    ...(object.chemistry ? [
      elementFragment("text", `fallback-molecule-summary-${object.id}`, {
        x: object.x + 12,
        y: object.y + object.height - 32,
        "font-family": "Arial, sans-serif",
        "font-size": 9,
        fill: "#52616b"
      }, [textFragment(`fallback-molecule-summary-text-${object.id}`, formatChemistrySummary(object.chemistry))])
    ] : [])
  ]);
}

function planNativeMoleculeGraphSvg(
  object: MoleculeObject,
  layerIndex: number,
  gapsByBondKey: ReadonlyMap<string, readonly BondCrossingGap[]>
): PageSvgElementFragment {
  const resolution = nativeBondOrderResolution(object.atoms, object.bonds);
  const atomById = new Map(object.atoms.map((atom) => [atom.id, atom]));
  const drawingStyle = nativeDrawingStyleFromObjectStyle(object.style);
  const moleculeStrokeOpacity = nativeMoleculeStrokeOpacity(object);
  const atomLabels = planMoleculeAtomLabels(object, resolution);
  const labelPlanByAtomId = new Map(atomLabels.map((plan) => [plan.atom.id, plan]));
  // Ring double bonds default their inner line to the ring interior. Computed once per molecule.
  const ringInteriorSides = ringInteriorBondSides(object);
  const bondSegmentGroups: PageMoleculeBondSegmentGroup[] = object.bonds.flatMap((bond) => {
    const fromAtom = atomById.get(bond.fromAtomId);
    const toAtom = atomById.get(bond.toAtomId);
    if (!fromAtom || !toAtom) {
      return [];
    }
    const fromLabelPlan = labelPlanByAtomId.get(fromAtom.id);
    const toLabelPlan = labelPlanByAtomId.get(toAtom.id);
    const bondDrawingStyle = nativeMoleculeBondDrawingStyle(object, bond.id, drawingStyle);

    const segments = bondLineSegments(
      fromAtom,
      toAtom,
      object,
      bond,
      bondDrawingStyle,
      fromLabelPlan?.label,
      toLabelPlan?.label,
      fromLabelPlan?.drawingStyle,
      toLabelPlan?.drawingStyle,
      ringInteriorSides.get(bond.id),
      fromLabelPlan?.layout,
      toLabelPlan?.layout
    ).map((segment, segmentIndex) => ({
      ...segment,
      bond,
      key: `${bond.id}-${segmentIndex}`
    }));

    return [{ bond, drawingStyle: bondDrawingStyle, segments }];
  });
  const labeledAtomIds = new Set(labelPlanByAtomId.keys());
  joinCenteredDoubleBondSegments(bondSegmentGroups, labeledAtomIds);
  joinBoldBondNeighbors(object, bondSegmentGroups, resolution);
  const primitive = moleculeDrawingPrimitive(object) === "single-bond"
    ? "single-bond"
    : "connected-carbon-chain";
  const carbonJunctionPlans = nativeCarbonJunctionPlans(
    object,
    labeledAtomIds,
    drawingStyle,
    bondSegmentGroups,
    gapsByBondKey,
    resolution
  );
  const sketchGeometry = visualEffectsForStyle(object.style).some((effect) => effect.kind === "sketch")
    ? moleculeEffectSketchBasePathD(object, bondSegmentGroups, gapsByBondKey, resolution)
    : undefined;
  const effects = visualEffectPlansForStyle({
    objectId: object.id,
    style: object.style,
    sketchBasePathD: sketchGeometry?.basePathD,
    sketchLineOverrides: sketchGeometry?.lineOverrides,
    sketchStrokeWidthPx: drawingStyle.bondStrokeWidthPx
  });
  // Rough ink honours explicit bond colours before the Sketch effect's colour.
  // Repaint after generation to preserve roughjs's seeded geometry across colour edits.
  for (const effect of effects) {
    if (effect.kind === "sketch" && sketchGeometry) {
      effect.paths = sketchGeometry.paintPaths(effect.paths);
    }
  }
  const effectFilterId = `molecule-effects-${object.id}`;
  const bondLayerFragments = bondSegmentGroups.map(({ bond, drawingStyle: bondDrawingStyle, segments }) =>
    elementFragment("g", `bond-layer-${object.id}-${bond.id}`, {
      "data-bond-layer-id": bond.id
    }, [
      ...segments.map((segment) =>
        elementFragment("line", `bond-hit-${object.id}-${segment.key}`, {
          class: "native-bond-hit-target",
          "data-hit-target": "bond",
          "data-bond-id": segment.bond.id,
          x1: segment.x1,
          y1: segment.y1,
          x2: segment.x2,
          y2: segment.y2
        })
      ),
      ...segments.flatMap((segment) =>
        nativeBondHoverDecoratorFragments(
          segment,
          gapsByBondKey.get(bondRefKey({ objectId: object.id, bondId: segment.bond.id })) ?? []
        )
      ),
      ...segments.flatMap((segment) =>
        // Only ink is replaced. Hit targets and hover/selection decorators above are unchanged.
        sketchGeometry && bond.order !== "unknown" && (nativeBondLineDashed(bond, segment.segment) ||
          (nativeBondDisplayStyle(bond) === "hashed" && segment.segment === "primary"))
          ? [] :
        nativeBondSegmentFragments(
          object,
          segment,
          bondDrawingStyle,
          moleculeStrokeOpacity,
          gapsByBondKey.get(bondRefKey({ objectId: object.id, bondId: segment.bond.id })) ?? [],
          resolution
        )
      )
    ])
  );
  // Per-labeled-atom depth weight, derived from the incident bonds' baked weights (the SAME
  // derivation the live overlay runs), so labels depth-cue in lock-step with the bonds and the
  // flatten-on-release commit changes nothing visually.
  const labelDepthWeightByAtomId = moleculeLabelDepthWeights(object, atomLabels.map((plan) => plan.atom.id));
  const fillRings = nativeMoleculeRings(object);
  const fillUnderlayFragments = moleculeFillUnderlayFragments(object, fillRings);
  // Paint labels far → near so a nearer heteroatom's glyph sits over a farther one where the 3D
  // projection stacks them (the "ONH" pile-ups on a symmetric cage). Any set halo shares the order.
  const orderedAtomLabels = [...atomLabels].sort(
    (a, b) =>
      (labelDepthWeightByAtomId.get(a.atom.id) ?? 0.5) - (labelDepthWeightByAtomId.get(b.atom.id) ?? 0.5)
  );
  // Bonds end a margin short of each label's ink (`labelEndpointClearance`), so a label draws no
  // knockout of its own: nothing under its letters covers a bond, a neighbouring label or its charge
  // sign, on paper or on a ring fill. Only a background the user set (`AtomLabelPlan.backgroundColor`,
  // from the per-atom Inspector colour or a molecule-wide one) is drawn, as before: a glyph-hugging
  // halo, a stroke of the label itself painted UNDER the fill, its width tracking the label's font size.
  const labelFragments = orderedAtomLabels.map((plan) => {
    const depthWeight = labelDepthWeightByAtomId.get(plan.atom.id);
    const scale = depthCuedLabelScale(depthWeight);
    const baseTransform = `translate(${formatNumber(plan.anchor.x)} ${formatNumber(plan.anchor.y)})`;
    // A set background's halo is emitted as a separate stroked copy UNDER the fill copy instead of a
    // `paint-order: stroke` on one node. Same pixels in the editor, but the copied/exported SVG
    // stays correct in consumers that ignore paint-order (Illustrator painted the white halo
    // stroke OVER the fill, turning every label white-on-white). The vertical centering uses
    // `dy` instead of `dominant-baseline` for the same reason.
    const labelRun = (run: (typeof plan.layout.runs)[number], index: number, variant: "halo" | "fill") =>
      elementFragment("text", `label-run-${variant === "halo" ? "halo-" : ""}${object.id}-${plan.atom.id}-${index}`, {
        class: variant === "halo" ? "native-atom-label-halo" : "native-atom-label-run",
        "data-atom-label-run": variant === "halo" ? undefined : run.script === "superscript" ? "charge" : run.script,
        x: run.x,
        y: run.y,
        dy: "0.35em",
        "text-anchor": run.textAnchor,
        "font-size": atomLabelRunFontSize(run, plan.drawingStyle),
        ...(variant === "halo"
          ? {
              fill: plan.backgroundColor,
              stroke: plan.backgroundColor,
              "stroke-width": formatNumber(atomLabelHaloWidthPx(plan.drawingStyle)),
              "stroke-linejoin": "round",
              "stroke-linecap": "round",
              "aria-hidden": "true"
            }
          : {})
      }, [textFragment(`label-run-text-${variant === "halo" ? "halo-" : ""}${object.id}-${plan.atom.id}-${index}`, run.text)]);

    return elementFragment("g", `label-${object.id}-${plan.atom.id}`, {
      class: "native-atom-label",
      "data-atom-label": plan.label,
      transform: scale === 1 ? baseTransform : `${baseTransform} scale(${formatNumber(scale)})`,
      fill: depthCuedLabelColor(plan.color, depthWeight),
      "fill-opacity": moleculeStrokeOpacity === 1 ? undefined : moleculeStrokeOpacity,
      "font-family": plan.fontFamily,
      "font-size": plan.fontSizePx,
      "font-weight": plan.fontWeight,
      "font-style": plan.fontStyle
    }, [
      ...(plan.backgroundVisible ? plan.layout.runs.map((run, index) => labelRun(run, index, "halo")) : []),
      ...plan.layout.runs.map((run, index) => labelRun(run, index, "fill"))
    ]);
  });
  const indicatorFragments = moleculeStructureIndicatorFragments(object, drawingStyle, moleculeStrokeOpacity);
  // A terminal ammonium's sign drawn clear of its bond can lie outside its atom's circle; it is still that
  // atom's label, so it gets a target of its own: the same box the coordinate lookup reads
  // (`nativeAtomLabelChargeHitBoxes`). Under the atom circles, so a circle keeps any point both cover.
  const chargeHitBoxes = atomLabelChargeHitBoxes(object, atomLabels, labelDepthWeightByAtomId);
  if (!atomLabelChargeHitBoxCache.has(object)) atomLabelChargeHitBoxCache.set(object, chargeHitBoxes);
  const atomHitFragments = [
    ...chargeHitBoxes.map((box) =>
      elementFragment("rect", `atom-charge-hit-${object.id}-${box.atomId}`, {
        class: "native-atom-hit-target",
        "data-hit-target": "atom",
        "data-atom-id": box.atomId,
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height
      })
    ),
    ...object.atoms.map((atom) =>
      elementFragment("circle", `atom-hit-${object.id}-${atom.id}`, {
        class: "native-atom-hit-target",
        "data-hit-target": "atom",
        "data-atom-id": atom.id,
        cx: atom.x,
        cy: atom.y,
        r: 8
      })
    )
  ];
  const effectSource = moleculeEffectSourceFragment(
    object,
    effects,
    effectFilterId,
    bondSegmentGroups,
    carbonJunctionPlans,
    drawingStyle,
    gapsByBondKey,
    resolution
  );

  return elementFragment("g", `object-${object.id}`, objectAttributes(object, layerIndex, {
    "data-chem-primitive": primitive,
    "data-structure": object.structure,
    "data-atom-count": object.atoms.length,
    "data-bond-count": object.bonds.length,
    "data-style-preset-id": drawingStyle.stylePresetId,
    opacity: nativeMoleculeObjectOpacity(object) === 1 ? undefined : nativeMoleculeObjectOpacity(object),
    transform: rotationTransform(object)
  }), [
    ...svgEffectDefinitionFragmentsForEffects(
      effects,
      effectFilterId,
      svgEffectFilterRegionForBounds(effects, object)
    ),
    ...fillUnderlayFragments,
    ...(effectSource ? [effectSource] : []),
    ...moleculeRingHitTargetFragments(object),
    ...bondLayerFragments,
    ...nativeCarbonJunctionFragments(
      object.id,
      carbonJunctionPlans,
      moleculeStrokeOpacity
    ),
    ...labelFragments,
    ...impliedRadicalFragments(object),
    ...indicatorFragments,
    ...svgSketchEffectFragmentsForEffects(effects, object.id, {
      className: "native-molecule-sketch",
      dataAttribute: "data-molecule-effect",
      keyPrefix: "molecule-sketch"
    }),
    ...atomHitFragments
  ]);
}

function moleculeFillUnderlayFragments(object: MoleculeObject, rings: readonly NativeMoleculeRing[]): PageSvgFragment[] {

  return rings.flatMap((ring) => {
    const paint = moleculeRingFillPaint(object, ring.ringKey);
    if (paint.kind === "none") {
      return [];
    }

    const opacity = moleculeRingFillOpacity(object, ring.ringKey, paint);
    const pathD = ring.pathD;
    const effects = visualEffectPlansForStyle({
      objectId: `${object.id}-${stableSvgIdPart(ring.ringKey)}`,
      style: moleculeRingStyle(object, ring.ringKey),
      sketchBasePathD: pathD,
      sketchStrokeWidthPx: 1.5
    });
    const effectFilterId = `molecule-ring-effects-${object.id}-${stableSvgIdPart(ring.ringKey)}`;
    const paintId = `molecule-fill-${object.id}-${stableSvgIdPart(ring.ringKey)}`;
    const filter = effects.some((effect) => effect.kind === "shadow" || effect.kind === "glow")
      ? `url(#${effectFilterId})`
      : undefined;

    return [
      ...moleculePaintDefinitionFragments(paint, paintId, object),
      ...svgEffectDefinitionFragmentsForEffects(
        effects,
        effectFilterId,
        svgEffectFilterRegionForBounds(effects, object)
      ),
      elementFragment("path", `molecule-fill-underlay-${object.id}-${ring.ringKey}`, {
        class: "native-molecule-fill-underlay",
        "data-molecule-fill": "true",
        "data-molecule-fill-ring": "true",
        "data-ring-key": ring.ringKey,
        d: pathD,
        ...moleculePaintAttrs("fill", paint, paintId, opacity),
        filter,
        stroke: "none",
        "pointer-events": "none"
      }),
      ...svgSketchEffectFragmentsForEffects(effects, `${object.id}-${stableSvgIdPart(ring.ringKey)}`, {
        className: "native-molecule-ring-sketch",
        dataAttribute: "data-molecule-ring-effect",
        keyPrefix: "molecule-ring-sketch"
      })
    ];
  });
}

// Transparent interior catchers, one per ring, that route a pointer press on an empty ring
// interior to the owning molecule. They live in the render plan next to the atom/bond catchers
// (one stacking layer, one source of truth) and are emitted below the bond/atom catchers so an
// atom or bond hit always wins. Identity is resolved geometrically (nativeMoleculeRingAtPoint);
// the `data-ring-hit-key` is only a DOM hint. Excluded from export via the hit-target filter.
function moleculeRingHitTargetFragments(object: MoleculeObject): PageSvgFragment[] {
  return nativeMoleculeRings(object).map((ring) =>
    elementFragment("path", `ring-hit-${object.id}-${ring.ringKey}`, {
      class: "native-molecule-ring-hit-target",
      "data-ring-hit-key": ring.ringKey,
      d: ring.pathD
    })
  );
}

interface MoleculeFillRingCycle {
  atomIds: readonly string[];
  bondIds: readonly string[];
}

interface MoleculeFillAdjacencyEdge {
  atomId: string;
  bondId: string;
}

const maxMoleculeFillCycles = 256;

type MoleculeRingGraph = Pick<MoleculeObject, "atoms" | "bonds">;

function moleculeRingAdjacency(object: MoleculeRingGraph): Map<string, MoleculeFillAdjacencyEdge[]> {
  const sortedAtomIds = object.atoms.map((atom) => atom.id).sort();
  const adjacency = new Map<string, MoleculeFillAdjacencyEdge[]>(
    sortedAtomIds.map((atomId) => [atomId, []])
  );

  object.bonds.forEach((bond) => {
    const from = adjacency.get(bond.fromAtomId);
    const to = adjacency.get(bond.toAtomId);
    if (!from || !to || from === to) return;
    from.push({ atomId: bond.toAtomId, bondId: bond.id });
    to.push({ atomId: bond.fromAtomId, bondId: bond.id });
  });
  adjacency.forEach((edges) => edges.sort((left, right) => left.atomId.localeCompare(right.atomId)));
  return adjacency;
}

function moleculeFillRingCycles(object: MoleculeRingGraph): MoleculeFillRingCycle[] {
  if (object.atoms.length < 3 || object.bonds.length < 3) {
    return [];
  }

  const adjacency = moleculeRingAdjacency(object);
  const bondedPairs = new Set(object.bonds.map(bond => moleculeFillBondPairKey(bond.fromAtomId, bond.toAtomId)));

  // A bridge (a bond whose removal disconnects the graph) lies on no cycle, so its shortest-path
  // search below could only come back empty. Skipping bridges leaves the result unchanged and stops
  // ring perception from being quadratic: every bond of a chain is a bridge, and each search used to
  // walk the whole molecule.
  const bridges = moleculeBridgeBondIds(adjacency);
  const cycles = new Map<string, MoleculeFillRingCycle>();
  for (const bond of object.bonds) {
    if (cycles.size >= maxMoleculeFillCycles) {
      break;
    }

    if (
      !adjacency.has(bond.fromAtomId) ||
      !adjacency.has(bond.toAtomId) ||
      bond.fromAtomId === bond.toAtomId ||
      bridges.has(bond.id)
    ) {
      continue;
    }

    const path = moleculeFillShortestPath(adjacency, bond.fromAtomId, bond.toAtomId, bond.id);
    if (!path || path.atomIds.length < 3) {
      continue;
    }

    const cycle = {
      atomIds: path.atomIds,
      bondIds: [...path.bondIds, bond.id]
    };
    const cycleKey = moleculeFillCycleKey(cycle.bondIds);
    const canonicalCycle = moleculeFillCanonicalCycle(cycle);
    if (!cycles.has(cycleKey) && moleculeFillCycleIsChordless(canonicalCycle, bondedPairs)) {
      cycles.set(cycleKey, canonicalCycle);
    }
  }

  return [...cycles.values()].sort((left, right) =>
    moleculeFillCycleSortKey(left).localeCompare(moleculeFillCycleSortKey(right))
  );
}

/**
 * Bond ids of every bridge, by Tarjan's low-link method. Iterative, not recursive: a long chain is
 * exactly the input this exists for, and recursion one frame per atom would overflow the stack.
 * Parent edges are skipped by bond id, so two parallel bonds between one pair form a cycle, not two
 * bridges.
 */
function moleculeBridgeBondIds(adjacency: ReadonlyMap<string, readonly MoleculeFillAdjacencyEdge[]>): Set<string> {
  const discovered = new Map<string, number>();
  const low = new Map<string, number>();
  const bridges = new Set<string>();
  let time = 0;
  for (const start of adjacency.keys()) {
    if (discovered.has(start)) {
      continue;
    }
    discovered.set(start, time);
    low.set(start, time);
    time += 1;
    const stack: { atomId: string; parentBondId: string | undefined; edgeIndex: number }[] = [
      { atomId: start, parentBondId: undefined, edgeIndex: 0 }
    ];
    while (stack.length > 0) {
      const frame = stack[stack.length - 1]!;
      const edges = adjacency.get(frame.atomId) ?? [];
      if (frame.edgeIndex < edges.length) {
        const edge = edges[frame.edgeIndex]!;
        frame.edgeIndex += 1;
        if (edge.bondId === frame.parentBondId) {
          continue;
        }
        const seen = discovered.get(edge.atomId);
        if (seen === undefined) {
          discovered.set(edge.atomId, time);
          low.set(edge.atomId, time);
          time += 1;
          stack.push({ atomId: edge.atomId, parentBondId: edge.bondId, edgeIndex: 0 });
        } else {
          low.set(frame.atomId, Math.min(low.get(frame.atomId)!, seen));
        }
        continue;
      }
      stack.pop();
      const parent = stack[stack.length - 1];
      if (parent) {
        low.set(parent.atomId, Math.min(low.get(parent.atomId)!, low.get(frame.atomId)!));
        if (low.get(frame.atomId)! > discovered.get(parent.atomId)! && frame.parentBondId !== undefined) {
          bridges.add(frame.parentBondId);
        }
      }
    }
  }
  return bridges;
}

export function nativeMoleculeRings(object: MoleculeObject): NativeMoleculeRing[] {
  const atomById = new Map(object.atoms.map((atom) => [atom.id, atom]));
  return moleculeFillRingCycles(object)
    .flatMap((cycle): NativeMoleculeRing[] => {
      const points = cycle.atomIds.flatMap((atomId) => {
        const atom = atomById.get(atomId);
        return atom ? [{ x: atom.x, y: atom.y }] : [];
      });
      if (points.length !== cycle.atomIds.length || points.length < 3) {
        return [];
      }

      const pathD = moleculeRingPathD(cycle, atomById);
      if (!pathD) {
        return [];
      }

      return [{
        ringKey: moleculeFillCycleKey(cycle.bondIds),
        atomIds: [...cycle.atomIds],
        bondIds: [...cycle.bondIds].sort(),
        center: polygonCentroid(points),
        points,
        area: Math.abs(polygonSignedArea(points)),
        pathD
      }];
    })
    .sort((left, right) =>
      moleculeFillCycleSortKey(left).localeCompare(moleculeFillCycleSortKey(right)) ||
      left.ringKey.localeCompare(right.ringKey)
    );
}

/**
 * The ring whose interior polygon contains `point`, or undefined. When a point lies in more than
 * one ring (fused systems overlap near a shared bond), the smallest-area ring wins, then a stable
 * `ringKey`. Geometry-only and owned by the layout engine, so ring selection picks the same ring
 * whether the press arrives via the canvas, a DOM hint, or a test — it never depends on which SVG
 * node the browser delivered the pointer event to. Ring keys stay topology-derived via
 * `nativeMoleculeRings`.
 */
export function nativeMoleculeRingAtPoint(
  object: MoleculeObject,
  point: LayoutPoint
): NativeMoleculeRing | undefined {
  return nativeMoleculeRings(object)
    .filter((ring) => pointInPolygon(point, ring.points))
    .sort((left, right) => left.area - right.area || left.ringKey.localeCompare(right.ringKey))[0];
}

function pointInPolygon(point: LayoutPoint, polygon: readonly LayoutPoint[]): boolean {
  if (polygon.length < 3) {
    return false;
  }

  let inside = false;
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index, index += 1) {
    const current = polygon[index]!;
    const prior = polygon[previous]!;
    const crossesY = (current.y > point.y) !== (prior.y > point.y);
    if (!crossesY) {
      continue;
    }
    const xAtY = ((prior.x - current.x) * (point.y - current.y)) / (prior.y - current.y) + current.x;
    if (point.x <= xAtY) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * For every bond that lies on a ring, the atom ids of the SMALLEST ring containing it — the
 * ring whose interior a double bond's inner line should point into. Built from the same
 * chordless ring perception the aromatic fill uses, so it is consistent across the app.
 */
export function smallestRingAtomIdsByBondId(object: MoleculeRingGraph): Map<string, readonly string[]> {
  const result = new Map<string, readonly string[]>();
  for (const cycle of moleculeFillRingCycles(object)) {
    for (const bondId of cycle.bondIds) {
      const existing = result.get(bondId);
      if (!existing || cycle.atomIds.length < existing.length) {
        result.set(bondId, cycle.atomIds);
      }
    }
  }
  return result;
}

/**
 * The double-bond side ("left"/"right") whose inner line points toward the ring interior, for
 * every double bond lying on a ring. This is the canonical default for a ring double bond
 * (aromatic or otherwise): the second line sits INSIDE the ring unless the user overrides
 * `bond.display.doubleBondSide`. Non-ring double bonds are absent from the map (callers keep
 * their own default). "left" is the +normal side, matching `bondLineSegments`' offset
 * convention, so the render, the spin overlay, and the flatten commit all agree.
 *
 * This replaces a substituent-count heuristic that mistook a ring bond's *outside* for the
 * interior whenever exocyclic substituents outweighed the ring neighbours (e.g. an aromatic
 * ring carrying amide/carbonyl groups).
 */
export function ringInteriorDoubleBondSides(
  object: MoleculeRingGraph,
  rings = smallestRingAtomIdsByBondId(object)
): Map<string, DoubleBondSide> {
  const doubles = new Set(object.bonds.filter(bond => bond.order === "double").map(bond => bond.id));
  return new Map([...ringInteriorBondSides(object, rings)].filter(([id]) => doubles.has(id)));
}

/** Import normalizes offsets in five- and six-membered rings. An offset that
 * already points into an owning ring retains that placement. Ring membership is also returned
 * for recording the source of explicit positions on any ring. */
export function importedRingDoubleBondPlacements(object: MoleculeRingGraph): {
  ringBondIds: ReadonlySet<string>;
  interiorSides: ReadonlyMap<string, DoubleBondSide>;
} {
  const ringBondIds = new Set<string>();
  const interiorSides = new Map<string, DoubleBondSide>();
  const doubles = new Map(object.bonds.filter(bond => bond.order === "double").map(bond => [bond.id, bond]));
  if (!doubles.size) return { ringBondIds, interiorSides };
  const atoms = new Map(object.atoms.map(atom => [atom.id, atom]));
  const cycles = moleculeFillRingCycles(object).sort((a, b) => a.atomIds.length - b.atomIds.length);
  for (const { atomIds, bondIds } of cycles) {
    for (const id of bondIds) {
      const bond = doubles.get(id);
      if (!bond) continue;
      ringBondIds.add(id);
      if (atomIds.length !== 5 && atomIds.length !== 6) continue;
      const from = atoms.get(bond.fromAtomId), to = atoms.get(bond.toAtomId);
      if (!from || !to) continue;
      const inside = doubleBondSideTowardRingInterior(from, to, atomIds, atoms);
      if (inside && (!interiorSides.has(id) || inside === bond.display?.doubleBondSide)) {
        interiorSides.set(id, inside);
      }
    }
  }
  let adjacency: ReturnType<typeof moleculeOwningRingAdjacency> | undefined;
  for (const [id, inside] of interiorSides) {
    const bond = doubles.get(id)!;
    const side = bond.display?.doubleBondSide;
    if ((side !== "left" && side !== "right") || side === inside) continue;
    const from = atoms.get(bond.fromAtomId)!, to = atoms.get(bond.toAtomId)!;
    const result = visitMoleculeOwningRings(adjacency ??= moleculeOwningRingAdjacency(object), bond,
      ring => doubleBondSideTowardRingInterior(from, to, ring, atoms) === side);
    if (result === "matched") interiorSides.set(id, side);
    if (result === "limit") interiorSides.delete(id);
  }
  return { ringBondIds, interiorSides };
}

/** Ring singles need the same interior direction for their asymmetric bold band. */
function ringInteriorBondSides(
  object: MoleculeRingGraph,
  rings = smallestRingAtomIdsByBondId(object)
): Map<string, DoubleBondSide> {
  const result = new Map<string, DoubleBondSide>();
  if (rings.size === 0) {
    return result;
  }
  const atomById = new Map(object.atoms.map((atom) => [atom.id, atom]));
  for (const bond of object.bonds) {
    const ringAtomIds = rings.get(bond.id);
    if (!ringAtomIds) {
      continue;
    }
    const fromAtom = atomById.get(bond.fromAtomId);
    const toAtom = atomById.get(bond.toAtomId);
    if (!fromAtom || !toAtom) {
      continue;
    }
    const side = doubleBondSideTowardRingInterior(fromAtom, toAtom, ringAtomIds, atomById);
    if (side) {
      result.set(bond.id, side);
    }
  }
  return result;
}

/** Validate stored ring-double positions against the final coordinates of a redraw. */
export function reconcileRingDoubleBondSides(
  before: MoleculeObject,
  after: MoleculeObject,
  rings = smallestRingAtomIdsByBondId(after),
  options: { repairStationaryOffsets?: boolean } = {}
): MoleculeObject["bonds"] {
  if (!rings.size) return after.bonds;

  const previousAtoms = new Map(before.atoms.map(atom => [atom.id, atom]));
  const nextAtoms = new Map(after.atoms.map(atom => [atom.id, atom]));
  const previousBonds = new Map(before.bonds.map(bond => [bond.id, bond]));
  const movedAtoms = new Set(after.atoms.filter(atom => {
    const previous = previousAtoms.get(atom.id);
    if (!previous || distance(previous, atom) > 0.001) return true;
    return distance(transformPointForObject(before, previous), transformPointForObject(after, atom)) > 0.001;
  }).map(atom => atom.id));
  if (!movedAtoms.size && !options.repairStationaryOffsets) return after.bonds;

  let bonds = after.bonds;
  let adjacency: ReturnType<typeof moleculeOwningRingAdjacency> | undefined;
  after.bonds.forEach((bond, index) => {
    const side = bond.display?.doubleBondSide;
    if (bond.order !== "double" || side === undefined || side === "automatic") return;
    const source = bond.display?.doubleBondSideSource;
    // Legacy Center can be an authored choice. External Center is tied to the source depiction.
    if (side === "center" && source !== "imported") return;
    const ring = rings.get(bond.id);
    const from = nextAtoms.get(bond.fromAtomId), to = nextAtoms.get(bond.toAtomId);
    if (!ring || !from || !to) return;
    const ringMoved = ring.some(id => movedAtoms.has(id));
    let inside = doubleBondSideTowardRingInterior(from, to, ring, nextAtoms);
    if (source !== "user" && side !== "center") {
      if (inside === side) return;
      // Fused and bridged bonds can have an inward stroke on either side.
      let owningRingMoved = ringMoved;
      const result = visitMoleculeOwningRings(adjacency ??= moleculeOwningRingAdjacency(after), bond, atomIds => {
        const cycleInside = doubleBondSideTowardRingInterior(from, to, atomIds, nextAtoms);
        inside ??= cycleInside;
        owningRingMoved ||= atomIds.some(id => movedAtoms.has(id));
        return cycleInside === side;
      });
      // Repair only after exhausting the search without finding an owning ring on this side.
      if (result !== "complete") return;
      // Full Clean Up also repairs old outward offsets on stationary rings.
      if (!owningRingMoved && !options.repairStationaryOffsets) return;
    } else if (!ringMoved) {
      return;
    }
    if (!inside) return;

    let nextSide = inside;
    if (source === "user") {
      const previousBond = previousBonds.get(bond.id);
      const previousFrom = previousBond && previousAtoms.get(previousBond.fromAtomId);
      const previousTo = previousBond && previousAtoms.get(previousBond.toAtomId);
      const previousInside = previousFrom && previousTo &&
        doubleBondSideTowardRingInterior(previousFrom, previousTo, ring, previousAtoms);
      if (!previousInside) return;
      // Carry an authored offset relative to the ring even when its winding changes.
      nextSide = previousInside === inside ? side : side === "left" ? "right" : "left";
    }
    if (nextSide === side) return;
    const display = { ...bond.display, doubleBondSide: nextSide };
    if (source === "imported") delete display.doubleBondSideSource;
    if (bonds === after.bonds) bonds = [...after.bonds];
    bonds[index] = { ...bond, display };
  });
  return bonds;
}

function moleculeOwningRingAdjacency(object: MoleculeRingGraph): Map<string, MoleculeFillAdjacencyEdge[]> {
  const adjacency = moleculeRingAdjacency(object);
  const bridges = moleculeBridgeBondIds(adjacency);
  for (const [id, edges] of adjacency) {
    adjacency.set(id, edges.filter(edge => !bridges.has(edge.bondId)));
  }
  return adjacency;
}

/** Walk chordless cycles starting with the directed bond. The visitor may stop at the first
 * match. Cap the extra search at 4,096 edge and cycle-atom inspections per bond to bound work in
 * dense ring systems without imposing a ring-size cutoff on ordinary macrocycles. */
function visitMoleculeOwningRings(
  adjacency: ReadonlyMap<string, readonly MoleculeFillAdjacencyEdge[]>,
  { fromAtomId, toAtomId }: CoreMoleculeBond,
  visit: (atomIds: readonly string[]) => boolean
): "complete" | "matched" | "limit" {
  const closingNeighbors = new Set(adjacency.get(toAtomId)?.map(edge => edge.atomId));
  const path = new Set([toAtomId, fromAtomId]);
  const stack = [{ atomId: fromAtomId, edgeIndex: 0 }];
  let remaining = 4096;
  while (stack.length > 0) {
    const frame = stack[stack.length - 1]!;
    const edge = adjacency.get(frame.atomId)?.[frame.edgeIndex++];
    if (!edge) {
      stack.pop();
      path.delete(frame.atomId);
      continue;
    }
    if (--remaining < 0) return "limit";
    const next = edge.atomId;
    if (path.has(next)) continue;

    const neighbors = adjacency.get(next)!;
    remaining -= neighbors.length;
    if (remaining < 0) return "limit";
    // Only the predecessor and the starting atom may connect to this extension of the path.
    if (neighbors.some(({ atomId }) => atomId !== frame.atomId && atomId !== toAtomId && path.has(atomId))) continue;
    if (closingNeighbors.has(next)) {
      remaining -= path.size + 1;
      if (remaining < 0) return "limit";
      if (visit([...path, next])) return "matched";
      continue;
    }
    path.add(next);
    stack.push({ atomId: next, edgeIndex: 0 });
  }
  return "complete";
}

function doubleBondSideTowardRingInterior(
  fromAtom: MoleculeAtom,
  toAtom: MoleculeAtom,
  ringAtomIds: readonly string[],
  atomById: ReadonlyMap<string, MoleculeAtom>
): DoubleBondSide | undefined {
  let sumX = 0;
  let sumY = 0;
  let count = 0;
  for (const atomId of ringAtomIds) {
    const atom = atomById.get(atomId);
    if (atom) {
      sumX += atom.x;
      sumY += atom.y;
      count += 1;
    }
  }
  if (count === 0) {
    return undefined;
  }
  return offsetDoubleBondSideTowardPoint(fromAtom, toAtom, { x: sumX / count, y: sumY / count }, 1e-9);
}

/** The side whose secondary stroke faces the given point. "left" offsets toward the bond normal.
 * A positive axis tolerance includes its boundary. */
export function offsetDoubleBondSideTowardPoint(
  from: LayoutPoint, to: LayoutPoint, point: LayoutPoint, axisTolerance = 0
): "left" | "right" | undefined {
  const geometry = nativeSegmentVectorGeometry({ x1: from.x, y1: from.y, x2: to.x, y2: to.y });
  if (!geometry) return undefined;
  const { normal } = geometry;
  const dot = (point.x - (from.x + to.x) / 2) * normal.x + (point.y - (from.y + to.y) / 2) * normal.y;
  if (axisTolerance > 0 && Math.abs(dot) <= axisTolerance) return undefined;
  return dot >= 0 ? "left" : "right";
}

function moleculeFillShortestPath(
  adjacency: ReadonlyMap<string, readonly MoleculeFillAdjacencyEdge[]>,
  startAtomId: string,
  endAtomId: string,
  excludedBondId: string
): MoleculeFillRingCycle | undefined {
  const queue = [startAtomId];
  const visitedAtomIds = new Set([startAtomId]);
  const previous = new Map<string, MoleculeFillAdjacencyEdge>();

  for (let queueIndex = 0; queueIndex < queue.length; queueIndex += 1) {
    const currentAtomId = queue[queueIndex]!;
    for (const edge of adjacency.get(currentAtomId) ?? []) {
      if (edge.bondId === excludedBondId || visitedAtomIds.has(edge.atomId)) {
        continue;
      }

      visitedAtomIds.add(edge.atomId);
      previous.set(edge.atomId, { atomId: currentAtomId, bondId: edge.bondId });
      if (edge.atomId === endAtomId) {
        return moleculeFillReconstructPath(startAtomId, endAtomId, previous);
      }
      queue.push(edge.atomId);
    }
  }

  return undefined;
}

function moleculeFillReconstructPath(
  startAtomId: string,
  endAtomId: string,
  previous: ReadonlyMap<string, MoleculeFillAdjacencyEdge>
): MoleculeFillRingCycle | undefined {
  const atomIds = [endAtomId];
  const bondIds: string[] = [];
  let currentAtomId = endAtomId;

  while (currentAtomId !== startAtomId) {
    const step = previous.get(currentAtomId);
    if (!step) {
      return undefined;
    }
    bondIds.push(step.bondId);
    currentAtomId = step.atomId;
    atomIds.push(currentAtomId);
  }

  return {
    atomIds: atomIds.reverse(),
    bondIds: bondIds.reverse()
  };
}

function moleculeFillCanonicalCycle(cycle: MoleculeFillRingCycle): MoleculeFillRingCycle {
  const firstAtomId = cycle.atomIds[0];
  const forwardAtomId = cycle.atomIds[1];
  const backwardAtomId = cycle.atomIds[cycle.atomIds.length - 1];
  if (!firstAtomId || !forwardAtomId || !backwardAtomId || forwardAtomId.localeCompare(backwardAtomId) <= 0) {
    return cycle;
  }

  return {
    ...cycle,
    atomIds: [
      firstAtomId,
      ...cycle.atomIds.slice(1).reverse()
    ]
  };
}

function moleculeFillCycleIsChordless(
  cycle: MoleculeFillRingCycle,
  bondedPairs: ReadonlySet<string>
): boolean {
  const atomCount = cycle.atomIds.length;
  const cycleBondPairs = new Set<string>();
  cycle.atomIds.forEach((atomId, index) => {
    const nextAtomId = cycle.atomIds[(index + 1) % atomCount];
    if (nextAtomId) {
      cycleBondPairs.add(moleculeFillBondPairKey(atomId, nextAtomId));
    }
  });

  for (let leftIndex = 0; leftIndex < atomCount; leftIndex += 1) {
    for (let rightIndex = leftIndex + 1; rightIndex < atomCount; rightIndex += 1) {
      const isCycleNeighbor = rightIndex === leftIndex + 1 || (leftIndex === 0 && rightIndex === atomCount - 1);
      if (isCycleNeighbor) {
        continue;
      }

      const pairKey = moleculeFillBondPairKey(cycle.atomIds[leftIndex]!, cycle.atomIds[rightIndex]!);
      if (bondedPairs.has(pairKey) && !cycleBondPairs.has(pairKey)) {
        return false;
      }
    }
  }

  return true;
}

function moleculeRingPathD(
  cycle: MoleculeFillRingCycle,
  atomById: ReadonlyMap<string, MoleculeAtom>
): string | undefined {
  const atoms = cycle.atomIds.map((atomId) => atomById.get(atomId));
  if (atoms.some((atom) => !atom)) {
    return undefined;
  }
  const ringAtoms = atoms as MoleculeAtom[];
  if (ringAtoms.length < 3) {
    return undefined;
  }

  return [
    `M ${formatNumber(ringAtoms[0]!.x)} ${formatNumber(ringAtoms[0]!.y)}`,
    ...ringAtoms.slice(1).map((atom) => `L ${formatNumber(atom.x)} ${formatNumber(atom.y)}`),
    "Z"
  ].join(" ");
}

/**
 * The key a ring's style is stored under in `molecule.style.ringStyles`: the ring's bond ids,
 * sorted and "|"-joined. Exported with its inverse so a molecule merge can re-key an absorbed
 * ring's style onto the bond ids it receives in the host.
 */
export function moleculeFillCycleKey(bondIds: readonly string[]): string {
  return [...bondIds].sort().join("|");
}

export function moleculeFillCycleKeyBondIds(ringKey: string): string[] {
  return ringKey.split("|");
}

function moleculeFillCycleSortKey(cycle: MoleculeFillRingCycle): string {
  return [...cycle.atomIds].sort().join("|");
}

function polygonSignedArea(points: readonly LayoutPoint[]): number {
  if (points.length < 3) {
    return 0;
  }

  let area = 0;
  points.forEach((point, index) => {
    const next = points[(index + 1) % points.length]!;
    area += point.x * next.y - next.x * point.y;
  });
  return area / 2;
}

function polygonCentroid(points: readonly LayoutPoint[]): LayoutPoint {
  const signedArea = polygonSignedArea(points);
  if (Math.abs(signedArea) < 0.000001) {
    return {
      x: points.reduce((sum, point) => sum + point.x, 0) / Math.max(1, points.length),
      y: points.reduce((sum, point) => sum + point.y, 0) / Math.max(1, points.length)
    };
  }

  let x = 0;
  let y = 0;
  points.forEach((point, index) => {
    const next = points[(index + 1) % points.length]!;
    const cross = point.x * next.y - next.x * point.y;
    x += (point.x + next.x) * cross;
    y += (point.y + next.y) * cross;
  });

  const factor = 1 / (6 * signedArea);
  return {
    x: x * factor,
    y: y * factor
  };
}

function moleculeFillBondPairKey(firstAtomId: string, secondAtomId: string): string {
  return firstAtomId < secondAtomId ? `${firstAtomId}|${secondAtomId}` : `${secondAtomId}|${firstAtomId}`;
}

function moleculePaintAttrs(
  attribute: "fill" | "stroke",
  paint: GraphicPaint,
  id: string,
  opacity: number
): Record<string, PageSvgAttributeValue> {
  if (paint.kind === "solid") {
    return {
      [attribute]: paint.color,
      [`${attribute}-opacity`]: opacity === 1 ? undefined : opacity
    };
  }

  return {
    [attribute]: moleculePaintValue(paint, id),
    [`${attribute}-opacity`]: opacity === 1 ? undefined : opacity
  };
}

function moleculePaintValue(paint: GraphicPaint, id: string): string {
  if (paint.kind === "none") {
    return "none";
  }
  if (paint.kind === "solid") {
    return paint.color;
  }
  return `url(#${id})`;
}

function moleculePaintDefinitionFragments(
  paint: GraphicPaint,
  id: string,
  object: MoleculeObject
): PageSvgElementFragment[] {
  if (paint.kind === "linear-gradient") {
    return [
      elementFragment("defs", `${id}-defs`, {}, [
        elementFragment("linearGradient", `${id}-gradient`, {
          id,
          x1: object.x + object.width * paint.x1,
          y1: object.y + object.height * paint.y1,
          x2: object.x + object.width * paint.x2,
          y2: object.y + object.height * paint.y2,
          gradientUnits: "userSpaceOnUse"
        }, moleculeGradientStopFragments(paint.stops, id))
      ])
    ];
  }

  if (paint.kind === "radial-gradient") {
    const radius = Math.max(object.width, object.height, 1) * paint.r;
    return [
      elementFragment("defs", `${id}-defs`, {}, [
        elementFragment("radialGradient", `${id}-gradient`, {
          id,
          cx: object.x + object.width * paint.cx,
          cy: object.y + object.height * paint.cy,
          r: radius,
          fx: paint.fx === undefined ? undefined : object.x + object.width * paint.fx,
          fy: paint.fy === undefined ? undefined : object.y + object.height * paint.fy,
          gradientUnits: "userSpaceOnUse"
        }, moleculeGradientStopFragments(paint.stops, id))
      ])
    ];
  }

  return [];
}

function moleculeGradientStopFragments(
  stops: Extract<GraphicPaint, { kind: "linear-gradient" | "radial-gradient" }>["stops"],
  id: string
): PageSvgElementFragment[] {
  return [...stops]
    .sort((left, right) => left.offset - right.offset)
    .map((stop, index) =>
      elementFragment("stop", `${id}-stop-${index}`, {
        offset: `${formatNumber(clamp(stop.offset, 0, 1) * 100)}%`,
        "stop-color": stop.color,
        "stop-opacity": stop.opacity === undefined || stop.opacity === 1 ? undefined : clamp(stop.opacity, 0, 1)
      })
    );
}

function moleculeEffectSourceFragment(
  object: MoleculeObject,
  effects: readonly NativeArtEffectPlan[],
  effectFilterId: string,
  bondSegmentGroups: readonly PageMoleculeBondSegmentGroup[],
  carbonJunctionPlans: readonly NativeCarbonJunctionPlan[],
  drawingStyle: NativeDrawingStyle,
  gapsByBondKey: ReadonlyMap<string, readonly BondCrossingGap[]>,
  resolution: NativeBondOrderResolution
): PageSvgElementFragment | undefined {
  const hasFilter = effects.some((effect) => effect.kind === "shadow" || effect.kind === "glow");
  if (!hasFilter) {
    return undefined;
  }

  const children = [
    ...bondSegmentGroups.flatMap(({ bond, drawingStyle: bondDrawingStyle, segments }) =>
      segments.flatMap((segment) =>
        moleculeBondEffectSourceFragments(
          object,
          segment,
          bondDrawingStyle,
          gapsByBondKey.get(bondRefKey({ objectId: object.id, bondId: bond.id })) ?? [],
          resolution
        )
      )
    ),
    ...nativeCarbonJunctionFragments(object.id, carbonJunctionPlans, 1, true)
  ];
  if (children.length === 0) {
    return undefined;
  }

  return elementFragment("g", `molecule-effect-source-${object.id}`, {
    class: "native-molecule-effect-source",
    "data-molecule-effect-source": "true",
    filter: `url(#${effectFilterId})`,
    "pointer-events": "none"
  }, children);
}

function moleculeBondEffectSourceFragments(
  object: MoleculeObject,
  segment: PageMoleculeBondSegment,
  drawingStyle: NativeDrawingStyle,
  crossingGaps: readonly BondCrossingGap[],
  resolution: NativeBondOrderResolution
): PageSvgElementFragment[] {
  const bondStyle = nativeBondDisplayStyle(segment.bond);
  if (segment.bond.order !== "unknown" && bondStyle === "bold" && segment.segment === "primary") {
    return nativeBoldBondPolygons(object, segment, drawingStyle, crossingGaps, resolution).map((points, index) =>
      elementFragment("polygon", `molecule-effect-source-bond-${object.id}-${segment.key}-${index}`, {
        points, fill: "#000000", stroke: "none"
      }));
  }
  if (segment.bond.order !== "unknown" && bondStyle === "wavy") {
    return nativeWavyBondPaths(segment, drawingStyle, crossingGaps).map((d, index) =>
      elementFragment("path", `molecule-effect-source-bond-${object.id}-${segment.key}-${index}`, {
        d, fill: "none", stroke: "#000000", "stroke-width": nativeBondStrokeWidth(segment.bond, drawingStyle),
        "stroke-linecap": drawingStyle.bondLineCap
      })
    );
  }
  if (segment.bond.order !== "unknown" && bondStyle === "wedge" && segment.segment === "primary") {
    const segmentLength = Math.hypot(segment.x2 - segment.x1, segment.y2 - segment.y1);
    return splitSegmentByCrossingGaps(segment, crossingGaps).map((visibleSegment, index) =>
      elementFragment("polygon", `molecule-effect-source-bond-${object.id}-${segment.key}-${index}`, {
        points: nativeWedgePolygonPoints(visibleSegment, drawingStyle, object, segment.bond, segmentLength, resolution),
        fill: "#000000",
        stroke: "none"
      })
    );
  }

  if (segment.bond.order !== "unknown" && bondStyle === "hashed" && segment.segment === "primary") {
    const hashedWedge = nativeHashedWedgePlan(segment, drawingStyle, object, segment.bond, crossingGaps, resolution);
    const hashes = hashedWedge.hashes.flatMap((hash, index) =>
      splitSegmentByCrossingGaps(hash, crossingGaps).map((visibleHash, visibleIndex) =>
        elementFragment("line", `molecule-effect-source-bond-hash-${object.id}-${segment.key}-${index}-${visibleIndex}`, {
          x1: visibleHash.x1,
          y1: visibleHash.y1,
          x2: visibleHash.x2,
          y2: visibleHash.y2,
          stroke: "#000000",
          "stroke-width": hashedWedge.strokeWidth,
          "stroke-linecap": "butt"
        })
      )
    );
    return hashedWedge.terminalJoin
      ? [
          ...hashes,
          elementFragment("polygon", `molecule-effect-source-bond-hash-${object.id}-${segment.key}-terminal`, {
            points: hashedWedge.terminalJoin.points,
            fill: "#000000",
            stroke: "none"
          })
        ]
      : hashes;
  }

  return splitSegmentByCrossingGaps(segment, crossingGaps).map((visibleSegment, index) =>
    elementFragment("line", `molecule-effect-source-bond-${object.id}-${segment.key}-${index}`, {
      x1: visibleSegment.x1,
      y1: visibleSegment.y1,
      x2: visibleSegment.x2,
      y2: visibleSegment.y2,
      stroke: "#000000",
      "stroke-width": nativeBondSegmentStrokeWidth(segment, drawingStyle),
      ...nativeBondStrokePattern(segment.bond, drawingStyle, segment, visibleSegment)
    })
  );
}

type SketchBondLine = Pick<PageBondLineSegment, "x1" | "y1" | "x2" | "y2">;

interface MoleculeSketchPathPart {
  d: string;
  tick?: MoleculeSketchTick;
}

function moleculeEffectSketchBasePathD(
  object: MoleculeObject,
  bondSegmentGroups: readonly PageMoleculeBondSegmentGroup[],
  gapsByBondKey: ReadonlyMap<string, readonly BondCrossingGap[]>,
  resolution: NativeBondOrderResolution
): { basePathD: string; lineOverrides: NativeArtSketchLineOverrides;
  paintPaths: (paths: NativeArtSketchPathPlan[]) => NativeArtSketchPathPlan[] } | undefined {
  const effectColor = visualEffectsForStyle(object.style).find(effect => effect.kind === "sketch")?.color;
  const sketchColor = typeof effectColor === "string" && effectColor.trim() ? effectColor.trim() : undefined;
  // Presets store black bonds, but their default Sketch ink has always been #111111.
  // Keep that appearance while honouring custom molecule, effect and per-bond colours.
  const sketchBondColor = (color: string) => color === ChemDraftSyntheticStylePreset.drawing.bondColor ? "#111111" : color;
  const fallbackColor = sketchColor ?? sketchBondColor(nativeDrawingStyleFromObjectStyle(object.style).bondColor);
  const bondPathParts = bondSegmentGroups.flatMap(({ bond, drawingStyle, segments }) =>
    segments.flatMap((segment) =>
      moleculeBondSketchPathParts(
        object,
        segment,
        drawingStyle,
        gapsByBondKey.get(bondRefKey({ objectId: object.id, bondId: bond.id })) ?? [],
        resolution
      ).map(part => ({ ...part, color: depthCuedBondColor(
        styleColorMapValue(object.style.bondColors, bond.id) ?? sketchColor ?? sketchBondColor(drawingStyle.bondColor),
        bond.display?.depthWeight
      ) }))
    )
  );
  const basePathD = bondPathParts.map((part) => part.d).join(" ");
  if (!basePathD) return undefined;
  return {
    basePathD,
    paintPaths: (paths) => {
      // The first path contains the ordinary rough edges (two M/Bezier strokes per edge).
      // Tick overrides follow it, already coloured below. Keep uniform paths intact.
      const colors = bondPathParts.filter(part => !part.tick)
        .flatMap(part => Array<string>(part.d.match(/[LCZ]/g)?.length ?? 0).fill(part.color));
      if (!colors.length || !paths.length) return paths;
      const [path, ...ticks] = paths;
      if (colors.every(color => color === colors[0])) return [{ ...path!, stroke: colors[0]! }, ...ticks];
      const strokes = path!.d.match(/M[^M]*/g) ?? [];
      if (strokes.length !== colors.length * 2) {
        return [{ ...path!, stroke: fallbackColor }, ...ticks];
      }
      return [...colors.map((color, index) => ({ ...path!,
        d: strokes.slice(index * 2, index * 2 + 2).join("").trim(), stroke: color })), ...ticks];
    },
    lineOverrides: (parameters) => {
      const overrides = new Map<number, NativeArtSketchPathPlan | null>();
      let lineIndex = 0;
      for (const part of bondPathParts) {
        const edges = part.d.match(/[LCZ]/g)?.length ?? 0;
        if (part.tick) {
          overrides.set(lineIndex, parameters.roughness === 0
            ? { d: part.d, stroke: part.color, strokeWidth: parameters.strokeWidth }
            : moleculeSketchTickPath(part.tick, { ...parameters, color: part.color }));
          // A joined terminal hash was a polygon outline; replace it with ONE ink mark too.
          for (let edge = 1; edge < edges; edge++) overrides.set(lineIndex + edge, null);
        }
        lineIndex += edges;
      }
      return overrides;
    }
  };
}

/**
 * Sketch path pieces for one bond segment, tracing what the normal renderer draws: each hash of a
 * hashed bond, each dash of a dashed bond, the outline of a wedge or bold band. Other styles use their centre
 * line. The geometry comes from the same helpers `nativeBondSegmentFragments` uses.
 */
function moleculeBondSketchPathParts(
  object: MoleculeObject,
  segment: PageMoleculeBondSegment,
  drawingStyle: NativeDrawingStyle,
  crossingGaps: readonly BondCrossingGap[],
  resolution: NativeBondOrderResolution
): MoleculeSketchPathPart[] {
  // Keep the unknown-order dots explicit: a sketch centreline would hide their meaning.
  if (segment.bond.order === "unknown") return [];
  const bondStyle = nativeBondDisplayStyle(segment.bond);
  if (bondStyle === "bold" && segment.segment === "primary") {
    return nativeBoldBondPolygons(object, segment, drawingStyle, crossingGaps, resolution)
      .map(points => ({ d: polygonPathD(points) }));
  }
  if (bondStyle === "wavy") {
    return nativeWavyBondPaths(segment, drawingStyle, crossingGaps).map((d) => ({ d }));
  }
  if (bondStyle === "wedge" && segment.segment === "primary") {
    const segmentLength = Math.hypot(segment.x2 - segment.x1, segment.y2 - segment.y1);
    return splitSegmentByCrossingGaps(segment, crossingGaps).map((visibleSegment) =>
      ({ d: polygonPathD(nativeWedgePolygonPoints(visibleSegment, drawingStyle, object, segment.bond, segmentLength, resolution)) })
    );
  }

  if (bondStyle === "hashed" && segment.segment === "primary") {
    const hashedWedge = nativeHashedWedgePlan(segment, drawingStyle, object, segment.bond, crossingGaps, resolution);
    const axisGeometry = nativeSegmentVectorGeometry(segment);
    if (!axisGeometry) return [];
    const hashes = [...hashedWedge.hashes];
    if (hashedWedge.terminalJoin) {
      const halfWidth = nativeWedgeWidth(drawingStyle, nativeStereoBondProfileLength(axisGeometry.length, object, segment.bond)) / 2;
      hashes.push({
        x1: segment.x2 + axisGeometry.normal.x * halfWidth,
        y1: segment.y2 + axisGeometry.normal.y * halfWidth,
        x2: segment.x2 - axisGeometry.normal.x * halfWidth,
        y2: segment.y2 - axisGeometry.normal.y * halfWidth
      });
    }
    return moleculeSketchTickParts(hashes, segment, drawingStyle, segment.key, true).flatMap((part, index) => {
      if (hashedWedge.terminalJoin && index === hashes.length - 1) {
        return [{ ...part, d: polygonPathD(hashedWedge.terminalJoin.points) }];
      }
      return splitSegmentByCrossingGaps(hashes[index]!, crossingGaps).map((visibleHash, piece) => ({
        d: linePathD(visibleHash),
        tick: { ...part.tick!, source: visibleHash, identity: `${part.tick!.identity}:${piece}`,
          // Do not lengthen a fragment into a deliberately knocked-out crossing.
          lengthVariation: visibleHash === hashes[index] ? part.tick!.lengthVariation : 0 }
      }));
    });
  }

  return splitSegmentByCrossingGaps(segment, crossingGaps).flatMap((visibleSegment, piece) =>
    nativeBondLineDashed(segment.bond, segment.segment)
      ? moleculeSketchTickParts(nativeDashedBondDashes(visibleSegment, segment, drawingStyle), visibleSegment, drawingStyle, `${segment.key}:${piece}`, false)
      : [{ d: linePathD(visibleSegment) }]
  );
}

function moleculeSketchTickParts(
  ticks: readonly SketchBondLine[],
  axis: SketchBondLine,
  drawingStyle: NativeDrawingStyle,
  identity: string,
  hashed: boolean
): MoleculeSketchPathPart[] {
  const geometry = nativeSegmentVectorGeometry(axis);
  if (!geometry) return [];
  const centers = ticks.map((tick) =>
    ((tick.x1 + tick.x2) / 2 - axis.x1) * geometry.unit.x +
    ((tick.y1 + tick.y2) / 2 - axis.y1) * geometry.unit.y
  );
  const lengths = ticks.map((tick) => Math.hypot(tick.x2 - tick.x1, tick.y2 - tick.y1));
  return ticks.map((source, index) => {
    const center = centers[index]!;
    const spacing = Math.min(
      index > 0 ? center - centers[index - 1]! : Infinity,
      index + 1 < ticks.length ? centers[index + 1]! - center : Infinity,
      geometry.length
    );
    // Separate convex hulls, not merely endpoints: even thick/bowed strokes keep white gaps.
    const reserve = Math.min(spacing * 0.18, Math.max(0.35, drawingStyle.bondStrokeWidthPx * 0.3));
    const cellStart = index > 0 ? (centers[index - 1]! + center) / 2 + reserve : 0;
    const cellEnd = index + 1 < ticks.length ? (centers[index + 1]! + center) / 2 - reserve : geometry.length;
    const lengthVariation = lengths[index]! * 0.25;
    return { d: linePathD(source), tick: {
      source, axis, cellStart, cellEnd, lengthVariation, identity: `${identity}:${index}`, hashed,
      widening: hashed ? { lengths, index, identity } : undefined
    } };
  });
}

/** Closed path for an SVG `points` list ("x,y x,y ..."). */
function polygonPathD(points: string): string {
  return `M ${points.trim().split(/\s+/).map((point) => point.replace(",", " ")).join(" L ")} Z`;
}

function linePathD(segment: Pick<PageBondLineSegment, "x1" | "y1" | "x2" | "y2">): string {
  return `M ${formatNumber(segment.x1)} ${formatNumber(segment.y1)} L ${formatNumber(segment.x2)} ${formatNumber(segment.y2)}`;
}

function nativeCarbonJunctionPlans(
  object: MoleculeObject,
  labeledAtomIds: ReadonlySet<string>,
  drawingStyle: NativeDrawingStyle,
  bondSegmentGroups: readonly PageMoleculeBondSegmentGroup[],
  gapsByBondKey: ReadonlyMap<string, readonly BondCrossingGap[]>,
  resolution: NativeBondOrderResolution
): NativeCarbonJunctionPlan[] {
  // Use the actual ink, including centered-double offsets and crossing cuts. A bold
  // band can sit entirely to one side of the carbon when double spacing is wide.
  const boldPolygonsByBondId = new Map(bondSegmentGroups.flatMap(group => {
    if (group.bond.order === "unknown" || nativeBondDisplayStyle(group.bond) !== "bold") return [];
    const primary = group.segments.find(segment => segment.segment === "primary");
    const polygons = primary ? nativeBoldBondPolygons(object, primary, group.drawingStyle,
      gapsByBondKey.get(bondRefKey({ objectId: object.id, bondId: group.bond.id })) ?? [], resolution) : [];
    return [[group.bond.id, polygons.map(points => points.split(/\s+/).map(point => {
      const [x, y] = point.split(",").map(Number);
      return { x: x!, y: y! };
    }))] as const];
  }));
  const segmentsByBondId = new Map(bondSegmentGroups.map(group => [group.bond.id, group]));
  const incidentIndex = bondEndsFastPathEnabled() ? incidentBondsByAtomId(object.bonds) : undefined;
  return object.atoms.flatMap((atom) => {
    if (
      nativeElementFromAtomLabel(atom.element) !== "C" ||
      labeledAtomIds.has(atom.id)
    ) {
      return [];
    }

    const incidentBonds = incidentIndex ? incidentIndex.get(atom.id) ?? [] : object.bonds.filter((bond) =>
      bond.fromAtomId === atom.id || bond.toAtomId === atom.id
    );
    const continuousBonds = incidentBonds.filter((bond) => {
      const bondStyle = nativeBondDisplayStyle(bond);
      return bondStyle !== "dashed" && bondStyle !== "hashed";
    });
    // Where a band covers the carbon, a circle would protrude past its clean miter.
    // Else keep the ordinary-width ink joining the other incident strokes.
    if (continuousBonds.some(bond => boldPolygonsByBondId.get(bond.id)?.some(polygon =>
      pointInPolygon(atom, polygon) || polygon.some((point, index) =>
        distanceToSegment(atom, point, polygon[(index + 1) % polygon.length]!) <= 0.001)))) return [];
    if (continuousBonds.length < 2) {
      return [];
    }

    const incidentStyles = continuousBonds.map((bond) => {
      const bondDrawingStyle = nativeMoleculeBondDrawingStyle(object, bond.id, drawingStyle);
      return {
        bond,
        drawingStyle: bondDrawingStyle,
        strokeWidth: boldPolygonsByBondId.has(bond.id)
          ? depthCuedBondStrokeWidth(bondDrawingStyle.bondStrokeWidthPx, bond.display?.depthWeight)
          : nativeBondStrokeWidth(bond, bondDrawingStyle)
      };
    });
    const topmost = incidentStyles[incidentStyles.length - 1]!;
    const maximumStrokeWidth = Math.max(...incidentStyles.map(({ strokeWidth }) => strokeWidth));
    const join = carbonJunctionJoin(atom, continuousBonds, segmentsByBondId);

    return [{
      atomId: atom.id,
      x: atom.x,
      y: atom.y,
      ...(join?.pieces ? { pieces: join.pieces } : {}),
      // SVG paints every bond as an independent flat-ended stroke. A small overlap at the
      // unlabeled carbon center removes the antialiasing slit without changing any exposed bond
      // terminal. The extra fraction of a pixel keeps the overlap solid at high canvas zoom.
      // Round-capped lines already meet in a round join, so their disc is exactly their own (#655 b r18).
      radius: join?.radius ?? maximumStrokeWidth / 2 + Math.max(0.15, maximumStrokeWidth * 0.08),
      // Junctions paint after the bond layers, so use the same color as the last incident bond in
      // the molecule's paint order. Ordinary structures therefore become one continuous black
      // network, while intentional per-bond color/depth styling retains deterministic stacking.
      fill: nativeMoleculeBondColor(object, topmost.bond, topmost.drawingStyle)
    }];
  });
}

const incidentBondIndices = new WeakMap<readonly CoreMoleculeBond[], ReadonlyMap<string, readonly CoreMoleculeBond[]>>();

/**
 * By atom id, the bonds that start or end at it, in the list's order, each once: what filtering the whole list
 * for one atom returns, built once per bond list rather than once per atom.
 */
function incidentBondsByAtomId(bonds: readonly CoreMoleculeBond[]): ReadonlyMap<string, readonly CoreMoleculeBond[]> {
  let index = incidentBondIndices.get(bonds);
  if (!index) {
    const byAtomId = new Map<string, CoreMoleculeBond[]>();
    const add = (atomId: string, bond: CoreMoleculeBond) => {
      const list = byAtomId.get(atomId);
      if (list) list.push(bond); else byAtomId.set(atomId, [bond]);
    };
    for (const bond of bonds) {
      add(bond.fromAtomId, bond);
      if (bond.toAtomId !== bond.fromAtomId) add(bond.toAtomId, bond);
    }
    incidentBondIndices.set(bonds, index = byAtomId);
  }
  return index;
}

/**
 * The clean join at an unlabelled carbon where two or more bonds meet as plain stroked lines (#655 b r17, r18), by the
 * lines' cap (`NativeDrawingStyle.bondLineCap`):
 *
 * - Butt and square caps: a miter join. At a ring corner or chain bend (two lines of one width) one pentagon, from
 *   each line's axis half a width in, out to its outer edge and along it to their miter. At a branch point of lines
 *   of one width with no gap of a half turn, the polygon through their corners at the atom. Otherwise each line
 *   contributes the rectangle of its first half-width (never past its far end), its own ink, so the join overlaps
 *   every line and covers the seams between their ends; and across each gap
 *   between neighbouring lines wider than a half turn, where their ends leave a notch, the quadrilateral from the atom
 *   to the two outer corners and the miter point where their outer edges meet (where unequal widths, Spin 3D depth
 *   weights, put that point ahead of one line's end, on its edge, the triangle to it and the other line's corner);
 *   where the lines meet at under 30 degrees, or that point stands past a line's first half-width or farther behind
 *   than a 30-degree miter (unequal lines nearly straight), the triangle to the two corners: a bevel. A square
 *   cap's own ink already covers what a miter adds at a wide bend.
 * - Round caps (every line): a disc of exactly half the widest line's width, the round join their caps already make,
 *   so nothing stands past their round outline (through r17 the disc was 8% larger). Next to a round-capped line among
 *   others, a notch is bevelled.
 *
 * Every piece lies inside the lines' outline joined that way, at any widths: through r17 the convex hull of all
 * their corners could reach across the empty inner side where the widths differed.
 *
 * Undefined, for the disc as before r17, where any bond meeting here is not a plain line ending at the atom: a wedge,
 * hashed, wavy or bold bond, a dotted bond of unknown order (its round dots keep their old end), or a line moved off
 * the atom by a centred double bond's join.
 */
function carbonJunctionJoin(
  atom: LayoutPoint,
  bonds: readonly CoreMoleculeBond[],
  groups: ReadonlyMap<string, PageMoleculeBondSegmentGroup>
): { pieces?: LayoutPoint[][]; radius?: number } | undefined {
  const arms: { unit: LayoutPoint; half: number; reach: number; angle: number; round: boolean }[] = [];
  for (const bond of bonds) {
    if (bond.order === "unknown") return undefined;
    const style = nativeBondDisplayStyle(bond);
    if (style === "bold" || style === "wedge" || style === "wavy" || style === "hashed") return undefined;
    if (bond.stereo === "either") return undefined;
    const group = groups.get(bond.id);
    if (!group) return undefined;
    let found = false;
    for (const segment of group.segments) {
      const atStart = Math.hypot(segment.x1 - atom.x, segment.y1 - atom.y) <= 1e-6;
      const atEnd = Math.hypot(segment.x2 - atom.x, segment.y2 - atom.y) <= 1e-6;
      if (atStart === atEnd) continue;
      const far = atStart ? { x: segment.x2, y: segment.y2 } : { x: segment.x1, y: segment.y1 };
      const length = Math.hypot(far.x - atom.x, far.y - atom.y);
      if (!(length > 0)) continue;
      const unit = { x: (far.x - atom.x) / length, y: (far.y - atom.y) / length };
      const half = nativeBondSegmentStrokeWidth(segment, group.drawingStyle) / 2;
      arms.push({ unit, half, reach: Math.min(half, length), angle: Math.atan2(unit.y, unit.x), round: group.drawingStyle.bondLineCap === "round" });
      found = true;
    }
    if (!found) return undefined;
  }
  if (arms.length < 2) return undefined;
  if (arms.every((arm) => arm.round)) return { radius: Math.max(...arms.map((arm) => arm.half)) };
  arms.sort((left, right) => left.angle - right.angle);
  const at = (unit: LayoutPoint, along: number, across: number) =>
    ({ x: atom.x + unit.x * along - unit.y * across, y: atom.y + unit.y * along + unit.x * across });
  const minimumMiterAngle = (30 * Math.PI) / 180;
  // The common case, a ring corner or chain bend: two lines of one width, each at least half a width long, meeting
  // at 30 degrees or more. One pentagon then does: from each line's axis half a width in, out across it to its outer
  // edge, and along that edge to the miter. Its inner side, the chord between the two axis points, lies inside the
  // lines, and each line's inner corner at the atom lies inside the other line, so the seams are covered.
  if (arms.length === 2 && !arms.some((arm) => arm.round) && Math.abs(arms[0]!.half - arms[1]!.half) < 1e-9 &&
    arms.every((arm) => arm.reach === arm.half)) {
    const [one, other] = arms as [typeof arms[number], typeof arms[number]];
    const turn = other.angle - one.angle;
    // Name them so the outer side, wider than a half turn, runs from `first` to `second`.
    const [first, second] = turn > Math.PI ? [one, other] : [other, one];
    const bend = Math.min(turn, 2 * Math.PI - turn);
    if (bend >= minimumMiterAngle && bend < Math.PI - 1e-9) {
      const half = first.half;
      // The miter lies on the outer bisector, half a width over the sine of half the bend from the atom.
      const bisector = { x: -(first.unit.x + second.unit.x), y: -(first.unit.y + second.unit.y) };
      const scale = half / Math.sin(bend / 2) / Math.hypot(bisector.x, bisector.y);
      const miter = { x: atom.x + bisector.x * scale, y: atom.y + bisector.y * scale };
      return { pieces: [orientedPolygon([
        at(first.unit, half, 0), at(first.unit, half, half), miter, at(second.unit, half, -half), at(second.unit, half, 0)
      ])] };
    }
  }
  // A branch point whose lines, of one width, leave no gap of a half turn or more: they leave no notch, and the
  // polygon through their corners at the atom covers every seam (each line's end is a chord of it through the atom)
  // and lies inside the lines (each side runs between neighbouring lines' corners, inside the nearer line).
  if (arms.length >= 3 && arms.every((arm) => Math.abs(arm.half - arms[0]!.half) < 1e-9) &&
    arms.every((arm, index) => {
      const next = arms[(index + 1) % arms.length]!;
      const gap = next.angle - arm.angle;
      return (gap <= 0 ? gap + 2 * Math.PI : gap) < Math.PI - 1e-9;
    })) {
    const corners = arms.flatMap(({ unit, half }) => [at(unit, 0, -half), at(unit, 0, half)]);
    corners.sort((left, right) => Math.atan2(left.y - atom.y, left.x - atom.x) - Math.atan2(right.y - atom.y, right.x - atom.x));
    // Lines at right angles share corners: each is taken once.
    const distinct = corners.filter((corner, index) => {
      const previous = corners[(index + corners.length - 1) % corners.length]!;
      return Math.hypot(corner.x - previous.x, corner.y - previous.y) > 1e-9;
    });
    return { pieces: [orientedPolygon(distinct)] };
  }
  // Each line's own first stretch.
  const pieces: LayoutPoint[][] = arms.map(({ unit, half, reach }) =>
    [at(unit, 0, -half), at(unit, reach, -half), at(unit, reach, half), at(unit, 0, half)]);
  arms.forEach((first, index) => {
    const second = arms[(index + 1) % arms.length]!;
    let gap = second.angle - first.angle;
    if (gap <= 0) gap += 2 * Math.PI;
    if (gap <= Math.PI + 1e-9) return;
    // Across the gap: the first line's outer corner on its turning side, the second's on the other.
    const firstCorner = at(first.unit, 0, first.half);
    const secondCorner = at(second.unit, 0, -second.half);
    const centre = { x: atom.x, y: atom.y };
    const point = 2 * Math.PI - gap >= minimumMiterAngle && !first.round && !second.round ? infiniteLineIntersection(
      firstCorner, { x: firstCorner.x + first.unit.x, y: firstCorner.y + first.unit.y },
      secondCorner, { x: secondCorner.x + second.unit.x, y: secondCorner.y + second.unit.y }
    ) : null;
    const firstAlong = point ? (point.x - firstCorner.x) * first.unit.x + (point.y - firstCorner.y) * first.unit.y : 0;
    const secondAlong = point ? (point.x - secondCorner.x) * second.unit.x + (point.y - secondCorner.y) * second.unit.y : 0;
    // Unequal lines meeting nearly straight have nearly parallel outer edges meeting far off the page. The miter is
    // kept only within each line's first half-width ahead of its end and, behind, no farther than one at 30 degrees;
    // otherwise the bevel, which shrinks to nothing as the lines come straight, so nothing jumps there.
    if (!point || firstAlong > first.reach + 1e-9 || secondAlong > second.reach + 1e-9 ||
      Math.hypot(point.x - atom.x, point.y - atom.y) >
        Math.max(first.half, second.half) / Math.sin(minimumMiterAngle / 2) * (1 + 1e-9)) {
      pieces.push([centre, firstCorner, secondCorner]);
      return;
    }
    // Where the outer edges meet: behind both lines' ends at equal widths. At unequal widths it may lie ahead of one
    // line's end, on that line's own edge, the other's outer corner standing past it: the notch is then the triangle
    // to that point and the other's corner, the rest of it already that line's ink.
    if (firstAlong <= 1e-9 && secondAlong <= 1e-9) pieces.push([centre, firstCorner, point, secondCorner]);
    else if (firstAlong <= 1e-9) pieces.push([centre, firstCorner, point]);
    else if (secondAlong <= 1e-9) pieces.push([centre, point, secondCorner]);
    else pieces.push([centre, firstCorner, secondCorner]);
  });
  // One winding, so the pieces fill as their union.
  return { pieces: pieces.map(orientedPolygon) };
}

/** A polygon wound one way (positive signed area, `polygonSignedArea`), so polygons drawn in one path fill as their union. */
function orientedPolygon(points: LayoutPoint[]): LayoutPoint[] {
  return polygonSignedArea(points) < 0 ? points.reverse() : points;
}

function nativeCarbonJunctionFragments(
  objectId: string,
  plans: readonly NativeCarbonJunctionPlan[],
  moleculeStrokeOpacity: number,
  effectSource = false
): PageSvgElementFragment[] {
  return plans.map((plan) =>
    elementFragment(
      plan.pieces ? "path" : "circle",
      `${effectSource ? "molecule-effect-source-" : ""}carbon-junction-${objectId}-${plan.atomId}`,
      {
        class: effectSource
          ? "native-carbon-junction-effect-source"
          : "native-carbon-junction",
        "data-atom-id": plan.atomId,
        ...(plan.pieces
          ? { d: plan.pieces.map((piece) => `M ${piece.map((point) => `${formatNumber(point.x)} ${formatNumber(point.y)}`).join(" L ")} Z`).join(" ") }
          : { cx: plan.x, cy: plan.y, r: formatNumber(plan.radius) }),
        fill: effectSource ? "#000000" : plan.fill,
        "fill-opacity": moleculeStrokeOpacity === 1 ? undefined : moleculeStrokeOpacity,
        stroke: "none",
        "pointer-events": "none"
      }
    )
  );
}

function nativeBondHoverDecoratorFragments(
  segment: PageMoleculeBondSegment,
  crossingGaps: readonly BondCrossingGap[] = []
): PageSvgElementFragment[] {
  return splitSegmentByCrossingGaps(segment, crossingGaps).map((visibleSegment, index) =>
    elementFragment("line", `bond-hover-${segment.bond.id}-${segment.key}-${index}`, {
      class: "native-bond-hover-decorator",
      "data-bond-id": segment.bond.id,
      "data-bond-segment": segment.segment,
      x1: visibleSegment.x1,
      y1: visibleSegment.y1,
      x2: visibleSegment.x2,
      y2: visibleSegment.y2
    })
  );
}

function nativeBondSegmentFragments(
  object: MoleculeObject,
  segment: PageMoleculeBondSegment,
  drawingStyle: NativeDrawingStyle,
  moleculeStrokeOpacity: number,
  crossingGaps: readonly BondCrossingGap[],
  resolution: NativeBondOrderResolution
): PageSvgElementFragment[] {
  const bondStyle = nativeBondDisplayStyle(segment.bond);
  const className = [
    "native-bond-line",
    `native-bond-${segment.bond.order}`,
    bondStyle ? `native-bond-style-${bondStyle}` : ""
  ].filter(Boolean).join(" ");
  const commonAttrs = {
    class: className,
    "data-bond-id": segment.bond.id,
    "data-bond-order": segment.bond.order,
    ...(segment.bond.stereo === "either" ? { "data-bond-stereo": "either" } : {}),
    "data-bond-segment": segment.segment,
    "data-bond-style": bondStyle,
    "data-double-bond-side": segment.doubleBondSide
  };
  const stroke = nativeMoleculeBondColor(object, segment.bond, drawingStyle);

  if (segment.bond.order !== "unknown" && bondStyle === "bold" && segment.segment === "primary") {
    return nativeBoldBondPolygons(object, segment, drawingStyle, crossingGaps, resolution).map((points, index) =>
      elementFragment("polygon", `bond-${object.id}-${segment.key}-${index}`, {
        ...commonAttrs, points, fill: stroke, stroke: "none",
        "fill-opacity": moleculeStrokeOpacity === 1 ? undefined : moleculeStrokeOpacity
      }));
  }

  if (segment.bond.order !== "unknown" && bondStyle === "wavy") {
    return nativeWavyBondPaths(segment, drawingStyle, crossingGaps).map((d, index) =>
      elementFragment("path", `bond-${object.id}-${segment.key}-${index}`, {
        ...commonAttrs, d, fill: "none", stroke,
        "stroke-opacity": moleculeStrokeOpacity === 1 ? undefined : moleculeStrokeOpacity,
        "stroke-width": nativeBondStrokeWidth(segment.bond, drawingStyle),
        "stroke-linecap": drawingStyle.bondLineCap
      })
    );
  }

  if (segment.bond.order !== "unknown" && bondStyle === "wedge" && segment.segment === "primary") {
    const segmentLength = Math.hypot(segment.x2 - segment.x1, segment.y2 - segment.y1);
    return splitSegmentByCrossingGaps(segment, crossingGaps).map((visibleSegment, index) =>
      elementFragment("polygon", `bond-${object.id}-${segment.key}-${index}`, {
        ...commonAttrs,
        points: nativeWedgePolygonPoints(visibleSegment, drawingStyle, object, segment.bond, segmentLength, resolution),
        fill: stroke,
        "fill-opacity": moleculeStrokeOpacity === 1 ? undefined : moleculeStrokeOpacity,
        stroke: "none"
      })
    );
  }

  if (segment.bond.order !== "unknown" && bondStyle === "hashed" && segment.segment === "primary") {
    const hashedWedge = nativeHashedWedgePlan(segment, drawingStyle, object, segment.bond, crossingGaps, resolution);
    return [
      elementFragment("g", `bond-${object.id}-${segment.key}`, commonAttrs, [
        ...hashedWedge.hashes.flatMap((hash, index) =>
          splitSegmentByCrossingGaps(hash, crossingGaps).map((visibleHash, visibleIndex) =>
          elementFragment("line", `bond-hash-${object.id}-${segment.key}-${index}-${visibleIndex}`, {
            class: "native-bond-hash",
            "data-bond-hash-index": index,
            x1: visibleHash.x1,
            y1: visibleHash.y1,
            x2: visibleHash.x2,
            y2: visibleHash.y2,
            stroke,
            "stroke-opacity": moleculeStrokeOpacity === 1 ? undefined : moleculeStrokeOpacity,
            "stroke-width": hashedWedge.strokeWidth,
            "stroke-linecap": "butt"
          })
        )
        ),
        ...(hashedWedge.terminalJoin
          ? [
              elementFragment("polygon", `bond-hash-${object.id}-${segment.key}-terminal`, {
                class: "native-bond-hash",
                "data-bond-hash-index": hashedWedge.terminalJoin.index,
                points: hashedWedge.terminalJoin.points,
                fill: stroke,
                "fill-opacity": moleculeStrokeOpacity === 1 ? undefined : moleculeStrokeOpacity,
                stroke: "none"
              })
            ]
          : [])
      ])
    ];
  }

  return splitSegmentByCrossingGaps(segment, crossingGaps).map((visibleSegment, index) =>
    elementFragment("line", `bond-${object.id}-${segment.key}-${index}`, {
      ...commonAttrs,
      x1: visibleSegment.x1,
      y1: visibleSegment.y1,
      x2: visibleSegment.x2,
      y2: visibleSegment.y2,
      stroke,
      "stroke-opacity": moleculeStrokeOpacity === 1 ? undefined : moleculeStrokeOpacity,
      "stroke-width": nativeBondSegmentStrokeWidth(segment, drawingStyle),
      ...nativeBondStrokePattern(segment.bond, drawingStyle, segment, visibleSegment)
    })
  );
}

function moleculeStructureIndicatorFragments(
  object: MoleculeObject,
  drawingStyle: NativeDrawingStyle,
  moleculeStrokeOpacity: number
): PageSvgElementFragment[] {
  const atomById = new Map(object.atoms.map((atom) => [atom.id, atom]));
  const stereoAtomIds = nativeStereoAtomIndicatorIds(object);
  const fragments: PageSvgElementFragment[] = [];

  object.atoms.forEach((atom, index) => {
    const atomIndicatorStyle = nativeMoleculeAtomIndicatorStyle(object, atom.id, drawingStyle);
    if (atomIndicatorStyle.atomIndicatorShowAtomNumbers) {
      fragments.push(atomIndicatorTextFragment({
        objectId: object.id,
        atom,
        kind: "number",
        label: String(index + 1),
        offset: { x: 8, y: -8 },
        fill: "#52616b",
        moleculeStrokeOpacity
      }));
    }
  });

  for (const atomId of nativeAtomQueryIndicatorIds(object)) {
    const atom = atomById.get(atomId);
    if (!atom) {
      continue;
    }
    const atomIndicatorStyle = nativeMoleculeAtomIndicatorStyle(object, atom.id, drawingStyle);
    if (atomIndicatorStyle.atomIndicatorShowQuery) {
      fragments.push(atomIndicatorTextFragment({
        objectId: object.id,
        atom,
        kind: "query",
        label: "?",
        offset: { x: 8, y: 8 },
        fill: "#7b4dcc",
        moleculeStrokeOpacity
      }));
    }
  }

  for (const atomId of stereoAtomIds) {
    const atom = atomById.get(atomId);
    if (!atom) {
      continue;
    }
    const atomIndicatorStyle = nativeMoleculeAtomIndicatorStyle(object, atom.id, drawingStyle);
    if (atomIndicatorStyle.atomIndicatorShowStereochemistry) {
      fragments.push(atomIndicatorTextFragment({
        objectId: object.id,
        atom,
        kind: "stereochemistry",
        label: "@",
        offset: { x: -8, y: -8 },
        fill: "#1f5fbf",
        moleculeStrokeOpacity
      }));
    }
  }

  for (const { atomId, label } of nativeEnhancedStereoAtomIndicators(object)) {
    const atom = atomById.get(atomId);
    if (!atom) {
      continue;
    }
    const atomIndicatorStyle = nativeMoleculeAtomIndicatorStyle(object, atom.id, drawingStyle);
    if (atomIndicatorStyle.atomIndicatorShowEnhancedStereochemistry) {
      fragments.push(atomIndicatorTextFragment({
        objectId: object.id,
        atom,
        kind: "enhanced-stereochemistry",
        label,
        offset: { x: 0, y: 10 },
        fill: "#8a5a00",
        moleculeStrokeOpacity
      }));
    }
  }

  for (const bondId of nativeBondQueryIndicatorIds(object)) {
    const bond = object.bonds.find((candidate) => candidate.id === bondId);
    if (!bond) {
      continue;
    }
    const bondDrawingStyle = nativeMoleculeBondDrawingStyle(object, bond.id, drawingStyle);
    if (bondDrawingStyle.bondIndicatorShowQuery) {
      const fragment = bondIndicatorTextFragment({
        object,
        bond,
        kind: "query",
        label: "?",
        offsetSlot: -1,
        fill: "#7b4dcc",
        moleculeStrokeOpacity
      });
      if (fragment) {
        fragments.push(fragment);
      }
    }
  }

  for (const bond of object.bonds) {
    const label = nativeBondStereoIndicatorLabel(bond);
    if (!label) {
      continue;
    }
    const bondDrawingStyle = nativeMoleculeBondDrawingStyle(object, bond.id, drawingStyle);
    if (bondDrawingStyle.bondIndicatorShowStereochemistry) {
      const fragment = bondIndicatorTextFragment({
        object,
        bond,
        kind: "stereochemistry",
        label,
        offsetSlot: 0,
        fill: "#1f5fbf",
        moleculeStrokeOpacity
      });
      if (fragment) {
        fragments.push(fragment);
      }
    }
  }

  for (const bondId of nativeBondReactionIndicatorIds(object)) {
    const bond = object.bonds.find((candidate) => candidate.id === bondId);
    if (!bond) {
      continue;
    }
    const bondDrawingStyle = nativeMoleculeBondDrawingStyle(object, bond.id, drawingStyle);
    if (bondDrawingStyle.bondIndicatorShowReaction) {
      const fragment = bondIndicatorTextFragment({
        object,
        bond,
        kind: "reaction",
        label: "RXN",
        offsetSlot: 1,
        fill: "#b3261e",
        moleculeStrokeOpacity
      });
      if (fragment) {
        fragments.push(fragment);
      }
    }
  }

  return fragments;
}

function atomIndicatorTextFragment(options: {
  objectId: string;
  atom: MoleculeAtom;
  kind: string;
  label: string;
  offset: LayoutPoint;
  fill: string;
  moleculeStrokeOpacity: number;
}): PageSvgElementFragment {
  const x = options.atom.x + options.offset.x;
  const y = options.atom.y + options.offset.y;
  return elementFragment("text", `atom-indicator-${options.objectId}-${options.kind}-${options.atom.id}`, {
    class: `native-atom-indicator native-atom-indicator-${options.kind}`,
    "data-atom-indicator": options.kind,
    "data-atom-id": options.atom.id,
    x,
    y,
    fill: options.fill,
    "fill-opacity": options.moleculeStrokeOpacity === 1 ? undefined : options.moleculeStrokeOpacity,
    "font-family": "Arial, Helvetica, sans-serif",
    "font-size": options.kind === "enhanced-stereochemistry" ? 6 : 7,
    "font-weight": 700,
    "dominant-baseline": "central",
    "text-anchor": "middle",
    "pointer-events": "none"
  }, [textFragment(`atom-indicator-text-${options.objectId}-${options.kind}-${options.atom.id}`, options.label)]);
}

function bondIndicatorTextFragment(options: {
  object: MoleculeObject;
  bond: CoreMoleculeBond;
  kind: string;
  label: string;
  offsetSlot: number;
  fill: string;
  moleculeStrokeOpacity: number;
}): PageSvgElementFragment | undefined {
  const atomById = new Map(options.object.atoms.map((atom) => [atom.id, atom]));
  const fromAtom = atomById.get(options.bond.fromAtomId);
  const toAtom = atomById.get(options.bond.toAtomId);
  if (!fromAtom || !toAtom) {
    return undefined;
  }

  const dx = toAtom.x - fromAtom.x;
  const dy = toAtom.y - fromAtom.y;
  const length = Math.hypot(dx, dy);
  const normal = length > 0
    ? { x: -dy / length, y: dx / length }
    : { x: 0, y: -1 };
  const offset = options.offsetSlot * 9;
  const x = (fromAtom.x + toAtom.x) / 2 + normal.x * offset;
  const y = (fromAtom.y + toAtom.y) / 2 + normal.y * offset;

  return elementFragment("text", `bond-indicator-${options.object.id}-${options.kind}-${options.bond.id}`, {
    class: `native-bond-indicator native-bond-indicator-${options.kind}`,
    "data-bond-indicator": options.kind,
    "data-bond-id": options.bond.id,
    x,
    y,
    fill: options.fill,
    "fill-opacity": options.moleculeStrokeOpacity === 1 ? undefined : options.moleculeStrokeOpacity,
    "font-family": "Arial, Helvetica, sans-serif",
    "font-size": options.kind === "reaction" ? 6 : 7,
    "font-weight": 700,
    "dominant-baseline": "central",
    "text-anchor": "middle",
    "pointer-events": "none"
  }, [textFragment(`bond-indicator-text-${options.object.id}-${options.kind}-${options.bond.id}`, options.label)]);
}

function nativeStereoAtomIndicatorIds(object: MoleculeObject): Set<string> {
  const atomById = new Map(object.atoms.map((atom) => [atom.id, atom]));
  const degreeByAtomId = nativeAtomDegreeById(object.bonds);
  const ids = new Set<string>();

  for (const bond of object.bonds) {
    if (!nativeBondStereoIndicatorLabel(bond)) {
      continue;
    }
    const candidates = [atomById.get(bond.fromAtomId), atomById.get(bond.toAtomId)]
      .filter((atom): atom is MoleculeAtom => atom !== undefined);
    const preferred = candidates.find((atom) => (degreeByAtomId.get(atom.id) ?? 0) >= 3) ?? candidates[0];
    if (preferred) {
      ids.add(preferred.id);
    }
  }

  for (const atomId of unknownRecordObjectKeys(object.compatibility?.unknown, [
    "cdxmlAtomStereochemistryByAtomId",
    "atomStereochemistryByAtomId",
    "stereochemistryByAtomId"
  ])) {
    ids.add(atomId);
  }

  return ids;
}

/** @internal Native stereogroup metadata, independent of indicator visibility. */
export function nativeEnhancedStereoAtomIndicators(
  object: MoleculeObject
): Array<{ atomId: string; label: string }> {
  // Enhanced stereochemistry (ABS/OR/AND/REL/RAC) is a chemical assertion that lives ONLY in
  // native/imported metadata — never invent it from a plain drawn wedge/hash. Absent that
  // metadata, there are no enhanced-stereo indicators: a bare stereocenter is not "ABS".
  const explicit = unknownRecordStringMap(object.compatibility?.unknown, [
    "enhancedStereoByAtomId",
    "atomEnhancedStereoByAtomId",
    "cdxmlEnhancedStereoByAtomId"
  ]);
  return [...explicit.entries()].map(([atomId, label]) => ({ atomId, label: enhancedStereoLabel(label) }));
}

function enhancedStereoLabel(value: string): string {
  const upper = value.trim().toUpperCase();
  if (upper.startsWith("OR")) {
    return upper;
  }
  if (upper.startsWith("AND")) {
    return upper;
  }
  if (upper === "REL" || upper === "RAC") {
    return upper;
  }
  return "ABS";
}

function nativeAtomQueryIndicatorIds(object: MoleculeObject): Set<string> {
  const ids = new Set<string>();
  for (const atom of object.atoms) {
    if (isQueryLikeAtomLabel(atom.element)) {
      ids.add(atom.id);
    }
  }

  for (const rGroup of object.rGroups ?? []) {
    if (rGroup.querySemantics !== "query") {
      continue;
    }
    for (const anchor of rGroup.attachmentPoints ?? []) {
      if (anchor.kind === "atom" && anchor.atomId) {
        ids.add(anchor.atomId);
      }
    }
  }

  for (const atomId of unknownRecordStringSet(object.compatibility?.unknown, [
    "atomQueryIds",
    "queryAtomIds",
    "cdxmlAtomQueryIds"
  ])) {
    ids.add(atomId);
  }
  for (const atomId of unknownRecordObjectKeys(object.compatibility?.unknown, [
    "atomQueriesById",
    "queryAtomsById",
    "cdxmlAtomQueriesById"
  ])) {
    ids.add(atomId);
  }

  return ids;
}

function nativeBondQueryIndicatorIds(object: MoleculeObject): Set<string> {
  const ids = new Set<string>();
  for (const bond of object.bonds) {
    if (bond.order === "unknown") {
      ids.add(bond.id);
    }
  }

  for (const bondId of unknownRecordStringSet(object.compatibility?.unknown, [
    "bondQueryIds",
    "queryBondIds",
    "cdxmlBondQueryIds"
  ])) {
    ids.add(bondId);
  }
  for (const bondId of unknownRecordObjectKeys(object.compatibility?.unknown, [
    "bondQueriesById",
    "queryBondsById",
    "cdxmlBondQueriesById"
  ])) {
    ids.add(bondId);
  }

  return ids;
}

function nativeBondReactionIndicatorIds(object: MoleculeObject): Set<string> {
  // Reaction-role indicators come ONLY from explicit imported reaction-bond metadata. Never paint
  // every bond "RXN" just because the source format string happens to mention a reaction — that
  // marks a whole molecule as a reaction with no per-bond information behind it.
  const ids = new Set<string>();
  for (const bondId of unknownRecordStringSet(object.compatibility?.unknown, [
    "reactionBondIds",
    "rxnBondIds",
    "cdxmlReactionBondIds"
  ])) {
    ids.add(bondId);
  }
  for (const bondId of unknownRecordObjectKeys(object.compatibility?.unknown, [
    "reactionBondsById",
    "rxnBondsById",
    "bondReactionRolesById"
  ])) {
    ids.add(bondId);
  }

  return ids;
}

function nativeAtomDegreeById(bonds: readonly CoreMoleculeBond[]): Map<string, number> {
  const degreeByAtomId = new Map<string, number>();
  for (const bond of bonds) {
    degreeByAtomId.set(bond.fromAtomId, (degreeByAtomId.get(bond.fromAtomId) ?? 0) + 1);
    degreeByAtomId.set(bond.toAtomId, (degreeByAtomId.get(bond.toAtomId) ?? 0) + 1);
  }
  return degreeByAtomId;
}

function nativeBondStereoIndicatorLabel(bond: CoreMoleculeBond): string | undefined {
  const style = nativeBondDisplayStyle(bond);
  if (style === "wedge") {
    return "UP";
  }
  if (style === "hashed") {
    return "DN";
  }
  if (style === "dashed") {
    return "ST";
  }
  return undefined;
}

function isQueryLikeAtomLabel(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed === "*" || /^R\d*$/i.test(trimmed)) {
    return true;
  }
  return nativeElementFromAtomLabel(trimmed) === undefined &&
    /^(A|Q|X|M|L|R#|\[[^\]]+\])$/i.test(trimmed);
}

function unknownRecordStringSet(
  unknown: Record<string, unknown> | undefined,
  keys: readonly string[]
): Set<string> {
  const values = new Set<string>();
  if (!unknown) {
    return values;
  }
  for (const key of keys) {
    const value = unknown[key];
    if (Array.isArray(value)) {
      for (const item of value) {
        if (typeof item === "string" && item.length > 0) {
          values.add(item);
        }
      }
    }
  }
  return values;
}

function unknownRecordObjectKeys(
  unknown: Record<string, unknown> | undefined,
  keys: readonly string[]
): Set<string> {
  const values = new Set<string>();
  if (!unknown) {
    return values;
  }
  for (const key of keys) {
    const value = unknown[key];
    if (value && typeof value === "object" && !Array.isArray(value)) {
      for (const itemKey of Object.keys(value)) {
        if (itemKey.length > 0) {
          values.add(itemKey);
        }
      }
    }
  }
  return values;
}

function unknownRecordStringMap(
  unknown: Record<string, unknown> | undefined,
  keys: readonly string[]
): Map<string, string> {
  const values = new Map<string, string>();
  if (!unknown) {
    return values;
  }
  for (const key of keys) {
    const value = unknown[key];
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      continue;
    }
    for (const [itemKey, itemValue] of Object.entries(value)) {
      if (itemKey.length > 0 && typeof itemValue === "string" && itemValue.length > 0) {
        values.set(itemKey, itemValue);
      }
    }
  }
  return values;
}

function splitSegmentByCrossingGaps(
  segment: Pick<PageBondLineSegment, "x1" | "y1" | "x2" | "y2">,
  crossingGaps: readonly BondCrossingGap[]
): Pick<PageBondLineSegment, "x1" | "y1" | "x2" | "y2">[] {
  if (crossingGaps.length === 0) {
    return [segment];
  }

  const geometry = nativeSegmentVectorGeometry(segment);
  if (!geometry) {
    return [];
  }

  const intervals = crossingGaps.flatMap((gap) => {
    const projected = projectionDistanceAlongSegment(gap.point, segment, geometry.length);
    if (!projected || projected.closestDistance > Math.max(gap.clearancePx, crossingHitRadiusPx)) {
      return [];
    }

    const halfGap = gap.clearancePx / 2;
    return [{
      start: clamp(projected.distance - halfGap, 0, geometry.length),
      end: clamp(projected.distance + halfGap, 0, geometry.length)
    }];
  }).filter((interval) => interval.end - interval.start > 0.5)
    .sort((left, right) => left.start - right.start);

  if (intervals.length === 0) {
    return [segment];
  }

  const merged = intervals.reduce<{ start: number; end: number }[]>((current, interval) => {
    const previous = current[current.length - 1];
    if (!previous || interval.start > previous.end) {
      current.push({ ...interval });
      return current;
    }
    previous.end = Math.max(previous.end, interval.end);
    return current;
  }, []);

  const visible: { start: number; end: number }[] = [];
  let cursor = 0;
  for (const gap of merged) {
    if (gap.start - cursor > 0.5) {
      visible.push({ start: cursor, end: gap.start });
    }
    cursor = Math.max(cursor, gap.end);
  }
  if (geometry.length - cursor > 0.5) {
    visible.push({ start: cursor, end: geometry.length });
  }

  return visible.map((interval) => ({
    x1: segment.x1 + geometry.unit.x * interval.start,
    y1: segment.y1 + geometry.unit.y * interval.start,
    x2: segment.x1 + geometry.unit.x * interval.end,
    y2: segment.y1 + geometry.unit.y * interval.end
  }));
}

function projectionDistanceAlongSegment(
  point: LayoutPoint,
  segment: Pick<PageBondLineSegment, "x1" | "y1" | "x2" | "y2">,
  segmentLength: number
): { distance: number; closestDistance: number } | undefined {
  const dx = segment.x2 - segment.x1;
  const dy = segment.y2 - segment.y1;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared <= crossingIntersectionEpsilon) {
    return undefined;
  }
  const t = clamp(((point.x - segment.x1) * dx + (point.y - segment.y1) * dy) / lengthSquared, 0, 1);
  const closest = {
    x: segment.x1 + dx * t,
    y: segment.y1 + dy * t
  };
  return {
    distance: segmentLength * t,
    closestDistance: distance(point, closest)
  };
}

function planConditionsTextObjectSvg(object: TextObject, layerIndex: number): PageSvgElementFragment {
  if (object.text === "+" && object.style.reactionPlus === true) {
    const strokeWidth = metadataNumber(object.style.strokeWidth) ?? defaultReactionArrowStrokeWidth;
    const cx = object.x + object.width / 2, cy = object.y + object.height / 2;
    return elementFragment("g", `object-${object.id}`, objectAttributes(object, layerIndex, {
      transform: rotationTransform(object), "aria-label": "+"
    }), [
      elementFragment("line", `${object.id}-horizontal`, {
        x1: object.x + strokeWidth / 2, y1: cy, x2: object.x + object.width - strokeWidth / 2, y2: cy,
        stroke: metadataString(object.style.color) ?? "#172026", "stroke-width": strokeWidth, "stroke-linecap": "round"
      }),
      elementFragment("line", `${object.id}-vertical`, {
        x1: cx, y1: object.y + strokeWidth / 2, x2: cx, y2: object.y + object.height - strokeWidth / 2,
        stroke: metadataString(object.style.color) ?? "#172026", "stroke-width": strokeWidth, "stroke-linecap": "round"
      })
    ]);
  }
  const { style: textStyle, textAnchor, x, y, layout, scripted } = conditionsTextPlacement(object);
  const lineFragments = layout.lines.length > 0
    ? layout.lines.flatMap((line, lineIndex) => conditionsTextSpanLineFragments(line.spans, lineIndex, x, object.y+line.baseline, object.style,scripted))
    : [elementFragment("tspan", `text-empty-${object.id}`, { x }, [])];

  return elementFragment("text", `object-${object.id}`, objectAttributes(object, layerIndex, {
    x,
    y,
    "font-family": textStyle.fontFamily,
    "font-size": textStyle.fontSizePx,
    "font-weight": textStyle.fontWeight,
    "font-style": textStyle.fontStyle,
    "text-decoration": textStyle.textDecoration,
    "letter-spacing": textStyle.letterSpacingPx,
    "text-anchor": textAnchor,
    fill: textStyle.color,
    transform: rotationTransform(object)
  }), lineFragments);
}

function conditionsTextPlacement(object: TextObject) {
  const placement = planTextObjectPlacement(object);
  const layout = nativeTextObjectLineMetrics(object);
  const scripted = layout.lines.some(line => line.spans.some(span => span.script !== "normal" ||
    nativeTextSpanMetrics(span, object.style).fontSize !== placement.style.fontSizePx));
  return { ...placement, layout, scripted, y: scripted ? object.y + layout.lines[0].baseline : placement.y };
}

function conditionsTextSpanLineFragments(
  line: TextSpan[],
  lineIndex: number,
  x: number,
  baseline: number,
  objectStyle: TextObject['style'],
  scripted: boolean
): PageSvgElementFragment[] {
  const style=nativeTextStyleFromObjectStyle(objectStyle);
  const lineAdvance=style.fontSizePx*style.lineHeight+style.paragraphSpacingPx;
  if(scripted) {
    let previousOffset=0;
    const runs=line.map((span,index)=>{
      const metrics=nativeTextSpanMetrics(span,objectStyle),dy=metrics.offset-previousOffset;
      previousOffset=metrics.offset;
      return elementFragment('tspan',`text-run-${lineIndex}-${index}`,{
        dy:dy||undefined,'font-size':metrics.fontSize,fill:metadataString(span.style.color),
        'font-family':metadataString(span.style.fontFamily),'font-weight':metadataNumber(span.style.fontWeight),
        'font-style':metadataFontStyle(span.style.fontStyle),'text-decoration':metadataString(span.style.textDecoration),
        'letter-spacing':metadataNumber(span.style.letterSpacingPx)
      },[textFragment(`text-run-content-${lineIndex}-${index}`,span.text)]);
    });
    // One absolute anchor per line keeps natural horizontal advance and centered alignment.
    // Run offsets are explicit deltas; the next line resets y independently of its last run.
    return [elementFragment('tspan',`text-line-${lineIndex}`,{x,y:baseline},runs)];
  }
  if (line.length === 0) {
    return [
      elementFragment("tspan", `text-line-empty-${lineIndex}`, {
        x,
        y: scripted?baseline:undefined,
        dy: !scripted && lineIndex>0?lineAdvance:undefined
      })
    ];
  }

  return line.map((span, spanIndex) =>
    elementFragment("tspan", `text-line-${lineIndex}-${spanIndex}-${span.text}`, {
      x: spanIndex === 0 ? x : undefined,
      y: scripted?baseline + nativeTextSpanMetrics(span,objectStyle).offset:undefined,
      dy: !scripted && spanIndex===0 && lineIndex>0?lineAdvance:undefined,
      "font-size": scripted?nativeTextSpanMetrics(span,objectStyle).fontSize:metadataNumber(span.style.fontSizePx),
      fill: metadataString(span.style.color),
      "font-family": metadataString(span.style.fontFamily),
      "font-weight": metadataNumber(span.style.fontWeight),
      "font-style": metadataFontStyle(span.style.fontStyle),
      "text-decoration": metadataString(span.style.textDecoration),
      "letter-spacing": metadataNumber(span.style.letterSpacingPx)
    }, [textFragment(`text-line-${lineIndex}-${spanIndex}-text`, span.text)])
  );
}

/** @internal Shared by canvas, export and the live text-edit preview. */
export function planTextObjectSvg(object: TextObject, layerIndex: number): PageSvgElementFragment {
  if (object.arrowAttachment?.kind === "conditions" || (object.text === "+" && object.style.reactionPlus === true)) {
    return planConditionsTextObjectSvg(object, layerIndex);
  }
  const { style: textStyle, textAnchor, x, y, lineAdvance } = planTextObjectPlacement(object);
  const layout = textObjectSpanLayout(object);
  const lines = layout.map(line => line.spans);
  const wrapped = textObjectWrapsAtWidth(object);
  const metrics = wrapped ? nativeTextObjectLineMetrics(object) : undefined;
  // Preserve the established markup for wholly unscripted text. With scripts, reset each
  // line's baseline, then move relatively within it to keep one text-anchor chunk per line.
  const hasScripts = lines.some(line => line.some(span => span.script !== "normal"));
  const lineFragments = lines.length > 0
    ? lines.flatMap((line, lineIndex) => textSpanLineFragments(
      line, lineIndex, x, lineAdvance, textStyle.fontSizePx,
      wrapped ? object.y + metrics!.lines[lineIndex]!.baseline : hasScripts ? y + lineIndex * lineAdvance : undefined
    ))
    : [elementFragment("tspan", `text-empty-${object.id}`, { x }, [])];

  return elementFragment("text", `object-${object.id}`, objectAttributes(object, layerIndex, {
    x,
    y,
    "font-family": textStyle.fontFamily,
    "font-size": textStyle.fontSizePx,
    "font-weight": textStyle.fontWeight,
    "font-style": textStyle.fontStyle,
    "text-decoration": textStyle.textDecoration,
    "letter-spacing": textStyle.letterSpacingPx,
    "text-anchor": textAnchor,
    fill: textStyle.color,
    transform: rotationTransform(object)
  }), lineFragments);
}

/** @internal Shared by native text and table SVG planning. */
export function textSpanLineFragments(
  line: TextSpan[],
  lineIndex: number,
  x: number,
  lineAdvancePx: number,
  parentFontSizePx: number,
  baselineY: number | undefined
): PageSvgElementFragment[] {
  if (line.length === 0) {
    return [
      elementFragment("tspan", `text-line-empty-${lineIndex}`, {
        x,
        ...(baselineY === undefined ? {} : { y: baselineY }),
        dy: baselineY === undefined && lineIndex > 0 ? lineAdvancePx : undefined
      })
    ];
  }

  let previousScriptOffsetPx = 0;
  return line.map((span, spanIndex) => {
    const fontSizePx = metadataNumber(span.style.fontSizePx);
    const rendered = nativeTextRenderedSpanFont(span, parentFontSizePx);
    const scriptOffsetPx = rendered.offsetPx;
    const relativeScriptOffsetPx = scriptOffsetPx - previousScriptOffsetPx;
    previousScriptOffsetPx = scriptOffsetPx;
    return elementFragment("tspan", `text-line-${lineIndex}-${spanIndex}-${span.text}`, {
      x: spanIndex === 0 ? x : undefined,
      ...(baselineY === undefined || spanIndex > 0 ? {} : { y: baselineY + scriptOffsetPx }),
      dy: baselineY === undefined
        ? (spanIndex === 0 && lineIndex > 0 ? lineAdvancePx : undefined)
        : (spanIndex === 0 ? undefined : relativeScriptOffsetPx),
      "font-size": span.script === "normal" ? fontSizePx : `${Number(rendered.fontSizePx.toFixed(6))}px`,
      fill: metadataString(span.style.color),
      "font-family": metadataString(span.style.fontFamily),
      "font-weight": metadataNumber(span.style.fontWeight),
      "font-style": metadataFontStyle(span.style.fontStyle),
      "text-decoration": metadataString(span.style.textDecoration),
      "letter-spacing": metadataNumber(span.style.letterSpacingPx)
    }, [textFragment(`text-line-${lineIndex}-${spanIndex}-text`, span.text)]);
  });
}

interface FrameHalfExtents { halfWidth: number; halfHeight: number }
interface BoxEdges { left: number; right: number; top: number; bottom: number }

/** Half the axis-aligned extents of a `width` x `height` frame turned by `radians`. */
function rotatedFrameHalfExtents(width: number, height: number, radians: number): FrameHalfExtents {
  const cos = Math.abs(Math.cos(radians)), sin = Math.abs(Math.sin(radians));
  return { halfWidth: (cos * width + sin * height) / 2, halfHeight: (sin * width + cos * height) / 2 };
}

/**
 * `box` grown on every side by a frame's half extents plus `margin`: the region a centre of that
 * frame must leave for the frame to clear `box` by `margin`.
 */
function frameExclusionEdges(box: LayoutBounds, { halfWidth, halfHeight }: FrameHalfExtents, margin: number): BoxEdges {
  return {
    left: box.x - halfWidth - margin,
    right: box.x + box.width + halfWidth + margin,
    top: box.y - halfHeight - margin,
    bottom: box.y + box.height + halfHeight + margin
  };
}

const strictlyInsideEdges = (edges: BoxEdges, point: LayoutPoint) =>
  point.x > edges.left && point.x < edges.right && point.y > edges.top && point.y < edges.bottom;

/** The unit direction from `from` to `to` and their distance; upper right when they are within `epsilon`. */
function radialDirection(from: LayoutPoint, to: LayoutPoint, epsilon: number): LayoutPoint & { length: number } {
  const length = distance(from, to);
  return {
    x: length > epsilon ? (to.x - from.x) / length : Math.SQRT1_2,
    y: length > epsilon ? (to.y - from.y) / length : -Math.SQRT1_2,
    length
  };
}

/**
 * How far along the unit `direction` from `from` (inside `edges`) the ray leaves `edges`; a component
 * under `epsilon` in magnitude never leaves along its axis.
 */
function radialEdgesExit(from: LayoutPoint, direction: LayoutPoint, edges: BoxEdges, epsilon: number): number {
  const exitX = Math.abs(direction.x) < epsilon ? Infinity : ((direction.x > 0 ? edges.right : edges.left) - from.x) / direction.x;
  const exitY = Math.abs(direction.y) < epsilon ? Infinity : ((direction.y > 0 ? edges.bottom : edges.top) - from.y) / direction.y;
  return Math.min(exitX, exitY);
}

function electronMarkFrameHalfExtents(mark: Pick<ElectronMarkObject, "width" | "height" | "rotation">) {
  return rotatedFrameHalfExtents(mark.width, mark.height, degreesToRadians(mark.rotation));
}

/**
 * The one page clamp for a mark the app stores (the charge tool, palette drops, import drawing a missing
 * mark): the frame corner it is stored at (`x`, `y`: the centre less half the frame, kept within
 * [0, page - frame]), and the centre read back from that corner (corner plus half the frame), which is
 * where commit normalization (`nativeChargeMarkCenter`) judges which atom the mark belongs to. Placement
 * judges a spot at this read-back centre, so the spot it accepts is the spot the app stores, bit for
 * bit: on a page so wide that the corner and the centre round to whole multiples of 4 px, a centre that
 * reads within the association radius before the clamp can read past it once stored. The frame is the
 * mark's unrotated `width` x `height` (an 18 px square by default), as the app stores it.
 */
export function electronMarkFrameOnPage(
  center: LayoutPoint, pageWidth: number, pageHeight: number,
  frame: { width: number; height: number } = { width: nativeChargeMarkSizePx, height: nativeChargeMarkSizePx }
): { x: number; y: number; center: LayoutPoint } {
  const x = clamp(center.x - frame.width / 2, 0, Math.max(0, pageWidth - frame.width));
  const y = clamp(center.y - frame.height / 2, 0, Math.max(0, pageHeight - frame.height));
  return { x, y, center: { x: x + frame.width / 2, y: y + frame.height / 2 } };
}

/**
 * A scoring candidate's centre kept on the page by its (rotated) frame, in the coordinates the candidate
 * is scored in. Placement's own search only; where a mark is stored, and judged, is `electronMarkFrameOnPage`.
 */
function clampElectronMarkCenterToPage(
  point: LayoutPoint, pageWidth: number, pageHeight: number, { halfWidth, halfHeight }: ReturnType<typeof electronMarkFrameHalfExtents>
): LayoutPoint {
  return {
    x: clamp(point.x, halfWidth, Math.max(halfWidth, pageWidth - halfWidth)),
    y: clamp(point.y, halfHeight, Math.max(halfHeight, pageHeight - halfHeight))
  };
}

/** Clear the whole mark frame from label ink along its radial direction in the molecule's frame. */
function electronMarkLabelClearer(
  molecule: MoleculeObject,
  atom: MoleculeAtom,
  frame: FrameHalfExtents,
  avoidLabelOverlap: boolean
) {
  const plan = avoidLabelOverlap ? planMoleculeAtomLabels(molecule).find(plan => plan.atom.id === atom.id) : undefined;
  const glyph = plan && atomLabelGlyphBounds(plan);
  const clearance = 2;
  const exclusion = plan && glyph ? frameExclusionEdges({
    x: plan.anchor.x + glyph.x, y: plan.anchor.y + glyph.y, width: glyph.width, height: glyph.height
  }, frame, clearance) : undefined;
  const insideLabel = (point: LayoutPoint) => exclusion && strictlyInsideEdges(exclusion, point);
  const clearLabel = (point: LayoutPoint): LayoutPoint => {
    if (exclusion && insideLabel(point)) {
      const direction = radialDirection(atom, point, 0.0001);
      const radius = radialEdgesExit(atom, direction, exclusion, 0.0001) + 0.001;
      point = { x: atom.x + direction.x * radius, y: atom.y + direction.y * radius };
    }
    return point;
  };
  return { clearLabel, insideLabel };
}

export interface LonePairPlacementPlan {
  /** Page-coordinate center of the mark. */
  center: LayoutPoint;
  /** Tangent orientation in degrees, normalized to [0, 360). */
  rotation: number;
}

/** Page-coordinate direction from the atom, snapped to 15° unless freeAngle (Alt) is held.
 * A pointer at the atom center or non-finite coordinates have no direction. */
export function lonePairDragDirection(
  atom: LayoutPoint,
  pointer: LayoutPoint,
  freeAngle = false
): number | undefined {
  const dx = pointer.x - atom.x, dy = pointer.y - atom.y;
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || Math.hypot(dx, dy) < 1e-10) return undefined;
  const angle = Math.atan2(dy, dx);
  const step = Math.PI / 12;
  return freeAngle ? angle : Math.round(angle / step) * step;
}

/**
 * Lone pairs try gaps between bonds and marks anchored to this exact atom, largest first,
 * using the first bisector that clears the label inside the page.
 * No occupied directions defaults to page-up (-π/2); one direction uses its opposite.
 * Equal gaps (within 1e-10 radians) choose the smallest bisector in [0, 2π).
 * An explicit direction is in page-coordinate radians and is refused rather than redirected if it cannot fit.
 */
export function lonePairPlacementPlanForAtom(
  molecule: MoleculeObject,
  atomId: string,
  objects: readonly DocumentObject[],
  pageWidth: number,
  pageHeight: number,
  directionRadians?: number
): LonePairPlacementPlan | undefined {
  const atom = molecule.atoms.find(candidate => candidate.id === atomId);
  if (!atom || (directionRadians !== undefined && !Number.isFinite(directionRadians))) return undefined;
  const turn = degreesToRadians(molecule.rotation);
  const pageAtom = transformPointForObject(molecule, atom);
  const angles = bondedNeighbors(molecule.atoms, molecule.bonds, atomId)
    .map(neighbor => Math.atan2(neighbor.y - atom.y, neighbor.x - atom.x) + turn);
  for (const object of objects) {
    if (object.type !== "electron-mark" || object.anchor.kind !== "atom" ||
      object.anchor.objectId !== molecule.id || object.anchor.atomId !== atomId) continue;
    const dx = object.x + object.width / 2 - pageAtom.x;
    const dy = object.y + object.height / 2 - pageAtom.y;
    if (Math.hypot(dx, dy) > 1e-10) angles.push(Math.atan2(dy, dx));
  }
  const normalized = angles.map(normalizeAngle).sort((left, right) => left - right);
  const gaps = normalized.map((angle, index) => {
    const next = normalized[(index + 1) % normalized.length];
    const gap = (index === normalized.length - 1 ? next + Math.PI * 2 : next) - angle;
    return { gap, bisector: normalizeAngle(angle + gap / 2) };
  });
  const directions: number[] = [];
  if (directionRadians !== undefined) directions.push(directionRadians);
  else if (gaps.length === 0) directions.push(-Math.PI / 2);
  else while (gaps.length > 0) {
    const largestGap = Math.max(...gaps.map(candidate => candidate.gap));
    const candidate = gaps.filter(candidate => largestGap - candidate.gap < 1e-10)
      .sort((left, right) => left.bisector - right.bisector)[0];
    directions.push(candidate.bisector);
    gaps.splice(gaps.indexOf(candidate), 1);
  }
  const radius = Math.max(nativeChargeMarkSizePx * 1.35, nativeDrawingStyleFromObjectStyle(molecule.style).bondLengthPx * 0.55);
  for (const angle of directions) {
    const direction = normalizeAngle(angle);
    const rotation = normalizeAngle(direction + Math.PI / 2) * 180 / Math.PI;
    const mark = { width: nativeChargeMarkSizePx, height: nativeChargeMarkSizePx, rotation };
    // Gap angles and the tangent are in page space. Clear the label in its own frame.
    const localDirection = direction - turn;
    const localFrame = electronMarkFrameHalfExtents({ ...mark, rotation: rotation - molecule.rotation });
    const { clearLabel, insideLabel } = electronMarkLabelClearer(molecule, atom, localFrame, true);
    const localCenter = clearLabel({
      x: atom.x + Math.cos(localDirection) * radius,
      y: atom.y + Math.sin(localDirection) * radius
    });
    if (insideLabel(localCenter)) continue;
    const center = transformPointForObject(molecule, localCenter);
    const bounded = clampElectronMarkCenterToPage(center, pageWidth, pageHeight, electronMarkFrameHalfExtents(mark));
    // Clamping would shift the center off the chosen ray.
    if (bounded.x === center.x && bounded.y === center.y) return { center, rotation };
  }
  return undefined;
}

/**
 * What electron-mark placement reads from a page: its whole object list, or an
 * ElectronMarkPlacementIndex built from that list. Both give the same point, bit for bit.
 */
export type ElectronMarkPlacementSource = readonly DocumentObject[] | ElectronMarkPlacementIndex;

interface IndexedScoringMark {
  mark: ElectronMarkObject;
  /** Index in the indexed object list (page order). */
  position: number;
  /** Rank among the indexed charge marks, and among charge and radical-dot marks together. */
  chargeRank: number;
  scoringRank: number;
}

interface ElectronMarkPlacementIndexData {
  objectCount: number;
  /** The page's molecules, in page order, with their index in the object list. */
  molecules: { molecule: MoleculeObject; position: number }[];
  /** Marks anchored to an atom, by molecule id then atom id, in page order. */
  byAtom: Map<string, Map<string, { mark: ElectronMarkObject; position: number }[]>>;
  chargePositions: number[];
  scoringPositions: number[];
  /** Charge marks and radical dots by grid cell of their page-coordinate centre, in page order. */
  chargeCells: Map<string, IndexedScoringMark[]>;
  radicalCells: Map<string, IndexedScoringMark[]>;
  /** Marks whose centre cannot be gridded (not finite, or beyond the grid bound): every query reads them. */
  ungriddedCharges: IndexedScoringMark[];
  ungriddedRadicals: IndexedScoringMark[];
  cellSize: number;
  maxScoredMarks: number;
  /** How many candidate scores hit maxScoredMarks (nearby marks past it counted as far). */
  capHits: number;
}

/**
 * Coordinates up to 2^40 px keep each rotation's rounding error far below the one-pixel slack of
 * the grid cell, so no mark that can score below 1 falls outside the 3 x 3 cells read. Real pages
 * are a few thousand pixels wide. A mark centre beyond the bound is read by every query; a
 * candidate beyond it (only on a crafted page) is scored against those marks alone.
 */
const electronMarkGridBound = 2 ** 40;

/**
 * Electron-mark placement scores each candidate against every charge mark on the page (and every
 * radical dot, when the atom already carries a mark), so placing marks on many atoms one call at
 * a time cost (atoms x page marks). This index is built once per page: marks by the atom they are
 * anchored to, and charge and radical-dot centres in a grid, so each candidate reads only the
 * marks near it.
 *
 * The score is unchanged, bit for bit. A mark scores min(1, distance / (1.5 bond lengths)); one
 * outside the 3 x 3 cells around a candidate is provably at least that far, so it scores exactly
 * 1, and the running sum's `+ 1` steps for such marks are replayed exactly in page order
 * (addOnesExactly) rather than one by one.
 *
 * Bound: when more than `maxScoredMarks` (256) charge or radical marks sit in the cells around one
 * candidate (about 100 px square, where at most ~30 18-px marks fit without overlapping), only the
 * first 256 in page order are scored by distance and the rest count as far. Only a crafted page
 * reaches it; it keeps each candidate's cost bounded where marks are stacked on one spot.
 */
export class ElectronMarkPlacementIndex {
  private constructor(private readonly data: ElectronMarkPlacementIndexData, private readonly limit: number) {}

  /** Index a page's objects, in page order. `maxScoredMarks` is lowered only by tests. */
  static of(objects: readonly DocumentObject[], options: { maxScoredMarks?: number } = {}): ElectronMarkPlacementIndex {
    const index = new ElectronMarkPlacementIndex({
      objectCount: 0, molecules: [], byAtom: new Map(), chargePositions: [], scoringPositions: [],
      chargeCells: new Map(), radicalCells: new Map(), ungriddedCharges: [], ungriddedRadicals: [],
      // Wider than the score's reach (1.5 bond lengths) by a pixel of rounding slack.
      cellSize: ChemDraftSyntheticStylePreset.drawing.bondLengthPx * 1.5 + 1,
      maxScoredMarks: options.maxScoredMarks ?? 256, capHits: 0
    }, Infinity);
    for (const object of objects) index.add(object);
    return index;
  }

  /** Index an object pushed onto the end of the page. */
  add(object: DocumentObject): void {
    if (this.limit !== Infinity) throw new Error("ElectronMarkPlacementIndex.add: a prefix view cannot grow.");
    const data = this.data;
    const position = data.objectCount++;
    if (object.type === "molecule") data.molecules.push({ molecule: object, position });
    if (object.type !== "electron-mark") return;
    const { anchor } = object;
    // An atom anchor missing either id matches no atom, as in the whole-page filters.
    if (anchor.kind === "atom" && anchor.objectId !== undefined && anchor.atomId !== undefined) {
      let byAtom = data.byAtom.get(anchor.objectId);
      if (!byAtom) data.byAtom.set(anchor.objectId, byAtom = new Map());
      const list = byAtom.get(anchor.atomId);
      if (list) list.push({ mark: object, position });
      else byAtom.set(anchor.atomId, [{ mark: object, position }]);
    }
    const charge = object.markKind === "charge";
    if (!charge && object.markKind !== "radical-dot") return;
    const entry: IndexedScoringMark = { mark: object, position,
      chargeRank: data.chargePositions.length, scoringRank: data.scoringPositions.length };
    if (charge) data.chargePositions.push(position);
    data.scoringPositions.push(position);
    const center = electronMarkCenter(object);
    const key = electronMarkGridKey(center, data.cellSize, 0, 0);
    if (key === undefined) (charge ? data.ungriddedCharges : data.ungriddedRadicals).push(entry);
    else {
      const cells = charge ? data.chargeCells : data.radicalCells;
      const list = cells.get(key);
      if (list) list.push(entry);
      else cells.set(key, [entry]);
    }
  }

  /** How many candidate scores so far were approximated because more than `maxScoredMarks` marks crowded the candidate. */
  get scoreCapHits(): number { return this.data.capHits; }

  /** This index as if built from only the first `count` objects (`objects.slice(0, count)`). */
  before(count: number): ElectronMarkPlacementIndex {
    return new ElectronMarkPlacementIndex(this.data, Math.max(0, Math.min(this.limit, count)));
  }

  /** The page's molecules, in page order. */
  molecules(): MoleculeObject[] {
    const molecules: MoleculeObject[] = [];
    for (const entry of this.data.molecules) {
      if (entry.position >= this.limit) break;
      molecules.push(entry.molecule);
    }
    return molecules;
  }

  /** The marks anchored to the atom, in page order. */
  marksOnAtom(moleculeId: string, atomId: string): ElectronMarkObject[] {
    const marks: ElectronMarkObject[] = [];
    for (const entry of this.data.byAtom.get(moleculeId)?.get(atomId) ?? []) {
      if (entry.position >= this.limit) break;
      marks.push(entry.mark);
    }
    return marks;
  }

  /** @internal The charge-distance score of electron-mark placement (see electronMarkChargeScorer). */
  chargeScorer(molecule: MoleculeObject, radicalDotsToo: boolean): (placed: LayoutPoint) => number {
    const data = this.data, limit = this.limit;
    const total = countBelow(radicalDotsToo ? data.scoringPositions : data.chargePositions, limit);
    const rank = (entry: IndexedScoringMark) => radicalDotsToo ? entry.scoringRank : entry.chargeRank;
    const bondLength = ChemDraftSyntheticStylePreset.drawing.bondLengthPx;
    const pivot = objectRotationCenter(molecule);
    const pivotInBounds = Math.abs(pivot.x) < electronMarkGridBound && Math.abs(pivot.y) < electronMarkGridBound;
    const ungridded = radicalDotsToo ? [data.ungriddedCharges, data.ungriddedRadicals] : [data.ungriddedCharges];
    const cellMaps = radicalDotsToo ? [data.chargeCells, data.radicalCells] : [data.chargeCells];
    return placed => {
      // The candidate's page point: mark centres are gridded in page coordinates.
      const page = transformPointForObject(molecule, placed);
      const lists = [...ungridded];
      const queryInBounds = pivotInBounds && Math.abs(placed.x) < electronMarkGridBound && Math.abs(placed.y) < electronMarkGridBound;
      if (queryInBounds) for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        const key = electronMarkGridKey(page, data.cellSize, dx, dy);
        if (key === undefined) continue;
        for (const cells of cellMaps) {
          const list = cells.get(key);
          if (list) lists.push(list);
        }
      }
      // A query point that cannot be gridded reads no cells: only the ungridded marks are scored.
      const counts = lists.map(list => countBelow(list, limit, entry => entry.position));
      const nearby = counts.reduce((sum, count) => sum + count, 0);
      const take = Math.min(nearby, data.maxScoredMarks);
      if (nearby > take) data.capHits++;
      const scored = lists.flatMap((list, index) => list.slice(0, Math.min(counts[index], take)))
        .sort((left, right) => left.position - right.position).slice(0, take);
      let sum = 0, next = 0;
      for (const entry of scored) {
        sum = addOnesExactly(sum, rank(entry) - next);
        sum += Math.min(1, distance(placed, inverseTransformPointForObject(molecule, electronMarkCenter(entry.mark))) / (bondLength * 1.5));
        next = rank(entry) + 1;
      }
      return addOnesExactly(sum, total - next);
    };
  }
}

function electronMarkCenter(mark: ElectronMarkObject): LayoutPoint {
  return { x: mark.x + mark.width / 2, y: mark.y + mark.height / 2 };
}

function electronMarkGridKey(point: LayoutPoint, cellSize: number, dx: number, dy: number): string | undefined {
  if (!(Math.abs(point.x) < electronMarkGridBound && Math.abs(point.y) < electronMarkGridBound)) return undefined;
  return `${Math.floor(point.x / cellSize) + dx},${Math.floor(point.y / cellSize) + dy}`;
}

/** How many leading items (ascending by `key`) are below `limit`. */
function countBelow<T>(items: readonly T[], limit: number, key: (item: T) => number = item => item as number): number {
  let low = 0, high = items.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (key(items[middle]!) < limit) low = middle + 1;
    else high = middle;
  }
  return low;
}

/**
 * `count` successive `sum += 1` steps, bit for bit, in O(log sum) steps. For 0 <= sum < 2^52 every
 * `+ 1` that stays inside sum's binade [2^k, 2^(k+1)) is exact (1 is a multiple of the binade's ulp),
 * so those steps add as one exact `+ j`; only the step crossing into the next binade can round,
 * and it is taken as an ordinary `+ 1`.
 * @internal Exported for its own test.
 */
export function addOnesExactly(sum: number, count: number): number {
  while (count > 0) {
    if (!(sum >= 0 && sum < 2 ** 52)) {
      // Not reached by any page (sums of fewer than 2^52 marks); kept exact anyway.
      if (Number.isNaN(sum)) return sum;
      for (; count > 0; count--) sum += 1;
      return sum;
    }
    let boundary = 1;
    while (boundary <= sum) boundary *= 2;
    // sum < boundary <= 2 sum (or sum < 1), so boundary - sum is exact and sum + exact stays in the binade.
    const exact = Math.min(count, Math.ceil(boundary - sum) - 1);
    sum += exact;
    count -= exact;
    if (count > 0) {
      sum += 1;
      count--;
    }
  }
  return sum;
}

/** The page's molecules but the one with `excludeId`, in page order (the list form is the reference). */
function placementMoleculesOtherThan(source: ElectronMarkPlacementSource, excludeId: string): MoleculeObject[] {
  const molecules = source instanceof ElectronMarkPlacementIndex ? source.molecules()
    : source.filter((object): object is MoleculeObject => object.type === "molecule");
  return molecules.filter(molecule => molecule.id !== excludeId);
}

/** The marks anchored to the atom, in page order. */
function electronMarksOnAtom(source: ElectronMarkPlacementSource, moleculeId: string, atomId: string): ElectronMarkObject[] {
  if (source instanceof ElectronMarkPlacementIndex) return source.marksOnAtom(moleculeId, atomId);
  return source.filter((object): object is ElectronMarkObject => object.type === "electron-mark"
    && object.anchor.kind === "atom" && object.anchor.objectId === moleculeId && object.anchor.atomId === atomId);
}

/**
 * Placement's charge-distance score: the sum, in page order, of min(1, distance / (1.5 bond
 * lengths)) from the candidate (in the molecule's frame) to the centre of every charge mark, and
 * of every radical dot too when `radicalDotsToo`. The list form is the reference the index matches.
 */
function electronMarkChargeScorer(
  source: ElectronMarkPlacementSource,
  molecule: MoleculeObject,
  radicalDotsToo: boolean
): (placed: LayoutPoint) => number {
  if (source instanceof ElectronMarkPlacementIndex) return source.chargeScorer(molecule, radicalDotsToo);
  const bondLength = ChemDraftSyntheticStylePreset.drawing.bondLengthPx;
  const chargeCenters = source
    .filter((object): object is ElectronMarkObject => object.type === "electron-mark"
      && (object.markKind === "charge" || radicalDotsToo && object.markKind === "radical-dot"))
    .map(mark => inverseTransformPointForObject(molecule, electronMarkCenter(mark)));
  return placed => chargeCenters.reduce((sum, center) => sum + Math.min(1, distance(placed, center) / (bondLength * 1.5)), 0);
}

/**
 * How much nearer its own atom than any other atom a charge-tool or cleared mark's centre must be, as a
 * fraction of the bond length (0.25: 5.5 px at the default 22 px bond). A mark that does not lead by
 * this much reads as belonging to its neighbour as much as to its own atom.
 */
export const electronMarkOwnLeadBondFraction = 0.25;

/**
 * The lead (distance to the nearest other atom less the distance to the owning atom) a placed mark keeps,
 * in px: `electronMarkOwnLeadBondFraction` of the atom's bonds as drawn (their mean length), or of the
 * molecule's style bond length for an atom with no bond.
 */
export function electronMarkOwnLeadMarginPx(molecule: MoleculeObject, atomId: string): number {
  const atom = molecule.atoms.find(candidate => candidate.id === atomId);
  const lengths = atom ? bondedNeighbors(molecule.atoms, molecule.bonds, atomId).map(neighbor => distance(atom, neighbor))
    .filter(length => Number.isFinite(length) && length > 0) : [];
  const bondLength = lengths.length ? lengths.reduce((sum, length) => sum + length, 0) / lengths.length
    : nativeDrawingStyleFromObjectStyle(molecule.style).bondLengthPx;
  return electronMarkOwnLeadBondFraction * bondLength;
}

/**
 * The commit rule's association reach, as a fraction of a bond length: a charge mark (or radical dot)
 * whose centre lies within this many bond lengths of an atom can be that atom's mark; farther out it
 * floats and the atom is left neutral. See `electronMarkAssociationRadiusPx`.
 */
export const electronMarkAssociationBondFraction = 1.15;

/**
 * How far from an atom of `molecule` commit normalization still associates a mark with it, in px: the
 * larger of `electronMarkAssociationBondFraction` of the default style's bond length (25.3 px at 22 px)
 * and of the molecule's own style bond length (a molecule drawn with longer bonds reaches as far as its
 * bonds). Placement bounds every charge-tool and clearing spot by this, less
 * `electronMarkAssociationSafetyMarginPx`; commit normalization reads the same radius.
 */
export function electronMarkAssociationRadiusPx(molecule?: Pick<MoleculeObject, "style">): number {
  const floor = ChemDraftSyntheticStylePreset.drawing.bondLengthPx * electronMarkAssociationBondFraction;
  return molecule ? Math.max(floor, nativeDrawingStyleFromObjectStyle(molecule.style).bondLengthPx * electronMarkAssociationBondFraction) : floor;
}

/**
 * How far inside `electronMarkAssociationRadiusPx` a placed mark's centre stays, in px: 0.5 px, so
 * floating-point rounding in a later transform or a stored-coordinate round trip cannot carry it past
 * the radius. The usual placement radius (24.3 px) stays inside the default bound (24.8 px).
 */
export const electronMarkAssociationSafetyMarginPx = 0.5;

/**
 * How far past `electronMarkPlacementReachPx` a returned charge-tool spot may read once turned back onto
 * the page, in px: 1e-6, for floating-point rounding in that round trip (some 1e-14 px on a rotated
 * molecule), a millionth of `electronMarkAssociationSafetyMarginPx`'s half pixel.
 */
const electronMarkReachRoundingPx = 1e-6;

/** The farthest a charge-tool or clearing spot's (drawn) centre lies from its owning atom of `molecule`, in px. */
export function electronMarkPlacementReachPx(molecule: Pick<MoleculeObject, "style">): number {
  return electronMarkAssociationRadiusPx(molecule) - electronMarkAssociationSafetyMarginPx;
}

/** Leads within this many px of the best count as equal, so floating-point noise never decides. */
const electronMarkLeadTolerancePx = 0.5;

/** The free space, in px, kept between a placed mark's drawn ink and a bond's drawn ink or an atom label's ink. */
const electronMarkInkClearancePx = 1;

/** One drawn bond part in page coordinates: a stroked polyline (a line, a wavy path) or a filled outline (a wedge, a bold band). */
interface DrawnBondInk {
  bondId: string;
  points: LayoutPoint[];
  closed: boolean;
  /** Half the stroke width drawn along `points` (0 for a filled outline drawn without a stroke). */
  halfWidth: number;
  bounds: LayoutBounds;
}

/**
 * The grid cells `box` overlaps at `cellSize`, or `undefined` when they cannot be walked: a bound not
 * finite, a cell index that is not a safe integer (near 1e18 px, `index + 1 === index`, so a loop over
 * the cells would never end), or more than `maxCells` cells.
 */
function electronMarkGridCellRange(
  box: { left: number; top: number; right: number; bottom: number }, cellSize: number, maxCells: number
): { low: LayoutPoint; high: LayoutPoint } | undefined {
  const low = { x: Math.floor(box.left / cellSize), y: Math.floor(box.top / cellSize) };
  const high = { x: Math.floor(box.right / cellSize), y: Math.floor(box.bottom / cellSize) };
  if (![low.x, low.y, high.x, high.y].every(Number.isSafeInteger)) return undefined;
  // Safe integers: the differences are exact, and every step of a walk over them moves on.
  if (high.x < low.x || high.y < low.y || (high.x - low.x + 1) * (high.y - low.y + 1) > maxCells) return undefined;
  return { low, high };
}

/**
 * What a placed mark's ink must stay clear of on one molecule, in page coordinates: its drawn bonds (the
 * renderer's own fragments, at their stroke widths), its label ink boxes, its atom points and its ring
 * interiors. Built lazily and locally: a query renders only the bonds and plans only the labels near it,
 * each once, so clearing beside one atom of a large molecule does not draw the whole molecule.
 */
class MoleculeInkObstacles {
  private readonly cellSize: number;
  /** Atom ids and bond indices by grid cell of their page position (a bond by every cell its padded path box overlaps). */
  private readonly atomCells = new Map<string, string[]>();
  private readonly bondCells = new Map<string, number[]>();
  /** Bonds too long to grid, or whose cells cannot be counted exactly: every query reads them. */
  private readonly ungriddedBonds: number[] = [];
  /** Atoms whose cell cannot be counted exactly (`electronMarkGridCellRange`): every query reads them. */
  private readonly ungriddedAtoms: string[] = [];
  private readonly atomPoints = new Map<string, LayoutPoint>();
  private readonly atomById = new Map<string, MoleculeAtom>();
  /** Every label of the molecule by atom id, planned in one pass on the first label found near a query. */
  private labelPlans?: Map<string, AtomLabelPlan>;
  /** Whether each atom is drawn with a label (`atomDisplayLabelPlacement`), decided once per atom without planning it. */
  private readonly drawsLabel = new Map<string, boolean>();
  private readonly drawnParts = new Map<number, DrawnBondInk[]>();
  private readonly labelBoxes = new Map<string, LayoutBounds[]>();
  private readonly glyphShapes = new Map<string, AtomLabelClipShape[]>();
  private resolution?: NativeBondOrderResolution;
  private sides?: Map<string, DoubleBondSide>;
  private ringPolygons?: { atomIds: readonly string[]; points: LayoutPoint[] }[];
  private readonly style: NativeDrawingStyle;
  /** How far from its atom a label's ink is looked for. */
  private readonly labelReach: number;
  /** The page box nothing of the molecule a query reads lies beyond (undefined: an atom that cannot be boxed). */
  private readonly reachBox?: { left: number; top: number; right: number; bottom: number };

  constructor(private readonly object: MoleculeObject) {
    this.style = nativeDrawingStyleFromObjectStyle(object.style);
    this.cellSize = Math.max(1, this.style.bondLengthPx * 2);
    this.labelReach = Math.max(this.style.bondLengthPx, this.style.atomLabelFontSizePx * 10);
    for (const atom of object.atoms) {
      const point = transformPointForObject(object, atom);
      this.atomPoints.set(atom.id, point);
      this.atomById.set(atom.id, atom);
      const key = this.cellKey(point.x, point.y);
      if (key === undefined) {
        this.ungriddedAtoms.push(atom.id);
        continue;
      }
      const list = this.atomCells.get(key);
      if (list) list.push(atom.id);
      else this.atomCells.set(key, [atom.id]);
    }
    let widestPad = 0;
    object.bonds.forEach((bond, index) => {
      const a = this.atomPoints.get(bond.fromAtomId), b = this.atomPoints.get(bond.toAtomId);
      if (!a || !b) return;
      // The farthest a bond's ink reaches off its path (`nativeBondFootprintPx` is its whole width).
      const pad = nativeBondFootprintPx(bond, nativeMoleculeBondDrawingStyle(object, bond.id, this.style)) + this.style.bondLengthPx;
      widestPad = Math.max(widestPad, pad);
      const cells = electronMarkGridCellRange(
        { left: Math.min(a.x, b.x) - pad, top: Math.min(a.y, b.y) - pad, right: Math.max(a.x, b.x) + pad, bottom: Math.max(a.y, b.y) + pad },
        this.cellSize, 256);
      if (!cells) {
        this.ungriddedBonds.push(index);
        return;
      }
      const { low, high } = cells;
      for (let x = low.x; x <= high.x; x++) for (let y = low.y; y <= high.y; y++) {
        const key = `${x},${y}`;
        const list = this.bondCells.get(key);
        if (list) list.push(index);
        else this.bondCells.set(key, [index]);
      }
    });
    // Labels are read within `labelReach` of their atom, bonds within their pad of their path.
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity, finite = Number.isFinite(widestPad);
    for (const point of this.atomPoints.values()) {
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) finite = false;
      left = Math.min(left, point.x); right = Math.max(right, point.x);
      top = Math.min(top, point.y); bottom = Math.max(bottom, point.y);
    }
    if (finite && this.atomPoints.size) {
      const pad = Math.max(widestPad, this.labelReach);
      this.reachBox = { left: left - pad, top: top - pad, right: right + pad, bottom: bottom + pad };
    }
  }

  /** Whether anything of the molecule (atom, bond ink, label) can lie within `radius` of `center`: false only when provably not. */
  mayReach(center: LayoutPoint, radius: number): boolean {
    const box = this.reachBox;
    if (!box) return this.object.atoms.length > 0;
    return !(center.x + radius < box.left || center.x - radius > box.right || center.y + radius < box.top || center.y - radius > box.bottom);
  }

  private cellKey(x: number, y: number): string | undefined {
    const cells = electronMarkGridCellRange({ left: x, top: y, right: x, bottom: y }, this.cellSize, 1);
    return cells && `${cells.low.x},${cells.low.y}`;
  }

  /**
   * The grid cells within `radius` of `center`, or `undefined` where they cannot be listed (a point or
   * radius too large to grid exactly, or too many cells): the caller then reads everything.
   */
  private cellsNear(center: LayoutPoint, radius: number): string[] | undefined {
    const cells = electronMarkGridCellRange(
      { left: center.x - radius, top: center.y - radius, right: center.x + radius, bottom: center.y + radius }, this.cellSize, 4096);
    if (!cells) return undefined;
    const { low, high } = cells;
    const keys: string[] = [];
    for (let x = low.x; x <= high.x; x++) for (let y = low.y; y <= high.y; y++) keys.push(`${x},${y}`);
    return keys;
  }

  private bondOrderResolution(): NativeBondOrderResolution {
    return this.resolution ??= nativeBondOrderResolution(this.object.atoms, this.object.bonds);
  }

  /**
   * The atom's label plan (undefined for an atom drawn without one). Whether an atom draws a label is
   * decided for it alone, cheaply; the first atom that does plans every label of the molecule in one
   * `planMoleculeAtomLabels` pass, which later queries share. Planning one atom's label at a time costs a
   * pass over the molecule each (`planMoleculeAtomLabels` with a subset), so a query beside N labelled
   * atoms would cost N passes; this costs one per molecule, and none while no label is near.
   */
  labelPlan(atomId: string): AtomLabelPlan | undefined {
    if (!this.atomDrawsLabel(atomId)) return undefined;
    this.labelPlans ??= new Map(planMoleculeAtomLabels(this.object, this.bondOrderResolution()).map(plan => [plan.atom.id, plan]));
    return this.labelPlans.get(atomId);
  }

  /** Whether the atom is drawn with a label, as `planMoleculeAtomLabels` decides it, without planning it. */
  private atomDrawsLabel(atomId: string): boolean {
    const known = this.drawsLabel.get(atomId);
    if (known !== undefined) return known;
    const atom = this.atomById.get(atomId);
    const draws = atom !== undefined && atomDisplayLabelPlacement(atom, this.object.bonds,
      nativeMoleculeAtomLabelStyle(this.object, atomId, this.style), this.object.atoms, this.bondOrderResolution()) !== undefined;
    this.drawsLabel.set(atomId, draws);
    return draws;
  }

  /**
   * The atom's label glyph ink in the molecule's own unturned frame: each glyph's ink box with its corners
   * rounded to its outline (`atomLabelRunClipShapes`) where this module knows the glyphs, else each run's
   * ink box (`atomLabelInkBoxes`). An oval is kept as the box it is inscribed in. None for an atom drawn
   * without a label.
   */
  glyphsOf(atomId: string): AtomLabelClipShape[] {
    const cached = this.glyphShapes.get(atomId);
    if (cached) return cached;
    const plan = this.labelPlan(atomId);
    const shapes = !plan ? [] : ((plan.fontFamily === plan.drawingStyle.atomLabelFontFamily
      ? atomLabelRunClipShapes(plan.layout.runs, plan.drawingStyle) : undefined)
      ?? atomLabelInkBoxes(plan).map((box): AtomLabelClipShape => ({ box, round: false })))
      .map(shape => ({ ...(shape.radii ? { radii: shape.radii } : {}), round: false,
        box: { x: plan.anchor.x + shape.box.x, y: plan.anchor.y + shape.box.y, width: shape.box.width, height: shape.box.height } }));
    this.glyphShapes.set(atomId, shapes);
    return shapes;
  }

  /**
   * Whether a disc of `reach` centred on the page point `center` (a mark's drawn ink, `electronMarkInkRadius`)
   * comes nearer than `electronMarkInkClearancePx` to any label's glyph ink (`glyphsOf`).
   */
  labelGlyphInkMeets(center: LayoutPoint, reach: number): boolean {
    return this.labelGlyphsNear(center, reach + electronMarkInkClearancePx).meets(center, reach);
  }

  /**
   * The label glyph ink (`glyphsOf`) that can lie within `radius` of the page point `center`, gathered once
   * for many nearby tests: `meets(at, reach)` is `labelGlyphInkMeets` for a disc that stays within `radius`
   * of `center` (its `reach` and `electronMarkInkClearancePx` included).
   */
  labelGlyphsNear(center: LayoutPoint, radius: number): { meets: (at: LayoutPoint, reach: number) => boolean } {
    const shapes = !Number.isFinite(center.x) || !Number.isFinite(center.y) || !this.mayReach(center, radius) ? []
      : this.atomsNear(center, radius + this.labelReach).flatMap(({ id }) => this.glyphsOf(id));
    const object = this.object;
    return { meets: (at, reach) => {
      if (!shapes.length || !Number.isFinite(at.x) || !Number.isFinite(at.y)) return false;
      const gap = reach + electronMarkInkClearancePx;
      const local = inverseTransformPointForObject(object, at);
      for (const shape of shapes) if (pointClipShapeDistance(local, shape) < gap) return true;
      return false;
    } };
  }

  /** The atom's label ink boxes in page coordinates (none for an atom drawn without a label). */
  labelsOf(atomId: string): LayoutBounds[] {
    const cached = this.labelBoxes.get(atomId);
    if (cached) return cached;
    const plan = this.labelPlan(atomId);
    const boxes = !plan ? [] : atomLabelInkBoxes(plan).flatMap(box => inkBoundsForPoints([[0, 0], [1, 0], [0, 1], [1, 1]]
      .map(([u, v]) => transformPointForObject(this.object, {
        x: plan.anchor.x + box.x + u! * box.width, y: plan.anchor.y + box.y + v! * box.height
      }))) ?? []);
    this.labelBoxes.set(atomId, boxes);
    return boxes;
  }

  /** The bond's drawn parts in page coordinates, drawn once. */
  private partsOf(index: number): DrawnBondInk[] {
    const cached = this.drawnParts.get(index);
    if (cached) return cached;
    const bond = this.object.bonds[index]!;
    const parts: DrawnBondInk[] = [];
    const collect = (fragment: PageSvgElementFragment, drawing: NativeDrawingStyle) => {
      const attrs = fragment.attrs;
      const stroke = attrs.stroke === "none" ? 0 : Number(attrs["stroke-width"] ?? drawing.bondStrokeWidthPx) / 2;
      const halfWidth = Number.isFinite(stroke) ? stroke : 0;
      let points: LayoutPoint[] = [];
      let closed = false;
      if (fragment.tag === "line") {
        points = [{ x: Number(attrs.x1), y: Number(attrs.y1) }, { x: Number(attrs.x2), y: Number(attrs.y2) }];
      } else if (fragment.tag === "polygon" && typeof attrs.points === "string") {
        points = attrs.points.trim().split(/\s+/).map(pair => {
          const [x, y] = pair.split(",").map(Number);
          return { x: x!, y: y! };
        });
        closed = true;
      } else if (fragment.tag === "path" && typeof attrs.d === "string") {
        points = svgPathSamplePoints(attrs.d);
        closed = attrs.fill !== undefined && attrs.fill !== "none";
      }
      const page = points.filter(point => Number.isFinite(point.x) && Number.isFinite(point.y))
        .map(point => transformPointForObject(this.object, point));
      const bounds = inkBoundsForPoints(page, halfWidth);
      if (bounds) parts.push({ bondId: bond.id, points: page, closed, halfWidth, bounds });
      for (const child of fragment.children) if (child.kind === "element") collect(child, drawing);
    };
    const from = this.atomById.get(bond.fromAtomId), to = this.atomById.get(bond.toAtomId);
    if (!from || !to) {
      this.drawnParts.set(index, parts);
      return parts;
    }
    const ends = [from.id, to.id].flatMap(atomId => this.labelPlan(atomId) ?? []);
    moleculeBondDrawnFragments(this.object, bond, from, to, new Map(ends.map(plan => [plan.atom.id, plan])),
      this.sides ??= ringInteriorBondSides(this.object), this.bondOrderResolution(), this.style, collect);
    this.drawnParts.set(index, parts);
    return parts;
  }

  /** The drawn parts of every bond whose padded path passes near `center`. */
  bondsNear(center: LayoutPoint, radius: number): DrawnBondInk[] {
    const keys = this.cellsNear(center, radius);
    if (!keys) return this.object.bonds.flatMap((_, index) => this.partsOf(index));
    const indices = new Set(this.ungriddedBonds);
    for (const key of keys) for (const index of this.bondCells.get(key) ?? []) indices.add(index);
    return [...indices].sort((left, right) => left - right).flatMap(index => this.partsOf(index));
  }

  /** The atoms near `center` (within `radius` and a cell, and every atom that cannot be gridded), with their page points. */
  atomsNear(center: LayoutPoint, radius: number): { id: string; point: LayoutPoint }[] {
    const keys = this.cellsNear(center, radius);
    const ids = keys ? [...keys.flatMap(key => this.atomCells.get(key) ?? []), ...this.ungriddedAtoms]
      : [...this.atomPoints.keys()];
    return ids.map(id => ({ id, point: this.atomPoints.get(id)! }));
  }

  /** The label boxes of atoms near enough `center` for their label to reach it. */
  labelsNear(center: LayoutPoint, radius: number): { atomId: string; box: LayoutBounds }[] {
    return this.atomsNear(center, radius + this.labelReach).flatMap(({ id }) => this.labelsOf(id).map(box => ({ atomId: id, box })));
  }

  /**
   * Everything within `radius` of `center` a mark there could meet, gathered once for many nearby tests.
   * Ring interiors are perceived only when read: a test that skips them (`rings: false`) never pays for
   * perceiving every ring of the molecule.
   */
  near(center: LayoutPoint, radius: number): MarkInkObstacleSnapshot {
    const obstacles = this;
    return { bonds: this.bondsNear(center, radius), atoms: this.atomsNear(center, radius),
      labels: this.labelsNear(center, radius), get rings() { return obstacles.rings(); } };
  }

  /** The smallest ring through each ring bond, as page polygons (each ring once), perceived on first use. */
  rings(): { atomIds: readonly string[]; points: LayoutPoint[] }[] {
    if (this.ringPolygons) return this.ringPolygons;
    const seen = new Set<string>();
    this.ringPolygons = [];
    for (const atomIds of smallestRingAtomIdsByBondId(this.object).values()) {
      const key = JSON.stringify([...atomIds].sort());
      if (seen.has(key)) continue;
      seen.add(key);
      const points = atomIds.flatMap(id => this.atomPoints.get(id) ?? []);
      if (points.length >= 3 && points.length === atomIds.length) this.ringPolygons.push({ atomIds, points });
    }
    return this.ringPolygons;
  }
}

/** The obstacles near one place (`MoleculeInkObstacles.near`). */
interface MarkInkObstacleSnapshot {
  bonds: DrawnBondInk[];
  atoms: { id: string; point: LayoutPoint }[];
  labels: { atomId: string; box: LayoutBounds }[];
  rings: { atomIds: readonly string[]; points: LayoutPoint[] }[];
}

const moleculeInkObstacleCache = new WeakMap<MoleculeObject, MoleculeInkObstacles>();

function moleculeInkObstacles(object: MoleculeObject): MoleculeInkObstacles {
  let obstacles = moleculeInkObstacleCache.get(object);
  if (!obstacles) moleculeInkObstacleCache.set(object, obstacles = new MoleculeInkObstacles(object));
  return obstacles;
}

/**
 * How far a point is from a label glyph's ink (`MoleculeInkObstacles.glyphsOf`): a box whose corners are
 * rounded by `radii` (top-left, top-right, bottom-right, bottom-left, each at most half its smaller side),
 * or a plain box. Below zero, or zero, inside it.
 */
function pointClipShapeDistance(point: LayoutPoint, shape: AtomLabelClipShape): number {
  const { box } = shape;
  const right = box.x + box.width, bottom = box.y + box.height;
  if (shape.radii) {
    const [topLeft, topRight, bottomRight, bottomLeft] = shape.radii;
    const corners: [number, number, number, boolean][] = [
      [box.x + topLeft, box.y + topLeft, topLeft, point.x < box.x + topLeft && point.y < box.y + topLeft],
      [right - topRight, box.y + topRight, topRight, point.x > right - topRight && point.y < box.y + topRight],
      [right - bottomRight, bottom - bottomRight, bottomRight, point.x > right - bottomRight && point.y > bottom - bottomRight],
      [box.x + bottomLeft, bottom - bottomLeft, bottomLeft, point.x < box.x + bottomLeft && point.y > bottom - bottomLeft]
    ];
    for (const [x, y, r, inCorner] of corners) if (r > 0 && inCorner) return Math.hypot(point.x - x, point.y - y) - r;
  }
  return Math.hypot(Math.max(box.x - point.x, 0, point.x - right), Math.max(box.y - point.y, 0, point.y - bottom));
}

/** How far a point is from a drawn bond part's ink: below zero inside it. */
function pointDrawnBondInkDistance(point: LayoutPoint, ink: DrawnBondInk): number {
  const { points } = ink;
  if (ink.closed && points.length >= 3 && pointInPolygon(point, points)) return -ink.halfWidth;
  let least = Infinity;
  const count = ink.closed && points.length >= 3 ? points.length : Math.max(1, points.length - 1);
  for (let index = 0; index < count; index++) {
    const a = points[index]!, b = points[(index + 1) % points.length] ?? a;
    least = Math.min(least, distanceToSegment(point, a, points.length === 1 ? a : b));
  }
  return least - ink.halfWidth;
}

/** Which parts of a molecule a mark's ink is tested against (all by default). */
interface MarkInkObstacleFilter {
  bondIds?: ReadonlySet<string>;
  labelAtomIds?: ReadonlySet<string>;
  atomIds?: ReadonlySet<string>;
  /** Ring interiors (by the mark's centre): all of them (the default) or none. */
  rings?: boolean;
}

/**
 * Whether a mark centred on `center` whose drawn ink reaches `reach` from it (`electronMarkInkRadius`)
 * meets a molecule: a drawn bond (at its full width: every line of a double or triple bond, a bold band,
 * a wedge), a label's ink, an atom's point, or (by its centre) a ring interior. Ink nearer than
 * `electronMarkInkClearancePx` counts as meeting.
 */
function electronMarkInkMeetsMolecule(
  obstacles: MoleculeInkObstacles | MarkInkObstacleSnapshot, center: LayoutPoint, reach: number, filter: MarkInkObstacleFilter = {}
): boolean {
  if (!Number.isFinite(center.x) || !Number.isFinite(center.y)) return false;
  const gap = electronMarkInkClearancePx;
  const radius = reach + gap;
  // A snapshot was gathered around the place for a whole search; a molecule is read near this one place.
  const near = obstacles instanceof MoleculeInkObstacles ? obstacles.near(center, radius) : obstacles;
  for (const { atomId, box } of near.labels) {
    if ((!filter.labelAtomIds || filter.labelAtomIds.has(atomId)) && circleBoxDistance(center, box) < radius) return true;
  }
  for (const { id, point } of near.atoms) {
    if ((!filter.atomIds || filter.atomIds.has(id)) && distance(center, point) < reach) return true;
  }
  for (const bond of near.bonds) {
    if (filter.bondIds && !filter.bondIds.has(bond.bondId)) continue;
    if (circleBoxDistance(center, bond.bounds) < radius && pointDrawnBondInkDistance(center, bond) < radius) return true;
  }
  if (filter.rings !== false) {
    for (const ring of near.rings) if (pointInPolygon(center, ring.points)) return true;
  }
  return false;
}

/** A mark of `shape` whose frame is centred on `center` (page coordinates). */
function electronMarkAt<T extends Pick<ElectronMarkObject, "width" | "height">>(shape: T, center: LayoutPoint, rotation?: number): T & { x: number; y: number } {
  return { ...shape, x: center.x - shape.width / 2, y: center.y - shape.height / 2, ...(rotation === undefined ? {} : { rotation }) };
}

/**
 * A spot beside the atom where a mark of `shape` leads by at least `margin` (`lead`, page coordinates)
 * with its drawn ink clear of the molecule (`electronMarkInkMeetsMolecule`: every drawn bond at its full
 * width, every label, every atom, every ring interior) and accepted by `accept`. Never inside a ring.
 *
 * Directions are the bisectors of the gaps between the atom's bonds, largest gap first, then every 15°;
 * along each, the farthest radius that qualifies, from the usual placement radius (the larger of 1.35
 * mark sizes and 0.55 bond lengths) in to a quarter bond length, in 0.5 px steps; with `maxRadius`, from
 * `maxRadius` itself, then each 0.5 px step inside it. The direction farthest from any bond wins; then the longer radius; then the earlier direction. Where no spot leads
 * by `margin` (a crowded atom, or a small bond length), the clear spot with the largest lead instead,
 * for the caller to take only when it beats the spot it has. A lone pair turns to the tangent of its
 * direction; every other mark keeps its rotation.
 */
function electronMarkLeadSpot(input: {
  molecule: MoleculeObject;
  atomId: string;
  shape: ElectronMarkInkShape & { rotation: number };
  margin: number;
  lead: (center: LayoutPoint) => number;
  accept: (center: LayoutPoint, rotation: number) => boolean;
  /** Look only for a spot that leads by the margin (no best-effort spot). */
  marginOnly?: boolean;
  /**
   * Search out to this radius (px; the association reach, `electronMarkPlacementReachPx`) instead of the
   * usual placement radius: clearing's ink-only search, so it reaches as far as placement may. The bound
   * itself is a candidate (less `electronMarkReachRoundingPx`, for the rounding of the stored frame).
   */
  maxRadius?: number;
}): { center: LayoutPoint; rotation: number; meetsMargin: boolean } | undefined {
  const { molecule, atomId, shape, margin } = input;
  const atom = molecule.atoms.find(candidate => candidate.id === atomId);
  if (!atom) return undefined;
  const origin = transformPointForObject(molecule, atom);
  if (!Number.isFinite(origin.x) || !Number.isFinite(origin.y)) return undefined;
  const bondLength = nativeDrawingStyleFromObjectStyle(molecule.style).bondLengthPx;
  // A lone pair or radical dot reaches as far at any turn; a charge is drawn upright.
  const reach = electronMarkInkRadius(shape);
  const neighborAngles = bondedNeighbors(molecule.atoms, molecule.bonds, atomId).map(neighbor => {
    const point = transformPointForObject(molecule, neighbor);
    return normalizeAngle(Math.atan2(point.y - origin.y, point.x - origin.x));
  }).sort((left, right) => left - right);
  const gaps = neighborAngles.map((angle, index) => {
    const next = index === neighborAngles.length - 1 ? neighborAngles[0]! + Math.PI * 2 : neighborAngles[index + 1]!;
    return { gap: next - angle, bisector: normalizeAngle(angle + (next - angle) / 2) };
  }).sort((left, right) => right.gap - left.gap || left.bisector - right.bisector);
  const directions = [...gaps.map(gap => gap.bisector), ...Array.from({ length: 24 }, (_, index) => normalizeAngle(-Math.PI / 2 + index * Math.PI / 12))]
    .filter((angle, index, all) => all.findIndex(other => angularDistance(other, angle) < 1e-9) === index);
  const separation = (angle: number) => neighborAngles.length
    ? minOver(neighborAngles, neighbor => angularDistance(angle, neighbor)) : Math.PI;
  const step = 0.5;
  // Never farther out than the usual placement radius, so the mark stays as near its atom as ever; or,
  // with `maxRadius`, than that: `maxRadius` itself first, then every half-step grid point inside it (the
  // bound is searched in full: 24.8 px at the default style, not the 24.5 px grid point below it).
  const outerRadius = input.maxRadius ?? Math.max(nativeChargeMarkSizePx * 1.35, bondLength * 0.55);
  const outer = Math.floor(outerRadius / step), inner = Math.floor(bondLength * 0.25 / step);
  // The bound itself, less `electronMarkReachRoundingPx`, so a spot there still reads within it once its
  // frame corner is stored and its centre read back (a few 1e-15 px of rounding), then every grid point
  // below it. A bound on the half-pixel grid (25 px for a 25.5 px radius) is searched once, at the bound
  // less that tolerance: the grid point itself, turned through a rotated molecule's cos and sin, reads some
  // 3e-14 px past it.
  const bound = input.maxRadius === undefined ? undefined : input.maxRadius - electronMarkReachRoundingPx;
  const radii: number[] = bound !== undefined && outer >= inner ? [bound] : [];
  for (let index = outer; index >= inner; index--) if (bound === undefined || index * step < bound) radii.push(index * step);
  // Every candidate lies within the outer radius: gather what it could meet once.
  let nearby: MarkInkObstacleSnapshot | undefined;
  const obstacles = () => nearby ??= moleculeInkObstacles(molecule).near(origin, Math.max(outerRadius, outer * step) + reach + electronMarkInkClearancePx);
  let best: { center: LayoutPoint; rotation: number; separation: number; radius: number } | undefined;
  // Where no spot leads by the margin: the clear spot with the largest lead (the earlier on a tie).
  let fallback: { center: LayoutPoint; rotation: number; lead: number } | undefined;
  for (const angle of directions) {
    // Rounded, so bisectors of gaps equal but for floating-point noise tie, and the earlier one wins.
    const rounded = Math.round(separation(angle) * 1e9) / 1e9;
    const rotation = shape.markKind === "lone-pair" ? normalizeAngle(angle + Math.PI / 2) * 180 / Math.PI : shape.rotation;
    for (const radius of radii) {
      if (best && (rounded < best.separation || rounded === best.separation && radius <= best.radius)) break;
      const center = { x: origin.x + Math.cos(angle) * radius, y: origin.y + Math.sin(angle) * radius };
      const lead = input.lead(center);
      if (!(lead >= margin) && (best || input.marginOnly)) continue;
      if (!(lead >= margin) && fallback && !(lead > fallback.lead + electronMarkLeadTolerancePx)) continue;
      if (electronMarkInkMeetsMolecule(obstacles(), center, reach)) continue;
      if (!input.accept(center, rotation)) continue;
      if (lead >= margin) {
        best = { center, rotation, separation: rounded, radius };
        break;
      }
      fallback = { center, rotation, lead };
    }
  }
  if (best) return { center: best.center, rotation: best.rotation, meetsMargin: true };
  return fallback && { center: fallback.center, rotation: fallback.rotation, meetsMargin: false };
}

/**
 * One distinct graph of smallest rings: the union of every shortest path between a ring-closing bond's
 * two ends, with that bond. Stored once, however many ring-closing bonds share it.
 */
interface SmallestRingPaths {
  atomIds: string[];
  /** Its bonds, each once (the ring-closing bonds included): [a, b] indices into `atomIds`, and the bond id. */
  edges: { a: number; b: number; bondId: string }[];
  /**
   * The ring-closing bonds whose graph this is: the bond's index in `edges`, and its first and second
   * atoms' indices. Each is judged by its own shortest paths (two bonds with the same graph may close
   * different rings of it). A graph that is one simple ring (as many bonds as atoms) is that ring for
   * every bond on it, and keeps only its first.
   */
  closings: { edge: number; start: number; end: number }[];
  /** The bonds at each atom (indices into `edges`), built on the first containment test. */
  incident?: number[][];
}

/** What `smallestRingsThroughBonds` keeps: its distinct graphs, and how many edge entries they hold. */
interface SmallestRingsThroughBonds {
  atomIds: Set<string>;
  contains: (point: LayoutPoint, pointOf: (atomId: string) => LayoutPoint | undefined) => boolean;
  graphs: readonly SmallestRingPaths[];
}

/**
 * Every smallest ring through each of the bonds `bondIds` names in `object`, where several tie (a
 * diagonal added across a four-membered ring A-B-C-D closes both A-B-C and A-C-D) each of them.
 * `atomIds` holds every atom on any of them. `contains(point, pointOf)` says whether a point lies inside
 * (by the even-odd rule `pointInPolygon` uses) any one of them, drawn through `pointOf`; a ring with an
 * atom `pointOf` cannot place counts as none.
 *
 * The rings are never listed: tied rings can number 2^k (k diamonds in a row), and listing a bounded
 * few made the answer depend on atom id order. Instead each bond's graph of shortest paths is kept, and
 * `contains` carries the parity of a ray's crossings along it (a ring's parity is the sum of its
 * edges'), so every tied ring is judged, exactly, in time linear in that graph. Each distinct graph
 * (by its set of bonds) is stored once: a 1,024-atom ring with 512 of its bonds added keeps one graph,
 * not one per bond. Nothing recurses: one breadth-first search from each end per ring-closing bond,
 * stopped at the ring's size; bridges, found in one pass, are skipped without a search.
 */
function smallestRingsThroughBonds(object: MoleculeRingGraph, bondIds: ReadonlySet<string>): SmallestRingsThroughBonds {
  const atomIds = new Set<string>();
  const graphs: SmallestRingPaths[] = [];
  const contains = (point: LayoutPoint, pointOf: (atomId: string) => LayoutPoint | undefined) =>
    graphs.some(graph => smallestRingPathsContain(graph, point, pointOf));
  const result = { atomIds, contains, graphs };
  const bonds = object.bonds.filter(bond => bondIds.has(bond.id) && bond.fromAtomId !== bond.toAtomId);
  if (!bonds.length || object.atoms.length < 3) return result;
  const adjacency = moleculeRingAdjacency(object);
  const bridges = moleculeBridgeBondIds(adjacency);
  // Distances from `start` along bonds other than `excluded`, out to `limit` (Infinity: until `goal` is met), in breadth-first order.
  const distancesFrom = (start: string, excluded: string, goal: string, limit: number) => {
    const distances = new Map([[start, 0]]);
    const queue = [start];
    let reach = limit;
    for (let index = 0; index < queue.length; index++) {
      const atomId = queue[index]!;
      const next = distances.get(atomId)! + 1;
      if (next > reach) break;
      for (const edge of adjacency.get(atomId) ?? []) {
        if (edge.bondId === excluded || distances.has(edge.atomId)) continue;
        distances.set(edge.atomId, next);
        if (edge.atomId === goal) reach = Math.min(reach, next);
        queue.push(edge.atomId);
      }
    }
    return distances;
  };
  // Each distinct graph by its bonds (JSON of the sorted ids: no id, whatever it holds, can make two sets alike).
  const byBonds = new Map<string, SmallestRingPaths>();
  for (const bond of bonds) {
    if (bridges.has(bond.id) || !adjacency.has(bond.fromAtomId) || !adjacency.has(bond.toAtomId)) continue;
    const fromStart = distancesFrom(bond.fromAtomId, bond.id, bond.toAtomId, Infinity);
    const length = fromStart.get(bond.toAtomId);
    // A second bond between the same two atoms makes no ring of three or more (and so two new bonds
    // between one pair never both close one).
    if (length === undefined || length < 2) continue;
    const fromEnd = distancesFrom(bond.toAtomId, bond.id, bond.fromAtomId, length);
    // An atom lies on a smallest ring through the bond exactly when its distances from the two ends sum to the ring's path length.
    const onPaths: string[] = [];
    for (const [atomId, a] of fromStart) {
      const b = fromEnd.get(atomId);
      if (b === undefined || a + b !== length) continue;
      atomIds.add(atomId);
      onPaths.push(atomId);
    }
    // The bonds of its shortest paths: each from an atom one step nearer the first atom, and the bond itself.
    const edges: { from: string; to: string; bondId: string }[] = [{ from: bond.toAtomId, to: bond.fromAtomId, bondId: bond.id }];
    for (const atomId of onPaths) {
      const step = fromStart.get(atomId)! + 1;
      for (const edge of adjacency.get(atomId) ?? []) {
        if (edge.bondId === bond.id || fromStart.get(edge.atomId) !== step) continue;
        const b = fromEnd.get(edge.atomId);
        if (b !== undefined && step + b === length) edges.push({ from: atomId, to: edge.atomId, bondId: edge.bondId });
      }
    }
    const key = JSON.stringify(edges.map(edge => edge.bondId).sort());
    let graph = byBonds.get(key);
    if (!graph) {
      const index = new Map(onPaths.map((atomId, position) => [atomId, position]));
      graph = { atomIds: onPaths, edges: edges.map(edge => ({ a: index.get(edge.from)!, b: index.get(edge.to)!, bondId: edge.bondId })), closings: [] };
      byBonds.set(key, graph);
      graphs.push(graph);
    } else if (graph.edges.length === graph.atomIds.length) {
      // One simple ring: the only ring through any of its bonds.
      continue;
    }
    const edge = graph.edges.findIndex(candidate => candidate.bondId === bond.id);
    const ends = graph.edges[edge]!;
    // Stored as the graph's first bond found it; read from this bond's own first atom.
    const [start, end] = graph.atomIds[ends.b] === bond.fromAtomId ? [ends.b, ends.a] : [ends.a, ends.b];
    graph.closings.push({ edge, start, end });
  }
  return result;
}

/**
 * Whether a page point lies inside any ring a bond added between `before` and `after` closed (every
 * smallest ring through each added bond, ties included), by the even-odd rule, with `after`'s atoms
 * where they are drawn: the test `electronMarksClearingNewNeighbors` moves a mark out of a new ring by.
 */
export function pointInsideRingsClosedByNewBonds(before: MoleculeObject, after: MoleculeObject, point: LayoutPoint): boolean {
  const oldBondIds = new Set(before.bonds.map(bond => bond.id));
  const placed = new Map(after.atoms.map(atom => [atom.id, transformPointForObject(after, atom)]));
  return smallestRingsThroughBonds(after, new Set(after.bonds.filter(bond => !oldBondIds.has(bond.id)).map(bond => bond.id)))
    .contains(point, id => placed.get(id));
}

/** How many shortest-path graphs and edge entries the rings closed by `after`'s new bonds are kept as (a storage measure, for tests). */
export function ringsClosedByNewBondsStorage(before: MoleculeObject, after: MoleculeObject): { graphs: number; closings: number; edges: number } {
  const oldBondIds = new Set(before.bonds.map(bond => bond.id));
  const { graphs } = smallestRingsThroughBonds(after, new Set(after.bonds.filter(bond => !oldBondIds.has(bond.id)).map(bond => bond.id)));
  return { graphs: graphs.length, closings: graphs.reduce((sum, graph) => sum + graph.closings.length, 0),
    edges: graphs.reduce((sum, graph) => sum + graph.edges.length, 0) };
}

/** Whether `a` to `b`, as the edge from `a` to `b` of a polygon, toggles `pointInPolygon`'s even-odd test for `point`. */
function polygonEdgeCrossesRay(point: LayoutPoint, a: LayoutPoint, b: LayoutPoint): boolean {
  // `pointInPolygon` reads each edge as (prior, current): the same arithmetic, so the same answer.
  return (b.y > point.y) !== (a.y > point.y) && point.x <= ((a.x - b.x) * (point.y - b.y)) / (a.y - b.y) + b.x;
}

/**
 * Whether `point` lies inside any ring of `graph` through one of its ring-closing bonds: a shortest path
 * from the bond's first atom to its second, closed by the bond back from the second to the first, read as
 * a polygon in that order. Every atom of the graph lies on such a path (the graph is the bond's own), so a
 * breadth-first search from the first atom without the bond orders the paths' edges; each atom carries
 * the parities (bit 1 even, bit 2 odd) of ray crossings along the paths that reach it. Linear in the
 * graph per ring-closing bond.
 */
function smallestRingPathsContain(
  graph: SmallestRingPaths, point: LayoutPoint, pointOf: (atomId: string) => LayoutPoint | undefined
): boolean {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return false;
  const points = graph.atomIds.map(pointOf);
  const incident = graph.incident ??= (() => {
    const lists: number[][] = graph.atomIds.map(() => []);
    graph.edges.forEach((edge, index) => {
      lists[edge.a]!.push(index);
      lists[edge.b]!.push(index);
    });
    return lists;
  })();
  const count = graph.atomIds.length;
  const distances = new Int32Array(count);
  const parities = new Uint8Array(count);
  const order = new Int32Array(count);
  for (const { edge: closing, start, end } of graph.closings) {
    const startPoint = points[start], endPoint = points[end];
    if (!startPoint || !endPoint) continue;
    distances.fill(-1);
    parities.fill(0);
    distances[start] = 0;
    order[0] = start;
    parities[start] = polygonEdgeCrossesRay(point, endPoint, startPoint) ? 2 : 1;
    let length = 1;
    for (let position = 0; position < length; position++) {
      const from = order[position]!;
      const next = distances[from]! + 1;
      const reached = parities[from]!;
      const a = points[from];
      for (const edgeIndex of incident[from]!) {
        if (edgeIndex === closing) continue;
        const edge = graph.edges[edgeIndex]!;
        const to = edge.a === from ? edge.b : edge.a;
        if (distances[to] === -1) {
          distances[to] = next;
          order[length++] = to;
        }
        if (distances[to] !== next) continue;
        const b = points[to];
        if (!reached || !a || !b) continue;
        parities[to] = parities[to]! | (polygonEdgeCrossesRay(point, a, b) ? ((reached & 1) << 1) | (reached >> 1) : reached);
      }
    }
    if ((parities[end]! & 2) !== 0) return true;
  }
  return false;
}

/**
 * The atoms on every ring a bond added between `before` and `after` closed (every smallest ring through
 * each added bond, ties included: a diagonal across a four-membered ring closes two triangles, and all
 * four atoms are listed), in `after`'s atom order. A mark one of them owns can lie inside that ring
 * although its atom gained no bond: pass each of these atoms to `electronMarksClearingNewStructure` as
 * well as the atoms that gained a bond, and that call moves the mark out of the new ring.
 */
export function atomIdsOnRingsClosedByNewBonds(before: MoleculeObject, after: MoleculeObject): string[] {
  const oldBondIds = new Set(before.bonds.map(bond => bond.id));
  const { atomIds: onRing } = ringsClosedByBonds(after, after.bonds.filter(bond => !oldBondIds.has(bond.id)).map(bond => bond.id));
  return after.atoms.filter(atom => onRing.has(atom.id)).map(atom => atom.id);
}

/**
 * The rings `smallestRingsThroughBonds` finds through the bonds `bondIds` of `after`, kept for that molecule
 * object and those bonds: a commit asks for the atoms on the rings a new bond closed
 * (`atomIdsOnRingsClosedByNewBonds`), then clears the marks of those atoms out of the same rings
 * (`electronMarksClearingNewStructure`), and the rings are perceived once for both.
 */
const ringsClosedByBondsCache = new WeakMap<MoleculeObject, { key: string; rings: SmallestRingsThroughBonds }>();
function ringsClosedByBonds(after: MoleculeObject, bondIds: readonly string[]): SmallestRingsThroughBonds {
  const key = JSON.stringify(bondIds);
  const cached = ringsClosedByBondsCache.get(after);
  if (cached?.key === key) return cached.rings;
  const rings = smallestRingsThroughBonds(after, new Set(bondIds));
  ringsClosedByBondsCache.set(after, { key, rings });
  return rings;
}

/** Clear marks covered by atoms, labels and bonds added to the graph, or lying inside a ring that
 * an added bond closed (every smallest ring through each added bond, ties included). A mark with no clear place
 * keeps its position. Coverage is tested on the mark's frame against each bond's path, and on the
 * mark's drawn ink (`electronMarkInkRadius`) against each bond's drawn ink at its full width (every
 * line of a double or triple bond, a bold band, a wedge) and each label's ink, with
 * `electronMarkInkClearancePx` to spare.
 *
 * Each candidate is judged by its lead: the distance from its centre to the nearest other atom on
 * the page (every molecule; `after` stands in for its own id in `objects`) less the distance to the
 * owning atom. A candidate is refused where its ink meets any atom label of `after` or any other
 * molecule on the page. When the best candidate leads by less than `electronMarkOwnLeadMarginPx`, or
 * touches the graph, a spot whose ink is clear of the whole graph and that leads by more
 * (`electronMarkLeadSpot`) is taken instead: one whose frame also keeps off the new bonds' paths
 * first; for a charge, failing that, one that leads by the margin with only its ink clear (in a 120°
 * gap between bonds an 18 px frame cannot clear both and lead by the margin). Such a charge, ink
 * clear and leading by the margin, is not moved again for its frame. A moved mark whose lead is not
 * clearly positive (at most 0.5 px) gets an explicit anchor on its owning atom, so an exact tie
 * cannot hand it to the neighbour later. No mark is moved farther from its owning atom than
 * `electronMarkPlacementReachPx` (the radius within which commit normalization still associates it,
 * less 0.5 px); a mark with no clear place within it keeps its position.
 *
 * A ring closed around an atom that gained no bond: see `atomIdsOnRingsClosedByNewBonds`. */
export function electronMarksClearingNewNeighbors(
  before: MoleculeObject, after: MoleculeObject, atomId: string,
  objects: readonly DocumentObject[], pageWidth: number, pageHeight: number,
  ownedMarkIds: ReadonlySet<string>
): ElectronMarkObject[] {
  return electronMarksClearingNewStructure(before, after, new Map([[atomId, ownedMarkIds]]), objects, pageWidth, pageHeight);
}

/**
 * `electronMarksClearingNewNeighbors` for several atoms of one edit at once: `ownedByAtom` maps each atom
 * to clear (an atom that gained a bond, or one on a ring a new bond closed) to the ids of the marks it
 * owns, cleared in the map's order, each atom seeing the marks the ones before it moved. Everything that
 * depends on the edit alone (the new atoms, bonds and rings, the drawn ink, every atom's position, its
 * neighbours and the other molecules) is gathered once, so the work grows with the molecule, not with the
 * molecule times the atoms cleared. Returns every moved mark, once, as it was last placed.
 */
export function electronMarksClearingNewStructure(
  before: MoleculeObject, after: MoleculeObject, ownedByAtom: ReadonlyMap<string, ReadonlySet<string>>,
  objects: readonly DocumentObject[], pageWidth: number, pageHeight: number
): ElectronMarkObject[] {
  // Each atom's marks in page order, read in one pass over the page.
  const atomsOfMark = new Map<string, string[]>();
  for (const [atomId, ids] of ownedByAtom) for (const id of ids) atomsOfMark.set(id, [...(atomsOfMark.get(id) ?? []), atomId]);
  const marksOfAtom = new Map<string, ElectronMarkObject[]>();
  const seen = new Set<string>();
  for (const object of objects) {
    if (object.type !== "electron-mark" || seen.has(object.id)) continue;
    seen.add(object.id);
    for (const atomId of atomsOfMark.get(object.id) ?? []) marksOfAtom.set(atomId, [...(marksOfAtom.get(atomId) ?? []), object]);
  }
  if (!marksOfAtom.size) return [];
  const oldIds = new Set(before.atoms.map(atom => atom.id));
  const added = after.atoms.filter(atom => !oldIds.has(atom.id));
  const addedIds = new Set(added.map(atom => atom.id));
  const oldBondIds = new Set(before.bonds.map(bond => bond.id));
  const bonds = after.bonds.filter(bond => !oldBondIds.has(bond.id));
  if (!added.length && !bonds.length) return [];
  // The drawn ink of the molecule (every bond at its full drawn width, every label), built on first use.
  // Its labels are planned in one pass over the molecule, once, and only when a label is near.
  let obstacles: MoleculeInkObstacles | undefined;
  const ink = () => obstacles ??= moleculeInkObstacles(after);
  // The new atoms' label glyph boxes, found on first use.
  let addedLabels: { left: number; right: number; top: number; bottom: number }[] | undefined;
  const labelBoxes = () => addedLabels ??= added.flatMap(atom => ink().labelPlan(atom.id) ?? []).map(plan => {
    const glyph = atomLabelGlyphBounds(plan);
    const corners = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([u, v]) => transformPointForObject(after, {
      x: plan.anchor.x + glyph.x + u! * glyph.width, y: plan.anchor.y + glyph.y + v! * glyph.height
    }));
    return { left: Math.min(...corners.map(p => p.x)), right: Math.max(...corners.map(p => p.x)),
      top: Math.min(...corners.map(p => p.y)), bottom: Math.max(...corners.map(p => p.y)) };
  });
  const frame = (mark: ElectronMarkObject) => {
    const center = electronMarkCenter(mark), half = electronMarkFrameHalfExtents(mark);
    return { left: center.x - half.halfWidth, right: center.x + half.halfWidth,
      top: center.y - half.halfHeight, bottom: center.y + half.halfHeight };
  };
  const intersects = (a: ReturnType<typeof frame>, b: ReturnType<typeof frame>) =>
    a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  const segmentHits = (box: ReturnType<typeof frame>, a: LayoutPoint, b: LayoutPoint) => {
    let lo = 0, hi = 1;
    for (const [start, delta, min, max] of [[a.x, b.x - a.x, box.left - 1, box.right + 1], [a.y, b.y - a.y, box.top - 1, box.bottom + 1]]) {
      if (Math.abs(delta!) < 1e-10) { if (start! < min! || start! > max!) return false; continue; }
      const t1 = (min! - start!) / delta!, t2 = (max! - start!) / delta!;
      lo = Math.max(lo, Math.min(t1, t2)); hi = Math.min(hi, Math.max(t1, t2));
      if (lo > hi) return false;
    }
    return true;
  };
  // The rings the new bonds closed (every smallest ring through each, ties included: a diagonal closes
  // two triangles), perceived on first use only.
  let rings: ReturnType<typeof smallestRingsThroughBonds> | undefined;
  const newRings = () => rings ??= ringsClosedByBonds(after, bonds.map(bond => bond.id));
  const insideNewRing = (center: LayoutPoint) => bonds.length > 0 && newRings().contains(center, id => placedById.get(id));
  const newBondIds = new Set(bonds.map(bond => bond.id));
  const newStructure: MarkInkObstacleFilter = { bondIds: newBondIds, labelAtomIds: addedIds, atomIds: addedIds, rings: false };
  // The mark's drawn ink meets a new bond's drawn ink (an outer line of a double or triple bond, a bold
  // band, a wedge), a new label's ink or a new atom, or its centre lies in a ring a new bond closed.
  const inkCovered = (mark: ElectronMarkObject) =>
    insideNewRing(electronMarkCenter(mark)) ||
    electronMarkInkMeetsMolecule(ink(), electronMarkCenter(mark), electronMarkInkRadius(mark), newStructure);
  // Its frame meets a new atom, a new label or a new bond's path.
  const frameCovered = (mark: ElectronMarkObject) => {
    const box = frame(mark);
    if (labelBoxes().some(label => intersects(box, label))) return true;
    if (added.some(atom => { const p = transformPointForObject(after, atom); return p.x >= box.left && p.x <= box.right && p.y >= box.top && p.y <= box.bottom; })) return true;
    return bonds.some(bond => {
      const a = placedById.get(bond.fromAtomId), b = placedById.get(bond.toAtomId);
      return a && b && segmentHits(box, a, b);
    });
  };
  // A candidate clears both, so the frame, the click target, stays off the new bonds where it can.
  const coveredStrictly = (mark: ElectronMarkObject) => inkCovered(mark) || frameCovered(mark);
  const placed = after.atoms.map(atom => transformPointForObject(after, atom));
  const indexById = new Map<string, number>();
  after.atoms.forEach((atom, index) => { if (!indexById.has(atom.id)) indexById.set(atom.id, index); });
  const placedById = new Map(after.atoms.map((atom, index) => [atom.id, placed[index]!]));
  let allRings: LayoutPoint[][] | undefined;
  const ringInteriors = () => allRings ??= [...new Map([...smallestRingAtomIdsByBondId(after).values()]
    .map(ids => [JSON.stringify([...ids].sort()), ids] as const)).values()]
    .map(ids => ids.flatMap(id => placedById.get(id) ?? []))
    .filter(points => points.length >= 3);
  // Clear of every bond (its path under the frame, its drawn ink under the ink), atom, label and ring interior.
  const clearOfGraph = (mark: ElectronMarkObject) => {
    const box = frame(mark);
    return !ringInteriors().some(points => pointInPolygon({ x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 }, points)) &&
      !placed.some(p => p.x >= box.left && p.x <= box.right && p.y >= box.top && p.y <= box.bottom) &&
      !after.bonds.some(bond => {
        const a = placedById.get(bond.fromAtomId), b = placedById.get(bond.toAtomId);
        return a && b && segmentHits(box, a, b);
      }) &&
      !electronMarkInkMeetsMolecule(ink(), electronMarkCenter(mark), electronMarkInkRadius(mark));
  };
  // Never onto an atom label (old or new), or onto another molecule on the page.
  const labelsOnly: MarkInkObstacleFilter = { bondIds: new Set(), atomIds: new Set(), rings: false };
  const otherMolecules = objects.filter((object): object is MoleculeObject => object.type === "molecule" && object.id !== after.id);
  const clearOfLabelsAndOthers = (mark: ElectronMarkObject) => {
    const center = electronMarkCenter(mark), reach = electronMarkInkRadius(mark);
    return !electronMarkInkMeetsMolecule(ink(), center, reach, labelsOnly) &&
      !otherMolecules.some(molecule => electronMarkInkMeetsMolecule(moleculeInkObstacles(molecule), center, reach));
  };
  // The other molecules' atoms, for the lead (gathered once, for every atom cleared).
  let otherMoleculeAtoms: LayoutPoint[] | undefined;
  const otherMoleculePoints = () => otherMoleculeAtoms ??=
    otherMolecules.flatMap(object => object.atoms.map(atom => transformPointForObject(object, atom)));
  // Each atom's bonded neighbours, in bond order (as `bondedNeighbors` lists them), for the lead margin.
  let neighbors: number[][] | undefined;
  const neighborsOf = (index: number) => {
    if (!neighbors) {
      const lists: number[][] = after.atoms.map(() => []);
      for (const bond of after.bonds) {
        const from = indexById.get(bond.fromAtomId), to = indexById.get(bond.toAtomId);
        if (from === undefined || to === undefined) continue;
        lists[from]!.push(to);
        if (to !== from) lists[to]!.push(from);
      }
      neighbors = lists;
    }
    return neighbors[index]!;
  };
  // `electronMarkOwnLeadMarginPx`, read from the neighbours gathered once.
  const marginOf = (index: number) => {
    const atom = after.atoms[index]!;
    const lengths = neighborsOf(index).map(neighbor => distance(atom, after.atoms[neighbor]!))
      .filter(length => Number.isFinite(length) && length > 0);
    const bondLength = lengths.length ? lengths.reduce((sum, length) => sum + length, 0) / lengths.length
      : nativeDrawingStyleFromObjectStyle(after.style).bondLengthPx;
    return electronMarkOwnLeadBondFraction * bondLength;
  };
  const placementReach = electronMarkPlacementReachPx(after);
  let working = [...objects];
  const movedById = new Map<string, ElectronMarkObject>();
  for (const atomId of ownedByAtom.keys()) {
    const marks = marksOfAtom.get(atomId);
    if (!marks) continue;
    const ownIndex = indexById.get(atomId);
    const ownPoint = ownIndex === undefined ? undefined : placed[ownIndex];
    // Every atom on the page but the owner, for the lead.
    const leadAt = (center: LayoutPoint) => {
      if (!ownPoint) return Infinity;
      let nearest = Infinity;
      for (let index = 0; index < placed.length; index++) if (index !== ownIndex) nearest = Math.min(nearest, distance(center, placed[index]!));
      for (const point of otherMoleculePoints()) nearest = Math.min(nearest, distance(center, point));
      return nearest - distance(center, ownPoint);
    };
    const lead = (mark: ElectronMarkObject) => leadAt(electronMarkCenter(mark));
    const margin = ownIndex === undefined ? electronMarkOwnLeadMarginPx(after, atomId) : marginOf(ownIndex);
    // Covered by the new structure: by its ink, or by its frame. A charge whose ink is clear and that leads
    // its own atom by the margin is where clearing would put it (near the atom, its frame can reach over a
    // bond between them), so its frame alone does not move it.
    const covered = (mark: ElectronMarkObject) => inkCovered(mark) ||
      frameCovered(mark) && !(mark.markKind === "charge" && ownPoint && lead(mark) >= margin);
    for (const mark of marks) {
      if (!covered(mark)) continue;
      const others = working.filter((object): object is ElectronMarkObject => object.type === "electron-mark" && object.id !== mark.id);
      const candidates: { center: LayoutPoint; rotation: number }[] = [];
      if (mark.markKind !== "lone-pair") {
        const center = nativeChargePlacementPointForAtom(after, atomId, working, pageWidth, pageHeight, mark);
        if (center) candidates.push({ center, rotation: mark.rotation });
      }
      const without = working.filter(object => object.id !== mark.id);
      for (let i = -1; i < 24; i++) {
        const plan = lonePairPlacementPlanForAtom(after, atomId, without, pageWidth, pageHeight, i < 0 ? undefined : i * Math.PI / 12);
        if (plan) candidates.push({ center: plan.center, rotation: mark.markKind === "lone-pair" ? plan.rotation : mark.rotation });
      }
      // A crowded atom (a spiro centre has four bonds) may leave room only a little further out, never
      // beyond the association reach (`fits` refuses those).
      const origin = ownPoint;
      if (origin) {
        const bondLength = nativeDrawingStyleFromObjectStyle(after.style).bondLengthPx;
        for (const scale of [1, 1.25, 1.5]) {
          for (let i = 0; i < 24; i++) {
            const angle = i * Math.PI / 12;
            candidates.push({ center: { x: origin.x + Math.cos(angle) * bondLength * scale, y: origin.y + Math.sin(angle) * bondLength * scale },
              rotation: mark.markKind === "lone-pair" ? ((angle + Math.PI / 2) * 180 / Math.PI) % 360 : mark.rotation });
          }
        }
      }
      // On the page, within the association reach of the owning atom (`electronMarkPlacementReachPx`, with
      // `electronMarkReachRoundingPx` to spare for floating-point rounding: a spot searched at the bound of a
      // rotated molecule reads some 1e-14 px past it; farther out the mark would float at commit and leave its
      // atom's charge behind; the 0.5 px safety margin still separates it from the radius), clear of the new
      // structure, and off the other marks, the labels and the other molecules.
      // `strictly`: its frame and ink off the new structure; false: as `covered` judges it; "ink": its ink alone.
      const fits = (next: ElectronMarkObject, strictly: boolean | "ink" = true) => {
        const box = frame(next);
        return !(box.left < 0 || box.top < 0 || box.right > pageWidth || box.bottom > pageHeight ||
          !(ownPoint && distance(electronMarkCenter(next), ownPoint) <= placementReach + electronMarkReachRoundingPx) ||
          (strictly === "ink" ? inkCovered(next) : strictly ? coveredStrictly(next) : covered(next)) ||
          others.some(other => intersects(box, frame(other))) || !clearOfLabelsAndOthers(next));
      };
      // Candidates clear of the new structure, on the page, off the other marks, the atom labels and the
      // other molecules. A place clear of every bond, atom and ring interior (an old ring beside a spiro
      // centre too) wins; within each tier, the largest lead, the earliest candidate among leads within
      // the tolerance of it. A place nearer another atom than its own is taken only when nothing in the
      // tier does better.
      const clear: ElectronMarkObject[] = [], crowded: ElectronMarkObject[] = [];
      for (const candidate of candidates) {
        const next = { ...mark, x: candidate.center.x - mark.width / 2, y: candidate.center.y - mark.height / 2, rotation: candidate.rotation };
        if (!fits(next)) continue;
        (clearOfGraph(next) ? clear : crowded).push(next);
      }
      const tier = clear.length ? clear : crowded;
      const leads = tier.map(lead);
      const best = maxOver(leads, value => value);
      const index = leads.findIndex(value => value >= best - electronMarkLeadTolerancePx);
      let chosen = tier[index];
      let chosenLead = leads[index] ?? -Infinity;
      if (!chosen || chosenLead < margin || !clear.length) {
        // Short of the margin (a ring atom with a group leaves only spots as near the group at the usual
        // radius), or touching the graph: nearer the atom, between its bonds, when such a spot is clear.
        // First with the frame off the new bonds' paths too; then, for a spot that leads by the margin,
        // with only its ink clear (in a 120° gap an 18 px frame cannot clear both bonds and lead by it).
        const search = (strictly: boolean | "ink") => electronMarkLeadSpot({ molecule: after, atomId, shape: mark, margin, lead: leadAt,
          accept: (center, rotation) => fits(electronMarkAt(mark, center, rotation), strictly),
          // The ink-only search reaches out to the association reach itself, as `fits` bounds every spot.
          ...(strictly === "ink" ? { maxRadius: placementReach } : {}) });
        const strict = search(true);
        // Only a charge says which atom it belongs to by where it sits; other marks keep the frame rule.
        const loose = strict?.meetsMargin || mark.markKind !== "charge" ? undefined : search(false);
        // Where no spot within the reach keeps its frame off the new bonds (a spiro centre: in a 60° gap
        // between the two rings an 18 px frame clears both bonds only past 25 px), any mark (a charge, a
        // radical dot, a lone pair) takes the spot within it whose ink keeps clear of the whole graph and
        // leads most, rather than stay inside a ring or move past the reach; it gets an explicit anchor below.
        // Taken only over nothing, or over a place whose ink meets the graph (inside a ring).
        const inkOnly = strict || loose
          || chosen && !electronMarkInkMeetsMolecule(ink(), electronMarkCenter(chosen), electronMarkInkRadius(chosen)) ? undefined : search("ink");
        const spot = loose?.meetsMargin ? loose : strict ?? loose ?? inkOnly;
        // A spot clear of the whole graph beats a crowded one; otherwise only a larger lead wins.
        const spotLead = spot ? leadAt(spot.center) : -Infinity;
        if (spot && (!chosen || !clear.length || spot === inkOnly || spotLead > chosenLead + electronMarkLeadTolerancePx)) {
          chosen = electronMarkAt(mark, spot.center, spot.rotation);
          chosenLead = spotLead;
        }
      }
      if (chosen) {
        // Not clearly nearer its own atom: store the owner, so a tie never resolves to the neighbour.
        const placedMark: ElectronMarkObject = chosenLead > electronMarkLeadTolerancePx ? chosen
          : { ...chosen, anchor: { kind: "atom", objectId: after.id, atomId }, atomAssociation: "explicit" };
        movedById.set(mark.id, placedMark);
        working = working.map(object => object.id === mark.id ? placedMark : object);
      }
    }
  }
  return [...movedById.values()];
}

/**
 * The sign the charge tool is about to place (no mark yet): its charge, and its style and radical dot as
 * the mark will carry them. Its drawn size and the label its atom draws once charged both follow it: a
 * circled 2+ reaches 8.31 px from its centre where a circled +1 reaches 6.51 px, and a radical ion's dot
 * changes its atom's hydrogens.
 */
export type NativeChargePlacementSign = { charge: number } & Partial<Pick<ElectronMarkObject, "chargeStyle" | "radical">> & {
  /**
   * The atom already counts this sign (its `formalCharge` and `markCharge`, and a radical ion's
   * `markRadicals`): a missing mark drawn back for the charge the document stores. Its label is judged as
   * the atom draws it now, never with the charge added a second time (an N- drawn as N2-).
   */
  alreadyCounted?: boolean;
};

/** The atom tool and import use the same open bond-growth slot and label-placement policy.
 * Keep this module independent of container decoders so importers can reuse it directly.
 * `objects` is the page's object list, or an index of it (the same point, read in less time).
 * Without `mark` (the charge tool, or import drawing a missing mark), `sign` is the mark about to be
 * placed: +1 in the default style when omitted (import passes `alreadyCounted`: the atom stores that charge).
 * With `mark`, the point returned is the centre read back from the frame stored for it
 * (`electronMarkFrameOnPage`), the centre placement judged. */
export function nativeChargePlacementPointForAtom(
  molecule: MoleculeObject,
  atomId: string,
  objects: ElectronMarkPlacementSource,
  pageWidth: number,
  pageHeight: number,
  mark?: ElectronMarkObject,
  sign?: NativeChargePlacementSign
): LayoutPoint | undefined {
  return chargePlacementPointForAtom(molecule, atomId, objects, pageWidth, pageHeight, mark, true, sign);
}

/**
 * The charge tool's slot as it was before the own-atom lead (ChemDraft 1.2.5 and earlier): the scored
 * spot, judged by `molecule` alone (and the charge marks of `objects`, as the score always read them),
 * never moved for its lead or for another molecule. Legacy CDXML imports put radical dots there;
 * recognising such a dot must not depend on what else now sits on the page.
 */
export function nativeLegacyChargeSlotPointForAtom(
  molecule: MoleculeObject,
  atomId: string,
  objects: ElectronMarkPlacementSource,
  pageWidth: number,
  pageHeight: number
): LayoutPoint | undefined {
  return chargePlacementPointForAtom(molecule, atomId, objects, pageWidth, pageHeight, undefined, false);
}

/**
 * `nativeChargePlacementPointForAtom`, with the own-atom lead (`electronMarkOwnLeadMarginPx`) checked
 * for a charge (`leadCheck`): a spot that does not lead its neighbours by the margin, or whose ink meets
 * a label by glyph ink, is replaced by one that does not, near the atom between its bonds, when there
 * is one clear of the drawing (`placeElectronMarkForAtom`). The charge tool (no `mark`) measures the
 * sign it applies (`sign`: a 2+ is drawn larger than a +1) and judges labels on the molecule as it will
 * be drawn with it (`moleculeWithMarkCharge`), so the sign keeps clear of the "C" a charged ring carbon
 * draws and the NH3 or H2O a charged terminal heteroatom draws. A radical dot's first placement keeps
 * the scored spot, unchecked.
 */
function chargePlacementPointForAtom(
  molecule: MoleculeObject,
  atomId: string,
  objects: ElectronMarkPlacementSource,
  pageWidth: number,
  pageHeight: number,
  mark: ElectronMarkObject | undefined,
  leadCheck: boolean,
  sign: NativeChargePlacementSign = { charge: 1 }
): LayoutPoint | undefined {
  const atom = molecule.atoms.find(candidate => candidate.id === atomId);
  if (!atom) return undefined;
  const hitRadius = nativeAtomHitRadiusPx;
  const hit = findNearestAtomAtPoint({ atoms: molecule.atoms, point: atom, hitRadius });
  const style = nativeDrawingStyleFromObjectStyle(molecule.style);
  const growth = hit && planBondExtension({
    atoms: molecule.atoms, bonds: molecule.bonds, clickPoint: atom,
    bondLength: style.bondLengthPx, hitRadius,
    targetBondAngleDegrees: style.chainAngleDegrees, preferredAtomId: hit.atomId,
    pageBounds: { x: 0, y: 0, width: pageWidth, height: pageHeight },
    objectBounds: { x: molecule.x, y: molecule.y, width: molecule.width, height: molecule.height }
  });
  // A charge shares its original placement policy with existing charges (the tool updates
  // their value), but a separate radical/lone pair must not be covered by the new charge.
  // Exclude a mark being repositioned: its old frame must not obstruct its own drop.
  const occupiedMarks = electronMarksOnAtom(objects, molecule.id, atomId)
    .filter(object => object.markKind !== "charge" && object.id !== mark?.id);
  // The charge tool (no mark yet) draws the sign it is about to place, at its own size.
  const leadShape = !leadCheck ? undefined : mark ?? { id: "placement", markKind: "charge" as const, charge: sign.charge,
    ...(sign.chargeStyle ? { chargeStyle: sign.chargeStyle } : {}), ...(sign.radical ? { radical: true } : {}),
    x: 0, y: 0, width: nativeChargeMarkSizePx, height: nativeChargeMarkSizePx, rotation: 0 };
  // Direct drops also clear their whole frame from labels.
  const localPoint = placeElectronMarkForAtom(molecule, atomId, () => electronMarkChargeScorer(objects, molecule, false), pageWidth, pageHeight, {
    growthPoint: growth && growth.sourceAtomId === atomId && !growth.targetAtomId ? growth.newAtomPoint : undefined,
    mark,
    avoidLabelOverlap: mark !== undefined,
    occupiedMarks,
    leadShape,
    otherMolecules: () => placementMoleculesOtherThan(objects, molecule.id),
    // The charge tool places its sign before the charge is applied: judge labels as they will be drawn.
    // A mark being moved is placed after reconciliation, and a missing mark restored for a charge the atom
    // already counts (`alreadyCounted`), on the molecule as drawn.
    drawnMolecule: leadCheck && !mark && !sign.alreadyCounted ? moleculeWithMarkCharge(molecule, atomId, sign.charge, sign.radical === true) : undefined
  });
  if (!localPoint) return undefined;
  const point = transformPointForObject(molecule, localPoint);
  // With the lead check, the spot is judged where it is stored: its frame (the mark's unrotated width and
  // height) clamped onto the page and its centre read back (`electronMarkFrameOnPage`). For a mark being
  // moved (`mark`: a direct transfer, `electronMarkDrop`, or clearing) that read-back centre is what is
  // returned, so a caller that stores `point - frame / 2` stores the spot placement judged, never a raw spot
  // past the page edge (a 24 px sign turned 45° beside an atom near the top of the page was stored 36.56 px
  // from it, off the page). The charge tool and import store the sign through that same clamp themselves
  // (`addChargeMarkAtPoint`, `resolveElectronMarkOwners`), so they get the spot as placed (the frozen
  // 1.2.5 slot where it stands).
  return mark && leadShape ? electronMarkFrameOnPage(point, pageWidth, pageHeight, leadShape).center : point;
}

/**
 * `molecule` with `charge` more on `atomId`, carried by a mark (`formalCharge` and `markCharge` both), and
 * for a radical ion one more radical electron (`markRadicals`), as reconciliation records a new charge
 * mark: a ring carbon then draws its "C", with no superscript, and a heteroatom its new hydrogens (NH3, HN).
 */
function moleculeWithMarkCharge(molecule: MoleculeObject, atomId: string, charge: number, radical = false): MoleculeObject {
  return { ...molecule, atoms: molecule.atoms.map(atom => atom.id !== atomId ? atom
    : { ...atom, formalCharge: atom.formalCharge + charge, markCharge: (atom.markCharge ?? 0) + charge,
      ...(radical ? { markRadicals: (atom.markRadicals ?? 0) + 1 } : {}) }) };
}

/** A radical keeps the open-angle preference, but must clear any existing mark on its atom.
 * `objects` is the page's object list, or an index of it (the same point, read in less time). */
export function nativeRadicalPlacementPointForAtom(
  molecule: MoleculeObject,
  atomId: string,
  objects: ElectronMarkPlacementSource,
  pageWidth: number,
  pageHeight: number
): LayoutPoint | undefined {
  const onAtom = electronMarksOnAtom(objects, molecule.id, atomId);
  if (!onAtom.length) return chargePlacementPointForAtom(molecule, atomId, objects, pageWidth, pageHeight, undefined, false);
  // Retain the existing distance score as a preference among unoccupied candidates; radical
  // dots score as charges here.
  const localPoint = placeElectronMarkForAtom(molecule, atomId, () => electronMarkChargeScorer(objects, molecule, true), pageWidth, pageHeight, {
    avoidLabelOverlap: false,
    occupiedMarks: onAtom
  });
  return localPoint && transformPointForObject(molecule, localPoint);
}

/** The top-left corner of a native radical dot's frame centred on `point`, kept on the page. */
export function nativeRadicalDotFrameAtPoint(point: LayoutPoint, pageWidth: number, pageHeight: number): LayoutPoint {
  const size = nativeChargeMarkSizePx;
  return {
    x: Math.max(0, Math.min(point.x - size / 2, pageWidth - size)),
    y: Math.max(0, Math.min(point.y - size / 2, pageHeight - size))
  };
}

/** Where the `ordinal`-th radical dot on an atom goes when no free spot is found beside it (page frame centre). */
export function nativeRadicalDotFallbackPoint(molecule: MoleculeObject, atom: LayoutPoint, ordinal: number): LayoutPoint {
  const size = nativeChargeMarkSizePx;
  const center = transformPointForObject(molecule, atom);
  return { x: center.x + size * ordinal, y: center.y - size };
}

/** One radical dot an atom still needs, as `planNativeRadicalDots` places it. */
export interface NativeRadicalDotPlacement {
  atomId: string;
  /** The atom's 0-based index in the molecule. */
  atomIndex: number;
  /** 1-based position among the atom's radical marks, counting the ones the page already carries. */
  ordinal: number;
  /** The dot frame's top-left corner, in page coordinates. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** No free spot was found beside the atom, so the dot sits at the default offset. */
  defaulted: boolean;
  /**
   * The dot's centre is farther from its atom than `nativeRadicalDotNearDistancePx`: the page edge
   * (an atom at or past it) or other marks kept it away. A caller must warn about such a dot.
   */
  distant: boolean;
  /** Distance from the atom to the dot frame's centre, in page units. */
  distancePx: number;
  /** No spot on the page clears the marks already placed, so this dot overlaps one. A caller must warn. */
  crowded: boolean;
  /**
   * The dot frame rests against a page edge: the page clamp moved it from where it was planned, by
   * any distance. A caller must warn about every such dot.
   */
  clamped: boolean;
}

/**
 * How far from its atom a radical dot's centre may sit and still read as that atom's dot: one and a
 * half bonds, and never less than the second placement ring (a second dot on the same atom).
 */
export function nativeRadicalDotNearDistancePx(molecule: MoleculeObject): number {
  return Math.max(1.5 * nativeDrawingStyleFromObjectStyle(molecule.style).bondLengthPx, 18 * 1.35 + 2 * 20);
}

type MarkFrame = Pick<ElectronMarkObject, "x" | "y" | "width" | "height">;

function markFramesOverlap(left: MarkFrame, right: MarkFrame, clearance = 2): boolean {
  return Math.abs(left.x + left.width / 2 - (right.x + right.width / 2)) < (left.width + right.width) / 2 + clearance &&
    Math.abs(left.y + left.height / 2 - (right.y + right.height / 2)) < (left.height + right.height) / 2 + clearance;
}

/**
 * The free dot frame nearest `center`, kept on the page, clear of every frame in `occupied`. Rings
 * of 20 px reach across the page, capped at `electronMarkMaxSearchRings`; undefined when none is free.
 */
function nearestFreeRadicalDotFrame(
  center: LayoutPoint,
  occupied: readonly MarkFrame[],
  pageWidth: number,
  pageHeight: number
): { x: number; y: number } | undefined {
  const size = nativeChargeMarkSizePx;
  const step = size + 2;
  const rings = electronMarkSearchRingCount(pageWidth, pageHeight, step);
  for (let ring = 0; ring < rings; ring++) {
    const radius = ring * step;
    const count = ring === 0 ? 1 : Math.min(256, Math.max(16, Math.ceil(2 * Math.PI * radius / step)));
    for (let index = 0; index < count; index++) {
      const angle = -Math.PI + index * 2 * Math.PI / count;
      const frame = nativeRadicalDotFrameAtPoint({ x: center.x + Math.cos(angle) * radius, y: center.y + Math.sin(angle) * radius },
        pageWidth, pageHeight);
      const candidate = { ...frame, width: size, height: size };
      if (!occupied.some(other => markFramesOverlap(candidate, other))) return frame;
    }
  }
  return undefined;
}

/** The atom a radical dot belongs to: the molecule's id and the atom's id. */
export interface RadicalDotOwner {
  moleculeId: string;
  atomId: string;
}

/**
 * Whether a radical dot (its 18 px frame, page coordinates) may be read with text or with another atom
 * of any of `molecules`: the frame holds an atom's point (its own atom's included), or another atom's
 * point or drawn label glyph box is nearer the dot's centre than the dot's own atom's point is. The dot's
 * own atom's label (its charge or hydrogen text, say) does not count: a dot beside its own label reads as
 * that atom's. Checked once, after placement, so a caller can warn; it moves nothing.
 */
export function radicalDotOverlapsAtomText(
  frame: Pick<ElectronMarkObject, "x" | "y" | "width" | "height">,
  molecules: readonly MoleculeObject[],
  owner: RadicalDotOwner
): boolean {
  const inside = (x: number, y: number) => x > frame.x && x < frame.x + frame.width && y > frame.y && y < frame.y + frame.height;
  const center = { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 };
  const ownMolecule = molecules.find(molecule => molecule.id === owner.moleculeId);
  const ownAtom = ownMolecule?.atoms.find(atom => atom.id === owner.atomId);
  if (!ownMolecule || !ownAtom) {
    throw new Error(`Radical dot owner atom "${owner.atomId}" of molecule "${owner.moleculeId}" is not among the molecules checked.`);
  }
  const ownPoint = transformPointForObject(ownMolecule, ownAtom);
  const ownDistance = Math.hypot(center.x - ownPoint.x, center.y - ownPoint.y);
  const isOwn = (molecule: MoleculeObject, atomId: string) => molecule.id === owner.moleculeId && atomId === owner.atomId;
  for (const molecule of molecules) {
    for (const atom of molecule.atoms) {
      const point = transformPointForObject(molecule, atom);
      if (inside(point.x, point.y)) return true;
      if (!isOwn(molecule, atom.id) && Math.hypot(center.x - point.x, center.y - point.y) < ownDistance) return true;
    }
    for (const plan of planMoleculeAtomLabels(molecule)) {
      if (isOwn(molecule, plan.atom.id)) continue;
      const glyph = atomLabelGlyphBounds(plan);
      if (!glyph || ![glyph.x, glyph.y, glyph.width, glyph.height].every(Number.isFinite)) continue;
      const corners = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([u, v]) => transformPointForObject(molecule,
        { x: plan.anchor.x + glyph.x + u! * glyph.width, y: plan.anchor.y + glyph.y + v! * glyph.height }));
      const xs = corners.map(corner => corner.x);
      const ys = corners.map(corner => corner.y);
      // Distance from the dot's centre to the label's page-aligned box; zero when the centre is inside it.
      const gapX = Math.max(Math.min(...xs) - center.x, 0, center.x - Math.max(...xs));
      const gapY = Math.max(Math.min(...ys) - center.y, 0, center.y - Math.max(...ys));
      if (Math.hypot(gapX, gapY) < ownDistance) return true;
    }
  }
  return false;
}

function carriesRadicalElectron(mark: ElectronMarkObject): boolean {
  return mark.markKind === "radical-dot" || (mark.markKind === "charge" && mark.radical === true);
}

/** The gap between an atom label's glyph box and the centre of a radical dot placed beside it, in px. */
export const nativeRadicalDotLabelGapPx = 4;

/**
 * Where a radical dot goes beside an atom that draws a label (O, N, CH3): its centre just outside the
 * label's glyph box (`nativeRadicalDotLabelGapPx` beyond it), and its 18 px frame clear of the atom's
 * own point, as a charge sign sits beside its label, never out at the next bond position where it
 * would float between its atom and a neighbour. Of 16 directions it takes the one farthest from the
 * atom's bonds and other atoms, as charge placement scores them, whose frame stays where `frameAt`
 * puts it (not moved by a page clamp) and is `clear` of placed marks, and whose dot is nearer its own
 * atom than any other atom of the molecule or any other atom's label (`radicalDotOverlapsAtomText`).
 * Undefined when no direction qualifies, for the caller's ordinary placement. Page coordinates.
 */
function radicalDotPointBesideLabel(
  molecule: MoleculeObject,
  atom: MoleculeAtom,
  label: AtomLabelPlan,
  labels: readonly AtomLabelPlan[],
  frameAt: (point: LayoutPoint) => { x: number; y: number },
  clear: (frame: { x: number; y: number }) => boolean
): LayoutPoint | undefined {
  const boxOf = (plan: AtomLabelPlan) => {
    const glyph = atomLabelGlyphBounds(plan);
    return [glyph.x, glyph.y, glyph.width, glyph.height].every(Number.isFinite) ? { left: plan.anchor.x + glyph.x,
      top: plan.anchor.y + glyph.y, right: plan.anchor.x + glyph.x + glyph.width, bottom: plan.anchor.y + glyph.y + glyph.height } : undefined;
  };
  const box = boxOf(label);
  if (!box) return undefined;
  const otherBoxes = labels.filter(plan => plan.atom.id !== atom.id).flatMap(plan => boxOf(plan) ?? []);
  const gapTo = (point: LayoutPoint, other: typeof box) => Math.hypot(Math.max(other.left - point.x, 0, point.x - other.right),
    Math.max(other.top - point.y, 0, point.y - other.bottom));
  const inside = atom.x >= box.left && atom.x <= box.right && atom.y >= box.top && atom.y <= box.bottom;
  const half = nativeChargeMarkSizePx / 2;
  const bondLength = ChemDraftSyntheticStylePreset.drawing.bondLengthPx;
  const others = molecule.atoms.filter(candidate => candidate.id !== atom.id);
  const neighborAngles = molecule.bonds
    .filter(bond => bond.fromAtomId === atom.id || bond.toAtomId === atom.id)
    .map(bond => molecule.atoms.find(candidate => candidate.id === (bond.fromAtomId === atom.id ? bond.toAtomId : bond.fromAtomId)))
    .filter((candidate): candidate is MoleculeAtom => candidate !== undefined)
    .map(neighbor => Math.atan2(neighbor.y - atom.y, neighbor.x - atom.x));
  const separation = (left: number, right: number) => {
    const delta = Math.abs(left - right) % (2 * Math.PI);
    return Math.min(delta, 2 * Math.PI - delta);
  };
  let best: { point: LayoutPoint; score: number } | undefined;
  for (let index = 0; index < 16; index++) {
    const angle = -Math.PI + index * Math.PI / 8;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    // How far along this direction the label's box reaches from the atom.
    const exit = !inside ? 0 : Math.min(
      Math.abs(dx) < 1e-12 ? Infinity : (dx > 0 ? box.right - atom.x : atom.x - box.left) / Math.abs(dx),
      Math.abs(dy) < 1e-12 ? Infinity : (dy > 0 ? box.bottom - atom.y : atom.y - box.top) / Math.abs(dy));
    // The frame must not hold the atom's own point, which would read as the dot covering its atom.
    const reach = Math.max(exit + nativeRadicalDotLabelGapPx, (half + 1) / Math.max(Math.abs(dx), Math.abs(dy)));
    const local = { x: atom.x + dx * reach, y: atom.y + dy * reach };
    if (others.some(other => distance(local, other) <= reach) || otherBoxes.some(other => gapTo(local, other) <= reach)) continue;
    const point = transformPointForObject(molecule, local);
    const frame = frameAt(point);
    if (Math.abs(frame.x + half - point.x) > 1e-6 || Math.abs(frame.y + half - point.y) > 1e-6 || !clear(frame)) continue;
    const bondSeparation = neighborAngles.length === 0 ? Math.PI : Math.min(...neighborAngles.map(neighbor => separation(angle, neighbor)));
    const atomDistanceScore = others.reduce((sum, other) => sum + Math.min(1, distance(local, other) / (bondLength * 1.5)), 0);
    // Without bonds, prefer the upper right, as charge placement does.
    const preferred = 1 - separation(angle, -Math.PI / 4) / Math.PI;
    const score = bondSeparation * 1000 + atomDistanceScore * 20 + preferred;
    if (!best || score > best.score) best = { point, score };
  }
  return best?.point;
}

/**
 * Place a native radical dot for each unpaired electron (`markRadicals`) the page does not carry yet
 * on each of the molecule's atoms. Dots are placed one after another, each clearing the marks placed
 * before it. On a page (`{ width, height }`) every frame stays on the page. `"unbounded"` places the
 * dots for a molecule that is laid out later (a reaction component): nothing is clamped to a page
 * edge, and the search reaches a fixed margin around the molecule, so it always ends.
 *
 * Every dot clears the frames of all marks already on the page and all dots placed before it, of any
 * atom, also after it is clamped to the page edge. A dot that cannot sit near its atom (an atom at or
 * past the page edge) is marked `distant`, so the caller can warn about it.
 *
 * `besideLabels` (desktop single SMILES paste only) puts a labelled atom's dot just outside its label
 * (`radicalDotPointBesideLabel`); without it, every dot takes the ordinary placement.
 */
export function planNativeRadicalDots(
  molecule: MoleculeObject,
  objects: readonly DocumentObject[],
  page: { width: number; height: number } | "unbounded",
  options: { besideLabels?: boolean } = {}
): NativeRadicalDotPlacement[] {
  const plans: NativeRadicalDotPlacement[] = [];
  if (!molecule.atoms.some(atom => (atom.markRadicals ?? 0) > 0)) return plans;
  const size = nativeChargeMarkSizePx;
  let placementMolecule = molecule;
  let placementObjects = objects;
  let dx = 0;
  let dy = 0;
  let width: number;
  let height: number;
  if (page === "unbounded") {
    // Placement clamps candidates to the page. Move the molecule a margin away from the page's
    // top-left corner and give the page that same margin past the molecule, then move the dots back.
    const margin = 3 * Math.max(size, nativeDrawingStyleFromObjectStyle(molecule.style).bondLengthPx);
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const atom of molecule.atoms) {
      const placed = transformPointForObject(molecule, atom);
      minX = Math.min(minX, atom.x, placed.x);
      minY = Math.min(minY, atom.y, placed.y);
      maxX = Math.max(maxX, atom.x, placed.x);
      maxY = Math.max(maxY, atom.y, placed.y);
    }
    if (![minX, minY, maxX, maxY].every(Number.isFinite)) {
      throw new Error(`Molecule "${molecule.id}" has an atom without finite coordinates, so its radical dots cannot be placed.`);
    }
    dx = margin - minX;
    dy = margin - minY;
    width = maxX + dx + margin;
    height = maxY + dy + margin;
    const shift = <T extends { x: number; y: number }>(item: T): T => ({ ...item, x: item.x + dx, y: item.y + dy });
    placementMolecule = { ...shift(molecule), atoms: molecule.atoms.map(shift) };
    placementObjects = objects.map(object => object.type === "electron-mark" ? shift(object) : object);
  } else {
    ({ width, height } = page);
  }
  const placement = ElectronMarkPlacementIndex.of(placementObjects);
  // Frames every new dot must clear: each mark already on the page, then each dot placed here.
  const occupied: MarkFrame[] = placementObjects.flatMap(object => object.type === "electron-mark"
    ? [{ x: object.x, y: object.y, width: object.width, height: object.height }] : []);
  const nearDistance = nativeRadicalDotNearDistancePx(molecule);
  // Every drawn label: a labelled radical atom's dot sits beside its own label and clear of the others.
  const labelPlans = options.besideLabels === true ? planMoleculeAtomLabels(placementMolecule) : [];
  const labels = new Map(labelPlans.map(plan => [plan.atom.id, plan]));
  for (const [atomIndex, atom] of placementMolecule.atoms.entries()) {
    const radicals = atom.markRadicals ?? 0;
    if (radicals <= 0) continue;
    const carried = placement.marksOnAtom(molecule.id, atom.id).filter(carriesRadicalElectron).length;
    const anchor = transformPointForObject(placementMolecule, atom);
    const frameAt = (point: LayoutPoint) => page === "unbounded" ? { x: point.x - size / 2, y: point.y - size / 2 }
      : nativeRadicalDotFrameAtPoint(point, width, height);
    const distanceOf = (frame: { x: number; y: number }) => Math.hypot(frame.x + size / 2 - anchor.x, frame.y + size / 2 - anchor.y);
    const clear = (frame: { x: number; y: number }) =>
      !occupied.some(other => markFramesOverlap({ ...frame, width: size, height: size }, other));
    const label = labels.get(atom.id);
    for (let ordinal = carried + 1; ordinal <= radicals; ordinal++) {
      // A labelled atom's dot sits just outside its label; an unlabelled vertex's takes the open slot a charge would.
      const found = (label && radicalDotPointBesideLabel(placementMolecule, atom, label, labelPlans, frameAt, clear))
        ?? nativeRadicalPlacementPointForAtom(placementMolecule, atom.id, placement, width, height);
      let frame = frameAt(found ?? nativeRadicalDotFallbackPoint(placementMolecule, atom, ordinal));
      let defaulted = found === undefined;
      if (defaulted || !clear(frame) || distanceOf(frame) > nearDistance) {
        // The atom-local search clears only this atom's marks, and a clamp to the page edge can stack
        // dots of different atoms on one point. Search again clear of every placed frame.
        const retry = placeElectronMarkForAtom(placementMolecule, atom.id,
          () => electronMarkChargeScorer(placement, placementMolecule, true), width, height,
          { avoidLabelOverlap: false, occupiedMarks: occupied.map(other => ({ ...other, rotation: 0 })) });
        const retried = retry && frameAt(transformPointForObject(placementMolecule, retry));
        if (retried && clear(retried) && (!clear(frame) || distanceOf(retried) < distanceOf(frame))) {
          frame = retried;
          defaulted = false;
        }
        if (!clear(frame)) {
          const free = nearestFreeRadicalDotFrame(anchor, occupied, width, height);
          if (free) frame = free;
        }
      }
      const crowded = !clear(frame);
      const distancePx = distanceOf(frame);
      const edge = 1e-6;
      const clamped = frame.x <= edge || frame.y <= edge || frame.x >= width - size - edge || frame.y >= height - size - edge;
      occupied.push({ ...frame, width: size, height: size });
      const mark: ElectronMarkObject = {
        id: `${molecule.id}_${atom.id}_radical_${ordinal}`, type: "electron-mark", markKind: "radical-dot",
        x: frame.x, y: frame.y, width: size, height: size, rotation: 0, style: { source: "chemdraft-native-charge" },
        anchor: { kind: "atom", objectId: molecule.id, atomId: atom.id }, atomAssociation: "explicit"
      };
      placement.add(mark);
      plans.push({ atomId: atom.id, atomIndex, ordinal, x: frame.x - dx, y: frame.y - dy,
        width: size, height: size, defaulted: defaulted || crowded, distant: distancePx > nearDistance, distancePx, crowded, clamped });
    }
  }
  return plans;
}

/**
 * Shared charge-tool/drop placement. Candidates, including any growth slot supplied by the
 * caller, use the molecule's frame. Existing marks have page coordinates.
 * Drops clear the mark's whole rotated frame from the current atom-label ink; the charge tool
 * keeps its original placement and association radius by disabling label clearance.
 * Call after chemistry reconciliation when transferring a mark: charge changes implicit H.
 */
export function electronMarkPlacementPointForAtom(
  molecule: MoleculeObject,
  atomId: string,
  objects: readonly DocumentObject[],
  pageWidth: number,
  pageHeight: number,
  options: ElectronMarkPlacementOptions = {}
): LayoutPoint | undefined {
  return placeElectronMarkForAtom(molecule, atomId, () => electronMarkChargeScorer(objects, molecule, false), pageWidth, pageHeight, options);
}

/** How far the placement rings reach when the page has no finite size: 64 rings of 20 px. */
const electronMarkUnboundedSearchReachPx = 64 * 20;
/** The most placement rings any search runs, whatever the page size: 256 rings reach about 5000 px. */
export const electronMarkMaxSearchRings = 256;

/**
 * How many placement rings of `ringStep` reach across a page: one more than the page diagonal needs,
 * a fixed reach for a page with no finite size, and never more than `electronMarkMaxSearchRings`, so a
 * very large finite page cannot make a search that finds no free spot run for an impractical time.
 */
export function electronMarkSearchRingCount(pageWidth: number, pageHeight: number, ringStep: number): number {
  const pageReach = Math.hypot(pageWidth, pageHeight);
  const searchReach = Number.isFinite(pageReach) ? pageReach : electronMarkUnboundedSearchReachPx;
  const rings = 1 + Math.ceil(searchReach / ringStep);
  return Number.isFinite(rings) ? Math.min(electronMarkMaxSearchRings, Math.max(1, rings)) : electronMarkMaxSearchRings;
}

interface ElectronMarkPlacementOptions {
  growthPoint?: LayoutPoint;
  mark?: Pick<ElectronMarkObject, "width" | "height" | "rotation">;
  /**
   * The mark as drawn, for the own-atom lead (`electronMarkOwnLeadMarginPx`): when the scored spot leads
   * by less, a spot that does (`electronMarkLeadSpot`) is taken instead. Absent, the scored spot stands.
   */
  leadShape?: ElectronMarkInkShape & { rotation: number };
  /**
   * With `leadShape`: the page's other molecules (`placementMoleculesOtherThan`). The lead is measured
   * against their atoms as well as the molecule's own, and the mark is kept off their drawing.
   */
  otherMolecules?: () => readonly MoleculeObject[];
  /**
   * With `leadShape`: the molecule as it will be drawn once the mark is placed (the charge tool's new
   * sign makes a ring carbon draw its "C"), for the labels the mark's ink must keep clear of. Absent,
   * the molecule as given.
   */
  drawnMolecule?: MoleculeObject;
  avoidLabelOverlap?: boolean;
  /** Page-coordinate frames that must remain clear, including after placement is clamped. */
  occupiedMarks?: readonly Pick<ElectronMarkObject, "x" | "y" | "width" | "height" | "rotation">[];
}

function placeElectronMarkForAtom(
  molecule: MoleculeObject,
  atomId: string,
  chargeScorer: () => (placed: LayoutPoint) => number,
  pageWidth: number,
  pageHeight: number,
  options: ElectronMarkPlacementOptions
): LayoutPoint | undefined {
  const point = scoredElectronMarkPointForAtom(molecule, atomId, chargeScorer, pageWidth, pageHeight, options);
  const shape = options.leadShape;
  if (!point || !shape) return point;
  const own = molecule.atoms.find(candidate => candidate.id === atomId)!;
  const ownPoint = transformPointForObject(molecule, own);
  const margin = electronMarkOwnLeadMarginPx(molecule, atomId);
  // Every molecule on the page: a separate molecule's atom beside the spot reads as its owner as much
  // as a bonded neighbour does.
  const others = options.otherMolecules?.() ?? [];
  const lead = electronMarkPageLead(molecule, atomId, ownPoint, others, margin);
  // The molecule as it will be drawn once the mark is placed: the charge tool's sign makes a ring carbon
  // draw its "C", which the molecule it scored does not draw yet.
  const drawn = options.drawnMolecule ?? molecule;
  const reach = electronMarkInkRadius(shape);
  const labelsOnly: MarkInkObstacleFilter = { bondIds: new Set(), atomIds: new Set(), rings: false };
  const meetsOthers = (center: LayoutPoint, filter?: MarkInkObstacleFilter) => others.some(other => {
    const obstacles = moleculeInkObstacles(other);
    return obstacles.mayReach(center, reach + electronMarkInkClearancePx) && electronMarkInkMeetsMolecule(obstacles, center, reach, filter);
  });
  const scored = transformPointForObject(molecule, point);
  // The scored spot's ink must keep off the other molecules' labels (the scoring reads its own molecule only).
  const onOtherLabel = meetsOthers(scored, labelsOnly);
  // Where the mark is drawn: a spot past the page edge is drawn clamped onto the page. The charge tool's
  // sign is an upright frame (`leadShape`), stored by the app through the same helper
  // (`electronMarkFrameOnPage`, from `addChargeMarkAtPoint`), and judged where commit reads it back.
  const drawnAt = (center: LayoutPoint) => electronMarkFrameOnPage(center, pageWidth, pageHeight, shape).center;
  // Whether the mark's ink meets a label by its glyph ink: its own atom's label as drawn with the mark (the
  // charge it applies), every other label of its molecule, and every label of the other molecules.
  const glyphInkAt = (center: LayoutPoint) => moleculeInkObstacles(drawn).labelGlyphInkMeets(center, reach)
    || others.some(other => moleculeInkObstacles(other).labelGlyphInkMeets(center, reach));
  const scoredOnGlyphInk = glyphInkAt(drawnAt(scored));
  // Commit normalization associates a mark with its atom only within `electronMarkAssociationRadiusPx`
  // of it: farther out the sign floats and the atom is left neutral (AGENTS.md section 7), or, with an
  // atom anchor, goes to whichever other atom is within it. Every spot, the scored one included, is judged
  // where it is drawn and stays within that radius, less the margin (within `electronMarkReachRoundingPx`
  // more, for the rounding of the turn back from page to molecule coordinates and onto the page again).
  const placementReach = electronMarkPlacementReachPx(molecule);
  const associable = (center: LayoutPoint) => distance(drawnAt(center), ownPoint) <= placementReach + electronMarkReachRoundingPx;
  const scoredAssociable = associable(scored);
  // Every spot returned (molecule coordinates) is checked where the app commits it: turned onto the page
  // as `chargePlacementPointForAtom` turns it, then clamped as the app clamps it (`drawnAt`). A spot out
  // of reach there is never returned: the tool refuses (undefined) rather than leave the sign floating
  // or hand it, and a radical ion's radical, to a neighbour.
  const delivered = (local: LayoutPoint) => associable(transformPointForObject(molecule, local)) ? local : undefined;
  const fromPage = (center: LayoutPoint) => delivered(inverseTransformPointForObject(molecule, center));
  // A spot nearer its own atom by less than the margin (on a ring atom that already has a group, the
  // bond-growth slot is as near the group as the atom) does not say which atom is charged. A spot that
  // leads by it stands as scored (the 1.2.5 slot), so long as its ink, where it is drawn, meets no label
  // (a charged terminal NH3 or O draws its label where the open slot is).
  const scoredLead = lead(scored);
  if (scoredLead >= margin && !onOtherLabel && !scoredOnGlyphInk && scoredAssociable) return delivered(point);
  const clearance = 2;
  const occupiedFrames = (options.occupiedMarks ?? []).map(mark => ({
    x: mark.x + mark.width / 2, y: mark.y + mark.height / 2, ...electronMarkFrameHalfExtents(mark)
  }));
  // How far the mark's frame (with the clearance) overlaps the other marks' frames: their summed overlap area.
  const marksOverlap = (center: LayoutPoint, rotation: number) => {
    const { halfWidth, halfHeight } = electronMarkFrameHalfExtents({ ...shape, rotation });
    let area = 0;
    for (const frame of occupiedFrames) {
      const overlapX = halfWidth + frame.halfWidth + clearance - Math.abs(center.x - frame.x);
      const overlapY = halfHeight + frame.halfHeight + clearance - Math.abs(center.y - frame.y);
      if (overlapX > 0 && overlapY > 0) area += overlapX * overlapY;
    }
    return area;
  };
  // On the page and within the association reach.
  const onPageInReach = (center: LayoutPoint, rotation: number) => {
    const { halfWidth, halfHeight } = electronMarkFrameHalfExtents({ ...shape, rotation });
    if (center.x - halfWidth < 0 || center.y - halfHeight < 0 || center.x + halfWidth > pageWidth || center.y + halfHeight > pageHeight) return false;
    return distance(center, ownPoint) <= placementReach;
  };
  // And off the other marks.
  const acceptPlace = (center: LayoutPoint, rotation: number) => onPageInReach(center, rotation) && marksOverlap(center, rotation) === 0;
  // And off every other molecule's drawing: its bonds, labels and atoms.
  const accept = (center: LayoutPoint, rotation: number) => acceptPlace(center, rotation) && !meetsOthers(center);
  // The searches stay within the association reach, never past three bond lengths of the atom
  // (`electronMarkWideLeadSpot`): its labels' glyph ink there, and the other molecules', are gathered once.
  const searchReach = 3 * Math.max(nativeDrawingStyleFromObjectStyle(drawn.style).bondLengthPx, nativeChargeMarkSizePx)
    + reach + electronMarkInkClearancePx + 1;
  let nearGlyphs: { meets: (at: LayoutPoint, reach: number) => boolean }[] | undefined;
  // Only spots `accept` takes (within the association reach, well inside `searchReach`) are asked.
  const onGlyphInk = (center: LayoutPoint) => {
    nearGlyphs ??= [drawn, ...others].map(object => moleculeInkObstacles(object).labelGlyphsNear(ownPoint, searchReach));
    return nearGlyphs.some(near => near.meets(center, reach));
  };
  // Spots whose ink keeps `electronMarkInkClearancePx` off every bond, atom and label of `of` (every
  // label of the molecule as drawn, its own atom's included) and off every other molecule's drawing.
  const search = (of: MoleculeObject, marginOnly: boolean) => electronMarkLeadSpot({ molecule: of, atomId, shape, margin, marginOnly, lead,
    accept: (center, rotation) => accept(center, rotation) && !onGlyphInk(center) });
  const spot = search(drawn, true);
  if (spot?.meetsMargin) return fromPage(spot.center);
  // No spot clear of the drawing leads by the margin at the usual radius. A crowded atom whose scored spot
  // meets no label and leads its neighbours (by less than the margin), where no spot would lead by the
  // margin even without the label the new charge brings, keeps the spot it always had. Otherwise (the
  // scored spot meets a label, or is a tie, or only the new label blocks a spot that leads by the margin):
  // the clear spot with the largest lead from a wider search (`electronMarkWideLeadSpot`: every 5°, in to
  // a quarter bond and out to one and a half bonds, then to three where none of those leads). Never a tie
  // while any clear spot leads by more than `electronMarkLeadTolerancePx`; never a spot whose ink meets a
  // label (by glyph ink) while any clear spot exists. "Clear" is by each label's ink boxes, as before.
  const onLabel = onOtherLabel || scoredOnGlyphInk;
  const blocked = drawn !== molecule ? search(molecule, true) : undefined;
  if (!onLabel && !blocked?.meetsMargin && scoredLead > electronMarkLeadTolerancePx && scoredAssociable) return delivered(point);
  const pageLead = electronMarkPageLeadNear(molecule, atomId, ownPoint, others, searchReach);
  const wide = electronMarkWideLeadSpot({ molecule: drawn, atomId, shape, margin, lead: pageLead, maxRadius: placementReach,
    accept: (center, rotation) => accept(center, rotation) && !onGlyphInk(center) });
  if (wide && wide.lead > electronMarkLeadTolerancePx) return fromPage(wide.center);
  // Within the reach a spot can keep clear of every label by its glyph ink, though not by its ink boxes
  // (a large label in a page corner): clear of the drawing all the same (bonds, atoms, ring interiors).
  let glyphClearSearched = false, glyphClearSpot: ReturnType<typeof electronMarkWideLeadSpot>;
  const glyphClear = () => {
    if (!glyphClearSearched) {
      glyphClearSearched = true;
      glyphClearSpot = electronMarkWideLeadSpot({ molecule: drawn, atomId, shape, margin, lead: pageLead, maxRadius: placementReach,
        inkFilter: { labelAtomIds: new Set() }, accept: (center, rotation) => accept(center, rotation) && !onGlyphInk(center) });
    }
    return glyphClearSpot;
  };
  const glyphLead = !wide ? glyphClear() : undefined;
  if (glyphLead && glyphLead.lead > electronMarkLeadTolerancePx) return fromPage(glyphLead.center);
  // No clear spot anywhere round the atom leads: the scored spot where it meets no label (a tie), else a
  // clear spot, else (nothing round the atom is clear) the spot the new label blocks, or the scored spot;
  // each only within the association reach.
  if (!onLabel && scoredAssociable) return delivered(point);
  if (wide) return fromPage(wide.center);
  const anyGlyphClear = glyphClear();
  if (anyGlyphClear) return fromPage(anyGlyphClear.center);
  if (blocked?.meetsMargin) return fromPage(blocked.center);
  if (scoredAssociable) return delivered(point);
  // Nothing clear lies within the reach, and the scored spot lies beyond it (the page edge or the other
  // marks pushed it out): the best spot within the reach, even one that touches the drawing, never one
  // beyond it, where the sign would float and leave its atom neutral.
  // Off the other marks where any such spot lies within the reach; else (a page corner beside a mark)
  // the spot that overlaps them least.
  const touching = electronMarkWideLeadSpot({ molecule: drawn, atomId, shape, margin, lead: pageLead, maxRadius: placementReach,
    touching: true, accept: acceptPlace })
    ?? electronMarkWideLeadSpot({ molecule: drawn, atomId, shape, margin, lead: pageLead, maxRadius: placementReach,
      touching: true, accept: onPageInReach, cost: marksOverlap });
  if (touching) return fromPage(touching.center);
  // No spot of the page lies within the reach (a page smaller than the mark, or an atom past the page
  // edge): the atom's own centre, where the app's clamp leaves it within the reach; otherwise none, and the
  // tool refuses.
  return fromPage(ownPoint);
}

/**
 * The charge tool's wider search, where no spot at the usual radius leads by the margin clear of the
 * drawing (`electronMarkLeadSpot`): directions at the bisectors of the gaps between the atom's bonds,
 * then every 5° from straight up; radii from a quarter bond length out to the larger of the usual
 * placement radius and one and a half bond lengths, in 0.5 px steps, and only where none of those is
 * clear and leads by more than `electronMarkLeadTolerancePx` (a large label in a page corner, or another
 * molecule's label over the atom), on out to three bond lengths. Of the spots whose ink keeps clear of
 * the molecule (`electronMarkInkMeetsMolecule`: bonds, labels, atoms, ring interiors) and that `accept`
 * takes: the largest lead, counting every lead of at least `margin` as equal; then the direction farthest
 * from any bond; then the radius nearest the usual placement radius; then the earlier spot. The lead is
 * the exact value `lead` gives, so the same page in any order gives the same spot, bit for bit. No radius
 * passes `maxRadius` (the association reach, `electronMarkPlacementReachPx`), so no spot it returns
 * leaves its atom's charge to float at commit.
 */
function electronMarkWideLeadSpot(input: {
  molecule: MoleculeObject;
  atomId: string;
  shape: ElectronMarkInkShape & { rotation: number };
  margin: number;
  lead: (center: LayoutPoint) => number;
  accept: (center: LayoutPoint, rotation: number) => boolean;
  /** No spot farther than this from the atom, in px (`electronMarkPlacementReachPx`). */
  maxRadius: number;
  /**
   * The last resort: spots whose ink meets the molecule are taken too, ranked after every spot of the
   * same lead whose ink keeps clear of it.
   */
  touching?: boolean;
  /** What a spot's ink must keep clear of (`electronMarkInkMeetsMolecule`): the whole molecule when absent. */
  inkFilter?: MarkInkObstacleFilter;
  /** With `touching`: of spots alike in lead and clearance, the lower cost first (before direction and radius). */
  cost?: (center: LayoutPoint, rotation: number) => number;
}): { center: LayoutPoint; rotation: number; lead: number } | undefined {
  const { molecule, atomId, shape, margin } = input;
  const atom = molecule.atoms.find(candidate => candidate.id === atomId);
  if (!atom) return undefined;
  const origin = transformPointForObject(molecule, atom);
  if (!Number.isFinite(origin.x) || !Number.isFinite(origin.y)) return undefined;
  const bondLength = nativeDrawingStyleFromObjectStyle(molecule.style).bondLengthPx;
  const reach = electronMarkInkRadius(shape);
  const neighborAngles = bondedNeighbors(molecule.atoms, molecule.bonds, atomId).map(neighbor => {
    const point = transformPointForObject(molecule, neighbor);
    return normalizeAngle(Math.atan2(point.y - origin.y, point.x - origin.x));
  }).sort((left, right) => left - right);
  const gaps = neighborAngles.map((angle, index) => {
    const next = index === neighborAngles.length - 1 ? neighborAngles[0]! + Math.PI * 2 : neighborAngles[index + 1]!;
    return { gap: next - angle, bisector: normalizeAngle(angle + (next - angle) / 2) };
  }).sort((left, right) => right.gap - left.gap || left.bisector - right.bisector);
  const directions = [...gaps.map(gap => gap.bisector), ...Array.from({ length: 72 }, (_, index) => normalizeAngle(-Math.PI / 2 + index * Math.PI / 36))]
    .filter((angle, index, all) => all.findIndex(other => angularDistance(other, angle) < 1e-9) === index);
  const separation = (angle: number) => neighborAngles.length
    ? Math.round(minOver(neighborAngles, neighbor => angularDistance(angle, neighbor)) * 1e9) / 1e9 : Math.PI;
  const step = 0.5;
  const usual = Math.max(nativeChargeMarkSizePx * 1.35, bondLength * 0.55);
  // Every radius within the association reach (a half-step grid point at most `maxRadius` out).
  const reachIndex = Math.floor(input.maxRadius / step);
  const inner = Math.min(Math.floor(bondLength * 0.25 / step), reachIndex);
  const outer = Math.min(Math.floor(Math.max(usual, bondLength * 1.5) / step), reachIndex);
  const farthest = Math.min(Math.max(outer, Math.floor(bondLength * 3 / step)), reachIndex);
  if (!Number.isFinite(farthest) || !Number.isFinite(inner) || farthest - inner > 4096) return undefined;
  let nearby: MarkInkObstacleSnapshot | undefined;
  const obstacles = () => nearby ??= moleculeInkObstacles(molecule).near(origin, farthest * step + reach + electronMarkInkClearancePx);
  let best: { center: LayoutPoint; rotation: number; lead: number; score: number; clear: number; cost: number; separation: number; offset: number } | undefined;
  for (const [from, to] of [[inner, outer], [outer + 1, farthest]] as const) for (const angle of best && best.lead > electronMarkLeadTolerancePx ? [] : directions) {
    const rounded = separation(angle);
    const rotation = shape.markKind === "lone-pair" ? normalizeAngle(angle + Math.PI / 2) * 180 / Math.PI : shape.rotation;
    for (let index = from; index <= to; index++) {
      const radius = index * step;
      const center = { x: origin.x + Math.cos(angle) * radius, y: origin.y + Math.sin(angle) * radius };
      const lead = input.lead(center);
      if (!(lead > -Infinity)) continue;
      const score = Math.min(lead, margin);
      const offset = Math.abs(radius - usual);
      // Without `touching` every spot taken is clear (1); with it, a clear spot ranks before a touching one.
      const beats = (clear: number, cost: number) => !best || score > best.score || score === best.score && (clear > best.clear
        || clear === best.clear && (cost < best.cost || cost === best.cost
          && (rounded > best.separation || rounded === best.separation && offset < best.offset)));
      if (!beats(1, 0)) continue;
      const clear = electronMarkInkMeetsMolecule(obstacles(), center, reach, input.inkFilter) ? 0 : 1;
      if (!clear && !input.touching || !beats(clear, 0)) continue;
      if (!input.accept(center, rotation)) continue;
      // Rounded, so floating-point noise in an overlap never decides.
      const cost = input.cost ? Math.round(input.cost(center, rotation) * 1e6) / 1e6 : 0;
      if (!beats(clear, cost)) continue;
      best = { center, rotation, lead, score, clear, cost, separation: rounded, offset };
    }
  }
  return best && { center: best.center, rotation: best.rotation, lead: best.lead };
}

/**
 * The own-atom lead of a mark centred on a page point beside `atomId` of `molecule`: the distance to the
 * nearest other atom on the page (the molecule's own and every one of `others`) less the distance to
 * the owning atom (`ownPoint`). Only atoms within the own distance plus `margin` (and a pixel) are read,
 * through each molecule's grid, so a lead that is at least `margin` may read as Infinity; one below
 * `margin` is exact. The same atoms in any order give the same value, bit for bit.
 */
function electronMarkPageLead(
  molecule: MoleculeObject, atomId: string, ownPoint: LayoutPoint, others: readonly MoleculeObject[], margin: number
): (center: LayoutPoint) => number {
  return center => {
    const ownDistance = distance(center, ownPoint);
    const radius = ownDistance + Math.max(0, margin) + 1;
    let nearest = Infinity;
    for (const { id, point } of moleculeInkObstacles(molecule).atomsNear(center, radius)) {
      if (id !== atomId) nearest = Math.min(nearest, distance(center, point));
    }
    for (const other of others) {
      const obstacles = moleculeInkObstacles(other);
      if (!obstacles.mayReach(center, radius)) continue;
      for (const { point } of obstacles.atomsNear(center, radius)) nearest = Math.min(nearest, distance(center, point));
    }
    return nearest - ownDistance;
  };
}

/**
 * `electronMarkPageLead` for centres within `radius` of the owning atom (`ownPoint`), read from the atoms
 * gathered once near it: the distance to the nearest of them less the distance to the owning atom. Below
 * the margin a lead is exact, the same value `electronMarkPageLead` gives (every atom within its reading
 * radius is gathered); one that is at least the margin may read as any value at least the margin. Only
 * centres within `radius` are asked: every search that reads it stops at the association reach
 * (`electronMarkWideLeadSpot`'s `maxRadius`), well inside the radius its caller passes.
 */
function electronMarkPageLeadNear(
  molecule: MoleculeObject, atomId: string, ownPoint: LayoutPoint, others: readonly MoleculeObject[], radius: number
): (center: LayoutPoint) => number {
  const margin = electronMarkOwnLeadMarginPx(molecule, atomId);
  // A centre within `radius` reads atoms within its own distance plus the margin and a pixel.
  const gather = 2 * radius + Math.max(0, margin) + 2;
  const points: LayoutPoint[] = [];
  for (const { id, point } of moleculeInkObstacles(molecule).atomsNear(ownPoint, gather)) if (id !== atomId) points.push(point);
  for (const other of others) {
    const obstacles = moleculeInkObstacles(other);
    if (obstacles.mayReach(ownPoint, gather)) for (const { point } of obstacles.atomsNear(ownPoint, gather)) points.push(point);
  }
  return center => {
    const ownDistance = distance(center, ownPoint);
    let nearest = Infinity;
    for (const point of points) nearest = Math.min(nearest, distance(center, point));
    return nearest - ownDistance;
  };
}

/** The placement score's spot (`placeElectronMarkForAtom` before the own-atom lead is checked). */
function scoredElectronMarkPointForAtom(
  molecule: MoleculeObject,
  atomId: string,
  chargeScorer: () => (placed: LayoutPoint) => number,
  pageWidth: number,
  pageHeight: number,
  options: ElectronMarkPlacementOptions
): LayoutPoint | undefined {
  const atom = molecule.atoms.find(candidate => candidate.id === atomId);
  if (!atom) return undefined;
  // A page size that is not a number cannot bound or clamp a candidate.
  if (Number.isNaN(pageWidth) || Number.isNaN(pageHeight)) return undefined;
  const avoidLabelOverlap = options.avoidLabelOverlap !== false;
  // Charge/radical tools retain the growth slot unless another mark occupies it.
  if (!avoidLabelOverlap && options.growthPoint && !options.occupiedMarks?.length) return options.growthPoint;
  const mark = options.mark ?? { width: 18, height: 18, rotation: 0 };
  const frame = electronMarkFrameHalfExtents(mark);
  const { halfWidth, halfHeight } = frame;
  const clearance = 2;
  const occupiedFrames = (options.occupiedMarks ?? []).map(mark => ({
    x: mark.x + mark.width / 2, y: mark.y + mark.height / 2, ...electronMarkFrameHalfExtents(mark)
  }));
  const { clearLabel, insideLabel } = electronMarkLabelClearer(molecule, atom, frame, avoidLabelOverlap);
  const clearPoint = (point: LayoutPoint): LayoutPoint | undefined => {
    const bounded = clampElectronMarkCenterToPage(clearLabel(point), pageWidth, pageHeight, frame);
    if (insideLabel(bounded)) return undefined;
    if (occupiedFrames.length) {
      // Tool/import handles remain unrotated in page coordinates, even on a rotated molecule.
      // Match their final page-edge clamp before checking their whole frames, not just the ink.
      const pagePoint = transformPointForObject(molecule, bounded);
      const center = clampElectronMarkCenterToPage(pagePoint, pageWidth, pageHeight, frame);
      if (occupiedFrames.some(frame => Math.abs(center.x - frame.x) < halfWidth + frame.halfWidth + clearance
        && Math.abs(center.y - frame.y) < halfHeight + frame.halfHeight + clearance)) return undefined;
    }
    return bounded;
  };
  // The natural home is the same open slot the bond tool would use.
  if (options.growthPoint) {
    const point = clearPoint(options.growthPoint);
    if (point) return point;
  }
  const bondLength = ChemDraftSyntheticStylePreset.drawing.bondLengthPx;
  const placementRadius = Math.max(18 * 1.35, bondLength * 0.55);
  const neighborAngles = molecule.bonds
    .filter(bond => bond.fromAtomId === atomId || bond.toAtomId === atomId)
    .map(bond => molecule.atoms.find(candidate => candidate.id === (bond.fromAtomId === atomId ? bond.toAtomId : bond.fromAtomId)))
    .filter((candidate): candidate is MoleculeAtom => candidate !== undefined)
    .map(neighbor => Math.atan2(neighbor.y - atom.y, neighbor.x - atom.x));
  // Preserve the tool's exact angle arithmetic and tie-breaking. The growth planner's
  // largestGapBisectors treats nearly equal gaps as tied and uses different rounding.
  const normalizePlacementAngle = (angle: number) => {
    let normalized = angle % (Math.PI * 2);
    if (normalized < 0) normalized += Math.PI * 2;
    return normalized;
  };
  const placementAngularDistance = (left: number, right: number) => {
    const delta = Math.abs(normalizePlacementAngle(left) - normalizePlacementAngle(right));
    return Math.min(delta, Math.PI * 2 - delta);
  };
  const normalizedAngles = neighborAngles.map(normalizePlacementAngle).sort((left, right) => left - right);
  const preferredOpenAngle = normalizedAngles.map((angle, index) => {
    const nextAngle = normalizedAngles[(index + 1) % normalizedAngles.length] ?? angle;
    const wrappedNext = index === normalizedAngles.length - 1 ? nextAngle + Math.PI * 2 : nextAngle;
    const gap = wrappedNext - angle;
    return { gap, midpoint: normalizePlacementAngle(angle + gap / 2) };
  }).sort((left, right) => right.gap - left.gap || left.midpoint - right.midpoint)[0]?.midpoint ?? -Math.PI / 4;
  const otherAtoms = molecule.atoms.filter(candidate => candidate.id !== atomId);
  const chargeDistanceScore = chargeScorer();
  const ringStep = Math.max(mark.width, mark.height) + clearance;
  // The rings reach across the page. A page with no finite size (an unbounded caller) gets a
  // finite reach instead, and the count is capped, so a search that finds no free spot ends.
  const ringCount = occupiedFrames.length ? electronMarkSearchRingCount(pageWidth, pageHeight, ringStep) : 1;
  for (let ring = 0; ring < ringCount; ring++) {
    const radius = placementRadius + ring * ringStep;
    const candidates = Array.from({ length: 16 }, (_, index) => {
      const angle = -Math.PI + index * Math.PI / 8;
      const point = { x: atom.x + Math.cos(angle) * radius, y: atom.y + Math.sin(angle) * radius };
      const placed = clearPoint(point);
      if (!placed) return [];
      const boundaryPenalty = distance(point, placed);
      const bondSeparation = neighborAngles.length === 0 ? Math.PI
        : Math.min(...neighborAngles.map(neighborAngle => placementAngularDistance(angle, neighborAngle)));
      const atomDistanceScore = otherAtoms.reduce((sum, otherAtom) => sum + Math.min(1, distance(placed, otherAtom) / (bondLength * 1.5)), 0);
      const preferredScore = 1 - placementAngularDistance(angle, preferredOpenAngle) / Math.PI;
      return [{ point: placed,
        score: bondSeparation * 1000 + atomDistanceScore * 20 + chargeDistanceScore(placed) * 10 + preferredScore - boundaryPenalty * 10 }];
    }).flat();
    const point = candidates.sort((left, right) => right.score - left.score || left.point.y - right.point.y || left.point.x - right.point.x)[0]?.point;
    if (point) return point;
  }
  return undefined;
}

/**
 * The direct-edit catcher shares the symbol's frame and rotation, including its blank corners.
 * A charge glyph is always drawn upright (see `chargeMarkFragment`), so its catcher is upright
 * too, whatever the frame's shape: a rotated box around a non-square frame would no longer
 * cover the glyph the user sees.
 */
export function electronMarkHitCatcherAttributes(object: ElectronMarkObject) {
  return {
    x: object.x, y: object.y, width: object.width, height: object.height,
    transform: object.markKind === "charge" ? undefined : rotationTransform(object)
  };
}

function electronMarkUsesScaledGeometry(object: ElectronMarkObject, directEditing = false): boolean {
  return directEditing || object.width !== 18 || object.height !== 18 ||
    (typeof object.style.strokeWidth === "number" && Number.isFinite(object.style.strokeWidth) && object.style.strokeWidth !== 1.5);
}

/**
 * Single charge and electron symbols use vector strokes so their circled forms stay crisp at any
 * zoom, while multi-magnitude marks use a text glyph such as "2+" or "3−". The default single
 * charge glyph is the circled form (⊕/⊖) — the plain +/− is an explicit variant — and a `radical`
 * charge carries the unpaired-electron dot beside the sign (•+ / •−).
 */
function chargeMarkFragment(object: ElectronMarkObject, layerIndex: number, scaled: boolean): PageSvgElementFragment {
  const rawCharge = typeof object.charge === "number" && Number.isInteger(object.charge) && object.charge !== 0
    ? object.charge
    : 1;
  const sign = rawCharge < 0 ? -1 : 1;
  const magnitude = Math.min(9, Math.abs(rawCharge));
  const centerX = object.x + object.width / 2;
  const centerY = object.y + object.height / 2;
  const radius = Math.min(object.width, object.height) * (magnitude > 1 ? 0.42 : 0.32);
  const barHalf = radius * 0.55;
  const strokeWidth = scaled ? electronMarkStrokeWidth(object) : 1.5;
  const sizeScale = Math.min(object.width, object.height) / 18;
  const circled = object.chargeStyle !== "plain" && object.radical !== true;
  const children: PageSvgElementFragment[] = [];
  let radicalDotRadius = scaled ? (1.35 + strokeWidth * 0.5) * sizeScale : 2.1;
  let radicalDotX = centerX - radius * 0.75;

  if (circled) {
    children.push(elementFragment("circle", `charge-circle-${object.id}`, {
      cx: centerX,
      cy: centerY,
      r: radius,
      fill: "none",
      stroke: "#111111",
      "stroke-width": strokeWidth
    }));
  }

  if (magnitude > 1) {
    // Multi-magnitude marks read as text ("2+", "3−") — vector bars can't carry the numeral.
    // Below the legacy thickness use the regular face, then add a small positive outline.
    // Numeric weights between regular/bold can resolve to the same face on non-variable fonts.
    const thin = scaled && strokeWidth < 1.5;
    const textStrokeWidth = thin ? Math.max(0, strokeWidth - 0.5) * 0.4 : Math.max(0, strokeWidth - 1.5) * 0.4;
    children.push(elementFragment("text", `charge-count-${object.id}`, {
      x: centerX,
      y: centerY,
      "text-anchor": "middle",
      "dominant-baseline": "central",
      "font-family": "Arial, Helvetica, sans-serif",
      "font-size": radius * 1.35,
      "font-weight": thin ? 400 : 700,
      fill: "#111111",
      ...(scaled ? { stroke: "#111111", "stroke-width": textStrokeWidth } : {})
    }, [textFragment(`charge-count-text-${object.id}`, `${magnitude}${sign > 0 ? "+" : "−"}`)]));
  } else {
    let signHalf = circled ? barHalf : radius * 0.85;
    let signX = object.radical === true ? centerX + radius * 0.45 : centerX;
    if (object.radical === true && scaled) {
      // Keep the dot separate from the sign's round cap, even at maximum thickness.
      const gap = 0.5 * sizeScale;
      const fit = Math.max(0, Math.min(1, (object.width - strokeWidth - gap) / (2 * radicalDotRadius + 2 * signHalf)));
      radicalDotRadius *= fit;
      signHalf *= fit;
      const totalWidth = 2 * radicalDotRadius + 2 * signHalf + strokeWidth + gap;
      radicalDotX = centerX - totalWidth / 2 + radicalDotRadius;
      signX = centerX + totalWidth / 2 - signHalf - strokeWidth / 2;
    }
    children.push(elementFragment("line", `charge-bar-${object.id}`, {
      x1: signX - signHalf,
      y1: centerY,
      x2: signX + signHalf,
      y2: centerY,
      stroke: "#111111",
      "stroke-width": strokeWidth,
      "stroke-linecap": "round"
    }));
    if (sign > 0) {
      children.push(elementFragment("line", `charge-bar-vertical-${object.id}`, {
        x1: signX,
        y1: centerY - signHalf,
        x2: signX,
        y2: centerY + signHalf,
        stroke: "#111111",
        "stroke-width": strokeWidth,
        "stroke-linecap": "round"
      }));
    }
  }
  if (object.radical === true) {
    if (magnitude > 1) {
      radicalDotX = scaled
        ? centerX - radius * 1.35 * 0.6 - radicalDotRadius - sizeScale
        : centerX - (radius * 1.35 * 0.6 + 3.1);
    }
    children.push(elementFragment("circle", `charge-radical-${object.id}`, {
      cx: radicalDotX,
      cy: centerY,
      r: radicalDotRadius,
      fill: "#111111"
    }));
  }

  return elementFragment("g", `object-${object.id}`, objectAttributes(object, layerIndex, {
    "data-mark-kind": "charge",
    "data-charge": sign * magnitude,
    "data-charge-style": circled ? "circled" : "plain",
    ...(object.radical === true ? { "data-charge-radical": "true" } : {}),
    // The stored rotation stays on the object (lone pairs need it), but a charge glyph is text-like:
    // turned about 90 degrees a circled minus reads as a slashed circle. Keep it, and the dot beside
    // a radical-ion sign, upright. The click area (electronMarkHitCatcherAttributes), the page-fit
    // frame (objectFrameBoundsForPageFit), the Copy As crop, and the selection outline and handles
    // stay upright too. Placement clearance and keep-out code still use the frame turned by the
    // stored rotation: the drop/tool placement clearance and page clamp (electronMarkFrameHalfExtents),
    // the style-preset label clearance (electronMarkCentreClearOfAtomLabel) and the valence-badge
    // keep-out box (atomProblemBadgeCentre). For a square frame their turned box only grows around the
    // upright one; for a non-square frame (imported or resized) it can leave out part of the upright frame.
  }), children);
}

/**
 * Where a mechanism-arrow endpoint lives right now. Atom anchors follow their atom, object
 * anchors (charge marks) follow their object's center — so an arrow drawn onto a molecule
 * stays attached as the molecule moves.
 */
export function resolvePageAnchorPoint(
  page: DocumentPage,
  anchor: MechanismArrowObject["source"]
): { x: number; y: number } | undefined {
  if (anchor.kind === "point") {
    return anchor.point;
  }

  const object = page.objects.find((candidate) => candidate.id === anchor.objectId);
  if (!object) {
    return undefined;
  }

  if (anchor.kind === "atom" && object.type === "molecule") {
    const atom = object.atoms.find((candidate) => candidate.id === anchor.atomId);
    return atom ? { x: atom.x, y: atom.y } : undefined;
  }

  if (anchor.kind === "object") {
    return { x: object.x + object.width / 2, y: object.y + object.height / 2 };
  }

  return undefined;
}

export interface MechanismArrowGeometry {
  source: { x: number; y: number };
  target: { x: number; y: number };
  /** The Bezier control points in effect — stored ones, or the defaults for a fresh arrow. */
  controls: { x: number; y: number }[];
  pathD: string;
  /** Unit tangent at the target end, for the arrowhead. */
  headTangent: { x: number; y: number };
}

/** Endpoints pull back this far from the anchored atom/charge center so heads never sit on labels. */
export const mechanismArrowEndClearancePx = 8;

export function defaultMechanismArrowControls(
  source: { x: number; y: number },
  target: { x: number; y: number }
): { x: number; y: number }[] {
  const dx = target.x - source.x;
  const dy = target.y - source.y;
  const length = Math.hypot(dx, dy) || 1;
  const normal = { x: -dy / length, y: dx / length };
  const bulge = Math.max(14, length * 0.3);
  // Short hops take one handle (a simple hump); long reaches get two so the curve can snake.
  if (length < 100) {
    return [{
      x: source.x + dx * 0.5 + normal.x * bulge,
      y: source.y + dy * 0.5 + normal.y * bulge
    }];
  }
  return [
    { x: source.x + dx * (1 / 3) + normal.x * bulge, y: source.y + dy * (1 / 3) + normal.y * bulge },
    { x: source.x + dx * (2 / 3) + normal.x * bulge, y: source.y + dy * (2 / 3) + normal.y * bulge }
  ];
}

export function mechanismArrowGeometry(
  page: DocumentPage,
  object: MechanismArrowObject
): MechanismArrowGeometry | undefined {
  const sourceCenter = resolvePageAnchorPoint(page, object.source);
  const targetCenter = resolvePageAnchorPoint(page, object.target);
  if (!sourceCenter || !targetCenter) {
    return undefined;
  }

  const controls = object.controlPoints.length > 0
    ? object.controlPoints
    : defaultMechanismArrowControls(sourceCenter, targetCenter);

  const pullToward = (from: { x: number; y: number }, toward: { x: number; y: number }) => {
    const dx = toward.x - from.x;
    const dy = toward.y - from.y;
    const length = Math.hypot(dx, dy);
    if (length <= mechanismArrowEndClearancePx) {
      return from;
    }
    return {
      x: from.x + (dx / length) * mechanismArrowEndClearancePx,
      y: from.y + (dy / length) * mechanismArrowEndClearancePx
    };
  };
  const source = pullToward(sourceCenter, controls[0]);
  const target = pullToward(targetCenter, controls[controls.length - 1]);

  const pathD = controls.length === 1
    ? `M ${source.x} ${source.y} Q ${controls[0].x} ${controls[0].y} ${target.x} ${target.y}`
    : `M ${source.x} ${source.y} C ${controls[0].x} ${controls[0].y} ${controls[1].x} ${controls[1].y} ${target.x} ${target.y}`;

  const lastControl = controls[controls.length - 1];
  const tangentLength = Math.hypot(target.x - lastControl.x, target.y - lastControl.y) || 1;
  const headTangent = {
    x: (target.x - lastControl.x) / tangentLength,
    y: (target.y - lastControl.y) / tangentLength
  };

  return { source, target, controls, pathD, headTangent };
}

/**
 * An electron-pushing arrow: a Bezier anchored to chemistry at both ends, with a filled head for
 * pair transfer or a single-sided (fishhook) head for one electron.
 */
function mechanismArrowFragment(
  object: MechanismArrowObject,
  page: DocumentPage,
  layerIndex: number
): PageSvgElementFragment | undefined {
  const geometry = mechanismArrowGeometry(page, object);
  if (!geometry) {
    return undefined;
  }

  const headSize = 9;
  const { headTangent, target } = geometry;
  const headNormal = { x: -headTangent.y, y: headTangent.x };
  const back = { x: target.x - headTangent.x * headSize, y: target.y - headTangent.y * headSize };
  const headHalfWidth = headSize * 0.45;
  const fullHead = `${target.x},${target.y} ` +
    `${back.x + headNormal.x * headHalfWidth},${back.y + headNormal.y * headHalfWidth} ` +
    `${back.x - headNormal.x * headHalfWidth},${back.y - headNormal.y * headHalfWidth}`;
  const halfHead = `${target.x},${target.y} ` +
    `${back.x + headNormal.x * headHalfWidth},${back.y + headNormal.y * headHalfWidth} ` +
    `${back.x + headNormal.x * (headHalfWidth * 0.2)},${back.y + headNormal.y * (headHalfWidth * 0.2)}`;

  return elementFragment("g", `object-${object.id}`, objectAttributes(object, layerIndex, {
    "data-mechanism-arrow-kind": object.arrowKind,
    transform: rotationTransform(object)
  }), [
    elementFragment("path", `mechanism-shaft-${object.id}`, {
      d: geometry.pathD,
      fill: "none",
      stroke: "#111111",
      "stroke-width": typeof object.style.strokeWidth === "number" ? object.style.strokeWidth : 1.6,
      "stroke-linecap": "round"
    }),
    elementFragment("polygon", `mechanism-head-${object.id}`, {
      points: object.arrowKind === "half-headed" ? halfHead : fullHead,
      fill: "#111111",
      stroke: "none"
    })
  ]);
}

/** A lone pair (two dots) or a single unpaired-electron dot. */
function electronMarkStrokeWidth(object: ElectronMarkObject): number {
  const width = object.style.strokeWidth;
  return typeof width === "number" && Number.isFinite(width) ? Math.max(0.5, Math.min(5.5, width)) : 1.5;
}

function electronDotMarkFragment(object: ElectronMarkObject, layerIndex: number, scaled: boolean): PageSvgElementFragment {
  return elementFragment("g", `object-${object.id}`, objectAttributes(object, layerIndex, {
    "data-mark-kind": object.markKind,
    transform: rotationTransform(object)
  }), electronDotFragments(object, scaled));
}

/**
 * The dots of a lone-pair or radical-dot mark, centered in its frame: the one glyph both a stored mark
 * (`electronDotMarkFragment`) and a lone hydrogen atom's implied radical (`impliedRadicalFragments`)
 * draw.
 */
function electronDotFragments(object: ElectronMarkObject, scaled: boolean): PageSvgElementFragment[] {
  const centerX = object.x + object.width / 2;
  const centerY = object.y + object.height / 2;
  const sizeScale = Math.min(object.width, object.height) / 18;
  const dotRadius = scaled ? (1.35 + electronMarkStrokeWidth(object) * 0.5) * sizeScale : 2.1;
  const spacing = scaled ? Math.max(2.1 * 1.6 * sizeScale, dotRadius * 1.1) : dotRadius * 1.6;
  const dots = object.markKind === "lone-pair"
    ? [centerX - spacing, centerX + spacing]
    : [centerX];
  return dots.map((dotX, index) =>
    elementFragment("circle", `electron-dot-${object.id}-${index}`, {
      cx: dotX,
      cy: centerY,
      r: dotRadius,
      fill: "#111111"
    })
  );
}

/**
 * The radical a lone hydrogen atom implies (chem-core's `atomImpliedRadicalCount`: a lone, neutral H,
 * D or T is one atom with one unpaired electron, owner decision 2026-11-23), drawn with the default
 * radical-dot mark's own glyph (`electronDotFragments`). It is derived from the atom and never
 * stored, so it is drawn inside the molecule's own object, in the molecule's frame: it moves,
 * rotates and is selected with the molecule, and bonding, charging or marking the atom removes it.
 * The spot is the radical tool's (`electronMarkPlacementPointForAtom`), started at the atom and
 * cleared from its label, so the dot sits just beyond the label's upper right.
 */
function impliedRadicalFragments(object: MoleculeObject): PageSvgElementFragment[] {
  const bonded = new Set(object.bonds.flatMap((bond) => [bond.fromAtomId, bond.toAtomId]));
  return object.atoms.flatMap((atom) => {
    if (bonded.has(atom.id) || atomImpliedRadicalCount(atom, []) === 0) return [];
    const unbounded = Number.POSITIVE_INFINITY;
    const beside = electronMarkPlacementPointForAtom(object, atom.id, [], unbounded, unbounded, { growthPoint: { x: atom.x, y: atom.y } });
    // A label that draws nothing leaves the atom's own point: take the tool's open-angle spot instead.
    const center = beside && distance(beside, atom) > 1
      ? beside
      : electronMarkPlacementPointForAtom(object, atom.id, [], unbounded, unbounded);
    if (!center) return [];
    const mark: ElectronMarkObject = {
      id: `${object.id}-implied-radical-${atom.id}`, type: "electron-mark", markKind: "radical-dot",
      x: center.x - 9, y: center.y - 9, width: 18, height: 18, rotation: 0, style: {},
      anchor: { kind: "atom", objectId: object.id, atomId: atom.id }
    };
    return [elementFragment("g", `implied-radical-${object.id}-${atom.id}`, {
      class: "native-implied-radical",
      "data-mark-kind": "radical-dot",
      "data-implied-radical-atom-id": atom.id
    }, electronDotFragments(mark, false))];
  });
}

function graphicObjectFragment(
  object: GraphicObject,
  warnings: PageSvgRenderWarning[],
  layerIndex: number
): PageSvgElementFragment {
  warnForGraphicSvgEffects(object, warnings);
  const plan = planNativeArtVisual(object, { coordinateSpace: "page" });
  const freehandPath = graphicObjectIsFreehandPath(object);
  const gradientId = `graphic-gloss-${object.id}`;
  const fillAttrs = plan.glossGradient
    ? {
        fill: `url(#${gradientId})`
      }
    : svgPaintAttrs("fill", plan.fill.paint, `graphic-fill-${object.id}`);
  const strokeAttrs = {
    class: "graphic-glyph-stroke",
    ...svgPaintAttrs("stroke", plan.stroke.paint, `graphic-stroke-${object.id}`),
    "stroke-width": plan.stroke.width,
    "stroke-dasharray": plan.stroke.dasharray,
    "stroke-linecap": plan.stroke.lineCap,
    "stroke-linejoin": plan.stroke.lineJoin,
    "stroke-miterlimit": plan.stroke.miterLimit
  };
  const closedFillEffectSource = plan.capabilities.supportsFill && !plan.capabilities.isOpenStroke;
  const pathFillEffectSource = freehandPath || closedFillEffectSource || !plan.capabilities.supportsStroke;
  const hasSketchEffect = plan.effects.some((effect) => effect.kind === "sketch");
  const cleanStrokeAttrs = hasSketchEffect ? { ...strokeAttrs, stroke: "none" } : strokeAttrs;
  const sketchEffectSourceFragments = hasSketchEffect ? svgSketchEffectSourceFragments(plan, object.id) : [];
  const sketchEffectLayerFragments = svgEffectLayerFragmentsForSource(plan.effects, object.id, sketchEffectSourceFragments);
  const effectLayerFragmentsForSource = (source: PageSvgElementFragment | undefined) =>
    hasSketchEffect
      ? sketchEffectLayerFragments
      : svgEffectLayerFragmentsForSource(plan.effects, object.id, source ? [source] : []);
  const children: PageSvgFragment[] = [
    ...svgPaintDefinitionFragments(plan.fill.paint, `graphic-fill-${object.id}`),
    ...svgPaintDefinitionFragments(plan.stroke.paint, `graphic-stroke-${object.id}`),
    ...(plan.glossGradient ? [
      elementFragment("defs", `graphic-gloss-defs-${object.id}`, {}, [
        elementFragment("radialGradient", `graphic-gloss-gradient-${object.id}`, {
          id: gradientId,
          cx: plan.glossGradient.cx,
          cy: plan.glossGradient.cy,
          r: plan.glossGradient.r,
          gradientTransform: plan.glossGradient.gradientTransform,
          gradientUnits: "userSpaceOnUse"
        }, svgGradientStopFragments(plan.glossGradient.stops, `graphic-gloss-${object.id}`, plan.fill.opacity))
      ])
    ] : [])
  ];
  let renderedGraphic = false;

  if (plan.projectedShapePathD) {
    renderedGraphic = true;
    const source = !hasSketchEffect
      ? elementFragment("path", `graphic-effect-source-${object.id}`, {
          d: plan.projectedShapePathD,
          ...svgEffectSourceAttrs(plan, closedFillEffectSource)
        })
      : undefined;
    children.push(...effectLayerFragmentsForSource(source));
    children.push(elementFragment("path", `graphic-projected-${object.id}`, {
      d: plan.projectedShapePathD,
      ...cleanStrokeAttrs,
      class: "graphic-glyph-stroke graphic-glyph-projected-shape",
      ...fillAttrs
    }));
  } else if (object.graphicKind === "line" && plan.line) {
    renderedGraphic = true;
    const visibleLine = plan.visibleLine ?? plan.line;
    const source = !hasSketchEffect
      ? elementFragment("line", `graphic-effect-source-${object.id}`, {
          x1: visibleLine.x1,
          y1: visibleLine.y1,
          x2: visibleLine.x2,
          y2: visibleLine.y2,
          ...svgEffectSourceAttrs(plan, false),
          transform: plan.projectionTransform
        })
      : undefined;
    children.push(...effectLayerFragmentsForSource(source));
    children.push(elementFragment("line", `graphic-line-${object.id}`, {
      x1: visibleLine.x1,
      y1: visibleLine.y1,
      x2: visibleLine.x2,
      y2: visibleLine.y2,
      ...cleanStrokeAttrs,
      transform: plan.projectionTransform
    }));
  } else if (plan.pathD) {
    renderedGraphic = true;
    const source = !hasSketchEffect
      ? elementFragment("path", `graphic-effect-source-${object.id}`, {
          d: plan.visiblePathD ?? plan.pathD,
          ...svgEffectSourceAttrs(plan, pathFillEffectSource),
          transform: plan.projectionTransform
        })
      : undefined;
    children.push(...effectLayerFragmentsForSource(source));
    children.push(elementFragment("path", `graphic-path-${object.id}`, {
      d: plan.visiblePathD ?? plan.pathD,
      ...cleanStrokeAttrs,
      class: "graphic-glyph-stroke graphic-glyph-path",
      ...(freehandPath || plan.capabilities.supportsFill ? fillAttrs : { fill: "none" }),
      transform: plan.projectionTransform
    }));
  } else if (object.graphicKind === "rect") {
    renderedGraphic = true;
    const source = !hasSketchEffect
      ? elementFragment("rect", `graphic-effect-source-${object.id}`, {
          x: object.x + plan.stroke.width / 2,
          y: object.y + plan.stroke.width / 2,
          width: Math.max(object.width - plan.stroke.width, 0.5),
          height: Math.max(object.height - plan.stroke.width, 0.5),
          rx: plan.cornerRadius,
          ry: plan.cornerRadius,
          ...svgEffectSourceAttrs(plan, closedFillEffectSource)
        })
      : undefined;
    children.push(...effectLayerFragmentsForSource(source));
    children.push(elementFragment("rect", `graphic-rect-${object.id}`, {
      x: object.x + plan.stroke.width / 2,
      y: object.y + plan.stroke.width / 2,
      width: Math.max(object.width - plan.stroke.width, 0.5),
      height: Math.max(object.height - plan.stroke.width, 0.5),
      rx: plan.cornerRadius,
      ry: plan.cornerRadius,
      ...cleanStrokeAttrs,
      ...fillAttrs
    }));
  } else if (object.graphicKind === "ellipse") {
    renderedGraphic = true;
    const source = !hasSketchEffect
      ? elementFragment("ellipse", `graphic-effect-source-${object.id}`, {
          cx: object.x + object.width / 2,
          cy: object.y + object.height / 2,
          rx: Math.max(object.width / 2 - plan.stroke.width / 2, 0.5),
          ry: Math.max(object.height / 2 - plan.stroke.width / 2, 0.5),
          ...svgEffectSourceAttrs(plan, closedFillEffectSource)
        })
      : undefined;
    children.push(...effectLayerFragmentsForSource(source));
    children.push(elementFragment("ellipse", `graphic-ellipse-${object.id}`, {
      cx: object.x + object.width / 2,
      cy: object.y + object.height / 2,
      rx: Math.max(object.width / 2 - plan.stroke.width / 2, 0.5),
      ry: Math.max(object.height / 2 - plan.stroke.width / 2, 0.5),
      ...cleanStrokeAttrs,
      ...fillAttrs
    }));
  }

  if (renderedGraphic) {
    children.push(...svgSketchEffectFragments(plan, object.id));
    children.push(...svgFlattenedGraphicMarkerFragments(plan, object.id));
    return elementFragment("g", `object-${object.id}`, objectAttributes(object, layerIndex, {
      opacity: plan.opacity === 1 ? undefined : plan.opacity,
      transform: rotationTransform(object)
    }), children);
  }

  warnings.push({
    code: "export.svg.graphic_fallback",
    message: `SVG export used a labeled fallback for graphic kind "${object.graphicKind}".`,
    objectId: object.id
  });
  return fallbackObjectFragment(object, layerIndex);
}

function graphicObjectIsFreehandPath(object: GraphicObject): boolean {
  return object.graphicKind === "path" && object.data.artPathKind === "freehand";
}

function svgPaintAttrs(
  attribute: "fill" | "stroke",
  paint: NativeArtPaintPlan,
  id: string
): Record<string, PageSvgAttributeValue> {
  const value = svgPaintValue(paint, id);
  if (paint.kind === "solid") {
    return {
      [attribute]: value,
      [`${attribute}-opacity`]: paint.opacity === 1 ? undefined : paint.opacity
    };
  }

  return { [attribute]: value };
}

function svgPaintValue(paint: NativeArtPaintPlan, id: string): string {
  if (paint.kind === "none") {
    return "none";
  }
  if (paint.kind === "solid") {
    return paint.color;
  }
  return `url(#${id})`;
}

function svgPaintDefinitionFragments(paint: NativeArtPaintPlan, id: string): PageSvgFragment[] {
  if (paint.kind === "linear-gradient") {
    return [
      elementFragment("defs", `${id}-defs`, {}, [
        elementFragment("linearGradient", `${id}-gradient`, {
          id,
          x1: paint.x1,
          y1: paint.y1,
          x2: paint.x2,
          y2: paint.y2,
          gradientTransform: paint.gradientTransform,
          gradientUnits: "userSpaceOnUse"
        }, svgGradientStopFragments(paint.stops, id))
      ])
    ];
  }

  if (paint.kind === "radial-gradient") {
    return [
      elementFragment("defs", `${id}-defs`, {}, [
        elementFragment("radialGradient", `${id}-gradient`, {
          id,
          cx: paint.cx,
          cy: paint.cy,
          r: paint.r,
          fx: paint.fx,
          fy: paint.fy,
          gradientTransform: paint.gradientTransform,
          gradientUnits: "userSpaceOnUse"
        }, svgGradientStopFragments(paint.stops, id))
      ])
    ];
  }

  return [];
}

function svgEffectSourceAttrs(
  plan: NativeArtVisualPlan,
  includeFill: boolean
): Record<string, PageSvgAttributeValue> | undefined {
  const hasFilter = plan.effects.some((effect) => effect.kind === "shadow" || effect.kind === "glow");
  if (!hasFilter) {
    return undefined;
  }

  return {
    class: "graphic-glyph-effect-source",
    "data-graphic-effect-source": "true",
    fill: includeFill && plan.fill.paint.kind !== "none" ? "#000000" : "none",
    stroke: plan.capabilities.supportsStroke && plan.stroke.paint.kind !== "none" ? "#000000" : "none",
    "stroke-width": plan.stroke.width,
    "stroke-dasharray": plan.stroke.dasharray,
    "stroke-linecap": plan.stroke.lineCap,
    "stroke-linejoin": plan.stroke.lineJoin,
    "stroke-miterlimit": plan.stroke.miterLimit,
    "vector-effect": "non-scaling-stroke",
    "pointer-events": "none"
  };
}

function svgEffectLayerFragmentsForSource(
  effects: readonly NativeArtEffectPlan[],
  objectId: string,
  sourceFragments: readonly PageSvgElementFragment[]
): PageSvgElementFragment[] {
  if (sourceFragments.length === 0) {
    return [];
  }

  return effects.flatMap((effect) => {
    if (effect.kind === "shadow") {
      const layers = [
        { width: effect.blurPx * 2, opacity: effect.opacity * 0.18 },
        { width: effect.blurPx, opacity: effect.opacity * 0.28 },
        { width: 0, opacity: effect.opacity * 0.54 }
      ];
      return layers.flatMap((layer, layerIndex) =>
        sourceFragments.map((source, sourceIndex) =>
          svgEffectLayerFragment(source, {
            objectId,
            effectKind: "shadow",
            color: effect.color,
            opacity: layer.opacity,
            strokeExpansion: layer.width,
            transform: `translate(${formatNumber(effect.offsetX)} ${formatNumber(effect.offsetY)})`,
            layerIndex,
            sourceIndex,
            includeFill: true
          })
        )
      );
    }

    if (effect.kind === "glow") {
      const layers = [
        { width: effect.spreadPx * 2 + effect.blurPx * 2.2, opacity: effect.opacity * 0.1 },
        { width: effect.spreadPx * 2 + effect.blurPx * 1.35, opacity: effect.opacity * 0.16 },
        { width: effect.spreadPx * 2 + effect.blurPx * 0.65, opacity: effect.opacity * 0.24 },
        { width: effect.spreadPx * 2, opacity: effect.opacity * 0.32 }
      ];
      return layers.flatMap((layer, layerIndex) =>
        sourceFragments.map((source, sourceIndex) =>
          svgEffectLayerFragment(source, {
            objectId,
            effectKind: "glow",
            color: effect.color,
            opacity: layer.opacity,
            strokeExpansion: layer.width,
            layerIndex,
            sourceIndex,
            includeFill: false
          })
        )
      );
    }

    return [];
  });
}

function svgEffectLayerFragment(
  source: PageSvgElementFragment,
  options: {
    objectId: string;
    effectKind: "shadow" | "glow";
    color: string;
    opacity: number;
    strokeExpansion: number;
    transform?: string;
    layerIndex: number;
    sourceIndex: number;
    includeFill: boolean;
  }
): PageSvgElementFragment {
  const sourceStroke = source.attrs.stroke;
  const sourceFill = source.attrs.fill;
  const hasStroke = sourceStroke !== undefined && sourceStroke !== "none";
  const hasFill = sourceFill !== undefined && sourceFill !== "none";
  const baseStrokeWidth = svgNumericAttribute(source.attrs["stroke-width"]) ?? 0;
  const effectStrokeWidth = hasStroke
    ? Math.max(0.5, baseStrokeWidth + options.strokeExpansion)
    : undefined;
  return {
    ...source,
    key: `${source.key}-${options.effectKind}-${options.layerIndex}-${options.sourceIndex}`,
    attrs: {
      ...source.attrs,
      class: "graphic-glyph-effect-layer",
      "data-graphic-effect": options.effectKind,
      "data-graphic-effect-layer": options.layerIndex + 1,
      "data-graphic-effect-source": undefined,
      fill: options.includeFill && hasFill ? options.color : "none",
      "fill-opacity": options.includeFill && hasFill ? clampSvgOpacity(options.opacity) : undefined,
      stroke: hasStroke ? options.color : "none",
      "stroke-width": effectStrokeWidth,
      "stroke-opacity": hasStroke ? clampSvgOpacity(options.opacity) : undefined,
      transform: appendSvgTransform(source.attrs.transform, options.transform),
      "pointer-events": "none"
    },
    children: source.children
  };
}

function svgNumericAttribute(value: PageSvgAttributeValue): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function clampSvgOpacity(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function appendSvgTransform(
  existing: PageSvgAttributeValue,
  next: string | undefined
): PageSvgAttributeValue {
  if (!next) {
    return existing;
  }
  return existing ? `${existing} ${next}` : next;
}

type SvgEffectFilterRegion = { x: number; y: number; width: number; height: number };

function svgEffectPadding(effect: NativeArtEffectPlan): number {
  if (effect.kind === "shadow") {
    return Math.max(Math.abs(effect.offsetX), Math.abs(effect.offsetY)) + effect.blurPx * 4 + 2;
  }
  if (effect.kind === "glow") {
    return effect.blurPx * 4 + effect.spreadPx * 2 + 2;
  }
  return 0;
}

function svgEffectFilterRegionForBounds(
  effects: readonly NativeArtEffectPlan[],
  bounds: { x: number; y: number; width: number; height: number }
): SvgEffectFilterRegion {
  const padding = Math.max(24, ...effects.map(svgEffectPadding));
  return {
    x: bounds.x - padding,
    y: bounds.y - padding,
    width: Math.max(bounds.width + padding * 2, 1),
    height: Math.max(bounds.height + padding * 2, 1)
  };
}

function svgEffectDefinitionFragments(plan: NativeArtVisualPlan, id: string): PageSvgFragment[] {
  return svgEffectDefinitionFragmentsForEffects(
    plan.effects,
    id,
    svgEffectFilterRegionForBounds(plan.effects, plan.frameBounds)
  );
}

function svgEffectDefinitionFragmentsForEffects(
  effects: readonly NativeArtEffectPlan[],
  id: string,
  region: SvgEffectFilterRegion
): PageSvgFragment[] {
  const filterEffects = effects.filter((effect): effect is Extract<NativeArtEffectPlan, { kind: "shadow" | "glow" }> =>
    effect.kind === "shadow" || effect.kind === "glow"
  );
  if (filterEffects.length === 0) {
    return [];
  }

  const filterChildren: PageSvgFragment[] = [];
  const mergeInputs: string[] = [];
  filterEffects.forEach((effect) => {
    if (effect.kind === "shadow") {
      const blurResult = `${id}-shadow-blur`;
      const offsetResult = `${id}-shadow-offset`;
      const floodResult = `${id}-shadow-color`;
      const result = `${id}-shadow`;
      filterChildren.push(
        elementFragment("feGaussianBlur", blurResult, {
          in: "SourceAlpha",
          stdDeviation: effect.blurPx,
          result: blurResult
        }),
        elementFragment("feOffset", offsetResult, {
          in: blurResult,
          dx: effect.offsetX,
          dy: effect.offsetY,
          result: offsetResult
        }),
        elementFragment("feFlood", floodResult, {
          "flood-color": effect.color,
          "flood-opacity": effect.opacity,
          result: floodResult
        }),
        elementFragment("feComposite", result, {
          in: floodResult,
          in2: offsetResult,
          operator: "in",
          result
        })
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
      filterChildren.push(elementFragment("feMorphology", spreadResult, {
        in: "SourceAlpha",
        operator: "dilate",
        radius: effect.spreadPx,
        result: spreadResult
      }));
    }
    filterChildren.push(
      elementFragment("feGaussianBlur", blurResult, {
        in: blurInput,
        stdDeviation: effect.blurPx,
        result: blurResult
      }),
      elementFragment("feFlood", floodResult, {
        "flood-color": effect.color,
        "flood-opacity": effect.opacity,
        result: floodResult
      }),
      elementFragment("feComposite", compositeResult, {
        in: floodResult,
        in2: blurResult,
        operator: "in",
        result: compositeResult
      })
    );
    mergeInputs.push(compositeResult);
  });

  filterChildren.push(elementFragment("feMerge", `${id}-merge`, {}, [
    ...mergeInputs.map((input, index) => elementFragment("feMergeNode", `${id}-merge-${index}`, { in: input }))
  ]));

  return [
    elementFragment("defs", `${id}-defs`, {}, [
      elementFragment("filter", id, {
        id,
        filterUnits: "userSpaceOnUse",
        x: region.x,
        y: region.y,
        width: region.width,
        height: region.height,
        "color-interpolation-filters": "sRGB"
      }, filterChildren)
    ])
  ];
}

function svgSketchEffectFragments(plan: NativeArtVisualPlan, objectId: string): PageSvgFragment[] {
  const transform = plan.projectedShapePathD ? undefined : plan.projectionTransform;
  return svgSketchEffectFragmentsForEffects(plan.effects, objectId, {
    className: "graphic-glyph-sketch",
    dataAttribute: "data-graphic-effect",
    keyPrefix: "graphic-sketch",
    transform
  });
}

function svgSketchEffectSourceFragments(plan: NativeArtVisualPlan, objectId: string): PageSvgElementFragment[] {
  const sketch = plan.effects.find((effect) => effect.kind === "sketch");
  if (!sketch) {
    return [];
  }

  const transform = plan.projectedShapePathD ? undefined : plan.projectionTransform;
  return sketch.paths.map((path, index) => elementFragment("path", `graphic-sketch-effect-source-${objectId}-${index}`, {
    class: "graphic-glyph-effect-source",
    "data-graphic-effect-source": "true",
    d: path.d,
    fill: path.fill && path.fill !== "none" ? "#000000" : "none",
    stroke: "#000000",
    "stroke-width": path.strokeWidth,
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    transform,
    "pointer-events": "none"
  }));
}

function svgSketchEffectFragmentsForEffects(
  effects: readonly NativeArtEffectPlan[],
  objectId: string,
  options: {
    className: string;
    dataAttribute: string;
    keyPrefix: string;
    transform?: string;
  }
): PageSvgFragment[] {
  const sketch = effects.find((effect) => effect.kind === "sketch");
  if (!sketch) {
    return [];
  }

  return sketch.paths.map((path, index) => elementFragment("path", `${options.keyPrefix}-${objectId}-${index}`, {
    class: options.className,
    [options.dataAttribute]: "sketch",
    d: path.d,
    fill: path.fill ?? "none",
    stroke: path.stroke,
    "stroke-width": path.strokeWidth,
    "stroke-opacity": sketch.opacity === 1 ? undefined : sketch.opacity,
    "fill-opacity": path.fill && sketch.opacity !== 1 ? sketch.opacity : undefined,
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    transform: options.transform,
    "pointer-events": "none"
  }));
}

/** The no-reaction ✗ drawn across a shaft midpoint. Mirrors the canvas renderer's geometry (two
 *  strokes at ±45° to the local tangent, each `sizePx` long, centred on the mark point) — without
 *  this the mark was planned but never exported, so a no-reaction arrow left the app as an ordinary
 *  forward arrow. */
function svgFlattenedShaftMarkFragments(plan: NativeArtVisualPlan, objectId: string): PageSvgFragment[] {
  const mark = plan.shaftMark;
  if (!mark) {
    return [];
  }

  const normal = { x: -mark.direction.y, y: mark.direction.x };
  const arm = mark.sizePx / 2;
  const invSqrt2 = Math.SQRT1_2;
  const armA = {
    x: (mark.direction.x + normal.x) * invSqrt2,
    y: (mark.direction.y + normal.y) * invSqrt2
  };
  const armB = {
    x: (mark.direction.x - normal.x) * invSqrt2,
    y: (mark.direction.y - normal.y) * invSqrt2
  };
  const d = [
    `M ${formatNumber(mark.point.x - armA.x * arm)} ${formatNumber(mark.point.y - armA.y * arm)}`,
    `L ${formatNumber(mark.point.x + armA.x * arm)} ${formatNumber(mark.point.y + armA.y * arm)}`,
    `M ${formatNumber(mark.point.x - armB.x * arm)} ${formatNumber(mark.point.y - armB.y * arm)}`,
    `L ${formatNumber(mark.point.x + armB.x * arm)} ${formatNumber(mark.point.y + armB.y * arm)}`
  ].join(" ");
  return [elementFragment("path", `graphic-shaft-mark-${objectId}`, {
    "data-graphic-shaft-mark": mark.kind,
    d,
    fill: "none",
    stroke: plan.stroke.color,
    "stroke-opacity": plan.stroke.opacity === 1 ? undefined : plan.stroke.opacity,
    "stroke-width": Math.max(1.6, plan.stroke.width),
    "stroke-linecap": "round",
    transform: plan.projectionTransform
  })];
}

function svgFlattenedGraphicMarkerFragments(plan: NativeArtVisualPlan, objectId: string): PageSvgFragment[] {
  return [
    ...svgFlattenedShaftMarkFragments(plan, objectId),
    ...(plan.markerStart && plan.markerStartTerminal
      ? svgFlattenedMarkerFragments(
          plan.markerStart,
          plan.markerStartTerminal,
          `graphic-marker-start-${objectId}`,
          "start",
          plan.stroke.color,
          plan.stroke.opacity,
          plan.projectionTransform
        )
      : []),
    ...(plan.markerEnd && plan.markerEndTerminal
      ? svgFlattenedMarkerFragments(
          plan.markerEnd,
          plan.markerEndTerminal,
          `graphic-marker-end-${objectId}`,
          "end",
          plan.stroke.color,
          plan.stroke.opacity,
          plan.projectionTransform
        )
      : [])
  ];
}

function svgFlattenedMarkerFragments(
  marker: NativeArtMarkerPlan,
  terminal: NativeArtStrokeTerminalPlan,
  id: string,
  placement: "start" | "end",
  color: string,
  opacity: number,
  transform: string | undefined
): PageSvgFragment[] {
  const size = Math.max(2, marker.sizePx);
  const half = size / 2;
  const direction = marker.angleDegrees === 0
    ? markerTerminalDirection(terminal)
    : { x: Math.cos(degreesToRadians(marker.angleDegrees)), y: Math.sin(degreesToRadians(marker.angleDegrees)) };
  const normal = { x: -direction.y, y: direction.x };
  const strokeWidth = Math.max(1.4, size * 0.16);
  const strokeAttrs = {
    stroke: color,
    "stroke-opacity": opacity === 1 ? undefined : opacity,
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "stroke-width": strokeWidth
  };
  const fillAttrs = {
    fill: color,
    "fill-opacity": opacity === 1 ? undefined : opacity
  };

  const attrs = {
    id,
    "data-graphic-marker": placement,
    transform
  };
  const tip = terminal.point;
  const markerPoint = (back: number, offset: number): LayoutPoint => ({
    x: tip.x - direction.x * back + normal.x * offset,
    y: tip.y - direction.y * back + normal.y * offset
  });
  const markerPath = (points: readonly LayoutPoint[], closed = true): string => [
    `M ${formatNumber(points[0]?.x ?? tip.x)} ${formatNumber(points[0]?.y ?? tip.y)}`,
    ...points.slice(1).map((point) => `L ${formatNumber(point.x)} ${formatNumber(point.y)}`),
    closed ? "Z" : ""
  ].filter(Boolean).join(" ");

  if (marker.kind === "filled-arrow") {
    return [elementFragment("path", id, {
      ...attrs,
      d: markerPath([tip, markerPoint(size, -half), markerPoint(size, half)]),
      ...fillAttrs,
      stroke: "none"
    })];
  }

  if (marker.kind === "half-arrow") {
    // Fishhook: a single-sided barb whose inner point sits back along the shaft. Same geometry the
    // canvas draws (`reactSvgFlattenedMarker` in `apps/desktop/src/documentWindow/canvas/GraphicGlyph.tsx`) —
    // without this branch it fell through to the bar fallback below and every fishhook/equilibrium
    // head exported as a perpendicular crossbar.
    return [elementFragment("path", id, {
      ...attrs,
      d: markerPath([tip, markerPoint(size, -half), markerPoint(size * 0.4, 0)]),
      ...fillAttrs,
      stroke: "none"
    })];
  }

  if (marker.kind === "open-arrow") {
    return [elementFragment("path", id, {
      ...attrs,
      d: [
        `M ${formatNumber(tip.x)} ${formatNumber(tip.y)}`,
        `L ${formatNumber(markerPoint(size, -half).x)} ${formatNumber(markerPoint(size, -half).y)}`,
        `M ${formatNumber(tip.x)} ${formatNumber(tip.y)}`,
        `L ${formatNumber(markerPoint(size, half).x)} ${formatNumber(markerPoint(size, half).y)}`
      ].join(" "),
      fill: "none",
      ...strokeAttrs
    })];
  }

  if (marker.kind === "chevron") {
    return [elementFragment("path", id, {
      ...attrs,
      d: markerPath([
        tip,
        markerPoint(size * 0.82, -half),
        markerPoint(size * 0.52, 0),
        markerPoint(size * 0.82, half)
      ]),
      ...fillAttrs,
      stroke: "none"
    })];
  }

  if (marker.kind === "diamond") {
    return [elementFragment("path", id, {
      ...attrs,
      d: markerPath([
        tip,
        markerPoint(size * 0.5, -half),
        markerPoint(size, 0),
        markerPoint(size * 0.5, half)
      ]),
      ...fillAttrs,
      stroke: "none"
    })];
  }

  if (marker.kind === "dot") {
    const center = markerPoint(half, 0);
    return [elementFragment("circle", id, {
      ...attrs,
      cx: center.x,
      cy: center.y,
      r: Math.max(1, size * 0.38),
      ...fillAttrs
    })];
  }

  const barStart = markerPoint(0, -half);
  const barEnd = markerPoint(0, half);
  return [elementFragment("path", id, {
    ...attrs,
    d: `M ${formatNumber(barStart.x)} ${formatNumber(barStart.y)} L ${formatNumber(barEnd.x)} ${formatNumber(barEnd.y)}`,
    fill: "none",
    ...strokeAttrs
  })];
}

function markerTerminalDirection(terminal: NativeArtStrokeTerminalPlan): LayoutPoint {
  const length = Math.hypot(terminal.direction.x, terminal.direction.y);
  if (!Number.isFinite(length) || length <= 0.001) {
    return { x: 1, y: 0 };
  }

  return {
    x: terminal.direction.x / length,
    y: terminal.direction.y / length
  };
}

function svgGradientStopFragments(
  stops: readonly NativeArtGradientStopPlan[],
  id: string,
  opacityMultiplier = 1
): PageSvgFragment[] {
  return stops.map((stop, index) => {
    const opacity = clamp(stop.opacity * opacityMultiplier, 0, 1);
    return elementFragment("stop", `${id}-stop-${index}`, {
      offset: `${Number((stop.offset * 100).toFixed(4))}%`,
      "stop-color": stop.color,
      "stop-opacity": opacity === 1 ? undefined : opacity
    });
  });
}

function warnForGraphicSvgEffects(object: GraphicObject, warnings: PageSvgRenderWarning[]): void {
  if (object.style.effect === "reflection") {
    warnings.push({
      code: "export.svg.graphic_effect_approximation",
      message: `SVG export omitted the native ${object.style.effect} graphic effect.`,
      objectId: object.id
    });
  }
}

export function planNativeArtVisual(
  object: GraphicObject,
  options: { coordinateSpace?: NativeArtVisualCoordinateSpace } = {}
): NativeArtVisualPlan {
  // Dual-shaft geometry is a compound path, including on legacy line-kind graphics.
  const graphic = object.graphicKind === "line" && object.data.dualShaft && object.data.lineStart && object.data.lineEnd
    ? { ...object, graphicKind: "path" as const, data: { ...object.data, artPathKind: "line" as const } } : object;
  return planNativeArtVisualFromArtEngine(graphic, options);
}

function reactionArrowFragment(object: ArrowObject, layerIndex: number): PageSvgElementFragment {
  const strokeWidth = typeof object.style.strokeWidth === "number" ? object.style.strokeWidth : defaultReactionArrowStrokeWidth;
  const start = arrowAnchorPointForObject(object, object.start, { x: object.x, y: object.y + object.height / 2 });
  const end = arrowAnchorPointForObject(object, object.end, { x: object.x + object.width, y: object.y + object.height / 2 });
  const geometry = planReactionArrowGeometry(object.arrowKind, start, end);
  const projection = projectedPlaneMatrixForObject(object);
  // The canvas historically projected arrow points, keeping strokes at 1.5 px. Do the
  // same in the shared plan, rather than scaling strokes with an SVG group matrix.
  const project = (point: LayoutPoint) => projection ? projectPointInObjectPlane(object, point, projection) : point;
  return elementFragment("g", `object-${object.id}`, objectAttributes(object, layerIndex, {
    transform: projection ? undefined : rotationTransform(object)
  }), [
    ...geometry.lines.map((line, index) => {
      const start = project(line.start);
      const end = project(line.end);
      return elementFragment("line", `reaction-arrow-line-${object.id}-${index}`, {
        class: "reaction-arrow-line",
        "data-arrow-kind": object.arrowKind,
        x1: start.x,
        y1: start.y,
        x2: end.x,
        y2: end.y,
        stroke: "#172026",
        "stroke-width": strokeWidth,
        "stroke-linecap": "round"
      });
    }),
    ...geometry.heads.map((head, index) =>
      elementFragment("polygon", `reaction-arrow-head-${object.id}-${index}`, {
        class: "reaction-arrow-head",
        "data-arrow-kind": object.arrowKind,
        points: head.points
          .map(project)
          .map((point) => `${formatNumber(point.x)},${formatNumber(point.y)}`)
          .join(" "),
        fill: head.filled ? "#172026" : "none",
        stroke: head.filled ? "none" : "#172026",
        "stroke-width": head.filled ? undefined : strokeWidth,
        "stroke-linejoin": head.filled ? undefined : "round"
      })
    )
  ]);
}

function arrowAnchorPointForObject(
  object: ArrowObject,
  anchor: ArrowObject["start"] | ArrowObject["end"],
  fallback: LayoutPoint
): LayoutPoint {
  if (anchor.kind === "point" && anchor.point) {
    return anchor.point;
  }
  return fallback;
}

/** Shared bracket glyph outline for the canvas renderer and SVG export, in object-local
 *  coordinates. "round" is a single open curve, "curly" a brace with a center spur; "polymer" and
 *  "unknown" fall back to the square outline. An optional projection maps every path point,
 *  including Bezier controls, without transforming the stroke. */
export function bracketGlyphPathD(
  kind: BracketObject["bracketKind"],
  width: number,
  height: number,
  project?: (point: LayoutPoint) => LayoutPoint,
  side: BracketObject["side"] = "open"
): string {
  // Project endpoints and Bezier controls, preserving a constant stroke in SVG/PDF.
  // Keep raw number serialization for the original, untilted glyph.
  const point = (x: number, y: number) => {
    if (side === "close") x = Math.max(width - 1, 0) - x;
    if (!project) return `${x} ${y}`;
    const projected = project({ x, y });
    return `${formatNumber(projected.x)} ${formatNumber(projected.y)}`;
  };
  const right = Math.max(width - 1, 0);
  const bottom = Math.max(height - 1, 0);
  if (kind === "round") {
    return `M ${point(right, 0)} C ${point(width * 0.18, height * 0.16)}, ${point(width * 0.18, height * 0.84)}, ${point(right, bottom)}`;
  }
  if (kind === "curly") {
    return [
      `M ${point(right, 0)}`,
      `C ${point(width * 0.15, height * 0.1)}, ${point(width * 0.85, height * 0.38)}, ${point(width * 0.2, height * 0.5)}`,
      `C ${point(width * 0.85, height * 0.62)}, ${point(width * 0.15, height * 0.9)}, ${point(right, bottom)}`
    ].join(" ");
  }
  return `M ${point(right, 0)} L ${point(0, 0)} L ${point(0, bottom)} L ${point(right, bottom)}`;
}

/** Object-local label metrics, shared with the inline editor, canvas and vector exports. */
export function bracketLabelPlan(object: BracketObject) {
  if (!object.repeatUnit || object.side !== "close") return undefined;
  const style = nativeTextStyleFromObjectStyle(object.style);
  const fontSize = style.fontSizePx * nativeTextScriptFontScale;
  const text = object.label ?? "n";
  const x = Math.max(object.width, 1) + 2;
  const y = Math.max(object.height - 1, 0) + style.fontSizePx * nativeTextSubscriptOffsetEm;
  return { text, x, y, fontSize, fontFamily: style.fontFamily,
    bounds: { x, y: y - fontSize, width: measureTextRun(text, { ...style, fontSizePx: fontSize }),
      height: fontSize * (1 + nativeTextMetrics.descentEm) } };
}

/** Hit the painted repeat label in page coordinates, independent of pointer-capture targets. */
export function bracketLabelContainsPoint(object: BracketObject, point: LayoutPoint): boolean {
  const label = bracketLabelPlan(object);
  if (!label) return false;
  const { x, y, width, height } = label.bounds;
  const projection = projectedPlaneMatrixForObject(object);
  const corners = [{ x, y }, { x: x + width, y }, { x: x + width, y: y + height }, { x, y: y + height }]
    .map(local => {
      const page = { x: object.x + local.x, y: object.y + local.y };
      return projection ? projectPointInObjectPlane(object, page, projection) : transformPointForObject(object, page);
    });
  return pointInPolygon(point, corners);
}

export function bracketVisualBounds(object: BracketObject): LayoutBounds {
  const label = bracketLabelPlan(object);
  const right = label ? Math.max(object.width, label.bounds.x + label.bounds.width) : object.width;
  const bottom = label ? Math.max(object.height, label.bounds.y + label.bounds.height) : object.height;
  const projection = projectedPlaneMatrixForObject(object);
  const points = [{ x: 0, y: 0 }, { x: right, y: 0 }, { x: right, y: bottom }, { x: 0, y: bottom }]
    .map(point => {
      const page = { x: object.x + point.x, y: object.y + point.y };
      return projection ? projectPointInObjectPlane(object, page, projection) : transformPointForObject(object, page);
    });
  const x = Math.min(...points.map(point => point.x)), y = Math.min(...points.map(point => point.y));
  return { x, y, width: Math.max(...points.map(point => point.x)) - x, height: Math.max(...points.map(point => point.y)) - y };
}

function bracketObjectFragment(object: BracketObject, layerIndex: number): PageSvgElementFragment {
  const width = Math.max(object.width, 1);
  const height = Math.max(object.height, 1);
  const projection = projectedPlaneMatrixForObject(object);
  const project = projection ? (point: LayoutPoint) => projectPointInObjectPlane(object,
    { x: object.x + point.x, y: object.y + point.y }, projection) : undefined;
  const label = bracketLabelPlan(object);
  return elementFragment("g", `object-${object.id}`, objectAttributes(object, layerIndex, {
    transform: projection ? undefined : rotationTransform(object)
  }), [
    elementFragment("path", `bracket-path-${object.id}`, {
      class: "bracket-glyph-path",
      "data-bracket-kind": object.bracketKind,
      transform: projection ? undefined : `translate(${formatNumber(object.x)} ${formatNumber(object.y)})`,
      d: bracketGlyphPathD(object.bracketKind, width, height, project, object.side),
      fill: "none",
      stroke: "#172026",
      "stroke-width": 1.5,
      "stroke-linecap": "round",
      "stroke-linejoin": "round"
    }),
    ...(label ? [elementFragment("text", `bracket-label-${object.id}`, {
      class: "bracket-repeat-label", x: label.x, y: label.y,
      transform: projection ? `${projectedPlaneSvgTransformForObject(object)} translate(${formatNumber(object.x)} ${formatNumber(object.y)})`
        : `translate(${formatNumber(object.x)} ${formatNumber(object.y)})`,
      "font-size": label.fontSize, "font-family": label.fontFamily, fill: "#172026", stroke: "none"
    }, [textFragment(`bracket-label-text-${object.id}`, label.text)])] : [])
  ]);
}

export interface ReactionArrowGeometry {
  lines: Array<{ start: LayoutPoint; end: LayoutPoint }>;
  heads: Array<{ points: readonly LayoutPoint[]; filled: boolean }>;
}

export const reactionArrowHeadLengthPx = 9;
const reactionArrowHeadHalfWidthPx = 4.5;
const equilibriumShaftOffsetPx = 3;
const retroShaftOffsetPx = 2.5;
const defaultReactionArrowStrokeWidth = 1.5;

/** Inward depth of the actual heads/chevron, including any stroked outline.
 * Labels reserve this depth at both ends so their centre stays on the arrow midpoint. */
export function reactionArrowHeadDepthPx(arrowKind: ArrowObject["arrowKind"]): number {
  const length = 4 * reactionArrowHeadLengthPx;
  const geometry = planReactionArrowGeometry(arrowKind, { x: 0, y: 0 }, { x: length, y: 0 });
  const inwardDepth = (point: LayoutPoint, strokeRadius: number) => Math.min(point.x, length - point.x) + strokeRadius;
  return Math.max(0,
    ...geometry.heads.flatMap(head => head.points.map(point =>
      inwardDepth(point, head.filled ? 0 : defaultReactionArrowStrokeWidth / 2))),
    ...geometry.lines.filter(line => line.start.y !== line.end.y).flatMap(line =>
      [line.start, line.end].map(point => inwardDepth(point, defaultReactionArrowStrokeWidth / 2))));
}

/** Visible vertical bounds for a horizontal reaction arrow, including its rendered stroke.
 * Shaft-only bounds exclude heads/chevrons: labels reserve their space horizontally instead. */
export function reactionArrowVerticalExtent(
  arrowKind: ArrowObject["arrowKind"],
  length: number,
  part: "all" | "shafts" = "all",
  strokeWidth = defaultReactionArrowStrokeWidth
): { top: number; bottom: number } {
  const geometry = planReactionArrowGeometry(arrowKind, { x: 0, y: 0 }, { x: length, y: 0 });
  // Keep the default shared with reactionArrowFragment's round-capped shafts.
  const strokeRadius = strokeWidth / 2;
  const ranges = [
    ...geometry.lines.filter(({ start, end }) => part === "all" || start.y === end.y).map(({ start, end }) => ({
      top: Math.min(start.y, end.y) - strokeRadius,
      bottom: Math.max(start.y, end.y) + strokeRadius
    })),
    ...(part === "shafts" ? [] : geometry.heads).map((head) => ({
      top: Math.min(...head.points.map((point) => point.y)) - (head.filled ? 0 : strokeRadius),
      bottom: Math.max(...head.points.map((point) => point.y)) + (head.filled ? 0 : strokeRadius)
    }))
  ];
  return { top: Math.min(...ranges.map((range) => range.top)), bottom: Math.max(...ranges.map((range) => range.bottom)) };
}

/** Horizontal and vertical painted extents, including round shaft caps. */
export function reactionArrowInkBounds(
  arrowKind: ArrowObject["arrowKind"], length: number, strokeWidth = defaultReactionArrowStrokeWidth
): LayoutBounds {
  const geometry = planReactionArrowGeometry(arrowKind, { x: 0, y: 0 }, { x: length, y: 0 });
  const points = [
    ...geometry.lines.flatMap(line => [line.start, line.end].flatMap(point => [
      { x: point.x - strokeWidth / 2, y: point.y - strokeWidth / 2 },
      { x: point.x + strokeWidth / 2, y: point.y + strokeWidth / 2 }
    ])),
    ...geometry.heads.flatMap(head => head.points.flatMap(point => {
      const r = head.filled ? 0 : strokeWidth / 2;
      return [{ x: point.x - r, y: point.y - r }, { x: point.x + r, y: point.y + r }];
    }))
  ];
  const x = Math.min(...points.map(p => p.x)), y = Math.min(...points.map(p => p.y));
  return { x, y, width: Math.max(...points.map(p => p.x)) - x, height: Math.max(...points.map(p => p.y)) - y };
}

/** Shared reaction-arrow geometry for the canvas renderer and SVG export: shaft lines plus head
 *  polygons per arrow kind (forward filled head, resonance double head, equilibrium harpoon pair,
 *  retrosynthesis parallel shafts with an open chevron). "unknown" stays a bare line so imported
 *  arrows with unrecognized kinds do not invent a direction. */
export function planReactionArrowGeometry(
  arrowKind: ArrowObject["arrowKind"],
  start: LayoutPoint,
  end: LayoutPoint
): ReactionArrowGeometry {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) {
    return { lines: [{ start, end }], heads: [] };
  }

  const unit = { x: dx / length, y: dy / length };
  const normal = { x: -unit.y, y: unit.x };
  const offsetPoint = (point: LayoutPoint, along: number, aside: number): LayoutPoint => ({
    x: point.x + unit.x * along + normal.x * aside,
    y: point.y + unit.y * along + normal.y * aside
  });
  const shaftInset = Math.min(reactionArrowHeadLengthPx / 2, length / 3);
  const filledHead = (tip: LayoutPoint, direction: 1 | -1): ReactionArrowGeometry["heads"][number] => {
    const base = offsetPoint(tip, -direction * reactionArrowHeadLengthPx, 0);
    return {
      points: [
        tip,
        offsetPoint(base, 0, reactionArrowHeadHalfWidthPx),
        offsetPoint(base, 0, -reactionArrowHeadHalfWidthPx)
      ],
      filled: true
    };
  };

  if (arrowKind === "unknown") {
    return { lines: [{ start, end }], heads: [] };
  }

  if (arrowKind === "resonance") {
    return { lines: [{ start: offsetPoint(start, shaftInset, 0),
      end: offsetPoint(end, -shaftInset, 0) }], heads: [filledHead(end, 1), filledHead(start, -1)] };
  }

  if (arrowKind === "equilibrium") {
    const topStart = offsetPoint(start, 0, -equilibriumShaftOffsetPx);
    const topEnd = offsetPoint(end, 0, -equilibriumShaftOffsetPx);
    const bottomStart = offsetPoint(start, 0, equilibriumShaftOffsetPx);
    const bottomEnd = offsetPoint(end, 0, equilibriumShaftOffsetPx);
    const topHarpoonBase = offsetPoint(topEnd, -reactionArrowHeadLengthPx, 0);
    const bottomHarpoonBase = offsetPoint(bottomStart, reactionArrowHeadLengthPx, 0);
    return {
      lines: [
        { start: topStart, end: topEnd },
        { start: bottomStart, end: bottomEnd }
      ],
      heads: [
        // Top shaft points toward `end` with its single wing away from the centerline; the bottom
        // shaft mirrors it toward `start`.
        { points: [topEnd, offsetPoint(topHarpoonBase, 0, -reactionArrowHeadHalfWidthPx), topHarpoonBase], filled: true },
        { points: [bottomStart, offsetPoint(bottomHarpoonBase, 0, reactionArrowHeadHalfWidthPx), bottomHarpoonBase], filled: true }
      ]
    };
  }

  if (arrowKind === "retrosynthesis") {
    const shaftEnd = -3;
    return {
      lines: [
        { start: offsetPoint(start, 0, -retroShaftOffsetPx), end: offsetPoint(end, shaftEnd, -retroShaftOffsetPx) },
        { start: offsetPoint(start, 0, retroShaftOffsetPx), end: offsetPoint(end, shaftEnd, retroShaftOffsetPx) },
        { start: end, end: offsetPoint(end, -10, 7) },
        { start: end, end: offsetPoint(end, -10, -7) }
      ],
      heads: []
    };
  }

  // End inside the filled head: a round shaft cap at the tip protrudes past the triangle.
  return { lines: [{ start, end: offsetPoint(end, -shaftInset, 0) }], heads: [filledHead(end, 1)] };
}

function fallbackObjectFragmentWithWarning(
  object: DocumentObject,
  warnings: PageSvgRenderWarning[],
  layerIndex: number
): PageSvgElementFragment {
  warnings.push({
    code: "export.svg.object_fallback",
    message: `SVG export used a labeled fallback for object type "${object.type}".`,
    objectId: object.id
  });
  return fallbackObjectFragment(object, layerIndex);
}

function fallbackObjectFragment(object: DocumentObject, layerIndex: number): PageSvgElementFragment {
  return elementFragment("g", `object-${object.id}`, objectAttributes(object, layerIndex, {
    transform: rotationTransform(object)
  }), [
    elementFragment("rect", `fallback-box-${object.id}`, {
      x: object.x,
      y: object.y,
      width: object.width,
      height: object.height,
      rx: 4,
      fill: "#ffffff",
      stroke: "#69757d",
      "stroke-width": 1
    }),
    elementFragment("text", `fallback-label-${object.id}`, {
      x: object.x + 8,
      y: object.y + 20,
      "font-family": "Arial, sans-serif",
      "font-size": 11,
      fill: "#52616b"
    }, [textFragment(`fallback-label-text-${object.id}`, "Unsupported object")])
  ]);
}

function centeredTextFragment(
  object: DocumentObject,
  label: string,
  fontSize: number,
  fontWeight: number,
  layerIndex: number
): PageSvgElementFragment {
  return elementFragment("text", `object-${object.id}`, objectAttributes(object, layerIndex, {
    x: object.x + object.width / 2,
    y: object.y + object.height / 2,
    "dominant-baseline": "middle",
    "text-anchor": "middle",
    "font-family": "Arial, sans-serif",
    "font-size": fontSize,
    "font-weight": fontWeight,
    fill: "#172026",
    transform: rotationTransform(object)
  }), [textFragment(`centered-text-${object.id}`, label)]);
}

/** @internal Shared object selection and layer attributes. */
export function objectAttributes(
  object: DocumentObject,
  layerIndex: number,
  extra: Record<string, PageSvgAttributeValue> = {}
): Record<string, PageSvgAttributeValue> {
  return {
    "data-object-id": object.id,
    "data-layer-index": layerIndex,
    "data-object-type": object.type,
    ...extra
  };
}

/** @internal SVG fragment constructor. */
export function elementFragment(
  tag: string,
  key: string,
  attrs: Record<string, PageSvgAttributeValue> = {},
  children: PageSvgFragment[] = []
): PageSvgElementFragment {
  return { kind: "element", key, tag, attrs, children };
}

function textFragment(key: string, text: string): PageSvgTextFragment {
  return { kind: "text", key, text };
}

function geometricDoubleBondEndInset(
  atom: MoleculeAtom,
  otherAtom: MoleculeAtom,
  object: MoleculeObject,
  bond: CoreMoleculeBond,
  gap: number,
  secondaryNormal: LayoutPoint
): number {
  const atoms = new Map(object.atoms.map(candidate => [candidate.id, candidate]));
  const bondDx = otherAtom.x - atom.x;
  const bondDy = otherAtom.y - atom.y;
  const bondLength = Math.hypot(bondDx, bondDy);
  const bondUnit = { x: bondDx / bondLength, y: bondDy / bondLength };
  let smallestAngle: number | undefined;
  for (const candidate of object.bonds) {
    if (candidate.id === bond.id) continue;
    const neighborId = candidate.fromAtomId === atom.id ? candidate.toAtomId
      : candidate.toAtomId === atom.id ? candidate.fromAtomId : undefined;
    const neighbor = neighborId === undefined ? undefined : atoms.get(neighborId);
    if (!neighbor) continue;
    const dx = neighbor.x - atom.x;
    const dy = neighbor.y - atom.y;
    const length = Math.hypot(dx, dy);
    if (length === 0 || dx * secondaryNormal.x + dy * secondaryNormal.y <= 0) continue;
    const neighborUnit = { x: dx / length, y: dy / length };
    const cross = Math.abs(bondUnit.x * neighborUnit.y - bondUnit.y * neighborUnit.x);
    const dot = bondUnit.x * neighborUnit.x + bondUnit.y * neighborUnit.y;
    const angle = Math.atan2(cross, dot);
    if (angle <= 1e-6) continue;
    smallestAngle = smallestAngle === undefined ? angle : Math.min(smallestAngle, angle);
  }
  if (smallestAngle === undefined) return 0;
  const inset = gap / Math.tan(smallestAngle / 2);
  return Number.isFinite(inset) ? inset : 0;
}

/** @internal The lines a bond is drawn with, clipped against its atoms' labels; the renderer's own step. */
export function bondLineSegments(
  fromAtom: MoleculeAtom,
  toAtom: MoleculeAtom,
  object: MoleculeObject,
  bond: CoreMoleculeBond,
  drawingStyle: NativeDrawingStyle,
  fromLabel?: string,
  toLabel?: string,
  fromLabelStyle?: NativeDrawingStyle,
  toLabelStyle?: NativeDrawingStyle,
  ringInteriorSide?: DoubleBondSide,
  fromLabelLayout?: AtomLabelLayout,
  toLabelLayout?: AtomLabelLayout
): PageBondLineSegment[] {
  const dx = toAtom.x - fromAtom.x;
  const dy = toAtom.y - fromAtom.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) {
    return [{ x1: fromAtom.x, y1: fromAtom.y, x2: toAtom.x, y2: toAtom.y, segment: "primary" }];
  }

  const unit = { x: dx / length, y: dy / length };
  const labelled = !!fromLabel || !!toLabel;
  const lines = (clearance: { from: number; to: number }) =>
    bondLinesAtClearance(fromAtom, toAtom, object, bond, drawingStyle, ringInteriorSide, length, unit, clearance, labelled);
  if (!fromLabel && !toLabel) {
    return lines({ from: 0, to: 0 });
  }
  // Each end is clipped against the label's ink across the whole band its lines draw: every line of a
  // double or triple bond and a bold, wedge or wavy band at its width, so they all end on one plane (unless that
  // plane leaves the bond short of its floor, below).
  const bands = bondLineEndBands(lines({ from: 0, to: 0 }), fromAtom, toAtom, object, bond, drawingStyle, length);
  const explicitClearance = {
    from: atomLabelSetBondClearancePx(object, fromAtom.id),
    to: atomLabelSetBondClearancePx(object, toAtom.id)
  };
  const clearanceFor = (ends: { from: BondLineBand; to: BondLineBand }) => labelEndpointClearance(
    fromAtom,
    toAtom,
    fromLabel,
    toLabel,
    drawingStyle,
    length,
    unit,
    fromLabelStyle,
    toLabelStyle,
    fromLabelLayout,
    toLabelLayout,
    { bands: ends, explicitClearance }
  );
  const clearance = clearanceFor(bands);
  const drawn = lines(clearance);
  // Where that one plane leaves the bond short of its floor, a double or triple bond's lines end each at its own
  // place instead (#655 b r19), each clear of its own nearest ink only: a line the letters crowd draws what they leave.
  // Through r18 a glyph near one line of methyl azide's N=N held both short (at ACS 1996, one line 4.87 pt with 1.6 pt
  // free at either end). The lines stay a pair (#655 b r20): a line its own ink does not hold short draws no more than
  // the floor or its shortest neighbour, whichever is longer (in r19 it went out to its whole margins beside a
  // neighbour held short), a one-sided double's inner line never passes the edge line's ends, and a crossed double's
  // lines keep their shared midpoint.
  const fromLines = bands.from.lines;
  const toLines = bands.to.lines;
  if (!fromLines || !toLines || fromLines.length !== drawn.length || toLines.length !== drawn.length
    || clearance.from + clearance.to <= length - atomLabelBondMinimumDrawnLength(length) + 1e-9) {
    return drawn;
  }
  return pairedBondLineEnds(drawn, fromAtom, length, unit, clearance, (index) => clearanceFor({
    from: { low: fromLines[index]!.low, high: fromLines[index]!.high, capPx: bands.from.capPx },
    to: { low: toLines[index]!.low, high: toLines[index]!.high, capPx: bands.to.capPx }
  }), bond.stereo === "either", (edge) => lines(edge)[1]);
}

/**
 * Where the shared plane `clearance` leaves a double or triple bond short of its floor, each of its `drawn` lines'
 * ends (#655 b r19, r20), as clearances from each atom along the bond. First each line's own (`own(index)`: clear of
 * its own nearest ink, the margins giving way to its floor as `labelEndpointClearance` does; never farther from its
 * atom than the shared plane). A line its own ink holds short of the floor draws what that leaves. Every other line
 * draws the floor or the shortest line's own length, whichever is more, and never more than its own: it gives back
 * what it would draw beyond that at each end in proportion to how far that end moved off the shared plane, so its ends
 * stay between the shared plane and its own ends, clear of the ink. So the lines of one bond differ in length only by
 * what ink forces, where r19 let a line its ink left free go out to its whole margins beside a neighbour held short.
 *
 * A one-sided double's inner line (`drawn[1]`, the "secondary") lies within its edge line (`drawn[0]`): its own ends
 * are first taken no nearer either atom than the edge line's own, it is paired as above, and the edge line then runs
 * from the inner line's ends out toward its own, sharing what it draws beyond the inner line between its ends in
 * proportion to how far each could go; last the inner line keeps the inset it has beside the edge line's ends on any
 * other bond (`inner(edge)`, which gives way to the floor). So it never passes the edge line's ends (in r19 its own ends
 * could run past them). A crossed ("either") double's two lines end together at each end, the larger of their two
 * clearances there, so they still cross at their shared midpoint.
 */
function pairedBondLineEnds(
  drawn: readonly PageBondLineSegment[],
  origin: LayoutPoint,
  length: number,
  unit: LayoutPoint,
  clearance: { from: number; to: number },
  own: (index: number) => { from: number; to: number },
  crossed: boolean,
  inner: (edge: { from: number; to: number }) => PageBondLineSegment | undefined
): PageBondLineSegment[] {
  type Ends = { from: number; to: number };
  const floor = atomLabelBondMinimumDrawnLength(length);
  const drawnLength = (ends: Ends) => length - ends.from - ends.to;
  const owned: Ends[] = drawn.map((_, index) => {
    const ends = own(index);
    return { from: Math.min(clearance.from, ends.from), to: Math.min(clearance.to, ends.to) };
  });
  const oneSided = !crossed && drawn.length === 2 && drawn[1]!.segment === "secondary"
    && drawn[1]!.doubleBondSide !== "center";
  if (oneSided) {
    owned[1] = { from: Math.max(owned[1]!.from, owned[0]!.from), to: Math.max(owned[1]!.to, owned[0]!.to) };
  }
  const pair = Math.max(floor, Math.min(...owned.map(drawnLength)));
  // `ends` shortened to `target` (at most its own length), its ends moving back toward `toward` (each no nearer its
  // atom than `ends`), each by its share of how far it lies from there.
  const shortened = (ends: Ends, toward: Ends, target: number): Ends => {
    const free = (toward.from - ends.from) + (toward.to - ends.to);
    const giveBack = drawnLength(ends) - Math.min(drawnLength(ends), target);
    if (!(free > 1e-12) || !(giveBack > 0)) return ends;
    const keep = Math.max(0, (free - giveBack) / free);
    return { from: toward.from - (toward.from - ends.from) * keep, to: toward.to - (toward.to - ends.to) * keep };
  };
  const ends = owned.map((line) => shortened(line, clearance, pair));
  if (crossed) {
    const together = { from: Math.max(...ends.map((end) => end.from)), to: Math.max(...ends.map((end) => end.to)) };
    ends.fill(together);
  } else if (oneSided) {
    ends[0] = shortened(owned[0]!, ends[1]!, pair);
    const beside = inner(ends[0]);
    if (beside) {
      const besideEnds = lineEndClearances(beside, origin, length, unit);
      ends[1] = { from: Math.max(ends[1]!.from, besideEnds.from), to: Math.max(ends[1]!.to, besideEnds.to) };
    }
  }
  return drawn.map((line, index) => {
    const at = lineEndClearances(line, origin, length, unit);
    const fromShift = at.from - ends[index]!.from;
    const toShift = at.to - ends[index]!.to;
    if (Math.abs(fromShift) < 1e-12 && Math.abs(toShift) < 1e-12) return line;
    return {
      ...line,
      x1: line.x1 - unit.x * fromShift,
      y1: line.y1 - unit.y * fromShift,
      x2: line.x2 + unit.x * toShift,
      y2: line.y2 + unit.y * toShift
    };
  });
}

/** How far each end of `line` lies from its atom along the bond, from `origin` (the bond's from atom) along `unit`
 * toward its to atom `length` away. */
function lineEndClearances(
  line: PageBondLineSegment,
  origin: LayoutPoint,
  length: number,
  unit: LayoutPoint
): { from: number; to: number } {
  return {
    from: (line.x1 - origin.x) * unit.x + (line.y1 - origin.y) * unit.y,
    to: length - ((line.x2 - origin.x) * unit.x + (line.y2 - origin.y) * unit.y)
  };
}

/**
 * The bond clearance the style stores for an atom's label: the larger of its own (the per-atom map
 * `atomLabelBondClearances`) and the molecule's (`atomLabelBondClearancePx`). It is a minimum gap, capped
 * at 0.2 em of the label's font size by `atomLabelBondGapPx`.
 */
function atomLabelSetBondClearancePx(object: MoleculeObject, atomId: string): number | undefined {
  const perAtom = styleNumberMapValue(object.style.atomLabelBondClearances, atomId);
  const stored = object.style.atomLabelBondClearancePx;
  const molecule = typeof stored === "number" && Number.isFinite(stored) && stored >= 0 ? stored : undefined;
  if (perAtom === undefined) return molecule;
  return molecule === undefined ? perAtom : Math.max(perAtom, molecule);
}

/** `bondLineSegments`' lines for a bond whose ends are clipped `clearance.from` and `clearance.to`
 * along it from its atoms. */
function bondLinesAtClearance(
  fromAtom: MoleculeAtom,
  toAtom: MoleculeAtom,
  object: MoleculeObject,
  bond: CoreMoleculeBond,
  drawingStyle: NativeDrawingStyle,
  ringInteriorSide: DoubleBondSide | undefined,
  length: number,
  unit: LayoutPoint,
  clearance: { from: number; to: number },
  /** Whether either atom draws a label: then the offset line of a double bond keeps the label bond's floor too
   * (`atomLabelBondMinimumDrawnLength`), its insets at unlabelled ends giving way as far as that takes. */
  labelled = false
): PageBondLineSegment[] {
  const bold = nativeBondDisplayStyle(bond) === "bold" && bond.order !== "unknown";
  const x1 = fromAtom.x + unit.x * clearance.from;
  const y1 = fromAtom.y + unit.y * clearance.from;
  const x2 = toAtom.x - unit.x * clearance.to;
  const y2 = toAtom.y - unit.y * clearance.to;
  const trimmedLength = Math.hypot(x2 - x1, y2 - y1);
  const normal = { x: -unit.y, y: unit.x };
  const gap = nativeMultipleBondGapPx(drawingStyle);

  if (bond.order === "double") {
    if (bond.stereo === "either") {
      // Use the centered double's clearance and separation, exchanging the far endpoints.
      // Keep these out of the junction-miter pass so the two strokes retain their shared midpoint.
      return [gap / 2, -gap / 2].map((offset, index) => ({
        x1: x1 + normal.x * offset,
        y1: y1 + normal.y * offset,
        x2: x2 - normal.x * offset,
        y2: y2 - normal.y * offset,
        segment: index === 0 ? "primary" : "secondary",
        doubleBondSide: "center"
      }));
    }
    if (doubleBondRendersSymmetric(fromAtom, toAtom, object, bond, ringInteriorSide)) {
      return [gap / 2, -gap / 2].map((offset, index) => ({
        x1: x1 + normal.x * offset,
        y1: y1 + normal.y * offset,
        x2: x2 + normal.x * offset,
        y2: y2 + normal.y * offset,
        segment: index === 0 ? "primary" : "secondary",
        doubleBondSide: "center",
        ...(bold ? { boldSide: "right" as const } : {})
      }));
    }
    const terminalHeteroatomSide = terminalHeteroatomDoubleBondInnerSide(
      fromAtom,
      toAtom,
      object,
      bond
    );
    // Default a ring double bond's inner line to the ring interior; the user's explicit side
    // (bond.display.doubleBondSide) always wins. Automatic acyclic C=X and terminal heteroatom
    // doubles returned centered above; other chain doubles retain their one-sided default.
    const doubleBondSide =
      (bond.display?.doubleBondSide === "automatic" ? undefined : bond.display?.doubleBondSide) ??
      ringInteriorSide ??
      terminalHeteroatomSide ??
      "left";

    const offset = doubleBondSide === "left" ? gap : -gap;
    const flushEnds = doubleBondSecondaryFlushEnds(fromAtom, toAtom, object, bond);
    let secondaryFromInset: number;
    let secondaryToInset: number;
    // A file's own style follows its base preset's rule (`drawingRulesPresetId`): over ACS 1996 or RSC journal their
    // geometric inner lines, over Document style its fixed inset.
    const rulesPresetId = drawingRulesPresetId(drawingStyle);
    if (rulesPresetId === Acs1996StylePreset.id || rulesPresetId === RscJournalStylePreset.id) {
      const secondaryNormal = { x: Math.sign(offset) * normal.x, y: Math.sign(offset) * normal.y };
      const presetInset = NativeStylePresets.find(preset => preset.id === rulesPresetId)?.drawing.doubleBondInsetPx;
      const moleculeInset = object.style.doubleBondInsetPx;
      const explicitInset = styleNumberMapValue(object.style.bondDoubleBondInsets, bond.id)
        ?? (typeof moleculeInset === "number" && presetInset !== undefined && Math.abs(moleculeInset - presetInset) > 1e-6
          ? moleculeInset
          : undefined);
      secondaryFromInset = flushEnds.from || clearance.from > 0 ? 0 : explicitInset ?? geometricDoubleBondEndInset(
        fromAtom, toAtom, object, bond, gap, secondaryNormal
      );
      secondaryToInset = flushEnds.to || clearance.to > 0 ? 0 : explicitInset ?? geometricDoubleBondEndInset(
        toAtom, fromAtom, object, bond, gap, secondaryNormal
      );
      const minimumSecondaryLength = Math.min(
        Math.max(length * 0.25, labelled ? atomLabelBondMinimumDrawnLength(length) : 0), trimmedLength);
      const availableInset = Math.max(0, trimmedLength - minimumSecondaryLength);
      const totalInset = secondaryFromInset + secondaryToInset;
      if (totalInset > availableInset) {
        const scale = availableInset / totalInset;
        secondaryFromInset *= scale;
        secondaryToInset *= scale;
      }
    } else {
      const minimumSecondaryLength = Math.min(
        Math.max(doubleBondMinimumVisibleSegmentPx, labelled ? atomLabelBondMinimumDrawnLength(length) : 0), trimmedLength);
      const inset = Math.min(
        drawingStyle.doubleBondInsetPx,
        Math.max(0, (trimmedLength - minimumSecondaryLength) / 2)
      );
      secondaryFromInset = flushEnds.from ? 0 : inset;
      secondaryToInset = flushEnds.to ? 0 : inset;
    }
    return [
      { x1, y1, x2, y2, segment: "primary", doubleBondSide,
        ...(bold ? { boldSide: doubleBondSide === "left" ? "left" as const : "right" as const } : {}) },
      {
        x1: x1 + unit.x * secondaryFromInset + normal.x * offset,
        y1: y1 + unit.y * secondaryFromInset + normal.y * offset,
        x2: x2 - unit.x * secondaryToInset + normal.x * offset,
        y2: y2 - unit.y * secondaryToInset + normal.y * offset,
        segment: "secondary",
        doubleBondSide
      }
    ];
  }

  if (bond.order === "triple") {
    const tripleGap = bold ? Math.max(gap, depthCuedBondStrokeWidth(
      drawingStyle.bondBoldWidthPx / 2 + drawingStyle.bondStrokeWidthPx * 1.5, bond.display?.depthWeight)) : gap;
    return [-tripleGap, 0, tripleGap].map((offset, index) => ({
      x1: x1 + normal.x * offset,
      y1: y1 + normal.y * offset,
      x2: x2 + normal.x * offset,
      y2: y2 + normal.y * offset,
      segment: index === 1 ? "primary" : "outer"
    }));
  }

  return [{ x1, y1, x2, y2, segment: "primary",
    ...(bold && (ringInteriorSide === "left" || ringInteriorSide === "right") ? { boldSide: ringInteriorSide } : {}) }];
}

/**
 * Miter each centered line to the nearest incident stroke's centreline. Prefer an
 * intersection on the neighbour's visible segment over its extension (a branched junction can
 * then join each side to a different neighbour). At a bend the outer intersection lies behind
 * the atom: extend that neighbouring stroke only as far as the intersection so BOTH centered
 * lines meet actual ink, with no protruding tail. Labels and terminal ends retain their original
 * clearance/atom plane, as do ends with wedge, hashed or dashed neighbours. Parallel strokes
 * remain untouched; very acute joins use a short bevel back to the neighbouring stroke's endpoint
 * rather than an unbounded miter. Work from a snapshot so bond traversal order
 * cannot change the joins.
 */
function joinCenteredDoubleBondSegments(
  groups: readonly PageMoleculeBondSegmentGroup[],
  labeledAtoms: ReadonlySet<string>
): void {
  const centeredGroups = groups.filter(({ bond, segments }) =>
    bond.stereo !== "either" && segments.some((segment) => segment.doubleBondSide === "center")
  );
  if (centeredGroups.length === 0) {
    return;
  }
  const incident = new Map<string, PageMoleculeBondSegmentGroup[]>();
  const original = new Map<PageMoleculeBondSegment, PageBondLineSegment>();
  const bevels: { group: PageMoleculeBondSegmentGroup; segment: PageMoleculeBondSegment }[] = [];
  for (const group of groups) {
    for (const id of [group.bond.fromAtomId, group.bond.toAtomId]) {
      const connections = incident.get(id) ?? [];
      connections.push(group);
      incident.set(id, connections);
    }
    for (const segment of group.segments) {
      original.set(segment, { ...segment });
    }
  }
  for (const group of centeredGroups) {
    for (const atFrom of [true, false]) {
      const atomId = atFrom ? group.bond.fromAtomId : group.bond.toAtomId;
      const neighbors = (incident.get(atomId) ?? []).filter((neighbor) => neighbor !== group);
      if (labeledAtoms.has(atomId) || neighbors.some(({ bond }) => {
        const style = nativeBondDisplayStyle(bond);
        return bond.stereo === "either" || style === "wedge" || style === "hashed" || style === "dashed" || style === "wavy";
      })) {
        continue;
      }
      for (const segment of group.segments) {
        const source = original.get(segment)!;
        const start = { x: source.x1, y: source.y1 };
        const end = { x: source.x2, y: source.y2 };
        const endpoint = atFrom ? start : end;
        const sourceGeometry = nativeSegmentVectorGeometry(source);
        if (!sourceGeometry) {
          continue;
        }
        const inward = atFrom ? sourceGeometry.unit
          : { x: -sourceGeometry.unit.x, y: -sourceGeometry.unit.y };
        // Compare unit vectors so the parallel tolerance is independent of bond length.
        const isNonparallel = (line: PageBondLineSegment): boolean => {
          const geometry = nativeSegmentVectorGeometry(line);
          return geometry !== undefined && Math.abs(cross(sourceGeometry.unit, geometry.unit)) > 1e-8;
        };
        const candidates = neighbors.flatMap((neighbor) => {
          const neighborAtFrom = neighbor.bond.fromAtomId === atomId;
          return neighbor.segments.flatMap((neighborSegment) => {
            const line = original.get(neighborSegment)!;
            if (!isNonparallel(line)) {
              return [];
            }
            const near = neighborAtFrom
              ? { x: line.x1, y: line.y1 } : { x: line.x2, y: line.y2 };
            const far = neighborAtFrom
              ? { x: line.x2, y: line.y2 } : { x: line.x1, y: line.y1 };
            const point = infiniteLineIntersection(start, end, near, far);
            const geometry = nativeSegmentVectorGeometry(line);
            if (!point || !geometry) {
              return [];
            }
            const outward = neighborAtFrom ? geometry.unit
              : { x: -geometry.unit.x, y: -geometry.unit.y };
            const along = (point.x - near.x) * outward.x + (point.y - near.y) * outward.y;
            // Do not join beyond the far end (which may already be label-trimmed), or invert
            // this centered segment at a very acute/degenerate junction.
            const centeredAlong = (point.x - endpoint.x) * inward.x + (point.y - endpoint.y) * inward.y;
            if (along > geometry.length || along < -geometry.length / 2 ||
              Math.abs(centeredAlong) >= sourceGeometry.length / 2) {
              return [];
            }
            return [{ point, along, neighborSegment, neighborAtFrom, near, outward,
              score: distance(endpoint, point) }];
          });
        });
        candidates.sort((left, right) =>
          Number(left.along < 0) - Number(right.along < 0) ||
          left.score - right.score || left.neighborSegment.key.localeCompare(right.neighborSegment.key)
        );
        const join = candidates[0];
        if (!join) {
          const neighbor = neighbors.filter((candidate) => {
            const line = candidate.segments[0];
            return line !== undefined && isNonparallel(original.get(line)!);
          }).sort((left, right) => left.bond.id.localeCompare(right.bond.id))[0];
          const neighborSegment = neighbor?.segments[0];
          if (neighbor && neighborSegment) {
            const line = original.get(neighborSegment)!;
            const near = neighbor.bond.fromAtomId === atomId
              ? { x: line.x1, y: line.y1 } : { x: line.x2, y: line.y2 };
            if (distance(near, endpoint) <= 1e-8) {
              continue;
            }
            bevels.push({ group: neighbor, segment: {
              x1: near.x, y1: near.y, x2: endpoint.x, y2: endpoint.y,
              segment: "outer", bond: neighbor.bond,
              key: `${neighbor.bond.id}-center-join-${segment.key}-${atomId}`
            } });
          }
          continue;
        }
        if (atFrom) {
          segment.x1 = join.point.x;
          segment.y1 = join.point.y;
        } else {
          segment.x2 = join.point.x;
          segment.y2 = join.point.y;
        }
        if (join.along < 0) {
          const current = join.neighborAtFrom
            ? { x: join.neighborSegment.x1, y: join.neighborSegment.y1 }
            : { x: join.neighborSegment.x2, y: join.neighborSegment.y2 };
          const currentAlong = (current.x - join.near.x) * join.outward.x
            + (current.y - join.near.y) * join.outward.y;
          if (join.along < currentAlong) {
            if (join.neighborAtFrom) {
              join.neighborSegment.x1 = join.point.x;
              join.neighborSegment.y1 = join.point.y;
            } else {
              join.neighborSegment.x2 = join.point.x;
              join.neighborSegment.y2 = join.point.y;
            }
          }
        }
      }
    }
  }
  for (const bevel of bevels) {
    bevel.group.segments.push(bevel.segment);
  }
}

/**
 * How far each end of a bond between two atoms stops short of its atom: past the label's drawn ink
 * (`atomLabelBondEndClearance`) plus the bond's margin (`atomLabelBondMarginPx`: `bondMarginWidthPx`, at
 * most 0.2 em of the label), with no outline needed to hide what would otherwise run under the letters.
 *
 * The drawn line keeps its floor (`atomLabelBondMinimumDrawnLength`: 3 pt or 20% of the bond, #655 b r27; 40% in r18
 * to r26, 30% in r17;
 * through r16 both margins held and the line shrank to a hair, leaving crowded bonds as stubs). Where both margins whole
 * would leave less, they give way together, each toward its least (`atomLabelBondMinimumGapPx`, half the line width
 * from the ink), just as far as the floor takes. Only where even the least gaps leave less than the floor, the
 * labels' own ink crowding the bond, does the line keep the least gaps and draw what is left, down to a hair
 * (`atomLabelBondMinimumVisibleLength`, 0.2 units: 0.15 pt), so it is never removed; only where even the hair does
 * not fit do the least gaps give way, in proportion, so the bond still stops at the ink; and only where the ink
 * itself leaves no room (labels that overlap along the bond) are the clearances scaled down together.
 *
 * `drawingStyle` is the bond's own style (its stroke, cap and margin). `options.bands` is the band
 * each end's lines draw across the bond, as offsets along its left normal (`bondLineEndBands`); left
 * out, a single line at the bond's stroke. `options.explicitClearance` is each label's bond clearance as the
 * style stores it (`atomLabelSetBondClearancePx`): a minimum gap between the label's ink and the bond end,
 * under the same 0.2 em cap as the margin (`atomLabelBondGapPx`), which gives way like the margin does.
 */
export function labelEndpointClearance(
  fromAtom: MoleculeAtom,
  toAtom: MoleculeAtom,
  fromLabel: string | undefined,
  toLabel: string | undefined,
  drawingStyle: NativeDrawingStyle,
  bondLength: number,
  unit: { x: number; y: number },
  fromLabelStyle: NativeDrawingStyle = drawingStyle,
  toLabelStyle: NativeDrawingStyle = drawingStyle,
  // The labels' planned layouts (`AtomLabelPlan.layout`), so a group label anchored on its atom
  // clips the bond where it is drawn; omitted, each is laid out centred from its text.
  fromLabelLayout?: AtomLabelLayout,
  toLabelLayout?: AtomLabelLayout,
  options: {
    bands?: { from: BondLineBand; to: BondLineBand };
    explicitClearance?: { from?: number; to?: number };
  } = {}
): { from: number; to: number } {
  const halfStroke = drawingStyle.bondStrokeWidthPx / 2;
  const fromBand = options.bands?.from ?? { low: -halfStroke, high: halfStroke, capPx: bondLineCapReach(drawingStyle) };
  const toBand = options.bands?.to ?? fromBand;
  const fromGap = atomLabelBondGapPx(drawingStyle, fromLabelStyle, options.explicitClearance?.from);
  const toGap = atomLabelBondGapPx(drawingStyle, toLabelStyle, options.explicitClearance?.to);
  const from = atomLabelBondEndClearance(fromAtom, fromLabel, fromLabelStyle, unit, fromLabelLayout, fromBand, fromGap);
  // At the far end the bond runs the other way, so its left normal, and the band's sides, turn over.
  const to = atomLabelBondEndClearance(toAtom, toLabel, toLabelStyle, { x: -unit.x, y: -unit.y }, toLabelLayout,
    { low: -toBand.high, high: -toBand.low, capPx: toBand.capPx,
      ...(toBand.lines ? { lines: toBand.lines.map((line) => ({ low: -line.high, high: -line.low })) } : {}) }, toGap);
  // Clear of the floor with both gaps whole: as drawn before the floor.
  const floorBudget = bondLength - atomLabelBondMinimumDrawnLength(bondLength);
  if (from.full + to.full <= floorBudget) {
    return { from: from.full, to: to.full };
  }
  // Otherwise the gaps give way first, together, each toward its least (`atomLabelBondMinimumGapPx`), as little as
  // keeps the floor: the least share `t` of the way that does, found by search below (each end's clearance only
  // shrinks as its gap does).
  const fromLeast = Math.min(fromGap, atomLabelBondMinimumGapPx(drawingStyle));
  const toLeast = Math.min(toGap, atomLabelBondMinimumGapPx(drawingStyle));
  const at = (t: number) => ({
    from: from.at(fromGap - (fromGap - fromLeast) * t),
    to: to.at(toGap - (toGap - toLeast) * t)
  });
  const least = at(1);
  if (least.from + least.to <= floorBudget) {
    // The excess over the budget falls as `t` grows, nearly in proportion within a glyph's side, so the search steps
    // to where the line through the bracket's ends meets the budget (regula falsi, the Illinois way: an end kept twice
    // counts half), falling back to halving where that makes no headway (#655 b r18: in r17 it halved every time,
    // which at r18's floor, reached by far more bonds, made a label-dense page 9% slower to plan). It ends where the
    // kept clearances leave the line within 1e-7 units of its floor, or the bracket is 1e-6 of `t` wide, as before.
    let low = 0;
    let high = 1;
    let lowExcess = from.full + to.full - floorBudget;
    let highExcess = least.from + least.to - floorBudget;
    let kept = least;
    let side = 0;
    for (let step = 0; step < 40 && high - low > 1e-6 && highExcess < -1e-7; step++) {
      let middle = (low * highExcess - high * lowExcess) / (highExcess - lowExcess);
      if (!(middle > low && middle < high) || step % 6 === 5) middle = (low + high) / 2;
      const tried = at(middle);
      const excess = tried.from + tried.to - floorBudget;
      if (excess <= 0) {
        high = middle;
        highExcess = excess;
        kept = tried;
        if (side === 1) lowExcess /= 2;
        side = 1;
      } else {
        low = middle;
        lowExcess = excess;
        if (side === -1) highExcess /= 2;
        side = -1;
      }
    }
    return kept;
  }
  // Where even the least gaps leave less than the floor, the labels' ink itself crowds the bond: it keeps the least
  // gaps and draws what is left, down to a hair (`atomLabelBondMinimumVisibleLength`); only where even the hair does
  // not fit do the least gaps give way, in proportion, so the bond still stops at the ink; and only where the ink
  // leaves no room (labels that overlap along the bond) are the clearances scaled down together.
  const budget = bondLength - atomLabelBondMinimumVisibleLength(bondLength);
  if (least.from + least.to <= budget) {
    return least;
  }
  // Just clear of the ink: each line of a double or triple bond of its own nearest ink (`atomLabelBondEndClearance`).
  const fromInk = from.at(0);
  const toInk = to.at(0);
  const ink = fromInk + toInk;
  if (ink <= budget) {
    const share = (budget - ink) / (least.from - fromInk + least.to - toInk);
    return { from: fromInk + (least.from - fromInk) * share, to: toInk + (least.to - toInk) * share };
  }
  const scale = budget / ink;
  return { from: fromInk * scale, to: toInk * scale };
}

/**
 * The least a bond that ends at one or two atom labels keeps drawn (#655 b r17; 20% since r27, 40% in r18 to r26, 30%
 * in r17): 3 pt (4 document units; a page unit is 0.75 pt), or 20% of the bond's length where that is more, and never
 * more than the bond. The owner's own ACS 1996 nitrobenzene draws its N-O lines 3.05 to 4.27 pt at a 14.4 pt bond:
 * r18's 40% (5.76 pt) held such lines longer than that; r27's floor (3 pt there) still lifts true slivers. Every line
 * the bond is drawn with keeps it, the offset line of a double bond included (`bondLinesAtClearance`). To keep it the
 * margins between the bond's ends and the labels' ink give way first, down to `atomLabelBondMinimumGapPx`
 * (`labelEndpointClearance`), and a charge sign that would touch the bond moves off it (`elementChargeRunClearOfBonds`).
 * Only labels whose ink itself leaves less room draw it shorter.
 */
export function atomLabelBondMinimumDrawnLength(bondLength: number): number {
  return Math.min(Math.max(0, bondLength), Math.max(ATOM_LABEL_BOND_FLOOR_PT * 4 / 3, ATOM_LABEL_BOND_FLOOR_FRACTION * bondLength));
}

/** The fixed part of a label bond's floor (`atomLabelBondMinimumDrawnLength`), in points. */
export const ATOM_LABEL_BOND_FLOOR_PT = 3;
/** The share of its own length a label bond keeps drawn at least (`atomLabelBondMinimumDrawnLength`). */
export const ATOM_LABEL_BOND_FLOOR_FRACTION = 0.2;

/**
 * The least gap a bond end keeps from a label's letter ink where its margin gives way to the bond's floor
 * (`atomLabelBondMinimumDrawnLength`): half the bond's line width, so the line never touches the ink.
 */
export function atomLabelBondMinimumGapPx(bondStyle: NativeDrawingStyle): number {
  return bondStyle.bondStrokeWidthPx / 2;
}

/** The fraction of a label's font size (em) that caps how far a bond keeps from its ink. */
export const ATOM_LABEL_BOND_MARGIN_MAX_EM = 0.2;

/**
 * How far a bond keeps clear of a label's ink: the bond's margin (`bondMarginWidthPx`), but never more
 * than `ATOM_LABEL_BOND_MARGIN_MAX_EM` of the label's own font size, so a wide margin set for a small
 * page font (or stored per molecule by an older document) does not cut bonds to labels down to stubs.
 * Only the label clipping distance is capped; the margin's other uses are left as set.
 */
export function atomLabelBondMarginPx(bondStyle: NativeDrawingStyle, labelStyle: NativeDrawingStyle): number {
  return Math.min(bondStyle.bondMarginWidthPx, ATOM_LABEL_BOND_MARGIN_MAX_EM * labelStyle.atomLabelFontSizePx);
}

/**
 * The gap a bond end keeps from a label's ink: the margin (`atomLabelBondMarginPx`), widened to the label's
 * bond clearance (`clearancePx`: the larger of the atom's own and the molecule-wide value the style stores,
 * from `atomLabelSetBondClearancePx`) but never past `ATOM_LABEL_BOND_MARGIN_MAX_EM` of the label's font size,
 * so a large clearance cannot cut bonds to labels down to stubs. Presets with their own margin store it as the
 * clearance, so a fresh drawing keeps its margin; the base style stores 7, which the cap holds to 0.2 em.
 */
export function atomLabelBondGapPx(
  bondStyle: NativeDrawingStyle,
  labelStyle: NativeDrawingStyle,
  clearancePx?: number
): number {
  const margin = atomLabelBondMarginPx(bondStyle, labelStyle);
  if (clearancePx === undefined) return margin;
  return Math.max(margin, Math.min(clearancePx, ATOM_LABEL_BOND_MARGIN_MAX_EM * labelStyle.atomLabelFontSizePx));
}

/** The least of a bond between two labels that stays drawn: 0.2 document units (0.2 px; 1 pt is 4/3 units, so
 * 0.15 pt), a hair that keeps the bond on the page without reaching into either letter; never more than the bond. */
export const ATOM_LABEL_BOND_MINIMUM_VISIBLE_PX = 0.2;

/** The least of a bond between two labels that stays drawn (`ATOM_LABEL_BOND_MINIMUM_VISIBLE_PX`, never more than
 * the bond): both labels keep their margins, and the line between them shrinks to this at the least. */
export function atomLabelBondMinimumVisibleLength(bondLength: number): number {
  return Math.min(bondLength, ATOM_LABEL_BOND_MINIMUM_VISIBLE_PX);
}

/** The band one end of a bond draws across it: offsets of its ink along the bond's left normal, from
 * the line through both atoms, and how far a stroke's cap reaches past the end. */
export interface BondLineBand {
  low: number;
  high: number;
  capPx: number;
  /** Where the band is drawn as more than one line (a double or triple bond), each line's own ink across it, between
   * `low` and `high`. Read only where the bond's margins give way to its floor (`atomLabelBondEndClearance`). */
  lines?: readonly { low: number; high: number }[];
}

/** How far a stroked line's cap reaches past its end: half its width for a round or square cap. */
function bondLineCapReach(drawingStyle: NativeDrawingStyle): number {
  return drawingStyle.bondLineCap === "butt" ? 0 : drawingStyle.bondStrokeWidthPx / 2;
}

/**
 * The band each end of a bond draws (`BondLineBand`), from the lines it is drawn with before clipping:
 * every line at its own ink (`bondLineInkOffsets`): both lines of a double, all three of a triple, a
 * bold band between its edges, and a wedge or hashed wedge at its broad end.
 */
function bondLineEndBands(
  lines: readonly PageBondLineSegment[],
  fromAtom: MoleculeAtom,
  toAtom: MoleculeAtom,
  object: MoleculeObject,
  bond: CoreMoleculeBond,
  drawingStyle: NativeDrawingStyle,
  length: number
): { from: BondLineBand; to: BondLineBand } {
  const normal = { x: -(toAtom.y - fromAtom.y) / length, y: (toAtom.x - fromAtom.x) / length };
  const band = (atom: MoleculeAtom, atFrom: boolean): BondLineBand => {
    let low = Number.POSITIVE_INFINITY;
    let high = Number.NEGATIVE_INFINITY;
    let capPx = 0;
    const each: { low: number; high: number }[] = [];
    for (const line of lines) {
      const end = atFrom ? { x: line.x1, y: line.y1 } : { x: line.x2, y: line.y2 };
      const offset = (end.x - atom.x) * normal.x + (end.y - atom.y) * normal.y;
      const ink = bondLineInkOffsets(line, object, bond, drawingStyle, !atFrom);
      low = Math.min(low, offset + ink.low);
      high = Math.max(high, offset + ink.high);
      capPx = Math.max(capPx, ink.capPx);
      each.push({ low: offset + ink.low, high: offset + ink.high });
    }
    if (!Number.isFinite(low) || !Number.isFinite(high)) return { low: 0, high: 0, capPx: 0 };
    return each.length > 1 ? { low, high, capPx, lines: each } : { low, high, capPx };
  };
  return { from: band(fromAtom, true), to: band(toAtom, false) };
}

/**
 * The ink of one line `bondLineSegments` draws for `bond`, across the line (offsets along its left
 * normal) as the renderer draws it at the resolved per-bond style: each line at its own width, a bold
 * band between its own edge offsets (`boldBondEdgeOffsets`), and a wedge, hashed or wavy bond at its full
 * bold width, or the wedge's own width where that is wider and `atWideEnd` (its end at the bond's
 * `toAtom`, toward which wedges widen). `capPx`: how far a stroked line's cap reaches past its end.
 */
function bondLineInkOffsets(
  line: PageBondLineSegment,
  object: MoleculeObject,
  bond: CoreMoleculeBond,
  style: NativeDrawingStyle,
  atWideEnd: boolean
): { low: number; high: number; capPx: number } {
  const bondStyle = nativeBondDisplayStyle(bond);
  const bold = bond.order !== "unknown" && bondStyle === "bold";
  const banded = bond.order !== "unknown" && (bondStyle === "wedge" || bondStyle === "hashed" || bondStyle === "wavy");
  const widens = bond.order !== "unknown" && (bondStyle === "wedge" || bondStyle === "hashed");
  const segment: PageMoleculeBondSegment = { ...line, bond, key: "" };
  if (bold && line.segment === "primary") {
    const [low, high] = boldBondEdgeOffsets(nativeBondStrokeWidth(bond, style),
      depthCuedBondStrokeWidth(style.bondStrokeWidthPx, bond.display?.depthWeight), line.boldSide, boldBondPiSeparation(segment, style));
    return { low, high, capPx: 0 };
  }
  let half = Math.max(nativeBondSegmentStrokeWidth(segment, style),
    banded && line.segment === "primary" ? style.bondBoldWidthPx : 0) / 2;
  if (widens && line.segment === "primary" && atWideEnd) {
    // A wedge or hashed wedge widening toward this atom: its wide end, at the width the renderer draws
    // it (`nativeWedgeWidth`, capped by the bond's own length), is what the label must clear.
    const length = Math.hypot(line.x2 - line.x1, line.y2 - line.y1);
    half = Math.max(half, nativeWedgeWidth(style, nativeStereoBondProfileLength(length, object, bond)) / 2);
  }
  const polygon = bondStyle === "wedge" && line.segment === "primary" && bond.order !== "unknown";
  const dashed = nativeBondLineDashed(bond, line.segment);
  return { low: -half, high: half, capPx: polygon || dashed ? 0 : bondLineCapReach(style) };
}

/**
 * How far along `direction` one end of a bond stops short of its atom for `label`: `at(0)`, just clear of
 * the label's drawn ink (every glyph run, charge and isotope included: `atomLabelRunInkBoxes`) that
 * `band` runs into (each line of a double or triple bond clear of its own nearest ink), and `full`, a further
 * `marginPx` clear of every glyph the band comes within `marginPx` of. So a bond passing beside a letter it does not
 * run into (one leaving "Ca" at 45 degrees, past the top of the "a") keeps the margin from it too (#655 b r15), and
 * a sign kept raised after its symbol over the atom's own bond leaving up and to the right
 * (`elementChargeRunClearOfBonds`) keeps the margin from the line; a glyph farther than the margin from the band, such
 * as a sign moved clear of the bond, shortens nothing. Each includes the cap's reach. Zero where the band comes within
 * the margin of no ink.
 */
function atomLabelBondEndClearance(
  atom: MoleculeAtom,
  label: string | undefined,
  drawingStyle: NativeDrawingStyle,
  direction: LayoutPoint,
  layout: AtomLabelLayout | undefined,
  band: BondLineBand,
  marginPx: number
): { full: number; at: (marginPx: number) => number } {
  if (!label) {
    return { full: 0, at: () => 0 };
  }

  let ink = 0;
  let full = 0;
  const shapes = atomLabelBondClipShapesRelativeToAtom(atom, label, drawingStyle, layout);
  // The shapes the band comes within the margin of: at a smaller margin it reaches no others.
  const reached: AtomLabelClipShape[] = [];
  for (const shape of shapes) {
    const inkReach = bandReachIntoClipShape(shape, direction, band.low, band.high);
    const fullReach = bandReachIntoClipShape(shape, direction, band.low, band.high, marginPx);
    if (fullReach === Number.NEGATIVE_INFINITY) continue;
    reached.push(shape);
    ink = Math.max(ink, inkReach);
    full = Math.max(full, fullReach);
  }
  const cap = (reach: number) => reach > 0 ? reach + band.capPx : 0;
  const inkClearance = cap(ink);
  // The same at a smaller margin, where the bond's floor asks the margin to give way (`labelEndpointClearance`). A bond
  // drawn as several lines then keeps that margin from each line's own ink, and the letters only out of the band
  // between them (#655 b r18): read as one band, a glyph bulging toward the space between a double bond's lines held
  // both lines short of the floor (nitrobenzene's N=O at 5.53 pt of its 5.76 pt floor, each line 0.4 pt from the ink).
  // Each line is held only by its own nearest ink (#655 b r19): r18 still kept the whole band clear of the ink, so a
  // glyph corner between methyl azide's N=N lines held both short of the floor at ACS 1996 (7.12 pt of 7.68 pt at 75
  // degrees). A line's reach at any margin is at least its reach into the ink, so it never runs into a letter.
  const at = (margin: number) => {
    if (margin >= marginPx && margin > 0) return Math.max(inkClearance, cap(full));
    let reach = 0;
    for (const shape of reached) {
      if (!band.lines) {
        reach = Math.max(reach, bandReachIntoClipShape(shape, direction, band.low, band.high, margin));
        continue;
      }
      for (const line of band.lines) reach = Math.max(reach, bandReachIntoClipShape(shape, direction, line.low, line.high, margin));
    }
    return band.lines ? cap(reach) : Math.max(inkClearance, cap(reach));
  };
  return { full: Math.max(inkClearance, cap(full)), at };
}

/**
 * The shapes a bond is clipped against, relative to the atom (`atomLabelBondClipShapes`): each of the label's
 * drawn glyphs or runs (`atomLabelRunClipShapes`), each of a charge sign's run marked `sign`. A terminal ammonium's
 * sign kept clear of its bond (`chargeBounds`, its last run) is left out, so it does not shorten that bond. A label
 * whose ink this module does not know is clipped against its unpadded layout box.
 */
function atomLabelBondClipShapesRelativeToAtom(
  atom: MoleculeAtom,
  label: string,
  drawingStyle: NativeDrawingStyle,
  layout: AtomLabelLayout = atomLabelLayout(label, drawingStyle)
): (AtomLabelClipShape & { sign?: boolean })[] {
  const anchorOffset = atomLabelAnchorOffset(atom, label, drawingStyle, layout);
  const runs = layout.chargeBounds ? layout.runs.slice(0, -1) : layout.runs;
  const padding = drawingStyle.atomLabelPaddingPx;
  const unknown = layout.bodyBounds ?? layout.bounds;
  const signRun = runs.length > 1 && atomLabelRunIsChargeSign(runs[runs.length - 1]!) ? runs[runs.length - 1] : undefined;
  const letterShapes = signRun ? atomLabelRunClipShapes(runs.slice(0, -1), drawingStyle) : undefined;
  const signShapes = signRun && letterShapes ? atomLabelRunClipShapes([signRun], drawingStyle) : undefined;
  const marked: (AtomLabelClipShape & { sign?: boolean })[] | undefined = letterShapes && signShapes
    ? [...letterShapes, ...signShapes.map((shape) => ({ ...shape, sign: true }))]
    : undefined;
  const shapes = marked ?? atomLabelRunClipShapes(runs, drawingStyle) ?? [{ round: false, box: {
    x: unknown.x + padding,
    y: unknown.y + padding,
    width: Math.max(0, unknown.width - 2 * padding),
    height: Math.max(0, unknown.height - 2 * padding)
  } }];
  return shapes.map((shape) => ({ ...shape, box: { ...shape.box, x: shape.box.x + anchorOffset.x, y: shape.box.y + anchorOffset.y } }));
}

/**
 * A shape a bond end keeps its margin from: a box, or (`round`) the ellipse inscribed in it, or (`radii`) the box
 * with each corner rounded by its own radius (top-left, top-right, bottom-right, bottom-left), a glyph's ink box
 * fitted to its outline (`atomLabelRunClipShapes`).
 */
export interface AtomLabelClipShape {
  box: LayoutBounds;
  round: boolean;
  radii?: readonly [number, number, number, number];
}

/** How far along `direction` a band reaches into a clip shape (`AtomLabelClipShape`), grown by `radius` all round:
 * `bandReachIntoRoundedBox`, `bandReachIntoEllipse` or `bandReachIntoBox` by its kind. */
export function bandReachIntoClipShape(
  shape: AtomLabelClipShape,
  direction: LayoutPoint,
  low: number,
  high: number,
  radius = 0
): number {
  atomLabelPlanningWork.clipReaches++;
  if (shape.radii) return bandReachIntoRoundedBox(shape.box, shape.radii, direction, low, high, radius);
  return (shape.round ? bandReachIntoEllipse : bandReachIntoBox)(shape.box, direction, low, high, radius);
}

/**
 * Glyphs whose outline is a closed curve or a pair of bowls: in Helvetica and Arial, regular and bold, the
 * ellipse inscribed in such a glyph's box (its advance across, the run's ink height up and down) falls short
 * of the glyph's own outline by at most 0.03 em in any direction. Letters with stems, corners, a crossbar or
 * a tail (H, N, G, Q, D, a, ...) keep their boxes, whose corners they fill.
 */
const roundLabelGlyphs: ReadonlySet<string> = new Set([..."OCSoces03689"]);

/**
 * What a bond to a label is clipped against, relative to the label's origin, run by run. In a regular upright
 * Helvetica or Arial label each glyph is its own ink box, its corners rounded to its outline
 * (`atomLabelGlyphInkShapes`), so a bond stops a margin from the letter's drawn ink at every angle. Otherwise each
 * run's ink box (`atomLabelRunInkBoxes`), except that in an upright bold Helvetica or Arial label a round glyph
 * (`roundLabelGlyphs`) is the ellipse inscribed in its own share of the run's box, from its advance and the
 * run's ascent and descent, so a bond meeting an O or an S obliquely stops a margin from the letter's
 * rounded side rather than from the corner of its box; the other glyphs of such a run keep their boxes, joined
 * where they stand together. Only metrics this module has are read, so every renderer and platform clips alike.
 * Undefined where the ink is unknown (`atomLabelRunInkBoxes`).
 */
export function atomLabelRunClipShapes(
  runs: readonly AtomLabelLayoutRun[],
  drawingStyle: NativeDrawingStyle
): AtomLabelClipShape[] | undefined {
  const boxes = atomLabelRunInkBoxes(runs, drawingStyle);
  if (!boxes) return undefined;
  const fontFamily = drawingStyle.atomLabelFontFamily;
  const rounded = atomLabelOvalClippingEnabled() && atomLabelFontClass(fontFamily) === "sans-serif"
    && !isPatrickHandFont(fontFamily) && drawingStyle.atomLabelFontStyle !== "italic";
  // A regular-weight label's glyphs are clipped at their own ink (`atomLabelGlyphInkShapes`).
  const glyphInk = rounded && drawingStyle.atomLabelFontWeight < 600;
  return runs.flatMap((run, index) => {
    const box = boxes[index]!;
    const glyphs = glyphInk ? atomLabelGlyphInkShapes(run, drawingStyle) : undefined;
    if (glyphs) return glyphs;
    // A run with a slash overhangs its advance (`atomLabelRunInkBoxes`): its glyphs' shares are not known.
    if (!rounded || run.text.includes("/") || ![...run.text].some((character) => roundLabelGlyphs.has(character))) {
      return [{ box, round: false }];
    }
    const size = atomLabelRunFontSize(run, drawingStyle) ?? drawingStyle.atomLabelFontSizePx;
    const left = box.x;
    const xAt = (em: number) => left + sansSerifRunAdvancePx(em, size, drawingStyle);
    const shapes: AtomLabelClipShape[] = [];
    let em = 0;
    let straightFrom: number | undefined;
    const closeStraight = (to: number) => {
      if (straightFrom === undefined) return;
      shapes.push({ round: false, box: { x: straightFrom, y: box.y, width: to - straightFrom, height: box.height } });
      straightFrom = undefined;
    };
    for (const character of run.text) {
      const start = xAt(em);
      em += atomLabelCharacterMetrics(character).advanceEm;
      const end = xAt(em);
      if (roundLabelGlyphs.has(character)) {
        closeStraight(start);
        shapes.push({ round: true, box: { x: start, y: box.y, width: end - start, height: box.height } });
      } else {
        straightFrom ??= start;
      }
    }
    closeStraight(xAt(em));
    return shapes;
  });
}

/**
 * A run's glyphs in a regular upright Arial/Helvetica label as the shapes a bond is clipped against: each glyph's
 * own ink box, its corners rounded as far as its outline allows (`sansSerifLabelGlyphInk`, the union of Liberation
 * Sans Regular's ink and the Core14 Helvetica AFM box), placed at the renderer's pen positions (`sansSerifAdvanceEm`) and baseline (0.35 em below the
 * run's `y`). So a bond stops its margin from the letter's drawn ink at every angle: from an N's stems rather than
 * its advance box, from an O's or S's curve rather than the corner of its box. Undefined where a character is not
 * in the table, or a slash overhangs its advance; such a run keeps its ink box.
 */
function atomLabelGlyphInkShapes(run: AtomLabelLayoutRun, drawingStyle: NativeDrawingStyle): AtomLabelClipShape[] | undefined {
  if (run.text.includes("/")) return undefined;
  const size = atomLabelRunFontSize(run, drawingStyle) ?? drawingStyle.atomLabelFontSizePx;
  let advanceEm = 0;
  for (const character of run.text) {
    if (!(character in sansSerifLabelGlyphInk)) return undefined;
    advanceEm += atomLabelCharacterMetrics(character).advanceEm;
  }
  const width = sansSerifRunAdvancePx(advanceEm, size, drawingStyle);
  const left = run.x - (run.textAnchor === "middle" ? width / 2 : run.textAnchor === "end" ? width : 0);
  const baseline = run.y + size * 0.35;
  const shapes: AtomLabelClipShape[] = [];
  let em = 0;
  for (const character of run.text) {
    const [inkLeft, inkBottom, inkRight, inkTop, topLeft, topRight, bottomRight, bottomLeft] = sansSerifLabelGlyphInk[character]!;
    const pen = left + sansSerifRunAdvancePx(em, size, drawingStyle);
    em += atomLabelCharacterMetrics(character).advanceEm;
    const box = { x: pen + inkLeft * size, y: baseline - inkTop * size, width: (inkRight - inkLeft) * size, height: (inkTop - inkBottom) * size };
    shapes.push(topLeft + topRight + bottomRight + bottomLeft > 0
      ? { box, round: false, radii: [topLeft * size, topRight * size, bottomRight * size, bottomLeft * size] }
      : { box, round: false });
  }
  return shapes;
}

/**
 * How far along `direction` (a unit vector) from the origin a band reaches into `box` with its corners rounded by
 * `radii` (top-left, top-right, bottom-right, bottom-left, each at most half the box's smaller side): the largest
 * projection on `direction` of a point of it whose offset along the band's left normal lies in [`low`, `high`].
 * With `radius`, the shape grown by that much all round, as ink kept that far clear of it would be: the convex
 * hull of each corner's disc grown by `radius`, which is those discs and the octagon joining their outer points.
 * -Infinity when the band misses it.
 */
export function bandReachIntoRoundedBox(
  box: LayoutBounds,
  radii: readonly [number, number, number, number],
  direction: LayoutPoint,
  low: number,
  high: number,
  radius = 0
): number {
  // Read for every bond end at every label, and again for each margin a bond's floor tries, so it allocates nothing:
  // the corner discs and the octagon go into scratch arrays (#655 b r18; the arithmetic is as it was).
  const grow = Math.max(0, radius);
  const [topLeft, topRight, bottomRight, bottomLeft] = radii;
  const right = box.x + box.width;
  const bottom = box.y + box.height;
  const cx = roundedBoxCentreX;
  const cy = roundedBoxCentreY;
  const cr = roundedBoxCentreR;
  cx[0] = box.x + topLeft; cy[0] = box.y + topLeft; cr[0] = topLeft + grow;
  cx[1] = right - topRight; cy[1] = box.y + topRight; cr[1] = topRight + grow;
  cx[2] = right - bottomRight; cy[2] = bottom - bottomRight; cr[2] = bottomRight + grow;
  cx[3] = box.x + bottomLeft; cy[3] = bottom - bottomLeft; cr[3] = bottomLeft + grow;
  const ox = roundedBoxOctagonX;
  const oy = roundedBoxOctagonY;
  ox[0] = cx[0]; oy[0] = cy[0] - cr[0]; ox[1] = cx[1]; oy[1] = cy[1] - cr[1];
  ox[2] = cx[1] + cr[1]; oy[2] = cy[1]; ox[3] = cx[2] + cr[2]; oy[3] = cy[2];
  ox[4] = cx[2]; oy[4] = cy[2] + cr[2]; ox[5] = cx[3]; oy[5] = cy[3] + cr[3];
  ox[6] = cx[3] - cr[3]; oy[6] = cy[3]; ox[7] = cx[0] - cr[0]; oy[7] = cy[0];
  let reach = bandReachIntoConvexPolygonXY(ox, oy, 8, direction, low, high);
  for (let corner = 0; corner < 4; corner++) {
    const x = cx[corner]!;
    const y = cy[corner]!;
    const r = cr[corner]!;
    if (!(r > 0)) continue;
    const along = x * direction.x + y * direction.y;
    const across = x * -direction.y + y * direction.x;
    const nearSide = Math.max(-r, low - across);
    const farSide = Math.min(r, high - across);
    if (nearSide > farSide) continue;
    const nearest = Math.min(Math.max(0, nearSide), farSide);
    reach = Math.max(reach, along + Math.sqrt(Math.max(0, r * r - nearest * nearest)));
  }
  return reach;
}

/** Scratch for `bandReachIntoRoundedBox`: its corner discs' centres and radii, and its octagon's corners. */
const roundedBoxCentreX = new Float64Array(4);
const roundedBoxCentreY = new Float64Array(4);
const roundedBoxCentreR = new Float64Array(4);
const roundedBoxOctagonX = new Float64Array(8);
const roundedBoxOctagonY = new Float64Array(8);

/** `bandReachIntoRectangle` for any convex polygon, its vertices in order: a vertex inside the band, or where an
 * edge crosses one of the band's sides. */
function bandReachIntoConvexPolygonXY(
  xs: ArrayLike<number>,
  ys: ArrayLike<number>,
  count: number,
  direction: LayoutPoint,
  low: number,
  high: number
): number {
  let reach = Number.NEGATIVE_INFINITY;
  if (count === 0) return reach;
  const firstAlong = xs[0]! * direction.x + ys[0]! * direction.y;
  const firstAcross = xs[0]! * -direction.y + ys[0]! * direction.x;
  let along = firstAlong;
  let across = firstAcross;
  for (let index = 0; index < count; index++) {
    if (across >= low && across <= high) reach = Math.max(reach, along);
    const last = index + 1 === count;
    const nextAlong = last ? firstAlong : xs[index + 1]! * direction.x + ys[index + 1]! * direction.y;
    const nextAcross = last ? firstAcross : xs[index + 1]! * -direction.y + ys[index + 1]! * direction.x;
    if ((across - low) * (nextAcross - low) < 0) {
      reach = Math.max(reach, along + (nextAlong - along) * ((low - across) / (nextAcross - across)));
    }
    if ((across - high) * (nextAcross - high) < 0) {
      reach = Math.max(reach, along + (nextAlong - along) * ((high - across) / (nextAcross - across)));
    }
    along = nextAlong;
    across = nextAcross;
  }
  return reach;
}

/**
 * How far along `direction` (a unit vector) from the origin a band reaches into `box`: the largest
 * projection on `direction` of any point of the box whose offset along the band's left normal
 * (`-direction.y, direction.x`) lies in [`low`, `high`]. With `radius`, the box is grown by that much
 * all round, its corners rounded, as ink kept that far clear of it would be. -Infinity when the band
 * misses it.
 */
export function bandReachIntoBox(
  box: LayoutBounds,
  direction: LayoutPoint,
  low: number,
  high: number,
  radius = 0
): number {
  const normal = { x: -direction.y, y: direction.x };
  const along = (point: LayoutPoint) => point.x * direction.x + point.y * direction.y;
  const across = (point: LayoutPoint) => point.x * normal.x + point.y * normal.y;
  const rectangleReach = (x: number, y: number, width: number, height: number) =>
    bandReachIntoRectangle(x, y, width, height, direction, low, high);
  if (radius <= 0) {
    return rectangleReach(box.x, box.y, box.width, box.height);
  }
  // The grown box: two rectangles crossing, and a disc on each corner.
  let reach = Math.max(
    rectangleReach(box.x - radius, box.y, box.width + 2 * radius, box.height),
    rectangleReach(box.x, box.y - radius, box.width, box.height + 2 * radius)
  );
  for (const corner of [
    { x: box.x, y: box.y }, { x: box.x + box.width, y: box.y },
    { x: box.x, y: box.y + box.height }, { x: box.x + box.width, y: box.y + box.height }
  ]) {
    // The band's offsets from the corner that lie within the disc; the nearest to its centre reaches farthest.
    const offset = across(corner);
    const nearSide = Math.max(-radius, low - offset);
    const farSide = Math.min(radius, high - offset);
    if (nearSide > farSide) continue;
    const nearest = Math.min(Math.max(0, nearSide), farSide);
    reach = Math.max(reach, along(corner) + Math.sqrt(Math.max(0, radius * radius - nearest * nearest)));
  }
  return reach;
}

/**
 * How far along `direction` (a unit vector) from the origin a band reaches into the rectangle at `x`, `y`
 * of `width` by `height`: the largest projection on `direction` of a point of it whose offset along the
 * band's left normal lies in [`low`, `high`]. That point is a corner inside the band, or where an edge
 * crosses one of the band's sides; -Infinity when the band misses the rectangle.
 */
function bandReachIntoRectangle(
  x: number, y: number, width: number, height: number, direction: LayoutPoint, low: number, high: number
): number {
  if (width < 0 || height < 0) return Number.NEGATIVE_INFINITY;
  const xs = [x, x + width, x + width, x];
  const ys = [y, y, y + height, y + height];
  let reach = Number.NEGATIVE_INFINITY;
  for (let corner = 0; corner < 4; corner++) {
    const next = (corner + 1) % 4;
    const along = xs[corner]! * direction.x + ys[corner]! * direction.y;
    const across = xs[corner]! * -direction.y + ys[corner]! * direction.x;
    if (across >= low && across <= high) reach = Math.max(reach, along);
    const nextAlong = xs[next]! * direction.x + ys[next]! * direction.y;
    const nextAcross = xs[next]! * -direction.y + ys[next]! * direction.x;
    for (const side of [low, high]) {
      if ((across - side) * (nextAcross - side) < 0) {
        reach = Math.max(reach, along + (nextAlong - along) * ((side - across) / (nextAcross - across)));
      }
    }
  }
  return reach;
}

/**
 * How far along `direction` (a unit vector) from the origin a band reaches into the ellipse inscribed in
 * `box`: the largest projection on `direction` of a point of it whose offset along the band's left normal
 * lies in [`low`, `high`]. With `radius`, the ellipse grown by that much all round, as ink kept that far
 * clear of it would be. -Infinity when the band misses it. (`bandReachIntoBox` for the box itself.)
 */
export function bandReachIntoEllipse(
  box: LayoutBounds,
  direction: LayoutPoint,
  low: number,
  high: number,
  radius = 0
): number {
  const a = box.width / 2;
  const b = box.height / 2;
  if (!(a > 0) || !(b > 0)) return bandReachIntoBox(box, direction, low, high, radius);
  const centre = { x: box.x + a, y: box.y + b };
  const normal = { x: -direction.y, y: direction.x };
  const centreAlong = centre.x * direction.x + centre.y * direction.y;
  const centreAcross = centre.x * normal.x + centre.y * normal.y;
  // The ellipse's support along the band, where across it that is reached, and how far across it spans.
  const support = Math.sqrt(a * a * direction.x * direction.x + b * b * direction.y * direction.y);
  const supportAcross = centreAcross + (a * a * direction.x * normal.x + b * b * direction.y * normal.y) / support;
  const span = Math.sqrt(a * a * normal.x * normal.x + b * b * normal.y * normal.y);
  // The farthest along the ellipse reaches on the line `across` = t: -Infinity off it.
  const quadratic = direction.x * direction.x / (a * a) + direction.y * direction.y / (b * b);
  const chord = (t: number) => {
    const x0 = t * normal.x - centre.x;
    const y0 = t * normal.y - centre.y;
    const linear = 2 * (direction.x * x0 / (a * a) + direction.y * y0 / (b * b));
    const constant = x0 * x0 / (a * a) + y0 * y0 / (b * b) - 1;
    const discriminant = linear * linear - 4 * quadratic * constant;
    return discriminant < 0 ? Number.NEGATIVE_INFINITY : (-linear + Math.sqrt(discriminant)) / (2 * quadratic);
  };
  const grow = Math.max(0, radius);
  // The support itself where the band holds it; else the band's side nearer to it bounds the reach.
  if (supportAcross >= low && supportAcross <= high) return centreAlong + support + grow;
  const side = supportAcross > high ? high : low;
  if (grow === 0) {
    return side < centreAcross - span || side > centreAcross + span ? Number.NEGATIVE_INFINITY : chord(side);
  }
  // On that side: the ellipse's chord at `side - u` with a disc of the radius reaching `u` across, at
  // its best `u` (a concave function of `u`, so a golden-section search finds it).
  const from = Math.max(-grow, side - (centreAcross + span));
  const to = Math.min(grow, side - (centreAcross - span));
  if (from > to) return Number.NEGATIVE_INFINITY;
  const reachAt = (u: number) => chord(side - u) + Math.sqrt(Math.max(0, grow * grow - u * u));
  let lower = from;
  let upper = to;
  const ratio = (Math.sqrt(5) - 1) / 2;
  let first = upper - ratio * (upper - lower);
  let second = lower + ratio * (upper - lower);
  let firstReach = reachAt(first);
  let secondReach = reachAt(second);
  for (let step = 0; step < 48; step++) {
    if (firstReach < secondReach) {
      lower = first;
      first = second;
      firstReach = secondReach;
      second = lower + ratio * (upper - lower);
      secondReach = reachAt(second);
    } else {
      upper = second;
      second = first;
      secondReach = firstReach;
      first = upper - ratio * (upper - lower);
      firstReach = reachAt(first);
    }
  }
  return Math.max(firstReach, secondReach, reachAt(from), reachAt(to));
}

export function atomLabelAnchorOffset(
  atom: MoleculeAtom,
  label: string,
  drawingStyle: NativeDrawingStyle = DefaultNativeDrawingStyle,
  layout = atomLabelLayout(label, drawingStyle)
): LayoutPoint {
  if (atom.labelOffset) {
    return atom.labelOffset;
  }

  const verticalGap = drawingStyle.atomLabelFontSizePx * 0.35;
  if (drawingStyle.atomLabelPlacement === "above") {
    return { x: 0, y: -(layout.bounds.height / 2 + verticalGap) };
  }
  if (drawingStyle.atomLabelPlacement === "below") {
    return { x: 0, y: layout.bounds.height / 2 + verticalGap };
  }

  return { x: 0, y: 0 };
}

export type AtomLabelScript = "normal" | "subscript" | "superscript";

export interface AtomLabelRun {
  text: string;
  script: AtomLabelScript;
}

export interface AtomLabelLayoutRun extends AtomLabelRun {
  x: number;
  y: number;
  textAnchor: "middle" | "start" | "end";
}

export interface AtomLabelLayout {
  bounds: { x: number; y: number; width: number; height: number };
  runs: AtomLabelLayoutRun[];
  /**
   * Set only for a terminal ammonium's sign kept clear of its bond (`AtomLabelAnchor.chargeClearOfBond`):
   * the charge run's final box, relative to the label anchor. `bounds` encloses it as well, for
   * selection, measurement and SVG.
   */
  chargeBounds?: { x: number; y: number; width: number; height: number };
  /** With `chargeBounds`: the padded box of the label body alone, which the bond is clipped against. */
  bodyBounds?: { x: number; y: number; width: number; height: number };
  /**
   * Set for every layout that draws a charge run: that run's box as it is drawn, relative to the label
   * anchor. It is what a click on the sign is tested against (`atomLabelChargeHitBox`) and nothing else:
   * bond clipping, selection bounds and the drawing never read it, so it can be set wherever a sign is
   * drawn (a typed right-end "NH3+", an imported or pasted ammonium) without moving anything.
   */
  chargeHitBounds?: { x: number; y: number; width: number; height: number };
}

export interface AtomLabelPlan {
  atom: MoleculeAtom;
  label: string;
  /** For a group label, the characters that sit on the atom (`atomDisplayLabelPlacement`). */
  labelAnchor?: AtomLabelAnchor;
  anchor: LayoutPoint;
  anchorOffset: LayoutPoint;
  layout: AtomLabelLayout;
  drawingStyle: NativeDrawingStyle;
  color: string;
  backgroundColor: string;
  backgroundVisible: boolean;
  fontFamily: string;
  fontSizePx: number;
  fontWeight: number;
  fontStyle: NativeDrawingStyle["atomLabelFontStyle"];
}

export function planMoleculeAtomLabels(
  object: MoleculeObject,
  resolution: NativeBondOrderResolution = nativeBondOrderResolution(object.atoms, object.bonds),
  /** Plan only these atoms' labels; omitted, every atom's. */
  atomIds?: ReadonlySet<string>,
  /** The molecule's drawing style, where the caller has it already. */
  drawingStyle: NativeDrawingStyle = nativeDrawingStyleFromObjectStyle(object.style)
): AtomLabelPlan[] {
  // Derived once per molecule, on the first moved sign: one pass over the bonds, not one per sign.
  let depthWeights: ReadonlyMap<string, number | undefined> | undefined;
  const depthWeightOf = (atomId: string) =>
    (depthWeights ??= moleculeLabelDepthWeights(object, object.atoms.map((candidate) => candidate.id))).get(atomId);
  // The graph lookups a terminal ammonium's bond strokes read, built on the first one and shared by every
  // other: not one atom map, bond scan and ring-side pass per label.
  let strokeGraph: TerminalAmmoniumGraph | undefined;
  const strokeGraphOf = () => (strokeGraph ??= terminalAmmoniumGraph(object));
  const { atoms } = object;
  // Each atom's label, planned at most once (null: the atom draws none), by the atom's index.
  const planned: (AtomLabelPlan | null | undefined)[] = new Array(atoms.length);
  const plannedIndices: number[] = [];
  // The bonds each charged label's sign was placed clear of, by the atom's index.
  const signBonds: (readonly AtomLabelBondDirection[] | undefined)[] = [];
  const planAt = (index: number): AtomLabelPlan | undefined => {
    let plan = planned[index];
    if (plan === undefined) {
      plan = planOneMoleculeAtomLabel(object, atoms[index]!, drawingStyle, resolution, depthWeightOf, strokeGraphOf,
        (bondDirections) => { signBonds[index] = bondDirections; }) ?? null;
      planned[index] = plan;
      plannedIndices.push(index);
    }
    return plan ?? undefined;
  };
  const requested: number[] = [];
  atoms.forEach((atom, index) => {
    if (!atomIds || atomIds.has(atom.id)) requested.push(index);
  });
  const plans = requested.flatMap((index) => planAt(index) ?? []);
  if (!atomLabelSignRelocationEnabled() || !plans.some(movableChargeSignLabel)) return plans;
  const entryOf = (index: number, withBonds: boolean): AtomLabelNeighbourEntry => {
    const plan = planned[index]!;
    const entry: AtomLabelNeighbourEntry = { anchor: plan.anchor, label: plan.label, drawingStyle: plan.drawingStyle, layout: plan.layout };
    // The bonds the sign was placed clear of in its own plan, which every charged label's plan records here.
    const bondDirections = withBonds && movableChargeSignLabel(plan) ? signBonds[index] : undefined;
    if (bondDirections) entry.bondDirections = bondDirections;
    return entry;
  };
  const relaid = (plan: AtomLabelPlan, layout: AtomLabelLayout) => layout === plan.layout ? plan : { ...plan, layout };
  if (!atomIds) {
    // Every label, in atom order.
    const order = requested.filter((index) => planned[index]);
    const layouts = atomLabelLayoutsClearOfNeighbourLabels(order.map((index) => entryOf(index, true)));
    return order.map((index, position) => relaid(planned[index]!, layouts[position]!));
  }
  // A moved sign also keeps clear of the other labels' ink near it (`atomLabelLayoutsClearOfNeighbourLabels`),
  // taken in atom order. For a subset, plan only what that pass reads for the requested signs: every label
  // anchored near enough to be read, and, for each earlier sign among them, what it reads in turn, so each
  // requested label is placed exactly as the whole drawing places it.
  const signs = new Set(requested.filter((index) => movableChargeSignLabel(planAt(index) ?? { label: "" })));
  // Around each sign, every atom near enough for its label to be read, and around any earlier sign found
  // there in turn (it is read where it has moved to, which what it reads decides). An atom's label may be
  // anchored off the atom by a stated `labelOffset`, or by a placement above or below it. Squared, with a
  // hair to spare: this only has to find every label the pass could read.
  const placedOff = atomLabelPlacementOffsetBound(object, drawingStyle);
  const queue = [...signs];
  while (queue.length) {
    const index = queue.pop()!;
    const { anchor, drawingStyle: signStyle } = planned[index]!;
    const radius = neighbourLabelReadRadius(signStyle);
    for (let other = 0; other < atoms.length; other++) {
      const atom = atoms[other]!;
      const within = radius + (atom.labelOffset ? Math.hypot(atom.labelOffset.x, atom.labelOffset.y) : placedOff);
      const dx = atom.x - anchor.x;
      if (!(dx < within && -dx < within)) continue;
      const dy = atom.y - anchor.y;
      if (!(dy < within && -dy < within) || !(dx * dx + dy * dy < within * within * (1 + 1e-9)) || other === index) continue;
      const neighbour = planAt(other);
      // A later sign is read where it was first placed; an earlier one where it has moved to.
      if (neighbour && other < index && !signs.has(other) && movableChargeSignLabel(neighbour)) {
        signs.add(other);
        queue.push(other);
      }
    }
  }
  const order = plannedIndices.filter((index) => planned[index]).sort((a, b) => a - b);
  const layouts = atomLabelLayoutsClearOfNeighbourLabels(order.map((index) => entryOf(index, signs.has(index))));
  // Both lists run in atom order: walk them together.
  const result: AtomLabelPlan[] = [];
  let position = 0;
  for (const index of requested) {
    const plan = planned[index];
    if (!plan) continue;
    while (order[position]! < index) position++;
    result.push(relaid(plan, layouts[position]!));
  }
  return result;
}

/** One atom's label as `planMoleculeAtomLabels` plans it, before any sign keeps clear of other labels. */
function planOneMoleculeAtomLabel(
  object: MoleculeObject,
  atom: MoleculeAtom,
  drawingStyle: NativeDrawingStyle,
  resolution: NativeBondOrderResolution,
  depthWeightOf: (atomId: string) => number | undefined,
  strokeGraphOf: () => TerminalAmmoniumGraph,
  /** Receives the bonds a charged label's sign was placed clear of. */
  onSignBonds?: (bondDirections: readonly AtomLabelBondDirection[]) => void
): AtomLabelPlan | undefined {
  const atomLabelStyle = nativeMoleculeAtomLabelStyle(object, atom.id, drawingStyle);
  const withSignBonds = planAtomLabelWithSignBonds(
    atom,
    object.bonds,
    atomLabelStyle,
    atomLabelStyle.atomLabelColor,
    object.atoms,
    resolution,
    object
  );
  if (!withSignBonds) return undefined;
  const { plan } = withSignBonds;
  if (withSignBonds.bondDirections) onSignBonds?.(withSignBonds.bondDirections);
  const clearOf = plan.labelAnchor?.chargeClearOfBond;
  const strokes = clearOf ? terminalAmmoniumBondStrokes(object, atom, drawingStyle, strokeGraphOf()) : undefined;
  // A terminal ammonium's sign clears every stroke its bond draws. `labelAnchor` stays what
  // `nonElementAtomLabelPlacement` gave, as the live Spin 3D overlay sees it.
  const planned = strokes?.length
    ? { ...plan, layout: atomLabelLayout(plan.label, plan.drawingStyle, { ...plan.labelAnchor!, chargeClearOfBond: { ...clearOf!, strokes } }) }
    : plan;
  return withDepthCuedChargeBounds(planned, depthWeightOf);
}

/**
 * The farthest a label here may be anchored from its atom by being placed above or below it (the molecule's
 * or an atom's `atomLabelPlacement`), zero where none is: half the label's height and 0.35 em, which for one
 * line of runs with its sub- and superscripts and padding stays inside two of the largest label font here
 * and the largest padding. A stated `labelOffset` is read from the atom itself.
 */
function atomLabelPlacementOffsetBound(object: MoleculeObject, drawingStyle: NativeDrawingStyle): number {
  const placements = object.style.atomLabelPlacements;
  const placedOff = drawingStyle.atomLabelPlacement === "above" || drawingStyle.atomLabelPlacement === "below" || (
    !!placements && typeof placements === "object" && !Array.isArray(placements)
    && Object.values(placements as Record<string, unknown>).some((value) => value === "above" || value === "below"));
  if (!placedOff) return 0;
  return 2 * largestStyleNumber(object.style.atomLabelFontSizes, drawingStyle.atomLabelFontSizePx)
    + largestStyleNumber(object.style.atomLabelPaddings, drawingStyle.atomLabelPaddingPx);
}

/** The largest of `fallback` and the numbers of a per-atom style map (`atomLabelFontSizes`). */
function largestStyleNumber(map: unknown, fallback: number): number {
  let value = fallback;
  for (const entry of map && typeof map === "object" && !Array.isArray(map) ? Object.values(map as Record<string, unknown>) : []) {
    if (typeof entry === "number" && Number.isFinite(entry)) value = Math.max(value, entry);
  }
  return value;
}

/**
 * The most cells of `bondGrid` one bond is registered in, or one lookup reads (8 by 8 cells of 3 em
 * hold any bond under 21 em). A bond whose box covers more, or whose cells lie past 2^20 either way, is read by
 * every lookup instead; a lookup that would read more reads every bond. Either way each bond is still tested
 * against its box, so the bonds found are the same, and work stays linear in the bonds however far apart a
 * document's atoms are or however small its label font: the cells an atom-to-atom box covers grow with the square
 * of its length over the font, and an untrusted document states both.
 */
const MOLECULE_BOND_GRID_MAX_CELLS = 64;
const MOLECULE_BOND_GRID_MAX_INDEX = 1048576;

/**
 * Bonds by where they lie, in square cells `cell` wide, each bond in every cell its atoms' box (at `atomById`)
 * covers (within `MOLECULE_BOND_GRID_MAX_CELLS`, past which it is read by every lookup): a lookup of the indices,
 * in `bonds`, of the bonds whose box comes within `radius` of a point (a box test, so some may still pass wide of
 * it), each once, in ascending order, so the same bonds as a pass over every bond would find. Bonds with an atom
 * missing or nowhere finite are left out. Built once per molecule (`signBondIndex`), or once per frame of the
 * Spin 3D overlay (`atomLabelBondIndex`).
 */
function bondGrid(
  bonds: readonly CoreMoleculeBond[],
  atomById: ReadonlyMap<string, Pick<MoleculeAtom, "x" | "y">>,
  cell: number
): (point: LayoutPoint, radius: number) => number[] {
  const cells = new Map<number, number[]>();
  // Exact for cell indices under 2^20 either way (`MOLECULE_BOND_GRID_MAX_INDEX`), far past any page.
  const key = (column: number, row: number) => (column + MOLECULE_BOND_GRID_MAX_INDEX) * 2097152 + (row + MOLECULE_BOND_GRID_MAX_INDEX);
  // The first and last cell index a span covers, or undefined where either lies past the grid (or nowhere).
  const cellSpan = (low: number, high: number): [number, number] | undefined => {
    const first = Math.floor(low / cell);
    const last = Math.floor(high / cell);
    return first >= -MOLECULE_BOND_GRID_MAX_INDEX && last < MOLECULE_BOND_GRID_MAX_INDEX && first <= last ? [first, last] : undefined;
  };
  const within = (columns: [number, number] | undefined, rows: [number, number] | undefined) =>
    !!columns && !!rows && (columns[1] - columns[0] + 1) * (rows[1] - rows[0] + 1) <= MOLECULE_BOND_GRID_MAX_CELLS;
  const boxes: LayoutBounds[] = [];
  // Every bond with a box, and those read by every lookup, each in bond order.
  const boxed: number[] = [];
  const wide: number[] = [];
  bonds.forEach((bond, index) => {
    const from = atomById.get(bond.fromAtomId);
    const to = atomById.get(bond.toAtomId);
    const box = from && to ? {
      x: Math.min(from.x, to.x), y: Math.min(from.y, to.y),
      width: Math.abs(to.x - from.x), height: Math.abs(to.y - from.y)
    } : undefined;
    if (!box || ![box.x, box.y, box.width, box.height].every(Number.isFinite)) return;
    boxes[index] = box;
    boxed.push(index);
    const columns = cellSpan(box.x, box.x + box.width);
    const rows = cellSpan(box.y, box.y + box.height);
    if (!within(columns, rows)) {
      wide.push(index);
      return;
    }
    for (let column = columns![0]; column <= columns![1]; column++) {
      for (let row = rows![0]; row <= rows![1]; row++) {
        const bucket = cells.get(key(column, row));
        if (bucket) bucket.push(index);
        else cells.set(key(column, row), [index]);
      }
    }
  });
  const seen = new Uint32Array(bonds.length);
  let stamp = 0;
  return (point, radius) => {
    stamp++;
    const found: number[] = [];
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return [];
    const take = (index: number) => {
      if (seen[index] === stamp) return;
      seen[index] = stamp;
      const box = boxes[index]!;
      if (point.x < box.x - radius || point.x > box.x + box.width + radius
        || point.y < box.y - radius || point.y > box.y + box.height + radius) return;
      found.push(index);
    };
    const columns = cellSpan(point.x - radius, point.x + radius);
    const rows = cellSpan(point.y - radius, point.y + radius);
    if (within(columns, rows)) {
      for (let column = columns![0]; column <= columns![1]; column++) {
        for (let row = rows![0]; row <= rows![1]; row++) {
          for (const index of cells.get(key(column, row)) ?? []) take(index);
        }
      }
      for (const index of wide) take(index);
      found.sort((a, b) => a - b);
    } else {
      for (const index of boxed) take(index);
    }
    return found;
  };
}

/** A label whose charge sign `atomLabelLayout` may move (a bare "N+", "O-"): charged, with no group anchor. */
function movableChargeSignLabel(plan: Pick<AtomLabelPlan, "label" | "labelAnchor">): boolean {
  return !plan.labelAnchor && splitAtomLabelCharge(plan.label).charge !== undefined;
}

/** How far from its label's anchor a sign reads other labels' ink: only ink that near can meet it. */
function neighbourLabelReach(drawingStyle: NativeDrawingStyle): number {
  return drawingStyle.atomLabelFontSizePx * 2.5;
}

/**
 * How far from a sign's label anchor the labels it reads are anchored (3 em of its font). A sign's places lie
 * within about an em and a half of its anchor, and an ordinary label's ink within about an em and a half of
 * its own, so only a long group label anchored farther off could still have reached one.
 */
function neighbourLabelReadRadius(drawingStyle: NativeDrawingStyle): number {
  return drawingStyle.atomLabelFontSizePx * 3;
}

/** A label as `atomLabelLayoutsClearOfNeighbourLabels` reads it. */
export interface AtomLabelNeighbourEntry {
  /** Where the layout's origin is drawn. */
  anchor: LayoutPoint;
  label: string;
  drawingStyle: NativeDrawingStyle;
  /** Its group anchor (`AtomLabelPlan.labelAnchor`); a label with one keeps its layout. */
  labelAnchor?: AtomLabelAnchor;
  /** The bonds at its atom (`atomLabelBondDirections`); left out, the label keeps its layout. */
  bondDirections?: readonly AtomLabelBondDirection[];
  /** Its layout from `atomLabelLayout` with these `bondDirections`, its sign placed clear of them. */
  layout: AtomLabelLayout;
}

/**
 * The labels' layouts with each bare charged element's sign ("N+", "O-") kept clear of the other labels'
 * ink as well as of its bonds (`atomLabelLayout`): a nitro group's N+ sign never sits against its O-.
 * Labels are taken in order, each against the others as already placed, so a sign never moves into one
 * placed before it. A sign reads the ink within its reach (2.5 em of its own font) of the labels anchored
 * within 3 em of its own anchor. Labels with no `bondDirections`, or with a group anchor,
 * keep their layouts; a layout that does not change is returned as the same object.
 *
 * Each label's ink is measured once (again only after its sign moves), and only labels anchored near a
 * sign are looked at; a sign already clear of the ink it reads keeps its place without being laid out again.
 */
export function atomLabelLayoutsClearOfNeighbourLabels(labels: readonly AtomLabelNeighbourEntry[]): AtomLabelLayout[] {
  const layouts = labels.map((entry) => entry.layout);
  const signs = labels.flatMap((entry, index) =>
    entry.bondDirections && !entry.labelAnchor && splitAtomLabelCharge(entry.label).charge !== undefined ? [index] : []);
  if (!signs.length) return layouts;
  const inks: (LayoutBounds[] | undefined)[] = [];
  const inkOf = (index: number) => inks[index] ??=
    atomLabelRunInkBoxes(layouts[index]!.runs, labels[index]!.drawingStyle) ?? [layouts[index]!.bounds];
  // Many labels: by their anchors' x, so a sign looks only at those within its read radius across. (A label
  // anchored nowhere finite is never near a sign.) A few: each sign looks at them all.
  const everyLabel = labels.length > 16 ? undefined : labels.map((_, index) => index);
  const byX = everyLabel ? [] : labels.flatMap((entry, index) =>
    Number.isFinite(entry.anchor.x) && Number.isFinite(entry.anchor.y) ? [index] : [])
    .sort((a, b) => labels[a]!.anchor.x - labels[b]!.anchor.x);
  const nearby = (index: number, radius: number): number[] => {
    if (everyLabel) return everyLabel;
    const { x } = labels[index]!.anchor;
    let low = 0;
    let high = byX.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (labels[byX[middle]!]!.anchor.x < x - radius) low = middle + 1;
      else high = middle;
    }
    const found: number[] = [];
    for (let position = low; position < byX.length && labels[byX[position]!]!.anchor.x <= x + radius; position++) {
      found.push(byX[position]!);
    }
    return found;
  };
  // A box around each label's ink worked out from its runs alone, no glyph read: what a sign is first
  // tested against, so a label's ink is measured only where it could come near a sign.
  const envelopes: (LayoutBounds | undefined)[] = [];
  const envelopeOf = (index: number) => envelopes[index] ??= atomLabelInkEnvelope(layouts[index]!, labels[index]!.drawingStyle);
  for (const index of signs) {
    const entry = labels[index]!;
    const reach = neighbourLabelReach(entry.drawingStyle);
    const readRadius = neighbourLabelReadRadius(entry.drawingStyle);
    const read: number[] = [];
    for (const otherIndex of nearby(index, readRadius)) {
      const other = labels[otherIndex]!.anchor;
      const dx = other.x - entry.anchor.x;
      const dy = other.y - entry.anchor.y;
      if (otherIndex !== index && dx * dx + dy * dy < readRadius * readRadius) read.push(otherIndex);
    }
    if (!read.length) continue;
    const gap = entry.drawingStyle.atomLabelFontSizePx * 0.06;
    // Where no label read comes near even a box holding the sign's ink, nothing can move it.
    const envelopeNear = (otherIndex: number, box: LayoutBounds) => {
      const other = labels[otherIndex]!;
      return layoutBoundsGap(box, envelopeOf(otherIndex), other.anchor.x - entry.anchor.x, other.anchor.y - entry.anchor.y) < gap;
    };
    const signEnvelope = isPatrickHandFont(entry.drawingStyle.atomLabelFontFamily)
      ? undefined
      : atomLabelRunInkEnvelope(layouts[index]!.runs.at(-1)!, entry.drawingStyle);
    if (signEnvelope && !read.some((otherIndex) => envelopeNear(otherIndex, signEnvelope))) continue;
    // The layout's sign was placed clear of the bonds; where it is also clear of the ink read here, laying
    // the label out again would place it there too. (Ink this module does not know is one box: lay it out.)
    const ink = inkOf(index);
    const sign = ink.length === layouts[index]!.runs.length ? ink[ink.length - 1] : undefined;
    // The other label's ink within reach, relative to this label's origin.
    const inkRead = (otherIndex: number): LayoutBounds[] => {
      const other = labels[otherIndex]!;
      const dx = other.anchor.x - entry.anchor.x;
      const dy = other.anchor.y - entry.anchor.y;
      const within: LayoutBounds[] = [];
      for (const box of inkOf(otherIndex)) {
        const moved = { x: box.x + dx, y: box.y + dy, width: box.width, height: box.height };
        const across = Math.max(0, moved.x, -(moved.x + moved.width));
        const down = Math.max(0, moved.y, -(moved.y + moved.height));
        if (across * across + down * down < reach * reach) within.push(moved);
      }
      return within;
    };
    let blocked = !sign;
    for (let position = 0; !blocked && position < read.length; position++) {
      const otherIndex = read[position]!;
      if (!envelopeNear(otherIndex, sign!)) continue;
      for (const box of inkRead(otherIndex)) {
        if (layoutBoundsDistance(sign!, box) < gap) blocked = true;
      }
    }
    if (!blocked) continue;
    const neighbourInk = read.flatMap(inkRead);
    if (!neighbourInk.length) continue;
    const layout = atomLabelLayout(entry.label, entry.drawingStyle, undefined, entry.bondDirections, neighbourInk);
    // Only the sign can move; keep the same layout object where it stays put.
    const before = layouts[index]!.runs.at(-1);
    const after = layout.runs.at(-1);
    if (before && after && (before.x !== after.x || before.y !== after.y || before.textAnchor !== after.textAnchor)) {
      layouts[index] = layout;
      inks[index] = undefined;
      envelopes[index] = undefined;
    }
  }
  return layouts;
}

/**
 * A box, relative to the label's origin, that holds all of its drawn ink (`atomLabelRunInkBoxes`), worked out
 * from its layout's box and runs without reading a glyph: each run as if every character advanced 1.2 em of
 * its size (no known glyph, bold and slanted, advances more), 0.3 em more each side for overhang and an
 * italic's lean, and a full em above and below its baseline position. Handwriting is measured: its ink is not
 * bounded this way.
 */
function atomLabelInkEnvelope(layout: AtomLabelLayout, drawingStyle: NativeDrawingStyle): LayoutBounds {
  if (isPatrickHandFont(drawingStyle.atomLabelFontFamily)) {
    return enclosingBounds([layout.bounds, ...(atomLabelRunInkBoxes(layout.runs, drawingStyle) ?? [])]);
  }
  let left = layout.bounds.x;
  let top = layout.bounds.y;
  let right = layout.bounds.x + layout.bounds.width;
  let bottom = layout.bounds.y + layout.bounds.height;
  for (const run of layout.runs) {
    const box = atomLabelRunInkEnvelope(run, drawingStyle);
    left = Math.min(left, box.x);
    right = Math.max(right, box.x + box.width);
    top = Math.min(top, box.y);
    bottom = Math.max(bottom, box.y + box.height);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** One run's share of `atomLabelInkEnvelope` (not for handwriting, whose ink is measured). */
function atomLabelRunInkEnvelope(run: AtomLabelLayoutRun, drawingStyle: NativeDrawingStyle): LayoutBounds {
  const size = atomLabelRunFontSize(run, drawingStyle) ?? drawingStyle.atomLabelFontSizePx;
  const width = run.text.length * size * 1.2;
  const leftEdge = run.x - (run.textAnchor === "middle" ? width / 2 : run.textAnchor === "end" ? width : 0);
  return { x: leftEdge - size * 0.3, y: run.y - size, width: width + size * 0.6, height: size * 2 };
}

/** The gap between box `a` and box `b` moved by `dx`, `dy` (`layoutBoundsDistance`, without the moved box). */
function layoutBoundsGap(a: LayoutBounds, b: LayoutBounds, dx: number, dy: number): number {
  const left = b.x + dx;
  const top = b.y + dy;
  return Math.hypot(
    Math.max(0, a.x - (left + b.width), left - (a.x + a.width)),
    Math.max(0, a.y - (top + b.height), top - (a.y + a.height))
  );
}

/** The gap between two boxes: zero where they touch or overlap. */
function layoutBoundsDistance(a: LayoutBounds, b: LayoutBounds): number {
  return Math.hypot(
    Math.max(0, a.x - (b.x + b.width), b.x - (a.x + a.width)),
    Math.max(0, a.y - (b.y + b.height), b.y - (a.y + a.height))
  );
}

/**
 * A terminal ammonium's sign drawn clear of its bond (`AtomLabelLayout.chargeBounds`) can sit outside its
 * atom's hit circle, and its fill is scaled about the label anchor by the depth cue (`depthCuedLabelScale`)
 * while selection reads the unscaled `bounds`. So `bounds` here also encloses the sign's run box as it is
 * drawn, scaled; `bodyBounds`, which the bond is clipped against, stays the body's alone. Every other plan,
 * and any drawn at scale 1, is returned as it was.
 */
function withDepthCuedChargeBounds(plan: AtomLabelPlan, depthWeightOf: (atomId: string) => number | undefined): AtomLabelPlan {
  const { bounds, chargeBounds } = plan.layout;
  if (!chargeBounds) return plan;
  const scale = depthCuedLabelScale(depthWeightOf(plan.atom.id));
  if (scale === 1) return plan;
  const x = Math.min(bounds.x, chargeBounds.x * scale);
  const y = Math.min(bounds.y, chargeBounds.y * scale);
  const right = Math.max(bounds.x + bounds.width, (chargeBounds.x + chargeBounds.width) * scale);
  const bottom = Math.max(bounds.y + bounds.height, (chargeBounds.y + chargeBounds.height) * scale);
  return { ...plan, layout: { ...plan.layout, bounds: { x, y, width: right - x, height: bottom - y } } };
}

/**
 * Per labelled atom, the depth weight its label is cued with: the average of its incident bonds' baked
 * weights, the same derivation the live Spin 3D overlay runs, so labels depth-cue in lock-step with the
 * bonds and flattening on release changes nothing visually.
 */
function moleculeLabelDepthWeights(object: MoleculeObject, atomIds: Iterable<string>): Map<string, number | undefined> {
  const incidentBondWeights = new Map<string, (number | undefined)[]>();
  for (const bond of object.bonds) {
    for (const atomId of [bond.fromAtomId, bond.toAtomId]) {
      const list = incidentBondWeights.get(atomId) ?? [];
      list.push(bond.display?.depthWeight);
      incidentBondWeights.set(atomId, list);
    }
  }
  return new Map<string, number | undefined>(
    [...atomIds].map((atomId) => [atomId, averageDefinedDepthWeights(incidentBondWeights.get(atomId) ?? [])])
  );
}

/** A drawn charge sign that lies outside its atom's hit circle, as an atom hit box in the molecule's own (unrotated) page coordinates. */
export interface NativeAtomLabelChargeHitBox {
  atomId: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The box a label's drawn charge sign is hit by: its run box (`AtomLabelLayout.chargeHitBounds`, whichever
 * layout drew it) scaled about the label anchor by the depth cue, as the fill is drawn. Undefined for a label
 * with no charge run, and for one whose sign lies wholly inside its atom's hit circle, which stays its target.
 */
function atomLabelChargeHitBox(plan: AtomLabelPlan, depthWeight: number | undefined): NativeAtomLabelChargeHitBox | undefined {
  const box = plan.layout.chargeHitBounds;
  if (!box) return undefined;
  const scale = depthCuedLabelScale(depthWeight);
  const hit = {
    atomId: plan.atom.id,
    x: plan.anchor.x + box.x * scale,
    y: plan.anchor.y + box.y * scale,
    width: box.width * scale,
    height: box.height * scale
  };
  // A sign wholly inside the atom's own hit circle is already picked by it; no target of its own.
  const corners = [[hit.x, hit.y], [hit.x + hit.width, hit.y], [hit.x, hit.y + hit.height], [hit.x + hit.width, hit.y + hit.height]];
  return corners.every(([x, y]) => Math.hypot(x! - plan.atom.x, y! - plan.atom.y) <= nativeAtomHitRadiusPx) ? undefined : hit;
}

function atomLabelChargeHitBoxes(
  object: MoleculeObject,
  plans: readonly AtomLabelPlan[],
  depthWeights?: ReadonlyMap<string, number | undefined>
): readonly NativeAtomLabelChargeHitBox[] {
  const moved = plans.filter((plan) => plan.layout.chargeHitBounds);
  if (moved.length === 0) return [];
  const weights = depthWeights ?? moleculeLabelDepthWeights(object, moved.map((plan) => plan.atom.id));
  return moved.flatMap((plan) => {
    const box = atomLabelChargeHitBox(plan, weights.get(plan.atom.id));
    return box ? [box] : [];
  });
}

// Molecule objects are immutable, so a pointer move reads the boxes the canvas render computed.
const atomLabelChargeHitBoxCache = new WeakMap<MoleculeObject, readonly NativeAtomLabelChargeHitBox[]>();

/**
 * Every charge sign in the molecule drawn outside its atom's hit circle (the "+" of an ammonium label, typed,
 * imported or pasted, at either end of its bond), as the atom hit boxes the canvas draws for it (`native-atom-hit-target` rects): the editor's coordinate lookup uses the same boxes,
 * so a click on the visible sign picks its atom with or without a hit-target hint. Empty for a molecule with
 * no such label. Cached per molecule object. The boxes are measured in `object`'s own label font, so pass the
 * molecule as it is painted: while the canvas draws a handwriting label in its sans fallback, that copy.
 */
export function nativeAtomLabelChargeHitBoxes(object: MoleculeObject): readonly NativeAtomLabelChargeHitBox[] {
  let boxes = atomLabelChargeHitBoxCache.get(object);
  if (!boxes) {
    boxes = atomLabelChargeHitBoxes(object, planMoleculeAtomLabels(object));
    atomLabelChargeHitBoxCache.set(object, boxes);
  }
  return boxes;
}

interface TerminalAmmoniumGraph {
  readonly atomById: ReadonlyMap<string, MoleculeAtom>;
  readonly bondsByAtom: ReadonlyMap<string, readonly CoreMoleculeBond[]>;
  readonly ringSideByBondId: ReadonlyMap<string, DoubleBondSide>;
}

/** The lookups `terminalAmmoniumBondStrokes` needs, for one molecule: built once per layout. */
function terminalAmmoniumGraph(object: MoleculeObject): TerminalAmmoniumGraph {
  const bondsByAtom = new Map<string, CoreMoleculeBond[]>();
  for (const bond of object.bonds) {
    for (const atomId of [bond.fromAtomId, bond.toAtomId]) {
      const incident = bondsByAtom.get(atomId);
      if (incident) incident.push(bond);
      else bondsByAtom.set(atomId, [bond]);
    }
  }
  return {
    atomById: new Map(object.atoms.map((candidate) => [candidate.id, candidate])),
    bondsByAtom,
    ringSideByBondId: ringInteriorBondSides(object)
  };
}

/**
 * The strokes a terminal ammonium's one heavy bond draws, relative to the atom (`AtomLabelAnchor.
 * chargeClearOfBond.strokes`): the renderer's own lines (`bondLineSegments`, unclipped, which encloses
 * every clipped stroke the label leaves), at the renderer's resolved per-bond style
 * (`nativeMoleculeBondDrawingStyle`): each line at its own width, a bold band between its own edge
 * offsets (`boldBondEdgeOffsets`), and a wedge, hashed or wavy bond at its full bold width, or the wedge's own
 * width where that is wider and it widens toward this atom. `graph` is the molecule's lookups, built once.
 */
function terminalAmmoniumBondStrokes(
  object: MoleculeObject,
  atom: MoleculeAtom,
  drawingStyle: NativeDrawingStyle,
  graph: TerminalAmmoniumGraph
): NonNullable<NonNullable<AtomLabelAnchor["chargeClearOfBond"]>["strokes"]> | undefined {
  const { atomById: atoms } = graph;
  const heavy = (graph.bondsByAtom.get(atom.id) ?? []).filter((bond) => {
    const otherId = bond.fromAtomId === atom.id ? bond.toAtomId : bond.toAtomId === atom.id ? bond.fromAtomId : undefined;
    const other = otherId ? atoms.get(otherId) : undefined;
    return other !== undefined && nativeElementFromAtomLabel(other.element) !== "H";
  });
  if (heavy.length !== 1) return undefined;
  const bond = heavy[0]!;
  const from = atoms.get(bond.fromAtomId);
  const to = atoms.get(bond.toAtomId);
  if (!from || !to) return undefined;
  const style = nativeMoleculeBondDrawingStyle(object, bond.id, drawingStyle);
  return bondLineSegments(from, to, object, bond, style, undefined, undefined, undefined, undefined, graph.ringSideByBondId.get(bond.id))
    .flatMap((line) => {
      const length = Math.hypot(line.x2 - line.x1, line.y2 - line.y1);
      if (length === 0) return [];
      const normal = { x: -(line.y2 - line.y1) / length, y: (line.x2 - line.x1) / length };
      // A wedge or hashed wedge widens toward its `toAtom`: there, its wide end is what the sign must clear.
      const { low, high } = bondLineInkOffsets(line, object, bond, style, to.id === atom.id);
      const shift = (low + high) / 2;
      return [{
        x1: line.x1 + normal.x * shift - atom.x,
        y1: line.y1 + normal.y * shift - atom.y,
        x2: line.x2 + normal.x * shift - atom.x,
        y2: line.y2 + normal.y * shift - atom.y,
        halfWidth: (high - low) / 2
      }];
    });
}

const sansSerifLabelFamilies: ReadonlySet<string> = new Set(["arial", "helvetica", "sans-serif"]);
const monospaceLabelFamilies: ReadonlySet<string> = new Set(["courier", "courier new", "monospace"]);
/** Courier's advance, in em, for every character; Courier New and the generic monospace stacks agree. */
const monospaceAdvanceEm = 0.6;
/** Horizontal shear of a (possibly synthetic) italic, as run-over-rise. */
const italicShear = 0.25;

/** `atomLabelFontClass` by family string: labels ask for it once per run, and a molecule uses few families. */
const atomLabelFontClassCache = new Map<string, "sans-serif" | "monospace" | "unknown">();

/** How a label font's glyph extents are known: Helvetica/Arial metrics, Courier metrics, or not at all. */
function atomLabelFontClass(fontFamily: string): "sans-serif" | "monospace" | "unknown" {
  let fontClass = atomLabelFontClassCache.get(fontFamily);
  if (fontClass === undefined) {
    if (atomLabelFontClassCache.size >= 256) atomLabelFontClassCache.clear();
    fontClass = uncachedAtomLabelFontClass(fontFamily);
    atomLabelFontClassCache.set(fontFamily, fontClass);
  }
  return fontClass;
}

function uncachedAtomLabelFontClass(fontFamily: string): "sans-serif" | "monospace" | "unknown" {
  const families = fontFamily.split(",").map(family => family.trim().replace(/^["']|["']$/g, "").toLowerCase());
  if (families.every(family => sansSerifLabelFamilies.has(family))) return "sans-serif";
  // A bare generic monospace renders as Consolas on Windows, whose ink was never checked: only a
  // stack that names Courier first is known.
  if (families[0] !== "monospace" && families.every(family => monospaceLabelFamilies.has(family))) return "monospace";
  return "unknown";
}

/** Per character, whether its metrics are known and its extent (`atomLabelCharacterExtent`), worked out once. */
interface AtomLabelCharacterMetrics {
  covered: boolean;
  extent: { readonly ascent: number; readonly descent: number };
  /** Its sans-serif advance in em as `atomLabelRunAdvance` sums it (`sansSerifAdvanceEm`, else 0.62). */
  advanceEm: number;
}

const atomLabelCharacterMetricsCache = new Map<string, AtomLabelCharacterMetrics>();

function atomLabelCharacterMetrics(character: string): AtomLabelCharacterMetrics {
  let metrics = atomLabelCharacterMetricsCache.get(character);
  if (!metrics) {
    if (atomLabelCharacterMetricsCache.size >= 1024) atomLabelCharacterMetricsCache.clear();
    metrics = {
      covered: character in sansSerifAdvanceEm || /^[()[\]{},;_/|.:'"*=<>!?#~^`\u2212]$/.test(character),
      extent: Object.freeze(uncachedAtomLabelCharacterExtent(character)),
      advanceEm: sansSerifAdvanceEm[character] ?? 0.62
    };
    atomLabelCharacterMetricsCache.set(character, metrics);
  }
  return metrics;
}

/** A character's ink above and below its baseline, in em (below positive), enclosing the Helvetica
 * and Courier core-14 AFM boxes, regular and bold. Signs sit mid-em, so a minus has no cap-height
 * box above a negatively charged O; parentheses, brackets, braces, commas and Q descend; a character
 * outside the table is given the room of an accented capital with a descender. */
function atomLabelCharacterExtent(character: string): { readonly ascent: number; readonly descent: number } {
  return atomLabelCharacterMetrics(character).extent;
}

function uncachedAtomLabelCharacterExtent(character: string): { ascent: number; descent: number } {
  if (/[gjpqy]/.test(character)) return { ascent: 0.75, descent: 0.23 };
  if (character === "Q") return { ascent: 0.75, descent: 0.15 };
  if (/[()[\]{}]/.test(character)) return { ascent: 0.75, descent: 0.22 };
  if (character === "," || character === ";") return { ascent: 0.75, descent: 0.17 };
  if (character === "_") return { ascent: 0.75, descent: 0.13 };
  if (character === "/") return { ascent: 0.75, descent: 0.08 };
  if (character === "|") return { ascent: 0.78, descent: 0.23 };
  if (character === "+") return { ascent: 0.62, descent: 0.03 };
  if (character === "-" || character === "\u2212") return { ascent: 0.36, descent: -0.19 };
  if (/^[A-Za-z0-9.:'"*=<>!?&%#@~^`]$/.test(character)) return { ascent: 0.75, descent: 0.03 };
  return { ascent: 0.95, descent: 0.3 };
}

/** Glyph extents at the renderer's run positions, without bond-clipping padding.
 * SVG/canvas text uses dy=0.35em, not a vertically centred em box. Keeping the
 * clipping envelope here used to report separated acid labels as overlapping.
 * The box must enclose the ink of whichever font draws the label. Helvetica/Arial
 * (the advances anchored label placement uses) get glyph-tight horizontal extents;
 * a monospace family is widened to Courier's advance from the run's text anchor; any other
 * family, or a label with a character this module has no metrics for, gets the padded renderer
 * bounds, whose extents are unknown to this module. */
export function atomLabelGlyphBounds(plan: AtomLabelPlan): LayoutBounds {
  return enclosingBounds(atomLabelInkBoxes(plan));
}

/** Each drawn run's ink box, relative to the label anchor, in run order: the boxes bonds are clipped
 * against and `atomLabelGlyphBounds` encloses. A label whose ink is unknown gets its padded layout box. */
export function atomLabelInkBoxes(plan: AtomLabelPlan): LayoutBounds[] {
  return atomLabelRunInkBoxes(plan.layout.runs, plan.drawingStyle, plan.fontFamily) ?? [{ ...plan.layout.bounds }];
}

/**
 * Each run's ink box, relative to the label anchor, at the renderer's run positions: the boxes
 * `atomLabelGlyphBounds` encloses, and what a bond is clipped against (`atomLabelBondEndClearance`), so a
 * bond leaving between an element and its subscript is clipped by what is drawn there. Undefined where
 * this module does not know the ink: a family other than Helvetica/Arial, Courier or Patrick Hand, or a
 * character outside its metrics.
 */
function atomLabelRunInkBoxes(
  runs: readonly AtomLabelLayoutRun[],
  drawingStyle: NativeDrawingStyle,
  fontFamily = drawingStyle.atomLabelFontFamily
): LayoutBounds[] | undefined {
  if (isPatrickHandFont(fontFamily)) return handwritingLabelRunInkBoxes(runs, drawingStyle);
  const fontClass = atomLabelFontClass(fontFamily);
  if (fontClass === "unknown") return undefined;
  // Each run's characters, read once: every one must be covered, and they set the run's vertical extent.
  const measured: AtomLabelRunMeasure[] = [];
  for (const run of runs) {
    const measure = measureAtomLabelRun(run);
    if (!measure) return undefined;
    measured.push(measure);
  }
  return runs.map((run, index) => atomLabelRunInkBox(run, measured[index]!, fontClass, drawingStyle));
}

/** `atomLabelRunInkBoxes` for one run on its own, without the lists. */
function atomLabelSingleRunInkBox(run: AtomLabelLayoutRun, drawingStyle: NativeDrawingStyle): LayoutBounds | undefined {
  const fontFamily = drawingStyle.atomLabelFontFamily;
  if (isPatrickHandFont(fontFamily)) return handwritingLabelRunInkBoxes([run], drawingStyle)[0];
  const fontClass = atomLabelFontClass(fontFamily);
  if (fontClass === "unknown") return undefined;
  const measure = measureAtomLabelRun(run);
  return measure && atomLabelRunInkBox(run, measure, fontClass, drawingStyle);
}

/** What a run's characters give its ink box: how many, their highest ascent and lowest descent, whether a
 * slash overhangs, and their summed sans-serif advance in em. */
interface AtomLabelRunMeasure { count: number; ascent: number; descent: number; slash: boolean; advanceEm: number }

/** A run's `AtomLabelRunMeasure`; undefined where a character's metrics are unknown. */
function measureAtomLabelRun(run: AtomLabelRun): AtomLabelRunMeasure | undefined {
  let count = 0;
  let ascent = Number.NEGATIVE_INFINITY;
  let descent = Number.NEGATIVE_INFINITY;
  let slash = false;
  let advanceEm = 0;
  for (const character of run.text) {
    const metrics = atomLabelCharacterMetrics(character);
    if (!metrics.covered) return undefined;
    count++;
    ascent = Math.max(ascent, metrics.extent.ascent);
    descent = Math.max(descent, metrics.extent.descent);
    advanceEm += metrics.advanceEm;
    if (character === "/") slash = true;
  }
  return { count, ascent, descent, slash, advanceEm };
}

/** One run's ink box in a sans-serif or monospace label, from its measure (`atomLabelRunInkBoxes`). */
function atomLabelRunInkBox(
  run: AtomLabelLayoutRun,
  { count, ascent, descent, slash, advanceEm }: AtomLabelRunMeasure,
  fontClass: "sans-serif" | "monospace",
  drawingStyle: NativeDrawingStyle
): LayoutBounds {
  const size = atomLabelRunFontSize(run, drawingStyle) ?? drawingStyle.atomLabelFontSizePx;
  // The advance `atomLabelRunAdvance` gives: handwriting metrics where the style's own family is handwriting.
  const width = fontClass === "monospace"
    ? count * monospaceAdvanceEm * size
    : isPatrickHandFont(drawingStyle.atomLabelFontFamily) ? atomLabelRunAdvance(run, drawingStyle) : sansSerifRunAdvancePx(advanceEm, size, drawingStyle);
  // Ink may overhang the advance a little (a slash, a bold Courier y), and a slanted
  // glyph leans right above its baseline and left below it.
  const overhang = size * (fontClass === "monospace" || slash ? 0.02 : 0);
  const lean = drawingStyle.atomLabelFontStyle === "italic" ? size * italicShear : 0;
  const leftEdge = run.x - (run.textAnchor === "middle" ? width / 2 : run.textAnchor === "end" ? width : 0);
  const left = leftEdge - overhang - lean * Math.max(0, descent);
  const right = leftEdge + width + overhang + lean * ascent;
  return {
    x: left,
    y: run.y + size * (0.35 - ascent),
    width: right - left,
    height: size * (ascent + descent)
  };
}

/** The smallest box enclosing every one of `boxes` (at least one). */
function enclosingBounds(boxes: readonly LayoutBounds[]): LayoutBounds {
  const x = Math.min(...boxes.map(box => box.x)), y = Math.min(...boxes.map(box => box.y));
  return { x, y, width: Math.max(...boxes.map(box => box.x + box.width)) - x,
    height: Math.max(...boxes.map(box => box.y + box.height)) - y };
}

/** Collision boxes follow the drawn glyphs; clipping/halos retain their own padding.
 *
 * `resolution` may come from another placement of the same atoms and bonds (a layout search
 * trying many placements resolves Kekulé orders once): only its atom lookup carries coordinates,
 * and that is rebuilt from `object`. `atomIds` limits the boxes to those atoms' labels. */
export function moleculeLayoutLabelBoxes(
  object: MoleculeObject,
  options: { resolution?: NativeBondOrderResolution; atomIds?: ReadonlySet<string> } = {}
): LayoutLabelBox[] {
  const indices = new Map(object.atoms.map((atom, i) => [atom.id, i]));
  const resolution = options.resolution
    ? { ...options.resolution, atomById: new Map(object.atoms.map(atom => [atom.id, atom])) }
    : undefined;
  return planMoleculeAtomLabels(object, resolution, options.atomIds).map(plan => {
    const bounds = atomLabelGlyphBounds(plan);
    return { atom: indices.get(plan.atom.id)!, x: plan.anchor.x + bounds.x,
      y: plan.anchor.y + bounds.y, width: bounds.width, height: bounds.height };
  });
}

/** Room left between an electron mark's frame and its atom's label box, in px. */
export const electronMarkLabelGapPx = 1;

/** An electron mark's stored page frame and angle, as `electronMarkCentreClearOfAtomLabel` reads it. */
export interface ElectronMarkLabelClearanceFrame { x: number; y: number; width: number; height: number; rotation?: number }

/**
 * Where an electron mark beside `atomId` must sit so its frame clears that atom's label box (the
 * collision box `moleculeLayoutLabelBoxes` gives, plus `gapPx`), as a page-frame centre; undefined
 * when the frame is already clear or the atom draws no label. The mark keeps its direction from the
 * atom and moves out along it just far enough, never farther than `maxDistance` from the atom; a
 * mark on its atom has no direction and goes upper right. The label box and atoms share the
 * molecule's unrotated frame, so the test runs there, with the mark's extents in that frame: a mark
 * turned relative to its molecule (its `rotation` less the molecule's) covers its rotated box, not
 * its stored width and height. `labelBoxes` lets a caller reuse boxes it already measured.
 */
export function electronMarkCentreClearOfAtomLabel(
  molecule: MoleculeObject,
  atomId: string,
  mark: ElectronMarkLabelClearanceFrame,
  maxDistance: number,
  options: { gapPx?: number; labelBoxes?: readonly LayoutLabelBox[] } = {}
): LayoutPoint | undefined {
  const atomIndex = molecule.atoms.findIndex(atom => atom.id === atomId);
  if (atomIndex < 0) return undefined;
  const label = (options.labelBoxes ?? moleculeLayoutLabelBoxes(molecule)).find(box => box.atom === atomIndex);
  if (!label) return undefined;
  const atom = molecule.atoms[atomIndex];
  const gap = options.gapPx ?? electronMarkLabelGapPx;
  const centre = inverseTransformPointForObject(molecule, { x: mark.x + mark.width / 2, y: mark.y + mark.height / 2 });
  const frame = rotatedFrameHalfExtents(mark.width, mark.height, degreesToRadians((mark.rotation ?? 0) - molecule.rotation));
  const edges = frameExclusionEdges(label, frame, gap);
  if (!strictlyInsideEdges(edges, centre)) return undefined;
  const direction = radialDirection(atom, centre, 1e-6);
  const reach = Math.min(radialEdgesExit(atom, direction, edges, 1e-9), maxDistance);
  if (!Number.isFinite(reach) || reach <= direction.length) return undefined;
  return transformPointForObject(molecule, { x: atom.x + direction.x * reach, y: atom.y + direction.y * reach });
}

/** Radius of the atom-problem badge's ring (`AtomProblemMarker`), in page px. */
export const atomProblemBadgeRadiusPx = 6;
/** How far the ring's stroke reaches past its radius, in screen px: half its 1.5 px width. The stroke
 * is non-scaling (`vector-effect: non-scaling-stroke` on `.native-atom-invalid-ring`), so in page px it
 * reaches 0.75 / zoom: 3 page px at the 25% minimum zoom, 0.1875 at 400%. */
export const atomProblemBadgeStrokeOverhangScreenPx = 0.75;
/** Room kept between the outer edge of the ring's stroke and the ink it must not cover, in page px.
 * With the stroke at 100% this is the historical 2 page px past the radius. */
export const atomProblemBadgeClearancePx = 1.25;
/** Lowest zoom the placement is computed for: the smallest document zoom (`documentZoom.ts`). */
const atomProblemBadgeMinimumZoom = 0.25;

/** How far from a badge's centre the ink it must not cover has to stay, in page px, at `zoom`
 * (screen px per page px): the ring's radius, its non-scaling stroke's overhang at that zoom, and the
 * clearance. A zoom that is not a positive number is read as 100%. */
export function atomProblemBadgeKeepOutPx(
  zoom = 1,
  options: { radius?: number; clearancePx?: number } = {}
): number {
  const scale = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  return (options.radius ?? atomProblemBadgeRadiusPx) + atomProblemBadgeStrokeOverhangScreenPx / scale +
    (options.clearancePx ?? atomProblemBadgeClearancePx);
}

/**
 * The zoom a canvas should place its badges for when the view is at `scale`. Zooming changes only the
 * stroke's page-px overhang, so the placement is computed for the next zoom down among 25%, 50% and
 * 100% (100% for anything above): a conservative clearance at every zoom between them, and one that
 * changes only when the view crosses one of those, so a memoized molecule view re-renders a handful of
 * times across the zoom range rather than on every pinch frame. Below 25% the scale is used as given.
 */
export function atomProblemBadgePlacementZoom(scale: number): number {
  if (!Number.isFinite(scale) || scale <= 0) return 1;
  if (scale >= 1) return 1;
  if (scale >= 0.5) return 0.5;
  if (scale >= atomProblemBadgeMinimumZoom) return atomProblemBadgeMinimumZoom;
  return scale;
}
/** The badge's distance from an unlabelled atom (the historical 9 px right, 9 px up). */
const atomProblemBadgeMinimumDistancePx = Math.hypot(9, 9);
/** The direction the badge prefers when every side is equally free: upper right, as it always sat. */
const atomProblemBadgePreferredRadians = -Math.PI / 4;

/**
 * An electron mark as the atom-problem badge keeps clear of it: its stored page frame, and, when
 * `markKind` is given, what its drawn ink depends on (`electronMarkInkRadius`), since some marks draw
 * past their frame (a radical 2+ puts its dot outside it).
 */
export type AtomProblemBadgeMark = ElectronMarkLabelClearanceFrame &
  Partial<Pick<ElectronMarkObject, "id" | "markKind" | "charge" | "chargeStyle" | "radical" | "style">>;

/** How far a mark's drawn ink reaches from its frame centre, or 0 for a bare frame. The renderer turns
 * a mark about that centre, so the reach holds at any angle. */
function atomProblemBadgeMarkInkRadius(mark: AtomProblemBadgeMark): number {
  if (!mark.markKind) return 0;
  const { rotation: _rotation, style, ...shape } = mark;
  return electronMarkInkRadius({ id: mark.id ?? "", ...shape, markKind: mark.markKind,
    ...(style ? { style } : {}) });
}

export interface AtomProblemBadgeOptions {
  /** The page's electron marks (charges, radical dots, lone pairs) as stored page frames. Any near
   * the atom is kept clear like the label: a charge drawn by a floating mark is still the atom's charge.
   * Each keeps its frame clear and, given its `markKind`, all of its drawn ink too. */
  marks?: readonly AtomProblemBadgeMark[];
  /** Boxes `moleculeLayoutLabelBoxes` already measured for this molecule. */
  labelBoxes?: readonly LayoutLabelBox[];
  radius?: number;
  /** Room past the outer edge of the ring's stroke, in page px (`atomProblemBadgeClearancePx`). */
  clearancePx?: number;
  /** The view's zoom, screen px per page px (1 = 100%); the ring's non-scaling stroke reaches
   * farther past its radius in page px the lower it is. Defaults to 100%. */
  zoom?: number;
}

function circleBoxDistance(centre: LayoutPoint, box: LayoutBounds): number {
  const dx = Math.max(box.x - centre.x, 0, centre.x - (box.x + box.width));
  const dy = Math.max(box.y - centre.y, 0, centre.y - (box.y + box.height));
  return Math.hypot(dx, dy);
}

/** Something the badge must keep clear of: a box, or a disc (a mark's ink) in the same frame. */
type AtomProblemBadgeObstacle = LayoutBounds | { cx: number; cy: number; r: number };

function badgeObstacleDistance(centre: LayoutPoint, obstacle: AtomProblemBadgeObstacle): number {
  return "r" in obstacle ? Math.max(0, Math.hypot(centre.x - obstacle.cx, centre.y - obstacle.cy) - obstacle.r)
    : circleBoxDistance(centre, obstacle);
}

/** How far the farthest point of an obstacle lies from `point`. */
function badgeObstacleFarthest(point: LayoutPoint, obstacle: AtomProblemBadgeObstacle): number {
  if ("r" in obstacle) return Math.hypot(obstacle.cx - point.x, obstacle.cy - point.y) + obstacle.r;
  return Math.max(
    Math.hypot(obstacle.x - point.x, obstacle.y - point.y), Math.hypot(obstacle.x + obstacle.width - point.x, obstacle.y - point.y),
    Math.hypot(obstacle.x - point.x, obstacle.y + obstacle.height - point.y),
    Math.hypot(obstacle.x + obstacle.width - point.x, obstacle.y + obstacle.height - point.y));
}

/**
 * Where an atom's problem badge (the red "!" ring) is centred, in the molecule's unrotated frame (the
 * frame `atom.x`/`atom.y` use); undefined for an atom the molecule does not have. The badge never
 * covers the atom's label — its full glyph box from `moleculeLayoutLabelBoxes`, so a superscript
 * charge, an isotope prefix, a hydrogen count and its subscript are all inside — nor an electron
 * mark (`options.marks`) beside the atom, such as the floating ⊕ on a carbocation or a radical dot —
 * its frame and, for a mark that says its kind, all its drawn ink, which can reach past the frame.
 * Among the sides that clear those, it takes one free of bonds and of other atoms' labels where there
 * is one, then the nearest, then the one closest to upper right, so an unlabelled atom with room
 * there keeps the badge where it always sat. Everything is kept `atomProblemBadgeKeepOutPx(options.zoom)`
 * from the centre, so the ring's stroke, which does not scale with the view, clears it at that zoom.
 * The badge is canvas chrome: no export draws it.
 */
export function atomProblemBadgeCentre(
  molecule: MoleculeObject,
  atomId: string,
  options: AtomProblemBadgeOptions = {}
): LayoutPoint | undefined {
  const atomIndex = molecule.atoms.findIndex(atom => atom.id === atomId);
  if (atomIndex < 0) return undefined;
  const atom = molecule.atoms[atomIndex];
  const keepOut = atomProblemBadgeKeepOutPx(options.zoom, options);
  const labelBoxes = options.labelBoxes ?? moleculeLayoutLabelBoxes(molecule);
  const ownLabel = labelBoxes.find(box => box.atom === atomIndex);
  // Hard obstacles: the atom's own label (or, unlabelled, its vertex) and the marks near it.
  const reach = keepOut * 2 + atomProblemBadgeMinimumDistancePx +
    (ownLabel ? Math.max(Math.abs(ownLabel.x - atom.x), Math.abs(ownLabel.x + ownLabel.width - atom.x),
      Math.abs(ownLabel.y - atom.y), Math.abs(ownLabel.y + ownLabel.height - atom.y)) : 0);
  const hard: AtomProblemBadgeObstacle[] = [ownLabel ?? { x: atom.x, y: atom.y, width: 0, height: 0 }];
  for (const mark of options.marks ?? []) {
    const centre = inverseTransformPointForObject(molecule, { x: mark.x + mark.width / 2, y: mark.y + mark.height / 2 });
    const { halfWidth, halfHeight } = rotatedFrameHalfExtents(mark.width, mark.height,
      degreesToRadians((mark.rotation ?? 0) - molecule.rotation));
    const box = { x: centre.x - halfWidth, y: centre.y - halfHeight, width: halfWidth * 2, height: halfHeight * 2 };
    // The frame, and the disc the mark's ink reaches: whichever is larger in a direction decides there.
    const inkRadius = atomProblemBadgeMarkInkRadius(mark);
    const ink = inkRadius > 0 ? { cx: centre.x, cy: centre.y, r: inkRadius } : undefined;
    if (circleBoxDistance(atom, box) <= reach || (ink && badgeObstacleDistance(atom, ink) <= reach)) {
      hard.push(box);
      if (ink) hard.push(ink);
    }
  }
  const farthest = Math.max(...hard.map(obstacle => badgeObstacleFarthest(atom, obstacle)));
  const maximumDistance = Math.max(atomProblemBadgeMinimumDistancePx, farthest + keepOut) + 1;
  // Soft obstacles: bonds and other atoms' labels; covering one is allowed only where every side does.
  const atomById = new Map(molecule.atoms.map(candidate => [candidate.id, candidate]));
  const segments = molecule.bonds.flatMap(bond => {
    const from = atomById.get(bond.fromAtomId), to = atomById.get(bond.toAtomId);
    return from && to ? [[from, to] as const] : [];
  });
  const otherLabels = labelBoxes.filter(box => box.atom !== atomIndex);
  const directions = 24;
  let best: { centre: LayoutPoint; score: number } | undefined;
  for (let index = 0; index < directions; index += 1) {
    const angle = atomProblemBadgePreferredRadians + (index * 2 * Math.PI) / directions;
    const ux = Math.cos(angle), uy = Math.sin(angle);
    let distanceAlong = atomProblemBadgeMinimumDistancePx;
    let centre = { x: atom.x + ux * distanceAlong, y: atom.y + uy * distanceAlong };
    while (distanceAlong < maximumDistance && hard.some(obstacle => badgeObstacleDistance(centre, obstacle) < keepOut)) {
      distanceAlong += 0.25;
      centre = { x: atom.x + ux * distanceAlong, y: atom.y + uy * distanceAlong };
    }
    if (hard.some(obstacle => badgeObstacleDistance(centre, obstacle) < keepOut)) continue;
    const covered = segments.filter(([from, to]) => distanceToSegment(centre, from, to) < keepOut).length +
      otherLabels.filter(box => circleBoxDistance(centre, box) < keepOut).length;
    const turn = Math.abs(Math.atan2(Math.sin(angle - atomProblemBadgePreferredRadians), Math.cos(angle - atomProblemBadgePreferredRadians)));
    const score = covered * 1000 + distanceAlong + turn * 4;
    if (!best || score < best.score - 1e-9) best = { centre, score };
  }
  return best?.centre ?? { x: atom.x + 9, y: atom.y - 9 };
}

/** Selection frames are unrotated page coordinates, like the atoms. An atom label can reach past the
 * stored atom frame (a CO2Et at a chain's end, #766), in every font, so the frame holds each label box
 * (`AtomLabelLayout.bounds`, charge, isotope and hydrogen runs included) of the atoms in `atomIds` (every
 * atom when omitted). A frame whose labels fit inside it is returned as it is. Rotation pivots and resize
 * centres stay the atoms' and the stored frame's. */
export function moleculeSelectionBounds(
  object: MoleculeObject,
  frame: LayoutBounds = object,
  atomIds?: ReadonlySet<string>
): LayoutBounds {
  const labels = planMoleculeAtomLabels(object).filter(plan => !atomIds || atomIds.has(plan.atom.id)).map(plan => ({
    x: plan.anchor.x + plan.layout.bounds.x, y: plan.anchor.y + plan.layout.bounds.y,
    width: plan.layout.bounds.width, height: plan.layout.bounds.height
  }));
  if (labels.every(box => box.x >= frame.x && box.y >= frame.y && box.x + box.width <= frame.x + frame.width &&
    box.y + box.height <= frame.y + frame.height)) return frame;
  return unionLayoutBounds([frame, ...labels])!;
}

/** Page-axis bounds of a caption's stored frame, using the same pivot as text SVG rendering. */
export function textVisualBoundsForArrangement(object: TextObject): LayoutBounds {
  return objectFrameBoundsForPageFit(object);
}

/** Frame width allowed by the page while keeping the rotated alignment anchor fixed. The height
 * is never limited: a box keeps its lowest drawn line even past the page bottom
 * (docs/plans/textbox-behavior.md H2). An edge along the writing direction (left or right, at a
 * small rotation) caps the width with the box's content height, so a rotated frame stays on the
 * page there. An edge the height faces (the bottom) caps it with the minimum height, as before:
 * the box crosses that edge only by its height, and its width never collapses there. */
export function textAutoSizePageLimits(
  object: TextObject, page: { width: number; height: number }, minimumHeight: number,
  contentHeight = minimumHeight
): { maxWidth: number } {
  const { x, alignment } = planTextObjectPlacement(object);
  // The aligned point on the top edge stays fixed with the baseline. The frame extends
  // to either side of it along the rotated writing direction and down along the rotated normal.
  const top = transformPointForObject(object, { x, y: object.y });
  const radians = degreesToRadians(object.rotation);
  const cos = Math.cos(radians), sin = Math.sin(radians);
  const edges = [
    { room: top.x, along: -cos, down: sin },
    { room: page.width - top.x, along: cos, down: -sin },
    { room: top.y, along: -sin, down: -cos },
    { room: page.height - top.y, along: sin, down: cos }
  ].map(({ room, along, down }) => ({
    room,
    width: Math.max(-along * alignment, along * (1 - alignment)),
    height: Math.max(0, down)
  }));
  const limit = (room: number, direction: number) => direction > 1e-12 ? room / direction : Infinity;
  // Round inward to the stored frame's hundredth-of-a-pixel precision.
  const inward = (size: number) => Math.floor((size + 1e-9) * 100) / 100;
  return {
    maxWidth: inward(Math.min(...edges.map(edge =>
      limit(edge.room - (edge.width >= edge.height ? contentHeight : minimumHeight) * edge.height, edge.width))))
  };
}

/** Exact rotated frame, without a circumscribed-circle overestimate near page edges. A charge
 * glyph is always drawn upright (`chargeMarkFragment`), so a charge mark is measured by its
 * unturned frame, which also holds its drawn ink (`electronMarkInkBounds`): a radical ion's dot
 * beside a 2+ or 3− is drawn past the frame. */
export function objectFrameBoundsForPageFit(object: DocumentObject): LayoutBounds {
  if (object.type !== "electron-mark" || object.markKind !== "charge") return rotatedObjectFrameBounds(object);
  const frame = { x: object.x, y: object.y, width: object.width, height: object.height };
  const ink = electronMarkInkBounds(object);
  // A mark whose ink fits its frame keeps the upright frame box exactly, bit for bit.
  if (ink.x >= frame.x && ink.y >= frame.y && ink.x + ink.width <= frame.x + frame.width &&
    ink.y + ink.height <= frame.y + frame.height) return frame;
  return unionLayoutBounds([frame, ink]) ?? frame;
}

function rotatedObjectFrameBounds(object: DocumentObject): LayoutBounds {
  const corners = [
    { x: object.x, y: object.y },
    { x: object.x + object.width, y: object.y },
    { x: object.x + object.width, y: object.y + object.height },
    { x: object.x, y: object.y + object.height }
  ].map(point => transformPointForObject(object, point));
  const x = Math.min(...corners.map(point => point.x));
  const y = Math.min(...corners.map(point => point.y));
  return { x, y,
    width: Math.max(...corners.map(point => point.x)) - x,
    height: Math.max(...corners.map(point => point.y)) - y };
}

/** Page-fit bounds include text that SVG paints beyond a constrained stored box. SVG text uses
 * explicit lines, anchors and the stored frame's rotation pivot; it does not clip to that frame.
 * Keep arrangement's frame contract above unchanged. Use the same deterministic font advances
 * and script metrics as sizing/rendering, rather than measuring host fonts or changing the text.
 */
export function textVisualBoundsForPageFit(object: TextObject): LayoutBounds {
  const frame = textContentFrame(object);
  const left = frame.x, right = frame.x + frame.width, top = frame.y, bottom = frame.y + frame.height;
  const corners = [{ x: left, y: top }, { x: right, y: top }, { x: left, y: bottom }, { x: right, y: bottom }]
    .map(point => transformPointForObject(object, point));
  const x = Math.min(...corners.map(point => point.x)), y = Math.min(...corners.map(point => point.y));
  return { x, y, width: Math.max(...corners.map(point => point.x)) - x, height: Math.max(...corners.map(point => point.y)) - y };
}

/** Unrotated bounds of the stored caption and its visible lines, in page units. */
export function textContentFrame(object: TextObject): LayoutBounds {
  const style = nativeTextStyleFromObjectStyle(object.style);
  const lines = textObjectSpanLines(object);
  const anchor = style.textAlign === "center" ? object.x + object.width / 2
    : style.textAlign === "right" ? object.x + object.width : object.x;
  let left = object.x, right = object.x + object.width;
  let top = object.y, bottom = object.y + object.height;
  const advance = style.fontSizePx * style.lineHeight + style.paragraphSpacingPx;
  const wrappedMetrics = textObjectWrapsAtWidth(object) ? nativeTextObjectLineMetrics(object) : undefined;
  lines.forEach((line, index) => {
    const width = measureNativeTextSpanLineWidth(line, style);
    const x = style.textAlign === "center" ? anchor - width / 2
      : style.textAlign === "right" ? anchor - width : anchor;
    left = Math.min(left, x); right = Math.max(right, x + width);
    for (const span of line) {
      if (!span.text) continue;
      const { fontSizePx: size, offsetPx: shift } = nativeTextRenderedSpanFont(span, style.fontSizePx);
      const baseline = object.y + (wrappedMetrics?.lines[index]?.baseline ?? style.fontSizePx + index * advance) + shift;
      top = Math.min(top, baseline - size);
      bottom = Math.max(bottom, baseline + size * nativeTextMetrics.descentEm);
    }
  });
  return { x: left, y: top, width: right - left, height: bottom - top };
}



/** Centre the visible ring system rather than a tall substituent or a long atom label.
 * Acyclic structures use their atom frame; clearance still measures every visible part. */
export function moleculeAnchorForArrangement(object:MoleculeObject):LayoutPoint {
  const ringIds=new Set(moleculeFillRingCycles(object).flatMap(cycle=>[...cycle.atomIds]));
  const atoms=object.atoms.filter(atom=>ringIds.has(atom.id));
  const point=atoms.length ? {x:atoms.reduce((sum,atom)=>sum+atom.x,0)/atoms.length,
    y:atoms.reduce((sum,atom)=>sum+atom.y,0)/atoms.length} :
    {x:object.x+object.width/2,y:object.y+object.height/2};
  return transformPointForObject(object,point);
}

/** Visible labels can extend beyond a molecule's stored atom frame (notably long nicknames). */
export function moleculeVisualBoundsForArrangement(object: MoleculeObject): LayoutBounds {
  const bounds = [object, ...planMoleculeAtomLabels(object).map((plan) => ({
    x: plan.anchor.x + plan.layout.bounds.x,
    y: plan.anchor.y + plan.layout.bounds.y,
    width: plan.layout.bounds.width,
    height: plan.layout.bounds.height
  }))];
  const points=bounds.flatMap(b=>[{x:b.x,y:b.y},{x:b.x+b.width,y:b.y},{x:b.x+b.width,y:b.y+b.height},{x:b.x,y:b.y+b.height}])
    .map(point=>transformPointForObject(object,point));
  const x = Math.min(...points.map(p=>p.x));
  const y = Math.min(...points.map(p=>p.y));
  return {
    x, y,
    width: Math.max(...points.map(p=>p.x)) - x,
    height: Math.max(...points.map(p=>p.y)) - y
  };
}

/**
 * Page-axis bounds of what a molecule draws (#766): each atom label's box, its charge, isotope and hydrogen runs
 * included, and its bonds' and wedges' ink at their stroke width. Plans the labels once and builds no outline.
 * Null when the molecule is not a native graph or draws nothing.
 */
export function moleculeDrawnBounds(object: MoleculeObject): LayoutBounds | null {
  if (!isNativeMoleculeGraph(object)) return null;
  const resolution = nativeBondOrderResolution(object.atoms, object.bonds);
  const style = nativeDrawingStyleFromObjectStyle(object.style);
  const labels = planMoleculeAtomLabels(object, resolution, undefined, style);
  const turned = object.rotation !== 0;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  const include = (x: number, y: number) => {
    const point = turned ? transformPointForObject(object, { x, y }) : { x, y };
    left = Math.min(left, point.x); top = Math.min(top, point.y);
    right = Math.max(right, point.x); bottom = Math.max(bottom, point.y);
  };
  const add = (point: LayoutPoint, r = 0) => {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return;
    include(point.x - r, point.y - r); include(point.x + r, point.y + r);
    if (turned && r > 0) { include(point.x - r, point.y + r); include(point.x + r, point.y - r); }
  };
  for (const plan of labels) {
    const box = plan.layout.bounds, x = plan.anchor.x + box.x, y = plan.anchor.y + box.y;
    add({ x, y }); add({ x: x + box.width, y: y + box.height });
    if (turned) { add({ x: x + box.width, y }); add({ x, y: y + box.height }); }
  }
  forEachMoleculeBondDrawnFragment(object, labels, resolution,
    (fragment, _bond, drawing) => visitBondFragmentInk(fragment, drawing.bondStrokeWidthPx, add), style);
  return left <= right ? { x: left, y: top, width: right - left, height: bottom - top } : null;
}

/**
 * A page-axis box sure to hold `moleculeDrawnBounds`, found without planning labels or bonds, so that a crop over
 * many molecules measures only those that could reach its edge. Generous by design: every atom is taken as
 * labelled, with 1.5 em of the molecule's largest label font (the widest glyph is about 1 em) for each
 * character its label could hold (its text, hydrogen count, charge, isotope and radicals, and eight more for the H,
 * the sign, a scheme abbreviation and two to spare), plus its stated offset or a placement above or below and twice
 * the largest label padding; bond and wedge ink get a bond length and the widest molecule stroke. A stroke wider
 * than a bond length is not covered.
 * Null when `moleculeDrawnBounds` is.
 */
export function moleculeDrawnBoundsLimit(object: MoleculeObject): LayoutBounds | null {
  if (!isNativeMoleculeGraph(object) || object.atoms.length === 0) return null;
  const style = nativeDrawingStyleFromObjectStyle(object.style);
  const em = largestStyleNumber(object.style.atomLabelFontSizes, style.atomLabelFontSizePx);
  const placedOff = atomLabelPlacementOffsetBound(object, style);
  const digits = (value: number | undefined) => String(Math.abs(value ?? 0)).length;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity, label = 0;
  for (const atom of object.atoms) {
    left = Math.min(left, atom.x); top = Math.min(top, atom.y); right = Math.max(right, atom.x); bottom = Math.max(bottom, atom.y);
    const characters = atom.element.length + digits(atom.hydrogenCount) + digits(atom.formalCharge) + digits(atom.isotope) +
      (atom.markRadicals ?? 0) + 8;
    const offset = atom.labelOffset ? Math.hypot(atom.labelOffset.x, atom.labelOffset.y) : placedOff;
    label = Math.max(label, 1.5 * em * characters + offset);
  }
  const reach = label + 2 * largestStyleNumber(object.style.atomLabelPaddings, style.atomLabelPaddingPx) +
    style.bondLengthPx + Math.max(style.bondStrokeWidthPx, style.bondBoldWidthPx);
  const box = { x: left - reach, y: top - reach, width: right - left + reach * 2, height: bottom - top + reach * 2 };
  return object.rotation !== 0 ? rotateInkBounds(object, box) : box;
}

/** Reaction spacing measures painted bonds and atom labels, never the padded storage frame. */
export function moleculeInkBounds(object: MoleculeObject): LayoutBounds {
  const points = moleculeOutlineForArrangement(object);
  const x = Math.min(...points.map(point => point.x)), y = Math.min(...points.map(point => point.y));
  return { x, y, width: Math.max(...points.map(point => point.x)) - x,
    height: Math.max(...points.map(point => point.y)) - y };
}

export function unionLayoutBounds(bounds: readonly LayoutBounds[]): LayoutBounds | null {
  if (!bounds.length) return null;
  const x = Math.min(...bounds.map(box => box.x));
  const y = Math.min(...bounds.map(box => box.y));
  return { x, y, width: Math.max(...bounds.map(box => box.x + box.width)) - x,
    height: Math.max(...bounds.map(box => box.y + box.height)) - y };
}

function inkBoundsForPoints(points: readonly LayoutPoint[], padding = 0): LayoutBounds | null {
  if (!points.length) return null;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const { x, y } of points) {
    left = Math.min(left, x); top = Math.min(top, y);
    right = Math.max(right, x); bottom = Math.max(bottom, y);
  }
  return { x: left - padding, y: top - padding, width: right - left + padding * 2, height: bottom - top + padding * 2 };
}

function rotateInkBounds(object: DocumentObject, box: LayoutBounds): LayoutBounds {
  const { x, y, width, height } = box;
  return inkBoundsForPoints([{ x, y }, { x: x + width, y }, { x: x + width, y: y + height }, { x, y: y + height }]
    .map(point => transformPointForObject(object, point)))!;
}

/** Text ink uses layout font metrics and the same explicit lines and baselines as the renderer. */
function textInkBounds(object: TextObject): LayoutBounds | null {
  const conditions = object.arrowAttachment?.kind === "conditions" ? conditionsTextPlacement(object) : undefined;
  const { x, y, style, alignment, lineAdvance } = conditions ?? planTextObjectPlacement(object);
  const wrappedMetrics = textObjectWrapsAtWidth(object) ? nativeTextObjectLineMetrics(object) : undefined;
  const boxes = textObjectSpanLines(object).flatMap((line, index) => {
    if (!line.some(span => span.text.trim())) return [];
    const width = measureNativeTextSpanLineWidth(line, style,
      conditions?.scripted ? span => nativeTextSpanMetrics(span, object.style).fontSize : undefined);
    const baseline = conditions?.scripted ? object.y + conditions.layout.lines[index]!.baseline
      : wrappedMetrics ? object.y + wrappedMetrics.lines[index]!.baseline : y + index * lineAdvance;
    let top = Infinity, bottom = -Infinity;
    for (const span of line) {
      if (!span.text.trim()) continue;
      const metrics = conditions?.scripted ? nativeTextSpanMetrics(span, object.style) : undefined;
      const rendered = metrics ? undefined : nativeTextRenderedSpanFont(span, style.fontSizePx);
      const size = metrics?.fontSize ?? rendered!.fontSizePx;
      const shift = metrics?.offset ?? rendered!.offsetPx;
      top = Math.min(top, baseline + shift - size);
      bottom = Math.max(bottom, baseline + shift + size * nativeTextMetrics.descentEm);
    }
    return [rotateInkBounds(object, { x: x - alignment * width, y: top, width, height: bottom - top })];
  });
  return unionLayoutBounds(boxes);
}

type ArrowInkSubpath = { points: LayoutPoint[]; closed?: boolean };

/** Preserve the emitted vertices and independent caps of compound paths such as dual shafts. */
function arrowInkSubpaths(path: string): ArrowInkSubpath[] {
  const subpaths = /m/.test(path) ? [path] : path.trim().split(/(?=M)/);
  return subpaths.map(subpath => {
    const closed = /[Zz]\s*$/.test(subpath);
    if (!/^[MLZ\s\d.,+eE-]+$/.test(subpath)) return { points: svgPathSamplePoints(subpath), closed };
    const values = subpath.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? [];
    const points: LayoutPoint[] = [];
    for (let i = 0; i + 1 < values.length; i += 2) points.push({ x: Number(values[i]), y: Number(values[i + 1]) });
    return { points, closed };
  });
}

/** Graphic paths and their effect layers can carry an inner projection and shadow offset.
 * SVG applies these transforms in reverse list order, then rotates the outer object. */
function graphicInkTransform(transform: string): (point: LayoutPoint) => LayoutPoint {
  const transforms = [...transform.matchAll(/(matrix|translate)\(([^)]+)\)/g)].reverse()
    .map(([, kind, args]) => ({ kind, values: args!.trim().split(/[\s,]+/).map(Number) }));
  return point => transforms.reduce((point, { kind, values: [a, b, c, d, e, f] }) =>
    kind === "translate" ? { x: point.x + a!, y: point.y + (b ?? 0) }
      : { x: a! * point.x + c! * point.y + e!, y: b! * point.x + d! * point.y + f! }, point);
}

/** Compute the stroke outline in SVG user coordinates, before projection and rotation. */
function arrowStrokeExtrema(subpath: ArrowInkSubpath, attrs: PageSvgElementFragment["attrs"],
  radius: number, roundAxes: readonly LayoutPoint[]): LayoutPoint[] {
  const points = subpath.closed ? [...subpath.points, subpath.points[0]].filter(point => point !== undefined) : subpath.points;
  const segments = points.slice(1).flatMap((end, i) => {
    const start = points[i]!;
    const dx = end.x - start.x, dy = end.y - start.y;
    const length = Math.hypot(dx, dy);
    if (length === 0) return [];
    return [{ start, end, tangent: { x: dx / length, y: dy / length }, normal: { x: -dy / length, y: dx / length } }];
  });
  const extrema: LayoutPoint[] = [];
  const offset = (point: LayoutPoint, direction: LayoutPoint, distance = radius) =>
    extrema.push({ x: point.x + direction.x * distance, y: point.y + direction.y * distance });
  const cap = (point: LayoutPoint, tangent: LayoutPoint, normal: LayoutPoint, sign: number) => {
    if (attrs["stroke-linecap"] === "square") {
      const edge = { x: point.x + tangent.x * radius * sign, y: point.y + tangent.y * radius * sign };
      offset(edge, normal);
      offset(edge, normal, -radius);
    } else if (attrs["stroke-linecap"] === "round") {
      for (const axis of roundAxes) if (dot(axis, tangent) * sign >= 0) offset(point, axis);
    }
  };
  for (const { start, end, tangent, normal } of segments) {
    for (const point of [start, end]) {
      offset(point, normal);
      offset(point, normal, -radius);
    }
    // A dash can place a cap anywhere along this segment.
    if (attrs["stroke-dasharray"] && attrs["stroke-dasharray"] !== "none") {
      cap(start, tangent, normal, -1);
      cap(end, tangent, normal, 1);
    }
  }
  const first = segments[0], last = segments.at(-1);
  if (!first || !last) {
    if (!subpath.closed && points[0] && attrs["stroke-linecap"] === "round") {
      for (const axis of roundAxes) offset(points[0], axis);
    }
    return extrema;
  }
  if (!subpath.closed) {
    cap(first.start, first.tangent, first.normal, -1);
    cap(last.end, last.tangent, last.normal, 1);
  }
  for (let i = subpath.closed ? 0 : 1; i < segments.length; i++) {
    const before = segments[i - 1] ?? last, after = segments[i]!;
    const turn = cross(before.tangent, after.tangent);
    const alignment = dot(before.tangent, after.tangent);
    if (attrs["stroke-linejoin"] === "round") {
      for (const axis of roundAxes) {
        // The outer arc lies between the two segment normals, on the outside of the turn.
        if (dot(axis, before.tangent) >= 0 && dot(axis, after.tangent) <= 0) offset(after.start, axis);
      }
    } else if (attrs["stroke-linejoin"] !== "bevel" && turn !== 0 && alignment > -1) {
      const ratio = Math.sqrt(2 / (1 + alignment));
      if (ratio <= Number(attrs["stroke-miterlimit"] ?? 4)) {
        offset(after.start, { x: before.normal.x + after.normal.x, y: before.normal.y + after.normal.y },
          -Math.sign(turn) * radius / (1 + alignment));
      }
    }
  }
  return extrema;
}

/** Ink of the path, line, and polygon arrow parts emitted by the page render plan. */
function arrowFragmentInkBounds(object: DocumentObject, fragment: PageSvgElementFragment): LayoutBounds | null {
  const boxes = fragment.children.flatMap(child => {
    if (child.kind !== "element") return [];
    const attrs = child.attrs;
    const subpaths: ArrowInkSubpath[] = child.tag === "line"
      ? [{ points: [{ x: Number(attrs.x1), y: Number(attrs.y1) }, { x: Number(attrs.x2), y: Number(attrs.y2) }] }]
      : child.tag === "polygon" ? [{ closed: true, points: String(attrs.points).trim().split(/\s+/).map(pair => {
        const [x, y] = pair.split(",").map(Number);
        return { x: x!, y: y! };
      }) }] : child.tag === "path" ? arrowInkSubpaths(String(attrs.d)) : [];
    const points = child.tag === "circle" ? [
        { x: Number(attrs.cx) - Number(attrs.r), y: Number(attrs.cy) - Number(attrs.r) },
        { x: Number(attrs.cx) + Number(attrs.r), y: Number(attrs.cy) - Number(attrs.r) },
        { x: Number(attrs.cx) - Number(attrs.r), y: Number(attrs.cy) + Number(attrs.r) },
        { x: Number(attrs.cx) + Number(attrs.r), y: Number(attrs.cy) + Number(attrs.r) }
      ] : subpaths.flatMap(subpath => subpath.points);
    const project = object.type === "graphic" && attrs.transform ? graphicInkTransform(String(attrs.transform)) : undefined;
    const transform = (point: LayoutPoint) => {
      const projected = project?.(point) ?? point;
      return fragment.attrs.transform ? transformPointForObject(object, projected) : projected;
    };
    const radius = Number(attrs["stroke-width"] ?? 0) / 2;
    let bounds: LayoutBounds | null;
    if (object.type === "graphic" && points.length) {
      const origin = transform({ x: 0, y: 0 }), x = transform({ x: 1, y: 0 }), y = transform({ x: 0, y: 1 });
      // Rows of the linear transform give the local directions of the page-axis extrema of a circle.
      const axes = [
        { x: x.x - origin.x, y: y.x - origin.x },
        { x: x.y - origin.y, y: y.y - origin.y }
      ].flatMap(vector => {
        const axis = normalizeOrUndefined(vector);
        return axis ? [axis, { x: -axis.x, y: -axis.y }] : [];
      });
      const outline = child.tag === "circle" ? axes.map(axis => ({
        x: Number(attrs.cx) + axis.x * (Number(attrs.r) + radius),
        y: Number(attrs.cy) + axis.y * (Number(attrs.r) + radius)
      })) : [...points, ...(radius > 0 && attrs.stroke && attrs.stroke !== "none"
        ? subpaths.flatMap(subpath => arrowStrokeExtrema(subpath, attrs, radius, axes)) : [])];
      bounds = inkBoundsForPoints(outline.map(transform));
    } else {
      bounds = inkBoundsForPoints(points.map(transform), radius);
    }
    return bounds ? [bounds] : [];
  });
  return unionLayoutBounds(boxes);
}

export interface ObjectDepictionBounds {
  bounds: LayoutBounds | null;
  labelBounds?: LayoutBounds;
  atomLabels?: { atomId: string; bounds: LayoutBounds }[];
}

/** Page-axis bounds from the same drawable geometry as the canvas. The caller resolves page
 * attachments first. Undefined means this renderer has no measurement for the object kind. */
export function measureObjectDepiction(page: DocumentPage, object: DocumentObject): ObjectDepictionBounds | undefined {
  switch (object.type) {
    case "molecule": {
      if (!isNativeMoleculeGraph(object)) return undefined;
      const atomLabels = planMoleculeAtomLabels(object).map(plan => {
        const glyph = atomLabelGlyphBounds(plan);
        return { atomId: plan.atom.id, bounds: rotateInkBounds(object, {
          ...glyph, x: plan.anchor.x + glyph.x, y: plan.anchor.y + glyph.y
        }) };
      });
      const indicators = moleculeStructureIndicatorFragments(object, nativeDrawingStyleFromObjectStyle(object.style), 1);
      const indicatorBoxes = indicators.map(({ attrs, children }) => {
        const label = children[0];
        const size = Number(attrs["font-size"]);
        const width = measureTextRun(label?.kind === "text" ? label.text : "", {
          fontSizePx: size, fontWeight: Number(attrs["font-weight"])
        });
        // The renderer centres both the text anchor and the dominant baseline.
        return rotateInkBounds(object, { x: Number(attrs.x) - width / 2, y: Number(attrs.y) - size / 2, width, height: size });
      });
      return { bounds: unionLayoutBounds([moleculeInkBounds(object), ...atomLabels.map(label => label.bounds), ...indicatorBoxes]), atomLabels };
    }
    case "text": {
      if (object.text === "+" && object.style.reactionPlus === true) {
        return { bounds: arrowFragmentInkBounds(object, planTextObjectSvg(object, 0)) };
      }
      const bounds = textInkBounds(object);
      return bounds ? { bounds, labelBounds: bounds } : { bounds };
    }
    case "reaction-arrow":
      return { bounds: arrowFragmentInkBounds(object, reactionArrowFragment(object, 0)) };
    case "mechanism-arrow": {
      const fragment = mechanismArrowFragment(object, page, 0);
      return fragment ? { bounds: arrowFragmentInkBounds(object, fragment) } : undefined;
    }
    case "table":
      return { bounds: tableVisualBoundsForArrangement(object) };
    case "graphic": {
      if (!graphicArrowAttachmentFrame(object)) return undefined;
      return { bounds: arrowFragmentInkBounds(object, graphicObjectFragment(object, [], 0)) };
    }
    default:
      return undefined;
  }
}

/** Plus glyphs use the same resolved label size and stroke as the structures beside them. */
export function reactionSchemeDrawingMetrics(object: MoleculeObject) {
  const style = nativeDrawingStyleFromObjectStyle(object.style);
  return { fontSizePx: style.atomLabelFontSizePx, strokeWidth: style.bondStrokeWidthPx,
    plusSize: Math.max(style.atomLabelFontSizePx * 0.9, style.bondStrokeWidthPx * 5) };
}

const arrangementMoleculeOutlines = new WeakMap<MoleculeObject, LayoutPoint[]>();

/**
 * Every top-level fragment a molecule's bonds are drawn with, in the molecule's own frame, by the
 * renderer's own steps (`bondLineSegments`, then `nativeBondSegmentFragments`), without crossing gaps.
 * `labels` are the molecule's label plans (`planMoleculeAtomLabels`) at `resolution`.
 */
function forEachMoleculeBondDrawnFragment(
  object: MoleculeObject,
  labels: readonly AtomLabelPlan[],
  resolution: NativeBondOrderResolution,
  visit: (fragment: PageSvgElementFragment, bond: CoreMoleculeBond, drawing: NativeDrawingStyle) => void,
  style: NativeDrawingStyle = nativeDrawingStyleFromObjectStyle(object.style)
): void {
  const byLabel = new Map(labels.map(plan => [plan.atom.id, plan]));
  const atoms = new Map(object.atoms.map(atom => [atom.id, atom]));
  const sides = ringInteriorBondSides(object);
  for (const bond of object.bonds) {
    const from = atoms.get(bond.fromAtomId), to = atoms.get(bond.toAtomId);
    if (!from || !to) continue;
    moleculeBondDrawnFragments(object, bond, from, to, byLabel, sides, resolution, style, (fragment, drawing) => visit(fragment, bond, drawing));
  }
}

/** The top-level fragments one bond is drawn with (see `forEachMoleculeBondDrawnFragment`); `byLabel` holds its ends' label plans. */
function moleculeBondDrawnFragments(
  object: MoleculeObject,
  bond: CoreMoleculeBond,
  from: MoleculeAtom,
  to: MoleculeAtom,
  byLabel: ReadonlyMap<string, AtomLabelPlan>,
  sides: ReadonlyMap<string, DoubleBondSide>,
  resolution: NativeBondOrderResolution,
  style: NativeDrawingStyle,
  visit: (fragment: PageSvgElementFragment, drawing: NativeDrawingStyle) => void
): void {
  const f = byLabel.get(from.id), t = byLabel.get(to.id), drawing = nativeMoleculeBondDrawingStyle(object, bond.id, style);
  bondLineSegments(from, to, object, bond, drawing, f?.label, t?.label, f?.drawingStyle, t?.drawingStyle, sides.get(bond.id), f?.layout, t?.layout)
    .forEach((segment, i) => nativeBondSegmentFragments(object, { ...segment, bond, key: `${bond.id}-${i}` }, drawing, 1, [], resolution)
      .forEach(fragment => visit(fragment, drawing)));
}
/** Each point of a bond fragment's ink, and its children's, with the stroke's half width there
 * (`strokeWidth` where the fragment sets none). */
function visitBondFragmentInk(fragment: PageSvgElementFragment, strokeWidth: number, add: (point: LayoutPoint, radius: number) => void): void {
  const a=fragment.attrs,r=a.stroke==='none' ? 0 : Number(a['stroke-width']??strokeWidth)/2;
  if(fragment.tag==='line') {add({x:Number(a.x1),y:Number(a.y1)},r);add({x:Number(a.x2),y:Number(a.y2)},r);}
  else if(fragment.tag==='polygon' && typeof a.points==='string') a.points.trim().split(/\s+/).forEach(pair=>{const [x,y]=pair.split(',').map(Number);add({x:x!,y:y!},r);});
  else if(fragment.tag==='path' && typeof a.d==='string') svgPathSamplePoints(a.d).forEach(p=>add(p,r));
  fragment.children.forEach(c=>{if(c.kind==='element') visitBondFragmentInk(c,strokeWidth,add);});
}

/** Tight outer ink envelope. Uses the renderer's bond, wedge/hash and label plans, never the
 * molecule's padded storage box. A hull keeps arrows out of ring interiors and empty cavities. */
export function moleculeOutlineForArrangement(object: MoleculeObject): LayoutPoint[] {
  const cached=arrangementMoleculeOutlines.get(object);if(cached) return cached;
  const resolution=nativeBondOrderResolution(object.atoms,object.bonds);
  const labels=planMoleculeAtomLabels(object,resolution);
  const style=nativeDrawingStyleFromObjectStyle(object.style);
  const points: LayoutPoint[]=[];
  const add=(p:LayoutPoint,r=0)=>{for(const dx of [-r,r]) for(const dy of [-r,r]) points.push({x:p.x+dx,y:p.y+dy});};
  labels.forEach(p=>{const b=p.layout.bounds;add({x:p.anchor.x+b.x,y:p.anchor.y+b.y});add({x:p.anchor.x+b.x+b.width,y:p.anchor.y+b.y+b.height});
    add({x:p.anchor.x+b.x+b.width,y:p.anchor.y+b.y});add({x:p.anchor.x+b.x,y:p.anchor.y+b.y+b.height});});
  forEachMoleculeBondDrawnFragment(object,labels,resolution,fragment=>visitBondFragmentInk(fragment,style.bondStrokeWidthPx,add));
  if(!points.length) object.atoms.forEach(p=>add(p,style.bondStrokeWidthPx/2));
  if(!points.length) [object,{x:object.x+object.width,y:object.y},
    {x:object.x+object.width,y:object.y+object.height},{x:object.x,y:object.y+object.height}].forEach(p=>add(p));
  const sorted=points.filter(p=>Number.isFinite(p.x)&&Number.isFinite(p.y)).map(p=>transformPointForObject(object,p)).sort((a,b)=>a.x-b.x||a.y-b.y);
  const cross=(a:LayoutPoint,b:LayoutPoint,c:LayoutPoint)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
  const half=(list:LayoutPoint[])=>{const out:LayoutPoint[]=[];for(const p of list){while(out.length>1&&cross(out[out.length-2],out[out.length-1],p)<=0)out.pop();out.push(p);}return out;};
  const lower=half(sorted),upper=half([...sorted].reverse());
  const outline=sorted.length<3 ? sorted : [...lower.slice(0,-1),...upper.slice(0,-1)];
  arrangementMoleculeOutlines.set(object,outline);return outline;
}

export function planAtomLabel(
  atom: MoleculeAtom,
  bonds: readonly CoreMoleculeBond[],
  drawingStyle: NativeDrawingStyle = DefaultNativeDrawingStyle,
  color = drawingStyle.atomLabelColor,
  // Required, not defaulted: aromatic bonds count at their Kekulé orders, which needs every ring atom.
  atoms: readonly MoleculeAtom[],
  resolution?: NativeBondOrderResolution
): AtomLabelPlan | undefined {
  return planAtomLabelWithSignBonds(atom, bonds, drawingStyle, color, atoms, resolution)?.plan;
}

/** `planAtomLabel`, with the bonds a charged label's sign was placed clear of (`atomLabelBondDirections`). */
function planAtomLabelWithSignBonds(
  atom: MoleculeAtom,
  bonds: readonly CoreMoleculeBond[],
  drawingStyle: NativeDrawingStyle,
  color: string,
  atoms: readonly MoleculeAtom[],
  resolution?: NativeBondOrderResolution,
  /** In a molecule's plan, the molecule: its bonds' styles and stored clearance, and the other bonds near the
   * label, which the sign also keeps clear of (`AtomLabelBondDirectionOptions.molecule`). */
  molecule?: MoleculeObject
): { plan: AtomLabelPlan; bondDirections?: readonly AtomLabelBondDirection[] } | undefined {
  const placement = atomDisplayLabelPlacement(atom, bonds, drawingStyle, atoms, resolution);
  if (!placement) {
    return undefined;
  }

  const { label, anchor: labelAnchor } = placement;
  // A charged label's sign keeps clear of the bonds; only those labels need them. The atom's own bonds come
  // from the resolution's lookup, and in a molecule's plan the other bonds near the label from its index of
  // them, where scanning every bond would cost a pass over the molecule per charged label.
  let bondDirections: AtomLabelBondDirection[] | undefined;
  if (atomLabelSignRelocationEnabled() && splitAtomLabelCharge(label).charge) {
    const atomById = resolution?.atomById ?? new Map(atoms.map((candidate) => [candidate.id, candidate]));
    if (molecule) {
      // In a molecule's plan, read once per atom while the molecule's atoms, bonds and style stay the same: its
      // own bonds and the other bonds whose path can pass within reach of the label, found through the
      // molecule's bond index as the Spin 3D overlay finds them through its frame's (`atomLabelBondDirections`).
      const index = signBondIndex(molecule);
      bondDirections = moleculeSignBondDirections(index, molecule, atom, atomById, drawingStyle);
    } else {
      const own = resolution?.bondsByAtom.get(atom.id) ?? (resolution ? [] : bonds);
      bondDirections = atomLabelBondDirections(atom, own, atomById, drawingStyle);
    }
  }
  const layout = atomLabelLayout(label, drawingStyle, labelAnchor, bondDirections);
  const anchorOffset = atomLabelAnchorOffset(atom, label, drawingStyle, layout);
  const anchor = {
    x: atom.x + anchorOffset.x,
    y: atom.y + anchorOffset.y
  };
  const backgroundColor = drawingStyle.atomLabelBackgroundColor;
  const plan: AtomLabelPlan = {
    atom,
    label,
    ...(labelAnchor ? { labelAnchor } : {}),
    anchor,
    anchorOffset,
    layout,
    drawingStyle,
    color,
    backgroundColor,
    backgroundVisible: backgroundColor !== "transparent",
    fontFamily: drawingStyle.atomLabelFontFamily,
    fontSizePx: drawingStyle.atomLabelFontSizePx,
    fontWeight: drawingStyle.atomLabelFontWeight,
    fontStyle: drawingStyle.atomLabelFontStyle
  };
  return bondDirections ? { plan, bondDirections } : { plan };
}

/**
 * Lay out a drawn atom label around its atom (x = 0). With an `anchor` (a group label under
 * automatic alignment, `atomDisplayLabelPlacement`), the label's first or last `anchor.length`
 * characters are centred on the atom, so its bond meets the atom it bonds to: the O of "OMe", the C
 * of "MeO2C". Without one, the first normal-script run is centred, as labels always have been.
 */
export function atomLabelLayout(
  label: string,
  drawingStyle: NativeDrawingStyle,
  anchor?: AtomLabelAnchor,
  /** The bonds at the atom (`atomLabelBondDirections`), which an element's charge sign keeps clear of. */
  bonds?: readonly AtomLabelBondDirection[],
  /** Other labels' ink near the atom, relative to this label's origin, which a moved sign also keeps
   * clear of (`atomLabelLayoutsClearOfNeighbourLabels`). */
  neighbourInk?: readonly LayoutBounds[]
): AtomLabelLayout {
  const layout = withChargeHitBounds(atomLabelLayoutForRuns(label, drawingStyle, anchor, bonds, neighbourInk), label, drawingStyle);
  if (!isPatrickHandFont(drawingStyle.atomLabelFontFamily)) return layout;
  // Selection, hit testing and measurement consume these bounds (bond clipping reads the ink itself,
  // `atomLabelRunInkBoxes`). Keep placement intact, but enclose real handwriting ink as well as the old padding.
  const padding = drawingStyle.atomLabelPaddingPx;
  const enclose = (box: LayoutBounds, runs: readonly AtomLabelLayoutRun[], pad: number): LayoutBounds => {
    const ink = handwritingLabelGlyphBounds(runs, drawingStyle);
    const x = Math.min(box.x, ink.x - pad);
    const y = Math.min(box.y, ink.y - pad);
    return { x, y, width: Math.max(box.x + box.width, ink.x + ink.width + pad) - x,
      height: Math.max(box.y + box.height, ink.y + ink.height + pad) - y };
  };
  return { ...layout, bounds: enclose(layout.bounds, layout.runs, padding),
    // A terminal ammonium's sign is its last run (`anchoredAtomLabelLayout`).
    ...(layout.bodyBounds ? { bodyBounds: enclose(layout.bodyBounds, layout.runs.slice(0, -1), padding) } : {}),
    ...(layout.chargeBounds ? { chargeBounds: enclose(layout.chargeBounds, layout.runs.slice(-1), 0) } : {}),
    ...(layout.chargeHitBounds ? { chargeHitBounds: enclose(layout.chargeHitBounds, layout.runs.slice(-1), 0) } : {}) };
}

/**
 * `layout` with the box of its charge run for hit testing (`AtomLabelLayout.chargeHitBounds`). Every layout
 * path (centred, leading hydrogens, anchored from either end) ends its runs with the charge run, so the box is
 * read from that final run as it is placed: the same x origin the canvas gives its `text-anchor`, the same
 * 1.04 em height the clear-of-bond sign's `chargeBounds` uses. A label with no charge is returned as it was.
 */
function withChargeHitBounds(layout: AtomLabelLayout, label: string, drawingStyle: NativeDrawingStyle): AtomLabelLayout {
  const chargeRun = atomLabelParts(label).chargeRun;
  const run = layout.runs[layout.runs.length - 1];
  if (!chargeRun || !run || run.text !== chargeRun.text || run.script !== chargeRun.script) return layout;
  const size = atomLabelRunFontSize(run, drawingStyle) ?? drawingStyle.atomLabelFontSizePx;
  const advance = atomLabelRunAdvance(run, drawingStyle);
  const x = run.textAnchor === "middle" ? run.x - advance / 2 : run.textAnchor === "end" ? run.x - advance : run.x;
  return { ...layout, chargeHitBounds: { x, y: run.y - size * 0.52, width: advance, height: size * 1.04 } };
}

function handwritingLabelGlyphBounds(runs: readonly AtomLabelLayoutRun[], drawingStyle: NativeDrawingStyle): LayoutBounds {
  return enclosingBounds(handwritingLabelRunInkBoxes(runs, drawingStyle));
}

function handwritingLabelRunInkBoxes(runs: readonly AtomLabelLayoutRun[], drawingStyle: NativeDrawingStyle): LayoutBounds[] {
  return runs.map(run => {
    const size = atomLabelRunFontSize(run, drawingStyle) ?? drawingStyle.atomLabelFontSizePx;
    const ink = patrickHandTextInkBoundsEm(run.text);
    const advance = atomLabelRunAdvance(run, drawingStyle);
    const origin = run.x - (run.textAnchor === "middle" ? advance / 2 : run.textAnchor === "end" ? advance : 0);
    // The face is regular; reserve for browser-synthesized bold and italic when requested.
    const bold = drawingStyle.atomLabelFontWeight >= 600 ? 0.04 : 0;
    const lean = drawingStyle.atomLabelFontStyle === "italic" ? italicShear : 0;
    const left = ink.x - bold - Math.max(0, ink.y + ink.height) * lean;
    const right = ink.x + ink.width + bold + Math.max(0, -ink.y) * lean;
    return { x: origin + left * size, y: run.y + (0.35 + ink.y - bold) * size,
      width: (right - left) * size, height: (ink.height + bold * 2) * size };
  });
}

function atomLabelLayoutForRuns(
  label: string,
  drawingStyle: NativeDrawingStyle,
  anchor?: AtomLabelAnchor,
  bonds?: readonly AtomLabelBondDirection[],
  neighbourInk?: readonly LayoutBounds[]
): AtomLabelLayout {
  const { bodyRuns, chargeRun } = atomLabelParts(label);
  const anchored = anchor ? anchoredAtomLabelLayout(bodyRuns, chargeRun, anchor, drawingStyle) : undefined;
  if (anchored) {
    return anchored;
  }
  const leadingHydrogens = leadingImplicitHydrogenElement(label);
  if (leadingHydrogens) {
    return leadingImplicitHydrogenAtomLabelLayout(
      leadingHydrogens.element,
      leadingHydrogens.count,
      chargeRun,
      drawingStyle
    );
  }
  const baseRun = bodyRuns.find((run) => run.script === "normal") ?? { text: label, script: "normal" as const };
  const followingRuns = bodyRuns.slice(bodyRuns.indexOf(baseRun) + 1);
  // Runs before the first normal run (a typed "13C" or "2H") go to the LEFT of the base, in
  // order; they used to be dropped outright.
  const leadingRuns = bodyRuns.slice(0, bodyRuns.indexOf(baseRun));
  const baseWidth = atomLabelRunWidth(baseRun, drawingStyle);
  const baseHalfWidth = baseWidth / 2;
  const baseHalfHeight = drawingStyle.atomLabelFontSizePx * 0.54;
  const runs: AtomLabelLayoutRun[] = [
    {
      ...baseRun,
      x: 0,
      y: 0,
      textAnchor: "middle"
    }
  ];
  let left = -baseHalfWidth;
  let right = baseHalfWidth;
  let top = -baseHalfHeight;
  let bottom = baseHalfHeight;
  let cursor = baseHalfWidth + drawingStyle.atomLabelFontSizePx * 0.04;
  const scriptY = (script: AtomLabelScript): number => atomLabelScriptOffsetY(script, drawingStyle);

  let leadingCursor = -baseHalfWidth - drawingStyle.atomLabelFontSizePx * 0.04;
  for (const run of [...leadingRuns].reverse()) {
    const fontSize = atomLabelRunFontSize(run, drawingStyle) ?? drawingStyle.atomLabelFontSizePx;
    const width = atomLabelRunWidth(run, drawingStyle);
    const y = scriptY(run.script);
    runs.unshift({
      ...run,
      x: leadingCursor,
      y,
      textAnchor: "end"
    });
    left = Math.min(left, leadingCursor - width);
    top = Math.min(top, y - fontSize * 0.52);
    bottom = Math.max(bottom, y + fontSize * 0.52);
    leadingCursor -= width + drawingStyle.atomLabelFontSizePx * 0.03;
  }

  for (const run of followingRuns) {
    const fontSize = atomLabelRunFontSize(run, drawingStyle) ?? drawingStyle.atomLabelFontSizePx;
    const width = atomLabelRunWidth(run, drawingStyle);
    const y = scriptY(run.script);
    runs.push({
      ...run,
      x: cursor,
      y,
      textAnchor: "start"
    });
    right = Math.max(right, cursor + width);
    top = Math.min(top, y - fontSize * 0.52);
    bottom = Math.max(bottom, y + fontSize * 0.52);
    cursor += width + drawingStyle.atomLabelFontSizePx * 0.03;
  }

  if (chargeRun) {
    const fontSize = atomLabelRunFontSize(chargeRun, drawingStyle) ?? drawingStyle.atomLabelFontSizePx;
    const width = atomLabelRunWidth(chargeRun, drawingStyle);
    // A bare element's sign ("N+", "O-") is set its own gap from the element's ink where both inks are known.
    const bare = leadingRuns.length === 0 && followingRuns.length === 0;
    const inkX = bare ? atomLabelChargeSignInkX(baseRun, chargeRun, drawingStyle) : undefined;
    const ordinary: AtomLabelLayoutRun = {
      ...chargeRun,
      x: inkX ?? Math.max(cursor, baseHalfWidth + drawingStyle.atomLabelFontSizePx * 0.08),
      y: atomLabelChargeSignRunY(drawingStyle, chargeRun.text),
      textAnchor: "start"
    };
    // A bare element's sign on a label centred on its atom may move off a bond's path.
    const movable = bare
      && drawingStyle.atomLabelAlignment !== "left" && drawingStyle.atomLabelAlignment !== "right"
      && drawingStyle.atomLabelPlacement !== "above" && drawingStyle.atomLabelPlacement !== "below";
    const run = movable ? elementChargeRunClearOfBonds(ordinary, drawingStyle, bonds, neighbourInk, runs) : ordinary;
    runs.push(run);
    const runLeft = run.textAnchor === "end" ? run.x - width : run.x;
    left = Math.min(left, runLeft);
    right = Math.max(right, runLeft + width);
    top = Math.min(top, run.y - fontSize * 0.52);
    bottom = Math.max(bottom, run.y + fontSize * 0.52);
  }

  const padding = drawingStyle.atomLabelPaddingPx;
  const horizontalShift = drawingStyle.atomLabelAlignment === "left"
    ? baseHalfWidth
    : drawingStyle.atomLabelAlignment === "right"
      ? -right
      : 0;
  return {
    bounds: {
      x: left + horizontalShift - padding,
      y: top - padding,
      width: right - left + padding * 2,
      height: bottom - top + padding * 2
    },
    runs: horizontalShift === 0
      ? runs
      : runs.map((run) => ({ ...run, x: run.x + horizontalShift }))
  };
}

/**
 * A bond a label's charge sign keeps clear of (`atomLabelBondDirections`): its path as a unit direction from
 * where it starts, and the half-width of the band its lines may draw across it.
 */
export interface AtomLabelBondDirection {
  x: number;
  y: number;
  halfWidth: number;
  /**
   * Where the path starts, relative to the label's origin. A bond at the label's atom leaves the atom, which a
   * label drawn off its atom (`MoleculeAtom.labelOffset`, as a CDXML file's text position gives it) is not
   * on. Left out, the label's origin.
   */
  from?: LayoutPoint;
  /** How far the path runs from `from`; left out, without end. */
  length?: number;
  /**
   * The least gap the sign's ink keeps from the band: the label's bond gap (`atomLabelBondGapPx`), what a
   * bond end keeps from the label's letters. Left out, that gap at the label's own style.
   */
  gapPx?: number;
  /**
   * Set for a bond not at the label's atom, passing near it: its path is drawn from end to end. A bond at the
   * atom (left out) is clipped by the label, so its drawn ink begins past the label's letters; the sign keeps
   * its gap from the band from there, and within the letters only keeps off the band itself.
   */
  passing?: boolean;
}

/** What `atomLabelBondDirections` may also read. */
export interface AtomLabelBondDirectionOptions {
  /**
   * The molecule the bonds belong to: each bond is read at its own resolved style
   * (`nativeMoleculeBondDrawingStyle`: stroke, bold and wedge widths, line spacing), a double bond the molecule
   * draws centred at its centred width (`signBondDrawsCentred`), and the gap is the label's bond gap with the
   * clearance the molecule stores for the atom (`atomLabelSetBondClearancePx`), as its bond ends are clipped.
   * Left out, every bond at the label's own style, a double bond centred only where it is set so, and no
   * stored clearance.
   */
  molecule?: MoleculeObject;
  /**
   * Where `bonds` lie (`atomLabelBondIndex`, built from these same `bonds` at the positions `atomById` gives):
   * only the atom's own bonds and those the index finds near the label are read, in `bonds` order, so the
   * directions are the same as reading every bond, at a cost that grows with what is near the label rather
   * than with the molecule. An index built from another bonds array is not read.
   */
  bondIndex?: AtomLabelBondIndex;
}

/**
 * Where a molecule's bonds lie, for reading the bonds near each label (`AtomLabelBondDirectionOptions.bondIndex`):
 * built once per drawing, such as once per frame of the Spin 3D overlay from its projected atoms, and shared by
 * every label's `atomLabelBondDirections`, rather than each label passing over every bond.
 */
export interface AtomLabelBondIndex {
  /** The bonds it was built from: `atomLabelBondDirections` reads it only when given this same array. */
  readonly bonds: readonly CoreMoleculeBond[];
}

interface AtomLabelBondIndexLookups {
  /** By atom id, the indices in `bonds` of the bonds at that atom, ascending. */
  bondsAtAtom: Map<string, number[]>;
  /** The indices of the bonds whose box comes within a radius of a point, ascending (`bondGrid`). */
  near: (point: LayoutPoint, radius: number) => number[];
}

const atomLabelBondIndexLookups = new WeakMap<AtomLabelBondIndex, AtomLabelBondIndexLookups>();

/**
 * Index `bonds` by where they lie at the positions `atomById` gives, in cells of 3 em of `drawingStyle`'s label
 * font (as far as a sign reads, `atomLabelSignBondReach`), for `atomLabelBondDirections` to read through its
 * `bondIndex` option. Building it is one pass over the bonds; each read then looks only at the cells near its
 * label, and work stays linear in the bonds however far apart the atoms are (`MOLECULE_BOND_GRID_MAX_CELLS`).
 */
export function atomLabelBondIndex(
  bonds: readonly CoreMoleculeBond[],
  atomById: ReadonlyMap<string, Pick<MoleculeAtom, "x" | "y">>,
  drawingStyle: NativeDrawingStyle
): AtomLabelBondIndex {
  const index: AtomLabelBondIndex = { bonds };
  const bondsAtAtom = new Map<string, number[]>();
  const at = (atomId: string, bondIndex: number) => {
    const list = bondsAtAtom.get(atomId);
    if (!list) bondsAtAtom.set(atomId, [bondIndex]);
    else if (list[list.length - 1] !== bondIndex) list.push(bondIndex);
  };
  bonds.forEach((bond, bondIndex) => {
    at(bond.fromAtomId, bondIndex);
    at(bond.toAtomId, bondIndex);
  });
  let grid: ((point: LayoutPoint, radius: number) => number[]) | undefined;
  atomLabelBondIndexLookups.set(index, {
    bondsAtAtom,
    near: (point, radius) => (grid ??= bondGrid(bonds, atomById, drawingStyle.atomLabelFontSizePx * 3))(point, radius)
  });
  return index;
}

/**
 * The bonds `atomLabelBondDirections` reads through an index: those at the atom and those whose box comes within
 * `reach` of the label's origin (a hair wider, so rounding never drops one the exact test keeps), each once, in
 * `bonds` order.
 */
function atomLabelBondsNear(
  lookups: AtomLabelBondIndexLookups,
  bonds: readonly CoreMoleculeBond[],
  atomId: string,
  origin: LayoutPoint,
  reach: number
): CoreMoleculeBond[] {
  const own = lookups.bondsAtAtom.get(atomId) ?? [];
  const near = lookups.near(origin, reach * (1 + 1e-9) + 1e-9);
  const read: CoreMoleculeBond[] = [];
  let ownAt = 0;
  let nearAt = 0;
  while (ownAt < own.length || nearAt < near.length) {
    const next = nearAt >= near.length || (ownAt < own.length && own[ownAt]! <= near[nearAt]!) ? own[ownAt]! : near[nearAt]!;
    if (ownAt < own.length && own[ownAt] === next) ownAt++;
    if (nearAt < near.length && near[nearAt] === next) nearAt++;
    read.push(bonds[next]!);
  }
  return read;
}

/**
 * Whether `atomLabelLayout` or `atomLabelLayoutsClearOfNeighbourLabels` reads bond directions for a label: only a
 * charged label's sign keeps clear of bonds, so every other label lays out the same without them and need not
 * read them (`atomLabelBondDirections`).
 */
export function atomLabelReadsBondDirections(label: string): boolean {
  return splitAtomLabelCharge(label).charge !== undefined;
}

/**
 * How far from a label's origin a bond's path is read for its sign (3 em of its font): every place a sign may
 * take (`elementChargeRunClearOfBonds`, moved at most 0.2 em) lies within 2.2 em of it, so a bond whose band and
 * gap reach under 0.8 em from its path, as any style's do, cannot come nearer.
 */
function atomLabelSignBondReach(drawingStyle: NativeDrawingStyle): number {
  return drawingStyle.atomLabelFontSizePx * 3;
}

/**
 * Half the widest ink a bond draws across its path, from its record and resolved style: its stroke (depth-cued,
 * or its bold width), a wedge or hashed wedge at its broad end, a wavy line's swing, and for a double, aromatic
 * or triple bond the spacing to its outer line, taken on either side; for a double bond drawn `centred`, its
 * two lines half the spacing either side of the path.
 */
function atomLabelSignBondHalfWidth(bond: CoreMoleculeBond, style: NativeDrawingStyle, length: number, centred: boolean): number {
  const display = bond.order === "unknown" ? undefined : nativeBondDisplayStyle(bond);
  let half = (display === "bold"
    ? nativeBondStrokeWidth(bond, style)
    : depthCuedBondStrokeWidth(style.bondStrokeWidthPx, bond.display?.depthWeight)) / 2;
  if (display === "wedge" || display === "hashed") {
    half = Math.max(half, style.bondBoldWidthPx / 2, nativeWedgeWidth(style, length) / 2);
  } else if (display === "wavy") {
    half = Math.max(half, style.bondBoldWidthPx / 2, nativeWavyBondAmplitude(style, length) + style.bondStrokeWidthPx / 2);
  }
  const multiple = bond.order === "double" || bond.order === "aromatic" || bond.order === "triple";
  return half + (multiple ? nativeMultipleBondGapPx(style) / (centred && bond.order === "double" ? 2 : 1) : 0);
}

/**
 * What sign placement reads of a molecule's bonds, worked out once and kept by its bonds array while its atoms
 * and style stay the same objects: the molecule's drawing style, each bond's resolved style
 * (`nativeMoleculeBondDrawingStyle`) and whether a double bond draws centred, and where the bonds lie
 * (`atomLabelBondIndex`, at the molecule's own atoms).
 */
interface SignBondIndex {
  atoms: readonly MoleculeAtom[];
  style: MoleculeObject["style"];
  moleculeStyle: NativeDrawingStyle;
  bondStyles: Map<string, NativeDrawingStyle>;
  centred: Map<string, boolean>;
  /** Where the bonds lie at the molecule's atoms, built on the first charged label. */
  bondIndex: () => AtomLabelBondIndex;
  /** By atom id: the bonds its charged label's sign keeps clear of in the page plan, read at that label font size. */
  directions: Map<string, { fontSizePx: number; directions: AtomLabelBondDirection[] }>;
}

const signBondIndices = new WeakMap<readonly CoreMoleculeBond[], SignBondIndex>();

function signBondIndex(molecule: MoleculeObject): SignBondIndex {
  let index = signBondIndices.get(molecule.bonds);
  if (!index || index.atoms !== molecule.atoms || index.style !== molecule.style) {
    const moleculeStyle = nativeDrawingStyleFromObjectStyle(molecule.style);
    let bondIndex: AtomLabelBondIndex | undefined;
    index = {
      atoms: molecule.atoms, style: molecule.style, moleculeStyle, bondStyles: new Map(), centred: new Map(),
      bondIndex: () => bondIndex ??= atomLabelBondIndex(molecule.bonds,
        new Map(molecule.atoms.map((atom) => [atom.id, atom])), moleculeStyle),
      directions: new Map()
    };
    signBondIndices.set(molecule.bonds, index);
  }
  return index;
}

/**
 * Whether a double bond draws its two lines centred on its path (`bondLinesAtClearance`): set so, drawn as
 * either-geometry, or, in a known molecule, centred by default (`doubleBondRendersSymmetric`).
 */
function signBondDrawsCentred(index: SignBondIndex | undefined, molecule: MoleculeObject | undefined, bond: CoreMoleculeBond): boolean {
  if (bond.order !== "double") return false;
  if (bond.stereo === "either" || bond.display?.doubleBondSide === "center") return true;
  if (!index || !molecule) return false;
  let centred = index.centred.get(bond.id);
  if (centred === undefined) {
    const from = molecule.atoms.find((atom) => atom.id === bond.fromAtomId);
    const to = molecule.atoms.find((atom) => atom.id === bond.toAtomId);
    centred = !!from && !!to && doubleBondRendersSymmetric(from, to, molecule, bond, undefined);
    index.centred.set(bond.id, centred);
  }
  return centred;
}

/**
 * The bonds a label's charge sign keeps clear of (`atomLabelLayout`), relative to the label's origin (the
 * atom moved by its `labelOffset`, where it has one):
 *
 * - each bond at `atom` whose other atom `atomById` holds, as the path from the atom to that atom;
 * - each other bond in `bonds` whose atoms `atomById` holds and whose path passes within reach of the label's
 *   origin (3 em of its font, `atomLabelSignBondReach`), as the path between them.
 *
 * Each carries the half-width of the band its lines may draw (`atomLabelSignBondHalfWidth`) and the gap the
 * sign's ink keeps from that band, the label's bond gap (`atomLabelBondGapPx`), which is what the bond ends
 * keep from the label's letters. Reads only positions, orders and the bonds' own display and style, so the
 * live Spin 3D overlay, given the same bonds at their projected atoms, places a sign as the drawing it
 * flattens to does.
 */
export function atomLabelBondDirections(
  atom: Pick<MoleculeAtom, "id" | "x" | "y"> & { labelOffset?: LayoutPoint },
  bonds: readonly CoreMoleculeBond[],
  atomById: ReadonlyMap<string, Pick<MoleculeAtom, "x" | "y">>,
  drawingStyle: NativeDrawingStyle,
  options: AtomLabelBondDirectionOptions = {}
): AtomLabelBondDirection[] {
  const { molecule } = options;
  const origin = { x: atom.x + (atom.labelOffset?.x ?? 0), y: atom.y + (atom.labelOffset?.y ?? 0) };
  const reach = atomLabelSignBondReach(drawingStyle);
  const index = molecule ? signBondIndex(molecule) : undefined;
  let clearance: number | undefined;
  let clearanceRead = false;
  const directions: AtomLabelBondDirection[] = [];
  const lookups = options.bondIndex?.bonds === bonds ? atomLabelBondIndexLookups.get(options.bondIndex) : undefined;
  for (const bond of lookups ? atomLabelBondsNear(lookups, bonds, atom.id, origin, reach) : bonds) {
    atomLabelPlanningWork.signBondsExamined++;
    const atFrom = bond.fromAtomId === atom.id;
    const own = atFrom || bond.toAtomId === atom.id;
    // A bond from the atom to itself has no path.
    if (own && bond.fromAtomId === bond.toAtomId) continue;
    const start = own ? atom : atomById.get(bond.fromAtomId);
    const end = atomById.get(own ? (atFrom ? bond.toAtomId : bond.fromAtomId) : bond.toAtomId);
    if (!start || !end) continue;
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const length = Math.hypot(dx, dy);
    if (!(length > 0)) continue;
    const fromX = start.x - origin.x;
    const fromY = start.y - origin.y;
    const unitX = dx / length;
    const unitY = dy / length;
    if (!own) {
      // Another bond counts only where its path passes within reach of the label's origin.
      const along = Math.max(0, Math.min(length, -(fromX * unitX + fromY * unitY)));
      const nearX = fromX + unitX * along;
      const nearY = fromY + unitY * along;
      if (!(nearX * nearX + nearY * nearY <= reach * reach)) continue;
    }
    let bondStyle = drawingStyle;
    if (index && molecule) {
      let resolved = index.bondStyles.get(bond.id);
      if (!resolved) {
        resolved = nativeMoleculeBondDrawingStyle(molecule, bond.id, index.moleculeStyle);
        index.bondStyles.set(bond.id, resolved);
      }
      bondStyle = resolved;
      if (!clearanceRead) {
        clearance = atomLabelSetBondClearancePx(molecule, atom.id);
        clearanceRead = true;
      }
    }
    const halfWidth = atomLabelSignBondHalfWidth(bond, bondStyle, length, signBondDrawsCentred(index, molecule, bond));
    const gapPx = atomLabelBondGapPx(bondStyle, drawingStyle, clearance);
    const direction: AtomLabelBondDirection = { x: unitX, y: unitY, halfWidth, from: { x: fromX, y: fromY }, length, gapPx };
    if (!own) direction.passing = true;
    directions.push(direction);
  }
  return directions;
}

/**
 * The bonds a charged label's sign keeps clear of in a molecule's plan (`atomLabelBondDirections` with the molecule),
 * read once per atom while the molecule's atoms, bonds and style stay the same, at the label's font size.
 */
function moleculeSignBondDirections(
  index: SignBondIndex,
  molecule: MoleculeObject,
  atom: MoleculeAtom,
  atomById: ReadonlyMap<string, Pick<MoleculeAtom, "x" | "y">>,
  drawingStyle: NativeDrawingStyle
): AtomLabelBondDirection[] {
  const fontSizePx = drawingStyle.atomLabelFontSizePx;
  let read = index.directions.get(atom.id);
  if (read?.fontSizePx !== fontSizePx) {
    read = {
      fontSizePx,
      directions: atomLabelBondDirections(atom, molecule.bonds, atomById, drawingStyle, { molecule, bondIndex: index.bondIndex() })
    };
    index.directions.set(atom.id, read);
  }
  return read.directions;
}

/**
 * Where a bare element's charge sign goes ("N+", "O-", "B-"). It stays raised after the symbol, beside its upper right
 * where it always went, wherever its ink there keeps half a line width (`atomLabelBondMinimumGapPx`) from each of its own
 * atom's bonds, the whole gap from every other atom's bond, and 0.06 em from the other labels' ink (#655 b r27, after
 * the owner's ACS 1996 drawing: through r26 it moved off its own bonds by their whole gap; against its own bonds that do
 * not leave up and to the right, read by its rounded glyph ink rather than the box enclosing it, #655 b r28); a bond it then sits within
 * the gap of is clipped past it, keeping its floor. Otherwise it stays raised after the symbol
 * when the only bonds within their gap of it there are the atom's own bonds leaving up and to the right
 * (#655 b r14) and a rise alone clears them (up to 0.4 em, as it would over such a bond leaving level). It is never
 * left over one of its own bonds, to a label or to an unlabelled carbon alike (#655 b r18: through r17 it stayed
 * unmoved over such a bond while the bond, clipped past it, kept its floor, as nitro's "+" over its C-N at 210
 * degrees). Otherwise it has four places, tried
 * in this order: raised after the symbol, lowered after it (mirrored about the symbol's middle line), raised before
 * it, and lowered before it, with every bond read, so another atom's bond passing by moves the sign as before. A sign's ink here is its glyphs' own (`atomLabelSignGlyphInkBox`)
 * where the label's font is the regular upright Arial/Helvetica stack. A place is clear of the bonds where the sign's ink keeps each bond's gap
 * (`AtomLabelBondDirection.gapPx`, the label's bond gap) from that bond's band (its path, as wide as its lines
 * draw) wherever the bond can draw ink, and never meets the band at all (`signBondBands`). A bond at the
 * atom leaves the atom, which a label drawn off its atom is not on, and draws no ink within the label's letters.
 * Where a place is not, it may move in steps of 0.025 em of the label's font away from the symbol's middle line (a
 * raised place up, a lowered one down) by up to 0.4 em, outward from the symbol by up to 0.2 em
 * (`ATOM_LABEL_BOND_MARGIN_MAX_EM`), or both at once by up to 0.2 em, and is taken at the least such move that
 * clears it (on a tie, in that order). The sign sits low beside its symbol (`atomLabelChargeSignRunY`), so a raised
 * place may need the longer rise to clear a bond leaving its atom near the middle line.
 *
 * The sign goes to the first place, in that order, clear of the bonds and at least 0.06 em from every other
 * label's ink near it (`neighbourInk`, relative to the label's origin); where none is, to the first clear of
 * the bonds alone. Where no place clears the bonds even moved, it goes to the least-bad place: of every place
 * and move tried (each place unmoved among them), one whose ink does not touch any other label's ink where any
 * such is, and of those the one whose ink comes nearest to keeping every bond's gap (the largest least margin,
 * ink inside a band counting by how deep it reaches), then the one farthest from the nearest other label's ink,
 * the earlier place and the smaller move on a tie. The bond the sign still meets is then clipped past it
 * (`labelEndpointClearance`).
 */
function elementChargeRunClearOfBonds(
  ordinary: AtomLabelLayoutRun,
  drawingStyle: NativeDrawingStyle,
  bonds: readonly AtomLabelBondDirection[] | undefined,
  neighbourInk: readonly LayoutBounds[] = [],
  /** The label's other runs, its letters, which clip the bonds at its atom. */
  bodyRuns: readonly AtomLabelLayoutRun[] = []
): AtomLabelLayoutRun {
  if (!bonds?.length && !neighbourInk.length) return ordinary;
  atomLabelPlanningWork.signPlacements++;
  const size = atomLabelRunFontSize(ordinary, drawingStyle) ?? drawingStyle.atomLabelFontSizePx;
  let ascent = Number.NEGATIVE_INFINITY;
  let descent = Number.NEGATIVE_INFINITY;
  for (const character of ordinary.text) {
    const extent = atomLabelCharacterExtent(character);
    ascent = Math.max(ascent, extent.ascent);
    descent = Math.max(descent, extent.descent);
  }
  // Mirrored about the symbol's middle line: the sign's ink as far below it as it was above.
  const lowerY = -ordinary.y - size * (0.7 + descent - ascent);
  const neighbourGap = drawingStyle.atomLabelFontSizePx * 0.06;
  const handwriting = isPatrickHandFont(drawingStyle.atomLabelFontFamily);
  const moveSteps = 8;
  const largestMove = ATOM_LABEL_BOND_MARGIN_MAX_EM * drawingStyle.atomLabelFontSizePx;
  const step = largestMove / moveSteps;
  // Away from the middle line a sign may move twice as far as outward or both at once.
  const awaySteps = 2 * moveSteps;
  const largestAway = awaySteps * step;
  // The four places, each with its ink (measured when first needed: `atomLabelSingleRunInkBox`, or the run's box
  // where the ink is unknown) and a box holding that ink whatever the font (`atomLabelRunInkEnvelope`; handwriting
  // is always measured, so has none). A move shifts both.
  const places = [0, 1, 2, 3].map((place) => {
    const run: AtomLabelLayoutRun = place === 0 ? ordinary : {
      ...ordinary,
      ...(place % 2 === 1 ? { x: -ordinary.x, textAnchor: "end" as const } : {}),
      ...(place >= 2 ? { y: lowerY } : {})
    };
    let ink: LayoutBounds | undefined;
    let bondInk: LayoutBounds | undefined;
    let shapes: readonly AtomLabelClipShape[] | null | undefined;
    // The shapes a bond is clipped at (`atomLabelRunClipShapes`, through `signLabelLetterShapes`' cache, which holds
    // none where the run's ink is unknown); null where it is unknown.
    const shapesOf = () => shapes ??= (() => {
      const read = signLabelLetterShapes([run], drawingStyle);
      return read.length ? read : null;
    })();
    // What a bond keeps its gap from: the glyphs' own ink where known, as bond ends are clipped at it.
    const bondInkOf = () => bondInk ??= atomLabelSignGlyphInkBox(shapesOf()) ?? inkOf();
    const inkOf = () => ink ??= atomLabelSingleRunInkBox(run, drawingStyle) ?? (() => {
      const width = atomLabelRunWidth(run, drawingStyle);
      return { x: run.textAnchor === "end" ? run.x - width : run.x, y: run.y - size * 0.52, width, height: size * 1.04 };
    })();
    return { place, run, inkOf, bondInkOf, shapesOf, outer: handwriting ? undefined : atomLabelRunInkEnvelope(run, drawingStyle) };
  });
  // Every place's ink, moved as far as any move takes it: a band not within its gap of this blocks no place.
  let reachLeft = Number.POSITIVE_INFINITY;
  let reachTop = Number.POSITIVE_INFINITY;
  let reachRight = Number.NEGATIVE_INFINITY;
  let reachBottom = Number.NEGATIVE_INFINITY;
  for (const { inkOf, outer } of places) {
    const box = outer ?? inkOf();
    reachLeft = Math.min(reachLeft, box.x);
    reachTop = Math.min(reachTop, box.y);
    reachRight = Math.max(reachRight, box.x + box.width);
    reachBottom = Math.max(reachBottom, box.y + box.height);
  }
  // The letters' clip shapes (`signLabelLetterShapes`), read once for the bands and the bonds kept under the sign.
  let letters: readonly AtomLabelClipShape[] | undefined;
  const lettersOf = () => letters ??= signLabelLetterShapes(bodyRuns, drawingStyle);
  const bands = signBondBands(bonds ?? [], lettersOf, {
    x: reachLeft - largestMove, y: reachTop - largestAway,
    width: reachRight - reachLeft + 2 * largestMove, height: reachBottom - reachTop + 2 * largestAway
  }, drawingStyle);
  type Place = (typeof places)[number];
  // The least margin by which a place's ink, moved by (`dx`, `dy`), keeps every band's gap: at least 0 where clear.
  // A box apart from the band's box by its gap keeps it (a band kept at no gap, by any distance at all).
  const keeps = (box: LayoutBounds, band: SignBondBand, dx: number, dy: number) => {
    const apart = layoutBoundsGap(band.bounds, box, dx, dy);
    return apart > 0 && apart >= band.gap;
  };
  // One band's part of that: infinite where the place keeps its gap.
  const bandMarginAt = ({ bondInkOf, outer }: Place, band: SignBondBand, dx: number, dy: number): number => {
    atomLabelPlanningWork.signBandReads++;
    if (outer && keeps(outer, band, dx, dy)) return Number.POSITIVE_INFINITY;
    const ink = bondInkOf();
    if (keeps(ink, band, dx, dy)) return Number.POSITIVE_INFINITY;
    return boxSignBondBandDistance(ink.x + dx, ink.y + dy, ink.width, ink.height, band) - band.gap;
  };
  const marginAt = (place: Place, dx: number, dy: number): number => {
    let margin = Number.POSITIVE_INFINITY;
    for (const band of bands) margin = Math.min(margin, bandMarginAt(place, band, dx, dy));
    return margin;
  };
  const moved = ({ run }: Place, dx: number, dy: number): AtomLabelLayoutRun =>
    dx === 0 && dy === 0 ? run : { ...run, x: run.x + dx, y: run.y + dy };
  let clearOfBondsOnly: AtomLabelLayoutRun | undefined;
  // The least-bad place and move so far: off every other label's ink first (`apart`), then the largest margin,
  // then the widest gap to the nearest other label's ink, the earlier on a tie.
  interface LeastBad { place: Place; dx: number; dy: number; margin: number; apart: boolean; neighbourGap: number }
  let leastBad: LeastBad | undefined;
  const consider = (place: Place, dx: number, dy: number, margin: number) => {
    let gap = Number.POSITIVE_INFINITY;
    if (neighbourInk.length) {
      const ink = place.inkOf();
      for (const other of neighbourInk) gap = Math.min(gap, layoutBoundsGap(other, ink, dx, dy));
    }
    const candidate: LeastBad = { place, dx, dy, margin, apart: gap > 0, neighbourGap: gap };
    if (!leastBad || (candidate.apart !== leastBad.apart ? candidate.apart
      // Margins within 1e-9 px are a tie: the same depth read from a place and its mirror can differ in the last bit.
      : Math.abs(candidate.margin - leastBad.margin) > 1e-9 ? candidate.margin > leastBad.margin
        : candidate.neighbourGap > leastBad.neighbourGap)) {
      leastBad = candidate;
    }
  };
  // Both places after the symbol, raised then lowered, before either place before it: the first clear of the bonds
  // and of the other labels' ink, else (`clearOfBondsOnly`) the first clear of the bonds alone. Whether any place
  // clears the bonds (`clearedAny`) does not depend on the other labels' ink.
  let clearedAny = false;
  const placeInTurn = (): AtomLabelLayoutRun | undefined => {
    for (const place of [places[0]!, places[2]!, places[1]!, places[3]!]) {
      // Away from the symbol's middle line, outward from the symbol, and both at once.
      const away = place.place >= 2 ? 1 : -1;
      const outward = place.place % 2 === 1 ? -1 : 1;
      let dx = 0;
      let dy = 0;
      const margin = marginAt(place, 0, 0);
      if (margin < 0) {
        consider(place, dx, dy, margin);
        // A move changes the margin by at most its own length, so none shorter than the shortfall can clear it.
        let cleared = false;
        for (let k = Math.max(1, Math.ceil(-margin / step - 1e-9)); !cleared && k <= awaySteps; k++) {
          const length = k * step;
          const tries: (readonly [number, number])[] = k <= moveSteps
            ? [[0, away * length], [outward * length, 0], [outward * length * Math.SQRT1_2, away * length * Math.SQRT1_2]]
            : [[0, away * length]];
          for (const [tryX, tryY] of tries) {
            const tried = marginAt(place, tryX, tryY);
            if (tried >= 0) {
              dx = tryX;
              dy = tryY;
              cleared = true;
              break;
            }
            consider(place, tryX, tryY, tried);
          }
        }
        if (!cleared) continue;
      }
      clearedAny = true;
      const ink = place.inkOf();
      if (neighbourInk.every((other) => layoutBoundsGap(other, ink, dx, dy) >= neighbourGap)) return moved(place, dx, dy);
      clearOfBondsOnly ??= moved(place, dx, dy);
    }
    return undefined;
  };
  // Beside the symbol (#655 b r27): the raised place after it, unmoved, is kept wherever its ink clears each of its own
  // atom's bonds by half a line width (`atomLabelBondMinimumGapPx`, the least gap a bond end keeps from the letters)
  // and every other atom's bond by its whole gap, and keeps 0.06 em from the other labels' ink. The owner's
  // own ACS 1996 nitrobenzene sets N's "+" there, beside the letter at its upper right, a little nearer its rising N-O
  // than the label's whole bond gap: through r26 the sign moved out or up from such a bond by that whole gap. Where the
  // place would touch a bond it is never kept: the rules below move the sign as before. Against its own atom's bonds
  // that do not leave up and to the right, which pass the place only by its lower or left side near the letters, the
  // place is read by the sign's own rounded glyph ink (`signGlyphShapesMeetBand`) where that is known, not by the box
  // enclosing it, whose corners a "+" leaves empty (#655 b r28: a nitro N's "+" with its =O leaving down and to the
  // right at -24 degrees was lifted only because that box's lower left corner met the =O's path). A bond leaving up and
  // to the right runs toward the place, and another atom's bond may pass it anywhere: against those the box is read as
  // before, so a sign at the end of such a line, on its course, still moves.
  {
    const raised = places[0]!;
    const least = atomLabelBondMinimumGapPx(drawingStyle);
    const shapes = raised.shapesOf();
    const glyphs = shapes?.some((shape) => shape.radii) ? shapes : undefined;
    let beside = true;
    for (const band of bands) {
      const gap = band.passing ? band.gap : Math.min(band.gap, least);
      atomLabelPlanningWork.signBandReads++;
      const ink = raised.bondInkOf();
      const apart = layoutBoundsGap(band.bounds, ink, 0, 0);
      if (apart > 0 && apart >= gap) continue;
      if (glyphs && !band.passing && !band.ownRising ? signGlyphShapesMeetBand(glyphs, band, gap)
        : boxSignBondBandDistance(ink.x, ink.y, ink.width, ink.height, band) - gap < 0) {
        beside = false;
        break;
      }
    }
    if (beside) {
      const ink = raised.inkOf();
      if (neighbourInk.every((other) => layoutBoundsGap(other, ink, 0, 0) >= neighbourGap)) return ordinary;
    }
  }
  // Where only its own atom's bonds leaving up and to its right reach the raised place after the symbol, the sign rises
  // clear of them if a rise alone does, as the places below raise it over such a bond leaving level to the right, so a
  // bond just above level is read as a level one is. Otherwise the places are tried in turn below, with those bonds
  // read: it is never left over them (#655 b r18).
  {
    const raised = places[0]!;
    // The bonds (a bond kept at its gap only past the letters is two bands), and the place's margin from the others.
    let rising = false;
    let others = Number.POSITIVE_INFINITY;
    for (const band of bands) {
      if (!band.ownRising) others = Math.min(others, bandMarginAt(raised, band, 0, 0));
      else rising = true;
    }
    if (rising && others >= 0) {
      // The margin from every band, and whether a rise is worth trying. A band a box moving straight up meets, it
      // meets over one stretch of the way (both are convex): one blocking the place both unmoved and risen the most
      // blocks every rise between, and no rise is tried.
      let margin = others;
      let blockedThroughout = false;
      for (const band of bands) {
        if (!band.ownRising) continue;
        const bandMargin = bandMarginAt(raised, band, 0, 0);
        margin = Math.min(margin, bandMargin);
        if (!blockedThroughout && bandMargin < 0 && bandMarginAt(raised, band, 0, -awaySteps * step) < 0) blockedThroughout = true;
      }
      const clearOfNeighbours = (dy: number) => {
        const ink = raised.inkOf();
        return neighbourInk.every((other) => layoutBoundsGap(other, ink, 0, dy) >= neighbourGap);
      };
      for (let k = Math.max(1, Math.ceil(-margin / step - 1e-9)); !blockedThroughout && margin < 0 && k <= awaySteps; k++) {
        if (marginAt(raised, 0, -k * step) < 0) continue;
        if (clearOfNeighbours(-k * step)) return moved(raised, 0, -k * step);
        break;
      }
    }
  }
  const placed = placeInTurn();
  if (placed) return placed;
  // Where none of the four places clears the bonds even moved (#655 b r17: an "N+" between two level bonds, as in an
  // azide, whose sign fell back into one of them and cut it under its floor), the sign tries two more free sides of its
  // letters: centred over them, its ink the sign's own gap above their ink, then under them, each moved away from them
  // or across by the same steps. Tried only here, so a sign any of the four places clears goes where it always went.
  if (!clearedAny && bonds?.length) {
    const over = signPlaceOverOrUnderLetters(ordinary, places[0]!.bondInkOf(), lettersOf(), bonds, lettersOf, neighbourInk,
      neighbourGap, drawingStyle, { step, moveSteps, awaySteps });
    if (over) return over;
  }
  const fallback = leastBad as LeastBad | undefined;
  return clearOfBondsOnly ?? (fallback ? moved(fallback.place, fallback.dx, fallback.dy) : ordinary);
}

/**
 * A sign's place centred over its label's letters (then under them), for `elementChargeRunClearOfBonds` where none of
 * its four places beside the letters clears the bonds: `ink` is the sign's glyph ink at its ordinary place, which the
 * place moves; its ink keeps the sign's own gap from the letters (`ATOM_LABEL_CHARGE_SIGN_INK_GAP_EM`, as after them).
 * Each place may move away from the letters by up to `awaySteps` steps, or across by up to `moveSteps`, and is taken at
 * the least move whose ink keeps every bond band's gap (`signBondBands`, read over these places' reach) and 0.06 em
 * (`neighbourGap`) from the other labels' ink, over before under; where no move does, at the least move clear of the
 * bonds whose ink does not touch any other label's ink (#655 b r18: in r17 the first move clear of the bonds was kept
 * even where it overlapped another label). Undefined where none is, or the letters' ink is unknown: the least-bad
 * place (`elementChargeRunClearOfBonds`), which keeps off the other labels first, is taken instead.
 */
function signPlaceOverOrUnderLetters(
  ordinary: AtomLabelLayoutRun,
  ink: LayoutBounds,
  letters: readonly AtomLabelClipShape[],
  bonds: readonly AtomLabelBondDirection[],
  lettersOf: () => readonly AtomLabelClipShape[],
  neighbourInk: readonly LayoutBounds[],
  neighbourGap: number,
  drawingStyle: NativeDrawingStyle,
  moves: { step: number; moveSteps: number; awaySteps: number }
): AtomLabelLayoutRun | undefined {
  if (!letters.length) return undefined;
  const letterBox = enclosingBounds(letters.map((shape) => shape.box));
  const gap = ATOM_LABEL_CHARGE_SIGN_INK_GAP_EM[atomLabelChargeSignOf(ordinary.text)] * drawingStyle.atomLabelFontSizePx;
  const dx = letterBox.x + letterBox.width / 2 - (ink.x + ink.width / 2);
  const sides = [-1, 1].map((side) => ({
    side,
    dx,
    dy: side < 0 ? letterBox.y - gap - (ink.y + ink.height) : letterBox.y + letterBox.height + gap - ink.y
  }));
  const across = moves.moveSteps * moves.step;
  const away = moves.awaySteps * moves.step;
  const reachTop = Math.min(...sides.map(({ dy }) => ink.y + dy)) - away;
  const reachBottom = Math.max(...sides.map(({ dy }) => ink.y + ink.height + dy)) + away;
  const bands = signBondBands(bonds, lettersOf, {
    x: ink.x + dx - across, y: reachTop, width: ink.width + 2 * across, height: reachBottom - reachTop
  }, drawingStyle);
  const clear = (moveX: number, moveY: number) => bands.every((band) => {
    const apart = layoutBoundsGap(band.bounds, ink, moveX, moveY);
    if (apart > 0 && apart >= band.gap) return true;
    return boxSignBondBandDistance(ink.x + moveX, ink.y + moveY, ink.width, ink.height, band) - band.gap >= 0;
  });
  // Clear of the bonds and off every other label's ink, though nearer one than its gap.
  let offLabels: AtomLabelLayoutRun | undefined;
  for (const { side, dx: placeX, dy: placeY } of sides) {
    for (let k = 0; k <= moves.awaySteps; k++) {
      const length = k * moves.step;
      const tries: (readonly [number, number])[] = k === 0 ? [[0, 0]]
        : k <= moves.moveSteps ? [[0, side * length], [length, 0], [-length, 0]] : [[0, side * length]];
      for (const [tryX, tryY] of tries) {
        const moveX = placeX + tryX;
        const moveY = placeY + tryY;
        if (!clear(moveX, moveY)) continue;
        let nearest = Number.POSITIVE_INFINITY;
        for (const other of neighbourInk) nearest = Math.min(nearest, layoutBoundsGap(other, ink, moveX, moveY));
        const run = { ...ordinary, x: ordinary.x + moveX, y: ordinary.y + moveY };
        if (nearest >= neighbourGap) return run;
        if (nearest > 0) offLabels ??= run;
      }
    }
  }
  return offLabels;
}

/**
 * A sign run's ink as its glyphs' own ink boxes enclose it, from its clip shapes (`shapes`, its
 * `atomLabelRunClipShapes`, null where unknown), where those are its glyphs' (a regular upright Arial/Helvetica
 * label): the sign is kept from a bond by the ink the bond ends are clipped at, not by its run's taller advance box.
 * Undefined elsewhere.
 */
function atomLabelSignGlyphInkBox(shapes: readonly AtomLabelClipShape[] | null): LayoutBounds | undefined {
  return shapes?.some((shape) => shape.radii) ? enclosingBounds(shapes.map((shape) => shape.box)) : undefined;
}

/**
 * The bands a sign keeps clear of (`elementChargeRunClearOfBonds`), each with its gap. A bond passing near the
 * label is one band from end to end at its gap. A bond at the label's atom is clipped by the label's letters
 * (`bodyRuns`), so it draws ink only past them: its band from where the letters' ink, across the band, ends
 * along it (as `atomLabelBondEndClearance` reads that ink) is kept at its gap, and the whole band from the atom
 * at none, so the sign never sits on the bond's path even where no ink is drawn. Where the letters' ink is
 * unknown, or the band misses it, the whole band is kept at its gap.
 */
function signBondBands(
  bonds: readonly AtomLabelBondDirection[],
  /** The label's letters' clip shapes (`signLabelLetterShapes` of `bodyRuns`), read where a bond is at its atom. */
  lettersOf: () => readonly AtomLabelClipShape[],
  /** Where every place the sign may take lies: a band not within its gap of this is left out. */
  reach: LayoutBounds,
  drawingStyle: NativeDrawingStyle
): SignBondBand[] {
  const defaultGap = atomLabelBondGapPx(drawingStyle, drawingStyle);
  const bands: SignBondBand[] = [];
  const add = (bond: AtomLabelBondDirection, from: LayoutPoint, length: number, gap: number) => {
    const band = signBondBand(bond, from, length, gap, reach);
    if (!band) return;
    atomLabelPlanningWork.signBands++;
    // A bond of the label's own atom leaving up and to the right, through the sign's raised place after its symbol.
    if (!bond.passing && bond.x > 0 && bond.y < 0) band.ownRising = bond;
    if (bond.passing) band.passing = true;
    bands.push(band);
  };
  for (const bond of bonds) {
    const gap = bond.gapPx ?? defaultGap;
    const from = bond.from ?? { x: 0, y: 0 };
    const length = bond.length ?? 1e4;
    // Plainly out of reach of every place, however its letters clip it.
    if (!signBondBandWithin(bond, from, length, gap, reach)) continue;
    let inkFrom = 0;
    if (!bond.passing) {
      for (const shape of lettersOf()) {
        const relative = { ...shape, box: { ...shape.box, x: shape.box.x - from.x, y: shape.box.y - from.y } };
        inkFrom = Math.max(inkFrom, bandReachIntoClipShape(relative, bond, -bond.halfWidth, bond.halfWidth));
      }
    }
    if (!(inkFrom > 0)) {
      add(bond, from, length, gap);
      continue;
    }
    add(bond, from, length, 0);
    if (inkFrom < length) add(bond, { x: from.x + bond.x * inkFrom, y: from.y + bond.y * inkFrom }, length - inkFrom, gap);
  }
  return bands;
}

/** A bond's band as a sign is kept from it: its path from (`fromX`, `fromY`) along (`ux`, `uy`) for `length`,
 * `halfWidth` either side, the box enclosing it, and the gap to keep. */
interface SignBondBand {
  fromX: number;
  fromY: number;
  ux: number;
  uy: number;
  length: number;
  halfWidth: number;
  bounds: LayoutBounds;
  gap: number;
  /** The bond, where it is one of the label's own atom leaving up and to the right (`elementChargeRunClearOfBonds` first
   * tries raising the sign clear of it alone). */
  ownRising?: AtomLabelBondDirection;
  /** Set for a bond not at the label's atom (`AtomLabelBondDirection.passing`). */
  passing?: boolean;
}

/** Runs' clip shapes (`atomLabelRunClipShapes`) by font and runs, worked out once each: a label's sign reads its
 * letters' and its own for every charged label, and most of those are the same few glyphs at one style. */
const signLetterShapes = new Map<string, readonly AtomLabelClipShape[]>();

function signLabelLetterShapes(runs: readonly AtomLabelLayoutRun[], drawingStyle: NativeDrawingStyle): readonly AtomLabelClipShape[] {
  if (!runs.length) return [];
  const key = [drawingStyle.atomLabelFontFamily, drawingStyle.atomLabelFontSizePx, drawingStyle.atomLabelFontWeight,
    drawingStyle.atomLabelFontStyle, atomLabelOvalClippingEnabled(),
    ...runs.map((run) => `${run.text}\u0000${run.script}\u0000${run.x}\u0000${run.y}\u0000${run.textAnchor}`)].join("\u0001");
  let shapes = signLetterShapes.get(key);
  if (!shapes) {
    if (signLetterShapes.size >= 256) signLetterShapes.clear();
    shapes = atomLabelRunClipShapes(runs, drawingStyle) ?? [];
    signLetterShapes.set(key, shapes);
  }
  return shapes;
}

/** Whether a band (`signBondBand`) comes within its gap of the box `reach` (at a gap of 0, meets it), read from the box
 * enclosing it. */
function signBondBandWithin(bond: AtomLabelBondDirection, from: LayoutPoint, length: number, gap: number, reach: LayoutBounds): boolean {
  const acrossX = Math.abs(bond.y * bond.halfWidth);
  const acrossY = Math.abs(bond.x * bond.halfWidth);
  const toX = from.x + bond.x * length;
  const toY = from.y + bond.y * length;
  const dx = Math.max(0, Math.min(from.x, toX) - acrossX - (reach.x + reach.width), reach.x - (Math.max(from.x, toX) + acrossX));
  const dy = Math.max(0, Math.min(from.y, toY) - acrossY - (reach.y + reach.height), reach.y - (Math.max(from.y, toY) + acrossY));
  // At a gap of 0 a band that meets `reach` is kept, as `signBondBand` keeps it.
  return gap > 0 ? dx * dx + dy * dy < gap * gap : dx * dx + dy * dy <= 0;
}

function signBondBandBounds(bond: AtomLabelBondDirection, from: LayoutPoint, length: number): LayoutBounds {
  const acrossX = Math.abs(bond.y * bond.halfWidth);
  const acrossY = Math.abs(bond.x * bond.halfWidth);
  const toX = from.x + bond.x * length;
  const toY = from.y + bond.y * length;
  const left = Math.min(from.x, toX) - acrossX;
  const top = Math.min(from.y, toY) - acrossY;
  return { x: left, y: top, width: Math.max(from.x, toX) + acrossX - left, height: Math.max(from.y, toY) + acrossY - top };
}

/**
 * The band of `bond` (`AtomLabelBondDirection`): `halfWidth` either side of its path's direction from `from` for
 * `length`, kept at `gap`; undefined where it does not come within that gap of `reach` (at a gap of 0, where it
 * does not meet `reach`).
 */
function signBondBand(bond: AtomLabelBondDirection, from: LayoutPoint, length: number, gap: number, reach: LayoutBounds): SignBondBand | undefined {
  const bounds = signBondBandBounds(bond, from, length);
  const distance = layoutBoundsDistance(bounds, reach);
  if (!(gap > 0 ? distance < gap : distance <= 0)) return undefined;
  return { fromX: from.x, fromY: from.y, ux: bond.x, uy: bond.y, length, halfWidth: bond.halfWidth, bounds, gap };
}

/**
 * The distance between the box (`left`, `top`, `width`, `height`) and a band's ink (`SignBondBand`): the shortest
 * between them where they are apart, zero where they touch, and where they overlap minus how deep (the least
 * overlap along any of the four axes that could part them: the box's sides and the band's).
 */
function boxSignBondBandDistance(left: number, top: number, width: number, height: number, band: SignBondBand): number {
  const { fromX, fromY, ux, uy, length, halfWidth, bounds } = band;
  const right = left + width;
  const bottom = top + height;
  const centreX = left + width / 2 - fromX;
  const centreY = top + height / 2 - fromY;
  const along = centreX * ux + centreY * uy;
  const alongHalf = (width * Math.abs(ux) + height * Math.abs(uy)) / 2;
  const across = centreY * ux - centreX * uy;
  const acrossHalf = (width * Math.abs(uy) + height * Math.abs(ux)) / 2;
  const depth = Math.min(
    Math.min(right, bounds.x + bounds.width) - Math.max(left, bounds.x),
    Math.min(bottom, bounds.y + bounds.height) - Math.max(top, bounds.y),
    Math.min(along + alongHalf, length) - Math.max(along - alongHalf, 0),
    Math.min(across + acrossHalf, halfWidth) - Math.max(across - acrossHalf, -halfWidth)
  );
  if (depth > 0) return -depth;
  // Apart, or touching: the least distance from a corner of either to the other.
  let least = Number.POSITIVE_INFINITY;
  for (let corner = 0; corner < 4; corner++) {
    const x = (corner & 1 ? right : left) - fromX;
    const y = (corner & 2 ? bottom : top) - fromY;
    const a = x * ux + y * uy;
    const c = y * ux - x * uy;
    least = Math.min(least, Math.hypot(Math.max(0, -a, a - length), Math.max(0, Math.abs(c) - halfWidth)));
    const pointX = fromX + (corner & 1 ? length : 0) * ux - (corner & 2 ? halfWidth : -halfWidth) * uy;
    const pointY = fromY + (corner & 1 ? length : 0) * uy + (corner & 2 ? halfWidth : -halfWidth) * ux;
    least = Math.min(least, Math.hypot(Math.max(0, left - pointX, pointX - right), Math.max(0, top - pointY, pointY - bottom)));
  }
  return least;
}

/**
 * Whether a sign's glyph shapes (`atomLabelRunClipShapes`: rounded boxes for a regular upright Arial/Helvetica sign),
 * each grown by `gap` all round, meet a band (`SignBondBand`: its path from its start for its length, `halfWidth`
 * either side), that is whether the sign's own ink comes nearer the band than `gap`. Read through
 * `bandReachIntoClipShape` both ways along the band: a convex shape meets the band where it meets the band's strip
 * between its two ends. `boxSignBondBandDistance` reads the box enclosing the shapes instead, whose corners a rounded
 * glyph leaves empty.
 */
function signGlyphShapesMeetBand(shapes: readonly AtomLabelClipShape[], band: SignBondBand, gap: number): boolean {
  const forward = { x: band.ux, y: band.uy };
  const back = { x: -band.ux, y: -band.uy };
  for (const shape of shapes) {
    const relative = { ...shape, box: { ...shape.box, x: shape.box.x - band.fromX, y: shape.box.y - band.fromY } };
    const far = bandReachIntoClipShape(relative, forward, -band.halfWidth, band.halfWidth, gap);
    if (!(far > 0)) continue;
    // Back along the band its left normal is reversed; the band's strip is symmetric about its path.
    const near = -bandReachIntoClipShape(relative, back, -band.halfWidth, band.halfWidth, gap);
    if (near < band.length) return true;
  }
  return false;
}

/**
 * "HO", "H2N", "H3C": a hydrogen count drawn before its element, as `atomDisplayLabelPlacement`
 * writes it for a bond on the right. The element stays centred on the atom and the hydrogens,
 * with their subscript count, sit to its left.
 */
function leadingImplicitHydrogenElement(label: string): { element: NativeElementSymbol; count: string } | undefined {
  const { body } = splitAtomLabelCharge(label);
  const match = body.match(/^H(\d*)([A-Z][a-z]?)$/);
  if (!match?.[2] || match[2] === "H" || match[1]?.startsWith("0") || match[1] === "1") {
    return undefined;
  }

  const element = nativeElementFromAtomLabel(match[2]);
  return element ? { element, count: match[1] ?? "" } : undefined;
}

function leadingImplicitHydrogenAtomLabelLayout(
  element: NativeElementSymbol,
  count: string,
  chargeRun: AtomLabelRun | undefined,
  drawingStyle: NativeDrawingStyle
): AtomLabelLayout {
  const hydrogenRun: AtomLabelRun = { text: "H", script: "normal" };
  const countRun: AtomLabelRun | undefined = count ? { text: count, script: "subscript" } : undefined;
  const elementRun: AtomLabelRun = { text: element, script: "normal" };
  const labelFontSize = drawingStyle.atomLabelFontSizePx;
  // The trailing "OH", "NH2" the centred layout draws keeps the H in one text run with its element,
  // so the font sets the two letters by their advance widths with no space between. Lay the leading
  // runs out the same way, each ending where the next glyph's advance begins (`atomLabelRunAdvance`)
  // with nothing added, so "HO" is exactly as tight as "OH" and "H2N" as "NH2". A fixed half-width
  // floor and an extra 0.12 em gap here once drew "H O".
  const elementAdvance = atomLabelRunAdvance(elementRun, drawingStyle);
  const elementHalfWidth = Math.max(atomLabelRunWidth(elementRun, drawingStyle), elementAdvance) / 2;
  const hydrogenWidth = Math.max(atomLabelRunWidth(hydrogenRun, drawingStyle), atomLabelRunAdvance(hydrogenRun, drawingStyle));
  const baseHalfHeight = labelFontSize * 0.54;
  let top = -baseHalfHeight;
  let bottom = baseHalfHeight;
  const runs: AtomLabelLayoutRun[] = [];
  let hydrogenRight = -elementAdvance / 2;
  if (countRun) {
    // The count sits between H and the element at the trailing "CH3"'s subscript size and drop.
    const countFontSize = atomLabelRunFontSize(countRun, drawingStyle) ?? labelFontSize;
    const countRight = hydrogenRight;
    const y = atomLabelScriptOffsetY(countRun.script, drawingStyle);
    runs.push({ ...countRun, x: countRight, y, textAnchor: "end" });
    top = Math.min(top, y - countFontSize * 0.52);
    bottom = Math.max(bottom, y + countFontSize * 0.52);
    hydrogenRight = countRight - atomLabelRunAdvance(countRun, drawingStyle);
  }
  runs.unshift({
    ...hydrogenRun,
    x: hydrogenRight,
    y: 0,
    textAnchor: "end"
  });
  runs.push({
    ...elementRun,
    x: 0,
    y: 0,
    textAnchor: "middle"
  });
  let left = hydrogenRight - hydrogenWidth;
  let right = elementHalfWidth;

  if (chargeRun) {
    const fontSize = atomLabelRunFontSize(chargeRun, drawingStyle) ?? drawingStyle.atomLabelFontSizePx;
    const width = atomLabelRunWidth(chargeRun, drawingStyle);
    const x = right + drawingStyle.atomLabelFontSizePx * 0.08;
    const y = atomLabelChargeSignRunY(drawingStyle, chargeRun.text);
    runs.push({
      ...chargeRun,
      x,
      y,
      textAnchor: "start"
    });
    right = x + width;
    top = Math.min(top, y - fontSize * 0.52);
    bottom = Math.max(bottom, y + fontSize * 0.52);
  }

  const horizontalShift = drawingStyle.atomLabelAlignment === "left"
    ? -left
    : drawingStyle.atomLabelAlignment === "right"
      ? -right
      : 0;
  const padding = drawingStyle.atomLabelPaddingPx;
  return {
    bounds: {
      x: left + horizontalShift - padding,
      y: top - padding,
      width: right - left + padding * 2,
      height: bottom - top + padding * 2
    },
    runs: horizontalShift === 0
      ? runs
      : runs.map((run) => ({ ...run, x: run.x + horizontalShift }))
  };
}

function atomLabelScriptOffsetY(script: AtomLabelScript, drawingStyle: NativeDrawingStyle): number {
  return script === "subscript"
    ? drawingStyle.atomLabelFontSizePx * 0.34
    : script === "superscript"
      ? -drawingStyle.atomLabelFontSizePx * 0.42
      : 0;
}

/**
 * A group label on one line with its first or last `anchor.length` characters centred on the atom.
 * The run holding them is drawn from the atom outward (text-anchor "start" for a bond on the left,
 * "end" for one on the right), so only those glyphs' width decides where the atom falls inside the
 * label; the other runs follow, each placed by its glyphs' advance widths (`atomLabelRunAdvance`).
 * Undefined when the anchor characters are not a normal-script run's end.
 */
function anchoredAtomLabelLayout(
  bodyRuns: readonly AtomLabelRun[],
  chargeRun: AtomLabelRun | undefined,
  anchor: AtomLabelAnchor,
  drawingStyle: NativeDrawingStyle
): AtomLabelLayout | undefined {
  const fontSize = drawingStyle.atomLabelFontSizePx;
  const fromStart = anchor.side === "start";
  const anchorRun = fromStart ? bodyRuns[0] : bodyRuns[bodyRuns.length - 1];
  if (!anchorRun || anchorRun.script !== "normal" || anchor.length < 1 || anchor.length > anchorRun.text.length) {
    return undefined;
  }
  const anchorText = fromStart ? anchorRun.text.slice(0, anchor.length) : anchorRun.text.slice(-anchor.length);
  const half = atomLabelRunAdvance({ text: anchorText, script: "normal" }, drawingStyle) / 2;
  // Advance widths already hold the glyphs' side bearings; a hair more where the script changes.
  const gap = fontSize * 0.02;
  let top = -fontSize * 0.54;
  let bottom = fontSize * 0.54;
  const place = (run: AtomLabelRun, x: number, textAnchor: "start" | "end"): AtomLabelLayoutRun => {
    const y = atomLabelScriptOffsetY(run.script, drawingStyle);
    const runFontSize = atomLabelRunFontSize(run, drawingStyle) ?? fontSize;
    top = Math.min(top, y - runFontSize * 0.52);
    bottom = Math.max(bottom, y + runFontSize * 0.52);
    return { ...run, x, y, textAnchor };
  };
  const runs: AtomLabelLayoutRun[] = [];
  let left: number;
  let right: number;
  if (fromStart) {
    left = -half;
    let cursor = -half;
    for (const run of bodyRuns) {
      runs.push(place(run, cursor, "start"));
      cursor += atomLabelRunAdvance(run, drawingStyle) + gap;
    }
    right = cursor - gap;
  } else {
    right = half;
    let cursor = half;
    for (const run of [...bodyRuns].reverse()) {
      runs.unshift(place(run, cursor, "end"));
      cursor -= atomLabelRunAdvance(run, drawingStyle) + gap;
    }
    left = cursor + gap;
  }
  const padding = drawingStyle.atomLabelPaddingPx;
  const bond = !fromStart && chargeRun ? anchor.chargeClearOfBond : undefined;
  const bodyBounds = { x: left - padding, y: top - padding, width: right - left + padding * 2, height: bottom - top + padding * 2 };
  let chargeBounds: AtomLabelLayout["chargeBounds"];
  if (chargeRun) {
    // As in the centred layouts: raised after the label's right end.
    const chargeFontSize = atomLabelRunFontSize(chargeRun, drawingStyle) ?? fontSize;
    const advance = atomLabelRunAdvance(chargeRun, drawingStyle);
    let x = right + fontSize * 0.08;
    let y = atomLabelChargeSignRunY(drawingStyle, chargeRun.text);
    if (bond) {
      ({ x, y } = terminalAmmoniumChargePosition(runs, chargeRun, { x, y }, bond, drawingStyle));
    }
    runs.push({ ...chargeRun, x, y, textAnchor: "start" });
    top = Math.min(top, y - chargeFontSize * 0.52);
    bottom = Math.max(bottom, y + chargeFontSize * 0.52);
    left = Math.min(left, x);
    right = bond ? Math.max(right, x + advance) : x + advance;
    chargeBounds = { x, y: y - chargeFontSize * 0.52, width: advance, height: chargeFontSize * 1.04 };
  }
  return {
    bounds: {
      x: left - padding,
      y: top - padding,
      width: right - left + padding * 2,
      height: bottom - top + padding * 2
    },
    runs,
    ...(bond ? { bodyBounds, chargeBounds } : {})
  };
}

/**
 * Where a terminal ammonium's "+" goes in "H3N+" drawn with its bond on the right
 * (`AtomLabelAnchor.chargeClearOfBond`). The bond is always taken as at least a band as wide as a
 * default bold bond along `bond`; where the molecule is known, every stroke the bond actually draws
 * (`bond.strokes`: both lines of a double, all three of a triple, a bold band at its resolved width)
 * must be cleared as well. Each is cleared by its ink's half-width plus a small gap. The sign keeps its
 * ordinary place, raised after N, where every stroke misses its ink (a bond heading lower right). Where
 * one does not, the sign is lifted just clear of the highest stroke, still above the start of the bond,
 * if the bottom of its ink then still lies at least 0.05 em below the top of the letters' ink, so it stays
 * a superscript beside them (a bond running right, the reported case). Otherwise (a bond heading
 * upper right, or a multiple or wide bond that would need more lift) it moves to the free corner above
 * and to the left of N, toward the label body: its ink a gap above the body's and ending a gap short of
 * the leftmost stroke's ink, where no bond leaving the atom to the right can reach it. Ink is the glyph
 * extent the collision boxes use (`atomLabelCharacterExtent`).
 */
function terminalAmmoniumChargePosition(
  bodyRuns: readonly AtomLabelLayoutRun[],
  chargeRun: AtomLabelRun,
  ordinary: LayoutPoint,
  bond: NonNullable<AtomLabelAnchor["chargeClearOfBond"]>,
  drawingStyle: NativeDrawingStyle
): LayoutPoint {
  const fontSize = drawingStyle.atomLabelFontSizePx;
  const size = atomLabelRunFontSize(chargeRun, drawingStyle) ?? fontSize;
  const advance = atomLabelRunAdvance(chargeRun, drawingStyle);
  const extent = (text: string) => {
    const extents = [...text].map(atomLabelCharacterExtent);
    return { ascent: Math.max(...extents.map((entry) => entry.ascent)), descent: Math.max(...extents.map((entry) => entry.descent)) };
  };
  const sign = extent(chargeRun.text);
  const gap = fontSize * 0.06;
  const reach = fontSize * 10;
  // A label with a set background draws a halo that knocks the bond out half its stroke width beyond the
  // glyph (`atomLabelHaloWidthPx`), so its glyph must keep that much further from every stroke's ink. A
  // label without one (the default: `AtomLabelPlan.backgroundVisible`) draws none and reserves nothing.
  const haloReach = drawingStyle.atomLabelBackgroundColor === "transparent" ? 0 : atomLabelHaloWidthPx(drawingStyle) / 2;
  // Each stroke as a centre line and the distance the sign's ink must keep from it.
  const strokes = [
    { a: { x: 0, y: 0 }, b: { x: bond.x * reach, y: bond.y * reach },
      clearance: Math.max(drawingStyle.bondStrokeWidthPx, drawingStyle.bondBoldWidthPx) / 2 + gap + haloReach },
    ...(bond.strokes ?? []).map((stroke) => ({ a: { x: stroke.x1, y: stroke.y1 }, b: { x: stroke.x2, y: stroke.y2 },
      clearance: stroke.halfWidth + gap + haloReach }))
  ];
  const bodyInkTop = Math.min(...bodyRuns.map((run) => {
    const runSize = atomLabelRunFontSize(run, drawingStyle) ?? fontSize;
    return run.y + runSize * (0.35 - extent(run.text).ascent);
  }));
  const clear = (at: LayoutPoint) => {
    const box = { x: at.x, y: at.y + size * (0.35 - sign.ascent), width: advance, height: size * (sign.ascent + sign.descent) };
    return strokes.every((stroke) => segmentBoxDistance(stroke.a, stroke.b, box) >= stroke.clearance);
  };
  if (clear(ordinary)) {
    return ordinary;
  }
  if (bond.x > 0) {
    // Each stroke runs along the bond. The highest band's upper edge over the sign's width, and the
    // sign lifted so its ink ends there.
    const slope = bond.y / bond.x;
    const bandTop = Math.min(...strokes.map((stroke) => {
      const lineY = (x: number) => stroke.a.y + slope * (x - stroke.a.x);
      return Math.min(lineY(ordinary.x), lineY(ordinary.x + advance)) - stroke.clearance / bond.x;
    })) - 1e-6;
    const lifted = { x: ordinary.x, y: Math.min(ordinary.y, bandTop - size * (0.35 + sign.descent)) };
    // Still a superscript beside the letters: the bottom of its ink at least 0.05 em below the top of theirs.
    if (lifted.y + size * (0.35 + sign.descent) >= bodyInkTop + fontSize * 0.05 && clear(lifted)) {
      return lifted;
    }
  }
  // A gap short of the leftmost stroke's ink: its nearer end, less its clearance.
  const strokesLeft = Math.min(...strokes.map((stroke) => Math.min(stroke.a.x, stroke.b.x) - stroke.clearance));
  return {
    x: strokesLeft - advance,
    y: bodyInkTop - gap - size * (0.35 + sign.descent)
  };
}

/** The distance from segment a–b to an axis-aligned box: zero where they meet. */
function segmentBoxDistance(a: LayoutPoint, b: LayoutPoint, box: { x: number; y: number; width: number; height: number }): number {
  // Clip the segment to the box (Liang–Barsky); any part left inside means they meet.
  let low = 0;
  let high = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  for (const [p, q] of [[-dx, a.x - box.x], [dx, box.x + box.width - a.x], [-dy, a.y - box.y], [dy, box.y + box.height - a.y]] as const) {
    if (p === 0) {
      if (q < 0) { low = 1; high = 0; break; }
      continue;
    }
    const t = q / p;
    if (p < 0) low = Math.max(low, t);
    else high = Math.min(high, t);
  }
  if (low <= high) return 0;
  const toBox = (point: LayoutPoint) => Math.hypot(
    Math.max(box.x - point.x, 0, point.x - box.x - box.width),
    Math.max(box.y - point.y, 0, point.y - box.y - box.height)
  );
  const squared = dx * dx + dy * dy;
  const toSegment = (point: LayoutPoint) => {
    const t = squared === 0 ? 0 : Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / squared));
    return Math.hypot(point.x - a.x - t * dx, point.y - a.y - t * dy);
  };
  return Math.min(toBox(a), toBox(b), ...[
    { x: box.x, y: box.y }, { x: box.x + box.width, y: box.y },
    { x: box.x, y: box.y + box.height }, { x: box.x + box.width, y: box.y + box.height }
  ].map(toSegment));
}

function atomLabelParts(label: string): { bodyRuns: AtomLabelRun[]; chargeRun?: AtomLabelRun } {
  const { body, charge } = splitAtomLabelCharge(label);
  const runs = Array.from(body).reduce<AtomLabelRun[]>((currentRuns, character) => {
    const script = atomLabelScript(character);
    const previous = currentRuns[currentRuns.length - 1];
    if (previous?.script === script) {
      previous.text += character;
      return currentRuns;
    }

    currentRuns.push({ text: character, script });
    return currentRuns;
  }, []);
  // Digits BEFORE the first symbol are a mass number (a typed "13C", "2H"), and a mass number
  // sits top-left as a superscript; only a count after a symbol ("CH3") is a subscript.
  if (runs.length > 1 && runs[0]!.script === "subscript") {
    runs[0] = { ...runs[0]!, script: "superscript" };
  }

  return {
    bodyRuns: runs.length > 0 ? runs : [{ text: label, script: "normal" }],
    chargeRun: charge ? { text: charge, script: "superscript" } : undefined
  };
}

/** `splitAtomLabelCharge` by label: labels ask for it several times each, and a drawing repeats few labels. */
const atomLabelChargeSplits = new Map<string, Readonly<{ body: string; charge?: string }>>();

function splitAtomLabelCharge(label: string): Readonly<{ body: string; charge?: string }> {
  let split = atomLabelChargeSplits.get(label);
  if (!split) {
    if (atomLabelChargeSplits.size >= 1024) atomLabelChargeSplits.clear();
    split = Object.freeze(uncachedSplitAtomLabelCharge(label));
    atomLabelChargeSplits.set(label, split);
  }
  return split;
}

function uncachedSplitAtomLabelCharge(label: string): { body: string; charge?: string } {
  const twoCharacterCharge = label.match(/^(.*?)(\d[+-])$/);
  if (twoCharacterCharge && twoCharacterCharge[1] && !twoCharacterCharge[1].endsWith("H")) {
    return { body: twoCharacterCharge[1], charge: twoCharacterCharge[2] };
  }

  const oneCharacterCharge = label.match(/^(.*)([+-])$/);
  if (oneCharacterCharge && oneCharacterCharge[1]) {
    return { body: oneCharacterCharge[1], charge: oneCharacterCharge[2] };
  }

  return { body: label };
}

/**
 * The formal charge an atom label plainly states: 1 or -1 for a single sign at the end of the
 * written text, which the drawing shows raised ("NH3+", "OMe-", "OH⁻"), else undefined. A charge
 * with a digit ("Zn2+", "SO42-", "Zn²⁺"), a doubled sign, brackets or any other text states no
 * single raised charge. The text before the sign must be an exact element symbol or an ASCII
 * stem the grammar reads as an element, D/T, spelled label, group or formula. Read-only: nothing
 * about how a label is read, drawn or committed depends on it.
 */
export function nativeStatedLabelCharge(label: string): number | undefined {
  let text = label.trim();
  if (/[\u2070\u00B9\u00B2\u00B3\u2074-\u2079]/.test(text)) return undefined;
  const signs = text.match(/[\u207A\u207B]/g);
  if (signs) {
    if (signs.length !== 1 || !/[\u207A\u207B]$/.test(text)) return undefined;
    text = `${text.slice(0, -1)}${text.endsWith("\u207A") ? "+" : "-"}`;
  }
  const { body, charge } = splitAtomLabelCharge(text);
  if (charge !== "+" && charge !== "-") return undefined;
  if (body.length === 0) return undefined;
  const recognized = nativeElementFromAtomLabel(body) === body || (/^[A-Za-z][A-Za-z0-9]*$/.test(body)
    && ["element", "heavy-hydrogen", "spelled", "group", "formula"].includes(readAtomLabel(body).kind));
  return recognized ? (charge === "+" ? 1 : -1) : undefined;
}

function atomLabelRunWidth(run: AtomLabelRun, drawingStyle: NativeDrawingStyle): number {
  if (isPatrickHandFont(drawingStyle.atomLabelFontFamily)) return atomLabelRunAdvance(run, drawingStyle);
  const fontSize = atomLabelRunFontSize(run, drawingStyle) ?? drawingStyle.atomLabelFontSizePx;
  const widthFactor = run.script === "normal" ? 0.62 : 0.5;
  const weightFactor = drawingStyle.atomLabelFontWeight >= 600 ? 1.08 : 1;
  const italicFactor = drawingStyle.atomLabelFontStyle === "italic" ? 1.06 : 1;
  return run.text.length * fontSize * widthFactor * weightFactor * italicFactor;
}

/**
 * Advance widths, in em, of Helvetica's glyphs (Arial's are the same), the default label font. The
 * anchored layout places a label's runs by them, so the letter meant to sit on the atom does, and
 * a subscript does not run into the letter before it; the flat estimate the centred layout keeps
 * (0.62 em a letter) is too narrow for O, C or M and too wide for i or l. Any other character is
 * taken at that flat estimate.
 */
export const sansSerifAdvanceEm: Readonly<Record<string, number>> = Object.fromEntries(
  [..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+-"].map((character) =>
    [character, textAdvanceEm(character)])
);

/** A run's width from `sansSerifAdvanceEm`, at its script's size and the label's weight and slant. */
export function atomLabelRunAdvance(run: AtomLabelRun, drawingStyle: NativeDrawingStyle): number {
  const fontSize = atomLabelRunFontSize(run, drawingStyle) ?? drawingStyle.atomLabelFontSizePx;
  if (isPatrickHandFont(drawingStyle.atomLabelFontFamily)) return patrickHandTextAdvanceEm(run.text) * fontSize;
  let em = 0;
  for (const character of run.text) em += sansSerifAdvanceEm[character] ?? 0.62;
  return sansSerifRunAdvancePx(em, fontSize, drawingStyle);
}

/** A run's sans-serif advance from its characters' summed em, at its size and the label's weight and slant. */
function sansSerifRunAdvancePx(em: number, fontSize: number, drawingStyle: NativeDrawingStyle): number {
  const weightFactor = drawingStyle.atomLabelFontWeight >= 600 ? 1.08 : 1;
  const italicFactor = drawingStyle.atomLabelFontStyle === "italic" ? 1.06 : 1;
  return em * fontSize * weightFactor * italicFactor;
}

function atomLabelScript(character: string): AtomLabelScript {
  if (/\d/.test(character)) {
    return "subscript";
  }
  if (character === "+" || character === "-") {
    return "superscript";
  }
  return "normal";
}

/**
 * A run's font size where it differs from the label's: a charge sign (`atomLabelRunIsChargeSign`) at
 * `ATOM_LABEL_CHARGE_SIGN_SCALE` of the label's font, another superscript (a mass number) at 0.88 and a
 * subscript at `nativeTextScriptFontScale`; undefined for a normal run. Given only a script, a superscript is
 * taken as a mass number: pass the run wherever it may be a sign.
 */
export function atomLabelRunFontSize(run: AtomLabelScript | AtomLabelRun, drawingStyle: NativeDrawingStyle): number | undefined {
  const script = typeof run === "string" ? run : run.script;
  if (script === "normal") {
    return undefined;
  }
  if (typeof run !== "string" && atomLabelRunIsChargeSign(run)) {
    return drawingStyle.atomLabelFontSizePx * ATOM_LABEL_CHARGE_SIGN_SCALE;
  }

  return drawingStyle.atomLabelFontSizePx * (script === "superscript" ? 0.88 : nativeTextScriptFontScale);
}

/** A charge sign's size as a fraction of its label's font size. */
export const ATOM_LABEL_CHARGE_SIGN_SCALE = 0.75;

/**
 * Where a charge sign's ink is centred, in em of its label's font, below the top of the ink of the letter it is
 * set by: a "+" by a capital N's top, a "-" (or "\u2212") by an O's. At a 10 pt label, 0.93 pt and 1.76 pt. Each
 * sign is placed by its own ink (`atomLabelChargeSignRaiseEm`), read with its letter's from one font
 * (`sansSerifLabelFontInk`), so a "+", whose ink stands far above its baseline, and a "-", whose ink is a thin bar,
 * each land where they should rather than sharing one baseline.
 */
export const ATOM_LABEL_CHARGE_SIGN_INK_DROP_EM: Readonly<Record<"+" | "-", number>> = { "+": 0.093, "-": 0.176 };

/** The sign a charge run is placed by: "-" for a negative charge ("-", "2-", "\u2212"), else "+". */
function atomLabelChargeSignOf(text: string): "+" | "-" {
  return !text.includes("+") && /[-\u2212]/.test(text) ? "-" : "+";
}

/**
 * How far a charge run's baseline sits above its label's baseline, in em of the label's font: so that, with the
 * sign at `ATOM_LABEL_CHARGE_SIGN_SCALE`, its sign's ink is centred `ATOM_LABEL_CHARGE_SIGN_INK_DROP_EM` below its
 * letter's ink top, at every font size. A count before the sign ("2+") rides on the sign's baseline.
 */
export function atomLabelChargeSignRaiseEm(text: string): number {
  const sign = atomLabelChargeSignOf(text);
  const [, signBottom, , signTop] = sansSerifLabelFontInk[sign]!;
  const letterTop = sansSerifLabelFontInk[sign === "+" ? "N" : "O"]![3];
  return letterTop - ATOM_LABEL_CHARGE_SIGN_INK_DROP_EM[sign] - ATOM_LABEL_CHARGE_SIGN_SCALE * (signBottom + signTop) / 2;
}

/**
 * How far a charge sign's ink starts past the right of its letter's ink, in em of the label's font: a "+" after a
 * capital N, a "-" after an O. At a 10 pt label, 1.24 pt and 0.69 pt.
 */
export const ATOM_LABEL_CHARGE_SIGN_INK_GAP_EM: Readonly<Record<"+" | "-", number>> = { "+": 0.124, "-": 0.069 };

/**
 * The `x` a bare element's charge run takes, raised after its symbol (`baseRun`, drawn centred on the label's origin
 * at its advance), so that the sign's first glyph's ink starts `ATOM_LABEL_CHARGE_SIGN_INK_GAP_EM` past the right of
 * the symbol's last glyph's ink, both read from `sansSerifLabelFontInk`. Only for a regular upright Arial/Helvetica
 * label whose characters are all in that table; undefined otherwise, where the sign keeps its advance-based place.
 */
function atomLabelChargeSignInkX(baseRun: AtomLabelRun, chargeRun: AtomLabelRun, drawingStyle: NativeDrawingStyle): number | undefined {
  const fontFamily = drawingStyle.atomLabelFontFamily;
  if (atomLabelFontClass(fontFamily) !== "sans-serif" || isPatrickHandFont(fontFamily)
    || drawingStyle.atomLabelFontWeight >= 600 || drawingStyle.atomLabelFontStyle === "italic") return undefined;
  const letters = [...baseRun.text];
  const last = letters[letters.length - 1];
  const first = [...chargeRun.text][0];
  if (!last || !first || !letters.every((character) => character in sansSerifLabelFontInk)
    || !(first in sansSerifLabelFontInk)) return undefined;
  const fontSize = atomLabelRunFontSize(baseRun, drawingStyle) ?? drawingStyle.atomLabelFontSizePx;
  const signSize = atomLabelRunFontSize(chargeRun, drawingStyle) ?? fontSize;
  let em = 0;
  for (const character of letters) em += sansSerifAdvanceEm[character] ?? 0.62;
  const lastPen = -sansSerifRunAdvancePx(em, fontSize, drawingStyle) / 2
    + sansSerifRunAdvancePx(em - (sansSerifAdvanceEm[last] ?? 0.62), fontSize, drawingStyle);
  const letterInkRight = lastPen + sansSerifLabelFontInk[last]![2] * fontSize;
  const gap = ATOM_LABEL_CHARGE_SIGN_INK_GAP_EM[atomLabelChargeSignOf(chargeRun.text)] * drawingStyle.atomLabelFontSizePx;
  return letterInkRight + gap - sansSerifLabelFontInk[first]![0] * signSize;
}

/** Whether a label run is its charge sign ("+", "-", "2+", "3-"): a superscript holding a sign. A mass number's
 * superscript holds digits only. */
export function atomLabelRunIsChargeSign(run: AtomLabelRun): boolean {
  return run.script === "superscript" && /[+\-\u2212]/.test(run.text);
}

/**
 * The `y` a charge sign's run (`text`) takes in its label's layout before any move off a bond: its baseline (0.35 em
 * of its own size below `y`, as every run is drawn) `atomLabelChargeSignRaiseEm(text)` above the label's baseline.
 */
export function atomLabelChargeSignRunY(drawingStyle: NativeDrawingStyle, text: string): number {
  const fontSize = drawingStyle.atomLabelFontSizePx;
  return fontSize * (0.35 - atomLabelChargeSignRaiseEm(text)) - fontSize * ATOM_LABEL_CHARGE_SIGN_SCALE * 0.35;
}

/**
 * The label a native atom renders with in 2D — element symbol + implicit hydrogens +
 * charge, or undefined for plain bonded carbons. Exported so the 3D spin overlay can
 * label its atoms IDENTICALLY to the drawing it floats over.
 *
 * `atoms` is the whole molecule and is required: an aromatic bond counts at its Kekulé order, which
 * takes every ring atom to resolve, and a defaulted empty list used to count it single — a wrong
 * hydrogen count with nothing on screen to say so.
 */
export function atomDisplayLabel(
  atom: MoleculeAtom,
  bonds: readonly CoreMoleculeBond[],
  drawingStyle: NativeDrawingStyle = DefaultNativeDrawingStyle,
  atoms: readonly MoleculeAtom[],
  resolution: NativeBondOrderResolution = nativeBondOrderResolution(atoms, bonds)
): string | undefined {
  return atomDisplayLabelPlacement(atom, bonds, drawingStyle, atoms, resolution)?.label;
}

/** A drawn atom label, and for a group label the characters that sit on the atom. */
export interface AtomDisplayLabelPlacement {
  label: string;
  /** Set for a group label under automatic alignment (`nativeGroupLabelDisplay`), and for an element label with
   * trailing hydrogens drawn at a file's text position (`MoleculeAtom.labelOffset`); unset, it is centred. */
  anchor?: AtomLabelAnchor;
}

/**
 * `atomDisplayLabel`, with where a group label meets its bond. Under the default (automatic)
 * alignment, a group label is drawn the way round its bond reads and placed so the atom its bonds
 * reach sits on the atom: "OMe" with its O on the atom, drawn "MeO" with the bond on its right
 * (`nativeGroupLabelDisplay`). The side is the one the drawing shows, by chem-core's side test, as
 * for "HO". Display only: the stored label and its chemistry never change. Every other label, and
 * any label under an explicit alignment, is laid out as before.
 */
export function atomDisplayLabelPlacement(
  atom: MoleculeAtom,
  bonds: readonly CoreMoleculeBond[],
  drawingStyle: NativeDrawingStyle = DefaultNativeDrawingStyle,
  atoms: readonly MoleculeAtom[],
  resolution: NativeBondOrderResolution = nativeBondOrderResolution(atoms, bonds)
): AtomDisplayLabelPlacement | undefined {
  // The mark-contributed part of the charge is drawn by the floating charge mark itself, so the
  // label must not repeat it as a superscript — but hydrogen count always follows the FULL
  // charge, because the deprotonation is real regardless of which object displays the sign.
  const labelCharge = atom.formalCharge - (atom.markCharge ?? 0);
  const element = nativeElementFromAtomLabel(atom.element);
  // A D or T atom is hydrogen to its count (`hydrogenCountElement`) and draws its own symbol.
  const symbol = element ?? heavyHydrogenSymbol(atom.element);
  if (!symbol) {
    const neighbors = heavyAtomNeighbors(atom.id, resolution);
    return nonElementAtomLabelPlacement(atom, neighbors, drawingStyle, recordedLabelBondSide(atom, neighbors.map((neighbor) => neighbor.id)))!;
  }
  const formalCharge = atom.formalCharge;
  // A literal label (typed with the text tool) means exactly what it says — no auto-drawn
  // hydrogen count ever. Everything else follows the classic skeletal convention: the
  // remaining valence (`atomImplicitHydrogenCount`, the one count the formula, the valence check
  // and the CDXML importer share) is drawn as implicit hydrogens unless the style hides them. A
  // carbon bonded only datively has no count and draws none. A count the atom states for itself
  // (chem-core's `atomStatedHydrogenCount`, a kept CDXML NumHydrogens) is drawn in place of the
  // derived one, as the formula, SMILES and the engine's molfile count it (owner ruling 1.2.3), so
  // an O stated with 0 H reads "O", a lone H stated with 0 reads "H", and a carbon bonded only
  // datively stated with 3 reads "CH3", exactly like the typed labels. A hydrogen atom carries no
  // hydrogen of its own (`atomDerivedHydrogenCount`): a lone H, D or T is one atom, a radical (owner
  // decision 2026-11-23), and reads "H", "D" or "T"; its radical is drawn as a radical dot.
  const incidentBonds = resolution.bondsByAtom.get(atom.id) ?? [];
  const drawnHydrogens = atomDrawnHydrogenCount(atom, bonds, atoms, resolution);
  const implicitHydrogens = drawingStyle.atomLabelHideImplicitHydrogens || atom.labelLiteral === true
    ? ""
    : implicitHydrogenLabel(drawnHydrogens ?? 0);

  if (element === "C" && formalCharge === 0 && atom.isotope === undefined) {
    const terminalCarbon = atoms.length > 0 && heavyAtomNeighborCount(atom.id, resolution) === 1;
    // "Naked" means no bond at all, not zero covalent valence: a dashed (dative) bond
    // contributes no valence, so testing valenceUsed here labeled the carbon at the end of
    // every dashed bond as CH4 instead of drawing a plain stick.
    const bonded = incidentBonds.length > 0;
    // A carbon whose stated count disagrees with the derived one is drawn with its label, as a
    // typed carbon is: a skeletal vertex cannot show that it carries fewer or more hydrogens. A
    // carbon bonded only datively draws no count, so any count it states shows.
    const statedHydrogens = atomStatedHydrogenCount(atom, bonds);
    const statedCountShows = statedHydrogens !== undefined &&
      statedHydrogens !== atomImplicitHydrogenCount(atom, bonds, atoms, resolution);
    const shouldShowCarbon =
      atom.labelVisible === true ||
      !bonded ||
      (atom.labelVisible !== false && (statedCountShows || (drawingStyle.atomLabelShowTerminalCarbons && terminalCarbon)));
    if (!shouldShowCarbon) {
      return undefined;
    }
  }

  const singleHeavyNeighbor = singleHeavyAtomNeighbor(atom.id, resolution);
  // HO, H2N, H3C, not OH, NH2, CH3, when the bond comes from the right: chem-core's side test, the
  // same one that records a cyano label's bond side, so the drawing and the chemistry agree on "right".
  const hydrogenBeforeElement =
    atom.isotope === undefined &&
    implicitHydrogens !== "" &&
    hydrogenCountElement(atom) !== "H" &&
    singleHeavyNeighbor !== undefined &&
    drawnLabelBondSide(atom, [singleHeavyNeighbor]) === "right";
  // A label drawn at a file's text position (`labelOffset`, CDXML import: where the file draws the atom's own
  // symbol) puts that symbol on its origin, so "NH" or "OH" draws its N or O where the file does rather than
  // centring the whole run there. Display only; every other label keeps its centred layout.
  const symbolOnOrigin = atom.labelOffset !== undefined && !hydrogenBeforeElement && atom.isotope === undefined && implicitHydrogens !== "";
  return {
    label: hydrogenBeforeElement
      ? `${implicitHydrogens}${symbol}${chargeLabelSuffix(labelCharge)}`
      : `${atom.isotope ?? ""}${symbol}${implicitHydrogens}${chargeLabelSuffix(labelCharge)}`,
    ...(symbolOnOrigin ? { anchor: { side: "start" as const, length: symbol.length } } : {})
  };
}

/**
 * The hydrogens an element atom's label draws when its style shows them, for a label that is not a
 * typed literal: the count the atom states for itself (chem-core's `atomStatedHydrogenCount`, a kept
 * CDXML NumHydrogens) where it has one, else the derived `atomImplicitHydrogenCount`. The formula,
 * SMILES and the engine's molfile count the same hydrogens (owner ruling 1.2.3). Undefined where
 * there is no single count. App code that needs "the hydrogens this atom shows" asks here.
 */
export function atomDrawnHydrogenCount(
  atom: MoleculeAtom,
  bonds: readonly CoreMoleculeBond[],
  atoms: readonly MoleculeAtom[],
  resolution: NativeBondOrderResolution = nativeBondOrderResolution(atoms, bonds)
): number | undefined {
  return atomStatedHydrogenCount(atom, bonds) ?? atomImplicitHydrogenCount(atom, bonds, atoms, resolution);
}

/**
 * The implicit hydrogens an element atom carries, exactly as `atomDisplayLabelPlacement` draws them
 * when its style shows hydrogens: valence for the FULL formal charge (a floating mark's charge
 * included), less the bond orders (aromatic bonds at their Kekulé orders), each radical's unpaired
 * electron, and any dative deprotonation (`dativeDeprotonationCount`). Undefined where there is no
 * single count: a label that is not an element symbol, and a carbon bonded only datively, whose
 * label shows no H while the formula counts them. Display choices (a literal label, the
 * hidden-hydrogen style) are the planner's and do not change the count. This is always the DERIVED
 * count (`atomDerivedHydrogenCount`, less that carbon), so the drawing and the badge cannot
 * disagree. Where an atom states its own count (chem-core's `atomStatedHydrogenCount`), the label
 * draws that count instead, as the formula, SMILES and the engine's molfile do. A D or T atom is
 * counted as the hydrogen it is (`hydrogenCountElement`).
 */
export function atomImplicitHydrogenCount(
  atom: MoleculeAtom,
  bonds: readonly CoreMoleculeBond[],
  atoms: readonly MoleculeAtom[],
  resolution: NativeBondOrderResolution = nativeBondOrderResolution(atoms, bonds)
): number | undefined {
  const element = hydrogenCountElement(atom);
  if (!element) return undefined;
  const incidentBonds = resolution.bondsByAtom.get(atom.id) ?? [];
  // A carbon whose only bonds are dative (a CO ligand's C drawn as a bare atom) cannot carry
  // four hydrogens as well: under the terminal-carbon style it reads "C", never "CH4".
  if (element === "C" && incidentBonds.length > 0 && incidentBonds.every(isDativeBond)) return undefined;
  return atomDerivedHydrogenCount(atom, bonds, atoms, resolution);
}

/**
 * The hydrogens an element atom's bonds, charge and radicals leave room for: valence for the FULL
 * formal charge, less the bond orders (aromatic bonds at their Kekulé orders), each radical's unpaired
 * electron, and any dative deprotonation. The count a stated NumHydrogens is compared with (the CDXML
 * importer, the validator's badge and its fix). It is `atomImplicitHydrogenCount` everywhere except a
 * carbon bonded only datively: its label draws no H, but the formula and the structure an engine
 * reads count these (a dative bond costs its donor nothing), so this is the count that carbon has.
 * Undefined only for a label that is not an element symbol (D and T count as hydrogen,
 * `hydrogenCountElement`).
 *
 * A hydrogen atom (H, D or T) carries no hydrogens of its own, whatever its bonds: bonded, its one
 * valence is spent (a dative bond too: V2000 writes it as a plain single bond, so RDKit reads the
 * hydrogen as spent); charged (H+, H-) it has none; lone and neutral it is one hydrogen atom, a
 * radical (owner decision 2026-11-23, chem-core's `atomImpliedRadicalCount`), which the molfile
 * writes with the zero-valence sentinel so RDKit reads [H] with no hydrogen and one radical electron.
 */
export function atomDerivedHydrogenCount(
  atom: MoleculeAtom,
  bonds: readonly CoreMoleculeBond[],
  atoms: readonly MoleculeAtom[],
  resolution: NativeBondOrderResolution = nativeBondOrderResolution(atoms, bonds)
): number | undefined {
  const element = hydrogenCountElement(atom);
  if (!element) return undefined;
  if (element === "H") return 0;
  return Math.max(
    0,
    nativeAtomValenceForCharge(element, atom.formalCharge) - (resolution.bondOrderUsage.get(atom.id) ?? 0)
      - (atom.markRadicals ?? 0) - dativeDeprotonationCount(atom, bonds, atoms, resolution)
  );
}

/** "D" or "T": the CTfile symbol a deuterium or tritium atom is stored and drawn with. */
function heavyHydrogenSymbol(label: string): "D" | "T" | undefined {
  return label === "D" || label === "T" ? label : undefined;
}

/**
 * The element whose valence an atom's hydrogen count is derived from: its element symbol, or H for a
 * D or T atom. The molfile writes D and T as their CTfile symbols, and RDKit reads each as an
 * isotope of hydrogen with hydrogen's valence, so a D or T counts exactly as an H does (no hydrogens
 * of its own; a lone one is a radical). Undefined for a label that is not an element symbol.
 */
export function hydrogenCountElement(atom: Pick<MoleculeAtom, "element">): NativeElementSymbol | undefined {
  return nativeElementFromAtomLabel(atom.element) ?? (heavyHydrogenSymbol(atom.element) ? "H" : undefined);
}

/**
 * Hydrogens a dative (dashed) bond costs its donor. The formula in documentWorkflow imports this
 * same function, so label and formula cannot drift apart. A donor with
 * a lone pair to give (pyridine or amine N, ether or aqua O) keeps its hydrogens; a pyrrole-type
 * N–H (two single bonds, each neighbour carrying a multiple bond: imidazole, pyrazole, pyrrole,
 * indole) has no free pair and coordinates only deprotonated, so the label reads N, not NH.
 *
 * A thiol or selenol is the other deprotonating case, and a much plainer one: R-SH binding a metal
 * is a thiolate, R-S-M. Gold(I), silver, copper, mercury, iron-sulfur clusters — the S-H proton is
 * gone in every one, so a coordinated terminal S reads S, not SH. Oxygen is deliberately NOT in
 * this rule: water and alcohols coordinate neutral all the time ([M(H2O)6] and friends), so an
 * O-H donor keeps its proton.
 */
export function dativeDeprotonationCount(
  atom: MoleculeAtom,
  bonds: readonly CoreMoleculeBond[],
  atoms: readonly MoleculeAtom[],
  resolution?: NativeBondOrderResolution
): number {
  const donorElement = nativeElementFromAtomLabel(atom.element);
  if (atom.formalCharge !== 0 || atom.labelLiteral === true) {
    return 0;
  }
  if (donorElement === "S" || donorElement === "Se") {
    return terminalChalcogenolDeprotonation(atom, bonds, atoms, resolution);
  }
  if (donorElement !== "N") {
    return 0;
  }
  const graph = resolution ?? nativeBondOrderResolution(atoms, bonds);
  const atomById = graph.atomById;
  const covalentNeighborIds: string[] = [];
  let donatesToMetal = false;
  let covalentAllSingle = true;
  (graph.bondsByAtom.get(atom.id) ?? []).forEach((bond) => {
    if (bond.fromAtomId !== atom.id && bond.toAtomId !== atom.id) {
      return;
    }
    const neighborId = bond.fromAtomId === atom.id ? bond.toAtomId : bond.fromAtomId;
    if (isDativeBond(bond)) {
      const neighborElement = nativeElementFromAtomLabel(atomById.get(neighborId)?.element ?? "");
      if (neighborElement && isMetalSymbol(neighborElement)) {
        donatesToMetal = true;
      }
      return;
    }
    covalentNeighborIds.push(neighborId);
    if (bond.order !== "single") {
      covalentAllSingle = false;
    }
  });
  if (!donatesToMetal || covalentNeighborIds.length !== 2 || !covalentAllSingle) {
    return 0;
  }
  const conjugated = covalentNeighborIds.every((neighborId) => (graph.bondsByAtom.get(neighborId) ?? []).some((bond) =>
    (bond.fromAtomId === neighborId || bond.toAtomId === neighborId) &&
    bond.fromAtomId !== atom.id && bond.toAtomId !== atom.id &&
    !isDativeBond(bond) &&
    (bond.order === "double" || bond.order === "aromatic")
  ));
  return conjugated ? 1 : 0;
}

/**
 * A terminal thiol/selenol (exactly one covalent single bond, so one hydrogen) that donates to a
 * metal: coordinated as the anion, so the drawn H goes. A sulfur with two covalent bonds is a
 * thioether — it has a free pair, no proton to lose, and this returns 0 for it anyway.
 */
function terminalChalcogenolDeprotonation(
  atom: MoleculeAtom,
  bonds: readonly CoreMoleculeBond[],
  atoms: readonly MoleculeAtom[],
  resolution?: NativeBondOrderResolution
): number {
  const graph = resolution ?? nativeBondOrderResolution(atoms, bonds);
  const atomById = graph.atomById;
  let covalentBonds = 0;
  let covalentAllSingle = true;
  let donatesToMetal = false;
  (graph.bondsByAtom.get(atom.id) ?? []).forEach((bond) => {
    if (bond.fromAtomId !== atom.id && bond.toAtomId !== atom.id) {
      return;
    }
    if (isDativeBond(bond)) {
      const neighborId = bond.fromAtomId === atom.id ? bond.toAtomId : bond.fromAtomId;
      const neighborElement = nativeElementFromAtomLabel(atomById.get(neighborId)?.element ?? "");
      if (neighborElement && isMetalSymbol(neighborElement)) {
        donatesToMetal = true;
      }
      return;
    }
    covalentBonds += 1;
    if (bond.order !== "single") {
      covalentAllSingle = false;
    }
  });
  return donatesToMetal && covalentBonds === 1 && covalentAllSingle ? 1 : 0;
}

function heavyAtomNeighborCount(
  atomId: string,
  resolution: NativeBondOrderResolution
): number {
  const atomById = resolution.atomById;
  const neighborIds = new Set<string>();
  for (const bond of resolution.bondsByAtom.get(atomId) ?? []) {
    const neighborId = bond.fromAtomId === atomId
      ? bond.toAtomId
      : bond.toAtomId === atomId
        ? bond.fromAtomId
        : undefined;
    if (!neighborId || neighborIds.has(neighborId)) {
      continue;
    }
    const neighbor = atomById.get(neighborId);
    if (nativeElementFromAtomLabel(neighbor?.element ?? "") !== "H") {
      neighborIds.add(neighborId);
    }
  }
  return neighborIds.size;
}

/**
 * How a label that is not an element symbol is drawn, given where its bonded heavy atoms lie: the
 * text (turned round for a bond on its right when it reads the same, `nativeGroupLabelDisplay`)
 * and the characters that sit on the atom, under automatic alignment. What `atomDisplayLabelPlacement`
 * returns for such an atom; exported so the 3D spin overlay places a label by its projected bonds
 * by the same rule. `readingSide` is the side the label's chemistry was recorded with, when it
 * differs from the drawn side (`recordedLabelBondSide`); unset, the drawn side. Undefined for an
 * element label.
 */
export function nonElementAtomLabelPlacement(
  atom: MoleculeAtom,
  neighbors: readonly { x: number; y: number }[],
  drawingStyle: NativeDrawingStyle = DefaultNativeDrawingStyle,
  readingSide?: "left" | "right"
): AtomDisplayLabelPlacement | undefined {
  if (nativeElementFromAtomLabel(atom.element)) {
    return undefined;
  }
  const charge = chargeLabelSuffix(atom.formalCharge - (atom.markCharge ?? 0));
  const symbol = atom.element.trim() || "C";
  const ammonium = terminalAmmoniumLabelPlacement(atom, `${symbol}${charge}`, neighbors, drawingStyle);
  if (ammonium) return ammonium;
  const side = drawingStyle.atomLabelAlignment === "automatic" ? groupLabelDisplaySide(atom, symbol, neighbors) : undefined;
  const group = side ? nativeGroupLabelDisplay(symbol, side, readingSide ?? side) : undefined;
  return group ? { label: `${group.text}${charge}`, anchor: group.anchor } : { label: `${symbol}${charge}` };
}

/**
 * A terminal ammonium, drawn with N on its atom (owner decision 2026-11-30, Q:nh3plus-left-end-overlaps-
 * bond): `displayed` is the text the label would show, its stored text with the charge it draws, and
 * must read exactly "NH3" or "H3N" with one "+" after it, whether the stored text carries the "+"
 * (a literal "NH3+" with no charge) or the charge field does ("NH3" with +1). One bonded heavy atom,
 * automatic alignment and placement, and no hand-placed offset. With the bond on its right (chem-core's
 * side test) it is drawn "H3N+" with its last N on the atom, and its anchor carries the bond's
 * direction so the layout keeps the sign clear of it; otherwise "NH3+" with its first N on the atom.
 * Undefined for anything else, which keeps the path it had. Display only: the stored text and charge
 * never change, and no other charged label is moved (Q:charge-sign-on-bond-path stays open).
 */
function terminalAmmoniumLabelPlacement(
  atom: MoleculeAtom,
  displayed: string,
  neighbors: readonly { x: number; y: number }[],
  drawingStyle: NativeDrawingStyle
): AtomDisplayLabelPlacement | undefined {
  if (neighbors.length !== 1 || atom.labelOffset ||
    drawingStyle.atomLabelAlignment !== "automatic" || drawingStyle.atomLabelPlacement !== "automatic") {
    return undefined;
  }
  const { body, charge } = splitAtomLabelCharge(displayed);
  if (charge !== "+" || (body !== "NH3" && body !== "H3N")) return undefined;
  const neighbor = neighbors[0]!;
  if (drawnLabelBondSide(atom, neighbors) !== "right") {
    return { label: "NH3+", anchor: { side: "start", length: 1 } };
  }
  const length = Math.hypot(neighbor.x - atom.x, neighbor.y - atom.y);
  return {
    label: "H3N+",
    anchor: { side: "end", length: 1, chargeClearOfBond: { x: (neighbor.x - atom.x) / length, y: (neighbor.y - atom.y) / length } }
  };
}

/**
 * The side a group label is drawn as bonded from. One bond: chem-core's side test, exactly as for
 * "HO" and as #83 records a cyano label's side (`drawnLabelBondSide`). Two or more (a ring vertex):
 * the side the bonds pull to, by the sign of their summed x-offsets, so the label points out of the
 * ring; a vertex whose bonds pull neither way (the top or bottom of a hexagon, offsets summing to
 * under a tenth of a bond) keeps the label as typed. Display only: the side a label's chemistry is
 * read with is recorded from one bond and never from this.
 */
function groupLabelDisplaySide(
  atom: { x: number; y: number },
  label: string,
  neighbors: readonly { x: number; y: number }[]
): "left" | "right" | undefined {
  if (neighbors.length < 2) {
    return drawnLabelBondSide(atom, neighbors);
  }
  const pull = neighbors.reduce((sum, neighbor) => sum + (neighbor.x - atom.x), 0);
  const bond = neighbors.reduce((sum, neighbor) => sum + Math.hypot(neighbor.x - atom.x, neighbor.y - atom.y), 0) / neighbors.length;
  if (Math.abs(pull) >= bond * 0.1) {
    return pull > 0 ? "right" : "left";
  }
  // As typed: the side whose reading leaves the label unturned ("MeO" keeps its O at the end).
  return nativeGroupLabelDisplay(label, "left")?.text === label ? "left" : "right";
}

/**
 * The side an atom's label was recorded as read with (`MoleculeAtom.labelBondSide`), while its one
 * bonded atom is still the recorded one — document-workflow-core's `nativeLabelBondSide` without
 * its geometric fallback, which is the drawn side the caller already has. A cyano label written
 * with its bond on the left and later drawn with it on the right is then drawn turned ("NC"), not
 * as the other isomer.
 */
export function recordedLabelBondSide(atom: MoleculeAtom, neighborIds: readonly string[]): "left" | "right" | undefined {
  const record = atom.labelBondSide;
  if (!record) return undefined;
  const uniqueNeighborIds = new Set(neighborIds);
  return uniqueNeighborIds.size === 1 && uniqueNeighborIds.has(record.atomId) ? record.side : undefined;
}

/** The atom's bonded neighbours that are not hydrogen, each once. */
function heavyAtomNeighbors(atomId: string, resolution: NativeBondOrderResolution): MoleculeAtom[] {
  const neighbors = new Map<string, MoleculeAtom>();
  for (const bond of resolution.bondsByAtom.get(atomId) ?? []) {
    const neighborId = bond.fromAtomId === atomId ? bond.toAtomId : bond.toAtomId === atomId ? bond.fromAtomId : undefined;
    const neighbor = neighborId ? resolution.atomById.get(neighborId) : undefined;
    if (neighbor && nativeElementFromAtomLabel(neighbor.element) !== "H") {
      neighbors.set(neighbor.id, neighbor);
    }
  }
  return [...neighbors.values()];
}

function singleHeavyAtomNeighbor(
  atomId: string,
  resolution: NativeBondOrderResolution
): MoleculeAtom | undefined {
  const atomById = resolution.atomById;
  const neighbors = new Map<string, MoleculeAtom>();
  for (const bond of resolution.bondsByAtom.get(atomId) ?? []) {
    const neighborId = bond.fromAtomId === atomId
      ? bond.toAtomId
      : bond.toAtomId === atomId
        ? bond.fromAtomId
        : undefined;
    const neighbor = neighborId ? atomById.get(neighborId) : undefined;
    if (neighbor && nativeElementFromAtomLabel(neighbor.element) !== "H") {
      neighbors.set(neighbor.id, neighbor);
    }
  }

  return neighbors.size === 1 ? [...neighbors.values()][0] : undefined;
}

function implicitHydrogenLabel(count: number): string {
  if (count <= 0) {
    return "";
  }

  return count === 1 ? "H" : `H${count}`;
}

function chargeLabelSuffix(charge: number): string {
  if (charge === 0) {
    return "";
  }

  const magnitude = Math.abs(charge);
  const sign = charge > 0 ? "+" : "-";
  return magnitude === 1 ? sign : `${magnitude}${sign}`;
}

function nativeBondDisplayStyle(bond: CoreMoleculeBond): BondDisplayStyle | undefined {
  return bond.display?.bondStyle;
}

/**
 * Whether one drawn line of a bond is dashed: every line of a "dashed" bond, and only the second line
 * (`segment` "secondary": the offset or inner line, or a centered double's second line) of a
 * "dashed-second-line" double bond. Its first line stays solid and joins its neighbors as a plain double's.
 */
function nativeBondLineDashed(bond: CoreMoleculeBond, segment: PageBondLineSegment["segment"] | undefined): boolean {
  const style = nativeBondDisplayStyle(bond);
  return style === "dashed" || (style === "dashed-second-line" && segment === "secondary"
    && bond.order === "double" && bond.stereo !== "either");
}

function nativeWavyBondAmplitude(drawingStyle: NativeDrawingStyle, length: number): number {
  return Math.min(drawingStyle.bondStrokeWidthPx * 1.6, drawingStyle.bondLengthPx * 0.075, length * 0.12);
}

/** Smooth quarter-wave Hermite cubics on the label-trimmed bond axis. Crossing gaps keep the
 * original phase and taper, so all normal/effect/sketch consumers trace exactly the same ink.
 * The smaller amplitude starts at fromAtomId, the explicitly unknown stereo end. */
function nativeWavyBondPaths(
  segment: PageBondLineSegment,
  drawingStyle: NativeDrawingStyle,
  crossingGaps: readonly BondCrossingGap[]
): string[] {
  const geometry = nativeSegmentVectorGeometry(segment);
  if (!geometry) return [];
  const { length, unit, normal } = geometry;
  const amplitude = nativeWavyBondAmplitude(drawingStyle, length);
  const cycles = clamp(Math.round(length / Math.max(drawingStyle.bondLengthPx / 4, drawingStyle.bondStrokeWidthPx * 5)), 1, 128);
  const frequency = 2 * Math.PI * cycles;
  const point = (t: number): LayoutPoint => {
    const offset = amplitude * (0.4 + 0.6 * t) * Math.sin(frequency * t);
    return { x: segment.x1 + unit.x * length * t + normal.x * offset,
      y: segment.y1 + unit.y * length * t + normal.y * offset };
  };
  const tangent = (t: number): LayoutPoint => {
    const slope = amplitude * (0.6 * Math.sin(frequency * t) + (0.4 + 0.6 * t) * frequency * Math.cos(frequency * t));
    return { x: unit.x * length + normal.x * slope, y: unit.y * length + normal.y * slope };
  };
  const xy = (p: LayoutPoint) => `${p.x} ${p.y}`;
  return splitSegmentByCrossingGaps(segment, crossingGaps).map((visible) => {
    const parameter = (x: number, y: number) => clamp(((x - segment.x1) * unit.x + (y - segment.y1) * unit.y) / length, 0, 1);
    const start = parameter(visible.x1, visible.y1);
    const end = parameter(visible.x2, visible.y2);
    let d = `M ${xy(point(start))}`;
    let t = start;
    while (t < end - 1e-10) {
      const next = Math.min(end, (Math.floor(t * cycles * 4 + 1e-8) + 1) / (cycles * 4));
      const dt = (next - t) / 3;
      const a = point(t), b = point(next), da = tangent(t), db = tangent(next);
      d += ` C ${xy({ x: a.x + da.x * dt, y: a.y + da.y * dt })} ${xy({ x: b.x - db.x * dt, y: b.y - db.y * dt })} ${xy(b)}`;
      t = next;
    }
    return d;
  });
}

function nativeBondStrokeWidth(bond: CoreMoleculeBond, drawingStyle: NativeDrawingStyle): number {
  const base = nativeBondDisplayStyle(bond) === "bold"
    ? drawingStyle.bondBoldWidthPx
    : drawingStyle.bondStrokeWidthPx;
  return depthCuedBondStrokeWidth(base, bond.display?.depthWeight);
}

function nativeBondSegmentStrokeWidth(segment: PageMoleculeBondSegment, style: NativeDrawingStyle): number {
  return segment.bond.order !== "unknown" && nativeBondDisplayStyle(segment.bond) === "bold" && segment.segment !== "primary"
    ? depthCuedBondStrokeWidth(style.bondStrokeWidthPx, segment.bond.display?.depthWeight)
    : nativeBondStrokeWidth(segment.bond, style);
}

const boldBondRingIndices = new WeakMap<MoleculeObject, Map<string, readonly string[]>>();
const boldBondRenderEdges = new WeakMap<MoleculeObject, {
  byBond: Map<string, ReadonlyMap<string, BoldBondNeighbor>>;
  joints: BoldBondJointCache;
}>();

function boldBondPiSeparation(segment: PageMoleculeBondSegment, style: NativeDrawingStyle): number | undefined {
  return segment.bond.order === "double" && segment.bond.stereo !== "either"
    ? nativeMultipleBondGapPx(style) : undefined;
}

/** One polygon source for normal ink, effects and Sketch; cuts at crossings stay square. */
function nativeBoldBondPolygons(object: MoleculeObject, segment: PageMoleculeBondSegment,
  style: NativeDrawingStyle, crossingGaps: readonly BondCrossingGap[], resolution: NativeBondOrderResolution,
  onJoin?: (join: BoldBondJoin) => void): string[] {
  let rings = boldBondRingIndices.get(object);
  if (!rings) {
    rings = smallestRingAtomIdsByBondId(object);
    boldBondRingIndices.set(object, rings);
  }
  const ring = rings.get(segment.bond.id);
  const neighbors = (atomId: string, point: LayoutPoint): BoldBondNeighbor[] => {
    const atom = resolution.atomById.get(atomId);
    if (!atom) return [];
    // Centered primary lines are offset sideways from the atom but still join there.
    // Axial displacement means a label/crossing cut, which must keep its square cap.
    if (distance(atom, point) > 0.001) {
      const fromAtom = resolution.atomById.get(segment.bond.fromAtomId);
      const toAtom = resolution.atomById.get(segment.bond.toAtomId);
      if (segment.doubleBondSide !== "center" || segment.bond.stereo === "either" || !fromAtom || !toAtom) return [];
      const length = distance(fromAtom, toAtom);
      if (length < 0.001 || Math.abs(((point.x - atom.x) * (toAtom.x - fromAtom.x)
        + (point.y - atom.y) * (toAtom.y - fromAtom.y)) / length) > 0.001) return [];
    }
    return (resolution.bondsByAtom.get(atomId) ?? []).flatMap(bond => {
      if (bond.id === segment.bond.id || bond.order === "unknown") return [];
      const otherId = bond.fromAtomId === atomId ? bond.toAtomId : bond.fromAtomId;
      if (ring) {
        const index = ring.indexOf(atomId);
        if (otherId !== ring[(index + 1) % ring.length] && otherId !== ring[(index + ring.length - 1) % ring.length]) return [];
      }
      const bondStyle = nativeBondDisplayStyle(bond);
      if (bondStyle === "dashed" || bondStyle === "hashed" || bondStyle === "wavy") return [];
      const other = resolution.atomById.get(otherId);
      if (!other) return [];
      const length = distance(atom, other);
      if (length < 0.001) return [];
      const adjacentStyle = nativeMoleculeBondDrawingStyle(object, bond.id);
      const rendered = boldBondRenderEdges.get(object)?.byBond.get(bond.id)?.get(atomId);
      if (rendered && ring) return [rendered];
      return [{ bondId: bond.id, origin: atom, unit: { x: (other.x - atom.x) / length, y: (other.y - atom.y) / length }, length,
        width: nativeBondStrokeWidth(bond, adjacentStyle) }];
    });
  };
  const width = nativeBondStrokeWidth(segment.bond, style);
  const lineWidth = depthCuedBondStrokeWidth(style.bondStrokeWidthPx, segment.bond.display?.depthWeight);
  const piSeparation = boldBondPiSeparation(segment, style);
  // A label end needs no clip of its own: `bondLineSegments` ended every line of this bond, the band at its
  // full bold width among them (`bondLineEndBands`), on the one plane a margin past the label's ink shapes,
  // where every other bond to that label ends.
  return splitSegmentByCrossingGaps(segment, crossingGaps).map(visible => boldBondPolygonPoints(
    visible, width, lineWidth, segment.boldSide,
    neighbors(segment.bond.fromAtomId, { x: visible.x1, y: visible.y1 }),
    neighbors(segment.bond.toAtomId, { x: visible.x2, y: visible.y2 }), piSeparation, onJoin,
    { bondId: segment.bond.id, cache: boldBondRenderEdges.get(object)?.joints ?? new Map() }
  )).filter(Boolean);
}

/** The normal stroke must reach the outer miter corner behind its atom. Its short
 * extension is covered by the band, filling the butt-end triangle without a cap,
 * circle or extra polygon vertex. Only the neighbor's primary line is extended. */
function joinBoldBondNeighbors(object: MoleculeObject, groups: readonly PageMoleculeBondSegmentGroup[],
  resolution: NativeBondOrderResolution): void {
  const boldGroups = groups.filter(group => nativeBondDisplayStyle(group.bond) === "bold" && group.bond.order !== "unknown");
  if (boldGroups.length === 0) return;
  // Snapshot the actual primary band axes BEFORE extending ordinary neighbor ink.
  // Offset ranges include inward growth, centered doubles and pi-clearance shifts.
  // Both consumers of a joint reuse the same cut, including on effects/export passes.
  const byBond = new Map<string, ReadonlyMap<string, BoldBondNeighbor>>();
  for (const group of boldGroups) {
    const primary = group.segments.find(segment => segment.segment === "primary");
    const geometry = primary && nativeSegmentVectorGeometry(primary);
    if (!primary || !geometry) continue;
    const width = nativeBondStrokeWidth(group.bond, group.drawingStyle);
    const lineWidth = depthCuedBondStrokeWidth(group.drawingStyle.bondStrokeWidthPx, group.bond.display?.depthWeight);
    const [low, high] = boldBondEdgeOffsets(width, lineWidth, primary.boldSide,
      boldBondPiSeparation(primary, group.drawingStyle));
    const base = { bondId: group.bond.id, length: geometry.length, width };
    byBond.set(group.bond.id, new Map([
      [group.bond.fromAtomId, { ...base, origin: { x: primary.x1, y: primary.y1 }, unit: geometry.unit,
        offsets: [low, high] as const }],
      [group.bond.toAtomId, { ...base, origin: { x: primary.x2, y: primary.y2 },
        unit: { x: -geometry.unit.x, y: -geometry.unit.y }, offsets: [-high, -low] as const }]
    ]));
  }
  boldBondRenderEdges.set(object, { byBond, joints: new Map() });
  const byId = new Map(groups.map(group => [group.bond.id, group]));
  const joins: BoldBondJoin[] = [];
  for (const group of boldGroups) {
    const primary = group.segments.find(segment => segment.segment === "primary");
    if (primary) nativeBoldBondPolygons(object, primary, group.drawingStyle, [], resolution, join => joins.push(join));
  }
  for (const { neighbor, points } of joins) {
    const group = byId.get(neighbor.bondId);
    if (!group || nativeBondDisplayStyle(group.bond) === "bold") continue;
    const primary = group.segments.find(segment => segment.segment === "primary");
    if (!primary || primary.doubleBondSide === "center") continue;
    const project = (point: LayoutPoint) => (point.x - neighbor.origin.x) * neighbor.unit.x
      + (point.y - neighbor.origin.y) * neighbor.unit.y;
    const from = { x: primary.x1, y: primary.y1 }, to = { x: primary.x2, y: primary.y2 };
    const atFrom = distance(from, neighbor.origin) < distance(to, neighbor.origin);
    const current = atFrom ? from : to;
    const along = Math.min(...points.map(project));
    if (along >= project(current)) continue;
    const x = neighbor.origin.x + neighbor.unit.x * along;
    const y = neighbor.origin.y + neighbor.unit.y * along;
    if (atFrom) { primary.x1 = x; primary.y1 = y; }
    else { primary.x2 = x; primary.y2 = y; }
  }
}

/** Unknown chemical order always uses separated round dots, even with a retained display style.
 * Unlike dashed coordination bonds or hashed wedges, it cannot be mistaken for a known order.
 * Zero-length round-capped dashes are shared SVG/PDF geometry, independent of optional indicators.
 * A dashed line's pattern is fitted to the whole drawn line `line` (`nativeDashedBondFit`); where a crossing gap
 * splits it, `piece` is the part this element draws, which continues the pattern from where it starts along `line`:
 * its dasharray lists that piece's own dashes and gaps from its start (`nativeDashedPieceDasharray`), never a
 * `stroke-dashoffset`, which the PDF writer (svg2pdf.js 2.7.0) reads as a whole number (#655 b r19). */
function nativeBondStrokePattern(
  bond: CoreMoleculeBond,
  drawingStyle: NativeDrawingStyle,
  line?: Pick<PageBondLineSegment, "x1" | "y1" | "x2" | "y2"> & { segment?: PageBondLineSegment["segment"] },
  piece?: Pick<PageBondLineSegment, "x1" | "y1" | "x2" | "y2">
): Record<string, PageSvgAttributeValue> {
  if (bond.order === "unknown") {
    return {
      "stroke-linecap": "round",
      "stroke-dasharray": `0 ${formatNumber(Math.max(3, nativeBondStrokeWidth(bond, drawingStyle) * 2.5))}`
    };
  }
  const dashed = nativeBondLineDashed(bond, line?.segment);
  if (!dashed) return { "stroke-linecap": drawingStyle.bondLineCap, "stroke-dasharray": undefined };
  const length = line ? Math.hypot(line.x2 - line.x1, line.y2 - line.y1) : undefined;
  const { dash, gap } = length === undefined ? nativeDashedBondPattern(drawingStyle) : nativeDashedBondFit(length, drawingStyle);
  const pattern = line && piece
    ? nativeDashedPieceDasharray(dash, gap, Math.hypot(piece.x1 - line.x1, piece.y1 - line.y1),
      Math.hypot(piece.x2 - piece.x1, piece.y2 - piece.y1))
    : [dash, gap];
  return {
    "stroke-linecap": "butt",
    "stroke-dasharray": pattern.map(formatNumber).join(" ")
  };
}

/**
 * The dasharray of one piece of a dashed line (`nativeBondStrokePattern`) that starts `offset` along the whole line its
 * `dash` and `gap` were fitted to, and runs `pieceLength`: the plain `[dash, gap]` where the piece starts the pattern,
 * otherwise the pattern rotated to the piece's start (the rest of the dash it starts in, or a zero-length dash and the
 * rest of the gap) and then written out whole dash and gap at a time until it covers the piece, so no renderer has to
 * repeat it or shift it by a dashoffset, and every dash lies where the uncut line draws it. Even in length, so SVG
 * and PDF read it alike.
 */
function nativeDashedPieceDasharray(dash: number, gap: number, offset: number, pieceLength: number): number[] {
  const period = dash + gap;
  if (!(period > 0) || !(offset > 1e-9)) return [dash, gap];
  const phase = offset % period;
  if (phase < 1e-9 || period - phase < 1e-9) return [dash, gap];
  const pattern = phase < dash ? [dash - phase, gap] : [0, period - phase];
  let covered = pattern[0]! + pattern[1]!;
  while (covered < pieceLength) {
    pattern.push(dash, gap);
    covered += period;
  }
  return pattern;
}

/**
 * Perspective depth → stroke width, shared by the committed 2D rendering AND the live
 * 3D spin overlay so flatten-on-release changes nothing visually. Near bonds are a
 * little heavier, far bonds a little lighter (1.2px–2.8px for a 2px drawing style)
 * without turning face-on structures chunky.
 */
export function depthCuedBondStrokeWidth(baseWidthPx: number, depthWeight: number | undefined): number {
  if (depthWeight === undefined) return baseWidthPx;
  return baseWidthPx * (0.6 + clamp(depthWeight, 0, 1) * 0.8);
}

function nativeDashedBondPattern(drawingStyle: NativeDrawingStyle): { dash: number; gap: number } {
  return {
    dash: Math.max(3, drawingStyle.bondStrokeWidthPx * 2.2),
    gap: Math.max(3, drawingStyle.bondStrokeWidthPx * 1.8)
  };
}

/** The fewest whole dashes a dashed (dative) bond line shows, however short label trimming leaves it. */
export const DASHED_BOND_MINIMUM_DASHES = 3;

/**
 * The dash and gap a dashed (dative) bond line `length` long is drawn with (#655 b r18): the style's pattern
 * (`nativeDashedBondPattern`) shrunk, dash and gap together in its ratio, just enough that the line starts and ends
 * with a whole dash, and never fewer than `DASHED_BOND_MINIMUM_DASHES` of them. Through r17 the pattern was cut at the
 * line's end, so a line trimmed short at a label (an Ag+ to an O- beside a sulfonate) showed one dash and a stub. Each
 * value is rounded down to the 0.001 the dasharray attribute carries, so the dashes as drawn never run past the line
 * and the last one is whole.
 */
export function nativeDashedBondFit(length: number, drawingStyle: NativeDrawingStyle): { dash: number; gap: number; count: number } {
  const { dash, gap } = nativeDashedBondPattern(drawingStyle);
  if (!(length > 0)) return { dash, gap, count: 0 };
  const count = Math.max(DASHED_BOND_MINIMUM_DASHES, Math.ceil((length + gap) / (dash + gap) - 1e-9));
  const scale = Math.min(1, length / (count * dash + (count - 1) * gap));
  const down = (value: number) => Math.floor(value * scale * 1000 + 1e-6) / 1000;
  return { dash: down(dash), gap: down(gap), count };
}

/** The dashes SVG draws for `stroke-dasharray` on one line (`piece`, from the start of the whole drawn `line` that
 * the pattern is fitted to, `nativeDashedBondFit`): the pattern runs on from where the piece starts along it. */
function nativeDashedBondDashes(
  piece: Pick<PageBondLineSegment, "x1" | "y1" | "x2" | "y2">,
  line: Pick<PageBondLineSegment, "x1" | "y1" | "x2" | "y2">,
  drawingStyle: NativeDrawingStyle
): Pick<PageBondLineSegment, "x1" | "y1" | "x2" | "y2">[] {
  const length = Math.hypot(piece.x2 - piece.x1, piece.y2 - piece.y1);
  if (length === 0) {
    return [];
  }
  // Use the rounded values the dasharray attribute carries, so these match the rendered dashes.
  const { dash, gap } = nativeDashedBondFit(Math.hypot(line.x2 - line.x1, line.y2 - line.y1), drawingStyle);
  const period = dash + gap;
  if (!(period > 0)) return [];
  const offset = Math.hypot(piece.x1 - line.x1, piece.y1 - line.y1);
  const ux = (piece.x2 - piece.x1) / length;
  const uy = (piece.y2 - piece.y1) / length;
  const dashes: Pick<PageBondLineSegment, "x1" | "y1" | "x2" | "y2">[] = [];
  for (let start = -(offset % period); start < length; start += period) {
    const from = Math.max(0, start);
    const end = Math.min(length, start + dash);
    if (end <= from) continue;
    dashes.push({
      x1: piece.x1 + ux * from,
      y1: piece.y1 + uy * from,
      x2: piece.x1 + ux * end,
      y2: piece.y1 + uy * end
    });
  }
  return dashes;
}

function nativeWedgeWidth(drawingStyle: NativeDrawingStyle, visibleLength?: number): number {
  // The physical preset specifies its broad wedge end explicitly, like its bold bonds; so does a file's own style
  // stated over one (its BoldWidth, `drawingRulesPresetId`).
  const rulesPresetId = drawingRulesPresetId(drawingStyle);
  if ([DocumentStylePreset.id, Acs1996StylePreset.id, RscJournalStylePreset.id].some(id => rulesPresetId === id)) {
    return drawingStyle.bondBoldWidthPx;
  }
  // Keep the wide end proportional to the document's bond length. This matters for pasted SMILES,
  // which use a 28 px bond instead of the 22 px drawing default: a fixed 5.04 px base shrank from
  // 23% to 18% of a bond. The 24% profile matches the ruler-normalized reference while remaining
  // far narrower than the old 48% wedge. Cap label-trimmed wedges by their visible length so they
  // cannot turn into squat triangles.
  const nominalWidth = Math.max(
    4,
    drawingStyle.bondStrokeWidthPx * 2.2,
    drawingStyle.bondBoldWidthPx * 1.05,
    drawingStyle.bondLengthPx * 0.24
  );
  return visibleLength === undefined
    ? nominalWidth
    : Math.min(nominalWidth, visibleLength * 0.28);
}

export function nativeMultipleBondGapPx(drawingStyle: NativeDrawingStyle): number {
  if (drawingStyle.bondSpacingMode === "percent") {
    return Math.max(0.5, drawingStyle.bondLengthPx * drawingStyle.bondSpacingPercent / 100);
  }
  return drawingStyle.multipleBondGapPx;
}

function nativeWedgePolygonPoints(
  segment: Pick<PageBondLineSegment, "x1" | "y1" | "x2" | "y2">,
  drawingStyle: NativeDrawingStyle,
  object: MoleculeObject,
  bond: CoreMoleculeBond,
  // Length used for the width cap. Crossing gaps split one wedge into several fragments; each
  // fragment must inherit the whole segment's base width or the pieces flare at different rates.
  widthCapLength: number | undefined,
  resolution: NativeBondOrderResolution
): string {
  const geometry = nativeSegmentVectorGeometry(segment);
  if (!geometry) {
    return `${formatNumber(segment.x1)},${formatNumber(segment.y1)} ${formatNumber(segment.x2)},${formatNumber(segment.y2)}`;
  }

  const width = nativeWedgeWidth(drawingStyle, widthCapLength ?? geometry.length);
  const miteredWideEnd = object && bond
    ? nativeWedgeWideEndMiter(object, bond, segment, geometry, width, resolution)
    : undefined;
  if (miteredWideEnd) {
    const points = [
      `${formatNumber(segment.x1)},${formatNumber(segment.y1)}`,
      `${formatNumber(miteredWideEnd.wideLeft.x)},${formatNumber(miteredWideEnd.wideLeft.y)}`
    ];
    if (miteredWideEnd.leftContinuation && miteredWideEnd.rightContinuation) {
      points.push(
        `${formatNumber(miteredWideEnd.leftContinuation.x)},${formatNumber(miteredWideEnd.leftContinuation.y)}`,
        `${formatNumber(miteredWideEnd.rightContinuation.x)},${formatNumber(miteredWideEnd.rightContinuation.y)}`
      );
    }
    points.push(
      `${formatNumber(miteredWideEnd.wideRight.x)},${formatNumber(miteredWideEnd.wideRight.y)}`
    );
    return points.join(" ");
  }

  const halfWidth = width / 2;
  const wideLeft = {
    x: segment.x2 + geometry.normal.x * halfWidth,
    y: segment.y2 + geometry.normal.y * halfWidth
  };
  const wideRight = {
    x: segment.x2 - geometry.normal.x * halfWidth,
    y: segment.y2 - geometry.normal.y * halfWidth
  };

  return [
    `${formatNumber(segment.x1)},${formatNumber(segment.y1)}`,
    `${formatNumber(wideLeft.x)},${formatNumber(wideLeft.y)}`,
    `${formatNumber(wideRight.x)},${formatNumber(wideRight.y)}`
  ].join(" ");
}

function nativeWedgeWideEndMiter(
  object: MoleculeObject,
  bond: CoreMoleculeBond,
  segment: Pick<PageBondLineSegment, "x1" | "y1" | "x2" | "y2">,
  geometry: NonNullable<ReturnType<typeof nativeSegmentVectorGeometry>>,
  width: number,
  resolution: NativeBondOrderResolution
): {
  wideLeft: LayoutPoint;
  wideRight: LayoutPoint;
  leftContinuation?: LayoutPoint;
  rightContinuation?: LayoutPoint;
} | undefined {
  const narrowAtom = object.atoms.find((atom) => atom.id === bond.fromAtomId);
  const wideAtom = object.atoms.find((atom) => atom.id === bond.toAtomId);
  if (
    !narrowAtom ||
    !wideAtom ||
    distance(narrowAtom, { x: segment.x1, y: segment.y1 }) > 0.001 ||
    distance(wideAtom, { x: segment.x2, y: segment.y2 }) > 0.001
  ) {
    return undefined;
  }

  const atomById = new Map(object.atoms.map((atom) => [atom.id, atom]));
  const adjacentConnections = object.bonds
    .filter((candidate) => candidate.id !== bond.id)
    .flatMap((candidate) => {
      const neighborId = candidate.fromAtomId === wideAtom.id
        ? candidate.toAtomId
        : candidate.toAtomId === wideAtom.id
          ? candidate.fromAtomId
          : undefined;
      const neighbor = neighborId ? atomById.get(neighborId) : undefined;
      if (!neighbor) {
        return [];
      }
      const dx = neighbor.x - wideAtom.x;
      const dy = neighbor.y - wideAtom.y;
      const length = Math.hypot(dx, dy);
      return length > 0.001
        ? [{
            bond: candidate,
            length,
            unit: { x: dx / length, y: dy / length }
          }]
        : [];
    });
  // Changing a regular bond into a wedge must retain the regular bond's centerline as the wedge
  // axis. ChemDraw's toggle behavior makes this especially clear: the broad end expands equally to
  // both sides while every neighboring bond remains fixed. Keep the full 24%-of-bond base centered
  // on the atom instead of pushing the entire flare toward the outside of the turn.
  const halfWidth = width / 2;
  const wideLeft = {
    x: wideAtom.x + geometry.normal.x * halfWidth,
    y: wideAtom.y + geometry.normal.y * halfWidth
  };
  const wideRight = {
    x: wideAtom.x - geometry.normal.x * halfWidth,
    y: wideAtom.y - geometry.normal.y * halfWidth
  };
  const result: {
    wideLeft: LayoutPoint;
    wideRight: LayoutPoint;
    leftContinuation?: LayoutPoint;
    rightContinuation?: LayoutPoint;
  } = { wideLeft, wideRight };

  // Two wedges that are both broad at the same carbon must share one outside corner. Rendering
  // their centered bases independently leaves two visible horns ("twin peaks") at the turn.
  // Intersect the two outside taper edges and give both polygons that same miter point, just as a
  // continuous stroked path would do. The inside corners remain centered on the atom and are
  // covered by the normal carbon-junction fill.
  const adjacentWideEndWedges = adjacentConnections.filter((connection) =>
    nativeBondDisplayStyle(connection.bond) === "wedge" &&
    connection.bond.toAtomId === wideAtom.id
  );
  if (adjacentWideEndWedges.length === 1) {
    const adjacentConnection = adjacentWideEndWedges[0]!;
    // A label at the adjacent wedge's narrow end trims its rendered segment, so that wedge fails
    // the exact-endpoint guard above: it skips mitering and caps its base width by the shorter
    // visible length. A shared corner computed here from its full atom-to-atom flare would never
    // meet any edge it actually draws, so keep the plain centered base instead.
    const adjacentNarrowAtom = atomById.get(adjacentConnection.bond.fromAtomId);
    const adjacentNarrowLabel = adjacentNarrowAtom
      ? atomDisplayLabel(
          adjacentNarrowAtom,
          object.bonds,
          nativeMoleculeAtomLabelStyle(
            object,
            adjacentNarrowAtom.id,
            nativeDrawingStyleFromObjectStyle(object.style)
          ),
          object.atoms,
          resolution
        )
      : undefined;
    if (adjacentNarrowLabel !== undefined) {
      return result;
    }
    const adjacentDrawingStyle = nativeMoleculeBondDrawingStyle(
      object,
      adjacentConnection.bond.id
    );
    const adjacentWidth = nativeWedgeWidth(
      adjacentDrawingStyle,
      adjacentConnection.length
    );
    const sharedMiter = nativeSharedWideEndWedgeMiter(
      { x: segment.x1, y: segment.y1 },
      wideAtom,
      geometry,
      width,
      adjacentConnection.unit,
      adjacentConnection.length,
      adjacentWidth
    );
    if (sharedMiter) {
      if (sharedMiter.currentSide === "left") {
        result.wideLeft = sharedMiter.point;
      } else {
        result.wideRight = sharedMiter.point;
      }
    }
    return result;
  }

  // A narrow-end stereo bond does not own either outside corner at this carbon. It may therefore
  // coexist with one ordinary bond without forcing the broad solid wedge back to an isolated,
  // centered base. This is the common wedge + hash + plain-bond stereocenter: the ordinary bond
  // still owns the visible continuation, while the narrow hash emerges from the carbon center.
  const plainSingleConnections = adjacentConnections.filter((connection) =>
    connection.bond.order === "single" &&
    nativeBondDisplayStyle(connection.bond) === undefined
  );
  const nonPlainConnectionsAreNarrowStereo = adjacentConnections.every((connection) => {
    if (plainSingleConnections.includes(connection)) {
      return true;
    }
    const style = nativeBondDisplayStyle(connection.bond);
    return (
      (style === "wedge" || style === "hashed") &&
      connection.bond.fromAtomId === wideAtom.id
    );
  });
  if (
    plainSingleConnections.length !== 1 ||
    !nonPlainConnectionsAreNarrowStereo
  ) {
    return result;
  }
  const adjacentConnection = plainSingleConnections[0]!;

  // A plain single bond must cover the wedge's entire broad edge. Continue both wedge corners only
  // far enough to meet the unchanged neighboring stroke. This overlap is fully inside that stroke:
  // visually, only the selected bond changes from a centerline into a taper.
  const adjacentDrawingStyle = nativeMoleculeBondDrawingStyle(
    object,
    adjacentConnection.bond.id
  );
  const adjacentHalfStroke = nativeBondStrokeWidth(
    adjacentConnection.bond,
    adjacentDrawingStyle
  ) / 2;
  const adjacentNormal = {
    x: -adjacentConnection.unit.y,
    y: adjacentConnection.unit.x
  };
  const adjacentEdgeLeftAtAtom = {
    x: wideAtom.x + adjacentNormal.x * adjacentHalfStroke,
    y: wideAtom.y + adjacentNormal.y * adjacentHalfStroke
  };
  const adjacentEdgeRightAtAtom = {
    x: wideAtom.x - adjacentNormal.x * adjacentHalfStroke,
    y: wideAtom.y - adjacentNormal.y * adjacentHalfStroke
  };
  const leftAssignment =
    distance(wideLeft, adjacentEdgeLeftAtAtom) + distance(wideRight, adjacentEdgeRightAtAtom);
  const rightAssignment =
    distance(wideLeft, adjacentEdgeRightAtAtom) + distance(wideRight, adjacentEdgeLeftAtAtom);
  let leftEdgeAtAtom: LayoutPoint;
  let rightEdgeAtAtom: LayoutPoint;
  if (leftAssignment <= rightAssignment) {
    leftEdgeAtAtom = adjacentEdgeLeftAtAtom;
    rightEdgeAtAtom = adjacentEdgeRightAtAtom;
  } else {
    leftEdgeAtAtom = adjacentEdgeRightAtAtom;
    rightEdgeAtAtom = adjacentEdgeLeftAtAtom;
  }

  // The visible wedge edges must flow directly into the two parallel edges of the ordinary bond.
  // Keeping the old centered base corners made each edge take a short diagonal step before it
  // reached the regular stroke, producing a little roof/bump. Intersect each taper edge with its
  // assigned regular-bond edge instead. The continuation remains as overlap inside the unchanged
  // regular stroke, while the outside silhouette becomes one clean publication-style miter.
  const leftMiter = infiniteLineIntersection(
    { x: segment.x1, y: segment.y1 },
    wideLeft,
    leftEdgeAtAtom,
    {
      x: leftEdgeAtAtom.x + adjacentConnection.unit.x,
      y: leftEdgeAtAtom.y + adjacentConnection.unit.y
    }
  );
  const rightMiter = infiniteLineIntersection(
    { x: segment.x1, y: segment.y1 },
    wideRight,
    rightEdgeAtAtom,
    {
      x: rightEdgeAtAtom.x + adjacentConnection.unit.x,
      y: rightEdgeAtAtom.y + adjacentConnection.unit.y
    }
  );
  const miterLimit = Math.max(width, adjacentHalfStroke * 2) * 2;
  if (
    !leftMiter ||
    !rightMiter ||
    distance(leftMiter, wideAtom) > miterLimit ||
    distance(rightMiter, wideAtom) > miterLimit
  ) {
    // Near-collinear junctions reject the miter, and then the continuation overlap is NOT hidden
    // by the adjacent stroke: extending the full-width centered base along a bond of ordinary
    // stroke width paints a visible barb past the wide atom. Fall back to the plain centered base.
    return result;
  }
  result.wideLeft = leftMiter;
  result.wideRight = rightMiter;

  // Carry the overlap slightly beyond whichever miter lands farther along the regular bond. This
  // keeps the five-point fill ordered and prevents a sub-pixel fold-back on the inside edge, while
  // remaining entirely hidden under the unchanged regular-bond stroke.
  const leftForward = (
    (result.wideLeft.x - wideAtom.x) * adjacentConnection.unit.x +
    (result.wideLeft.y - wideAtom.y) * adjacentConnection.unit.y
  );
  const rightForward = (
    (result.wideRight.x - wideAtom.x) * adjacentConnection.unit.x +
    (result.wideRight.y - wideAtom.y) * adjacentConnection.unit.y
  );
  const continuationLength = Math.min(
    adjacentConnection.length * 0.5,
    Math.max(halfWidth, leftForward, rightForward, 0) + adjacentHalfStroke
  );
  result.leftContinuation = {
    x: leftEdgeAtAtom.x + adjacentConnection.unit.x * continuationLength,
    y: leftEdgeAtAtom.y + adjacentConnection.unit.y * continuationLength
  };
  result.rightContinuation = {
    x: rightEdgeAtAtom.x + adjacentConnection.unit.x * continuationLength,
    y: rightEdgeAtAtom.y + adjacentConnection.unit.y * continuationLength
  };
  return result;
}

function nativeSharedWideEndWedgeMiter(
  currentTip: LayoutPoint,
  wideAtom: LayoutPoint,
  currentGeometry: NonNullable<ReturnType<typeof nativeSegmentVectorGeometry>>,
  currentWidth: number,
  adjacentRay: LayoutPoint,
  adjacentLength: number,
  adjacentWidth: number
): { point: LayoutPoint; currentSide: "left" | "right" } | undefined {
  const currentRay = {
    x: currentTip.x - wideAtom.x,
    y: currentTip.y - wideAtom.y
  };
  const turn = cross(currentRay, adjacentRay);
  if (Math.abs(turn) <= crossingIntersectionEpsilon) {
    return undefined;
  }

  const currentHalfWidth = currentWidth / 2;
  const currentWideLeft = {
    x: wideAtom.x + currentGeometry.normal.x * currentHalfWidth,
    y: wideAtom.y + currentGeometry.normal.y * currentHalfWidth
  };
  const currentWideRight = {
    x: wideAtom.x - currentGeometry.normal.x * currentHalfWidth,
    y: wideAtom.y - currentGeometry.normal.y * currentHalfWidth
  };

  // adjacentRay points from the shared atom toward the other wedge's narrow end. Its wedge axis
  // runs in the opposite direction, so this is the normal for the adjacent tip-to-atom segment.
  const adjacentNormal = {
    x: adjacentRay.y,
    y: -adjacentRay.x
  };
  const adjacentHalfWidth = adjacentWidth / 2;
  const adjacentWideLeft = {
    x: wideAtom.x + adjacentNormal.x * adjacentHalfWidth,
    y: wideAtom.y + adjacentNormal.y * adjacentHalfWidth
  };
  const adjacentWideRight = {
    x: wideAtom.x - adjacentNormal.x * adjacentHalfWidth,
    y: wideAtom.y - adjacentNormal.y * adjacentHalfWidth
  };
  const adjacentTip = {
    x: wideAtom.x + adjacentRay.x * adjacentLength,
    y: wideAtom.y + adjacentRay.y * adjacentLength
  };

  const currentSide = turn > 0 ? "left" : "right";
  const currentOutside = currentSide === "left" ? currentWideLeft : currentWideRight;
  const adjacentOutside = turn > 0 ? adjacentWideRight : adjacentWideLeft;
  const point = infiniteLineIntersection(
    currentTip,
    currentOutside,
    adjacentTip,
    adjacentOutside
  );
  if (
    !point ||
    distance(point, wideAtom) > Math.max(currentWidth, adjacentWidth) * 2
  ) {
    return undefined;
  }
  return { point, currentSide };
}

function infiniteLineIntersection(
  leftStart: LayoutPoint,
  leftThrough: LayoutPoint,
  rightStart: LayoutPoint,
  rightThrough: LayoutPoint
): LayoutPoint | undefined {
  const leftVector = {
    x: leftThrough.x - leftStart.x,
    y: leftThrough.y - leftStart.y
  };
  const rightVector = {
    x: rightThrough.x - rightStart.x,
    y: rightThrough.y - rightStart.y
  };
  const denominator = cross(leftVector, rightVector);
  if (Math.abs(denominator) <= crossingIntersectionEpsilon) {
    return undefined;
  }
  const originDelta = {
    x: rightStart.x - leftStart.x,
    y: rightStart.y - leftStart.y
  };
  const leftT = cross(originDelta, rightVector) / denominator;
  const point = {
    x: leftStart.x + leftVector.x * leftT,
    y: leftStart.y + leftVector.y * leftT
  };
  return Number.isFinite(point.x) && Number.isFinite(point.y) ? point : undefined;
}

function nativeHashedWedgePlan(
  segment: Pick<PageBondLineSegment, "x1" | "y1" | "x2" | "y2">,
  drawingStyle: NativeDrawingStyle,
  object: MoleculeObject,
  bond: CoreMoleculeBond,
  crossingGaps: readonly BondCrossingGap[],
  resolution: NativeBondOrderResolution
): {
  hashes: Pick<PageBondLineSegment, "x1" | "y1" | "x2" | "y2">[];
  strokeWidth: number;
  terminalJoin?: { index: number; points: string };
} {
  const strokeWidth = bond
    ? nativeBondStrokeWidth(bond, drawingStyle)
    : drawingStyle.bondStrokeWidthPx;
  const geometry = nativeSegmentVectorGeometry(segment);
  if (!geometry) {
    return { hashes: [], strokeWidth };
  }

  const profileLength = nativeStereoBondProfileLength(
    geometry.length,
    object,
    bond
  );
  const hashSpacing = Math.max(2, drawingStyle.bondHashSpacingPx);
  const nominalBondLength = Math.max(hashSpacing, drawingStyle.bondLengthPx);
  const nominalHashCount = Math.max(5, Math.round(nominalBondLength / hashSpacing));
  const wideEndCollides = Boolean(
    object && bond && nativeHashedWedgeWideEndCollides(object, bond, segment)
  );
  // Collision handling omits the terminal bar at the shared broad endpoint. Start with at least
  // three bars in that case so even a short wedge retains the two marks needed to read as hashed.
  const minimumHashCount = wideEndCollides ? 3 : 2;
  const minimumWhiteGap = Math.max(1, strokeWidth);
  const maximumReadableHashCount = Math.max(
    minimumHashCount,
    Math.floor(
      geometry.length /
        (strokeWidth + minimumWhiteGap)
    )
  );
  const hashCount = Math.max(
    minimumHashCount,
    // White space is part of a hashed wedge's meaning. Count bars from the visible ink length and
    // keep each white interval at least one stroke wide, so antialiasing cannot fuse a short bond
    // into a solid wedge at fit-to-page zoom. The independent profileLength below still preserves
    // the full atom-to-atom flare.
    Math.min(
      24,
      maximumReadableHashCount,
      Math.round(nominalHashCount * geometry.length / nominalBondLength)
    )
  );
  const maxWidth = nativeWedgeWidth(drawingStyle, profileLength);
  const minWidth = Math.min(maxWidth, strokeWidth);
  const visibleHashCount = wideEndCollides ? hashCount - 1 : hashCount;
  const nominalCenterSpacing = geometry.length / hashCount;
  const requiredCenterSpacing = strokeWidth + minimumWhiteGap;
  const maximumFittingCenterSpacing = visibleHashCount > 1
    ? Math.max(0, (geometry.length - strokeWidth) / (visibleHashCount - 1))
    : geometry.length;
  const collisionCenterSpacing = Math.min(
    maximumFittingCenterSpacing,
    Math.max(nominalCenterSpacing, requiredCenterSpacing)
  );
  const collisionFirstCenter = (
    geometry.length - collisionCenterSpacing * (visibleHashCount - 1)
  ) / 2;
  const hashes = Array.from({ length: visibleHashCount }, (_, index) => {
    // Do not put a bar at the narrow stereocenter endpoint: it merges into the adjoining bond
    // strokes and turns a five-element hash into four visible stripes. Publication-style wedges
    // place five bars at 20/40/60/80/100% of a full bond; shorter visible segments use fewer bars,
    // leaving every interval distinct while the wide base still meets the far atom. When another
    // broad stereo bond owns that endpoint, center the surviving bars after reserving an omitted
    // terminal position. Expand their axial spacing to one ink width plus one white ink-width gap
    // whenever that physically fits inside the bond.
    const distance = wideEndCollides
      ? collisionFirstCenter + collisionCenterSpacing * index
      : nominalCenterSpacing * (index + 1);
    const progress = distance / geometry.length;
    const center = {
      x: segment.x1 + geometry.unit.x * distance,
      y: segment.y1 + geometry.unit.y * distance
    };
    const halfWidth = (minWidth + (maxWidth - minWidth) * progress) / 2;
    return {
      x1: center.x + geometry.normal.x * halfWidth,
      y1: center.y + geometry.normal.y * halfWidth,
      x2: center.x - geometry.normal.x * halfWidth,
      y2: center.y - geometry.normal.y * halfWidth
    };
  });
  if (wideEndCollides) {
    return { hashes, strokeWidth };
  }

  const wideEndMiter = object && bond
    ? nativeWedgeWideEndMiter(object, bond, segment, geometry, maxWidth, resolution)
    : undefined;
  const terminalHash = hashes.at(-1);
  if (
    !terminalHash ||
    !wideEndMiter?.leftContinuation ||
    !wideEndMiter.rightContinuation
  ) {
    return { hashes, strokeWidth };
  }

  // Individual hash bars are split by crossing gaps at the call sites, but the solid terminal
  // band is a polygon and would paint straight across a gap at the wide end. Run the same
  // splitter over the band's axial extent; if a gap touches it, keep the plain terminal crossbar
  // (which then participates in normal gap splitting) instead of the band.
  const bandAxis = {
    x1: segment.x2 - geometry.unit.x * strokeWidth,
    y1: segment.y2 - geometry.unit.y * strokeWidth,
    x2: segment.x2,
    y2: segment.y2
  };
  const bandAxisPieces = splitSegmentByCrossingGaps(bandAxis, crossingGaps);
  if (bandAxisPieces.length !== 1 || bandAxisPieces[0] !== bandAxis) {
    return { hashes, strokeWidth };
  }

  // A complete terminal crossbar sticks out on both sides of the ordinary bond leaving the wide
  // carbon. Replace only that last bar with a filled band: its tip-side edge is exactly the leading
  // edge of the old hash stroke, while its two taper edges meet the same clean miters used by a
  // solid wedge and continue beneath the regular bond. The fifth stripe remains visible, but its
  // root is absorbed into the backbone instead of reading as a hook or tiny letter.
  const halfStroke = strokeWidth / 2;
  const terminalNearLeft = {
    x: terminalHash.x1 - geometry.unit.x * halfStroke,
    y: terminalHash.y1 - geometry.unit.y * halfStroke
  };
  const terminalNearRight = {
    x: terminalHash.x2 - geometry.unit.x * halfStroke,
    y: terminalHash.y2 - geometry.unit.y * halfStroke
  };
  const terminalJoinPoints = [
    terminalNearLeft,
    wideEndMiter.wideLeft,
    wideEndMiter.leftContinuation,
    wideEndMiter.rightContinuation,
    wideEndMiter.wideRight,
    terminalNearRight
  ].map((point) => `${formatNumber(point.x)},${formatNumber(point.y)}`).join(" ");
  return {
    hashes: hashes.slice(0, -1),
    strokeWidth,
    terminalJoin: {
      index: hashes.length - 1,
      points: terminalJoinPoints
    }
  };
}

function nativeStereoBondProfileLength(
  visibleLength: number,
  object?: MoleculeObject,
  bond?: CoreMoleculeBond
): number {
  if (!object || !bond) {
    return visibleLength;
  }
  const fromAtom = object.atoms.find((atom) => atom.id === bond.fromAtomId);
  const toAtom = object.atoms.find((atom) => atom.id === bond.toAtomId);
  if (!fromAtom || !toAtom) {
    return visibleLength;
  }

  // Atom labels shorten only the amount of stereo ink that remains visible; they must not change
  // the stereochemical profile itself. Base hash count and flare on the complete atom-to-atom
  // length so an N/O label cannot collapse a hashed wedge into four nearly equal dashes.
  return Math.max(visibleLength, distance(fromAtom, toAtom));
}

function nativeHashedWedgeWideEndCollides(
  object: MoleculeObject,
  bond: CoreMoleculeBond,
  segment: Pick<PageBondLineSegment, "x1" | "y1" | "x2" | "y2">
): boolean {
  const wideAtom = object.atoms.find((atom) => atom.id === bond.toAtomId);
  if (!wideAtom || distance(wideAtom, { x: segment.x2, y: segment.y2 }) > 0.001) {
    return false;
  }

  // When two hashed wedges widen toward the same atom, their terminal bars cross and read as the
  // letter X. Publication drawings omit those two colliding bars while keeping the preceding taper.
  // Do this only at the shared wide endpoint; ordinary five-bar hashes remain unchanged.
  return object.bonds.filter((candidate) =>
    candidate.toAtomId === wideAtom.id && nativeBondDisplayStyle(candidate) === "hashed"
  ).length > 1;
}

function nativeSegmentVectorGeometry(
  segment: Pick<PageBondLineSegment, "x1" | "y1" | "x2" | "y2">
): { length: number; unit: { x: number; y: number }; normal: { x: number; y: number } } | undefined {
  const dx = segment.x2 - segment.x1;
  const dy = segment.y2 - segment.y1;
  const length = Math.hypot(dx, dy);
  if (length === 0) {
    return undefined;
  }

  const unit = { x: dx / length, y: dy / length };
  return {
    length,
    unit,
    normal: { x: -unit.y, y: unit.x }
  };
}

/** True for double bonds that default to Center: acyclic C=X or terminal heteroatom doubles.
 * Test connectivity without this edge so exocyclic bonds and degenerate ring geometry are
 * classified by topology. Callers converting a single bond pass a copy with order double.
 */
export function isDefaultCenteredDoubleBond(
  object: MoleculeObject,
  bond: CoreMoleculeBond
): boolean {
  if (bond.order !== "double") return false;
  const atomsById = bondEndsFastPathEnabled() ? firstAtomsById(object.atoms) : undefined;
  const from = atomsById ? atomsById.get(bond.fromAtomId) : object.atoms.find((atom) => atom.id === bond.fromAtomId);
  const to = atomsById ? atomsById.get(bond.toAtomId) : object.atoms.find((atom) => atom.id === bond.toAtomId);
  if (!from || !to) return false;
  const a = nativeElementFromAtomLabel(from.element);
  const b = nativeElementFromAtomLabel(to.element);
  const carbonHeteroatom = (a === "C" && b !== "C" && b !== "H") || (b === "C" && a !== "C" && a !== "H");
  if (!carbonHeteroatom && !isTerminalHeteroatomDoubleBond(from, to, object, bond)) {
    return false;
  }
  // Whether no other path joins the bond's atoms is whether the bond is a bridge of its bond graph: one
  // search per bond list answers every bond, where the walk below is a search of the molecule per bond. The set
  // answers only for the list's own bond: the list's bond with this id must join the same two atoms (a copy with
  // another order, as a caller converting a single bond passes, does). A bond not in the list, or one whose id the
  // list gives to a bond between other atoms, takes the walk, which reads it against the list as it is.
  const graph = bondEndsFastPathEnabled() ? bondGraphBridges(object.bonds) : undefined;
  const listed = graph?.byId.get(bond.id);
  if (graph && listed && ((listed.fromAtomId === bond.fromAtomId && listed.toAtomId === bond.toAtomId)
    || (listed.fromAtomId === bond.toAtomId && listed.toAtomId === bond.fromAtomId))) {
    bondEndsFastPathWork.centredByBridgeSet++;
    return graph.bridges.has(bond.id);
  }
  const adjacency = new Map<string, string[]>();
  for (const edge of object.bonds) {
    if (edge.id === bond.id) continue;
    adjacency.set(edge.fromAtomId, [...(adjacency.get(edge.fromAtomId) ?? []), edge.toAtomId]);
    adjacency.set(edge.toAtomId, [...(adjacency.get(edge.toAtomId) ?? []), edge.fromAtomId]);
  }
  const visited = new Set([bond.fromAtomId]);
  const pending = [bond.fromAtomId];
  for (let index = 0; index < pending.length; index++) {
    for (const id of adjacency.get(pending[index]!) ?? []) {
      if (id === bond.toAtomId) return false;
      if (!visited.has(id)) { visited.add(id); pending.push(id); }
    }
  }
  return true;
}

const firstAtomIndices = new WeakMap<readonly MoleculeAtom[], ReadonlyMap<string, MoleculeAtom>>();

/** By id, the first atom of the list with it: what `atoms.find` by id returns, built once per atom list. */
function firstAtomsById(atoms: readonly MoleculeAtom[]): ReadonlyMap<string, MoleculeAtom> {
  let index = firstAtomIndices.get(atoms);
  if (!index) {
    const byId = new Map<string, MoleculeAtom>();
    for (const atom of atoms) if (!byId.has(atom.id)) byId.set(atom.id, atom);
    firstAtomIndices.set(atoms, index = byId);
  }
  return index;
}

/** A bond list's bridges (`bondGraphBridges`), and its bonds by id. */
interface BondGraphBridges {
  bridges: ReadonlySet<string>;
  byId: ReadonlyMap<string, CoreMoleculeBond>;
}

const bondGraphBridgeSets = new WeakMap<readonly CoreMoleculeBond[], BondGraphBridges | null>();

/**
 * The ids of the bonds no other path of bonds joins the atoms of (bridges, `moleculeBridgeBondIds`), shared per
 * bond list, with the list's bonds by id: what `isDefaultCenteredDoubleBond` walks the molecule to learn, bond by
 * bond, for the list's own bonds. Undefined for a list with a repeated bond id or a bond from an atom to itself,
 * where a bridge is not the walk's answer; those take the walk.
 */
function bondGraphBridges(bonds: readonly CoreMoleculeBond[]): BondGraphBridges | undefined {
  let bridges = bondGraphBridgeSets.get(bonds);
  if (bridges === undefined) {
    bridges = null;
    const ids = new Map<string, CoreMoleculeBond>();
    const adjacency = new Map<string, MoleculeFillAdjacencyEdge[]>();
    let plain = true;
    for (const bond of bonds) {
      if (ids.has(bond.id) || bond.fromAtomId === bond.toAtomId) { plain = false; break; }
      ids.set(bond.id, bond);
      let fromEdges = adjacency.get(bond.fromAtomId);
      if (!fromEdges) adjacency.set(bond.fromAtomId, fromEdges = []);
      fromEdges.push({ atomId: bond.toAtomId, bondId: bond.id });
      let toEdges = adjacency.get(bond.toAtomId);
      if (!toEdges) adjacency.set(bond.toAtomId, toEdges = []);
      toEdges.push({ atomId: bond.fromAtomId, bondId: bond.id });
    }
    if (plain) bridges = { bridges: moleculeBridgeBondIds(adjacency), byId: ids };
    bondGraphBridgeSets.set(bonds, bridges);
  }
  return bridges ?? undefined;
}

/** The same symmetric rule used by the canvas, exports, joins and Spin 3D. Automatic is
 * stored as an unset side for new bonds (the explicit automatic spelling is also accepted).
 * Explicit display choices always win.
 */
export function doubleBondRendersSymmetric(
  _fromAtom: MoleculeAtom,
  _toAtom: MoleculeAtom,
  object: MoleculeObject,
  bond: CoreMoleculeBond,
  _ringInteriorSide: DoubleBondSide | undefined
): boolean {
  return bond.order === "double" && (bond.display?.doubleBondSide === "center" || (
    (bond.display?.doubleBondSide === undefined || bond.display.doubleBondSide === "automatic") &&
    isDefaultCenteredDoubleBond(object, bond)
  ));
}

/** Where the canvas draws a double bond's second stroke, resolving Automatic exactly as
 * `bondLineSegments` does: "left" is the bond's +normal side, as stored in
 * `display.doubleBondSide`. Undefined for a bond that is not a drawable double bond. */
export function renderedDoubleBondSide(
  object: MoleculeObject,
  bond: CoreMoleculeBond
): "left" | "center" | "right" | undefined {
  if (bond.order !== "double") return undefined;
  const fromAtom = object.atoms.find(atom => atom.id === bond.fromAtomId);
  const toAtom = object.atoms.find(atom => atom.id === bond.toAtomId);
  if (!fromAtom || !toAtom) return undefined;
  if (bond.stereo === "either") return "center";
  const ringInteriorSide = ringInteriorBondSides(object).get(bond.id);
  if (doubleBondRendersSymmetric(fromAtom, toAtom, object, bond, ringInteriorSide)) return "center";
  const explicit = bond.display?.doubleBondSide === "automatic" ? undefined : bond.display?.doubleBondSide;
  const side = explicit ?? ringInteriorSide ?? terminalHeteroatomDoubleBondInnerSide(fromAtom, toAtom, object, bond) ?? "left";
  return side === "automatic" ? "left" : side;
}

export function isTerminalHeteroatomDoubleBond(
  fromAtom: MoleculeAtom,
  toAtom: MoleculeAtom,
  object: MoleculeObject,
  bond: CoreMoleculeBond
): boolean {
  if (bond.order !== "double") {
    return false;
  }

  return isTerminalHeteroatom(fromAtom, object) || isTerminalHeteroatom(toAtom, object);
}

function terminalHeteroatomDoubleBondInnerSide(
  fromAtom: MoleculeAtom,
  toAtom: MoleculeAtom,
  object: MoleculeObject,
  bond: CoreMoleculeBond
): DoubleBondSide | undefined {
  if (!isTerminalHeteroatomDoubleBond(fromAtom, toAtom, object, bond)) {
    return undefined;
  }

  const terminalAtom = isTerminalHeteroatom(fromAtom, object) ? fromAtom : toAtom;
  const junctionAtom = terminalAtom.id === fromAtom.id ? toAtom : fromAtom;
  const atomById = new Map(object.atoms.map((atom) => [atom.id, atom]));
  const adjacentAtoms = object.bonds
    .filter((candidate) => candidate.id !== bond.id)
    .flatMap((candidate) => {
      const neighborId = candidate.fromAtomId === junctionAtom.id
        ? candidate.toAtomId
        : candidate.toAtomId === junctionAtom.id
          ? candidate.fromAtomId
          : undefined;
      const neighbor = neighborId ? atomById.get(neighborId) : undefined;
      return neighbor && nativeElementFromAtomLabel(neighbor.element) !== "H"
        ? [neighbor]
        : [];
    });
  if (adjacentAtoms.length !== 1) {
    return undefined;
  }

  const bondDx = toAtom.x - fromAtom.x;
  const bondDy = toAtom.y - fromAtom.y;
  const bondLength = Math.hypot(bondDx, bondDy);
  if (bondLength <= 0.001) {
    return undefined;
  }

  const normal = { x: -bondDy / bondLength, y: bondDx / bondLength };
  const adjacentDirection = {
    x: adjacentAtoms[0]!.x - junctionAtom.x,
    y: adjacentAtoms[0]!.y - junctionAtom.y
  };
  const adjacentSide = adjacentDirection.x * normal.x + adjacentDirection.y * normal.y;
  if (Math.abs(adjacentSide) <= 0.001) {
    return undefined;
  }

  return adjacentSide > 0 ? "left" : "right";
}

/**
 * Which ends of a double bond draw their secondary line FLUSH with the primary instead of inset.
 *
 * A terminal methylene (=CH2) has no backbone junction to tuck the short line away from, so insetting
 * it just makes the bond look truncated. Exported because the 3D spin overlay draws the same bond and
 * must reach the same answer: it copied the inset formula but not this exception, so ethylene and
 * every terminal alkene drew shortened while spinning and flush once committed — the divergence
 * AGENTS.md 5.26 exists to prevent.
 */
export function doubleBondSecondaryFlushEnds(
  fromAtom: MoleculeAtom,
  toAtom: MoleculeAtom,
  object: MoleculeObject,
  bond: CoreMoleculeBond
): { from: boolean; to: boolean } {
  const methyleneEnds = terminalMethyleneCarbons(fromAtom, toAtom, object, bond);
  return {
    from: methyleneEnds.some((atom) => atom.id === fromAtom.id),
    to: methyleneEnds.some((atom) => atom.id === toAtom.id)
  };
}

function terminalMethyleneCarbons(
  fromAtom: MoleculeAtom,
  toAtom: MoleculeAtom,
  object: MoleculeObject,
  bond: CoreMoleculeBond
): MoleculeAtom[] {
  if (bond.order !== "double") {
    return [];
  }
  if (
    nativeElementFromAtomLabel(fromAtom.element) !== "C" ||
    nativeElementFromAtomLabel(toAtom.element) !== "C"
  ) {
    return [];
  }

  // Both ends can qualify (ethylene): each terminal CH2 keeps its secondary line flush, so the
  // symmetric molecule renders symmetrically instead of favoring whichever atom comes first.
  return [fromAtom, toAtom].filter((atom) =>
    atom.formalCharge === 0 &&
    atomBondCount(object, atom.id) === 1
  );
}

function isTerminalHeteroatom(atom: MoleculeAtom, object: MoleculeObject): boolean {
  const element = nativeElementFromAtomLabel(atom.element);
  if (element === "C" || element === "H") return false;
  const atoms = new Map(object.atoms.map((candidate) => [candidate.id, candidate]));
  const heavyBonds = object.bonds.filter((bond) => {
    const neighborId = bond.fromAtomId === atom.id ? bond.toAtomId
      : bond.toAtomId === atom.id ? bond.fromAtomId : undefined;
    return neighborId !== undefined && nativeElementFromAtomLabel(atoms.get(neighborId)?.element ?? "") !== "H";
  });
  return heavyBonds.length === 1;
}

function atomBondCount(object: MoleculeObject, atomId: string): number {
  return object.bonds.filter((bond) => bond.fromAtomId === atomId || bond.toAtomId === atomId).length;
}

function nativeMoleculeBondColor(
  object: MoleculeObject,
  bond: CoreMoleculeBond,
  drawingStyle: NativeDrawingStyle
): string {
  const baseColor = styleColorMapValue(object.style.bondColors, bond.id) ?? drawingStyle.bondColor;
  return depthCuedBondColor(baseColor, bond.display?.depthWeight);
}

const drawingBondIndices = new WeakMap<readonly CoreMoleculeBond[], ReadonlyMap<string, CoreMoleculeBond>>();
const legacyPublisherStyleDimensions: Readonly<Record<string, { boldWidth: number }>> = {
  [Acs1996StylePreset.id]: { boldWidth: 2 * 22 / 14.4 },
  [RscJournalStylePreset.id]: { boldWidth: 1.6 * 22 / 14.4 }
};

/** The core preset whose drawing rules a style follows: its own, or for a file's own style the core preset it is
 *  stated over (`cdxmlImportedStyleBasePresetId`, #655 b round 23). */
function drawingRulesPresetId(drawingStyle: Pick<NativeDrawingStyle, "stylePresetId">): string {
  return cdxmlImportedStyleBasePresetId(drawingStyle.stylePresetId) ?? drawingStyle.stylePresetId;
}

export function nativeMoleculeBondDrawingStyle(
  object: MoleculeObject,
  bondId: string,
  drawingStyle: NativeDrawingStyle = nativeDrawingStyleFromObjectStyle(object.style)
): NativeDrawingStyle {
  const strokeWidth = styleNumberMapValue(object.style.bondStrokeWidths, bondId) ?? drawingStyle.bondStrokeWidthPx;
  const bondLength = styleNumberMapValue(object.style.bondLengths, bondId) ?? drawingStyle.bondLengthPx;
  let boldWidth = styleNumberMapValue(object.style.bondBoldWidths, bondId) ?? drawingStyle.bondBoldWidthPx;
  // Documents replace edited bond arrays. Index once, rather than adding a graph
  // scan for every style lookup in rendering, crossings and the inspector.
  let byId = drawingBondIndices.get(object.bonds);
  if (!byId) {
    byId = new Map(object.bonds.map(bond => [bond.id, bond]));
    drawingBondIndices.set(object.bonds, byId);
  }
  const bond = byId.get(bondId);
  // A file's own style rescales bold bonds exactly as its base preset does (`drawingRulesPresetId`): a BoldWidth that
  // is the base's is resized with the line width and bond length, one the file states otherwise is kept.
  const rulesPresetId = drawingRulesPresetId(drawingStyle);
  if (bond && bond.order !== "unknown" && nativeBondDisplayStyle(bond) === "bold"
    && styleNumberMapValue(object.style.bondBoldWidths, bondId) === undefined) {
    const preset = NativeStylePresets.find(preset => preset.id === rulesPresetId)?.drawing ?? DefaultNativeDrawingStyle;
    // Presets store the historical bold/wedge width in one field. Keep wedge dimensions
    // intact, but size bold ink against both line width and bond length.
    // A custom molecule width or a per-bond width remains authoritative.
    const presetWidth = preset.bondBoldWidthPx;
    const scaledPresetWidth = presetWidth * drawingStyle.bondStrokeWidthPx / preset.bondStrokeWidthPx;
    const legacy = legacyPublisherStyleDimensions[rulesPresetId];
    if (object.style.bondBoldWidthPx === undefined || Math.abs(boldWidth - presetWidth) < 1e-6
      || Math.abs(boldWidth - scaledPresetWidth) < 1e-6
      || (legacy !== undefined && Math.abs(boldWidth - legacy.boldWidth) < 1e-6)) {
      boldWidth = boldBondWidth(strokeWidth, bondLength);
    }
  }
  return {
    ...drawingStyle,
    bondLengthPx: bondLength,
    bondStrokeWidthPx: strokeWidth,
    bondBoldWidthPx: boldWidth,
    bondColor: styleColorMapValue(object.style.bondColors, bondId) ?? drawingStyle.bondColor,
    bondLineCap: styleBondLineCapMapValue(object.style.bondLineCaps, bondId) ?? drawingStyle.bondLineCap,
    bondSpacingMode: styleBondSpacingModeMapValue(object.style.bondSpacingModes, bondId) ?? drawingStyle.bondSpacingMode,
    bondSpacingPercent: styleNumberMapValue(object.style.bondSpacingPercents, bondId) ?? drawingStyle.bondSpacingPercent,
    multipleBondGapPx: styleNumberMapValue(object.style.bondMultipleBondGaps, bondId) ?? drawingStyle.multipleBondGapPx,
    doubleBondInsetPx: styleNumberMapValue(object.style.bondDoubleBondInsets, bondId) ?? drawingStyle.doubleBondInsetPx,
    bondMarginWidthPx: styleNumberMapValue(object.style.bondMarginWidths, bondId) ?? drawingStyle.bondMarginWidthPx,
    bondHashSpacingPx: styleNumberMapValue(object.style.bondHashSpacings, bondId) ?? drawingStyle.bondHashSpacingPx,
    bondOverlapClearancePx: styleNumberMapValue(object.style.bondOverlapClearances, bondId) ?? drawingStyle.bondOverlapClearancePx,
    bondIndicatorShowQuery: styleBooleanMapValue(
      object.style.bondIndicatorShowQueryByBondId,
      bondId
    ) ?? drawingStyle.bondIndicatorShowQuery,
    bondIndicatorShowStereochemistry: styleBooleanMapValue(
      object.style.bondIndicatorShowStereochemistryByBondId,
      bondId
    ) ?? drawingStyle.bondIndicatorShowStereochemistry,
    bondIndicatorShowReaction: styleBooleanMapValue(
      object.style.bondIndicatorShowReactionByBondId,
      bondId
    ) ?? drawingStyle.bondIndicatorShowReaction
  };
}

export function nativeMoleculeAtomIndicatorStyle(
  object: MoleculeObject,
  atomId: string,
  drawingStyle: NativeDrawingStyle = nativeDrawingStyleFromObjectStyle(object.style)
): NativeDrawingStyle {
  return {
    ...drawingStyle,
    atomIndicatorShowQuery: styleBooleanMapValue(
      object.style.atomIndicatorShowQueryByAtomId,
      atomId
    ) ?? drawingStyle.atomIndicatorShowQuery,
    atomIndicatorShowStereochemistry: styleBooleanMapValue(
      object.style.atomIndicatorShowStereochemistryByAtomId,
      atomId
    ) ?? drawingStyle.atomIndicatorShowStereochemistry,
    atomIndicatorShowEnhancedStereochemistry: styleBooleanMapValue(
      object.style.atomIndicatorShowEnhancedStereochemistryByAtomId,
      atomId
    ) ?? drawingStyle.atomIndicatorShowEnhancedStereochemistry,
    atomIndicatorShowAtomNumbers: styleBooleanMapValue(
      object.style.atomIndicatorShowAtomNumbersByAtomId,
      atomId
    ) ?? drawingStyle.atomIndicatorShowAtomNumbers
  };
}

/**
 * Perspective depth → bond color, shared by the committed 2D rendering AND the live
 * 3D spin overlay: far bonds fade toward a neutral grey, near bonds keep the full
 * drawing color.
 */
export function depthCuedBondColor(baseColor: string, depthWeight: number | undefined): string {
  if (depthWeight === undefined) {
    return baseColor;
  }

  const color = parseCssRgbColor(baseColor);
  if (!color) {
    return baseColor;
  }

  const near = clamp(depthWeight, 0, 1);
  const farGrey = 150;
  return rgbToHex({
    r: farGrey + (color.r - farGrey) * near,
    g: farGrey + (color.g - farGrey) * near,
    b: farGrey + (color.b - farGrey) * near
  });
}

/**
 * A labeled atom's depth weight, derived as the mean of the depth weights of the bonds meeting
 * it. Atoms don't carry a baked depth weight of their own, but the SAME derivation runs in the
 * committed 2D render and the live spin overlay — both average the identical per-bond weights —
 * so label depth-cueing matches on flatten (no snap on release). Returns undefined when no
 * incident bond is depth-cued (a near-planar view), i.e. no cue, exactly like the bonds.
 */
export function averageDefinedDepthWeights(weights: readonly (number | undefined)[]): number | undefined {
  let sum = 0;
  let count = 0;
  for (const weight of weights) {
    if (weight !== undefined) {
      sum += weight;
      count += 1;
    }
  }
  return count === 0 ? undefined : sum / count;
}

/**
 * Perspective depth → atom-label fill: the label counterpart of {@link depthCuedBondColor}. Fades
 * a far label toward light grey so it recedes with the bonds; near labels keep their base colour.
 * The far grey is a little darker than the bond fog (125 vs 150) so small glyphs stay legible at
 * the back. Shared by the committed render and the live overlay so releasing a spin re-shades
 * nothing.
 */
export function depthCuedLabelColor(baseColor: string, depthWeight: number | undefined): string {
  if (depthWeight === undefined) return baseColor;
  const color = parseCssRgbColor(baseColor);
  if (!color) return baseColor;
  const near = clamp(depthWeight, 0, 1);
  const farGrey = 125;
  return rgbToHex({
    r: farGrey + (color.r - farGrey) * near,
    g: farGrey + (color.g - farGrey) * near,
    b: farGrey + (color.b - farGrey) * near
  });
}

/**
 * Perspective depth → atom-label scale (0.92 far … 1.08 near). A gentle size cue echoing the bond
 * stroke-width cue, applied as a transform scale about the label anchor so the run layout and the
 * halo stay consistent. Kept subtle so the drawing doesn't visibly reflow while spinning.
 */
export function depthCuedLabelScale(depthWeight: number | undefined): number {
  if (depthWeight === undefined) return 1;
  return 0.92 + clamp(depthWeight, 0, 1) * 0.16;
}

/** Glyph-hugging halo stroke width — the paper-coloured knockout that replaces the label box. */
export function atomLabelHaloWidthPx(drawingStyle: NativeDrawingStyle): number {
  return drawingStyle.atomLabelFontSizePx * 0.3;
}

function parseCssRgbColor(value: string): { r: number; g: number; b: number } | undefined {
  const trimmed = value.trim();
  const shortHex = trimmed.match(/^#([0-9a-f]{3})$/i);
  if (shortHex?.[1]) {
    const [r, g, b] = shortHex[1].split("").map((channel) => parseInt(`${channel}${channel}`, 16));
    return { r, g, b };
  }

  const hex = trimmed.match(/^#([0-9a-f]{6})$/i);
  if (hex?.[1]) {
    return {
      r: parseInt(hex[1].slice(0, 2), 16),
      g: parseInt(hex[1].slice(2, 4), 16),
      b: parseInt(hex[1].slice(4, 6), 16)
    };
  }

  const rgb = trimmed.match(/^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)(?:\s*,\s*\d*(?:\.\d+)?)?\s*\)$/i);
  if (!rgb?.[1] || !rgb[2] || !rgb[3]) {
    return undefined;
  }

  return {
    r: clamp(Number(rgb[1]), 0, 255),
    g: clamp(Number(rgb[2]), 0, 255),
    b: clamp(Number(rgb[3]), 0, 255)
  };
}

function isDefaultAtomLabelBackgroundColor(value: string): boolean {
  const defaultColor = parseCssRgbColor(DefaultNativeDrawingStyle.atomLabelBackgroundColor);
  const trimmed = value.trim();
  const color = trimmed.toLowerCase() === "white"
    ? { r: 255, g: 255, b: 255 }
    : parseCssRgbColor(value);
  if (!defaultColor || !color
    || color.r !== defaultColor.r || color.g !== defaultColor.g || color.b !== defaultColor.b) {
    return false;
  }

  const alpha = trimmed.match(/^rgba?\(\s*\d+(?:\.\d+)?\s*,\s*\d+(?:\.\d+)?\s*,\s*\d+(?:\.\d+)?(?:\s*,\s*(\d*(?:\.\d+)?))?\s*\)$/i)?.[1];
  return alpha === undefined || Number(alpha) === 1;
}

function rgbToHex(color: { r: number; g: number; b: number }): string {
  return `#${hexChannel(color.r)}${hexChannel(color.g)}${hexChannel(color.b)}`;
}

function hexChannel(value: number): string {
  return Math.round(clamp(value, 0, 255)).toString(16).padStart(2, "0");
}

/** Per-atom molecule-style maps consumed by the native atom-label style resolver. */
export const NativeAtomLabelStyleMapKeys = [
  "atomLabelFontFamilies",
  "atomLabelFontSizes",
  "atomLabelFontWeights",
  "atomLabelFontStyles",
  "atomLabelColors",
  "atomLabelBackgroundColors",
  "atomLabelPaddings",
  "atomLabelBondClearances",
  "atomLabelAlignments",
  "atomLabelPlacements",
  "atomLabelShowTerminalCarbonsByAtomId",
  "atomLabelHideImplicitHydrogensByAtomId"
] as const satisfies readonly (keyof MoleculeObject["style"])[];

/**
 * The background an atom's label draws under its glyphs (`nativeMoleculeAtomLabelKnockoutColor`), or
 * "transparent" where none is set: the atom's own background, else the molecule's own other than paper
 * white. Without `atomId`, the molecule's. The Inspector reports this, so it shows what the drawing draws.
 */
export function nativeMoleculeAtomLabelBackgroundColor(object: MoleculeObject, atomId?: string): string {
  return nativeMoleculeAtomLabelKnockoutColor(
    object,
    atomId === undefined ? undefined : styleStringMapValue(object.style.atomLabelBackgroundColors, atomId),
    nativeDrawingStyleFromObjectStyle(object.style)
  );
}

/**
 * The knockout a label draws under its glyphs (`AtomLabelPlan.backgroundColor`), or "transparent" for
 * none. Bonds end a margin short of a label's ink on their own (`labelEndpointClearance`), so by default a
 * label draws nothing under its letters, on paper or on a coloured ring fill. Only a background the user
 * set is drawn, as a glyph-hugging halo of that colour: the atom's own (`perAtom`, from the per-atom map
 * `atomLabelBackgroundColors`, paper white included), or a molecule-wide colour other than paper white,
 * which every preset and CLI document stores as its default.
 */
function nativeMoleculeAtomLabelKnockoutColor(
  object: MoleculeObject,
  perAtom: string | undefined,
  drawingStyle: NativeDrawingStyle
): string {
  if (perAtom !== undefined) return perAtom;
  const molecule = object.style.atomLabelBackgroundColor;
  return typeof molecule === "string" && !isDefaultAtomLabelBackgroundColor(molecule)
    ? drawingStyle.atomLabelBackgroundColor
    : "transparent";
}

function nativeMoleculeAtomLabelColor(
  object: MoleculeObject,
  atomId: string,
  drawingStyle: NativeDrawingStyle
): string {
  return styleColorMapValue(object.style.atomLabelColors, atomId) ?? drawingStyle.atomLabelColor;
}

function nativeMoleculeAtomLabelStyle(
  object: MoleculeObject,
  atomId: string,
  drawingStyle: NativeDrawingStyle
): NativeDrawingStyle {
  return {
    ...drawingStyle,
    atomLabelFontFamily: styleStringMapValue(object.style.atomLabelFontFamilies, atomId) ?? drawingStyle.atomLabelFontFamily,
    atomLabelFontSizePx: styleNumberMapValue(object.style.atomLabelFontSizes, atomId) ?? drawingStyle.atomLabelFontSizePx,
    atomLabelFontWeight: styleNumberMapValue(object.style.atomLabelFontWeights, atomId) ?? drawingStyle.atomLabelFontWeight,
    atomLabelFontStyle: styleFontStyleMapValue(object.style.atomLabelFontStyles, atomId) ?? drawingStyle.atomLabelFontStyle,
    atomLabelColor: nativeMoleculeAtomLabelColor(object, atomId, drawingStyle),
    atomLabelBackgroundColor: nativeMoleculeAtomLabelKnockoutColor(
      object,
      styleStringMapValue(object.style.atomLabelBackgroundColors, atomId),
      drawingStyle
    ),
    atomLabelPaddingPx: styleNumberMapValue(object.style.atomLabelPaddings, atomId) ?? drawingStyle.atomLabelPaddingPx,
    atomLabelBondClearancePx: styleNumberMapValue(
      object.style.atomLabelBondClearances,
      atomId
    ) ?? drawingStyle.atomLabelBondClearancePx,
    atomLabelAlignment: styleAtomLabelAlignmentMapValue(
      object.style.atomLabelAlignments,
      atomId
    ) ?? drawingStyle.atomLabelAlignment,
    atomLabelPlacement: styleAtomLabelPlacementMapValue(
      object.style.atomLabelPlacements,
      atomId
    ) ?? drawingStyle.atomLabelPlacement,
    atomLabelShowTerminalCarbons: styleBooleanMapValue(
      object.style.atomLabelShowTerminalCarbonsByAtomId,
      atomId
    ) ?? drawingStyle.atomLabelShowTerminalCarbons,
    atomLabelHideImplicitHydrogens: styleBooleanMapValue(
      object.style.atomLabelHideImplicitHydrogensByAtomId,
      atomId
    ) ?? drawingStyle.atomLabelHideImplicitHydrogens
  };
}

function nativeMoleculeStrokeOpacity(object: MoleculeObject): number {
  return clamp(metadataNumber(object.style.strokeOpacity) ?? 1, 0, 1);
}

function nativeMoleculeObjectOpacity(object: MoleculeObject): number {
  return clamp(metadataNumber(object.style.opacity) ?? 1, 0, 1);
}

function moleculeFillOpacity(object: MoleculeObject): number {
  const explicitOpacity = metadataNumber(object.style.fillOpacity);
  if (explicitOpacity !== undefined) {
    return clamp(explicitOpacity, 0, 1);
  }
  const paint = moleculeFillPaintForObject(object);
  return paint.kind === "solid"
    ? clamp(paint.opacity ?? 1, 0, 1)
    : clamp(metadataNumber(object.style.fillOpacity) ?? 1, 0, 1);
}

function moleculeFillPaintForObject(object: MoleculeObject): GraphicPaint {
  const paint = graphicPaintFromMetadata(object.style.fillPaint);
  if (paint) {
    return paint;
  }

  const fillColor = metadataString(object.style.fillColor);
  return fillColor && fillColor.toLowerCase() !== "none"
    ? { kind: "solid", color: fillColor, opacity: moleculeFillOpacityFromStyle(object) }
    : { kind: "none" };
}

function moleculeFillOpacityFromStyle(object: MoleculeObject): number {
  return clamp(metadataNumber(object.style.fillOpacity) ?? 1, 0, 1);
}

function moleculeRingStyle(object: MoleculeObject, ringKey: string): Record<string, unknown> {
  const styles = object.style.ringStyles;
  if (!styles || typeof styles !== "object" || Array.isArray(styles)) {
    return {};
  }

  const style = (styles as Record<string, unknown>)[ringKey];
  return style && typeof style === "object" && !Array.isArray(style)
    ? style as Record<string, unknown>
    : {};
}

function moleculeRingFillPaint(object: MoleculeObject, ringKey: string): GraphicPaint {
  const style = moleculeRingStyle(object, ringKey);
  const ringPaint = graphicPaintFromMetadata(style.fillPaint);
  if (ringPaint) {
    return ringPaint;
  }

  const fillColor = metadataString(style.fillColor);
  if (fillColor) {
    return fillColor.toLowerCase() === "none"
      ? { kind: "none" }
      : { kind: "solid", color: fillColor, opacity: metadataNumber(style.fillOpacity) };
  }

  return moleculeFillPaintForObject(object);
}

function moleculeRingFillOpacity(
  object: MoleculeObject,
  ringKey: string,
  paint: GraphicPaint
): number {
  const style = moleculeRingStyle(object, ringKey);
  const explicitOpacity = metadataNumber(style.fillOpacity);
  if (explicitOpacity !== undefined) {
    return clamp(explicitOpacity, 0, 1);
  }

  if (paint.kind === "solid" && paint.opacity !== undefined) {
    return clamp(paint.opacity, 0, 1);
  }

  return moleculeFillOpacity(object);
}

function graphicPaintFromMetadata(value: unknown): GraphicPaint | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }

  const paint = value as Record<string, unknown>;
  if (paint.kind === "none") {
    return { kind: "none" };
  }
  if (paint.kind === "solid" && typeof paint.color === "string") {
    return {
      kind: "solid",
      color: paint.color,
      ...(typeof paint.opacity === "number" ? { opacity: clamp(paint.opacity, 0, 1) } : {})
    };
  }
  if (
    paint.kind === "linear-gradient" &&
    paint.units === "object" &&
    typeof paint.x1 === "number" &&
    typeof paint.y1 === "number" &&
    typeof paint.x2 === "number" &&
    typeof paint.y2 === "number" &&
    Array.isArray(paint.stops)
  ) {
    return {
      kind: "linear-gradient",
      units: "object",
      x1: clamp(paint.x1, 0, 1),
      y1: clamp(paint.y1, 0, 1),
      x2: clamp(paint.x2, 0, 1),
      y2: clamp(paint.y2, 0, 1),
      stops: sanitizeGradientStops(paint.stops)
    };
  }
  if (
    paint.kind === "radial-gradient" &&
    paint.units === "object" &&
    typeof paint.cx === "number" &&
    typeof paint.cy === "number" &&
    typeof paint.r === "number" &&
    Array.isArray(paint.stops)
  ) {
    return {
      kind: "radial-gradient",
      units: "object",
      cx: clamp(paint.cx, 0, 1),
      cy: clamp(paint.cy, 0, 1),
      r: Math.max(0, paint.r),
      ...(typeof paint.fx === "number" ? { fx: clamp(paint.fx, 0, 1) } : {}),
      ...(typeof paint.fy === "number" ? { fy: clamp(paint.fy, 0, 1) } : {}),
      stops: sanitizeGradientStops(paint.stops)
    };
  }
  return undefined;
}

function sanitizeGradientStops(
  stops: unknown[]
): Extract<GraphicPaint, { kind: "linear-gradient" | "radial-gradient" }>["stops"] {
  const sanitized = stops.flatMap((stop) => {
    if (!stop || typeof stop !== "object" || Array.isArray(stop)) {
      return [];
    }
    const entry = stop as Record<string, unknown>;
    return typeof entry.offset === "number" && typeof entry.color === "string"
      ? [{
          offset: clamp(entry.offset, 0, 1),
          color: entry.color,
          ...(typeof entry.opacity === "number" ? { opacity: clamp(entry.opacity, 0, 1) } : {})
        }]
      : [];
  }).sort((left, right) => left.offset - right.offset);

  return sanitized.length >= 2
    ? sanitized
    : [
        { offset: 0, color: "#1d7f68" },
        { offset: 1, color: "#ffffff" }
      ];
}

export function styleColorMapValue(value: unknown, id: string): string | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }

  const color = (value as Record<string, unknown>)[id];
  return typeof color === "string" ? color : undefined;
}

function styleStringMapValue(value: unknown, id: string): string | undefined {
  const entry = styleMapEntry(value, id);
  return typeof entry === "string" ? entry : undefined;
}

function styleNumberMapValue(value: unknown, id: string): number | undefined {
  const entry = styleMapEntry(value, id);
  return typeof entry === "number" && Number.isFinite(entry) ? entry : undefined;
}

function styleBooleanMapValue(value: unknown, id: string): boolean | undefined {
  const entry = styleMapEntry(value, id);
  return typeof entry === "boolean" ? entry : undefined;
}

function styleFontStyleMapValue(
  value: unknown,
  id: string
): NativeDrawingStyle["atomLabelFontStyle"] | undefined {
  const entry = styleStringMapValue(value, id);
  return entry === "normal" || entry === "italic" ? entry : undefined;
}

function styleBondLineCapMapValue(
  value: unknown,
  id: string
): NativeDrawingStyle["bondLineCap"] | undefined {
  const entry = styleStringMapValue(value, id);
  return entry === "butt" || entry === "round" || entry === "square" ? entry : undefined;
}

function styleBondSpacingModeMapValue(
  value: unknown,
  id: string
): NativeDrawingStyle["bondSpacingMode"] | undefined {
  const entry = styleStringMapValue(value, id);
  return entry === "absolute" || entry === "percent" ? entry : undefined;
}

function styleAtomLabelAlignmentMapValue(
  value: unknown,
  id: string
): NativeDrawingStyle["atomLabelAlignment"] | undefined {
  const entry = styleStringMapValue(value, id);
  return entry === "automatic" || entry === "left" || entry === "center" || entry === "right"
    ? entry
    : undefined;
}

function styleAtomLabelPlacementMapValue(
  value: unknown,
  id: string
): NativeDrawingStyle["atomLabelPlacement"] | undefined {
  const entry = styleStringMapValue(value, id);
  return entry === "automatic" || entry === "above" || entry === "below" ? entry : undefined;
}

function styleMapEntry(value: unknown, id: string): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  return (value as Record<string, unknown>)[id];
}

function metadataString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function stableSvgIdPart(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]+/g, "_");
}

function metadataNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function metadataFontStyle(value: unknown): string | undefined {
  return value === "italic" || value === "normal" ? value : undefined;
}

export interface ProjectedPlaneMatrix {
  a: number;
  b: number;
  c: number;
  d: number;
}

/** Screen-space projection of local z=0 points: in-plane Z rotation, then Y and X tilt.
 * Shared by the arrow/bracket render plans and their canvas controls and catchers. */
export function projectedPlaneMatrix(
  tiltXDegrees: number,
  tiltYDegrees: number,
  rotationDegrees: number
): ProjectedPlaneMatrix {
  const cx = Math.cos(degreesToRadians(tiltXDegrees));
  const sx = Math.sin(degreesToRadians(tiltXDegrees));
  const cy = Math.cos(degreesToRadians(tiltYDegrees));
  const sy = Math.sin(degreesToRadians(tiltYDegrees));
  const cz = Math.cos(degreesToRadians(rotationDegrees));
  const sz = Math.sin(degreesToRadians(rotationDegrees));
  return { a: cy * cz, b: cx * sz + sx * sy * cz, c: -cy * sz, d: cx * cz - sx * sy * sz };
}

export function projectedPlaneMatrixForObject(object: DocumentObject): ProjectedPlaneMatrix | undefined {
  const tiltX = metadataNumber(object.style.tiltXDegrees) ?? 0;
  const tiltY = metadataNumber(object.style.tiltYDegrees) ?? 0;
  if (Math.abs(tiltX) < 0.001 && Math.abs(tiltY) < 0.001) return undefined;
  return projectedPlaneMatrix(tiltX, tiltY, object.rotation);
}

export function projectPointInObjectPlane(object: DocumentObject, point: LayoutPoint, matrix: ProjectedPlaneMatrix): LayoutPoint {
  const cx = object.x + Math.max(object.width, 1) / 2;
  const cy = object.y + Math.max(object.height, 1) / 2;
  return {
    x: cx + matrix.a * (point.x - cx) + matrix.c * (point.y - cy),
    y: cy + matrix.b * (point.x - cx) + matrix.d * (point.y - cy)
  };
}

/** Page-coordinate affine transform for arrow/bracket paths and hit rectangles.
 * Keep the existing rotation syntax for untilted objects, preserving their exported SVG. */
export function projectedPlaneSvgTransformForObject(object: ArrowObject | BracketObject): string | undefined {
  const matrix = projectedPlaneMatrixForObject(object);
  if (!matrix) return rotationTransform(object);
  const cx = object.x + Math.max(object.width, 1) / 2;
  const cy = object.y + Math.max(object.height, 1) / 2;
  const values = [matrix.a, matrix.b, matrix.c, matrix.d,
    cx - matrix.a * cx - matrix.c * cy, cy - matrix.b * cx - matrix.d * cy];
  return `matrix(${values.map(formatNumber).join(" ")})`;
}

/** @internal Shared SVG object rotation around the stored frame. */
export function rotationTransform(object: DocumentObject): string | undefined {
  if (object.rotation === 0) {
    return undefined;
  }

  return `rotate(${formatNumber(object.rotation)} ${formatNumber(object.x + object.width / 2)} ${formatNumber(object.y + object.height / 2)})`;
}

/** The stored frame an object is drawn in: where it sits and how far it is turned about its centre. */
export type ObjectRotationFrame = Pick<DocumentObject, "x" | "y" | "width" | "height" | "rotation">;

/** @internal Bounds must use the same pivot as SVG rendering. */
export function transformPointForObject(object: ObjectRotationFrame, point: LayoutPoint): LayoutPoint {
  if (object.rotation === 0) {
    return point;
  }

  return rotatePoint(point, objectRotationCenter(object), degreesToRadians(object.rotation));
}

/** @internal Convert a page point into the object's unrotated coordinate frame. */
export function inverseTransformPointForObject(object: ObjectRotationFrame, point: LayoutPoint): LayoutPoint {
  if (object.rotation === 0) {
    return point;
  }

  return rotatePoint(point, objectRotationCenter(object), degreesToRadians(-object.rotation));
}

/** @internal Preserve the renderer's pivot when an operation replaces the stored frame. */
export function objectRotationCenter(object: ObjectRotationFrame): LayoutPoint {
  return {
    x: object.x + object.width / 2,
    y: object.y + object.height / 2
  };
}

/**
 * The parts of a molecule the electron-mark carry reads: atoms, bonds and the object frame they are
 * drawn in, and the glyph boxes of the atom labels it draws there (`electronMarkCarryMolecule` fills
 * them in from `moleculeLayoutLabelBoxes`; left out, labels are not avoided).
 */
export type ElectronMarkCarryMolecule = {
  atoms: readonly Pick<MoleculeAtom, "id" | "x" | "y">[];
  bonds: readonly Pick<CoreMoleculeBond, "fromAtomId" | "toAtomId">[];
  /** Each label's glyph box in the molecule's own frame, with the id of the atom it labels. */
  labelBoxes?: readonly (LayoutBounds & { atomId: string })[];
} & ObjectRotationFrame;

const electronMarkCarryMolecules = new WeakMap<MoleculeObject, ElectronMarkCarryMolecule>();

/**
 * A molecule as the electron-mark carry reads it, with the glyph boxes of the labels it draws at
 * these atom positions (`moleculeLayoutLabelBoxes`, the collision boxes of the labels the page
 * renderer draws: an NH3 redrawn as H3N is boxed as H3N). Memoised per molecule object.
 */
export function electronMarkCarryMolecule(molecule: MoleculeObject): ElectronMarkCarryMolecule {
  const known = electronMarkCarryMolecules.get(molecule);
  if (known) return known;
  const carried: ElectronMarkCarryMolecule = {
    atoms: molecule.atoms, bonds: molecule.bonds,
    x: molecule.x, y: molecule.y, width: molecule.width, height: molecule.height, rotation: molecule.rotation,
    labelBoxes: moleculeLayoutLabelBoxes(molecule).map(({ atom, x, y, width, height }) => ({ atomId: molecule.atoms[atom]!.id, x, y, width, height }))
  };
  electronMarkCarryMolecules.set(molecule, carried);
  return carried;
}

/** The parts of an electron mark its drawn ink depends on (`electronMarkInkRadius`). */
export type ElectronMarkInkShape = Pick<ElectronMarkObject, "id" | "markKind" | "x" | "y" | "width" | "height"> &
  Partial<Pick<ElectronMarkObject, "charge" | "chargeStyle" | "radical" | "style">>;

/** The rendered charge mark a stored or partial mark draws, unturned. */
function chargeMarkInkObject(mark: ElectronMarkInkShape): ElectronMarkObject {
  return { type: "electron-mark", rotation: 0, style: {}, anchor: { kind: "point", point: { x: 0, y: 0 } }, ...mark } as ElectronMarkObject;
}

/**
 * THE ink measure of a charge mark: every part `chargeMarkFragment` draws for it, read off those very
 * fragments in the mark's own unturned frame, as discs whose union's every turned image holds the
 * drawn ink. A circle is one disc of its radius plus half its stroke (a 2+ or 3− is drawn in a larger
 * circle than a single charge); a round-capped bar is a disc of half its stroke at each end (the bar
 * is the hull of those two); a radical ion's dot is its own disc; a numeral is its sans-serif box
 * (`sansSerifAdvanceEm`, one em tall about its central baseline), as a disc of half its stroke at
 * each corner. Every shape is convex and is the hull of its discs, so the reach from the centre and
 * the page-axis box at any angle both come from the discs alone (`electronMarkInkRadius`,
 * `electronMarkInkBounds`).
 */
function chargeMarkInkDiscs(object: ElectronMarkObject): { x: number; y: number; r: number }[] {
  const number = (value: PageSvgAttributeValue | undefined) => typeof value === "number" ? value : Number(value ?? 0);
  const discs: { x: number; y: number; r: number }[] = [];
  const measure = (fragment: PageSvgFragment) => {
    if (fragment.kind !== "element") return;
    const attrs = fragment.attrs;
    const halfStroke = attrs.stroke !== undefined && attrs.stroke !== "none" ? number(attrs["stroke-width"]) / 2 : 0;
    if (fragment.tag === "circle") {
      discs.push({ x: number(attrs.cx), y: number(attrs.cy), r: number(attrs.r) + halfStroke });
    } else if (fragment.tag === "line") {
      discs.push({ x: number(attrs.x1), y: number(attrs.y1), r: halfStroke }, { x: number(attrs.x2), y: number(attrs.y2), r: halfStroke });
    } else if (fragment.tag === "text") {
      const text = fragment.children.map(child => child.kind === "text" ? child.text : "").join("");
      const size = number(attrs["font-size"]);
      const width = [...text].reduce((sum, character) => sum + (sansSerifAdvanceEm[character] ?? 0.62), 0) * size;
      const left = number(attrs.x) - (attrs["text-anchor"] === "middle" ? width / 2 : attrs["text-anchor"] === "end" ? width : 0);
      const top = number(attrs.y) - size / 2;
      for (const x of [left, left + width]) for (const y of [top, top + size]) discs.push({ x, y, r: halfStroke });
    }
    fragment.children.forEach(measure);
  };
  measure(chargeMarkFragment(object, 0, electronMarkUsesScaledGeometry(object)));
  return discs;
}

/**
 * How far an electron mark's ink reaches from its centre, as the page renderer draws it (it turns a
 * lone pair or radical dot about that centre and draws a charge upright, so the reach is the same at
 * any stored rotation). A charge is measured on the ink of
 * `chargeMarkInkDiscs`. A lone pair or radical dot keeps the footprint `carriedElectronMarkInkRadius`
 * gives its size.
 */
export function electronMarkInkRadius(mark: ElectronMarkInkShape): number {
  if (mark.markKind !== "charge") return carriedElectronMarkInkRadius(mark);
  const centerX = mark.x + mark.width / 2;
  const centerY = mark.y + mark.height / 2;
  return chargeMarkInkDiscs(chargeMarkInkObject(mark))
    .reduce((reach, disc) => Math.max(reach, Math.hypot(disc.x - centerX, disc.y - centerY) + disc.r), 0);
}

/**
 * Page-axis box of an electron mark's drawn ink, as the renderer draws it. A charge glyph, sign and
 * radical-ion dot alike, is always drawn upright (`chargeMarkFragment` sets no turn), so a charge is
 * measured on `chargeMarkInkDiscs` unturned, whatever its stored rotation (a radical ion's dot beside
 * a 2+ or 3− is drawn past the mark's frame; this box reaches it). A lone pair or radical dot is
 * turned about the frame centre, and measured on the footprint `electronMarkInkRadius` gives it.
 */
export function electronMarkInkBounds(mark: ElectronMarkInkShape & { rotation?: number }): LayoutBounds {
  const rotation = mark.markKind === "charge" ? 0 : mark.rotation ?? 0;
  const frame = { x: mark.x, y: mark.y, width: mark.width, height: mark.height, rotation };
  // Other marks' parts are drawn unturned inside the mark's group; the group's turn is applied here.
  const discs = (mark.markKind === "charge" ? chargeMarkInkDiscs(chargeMarkInkObject(mark))
    : [{ ...objectRotationCenter(frame), r: carriedElectronMarkInkRadius(mark) }])
    .map(disc => ({ ...transformPointForObject(frame, disc), r: disc.r }));
  const x = Math.min(...discs.map(disc => disc.x - disc.r));
  const y = Math.min(...discs.map(disc => disc.y - disc.r));
  return { x, y,
    width: Math.max(...discs.map(disc => disc.x + disc.r)) - x,
    height: Math.max(...discs.map(disc => disc.y + disc.r)) - y };
}

/** One mark a redrawn molecule carries: the stored mark (page frame) and the atom it follows. */
export interface ElectronMarkCarryEntry {
  mark: Pick<ElectronMarkObject, "id" | "markKind" | "x" | "y" | "width" | "height" | "rotation"> &
    Partial<Pick<ElectronMarkObject, "charge" | "chargeStyle" | "radical" | "style">>;
  atomId: string;
}

/** Where one carried mark goes, in the page frame the mark is stored in. Its size never changes. */
export interface ElectronMarkCarryPlacement {
  markId: string;
  atomId: string;
  /** The mark's new top-left corner. */
  x: number;
  y: number;
  /** The mark's new rotation in degrees: a lone pair that turned turns with it; every other mark keeps its own. */
  rotation: number;
  /** Degrees the mark turned about its atom to reach a free side (0 when it kept its offset). */
  turnDegrees: number;
}

/**
 * The ONE placement rule for the marks a molecule carries when it is redrawn with new atom positions
 * (same atom ids): the Spin 3D live overlay and its flatten (and so a reopened model, a typed or
 * dragged X/Y rotation, and an Interactive 3D tug), and 3D clean-up. Both call this with the atoms
 * they draw, so each mark sits beside its displayed atom. For a molecule not turned on the page the
 * overlay paints each mark exactly where the commit stores it; for a turned one the overlay draws
 * unturned (rotation 0) and the commit in the turned frame, so the live and committed page positions
 * differ, each beside its displayed atom.
 *
 * Each mark keeps the page offset from its atom it had in `before`, read in `after`'s frame, unless
 * that spot lands on another atom, a bond, or an atom label's letters (`after`'s labels, as it will
 * draw them) — its own molecule's or those of `others`, the other molecules on its page, each read
 * in its own frame — and then it turns about its atom, at the same distance, to the nearest free side
 * (`carryElectronMarksWithAtoms`). A mark keeps clear by its drawn ink (`electronMarkInkRadius`), and
 * may sit as deep in a label of its own molecule as it was drawn in `before` (both read from
 * `labelBoxes`, which `electronMarkCarryMolecule` fills in).
 * Positions only: the caller keeps every chemical fact (anchor atom, association, charge) as it was.
 */
export function carryElectronMarksToRedrawnMolecule(
  before: ElectronMarkCarryMolecule,
  after: ElectronMarkCarryMolecule,
  entries: readonly ElectronMarkCarryEntry[],
  others: readonly ElectronMarkCarryMolecule[] = []
): Map<string, ElectronMarkCarryPlacement> {
  const beforeAtoms = new Map(before.atoms.map(atom => [atom.id, atom] as const));
  const afterAtoms = new Map(after.atoms.map(atom => [atom.id, atom] as const));
  const carried = entries.flatMap(entry => {
    const from = beforeAtoms.get(entry.atomId);
    const to = afterAtoms.get(entry.atomId);
    if (!from || !to) return [];
    // The offset the reader sees is on the page; hold it there, read in the redrawn molecule's frame.
    const fromPage = transformPointForObject(before, from);
    const toPage = transformPointForObject(after, to);
    const center = objectRotationCenter(entry.mark);
    const local = inverseTransformPointForObject(after, { x: toPage.x + center.x - fromPage.x, y: toPage.y + center.y - fromPage.y });
    // How deep the mark was drawn into its own molecule's labels: it may stay that deep, no deeper.
    const inkRadius = electronMarkInkRadius(entry.mark);
    const drawnCenter = inverseTransformPointForObject(before, center);
    const labelDepths = new Map<string, number>();
    for (const box of before.labelBoxes ?? []) {
      const depth = carriedMarkLabelDepth(drawnCenter, inkRadius, box);
      if (depth > 0) labelDepths.set(box.atomId, Math.max(depth, labelDepths.get(box.atomId) ?? 0));
    }
    return [{ ...entry, offset: { x: local.x - to.x, y: local.y - to.y }, inkRadius, labelDepths }];
  });
  if (carried.length === 0) return new Map();
  // Everything else on the page, read in the redrawn molecule's frame: a molecule turned differently
  // from it has its points turned into that frame, and its label boxes turned with them.
  const toAfterFrame = (molecule: ElectronMarkCarryMolecule, point: LayoutPoint) =>
    inverseTransformPointForObject(after, transformPointForObject(molecule, point));
  const obstacleAtoms: LayoutPoint[] = [];
  const obstacleSegments: Array<{ from: LayoutPoint; to: LayoutPoint }> = [];
  const labelBoxes: CarriedMarkLabelBox[] = [...(after.labelBoxes ?? [])];
  for (const other of others) {
    const points = new Map(other.atoms.map(atom => [atom.id, toAfterFrame(other, atom)] as const));
    obstacleAtoms.push(...points.values());
    for (const bond of other.bonds) {
      const from = points.get(bond.fromAtomId);
      const to = points.get(bond.toAtomId);
      if (from && to) obstacleSegments.push({ from, to });
    }
    const turn = ((other.rotation - after.rotation) % 360 + 360) % 360;
    for (const box of other.labelBoxes ?? []) {
      const center = toAfterFrame(other, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
      labelBoxes.push({ x: center.x - box.width / 2, y: center.y - box.height / 2, width: box.width, height: box.height, rotation: turn });
    }
  }
  const placed = carryElectronMarksWithAtoms(after.atoms, after.bonds, carried.map(({ mark, atomId, offset, inkRadius, labelDepths }) => ({
    atomId, offset, width: mark.width, height: mark.height, inkRadius, labelDepths
  })), { atoms: obstacleAtoms, segments: obstacleSegments, labelBoxes });
  const placements = new Map<string, ElectronMarkCarryPlacement>();
  carried.forEach(({ mark, atomId }, index) => {
    const placement = placed[index];
    if (!placement) return;
    const center = transformPointForObject(after, placement.center);
    const turnDegrees = placement.turn * 180 / Math.PI;
    // A lone pair's two dots sit across the direction to its atom, so they turn with the mark.
    const rotation = mark.markKind === "lone-pair" && turnDegrees !== 0
      ? ((mark.rotation + turnDegrees) % 360 + 360) % 360
      : mark.rotation;
    placements.set(mark.id, {
      markId: mark.id, atomId, x: center.x - mark.width / 2, y: center.y - mark.height / 2, rotation, turnDegrees
    });
  });
  return placements;
}

/** Where `electronMarksKeptOffRelabelledAtom` stores a mark it moves: its frame corner and rotation. */
export interface ElectronMarkRelabelPlacement {
  x: number;
  y: number;
  rotation: number;
}

/**
 * After a relabel of one atom (`before` -> `after`: the same molecule, the same atom positions, `atomId`
 * relabelled), the marks that atom owns (`marks`, as stored on the page) kept off the label it now draws:
 * an O relabelled OMe draws its "Me", or "MeO", where a lone pair or a charge sat. Only a mark whose ink
 * was clear of `before`'s labels and now meets one of `after`'s by its glyph ink (`labelGlyphInkMeets`)
 * moves; every other mark keeps its spot and is left out of the result.
 *
 * Such a mark turns about its atom, at the same distance, to the nearest spot (2.5° steps, either way, up
 * to half a turn) that is:
 * - on the page: judged and stored through the app's one page clamp (`electronMarkFrameOnPage`);
 * - for a charge or radical dot, within the association radius (`electronMarkAssociationRadiusPx`): no
 *   farther from its atom than the placement reach (`electronMarkPlacementReachPx`), or than it already
 *   was where that is farther, and never past the radius;
 * - clear of its own molecule's ink (every bond, label, atom and ring interior) and of every other molecule
 *   it could reach, with `electronMarkInkClearancePx` to spare;
 * - off every other mark on the page (an unaffected radical dot is never covered), the marks moved before it
 *   where they now are.
 * Where no spot meets all of that, the mark stays where it was. At most
 * `ELECTRON_MARK_RELABEL_MAX_CORRECTED` marks are corrected per call; any further marks stay where they are. The page is read once for the whole call
 * (the molecules and marks near the atom), never once per mark. Positions only: the caller keeps every
 * chemical fact (anchor atom, association, charge).
 */
/** How many of the relabelled atom's marks one relabel corrects at most; the rest keep their spots. */
export const ELECTRON_MARK_RELABEL_MAX_CORRECTED = 64;

export function electronMarksKeptOffRelabelledAtom(input: {
  before: MoleculeObject;
  after: MoleculeObject;
  atomId: string;
  marks: readonly ElectronMarkObject[];
  /** The page's objects after the relabel: the other molecules and marks. */
  objects: readonly DocumentObject[];
  pageWidth: number;
  pageHeight: number;
}): Map<string, ElectronMarkRelabelPlacement> {
  const { before, after, atomId, pageWidth, pageHeight } = input;
  const placements = new Map<string, ElectronMarkRelabelPlacement>();
  const onLabel = (molecule: MoleculeObject, mark: ElectronMarkObject) =>
    moleculeInkObstacles(molecule).labelGlyphInkMeets(electronMarkCenter(mark), electronMarkInkRadius(mark));
  // At most ELECTRON_MARK_RELABEL_MAX_CORRECTED marks are corrected; any beyond stay exactly where they are.
  const blocked: ElectronMarkObject[] = [];
  for (const mark of input.marks) {
    if (blocked.length >= ELECTRON_MARK_RELABEL_MAX_CORRECTED) break;
    if (onLabel(after, mark) && !onLabel(before, mark)) blocked.push(mark);
  }
  if (!blocked.length) return placements;
  const atom = after.atoms.find(candidate => candidate.id === atomId);
  if (!atom) return placements;
  const origin = transformPointForObject(after, atom);
  if (!Number.isFinite(origin.x) || !Number.isFinite(origin.y)) return placements;
  const associationRadius = electronMarkAssociationRadiusPx(after), placementReach = electronMarkPlacementReachPx(after);
  // How far from the atom any candidate's frame or ink can reach: what lies beyond is never read.
  const reachOf = (mark: ElectronMarkObject) => {
    const half = electronMarkFrameHalfExtents(mark);
    return distance(electronMarkCenter(mark), origin) + Math.max(electronMarkInkRadius(mark), Math.hypot(half.halfWidth, half.halfHeight));
  };
  const near = maxOver(blocked, reachOf) + electronMarkInkClearancePx;
  // One pass over the page: the other molecules that can reach a candidate, and every other mark's frame
  // that can meet one (a frame's half diagonal at most, beyond `near`).
  const blockedIds = new Set(blocked.map(mark => mark.id));
  const others: MoleculeInkObstacles[] = [];
  const frames = new Map<string, { x: number; y: number; halfWidth: number; halfHeight: number }>();
  for (const object of input.objects) {
    if (object.type === "molecule") {
      if (object.id === after.id) continue;
      const obstacles = moleculeInkObstacles(object);
      if (obstacles.mayReach(origin, near)) others.push(obstacles);
    } else if (object.type === "electron-mark" && !frames.has(object.id)) {
      const center = electronMarkCenter(object), half = electronMarkFrameHalfExtents(object);
      if (blockedIds.has(object.id) || distance(center, origin) <= near + Math.hypot(half.halfWidth, half.halfHeight)) {
        frames.set(object.id, { ...center, ...half });
      }
    }
  }
  const own = moleculeInkObstacles(after);
  const step = Math.PI / 72;
  // Whether a spot's ink meets this molecule or another: fixed for the whole call, so read once per
  // place and reach (many marks of one shape try the same spots).
  const moleculeHits = new Map<string, boolean>();
  const meetsMolecules = (at: LayoutPoint, reach: number) => {
    const key = `${at.x},${at.y},${reach}`;
    let hit = moleculeHits.get(key);
    if (hit === undefined) {
      hit = electronMarkInkMeetsMolecule(own, at, reach)
        || others.some(other => other.mayReach(at, reach + electronMarkInkClearancePx) && electronMarkInkMeetsMolecule(other, at, reach));
      moleculeHits.set(key, hit);
    }
    return hit;
  };
  for (const mark of blocked) {
    // Per-mark memo: bounded by one mark's candidate spots, never the whole page's marks.
    moleculeHits.clear();
    const start = electronMarkCenter(mark), reach = electronMarkInkRadius(mark);
    const radius = distance(start, origin);
    if (!(radius > 0)) continue;
    const startAngle = Math.atan2(start.y - origin.y, start.x - origin.x);
    // A charge or radical dot stays associated: no farther out than the reach, or than it was, within the radius.
    const limit = mark.markKind === "lone-pair" ? Infinity
      : Math.min(associationRadius, Math.max(radius, placementReach)) + electronMarkReachRoundingPx;
    let found: ElectronMarkRelabelPlacement | undefined;
    for (let index = 1; index <= 72 && !found; index++) {
      for (const side of [1, -1]) {
        const turn = side * index * step;
        const rotation = mark.markKind === "lone-pair" ? ((mark.rotation + turn * 180 / Math.PI) % 360 + 360) % 360 : mark.rotation;
        const shape = { ...mark, rotation };
        const stored = electronMarkFrameOnPage({ x: origin.x + Math.cos(startAngle + turn) * radius, y: origin.y + Math.sin(startAngle + turn) * radius },
          pageWidth, pageHeight, mark);
        const at = stored.center;
        if (!(distance(at, origin) <= limit)) continue;
        if (meetsMolecules(at, reach)) continue;
        const half = electronMarkFrameHalfExtents(shape);
        let covers = false;
        for (const [id, frame] of frames) {
          if (id === mark.id) continue;
          if (Math.abs(at.x - frame.x) < half.halfWidth + frame.halfWidth && Math.abs(at.y - frame.y) < half.halfHeight + frame.halfHeight) {
            covers = true;
            break;
          }
        }
        if (covers) continue;
        found = { x: stored.x, y: stored.y, rotation };
        frames.set(mark.id, { ...at, ...half });
        break;
      }
    }
    if (found) placements.set(mark.id, found);
  }
  return placements;
}

/**
 * The SVG transform that paints a mark's stored drawing (its page fragments, already turned by its
 * own rotation) at `placement`: moved by the placement's offset and turned about its centre by the
 * rotation it gained. The Spin 3D overlay draws carried marks with this.
 */
export function carriedElectronMarkSvgTransform(
  mark: ElectronMarkCarryEntry["mark"],
  placement: Pick<ElectronMarkCarryPlacement, "x" | "y" | "rotation">
): string {
  const center = objectRotationCenter(mark);
  const turn = ((placement.rotation - mark.rotation) % 360 + 540) % 360 - 180;
  // Unrounded, like every other transform the Spin 3D overlay paints (its atom labels, and this
  // mark's own translate before marks could turn): flatten commits the unrounded placement, so a
  // rounded transform would paint the mark up to 0.0005 px from where it lands (AGENTS.md §9).
  const move = `translate(${placement.x - mark.x} ${placement.y - mark.y})`;
  return Math.abs(turn) > 1e-9
    ? `${move} rotate(${turn} ${center.x} ${center.y})`
    : move;
}

function moleculeDrawingPrimitive(object: MoleculeObject): "single-bond" | undefined {
  return object.style.drawingPrimitive === "single-bond" && object.atoms.length === 2 ? "single-bond" : undefined;
}

function isNativeMoleculeGraph(object: MoleculeObject): boolean {
  return object.atoms.length > 0;
}

function formatChemistrySummary(chemistry: NonNullable<MoleculeObject["chemistry"]>): string {
  const parts = [
    chemistry.averageMass !== undefined ? `avg ${chemistry.averageMass.toFixed(3)}` : undefined,
    chemistry.exactMass !== undefined ? `exact ${chemistry.exactMass.toFixed(4)}` : undefined,
    chemistry.totalCharge ? `charge ${chemistry.totalCharge}` : undefined,
    chemistry.stereochemistry.length > 0 ? chemistry.stereochemistry.join(", ") : undefined
  ].filter(Boolean);

  return parts.join(" | ");
}

export * from "./molfileCoordinateScale";

// Plain loops: spreading a large array into Math.max/Math.min passes one argument per item and throws
// RangeError past the engine's argument limit (150,000 lone pairs on one atom, for one).
function maxOver<T>(items: readonly T[], value: (item: T) => number): number {
  let best = Number.NEGATIVE_INFINITY;
  for (const item of items) { const v = value(item); if (v > best || Number.isNaN(v)) best = v; if (Number.isNaN(best)) return best; }
  return best;
}
function minOver<T>(items: readonly T[], value: (item: T) => number): number {
  let best = Number.POSITIVE_INFINITY;
  for (const item of items) { const v = value(item); if (v < best || Number.isNaN(v)) best = v; if (Number.isNaN(best)) return best; }
  return best;
}
