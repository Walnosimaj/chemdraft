import type { ChemDraftDocument, MoleculeAtom, MoleculeBond, MoleculeObject } from "@chemdraft/chem-core";
import {
  nativeSingleBondGraphMetadata,
  normalizeNativeMoleculeGeometry,
  tryNativeSingleBondGraphSmiles
} from "@chemdraft/document-workflow-core";

export type AtomLabelDraftState = {
  objectId: string;
  atomId: string;
  /** The inline draft starts after the first hover key's immediate commit, if any. */
  draftBeforeAtom: MoleculeAtom;
  draftBeforeMolecule: MoleculeObject;
  draftRollback: AtomLabelDraftRollback;
};

/** Edit-owned bookkeeping shared by successive React states, never by document snapshots. */
export type AtomLabelDraftRollback = {
  preview: MoleculeObject;
  /** Further typing after an external label starts a draft from that accepted label. */
  supersededBefore?: { molecule: MoleculeObject; atom: MoleculeAtom };
  changedAtomIds: Set<string>;
  clearedAtomIds: Set<string>;
  /**
   * The charge Cancel puts back, once another edit changed the atom's charge between two draft
   * writes: that edit owns the charge from then on, so the draft's later writes are undone to it
   * rather than to the charge the draft started from.
   */
  chargeBefore?: number;
};

export function createAtomLabelDraftRollback(molecule: MoleculeObject): AtomLabelDraftRollback {
  return { preview: molecule, changedAtomIds: new Set(), clearedAtomIds: new Set() };
}

/**
 * The label fields on the edited atom: a change to any of them by another writer supersedes the
 * draft. The charge is written by a draft too ("Zn2+" sets +2), but an outside charge edit during
 * the draft never superseded it and still does not; cancelling keeps such an edit
 * (`restoreAtomLabelFields`).
 */
const atomLabelFields = new Set<string>([
  "element", "isotope", "labelVisible", "labelLiteral", "labelAsGroup", "labelBondSide", "warningSuppressed", "hydrogenCount"
]);
/** Every field a draft may write on its atom: the label fields and the formal charge. */
const atomLabelDraftFields = new Set<string>([...atomLabelFields, "formalCharge"]);

function sameOwnFields(first: object, second: object, except: ReadonlySet<string> = new Set()): boolean {
  const keys = Object.keys(first).filter(key => !except.has(key));
  return keys.length === Object.keys(second).filter(key => !except.has(key)).length &&
    keys.every(key => Object.hasOwn(second, key) &&
      Object.is((first as Record<string, unknown>)[key], (second as Record<string, unknown>)[key]));
}

function sameAtomLabelFields(atom: MoleculeAtom | undefined, preview: MoleculeAtom | undefined): boolean {
  return !!atom && !!preview && [...atomLabelFields].every(key => {
    if (Object.hasOwn(atom, key) !== Object.hasOwn(preview, key)) return false;
    if (key === "labelBondSide") {
      return atom.labelBondSide === preview.labelBondSide ||
        (!!atom.labelBondSide && !!preview.labelBondSide && sameOwnFields(atom.labelBondSide, preview.labelBondSide));
    }
    return Object.is(atom[key as keyof MoleculeAtom], preview[key as keyof MoleculeAtom]);
  });
}

/** A superseded label belongs to its external writer, including explicit optional-field clears. */
export function documentOwnsAtomLabelDraft(document: ChemDraftDocument, state: AtomLabelDraftState): boolean {
  const molecule = document.pages.flatMap(page => page.objects).find(object => object.id === state.objectId);
  const atom = molecule?.type === "molecule" ? molecule.atoms.find(atom => atom.id === state.atomId) : undefined;
  return sameAtomLabelFields(atom, state.draftRollback.preview.atoms.find(atom => atom.id === state.atomId));
}

/** Why closing a charged label draft wrote nothing: another edit changed the atom's charge first. */
export const atomLabelDraftChargeChangedStatus = "The charge changed while you were typing; type the label again.";

/**
 * Whether another edit changed the edited atom's formal charge since the draft last wrote it: the
 * atom's charge in `document` is not the one the draft's latest write left (`draftRollback.preview`,
 * the record Cancel uses to tell its own charge from another edit's, `restoreAtomLabelDraft`).
 * False when the atom is gone. Closing a charged draft then refuses rather than overwrite that edit.
 */
export function atomLabelDraftChargeChangedOutside(document: ChemDraftDocument, state: AtomLabelDraftState): boolean {
  const molecule = document.pages.flatMap(page => page.objects).find(object => object.id === state.objectId);
  const atom = molecule?.type === "molecule" ? molecule.atoms.find(atom => atom.id === state.atomId) : undefined;
  const written = state.draftRollback.preview.atoms.find(atom => atom.id === state.atomId);
  return !!atom && !!written && atom.formalCharge !== written.formalCharge;
}

/**
 * The charge a draft write with no charge of its own ("O", "SCN") and the draft's close leave on the
 * atom, as a `formalCharge` option (empty: keep the atom's present charge). A draft undoes only the
 * charge its own writes set: with no other edit, that is the session's starting charge
 * (`startCharge`), so "Zn2+" typed and deleted again leaves the charge the atom started with. A charge
 * another edit set while the draft was open is that edit's and is never overwritten: the present one
 * when the edit came since the draft last wrote (`atomLabelDraftChargeChangedOutside`), and the one
 * it recorded (`AtomLabelDraftRollback.chargeBefore`) once a later draft write followed it. A typed
 * charge ("N+") still sets its own charge; this is only the charge an uncharged draft falls back to.
 */
export function atomLabelDraftWriteCharge(
  document: ChemDraftDocument,
  state: AtomLabelDraftState,
  startCharge: number | undefined
): { formalCharge?: number } {
  if (atomLabelDraftChargeChangedOutside(document, state)) return {};
  const formalCharge = state.draftRollback.chargeBefore ?? startCharge;
  return formalCharge !== undefined ? { formalCharge } : {};
}

/**
 * Compare immutable snapshots in O(objects + atoms/bonds in the edited molecule). Large payloads
 * on other objects are never visited. Shell key order is irrelevant; absent and undefined differ.
 * Selection is compared to the editor's own snapshot, so an external selection also intervenes.
 */
export function atomLabelDraftDocumentUnchanged(
  current: ChemDraftDocument,
  preview: ChemDraftDocument,
  target: Pick<AtomLabelDraftState, "objectId" | "atomId">
): boolean {
  if (current === preview) return true;
  if (!sameOwnFields(current, preview, new Set(["pages", "selection"])) ||
    !sameOwnFields(current.selection, preview.selection, new Set(["objectIds"])) ||
    current.selection.objectIds.length !== preview.selection.objectIds.length ||
    !current.selection.objectIds.every((id, index) => id === preview.selection.objectIds[index]) ||
    current.pages.length !== preview.pages.length) return false;
  return current.pages.every((page, pageIndex) => {
    const beforePage = preview.pages[pageIndex]!;
    if (page === beforePage) return true;
    // Only the edited molecule's page may have a new shell from the draft.
    if (!beforePage.objects.some(object => object.id === target.objectId) ||
      !sameOwnFields(page, beforePage, new Set(["objects"])) ||
      page.objects.length !== beforePage.objects.length) return false;
    return page.objects.every((object, objectIndex) => {
      const before = beforePage.objects[objectIndex]!;
      if (object === before) return true;
      if (object.id !== target.objectId || before.id !== target.objectId ||
        object.type !== "molecule" || before.type !== "molecule" ||
        !sameOwnFields(object, before, new Set(["atoms", "bonds"])) ||
        object.atoms.length !== before.atoms.length || object.bonds.length !== before.bonds.length) return false;
      return object.bonds.every((bond, index) => bond === before.bonds[index]) &&
        object.atoms.every((atom, index) => {
          const beforeAtom = before.atoms[index]!;
          return atom === beforeAtom || (atom.id === target.atomId && beforeAtom.id === target.atomId &&
            sameOwnFields(atom, beforeAtom, atomLabelDraftFields));
        });
    });
  });
}

function atomData(molecule: MoleculeObject): Map<string, string> {
  const incidentBonds = new Map<string, MoleculeBond[]>();
  for (const bond of molecule.bonds) {
    for (const id of new Set([bond.fromAtomId, bond.toAtomId])) {
      const bonds = incidentBonds.get(id) ?? [];
      bonds.push(bond);
      incidentBonds.set(id, bonds);
    }
  }
  // Per-atom style changes count as edits too, even though the atom record stays the same.
  const styleMaps = Object.entries(molecule.style).filter(([, value]) =>
    value && typeof value === "object" && !Array.isArray(value)
  ) as Array<[string, Record<string, unknown>]>;
  return new Map(molecule.atoms.map(atom => [atom.id, JSON.stringify([
    atom, incidentBonds.get(atom.id) ?? [],
    styleMaps.filter(([, map]) => Object.hasOwn(map, atom.id)).map(([key, map]) => [key, map[atom.id]])
  ])]));
}

/** Record only side effects of the draft patch; later keys must not adopt external edits as ours. */
export function recordAtomLabelDraftRollback(
  state: AtomLabelDraftState,
  current: MoleculeObject,
  preview: MoleculeObject
): void {
  const rollback = state.draftRollback;
  const atom = current.atoms.find(atom => atom.id === state.atomId);
  const previousAtom = rollback.preview.atoms.find(atom => atom.id === state.atomId);
  if (atom && !sameAtomLabelFields(atom, previousAtom)) {
    rollback.supersededBefore = { molecule: current, atom };
    rollback.changedAtomIds.clear();
    rollback.clearedAtomIds.clear();
    // The superseding label's atom, charge included, is the new baseline. A charge that edit changed
    // too is its own, so later uncharged draft writes keep it (`atomLabelDraftWriteCharge`); Cancel
    // already undoes to it through `supersededBefore`. A label-only edit leaves the charge alone, so
    // an outside charge recorded earlier (`chargeBefore`) is still that edit's and is kept, or the
    // next uncharged write would fall back to the starting charge and overwrite it.
    if (previousAtom && atom.formalCharge !== previousAtom.formalCharge) rollback.chargeBefore = atom.formalCharge;
  } else if (atom && previousAtom && atom.formalCharge !== previousAtom.formalCharge) {
    // A charge edit alone does not supersede the label, but the charge is now that edit's: this and
    // later draft writes are undone to it (`restoreAtomLabelDraft`).
    rollback.chargeBefore = atom.formalCharge;
  }
  const currentData = atomData(current);
  const previousData = atomData(rollback.preview);
  const previewData = atomData(preview);
  for (const atom of (rollback.supersededBefore?.molecule ?? state.draftBeforeMolecule).atoms) {
    if (atom.id === state.atomId) continue;
    if (currentData.get(atom.id) !== previousData.get(atom.id)) {
      rollback.changedAtomIds.add(atom.id);
    }
    if (currentData.get(atom.id) !== previewData.get(atom.id)) {
      rollback.clearedAtomIds.add(atom.id);
    }
  }
  rollback.preview = preview;
}

function moleculeDraftPayload(molecule: MoleculeObject): string {
  return JSON.stringify({ ...molecule, structure: undefined, structureFormat: undefined,
    chemistry: undefined, x: undefined, y: undefined, width: undefined, height: undefined });
}

/**
 * Fields written by nativeAtomWithElement and relabel's import-H cleanup, and the formal charge when
 * the draft wrote it (a typed "Zn2+" sets +2): cancelling puts back the element and the charge alike.
 * A charge that differs from the draft's own preview was set by another edit and is kept
 * (`chargeBefore` undefined). A charge another edit set between two draft writes is the one the
 * later writes are undone to (`chargeBefore`, from `AtomLabelDraftRollback.chargeBefore`).
 */
function restoreAtomLabelFields(
  atom: MoleculeAtom,
  before: MoleculeAtom,
  chargeBefore: number | undefined
): MoleculeAtom {
  const restored = { ...atom };
  const fields = [
    "element", "isotope", "labelVisible", "labelLiteral", "labelAsGroup", "labelBondSide", "warningSuppressed",
    "hydrogenCount"
  ] as const;
  for (const key of fields) {
    if (Object.hasOwn(before, key)) Object.assign(restored, { [key]: before[key] });
    else delete restored[key];
  }
  if (chargeBefore !== undefined) restored.formalCharge = chargeBefore;
  // Keep the original record (including optional-field ordering) for an exact untouched rollback.
  const keys = Object.keys(restored) as Array<keyof MoleculeAtom>;
  return keys.length === Object.keys(before).length &&
    keys.every(key => Object.hasOwn(before, key) && JSON.stringify(restored[key]) === JSON.stringify(before[key]))
    ? before : restored;
}

/** Roll back preview data directly: a chemistry patch would clear imported H hints again. */
export function restoreAtomLabelDraft(document: ChemDraftDocument, state: AtomLabelDraftState): ChemDraftDocument {
  if (!documentOwnsAtomLabelDraft(document, state)) return document;
  const pages = document.pages.map(page => ({
    ...page,
    objects: page.objects.map(object => {
      if (object.id !== state.objectId || object.type !== "molecule" || !object.atoms.some(a => a.id === state.atomId)) return object;
      const rollback = state.draftRollback;
      const before = rollback.supersededBefore?.molecule ?? state.draftBeforeMolecule;
      const beforeAtoms = new Map(before.atoms.map(atom => [atom.id, atom]));
      const currentData = atomData(object);
      const previewData = atomData(rollback.preview);
      const atoms = object.atoms.map(atom => {
        if (atom.id === state.atomId) {
          // The draft owns the charge only while it is still the one its last write left; it is
          // then undone to the charge before the draft or, if another edit changed it between
          // draft writes, to that edit's charge (`recordAtomLabelDraftRollback`).
          const labelBefore = rollback.supersededBefore?.atom ?? state.draftBeforeAtom;
          const preview = rollback.preview.atoms.find(a => a.id === state.atomId);
          const draftOwnsCharge = preview?.formalCharge === atom.formalCharge;
          return restoreAtomLabelFields(atom, labelBefore,
            draftOwnsCharge ? rollback.chargeBefore ?? labelBefore.formalCharge : undefined);
        }
        // Relabel patches can drop orphaned import hints on other atoms. Restore those atoms only
        // if neither an external atom/style edit nor an incident-bond edit superseded the preview.
        return rollback.clearedAtomIds.has(atom.id) && !rollback.changedAtomIds.has(atom.id) &&
          currentData.get(atom.id) === previewData.get(atom.id)
          ? beforeAtoms.get(atom.id) ?? atom : atom;
      });
      const restored = { ...object, atoms };
      // An exact rollback keeps the original imported serialization and metadata, including fields
      // the native writer cannot reproduce. Any surviving change to this molecule needs fresh data.
      if (moleculeDraftPayload(restored) === moleculeDraftPayload(before)) return before;
      const storedSmiles = tryNativeSingleBondGraphSmiles(atoms, object.bonds);
      const refreshed = normalizeNativeMoleculeGeometry({
        ...restored,
        structureFormat: "smiles",
        structure: "smiles" in storedSmiles ? storedSmiles.smiles : "",
        chemistry: nativeSingleBondGraphMetadata(atoms, object.bonds)
      });
      return JSON.stringify(refreshed) === JSON.stringify(object) ? object : refreshed;
    })
  }));
  return pages.every((page, i) => page.objects.every((object, j) => object === document.pages[i]!.objects[j]))
    ? document : { ...document, pages };
}
