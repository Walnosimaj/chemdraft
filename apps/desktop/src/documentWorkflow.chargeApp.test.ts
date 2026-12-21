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
  insertNativeTemplateMolecule, nativeSingleBondHotkeyAtAtomTarget, newNeighborMarkPatches, normalizeCommittedDocument, rotateSelectedDocumentObjects90,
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

  it("4 x Rotate 90 of a wedged NH3+ group carries every atom and the + rigidly, back exactly to the start", () => {
    // J3 round 10: Rotate, Flip and a bond flip's reflection carry marks rigidly, as at 08dede40. Round 9 turned a
    // carried mark off the label letters after each turn, and four quarter turns no longer came back to the start.
    // A rigid turn that puts the sign on a label is accepted for now (release ledger).
    const pasted = paste("C[C@@H](N)C(=O)O");
    const drawn = moleculeOf(pasted);
    const nitrogen = drawn.atoms.find(atom => atom.element === "N")!;
    expect(drawn.bonds.some(bond => (bond.fromAtomId === nitrogen.id || bond.toAtomId === nitrogen.id) && bond.display?.bondStyle === "wedge"),
      "the C-N bond is wedged").toBe(true);
    const document = normalizeCommittedDocument(applyChargeToolAtNativeAtom(pasted, 1, atomTarget(drawn, nitrogen.id)));
    const start = atomPoint(moleculeOf(document), nitrogen.id);
    expect(start.x).toBeCloseTo(309.53, 2);
    expect(start.y).toBeCloseTo(327.50, 2);
    const mark = marksOf(document)[0]!;
    const drawnDistance = distance(center(mark), start);
    const pagePoints = (current: ChemDraftDocument) => moleculeOf(current).atoms.map(atom => atomPoint(moleculeOf(current), atom.id));
    let stepped = document;
    for (let turn = 1; turn <= 4; turn++) {
      stepped = normalizeCommittedDocument(rotateSelectedDocumentObjects90(selectAll(stepped)));
      const context = `${turn * 90}°`;
      const carried = marksOf(stepped).find(candidate => candidate.id === mark.id)!;
      // Rigid: the + keeps its distance to N, its owner and its charge at every step.
      expect(ownerOf(stepped, mark.id), context).toEqual({ objectId: drawn.id, atomId: nitrogen.id });
      expect(moleculeOf(stepped).atoms.find(atom => atom.id === nitrogen.id)!.formalCharge, context).toBe(1);
      expect(distance(center(carried), atomPoint(moleculeOf(stepped), nitrogen.id)), context).toBeCloseTo(drawnDistance, 9);
    }
    // Back to the start: every atom where it was drawn, and the + exactly where it was stored.
    expect(pagePoints(stepped)).toEqual(pagePoints(document));
    const back = marksOf(stepped).find(candidate => candidate.id === mark.id)!;
    expect({ x: back.x, y: back.y, width: back.width, height: back.height, rotation: back.rotation })
      .toEqual({ x: mark.x, y: mark.y, width: mark.width, height: mark.height, rotation: mark.rotation });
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

describe("a relabel moves only its own atom's marks, on the page, within the radius, off every other mark (J3 round 10)", () => {
  const ownerKeys = (document: ChemDraftDocument) => [...committedElectronMarkAssignments(document.pages[0]).anchorByMarkId]
    .map(([markId, owner]) => [markId, owner?.atomId ?? null]);
  /** A benzene inserted at `at` with a + the charge tool put on atom `index`. */
  function chargedBenzene(at: Point, index: number) {
    const seeded = normalizeCommittedDocument(insertNativeTemplateMolecule(createPhase4Document(), at, "benzene"));
    const target = atomTarget(moleculeOf(seeded), moleculeOf(seeded).atoms[index]!.id);
    const document = normalizeCommittedDocument(applyChargeToolAtNativeAtom(seeded, 1, target));
    return { document, target, mark: marksOf(document)[0]! };
  }
  const overlaps = (a: ElectronMarkObject, b: ElectronMarkObject) =>
    Math.abs(center(a).x - center(b).x) < (a.width + b.width) / 2 && Math.abs(center(a).y - center(b).y) < (a.height + b.height) / 2;
  const relabel = (document: ChemDraftDocument, target: ReturnType<typeof atomTarget>) =>
    normalizeCommittedDocument(commitNativeAtomLabelTarget(document, target, "OMe", { literal: true }).document);
  const labelGap = (document: ChemDraftDocument, mark: ElectronMarkObject) =>
    signLabelGlyphInkGap([moleculeOf(document)], center(mark), electronMarkInkRadius(mark));

  it("benzene inserted at (300, 24), every atom relabelled OMe: the + stays on the page, within the radius, on its atom", () => {
    // The review case: atom 1's + sat at (338.11, 9), its frame against the top of the page; round 9 turned it to
    // y = -0.91, off the page. It turns, at the same 19.47 px, to (333.26, 26.31), off the OMe letters.
    for (let index = 0; index < 6; index++) {
      const { document, target, mark } = chargedBenzene({ x: 300, y: 24 }, index);
      const result = relabel(document, target);
      const context = `atom ${index}`;
      const moved = marksOf(result).find(candidate => candidate.id === mark.id)!;
      const own = atomPoint(moleculeOf(result), target.atomId);
      expect(moved.x, context).toBeGreaterThanOrEqual(0);
      expect(moved.y, context).toBeGreaterThanOrEqual(0);
      expect(distance(center(moved), own), context).toBeLessThanOrEqual(electronMarkAssociationRadiusPx(moleculeOf(result)));
      expect(distance(center(moved), own), context).toBeCloseTo(distance(center(mark), own), 6);
      expect(ownerOf(result, mark.id), context).toEqual({ objectId: target.objectId, atomId: target.atomId });
      expect(moleculeOf(result).atoms.find(atom => atom.id === target.atomId)!.formalCharge, context).toBe(1);
      // A + clear of the labels before the relabel is clear of the OMe after it.
      if (labelGap(document, mark) >= signLabelInkClearancePx) expect(labelGap(result, moved), context).toBeGreaterThanOrEqual(signLabelInkClearancePx);
      if (index === 1) {
        expect(center(mark)).toEqual({ x: 338.10511776651526, y: 9 });
        expect(center(moved).x).toBeCloseTo(333.26, 2);
        expect(center(moved).y).toBeCloseTo(26.31, 2);
      }
    }
  });

  /** Benzene at (300, 300) with a + on atom 1 (at (338.11, 278)) and radical dots `ids` of other atoms. */
  function withRadicals(ids: readonly ("r0" | "r2")[]) {
    const { document: charged, target, mark } = chargedBenzene({ x: 300, y: 300 }, 1);
    const molecule = moleculeOf(charged);
    // r0: atom 0's dot at (318, 264), where the + would turn to first (it is 22.8 px from atom 0, 25.0 px from atom 1).
    // r2: atom 2's dot at (335, 296), stored with atom 2 explicitly, where the OMe of atom 1 is drawn.
    const radicals = { r0: { at: { x: 318, y: 264 }, atom: 0, explicit: false }, r2: { at: { x: 335, y: 296 }, atom: 2, explicit: true } };
    let document = charged;
    for (const id of ids) {
      const { at, atom, explicit } = radicals[id];
      const dot: ElectronMarkObject = { id, type: "electron-mark", markKind: "radical-dot", x: at.x - 9, y: at.y - 9, width: 18, height: 18,
        rotation: 0, style: {}, anchor: { kind: "atom", objectId: molecule.id, atomId: molecule.atoms[atom]!.id },
        ...(explicit ? { atomAssociation: "explicit" as const } : {}) };
      document = applyPatch(document, { op: "addObject", pageId: document.pages[0].id, object: dot });
    }
    document = normalizeCommittedDocument(document);
    for (const id of ids) expect(ownerOf(document, id)).toEqual({ objectId: molecule.id, atomId: molecule.atoms[radicals[id].atom]!.id });
    return { document, target, mark };
  }

  it.each([
    [["r0"], { x: 336.51, y: 302.39 }],
    [["r2"], { x: 335.91, y: 274.86 }],
    [["r0", "r2"], undefined]
  ] as const)("benzene at (300, 300), + on atom 1, radical dots %j of other atoms: no dot is covered or moved", (ids, expected) => {
    const { document, target, mark } = withRadicals(ids);
    const result = relabel(document, target);
    // Every other atom's mark is exactly where it was, owned as it was; so is every atom's chemistry.
    for (const id of ids) expect(marksOf(result).find(candidate => candidate.id === id)).toEqual(marksOf(document).find(candidate => candidate.id === id));
    expect(ownerKeys(result)).toEqual(ownerKeys(document));
    expect(moleculeOf(result).atoms.map(atom => [atom.formalCharge, atom.markRadicals ?? 0]))
      .toEqual(moleculeOf(document).atoms.map(atom => [atom.formalCharge, atom.markRadicals ?? 0]));
    const moved = marksOf(result).find(candidate => candidate.id === mark.id)!;
    for (const id of ids) expect(overlaps(moved, marksOf(result).find(candidate => candidate.id === id)!), `the + covers ${id}`).toBe(false);
    if (!expected) {
      // No spot at its distance is clear of both dots and the OMe: the + stays where it was.
      expect(moved).toEqual(mark);
      return;
    }
    expect(center(moved).x).toBeCloseTo(expected.x, 2);
    expect(center(moved).y).toBeCloseTo(expected.y, 2);
    expect(labelGap(result, moved)).toBeGreaterThanOrEqual(signLabelInkClearancePx);
    expect(distance(center(moved), atomPoint(moleculeOf(result), target.atomId)))
      .toBeLessThanOrEqual(electronMarkAssociationRadiusPx(moleculeOf(result)));
  });

  it("reads the page a number of times in proportion to its molecules, not once per mark", () => {
    // A benzene at (400, 450) and `count` more in rows from the top of the page, each with a + on atom 1; the first
    // one's atom 1 is relabelled OMe. Round 9 looked each mark up in the whole page (a pass over the page per mark on it).
    const reads = (count: number) => {
      let document = insertNativeTemplateMolecule(createPhase4Document(), { x: 400, y: 450 }, "benzene");
      for (let index = 0; index < count; index++) {
        document = insertNativeTemplateMolecule(document, { x: 40 + (index % 12) * 62, y: 40 + Math.floor(index / 12) * 62 }, "benzene");
      }
      const molecules = document.pages[0].objects.filter((object): object is MoleculeObject => object.type === "molecule");
      for (const molecule of molecules) document = applyChargeToolAtNativeAtom(document, 1, atomTarget(molecule, molecule.atoms[1]!.id));
      document = normalizeCommittedDocument(document);
      const first = molecules[0]!;
      const target = atomTarget(first, first.atoms[1]!.id);
      const sign = marksOf(document).find(mark => ownerOf(document, mark.id)?.atomId === target.atomId && ownerOf(document, mark.id)?.objectId === first.id)!;
      let total = 0;
      const objects = new Proxy([...document.pages[0].objects], { get(target, property, receiver) {
        if (typeof property === "string" && /^\d+$/.test(property)) total += 1;
        return Reflect.get(target, property, receiver);
      } });
      const counted = { ...document, pages: [{ ...document.pages[0], objects }] };
      const relabelled = commitNativeAtomLabelTarget(counted, target, "OMe", { literal: true }).document;
      // The + of the relabelled atom met the new letters and moved; no other mark moved.
      const moved = marksOf(relabelled).filter(mark => JSON.stringify(mark) !== JSON.stringify(marksOf(document).find(old => old.id === mark.id)));
      expect(moved.map(mark => mark.id)).toEqual([sign.id]);
      return total;
    };
    const small = reads(24), large = reads(48);
    expect(large).toBeLessThan(small * 2 * 1.5);
    expect(large).toBeLessThan(48 * 20);
  });
});

describe("closing a ring re-clears its atoms' marks with one perception of the ring (J3 round 10)", () => {
  /**
   * A chain of `length` carbons, 22 px apart, on a regular `length`-gon (a page sized to fit it), a + stored
   * 14 px outside every eighth atom, and the bond that closes it into the ring.
   */
  function closingChain(length: number) {
    const radius = 22 / (2 * Math.sin(Math.PI / length)), size = 2 * radius + 200;
    const middle = { x: size / 2, y: size / 2 };
    const atoms = Array.from({ length }, (_, index) => carbon(`a${String(index).padStart(4, "0")}`, {
      x: middle.x + radius * Math.cos(2 * Math.PI * index / length), y: middle.y + radius * Math.sin(2 * Math.PI * index / length) }));
    let document = withMolecule(molecule(atoms, atoms.slice(1).map((atom, index) => single(`b${index}`, atoms[index]!.id, atom.id))),
      { width: size, height: size });
    atoms.forEach((atom, index) => {
      if (index % 8 !== 4) return;
      const out = { x: atom.x + (atom.x - middle.x) / radius * 14, y: atom.y + (atom.y - middle.y) / radius * 14 };
      document = applyPatch(document, { op: "addObject", pageId: document.pages[0].id, object: { id: `m${index}`, type: "electron-mark",
        markKind: "charge", charge: 1, x: out.x - 9, y: out.y - 9, width: 18, height: 18, rotation: 0, style: {},
        anchor: { kind: "atom", objectId: "molecule", atomId: atom.id } } });
    });
    document = normalizeCommittedDocument(document);
    const chain = moleculeOf(document);
    expect(chain.atoms.filter(atom => atom.formalCharge === 1)).toHaveLength(length / 8);
    const bonds = [...chain.bonds, single("close", atoms.at(-1)!.id, atoms[0]!.id)];
    return { document, chain, bonds, last: atoms.at(-1)!.id };
  }
  /** `molecule` with every atom's id reads counted. */
  function counting(object: MoleculeObject) {
    const counter = { reads: 0 };
    const atoms = object.atoms.map(atom => new Proxy(atom, { get(target, property, receiver) {
      if (property === "id") counter.reads += 1;
      return Reflect.get(target, property, receiver);
    } }));
    return { molecule: { ...object, atoms }, counter };
  }
  const reads = (length: number) => {
    const { document, chain, bonds, last } = closingChain(length);
    // The bond hotkey's path.
    const hotkey = counting({ ...chain, bonds });
    const patches = newNeighborMarkPatches(document.pages[0], chain, hotkey.molecule, last);
    // Every + lies outside the new ring and clear of the new bond: none moves, none changes owner.
    expect(patches).toEqual([]);
    // The commit path (`prepareDocumentCommit`'s clearing).
    const closed = applyPatch(document, { op: "updateObject", objectId: chain.id, changes: { bonds } });
    const commit = counting(moleculeOf(closed));
    const counted = { ...closed, pages: [{ ...closed.pages[0], objects: closed.pages[0].objects.map(object => object.id === chain.id ? commit.molecule : object) }] };
    expect(clearElectronMarksOfNewBonds(document, counted)).toBe(counted);
    return { hotkey: hotkey.counter.reads, commit: commit.counter.reads };
  };

  it("160 and 320 atoms, a + on every eighth: the atom reads grow with the chain, not with its square", () => {
    // Round 9 perceived the ring and set up the clearing once per marked atom: 343,963 atom-id reads at 160 atoms.
    const small = reads(160), large = reads(320);
    for (const path of ["hotkey", "commit"] as const) {
      expect(large[path], path).toBeLessThan(small[path] * 2 * 1.5);
      expect(small[path], path).toBeLessThan(160 * 100);
    }
  });
});
