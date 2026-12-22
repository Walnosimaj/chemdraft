import type { MoleculeAtom, MoleculeBond, MoleculeObject } from "@chemdraft/chem-core";
import { evaluateLayoutContacts } from "@chemdraft/layout-engine";
import { ensureRdkit, resetRdkitForTesting } from "@chemdraft/rdkit-adapter";
import { installRealRdkitModuleLoader } from "@chemdraft/rdkit-adapter/testing";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  findSpinFlattenView,
  MAX_SPIN_FLATTEN_CANDIDATE_VIEWS,
  MAX_SPIN_FLATTEN_CONTACT_CHECKS,
  type SpinFlattenStereoCheck
} from "./spinFlattenView";
import { Spin3dStereoReference } from "./spin3dStereo";
import { medianBondLength2d, projectSpin } from "./spinOverlay";
import { quatFromAxisAngle, quatIdentity, quatToViewMatrix } from "./rotation3d";

vi.setConfig({ testTimeout: 60_000 });
beforeAll(() => installRealRdkitModuleLoader());
afterAll(() => resetRdkitForTesting());

function atom(id: string, x: number, y: number): MoleculeAtom {
  return { id, element: "C", x, y, formalCharge: 0 };
}

function bond(id: string, fromAtomId: string, toAtomId: string, order: MoleculeBond["order"] = "single"): MoleculeBond {
  return { id, fromAtomId, toAtomId, order };
}

function molecule(atoms: MoleculeAtom[], bonds: MoleculeBond[]): MoleculeObject {
  return {
    id: "m", type: "molecule", x: 0, y: 0, width: 200, height: 100, rotation: 0,
    atoms, bonds, style: {}, structureFormat: "molfile-v2000", structure: "", superatoms: [], rGroups: []
  };
}

const placement = { centerX: 0, centerY: 0, scale: 20 };
const noStereo: SpinFlattenStereoCheck = {
  specifiedDoubleBondIds: new Set(),
  checkProjectedDoubleBonds: () => undefined,
  checkProjectedDoubleBond: () => undefined
};

function expectNoContacts(drawn: MoleculeObject, result: ReturnType<typeof findSpinFlattenView>) {
  expect(result.status).toBe("ok");
  if (result.status !== "ok") return;
  const points = result.projection.atoms.map(atom => ({ x: atom.sx, y: atom.sy }));
  const index = new Map(drawn.atoms.map((atom, i) => [atom.id, i]));
  const pairs = drawn.bonds.map(bond => ({ from: index.get(bond.fromAtomId)!, to: index.get(bond.toAtomId)! }));
  const contacts = evaluateLayoutContacts(points, pairs, medianBondLength2d(points, pairs.map(pair => [pair.from, pair.to])));
  expect(contacts.overlappingAtoms).toEqual([]);
  expect(contacts.atomBondOverlaps).toEqual([]);
}

describe("findSpinFlattenView", () => {
  const chain = molecule(
    [atom("a", -80, 0), atom("b", -40, 0), atom("c", 0, 0), atom("d", 40, 0), atom("methyl", -20, -40)],
    [bond("ab", "a", "b"), bond("bc", "b", "c"), bond("cd", "c", "d"), bond("bm", "b", "methyl")]
  );
  // In conformer units the chain bonds are 2 long. The methyl starts above the BC bond's midpoint,
  // one unit from either endpoint: on the bond, but outside the atom-pair threshold.
  const chainCoords = [-4, 0, 0, -2, 0, 0, 0, 0, 0, 2, 0, 0, -1, 0, 2];

  it("turns a methyl off a chain bond within 30 degrees", () => {
    const before = structuredClone({ chain, chainCoords });
    const result = findSpinFlattenView(chainCoords, chain, quatIdentity(), placement, noStereo);
    expectNoContacts(chain, result);
    expect(result.status === "ok" && result.turn?.degrees).toBeLessThanOrEqual(30);
    expect({ chain, chainCoords }).toEqual(before);
  });

  it("returns an already acceptable current view unchanged", () => {
    const current = quatFromAxisAngle([1, 0, 0], Math.PI / 6);
    const result = findSpinFlattenView(chainCoords, chain, current, placement, noStereo);
    expectNoContacts(chain, result);
    expect(result.status === "ok" && result.quaternion).toBe(current);
  });

  it("finds a diagonal view-plane turn that clears both overlapping pairs", () => {
    const drawn = molecule(
      [atom("a", 0, 0), atom("b", 1, 0), atom("c", 10, 0), atom("d", 11, 0)], []
    );
    const coords = [0, 0, 0, 0.48, 0, 0.25, 10, 0, 0, 10, 0.48, 0.25];
    const result = findSpinFlattenView(coords, drawn, quatIdentity(), { centerX: 0, centerY: 0, scale: 1 }, noStereo);
    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.turn).toMatchObject({ axis: "view-plane", viewAxisDegrees: 135, direction: 1, degrees: 8 });
      const points = result.projection.atoms;
      expect(Math.hypot(points[0].sx - points[1].sx, points[0].sy - points[1].sy)).toBeGreaterThanOrEqual(0.5);
      expect(Math.hypot(points[2].sx - points[3].sx, points[2].sy - points[3].sy)).toBeGreaterThanOrEqual(0.5);
    }
  });

  it("tries no candidate view twice", () => {
    const drawn = molecule(
      [atom("a", 0, 0), atom("b", 2, 0), atom("c", 0, 3), atom("d", 3, 4)], []
    );
    const coords = [0, 0, 0, 2, 0, 0.2, 0, 3, -0.2, 3, 4, 0.3];
    const views: string[] = [];
    const recordViews: SpinFlattenStereoCheck = {
      specifiedDoubleBondIds: new Set(),
      checkProjectedDoubleBonds: (_coords, view) => {
        views.push(view.map(value => value.toFixed(10)).join(","));
        return "keep searching";
      },
      checkProjectedDoubleBond: () => undefined
    };
    const result = findSpinFlattenView(coords, drawn, quatIdentity(), placement, recordViews);
    expect(result.status).toBe("refused");
    expect(views).toHaveLength(1 + 15 * 4 * 2);
    expect(new Set(views).size).toBe(views.length);
    expect(MAX_SPIN_FLATTEN_CANDIDATE_VIEWS).toBe(1 + 15 * (4 * 2 + 4 * 2));
  });

  it("finds a passing view for a 100-degree-twisted E double bond seen nearly end-on", async () => {
    const drawn = molecule(
      [atom("left", -40, -20), atom("a", 0, 0), atom("b", 40, 0), atom("right", 80, 20)],
      [bond("la", "left", "a"), bond("double", "a", "b", "double"), bond("br", "b", "right")]
    );
    const stereo = new Spin3dStereoReference(await ensureRdkit(), drawn);
    const axisLength = Math.hypot(0.000000000001, 1);
    const axis = [0.000000000001 / axisLength, 0, 1 / axisLength];
    const uLength = Math.hypot(1, 0.000000000001);
    const u = [1 / uLength, 0, -0.000000000001 / uLength];
    const v = [0, 1, 0];
    const twist = 100 * Math.PI / 180;
    const right = axis.map((value, i) => 1.4 * value + 1.4 *
      (Math.cos(twist) * -u[i] + Math.sin(twist) * v[i]));
    const coords = [
      -1.4 * u[0], -1.4 * u[1], -1.4 * u[2],
      0, 0, 0,
      1.4 * axis[0], 1.4 * axis[1], 1.4 * axis[2],
      ...right
    ];
    expect(stereo.checkProjectedDoubleBonds(coords, quatToViewMatrix(quatIdentity()))).toBeDefined();
    const result = findSpinFlattenView(coords, drawn, quatIdentity(), placement, stereo);
    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.turn?.degrees).toBeLessThanOrEqual(30);
      expect(stereo.checkProjectedDoubleBonds(coords, quatToViewMatrix(result.quaternion))).toBeUndefined();
    }
    expectNoContacts(drawn, result);
  });

  const alwaysFails: SpinFlattenStereoCheck = {
    specifiedDoubleBondIds: new Set(["double"]),
    checkProjectedDoubleBonds: () => "the E double bond would be lost",
    checkProjectedDoubleBond: () => "the E double bond would be lost"
  };

  it("refuses with the failing bond's atom ids and the closest turn when no view passes", () => {
    const drawn = molecule(
      [atom("left", -40, -20), atom("a", 0, 0), atom("b", 40, 0), atom("right", 80, 20)],
      [bond("la", "left", "a"), bond("double", "a", "b", "double"), bond("br", "b", "right")]
    );
    const coords = [-1.4, 0.4, 0, 0, 0, 0, 1.4, -0.4, 0, 2.8, 0, 0];
    const result = findSpinFlattenView(coords, drawn, quatIdentity(), placement, alwaysFails);
    expect(result.status).toBe("refused");
    if (result.status === "refused") {
      expect(result.failingDoubleBondAtomIds).toEqual(["a", "b"]);
      expect(result.closestTurn.degrees).toBeLessThanOrEqual(30);
      expect([-1, 1]).toContain(result.closestTurn.direction);
      expect(result.reason).toBe("the E double bond would be lost");
    }
  });

  it("never accepts an overlap-free view that changes a drawn E double bond to Z", () => {
    const drawn = molecule(
      [atom("left", -40, -20), atom("a", 0, 0), atom("b", 40, 0), atom("right", 80, 20)],
      [bond("la", "left", "a"), bond("double", "a", "b", "double"), bond("br", "b", "right")]
    );
    const coords = [-2, -1, 0, 0, 0, 0, 2, 0, 0, 4, 1, 0];
    const eToZ: SpinFlattenStereoCheck = {
      specifiedDoubleBondIds: new Set(["double"]),
      checkProjectedDoubleBonds: () => "the drawn E double bond would change to Z",
      checkProjectedDoubleBond: (_coords, _view, bondId) =>
        bondId === "double" ? "the drawn E double bond would change to Z" : undefined
    };
    const projection = projectSpin(coords, [[0, 1], [1, 2], [2, 3]], quatIdentity(), placement);
    const points = projection.atoms.map(atom => ({ x: atom.sx, y: atom.sy }));
    const contacts = evaluateLayoutContacts(points, [{ from: 0, to: 1 }, { from: 1, to: 2 }, { from: 2, to: 3 }], 40);
    expect(contacts.overlappingAtoms).toEqual([]);
    expect(contacts.atomBondOverlaps).toEqual([]);
    const result = findSpinFlattenView(coords, drawn, quatIdentity(), placement, eToZ);
    expect(result.status).toBe("refused");
    if (result.status === "refused") expect(result.reason).toBe("the drawn E double bond would change to Z");
  });

  it("reports the later double bond that actually fails, not the first specified bond", () => {
    const drawn = molecule(
      [
        atom("a", -80, 0), atom("b", -40, 0), atom("c", 40, 0), atom("d", 80, 0),
        atom("al", -120, -20), atom("br", 0, 20), atom("cl", 0, -20), atom("dr", 120, 20)
      ],
      [
        bond("first", "a", "b", "double"), bond("second", "c", "d", "double"),
        bond("al", "al", "a"), bond("br", "b", "br"), bond("cl", "cl", "c"), bond("dr", "d", "dr")
      ]
    );
    const coords = [-2, 0, 0, 0, 0, 0, 4, 0, 0, 6, 0, 0, -4, -1, 0, 2, 1, 0, 2, -1, 0, 8, 1, 0];
    const secondFails: SpinFlattenStereoCheck = {
      specifiedDoubleBondIds: new Set(["first", "second"]),
      checkProjectedDoubleBonds: () => "the second E double bond would change to Z",
      checkProjectedDoubleBond: (_coords, _view, bondId) =>
        bondId === "second" ? "the second E double bond would change to Z" : undefined
    };
    const result = findSpinFlattenView(coords, drawn, quatIdentity(), placement, secondFails);
    expect(result.status).toBe("refused");
    if (result.status === "refused") {
      expect(result.failingDoubleBondAtomIds).toEqual(["c", "d"]);
      expect(result.reason).toBe("the second E double bond would change to Z");
    }
  });

  it("bounds a 996-atom, 249-double-bond search by the candidate cap with linear contact work", () => {
    const coords = Array.from({ length: 996 }, (_, index) => {
      if (index < 498) {
        const pair = Math.floor(index / 2);
        return [(pair % 16) * 20 + (index % 2) * 2, Math.floor(pair / 16) * 20, 0];
      }
      const isolated = index - 498;
      return [(isolated % 16) * 20, 400 + Math.floor(isolated / 16) * 20, 0];
    }).flat();
    coords[3] = coords[0];
    coords[4] = coords[1];
    const atoms = Array.from({ length: 996 }, (_, index) => atom(`a${index}`, coords[index * 3], coords[index * 3 + 1]));
    const bonds = Array.from({ length: 249 }, (_, index) => bond(`d${index}`, `a${index * 2}`, `a${index * 2 + 1}`, "double"));
    const drawn = molecule(atoms, bonds);
    const specified = new Set(bonds.map(bond => bond.id));
    const stereo: SpinFlattenStereoCheck = {
      specifiedDoubleBondIds: specified,
      checkProjectedDoubleBonds: () => "the double bond would change",
      checkProjectedDoubleBond: () => "the double bond would change"
    };
    const result = findSpinFlattenView(coords, drawn, quatIdentity(), { centerX: 0, centerY: 0, scale: 1 }, stereo);
    expect(result.status).toBe("refused");
    expect(result.contactChecks).toBeLessThanOrEqual(2 * MAX_SPIN_FLATTEN_CANDIDATE_VIEWS);
    expect(result.contactChecks).toBeLessThan(MAX_SPIN_FLATTEN_CONTACT_CHECKS);
  });

  it("refuses a dense 996-atom input at the contact-check budget with a distinct reason", () => {
    const atoms = Array.from({ length: 996 }, (_, index) => atom(`a${index}`, 0, 0));
    const bonds = Array.from({ length: 249 }, (_, index) => bond(`d${index}`, `a${index * 2}`, `a${index * 2 + 1}`, "double"));
    const result = findSpinFlattenView(new Array(996 * 3).fill(0), molecule(atoms, bonds), quatIdentity(), placement, noStereo);
    expect(result).toMatchObject({
      status: "refused",
      reason: "too large to search for a better view",
      contactChecks: MAX_SPIN_FLATTEN_CONTACT_CHECKS
    });
  });

  it("is deterministic", () => {
    const first = findSpinFlattenView(chainCoords, chain, quatIdentity(), placement, noStereo);
    const second = findSpinFlattenView(chainCoords, chain, quatIdentity(), placement, noStereo);
    expect(second).toEqual(first);
  });
});
