import type { AssistantRect } from "./AssistantToolContext";
import { sameBracketIdentity, type ChemDraftDocument } from "@chemdraft/chem-core";
import type { DocumentWriteBase } from "@chemdraft/plugin-host";

/** Selection patches rebuild page arrays too; array identity alone is not a document edit. */
export function assistantDocumentContentUnchanged(before: ChemDraftDocument, after: ChemDraftDocument,
  { checkBracketIdentity = false }: { checkBracketIdentity?: boolean } = {}): boolean {
  const { selection: _beforeSelection, updatedAt: _beforeTime, pages: beforePages, ...beforeShell } = before;
  const { selection: _afterSelection, updatedAt: _afterTime, pages: afterPages, ...afterShell } = after;
  if (JSON.stringify(beforeShell) !== JSON.stringify(afterShell) || beforePages.length !== afterPages.length) return false;
  return beforePages.every((page, index) => {
    const { objects, ...shell } = page;
    const { objects: nextObjects, ...nextShell } = afterPages[index]!;
    return JSON.stringify(shell) === JSON.stringify(nextShell) && objects.length === nextObjects.length &&
      objects.every((object, objectIndex) => {
        const next = nextObjects[objectIndex]!;
        if (object === next) return true;
        if (checkBracketIdentity && object.type === "bracket" && next.type === "bracket" && !sameBracketIdentity(object, next)) return false;
        return JSON.stringify(object) === JSON.stringify(next);
      });
  });
}

export type FinalDocumentGuard = (document: ChemDraftDocument) => ChemDraftDocument | void;

const guardWriteBases = new WeakMap<FinalDocumentGuard, DocumentWriteBase>();

/**
 * The final-state guard a write hands to `push` or `amend` (through the assistant transaction), carrying the
 * version of the tab's document the write was based on (`AssistantHistoryPort.writeBase`). The document
 * window refuses a write whose guard carries none.
 */
export function guardWithWriteBase(base: DocumentWriteBase | undefined, guard?: FinalDocumentGuard): FinalDocumentGuard {
  const based: FinalDocumentGuard = document => guard?.(document);
  if (base) guardWriteBases.set(based, base);
  return based;
}

/** The write base `guardWithWriteBase` attached to `guard`, if any. */
export function writeBaseOfGuard(guard: FinalDocumentGuard | undefined): DocumentWriteBase | undefined {
  return guard && guardWriteBases.get(guard);
}

/** The assistant owns no editor state. Every operation addresses the tab captured at Send. */
export interface AssistantHistoryPort {
  /** Desktop gesture gate and page-coordinate viewport, bound to the requested tab. */
  runWrite?<T>(apply: () => T): Promise<T>;
  /** The base of a write that reads `tabId`'s document now: the version of that tab's log of the user's own
   *  edits. Every write the port commits carries one, and is refused at the commit when an edit the user
   *  committed after it changed an object the write acts on. */
  writeBase?(tabId: string): DocumentWriteBase | undefined;
  getViewportRect?(tabId: string): AssistantRect | undefined;
  read(tabId: string): ChemDraftDocument | undefined;
  /** Run the optional guard on the final normalized state, before recording any history. The guard carries
   *  the write's base (`guardWithWriteBase`). */
  push(tabId: string, before: ChemDraftDocument, after: ChemDraftDocument, label: string,
    assertFinalDocument?: FinalDocumentGuard): void;
  amend(tabId: string, after: ChemDraftDocument, label: string,
    assertFinalDocument?: FinalDocumentGuard): void;
  commitRequest?(tabId: string, after: ChemDraftDocument, label: string, amend: boolean,
    assertFinalDocument: (document: ChemDraftDocument) => void, base: DocumentWriteBase | undefined): void;
  select(tabId: string, objectIds: readonly string[], label: string): void;
  /** True while the user types an atom label in the document window: the request's end leaves the
   *  selection to the label editor instead of selecting what the request touched. */
  atomLabelEditOpen?(): boolean;
  onUserEdit(listener: (tabId: string) => void): () => void;
  undo(tabId: string, expected: ChemDraftDocument): boolean;
}

let mountedPort: AssistantHistoryPort | undefined;

/** MainWindow binds this once; this is a host interface, never a window/DOM API. */
export function registerAssistantHistoryPort(port: AssistantHistoryPort): () => void {
  mountedPort = port;
  return () => { if (mountedPort === port) mountedPort = undefined; };
}

export function getAssistantHistoryPort(): AssistantHistoryPort {
  if (!mountedPort) throw new Error("The document window is closed; assistant writes were refused.");
  return mountedPort;
}
