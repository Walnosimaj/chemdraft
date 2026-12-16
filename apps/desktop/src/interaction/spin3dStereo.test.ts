/**
 * Spin 3D's stereo reference compares canonical SMILES to decide that a rotated read-back is still the
 * drawn molecule. An empty SMILES is a failed writer, never an identity: two empty strings must not
 * compare equal and let a changed molecule through.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { ChemDraftDocument, MoleculeObject } from "@chemdraft/chem-core";
import { insertSmilesMolecule, pastedStructureDepictionFromMolfile } from "@chemdraft/document-workflow-core";
import { ensureRdkit, generateSmiles2DMolfile, resetRdkitForTesting, type RdkitMinimalModule } from "@chemdraft/rdkit-adapter";
import { installNodeRdkitModuleLoader } from "@chemdraft/rdkit-adapter/node";
import { SMILES_PASTE_OPTIONS, createPhase4Document, normalizeCommittedDocument } from "../documentWorkflow";
import { Spin3dStereoReference } from "./spin3dStereo";

vi.mock("../rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("../plugins/rdkitAppLoader", () => ({ loadRdkitWithAppLoader: (load: () => Promise<unknown>) => load() }));
vi.setConfig({ testTimeout: 60_000 });

beforeAll(() => installNodeRdkitModuleLoader());
afterAll(() => resetRdkitForTesting());

async function pasted(smiles: string): Promise<MoleculeObject> {
  const depiction = pastedStructureDepictionFromMolfile(await generateSmiles2DMolfile(smiles));
  const document: ChemDraftDocument = normalizeCommittedDocument(
    insertSmilesMolecule(createPhase4Document("spin 3D identity"), { x: 300, y: 300 }, depiction, smiles, SMILES_PASTE_OPTIONS));
  const molecule = document.pages[0]!.objects.find((object): object is MoleculeObject => object.type === "molecule");
  if (!molecule) throw new Error(`no molecule pasted for ${smiles}`);
  return molecule;
}

/** The real engine, except that every molecule's SMILES writer returns an empty string. */
function withEmptySmilesWriter(rdkit: RdkitMinimalModule): RdkitMinimalModule {
  return {
    ...rdkit,
    get_mol: (...args: Parameters<RdkitMinimalModule["get_mol"]>) => {
      const mol = rdkit.get_mol(...args);
      return mol && new Proxy(mol, {
        get(target, key) {
          if (key === "get_smiles") return () => "";
          const value = Reflect.get(target, key) as unknown;
          return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
        }
      });
    }
  } as RdkitMinimalModule;
}

/** The same molecule with a carbon-13 on its first carbon: a different molecule, same stereo. */
function withCarbon13(molecule: MoleculeObject): MoleculeObject {
  const index = molecule.atoms.findIndex(atom => atom.element === "C");
  return { ...molecule, atoms: molecule.atoms.map((atom, i) => i === index ? { ...atom, isotope: 13 } : atom) };
}

describe("Spin3dStereoReference identity", () => {
  it("refuses a canonical SMILES that came back empty instead of comparing it", async () => {
    const rdkit = await ensureRdkit();
    const butenol = await pasted("C/C=C/[C@@H](O)CC");
    // The real writer tells the isotope-labelled molecule apart.
    const reference = new Spin3dStereoReference(rdkit, butenol);
    expect(reference.checkIdentity(butenol)).toBeUndefined();
    expect(reference.checkIdentity(withCarbon13(butenol))).toMatch(/canonical SMILES would change/);

    // An empty writer gives no identity at all: no reference is built, so nothing can pass as unchanged.
    expect(() => new Spin3dStereoReference(withEmptySmilesWriter(rdkit), butenol))
      .toThrow("RDKit couldn't verify the drawing's stereochemistry.");
  });
});
