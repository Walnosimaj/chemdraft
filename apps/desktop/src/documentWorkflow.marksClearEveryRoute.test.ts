// The commit step's before/after mark clearing (`clearElectronMarksOfNewBonds`), as `prepareDocumentCommit`
// applies it to every structure edit: the Bond tool (click, and drags to empty space, to an atom of the same
// molecule and to another molecule), the chain tool, ring placement (spiro and fused) and ring hotkeys.
import { describe, expect, it } from "vitest";
import { Molecule } from "openchemlib";
import { applyPatch, type ChemDraftDocument, type ElectronMarkObject, type MoleculeObject } from "@chemdraft/chem-core";
import { committedElectronMarkAssignments } from "@chemdraft/document-workflow-core";
import { distanceToSegment, electronMarkAssociationRadiusPx, electronMarkInkRadius, electronMarkPlacementReachPx, smallestRingAtomIdsByBondId,
  transformPointForObject } from "@chemdraft/layout-engine";
import { plannedBondStrokes } from "../../../packages/layout-engine/src/chargeSignBondInk.fixture";
import { signLabelGlyphInkGap } from "../../../packages/layout-engine/src/chargeSignLabelGlyphInk.fixture";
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
/**
 * A charge sign judged by its drawn ink (`electronMarkInkRadius` about its centre), as
 * packages/layout-engine/src/chargeMarkClearLead.test.ts judges it: its centre outside every ring of the
 * committed molecule, its ink more than clear of every drawn bond line and a pixel clear of every label's
 * glyph ink, its centre within the association radius of `atomId` (`electronMarkPlacementReachPx`), and the
 * mark anchored to that atom and given to it by the commit rule.
 */
function expectSignInkClear(committed: ChemDraftDocument, mark: ElectronMarkObject, moleculeId: string, atomId: string) {
  const molecule = moleculesOf(committed).find(candidate => candidate.id === moleculeId)!;
  const centre = center(mark), reach = electronMarkInkRadius(mark), atom = atomPoint(molecule, atomId);
  const rings = new Set(smallestRingAtomIdsByBondId(molecule).values());
  expect(rings.size).toBeGreaterThan(0);
  for (const ids of rings) expect(inside(centre, ids.map(id => atomPoint(molecule, id))), `inside ring ${ids.join(" ")}`).toBe(false);
  const strokes = plannedBondStrokes(molecule);
  expect(strokes.length).toBeGreaterThanOrEqual(molecule.bonds.length);
  for (const stroke of strokes) {
    const gap = distanceToSegment(centre, { x: stroke.x1, y: stroke.y1 }, { x: stroke.x2, y: stroke.y2 }) - stroke.width / 2;
    expect(gap, `ink meets bond ${stroke.bondId}`).toBeGreaterThan(reach);
  }
  expect(signLabelGlyphInkGap([molecule], centre, reach), "ink meets a label").toBeGreaterThanOrEqual(1);
  expect(Math.hypot(centre.x - atom.x, centre.y - atom.y)).toBeLessThanOrEqual(electronMarkPlacementReachPx(molecule));
  expect(electronMarkPlacementReachPx(molecule)).toBeLessThan(electronMarkAssociationRadiusPx(molecule));
  expect(mark.anchor).toMatchObject({ kind: "atom", objectId: moleculeId, atomId });
  expect(committedElectronMarkAssignments(committed.pages[0]).anchorByMarkId.get(mark.id)).toEqual({ objectId: moleculeId, atomId });
}
const canonical = (molecule: MoleculeObject) => Molecule.fromSmiles(nativeSingleBondGraphSmiles(molecule.atoms, molecule.bonds)).toIsomericSmiles();

/**
 * The contract every route keeps: the marks that were covered move clear, nothing else moves, every mark keeps
 * its owner and no chemistry changes. "Clear" is judged by the mark's whole frame, or with `clearBy: "ink"` by
 * its drawn ink alone (`expectSignInkClear`), where the frame cannot fit within the association radius.
 */
function expectCleared(before: ChemDraftDocument, raw: ChemDraftDocument, committed: ChemDraftDocument, movedIds: readonly string[],
  clearBy: "frame" | "ink" = "frame") {
  for (const mark of marksOf(raw)) {
    const after = markById(committed, mark.id);
    if (clearBy === "frame") expect(coveredByNewStructure(before, raw, after), `${mark.id} is clear`).toBe(false);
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

/**
 * A charged cyclohexane (+1 on its top atom) and, up and to the right, a second cyclohexane with
 * a stored `rotation` whose atom 4 carries a -1. Its sign sits on the way to the first molecule, where
 * a bond between them will run; with `legacy`, it is a floating sign that belongs to its atom by
 * position only.
 */
function mergeFixture(rotation: number, anchor: "atom" | "legacy") {
  const first = ring({ x: 200, y: 300 }, "charge");
  const second = ring({ x: 300, y: 250 }, undefined, first.document);
  let marked = applyPatch(second.document, { op: "updateObject", objectId: second.molecule.id, changes: { rotation } });
  const right = moleculesOf(marked).find(molecule => molecule.id === second.molecule.id)!;
  const rightAtomIndex = 4;
  marked = applyChargeToolAtNativeAtom(marked, -1, { ...second.target, atomId: right.atoms[rightAtomIndex]!.id });
  const left = moleculesOf(marked)[0]!;
  const leftMark = marksOf(marked)[0]!, rightMark = marksOf(marked)[1]!;
  const from = atomPoint(left, left.atoms[0]!.id), to = atomPoint(right, right.atoms[rightAtomIndex]!.id);
  marked = moveMark(marked, rightMark.id, { x: to.x + (from.x - to.x) * 0.2, y: to.y + (from.y - to.y) * 0.2 },
    anchor === "legacy" ? { anchor: { kind: "point", point: to }, atomAssociation: undefined } : {});
  // The sign's atom, as the commit reads it: atom 4, except that a floating sign beside a turned
  // molecule is read against the atoms' stored (unturned) places.
  const owner = committedElectronMarkAssignments(marked.pages[0]).anchorByMarkId.get(rightMark.id);
  const ownerIndex = right.atoms.findIndex(atom => owner?.objectId === right.id && atom.id === owner.atomId);
  if (anchor === "atom" || rotation === 0) expect(ownerIndex).toBe(rightAtomIndex);
  expect(ownerIndex).toBeGreaterThanOrEqual(0);
  expect(moleculesOf(normalizeCommittedDocument(marked)).find(molecule => molecule.id === right.id)!.atoms
    .map(atom => atom.formalCharge ?? 0)).toEqual(right.atoms.map((_, index) => index === ownerIndex ? -1 : 0));
  return { marked, left, right, rightAtomIndex, ownerIndex, leftMark, rightMark };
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

  it.each([[0, "atom"], [0, "legacy"], [180, "atom"], [180, "legacy"]] as const)(
    "Bond tool drag to another charged molecule with rotation %i (%s-anchored mark): the charge stays on its own atom", (rotation, anchor) => {
      const { marked, left, right, rightAtomIndex, ownerIndex, rightMark, leftMark } = mergeFixture(rotation, anchor);
      const to = atomPoint(right, right.atoms[rightAtomIndex]!.id);
      const raw = nativeFreeformSingleBondToolAtPoint(marked, left.id, left.atoms[0]!.id, to).document;
      const host = moleculesOf(raw)[0]!;
      expect(moleculesOf(raw)).toHaveLength(1);
      // `mergeNativeMoleculeObjects` appends the absorbed atoms after the host's, in their order.
      const absorbedAtom = host.atoms[left.atoms.length + ownerIndex]!.id;
      if (anchor === "atom") expect(markById(raw, rightMark.id).anchor).toEqual({ kind: "atom", objectId: host.id, atomId: absorbedAtom });
      const committed = prepare(marked, raw);
      const assignments = committedElectronMarkAssignments(committed.pages[0]).anchorByMarkId;
      expect(assignments.get(rightMark.id)).toEqual({ objectId: host.id, atomId: absorbedAtom });
      expect(assignments.get(leftMark.id)).toEqual({ objectId: host.id, atomId: left.atoms[0]!.id });
      const charges = moleculesOf(committed)[0]!.atoms.map(atom => atom.formalCharge ?? 0);
      expect(charges).toEqual(host.atoms.map((_, index) => index === 0 ? 1 : index === left.atoms.length + ownerIndex ? -1 : 0));
      expect(prepare(marked, committed)).toEqual(committed);
    });

  it.each(["element", "isotope", "bond order", "atom count", "remapped anchor"] as const)(
    "leaves a merged molecule's marks exactly as the edit left them when the merge order disagrees (%s)", tamper => {
      const { marked, left, right, rightAtomIndex, rightMark } = mergeFixture(0, tamper === "remapped anchor" ? "atom" : "legacy");
      const to = atomPoint(right, right.atoms[rightAtomIndex]!.id);
      const merged = nativeFreeformSingleBondToolAtPoint(marked, left.id, left.atoms[0]!.id, to).document;
      const host = moleculesOf(merged)[0]!, first = left.atoms.length;
      // The untampered merge pairs the molecule and moves the covered sign.
      expect(markById(clearElectronMarksOfNewBonds(marked, merged), rightMark.id)).not.toEqual(markById(merged, rightMark.id));
      const other = host.atoms[first + 1]!;
      const absorbedBond = host.bonds.find(bond => bond.fromAtomId === other.id || bond.toAtomId === other.id)!;
      const raw = tamper === "remapped anchor"
        ? applyPatch(merged, { op: "updateObject", objectId: rightMark.id, changes: { anchor: { kind: "atom", objectId: host.id, atomId: other.id } } })
        : applyPatch(merged, { op: "updateObject", objectId: host.id, changes: tamper === "bond order"
          ? { bonds: host.bonds.map(bond => bond.id === absorbedBond.id ? { ...bond, order: "double" as const } : bond) }
          : { atoms: tamper === "atom count"
            ? [...host.atoms, { ...host.atoms.at(-1)!, id: "atom_extra", x: host.atoms.at(-1)!.x + 200 }]
            : host.atoms.map(atom => atom.id !== other.id ? atom : tamper === "element" ? { ...atom, element: "N" } : { ...atom, isotope: 13 }) } });
      expect(markById(clearElectronMarksOfNewBonds(marked, raw), rightMark.id)).toBe(markById(raw, rightMark.id));
    });

  it("chain tool off an atom", () => {
    const { document, molecule, target } = ring(undefined, "charge");
    const from = atomPoint(molecule, target.atomId);
    const raw = applyNativeChainTool(document, from, { x: from.x, y: from.y - 80 }, { objectId: molecule.id, atomId: target.atomId });
    expect(moleculesOf(raw)[0].atoms.length).toBeGreaterThan(7);
    expectCleared(document, raw, prepare(document, raw), [marksOf(document)[0].id]);
  });

  // A spiro centre leaves two 60° gaps between its rings. Within the association radius no 18 px frame fits
  // clear of both bonds of a gap, so the sign is judged by its ink, as on the canvas: out of both rings, ink
  // clear of every bond and label, within the radius and anchored to its atom.
  it("spiro ring placed on the charged atom: the sign leaves the new ring", () => {
    const { document, molecule, target } = ring(undefined, "charge");
    const { plan } = nativeTemplatePlacementResult(document, { point: atomPoint(molecule, target.atomId), target }, "cyclohexane");
    expect(plan?.kind).toBe("attach-atom");
    const raw = applyNativeTemplatePlacementPlan(document, plan!);
    expect(moleculesOf(raw)[0].atoms).toHaveLength(11);
    const committed = prepare(document, raw);
    expectCleared(document, raw, committed, [marksOf(document)[0].id], "ink");
    const mark = marksOf(committed)[0];
    expect(new Set(smallestRingAtomIdsByBondId(moleculesOf(committed)[0]).values()).size).toBe(2);
    expectSignInkClear(committed, mark, molecule.id, target.atomId);
  });

  it("ring hotkey on the charged atom", () => {
    const { document, molecule, target } = ring(undefined, "charge");
    const raw = nativeRingHotkeyAttachAtAtomTarget(document, target, "cyclohexane").document;
    expect(moleculesOf(raw)[0].atoms.length).toBeGreaterThan(6);
    const mark = marksOf(document)[0];
    const committed = prepare(document, raw);
    expectCleared(document, raw, committed, coveredByNewStructure(document, raw, mark) ? [mark.id] : [], "ink");
    expectSignInkClear(committed, markById(committed, mark.id), molecule.id, target.atomId);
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

  it("reads the earlier bonds a number of times in proportion to the molecule, not its square", () => {
    const reads = (length: number) => {
      // A chain of `length` carbons snaking across the page, its last atom charged; a Bond tool click there,
      // with the sign on the new bond (the charge tool's spot keeps clear of where the bond tool grows).
      const { document, molecule } = ring({ x: 60, y: 60 });
      const atoms = Array.from({ length }, (_, index) => {
        const row = Math.floor(index / 25), column = row % 2 ? 24 - index % 25 : index % 25;
        return { id: `atom_${String(index + 1).padStart(4, "0")}`, element: "C", x: 40 + column * 22, y: 40 + row * 22, formalCharge: 0 };
      });
      const bonds = atoms.slice(1).map((atom, index) => ({ id: `bond_${String(index + 1).padStart(4, "0")}`,
        fromAtomId: atoms[index]!.id, toAtomId: atom.id, order: "single" as const }));
      let chain = applyPatch(document, { op: "updateObject", objectId: molecule.id, changes: { atoms, bonds } });
      const last = { objectId: molecule.id, kind: "atom" as const, atomId: atoms.at(-1)!.id, distanceToPointer: 0 };
      chain = selectDocumentObjects(applyChargeToolAtNativeAtom(chain, 1, last), chain.pages[0].id, [molecule.id]);
      let raw = nativeSingleBondToolAtPoint(chain, atomPoint(moleculesOf(chain)[0]!, last.atomId)).document;
      expect(moleculesOf(raw)[0]!.bonds).toHaveLength(length);
      const grown = moleculesOf(raw)[0]!;
      const tip = grown.atoms.find(atom => !atoms.some(old => old.id === atom.id))!;
      const from = atomPoint(grown, last.atomId), to = atomPoint(grown, tip.id);
      const sign = chain.pages[0].objects.find((object): object is ElectronMarkObject => object.type === "electron-mark")!;
      const cover = (page: ChemDraftDocument) => applyPatch(page, { op: "updateObject", objectId: sign.id, changes: {
        x: (from.x + to.x) / 2 - sign.width / 2, y: (from.y + to.y) / 2 - sign.height / 2 } });
      chain = cover(chain);
      raw = cover(raw);
      let count = 0;
      const counted = new Proxy(moleculesOf(chain)[0]!.bonds, { get(target, property, receiver) {
        if (typeof property === "string" && /^\d+$/.test(property)) count += 1;
        return Reflect.get(target, property, receiver);
      } });
      const before = { ...chain, pages: [{ ...chain.pages[0], objects: chain.pages[0].objects.map(object =>
        object.id === molecule.id ? { ...object, bonds: counted } : object) }] };
      const cleared = clearElectronMarksOfNewBonds(before, raw);
      expect(cleared).not.toBe(raw);
      return count;
    };
    const small = reads(200), large = reads(800);
    expect(large).toBeLessThan(small * 4 * 1.5);
  });

  it("does no graph work when no mark belongs to the molecule that gained a bond", () => {
    const charged = ring({ x: 150, y: 150 }, "charge");
    const plain = ring({ x: 450, y: 450 }, undefined, charged.document);
    const raw = nativeSingleBondToolAtPoint(plain.document, atomPoint(plain.molecule, plain.target.atomId)).document;
    expect(moleculesOf(raw).find(molecule => molecule.id === plain.molecule.id)!.atoms).toHaveLength(7);
    let count = 0;
    const counted = new Proxy(plain.molecule.bonds, { get(target, property, receiver) {
      if (typeof property === "string" && /^\d+$/.test(property)) count += 1;
      return Reflect.get(target, property, receiver);
    } });
    const page = plain.document.pages[0];
    const before = { ...plain.document, pages: [{ ...page, objects: page.objects.map(object =>
      object.id === plain.molecule.id ? { ...object, bonds: counted } : object) }] };
    expect(clearElectronMarksOfNewBonds(before, raw)).toBe(raw);
    // Reading the page's mark owners passes over them once; the graph work would pass again.
    expect(count).toBeLessThanOrEqual(plain.molecule.bonds.length);
  });

  it("applies only to structure edits", () => {
    const { before, raw } = bondClick();
    expect(clearElectronMarksOfNewBondsForCommit(before, raw, { kind: "exempt", reason: "plugin write" })).toBe(raw);
    expect(clearElectronMarksOfNewBondsForCommit(before, raw, { kind: "preserve" })).toBe(raw);
    expect(clearElectronMarksOfNewBondsForCommit(before, raw, policy)).not.toBe(raw);
  });
});
