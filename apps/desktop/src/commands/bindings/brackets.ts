import type { ChemDraftDocument, DocumentHistory } from "@chemdraft/chem-core";
import { bracketRepeatUnitStatus, selectedBracketPair, toggleBracketRepeatUnit } from "../../bracketCommands";
import type { CommandSpec } from "../../commands";
import type { CommitChemistryPolicy } from "../../commitChemistryGuard";
import type { AtomLabelEditState } from "../../documentWindow/atomLabelEditSession";
import type { NativeMoleculeSelectionPart } from "../../documentWindow/types/selectionTypes";
import type { commitWithPageFit } from "../../pageEnlargement";
import type { RegisterCoreCommand } from "./types";

export interface BracketCommandContext {
  bracketActions: CommandSpec[];
  selectedNativeMoleculePartsRef: { current: NativeMoleculeSelectionPart[] };
  documentRef: { current: ChemDraftDocument };
  documentHistoryRef: { current: DocumentHistory };
  repeatUnitHistorySelectionsRef: { current: WeakMap<ChemDraftDocument, NativeMoleculeSelectionPart[]> };
  setSelectedNativeMoleculeParts: (
    next: NativeMoleculeSelectionPart[] |
      ((current: NativeMoleculeSelectionPart[]) => NativeMoleculeSelectionPart[])
  ) => void;
  setStatus: (message: string) => void;
  commitDocumentChangeWithPageFit: (
    update: ChemDraftDocument | ((current: ChemDraftDocument) => ChemDraftDocument),
    label?: string,
    onCommit?: NonNullable<Parameters<typeof commitWithPageFit>[3]>["onCommit"],
    assertFinalDocument?: (document: ChemDraftDocument) => ChemDraftDocument | void,
    chemistry?: CommitChemistryPolicy,
    stillCurrent?: () => boolean,
    write?: boolean
  ) => boolean;
  commitDocumentChange: (
    nextDocumentOrUpdate: ChemDraftDocument | ((current: ChemDraftDocument) => ChemDraftDocument),
    undoLabel?: string | ((before: ChemDraftDocument, after: ChemDraftDocument) => string),
    textCheckpointed?: boolean,
    assertFinalDocument?: (document: ChemDraftDocument) => ChemDraftDocument | void,
    chemistry?: CommitChemistryPolicy,
    write?: boolean
  ) => boolean;
  clearScheduledTextEditorFocus: () => void;
  setActiveTextEditObjectId: (
    next: string | undefined | ((current: string | undefined) => string | undefined)
  ) => void;
  setActiveAtomLabelEdit: (
    next: AtomLabelEditState | undefined |
      ((current: AtomLabelEditState | undefined) => AtomLabelEditState | undefined)
  ) => void;
  activeDocumentTabIdRef: { current: string };
  bracketLabelEditRef: { current: { objectId: string; tabId: string } | undefined };
  setBracketLabelEdit: (
    next: { objectId: string; tabId: string } | undefined |
      ((current: { objectId: string; tabId: string } | undefined) => { objectId: string; tabId: string } | undefined)
  ) => void;
}

export function registerBracketCommands(
  register: RegisterCoreCommand,
  context: BracketCommandContext
): void {
  const {
    bracketActions, selectedNativeMoleculePartsRef, documentRef, documentHistoryRef, repeatUnitHistorySelectionsRef,
    setSelectedNativeMoleculeParts, setStatus, commitDocumentChangeWithPageFit, commitDocumentChange,
    clearScheduledTextEditorFocus, setActiveTextEditObjectId, setActiveAtomLabelEdit, activeDocumentTabIdRef,
    bracketLabelEditRef, setBracketLabelEdit
  } = context;
  bracketActions.forEach(action => register(action, () => {
    if (action.id === "bracket.repeatUnit.toggle") {
      const parts = selectedNativeMoleculePartsRef.current;
      const nextDocument = toggleBracketRepeatUnit(documentRef.current, parts);
      const finish = (committed: ChemDraftDocument) => {
        if (parts.length) {
          const { past, present } = documentHistoryRef.current;
          const before = past.at(-1);
          if (before) repeatUnitHistorySelectionsRef.current.set(before, parts);
          repeatUnitHistorySelectionsRef.current.set(present, []);
        }
        setSelectedNativeMoleculeParts([]);
        setStatus(bracketRepeatUnitStatus(committed));
      };
      if (parts.length) commitDocumentChangeWithPageFit(nextDocument, action.title, finish);
      else if (commitDocumentChange(nextDocument, action.title)) finish(nextDocument);
    } else {
      const closing = selectedBracketPair(documentRef.current).find(object => object.side === "close");
      if (closing) {
        clearScheduledTextEditorFocus();
        setActiveTextEditObjectId(undefined);
        setActiveAtomLabelEdit(undefined);
        const tabId = activeDocumentTabIdRef.current;
        const edit = { objectId: closing.id, tabId };
        bracketLabelEditRef.current = edit;
        setBracketLabelEdit(edit);
      }
    }
  }));
}
