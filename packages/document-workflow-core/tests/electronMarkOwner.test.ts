import { describe, expect, it } from "vitest";
import {
  createEmptyDocument,
  type DocumentObject,
  type DocumentPage,
  type ElectronMarkObject,
  type MoleculeObject
} from "@chemdraft/chem-core";
import {
  committedElectronMarkAssignments,
  electronMarkOwner,
  nativeChargeMarkCenter,
  nativeElectronMarkAssignments,
  nativeElectronMarkAtomKey
} from "../src/electronMarks";
import { transformPointForObject } from "@chemdraft/layout-engine";

type Owner = { objectId: string; atomId: string } | undefined;
type Stored = { charge: number; radicals: number };

const o = { objectId: "A", atomId: "o" };
const oKey = nativeElectronMarkAtomKey("A", "o");
const nothing: Stored = { charge: 0, radicals: 0 };

function pageOf(objects: DocumentObject[]): DocumentPage {
  const page = createEmptyDocument().pages[0]!;
  page.objects = objects;
  return page;
}

/** Molecule `A` (C–O, 80 px bond, default style) turned by `rotation`, plus a distant ethane `E`. */
function turned(rotation: number, stored: Stored): MoleculeObject[] {
  const oxygen: MoleculeObject["atoms"][number] = { id: "o", element: "O", x: 240, y: 200, formalCharge: stored.charge };
  if (stored.charge !== 0 || stored.radicals !== 0) {
    oxygen.markCharge = stored.charge;
    oxygen.markRadicals = stored.radicals;
  }
  const A: MoleculeObject = {
    id: "A", type: "molecule", x: 160, y: 200, width: 80, height: 0, rotation,
    style: {}, structureFormat: "smiles", structure: "CO",
    atoms: [{ id: "c", element: "C", x: 160, y: 200, formalCharge: 0 }, oxygen],
    bonds: [{ id: "co", fromAtomId: "c", toAtomId: "o", order: "single" }],
    superatoms: [], rGroups: []
  };
  const E: MoleculeObject = {
    id: "E", type: "molecule", x: 600, y: 500, width: 22, height: 0, rotation: 0,
    style: {}, structureFormat: "smiles", structure: "CC",
    atoms: [
      { id: "e1", element: "C", x: 600, y: 500, formalCharge: 0 },
      { id: "e2", element: "C", x: 622, y: 500, formalCharge: 0 }
    ],
    bonds: [{ id: "ee", fromAtomId: "e1", toAtomId: "e2", order: "single" }],
    superatoms: [], rGroups: []
  };
  return [A, E];
}

/** A 12 × 12 mark placed by its center. */
function markAt(id: string, cx: number, cy: number, fields: Partial<ElectronMarkObject>): ElectronMarkObject {
  return {
    id, type: "electron-mark", x: cx - 6, y: cy - 6, width: 12, height: 12, rotation: 0,
    style: {}, markKind: "charge", charge: -1, anchor: { kind: "point" }, ...fields
  };
}

const bondAnchor = { anchor: { kind: "bond", objectId: "A", bondId: "co" } } as const;
const objectAnchor = { anchor: { kind: "object", objectId: "A" } } as const;
const oLink = { kind: "atom", objectId: "A", atomId: "o" } as const;

interface Expectation {
  id: string;
  raw: Owner;
  commit: Owner;
  charge?: number;
  radicals?: number;
}

/** The first molecule `objectId` and mark `markId` on `page`, with the mark's measured center. */
function located(page: DocumentPage, markId: string, objectId: string, atomId: string) {
  const molecule = page.objects.find((object): object is MoleculeObject => object.type === "molecule" && object.id === objectId)!;
  const atom = molecule.atoms.find(candidate => candidate.id === atomId)!;
  const mark = page.objects.find((object): object is ElectronMarkObject => object.type === "electron-mark" && object.id === markId)!;
  return { atom, center: nativeChargeMarkCenter(mark), drawn: transformPointForObject(molecule, atom) };
}

/** Runs both passes on `page`, checks each row's owners and o's commit totals, and that the page is untouched. */
function expectOwners(page: DocumentPage, rows: Expectation[]) {
  const before = structuredClone(page);
  const raw = nativeElectronMarkAssignments(page);
  const commit = committedElectronMarkAssignments(page);
  expect(page).toEqual(before);
  for (const row of rows) {
    expect(raw.anchorByMarkId.has(row.id), `${row.id}: raw membership`).toBe(true);
    expect(raw.anchorByMarkId.get(row.id), `${row.id}: raw owner`).toEqual(row.raw);
    expect(commit.anchorByMarkId.has(row.id), `${row.id}: commit membership`).toBe(true);
    expect(commit.anchorByMarkId.get(row.id), `${row.id}: commit owner`).toEqual(row.commit);
    if (row.charge !== undefined) expect(commit.assignedChargeByAtomKey.get(oKey), `${row.id}: commit charge`).toBe(row.charge);
    if (row.radicals !== undefined) expect(commit.assignedRadicalsByAtomKey.get(oKey), `${row.id}: commit radicals`).toBe(row.radicals);
  }
  return { raw, commit };
}

describe("commit owner of a mark beside a turned molecule", () => {
  describe.each([
    { name: "a: bond anchor", fields: bondAnchor },
    { name: "f: object anchor", fields: objectAnchor }
  ])("$name", ({ fields }) => {
    it.each([
      { angle: 0, drawn: 10 },
      { angle: 37, drawn: 35.012 },
      { angle: 90, drawn: 64.031 }
    ])("keeps the stored-coordinate owner only within reach of drawn O at $angle° unless O stores the charge", ({ angle, drawn }) => {
      const page = pageOf([...turned(angle, nothing), markAt("m", 240, 190, fields)]);
      const { atom, center, drawn: drawnO } = located(page, "m", "A", "o");
      // Pinned measurements: the raw pass reads stored O, the proof reads drawn O.
      expect(Math.hypot(center.x - atom.x, center.y - atom.y)).toBeCloseTo(10, 3);
      expect(Math.hypot(center.x - drawnO.x, center.y - drawnO.y)).toBeCloseTo(drawn, 3);

      expectOwners(page, [
        { id: "m", raw: o, commit: angle === 0 ? o : undefined, charge: angle === 0 ? -1 : 0 }
      ]);
      const storedPage = pageOf([...turned(angle, { charge: -1, radicals: 0 }), markAt("m", 240, 190, fields)]);
      const stored = located(storedPage, "m", "A", "o");
      expect(Math.hypot(stored.center.x - stored.atom.x, stored.center.y - stored.atom.y)).toBeCloseTo(10, 3);
      expect(Math.hypot(stored.center.x - stored.drawn.x, stored.center.y - stored.drawn.y)).toBeCloseTo(drawn, 3);
      expectOwners(storedPage, [
        { id: "m", raw: o, commit: o, charge: -1 }
      ]);
    });
  });

  it("b: keeps an unproven owner whose mark reaches drawn O at 37°", () => {
    const page = pageOf([...turned(37, nothing), markAt("m", 236, 212, bondAnchor)]);
    const { atom, center, drawn } = located(page, "m", "A", "o");
    expect(Math.hypot(center.x - atom.x, center.y - atom.y)).toBeCloseTo(12.649, 3);
    expect(Math.hypot(center.x - drawn.x, center.y - drawn.y)).toBeCloseTo(12.735, 3);
    expectOwners(page, [{ id: "m", raw: o, commit: o, charge: -1 }]);
  });

  it.each([
    { stored: { charge: 1, radicals: 1 }, commit: o },
    { stored: { charge: 2, radicals: 1 }, commit: o },
    { stored: { charge: 1, radicals: 2 }, commit: o },
    { stored: { charge: 0, radicals: 1 }, commit: undefined },
    { stored: { charge: 1, radicals: 0 }, commit: undefined },
    { stored: { charge: -1, radicals: 1 }, commit: undefined }
  ])("c: proves a +1 radical ion at 90° from stored ($stored.charge, $stored.radicals) only when both parts are covered", ({ stored, commit }) => {
    const m = markAt("m", 240, 190, { ...bondAnchor, charge: 1, radical: true });
    expectOwners(pageOf([...turned(90, stored), m]), [
      { id: "m", raw: o, commit, charge: commit ? 1 : 0, radicals: commit ? 1 : 0 }
    ]);
  });

  it.each([
    { stored: { charge: 1, radicals: 1 }, commit: undefined },
    { stored: { charge: 2, radicals: 2 }, commit: o }
  ])("c: an explicit radical ion on O consumes its share first, stored ($stored.charge, $stored.radicals)", ({ stored, commit }) => {
    const explicit = markAt("ex", 240, 175, { charge: 1, radical: true, anchor: oLink, atomAssociation: "explicit" });
    const m = markAt("m", 240, 190, { ...bondAnchor, charge: 1, radical: true });
    expectOwners(pageOf([...turned(90, stored), explicit, m]), [
      { id: "ex", raw: o, commit: o },
      { id: "m", raw: o, commit, charge: commit ? 2 : 1, radicals: commit ? 2 : 1 }
    ]);
  });

  it("d: two bond marks share one stored charge in page order", () => {
    const first = markAt("z-first", 240, 190, bondAnchor);
    const second = markAt("a-second", 240, 190, bondAnchor);
    const { commit } = expectOwners(pageOf([...turned(90, { charge: -1, radicals: 0 }), first, second]), [
      { id: "z-first", raw: o, commit: o },
      { id: "a-second", raw: o, commit: undefined, charge: -1 }
    ]);
    expect([...commit.anchorByMarkId.keys()]).toEqual(["z-first", "a-second"]);
    expect(commit.anchorByMarkId.get("z-first")).toEqual(o);
  });

  it.each([nothing, { charge: -1, radicals: 0 }, { charge: 1, radicals: 1 }])(
    "e: a bond-anchored lone pair is never proven at 90° (stored $charge, $radicals)",
    stored => {
      const pair = markAt("lp", 240, 190, { ...bondAnchor, markKind: "lone-pair", charge: undefined });
      delete pair.charge;
      expectOwners(pageOf([...turned(90, stored), pair]), [
        { id: "lp", raw: o, commit: undefined, charge: 0, radicals: 0 }
      ]);
    }
  );

  it("e: a bond-anchored lone pair within reach of drawn O at 37° keeps its owner", () => {
    const pair = markAt("lp", 236, 212, { ...bondAnchor, markKind: "lone-pair" });
    delete pair.charge;
    expectOwners(pageOf([...turned(37, nothing), pair]), [
      { id: "lp", raw: o, commit: o, charge: 0, radicals: 0 }
    ]);
  });

  it.each([
    { name: "explicit point", mark: markAt("m", 240, 200, { atomAssociation: "explicit" }), owner: undefined },
    { name: "plain point", mark: markAt("m", 240, 190, {}), owner: o },
    // Used to pin non-explicit charge re-matching on turned molecules (owner C; rot-pin 2026-12-11): the stored link to O wins.
    { name: "plain link to O at C", mark: markAt("m", 160, 200, { anchor: oLink }), owner: o },
    { name: "explicit far link to O", mark: markAt("m", 700, 100, { anchor: oLink, atomAssociation: "explicit" }), owner: o },
    // Used to pin non-explicit charge re-matching on turned molecules (no owner; rot-pin 2026-12-11): the stored link to O wins.
    { name: "plain far link to O", mark: markAt("m", 700, 100, { anchor: oLink }), owner: o },
    {
      name: "explicit link to a missing atom",
      mark: markAt("m", 240, 190, { anchor: { kind: "atom", objectId: "A", atomId: "zz" }, atomAssociation: "explicit" }),
      owner: o
    }
  ])("g: $name at 90° is never touched by the proof", ({ mark, owner }) => {
    const { raw, commit } = expectOwners(pageOf([...turned(90, nothing), mark]), [{ id: "m", raw: owner, commit: owner }]);
    expect(commit).toEqual(raw);
  });
});

describe("duplicate molecule ids on one page", () => {
  it("proves against the first molecule with the id and links through the last", () => {
    const M1: MoleculeObject = {
      id: "dup", type: "molecule", x: 120, y: 200, width: 80, height: 0, rotation: 90,
      style: {}, structureFormat: "smiles", structure: "CO",
      atoms: [
        { id: "a", element: "O", x: 200, y: 200, formalCharge: 0 },
        { id: "z", element: "C", x: 120, y: 200, formalCharge: 0 }
      ],
      bonds: [{ id: "b1", fromAtomId: "z", toAtomId: "a", order: "single" }],
      superatoms: [], rGroups: []
    };
    const M2: MoleculeObject = {
      id: "dup", type: "molecule", x: 400, y: 200, width: 80, height: 0, rotation: 0,
      style: {}, structureFormat: "smiles", structure: "OC",
      atoms: [
        { id: "a", element: "O", x: 400, y: 200, formalCharge: 0 },
        { id: "y", element: "C", x: 480, y: 200, formalCharge: 0 }
      ],
      bonds: [{ id: "b2", fromAtomId: "a", toAtomId: "y", order: "single" }],
      superatoms: [], rGroups: []
    };
    const x = markAt("x", 400, 210, { anchor: { kind: "bond", objectId: "dup", bondId: "b2" } });
    const w = markAt("w", 700, 500, {
      charge: 1, anchor: { kind: "atom", objectId: "dup", atomId: "z" }, atomAssociation: "explicit"
    });
    const page = pageOf([M1, M2, x, w]);
    // M1's a, drawn at 90° about (160, 200), is far from x.
    const { center, drawn } = located(page, "x", "dup", "a");
    expect(Math.hypot(center.x - drawn.x, center.y - drawn.y)).toBeCloseTo(241.9, 1);
    const before = structuredClone(page);
    const raw = nativeElectronMarkAssignments(page);
    const commit = committedElectronMarkAssignments(page);
    expect(page).toEqual(before);
    const dupA = { objectId: "dup", atomId: "a" };
    expect(raw.anchorByMarkId.get("x")).toEqual(dupA);
    expect(commit.anchorByMarkId.has("x")).toBe(true);
    expect(commit.anchorByMarkId.get("x")).toBeUndefined();
    expect(commit.assignedChargeByAtomKey.get(nativeElectronMarkAtomKey("dup", "a"))).toBe(0);
    expect(raw.anchorByMarkId.has("w")).toBe(true);
    expect(raw.anchorByMarkId.get("w")).toBeUndefined();
    expect(commit.anchorByMarkId.has("w")).toBe(true);
    expect(commit.anchorByMarkId.get("w")).toBeUndefined();
  });
});

describe("electronMarkOwner", () => {
  /** One-oxygen page `mol` with a −1 point mark `m` centered at `center`. */
  function singleOxygenPage(center: { x: number; y: number }) {
    const mol: MoleculeObject = {
      id: "mol", type: "molecule", x: 240, y: 200, width: 0, height: 0, rotation: 0,
      style: {}, structureFormat: "smiles", structure: "O",
      atoms: [{ id: "o", element: "O", x: 240, y: 200, formalCharge: 0 }],
      bonds: [], superatoms: [], rGroups: []
    };
    const m = markAt("m", center.x, center.y, { anchor: { kind: "point" } });
    return { page: pageOf([mol, m]), m };
  }

  it("answers only for a member of the page given, by identity, the same in any order", () => {
    const P1 = singleOxygenPage({ x: 240, y: 190 });
    const P2 = singleOxygenPage({ x: 700, y: 500 });
    const molO = { objectId: "mol", atomId: "o" };
    const before1 = structuredClone(P1.page), before2 = structuredClone(P2.page);
    const ask = () => ({
      own1: electronMarkOwner(P1.page, P1.m),
      foreign: electronMarkOwner(P1.page, P2.m),
      copy: electronMarkOwner(P1.page, { ...P1.m }),
      own2: electronMarkOwner(P2.page, P2.m)
    });
    const first = ask();
    expect(first.own1).toEqual(molO);
    expect(first.foreign).toBeUndefined();
    expect(first.copy).toBeUndefined();
    expect(first.own2).toBeUndefined();
    // P1, P2, P1 in turn: nothing carries over from one page to the next.
    expect(electronMarkOwner(P1.page, P1.m)).toEqual(molO);
    expect(electronMarkOwner(P2.page, P2.m)).toBeUndefined();
    expect(electronMarkOwner(P1.page, P1.m)).toEqual(molO);
    expect(ask()).toEqual(first);
    expect(P1.page).toEqual(before1);
    expect(P2.page).toEqual(before2);
  });

  it("gives no owner to an unknown mark or a zero charge", () => {
    const { page, m } = singleOxygenPage({ x: 240, y: 190 });
    const u = markAt("u", 240, 190, { markKind: "unknown" });
    const z = markAt("z", 240, 190, { charge: 0 });
    page.objects = [...page.objects, u, z];
    expect(electronMarkOwner(page, u)).toBeUndefined();
    expect(electronMarkOwner(page, z)).toBeUndefined();
    expect(electronMarkOwner(page, m)).toEqual({ objectId: "mol", atomId: "o" });
  });

  it("gives two members sharing a mark id the batch's one entry for that id", () => {
    const { page, m } = singleOxygenPage({ x: 240, y: 190 });
    const twin = markAt("m", 240, 190, { markKind: "unknown" });
    page.objects = [...page.objects, twin];
    const batch = committedElectronMarkAssignments(page).anchorByMarkId.get("m");
    expect(batch).toEqual({ objectId: "mol", atomId: "o" });
    expect(electronMarkOwner(page, m)).toEqual(batch);
    expect(electronMarkOwner(page, twin)).toEqual(batch);
  });

  it("matches the batch for every mark of a turned page", () => {
    const page = pageOf([
      ...turned(90, { charge: -1, radicals: 0 }),
      markAt("m1", 240, 190, bondAnchor),
      markAt("m2", 240, 190, bondAnchor),
      markAt("p", 240, 190, {})
    ]);
    const batch = committedElectronMarkAssignments(page).anchorByMarkId;
    for (const object of page.objects) {
      if (object.type !== "electron-mark") continue;
      expect(electronMarkOwner(page, object), object.id).toEqual(batch.get(object.id));
    }
    // The point mark takes O's stored −1 first, so neither bond mark is proven.
    expect([...batch]).toEqual([["m1", undefined], ["m2", undefined], ["p", o]]);
  });
});
