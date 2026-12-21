// Opening a document draws a missing charge mark for the sign it is (`resolveElectronMarkOwners`, drawMissing):
// the charge it draws is passed to placement (`nativeChargePlacementPointForAtom`'s `sign`), so a 2+ is placed for
// a 2+'s size, and the mark is stored through the app's one page clamp (`electronMarkFrameOnPage`).
import { describe, expect, it } from "vitest";
import { createEmptyDocument, type DocumentPage, type ElectronMarkObject, type MoleculeAtom, type MoleculeObject } from "@chemdraft/chem-core";
import { electronMarkAssociationRadiusPx, electronMarkFrameOnPage, nativeChargePlacementPointForAtom } from "@chemdraft/layout-engine";
import { committedElectronMarkAssignments } from "./electronMarks";
import { resolveElectronMarkOwners } from "./electronMarkResolution";

function pageWith(atoms: MoleculeAtom[], bonds: MoleculeObject["bonds"]): { page: DocumentPage; molecule: MoleculeObject } {
  const xs = atoms.map(atom => atom.x), ys = atoms.map(atom => atom.y);
  const molecule: MoleculeObject = { id: "molecule", type: "molecule", x: Math.min(...xs), y: Math.min(...ys),
    width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys), rotation: 0, style: {},
    structureFormat: "smiles", structure: "", atoms, bonds, superatoms: [], rGroups: [] };
  return { page: { ...createEmptyDocument({ title: "sign" }).pages[0]!, objects: [molecule] }, molecule };
}

describe("a missing charge mark is drawn for the charge it shows", () => {
  it.each([1, 2, -3])("charge %i on the first of two carbons at (0, 0) and (0, 22)", charge => {
    const { page, molecule } = pageWith([
      { id: "a", element: "C", formalCharge: charge, markCharge: charge, x: 0, y: 0 },
      { id: "b", element: "C", formalCharge: 0, x: 0, y: 22 }
    ], [{ id: "ab", fromAtomId: "a", toAtomId: "b", order: "single" }]);
    const result = resolveElectronMarkOwners(page);
    const marks = result.page.objects.filter((object): object is ElectronMarkObject => object.type === "electron-mark");
    expect(marks).toHaveLength(1);
    const mark = marks[0]!;
    expect(mark.charge).toBe(charge);
    // Placed for this sign, and stored through the one page clamp.
    const point = nativeChargePlacementPointForAtom(molecule, "a", page.objects, page.width, page.height, undefined, { charge })!;
    const stored = electronMarkFrameOnPage(point, page.width, page.height);
    expect({ x: mark.x, y: mark.y }).toEqual({ x: stored.x, y: stored.y });
    // Within the association radius of its own carbon, and owned by it.
    const centre = { x: mark.x + mark.width / 2, y: mark.y + mark.height / 2 };
    expect(Math.hypot(centre.x, centre.y)).toBeLessThanOrEqual(electronMarkAssociationRadiusPx(molecule));
    expect(committedElectronMarkAssignments(result.page).anchorByMarkId.get(mark.id)).toEqual({ objectId: "molecule", atomId: "a" });
  });

  it("a 2+ between an O and an N is placed for a 2+'s ink, not at the spot a +1 takes", () => {
    // A carbon at (300, 300) bonded to a carbon below it and to an O and an N above it: a +1 fits in the gap
    // between the O and the N, at (300, 286); a 2+ is wider there and goes below, between the bonds.
    const { page, molecule } = pageWith([
      { id: "a", element: "C", formalCharge: 2, markCharge: 2, x: 300, y: 300 },
      { id: "b", element: "C", formalCharge: 0, x: 300, y: 322 },
      { id: "c", element: "O", formalCharge: 0, x: 319, y: 289 },
      { id: "d", element: "N", formalCharge: 0, x: 281, y: 289 }
    ], [
      { id: "ab", fromAtomId: "a", toAtomId: "b", order: "single" },
      { id: "ac", fromAtomId: "a", toAtomId: "c", order: "single" },
      { id: "ad", fromAtomId: "a", toAtomId: "d", order: "single" }
    ]);
    const asPlusOne = nativeChargePlacementPointForAtom(molecule, "a", page.objects, page.width, page.height)!;
    const asTwoPlus = nativeChargePlacementPointForAtom(molecule, "a", page.objects, page.width, page.height, undefined, { charge: 2 })!;
    expect(asTwoPlus).not.toEqual(asPlusOne);
    const mark = resolveElectronMarkOwners(page).page.objects.find((object): object is ElectronMarkObject => object.type === "electron-mark")!;
    const centre = { x: mark.x + mark.width / 2, y: mark.y + mark.height / 2 };
    expect(centre).toEqual(electronMarkFrameOnPage(asTwoPlus, page.width, page.height).center);
    expect(committedElectronMarkAssignments(resolveElectronMarkOwners(page).page).anchorByMarkId.get(mark.id))
      .toEqual({ objectId: "molecule", atomId: "a" });
  });
});
