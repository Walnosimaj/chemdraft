import { describe, expect, it } from "vitest";
import { createEmptyDocument, type MoleculeObject } from "@chemdraft/chem-core";
import { nativeChargePlacementPointForAtom } from "@chemdraft/layout-engine";
import {
  placeRadicalDotsForMolecule, possibleRadicalDotOverlapWarnings, RADICAL_MARK_DEFAULT_PLACEMENT_CODE, radicalDotOverlapWarning,
  radicalDotOverlapWarnings, verifyRadicalMarks
} from "./index";

/** A methyl radical carbon bonded to an oxygen, the carbon at (`x`, `y`). */
function methoxyRadical(id: string, x: number, y: number, radical: boolean): MoleculeObject {
  return { id, type: "molecule", x: x - 2, y: y - 2, width: 28, height: 16, rotation: 0, style: {},
    structureFormat: "smiles", structure: "", atoms: [
      { id: `${id}_c`, element: "C", formalCharge: 0, x, y, ...(radical ? { markRadicals: 1 } : {}) },
      { id: `${id}_o`, element: "O", formalCharge: 0, x: x + 24, y: y + 12 }
    ], bonds: [{ id: `${id}_b`, fromAtomId: `${id}_c`, toAtomId: `${id}_o`, order: "single" }],
    superatoms: [], rGroups: [] };
}

describe("radical dot overlap warning", () => {
  it("names the atom", () => {
    expect(radicalDotOverlapWarning("S", 0, 1)).toBe("Radical dot on S1 may overlap nearby text (dot 1 of that atom covers an atom, " +
      "or lies nearer another atom or another atom's label than its own atom); the dot was not moved, the radical is kept and the " +
      "dot stays anchored to that atom.");
  });

  it("warns, keeps the dot and refuses nothing when two molecules share a position on an 18x18 page", () => {
    const empty = createEmptyDocument({ title: "crowded", now: new Date(0) });
    const first = methoxyRadical("first", 6, 6, false);
    const second = methoxyRadical("second", 6, 6, true);
    const document = { ...empty, pages: [{ ...empty.pages[0]!, width: 18, height: 18,
      layout: { ...empty.pages[0]!.layout, widthPx: 18, heightPx: 18 }, objects: [first, second] }] };
    const placed = placeRadicalDotsForMolecule(document, "second");
    const page = placed.document.pages[0]!;
    const dots = page.objects.filter(object => object.type === "electron-mark");
    expect(dots).toHaveLength(1);
    expect(dots[0]).toMatchObject({ x: 0, y: 0, width: 18, height: 18, anchor: { objectId: "second", atomId: "second_c" } });
    verifyRadicalMarks(page.objects.find(object => object.id === "second") as MoleculeObject, page.objects);
    // Two warnings apply: the page holds the dot at its edge, and the dot covers the other molecule's carbon.
    expect(placed.warnings).toEqual([
      "Radical dot 1 of atom 1 (C) is held at the page edge (the atom is at or near the page edge), 4 px from the atom; " +
        "the radical is kept and the dot stays anchored to that atom.",
      radicalDotOverlapWarning("C", 0, 1)
    ]);
    const recorded = page.objects.find(object => object.id === "second") as MoleculeObject;
    expect(recorded.compatibility?.warnings.filter(warning => warning.code === RADICAL_MARK_DEFAULT_PLACEMENT_CODE)
      .map(warning => warning.message)).toEqual(placed.warnings);
  });

  it("checks the other molecules on the page, not only the dot's own", () => {
    // Alone on a large page the dot sits clear of text; a second molecule over that spot draws the warning.
    const empty = createEmptyDocument({ title: "pair", now: new Date(0) });
    const radical = methoxyRadical("radical", 300, 300, true);
    const alone = placeRadicalDotsForMolecule({ ...empty, pages: [{ ...empty.pages[0]!, objects: [radical] }] }, "radical");
    expect(alone.warnings).toEqual([]);
    const dot = alone.document.pages[0]!.objects.find(object => object.type === "electron-mark")!;
    // The default spot: the open slot a charge on the carbon would take.
    const spot = nativeChargePlacementPointForAtom(radical, "radical_c", [radical], Infinity, Infinity)!;
    expect(dot.x).toBeCloseTo(spot.x - 9, 9);
    expect(dot.y).toBeCloseTo(spot.y - 9, 9);
    const neighbour = methoxyRadical("neighbour", dot.x + 9, dot.y + 9, false);
    const crowded = placeRadicalDotsForMolecule({ ...empty, pages: [{ ...empty.pages[0]!, objects: [radical, neighbour] }] }, "radical");
    const moved = crowded.document.pages[0]!.objects.find(object => object.type === "electron-mark")!;
    expect({ x: moved.x, y: moved.y }).toEqual({ x: dot.x, y: dot.y });
    expect(crowded.warnings).toEqual([radicalDotOverlapWarning("C", 0, 1)]);
  });

  it("keeps the dot beside an atom past the page edge when placed unbounded, and warns about nothing", () => {
    const empty = createEmptyDocument({ title: "edge", now: new Date(0) });
    const radical = methoxyRadical("radical", 300, 300, true);
    const inside = placeRadicalDotsForMolecule({ ...empty, pages: [{ ...empty.pages[0]!, objects: [radical] }] }, "radical");
    const insideDot = inside.document.pages[0]!.objects.find(object => object.type === "electron-mark")!;
    // The same molecule moved past the page's right edge keeps its dot at the same spot beside the carbon.
    const shift = empty.pages[0]!.width + 100;
    const past = methoxyRadical("radical", 300 + shift, 300, true);
    const placed = placeRadicalDotsForMolecule({ ...empty, pages: [{ ...empty.pages[0]!, objects: [past] }] }, "radical", { unbounded: true });
    const dot = placed.document.pages[0]!.objects.find(object => object.type === "electron-mark")!;
    expect(dot.x).toBeCloseTo(insideDot.x + shift, 9);
    expect(dot.y).toBeCloseTo(insideDot.y, 9);
    expect(placed.warnings).toEqual([]);
  });

  it("checks placed dots again where they stand now, numbering each atom's dots", () => {
    const empty = createEmptyDocument({ title: "moved", now: new Date(0) });
    const radical = methoxyRadical("radical", 300, 300, true);
    const placed = placeRadicalDotsForMolecule({ ...empty, pages: [{ ...empty.pages[0]!, objects: [radical] }] }, "radical");
    const objects = placed.document.pages[0]!.objects;
    const recorded = objects.find(object => object.id === "radical") as MoleculeObject;
    expect(radicalDotOverlapWarnings(objects, recorded)).toEqual([]);
    const dot = objects.find(object => object.type === "electron-mark")!;
    // Another molecule moved under the dot afterwards: the check on the final page warns.
    const neighbour = methoxyRadical("neighbour", dot.x + 9, dot.y + 9, false);
    expect(radicalDotOverlapWarnings([...objects, neighbour], recorded)).toEqual([radicalDotOverlapWarning("C", 0, 1)]);
    expect(possibleRadicalDotOverlapWarnings(recorded)).toEqual([radicalDotOverlapWarning("C", 0, 1)]);
  });
});
