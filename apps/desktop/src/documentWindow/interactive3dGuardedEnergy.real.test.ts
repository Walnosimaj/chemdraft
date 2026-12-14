// Ethanol (heavy atoms only) pulled through the real WebAssembly module until the engine's geometry
// guard refuses a relaxation step. The guard puts the previous shape back but reports the refused
// step's energy; the desktop readout for that state must show no energy.
import { afterAll, describe, expect, it } from "vitest";
import {
  beginEngine3dWorkspaceDrag, closeEngine3dWorkspaceSession, createEngine3dSessionInputFromMolecule,
  openEngine3dWorkspaceSession, pollEngine3dWorkspaceSessionState, setEngine3dTransportForTesting,
  updateEngine3dWorkspaceDrag
} from "../engine3dSidecar";
import { createEngine3dModuleTransport } from "../engine3dWasm/engine3dModuleHost";
import { createEngine3dNodeWorkerFactory } from "../engine3dWasm/engine3dNodeWorker";
import { createPhase4Document, getSelectedMolecule, insertNativeMolfileMolecule } from "../documentWorkflow";
import { interactive3dEnergyLabel } from "./interactive3dWorkspaceModel";

const ETHANOL = `ethanol
  ChemDraft

  3  2  0  0  0  0  0  0  0  0999 V2000
    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0
    1.2990    0.7500    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0
    2.5981    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0
  1  2  1  0  0  0  0  0  0  0  0  0
  2  3  1  0  0  0  0  0  0  0  0  0
M  END
`;

/** Offsets (Å) of the oxygen from where the pull starts; the pull back across the molecule (-8) is refused. */
const PULLS = [0.5, 1, 2, 3, 5, 8, 12, -3, -8, 20];

afterAll(() => setEngine3dTransportForTesting());

describe("a step the real engine's guard refuses", () => {
  it("is shown without an energy, while the steps it accepts keep their energies", { timeout: 120_000 }, async () => {
    setEngine3dTransportForTesting(createEngine3dModuleTransport({ workerFactory: createEngine3dNodeWorkerFactory(), log: () => {} }));
    const drawn = insertNativeMolfileMolecule(createPhase4Document(), { x: 300, y: 300 }, ETHANOL, "molfile-v2000");
    const molecule = getSelectedMolecule(drawn)!;
    const [c1, c2, o] = molecule.atoms.map(atom => atom.id);
    // An ethanol skeleton in ångström, so the module starts from a sensible shape.
    const seed = { [c1]: { x: -1.2, y: -0.25, z: 0 }, [c2]: { x: 0.1, y: 0.5, z: 0 }, [o]: { x: 1.3, y: -0.2, z: 0 } };
    let state = await openEngine3dWorkspaceSession({
      input: { ...createEngine3dSessionInputFromMolecule(molecule), coords3dByAtomId: seed }
    });
    try {
      state = await beginEngine3dWorkspaceDrag(state, o);
      const start = state.coords3dByAtomId![o];
      const statuses: string[] = [];
      for (const d of PULLS) {
        state = await updateEngine3dWorkspaceDrag(state, o, { x: start.x + d, y: start.y + d / 2, z: start.z - d });
        state = await pollEngine3dWorkspaceSessionState(state);
        expect(state.errors).toEqual([]);
        const forceField = state.forceField!;
        statuses.push(forceField.status);
        const label = interactive3dEnergyLabel(state);
        if ((forceField.status as string) === "guarded") {
          // The engine did send an energy (the refused step's), and the readout does not show it.
          expect(Number.isFinite(forceField.energy)).toBe(true);
          expect(forceField.warning).toMatch(/^Rejected UFF step because /);
          expect(label).toBe("UFF step refused · shape kept, energy not recomputed");
          expect(label).not.toMatch(/\d/);
        } else if (Number.isFinite(forceField.energy)) {
          expect(label).toMatch(new RegExp(`^UFF ${forceField.status} · -?[\\d.e+]+ kJ/mol$`));
        }
      }
      // The pull must actually have reached the guard, or this test proves nothing.
      expect(statuses).toContain("guarded");
      expect(statuses.some(status => status !== "guarded")).toBe(true);
    } finally {
      await closeEngine3dWorkspaceSession(state);
    }
  });
});
