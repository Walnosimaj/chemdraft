import type { Engine3DForceFieldReport } from "@chemdraft/engine3d-api";
import { describe, expect, it } from "vitest";
import type { Engine3dWorkspaceSessionState } from "../engine3dSidecar";
import { interactive3dEnergyLabel } from "./interactive3dWorkspaceModel";

function session(overrides: Partial<Engine3dWorkspaceSessionState> = {}): Engine3dWorkspaceSessionState {
  return {
    processSessionId: "process-1",
    requestSerial: 2,
    coordinateRevision: 1,
    selectedAtomIds: [],
    closed: false,
    exited: false,
    warnings: [],
    errors: [],
    ...overrides
  };
}

/** The report the engine sends when its geometry guard refuses a step: the refused step's energy, a reason. */
function guardedReport(overrides: Partial<Engine3DForceFieldReport> = {}): Engine3DForceFieldReport {
  return {
    name: "UFF",
    // The engine sends "guarded" although Engine3DForceFieldStatus does not list it.
    status: "guarded" as Engine3DForceFieldReport["status"],
    energy: 280.742,
    energyUnits: "kJ/mol",
    avogadroBacked: true,
    warning: "Rejected UFF step because a bond stretched too far.",
    ...overrides
  };
}

describe("interactive3dEnergyLabel", () => {
  it("shows no energy for a refused (guarded) step, only that the shape was kept and not re-evaluated", () => {
    const label = interactive3dEnergyLabel(session({ energy: 280.742, forceField: guardedReport() }));
    expect(label).toBe("UFF step refused · shape kept, energy not recomputed");
    expect(label).not.toMatch(/\d/);
    expect(label).not.toContain("kJ/mol");
  });

  it("shows no number for a guarded report whatever its energy, and keeps the force field's name", () => {
    for (const energy of [-12.5, 0, 280.742, 123456.789, undefined]) {
      const label = interactive3dEnergyLabel(session({ energy: 99, forceField: guardedReport({ name: "MMFF94", energy }) }));
      expect(label).toBe("MMFF94 step refused · shape kept, energy not recomputed");
    }
  });

  it("keeps every other status's label exactly as before: name, status and the report's energy", () => {
    const cases: [Engine3DForceFieldReport, string][] = [
      [{ name: "UFF", status: "converged", energy: -1.2, energyUnits: "kJ/mol" }, "UFF converged · -1.200 kJ/mol"],
      [{ name: "UFF", status: "running", energy: 164.797242, energyUnits: "kJ/mol" }, "UFF running · 164.797 kJ/mol"],
      [{ name: "UFF", status: "not-converged", energy: 12345.6789 }, "UFF not-converged · 1.235e+4 kJ/mol"],
      [{ name: "UFF", status: "optimized", energy: 3, energyUnits: "kcal/mol" }, "UFF optimized · 3.000 kcal/mol"],
      [{ name: "UFF", status: "running", warning: "UFF energy exceeded the display range during constrained local relaxation." },
        "UFF running"],
      [{ name: "UFF", status: "failed", energy: Number.NaN }, "UFF failed"],
      [{ name: "UFF", status: "not-run" }, "UFF not-run"]
    ];
    for (const [forceField, expected] of cases) {
      expect(interactive3dEnergyLabel(session({ energy: 7, forceField }))).toBe(expected);
    }
  });

  it("without a force-field report falls back to the session energy, or to no label", () => {
    expect(interactive3dEnergyLabel(session({ energy: 4.25 }))).toBe("Energy 4.250");
    expect(interactive3dEnergyLabel(session())).toBeUndefined();
  });
});
