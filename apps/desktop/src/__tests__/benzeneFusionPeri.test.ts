// Job pk-b-02 (ChemDraft 1.2.5): the pinned rows of lane B, on both routes. Benzene fusion
// enumerates every single/double assignment of the new ring's changeable bonds on each side of
// the clicked bond, discards any that leaves a drawn carbon (or a heteroatom outside the new ring,
// job pk-b-02 round 9) without its double bond or gives a carbon a second multiple bond, ranks the rest (fewest invalid atoms, a benzene, least excess
// valence, fewest drawn bonds changed, fewest ring atoms with a condition, closest to the
// template, side order), commits the best and shows the first true approved string.
//
// Where the ruled ranking gives a different product from a round-6 pin, the row asserts the
// ruled product and says why; the sweep (benzeneFusionSweep.test.ts) checks the properties of
// every row and pins every product in its committed table.
import { beforeAll, describe, expect, it } from "vitest";
import type { MoleculeBond, MoleculeObject } from "@chemdraft/chem-core";
import { installNodeRdkitModuleLoader } from "@chemdraft/rdkit-adapter/node";
import { copyAsMolfile, nativeMoleculeInvalidAtomStates } from "../documentWorkflow";
import {
  canonical,
  canonicalOfSmiles,
  fromSmiles,
  fromSmilesWithMolRadical,
  fuse,
  inspect,
  routes,
  statusTexts,
  withAtom,
  withBond,
  type Fixture,
  type Route
} from "./benzeneFusionTestKit";

beforeAll(() => installNodeRdkitModuleLoader());

const bondsAt = (molecule: MoleculeObject, atomId: string) =>
  molecule.bonds.filter((bond) => bond.fromAtomId === atomId || bond.toAtomId === atomId);
const hasDouble = (molecule: MoleculeObject, atomId: string) =>
  bondsAt(molecule, atomId).some((bond) => bond.order === "double");
const bond = (fixture: Fixture, id: string): MoleculeBond => {
  const found = fixture.molecule.bonds.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`no bond ${id}`);
  return found;
};

function fuseRow(route: Route, fixture: Fixture, bondId: string) {
  const result = fuse(route, fixture.document, fixture.molecule, bond(fixture, bondId));
  expect(result.refused, `${bondId}: refused ${result.refusal}`).toBe(false);
  const fused = result.fused!;
  // No drawn carbon that had a double bond ends without one, on every row.
  fixture.molecule.atoms.filter((atom) => atom.element === "C" && hasDouble(fixture.molecule, atom.id))
    .forEach((atom) => expect(hasDouble(fused, atom.id), `${bondId}: ${atom.id} lost its double bond`).toBe(true));
  const inspection = inspect(route, fixture.molecule, bond(fixture, bondId));
  const ringAtomIds = inspection.sides[inspection.chosenSide!]!.ringAtomIds;
  return { ...result, fused, ringAtomIds };
}

describe.each(routes)("benzene fusion pinned rows (%s route)", (route) => {
  it.each([
    ["naphthalene", "c1ccc2ccccc2c1", ["b2", "b3", "b7", "b9"], "C1C=Cc2cccc3cccc1c23"],
    ["1-methylnaphthalene", "Cc1cccc2ccccc12", ["b4", "b5"], undefined],
    ["anthracene", "c1ccc2cc3ccccc3cc2c1", ["b2", "b3", "b4", "b5", "b9", "b11", "b12", "b14"], undefined],
    ["phenanthrene", "c1ccc2c(c1)ccc1ccccc12", ["b4", "b6", "b8", "b9"], undefined],
    ["pyrene", "c1cc2ccc3cccc4ccc(c1)c2c34", ["b1", "b2", "b4", "b5", "b8", "b9", "b11", "b12"], undefined]
  ] as const)("peri fusion on %s leaves the gap on an added carbon and says the exocyclic string", async (_name, smiles, bondIds, product) => {
    const fixture = fromSmiles(smiles);
    for (const bondId of bondIds) {
      const result = fuseRow(route, fixture, bondId);
      expect(result.addedAtomIds, bondId).toHaveLength(3);
      // Carbons without a double bond that had one or were added (a drawn methyl stays sp3).
      const gaps = result.fused.atoms.filter((atom) => atom.element === "C" && !hasDouble(result.fused, atom.id) &&
        (result.addedAtomIds.includes(atom.id) || hasDouble(fixture.molecule, atom.id))).map((atom) => atom.id);
      expect(gaps, bondId).toHaveLength(1);
      expect(result.addedAtomIds, bondId).toContain(gaps[0]);
      // The gap carbon is bonded to an input atom.
      expect(bondsAt(result.fused, gaps[0]!).some((b) =>
        fixture.molecule.atoms.some((atom) => atom.id === (b.fromAtomId === gaps[0] ? b.toAtomId : b.fromAtomId))), bondId).toBe(true);
      // job-pk-b-02, master ruling (b): the shared ring carbons' double bonds point into the older benzenoid ring,
      // which is no longer exempt, so string 4 is the first true string (was string 6, sp3).
      expect(result.fusionWarning, bondId).toBe(statusTexts.exocyclic);
      expect(nativeMoleculeInvalidAtomStates(result.fused), bondId).toEqual([]);
      if (product) {
        expect(await canonical(result.fused), bondId).toBe((await canonicalOfSmiles(product)).smiles);
        expect(result.fused.chemistry?.formula).toBe("C13H10");
      }
    }
  });

  it("closes 1-methylnaphthalene through its methyl without demoting a ring carbon", async () => {
    const fixture = fromSmiles("Cc1cccc2ccccc12");
    for (const bondId of ["b9", "b10"]) {
      const result = fuseRow(route, fixture, bondId);
      expect(await canonical(result.fused), bondId).toBe((await canonicalOfSmiles("C1=Cc2cccc3cccc(c23)C1")).smiles);
      // job-pk-b-02, master ruling (b): string 4 (a double bond into the old naphthalene ring) now precedes the sp3 string.
      expect(result.fusionWarning, bondId).toBe(statusTexts.exocyclic);
      // b9 leaves the gap on the former methyl a0, as round 6 pinned. On b10 the two pairings (gap
      // on a0, or on an added carbon) tie through rank 5; tie-break 6 (closest to the template)
      // gives a0 the double bond and the gap to an added carbon. Same molecule either way.
      const gap = result.fused.atoms.filter((atom) => atom.element === "C" && !hasDouble(result.fused, atom.id)).map((atom) => atom.id);
      expect(gap, bondId).toHaveLength(1);
      if (bondId === "b9") expect(gap).toEqual(["a0"]);
      else expect(result.addedAtomIds).toContain(gap[0]);
    }
  });

  it.each([
    ["[CH2+]c1cccc2ccccc12", 1, "[CH+]1C=Cc2cccc3cccc1c23", "[C+]1=CCc2cccc3cccc1c23"],
    ["[CH2-]c1cccc2ccccc12", -1, "[CH-]1C=Cc2cccc3cccc1c23", "[C-]1=CCc2cccc3cccc1c23"]
  ] as const)("closes %s through its charged methyl", async (smiles, charge, b9Product, b10Product) => {
    const fixture = fromSmiles(smiles);
    // b9: the charged carbon keeps its charge and one H and has no double bond (charged string).
    const b9 = fuseRow(route, fixture, "b9");
    expect(await canonical(b9.fused)).toBe((await canonicalOfSmiles(b9Product)).smiles);
    expect(b9.fused.atoms.find((atom) => atom.id === "a0")?.formalCharge).toBe(charge);
    // job-pk-b-02, master ruling (b): string 4 is true too and comes first (was string 5, charged).
    expect(b9.fusionWarning).toBe(statusTexts.exocyclic);
    // b10: round 6 pinned the same product. Under the ruled ranking both pairings are valid and
    // non-benzene with one ring atom with a condition each, so tie-break 6 (closest to the
    // template) decides: the charged carbon takes the template's double bond and its H, and an
    // added carbon stays sp3.
    const b10 = fuseRow(route, fixture, "b10");
    expect(await canonical(b10.fused)).toBe((await canonicalOfSmiles(b10Product)).smiles);
    expect(b10.fused.atoms.find((atom) => atom.id === "a0")?.formalCharge).toBe(charge);
    // job-pk-b-02, master ruling (b): string 4 is true too and comes first (was string 6, sp3).
    expect(b10.fusionWarning).toBe(statusTexts.exocyclic);
    expect(nativeMoleculeInvalidAtomStates(b10.fused)).toEqual([]);
  });

  it("closes a MOL radical methyl, keeping its radical mark", () => {
    const fixture = fromSmilesWithMolRadical("Cc1cccc2ccccc12", 1);
    const radical = fixture.molecule.atoms.find((atom) => (atom.markRadicals ?? 0) > 0)!;
    expect(radical).toBeDefined();
    const bondIds = fixture.molecule.bonds.filter((candidate) => candidate.id === "bond_010" || candidate.id === "bond_011").map((b) => b.id);
    expect(bondIds).toHaveLength(2);
    const first = fuseRow(route, fixture, "bond_010");
    expect(first.fused.atoms.find((atom) => atom.id === radical.id)?.markRadicals).toBe(radical.markRadicals);
    expect(hasDouble(first.fused, radical.id)).toBe(false);
    // job-pk-b-02, master ruling (b): string 4 is true too and comes first (was string 5, charged).
    expect(first.fusionWarning).toBe(statusTexts.exocyclic);
    // bond_011: the template tie-break gives the radical carbon the double bond (as for b10 of
    // the ions above); its radical mark is kept and an added carbon stays sp3.
    const second = fuseRow(route, fixture, "bond_011");
    expect(second.fused.atoms.find((atom) => atom.id === radical.id)?.markRadicals).toBe(radical.markRadicals);
    // job-pk-b-02, master ruling (b): string 4 is true too and comes first (was string 6, sp3).
    expect(second.fusionWarning).toBe(statusTexts.exocyclic);
  });

  it("keeps the clean rows clean and unchanged", async () => {
    const rows: [string, readonly string[], string][] = [
      ["C1C=Cc2cccc3cccc1c23", ["b2", "b3", "b6", "b7", "b10", "b11"], "c1cc2ccc3cccc4ccc(c1)c2c34"],
      ["c1ccc2c(c1)ccc1ccccc12", ["b2", "b13", "b15"], "c1cc2ccc3cccc4ccc(c1)c2c34"],
      ["c1cc2ccc3ccc4ccc5cccc6c(c1)c2c3c4c56", ["b14", "b15", "b16"], "c1cc2ccc3ccc4ccc5ccc6ccc1c1c2c3c4c5c61"],
      ["Cc1cccc2ccccc12", ["b0", "b1"], "c1ccc2c(c1)ccc1ccccc12"],
      ["c1ccccc1", ["b0", "b1", "b2", "b3", "b4", "b5"], "c1ccc2ccccc2c1"],
      ["c1ccc2ccccc2c1", ["b0", "b5"], "c1ccc2cc3ccccc3cc2c1"],
      ["c1ccc2ccccc2c1", ["b1", "b4", "b6", "b10"], "c1ccc2c(c1)ccc1ccccc12"],
      // Pyridine's ring is a conjugated system the fusion may re-pair, so every C–C bond gives a
      // quinoline or isoquinoline benzene ring.
      ["c1ccncc1", ["b1", "b4"], "c1ccc2ncccc2c1"],
      ["c1ccncc1", ["b0", "b5"], "c1ccc2cnccc2c1"]
    ];
    for (const [smiles, bondIds, product] of rows) {
      const fixture = fromSmiles(smiles);
      for (const bondId of bondIds) {
        const result = fuseRow(route, fixture, bondId);
        expect(await canonical(result.fused), `${smiles} ${bondId}`).toBe((await canonicalOfSmiles(product)).smiles);
        expect(result.fusionWarning, `${smiles} ${bondId}`).toBeUndefined();
        expect(nativeMoleculeInvalidAtomStates(result.fused), `${smiles} ${bondId}`).toEqual([]);
      }
    }
  });

  it("names the o-quinoid ring of benzo[c]thiophene, isoindole and isobenzofuran", async () => {
    // Round 6 pinned these b0 fusions without a warning (an RDKit aromaticity check). Under the
    // ruled meaning of benzene (six alternating ring bonds) their new ring cannot alternate: the
    // five-membered ring's bonds are not in a six-membered aromatic system the fusion may
    // re-pair, so the new ring is drawn o-quinoid, as these compounds are. Two ring carbons' double
    // bonds point into the five-membered ring; job-pk-b-02, master ruling (b) removed the exemption for a
    // double bond in an older thiophene-type ring, so string 4 shows (was string 7, generic).
    for (const [smiles, product] of [["c1ccsc1", "c1ccc2cscc2c1"], ["c1cc[nH]c1", "c1ccc2c[nH]cc2c1"], ["c1ccoc1", "c1ccc2cocc2c1"]] as const) {
      const result = fuseRow(route, fromSmiles(smiles), "b0");
      expect(await canonical(result.fused), smiles).toBe((await canonicalOfSmiles(product)).smiles);
      expect(result.fusionWarning, smiles).toBe(statusTexts.exocyclic);
      expect(nativeMoleculeInvalidAtomStates(result.fused), smiles).toEqual([]);
    }
  });

  it("follows the rule on overfill, triple bonds, quinones and ions", async () => {
    // 1,3-cyclohexadiene b1: the diene keeps its bonds; exocyclic string.
    const diene = fromSmiles("C1=CC=CCC1");
    const b1 = fuseRow(route, diene, "b1");
    expect(await canonical(b1.fused)).toBe((await canonicalOfSmiles("C1=c2ccccc2=CCC1")).smiles);
    expect(nativeMoleculeInvalidAtomStates(b1.fused)).toEqual([]);
    expect(b1.fusionWarning).toBe(statusTexts.exocyclic);
    // b3, b5: round 6 pinned C1=CCC2C=CC=CC2=C1 (the drawn CH2 left sp3). Both pairings are valid,
    // non-benzene, with two ring atoms with a condition; tie-break 6 (closest to the template)
    // gives the drawn CH2 the ring double bond and leaves an added carbon sp3.
    for (const bondId of ["b3", "b5"]) {
      const result = fuseRow(route, diene, bondId);
      expect(await canonical(result.fused), bondId).toBe((await canonicalOfSmiles("C1=CCC2=CC=CCC2=C1")).smiles);
      expect(nativeMoleculeInvalidAtomStates(result.fused), bondId).toEqual([]);
      expect(result.fusionWarning, bondId).toBe(statusTexts.exocyclic);
    }

    // A quaternary carbon stays at five single bonds (least excess), overfilled string.
    for (const [smiles, bondId] of [["CC1(C)CCCCC1", "b1"], ["CC(C)(C)C", "b2"]] as const) {
      const fixture = fromSmiles(smiles);
      const quaternary = fixture.molecule.atoms.find((atom) => bondsAt(fixture.molecule, atom.id).length === 4)!;
      const result = fuseRow(route, fixture, bondId);
      expect(bondsAt(result.fused, quaternary.id).map((b) => b.order), smiles).toEqual(["single", "single", "single", "single", "single"]);
      expect(result.fusionWarning, smiles).toBe(statusTexts.overfilled);
    }

    // Acetylene b0: round 6 pinned C1#CCC=CC1 (two sp3 carbons, sp3 string). The triple bond is
    // kept either way and no carbon gains a second multiple bond, but the enumeration also finds
    // o-benzyne (C6H4): every valence valid, not a benzene, and no ring atom with a condition,
    // so tie-break 5 commits it, with the generic string.
    const acetylene = fuseRow(route, fromSmiles("C#C"), "b0");
    expect(acetylene.fused.bonds.find((b) => b.id === "b0")?.order).toBe("triple");
    expect(acetylene.fused.chemistry?.formula).toBe("C6H4");
    expect(nativeMoleculeInvalidAtomStates(acetylene.fused)).toEqual([]);
    expect(acetylene.fusionWarning).toBe(statusTexts.generic);

    // Cyclooctyne b3: the triple is kept; both its carbons are unavoidably at five bonds.
    const cyclooctyne = fromSmiles("C1CCC#CCCC1");
    const triple = cyclooctyne.molecule.bonds.find((b) => b.order === "triple")!;
    const octyne = fuseRow(route, cyclooctyne, "b3");
    expect(octyne.fused.bonds.find((b) => b.id === triple.id)?.order).toBe("triple");
    expect(octyne.fusionWarning).toBe(statusTexts.overfilled);

    // p-benzoquinone on its C=O: the new ring passes through the O, the only invalid atom.
    const quinone = fuseRow(route, fromSmiles("O=C1C=CC(=O)C=C1"), "b0");
    expect(await canonical(quinone.fused)).toBe((await canonicalOfSmiles("O1=C2C=CC(=O)C=C2CC=C1")).smiles);
    expect(nativeMoleculeInvalidAtomStates(quinone.fused).map((state) => state.atomId)).toEqual(["a0"]);
    expect(quinone.fusionWarning).toBe(statusTexts.heteroatom);

    // Thiophene C3–C4 (b2, b3): valid, through the S.
    for (const bondId of ["b2", "b3"]) {
      const result = fuseRow(route, fromSmiles("c1ccsc1"), bondId);
      expect(nativeMoleculeInvalidAtomStates(result.fused), bondId).toEqual([]);
      expect(result.fusionWarning, bondId).toBe(statusTexts.heteroatom);
    }

    // C[CH-]C b0, b1: round 6 pinned C[C-]1C=CC=CC1 (charged string). The hexagon on either bond
    // closes onto the other methyl, and an alternating ring through the carbanion carbon (the
    // phenyl anion, C6H5-) is valid and is a benzene by the ruled meaning (six alternating ring
    // bonds), so it wins at rank 2 with no warning. See the job report: whether a charged ring
    // carbon may count as benzene is for the master.
    for (const bondId of ["b0", "b1"]) {
      const result = fuseRow(route, fromSmiles("C[CH-]C"), bondId);
      expect(await canonical(result.fused), bondId).toBe((await canonicalOfSmiles("[c-]1ccccc1")).smiles);
      expect(nativeMoleculeInvalidAtomStates(result.fused), bondId).toEqual([]);
      expect(result.fusionWarning, bondId).toBeUndefined();
    }
  });

  it("fuses through pyridine's N (b2, b3) to 2H-quinolizine with no invalid atom", async () => {
    // Job pk-b-02, master ruling (a) as narrowed in round 9: a heteroatom IN the new ring may lose
    // its double bond (string 3 always shows there). Round 7 kept the N=C and committed a neutral
    // N with four bonds (C1=CC2=N(C=C1)C=CC=C2); the N may go to N-C, and rank 1 (fewest invalid
    // atoms) picks the all-valid 2H-quinolizine. String 3.
    for (const bondId of ["b2", "b3"]) {
      const result = fuseRow(route, fromSmiles("c1ccncc1"), bondId);
      expect(await canonical(result.fused), bondId).toBe((await canonicalOfSmiles("C1=CC2=CCC=CN2C=C1")).smiles);
      expect(nativeMoleculeInvalidAtomStates(result.fused), bondId).toEqual([]);
      expect(result.fusionWarning, bondId).toBe(statusTexts.heteroatom);
    }
  });

  it.each([
    ["quinoline", "c1ccc2ncccc2c1", "b7", "C1=Cc2ccnc3cccc(c23)C1"],
    ["quinoline", "c1ccc2ncccc2c1", "b9", "C1=Cc2cccc3nccc(c23)C1"],
    ["isoquinoline", "c1ccc2cnccc2c1", "b2", "C1=Cc2cccc3ccnc(c23)C1"],
    ["isoquinoline", "c1ccc2cnccc2c1", "b3", "C1=Cc2nccc3cccc(c23)C1"]
  ] as const)("a peri closure on %s %s keeps every old-ring N's double bond and shows a status string", async (_name, smiles, bondId, product) => {
    // Job pk-b-02, master ruling (a) as narrowed in round 9: a heteroatom in an OLD ring is
    // protected exactly like carbon. Round 8 let the old-ring N= become N-H silently
    // (C1=Cc2cccc3cccc(c23)N1, no status line); the candidate keeping N=C has no invalid atom.
    const fixture = fromSmiles(smiles);
    const result = fuseRow(route, fixture, bondId);
    const oldRingNitrogens = fixture.molecule.atoms.filter((atom) => atom.element === "N" && !result.ringAtomIds.includes(atom.id));
    expect(oldRingNitrogens.length, bondId).toBeGreaterThan(0);
    oldRingNitrogens.forEach((atom) => {
      expect(hasDouble(fixture.molecule, atom.id), `${bondId} ${atom.id}`).toBe(true);
      expect(hasDouble(result.fused, atom.id), `${bondId} ${atom.id} lost its double bond`).toBe(true);
    });
    expect(await canonical(result.fused), bondId).toBe((await canonicalOfSmiles(product)).smiles);
    expect(nativeMoleculeInvalidAtomStates(result.fused), bondId).toEqual([]);
    expect(result.fusionWarning, bondId).toBeDefined();
    expect(result.fusionWarning, bondId).toBe(statusTexts.exocyclic);
  });

  it("ranks by ring atoms with a condition as in round 7: acenaphthylene and anthracene keep their round-7 products", async () => {
    // Job pk-b-02, master ruling (b) as narrowed in round 9: dropping the benzenoid/thiophene
    // exemption changes the status string only; rank 5 still counts a carbon whose double bond lies
    // in an older benzenoid ring as having no condition, so no committed product changes. Anthracene's
    // products are round 7's table (1967c978); acenaphthylene (not in that table) is pinned to the
    // product the round-7 rank gives, which round 8's rank 5 had changed on b2, b9 and b11.
    const rows: [string, string, string, string][] = [
      ["C1=Cc2cccc3cccc1c23", "b2", "C1=CC23=C4C1=CC=CC4=CC=C2C=CC=C3", statusTexts.overfilled],
      ["C1=Cc2cccc3cccc1c23", "b9", "C1=CC=2C3=C11C(=CC=C3C=CC2)C=CC=C1", statusTexts.overfilled],
      ["C1=Cc2cccc3cccc1c23", "b11", "C1=CC=2C34=C1C(=CC=C3C=CC2)CC=C4", statusTexts.overfilled],
      ...(["b2", "b5", "b9", "b14"] as const).map((bondId): [string, string, string, string] =>
        ["c1ccc2cc3ccccc3cc2c1", bondId, "C1=Cc2cccc3cc4ccccc4c(c23)C1", statusTexts.exocyclic]),
      ...(["b3", "b4", "b11", "b12"] as const).map((bondId): [string, string, string, string] =>
        ["c1ccc2cc3ccccc3cc2c1", bondId, "C1=Cc2c3ccccc3cc3cccc(c23)C1", statusTexts.exocyclic])
    ];
    // Compared as the product table records them (the canonical SMILES of the committed molecule):
    // re-reading a SMILES with an overfilled carbon would not give the same string back.
    for (const [smiles, bondId, product, status] of rows) {
      const result = fuseRow(route, fromSmiles(smiles), bondId);
      expect(await canonical(result.fused), `${smiles} ${bondId}`).toBe(product);
      expect(result.fusionWarning, `${smiles} ${bondId}`).toBe(status);
    }
  });

  it("closes 2,3-dihydro-1H-phenalene b6 b7 with the gap on an added carbon", async () => {
    const fixture = fromSmiles("C1CCc2cccc3cccc1c23");
    for (const bondId of ["b6", "b7"]) {
      const result = fuseRow(route, fixture, bondId);
      expect(await canonical(result.fused), bondId).toBe((await canonicalOfSmiles("C1=Cc2ccc3c4c(ccc(c24)C1)CCC3")).smiles);
      expect(result.fused.chemistry?.formula).toBe("C16H14");
      // job-pk-b-02, master ruling (b): string 4 (a double bond into the old naphthalene part) now precedes sp3.
      expect(result.fusionWarning, bondId).toBe(statusTexts.exocyclic);
    }
  });

  it.each([
    ["stereo either on b2", (b: MoleculeBond): MoleculeBond => ({ ...b, stereo: "either" }), "b2"],
    ["dashed b2", (b: MoleculeBond): MoleculeBond => ({ ...b, display: { ...b.display, bondStyle: "dashed" } }), "b2"],
    ["wedge b2", (b: MoleculeBond): MoleculeBond => ({ ...b, display: { ...b.display, bondStyle: "wedge" } }), "b2"],
    ["hashed b2", (b: MoleculeBond): MoleculeBond => ({ ...b, display: { ...b.display, bondStyle: "hashed" } }), "b2"],
    ["wavy b3", (b: MoleculeBond): MoleculeBond => ({ ...b, display: { ...b.display, bondStyle: "wavy" } }), "b3"]
  ] as const)("keeps a styled or stereo-marked Kekulé benzene bond (%s) when fusing on b0", async (_name, change, styledId) => {
    const fixture = withBond(fromSmiles("C1=CC=CC=C1"), styledId, change);
    const styled = bond(fixture, styledId);
    const result = fuseRow(route, fixture, "b0");
    expect(result.fused.bonds.find((b) => b.id === styledId)).toEqual(styled);
    expect(result.fused.chemistry?.formula).toBe("C10H8");
    expect(await canonical(result.fused)).toBe((await canonicalOfSmiles("c1ccc2ccccc2c1")).smiles);
    expect(result.fusionWarning).toBeUndefined();
    if (styled.display?.bondStyle === "dashed") {
      expect(copyAsMolfile(result.document, "v3000")).not.toMatch(/^M {2}V30 \d+ 9 \d+ \d+$/m);
    }
  });

  it("keeps an unknown-order bond and always says the ring is not a benzene", () => {
    for (const [smiles, bondId] of [["CC", "b0"], ["C1CCCCC1", "b0"], ["C1=CC=CC=C1", "b1"]] as const) {
      const fixture = withBond(fromSmiles(smiles), bondId, (b) => ({ ...b, order: "unknown" }));
      const unknown = bond(fixture, bondId);
      const result = fuseRow(route, fixture, bondId);
      expect(result.fused.bonds.find((b) => b.id === bondId), smiles).toEqual(unknown);
      // Round 6 pinned the sp3 string for Kekulé benzene b1; the enumeration gives both ends of
      // the unknown bond a ring double bond (no ring atom with a condition, tie-break 5), so no
      // specific string is true and the generic one shows. For Kekulé benzene b1, job-pk-b-02, master ruling (b):
      // the shared carbons' double bonds point into the old (benzenoid) ring, so string 4 shows
      // (was string 7, generic); CC and cyclohexane keep the generic string.
      expect(result.fusionWarning, smiles).toBe(smiles === "C1=CC=CC=C1" ? statusTexts.exocyclic : statusTexts.generic);
    }
  });
});

describe.each(routes)("benzene closure sides (%s route)", (route) => {
  const ringBondsAt = (fixture: Fixture, atomId: string) => fixture.molecule.bonds.filter((b) =>
    (b.fromAtomId === atomId || b.toAtomId === atomId) && b.id !== "b0");

  it.each(["C=C1CCCCCC1", "CC1CCCCCC1"])("closes %s through its methyl/methylene carbon to C11H14", async (smiles) => {
    const fixture = fromSmiles(smiles);
    for (const ringBond of ringBondsAt(fixture, "a1")) {
      const result = fuseRow(route, fixture, ringBond.id);
      expect(result.addedAtomIds, ringBond.id).toHaveLength(3);
      expect(await canonical(result.fused), ringBond.id).toBe((await canonicalOfSmiles("c1ccc2c(c1)CCCCC2")).smiles);
      expect(result.fused.chemistry?.formula).toBe("C11H14");
      expect(result.fusionWarning, ringBond.id).toBeUndefined();
      expect(nativeMoleculeInvalidAtomStates(result.fused), ringBond.id).toEqual([]);
    }
  });

  it.each([
    ["C=C1CCCCCN1", "c1ccc2c(c1)CCCCN2", "C1=CCN2CCCCCC2=C1", "C10H15N"],
    // C–O: round 6 pinned the bridged C9H12O (one ring double bond). The enumeration also finds
    // the bridged ring with two ring double bonds (one at a bridgehead), valid, with fewer ring
    // atoms with a condition, so tie-break 5 commits it.
    ["C=C1CCCCCO1", "c1ccc2c(c1)CCCCO2", "C=C1OC2=CC=C1CCC2", "C9H10O"],
    ["C=C1CCCCCS1", "c1ccc2c(c1)CCCCS2", "C1=CC=S2CCCCCC2=C1", "C10H14S"]
  ] as const)("closes the heptagon %s", async (smiles, ccProduct, heteroProduct, heteroFormula) => {
    const fixture = fromSmiles(smiles);
    // The ring C–C bond at the =CH2 carbon (b1): the benzo-fused heptagon, clean.
    const cc = fuseRow(route, fixture, "b1");
    expect(await canonical(cc.fused)).toBe((await canonicalOfSmiles(ccProduct)).smiles);
    expect(cc.fusionWarning).toBeUndefined();
    // The C–heteroatom bond (b7): through the heteroatom, heteroatom string.
    const hetero = fuseRow(route, fixture, "b7");
    expect(await canonical(hetero.fused)).toBe((await canonicalOfSmiles(heteroProduct)).smiles);
    expect(hetero.fused.chemistry?.formula).toBe(heteroFormula);
    expect(nativeMoleculeInvalidAtomStates(hetero.fused)).toEqual([]);
    expect(hetero.fusionWarning).toBe(statusTexts.heteroatom);
  });

  it("closes 2-butene through its stereo-marked C=C to toluene, keeping the marker", async () => {
    const fixture = withBond(fromSmiles("CC=CC"), "b1", (b) => ({ ...b, stereo: "either" }));
    const result = fuseRow(route, fixture, "b0");
    expect(await canonical(result.fused)).toBe((await canonicalOfSmiles("Cc1ccccc1")).smiles);
    expect(result.fused.bonds.find((b) => b.id === "b1")).toEqual(bond(fixture, "b1"));
    expect(result.fusionWarning).toBeUndefined();
  });

  it("ranks only the new ring's atoms and the atoms of changed bonds", async () => {
    // A stated hydrogen count that makes a heptagon CH2 outside the new ring invalid does not
    // change which closure commits: the same bond orders with and without it.
    const plain = fromSmiles("C=C1CCCCCS1");
    const marked = withAtom(plain, "a4", (atom) => ({ ...atom, hydrogenCount: 4 }));
    const expected = fuseRow(route, plain, "b7");
    const result = fuseRow(route, marked, "b7");
    expect(result.fused.bonds.map((b) => [b.id, b.order])).toEqual(expected.fused.bonds.map((b) => [b.id, b.order]));
    expect(result.fused.atoms.find((atom) => atom.id === "a4")?.hydrogenCount).toBe(4);
    expect(nativeMoleculeInvalidAtomStates(result.fused).map((state) => state.atomId)).toEqual(["a4"]);
  });
});
