import type { MoleculeAtom, MoleculeBond, MoleculeObject } from "@chemdraft/chem-core";
import { ensureRdkit, resetRdkitForTesting, type RdkitMinimalModule } from "@chemdraft/rdkit-adapter";
import { installRealRdkitModuleLoader } from "@chemdraft/rdkit-adapter/testing";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Spin3dStereoReference } from "./interaction/spin3dStereo";

vi.setConfig({ testTimeout: 60_000 });
beforeAll(() => installRealRdkitModuleLoader());
afterAll(() => resetRdkitForTesting());

function atom(id: string, element: string, x: number, typed = false, formalCharge = 0): MoleculeAtom {
  return { id, element, x, y: 0, formalCharge, ...(typed ? { labelLiteral: true } : {}) };
}

function drawn(label: string, order: MoleculeBond["order"] = "single", formalCharge = 0): MoleculeObject {
  return {
    id: "m", type: "molecule", x: 0, y: 0, width: 120, height: 40, rotation: 0,
    atoms: [atom("c1", "C", 0), atom("c2", "C", 40), atom("x", label, 80, true, formalCharge)],
    bonds: [
      { id: "b1", fromAtomId: "c1", toAtomId: "c2", order: "single" },
      { id: "b2", fromAtomId: "c2", toAtomId: "x", order }
    ],
    style: {}, structureFormat: "molfile-v2000", structure: "", superatoms: [], rGroups: []
  };
}

describe("Spin3dStereoReference overfilled typed labels", () => {
  let rdkit: RdkitMinimalModule;
  beforeAll(async () => { rdkit = await ensureRdkit(); });

  it.each([
    ["NH3", "single", 0, 'atom label "NH3" has a single bond and 3 hydrogens on N, more than N allows. Fix the label or its charge, then flatten.'],
    ["OH2", "single", 0, 'atom label "OH2" has a single bond and 2 hydrogens on O, more than O allows. Fix the label or its charge, then flatten.'],
    ["OH", "double", 0, 'atom label "OH" has a double bond and 1 hydrogen on O, more than O allows. Fix the label or its charge, then flatten.'],
    ["NH2", "single", -1, 'atom label "NH2" has a single bond and 2 hydrogens on N, more than N with charge -1 allows. Fix the label or its charge, then flatten.']
  ] as const)("refuses %s before RDKit sees its impossible valence", (label, order, charge, message) => {
    const molecule = drawn(label, order, charge);
    const before = structuredClone(molecule);
    const getMol = vi.spyOn(rdkit, "get_mol");
    try {
      expect(() => new Spin3dStereoReference(rdkit, molecule)).toThrow(message);
      expect(getMol).not.toHaveBeenCalled();
      expect(molecule).toEqual(before);
    } finally {
      getMol.mockRestore();
    }
  });

  it("names the bond, hydrogens and radical that overfill a typed CH3", () => {
    const base = drawn("CH3");
    const radical = {
      ...base,
      atoms: base.atoms.map(atom => atom.id === "x" ? { ...atom, markRadicals: 1 } : atom)
    };
    expect(() => new Spin3dStereoReference(rdkit, radical)).toThrow(
      'atom label "CH3" has a single bond, 3 hydrogens and a radical on C, more than C allows. Fix the label or its charge, then flatten.'
    );
  });

  it("names two single bonds without adding their orders together", () => {
    const base = drawn("OH");
    const twoBonds = {
      ...base,
      atoms: [...base.atoms, atom("c3", "C", 120)],
      bonds: [...base.bonds, { id: "b3", fromAtomId: "x", toAtomId: "c3", order: "single" as const }]
    };
    expect(() => new Spin3dStereoReference(rdkit, twoBonds)).toThrow(
      'atom label "OH" has 2 single bonds and 1 hydrogen on O, more than O allows. Fix the label or its charge, then flatten.'
    );
  });

  it.each(["OH", "NH2", "CH3"])("accepts correctly filled %s on one bond", label => {
    const molecule = drawn(label);
    const before = structuredClone(molecule);
    expect(() => new Spin3dStereoReference(rdkit, molecule)).not.toThrow();
    expect(molecule).toEqual(before);
  });
});
