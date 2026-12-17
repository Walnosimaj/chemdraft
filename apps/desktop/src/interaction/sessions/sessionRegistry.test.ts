// @vitest-environment node
import type { ChemDraftDocument } from "@chemdraft/chem-core";
import { describe, expect, it } from "vitest";

import {
  EXPECTED_DISARM_MACHINES,
  EXPECTED_HISTORY_HELD_GESTURES,
  EXPECTED_HISTORY_REGION_TERMS,
  EXPECTED_OBJECT_HOVER_KEEPERS,
  EXPECTED_TAB_NON_POINTER_RESETS,
  EXPECTED_HOVER_REHIT_BLOCKERS,
  EXPECTED_LOST_CAPTURE_HELD_GESTURES,
  EXPECTED_SNAPSHOT_DRAGS,
  EXPECTED_SNAPSHOT_SLOTS_NOT_DISARMED,
  EXPECTED_TAB_CLEANUP_MACHINES,
  EXPECTED_TAB_DIRECT_CLEARS,
  EXPECTED_TAB_POINTER_SESSIONS,
  EXPECTED_TAB_ROLLBACK_CHAIN,
  EXPECTED_WRITE_BLOCKING_IDLE_UNDEFINED,
  EXPECTED_WRITE_BLOCKING_OTHER_TERMS,
  EXPECTED_WRITE_BLOCKING_SLOTS
} from "../../interactionSessionLists.expected";
import { initialInteractionState } from "../machine";
import {
  FLUSH_BASE_ORDER,
  FOREIGN_WRITE_ORDER,
  HISTORY_NAVIGATION_ORDER,
  QUIT_UNSAVED_BASELINE_ORDER,
  SESSION_FAMILY_MACHINE_REFS,
  SESSION_FAMILY_ORDER,
  SESSION_FAMILY_REFS,
  SESSION_FAMILY_TRAITS,
  TAB_ROLLBACK_ORDER
} from "./families";
import { createInteractionSessionRegistry, type InteractionSessionRegistry } from "./sessionRegistry";
import type {
  InteractionSessionBinding,
  SessionFamilyId,
  SessionMachine,
  SessionTraits,
  SnapshotSessionSlotValue
} from "./types";

/**
 * The oracle for the registry is interactionSessionLists.expected.ts, the data T-08 froze from the main
 * window's hand-written lists. Every membership below is compared with a frozen value; none is copied
 * here. Returned refs are turned back into ref names through SESSION_FAMILY_REFS.
 */

/** A stub slot. It also takes `undefined`, so every family can be reset to both idle values. */
interface StubSlot {
  current: SnapshotSessionSlotValue | null | undefined;
}

type RegistrySlots = Parameters<typeof createInteractionSessionRegistry>[0];

const ID_BY_REF = new Map<string, SessionFamilyId>(
  SESSION_FAMILY_ORDER.map((id): [string, SessionFamilyId] => [SESSION_FAMILY_REFS[id], id]));

function idOf(refName: string): SessionFamilyId {
  const id = ID_BY_REF.get(refName);
  if (id === undefined) throw new Error(`No family holds ${refName}`);
  return id;
}

const idleValue = (id: SessionFamilyId): null | undefined =>
  SESSION_FAMILY_TRAITS[id].idle === "undefined" ? undefined : null;

const stubDocument = (label: string): ChemDraftDocument => ({ label }) as unknown as ChemDraftDocument;

/** Reject a duplicate, then sort: a set compared independent of order. */
function asSet(names: readonly string[]): string[] {
  expect(new Set(names).size, `duplicate in ${names.join(", ")}`).toBe(names.length);
  return [...names].sort();
}

/** One window's stub slots and machines, and the registry built from them. */
function fixture(binding?: InteractionSessionBinding) {
  const slots = {} as Record<SessionFamilyId, StubSlot>;
  const idBySlot = new Map<object, SessionFamilyId>();
  for (const id of SESSION_FAMILY_ORDER) {
    const slot: StubSlot = { current: idleValue(id) };
    slots[id] = slot;
    idBySlot.set(slot, id);
  }
  // One machine per distinct machine ref name, shared by every family that names it.
  const machines: Partial<Record<SessionFamilyId, SessionMachine>> = {};
  const machineByName = new Map<string, SessionMachine>();
  const nameByMachine = new Map<SessionMachine, string>();
  for (const id of SESSION_FAMILY_ORDER) {
    const name = SESSION_FAMILY_MACHINE_REFS[id];
    if (name === undefined) continue;
    let machine = machineByName.get(name);
    if (!machine) {
      machine = { current: initialInteractionState() };
      machineByName.set(name, machine);
      nameByMachine.set(machine, name);
    }
    machines[id] = machine;
  }
  // The stubs take both idle values for every family, which the typed records reject on purpose.
  const registry = createInteractionSessionRegistry(slots as unknown as RegistrySlots, machines, binding);

  const refNames = (list: readonly object[]): string[] => list.map(slot => {
    const id = idBySlot.get(slot);
    if (id === undefined) throw new Error("Not a fixture slot");
    return SESSION_FAMILY_REFS[id];
  });
  const machineNames = (list: readonly SessionMachine[]): string[] => list.map(machine => {
    const name = nameByMachine.get(machine);
    if (name === undefined) throw new Error("Not a fixture machine");
    return name;
  });
  const activate = (id: SessionFamilyId, options: { startDocument?: ChemDraftDocument; dragging?: boolean; previewing?: boolean } = {}) => {
    const traits = SESSION_FAMILY_TRAITS[id];
    const value = {
      ...(traits.pointer || id === "spin-tug" ? { pointerId: 1 } : {}),
      ...(traits.snapshotDrag || TAB_ROLLBACK_ORDER.includes(id) || FLUSH_BASE_ORDER.includes(id) ||
        QUIT_UNSAVED_BASELINE_ORDER.includes(id) || id === "path-art"
        ? { startDocument: options.startDocument ?? stubDocument(id) } : {}),
      ...(options.dragging !== undefined ? { dragging: options.dragging } : {}),
      ...(options.previewing !== undefined ? { previewing: options.previewing } : {})
    } as SnapshotSessionSlotValue;
    slots[id].current = value;
    return value;
  };
  const idleAll = () => {
    for (const id of SESSION_FAMILY_ORDER) slots[id].current = idleValue(id);
  };
  return { slots, machines, machineByName, registry, refNames, machineNames, activate, idleAll };
}

/**
 * F-save-during-preview: the slots whose start document Save, the session flush, autosave and quit write
 * (and quit compares unsaved changes against) while the gesture is held, in order: every family that
 * previews into the document. The frozen interactionSessionLists.expected.ts lists pinned the pre-fix
 * defect (resize and part only), so the post-fix lists live here.
 */
const EXPECTED_FLUSH_BASE_SLOTS = [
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
const EXPECTED_QUIT_UNSAVED_BASELINE_SLOTS = EXPECTED_FLUSH_BASE_SLOTS;

const writeBlocking: readonly string[] = EXPECTED_WRITE_BLOCKING_SLOTS;
const historyHeld: readonly string[] = EXPECTED_HISTORY_HELD_GESTURES;
const regionTerms: readonly string[] = EXPECTED_HISTORY_REGION_TERMS;
const familyRefs = new Set(ID_BY_REF.keys());
/** The four `<ref>.current` terms of the hover guards that name a family. */
const hoverOnlyTerms: readonly string[] = EXPECTED_HOVER_REHIT_BLOCKERS.filter(term =>
  term.endsWith(".current") && familyRefs.has(term.slice(0, -".current".length)));
const regionIds = EXPECTED_HISTORY_REGION_TERMS.map(term => idOf(term.split(".")[0]!));

const TRAIT_FLAGS = [
  ["rollbackOnTabSwitch", TAB_ROLLBACK_ORDER],
  ["blocksForeignWrites", FOREIGN_WRITE_ORDER],
  ["blocksHistoryNavigation", HISTORY_NAVIGATION_ORDER],
  ["flushStartWhilePreviewing", FLUSH_BASE_ORDER],
  ["quitUnsavedBaseline", QUIT_UNSAVED_BASELINE_ORDER]
] as const;

/** Every method that returns a list the registry must keep, by name. */
const LIST_METHODS: [string, (registry: InteractionSessionRegistry) => readonly unknown[]][] = [
  ["families", registry => registry.families()],
  ["snapshotDrags", registry => registry.snapshotDrags()],
  ["rollbackSlots", registry => registry.rollbackSlots()],
  ["pointerSlots", registry => registry.pointerSlots()],
  ["machines(tab-cleanup)", registry => registry.machines("tab-cleanup")],
  ["machines(disarm)", registry => registry.machines("disarm")],
  ["foreignWriteBlockingSlots", registry => registry.foreignWriteBlockingSlots()],
  ["foreignWriteBlockingIdleUndefinedSlots", registry => registry.foreignWriteBlockingIdleUndefinedSlots()],
  ["hoverOnlySlots", registry => registry.hoverOnlySlots()],
  ["historyNavigationSlots", registry => registry.historyNavigationSlots()],
  ["flushBaseSlots", registry => registry.flushBaseSlots()],
  ["quitUnsavedBaselineSlots", registry => registry.quitUnsavedBaselineSlots()]
];

describe("interaction session registry", () => {
  it("describes every family once, in the canonical order, with every trait field", () => {
    const { registry, slots, machines } = fixture();
    expect(SESSION_FAMILY_ORDER).toHaveLength(28);
    const sortedIds = asSet(SESSION_FAMILY_ORDER);
    expect(asSet(Object.keys(SESSION_FAMILY_REFS))).toEqual(sortedIds);
    expect(asSet(Object.keys(SESSION_FAMILY_TRAITS))).toEqual(sortedIds);
    expect(asSet(Object.values(SESSION_FAMILY_REFS))).toHaveLength(28);
    const fields = Object.keys(SESSION_FAMILY_TRAITS["bond-draw"]).sort();
    expect(fields).toHaveLength(14);
    for (const id of SESSION_FAMILY_ORDER) expect(Object.keys(SESSION_FAMILY_TRAITS[id]).sort(), id).toEqual(fields);

    const families = registry.families();
    expect(families.map(family => family.id)).toEqual([...SESSION_FAMILY_ORDER]);
    for (const family of families) {
      expect(family.slot, family.id).toBe(slots[family.id]);
      expect(family.traits, family.id).toBe(SESSION_FAMILY_TRAITS[family.id]);
      expect(family.machine, family.id).toBe(machines[family.id]);
    }
  });

  it("freezes every exported table and the shared family trait records", () => {
    const { registry } = fixture();
    for (const table of [SESSION_FAMILY_ORDER, TAB_ROLLBACK_ORDER, FOREIGN_WRITE_ORDER,
      HISTORY_NAVIGATION_ORDER, FLUSH_BASE_ORDER, QUIT_UNSAVED_BASELINE_ORDER,
      SESSION_FAMILY_REFS, SESSION_FAMILY_MACHINE_REFS, SESSION_FAMILY_TRAITS]) {
      expect(Object.isFrozen(table)).toBe(true);
    }
    for (const family of registry.families()) {
      expect(Object.isFrozen(SESSION_FAMILY_TRAITS[family.id]), family.id).toBe(true);
      expect(family.traits, family.id).toBe(SESSION_FAMILY_TRAITS[family.id]);
    }
    const traits = registry.families()[0]!.traits;
    const original = traits.holdsHover;
    expect(() => Object.assign(traits, { holdsHover: !original })).toThrow(TypeError);
    expect(SESSION_FAMILY_TRAITS[registry.families()[0]!.id].holdsHover).toBe(original);
  });

  it("keeps each precedence table to exactly the families its trait names", () => {
    for (const [flag, table] of TRAIT_FLAGS) {
      const members = SESSION_FAMILY_ORDER.filter(id => SESSION_FAMILY_TRAITS[id][flag]);
      expect(asSet(table), flag).toEqual(asSet(members));
    }
  });

  // F-path-draw-after-undo: polyline-finish-restores-undone-object defect, pinned.
  it("keeps the known path draw snapshot defect on purpose while reproducing snapshotDragRefs in order", () => {
    const { registry, slots, refNames } = fixture();
    const drags = registry.snapshotDrags();
    expect(refNames(drags)).toEqual([...EXPECTED_SNAPSHOT_DRAGS]);
    for (const name of EXPECTED_SNAPSHOT_DRAGS) expect(drags).toContain(slots[idOf(name)]);
    drags.forEach((slot, index) => expect(slot).toBe(slots[idOf(EXPECTED_SNAPSHOT_DRAGS[index]!)]));

    // A path draw carries a start document but has no pointerId: pinned outside the snapshot drags.
    expect(EXPECTED_SNAPSHOT_SLOTS_NOT_DISARMED.map(idOf)).toEqual(["path-art"]);
    expect(SESSION_FAMILY_TRAITS["path-art"].snapshotDrag).toBe(false);
    expect(drags).not.toContain(slots["path-art"]);
  });

  it("reproduces the tab cleanup's rollback chain and pointer sessions in order", () => {
    const { registry, slots, refNames } = fixture();
    expect(refNames(registry.rollbackSlots())).toEqual([...EXPECTED_TAB_ROLLBACK_CHAIN]);

    const pointers = registry.pointerSlots();
    expect(refNames(pointers)).toEqual([...EXPECTED_TAB_POINTER_SESSIONS]);
    pointers.forEach((slot, index) => expect(slot).toBe(slots[idOf(EXPECTED_TAB_POINTER_SESSIONS[index]!)]));
    // The direct clears stay outside the pointer-session loop.
    for (const name of EXPECTED_TAB_DIRECT_CLEARS) expect(pointers).not.toContain(slots[idOf(name)]);
  });

  it("reproduces both machine scopes as sets and resets the shared object and part machine once", () => {
    const { registry, machines, machineNames } = fixture();
    expect(asSet(machineNames(registry.machines("tab-cleanup")))).toEqual(asSet(EXPECTED_TAB_CLEANUP_MACHINES));
    expect(asSet(machineNames(registry.machines("disarm")))).toEqual(asSet(EXPECTED_DISARM_MACHINES));

    const shared = machines["object-drag"];
    expect(shared).toBeDefined();
    expect(machines["part-drag"]).toBe(shared);
    const families = registry.families();
    expect(families.find(family => family.id === "part-drag")?.machine).toBe(shared);
    for (const scope of ["tab-cleanup", "disarm"] as const) {
      expect(registry.machines(scope).filter(machine => machine === shared), scope).toHaveLength(1);
    }
  });

  it("reproduces the 24 foreign-write slots in order and exactly the three undefined-idle blockers", () => {
    const { registry, slots, refNames } = fixture();
    const blockers = registry.foreignWriteBlockingSlots();
    expect(blockers).toHaveLength(24);
    expect(refNames(blockers)).toEqual([...EXPECTED_WRITE_BLOCKING_SLOTS]);

    const idleUndefined = registry.foreignWriteBlockingIdleUndefinedSlots();
    expect(asSet(refNames(idleUndefined))).toEqual(asSet(EXPECTED_WRITE_BLOCKING_IDLE_UNDEFINED));
    expect(idleUndefined).toHaveLength(3);
    for (const slot of idleUndefined) expect(slot.current).toBeUndefined();
    for (const name of EXPECTED_WRITE_BLOCKING_SLOTS) {
      if (!(EXPECTED_WRITE_BLOCKING_IDLE_UNDEFINED as readonly string[]).includes(name)) {
        expect(slots[idOf(name)].current, name).toBeNull();
      }
    }
    // Page-fit stays a call-site term, never a family.
    for (const term of EXPECTED_WRITE_BLOCKING_OTHER_TERMS) expect(familyRefs.has(term.split(".")[0]!), term).toBe(false);
  });

  it("reproduces the hover-only slots as the four family terms of the hover guards", () => {
    const { registry, refNames } = fixture();
    expect(hoverOnlyTerms).toHaveLength(4);
    const terms = refNames(registry.hoverOnlySlots()).map(name => `${name}.current`);
    expect(asSet(terms)).toEqual(asSet(hoverOnlyTerms));
    // The two editors, the disarmed-pointer set, and the write predicate stay call-site terms.
    const callSite = EXPECTED_HOVER_REHIT_BLOCKERS.filter(term => !hoverOnlyTerms.includes(term));
    expect(callSite).toHaveLength(4);
    for (const term of callSite) expect(familyRefs.has(term.split(".")[0]!), term).toBe(false);
  });

  it("reproduces the Undo / Redo and lost-capture held gestures in order with the original refs", () => {
    const { registry, slots, refNames } = fixture();
    const held = registry.historyNavigationSlots();
    expect(refNames(held)).toEqual([...EXPECTED_HISTORY_HELD_GESTURES]);
    expect(refNames(held)).toEqual([...EXPECTED_LOST_CAPTURE_HELD_GESTURES]);
    held.forEach((slot, index) => expect(slot).toBe(slots[idOf(EXPECTED_HISTORY_HELD_GESTURES[index]!)]));
    // The region terms are not held gestures: they hold only while dragging.
    for (const id of regionIds) {
      expect(held, id).not.toContain(slots[id]);
      expect(SESSION_FAMILY_TRAITS[id].historyNavigationWhenDragging, id).toBe(true);
    }
  });

  // F-save-during-preview: every family that previews into the document is a flush and quit slot.
  it("lists every family that previews into the document as a flush and quit slot, in order", () => {
    const { registry, refNames } = fixture();
    expect(refNames(registry.flushBaseSlots())).toEqual([...EXPECTED_FLUSH_BASE_SLOTS]);
    expect(refNames(registry.quitUnsavedBaselineSlots())).toEqual([...EXPECTED_QUIT_UNSAVED_BASELINE_SLOTS]);
    const documentPreviews = SESSION_FAMILY_ORDER.filter(id => SESSION_FAMILY_TRAITS[id].preview === "document");
    expect(asSet(EXPECTED_FLUSH_BASE_SLOTS.map(idOf))).toEqual(asSet(documentPreviews));
  });

  it("answers all three predicates for each family alone from the frozen lists, then idles at both values", () => {
    const { registry, slots, activate, idleAll } = fixture();
    for (const id of SESSION_FAMILY_ORDER) {
      const name = SESSION_FAMILY_REFS[id];
      for (const dragging of [false, true]) {
        const label = `${id} dragging ${dragging}`;
        idleAll();
        activate(id, id === "path-art" ? {} : { dragging });
        expect(registry.active().map(family => family.id), label).toEqual([id]);
        expect(registry.blocksForeignWrites(), label).toBe(writeBlocking.includes(name));
        expect(registry.holdsHover(), label)
          .toBe(writeBlocking.includes(name) || hoverOnlyTerms.includes(`${name}.current`));
        expect(registry.undoRedoIsBlockedBySession(), label)
          .toBe(historyHeld.includes(name) || (dragging && regionTerms.includes(`${name}.current?.dragging`)));
      }
      for (const idle of [undefined, null]) {
        const label = `${id} idle ${String(idle)}`;
        slots[id].current = idle;
        expect(registry.active(), label).toEqual([]);
        expect(registry.blocksForeignWrites(), label).toBe(false);
        expect(registry.holdsHover(), label).toBe(false);
        expect(registry.undoRedoIsBlockedBySession(), label).toBe(false);
      }
    }
  });

  it("keeps an object's hover while a gesture on it runs, for exactly the families the hand-written test named", () => {
    const { registry, slots, refNames, activate, idleAll } = fixture();
    const keepers = SESSION_FAMILY_ORDER.filter(id => SESSION_FAMILY_TRAITS[id].keepsObjectHover);
    expect(refNames(keepers.map(id => slots[id]))).toEqual([...EXPECTED_OBJECT_HOVER_KEEPERS]);
    for (const id of SESSION_FAMILY_ORDER) {
      idleAll();
      expect(registry.keepsObjectHover("object-a"), `${id} idle`).toBe(false);
      (activate(id) as { objectId?: string }).objectId = "object-a";
      const expected = (EXPECTED_OBJECT_HOVER_KEEPERS as readonly string[]).includes(SESSION_FAMILY_REFS[id]);
      expect(registry.keepsObjectHover("object-a"), id).toBe(expected);
      expect(registry.keepsObjectHover("object-b"), `${id} another object`).toBe(false);
    }
  });

  it("resets the families without a pointer to their idle value, for exactly the families the cleanup cleared", () => {
    const { registry, refNames } = fixture();
    const slotsWithoutPointer = registry.families().filter(family => !family.traits.pointer).map(family => family.slot);
    expect(refNames(slotsWithoutPointer)).toEqual([...EXPECTED_TAB_NON_POINTER_RESETS]);
  });

  it("blocks Undo / Redo for a marquee or lasso only while it drags, reading each slot live", () => {
    const { registry, slots, activate, idleAll } = fixture();
    expect(regionIds).toEqual(["marquee", "lasso"]);
    for (const id of regionIds) {
      idleAll();
      const value = activate(id, { dragging: false });
      expect(registry.undoRedoIsBlockedBySession(), id).toBe(false);
      expect(registry.holdsHover(), id).toBe(true);
      value.dragging = true;
      expect(registry.undoRedoIsBlockedBySession(), id).toBe(true);
      value.dragging = false;
      expect(registry.undoRedoIsBlockedBySession(), id).toBe(false);
      slots[id].current = null;
      expect(registry.holdsHover(), id).toBe(false);
    }
    idleAll();
    expect(registry.blocksForeignWrites()).toBe(false);
    activate("bond-draw");
    expect(registry.blocksForeignWrites()).toBe(true);
    slots["bond-draw"].current = null;
    expect(registry.blocksForeignWrites()).toBe(false);
  });

  it("answers all three predicates for two families at once", () => {
    const { registry, activate, idleAll } = fixture();
    activate("resize", { dragging: true });
    activate("part-drag", { dragging: true });
    expect(registry.blocksForeignWrites()).toBe(true);
    expect(registry.holdsHover()).toBe(true);
    expect(registry.undoRedoIsBlockedBySession()).toBe(true);

    idleAll();
    activate("lasso", { dragging: true });
    activate("tape-measure");
    expect(registry.blocksForeignWrites()).toBe(false);
    expect(registry.holdsHover()).toBe(true);
    expect(registry.undoRedoIsBlockedBySession()).toBe(true);
  });

  it("rolls back the first active preview of the chain, then resize's own start document", () => {
    const { registry, slots, activate } = fixture();
    const rotationEntry = stubDocument("rotation entry");
    const resize = stubDocument("resize");
    const unrelated = stubDocument("unrelated");
    expect(registry.firstRollbackDocument()).toBeUndefined();
    // A path draw carries a start document but is in no rollback, flush, or quit chain.
    activate("path-art", { startDocument: unrelated });
    expect(registry.firstRollbackDocument()).toBeUndefined();
    activate("resize", { startDocument: resize });
    activate("rotation-entry", { startDocument: rotationEntry });
    expect(registry.firstRollbackDocument()).toBe(rotationEntry);
    slots["rotation-entry"].current = undefined;
    expect(registry.firstRollbackDocument()).toBe(resize);
  });

  it("rolls back each frozen rollback slot alone to its own start document", () => {
    const { registry, activate, idleAll } = fixture();
    for (const name of EXPECTED_TAB_ROLLBACK_CHAIN) {
      idleAll();
      const start = stubDocument(name);
      activate(idOf(name), { startDocument: start });
      expect(registry.firstRollbackDocument(), name).toBe(start);
    }
  });

  // F-save-during-preview: one preview registry; the flush base is the document before the earliest preview.
  it("registers each previewing flush slot alone with its start document; a press that previews nothing registers nothing", () => {
    const { registry, activate, idleAll } = fixture();
    expect(registry.flushBaseDocument()).toBeUndefined();
    activate("path-art", { startDocument: stubDocument("unrelated") });
    expect(registry.flushBaseDocument()).toBeUndefined();
    // Object drags and freehand install no document preview.
    activate("object-drag", { startDocument: stubDocument("object"), dragging: true });
    activate("freehand", { startDocument: stubDocument("freehand"), dragging: true });
    expect(registry.flushBaseDocument()).toBeUndefined();
    expect(registry.previews().active()).toEqual([]);

    for (const name of EXPECTED_FLUSH_BASE_SLOTS) {
      for (const dragging of [undefined, false, true]) {
        idleAll();
        const start = stubDocument(name);
        const id = idOf(name);
        activate(id, { startDocument: start, dragging });
        // A press below its drag threshold (dragging false) has installed no preview.
        expect(registry.flushBaseDocument(), `${name} dragging ${dragging}`).toBe(dragging === false ? undefined : start);
        expect(registry.quitUnsavedBaselineDocument(), `${name} dragging ${dragging}`).toBe(registry.flushBaseDocument());
      }
      // An explicit `previewing` wins over `dragging`: a placement press that painted on press previews.
      idleAll();
      const start = stubDocument(name);
      activate(idOf(name), { startDocument: start, dragging: false, previewing: true });
      expect(registry.flushBaseDocument(), `${name} previewing`).toBe(start);
      activate(idOf(name), { startDocument: start, previewing: false });
      expect(registry.flushBaseDocument(), `${name} not previewing`).toBeUndefined();
    }
  });

  it("writes the base of the earliest active preview, whatever its family; an idle press never hides it", () => {
    const { registry, slots, activate, idleAll } = fixture();
    const rotate = stubDocument("rotate");
    const resize = stubDocument("resize");
    const part = stubDocument("part");
    const typed = stubDocument("typed");

    // A rotate drags; a second pointer presses a resize handle below its threshold.
    activate("rotate", { startDocument: rotate, dragging: true });
    expect(registry.flushBaseDocument()).toBe(rotate);
    activate("resize", { startDocument: resize, dragging: false });
    expect(registry.flushBaseDocument()).toBe(rotate);
    // The idle press never registers, even after the rotate ends: the live document is then the truth.
    slots.rotate.current = null;
    expect(registry.flushBaseDocument()).toBeUndefined();
    expect(registry.previews().active()).toEqual([]);

    // A part drag that began first stays first, though resize comes before it in the source order.
    idleAll();
    activate("part-drag", { startDocument: part, dragging: true });
    registry.previews().sync();
    activate("resize", { startDocument: resize, dragging: true });
    expect(registry.flushBaseDocument()).toBe(part);
    expect(registry.previews().active().map(registration => registration.base)).toEqual([part, resize]);
    // A typed entry opened later comes after both: no precedence between kinds of preview.
    activate("rotation-entry", { startDocument: typed });
    expect(registry.flushBaseDocument()).toBe(part);
    slots["part-drag"].current = null;
    expect(registry.flushBaseDocument()).toBe(resize);
    slots.resize.current = null;
    expect(registry.flushBaseDocument()).toBe(typed);

    // A new gesture in the same slot (a new start document) registers again, after the others.
    idleAll();
    activate("rotate", { startDocument: rotate, dragging: true });
    registry.previews().sync();
    activate("part-drag", { startDocument: part, dragging: true });
    registry.previews().sync();
    const rotateAgain = stubDocument("rotate again");
    activate("rotate", { startDocument: rotateAgain, dragging: true });
    expect(registry.flushBaseDocument()).toBe(part);
    expect(registry.quitUnsavedBaselineDocument()).toBe(part);
  });

  it("returns the identical list on every call, across slot mutations", () => {
    const { registry, activate, idleAll } = fixture();
    const first = LIST_METHODS.map(([, read]) => read(registry));
    for (const [index, [name, read]] of LIST_METHODS.entries()) {
      expect(read(registry), name).toBe(first[index]);
      expect(Object.isFrozen(first[index]), name).toBe(true);
    }
    for (const id of SESSION_FAMILY_ORDER) activate(id, id === "path-art" ? {} : { dragging: true });
    for (const [index, [name, read]] of LIST_METHODS.entries()) expect(read(registry), name).toBe(first[index]);
    expect(registry.active()).toHaveLength(28);
    idleAll();
    for (const [index, [name, read]] of LIST_METHODS.entries()) expect(read(registry), name).toBe(first[index]);
    expect(registry.active()).toEqual([]);
  });

  it("returns the original typed refs, so pointer ids and start documents need no wrapper", () => {
    const { registry, slots, activate } = fixture();
    for (const id of SESSION_FAMILY_ORDER) activate(id, { startDocument: stubDocument(id) });
    for (const slot of registry.snapshotDrags()) {
      const value = slot.current;
      expect(value).not.toBeNull();
      if (value === null) continue;
      const pointerId: number = value.pointerId;
      const start: ChemDraftDocument = value.startDocument;
      expect(pointerId).toBe(1);
      expect(start).toBe(slots[registry.families().find(family => family.slot === slot)!.id].current?.startDocument);
    }
    for (const slot of [...registry.pointerSlots(), ...registry.historyNavigationSlots()]) {
      const value = slot.current;
      expect(slot.current?.pointerId).toBe(1);
      if (value == null) throw new Error("Pointer slot is idle");
      const pointerId: number = value.pointerId;
      expect(pointerId).toBe(1);
    }
  });

  it("keeps each registry to the slots it was built with", () => {
    const first = fixture();
    const second = fixture();
    first.activate("resize", { dragging: true });
    first.activate("marquee", { dragging: true });
    expect(first.registry.blocksForeignWrites()).toBe(true);
    expect(second.registry.active()).toEqual([]);
    expect(second.registry.blocksForeignWrites()).toBe(false);
    expect(second.registry.holdsHover()).toBe(false);
    expect(second.registry.undoRedoIsBlockedBySession()).toBe(false);
    expect(second.registry.flushBaseDocument()).toBeUndefined();
    for (const [name, read] of LIST_METHODS) expect(read(second.registry), name).not.toBe(read(first.registry));
    expect(second.registry.snapshotDrags()).not.toContain(first.slots.resize);
  });

  it("never reads the binding while deriving lists or answering predicates", () => {
    let reads = 0;
    const binding: InteractionSessionBinding = {
      documentKey: () => {
        reads += 1;
        return "tab";
      },
      ownerAtGestureStart: () => {
        reads += 1;
        return undefined;
      }
    };
    const { registry, activate } = fixture(binding);
    for (const id of SESSION_FAMILY_ORDER) activate(id, { dragging: true });
    for (const [, read] of LIST_METHODS) read(registry);
    registry.active();
    registry.firstRollbackDocument();
    registry.blocksForeignWrites();
    registry.holdsHover();
    registry.undoRedoIsBlockedBySession();
    registry.flushBaseDocument();
    registry.quitUnsavedBaselineDocument();
    expect(reads).toBe(0);
  });

  it("keeps the preview and idle values the plan names", () => {
    const valueOf = (field: "preview" | "idle", value: SessionTraits["preview"] | SessionTraits["idle"]) =>
      SESSION_FAMILY_ORDER.filter(id => SESSION_FAMILY_TRAITS[id][field] === value);
    expect(valueOf("idle", "undefined")).toEqual(["rotation-entry", "resize-entry", "style-override-prompt", "spin-tug"]);
    expect(valueOf("preview", "css")).toEqual(["object-drag"]);
    expect(valueOf("preview", "dom")).toEqual(["freehand"]);
    expect(valueOf("preview", "none")).toEqual(["style-override-prompt"]);
    expect(valueOf("preview", "page")).toEqual([]);
    expect(SESSION_FAMILY_TRAITS["spin-tug"].preview).toBe("state");
    expect(SESSION_FAMILY_TRAITS["path-art"].preview).toBe("state");
  });
});
