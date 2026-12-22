import type { MoleculeObject } from "@chemdraft/chem-core";
import { describe, expect, it } from "vitest";

import { quatFromAxisAngle, quatIdentity, quatMultiply, quatToViewMatrix, rotateVectorByQuat, type Quaternion, type Vec3 } from "./rotation3d";
import {
  bondDepthWeights,
  conformerCentroid,
  drawingFittedViewQuaternion,
  hornFittedQuaternion,
  hornQuaternionMatrix,
  initialViewQuaternion,
  jacobiEigen3,
  jacobiEigenSymmetric4,
  medianBondLength2d,
  medianBondLength3d,
  orientedOverlayScale,
  overlayScale,
  projectSpin,
  spinJoinedBondFragments,
  spinOverlayRotateBox
} from "./spinOverlay";

const Z: Vec3 = [0, 0, 1];
const Y: Vec3 = [0, 1, 0];
const IDENTITY_VIEW: readonly number[] = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

describe("spinOverlay — measures", () => {
  it("computes the conformer centroid", () => {
    const coords = [0, 0, 0, 2, 0, 0, 0, 2, 0, 2, 2, 0];
    expect(conformerCentroid(coords)).toEqual([1, 1, 0]);
  });

  it("computes median 3D and 2D bond lengths", () => {
    // Two bonds of length 1 and 3 → median 2.
    const coords = [0, 0, 0, 1, 0, 0, 1, 0, 0, 4, 0, 0];
    expect(medianBondLength3d(coords, [[0, 1], [2, 3]])).toBe(2);
    const pts = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 0 }, { x: 4, y: 0 }];
    expect(medianBondLength2d(pts, [[0, 1], [2, 3]])).toBe(2);
  });

  it("scales drawn px per conformer unit", () => {
    // Drawn bond length 30 px, conformer bond length 1.5 → scale 20.
    const pts = [{ x: 0, y: 0 }, { x: 30, y: 0 }];
    const coords = [0, 0, 0, 1.5, 0, 0];
    expect(overlayScale(pts, coords, [[0, 1]])).toBe(20);
  });

  it("falls back to scale 1 when a length is unmeasurable", () => {
    expect(overlayScale([{ x: 0, y: 0 }], [0, 0, 0], [])).toBe(1);
  });

  it("computes an orientation-aware scale for already-tilted drawings", () => {
    const bondPairs: [number, number][] = [[0, 1], [1, 2]];
    const coords = [0, 0, 0, 1.4, 0.5, 0.2, 2.8, 0, -0.3];
    const orientation = quatFromAxisAngle(Y, Math.PI / 3);
    const currentPlacement = { centerX: 20, centerY: -10, scale: 32 };
    const currentProjection = projectSpin(coords, bondPairs, orientation, currentPlacement);
    const drawn = currentProjection.atoms.map((atom) => ({ x: atom.sx, y: atom.sy }));

    const scale = orientedOverlayScale(drawn, coords, bondPairs, quatToViewMatrix(orientation));
    expect(scale).toBeCloseTo(currentPlacement.scale, 9);

    const reprojection = projectSpin(coords, bondPairs, orientation, {
      centerX: currentPlacement.centerX,
      centerY: currentPlacement.centerY,
      scale
    });
    expect(medianBondLength2d(reprojection.atoms.map((atom) => ({ x: atom.sx, y: atom.sy })), bondPairs))
      .toBeCloseTo(medianBondLength2d(drawn, bondPairs), 9);
  });

  it("keeps orientation-aware scale finite for edge-on projections", () => {
    const scale = orientedOverlayScale(
      [{ x: 0, y: 0 }, { x: 30, y: 0 }],
      [0, 0, 0, 1, 0, 0],
      [[0, 1]],
      quatToViewMatrix(quatFromAxisAngle(Y, Math.PI / 2))
    );

    expect(Number.isFinite(scale)).toBe(true);
    expect(scale).toBe(1);
  });
});

describe("spinOverlay — projection", () => {
  const placement = { centerX: 100, centerY: 200, scale: 10 };

  it("places the centroid at the screen center (identity rotation)", () => {
    const coords = [0, 0, 0, 2, 0, 0]; // centroid (1,0,0)
    const proj = projectSpin(coords, [[0, 1]], quatIdentity(), placement);
    // Centered: atom0 at (-1,0,0), atom1 at (+1,0,0). Screen x = 100 ± 10.
    expect(proj.atoms[0].sx).toBeCloseTo(90, 9);
    expect(proj.atoms[1].sx).toBeCloseTo(110, 9);
    // Both on the center line, y unchanged.
    expect(proj.atoms[0].sy).toBeCloseTo(200, 9);
  });

  it("negates y (math y-up → document y-down)", () => {
    const coords = [0, 0, 0, 0, 2, 0]; // centroid (0,1,0); atom1 centered at (0,+1,0)
    const proj = projectSpin(coords, [[0, 1]], quatIdentity(), placement);
    // +y in math → smaller screen y (up on screen).
    expect(proj.atoms[1].sy).toBeCloseTo(200 - 1 * 10, 9);
    expect(proj.atoms[0].sy).toBeCloseTo(200 + 1 * 10, 9);
  });

  it("sorts bonds far → near by average depth (painter's order)", () => {
    // Three atoms at distinct z; two bonds with different mean depth.
    // After centering, depths differ; nearer bond must come last.
    const coords = [
      0, 0, -5, // a0 far
      0, 0, 0, // a1 mid
      0, 0, 5 // a2 near
    ];
    const proj = projectSpin(coords, [[0, 1], [1, 2]], quatIdentity(), placement);
    expect(proj.bonds[0].depth).toBeLessThan(proj.bonds[1].depth);
    // The near bond (a1-a2) is painted last.
    expect(proj.bonds[proj.bonds.length - 1].from).toBe(1);
    expect(proj.bonds[proj.bonds.length - 1].to).toBe(2);
  });

  it("initialViewQuaternion turns an edge-on planar molecule toward the viewer", () => {
    // A square in the x-z plane (all y = 0): at identity it projects edge-on (every
    // atom on a line, zero y-spread). The initial orientation must open it up.
    const coords = [1, 0, 1, -1, 0, 1, -1, 0, -1, 1, 0, -1];
    const place = { centerX: 0, centerY: 0, scale: 1 };

    const flat = projectSpin(coords, [], quatIdentity(), place);
    const flatYSpread = Math.max(...flat.atoms.map((a) => a.sy)) - Math.min(...flat.atoms.map((a) => a.sy));
    expect(flatYSpread).toBeLessThan(1e-6); // edge-on at identity

    const opened = projectSpin(coords, [], initialViewQuaternion(coords), place);
    const xs = opened.atoms.map((a) => a.sx);
    const ys = opened.atoms.map((a) => a.sy);
    const xSpread = Math.max(...xs) - Math.min(...xs);
    const ySpread = Math.max(...ys) - Math.min(...ys);
    // Now spread out in BOTH screen axes — the face is toward the viewer.
    expect(xSpread).toBeGreaterThan(1);
    expect(ySpread).toBeGreaterThan(1);
  });

  it("a 90° spin about z swaps the projected x/y of an off-center atom", () => {
    const coords = [0, 0, 0, 2, 0, 0]; // centroid (1,0,0); atom1 centered (+1,0,0)
    const proj = projectSpin(coords, [[0, 1]], quatFromAxisAngle(Z, Math.PI / 2), placement);
    // +x rotates to +y (math) → screen y goes UP (smaller). x returns to center.
    expect(proj.atoms[1].sx).toBeCloseTo(100, 6);
    expect(proj.atoms[1].sy).toBeCloseTo(200 - 1 * 10, 6);
  });
});

describe("spinOverlayRotateBox", () => {
  it("joins the drawn box and the atoms as currently shown without mutating either input", () => {
    const selectionBox = { x: 10, y: 20, width: 30, height: 40 };
    const points = [{ x: -5, y: 25 }, { x: 70, y: 90 }, { x: 20, y: 30 }];
    const before = structuredClone({ selectionBox, points });
    expect(spinOverlayRotateBox(selectionBox, points)).toEqual({ x: -5, y: 20, width: 75, height: 70 });
    expect({ selectionBox, points }).toEqual(before);
  });

  it("returns a copy of the drawn box for an empty atom list", () => {
    const selectionBox = { x: 10, y: 20, width: 30, height: 40 };
    const joined = spinOverlayRotateBox(selectionBox, []);
    expect(joined).toEqual(selectionBox);
    expect(joined).not.toBe(selectionBox);
  });
});

describe("drawingFittedViewQuaternion", () => {
  const coords = [0, 0, 0.1, 1.4, 0.1, -0.05, 2.1, 1.1, 0.1, 0.4, 1.8, -0.1, -0.6, 0.8, 0.15];
  const bonds: [number, number][] = [[0, 1], [1, 2], [0, 3], [0, 4]];
  const knownView = quatFromAxisAngle([0.3, 0.8, 0.5], 0.9);

  function drawing(mirror = false) {
    return projectSpin(coords, bonds, knownView, { centerX: 300, centerY: 200, scale: 22 }).atoms.map(atom => ({
      x: 300 + (mirror ? -(atom.sx - 300) : atom.sx - 300),
      y: atom.sy
    }));
  }

  function expectScaledFit(
    source: number[], bondPairs: [number, number][], drawn: { x: number; y: number }[], expectedScale: number
  ) {
    const fitted = drawingFittedViewQuaternion(source, drawn);
    const matrix = quatToViewMatrix(fitted);
    const determinant = matrix[0] * (matrix[5] * matrix[10] - matrix[6] * matrix[9]) -
      matrix[1] * (matrix[4] * matrix[10] - matrix[6] * matrix[8]) +
      matrix[2] * (matrix[4] * matrix[9] - matrix[5] * matrix[8]);
    expect(determinant).toBeCloseTo(1, 9);
    const projected = projectSpin(source, bondPairs, fitted, { centerX: 0, centerY: 0, scale: 1 }).atoms;
    const drawnCenter = drawn.reduce((center, point) => ({
      x: center.x + point.x / drawn.length, y: center.y + point.y / drawn.length
    }), { x: 0, y: 0 });
    const centered = drawn.map(point => ({ x: point.x - drawnCenter.x, y: point.y - drawnCenter.y }));
    let projectedEnergy = 0;
    let correlation = 0;
    projected.forEach((atom, index) => {
      projectedEnergy += atom.sx ** 2 + atom.sy ** 2;
      correlation += atom.sx * centered[index].x + atom.sy * centered[index].y;
    });
    const scale = correlation / projectedEnergy;
    expect(scale).toBeGreaterThan(0);
    expect(scale).toBeCloseTo(expectedScale, 4);
    projected.forEach((atom, index) => {
      expect(Math.hypot(scale * atom.sx - centered[index].x, scale * atom.sy - centered[index].y)).toBeLessThan(2e-5);
    });
  }

  function expectFitted(drawn: { x: number; y: number }[]) {
    expectScaledFit(coords, bonds, drawn, 22);
  }

  it("fits the drawn projection with a proper rotation", () => expectFitted(drawing()));
  it("shows the other face for an x-mirrored drawing, still with a proper rotation", () => expectFitted(drawing(true)));

  it("fits a 60-degree tilt and 20-pixel scale instead of choosing the face-on view", () => {
    const planar = [1, 0, 0, 0, 1, 0, -1, 0, 0, 0, -1, 0];
    const tilted = quatFromAxisAngle([1, 0, 0], Math.PI / 3);
    const drawn = projectSpin(planar, [], tilted, { centerX: 0, centerY: 0, scale: 20 }).atoms.map(atom => ({
      x: atom.sx, y: atom.sy
    }));
    [[20, 0], [0, -10], [-20, 0], [0, 10]].forEach(([x, y], index) => {
      expect(drawn[index].x).toBeCloseTo(x, 12);
      expect(drawn[index].y).toBeCloseTo(y, 12);
    });
    expectScaledFit(planar, [], drawn, 20);
  });

  it.each([
    { name: "branched conformer, oblique view", source: coords, view: knownView, scale: 22 },
    { name: "branched conformer, reverse view", source: coords, view: quatFromAxisAngle([0.2, -0.7, 0.4], -1.3), scale: 17 },
    {
      name: "asymmetric planar conformer, face on",
      source: [0, 0, 0, 1.4, 0, 0, 2.1, 1.1, 0, 0.4, 1.8, 0, -0.6, 0.8, 0],
      view: quatIdentity(), scale: 20
    },
    {
      name: "asymmetric planar conformer, rolled",
      source: [0, 0, 0, 1.4, 0, 0, 2.1, 1.1, 0, 0.4, 1.8, 0, -0.6, 0.8, 0],
      view: quatFromAxisAngle(Z, Math.PI / 4), scale: 13
    },
    {
      name: "asymmetric planar conformer, tilted",
      source: [0, 0, 0, 1.4, 0, 0, 2.1, 1.1, 0, 0.4, 1.8, 0, -0.6, 0.8, 0],
      view: quatFromAxisAngle([1, 0, 0], Math.PI / 3), scale: 20
    },
    {
      name: "second nonplanar conformer, turned",
      source: [0, 0, 0.3, 1.2, 0.2, -0.4, 1.8, 1.4, 0.2, -0.2, 1.7, -0.3, -1.1, 0.4, 0.6, 0.7, -1.2, 0.1],
      view: quatFromAxisAngle([0.8, 0.1, -0.5], 2.2), scale: 9
    }
  ])("fits $name with a positive scale and no 180-degree flip", ({ source, view, scale }) => {
    const drawn = projectSpin(source, [], view, { centerX: 120, centerY: -40, scale }).atoms.map(atom => ({
      x: atom.sx, y: atom.sy
    }));
    expectScaledFit(source, [], drawn, scale);
  });

  it("falls back to the existing opening view for collinear atoms", () => {
    const line = [0, 0, 0, 1, 0, 0, 2, 0, 0];
    const points = [{ x: 0, y: 0 }, { x: 20, y: 20 }, { x: 40, y: 40 }];
    expect(drawingFittedViewQuaternion(line, points)).toEqual(initialViewQuaternion(line));
    expect(drawingFittedViewQuaternion([0, 0, 0, 1, 0, 0], [{ x: 0, y: 0 }, { x: 1, y: 0 }]))
      .toEqual(initialViewQuaternion([0, 0, 0, 1, 0, 0]));
  });
});

describe("spinOverlay — jacobiEigen3", () => {
  it.each([
    [[[2, 1, 0], [1, 3, 1], [0, 1, 4]]],
    [[[4, -2, 0.5], [-2, 1, 3], [0.5, 3, -1]]],
    [[[1, 0.3, 0.7], [0.3, 1, -0.2], [0.7, -0.2, 2]]],
    [[[0, 1, 1], [1, 0, 1], [1, 1, 0]]]
  ])("returns true orthonormal eigenpairs for %j", matrix => {
    const { values, vectors } = jacobiEigen3(matrix);
    for (let i = 0; i < 3; i += 1) {
      for (let row = 0; row < 3; row += 1) {
        const av = matrix[row][0] * vectors[i][0] + matrix[row][1] * vectors[i][1] + matrix[row][2] * vectors[i][2];
        expect(Math.abs(av - values[i] * vectors[i][row])).toBeLessThan(1e-9);
      }
      for (let j = i; j < 3; j += 1) {
        const dot = vectors[i][0] * vectors[j][0] + vectors[i][1] * vectors[j][1] + vectors[i][2] * vectors[j][2];
        expect(Math.abs(dot - (i === j ? 1 : 0))).toBeLessThan(1e-9);
      }
    }
  });

  it("initialViewQuaternion turns a collinear molecule so the drawn line lies in the screen plane", () => {
    // CC#CC: four atoms on one line. The best-fit plane normal must be perpendicular to that line, so
    // after the face-on turn (opening view with its fixed gentle tilt removed) the line has no depth.
    const direction = vnormalised([1, 2, -0.5]);
    const coords = [-1.5, -0.5, 0.5, 1.5].flatMap(t => [t * direction[0], t * direction[1], t * direction[2]]);
    const tilt = quatFromAxisAngle([1, 0.5, 0], 0.4);
    const inverseTilt: Quaternion = { w: tilt.w, x: -tilt.x, y: -tilt.y, z: -tilt.z };
    for (const input of [coords, coords.map(value => value + 3)]) {
      const faceOn = quatMultiply(inverseTilt, initialViewQuaternion(input));
      const turned = rotateVectorByQuat(faceOn, direction);
      expect(Math.abs(turned[2])).toBeLessThan(1e-6);
      expect(Math.hypot(turned[0], turned[1])).toBeCloseTo(1, 6);
    }
    // drawingFittedViewQuaternion falls back to that same opening view for a collinear drawing.
    const drawn = [-1.5, -0.5, 0.5, 1.5].map(t => ({ x: 10 * t, y: 5 * t }));
    expect(drawingFittedViewQuaternion(coords, drawn)).toEqual(initialViewQuaternion(coords));
  });
});

function vnormalised(v: Vec3): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / len, v[1] / len, v[2] / len];
}

describe("spinOverlay — bondDepthWeights (overlay ↔ flatten parity)", () => {
  it("matches the flatten depth-weight recipe for a tilted chain", () => {
    // Same fixture as spinFlatten.test.ts "bakes normalized near/far bond weights":
    // identity view ⇒ depth = z; bond mean depths 0.5 / 1.5 / 2.5 ⇒ weights 0 / 0.5 / 1.
    const coords = [0, 0, 0, 1, 0.4, 1, 2, 0, 2, 3, 0.4, 3];
    const weights = bondDepthWeights(coords, [[0, 1], [1, 2], [2, 3]], IDENTITY_VIEW);
    expect(weights).toEqual([0, 0.5, 1]);
  });

  it("returns no cue (undefined) for a near-planar view", () => {
    // All z = 0 ⇒ no depth spread ⇒ no depth cue, exactly as flatten leaves a planar view.
    const coords = [0, 0, 0, 1, 0, 0, 2, 0, 0];
    const weights = bondDepthWeights(coords, [[0, 1], [1, 2]], IDENTITY_VIEW);
    expect(weights).toEqual([undefined, undefined]);
  });
});

describe("spin overlay display consistency", () => {
  it.each(["wedge", "hashed", "dashed", "bold"] as const)("renders %s as the same plain stroke beside Center or Left", (bondStyle) => {
    const molecule: MoleculeObject = {
      id: "spin", type: "molecule", x: 0, y: 0, width: 90, height: 30, rotation: 0,
      style: {}, structureFormat: "smiles", structure: "C=CCC", superatoms: [], rGroups: [],
      atoms: [
        { id: "a", element: "C", x: 0, y: 0, formalCharge: 0 },
        { id: "b", element: "C", x: 30, y: 0, formalCharge: 0 },
        { id: "c", element: "C", x: 60, y: 30, formalCharge: 0 },
        { id: "d", element: "C", x: 90, y: 30, formalCharge: 0 }
      ],
      bonds: [
        { id: "double", fromAtomId: "a", toAtomId: "b", order: "double", display: { doubleBondSide: "center" } },
        { id: "join", fromAtomId: "b", toAtomId: "c", order: "single" },
        { id: "styled", fromAtomId: "c", toAtomId: "d", order: "single", display: { bondStyle } }
      ]
    };
    const original = structuredClone(molecule);
    const projection = projectSpin([0, 0, 0, 30, 0, 0, 60, -30, 0, 90, -30, 0],
      [[0, 1], [1, 2], [2, 3]], quatIdentity(), { centerX: 100, centerY: 100, scale: 1 });
    const styledLayer = (source: MoleculeObject) => spinJoinedBondFragments(source, projection, [])
      .find((fragment) => fragment.attrs["data-bond-layer-id"] === "styled")!;
    const centered = styledLayer(molecule);
    const plain = styledLayer({ ...molecule, bonds: molecule.bonds.map((bond) =>
      bond.id === "styled" ? { ...bond, display: undefined } : bond) });
    const left = styledLayer({ ...molecule, bonds: molecule.bonds.map((bond) =>
      bond.id === "double" ? { ...bond, display: { doubleBondSide: "left" } } : bond) });
    expect(centered).toEqual(left);
    expect(centered).toEqual(plain);
    expect(centered.children).toHaveLength(1);
    expect(centered.children[0]).toMatchObject({ kind: "element", tag: "line" });
    expect(molecule).toEqual(original);
  });
});

describe("hornFittedQuaternion (Horn step alone)", () => {
  const rotation = quatFromAxisAngle([0.3, -0.8, 0.5], 1.1);

  function centered(points: Vec3[]): Vec3[] {
    const c = points.reduce<Vec3>((sum, p) => [sum[0] + p[0] / points.length, sum[1] + p[1] / points.length, sum[2] + p[2] / points.length], [0, 0, 0]);
    return points.map(p => [p[0] - c[0], p[1] - c[1], p[2] - c[2]]);
  }

  function expectSameRotation(actual: Quaternion, expected: Quaternion) {
    const sign = actual.w * expected.w + actual.x * expected.x + actual.y * expected.y + actual.z * expected.z < 0 ? -1 : 1;
    expect(Math.abs(sign * actual.w - expected.w)).toBeLessThan(1e-6);
    expect(Math.abs(sign * actual.x - expected.x)).toBeLessThan(1e-6);
    expect(Math.abs(sign * actual.y - expected.y)).toBeLessThan(1e-6);
    expect(Math.abs(sign * actual.z - expected.z)).toBeLessThan(1e-6);
  }

  function expectDiagonalised(source: Vec3[], target: Vec3[]) {
    const matrix = hornQuaternionMatrix(source, target);
    const { values, vectors, offDiagonal } = jacobiEigenSymmetric4(matrix);
    expect(offDiagonal).toBeLessThan(1e-9);
    // Each column is a true eigenvector of the original matrix: N v = λ v.
    for (let column = 0; column < 4; column += 1) {
      for (let row = 0; row < 4; row += 1) {
        const nv = matrix[row].reduce((sum, value, k) => sum + value * vectors[k][column], 0);
        expect(Math.abs(nv - values[column] * vectors[row][column])).toBeLessThan(1e-9);
      }
    }
  }

  it("recovers an exact 3D-to-3D rotation", () => {
    const source = centered([[0, 0, 0.3], [1.2, 0.2, -0.4], [1.8, 1.4, 0.2], [-0.2, 1.7, -0.3], [-1.1, 0.4, 0.6], [0.7, -1.2, 0.1]]);
    const target = source.map(point => rotateVectorByQuat(rotation, point));
    expectDiagonalised(source, target);
    expectSameRotation(hornFittedQuaternion(source, target), rotation);
  });

  it("recovers the rotation from a projected drawing (z = 0)", () => {
    // In the rotated frame the conformer's covariance is diagonal, so the projected (z = 0) Horn
    // problem has the generating rotation as its unique optimum.
    const rotated: Vec3[] = [];
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) rotated.push([2 * sx, 1.1 * sy, 0.6 * sz]);
    rotated.push([1.5, 0, 0], [-1.5, 0, 0], [0, 0.4, 0], [0, -0.4, 0], [0, 0, 0.9], [0, 0, -0.9]);
    const inverse: Quaternion = { w: rotation.w, x: -rotation.x, y: -rotation.y, z: -rotation.z };
    const source = rotated.map(point => rotateVectorByQuat(inverse, point));
    const matrix = quatToViewMatrix(rotation);
    const target = source.map((point): Vec3 => {
      const x = matrix[0] * point[0] + matrix[1] * point[1] + matrix[2] * point[2];
      const y = matrix[4] * point[0] + matrix[5] * point[1] + matrix[6] * point[2];
      return [x, y, 0];
    });
    expectDiagonalised(source, target);
    expectSameRotation(hornFittedQuaternion(source, target), rotation);
  });
});
