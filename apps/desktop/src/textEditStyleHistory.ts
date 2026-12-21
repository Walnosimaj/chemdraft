import { applyPatch, type ChemDraftDocument, type DocumentObject, type TextObject } from "@chemdraft/chem-core";
import { phase4Timestamp } from "@chemdraft/document-workflow-core";

/**
 * Undo and Redo for formatting made while a text box is open in its editor (text-edit-undo-skips-font-size).
 *
 * Formatting in an open editor amends the edit, as a keystroke does: it is no document Undo entry of its own, and the
 * textarea's native undo holds only characters, so Cmd/Ctrl+Z in the box used to leave a new font size in place
 * until the box was closed. Each formatting change made in the editor is recorded here, in order, as the box just
 * before and just after it.
 *
 * The steps are ordered against the textarea's own text history by the input events it reports, never by comparing
 * the box's value (a size change, a character deleted and typed again, matched the box again and let Undo take the
 * size back over the newer typing):
 * - Ordinary typing (any input that is not the textarea's own `historyUndo` or `historyRedo`) is a new edit. It
 *   clears formatting Redo, and it ends in-editor Undo of the formatting made before it: the browser groups typing
 *   into native undo steps of its own choosing, so no count of input events says when native undo has gone back past
 *   that typing. Those formatting steps stay in the box, and in the edit's one document Undo entry when it closes.
 * - The textarea's `historyUndo` and `historyRedo` are one native step each, so they are counted exactly: Undo of a
 *   formatting step, then Undo of the typing before it (native), then Redo of that typing (native), then Redo of the
 *   formatting step, in that order. A native step that would cross a formatting step still in effect (or still to be
 *   redone) means the two histories no longer line up, and the formatting steps are dropped.
 *
 * A step applies only while the box is still exactly as that step left it (text, runs, style and frame), and puts it
 * back exactly as recorded.
 */
export interface TextEditStyleStep {
  before: TextObject;
  after: TextObject;
}

export interface TextEditStyleHistory {
  objectId: string;
  /** The document the edit is in (`documentIdentity`): a document opened or replaced since makes every step stale. */
  documentIdentity: number;
  /** The formatting steps in the order they were made; the first `applied` of them are in effect. */
  steps: readonly TextEditStyleStep[];
  applied: number;
  /**
   * Native text undo steps taken since no formatting step was in effect: the typing before the first step that the
   * textarea took back. Native Redo gives each back before formatting Redo applies again.
   */
  textUndone: number;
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

/**
 * Whether the document a formatting change installed (`installed`, after commit normalization) changes nothing the
 * change itself (`proposed`, made from `current`) did not: every object the proposal left alone is installed as it
 * was, except text that only moved with its arrow's conditions stack. A molecule, an electron mark (a loose charge
 * sign included) or any other object normalization changed means the formatting would also change chemistry or
 * drawing, and it is refused (formatting-undo-attaches-charge).
 */
export function formattingInstalledOnlyItsOwnChanges(
  current: ChemDraftDocument, proposed: ChemDraftDocument, installed: ChemDraftDocument
): boolean {
  if (current.pages.length !== installed.pages.length || current.pages.length !== proposed.pages.length) return false;
  return installed.pages.every((page, index) => {
    const before = current.pages[index]!;
    const asked = proposed.pages[index]!;
    if (before.objects.length !== page.objects.length || asked.objects.length !== page.objects.length) return false;
    return page.objects.every((object, at) => {
      const previous = before.objects[at]!;
      if (previous.id !== object.id || asked.objects[at]!.id !== object.id) return false;
      if (asked.objects[at] !== previous || object === previous) return true;
      if (sameValue(object, previous)) return true;
      // A reaction's conditions text restacked beside the formatted box: moved, nothing else.
      const placeless = (text: TextObject) => ({ ...text, x: 0, y: 0, arrowAttachment: undefined });
      return object.type === "text" && previous.type === "text" && sameValue(placeless(object), placeless(previous));
    });
  });
}

/**
 * The document the close of an open text box records as its edit, and each checkpoint of that edit
 * (text-close-attaches-charge). `installed` is the present as the edit's typing and formatting installed it, each step
 * normalized and validated as it landed (`replacePresentDocument`; a formatting step keeps stored electron marks where
 * they are). Commit normalization of the whole drawing again (`normalized`) is kept only while it changes nothing but
 * the edited box `objectId`; otherwise the close records `installed` as it is. So closing the box never attaches a loose
 * charge sign that its formatting kept loose, nor changes any other object's marks or charges, and the box itself is
 * still the normalized box every step installed.
 *
 * The edited box is the one object exempt, at its own place: the object the editor resolves `objectId` to (the first with
 * that id in page order, as `findDocumentObject` and `updateObject` do), at that page and position, and only while it
 * is a text object both as installed and as normalized. Object ids are unique per page only, so another page's object
 * with the same id (a molecule whose atom normalization would charge from a legacy bond-anchored sign) is never exempt
 * (text-close-exempts-by-id).
 */
export function textEditClosePresent(
  installed: ChemDraftDocument, normalized: ChemDraftDocument, objectId: string
): ChemDraftDocument {
  if (normalized === installed || installed.pages.length !== normalized.pages.length) return installed;
  const box = editedTextBoxPosition(installed, normalized, objectId);
  const onlyTheBox = normalized.pages.every((page, index) => {
    const before = installed.pages[index]!;
    return before.objects.length === page.objects.length && page.objects.every((object, at) => {
      const previous = before.objects[at]!;
      return previous.id === object.id &&
        (object === previous || sameValue(object, previous) || (box?.page === index && box.at === at));
    });
  });
  return onlyTheBox ? normalized : installed;
}

/**
 * Where the edited text box `objectId` is: the page and position of the first object with that id in `installed`, in
 * page order, when that object is text and `normalized` still has a text object with that id there. Undefined otherwise.
 */
function editedTextBoxPosition(
  installed: ChemDraftDocument, normalized: ChemDraftDocument, objectId: string
): { page: number; at: number } | undefined {
  for (const [page, { objects }] of installed.pages.entries()) {
    const at = objects.findIndex(object => object.id === objectId);
    if (at < 0) continue;
    const after = normalized.pages[page]?.objects[at];
    return objects[at]!.type === "text" && after?.id === objectId && after.type === "text" ? { page, at } : undefined;
  }
  return undefined;
}

/**
 * The history with one more formatting step of `objectId`, after the steps now in effect: a new step clears Redo,
 * and the native undo count. An unchanged box records nothing.
 */
export function recordTextEditStyleStep(
  history: TextEditStyleHistory | undefined,
  objectId: string,
  documentIdentity: number,
  before: TextObject,
  after: TextObject
): TextEditStyleHistory | undefined {
  if (sameTextBoxState(before, after)) return history;
  const kept = history?.objectId === objectId && history.documentIdentity === documentIdentity
    ? history.steps.slice(0, history.applied) : [];
  const steps = [...kept, { before, after }];
  return { objectId, documentIdentity, steps, applied: steps.length, textUndone: 0 };
}

/**
 * The history after the open editor of `objectId` reported a change of its text, of input type `inputType`
 * (`InputEvent.inputType`; a paste the editor inserts itself is ordinary input): see the module comment. Undefined
 * when no formatting step can apply in the editor any more.
 */
export function textEditStyleHistoryAfterInput(
  history: TextEditStyleHistory | undefined,
  objectId: string,
  inputType: string | undefined
): TextEditStyleHistory | undefined {
  if (!history || history.objectId !== objectId) return history;
  if (inputType === "historyUndo") {
    return history.applied === 0 && history.steps.length > 0 ? { ...history, textUndone: history.textUndone + 1 } : undefined;
  }
  if (inputType === "historyRedo") {
    return history.textUndone > 0 ? { ...history, textUndone: history.textUndone - 1 } : undefined;
  }
  return undefined;
}

/**
 * The box state Undo or Redo in the open editor puts back, and the history after it; undefined when the newest
 * change in that direction is the textarea's own text history (or nothing), so the key belongs to the textarea.
 */
export function textEditStyleHistoryStep(
  history: TextEditStyleHistory | undefined,
  direction: "undo" | "redo",
  objectId: string,
  documentIdentity: number,
  present: TextObject | undefined
): { restore: TextObject; history: TextEditStyleHistory } | undefined {
  if (!history || !present || history.objectId !== objectId || history.documentIdentity !== documentIdentity ||
    history.textUndone > 0) return undefined;
  const at = direction === "undo" ? history.applied - 1 : history.applied;
  const step = history.steps[at];
  if (!step || !sameTextBoxState(present, direction === "undo" ? step.after : step.before)) return undefined;
  return direction === "undo"
    ? { restore: step.before, history: { ...history, applied: at } }
    : { restore: step.after, history: { ...history, applied: at + 1 } };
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
