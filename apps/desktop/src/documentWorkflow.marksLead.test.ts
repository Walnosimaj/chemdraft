// A mark the structure edits move clear of a new neighbor (`electronMarksClearingNewNeighbors`) goes
// to the spot with the largest lead: no nearer another atom than its own while a tie or better
// exists. A charge leads its own atom by `electronMarkOwnLeadMarginPx` where a spot clear of the
// drawing allows it, and otherwise by as much as such a spot allows; clearly ahead, it needs no stored
// owner. At a tie its owner is stored, so the tie can never hand it to the neighbor later.
import { describe, expect, it } from "vitest";
import { deserializeDocument, serializeDocument, type ChemDraftDocument, type ElectronMarkObject, type MoleculeObject } from "@chemdraft/chem-core";
import { committedElectronMarkAssignments, nativeElectronMarkAtomKey } from "@chemdraft/document-workflow-core";
import { atomLabelInkBoxes, electronMarkInkRadius, electronMarkOwnLeadMarginPx, planMoleculeAtomLabels, transformPointForObject } from "@chemdraft/layout-engine";
import { signLabelGlyphInkGap } from "../../../packages/layout-engine/src/chargeSignLabelGlyphInk.fixture";
import { structureEditChemistry } from "./commitChemistryGuard";
import {
  applyChargeToolAtNativeAtom, applyNativeTemplatePlacementPlan, carryElectronMarksWithMovedAtoms,
  clearElectronMarksOfNewBondsForCommit, commitNativeAtomLabelTarget, createPhase4Document, insertNativeTemplateMolecule,
  nativeSingleBondHotkeyAtAtomTarget, nativeSingleBondToolAtPoint, nativeTemplatePlacementResult, normalizeCommittedDocument,
  selectDocumentObjects
} from "./documentWorkflow";
import { dropElectronMark } from "./electronMarkDrop";

type Point = { x: number; y: number };
type Kind = "charge" | "radical-dot" | "lone-pair";
type Route = "OMe" | "hotkey" | "bond tool" | "fuse first bond" | "fuse second bond";

const policy = structureEditChemistry("draw this bond");
/** What `prepareDocumentCommit` records for a structure edit started from `before`. */
const prepare = (before: ChemDraftDocument, raw: ChemDraftDocument) =>
  normalizeCommittedDocument(clearElectronMarksOfNewBondsForCommit(before, carryElectronMarksWithMovedAtoms(before, raw, policy), policy));

const moleculesOf = (document: ChemDraftDocument) =>
  document.pages[0].objects.filter((object): object is MoleculeObject => object.type === "molecule");
const markById = (document: ChemDraftDocument, id: string) =>
  document.pages[0].objects.find((object): object is ElectronMarkObject => object.type === "electron-mark" && object.id === id)!;
const center = (mark: ElectronMarkObject) => ({ x: mark.x + mark.width / 2, y: mark.y + mark.height / 2 });
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
function atomPoint(molecule: MoleculeObject, atomId: string): Point {
  const { x, y } = transformPointForObject(molecule, molecule.atoms.find(atom => atom.id === atomId)!);
  return { x, y };
}

/** A ring at (300, 300) with a mark put on atom `index` by the charge tool. */
function marked(template: "benzene" | "cyclohexane" | "cyclopentane", index: number, kind: Kind = "charge") {
  const seeded = insertNativeTemplateMolecule(createPhase4Document(), { x: 300, y: 300 }, template);
  const molecule = moleculesOf(seeded)[0]!;
  const target = { objectId: molecule.id, kind: "atom" as const, atomId: molecule.atoms[index]!.id, distanceToPointer: 0 };
  const document = selectDocumentObjects(normalizeCommittedDocument(applyChargeToolAtNativeAtom(seeded, kind === "charge" ? 1 : { kind }, target)),
    seeded.pages[0].id, [molecule.id]);
  const mark = document.pages[0].objects.find((object): object is ElectronMarkObject => object.type === "electron-mark")!;
  return { document, molecule, target, mark };
}

function apply(route: Route, fixture: ReturnType<typeof marked>): ChemDraftDocument {
  const { document, molecule, target } = fixture;
  if (route === "OMe") return normalizeCommittedDocument(commitNativeAtomLabelTarget(document, target, "OMe", { literal: true }).document);
  if (route === "hotkey") return normalizeCommittedDocument(nativeSingleBondHotkeyAtAtomTarget(document, target).document);
  if (route === "bond tool") return prepare(document, nativeSingleBondToolAtPoint(document, atomPoint(molecule, target.atomId)).document);
  const bonds = molecule.bonds.filter(bond => bond.fromAtomId === target.atomId || bond.toAtomId === target.atomId);
  expect(bonds).toHaveLength(2);
  const bond = bonds[route === "fuse first bond" ? 0 : 1]!;
  const a = atomPoint(molecule, bond.fromAtomId), b = atomPoint(molecule, bond.toAtomId);
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const out = { x: mid.x + (mid.x - 300) * 0.6, y: mid.y + (mid.y - 300) * 0.6 };
  const { plan } = nativeTemplatePlacementResult(document, { point: out,
    target: { objectId: molecule.id, kind: "bond", bondId: bond.id, fromAtomId: bond.fromAtomId, toAtomId: bond.toAtomId, distanceToPointer: 0 } }, "cyclohexane");
  expect(plan?.kind).toBe("fuse-bond");
  return prepare(document, applyNativeTemplatePlacementPlan(document, plan!));
}

/** Distance from the mark's center to its own atom and to the nearest other atom on the page. */
function distances(document: ChemDraftDocument, markId: string, owner: { objectId: string; atomId: string }) {
  const c = center(markById(document, markId));
  let own = Infinity, other = Infinity;
  for (const molecule of moleculesOf(document)) {
    for (const atom of molecule.atoms) {
      const d = distance(c, transformPointForObject(molecule, atom));
      if (molecule.id === owner.objectId && atom.id === owner.atomId) own = d;
      else other = Math.min(other, d);
    }
  }
  return { own, other };
}

/** The mark lies no nearer another atom than its own, its effect stays on its atom alone, and it resolves to that atom. */
function expectKeptOnOwnAtom(result: ChemDraftDocument, fixture: ReturnType<typeof marked>) {
  const { molecule, target, mark } = fixture;
  const owner = { objectId: molecule.id, atomId: target.atomId };
  expect(moleculesOf(result).map(object => object.id)).toEqual([molecule.id]);
  const { own, other } = distances(result, mark.id, owner);
  expect(own).toBeLessThanOrEqual(other + 0.01);
  const assignments = committedElectronMarkAssignments(result.pages[0]);
  expect(assignments.anchorByMarkId.get(mark.id)).toEqual(owner);
  const ownKey = nativeElectronMarkAtomKey(molecule.id, target.atomId);
  for (const next of moleculesOf(result)) {
    for (const atom of next.atoms) {
      const mine = nativeElectronMarkAtomKey(next.id, atom.id) === ownKey;
      if (mark.markKind === "charge") expect(atom.formalCharge ?? 0).toBe(mine ? 1 : 0);
      if (mark.markKind === "radical-dot") expect(assignments.assignedRadicalsByAtomKey.get(nativeElectronMarkAtomKey(next.id, atom.id)) ?? 0).toBe(mine ? 1 : 0);
    }
  }
}

const routes: Route[] = ["OMe", "hotkey", "bond tool", "fuse first bond", "fuse second bond"];
const rings = [["benzene", 6], ["cyclohexane", 6], ["cyclopentane", 5]] as const;
const matrix = rings.flatMap(([template, size]) =>
  routes.filter(route => template !== "benzene" || route !== "OMe")
    .flatMap(route => Array.from({ length: size }, (_, index) => [template, index, route] as const)));

describe("a moved mark keeps the largest lead", () => {
  it.each(matrix)("%s atom %i, + then %s", (template, index, route) => {
    const fixture = marked(template, index);
    const result = apply(route, fixture);
    expect(moleculesOf(result)[0]!.atoms.length).toBeGreaterThan(fixture.molecule.atoms.length);
    expectKeptOnOwnAtom(result, fixture);
  });

  it("benzene OMe relabels the charged atom without adding atoms; its mark moves only off the OMe letters", () => {
    // J3 rounds 9 and 10: a relabel keeps its own atom's marks off the label it draws (`withElectronMarksKeptOffRelabelledAtom`).
    // On the top and bottom atoms the + stays exactly where it was; on the four side atoms "OMe" (or "MeO")
    // is drawn across the old spot, so the + turns about its atom, at the same distance, off the letters
    // (atom 1: (338.11, 278) to (335.91, 274.86)), and keeps its owner.
    const moved: number[] = [];
    for (let index = 0; index < 6; index++) {
      const fixture = marked("benzene", index);
      const result = apply("OMe", fixture);
      expect(moleculesOf(result)[0]!.atoms).toHaveLength(6);
      for (const atom of moleculesOf(result)[0]!.atoms) {
        expect(atom.formalCharge ?? 0).toBe(atom.id === fixture.target.atomId ? 1 : 0);
      }
      const mark = markById(result, fixture.mark.id);
      const molecule = moleculesOf(result)[0]!;
      const own = atomPoint(molecule, fixture.target.atomId);
      expect(committedElectronMarkAssignments(result.pages[0]).anchorByMarkId.get(mark.id))
        .toEqual({ objectId: fixture.molecule.id, atomId: fixture.target.atomId });
      expect(distance(center(mark), own)).toBeCloseTo(distance(center(fixture.mark), own), 6);
      const reach = electronMarkInkRadius(mark);
      expect(signLabelGlyphInkGap([molecule], center(mark), reach), `atom ${index}: ink on the OMe label`).toBeGreaterThanOrEqual(1);
      const wasClear = signLabelGlyphInkGap([molecule], center(fixture.mark), reach) >= 1;
      if (wasClear) expect(center(mark)).toEqual(center(fixture.mark));
      else moved.push(index);
    }
    expect(moved).toEqual([1, 2, 4, 5]);
  });

  it.each(["radical-dot", "lone-pair"] as const)("benzene, every atom and applicable route, with a %s", kind => {
    for (const route of routes) {
      // OMe relabels the radical-bearing benzene atom instead of adding atoms.
      if (kind === "radical-dot" && route === "OMe") continue;
      for (let index = 0; index < 6; index++) {
        const fixture = marked("benzene", index, kind);
        const result = apply(route, fixture);
        expect(moleculesOf(result)[0]!.atoms.length).toBeGreaterThan(fixture.molecule.atoms.length);
        expectKeptOnOwnAtom(result, fixture);
      }
    }
  });

  /**
   * Where the margin cannot be met, by benzene atom: the committed charged carbon is drawn "C", and the
   * sign's ink keeps 1 px off that label, so in the 120° gaps beside the new bond the best lead is
   * 4.1 px (15.5 / 19.6 px) or 3.3 px (16.5 / 19.8 px). Atoms 2 and 4 lead by the margin (13.5 / 19.2 px).
   */
  const leadShortOfMargin: Readonly<Record<number, { own: number; other: number }>> = {
    0: { own: 15.5, other: 19.6 }, 1: { own: 16.5, other: 19.8 }, 3: { own: 15.5, other: 19.6 }, 5: { own: 16.5, other: 19.8 }
  };

  /**
   * The bond tool's result on benzene atom `index`: the sign has left the 22 / 22 px tie the bond-growth
   * slot used to give it and leads its own atom: by `electronMarkOwnLeadMarginPx`, or, where its own
   * label leaves no such spot (`leadShortOfMargin`), by as much as a spot clear of that label allows.
   */
  function bondToolLead(index: number) {
    const fixture = marked("benzene", index);
    const owner = { objectId: fixture.molecule.id, atomId: fixture.target.atomId };
    const result = apply("bond tool", fixture);
    const moved = markById(result, fixture.mark.id);
    expect(center(moved)).not.toEqual(center(fixture.mark));
    const { own, other } = distances(result, fixture.mark.id, owner);
    const molecule = moleculesOf(result)[0]!;
    const margin = electronMarkOwnLeadMarginPx(molecule, owner.atomId);
    expect(margin).toBeCloseTo(5.5, 6);
    const context = `benzene atom ${index}: ${own.toFixed(1)} / ${other.toFixed(1)}`;
    const label = planMoleculeAtomLabels(molecule).find(plan => plan.atom.id === owner.atomId);
    const short = leadShortOfMargin[index];
    if (!short) {
      expect(other - own, context).toBeGreaterThanOrEqual(margin);
    } else {
      expect(own, context).toBeCloseTo(short.own, 1);
      expect(other, context).toBeCloseTo(short.other, 1);
    }
    if (label) {
      expect(label.label, context).toBe("C");
      // Clear of its own label's ink, which at atoms 0, 1, 3 and 5 is what holds it short of the margin.
      const c = center(moved), reach = electronMarkInkRadius(moved);
      for (const box of atomLabelInkBoxes(label)) {
        const corners = [0, 1].flatMap(u => [0, 1].map(v => transformPointForObject(molecule,
          { x: label.anchor.x + box.x + u * box.width, y: label.anchor.y + box.y + v * box.height })));
        const xs = corners.map(p => p.x), ys = corners.map(p => p.y);
        expect(Math.hypot(Math.max(Math.min(...xs) - c.x, 0, c.x - Math.max(...xs)), Math.max(Math.min(...ys) - c.y, 0, c.y - Math.max(...ys))),
          context).toBeGreaterThan(reach);
      }
    }
    // Clearly nearer its own atom than any other (more than the 0.5 px that counts as a tie).
    expect(other - own, context).toBeGreaterThan(0.5);
    return { fixture, owner, result };
  }

  it("benzene Bond tool moves the sign off the tie to lead its own atom at all six positions, with no stored owner", () => {
    for (let index = 0; index < 6; index++) {
      const { fixture, owner, result } = bondToolLead(index);
      const moved = markById(result, fixture.mark.id);
      expect(moved.anchor).toEqual({ kind: "atom", ...owner });
      // A clear lead needs no stored owner.
      expect(moved.atomAssociation).toBeUndefined();
    }
  });

  it("keeps the owner of a mark that leads its own atom through an unrelated edit and a save and reopen", () => {
    const { fixture, owner, result } = bondToolLead(3);
    const moved = markById(result, fixture.mark.id);
    expect(moved.anchor).toEqual({ kind: "atom", ...owner });
    expect(moved.atomAssociation).toBeUndefined();
    // The neighbor nearest the sign gets a label.
    const c = center(moved);
    const molecule = moleculesOf(result)[0]!;
    const neighbour = molecule.atoms.filter(atom => atom.id !== owner.atomId)
      .reduce((best, atom) => distance(c, atomPoint(molecule, atom.id)) < distance(c, atomPoint(molecule, best.id)) ? atom : best);
    expect(neighbour).toBeDefined();
    const edited = normalizeCommittedDocument(commitNativeAtomLabelTarget(result,
      { objectId: molecule.id, kind: "atom", atomId: neighbour.id, distanceToPointer: 0 }, "N", { literal: true }).document);
    expect(moleculesOf(edited)[0]!.atoms.find(atom => atom.id === neighbour.id)!.element).toBe("N");
    expect(markById(edited, fixture.mark.id)).toEqual(moved);
    const reopened = normalizeCommittedDocument(deserializeDocument(serializeDocument(edited)));
    expect(markById(reopened, fixture.mark.id)).toEqual(moved);
    for (const document of [edited, reopened]) {
      expect(committedElectronMarkAssignments(document.pages[0]).anchorByMarkId.get(fixture.mark.id)).toEqual(owner);
      for (const atom of moleculesOf(document)[0]!.atoms) expect(atom.formalCharge ?? 0).toBe(atom.id === owner.atomId ? 1 : 0);
    }
  });

  it("a mark with a stored owner is dragged by hand as one without", () => {
    const { fixture, result: unpinned } = bondToolLead(0);
    // The clearing stores no owner here (the sign clearly leads): store one, as it does at a tie.
    expect(markById(unpinned, fixture.mark.id).atomAssociation).toBeUndefined();
    const pinned = { ...unpinned, pages: [{ ...unpinned.pages[0], objects: unpinned.pages[0].objects.map(object =>
      object.id === fixture.mark.id ? { ...object, atomAssociation: "explicit" } : object) }] } as ChemDraftDocument;
    expect(markById(pinned, fixture.mark.id).atomAssociation).toBe("explicit");
    const molecule = moleculesOf(pinned)[0]!;
    const far = { x: 80, y: 80 };
    const onOther = atomPoint(molecule, molecule.atoms[3]!.id);
    for (const drop of [far, onOther]) {
      const mark = markById(pinned, fixture.mark.id);
      const position = { x: drop.x - mark.width / 2, y: drop.y - mark.height / 2 };
      const [a, b] = [pinned, unpinned].map(document => dropElectronMark(document, fixture.mark.id, position, drop));
      expect(a!.status).toEqual(b!.status);
      expect(a!.refused).toEqual(b!.refused);
      const [ma, mb] = [a!.document, b!.document].map(document => markById(document, fixture.mark.id));
      expect({ ...ma, atomAssociation: undefined }).toEqual({ ...mb, atomAssociation: undefined });
      expect(committedElectronMarkAssignments(a!.document.pages[0]).anchorByMarkId.get(fixture.mark.id))
        .toEqual(committedElectronMarkAssignments(b!.document.pages[0]).anchorByMarkId.get(fixture.mark.id));
    }
  });
});
