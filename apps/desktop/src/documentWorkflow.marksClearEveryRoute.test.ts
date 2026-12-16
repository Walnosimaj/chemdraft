// The commit step's before/after mark clearing (`clearElectronMarksOfNewBonds`), as `prepareDocumentCommit`
// applies it to every structure edit: the Bond tool (click, and drags to empty space, to an atom of the same
// molecule and to another molecule), the chain tool, ring placement (spiro and fused) and ring hotkeys.
import { describe, expect, it } from "vitest";
import { Molecule } from "openchemlib";
import { applyPatch, type ChemDraftDocument, type ElectronMarkObject, type MoleculeObject } from "@chemdraft/chem-core";
import { committedElectronMarkAssignments } from "@chemdraft/document-workflow-core";
import { smallestRingAtomIdsByBondId, transformPointForObject } from "@chemdraft/layout-engine";
import { structureEditChemistry } from "./commitChemistryGuard";
import {
  applyChargeToolAtNativeAtom, applyNativeChainTool, applyNativeTemplatePlacementPlan, carryElectronMarksWithMovedAtoms,
  clearElectronMarksOfNewBonds, clearElectronMarksOfNewBondsForCommit, commitNativeAtomLabelTarget, createPhase4Document,
  insertNativeTemplateMolecule, nativeFreeformSingleBondToolAtPoint, nativeRingHotkeyAttachAtAtomTarget,
  nativeSingleBondGraphSmiles, nativeSingleBondHotkeyAtAtomTarget, nativeSingleBondToolAtPoint, nativeTemplatePlacementResult,
  normalizeCommittedDocument, selectDocumentObjects
} from "./documentWorkflow";

type Point = { x: number; y: number };
type Kind = "charge" | "radical-dot" | "lone-pair";

const policy = structureEditChemistry("draw this bond");
/** What `prepareDocumentCommit` records for a structure edit started from `before`. */
const prepare = (before: ChemDraftDocument, raw: ChemDraftDocument) =>
  normalizeCommittedDocument(clearElectronMarksOfNewBondsForCommit(before, carryElectronMarksWithMovedAtoms(before, raw, policy), policy));

const moleculesOf = (document: ChemDraftDocument) =>
  document.pages[0].objects.filter((object): object is MoleculeObject => object.type === "molecule");
const marksOf = (document: ChemDraftDocument) =>
  document.pages[0].objects.filter((object): object is ElectronMarkObject => object.type === "electron-mark");
const markById = (document: ChemDraftDocument, id: string) => marksOf(document).find(mark => mark.id === id)!;
const center = (mark: ElectronMarkObject) => ({ x: mark.x + mark.width / 2, y: mark.y + mark.height / 2 });
const key = (point: Point) => `${Math.round(point.x * 1000)},${Math.round(point.y * 1000)}`;

/** A cyclohexane at `point`, its first atom (the top one) as the target; with `kind`, that atom carries the mark. */
function ring(point: Point = { x: 300, y: 300 }, kind?: Kind, document = createPhase4Document()) {
  let next = insertNativeTemplateMolecule(document, point, "cyclohexane");
  const molecule = moleculesOf(next).at(-1)!;
  const target = { objectId: molecule.id, kind: "atom" as const, atomId: molecule.atoms[0].id, distanceToPointer: 0 };
  if (kind) next = applyChargeToolAtNativeAtom(next, kind === "charge" ? 1 : { kind }, target);
  return { document: selectDocumentObjects(next, next.pages[0].id, [molecule.id]), molecule, target };
}
function atomPoint(molecule: MoleculeObject, atomId: string): Point {
  const { x, y } = transformPointForObject(molecule, molecule.atoms.find(atom => atom.id === atomId)!);
  return { x, y };
}
function moveMark(document: ChemDraftDocument, id: string, to: Point, changes: Partial<ElectronMarkObject> = {}) {
  const mark = markById(document, id);
  return applyPatch(document, { op: "updateObject", objectId: id, changes: { x: to.x - mark.width / 2, y: to.y - mark.height / 2, ...changes } });
}

function box(mark: ElectronMarkObject) {
  const angle = mark.rotation * Math.PI / 180, c = center(mark);
  const hw = (Math.abs(Math.cos(angle)) * mark.width + Math.abs(Math.sin(angle)) * mark.height) / 2;
  const hh = (Math.abs(Math.sin(angle)) * mark.width + Math.abs(Math.cos(angle)) * mark.height) / 2;
  return { left: c.x - hw, right: c.x + hw, top: c.y - hh, bottom: c.y + hh };
}
function segmentHits(frame: ReturnType<typeof box>, a: Point, b: Point) {
  let lo = 0, hi = 1;
  for (const [start, delta, min, max] of [[a.x, b.x - a.x, frame.left, frame.right], [a.y, b.y - a.y, frame.top, frame.bottom]]) {
    if (Math.abs(delta) < 1e-10) { if (start < min || start > max) return false; continue; }
    const t = [(min - start) / delta, (max - start) / delta];
    lo = Math.max(lo, Math.min(...t)); hi = Math.min(hi, Math.max(...t));
    if (lo > hi) return false;
  }
  return true;
}
function inside(point: Point, polygon: readonly Point[]) {
  let result = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i]!, b = polygon[j]!;
    if ((a.y > point.y) !== (b.y > point.y) && point.x <= ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) result = !result;
  }
  return result;
}
/** Whether the structure `after` added to `before` (atoms, bonds, and rings closed by a new bond) covers `mark`. Read from page positions, so a merge's new ids do not matter. */
function coveredByNewStructure(before: ChemDraftDocument, after: ChemDraftDocument, mark: ElectronMarkObject) {
  const oldAtoms = new Set(moleculesOf(before).flatMap(molecule => molecule.atoms.map(atom => key(transformPointForObject(molecule, atom)))));
  const oldBonds = new Set(moleculesOf(before).flatMap(molecule => molecule.bonds.map(bond =>
    [key(atomPoint(molecule, bond.fromAtomId)), key(atomPoint(molecule, bond.toAtomId))].sort().join("|"))));
  const frame = box(mark);
  return moleculesOf(after).some(molecule => {
    const added = molecule.bonds.filter(bond => !oldBonds.has([key(atomPoint(molecule, bond.fromAtomId)), key(atomPoint(molecule, bond.toAtomId))].sort().join("|")));
    if (molecule.atoms.some(atom => {
      const p = transformPointForObject(molecule, atom);
      return !oldAtoms.has(key(p)) && p.x >= frame.left && p.x <= frame.right && p.y >= frame.top && p.y <= frame.bottom;
    })) return true;
    if (added.some(bond => segmentHits(frame, atomPoint(molecule, bond.fromAtomId), atomPoint(molecule, bond.toAtomId)))) return true;
    const rings = smallestRingAtomIdsByBondId(molecule);
    return added.some(bond => {
      const ids = rings.get(bond.id);
      return ids !== undefined && inside(center(mark), ids.map(id => atomPoint(molecule, id)));
    });
  });
}

/** Each mark's owner, as the commit reads it, named by its atom's element and page position (merges re-mint ids). */
function owners(document: ChemDraftDocument) {
  const page = document.pages[0];
  const assignments = committedElectronMarkAssignments(page).anchorByMarkId;
  return Object.fromEntries(marksOf(document).map(mark => {
    const owner = assignments.get(mark.id);
    const molecule = owner && moleculesOf(document).find(candidate => candidate.id === owner.objectId);
    const atom = molecule?.atoms.find(candidate => candidate.id === owner!.atomId);
    return [mark.id, molecule && atom ? `${atom.element}@${key(transformPointForObject(molecule, atom))}` : "floating"];
  }));
}
/** Charges and radicals of every atom, by element and page position, as saved. */
function atomChemistry(document: ChemDraftDocument) {
  const normalized = normalizeCommittedDocument(document);
  return new Map(moleculesOf(normalized).flatMap(molecule => molecule.atoms.map(atom =>
    [`${atom.element}@${key(transformPointForObject(molecule, atom))}`, [atom.formalCharge ?? 0, atom.markCharge ?? 0, atom.markRadicals ?? 0]] as const)));
}
const canonical = (molecule: MoleculeObject) => Molecule.fromSmiles(nativeSingleBondGraphSmiles(molecule.atoms, molecule.bonds)).toIsomericSmiles();

/** The contract every route keeps: the marks that were covered move clear, nothing else moves, every mark keeps its owner and no chemistry changes. */
function expectCleared(before: ChemDraftDocument, raw: ChemDraftDocument, committed: ChemDraftDocument, movedIds: readonly string[]) {
  for (const mark of marksOf(raw)) {
    const after = markById(committed, mark.id);
    expect(coveredByNewStructure(before, raw, after), `${mark.id} is clear`).toBe(false);
    if (movedIds.includes(mark.id)) {
      expect(coveredByNewStructure(before, raw, mark), `${mark.id} was covered`).toBe(true);
      expect(center(after)).not.toEqual(center(mark));
    } else {
      expect([after.x, after.y, after.rotation]).toEqual([mark.x, mark.y, mark.rotation]);
    }
    const fixed = (m: ElectronMarkObject) => [m.markKind, m.charge, m.width, m.height, m.style];
    expect(fixed(after)).toEqual(fixed(mark));
  }
  expect(owners(committed)).toEqual(owners(before));
  const was = atomChemistry(before), now = atomChemistry(committed);
  for (const [atom, values] of was) expect(now.get(atom), atom).toEqual(values);
  for (const [atom, values] of now) if (!was.has(atom)) expect(values, atom).toEqual([0, 0, 0]);
  // Atom and bond counts and the canonical structure are the edit's own.
  const placed = moleculesOf(normalizeCommittedDocument(raw)), saved = moleculesOf(committed);
  expect(saved.map(molecule => [molecule.id, molecule.atoms.length, molecule.bonds.length, canonical(molecule)]))
    .toEqual(placed.map(molecule => [molecule.id, molecule.atoms.length, molecule.bonds.length, canonical(molecule)]));
  // Idempotent: the template route prepares the same commit twice.
  expect(prepare(before, committed)).toEqual(committed);
  expect(clearElectronMarksOfNewBonds(before, clearElectronMarksOfNewBonds(before, raw))).toEqual(clearElectronMarksOfNewBonds(before, raw));
}

function bondClick(kind: Kind = "charge") {
  const { document, molecule, target } = ring(undefined, kind);
  const raw = nativeSingleBondToolAtPoint(document, atomPoint(molecule, target.atomId)).document;
  expect(moleculesOf(raw)[0].atoms).toHaveLength(7);
  return { before: document, raw, molecule, target };
}

describe("every structure edit clears the marks of an atom that gained a bond", () => {
  it.each(["charge", "radical-dot", "lone-pair"] as const)("Bond tool click on an atom with a %s", kind => {
    const { before, raw } = bondClick(kind);
    const mark = marksOf(raw)[0];
    expect(coveredByNewStructure(before, raw, mark)).toBe(true);
    expectCleared(before, raw, prepare(before, raw), [mark.id]);
  });

  it("Bond tool drag to empty space", () => {
    const { document, molecule, target } = ring(undefined, "charge");
    const from = atomPoint(molecule, target.atomId), mark = marksOf(document)[0];
    const toward = center(mark), length = Math.hypot(toward.x - from.x, toward.y - from.y);
    const end = { x: from.x + (toward.x - from.x) / length * 30, y: from.y + (toward.y - from.y) / length * 30 };
    const raw = nativeFreeformSingleBondToolAtPoint(document, molecule.id, target.atomId, end).document;
    expect(moleculesOf(raw)[0].atoms).toHaveLength(7);
    expectCleared(document, raw, prepare(document, raw), [mark.id]);
  });

  it("Bond tool drag to an atom of the same molecule, with both ends marked", () => {
    const { document, molecule, target } = ring(undefined, "charge");
    const a = atomPoint(molecule, molecule.atoms[0].id), c = atomPoint(molecule, molecule.atoms[2].id);
    const charge = marksOf(document)[0];
    let marked = moveMark(document, charge.id, { x: a.x + (c.x - a.x) * 0.3, y: a.y + (c.y - a.y) * 0.3 });
    marked = applyChargeToolAtNativeAtom(marked, { kind: "radical-dot" }, { ...target, atomId: molecule.atoms[2].id });
    const radical = marksOf(marked).find(mark => mark.markKind === "radical-dot")!;
    marked = moveMark(marked, radical.id, { x: a.x + (c.x - a.x) * 0.75, y: a.y + (c.y - a.y) * 0.75 });
    const raw = nativeFreeformSingleBondToolAtPoint(marked, molecule.id, target.atomId, c).document;
    expect(moleculesOf(raw)[0].atoms).toHaveLength(6);
    expect(moleculesOf(raw)[0].bonds).toHaveLength(7);
    expectCleared(marked, raw, prepare(marked, raw), [charge.id, radical.id]);
  });

  it.each(["atom", "legacy"] as const)("Bond tool drag to another charged molecule (%s-anchored mark) merges it and keeps each mark on its atom", anchor => {
    const left = ring({ x: 200, y: 300 }, "charge");
    const right = ring({ x: 300, y: 250 }, undefined, left.document);
    const rightAtom = right.molecule.atoms[4];
    let marked = applyChargeToolAtNativeAtom(right.document, -1, { ...right.target, atomId: rightAtom.id });
    const from = atomPoint(left.molecule, left.target.atomId), to = atomPoint(right.molecule, rightAtom.id);
    const leftMark = marksOf(marked)[0], rightMark = marksOf(marked)[1];
    marked = moveMark(marked, rightMark.id, { x: to.x + (from.x - to.x) * 0.2, y: to.y + (from.y - to.y) * 0.2 },
      anchor === "legacy" ? { anchor: { kind: "point", point: to }, atomAssociation: undefined } : {});
    expect(owners(marked)[rightMark.id]).toBe(`C@${key(to)}`);
    const raw = nativeFreeformSingleBondToolAtPoint(marked, left.molecule.id, left.target.atomId, to).document;
    expect(moleculesOf(raw)).toHaveLength(1);
    expect(moleculesOf(raw)[0].atoms).toHaveLength(12);
    expectCleared(marked, raw, prepare(marked, raw), [rightMark.id]);
    expect(markById(prepare(marked, raw), leftMark.id)).toEqual(markById(normalizeCommittedDocument(raw), leftMark.id));
  });

  it("leaves a merged mark exactly as the edit left it when its atom has no single match", () => {
    const left = ring({ x: 200, y: 300 }, "charge");
    const right = ring({ x: 300, y: 250 }, undefined, left.document);
    const rightAtom = right.molecule.atoms[4];
    let marked = applyChargeToolAtNativeAtom(right.document, -1, { ...right.target, atomId: rightAtom.id });
    const from = atomPoint(left.molecule, left.target.atomId), to = atomPoint(right.molecule, rightAtom.id);
    const rightMark = marksOf(marked)[1];
    marked = moveMark(marked, rightMark.id, { x: to.x + (from.x - to.x) * 0.2, y: to.y + (from.y - to.y) * 0.2 },
      { anchor: { kind: "point", point: to }, atomAssociation: undefined });
    const merged = nativeFreeformSingleBondToolAtPoint(marked, left.molecule.id, left.target.atomId, to).document;
    // The absorbed atoms sit half a pixel from where they were: no position match, no guess.
    const molecule = moleculesOf(merged)[0];
    const raw = applyPatch(merged, { op: "updateObject", objectId: molecule.id, changes: {
      atoms: molecule.atoms.map((atom, index) => index >= 6 ? { ...atom, x: atom.x + 0.5 } : atom) } });
    expect(markById(clearElectronMarksOfNewBonds(marked, raw), rightMark.id)).toBe(markById(raw, rightMark.id));
  });

  it("chain tool off an atom", () => {
    const { document, molecule, target } = ring(undefined, "charge");
    const from = atomPoint(molecule, target.atomId);
    const raw = applyNativeChainTool(document, from, { x: from.x, y: from.y - 80 }, { objectId: molecule.id, atomId: target.atomId });
    expect(moleculesOf(raw)[0].atoms.length).toBeGreaterThan(7);
    expectCleared(document, raw, prepare(document, raw), [marksOf(document)[0].id]);
  });

  it("spiro ring placed on the charged atom: the sign leaves the new ring", () => {
    const { document, molecule, target } = ring(undefined, "charge");
    const { plan } = nativeTemplatePlacementResult(document, { point: atomPoint(molecule, target.atomId), target }, "cyclohexane");
    expect(plan?.kind).toBe("attach-atom");
    const raw = applyNativeTemplatePlacementPlan(document, plan!);
    expect(moleculesOf(raw)[0].atoms).toHaveLength(11);
    const committed = prepare(document, raw);
    expectCleared(document, raw, committed, [marksOf(document)[0].id]);
    // Outside both rings, and off every bond.
    const after = moleculesOf(committed)[0], mark = marksOf(committed)[0];
    for (const ids of new Set(smallestRingAtomIdsByBondId(after).values())) {
      expect(inside(center(mark), ids.map(id => atomPoint(after, id)))).toBe(false);
    }
    expect(after.bonds.some(bond => segmentHits(box(mark), atomPoint(after, bond.fromAtomId), atomPoint(after, bond.toAtomId)))).toBe(false);
  });

  it("ring hotkey on the charged atom", () => {
    const { document, target } = ring(undefined, "charge");
    const raw = nativeRingHotkeyAttachAtAtomTarget(document, target, "cyclohexane").document;
    expect(moleculesOf(raw)[0].atoms.length).toBeGreaterThan(6);
    const mark = marksOf(document)[0];
    expectCleared(document, raw, prepare(document, raw), coveredByNewStructure(document, raw, mark) ? [mark.id] : []);
  });

  it("ring fused on a bond of the charged atom", () => {
    const { document, molecule } = ring(undefined, "charge");
    const bond = molecule.bonds.find(candidate => candidate.fromAtomId === molecule.atoms[0].id || candidate.toAtomId === molecule.atoms[0].id)!;
    const a = atomPoint(molecule, bond.fromAtomId), b = atomPoint(molecule, bond.toAtomId);
    const mark = marksOf(document)[0];
    // The sign sits just outside the fused bond, where the new ring goes.
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, ringCenter = { x: 300, y: 300 };
    const out = { x: mid.x + (mid.x - ringCenter.x) * 0.6, y: mid.y + (mid.y - ringCenter.y) * 0.6 };
    const marked = moveMark(document, mark.id, out);
    const { plan } = nativeTemplatePlacementResult(marked, { point: out,
      target: { objectId: molecule.id, kind: "bond", bondId: bond.id, fromAtomId: bond.fromAtomId, toAtomId: bond.toAtomId, distanceToPointer: 0 } }, "cyclohexane");
    expect(plan?.kind).toBe("fuse-bond");
    const raw = applyNativeTemplatePlacementPlan(marked, plan!);
    expect(moleculesOf(raw)[0].atoms).toHaveLength(10);
    expectCleared(marked, raw, prepare(marked, raw), [mark.id]);
  });

  it("a neighbour's mark close to the new bond keeps its place and its own atom", () => {
    const { before, molecule, target } = bondClick();
    const neighbour = molecule.atoms[1];
    let marked = applyChargeToolAtNativeAtom(before, { kind: "radical-dot" }, { ...target, atomId: neighbour.id });
    const radical = marksOf(marked).find(mark => mark.markKind === "radical-dot")!;
    const a = atomPoint(molecule, target.atomId);
    marked = selectDocumentObjects(moveMark(marked, radical.id, { x: a.x + 13, y: a.y - 9 }), marked.pages[0].id, [molecule.id]);
    expect(owners(marked)[radical.id]).toBe(`C@${key(atomPoint(molecule, neighbour.id))}`);
    const raw = nativeSingleBondToolAtPoint(marked, a).document;
    expect(moleculesOf(raw)[0].atoms).toHaveLength(7);
    const committed = prepare(marked, raw);
    expectCleared(marked, raw, committed, [marksOf(before)[0].id]);
    expect(markById(committed, radical.id)).toMatchObject({ x: markById(raw, radical.id).x, y: markById(raw, radical.id).y });
  });

  it("a clear mark does not move", () => {
    const { document, target } = ring(undefined, "charge");
    const mark = marksOf(document)[0];
    const marked = moveMark(document, mark.id, { x: 120, y: 120 }, { atomAssociation: "explicit" });
    const raw = nativeSingleBondToolAtPoint(marked, atomPoint(moleculesOf(marked)[0], target.atomId)).document;
    expect(markById(clearElectronMarksOfNewBonds(marked, raw), mark.id)).toBe(markById(raw, mark.id));
    expectCleared(marked, raw, prepare(marked, raw), []);
  });

  it("finds nothing more after a route that already cleared its marks (label, bond hotkey)", () => {
    const { document, target } = ring(undefined, "charge");
    for (const result of [commitNativeAtomLabelTarget(document, target, "OMe", { literal: true }).document,
      nativeSingleBondHotkeyAtAtomTarget(document, target).document]) {
      expect(markById(result, marksOf(document)[0].id)).not.toEqual(marksOf(document)[0]);
      expect(clearElectronMarksOfNewBonds(document, result)).toBe(result);
    }
  });

  it("returns the edit unchanged when the page has no marks", () => {
    const { document, molecule, target } = ring();
    const raw = nativeSingleBondToolAtPoint(document, atomPoint(molecule, target.atomId)).document;
    expect(clearElectronMarksOfNewBonds(document, raw)).toBe(raw);
  });

  it("applies only to structure edits", () => {
    const { before, raw } = bondClick();
    expect(clearElectronMarksOfNewBondsForCommit(before, raw, { kind: "exempt", reason: "plugin write" })).toBe(raw);
    expect(clearElectronMarksOfNewBondsForCommit(before, raw, { kind: "preserve" })).toBe(raw);
    expect(clearElectronMarksOfNewBondsForCommit(before, raw, policy)).not.toBe(raw);
  });
});
