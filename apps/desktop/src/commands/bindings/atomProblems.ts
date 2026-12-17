import type { ChemDraftDocument, DocumentHistory } from "@chemdraft/chem-core";
import { atomProblemCommands, atomProblemSnapshot, type AtomProblemTarget } from "../../atomProblemCommands";
import { chemistryEditOf, type CommitChemistryPolicy } from "../../commitChemistryGuard";
import type { DialogCoordinator } from "../../dialogs/DialogCoordinator";
import type { NativeMoleculeSelectionPart } from "../../documentWindow/types/selectionTypes";
import { applyNativeAtomProblemFix } from "../../documentWorkflow";
import type { RegisterCoreCommand } from "./types";

export interface AtomProblemCommandContext {
  document: ChemDraftDocument;
  activeDocumentTabIdRef: { current: string };
  dialogCoordinatorRef: { current: DialogCoordinator | undefined };
  setStatus: (message: string) => void;
  atomProblemTargetRef: {
    current: { tabId: string; target: AtomProblemTarget; source: ChemDraftDocument; version: number } | undefined;
  };
  documentHistoryRef: { current: DocumentHistory };
  atomProblemVersionRef: { current: number };
  isSnapshotSessionActive: () => boolean;
  commitDocumentChange: (
    nextDocumentOrUpdate: ChemDraftDocument | ((current: ChemDraftDocument) => ChemDraftDocument),
    undoLabel?: string | ((before: ChemDraftDocument, after: ChemDraftDocument) => string),
    textCheckpointed?: boolean,
    assertFinalDocument?: (document: ChemDraftDocument) => ChemDraftDocument | void,
    chemistry?: CommitChemistryPolicy,
    write?: boolean
  ) => boolean;
  setSelectedNativeMoleculePart: (
    next: NativeMoleculeSelectionPart | undefined |
      ((current: NativeMoleculeSelectionPart | undefined) => NativeMoleculeSelectionPart | undefined)
  ) => void;
}

export function registerAtomProblemCommands(
  register: RegisterCoreCommand,
  context: AtomProblemCommandContext
): void {
  const {
    document, activeDocumentTabIdRef, dialogCoordinatorRef, setStatus, atomProblemTargetRef, documentHistoryRef,
    atomProblemVersionRef, isSnapshotSessionActive, commitDocumentChange, setSelectedNativeMoleculePart
  } = context;
  atomProblemCommands(document).forEach(({ spec, target, action }) => register(spec, async () => {
    const tabId = activeDocumentTabIdRef.current;
    if (action === "open") {
      const coordinator = dialogCoordinatorRef.current;
      if (!coordinator) { setStatus("Atom problem could not open: the native dialog host is unavailable."); return; }
      atomProblemTargetRef.current = { tabId, target, source: documentHistoryRef.current.present, version: ++atomProblemVersionRef.current };
      const data = atomProblemSnapshot(atomProblemTargetRef.current.source, target, atomProblemTargetRef.current.version);
      await coordinator.openAtomProblem(tabId, data);
    } else {
      const result = applyNativeAtomProblemFix(documentHistoryRef.current.present, target.objectId, target.atomId, action);
      if (!result) return;
      if (isSnapshotSessionActive()) throw new Error("Finish the current drawing gesture before fixing the atom.");
      commitDocumentChange(result.document, result.label, false, undefined, chemistryEditOf([target.objectId]));
      setSelectedNativeMoleculePart({ kind: "atom", ...target });
      setStatus(result.status);
    }
  }));
}
