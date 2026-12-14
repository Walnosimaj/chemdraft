import type { MoleculeObject } from "@chemdraft/chem-core";
import type { Engine3dWorkspaceSessionState } from "../engine3dSidecar";
import type { Engine3DCoordinate } from "@chemdraft/engine3d-api";

export type Interactive3dWorkspaceState = {
  openId: number;
  objectId: string;
  source: string;
  bridgeAvailable: boolean;
  status: string;
  session?: Engine3dWorkspaceSessionState;
  selectedAtomIds: readonly string[];
  atoms: readonly Interactive3dAtom[];
  bonds: readonly Interactive3dBond[];
  energyLabel?: string;
  dragVisualTarget?: Interactive3dDragVisualTarget;
};

type Interactive3dDragVisualTarget = {
  generation: number;
  atomId: string;
  target: Engine3DCoordinate;
};

export type Interactive3dDragSchedulerState = {
  generation: number;
  openId: number;
  atomId: string;
  session: Engine3dWorkspaceSessionState;
  beginPending: boolean;
  latestTarget?: Engine3DCoordinate;
  pendingUpdate: boolean;
  updateInFlight: boolean;
  ending: boolean;
  lastSentAt: number;
  timer?: number;
  updatePromise?: Promise<void>;
};

type Interactive3dAtom = {
  id: string;
  element: string;
};

type Interactive3dBond = {
  fromAtomId: string;
  toAtomId: string;
  order: string | number;
};

function formatInteractive3dEnergy(value: number): string {
  if (!Number.isFinite(value)) {
    return "n/a";
  }
  return Math.abs(value) >= 10000 ? value.toExponential(3) : value.toFixed(3);
}

/**
 * The status the engine's geometry guard reports when it refuses a relaxation step: it puts the
 * coordinates back to the shape before the step but keeps the optimizer's energy, which is the energy
 * of the refused shape. The engine sends it although Engine3DForceFieldStatus does not list it.
 */
const Interactive3dGuardedForceFieldStatus = "guarded";

export function interactive3dEnergyLabel(session: Engine3dWorkspaceSessionState): string | undefined {
  const forceField = session.forceField;
  if (forceField) {
    if ((forceField.status as string) === Interactive3dGuardedForceFieldStatus) {
      // The report's energy belongs to the refused step, and the shape kept (which includes the pull)
      // was never evaluated, so no number describes the shape on screen: show none. The engine's reason
      // (forceField.warning) is left out to keep the readout short.
      return `${forceField.name} step refused · shape kept, energy not recomputed`;
    }
    const energy = typeof forceField.energy === "number" && Number.isFinite(forceField.energy)
      ? ` · ${formatInteractive3dEnergy(forceField.energy)} ${forceField.energyUnits ?? "kJ/mol"}`
      : "";
    return `${forceField.name} ${forceField.status}${energy}`;
  }
  return session.energy !== undefined ? `Energy ${formatInteractive3dEnergy(session.energy)}` : undefined;
}

export function interactive3dPostOpenSessionChanged(
  previous: Engine3dWorkspaceSessionState,
  next: Engine3dWorkspaceSessionState
): boolean {
  return next.coordinateRevision !== previous.coordinateRevision ||
    next.lastCoordinateReason !== previous.lastCoordinateReason ||
    next.energy !== previous.energy ||
    next.forceField?.status !== previous.forceField?.status ||
    next.errors.length !== previous.errors.length ||
    next.warnings.length !== previous.warnings.length ||
    next.closed !== previous.closed ||
    next.exited !== previous.exited;
}

export function interactive3dPostOpenPollingComplete(session: Engine3dWorkspaceSessionState): boolean {
  return session.lastCoordinateReason === "initial-relax" ||
    session.closed ||
    session.exited ||
    session.errors.length > 0;
}

export const INTERACTIVE_3D_DRAG_UPDATE_INTERVAL_MS = 33;
export const INTERACTIVE_3D_POST_OPEN_POLL_COUNT = 8;
export const INTERACTIVE_3D_POST_OPEN_POLL_MS = 90;

export function interactive3dAtomsForMolecule(molecule: MoleculeObject): readonly Interactive3dAtom[] {
  return molecule.atoms.map((atom) => ({
    id: atom.id,
    element: atom.element
  }));
}

export function interactive3dBondsForMolecule(molecule: MoleculeObject): readonly Interactive3dBond[] {
  return molecule.bonds.map((bond) => ({
    fromAtomId: bond.fromAtomId,
    toAtomId: bond.toAtomId,
    order: bond.order
  }));
}
