import type { Anchor, MoleculeObject, RGroupDisplay, SuperatomMetadata } from "@chemdraft/chem-core";

/**
 * What an attachment point names, in stored order: its kind and the object, atom or bond it is
 * anchored to. Never its `point`: that is an absolute position, which a move or a page translation
 * shifts (`translateDocumentPage`), not identity.
 */
const anchorIdentity = (points: readonly Anchor[]) =>
  points.map((anchor) => [anchor.kind, anchor.objectId ?? null, anchor.atomId ?? null, anchor.bondId ?? null]);

/**
 * A superatom as chemistry: its label, the graph atoms it stands for, its expansion exactly as stored
 * (an imported expansion is V3000 text with coordinates, so the same chemistry rewritten counts as a
 * change) and its attachment points. Never its `warnings`: notes about the source file.
 */
const superatomKey = (superatom: SuperatomMetadata) => JSON.stringify(["superatom", superatom.label, superatom.atomIds ?? null,
  superatom.expandedStructureFormat ?? null, superatom.expandedStructure ?? null, anchorIdentity(superatom.attachmentPoints)]);

/** An R-group as chemistry: its label, its query meaning and its attachment points. Never its `warnings`. */
const rGroupKey = (group: RGroupDisplay) =>
  JSON.stringify(["r-group", group.label, group.querySemantics, anchorIdentity(group.attachmentPoints)]);

/** The entries of `before` and of `after` that no equal entry (by `key`) of the other list matches, each key used once. */
function unmatchedEntries<T>(before: readonly T[], after: readonly T[], key: (entry: T) => string): { lost: T[]; gained: T[] } {
  const beforeKeys = before.map(key);
  const afterKeys = after.map(key);
  const unmatched = (list: readonly T[], listKeys: readonly string[], againstKeys: readonly string[]) => {
    const available = new Map<string, number>();
    for (const entryKey of againstKeys) available.set(entryKey, (available.get(entryKey) ?? 0) + 1);
    return list.filter((_entry, index) => {
      const entryKey = listKeys[index];
      const count = available.get(entryKey) ?? 0;
      if (count === 0) return true;
      available.set(entryKey, count - 1);
      return false;
    });
  };
  return { lost: unmatched(before, beforeKeys, afterKeys), gained: unmatched(after, afterKeys, beforeKeys) };
}

/**
 * Lost or changed entries of one list, then gained ones whose label no lost or changed entry of the
 * same kind has (a changed entry is named once, as changed).
 */
function listChanges<T extends { label: string }>(before: readonly T[], after: readonly T[], key: (entry: T) => string,
  lostDetail: (label: string) => string, gainedDetail: (label: string) => string): string[] {
  if (before === after) return [];
  const { lost, gained } = unmatchedEntries(before, after, key);
  const lostLabels = new Set(lost.map((entry) => entry.label));
  return [
    ...lost.map((entry) => lostDetail(entry.label)),
    ...gained.filter((entry) => !lostLabels.has(entry.label)).map((entry) => gainedDetail(entry.label))
  ];
}

/**
 * The superatom and R-group records of `before` (a molecule that existed before a preserving
 * commit) that `after` (the same molecule after it) does not keep, and the ones it gains: the ends of
 * refusal sentences, superatoms first, then R-groups. Entries are matched in any order, each one at
 * most once. Positions (an attachment point's `point`) and `warnings` are never compared. Empty when
 * both lists are the same arrays or hold the same records. Pure: the commit chemistry guard
 * (`moleculeInvariantChanges`) calls it.
 */
export function moleculeGroupChanges(before: MoleculeObject, after: MoleculeObject): string[] {
  return [
    ...listChanges(before.superatoms, after.superatoms, superatomKey,
      (label) => `its superatom "${label}" would lose or change its expansion, its atoms or its attachment points`,
      (label) => `it would gain superatom "${label}"`),
    ...listChanges(before.rGroups, after.rGroups, rGroupKey,
      (label) => `its R-group "${label}" would lose or change its attachment points or its query meaning`,
      (label) => `it would gain R-group "${label}"`)
  ];
}
