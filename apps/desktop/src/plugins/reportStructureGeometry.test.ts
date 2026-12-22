import type { MoleculeObject } from "@chemdraft/chem-core";
import type { PluginLinkedFigureStructure, PluginPanelReport } from "@chemdraft/plugin-api";
import { describe, expect, it } from "vitest";

import { pluginDepictions, type DepictionFixture } from "./reportStructureGeometry.fixture";
import {
  mapReportedStructure,
  parseReportedAtomLabel,
  redrawReportedStructure,
  redrawReportStructures,
  type HandedDrawing
} from "./reportStructureGeometry";
import { pluginFacingStructure, pluginHandedDrawing } from "./selectionSnapshot";

type FixtureName = keyof typeof pluginDepictions;

function moleculeOf(fixture: DepictionFixture, id = "m"): MoleculeObject {
  return {
    id, type: "molecule", x: 0, y: 0, width: 100, height: 100, structureFormat: "smiles", structure: "",
    atoms: fixture.drawing.atoms, bonds: fixture.drawing.bonds
  } as unknown as MoleculeObject;
}

function handed(name: FixtureName): HandedDrawing {
  const molecule = moleculeOf(pluginDepictions[name]);
  const drawing = pluginHandedDrawing(molecule, pluginFacingStructure(molecule).structure);
  if (!drawing) throw new Error(`no handed drawing for ${name}`);
  return drawing;
}

const reported = (name: FixtureName): PluginLinkedFigureStructure => structuredClone(pluginDepictions[name].reported);

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

/** The drawn atom (by id) each peak's atom must land on, per reported index. */
const expectedPeakAtoms: Record<FixtureName, Record<number, string>> = {
  amine: { 0: "c1", 2: "c3", 3: "c2" },
  pd: { 5: "me", 6: "c1" },
  twoH: { 2: "c2", 3: "c1" },
  symmetric: { 0: "c1", 2: "c4", 1: "c2", 4: "c3" },
  hydride: { 5: "c1", 6: "c2" },
  marked: { 0: "c0", 4: "c2", 5: "c3" },
  noH: { 0: "c1", 1: "c2" },
  pph2: { 8: "m1", 9: "m2" }
};

describe("peaks stay on their drawn atoms", () => {
  for (const name of Object.keys(pluginDepictions) as FixtureName[]) {
    it(`${name}: each peak's atom sits on the right drawn atom`, () => {
      const fixture = pluginDepictions[name];
      const drawing = handed(name);
      const original = deepFreeze(reported(name));
      const redrawn = redrawReportedStructure(drawing, original);
      expect(redrawn).toBeDefined();
      const mapping = mapReportedStructure(drawing, original)!;
      const byIndex = new Map(redrawn!.atoms.map(atom => [atom.index, atom]));
      // Every reported atom keeps its index and label.
      for (const atom of original.atoms) expect(byIndex.get(atom.index)?.element).toBe(atom.element);
      for (const peak of fixture.peaks) {
        for (const index of peak.atomIndices) {
          const atom = byIndex.get(index)!;
          const drawn = drawing.atoms[mapping.handedIndexByReported.get(index)!]!;
          expect(atom).toMatchObject({ x: drawn.x, y: drawn.y });
          const expectedId = expectedPeakAtoms[name][index];
          if (expectedId) {
            expect(drawn.id).toBe(expectedId);
            const native = fixture.drawing.atoms.find(candidate => candidate.id === expectedId)!;
            expect(atom).toMatchObject({ x: native.x, y: native.y });
          }
          expect(drawn.symbol).toBe("C");
        }
      }
      for (const [index, id] of Object.entries(expectedPeakAtoms[name])) {
        expect(fixture.peaks.some(peak => peak.atomIndices.includes(Number(index)))).toBe(true);
        expect(drawing.atoms[mapping.handedIndexByReported.get(Number(index))!]!.id).toBe(id);
      }
    });
  }

  it("gives every drawn hydrogen its position and bond back", () => {
    for (const name of Object.keys(pluginDepictions) as FixtureName[]) {
      const fixture = pluginDepictions[name];
      const drawing = handed(name);
      const redrawn = redrawReportedStructure(drawing, reported(name))!;
      const mapping = mapReportedStructure(drawing, reported(name))!;
      const handedToReported = new Map([...mapping.handedIndexByReported].map(([index, at]) => [at, index]));
      const reportedBonds = new Set(redrawn.bonds.map(bond => [bond.from, bond.to].sort((a, b) => a - b).join("-")));
      for (const bond of drawing.bonds) {
        const pair = [handedToReported.get(bond.from)!, handedToReported.get(bond.to)!].sort((a, b) => a - b).join("-");
        expect(reportedBonds.has(pair), `${name} bond ${bond.from}-${bond.to}`).toBe(true);
      }
      expect(redrawn.bonds).toHaveLength(drawing.bonds.length);
      for (const atom of fixture.drawing.atoms.filter(atom => atom.element === "H")) {
        const at = drawing.atoms.findIndex(candidate => candidate.id === atom.id);
        expect(redrawn.atoms.find(candidate => candidate.index === handedToReported.get(at))).toMatchObject({ x: atom.x, y: atom.y, element: "H" });
      }
    }
  });

  it("names each ghost hydrogen by the plugin's swap", () => {
    const drawing = handed("twoH");
    const mapping = mapReportedStructure(drawing, reported("twoH"))!;
    expect(drawing.atoms[mapping.handedIndexByReported.get(4)!]!.id).toBe("h2");
    expect(drawing.atoms[mapping.handedIndexByReported.get(5)!]!.id).toBe("h1");
  });

  it("keeps a hydrogen on a metal where the plugin kept it", () => {
    const drawing = handed("hydride");
    const mapping = mapReportedStructure(drawing, reported("hydride"))!;
    expect(drawing.atoms[mapping.handedIndexByReported.get(0)!]!.id).toBe("h");
    expect(drawing.atoms[mapping.handedIndexByReported.get(10)!]!.id).toBe("hn");
    expect(drawing.atoms[mapping.handedIndexByReported.get(4)!]!.id).toBe("c5");
  });

  it("flags the dative bonds of a metal complex and only those", () => {
    const redrawn = redrawReportedStructure(handed("pd"), reported("pd"))!;
    const dative = redrawn.bonds.filter(bond => bond.dative).map(bond => [bond.from, bond.to].sort((a, b) => a - b));
    // Reported 0 is Pd, 3 the N and 8 the P.
    expect(dative).toEqual([[0, 3], [0, 8]]);
    expect(redrawn.bonds.filter(bond => !bond.dative).every(bond => !("dative" in bond))).toBe(true);
  });

  it("maps the expanded PPh2 groups with the swapped phenyl carbon", () => {
    const drawing = handed("pph2");
    expect(drawing.atoms).toHaveLength(34);
    const mapping = mapReportedStructure(drawing, reported("pph2"))!;
    for (const [index, at] of mapping.handedIndexByReported) {
      expect(at).toBe(index === 7 ? 33 : index === 33 ? 7 : index);
    }
    expect(drawing.atoms[7]!.id).toBe("h");
    expect(drawing.atoms[1]!.id).toBe("p1");
    expect(drawing.atoms[1]!.symbol).toBe("P");
  });

  it("reads the plugin's atom labels", () => {
    expect(parseReportedAtomLabel("N+")).toEqual({ element: "N", mass: undefined, charge: 1, radical: 0 });
    expect(parseReportedAtomLabel("Cl\u2212")).toEqual({ element: "Cl", mass: undefined, charge: -1, radical: 0 });
    expect(parseReportedAtomLabel("13C")).toEqual({ element: "C", mass: 13, charge: 0, radical: 0 });
    expect(parseReportedAtomLabel("C\u2022")).toEqual({ element: "C", mass: undefined, charge: 0, radical: 1 });
    expect(parseReportedAtomLabel("O\u2022\u20222\u2212")).toEqual({ element: "O", mass: undefined, charge: -2, radical: 2 });
    expect(parseReportedAtomLabel("Fe2+")).toEqual({ element: "Fe", mass: undefined, charge: 2, radical: 0 });
    expect(parseReportedAtomLabel("D")).toEqual({ element: "H", mass: 2, charge: 0, radical: 0 });
    for (const label of ["R", "R1", "X", "*", "Hx", "c", "", "C0+", "2D", "Ph"]) expect(parseReportedAtomLabel(label)).toBeUndefined();
  });
});

describe("a report the plugin already gets right", () => {
  const label = (atom: HandedDrawing["atoms"][number]) =>
    `${atom.isotope ?? ""}${atom.symbol}${atom.charge > 0 ? (atom.charge > 1 ? atom.charge : "") + "+" : atom.charge < 0 ? (atom.charge < -1 ? -atom.charge : "") + "\u2212" : ""}`;

  it("keeps hydrogens in place with all their bonds", () => {
    for (const name of ["amine", "pd", "marked", "twoH"] as const) {
      const drawing = handed(name);
      const structure = {
        atoms: drawing.atoms.map((atom, index) => ({ index, x: index * 1.5, y: -index, element: label(atom) })),
        bonds: drawing.bonds.map(({ from, to, order }) => ({ from, to, order }))
      };
      const redrawn = redrawReportedStructure(drawing, structure)!;
      expect(redrawn.atoms).toEqual(drawing.atoms.map((atom, index) => ({ index, x: atom.x, y: atom.y, element: label(atom) })));
      expect(redrawn.bonds.map(({ from, to, order }) => ({ from, to, order }))).toEqual(structure.bonds);
    }
  });

  it("omits the hydrogens altogether, in drawn order or in the plugin's swapped order", () => {
    const drawing = handed("twoH");
    const kept = drawing.atoms.map((atom, index) => ({ atom, index })).filter(({ atom }) => atom.symbol !== "H");
    const position = new Map(kept.map(({ index }, at) => [index, at]));
    const omitted = {
      atoms: kept.map(({ atom }, at) => ({ index: at, x: at, y: 0, element: label(atom) })),
      bonds: drawing.bonds.filter(bond => position.has(bond.from) && position.has(bond.to))
        .map(bond => ({ from: position.get(bond.from)!, to: position.get(bond.to)!, order: bond.order }))
    };
    const redrawn = redrawReportedStructure(drawing, omitted)!;
    expect(redrawn.atoms).toHaveLength(6);
    for (const { atom, index } of kept) {
      expect(redrawn.atoms.find(candidate => candidate.index === position.get(index))).toMatchObject({ x: atom.x, y: atom.y });
    }
    // The two hydrogens come back with fresh indices, on their drawn positions and bonded to N.
    const added = redrawn.atoms.filter(atom => atom.index >= 4);
    expect(added.map(atom => atom.element)).toEqual(["H", "H"]);
    const nIndex = position.get(drawing.atoms.findIndex(atom => atom.id === "n"))!;
    for (const atom of added) {
      expect(redrawn.bonds.filter(bond => bond.order === 1 &&
        [bond.from, bond.to].sort((a, b) => a - b).join() === [atom.index, nIndex].sort((a, b) => a - b).join())).toHaveLength(1);
    }
    expect(redrawn.atoms.find(atom => atom.index === 4)).toMatchObject({ x: 0, y: -30 });

    // The plugin's own report without its ghost slots.
    const swapped = reported("amine");
    swapped.atoms = swapped.atoms.filter(atom => atom.index !== 4);
    const fromSwap = redrawReportedStructure(handed("amine"), swapped)!;
    expect(fromSwap.atoms.find(atom => atom.index === 4)).toEqual({ index: 4, x: 26, y: -45, element: "H" });
    expect(fromSwap.atoms.find(atom => atom.index === 2)).toMatchObject({ x: 78, y: -15 });
  });

  it("redraws a molecule with no drawn hydrogens as drawn", () => {
    const drawing = handed("noH");
    const redrawn = redrawReportedStructure(drawing, reported("noH"))!;
    expect(redrawn.atoms).toEqual([
      { index: 0, x: 0, y: 0, element: "C" }, { index: 1, x: 26, y: -15, element: "C" }, { index: 2, x: 52, y: 0, element: "O" }
    ]);
    expect(redrawn.bonds).toEqual(reported("noH").bonds);
  });
});

describe("any doubt keeps the plugin's picture", () => {
  const tampered: Array<[string, FixtureName, (structure: PluginLinkedFigureStructure) => void]> = [
    ["element", "amine", s => { s.atoms[0]!.element = "N"; }],
    ["element of a ghost", "amine", s => { s.atoms[4]!.element = "C"; }],
    ["charge removed", "marked", s => { s.atoms[1]!.element = "N"; }],
    ["charge added", "amine", s => { s.atoms[1]!.element = "N+"; }],
    ["charge sign", "marked", s => { s.atoms[2]!.element = "Cl+"; }],
    ["isotope removed", "marked", s => { s.atoms[5]!.element = "C"; }],
    ["isotope added", "marked", s => { s.atoms[4]!.element = "13C"; }],
    ["radical added", "amine", s => { s.atoms[0]!.element = "C\u2022"; }],
    ["bond partner", "amine", s => { s.bonds[1]!.to = 0; }],
    ["methyls exchanged between N and P", "pd", s => { s.bonds[3]!.to = 5; s.bonds[4]!.to = 4; }],
    ["bond order", "amine", s => { s.bonds[1]!.order = 2; }],
    ["extra atom", "amine", s => { s.atoms.push({ index: 5, x: 0, y: 0, element: "C" }); }],
    ["extra bondless hydrogen", "noH", s => { s.atoms.push({ index: 3, x: 0, y: 0, element: "H" }); }],
    ["missing atom", "amine", s => { s.atoms = s.atoms.filter(atom => atom.index !== 2); s.bonds = s.bonds.filter(b => b.from !== 2 && b.to !== 2); }],
    ["missing bond", "amine", s => { s.bonds.pop(); }],
    ["missing dative bond", "pd", s => { s.bonds = s.bonds.filter(b => !(b.from === 3 && b.to === 0)); }],
    ["extra bond", "amine", s => { s.bonds.push({ from: 0, to: 2, order: 1 }); }],
    ["duplicate bond", "amine", s => { s.bonds.push({ from: 1, to: 0, order: 1 }); }],
    ["duplicate index", "amine", s => { s.atoms[3]!.index = 2; }],
    ["index out of range", "amine", s => { s.atoms[4]!.index = 9; }],
    ["unknown label", "amine", s => { s.atoms[0]!.element = "R"; }],
    ["ghost on another drawn hydrogen", "twoH", s => { [s.atoms[4]!.x, s.atoms[4]!.y] = [0, -30]; }],
    ["metal hydride bonded elsewhere", "hydride", s => { s.bonds[0]!.to = 3; }]
  ];
  for (const [what, name, tamper] of tampered) {
    it(`refuses a tampered report: ${what}`, () => {
      const structure = reported(name);
      tamper(structure);
      expect(redrawReportedStructure(handed(name), structure)).toBeUndefined();
    });
  }

  it("refuses a drawing with an R-group, a count mismatch or nothing to map", () => {
    const drawing = handed("amine");
    const rgroup = { ...drawing, atoms: drawing.atoms.map((atom, index) => index === 0 ? { ...atom, symbol: "R#" } : atom) };
    expect(redrawReportedStructure(rgroup, reported("amine"))).toBeUndefined();
    expect(redrawReportedStructure({ ...drawing, atoms: drawing.atoms.slice(0, 4) }, reported("amine"))).toBeUndefined();
    expect(redrawReportedStructure(drawing, { atoms: [], bonds: [] })).toBeUndefined();
    const aromatic = { ...drawing, bonds: drawing.bonds.map((bond, index) => index === 0 ? { ...bond, order: 4 } : bond) };
    expect(redrawReportedStructure(aromatic, reported("amine"))).toBeUndefined();
  });

  it("refuses a molecule that is no longer what was handed", () => {
    const molecule = moleculeOf(pluginDepictions.amine);
    const structure = pluginFacingStructure(molecule).structure;
    const moved = { ...molecule, atoms: molecule.atoms.map((atom, index) => index === 0 ? { ...atom, x: atom.x + 5 } : atom) };
    expect(pluginHandedDrawing(moved, structure)).toBeUndefined();
    expect(pluginHandedDrawing(molecule, structure.replace("V2000", "V3000"))).toBeUndefined();
  });
});

describe("redrawReportStructures", () => {
  const reportFor = (name: FixtureName): PluginPanelReport => ({
    title: "13C",
    source: { objectId: "m", sourceFingerprint: "f" },
    sections: [
      { kind: "text", body: "note" },
      {
        kind: "linkedFigure", title: "Figure",
        spectrum: {
          nucleus: "13C", domain: { min: 0, max: 200 },
          peaks: pluginDepictions[name].peaks.map((peak, index) => ({ id: `p${index}`, ppm: peak.ppm, intensity: 1, atomIndices: peak.atomIndices }))
        },
        structure: reported(name)
      }
    ]
  });

  it("replaces only the structure geometry and never mutates the plugin's report", () => {
    const report = deepFreeze(reportFor("amine"));
    const redrawn = redrawReportStructures(report, handed("amine"))!;
    expect(redrawn).not.toBe(report);
    expect(redrawn.title).toBe(report.title);
    expect(redrawn.source).toBe(report.source);
    expect(redrawn.sections[0]).toBe(report.sections[0]);
    const before = report.sections[1] as Extract<PluginPanelReport["sections"][number], { kind: "linkedFigure" }>;
    const after = redrawn.sections[1] as typeof before;
    expect(after.spectrum).toBe(before.spectrum);
    expect(after.title).toBe(before.title);
    expect(after.structure!.atoms.map(atom => [atom.index, atom.element])).toEqual(before.structure!.atoms.map(atom => [atom.index, atom.element]));
    expect(after.structure).not.toEqual(before.structure);
  });

  it("returns undefined when any structure is in doubt or there is none", () => {
    const report = reportFor("amine");
    (report.sections[1] as { structure: PluginLinkedFigureStructure }).structure.atoms[0]!.element = "O";
    expect(redrawReportStructures(report, handed("amine"))).toBeUndefined();
    expect(redrawReportStructures({ title: "t", sections: [{ kind: "text", body: "x" }] }, handed("amine"))).toBeUndefined();
  });
});

/** A handed drawing from symbols and page positions; bonds are single unless an order is given. */
function drawn(atoms: Array<[string, number, number]>, bonds: Array<[number, number, number?]>): HandedDrawing {
  return {
    atoms: atoms.map(([symbol, x, y], index) => ({ id: `a${index}`, symbol, charge: 0, radical: 0, x, y })),
    bonds: bonds.map(([from, to, order]) => ({ from, to, order: order ?? 1, dative: false }))
  };
}

describe("only a mapping every passing guess agrees on", () => {
  it("does not exchange two methyls when the plain-removal and swap guesses both pass", () => {
    // F-CH=C(CH3)2 drawn F, C, C, H, Me1, Me2; the methyls are cis and trans to F.
    const drawing = drawn([["F", 0, 0], ["C", 26, -15], ["C", 52, 0], ["H", 26, -45], ["C", 78, -15], ["C", 52, 30]],
      [[0, 1], [1, 2, 2], [1, 3], [2, 4], [2, 5]]);
    // The hydrogen left out by plain removal: reported 3 is Me1, 4 is Me2.
    const removed = {
      atoms: [["F", 0, 0.5], ["C", 0.866, 0], ["C", 1.732, 0.5], ["C", 2.598, 0], ["C", 1.732, 1.5]]
        .map(([element, x, y], index) => ({ index, x: x as number, y: y as number, element: element as string })),
      bonds: [{ from: 0, to: 1, order: 1 }, { from: 1, to: 2, order: 2 }, { from: 2, to: 3, order: 1 }, { from: 2, to: 4, order: 1 }]
    };
    const mapping = mapReportedStructure(drawing, removed);
    if (mapping) {
      expect(mapping.handedIndexByReported.get(3)).toBe(4);
      expect(mapping.handedIndexByReported.get(4)).toBe(5);
    }
    expect(redrawReportedStructure(drawing, removed)?.atoms.find(atom => atom.index === 3)?.x ?? 78).toBe(78);
  });
});

describe("a restored hydrogen needs its own drawn position", () => {
  it("checks that every real v0.4.0 ghost sits on the drawn hydrogen it names", () => {
    for (const name of Object.keys(pluginDepictions) as FixtureName[]) {
      const drawing = handed(name);
      const structure = reported(name);
      const mapping = mapReportedStructure(drawing, structure)!;
      const bonded = new Set(structure.bonds.flatMap(bond => [bond.from, bond.to]));
      const ghosts = structure.atoms.filter(candidate => !bonded.has(candidate.index) && candidate.element === "H");
      expect(ghosts.length, name).toBe(name === "noH" ? 0 : name === "twoH" ? 2 : 1);
      for (const atom of ghosts) {
        const at = drawing.atoms[mapping.handedIndexByReported.get(atom.index)!]!;
        expect(at.symbol, name).toBe("H");
        expect([atom.x, atom.y], name).toEqual([at.x, at.y]);
      }
    }
  });

  // C-O-H and an isolated H, as OpenChemLib orders and lays them out: the O-H hydrogen is swapped
  // to the end and left bondless at its page position; the isolated H is laid out with the rest.
  const methanolLike = drawn([["C", 0, 30], ["O", 30, 30], ["H", 60, 30], ["H", 90, 30]], [[0, 1], [1, 2]]);
  const laidOut = (isolated: { x: number; y: number }) => ({
    atoms: [
      { index: 0, x: 0.346, y: -0.242, element: "C" }, { index: 1, x: 0.52, y: 0.742, element: "O" },
      { index: 2, ...isolated, element: "H" }, { index: 3, x: 60, y: 30, element: "H" }
    ],
    bonds: [{ from: 0, to: 1, order: 1 }]
  });

  it("never puts the O-H hydrogen on the isolated hydrogen's place", () => {
    const report = laidOut({ x: 2.12, y: 0.25 });
    const redrawn = redrawReportedStructure(methanolLike, report);
    if (redrawn) {
      expect(redrawn.atoms.find(atom => atom.index === 3)).toMatchObject({ x: 60, y: 30 });
      expect(redrawn.bonds.some(bond => [bond.from, bond.to].sort().join() === "1,3")).toBe(true);
    }
    // With the isolated hydrogen kept on its drawn position too, the mapping is proven.
    const proven = mapReportedStructure(methanolLike, laidOut({ x: 90, y: 30 }))!;
    expect([...proven.handedIndexByReported]).toEqual([[0, 0], [1, 1], [2, 3], [3, 2]]);
  });

  it("refuses ghosts that name neither drawn hydrogen on N-O", () => {
    const drawing = drawn([["N", 0, 0], ["O", 30, 0], ["H", 0, 30], ["H", 30, 30]], [[0, 1], [0, 2], [1, 3]]);
    const report = (ghosts: Array<[number, number]>) => ({
      atoms: [{ index: 0, x: 0, y: 0.5, element: "N" }, { index: 1, x: 0.866, y: 0, element: "O" },
        ...ghosts.map(([x, y], at) => ({ index: 2 + at, x, y, element: "H" }))],
      bonds: [{ from: 0, to: 1, order: 1 }]
    });
    expect(mapReportedStructure(drawing, report([[1, 1], [0, 1]]))).toBeUndefined();
    // Reversed onto each other's places, they are refused as well.
    expect(mapReportedStructure(drawing, report([[30, 30], [0, 30]]))).toBeUndefined();
    expect([...mapReportedStructure(drawing, report([[0, 30], [30, 30]]))!.handedIndexByReported]).toEqual([[0, 0], [1, 1], [2, 2], [3, 3]]);
  });
});

describe("a heavy atom whose only neighbors are dropped hydrogens", () => {
  it("redraws explicit water beside methanol on the drawn positions", () => {
    // OpenChemLib's order: the hydrogens of both molecules swapped to the end, the water O laid out.
    const drawing = drawn([["C", 0, 0], ["O", 26, -15], ["H", 52, 0], ["O", 490, 200], ["H", 516, 185], ["H", 464, 185]],
      [[0, 1], [1, 2], [3, 4], [3, 5]]);
    const report = {
      atoms: [
        { index: 0, x: 0.346, y: -0.242, element: "C" }, { index: 1, x: 0.52, y: 0.742, element: "O" },
        { index: 2, x: 2.12, y: 0.25, element: "O" }, { index: 3, x: 52, y: 0, element: "H" },
        { index: 4, x: 516, y: 185, element: "H" }, { index: 5, x: 464, y: 185, element: "H" }
      ],
      bonds: [{ from: 0, to: 1, order: 1 }]
    };
    const redrawn = redrawReportedStructure(drawing, report)!;
    expect(redrawn).toBeDefined();
    expect(redrawn.atoms).toEqual([
      { index: 0, x: 0, y: 0, element: "C" }, { index: 1, x: 26, y: -15, element: "O" }, { index: 2, x: 490, y: 200, element: "O" },
      { index: 3, x: 52, y: 0, element: "H" }, { index: 4, x: 516, y: 185, element: "H" }, { index: 5, x: 464, y: 185, element: "H" }
    ]);
    expect(redrawn.bonds.map(bond => [bond.from, bond.to].sort((a, b) => a - b).join("-")).sort()).toEqual(["0-1", "1-3", "2-4", "2-5"]);
  });

  it("redraws a lone C-H", () => {
    const drawing = drawn([["C", 10, 10], ["H", 10, -20]], [[0, 1]]);
    const redrawn = redrawReportedStructure(drawing, {
      atoms: [{ index: 0, x: 0, y: 0, element: "C" }, { index: 1, x: 10, y: -20, element: "H" }], bonds: []
    });
    expect(redrawn).toEqual({ atoms: [{ index: 0, x: 10, y: 10, element: "C" }, { index: 1, x: 10, y: -20, element: "H" }], bonds: [{ from: 0, to: 1, order: 1 }] });
  });
});

describe("drawn atoms on top of each other", () => {
  it("keeps the plugin's picture when two drawn atoms coincide", () => {
    const report = {
      atoms: [{ index: 0, x: 0, y: 0, element: "C" }, { index: 1, x: 0.866, y: 0.5, element: "O" }],
      bonds: [{ from: 0, to: 1, order: 1 }]
    };
    expect(redrawReportedStructure(drawn([["C", 20, 20], ["O", 20, 20]], [[0, 1]]), report)).toBeUndefined();
    // Closer than a tenth of the median bond length (30 here) counts as the same place.
    const crowded = drawn([["C", 0, 0], ["C", 30, 0], ["O", 60, 0], ["C", 32.5, 1]], [[0, 1], [1, 2]]);
    const crowdedReport = {
      atoms: [...report.atoms.slice(0, 1), { index: 1, x: 1, y: 0, element: "C" }, { index: 2, x: 2, y: 0, element: "O" }, { index: 3, x: 3, y: 0, element: "C" }],
      bonds: [{ from: 0, to: 1, order: 1 }, { from: 1, to: 2, order: 1 }]
    };
    expect(redrawReportedStructure(crowded, crowdedReport)).toBeUndefined();
    const spaced = drawn([["C", 0, 0], ["C", 30, 0], ["O", 60, 0], ["C", 30, 30]], [[0, 1], [1, 2]]);
    expect(redrawReportedStructure(spaced, crowdedReport)).toBeDefined();
  });
});

describe("a shorter report that keeps the drawing's own atom numbers", () => {
  it("maps C, H, N reported as C 0 and N 2", () => {
    const drawing = drawn([["C", 0, 0], ["H", 0, -30], ["N", 26, 15]], [[0, 1], [0, 2]]);
    const report = {
      atoms: [{ index: 0, x: 0, y: 0, element: "C" }, { index: 2, x: 0.866, y: 0.5, element: "N" }],
      bonds: [{ from: 0, to: 2, order: 1 }]
    };
    const mapping = mapReportedStructure(drawing, report)!;
    expect([...mapping.handedIndexByReported]).toEqual([[0, 0], [2, 2]]);
    expect(mapping.restoredHydrogens).toEqual([1]);
    const redrawn = redrawReportedStructure(drawing, report)!;
    expect(redrawn.atoms).toEqual([
      { index: 0, x: 0, y: 0, element: "C" }, { index: 2, x: 26, y: 15, element: "N" }, { index: 3, x: 0, y: -30, element: "H" }
    ]);
    expect(redrawn.bonds).toEqual([{ from: 0, to: 2, order: 1 }, { from: 0, to: 3, order: 1 }]);
  });

  // N-methylethylamine drawn Me, N, H (on N), CH2, CH3.
  const amine = drawn([["C", 0, 0], ["N", 26, -15], ["H", 26, -45], ["C", 52, 0], ["C", 78, -15]],
    [[0, 1], [1, 2], [1, 3], [3, 4]]);
  const heavy: Array<[string, number]> = [["C", 0], ["N", 1], ["C", 3], ["C", 4]];

  it("leaves N-methylethylamine's drawn H out with its own numbers", () => {
    const report = {
      atoms: heavy.map(([element, index], at) => ({ index, x: at, y: 0, element })),
      bonds: [{ from: 0, to: 1, order: 1 }, { from: 1, to: 3, order: 1 }, { from: 3, to: 4, order: 1 }]
    };
    const mapping = mapReportedStructure(amine, report)!;
    expect([...mapping.handedIndexByReported]).toEqual([[0, 0], [1, 1], [3, 3], [4, 4]]);
    expect(mapping.restoredHydrogens).toEqual([2]);
    const redrawn = redrawReportedStructure(amine, report)!;
    expect(redrawn.atoms.find(atom => atom.index === 5)).toEqual({ index: 5, x: 26, y: -45, element: "H" });
    expect(redrawn.bonds).toContainEqual({ from: 1, to: 5, order: 1 });
  });

  it("leaves N-methylethylamine's drawn H out renumbered", () => {
    const report = {
      atoms: heavy.map(([element], at) => ({ index: at, x: at, y: 0, element })),
      bonds: [{ from: 0, to: 1, order: 1 }, { from: 1, to: 2, order: 1 }, { from: 2, to: 3, order: 1 }]
    };
    const mapping = mapReportedStructure(amine, report)!;
    expect([...mapping.handedIndexByReported]).toEqual([[0, 0], [1, 1], [2, 3], [3, 4]]);
    expect(mapping.restoredHydrogens).toEqual([2]);
  });
});
