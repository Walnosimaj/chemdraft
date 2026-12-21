import { inverseTransformPointForObject } from "@chemdraft/layout-engine";
import { AtomProblemMarker } from "../../AtomProblemMarker";
import { normalizeTextLineBreaks } from "@chemdraft/layout-engine";
import { type AtomProblemBadgeMark, atomProblemBadgeCentre, moleculeLayoutLabelBoxes } from "@chemdraft/layout-engine";
import {
  type CSSProperties, type ChangeEvent, type ClipboardEvent as ReactClipboardEvent, type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent, type PointerEvent, type ReactNode, memo, useEffect, useLayoutEffect, useRef, useState
} from "react";
import { createPortal } from "react-dom";
import {
  type ArrowObject, type DocumentObject, type MoleculeObject, type TextObject, nativeDrawingStyleFromObjectStyle,
  nativeTextStyleFromObjectStyle
} from "@chemdraft/chem-core";
import type { ShortcutPlatform } from "@chemdraft/shortcut-engine";
import {
  type NativeTextCssMetrics, type PageSvgElementFragment, atomLabelAnchorOffset, measureNativeTextSpanLineWidth, nativeMoleculeRings,
  nativeTextScriptFontScale, planMoleculeAtomLabels, planReactionArrowGeometry, planTextObjectEditorPlacement, planTextObjectPlacement,
  textObjectSpanLines
} from "@chemdraft/layout-engine";
import { measureTextEditorMetrics, measureTextEditorViewport } from "../../textEditorMetrics";
import {
  type TextEditorSession, createTextEditorSession, dragTextEditor, moveTextEditorCaretForKey, paintTextEditorChrome, pressTextEditor,
  selectTextEditorLineDeletion, textEditorLayout as textBoxEditorLayout
} from "../../textBoxEditor";
import {
  type GraphicStylePaintTarget, type NativeGraphicGradientHandleId, type NativeGraphicMarkerHandleId, type NativeGraphicPathEditHandle,
  type NativeMoleculeDeleteTarget, type NativeTextSelectionRange, documentObjectInteractionRotationOrigin, nativeChargeMarkMaxMagnitude,
  nativeGraphicCornerRadiusEditPoint, nativeGraphicLinearGradientHandlePoints, nativeGraphicPathEditPoints,
  nativeGraphicPathNodeEditPoints, nativeGraphicRadialGradientHandlePoints, nativeMoleculeInvalidAtomStates, nativeMoleculePartBounds
} from "../../documentWorkflow";
import { detectDesktopShortcutPlatform } from "../../keyboardShortcuts";
import { atomLabelEditorWidth } from "../../atomLabelEditorWidth";
import { BondStereoBadges } from "../../BondStereoBadges";
import type { BondStereoBadgeRequest } from "../../useBondStereoPopover";
import { type AtomLabelEditState, type AtomLabelFinishReason, inlineEditorBlurEndsEdit } from "../atomLabelEditSession";
import { DOCUMENT_OBJECT_LAYER_OFFSET, cssEscapeIdentifier, formatSvgNumber, pageScaledCssPx } from "../canvasPrimitives";
import { graphicObjectIsFreehandPath, isNativeMoleculeGraph } from "../documentLookup";
import {
  nativeMoleculeSelectionHasVisibleTargets, nativeRingSelectionItems, nativeSelectionIncludesAtom, nativeSelectionIncludesBond,
  nativeTransformableSelectionPart
} from "../selection/nativeSelectionParts";
import { moleculeTransformFrameForSelection } from "../selection/pointerPicks";
import { nativeReactionArrowAriaLabel } from "../status/placementStatusText";
import type { NativeTextEditorChange, ObjectMouseEvent, ObjectPointerEvent } from "../types/canvasTypes";
import type {
  FreeformNativeBondPreview, GraphicCornerRadiusReadoutState, HoveredNativeAtom, NativeDoubleBondSidePreview, ObjectResizeCorner,
  ObjectResizeInputState, ObjectResizeReadoutState, ObjectRotateReadoutState, ObjectTransformPreviewState,
  ProjectedPlaneTiltReadoutState, RotationInputState, TextResizeEdge
} from "../types/gestureStateTypes";
import type { NativeMoleculeSelectionPart } from "../types/selectionTypes";
import {
  GraphicCornerRadiusHandle, GraphicEyedropperTargetOverlay, GraphicLinearGradientHandles, GraphicPathEditHandles,
  GraphicRadialGradientHandles
} from "./ArtEditHandles";
import { BracketGlyph, GraphicGlyph } from "./GraphicGlyph";
import { isNativeArtLineFamilyGraphic } from "./artEditHandleModel";
import { ArtTransformDragPreviewProxy } from "./artTransformDragPreview";
import { NativeBondGrowthPreview, NativeFreeformBondPreview } from "./nativeBondPreviews";
import {
  documentObjectArtTransformFrameStyle, documentObjectOuterCssTransform, documentObjectOuterCssTransformOrigin,
  documentObjectProjectedPlaneBounds, documentObjectProjectedPlaneProjection, documentObjectSupportsArtTransform, formatCssNumber,
  graphicVisualCssRotationDegrees, graphicVisualCssStyle, objectTransformPreviewCssOrigin, projectArtPoint, textSelectionFrame
} from "./objectProjection";
import { renderStaticPageSvgFragment, stripPageSvgFragmentByKey } from "./pageSvgFragments";
import { textScriptForTextObject } from "./textObjectContent";
import {
  ArtObjectTransformFrame, ObjectResizeHandles, ObjectResizeInputPopover, ObjectResizeReadout, ProjectedPlaneTiltIcon,
  ProjectedPlaneTiltReadout, RotateSelectionIcon, RotateSelectionReadout, RotationInputPopover
} from "./transformControls";

// Memoized: an edit to one object of a large page re-renders that object's view, not every view.
// Every function prop must arrive through `useStableCallbacks` or the memo never hits.
export const DocumentObjectView = memo(DocumentObjectViewContent);

function DocumentObjectViewContent({
  directElectronMarkEditing = false,
  electronMarkFrames,
  atomProblemBadgeZoom,
  shortcutPlatform,
  object,
  layerIndex,
  interactionLayer,
  handleLayer = null,
  pageWidth,
  pageHeight,
  pageScale,
  spinning = false,
  selected,
  inGroupSelection,
  graphicTransformActive,
  graphicArrowEditActive,
  graphicShiftTransformActive,
  graphicDirectEditActive,
  graphicPathFeedbackActive,
  graphicSegmentEraseActive,
  graphicEyedropperTargetActive,
  activeArtPaintTarget,
  selectedGraphicPathNodeIndex,
  selectedPart,
  transformHandlesEnabled,
  editingText,
  inlineEditorReadOnly,
  editingAtomLabel,
  growthPreview,
  deleteTarget,
  hoverDestructive,
  freeformPreview,
  mechanismHandlesVisible,
  interactionBounds,
  onMechanismHandlePointerDown,
  onMechanismHandlePointerMove,
  onMechanismHandlePointerUp,
  onMechanismHandlePointerCancel,
  doubleBondSidePreview,
  nativeMoleculeSvgFragments,
  rotateReadout,
  projectedPlaneTiltReadout,
  rotationInput,
  rotationHandlesVisible,
  resizeReadout,
  resizeInput,
  objectTransformPreview,
  graphicCornerRadiusReadout,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  onPointerLeave,
  onRotatePointerDown,
  onRotateDoubleClick,
  onProjectedPlaneTiltPointerDown,
  onProjectedPlaneTiltDoubleClick,
  onGraphicCornerRadiusPointerDown,
  onGraphicCornerRadiusDoubleClick,
  onGraphicPathEditPointerDown,
  onGraphicMarkerPointerDown,
  onGraphicGradientPointerDown,
  onRotationInputChange,
  onRotationInputKeep,
  onRotationInputHome,
  onRotationInputCancel,
  onObjectResizePointerDown,
  onObjectResizeDoubleClick,
  onObjectResizeInputChange,
  onObjectResizeInputKeep,
  onObjectResizeInputHome,
  onObjectResizeInputCancel,
  onContextMenu,
  onTextChange,
  onTextEditFinish,
  onTextSelectionChange,
  isTextPlaceholderPending,
  onTextPlaceholderClear,
  onTextResizeStart,
  onAtomLabelChange,
  onAtomLabelCancel,
  onAtomLabelFinish,
  onBondStereoBadgeOpen,
  onAtomProblemInvoke
}: {
  directElectronMarkEditing?: boolean;
  /** The page's electron-mark frames, for a molecule: its atom-problem badges keep clear of them. */
  electronMarkFrames?: readonly AtomProblemBadgeMark[];
  /** The zoom a molecule's atom-problem badges are placed for (`atomProblemBadgePlacementZoom`). */
  atomProblemBadgeZoom?: number;
  inlineEditorReadOnly: boolean;
  shortcutPlatform?: ShortcutPlatform;
  onBondStereoBadgeOpen(request: BondStereoBadgeRequest): void;
  onAtomProblemInvoke(commandId: string): void;
  object: DocumentObject;
  layerIndex: number;
  interactionLayer: HTMLDivElement | null;
  /** Unclipped layer beside the page for transform handles; null keeps them in the chrome. */
  handleLayer?: HTMLDivElement | null;
  pageWidth: number;
  pageHeight: number;
  pageScale?: number;
  spinning?: boolean;
  selected: boolean;
  inGroupSelection: boolean;
  graphicTransformActive: boolean;
  graphicArrowEditActive: boolean;
  graphicShiftTransformActive: boolean;
  graphicDirectEditActive: boolean;
  graphicPathFeedbackActive: boolean;
  graphicSegmentEraseActive: boolean;
  graphicEyedropperTargetActive: boolean;
  activeArtPaintTarget: GraphicStylePaintTarget;
  selectedGraphicPathNodeIndex?: number;
  selectedPart?: NativeMoleculeSelectionPart;
  transformHandlesEnabled: boolean;
  editingText: boolean;
  editingAtomLabel?: AtomLabelEditState;
  growthPreview?: HoveredNativeAtom;
  deleteTarget?: NativeMoleculeDeleteTarget;
  hoverDestructive: boolean;
  freeformPreview?: FreeformNativeBondPreview;
  mechanismHandlesVisible?: boolean;
  interactionBounds?: { x: number; y: number; width: number; height: number };
  onMechanismHandlePointerDown(objectId: string, controlIndex: number, event: PointerEvent<HTMLButtonElement>): void;
  onMechanismHandlePointerMove(event: PointerEvent<HTMLButtonElement>): void;
  onMechanismHandlePointerUp(event: PointerEvent<HTMLButtonElement>): void;
  onMechanismHandlePointerCancel(event: PointerEvent<HTMLButtonElement>): void;
  doubleBondSidePreview?: NativeDoubleBondSidePreview;
  nativeMoleculeSvgFragments?: readonly PageSvgElementFragment[];
  rotateReadout?: ObjectRotateReadoutState;
  projectedPlaneTiltReadout?: ProjectedPlaneTiltReadoutState;
  rotationInput?: RotationInputState;
  rotationHandlesVisible: boolean;
  resizeReadout?: ObjectResizeReadoutState;
  resizeInput?: ObjectResizeInputState;
  objectTransformPreview?: ObjectTransformPreviewState;
  graphicCornerRadiusReadout?: GraphicCornerRadiusReadoutState;
  onPointerDown(objectId: string, event: ObjectPointerEvent): void;
  onPointerMove(objectId: string, event: ObjectPointerEvent): void;
  onPointerUp(objectId: string, event: ObjectPointerEvent): void;
  onPointerCancel(event: ObjectPointerEvent): void;
  onPointerLeave(objectId: string, event: ObjectPointerEvent): void;
  onRotatePointerDown(objectId: string, event: PointerEvent<HTMLButtonElement>): void;
  onRotateDoubleClick(objectId: string, event: ReactMouseEvent<HTMLButtonElement>): void;
  onProjectedPlaneTiltPointerDown(objectId: string, event: PointerEvent<HTMLButtonElement>): void;
  onProjectedPlaneTiltDoubleClick(objectId: string, event: ReactMouseEvent<HTMLButtonElement>): void;
  onGraphicCornerRadiusPointerDown(objectId: string, event: PointerEvent<HTMLButtonElement>): void;
  onGraphicCornerRadiusDoubleClick(objectId: string, event: ReactMouseEvent<HTMLButtonElement>): void;
  onGraphicPathEditPointerDown(objectId: string, handle: NativeGraphicPathEditHandle, event: PointerEvent<Element>): void;
  onGraphicMarkerPointerDown(objectId: string, markerId: NativeGraphicMarkerHandleId, event: PointerEvent<HTMLButtonElement>): void;
  onGraphicGradientPointerDown(objectId: string, target: GraphicStylePaintTarget, handle: NativeGraphicGradientHandleId, event: PointerEvent<HTMLButtonElement>): void;
  onRotationInputChange(nextInput: RotationInputState): void;
  onRotationInputKeep(input: RotationInputState): void;
  onRotationInputHome(input: RotationInputState): void;
  onRotationInputCancel(input: RotationInputState): void;
  onObjectResizePointerDown(objectId: string, corner: ObjectResizeCorner, event: PointerEvent<HTMLButtonElement>): void;
  onObjectResizeDoubleClick(objectId: string, corner: ObjectResizeCorner, event: ReactMouseEvent<HTMLButtonElement>): void;
  onObjectResizeInputChange(nextInput: ObjectResizeInputState): void;
  onObjectResizeInputKeep(input: ObjectResizeInputState): void;
  onObjectResizeInputHome(input: ObjectResizeInputState): void;
  onObjectResizeInputCancel(input: ObjectResizeInputState): void;
  onContextMenu(objectId: string, event: ObjectMouseEvent): void;
  onTextChange(objectId: string, text: string, change?: NativeTextEditorChange): void;
  onTextEditFinish(objectId?: string, reason?: "commit" | "escape"): void;
  onTextSelectionChange(objectId: string, range: NativeTextSelectionRange): void;
  isTextPlaceholderPending(objectId: string): boolean;
  onTextPlaceholderClear(objectId: string): void;
  onTextResizeStart(objectId: string, edge: TextResizeEdge, event: PointerEvent<HTMLButtonElement>): void;
  onAtomLabelChange(state: AtomLabelEditState, text: string): void;
  onAtomLabelCancel(state: AtomLabelEditState): void;
  onAtomLabelFinish(state: AtomLabelEditState, reason: AtomLabelFinishReason): void;
}) {
  const textEditorRef = useRef<HTMLTextAreaElement | null>(null);
  // The editor's caret and highlight are painted from the layout engine's model of the lines
  // the page SVG draws (docs/plans/textbox-behavior.md); the textarea is only an input sink.
  const textCaretRef = useRef<HTMLDivElement | null>(null);
  const textSelectionLayerRef = useRef<HTMLDivElement | null>(null);
  const textEditorSessionRef = useRef<TextEditorSession>(createTextEditorSession());
  const textEditorViewRef = useRef<{
    object: TextObject; scale: number; originX: number; offset: { x: number; y: number };
  } | undefined>(undefined);
  const textEditorModelLayout = (current: TextObject) => textBoxEditorLayout(current,
    interactionLayer?.closest(".page")?.querySelector<SVGTextContentElement>(
      `.page-svg-visual-layer [data-page-svg-object-visual="${cssEscapeIdentifier(current.id)}"] text`));
  const paintTextEditor = (applyPendingSelection = false) => {
    const view = textEditorViewRef.current, editor = textEditorRef.current;
    const caret = textCaretRef.current, selectionLayer = textSelectionLayerRef.current;
    if (!view || !editor || !caret || !selectionLayer) return;
    const session = textEditorSessionRef.current;
    const pending = applyPendingSelection ? session.pendingSelection : undefined;
    if (pending) {
      session.pendingSelection = undefined;
      if (editor.value === pending.text) {
        editor.setSelectionRange(pending.start, pending.end);
        onTextSelectionChange(view.object.id, { start: pending.start, end: pending.end });
      }
    }
    paintTextEditorChrome({ editor, caret, selectionLayer, layout: textEditorModelLayout(view.object), session,
      scale: view.scale, originX: view.originX });
  };
  const paintTextEditorRef = useRef(paintTextEditor);
  paintTextEditorRef.current = paintTextEditor;
  // Invert the same viewport (SVG CTM scale and offset) that places the editor chrome over the
  // glyphs, then undo the object's rotation: object-relative, unrotated page units.
  const textEditorPointFromClient = (clientX: number, clientY: number) => {
    const view = textEditorViewRef.current;
    if (!view || !interactionLayer || !(view.scale > 0)) return undefined;
    const layerRect = interactionLayer.getBoundingClientRect();
    const pagePoint = inverseTransformPointForObject(view.object, {
      x: (clientX - layerRect.left - view.offset.x) / view.scale,
      y: (clientY - layerRect.top - view.offset.y) / view.scale
    });
    return { x: pagePoint.x - view.object.x, y: pagePoint.y - view.object.y };
  };
  useLayoutEffect(() => {
    if (editingText) paintTextEditorRef.current(true);
  });
  useEffect(() => {
    if (!editingText) return;
    // Caret moves inside the textarea (arrows, native undo) fire selectionchange on the document.
    const repaint = () => paintTextEditorRef.current();
    globalThis.document.addEventListener("selectionchange", repaint);
    return () => globalThis.document.removeEventListener("selectionchange", repaint);
  }, [editingText]);
  const textEditorStyle = object.type === "text" ? nativeTextStyleFromObjectStyle(object.style) : undefined;
  const [textEditorLayout, setTextEditorLayout] = useState<{
    metrics: NativeTextCssMetrics | undefined;
    scale: number;
    offset: { x: number; y: number };
  }>();

  useLayoutEffect(() => {
    if (!editingText || object.type !== "text") return;
    const placement = planTextObjectPlacement(object);
    const measure = () => {
      const viewport = measureTextEditorViewport(interactionLayer) ?? { scale: pageScale ?? 1, offset: { x: 0, y: 0 } };
      setTextEditorLayout({ ...viewport,
        metrics: measureTextEditorMetrics(placement.style, viewport.scale, placement.lineAdvance * viewport.scale) });
    };
    // A monitor move can change browser font rounding without changing page zoom.
    // Watch the current resolution again after each change, including a move back.
    let resolution: MediaQueryList | undefined;
    const watchResolution = () => {
      resolution?.removeEventListener("change", onResolutionChange);
      resolution = window.matchMedia?.(`(resolution: ${window.devicePixelRatio}dppx)`);
      resolution?.addEventListener("change", onResolutionChange);
    };
    const onResolutionChange = () => {
      watchResolution();
      measure();
    };
    const resizeObserver = new ResizeObserver(measure);
    for (const target of [interactionLayer?.closest(".page"), interactionLayer?.closest(".canvas-region")]) {
      if (target) resizeObserver.observe(target);
    }
    watchResolution();
    measure();
    return () => {
      resolution?.removeEventListener("change", onResolutionChange);
      resizeObserver.disconnect();
    };
  }, [editingText, object.type, textEditorStyle?.fontFamily, textEditorStyle?.fontSizePx,
    textEditorStyle?.fontWeight, textEditorStyle?.fontStyle, textEditorStyle?.lineHeight,
    textEditorStyle?.paragraphSpacingPx, pageScale, pageWidth, pageHeight, interactionLayer]);

  useEffect(() => {
    if (!editingText || object.type !== "text") {
      return;
    }

    const editor = textEditorRef.current;
    if (!editor) {
      return;
    }

    textEditorSessionRef.current = createTextEditorSession();
    editor.focus();
    if (isTextPlaceholderPending(object.id)) {
      editor.select();
    } else {
      // SVG glyphs do not provide a textarea offset. Reopened text starts at the end;
      // later focus retries leave the user's caret and selection alone.
      const end = editor.value.length;
      editor.setSelectionRange(end, end);
    }
    paintTextEditorRef.current();
  }, [editingText, object.id, isTextPlaceholderPending]);

  if (object.type === "group") {
    return null;
  }

  const handleObjectPointerDown = (event: ObjectPointerEvent) => {
    onPointerDown(object.id, event);
  };
  const handleObjectPointerMove = (event: ObjectPointerEvent) => {
    onPointerMove(object.id, event);
  };
  const handleObjectPointerUp = (event: ObjectPointerEvent) => {
    onPointerUp(object.id, event);
  };
  const handleObjectPointerCancel = (event: ObjectPointerEvent) => {
    onPointerCancel(event);
  };
  const handleObjectPointerLeave = (event: ObjectPointerEvent) => {
    onPointerLeave(object.id, event);
  };
  const handleObjectContextMenu = (event: ObjectMouseEvent) => {
    onContextMenu(object.id, event);
  };
  const handleRotatePointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    onRotatePointerDown(object.id, event);
  };
  const handleRotateDoubleClick = (event: ReactMouseEvent<HTMLButtonElement>) => {
    onRotateDoubleClick(object.id, event);
  };
  const handleProjectedPlaneTiltPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    onProjectedPlaneTiltPointerDown(object.id, event);
  };
  const handleProjectedPlaneTiltDoubleClick = (event: ReactMouseEvent<HTMLButtonElement>) => {
    onProjectedPlaneTiltDoubleClick(object.id, event);
  };
  const handleGraphicCornerRadiusPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    onGraphicCornerRadiusPointerDown(object.id, event);
  };
  const handleGraphicCornerRadiusDoubleClick = (event: ReactMouseEvent<HTMLButtonElement>) => {
    onGraphicCornerRadiusDoubleClick(object.id, event);
  };
  const handleGraphicPathEditPointerDown = (handle: NativeGraphicPathEditHandle) => (event: PointerEvent<Element>) => {
    onGraphicPathEditPointerDown(object.id, handle, event);
  };
  const handleGraphicMarkerPointerDown = (markerId: NativeGraphicMarkerHandleId) => (event: PointerEvent<HTMLButtonElement>) => {
    onGraphicMarkerPointerDown(object.id, markerId, event);
  };
  const handleGraphicGradientPointerDown = (
    target: GraphicStylePaintTarget,
    handle: NativeGraphicGradientHandleId
  ) => (event: PointerEvent<HTMLButtonElement>) => {
    onGraphicGradientPointerDown(object.id, target, handle, event);
  };
  const handleObjectResizePointerDown = (corner: ObjectResizeCorner) => (event: PointerEvent<HTMLButtonElement>) => {
    onObjectResizePointerDown(object.id, corner, event);
  };
  const handleObjectResizeDoubleClick = (corner: ObjectResizeCorner) => (event: ReactMouseEvent<HTMLButtonElement>) => {
    onObjectResizeDoubleClick(object.id, corner, event);
  };
  const handleTextChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    if (inlineEditorReadOnly) return;
    textEditorSessionRef.current.affinity = "downstream";
    textEditorSessionRef.current.goalX = undefined;
    onTextPlaceholderClear(object.id);
    const editor = event.currentTarget;
    // The change first, so a script pending at the caret follows the typed text; then the caret,
    // which by then sits where the pending script expects it.
    onTextChange(object.id, editor.value, {
      caret: editor.selectionStart === editor.selectionEnd ? editor.selectionEnd : undefined,
      inputType: (event.nativeEvent as InputEvent).inputType
    });
    recordTextEditorSelection(editor);
  };
  const recordTextEditorSelection = (editor: HTMLTextAreaElement) => {
    onTextSelectionChange(object.id, {
      start: editor.selectionStart,
      end: editor.selectionEnd
    });
  };
  const insertTextAtEditorSelection = (editor: HTMLTextAreaElement, text: string) => {
    if (object.type !== "text" || text.length === 0) {
      return;
    }

    onTextPlaceholderClear(object.id);
    const start = editor.selectionStart;
    const end = editor.selectionEnd;
    const currentValue = editor.value;
    const nextValue = `${currentValue.slice(0, start)}${text}${currentValue.slice(end)}`;
    const cursor = start + text.length;
    // Placed by the next commit's layout effect, once the textarea holds the new text: no
    // frame shows the caret at the end, and a later key cannot race a deferred move.
    textEditorSessionRef.current.pendingSelection = { start: cursor, end: cursor, text: nextValue };
    onTextChange(object.id, nextValue, { caret: cursor, inputType: "insertFromPaste" });
  };
  const handleTextPaste = (event: ReactClipboardEvent<HTMLTextAreaElement>) => {
    if (inlineEditorReadOnly) { event.preventDefault(); event.stopPropagation(); return; }
    // Text box text holds LF only: a Windows clipboard's CRLF would put the caret, and every
    // later offset, one character per line break past the textarea's.
    const text = normalizeTextLineBreaks(event.clipboardData.getData("text/plain"));
    if (text.length === 0) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    insertTextAtEditorSelection(event.currentTarget, text);
  };
  const handleTextKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    event.stopPropagation();
    if (inlineEditorReadOnly) return;
    if (event.key === "Escape") {
      event.preventDefault();
      onTextEditFinish(object.id, "escape");
      return;
    }

    const commandKeyPressed = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();

    if (
      (!commandKeyPressed && event.key.length === 1) ||
      ["Backspace", "Delete", "Enter", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"].includes(event.key) ||
      (commandKeyPressed && ["a", "x"].includes(key))
    ) {
      onTextPlaceholderClear(object.id);
    }

    if (commandKeyPressed && key === "a") {
      event.preventDefault();
      event.currentTarget.select();
      recordTextEditorSelection(event.currentTarget);
      return;
    }

    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    // Vertical moves and line start/end follow the rendered lines, not the hidden textarea's.
    const session = textEditorSessionRef.current;
    const view = textEditorViewRef.current;
    const platform = shortcutPlatform ?? detectDesktopShortcutPlatform();
    // Cmd+Backspace/Delete: the native delete then removes exactly the rendered line's span.
    if (view) selectTextEditorLineDeletion(event.currentTarget, session, textEditorModelLayout(view.object), event, platform);
    if (view && moveTextEditorCaretForKey(event.currentTarget, session, textEditorModelLayout(view.object), event, platform)) {
      event.preventDefault();
      recordTextEditorSelection(event.currentTarget);
      paintTextEditor();
      return;
    }
    session.goalX = undefined;
    session.affinity = "downstream";
    // Other keys move the caret by their default action, after this handler.
    window.setTimeout(() => paintTextEditorRef.current(), 0);

    // Cmd/Ctrl+V is intentionally not intercepted here: preventing the default action would also
    // cancel the native `paste` event that handleTextPaste relies on. Let it through so the editor's
    // onPaste handler inserts clipboard text synchronously, without needing async-read permission.
  };
  const handleTextResizeStart = (edge: TextResizeEdge) => (event: PointerEvent<HTMLButtonElement>) => {
    onTextResizeStart(object.id, edge, event);
  };
  const handleAtomLabelKeyDown = (state: AtomLabelEditState, event: ReactKeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation();
    if (inlineEditorReadOnly) return;
    // Tab finishes like Enter. Left to the browser it would move focus to the next control,
    // ending the edit by blur and sending the rest of the word to the canvas hotkeys.
    if (event.key === "Enter" || event.key === "Tab") {
      event.preventDefault();
      onAtomLabelFinish(state, "commit");
    }
    if (event.key === "Escape") {
      event.preventDefault();
      onAtomLabelCancel(state);
    }
  };
  const artObjectProjection = documentObjectSupportsArtTransform(object, directElectronMarkEditing)
    ? documentObjectProjectedPlaneProjection(object)
    : undefined;
  const textFrame = object.type === "text" && !editingText ? textSelectionFrame(object) : undefined;
  const frameBounds = interactionBounds ?? textFrame ?? object;
  const mechanismRotationOrigin = object.type === "mechanism-arrow"
    ? objectTransformPreview && objectTransformPreview.mode !== "move"
      ? { x: objectTransformPreview.origin.x - frameBounds.x, y: objectTransformPreview.origin.y - frameBounds.y }
      : documentObjectInteractionRotationOrigin(object, frameBounds)
    : undefined;
  const style = {
    left: `${(frameBounds.x / pageWidth) * 100}%`,
    top: `${(frameBounds.y / pageHeight) * 100}%`,
    width: `${(frameBounds.width / pageWidth) * 100}%`,
    height: `${(frameBounds.height / pageHeight) * 100}%`,
    zIndex: layerIndex + DOCUMENT_OBJECT_LAYER_OFFSET,
    transform: documentObjectOuterCssTransform(object, artObjectProjection, objectTransformPreview),
    transformOrigin: mechanismRotationOrigin
      ? `${pageScaledCssPx(mechanismRotationOrigin.x)} ${pageScaledCssPx(mechanismRotationOrigin.y)}`
      : textFrame && textFrame !== object
        ? objectTransformPreview && objectTransformPreview.mode !== "move"
          ? objectTransformPreviewCssOrigin(frameBounds, objectTransformPreview)
          : `${pageScaledCssPx(object.x + object.width / 2 - frameBounds.x)} ${pageScaledCssPx(object.y + object.height / 2 - frameBounds.y)}`
        : documentObjectOuterCssTransformOrigin(object, objectTransformPreview)
  } as CSSProperties;
  // The positioned copy carries only edit/preview chrome. Its own z-index is bounded
  // inside the page's interaction layer, independent of the object's paint index.
  //
  // Transform handles (resize/rotate/tilt frames and their typed entry, text resize bars, charge,
  // arrow and bracket frames) go to the handle layer beside the page instead, so `.page`'s paint
  // containment never clips them at or past the page edge (owner rule: handles are never hidden
  // off canvas). They get a second copy of the chrome box, with the same box and transform. Pass
  // them as `handles`; inside `children`, `inlineHandles` keeps them in the chrome only when there
  // is no handle layer (static rendering).
  //
  // Exactly one element per object carries data-object-controls: the handle copy when handles
  // are drawn there (it also draws the selection outline, so that is not clipped either), else
  // the chrome. The chrome always carries data-object-chrome: look there for editors, selection
  // highlights, badges and previews. A text box's copies also carry data-object-id, as before.
  const selectionOutline = selected && object.type !== "graphic" &&
    (object.type !== "molecule" || !isNativeMoleculeGraph(object));
  const inlineHandles = (children: ReactNode) => handleLayer && interactionLayer ? null : children;
  const handlesDrawnApart = (handles: ReactNode) => Boolean(handleLayer && interactionLayer && handles);
  const chrome = (children: ReactNode, extraStyle?: CSSProperties, handles?: ReactNode) => {
    if (!interactionLayer) return <>{children}</>;
    const handlesApart = handlesDrawnApart(handles);
    return <>
      {createPortal(
        <div
          className={["document-object-chrome", selectionOutline && !handlesApart ? "selected" : ""].filter(Boolean).join(" ")}
          style={{ ...style, ...extraStyle, zIndex: 1 }}
          data-object-controls={handlesApart ? undefined : object.id}
          data-object-chrome={object.id}
          data-object-id={object.type === "text" ? object.id : undefined}
          onPointerLeave={handleObjectPointerLeave}
        >
          {(objectTransformPreview || spinning) && object.type !== "graphic" && nativeMoleculeSvgFragments ? (
            <svg className="object-transform-preview-visual" viewBox={`0 0 ${object.width} ${object.height}`} aria-hidden="true"
              data-spin3d-ghost={spinning ? "true" : undefined} style={spinning ? { opacity: 0.1 } : undefined}>
              <g transform={`translate(${formatSvgNumber(-object.x)} ${formatSvgNumber(-object.y)})`}>
                {nativeMoleculeSvgFragments.map(renderStaticPageSvgFragment)}
              </g>
            </svg>
          ) : null}
          {children}
        </div>, interactionLayer
      )}
      {handlesApart && handleLayer ? createPortal(
        <div
          className={["document-object-chrome", "document-object-handles", selectionOutline ? "selected" : ""].filter(Boolean).join(" ")}
          style={{ ...style, ...extraStyle, zIndex: 1 }}
          data-object-controls={object.id}
          data-object-handles="true"
          data-object-id={object.type === "text" ? object.id : undefined}
          onPointerLeave={handleObjectPointerLeave}
        >
          {handles}
        </div>, handleLayer
      ) : null}
    </>;
  };
  const artObjectTransformFrameStyle = documentObjectSupportsArtTransform(object, directElectronMarkEditing)
    ? documentObjectArtTransformFrameStyle(object, artObjectProjection, objectTransformPreview, pageScale)
    : undefined;
  // A charge mark is drawn upright, so its compact-handle decision measures the upright frame.
  const electronMarkFrame = object.type === "electron-mark" && object.markKind !== "charge" && artObjectProjection?.matrix
    ? documentObjectProjectedPlaneBounds(object.width, object.height, artObjectProjection.matrix)
    : object;
  // Three 18px handle widths, measured on screen, including a rotated mark's frame.
  const compactElectronMarkFrame = object.type === "electron-mark" &&
    Math.min(electronMarkFrame.width, electronMarkFrame.height) * (pageScale ?? 1) < 54;
  const graphicPathEditPoints = object.type === "graphic" ? nativeGraphicPathEditPoints(object) : undefined;
  const graphicPathNodeEditPoints = object.type === "graphic" ? nativeGraphicPathNodeEditPoints(object) : undefined;
  const graphicCornerRadiusEditPoint = object.type === "graphic" ? nativeGraphicCornerRadiusEditPoint(object) : undefined;
  const gradientPaintObject = object.type === "graphic" || object.type === "molecule" ? object : undefined;
  const graphicLinearGradientHandlePoints = gradientPaintObject
    ? nativeGraphicLinearGradientHandlePoints(gradientPaintObject, activeArtPaintTarget)
    : undefined;
  const graphicRadialGradientHandlePoints = gradientPaintObject
    ? nativeGraphicRadialGradientHandlePoints(gradientPaintObject, activeArtPaintTarget)
    : undefined;
  const hasGraphicGradientHandles = graphicLinearGradientHandlePoints !== undefined ||
    graphicRadialGradientHandlePoints !== undefined;
  const wholeGradientPaintObjectSelected = object.type !== "molecule" || selectedPart?.objectId !== object.id;
  const graphicEditHandlesActive = graphicDirectEditActive || !graphicTransformActive;
  const showGraphicGradientHandles = selected &&
    gradientPaintObject !== undefined &&
    wholeGradientPaintObjectSelected &&
    hasGraphicGradientHandles &&
    !inGroupSelection &&
    graphicEditHandlesActive &&
    !editingText &&
    !editingAtomLabel &&
    !rotateReadout &&
    !projectedPlaneTiltReadout &&
    !rotationInput &&
    !resizeReadout &&
    !resizeInput &&
    !objectTransformPreview;
  const pathGraphicInEditMode = (selected || graphicPathFeedbackActive || graphicArrowEditActive) &&
    // Shift-hover swaps the dot handles for the size box; showing both at once would put a resize
    // corner on top of an endpoint dot.
    !graphicShiftTransformActive &&
    object.type === "graphic" &&
    (graphicPathEditPoints !== undefined || graphicPathNodeEditPoints !== undefined) &&
    graphicEditHandlesActive &&
    // Keep the transform frame hosting typed Z/X/Y entry when Shift releases.
    !rotationInput &&
    !showGraphicGradientHandles;
  const showGraphicCornerRadiusHandle = selected &&
    object.type === "graphic" &&
    graphicCornerRadiusEditPoint !== undefined &&
    !inGroupSelection &&
    graphicEditHandlesActive &&
    !pathGraphicInEditMode &&
    !editingText &&
    !editingAtomLabel &&
    !rotateReadout &&
    !projectedPlaneTiltReadout &&
    !rotationInput &&
    !resizeReadout &&
    !resizeInput;
  const graphicDirectEditChromeActive = pathGraphicInEditMode ||
    showGraphicGradientHandles;
  const showArtObjectTransformFrame = (selected || graphicShiftTransformActive) &&
    !inGroupSelection &&
    documentObjectSupportsArtTransform(object, directElectronMarkEditing) &&
    !graphicDirectEditChromeActive;
  const zRotationHandleVisible = rotationHandlesVisible || rotateReadout !== undefined;
  const projectedPlaneTiltHandleVisible = rotationHandlesVisible || projectedPlaneTiltReadout !== undefined;
  const artObjectTransformFrame = showArtObjectTransformFrame ? (
    <ArtObjectTransformFrame
      frameStyle={artObjectTransformFrameStyle}
      compactResizeHandles={compactElectronMarkFrame}
      targetLabel="selected art object"
      canProjectedPlaneTilt={object.type !== "electron-mark" && (object.type !== "graphic" || !graphicObjectIsFreehandPath(object))}
      rotationHandlesVisible={rotationHandlesVisible}
      rotateReadout={rotateReadout}
      projectedPlaneTiltReadout={projectedPlaneTiltReadout}
      rotationInput={rotationInput}
      resizeReadout={resizeReadout}
      resizeInput={resizeInput}
      onRotatePointerDown={handleRotatePointerDown}
      onRotateDoubleClick={handleRotateDoubleClick}
      onProjectedPlaneTiltPointerDown={handleProjectedPlaneTiltPointerDown}
      onProjectedPlaneTiltDoubleClick={handleProjectedPlaneTiltDoubleClick}
      onRotationInputChange={onRotationInputChange}
      onRotationInputKeep={onRotationInputKeep}
      onRotationInputHome={onRotationInputHome}
      onRotationInputCancel={onRotationInputCancel}
      onResizePointerDown={handleObjectResizePointerDown}
      onResizeDoubleClick={handleObjectResizeDoubleClick}
      onResizeInputChange={onObjectResizeInputChange}
      onResizeInputKeep={onObjectResizeInputKeep}
      onResizeInputHome={onObjectResizeInputHome}
      onResizeInputCancel={onObjectResizeInputCancel}
    />
  ) : null;

  if (object.type === "molecule") {
    if (isNativeMoleculeGraph(object)) {
      const drawingStyle = nativeDrawingStyleFromObjectStyle(object.style);
      const atomLabelPlanByAtomId = new Map(planMoleculeAtomLabels(object).map((plan) => [plan.atom.id, plan]));
      // Charge-mark chemistry is reconciled INTO atom.formalCharge on commit, so validity and
      // labels read the molecule directly; atoms whose charge came from a mark carry markCharge.
      const invalidAtomStates = nativeMoleculeInvalidAtomStates(object);
      const invalidAtomIds = new Set(invalidAtomStates.filter((state) => !state.warningSuppressed).map((state) => state.atomId));
      const invalidReasonByAtomId = new Map(invalidAtomStates.map((state) => [state.atomId, state.invalidReason]));
      // Each badge sits clear of its atom's label (charge, isotope and hydrogen marks included) and
      // of any electron mark beside it, on a side free of bonds where there is one.
      const problemLabelBoxes = invalidAtomIds.size > 0 ? moleculeLayoutLabelBoxes(object) : [];
      const problemBadgeCentreByAtomId = new Map([...invalidAtomIds].map((atomId) => [atomId,
        atomProblemBadgeCentre(object, atomId, { marks: electronMarkFrames, labelBoxes: problemLabelBoxes, zoom: atomProblemBadgeZoom })]));
      const resolvedChargeAtomIds = object.atoms
        .filter((atom) => (atom.markCharge ?? 0) !== 0)
        .map((atom) => atom.id);
      const wholeNativeMoleculeSelected = selected && selectedPart?.objectId !== object.id;
      const selectedBondIds = new Set(
        wholeNativeMoleculeSelected
          ? object.bonds.map((bond) => bond.id)
          : object.bonds
              .filter((bond) => nativeSelectionIncludesBond(selectedPart, bond.id))
              .map((bond) => bond.id)
      );
      const selectedAtomIds = new Set(
        wholeNativeMoleculeSelected
          ? object.atoms.map((atom) => atom.id)
          : object.atoms
              .filter((atom) => nativeSelectionIncludesAtom(selectedPart, atom.id))
              .map((atom) => atom.id)
      );
      object.bonds
        .filter((bond) => selectedBondIds.has(bond.id))
        .forEach((bond) => {
          selectedAtomIds.add(bond.fromAtomId);
          selectedAtomIds.add(bond.toAtomId);
        });
      const transformableSelectedPart = nativeTransformableSelectionPart(
        selectedPart?.objectId === object.id ? selectedPart : undefined
      );
      const hasVisibleSelectionTargets = nativeMoleculeSelectionHasVisibleTargets(object, selected, transformableSelectedPart);
      const moleculeRings = nativeMoleculeRings(object);
      const selectedRingKeys = selectedPart?.objectId === object.id
        ? nativeRingSelectionItems(selectedPart).map((ring) => ring.ringKey)
        : [];
      const selectedRingKeySet = new Set(selectedRingKeys);
      const selectedRings = moleculeRings.filter((ring) => selectedRingKeySet.has(ring.ringKey));
      const selectedFragmentBounds = transformableSelectedPart && hasVisibleSelectionTargets
        ? nativeMoleculePartBounds(object, transformableSelectedPart)
        : undefined;
      const transformFrame = transformHandlesEnabled && !showGraphicGradientHandles && hasVisibleSelectionTargets && !inGroupSelection && (selected || selectedFragmentBounds)
        ? moleculeTransformFrameForSelection(object, selectedFragmentBounds, selectedAtomIds)
        : undefined;
      const transformTargetLabel = selectedFragmentBounds ? "selected molecule fragment" : "selected molecule";
      const canProjectedPlaneTilt = transformFrame !== undefined;
      const transformFrameStyle = transformFrame ? {
        left: `calc(${transformFrame.x}px * var(--page-scale))`,
        top: `calc(${transformFrame.y}px * var(--page-scale))`,
        width: `calc(${transformFrame.width}px * var(--page-scale))`,
        height: `calc(${transformFrame.height}px * var(--page-scale))`
      } as CSSProperties : undefined;
      // A molecule selected with its own marks shows the group frame, yet Rotate Molecule turns it as
      // one molecule (`singleMoleculeTransformSelection`): its angle entry still opens on the molecule's frame.
      const entryFrame = transformFrame ?? (rotationInput && selected && inGroupSelection && transformHandlesEnabled &&
        hasVisibleSelectionTargets ? moleculeTransformFrameForSelection(object, undefined, selectedAtomIds) : undefined);
      const entryFrameStyle = entryFrame === transformFrame ? transformFrameStyle : entryFrame ? {
        left: `calc(${entryFrame.x}px * var(--page-scale))`,
        top: `calc(${entryFrame.y}px * var(--page-scale))`,
        width: `calc(${entryFrame.width}px * var(--page-scale))`,
        height: `calc(${entryFrame.height}px * var(--page-scale))`
      } as CSSProperties : undefined;
      const selectionBlob = selectedBondIds.size > 0 || selectedAtomIds.size > 0 ? (
        <g
          className={[
            "native-molecule-selection-blob",
            selectedBondIds.size > 0 ? "native-bond-selection-connectors" : "",
            wholeNativeMoleculeSelected ? "native-whole-selection" : ""
          ].filter(Boolean).join(" ")}
          data-selection-blob="true"
          data-bond-selection-connectors={selectedBondIds.size > 0 ? "true" : undefined}
          data-whole-molecule-selection={wholeNativeMoleculeSelected ? "true" : undefined}
        >
          {object.bonds.flatMap((bond) => {
            if (!selectedBondIds.has(bond.id)) {
              return [];
            }

            const fromAtom = object.atoms.find((atom) => atom.id === bond.fromAtomId);
            const toAtom = object.atoms.find((atom) => atom.id === bond.toAtomId);
            if (!fromAtom || !toAtom) {
              return [];
            }

            return [
              <line
                className={[
                  "native-selection-blob-bond",
                  "native-bond-selection-connector",
                  wholeNativeMoleculeSelected ? "native-whole-selection-bond" : ""
                ].filter(Boolean).join(" ")}
                data-selected-bond-id={bond.id}
                key={`selection-blob-bond-${bond.id}`}
                x1={fromAtom.x - object.x}
                y1={fromAtom.y - object.y}
                x2={toAtom.x - object.x}
                y2={toAtom.y - object.y}
              />
            ];
          })}
          {object.atoms
            .filter((atom) => selectedAtomIds.has(atom.id))
            .map((atom) => (
              <circle
                className={[
                  "native-selection-blob-atom",
                  wholeNativeMoleculeSelected ? "native-whole-selection-atom" : "native-atom-selected"
                ].filter(Boolean).join(" ")}
                data-selected-atom-id={atom.id}
                cx={atom.x - object.x}
                cy={atom.y - object.y}
                key={`selection-blob-atom-${atom.id}`}
                r="8.8"
              />
          ))}
          {/* Atom circles cannot cover labels extending away from the atom (H3N, group
              labels, or a manually offset label). Use the renderer's shared label plan. */}
          {[...atomLabelPlanByAtomId.values()]
            .filter((plan) => selectedAtomIds.has(plan.atom.id))
            .map((plan) => (
              <rect
                className="native-selection-blob-atom native-selection-blob-label"
                data-selected-atom-label-id={plan.atom.id}
                key={`selection-blob-label-${plan.atom.id}`}
                x={plan.anchor.x + plan.layout.bounds.x - object.x}
                y={plan.anchor.y + plan.layout.bounds.y - object.y}
                width={plan.layout.bounds.width}
                height={plan.layout.bounds.height}
                rx="2"
              />
          ))}
        </g>
      ) : null;
      const selectedRingBlobs = selectedRings.map((ring) => (
        <path
          className="native-molecule-selected-ring"
          data-selected-ring-key={ring.ringKey}
          d={ring.pathD}
          key={`selected-ring-${ring.ringKey}`}
          transform={`translate(${formatSvgNumber(-object.x)} ${formatSvgNumber(-object.y)})`}
        />
      ));
      const moleculeGradientHandles = showGraphicGradientHandles ? (
        <>
          <GraphicLinearGradientHandles
            object={object}
            target={activeArtPaintTarget}
            onPointerDown={handleGraphicGradientPointerDown}
          />
          <GraphicRadialGradientHandles
            object={object}
            target={activeArtPaintTarget}
            onPointerDown={handleGraphicGradientPointerDown}
          />
        </>
      ) : null;
      // Transform handles and their typed entry render in the unclipped handle layer.
      const moleculeHandleChrome = transformFrame || (entryFrame && (rotationInput || resizeInput)) ? <>
        {transformFrame ? (
          <div
            className="object-transform-frame"
            data-molecule-transform-frame={selectedFragmentBounds ? "fragment" : "whole"}
            data-has-tilt3d={canProjectedPlaneTilt ? "true" : undefined}
            style={transformFrameStyle}
          >
            <ObjectResizeHandles
              targetLabel={transformTargetLabel}
              onResizeDoubleClick={handleObjectResizeDoubleClick}
              onResizeStart={handleObjectResizePointerDown}
            />
            {resizeReadout && !resizeInput ? (
              <ObjectResizeReadout
                scaleXPercent={resizeReadout.scaleXPercent}
                scaleYPercent={resizeReadout.scaleYPercent}
              />
            ) : null}
            {zRotationHandleVisible ? (
              <button
                type="button"
                className="object-rotate-handle"
                aria-label={`Rotate ${transformTargetLabel}`}
                data-selection-rotate-handle="true"
                title={`Rotate ${transformTargetLabel}`}
                onPointerDown={handleRotatePointerDown}
                onDoubleClick={handleRotateDoubleClick}
              >
                <RotateSelectionIcon />
                {rotateReadout ? (
                  <RotateSelectionReadout degrees={rotateReadout.degrees} />
                ) : null}
              </button>
            ) : null}
            {canProjectedPlaneTilt && projectedPlaneTiltHandleVisible ? (
              <button
                type="button"
                className="object-tilt3d-handle"
                aria-label={`3D rotate ${transformTargetLabel}`}
                data-selection-tilt3d-handle="true"
                title={`3D rotate ${transformTargetLabel}`}
                onPointerDown={handleProjectedPlaneTiltPointerDown}
                onDoubleClick={handleProjectedPlaneTiltDoubleClick}
              >
                <ProjectedPlaneTiltIcon />
                {projectedPlaneTiltReadout ? (
                  <ProjectedPlaneTiltReadout
                    label={projectedPlaneTiltReadout.label}
                    limited={projectedPlaneTiltReadout.limited}
                  />
                ) : null}
              </button>
            ) : null}
          </div>
        ) : null}
        {entryFrame && (rotationInput || resizeInput) ? (
          <div
            className="object-transform-input-layer"
            data-has-tilt3d={canProjectedPlaneTilt ? "true" : undefined}
            style={entryFrameStyle}
          >
            {rotationInput ? (
              <RotationInputPopover
                input={rotationInput}
                onKeep={onRotationInputKeep}
                onHome={onRotationInputHome}
                onCancel={onRotationInputCancel}
                onChange={onRotationInputChange}
              />
            ) : null}
            {resizeInput ? (
              <ObjectResizeInputPopover
                input={resizeInput}
                onKeep={onObjectResizeInputKeep}
                onHome={onObjectResizeInputHome}
                onCancel={onObjectResizeInputCancel}
                onChange={onObjectResizeInputChange}
              />
            ) : null}
          </div>
        ) : null}
      </> : null;
      // Bond-stereo badges stack above the transform frame and below its typed entry (z-index 3 <
      // 4 < 5, so a badge under a handle stays visible and claims the press). That order holds only
      // in one stacking context, so the badges go with the handles when those draw beside the page.
      const bondStereoBadgeLayer = (
        <svg
          className="native-molecule-overlay native-bond-stereo-badge-layer"
          viewBox={`0 0 ${object.width} ${object.height}`}
          style={spinning ? { opacity: 0.1 } : undefined}
        >
          <BondStereoBadges molecule={object} onOpen={onBondStereoBadgeOpen} />
        </svg>
      );
      const moleculeHandles = moleculeHandleChrome ? <>{bondStereoBadgeLayer}{moleculeHandleChrome}</> : null;
      return (
        <div
          className={[
            "document-object",
            "document-object-overlay",
            "molecule-object",
            "native-molecule-object",
            moleculeDrawingPrimitive(object) === "single-bond" ? "native-single-bond" : "native-carbon-chain",
            selected ? "native-molecule-selected" : ""
          ].filter(Boolean).join(" ")}
          style={style}
          data-object-id={object.id}
          data-layer-index={layerIndex}
          data-structure={object.structure}
          data-atom-count={object.atoms.length}
          data-bond-count={object.bonds.length}
          data-bond-orders={object.bonds.map((bond) => `${bond.id}:${bond.order}`).join(",")}
          data-style-preset-id={drawingStyle.stylePresetId}
          data-invalid-atom-ids={invalidAtomStates.map((state) => state.atomId).join(",") || undefined}
          data-resolved-charge-atom-ids={resolvedChargeAtomIds.join(",") || undefined}
          data-hovered-atom-id={growthPreview?.atomId}
          data-growth-preview-atom-id={growthPreview?.atomId}
          data-delete-hover-kind={deleteTarget?.kind}
          data-delete-hover-atom-id={deleteTarget?.kind === "atom" ? deleteTarget.atomId : undefined}
          data-delete-hover-bond-id={deleteTarget?.kind === "bond" ? deleteTarget.bondId : undefined}
          data-selected-native-kind={selectedPart?.kind}
          data-selected-native-atom-id={selectedPart?.kind === "atom" ? selectedPart.atomId : undefined}
          data-selected-native-bond-id={selectedPart?.kind === "bond" ? selectedPart.bondId : undefined}
          data-selected-native-ring-key={selectedPart?.kind === "ring" ? selectedPart.ringKey : undefined}
          data-selected-native-ring-keys={selectedRingKeys.length > 0 ? selectedRingKeys.join(",") : undefined}
          data-freeform-preview-atom-id={freeformPreview?.atomId}
          data-freeform-preview-target-atom-id={freeformPreview?.targetAtomId}
          data-freeform-preview-custom-length={freeformPreview?.customLength}
          data-freeform-preview-length-angstrom={freeformPreview?.lengthAngstrom}
          data-double-bond-preview-bond-id={doubleBondSidePreview?.bondId}
          data-double-bond-preview-side={doubleBondSidePreview?.side}
          data-graphic-interaction-mode={showGraphicGradientHandles ? "gradient-edit" : undefined}
          aria-label={moleculeAriaLabel(object)}
          onPointerDown={handleObjectPointerDown}
          onPointerMove={handleObjectPointerMove}
          onPointerUp={handleObjectPointerUp}
          onPointerCancel={handleObjectPointerCancel}
          onPointerLeave={handleObjectPointerLeave}
          onContextMenu={handleObjectContextMenu}
        >
          <svg
            className="native-molecule-overlay"
            viewBox={`0 0 ${object.width} ${object.height}`}
            aria-hidden="true"
            // While spinning, fade the selection blob/overlays so only the faint structure
            // and the live 3D overlay read; the transform frame (sibling) stays full opacity.
            style={spinning ? { opacity: 0.1 } : undefined}
          >
            {nativeMoleculeSvgFragments && nativeMoleculeSvgFragments.length > 0 ? (
              <g
                className="native-molecule-overlay-visual"
                data-native-molecule-overlay-visual="true"
                transform={`translate(${formatSvgNumber(-object.x)} ${formatSvgNumber(-object.y)})`}
                // The 10% spin ghost lives above the paint stack in the chrome layer.
                style={spinning ? { visibility: "hidden" } : undefined}
              >
                {(editingAtomLabel
                  ? nativeMoleculeSvgFragments
                      .filter((fragment) => fragment.key !== `label-${object.id}-${editingAtomLabel.previewAtomId ?? editingAtomLabel.atomId}`)
                      .map((fragment) => stripPageSvgFragmentByKey(fragment, `label-${object.id}-${editingAtomLabel.previewAtomId ?? editingAtomLabel.atomId}`))
                  : nativeMoleculeSvgFragments
                ).map((fragment) => renderStaticPageSvgFragment(fragment))}
              </g>
            ) : null}
          </svg>
          {chrome(<>
          <svg
            className="native-molecule-overlay native-molecule-interaction-overlay"
            viewBox={`0 0 ${object.width} ${object.height}`}
            style={spinning ? { opacity: 0.1 } : undefined}
          >
            {selectionBlob}
            {selectedRingBlobs}
            {object.atoms
              .filter((atom) => invalidAtomIds.has(atom.id))
              .map((atom) => (
                <AtomProblemMarker
                  target={{ objectId: object.id, atomId: atom.id }}
                  key={`invalid-${atom.id}`}
                  explanation={invalidReasonByAtomId.get(atom.id)}
                  platform={shortcutPlatform}
                  x={(problemBadgeCentreByAtomId.get(atom.id)?.x ?? atom.x + 9) - object.x}
                  y={(problemBadgeCentreByAtomId.get(atom.id)?.y ?? atom.y - 9) - object.y}
                  invoke={onAtomProblemInvoke}
                />
              ))}
            {object.atoms
              .filter((atom) => deleteTarget?.kind === "atom" && atom.id === deleteTarget.atomId)
              .map((atom) => (
                <circle
                  className={hoverDestructive ? "native-atom-delete-hover" : "native-atom-hover"}
                  cx={atom.x - object.x}
                  cy={atom.y - object.y}
                  key={`hover-${atom.id}`}
                  r="8"
                />
              ))}
            {/* Bond hover, drawn from the resolver result so it matches the click target
                (invariant #2) instead of the old CSS :hover decorator. */}
            {deleteTarget?.kind === "bond"
              ? [deleteTarget].flatMap((target) => {
                  const from = object.atoms.find((atom) => atom.id === target.fromAtomId);
                  const to = object.atoms.find((atom) => atom.id === target.toAtomId);
                  return from && to
                    ? [
                        <line
                          className={hoverDestructive ? "native-bond-delete-hover" : "native-bond-hover"}
                          key={`hover-${target.bondId}`}
                          x1={from.x - object.x}
                          y1={from.y - object.y}
                          x2={to.x - object.x}
                          y2={to.y - object.y}
                        />
                      ]
                    : [];
                })
              : null}
            {object.atoms
              .filter((atom) => atom.id === growthPreview?.atomId && atom.id !== freeformPreview?.atomId)
              .map((atom) => (
                <NativeBondGrowthPreview
                  atom={atom}
                  candidateDirections={growthPreview?.candidateDirections ?? [growthPreview?.direction ?? { x: 1, y: 0 }]}
                  direction={growthPreview?.direction ?? { x: 1, y: 0 }}
                  key={atom.id}
                  object={object}
                />
              ))}
            {object.atoms
              .filter((atom) => atom.id === freeformPreview?.atomId)
              .map((atom) => (
                <NativeFreeformBondPreview
                  atom={atom}
                  key={atom.id}
                  newAtomPoint={freeformPreview?.newAtomPoint ?? atom}
                  object={object}
                  targetAtom={object.atoms.find((candidate) => candidate.id === freeformPreview?.targetAtomId)}
              />
            ))}
          </svg>
          {handlesDrawnApart(moleculeHandles) ? null : bondStereoBadgeLayer}
          {moleculeGradientHandles}
          {inlineHandles(moleculeHandleChrome)}
          {editingAtomLabel ? object.atoms
            .filter((atom) => atom.id === (editingAtomLabel.previewAtomId ?? editingAtomLabel.atomId))
            .map((atom) => {
              const editorLabel = editingAtomLabel.draft.trim() || atom.element || "C";
              const labelStyle = atomLabelPlanByAtomId.get(atom.id)?.drawingStyle ?? drawingStyle;
              const anchorOffset = atomLabelAnchorOffset(atom, editorLabel, labelStyle);
              return (
                <input
                  aria-label="Atom label"
                  autoCapitalize="none"
                  autoComplete="off"
                  autoCorrect="off"
                  autoFocus
                  className="native-atom-label-editor"
                  data-atom-label-editor="true"
                  data-atom-label-draft-empty={editingAtomLabel.draft.length === 0 ? "true" : undefined}
                  data-atom-id={editingAtomLabel.atomId}
                  key={`atom-label-editor-${editingAtomLabel.atomId}`}
                  readOnly={inlineEditorReadOnly}
                  spellCheck={false}
                  style={{
                    left: `calc(${atom.x + anchorOffset.x - object.x}px * var(--page-scale))`,
                    top: `calc(${atom.y + anchorOffset.y - object.y}px * var(--page-scale))`,
                    width: atomLabelEditorWidth(editingAtomLabel.draft, labelStyle),
                    fontFamily: labelStyle.atomLabelFontFamily,
                    fontSize: `calc(${labelStyle.atomLabelFontSizePx}px * var(--page-scale))`,
                    fontWeight: labelStyle.atomLabelFontWeight,
                    fontStyle: labelStyle.atomLabelFontStyle
                  }}
                  value={editingAtomLabel.draft}
                  onBlur={(event) => {
                    // A blur while the document itself has lost focus is the window being
                    // deactivated (a native palette or popover became key), not the user leaving
                    // the editor. Keep the edit open: the browser hands focus back to this input
                    // when the window is reactivated, so the rest of the word still lands here.
                    if (inlineEditorReadOnly || !inlineEditorBlurEndsEdit(event.currentTarget)) {
                      return;
                    }
                    onAtomLabelFinish(editingAtomLabel, "blur");
                  }}
                  onChange={(event) => {
                    if (!inlineEditorReadOnly) onAtomLabelChange(editingAtomLabel, event.currentTarget.value);
                  }}
                  // The editor opens showing the atom's label, selected. A key typed over it that leaves the same text
                  // ("N" over "N") is still typing, as it was in the empty editor: React reports no change for it, so
                  // the input event passes it on here (a change goes through onChange, which runs after this).
                  onInput={(event) => {
                    if (!inlineEditorReadOnly && editingAtomLabel.openedText !== undefined &&
                      event.currentTarget.value === editingAtomLabel.draft) {
                      onAtomLabelChange(editingAtomLabel, event.currentTarget.value);
                    }
                  }}
                  onKeyDown={(event) => handleAtomLabelKeyDown(editingAtomLabel, event)}
                  onPointerDown={(event) => event.stopPropagation()}
                />
              );
            }) : null}
          </>, undefined, moleculeHandles)}
        </div>
      );
    }

    return (
      <div
        className={["document-object", "document-object-overlay", "molecule-object", selected ? "selected" : ""].filter(Boolean).join(" ")}
        style={style}
        data-object-id={object.id}
        data-layer-index={layerIndex}
        aria-label={moleculeAriaLabel(object)}
        onPointerDown={handleObjectPointerDown}
        onPointerMove={handleObjectPointerMove}
        onPointerUp={handleObjectPointerUp}
        onPointerCancel={handleObjectPointerCancel}
        onPointerLeave={handleObjectPointerLeave}
      >
        {chrome(null)}
      </div>
    );
  }

  if (object.type === "mechanism-arrow") {
    // The curve itself is drawn (and hit) on the page SVG surface; this overlay only carries
    // the Bezier handles, so the arrow's bounding box never swallows clicks meant for the
    // molecule it spans.
    return (
      <div
        className={["document-object", "document-object-overlay", "mechanism-arrow-object", selected ? "selected" : ""].filter(Boolean).join(" ")}
        style={style}
        data-object-id={object.id}
        data-layer-index={layerIndex}
        data-mechanism-arrow-kind={object.arrowKind}
      >
        {chrome(mechanismHandlesVisible ? object.controlPoints.map((control, controlIndex) => (
          <button
            type="button"
            className="mechanism-arrow-handle"
            key={`mechanism-handle-${object.id}-${controlIndex}`}
            aria-label={`Electron push arrow handle ${controlIndex + 1}`}
            data-mechanism-handle-index={controlIndex}
            style={{
              left: `calc(${control.x - frameBounds.x}px * var(--page-scale))`,
              top: `calc(${control.y - frameBounds.y}px * var(--page-scale))`
            }}
            onPointerDown={(event) => onMechanismHandlePointerDown(object.id, controlIndex, event)}
            onPointerMove={onMechanismHandlePointerMove}
            onPointerUp={onMechanismHandlePointerUp}
            onPointerCancel={onMechanismHandlePointerCancel}
          />
        )) : null)}
      </div>
    );
  }

  if (object.type === "electron-mark" && object.markKind === "charge") {
    // Sign × magnitude, the same value the layout-engine charge fragment reports in data-charge
    // and draws as the numeral: a mark reading "2+" must announce 2, not ±1.
    const rawCharge = typeof object.charge === "number" && Number.isInteger(object.charge) && object.charge !== 0
      ? object.charge
      : 1;
    const charge = (rawCharge < 0 ? -1 : 1) * Math.min(nativeChargeMarkMaxMagnitude, Math.abs(rawCharge));
    const magnitude = Math.abs(charge);
    const magnitudeText = magnitude > 1 ? ` ${magnitude}${charge > 0 ? "+" : "-"}` : "";
    return (
      <div
        className={["document-object", "document-object-overlay", "charge-mark-object", selected ? "selected" : ""].filter(Boolean).join(" ")}
        style={style}
        data-object-id={object.id}
        data-layer-index={layerIndex}
        data-charge={charge}
        aria-label={`${charge > 0 ? "Positive" : "Negative"} charge${magnitudeText}`}
        onPointerDown={handleObjectPointerDown}
        onPointerMove={handleObjectPointerMove}
        onPointerUp={handleObjectPointerUp}
        onPointerCancel={handleObjectPointerCancel}
        onPointerLeave={handleObjectPointerLeave}
      >
        {chrome(inlineHandles(artObjectTransformFrame), undefined, artObjectTransformFrame)}
      </div>
    );
  }

  if (object.type === "text") {
    const textStyle = nativeTextStyleFromObjectStyle(object.style);
    const objectTextScript = textScriptForTextObject(object);
    const scale = textEditorLayout?.scale ?? pageScale ?? 1;
    const contentWidth = editingText ? Math.max(0, ...textObjectSpanLines(object).map(line =>
      measureNativeTextSpanLineWidth(line, textStyle))) : 0;
    const editorPlacement = planTextObjectEditorPlacement(object, scale, contentWidth,
      // Replaced in the layout effect before paint. Non-layout hosts (jsdom) have
      // no measurable CSS font metrics; they can inject them through the reader.
      textEditorLayout?.metrics ?? { ascentPx: textStyle.fontSizePx * scale, descentPx: 0 }, textEditorLayout?.offset);
    // Chrome-local x of object.x: the frame may grow around the alignment anchor.
    textEditorViewRef.current = editingText ? {
      object, scale, offset: textEditorLayout?.offset ?? { x: 0, y: 0 },
      originX: (textEditorLayout?.offset.x ?? 0) + object.x * scale - editorPlacement.frame.left
    } : undefined;
    // Editor chrome only; never rewrite old/undone stored frames on open.
    const editorFrameCss: CSSProperties = {};
    if (editingText) {
      const frame = editorPlacement.frame;
      editorFrameCss.width = `${frame.width}px`;
      editorFrameCss.left = `${frame.left}px`;
      editorFrameCss.top = `${frame.top}px`;
      editorFrameCss.height = `${frame.height}px`;
      editorFrameCss.transformOrigin = `${frame.originX}px ${frame.originY}px`;
      // Rich-text spans use this inherited scale too, including explicit run sizes.
      Object.assign(editorFrameCss, { "--page-scale": scale });
    }

    const textCss = {
      color: textStyle.color,
      fontFamily: textStyle.fontFamily,
      fontWeight: textStyle.fontWeight,
      fontSize: `calc(${textStyle.fontSizePx}px * var(--page-scale))`,
      lineHeight: textStyle.lineHeight,
      letterSpacing: `calc(${textStyle.letterSpacingPx}px * var(--page-scale))`,
      textAlign: textStyle.textAlign,
      fontStyle: textStyle.fontStyle,
      textDecoration: textStyle.textDecoration
    } as CSSProperties;
    const textEditorCss = {
      ...textCss,
      ...editorPlacement.content,
      color: "transparent",
      // The textarea's own caret and highlight follow its browser wrap, not the SVG's lines.
      caretColor: "transparent",
      ...(objectTextScript === "normal" ? {} : {
        fontSize: `calc(${textStyle.fontSizePx * nativeTextScriptFontScale}px * var(--page-scale))`,
        lineHeight: Math.max(1, textStyle.lineHeight),
        paddingTop: objectTextScript === "subscript" ? `calc(${textStyle.fontSizePx * 0.3}px * var(--page-scale))` : 0,
        paddingBottom: objectTextScript === "superscript" ? `calc(${textStyle.fontSizePx * 0.28}px * var(--page-scale))` : 0
      })
    } as CSSProperties;
    // Resize bars and the rotate button draw in the handle layer, outside the page's clip, with
    // the editor frame's box; the editor itself stays in the chrome.
    const textHandles = (selected && !inGroupSelection) || editingText ? <>
      <button
        type="button"
        className="text-resize-handle text-resize-handle-left"
        aria-label="Resize text box left"
        data-text-resize-edge="left"
        onPointerDown={handleTextResizeStart("left")}
      />
      <button
        type="button"
        className="text-resize-handle text-resize-handle-right"
        aria-label="Resize text box right"
        data-text-resize-edge="right"
        onPointerDown={handleTextResizeStart("right")}
      />
      <button
        type="button"
        className="text-resize-handle text-resize-handle-top"
        aria-label="Resize text box top"
        data-text-resize-edge="top"
        onPointerDown={handleTextResizeStart("top")}
      />
      <button
        type="button"
        className="text-resize-handle text-resize-handle-bottom"
        aria-label="Resize text box bottom"
        data-text-resize-edge="bottom"
        onPointerDown={handleTextResizeStart("bottom")}
      />
      {selected && !inGroupSelection && !editingText && zRotationHandleVisible ? (
        <button
          type="button"
          className="object-rotate-handle text-rotate-handle"
          aria-label="Rotate selected text box"
          data-selection-rotate-handle="true"
          title="Rotate selected text box"
          onPointerDown={handleRotatePointerDown}
        >
          <RotateSelectionIcon />
          {rotateReadout ? (
            <RotateSelectionReadout degrees={rotateReadout.degrees} />
          ) : null}
        </button>
      ) : null}
    </> : null;

    return (
      <div
        className={["document-object", "document-object-overlay", "text-object", editingText ? "editing" : "", selected ? "selected" : ""].filter(Boolean).join(" ")}
        style={{ ...style, ...textCss }}
        data-object-id={object.id}
        data-layer-index={layerIndex}
        data-text-align={textStyle.textAlign}
        data-text-script={objectTextScript}
        data-text-sizing-mode={String(object.style.textBoxSizingMode ?? "auto")}
        onPointerDown={handleObjectPointerDown}
        onPointerMove={handleObjectPointerMove}
        onPointerUp={handleObjectPointerUp}
        onPointerCancel={handleObjectPointerCancel}
        onPointerLeave={handleObjectPointerLeave}
      >
        {chrome(<>
        {inlineHandles(textHandles)}
        {editingText ? (
          <>
            <textarea
              aria-label="Text object"
              autoFocus
              className="text-object-editor rich-text-object-editor"
              ref={textEditorRef}
              readOnly={inlineEditorReadOnly}
              spellCheck={false}
              data-text-script={objectTextScript}
              style={textEditorCss}
              // LF line breaks, as the textarea's own value reports them (an older file can store CR).
              value={normalizeTextLineBreaks(object.text)}
              onChange={handleTextChange}
              onPaste={handleTextPaste}
              onFocus={(event) => {
                if (isTextPlaceholderPending(object.id)) {
                  event.currentTarget.select();
                }
                recordTextEditorSelection(event.currentTarget);
                paintTextEditor();
              }}
              // Click-away commits (exact element-symbol text becomes an atom). The
              // explicit id matters: canvas pointer handlers clear the edit state before blur.
              onBlur={(event) => {
                if (!inlineEditorReadOnly && inlineEditorBlurEndsEdit(event.currentTarget)) {
                  onTextEditFinish(object.id);
                }
                paintTextEditor();
              }}
              onKeyDown={handleTextKeyDown}
              onKeyUp={(event) => {
                recordTextEditorSelection(event.currentTarget);
                paintTextEditor();
              }}
              onSelect={(event) => {
                recordTextEditorSelection(event.currentTarget);
                paintTextEditor();
              }}
              // Presses and drags hit-test the rendered lines, never the textarea's own layout,
              // so the highlighted range is always the range typing replaces.
              onPointerDown={(event) => {
                if (!inlineEditorReadOnly) onTextPlaceholderClear(object.id);
                event.stopPropagation();
                const view = textEditorViewRef.current;
                const point = event.button === 0 ? textEditorPointFromClient(event.clientX, event.clientY) : undefined;
                if (!view || !point) return;
                event.preventDefault();
                const editor = event.currentTarget;
                if (editor.ownerDocument.activeElement !== editor) editor.focus({ preventScroll: true });
                pressTextEditor(editor, textEditorSessionRef.current, textEditorModelLayout(view.object), point, {
                  pointerId: event.pointerId, time: event.timeStamp, clientX: event.clientX, clientY: event.clientY,
                  shiftKey: event.shiftKey
                });
                try { editor.setPointerCapture(event.pointerId); } catch { /* the pointer is already gone */ }
                recordTextEditorSelection(editor);
                paintTextEditor();
              }}
              onMouseDown={(event) => {
                // The press above owns caret placement; the compatibility mousedown must not.
                if (event.button === 0 && textEditorPointFromClient(event.clientX, event.clientY)) event.preventDefault();
              }}
              onPointerMove={(event) => {
                const session = textEditorSessionRef.current, view = textEditorViewRef.current;
                if (!session.drag || session.drag.pointerId !== event.pointerId || !view) return;
                event.stopPropagation();
                if ((event.buttons & 1) === 0) { session.drag = undefined; return; }
                const point = textEditorPointFromClient(event.clientX, event.clientY);
                if (!point) return;
                dragTextEditor(event.currentTarget, session, textEditorModelLayout(view.object), point);
                recordTextEditorSelection(event.currentTarget);
                paintTextEditor();
              }}
              onPointerUp={(event) => {
                event.stopPropagation();
                const session = textEditorSessionRef.current, view = textEditorViewRef.current;
                if (session.drag?.pointerId === event.pointerId && view) {
                  const point = textEditorPointFromClient(event.clientX, event.clientY);
                  if (point) dragTextEditor(event.currentTarget, session, textEditorModelLayout(view.object), point);
                  session.drag = undefined;
                  try { event.currentTarget.releasePointerCapture(event.pointerId); } catch { /* already released */ }
                }
                recordTextEditorSelection(event.currentTarget);
                paintTextEditor();
              }}
              onPointerCancel={() => { textEditorSessionRef.current.drag = undefined; }}
            />
            <div className="text-editor-selection-layer" ref={textSelectionLayerRef} aria-hidden="true" />
            <div className="text-editor-caret" ref={textCaretRef} aria-hidden="true" style={{ backgroundColor: textStyle.color }} />
          </>
        ) : null}
        </>, { ...textCss, ...editorFrameCss }, textHandles)}
      </div>
    );
  }

  if (object.type === "reaction-arrow") {
    const width = Math.max(object.width, 1);
    const height = Math.max(object.height, 1);
    const start = arrowAnchorPointRelativeToObject(object, object.start, { x: 0, y: height / 2 });
    const end = arrowAnchorPointRelativeToObject(object, object.end, { x: width, y: height / 2 });
    // Same geometry plan as SVG export (layout-engine), projected per point for Spin 3D parity.
    const geometry = planReactionArrowGeometry(object.arrowKind, start, end);
    const project = (point: { x: number; y: number }) =>
      projectArtPoint(point, width, height, artObjectProjection?.matrix);
    return (
      <div
        className={["document-object", "document-object-overlay", "reaction-arrow-object"].join(" ")}
        style={style}
        data-object-id={object.id}
        data-layer-index={layerIndex}
        data-arrow-kind={object.arrowKind}
        aria-label={`${nativeReactionArrowAriaLabel(object.arrowKind)}`}
        onPointerDown={handleObjectPointerDown}
        onPointerMove={handleObjectPointerMove}
        onPointerUp={handleObjectPointerUp}
        onPointerCancel={handleObjectPointerCancel}
        onPointerLeave={handleObjectPointerLeave}
        onContextMenu={handleObjectContextMenu}
      >
        <svg
          className="reaction-arrow-glyph"
          viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {geometry.lines.map((line, index) => {
            const lineStart = project(line.start);
            const lineEnd = project(line.end);
            return (
              <line
                key={`line-${index}`}
                className="reaction-arrow-line"
                x1={formatSvgNumber(lineStart.x)}
                y1={formatSvgNumber(lineStart.y)}
                x2={formatSvgNumber(lineEnd.x)}
                y2={formatSvgNumber(lineEnd.y)}
              />
            );
          })}
          {geometry.heads.map((head, index) => (
            <polygon
              key={`head-${index}`}
              className={head.filled ? "reaction-arrow-head" : "reaction-arrow-head reaction-arrow-head-open"}
              points={head.points
                .map((point) => {
                  const projected = project(point);
                  return `${formatSvgNumber(projected.x)},${formatSvgNumber(projected.y)}`;
                })
                .join(" ")}
            />
          ))}
        </svg>
        {chrome(inlineHandles(artObjectTransformFrame), undefined, artObjectTransformFrame)}
      </div>
    );
  }

  if (object.type === "bracket") {
    return (
      <div
        className={["document-object", "document-object-overlay", "bracket-object"].join(" ")}
        style={style}
        data-object-id={object.id}
        data-layer-index={layerIndex}
        data-bracket-kind={object.bracketKind}
        data-contained-object-ids={object.containedObjectIds.join(",") || undefined}
        aria-label={`${object.bracketKind} bracket`}
        onPointerDown={handleObjectPointerDown}
        onPointerMove={handleObjectPointerMove}
        onPointerUp={handleObjectPointerUp}
        onPointerCancel={handleObjectPointerCancel}
        onPointerLeave={handleObjectPointerLeave}
        onContextMenu={handleObjectContextMenu}
      >
        <BracketGlyph object={object} projection={artObjectProjection} />
        {chrome(inlineHandles(artObjectTransformFrame), undefined, artObjectTransformFrame)}
      </div>
    );
  }

  if (object.type === "graphic") {
    const artTransformProxy = objectTransformPreview?.artPreviewProxies?.[object.id];
    const graphicVisualRotationDegrees = graphicVisualCssRotationDegrees(
      object,
      objectTransformPreview
    );
    const graphicVisualStyle = graphicVisualCssStyle(graphicVisualRotationDegrees);
    const graphicPathEditHandles = pathGraphicInEditMode && !inGroupSelection ? (
      <GraphicPathEditHandles
        object={object}
        nodeEditPoints={graphicPathNodeEditPoints}
        selectedNodeIndex={selectedGraphicPathNodeIndex}
        segmentHitTargetsActive={graphicSegmentEraseActive}
        counterRotationDegrees={graphicVisualRotationDegrees}
        // Line-family arrows use the small translucent dot handles in every mode (arrow-mode hover
        // and Select-tool editing alike); other art shapes keep the full opaque direct-edit handles.
        dotStyle={isNativeArtLineFamilyGraphic(object)}
        onMarkerPointerDown={handleGraphicMarkerPointerDown}
        onPointerDown={handleGraphicPathEditPointerDown}
      />
    ) : null;
    const graphicCornerRadiusHandle = showGraphicCornerRadiusHandle ? (
      <GraphicCornerRadiusHandle
        object={object}
        pageScale={pageScale ?? 1}
        pageWidth={pageWidth}
        pageHeight={pageHeight}
        readout={graphicCornerRadiusReadout}
        counterRotationDegrees={graphicVisualRotationDegrees}
        onDoubleClick={handleGraphicCornerRadiusDoubleClick}
        onPointerDown={handleGraphicCornerRadiusPointerDown}
      />
    ) : null;
    const graphicGradientHandles = showGraphicGradientHandles ? (
      <>
        <GraphicLinearGradientHandles
          object={object}
          target={activeArtPaintTarget}
          onPointerDown={handleGraphicGradientPointerDown}
        />
        <GraphicRadialGradientHandles
          object={object}
          target={activeArtPaintTarget}
          onPointerDown={handleGraphicGradientPointerDown}
        />
      </>
    ) : null;
    const graphicEyedropperTargetOverlay = graphicEyedropperTargetActive ? (
      <GraphicEyedropperTargetOverlay
        target={activeArtPaintTarget}
        frameStyle={artObjectTransformFrameStyle}
        counterRotationDegrees={graphicVisualRotationDegrees}
      />
    ) : null;
    return (
      <div
        className={["document-object", "document-object-overlay", "graphic-object"].join(" ")}
        style={style}
        data-object-id={object.id}
        data-layer-index={layerIndex}
        data-graphic-kind={object.graphicKind}
        data-art-transform-preview={objectTransformPreview ? "true" : undefined}
        data-art-transform-preview-mode={objectTransformPreview?.mode}
        data-art-transform-preview-proxy={artTransformProxy?.kind}
        data-graphic-interaction-mode={(selected || graphicPathFeedbackActive || graphicArrowEditActive || graphicShiftTransformActive) && !inGroupSelection
          ? pathGraphicInEditMode ? "path-edit"
            : showGraphicGradientHandles ? "gradient-edit"
              : showGraphicCornerRadiusHandle ? "corner-radius-edit"
                : showArtObjectTransformFrame ? "object-transform" : undefined
          : undefined}
        aria-label={`${object.graphicKind} graphic`}
        onPointerDown={handleObjectPointerDown}
        onPointerMove={handleObjectPointerMove}
        onPointerUp={handleObjectPointerUp}
        onPointerCancel={handleObjectPointerCancel}
        onPointerLeave={handleObjectPointerLeave}
        onContextMenu={handleObjectContextMenu}
      >
        <div
          className="graphic-visual-shell"
          data-art-z-rotation={graphicVisualStyle ? formatCssNumber(graphicVisualRotationDegrees) : undefined}
          style={graphicVisualStyle}
        >
          <div
            className="graphic-glyph-shell"
            data-art-vector-hidden={artTransformProxy ? "true" : undefined}
          >
            {/* This copy is invisible edit chrome (App.css: opacity 0, no pointer events); the ordered
                SVG run in PageSvgSurface paints and hits the object. A picture here carries no pixels,
                so it never decodes a picture the display memory limit turned away. */}
            {artTransformProxy ? null : <GraphicGlyph object={object} pictureDisplay="none" />}
          </div>
          {artTransformProxy ? <ArtTransformDragPreviewProxy proxy={artTransformProxy} /> : null}
        </div>
        {chrome(<>
          <div className="graphic-visual-shell" style={graphicVisualStyle}>
            {artTransformProxy ? <ArtTransformDragPreviewProxy proxy={artTransformProxy} /> : null}
            {graphicCornerRadiusHandle}
            {graphicGradientHandles}
            {graphicPathEditHandles}
          </div>
          {graphicEyedropperTargetOverlay}
          {inlineHandles(artObjectTransformFrame)}
        </>, undefined, artObjectTransformFrame)}
      </div>
    );
  }

  return (
    <div
      className={["document-object", "document-object-overlay", "generic-object", selected ? "selected" : ""].filter(Boolean).join(" ")}
      style={style}
      data-object-id={object.id}
      data-layer-index={layerIndex}
      onPointerDown={handleObjectPointerDown}
      onPointerMove={handleObjectPointerMove}
      onPointerUp={handleObjectPointerUp}
      onPointerCancel={handleObjectPointerCancel}
      onPointerLeave={handleObjectPointerLeave}
    >
      {chrome(inlineHandles(artObjectTransformFrame), undefined, artObjectTransformFrame)}
    </div>
  );
}

function arrowAnchorPointRelativeToObject(
  object: ArrowObject,
  anchor: ArrowObject["start"] | ArrowObject["end"],
  fallback: { x: number; y: number }
): { x: number; y: number } {
  if (anchor.kind === "point" && anchor.point) {
    return {
      x: anchor.point.x - object.x,
      y: anchor.point.y - object.y
    };
  }

  return fallback;
}

function moleculeDrawingPrimitive(object: MoleculeObject): "single-bond" | undefined {
  return object.style.drawingPrimitive === "single-bond" && object.atoms.length === 2 ? "single-bond" : undefined;
}

function moleculeAriaLabel(object: MoleculeObject): string {
  if (object.chemistry?.formula) {
    return `Molecule ${object.chemistry.formula}`;
  }

  if (object.structure.length <= 40 && !object.structure.includes("\n")) {
    return `Molecule ${object.structure}`;
  }

  return `Molecule ${object.structureFormat}`;
}
