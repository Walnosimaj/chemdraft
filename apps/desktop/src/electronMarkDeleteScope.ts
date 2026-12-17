import type { ChemDraftDocument, ElectronMarkObject } from "@chemdraft/chem-core";
import { committedElectronMarkAssignments } from "@chemdraft/document-workflow-core";
import { type CommitChemistryPolicy, structureEditChemistry } from "./commitChemistryGuard";

/**
 * The commit scope of a delete, erase or sweep (AGENTS.md section 7). A delete edits the molecules
 * it removes or cuts apart, and lowers the charge of the surviving owner of every charge or radical
 * mark it removes; nothing else may change. Everything here is read from the drawing before and
 * after the delete, never from the selection, so a grouped mark and a mark removed with its arrow are
 * covered. Pure: no state is held between calls.
 */

/** A removed electron mark and the page it was on. */
export interface RemovedElectronMark {
  readonly pageId: string;
  readonly mark: ElectronMarkObject;
}

/** The page and molecule of a removed mark's surviving owner. */
export interface ElectronMarkOwnerKey {
  readonly pageId: string;
  readonly moleculeId: string;
}

/** Every electron mark of `before` that is gone from its page in `next`, in page and drawing order. */
export function removedElectronMarks(before: ChemDraftDocument, next: ChemDraftDocument): RemovedElectronMark[] {
  if (before === next) return [];
  const nextPages = new Map(next.pages.map(page => [page.id, page]));
  const removed: RemovedElectronMark[] = [];
  for (const page of before.pages) {
    const nextPage = nextPages.get(page.id);
    if (nextPage?.objects === page.objects) continue;
    const remaining = new Set(nextPage?.objects.flatMap(object => object.type === "electron-mark" ? [object.id] : []) ?? []);
    for (const object of page.objects) {
      if (object.type === "electron-mark" && !remaining.has(object.id)) removed.push({ pageId: page.id, mark: object });
    }
  }
  return removed;
}

/** Structural equality of two JSON-like values; an own key whose value is undefined counts as absent. */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === (b as unknown[]).length && a.every((value, index) => sameValue(value, (b as unknown[])[index]));
  const record = (value: object) => Object.entries(value).filter(([, entry]) => entry !== undefined);
  const left = record(a), right = new Map(record(b));
  return left.length === right.size && left.every(([key, value]) => right.has(key) && sameValue(value, right.get(key)));
}

/**
 * Whether `pageId` is the only page of `before` the delete changed in `next`. Compared by content,
 * not identity: the patch engine copies every page of a document it did not produce.
 */
function changedOnlyPage(before: ChemDraftDocument, next: ChemDraftDocument, pageId: string): boolean {
  if (before.pages.length !== next.pages.length) return false;
  const nextPages = new Map(next.pages.map(page => [page.id, page]));
  return before.pages.every(page => {
    if (page.id === pageId) return true;
    const objects = nextPages.get(page.id)?.objects;
    return objects !== undefined && (objects === page.objects ||
      (objects.length === page.objects.length && page.objects.every((object, index) => sameValue(object, objects[index]))));
  });
}

/**
 * The surviving owners of the marks the delete removed, on the delete's own page only: the delete's
 * own page is the page of every mark of `removedElectronMarks`, provided no other page changed. A
 * delete that removed marks from several pages, or changed another page as well, did so by resolving
 * a reused id on a page it was not on (object ids reused across pages are a known limit, 1.3), and
 * names none, so every molecule on every other page is checked. On that page, for each removed mark
 * whose owner in `before`, by the commit's owner rule (`committedElectronMarkAssignments`), is an atom
 * still present in the same molecule on the same page of `next`, that owner's page and molecule, each
 * once, in order. A mark whose owner the delete removed needs no scope of its own: its molecule was
 * structurally edited. The guard resolves a named molecule on the first page holding its id, so an
 * owner whose id is also a molecule on an earlier page is not named: that earlier page's molecule,
 * on a page the delete did not change, would be exempted in its place. Its own molecule is then
 * checked, and such a delete refused.
 */
export function electronMarkOwnerKeys(before: ChemDraftDocument, next: ChemDraftDocument): ElectronMarkOwnerKey[] {
  const removed = removedElectronMarks(before, next);
  if (!removed.length) return [];
  const pageId = removed[0]!.pageId;
  if (removed.some(entry => entry.pageId !== pageId) || !changedOnlyPage(before, next, pageId)) return [];
  const keys: ElectronMarkOwnerKey[] = [];
  const seen = new Set<string>();
  const owners = committedElectronMarkAssignments(before.pages.find(page => page.id === pageId)!).anchorByMarkId;
  const nextObjects = next.pages.find(page => page.id === pageId)?.objects ?? [];
  for (const { mark } of removed) {
    const owner = owners.get(mark.id);
    if (!owner || seen.has(owner.objectId)) continue;
    const survivor = nextObjects.find(object => object.type === "molecule" && object.id === owner.objectId);
    if (survivor?.type !== "molecule" || !survivor.atoms.some(atom => atom.id === owner.atomId)) continue;
    const firstHolder = before.pages.find(page => page.objects.some(object => object.type === "molecule" && object.id === owner.objectId));
    if (firstHolder?.id !== pageId) continue;
    seen.add(owner.objectId);
    keys.push({ pageId, moleculeId: owner.objectId });
  }
  return keys;
}

/**
 * The commit policy of a delete (`"delete"`), an eraser click or sweep (`"erase"`) or a Cut
 * (`"cut"`): `structureEditChemistry`, so every molecule the delete removed or structurally edited
 * may change, plus the surviving owners of the marks it removed (`electronMarkOwnerKeys`), so a
 * mark-only delete is always accepted. Every other molecule, every molecule on another page included,
 * is checked. The owners are named by id, which the guard resolves on the first page holding that id:
 * an owner sharing its id with a molecule on an earlier page is not named, and a delete of its mark is
 * refused (object ids reused across pages are a known limit, 1.3).
 */
export function deleteCommitChemistry(
  operation: "delete" | "erase" | "cut",
  before: ChemDraftDocument,
  next: ChemDraftDocument
): CommitChemistryPolicy {
  const moleculeIds = [...new Set(electronMarkOwnerKeys(before, next).map(key => key.moleculeId))];
  return structureEditChemistry(operation, moleculeIds);
}

/** The ids of `before` held by an object on more than one page. */
function reusedObjectIds(before: ChemDraftDocument): (id: string) => boolean {
  const pagesById = new Map<string, Set<string>>();
  for (const page of before.pages) {
    for (const object of page.objects) {
      const pages = pagesById.get(object.id);
      if (pages) pages.add(page.id);
      else pagesById.set(object.id, new Set([page.id]));
    }
  }
  return id => (pagesById.get(id)?.size ?? 0) > 1;
}

/**
 * Why a delete must be refused because it targets an object whose id is reused, or undefined.
 * Every delete removes or edits by id, and `removeObject` resolves an id in document order, so a
 * delete of an object whose id is also an object on another page can remove or edit that other
 * page's object instead, and silently change the charge of its owner there (object ids reused across
 * pages are a known limit, 1.3; AGENTS.md section 7). The delete's targets are read from the drawing:
 * every object of `before` whose id is held on more than one page and which is gone from, or differs
 * on, its page of `next` (compared by content: the patch engine copies every page of a document it
 * did not produce). The marks a delete removes with their atoms never have a reused id
 * (`withOwnedElectronMarksRemoved` keeps those), so only the objects the delete itself targeted are
 * named. A delete whose ids are all held on one page each returns undefined without comparing.
 */
export function reusedTargetIdRefusal(operation: string, before: ChemDraftDocument, next: ChemDraftDocument): string | undefined {
  if (before === next || before.pages.length < 2) return undefined;
  const reused = reusedObjectIds(before);
  const nextPages = new Map(next.pages.map(page => [page.id, page]));
  for (const page of before.pages) {
    const nextObjects = nextPages.get(page.id)?.objects;
    if (nextObjects === page.objects) continue;
    for (const object of page.objects) {
      if (!reused(object.id)) continue;
      const kept = nextObjects?.find(candidate => candidate.id === object.id);
      if (kept !== undefined && sameValue(object, kept)) continue;
      return `Cannot ${operation} without changing chemistry: object "${object.id}" shares its id with an object on another page`;
    }
  }
  return undefined;
}

/**
 * Why a delete must be refused because it keeps an owned mark whose id is reused, or undefined.
 * `withOwnedElectronMarksRemoved` leaves in place a mark whose id is also an object on another page
 * (removing it by id could remove that other object; object ids reused across pages are a known
 * limit, 1.3). When such a mark's owner on its page of `before`, by the commit's owner rule
 * (`committedElectronMarkAssignments`), is an atom gone from the same molecule on the same page of
 * `next`, the kept mark is orphaned, and commit normalization could hand it to a neighbouring atom:
 * refusing is the only outcome that changes no chemistry silently (AGENTS.md section 7). Every other
 * delete returns undefined. Pure; only pages holding an electron mark with a reused id are read.
 */
export function keptReusedIdMarkRefusal(operation: string, before: ChemDraftDocument, next: ChemDraftDocument): string | undefined {
  if (before === next || before.pages.length < 2) return undefined;
  const reused = reusedObjectIds(before);
  const nextPages = new Map(next.pages.map(page => [page.id, page]));
  for (const page of before.pages) {
    if (!page.objects.some(object => object.type === "electron-mark" && reused(object.id))) continue;
    const nextPage = nextPages.get(page.id);
    if (!nextPage || nextPage.objects === page.objects) continue;
    const owners = committedElectronMarkAssignments(page).anchorByMarkId;
    for (const object of page.objects) {
      if (object.type !== "electron-mark" || !reused(object.id)) continue;
      if (!nextPage.objects.some(candidate => candidate.type === "electron-mark" && candidate.id === object.id)) continue;
      const owner = owners.get(object.id);
      if (!owner) continue;
      const survivor = nextPage.objects.find(candidate => candidate.type === "molecule" && candidate.id === owner.objectId);
      if (survivor?.type === "molecule" && survivor.atoms.some(atom => atom.id === owner.atomId)) continue;
      return `Cannot ${operation} without changing chemistry: charge mark "${object.id}" shares its id with an object on another page`;
    }
  }
  return undefined;
}

const GUARD_REFUSAL =/^Cannot (.+?) without changing the chemistry of molecule "(.*?)": ([\s\S]*)$/;

/**
 * The status line for a refused delete: the guard's `Cannot <op> without changing the chemistry of
 * molecule "<m>": <detail>` read as `Cannot <op> without changing chemistry: ` and the detail naming
 * its atom, bond or molecule (`atom "<a>" of molecule "<m>" …`, `bond "<b>" of molecule "<m>" …`,
 * `molecule "<m>" …` for `it …`, and `molecule "<m>": <detail>` for any other detail). Any other
 * message, the two stereo-engine messages included, is returned unchanged; a trailing ` (and N more)`
 * is kept.
 */
export function chemistryEditRefusalText(message: string): string {
  const match = GUARD_REFUSAL.exec(message);
  if (!match) return message;
  const [, operation, moleculeId, detail] = match as unknown as [string, string, string, string];
  const molecule = `molecule "${moleculeId}"`;
  const part = /^its (atom|bond) ("(?:.*?)") ([\s\S]*)$/.exec(detail);
  const it = /^it ([\s\S]*)$/.exec(detail);
  const named = part ? `${part[1]} ${part[2]} of ${molecule} ${part[3]}`
    : it ? `${molecule} ${it[1]}`
      : `${molecule}: ${detail}`;
  return `Cannot ${operation} without changing chemistry: ${named}`;
}
