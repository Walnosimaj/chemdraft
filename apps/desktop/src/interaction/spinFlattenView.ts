import type { MoleculeObject, ViewMatrix } from "@chemdraft/chem-core";
import { atomNearBond, atomPairOverlaps, LayoutSpatialGrid } from "@chemdraft/layout-engine";
import {
  medianBondLength2d,
  medianBondLength3d,
  projectSpin,
  type ScreenPlacement,
  type SpinProjection
} from "./spinOverlay";
import {
  quatFromAxisAngle,
  quatMultiply,
  quatNormalize,
  quatToViewMatrix,
  type Quaternion,
  type Vec3
} from "./rotation3d";

export const MAX_SPIN_FLATTEN_CANDIDATE_VIEWS = 241;
export const MAX_SPIN_FLATTEN_CONTACT_CHECKS = 250_000;

export interface SpinFlattenStereoCheck {
  readonly specifiedDoubleBondIds: ReadonlySet<string>;
  checkProjectedDoubleBonds(coords: ArrayLike<number>, view: ViewMatrix): string | undefined;
  checkProjectedDoubleBond(coords: ArrayLike<number>, view: ViewMatrix, bondId: string): string | undefined;
}

export interface SpinFlattenViewTurn {
  axis: "view-x" | "view-y" | "view-plane" | "double-bond";
  /** Positive/negative right-handed turn about the named axis. */
  direction: -1 | 1;
  degrees: number;
  /** Direction of a turn axis in the view plane, in degrees. */
  viewAxisDegrees?: number;
  bondId?: string;
}

export type SpinFlattenViewResult = {
  status: "ok";
  quaternion: Quaternion;
  projection: SpinProjection;
  turn?: SpinFlattenViewTurn;
  contactChecks: number;
} | {
  status: "refused";
  reason: string;
  /** The first stereo double bond that failed at the stopped view, in molecule bond order. */
  failingDoubleBondAtomIds: readonly [string, string] | undefined;
  closestTurn: SpinFlattenViewTurn;
  closestQuaternion: Quaternion;
  contactChecks: number;
};

type Candidate = {
  quaternion: Quaternion;
  projection: SpinProjection;
  defects: number;
  stereoIssue?: string;
  turn?: SpinFlattenViewTurn;
};

function unitBondAxis(coords: ArrayLike<number>, from: number, to: number): Vec3 {
  const axis: Vec3 = [
    coords[to * 3] - coords[from * 3],
    coords[to * 3 + 1] - coords[from * 3 + 1],
    coords[to * 3 + 2] - coords[from * 3 + 2]
  ];
  const length = Math.hypot(...axis);
  return length > 1e-12 ? [axis[0] / length, axis[1] / length, axis[2] / length] : [0, 0, 0];
}

/** Ledger spin3d-flatten-methyl-hidden-behind-chain and spin3d-flatten-refused-after-guarded-pull.
 * MainWindow calls this immediately before flatten, commits the returned quaternion, and runs the
 * ordinary flatten and identity guards on that view. Only the view changes; coordinates and chemistry
 * are never touched. Four view-plane axes and at most four failing bond axes are tried at 15 angles,
 * nearest first. Spatial prefiltering and both named caps bound every search. */
export function findSpinFlattenView(
  coords3d: ArrayLike<number>,
  molecule: Pick<MoleculeObject, "atoms" | "bonds">,
  current: Quaternion,
  placement: ScreenPlacement,
  stereo: SpinFlattenStereoCheck
): SpinFlattenViewResult {
  const atomIndex = new Map(molecule.atoms.map((atom, index) => [atom.id, index]));
  const bonds = molecule.bonds.flatMap(bond => {
    const from = atomIndex.get(bond.fromAtomId);
    const to = atomIndex.get(bond.toAtomId);
    return from === undefined || to === undefined ? [] : [{ from, to, bond }];
  });
  const pairs = bonds.map(({ from, to }) => [from, to] as const);
  const specifiedDoubleBonds = bonds.filter(({ bond }) =>
    bond.order === "double" && stereo.specifiedDoubleBondIds.has(bond.id));
  let contactChecks = 0;
  let candidateViews = 0;
  let workExceeded = false;

  const evaluate = (quaternion: Quaternion, turn?: SpinFlattenViewTurn): Candidate | undefined => {
    candidateViews += 1;
    const projection = projectSpin(coords3d, pairs, quaternion, placement);
    const points = projection.atoms.map(atom => ({ x: atom.sx, y: atom.sy }));
    const reference = medianBondLength2d(points, pairs) || medianBondLength3d(coords3d, pairs) * placement.scale || 1;
    const cutoff = 0.5 * reference;
    const atomGrid = new LayoutSpatialGrid(cutoff);
    const bondGrid = new LayoutSpatialGrid(cutoff);
    points.forEach((point, index) => atomGrid.add(index, point));
    pairs.forEach(([from, to], index) => bondGrid.add(index, points[from], points[to]));
    const spendContactCheck = () => {
      if (contactChecks >= MAX_SPIN_FLATTEN_CONTACT_CHECKS) {
        workExceeded = true;
        return false;
      }
      contactChecks += 1;
      return true;
    };
    const stereoIssue = stereo.checkProjectedDoubleBonds(coords3d, quatToViewMatrix(quaternion));
    let defects = stereoIssue ? 1 : 0;
    for (let i = 0; i < points.length; i += 1) {
      for (const j of atomGrid.query(points[i], points[i], cutoff)) {
        if (j <= i) continue;
        if (!spendContactCheck()) return undefined;
        if (atomPairOverlaps(Math.hypot(points[i].x - points[j].x, points[i].y - points[j].y), reference)) defects += 1;
      }
      for (const bondIndex of bondGrid.query(points[i], points[i], cutoff / 2)) {
        const [from, to] = pairs[bondIndex];
        if (i === from || i === to) continue;
        if (!spendContactCheck()) return undefined;
        if (atomNearBond(points[i], points[from], points[to], reference)) defects += 1;
      }
    }
    return { quaternion, projection, defects, stereoIssue, turn };
  };

  const tooLarge = (): SpinFlattenViewResult => ({
    status: "refused",
    reason: "too large to search for a better view",
    failingDoubleBondAtomIds: undefined,
    closestTurn: { axis: "view-x", direction: 1, degrees: 0, viewAxisDegrees: 0 },
    closestQuaternion: current,
    contactChecks
  });

  const starting = evaluate(current);
  if (!starting) return tooLarge();
  if (starting.defects === 0) {
    return { status: "ok", quaternion: current, projection: starting.projection, contactChecks };
  }
  const failingAt = (quaternion: Quaternion) => {
    const view = quatToViewMatrix(quaternion);
    return specifiedDoubleBonds.flatMap(indexed => {
      const issue = stereo.checkProjectedDoubleBond(coords3d, view, indexed.bond.id);
      return issue ? [{ indexed, issue }] : [];
    });
  };
  const initialFailures = failingAt(current);
  const failingDoubleBonds = initialFailures.slice(0, 4).map(({ indexed }) => indexed);
  let closestTurned: Candidate | undefined;
  const consider = (quaternion: Quaternion, turn: SpinFlattenViewTurn): Candidate | undefined => {
    const candidate = evaluate(quatNormalize(quaternion), turn);
    if (!candidate) return undefined;
    if (!closestTurned || candidate.defects < closestTurned.defects) closestTurned = candidate;
    return candidate;
  };

  const viewAxes = Array.from({ length: 4 }, (_, index) => {
    const viewAxisDegrees = index * 45;
    const radians = viewAxisDegrees * Math.PI / 180;
    return {
      axis: [Math.cos(radians), Math.sin(radians), 0] as Vec3,
      viewAxisDegrees,
      name: viewAxisDegrees === 0 ? "view-x" as const : viewAxisDegrees === 90 ? "view-y" as const : "view-plane" as const
    };
  });
  for (let degrees = 2; degrees <= 30 && candidateViews < MAX_SPIN_FLATTEN_CANDIDATE_VIEWS; degrees += 2) {
    const angle = degrees * Math.PI / 180;
    const turns: { axis: Vec3; turn: SpinFlattenViewTurn; local: boolean }[] = [];
    for (const { axis, name, viewAxisDegrees } of viewAxes) {
      for (const direction of [1, -1] as const) {
        turns.push({ axis, local: false, turn: { axis: name, direction, degrees, viewAxisDegrees } });
      }
    }
    for (const { bond, from, to } of failingDoubleBonds) {
      for (const direction of [1, -1] as const) turns.push({
        axis: unitBondAxis(coords3d, from, to), local: true,
        turn: { axis: "double-bond", direction, degrees, bondId: bond.id }
      });
    }
    for (const { axis, turn, local } of turns) {
      if (candidateViews >= MAX_SPIN_FLATTEN_CANDIDATE_VIEWS) break;
      const rotation = quatFromAxisAngle(axis, turn.direction * angle);
      const quaternion = local ? quatMultiply(current, rotation) : quatMultiply(rotation, current);
      const candidate = consider(quaternion, turn);
      if (workExceeded) return tooLarge();
      if (candidate?.defects === 0) {
        return {
          status: "ok",
          quaternion: candidate.quaternion,
          projection: candidate.projection,
          turn,
          contactChecks
        };
      }
    }
  }

  const stopped = closestTurned ?? starting;
  const failures = failingAt(stopped.quaternion);
  const first = failures[0]?.indexed.bond;
  return {
    status: "refused",
    reason: failures.map(({ issue }) => issue).join(" ") || stopped.stereoIssue ||
      "No overlap-free flatten view was found within 30 degrees.",
    failingDoubleBondAtomIds: first ? [first.fromAtomId, first.toAtomId] : undefined,
    closestTurn: stopped.turn ?? { axis: "view-x", direction: 1, degrees: 0, viewAxisDegrees: 0 },
    closestQuaternion: stopped.quaternion,
    contactChecks
  };
}
