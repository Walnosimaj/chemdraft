// J3 round 9, the app round: where the charge tool, the commit clearing and the carried-mark transforms put
// a mark, and that its owner never changes silently. Every route keeps the owner or refuses; no route stores
// a charge or radical beyond the association radius (`electronMarkAssociationRadiusPx`), where commit
// normalization would leave it floating and its atom neutral (AGENTS.md section 7).
import { beforeAll, describe, expect, it } from "vitest";
import { applyPatch, type ChemDraftDocument, type ElectronMarkObject, type MoleculeAtom, type MoleculeBond,
  type MoleculeObject } from "@chemdraft/chem-core";
import { committedElectronMarkAssignments } from "@chemdraft/document-workflow-core";
import {
  electronMarkAssociationRadiusPx, electronMarkFrameOnPage, electronMarkInkRadius, nativeChargePlacementPointForAtom,
  planMoleculeAtomLabels, transformPointForObject
} from "@chemdraft/layout-engine";
import { depictSmiles2D, ensureOclResources } from "@chemdraft/ocl-adapter";
import { signLabelGlyphInkGap, signLabelInkClearancePx } from "../../../packages/layout-engine/src/chargeSignLabelGlyphInk.fixture";
import { structureEditChemistry } from "./commitChemistryGuard";
import {
  applyChargeToolAtNativeAtom, carryElectronMarksWithMovedAtoms, clearElectronMarksOfNewBonds, clearElectronMarksOfNewBondsForCommit,
  commitNativeAtomLabelTarget, createPhase4Document, flipSelectedDocumentObjects, insertNativeMolfileMolecule,
  nativeSingleBondHotkeyAtAtomTarget, normalizeCommittedDocument, rotateDocumentObjectsAroundPoint, rotateSelectedDocumentObjects90,
  selectDocumentObjects, type NativeElectronMarkSpec
} from "./documentWorkflow";

type Point = { x: number; y: number };

beforeAll(async () => {
  await ensureOclResources();
});

const policy = structureEditChemistry("draw this bond");
/** What `prepareDocumentCommit` records for a structure edit started from `before`. */
const prepare = (before: ChemDraftDocument, raw: ChemDraftDocument) =>
  normalizeCommittedDocument(clearElectronMarksOfNewBondsForCommit(before, carryElectronMarksWithMovedAtoms(before, raw, policy), policy));

const moleculeOf = (document: ChemDraftDocument) =>
  document.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule")!;
const marksOf = (document: ChemDraftDocument) =>
  document.pages[0].objects.filter((object): object is ElectronMarkObject => object.type === "electron-mark");
const center = (mark: ElectronMarkObject) => ({ x: mark.x + mark.width / 2, y: mark.y + mark.height / 2 });
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const atomTarget = (molecule: MoleculeObject, atomId: string) => ({ kind: "atom" as const, objectId: molecule.id, atomId, distanceToPointer: 0 });
const atomPoint = (molecule: MoleculeObject, atomId: string) => transformPointForObject(molecule, molecule.atoms.find(atom => atom.id === atomId)!);
/** Even-odd test of `point` against a closed polygon. */
function pointInPolygon(point: Point, polygon: readonly Point[]): boolean {
  let inside = false;
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index++) {
    const a = polygon[index]!, b = polygon[previous]!;
    if ((a.y > point.y) !== (b.y > point.y) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
const ownerOf = (document: ChemDraftDocument, markId: string) => committedElectronMarkAssignments(document.pages[0]).anchorByMarkId.get(markId);

function molecule(atoms: MoleculeAtom[], bonds: MoleculeBond[]): MoleculeObject {
  const xs = atoms.map(atom => atom.x), ys = atoms.map(atom => atom.y);
  return { id: "molecule", type: "molecule", x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs),
    height: Math.max(...ys) - Math.min(...ys), rotation: 0, style: {}, structureFormat: "smiles", structure: "",
    atoms, bonds, superatoms: [], rGroups: [] };
}
const carbon = (id: string, point: Point): MoleculeAtom => ({ id, element: "C", formalCharge: 0, x: point.x, y: point.y });
const single = (id: string, from: string, to: string): MoleculeBond => ({ id, fromAtomId: from, toAtomId: to, order: "single" });

function withMolecule(object: MoleculeObject, page?: { width: number; height: number }): ChemDraftDocument {
  const empty = createPhase4Document();
  const sized = page ? { ...empty, pages: empty.pages.map(candidate => ({ ...candidate, ...page,
    layout: { ...candidate.layout, widthPx: page.width, heightPx: page.height } })) } : empty;
  return applyPatch(sized, { op: "addObject", pageId: sized.pages[0].id, object });
}

/** A pasted structure, committed as the app commits it. */
const paste = (smiles: string) =>
  normalizeCommittedDocument(insertNativeMolfileMolecule(createPhase4Document(), { x: 300, y: 300 }, depictSmiles2D(smiles).molfile, "molfile-v2000"));
const selectAll = (document: ChemDraftDocument) =>
  selectDocumentObjects(document, document.pages[0].id, [moleculeOf(document).id, ...marksOf(document).map(mark => mark.id)]);

describe("the charge tool places the sign it applies", () => {
  it("carbons at (0, 0) and (0, 22): a radical 2+ on the first sits nearer its own atom than a spot chosen for a +1", () => {
    const document = withMolecule(molecule([carbon("a", { x: 0, y: 0 }), carbon("b", { x: 0, y: 22 })], [single("ab", "a", "b")]));
    const drawn = moleculeOf(document);
    // The spec type names the ±1 tool values; the placement and the stored mark take any drawable charge.
    const spec = { kind: "charge", charge: 2, radical: true } as unknown as NativeElectronMarkSpec;
    const placed = normalizeCommittedDocument(applyChargeToolAtNativeAtom(document, spec, atomTarget(drawn, "a")));
    const [mark] = marksOf(placed);
    expect(mark, "the tool placed the sign").toBeDefined();
    const own = { x: 0, y: 0 }, neighbour = { x: 0, y: 22 };
    const signed = center(mark!);
    // The spot chosen with no sign passed (a +1's size): the review found it at (16.97, 16.97), 6.30 px nearer the
    // neighbour than needed.
    const unsigned = electronMarkFrameOnPage(nativeChargePlacementPointForAtom(drawn, "a", document.pages[0].objects,
      document.pages[0].width, document.pages[0].height)!, document.pages[0].width, document.pages[0].height).center;
    const lead = (point: Point) => distance(point, neighbour) - distance(point, own);
    expect(lead(signed)).toBeGreaterThan(lead(unsigned));
    expect(distance(signed, own)).toBeLessThan(distance(unsigned, own));
    expect(signed.x).toBeCloseTo(19.05, 1);
    expect(signed.y).toBeCloseTo(9, 1);
    // Owned by its own carbon, which carries the charge and the radical.
    expect(ownerOf(placed, mark!.id)).toEqual({ objectId: drawn.id, atomId: "a" });
    const charged = moleculeOf(placed).atoms.find(atom => atom.id === "a")!;
    expect(charged.formalCharge).toBe(2);
    expect(charged.markRadicals).toBe(1);
  });
});

describe("one page clamp: the charge tool stores the spot placement judged", () => {
  // 18014398509482004 px: past 2^54, page coordinates are whole multiples of 4 px, so a frame corner and the
  // centre read back from it round differently from the centre itself.
  const width = 18014398509482004;
  it.each([
    ["+1", { kind: "charge", charge: 1 }],
    ["radical 2+", { kind: "charge", charge: 2, radical: true }]
  ] as const)("a carbon at (page width, 300), %s: the mark is stored within the association radius, or the tool refuses", (_name, spec) => {
    for (const bonded of [false, true]) {
      const atoms = [carbon("a", { x: width, y: 300 }), ...(bonded ? [carbon("b", { x: width - 22, y: 300 })] : [])];
      const document = withMolecule(molecule(atoms, bonded ? [single("ab", "a", "b")] : []), { width, height: 612 });
      const drawn = moleculeOf(document);
      const placed = normalizeCommittedDocument(applyChargeToolAtNativeAtom(document, spec as NativeElectronMarkSpec, atomTarget(drawn, "a")));
      const marks = marksOf(placed);
      const context = `${bonded ? "bonded" : "isolated"} carbon`;
      if (!marks.length) {
        // Refused: nothing changed.
        expect(moleculeOf(placed).atoms.find(atom => atom.id === "a")!.formalCharge, context).toBe(0);
        continue;
      }
      const mark = marks[0]!;
      expect(distance(center(mark), atomPoint(drawn, "a")), context).toBeLessThanOrEqual(electronMarkAssociationRadiusPx(drawn));
      expect(ownerOf(placed, mark.id), context).toEqual({ objectId: drawn.id, atomId: "a" });
      expect(moleculeOf(placed).atoms.find(atom => atom.id === "a")!.formalCharge, context).toBe(spec.charge);
      if (bonded) expect(moleculeOf(placed).atoms.find(atom => atom.id === "b")!.formalCharge, context).toBe(0);
    }
  });
});

describe("a ring closed around a mark: the sign leaves the ring, owned by the same atom", () => {
  // Six carbons on a hexagon arc about (300, 300), a0 at the top, bonded a0-a1 ... a4-a5; a5-a0 closes the ring.
  const ringCentre = { x: 300, y: 300 };
  const arc = Array.from({ length: 6 }, (_, index) => carbon(`a${index}`, {
    x: ringCentre.x + 22 * Math.cos(-Math.PI / 2 + index * Math.PI / 3), y: ringCentre.y + 22 * Math.sin(-Math.PI / 2 + index * Math.PI / 3)
  }));
  const chain = molecule(arc, arc.slice(1).map((atom, index) => single(`b${index}`, arc[index]!.id, atom.id)));
  const ring = arc.map(atom => ({ x: atom.x, y: atom.y }));

  /** The chain with a + on `atomId` (by the charge tool), then moved 12 px from its atom towards where the ring will close. */
  function charged(atomId: string) {
    const document = withMolecule(chain);
    const placed = normalizeCommittedDocument(applyChargeToolAtNativeAtom(document, 1, atomTarget(moleculeOf(document), atomId)));
    const mark = marksOf(placed)[0]!;
    const atom = atomPoint(moleculeOf(placed), atomId);
    const length = distance(atom, ringCentre);
    const inside = { x: atom.x + (ringCentre.x - atom.x) * 12 / length, y: atom.y + (ringCentre.y - atom.y) * 12 / length };
    const moved = normalizeCommittedDocument(applyPatch(placed, { op: "updateObject", objectId: mark.id,
      changes: { x: inside.x - mark.width / 2, y: inside.y - mark.height / 2 } }));
    expect(pointInPolygon(center(marksOf(moved)[0]!), ring), "the sign sits where the ring will close").toBe(true);
    expect(ownerOf(moved, mark.id)).toEqual({ objectId: chain.id, atomId });
    return { document: moved, markId: mark.id };
  }

  function expectOutsideOwned(document: ChemDraftDocument, markId: string, atomId: string, context: string) {
    const mark = marksOf(document).find(candidate => candidate.id === markId)!;
    expect(pointInPolygon(center(mark), ring), `${context}: inside the new ring`).toBe(false);
    expect(ownerOf(document, markId), `${context}: owner`).toEqual({ objectId: chain.id, atomId });
    expect(distance(center(mark), atomPoint(moleculeOf(document), atomId)), `${context}: within the association radius`)
      .toBeLessThanOrEqual(electronMarkAssociationRadiusPx(moleculeOf(document)));
    expect(moleculeOf(document).atoms.find(atom => atom.id === atomId)!.formalCharge, `${context}: charge`).toBe(1);
  }

  it("+ on one chain end, the ring closed by the bond hotkey at the other end: the charged end leaves the ring", () => {
    const { document, markId } = charged("a0");
    const molecule = moleculeOf(document);
    const a0 = atomPoint(molecule, "a0"), a5 = atomPoint(molecule, "a5");
    const length = distance(a0, a5);
    const result = nativeSingleBondHotkeyAtAtomTarget(document, atomTarget(molecule, "a5"), {
      newAtomPoint: a0, targetAtomId: "a0", direction: { x: (a0.x - a5.x) / length, y: (a0.y - a5.y) / length }
    });
    expect(result.refusal).toBeUndefined();
    expect(moleculeOf(result.document).bonds).toHaveLength(6);
    expectOutsideOwned(normalizeCommittedDocument(result.document), markId, "a0", "hotkey");
    expectOutsideOwned(prepare(document, result.document), markId, "a0", "hotkey, committed");
  });

  it("an atom elsewhere on the ring (no new bond of its own): the commit clearing moves its sign out too", () => {
    const { document, markId } = charged("a2");
    const molecule = moleculeOf(document);
    // The bond a5-a0, drawn and committed as a structure edit: a2 gains no bond.
    const closed = applyPatch(document, { op: "updateObject", objectId: molecule.id,
      changes: { bonds: [...molecule.bonds, single("b5", "a5", "a0")] } });
    const cleared = clearElectronMarksOfNewBonds(document, closed);
    expect(cleared).not.toBe(closed);
    expectOutsideOwned(normalizeCommittedDocument(cleared), markId, "a2", "commit clearing");
    expectOutsideOwned(prepare(document, closed), markId, "a2", "prepared commit");
  });
});

describe("carried marks stay owned and clear of the labels", () => {
  /** The mark's ink against the labels its molecule is committed with, by glyph ink. */
  const labelGap = (document: ChemDraftDocument, mark: ElectronMarkObject) =>
    signLabelGlyphInkGap([moleculeOf(document)], center(mark), electronMarkInkRadius(mark));

  it("Rotate 90, 180 and 270 of a wedged NH3+ group: the + keeps its N and keeps off the NH3 label", () => {
    const pasted = paste("C[C@@H](N)C(=O)O");
    const drawn = moleculeOf(pasted);
    const nitrogen = drawn.atoms.find(atom => atom.element === "N")!;
    expect(drawn.bonds.some(bond => (bond.fromAtomId === nitrogen.id || bond.toAtomId === nitrogen.id) && bond.display?.bondStyle === "wedge"),
      "the C-N bond is wedged").toBe(true);
    const document = normalizeCommittedDocument(applyChargeToolAtNativeAtom(pasted, 1, atomTarget(drawn, nitrogen.id)));
    const mark = marksOf(document)[0]!;
    const drawnDistance = distance(center(mark), atomPoint(moleculeOf(document), nitrogen.id));
    expect(labelGap(document, mark)).toBeGreaterThanOrEqual(signLabelInkClearancePx);
    let stepped = document;
    for (const degrees of [90, 180, 270]) {
      stepped = normalizeCommittedDocument(rotateSelectedDocumentObjects90(selectAll(stepped)));
      const direct = normalizeCommittedDocument(rotateDocumentObjectsAroundPoint(selectAll(document),
        [moleculeOf(document).id, mark.id], { x: 300, y: 300 }, degrees));
      for (const [how, rotated] of [["Rotate 90 commands", stepped], ["one turn", direct]] as const) {
        const context = `${degrees}° by ${how}`;
        const carried = marksOf(rotated).find(candidate => candidate.id === mark.id)!;
        expect(ownerOf(rotated, mark.id), context).toEqual({ objectId: drawn.id, atomId: nitrogen.id });
        expect(moleculeOf(rotated).atoms.find(atom => atom.id === nitrogen.id)!.formalCharge, context).toBe(1);
        expect(distance(center(carried), atomPoint(moleculeOf(rotated), nitrogen.id)), context).toBeCloseTo(drawnDistance, 6);
        expect(labelGap(rotated, carried), `${context}: ink on the NH3 label`).toBeGreaterThanOrEqual(signLabelInkClearancePx);
      }
    }
  });

  it("an O carrying a lone pair relabelled OMe: the pair keeps its O and its ink keeps off the OMe label", () => {
    const pasted = paste("CCO");
    const drawn = moleculeOf(pasted);
    const oxygen = drawn.atoms.find(atom => atom.element === "O")!;
    const target = atomTarget(drawn, oxygen.id);
    let checked = 0;
    for (let step = 0; step < 12; step++) {
      const document = normalizeCommittedDocument(applyChargeToolAtNativeAtom(pasted, { kind: "lone-pair" }, target, step * Math.PI / 6));
      const pair = marksOf(document)[0];
      if (!pair || labelGap(document, pair) < signLabelInkClearancePx) continue;
      const pairDistance = distance(center(pair), atomPoint(moleculeOf(document), oxygen.id));
      const relabelled = normalizeCommittedDocument(commitNativeAtomLabelTarget(document, target, "OMe", { literal: true }).document);
      const context = `lone pair at ${step * 30}°`;
      expect(planMoleculeAtomLabels(moleculeOf(relabelled)).map(plan => plan.atom.id), context).toContain(oxygen.id);
      const carried = marksOf(relabelled).find(candidate => candidate.id === pair.id)!;
      expect(ownerOf(relabelled, pair.id), context).toEqual({ objectId: drawn.id, atomId: oxygen.id });
      expect(distance(center(carried), atomPoint(moleculeOf(relabelled), oxygen.id)), context).toBeCloseTo(pairDistance, 6);
      expect(labelGap(relabelled, carried), `${context}: ink on the OMe label`).toBeGreaterThanOrEqual(signLabelInkClearancePx);
      checked += 1;
    }
    expect(checked).toBeGreaterThanOrEqual(10);
  });

  it("Flip horizontal and Rotate 90 of pasted choline: the + its N draws stays the N's own, and no mark appears", () => {
    const pasted = paste("C[N+](C)(C)CCO");
    const nitrogen = moleculeOf(pasted).atoms.find(atom => atom.element === "N")!;
    expect(nitrogen.formalCharge).toBe(1);
    expect(marksOf(pasted)).toEqual([]);
    const labelOf = (document: ChemDraftDocument) =>
      planMoleculeAtomLabels(moleculeOf(document)).find(plan => plan.atom.id === nitrogen.id)?.label;
    const drawnLabel = labelOf(pasted);
    expect(drawnLabel).toContain("+");
    const flipped = normalizeCommittedDocument(flipSelectedDocumentObjects(selectAll(pasted), "horizontal"));
    const turned = normalizeCommittedDocument(rotateSelectedDocumentObjects90(selectAll(pasted)));
    const both = normalizeCommittedDocument(rotateSelectedDocumentObjects90(selectAll(flipped)));
    for (const [context, document] of [["flipped", flipped], ["turned", turned], ["flipped then turned", both]] as const) {
      const atom = moleculeOf(document).atoms.find(candidate => candidate.id === nitrogen.id)!;
      expect(marksOf(document), context).toEqual([]);
      expect(atom.formalCharge, context).toBe(1);
      expect(atom.markCharge ?? 0, context).toBe(0);
      expect(labelOf(document), context).toBe(drawnLabel);
    }
  });
});
