import { templateInsertActions } from "../../templateCommands";
import type { RegisterCoreCommand } from "./types";

export interface TemplateInsertCommandContext {
  templateCommandTargetRef: { current: string | undefined };
  activeDocumentTabIdRef: { current: string };
  insertTemplateToTab: (tabId: string, id: string) => Promise<void>;
}

export function registerTemplateInsertCommands(
  register: RegisterCoreCommand,
  context: TemplateInsertCommandContext
): void {
  const { templateCommandTargetRef, activeDocumentTabIdRef, insertTemplateToTab } = context;
  templateInsertActions.forEach(action => register(action, () => {
    const tabId = templateCommandTargetRef.current ?? activeDocumentTabIdRef.current;
    templateCommandTargetRef.current = undefined;
    return insertTemplateToTab(tabId, action.id.slice("template.insert.".length));
  }));
}
