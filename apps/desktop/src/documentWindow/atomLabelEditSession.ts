import { atomDisplayLabel, nativeRelabelElementAndCharge, nativeTypedLabelSetsCharge } from "@chemdraft/layout-engine";
import { nativeDrawingStyleFromObjectStyle, type ChemDraftDocument, type MoleculeAtom, type MoleculeObject } from "@chemdraft/chem-core";
import {
  type AtomLabelDraftState, atomLabelDraftChargeChangedOutside, atomLabelDraftChargeChangedStatus, atomLabelDraftWriteCharge,
  documentOwnsAtomLabelDraft, restoreAtomLabelDraft
} from "../atomLabelDraft";
import {
  type NativeMoleculeDeleteTarget, atomLabelEditKeepsStartingLabel, chargedAtomRelabelRefusal, commitNativeAtomLabelTarget,
  finishNativeAtomLabelEdit, normalizeNativeAtomElementLabel
} from "../documentWorkflow";
import { findDocumentObject } from "./documentLookup";
import type { NativeMoleculeSelectionPart } from "./types/selectionTypes";

export type AtomLabelEditState = AtomLabelDraftState & {
  beforeAtom: MoleculeAtom;
  beforeMolecule: MoleculeObject;
  continuesHotkey: boolean;
  hotkeyUndoDocument?: ChemDraftDocument;
  /** Shared between keys so a superseding external label also owns the close selection. */
  cancellation: { superseded?: boolean };
  /**
   * Shared between keys, like `cancellation`. `start` is the document present when the edit began;
   * `draft` the one its last keystroke installed. While the present document is still `draft`,
   * Escape puts `start` back exactly (an older file's stray marks stay unattached). Anything else
   * writing the document meanwhile clears both, and Escape takes the ordinary draft restore.
   */
  escapeRestore?: { start?: ChemDraftDocument; draft?: ChemDraftDocument };
  saveRevision: number;
  /** Render-only attachment target; keyboard ownership remains on atomId. */
  previewAtomId?: string;
  objectId: string;
  atomId: string;
  initialElement: string;
  initialLiteral: boolean;
  /**
   * The atom's formal charge before the edit. A draft typed with a charge ("Zn2+") sets it; a draft
   * with none (typed, or with its charge deleted again) puts this one back.
   */
  initialFormalCharge: number;
  /**
   * The label's recorded bond side before the edit. Each keystroke relabels the atom and so drops
   * it; cancelling puts it back with the label, so a cancelled edit changes nothing, even on a
   * molecule turned round since the label was written.
   */
  initialLabelBondSide?: MoleculeAtom["labelBondSide"];
  /**
   * The document and history position the session began in. Its close writes the label back only
   * into that same document and history line — never into a file opened since, or the state an
   * undo or redo landed on.
   */
  documentIdentity: number;
  historyNavigation: number;
  draft: string;
  /**
   * The atom's label the editor opened showing, selected (`atomLabelEditOpeningText`), while nothing has been typed;
   * the first keystroke clears it. A close with it still set changes nothing, so Enter on the untouched label keeps
   * it exactly as Escape does (owner decision 2026-12-18: the label editor reopens showing the current label,
   * selected). Typing, even the same text again, is typed text as before. An editor that opened blank (no label shown)
   * holds "" here until its first keystroke; only an opening that brought a typed draft (a hotkey) has none.
   */
  openedText?: string;
  /**
   * The selection in force before the edit selected the atom. A deliberate hover close restores
   * it exactly; a blur-ended edit excludes the edited molecule to avoid stray single-key hotkeys.
   */
  selectionBefore: {
    objectIds: readonly string[];
    nativeParts: readonly NativeMoleculeSelectionPart[];
  };
};
/**
 * How an atom-label edit ended. "commit" is a deliberate Enter or Tab; "blur" is focus leaving the
 * editor, which can happen mid-word (a click elsewhere, another window taking focus).
 */
export type AtomLabelFinishReason = "commit" | "blur";
export type AtomLabelEditOptions = {
  /** The draft the editor opens with; left out, the atom's current label, selected (`atomLabelEditOpeningText`). */
  draft?: string;
  beforeAtom?: MoleculeAtom;
  beforeMolecule?: MoleculeObject;
  hotkeyChanged?: boolean;
  hotkeyUndoDocument?: ChemDraftDocument;
  saveRevision?: number;
};

export function documentHasAtomLabelDraft(document: ChemDraftDocument, state: AtomLabelEditState): boolean {
  const object = findDocumentObject(document, state.objectId);
  const atom = object?.type === "molecule" ? object.atoms.find(a => a.id === state.atomId) : undefined;
  // An isotope refusal, or a refused charged label (`chargedAtomRelabelRefusal`), keeps the original
  // atom as the preview while the editor still owns it; its close still reports the refusal.
  const refusedDraft = atom?.isotope !== undefined ||
    (atom !== undefined && object?.type === "molecule" && chargedAtomRelabelRefusal(atom, object, state.draft, document.pages[0]) !== undefined);
  return (atom?.labelLiteral === true && (!state.draft.trim() || atom.element === normalizeNativeAtomElementLabel(state.draft) ||
    atom.element === nativeRelabelElementAndCharge(state.draft, state.initialFormalCharge).element)) ||
    (refusedDraft && documentOwnsAtomLabelDraft(document, state));
}

/**
 * The text the label editor opens showing on `atom` (owner decision 2026-12-18): its stored label, which is what was
 * typed for a typed label ("OH", "OMe") and the element symbol otherwise, whenever the drawing shows a label for it.
 * A plain carbon drawn with no label opens empty, as it always did. The editor sizes itself to this text
 * (`atomLabelEditorWidth`) and selects all of it, so typing replaces it.
 */
export function atomLabelEditOpeningText(molecule: MoleculeObject, atom: MoleculeAtom): string {
  return atomDisplayLabel(atom, molecule.bonds, nativeDrawingStyleFromObjectStyle(molecule.style), molecule.atoms) === undefined
    ? "" : atom.element;
}

/**
 * Nothing has been typed: the editor still shows the label it opened showing (`openedText`), or is still blank when it
 * opened blank (a plain carbon, or a stored label that is hidden). Every close of such a
 * session (Enter, Escape, blur, and a Save or other flush while it is open) leaves the document exactly as it is: no
 * restoration of the starting label, no relabel and no normalization, which could re-record a side-dependent label
 * ("SCN"), attach a loose charge sign to the atom, or rewrite an imported label's stored visibility, with no Undo entry.
 */
export function atomLabelEditUntouched(state: AtomLabelEditState): boolean {
  return state.openedText !== undefined && state.draft === state.openedText;
}

/** The session's starting label, without its charge: see `atomLabelEditWriteStart` for the charge. */
function atomLabelEditStart(state: AtomLabelEditState) {
  return { element: state.initialElement, literal: state.initialLiteral, labelBondSide: state.initialLabelBondSide };
}

/**
 * The session's start as a draft write or the close passes it on (`applyNativeAtomLabelDraft`,
 * `finishNativeAtomLabelEdit`): its charge is the one an uncharged draft leaves, which keeps a charge
 * another edit set while the draft was open (`atomLabelDraftWriteCharge`).
 */
export function atomLabelEditWriteStart(current: ChemDraftDocument, state: AtomLabelEditState) {
  return { ...atomLabelEditStart(state), ...atomLabelDraftWriteCharge(current, state, state.initialFormalCharge) };
}

export function atomLabelEditKeepsStartingText(state: AtomLabelEditState): boolean {
  return normalizeNativeAtomElementLabel(state.draft) === state.initialElement &&
    atomLabelEditKeepsStartingLabel(atomLabelEditStart(state));
}

/** The same close decision for the editor and every flush; never mutates the session. */
export function finishedAtomLabelDraft(current: ChemDraftDocument, state: AtomLabelEditState) {
  const target = { objectId: state.objectId, kind: "atom" as const, atomId: state.atomId, distanceToPointer: 0 };
  // Untouched: before the starting-label restoration below, which an untouched side-dependent label would enter.
  if (atomLabelEditUntouched(state)) return { baseline: current, document: current, target };
  const baseline = restoreAtomLabelDraft(current, state);
  // The recorded/side-dependent starting label wins before considering an attachment.
  if (atomLabelEditKeepsStartingText(state)) {
    // Its charge is judged against the document the draft last wrote (`current`), not the baseline.
    return { baseline, document: finishNativeAtomLabelEdit(baseline, target, atomLabelEditWriteStart(current, state)), target };
  }
  // Ordinary labels still go through the typed relabel decision (C/N can become literal). An empty draft leaves the
  // atom as it was.
  const unchanged = !state.draft.trim();
  // A draft that sets the charge (a typed charge, "Zn2+" or "NH3+", or a spelled group with no charge,
  // "OH", which makes the atom neutral) never writes it over a charge another edit set on the atom since
  // the draft last wrote it: the close is refused and the atom left as Cancel leaves it, its label as
  // before the edit and the other edit's charge kept. Drafts that set no charge ("N", "O", "OMe") keep
  // that charge anyway (`atomLabelDraftWriteCharge`).
  if (!unchanged && nativeTypedLabelSetsCharge(state.draft) &&
    atomLabelDraftChargeChangedOutside(current, state)) {
    return {
      baseline, document: baseline, target,
      message: atomLabelDraftChargeChangedStatus, refusal: atomLabelDraftChargeChangedStatus
    };
  }
  return { baseline, ...(unchanged ? { document: baseline, target } : commitNativeAtomLabelTarget(baseline, target, state.draft, {
    literal: true, beforeAtom: state.beforeAtom, beforeMolecule: state.beforeMolecule, replaceElement: true
  })) };
}

/** A native palette/popover deactivates the document; that blur does not finish an inline edit. */
export function inlineEditorBlurEndsEdit(editor: HTMLElement): boolean {
  return editor.ownerDocument.hasFocus();
}

export const textToIonUndoLabel = "Convert Text to Ion";

export function atomLabelUndoLabel(
  sourceDocument: ChemDraftDocument,
  resultTarget: NativeMoleculeDeleteTarget | undefined,
  label: string,
  relabelUndoLabel = "Edit Atom Label"
): string {
  const sourceObject = resultTarget?.kind === "atom"
    ? findDocumentObject(sourceDocument, resultTarget.objectId)
    : undefined;
  if (resultTarget?.kind === "atom" && !sourceObject) return textToIonUndoLabel;
  const attachedSubstituent = sourceObject?.type === "molecule" && resultTarget?.kind === "atom" &&
    !sourceObject.atoms.some((atom) => atom.id === resultTarget.atomId);
  return attachedSubstituent
    ? `Add ${normalizeNativeAtomElementLabel(label)} substituent`
    : relabelUndoLabel;
}
