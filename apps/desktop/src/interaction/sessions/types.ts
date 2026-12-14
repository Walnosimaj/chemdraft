/**
 * Contracts for the interaction-session registry: one description of every gesture slot the main
 * window holds, so the hand-written membership lists (snapshot drags, tab rollback, write blocking,
 * hover, history navigation, flush and quit baselines) can be derived instead of repeated.
 *
 * Pure types only. Nothing here holds a live slot, a tab id, or a pointer owner: each registry is
 * built from one window's slots and binding (rules B and 2 of the 1.2.5 plan).
 */
import type { ChemDraftDocument } from "@chemdraft/chem-core";

import type { InteractionState } from "../machine";

/** Every gesture family the main window holds a slot for. Closed: a new family is added here first. */
export type SessionFamilyId =
  | "bond-draw"
  | "placement"
  | "bond-edit"
  | "part-drag"
  | "object-drag"
  | "corner-radius"
  | "path-edit"
  | "marker"
  | "gradient"
  | "freehand"
  | "tape-measure"
  | "mechanism-arrow"
  | "mechanism-handle"
  | "bezier-node"
  | "rotate"
  | "tilt"
  | "resize"
  | "group-transform"
  | "text-resize"
  | "marquee"
  | "lasso"
  | "path-art"
  | "rotation-entry"
  | "resize-entry"
  | "art-style-preview"
  | "inspector-preview"
  | "style-override-prompt"
  | "spin-tug";

/** The fields of a slot value the registry reads. Every other field belongs to the gesture. */
export interface SessionSlotValue {
  pointerId?: number;
  startDocument?: ChemDraftDocument;
  dragging?: boolean;
  /**
   * Whether the gesture's preview is in the document now. Left out, a slot with a `dragging` field previews
   * once it drags (a press below its threshold shows nothing), and one without previews while active.
   */
  previewing?: boolean;
  /** The object the gesture works on, for the families whose gesture names one. */
  objectId?: string;
}

/** A gesture slot: the original ref object, read at call time and never wrapped or copied. */
export interface SessionSlot {
  current: SessionSlotValue | null | undefined;
}

/** An interaction machine ref a tab cleanup or a disarm resets. */
export interface SessionMachine {
  current: InteractionState;
}

export interface PointerSessionSlotValue extends SessionSlotValue {
  pointerId: number;
}

/** A slot whose active value always carries the pointer that holds the gesture. */
export interface PointerSessionSlot {
  current: PointerSessionSlotValue | null | undefined;
}

export interface SnapshotSessionSlotValue extends PointerSessionSlotValue {
  startDocument: ChemDraftDocument;
}

/** A pointer drag that previews from `startDocument` and records on release. Idle is `null`. */
export interface SnapshotSessionSlot {
  current: SnapshotSessionSlotValue | null;
}

/** The families whose slots are snapshot drags (`snapshotDragRefs`). */
export type SnapshotSessionFamilyId =
  | "placement"
  | "bond-edit"
  | "part-drag"
  | "object-drag"
  | "corner-radius"
  | "path-edit"
  | "marker"
  | "gradient"
  | "freehand"
  | "mechanism-handle"
  | "rotate"
  | "tilt"
  | "resize"
  | "group-transform"
  | "text-resize";

/** The families whose active slot value always carries a `pointerId`. */
export type PointerSessionFamilyId =
  | SnapshotSessionFamilyId
  | "bond-draw"
  | "tape-measure"
  | "mechanism-arrow"
  | "bezier-node"
  | "marquee"
  | "lasso"
  | "spin-tug";

/**
 * What a family takes part in. Membership lives here; the order of each ordered list lives only in
 * the precedence tables of families.ts.
 */
export interface SessionTraits {
  /** Listed in `snapshotDragRefs`. */
  readonly snapshotDrag: boolean;
  /** Rolled back to its start document when the showing tab changes. */
  readonly rollbackOnTabSwitch: boolean;
  /** Released and cleared by the tab cleanup's pointer-session loop. */
  readonly pointer: boolean;
  /** Tested by the foreign-write predicate. */
  readonly blocksForeignWrites: boolean;
  /** Stops a hover re-hit while active. */
  readonly holdsHover: boolean;
  /** While active on an object, that object keeps its hover when the pointer leaves it. */
  readonly keepsObjectHover: boolean;
  /** Held by the Undo / Redo guard and by the lost-capture guard while active. */
  readonly blocksHistoryNavigation: boolean;
  /** Held by the Undo / Redo guard only while its value is dragging (a region press holds nothing). */
  readonly historyNavigationWhenDragging: boolean;
  /** Its machine is reset by the tab cleanup. */
  readonly resetMachineOnTabCleanup: boolean;
  /** Its machine is reset by a foreign-write disarm. */
  readonly resetMachineOnDisarm: boolean;
  /** A session flush writes its start document while it is dragging. */
  readonly flushStartWhilePreviewing: boolean;
  /** Quit compares unsaved changes against its start document while it is active. */
  readonly quitUnsavedBaseline: boolean;
  /** The value the slot holds while idle. */
  readonly idle: "null" | "undefined";
  /** Where the live preview is drawn while the gesture runs. */
  readonly preview: "document" | "css" | "page" | "state" | "dom" | "none";
}

/** Why a session ended. */
export type SessionEndReason =
  | "commit"
  | "pointer-cancel"
  | "escape"
  | "tab-switch"
  | "foreign-write"
  | "tool-change"
  | "unmount";

/** One family as a registry sees it: its traits, its original slot, and its machine if it has one. */
export interface SessionFamily {
  readonly id: SessionFamilyId;
  readonly traits: SessionTraits;
  readonly slot: SessionSlot;
  readonly machine?: SessionMachine;
}

/**
 * A parameter contract, not stored gesture state. The main window passes the showing tab's id and
 * the owner `captureGesturePointer` recorded when the gesture took its pointer capture. No second
 * window and no new owner behavior come with it.
 */
export interface InteractionSessionBinding {
  documentKey: () => string;
  ownerAtGestureStart: (pointerId: number) => Element | null | undefined;
}
