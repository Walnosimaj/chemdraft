// Opening a document draws a missing charge mark for the sign it is (`resolveElectronMarkOwners`, drawMissing):
// the charge it draws is passed to placement (`nativeChargePlacementPointForAtom`'s `sign`), so a 2+ is placed for
// a 2+'s size, and the mark is stored through the app's one page clamp (`electronMarkFrameOnPage`). The stored
// chemistry already counts that charge (`alreadyCounted`): the label is judged as the atom draws it now, never with
// the charge added a second time (J3 round 10: an N- was judged as N2-, and its restored minus met the HN label).
// Each spot is compared with a point fixed here, never with the call under test.
import { describe, expect, it } from "vitest";
import { createEmptyDocument, type DocumentPage, type ElectronMarkObject, type MoleculeAtom, type MoleculeObject } from "@chemdraft/chem-core";
import { electronMarkAssociationRadiusPx, electronMarkInkRadius, type LayoutPoint } from "@chemdraft/layout-engine";
import { signLabelGlyphInkGap, signLabelInkClearancePx } from "../../layout-engine/src/chargeSignLabelGlyphInk.fixture";
import { committedElectronMarkAssignments } from "./electronMarks";
import { resolveElectronMarkOwners } from "./electronMarkResolution";

function pageWith(atoms: MoleculeAtom[], bonds: MoleculeObject["bonds"]): { page: DocumentPage; molecule: MoleculeObject } {
  const xs = atoms.map(atom => atom.x), ys = atoms.map(atom => atom.y);
  const molecule: MoleculeObject = { id: "molecule", type: "molecule", x: Math.min(...xs), y: Math.min(...ys),
    width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys), rotation: 0, style: {},
    structureFormat: "smiles", structure: "", atoms, bonds, superatoms: [], rGroups: [] };
  return { page: { ...createEmptyDocument({ title: "sign" }).pages[0]!, objects: [molecule] }, molecule };
}

const centreOf = (mark: ElectronMarkObject): LayoutPoint => ({ x: mark.x + mark.width / 2, y: mark.y + mark.height / 2 });

/** The one mark `resolveElectronMarkOwners` draws, and the page it is drawn on. */
function restored(page: DocumentPage) {
  const result = resolveElectronMarkOwners(page);
  const marks = result.page.objects.filter((object): object is ElectronMarkObject => object.type === "electron-mark");
  expect(marks).toHaveLength(1);
  return { mark: marks[0]!, page: result.page };
}

/** The mark is where it is expected, stored by the 18 px frame clamped on the page, owned by `atomId` within the radius, its ink clear of every label. */
function expectRestoredAt(page: DocumentPage, molecule: MoleculeObject, atomId: string, expected: LayoutPoint) {
  const { mark, page: after } = restored(page);
  const centre = centreOf(mark);
  expect(centre.x).toBeCloseTo(expected.x, 9);
  expect(centre.y).toBeCloseTo(expected.y, 9);
  expect(mark.x).toBeGreaterThanOrEqual(0);
  expect(mark.y).toBeGreaterThanOrEqual(0);
  const atom = molecule.atoms.find(candidate => candidate.id === atomId)!;
  expect(Math.hypot(centre.x - atom.x, centre.y - atom.y)).toBeLessThanOrEqual(electronMarkAssociationRadiusPx(molecule));
  expect(committedElectronMarkAssignments(after).anchorByMarkId.get(mark.id)).toEqual({ objectId: "molecule", atomId });
  // The molecule as stored is the molecule as drawn: it already counts the charge.
  expect(signLabelGlyphInkGap([molecule], centre, electronMarkInkRadius(mark))).toBeGreaterThanOrEqual(signLabelInkClearancePx);
  return mark;
}

describe("a missing charge mark is drawn for the charge it shows", () => {
  it.each([
    // A +1 sits where the charge tool puts a +1 on the neutral carbon, on the 45° diagonal.
    [1, { x: 16.970562748477143, y: 16.97056274847714 }],
    // A 2+ or a 3- is drawn larger, and goes level with the carbon, its frame against the top of the page.
    [2, { x: 19.052558883257653, y: 9 }],
    [-3, { x: 19.052558883257653, y: 9 }]
  ])("charge %i on the first of two carbons at (0, 0) and (0, 22)", (charge, expected) => {
    const { page, molecule } = pageWith([
      { id: "a", element: "C", formalCharge: charge, markCharge: charge, x: 0, y: 0 },
      { id: "b", element: "C", formalCharge: 0, x: 0, y: 22 }
    ], [{ id: "ab", fromAtomId: "a", toAtomId: "b", order: "single" }]);
    const mark = expectRestoredAt(page, molecule, "a", expected);
    expect(mark.charge).toBe(charge);
  });

  it("a 2+ between an O and an N is placed for a 2+'s ink, below, between the bonds", () => {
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
    expectRestoredAt(page, molecule, "a", { x: 314.7224318643355, y: 308.5 });
  });

  it("an N- bonded to one carbon: the minus is placed for the HN the atom draws, clear of it, as at 08dede40", () => {
    // N- at (300, 300), its carbon at (305.694, 278.750): the N draws "HN". Judged as N2- (the stored -1 counted
    // twice) the restored minus went to (278.75, 305.69) and met the HN by 0.33 px; it goes to the spot round 8
    // gave it, 11.43 px clear of the label.
    const { page, molecule } = pageWith([
      { id: "n", element: "N", formalCharge: -1, markCharge: -1, x: 300, y: 300 },
      { id: "c", element: "C", formalCharge: 0, x: 305.694, y: 278.75 }
    ], [{ id: "nc", fromAtomId: "n", toAtomId: "c", order: "single" }]);
    const mark = expectRestoredAt(page, molecule, "n", { x: 293.7882618348949, y: 323.18219810475654 });
    expect(mark.charge).toBe(-1);
    expect(signLabelGlyphInkGap([molecule], centreOf(mark), electronMarkInkRadius(mark))).toBeGreaterThan(11);
  });
});
