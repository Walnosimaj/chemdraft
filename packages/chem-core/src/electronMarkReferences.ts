import type { ChemDraftDocument, DocumentObject, ElectronMarkObject } from "./schemas";
import { hasObjectIdentity, objectIdentity, type ObjectIdentity } from "./objectIdentity";

/** One electron mark, named by its page and its host identity (never by bare id). */
export interface DerivedMarkChange {
  pageId: string;
  markId: string;
  identity: ObjectIdentity;
}

export interface ElectronMarkDerivedChanges {
  /** Marks gone from the document because the atom their anchor names left the same page in the same write. */
  removedWithAtom: DerivedMarkChange[];
  /** Marks whose only change is gaining `atomAssociation: "explicit"` on the same atom link, or on a plain
   * point anchor that gains the mark's own frame center as its point. */
  representationOnly: DerivedMarkChange[];
}

/**
 * Describe the electron-mark changes a write derives rather than authors, from the document before it
 * and after it. Pages are matched by id and marks by host identity on that page, so a same-id mark on
 * another page, or a different object reusing a mark's id, is never listed. Keeps no state.
 */
export function electronMarkDerivedChanges(before: ChemDraftDocument, after: ChemDraftDocument): ElectronMarkDerivedChanges {
  const removedWithAtom: DerivedMarkChange[] = [];
  const representationOnly: DerivedMarkChange[] = [];
  const afterMarks = after.pages.flatMap(page => page.objects.filter(isElectronMark));
  for (const beforePage of before.pages) {
    // A page the write removed counts as an empty page: its marks and atoms are all gone from it.
    const afterObjects = after.pages.find(page => page.id === beforePage.id)?.objects ?? [];
    for (const mark of beforePage.objects) {
      if (!isElectronMark(mark)) continue;
      const identity = objectIdentity(mark);
      const change = { pageId: beforePage.id, markId: mark.id, identity };
      const survivor = afterObjects.find(candidate => isElectronMark(candidate) && hasObjectIdentity(candidate, identity));
      if (survivor) {
        if (survivor !== mark && isElectronMark(survivor) && onlyGainsExplicitFlag(mark, survivor)) representationOnly.push(change);
        continue;
      }
      // A mark that still exists anywhere (moved to another page) was not removed.
      if (afterMarks.some(candidate => hasObjectIdentity(candidate, identity))) continue;
      if (anchoredAtomLeft(mark, beforePage.objects, afterObjects)) removedWithAtom.push(change);
    }
  }
  return { removedWithAtom, representationOnly };
}

function isElectronMark(object: DocumentObject): object is ElectronMarkObject {
  return object.type === "electron-mark";
}

/** The before mark's atom anchor names an atom its molecule held on the before page, and on the after page
 * the anchor's object is either absent or a molecule without that atom. A replacement object of another
 * type (a text or a graphic) under the same id is not an absent object, so the atom is not counted as gone. */
function anchoredAtomLeft(mark: ElectronMarkObject, beforeObjects: readonly DocumentObject[],
  afterObjects: readonly DocumentObject[]): boolean {
  const { anchor } = mark;
  if (anchor.kind !== "atom" || anchor.objectId === undefined || anchor.atomId === undefined) return false;
  const heldBefore = beforeObjects.some(object => object.type === "molecule" && object.id === anchor.objectId &&
    object.atoms.some(atom => atom.id === anchor.atomId));
  return heldBefore && afterObjects.filter(object => object.id === anchor.objectId).every(object =>
    object.type === "molecule" && !object.atoms.some(atom => atom.id === anchor.atomId));
}

function onlyGainsExplicitFlag(before: ElectronMarkObject, after: ElectronMarkObject): boolean {
  if (before.atomAssociation !== undefined || after.atomAssociation !== "explicit") return false;
  const { atomAssociation: _beforeFlag, ...beforeRest } = before;
  const { atomAssociation: _afterFlag, ...afterRest } = after;
  if (before.anchor.kind === "atom") return sameDocumentValue(beforeRest, afterRest);
  if (!isPlainPointAnchor(before.anchor)) return false;
  const center = { x: before.x + before.width / 2, y: before.y + before.height / 2 };
  const { anchor: _beforeAnchor, ...beforeFrame } = beforeRest;
  const { anchor: afterAnchor, ...afterFrame } = afterRest;
  return sameDocumentValue({ kind: "point", point: center }, afterAnchor) && sameDocumentValue(beforeFrame, afterFrame);
}

/** A point anchor that names nothing at all: `{ kind: "point" }`. */
function isPlainPointAnchor(anchor: ElectronMarkObject["anchor"]): boolean {
  return anchor.kind === "point" && Object.entries(anchor).every(([key, value]) => key === "kind" || value === undefined);
}

/** Deep comparison of document data, independent of property order and object identity. Matches
 * plugin-host's `sameDocumentValue` (chem-core cannot import plugin-host). */
function sameDocumentValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (left === null || right === null || typeof left !== "object" || typeof right !== "object") return false;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length &&
      left.every((value, index) => sameDocumentValue(value, right[index]));
  }
  const a = left as Record<string, unknown>;
  const b = right as Record<string, unknown>;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key =>
    Object.prototype.hasOwnProperty.call(b, key) && sameDocumentValue(a[key], b[key]));
}
