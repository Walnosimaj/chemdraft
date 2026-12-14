import type { ChemDraftDocument, DocumentHistory } from "@chemdraft/chem-core";
import { recordHistoryEntry } from "../documentHistoryBudget";

export interface ParkedTabSnapshot { readonly history: DocumentHistory; readonly file: { readonly dirty: boolean } }
export interface ParkedTabStore<S extends ParkedTabSnapshot> {
  isShowing(tabId: string): boolean;
  read(tabId: string): S | undefined;
  write(tabId: string, snapshot: S): void;
  notifyUserEdit(tabId: string): void;
  markNonPristine(tabId: string): void;
  requestAutosave(): void;
}
export type ParkedHistoryChange =
  | { readonly entry: ChemDraftDocument; readonly present: ChemDraftDocument }
  | { readonly update: (history: DocumentHistory) => DocumentHistory };
export type ParkedTabFields<S extends ParkedTabSnapshot> = Partial<Omit<S, "history" | "file">>;
export interface ParkedTabWriteRules {
  readonly notifyUserEdit: boolean;
  /** Marks the tab non-pristine and requests the tab-strip render: unsaved marker and session autosave. */
  readonly announce: boolean;
}
export const DIALOG_PARKED_WRITE: ParkedTabWriteRules = { notifyUserEdit: true, announce: true };
/** The assistant's write marks the parked tab unsaved and requests autosave, but is not logged as the user's own edit. */
export const ASSISTANT_PARKED_WRITE: ParkedTabWriteRules = { notifyUserEdit: false, announce: true };
export type ParkedTabWriteOutcome = "written" | "unchanged" | "showing" | "missing";
export const PARKED_TAB_WRITE_REFUSALS = {
  showing: "The drawing is now showing; the change was not applied. Try again.",
  missing: "The originating drawing is unavailable."
} as const;

export function writeParkedTabHistory<S extends ParkedTabSnapshot>(store: ParkedTabStore<S>, tabId: string,
  change: ParkedHistoryChange, fields: ParkedTabFields<S>, rules: ParkedTabWriteRules): ParkedTabWriteOutcome {
  if (store.isShowing(tabId)) return "showing";
  const snapshot = store.read(tabId);
  if (!snapshot) return "missing";
  if (rules.notifyUserEdit) store.notifyUserEdit(tabId);
  const history = "update" in change ? change.update(snapshot.history)
    : recordHistoryEntry(snapshot.history, change.entry, change.present);
  if (history === snapshot.history) return "unchanged";
  store.write(tabId, { ...snapshot, history, file: { ...snapshot.file, dirty: true }, ...fields });
  if (rules.announce) {
    store.markNonPristine(tabId);
    store.requestAutosave();
  }
  return "written";
}

export function requireParkedTabWrite(outcome: ParkedTabWriteOutcome): "written" | "unchanged" {
  if (outcome === "showing" || outcome === "missing") throw new Error(PARKED_TAB_WRITE_REFUSALS[outcome]);
  return outcome;
}
