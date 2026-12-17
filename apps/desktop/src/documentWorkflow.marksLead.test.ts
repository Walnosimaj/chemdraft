// A mark the structure edits move clear of a new neighbor (`electronMarksClearingNewNeighbors`) goes
// to the spot with the largest lead: no nearer another atom than its own while a tie or better
// exists. At a tie its owner is stored, so the tie can never hand it to the neighbor later.
import { describe, expect, it } from "vitest";
import { deserializeDocument, serializeDocument, type ChemDraftDocument, type ElectronMarkObject, type MoleculeObject } from "@chemdraft/chem-core";
import { committedElectronMarkAssignments, nativeElectronMarkAtomKey } from "@chemdraft/document-workflow-core";
import { transformPointForObject } from "@chemdraft/layout-engine";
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

  it("benzene OMe relabels the charged atom without adding atoms or moving its mark", () => {
    for (let index = 0; index < 6; index++) {
      const fixture = marked("benzene", index);
      const result = apply("OMe", fixture);
      expect(moleculesOf(result)[0]!.atoms).toHaveLength(6);
      expect(center(markById(result, fixture.mark.id))).toEqual(center(fixture.mark));
      for (const atom of moleculesOf(result)[0]!.atoms) {
        expect(atom.formalCharge ?? 0).toBe(atom.id === fixture.target.atomId ? 1 : 0);
      }
    }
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

  it("benzene Bond tool moves the sign to a 22 px tie at all six positions", () => {
    for (let index = 0; index < 6; index++) {
      const fixture = marked("benzene", index);
      const result = apply("bond tool", fixture);
      expect(center(markById(result, fixture.mark.id))).not.toEqual(center(fixture.mark));
      const { own, other } = distances(result, fixture.mark.id, { objectId: fixture.molecule.id, atomId: fixture.target.atomId });
      expect(own).toBeCloseTo(22, 1);
      expect(other).toBeCloseTo(22, 1);
    }
  });

  it("stores the owner at a tie, and it survives an unrelated edit and a save and reopen", () => {
    const fixture = marked("benzene", 3);
    const owner = { objectId: fixture.molecule.id, atomId: fixture.target.atomId };
    const result = apply("bond tool", fixture);
    expect(center(markById(result, fixture.mark.id))).not.toEqual(center(fixture.mark));
    const tie = distances(result, fixture.mark.id, owner);
    expect(tie.own).toBeCloseTo(22, 1);
    expect(tie.other).toBeCloseTo(22, 1);
    const moved = markById(result, fixture.mark.id);
    expect(moved.anchor).toEqual({ kind: "atom", ...owner });
    expect(moved.atomAssociation).toBe("explicit");
    // The neighbor the spot ties with gets a label.
    const c = center(moved);
    const molecule = moleculesOf(result)[0]!;
    const own = distance(c, atomPoint(molecule, owner.atomId));
    const neighbour = molecule.atoms.find(atom => atom.id !== owner.atomId && Math.abs(distance(c, atomPoint(molecule, atom.id)) - own) < 0.5)!;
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

  it("a mark it stored the owner of is dragged by hand as before", () => {
    const fixture = marked("benzene", 0);
    const pinned = apply("bond tool", fixture);
    expect(center(markById(pinned, fixture.mark.id))).not.toEqual(center(fixture.mark));
    const tie = distances(pinned, fixture.mark.id, { objectId: fixture.molecule.id, atomId: fixture.target.atomId });
    expect(tie.own).toBeCloseTo(22, 1);
    expect(tie.other).toBeCloseTo(22, 1);
    expect(markById(pinned, fixture.mark.id).atomAssociation).toBe("explicit");
    // The same placement without the stored owner, as the mark was before this change.
    const unpinned = { ...pinned, pages: [{ ...pinned.pages[0], objects: pinned.pages[0].objects.map(object =>
      object.id === fixture.mark.id ? { ...object, atomAssociation: undefined } : object) }] } as ChemDraftDocument;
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
