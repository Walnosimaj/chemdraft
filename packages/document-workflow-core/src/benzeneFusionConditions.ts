// What makes a just-fused benzene ring "not a benzene" (job pk-b-02, ChemDraft 1.2.5).
//
// One pure detection function over a molecule and the fused ring's atom ids, in ring order. It names
// each condition with the atom it sits on, so the status line can say what is wrong once at fusion
// time and a later persistent marker can reuse the same predicates. Nothing here is stored: the
// conditions are recomputed from the molecule in hand.
import { isDativeBond, type MoleculeAtom, type MoleculeBond, type MoleculeObject } from "@chemdraft/chem-core";
import { nativeAtomValenceForCharge, nativeBondOrderResolution } from "@chemdraft/layout-engine";

export type BenzeneFusionConditionKind =
  | "overfilled-carbon"
  | "dashed-ring-bond"
  | "ring-heteroatom"
  | "exocyclic-double-bond"
  | "charged-or-radical-carbon"
  | "sp3-carbon";

export type BenzeneFusionCondition = { kind: BenzeneFusionConditionKind; atomId: string };

/** The approved status strings, in the order the first true one is shown. */
export const benzeneFusionConditionPriority: readonly BenzeneFusionConditionKind[] = [
  "overfilled-carbon",
  "dashed-ring-bond",
  "ring-heteroatom",
  "exocyclic-double-bond",
  "charged-or-radical-carbon",
  "sp3-carbon"
];

export const benzeneFusionStatusTexts: Readonly<Record<BenzeneFusionConditionKind | "not-benzene", string>> = {
  "overfilled-carbon": "Fused ring is not benzene: a ring carbon has too many bonds. Check the structure.",
  "dashed-ring-bond": "Fused ring is not benzene: it closes through a dashed (coordination) bond. Check the structure.",
  "ring-heteroatom": "Fused ring is not benzene: it passes through an atom that is not carbon. Check the structure.",
  "exocyclic-double-bond": "Fused ring is not benzene: a ring carbon's double bond points out of the ring. Check the structure.",
  "charged-or-radical-carbon": "Fused ring is not benzene: a charged or radical ring carbon has no double bond. Check the structure.",
  "sp3-carbon": "Fused ring is not benzene: a ring carbon has no double bond (sp3). Check the structure.",
  // Shown when the ring is not a benzene and none of the six above is true (an unknown-order
  // ring bond, a ring that cannot alternate, a triple bond in the ring).
  "not-benzene": "Fused ring is not benzene. Check the structure."
};

type RingCycle = { atomIds: string[]; bondIds: string[] };

function bondsByAtomOf(bonds: readonly MoleculeBond[]): Map<string, MoleculeBond[]> {
  const byAtom = new Map<string, MoleculeBond[]>();
  for (const bond of bonds) {
    const ends = bond.fromAtomId === bond.toAtomId ? [bond.fromAtomId] : [bond.fromAtomId, bond.toAtomId];
    for (const atomId of ends) {
      const list = byAtom.get(atomId);
      if (list) list.push(bond);
      else byAtom.set(atomId, [bond]);
    }
  }
  return byAtom;
}

/** The fused ring's bonds in ring order (bond i joins atom i and atom i+1), or undefined if one is missing. */
export function benzeneFusionRingBonds(molecule: MoleculeObject, ringAtomIds: readonly string[]): MoleculeBond[] | undefined {
  const ring: MoleculeBond[] = [];
  for (let index = 0; index < ringAtomIds.length; index += 1) {
    const a = ringAtomIds[index]!;
    const b = ringAtomIds[(index + 1) % ringAtomIds.length]!;
    const bond = molecule.bonds.find((candidate) =>
      (candidate.fromAtomId === a && candidate.toAtomId === b) || (candidate.fromAtomId === b && candidate.toAtomId === a)
    );
    if (!bond) return undefined;
    ring.push(bond);
  }
  return ring;
}

/**
 * Whether the six ring bonds alternate single and double, three of each. This, not an aromaticity
 * perception, is what "benzene" means here: a cumulene or an aryne never alternates.
 */
export function benzeneFusionRingAlternates(molecule: MoleculeObject, ringAtomIds: readonly string[]): boolean {
  if (ringAtomIds.length !== 6 || new Set(ringAtomIds).size !== 6) return false;
  const bonds = benzeneFusionRingBonds(molecule, ringAtomIds);
  if (!bonds) return false;
  const first = bonds[0]!.order;
  if (first !== "single" && first !== "double") return false;
  return bonds.every((bond, index) => bond.order === (index % 2 === 0 ? first : first === "single" ? "double" : "single"));
}

/** Simple cycles of five and six atoms, each once. */
function smallRings(molecule: MoleculeObject): RingCycle[] {
  const index = new Map(molecule.atoms.map((atom, position) => [atom.id, position]));
  const adjacency = new Map<string, { atomId: string; bondId: string }[]>();
  for (const bond of molecule.bonds) {
    if (bond.fromAtomId === bond.toAtomId) continue;
    adjacency.set(bond.fromAtomId, [...(adjacency.get(bond.fromAtomId) ?? []), { atomId: bond.toAtomId, bondId: bond.id }]);
    adjacency.set(bond.toAtomId, [...(adjacency.get(bond.toAtomId) ?? []), { atomId: bond.fromAtomId, bondId: bond.id }]);
  }
  const rings = new Map<string, RingCycle>();
  const visit = (start: string, atomId: string, atomIds: string[], bondIds: string[]) => {
    for (const edge of adjacency.get(atomId) ?? []) {
      if (edge.atomId === start) {
        if (atomIds.length >= 5 && !bondIds.includes(edge.bondId)) {
          const cycleBondIds = [...bondIds, edge.bondId];
          const key = [...cycleBondIds].sort().join("|");
          if (!rings.has(key)) rings.set(key, { atomIds: [...atomIds], bondIds: cycleBondIds });
        }
        continue;
      }
      if (atomIds.length >= 6 || atomIds.includes(edge.atomId)) continue;
      if ((index.get(edge.atomId) ?? -1) < (index.get(start) ?? -1)) continue;
      visit(start, edge.atomId, [...atomIds, edge.atomId], [...bondIds, edge.bondId]);
    }
  };
  for (const atom of molecule.atoms) visit(atom.id, atom.id, [atom.id], []);
  return [...rings.values()];
}

/**
 * Used by the fusion ranking only (rank 5, job pk-b-02, master ruling (b) as narrowed): the rings
 * whose every atom already carries its π bond inside the ring set (set B): six-membered
 * rings of any element, and five-membered rings with exactly one non-carbon atom that has no double
 * bond (thiophene, pyrrole, furan), each repeatedly dropped while one of its atoms (that lone-pair
 * atom aside) does not have exactly one double bond, or has it in no ring still in the set.
 */
function benzenoidRingBondIds(molecule: MoleculeObject, bondsByAtom: ReadonlyMap<string, MoleculeBond[]>): Set<string> {
  const atomById = new Map(molecule.atoms.map((atom) => [atom.id, atom]));
  const doublesAt = (atomId: string) => (bondsByAtom.get(atomId) ?? []).filter((bond) => bond.order === "double");
  let rings = smallRings(molecule).flatMap((ring) => {
    if (ring.atomIds.length === 6) return [{ ring, exempt: undefined as string | undefined }];
    const heteroAtoms = ring.atomIds.filter((atomId) => atomById.get(atomId)?.element !== "C");
    if (heteroAtoms.length === 1 && doublesAt(heteroAtoms[0]!).length === 0) return [{ ring, exempt: heteroAtoms[0] }];
    return [];
  });
  for (let changed = true; changed;) {
    const ringBondIds = new Set(rings.flatMap(({ ring }) => ring.bondIds));
    const kept = rings.filter(({ ring, exempt }) => ring.atomIds.every((atomId) => {
      if (atomId === exempt) return true;
      const doubles = doublesAt(atomId);
      return doubles.length === 1 && ringBondIds.has(doubles[0]!.id);
    }));
    changed = kept.length !== rings.length;
    rings = kept;
  }
  return new Set(rings.flatMap(({ ring }) => ring.bondIds));
}

/**
 * The conditions that keep a fused six-membered ring from being a benzene, in ring order: for each
 * ring atom, `dashed-ring-bond` when a ring bond at it is a dashed (dative) bond and
 * `ring-heteroatom` when it is not carbon; for each ring carbon, the first that holds of
 * `overfilled-carbon` (its bond orders plus radical marks exceed the valence its charge allows),
 * nothing (a double bond in the fused ring, or two aromatic bonds),
 * `exocyclic-double-bond` (its double bond points elsewhere), `charged-or-radical-carbon`,
 * `sp3-carbon` (every bond single). Reads charge and radicals as atom values only.
 *
 * `exemptBenzenoidDoubles` is for the fusion ranking only (rank 5, fewest ring atoms with a
 * condition): there a carbon whose double bond lies in an older benzenoid or thiophene-type ring
 * counts as having no condition, as in round 7. Job pk-b-02, master ruling (b) as narrowed: the
 * exemption is gone from the status string only, so the committed product does not change.
 */
export function benzeneFusionConditions(
  molecule: MoleculeObject,
  ringAtomIds: readonly string[],
  options: { exemptBenzenoidDoubles?: boolean } = {}
): BenzeneFusionCondition[] {
  const ringIds = [...new Set(ringAtomIds)];
  const ringBonds = benzeneFusionRingBonds(molecule, ringIds) ?? [];
  const ringBondIds = new Set(ringBonds.map((bond) => bond.id));
  const bondsByAtom = bondsByAtomOf(molecule.bonds);
  const atomById = new Map<string, MoleculeAtom>(molecule.atoms.map((atom) => [atom.id, atom]));
  const resolution = nativeBondOrderResolution(molecule.atoms, molecule.bonds);
  let benzenoidBondIds: Set<string> | undefined;
  const conditions: BenzeneFusionCondition[] = [];
  for (const atomId of ringIds) {
    const atom = atomById.get(atomId);
    if (!atom) continue;
    const bonds = bondsByAtom.get(atomId) ?? [];
    if (bonds.some((bond) => ringBondIds.has(bond.id) && isDativeBond(bond))) {
      conditions.push({ kind: "dashed-ring-bond", atomId });
    }
    if (atom.element !== "C") {
      conditions.push({ kind: "ring-heteroatom", atomId });
      continue;
    }
    const used = (resolution.bondOrderUsage.get(atomId) ?? 0) + (atom.markRadicals ?? 0);
    if (used > nativeAtomValenceForCharge("C", atom.formalCharge ?? 0)) {
      conditions.push({ kind: "overfilled-carbon", atomId });
      continue;
    }
    const doubles = bonds.filter((bond) => bond.order === "double");
    if (doubles.some((bond) => ringBondIds.has(bond.id))) continue;
    if (bonds.filter((bond) => bond.order === "aromatic").length >= 2) continue;
    // No exemption for a double bond in an older benzenoid or thiophene ring in the status string
    // (job pk-b-02, master ruling (b)): any ring carbon whose double bond points out of the fused
    // ring names string 4. The ranking alone keeps the round-7 exemption.
    if (doubles.length > 0) {
      if (options.exemptBenzenoidDoubles) {
        benzenoidBondIds ??= benzenoidRingBondIds(molecule, bondsByAtom);
        if (doubles.some((bond) => benzenoidBondIds!.has(bond.id))) continue;
      }
      conditions.push({ kind: "exocyclic-double-bond", atomId });
      continue;
    }
    if ((atom.formalCharge ?? 0) !== 0 || (atom.markRadicals ?? 0) > 0) {
      conditions.push({ kind: "charged-or-radical-carbon", atomId });
      continue;
    }
    if (bonds.every((bond) => bond.order === "single")) {
      conditions.push({ kind: "sp3-carbon", atomId });
    }
  }
  return conditions;
}

/** A benzene: six ring bonds alternating single/double, and no condition at any ring atom. */
export function benzeneFusionIsBenzene(
  molecule: MoleculeObject,
  ringAtomIds: readonly string[],
  conditions: readonly BenzeneFusionCondition[] = benzeneFusionConditions(molecule, ringAtomIds)
): boolean {
  return conditions.length === 0 && benzeneFusionRingAlternates(molecule, ringAtomIds);
}

/**
 * The status line after a benzene fusion: undefined for a benzene, else the first approved string
 * that is true of the ring (the generic one when none of the six specific ones is).
 */
export function benzeneFusionStatusText(
  molecule: MoleculeObject,
  ringAtomIds: readonly string[],
  conditions: readonly BenzeneFusionCondition[] = benzeneFusionConditions(molecule, ringAtomIds)
): string | undefined {
  if (benzeneFusionIsBenzene(molecule, ringAtomIds, conditions)) return undefined;
  const kinds = new Set(conditions.map((condition) => condition.kind));
  const first = benzeneFusionConditionPriority.find((kind) => kinds.has(kind));
  return benzeneFusionStatusTexts[first ?? "not-benzene"];
}
