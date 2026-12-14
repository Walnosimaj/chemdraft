import type { ChemDraftDocument } from "@chemdraft/chem-core";
import type { CommandSpec } from "../../commands";
import type { CommitChemistryPolicy } from "../../commitChemistryGuard";
import type { DialogCoordinator } from "../../dialogs/DialogCoordinator";
import { applyTableCommand, tableValidationMessage, type ActiveTableCell, type ActiveTableText } from "../../tableCommands";
import type { TableCellEditorHandle } from "../../tableCellEditor";
import type { RegisterCoreCommand } from "./types";

export interface TableCommandContext {
  tableActions: CommandSpec[];
  dialogCoordinatorRef: { current: DialogCoordinator | undefined };
  setStatus: (message: string) => void;
  activeDocumentTabIdRef: { current: string };
  documentTabsRef: { current: { id: string; title: string }[] };
  tableCellEditRef: { current: ActiveTableText | undefined };
  tableCellEditorRef: { current: TableCellEditorHandle | null };
  documentRef: { current: ChemDraftDocument };
  activeTableCellRef: { current: ActiveTableCell | undefined };
  commitDocumentChange: (
    nextDocumentOrUpdate: ChemDraftDocument | ((current: ChemDraftDocument) => ChemDraftDocument),
    undoLabel?: string | ((before: ChemDraftDocument, after: ChemDraftDocument) => string),
    textCheckpointed?: boolean,
    assertFinalDocument?: (document: ChemDraftDocument) => ChemDraftDocument | void,
    chemistry?: CommitChemistryPolicy,
    write?: boolean
  ) => boolean;
}

export function registerTableCommands(
  register: RegisterCoreCommand,
  context: TableCommandContext
): void {
  const {
    tableActions, dialogCoordinatorRef, setStatus, activeDocumentTabIdRef, documentTabsRef, tableCellEditRef,
    tableCellEditorRef, documentRef, activeTableCellRef, commitDocumentChange
  } = context;
  tableActions.forEach(action => register(action, async () => {
    if (action.id === "table.insertDialog") {
      const coordinator = dialogCoordinatorRef.current;
      if (!coordinator) {
        setStatus("Insert Table could not open: the dialog host is unavailable."); return;
      }
      const tabId = activeDocumentTabIdRef.current;
      const title = documentTabsRef.current.find(tab => tab.id === tabId)?.title ?? "Untitled";
      await coordinator.openInsertTable(tabId, { title: title.slice(0, 256), rows: 6, columns: 4, headerRows: 1, preset: "three-line" });
    } else {
      const editing = tableCellEditRef.current;
      if (editing) {
        const commit = tableCellEditorRef.current?.commit();
        if (commit === "composing") {
          setStatus("Finish typing in the table first.");
          return;
        }
        if (commit === false) return;
      }
      try {
        const result = applyTableCommand(documentRef.current, action.id, activeTableCellRef.current,
          prefix => `${prefix}-${crypto.randomUUID()}`, editing);
        if (result) { commitDocumentChange(result.document, result.label); setStatus(result.label); }
      } catch (error) {
        setStatus(tableValidationMessage(error));
      }
    }
  }));
}
