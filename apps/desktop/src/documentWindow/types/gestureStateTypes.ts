import type { createRotationSweep } from "../../interaction/rotationSweep";
import type { ArrowObject, BracketObject, ChemDraftDocument, DocumentObject, GraphicFreehandPoint, TextObject } from "@chemdraft/chem-core";
import type { PageSvgElementFragment } from "@chemdraft/layout-engine";
import type {
  GraphicStylePaintTarget, NativeBondDisplayStyle, NativeBondOrderTarget, NativeBondOrderValue, NativeChainAnchor, NativeDoubleBondSide,
  NativeGraphicGradientHandleId, NativeGraphicMarkerHandleId, NativeGraphicPathEditHandle, NativeMoleculeDeleteTarget,
  NativeMoleculeTemplateId, Spin3dEngineProvenance, documentObjectInteractionBounds
} from "../../documentWorkflow";
import type { Quaternion } from "../../interaction/rotation3d";
import type { ScreenPlacement } from "../../interaction/spinOverlay";
import type { ArtTransformDragPreviewProxy } from "../canvas/artTransformDragPreview";
import type { ClientPoint } from "./canvasTypes";
import type { NativeMoleculeTransformableSelectionPart } from "./selectionTypes";

export type HoveredNativeAtom = {
  objectId: string;
  atomId: string;
  direction: ClientPoint;
  candidateDirections: ClientPoint[];
  newAtomPoint: ClientPoint;
  /** Existing atom the previewed growth would connect to instead of adding a new one. */
  targetAtomId?: string;
};
export type FreeformNativeBondPreview = {
  objectId: string;
  atomId: string;
  targetAtomId?: string;
  newAtomPoint: ClientPoint;
  customLength: boolean;
  lengthAngstrom: number;
};
export type NativeBondDragState = {
  pointerId: number;
  objectId: string;
  atomId: string;
  bondStyle?: NativeBondDisplayStyle;
  bondOrder?: NativeBondOrderValue;
  bondStereo?: "either";
  startPoint: ClientPoint;
  latestPoint: ClientPoint;
  dragging: boolean;
  connectsForeignAtom: boolean;
  freeformUnlocked: boolean;
  altKey: boolean;
};
export type NativePlacementDragState = {
  pointerId: number;
  kind: "single-bond" | "template" | "arrow" | "chain" | "art-line" | "orbital" | "bracket" | "lone-pair";
  startDocument: ChemDraftDocument;
  /** The press painted its placement (a bond, template or chain): its preview is in the document before any move. */
  previewing?: boolean;
  placementDocument: ChemDraftDocument;
  objectId: string;
  startPoint: ClientPoint;
  latestPoint: ClientPoint;
  bondStyle?: NativeBondDisplayStyle;
  bondOrder?: NativeBondOrderValue;
  bondStereo?: "either";
  templateId?: NativeMoleculeTemplateId;
  arrowKind?: ArrowObject["arrowKind"];
  bracketKind?: BracketObject["bracketKind"];
  chainAnchor?: NativeChainAnchor;
  /** Flexible chain variant: the zig-zag follows the accumulated pointer path. */
  chainFlexible?: boolean;
  /** Pointer path (page coords) accumulated across the drag for the flexible chain. */
  chainPath?: ClientPoint[];
  artLineCommandId?: string;
  orbitalCommandId?: string;
  lonePairTarget?: NativeMoleculeDeleteTarget;
  shiftKey?: boolean;
  dragging: boolean;
  altKey: boolean;
};
export type NativeBondEditDragState = {
  pointerId: number;
  objectId: string;
  target: NativeBondOrderTarget;
  startDocument: ChemDraftDocument;
  startPoint: ClientPoint;
  latestPoint: ClientPoint;
  dragging: boolean;
};
export type NativeDoubleBondSidePreview = {
  objectId: string;
  bondId: string;
  side: NativeDoubleBondSide;
};
export type TapeMeasureOverlayState = {
  startPoint: ClientPoint;
  latestPoint: ClientPoint;
  constrained: boolean;
  dragging: boolean;
};
export type TapeMeasureDragState = TapeMeasureOverlayState & {
  pointerId: number;
};
export type ObjectDragState = {
  pointerId: number;
  objectId: string;
  startDocument: ChemDraftDocument;
  startPoint: ClientPoint;
  latestPoint: ClientPoint;
  startObjectX: number;
  startObjectY: number;
  bondTarget?: NativeBondOrderTarget;
  // When the grabbed object is part of a multi-object selection, the whole set moves
  // together by the pointer delta (group move). Undefined ⇒ single-object move.
  groupObjectIds?: readonly string[];
  artPreviewProxies?: Record<string, ArtTransformDragPreviewProxy>;
  moveDeltaResolver?: (dx: number, dy: number) => ClientPoint;
  movePreviewObjectIds?: readonly string[];
  movePreviewArrowIds?: readonly string[];
  dropStatus?: string;
  dragging: boolean;
};
export type GraphicPathEditDragState = {
  pointerId: number;
  objectId: string;
  handle: NativeGraphicPathEditHandle;
  startDocument: ChemDraftDocument;
  workingDocument: ChemDraftDocument;
  startPoint: ClientPoint;
  latestPoint: ClientPoint;
  dragging: boolean;
};
export type GraphicMarkerDragState = {
  pointerId: number;
  objectId: string;
  markerId: NativeGraphicMarkerHandleId;
  startDocument: ChemDraftDocument;
  startPoint: ClientPoint;
  latestPoint: ClientPoint;
  // Shift held ⇒ resize only the dragged arrowhead; otherwise a double-headed arrow resizes both heads
  // symmetrically. Tracked live so toggling Shift mid-drag takes effect.
  shiftKey: boolean;
  dragging: boolean;
};
export type GraphicGradientDragState = {
  pointerId: number;
  objectId: string;
  target: GraphicStylePaintTarget;
  handle: NativeGraphicGradientHandleId;
  startDocument: ChemDraftDocument;
  startPoint: ClientPoint;
  latestPoint: ClientPoint;
  dragging: boolean;
};
export type GraphicCornerRadiusDragState = {
  pointerId: number;
  objectId: string;
  startDocument: ChemDraftDocument;
  startPoint: ClientPoint;
  latestPoint: ClientPoint;
  dragging: boolean;
};
export type GraphicCornerRadiusReadoutState = {
  objectId: string;
  radius: number;
};
export type FreehandArtDragState = {
  pointerId: number;
  commandId: string;
  startDocument: ChemDraftDocument;
  points: GraphicFreehandPoint[];
  startPoint: ClientPoint;
  latestPoint: ClientPoint;
  dragging: boolean;
};
export type PathArtDrawKind = "polyline" | "bezier";
export type PathArtDrawNode = {
  point: ClientPoint;
  inControl?: ClientPoint;
  outControl?: ClientPoint;
};
export type PathArtDrawState = {
  commandId: string;
  pathKind: PathArtDrawKind;
  startDocument: ChemDraftDocument;
  nodes: PathArtDrawNode[];
  latestPoint?: ClientPoint;
  closed: boolean;
};
export type PathArtPreviewState = {
  pathKind: PathArtDrawKind;
  nodes: PathArtDrawNode[];
  latestPoint?: ClientPoint;
  closed: boolean;
};
export type SelectedGraphicPathNodeState = {
  objectId: string;
  nodeIndex: number;
};
export type BezierArtNodeDragState = {
  pointerId: number;
  commandId: string;
  nodeIndex: number;
  startPoint: ClientPoint;
  latestPoint: ClientPoint;
  dragging: boolean;
};
// Captured at pointer-down when a whole molecule carries a valid persisted Spin 3D
// model, so the rotate handles re-project the real conformer instead of shearing the
// flattened 2D drawing. Snapshotting here avoids re-reading/re-validating per frame.
export type Spin3dRotateSnapshot = {
  /** Committed orientation at pointer-down; per-drag deltas compose onto this (no drift). */
  startOrientation: Quaternion;
  /** Conformer (math frame, y-up), reordered into the current molecule's atom order. */
  coords3d: Float64Array;
  /** Fixed visual placement shared by every preview frame in this drag. */
  placement: ScreenPlacement;
  /** E/Z perception runs once at pointer-down; undefined retains the conservative guard. */
  specifiedDoubleBondIds?: ReadonlySet<string>;
  atomIds: string[];
  engine?: Spin3dEngineProvenance;
};
export type ObjectRotateDragState = {
  pointerId: number;
  objectId: string;
  target?: NativeMoleculeTransformableSelectionPart;
  startDocument: ChemDraftDocument;
  centerPoint: ClientPoint;
  rotationSweep: ReturnType<typeof createRotationSweep>;
  isOrbital: boolean;
  startRotationDegrees: number;
  shiftKey: boolean;
  artPreviewProxies?: Record<string, ArtTransformDragPreviewProxy>;
  dragging: boolean;
  spin3dModel?: Spin3dRotateSnapshot;
};
export type ObjectRotateReadoutState = {
  objectId: string;
  degrees: number;
};
export type ProjectedPlaneTiltDragState = {
  pointerId: number;
  objectId: string;
  target?: NativeMoleculeTransformableSelectionPart;
  startDocument: ChemDraftDocument;
  centerPoint: ClientPoint;
  axisAngleRad: number;
  startPoint: ClientPoint;
  startTiltXRad: number;
  startTiltYRad: number;
  startRotationDegrees: number;
  latestPoint: ClientPoint;
  latestTiltXRad: number;
  latestTiltYRad: number;
  clamped: boolean;
  dragging: boolean;
  spin3dModel?: Spin3dRotateSnapshot;
  /** Hold the last renderable projection when a preview frame is refused. */
  lastValidPreviewDocument?: ChemDraftDocument;
  /** A mandatory model refusal must survive the pointer-up status message. */
  rotationRefusal?: string;
};
export type ProjectedPlaneTiltReadoutState = {
  objectId: string;
  label: string;
  limited: boolean;
};
type RotationInputBase = {
  objectId: string;
  target?: NativeMoleculeTransformableSelectionPart;
  targetLabel: string;
  startDocument: ChemDraftDocument;
  warnings?: readonly string[];
  rotationRefusal?: string;
};

export type RotationInputState =
  | (RotationInputBase & {
      kind: "z";
      draftZDegrees: string;
      homeZDegrees: string;
    })
  | (RotationInputBase & {
      kind: "xy";
      draftXDegrees: string;
      draftYDegrees: string;
      homeXDegrees: string;
      homeYDegrees: string;
    });

export type RotationInputDraftDocumentResult =
  | {
      kind: "z";
      document: ChemDraftDocument;
      zDegrees: number;
    }
  | {
      kind: "xy";
      document: ChemDraftDocument;
      tiltXRad: number;
      tiltYRad: number;
      clamped: boolean;
      verifiedSpin3d?: boolean;
      rotationRefusal?: string;
    };
export type ObjectResizeInputState = {
  objectId: string;
  target?: NativeMoleculeTransformableSelectionPart;
  targetLabel: string;
  corner: ObjectResizeCorner;
  startDocument: ChemDraftDocument;
  draftXPercent: string;
  draftYPercent: string;
  homeXPercent: string;
  homeYPercent: string;
  /**
   * A picture keeps its aspect ratio (it scales by the mean of a stretch), so its X and Y entries are
   * one value: typing either sets both, and the readout shows the scale actually applied.
   */
  linkedAxes?: boolean;
};
export type ObjectResizeCorner = "top-left" | "top-right" | "bottom-left" | "bottom-right";
export type ObjectResizeDragState = {
  pointerId: number;
  objectId: string;
  target?: NativeMoleculeTransformableSelectionPart;
  corner: ObjectResizeCorner;
  startDocument: ChemDraftDocument;
  centerPoint: ClientPoint;
  startPoint: ClientPoint;
  startCumulativeScale: ObjectResizeScale;
  latestPoint: ClientPoint;
  latestScale: ObjectResizeScale;
  latestCumulativeScale: ObjectResizeScale;
  stretching: boolean;
  dragging: boolean;
};
export type ObjectResizeReadoutState = {
  objectId: string;
  scaleXPercent: number;
  scaleYPercent: number;
};

export type ObjectResizeScale = {
  x: number;
  y: number;
};
type ObjectTransformPreviewMode = "move" | "rotate" | "resize";
export type ObjectTransformPreviewState = {
  pointerId: number;
  objectIds: readonly string[];
  mode: ObjectTransformPreviewMode;
  origin: ClientPoint;
  translateX: number;
  translateY: number;
  rotationDegrees: number;
  scaleX: number;
  scaleY: number;
  artPreviewProxies?: Record<string, ArtTransformDragPreviewProxy>;
  /** Move existing paint/hit/chrome nodes without entering React's render path. */
  retainedMove?: boolean;
  arrowPreviewFragments?: ReadonlyMap<string, readonly PageSvgElementFragment[]>;
  arrowPreviewObjects?: ReadonlyMap<string, {
    object: Extract<DocumentObject, { type: "mechanism-arrow" }>;
    interactionBounds: ReturnType<typeof documentObjectInteractionBounds>;
  }>;
};

// One drag that rotates or scales a whole multi-object selection about its shared center.
export type GroupTransformDragState = {
  pointerId: number;
  mode: "rotate" | "resize" | "projected-plane-tilt";
  objectIds: readonly string[];
  startDocument: ChemDraftDocument;
  center: ClientPoint;
  startPoint: ClientPoint;
  latestPoint: ClientPoint;
  rotationSweep?: ReturnType<typeof createRotationSweep>;
  shiftKey: boolean;
  latestTiltXRad?: number;
  latestTiltYRad?: number;
  clamped?: boolean;
  dragging: boolean;
};
export type MoleculeTransformFrame = {
  x: number;
  y: number;
  width: number;
  height: number;
};
export type TextResizeEdge = "left" | "right" | "top" | "bottom";
export type TextResizeState = {
  pointerId: number;
  objectId: string;
  edge: TextResizeEdge;
  /**
   * The Text tool's drag-out of the box its press just placed: the frame spans the press and the pointer (its wrap
   * width is the dragged width), a press below the drag threshold keeps the default box, and the release joins the
   * placement's Undo entry instead of recording a resize of its own. `edge` is unused then.
   */
  drawn?: true;
  /** The box as the drag-out last left it (as placed, then each preview): anything else writing it ends the drag-out. */
  drawnBox?: TextObject;
  startDocument: ChemDraftDocument;
  /** The first move installed its preview; a bare press shows nothing (the preview registry). */
  previewing?: boolean;
  startPoint: ClientPoint;
  latestPoint: ClientPoint;
  startObjectX: number;
  startObjectY: number;
  startObjectWidth: number;
  startObjectHeight: number;
};

export type NativePartDragState = {
  pointerId: number;
  objectId: string;
  target: NativeMoleculeTransformableSelectionPart;
  startDocument: ChemDraftDocument;
  startPoint: ClientPoint;
  latestPoint: ClientPoint;
  dragging: boolean;
};
