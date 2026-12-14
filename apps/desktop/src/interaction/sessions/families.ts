/**
 * Pure, immutable data describing every gesture family the main window holds a slot for.
 *
 * Membership lives in SESSION_FAMILY_TRAITS. Order lives only in the named tables below: the
 * canonical SESSION_FAMILY_ORDER and five precedence tables. No table is filtered or spread from
 * another, so each can be read against interactionSessionLists.expected.ts on its own. Nothing here
 * holds a live slot, a tab id, or a pointer owner.
 */
import type {
  PointerSessionFamilyId,
  SessionFamilyId,
  SessionTraits,
  SnapshotSessionFamilyId
} from "./types";

/** Every family, in the canonical order the registry builds its families in. */
export const SESSION_FAMILY_ORDER: readonly SessionFamilyId[] = Object.freeze([
  "bond-draw",
  "placement",
  "bond-edit",
  "part-drag",
  "object-drag",
  "corner-radius",
  "path-edit",
  "marker",
  "gradient",
  "freehand",
  "tape-measure",
  "mechanism-arrow",
  "mechanism-handle",
  "bezier-node",
  "rotate",
  "tilt",
  "resize",
  "group-transform",
  "text-resize",
  "marquee",
  "lasso",
  "path-art",
  "rotation-entry",
  "resize-entry",
  "art-style-preview",
  "inspector-preview",
  "style-override-prompt",
  "spin-tug"
]);

/** The main window ref that holds each family's slot. */
export const SESSION_FAMILY_REFS: Readonly<Record<SessionFamilyId, string>> = Object.freeze({
  "bond-draw": "nativeBondDragRef",
  "placement": "nativePlacementDragRef",
  "bond-edit": "nativeBondEditDragRef",
  "part-drag": "nativePartDragRef",
  "object-drag": "objectDragRef",
  "corner-radius": "graphicCornerRadiusDragRef",
  "path-edit": "graphicPathEditDragRef",
  "marker": "graphicMarkerDragRef",
  "gradient": "graphicGradientDragRef",
  "freehand": "freehandArtDragRef",
  "tape-measure": "tapeMeasureDragRef",
  "mechanism-arrow": "mechanismArrowDragRef",
  "mechanism-handle": "mechanismHandleDragRef",
  "bezier-node": "bezierArtNodeDragRef",
  "rotate": "objectRotateDragRef",
  "tilt": "projectedPlaneTiltDragRef",
  "resize": "objectResizeDragRef",
  "group-transform": "groupTransformDragRef",
  "text-resize": "textResizeRef",
  "marquee": "selectionMarqueeRef",
  "lasso": "selectionLassoRef",
  "path-art": "pathArtDrawRef",
  "rotation-entry": "rotationInputRef",
  "resize-entry": "objectResizeInputRef",
  "art-style-preview": "artStylePreviewRef",
  "inspector-preview": "moleculeInspectorPreviewRef",
  "style-override-prompt": "moleculeStyleOverridePromptRef",
  "spin-tug": "spin3dTugDragRef"
});

/** The interaction machine ref each family resets. Object and part drags share one machine. */
export const SESSION_FAMILY_MACHINE_REFS: Readonly<Partial<Record<SessionFamilyId, string>>> = Object.freeze({
  "marquee": "marqueeMachineRef",
  "lasso": "lassoMachineRef",
  "placement": "placementMachineRef",
  "rotate": "objectRotateMachineRef",
  "tilt": "projectedPlaneTiltMachineRef",
  "object-drag": "objectDragMachineRef",
  "part-drag": "objectDragMachineRef",
  "group-transform": "groupTransformMachineRef"
});

// ── Precedence tables ──────────────────────────────────────────────────────────────────────────────

/** The `??` chain that picks the one preview a tab switch rolls back: typed and hover previews first. */
export const TAB_ROLLBACK_ORDER: readonly SessionFamilyId[] = Object.freeze([
  "rotation-entry",
  "resize-entry",
  "art-style-preview",
  "inspector-preview",
  "placement",
  "bond-edit",
  "part-drag",
  "object-drag",
  "corner-radius",
  "path-edit",
  "marker",
  "gradient",
  "freehand",
  "mechanism-handle",
  "rotate",
  "tilt",
  "resize",
  "group-transform",
  "text-resize"
]);

/**
 * The 24 slots the foreign-write predicate tests, in source order. The page-fit term
 * (`pageFitPendingRef.current > 0`) is not a family: it stays a call-site term directly after
 * bond-draw.
 */
export const FOREIGN_WRITE_ORDER: readonly SessionFamilyId[] = Object.freeze([
  "bond-draw",
  "placement",
  "bond-edit",
  "part-drag",
  "object-drag",
  "corner-radius",
  "path-edit",
  "marker",
  "gradient",
  "freehand",
  "mechanism-arrow",
  "mechanism-handle",
  "path-art",
  "bezier-node",
  "rotate",
  "tilt",
  "resize",
  "group-transform",
  "text-resize",
  "art-style-preview",
  "inspector-preview",
  "rotation-entry",
  "resize-entry",
  "style-override-prompt"
]);

/**
 * The held gestures of the Undo / Redo guard and of the lost-capture guard: the snapshot drags,
 * then five more. Membership only. The Undo / Redo guard adds its two region terms (a marquee or a
 * lasso that is dragging); the lost-capture guard keeps its different-pointer and `stillCaptured`
 * conjuncts and its separate captured Spin rotation and queued Spin press conditions.
 */
export const HISTORY_NAVIGATION_ORDER: readonly SessionFamilyId[] = Object.freeze([
  "placement",
  "bond-edit",
  "part-drag",
  "object-drag",
  "corner-radius",
  "path-edit",
  "marker",
  "gradient",
  "freehand",
  "mechanism-handle",
  "rotate",
  "tilt",
  "resize",
  "group-transform",
  "text-resize",
  "bond-draw",
  "tape-measure",
  "mechanism-arrow",
  "bezier-node",
  "spin-tug"
]);

/**
 * The `??` chain whose gesture Save, the session flush, autosave, export and quit write from its start
 * document (the drawing from before the gesture began) instead of the live preview it installed in the
 * document (F-save-during-preview): every family that previews into the document from a start
 * document. Typed and hover previews first, as in the tab rollback; then resize before part-drag, so an
 * active resize that has not crossed its threshold still hides a part (the caller's `notPreviewing`
 * names those two below their threshold, where the live document is the truth).
 */
export const FLUSH_BASE_ORDER: readonly SessionFamilyId[] = Object.freeze([
  "rotation-entry",
  "resize-entry",
  "art-style-preview",
  "inspector-preview",
  "resize",
  "part-drag",
  "placement",
  "bond-edit",
  "corner-radius",
  "path-edit",
  "marker",
  "gradient",
  "mechanism-handle",
  "rotate",
  "tilt",
  "group-transform",
  "text-resize"
]);

/**
 * The slots whose start document quit compares unsaved changes against, the same families in the same
 * order as the flush selection: a preview the flush does not write is not unsaved work. This is quit's
 * unsaved-comparison baseline only; the document quit writes comes from the flush selection above.
 */
export const QUIT_UNSAVED_BASELINE_ORDER: readonly SessionFamilyId[] = Object.freeze([
  "rotation-entry",
  "resize-entry",
  "art-style-preview",
  "inspector-preview",
  "resize",
  "part-drag",
  "placement",
  "bond-edit",
  "corner-radius",
  "path-edit",
  "marker",
  "gradient",
  "mechanism-handle",
  "rotate",
  "tilt",
  "group-transform",
  "text-resize"
]);

// ── Traits ─────────────────────────────────────────────────────────────────────────────────────────

/**
 * Ties the three traits the registry narrows types by to the type unions, at compile time: a family
 * outside SnapshotSessionFamilyId cannot be marked a snapshot drag, and a family outside
 * PointerSessionFamilyId cannot be a pointer session or a history-navigation blocker.
 */
type TraitsForFamily<K extends SessionFamilyId> = SessionTraits & {
  readonly snapshotDrag: K extends SnapshotSessionFamilyId ? boolean : false;
  readonly pointer: K extends PointerSessionFamilyId ? boolean : false;
  readonly blocksHistoryNavigation: K extends PointerSessionFamilyId ? boolean : false;
};

function freezeTraitRecords<T extends Record<SessionFamilyId, SessionTraits>>(table: T): Readonly<T> {
  for (const traits of Object.values(table)) Object.freeze(traits);
  return Object.freeze(table);
}

/**
 * Every field for every family; nothing is defaulted.
 *
 * Known gaps, kept as they are and pinned by interactionSessionLists.expected.ts:
 * - path-art is not a snapshot drag (polyline-finish-restores-undone-object defect, pinned). A path
 *   draw has no pointerId, so a disarm could not release it; the tab cleanup clears it directly.
 * - Save, session flush, autosave and quit write the start document of every family that previews into
 *   the document from one (flushStartWhilePreviewing, F-save-during-preview), and quit compares unsaved
 *   changes against the same start documents (quitUnsavedBaseline). Object drags (an overlay preview)
 *   and freehand (a DOM preview) install no document preview and stay out.
 * - The modifier hint, Escape, pointer cancel, mechanism-handle, and dispatch chains are not
 *   flattened into traits; they stay hand-written at their call sites. There is no modifier-hint trait.
 * - The Undo / Redo guard keeps its region terms (historyNavigationWhenDragging), the lost-capture
 *   guard keeps its capture and Spin conditions, and page-fit stays outside the registry.
 * - The hover re-hit guards keep the two editors and the disarmed-pointer set as call-site terms.
 *
 * Preview values are where the live preview is drawn. The object, rotate, and tilt previews depend on
 * the target, so their value names the usual case only.
 */
export const SESSION_FAMILY_TRAITS: Readonly<Record<SessionFamilyId, SessionTraits>> = freezeTraitRecords({
  "bond-draw": {
    snapshotDrag: false, rollbackOnTabSwitch: false, pointer: true,
    blocksForeignWrites: true, holdsHover: true,
    blocksHistoryNavigation: true, historyNavigationWhenDragging: false,
    resetMachineOnTabCleanup: false, resetMachineOnDisarm: false,
    flushStartWhilePreviewing: false, quitUnsavedBaseline: false,
    keepsObjectHover: true,
    idle: "null", preview: "state"
  },
  "placement": {
    snapshotDrag: true, rollbackOnTabSwitch: true, pointer: true,
    blocksForeignWrites: true, holdsHover: true,
    blocksHistoryNavigation: true, historyNavigationWhenDragging: false,
    resetMachineOnTabCleanup: true, resetMachineOnDisarm: false,
    flushStartWhilePreviewing: true, quitUnsavedBaseline: true,
    keepsObjectHover: false,
    idle: "null", preview: "document"
  },
  "bond-edit": {
    snapshotDrag: true, rollbackOnTabSwitch: true, pointer: true,
    blocksForeignWrites: true, holdsHover: true,
    blocksHistoryNavigation: true, historyNavigationWhenDragging: false,
    resetMachineOnTabCleanup: false, resetMachineOnDisarm: false,
    flushStartWhilePreviewing: true, quitUnsavedBaseline: true,
    keepsObjectHover: true,
    idle: "null", preview: "document"
  },
  // part-drag: a dragging part writes its start document on a session flush (F-save-during-preview);
  // below the threshold the caller's notPreviewing keeps the live document, where an edit may be made.
  "part-drag": {
    snapshotDrag: true, rollbackOnTabSwitch: true, pointer: true,
    blocksForeignWrites: true, holdsHover: true,
    blocksHistoryNavigation: true, historyNavigationWhenDragging: false,
    resetMachineOnTabCleanup: true, resetMachineOnDisarm: true,
    flushStartWhilePreviewing: true, quitUnsavedBaseline: true,
    keepsObjectHover: true,
    idle: "null", preview: "document"
  },
  // object-drag: attached condition labels use page and retained moves use an overlay; css is not proof of an installed document preview.
  "object-drag": {
    snapshotDrag: true, rollbackOnTabSwitch: true, pointer: true,
    blocksForeignWrites: true, holdsHover: true,
    blocksHistoryNavigation: true, historyNavigationWhenDragging: false,
    resetMachineOnTabCleanup: true, resetMachineOnDisarm: true,
    flushStartWhilePreviewing: false, quitUnsavedBaseline: false,
    keepsObjectHover: true,
    idle: "null", preview: "css"
  },
  "corner-radius": {
    snapshotDrag: true, rollbackOnTabSwitch: true, pointer: true,
    blocksForeignWrites: true, holdsHover: true,
    blocksHistoryNavigation: true, historyNavigationWhenDragging: false,
    resetMachineOnTabCleanup: false, resetMachineOnDisarm: false,
    flushStartWhilePreviewing: true, quitUnsavedBaseline: true,
    keepsObjectHover: true,
    idle: "null", preview: "document"
  },
  "path-edit": {
    snapshotDrag: true, rollbackOnTabSwitch: true, pointer: true,
    blocksForeignWrites: true, holdsHover: true,
    blocksHistoryNavigation: true, historyNavigationWhenDragging: false,
    resetMachineOnTabCleanup: false, resetMachineOnDisarm: false,
    flushStartWhilePreviewing: true, quitUnsavedBaseline: true,
    keepsObjectHover: true,
    idle: "null", preview: "document"
  },
  "marker": {
    snapshotDrag: true, rollbackOnTabSwitch: true, pointer: true,
    blocksForeignWrites: true, holdsHover: true,
    blocksHistoryNavigation: true, historyNavigationWhenDragging: false,
    resetMachineOnTabCleanup: false, resetMachineOnDisarm: false,
    flushStartWhilePreviewing: true, quitUnsavedBaseline: true,
    keepsObjectHover: true,
    idle: "null", preview: "document"
  },
  "gradient": {
    snapshotDrag: true, rollbackOnTabSwitch: true, pointer: true,
    blocksForeignWrites: true, holdsHover: true,
    blocksHistoryNavigation: true, historyNavigationWhenDragging: false,
    resetMachineOnTabCleanup: false, resetMachineOnDisarm: false,
    flushStartWhilePreviewing: true, quitUnsavedBaseline: true,
    keepsObjectHover: true,
    idle: "null", preview: "document"
  },
  "freehand": {
    snapshotDrag: true, rollbackOnTabSwitch: true, pointer: true,
    blocksForeignWrites: true, holdsHover: true,
    blocksHistoryNavigation: true, historyNavigationWhenDragging: false,
    resetMachineOnTabCleanup: false, resetMachineOnDisarm: false,
    flushStartWhilePreviewing: false, quitUnsavedBaseline: false,
    keepsObjectHover: false,
    idle: "null", preview: "dom"
  },
  "tape-measure": {
    snapshotDrag: false, rollbackOnTabSwitch: false, pointer: true,
    blocksForeignWrites: false, holdsHover: true,
    blocksHistoryNavigation: true, historyNavigationWhenDragging: false,
    resetMachineOnTabCleanup: false, resetMachineOnDisarm: false,
    flushStartWhilePreviewing: false, quitUnsavedBaseline: false,
    keepsObjectHover: false,
    idle: "null", preview: "state"
  },
  "mechanism-arrow": {
    snapshotDrag: false, rollbackOnTabSwitch: false, pointer: true,
    blocksForeignWrites: true, holdsHover: true,
    blocksHistoryNavigation: true, historyNavigationWhenDragging: false,
    resetMachineOnTabCleanup: false, resetMachineOnDisarm: false,
    flushStartWhilePreviewing: false, quitUnsavedBaseline: false,
    keepsObjectHover: false,
    idle: "null", preview: "state"
  },
  "mechanism-handle": {
    snapshotDrag: true, rollbackOnTabSwitch: true, pointer: true,
    blocksForeignWrites: true, holdsHover: true,
    blocksHistoryNavigation: true, historyNavigationWhenDragging: false,
    resetMachineOnTabCleanup: false, resetMachineOnDisarm: false,
    flushStartWhilePreviewing: true, quitUnsavedBaseline: true,
    keepsObjectHover: false,
    idle: "null", preview: "document"
  },
  "bezier-node": {
    snapshotDrag: false, rollbackOnTabSwitch: false, pointer: true,
    blocksForeignWrites: true, holdsHover: true,
    blocksHistoryNavigation: true, historyNavigationWhenDragging: false,
    resetMachineOnTabCleanup: false, resetMachineOnDisarm: false,
    flushStartWhilePreviewing: false, quitUnsavedBaseline: false,
    keepsObjectHover: false,
    idle: "null", preview: "state"
  },
  // rotate: the preview depends on the target; document is the usual case.
  "rotate": {
    snapshotDrag: true, rollbackOnTabSwitch: true, pointer: true,
    blocksForeignWrites: true, holdsHover: true,
    blocksHistoryNavigation: true, historyNavigationWhenDragging: false,
    resetMachineOnTabCleanup: true, resetMachineOnDisarm: true,
    flushStartWhilePreviewing: true, quitUnsavedBaseline: true,
    keepsObjectHover: true,
    idle: "null", preview: "document"
  },
  // tilt: spin3dModel uses page instead of document; this value is not proof of an installed document preview.
  "tilt": {
    snapshotDrag: true, rollbackOnTabSwitch: true, pointer: true,
    blocksForeignWrites: true, holdsHover: true,
    blocksHistoryNavigation: true, historyNavigationWhenDragging: false,
    resetMachineOnTabCleanup: true, resetMachineOnDisarm: true,
    flushStartWhilePreviewing: true, quitUnsavedBaseline: true,
    keepsObjectHover: false,
    idle: "null", preview: "document"
  },
  "resize": {
    snapshotDrag: true, rollbackOnTabSwitch: true, pointer: true,
    blocksForeignWrites: true, holdsHover: true,
    blocksHistoryNavigation: true, historyNavigationWhenDragging: false,
    resetMachineOnTabCleanup: false, resetMachineOnDisarm: false,
    flushStartWhilePreviewing: true, quitUnsavedBaseline: true,
    keepsObjectHover: true,
    idle: "null", preview: "document"
  },
  "group-transform": {
    snapshotDrag: true, rollbackOnTabSwitch: true, pointer: true,
    blocksForeignWrites: true, holdsHover: true,
    blocksHistoryNavigation: true, historyNavigationWhenDragging: false,
    resetMachineOnTabCleanup: true, resetMachineOnDisarm: true,
    flushStartWhilePreviewing: true, quitUnsavedBaseline: true,
    keepsObjectHover: false,
    idle: "null", preview: "document"
  },
  "text-resize": {
    snapshotDrag: true, rollbackOnTabSwitch: true, pointer: true,
    blocksForeignWrites: true, holdsHover: true,
    blocksHistoryNavigation: true, historyNavigationWhenDragging: false,
    resetMachineOnTabCleanup: false, resetMachineOnDisarm: false,
    flushStartWhilePreviewing: true, quitUnsavedBaseline: true,
    keepsObjectHover: false,
    idle: "null", preview: "document"
  },
  // marquee: a bare press holds nothing; only a dragging marquee blocks Undo / Redo.
  "marquee": {
    snapshotDrag: false, rollbackOnTabSwitch: false, pointer: true,
    blocksForeignWrites: false, holdsHover: true,
    blocksHistoryNavigation: false, historyNavigationWhenDragging: true,
    resetMachineOnTabCleanup: true, resetMachineOnDisarm: false,
    flushStartWhilePreviewing: false, quitUnsavedBaseline: false,
    keepsObjectHover: false,
    idle: "null", preview: "state"
  },
  // lasso: a bare press holds nothing; only a dragging lasso blocks Undo / Redo.
  "lasso": {
    snapshotDrag: false, rollbackOnTabSwitch: false, pointer: true,
    blocksForeignWrites: false, holdsHover: true,
    blocksHistoryNavigation: false, historyNavigationWhenDragging: true,
    resetMachineOnTabCleanup: true, resetMachineOnDisarm: false,
    flushStartWhilePreviewing: false, quitUnsavedBaseline: false,
    keepsObjectHover: false,
    idle: "null", preview: "state"
  },
  // path-art: snapshotDrag false, polyline-finish-restores-undone-object defect, pinned
  // (F-path-draw-after-undo). It has no pointerId, so it is not a pointer session either.
  "path-art": {
    snapshotDrag: false, rollbackOnTabSwitch: false, pointer: false,
    blocksForeignWrites: true, holdsHover: true,
    blocksHistoryNavigation: false, historyNavigationWhenDragging: false,
    resetMachineOnTabCleanup: false, resetMachineOnDisarm: false,
    flushStartWhilePreviewing: false, quitUnsavedBaseline: false,
    keepsObjectHover: false,
    idle: "null", preview: "state"
  },
  "rotation-entry": {
    snapshotDrag: false, rollbackOnTabSwitch: true, pointer: false,
    blocksForeignWrites: true, holdsHover: true,
    blocksHistoryNavigation: false, historyNavigationWhenDragging: false,
    resetMachineOnTabCleanup: false, resetMachineOnDisarm: false,
    flushStartWhilePreviewing: true, quitUnsavedBaseline: true,
    keepsObjectHover: false,
    idle: "undefined", preview: "document"
  },
  "resize-entry": {
    snapshotDrag: false, rollbackOnTabSwitch: true, pointer: false,
    blocksForeignWrites: true, holdsHover: true,
    blocksHistoryNavigation: false, historyNavigationWhenDragging: false,
    resetMachineOnTabCleanup: false, resetMachineOnDisarm: false,
    flushStartWhilePreviewing: true, quitUnsavedBaseline: true,
    keepsObjectHover: false,
    idle: "undefined", preview: "document"
  },
  "art-style-preview": {
    snapshotDrag: false, rollbackOnTabSwitch: true, pointer: false,
    blocksForeignWrites: true, holdsHover: true,
    blocksHistoryNavigation: false, historyNavigationWhenDragging: false,
    resetMachineOnTabCleanup: false, resetMachineOnDisarm: false,
    flushStartWhilePreviewing: true, quitUnsavedBaseline: true,
    keepsObjectHover: false,
    idle: "null", preview: "document"
  },
  "inspector-preview": {
    snapshotDrag: false, rollbackOnTabSwitch: true, pointer: false,
    blocksForeignWrites: true, holdsHover: true,
    blocksHistoryNavigation: false, historyNavigationWhenDragging: false,
    resetMachineOnTabCleanup: false, resetMachineOnDisarm: false,
    flushStartWhilePreviewing: true, quitUnsavedBaseline: true,
    keepsObjectHover: false,
    idle: "null", preview: "document"
  },
  "style-override-prompt": {
    snapshotDrag: false, rollbackOnTabSwitch: false, pointer: false,
    blocksForeignWrites: true, holdsHover: true,
    blocksHistoryNavigation: false, historyNavigationWhenDragging: false,
    resetMachineOnTabCleanup: false, resetMachineOnDisarm: false,
    flushStartWhilePreviewing: false, quitUnsavedBaseline: false,
    keepsObjectHover: false,
    idle: "undefined", preview: "none"
  },
  // spin-tug: state, because it drives the rendered Spin overlay.
  "spin-tug": {
    snapshotDrag: false, rollbackOnTabSwitch: false, pointer: false,
    blocksForeignWrites: false, holdsHover: true,
    blocksHistoryNavigation: true, historyNavigationWhenDragging: false,
    resetMachineOnTabCleanup: false, resetMachineOnDisarm: false,
    flushStartWhilePreviewing: false, quitUnsavedBaseline: false,
    keepsObjectHover: false,
    idle: "undefined", preview: "state"
  }
} satisfies { readonly [K in SessionFamilyId]: TraitsForFamily<K> });
