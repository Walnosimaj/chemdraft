/**
 * A write that reaches a held drag (owner decisions 3 and 3b, 2026-12-04; `installDocumentHistory` in
 * MainWindow.tsx decides when they apply). Pure: no React. Every history it returns is built by the one
 * recorder, `recordHistoryEntry`, never by hand.
 */
import type { ChemDraftDocument, DocumentHistory } from "@chemdraft/chem-core";
import { RequestWriteError } from "@chemdraft/plugin-host";
import { recordHistoryEntry } from "../documentHistoryBudget";

/** The refusal reason a `HeldPressWriteRefusal` carries beside its code ("busy"). */
export const HELD_PRESS_WRITE_REFUSAL_REASON = "held_press";

/**
 * A document write from code the user is not driving (a plugin, the assistant, an accepted proposal, a
 * paste, any write through the commit funnel) that reached a placement press the user still holds (a
 * bond, chain, ring, mark or arrow being drawn, its preview in the document). An unreleased press never
 * becomes chemistry and a write that lands is never undone (owner decision 3b, 2026-12-04, "3b by
 * refusal"), so the write is refused whole before anything changes, and the press stays held. Its `code`
 * ("busy") and `reason` (`HELD_PRESS_WRITE_REFUSAL_REASON`) identify it. Internal to the desktop app: not
 * a plugin API symbol.
 */
export class HeldPressWriteRefusal extends RequestWriteError {
  readonly reason = HELD_PRESS_WRITE_REFUSAL_REASON;
  constructor(source: string) {
    super("busy", heldPressWriteRefusalMessage(source), { reason: HELD_PRESS_WRITE_REFUSAL_REASON });
    this.name = "HeldPressWriteRefusal";
  }
}

/** "<plugin, Assistant or Another edit> could not edit while you are drawing. ..." */
export function heldPressWriteRefusalMessage(source: string): string {
  return `${source} could not edit while you are drawing. Nothing was written. Finish the drag and run it again.`;
}

/** Whether `value` is a held-press write refusal, by its typed fields only (as `isLabelEditWriteRefusal`). */
export function isHeldPressWriteRefusal(value: unknown): boolean {
  if (value instanceof HeldPressWriteRefusal) return true;
  if (typeof value !== "object" || value === null) return false;
  const { code, reason, refusal } = value as { code?: unknown; reason?: unknown; refusal?: { reason?: unknown } };
  return code === "busy" && (reason === HELD_PRESS_WRITE_REFUSAL_REASON || refusal?.reason === HELD_PRESS_WRITE_REFUSAL_REASON);
}

/**
 * The index in `history.past` of the first Undo entry `history` recorded on top of `previous`, when
 * `history` is such a write: it changed the present, left no Redo, and added entries after (what is
 * left of) the past it was given. A navigation, a whole new history and an install that records
 * nothing give `undefined`.
 */
export function firstEntryRecordedOnTop(previous: DocumentHistory, history: DocumentHistory): number | undefined {
  if (history.future.length > 0 || history.present === previous.present) return undefined;
  const known = new Set(previous.past);
  let first = history.past.length;
  while (first > 0 && !known.has(history.past[first - 1]!)) first -= 1;
  if (first === history.past.length || (first === 0 && previous.past.length > 0)) return undefined;
  return first;
}

/**
 * `previous` with `entries` recorded one after another, each entry's step ending on the next entry, the
 * last one's on `present`. Redo is dropped and the past bounded, as by every recorded write.
 */
export function recordEntriesOnto(
  previous: DocumentHistory,
  entries: readonly ChemDraftDocument[],
  present: ChemDraftDocument
): DocumentHistory {
  let next = previous;
  entries.forEach((entry, index) => {
    next = recordHistoryEntry(next, entry, entries[index + 1] ?? present);
  });
  return next;
}

type Plain = Record<string, unknown>;

function isPlain(value: unknown): value is Plain {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((item, index) => sameValue(item, b[index]));
  if (isPlain(a) && isPlain(b)) {
    const keys = Object.keys(a).filter(key => a[key] !== undefined);
    const other = Object.keys(b).filter(key => b[key] !== undefined);
    return keys.length === other.length && keys.every(key => sameValue(a[key], b[key]));
  }
  return false;
}

/** Whether two documents hold the same content, field by field (a write that changed nothing). */
export function sameDocumentContent(a: ChemDraftDocument, b: ChemDraftDocument): boolean {
  return sameValue(a, b);
}
