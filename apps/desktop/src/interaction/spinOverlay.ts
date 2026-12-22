/**
 * Phase 4 — pure projection math for the in-canvas 3D spin overlay.
 *
 * Sibling to `rotation3d.ts` / `camera.ts`: no React, no DOM, fully unit-tested.
 * Given a 3D conformer and the current trackball orientation, it produces
 * screen-space atom positions and depth-sorted bonds so the overlay renderer can
 * paint in painter's order (far → near) and occlusion reads correctly while
 * spinning.
 *
 * FRAME: the conformer is in the math frame (y up, z toward viewer). Screen output
 * is in the document frame (y DOWN), so projected y is negated here — the same
 * convention the flatten commit (Phase 5) uses. The overlay never mutates the
 * document; it is transient until the user releases (Phase 5) or presses Esc.
 */

import { createEmptyDocument, type MoleculeObject, type ViewMatrix } from "@chemdraft/chem-core";
import { planPageSvgRender, type PageSvgElementFragment } from "@chemdraft/layout-engine";
import { projectedDoubleBondSides } from "./projectedDoubleBondSides";
import {
  projectPoint,
  quatFromAxisAngle,
  quatIdentity,
  quatMultiply,
  quatNormalize,
  quatToViewMatrix,
  type Quaternion,
  type Vec3
} from "./rotation3d";

/** One bond renderer for every spin projection; stereo display is restored on flatten. */
export function spinJoinedBondFragments(
  molecule: MoleculeObject,
  projection: SpinProjection,
  weights: readonly (number | undefined)[]
): PageSvgElementFragment[] {
  const projected: MoleculeObject = {
    ...molecule,
    rotation: 0,
    atoms: molecule.atoms.map((atom, index) => ({ ...atom, x: projection.atoms[index].sx, y: projection.atoms[index].sy })),
    bonds: molecule.bonds.map((bond, index) => ({ ...bond, display: { ...bond.display, bondStyle: undefined, depthWeight: weights[index] } }))
  };
  projected.bonds = projectedDoubleBondSides(projected, molecule);
  const page = { ...createEmptyDocument().pages[0], objects: [projected] };
  const layers: PageSvgElementFragment[] = [];
  const visit = (fragment: PageSvgElementFragment) => {
    if (fragment.attrs["data-bond-layer-id"]) {
      layers.push({ ...fragment, children: fragment.children.filter((child) =>
        child.kind === "element" && !String(child.attrs.class ?? "").includes("hit-target") &&
        !String(child.attrs.class ?? "").includes("hover")) });
    } else fragment.children.forEach((child) => { if (child.kind === "element") visit(child); });
  };
  planPageSvgRender(page).fragments.forEach((fragment) => { if (fragment.kind === "element") visit(fragment); });
  const depths = new Map(molecule.bonds.map((bond, index) => [bond.id, weights[index] ?? 0.5]));
  return layers.sort((a, b) => (depths.get(String(a.attrs["data-bond-layer-id"])) ?? 0.5) -
    (depths.get(String(b.attrs["data-bond-layer-id"])) ?? 0.5));
}

function vlen(v: Vec3): number {
  return Math.hypot(v[0], v[1], v[2]);
}
function vnorm(v: Vec3): Vec3 {
  const len = vlen(v);
  return len < 1e-12 ? [0, 0, 0] : [v[0] / len, v[1] / len, v[2] / len];
}
function vdot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
function vcross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function clamp(value: number, lo: number, hi: number): number {
  return value < lo ? lo : value > hi ? hi : value;
}

/**
 * Symmetric 3×3 eigen-decomposition via cyclic Jacobi rotations. Returns eigenvalues
 * and their (column) eigenvectors. Used only for the small covariance matrix below.
 * Exported for tests only. Each step applies A' = Jᵀ A J with J = [[c, s], [-s, c]] in the (p, q)
 * plane, which zeroes a'_pq for θ = ½·atan2(−2a_pq, a_pp − a_qq) (same convention as
 * `jacobiEigenSymmetric4`).
 */
export function jacobiEigen3(input: readonly (readonly number[])[]): { values: number[]; vectors: Vec3[] } {
  const m = input.map((row) => row.slice());
  const v = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1]
  ];
  for (let sweep = 0; sweep < 50; sweep += 1) {
    let p = 0;
    let q = 1;
    let max = Math.abs(m[0][1]);
    if (Math.abs(m[0][2]) > max) {
      max = Math.abs(m[0][2]);
      p = 0;
      q = 2;
    }
    if (Math.abs(m[1][2]) > max) {
      max = Math.abs(m[1][2]);
      p = 1;
      q = 2;
    }
    if (max < 1e-12) break;
    const phi = 0.5 * Math.atan2(-2 * m[p][q], m[p][p] - m[q][q]);
    const c = Math.cos(phi);
    const s = Math.sin(phi);
    for (let k = 0; k < 3; k += 1) {
      const mkp = m[k][p];
      const mkq = m[k][q];
      m[k][p] = c * mkp - s * mkq;
      m[k][q] = s * mkp + c * mkq;
    }
    for (let k = 0; k < 3; k += 1) {
      const mpk = m[p][k];
      const mqk = m[q][k];
      m[p][k] = c * mpk - s * mqk;
      m[q][k] = s * mpk + c * mqk;
    }
    for (let k = 0; k < 3; k += 1) {
      const vkp = v[k][p];
      const vkq = v[k][q];
      v[k][p] = c * vkp - s * vkq;
      v[k][q] = s * vkp + c * vkq;
    }
  }
  return {
    values: [m[0][0], m[1][1], m[2][2]],
    vectors: [0, 1, 2].map((col): Vec3 => [v[0][col], v[1][col], v[2][col]])
  };
}

/**
 * A readable opening orientation for a freshly generated conformer. OCL embeds at an
 * arbitrary angle that often projects edge-on; this turns the molecule's principal
 * plane (smallest-variance axis = best-fit plane normal) toward the viewer, then adds
 * a gentle tilt so it still reads as 3D rather than a flat 2D copy.
 */
export function initialViewQuaternion(coords3d: ArrayLike<number>): Quaternion {
  const n = coords3d.length / 3;
  if (n < 3) return quatIdentity();
  const c = conformerCentroid(coords3d);
  const cov = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0]
  ];
  for (let i = 0; i < n; i += 1) {
    const dx = coords3d[i * 3] - c[0];
    const dy = coords3d[i * 3 + 1] - c[1];
    const dz = coords3d[i * 3 + 2] - c[2];
    cov[0][0] += dx * dx;
    cov[0][1] += dx * dy;
    cov[0][2] += dx * dz;
    cov[1][1] += dy * dy;
    cov[1][2] += dy * dz;
    cov[2][2] += dz * dz;
  }
  cov[1][0] = cov[0][1];
  cov[2][0] = cov[0][2];
  cov[2][1] = cov[1][2];

  const { values, vectors } = jacobiEigen3(cov);
  let minIndex = 0;
  if (values[1] < values[minIndex]) minIndex = 1;
  if (values[2] < values[minIndex]) minIndex = 2;
  const normal = vnorm(vectors[minIndex]);
  if (vlen(normal) < 1e-9) return quatIdentity();

  const target: Vec3 = [0, 0, 1]; // toward the viewer
  const d = clamp(vdot(normal, target), -1, 1);
  let faceOn: Quaternion;
  if (d > 0.9999) {
    faceOn = quatIdentity();
  } else if (d < -0.9999) {
    faceOn = quatFromAxisAngle([1, 0, 0], Math.PI);
  } else {
    faceOn = quatFromAxisAngle(vcross(normal, target), Math.acos(d));
  }
  // Gentle 3/4 tilt (~23°) so the depth reads without foreshortening the rings.
  const tilt = quatFromAxisAngle([1, 0.5, 0], 0.4);
  return quatNormalize(quatMultiply(tilt, faceOn));
}

export interface ScreenPlacement {
  /** Document-space center the overlay is drawn around (the molecule's 2D centroid). */
  centerX: number;
  centerY: number;
  /** Document px per conformer unit (≈ median 2D bond length / median 3D bond length). */
  scale: number;
}

export interface SpinOverlayBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Ledger interactive3d-press-low-in-view-flattens: the pointer caller passes the live projected
 * atom centers here, then uses the joined box for its outside-to-flatten hit test. */
export function spinOverlayRotateBox(
  selectionBox: SpinOverlayBox,
  shownAtomPoints: readonly { x: number; y: number }[]
): SpinOverlayBox {
  if (shownAtomPoints.length === 0) return { ...selectionBox };
  const left = Math.min(selectionBox.x, ...shownAtomPoints.map(point => point.x));
  const top = Math.min(selectionBox.y, ...shownAtomPoints.map(point => point.y));
  const right = Math.max(selectionBox.x + selectionBox.width, ...shownAtomPoints.map(point => point.x));
  const bottom = Math.max(selectionBox.y + selectionBox.height, ...shownAtomPoints.map(point => point.y));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export interface SymmetricEigen4 {
  /** Diagonal after the sweeps: the eigenvalues, in column order of `vectors`. */
  values: number[];
  /** Row-major 4×4; column j is the eigenvector for values[j]. */
  vectors: number[][];
  /** Largest remaining |off-diagonal| element. */
  offDiagonal: number;
}

/** Cyclic-by-largest symmetric Jacobi for a 4×4 matrix. Exported for tests only.
 * Each step applies A' = Jᵀ A J with J = [[c, s], [-s, c]] in the (p, q) plane, i.e. column p becomes
 * c·p − s·q and column q becomes s·p + c·q. Then a'_pq = ½(a_pp − a_qq)·sin 2θ + a_pq·cos 2θ, which
 * vanishes for θ = ½·atan2(−2a_pq, a_pp − a_qq). Eigenvectors accumulate as V' = V J. */
export function jacobiEigenSymmetric4(matrix: readonly (readonly number[])[]): SymmetricEigen4 {
  const n = matrix.map(row => [...row]);
  const vectors = [
    [1, 0, 0, 0],
    [0, 1, 0, 0],
    [0, 0, 1, 0],
    [0, 0, 0, 1]
  ];
  const offDiagonal = () => {
    let largest = 0;
    for (let row = 0; row < 4; row += 1) {
      for (let column = row + 1; column < 4; column += 1) largest = Math.max(largest, Math.abs(n[row][column]));
    }
    return largest;
  };
  for (let sweep = 0; sweep < 60; sweep += 1) {
    let p = 0;
    let q = 1;
    let largest = 0;
    for (let row = 0; row < 4; row += 1) {
      for (let column = row + 1; column < 4; column += 1) {
        if (Math.abs(n[row][column]) > largest) {
          largest = Math.abs(n[row][column]);
          p = row;
          q = column;
        }
      }
    }
    if (largest < 1e-12) break;
    const angle = 0.5 * Math.atan2(-2 * n[p][q], n[p][p] - n[q][q]);
    const c = Math.cos(angle);
    const sine = Math.sin(angle);
    for (let k = 0; k < 4; k += 1) {
      const nkp = n[k][p];
      const nkq = n[k][q];
      n[k][p] = c * nkp - sine * nkq;
      n[k][q] = sine * nkp + c * nkq;
    }
    for (let k = 0; k < 4; k += 1) {
      const npk = n[p][k];
      const nqk = n[q][k];
      n[p][k] = c * npk - sine * nqk;
      n[q][k] = sine * npk + c * nqk;
    }
    for (let k = 0; k < 4; k += 1) {
      const vkp = vectors[k][p];
      const vkq = vectors[k][q];
      vectors[k][p] = c * vkp - sine * vkq;
      vectors[k][q] = sine * vkp + c * vkq;
    }
  }
  return { values: [n[0][0], n[1][1], n[2][2], n[3][3]], vectors, offDiagonal: offDiagonal() };
}

/** Horn's 4×4 quaternion matrix for target ≈ R(q)·source. Exported for tests only. */
export function hornQuaternionMatrix(source: readonly Vec3[], target: readonly Vec3[]): number[][] {
  const s = Array.from({ length: 3 }, () => [0, 0, 0]);
  for (let i = 0; i < source.length; i += 1) {
    for (let row = 0; row < 3; row += 1) {
      for (let column = 0; column < 3; column += 1) s[row][column] += source[i][row] * target[i][column];
    }
  }
  return [
    [s[0][0] + s[1][1] + s[2][2], s[1][2] - s[2][1], s[2][0] - s[0][2], s[0][1] - s[1][0]],
    [s[1][2] - s[2][1], s[0][0] - s[1][1] - s[2][2], s[0][1] + s[1][0], s[2][0] + s[0][2]],
    [s[2][0] - s[0][2], s[0][1] + s[1][0], -s[0][0] + s[1][1] - s[2][2], s[1][2] + s[2][1]],
    [s[0][1] - s[1][0], s[2][0] + s[0][2], s[1][2] + s[2][1], -s[0][0] - s[1][1] + s[2][2]]
  ];
}

/** Largest-eigenvector solution of Horn's 4×4 quaternion fit, by symmetric Jacobi sweeps.
 * Exported for tests only. */
export function hornFittedQuaternion(source: readonly Vec3[], target: readonly Vec3[]): Quaternion {
  const { values, vectors } = jacobiEigenSymmetric4(hornQuaternionMatrix(source, target));
  let largest = 0;
  for (let i = 1; i < 4; i += 1) if (values[i] > values[largest]) largest = i;
  const fitted = quatNormalize({
    w: vectors[0][largest],
    x: vectors[1][largest],
    y: vectors[2][largest],
    z: vectors[3][largest]
  });
  return fitted.w < 0 ? { w: -fitted.w, x: -fitted.x, y: -fitted.y, z: -fitted.z } : fitted;
}

function solve3(matrix: number[][], rhs: number[]): Vec3 | undefined {
  const a = matrix.map((row, index) => [...row, rhs[index]]);
  for (let column = 0; column < 3; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < 3; row += 1) if (Math.abs(a[row][column]) > Math.abs(a[pivot][column])) pivot = row;
    if (Math.abs(a[pivot][column]) < 1e-12) return undefined;
    [a[column], a[pivot]] = [a[pivot], a[column]];
    for (let row = column + 1; row < 3; row += 1) {
      const factor = a[row][column] / a[column][column];
      for (let k = column; k < 4; k += 1) a[row][k] -= factor * a[column][k];
    }
  }
  const answer = [0, 0, 0];
  for (let row = 2; row >= 0; row -= 1) {
    answer[row] = (a[row][3] - a[row].slice(row + 1, 3).reduce((sum, value, i) => sum + value * answer[row + 1 + i], 0)) / a[row][row];
  }
  return [answer[0], answer[1], answer[2]];
}

type ProjectedFitRow = readonly [number, number, Vec3];

/** Fit the two observed coordinates and an optimal positive uniform page-pixels-per-conformer-unit scale.
 * Horn's unused z=0 residual and the drawing's absolute pixel size must not distort the rotation. */
function projectedFit(source: readonly Vec3[], target: readonly Vec3[], quaternion: Quaternion) {
  const matrix = quatToViewMatrix(quaternion);
  let rotated = source.map(point => projectPoint(matrix, point));
  let projectedEnergy = 0;
  let correlation = 0;
  for (let index = 0; index < rotated.length; index += 1) {
    projectedEnergy += rotated[index][0] ** 2 + rotated[index][1] ** 2;
    correlation += rotated[index][0] * target[index][0] + rotated[index][1] * target[index][1];
  }
  let scale = projectedEnergy > 1e-12 ? correlation / projectedEnergy : 1;
  let fittedQuaternion = quaternion;
  if (scale <= 0) {
    fittedQuaternion = quatNormalize(quatMultiply(quatFromAxisAngle([0, 0, 1], Math.PI), quaternion));
    rotated = rotated.map((point): Vec3 => [-point[0], -point[1], point[2]]);
    scale = -scale;
  }
  const rows: ProjectedFitRow[] = rotated.map((point, index) => {
    const scaled: Vec3 = [point[0] * scale, point[1] * scale, point[2] * scale];
    return [scaled[0] - target[index][0], scaled[1] - target[index][1], scaled];
  });
  return {
    quaternion: fittedQuaternion,
    scale,
    rows,
    error: rows.reduce((sum, row) => sum + row[0] ** 2 + row[1] ** 2, 0)
  };
}

function refineProjectedFit(initial: Quaternion, source: readonly Vec3[], target: readonly Vec3[]): Quaternion {
  let quaternion = projectedFit(source, target, initial).quaternion;
  for (let iteration = 0; iteration < 16; iteration += 1) {
    const fit = projectedFit(source, target, quaternion);
    quaternion = fit.quaternion;
    const { rows, error: before } = fit;
    const hessian = Array.from({ length: 3 }, () => [0, 0, 0]);
    const gradient = [0, 0, 0];
    for (const [rx, ry, point] of rows) {
      const derivatives = [[0, point[2], -point[1]], [-point[2], 0, point[0]]];
      for (const [axis, derivative] of derivatives.entries()) {
        const residual = axis === 0 ? rx : ry;
        for (let row = 0; row < 3; row += 1) {
          gradient[row] += derivative[row] * residual;
          for (let column = 0; column < 3; column += 1) hessian[row][column] += derivative[row] * derivative[column];
        }
      }
    }
    const step = solve3(hessian, gradient.map(value => -value));
    if (!step || vlen(step) < 1e-10) break;
    const length = vlen(step);
    const capped: Vec3 = length > 0.5
      ? [step[0] * 0.5 / length, step[1] * 0.5 / length, step[2] * 0.5 / length]
      : step;
    let factor = 1;
    let improved = false;
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const delta = quatFromAxisAngle(capped, length > 0.5 ? 0.5 * factor : length * factor);
      const candidate = projectedFit(source, target, quatNormalize(quatMultiply(delta, quaternion)));
      if (candidate.scale > 0 && candidate.error < before) {
        quaternion = candidate.quaternion;
        improved = true;
        break;
      }
      factor /= 2;
    }
    if (!improved) break;
  }
  return quaternion;
}

function nonCollinear(points: readonly Vec3[]): boolean {
  if (points.length < 3) return false;
  const origin = points[0];
  for (let i = 1; i < points.length - 1; i += 1) {
    const a: Vec3 = [points[i][0] - origin[0], points[i][1] - origin[1], points[i][2] - origin[2]];
    for (let j = i + 1; j < points.length; j += 1) {
      const b: Vec3 = [points[j][0] - origin[0], points[j][1] - origin[1], points[j][2] - origin[2]];
      if (vlen(vcross(a, b)) > 1e-9) return true;
    }
  }
  return false;
}

/** Ledger spin3d-plain-molecule-opens-turned: swap this for initialViewQuaternion at open. Horn's
 * absolute-orientation method starts a proper-rotation fit on the 3×2 problem (drawn z = 0), refined
 * with an optimal uniform scale; page y is negated exactly as in projectSpin. A mirrored drawing selects
 * the other molecular face through a proper 3D rotation, never a reflection. Fewer than three
 * non-collinear atoms keeps the old view. */
export function drawingFittedViewQuaternion(
  coords3d: ArrayLike<number>,
  drawnPoints: readonly { x: number; y: number }[]
): Quaternion {
  const count = coords3d.length / 3;
  if (count !== drawnPoints.length || !Number.isInteger(count)) return initialViewQuaternion(coords3d);
  const sourceCenter = conformerCentroid(coords3d);
  const targetCenter = drawnPoints.reduce((sum, point) => ({ x: sum.x + point.x / count, y: sum.y + point.y / count }), { x: 0, y: 0 });
  const source: Vec3[] = [];
  const target: Vec3[] = [];
  for (let i = 0; i < count; i += 1) {
    source.push([coords3d[i * 3] - sourceCenter[0], coords3d[i * 3 + 1] - sourceCenter[1], coords3d[i * 3 + 2] - sourceCenter[2]]);
    target.push([drawnPoints[i].x - targetCenter.x, -(drawnPoints[i].y - targetCenter.y), 0]);
  }
  if (!nonCollinear(source) || !nonCollinear(target)) return initialViewQuaternion(coords3d);
  const tiltStarts = Array.from({ length: 8 }, (_, index) => {
    const angle = index * Math.PI / 4;
    return [Math.cos(angle), Math.sin(angle), 0] as Vec3;
  }).flatMap(axis => [quatFromAxisAngle(axis, Math.PI / 3), quatFromAxisAngle(axis, -Math.PI / 3)]);
  const starts = [
    hornFittedQuaternion(source, target), quatIdentity(), ...tiltStarts,
    quatFromAxisAngle([1, 0, 0], Math.PI), quatFromAxisAngle([0, 1, 0], Math.PI),
    quatFromAxisAngle([0, 0, 1], Math.PI), quatFromAxisAngle([1, 1, 0], Math.PI),
    quatFromAxisAngle([1, -1, 0], Math.PI)
  ];
  let best = projectedFit(source, target, starts[0]).quaternion;
  let bestError = Infinity;
  for (const start of starts) {
    const candidate = projectedFit(source, target, refineProjectedFit(start, source, target));
    if (candidate.scale > 0 && candidate.error < bestError) {
      best = candidate.quaternion;
      bestError = candidate.error;
    }
  }
  return best;
}

export interface SpinAtom {
  index: number;
  sx: number;
  sy: number;
  depth: number; // rotated z; larger = nearer the viewer
}

export interface SpinBond {
  from: number;
  to: number;
  /** Index into the caller's bondPairs array (stable across the depth sort), so the
   *  renderer can look up per-bond data such as bond order. */
  index: number;
  depth: number; // average endpoint depth; used for painter's-order sort
}

export interface SpinProjection {
  atoms: SpinAtom[];
  /** Bonds sorted far → near (ascending depth) for painter's-order rendering. */
  bonds: SpinBond[];
}

type BondPair = readonly [number, number];

function atomAt(coords3d: ArrayLike<number>, index: number): Vec3 {
  return [coords3d[index * 3], coords3d[index * 3 + 1], coords3d[index * 3 + 2]];
}

/** Centroid of the conformer (so rotation pivots about the molecule's center). */
export function conformerCentroid(coords3d: ArrayLike<number>): Vec3 {
  const n = coords3d.length / 3;
  if (n === 0) return [0, 0, 0];
  let x = 0;
  let y = 0;
  let z = 0;
  for (let i = 0; i < n; i += 1) {
    x += coords3d[i * 3];
    y += coords3d[i * 3 + 1];
    z += coords3d[i * 3 + 2];
  }
  return [x / n, y / n, z / n];
}

/** Median 3D bond length over the given bond pairs (0 if none measurable). */
export function medianBondLength3d(coords3d: ArrayLike<number>, bondPairs: readonly BondPair[]): number {
  const lengths = bondPairs
    .map(([a, b]) => {
      const pa = atomAt(coords3d, a);
      const pb = atomAt(coords3d, b);
      return Math.hypot(pa[0] - pb[0], pa[1] - pb[1], pa[2] - pb[2]);
    })
    .filter((value) => value > 0)
    .sort((a, b) => a - b);
  return median(lengths);
}

/** Median 2D bond length over the given bond pairs of screen/page atoms. */
export function medianBondLength2d(
  points: readonly { x: number; y: number }[],
  bondPairs: readonly BondPair[]
): number {
  const lengths = bondPairs
    .map(([a, b]) => Math.hypot(points[a].x - points[b].x, points[a].y - points[b].y))
    .filter((value) => value > 0)
    .sort((a, b) => a - b);
  return median(lengths);
}

function median(sorted: number[]): number {
  if (sorted.length === 0) return 0;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/**
 * Project a spun conformer to screen space. Atoms are centered on the conformer
 * centroid, rotated by `quat`, orthographically projected, scaled, and placed
 * around `placement.center`. Projected y is negated (math y-up → document y-down).
 * Bonds come back sorted far → near.
 */
export function projectSpin(
  coords3d: ArrayLike<number>,
  bondPairs: readonly BondPair[],
  quat: Quaternion,
  placement: ScreenPlacement
): SpinProjection {
  const centroid = conformerCentroid(coords3d);
  const matrix = quatToViewMatrix(quat);
  const atomCount = coords3d.length / 3;

  const atoms: SpinAtom[] = [];
  for (let i = 0; i < atomCount; i += 1) {
    const centered: Vec3 = [
      coords3d[i * 3] - centroid[0],
      coords3d[i * 3 + 1] - centroid[1],
      coords3d[i * 3 + 2] - centroid[2]
    ];
    const [px, py, depth] = projectPoint(matrix, centered);
    atoms.push({
      index: i,
      sx: placement.centerX + px * placement.scale,
      sy: placement.centerY - py * placement.scale, // math y-up → document y-down
      depth
    });
  }

  const bonds: SpinBond[] = bondPairs
    .map(([from, to], index) => ({ from, to, index, depth: (atoms[from].depth + atoms[to].depth) / 2 }))
    .sort((a, b) => a.depth - b.depth); // far first (painter's order)

  return { atoms, bonds };
}

/**
 * The document px / conformer unit scale that makes the spun molecule render at the
 * same bond length the user drew. Falls back to 1 when either length is unmeasurable.
 */
export function overlayScale(
  drawn2dPoints: readonly { x: number; y: number }[],
  coords3d: ArrayLike<number>,
  bondPairs: readonly BondPair[]
): number {
  const drawn = medianBondLength2d(drawn2dPoints, bondPairs);
  const conformer = medianBondLength3d(coords3d, bondPairs);
  if (drawn <= 0 || conformer <= 0) return 1;
  return drawn / conformer;
}

/**
 * Scale for an already-modeled molecule whose current 2D drawing is a committed
 * projection at `viewMatrix`. Fresh embeds use `overlayScale`; reopen/rotate paths
 * need this orientation-aware scale so the live overlay lands on the tilted drawing.
 */
export function orientedOverlayScale(
  drawn2dPoints: readonly { x: number; y: number }[],
  coords3d: ArrayLike<number>,
  bondPairs: readonly BondPair[],
  viewMatrix: ViewMatrix
): number {
  const centroid = conformerCentroid(coords3d);
  const projectedPoints: { x: number; y: number }[] = [];
  const atomCount = coords3d.length / 3;
  for (let i = 0; i < atomCount; i += 1) {
    const centered: Vec3 = [
      coords3d[i * 3] - centroid[0],
      coords3d[i * 3 + 1] - centroid[1],
      coords3d[i * 3 + 2] - centroid[2]
    ];
    const [px, py] = projectPoint(viewMatrix, centered);
    projectedPoints.push({ x: px, y: -py });
  }
  const drawn = medianBondLength2d(drawn2dPoints, bondPairs);
  const projected = medianBondLength2d(projectedPoints, bondPairs);
  if (drawn <= 0 || projected <= 1e-9) return 1;
  return drawn / projected;
}

/**
 * Per-bond perspective depth weight (0 = farthest … 1 = nearest), or `undefined` for a
 * near-planar view with no meaningful depth spread.
 *
 * IMPORTANT: this is the SAME recipe `flattenSpunMolecule` (documentWorkflow.ts) bakes into
 * `display.depthWeight` on commit — mean rotated z of a bond's endpoints, normalized over
 * the bond-depth span, gated when the span is below 12% of the median 3D bond length. The
 * live spin overlay must depth-cue strokes identically, or releasing the spin would visibly
 * re-shade the bonds. Keep the two in sync.
 */
export function bondDepthWeights(
  coords3d: ArrayLike<number>,
  bondPairs: readonly BondPair[],
  viewMatrix: ViewMatrix
): (number | undefined)[] {
  const depthOf = (index: number): number =>
    viewMatrix[8] * coords3d[index * 3] +
    viewMatrix[9] * coords3d[index * 3 + 1] +
    viewMatrix[10] * coords3d[index * 3 + 2] +
    viewMatrix[11];
  const bondDepths = bondPairs.map(([a, b]) => (depthOf(a) + depthOf(b)) / 2);
  if (bondDepths.length < 2) return bondDepths.map(() => undefined);

  let minDepth = Infinity;
  let maxDepth = -Infinity;
  for (const depth of bondDepths) {
    if (depth < minDepth) minDepth = depth;
    if (depth > maxDepth) maxDepth = depth;
  }
  const depthSpan = maxDepth - minDepth;
  const median3d = medianBondLength3d(coords3d, bondPairs);
  // Below this threshold the view is effectively planar — no depth cue (matches flatten).
  if (depthSpan <= median3d * 0.12) return bondDepths.map(() => undefined);
  return bondDepths.map((depth) => Math.round(((depth - minDepth) / depthSpan) * 100) / 100);
}
