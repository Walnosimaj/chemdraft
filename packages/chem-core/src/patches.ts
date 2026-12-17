import { z } from "zod";
import {
  ChemDraftDocumentSchema,
  DocumentObjectSchema,
  PageLayoutSchema,
  parseWithValidatedImage,
  type AnnotationObject,
  type BondRef,
  type BracketObject,
  type ChemDraftDocument,
  type CrossingOverride,
  type DocumentObject,
  type DocumentPage,
  type GraphicObject,
  type ImageObjectData,
  type MoleculeBond,
  type MoleculeObject,
  type PageLayout,
  type ReactionObject
} from "./schemas";
import { cloneDocument, toIsoTimestamp } from "./document";
import { engineDocuments } from "./engineDocuments";
import { pageMarginFromLayout } from "./page-layout";
import { clearChangedAtomHydrogenHints, dropOrphanedHydrogenHints } from "./hydrogenHints";
import { nativeDrawingStyleFromObjectStyle, nativeTextStyleFromObjectStyle,
  type NativeDrawingStyle, type NativeTextStyle } from "./styles";
import { bracketPairUsage } from "./bracketSemantics";
import { bracketPairs, retainBracketIdentity, sameBracketIdentity,
  withoutBracketPairMetadata, withBracketChemistryWarnings } from "./brackets";
import { planImportedRepeatUnitDeletion, resolveRepeatUnitAtomMembership, type RepeatUnitMembershipOptions } from "./repeatUnitMembership";
import { rotatePointAboutCenter } from "./pointRotation";
import { nativeExtensionObjectScope, retainNativeExtension } from "./nativeCompatibilityState";
import { holdObjectIdentities, retainObjectIdentity } from "./objectIdentity";

export type ObjectReorderPlacement = "front" | "back" | "forward" | "backward";

export type DocumentPatch =
  | { op: "batch"; patches: DocumentPatch[] }
  | { op: "addObject"; pageId: string; object: DocumentObject }
  | { op: "removeObject"; objectId: string }
  | { op: "updateObject"; objectId: string; changes: Partial<DocumentObject> }
  | { op: "updatePageLayout"; pageId: string; layout: PageLayout }
  | { op: "moveObject"; objectId: string; x: number; y: number }
  | { op: "reorderObject"; objectId: string; placement: ObjectReorderPlacement }
  | { op: "setObjectOrder"; pageId: string; objectIds: string[] }
  | { op: "setCrossingOverride"; pageId: string; crossing: CrossingOverride }
  | { op: "clearCrossingOverride"; pageId: string; bonds: [BondRef, BondRef] }
  | { op: "setSelection"; pageId?: string; objectIds: string[] }
  | { op: "setDrawingDefaults"; drawing: NativeDrawingStyle; text: NativeTextStyle }
  | { op: "addAnnotation"; pageId: string; annotation: AnnotationObject }
  | { op: "removeAnnotation"; annotationId: string };

/** A batch is bounded and flat; leaf operations are validated by the patch engine. */
export const BatchDocumentPatchSchema = z.object({
  op: z.literal("batch"),
  patches: z.array(z.object({ op: z.string().min(1) }).passthrough().refine(
    (patch) => patch.op !== "batch", "Nested batch patches are not allowed."
  )).min(1).max(256)
}).strict();

export interface ApplyPatchOptions {
  now?: Date | string;
  /** Trusted host preflight, before a removal run in the atomic draft. Throw to refuse the batch.
   * The draft is borrowed for inspection only; do not mutate or retain it. */
  beforeRemoveObjects?: (document: ChemDraftDocument, objectIds: readonly string[]) => void;
  /** Graph transfers preserve their atoms. Scoped writes defer cleanup until the host accepts them. */
  preserveRepeatUnitBrackets?: boolean;
  /** Scoped writes validate the authored edit before cleaning up group membership. */
  deferGroupCleanup?: boolean;
  /** Reviewed edits may only remove the orphaned pairs that the host captured for review. */
  allowOrphanedRepeatUnitRemoval?: (unit: OrphanedRepeatUnit) => boolean;
  /** Trusted host preflight for a parsed add or update, before draft normalization can prune links. */
  beforeObjectWrite?: (pageId: string, previous: DocumentObject | undefined, next: DocumentObject) => void;
  /**
   * Trusted host preflight, called before each operation that acts on objects already in the draft
   * (remove, update, move, reorder, set order, remove annotation) with the objects it is about to act
   * on, resolved in the draft as it stands at that moment. A bare id names its first occurrence in
   * page order then, so an earlier operation of the same batch can change which object a later one
   * reaches. An operation whose target does not exist gets no targets (it fails afterwards). Throw to
   * refuse the batch. The draft and targets are borrowed for inspection only.
   */
  beforeObjectTargets?: (document: ChemDraftDocument, patch: DocumentPatch, targets: readonly PatchObjectTarget[]) => void;
}

/** An object a patch operation is about to act on, and the page it is on (`beforeObjectTargets`). */
export interface PatchObjectTarget {
  pageId: string;
  object: DocumentObject;
}

export class DocumentPatchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DocumentPatchError";
  }
}

export function applyPatch(
  document: ChemDraftDocument,
  patch: DocumentPatch,
  options: ApplyPatchOptions = {}
): ChemDraftDocument {
  return applyPatches(document, [patch], options);
}


/**
 * Apply `patches` in order; each sees the result of the ones before it, and any that fails throws
 * with nothing applied.
 *
 * The result shares every object, page field, and array the patches did not touch with `document`
 * (structural sharing). Each patch used to start from a full deep copy — a JSON round trip plus a
 * schema parse of the whole document — and end with another full parse, so an edit to one object
 * of a 5,000-molecule page cost about a second, and every undo snapshot was an independent
 * multi-megabyte copy. Now an edit costs roughly the size of what it changes, and snapshots share
 * their unchanged objects. What changes is still validated: added and updated objects through
 * `DocumentObjectSchema` as before, and every page's shell (layout, margins, crossings) and the
 * document's own fields through the full schemas.
 *
 * A `document` that is not an engine document is first copied with `cloneDocument` (each copy keeps its
 * original's identity), so with patches the result is always an adopted, pre-identified document.
 *
 * Sharing makes in-place mutation of a returned document unsafe: it would reach every snapshot that
 * shares the object. Under test, results are therefore deep-frozen, so any such mutation throws.
 */
export function applyPatches(
  document: ChemDraftDocument,
  patches: DocumentPatch[],
  options: ApplyPatchOptions = {}
): ChemDraftDocument {
  if (patches.length === 0) {
    // Nothing to apply: `document` comes back as it is, whether or not it is an engine document. This
    // return performs no cloning, adoption, or identity minting. A non-engine input is returned unadopted
    // and is not newly pre-identified; an already-engine input remains adopted and pre-identified
    // (objectIdentity.ts, `holdObjectIdentities`).
    return document;
  }
  // Validate batches before creating a draft, then use the existing atomic engine.
  patches = patches.flatMap((patch) => {
    if (patch.op !== "batch") return [patch];
    BatchDocumentPatchSchema.parse(patch);
    return patch.patches;
  });
  const base = engineDocuments.has(document) ? document : cloneDocument(document);
  const draft = createDraft(base);
  for (let index = 0; index < patches.length; ) {
    const patch = patches[index]!;
    if (patch.op === "removeObject") {
      // A run of removals (deleting a selection) is one pass over the page. One at a time, each
      // splice left the id index stale and each re-filtered the selection: deleting 5,000 selected
      // objects did 25 million steps. The result is the same as removing them in order.
      let end = index + 1;
      while (end < patches.length && patches[end]!.op === "removeObject") {
        end += 1;
      }
      if (options.beforeObjectTargets) {
        // As removeObjects applies the run: each removal takes the next remaining occurrence of its id.
        const taken = new Map<string, number>();
        for (const entry of patches.slice(index, end)) {
          const objectId = (entry as Extract<DocumentPatch, { op: "removeObject" }>).objectId;
          const occurrence = taken.get(objectId) ?? 0;
          taken.set(objectId, occurrence + 1);
          const target = nthObjectWithId(draft, objectId, occurrence);
          options.beforeObjectTargets(draft, entry, target ? [target] : []);
        }
      }
      options.beforeRemoveObjects?.(draft, patches.slice(index, end).map(entry =>
        (entry as Extract<DocumentPatch, { op: "removeObject" }>).objectId));
      if (end - index > 1) {
        removeObjects(draft, patches.slice(index, end).map((entry) => (entry as { objectId: string }).objectId));
        index = end;
        continue;
      }
    } else if (options.beforeObjectTargets) {
      options.beforeObjectTargets(draft, patch, patchObjectTargets(draft, patch));
    }
    try {
      applyPatchInPlace(draft, patch, options.beforeObjectWrite);
    } catch (error) {
      if (error instanceof z.ZodError) throw new DocumentPatchError(error.message);
      throw error;
    }
    index += 1;
  }
  const removesObjects = patches.some(patch => patch.op === "removeObject" || patch.op === "removeAnnotation");
  let orphaned: OrphanedRepeatUnit[] = [];
  if (!options.preserveRepeatUnitBrackets && (removesObjects ||
    patches.some(patch => patch.op === "updateObject" && "atoms" in patch.changes))) {
    const planned = planRepeatUnitDeletion(base, draft, false);
    orphaned = options.allowOrphanedRepeatUnitRemoval
      ? planned.orphaned.filter(options.allowOrphanedRepeatUnitRemoval) : planned.orphaned;
    const { importedEdits } = planned;
    if (importedEdits.size) {
      for (const page of draft.pages) {
        page.objects = page.objects.map(object => importedEdits.get(object) ?? object);
      }
    }
  }
  if (orphaned.length || (removesObjects && !options.deferGroupCleanup)) {
    pruneDeletedObjects(draft, orphaned, base);
  }
  draft.updatedAt = toIsoTimestamp(options.now ?? new Date());
  const next = validateDraft(draft);
  holdObjectIdentities(next);
  engineDocuments.add(next);
  if (freezeResults) {
    deepFreezeNew(next);
  }
  return next;
}

/**
 * Whether the document has been admitted to the engine, including as a patch result or through
 * `toEngineDocument`, `admitParsedDocument`, or `adoptDerivedDocument`. Such a document is already validated and normalized, so a consumer that
 * would otherwise re-parse it — a save, run after every pause in editing — can use it as it is.
 */
export function isEngineDocument(document: ChemDraftDocument): boolean {
  return engineDocuments.has(document);
}

/**
 * `document` as an engine document: validated and normalized once, now, as a patch would on its
 * first edit. For a document that enters from outside — opened, restored, created — so that saves
 * before the first edit skip re-validation and the first edit shares its unchanged objects rather
 * than deep-copying the whole page. For a non-engine input, the result is an independent copy and the input is not adopted,
 * since its caller may still hold and mutate it. An already-engine input is returned unchanged. The copy is pre-identified, and each copied object
 * keeps the identity of its original, including one the original was given with `retainObjectIdentity`
 * while outside every document: a trusted caller is needed to submit such a document.
 */
export function toEngineDocument(document: ChemDraftDocument): ChemDraftDocument {
  if (engineDocuments.has(document)) {
    return document;
  }
  const admitted = cloneDocument(document);
  holdObjectIdentities(admitted);
  engineDocuments.add(admitted);
  if (freezeResults) {
    deepFreezeNew(admitted);
  }
  return admitted;
}

/**
 * `document` admitted to the engine as it is, without the copy `toEngineDocument` makes. For a
 * document the caller has just produced by a full schema parse (`parseDocument`,
 * `deserializeDocument`, `createEmptyDocument`, an importer's `ChemDraftDocumentSchema.parse`)
 * and hands over outright: opening a 5,000-molecule file spent 150–200 ms copying and re-parsing
 * a result that had been parsed moments before and that nothing else held.
 *
 * The contract is the caller's to keep, because it cannot be checked here. The document must be a
 * schema-parse result — validated and normalized, not merely shaped like one — and the caller must
 * not retain, mutate, or share it afterwards: the engine will share its objects with every later
 * patch result and undo snapshot, so a later mutation would reach all of them. Under test it is
 * deep-frozen, like every engine document, so such a mutation throws. When in doubt, use
 * `toEngineDocument`. The document is pre-identified in place: an object that already holds an
 * identity keeps it, so the caller must be trusted not to have given one to an object that was
 * outside every document (objectIdentity.ts, `holdObjectIdentities`).
 */
export function admitParsedDocument(document: ChemDraftDocument): ChemDraftDocument {
  if (engineDocuments.has(document)) {
    return document;
  }
  holdObjectIdentities(document);
  engineDocuments.add(document);
  if (freezeResults) {
    deepFreezeNew(document);
  }
  return document;
}

/**
 * `next`, re-admitted to the engine's structural sharing. For a document the app derived from an
 * engine result by replacing whole objects — a normalization pass such as charge-mark reconciliation
 * — without going through a patch. A derived document is otherwise unknown to the engine, so the
 * next patch deep-copied and re-parsed all of it into new values: the undo history stopped sharing,
 * and every per-object render cache missed at once.
 *
 * Objects `next` shares with `base` were validated when `base` was produced; only the others are
 * parsed, and the document and page shells are validated as a patch result's are — including any
 * compatibility, styles, or plugin data `next` replaced. Throws, like a
 * patch, when a replaced object is invalid. `next` comes back unchanged when `next` is `base` itself, when
 * `next` is already an engine document, or when `base` is not an engine document. These returns perform
 * no cloning, adoption, or identity minting. A non-engine input is returned unadopted and is not newly
 * pre-identified; an already-engine input remains adopted and pre-identified. Otherwise the result is pre-identified, and an
 * object of `next` that holds an identity keeps it, so the caller must be trusted not to have given
 * one to a value outside every document (objectIdentity.ts, `holdObjectIdentities`).
 */
export function adoptDerivedDocument(base: ChemDraftDocument, next: ChemDraftDocument): ChemDraftDocument {
  if (next === base || !engineDocuments.has(base) || engineDocuments.has(next)) {
    return next;
  }
  const validated = new Set<DocumentObject>();
  for (const page of base.pages) {
    for (const object of page.objects) {
      validated.add(object);
    }
  }
  let replaced: Map<DocumentObject, DocumentObject> | undefined;
  const adopted = validateDraft({
    ...next,
    selection: { ...next.selection, objectIds: [...next.selection.objectIds] },
    pages: next.pages.map((page) => {
      return {
        ...page,
        objects: page.objects.map(object => {
          if (validated.has(object)) return object;
          const parsed = DocumentObjectSchema.parse(object);
          retainBracketIdentity(object, parsed);
          // A derived value continues the base object it replaced, unless it has an identity of its own.
          replaced ??= replacedObjects(base, next, validated);
          const predecessor = replaced.get(object);
          if (predecessor) retainObjectIdentity(predecessor, object);
          retainObjectIdentity(object, parsed);
          return parsed;
        }),
        crossings: [...page.crossings]
      };
    })
  }, {
    // Shell fields `next` still shares with `base` were validated with it; replaced ones were not.
    compatibility: next.compatibility !== base.compatibility,
    styles: next.styles !== base.styles,
    plugins: next.plugins !== base.plugins
  });
  holdObjectIdentities(adopted);
  engineDocuments.add(adopted);
  if (freezeResults) {
    deepFreezeNew(adopted);
  }
  return adopted;
}

/**
 * Each derived value that replaced a base object in place, mapped to that base object.
 * adoptDerivedDocument is for normalization passes that swap an object for an edited copy of itself,
 * so such a copy continues the object's host identity. A value can only be told to continue a base
 * object when nothing else could be that object's copy: across the WHOLE document, the id names exactly
 * one base object that is gone from `next` and exactly one new value (one `base` does not hold), both on
 * the same page, of the same type, and the id is unique on that page in both documents.
 *
 * Anything else carries nothing (objectIdentity.ts: fail closed). In particular an edited copy moved to
 * another page while an unrelated same-id object took the original page leaves two new values with
 * the id, so neither inherits: a newcomer must never receive the selected object's identity, and which
 * value is the moved copy cannot be read from the values themselves.
 */
function replacedObjects(base: ChemDraftDocument, next: ChemDraftDocument,
  validated: ReadonlySet<DocumentObject>): Map<DocumentObject, DocumentObject> {
  type Located = { pageId: string; object: DocumentObject };
  const kept = new Set(next.pages.flatMap(page => page.objects));
  const gone = new Map<string, Located[]>(), fresh = new Map<string, Located[]>();
  const add = (map: Map<string, Located[]>, pageId: string, object: DocumentObject) => {
    const list = map.get(object.id);
    if (list) list.push({ pageId, object });
    else map.set(object.id, [{ pageId, object }]);
  };
  for (const page of base.pages) {
    for (const object of page.objects) if (!kept.has(object)) add(gone, page.id, object);
  }
  for (const page of next.pages) {
    for (const object of page.objects) if (!validated.has(object)) add(fresh, page.id, object);
  }
  // First page wins for a repeated page id, as Array.prototype.find does.
  const pagesById = (pages: ChemDraftDocument["pages"]) => {
    const map = new Map<string, ChemDraftDocument["pages"][number]>();
    for (const page of pages) if (!map.has(page.id)) map.set(page.id, page);
    return map;
  };
  const basePageById = pagesById(base.pages), nextPageById = pagesById(next.pages);
  // Per call only: an unchanged page shares its objects array between base and next.
  const uniqueByPage = new Map<readonly DocumentObject[], Map<string, DocumentObject | undefined>>();
  const uniqueOf = (objects: readonly DocumentObject[]) => {
    let unique = uniqueByPage.get(objects);
    if (!unique) uniqueByPage.set(objects, unique = uniqueObjectsById(objects));
    return unique;
  };
  const replaced = new Map<DocumentObject, DocumentObject>();
  for (const [id, successors] of fresh) {
    const predecessors = gone.get(id);
    if (successors.length !== 1 || predecessors?.length !== 1) continue;
    const [successor] = successors as [Located], [predecessor] = predecessors as [Located];
    if (successor.pageId !== predecessor.pageId || successor.object.type !== predecessor.object.type) continue;
    const basePage = basePageById.get(predecessor.pageId);
    const nextPage = nextPageById.get(successor.pageId);
    if (!basePage || !nextPage || uniqueOf(basePage.objects).get(id) !== predecessor.object ||
      uniqueOf(nextPage.objects).get(id) !== successor.object) continue;
    replaced.set(successor.object, predecessor.object);
  }
  return replaced;
}

/** Each id's object, or undefined for an id that names several objects. */
function uniqueObjectsById(objects: readonly DocumentObject[]): Map<string, DocumentObject | undefined> {
  const byId = new Map<string, DocumentObject | undefined>();
  for (const object of objects) byId.set(object.id, byId.has(object.id) ? undefined : object);
  return byId;
}

/** Fresh containers for everything a patch can write: the document, its selection, each page, and
 *  each page's objects and crossings arrays. Objects and every other field are shared. */
function createDraft(document: ChemDraftDocument): ChemDraftDocument {
  return {
    ...document,
    selection: { ...document.selection, objectIds: [...document.selection.objectIds] },
    pages: document.pages.map((page) => ({ ...page, objects: [...page.objects], crossings: [...page.crossings] }))
  };
}

/**
 * Validate a draft without re-parsing its objects: they were either validated when the base was
 * produced, or on entry through addObject/updateObject. The document and page schemas (strictness,
 * defaults, the page-layout and crossing refinements) run on the draft with object arrays emptied,
 * and the real arrays go back afterwards.
 */
function validateDraft(
  draft: ChemDraftDocument,
  unvalidated: { compatibility?: boolean; styles?: boolean; plugins?: boolean } = {}
): ChemDraftDocument {
  for (const page of draft.pages) {
    if (!page.objects.some(object => object.type === "bracket")) continue;
    const pairs = bracketPairs(page.objects);
    const objects = new Map(page.objects.map(object => [object.id, object]));
    page.objects = page.objects.map(object => {
      if (object.type !== "bracket") return object;
      if (object.pairId && !pairs.has(object.pairId)) {
        // An orphaned bracket loses its pair metadata, not its host identity (objectIdentity.ts).
        const plain = withoutBracketPairMetadata(object);
        retainObjectIdentity(object, plain);
        return plain;
      }
      const containedObjectIds = object.containedObjectIds.filter(id => objects.has(id));
      const crossingBondIds = object.crossingBondIds?.filter(ref => {
        const molecule = objects.get(ref.objectId);
        return molecule?.type === "molecule" && molecule.bonds.some(bond => bond.id === ref.bondId);
      });
      if (containedObjectIds.length === object.containedObjectIds.length && crossingBondIds?.length === object.crossingBondIds?.length) return object;
      const pruned = { ...object, containedObjectIds, ...(crossingBondIds ? { crossingBondIds } : {}) };
      retainBracketIdentity(object, pruned);
      retainObjectIdentity(object, pruned);
      return pruned;
    });
  }
  // Compatibility warnings and plugin data pass through by reference. Drawing-default patches
  // replace styles with field-validated native values; other style metadata stays validated on the
  // base. Re-parsing these fields re-created every warning object
  // on every edit — an imported page can carry thousands — and each undo step kept its own copy.
  // A derived document may have replaced them, though (`unvalidated`), and those are parsed like
  // any other shell field: a save no longer re-parses an engine document, so an invalid field
  // admitted here would be written to a file that then refuses to open.
  const shell = ChemDraftDocumentSchema.parse({
    ...draft,
    compatibility: unvalidated.compatibility ? draft.compatibility : { warnings: [] },
    styles: unvalidated.styles ? draft.styles : {},
    plugins: unvalidated.plugins ? draft.plugins : {},
    pages: draft.pages.map((page) => ({ ...page, objects: [] }))
  });
  return withBracketChemistryWarnings({
    ...shell,
    compatibility: unvalidated.compatibility ? shell.compatibility : draft.compatibility,
    styles: unvalidated.styles ? shell.styles : draft.styles,
    plugins: unvalidated.plugins ? shell.plugins : draft.plugins,
    pages: shell.pages.map((page, index) => ({ ...page, objects: draft.pages[index]!.objects }))
  });
}

const freezeResults =
  typeof process !== "undefined" && typeof process.env === "object" && process.env.VITEST !== undefined;

/** Freeze everything reachable that is not frozen yet. Shared subtrees are already frozen, so the
 *  cost is proportional to what the batch created. */
function deepFreezeNew(value: unknown): void {
  if (value === null || typeof value !== "object" || Object.isFrozen(value)) {
    return;
  }
  Object.freeze(value);
  for (const child of Object.values(value as Record<string, unknown>)) {
    deepFreezeNew(child);
  }
}

export type OrphanedRepeatUnit = {
  pageId: string;
  bracketIds: readonly string[];
  brackets: readonly BracketObject[];
  deletedMoleculeIds: ReadonlySet<string>;
};

const deletionMembershipOptions: RepeatUnitMembershipOptions = {
  atomPosition: (molecule, atom) => molecule.rotation === 0 ? atom : rotatePointAboutCenter(atom, {
    x: molecule.x + molecule.width / 2,
    y: molecule.y + molecule.height / 2
  }, molecule.rotation * Math.PI / 180)
};

/** Only a loss of original members can orphan a pair. Resolve against the complete edit so
 * a replacement can keep a member and an explicitly erased glyph still supplies its geometry. */
export function planOrphanedRepeatUnitCleanup(before: ChemDraftDocument, after: ChemDraftDocument,
  { wholeMoleculesOnly = false }: { wholeMoleculesOnly?: boolean } = {}): OrphanedRepeatUnit[] {
  return planRepeatUnitDeletion(before, after, wholeMoleculesOnly).orphaned;
}

function planRepeatUnitDeletion(before: ChemDraftDocument, after: ChemDraftDocument, wholeMoleculesOnly: boolean) {
  const orphaned: OrphanedRepeatUnit[] = [];
  const importedEdits = new Map<DocumentObject, BracketObject>();
  for (const originalPage of before.pages) {
    const pairs = bracketPairs(originalPage.objects);
    if (!pairs.size) continue;
    const page = after.pages.find(page => page.id === originalPage.id);
    if (!page) continue;
    const originalIds = new Set<string>();
    const ambiguousIds = new Set<string>();
    for (const object of originalPage.objects) {
      if (originalIds.has(object.id)) ambiguousIds.add(object.id);
      originalIds.add(object.id);
    }
    const objectsById = new Map<string, DocumentObject[]>();
    for (const object of page.objects) {
      const entries = objectsById.get(object.id) ?? [];
      entries.push(object);
      objectsById.set(object.id, entries);
    }
    // Atom moves also carry an atoms patch. Skip enclosure resolution when no ids disappeared.
    const hasDeletion = originalPage.objects.some(object => {
      if (object.type !== "molecule") return false;
      const surviving = objectsById.get(object.id)?.filter(candidate => candidate.type === "molecule") ?? [];
      if (!surviving.length) return true;
      if (wholeMoleculesOnly || !object.atoms.length || surviving.some(candidate => candidate.atoms === object.atoms)) return false;
      const atomIds = new Set(surviving.flatMap(candidate => candidate.atoms.map(atom => atom.id)));
      return object.atoms.some(atom => !atomIds.has(atom.id));
    });
    if (!hasDeletion) continue;
    for (const pair of pairs.values()) {
      if (bracketPairUsage(pair) !== "sru" || pair.some(bracket => ambiguousIds.has(bracket.id))) continue;
      let survivingGlyphs = 0;
      const finalGeometry = pair.map(bracket => {
        const entries = objectsById.get(bracket.id);
        if (!entries) return bracket;
        if (entries.length !== 1 || entries[0].type !== "bracket" || !sameBracketIdentity(bracket, entries[0])) return undefined;
        survivingGlyphs += 1;
        return entries[0];
      });
      if (!finalGeometry.every(bracket => bracket !== undefined) || !survivingGlyphs ||
        (wholeMoleculesOnly && survivingGlyphs !== pair.length) || bracketPairUsage(finalGeometry) !== "sru") continue;
      const imported = planImportedRepeatUnitDeletion(pair, originalPage.objects, objectsById, wholeMoleculesOnly);
      const deletedMoleculeIds = imported?.deletedMoleculeIds ?? new Set<string>();
      if (imported) {
        if (!wholeMoleculesOnly && imported.deletedAtoms.length && survivingGlyphs === pair.length) {
          for (const bracket of finalGeometry) {
            if (!bracket.compatibility) continue;
            const edited = { ...bracket, compatibility: {
              ...bracket.compatibility, unknown: { ...bracket.compatibility.unknown, cdxmlBracketDeletedAtoms: imported.deletedAtoms }
            } };
            retainBracketIdentity(bracket, edited);
            retainObjectIdentity(bracket, edited);
            importedEdits.set(bracket, edited);
          }
        }
        if (!imported.orphaned) continue;
      } else {
        const { members, structureOnlyMembers } = resolveRepeatUnitAtomMembership(pair, originalPage.objects, deletionMembershipOptions);
        if (!members.length && !structureOnlyMembers.length) continue;
        const survivingMolecules = (molecule: MoleculeObject): MoleculeObject[] => {
          const present = objectsById.get(molecule.id)?.filter((object): object is MoleculeObject => object.type === "molecule") ?? [];
          if (!present.length) deletedMoleculeIds.add(molecule.id);
          return present;
        };
        if (structureOnlyMembers.some(molecule => survivingMolecules(molecule).length) || members.some(({ molecule, atomIds }) =>
          survivingMolecules(molecule).some(object => wholeMoleculesOnly || object.atoms.some(atom => atomIds.includes(atom.id))))) continue;
      }
      const finalMembership = resolveRepeatUnitAtomMembership(finalGeometry, page.objects, deletionMembershipOptions);
      if (finalMembership.members.length || finalMembership.structureOnlyMembers.length) continue;
      orphaned.push({ pageId: page.id, bracketIds: pair.map(bracket => bracket.id), brackets: pair, deletedMoleculeIds });
    }
  }
  return { orphaned, importedEdits };
}

/** Remove orphaned pairs and prune deleted group members after a scoped edit passes authorization. */
export function removeOrphanedRepeatUnitBrackets(document: ChemDraftDocument,
  orphaned: readonly OrphanedRepeatUnit[], authoredRemovals?: ReadonlyMap<string, ReadonlySet<string>>): ChemDraftDocument {
  if (!orphaned.length && !document.pages.some(page => {
    const removed = authoredRemovals?.get(page.id);
    return removed && page.objects.some(object => object.type === "group" && object.childObjectIds.some(id => removed.has(id)));
  })) return document;
  const draft = createDraft(document);
  // The authored document already passed validation and scope. Only prune references to the
  // deleted ids here. A general normalization pass could change surviving authored fields.
  pruneDeletedObjects(draft, orphaned, undefined, authoredRemovals);
  return admitParsedDocument(draft);
}

function pruneDeletedObjects(document: ChemDraftDocument, orphaned: readonly OrphanedRepeatUnit[],
  before?: ChemDraftDocument, authoredRemovals?: ReadonlyMap<string, ReadonlySet<string>>): void {
  const byPage = new Map<string, Set<string>>();
  for (const unit of orphaned) {
    const ids = byPage.get(unit.pageId) ?? new Set<string>();
    unit.bracketIds.forEach(id => ids.add(id));
    byPage.set(unit.pageId, ids);
  }
  const selectedPageId = document.selection.pageId ?? document.pages[0]?.id;
  for (const page of document.pages) {
    const originalPage = before?.pages.find(original => original.id === page.id);
    const glyphs = byPage.get(page.id);
    const removedHere = authoredRemovals?.get(page.id);
    if (!glyphs && ((!originalPage && !removedHere) || !page.objects.some(object => object.type === "group"))) continue;
    if (glyphs) page.objects = page.objects.filter(object => !glyphs.has(object.id));
    const survivingIds = new Set(page.objects.map(object => object.id));
    const removed = new Set(glyphs);
    const candidates = originalPage ? originalPage.objects.map(object => object.id) : removedHere ?? [];
    for (const id of candidates) if (!survivingIds.has(id)) removed.add(id);
    if (!removed.size) continue;
    pruneGroupReferences(page, removed, originalPage !== undefined);
    if (!originalPage && !glyphs) continue;
    if (!originalPage) {
      page.objects = page.objects.map(object => {
        if (object.type !== "bracket" || !object.containedObjectIds.some(id => removed.has(id))) return object;
        const pruned = { ...object, containedObjectIds: object.containedObjectIds.filter(id => !removed.has(id)) };
        retainBracketIdentity(object, pruned);
        retainObjectIdentity(object, pruned);
        return pruned;
      });
    }
    pruneObjectNativeExtensions(document, page.id, removed);
    pruneCrossings(page, crossing => !crossing.bonds.some(ref => removed.has(ref.objectId)));
    pruneReactionReferences(page, removed);
    if (page.id === selectedPageId) document.selection.objectIds = document.selection.objectIds.filter(id => !removed.has(id));
  }
}

function pruneGroupReferences(page: DocumentPage, removed: Set<string>, removeEmptyGroups: boolean): void {
  // Groups can themselves be children. Propagate removal of newly empty groups to their parents.
  let sizeBefore: number;
  do {
    sizeBefore = removed.size;
    page.objects = page.objects.flatMap<DocumentObject>(object => {
      if (object.type !== "group") return [object];
      const childObjectIds = object.childObjectIds.filter(id => !removed.has(id));
      if (childObjectIds.length === object.childObjectIds.length) return [object];
      if (childObjectIds.length || !removeEmptyGroups) {
        const pruned = { ...object, childObjectIds };
        retainObjectIdentity(object, pruned);
        return [pruned];
      }
      removed.add(object.id);
      return [];
    });
  } while (removed.size !== sizeBefore);
}

function applyPatchInPlace(next: ChemDraftDocument, patch: DocumentPatch, beforeObjectWrite: ApplyPatchOptions["beforeObjectWrite"]): void {
  switch (patch.op) {
    case "batch":
      throw new DocumentPatchError("Nested batch patches are not allowed.");
    case "addObject":
      addObject(next, patch.pageId, patch.object, beforeObjectWrite);
      break;
    case "removeObject":
      removeObject(next, patch.objectId);
      break;
    case "updateObject":
      updateObject(next, patch.objectId, patch.changes, beforeObjectWrite);
      break;
    case "updatePageLayout":
      updatePageLayout(next, patch.pageId, patch.layout);
      break;
    case "moveObject":
      updateObject(next, patch.objectId, { x: patch.x, y: patch.y });
      break;
    case "reorderObject":
      reorderObject(next, patch.objectId, patch.placement);
      break;
    case "setObjectOrder":
      setObjectOrder(next, patch.pageId, patch.objectIds);
      break;
    case "setCrossingOverride":
      setCrossingOverride(next, patch.pageId, patch.crossing);
      break;
    case "clearCrossingOverride":
      clearCrossingOverride(next, patch.pageId, patch.bonds);
      break;
    case "setSelection":
      setSelection(next, patch.pageId, patch.objectIds);
      break;
    case "setDrawingDefaults":
      next.styles = {
        ...next.styles,
        drawing: { ...nativeDrawingStyleFromObjectStyle({ ...patch.drawing }) },
        text: { ...nativeTextStyleFromObjectStyle({ ...patch.text }) }
      };
      break;
    case "addAnnotation":
      addObject(next, patch.pageId, patch.annotation, beforeObjectWrite);
      break;
    case "removeAnnotation":
      removeAnnotation(next, patch.annotationId);
      break;
    default:
      assertNever(patch);
  }
}

function addObject(document: ChemDraftDocument, pageId: string, object: DocumentObject,
  beforeObjectWrite: ApplyPatchOptions["beforeObjectWrite"]): void {
  const pageIndex = document.pages.findIndex((candidate) => candidate.id === pageId);
  const page = document.pages[pageIndex];
  if (!page) {
    throw new DocumentPatchError(`Cannot add object: page "${pageId}" does not exist.`);
  }

  if (findObject(document, object.id)) {
    throw new DocumentPatchError(`Cannot add object: object "${object.id}" already exists.`);
  }

  const parsed = DocumentObjectSchema.parse(object);
  beforeObjectWrite?.(pageId, undefined, parsed);
  // Every new molecule enters here, so this is where a stated H count whose aromatic bonds no longer
  // sit in a ring is dropped (see dropOrphanedHydrogenHints). Every other stated count is kept:
  // - an import, and a whole-molecule paste or duplicate, is the same chemistry as its source, so a
  //   count the file stated (owner ruling 1.2.3: kept as written and badged) comes with it;
  // - a fragment copy is rebuilt against its source molecule before it gets here
  //   (`clearChangedAtomHydrogenHints`), which has already dropped the count of every atom whose
  //   element, charge or bonds changed; this rule only catches a payload built elsewhere;
  // - a merge never gets here: it is an updateObject of the host, whose diff keeps the absorbed
  //   atoms' counts (they are new to it) and drops those of the two atoms the joining bond reaches;
  // - a split (deleting the bond between two parts) keeps both parts in one object, an
  //   updateObject that the same diff covers. A future split into separate objects must build
  //   each part that way too, or a cut atom keeps a count stated for its old bonds.
  if (parsed.type === "molecule") {
    parsed.atoms = dropOrphanedHydrogenHints(parsed.atoms, parsed.bonds);
  }
  page.objects.push(parsed);
  recordAppendedObject(document, pageIndex, parsed.id);
}

function removeObject(document: ChemDraftDocument, objectId: string): void {
  const location = findObject(document, objectId);
  if (!location) {
    throw new DocumentPatchError(`Cannot remove object: object "${objectId}" does not exist.`);
  }

  pruneObjectNativeExtensions(document, location.page.id, new Set([objectId]));
  location.page.objects.splice(location.objectIndex, 1);
  forgetShiftedDuplicateLocations(document);
  document.selection.objectIds = document.selection.objectIds.filter((id) => id !== objectId);
  pruneCrossings(location.page, (crossing) => !crossing.bonds.some((ref) => ref.objectId === objectId));
  pruneReactionReferences(location.page, new Set([objectId]));
}

function pruneObjectNativeExtensions(document: ChemDraftDocument, pageId: string, objectIds: ReadonlySet<string>, updated = false): void {
  const extensions = document.compatibility.nativeExtensions;
  if (!extensions?.length) return;
  const kept = extensions.flatMap(extension => {
    const scope = nativeExtensionObjectScope(extension);
    if (!scope || scope.pageId !== pageId || !objectIds.has(scope.objectId)) return [extension];
    const retained = updated && retainNativeExtension(document, extension);
    return retained ? [retained] : [];
  });
  if (kept.length === extensions.length && kept.every((extension, index) => extension === extensions[index])) return;
  // Replace the container: previous undo snapshots still own the complete original state.
  const compatibility = { ...document.compatibility };
  if (kept.length) compatibility.nativeExtensions = kept;
  else delete compatibility.nativeExtensions;
  document.compatibility = compatibility;
}

/** Replace changed reactions rather than mutating objects shared with undo snapshots. */
function pruneReactionReferences(page: DocumentPage, removed: ReadonlySet<string>): void {
  page.objects = page.objects.map(object => {
    if (object.type !== "reaction") return object;
    const pruned = pruneReactionObjectReferences(object, removed);
    retainObjectIdentity(object, pruned);
    return pruned;
  });
}

/** Pure removal rule, shared with write-scope checks. Returns the original object if unchanged. */
export function pruneReactionObjectReferences(object: ReactionObject, removed: ReadonlySet<string>): ReactionObject {
  const components = object.components.filter(component => !removed.has(component.objectId));
  const conditionsTextObjectIds = object.conditionsTextObjectIds.filter(id => !removed.has(id));
  const arrowObjectIds = object.arrowObjectIds?.filter(id => !removed.has(id));
  const plusObjectIds = object.plusObjectIds?.filter(id => !removed.has(id));
  const sourceReferences = object.compatibility?.unknown.cdxmlStepReferences;
  let compatibility = object.compatibility;
  if (compatibility && sourceReferences && typeof sourceReferences === "object" && !Array.isArray(sourceReferences)) {
    let changed = false;
    const references = Object.fromEntries(Object.entries(sourceReferences).map(([key, value]) => {
      if (!Array.isArray(value)) return [key, value];
      const kept = value.filter(id => typeof id !== "string" || !removed.has(id));
      if (kept.length !== value.length) changed = true;
      return [key, kept];
    }));
    if (changed) {
      compatibility = { ...compatibility, unknown: { ...compatibility.unknown, cdxmlStepReferences: references } };
    }
  }
  if (components.length === object.components.length && conditionsTextObjectIds.length === object.conditionsTextObjectIds.length
    && arrowObjectIds?.length === object.arrowObjectIds?.length && plusObjectIds?.length === object.plusObjectIds?.length
    && compatibility === object.compatibility) return object;
  return {
    ...object, components, conditionsTextObjectIds,
    ...(arrowObjectIds === undefined ? {} : { arrowObjectIds }),
    ...(plusObjectIds === undefined ? {} : { plusObjectIds }),
    ...(compatibility === undefined ? {} : { compatibility })
  };
}

/**
 * Remove `objectIds` as successive `removeObject` patches would: each removal takes the first
 * remaining object with that id, searching pages in order; every selection entry naming a removed id
 * goes; and each page drops the crossings that name an object removed from it.
 */
function removeObjects(document: ChemDraftDocument, objectIds: readonly string[]): void {
  // Fail before touching anything, and on the patch that would fail sequentially: walk the requests
  // in order against what each id has left, so the error names the first removal that finds nothing
  // (with one "a" and one "b", [b, a, a, b] fails on the second "a", not the second "b"). A request
  // whose id is missing altogether (undefined from a malformed plugin patch) finds nothing too.
  const available = new Map<string, number>();
  for (const id of objectIds) {
    available.set(id, 0);
  }
  for (const page of document.pages) {
    for (const object of page.objects) {
      const count = available.get(object.id);
      if (count !== undefined) {
        available.set(object.id, count + 1);
      }
    }
  }
  for (const id of objectIds) {
    const count = available.get(id)!;
    if (count === 0) {
      throw new DocumentPatchError(`Cannot remove object: object "${id}" does not exist.`);
    }
    available.set(id, count - 1);
  }

  const remaining = new Map<string, number>();
  for (const id of objectIds) {
    remaining.set(id, (remaining.get(id) ?? 0) + 1);
  }
  const removed = new Set<string>();
  for (const page of document.pages) {
    const removedHere = new Set<string>();
    const kept = page.objects.filter((object) => {
      const count = remaining.get(object.id);
      if (!count) {
        return true;
      }
      remaining.set(object.id, count - 1);
      removedHere.add(object.id);
      return false;
    });
    if (removedHere.size === 0) {
      continue;
    }
    pruneObjectNativeExtensions(document, page.id, removedHere);
    // The draft page owns a fresh objects array (createDraft), so it can simply be replaced; a spread
    // into splice would overflow the argument stack on a page of 100,000 objects.
    page.objects = kept;
    pruneCrossings(page, (crossing) => !crossing.bonds.some((ref) => removedHere.has(ref.objectId)));
    pruneReactionReferences(page, removedHere);
    removedHere.forEach((id) => removed.add(id));
  }
  forgetShiftedDuplicateLocations(document);
  document.selection.objectIds = document.selection.objectIds.filter((id) => !removed.has(id));
}

function reorderObject(
  document: ChemDraftDocument,
  objectId: string,
  placement: ObjectReorderPlacement
): void {
  const location = findObject(document, objectId);
  if (!location) {
    throw new DocumentPatchError(`Cannot reorder object: object "${objectId}" does not exist.`);
  }

  const objects = location.page.objects;
  const [object] = objects.splice(location.objectIndex, 1);
  const targetIndex =
    placement === "front"
      ? objects.length
      : placement === "back"
        ? 0
        : placement === "forward"
          ? Math.min(location.objectIndex + 1, objects.length)
          : Math.max(location.objectIndex - 1, 0);
  objects.splice(targetIndex, 0, object);
  forgetShiftedDuplicateLocations(document);
}

/**
 * Replace a page's stacking order in one step. Bring to Front used to emit one reorderObject per
 * object on the page, and every splice left the location index stale, so reordering one object on
 * a 5,000-object page took seconds. `objectIds` must be exactly the page's current ids, rearranged
 * — the same multiset, duplicates included — so the op can only permute, never add, drop, or
 * duplicate an object. Crossings and the selection name objects, not positions, so they stand.
 */
function setObjectOrder(document: ChemDraftDocument, pageId: string, objectIds: readonly string[]): void {
  const page = findPage(document, pageId, "set object order");
  if (objectIds.length !== page.objects.length) {
    throw new DocumentPatchError(
      `Cannot set object order: page "${pageId}" has ${page.objects.length} objects, but the order names ${objectIds.length}.`
    );
  }
  // Queue each id's objects in their current order, so equal ids keep their relative order and the
  // op stays a pure permutation even on a page that carries duplicate ids.
  const objectsById = new Map<string, DocumentObject[]>();
  for (const object of page.objects) {
    const queue = objectsById.get(object.id);
    if (queue) {
      queue.push(object);
    } else {
      objectsById.set(object.id, [object]);
    }
  }
  const taken = new Map<string, number>();
  const ordered = objectIds.map((id) => {
    const used = taken.get(id) ?? 0;
    const object = objectsById.get(id)?.[used];
    if (!object) {
      throw new DocumentPatchError(
        `Cannot set object order: object "${id}" is not on page "${pageId}" as many times as the order names it.`
      );
    }
    taken.set(id, used + 1);
    return object;
  });
  // Equal lengths, and every entry drawn from a distinct slot of the page: a permutation. The draft
  // page owns its objects array (createDraft), so it can be replaced outright.
  page.objects = ordered;
  objectLocationIndexes.delete(document);
}

function setSelection(document: ChemDraftDocument, pageId: string | undefined, objectIds: string[]): void {
  const targetPageId = pageId ?? document.selection.pageId ?? document.pages[0]?.id;
  const page = document.pages.find((candidate) => candidate.id === targetPageId);

  if (!page) {
    throw new DocumentPatchError(`Cannot set selection: page "${targetPageId}" does not exist.`);
  }

  // A set, not `some` per id: selecting all of a 5,000-object page was 25 million comparisons.
  const pageObjectIds = new Set(page.objects.map((object) => object.id));
  const missingObjectId = objectIds.find((objectId) => !pageObjectIds.has(objectId));
  if (missingObjectId) {
    throw new DocumentPatchError(`Cannot set selection: object "${missingObjectId}" does not exist on page "${page.id}".`);
  }

  document.selection = {
    pageId: page.id,
    objectIds: [...objectIds]
  };
}

function updatePageLayout(document: ChemDraftDocument, pageId: string, layout: PageLayout): void {
  const page = document.pages.find((candidate) => candidate.id === pageId);
  if (!page) {
    throw new DocumentPatchError(`Cannot update page layout: page "${pageId}" does not exist.`);
  }

  const parsedLayout = PageLayoutSchema.parse(layout);
  page.layout = parsedLayout;
  page.width = parsedLayout.widthPx;
  page.height = parsedLayout.heightPx;
  page.margin = pageMarginFromLayout(parsedLayout);
}

function updateObject(
  document: ChemDraftDocument,
  objectId: string,
  changes: Partial<DocumentObject>,
  beforeObjectWrite?: ApplyPatchOptions["beforeObjectWrite"]
): void {
  const location = findObject(document, objectId);
  if (!location) {
    throw new DocumentPatchError(`Cannot update object: object "${objectId}" does not exist.`);
  }

  if ("id" in changes && changes.id !== objectId) {
    throw new DocumentPatchError("Cannot update object identity through an updateObject patch.");
  }

  if ("type" in changes && changes.type !== location.object.type) {
    throw new DocumentPatchError("Cannot update object type through an updateObject patch.");
  }

  const updated = mergeObjectChanges(location.object, graphicMoveChanges(location.object, changes), objectId);
  beforeObjectWrite?.(location.page.id, location.object, updated);
  retainBracketIdentity(location.object, updated);
  // An edit, restyle, or move keeps the object's host identity (objectIdentity.ts).
  retainObjectIdentity(location.object, updated);
  if (location.object.type === "molecule" && updated.type === "molecule") {
    updated.atoms = clearChangedAtomHydrogenHints(location.object, updated.atoms, updated.bonds);
  }
  location.page.objects[location.objectIndex] = updated;
  pruneObjectNativeExtensions(document, location.page.id, new Set([objectId]), true);
  pruneCrossingsAfterObjectUpdate(location.page, location.object, updated);
}

/**
 * A graphic keeps its drawing in page space (line ends, control and arc points, path nodes, freehand
 * points), not relative to its frame. A move of the frame alone (`moveObject`, or an `updateObject`
 * that changes x/y and nothing else of its geometry: no new `data`, no new size) carries every one of
 * those points by the same offset, as the app's own drag does, so the drawing and the frame never part.
 * `data: undefined` is no new data (the merge keeps the old drawing), so it moves too. Any other change
 * is applied as given.
 */
function graphicMoveChanges(object: DocumentObject, changes: Partial<DocumentObject>): Partial<DocumentObject> {
  if (object.type !== "graphic" || (changes as Partial<GraphicObject>).data !== undefined) return changes;
  if (("width" in changes && changes.width !== object.width) || ("height" in changes && changes.height !== object.height)) return changes;
  const dx = typeof changes.x === "number" ? changes.x - object.x : 0;
  const dy = typeof changes.y === "number" ? changes.y - object.y : 0;
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || (dx === 0 && dy === 0)) return changes;
  return { ...changes, data: translatedGraphicData(object.data, dx, dy) } as Partial<DocumentObject>;
}

function translatedGraphicData(data: GraphicObject["data"], dx: number, dy: number): GraphicObject["data"] {
  const move = (point: { x: number; y: number }) => ({ ...point, x: point.x + dx, y: point.y + dy });
  const next: GraphicObject["data"] = { ...data };
  for (const key of ["lineStart", "lineEnd", "pathControlPoint", "arcCenter"] as const) {
    const point = data[key];
    if (point) next[key] = move(point);
  }
  if (data.pathNodes) {
    next.pathNodes = data.pathNodes.map(node => ({
      ...node,
      point: move(node.point),
      ...(node.inControl ? { inControl: move(node.inControl) } : {}),
      ...(node.outControl ? { outControl: move(node.outControl) } : {})
    }));
  }
  if (data.freehandPoints) next.freehandPoints = data.freehandPoints.map(move);
  // The cached freehand outline is in page space too: drop it, and it is rebuilt from the moved points.
  delete next.cachedFreehandPathD;
  delete next.cachedFreehandPathRevision;
  return next;
}

function removeAnnotation(document: ChemDraftDocument, annotationId: string): void {
  const location = findObject(document, annotationId);
  if (!location) {
    throw new DocumentPatchError(`Cannot remove annotation: annotation "${annotationId}" does not exist.`);
  }

  if (location.object.type !== "annotation") {
    throw new DocumentPatchError(`Cannot remove annotation: object "${annotationId}" is not an annotation.`);
  }

  location.page.objects.splice(location.objectIndex, 1);
  pruneObjectNativeExtensions(document, location.page.id, new Set([annotationId]));
  forgetShiftedDuplicateLocations(document);
}

function setCrossingOverride(
  document: ChemDraftDocument,
  pageId: string,
  crossing: CrossingOverride
): void {
  const page = findPage(document, pageId, "set crossing override");
  const canonical = canonicalCrossingOverride(crossing);
  if (!canonical.bonds.every((ref) => crossingBondExists(page, ref))) {
    throw new DocumentPatchError("Cannot set crossing override: referenced bond does not exist on the page.");
  }

  const key = crossingPairKey(canonical.bonds);
  const existingIndex = page.crossings.findIndex((candidate) => crossingPairKey(candidate.bonds) === key);
  if (existingIndex >= 0) {
    page.crossings[existingIndex] = canonical;
  } else {
    page.crossings.push(canonical);
  }
}

function clearCrossingOverride(
  document: ChemDraftDocument,
  pageId: string,
  bonds: [BondRef, BondRef]
): void {
  const page = findPage(document, pageId, "clear crossing override");
  const key = crossingPairKey(canonicalBondRefs(bonds));
  page.crossings = page.crossings.filter((crossing) => crossingPairKey(crossing.bonds) !== key);
}

function canonicalCrossingOverride(crossing: CrossingOverride): CrossingOverride {
  const bonds = canonicalBondRefs(crossing.bonds);
  const frontKey = bondRefKey(crossing.front);
  const front = bonds.find((ref) => bondRefKey(ref) === frontKey);
  if (!front) {
    throw new DocumentPatchError("Cannot set crossing override: front bond must be one of the crossing bonds.");
  }
  return {
    ...crossing,
    bonds,
    front
  };
}

function canonicalBondRefs(bonds: [BondRef, BondRef]): [BondRef, BondRef] {
  const [left, right] = bonds.map((ref) => ({ ...ref })).sort((a, b) => bondRefKey(a).localeCompare(bondRefKey(b)));
  if (!left || !right || bondRefKey(left) === bondRefKey(right)) {
    throw new DocumentPatchError("Crossing override must reference two distinct bonds.");
  }
  return [left, right];
}

function crossingPairKey(bonds: [BondRef, BondRef]): string {
  return canonicalBondRefs(bonds).map(bondRefKey).join("|");
}

function bondRefKey(ref: BondRef): string {
  return `${ref.objectId}::${ref.bondId}`;
}

function findPage(
  document: ChemDraftDocument,
  pageId: string,
  action: string
): DocumentPage {
  const page = document.pages.find((candidate) => candidate.id === pageId);
  if (!page) {
    throw new DocumentPatchError(`Cannot ${action}: page "${pageId}" does not exist.`);
  }
  return page;
}

function crossingBondExists(page: DocumentPage, ref: BondRef): boolean {
  const object = page.objects.find((candidate): candidate is MoleculeObject =>
    candidate.type === "molecule" && candidate.id === ref.objectId
  );
  return object?.bonds.some((bond) => bond.id === ref.bondId) === true;
}

function pruneCrossings(
  page: DocumentPage,
  keep: (crossing: CrossingOverride) => boolean
): void {
  page.crossings = page.crossings.filter(keep);
}

function pruneCrossingsAfterObjectUpdate(
  page: DocumentPage,
  previous: DocumentObject,
  updated: DocumentObject
): void {
  if (previous.type !== "molecule" && updated.type !== "molecule") {
    return;
  }
  if (previous.type !== "molecule" || updated.type !== "molecule") {
    pruneCrossings(page, (crossing) => !crossing.bonds.some((ref) => ref.objectId === updated.id));
    return;
  }

  // Keep a crossing override as long as each of its bonds still exists with the same identity
  // (endpoints + order). This is the single, granular source of truth: it preserves overrides
  // through edits that change the SMILES string but not the bond graph — e.g. changing a
  // carbon to oxygen (which previously cleared all overrides and made a rotaxane pop in front)
  // — while still pruning when a bond is genuinely deleted, re-topologised, or the molecule is
  // replaced wholesale (its bonds get new ids → not stable → pruned).
  pruneCrossings(page, (crossing) =>
    crossing.bonds.every((ref) =>
      ref.objectId !== updated.id || moleculeBondIdentityIsStable(previous, updated, ref.bondId)
    )
  );
}

function moleculeBondIdentityIsStable(
  previous: MoleculeObject,
  updated: MoleculeObject,
  bondId: string
): boolean {
  const previousBond = previous.bonds.find((bond) => bond.id === bondId);
  const updatedBond = updated.bonds.find((bond) => bond.id === bondId);
  return previousBond !== undefined &&
    updatedBond !== undefined &&
    sameBondIdentity(previousBond, updatedBond);
}

function sameBondIdentity(previous: MoleculeBond, updated: MoleculeBond): boolean {
  return previous.fromAtomId === updated.fromAtomId &&
    previous.toAtomId === updated.toAtomId &&
    previous.order === updated.order;
}

/**
 * The picture data `object` keeps through `changes`: its own, when the change does not touch it
 * (a move, resize, rotation or restyle). It was validated when it entered the document, so the
 * merged object's parse does not decode it again (`parseWithValidatedImage`). Undefined when the
 * change replaces or clears the picture, which is then validated as before.
 */
function unchangedImage(object: DocumentObject, changes: Partial<DocumentObject>): ImageObjectData | undefined {
  if (object.type !== "graphic" || !object.data.image) return undefined;
  if (!("data" in changes)) return object.data.image;
  const data = (changes as Partial<GraphicObject>).data;
  const image = data?.image;
  const kept = object.data.image;
  return image === kept || (image !== undefined && image.dataBase64 === kept.dataBase64 && image.mimeType === kept.mimeType &&
    image.pixelWidth === kept.pixelWidth && image.pixelHeight === kept.pixelHeight) ? kept : undefined;
}

/**
 * Merge `changes` onto an object, treating an explicit `undefined` by what the schema does with it.
 *
 * A plain spread let `undefined` overwrite a real value; where the schema supplies a default
 * (`atoms` and `bonds` are `.default([])`) that hole was then filled with the default, so
 * `{ atoms: undefined }` erased a molecule's graph and reported success — reachable from a plugin,
 * whose proposal schema is `{ op: string }.passthrough()` and whose review tray shows only a name
 * and a reason. Those keys keep their existing value instead.
 *
 * Keys the schema leaves genuinely optional (`chemistry`, `transform`, …) are a different case:
 * there `undefined` means "clear this field", which callers rely on — dropping stale derived
 * chemistry after an editor save, for one — so it is honoured.
 */
function mergeObjectChanges(
  object: DocumentObject,
  changes: Partial<DocumentObject>,
  objectId: string
): DocumentObject {
  return parseWithValidatedImage(unchangedImage(object, changes), () => mergeObjectChangesValidated(object, changes, objectId));
}

function mergeObjectChangesValidated(
  object: DocumentObject,
  changes: Partial<DocumentObject>,
  objectId: string
): DocumentObject {
  const undefinedKeys = Object.keys(changes).filter(
    (key) => (changes as Record<string, unknown>)[key] === undefined
  );
  if (undefinedKeys.length === 0) {
    return DocumentObjectSchema.parse({ ...object, ...changes, id: objectId });
  }

  // What the schema makes of each explicit undefined: still undefined means a real clear; anything
  // else means a default was substituted for data that was there.
  const withUndefined = DocumentObjectSchema.parse({ ...object, ...changes, id: objectId }) as Record<string, unknown>;
  const merged: Record<string, unknown> = { ...object, id: objectId };
  for (const [key, value] of Object.entries(changes)) {
    if (value !== undefined) {
      merged[key] = value;
    } else if (withUndefined[key] === undefined) {
      delete merged[key];
    }
  }
  return DocumentObjectSchema.parse(merged);
}

/**
 * Where each object sits, per working document. A batch of n patches used to find each object with
 * a linear scan — O(n²) for a large selection. The index is a hint, never trusted blindly: a hit is
 * checked against the array, and a stale one (after an add, remove, or reorder shifted positions)
 * rebuilds it, so the result is always what a scan would return.
 */
const objectLocationIndexes = new WeakMap<ChemDraftDocument, Map<string, { pageIndex: number; objectIndex: number }>>();

/**
 * Working documents whose index was built over a repeated id. Validation does not forbid one (an
 * imported or hand-edited file can carry it), and there a positional hit is not self-checking: after
 * a removal or reorder shifts positions, the cached slot can hold a LATER object with the same id,
 * which passes the id check where a scan would have taken the first.
 */
const documentsWithDuplicateIds = new WeakSet<ChemDraftDocument>();

function buildObjectLocationIndex(document: ChemDraftDocument): Map<string, { pageIndex: number; objectIndex: number }> {
  const index = new Map<string, { pageIndex: number; objectIndex: number }>();
  let duplicates = false;
  document.pages.forEach((page, pageIndex) => {
    page.objects.forEach((object, objectIndex) => {
      // First occurrence wins, as the scan's findIndex did.
      if (!index.has(object.id)) {
        index.set(object.id, { pageIndex, objectIndex });
      } else {
        duplicates = true;
      }
    });
  });
  objectLocationIndexes.set(document, index);
  if (duplicates) {
    documentsWithDuplicateIds.add(document);
  } else {
    documentsWithDuplicateIds.delete(document);
  }
  return index;
}

/**
 * Called after anything that shifts positions. With unique ids a stale hit fails its id check and
 * the index rebuilds itself, so nothing needs doing; with a repeated id it might not fail, so the
 * index is dropped and the next lookup rebuilds it, resolving to the first occurrence as a scan
 * would. addObject cannot introduce a repeat, so a page that starts unique stays on the cheap path.
 */
function forgetShiftedDuplicateLocations(document: ChemDraftDocument): void {
  if (documentsWithDuplicateIds.has(document)) {
    objectLocationIndexes.delete(document);
  }
}

/** The `occurrence`-th object (0-based) with id `objectId`, searching pages in order, as removeObjects takes them. */
function nthObjectWithId(document: ChemDraftDocument, objectId: string, occurrence: number): PatchObjectTarget | undefined {
  let remaining = occurrence;
  for (const page of document.pages) {
    for (const object of page.objects) {
      if (object.id !== objectId) continue;
      if (remaining === 0) return { pageId: page.id, object };
      remaining -= 1;
    }
  }
  return undefined;
}

/** The existing objects a single operation acts on, resolved exactly as applyPatchInPlace will resolve them. */
function patchObjectTargets(document: ChemDraftDocument, patch: DocumentPatch): PatchObjectTarget[] {
  const located = (objectId: string): PatchObjectTarget[] => {
    const location = findObject(document, objectId);
    return location ? [{ pageId: location.page.id, object: location.object }] : [];
  };
  switch (patch.op) {
    case "removeObject":
    case "updateObject":
    case "moveObject":
    case "reorderObject":
      return located(patch.objectId);
    case "removeAnnotation":
      return located(patch.annotationId);
    case "setObjectOrder": {
      const page = document.pages.find(candidate => candidate.id === patch.pageId);
      return page ? page.objects.map(object => ({ pageId: page.id, object })) : [];
    }
    default:
      return [];
  }
}

function findObject(
  document: ChemDraftDocument,
  objectId: string
): { page: ChemDraftDocument["pages"][number]; object: DocumentObject; objectIndex: number } | undefined {
  const resolve = (index: Map<string, { pageIndex: number; objectIndex: number }>) => {
    const location = index.get(objectId);
    const page = location ? document.pages[location.pageIndex] : undefined;
    const object = location ? page?.objects[location.objectIndex] : undefined;
    return page && object && object.id === objectId ? { page, object, objectIndex: location!.objectIndex } : undefined;
  };
  const cached = objectLocationIndexes.get(document);
  if (cached) {
    const hit = resolve(cached);
    if (hit) {
      return hit;
    }
    // Ids enter a page only through addObject, which records them, so an id the index has never
    // seen is absent — answering that without a rebuild keeps a batch of additions linear.
    if (!cached.has(objectId)) {
      return undefined;
    }
  }
  // No index yet, or a stale position: rebuild once and answer from the fresh index.
  return resolve(buildObjectLocationIndex(document));
}

/** Record an object appended to `document.pages[pageIndex]` in the location index, if one exists. */
function recordAppendedObject(document: ChemDraftDocument, pageIndex: number, objectId: string): void {
  const index = objectLocationIndexes.get(document);
  const page = document.pages[pageIndex];
  if (index && page && !index.has(objectId)) {
    index.set(objectId, { pageIndex, objectIndex: page.objects.length - 1 });
  }
}

function assertNever(value: never): never {
  throw new DocumentPatchError(`Unsupported document patch: ${JSON.stringify(value)}`);
}
