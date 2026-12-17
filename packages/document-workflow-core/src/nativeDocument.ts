import { atomIgnoresStatedHydrogenCount, type ChemDraftDocument } from "@chemdraft/chem-core";
import { nativeTypedLabelIsAcylium } from "@chemdraft/layout-engine";
import { hydrogenCountNotCountedText, withNativeDocumentLabelBondSides } from "./atoms";

/** An open warning, shaped like the CDXML importer's (`sourceObjectId` and `atomIds` let Show select it). */
export interface NativeDocumentOpenWarning {
  code: string;
  message: string;
  sourceObjectId?: string;
  atomIds?: string[];
}

interface NativeDocumentPayload {
  document?: ChemDraftDocument;
  conflict?: { embeddedDocument: ChemDraftDocument; visibleDocument?: ChemDraftDocument };
  warnings?: NativeDocumentOpenWarning[];
}

/** The native twin of `cdxml.atom_hydrogen_count_not_kept` and `cdxml.atom_hydrogen_count_not_counted`:
 * an H, D or T atom, or an unknown atom "*", whose stored count is not counted. */
export const NativeHydrogenCountNotCountedCode = "document.atom_hydrogen_count_not_counted";

/** The CDXML importer's report of a count it kept but does not count, on an unknown atom, another label naming no element or an abbreviation (cdx-compat). */
const CdxmlHydrogenCountNotCountedCode = "cdxml.atom_hydrogen_count_not_counted";

/**
 * One warning per molecule holding an atom that stores a hydrogen count nothing counts (chem-core
 * `atomIgnoresStatedHydrogenCount`: an H, D or T atom, a label naming no element — an unknown
 * atom "*", a generic label such as A or R1 — or an abbreviation such as OMe or Ph, or a typed Ac,
 * Pr or Ts on a bond (acetyl, n-propyl, tosyl), stating a count other than 0). The document opens with the count as stored (it round-trips unchanged); the atom
 * validator flags the atom, and this names it in the open report, as the CDXML importer names a
 * count it did not keep or does not count. `source` heads the message; `objectIds`, when given,
 * limits the report to those molecules.
 */
export function nativeHydrogenCountNotCountedWarnings(
  document: ChemDraftDocument, source = "ChemDraft document", objectIds?: ReadonlySet<string>
): NativeDocumentOpenWarning[] {
  return document.pages.flatMap((page) => page.objects.flatMap((object) => {
    if (object.type !== "molecule" || (objectIds && !objectIds.has(object.id))) return [];
    // The molecule's bonds decide whether a typed "Ac", "Pr" or "Ts" is acetyl, n-propyl or tosyl.
    const notCounted = object.atoms.filter((atom) => atomIgnoresStatedHydrogenCount(atom, object.bonds));
    return notCounted.length ? [{ code: NativeHydrogenCountNotCountedCode, message: `${source}: ${hydrogenCountNotCountedText(notCounted, object.bonds)}`,
      sourceObjectId: object.id, atomIds: notCounted.map((atom) => atom.id) }] : [];
  }));
}

export const NativeTypedAcReadAsActiniumCode = "document.typed_ac_read_as_actinium";

/** A lone Ac at +1 without the acylium marker opens as actinium; an isotope and charge stay as stored. */
export function nativeTypedAcReadAsActiniumWarnings(
  document: ChemDraftDocument, source = "ChemDraft document"
): NativeDocumentOpenWarning[] {
  return document.pages.flatMap((page) => page.objects.flatMap((object) => {
    if (object.type !== "molecule") return [];
    return object.atoms.filter((atom) => (atom.labelLiteral === true || atom.isotope !== undefined) && atom.labelAsGroup !== true &&
      !object.bonds.some((bond) => bond.fromAtomId === atom.id || bond.toAtomId === atom.id) &&
      nativeTypedLabelIsAcylium(atom.element, atom.formalCharge - (atom.markCharge ?? 0)))
      .map((atom) => {
        const marked = (atom.markCharge ?? 0) !== 0;
        const signed = (charge: number) => `${charge > 0 ? "+" : ""}${charge}`;
        const totalCharge = signed(atom.formalCharge);
        const isotopeCharge = marked
          ? `the atom's own charge ${signed(atom.formalCharge - (atom.markCharge ?? 0))} (total charge ${totalCharge})`
          : `charge ${totalCharge}`;
        return {
          code: NativeTypedAcReadAsActiniumCode,
          message: atom.isotope !== undefined
            ? `${source}: atom ${atom.id} (no bond) is read as the element actinium with isotope ${atom.isotope} and ${isotopeCharge}, as the file stores it; the atom keeps its isotope and charge.`
            : marked
              ? `${source}: atom ${atom.id} (Ac, atom's own charge +1, total charge ${totalCharge}, no bond) is read as actinium with the atom's own charge +1, as the file stores it; if it is the acylium ion, remove the charge mark and type Ac+ on it again, then add the charge mark back if you want it.`
              : `${source}: atom ${atom.id} (Ac+, no bond) is read as actinium(+1), as the file stores it; if it is the acylium ion, type Ac+ on it again.`,
          sourceObjectId: object.id,
          atomIds: [atom.id]
        };
      });
  }));
}

/**
 * The same warning for a plugin proposal the user reviews (`proposePatch`). Accepting stays allowed
 * (proposals are exempt from the plugin-boundary refusal), so the review and the accept say what
 * the document will hold. That is read from `after`, the document the proposal produces from
 * `before` through the accept path's own patch pipeline (a dry run at review, the committed
 * document at accept), never from the raw patch: applying an update clears a count whose atom,
 * element, charge or incident bonds changed (`clearChangedAtomHydrogenHints`), and a count that is
 * gone must not be reported as kept. `after` is undefined when the dry run failed; the accept then
 * reports that failure itself, so there is no warning here.
 *
 * Only molecules the proposal writes atoms into are reported: an object `after` holds that `before`
 * did not (an insertion, under whatever id it was given), and an existing molecule an `updateObject`
 * in `patch` (batch included, read defensively) writes an atom list to. A count already stored
 * elsewhere in the document is the open report's, not the proposal's. `source` heads the message
 * ("Proposed change", "Accepted change").
 */
export function proposedHydrogenCountNotCountedWarnings(
  before: ChemDraftDocument, after: ChemDraftDocument | undefined, patch: unknown, source = "Proposed change"
): NativeDocumentOpenWarning[] {
  if (!after) return [];
  const existing = new Set(before.pages.flatMap((page) => page.objects.map((object) => object.id)));
  const written = new Set(after.pages.flatMap((page) => page.objects.flatMap((object) => existing.has(object.id) ? [] : [object.id])));
  for (const id of atomWritingUpdateTargets(patch)) written.add(id);
  return written.size ? nativeHydrogenCountNotCountedWarnings(after, source, written) : [];
}

function atomWritingUpdateTargets(patch: unknown): string[] {
  if (!isRecord(patch)) return [];
  if (patch.op === "batch") return Array.isArray(patch.patches) ? patch.patches.flatMap(atomWritingUpdateTargets) : [];
  return patch.op === "updateObject" && typeof patch.objectId === "string" && isRecord(patch.changes) &&
    Array.isArray(patch.changes.atoms) ? [patch.objectId] : [];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Shared app/agent open path. The caller injects the container decoder (native JSON or CDXML
 * envelope), which uses chem-core's tolerant reader and retains its warnings/version envelope.
 * Keeping decoding injected avoids coupling pure document workflows to a file-format package. */
export function readNativeDocumentContents<T extends NativeDocumentPayload>(
  contents: string,
  readPayload: (contents: string) => T
): T {
  const result = readPayload(contents);
  const { conflict } = result;
  // A molecule the CDXML importer already reported (an unknown atom's count it kept for the file) is
  // not reported twice: the importer's warning names the same atoms by the file's node ids.
  const reported = new Set(result.warnings?.flatMap((warning) =>
    warning.code === CdxmlHydrogenCountNotCountedCode && warning.sourceObjectId ? [warning.sourceObjectId] : []));
  const notCounted = result.document && result.warnings
    ? nativeHydrogenCountNotCountedWarnings(result.document).filter((warning) => !reported.has(warning.sourceObjectId!))
    : [];
  const typedAc = !result.warnings ? []
    : result.document ? nativeTypedAcReadAsActiniumWarnings(result.document)
      : conflict ? [
        ...nativeTypedAcReadAsActiniumWarnings(conflict.embeddedDocument, "Embedded ChemDraft document"),
        ...(conflict.visibleDocument
          ? nativeTypedAcReadAsActiniumWarnings(conflict.visibleDocument, "Edited visible CDXML subset")
          : [])
      ] : [];
  return {
    ...result,
    ...(notCounted.length || typedAc.length ? { warnings: [...result.warnings!, ...notCounted, ...typedAc] } : {}),
    ...(result.document ? { document: withNativeDocumentLabelBondSides(result.document) } : {}),
    ...(conflict ? { conflict: {
      ...conflict,
      embeddedDocument: withNativeDocumentLabelBondSides(conflict.embeddedDocument),
      ...(conflict.visibleDocument ? { visibleDocument: withNativeDocumentLabelBondSides(conflict.visibleDocument) } : {})
    } } : {})
  };
}
