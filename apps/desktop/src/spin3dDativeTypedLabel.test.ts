/**
 * A typed NH3 on a dative (dashed) bond, in a drawing that has a stereo double bond, with real RDKit.
 *
 * Spin 3D's stereo reference (`Spin3dStereoReference`, interaction/spin3dStereo.ts) reads the drawing as V2000,
 * which has no coordination bond: it writes the dative bond as single, and a typed NH3's explicit valence then
 * counts it, so the N is written with valence 4, which RDKit refuses. That is the same whether the NH3 is the
 * donor (the dashed bond runs from it) or the acceptor (it runs to it). The stereo guard is not widened for
 * this: what is pinned is that the refusal is LOUD. The reference is never built, with the message the open
 * shows ("Spin 3D couldn't verify stereochemistry: ..."), so no open, flatten or store follows from a reading
 * that could not be checked; and nothing here changes the molecule. The engine side (the conformer molfile
 * sends such a label as a dummy atom RDKit embeds, both directions) is pinned in
 * engine3dSidecarSpelledLabels.test.ts. The window-level status and unchanged document are pinned in
 * spin3dOpenStatusLabels.dom.test.tsx.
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

const REFUSAL = 'atom label "NH3" has 1 dative bond and 3 hydrogens on N, more than N allows once its dative bond is written as a single bond. Fix the label or its charge, then flatten.';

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
  it.each([["donor", true], ["acceptor", false]] as const)("refuses aloud when the NH3 is the dative %s: no reference is built", async (_role, donor) => {
    const rdkit = await ensureRdkit();
    const drawn = butenyl("NH3", donor);
    const before = structuredClone(drawn);
    expect(drawn.bonds.filter(candidate => candidate.order === "double")).toHaveLength(1);
    expect(() => new Spin3dStereoReference(rdkit, drawn)).toThrow(REFUSAL);
    // Refused, never changed: the molecule is exactly as it was drawn.
    expect(drawn).toEqual(before);
  });

  it.each([["donor", true], ["acceptor", false]] as const)("the same drawing with NH2 (valence 3, which fits) is read, the %s direction too", async (_role, donor) => {
    const rdkit = await ensureRdkit();
    // The stored structure is the storage spelling of the graph, as a flatten leaves it.
    const graph = butenyl("NH2", donor);
    const drawn = { ...graph, structure: serializeSpin3dStoredMolfile(graph) };
    const reference = new Spin3dStereoReference(rdkit, drawn);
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
