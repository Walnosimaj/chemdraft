import { describe, expect, it } from "vitest";
import { createEmptyDocument, type ElectronMarkObject, type MoleculeObject } from "@chemdraft/chem-core";
import {
  compareRadicalAtomCounts, drawnRadicalCount, isRadicalDrawingElement, isRadicalRepresentationRefusal, molfileDescribesRadical,
  pastedStructureDepictionFromMolfile, placeRadicalDotsForMolecule, RADICAL_MARK_DEFAULT_PLACEMENT_CODE, radicalAtomCountsFromEngineGraph,
  radicalAtomStatesFromEngineJson, replaceMovedRadicalDots, smilesTextNeedingRadicalReading
} from "./index";

const atom = (atomicNumber: number, radicals: number) => ({ atomicNumber, radicals });

describe("compareRadicalAtomCounts (desktop single SMILES paste only)", () => {
  it("passes matching per-atom radicals", () => {
    expect(() => compareRadicalAtomCounts("C[CH2]", [atom(6, 0), atom(6, 1)], [atom(6, 0), atom(6, 1)])).not.toThrow();
  });

  it("refuses a main-group radical the drawing would drop, naming the atom ([Cl]: RDKit's molblock omits it)", () => {
    let error: unknown;
    try { compareRadicalAtomCounts("[Cl]", [atom(17, 1)], [atom(17, 0)], ["Cl"]); } catch (caught) { error = caught; }
    expect(isRadicalRepresentationRefusal(error)).toBe(true);
    expect((error as Error).message).toBe('SMILES "[Cl]": atom 1 (Cl) carries 1 radical electron, but the drawing would carry 0; ' +
      "ChemDraft refuses rather than change the radical.");
  });

  it("reads every metal as closed-shell on both sides: [Cu], [Gd+3], [Na], [Ga+], [Pb+2] pass drawn without a dot", () => {
    expect(() => compareRadicalAtomCounts("[Na]", [atom(11, 1)], [atom(11, 0)], ["Na"])).not.toThrow();
    expect(() => compareRadicalAtomCounts("[Ga+]", [atom(31, 2)], [atom(31, 0)])).not.toThrow();
    expect(() => compareRadicalAtomCounts("[Pb+2]", [atom(82, 2)], [atom(82, 0)])).not.toThrow();
    expect(() => compareRadicalAtomCounts("[Cu]", [atom(29, 1)], [atom(29, 0)], ["Cu"])).not.toThrow();
    expect(() => compareRadicalAtomCounts("[Gd+3]", [atom(64, 1)], [atom(64, 0)])).not.toThrow();
    expect(() => compareRadicalAtomCounts("[Cu+2].[O-]S(=O)(=O)[O-]", [atom(29, 1), atom(8, 0), atom(16, 0), atom(8, 0), atom(8, 0), atom(8, 0)],
      undefined)).not.toThrow();
  });

  it("names the element from its atomic number when no drawn element is given", () => {
    expect(() => compareRadicalAtomCounts("[O]", [atom(8, 2)], [atom(8, 0)]))
      .toThrow('SMILES "[O]": atom 1 (O) carries 2 radical electrons, but the drawing would carry 0');
  });

  it("refuses a radical input it cannot read back, or cannot match atom by atom", () => {
    expect(() => compareRadicalAtomCounts("[CH3]", [atom(6, 1)], undefined))
      .toThrow('SMILES "[CH3]": atom 1 carries 1 radical electron, but RDKit could not read the drawn structure back to verify it.');
    expect(() => compareRadicalAtomCounts("[CH3]", [atom(6, 1)], [atom(6, 1), atom(1, 0)])).toThrow("cannot be matched one to one");
    expect(() => compareRadicalAtomCounts("CC", [atom(6, 0), atom(6, 0)], undefined)).not.toThrow();
  });

  it("refuses a radical the drawing would add", () => {
    expect(() => compareRadicalAtomCounts("CC", [atom(6, 0), atom(6, 0)], [atom(6, 0), atom(6, 0), atom(6, 1)]))
      .toThrow('SMILES "CC" carries no radical, but the drawing would carry 1 radical electron on its atom 3 (C)');
  });
});

describe("the drawn-radical element ruling (dots only on H, B, C, N, O, F, Si, P, S, Cl, As, Se, Br, Te, I and noble gases)", () => {
  // H B C N O F Si P S Cl As Se Br Te I, then He Ne Ar Kr Xe Rn Og.
  const drawing = [1, 5, 6, 7, 8, 9, 14, 15, 16, 17, 33, 34, 35, 52, 53, 2, 10, 18, 36, 54, 86, 118];

  it("draws radicals on exactly those elements and on no other element up to Og", () => {
    for (let z = 1; z <= 118; z += 1) {
      expect(isRadicalDrawingElement(z), String(z)).toBe(drawing.includes(z));
      expect(drawnRadicalCount(z, 1), String(z)).toBe(drawing.includes(z) ? 1 : 0);
    }
    // s-block, p-block metals (Al, Ga, Ge, In, Sn, Sb, Tl, Pb, Bi, Po), d-block and f-block: never drawn.
    for (const z of [3, 11, 12, 13, 19, 20, 31, 32, 49, 50, 51, 81, 82, 83, 84, 21, 26, 29, 64, 92]) expect(drawnRadicalCount(z, 2), String(z)).toBe(0);
    expect(drawnRadicalCount(17, 1)).toBe(1);
    expect(drawnRadicalCount(8, 2)).toBe(2);
    expect(drawnRadicalCount(0, 1)).toBe(0);
  });

  const graph = { defaults: { atom: { z: 6, nRad: 0 } }, molecules: [{ atoms: [{ z: 29, nRad: 1 }, { nRad: 1 }, { z: 64, nRad: 1 }, { z: 82, nRad: 2 }] }] };

  it("applies to desktop single paste's reading of RDKit's graph: [Cu+2] and [Pb+2] have no radical, [CH3] keeps its own", () => {
    expect(radicalAtomCountsFromEngineGraph(graph)).toEqual([atom(29, 0), atom(6, 1), atom(64, 0), atom(82, 0)]);
  });

  it("leaves release's readers unchanged: radicalAtomStatesFromEngineJson keeps every radical RDKit reads", () => {
    expect(radicalAtomStatesFromEngineJson(JSON.stringify(graph))).toEqual([{ radicals: 1 }, { radicals: 1 }, { radicals: 1 }, { radicals: 2 }]);
  });

  it("ignores a metal's stated radical only when closedShellMetals is passed (molfile readers)", () => {
    // Cl[Sn]Cl as RDKit writes it: `M  RAD` on the tin.
    const molfile = ["", "  RDKit          2D", "", "  3  2  0  0  0  0  0  0  0  0999 V2000",
      "    0.0000    0.0000    0.0000 Cl  0  0  0  0  0  0  0  0  0  0  0  0",
      "    1.5000    0.0000    0.0000 Sn  0  0  0  0  0  0  0  0  0  0  0  0",
      "    3.0000    0.0000    0.0000 Cl  0  0  0  0  0  0  0  0  0  0  0  0",
      "  1  2  1  0", "  2  3  1  0", "M  RAD  1   2   3", "M  END", ""].join("\n");
    expect(molfileDescribesRadical(molfile)).toBe(true);
    expect(molfileDescribesRadical(molfile, { closedShellMetals: true })).toBe(false);
    expect(pastedStructureDepictionFromMolfile(molfile, { radicals: true }).atoms[1]!.markRadicals).toBe(2);
    expect(pastedStructureDepictionFromMolfile(molfile, { radicals: true, closedShellMetals: true }).atoms[1]!.markRadicals).toBeUndefined();
  });
});

describe("smilesTextNeedingRadicalReading (what only RDKit's reading can check)", () => {
  it.each([
    ["CC1(C)CCCC(C)(C)N1[O]", 'atom 11 (O), the bracket "[O]" at character 19'],
    ["[CH3]", 'atom 1 (C), the bracket "[CH3]" at character 1'],
    ["[Cl]", 'atom 1 (Cl), the bracket "[Cl]" at character 1'],
    ["[Na+].C[O-]", 'atom 3 (O), the bracket "[O-]" at character 8'],
    ["[Cu+2].[O-]S(=O)(=O)[O-]", 'atom 2 (O), the bracket "[O-]" at character 8'],
    ["c1cc[se]c1", 'atom 4 (Se), the bracket "[se]" at character 5'],
    ["C |^1:0|", 'the CXSMILES "|" at character 3 ("|^1:0|")']
  ])("names what %s needs read", (smiles, feature) => {
    expect(smilesTextNeedingRadicalReading(smiles)).toBe(feature);
  });

  it.each(["CCO", "c1ccccc1Cl", "[Cu+2]", "[Fe+3].[Cu]", "Cl[Pt]Cl", "[Gd+3]", "ClC[Na]", "[Pb+2]", "Cl[Sn]Cl", "[Bi+3]", "[Ga+]", "[Ge]"])("needs nothing read for %s", smiles => {
    expect(smilesTextNeedingRadicalReading(smiles)).toBeUndefined();
  });
});

describe("replaceMovedRadicalDots (desktop single SMILES paste: a repeat paste moves its molecule after the dots were placed)", () => {
  const methyl = (id: string, x: number, y: number): MoleculeObject => ({ id, type: "molecule", x: x - 2, y: y - 2, width: 4, height: 4,
    rotation: 0, style: {}, structureFormat: "smiles", structure: "", superatoms: [], rGroups: [],
    atoms: [{ id: `${id}_c`, element: "C", formalCharge: 0, x, y, markRadicals: 1 }], bonds: [] });
  const dots = (document: ReturnType<typeof createEmptyDocument>, moleculeId: string) => document.pages[0]!.objects.filter(
    (object): object is ElectronMarkObject => object.type === "electron-mark" && object.anchor.objectId === moleculeId);
  const shift = (document: ReturnType<typeof createEmptyDocument>, ids: readonly string[], dx: number) => ({ ...document,
    pages: document.pages.map(page => ({ ...page, objects: page.objects.map(object => !ids.includes(object.id) ? object
      : object.type === "molecule" ? { ...object, x: object.x + dx, atoms: object.atoms.map(atom => ({ ...atom, x: atom.x + dx })) }
        : { ...object, x: (object as ElectronMarkObject).x + dx }) })) });

  it("re-places a dot placed over the previous paste beside its atom at the final spot, without a false warning", () => {
    const empty = createEmptyDocument({ title: "repeat", now: new Date(0) });
    const first = placeRadicalDotsForMolecule({ ...empty, pages: [{ ...empty.pages[0]!, objects: [methyl("first", 300, 300)] }] }, "first", { besideLabels: true }).document;
    const [firstDot] = dots(first, "first");
    // The second paste lands exactly over the first, so its dot dodges the first dot and may warn.
    const before = placeRadicalDotsForMolecule({ ...first, pages: [{ ...first.pages[0]!,
      objects: [...first.pages[0]!.objects, methyl("second", 300, 300)] }] }, "second", { besideLabels: true }).document;
    const inserted = ["second", ...dots(before, "second").map(dot => dot.id)];
    const after = replaceMovedRadicalDots(before, shift(before, inserted, 60), inserted);
    const [secondDot, ...rest] = dots(after, "second");
    expect(rest).toEqual([]);
    expect(secondDot!.x - 60).toBeCloseTo(firstDot!.x, 9);
    expect(secondDot!.y).toBeCloseTo(firstDot!.y, 9);
    const second = after.pages[0]!.objects.find(object => object.id === "second") as MoleculeObject;
    expect(second.compatibility?.warnings.filter(warning => warning.code === RADICAL_MARK_DEFAULT_PLACEMENT_CODE) ?? []).toEqual([]);
    expect(second.atoms[0]!.markRadicals).toBe(1);
  });

  it("keeps a dot that was not where automatic placement put it (a user's), moved with its molecule", () => {
    const empty = createEmptyDocument({ title: "kept", now: new Date(0) });
    const placed = placeRadicalDotsForMolecule({ ...empty, pages: [{ ...empty.pages[0]!, objects: [methyl("m", 300, 300)] }] }, "m", { besideLabels: true }).document;
    const [dot] = dots(placed, "m");
    const nudged = { ...placed, pages: [{ ...placed.pages[0]!, objects: placed.pages[0]!.objects.map(object =>
      object.id === dot!.id ? { ...dot!, x: dot!.x + 3 } : object) }] };
    const inserted = ["m", dot!.id];
    const moved = shift(nudged, inserted, 60);
    expect(replaceMovedRadicalDots(nudged, moved, inserted)).toBe(moved);
  });
});
