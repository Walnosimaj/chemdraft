import type { ChemDraftDocument, DocumentObject } from "@chemdraft/chem-core";
import {
  type ChemDraftSelectionClipboardPayload, committedNormalForm, deleteClipboardSelection
} from "../../documentWorkflow";

/** What a delete does to a drawing: every object it removes or changes, keyed by page and id, and how many it adds per page. */
interface DeleteEffect {
  removed: Map<string, DocumentObject>;
  changed: Map<string, DocumentObject>;
  addedByPage: Map<string, number>;
}

const objectKey = (pageId: string, objectId: string) => `${pageId}\u0000${objectId}`;

function objectsByKey(document: ChemDraftDocument): Map<string, DocumentObject> {
  const byKey = new Map<string, DocumentObject>();
  for (const page of document.pages) {
    for (const object of page.objects) {
      const key = objectKey(page.id, object.id);
      if (!byKey.has(key)) byKey.set(key, object);
    }
  }
  return byKey;
}

function sameObject(a: DocumentObject | undefined, b: DocumentObject | undefined): boolean {
  return a === b || (a !== undefined && b !== undefined && JSON.stringify(a) === JSON.stringify(b));
}

/** `before` and `after` in committed normal form, so what commit normalization would remove or change is counted too. */
function deleteEffect(before: ChemDraftDocument, after: ChemDraftDocument): DeleteEffect {
  const beforeObjects = objectsByKey(before);
  const afterObjects = objectsByKey(after);
  const removed = new Map<string, DocumentObject>();
  const changed = new Map<string, DocumentObject>();
  for (const [key, object] of beforeObjects) {
    const next = afterObjects.get(key);
    if (!next) removed.set(key, object);
    else if (!sameObject(object, next)) changed.set(key, object);
  }
  const addedByPage = new Map<string, number>();
  for (const page of after.pages) {
    const added = page.objects.filter(object => !beforeObjects.has(objectKey(page.id, object.id))).length;
    if (added) addedByPage.set(page.id, added);
  }
  return { removed, changed, addedByPage };
}

function deleteEffectOf(
  document: ChemDraftDocument, payload: ChemDraftSelectionClipboardPayload, wholeObjectIds: readonly string[]
): { next: ChemDraftDocument; effect: DeleteEffect } {
  const next = deleteClipboardSelection(document, payload, wholeObjectIds);
  if (next === document) return { next, effect: { removed: new Map(), changed: new Map(), addedByPage: new Map() } };
  return { next, effect: deleteEffect(committedNormalForm(document), committedNormalForm(next)) };
}

function sameEntries(copied: Map<string, DocumentObject>, live: Map<string, DocumentObject>): boolean {
  if (copied.size !== live.size) return false;
  for (const [key, object] of copied) {
    if (!live.has(key) || !sameObject(object, live.get(key))) return false;
  }
  return true;
}

/**
 * The delete half of a Cut, judged against the drawing its clipboard write copied (`copied`). The delete
 * expands its targets (an arrow's attached labels, groups, electron marks; commit normalization's own
 * removals and changes) on `live`, the drawing it would commit to; it may go ahead only when that expansion
 * removes and changes exactly the objects, each exactly as it was copied, that the same delete would remove
 * and change on `copied`. A dependent attached or detached during the write, or a group or mark the delete
 * would dissolve or change that is not as it was copied, refuses it (`undefined`): nothing is deleted that
 * was never copied. Otherwise returns the document to commit (`live` itself when the delete changes nothing).
 */
export function cutDeleteFromCopiedDrawing(
  copied: ChemDraftDocument,
  live: ChemDraftDocument,
  payload: ChemDraftSelectionClipboardPayload,
  wholeObjectIds: readonly string[]
): ChemDraftDocument | undefined {
  const liveDelete = deleteEffectOf(live, payload, wholeObjectIds);
  if (copied === live) return liveDelete.next;
  const copiedEffect = deleteEffectOf(copied, payload, wholeObjectIds).effect;
  const liveEffect = liveDelete.effect;
  if (!sameEntries(copiedEffect.removed, liveEffect.removed) || !sameEntries(copiedEffect.changed, liveEffect.changed)) return undefined;
  if (copiedEffect.addedByPage.size !== liveEffect.addedByPage.size) return undefined;
  for (const [pageId, count] of copiedEffect.addedByPage) {
    if (liveEffect.addedByPage.get(pageId) !== count) return undefined;
  }
  return liveDelete.next;
}
