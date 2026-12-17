import type { ChemDraftDocument } from "@chemdraft/chem-core";

/**
 * Test support, never part of a production build (AGENTS.md §5: no new side doors). The mounted document window
 * offers its commit funnel here only when `import.meta.env.MODE` is "test" (a constant the build replaces, so a
 * production bundle drops the offer and this module with it).
 */
type UserEditCommit = (document: ChemDraftDocument, label: string) => boolean;

let mounted: UserEditCommit | undefined;

/** The mounted document window offers its commit funnel (test builds only). Returns the withdrawal. */
export function offerUserEditCommitForTests(commit: UserEditCommit): () => void {
  mounted = commit;
  return () => { if (mounted === commit) mounted = undefined; };
}

/**
 * Commits `document` to the showing tab as the user's own edit, through the same funnel a gesture or direct edit
 * uses (`commitDocumentChange`, not a write), so the tab's log of the user's edits records it and writes based
 * before it are checked against it. Exempt from the funnel's chemistry check, as drawing and deleting are. For
 * mounted tests that stand in for an edit no gesture driver reaches.
 */
export function commitUserEditForTests(document: ChemDraftDocument, label: string): boolean {
  if (!mounted) throw new Error("No document window is mounted.");
  return mounted(document, label);
}
