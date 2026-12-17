import type { ChemDraftDocument, DocumentObject, DocumentPatch } from "@chemdraft/chem-core";
import { sameDocumentValue } from "./documentValue";

/**
 * A write (a plugin patch, a request or assistant write, undo and redo, a paste) lands as its own change on
 * top of what the user has done, but it was built from the document it read earlier, and an update carries
 * whole replacement fields (an arrow's `controlPoints`, a molecule's `atoms`). Landing it over an edit the
 * user committed since it read would silently undo that edit; a write that arrives while a drag is held
 * waits for the drag to commit, so this is above all the drag.
 *
 * So every tab keeps a log of the user's own committed edits (each finished gesture or direct edit that
 * records an Undo entry), each with the objects it changed, and every write carries the version of that log
 * it was based on: the log as it stood when the plugin (or the model) first read the document its patch was
 * built from, since its command or request began, or as the write was issued when it read nothing. At its
 * commit, a write is refused whole when an edit logged after its base changed an object the write acts on.
 * Writes are not logged, so two writes to one object both land; a drag cancelled back to its start commits no
 * entry, so it refuses nothing. A write with no base is refused: it cannot be checked.
 */

/** The existing objects `patch` acts on: every update, move, reorder and removal, and every object a
 *  `setObjectOrder` names (it restacks them all). Insertions are not targets. */
export function queuedWriteTargetIds(patch: DocumentPatch): string[] {
  const ids = new Set<string>();
  const visit = (op: DocumentPatch): void => {
    if (op.op === "batch") {
      if (Array.isArray(op.patches)) for (const leaf of op.patches) visit(leaf);
      return;
    }
    if ("objectId" in op && typeof op.objectId === "string") ids.add(op.objectId);
    else if (op.op === "removeAnnotation" && typeof op.annotationId === "string") ids.add(op.annotationId);
    else if (op.op === "setObjectOrder" && Array.isArray(op.objectIds)) {
      for (const id of op.objectIds) if (typeof id === "string") ids.add(id);
    }
  };
  visit(patch);
  return [...ids];
}

/** Ids of the objects that kept their page from `before` to `after` but changed their stacking order among
 *  the objects both pages hold: every object outside one longest run that kept its relative order (Bring to
 *  Front names the object brought forward, not the objects it passed). */
function restackedObjectIds(before: readonly DocumentObject[], after: readonly DocumentObject[], ids: Set<string>): void {
  const afterIndex = new Map<string, number>();
  after.forEach((object, index) => { if (!afterIndex.has(object.id)) afterIndex.set(object.id, index); });
  const kept = before.filter(object => afterIndex.has(object.id));
  const positions = kept.map(object => afterIndex.get(object.id)!);
  if (positions.every((position, index) => index === 0 || positions[index - 1]! < position)) return;
  // Longest increasing run of `positions` (patience sorting): those objects kept their order.
  const tails: number[] = [];
  const previous: number[] = new Array(positions.length).fill(-1);
  positions.forEach((position, index) => {
    let low = 0, high = tails.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (positions[tails[middle]!]! < position) low = middle + 1; else high = middle;
    }
    if (low > 0) previous[index] = tails[low - 1]!;
    tails[low] = index;
  });
  const inOrder = new Set<number>();
  for (let index = tails.at(-1) ?? -1; index >= 0; index = previous[index]!) inOrder.add(index);
  kept.forEach((object, index) => { if (!inOrder.has(index)) ids.add(object.id); });
}

/** Ids of the objects of `before` that `after` changes, restacks, moves to another page or removes, then
 *  (with `inserted`) of the objects `after` adds. Objects are matched by page and id; an id may be reused on
 *  another page. */
function changedObjectIds(before: ChemDraftDocument, after: ChemDraftDocument, inserted: boolean): Set<string> {
  const ids = new Set<string>();
  const afterPages = new Map(after.pages.map(page => [page.id, page]));
  const beforePages = new Set<string>();
  for (const page of before.pages) {
    beforePages.add(page.id);
    const next = afterPages.get(page.id);
    if (next?.objects === page.objects) continue;
    const remaining = new Map((next?.objects ?? []).map(object => [object.id, object]));
    for (const object of page.objects) {
      const now = remaining.get(object.id);
      remaining.delete(object.id);
      if (!now || (now !== object && !sameDocumentValue(now, object))) ids.add(object.id);
    }
    if (next) restackedObjectIds(page.objects, next.objects, ids);
    if (inserted) for (const object of remaining.values()) ids.add(object.id);
  }
  if (inserted) {
    for (const page of after.pages) if (!beforePages.has(page.id)) for (const object of page.objects) ids.add(object.id);
  }
  return ids;
}

/**
 * The existing objects a commit from `before` to `after` acts on: every object of `before` that `after`
 * changes, restacks, moves to another page or removes. For a write whose patch the host does not see (a
 * request, assistant, undo or paste commit), this is its target set; insertions are not targets.
 */
export function queuedWriteChangedTargetIds(before: ChemDraftDocument, after: ChemDraftDocument): string[] {
  return [...changedObjectIds(before, after, false)];
}

/** The version of one tab's document a write was based on: how many of the user's edits that tab had logged
 *  when the write read the document it was built from. */
export interface DocumentWriteBase {
  readonly tabId: string;
  readonly version: number;
}

/** The earliest of `bases` taken on `tabId` (the fewest of its edits logged), or `undefined` when none was: a
 *  write based on several reads is based on the first. A base taken on another tab says nothing about this
 *  tab's document, so it is left out. */
export function earliestWriteBase(tabId: string, ...bases: readonly (DocumentWriteBase | undefined)[]): DocumentWriteBase | undefined {
  let earliest: DocumentWriteBase | undefined;
  for (const base of bases) {
    if (base?.tabId === tabId && (!earliest || base.version < earliest.version)) earliest = base;
  }
  return earliest;
}

/** Each tab's log of the user's own committed edits, and the one check every write meets at its commit. */
export interface UserEditLog {
  /** The base of a write that reads `tabId`'s document now. */
  base(tabId: string): DocumentWriteBase;
  /** The user committed an edit on `tabId` that recorded an Undo entry from `before` to `after`: logs the
   *  objects it changed, moved, removed or added. */
  record(tabId: string, before: ChemDraftDocument, after: ChemDraftDocument): void;
  /** The commit check of a write to `tabId` based on `base` that acts on `targets` (read only when an edit
   *  was logged after the base). Returns the refusal, naming the object, or `undefined` when the write may
   *  land. A write with no base, or a base from another tab, is refused. `current` names the object's type. */
  refusal(tabId: string, base: DocumentWriteBase | undefined, targets: readonly string[] | (() => readonly string[]),
    current?: ChemDraftDocument): string | undefined;
  /** The tab closed. */
  forget(tabId: string): void;
}

/**
 * Each tab keeps, per object, the version of the last logged edit that changed it: a write based at `v` is
 * refused for an object exactly when an edit logged after `v` changed it, and only the object's latest change
 * can be after a base its earlier changes were. So a run of edits to one set of objects (a held arrow key, a
 * burst of keystrokes, Undo steps) costs nothing for the other objects, and the log needs no cap and no merge
 * that would date an object's change later than it happened: it stays bounded by the ids the tab has held.
 */
export function createUserEditLog(): UserEditLog {
  const tabs = new Map<string, { version: number; changedAt: Map<string, number> }>();
  const log = (tabId: string) => {
    let entry = tabs.get(tabId);
    if (!entry) tabs.set(tabId, entry = { version: 0, changedAt: new Map() });
    return entry;
  };
  return {
    base: tabId => ({ tabId, version: log(tabId).version }),
    record(tabId, before, after) {
      const changed = changedObjectIds(before, after, true);
      const entry = log(tabId);
      entry.version += 1;
      for (const id of changed) entry.changedAt.set(id, entry.version);
    },
    refusal(tabId, base, targets, current) {
      const entry = tabs.get(tabId);
      if (!base || base.tabId !== tabId || base.version > (entry?.version ?? 0)) return queuedWriteUnbasedMessage();
      if (!entry || entry.version === base.version) return undefined;
      const changed = (typeof targets === "function" ? targets() : targets).find(id => (entry.changedAt.get(id) ?? 0) > base.version);
      return changed === undefined ? undefined : queuedWriteTargetChangedMessage(changed, current);
    },
    forget: tabId => { tabs.delete(tabId); }
  };
}

function objectType(document: ChemDraftDocument | undefined, objectId: string): string | undefined {
  for (const page of document?.pages ?? []) {
    const object = page.objects.find(candidate => candidate.id === objectId);
    if (object) return object.type;
  }
  return undefined;
}

/** The refusal a write gets when the user changed an object it targets after the plugin (or the model) read the
 *  document. Names the object and says what to do; the same words on every write route. */
export function queuedWriteTargetChangedMessage(objectId: string, current?: ChemDraftDocument): string {
  const type = objectType(current, objectId);
  const subject = type ? `The ${type} object "${objectId}"` : `The object "${objectId}"`;
  return `${subject} was changed while the plugin was working; nothing was written. Run it again.`;
}

/** The refusal a write gets when it reaches its commit without the document version it was based on. */
export function queuedWriteUnbasedMessage(): string {
  return "The drawing could not be checked for changes made while the plugin was working; nothing was written. Run it again.";
}
