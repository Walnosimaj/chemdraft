/**
 * SMILES export after an engine failure. The fallback for an engine that cannot be used writes the
 * molecule's STORED string when the drawing looks plain enough, and a stored string can be out of date:
 * a different molecule. A typed engine failure must therefore reach the caller (who reports the
 * engine's plain sentence), while an ordinary refusal still falls back as before.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { MoleculeObject } from "@chemdraft/chem-core";
import type { ExportWarning } from "@chemdraft/export-engine";
import { computeStructureIdentifiers } from "@chemdraft/rdkit-adapter/identifiers";
import { installNodeRdkitModuleLoader } from "@chemdraft/rdkit-adapter/node";
import { ensureRdkit, resetRdkitForTesting } from "../../rdkit-adapter/src/conformer";
import {
  RDKIT_ENGINE_FAILURE_MESSAGE,
  RdkitEngineFailureError,
  RdkitEngineRestartingError,
  rdkitEngineRawModuleForTesting
} from "../../rdkit-adapter/src/engineGuard";
import { rdkitEngineStackForTesting } from "../../rdkit-adapter/src/engineStack";
import { moleculeSmiles, type ComputeStructureIdentifiers } from "../src/moleculeSmiles";

beforeAll(() => installNodeRdkitModuleLoader());
afterAll(() => resetRdkitForTesting());

/** Cyclohexane as drawn, whose stored SMILES is out of date: "CO" (methanol). */
function cyclohexaneWithStaleStoredSmiles(): MoleculeObject {
  const atoms = Array.from({ length: 6 }, (_, index) => ({
    id: `a${index + 1}`, element: "C", formalCharge: 0,
    x: 100 + 20 * Math.cos(index * Math.PI / 3), y: 100 + 20 * Math.sin(index * Math.PI / 3)
  }));
  return {
    id: "ring", type: "molecule", x: 80, y: 80, width: 40, height: 40, rotation: 0, style: {},
    structureFormat: "smiles", structure: "CO", superatoms: [], rGroups: [], atoms,
    bonds: atoms.map((atom, index) => ({ id: `b${index + 1}`, fromAtomId: atom.id, toAtomId: atoms[(index + 1) % 6]!.id, order: "single" as const }))
  };
}

describe("Copy as SMILES after an engine failure", () => {
  it("lets a typed engine failure through instead of copying the stale stored string", async () => {
    const molecule = cyclohexaneWithStaleStoredSmiles();
    for (const error of [new RdkitEngineFailureError(new WebAssembly.RuntimeError("unreachable"), "get_smiles"),
      new RdkitEngineRestartingError()]) {
      const failing: ComputeStructureIdentifiers = async () => { throw error; };
      const warnings: ExportWarning[] = [];
      await expect(moleculeSmiles(molecule, 0, warnings, failing)).rejects.toBe(error);
    }
  });

  it("lets a real engine failure through, and the next export reads the current graph", async () => {
    const molecule = cyclohexaneWithStaleStoredSmiles();
    expect(await moleculeSmiles(molecule, 0, [], computeStructureIdentifiers)).toBe("C1CCCCC1");
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const front = await ensureRdkit();
      const raw = rdkitEngineRawModuleForTesting(front);
      const stack = raw && rdkitEngineStackForTesting(raw);
      expect(stack).toBeDefined();
      stack!.pointer.value = 64; // the engine's next call really traps
      const failed = moleculeSmiles(molecule, 0, [], computeStructureIdentifiers);
      await expect(failed).rejects.toBeInstanceOf(RdkitEngineFailureError);
      await expect(failed).rejects.toThrow(RDKIT_ENGINE_FAILURE_MESSAGE);
      await ensureRdkit();
      expect(await moleculeSmiles(molecule, 0, [], computeStructureIdentifiers)).toBe("C1CCCCC1");
    } finally {
      consoleError.mockRestore();
    }
  }, 60_000);

  it("keeps the ordinary fallback for an error that is not an engine failure", async () => {
    const molecule = cyclohexaneWithStaleStoredSmiles();
    const refusing: ComputeStructureIdentifiers = async () => { throw new Error("RDKit could not parse the molblock."); };
    expect(await moleculeSmiles(molecule, 0, [], refusing)).toBe("CO");
    expect(await moleculeSmiles(molecule, 0, [], async () => undefined)).toBe("CO");
  });
});
