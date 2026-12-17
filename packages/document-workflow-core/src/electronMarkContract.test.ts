import { describe, expect, it } from "vitest";
import {
  createEmptyDocument,
  type DocumentObject,
  type DocumentPage,
  type ElectronMarkObject,
  type MoleculeAtom,
  type MoleculeObject
} from "@chemdraft/chem-core";
import { transformPointForObject } from "@chemdraft/layout-engine";
import {
  electronMarkDrawing,
  legacyOwnerCases,
  mixedElectronMarkAccountingDrawing,
  storedMarkView,
  type ElectronMarkAngle,
  type LegacyOwnerCase
} from "../test/electronMarkContractFixtures";
import {
  committedElectronMarkAssignments,
  electronMarkAtomContribution,
  nativeElectronMarkAssignments,
  nativeElectronMarkAtomKey,
  type NativeElectronMarkAssignments
} from "./electronMarks";
import { nativeSingleBondGraphMetadata } from "./atoms";
import { nativeSingleBondGraphSmiles } from "./smiles";

const angles = [0, 37, 90, 180] as const;
const o = { objectId: "A", atomId: "o" };
const c = { objectId: "A", atomId: "c" };
const oKey = nativeElectronMarkAtomKey("A", "o");
const cKey = nativeElectronMarkAtomKey("A", "c");
const center = (mark: ElectronMarkObject) => ({ x: mark.x + mark.width / 2, y: mark.y + mark.height / 2 });
const distance = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
const closeMeasurement = (actual: number, expected: number) =>
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(0.000001);

function expectAssignments(actual: NativeElectronMarkAssignments, expected: NativeElectronMarkAssignments) {
  expect(actual.anchorByMarkId).toStrictEqual(expected.anchorByMarkId);
  expect(actual.assignedChargeByAtomKey).toStrictEqual(expected.assignedChargeByAtomKey);
  expect(actual.assignedRadicalsByAtomKey).toStrictEqual(expected.assignedRadicalsByAtomKey);
  for (const id of expected.anchorByMarkId.keys()) {
    expect(actual.anchorByMarkId.has(id), `${id}: map membership`).toBe(true);
    expect(actual.anchorByMarkId.get(id), `${id}: owner, including an explicit undefined`).toEqual(expected.anchorByMarkId.get(id));
  }
}

function molecule(id: string, atoms: MoleculeAtom[], bonds: MoleculeObject["bonds"], rotation = 0, bondLengthPx = 22): MoleculeObject {
  const xs = atoms.map(atom => atom.x), ys = atoms.map(atom => atom.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return {
    id, type: "molecule", x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y,
    rotation, style: { bondLengthPx }, atoms, bonds, structureFormat: "smiles",
    structure: nativeSingleBondGraphSmiles(atoms, bonds), chemistry: nativeSingleBondGraphMetadata(atoms, bonds),
    superatoms: [], rGroups: []
  };
}

function mark(id: string, at: { x: number; y: number }, fields: Partial<ElectronMarkObject> = {}): ElectronMarkObject {
  return {
    id, type: "electron-mark", x: at.x - 4, y: at.y - 4, width: 8, height: 8, rotation: 0,
    style: {}, markKind: "charge", charge: -1, anchor: { kind: "point", point: at }, ...fields
  };
}

function rawHost(angle: ElectronMarkAngle): { A: MoleculeObject; B: MoleculeObject } {
  return {
    A: molecule("A", [
      { id: "c", element: "C", x: 160, y: 200, formalCharge: 0 },
      { id: "o", element: "O", x: 240, y: 200, formalCharge: 0 }
    ], [{ id: "co", fromAtomId: "c", toAtomId: "o", order: "single" }], angle),
    B: molecule("B", [
      { id: "b0", element: "C", x: 800, y: 700, formalCharge: 0 },
      { id: "b1", element: "C", x: 822, y: 700, formalCharge: 0 }
    ], [{ id: "bb", fromAtomId: "b0", toAtomId: "b1", order: "single" }])
  };
}

function pageOf(objects: DocumentObject[]): DocumentPage {
  const document = createEmptyDocument({ pageId: "p", now: new Date("2026-01-01T00:00:00.000Z") });
  document.pages[0]!.objects = objects;
  return document.pages[0]!;
}

describe("portable electron-mark fixture", () => {
  it("constructs fresh literal native data with exact object order and optional-field omission", () => {
    const first = electronMarkDrawing(0), second = electronMarkDrawing(0);
    expect(first).toEqual(second);
    expect(first.pages[0]!.objects).not.toBe(second.pages[0]!.objects);
    expect(first.pages[0]!.objects.map(object => object.id)).toEqual(["A", "B", "m", "lp", "free"]);
    const A = first.pages[0]!.objects[0] as MoleculeObject;
    const B = first.pages[0]!.objects[1] as MoleculeObject;
    const m = first.pages[0]!.objects[2] as ElectronMarkObject;
    const lp = first.pages[0]!.objects[3] as ElectronMarkObject;
    const free = first.pages[0]!.objects[4] as ElectronMarkObject;
    expect(A).toMatchObject({ x: 180, y: 200, width: 40, height: 0, rotation: 0, structure: "C[O-]" });
    expect(B).toMatchObject({ x: 400, y: 380, width: 22, height: 0, rotation: 0, structure: "CC" });
    expect(A.chemistry).toMatchObject({ atomCount: 2, bondCount: 1, formula: "CH3O", totalCharge: -1 });
    expect(B.chemistry).toMatchObject({ atomCount: 2, bondCount: 1, formula: "C2H6", totalCharge: 0 });
    expect(A.bonds[0]).toMatchObject({ id: "co", fromAtomId: "c", toAtomId: "o", order: "single" });
    expect(B.bonds[0]).toMatchObject({ id: "bb", fromAtomId: "b0", toAtomId: "b1", order: "single" });
    expect(m).toMatchObject({ markKind: "charge", charge: -1, atomAssociation: "explicit",
      anchor: { kind: "atom", objectId: "A", atomId: "o" } });
    expect(lp).toMatchObject({ markKind: "lone-pair", anchor: { kind: "atom", objectId: "A", atomId: "o" } });
    expect(lp).not.toHaveProperty("atomAssociation");
    expect(lp).not.toHaveProperty("charge");
    expect(lp).not.toHaveProperty("radical");
    expect(free).toMatchObject({ markKind: "charge", charge: 1, atomAssociation: "explicit",
      anchor: { kind: "point", point: { x: 540, y: 430 } } });
    for (const item of [m, lp, free]) {
      expect(item).toMatchObject({ width: 8, height: 8 });
      expect(item.style).toStrictEqual({});
    }

    const view = storedMarkView(first);
    expect(view[0]!.objects[3]).not.toHaveProperty("atomAssociation");
    const moleculeView = view[0]!.objects[0]!;
    if (!("atoms" in moleculeView) || !Array.isArray(moleculeView.atoms)) {
      throw new TypeError("The first stored object is not a molecule view with an atoms array");
    }
    const atoms: Record<string, unknown>[] = moleculeView.atoms;
    expect(atoms[0]).not.toHaveProperty("markCharge");
    expect(atoms[1]).toHaveProperty("markCharge", -1);
    m.x = -100;
    expect((second.pages[0]!.objects[2] as ElectronMarkObject).x).toBe(222);
  });

  it("assigns the explicit charge and literal pair to O while the explicit point remains free", () => {
    const result = nativeElectronMarkAssignments(electronMarkDrawing(0).pages[0]!);
    expect(result.anchorByMarkId).toStrictEqual(new Map([
      ["m", o], ["lp", o], ["free", undefined]
    ]));
    expect(result.assignedChargeByAtomKey).toStrictEqual(new Map([[oKey, -1]]));
    expect(result.assignedRadicalsByAtomKey).toStrictEqual(new Map([[oKey, 0]]));
    expect(result.assignedChargeByAtomKey.has(cKey)).toBe(false);
    expect(result.assignedRadicalsByAtomKey.has(cKey)).toBe(false);
  });
});

describe("raw anchor and contribution contract", () => {
  it.each(angles)("keeps raw-coordinate cases fixed at %s°", angle => {
    const { A, B } = rawHost(angle);
    // A stored frame rotation pins every atom-linked mark to its stored link (the stored link wins).
    // Used to pin non-explicit charge re-matching on turned molecules (rot-pin 2026-12-11).
    const turned = angle !== 0;
    const cases: { id: string; mark: ElectronMarkObject; owner: typeof o | typeof c | undefined }[] = [
      { id: "explicit-point", mark: mark("explicit-point", { x: 240, y: 200 }, { atomAssociation: "explicit" }), owner: undefined },
      { id: "explicit-live-o", mark: mark("explicit-live-o", { x: 160, y: 200 }, {
        anchor: { kind: "atom", objectId: "A", atomId: "o" }, atomAssociation: "explicit" }), owner: o },
      { id: "plain-o-near-o", mark: mark("plain-o-near-o", { x: 230, y: 201 }, {
        anchor: { kind: "atom", objectId: "A", atomId: "o" } }), owner: o },
      { id: "plain-o-at-c", mark: mark("plain-o-at-c", { x: 160, y: 200 }, {
        anchor: { kind: "atom", objectId: "A", atomId: "o" } }), owner: turned ? o : c },
      { id: "plain-point-at-c", mark: mark("plain-point-at-c", { x: 160, y: 200 }), owner: c },
      { id: "far", mark: mark("far", { x: 600, y: 500 }, {
        anchor: { kind: "atom", objectId: "A", atomId: "o" } }), owner: turned ? o : undefined },
      { id: "dangling", mark: mark("dangling", { x: 160, y: 200 }, {
        anchor: { kind: "atom", objectId: "A", atomId: "missing" }, atomAssociation: "explicit" }), owner: c }
    ];
    const result = nativeElectronMarkAssignments(pageOf([A, B, ...cases.map(item => item.mark)]));
    expect(result.anchorByMarkId).toStrictEqual(new Map(cases.map(item => [item.id, item.owner] as const)));
    for (const item of cases) {
      expect(result.anchorByMarkId.has(item.id), item.id).toBe(true);
      expect(result.anchorByMarkId.get(item.id), item.id).toEqual(item.owner);
    }
    // Unturned: O holds explicit-live-o and plain-o-near-o; C holds plain-o-at-c, plain-point-at-c and dangling.
    // Turned: plain-o-at-c and far stay on their stored link O, so O holds four and C two.
    expect(result.assignedChargeByAtomKey).toStrictEqual(new Map(turned ? [[oKey, -4], [cKey, -2]] : [[oKey, -2], [cKey, -3]]));
    expect(result.assignedRadicalsByAtomKey).toStrictEqual(new Map([[oKey, 0], [cKey, 0]]));
  });

  it("keeps an in-range first-atom link on a separate 22 px carbon bond", () => {
    const A = molecule("A", [
      { id: "c", element: "C", x: 160, y: 200, formalCharge: 0 },
      { id: "c2", element: "C", x: 182, y: 200, formalCharge: 0 }
    ], [{ id: "cc", fromAtomId: "c", toAtomId: "c2", order: "single" }]);
    const m = mark("m", { x: 178, y: 200 }, { anchor: { kind: "atom", objectId: "A", atomId: "c" } });
    expect(distance(center(m), A.atoms[1]!)).toBeLessThan(distance(center(m), A.atoms[0]!));
    const result = nativeElectronMarkAssignments(pageOf([A, m]));
    expect(result.anchorByMarkId).toStrictEqual(new Map([["m", c]]));
    expect(result.assignedChargeByAtomKey).toStrictEqual(new Map([[cKey, -1]]));
    expect(result.assignedRadicalsByAtomKey).toStrictEqual(new Map([[cKey, 0]]));
  });

  it("suppresses one call only, recording undefined and no atom-total entries", () => {
    const { A } = rawHost(0);
    const m = mark("m", { x: 240, y: 200 }, {
      anchor: { kind: "atom", objectId: "A", atomId: "o" }, atomAssociation: "explicit"
    });
    const page = pageOf([A, m]);
    const suppressed = nativeElectronMarkAssignments(page, { floatingElectronMarkIds: new Set(["m"]) });
    expect(suppressed.anchorByMarkId.has("m")).toBe(true);
    expect(suppressed.anchorByMarkId.get("m")).toBeUndefined();
    expect(suppressed.anchorByMarkId).toStrictEqual(new Map([["m", undefined]]));
    expect(suppressed.assignedChargeByAtomKey).toStrictEqual(new Map());
    expect(suppressed.assignedRadicalsByAtomKey).toStrictEqual(new Map());
    const unsuppressed = nativeElectronMarkAssignments(page);
    expect(unsuppressed.anchorByMarkId.has("m")).toBe(true);
    expect(unsuppressed.anchorByMarkId.get("m")).toEqual(o);
    expect(unsuppressed.anchorByMarkId).toStrictEqual(new Map([["m", o]]));
    expect(unsuppressed.assignedChargeByAtomKey).toStrictEqual(new Map([[oKey, -1]]));
    expect(unsuppressed.assignedRadicalsByAtomKey).toStrictEqual(new Map([[oKey, 0]]));
  });

  it.each([
    { markKind: "unknown", charge: 1 },
    { markKind: "charge" },
    { markKind: "charge", charge: 0 },
    { markKind: "charge", charge: 10 },
    { markKind: "charge", charge: 1.5 }
  ] as const)("omits unsupported mark $markKind charge $charge from the owner map", row => {
    const { A } = rawHost(0);
    const fields: Partial<ElectronMarkObject> = {
      markKind: row.markKind,
      ...("charge" in row ? { charge: row.charge } : {})
    };
    const m = mark("m", { x: 240, y: 200 }, fields);
    if (!("charge" in row)) delete m.charge;
    const result = nativeElectronMarkAssignments(pageOf([A, m]));
    expect(result.anchorByMarkId.has("m")).toBe(false);
    expect(result.anchorByMarkId).toStrictEqual(new Map());
    expect(result.assignedChargeByAtomKey).toStrictEqual(new Map());
    expect(result.assignedRadicalsByAtomKey).toStrictEqual(new Map());
    if (!("charge" in row)) expect(m).not.toHaveProperty("charge");
  });

  it("excludes a malformed graph with a missing bond endpoint", () => {
    const A = molecule("A", [
      { id: "c", element: "C", x: 160, y: 200, formalCharge: 0 },
      { id: "o", element: "O", x: 240, y: 200, formalCharge: 0 }
    ], [{ id: "bad", fromAtomId: "c", toAtomId: "missing", order: "single" }]);
    const result = nativeElectronMarkAssignments(pageOf([A, mark("m", { x: 240, y: 200 })]));
    expect(result.anchorByMarkId).toStrictEqual(new Map([["m", undefined]]));
    expect(result.assignedChargeByAtomKey).toStrictEqual(new Map());
    expect(result.assignedRadicalsByAtomKey).toStrictEqual(new Map());
  });

  it("records present zero totals for a live lone pair", () => {
    const { A } = rawHost(0);
    const pair = mark("pair", { x: 240, y: 200 }, {
      markKind: "lone-pair", charge: undefined,
      anchor: { kind: "atom", objectId: "A", atomId: "o" }, atomAssociation: "explicit"
    });
    expect(electronMarkAtomContribution(pair)).toEqual({ charge: 0, radicals: 0 });
    const result = nativeElectronMarkAssignments(pageOf([A, pair]));
    expect(result.anchorByMarkId).toStrictEqual(new Map([["pair", o]]));
    expect(result.assignedChargeByAtomKey).toStrictEqual(new Map([[oKey, 0]]));
    expect(result.assignedRadicalsByAtomKey).toStrictEqual(new Map([[oKey, 0]]));
  });

  it.each([22, 40])("includes the exact style-derived boundary for bond length %s", bondLengthPx => {
    const radius = bondLengthPx * 1.15;
    const makePage = (offset: number) => pageOf([
      molecule("A", [{ id: "c", element: "C", x: 0, y: 0, formalCharge: 0 }], [], 0, bondLengthPx),
      mark("m", { x: offset, y: 0 })
    ]);
    const inside = nativeElectronMarkAssignments(makePage(radius));
    expect(inside.anchorByMarkId).toStrictEqual(new Map([["m", c]]));
    expect(inside.assignedChargeByAtomKey).toStrictEqual(new Map([[cKey, -1]]));
    expect(inside.assignedRadicalsByAtomKey).toStrictEqual(new Map([[cKey, 0]]));
    const outside = nativeElectronMarkAssignments(makePage(radius + 0.01));
    expect(outside.anchorByMarkId).toStrictEqual(new Map([["m", undefined]]));
    expect(outside.assignedChargeByAtomKey).toStrictEqual(new Map());
    expect(outside.assignedRadicalsByAtomKey).toStrictEqual(new Map());
  });

  it.each([false, true])("sums synthetic mixed marks independently of valence (positive radical %s)", radicalOnPositive => {
    const document = mixedElectronMarkAccountingDrawing(radicalOnPositive);
    const result = nativeElectronMarkAssignments(document.pages[0]!);
    expect(result.anchorByMarkId).toStrictEqual(new Map([
      ["plus", c], ["minus", c], ["dot", c], ["pair", c]
    ]));
    expect(result.assignedChargeByAtomKey).toStrictEqual(new Map([[cKey, 1]]));
    expect(result.assignedRadicalsByAtomKey).toStrictEqual(new Map([[cKey, radicalOnPositive ? 2 : 1]]));
    const literal = document.pages[0]!.objects.filter((object): object is ElectronMarkObject => object.type === "electron-mark")
      .filter(item => item.anchor.kind === "atom" && item.anchor.objectId === "A" && item.anchor.atomId === "c")
      .reduce((sum, item) => ({
        charge: sum.charge + (item.markKind === "charge" ? item.charge ?? 0 : 0),
        radicals: sum.radicals + (item.markKind === "radical-dot" || item.radical === true ? 1 : 0)
      }), { charge: 0, radicals: 0 });
    expect(literal).toStrictEqual({ charge: 1, radicals: radicalOnPositive ? 2 : 1 });
  });
});

const measurements: Record<string, { raw: number; drawn: number[] }> = {
  far: { raw: Math.sqrt(29), drawn: [5.385165, 30.762163, 61.554854, 82.152298] },
  near: { raw: Math.sqrt(5), drawn: [2.236068, 23.853781, 54.451814, 78.006410] },
  long: { raw: Math.sqrt(450), drawn: [21.213203, 11.425890, 35.355339, 66.708320] },
  "moved-before": { raw: 26.019224, drawn: [NaN, 42.288884, 77.698134, NaN] },
  "moved-after": { raw: 24.020824, drawn: [NaN, 40.695594, 76.006579, NaN] }
};

function expectActualCaseMeasurement(item: LegacyOwnerCase, angle: ElectronMarkAngle) {
  const entry = Object.entries(measurements).find(([name]) => item.id.includes(name));
  if (!entry) throw new Error(`No distance row for ${item.id}`);
  const A = item.page.objects.find((object): object is MoleculeObject => object.type === "molecule" && object.id === "A");
  const m = item.page.objects.find((object): object is ElectronMarkObject => object.type === "electron-mark" && object.id === "m");
  const oxygen = A?.atoms.find(atom => atom.id === "o");
  if (!A || !m || !oxygen) throw new Error(`Incomplete measurement page for ${item.id}`);
  closeMeasurement(distance(center(m), oxygen), entry[1].raw);
  const expected = entry[1].drawn[angles.indexOf(angle)]!;
  if (!Number.isNaN(expected)) closeMeasurement(distance(center(m), transformPointForObject(A, oxygen)), expected);
}

describe("four-angle raw truth table and measurements", () => {
  const casesByAngle: Map<ElectronMarkAngle, readonly LegacyOwnerCase[]> = new Map(
    angles.map(angle => [angle, legacyOwnerCases(angle)])
  );
  for (const angle of angles) {
    describe(`${angle}°`, () => {
      for (const item of casesByAngle.get(angle)!) {
        it(`${item.id}: raw map and both totals`, () => {
          const page = item.page;
          const before = structuredClone(page);
          expectAssignments(nativeElectronMarkAssignments(page), item.expectedRaw);
          expect(page).toEqual(before);
          expect(item.expectedRaw.assignedChargeByAtomKey.has(cKey)).toBe(false);
          expect(item.expectedRaw.assignedRadicalsByAtomKey.has(cKey)).toBe(false);
        });
        it(`${item.id}: committed map and both totals`, () => {
          const page = item.page;
          const before = structuredClone(page);
          expectAssignments(committedElectronMarkAssignments(page), item.expectedCommitted);
          expect(page).toEqual(before);
        });
      }
    });
  }

  for (const name of Object.keys(measurements)) {
    it(`${name}: unrounded raw and drawn O distances`, () => {
      let measured = 0;
      for (const angle of angles) {
        for (const item of casesByAngle.get(angle)!.filter(candidate => candidate.id.includes(name))) {
          expectActualCaseMeasurement(item, angle);
          measured += 1;
        }
      }
      expect(measured).toBeGreaterThan(0);
    });
  }
});
