import { createEmptyDocument, type ChemDraftDocument } from "@chemdraft/chem-core";
import {
  assertMoleculeMatchesSmiles, atomMapStereoLossMessage, ChemicalIdentityMismatchError,
  RADICAL_MARK_DEFAULT_PLACEMENT_CODE,
  type InspectChemicalIdentity,
  type PagePoint, type PastedStructureDepiction
} from "@chemdraft/document-workflow-core";
import { insertSmilesMolecule, insertSmilesMoleculeGrid, SMILES_PASTE_OPTIONS } from "./documentWorkflow";
import type { SmilesListPasteFailure } from "./smilesListPaste";
import { inspectStructureOffThread } from "./depiction2d/identityClient";
import { IdentityWorkerUnavailableError } from "./depiction2d/identityWorkerClient";
import type { StructureInspector } from "./depiction2d/identityProtocol";

export class SmilesIdentityEngineUnavailableError extends Error {
  constructor(cause: unknown) {
    super("the structure could not be verified because the RDKit engine did not load: " +
      (cause instanceof Error ? cause.message : String(cause)));
    this.name = "SmilesIdentityEngineUnavailableError";
  }
}

export function createPasteIdentityInspector(
  inspect: StructureInspector = inspectStructureOffThread, signal?: AbortSignal
): InspectChemicalIdentity {
  return async (format, value, stereoReference) => {
    try {
      signal?.throwIfAborted();
      const result = await inspect(format, value, stereoReference, signal);
      return result.valid
        ? { valid: true, canonicalSmiles: result.identitySmiles, facts: result.identityFacts } : result;
    } catch (error) {
      if (error instanceof IdentityWorkerUnavailableError) {
        throw new SmilesIdentityEngineUnavailableError(error);
      }
      throw error;
    }
  };
}
const inspectPasteIdentity = createPasteIdentityInspector();

/** Radical-dot placement warnings the paste recorded on the just-pasted (selected) molecules, for the status line. */
export function pastedRadicalWarnings(document: ChemDraftDocument): string[] {
  const selected = new Set(document.selection.objectIds);
  return document.pages.flatMap(page => page.objects).flatMap(object =>
    object.type === "molecule" && selected.has(object.id)
      ? (object.compatibility?.warnings ?? []).filter(warning => warning.code === RADICAL_MARK_DEFAULT_PLACEMENT_CODE)
        .map(warning => warning.message)
      : []);
}

export class SmilesPasteIdentityError extends Error {
  constructor(smiles: string, cause: unknown) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    super(cause instanceof ChemicalIdentityMismatchError
      ? `SMILES paste refused: the drawn structure would change ${cause.difference} ` +
        `for "${smiles}". ${detail}`
      : `SMILES paste refused: chemical identity could not be verified for "${smiles}": ${detail}`);
    this.name = "SmilesPasteIdentityError";
  }
}

/**
 * After the paste stripped atom-map numbers, name any stereo the maps alone made specifiable
 * (`atomMapStereoLossMessage`). The drawing follows the stripped SMILES; this only tells the user.
 * Undefined when nothing was lost or the engine reads the mapped input as invalid (the stripped
 * input's own identity check still decides whether the paste happens).
 */
export async function atomMapStereoLossStatus(
  mapped: string, stripped: string, inspect: InspectChemicalIdentity = inspectPasteIdentity, signal?: AbortSignal
): Promise<string | undefined> {
  if (!/[@\\/]/.test(mapped)) return undefined;
  try {
    const before = await inspect("smiles", mapped);
    signal?.throwIfAborted();
    const after = await inspect("smiles", stripped);
    signal?.throwIfAborted();
    if (!before.valid || !after.valid) return undefined;
    return atomMapStereoLossMessage(before.canonicalSmiles, after.canonicalSmiles);
  } catch (error) {
    signal?.throwIfAborted();
    // The paste itself was verified; never let this note silently vanish either.
    return `Stereo after removing atom-map numbers could not be checked: ${error instanceof Error ? error.message : String(error)}`;
  }
}

/** Refuse unsupported input stereo even when the depiction engines cannot parse or draw it. */
export async function verifySmilesPasteInput(smiles: string, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  if (!/[@\\/]/.test(smiles)) return;
  try {
    const source = await createPasteIdentityInspector(undefined, signal)("smiles", smiles);
    if (!source.valid && source.reason !== "RDKit could not verify the structure.") {
      throw new Error(source.reason);
    }
  } catch (error) {
    signal?.throwIfAborted();
    throw new SmilesPasteIdentityError(smiles, error);
  }
}

/** Check a depiction without holding a document snapshot across an engine load. */
export async function verifySmilesPaste(
  depiction: PastedStructureDepiction, smiles: string,
  inspect: InspectChemicalIdentity = inspectPasteIdentity
): Promise<void> {
  // Verify the normalized insert at the empty document's default bond length. The live document's
  // bond length uniformly rescales the depiction, which cannot change atoms, isotopes, charges or stereo.
  await checkedSmilesPaste(createEmptyDocument(), { x: 200, y: 200 }, depiction, smiles, inspect);
}

/** Build and validate the normalized document before the caller commits any change. */
export async function checkedSmilesPaste(
  document: ChemDraftDocument, point: PagePoint, depiction: PastedStructureDepiction, smiles: string,
  inspect: InspectChemicalIdentity = inspectPasteIdentity
): Promise<ChemDraftDocument> {
  const next = insertSmilesMolecule(document, point, depiction, smiles, SMILES_PASTE_OPTIONS);
  const molecule = next.pages.flatMap(page => page.objects).find(object =>
    next.selection.objectIds.includes(object.id) && object.type === "molecule");
  if (!molecule || molecule.type !== "molecule") throw new Error("SMILES paste produced no molecule.");
  try { await assertMoleculeMatchesSmiles(molecule, smiles, inspect); }
  catch (error) { throw new SmilesPasteIdentityError(smiles, error); }
  return next;
}

/** A bad entry cannot prevent the other structures from being pasted. */
export async function checkedSmilesGridPaste(
  document: ChemDraftDocument, point: PagePoint,
  entries: readonly { smiles: string; depiction: PastedStructureDepiction }[],
  inspect: InspectChemicalIdentity = inspectPasteIdentity
) {
  const built = insertSmilesMoleculeGrid(document, point, entries);
  const accepted: typeof entries[number][] = [];
  const failures: SmilesListPasteFailure[] = [];
  for (const [index, id] of built.objectIds.entries()) {
    const entry = entries[index]!;
    const molecule = built.document.pages.flatMap(page => page.objects).find(object => object.id === id);
    if (!molecule || molecule.type !== "molecule") throw new Error("SMILES grid produced no molecule.");
    try {
      await assertMoleculeMatchesSmiles(molecule, entry.smiles, inspect);
      accepted.push(entry);
    } catch (error) {
      failures.push({ input: entry.smiles,
        error: new SmilesPasteIdentityError(entry.smiles, error).message });
    }
  }
  return { ...(failures.length ? insertSmilesMoleculeGrid(document, point, accepted) : built), failures };
}

export async function verifySmilesGridEntries(
  entries: readonly { smiles: string; depiction: PastedStructureDepiction }[],
  inspect?: InspectChemicalIdentity, signal?: AbortSignal
) {
  const inspector = inspect ?? createPasteIdentityInspector(undefined, signal);
  const accepted: typeof entries[number][] = [];
  const failures: SmilesListPasteFailure[] = [];
  for (const entry of entries) {
    signal?.throwIfAborted();
    try {
      await verifySmilesPaste(entry.depiction, entry.smiles, inspector);
      signal?.throwIfAborted();
      accepted.push(entry);
    } catch (error) {
      signal?.throwIfAborted();
      failures.push({ input: entry.smiles, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return { entries: accepted, failures };
}
