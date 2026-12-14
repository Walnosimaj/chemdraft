import type { ChemDraftDocument } from "@chemdraft/chem-core";
import { pageCustomSizeAction, pageOrientationActions, pageSizeActions } from "../../commands";
import type { CommitChemistryPolicy } from "../../commitChemistryGuard";
import { setDocumentPageOrientation, setDocumentPageSize } from "../../documentWorkflow";
import type { RegisterCoreCommand } from "./types";

export interface PageCommandContext {
  commitDocumentChange: (
    nextDocumentOrUpdate: ChemDraftDocument | ((current: ChemDraftDocument) => ChemDraftDocument),
    undoLabel?: string | ((before: ChemDraftDocument, after: ChemDraftDocument) => string),
    textCheckpointed?: boolean,
    assertFinalDocument?: (document: ChemDraftDocument) => ChemDraftDocument | void,
    chemistry?: CommitChemistryPolicy,
    write?: boolean
  ) => boolean;
  setStatus: (message: string) => void;
  openCustomPageSizeDialog: () => void;
}

export function registerPageCommands(
  register: RegisterCoreCommand,
  context: PageCommandContext
): void {
  const { commitDocumentChange, setStatus, openCustomPageSizeDialog } = context;
  pageSizeActions.forEach((action) => {
    register(action, () => {
      const presetId = action.id.replace("page.setSize.", "");
      commitDocumentChange((current) => setDocumentPageSize(current, presetId as Parameters<typeof setDocumentPageSize>[1]));
      setStatus(action.title.replace("Set Page Size: ", "Page size: "));
    });
  });

  pageOrientationActions.forEach((action) => {
    register(action, () => {
      const orientation = action.id.endsWith(".landscape") ? "landscape" : "portrait";
      commitDocumentChange((current) => setDocumentPageOrientation(current, orientation));
      setStatus(action.title.replace("Set Page Orientation: ", "Page orientation: "));
    });
  });

  register(pageCustomSizeAction, () => {
    openCustomPageSizeDialog();
  });
}
