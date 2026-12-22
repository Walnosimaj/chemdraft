import { sameDocumentValue } from "./documentValue";
// `applyPatch` (and its `ApplyPatchOptions`) are the chem-core RUNTIME the host calls; the SDK build bundles them
// into this package's dist so no `@chemdraft/chem-core` dependency ships (ADR-0031). `ChemDraftDocument`,
// however, is taken from `@chemdraft/plugin-api` so a consumer using both SDK packages sees ONE canonical
// document type — not a second, structurally-identical copy inlined here.
import type { ApplyPatchOptions, DocumentObject, DocumentPatch, DocumentPage, MoleculeAtom, MoleculeBond, MoleculeObject, ObjectIdentity,
  OrphanedRepeatUnit } from "@chemdraft/chem-core";
import { duplicateIdRefusalMessage, insertionPins, objectInWriteScope, objectIsInWriteScope, objectLocations, pinnedObjectMissingMessage,
  pinObject, pinSelectionPages, resolveObjectOnPage, resolvePinnedObject, resolvePinnedObjects, resolvePinnedPages, scopedObjectRefs, withoutPins, withPins,
  type PageObjectRef, type PagePin, type PinnedObjectPages, type PluginWriteScopePages } from "./pageObjects";
import { applyPatch, atomicNumberForElementSymbol, atomIgnoresStatedHydrogenCount, atomWithIgnoredHydrogenCount, clearChangedAtomHydrogenHints, hasObjectIdentity, ignoredHydrogenCountAtomKind,
  isEngineDocument,
  objectIdentity, planOrphanedRepeatUnitCleanup, pruneReactionObjectReferences, removeOrphanedRepeatUnitBrackets, sameBracketIdentity } from "@chemdraft/chem-core";
// Bundle the grammar from source in the SDK without a published layout-engine dependency.
import { parseCondensedLabelFormula } from "../../layout-engine/src/labelGrammar";
import {
  commitRequestPatch, containsBounds, isStaleWriteFailure, LabelEditWriteRefusal, pageContainsBounds, RequestWriteError, type BoundRequestWrite, type RequestDocument, type RequestHistory,
  type RequestWriteCommit, type RequestObjectRef, type RequestViewport, type RequestPageSpaceProvider
} from "./requestWrites";
import { createRequestState, readRequestDocument, readRequestPage, requestContext, captureRequestSelection, type RequestPageAnswer,
  type RequestState } from "./requestState";
import { earliestWriteBase, type DocumentWriteBase } from "./queuedWriteTargets";
import type { RequestDepictionBinding, RequestDepictionProviders } from "./requestDepiction";
export type { RequestDepictionBinding, RequestDepictionProviders, RequestFigurePlanProviders } from "./requestDepiction";
import { assertRequestSnapshotSize, createRequestSnapshotBudget, type RequestSnapshotBudget } from "./requestSnapshotSize";
export type { RequestSnapshotBudget } from "./requestSnapshotSize";
export { retainedCtabCompatibility, storedCtabReference, clearStoredCtabReference } from "./storedCtabGeometry";
export { isLabelEditWriteRefusal, isStaleWriteFailure, LABEL_EDIT_WRITE_REFUSAL_FIELDS, LABEL_EDIT_WRITE_REFUSAL_REASON, LabelEditWriteRefusal, labelEditWriteRefusalMessage, preflightRequestPatch, RequestWriteError, type BoundRequestWrite, type RequestDocument, type RequestHistory,
  type RequestWriteCommit, type RequestPageSpaceProvider } from "./requestWrites";
export { assertAuthoredBracketReferences, assertPreviewReferences, objectAnchors } from "./requestReferences";
import { keepDashedSecondLineStylesInPatch, rebasePluginPatch } from "./rebasePluginPatch";
export { rebasePluginPatch } from "./rebasePluginPatch";
export { createUserEditLog, earliestWriteBase, queuedWriteChangedTargetIds, queuedWriteTargetChangedMessage, queuedWriteTargetIds,
  queuedWriteUnbasedMessage, type DocumentWriteBase, type UserEditLog } from "./queuedWriteTargets";
import { pluginUndoLabel } from "./undoLabel";
export { pluginUndoLabel } from "./undoLabel";
import { Chemistry3dQueue } from "./chemistry3dQueue";
import { chemistry3dTimeoutMs } from "./chemistry3dDeadline";
import { chemistry3dResultError } from "./chemistry3dResult";
import {
  PluginSetupLifecycle, type PluginSetupAppChooser, type PluginSetupAppChooserFactory,
  type PluginSetupHandler, type PluginSetupResult, type PluginSetupStore
} from "./pluginSetup";
export { PluginSetupTeardownPendingError } from "./pluginSetup";
export type { PluginSetupAppChooser, PluginSetupAppChooserFactory, PluginSetupReceipt, PluginSetupResult, PluginSetupStore } from "./pluginSetup";
import { untilAborted } from "./abort";
export { untilAborted } from "./abort";
import {
  appHandoffProvenanceError, type AppHandoffMenuInvocation, type AssistantAppHandoffInvocation, type PluginAppHandoffMethod, type PluginAppHandoffProvenanceProvider,
  type PluginAppHandoffTransport
} from "./appHandoff";
export type { AppHandoffMenuInvocation, PluginAppHandoffProvenance, PluginAppHandoffProvenanceProvider, PluginAppHandoffTransport } from "./appHandoff";
export { chemistry3dTimeoutMs, CHEMISTRY3D_STARTUP_TIMEOUT_MS, pauseChemistry3dDeadlineForStartup } from "./chemistry3dDeadline";
import {
  PluginChemistryPropertiesRequestSchema, PluginChemistryPropertiesResultSchema,
  PluginAppHandoffPermissions, PluginAppHandoffSchemas, readSharedAssistantTools, type PluginAppsAPI, type PluginHandoffCompanionBuildRequest,
  PluginAddConnectionPointsRequestSchema, PluginHandoffGraphRequestSchema, PluginSuggestConnectionPointsRequestSchema, PluginSuggestConnectionPointsResultSchema,
  type PluginHandoffGraphRequest, type PluginHandoffGraphResult,
  type PluginAddConnectionPointsRequest, type PluginSuggestConnectionPointsRequest, type PluginSuggestConnectionPointsResult,
  AssistantCapabilityPermissions, supportsPluginTableInsertion, type PluginAssistantAPI,
  bindPluginRequestCapabilities, getPluginRequestCapability, PluginRequestCapabilities, pluginRequestFailure, pluginRequestPermissions,
  requestValidationCode, supportsPluginHandoffSelection, supportsPluginRequestTools, type PluginActiveDocumentChangedHandler,
  PluginBoundWritePayloadSchema, PluginRequestLimits, PluginRequestPatchSchema, type PluginRequestPatch,
  type PluginRequestPrecondition, type PluginRequestArguments,
  type PluginRequestNamespace, type PluginToolCall, type PluginToolCallResult, type PluginToolHandler,
  type PluginRefusalDetails, type PluginRefusalFields, supportsPluginRefusalFields
} from "@chemdraft/plugin-api";
import type { ChemDraftDocument } from "@chemdraft/plugin-api";

function isRequestDepictionMethod(label: string): label is
  "chemistry.inspectStructure" | "chemistry.rings" | "depiction.measure" | "depiction.renderRegion" |
  "depiction.listStylePresets" | "depiction.planStyle" | "depiction.planLayout" {
  return label === "chemistry.inspectStructure" || label === "chemistry.rings" ||
    label === "depiction.measure" || label === "depiction.renderRegion" ||
    label === "depiction.listStylePresets" || label === "depiction.planStyle" || label === "depiction.planLayout";
}

/** Ignore only the context warning regenerated by chem-core's bracket validation.
 * Cached formula/mass, all other warnings, and every graph/display field remain protected. */
function authoredObjectValue(object: DocumentObject): DocumentObject {
  if (object.type !== "molecule" || !object.chemistry) return object;
  return { ...object, chemistry: { ...object.chemistry,
    warnings: object.chemistry.warnings.filter(warning => warning.code !== "chemistry.bracket_multiplier")
  } };
}

/** Page fitting must already be replayed on `before`. Only objects and crossings have scoped
 * write semantics; all other page fields (including future additions) are host-owned. */
function assertPluginPageWriteScope(before: ChemDraftDocument, after: ChemDraftDocument, scope: ReadonlySet<string>,
  pinned?: PinnedObjectPages, inserted: ReadonlySet<string> = new Set()): void {
  for (let index = 0; index < Math.max(before.pages.length, after.pages.length); index++) {
    const original = before.pages[index], next = after.pages[index];
    if (!original || !next) {
      throw new PluginHostError(`Plugin write refused: page "${(original ?? next)!.id}" was ${original ? "removed" : "added"} outside this command's object scope.`);
    }
    const { objects: _objects, crossings, ...shell } = original;
    const { objects: _nextObjects, crossings: nextCrossings, ...nextShell } = next;
    if (!sameDocumentValue(shell, nextShell)) {
      const fields = Object.keys({ ...shell, ...nextShell }).filter(key =>
        !sameDocumentValue(shell[key as keyof typeof shell], nextShell[key as keyof typeof nextShell]));
      throw new PluginHostError(`Plugin write refused: page "${original.id}" was changed (${fields.join(", ")}) outside this command's object scope.`);
    }
    // Preserve the protected sequence, including duplicate pairs: rendering uses the FIRST
    // matching override. In-scope records may change without shifting this protected sequence.
    // This write's own insertions (ids absent before it) are in scope as insertions, pinned or not.
    const inScope = (objectId: string) => inserted.has(objectId) || objectInWriteScope(scope, pinned, original.id, objectId);
    const protectedCrossings = (values: DocumentPage["crossings"]) =>
      values.filter(crossing => crossing.bonds.some(ref => !inScope(ref.objectId)));
    const protectedBefore = protectedCrossings(crossings), protectedAfter = protectedCrossings(nextCrossings);
    for (let i = 0; i < Math.max(protectedBefore.length, protectedAfter.length); i++) {
      if (sameDocumentValue(protectedBefore[i], protectedAfter[i])) continue;
      const crossing = (protectedBefore[i] ?? protectedAfter[i])!;
      const outside = crossing.bonds.find(ref => !inScope(ref.objectId))!;
      throw new PluginHostError(`Plugin write refused: crossing on page "${original.id}" involving object "${outside.objectId}" (bond "${outside.bondId}") would change, but that object was not selected when the command started.`);
    }
  }
}

export { bareIdTargetPage, duplicateIdRefusalMessage, insertionPins, pageNumberLabel, objectInWriteScope, objectIsInWriteScope, objectLocations,
  pinnedObjectMissingMessage, pinObject, pinSelectionPages, resolveObjectOnPage, resolvePinnedObject, resolvePinnedObjects, resolvePinnedPages,
  resolveScopedObject, scopedObjectPage, scopedObjectRefs, withoutPins, withPins, type PageObjectLocation, type PageObjectRef, type PagePin,
  type PinnedObjectPages, type PinnedObjects, type PluginWriteScopePages } from "./pageObjects";

/** The legacy selection's pins (Send time): each id pins the object it names, preferring `pageId`, by its
 * host-owned identity; see pinSelectionPages. */
export function legacyWriteScopePages(document: ChemDraftDocument | undefined, objectIds: readonly string[],
  pageId = document?.selection.pageId ?? document?.pages[0]?.id): Map<string, PagePin> | undefined {
  if (!document?.pages.some(page => page.id === pageId)) return undefined;
  return pinSelectionPages(document, objectIds, pageId).pages;
}

/** A request's live pins: its Send-time selection's, and each of its insertions' (by the identity of the
 * object it actually inserted). An id the request inserted under names that insertion, not the selected
 * object. Always a map, so the request preflight grants nothing by bare id. */
function requestPins(state: RequestState): PluginWriteScopePages {
  return withPins(withoutPins(state.selectionPins, state.inserted.keys()), state.insertionPins);
}

/** Pins for a request's Send-time selection refs: each ref pins the object it names on its page. A ref
 * whose id names several objects on its page gets no pin; the request preflight refuses such a page. */
function requestSelectionPins(document: ChemDraftDocument | undefined, refs: readonly RequestObjectRef[]): Map<string, PagePin> {
  const pins = new Map<string, PagePin>();
  if (!document) return pins;
  for (const ref of refs) {
    const page = document.pages.find(candidate => candidate.id === ref.pageId);
    const objects = page?.objects.filter(object => object.id === ref.objectId) ?? [];
    if (page && objects.length === 1) pins.set(ref.objectId, pinObject(page, objects[0]!));
  }
  return pins;
}

/** The page each object selected at command start is on in `document`, by identity. An object that is
 * gone, replaced by another reusing its id, or not singled out by page and id is left out. */
function currentSelectionPages(document: ChemDraftDocument, pins: PluginWriteScopePages): Map<string, string> {
  return new Map([...(resolvePinnedPages(document, pins) ?? [])]
    .flatMap(([id, pageId]) => pageId ? [[id, pageId] as const] : []));
}

/** A pin resolves to the object holding its identity, on whatever page it now is (pageObjects.ts,
 * resolvePinnedObject). An op naming a pinned id whose object is gone (deleted, or replaced by a
 * different object reusing the id) is refused. chem-core applies an op to the FIRST object with its
 * id in page order, so that object must be the pinned one; otherwise the op would reach a same-id
 * object (on another page, or reusing the id) and is refused too. */
function assertLegacyWriteTargetPage(document: ChemDraftDocument, scopePages: PluginWriteScopePages | undefined,
  op: ReturnType<typeof writePatchOps>[number]): void {
  if (!scopePages?.size || op.op === "addObject" || op.op === "addAnnotation") return;
  const ids = op.op === "setObjectOrder" ? op.objectIds : "objectId" in op ? [op.objectId] : [];
  for (const id of ids) {
    const pin = scopePages.get(id);
    if (pin === undefined) continue;
    const pinned = resolvePinnedObject(document, id, pin);
    if (!pinned) {
      throw new PluginHostError(`Plugin write refused: the change was not applied. ${pinnedObjectMissingMessage(document, pin.pageId)}`);
    }
    if (op.op === "setObjectOrder") {
      if (op.pageId === pinned.page.id) continue;
      throw new PluginHostError(duplicateIdRefusalMessage(document, id, pinned.page.id, [op.pageId]));
    }
    const target = objectLocations(document, id)[0];
    if (!target || target.object === pinned.object) continue;
    throw new PluginHostError(duplicateIdRefusalMessage(document, id, pinned.page.id, [target.page.id]));
  }
}

/**
 * Hooks that authorize each operation of a batch against the object it actually reaches. chem-core
 * applies a batch in order and resolves a bare id to its first occurrence at that moment, so an earlier
 * operation (a removal, a reorder) can hand a later one a different same-id object than the document
 * showed before the batch: "removeObject X; updateObject X" with two X on a page reaches the unselected
 * one. Every target must be the pinned object itself, by identity, or an object this batch inserted.
 * With `scope` (the plugin preflight), a target whose id has no pin is refused as unselected; without
 * it (assertLegacyWritePages), only pinned ids are checked here.
 */
function sequentialTargetHooks(document: ChemDraftDocument, scopePages: PluginWriteScopePages, scope?: ReadonlySet<string>,
  beforeObjectWrite?: ApplyPatchOptions["beforeObjectWrite"]) {
  const holders = resolvePinnedObjects(document, scopePages)!;
  const inserted: ObjectIdentity[] = [];
  const isInsertion = (object: DocumentObject) => inserted.some(identity => hasObjectIdentity(object, identity));
  const isPinned = (object: DocumentObject) => {
    const pin = scopePages.get(object.id);
    return !!pin && hasObjectIdentity(object, pin.identity) && holders.get(object.id) !== null;
  };
  return {
    isInsertion,
    /** An object of the draft that this write may change: its own insertion, or a granted pinned object. */
    inScope: (object: DocumentObject) => isInsertion(object) || (scope?.has(object.id) ?? true) && isPinned(object),
    beforeObjectWrite: (pageId: string, previous: DocumentObject | undefined, next: DocumentObject) => {
      // An insertion is a new value with a fresh identity; edits later in the batch carry it.
      if (!previous) inserted.push(objectIdentity(next));
      beforeObjectWrite?.(pageId, previous, next);
    },
    beforeObjectTargets: (draft: ChemDraftDocument, _patch: DocumentPatch, targets: readonly { pageId: string; object: DocumentObject }[]) => {
      for (const { pageId, object } of targets) {
        if (isInsertion(object) || isPinned(object) && (scope?.has(object.id) ?? true)) continue;
        const pin = scopePages.get(object.id);
        if (!pin) {
          if (!scope) continue;
          throw new PluginHostError(`${object.id} was not selected when the command started`);
        }
        const selectedPage = resolvePinnedObject(document, object.id, pin)?.page.id ?? resolvePinnedObject(draft, object.id, pin)?.page.id;
        if (selectedPage === undefined) {
          throw new PluginHostError(`Plugin write refused: the change was not applied. ${pinnedObjectMissingMessage(document, pin.pageId)}`);
        }
        throw new PluginHostError(duplicateIdRefusalMessage(document, object.id, selectedPage, [pageId]));
      }
    }
  };
}

/** Refuse a legacy write whose pinned target object is gone, or any of whose ops would reach a same-id
 * object other than the pinned one, including through an earlier op of the same batch. */
export function assertLegacyWritePages(document: ChemDraftDocument, patch: DocumentPatch,
  scopePages: PluginWriteScopePages | undefined): void {
  for (const op of writePatchOps(patch)) assertLegacyWriteTargetPage(document, scopePages, op);
  if (!scopePages?.size) return;
  const { beforeObjectWrite, beforeObjectTargets } = sequentialTargetHooks(document, scopePages);
  try {
    applyPatch(document, patch, { beforeObjectWrite, beforeObjectTargets, preserveRepeatUnitBrackets: true, deferGroupCleanup: true });
  } catch (error) {
    // Only a scope refusal belongs here; the write itself applies the patch and reports an invalid one.
    if (error instanceof PluginHostError) throw error;
  }
}

/** Host-only preflight. Embedders must rerun against the document they will actually commit after
 * any gesture wait. Keep the authored patch so rebasing uses commit-time ids, not preflight ids. */
export function assertPluginPatchWriteScope(
  document: ChemDraftDocument,
  proposed: NormalizedProposedDocumentPatch,
  objectIds: readonly string[],
  preflight = rebasePluginPatch(document, proposed),
  beforeObjectWrite?: ApplyPatchOptions["beforeObjectWrite"],
  /** Legacy writes only: bind selected ids to their selection page. */
  scopePages?: PluginWriteScopePages
): ChemDraftDocument {
  // A pin resolves to the object holding its identity, never a same-id object on any page.
  const scope = new Set(objectIds);
  const pinned = resolvePinnedPages(document, scopePages);
  const holders = resolvePinnedObjects(document, scopePages);
  const existingIds = new Set(document.pages.flatMap(page => page.objects.map(object => object.id)));
  const inserted = new Set<string>();
  for (const op of writePatchOps(preflight.patch)) {
    assertLegacyWriteTargetPage(document, scopePages, op);
    if (op.op === "addObject" || op.op === "addAnnotation") {
      const id = op.op === "addObject" ? op.object.id : op.annotation.id;
      scope.add(id);
      if (!existingIds.has(id)) inserted.add(id);
    } else {
      const ids = op.op === "setObjectOrder" ? op.objectIds : "objectId" in op ? [op.objectId] : [];
      for (const id of ids) {
        if (!scope.has(id)) throw new PluginHostError(`${id} was not selected when the command started`);
      }
    }
  }
  // With pins, every op is also authorized against the object it actually reaches as the batch runs,
  // and scope is the pinned objects themselves (by identity) plus this batch's own insertions.
  const sequential = scopePages && sequentialTargetHooks(document, scopePages, scope, beforeObjectWrite);
  const draftInScope = (pageId: string, object: DocumentObject) =>
    sequential ? sequential.inScope(object) : objectInWriteScope(scope, pinned, pageId, object.id);
  const requested = requestedHydrogenCountRecorder(sequential?.beforeObjectWrite ?? beforeObjectWrite, sequential?.beforeObjectTargets);
  // Inspect one atomic draft, without normalizing partial pairs or forward references between ops.
  const validated = applyPatch(document, preflight.patch, { preserveRepeatUnitBrackets: true, deferGroupCleanup: true,
    beforeObjectWrite: requested.beforeObjectWrite, beforeObjectTargets: requested.beforeObjectTargets,
    beforeRemoveObjects: (draft, objectIds) => {
      const removed = new Set(objectIds);
      for (const page of draft.pages) {
        for (const object of page.objects) {
          if (object.type === "reaction" && !removed.has(object.id) && !draftInScope(page.id, object)
            && !sameDocumentValue(pruneReactionObjectReferences(object, removed), object)
            && page.objects.some(candidate => removed.has(candidate.id))) {
            const id = objectIds.find(id => page.objects.some(candidate => candidate.id === id) &&
              !sameDocumentValue(pruneReactionObjectReferences(object, new Set([id])), object));
            if (id === undefined) continue;
            throw new PluginHostError(
              `Plugin patch refused: removing ${id} would change reaction ${object.id}, which this command may not modify.`
            );
          }
        }
      }
    }
  });
  // Reserve reference-identical survivors first. For cloned/revalidated objects, match each id's
  // remaining occurrences in document order; a last-wins map conflates valid duplicate ids.
  const originals = document.pages.flatMap(page => page.objects.map(object => ({ page, object })));
  const survivors = validated.pages.flatMap(page => page.objects);
  const remainingReferences = new Map<DocumentObject, number>();
  for (const object of survivors) remainingReferences.set(object, (remainingReferences.get(object) ?? 0) + 1);
  const matchedReferences = new Map<DocumentObject, number>();
  const unmatched = originals.filter(({ object }) => {
    const count = remainingReferences.get(object) ?? 0;
    if (!count) return true;
    remainingReferences.set(object, count - 1);
    matchedReferences.set(object, (matchedReferences.get(object) ?? 0) + 1);
    return false;
  });
  const remainingById = new Map<string, DocumentObject[]>();
  for (const object of survivors) {
    const matched = matchedReferences.get(object) ?? 0;
    if (matched) {
      matchedReferences.set(object, matched - 1);
      continue;
    }
    const occurrences = remainingById.get(object.id) ?? [];
    occurrences.push(object);
    remainingById.set(object.id, occurrences);
  }
  const occurrences = new Map<string, number>();
  for (const { page, object } of unmatched) {
    const index = occurrences.get(object.id) ?? 0;
    occurrences.set(object.id, index + 1);
    const survivor = remainingById.get(object.id)?.[index];
    const inScope = holders ? objectIsInWriteScope(scope, holders, object) : objectInWriteScope(scope, pinned, page.id, object.id);
    if (inScope || (survivor && sameDocumentValue(authoredObjectValue(object), authoredObjectValue(survivor)))) continue;
    if (object.type === "bracket") {
      const removal = writePatchOps(preflight.patch).find(op => op.op === "removeObject" &&
        page.objects.some(candidate => candidate.id === op.objectId) &&
        (object.containedObjectIds.includes(op.objectId) || object.crossingBondIds?.some(ref => ref.objectId === op.objectId)));
      if (removal?.op === "removeObject") {
        throw new PluginHostError(`Removing "${removal.objectId}" would change bracket "${object.id}", which is not selected`);
      }
    }
    throw new PluginHostError(`Patch would change object "${object.id}", which is not selected`);
  }
  assertPluginPageWriteScope(document, validated, scope, pinned, inserted);
  assertRepresentableHydrogenCounts(document, validated, requested.counts);
  return validated;
}

/** The refusal reason (API 0.1.27 `PluginRefusalFields.reason`) for a write that would store a
 * hydrogen count other than 0 on an H, D or T atom, on a label naming no element (the unknown atom
 * "*" or a generic label such as A, Q, M, X or R1), or on an abbreviation such as OMe or Ph, or a
 * typed Ac, Pr or Ts on a bond, which the label grammar reads as acetyl, n-propyl or tosyl
 * (`details.element` gives the label), or a count (0 included) the write states that the written atom
 * would not carry (the patch engine drops the count of an atom whose bonds or statement the write
 * changes), or a count other than the one a label's own text gives it (a typed "C" stating 3:
 * `details.element` gives the label, `details.labelHydrogenCount` what its text gives). */
export const HydrogenCountUnrepresentableReason = "hydrogen_count_unrepresentable";

/**
 * Refuse a plugin or assistant write that would store a hydrogen count other than 0 on an H, D or T
 * atom, on a label naming no element (the unknown atom "*", a generic label such as A or R1), or on
 * an abbreviation such as OMe or Ph, or a typed Ac, Pr or Ts on a bond (acetyl, n-propyl, tosyl)
 * (its hydrogens come from what it stands for; chem-core reads the
 * abbreviation table itself, so the published SDK refuses it too): no label, formula or export reads it (chem-core
 * `atomIgnoresStatedHydrogenCount`), so storing it would silently lose what the writer said
 * (AGENTS.md §7). This is the only place such a count is
 * refused. chem-core's patches keep it, because they also replay opening, restoring, pasting,
 * duplicating and undoing a user's own document, which must never be refused; the atom validator
 * flags it there instead.
 *
 * Three rules, in order (a count a label's own text overrides is refused by rules 1 and 3 alike):
 *
 * 1. Every count the patch stated, 0 included (`requested`, keyed by the identity of the object each op
 *    reached) must be exactly what the committed atom carries, the same atom of the same object
 *    followed by identity. The patch engine drops the count of an atom whose bonds or statement
 *    change (`clearChangedAtomHydrogenHints`), so an updateObject that bonds an unbonded typed Ac
 *    (actinium, which may carry a count) and states hydrogenCount 2 on it would otherwise commit
 *    acetyl with the stated 2 silently discarded. A count that did not land is not excused by what
 *    the molecule held before, nor by a same-id object elsewhere; an object or atom that cannot be
 *    followed to the committed result is refused (fail closed). A dropped count loses nothing
 *    when the label spells the requested count, or when it is 0 on an abbreviation or a label
 *    naming no element. When a user accepts a proposal and the embedder passes
 *    `droppedHydrogenCountChangesNothing` (`AcceptProposedPatchOptions`), a count the committed
 *    molecule derives back exactly is also accepted.
 * 2. The committed molecules may not carry an uncounted count this write introduced. A count an
 *    edited molecule already held unchanged, on the same atom, with the same label and already
 *    uncounted, is let be, so an edit elsewhere in an older document's molecule is not blocked. The
 *    molecule it is compared with is the one the edited value continues, by host identity only;
 *    one with no such predecessor (an insertion) has nothing to keep.
 * 3. Nor a count its label's own text overrides (`labelTextHydrogenCount`): a typed "C" stating 3
 *    commits a bare carbon, since the label, formula and molfile read the text. A count equal to
 *    what the text gives is accepted; one already held unchanged is let be, as in rule 2.
 */
function assertRepresentableHydrogenCounts(before: ChemDraftDocument, after: ChemDraftDocument,
  requested: RequestedHydrogenCounts = new Map(), droppedHydrogenCountChangesNothing?: DroppedHydrogenCountCheck): void {
  const committed = after.pages.flatMap(page => page.objects);
  for (const [identity, { moleculeId, atoms }] of requested) {
    const object = committed.find(candidate => hasObjectIdentity(candidate, identity));
    const molecule = object?.type === "molecule" ? object : undefined;
    for (const [atomId, asked] of atoms) {
      // Every stated count, 0 included: a dropped 0 lets the atom fill its valence with hydrogens.
      if (typeof asked.hydrogenCount !== "number") continue;
      const atom = molecule?.atoms.find(candidate => candidate.id === atomId);
      if (atom?.hydrogenCount === asked.hydrogenCount) continue;
      const stated = { ...(atom ?? asked), hydrogenCount: asked.hydrogenCount };
      if (molecule && atom && atomIgnoresStatedHydrogenCount(stated, molecule.bonds)) {
        throw ignoredHydrogenCountRefusal(molecule.id, stated, molecule.bonds);
      }
      // A label whose own text gives its hydrogens (a typed "C") never keeps a different stated count,
      // whatever the write does to its bonds: say so, not that a later update could state it.
      const spelled = molecule && atom ? labelTextHydrogenCount(stated, molecule.bonds) : undefined;
      if (molecule && spelled !== undefined && spelled !== stated.hydrogenCount) throw labelHydrogenCountRefusal(molecule.id, stated, spelled);
      // These counts are guaranteed by the atom's label even after the field is dropped.
      if (molecule && atom && atom.hydrogenCount === undefined &&
        (spelled === stated.hydrogenCount || (stated.hydrogenCount === 0 && countsZeroAnyway(atom, molecule.bonds)))) continue;
      // A dropped count the embedder's chemistry derives back exactly loses nothing (accept path only).
      if (molecule && atom && atom.hydrogenCount === undefined && droppedHydrogenCountChangesNothing?.(molecule, stated)) continue;
      throw new PluginHostError(
        `Plugin write refused: atom "${atomId}" of molecule "${molecule?.id ?? moleculeId}" is ${stated.element} with hydrogenCount ` +
        `${stated.hydrogenCount}, which the written molecule would not keep: a change to an atom's bonds, or to what the ` +
        "atom is, drops its stated count. State the count in a later update, once that change is made, or omit " +
        "hydrogenCount. Nothing was changed.",
        { reason: HydrogenCountUnrepresentableReason,
          details: { moleculeId: molecule?.id ?? moleculeId, atomId, element: stated.element, hydrogenCount: stated.hydrogenCount } }
      );
    }
  }
  const originals = before.pages.flatMap(page => page.objects);
  const untouched = new Set(originals);
  for (const object of committed) {
    // An untouched object is the same value. An edited one is compared only with the object it
    // continues, by host identity: ids may repeat, so an id never stands in for it.
    if (object.type !== "molecule" || untouched.has(object)) continue;
    const previous = originals.find(candidate => hasObjectIdentity(object, objectIdentity(candidate)));
    // The bonds decide whether a typed "Ac", "Pr" or "Ts" is acetyl, n-propyl or tosyl (bonded) or the element.
    const previousMolecule = previous?.type === "molecule" ? previous : undefined;
    const atom = atomWithIgnoredHydrogenCount(object.atoms, previousMolecule?.atoms, object.bonds, previousMolecule?.bonds);
    if (atom) throw ignoredHydrogenCountRefusal(object.id, atom, object.bonds);
    const overridden = atomWithLabelOverriddenHydrogenCount(object, previousMolecule);
    if (overridden) throw labelHydrogenCountRefusal(object.id, overridden.atom, overridden.spelled);
  }
}

/**
 * The hydrogens an atom's label text gives it, for an atom whose stated count ChemDraft does not
 * count because its label says its hydrogens itself (chem-core `statedHydrogenCountUse` "label"): a
 * typed literal label ("C", "CH3", an unbonded typed "Ac", which is actinium), or a label that is not
 * an element symbol but names one ("NH2"). The label, formula, SMILES and molfile all read such an
 * atom's hydrogens from the text, so a typed "C" stating hydrogenCount 3 commits a bare carbon.
 *
 * Use the label grammar's condensed formula parser to read one heavy atom and its hydrogens in
 * either order ("NH2", "H2N"). The formula also reads these counts for elements outside the
 * grammar's valence table, such as a typed "Ac" (0) or "FeH" (1). Plain element atoms and labels
 * handled by `atomIgnoresStatedHydrogenCount` are checked separately.
 */
function labelTextHydrogenCount(atom: MoleculeAtom, bonds: readonly MoleculeBond[]): number | undefined {
  if (typeof atom.hydrogenCount !== "number") return undefined;
  if (atomIgnoresStatedHydrogenCount({ ...atom, hydrogenCount: 1 }, bonds)) return undefined;
  if (atom.labelLiteral !== true && atomicNumberForElementSymbol(atom.element) !== undefined) return undefined;
  const counts = parseCondensedLabelFormula(atom.element);
  if (!counts) return undefined;
  const hydrogens = counts.get("H") ?? 0;
  counts.delete("H");
  return counts.size === 1 && counts.values().next().value === 1 ? hydrogens : undefined;
}

/** The first atom of `molecule` stating a count its label text overrides (`labelTextHydrogenCount`)
 * that this write sets: not one `previous` already held unchanged, with the same label, literalness
 * and count, already overridden (an older document's atom, such as a CDXML literal label keeping its
 * source NumHydrogens, is not refused for edits elsewhere), as `atomWithIgnoredHydrogenCount` does. */
function atomWithLabelOverriddenHydrogenCount(molecule: MoleculeObject, previous: MoleculeObject | undefined):
  { atom: MoleculeAtom; spelled: number } | undefined {
  const before = new Map(previous?.atoms.map(atom => [atom.id, atom]));
  for (const atom of molecule.atoms) {
    const spelled = labelTextHydrogenCount(atom, molecule.bonds);
    if (spelled === undefined || spelled === atom.hydrogenCount) continue;
    const old = before.get(atom.id);
    const oldSpelled = old && previous ? labelTextHydrogenCount(old, previous.bonds) : undefined;
    if (old && old.element === atom.element && old.labelLiteral === atom.labelLiteral && old.hydrogenCount === atom.hydrogenCount &&
      oldSpelled !== undefined && oldSpelled !== old.hydrogenCount) continue;
    return { atom, spelled };
  }
  return undefined;
}

/** The hydrogen_count_unrepresentable refusal for `atom` of molecule `moleculeId`, whose label text
 * gives it `spelled` hydrogens where the write states another count (`labelTextHydrogenCount`). */
function labelHydrogenCountRefusal(moleculeId: string, atom: MoleculeAtom, spelled: number): PluginHostError {
  const label = atom.element.trim();
  return new PluginHostError(
    `Plugin write refused: atom "${atom.id}" of molecule "${moleculeId}" has label "${label}", which ChemDraft reads as ` +
    `its own hydrogen count (${spelled} H from the label text), but the write states hydrogenCount ${atom.hydrogenCount}. ` +
    `Remove the count (or state ${spelled}), or write the element without the literal label. Nothing was changed.`,
    { reason: HydrogenCountUnrepresentableReason,
      details: { moleculeId, atomId: atom.id, element: atom.element, hydrogenCount: atom.hydrogenCount!, labelHydrogenCount: spelled } }
  );
}

/** Whether `atom` counts no hydrogens of its own whatever it states, so a stated 0 is what it counts
 * anyway: an abbreviation or a label naming no element (chem-core `statedHydrogenCountUse` "agrees").
 * Not an H, D or T atom: unbonded and stating nothing, that reads as H•, D• or T•. */
function countsZeroAnyway(atom: MoleculeAtom, bonds: readonly MoleculeBond[]): boolean {
  return atomIgnoresStatedHydrogenCount({ ...atom, hydrogenCount: 1 }, bonds) &&
    ignoredHydrogenCountAtomKind(atom, bonds) !== "a hydrogen atom";
}

/** The hydrogen_count_unrepresentable refusal for `atom` of molecule `moleculeId`, whose stated
 * count nothing reads (`atomIgnoresStatedHydrogenCount` with `bonds`). */
function ignoredHydrogenCountRefusal(moleculeId: string, atom: MoleculeAtom, bonds: readonly MoleculeBond[]): PluginHostError {
  const kind = ignoredHydrogenCountAtomKind(atom, bonds);
  const allowed = kind === "an unknown atom" ? "an unknown atom (*), as a typed * label means"
    : kind === "a hydrogen atom" ? "an H, D or T atom, as a typed H, D or T label means"
    : kind === "an abbreviation" ? `an abbreviation (${atom.element})`
    : `a label naming no element (${atom.element}), as a typed ${atom.element} label means`;
  const why = kind === "an abbreviation"
    ? "which nothing would count: an abbreviation's hydrogens come from what it stands for"
    : `which ${kind} cannot carry`;
  return new PluginHostError(
    `Plugin write refused: atom "${atom.id}" of molecule "${moleculeId}" is ${atom.element} with hydrogenCount ` +
    `${atom.hydrogenCount}, ${why}. Only 0 is allowed on ${allowed}; ` +
    "omit hydrogenCount or set it to 0. Nothing was changed.",
    { reason: HydrogenCountUnrepresentableReason,
      details: { moleculeId, atomId: atom.id, element: atom.element, hydrogenCount: atom.hydrogenCount! } }
  );
}

/** Per molecule, by host identity (chem-core objectIdentity.ts), the atoms given a hydrogen count by
 * any op in the patch that wrote that molecule's atoms (an addObject of it, or an updateObject
 * supplying `atoms`), as the latest op stating each count wrote it, for every atom the molecule's
 * last atoms write still has, and the molecule's id for a refusal. A later op omitting a count keeps
 * the earlier request; one leaving the atom out drops it. Not by id: a
 * document may repeat an id, and a request must only ever apply to the object the op actually
 * reached. A later removeObject that reaches the molecule forgets it. */
type RequestedHydrogenCounts = Map<ObjectIdentity, { moleculeId: string; atoms: Map<string, MoleculeAtom> }>;

/**
 * Patch hooks recording the hydrogen counts each write asked for, against the object the patch engine
 * actually applies the op to: chem-core resolves an updateObject to its id's first occurrence in the
 * draft as it stands at that op, and calls `beforeObjectWrite` with that object as `previous`; the
 * updated value carries its identity (`retainObjectIdentity`), as does the validated result. An
 * insertion is a new value with a fresh identity. `beforeObjectTargets` runs before every operation,
 * so it names the op a write belongs to, and a removal's targets are the objects it removes. The
 * given hooks still run, after the recording.
 */
function requestedHydrogenCountRecorder(beforeObjectWrite?: ApplyPatchOptions["beforeObjectWrite"],
  beforeObjectTargets?: ApplyPatchOptions["beforeObjectTargets"]) {
  const counts: RequestedHydrogenCounts = new Map();
  let current: DocumentPatch | undefined;
  return {
    counts,
    beforeObjectTargets: (draft: ChemDraftDocument, patch: DocumentPatch, targets: readonly { pageId: string; object: DocumentObject }[]) => {
      current = patch;
      if (patch.op === "removeObject") {
        // The write removes what it stated a count on: nothing of it is committed to keep the count.
        for (const { object } of targets) {
          for (const identity of counts.keys()) if (hasObjectIdentity(object, identity)) counts.delete(identity);
        }
      }
      beforeObjectTargets?.(draft, patch, targets);
    },
    beforeObjectWrite: (pageId: string, previous: DocumentObject | undefined, next: DocumentObject) => {
      // Read before chem-core replaces an update's atoms (clearChangedAtomHydrogenHints), after this hook.
      const writesAtoms = previous ? current?.op === "updateObject" && "atoms" in current.changes : current?.op === "addObject";
      if (writesAtoms && next.type === "molecule") {
        // Never mint an identity on `next` of an update: it must inherit `previous`'s.
        const identity = objectIdentity(previous ?? next);
        // Requests accumulate across the whole batch: an op that rewrites the atoms without restating
        // a count keeps the earlier request (else a second op would launder a count the first dropped),
        // a restated count replaces that atom's request, and an atom the op leaves out is deleted, so
        // nothing of it is committed to keep a count.
        const atoms = new Map(counts.get(identity)?.atoms);
        const written = new Set(next.atoms.map(atom => atom.id));
        for (const atomId of atoms.keys()) if (!written.has(atomId)) atoms.delete(atomId);
        // An op that changes an atom's chemical state without restating a count invalidates the earlier
        // request, as chem-core invalidates a stated count on such a change: ask chem-core's own rule
        // (`clearChangedAtomHydrogenHints`) with the requested atom as the previous one. Moves and bond
        // edits keep it.
        for (const atom of next.atoms) {
          const request = atoms.get(atom.id);
          if (!request || typeof atom.hydrogenCount === "number") continue;
          const [probe] = clearChangedAtomHydrogenHints({ atoms: [request], bonds: [] }, [{ ...atom, hydrogenCount: request.hydrogenCount }], []);
          if (probe?.hydrogenCount === undefined) atoms.delete(atom.id);
        }
        for (const atom of next.atoms) if (typeof atom.hydrogenCount === "number") atoms.set(atom.id, atom);
        counts.set(identity, { moleculeId: next.id, atoms });
      }
      beforeObjectWrite?.(pageId, previous, next);
    }
  };
}

export interface ScopedRepeatUnitCleanup {
  readonly commandStartDocument: ChemDraftDocument;
  authoredRemovals: ReadonlyMap<string, ReadonlySet<string>>;
}

export function beginScopedRepeatUnitCleanup(document: ChemDraftDocument | undefined): ScopedRepeatUnitCleanup | undefined {
  return document && { commandStartDocument: document, authoredRemovals: new Map() };
}

/** Prepare only after scope accepts the authored document. Record deletions once history commits,
 * so a later write can orphan a populated unit by deleting its last temporary member. */
export function finishScopedRepeatUnitCleanup(cleanup: ScopedRepeatUnitCleanup | undefined,
  before: ChemDraftDocument, authored: ChemDraftDocument, patch: DocumentPatch) {
  const removed = new Set(writePatchOps(patch).flatMap(op => op.op === "removeObject" ? [op.objectId] : []));
  if (!removed.size) return undefined;
  const authoredRemovals = new Map(cleanup?.authoredRemovals);
  const currentRemovals = new Map<string, Set<string>>();
  for (const page of before.pages) {
    const next = authored.pages.find(candidate => candidate.id === page.id);
    if (!next) continue;
    const surviving = new Set(next.objects.map(object => object.id));
    const ids = page.objects.flatMap(object => removed.has(object.id) && !surviving.has(object.id) ? [object.id] : []);
    if (!ids.length) continue;
    currentRemovals.set(page.id, new Set(ids));
    authoredRemovals.set(page.id, new Set([...(authoredRemovals.get(page.id) ?? []), ...ids]));
  }
  if (!currentRemovals.size) return undefined;
  const deletedMember = (unit: OrphanedRepeatUnit, deletions: ReadonlyMap<string, ReadonlySet<string>>) =>
    [...unit.deletedMoleculeIds].some(id => deletions.get(unit.pageId)?.has(id));
  const options = { wholeMoleculesOnly: true };
  let liveOrphans: OrphanedRepeatUnit[] | undefined;
  const orphaned = cleanup ? planOrphanedRepeatUnitCleanup(cleanup.commandStartDocument, authored, options).filter(unit => {
    if (deletedMember(unit, currentRemovals)) return true;
    if (!deletedMember(unit, cleanup.authoredRemovals)) return false;
    liveOrphans ??= planOrphanedRepeatUnitCleanup(before, authored, options).filter(candidate => deletedMember(candidate, currentRemovals));
    return liveOrphans.some(candidate => candidate.pageId === unit.pageId &&
      unit.bracketIds.every(id => candidate.bracketIds.includes(id)));
  }) : [];
  return {
    document: removeOrphanedRepeatUnitBrackets(authored, orphaned, currentRemovals),
    record: () => { if (cleanup) cleanup.authoredRemovals = authoredRemovals; }
  };
}

/** Last check at the history boundary, AFTER all normalization and placement. Only rebased patch
 * insertions whose ids did not exist in `before` extend scope; neither receipts nor derived additions
 * grant access to existing objects. Unlike preflight, every final object field is compared. */
export function assertPluginDocumentWriteScope(
  before: ChemDraftDocument,
  after: ChemDraftDocument,
  proposed: NormalizedProposedDocumentPatch,
  objectIds: readonly string[],
  /** Legacy writes only: a granted id is exempt only for its pinned object, wherever that object is. */
  scopePages?: PluginWriteScopePages
): void {
  const pinned = resolvePinnedPages(before, scopePages);
  // With pins, a granted id is in scope only for the object holding its pin, by identity: never another
  // object with the id, even on the pinned object's own page.
  const holders = resolvePinnedObjects(before, scopePages);
  const originals = before.pages.flatMap(page => page.objects.map(object => ({ pageId: page.id, object })));
  const survivors = after.pages.flatMap(page => page.objects.map(object => ({ pageId: page.id, object })));
  const existingIds = new Set(originals.map(entry => entry.object.id));
  const inserted = new Set(writePatchOps(rebasePluginPatch(before, proposed).patch).flatMap(op =>
    op.op === "addObject" ? [op.object.id] : op.op === "addAnnotation" ? [op.annotation.id] : []
  ).filter(id => !existingIds.has(id)));
  const scope = new Set(objectIds);
  type Entry = typeof survivors[number];
  // Reserve reference-identical occurrences before matching cloned occurrences by id, so a duplicate
  // id cannot hide an edit or removal of its earlier occurrence (including on another page).
  const byReference = new Map<DocumentObject, Entry[]>();
  for (const entry of survivors) {
    const entries = byReference.get(entry.object) ?? [];
    entries.push(entry);
    byReference.set(entry.object, entries);
  }
  const matches = new Map<typeof originals[number], Entry>();
  const matched = new Set<Entry>();
  for (const original of originals) {
    const entries = byReference.get(original.object);
    if (!entries?.length) continue;
    const samePage = entries.findIndex(entry => entry.pageId === original.pageId);
    const [entry] = entries.splice(samePage < 0 ? 0 : samePage, 1);
    matches.set(original, entry!);
    matched.add(entry!);
  }
  const byId = new Map<string, Entry[]>();
  for (const entry of survivors) {
    if (matched.has(entry)) continue;
    const entries = byId.get(entry.object.id) ?? [];
    entries.push(entry);
    byId.set(entry.object.id, entries);
  }
  // Then edited copies that carry an original's host identity (chem-core retains it through edits and
  // moves), so a same-id object cannot stand in for the one that changed; id order only after that.
  for (const original of originals) {
    if (matches.has(original)) continue;
    const entries = byId.get(original.object.id);
    if (!entries?.length) continue;
    const identity = objectIdentity(original.object);
    const index = entries.findIndex(entry => hasObjectIdentity(entry.object, identity));
    if (index >= 0) matches.set(original, entries.splice(index, 1)[0]!);
  }
  for (const original of originals) {
    const survivor = matches.get(original) ?? byId.get(original.object.id)?.shift();
    if (survivor) matched.add(survivor);
    if (holders ? objectIsInWriteScope(scope, holders, original.object) : objectInWriteScope(scope, pinned, original.pageId, original.object.id)) continue;
    if (survivor?.pageId === original.pageId && sameDocumentValue(original.object, survivor.object)) continue;
    const detail = !survivor ? "removed" : survivor.pageId !== original.pageId ? "moved to another page"
      : pluginObjectChangeDescription(original.object, survivor.object);
    throw new PluginHostError(`Plugin write refused: ${original.object.type} "${original.object.id}" was ${detail}, but was not selected when the command started.`);
  }
  for (const entry of survivors) {
    if (!matched.has(entry) && !inserted.has(entry.object.id)) {
      throw new PluginHostError(`Plugin write refused: ${entry.object.type} "${entry.object.id}" was added outside this command's insertions.`);
    }
  }
  assertPluginPageWriteScope(before, after, scope, pinned, inserted);
}

function pluginObjectChangeDescription(before: DocumentObject, after: DocumentObject): string {
  if (before.type === "molecule" && after.type === "molecule") {
    for (const atom of before.atoms) {
      const next = after.atoms.find(candidate => candidate.id === atom.id);
      if (!next) return `changed by removing atom "${atom.id}"`;
      if (sameDocumentValue(atom, next)) continue;
      const fields = Object.keys({ ...atom, ...next }).filter(key =>
        !sameDocumentValue(atom[key as keyof typeof atom], next[key as keyof typeof next]));
      const names: Record<string, string> = { formalCharge: "formal charge", markCharge: "mark charge",
        markRadicals: "mark radicals", labelBondSide: "label bond side" };
      return `changed at atom "${atom.id}" (${fields.map(key => names[key] ?? key).join(", ")})`;
    }
  }
  const fields = Object.keys({ ...before, ...after }).filter(key =>
    !sameDocumentValue((before as Record<string, unknown>)[key], (after as Record<string, unknown>)[key]));
  return `changed (${fields.join(", ")})`;
}

export function chemistryPropertiesInputError(
  request: unknown,
  error: Extract<ReturnType<typeof PluginChemistryPropertiesRequestSchema.safeParse>, { success: false }>['error']
): string {
  return chemistryInputError(request, error.issues[0]);
}

function chemistryInputError(request: unknown, issue: Extract<ReturnType<typeof PluginChemistryPropertiesRequestSchema.safeParse>, { success: false }>['error']['issues'][number]): string {
  const field = [...issue.path].reverse().find(part => typeof part === "string");
  const name = typeof field === "string" && /^[A-Za-z][A-Za-z0-9]*$/.test(field) ? field : "input";
  let value: unknown = request;
  for (const part of issue.path) {
    if (value === null || typeof value !== "object") { value = undefined; break; }
    value = (value as Record<string | number, unknown>)[part];
  }
  if (issue.code === "too_big") {
    if (issue.type === "string" && typeof value === "string") return `The ${name} is ${value.length} characters, over the ${issue.maximum} limit.`;
    if (issue.type === "array" && Array.isArray(value)) return `The ${name} has ${value.length} entries, over the ${issue.maximum} limit.`;
  }
  if ((name === "structure" || name === "smiles") && typeof value === "string" && !value.trim() &&
    (issue.code === "too_small" || issue.code === "custom")) return `The ${name} must not be empty.`;
  return `The ${name} is invalid.`;
}
import type {
  AppliedPatchReceipt,
  PluginChemistryPropertiesRequest, PluginChemistryPropertiesResult,
  PluginAssistantToolHandler, PluginAssistantToolCall, PluginAssistantToolResult,
  PluginTableSpec,
  PluginAnalysisAPI,
  PluginCanvasOverlayContribution,
  PluginOverlaysAPI,
  PluginOverlayTranscriptEntry,
  PluginOverlayContentSection,
  PluginAnalysisQuery,
  PluginAnalysisRecord,
  PluginAnalyzerContribution,
  PluginChemistryAPI,
  PluginEmbed3DRequest, PluginEmbed3DResult, PluginMinimize3DRequest, PluginMinimize3DResult,
  PluginFlatten3DRequest, PluginFlatten3DResult,
  PluginCommandContext,
  PluginCommandInput,
  PluginCommandContribution,
  PluginCommandHandler,
  PluginDialogsAPI,
  PluginImageRequest,
  PluginImageRequestResult,
  PluginImagesAPI,
  PluginRecognitionAPI,
  PluginRecognitionResult,
  PluginToolsAPI,
  PluginExternalToolStatus,
  PluginExternalToolRunRequest,
  PluginExternalToolRunHandle,
  PluginExternalToolRunPoll,
  PluginExternalToolStatusRequest,
  PluginExternalToolInstallRequest,
  PluginExternalToolPollRequest,
  PluginExternalToolCancelRequest,
  PluginExternalToolClearConversationRequest,
  RecognitionConfidenceTier,
  RecognitionProposalReview,
  RecognitionWarning,
  PluginIsotopeEnvelopeRequest,
  PluginIsotopeEnvelopeResult,
  PluginNameToStructureRequest,
  PluginNameToStructureResult,
  PluginStructureFromSmilesRequest,
  PluginStructureFromSmilesResult,
  PluginMenuContribution,
  NormalizedProposedDocumentPatch,
  PluginManifest,
  PluginPanelAPI,
  PluginPanelContribution,
  PluginPanelReport,
  PluginPermission,
  NormalizedPluginPromptTextRequest,
  NormalizedPluginImageRequest,
  PluginPromptTextRequest,
  PluginPromptTextResult,
  PluginProvidedImage,
  PluginSelectionAPI,
  PluginSelectionSnapshot,
  PluginStorage,
  ProposedDocumentPatch,
  ProposedPatchReceipt,
  ProposedPatchStatus
} from "@chemdraft/plugin-api";
import { AnalysisStore } from "./analysisStore";

export { AnalysisStore } from "./analysisStore";
export type { AnalysisStoreOptions } from "./analysisStore";
import {
  AppliedPatchReceiptSchema,
  HostHeldRecognitionPatchOp,
  PluginImageMaxBytes,
  PluginImageMaxDimension,
  PluginImageRequestResultSchema,
  PluginImageRequestSchema,
  PluginProvidedImageSchema,
  PluginRecognitionResultSchema,
  RecognitionConfidenceTierSchema,
  RecognitionProposalReviewSchema,
  PluginIsotopeEnvelopeRequestSchema,
  PluginEmbed3DRequestSchema, PluginMinimize3DRequestSchema, PluginFlatten3DRequestSchema,
  PluginNameToStructureRequestSchema,
  PluginPanelReportSchema,
  PluginOverlayStatusRequestSchema,
  PluginOverlayTranscriptRequestSchema,
  snapshotPanelReport,
  PluginOverlayContentRequestSchema,
  PluginOverlayOpenRequestSchema,
  PluginCommandInputSchema,
  PluginPromptTextRequestSchema,
  PluginPromptTextResultSchema,
  PluginStructureFromSmilesRequestSchema,
  PluginExternalToolStatusSchema,
  PluginExternalToolRunRequestSchema,
  PluginExternalToolRunHandleSchema,
  PluginExternalToolRunPollSchema,
  PluginExternalToolStatusRequestSchema,
  PluginExternalToolInstallRequestSchema,
  PluginExternalToolSignInResultSchema,
  PluginExternalToolPollRequestSchema,
  PluginExternalToolCancelRequestSchema,
  PluginExternalToolClearConversationRequestSchema,
  ProposedDocumentPatchSchema,
  parsePluginManifest
} from "@chemdraft/plugin-api";

export interface CommandDefinition {
  id: string;
  title: string;
  source?: "core" | "plugin";
  pluginId?: string;
  category?: string;
  description?: string;
  requiredPermissions?: PluginPermission[];
  defaultShortcut?: string;
  enabled?: boolean;
}

export interface CommandInvocationContext {
  input?: PluginCommandInput;
  pluginId?: string;
  permissions?: ReadonlySet<PluginPermission>;
  /** Host-supplied selection captured at Send, instead of reading the live selection. */
  writeSelection?: HostWriteSelection;
  signal?: AbortSignal;
}

/** A Send-time selection override. `pageId` is the page the ids were selected on; without it, an id
 * that names objects on several pages cannot be bound to one and is left out of write scope. */
export type HostWriteSelection = PluginSelectionSnapshot & { pageId?: string };

export type CommandHandler<Result = unknown> = (
  context: CommandInvocationContext
) => Result | Promise<Result>;

export class CommandRegistryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CommandRegistryError";
  }
}

export class PluginPermissionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PluginPermissionError";
  }
}

export class PluginHostError extends Error {
  /** API 0.1.27: a stable reason the plugin receives beside the message, when the refusal has one. */
  declare readonly reason?: string;
  /** API 0.1.27: what the refusal is about, forwarded with `reason`. */
  declare readonly details?: PluginRefusalDetails;

  constructor(message: string, refusal?: PluginRefusalFields) {
    super(message);
    this.name = "PluginHostError";
    if (refusal?.reason !== undefined) this.reason = refusal.reason;
    if (refusal?.details !== undefined) this.details = refusal.details;
  }
}

export class CommandRegistry {
  private readonly commands = new Map<string, { definition: RequiredCommandDefinition; handler: CommandHandler }>();

  register(definition: CommandDefinition, handler: CommandHandler): void {
    if (this.commands.has(definition.id)) {
      throw new CommandRegistryError(`Command "${definition.id}" is already registered.`);
    }

    this.commands.set(definition.id, {
      definition: normalizeCommandDefinition(definition),
      handler
    });
  }

  unregister(commandId: string): void {
    this.commands.delete(commandId);
  }

  /** Remove a command only when it is still owned by the expected plugin. This prevents plugin
   *  rollback/uninstall from deleting a core command or a replacement registered under the same id. */
  unregisterOwnedByPlugin(commandId: string, pluginId: string): boolean {
    const entry = this.commands.get(commandId);
    if (entry?.definition.source !== "plugin" || entry.definition.pluginId !== pluginId) {
      return false;
    }
    return this.commands.delete(commandId);
  }

  has(commandId: string): boolean {
    return this.commands.has(commandId);
  }

  get(commandId: string): CommandDefinition | undefined {
    return this.commands.get(commandId)?.definition;
  }

  list(): CommandDefinition[] {
    return Array.from(this.commands.values(), (entry) => entry.definition);
  }

  async invoke<Result = unknown>(
    commandId: string,
    context: CommandInvocationContext = {}
  ): Promise<Result> {
    const entry = this.commands.get(commandId);
    if (!entry) {
      throw new CommandRegistryError(`Command "${commandId}" is not registered.`);
    }

    if (!entry.definition.enabled) {
      throw new CommandRegistryError(`Command "${commandId}" is disabled.`);
    }

    for (const permission of entry.definition.requiredPermissions) {
      if (!context.permissions?.has(permission)) {
        throw new PluginPermissionError(`Command "${commandId}" requires permission "${permission}".`);
      }
    }

    return (await entry.handler(context)) as Result;
  }
}

export interface RegisterPluginOptions {
  commandHandlers?: Record<string, PluginCommandHandler>;
  onSetup?: PluginSetupHandler;
  /** Set by the host's Worker adapter, never read from the package manifest. */
  execution?: "worker";
  /** Called when the desktop closes one of the plugin's contributed panels, so the plugin can cancel
   *  in-flight work tied to it (ADR-0012). The panel is not reopened by a late report. */
  onPanelClosed?: (panelId: string) => void;
  onAssistantToolCall?: PluginAssistantToolHandler;
  onToolCall?: PluginToolHandler;
  onActiveDocumentChanged?: PluginActiveDocumentChangedHandler;
  /** Desktop worker registrations expose the opt-in handler only after the handshake. */
  onDocumentChangeReady?: (listener: () => void) => () => void;
}

export interface RegisteredPlugin {
  manifest: PluginManifest;
  permissions: ReadonlySet<PluginPermission>;
}

/** A single manifest contribution paired with the id of the plugin that declared it. The desktop
 *  uses these to build UI (menus, panels, diagnostics) without reaching into manifest internals. */
export interface RegisteredContribution<T> {
  pluginId: string;
  contribution: T;
}

export interface QueuedProposedPatch extends ProposedPatchReceipt {
  proposal: NormalizedProposedDocumentPatch;
}

/** Whether `molecule`, as committed, has exactly the chemistry it would have if its atom `stated.id`
 * carried `stated.hydrogenCount`, a count the proposal stated and the patch engine dropped (the
 * atom's bonds or statement changed), so the atom derives its hydrogens instead. The host has no
 * valence model; the embedder decides. */
export type DroppedHydrogenCountCheck = (molecule: MoleculeObject, stated: MoleculeAtom) => boolean;

/** Options for the USER accepting a queued proposal (never a plugin call; see `acceptProposedPatch`). */
export interface AcceptProposedPatchOptions extends ApplyPatchOptions {
  /** Accept a dropped stated hydrogen count when the committed molecule derives the same chemistry
   *  for that atom. Counts already guaranteed by the atom's label are accepted by both write paths. */
  droppedHydrogenCountChangesNothing?: DroppedHydrogenCountCheck;
  /** How the accepted proposal reaches the document. Defaults to chem-core `applyPatch`; the desktop
   *  passes one that also selects what was inserted, so acceptance stays a single undo entry. Pass
   *  `options` on to the `applyPatch` that applies the proposal: its hooks record the hydrogen counts
   *  the proposal states, which the host then checks were kept (`previewProposedPatch`). */
  apply?: (
    document: ChemDraftDocument,
    proposal: NormalizedProposedDocumentPatch,
    options: ApplyPatchOptions
  ) => ChemDraftDocument;
}

/** Host-owned transaction metadata for one command-scoped direct document write. */
export interface PluginPatchApplicationRequest {
  plugin: { id: string; name: string; version: string };
  command: { id: string; title: string };
  patch: NormalizedProposedDocumentPatch;
  undoLabel: string;
  /** Host-only scope before this patch's insertions. Recheck after any wait with assertPluginPatchWriteScope. */
  writeScopeObjectIds: readonly string[];
  /** Host-only legacy page binding of selected ids; pass it to both scope checks with the ids. */
  writeScopePages?: PluginWriteScopePages;
  /** Host-only membership snapshot and accepted removals for post-authorization cleanup. */
  repeatUnitCleanup?: ScopedRepeatUnitCleanup;
  /** Host-only command lifetime. Stable across writes; aborted on end, unregister, or tool cancellation.
   * The embedding host must recheck before committing a deferred write. */
  signal?: AbortSignal;
  /** Host-only: call with the document this write committed, as it commits. The host grants the write's
   * insertions by the identity of the objects actually inserted there, never by bare id. Preferred. Without
   * it, an ordinary command's insertions are pinned from one `getActiveDocument` read made as soon as this
   * write returns; that read must answer with this commit's document, even if it settles later. */
  onCommitted?: (document: ChemDraftDocument) => void;
  /** Host-only: this write's admission (`PluginHost.admitDocumentWrite`). Call it where the write commits,
   * after any wait or asynchronous preparation: it throws `LabelEditWriteRefusal` if the user began
   * typing an atom label meanwhile, and the write must then change nothing. */
  admit?: () => void;
  /** Host-only: what the patch was built from (`RequestDocument.writeBase`): the command's first read of its
   * document, or the document as the write was issued when the command read nothing. The embedding host
   * refuses the write at its commit, recording nothing, when the user committed an edit after this base to an
   * object the patch acts on, and refuses a write with no base. */
  base?: DocumentWriteBase;
  /** Host-built connection-point edit. The desktop verifies the resulting graph and selects the new atoms. */
  connectionPointEdit?: {
    pageId: string;
    source: MoleculeObject;
    atomIds: readonly string[];
    anchors: readonly string[];
  };
}

/** Recheck the command-start molecule after any wait before applying a connection-point patch. */
export function requireUnchangedConnectionPointSource(document: ChemDraftDocument, pageId: string, source: MoleculeObject):
  { page: DocumentPage; object: MoleculeObject } {
  const target = resolveObjectOnPage(document, pageId, source.id);
  if (target?.object.type !== "molecule" || !sameDocumentValue(target.object, source)) {
    throw new PluginHostError(`Molecule "${source.id}" changed while marking connection points.`);
  }
  return { page: target.page, object: target.object };
}

/**
 * The four permissions that together grant `recognition.recognizeStructure`. A manifest declaring all of
 * them is a recognizer, and the host holds it to AGENTS.md §8 at registration.
 */
export const RecognitionCapabilityPermissions = [
  "image.read",
  "ml.inference",
  "model.load",
  "native.execute"
] as const satisfies readonly PluginPermission[];

/**
 * Permissions a recognizer may never declare (AGENTS.md §8). `document.write` would let it insert a
 * recognized structure through `documents.applyPatch` from another — or a concurrent — command, where
 * the per-invocation proposal-only check cannot see the recognition; `model.download` belongs to the
 * host, which alone installs the engine after the user asks it to.
 */
export const PermissionsForbiddenToRecognizers = [
  "document.write",
  "model.download"
] as const satisfies readonly PluginPermission[];

/**
 * Direct writes may insert, or change objects in the command's fixed write scope.
 * Recognition remains proposal-only.
 */
export const DirectWritePatchOps = [
  "addObject", "addAnnotation", "updateObject", "removeObject", "moveObject", "setObjectOrder"
] as const;

/** Flatten a validated flat batch for scope checks and touched-object tracking. */
export function writePatchOps(patch: DocumentPatch): Exclude<DocumentPatch, { op: "batch" }>[] {
  if (patch.op !== "batch") return [patch];
  if (patch.patches.length < 1 || patch.patches.length > 256 || patch.patches.some((op) => op.op === "batch")) {
    throw new PluginHostError("A batch must contain 1..256 patches and no nested batch.");
  }
  return patch.patches as Exclude<DocumentPatch, { op: "batch" }>[];
}

/**
 * Review cut points on the engine's overall confidence score, used when the embedding host supplies no
 * tier of its own (`HostRecognitionReview`). They are the published MolScribe plugin's thresholds, so a
 * host without agreement data shows the same tier that plugin would have claimed — never a higher one.
 */
export const RecognitionConfidenceThresholds = { high: 0.85, medium: 0.65 } as const;

/** The review tier the host assigns an engine confidence score on its own. */
export function recognitionConfidenceTierFromScore(confidence: number | null): RecognitionConfidenceTier {
  if (confidence === null) return "missing";
  if (confidence >= RecognitionConfidenceThresholds.high) return "high";
  if (confidence >= RecognitionConfidenceThresholds.medium) return "medium";
  return "low";
}

/**
 * Review facts only the embedding host knows about a recognition — for the desktop, the confidence tier
 * after capping it by how far the engine's runs at different image sizes agreed. Never shown to the
 * plugin: the host strips it before the result is validated and handed out.
 */
export interface HostRecognitionReview {
  confidenceTier: RecognitionConfidenceTier;
}

/** What an embedding host's `recognizeStructure` returns: the plugin-facing result, plus, for a
 *  recognized structure, the host's own review facts. */
export type HostRecognitionOutcome = PluginRecognitionResult & { hostReview?: HostRecognitionReview };

export interface PluginHostExternalTools {
  status(plugin: { id: string; name: string }, request: PluginExternalToolStatusRequest): PluginExternalToolStatus | Promise<PluginExternalToolStatus>;
  install(plugin: { id: string; name: string }, request: PluginExternalToolInstallRequest, signal: AbortSignal): PluginExternalToolStatus | Promise<PluginExternalToolStatus>;
  signIn(plugin: { id: string; name: string }, request: PluginExternalToolInstallRequest): { launched: boolean; method: "terminal.command" | "newConsole"; detail?: string } | Promise<{ launched: boolean; method: "terminal.command" | "newConsole"; detail?: string }>;
  run(plugin: { id: string; name: string }, request: PluginExternalToolRunRequest): PluginExternalToolRunHandle | Promise<PluginExternalToolRunHandle>;
  poll(plugin: { id: string; name: string }, request: PluginExternalToolPollRequest): PluginExternalToolRunPoll | Promise<PluginExternalToolRunPoll>;
  cancel(plugin: { id: string; name: string }, request: PluginExternalToolCancelRequest): void | Promise<void>;
  clearConversation(plugin: { id: string; name: string }, request: PluginExternalToolClearConversationRequest): void | Promise<void>;
  cancelAllForPlugin(pluginId: string): void;
}

/**
 * What a plugin command's Send captured for a legacy assistant request: the document instance and
 * its snapshot, and the selection, all read when the command started. `beginRequest` binds to these,
 * never to whatever tab is active when the Worker gets round to calling it.
 */
export interface AssistantSendCapture {
  document: RequestDocument;
  snapshot: ChemDraftDocument | undefined;
  selection?: ReturnType<NonNullable<PluginHostOptions["captureSelection"]>>;
}

export type PluginHostAssistant = {
  [K in keyof PluginAssistantAPI]: (
    plugin: { id: string; name: string; requestOwner?: AbortSignal; send?: AssistantSendCapture;
      /** `beginRequest` only: the base taken at the initiating command's first read of its document
       *  (`RequestDocument.writeBase`), read when needed; a read the command makes later counts too. */
      readBase?: () => DocumentWriteBase | undefined },
    ...args: Parameters<PluginAssistantAPI[K]>
  ) => ReturnType<PluginAssistantAPI[K]>;
} & {
  hasRequestConflict?(owner: AbortSignal): boolean;
  closeAllForPlugin(pluginId: string): void;
};

/** Desktop-owned call state. Worker messages cannot select handlers, timers or document bindings. */
export interface RequestToolExecution {
  handler?: PluginToolHandler;
  /** Enter only for a host-owned wait, after validating the operation that requires it. */
  enterWait?(phase: "gesture" | "human", onTimeout?: () => void): () => void;
  /** Compatibility tools report an unanswered question in their own result and keep the call alive. */
  onPageSpaceUnanswered?(): void;
  checkWrite?(document: ChemDraftDocument): void;
  /** Minimum placement size from the desktop compatibility tool's insertion planner. */
  minimumPageSize?(): { pageId: string; width: number; height: number } | undefined;
}

export interface ToolSessionBinding {
  plugin: PluginManifest;
  owner: symbol;
  requestId: string;
  signal: AbortSignal;
  document: RequestDocument;
  selection(): string[];
  /** The request selection's Send-time pins (host-only; see PluginWriteScopePages). */
  selectionPages?(): PluginWriteScopePages | undefined;
  insertions(): string[];
  check(): void;
  /** The host's write admission (`PluginHost.admitDocumentWrite`) for a writing host tool, called before
   *  the tool reads, plans or verifies anything: throws `LabelEditWriteRefusal` while a label is typed. */
  admitWrite?(): void;
  hasHandler: boolean;
  invoke(call: PluginToolCall, signal: AbortSignal, readOnly: boolean,
    execution: RequestToolExecution): Promise<PluginToolCallResult>;
}

export interface PluginHostToolSessions {
  open(binding: ToolSessionBinding, input: PluginRequestArguments<"toolSessions", "open">): Promise<{ sessionId: string; tools: string[] }>;
  close(owner: symbol, sessionId: string): Promise<void>;
}

export interface PluginHostOptions {
  identity?: PluginCommandContext["host"];
  toolSessions?: PluginHostToolSessions;
  requestDepiction?: RequestDepictionProviders;
  captureRequestDocument?: () => RequestDocument | undefined;
  openRequestHistory?: (document: RequestDocument, label: string) => RequestHistory;
  requestPageSpace?: RequestPageSpaceProvider;
  /** Request tools supply a budget so the provider can stop producing entries at the snapshot cap. */
  getRequestSelection?: (document: ChemDraftDocument, budget?: RequestSnapshotBudget, warnings?: string[]) => PluginSelectionSnapshot;

  /** In-process worker chemistry: no native.execute or document permissions. The signal aborts
   * when this command ends or the plugin unregisters; retained capability references are refused. */
  embed3d?: (request: PluginEmbed3DRequest, signal: AbortSignal) => Promise<PluginEmbed3DResult>;
  minimize3d?: (request: PluginMinimize3DRequest, signal: AbortSignal) => Promise<PluginMinimize3DResult>;
  flatten3d?: (request: PluginFlatten3DRequest, signal: AbortSignal) => Promise<PluginFlatten3DResult>;
  handoffGraph?: (request: PluginHandoffGraphRequest, document: ChemDraftDocument, signal: AbortSignal) => Promise<PluginHandoffGraphResult>;
  suggestConnectionPoints?: (request: PluginSuggestConnectionPointsRequest, document: ChemDraftDocument) => PluginSuggestConnectionPointsResult;
  overlays?: {
    setStatus(pluginId: string, overlayId: string, text: string): void | Promise<void>;
    setTranscript?(pluginId: string, overlayId: string, entries: PluginOverlayTranscriptEntry[]): void | Promise<void>;
    setContent?(pluginId: string, overlayId: string, sections: PluginOverlayContentSection[], prompt?: { disabled?: boolean; restoreDraft?: string }): void | Promise<void>;
    open?(pluginId: string, overlayId: string, focus: boolean): void | Promise<void>;
  };
  assistant?: PluginHostAssistant;
  commandRegistry?: CommandRegistry;
  getActiveDocument?: () => ChemDraftDocument | undefined | Promise<ChemDraftDocument | undefined>;
  /** The proposal's target document at enqueue time, including when its tab is now in the background. */
  getProposalDocument?: () => ChemDraftDocument | undefined;
  /**
   * Identifies the document the user is working in — stable across edits and undo, different after
   * File > New/Open or switching to another document. Read once when a plugin command starts and again
   * before a `documents.applyPatch` commits: a mismatch refuses the write, so a plugin still running
   * after the user moved on can never insert into a document it was not invoked on. Absent, the host
   * cannot tell documents apart and performs no such check.
   */
  getActiveDocumentKey?: () => string | undefined;
  /**
   * The one predicate for "the user is typing an atom label in this window". While it is true, every
   * document write from code the user is not typing into (documents.applyPatch, request writes, both
   * assistant routes, an accepted proposal) is refused at once by `admitDocumentWrite`, before it reads,
   * plans or verifies anything: the label editor's half-typed draft is in the document. Nothing waits.
   */
  atomLabelEditBlocksWrite?: () => boolean;
  /** Shows a refused write's message to the user (the desktop's status line). */
  onWriteRefused?: (message: string) => void;
  getSelection?: (warnings?: string[]) => PluginSelectionSnapshot | undefined | Promise<PluginSelectionSnapshot | undefined>;
  /** Capture selection IDs, and serialize those objects from the live document on each read. */
  captureSelection?: () => { objectIds: readonly string[];
    read: (document: ChemDraftDocument, pages: ReadonlyMap<string, string>, warnings?: string[]) => PluginSelectionSnapshot };
  /** Storage backend factory (defaults to per-plugin in-memory maps). The desktop app
   *  supplies a disk-backed implementation; the host stays platform-free. */
  createStorage?: (pluginId: string) => PluginStorage;
  setupStore?: PluginSetupStore;
  chooseSetupApp?: PluginSetupAppChooser;
  openSetupAppChooser?: PluginSetupAppChooserFactory;
  /** Renders a validated panel report; absent hosts simply expose no panels API. */
  showPanelReport?: (pluginId: string, panelId: string, report: PluginPanelReport) => void | Promise<void>;
  /** Shows host-owned text-prompt UI. The signal aborts when the command ends or plugin unregisters.
   *  `context.documentKey` is the active-document key (see `getActiveDocumentKey`) the asking command
   *  was invoked on. Its writes may land only in that document, so the embedder should accept an
   *  answer only while that document is active and end the prompt as cancelled once it closes. */
  promptText?: (
    plugin: { id: string; name: string },
    request: NormalizedPluginPromptTextRequest,
    signal: AbortSignal,
    context?: { documentKey?: string }
  ) => PluginPromptTextResult | Promise<PluginPromptTextResult>;
  /** Host-managed AI command-line tools. Plugins never supply argv or environment variables. */
  externalTools?: PluginHostExternalTools;
  appHandoffProvenance?: PluginAppHandoffProvenanceProvider;
  /** Mirrors the native build policy for the renderer's provenance precheck. */
  appHandoffAllowSideload?: boolean;
  appHandoffTransport?: PluginAppHandoffTransport;
  /** Acquires an image through host-owned UI. The signal aborts when the command ends/unregisters. */
  requestImage?: (
    plugin: { id: string; name: string },
    request: NormalizedPluginImageRequest,
    signal: AbortSignal
  ) => PluginImageRequestResult | Promise<PluginImageRequestResult>;
  /** Runs host-owned local recognition. The image has already been verified as one handed to this
   * invocation; installation and any user consent stay entirely on the embedding host side. A
   * recognized result may carry `hostReview`, which the host keeps for the proposal review and never
   * hands to the plugin. */
  recognizeStructure?: (
    plugin: { id: string; name: string },
    image: PluginProvidedImage,
    signal: AbortSignal
  ) => HostRecognitionOutcome | Promise<HostRecognitionOutcome>;
  /** Commits a validated direct patch through the embedding application's normal document/history path. */
  applyDocumentPatch?: (
    request: PluginPatchApplicationRequest
  ) => AppliedPatchReceipt | Promise<AppliedPatchReceipt>;
  /** Builds and places a native table without writing. The result uses the ordinary direct-patch
   * permission, invocation, document identity, scope, receipt, and history checks. */
  buildTablePatch?: (spec: PluginTableSpec, document: ChemDraftDocument, selection: readonly PageObjectRef[], viewport?: RequestViewport, bound?: boolean) => ProposedDocumentPatch;
  buildConnectionPointsPatch?: (request: PluginAddConnectionPointsRequest, source: MoleculeObject, page: DocumentPage) =>
    { patch: ProposedDocumentPatch; atomIds: readonly string[] };
  /**
   * Computes an isotope envelope on a plugin's behalf. Absent hosts expose no chemistry API — which is
   * why the capability is optional on the context rather than assumed. This package stays engine-free;
   * the application supplies the engine it already owns.
   */
  computeIsotopeEnvelope?: (request: PluginIsotopeEnvelopeRequest) => Promise<PluginIsotopeEnvelopeResult>;
  /** Source composition and masses from the embedding host's RDKit analysis. */
  computeProperties?: (request: PluginChemistryPropertiesRequest) => Promise<PluginChemistryPropertiesResult>;
  /** Converts a systematic name to a structure. Same rule: absent hosts answer `available: false`. */
  convertNameToStructure?: (request: PluginNameToStructureRequest) => Promise<PluginNameToStructureResult>;
  /** Lays a SMILES out as a document object. Same rule: absent hosts answer `available: false`. */
  buildStructureFromSmiles?: (
    request: PluginStructureFromSmilesRequest, pinned?: () => ChemDraftDocument | undefined
  ) => Promise<PluginStructureFromSmilesResult>;
  /** Fired whenever the proposed-patch queue changes (new, accepted, rejected). */
  onProposedPatchesChanged?: () => void;
  now?: () => Date | string;
  /** Generates analysis-record ids; defaults to `crypto.randomUUID`. Injectable for deterministic tests. */
  createId?: () => string;
}

/** The worker bridge checks the exact context created by the host for this request tool call. */
const toolRequests = new WeakMap<PluginCommandContext, string>();
const sharedToolHandoffs = new WeakSet<PluginCommandContext>();
const cancellableCommands = new WeakMap<PluginCommandContext, AbortSignal>();

/** Host-only signal for cancelling a worker command. It is not part of the worker context. */
export function pluginCommandSignal(context: PluginCommandContext): AbortSignal | undefined {
  return cancellableCommands.get(context);
}

/** Worker relay hint. The native token stays in the host's capability closure. */
export function isSharedAssistantHandoffContext(context: PluginCommandContext): boolean {
  return sharedToolHandoffs.has(context);
}

/** The base of a legacy assistant request, handed to a call of the requesting plugin's own assistant tool
 *  (`invokeAssistantTool`). The tool's writes are based on the earliest of `base` and the tool's own first read
 *  of the document, so a write the model built from what the request read before the call (`get_document`, the
 *  Send command's read, an earlier call's read) is refused when the user changed its target since. */
export interface AssistantToolRequestBase {
  /** The request's base as the call began: its first read of the document, or the call's start. */
  readonly base: DocumentWriteBase | undefined;
  /** Hears the tool's own first read of its document: the request's later calls are based on it too. */
  noteRead(base: DocumentWriteBase): void;
}

export interface SharedAssistantRequestBinding {
  document: RequestDocument;
  selection: { pageId?: string; pins: PluginWriteScopePages; read?: ReturnType<NonNullable<PluginHostOptions["captureSelection"]>>["read"] };
  writeScope(): { objectIds: readonly string[]; pins: PluginWriteScopePages };
  withWrite(run: () => Promise<RequestWriteCommit>): Promise<RequestWriteCommit>;
  history: RequestHistory;
  pageSpace?: BoundRequestWrite["pageSpace"];
  publish: BoundRequestWrite["publish"];
  check(): void;
}
function pageRectangleKey({ pageId, revision, requiredBounds }: { pageId: string; revision: string; requiredBounds: RequestViewport }) {
  const { x, y, width, height } = requiredBounds;
  return JSON.stringify([pageId, revision, x, y, width, height]);
}

function isLatestPageAnswer(state: RequestState, answer: RequestPageAnswer): boolean {
  return answer.pages.every(({ pageId }) => state.pageAnswers.get(pageId) === answer);
}

function checkPageRevision(state: RequestState, document: ChemDraftDocument | undefined, pageId: string, revision: string): DocumentPage {
  const page = document?.pages.find(page => page.id === pageId);
  if (!page || state.revisions.page(page) !== revision) throw new RequestWriteError("stale", "The requested page revision is stale.");
  return page;
}

async function waitForPageChoice<T>(choice: Promise<T>, signal: AbortSignal): Promise<T | "unanswered"> {
  let cancel!: () => void;
  try {
    const unanswered = new Promise<"unanswered">(resolve => {
      cancel = () => resolve("unanswered");
      signal.addEventListener("abort", cancel, { once: true });
      if (signal.aborted) cancel();
    });
    const answer = await Promise.race([unanswered, choice]);
    return signal.aborted ? "unanswered" : answer;
  } finally { signal.removeEventListener("abort", cancel); }
}

/**
 * A deferred post-commit read (`committedDocumentAfterWrite`): its document, or nothing once `signal`
 * aborts (the command ended or its plugin unregistered) or the read rejects. The abort releases the wait
 * at once, without waiting for the embedder, and a read settling afterwards is ignored.
 */
async function committedReadUntilAbort(read: PromiseLike<ChemDraftDocument | undefined>,
  signal: AbortSignal): Promise<ChemDraftDocument | undefined> {
  let release!: () => void;
  try {
    const released = new Promise<undefined>(resolve => {
      release = () => resolve(undefined);
      signal.addEventListener("abort", release, { once: true });
      if (signal.aborted) release();
    });
    // The rejection is consumed here, also when the race is already decided.
    const document = await Promise.race([released, Promise.resolve(read).then(value => value, () => undefined)]);
    return signal.aborted ? undefined : document;
  } finally { signal.removeEventListener("abort", release); }
}

export function isRequestToolContext(context: PluginCommandContext, requestId: string): boolean {
  return toolRequests.get(context) === requestId;
}

function boundWritePayload(value: unknown): unknown {
  const result = PluginBoundWritePayloadSchema.safeParse(value);
  if (!result.success) throw new RequestWriteError(requestValidationCode(result.error), "Invalid request write payload.");
  return result.data;
}

export class PluginHost {
  readonly commands: CommandRegistry;

  private readonly plugins = new Map<string, RegisteredPlugin>();
  private readonly proposedPatches = new Map<string, QueuedProposedPatch>();
  private readonly storageScopes = new Map<string, Map<string, unknown>>();
  private readonly storageByPluginId = new Map<string, PluginStorage>();
  private readonly setup: PluginSetupLifecycle;
  private readonly openSetupAppChooser?: PluginSetupAppChooserFactory;
  private readonly panelClosedHandlers = new Map<string, (panelId: string) => void>();
  private readonly requests = new Map<string, RequestState>();
  private readonly pendingRequestToolCapabilities = new Map<string, number>();
  private readonly toolSessions?: PluginHostToolSessions;
  private readonly requestDepiction?: RequestDepictionProviders;
  private readonly captureRequestDocument?: PluginHostOptions["captureRequestDocument"];
  private readonly openRequestHistory?: PluginHostOptions["openRequestHistory"];
  private readonly requestPageSpace?: RequestPageSpaceProvider;
  private readonly getRequestSelection?: PluginHostOptions["getRequestSelection"];
  private readonly getActiveDocument?: PluginHostOptions["getActiveDocument"];
  private readonly getProposalDocument?: PluginHostOptions["getProposalDocument"];
  private readonly getActiveDocumentKey?: PluginHostOptions["getActiveDocumentKey"];
  private readonly getSelectionSnapshot?: PluginHostOptions["getSelection"];
  private readonly captureSelection?: PluginHostOptions["captureSelection"];
  private readonly identity?: PluginCommandContext["host"];
  private readonly createStorage?: PluginHostOptions["createStorage"];
  private readonly showPanelReport?: PluginHostOptions["showPanelReport"];
  private readonly promptText?: PluginHostOptions["promptText"];
  private readonly externalTools?: PluginHostOptions["externalTools"];
  private readonly appHandoffProvenance?: PluginAppHandoffProvenanceProvider;
  private readonly appHandoffAllowSideload: boolean;
  private readonly appHandoffTransport?: PluginAppHandoffTransport;
  /** Selects the menu dispatcher within this host. Native IPC still decides whether it is armed. */
  readonly #handoffMenuDispatches = new WeakMap<CommandInvocationContext, AppHandoffMenuInvocation>();
  private readonly assistant?: PluginHostAssistant;
  private readonly overlays?: PluginHostOptions["overlays"];
  private readonly requestImage?: PluginHostOptions["requestImage"];
  private readonly recognizeStructure?: PluginHostOptions["recognizeStructure"];
  private readonly applyDocumentPatch?: PluginHostOptions["applyDocumentPatch"];
  private readonly atomLabelEditBlocksWrite?: PluginHostOptions["atomLabelEditBlocksWrite"];
  private readonly onWriteRefused?: PluginHostOptions["onWriteRefused"];
  private readonly buildTablePatch?: PluginHostOptions["buildTablePatch"];
  private readonly buildConnectionPointsPatch?: PluginHostOptions["buildConnectionPointsPatch"];
  private readonly computeProperties?: PluginHostOptions["computeProperties"];
  private readonly toolAndDocumentHandlers = new Map<string, Pick<RegisterPluginOptions,
    "execution" | "onAssistantToolCall" | "onToolCall" | "onActiveDocumentChanged">>();
  private readonly computeIsotopeEnvelope?: PluginHostOptions["computeIsotopeEnvelope"];
  private readonly convertNameToStructure?: PluginHostOptions["convertNameToStructure"];
  private readonly buildStructureFromSmiles?: PluginHostOptions["buildStructureFromSmiles"];
  private readonly chemistry3d: Pick<PluginHostOptions, "embed3d" | "minimize3d" | "flatten3d">;
  private readonly handoffChemistry: Pick<PluginHostOptions, "handoffGraph" | "suggestConnectionPoints">;
  private readonly openChemistry3dRequests = new Map<symbol, Set<AbortController>>();
  private readonly chemistry3dQueue = new Chemistry3dQueue();
  private readonly onProposedPatchesChanged?: PluginHostOptions["onProposedPatchesChanged"];
  private readonly now: () => Date | string;
  private readonly createId: () => string;
  private readonly analysisStore: AnalysisStore;
  private nextProposalId = 1;
  private readonly subscribers = new Set<() => void>();
  readonly #activeCommandInvocations = new Map<symbol, ActiveCommandInvocation>();
  private readonly textPromptInvocations = new Set<symbol>();
  private readonly openTextPrompts = new Map<
    string,
    { invocationToken: symbol; abortController: AbortController }
  >();
  private readonly openImageRequests = new Map<symbol, Set<AbortController>>();
  private readonly providedImagesByInvocation = new Map<symbol, PluginProvidedImage[]>();
  private readonly openRecognitionRequests = new Map<symbol, Set<AbortController>>();
  private readonly openExternalToolInstalls = new Map<symbol, Set<AbortController>>();
  /** Real recognition insertions withheld from plugins without `document.read`, per invocation, keyed
   *  by the opaque `ref` the plugin was handed instead (see `HostHeldRecognitionPatchOp`). */
  private readonly heldRecognitionPatches = new Map<symbol, Map<string, NormalizedProposedDocumentPatch>>();
  /** The host's own copy of the screen capture a pending recognition proposal was made from, keyed by
   *  proposal id. A screen capture exists nowhere else once its proposal leaves the queue, so the app
   *  reads it here before accepting (AGENTS.md §8: the source stays available). Image files the user
   *  chose are not kept: they are still on disk. Never exposed to plugins. */
  private readonly recognitionSources = new Map<string, PluginProvidedImage>();
  /** Keep actual bracket objects off cloned proposal snapshots and out of plugin receipts. */
  private readonly proposalOrphans = new Map<string, readonly OrphanedRepeatUnit[]>();

  constructor(options: PluginHostOptions = {}) {
    this.commands = options.commandRegistry ?? new CommandRegistry();
    this.getActiveDocument = options.getActiveDocument;
    this.getProposalDocument = options.getProposalDocument;
    this.getActiveDocumentKey = options.getActiveDocumentKey;
    this.getSelectionSnapshot = options.getSelection;
    this.captureSelection = options.captureSelection;
    this.identity = options.identity && Object.freeze({ ...options.identity });
    this.toolSessions = options.toolSessions;
    this.requestDepiction = options.requestDepiction;
    this.captureRequestDocument = options.captureRequestDocument;
    this.openRequestHistory = options.openRequestHistory;
    this.requestPageSpace = options.requestPageSpace;
    this.getRequestSelection = options.getRequestSelection;
    this.createStorage = options.createStorage;
    this.setup = new PluginSetupLifecycle(options.setupStore, () => this.notifySubscribers());
    const chooseSetupApp = options.chooseSetupApp;
    this.openSetupAppChooser = chooseSetupApp
      ? async (plugin, signal) => ({ chooseApp: request => chooseSetupApp(plugin, request, signal) })
      : options.openSetupAppChooser;
    this.showPanelReport = options.showPanelReport;
    this.promptText = options.promptText;
    this.externalTools = options.externalTools;
    this.appHandoffProvenance = options.appHandoffProvenance;
    this.appHandoffAllowSideload = options.appHandoffAllowSideload === true;
    this.appHandoffTransport = options.appHandoffTransport;
    this.assistant = options.assistant;
    this.overlays = options.overlays;
    this.requestImage = options.requestImage;
    this.recognizeStructure = options.recognizeStructure;
    this.applyDocumentPatch = options.applyDocumentPatch;
    this.atomLabelEditBlocksWrite = options.atomLabelEditBlocksWrite;
    this.onWriteRefused = options.onWriteRefused;
    this.buildTablePatch = options.buildTablePatch;
    this.buildConnectionPointsPatch = options.buildConnectionPointsPatch;
    this.computeProperties = options.computeProperties;
    this.computeIsotopeEnvelope = options.computeIsotopeEnvelope;
    this.convertNameToStructure = options.convertNameToStructure;
    this.buildStructureFromSmiles = options.buildStructureFromSmiles;
    this.chemistry3d = { embed3d: options.embed3d, minimize3d: options.minimize3d, flatten3d: options.flatten3d };
    this.handoffChemistry = { handoffGraph: options.handoffGraph, suggestConnectionPoints: options.suggestConnectionPoints };
    this.onProposedPatchesChanged = options.onProposedPatchesChanged;
    this.now = options.now ?? (() => new Date());
    this.createId = options.createId ?? (() => globalThis.crypto.randomUUID());
    this.analysisStore = new AnalysisStore({
      now: () => this.timestamp(),
      createId: () => this.createId(),
      onChange: () => this.notifySubscribers()
    });
  }

  registerPlugin(candidate: unknown, options: RegisterPluginOptions = {}): RegisteredPlugin {
    const manifest = validateTrustedPluginManifest(candidate);
    if (this.plugins.has(manifest.id)) {
      throw new PluginHostError(`Plugin "${manifest.id}" is already registered.`);
    }
    if (manifest.permissions.includes("apps.handoff")) {
      if (options.execution !== "worker") {
        throw new PluginHostError(`Plugin "${manifest.id}" must run in a Worker to use apps.handoff.`);
      }
      const provider = this.appHandoffProvenance;
      const refusal = appHandoffProvenanceError(
        manifest.id, provider?.forRegistration(manifest.id, manifest.version), this.appHandoffAllowSideload
      );
      if (refusal) throw new PluginPermissionError(refusal);
    }

    this.assertContributionPermissions(manifest);
    this.assertContributionCommands(manifest);
    for (const overlay of manifest.contributes.canvasOverlays ?? []) {
      if (this.listCanvasOverlays().some(entry => entry.overlay.id === overlay.id)) {
        throw new PluginHostError(`Canvas overlay "${overlay.id}" is already contributed by another plugin.`);
      }
    }
    this.assertCommandIdsAvailable(manifest);

    const registered: RegisteredPlugin = {
      manifest,
      permissions: new Set(manifest.permissions)
    };
    this.registerManifestCommands(manifest, options.commandHandlers ?? {});
    // Commit host-visible plugin state only after every shared-registry mutation succeeds. Command
    // handlers cannot be invoked synchronously during registration, so they will always observe the
    // committed plugin once registerPlugin returns.
    this.plugins.set(manifest.id, registered);
    if (options.onPanelClosed) {
      this.panelClosedHandlers.set(manifest.id, options.onPanelClosed);
    }
    // Worker-routed options expose handlers lazily after the startup handshake confirms them.
    this.toolAndDocumentHandlers.set(manifest.id, options);
    this.notifySubscribers();
    return registered;
  }

  /** Invoke a plugin's `onPanelClosed` hook (ADR-0012). The desktop calls this when the user closes a
   *  contributed panel, giving the plugin its cancellation trigger. Unknown plugin/panel is a no-op. */
  notifyPanelClosed(pluginId: string, panelId: string): void {
    this.panelClosedHandlers.get(pluginId)?.(panelId);
  }

  /** Removes a plugin and its registered commands. Storage scopes and PENDING proposals survive on
   *  purpose: they are user-facing records, not runtime wiring — an update (`replacePlugin`) or a
   *  disable must not silently discard a proposal the user has not reviewed yet. Resolved proposals
   *  are already gone: accept/reject removes them from the queue. */
  unregisterPlugin(pluginId: string): void {
    const plugin = this.requireRegisteredPlugin(pluginId);
    this.cancelPluginSetup(pluginId);
    this.cancelOpenTextPrompt(pluginId);
    this.cancelOpenImageRequests(pluginId);
    this.externalTools?.cancelAllForPlugin(pluginId);
    this.assistant?.closeAllForPlugin(pluginId);
    for (const [token, invocation] of this.#activeCommandInvocations) {
      if (invocation.pluginId === pluginId) this.finishCommandInvocation(token);
    }
    for (const command of plugin.manifest.contributes.commands) {
      this.commands.unregisterOwnedByPlugin(command.id, pluginId);
    }
    this.plugins.delete(pluginId);
    this.panelClosedHandlers.delete(pluginId);
    this.toolAndDocumentHandlers.delete(pluginId);
    this.notifySubscribers();
  }

  /** Desktop lifecycle entry for an enabled installed plugin. */
  async runPluginSetup(manifest: PluginManifest, registration: RegisterPluginOptions,
    options?: { force?: boolean; signal?: AbortSignal }): Promise<PluginSetupResult> {
    if (!manifest.setup || !registration.onSetup) return "unsupported";
    return this.setup.run(manifest, registration.onSetup, () => this.getStorageScope(manifest.id),
      async (plugin, signal) => {
        if (registration.execution !== "worker") {
          throw new PluginPermissionError("App handoff setup requires a plugin Worker.");
        }
        const record = await this.appHandoffProvenance?.forCall(plugin.id, plugin.version);
        signal.throwIfAborted();
        const refusal = appHandoffProvenanceError(plugin.id, record, this.appHandoffAllowSideload);
        if (refusal) throw new PluginPermissionError(refusal);
        if (!this.openSetupAppChooser) throw new PluginHostError("The native app chooser is unavailable during plugin setup.");
        return this.openSetupAppChooser(plugin, signal);
      }, options);
  }

  isPluginSetupRunning(pluginId: string): boolean {
    return this.setup.isRunning(pluginId);
  }

  cancelPluginSetup(pluginId: string): void {
    this.setup.cancel(pluginId);
  }

  forgetPluginSetup(pluginId: string): void {
    this.setup.forget(pluginId);
  }

  async invokeCommand<Result = unknown>(
    commandId: string,
    options: { writeSelection?: HostWriteSelection; input?: PluginCommandInput; signal?: AbortSignal } = {}
  ): Promise<Result> {
    const definition = this.commands.get(commandId);
    if (!definition) {
      throw new CommandRegistryError(`Command "${commandId}" is not registered.`);
    }

    const input = this.parseCommandInput(definition.pluginId, options.input);
    if (!definition.pluginId) {
      return await this.commands.invoke<Result>(commandId);
    }

    const plugin = this.requireRegisteredPlugin(definition.pluginId);
    const run = () => this.commands.invoke<Result>(commandId, {
      pluginId: definition.pluginId,
      permissions: plugin.permissions,
      input,
      writeSelection: options.writeSelection,
      signal: options.signal
    });
    return options.signal ? untilAborted(options.signal, run) : run();
  }

  /** The native receiver has authenticated this invocation before dispatch. */
  async invokeAppHandoffMenuCommand<Result = unknown>(invocation: AppHandoffMenuInvocation): Promise<Result> {
    const { commandId, pluginId } = invocation;
    const plugin = pluginId ? this.plugins.get(pluginId) : undefined;
    if (!plugin || this.commands.get(commandId)?.pluginId !== pluginId || !plugin.permissions.has("apps.handoff") || !commandId.startsWith("plugin.") ||
        !plugin.manifest.contributes.menus.some(menu => menu.commandId === commandId)) {
      throw new PluginHostError(`Command "${commandId}" is not an app handoff menu command.`);
    }
    const context: CommandInvocationContext = { pluginId, permissions: plugin.permissions };
    this.#handoffMenuDispatches.set(context, invocation);
    return await this.commands.invoke<Result>(commandId, context);
  }

  listPlugins(): PluginManifest[] {
    return Array.from(this.plugins.values(), (plugin) => plugin.manifest);
  }

  listSharedAssistantTools() {
    return [...this.plugins.values()].flatMap(owner => {
      const options = this.toolAndDocumentHandlers.get(owner.manifest.id);
      if (options?.execution !== "worker" || !options.onAssistantToolCall) return [];
      return readSharedAssistantTools(owner.manifest).map(tool => ({ owner, tool }));
    });
  }

  /**
   * The one admission check every document write from code the user is not typing into passes first:
   * plugin documents.applyPatch (also table and connection-point writes), request-bound writes, both
   * assistant routes, and an accepted proposal. While the user types an atom label in this window
   * (`atomLabelEditBlocksWrite`), the write is refused whole with `LabelEditWriteRefusal`, before any
   * read, plan, verification or revision check, and nothing is queued. Each path calls it again at its
   * commit point (`PluginPatchApplicationRequest.admit`, `BoundRequestWrite.admit`), so a label edit
   * that opened while the write was prepared refuses it the same way. `source` names the writer: the
   * plugin's name, or "Assistant".
   */
  admitDocumentWrite(source: string): void {
    if (!this.atomLabelEditBlocksWrite?.()) return;
    throw this.refuseForLabelEdit(source);
  }

  /**
   * The one place a late label edit is reported. A write admitted before the user began typing an atom
   * label can still read, plan or verify that label's draft, so the label's keystrokes change the document
   * under it and a stale-document check or a verification recheck ends it (`isStaleWriteFailure`). Only
   * such a failure, and only while the label edit is still open, is reported as the typed
   * `LabelEditWriteRefusal`. Every other failure keeps its own message and type, label edit or not: a
   * chemistry or permission refusal, a timeout, a cancellation, a plugin's own error, and the final
   * check's own refusal (already typed). It changes nothing: the write has already failed whole.
   */
  labelEditWriteFailure(source: string, error: unknown): unknown {
    if (!isStaleWriteFailure(error) || !this.atomLabelEditBlocksWrite?.()) return error;
    return this.refuseForLabelEdit(source);
  }

  private refuseForLabelEdit(source: string): LabelEditWriteRefusal {
    const refusal = new LabelEditWriteRefusal(source);
    this.onWriteRefused?.(refusal.message);
    return refusal;
  }

  /** Records how a command's latest write settled: its label refusal, or none (it landed or failed
   * otherwise). Only the refusal of the write that settled last can explain the command's failure
   * (`commandFailure`); the record is dropped when the command finishes (`finishCommandInvocation`). */
  private noteWriteOutcome(token: symbol | undefined, error?: unknown): void {
    const invocation = token && this.#activeCommandInvocations.get(token);
    if (invocation) invocation.labelEditRefusal = error instanceof LabelEditWriteRefusal ? error : undefined;
  }

  /** A command whose latest write was refused for a label edit, and that failed with that refusal (the
   * same instance, or a copy with its `code` and `message`, the fields a worker boundary keeps when it
   * drops the reason), fails with the refusal, typed. Any other failure is returned as it is. */
  private commandFailure(token: symbol, error: unknown): unknown {
    const refusal = this.#activeCommandInvocations.get(token)?.labelEditRefusal;
    if (!refusal || error === refusal || typeof error !== "object" || error === null) return error;
    const { code, message } = error as { code?: unknown; message?: unknown };
    return code === refusal.code && message === refusal.message ? refusal : error;
  }

  /** The writer `admitDocumentWrite` names: "Assistant" for an assistant write, else the plugin's name. */
  private writeSource(pluginId: string, assistant: boolean): string {
    return assistant ? "Assistant" : this.getPlugin(pluginId)?.manifest.name ?? pluginId;
  }

  getPlugin(pluginId: string): RegisteredPlugin | undefined {
    return this.plugins.get(pluginId);
  }

  /** Notified when the registered-plugin set changes (register/unregister). The desktop uses this
   *  to keep menu, panel, and diagnostics UI in sync without polling. Returns an unsubscribe fn. */
  subscribe(listener: () => void): () => void {
    this.subscribers.add(listener);
    return () => {
      this.subscribers.delete(listener);
    };
  }

  listCommandContributions(): RegisteredContribution<PluginCommandContribution>[] {
    return this.collectContributions((manifest) => manifest.contributes.commands);
  }

  listMenuContributions(
    location?: PluginMenuContribution["location"]
  ): RegisteredContribution<PluginMenuContribution>[] {
    return this.collectContributions((manifest) =>
      location
        ? manifest.contributes.menus.filter((menu) => menu.location === location)
        : manifest.contributes.menus
    );
  }

  listCanvasOverlays(): { pluginId: string; overlay: PluginCanvasOverlayContribution }[] {
    return this.collectContributions(manifest => manifest.contributes.canvasOverlays ?? [])
      .map(({ pluginId, contribution }) => ({ pluginId, overlay: contribution }));
  }

  listPanelContributions(): RegisteredContribution<PluginPanelContribution>[] {
    return this.collectContributions((manifest) => manifest.contributes.panels);
  }

  listAnalyzerContributions(): RegisteredContribution<PluginAnalyzerContribution>[] {
    return this.collectContributions((manifest) => manifest.contributes.analyzers);
  }

  private collectContributions<T>(
    select: (manifest: PluginManifest) => readonly T[]
  ): RegisteredContribution<T>[] {
    const out: RegisteredContribution<T>[] = [];
    for (const plugin of this.plugins.values()) {
      for (const contribution of select(plugin.manifest)) {
        out.push({ pluginId: plugin.manifest.id, contribution });
      }
    }
    return out;
  }

  hasPermission(pluginId: string, permission: PluginPermission): boolean {
    return this.plugins.get(pluginId)?.permissions.has(permission) ?? false;
  }

  requirePermission(pluginId: string, permission: PluginPermission): void {
    const plugin = this.plugins.get(pluginId);
    if (!plugin) {
      throw new PluginHostError(`Plugin "${pluginId}" is not registered.`);
    }

    if (!plugin.permissions.has(permission)) {
      throw new PluginPermissionError(`Plugin "${pluginId}" requires permission "${permission}".`);
    }
  }

  private parseCommandInput(pluginId: string | undefined, raw: PluginCommandInput | undefined): PluginCommandInput | undefined {
    if (raw === undefined) return undefined;
    const input = PluginCommandInputSchema.parse(raw);
    if (!pluginId) throw new PluginHostError("Panel input can invoke only a plugin's own command.");
    const plugin = this.requireRegisteredPlugin(pluginId);
    if (input.source === "overlay") {
      this.requirePermission(pluginId, "ui.canvas");
      if (!plugin.manifest.contributes.canvasOverlays?.some(overlay => overlay.id === input.overlayId)) {
        throw new PluginHostError(`Plugin "${pluginId}" does not declare overlay "${input.overlayId}".`);
      }
    } else if (!plugin.manifest.contributes.panels.some(panel => panel.id === input.panelId)) {
      throw new PluginHostError(`Plugin "${pluginId}" does not declare panel "${input.panelId}".`);
    }
    // Preserve the submitted values across asynchronous selection capture and in-process handlers.
    return deepFreeze(structuredClone(input));
  }

  hasAssistantToolHandler(pluginId: string): boolean {
    return !!this.toolAndDocumentHandlers.get(pluginId)?.onAssistantToolCall;
  }

  /** Check before external preparation as well as at dispatch. Setup may start between them. */
  assertPluginToolReady(pluginId: string): void {
    const refusal = this.setup.toolRefusal(this.requireRegisteredPlugin(pluginId).manifest);
    if (refusal) throw new RequestWriteError("unavailable", refusal);
  }

  getToolHandler(pluginId: string): PluginToolHandler | undefined {
    return this.toolAndDocumentHandlers.get(pluginId)?.onToolCall;
  }

  getActiveDocumentChangedHandler(pluginId: string): PluginActiveDocumentChangedHandler | undefined {
    const plugin = this.plugins.get(pluginId);
    if (plugin?.permissions.has("document.read") && supportsPluginRequestTools(plugin.manifest.apiVersion)) {
      return this.toolAndDocumentHandlers.get(pluginId)?.onActiveDocumentChanged;
    }
    return undefined;
  }

  /** Trusted session-controller entry: the caller validates session ownership and tool definitions.
   * Reuse command permissions/scope; report validated direct-write receipts to the owning request.
   * `requestBase`: the base of the legacy assistant request the call belongs to (`AssistantToolRequestBase`). */
  async invokeAssistantTool(pluginId: string, call: PluginAssistantToolCall, signal: AbortSignal,
    writeSelection: readonly string[], onAppliedPatch?: (receipt: AppliedPatchReceipt, insertions: ReadonlyMap<string, PagePin>) => void,
    repeatUnitCleanup?: ScopedRepeatUnitCleanup, writeScopePages?: PluginWriteScopePages,
    requestBase?: AssistantToolRequestBase): Promise<PluginAssistantToolResult> {
    for (const permission of AssistantCapabilityPermissions) this.requirePermission(pluginId, permission);
    signal.throwIfAborted();
    const handler = this.toolAndDocumentHandlers.get(pluginId)?.onAssistantToolCall;
    if (!handler) throw new PluginHostError("This plugin registered no assistant tool handler.");
    const token = Symbol(call.name);
    const documentKey = this.getActiveDocumentKey?.();
    this.assertPluginToolReady(pluginId);
    const finishUse = this.setup.beginUse(pluginId);
    this.#activeCommandInvocations.set(token, {
      pluginId, commandId: call.name, commandTitle: call.name, documentKey,
      writeScope: new Set(writeSelection), writeScopePages: writeScopePages && new Map(writeScopePages),
      recognized: false, recognizedImages: [],
      writeStop: new AbortController(), onAppliedPatch, repeatUnitCleanup, tool: true, ...(requestBase && { requestBase })
    });
    const cancel = () => this.finishCommandInvocation(token);
    signal.addEventListener("abort", cancel, { once: true });
    try {
      const pending = this.captureCommandContext()(pluginId, token);
      const context = "then" in pending ? await pending : pending;
      if (!this.#activeCommandInvocations.has(token)) throw new PluginHostError("The plugin invocation ended before it could start.");
      return await handler(context, call, signal);
    } finally {
      finishUse();
      signal.removeEventListener("abort", cancel);
      this.finishCommandInvocation(token);
    }
  }

  /** Trusted dispatch from a session catalog. The registration identity revokes old catalog entries. */
  async invokeSharedAssistantTool(owner: RegisteredPlugin, call: PluginAssistantToolCall, signal: AbortSignal,
    binding: SharedAssistantRequestBinding, handoffInvocationId?: string): Promise<PluginAssistantToolResult> {
    const { id: pluginId, permissions } = owner.manifest;
    const options = this.toolAndDocumentHandlers.get(pluginId);
    if (this.plugins.get(pluginId) !== owner || options?.execution !== "worker" ||
        !readSharedAssistantTools(owner.manifest).some(tool => tool.name === call.name)) {
      throw new PluginHostError("The shared assistant tool is no longer available.");
    }
    const handler = options.onAssistantToolCall;
    if (!handler) throw new PluginHostError("This plugin registered no assistant tool handler.");
    signal.throwIfAborted();
    binding.check();
    this.assertPluginToolReady(pluginId);
    const token = Symbol(call.name);
    if (PluginAppHandoffPermissions.every(permission => permissions.includes(permission)) && !handoffInvocationId) {
      throw new PluginHostError("Shared assistant tool app handoff was not armed.");
    }
    const assistantHandoff = handoffInvocationId && PluginAppHandoffPermissions.every(permission => permissions.includes(permission))
      ? { pluginId, invocationId: handoffInvocationId } : undefined;
    const invocation: ActiveCommandInvocation = {
      pluginId, commandId: call.name, commandTitle: call.name, documentKey: binding.document.key,
      tool: true, sharedAssistant: binding, assistantHandoff, writeScope: new Set(),
      recognized: false, recognizedImages: [], writeStop: new AbortController()
    };
    const finishUse = this.setup.beginUse(pluginId);
    this.#activeCommandInvocations.set(token, invocation);
    const cancel = () => this.finishCommandInvocation(token);
    signal.addEventListener("abort", cancel, { once: true });
    try {
      const pending = this.captureCommandContext()(pluginId, token);
      const context = "then" in pending ? await pending : pending;
      invocation.writeStop.signal.throwIfAborted();
      binding.check();
      if (assistantHandoff) sharedToolHandoffs.add(context);
      return await handler(context, call, invocation.writeStop.signal);
    } finally {
      finishUse();
      signal.removeEventListener("abort", cancel);
      this.finishCommandInvocation(token);
    }
  }

  /** Trusted tool controller binds dispatch to the invocation that opened the request. */
  async invokeRequestTool(pluginId: string, requestId: string, owner: symbol, call: PluginToolCall,
    signal: AbortSignal, readOnly: boolean, execution?: RequestToolExecution) {
    const request = this.ownedRequest(pluginId, owner, requestId);
    if (request.owner !== owner || call.requestId !== requestId) {
      throw new RequestWriteError("permission", "The tool call is not bound to the initiating invocation.");
    }
    signal.throwIfAborted();
    const refusal = this.setup.toolRefusal(this.requireRegisteredPlugin(pluginId).manifest);
    if (refusal) return pluginRequestFailure("unavailable", refusal);
    const handler = execution?.handler ?? this.getToolHandler(pluginId);
    if (!handler) throw new RequestWriteError("missingHandler", "This plugin registered no tool handler.");
    const token = Symbol(call.name);
    const invocation: ActiveCommandInvocation = {
      pluginId, commandId: call.name, commandTitle: call.name, tool: true, readOnly, requestId, execution,
      documentKey: request.document.key, writeScope: new Set(), recognized: false, recognizedImages: [],
      writeStop: new AbortController()
    };
    const finishUse = this.setup.beginUse(pluginId);
    this.#activeCommandInvocations.set(token, invocation);
    let context: PluginCommandContext | undefined;
    const stop = () => this.finishCommandInvocation(token);
    signal.addEventListener("abort", stop, { once: true });
    request.stop.signal.addEventListener("abort", stop, { once: true });
    try {
      const pending = this.captureCommandContext()(pluginId, token);
      context = "then" in pending ? await pending : pending;
      if (!this.#activeCommandInvocations.has(token)) throw new RequestWriteError("cancelled", "The request tool invocation ended before it could start.");
      toolRequests.set(context, requestId);
      return await handler(context, call, invocation.writeStop.signal);
    } finally {
      finishUse();
      if (context) toolRequests.delete(context);
      signal.removeEventListener("abort", stop);
      request.stop.signal.removeEventListener("abort", stop);
      this.finishCommandInvocation(token);
    }
  }

  private closeRequest(state: RequestState): void {
    if (this.requests.get(state.id) !== state) return;
    this.requests.delete(state.id);
    state.stop.abort();
    state.history?.close?.();
  }

  closeRequestsForDocument(key: string): void {
    for (const state of this.requests.values()) if (state.document.key === key) this.closeRequest(state);
  }

  private ownedRequest(pluginId: string, token: symbol | undefined, requestId: string): RequestState {
    const state = this.requests.get(requestId);
    const invocation = token && this.#activeCommandInvocations.get(token);
    if (!state || !invocation || state.pluginId !== pluginId || invocation.pluginId !== pluginId ||
        invocation.requestId !== requestId || !this.#activeCommandInvocations.has(state.owner) ||
        state.stop.signal.aborted || invocation.writeStop.signal.aborted) {
      throw new RequestWriteError("cancelled", "The request is not bound to this live invocation.");
    }
    if (!this.hasPermission(pluginId, "document.read") || !this.hasPermission(pluginId, "selection.read")) {
      this.closeRequest(state);
      throw new RequestWriteError("permission", "The request permissions were revoked.");
    }
    if (!state.document.read()) {
      this.closeRequest(state);
      throw new RequestWriteError("stale", "The request document was closed or replaced.");
    }
    return state;
  }

  /**
   * The host is about to hand this invocation's plugin content of its document (a read, a selection snapshot,
   * a molecule for a planner): the first such read since the command or its request began is the base of
   * every write they issue later (`DocumentWriteBase`), however long the plugin works before writing. A
   * request-bound invocation reads its request's document (`RequestState.readBase`), a shared assistant tool
   * its binding's, an ordinary command the active document while it is the one it was invoked on. Call it
   * right before the read, with nothing awaited in between.
   */
  private noteDocumentRead(pluginId: string, token: symbol | undefined): void {
    const invocation = token && this.#activeCommandInvocations.get(token);
    if (!invocation || invocation.pluginId !== pluginId) return;
    if (invocation.requestId) {
      const state = this.requests.get(invocation.requestId);
      if (state) state.readBase ??= state.document.writeBase?.();
    } else if (invocation.sharedAssistant) {
      invocation.readBase ??= invocation.sharedAssistant.document.writeBase?.();
    } else if (!invocation.readBase) {
      invocation.readBase = this.activeWriteBase(invocation);
      // A legacy assistant request's own tool: the request's later calls may be built from this read too.
      if (invocation.readBase) invocation.requestBase?.noteRead(invocation.readBase);
    }
  }

  /** The base of a write built from the active document now, for an ordinary invocation: only while the
   *  active document is the one it was invoked on (`RequestDocument.writeBase` of the active document). */
  private activeWriteBase(invocation: ActiveCommandInvocation): DocumentWriteBase | undefined {
    try {
      if (this.getActiveDocumentKey && this.getActiveDocumentKey() !== invocation.documentKey) return undefined;
      return this.captureRequestDocument?.()?.writeBase?.();
    } catch {
      return undefined; // A write with no base is refused at its commit.
    }
  }

  /**
   * For a host subclass about to read the invocation's document for the plugin (the desktop's structure naming):
   * the document the invocation is bound to, if any (else the plugin reads the active document), with the read
   * noted as the base of the invocation's later writes (`noteDocumentRead`). Call it right before the read.
   */
  protected commandRequestDocument(pluginId: string, token: symbol | undefined): RequestDocument | undefined {
    const bound = this.boundRequestDocument(pluginId, token);
    this.noteDocumentRead(pluginId, token);
    return bound;
  }

  private boundRequestDocument(pluginId: string, token: symbol | undefined,
    contextInvocation?: ActiveCommandInvocation): RequestDocument | undefined {
    const invocation = token && this.#activeCommandInvocations.get(token);
    if (!invocation || invocation.pluginId !== pluginId) {
      if (contextInvocation?.requestId || contextInvocation?.sharedAssistant) {
        throw new RequestWriteError("cancelled", "The request invocation ended.");
      }
      return undefined;
    }
    const shared = invocation.sharedAssistant;
    if (shared) {
      const { document, selection } = shared;
      return { ...document, read: () => {
        shared.check();
        invocation.writeStop.signal.throwIfAborted();
        const live = document.read();
        return live && { ...live, selection: {
          objectIds: [...currentSelectionPages(live, selection.pins).keys()],
          ...(selection.pageId === undefined ? {} : { pageId: selection.pageId })
        } };
      } };
    }
    if (invocation.requestId) return this.ownedRequest(pluginId, token, invocation.requestId).document;
    return undefined;
  }

  private async runRequestToolCapability<T>(pluginId: string, run: () => Promise<T>): Promise<T> {
    const count = this.pendingRequestToolCapabilities.get(pluginId) ?? 0;
    if (count >= PluginRequestLimits.pendingCapabilities) {
      throw new RequestWriteError("limit", "Too many pending request capabilities.");
    }
    this.pendingRequestToolCapabilities.set(pluginId, count + 1);
    try {
      return await run();
    } finally {
      const remaining = this.pendingRequestToolCapabilities.get(pluginId)! - 1;
      if (remaining) this.pendingRequestToolCapabilities.set(pluginId, remaining);
      else this.pendingRequestToolCapabilities.delete(pluginId);
    }
  }

  private async dispatchRequest(pluginId: string, token: symbol | undefined, label: string, value: unknown) {
    const invocation = token && this.#activeCommandInvocations.get(token);
    if (isRequestDepictionMethod(label)) {
      const providers = this.requestDepiction;
      if (!providers) throw new RequestWriteError("unsupported", `This host does not implement ${label}.`);
      if (!invocation || invocation.pluginId !== pluginId || invocation.writeStop.signal.aborted) {
        throw new RequestWriteError("cancelled", "The capability requires a live invocation.");
      }
      const signal = invocation.writeStop.signal;
      const inspection = value as PluginRequestArguments<"chemistry", "inspectStructure">;
      const check = (requestId: string) => this.ownedRequest(pluginId, token, requestId);
      if (label === "chemistry.inspectStructure" && inspection.kind === "serialized") {
        const bound = invocation.requestId && check(invocation.requestId);
        try {
          return await providers.inspectStructure(inspection, bound && bound.owner === token ? bound.stop.signal : signal);
        } finally {
          if (bound) check(bound.id);
        }
      }
      const { requestId } = value as { requestId: string };
      const state = check(requestId);
      const document = readRequestDocument(state);
      if (!document) throw new RequestWriteError("stale", "The request document was closed or replaced.");
      const binding: RequestDepictionBinding = {
        // Tool invocations already abort when their request closes. The owner can explicitly
        // end the request while its command is still running, so its reads use the request signal.
        document, signal: state.owner === token ? state.stop.signal : signal, revision: object => state.revisions.object(object),
        writeSelection: [...state.selection, ...state.inserted.values()],
        check: () => { check(requestId); }
      };
      try {
        switch (label) {
          case "chemistry.inspectStructure": return await providers.inspectStructure(inspection, binding.signal, binding);
          case "chemistry.rings": return await providers.rings(value as PluginRequestArguments<"chemistry", "rings">, binding);
          case "depiction.measure": return providers.measure(value as PluginRequestArguments<"depiction", "measure">, binding);
          case "depiction.renderRegion": return await providers.renderRegion(value as PluginRequestArguments<"depiction", "renderRegion">, binding);
          case "depiction.listStylePresets":
            return providers.listStylePresets?.(value as PluginRequestArguments<"depiction", "listStylePresets">, binding) ??
              pluginRequestFailure("unsupported", `This host does not implement ${label}.`);
          case "depiction.planStyle":
            return await providers.planStyle?.(value as PluginRequestArguments<"depiction", "planStyle">, binding) ??
              pluginRequestFailure("unsupported", `This host does not implement ${label}.`);
          case "depiction.planLayout":
            return await providers.planLayout?.(value as PluginRequestArguments<"depiction", "planLayout">, binding) ??
              pluginRequestFailure("unsupported", `This host does not implement ${label}.`);
        }
      } finally {
        binding.check();
      }
    }
    if (label === "requests.begin") {
      if (!this.captureRequestDocument) throw new RequestWriteError("unsupported", "This host does not implement requests.begin.");
      if (!token || !invocation || invocation.pluginId !== pluginId || invocation.tool || invocation.requestId ||
          invocation.writeStop.signal.aborted) {
        throw new RequestWriteError("permission", "Only the initiating command can begin a request, once per invocation.");
      }
      if (this.assistant?.hasRequestConflict?.(invocation.writeStop.signal)) {
        throw new RequestWriteError("busy", "An assistant request is already running in this tab or command.");
      }
      if (!invocation.requestDocument || this.getActiveDocumentKey?.() !== invocation.documentKey) {
        throw new RequestWriteError("stale", "The initiating document changed before Send.");
      }
      const document = invocation.requestDocument;
      const concurrent = [...this.requests.values()].find(request => request.document.key === document.key);
      const state = createRequestState(pluginId, token, document, invocation.sendSelection ?? [], crypto.randomUUID(),
        (value as { label: string }).label, concurrent?.pageAnswers);
      state.selectionPins = invocation.sendPins;
      // The command's reads before Send count: its request's writes may be built from them.
      if (invocation.readBase) state.readBase = invocation.readBase;
      invocation.requestId = state.id;
      this.requests.set(state.id, state);
      invocation.writeStop.signal.addEventListener("abort", () => this.closeRequest(state), { once: true });
      invocation.ordinaryStop?.abort();
      return { ok: true, value: { requestId: state.id } };
    }
    if (label === "toolSessions.open" || label === "toolSessions.close") {
      if (!this.toolSessions) throw new RequestWriteError("unsupported", "This host does not provide tool sessions.");
      const input = value as PluginRequestArguments<"toolSessions", "open">;
      const requestId = label === "toolSessions.open" ? input.requestId : invocation?.requestId;
      const state = this.ownedRequest(pluginId, token, requestId ?? "");
      if (token !== state.owner) throw new RequestWriteError("permission", "Only the initiating command can manage sessions.");
      if (label === "toolSessions.close") {
        await this.toolSessions.close(token, (value as { sessionId: string }).sessionId);
        return { ok: true, value: null };
      }
      const handler = this.getToolHandler(pluginId);
      const binding: ToolSessionBinding = {
        plugin: this.requireRegisteredPlugin(pluginId).manifest, owner: token, requestId: state.id,
        signal: state.stop.signal, document: state.document, hasHandler: !!handler,
        selection: () => state.selection.map(ref => ref.objectId),
        selectionPages: () => requestPins(state),
        insertions: () => [...state.inserted.keys()],
        check: () => { this.ownedRequest(pluginId, token, state.id); },
        // The same writer name the request's own write (documents.applyRequestPatch) is admitted under.
        admitWrite: () => this.admitDocumentWrite(this.writeSource(pluginId, false)),
        invoke: (call, signal, readOnly, execution) => this.invokeRequestTool(pluginId, state.id, token, call, signal, readOnly,
          { handler, ...execution })
      };
      const session = await this.toolSessions.open(binding, input);
      binding.check();
      return { ok: true, value: session };
    }
    if (!["requests.getContext", "requests.end", "requests.requestPageSpace", "documents.readRequest", "documents.applyRequestPatch"].includes(label)) {
      throw new RequestWriteError("unsupported", `This host does not implement ${label}.`);
    }
    if (!this.captureRequestDocument) throw new RequestWriteError("unsupported", `This host does not implement ${label}.`);
    const { requestId } = value as { requestId: string };
    const state = this.ownedRequest(pluginId, token, requestId);
    switch (label) {
      case "requests.getContext": return { ok: true, value: requestContext(state) };
      case "requests.end":
        if (token !== state.owner) throw new RequestWriteError("permission", "Only the initiating command can end the request.");
        this.closeRequest(state);
        return { ok: true, value: { touched: [...state.touched.values()] } };
      case "documents.readRequest": return readRequestPage(state, value as PluginRequestArguments<"documents", "readRequest">);
      case "requests.requestPageSpace": {
        if (!this.requestPageSpace) throw new RequestWriteError("unsupported", "This host does not provide page-space decisions.");
        const { pageId, revision, requiredBounds } = value as PluginRequestArguments<"requests", "requestPageSpace">;
        const currentPage = () => {
          const live = this.ownedRequest(pluginId, token, requestId);
          live.history?.check?.();
          return checkPageRevision(live, live.document.read(), pageId, revision);
        };
        const fits = pageContainsBounds(currentPage(), requiredBounds);
        const key = pageRectangleKey({ pageId, revision, requiredBounds });
        const answer = fits ? undefined : await this.confirmRequestPageSpace(state, invocation!, key, [{ pageId, revision }], currentPage);
        const outcome = answer?.outcome ?? "fits";
        if (outcome === "unanswered") return { ok: true, value: { outcome } };
        currentPage();
        if (!this.hasPermission(pluginId, "document.write") || invocation?.readOnly) {
          throw new RequestWriteError("permission", "Page-space decisions require document.write.");
        }
        const decisionId = crypto.randomUUID();
        if (state.pageDecisions.size >= PluginRequestLimits.objects) state.pageDecisions.delete(state.pageDecisions.keys().next().value!);
        state.pageDecisions.set(decisionId, { pageId, revision, requiredBounds, outcome, answer });
        return { ok: true, value: { outcome, decisionId } };
      }
      default: {
        const input = value as PluginRequestArguments<"documents", "applyRequestPatch">;
        const commit = await this.applyBoundPatch(pluginId, token, { reason: "Request write", patch: input.patch }, input);
        return { ok: true, value: { touched: commit.touched, insertions: commit.insertions.map(({ object, ...ref }) =>
          ({ ...ref, revision: state.revisions.object(object) })) } };
      }
    }
  }

  private async confirmRequestPageSpace(state: RequestState, invocation: ActiveCommandInvocation,
    key: string, pages: RequestPageAnswer["pages"], checkCurrent: () => void): Promise<RequestPageAnswer> {
    // Tool invocations already follow the request abort. The initiating command can separately end
    // its request while remaining alive, so listen to the request itself in that case.
    const signal = invocation.tool ? invocation.writeStop.signal : state.stop.signal;
    const unanswered: RequestPageAnswer = { requestId: state.id, key, pages, outcome: "unanswered" };
    if (signal.aborted) return unanswered;
    checkCurrent();
    const cached = state.pageAnswers.get(pages[0]!.pageId);
    if (cached?.requestId === state.id && cached.key === key && isLatestPageAnswer(state, cached)) return cached;
    if (state.pageChoice && state.pageChoice.key !== key) {
      throw new RequestWriteError("stale", "Another page-space question is pending for different geometry.");
    }
    const wait = new AbortController();
    const cancel = () => wait.abort();
    const finishWait = invocation.execution?.enterWait?.("human", invocation.execution.onPageSpaceUnanswered ? cancel : undefined);
    signal.addEventListener("abort", cancel, { once: true });
    if (signal.aborted) cancel();
    try {
      if (!state.pageChoice) {
        const deadline = setTimeout(cancel, 300_000);
        const choice = Promise.resolve().then(() => wait.signal.aborted ? "unanswered" : this.requestPageSpace!.confirm(wait.signal, state.document.key));
        const answer = waitForPageChoice(choice, wait.signal).then(result => {
          if (result !== "unanswered") checkCurrent();
          const answer = { requestId: state.id, key, pages, outcome: result };
          if (signal.aborted) return unanswered;
          for (const { pageId } of pages) {
            if (!state.pageAnswers.has(pageId) && state.pageAnswers.size >= PluginRequestLimits.objects) {
              state.pageAnswers.delete(state.pageAnswers.keys().next().value!);
            }
            state.pageAnswers.set(pageId, answer);
          }
          return answer;
        }).finally(() => {
          clearTimeout(deadline);
          state.pageChoice = undefined;
        });
        state.pageChoice = { key, answer };
      }
      const answer = await waitForPageChoice(state.pageChoice.answer, wait.signal);
      if (answer === "unanswered") return unanswered;
      if (answer.outcome !== "unanswered") checkCurrent();
      return answer;
    } finally {
      signal.removeEventListener("abort", cancel);
      finishWait?.();
    }
  }

  /** Capture host invocation data synchronously, even when preparing a context takes time. */
  protected captureCommandContext(): (pluginId: string, token: symbol, input?: PluginCommandInput) =>
    PluginCommandContext | Promise<PluginCommandContext> {
    return (pluginId, token, input) => this.createCommandContext(pluginId, token, input);
  }

  createCommandContext(pluginId: string, invocationToken?: symbol, input?: PluginCommandInput,
    selectionWarnings?: string[]): PluginCommandContext {
    const plugin = this.requireRegisteredPlugin(pluginId);
    const requestTools = supportsPluginRequestTools(plugin.manifest.apiVersion);
    const contextInvocation = invocationToken && this.#activeCommandInvocations.get(invocationToken);
    const boundDocument = () => this.boundRequestDocument(pluginId, invocationToken, contextInvocation || undefined);
    const shared = contextInvocation && contextInvocation.sharedAssistant;
    const requestTool = contextInvocation && contextInvocation.tool && (contextInvocation.requestId || shared);
    const withCapabilitySlot = <T>(run: () => Promise<T>): Promise<T> =>
      requestTool ? this.runRequestToolCapability(pluginId, run) : run();
    const noteRefusal = <T>(write: Promise<T>): Promise<T> =>
      write.then(result => { this.noteWriteOutcome(invocationToken); return result; },
        error => { this.noteWriteOutcome(invocationToken, error); throw error; });
    const has = (permission: PluginPermission) => this.hasPermission(pluginId, permission) &&
      !(contextInvocation && contextInvocation.readOnly && (permission === "document.write" || permission === "document.proposePatch"));
    const requestMethods = <N extends PluginRequestNamespace>(namespace: N) =>
      bindPluginRequestCapabilities(namespace, has, async (method, value) => {
        try {
          const label = `${namespace}.${method}`;
          const run = async () => {
            const capability = getPluginRequestCapability(namespace, method)!;
            const parsed = capability.request.safeParse(value);
            if (!parsed.success) return pluginRequestFailure(requestValidationCode(parsed.error), `Invalid ${label} arguments.`);
            const allowed = () => pluginRequestPermissions(namespace, method, parsed.data).every(has);
            if (!allowed()) {
              return pluginRequestFailure("permission", `Permission denied for ${label}.`);
            }
            const result = await this.dispatchRequest(pluginId, invocationToken, label, parsed.data);
            if (isRequestDepictionMethod(label)) {
              if (!contextInvocation || contextInvocation.writeStop.signal.aborted) {
                return pluginRequestFailure("cancelled", "The capability invocation ended.");
              }
              if (!allowed()) return pluginRequestFailure("permission", `Permission denied for ${label}.`);
            }
            const output = capability.result.safeParse(result);
            if (!output.success) return pluginRequestFailure("limit", `The ${label} result exceeds the request limits.`);
            return output.data;
          };
          return await (isRequestDepictionMethod(label) ? this.runRequestToolCapability(pluginId, run) : withCapabilitySlot(run));
        } catch (error) {
          // Refusal fields only for a plugin whose SDK's strict request error schema accepts them;
          // an older one would reject the whole failure and lose its message.
          const refusal = error instanceof RequestWriteError && error.refusal &&
            supportsPluginRefusalFields(this.plugins.get(pluginId)?.manifest.apiVersion ?? "") ? error.refusal : undefined;
          return pluginRequestFailure(error instanceof RequestWriteError ? error.code : "failed",
            ((error as Error).message || "The request failed.").slice(0, 1_000), refusal);
        }
      });
    const assistantCall = <K extends keyof PluginAssistantAPI>(method: K, args: Parameters<PluginAssistantAPI[K]>): ReturnType<PluginAssistantAPI[K]> => {
      for (const permission of AssistantCapabilityPermissions) this.requirePermission(pluginId, permission);
      if (!this.assistant) throw new PluginHostError("This host provides no assistant tools.");
      if (contextInvocation?.requestId || shared) throw new PluginHostError("A bound tool invocation cannot control a legacy assistant request.");
      const send = method === "beginRequest" ? contextInvocation?.assistantSend : undefined;
      if (method === "beginRequest" && this.requests.size) {
        const key = send ? send.document.key : this.captureRequestDocument?.()?.key;
        if ([...this.requests.values()].some(state => state.document.key === key)) {
          throw new RequestWriteError("busy", "A plugin request is already running in this tab.");
        }
      }
      const fn = this.assistant[method] as unknown as (plugin: { id: string; name: string }, ...args: Parameters<PluginAssistantAPI[K]>) => ReturnType<PluginAssistantAPI[K]>;
      // Legacy requests can outlive the command that started them. An explicit host Stop still
      // cancels a legacy request created by that command.
      const requestOwner = method === "beginRequest" && contextInvocation
        ? requestTools ? contextInvocation.writeStop.signal : contextInvocation.cancelSignal
        : undefined;
      // A legacy request's tool writes are based on this command's first read too (`readBase`).
      const live = method === "beginRequest" && contextInvocation ? contextInvocation : undefined;
      return fn.call(this.assistant, { id: pluginId, name: plugin.manifest.name, ...(requestOwner && { requestOwner }),
        ...(send && { send }), ...(live && { readBase: () => live.readBase }) }, ...args);
    };
    const assistant: PluginAssistantAPI | undefined = AssistantCapabilityPermissions.every(p => this.hasPermission(pluginId, p)) ? {
      listTools: async () => assistantCall("listTools", []),
      callTool: async r => assistantCall("callTool", [r]),
      beginRequest: async r => assistantCall("beginRequest", [r]),
      endRequest: async r => assistantCall("endRequest", [r]),
      createToolSession: async r => assistantCall("createToolSession", [r]),
      closeToolSession: async r => assistantCall("closeToolSession", [r])
    } : undefined;
    const storage = this.hasPermission(pluginId, "plugin.storage") ? this.getStorage(pluginId) : undefined;
    const selection: PluginSelectionAPI | undefined = this.hasPermission(pluginId, "selection.read")
      ? {
          getSelection: () => withCapabilitySlot(async () => {
            this.requirePermission(pluginId, "selection.read");
            const binding = boundDocument();
            this.noteDocumentRead(pluginId, invocationToken);
            const pinned = binding?.read();
            const snapshot = (binding ? pinned && ((shared && shared.selection.read?.(pinned,
              currentSelectionPages(pinned, shared.selection.pins), selectionWarnings)) ?? this.getRequestSelection?.(pinned,
              requestTool ? createRequestSnapshotBudget() : undefined, selectionWarnings) ??
              { objectIds: pinned.selection.objectIds, molecules: [] }) :
              contextInvocation && contextInvocation.selectionAtStart ? await this.readCapturedSelection(contextInvocation, selectionWarnings) :
                await this.getSelectionSnapshot?.(selectionWarnings)) ??
              { objectIds: [], molecules: [] };
            if (requestTool) assertRequestSnapshotSize(snapshot);
            // Hand plugins an independent, immutable copy — never a live document reference, and
            // never an object a later caller could observe being mutated.
            return freezeSelectionSnapshot(snapshot);
          })
        }
      : undefined;
    const requireOwnOverlay = (overlayId: string) => {
      this.requirePermission(pluginId, "ui.canvas");
      const overlay = this.requireRegisteredPlugin(pluginId).manifest.contributes.canvasOverlays?.find(item => item.id === overlayId);
      if (!overlay) throw new PluginHostError(`Plugin "${pluginId}" does not own overlay "${overlayId}".`);
      return overlay;
    };
    const requireOwnReportCommands = (report: PluginPanelReport) => {
      const current = this.requireRegisteredPlugin(pluginId);
      const requireOwnCommand = (commandId: string) => {
        if (!current.manifest.contributes.commands.some(command => command.id === commandId)
            || this.commands.get(commandId)?.pluginId !== pluginId) {
          throw new PluginHostError(`Panel controls must use this plugin's own commands: "${commandId}" is not owned by "${pluginId}".`);
        }
      };
      for (const section of report.sections) {
        if (section.kind === "prompt") {
          requireOwnCommand(section.commandId);
          if (section.select?.commandId) requireOwnCommand(section.select.commandId);
        } else if (section.kind === "actions") section.buttons.forEach(button => requireOwnCommand(button.commandId));
      }
    };
    const overlays: PluginOverlaysAPI | undefined = this.hasPermission(pluginId, "ui.canvas")
      ? {
          setStatus: async request => {
            contextInvocation?.cancelSignal?.throwIfAborted();
            this.requirePermission(pluginId, "ui.canvas");
            const parsed = PluginOverlayStatusRequestSchema.parse(request);
            const currentPlugin = this.requireRegisteredPlugin(pluginId);
            if (!currentPlugin.manifest.contributes.canvasOverlays?.some(overlay => overlay.id === parsed.overlayId)) {
              throw new PluginHostError(`Plugin "${pluginId}" does not own overlay "${parsed.overlayId}".`);
            }
            if (!this.overlays) throw new PluginHostError("This host provides no canvas overlays.");
            await this.overlays.setStatus(pluginId, parsed.overlayId, parsed.text);
          },
          setTranscript: async request => {
            contextInvocation?.cancelSignal?.throwIfAborted();
            this.requirePermission(pluginId, "ui.canvas");
            const parsed = PluginOverlayTranscriptRequestSchema.parse(request);
            const currentPlugin = this.requireRegisteredPlugin(pluginId);
            if (!currentPlugin.manifest.contributes.canvasOverlays?.some(overlay => overlay.id === parsed.overlayId)) {
              throw new PluginHostError(`Plugin "${pluginId}" does not own overlay "${parsed.overlayId}".`);
            }
            if (!this.overlays?.setTranscript) throw new PluginHostError("This host provides no canvas transcripts.");
            await this.overlays.setTranscript(pluginId, parsed.overlayId, parsed.entries);
          },
          setContent: async request => {
            contextInvocation?.cancelSignal?.throwIfAborted();
            this.requirePermission(pluginId, "ui.canvas");
            // Snapshot the request directly: action payloads have a separate 4,000-character
            // contract. Leave room for 64 KiB of sections, the prompt and ownership metadata;
            // the overlay schema supplies its own specific content-size refusal afterwards.
            const snapshot = snapshotPanelReport(request, { serializedBytes: 2 * 1024 * 1024 });
            if (!snapshot.ok) throw new PluginHostError(snapshot.issue.message);
            const parsed = PluginOverlayContentRequestSchema.parse(snapshot.data);
            const overlay = requireOwnOverlay(parsed.overlayId);
            // Content control ids must also be distinct from the permanent composer/select.
            const report = PluginPanelReportSchema.parse({ title: overlay.title, sections: [overlay.prompt, ...parsed.sections] });
            if (parsed.prompt?.restoreDraft !== undefined && parsed.prompt.restoreDraft.length > overlay.prompt.maxLength) {
              throw new PluginHostError(`Restored draft exceeds the overlay prompt's ${overlay.prompt.maxLength} character limit.`);
            }
            requireOwnReportCommands(report);
            if (!this.overlays?.setContent) throw new PluginHostError("This host provides no canvas content.");
            await this.overlays.setContent(pluginId, parsed.overlayId, parsed.sections, parsed.prompt);
          },
          open: async request => {
            this.requirePermission(pluginId, "ui.canvas");
            const parsed = PluginOverlayOpenRequestSchema.parse(request);
            requireOwnOverlay(parsed.overlayId);
            if (!invocationToken || this.#activeCommandInvocations.get(invocationToken)?.pluginId !== pluginId) {
              throw new PluginHostError("Opening an overlay requires the plugin's own command to be running.");
            }
            if (!this.overlays?.open) throw new PluginHostError("This host cannot open canvas overlays.");
            await this.overlays.open(pluginId, parsed.overlayId, parsed.focus === true);
          }
        }
      : undefined;
    const panels: PluginPanelAPI | undefined =
      this.hasPermission(pluginId, "ui.panel") && this.showPanelReport
        ? {
            showReport: async (panelId, report) => {
              this.requirePermission(pluginId, "ui.panel");
              const declared = plugin.manifest.contributes.panels.some((panel) => panel.id === panelId);
              if (!declared) {
                throw new PluginHostError(`Plugin "${pluginId}" does not declare panel "${panelId}".`);
              }
              // Every call, including an open panel's updates, forwards only the detached snapshot.
              const parsedReport = PluginPanelReportSchema.parse(report);
              requireOwnReportCommands(parsedReport);
              await this.showPanelReport?.(pluginId, panelId, parsedReport);
            }
          }
        : undefined;
    // Presence tracks the permission alone, as `chemistry` below explains: the worker stub is built
    // from manifest permissions and cannot know whether this host wired a prompt UI, so gating on
    // `this.promptText` too made the two paths disagree. A host without one rejects the call instead.
    const dialogs: PluginDialogsAPI | undefined = this.hasPermission(pluginId, "ui.panel")
      ? {
          promptText: async (request: PluginPromptTextRequest) =>
            this.promptTextForPlugin(pluginId, invocationToken, request)
        }
      : undefined;
    const images: PluginImagesAPI | undefined = this.hasPermission(pluginId, "image.read")
      ? {
          requestImage: async (request: PluginImageRequest) =>
            this.requestImageForPlugin(pluginId, invocationToken, request)
        }
      : undefined;
    const recognition: PluginRecognitionAPI | undefined =
      this.hasPermission(pluginId, "image.read") &&
      this.hasPermission(pluginId, "ml.inference") &&
      this.hasPermission(pluginId, "model.load") &&
      this.hasPermission(pluginId, "native.execute")
        ? {
            recognizeStructure: async (image: PluginProvidedImage) =>
              this.recognizeStructureForPlugin(pluginId, invocationToken, image)
          }
        : undefined;
    const tools: PluginToolsAPI | undefined = this.hasPermission(pluginId, "assistant.run") && this.hasPermission(pluginId, "native.execute")
      ? {
          status: (request) => this.externalToolStatusForPlugin(pluginId, request),
          install: (request) => this.externalToolInstallForPlugin(pluginId, invocationToken, request),
          signIn: (request) => this.externalToolSignInForPlugin(pluginId, request),
          run: (request) => this.externalToolRunForPlugin(pluginId, request, contextInvocation?.cancelSignal),
          poll: (request) => this.externalToolPollForPlugin(pluginId, request),
          cancel: (request) => this.externalToolCancelForPlugin(pluginId, request),
          clearConversation: (request) => this.externalToolClearConversationForPlugin(pluginId, request)
        }
      : undefined;
    const apps: PluginAppsAPI | undefined = contextInvocation && contextInvocation.pluginId === pluginId &&
        (!contextInvocation.tool || contextInvocation.assistantHandoff) && PluginAppHandoffPermissions.every(has)
      ? {
          chooseApp: request => this.callAppHandoff(pluginId, contextInvocation, "chooseApp", request),
          status: request => this.callAppHandoff(pluginId, contextInvocation, "status", request),
          sendFile: request => this.callAppHandoff(pluginId, contextInvocation, "sendFile", request),
          runCompanion: ((request: PluginHandoffCompanionBuildRequest) =>
            this.callAppHandoff(pluginId, contextInvocation, "runCompanion", request)) as PluginAppsAPI["runCompanion"],
          openCompanionOutput: request => this.callAppHandoff(pluginId, contextInvocation, "openCompanionOutput", request)
        }
      : undefined;
    const analysis: PluginAnalysisAPI | undefined = this.hasPermission(pluginId, "analysis.write")
      ? {
          write: async (input) => {
            this.requirePermission(pluginId, "analysis.write");
            return this.analysisStore.write(pluginId, input);
          },
          // Read policy (ADR-0005): a plugin reads only its own records. Force the plugin scope onto
          // every query so it cannot read another plugin's derived data.
          list: async (query) => this.analysisStore.list({ ...query, pluginId }),
          getLatest: async (query) => this.analysisStore.getLatest({ ...query, pluginId })
        }
      : undefined;

    const selectedHandoffDocument = async (objectId: string, method: string) => {
      this.requirePermission(pluginId, "chemistry.compute");
      this.requirePermission(pluginId, "selection.read");
      const checkInvocation = () => {
        if (!invocationToken || this.#activeCommandInvocations.get(invocationToken)?.pluginId !== pluginId) {
          throw new PluginHostError(`Plugin "${pluginId}" may call chemistry.${method} only while one of its own commands is executing.`);
        }
      };
      checkInvocation();
      const binding = boundDocument();
      const requireActiveDocument = () => {
        if (!binding && this.getActiveDocumentKey?.() !== (contextInvocation || undefined)?.documentKey) {
          throw new PluginHostError(`chemistry.${method} refused because the active document changed during the command.`);
        }
      };
      // Check the key before the read too, so a document read while another tab is active never reaches the planner.
      requireActiveDocument();
      this.noteDocumentRead(pluginId, invocationToken);
      const document = binding ? binding.read() : await this.getActiveDocument?.();
      checkInvocation();
      requireActiveDocument();
      const start = (shared && shared.selection.pins) || (!binding && contextInvocation && contextInvocation.startingSelectionPins);
      const pageId = start && document ? currentSelectionPages(document, start).get(objectId) : undefined;
      if (!document || !(start ? pageId : document.selection.objectIds.includes(objectId))) {
        throw new PluginHostError(`chemistry.${method} requires a selected molecule; "${objectId}" is not selected.`);
      }
      return pageId ? { ...document, selection: { pageId, objectIds: [objectId] } } : document;
    };
    // Presence tracks the PERMISSION alone; whether the host can actually serve the call is carried in
    // the answer. That split is deliberate: across the worker bridge the plugin's stub is built from
    // its manifest permissions, with no way to know what the host wired up, so gating presence on the
    // engine too would make the in-process and worker paths disagree for the same plugin on the same
    // host — one seeing no capability, the other a rejected call. One code path, one shape of answer.
    const chemistry: PluginChemistryAPI | undefined = this.hasPermission(pluginId, "chemistry.compute")
      ? {
          ...(requestTools ? requestMethods("chemistry") : {}),
          properties: async request => {
            this.requirePermission(pluginId, "chemistry.compute");
            const parsed = PluginChemistryPropertiesRequestSchema.safeParse(request);
            if (!parsed.success) return { available: false, reason: chemistryPropertiesInputError(request, parsed.error) };
            if (!this.computeProperties) return { available: false, reason: "This host provides no RDKit properties engine." };
            return PluginChemistryPropertiesResultSchema.parse(await this.computeProperties(parsed.data));
          },
          embed3d: request => this.runChemistry3d(pluginId, invocationToken, "embed3d", () => {
            const result = PluginEmbed3DRequestSchema.safeParse(request);
            if (!result.success) throw new PluginHostError(chemistryInputError(request, result.error.issues[0]));
            const parsed = result.data;
            if (!this.chemistry3d.embed3d) throw new PluginHostError("This host provides no 3D embedding engine.");
            return { timeoutMs: chemistry3dTimeoutMs("embed3d", parsed.components.length),
              run: signal => this.chemistry3d.embed3d!(parsed, signal) };
          }),
          minimize3d: request => this.runChemistry3d(pluginId, invocationToken, "minimize3d", () => {
            const result = PluginMinimize3DRequestSchema.safeParse(request);
            if (!result.success) throw new PluginHostError(chemistryInputError(request, result.error.issues[0]));
            const parsed = result.data;
            if (!this.chemistry3d.minimize3d) throw new PluginHostError("This host provides no 3D minimization engine.");
            return { timeoutMs: chemistry3dTimeoutMs("minimize3d"), run: signal => this.chemistry3d.minimize3d!(parsed, signal) };
          }),
          flatten3d: request => this.runChemistry3d(pluginId, invocationToken, "flatten3d", () => {
            const result = PluginFlatten3DRequestSchema.safeParse(request);
            if (!result.success) throw new PluginHostError(chemistryInputError(request, result.error.issues[0]));
            const parsed = result.data;
            if (!this.chemistry3d.flatten3d) throw new PluginHostError("This host provides no 3D flattening engine.");
            return { timeoutMs: chemistry3dTimeoutMs("flatten3d"), run: signal => this.chemistry3d.flatten3d!(parsed, signal) };
          }),
          ...(has("selection.read") ? {
            handoffGraph: async (request: PluginHandoffGraphRequest) => {
              const parsed = PluginHandoffGraphRequestSchema.parse(request);
              const document = await selectedHandoffDocument(parsed.objectId, "handoffGraph");
              const provider = this.handoffChemistry.handoffGraph;
              if (!provider) throw new PluginHostError("This host provides no selected-molecule handoff graph engine.");
              return this.runChemistry3d(pluginId, invocationToken, "handoffGraph", () => ({
                timeoutMs: chemistry3dTimeoutMs("handoffGraph"), run: signal => provider(parsed, document, signal)
              }));
            },
            suggestConnectionPoints: (request: PluginSuggestConnectionPointsRequest) => withCapabilitySlot(async () => {
              const parsed = PluginSuggestConnectionPointsRequestSchema.parse(request);
              const document = await selectedHandoffDocument(parsed.objectId, "suggestConnectionPoints");
              const provider = this.handoffChemistry.suggestConnectionPoints;
              if (!provider) throw new PluginHostError("This host provides no connection-point placement planner.");
              return PluginSuggestConnectionPointsResultSchema.parse(provider(parsed, document));
            })
          } : {}),
          isotopeEnvelope: async (request) => {
            this.requirePermission(pluginId, "chemistry.compute");
            const parsed = PluginIsotopeEnvelopeRequestSchema.parse(request);
            if (!this.computeIsotopeEnvelope) {
              return { available: false, reason: "This host provides no isotope engine." };
            }
            return await this.computeIsotopeEnvelope(parsed);
          },
          // `native.execute` ON TOP OF `chemistry.compute`, and this is the one method that needs it.
          //
          // Name-to-structure is not computed in-process: the desktop's implementation invokes a Tauri
          // command that runs `Command::new(java).arg("-jar")` on the bundled OPSIN runtime. §7 lists
          // `native.execute` among the Dangerous permissions and `chemistry.compute` among the
          // ordinary ones, so gating a subprocess spawn on the ordinary one handed every plugin
          // holding it — including the bundled mass-fragment demo — the ability to start an OS
          // process, which §16 forbids ("Run native code unless granted"). It was unreachable only
          // because the worker allow-list had not been updated; completing that list is what made this
          // live, so the two land together.
          //
          // Presence tracks the permissions the method actually needs, which keeps the uniform rule
          // above intact rather than breaking it: a plugin sees the method exactly when it has
          // declared what the method costs. `workerRuntime` applies the identical condition, so the
          // in-process and worker paths still agree about what this host offers.
          //
          // The spawn itself stays narrow — fixed argv, the name over stdin, control characters
          // rejected, a 2,000-character cap and a 30-second kill — so this is a declaration
          // requirement, not a sandbox escape being papered over.
          ...(this.hasPermission(pluginId, "native.execute")
            ? {
                nameToStructure: async (request: PluginNameToStructureRequest) => {
                  this.requirePermission(pluginId, "chemistry.compute");
                  this.requirePermission(pluginId, "native.execute");
                  const parsed = PluginNameToStructureRequestSchema.parse(request);
                  if (!this.convertNameToStructure) {
                    return { available: false, reason: "This host provides no name-to-structure engine." };
                  }
                  return await this.convertNameToStructure(parsed);
                }
              }
            : {}),
          // `document.read` as well, and for the same reason `nameToStructure` needs `native.execute`:
          // the answer carries information the plugin has not been granted otherwise. The object this
          // returns is laid out against the ACTIVE DOCUMENT — its id encodes the document's object
          // count (`nextObjectId` is `existingIds.size + 1`) and its coordinates encode the page
          // dimensions (the insert point is the page centre). The desktop bound this to its ungated
          // document getter rather than the `document.read`-checked reader, so a plugin holding only
          // `chemistry.compute` could read both, past the gate that exists to stop it.
          ...(this.hasPermission(pluginId, "document.read")
            ? {
                structureFromSmiles: async (request: PluginStructureFromSmilesRequest) => {
                  this.requirePermission(pluginId, "chemistry.compute");
                  this.requirePermission(pluginId, "document.read");
                  const parsed = PluginStructureFromSmilesRequestSchema.parse(request);
                  if (!this.buildStructureFromSmiles) {
                    return { available: false, reason: "This host provides no 2D layout engine." };
                  }
                  const binding = boundDocument();
                  // The structure is laid out against the document (its id, its page): a read.
                  if (!binding) {
                    this.noteDocumentRead(pluginId, invocationToken);
                    return await this.buildStructureFromSmiles(parsed);
                  }
                  return await this.buildStructureFromSmiles(parsed, () => {
                    const current = boundDocument();
                    this.noteDocumentRead(pluginId, invocationToken);
                    return current?.read();
                  });
                }
              }
            : {})
        }
      : undefined;

    return {
      ...(input === undefined ? {} : { input }),
      ...(this.identity && { host: this.identity }),
      plugin: {
        id: plugin.manifest.id,
        name: plugin.manifest.name,
        version: plugin.manifest.version,
        permissions: plugin.manifest.permissions
      },
      ...(chemistry ? { chemistry } : {}),
      documents: {
        ...(requestTools ? requestMethods("documents") : {}),
        getActiveDocument: () => withCapabilitySlot(async () => {
          this.requirePermission(pluginId, "document.read");
          const binding = boundDocument();
          // The first read is the base of this command's (or its request's) writes.
          this.noteDocumentRead(pluginId, invocationToken);
          const document = binding ? binding.read() : await this.getActiveDocument?.();
          if (requestTool) assertRequestSnapshotSize(document);
          // Same boundary as the selection API above: an independent, immutable copy. In-process
          // plugins share the host's heap, so returning the provider's value handed them the live
          // document — edits would land without ever passing through propose/review.
          return document === undefined ? undefined : deepFreeze(structuredClone(document));
        }),
        proposePatch: async (proposal) => {
          if (!has("document.proposePatch") || boundDocument()) {
            this.requirePermission(pluginId, "document.proposePatch");
            throw new PluginHostError("A bound request cannot queue a document proposal.");
          }
          const { snapshot, hostHeld } = this.enqueueProposal(pluginId, proposal, invocationToken);
          // The substituted patch is the document-derived insertion this plugin was not allowed to
          // read; its receipt must not hand it back.
          return hostHeld ? proposalReceipt(snapshot) : snapshot;
        },
        ...(has("document.write")
          ? {
              applyPatch: async (patch: ProposedDocumentPatch) =>
                noteRefusal(withCapabilitySlot(() => this.applyPatchForPlugin(pluginId, invocationToken, patch))),
              ...(supportsPluginTableInsertion(plugin.manifest.apiVersion)
                ? { insertTable: async (spec: PluginTableSpec) =>
                    noteRefusal(withCapabilitySlot(() => this.insertTableForPlugin(pluginId, invocationToken, spec))) }
                : {}),
              ...(this.buildConnectionPointsPatch && this.applyDocumentPatch &&
                  contextInvocation && !contextInvocation.tool && !contextInvocation.requestId
                ? { addConnectionPoints: (request: PluginAddConnectionPointsRequest) =>
                    noteRefusal(this.addConnectionPointsForPlugin(pluginId, invocationToken, request)) }
                : {})
            }
          : {})
      },
      storage,
      selection,
      panels,
      overlays,
      dialogs,
      images,
      recognition,
      tools,
      ...(apps ? { apps } : {}),
      assistant,
      analysis,
      ...(requestTools && has("document.read") ? {
        depiction: requestMethods("depiction") as PluginCommandContext["depiction"],
        ...(has("selection.read") ? {
          requests: requestMethods("requests") as PluginCommandContext["requests"],
          toolSessions: requestMethods("toolSessions") as PluginCommandContext["toolSessions"]
        } : {})
      } : {}),
      hasPermission: has,
      requirePermission: (permission) => {
        this.requirePermission(pluginId, permission);
        if (!has(permission)) throw new PluginPermissionError(`Permission denied for "${permission}".`);
      }
    };
  }

  /** Trusted desktop read access: unscoped analysis records for rendering (ADR-0005). Plugins get
   *  the plugin-scoped view through `context.analysis`; this bypasses that scope for the app itself. */
  listAnalysis(query?: PluginAnalysisQuery): readonly PluginAnalysisRecord[] {
    return this.analysisStore.list(query);
  }

  getLatestAnalysis(query?: PluginAnalysisQuery): PluginAnalysisRecord | undefined {
    return this.analysisStore.getLatest(query);
  }

  proposePatch(pluginId: string, proposal: ProposedDocumentPatch): QueuedProposedPatch {
    return this.enqueueProposal(pluginId, proposal, undefined).snapshot;
  }

  private enqueueProposal(
    pluginId: string,
    proposal: ProposedDocumentPatch,
    invocationToken: symbol | undefined
  ): { snapshot: QueuedProposedPatch; hostHeld: boolean } {
    this.requirePermission(pluginId, "document.proposePatch");
    const pluginProposal = ProposedDocumentPatchSchema.parse(proposal);
    let parsedProposal = pluginProposal;
    const hostHeld = isHostHeldRecognitionPatch(parsedProposal.patch);
    const heldRef = hostHeld ? (parsedProposal.patch as unknown as { ref?: unknown }).ref : undefined;
    const activeInvocation = invocationToken ? this.#activeCommandInvocations.get(invocationToken) : undefined;
    const invocation = activeInvocation?.pluginId === pluginId ? activeInvocation : undefined;
    let hostRecognition: HostRecognitionRecord | undefined;
    if (hostHeld) {
      const ref = heldRef;
      const held = invocationToken ? this.heldRecognitionPatches.get(invocationToken) : undefined;
      const heldPatch = typeof ref === "string" ? held?.get(ref) : undefined;
      if (!invocation || !heldPatch) {
        throw new PluginHostError(
          `Plugin "${pluginId}" may propose a recognized structure only once, during the command invocation that recognized it.`
        );
      }
      // Single use: a second proposal of the same insertion would collide on its object id.
      held!.delete(ref as string);
      parsedProposal = { ...parsedProposal, patch: heldPatch.patch };
      hostRecognition = invocation.recognizedImages.find((entry) => entry.ref === ref)?.record;
    } else if (invocation) {
      hostRecognition = matchHostRecognition(invocation.recognizedImages, parsedProposal);
    }
    if (!hostRecognition && parsedProposal.recognition !== undefined) {
      // Only the host describes a recognition for review. A block with no recognition behind it is a
      // plugin vouching for a structure — tier, source image and all — that the host never saw.
      throw new PluginHostError(
        `Plugin "${pluginId}" attached a recognition review block to a proposal that no structure recognition in this command invocation produced; only the host may describe a recognition for review, so the proposal was refused.`
      );
    }
    if (hostRecognition) {
      parsedProposal = withHostRecognitionReview(parsedProposal, hostRecognition);
    }
    const timestamp = this.timestamp();
    const queued: QueuedProposedPatch = {
      id: `proposal_${this.nextProposalId++}`,
      pluginId,
      status: "pending",
      createdAt: timestamp,
      proposal: parsedProposal
    };

    // Snapshot BEFORE enqueueing: if a proposal cannot be cloned/frozen at all, it must never reach
    // the queue, or the tray's next render throws on an entry the user has no way to dismiss.
    const snapshot = snapshotProposal(queued);
    const orphaned = this.captureProposalOrphans(parsedProposal);
    if (orphaned) this.proposalOrphans.set(queued.id, orphaned);
    const screenSource = this.screenCaptureSourceFor(invocationToken, pluginProposal, heldRef);
    if (screenSource) this.recognitionSources.set(queued.id, screenSource);
    this.proposedPatches.set(queued.id, queued);
    this.onProposedPatchesChanged?.();
    return { snapshot, hostHeld };
  }

  private captureProposalOrphans(proposal: NormalizedProposedDocumentPatch): OrphanedRepeatUnit[] | undefined {
    try {
      if (!writePatchOps(proposal.patch).some(op => op.op === "removeObject" || op.op === "removeAnnotation" ||
        (op.op === "updateObject" && "atoms" in op.changes))) return undefined;
      const document = this.getProposalDocument ? this.getProposalDocument() : this.getActiveDocument?.();
      if (!document) return [];
      if ("then" in document) {
        // Enqueue is synchronous. A host with an async active document can provide getProposalDocument.
        void document.catch(() => undefined);
        return [];
      }
      const orphaned: OrphanedRepeatUnit[] = [];
      const { patch } = rebasePluginPatch(document, proposal, true);
      applyPatch(document, patch, { allowOrphanedRepeatUnitRemoval: unit => {
        orphaned.push(unit);
        return false;
      } });
      return orphaned;
    } catch {
      // Acceptance still reports patch failures and can be retried after the user edits the drawing.
      return [];
    }
  }

  /** Host-only entry point; plugins receive a closure bound to their own invocation. */
  async insertTableForPlugin(pluginId: string, invocationToken: symbol | undefined, spec: PluginTableSpec): Promise<AppliedPatchReceipt> {
    this.requirePermission(pluginId, "document.write");
    const invocation = invocationToken ? this.#activeCommandInvocations.get(invocationToken) : undefined;
    if (!invocation || invocation.pluginId !== pluginId) {
      throw new PluginHostError(
        `Plugin "${pluginId}" may call documents.insertTable only while one of its own commands is executing.`
      );
    }
    this.admitDocumentWrite(this.writeSource(pluginId, !!invocation.sharedAssistant));
    if (!this.buildTablePatch) throw new PluginHostError(`This host provides no table builder for plugin "${pluginId}".`);
    const state = invocation.requestId ? this.ownedRequest(pluginId, invocationToken, invocation.requestId) : undefined;
    const binding = this.boundRequestDocument(pluginId, invocationToken);
    const document = binding ? binding.read() : await this.getActiveDocument?.();
    if (!document) throw new PluginHostError("No document is available for table insertion.");
    if (!state && invocation.requestId) throw new RequestWriteError("cancelled", "The command began a request during table placement.");
    const anchors = state ? [...state.selection, ...state.inserted.values()].filter(ref =>
      document.pages.find(page => page.id === ref.pageId)?.objects.some(object => object.id === ref.objectId)
    ) : [];
    // Anchor beside the selected objects by page and id: a selected id never resolves to a same-id
    // object on another page (legacy scope is bound to the Send-time selection page).
    const sharedScope = invocation.sharedAssistant?.writeScope();
    const selection = state ? anchors.map(ref => ({ pageId: ref.pageId, objectId: ref.objectId }))
      : scopedObjectRefs(document, sharedScope ? new Set(sharedScope.objectIds) : invocation.writeScope, sharedScope?.pins ?? invocation.writeScopePages);
    const tableSpec = state || sharedScope ? boundWritePayload(spec) as PluginTableSpec : spec;
    const patch = this.buildTablePatch(tableSpec, document, selection, binding?.viewport?.(), !!binding);
    if (state) {
      const commit = await this.applyBoundPatch(pluginId, invocationToken, patch, undefined, tablePatch => {
        if (tablePatch.op !== "addObject") throw new RequestWriteError("invalid", "The table builder did not produce an insertion.");
        const page = document.pages.find(page => page.id === tablePatch.pageId);
        if (!page) throw new RequestWriteError("stale", "The table placement page is unavailable.");
        return state.revisions.tableAnchors(page, anchors.filter(ref => ref.pageId === page.id));
      });
      return { applied: true, objectIds: commit.touched.map(ref => ref.objectId) };
    }
    return this.applyPatchForPlugin(pluginId, invocationToken, patch, undefined, "Insert table");
  }

  private async addConnectionPointsForPlugin(pluginId: string, token: symbol | undefined,
    request: PluginAddConnectionPointsRequest): Promise<AppliedPatchReceipt> {
    this.requirePermission(pluginId, "document.write");
    const invocation = token && this.#activeCommandInvocations.get(token);
    const checkInvocation = () => {
      if (!token || !invocation || invocation.pluginId !== pluginId || invocation.tool || invocation.requestId ||
          invocation.readOnly || invocation.ordinaryStop?.signal.aborted || this.#activeCommandInvocations.get(token) !== invocation) {
        throw new PluginHostError("documents.addConnectionPoints requires an active command owned by the plugin.");
      }
      if (this.getActiveDocumentKey?.() !== invocation.documentKey) {
        throw new PluginHostError("The active document changed while marking connection points.");
      }
      return invocation;
    };
    const active = checkInvocation();
    this.admitDocumentWrite(this.writeSource(pluginId, false));
    const parsed = PluginAddConnectionPointsRequestSchema.parse(request);
    const { objectId, anchors } = parsed;
    const pin = active.startingSelectionPins?.get(objectId);
    if (!pin) throw new PluginHostError(`Molecule "${objectId}" was not selected when the command started.`);
    // Both pins were taken when the command started, so this compares the pages the molecule was selected on.
    if (active.explicitWriteScope && active.explicitWriteScope.get(objectId)?.pageId !== pin.pageId) {
      throw new PluginHostError(`Molecule "${objectId}" is outside the command's write scope.`);
    }
    const source = active.startingConnectionPointSources?.get(objectId);
    const document = await this.getActiveDocument?.();
    checkInvocation();
    if (!source || !document) throw new PluginHostError(`Molecule "${objectId}" was not editable when the command started.`);
    // The pin names the selected object itself, so it follows a genuine move to another page. Resolved to
    // nothing (deleted, or replaced by another object reusing the id), the write is refused: never fall
    // back to the page id plus the object id.
    const pinned = resolvePinnedObject(document, objectId, pin);
    if (!pinned) throw new PluginHostError(pinnedObjectMissingMessage(document, pin.pageId));
    const pageId = pinned.page.id;
    const target = requireUnchangedConnectionPointSource(document, pageId, source);
    const { patch, atomIds } = this.buildConnectionPointsPatch!(parsed, target.object, target.page);
    return this.applyPatchForPlugin(pluginId, token, patch, undefined, "Mark connection points",
      { pageId, source, atomIds, anchors });
  }

  private async readCapturedSelection(invocation: ActiveCommandInvocation, warnings?: string[]): Promise<PluginSelectionSnapshot | undefined> {
    const requireActiveDocument = () => {
      if (this.getActiveDocumentKey?.() !== invocation.documentKey) {
        throw new PluginHostError("The active document changed while reading the command's selection.");
      }
    };
    requireActiveDocument();
    const document = await this.getActiveDocument?.();
    requireActiveDocument();
    return document && invocation.startingSelectionPins &&
      invocation.selectionAtStart?.(document, currentSelectionPages(document, invocation.startingSelectionPins), warnings);
  }

  private async applyBoundPatch(pluginId: string, token: symbol | undefined, patch: ProposedDocumentPatch,
    input?: PluginRequestArguments<"documents", "applyRequestPatch">,
    getPreconditions?: (patch: PluginRequestPatch) => readonly PluginRequestPrecondition[]): Promise<RequestWriteCommit> {
    this.requirePermission(pluginId, "document.write");
    const invocation = token && this.#activeCommandInvocations.get(token);
    const state = invocation && invocation.requestId ? this.ownedRequest(pluginId, token, invocation.requestId) : undefined;
    if (!state || !invocation) throw new RequestWriteError("cancelled", "No bound request is running.");
    if (invocation.pluginId !== pluginId || invocation.readOnly || invocation.writeStop.signal.aborted) {
      throw new RequestWriteError("permission", "The invocation cannot write to this request.");
    }
    const source = this.writeSource(pluginId, false);
    this.admitDocumentWrite(source);
    // The patch was built from the request's first read of its document, or, when it read nothing, from the
    // document as the write is issued now: the history refuses the commit if the user changed one of its
    // targets after that (a drag committed between the plugin's read and this write, or while it waited).
    const base = state.readBase ?? state.document.writeBase?.();
    const proposed = ProposedDocumentPatchSchema.parse(boundWritePayload(patch));
    if (proposed.recognition !== undefined || isHostHeldRecognitionPatch(proposed.patch)) {
      throw new RequestWriteError("permission", "Recognized structures must be proposed for review.");
    }
    const bounded = PluginRequestPatchSchema.safeParse(proposed.patch);
    if (!bounded.success) throw new RequestWriteError(requestValidationCode(bounded.error), "Invalid request patch.");
    const preconditions = getPreconditions?.(bounded.data) ?? input?.preconditions;
    const reference = input?.pageSpace;
    const pageSpace = this.requestPageSpace;
    if (reference && !pageSpace) throw new RequestWriteError("unsupported", "This host does not provide page-space decisions.");
    const decision = reference && state.pageDecisions.get(reference.decisionId);
    if (reference && (!decision || decision.pageId !== reference.pageId)) {
      throw new RequestWriteError("stale", "The page-space decision does not belong to this request and page.");
    }
    const authorize = () => {
      if (invocation.recognized) throw new RequestWriteError("permission", "Recognized structures must be proposed for review.");
      for (const permission of ["document.read", "selection.read", "document.write", "chemistry.compute"] as const) {
        if (!this.hasPermission(pluginId, permission)) {
          this.closeRequest(state);
          throw new RequestWriteError("permission", `The request requires "${permission}".`);
        }
      }
      this.ownedRequest(pluginId, token, state.id);
      const current = state.document.read()!;
      if (decision) checkPageRevision(state, current, decision.pageId, decision.revision);
      invocation.execution?.checkWrite?.(current);
    };
    authorize();
    if (!this.openRequestHistory) throw new RequestWriteError("unsupported", "This host does not provide request history.");
    if (state.writing) throw new RequestWriteError("interrupted", "A request write is already in progress.");
    state.writing = true;
    try {
      let growthAnswer = decision?.answer;
      const binding: BoundRequestWrite = {
        document: state.document,
        history: state.history ??= this.openRequestHistory(state.document, state.label),
        ...(base ? { base } : {}),
        selection: [...state.selection, ...state.inserted.values()],
        selectionPins: requestPins(state),
        // A dispatched tool's writeStop follows both the request and that call's cancellation.
        signal: token === state.owner ? state.stop.signal : invocation.writeStop.signal,
        authorize,
        admit: () => this.admitDocumentWrite(source),
        enterGestureWait: () => invocation.execution?.enterWait?.("gesture"),
        pageSpace: pageSpace && {
          plan: (before, proposed) => pageSpace.plan(before, proposed, invocation.execution?.minimumPageSize?.()),
          confirm: async (fit, before) => {
            if (decision && decision.outcome !== "fits") return decision.outcome;
            const pages = fit.growth.map(growth => ({ ...growth,
              revision: state.revisions.page(before.pages.find(page => page.id === growth.pageId)!) }));
            // An explicit rectangle can answer a matching single-page write. An implicit
            // question covers its full transform, including the set of objects it would move.
            const rectangle = pages.length === 1 ? pageRectangleKey(pages[0]!) : undefined;
            const key = rectangle && (state.pageAnswers.get(pages[0]!.pageId)?.key === rectangle || state.pageChoice?.key === rectangle)
              ? rectangle : JSON.stringify(pages);
            growthAnswer = await this.confirmRequestPageSpace(state, invocation, key, pages, () => {
              authorize();
              const current = state.document.read()!;
              for (const { pageId, revision } of pages) checkPageRevision(state, current, pageId, revision);
            });
            if (growthAnswer.outcome === "unanswered") invocation.execution?.onPageSpaceUnanswered?.();
            return growthAnswer.outcome;
          },
          checkApproval: current => {
            if (!growthAnswer || !isLatestPageAnswer(state, growthAnswer)) {
              throw new RequestWriteError("stale", "The page enlargement decision was superseded.");
            }
            for (const { pageId, revision } of growthAnswer.pages) checkPageRevision(state, current, pageId, revision);
          },
          check: fit => {
            if (decision && fit.growth.some(growth => decision.outcome === "fits" || growth.pageId !== decision.pageId ||
                !containsBounds(decision.requiredBounds, growth.requiredBounds))) {
              throw new RequestWriteError("stale", "The write needs page space outside the decision's bounds.");
            }
          }
        },
        validate: commit => {
          if (new Set([...state.inserted.keys(), ...commit.insertions.map(ref => ref.objectId)]).size > PluginRequestLimits.objects ||
            new Set([...state.touched.keys(), ...commit.touched.map(ref => ref.objectId)]).size > PluginRequestLimits.objects ||
            [...commit.touched, ...commit.insertions].some(ref => ref.objectId.length > 256 || ref.pageId.length > 256)) {
            throw new RequestWriteError("limit", "The request exceeds the object receipt limit.");
          }
        },
        publish: commit => {
          for (const ref of commit.insertions) {
            state.inserted.set(ref.objectId, { pageId: ref.pageId, objectId: ref.objectId });
            // The committed object itself: a later object reusing the id is never this insertion.
            state.insertionPins.set(ref.objectId, { pageId: ref.pageId, identity: objectIdentity(ref.object) });
          }
          for (const ref of commit.touched) state.touched.set(ref.objectId, ref);
        }
      };
      return await commitRequestPatch(binding, { ...proposed, patch: bounded.data }, {
        revisions: state.revisions, preconditions, expected: input?.expectedStructures, useInsertionSource: !input
      });
    } finally {
      state.writing = false;
    }
  }

  private async applySharedAssistantPatch(invocation: ActiveCommandInvocation, patch: ProposedDocumentPatch): Promise<AppliedPatchReceipt> {
    const binding = invocation.sharedAssistant!;
    const signal = invocation.writeStop.signal;
    // The tool's first read of its document, or the document as the write is issued when it read nothing. The
    // assistant's history also counts the request's reads before this tool call (`RequestHistory.write`).
    const base = invocation.readBase ?? binding.document.writeBase?.();
    const authorize = () => {
      signal.throwIfAborted();
      binding.check();
      for (const permission of PluginRequestCapabilities.documents.applyRequestPatch.permissions) {
        this.requirePermission(invocation.pluginId, permission);
      }
      if (invocation.recognized) throw new RequestWriteError("permission", "Recognized structures must be proposed for review.");
    };
    authorize();
    const proposed = ProposedDocumentPatchSchema.parse(boundWritePayload(patch));
    if (proposed.recognition !== undefined || isHostHeldRecognitionPatch(proposed.patch)) {
      throw new RequestWriteError("permission", "Recognized structures must be proposed for review.");
    }
    const bounded = PluginRequestPatchSchema.safeParse(proposed.patch);
    if (!bounded.success) throw new RequestWriteError(requestValidationCode(bounded.error), "Invalid request patch.");
    const { objectIds, pins } = binding.writeScope();
    const document = binding.document.read();
    if (!document) throw new RequestWriteError("stale", "The request document was closed or replaced.");
    const selection = scopedObjectRefs(document, new Set(objectIds), pins);
    const commit = await binding.withWrite(() => commitRequestPatch({
      document: binding.document, history: binding.history, pageSpace: binding.pageSpace, ...(base ? { base } : {}),
      selection, selectionPins: pins, signal, authorize, publish: binding.publish,
      admit: () => this.admitDocumentWrite("Assistant")
    }, { ...proposed, patch: bounded.data }, { useInsertionSource: true }));
    return { applied: true, objectIds: commit.touched.map(ref => ref.objectId) };
  }

  async applyPatchForPlugin(
    pluginId: string,
    invocationToken: symbol | undefined,
    patch: ProposedDocumentPatch,
    /** Trusted embedding-host override, never exposed on the plugin context. */
    requestScope?: {
      objectIds: readonly string[];
      /** Read the same fixed document that `apply` writes, even after a tab switch. */
      getDocument: () => ChemDraftDocument | undefined | Promise<ChemDraftDocument | undefined>;
      apply: NonNullable<PluginHostOptions["applyDocumentPatch"]>;
      /** Legacy assistant requests: Send-time selection bound to its page. */
      scopePages?: PluginWriteScopePages;
    },
    /** Trusted host label, never taken from plugin input. */
    undoLabel?: string,
    connectionPointEdit?: PluginPatchApplicationRequest["connectionPointEdit"]
  ): Promise<AppliedPatchReceipt> {
    this.requirePermission(pluginId, "document.write");
    const invocation = invocationToken ? this.#activeCommandInvocations.get(invocationToken) :
      requestScope ? [...this.#activeCommandInvocations.values()].find(candidate => candidate.pluginId === pluginId && !candidate.requestId && !candidate.sharedAssistant) : undefined;
    // Every route below (direct, request-bound, both assistant routes) is admitted before it reads or
    // plans anything, but only once the caller is known to be one of the plugin's own commands: outside
    // one, the plugin is told so, not that a label is being typed.
    const source = this.writeSource(pluginId, !!requestScope || !!invocation?.sharedAssistant);
    const admit = () => this.admitDocumentWrite(source);
    if (invocation?.sharedAssistant && invocation.pluginId === pluginId && !requestScope && !connectionPointEdit) {
      admit();
      return this.applySharedAssistantPatch(invocation, patch);
    }
    if (invocation?.requestId && !requestScope && !connectionPointEdit) {
      // applyBoundPatch admits the write itself, after its own invocation checks.
      const commit = await this.applyBoundPatch(pluginId, invocationToken, patch);
      return { applied: true, objectIds: commit.touched.map(ref => ref.objectId) };
    }
    if (!invocation || invocation.pluginId !== pluginId || invocation.readOnly ||
        (connectionPointEdit && (invocation.tool || invocation.requestId))) {
      throw new PluginHostError(
        `Plugin "${pluginId}" may call documents.applyPatch only while one of its own commands is executing.`
      );
    }
    admit();
    // What the patch was built from: the command's first read of its document, or the document as the write
    // is issued now when it read nothing. A trusted caller's own write path (`requestScope`) keeps its own. A
    // legacy assistant request's own tool is also based on what its request read before the call
    // (`requestBase`): the model may have built the call's input from that read.
    const own = requestScope ? undefined : invocation.readBase ?? this.activeWriteBase(invocation);
    const base = own && earliestWriteBase(own.tabId, own, invocation.requestBase?.base);
    const parsedPatch = ProposedDocumentPatchSchema.parse(patch);
    /** A connection-point edit writes only its source molecule, under the pin taken when the command started. */
    const markedSource = connectionPointEdit && {
      objectIds: [connectionPointEdit.source.id],
      scopePages: new Map([...(invocation.startingSelectionPins ?? [])].filter(([id]) => id === connectionPointEdit.source.id))
    };
    const fixedScope = requestScope ?? markedSource;
    const scope = new Set(fixedScope?.objectIds ?? invocation.writeScope);
    /** Ids the patch inserts objects under, as the plugin wrote them. */
    const insertedIds = new Set<string>();
    const ops = writePatchOps(parsedPatch.patch);
    for (const op of ops) {
      if (!(DirectWritePatchOps as readonly string[]).includes(op.op)) {
        throw new PluginHostError(`Plugin "${pluginId}" passed an unsupported "${op.op}" patch to documents.applyPatch.`);
      }
      if (op.op === "addObject" || op.op === "addAnnotation") {
        // The desktop validates complete native objects. Validate the identity needed by this
        // scope check first, so malformed plugin input cannot throw while dereferencing it.
        const object = op.op === "addObject" ? op.object : op.annotation;
        if (!object || typeof object !== "object" || Array.isArray(object) ||
          typeof object.id !== "string" || !object.id.trim() ||
          typeof op.pageId !== "string" || !op.pageId.trim()) {
          throw new PluginHostError(`Invalid ${op.op} patch: provide a valid ${op.op === "addObject" ? "object" : "annotation"} and pageId.`);
        }
        scope.add(object.id);
        insertedIds.add(object.id);
      } else {
        const ids = op.op === "setObjectOrder" ? op.objectIds : "objectId" in op ? [op.objectId] : [];
        for (const id of ids) {
          if (!scope.has(id)) throw new PluginHostError(`${id} was not selected when the command started`);
        }
      }
    }
    // Recognition is proposal-only (AGENTS.md §7/§8). Registration already refuses a recognizer that
    // declares `document.write` (`assertRecognizerPermissions`); these per-invocation checks stay as
    // defence in depth, so a gap in that policy still cannot turn a recognition into a direct write.
    if (invocation.recognized) {
      throw new PluginHostError(
        `Plugin "${pluginId}" recognized an image in this command, so its result must go through documents.proposePatch for review; documents.applyPatch was refused.`
      );
    }
    if (parsedPatch.recognition !== undefined || isHostHeldRecognitionPatch(parsedPatch.patch)) {
      throw new PluginHostError(
        `Plugin "${pluginId}" passed a recognition proposal to documents.applyPatch; recognized structures must be proposed for review with documents.proposePatch.`
      );
    }
    const apply = requestScope?.apply ?? this.applyDocumentPatch;
    if (!apply) {
      throw new PluginHostError(`This host provides no document-write path for plugin "${pluginId}".`);
    }
    const signal = invocation.ordinaryStop?.signal ?? invocation.writeStop.signal;
    const checkDocumentKey = () => {
      signal.throwIfAborted();
      this.requirePermission(pluginId, "document.write");
      if (!requestScope && this.getActiveDocumentKey && this.getActiveDocumentKey() !== invocation.documentKey) {
        throw new PluginHostError("The document changed while the plugin was running; nothing was inserted.");
      }
    };
    checkDocumentKey();
    // The document scope was checked against: an object of the committed document whose identity none
    // of its objects held is new, so under an id this write inserted it is that insertion.
    const checked = await (requestScope ? requestScope.getDocument() : this.getActiveDocument?.());
    checkDocumentKey();
    admit(); // The read may have waited: never check scope or hydrogen counts against a label draft.
    if (!checked) {
      throw new PluginHostError(`Plugin patch refused: no ${requestScope ? "request" : "active"} document is available to check ${ops.some(op => op.op === "removeObject") ? "reaction removal scope" : "write scope"}.`);
    }
    if (connectionPointEdit) {
      if (invocation.requestId) throw new PluginHostError("The command began a request while marking connection points.");
      requireUnchangedConnectionPointSource(checked, connectionPointEdit.pageId, connectionPointEdit.source);
    }
    const scopeIds = [...(fixedScope?.objectIds ?? invocation.writeScope)];
    const scopePages = fixedScope ? fixedScope.scopePages : invocation.writeScopePages;
    assertPluginPatchWriteScope(checked, parsedPatch, scopeIds, undefined, undefined, scopePages);
    const plugin = this.requireRegisteredPlugin(pluginId).manifest;
    let committed: ChemDraftDocument | undefined;
    // The host's write path may wait, read, plan, verify and ask about page space before its final check
    // (`admit`). A label edit that opened meanwhile is reported as the label refusal only when the failure
    // is a stale or verification failure while the label editor is open; every other error keeps its own message.
    let receipt: Awaited<ReturnType<typeof apply>>;
    try {
      receipt = await apply({
        plugin: { id: plugin.id, name: plugin.name, version: plugin.version },
        command: { id: invocation.commandId, title: invocation.commandTitle },
        patch: parsedPatch,
        writeScopeObjectIds: scopeIds,
        // Pins, even none, put every scope check in pinned mode: an id without a pin grants nothing.
        ...(scopePages ? { writeScopePages: new Map(scopePages) } : {}),
        repeatUnitCleanup: requestScope ? undefined : invocation.repeatUnitCleanup,
        undoLabel: undoLabel ?? pluginUndoLabel(plugin.name, invocation.commandTitle),
        onCommitted: document => { committed = document; },
        admit,
        signal,
        ...(base && { base }),
        ...(connectionPointEdit && { connectionPointEdit })
      });
    } catch (error) {
      throw this.labelEditWriteFailure(source, error);
    }
    const parsedReceipt = AppliedPatchReceiptSchema.parse(receipt);
    // Only a successful write grows the scope; use actual ids returned by the host after rebasing.
    // Assistant requests own their scope separately. Their Send-time selection must not widen the
    // surrounding command's ordinary document-write grant or the next request's grant.
    if (!requestScope) {
      // Grant this write's insertions by the identity of the objects it actually inserted, never by bare
      // id: a later paste, undo or insert reusing the id is a different object. Its insertions are the new
      // objects committed under a receipt id the patch inserts (or the host allocated, rebasing a colliding
      // insertion), whether or not the id existed before: a batch that deletes the selected X and inserts
      // its replacement X inserts X. A pinned id the write inserted under (its selected object gone, in
      // this write or an earlier one) now pins that insertion instead.
      const takenIds = new Set(checked.pages.flatMap(page => page.objects.map(object => object.id)));
      const inserted = parsedReceipt.objectIds.filter(id => insertedIds.has(id) || !takenIds.has(id));
      let after = inserted.length ? committed ?? this.committedDocumentAfterWrite(invocation, signal) : undefined;
      if (after && "then" in after) {
        // Only an ordinary command's post-commit read is deferred (see committedDocumentAfterWrite). Check
        // the command and its document again here, as the scope is published.
        const settled = await after;
        after = settled && this.postCommitReadCurrent(invocation, signal) ? settled : undefined;
      }
      const pins = insertionPins(checked, after, inserted);
      for (const id of pins.keys()) invocation.writeScope.add(id);
      invocation.writeScopePages = withPins(invocation.writeScopePages, pins);
      invocation.onAppliedPatch?.(parsedReceipt, pins);
    }
    return parsedReceipt;
  }

  /**
   * For an embedder that does not report the document its write committed (`onCommitted`): the active
   * document read once, immediately after the write returned, while the invocation still runs on its own
   * document. The embedder must answer that read with the state of this commit, even when it settles the
   * promise later; the host never polls a later snapshot and never retries the write.
   *
   * A synchronous answer is used as it is, with no extra wait. A promise is awaited for an ordinary
   * command only (the legacy assistant tool path keeps its 0.1.26 behaviour: no deferred grant), and only
   * until the command ends or its plugin unregisters; the caller checks `postCommitReadCurrent` again
   * once it settles. Any mismatch, abort, missing document, or a throw or rejection while reading the key
   * or the document makes the grant unavailable: nothing, so the write's insertions get no scope (fail
   * closed), and its committed receipt still stands.
   */
  private committedDocumentAfterWrite(invocation: ActiveCommandInvocation, signal: AbortSignal):
    ChemDraftDocument | undefined | Promise<ChemDraftDocument | undefined> {
    if (!this.postCommitReadCurrent(invocation, signal)) return undefined;
    let read: ChemDraftDocument | undefined | Promise<ChemDraftDocument | undefined>;
    try {
      read = this.getActiveDocument?.();
    } catch {
      return undefined;
    }
    if (!read || !("then" in read)) return read && this.postCommitReadCurrent(invocation, signal) ? read : undefined;
    if (invocation.tool) {
      // Discarded: consume a rejection so it is never reported as unhandled.
      Promise.resolve(read).catch(() => {});
      return undefined;
    }
    return committedReadUntilAbort(read, signal);
  }

  /**
   * Whether a post-commit read may still grant: the invocation is on the document it was invoked on and,
   * for an ordinary command, has not ended (its signal aborts on command end and on unregister). The
   * legacy assistant tool path keeps its key-only check. A throw while reading the key counts as a change.
   */
  private postCommitReadCurrent(invocation: ActiveCommandInvocation, signal: AbortSignal): boolean {
    if (!invocation.tool && signal.aborted) return false;
    try {
      return !this.getActiveDocumentKey || this.getActiveDocumentKey() === invocation.documentKey;
    } catch {
      return false;
    }
  }

  /**
   * The screen capture a pending recognition proposal was made from, as the host captured it, or
   * `undefined` when the source was an image file (still on disk) or the proposal is not a recognition.
   * For the app, never a plugin: read it before `acceptProposedPatch`, which drops the host's copy.
   */
  recognitionScreenCaptureOf(proposalId: string): PluginProvidedImage | undefined {
    const image = this.recognitionSources.get(proposalId);
    return image ? { ...image, bytes: new Uint8Array(image.bytes) } : undefined;
  }

  listProposedPatches(status?: ProposedPatchStatus): QueuedProposedPatch[] {
    return Array.from(this.proposedPatches.values())
      .filter((proposal) => (status ? proposal.status === status : true))
      .map(snapshotProposal);
  }

  /** Prepare acceptance while the proposal stays pending, for example while asking about page fit. */
  previewProposedPatch(
    proposalId: string,
    document: ChemDraftDocument,
    options: AcceptProposedPatchOptions = {}
  ): ChemDraftDocument {
    const queued = this.requirePendingProposal(proposalId);
    const { apply, droppedHydrogenCountChangesNothing, ...applyOptions } = options;
    const baseline = this.proposalOrphans.get(proposalId);
    if (baseline) {
      applyOptions.allowOrphanedRepeatUnitRemoval = unit => baseline.some(original => original.pageId === unit.pageId &&
        unit.brackets.every(bracket => original.brackets.some(candidate => sameBracketIdentity(candidate, bracket))));
    }
    // The same stated-count check as documents.applyPatch (`assertRepresentableHydrogenCounts`): a
    // count the proposal states that the applied molecule would not keep, or one nothing would count,
    // refuses the accept rather than committing a different formula (AGENTS.md section 7). The
    // recorder sees the ops of whatever applies the proposal through these options.
    const requested = requestedHydrogenCountRecorder(applyOptions.beforeObjectWrite, applyOptions.beforeObjectTargets);
    const recorded = { ...applyOptions, beforeObjectWrite: requested.beforeObjectWrite, beforeObjectTargets: requested.beforeObjectTargets };
    const updated = apply ? apply(document, queued.proposal, recorded)
      : applyPatch(document, keepDashedSecondLineStylesInPatch(document, queued.proposal).patch, recorded);
    assertRepresentableHydrogenCounts(document, updated, requested.counts, droppedHydrogenCountChangesNothing);
    return updated;
  }

  /**
   * The USER accepted a queued proposal. This is the review step a recognition proposal exists for, so
   * none of `documents.applyPatch`'s gating refusals apply here: not the recognition rule (the review is
   * what that rule waits for), not the invocation binding (the command finished long ago), and not the
   * document key (the user is accepting into the document in front of them). Its chemistry refusal of a
   * stated hydrogen count does apply (`previewProposedPatch`): accepting never commits a formula other
   * than the one proposed. A proposal whose patch cannot be applied, or is refused, throws and stays
   * pending, so the caller can report it and the user can retry or reject it.
   */
  acceptProposedPatch(
    proposalId: string,
    document: ChemDraftDocument,
    options: AcceptProposedPatchOptions = {}
  ): ChemDraftDocument {
    const queued = this.requirePendingProposal(proposalId);
    // The commit point of an accepted proposal: the app admitted it when the user accepted.
    this.admitDocumentWrite(this.writeSource(queued.pluginId, false));
    const updated = this.previewProposedPatch(proposalId, document, options);

    queued.status = "accepted";
    queued.resolvedAt = this.timestamp();
    // Resolved proposals leave the queue: a recognition proposal carries its whole source image as a
    // data URI (up to ~35 MB), and nothing reads a resolved entry back.
    this.proposedPatches.delete(proposalId);
    this.recognitionSources.delete(proposalId);
    this.proposalOrphans.delete(proposalId);
    this.onProposedPatchesChanged?.();
    return updated;
  }

  rejectProposedPatch(proposalId: string): QueuedProposedPatch {
    const queued = this.requirePendingProposal(proposalId);
    queued.status = "rejected";
    queued.resolvedAt = this.timestamp();
    const snapshot = snapshotProposal(queued);
    this.proposedPatches.delete(proposalId);
    this.recognitionSources.delete(proposalId);
    this.proposalOrphans.delete(proposalId);
    this.onProposedPatchesChanged?.();
    return snapshot;
  }

  getStorage(pluginId: string): PluginStorage {
    this.requirePermission(pluginId, "plugin.storage");
    return this.getStorageScope(pluginId);
  }

  private getStorageScope(pluginId: string): PluginStorage {
    if (this.createStorage) {
      let storage = this.storageByPluginId.get(pluginId);
      if (!storage) {
        storage = this.createStorage(pluginId);
        this.storageByPluginId.set(pluginId, storage);
      }
      return storage;
    }

    let scope = this.storageScopes.get(pluginId);
    if (!scope) {
      scope = new Map<string, unknown>();
      this.storageScopes.set(pluginId, scope);
    }

    return new ScopedPluginStorage(scope);
  }

  private registerManifestCommands(
    manifest: PluginManifest,
    handlers: Record<string, PluginCommandHandler>
  ): void {
    const registeredCommandIds: string[] = [];
    const handoff = manifest.permissions.includes("apps.handoff");
    try {
      for (const command of manifest.contributes.commands) {
        const handler = handlers[command.id];
        // Track before calling into the registry: even an injected registry that throws after
        // mutating is rolled back, while the ownership check makes a throw-before-mutation a no-op.
        registeredCommandIds.push(command.id);
        this.commands.register(
          {
            id: command.id,
            title: command.title,
            category: command.category,
            description: command.description,
            source: "plugin",
            pluginId: manifest.id,
            requiredPermissions: command.requiredPermissions,
            defaultShortcut: command.defaultShortcut,
            enabled: command.enabled && Boolean(handler)
          },
          (invocationContext) => this.withPluginUse(manifest.id, async () => {
            invocationContext.signal?.throwIfAborted();
            if (!handler) {
              throw new CommandRegistryError(`Command "${command.id}" has no registered handler.`);
            }
            const menuInvocation = this.#handoffMenuDispatches.get(invocationContext);
            this.#handoffMenuDispatches.delete(invocationContext);
            if (handoff && !menuInvocation) {
              throw new PluginPermissionError("Start app handoff from the plugin's native menu.");
            }
            const registration = handoff ? this.requireRegisteredPlugin(manifest.id) : undefined;

            for (const permission of command.requiredPermissions) {
              this.requirePermission(manifest.id, permission);
            }

            const input = this.parseCommandInput(manifest.id, invocationContext.input);
            const createContext = this.captureCommandContext();
            const invocationToken = Symbol(command.id);
            const documentKey = this.getActiveDocumentKey?.();
            const selection = supportsPluginHandoffSelection(manifest.apiVersion) ? this.captureSelection?.() : undefined;
            const requestDocument = supportsPluginRequestTools(manifest.apiVersion) ? this.captureRequestDocument?.() : undefined;
            const sendDocument = requestDocument?.read();
            // A legacy assistant request begun by this command works on the tab and selection of this
            // Send, however long the Worker takes to call beginRequest (the 0.1.26 request-bound pins).
            const assistantDocument = this.assistant && AssistantCapabilityPermissions.every(permission =>
              this.hasPermission(manifest.id, permission)) ? requestDocument ?? this.captureRequestDocument?.() : undefined;
            const assistantSend: AssistantSendCapture | undefined = assistantDocument && {
              document: assistantDocument,
              snapshot: assistantDocument === requestDocument ? sendDocument : assistantDocument.read(),
              selection: selection ?? this.captureSelection?.()
            };
            const override = invocationContext.writeSelection;
            const sendSelection = captureRequestSelection(sendDocument, override?.objectIds, override?.pageId);
            const sendPins = requestSelectionPins(sendDocument, sendSelection);
            // Read selection ids and the cleanup baseline from the same snapshot. The plugin-visible
            // selection provider may build molfiles, so only use it when the plugin reads selection.
            const overrideIds = override?.objectIds.slice();
            const readDocument = sendDocument ?? this.getActiveDocument?.();
            const document = readDocument && "then" in readDocument ? await readDocument : readDocument;
            invocationContext.signal?.throwIfAborted();
            if (registration && this.plugins.get(manifest.id) !== registration) {
              throw new PluginHostError("The app handoff plugin changed before its command could start.");
            }
            // Bind the ids to the page they were selected on at Send: the override's own page, never
            // the live selection's page, which may have changed since.
            // An override that names its page keeps that pin even when the object is gone from it.
            const pins = pinSelectionPages(document, overrideIds ?? document?.selection.objectIds ?? [],
              override ? override.pageId : document?.selection.pageId ?? document?.pages[0]?.id, override?.pageId !== undefined);
            // Scope checks run pinned (writeScopePages is always a map), so an id left without a pin, as when
            // no document could be read at Send, grants nothing.
            const selectedIds = (overrideIds ?? document?.selection.objectIds ?? []).filter(id => !pins.ambiguous.includes(id));
            const actualIds = selection?.objectIds ?? document?.selection.objectIds ?? [];
            // Only ids that name an object now: reads and connection points later resolve these by identity.
            const startingSelectionPins = new Map([...pinSelectionPages(document, actualIds,
              document?.selection.pageId ?? document?.pages[0]?.id).pages]
              .filter(([id, pin]) => document && resolvePinnedObject(document, id, pin)));
            const startingConnectionPointSources = new Map<string, MoleculeObject>();
            if (document && this.buildConnectionPointsPatch && this.hasPermission(manifest.id, "document.write")) {
              for (const [id, pin] of startingSelectionPins) {
                const object = resolveObjectOnPage(document, pin.pageId, id)?.object;
                if (object?.type === "molecule") {
                  startingConnectionPointSources.set(id, isEngineDocument(document) ? object : structuredClone(object));
                }
              }
            }
            const ordinaryStop = new AbortController();
            this.#activeCommandInvocations.set(invocationToken, {
              pluginId: manifest.id,
              commandId: command.id,
              commandTitle: command.title,
              menuInvocation,
              documentKey,
              requestDocument,
              assistantSend,
              sendSelection,
              startingSelectionPins,
              startingConnectionPointSources,
              selectionAtStart: selection?.read,
              explicitWriteScope: override && pins.pages,
              sendPins,
              ordinaryStop,
              cancelSignal: invocationContext.signal,
              writeScope: new Set(selectedIds),
              writeScopePages: pins.pages,
              repeatUnitCleanup: beginScopedRepeatUnitCleanup(document),
              recognized: false,
              writeStop: new AbortController(),
              recognizedImages: []
            });
            const cancel = () => this.finishCommandInvocation(invocationToken);
            invocationContext.signal?.addEventListener("abort", cancel, { once: true });
            try {
              const pending = createContext(manifest.id, invocationToken, input);
              const context = "then" in pending ? await pending : pending;
              if (!this.#activeCommandInvocations.has(invocationToken)) {
                throw new PluginHostError("The plugin invocation ended before it could start.");
              }
              if (invocationContext.signal) cancellableCommands.set(context, this.#activeCommandInvocations.get(invocationToken)!.writeStop.signal);
              try {
                return await handler(context);
              } catch (error) {
                throw this.commandFailure(invocationToken, error);
              }
            } finally {
              invocationContext.signal?.removeEventListener("abort", cancel);
              this.finishCommandInvocation(invocationToken);
            }
          })
        );
      }
    } catch (error) {
      for (const commandId of registeredCommandIds.reverse()) {
        this.commands.unregisterOwnedByPlugin(commandId, manifest.id);
      }
      throw error;
    }
  }

  private async withPluginUse<Result>(pluginId: string, run: () => Promise<Result>): Promise<Result> {
    const finish = this.setup.beginUse(pluginId);
    try {
      return await run();
    } finally {
      finish();
    }
  }

  private assertCommandIdsAvailable(manifest: PluginManifest): void {
    for (const command of manifest.contributes.commands) {
      if (this.commands.has(command.id)) {
        throw new CommandRegistryError(`Command "${command.id}" is already registered.`);
      }
    }
  }

  private assertContributionPermissions(manifest: PluginManifest): void {
    const declared = new Set(manifest.permissions);
    for (const command of manifest.contributes.commands) {
      for (const permission of command.requiredPermissions) {
        if (!declared.has(permission)) {
          throw new PluginPermissionError(
            `Plugin "${manifest.id}" command "${command.id}" requires undeclared permission "${permission}".`
          );
        }
      }
    }
  }

  /** Menu/analyzer/panel contributions dispatch a command; that command must be one the same plugin
   *  contributes, or the entry would be an inert (or misrouted) UI element. The manifest schema
   *  already enforces this for toolset items; this covers the remaining command-bearing kinds so an
   *  unknown-command reference is rejected at registration rather than surfacing as a dead menu item. */
  private assertContributionCommands(manifest: PluginManifest): void {
    const contributed = new Set(manifest.contributes.commands.map((command) => command.id));
    const check = (commandId: string | undefined, describe: string): void => {
      if (commandId !== undefined && !contributed.has(commandId)) {
        throw new PluginHostError(
          `Plugin "${manifest.id}" ${describe} references command "${commandId}" that it does not contribute.`
        );
      }
    };
    for (const overlay of manifest.contributes.canvasOverlays ?? []) {
      check(overlay.commandId, `overlay "${overlay.id}"`);
      check(overlay.prompt.commandId, `overlay "${overlay.id}" prompt`);
      check(overlay.prompt.select?.commandId, `overlay "${overlay.id}" select`);
    }
    for (const menu of manifest.contributes.menus) {
      check(menu.commandId, `menu "${menu.id}"`);
    }
    for (const analyzer of manifest.contributes.analyzers) {
      check(analyzer.commandId, `analyzer "${analyzer.id}"`);
    }
    for (const panel of manifest.contributes.panels) {
      check(panel.commandId, `panel "${panel.id}"`);
    }
  }

  private notifySubscribers(): void {
    for (const listener of this.subscribers) {
      listener();
    }
  }

  private externalToolsFor(pluginId: string): { id: string; name: string } {
    this.requirePermission(pluginId, "assistant.run");
    this.requirePermission(pluginId, "native.execute");
    if (!this.externalTools) {
      throw new PluginHostError("This host provides no external tools.");
    }
    const plugin = this.requireRegisteredPlugin(pluginId);
    return { id: plugin.manifest.id, name: plugin.manifest.name };
  }

  private async externalToolStatusForPlugin(
    pluginId: string,
    request: PluginExternalToolStatusRequest
  ): Promise<PluginExternalToolStatus> {
    const plugin = this.externalToolsFor(pluginId);
    const parsed = PluginExternalToolStatusRequestSchema.parse(request);
    return PluginExternalToolStatusSchema.parse(await this.externalTools!.status(plugin, parsed));
  }

  private async externalToolInstallForPlugin(
    pluginId: string,
    invocationToken: symbol | undefined,
    request: PluginExternalToolInstallRequest
  ): Promise<PluginExternalToolStatus> {
    const plugin = this.externalToolsFor(pluginId);
    const parsed = PluginExternalToolInstallRequestSchema.parse(request);
    if (!invocationToken || this.#activeCommandInvocations.get(invocationToken)?.pluginId !== pluginId) {
      throw new PluginHostError(
        `Plugin "${pluginId}" may call tools.install only while one of its own commands is executing.`
      );
    }
    const abortController = new AbortController();
    const requests = this.openExternalToolInstalls.get(invocationToken) ?? new Set<AbortController>();
    requests.add(abortController);
    this.openExternalToolInstalls.set(invocationToken, requests);
    try {
      return PluginExternalToolStatusSchema.parse(await this.externalTools!.install(plugin, parsed, abortController.signal));
    } finally {
      requests.delete(abortController);
      if (requests.size === 0) this.openExternalToolInstalls.delete(invocationToken);
    }
  }

  private async externalToolSignInForPlugin(pluginId: string, request: PluginExternalToolInstallRequest) {
    const plugin = this.externalToolsFor(pluginId);
    const parsed = PluginExternalToolInstallRequestSchema.parse(request);
    return PluginExternalToolSignInResultSchema.parse(await this.externalTools!.signIn(plugin, parsed));
  }

  private async externalToolRunForPlugin(pluginId: string, request: PluginExternalToolRunRequest,
    signal?: AbortSignal): Promise<PluginExternalToolRunHandle> {
    signal?.throwIfAborted();
    const plugin = this.externalToolsFor(pluginId);
    const parsed = PluginExternalToolRunRequestSchema.parse(request);
    const tools = this.externalTools!;
    const run = PluginExternalToolRunHandleSchema.parse(await tools.run(plugin, parsed));
    if (signal) {
      const cancel = async () => {
        try { await tools.cancel(plugin, { runId: run.runId }); } catch { /* The run may already have ended. */ }
      };
      // A native start can publish its handle after the overlay command has stopped.
      if (signal.aborted) {
        void cancel();
        signal.throwIfAborted();
      }
      signal.addEventListener("abort", cancel, { once: true });
    }
    return run;
  }

  private async externalToolPollForPlugin(pluginId: string, request: PluginExternalToolPollRequest): Promise<PluginExternalToolRunPoll> {
    const plugin = this.externalToolsFor(pluginId);
    const parsed = PluginExternalToolPollRequestSchema.parse(request);
    return PluginExternalToolRunPollSchema.parse(await this.externalTools!.poll(plugin, parsed));
  }

  private async externalToolCancelForPlugin(pluginId: string, request: PluginExternalToolCancelRequest): Promise<void> {
    const plugin = this.externalToolsFor(pluginId);
    await this.externalTools!.cancel(plugin, PluginExternalToolCancelRequestSchema.parse(request));
  }

  private async externalToolClearConversationForPlugin(
    pluginId: string,
    request: PluginExternalToolClearConversationRequest
  ): Promise<void> {
    const plugin = this.externalToolsFor(pluginId);
    await this.externalTools!.clearConversation(plugin, PluginExternalToolClearConversationRequestSchema.parse(request));
  }

  protected observeAppHandoffCall(
    _invocation: AppHandoffMenuInvocation,
    _method: PluginAppHandoffMethod,
    _request: Parameters<PluginAppHandoffTransport>[2],
    _result: Promise<unknown>
  ): void {}

  private callAppHandoff<Method extends PluginAppHandoffMethod>(
    pluginId: string,
    invocation: ActiveCommandInvocation,
    method: Method,
    request: Parameters<Required<PluginAppsAPI>[Method]>[0]
  ): Promise<Awaited<ReturnType<Required<PluginAppsAPI>[Method]>>> {
    const result = this.performAppHandoff(pluginId, invocation, method, request);
    if (invocation.menuInvocation) this.observeAppHandoffCall(invocation.menuInvocation, method, request, result);
    return result;
  }

  private async performAppHandoff<Method extends PluginAppHandoffMethod>(
    pluginId: string,
    invocation: ActiveCommandInvocation,
    method: Method,
    request: Parameters<Required<PluginAppsAPI>[Method]>[0]
  ): Promise<Awaited<ReturnType<Required<PluginAppsAPI>[Method]>>> {
    const label = `apps.${method}`;
    const assertActive = () => {
      if (invocation.writeStop.signal.aborted) {
        throw new PluginHostError(`Plugin "${pluginId}" may call ${label} only while its command is executing.`);
      }
      for (const permission of PluginAppHandoffPermissions) this.requirePermission(pluginId, permission);
      invocation.sharedAssistant?.check();
    };
    assertActive();
    const schema = PluginAppHandoffSchemas[method];
    const parsed = schema.request.safeParse(request);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new PluginHostError(`Invalid ${label} request${issue.path.length ? ` at ${issue.path.join(".")}` : ""}.`);
    }
    const transport = this.appHandoffTransport;
    if (!transport) throw new PluginHostError("App handoff requires the desktop app.");
    const manifest = this.requireRegisteredPlugin(pluginId).manifest;
    if (method === "runCompanion") {
      const build = parsed.data as PluginHandoffCompanionBuildRequest;
      const { pipeline, combination, retry, candidates } = build;
      const declared = manifest.companions?.find(row => row.id === pipeline);
      if (!declared || (combination === undefined
        ? Object.keys(declared.combinations).length > 0
        : !Object.hasOwn(declared.combinations, combination))) {
        throw new PluginHostError("App handoff requires a pipeline and combination declared by the plugin.");
      }
      const inputStep = declared.steps.find(step => step.input || step.inputs);
      const named = inputStep?.inputs ?? [];
      const parameters = declared.parameters ?? [];
      for (const candidate of candidates ?? [build]) {
        if (candidate.input?.extension !== inputStep?.input?.extension) {
          throw new PluginHostError("App handoff requires the input extension declared by the companion pipeline.");
        }
        if (Object.keys(candidate.inputs ?? {}).length !== named.length ||
            named.some(({ name, extension }) => !Object.hasOwn(candidate.inputs!, name) ||
              candidate.inputs![name].extension !== extension)) {
          throw new PluginHostError("App handoff requires exactly the named inputs declared by the companion pipeline.");
        }
        // Rust checks pattern matches and input contents against the installed manifest before consent.
        if (Object.keys(candidate.parameters ?? {}).length !== parameters.length ||
            parameters.some(({ name, maxLength }) => !Object.hasOwn(candidate.parameters!, name) ||
              candidate.parameters![name].length > maxLength)) {
          throw new PluginHostError("App handoff requires exactly the parameters and lengths declared by the companion pipeline.");
        }
      }
      // API 0.1.29: the retry condition names a step of this pipeline. Native code checks the inputs.
      if (retry && !declared.steps.some(step => step.id === retry.when.step)) {
        throw new PluginHostError("A companion retry must name a step declared by the companion pipeline.");
      }
    }
    const provider = this.appHandoffProvenance;
    let record;
    try {
      record = await provider?.forCall(pluginId, manifest.version);
    } catch {
      throw new PluginHostError("ChemDraft could not check the installed app handoff plugin's provenance.");
    }
    assertActive();
    const refusal = appHandoffProvenanceError(pluginId, record, this.appHandoffAllowSideload);
    if (refusal) throw new PluginPermissionError(refusal);
    const writing = method === "sendFile" || method === "runCompanion";
    if (writing && invocation.handoffSpent) {
      throw new PluginHostError("A plugin may send one file or run one companion pipeline per command invocation.");
    }
    // Rust adjudicates concurrent submissions and tracks whether failures occurred before a box
    // or launch. Both contenders must reach it for an in-flight race to cancel without launching.
    const relay = invocation.menuInvocation ?? invocation.assistantHandoff;
    if (!relay) throw new PluginHostError("Start app handoff from the plugin's native menu.");
    const reply = await transport(relay, method, parsed.data);
    const result = schema.result.safeParse(reply);
    if (!result.success) throw new PluginHostError(`The desktop returned an invalid ${label} result.`);
    if (writing && "status" in result.data && result.data.status !== "failed") {
      invocation.handoffSpent = true;
    }
    assertActive();
    return result.data as Awaited<ReturnType<Required<PluginAppsAPI>[Method]>>;
  }

  private async promptTextForPlugin(
    pluginId: string,
    invocationToken: symbol | undefined,
    request: PluginPromptTextRequest
  ): Promise<PluginPromptTextResult> {
    this.requirePermission(pluginId, "ui.panel");
    if (!invocationToken || this.#activeCommandInvocations.get(invocationToken)?.pluginId !== pluginId) {
      throw new PluginHostError(
        `Plugin "${pluginId}" may call dialogs.promptText only while one of its own commands is executing.`
      );
    }
    if (this.textPromptInvocations.has(invocationToken)) {
      throw new PluginHostError(
        `Plugin "${pluginId}" may call dialogs.promptText at most once per command invocation.`
      );
    }
    if (this.openTextPrompts.has(pluginId)) {
      throw new PluginHostError(
        `Plugin "${pluginId}" already has an open dialogs.promptText request; concurrent prompts are not allowed.`
      );
    }
    if (!this.promptText) {
      throw new PluginHostError(`This host provides no text-prompt UI for plugin "${pluginId}".`);
    }

    const parsedRequest = PluginPromptTextRequestSchema.parse(request);
    const plugin = this.requireRegisteredPlugin(pluginId);
    // The once-per-invocation allowance is spent only now, when a prompt is actually about to be shown:
    // a call refused above (concurrent prompt, no prompt UI, invalid request) showed the user nothing,
    // so a corrected retry in the same invocation must still be allowed. Everything from the checks to
    // here is synchronous, so a concurrent second call still finds the allowance spent.
    this.textPromptInvocations.add(invocationToken);
    const abortController = new AbortController();
    const openPrompt = { invocationToken, abortController };
    this.openTextPrompts.set(pluginId, openPrompt);

    const cancelledOnAbort = new Promise<PluginPromptTextResult>((resolve) => {
      abortController.signal.addEventListener("abort", () => resolve({ status: "cancelled" }), { once: true });
    });
    try {
      const result = await Promise.race([
        Promise.resolve(
          this.promptText(
            { id: plugin.manifest.id, name: plugin.manifest.name },
            parsedRequest,
            abortController.signal,
            { documentKey: this.#activeCommandInvocations.get(invocationToken)?.documentKey }
          )
        ),
        cancelledOnAbort
      ]);
      const parsedResult = PluginPromptTextResultSchema.parse(result);
      if (parsedResult.status === "submitted" && parsedResult.value.length > parsedRequest.maxLength) {
        throw new PluginHostError(
          `Plugin "${pluginId}" text prompt returned more than ${parsedRequest.maxLength} characters.`
        );
      }
      return parsedResult;
    } finally {
      if (this.openTextPrompts.get(pluginId) === openPrompt) {
        this.openTextPrompts.delete(pluginId);
      }
    }
  }

  private async requestImageForPlugin(
    pluginId: string,
    invocationToken: symbol | undefined,
    request: PluginImageRequest
  ): Promise<PluginImageRequestResult> {
    this.requirePermission(pluginId, "image.read");
    if (!invocationToken || this.#activeCommandInvocations.get(invocationToken)?.pluginId !== pluginId) {
      throw new PluginHostError(
        `Plugin "${pluginId}" may call images.requestImage only while one of its own commands is executing.`
      );
    }

    const parsedRequest = PluginImageRequestSchema.parse(request);
    if (!this.requestImage) {
      return { status: "unavailable", reason: "This host provides no image acquisition UI." };
    }

    const plugin = this.requireRegisteredPlugin(pluginId);
    const abortController = new AbortController();
    const requests = this.openImageRequests.get(invocationToken) ?? new Set<AbortController>();
    requests.add(abortController);
    this.openImageRequests.set(invocationToken, requests);
    const cancelledOnAbort = new Promise<PluginImageRequestResult>((resolve) => {
      abortController.signal.addEventListener("abort", () => resolve({ status: "cancelled" }), { once: true });
    });

    try {
      const result = await Promise.race([
        Promise.resolve(
          this.requestImage(
            { id: plugin.manifest.id, name: plugin.manifest.name },
            parsedRequest,
            abortController.signal
          )
        ),
        cancelledOnAbort
      ]);
      const parsedResult = PluginImageRequestResultSchema.parse(result);
      if (parsedResult.status !== "provided") {
        return parsedResult;
      }
      validateProvidedImage(pluginId, parsedRequest, parsedResult.image);
      // In-process plugins share a heap with the provider. Give them their own byte snapshot, matching
      // the independent value a structured-clone worker hop naturally produces.
      const imageSnapshot = {
        status: "provided",
        image: { ...parsedResult.image, bytes: new Uint8Array(parsedResult.image.bytes) }
      } as const;
      const handedOut = this.providedImagesByInvocation.get(invocationToken) ?? [];
      handedOut.push({ ...imageSnapshot.image, bytes: new Uint8Array(imageSnapshot.image.bytes) });
      this.providedImagesByInvocation.set(invocationToken, handedOut);
      return imageSnapshot;
    } finally {
      requests.delete(abortController);
      if (requests.size === 0) {
        this.openImageRequests.delete(invocationToken);
      }
    }
  }

  private async recognizeStructureForPlugin(
    pluginId: string,
    invocationToken: symbol | undefined,
    image: PluginProvidedImage
  ): Promise<PluginRecognitionResult> {
    for (const permission of ["image.read", "ml.inference", "model.load", "native.execute"] as const) {
      this.requirePermission(pluginId, permission);
    }
    if (!invocationToken || this.#activeCommandInvocations.get(invocationToken)?.pluginId !== pluginId) {
      throw new PluginHostError(
        `Plugin "${pluginId}" may call recognition.recognizeStructure only while one of its own commands is executing.`
      );
    }

    const parsedImage = PluginProvidedImageSchema.parse(image);
    const handedOut = this.providedImagesByInvocation.get(invocationToken) ?? [];
    const heldImage = handedOut.find((candidate) => providedImagesEqual(candidate, parsedImage));
    if (!heldImage) {
      throw new PluginHostError(
        `Plugin "${pluginId}" may recognize only an image returned by images.requestImage in this command invocation.`
      );
    }
    if (!this.recognizeStructure) {
      return {
        status: "failed",
        code: "unsupported",
        message: "This host provides no local structure-recognition engine."
      };
    }

    const plugin = this.requireRegisteredPlugin(pluginId).manifest;
    const abortController = new AbortController();
    const requests = this.openRecognitionRequests.get(invocationToken) ?? new Set<AbortController>();
    requests.add(abortController);
    this.openRecognitionRequests.set(invocationToken, requests);
    const cancelledOnAbort = new Promise<PluginRecognitionResult>((resolve) => {
      // Abandoned, not declined: the plugin should stay silent rather than explain an install.
      abortController.signal.addEventListener("abort", () => resolve({ status: "cancelled" }), {
        once: true
      });
    });
    try {
      const result = await Promise.race([
        Promise.resolve(
          this.recognizeStructure(
            { id: plugin.id, name: plugin.name },
            // The host's own retained copy, not the caller's bytes: what is recognized is exactly
            // what the user chose, whatever the plugin did to its snapshot afterwards.
            { ...heldImage, bytes: new Uint8Array(heldImage.bytes) },
            abortController.signal
          )
        ),
        cancelledOnAbort
      ]);
      // The host's review facts never reach the plugin; the rest is validated as the plugin will see it.
      const { hostReview, ...pluginResult } = result as HostRecognitionOutcome;
      const parsed = PluginRecognitionResultSchema.parse(pluginResult);
      if (parsed.status !== "recognized") return parsed;
      const invocation = this.#activeCommandInvocations.get(invocationToken);
      if (invocation) invocation.recognized = true;
      const record = hostRecognitionRecord(parsed.result, heldImage, hostReview);
      const proposedPatch = parsed.result.proposedPatch;
      if (!proposedPatch || this.hasPermission(pluginId, "document.read")) {
        invocation?.recognizedImages.push({ image: heldImage, record });
        return parsed;
      }
      // No `document.read`: keep the document-derived insertion host-side and hand out an opaque
      // reference that `documents.proposePatch` resolves during this invocation.
      // An invocation that already ended can never propose, so nothing is held for it.
      const ref = `recognition_${this.createId()}`;
      if (invocation) {
        invocation.recognizedImages.push({ image: heldImage, ref, record });
        const held = this.heldRecognitionPatches.get(invocationToken) ?? new Map<string, NormalizedProposedDocumentPatch>();
        held.set(ref, proposedPatch);
        this.heldRecognitionPatches.set(invocationToken, held);
      }
      return {
        ...parsed,
        result: {
          ...parsed.result,
          proposedPatch: {
            ...proposedPatch,
            patch: { op: HostHeldRecognitionPatchOp, ref } as unknown as NormalizedProposedDocumentPatch["patch"]
          }
        }
      };
    } finally {
      requests.delete(abortController);
      if (requests.size === 0) this.openRecognitionRequests.delete(invocationToken);
    }
  }

  /** Which recognized screen capture a proposal carries. A host-held insertion names its image by
   *  `ref`; a plugin with `document.read` proposes the real patch, and its review preview must be the
   *  very bytes the host recognized. Anything else is not tied to a capture, and nothing is kept. */
  private screenCaptureSourceFor(
    invocationToken: symbol | undefined,
    proposal: NormalizedProposedDocumentPatch,
    heldRef: unknown
  ): PluginProvidedImage | undefined {
    const recognized = invocationToken
      ? this.#activeCommandInvocations.get(invocationToken)?.recognizedImages
      : undefined;
    if (!recognized?.length) return undefined;
    let match: PluginProvidedImage | undefined;
    if (typeof heldRef === "string") {
      match = recognized.find((entry) => entry.ref === heldRef)?.image;
    } else if (proposal.recognition) {
      const previewBytes = dataUriBytes(proposal.recognition.sourceImageRef);
      match = previewBytes
        ? recognized.find((entry) => bytesEqual(entry.image.bytes, previewBytes))?.image
        : undefined;
    }
    return match?.source === "screenRegion" ? { ...match, bytes: new Uint8Array(match.bytes) } : undefined;
  }

  private async runChemistry3d<T>(
    pluginId: string, invocationToken: symbol | undefined, method: "embed3d" | "minimize3d" | "flatten3d" | "handoffGraph",
    prepare: () => { timeoutMs: number; run: (signal: AbortSignal) => Promise<T> }
  ): Promise<T> {
    this.requirePermission(pluginId, "chemistry.compute");
    if (!invocationToken || this.#activeCommandInvocations.get(invocationToken)?.pluginId !== pluginId) {
      throw new PluginHostError(`Plugin "${pluginId}" may call chemistry.${method} only while one of its own commands is executing.`);
    }
    // Validate/snapshot now, before waiting: plugin mutation must not alter queued input.
    const { timeoutMs, run } = prepare();
    const controller = new AbortController();
    const requests = this.openChemistry3dRequests.get(invocationToken) ?? new Set<AbortController>();
    requests.add(controller);
    this.openChemistry3dRequests.set(invocationToken, requests);
    try {
      const result = await this.chemistry3dQueue.run(pluginId, method, controller, timeoutMs, run);
      const error = chemistry3dResultError(method, result);
      if (error) throw new PluginHostError(error);
      return result;
    } finally {
      requests.delete(controller);
      if (requests.size === 0) this.openChemistry3dRequests.delete(invocationToken);
    }
  }

  private finishCommandInvocation(invocationToken: symbol): void {
    // A command's remembered label refusal ends with it, however it ended (`commandFailure`).
    const finished = this.#activeCommandInvocations.get(invocationToken);
    if (finished) finished.labelEditRefusal = undefined;
    this.#activeCommandInvocations.get(invocationToken)?.ordinaryStop?.abort();
    this.#activeCommandInvocations.get(invocationToken)?.writeStop.abort();
    const pluginId = this.#activeCommandInvocations.get(invocationToken)?.pluginId;
    if (pluginId) this.chemistry3dQueue.cancelQueued(pluginId);
    for (const controller of this.openChemistry3dRequests.get(invocationToken) ?? []) controller.abort();
    this.openChemistry3dRequests.delete(invocationToken);
    this.#activeCommandInvocations.delete(invocationToken);
    this.textPromptInvocations.delete(invocationToken);
    for (const controller of this.openImageRequests.get(invocationToken) ?? []) {
      controller.abort();
    }
    this.openImageRequests.delete(invocationToken);
    this.providedImagesByInvocation.delete(invocationToken);
    this.heldRecognitionPatches.delete(invocationToken);
    for (const controller of this.openRecognitionRequests.get(invocationToken) ?? []) {
      controller.abort();
    }
    this.openRecognitionRequests.delete(invocationToken);
    for (const controller of this.openExternalToolInstalls.get(invocationToken) ?? []) {
      controller.abort();
    }
    this.openExternalToolInstalls.delete(invocationToken);
    if (pluginId && this.openTextPrompts.get(pluginId)?.invocationToken === invocationToken) {
      this.cancelOpenTextPrompt(pluginId);
    }
  }

  private cancelOpenTextPrompt(pluginId: string): void {
    this.openTextPrompts.get(pluginId)?.abortController.abort();
  }

  private cancelOpenImageRequests(pluginId: string): void {
    this.chemistry3dQueue.cancelQueued(pluginId);
    for (const [invocationToken, invocation] of this.#activeCommandInvocations) {
      if (invocation.pluginId !== pluginId) continue;
      invocation.writeStop.abort();
      for (const controller of this.openChemistry3dRequests.get(invocationToken) ?? []) controller.abort();
      this.openChemistry3dRequests.delete(invocationToken);
      for (const controller of this.openImageRequests.get(invocationToken) ?? []) {
        controller.abort();
      }
      this.openImageRequests.delete(invocationToken);
      this.providedImagesByInvocation.delete(invocationToken);
      this.heldRecognitionPatches.delete(invocationToken);
      for (const controller of this.openRecognitionRequests.get(invocationToken) ?? []) {
        controller.abort();
      }
      this.openRecognitionRequests.delete(invocationToken);
      for (const controller of this.openExternalToolInstalls.get(invocationToken) ?? []) {
        controller.abort();
      }
      this.openExternalToolInstalls.delete(invocationToken);
    }
  }

  private requireRegisteredPlugin(pluginId: string): RegisteredPlugin {
    const plugin = this.plugins.get(pluginId);
    if (!plugin) {
      throw new PluginHostError(`Plugin "${pluginId}" is not registered.`);
    }

    return plugin;
  }

  private requirePendingProposal(proposalId: string): QueuedProposedPatch {
    const queued = this.proposedPatches.get(proposalId);
    if (!queued) {
      throw new PluginHostError(`Proposed patch "${proposalId}" does not exist.`);
    }

    if (queued.status !== "pending") {
      throw new PluginHostError(`Proposed patch "${proposalId}" has already been ${queued.status}.`);
    }

    return queued;
  }

  private timestamp(): string {
    const value = this.now();
    return typeof value === "string" ? value : value.toISOString();
  }
}

interface ActiveCommandInvocation {
  execution?: RequestToolExecution;
  /** The base of every write this invocation issues (`DocumentWriteBase`): taken as the host first handed it
   * its document's content (`PluginHost.noteDocumentRead`). Unset while it read nothing: a write then takes
   * its base as it is issued. A request-bound invocation keeps its request's instead (`RequestState.readBase`). */
  readBase?: DocumentWriteBase;
  /** A legacy assistant request's own tool (`invokeAssistantTool`): its request's base, and where its own first
   * read goes. */
  requestBase?: AssistantToolRequestBase;
  /** This command's latest write, refused because the user was typing an atom label (`noteWriteOutcome`). */
  labelEditRefusal?: LabelEditWriteRefusal;
  writeStop: AbortController;
  menuInvocation?: AppHandoffMenuInvocation;
  assistantHandoff?: AssistantAppHandoffInvocation;
  sharedAssistant?: SharedAssistantRequestBinding;
  /** The Send capture a legacy `assistant.beginRequest` from this command binds to. */
  assistantSend?: AssistantSendCapture;
  handoffSpent?: boolean;
  tool?: boolean;
  readOnly?: boolean;
  requestId?: string;
  requestDocument?: RequestDocument;
  sendSelection?: RequestObjectRef[];
  /** Each object selected when the command started, pinned by identity. */
  startingSelectionPins?: PluginWriteScopePages;
  startingConnectionPointSources?: ReadonlyMap<string, MoleculeObject>;
  selectionAtStart?: ReturnType<NonNullable<PluginHostOptions["captureSelection"]>>["read"];
  explicitWriteScope?: PluginWriteScopePages;
  /** Host-only pins of `sendSelection`, captured from the same Send snapshot. */
  sendPins?: PluginWriteScopePages;
  ordinaryStop?: AbortController;
  cancelSignal?: AbortSignal;
  /** Reports each successful write with the pins of the objects it inserted (see insertionPins). */
  onAppliedPatch?: (receipt: AppliedPatchReceipt, insertions: ReadonlyMap<string, PagePin>) => void;
  /** Granted ids. With `writeScopePages`, an id grants only the object its pin names. */
  writeScope: Set<string>;
  /** Legacy invocations: granted id -> its pin (page and host identity): the Send-time selection's, and
   * each insertion's, taken from the document the inserting write committed. */
  writeScopePages?: PluginWriteScopePages;
  repeatUnitCleanup?: ScopedRepeatUnitCleanup;
  pluginId: string;
  commandId: string;
  commandTitle: string;
  /** `getActiveDocumentKey()` when the command started; `applyPatch` must still see the same key. */
  documentKey: string | undefined;
  /** Set once recognition returned a structure in this invocation; `applyPatch` is then refused. */
  recognized: boolean;
  /** The host-held images recognition returned a structure for in this invocation, with the opaque
   *  `ref` handed out in place of the insertion when the plugin lacks `document.read`, and the host's
   *  own review record for that recognition. */
  recognizedImages: { image: PluginProvidedImage; ref?: string; record: HostRecognitionRecord }[];
}

/**
 * What the host itself knows about one recognition, kept for the proposal review. It is bound to the
 * recognition (its held `ref`, image, and inserted object) — never looked up by text a plugin echoes
 * back — so a plugin can add to what the reviewer sees but cannot remove or overrule any of it.
 */
interface HostRecognitionRecord {
  /** The warnings the host attached to the result: engine agreement, missing scores, validation, import. */
  warnings: RecognitionWarning[];
  reason: string;
  /** The review block the host shows; absent when the recognition returned no MOL block to review. */
  review: RecognitionProposalReview | undefined;
  /** Id of the object the host's own insertion adds, to recognize that insertion when it comes back. */
  objectId: string | undefined;
}

const HOST_RECOGNITION_REASON = "Insert the locally recognized structure after review.";

function hostRecognitionRecord(
  result: Extract<PluginRecognitionResult, { status: "recognized" }>["result"],
  image: PluginProvidedImage,
  hostReview: HostRecognitionReview | undefined
): HostRecognitionRecord {
  const confidenceTier = hostReview
    ? RecognitionConfidenceTierSchema.parse(hostReview.confidenceTier)
    : recognitionConfidenceTierFromScore(result.confidence);
  // The preview is the host's own copy of the recognized bytes, not a string anyone handed back.
  const review = result.proposedMolfile
    ? RecognitionProposalReviewSchema.safeParse({
        sourceImageRef: bytesDataUri(image.mediaType, image.bytes),
        ...(result.proposedSmiles ? { proposedSmiles: result.proposedSmiles } : {}),
        proposedMolfile: result.proposedMolfile,
        confidenceTier,
        ...(result.engine ? { engine: result.engine } : {}),
        ...(result.elapsedMs === undefined ? {} : { elapsedMs: result.elapsedMs })
      })
    : undefined;
  const patch = result.proposedPatch?.patch as { op?: unknown; object?: { id?: unknown } } | undefined;
  return {
    warnings: mergeRecognitionWarnings(result.warnings, result.proposedPatch?.warnings ?? []),
    reason: result.proposedPatch?.reason ?? HOST_RECOGNITION_REASON,
    review: review?.success ? review.data : undefined,
    objectId: patch?.op === "addObject" && typeof patch.object?.id === "string" ? patch.object.id : undefined
  };
}

/**
 * The recognition a proposal WITHOUT a host-held ref describes, among those of its own invocation: the
 * one whose insertion it proposes (same object id), else the one whose image its preview carries, else
 * the only one. `undefined` when the proposal neither carries a review block nor proposes a recognized
 * insertion — an unrelated proposal — or when several recognitions fit and none can be told apart.
 */
function matchHostRecognition(
  recognized: ActiveCommandInvocation["recognizedImages"],
  proposal: NormalizedProposedDocumentPatch
): HostRecognitionRecord | undefined {
  if (recognized.length === 0) return undefined;
  const patch = proposal.patch as { op?: unknown; object?: { id?: unknown } };
  const objectId = patch.op === "addObject" && typeof patch.object?.id === "string" ? patch.object.id : undefined;
  const byObject = objectId === undefined ? undefined : recognized.find((entry) => entry.record.objectId === objectId);
  if (byObject) return byObject.record;
  if (proposal.recognition === undefined) return undefined;
  const previewBytes = dataUriBytes(proposal.recognition.sourceImageRef);
  const byImage = previewBytes ? recognized.filter((entry) => bytesEqual(entry.image.bytes, previewBytes)) : [];
  if (byImage.length === 1) return byImage[0]!.record;
  return recognized.length === 1 ? recognized[0]!.record : undefined;
}

/** The proposal as the reviewer sees it: the host's reason and review block, the host's warnings first,
 *  then any the plugin added that the host had not already given. */
function withHostRecognitionReview(
  proposal: NormalizedProposedDocumentPatch,
  record: HostRecognitionRecord
): NormalizedProposedDocumentPatch {
  const { recognition: _pluginReview, ...rest } = proposal;
  return {
    ...rest,
    reason: record.reason,
    warnings: mergeRecognitionWarnings(record.warnings, proposal.warnings),
    ...(record.review ? { recognition: { ...record.review } } : {})
  };
}

function mergeRecognitionWarnings(
  first: readonly RecognitionWarning[],
  second: readonly RecognitionWarning[]
): RecognitionWarning[] {
  const merged: RecognitionWarning[] = [];
  for (const { code, message } of [...first, ...second]) {
    if (!merged.some((existing) => existing.code === code)) merged.push({ code, message });
  }
  return merged;
}

/** Refuse a recognizer that also declares a permission AGENTS.md §8 forbids it (see
 *  `PermissionsForbiddenToRecognizers`). Runs inside `validateTrustedPluginManifest`, so every
 *  registration path — bundled, installed, fixture, replace — meets it before any state changes. */
function assertRecognizerPermissions(manifest: PluginManifest): void {
  const declared = new Set<PluginPermission>(manifest.permissions);
  if (!RecognitionCapabilityPermissions.every((permission) => declared.has(permission))) return;
  const conflicting = PermissionsForbiddenToRecognizers.filter((permission) => declared.has(permission));
  if (conflicting.length === 0) return;
  throw new PluginPermissionError(
    `Plugin "${manifest.id}" declares the structure-recognition permissions (${RecognitionCapabilityPermissions.join(
      ", "
    )}) together with ${conflicting.map((permission) => `"${permission}"`).join(" and ")}, which a recognizer may not declare: recognized structures are proposal-only and the host alone installs the engine. Remove ${
      conflicting.length === 1 ? "that permission" : "those permissions"
    }, or move deterministic direct writes into a separate plugin.`
  );
}

function isHostHeldRecognitionPatch(patch: NormalizedProposedDocumentPatch["patch"]): boolean {
  return (patch as { op: string }).op === HostHeldRecognitionPatchOp;
}

function proposalReceipt(queued: QueuedProposedPatch): ProposedPatchReceipt {
  const { id, pluginId, status, createdAt, resolvedAt } = queued;
  return { id, pluginId, status, createdAt, ...(resolvedAt === undefined ? {} : { resolvedAt }) };
}

function validateProvidedImage(
  pluginId: string,
  request: NormalizedPluginImageRequest,
  image: PluginProvidedImage
): void {
  if (!request.sources.includes(image.source)) {
    throw new PluginHostError(
      `Image provider for plugin "${pluginId}" returned source "${image.source}", which was not requested.`
    );
  }
  if (image.bytes.byteLength === 0) {
    throw new PluginHostError(`Image provider for plugin "${pluginId}" returned an empty image.`);
  }
  if (image.bytes.byteLength > PluginImageMaxBytes) {
    throw new PluginHostError(
      `Image for plugin "${pluginId}" is ${image.bytes.byteLength} bytes; the host limit is ${PluginImageMaxBytes} bytes (25 MB).`
    );
  }
  if (image.width > PluginImageMaxDimension || image.height > PluginImageMaxDimension) {
    throw new PluginHostError(
      `Image for plugin "${pluginId}" is ${image.width}×${image.height}; each side must be at most ${PluginImageMaxDimension} pixels.`
    );
  }
}

function providedImagesEqual(left: PluginProvidedImage, right: PluginProvidedImage): boolean {
  if (
    left.mediaType !== right.mediaType ||
    left.width !== right.width ||
    left.height !== right.height ||
    left.source !== right.source ||
    left.fileName !== right.fileName
  ) {
    return false;
  }
  return bytesEqual(left.bytes, right.bytes);
}

function bytesEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.byteLength !== right.byteLength) return false;
  for (let index = 0; index < left.byteLength; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

function bytesDataUri(mediaType: string, bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return `data:${mediaType};base64,${btoa(binary)}`;
}

/** The bytes of a base64 `data:` URI, or `undefined` when it is not one. */
function dataUriBytes(uri: string): Uint8Array | undefined {
  const comma = uri.indexOf(",");
  if (!uri.startsWith("data:") || comma < 0 || !uri.slice(0, comma).endsWith(";base64")) return undefined;
  try {
    const binary = atob(uri.slice(comma + 1));
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    return undefined;
  }
}

class ScopedPluginStorage implements PluginStorage {
  constructor(private readonly values: Map<string, unknown>) {}

  async get<T = unknown>(key: string): Promise<T | undefined> {
    assertStorageKey(key);
    return this.values.get(key) as T | undefined;
  }

  async set(key: string, value: unknown): Promise<void> {
    assertStorageKey(key);
    this.values.set(key, value);
  }

  async delete(key: string): Promise<void> {
    assertStorageKey(key);
    this.values.delete(key);
  }

  async listKeys(): Promise<string[]> {
    return Array.from(this.values.keys()).sort();
  }
}

export function validateTrustedPluginManifest(candidate: unknown): PluginManifest {
  const manifest = parsePluginManifest(candidate);
  assertRecognizerPermissions(manifest);
  return manifest;
}

type RequiredCommandDefinition = Omit<CommandDefinition, "requiredPermissions" | "enabled" | "source"> & {
  source: "core" | "plugin";
  requiredPermissions: PluginPermission[];
  enabled: boolean;
};

function normalizeCommandDefinition(definition: CommandDefinition): RequiredCommandDefinition {
  return {
    ...definition,
    source: definition.source ?? "core",
    requiredPermissions: definition.requiredPermissions ?? [],
    enabled: definition.enabled ?? true
  };
}

function assertStorageKey(key: string): void {
  if (key.length === 0) {
    throw new PluginHostError("Plugin storage keys must be non-empty strings.");
  }
}

/** Return a deep-cloned, deeply frozen copy of a selection snapshot: independent per caller and
 *  immutable, so a plugin can neither mutate the host's state nor another caller's result. */
function freezeSelectionSnapshot(snapshot: PluginSelectionSnapshot): PluginSelectionSnapshot {
  return deepFreeze(structuredClone(snapshot));
}

/** Hand out proposals by value, matching the selection/analysis boundaries. Returning the stored
 *  object let a caller flip `status` underneath the queue (so `requirePendingProposal` would then
 *  disagree with the host's own state); a frozen clone makes that mutation fail instead. */
function snapshotProposal(queued: QueuedProposedPatch): QueuedProposedPatch {
  return deepFreeze(structuredClone(queued));
}

/**
 * Freeze an object graph, cycle-safe. The patch interior is deliberately `passthrough()` and
 * `structuredClone`/`postMessage` both preserve cycles, so a plugin can hand the host a self-
 * referencing proposal; without the visited set this recursed until the stack blew, and because the
 * throw escaped `proposePatch`/`listProposedPatches`/`rejectProposedPatch` — which the patch review
 * tray calls during render, with no error boundary above it — untrusted plugin input could take the
 * whole desktop app down and keep doing it after every restart. Same threat class the
 * prototype-pollution guard exists for.
 */
function deepFreeze<T>(value: T, seen: Set<object> = new Set()): T {
  if (value === null || typeof value !== "object") {
    return value;
  }
  const object = value as object;
  if (seen.has(object)) {
    return value;
  }
  // An ArrayBuffer view is a leaf, because the language gives us no lock to put on it: `Object.freeze`
  // THROWS on a view that has elements ("Cannot freeze array buffer views with elements") and so does
  // `Object.seal`. `structuredClone`/`postMessage` preserve typed arrays faithfully, so a proposal
  // carrying image bytes or any binary blob reached here and threw out of the same three entry points
  // the cycle guard above was added for. Returning early also skips `Object.keys`, which lists every
  // index on a typed array — descending would otherwise recurse once per byte.
  if (ArrayBuffer.isView(object)) {
    return value;
  }
  seen.add(object);
  // Freeze before descending: a cycle that reaches this node again is then already frozen and the
  // `seen` check short-circuits it either way.
  Object.freeze(object);
  for (const key of Object.keys(value as Record<string, unknown>)) {
    deepFreeze((value as Record<string, unknown>)[key], seen);
  }
  return value;
}
