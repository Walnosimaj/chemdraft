import type { ChemDraftDocument, MoleculeObject } from "@chemdraft/chem-core";
import type {
  ClipboardDetectedPayload,
  ParsedMolfileGraph,
  readMolfilePasteTable
} from "@chemdraft/clipboard-adapter";
import type { ClipboardPasteResult, PagePoint, createNativeMolfileMolecule } from "./documentWorkflow";

/**
 * The release builders the strict paste reuses, handed over by the paste entry so that they
 * keep one implementation there (AGENTS.md section 5).
 */
export interface OutsideMolPasteKit {
  createNativeMolfileMolecule: typeof createNativeMolfileMolecule;
  createVerified3dMolPaste(
    document: ChemDraftDocument,
    point: PagePoint,
    graph: ParsedMolfileGraph,
    table: ReturnType<typeof readMolfilePasteTable>
  ): MoleculeObject;
  insertCreatedMolfileMolecule(document: ChemDraftDocument, created: MoleculeObject): ChemDraftDocument;
  getSelectedMolecule(document: ChemDraftDocument): MoleculeObject | undefined;
  molfileRadicalAndValenceStatus(warnings: readonly { code: string; message: string }[], block?: string): string;
}

/** The status and warning text of a family the strict reader does not read yet. */
export function outsideReaderIncompleteMessage(family: string): string {
  return `MOL paste refused: the strict MOL reader cannot read ${family} yet.`;
}

/**
 * Pastes MOL, SDF or RXN text that came from outside the app through the strict MOL reader.
 *
 * Contract the later packages of this lane fill in, family by family:
 * - the strict paste reuses the kit as it is, with no second copy of a release builder;
 * - it compares no thrown text except `createVerified3dMolPaste`'s waiting text and its
 *   `3D MOL paste refused: ` prefix;
 * - several structures are placed in a row 180 px apart in one returned document, so a single
 *   Undo removes them all.
 *
 * Until a family is enabled, its payload is refused: the document comes back unchanged, nothing
 * is selected, and the payload's warnings are followed by `clipboard.outside_reader_incomplete`.
 * `point` and `kit` are not read yet. Nothing here keeps state between calls.
 */
export function pasteOutsideMolText(
  document: ChemDraftDocument,
  payload: Extract<ClipboardDetectedPayload, { kind: "molfile" | "rxnfile" }>,
  point: PagePoint,
  kit: OutsideMolPasteKit
): ClipboardPasteResult {
  const status = outsideReaderIncompleteMessage("MOL paste");
  return {
    document,
    status,
    kind: payload.kind,
    warnings: [...payload.warnings, { code: "clipboard.outside_reader_incomplete", message: status }]
  };
}
