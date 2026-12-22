/**
 * A typed NH3 on a dative (dashed) bond, in a drawing that has a stereo double bond, with real RDKit.
 *
 * Written as V2000 the dative bond is a plain single, and a typed NH3's explicit valence would then count
 * it: N with valence 4, which RDKit refuses. Spin 3D's stereo reference (`Spin3dStereoReference`,
 * interaction/spin3dStereo.ts) reads the drawing without that one bond instead, whether the NH3 is the donor
 * (the dashed bond runs from it) or the acceptor (it runs to it, as the bond tool draws it), and compares the
 * bond itself separately. The engine side still sends such a label as a dummy atom RDKit embeds
 * (engine3dSidecarSpelledLabels.test.ts). The whole trip, the other labels and partners, and the refusals are in
 * spin3dDativeStoredMolfile.test.ts; the window's status in spin3dOpenStatusLabels.dom.test.tsx.
 */
import type { MoleculeAtom, MoleculeBond, MoleculeObject } from "@chemdraft/chem-core";
import { ensureRdkit, resetRdkitForTesting } from "@chemdraft/rdkit-adapter";
import { installNodeRdkitModuleLoader } from "@chemdraft/rdkit-adapter/node";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { serializeEngine3dMolfile } from "./engine3dSidecar";
import { serializeSpin3dStoredMolfile, Spin3dStereoReference } from "./interaction/spin3dStereo";

vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("./plugins/rdkitAppLoader", () => ({ loadRdkitWithAppLoader: (load: () => Promise<unknown>) => load() }));
vi.setConfig({ testTimeout: 60_000 });

beforeAll(() => installNodeRdkitModuleLoader());
afterAll(() => resetRdkitForTesting());

function atom(id: string, element: string, x: number, y: number, typed = false): MoleculeAtom {
  return { id, element, x, y, formalCharge: 0, ...(typed ? { labelLiteral: true } : {}) } as MoleculeAtom;
}

function bond(id: string, fromAtomId: string, toAtomId: string, extra: Partial<MoleculeBond> = {}): MoleculeBond {
  return { id, fromAtomId, toAtomId, order: "single", ...extra } as MoleculeBond;
}

/**
 * CH3-CH=CH-CH2-X with X typed `label`, drawn trans (the two methyl-side carbons on opposite sides of the C=C);
 * the CH2-X bond is dashed (dative), running from X (`donor`) or into it.
 */
function butenyl(label: string, donor: boolean): MoleculeObject {
  const dative = { display: { bondStyle: "dashed" } } as Partial<MoleculeBond>;
  return {
    id: "m1", type: "molecule", x: 0, y: 0, width: 200, height: 200, structureFormat: "molfile-v2000", structure: "", style: {},
    atoms: [atom("c1", "C", 0, 0), atom("c2", "C", 40, 20), atom("c3", "C", 80, 0), atom("c4", "C", 120, 20), atom("x", label, 160, 0, true)],
    bonds: [
      bond("b1", "c1", "c2"), bond("b2", "c2", "c3", { order: "double" }), bond("b3", "c3", "c4"),
      donor ? bond("b4", "x", "c4", dative) : bond("b4", "c4", "x", dative)
    ]
  } as unknown as MoleculeObject;
}

describe("Spin 3D's stereo reference on a typed NH3 with a dative bond and a C=C present", () => {
  it.each([["donor", true], ["acceptor", false]] as const)("reads the drawing when the NH3 is the dative %s, and holds its E/Z", async (_role, donor) => {
    const rdkit = await ensureRdkit();
    const drawn = butenyl("NH3", donor);
    const before = structuredClone(drawn);
    expect(drawn.bonds.filter(candidate => candidate.order === "double")).toHaveLength(1);
    const reference = new Spin3dStereoReference(rdkit, drawn);
    expect(reference.specifiedDoubleBondIds).toEqual(new Set(["b2"]));
    expect(reference.omittedContact).toMatchObject({ bondId: "b4", fromAtomId: donor ? "x" : "c4", toAtomId: donor ? "c4" : "x" });
    const structure = serializeSpin3dStoredMolfile(drawn, undefined, { omitBondId: "b4" });
    expect(reference.checkIdentity({ ...drawn, structure })).toBeUndefined();
    // Read, never changed: the molecule is exactly as it was drawn.
    expect(drawn).toEqual(before);
  });

  it.each([["donor", true], ["acceptor", false]] as const)("the same drawing with NH2 (valence 3, which fits) is read, the %s direction too", async (_role, donor) => {
    const rdkit = await ensureRdkit();
    // The stored structure is the storage spelling of the graph, as a flatten leaves it.
    const graph = butenyl("NH2", donor);
    const drawn = { ...graph, structure: serializeSpin3dStoredMolfile(graph) };
    const reference = new Spin3dStereoReference(rdkit, drawn);
    // NH2 fits, so nothing is left out: the dashed bond is read as a plain single, as before.
    expect(reference.omittedContact).toBeUndefined();
    expect(reference.checkIdentity(drawn)).toBeUndefined();
    expect(reference.specifiedDoubleBondIds.has("b2")).toBe(true);
  });

  it.each([["donor", true], ["acceptor", false]] as const)("the engine molfile of the same NH3 drawing (%s) still sends the dummy atom RDKit reads", async (_role, donor) => {
    const rdkit = await ensureRdkit();
    const warnings: string[] = [];
    const molfile = serializeEngine3dMolfile(butenyl("NH3", donor), warnings);
    expect(molfile.split("\n").slice(4, 9).map(line => line.slice(31, 34).trim())).toEqual(["C", "C", "C", "C", "*"]);
    expect(warnings).toContainEqual(expect.stringContaining('Atom label "NH3" puts 4 bonds on N (1 dative bond + 3 H)'));
    const mol = rdkit.get_mol(molfile);
    expect(mol).toBeTruthy();
    try {
      // The C=C keeps its trans geometry, the dummy atom stands for the NH3: RDKit's canonical SMILES names both.
      expect(mol!.get_smiles!()).toBe("*C/C=C/C");
    } finally {
      mol!.delete();
    }
  });
});
