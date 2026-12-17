/**
 * The interaction-session registry: one window's gesture slots, described once by the trait table and
 * the precedence tables of families.ts, and the session lists the main window writes by hand derived
 * from them.
 *
 * Pure and unwired. No React, no engine, no platform, and no module-level state: every registry holds
 * only the slots, machines, and binding it was created with, and reads each slot's `current` at call
 * time. Every returned list is built once per registry and holds the original slot and machine
 * objects, so a caller may keep it (and a hook may depend on it) without it changing identity.
 */
import type { ChemDraftDocument } from "@chemdraft/chem-core";

import {
  FLUSH_BASE_ORDER,
  FOREIGN_WRITE_ORDER,
  HISTORY_NAVIGATION_ORDER,
  QUIT_UNSAVED_BASELINE_ORDER,
  SESSION_FAMILY_ORDER,
  SESSION_FAMILY_TRAITS,
  TAB_ROLLBACK_ORDER
} from "./families";
import { createPreviewRegistry, type PreviewRegistry } from "./previewRegistry";
import type {
  InteractionSessionBinding,
  PointerSessionFamilyId,
  PointerSessionSlot,
  SessionFamily,
  SessionFamilyId,
  SessionMachine,
  SessionSlot,
  SessionSlotValue,
  SessionTraits,
  SnapshotSessionFamilyId,
  SnapshotSessionSlot
} from "./types";

export interface InteractionSessionRegistry {
  /** Every family, in SESSION_FAMILY_ORDER. */
  families(): readonly SessionFamily[];
  /** The families whose slot is active now. A new array on every call. */
  active(): readonly SessionFamily[];
  /** `snapshotDragRefs`. */
  snapshotDrags(): readonly SnapshotSessionSlot[];
  /** The tab cleanup's rollback `??` chain, in TAB_ROLLBACK_ORDER. */
  rollbackSlots(): readonly SessionSlot[];
  /** The start document of the first active slot of the rollback chain. */
  firstRollbackDocument(): ChemDraftDocument | undefined;
  /** The tab cleanup's pointer sessions. */
  pointerSlots(): readonly PointerSessionSlot[];
  /** The machines a tab cleanup or a foreign-write disarm resets, each machine once. */
  machines(scope: "tab-cleanup" | "disarm"): readonly SessionMachine[];
  /** The 24 slots of the foreign-write predicate, in FOREIGN_WRITE_ORDER. Page-fit is not one. */
  foreignWriteBlockingSlots(): readonly SessionSlot[];
  /** Those of the 24 whose idle value is `undefined`. */
  foreignWriteBlockingIdleUndefinedSlots(): readonly SessionSlot[];
  /** Whether any of the 24 is active. The caller keeps the page-fit term directly after bond-draw. */
  blocksForeignWrites(): boolean;
  /** The slots that stop a hover re-hit without blocking a foreign write. */
  hoverOnlySlots(): readonly SessionSlot[];
  /** Whether any family holds hover. The caller keeps the two editors and the disarmed-pointer set. */
  holdsHover(): boolean;
  /** Whether an active gesture of a `keepsObjectHover` family works on this object. */
  keepsObjectHover(objectId: string): boolean;
  /** The held gestures of the Undo / Redo guard and of the lost-capture guard. Membership only. */
  historyNavigationSlots(): readonly PointerSessionSlot[];
  /**
   * The Undo / Redo guard: a held gesture, or a marquee or lasso that is dragging. Not lost capture.
   * `notHeld`, when given, names active held-gesture slots that do not count (decision 2 passes the
   * object presses that have not crossed the drag threshold); the Undo / Redo guard passes nothing.
   */
  undoRedoIsBlockedBySession(notHeld?: (slot: PointerSessionSlot) => boolean): boolean;
  /** The slots that register a preview with `previews()`, in FLUSH_BASE_ORDER (the order a sync reads them in). */
  flushBaseSlots(): readonly SessionSlot[];
  /**
   * The window's one preview registry. Every flush slot is a source: it registers when its preview first
   * changes the document (`slotPreviewBase`), with its start document, and unregisters when it ends.
   */
  previews(): PreviewRegistry;
  /**
   * The flush base: the document before the earliest active preview (`previews().flushBase()`), or
   * `undefined` when none is active and the live document is the truth. Save, Save As, the session flush,
   * autosave, quit, export and Copy As write or copy only this.
   */
  flushBaseDocument(): ChemDraftDocument | undefined;
  /** The slots quit's unsaved-comparison baseline reads, in QUIT_UNSAVED_BASELINE_ORDER (membership only). */
  quitUnsavedBaselineSlots(): readonly SessionSlot[];
  /** Quit's unsaved-comparison baseline: the flush base, by the same rule. */
  quitUnsavedBaselineDocument(): ChemDraftDocument | undefined;
}

/** The boolean traits, by name. */
type SessionTraitFlag = {
  [K in keyof SessionTraits]: SessionTraits[K] extends boolean ? K : never
}[keyof SessionTraits];

/** A slot is active while its value is neither `null` nor `undefined`; both idle values count. */
function isActive(slot: SessionSlot): boolean {
  return slot.current != null;
}

function hasTrait(flag: SessionTraitFlag): (id: SessionFamilyId) => boolean {
  return id => SESSION_FAMILY_TRAITS[id][flag];
}

// The three narrowing guards below are sound because families.ts checks, at compile time, that these
// traits are true only for ids inside the matching type union.

function isSnapshotFamily(id: SessionFamilyId): id is SnapshotSessionFamilyId {
  return SESSION_FAMILY_TRAITS[id].snapshotDrag;
}

function isPointerFamily(id: SessionFamilyId): id is PointerSessionFamilyId {
  return SESSION_FAMILY_TRAITS[id].pointer;
}

function blocksHistoryNavigation(id: SessionFamilyId): id is PointerSessionFamilyId {
  return SESSION_FAMILY_TRAITS[id].blocksHistoryNavigation;
}

function frozen<T>(items: T[]): readonly T[] {
  return Object.freeze(items);
}

/** The value of the first active slot, read once per slot. */
function firstActiveValue(slots: readonly SessionSlot[]): SessionSlotValue | undefined {
  for (const slot of slots) {
    const value = slot.current;
    if (value != null) return value;
  }
  return undefined;
}

/**
 * Whether a slot's gesture has put its preview in the document: an explicit `previewing`, else a drag that
 * has crossed its threshold, else (a slot with neither field: typed entries, hover previews) being active.
 * A press below its threshold previews nothing, so it never registers and never hides another preview.
 */
export function slotIsPreviewing(value: SessionSlotValue): boolean {
  if (value.previewing === true || value.dragging === true) return true;
  return value.previewing === undefined && value.dragging === undefined;
}

/** The start document a previewing slot registers with, or `undefined` while it is idle or not previewing. */
export function slotPreviewBase(slot: SessionSlot): ChemDraftDocument | undefined {
  const value = slot.current;
  return value?.startDocument != null && slotIsPreviewing(value) ? value.startDocument : undefined;
}

/**
 * Builds one window's registry. The intersecting records carry the pointer-id and start-document
 * promises of the typed slots, so the lists return the original refs with those types and no wrapper.
 * `binding` is the window's tab-id and capture-owner contract for the wiring stage; no list reads it
 * and it is never stored outside this registry.
 */
export function createInteractionSessionRegistry(
  slots: Readonly<Record<SessionFamilyId, SessionSlot>> &
    Readonly<Record<PointerSessionFamilyId, PointerSessionSlot>> &
    Readonly<Record<SnapshotSessionFamilyId, SnapshotSessionSlot>>,
  machines?: Partial<Record<SessionFamilyId, SessionMachine>>,
  binding?: InteractionSessionBinding
): InteractionSessionRegistry {
  const slotsById: Readonly<Record<SessionFamilyId, SessionSlot>> = slots;
  const pointerSlotsById: Readonly<Record<PointerSessionFamilyId, PointerSessionSlot>> = slots;
  const snapshotSlotsById: Readonly<Record<SnapshotSessionFamilyId, SnapshotSessionSlot>> = slots;

  const slotsOf = (ids: readonly SessionFamilyId[]): readonly SessionSlot[] =>
    frozen(ids.map(id => slotsById[id]));
  const ordered = (order: readonly SessionFamilyId[], flag: SessionTraitFlag): readonly SessionSlot[] =>
    slotsOf(order.filter(hasTrait(flag)));

  const familyList: readonly SessionFamily[] = frozen(SESSION_FAMILY_ORDER.map(id => {
    const machine = machines?.[id];
    const family: SessionFamily = machine
      ? { id, traits: SESSION_FAMILY_TRAITS[id], slot: slotsById[id], machine }
      : { id, traits: SESSION_FAMILY_TRAITS[id], slot: slotsById[id] };
    return Object.freeze(family);
  }));

  const machinesFor = (flag: "resetMachineOnTabCleanup" | "resetMachineOnDisarm"): readonly SessionMachine[] => {
    const seen = new Set<SessionMachine>();
    for (const family of familyList) {
      if (family.traits[flag] && family.machine) seen.add(family.machine);
    }
    return frozen([...seen]);
  };

  const snapshotList = frozen(SESSION_FAMILY_ORDER.filter(isSnapshotFamily).map(id => snapshotSlotsById[id]));
  const rollbackList = ordered(TAB_ROLLBACK_ORDER, "rollbackOnTabSwitch");
  const pointerList = frozen(SESSION_FAMILY_ORDER.filter(isPointerFamily).map(id => pointerSlotsById[id]));
  const tabCleanupMachines = machinesFor("resetMachineOnTabCleanup");
  const disarmMachines = machinesFor("resetMachineOnDisarm");
  const foreignWriteIds = FOREIGN_WRITE_ORDER.filter(hasTrait("blocksForeignWrites"));
  const foreignWriteList = slotsOf(foreignWriteIds);
  const foreignWriteIdleUndefinedList = slotsOf(foreignWriteIds.filter(id => SESSION_FAMILY_TRAITS[id].idle === "undefined"));
  const hoverHoldingList = slotsOf(SESSION_FAMILY_ORDER.filter(hasTrait("holdsHover")));
  const objectHoverList = slotsOf(SESSION_FAMILY_ORDER.filter(hasTrait("keepsObjectHover")));
  const hoverOnlyList = slotsOf(SESSION_FAMILY_ORDER.filter(id =>
    SESSION_FAMILY_TRAITS[id].holdsHover && !SESSION_FAMILY_TRAITS[id].blocksForeignWrites));
  const historyList = frozen(HISTORY_NAVIGATION_ORDER.filter(blocksHistoryNavigation).map(id => pointerSlotsById[id]));
  const regionList = slotsOf(SESSION_FAMILY_ORDER.filter(hasTrait("historyNavigationWhenDragging")));
  const flushList = ordered(FLUSH_BASE_ORDER, "flushStartWhilePreviewing");
  const quitList = ordered(QUIT_UNSAVED_BASELINE_ORDER, "quitUnsavedBaseline");
  const previewRegistry = createPreviewRegistry(flushList.map(slot => ({ key: slot, read: () => slotPreviewBase(slot) })));

  return {
    families: () => familyList,
    active: () => familyList.filter(family => isActive(family.slot)),
    snapshotDrags: () => snapshotList,
    rollbackSlots: () => rollbackList,
    firstRollbackDocument: () => firstActiveValue(rollbackList)?.startDocument,
    pointerSlots: () => pointerList,
    machines: scope => scope === "disarm" ? disarmMachines : tabCleanupMachines,
    foreignWriteBlockingSlots: () => foreignWriteList,
    foreignWriteBlockingIdleUndefinedSlots: () => foreignWriteIdleUndefinedList,
    blocksForeignWrites: () => foreignWriteList.some(isActive),
    hoverOnlySlots: () => hoverOnlyList,
    holdsHover: () => hoverHoldingList.some(isActive),
    keepsObjectHover: objectId => objectHoverList.some(slot => slot.current?.objectId === objectId),
    historyNavigationSlots: () => historyList,
    undoRedoIsBlockedBySession: notHeld =>
      historyList.some(slot => isActive(slot) && !notHeld?.(slot)) || regionList.some(slot => slot.current?.dragging === true),
    flushBaseSlots: () => flushList,
    previews: () => previewRegistry,
    // No precedence between families: the earliest preview that is still active wins.
    flushBaseDocument: () => previewRegistry.flushBase(),
    quitUnsavedBaselineSlots: () => quitList,
    quitUnsavedBaselineDocument: () => previewRegistry.flushBase()
  };
}
