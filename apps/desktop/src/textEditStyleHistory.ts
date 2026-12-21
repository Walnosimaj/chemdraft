import { applyPatch, type ChemDraftDocument, type DocumentObject, type TextObject } from "@chemdraft/chem-core";
import { phase4Timestamp } from "@chemdraft/document-workflow-core";

/**
 * Undo and Redo for formatting made while a text box is open in its editor (text-edit-undo-skips-font-size).
 *
 * Formatting in an open editor amends the edit, as a keystroke does: it is no document Undo entry of its own, and the
 * textarea's native undo holds only characters, so Cmd/Ctrl+Z in the box used to leave a new font size in place
 * until the box was closed. Each formatting change made in the editor is recorded here as the box just before and
 * just after it. Undo in the editor takes the newest one back while the box is still exactly as that change left it
 * (nothing typed, resized or formatted since); otherwise the key goes on to the textarea's own text undo, as before.
 * Redo is the mirror image. The text is never touched: a step applies only while the text is the one it was made on,
 * and it restores the box's frame, style and runs exactly as recorded.
 */
export interface TextEditStyleStep {
  before: TextObject;
  after: TextObject;
}

export interface TextEditStyleHistory {
  objectId: string;
  /** The document the edit is in (`documentIdentity`): a document opened or replaced since makes every step stale. */
  documentIdentity: number;
  undo: readonly TextEditStyleStep[];
  redo: readonly TextEditStyleStep[];
}

function sameValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (typeof left !== "object" || typeof right !== "object" || left === null || right === null) return false;
  if (Array.isArray(left) !== Array.isArray(right)) return false;
  const leftKeys = Object.keys(left).filter(key => (left as Record<string, unknown>)[key] !== undefined);
  const rightKeys = Object.keys(right).filter(key => (right as Record<string, unknown>)[key] !== undefined);
  return leftKeys.length === rightKeys.length && leftKeys.every(key =>
    sameValue((left as Record<string, unknown>)[key], (right as Record<string, unknown>)[key]));
}

/** Whether two states of one text box are the same box: text, runs, style and frame. */
export function sameTextBoxState(left: TextObject, right: TextObject): boolean {
  return sameValue(left, right);
}

/**
 * Whether `next` differs from `current` in the text object `objectId` only: a formatting change of the open box,
 * never one that also reached another object (several selected boxes), which this history could not take back.
 */
export function onlyTextObjectChanged(current: ChemDraftDocument, next: ChemDraftDocument, objectId: string): boolean {
  if (current.pages.length !== next.pages.length) return false;
  return next.pages.every((page, index) => {
    const before = current.pages[index];
    if (!before || before.objects.length !== page.objects.length) return false;
    return page.objects.every((object, at) => {
      const previous: DocumentObject | undefined = before.objects[at];
      return previous?.id === object.id && (object.id === objectId ? object.type === "text" : previous === object);
    });
  });
}

/** The history with one more formatting step of `objectId`; a new step clears Redo. An unchanged box records nothing. */
export function recordTextEditStyleStep(
  history: TextEditStyleHistory | undefined,
  objectId: string,
  documentIdentity: number,
  before: TextObject,
  after: TextObject
): TextEditStyleHistory | undefined {
  if (sameTextBoxState(before, after)) return history;
  const kept = history?.objectId === objectId && history.documentIdentity === documentIdentity ? history.undo : [];
  return { objectId, documentIdentity, undo: [...kept, { before, after }], redo: [] };
}

/**
 * The box state Undo or Redo in the open editor puts back, and the history after it; undefined when the newest step
 * does not apply to the box as it is now (`present`), so the key belongs to the textarea's own text history.
 */
export function textEditStyleHistoryStep(
  history: TextEditStyleHistory | undefined,
  direction: "undo" | "redo",
  objectId: string,
  documentIdentity: number,
  present: TextObject | undefined
): { restore: TextObject; history: TextEditStyleHistory } | undefined {
  if (!history || !present || history.objectId !== objectId || history.documentIdentity !== documentIdentity) return undefined;
  const from = direction === "undo" ? history.undo : history.redo;
  const step = from.at(-1);
  if (!step || !sameTextBoxState(present, direction === "undo" ? step.after : step.before)) return undefined;
  const rest = from.slice(0, -1);
  return direction === "undo"
    ? { restore: step.before, history: { ...history, undo: rest, redo: [...history.redo, step] } }
    : { restore: step.after, history: { ...history, redo: rest, undo: [...history.undo, step] } };
}

/** `document` with text object `objectId` put back to `state`'s frame, style and runs, exactly. */
export function restoreTextEditStyleState(document: ChemDraftDocument, objectId: string, state: TextObject): ChemDraftDocument {
  const { x, y, width, height, rotation, style, spans, text } = state;
  return applyPatch(document, {
    op: "updateObject",
    objectId,
    changes: { x, y, width, height, rotation, style, spans, text }
  }, { now: phase4Timestamp });
}
