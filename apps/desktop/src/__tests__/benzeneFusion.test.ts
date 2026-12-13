// Fusing a benzene ring onto a bond (the ring tool clicked on a bond, or the benzene hotkey on a
// hovered bond) may re-pair double bonds in the aromatic system it joins or completes. Other
// existing rings keep their bond orders. Fusion used to re-choose double bonds in every
// six-membered carbon ring with two or more double bonds, turning cyclohexadienes into benzenes
// and overfilling carbonyl carbons in quinones and dienones.
import { beforeAll, describe, expect, it } from "vitest";
import type { ChemDraftDocument, MoleculeBond, MoleculeObject } from "@chemdraft/chem-core";
import { moleculeSmiles } from "@chemdraft/document-workflow-core";
import { depictSmiles2D } from "@chemdraft/ocl-adapter";
import { computeStructureIdentifiers } from "@chemdraft/rdkit-adapter/identifiers";
import { installNodeRdkitModuleLoader } from "@chemdraft/rdkit-adapter/node";
import {
  applyNativeTemplatePlacementPlan,
  applyNativeTemplateToolAtTarget,
  copyAsMolfile,
  createPhase4Document,
  insertSmilesMolecule,
  nativeMoleculeInvalidAtomStates,
  nativeRingHotkeyFuseAtBondTarget,
  nativeTemplatePlacementResult,
  type NativeMoleculeDeleteTarget
} from "../documentWorkflow";

beforeAll(() => installNodeRdkitModuleLoader());

const canonical = (graph: MoleculeObject) => moleculeSmiles(graph, 0, [], computeStructureIdentifiers);

function moleculeById(document: ChemDraftDocument, id: string): MoleculeObject {
  const molecule = document.pages[0]?.objects.find((object): object is MoleculeObject =>
    object.id === id && object.type === "molecule"
  );
  if (!molecule) throw new Error(`molecule ${id} missing`);
  return molecule;
}

function fromSmiles(smiles: string): { document: ChemDraftDocument; molecule: MoleculeObject } {
  const document = insertSmilesMolecule(
    createPhase4Document(`Benzene fusion ${smiles}`),
    { x: 400, y: 400 },
    depictSmiles2D(smiles),
    smiles
  );
  const molecule = document.pages[0]?.objects.find((object): object is MoleculeObject => object.type === "molecule");
  if (!molecule) throw new Error(`no molecule for ${smiles}`);
  return { document, molecule };
}

async function canonicalOfSmiles(smiles: string): Promise<{ smiles: string; formula: string | undefined }> {
  const { molecule } = fromSmiles(smiles);
  return { smiles: await canonical(molecule), formula: molecule.chemistry?.formula };
}

function degree(molecule: MoleculeObject, atomId: string): number {
  return molecule.bonds.filter((bond) => bond.fromAtomId === atomId || bond.toAtomId === atomId).length;
}

function neighbours(molecule: MoleculeObject, atomId: string): string[] {
  return molecule.bonds.flatMap((bond) =>
    bond.fromAtomId === atomId ? [bond.toAtomId] : bond.toAtomId === atomId ? [bond.fromAtomId] : []
  );
}

function bondTarget(molecule: MoleculeObject, bond: MoleculeBond): NativeMoleculeDeleteTarget {
  return {
    objectId: molecule.id,
    kind: "bond",
    bondId: bond.id,
    fromAtomId: bond.fromAtomId,
    toAtomId: bond.toAtomId,
    distanceToPointer: 0
  } as NativeMoleculeDeleteTarget;
}

/** The end bond of the molecule's only n-butyl chain: CH3–CH2. */
function butylEndBond(molecule: MoleculeObject): MoleculeBond {
  const bonds = molecule.bonds.filter((bond) => {
    const ends = [bond.fromAtomId, bond.toAtomId];
    return ends.some((id) => degree(molecule, id) === 1) && ends.some((id) => degree(molecule, id) === 2);
  });
  expect(bonds).toHaveLength(1);
  return bonds[0]!;
}

/** An isopropyl CH–CH3 bond: a methyl whose neighbour carries a second methyl. */
function isopropylMethylBond(molecule: MoleculeObject, excludedBondId?: string): MoleculeBond {
  const bond = molecule.bonds.find((candidate) => {
    if (candidate.id === excludedBondId) return false;
    const methyl = [candidate.fromAtomId, candidate.toAtomId].find((id) => degree(molecule, id) === 1);
    const other = methyl === candidate.fromAtomId ? candidate.toAtomId : candidate.fromAtomId;
    return methyl !== undefined &&
      neighbours(molecule, other).filter((id) => id !== methyl && degree(molecule, id) === 1).length === 1;
  });
  if (!bond) throw new Error("no isopropyl bond");
  return bond;
}

/** A page point on the side of the bond facing away from the molecule, as a user would click. */
function outsidePoint(molecule: MoleculeObject, bond: MoleculeBond) {
  const from = molecule.atoms.find((atom) => atom.id === bond.fromAtomId)!;
  const to = molecule.atoms.find((atom) => atom.id === bond.toAtomId)!;
  const mid = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  const centre = molecule.atoms.reduce(
    (sum, atom) => ({ x: sum.x + atom.x / molecule.atoms.length, y: sum.y + atom.y / molecule.atoms.length }),
    { x: 0, y: 0 }
  );
  let away = { x: mid.x - centre.x, y: mid.y - centre.y };
  if (Math.hypot(away.x, away.y) < 1e-3) away = { x: -(to.y - from.y), y: to.x - from.x };
  const length = Math.hypot(away.x, away.y);
  return { x: mid.x + (away.x / length) * 6, y: mid.y + (away.y / length) * 6 };
}

type Route = "tool" | "hotkey";
type Fusion = {
  fused?: MoleculeObject;
  refused: boolean;
  refusal?: ReturnType<typeof nativeRingHotkeyFuseAtBondTarget>["refusal"];
  document: ChemDraftDocument;
  /** The status line a fusion shows when its ring is not a benzene (job pk-b-02). */
  fusionWarning?: string;
};

function fuse(route: Route, document: ChemDraftDocument, molecule: MoleculeObject, bond: MoleculeBond): Fusion {
  const target = bondTarget(molecule, bond);
  if (route === "hotkey") {
    const result = nativeRingHotkeyFuseAtBondTarget(document, target, "benzene");
    return result.refusal
      ? { refused: true, refusal: result.refusal, document: result.document }
      : { refused: false, document: result.document, fused: moleculeById(result.document, molecule.id), fusionWarning: result.fusionWarning };
  }
  const point = outsidePoint(molecule, bond);
  const { plan, refusal } = nativeTemplatePlacementResult(document, { point, target }, "benzene");
  const next = plan ? applyNativeTemplatePlacementPlan(document, plan) : document;
  if (plan?.kind !== "fuse-bond" && plan?.kind !== "fused-closure") {
    return { refused: true, refusal, document: next };
  }
  return { refused: false, document: next, fused: moleculeById(next, molecule.id), fusionWarning: plan.fusionWarning };
}

// The approved status strings of job pk-b-02, in the order the first true one is shown.
const fusionStatus = {
  overfilled: "Fused ring is not benzene: a ring carbon has too many bonds. Check the structure.",
  dashed: "Fused ring is not benzene: it closes through a dashed (coordination) bond. Check the structure.",
  heteroatom: "Fused ring is not benzene: it passes through an atom that is not carbon. Check the structure.",
  exocyclic: "Fused ring is not benzene: a ring carbon's double bond points out of the ring. Check the structure.",
  charged: "Fused ring is not benzene: a charged or radical ring carbon has no double bond. Check the structure.",
  sp3: "Fused ring is not benzene: a ring carbon has no double bond (sp3). Check the structure.",
  generic: "Fused ring is not benzene. Check the structure."
} as const;

function expectExistingBondOrdersKept(
  before: MoleculeObject,
  after: MoleculeObject,
  aromaticBondIds: ReadonlySet<string> = new Set(),
  mayBecomeDouble: ReadonlySet<string> = new Set()
) {
  before.bonds.forEach((bond) => {
    if (aromaticBondIds.has(bond.id)) return;
    const order = after.bonds.find((candidate) => candidate.id === bond.id)?.order;
    if (mayBecomeDouble.has(bond.id) && bond.order === "single" && order === "double") return;
    expect(order, `bond ${bond.id}`).toBe(bond.order);
  });
}

/**
 * Existing bond orders are preserved except for Kekulé re-pairing in `aromaticBondIds` and
 * single bonds in `mayBecomeDouble` that become double. Each new-ring atom carries one double
 * bond. With `overfilled`, fusion atoms can carry more than one and valence diagnostics are
 * left to the caller.
 */
function expectOnlyNewRingAdded(
  before: MoleculeObject,
  after: MoleculeObject,
  target: MoleculeBond,
  aromaticBondIds: ReadonlySet<string> = new Set(),
  options: { overfilled?: boolean; mayBecomeDouble?: ReadonlySet<string> } = {}
) {
  const newAtomIds = new Set(after.atoms.filter((atom) => !before.atoms.some((old) => old.id === atom.id)).map((atom) => atom.id));
  // Four new atoms, or three when the ring closed onto an existing atom.
  expect([3, 4]).toContain(newAtomIds.size);
  // Fusion atoms include the two endpoints of the clicked bond and any atom the ring closes on.
  const fusionAtomIds = new Set([
    target.fromAtomId,
    target.toAtomId,
    ...after.bonds
      .filter((bond) => newAtomIds.has(bond.fromAtomId) !== newAtomIds.has(bond.toAtomId))
      .flatMap((bond) => [bond.fromAtomId, bond.toAtomId])
      .filter((id) => !newAtomIds.has(id))
  ]);
  expect(fusionAtomIds.size).toBe(6 - newAtomIds.size);
  expectExistingBondOrdersKept(before, after, aromaticBondIds, options.mayBecomeDouble);
  [...newAtomIds, ...fusionAtomIds].forEach((atomId) => {
    const doubles = after.bonds.filter((bond) =>
      bond.order === "double" && (bond.fromAtomId === atomId || bond.toAtomId === atomId)
    );
    if (options.overfilled && fusionAtomIds.has(atomId)) {
      expect(doubles.length, `atom ${atomId} double bonds`).toBeGreaterThanOrEqual(1);
    } else {
      expect(doubles, `atom ${atomId} double bonds`).toHaveLength(1);
    }
  });
  if (!options.overfilled) {
    expect(nativeMoleculeInvalidAtomStates(after)).toEqual([]);
  }
}

const routes: Route[] = ["tool", "hotkey"];

it("rejects a doubled cyclohexadiene fusion bond even when overfill is allowed", () => {
  const { document, molecule } = fromSmiles("C1=CC=CCC1");
  const alkeneAtomIds = new Set(molecule.bonds.filter((bond) => bond.order === "double")
    .flatMap((bond) => [bond.fromAtomId, bond.toAtomId]));
  const target = molecule.bonds.find((bond) => bond.order === "single" &&
    alkeneAtomIds.has(bond.fromAtomId) && alkeneAtomIds.has(bond.toAtomId))!;
  const { fused } = fuse("tool", document, molecule, target);
  expect(fused).toBeDefined();
  const changed: MoleculeObject = {
    ...fused!,
    bonds: fused!.bonds.map((bond) => bond.id === target.id ? { ...bond, order: "double" } : bond)
  };
  expect(() => expectOnlyNewRingAdded(molecule, changed, target, new Set(), { overfilled: true }))
    .toThrow(`bond ${target.id}`);
});

describe.each(routes)("benzene fused onto a bond (%s route)", (route) => {
  const sideChainRows = [
    { name: "1,3-cyclohexadiene with a butyl chain", smiles: "CCCCC1C=CC=CC1", product: "c1ccc(CCC2C=CC=CC2)cc1", formula: "C14H16" },
    { name: "1,4-cyclohexadiene with a butyl chain", smiles: "CCCCC1C=CCC=C1", product: "c1ccc(CCC2C=CCC=C2)cc1", formula: "C14H16" },
    { name: "a partly saturated tricycle", smiles: "CCCCC1CCC2=CC=C3CCCCC3C2C1", product: "c1ccc(CCC2CCC3=CC=C4CCCCC4C3C2)cc1" },
    { name: "a quinone", smiles: "CCCCC1=CC(=O)C=CC1=O", product: "c1ccc(CCC2=CC(=O)C=CC2=O)cc1" },
    { name: "a dienone", smiles: "CCCCC1CC2C=CC(=O)C=C2CC1", product: "c1ccc(CCC2CC3C=CC(=O)C=C3CC2)cc1" }
  ];

  it("leaves cyclohexa-2,4-dien-1-one untouched when benzene is fused onto its ethyl arm", async () => {
    // The old re-pairing gave the dienone ring a third double bond and a pentavalent C=O carbon.
    const { document, molecule } = fromSmiles("CCC1C=CC=CC1=O");
    const target = butylEndBond(molecule);
    const result = fuse(route, document, molecule, target);

    expect(result.refused).toBe(false);
    const fused = result.fused!;
    const expected = await canonicalOfSmiles("O=C1C=CC=CC1c1ccccc1");
    expect(await canonical(fused)).toBe(expected.smiles);
    expect(fused.chemistry?.formula).toBe("C12H10O");
    expectOnlyNewRingAdded(molecule, fused, target);
  });

  it.each(sideChainRows)("leaves $name untouched when benzene is fused onto the chain end", async (row) => {
    const { document, molecule } = fromSmiles(row.smiles);
    const beforeSmiles = await canonical(molecule);
    const target = butylEndBond(molecule);
    const result = fuse(route, document, molecule, target);

    expect(result.refused).toBe(false);
    const fused = result.fused!;
    const expected = await canonicalOfSmiles(row.product);
    expect(await canonical(fused)).toBe(expected.smiles);
    expect(fused.chemistry?.formula).toBe(expected.formula);
    if (row.formula) expect(fused.chemistry?.formula).toBe(row.formula);
    expectOnlyNewRingAdded(molecule, fused, target);
    expect(result.fusionWarning).toBeUndefined();
    // The original molecule's canonical SMILES did not change shape either (sanity: the input is
    // what the row says).
    expect(beforeSmiles).toBe((await canonicalOfSmiles(row.smiles)).smiles);
  });

  it("fuses benzene across gamma-terpinene's isopropyl CH–CH3 and leaves the diene ring alone", async () => {
    // The hexagon on the isopropyl CH–CH3 bond closes onto the isopropyl's other methyl, so the
    // isopropyl group becomes the new benzene's ipso carbon and two ortho carbons: a phenyl on
    // the intact cyclohexa-1,4-diene. The old code also turned the diene into a toluene ring
    // (4-methylbiphenyl).
    const { document, molecule } = fromSmiles("CC1=CCC(=CC1)C(C)C");
    const target = isopropylMethylBond(molecule);
    const result = fuse(route, document, molecule, target);

    expect(result.refused).toBe(false);
    const fused = result.fused!;
    const expected = await canonicalOfSmiles("CC1=CCC(c2ccccc2)=CC1");
    expect(await canonical(fused)).toBe(expected.smiles);
    expect(fused.chemistry?.formula).toBe("C13H14");
    // The closure reused the CH–CH3 bond to the other methyl; it becomes one of the new ring's
    // double bonds. Every other existing bond keeps its order.
    const reusedBond = isopropylMethylBond(molecule, target.id);
    const mayBecomeDouble = new Set([reusedBond.id]);
    expectOnlyNewRingAdded(molecule, fused, target, new Set(), { mayBecomeDouble });
    expect(fused.bonds.find((bond) => bond.id === reusedBond.id)?.order).toBe("double");
    expect(fused.bonds.find((bond) => bond.id === target.id)?.order).toBe("single");
    expect(result.fusionWarning).toBeUndefined();
  });

  it("fuses benzene onto each 1,3-cyclohexadiene ring bond without rewriting the diene", async () => {
    const { document, molecule } = fromSmiles("C1=CC=CCC1");
    const dihydronaphthalene = await canonicalOfSmiles("C1Cc2ccccc2C=C1");
    const naphthalene = await canonicalOfSmiles("c1ccc2ccccc2c1");
    const hasDouble = (atomId: string) => molecule.bonds.some((bond) =>
      bond.order === "double" && (bond.fromAtomId === atomId || bond.toAtomId === atomId)
    );

    for (const bond of molecule.bonds) {
      const result = fuse(route, document, molecule, bond);
      const sp2Ends = [bond.fromAtomId, bond.toAtomId].filter(hasDouble).length;
      if (bond.order === "double") {
        // On a ring C=C the double bond is shared: 1,2-dihydronaphthalene, diene kept.
        expect(result.refused, `bond ${bond.id}`).toBe(false);
        expect(await canonical(result.fused!)).toBe(dihydronaphthalene.smiles);
        expect(result.fused!.chemistry?.formula).toBe("C10H10");
        expectOnlyNewRingAdded(molecule, result.fused!, bond);
      } else if (sp2Ends === 0) {
        // Onto the CH2–CH2 bond: both CH2 become aromatic ring carbons and the old ring's two
        // C=C bonds, untouched, complete a naphthalene Kekulé structure.
        expect(result.refused, `bond ${bond.id}`).toBe(false);
        expect(await canonical(result.fused!)).toBe(naphthalene.smiles);
        expect(result.fused!.chemistry?.formula).toBe("C10H8");
        expectOnlyNewRingAdded(molecule, result.fused!, bond);
      } else {
        // A fusion atom already carries a ring C=C outside the new ring that is not part of an
        // aromatic ring: the new ring cannot be a benzene without moving the diene's double
        // bonds. Changed by job pk-b-02: the diene keeps its bonds and no carbon gains a second
        // double bond (it used to overfill a fusion carbon silently); every valence stays valid
        // and the status line names the exocyclic double bond. Between the two C=C bonds (b1) the
        // drawn carbons keep their doubles; next to one (b3, b5) the drawn CH2 takes the ring
        // double bond and an added carbon stays sp3 (a tie the template order breaks).
        expect(result.refused, `bond ${bond.id}`).toBe(false);
        const fused = result.fused!;
        expectExistingBondOrdersKept(molecule, fused);
        expect(nativeMoleculeInvalidAtomStates(fused), `bond ${bond.id}`).toEqual([]);
        expect(result.fusionWarning, `bond ${bond.id}`).toBe(fusionStatus.exocyclic);
        const product = sp2Ends === 2 ? "C1=c2ccccc2=CCC1" : "C1=CCC2=CC=CCC2=C1";
        expect(await canonical(fused), `bond ${bond.id}`).toBe((await canonicalOfSmiles(product)).smiles);
      }
    }
  });

  it.each([
    {
      name: "o-benzoquinone",
      smiles: "O=C1C(=O)C=CC=C1",
      doubleBondProduct: "O=C1C(=O)c2ccccc2C=C1",
      betweenDoubleBondsProduct: "O=C1C(=O)C=C2C=CC=CC2=C1"
    },
    {
      name: "p-benzoquinone",
      smiles: "O=C1C=CC(=O)C=C1",
      doubleBondProduct: "O=C1C=CC(=O)c2ccccc12",
      betweenDoubleBondsProduct: undefined
    }
  ])("fuses benzene onto each $name ring bond without rewriting the quinone", async (row) => {
    const { document, molecule } = fromSmiles(row.smiles);
    const ringBonds = molecule.bonds.filter((bond) =>
      atomElement(molecule, bond.fromAtomId) === "C" && atomElement(molecule, bond.toAtomId) === "C"
    );
    expect(ringBonds).toHaveLength(6);
    const alkeneAtomIds = new Set(ringBonds.filter((bond) => bond.order === "double")
      .flatMap((bond) => [bond.fromAtomId, bond.toAtomId]));

    for (const bond of ringBonds) {
      const result = fuse(route, document, molecule, bond);
      const fused = result.fused ?? moleculeById(result.document, molecule.id);
      const betweenDoubleBonds = alkeneAtomIds.has(bond.fromAtomId) && alkeneAtomIds.has(bond.toAtomId);
      const product = bond.order === "double" ? row.doubleBondProduct
        : betweenDoubleBonds ? row.betweenDoubleBondsProduct : undefined;
      if (product === undefined) {
        expectExistingBondOrdersKept(molecule, fused);
        // Job pk-b-02: every other ring C–C bond touches a C=O carbon, and the hexagon there closes
        // through the oxygen, which the status line names.
        expect(result.fusionWarning, `bond ${bond.id}`).toBe(fusionStatus.heteroatom);
        continue;
      }
      const smiles = await canonical(fused);
      const invalidAtoms = nativeMoleculeInvalidAtomStates(fused);
      const context = `bond ${bond.id} ${JSON.stringify({ smiles, formula: fused.chemistry?.formula, invalidAtoms })}`;
      expect(result.refused, context).toBe(false);
      expect(smiles, context).toBe((await canonicalOfSmiles(product)).smiles);
      expect(fused.chemistry?.formula, context).toBe("C10H6O2");
      expect(invalidAtoms, context).toEqual([]);
      expectOnlyNewRingAdded(molecule, fused, bond);
      // Job pk-b-02: on a C=C the ring is a benzene (no warning); between o-benzoquinone's C=C
      // bonds both fusion carbons keep their double bond in the quinone ring, which now warns.
      expect(result.fusionWarning, context).toBe(bond.order === "double" ? undefined : fusionStatus.exocyclic);
    }
  });

  it("closes benzene onto octahydronaphthalene without giving its alkene carbon a second double bond", async () => {
    const { document, molecule } = fromSmiles("C1=CCCC2CCCCC12");
    const alkene = molecule.bonds.find((bond) => bond.order === "double")!;
    const alkeneAtomIds = new Set([alkene.fromAtomId, alkene.toAtomId]);
    const targets = molecule.bonds.filter((bond) => {
      const ends = [bond.fromAtomId, bond.toAtomId];
      return ends.some((id) => alkeneAtomIds.has(id) && degree(molecule, id) === 2) &&
        ends.some((id) => degree(molecule, id) === 3);
    });
    expect(targets).toHaveLength(1);
    const target = targets[0]!;
    const alkeneCarbon = alkeneAtomIds.has(target.fromAtomId) ? target.fromAtomId : target.toAtomId;
    const result = fuse(route, document, molecule, target);
    expect(result.refused).toBe(false);
    const fused = result.fused!;
    const newAtoms = fused.atoms.length - molecule.atoms.length;
    const doubles = fused.bonds.filter((bond) => bond.order === "double" &&
      (bond.fromAtomId === alkeneCarbon || bond.toAtomId === alkeneCarbon));
    const smiles = await canonical(fused);
    const invalidAtoms = nativeMoleculeInvalidAtomStates(fused);
    const observed = { newAtoms, smiles, formula: fused.chemistry?.formula, invalidAtoms, doubleBondsAtAlkeneCarbon: doubles.length };
    const context = JSON.stringify(observed);
    expect(newAtoms, context).toBe(3);
    expect(doubles, context).toHaveLength(1);
    expect(invalidAtoms, context).toEqual([]);
    expect(smiles, context).toBe((await canonicalOfSmiles("C1=C2C=CC=C3CCCC(CC1)C23")).smiles);
    expect(fused.chemistry?.formula, context).toBe("C13H16");
    expectExistingBondOrdersKept(molecule, fused);
    // Job pk-b-02: the product is unchanged, and the status line now says the alkene carbon's
    // double bond points out of the fused ring (it used to be silent).
    expect(result.fusionWarning, context).toBe(fusionStatus.exocyclic);
  });

  it("still fuses benzene onto benzene as naphthalene", async () => {
    for (const bondIndex of [0, 1]) {
      const { document, molecule } = fromSmiles("c1ccccc1");
      const bond = molecule.bonds[bondIndex]!;
      const result = fuse(route, document, molecule, bond);
      expect(result.refused).toBe(false);
      expect(result.fusionWarning).toBeUndefined();
      expect(await canonical(result.fused!)).toBe((await canonicalOfSmiles("c1ccc2ccccc2c1")).smiles);
      expect(result.fused!.chemistry?.formula).toBe("C10H8");
      // Kekulé positions inside the original benzene may be re-chosen; every carbon of the
      // naphthalene still carries exactly one double bond.
      expectOnlyNewRingAdded(molecule, result.fused!, bond, new Set(molecule.bonds.map((candidate) => candidate.id)));
      result.fused!.atoms.forEach((atom) => {
        expect(result.fused!.bonds.filter((candidate) =>
          candidate.order === "double" && (candidate.fromAtomId === atom.id || candidate.toAtomId === atom.id)
        )).toHaveLength(1);
      });
    }
  });

  it("leaves benzene and cyclohexene elsewhere in the molecule unchanged", async () => {
    for (const [smiles, product] of [
      ["CCCCc1ccccc1", "c1ccc(CCc2ccccc2)cc1"],
      ["CCCCC1CC=CCC1", "c1ccc(CCC2CC=CCC2)cc1"]
    ] as const) {
      const { document, molecule } = fromSmiles(smiles);
      const target = butylEndBond(molecule);
      const result = fuse(route, document, molecule, target);
      expect(result.refused).toBe(false);
      expect(await canonical(result.fused!)).toBe((await canonicalOfSmiles(product)).smiles);
      expectOnlyNewRingAdded(molecule, result.fused!, target);
    }
  });
});

// The last-resort tier: a closure (the hexagon on a bond reaching an existing atom) whose new ring
// has too few new bonds to hold three double bonds may double one of its existing single bonds.
// It used to check only six-membered carbon rings when deciding a bond was in no other ring, so a
// bond of a cyclopentane, cyclopentene, cycloheptane, pyrrolidine, oxane or piperidine could be
// doubled, silently changing that ring's unsaturation. A bond that was in any ring before the
// fusion now keeps its order.

/** Whether a bond lies on a ring: its atoms stay connected without it. */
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

/**
 * Canonical SMILES of the rings the molecule had before the fusion, as `graph` draws them: every
 * ring bond of `before` (and its atoms), with the bond orders of `graph`.
 */
async function existingRingsSmiles(before: MoleculeObject, graph: MoleculeObject): Promise<string> {
  const ringBondIds = new Set(before.bonds.filter((bond) => isRingBond(before, bond)).map((bond) => bond.id));
  const bonds = graph.bonds.filter((bond) => ringBondIds.has(bond.id));
  const atomIds = new Set(bonds.flatMap((bond) => [bond.fromAtomId, bond.toAtomId]));
  const { chemistry: _chemistry, ...rest } = graph;
  const smiles = await canonical({
    ...rest,
    structure: "",
    atoms: graph.atoms.filter((atom) => atomIds.has(atom.id)),
    bonds
  });
  if (!smiles) throw new Error("existingRingsSmiles: empty SMILES");
  return smiles;
}

it("rejects an empty ring projection even when the whole molecule has stored SMILES", async () => {
  const { molecule } = fromSmiles("CCC");
  const graph: MoleculeObject = { ...molecule, structure: "CCC", structureFormat: "smiles" };
  await expect(existingRingsSmiles(molecule, graph)).rejects.toThrow("existingRingsSmiles: empty SMILES");
});

function atomElement(molecule: MoleculeObject, atomId: string): string | undefined {
  return molecule.atoms.find((atom) => atom.id === atomId)?.element;
}

/** The bond from a methyl to its neighbour, when that neighbour is a ring atom of `element`. */
function ringMethylBond(molecule: MoleculeObject, element = "C"): MoleculeBond {
  const bonds = molecule.bonds.filter((bond) => {
    const ends = [bond.fromAtomId, bond.toAtomId];
    const methyl = ends.find((id) => degree(molecule, id) === 1 && atomElement(molecule, id) === "C");
    const other = ends.find((id) => id !== methyl);
    return methyl !== undefined && other !== undefined && atomElement(molecule, other) === element &&
      molecule.bonds.some((candidate) =>
        (candidate.fromAtomId === other || candidate.toAtomId === other) && isRingBond(molecule, candidate)
      );
  });
  expect(bonds).toHaveLength(1);
  return bonds[0]!;
}

/** Every ring bond the molecule had keeps its order. */
function expectExistingRingBondsKept(before: MoleculeObject, after: MoleculeObject) {
  before.bonds.filter((bond) => isRingBond(before, bond)).forEach((bond) => {
    expect(after.bonds.find((candidate) => candidate.id === bond.id)?.order, `ring bond ${bond.id}`).toBe(bond.order);
  });
}

function markBondDative(document: ChemDraftDocument, molecule: MoleculeObject, bond: MoleculeBond) {
  expect(bond.order).toBe("single");
  const dative: MoleculeBond = { ...bond, display: { ...bond.display, bondStyle: "dashed" } };
  const graph = { ...molecule, bonds: molecule.bonds.map((candidate) => candidate.id === bond.id ? dative : candidate) };
  const dashedDocument = { ...document, pages: document.pages.map((page) => ({
    ...page, objects: page.objects.map((object) => object.id === molecule.id ? graph : object)
  })) };
  return { document: dashedDocument, molecule: graph, dative };
}

describe.each(routes)("benzene closure next to a non-benzenoid ring (%s route)", (route) => {
  const closureRows = [
    { name: "methylcyclopentane", smiles: "CC1CCCC1", product: "c1ccc2c(c1)CCC2", formula: "C9H10" },
    { name: "3-methylcyclopentene", smiles: "CC1CCC=C1", product: "C1=Cc2ccccc2C1", formula: "C9H8" },
    { name: "methylcycloheptane", smiles: "CC1CCCCCC1", product: "c1ccc2c(c1)CCCCC2", formula: "C11H14" },
    { name: "2-methylpyrrolidine", smiles: "CC1CCCN1", product: "c1ccc2c(c1)CCN2", formula: "C8H9N" },
    { name: "2-methyltetrahydropyran", smiles: "CC1CCCCO1", product: "c1ccc2c(c1)CCCO2", formula: "C9H10O" },
    { name: "1,2-dimethylpiperidine", smiles: "CN1CCCCC1C", product: "CN1CCCc2ccccc21", formula: "C10H13N" }
  ];

  it.each(closureRows)("closes a benzene onto $name without doubling a ring bond", async (row) => {
    // The hexagon on the CH–CH3 bond reaches the neighbouring ring atom, so the new benzene reuses
    // that ring bond and the clicked bond. The clicked bond, in no ring, takes the double bond;
    // the ring bond stays single, so the old ring keeps its unsaturation.
    const { document, molecule } = fromSmiles(row.smiles);
    const ringsBefore = await existingRingsSmiles(molecule, molecule);
    const target = ringMethylBond(molecule);
    const result = fuse(route, document, molecule, target);

    expect(result.refused).toBe(false);
    const fused = result.fused!;
    expect(fused.atoms.length - molecule.atoms.length).toBe(3);
    expect(await canonical(fused)).toBe((await canonicalOfSmiles(row.product)).smiles);
    expect(fused.chemistry?.formula).toBe(row.formula);
    expectExistingRingBondsKept(molecule, fused);
    expect(await existingRingsSmiles(molecule, fused)).toBe(ringsBefore);
    expect(fused.bonds.find((bond) => bond.id === target.id)?.order).toBe("double");
    expect(nativeMoleculeInvalidAtomStates(fused)).toEqual([]);
    expect(result.fusionWarning).toBeUndefined();
  });

  it("keeps a dashed methylcyclopentane bridge dative when fusing onto it", async () => {
    // Changed by job pk-b-02: the closure is performed, never refused. The dashed (coordination)
    // bond keeps its order and style, so the ring closes through it and the status line says so.
    const { document, molecule } = fromSmiles("CC1CCCC1");
    const dashed = markBondDative(document, molecule, ringMethylBond(molecule));
    const result = fuse(route, dashed.document, dashed.molecule, dashed.dative);
    const after = moleculeById(result.document, molecule.id);

    expect(after.bonds.find((bond) => bond.id === dashed.dative.id)).toEqual(dashed.dative);
    expect(copyAsMolfile(result.document, "v3000")).toMatch(/^M  V30 \d+ 9 \d+ \d+$/m);
    expect(result.refused).toBe(false);
    expect(after.atoms.length - molecule.atoms.length).toBe(3);
    expect(await canonical(after)).toBe((await canonicalOfSmiles("C1=CCC2CCCC2=C1")).smiles);
    expect(result.fusionWarning).toBe(fusionStatus.dashed);
  });

  it("keeps dative bonds out of Kekulé re-pairing when fusing onto a covalent bond", () => {
    const { document, molecule } = fromSmiles("c1ccccc1");
    const single = molecule.bonds.find((bond) => bond.order === "single")!;
    const target = molecule.bonds.find((bond) => bond.order === "double")!;
    const dashed = markBondDative(document, molecule, single);
    const result = fuse(route, dashed.document, dashed.molecule, target);

    expect(result.refused).toBe(false);
    expect(result.fused!.bonds.find((bond) => bond.id === single.id)).toEqual(dashed.dative);
    expectExistingRingBondsKept(dashed.molecule, result.fused!);
  });

  it("closes benzene through the methyl when fused onto a methylcycloheptane ring bond at it", async () => {
    // Changed by job pk-b-02 (it used to be refused): on a cycloheptane ring bond next to the
    // methyl carbon, one side's hexagon lands inside the heptagon and would need two of its bonds
    // doubled; the other side closes through the methyl. Both sides are ranked by the same rule,
    // so the closure through the methyl commits: the benzo-fused heptagon, C11H14, heptagon ring
    // bonds kept, the methyl's plain single bond raised to the new ring's double bond.
    const { document, molecule } = fromSmiles("CC1CCCCCC1");
    const methylBond = ringMethylBond(molecule);
    const methylCarbon = degree(molecule, methylBond.fromAtomId) === 1 ? methylBond.toAtomId : methylBond.fromAtomId;
    const targets = molecule.bonds.filter((bond) =>
      isRingBond(molecule, bond) && (bond.fromAtomId === methylCarbon || bond.toAtomId === methylCarbon)
    );
    expect(targets).toHaveLength(2);
    const product = await canonicalOfSmiles("c1ccc2c(c1)CCCCC2");
    for (const target of targets) {
      const result = fuse(route, document, molecule, target);
      expect(result.refused, `bond ${target.id}`).toBe(false);
      const fused = result.fused!;
      expect(fused.atoms.length - molecule.atoms.length).toBe(3);
      expect(await canonical(fused), `bond ${target.id}`).toBe(product.smiles);
      expect(fused.chemistry?.formula).toBe("C11H14");
      expectExistingRingBondsKept(molecule, fused);
      expect(nativeMoleculeInvalidAtomStates(fused)).toEqual([]);
      expect(result.fusionWarning).toBeUndefined();
      if (route === "tool") {
        expect(applyNativeTemplateToolAtTarget(document, bondTarget(molecule, target), outsidePoint(molecule, target), "benzene"))
          .not.toBe(document);
      }
    }
  });

  it("keeps a ring through the heteroatom when benzene is fused onto an N–CH3 bond", async () => {
    // The hexagon on the N–CH3 bond of 1,2-dimethylpiperidine closes onto the 2-methyl carbon, so
    // the new ring runs through the amine nitrogen and cannot be a benzene. It keeps the template's
    // bonds; the piperidine and every other existing bond keep their orders.
    const { document, molecule } = fromSmiles("CN1CCCCC1C");
    const ringsBefore = await existingRingsSmiles(molecule, molecule);
    const target = ringMethylBond(molecule, "N");
    const result = fuse(route, document, molecule, target);

    expect(result.refused).toBe(false);
    const fused = result.fused!;
    molecule.bonds.forEach((bond) => {
      expect(fused.bonds.find((candidate) => candidate.id === bond.id)?.order, `bond ${bond.id}`).toBe(bond.order);
    });
    expect(await existingRingsSmiles(molecule, fused)).toBe(ringsBefore);
    expect(await canonical(fused)).toBe((await canonicalOfSmiles("CC1CCCC2C=CC=CN12")).smiles);
    expect(fused.chemistry?.formula).toBe("C10H15N");
    expect(nativeMoleculeInvalidAtomStates(fused)).toEqual([]);
    // Job pk-b-02: the same product, and the status line now names the nitrogen.
    expect(result.fusionWarning).toBe(fusionStatus.heteroatom);
  });

  it("still completes pyrene by closing a benzene onto 1H-phenalene", async () => {
    // Phenalene's odd fused system (its one CH2 the unavoidable sp3 carbon) joins the closing ring,
    // so every closure re-chooses its double bonds and gives pyrene.
    const { document, molecule } = fromSmiles("C1C=Cc2cccc3cccc1c23");
    const pyrene = await canonicalOfSmiles("c1cc2ccc3cccc4ccc(c1)c2c34");
    let closures = 0;
    for (const bond of molecule.bonds) {
      const result = fuse(route, document, molecule, bond);
      if (result.refused || result.fused!.atoms.length - molecule.atoms.length !== 3) continue;
      closures += 1;
      expect(await canonical(result.fused!), `bond ${bond.id}`).toBe(pyrene.smiles);
      expect(result.fused!.chemistry?.formula).toBe("C16H10");
      expect(nativeMoleculeInvalidAtomStates(result.fused!)).toEqual([]);
      expect(result.fusionWarning, `bond ${bond.id}`).toBeUndefined();
    }
    expect(closures).toBeGreaterThanOrEqual(4);
  });

  it("does not overfill the unpaired carbon of 1,1-dimethylphenalene", () => {
    const { document, molecule } = fromSmiles("CC1(C)C=Cc2cccc3cccc1c23");
    const unpaired = molecule.atoms.filter((atom) => degree(molecule, atom.id) === 4);
    expect(unpaired).toHaveLength(1);
    const incident = (bond: MoleculeBond) => bond.fromAtomId === unpaired[0]!.id || bond.toAtomId === unpaired[0]!.id;
    const before = molecule.bonds.filter(incident);
    expect(before.map((bond) => bond.order)).toEqual(["single", "single", "single", "single"]);

    // These two closures add three carbons on the opposite side of the fused system, away from
    // the saturated carbon. A double bond there could only come from re-pairing existing bonds.
    const targets = molecule.bonds.filter((bond) => bond.id === "b8" || bond.id === "b9");
    expect(targets).toHaveLength(2);
    for (const target of targets) {
      const result = fuse(route, document, molecule, target);
      expect(result.refused, `bond ${target.id}`).toBe(false);
      expect(result.fused!.atoms.length - molecule.atoms.length).toBe(3);
      expect(result.fused!.bonds.filter(incident), `bond ${target.id}`).toEqual(before);
      expect(nativeMoleculeInvalidAtomStates(result.fused!)).toEqual([]);
      // Job pk-b-02: an added carbon of the new ring is left without a double bond; the status
      // line says so (it used to be silent). job-pk-b-02, master ruling (b): the shared carbons'
      // double bonds point into the older benzenoid ring, no longer exempt, so string 4 shows (was
      // string 6, sp3).
      expect(result.fusionWarning, `bond ${target.id}`).toBe(fusionStatus.exocyclic);
    }
  });

  it("closes 2,3-dihydro-1H-phenalene to 4,5-dihydropyrene and keeps its CH2–CH2", async () => {
    // The closure on a CH2–aryl bond reuses that bond and an aromatic one; the naphthalene's
    // double bonds may be re-chosen, but the saturated ring's sp3 carbons stay sp3.
    const { document, molecule } = fromSmiles("C1CCc2cccc3cccc1c23");
    const hasDouble = (graph: MoleculeObject, atomId: string) => graph.bonds.some((bond) =>
      bond.order === "double" && (bond.fromAtomId === atomId || bond.toAtomId === atomId)
    );
    const sp3AtomIds = molecule.atoms.filter((atom) => !hasDouble(molecule, atom.id)).map((atom) => atom.id);
    expect(sp3AtomIds).toHaveLength(3);
    const targets = molecule.bonds.filter((bond) =>
      sp3AtomIds.includes(bond.fromAtomId) !== sp3AtomIds.includes(bond.toAtomId)
    );
    expect(targets).toHaveLength(2);
    const dihydropyrene = await canonicalOfSmiles("c1cc2c3c(c1)ccc1cccc(c13)CC2");
    for (const target of targets) {
      const result = fuse(route, document, molecule, target);
      expect(result.refused, `bond ${target.id}`).toBe(false);
      const fused = result.fused!;
      expect(fused.atoms.length - molecule.atoms.length).toBe(3);
      expect(await canonical(fused)).toBe(dihydropyrene.smiles);
      expect(fused.chemistry?.formula).toBe("C16H12");
      // The ring's other CH2 stays sp3, and the CH2–CH2 bonds stay single.
      molecule.bonds.filter((bond) => sp3AtomIds.includes(bond.fromAtomId) && sp3AtomIds.includes(bond.toAtomId))
        .forEach((bond) => expect(fused.bonds.find((candidate) => candidate.id === bond.id)?.order).toBe("single"));
      expect(nativeMoleculeInvalidAtomStates(fused)).toEqual([]);
    }
  });
});
