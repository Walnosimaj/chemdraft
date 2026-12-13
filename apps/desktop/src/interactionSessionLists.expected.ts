/**
 * Frozen data for interactionSessionLists.test.ts: every hand-written gesture membership list in the
 * main window, written out member by member. Data and comments only: no imports, functions, or
 * spreading one constant into another, so a registry comparison in stage 2 can read this file without
 * changing it. Ordered lists keep source order; the tab-cleanup and disarm machine lists are compared
 * as sets (the test sorts both sides after rejecting a duplicate).
 *
 * Do not edit a value here to make the test pass. A change to a list in the main window is either a
 * deliberate behavior change (edit the value here with the reason, in the same change) or a defect.
 */

// ── Snapshot drags (the refs `snapshotDragRefs` lists) ─────────────────────────────────────────────

/** `snapshotDragRefs`: pointer drags that preview from `startDocument` and record on release. */
export const EXPECTED_SNAPSHOT_DRAGS = [
  "nativePlacementDragRef",
  "nativeBondEditDragRef",
  "nativePartDragRef",
  "objectDragRef",
  "graphicCornerRadiusDragRef",
  "graphicPathEditDragRef",
  "graphicMarkerDragRef",
  "graphicGradientDragRef",
  "freehandArtDragRef",
  "mechanismHandleDragRef",
  "objectRotateDragRef",
  "projectedPlaneTiltDragRef",
  "objectResizeDragRef",
  "groupTransformDragRef",
  "textResizeRef"
] as const;

// ── Tab cleanup (`cancelDocumentTabSessions`) ──────────────────────────────────────────────────────

/** The `??` chain that picks the one preview to roll back: four typed/hover previews, then every snapshot drag. */
export const EXPECTED_TAB_ROLLBACK_CHAIN = [
  "rotationInputRef",
  "objectResizeInputRef",
  "artStylePreviewRef",
  "moleculeInspectorPreviewRef",
  "nativePlacementDragRef",
  "nativeBondEditDragRef",
  "nativePartDragRef",
  "objectDragRef",
  "graphicCornerRadiusDragRef",
  "graphicPathEditDragRef",
  "graphicMarkerDragRef",
  "graphicGradientDragRef",
  "freehandArtDragRef",
  "mechanismHandleDragRef",
  "objectRotateDragRef",
  "projectedPlaneTiltDragRef",
  "objectResizeDragRef",
  "groupTransformDragRef",
  "textResizeRef"
] as const;

/** `pointerSessions`: every ref whose pointer capture is released and whose slot is cleared. */
export const EXPECTED_TAB_POINTER_SESSIONS = [
  "nativeBondDragRef",
  "nativePlacementDragRef",
  "nativeBondEditDragRef",
  "nativePartDragRef",
  "objectDragRef",
  "graphicCornerRadiusDragRef",
  "graphicPathEditDragRef",
  "graphicMarkerDragRef",
  "graphicGradientDragRef",
  "freehandArtDragRef",
  "tapeMeasureDragRef",
  "mechanismArrowDragRef",
  "mechanismHandleDragRef",
  "bezierArtNodeDragRef",
  "objectRotateDragRef",
  "projectedPlaneTiltDragRef",
  "objectResizeDragRef",
  "groupTransformDragRef",
  "textResizeRef",
  "selectionMarqueeRef",
  "selectionLassoRef"
] as const;

/** Slots cleared directly, outside the pointer-session loop: the path draw has no pointerId. */
export const EXPECTED_TAB_DIRECT_CLEARS = [
  "pathArtDrawRef"
] as const;

/** Interaction machines the tab cleanup resets. Compared as a set. */
export const EXPECTED_TAB_CLEANUP_MACHINES = [
  "marqueeMachineRef",
  "lassoMachineRef",
  "placementMachineRef",
  "objectRotateMachineRef",
  "projectedPlaneTiltMachineRef",
  "objectDragMachineRef",
  "groupTransformMachineRef"
] as const;

// ── Foreign-write disarm (`installDocumentHistory`) ────────────────────────────────────────────────

/** Machines a disarm resets (the last four of the tab cleanup list). Compared as a set. */
export const EXPECTED_DISARM_MACHINES = [
  "objectRotateMachineRef",
  "projectedPlaneTiltMachineRef",
  "objectDragMachineRef",
  "groupTransformMachineRef"
] as const;

/** The two refs a disarm treats by identity, to clean their own preview. */
export const EXPECTED_DISARM_IDENTITY_CASES = [
  "freehandArtDragRef",
  "graphicCornerRadiusDragRef"
] as const;

// ── Foreign-write blockers (`isSnapshotSessionActive`) ─────────────────────────────────────────────

/** The 24 slots the write predicate tests, in source order. */
export const EXPECTED_WRITE_BLOCKING_SLOTS = [
  "nativeBondDragRef",
  "nativePlacementDragRef",
  "nativeBondEditDragRef",
  "nativePartDragRef",
  "objectDragRef",
  "graphicCornerRadiusDragRef",
  "graphicPathEditDragRef",
  "graphicMarkerDragRef",
  "graphicGradientDragRef",
  "freehandArtDragRef",
  "mechanismArrowDragRef",
  "mechanismHandleDragRef",
  "pathArtDrawRef",
  "bezierArtNodeDragRef",
  "objectRotateDragRef",
  "projectedPlaneTiltDragRef",
  "objectResizeDragRef",
  "groupTransformDragRef",
  "textResizeRef",
  "artStylePreviewRef",
  "moleculeInspectorPreviewRef",
  "rotationInputRef",
  "objectResizeInputRef",
  "moleculeStyleOverridePromptRef"
] as const;

/** The slots whose idle value is `undefined`; every other slot's idle value is `null`. */
export const EXPECTED_WRITE_BLOCKING_IDLE_UNDEFINED = [
  "rotationInputRef",
  "objectResizeInputRef",
  "moleculeStyleOverridePromptRef"
] as const;

/** Terms of the predicate that are not a slot test; it sits directly after the bond-draw term. */
export const EXPECTED_WRITE_BLOCKING_OTHER_TERMS = [
  "pageFitPendingRef.current > 0"
] as const;

// ── Hover re-hit guards (`canRehit`, `rederiveNativeCanvasHoverFromLastPointer`) ───────────────────

/** Both guards block on exactly these eight conditions, each written as the blocking condition. */
export const EXPECTED_HOVER_REHIT_BLOCKERS = [
  "activeAtomLabelEditRef.current",
  "activeTextEditObjectIdRef.current",
  "isSnapshotSessionActive()",
  "disarmedGesturePointerIdsRef.current.size > 0",
  "selectionMarqueeRef.current",
  "selectionLassoRef.current",
  "tapeMeasureDragRef.current",
  "spin3dTugDragRef.current"
] as const;

// ── Escape and lost capture rollback (`cancelSelectionPointerGesture`) ─────────────────────────────

/** `sessions`: each `[ref, label]` tuple, in the order the loop tries them. */
export const EXPECTED_ESCAPE_ROLLBACK_SESSIONS = [
  ["objectDragRef", "Move"],
  ["nativePartDragRef", "Move"],
  ["objectResizeDragRef", "Resize"],
  ["textResizeRef", "Resize"],
  ["objectRotateDragRef", "Rotate"],
  ["groupTransformDragRef", "Transform"],
  ["graphicPathEditDragRef", "Path edit"],
  ["graphicMarkerDragRef", "Arrowhead edit"],
  ["graphicGradientDragRef", "Gradient edit"],
  ["mechanismHandleDragRef", "Electron push arrow edit"],
  ["nativeBondEditDragRef", "Bond edit"]
] as const;

// ── Modifier hint chain (`refreshModifierHintRef.current`) ─────────────────────────────────────────

/**
 * First match wins, so the order is behavior. Each pair is `[condition, interaction]`; the condition is
 * the outer `if` / `else if` contents, trimmed, with every white-space run collapsed to one space.
 */
export const EXPECTED_MODIFIER_HINT_CHAIN = [
  [
    "objectRotateDragRef.current || groupTransformDragRef.current?.mode === \"rotate\"",
    "rotate-drag"
  ],
  [
    "objectResizeDragRef.current || groupTransformDragRef.current?.mode === \"resize\"",
    "resize-drag"
  ],
  [
    "nativePlacementDragRef.current?.kind === \"orbital\"",
    "rotate-drag"
  ],
  [
    "tapeMeasureDragRef.current",
    "measure-drag"
  ],
  [
    "graphicMarkerDragRef.current",
    "arrowhead-drag"
  ],
  [
    "selectionLassoRef.current",
    "lasso"
  ],
  [
    "selectionMarqueeRef.current",
    "marquee"
  ],
  [
    "objectDragRef.current || nativePartDragRef.current",
    "move-drag"
  ],
  [
    "nativeBondDragRef.current || (nativePlacementDragRef.current && !nativePlacementDragRef.current.chainFlexible && [\"single-bond\", \"template\", \"chain\"].includes(nativePlacementDragRef.current.kind))",
    "placement-drag"
  ],
  [
    "nativeBondEditDragRef.current",
    "bond-drag"
  ],
  [
    "groupTransformDragRef.current || projectedPlaneTiltDragRef.current || nativePlacementDragRef.current || graphicPathEditDragRef.current || graphicGradientDragRef.current || graphicCornerRadiusDragRef.current || freehandArtDragRef.current || mechanismArrowDragRef.current || mechanismHandleDragRef.current || bezierArtNodeDragRef.current || pathArtDrawRef.current || textResizeRef.current || spin3dStateRef.current",
    "other-drag"
  ]
] as const;

// ── Save, session flush, and quit (`documentForFlush`, `lockCommittedQuit`) ────────────────────────
// F-save-during-preview (deliberate behavior change): while any gesture that previews into the
// document is held, Save, the session flush, autosave, export and quit write its start document, what
// Escape restores, and quit compares unsaved changes against it. Both lists come from the session
// registry (`flushBaseSlots()`, `quitUnsavedBaselineSlots()`), not from slots named in the main window;
// before the fix only a dragging resize or part (and, for quit, the resize alone) did this.
// Round 3 (one preview registry): these are the preview SOURCES, in the order a sync reads them. There is
// no precedence between them: the flush base is the start document of the EARLIEST preview still active,
// and a press that previews nothing (below its threshold) registers nothing.

/** `documentForFlush`: the slots that register a preview with the window's preview registry, in source order. */
export const EXPECTED_FLUSH_BASE_SLOTS = [
  "rotationInputRef",
  "objectResizeInputRef",
  "artStylePreviewRef",
  "moleculeInspectorPreviewRef",
  "objectResizeDragRef",
  "nativePartDragRef",
  "nativePlacementDragRef",
  "nativeBondEditDragRef",
  "graphicCornerRadiusDragRef",
  "graphicPathEditDragRef",
  "graphicMarkerDragRef",
  "graphicGradientDragRef",
  "mechanismHandleDragRef",
  "objectRotateDragRef",
  "projectedPlaneTiltDragRef",
  "groupTransformDragRef",
  "textResizeRef"
] as const;

/** `lockCommittedQuit`: the slots whose start document is the unsaved-comparison baseline, in order. */
export const EXPECTED_QUIT_UNSAVED_BASELINE_SLOTS = [
  "rotationInputRef",
  "objectResizeInputRef",
  "artStylePreviewRef",
  "moleculeInspectorPreviewRef",
  "objectResizeDragRef",
  "nativePartDragRef",
  "nativePlacementDragRef",
  "nativeBondEditDragRef",
  "graphicCornerRadiusDragRef",
  "graphicPathEditDragRef",
  "graphicMarkerDragRef",
  "graphicGradientDragRef",
  "mechanismHandleDragRef",
  "objectRotateDragRef",
  "projectedPlaneTiltDragRef",
  "groupTransformDragRef",
  "textResizeRef"
] as const;

// ── Path draw (`finishNativePathArtDraw`) ──────────────────────────────────────────────────────────
// KNOWN DEFECT, pinned: a polyline finish builds its path from `draw.startDocument`, so it restores an
// object that was undone while the draw was open. F-path-draw-after-undo flips these, without adding
// pathArtDrawRef to snapshotDragRefs: a path draw has no pointerId, so a disarm could not release it.

/** Snapshot-bearing refs that `snapshotDragRefs` does not list (the pointerCancelCoverage scan, minus the drags). */
export const EXPECTED_SNAPSHOT_SLOTS_NOT_DISARMED = [
  "pathArtDrawRef"
] as const;

/** The first argument of the bezier and the polyline constructor in `finishNativePathArtDraw`, in that order. */
export const EXPECTED_PATH_DRAW_COMMIT_BASES = [
  "draw.startDocument",
  "draw.startDocument"
] as const;

// ── Mechanism handle wiring (`objectViewHandlers`) ─────────────────────────────────────────────────
// KNOWN DEFECT, pinned: pointer cancel ends the mechanism-handle drag through the release path, which
// commits the preview. F-arrow-edit-cancel flips Cancel.

/** The four `onMechanismHandlePointer*` fields and the handler each is wired to. */
export const EXPECTED_MECHANISM_HANDLE_WIRING = {
  Down: "startMechanismHandleDrag",
  Move: "moveMechanismHandleDrag",
  Up: "endMechanismHandleDrag",
  Cancel: "endMechanismHandleDrag"
} as const;

// ── Direct names in the page and object handlers ───────────────────────────────────────────────────
// `named` means only that the handler body directly names the slot, not that a dispatch outcome
// follows from it.
//
// KNOWN DEFECT, pinned (bond): the bond drag captures the molecule wrapper. If its events reach the
// page while the drag is still armed, page move lacks the held-bond update and page cancel lacks the
// direct bond clear. Object cancel calls `clearNativeBondDrag(event)`, and a qualifying lost capture
// still clears the matching bond drag through `cancelSelectionPointerGesture`.
//
// KNOWN DEFECT, pinned (freehand): `handleObjectPointerMove` stops propagation without a freehand
// branch, so captured-object moves miss the page branch, while object up and cancel can reach page
// cleanup.
//
// No 1.2.5 package flips either pin; a later fix brings its own failing behavior test and edits the
// pin with its reason.

/** Twelve rows: per slot, the three page handlers then the three object handlers. */
export const EXPECTED_HANDLER_NAMES_SLOT = [
  { handler: "handlePagePointerMove", slot: "nativeBondDragRef", named: false },
  { handler: "handlePagePointerUp", slot: "nativeBondDragRef", named: true },
  { handler: "handlePagePointerCancel", slot: "nativeBondDragRef", named: false },
  { handler: "handleObjectPointerMove", slot: "nativeBondDragRef", named: true },
  { handler: "handleObjectPointerUp", slot: "nativeBondDragRef", named: true },
  { handler: "handleObjectPointerCancel", slot: "nativeBondDragRef", named: false },
  { handler: "handlePagePointerMove", slot: "freehandArtDragRef", named: true },
  { handler: "handlePagePointerUp", slot: "freehandArtDragRef", named: true },
  { handler: "handlePagePointerCancel", slot: "freehandArtDragRef", named: true },
  { handler: "handleObjectPointerMove", slot: "freehandArtDragRef", named: false },
  { handler: "handleObjectPointerUp", slot: "freehandArtDragRef", named: false },
  { handler: "handleObjectPointerCancel", slot: "freehandArtDragRef", named: false }
] as const;

// ── Undo / Redo and lost-capture held gestures ─────────────────────────────────────────────────────

/**
 * `heldGestures` in `restoreDocumentHistory` after `...snapshotDragRefs` is expanded: the fifteen
 * snapshot drags, then five more.
 */
export const EXPECTED_HISTORY_HELD_GESTURES = [
  "nativePlacementDragRef",
  "nativeBondEditDragRef",
  "nativePartDragRef",
  "objectDragRef",
  "graphicCornerRadiusDragRef",
  "graphicPathEditDragRef",
  "graphicMarkerDragRef",
  "graphicGradientDragRef",
  "freehandArtDragRef",
  "mechanismHandleDragRef",
  "objectRotateDragRef",
  "projectedPlaneTiltDragRef",
  "objectResizeDragRef",
  "groupTransformDragRef",
  "textResizeRef",
  "nativeBondDragRef",
  "tapeMeasureDragRef",
  "mechanismArrowDragRef",
  "bezierArtNodeDragRef",
  "spin3dTugDragRef"
] as const;

/** The dragging terms that follow `heldGestures` in the Undo / Redo guard: a bare press holds nothing. */
export const EXPECTED_HISTORY_REGION_TERMS = [
  "selectionMarqueeRef.current?.dragging",
  "selectionLassoRef.current?.dragging"
] as const;

/**
 * `heldElsewhere` in the lost-capture effect after `...snapshotDragRefs` is expanded. It is written out
 * independently of the Undo / Redo list above and the two are compared in the same order.
 */
export const EXPECTED_LOST_CAPTURE_HELD_GESTURES = [
  "nativePlacementDragRef",
  "nativeBondEditDragRef",
  "nativePartDragRef",
  "objectDragRef",
  "graphicCornerRadiusDragRef",
  "graphicPathEditDragRef",
  "graphicMarkerDragRef",
  "graphicGradientDragRef",
  "freehandArtDragRef",
  "mechanismHandleDragRef",
  "objectRotateDragRef",
  "projectedPlaneTiltDragRef",
  "objectResizeDragRef",
  "groupTransformDragRef",
  "textResizeRef",
  "nativeBondDragRef",
  "tapeMeasureDragRef",
  "mechanismArrowDragRef",
  "bezierArtNodeDragRef",
  "spin3dTugDragRef"
] as const;

/**
 * What lets a lost capture proceed: another pointer's held gesture, another pointer's Spin rotation,
 * and another pointer's queued Spin press each stop it only while that other pointer still holds its
 * capture. Lost capture must not inherit the Undo / Redo predicate.
 */
export const EXPECTED_LOST_CAPTURE_CONDITIONS = {
  heldElsewhereConjuncts: [
    "ref.current",
    "ref.current.pointerId !== pointerId",
    "stillCaptured(ref.current.pointerId)"
  ],
  spinRotation:
    "spin3dStateRef.current?.dragging && rotatePointerId !== undefined && rotatePointerId !== pointerId && stillCaptured(rotatePointerId)",
  queuedSpinPress:
    "lastQueuedPress && !lastQueuedPress.up && lastQueuedPress.down.pointerId !== pointerId && stillCaptured(lastQueuedPress.down.pointerId)"
} as const;
