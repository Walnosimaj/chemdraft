// The acceptance gate of job pk-b-02 (ChemDraft 1.2.5): every bond of a committed fixture set fused
// with benzene through BOTH routes (the ring tool and the A-key hotkey), each fusion checked for the
// seven properties of the master's ruling of 2026-12-12, and every product written to a committed
// product table, so any later change to a product or a status line shows up as a diff of
// fixtures/benzeneFusionSweep.products.json. Every count reported for this job comes from this test.
//
// P1 no frozen bond changed, and no drawn bond changed outside the allowed changes;
// P2 no drawn carbon loses its double bond;
// P3 the committed candidate's invalid-valence count is the minimum over the full enumeration;
// P4 the status line is the first approved string that is true (none for a benzene);
// P5 atoms outside the new ring keep element, charge, radical, neighbours and bond-order sum,
//    except the 1H-phenalene -> pyrene completion (listed below by name);
// P6 benzene is claimed only for six alternating ring bonds;
// P7 the ring tool and the hotkey give identical results;
// and nothing throws or is refused (a bond whose every side is geometrically degenerate places a
// separate ring, as before; those rows are counted as "standalone").
import { beforeAll, expect, it } from "vitest";
import type { MoleculeBond, MoleculeObject } from "@chemdraft/chem-core";
import { isDativeBond } from "@chemdraft/chem-core";
import { benzeneFusionStatusText } from "@chemdraft/document-workflow-core";
import { nativeAtomValenceForCharge, nativeElementFromAtomLabel } from "@chemdraft/layout-engine";
import { installNodeRdkitModuleLoader } from "@chemdraft/rdkit-adapter/node";
import { nativeMoleculeInvalidAtomStates } from "../documentWorkflow";
import {
  canonical,
  fromSmiles,
  fromSmilesWithMolRadical,
  fuse,
  inspect,
  routes,
  statusTexts,
  templateSequence,
  withBond,
  type Fixture,
  type Fusion,
  type Route
} from "./benzeneFusionTestKit";

beforeAll(() => installNodeRdkitModuleLoader());

type Row = { name: string; fixture: Fixture; bondIds?: readonly string[] };

const smilesRows: [string, string][] = [
  ["benzene", "c1ccccc1"],
  ["Kekule benzene", "C1=CC=CC=C1"],
  ["naphthalene", "c1ccc2ccccc2c1"],
  ["anthracene", "c1ccc2cc3ccccc3cc2c1"],
  ["phenanthrene", "c1ccc2c(c1)ccc1ccccc12"],
  ["pyrene", "c1cc2ccc3cccc4ccc(c1)c2c34"],
  ["coronene", "c1cc2ccc3ccc4ccc5cccc6c(c1)c2c3c4c56"],
  ["1-methylnaphthalene", "Cc1cccc2ccccc12"],
  ["1-methylnaphthalene cation", "[CH2+]c1cccc2ccccc12"],
  ["1-methylnaphthalene anion", "[CH2-]c1cccc2ccccc12"],
  ["1H-phenalene", "C1C=Cc2cccc3cccc1c23"],
  ["1,1-dimethylphenalene", "CC1(C)C=Cc2cccc3cccc1c23"],
  ["2,3-dihydro-1H-phenalene", "C1CCc2cccc3cccc1c23"],
  ["1,3-cyclohexadiene", "C1=CC=CCC1"],
  ["1,4-cyclohexadiene", "C1=CCC=CC1"],
  ["cyclohexene", "C1=CCCCC1"],
  ["cyclohexane", "C1CCCCC1"],
  ["p-benzoquinone", "O=C1C=CC(=O)C=C1"],
  ["o-benzoquinone", "O=C1C(=O)C=CC=C1"],
  ["cyclohexanone", "O=C1CCCCC1"],
  ["cyclohexa-2,4-dien-1-one ethyl", "CCC1C=CC=CC1=O"],
  ["thiophene", "c1ccsc1"],
  ["pyrrole", "c1cc[nH]c1"],
  ["furan", "c1ccoc1"],
  ["pyridine", "c1ccncc1"],
  // Fused azaarenes (job pk-b-02, round 9): an old-ring N keeps its double bond on every closure.
  ["quinoline", "c1ccc2ncccc2c1"],
  ["isoquinoline", "c1ccc2cnccc2c1"],
  ["quinazoline", "c1ccc2ncncc2c1"],
  ["acridine", "c1ccc2nc3ccccc3cc2c1"],
  ["phenanthridine", "c1ccc2c(c1)cnc1ccccc12"],
  ["1,8-naphthyridine", "c1cnc2ncccc2c1"],
  ["benzo[h]quinoline", "c1cnc2c(c1)ccc1ccccc12"],
  ["8-methylquinoline", "Cc1cccc2cccnc12"],
  ["4-methylquinoline", "Cc1ccnc2ccccc12"],
  ["acetylene", "C#C"],
  ["propyne", "CC#C"],
  ["phenylacetylene", "C#Cc1ccccc1"],
  ["cyclooctyne", "C1CCC#CCCC1"],
  ["allene", "C=C=C"],
  ["isopropyl carbanion", "C[CH-]C"],
  ["isopropyl cation", "C[CH+]C"],
  ["ethane", "CC"],
  ["ethylene", "C=C"],
  ["butadiene", "C=CC=C"],
  ["2-butene", "CC=CC"],
  ["neopentane", "CC(C)(C)C"],
  ["1,1-dimethylcyclohexane", "CC1(C)CCCCC1"],
  ["norbornene", "C1CC2CC1C=C2"],
  ["toluene", "Cc1ccccc1"],
  ["styrene", "C=Cc1ccccc1"],
  ["methylcyclopentane", "CC1CCCC1"],
  ["3-methylcyclopentene", "CC1CCC=C1"],
  ["methylcycloheptane", "CC1CCCCCC1"],
  ["methylenecycloheptane", "C=C1CCCCCC1"],
  ["2-methylpyrrolidine", "CC1CCCN1"],
  ["2-methyltetrahydropyran", "CC1CCCCO1"],
  ["1,2-dimethylpiperidine", "CN1CCCCC1C"],
  ["2-methyleneazepane", "C=C1CCCCCN1"],
  ["2-methyleneoxepane", "C=C1CCCCCO1"],
  ["2-methylenethiepane", "C=C1CCCCCS1"],
  ["octahydronaphthalene", "C1=CCCC2CCCCC12"],
  ["gamma-terpinene", "CC1=CCC(=CC1)C(C)C"],
  ["butylcyclohexa-1,3-diene", "CCCCC1C=CC=CC1"],
  ["butylquinone", "CCCCC1=CC(=O)C=CC1=O"],
  ["acetophenone", "CC(=O)c1ccccc1"],
  ["methylamine", "CN"],
  ["dimethyl ether", "COC"]
];

function styledRows(): Row[] {
  const kekule = () => fromSmiles("C1=CC=CC=C1");
  const styled = (style: "dashed" | "wedge" | "hashed") => (bond: MoleculeBond): MoleculeBond =>
    ({ ...bond, display: { ...bond.display, bondStyle: style } });
  const methylcyclopentane = fromSmiles("CC1CCCC1");
  const methylBond = methylcyclopentane.molecule.bonds.find((bond) => bond.order === "single" &&
    [bond.fromAtomId, bond.toAtomId].includes("a0"))!;
  return [
    { name: "Kekule benzene b2 stereo either", fixture: withBond(kekule(), "b2", (bond) => ({ ...bond, stereo: "either" })) },
    { name: "Kekule benzene b2 dashed double", fixture: withBond(kekule(), "b2", styled("dashed")) },
    { name: "Kekule benzene b2 wedge double", fixture: withBond(kekule(), "b2", styled("wedge")) },
    { name: "Kekule benzene b2 hashed double", fixture: withBond(kekule(), "b2", styled("hashed")) },
    { name: "Kekule benzene b3 wavy single", fixture: withBond(kekule(), "b3", (bond) => ({ ...bond, display: { ...bond.display, bondStyle: "wavy" } })) },
    { name: "Kekule benzene b1 dashed (dative) single", fixture: withBond(kekule(), "b1", styled("dashed")) },
    { name: "Kekule benzene b1 unknown", fixture: withBond(kekule(), "b1", (bond) => ({ ...bond, order: "unknown" })) },
    { name: "ethane b0 unknown", fixture: withBond(fromSmiles("CC"), "b0", (bond) => ({ ...bond, order: "unknown" })) },
    { name: "cyclohexane b0 unknown", fixture: withBond(fromSmiles("C1CCCCC1"), "b0", (bond) => ({ ...bond, order: "unknown" })) },
    { name: "2-butene b1 stereo either", fixture: withBond(fromSmiles("CC=CC"), "b1", (bond) => ({ ...bond, stereo: "either" })) },
    { name: "methylcyclopentane dashed methyl bond", fixture: withBond(methylcyclopentane, methylBond.id, styled("dashed")) },
    { name: "methylamine dashed C-N", fixture: withBond(fromSmiles("CN"), "b0", styled("dashed")) },
    { name: "1-methylnaphthalene MOL radical", fixture: fromSmilesWithMolRadical("Cc1cccc2ccccc12", 1) }
  ];
}

/** Bonds in exactly one six-membered ring, rightmost first (the acene extension bond). */
function rightmostPerimeterBondId(molecule: MoleculeObject): string {
  const atom = (id: string) => molecule.atoms.find((candidate) => candidate.id === id)!;
  const ringCount = new Map<string, number>();
  const adjacency = new Map<string, { atomId: string; bondId: string }[]>();
  molecule.bonds.forEach((bond) => {
    adjacency.set(bond.fromAtomId, [...(adjacency.get(bond.fromAtomId) ?? []), { atomId: bond.toAtomId, bondId: bond.id }]);
    adjacency.set(bond.toAtomId, [...(adjacency.get(bond.toAtomId) ?? []), { atomId: bond.fromAtomId, bondId: bond.id }]);
  });
  const seen = new Set<string>();
  const visit = (start: string, at: string, atoms: string[], bonds: string[]) => {
    for (const edge of adjacency.get(at) ?? []) {
      if (edge.atomId === start && atoms.length === 6) {
        const key = [...bonds, edge.bondId].sort().join("|");
        if (!seen.has(key)) {
          seen.add(key);
          [...bonds, edge.bondId].forEach((bondId) => ringCount.set(bondId, (ringCount.get(bondId) ?? 0) + 1));
        }
      } else if (atoms.length < 6 && !atoms.includes(edge.atomId)) {
        visit(start, edge.atomId, [...atoms, edge.atomId], [...bonds, edge.bondId]);
      }
    }
  };
  molecule.atoms.forEach((candidate) => visit(candidate.id, candidate.id, [candidate.id], []));
  return molecule.bonds
    .filter((bond) => ringCount.get(bond.id) === 1)
    .map((bond) => ({ bond, x: (atom(bond.fromAtomId).x + atom(bond.toAtomId).x) / 2 }))
    .sort((a, b) => b.x - a.x || a.bond.id.localeCompare(b.bond.id))[0]!.bond.id;
}

/** Template sequences built with the ring tool; each step is one fusion row (its own bond only). */
function sequenceRows(): Row[] {
  const rows: Row[] = [];
  const add = (name: string, bondIds: readonly string[]) => {
    const steps = templateSequence(bondIds);
    bondIds.forEach((bondId, index) => rows.push({ name: `${name} step ${index + 1}`, fixture: steps[index]!, bondIds: [bondId] }));
    return steps[steps.length - 1]!;
  };
  add("coronene consecutive", ["bond_001", "bond_002", "bond_003", "bond_004", "bond_005", "bond_006"]);
  add("coronene alternate", ["bond_001", "bond_003", "bond_005", "bond_002", "bond_004", "bond_006"]);
  add("pyrene 001-003-002", ["bond_001", "bond_003", "bond_002"]);
  // Acenes: naphthalene, anthracene, tetracene, pentacene by the rightmost perimeter bond, then the
  // worm closure on bond_022.
  let acene = templateSequence(["bond_001"]).at(-1)!;
  for (let step = 1; step <= 4; step += 1) {
    const bondId = rightmostPerimeterBondId(acene.molecule);
    rows.push({ name: `acene step ${step + 1}`, fixture: acene, bondIds: [bondId] });
    const fused = fuse("tool", acene.document, acene.molecule, acene.molecule.bonds.find((bond) => bond.id === bondId)!);
    acene = { document: fused.document, molecule: fused.fused! };
  }
  rows.push({ name: "acene worm", fixture: acene, bondIds: ["bond_022"] });
  // Phenanthrene: naphthalene, then the perimeter bond next to a fusion atom of the new ring.
  const naphthalene = templateSequence(["bond_001"]).at(-1)!;
  const degree = (id: string) => naphthalene.molecule.bonds.filter((bond) => bond.fromAtomId === id || bond.toAtomId === id).length;
  const angular = naphthalene.molecule.bonds
    .filter((bond) => (degree(bond.fromAtomId) === 3) !== (degree(bond.toAtomId) === 3))
    .sort((a, b) => b.id.localeCompare(a.id))[0]!;
  rows.push({ name: "phenanthrene from template naphthalene", fixture: naphthalene, bondIds: [angular.id] });
  return rows;
}

/**
 * P5 exception: the 1H-phenalene -> pyrene completion gives the odd system's CH2 its double bond
 * (the closure makes the fused system even, so the aromatic polycycle exists). Rows where an odd
 * phenalene-type system is completed, by name.
 */
const phenaleneCompletionRows = new Set([
  "1H-phenalene",
  "coronene consecutive step 3",
  "coronene consecutive step 5",
  "coronene alternate step 5",
  "coronene alternate step 6",
  "pyrene 001-003-002 step 3"
]);

const bondsAt = (molecule: MoleculeObject, atomId: string) =>
  molecule.bonds.filter((bond) => bond.fromAtomId === atomId || bond.toAtomId === atomId);
const hasPi = (molecule: MoleculeObject, atomId: string) => {
  const bonds = bondsAt(molecule, atomId);
  return bonds.some((bond) => bond.order === "double" || bond.order === "triple") ||
    bonds.filter((bond) => bond.order === "aromatic").length >= 2;
};
const orderSum = (molecule: MoleculeObject, atomId: string) => bondsAt(molecule, atomId).reduce((sum, bond) =>
  sum + (isDativeBond(bond) ? 0 : bond.order === "double" ? 2 : bond.order === "triple" ? 3 : 1), 0);
const frozen = (bond: MoleculeBond) => isDativeBond(bond) || bond.stereo !== undefined ||
  ["dashed", "wedge", "hashed", "wavy"].includes(bond.display?.bondStyle ?? "");
function isRingBond(molecule: MoleculeObject, bond: MoleculeBond): boolean {
  const seen = new Set([bond.fromAtomId]);
  const queue = [bond.fromAtomId];
  for (let index = 0; index < queue.length; index += 1) {
    for (const candidate of molecule.bonds) {
      if (candidate.id === bond.id) continue;
      const other = candidate.fromAtomId === queue[index] ? candidate.toAtomId
        : candidate.toAtomId === queue[index] ? candidate.fromAtomId : undefined;
      if (other && !seen.has(other)) {
        seen.add(other);
        queue.push(other);
      }
    }
  }
  return seen.has(bond.toAtomId);
}
function ringBondsOf(molecule: MoleculeObject, ringAtomIds: readonly string[]): (MoleculeBond | undefined)[] {
  return ringAtomIds.map((a, index) => {
    const b = ringAtomIds[(index + 1) % ringAtomIds.length]!;
    return molecule.bonds.find((bond) => (bond.fromAtomId === a && bond.toAtomId === b) || (bond.fromAtomId === b && bond.toAtomId === a));
  });
}
const alternates = (molecule: MoleculeObject, ringAtomIds: readonly string[]) => {
  const bonds = ringBondsOf(molecule, ringAtomIds);
  return bonds.length === 6 && bonds.every((bond, index) => {
    const next = bonds[(index + 1) % 6];
    return bond && next && ["single", "double"].includes(bond.order) && ["single", "double"].includes(next.order) && bond.order !== next.order;
  });
};
const overValence = (molecule: MoleculeObject, atomId: string) => {
  const atom = molecule.atoms.find((candidate) => candidate.id === atomId)!;
  const element = nativeElementFromAtomLabel(atom.element);
  return element !== undefined &&
    orderSum(molecule, atomId) + (atom.markRadicals ?? 0) > nativeAtomValenceForCharge(element, atom.formalCharge ?? 0);
};

/** JSON with object keys sorted, so deep equality does not depend on key order. */
function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)))
    : item);
}

async function productKey(molecule: MoleculeObject): Promise<string> {
  try {
    const smiles = await canonical(molecule);
    if (smiles && !molecule.bonds.some((bond) => bond.order === "unknown")) return smiles;
  } catch {
    // fall through to the bond signature
  }
  // Unknown-order bonds have no SMILES: record the bond orders instead.
  return `bonds:${molecule.bonds.map((bond) => `${bond.id}=${bond.order}`).join(",")}`;
}

it("benzene fusion sweep: every bond, both routes, properties P1-P7 and the committed product table", async () => {
  const rows: Row[] = [
    ...smilesRows.map(([name, smiles]) => ({ name, fixture: fromSmiles(smiles) })),
    ...styledRows(),
    ...sequenceRows()
  ];
  const violations: Record<string, string[]> = { P1: [], P2: [], P3: [], P4: [], P5: [], P6: [], P7: [], refusedOrThrew: [], enumeration: [] };
  const table: { molecule: string; bond: string; route: Route; product: string; string: string | null }[] = [];
  const totals = {
    molecules: rows.length,
    fusionsPerRoute: 0,
    standalonePerRoute: 0,
    benzene: 0,
    warnings: {} as Record<string, number>,
    withInvalidAtom: 0,
    candidatesEnumerated: 0,
    candidatesDiscarded: 0
  };
  const started = performance.now();
  let fusionCount = 0;

  for (const row of rows) {
    const { document, molecule } = row.fixture;
    const bonds = row.bondIds ? molecule.bonds.filter((bond) => row.bondIds!.includes(bond.id)) : molecule.bonds;
    for (const bond of bonds) {
      const where = `${row.name} ${bond.id}`;
      const byRoute = new Map<Route, { fusion: Fusion; ringAtomIds?: string[] }>();
      for (const route of routes) {
        let fusion: Fusion;
        let inspection: ReturnType<typeof inspect>;
        try {
          fusion = fuse(route, document, molecule, bond);
          inspection = inspect(route, molecule, bond);
        } catch (error) {
          violations.refusedOrThrew!.push(`${where} ${route}: threw ${String(error)}`);
          continue;
        }
        fusionCount += 1;
        const sides = inspection.sides.filter((side) => side !== undefined);
        if (fusion.refused) {
          if (sides.length > 0) violations.refusedOrThrew!.push(`${where} ${route}: refused ${fusion.refusal} with ${sides.length} side(s)`);
          if (route === "tool") totals.standalonePerRoute += 1;
          table.push({ molecule: row.name, bond: bond.id, route, product: "standalone", string: null });
          byRoute.set(route, { fusion });
          continue;
        }
        const fused = fusion.fused!;
        const chosen = inspection.sides[inspection.chosenSide ?? -1];
        if (!chosen) {
          violations.enumeration!.push(`${where} ${route}: committed without an inspected side`);
          continue;
        }
        const ringAtomIds = chosen.ringAtomIds;
        byRoute.set(route, { fusion, ringAtomIds });

        // Enumeration is complete: every assignment of the changeable ring bonds, on every side.
        for (const side of sides) {
          const size = 1 << side.changeableBondIds.length;
          if (side.candidates.length !== size || side.candidates.some((candidate, index) => candidate.mask !== index)) {
            violations.enumeration!.push(`${where} ${route}: ${side.candidates.length} candidates for ${side.changeableBondIds.length} changeable bonds`);
          }
          if (route === "tool") {
            totals.candidatesEnumerated += side.candidates.length;
            totals.candidatesDiscarded += side.candidates.filter((candidate) => candidate.discarded).length;
          }
          // A discarded candidate really breaks the rule it is discarded for.
          side.candidates.forEach((candidate) => {
            if (!candidate.molecule || !candidate.discarded || candidate.discarded === "no-kekule-completion") return;
            const graph = candidate.molecule;
            const holds = candidate.discarded === "drawn-atom-lost-double"
              ? molecule.atoms.some((atom) => hasPi(molecule, atom.id) && !hasPi(graph, atom.id))
              : graph.atoms.some((atom) => {
                if (atom.element !== "C") return false;
                const count = (g: MoleculeObject) => bondsAt(g, atom.id).filter((b) => b.order === "double" || b.order === "triple").length +
                  (bondsAt(g, atom.id).filter((b) => b.order === "aromatic").length >= 2 ? 1 : 0);
                const before = molecule.atoms.some((old) => old.id === atom.id) ? count(molecule) : 0;
                return count(graph) >= 2 && count(graph) > before;
              });
            if (!holds) violations.enumeration!.push(`${where} ${route}: mask ${candidate.mask} discarded (${candidate.discarded}) but the rule holds`);
          });
        }

        // P1: frozen bonds deep-equal; any other drawn bond changes only as allowed.
        for (const old of molecule.bonds) {
          const next = fused.bonds.find((candidate) => candidate.id === old.id);
          if (!next) {
            violations.P1!.push(`${where} ${route}: bond ${old.id} removed`);
            continue;
          }
          if (frozen(old)) {
            if (stableJson(next) !== stableJson(old)) violations.P1!.push(`${where} ${route}: frozen ${old.id} changed`);
            continue;
          }
          if (next.order === old.order) continue;
          // A drawn heteroatom IN the new ring may lose its double bond in a Kekulé move (job
          // pk-b-02, master ruling (a) as narrowed: pyridine's N goes from N=C to N-C when that
          // avoids an invalid atom); a carbon, or a heteroatom in an old ring, may not.
          const mayLosePi = (atomId: string) => ringAtomIds.includes(atomId) &&
            molecule.atoms.find((atom) => atom.id === atomId)?.element !== "C";
          const kekuleMove = ["single", "double"].includes(old.order) && ["single", "double"].includes(next.order) &&
            isRingBond(molecule, old) &&
            [old.fromAtomId, old.toAtomId].every((atomId) => hasPi(molecule, atomId) && (hasPi(fused, atomId) || mayLosePi(atomId)));
          const closureSingle = old.order === "single" && next.order === "double" && !isRingBond(molecule, old) &&
            ringAtomIds.includes(old.fromAtomId) && ringAtomIds.includes(old.toAtomId);
          const phenalene = phenaleneCompletionRows.has(row.name) &&
            [old.fromAtomId, old.toAtomId].some((atomId) => !hasPi(molecule, atomId));
          if (!kekuleMove && !closureSingle && !phenalene) {
            violations.P1!.push(`${where} ${route}: ${old.id} ${old.order} -> ${next.order} outside the allowed changes`);
          }
        }

        // P2: no drawn carbon that had a double bond ends without one.
        molecule.atoms.filter((atom) => atom.element === "C" && hasPi(molecule, atom.id) && !hasPi(fused, atom.id))
          .forEach((atom) => violations.P2!.push(`${where} ${route}: ${atom.id} lost its double bond`));

        // P3: invalid-valence count minimal over every kept candidate of every side.
        const invalid = (graph: MoleculeObject) => nativeMoleculeInvalidAtomStates(graph).length;
        const committedInvalid = invalid(fused);
        const minimum = Math.min(...sides.flatMap((side) => side.candidates)
          .filter((candidate) => candidate.molecule && !candidate.discarded)
          .map((candidate) => invalid(candidate.molecule!)));
        if (committedInvalid !== minimum) violations.P3!.push(`${where} ${route}: ${committedInvalid} invalid, minimum ${minimum}`);
        if (route === "tool" && committedInvalid > invalid(molecule)) totals.withInvalidAtom += 1;

        // P4: the first true approved string, none for a benzene.
        const shown = fusion.fusionWarning;
        if (shown !== benzeneFusionStatusText(fused, ringAtomIds)) {
          violations.P4!.push(`${where} ${route}: shown ${shown} but the conditions give ${benzeneFusionStatusText(fused, ringAtomIds)}`);
        }
        const ringBonds = ringBondsOf(fused, ringAtomIds);
        const ringCarbons = ringAtomIds.filter((atomId) => fused.atoms.find((atom) => atom.id === atomId)?.element === "C");
        const truth = {
          overfilled: ringCarbons.some((atomId) => overValence(fused, atomId)),
          dashed: ringBonds.some((ringBond) => ringBond && isDativeBond(ringBond)),
          heteroatom: ringCarbons.length < ringAtomIds.length
        };
        const firstExact = truth.overfilled ? statusTexts.overfilled : truth.dashed ? statusTexts.dashed
          : truth.heteroatom ? statusTexts.heteroatom : undefined;
        const ringBondIds = new Set(ringBonds.map((ringBond) => ringBond?.id));
        const predicate: Record<string, boolean> = {
          [statusTexts.overfilled]: truth.overfilled,
          [statusTexts.dashed]: truth.dashed,
          [statusTexts.heteroatom]: truth.heteroatom,
          [statusTexts.exocyclic]: ringCarbons.some((atomId) => bondsAt(fused, atomId).some((b) => b.order === "double" && !ringBondIds.has(b.id))),
          [statusTexts.charged]: ringCarbons.some((atomId) => {
            const atom = fused.atoms.find((candidate) => candidate.id === atomId)!;
            return ((atom.formalCharge ?? 0) !== 0 || (atom.markRadicals ?? 0) > 0) && !bondsAt(fused, atomId).some((b) => b.order === "double");
          }),
          [statusTexts.sp3]: ringCarbons.some((atomId) => bondsAt(fused, atomId).every((b) => b.order === "single")),
          [statusTexts.generic]: !alternates(fused, ringAtomIds) || firstExact !== undefined
        };
        if (shown === undefined) {
          if (firstExact !== undefined || !alternates(fused, ringAtomIds)) violations.P4!.push(`${where} ${route}: no warning on a non-benzene`);
        } else {
          if (!predicate[shown]) violations.P4!.push(`${where} ${route}: "${shown}" is not true`);
          if (firstExact !== undefined && shown !== firstExact) violations.P4!.push(`${where} ${route}: "${shown}" shown before "${firstExact}"`);
        }

        // P5: outside the new ring nothing changes but Kekulé positions (and the phenalene CH2).
        const ring = new Set(ringAtomIds);
        for (const atom of molecule.atoms) {
          if (ring.has(atom.id)) continue;
          const after = fused.atoms.find((candidate) => candidate.id === atom.id);
          const neighbours = (graph: MoleculeObject) => bondsAt(graph, atom.id)
            .map((b) => b.fromAtomId === atom.id ? b.toAtomId : b.fromAtomId).sort().join(",");
          const same = after && after.element === atom.element && (after.formalCharge ?? 0) === (atom.formalCharge ?? 0) &&
            (after.markRadicals ?? 0) === (atom.markRadicals ?? 0) && neighbours(fused) === neighbours(molecule);
          const sumKept = orderSum(fused, atom.id) === orderSum(molecule, atom.id);
          const phenalene = phenaleneCompletionRows.has(row.name) && !hasPi(molecule, atom.id) &&
            orderSum(fused, atom.id) === orderSum(molecule, atom.id) + 1;
          if (!same || (!sumKept && !phenalene)) violations.P5!.push(`${where} ${route}: outside atom ${atom.id} changed`);
        }

        // P6: benzene claimed only for six alternating ring bonds.
        if (shown === undefined && !alternates(fused, ringAtomIds)) violations.P6!.push(`${where} ${route}: benzene without alternation`);

        if (route === "tool") {
          totals.fusionsPerRoute += 1;
          if (shown === undefined) totals.benzene += 1;
          else totals.warnings[shown] = (totals.warnings[shown] ?? 0) + 1;
        }
        table.push({ molecule: row.name, bond: bond.id, route, product: await productKey(fused), string: shown ?? null });
      }

      // P7: tool and hotkey identical.
      const tool = byRoute.get("tool");
      const hotkey = byRoute.get("hotkey");
      const signature = (entry?: { fusion: Fusion }) => entry && JSON.stringify({
        refused: entry.fusion.refused,
        warning: entry.fusion.fusionWarning,
        atoms: entry.fusion.fused?.atoms.map((atom) => [atom.id, atom.element, atom.formalCharge, atom.markRadicals]),
        bonds: entry.fusion.fused?.bonds.map((b) => [b.id, b.fromAtomId, b.toAtomId, b.order, b.stereo, b.display?.bondStyle])
      });
      if (signature(tool) !== signature(hotkey)) violations.P7!.push(`${where}: tool and hotkey differ`);
    }
  }
  const elapsed = performance.now() - started;

  expect(violations).toEqual({ P1: [], P2: [], P3: [], P4: [], P5: [], P6: [], P7: [], refusedOrThrew: [], enumeration: [] });
  // Sane performance: the whole sweep (both routes, the inspection and the checks) stays well
  // under 20 ms per fusion on a laptop.
  expect(elapsed / fusionCount).toBeLessThan(20);
  const lines = table.map((entry) => `    ${JSON.stringify(entry)}`);
  const text = `{\n  "totals": ${JSON.stringify(totals)},\n  "rows": [\n${lines.join(",\n")}\n  ]\n}\n`;
  await expect(text).toMatchFileSnapshot("./fixtures/benzeneFusionSweep.products.json");
}, 300_000);
