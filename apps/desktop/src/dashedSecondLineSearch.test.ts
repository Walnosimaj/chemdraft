import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { applyPatch, type ChemDraftDocument, type MoleculeBond, type MoleculeObject } from "@chemdraft/chem-core";
import { installNodeRdkitModuleLoader } from "@chemdraft/rdkit-adapter/node";
import { perceiveDoubleBondStereoFromMolfile } from "@chemdraft/ocl-adapter";
import {
  applyMoleculeBondStereo, applyNativeMoleculeBondOrderValueTarget, applySingleBondToolAtPoint, copyAsSmiles, createPhase4Document,
  getSelectedMolecule, nativeBondStereoAvailability, type NativeBondOrderTarget
} from "./documentWorkflow";
import { createStructureSearchController } from "./structureSearch";
import { MemoryStorage } from "./testSupport/memoryStorage";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => undefined), isTauri: vi.fn(() => true) }));
// The real SMILES pipeline, with RDKit loaded for Node: its molfile writer is what reports a lost display style.
vi.mock("./moleculeSmiles", async importOriginal => ({
  ...await importOriginal<typeof import("./moleculeSmiles")>(),
  loadStructureIdentifiers: async () => (await import("@chemdraft/rdkit-adapter/identifiers")).computeStructureIdentifiers
}));

beforeAll(() => installNodeRdkitModuleLoader());
let storage: MemoryStorage;
beforeEach(() => {
  storage = new MemoryStorage();
  vi.stubGlobal("localStorage", storage);
  vi.mocked(invoke).mockClear();
});
afterEach(() => vi.unstubAllGlobals());

type BondStyle = NonNullable<MoleculeBond["display"]>["bondStyle"];
const moleculeOf = (document: ChemDraftDocument) => getSelectedMolecule(document)!;
const target = (molecule: MoleculeObject, bond: MoleculeBond): NativeBondOrderTarget => ({
  objectId: molecule.id, kind: "bond", bondId: bond.id, fromAtomId: bond.fromAtomId, toAtomId: bond.toAtomId, distanceToPointer: 0
});

/** Hexa-2,4-diene drawn with the tools; `style` goes on the first double bond, by `order` (single for a dative bond). */
function hexadiene(bondStyle: BondStyle, order: "double" | "single" = "double"): ChemDraftDocument {
  let document = applySingleBondToolAtPoint(createPhase4Document("Search"), { x: 300, y: 300 });
  for (let index = 0; index < 4; index += 1) document = applySingleBondToolAtPoint(document, moleculeOf(document).atoms.at(-1)!);
  for (const index of [1, 3]) {
    const molecule = moleculeOf(document);
    document = applyNativeMoleculeBondOrderValueTarget(document, target(molecule, molecule.bonds[index]!), "double");
  }
  if (order === "single") {
    const molecule = moleculeOf(document);
    document = applyNativeMoleculeBondOrderValueTarget(document, target(molecule, molecule.bonds[1]!), "single");
  }
  if (!bondStyle) return document;
  const molecule = moleculeOf(document);
  return applyPatch(document, { op: "updateObject", objectId: molecule.id, changes: {
    bonds: molecule.bonds.map((bond, index) => index === 1 ? { ...bond, display: { ...bond.display, bondStyle } } : bond)
  } });
}

describe("work on a molecule holding a double bond with one dashed line", () => {
  it("searches it as the double bond it is", async () => {
    const document = hexadiene("dashed-second-line");
    const plain = hexadiene(undefined);
    const warnings: string[] = [];
    const smiles = await copyAsSmiles(document, warnings);
    expect(warnings).toEqual(["A double bond with one dashed line has no SMILES form; written to SMILES as double, dashed style not preserved."]);
    expect(smiles).toBe(await copyAsSmiles(plain));
    const search = createStructureSearchController({ enabled: () => true, storage, prompt: async () => "continue" });
    await expect(search("pubchem", document)).resolves.toBe(true);
    expect(invoke).toHaveBeenCalledExactlyOnceWith("open_structure_search", { site: "pubchem", smiles });
  }, 30_000);

  it.each([
    ["both lines dashed on a double bond", "dashed", "double", /Dashed display on a double bond is not a coordination bond/],
    ["a dative bond", "dashed", "single", /dative/]
  ] as const)("still refuses to search a molecule with %s, as before", async (_name, bondStyle, order, reason) => {
    const search = createStructureSearchController({ enabled: () => true, storage, prompt: async () => "continue" });
    await expect(search("pubchem", hexadiene(bondStyle, order))).rejects.toThrow(reason);
    expect(invoke).not.toHaveBeenCalled();
  }, 30_000);

  it("changes E/Z of its other double bond", () => {
    const document = hexadiene("dashed-second-line");
    const molecule = moleculeOf(document);
    const other = molecule.bonds[3]!;
    expect(nativeBondStereoAvailability(document, [target(molecule, other)], perceiveDoubleBondStereoFromMolfile).eitherDisabledReason)
      .toBeUndefined();
    const changed = applyMoleculeBondStereo(document, [target(molecule, other)], "either", perceiveDoubleBondStereoFromMolfile);
    expect(changed).not.toBe(document);
    const after = moleculeOf(changed);
    expect(after.bonds[3]!.stereo).toBe("either");
    expect(after.bonds[1]!.display?.bondStyle).toBe("dashed-second-line");
  });

  it.each([
    ["both lines dashed on a double bond", "double"],
    ["a dative bond", "single"]
  ] as const)("still refuses an E/Z change on a molecule with %s, as before", (_name, order) => {
    const document = hexadiene("dashed", order);
    const molecule = moleculeOf(document);
    const other = molecule.bonds[3]!;
    expect(nativeBondStereoAvailability(document, [target(molecule, other)], perceiveDoubleBondStereoFromMolfile).eitherDisabledReason)
      .toBe("Cannot preserve all stored properties while changing E/Z");
    expect(applyMoleculeBondStereo(document, [target(molecule, other)], "either", perceiveDoubleBondStereoFromMolfile)).toBe(document);
  });
});
