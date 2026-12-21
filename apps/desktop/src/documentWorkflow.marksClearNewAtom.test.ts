import { describe, expect, it } from "vitest";
import { applyPatch, type ChemDraftDocument, type ElectronMarkObject, type MoleculeObject } from "@chemdraft/chem-core";
import { atomLabelGlyphBounds, atomLabelInkBoxes, distanceToSegment, electronMarkInkRadius, electronMarkOwnLeadMarginPx, planMoleculeAtomLabels,
  planPageSvgRender, transformPointForObject, type PageSvgFragment } from "@chemdraft/layout-engine";
import { applyChargeToolAtNativeAtom, commitNativeAtomLabelTarget, createPhase4Document, insertNativeSingleBondMolecule, insertNativeTemplateMolecule, nativeAtomSproutHotkeyTarget, nativeCarbonylHotkeyAtAtomTarget, nativeSingleBondHotkeyAtAtomTarget, normalizeCommittedDocument } from "./documentWorkflow";
import { nativeFragmentSproutTarget } from "./sproutHotkeys";

function fixture(point = { x: 300, y: 300 }) {
  const document = insertNativeTemplateMolecule(createPhase4Document(), point, "cyclohexane");
  const molecule = document.pages[0].objects.find((o): o is MoleculeObject => o.type === "molecule")!;
  const target = { objectId: molecule.id, kind: "atom" as const, atomId: molecule.atoms[0].id, distanceToPointer: 0 };
  return { document, molecule, target };
}
function markOf(document: ChemDraftDocument) {
  return document.pages[0].objects.find((o): o is ElectronMarkObject => o.type === "electron-mark")!;
}
describe("marks clear new neighbors", () => {
  it.each([0, 1])("clears a charge on chain atom %i", index => {
    const seed = insertNativeSingleBondMolecule(createPhase4Document(), { x: 300, y: 300 });
    const molecule = seed.pages[0].objects.find((o): o is MoleculeObject => o.type === "molecule")!;
    const ringTarget = { objectId: molecule.id, kind: "atom" as const, atomId: molecule.atoms[0].id, distanceToPointer: 0 };
    const chain = nativeSingleBondHotkeyAtAtomTarget(seed, ringTarget).document;
    const grown = chain.pages[0].objects.find((o): o is MoleculeObject => o.type === "molecule")!;
    expect(grown.atoms).toHaveLength(3);
    const target = { ...ringTarget, atomId: grown.atoms[index === 0 ? 2 : 0].id };
    const marked = applyChargeToolAtNativeAtom(chain, 1, target);
    const result = index === 0 ? nativeSingleBondHotkeyAtAtomTarget(marked, target).document
      : commitNativeAtomLabelTarget(marked, target, "OMe", { literal: true }).document;
    expect([markOf(result).x, markOf(result).y]).not.toEqual([markOf(marked).x, markOf(marked).y]);
  });
  it("keeps two marks from overlapping after attachment", () => {
    const { document, target } = fixture();
    const charged = applyChargeToolAtNativeAtom(document, 1, target);
    const marked = applyChargeToolAtNativeAtom(charged, { kind: "radical-dot" }, target);
    const result = commitNativeAtomLabelTarget(marked, target, "OMe", { literal: true }).document;
    const marks = result.pages[0].objects.filter((o): o is ElectronMarkObject => o.type === "electron-mark");
    expect(marks).toHaveLength(2);
    const [a, b] = marks;
    expect(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y).toBe(true);
  });
  it.each(["radical-dot", "lone-pair"] as const)("clears an overlapping %s", kind => {
    const { document, target } = fixture();
    const charged = applyChargeToolAtNativeAtom(document, 1, target);
    const charge = markOf(charged);
    let marked = applyChargeToolAtNativeAtom(document, { kind }, target);
    const mark = markOf(marked);
    marked = applyPatch(marked, { op: "updateObject", objectId: mark.id, changes: { x: charge.x, y: charge.y } });
    const result = commitNativeAtomLabelTarget(marked, target, "OMe", { literal: true }).document;
    expect([markOf(result).x, markOf(result).y]).not.toEqual([charge.x, charge.y]);
    expect(markOf(result).anchor).toEqual(mark.anchor);
  });
  it("keeps an already clear, user-moved mark in place", () => {
    const { document, target } = fixture();
    const marked = applyChargeToolAtNativeAtom(document, 1, target);
    const mark = markOf(marked);
    const moved = applyPatch(marked, { op: "updateObject", objectId: mark.id, changes: { x: 100, y: 100 } });
    const result = commitNativeAtomLabelTarget(moved, target, "OMe", { literal: true }).document;
    expect(markOf(result)).toEqual(markOf(moved));
  });
  it("adds an unmarked substituent without adding marks", () => {
    const { document, molecule, target } = fixture();
    const result = commitNativeAtomLabelTarget(document, target, "OMe", { literal: true }).document;
    expect(result.pages[0].objects.filter(o => o.type === "electron-mark")).toHaveLength(0);
    expect((result.pages[0].objects.find(o => o.id === molecule.id) as MoleculeObject).atoms).toHaveLength(7);
  });
  it.each(["label", "single", "methylidene"] as const)("moves the charge for %s and preserves its owner", route => {
    const { document, molecule, target } = fixture();
    const marked = applyChargeToolAtNativeAtom(document, 1, target);
    const before = markOf(marked);
    const result = route === "label" ? commitNativeAtomLabelTarget(marked, target, "OMe", { literal: true }).document
      : route === "single" ? nativeSingleBondHotkeyAtAtomTarget(marked, target).document
      : nativeAtomSproutHotkeyTarget(marked, target, "methylidene").document;
    const mark = markOf(result);
    const next = result.pages[0].objects.find((o): o is MoleculeObject => o.type === "molecule")!;
    expect(next.atoms).toHaveLength(molecule.atoms.length + 1);
    expect([mark.x, mark.y]).not.toEqual([before.x, before.y]);
    expect(mark).toMatchObject({ id: before.id, anchor: before.anchor, charge: before.charge, style: before.style });
    // The moved sign leads its own atom by the margin (13.5 / 19.2 px), so no owner is stored.
    const owner = next.atoms.find(a => a.id === target.atomId)!;
    const centre = { x: mark.x + mark.width / 2, y: mark.y + mark.height / 2 };
    const at = (atom: typeof owner) => { const p = transformPointForObject(next, atom); return Math.hypot(p.x - centre.x, p.y - centre.y); };
    const nearestOther = Math.min(...next.atoms.filter(a => a.id !== owner.id).map(at));
    expect(nearestOther - at(owner)).toBeGreaterThanOrEqual(electronMarkOwnLeadMarginPx(next, owner.id));
    expect(mark.atomAssociation).toBeUndefined();
    if (route === "label") {
      const plan = planMoleculeAtomLabels(next).find(p => p.atom.id === next.atoms.at(-1)!.id)!;
      const glyph = atomLabelGlyphBounds(plan);
      const left = plan.anchor.x + glyph.x, top = plan.anchor.y + glyph.y;
      expect(mark.x + mark.width <= left || mark.x >= left + glyph.width || mark.y + mark.height <= top || mark.y >= top + glyph.height).toBe(true);
    }
    const normalized = normalizeCommittedDocument(result);
    const saved = normalized.pages[0].objects.find((o): o is MoleculeObject => o.type === "molecule")!;
    expect(saved.atoms.find(a => a.id === target.atomId)).toMatchObject({ formalCharge: 1, markCharge: 1 });
    expect(saved.atoms.at(-1)!.formalCharge).toBe(0);
  });
});

type Route = "label" | "single" | "methylidene";
function edit(document: ChemDraftDocument, target: ReturnType<typeof fixture>["target"], route: Route) {
  return route === "label" ? commitNativeAtomLabelTarget(document, target, "OMe", { literal: true }).document
    : route === "single" ? nativeSingleBondHotkeyAtAtomTarget(document, target).document
    : nativeAtomSproutHotkeyTarget(document, target, "methylidene").document;
}
function moleculeOf(document: ChemDraftDocument) {
  return document.pages[0].objects.find((o): o is MoleculeObject => o.type === "molecule")!;
}
function expectChemistryPreserved(beforeDocument: ChemDraftDocument, afterDocument: ChemDraftDocument) {
  const before = moleculeOf(normalizeCommittedDocument(beforeDocument));
  const after = moleculeOf(normalizeCommittedDocument(afterDocument));
  for (const atom of before.atoms) {
    const actual = after.atoms.find(a => a.id === atom.id)!;
    expect([actual.formalCharge, actual.markCharge ?? 0, actual.markRadicals ?? 0]).toEqual([atom.formalCharge, atom.markCharge ?? 0, atom.markRadicals ?? 0]);
  }
  for (const atom of after.atoms.filter(a => !before.atoms.some(b => b.id === a.id))) {
    expect([atom.formalCharge, atom.markCharge ?? 0, atom.markRadicals ?? 0]).toEqual([0, 0, 0]);
  }
}

describe("ownership across new neighbors", () => {
  it.each(["bond", "object"] as const)("preserves a legacy %s anchor's chemistry", kind => {
    const { document, molecule, target } = fixture();
    const charged = applyChargeToolAtNativeAtom(document, 1, target);
    const mark = markOf(charged);
    const anchor = kind === "bond" ? { kind: "bond" as const, objectId: molecule.id, bondId: molecule.bonds[0].id }
      : { kind: "object" as const, objectId: molecule.id };
    const marked = applyPatch(charged, { op: "updateObject", objectId: mark.id, changes: { anchor, atomAssociation: undefined } });
    const result = commitNativeAtomLabelTarget(marked, target, "OMe", { literal: true }).document;
    expect([markOf(result).x, markOf(result).y]).not.toEqual([mark.x, mark.y]);
    expectChemistryPreserved(marked, result);
  });
  it.each(["carbonyl", "alkyne", "phenyl"] as const)("clears and preserves charge for %s", route => {
    const { document, target } = fixture();
    const marked = applyChargeToolAtNativeAtom(document, 1, target);
    const result = route === "carbonyl" ? nativeCarbonylHotkeyAtAtomTarget(marked, target).document
      : nativeFragmentSproutTarget(marked, target, route).document;
    expect(moleculeOf(result).atoms.length).toBeGreaterThan(moleculeOf(marked).atoms.length);
    expect([markOf(result).x, markOf(result).y]).not.toEqual([markOf(marked).x, markOf(marked).y]);
    expectChemistryPreserved(marked, result);
  });
  it("preserves charge beside a large lone-pair frame", () => {
    const { document, target } = fixture();
    const charged = applyChargeToolAtNativeAtom(document, 1, target);
    const pairAdded = applyChargeToolAtNativeAtom(charged, { kind: "lone-pair" }, target);
    const pair = pairAdded.pages[0].objects.find((o): o is ElectronMarkObject => o.type === "electron-mark" && o.markKind === "lone-pair")!;
    const marked = applyPatch(pairAdded, { op: "updateObject", objectId: pair.id, changes: { width: 60, height: 60 } });
    const result = commitNativeAtomLabelTarget(marked, target, "OMe", { literal: true }).document;
    expectChemistryPreserved(marked, result);
  });
  it("does not let a new atom capture a previously floating mark", () => {
    const { document, target } = fixture();
    const charged = applyChargeToolAtNativeAtom(document, 1, target);
    const mark = markOf(charged);
    const initial = commitNativeAtomLabelTarget(document, target, "OMe", { literal: true }).document;
    const added = moleculeOf(initial).atoms.at(-1)!;
    const floating = applyPatch(charged, { op: "updateObject", objectId: mark.id, changes: {
      x: added.x - mark.width / 2, y: added.y - mark.height / 2,
      anchor: { kind: "point", point: { x: added.x, y: added.y } }, atomAssociation: "explicit"
    } });
    const result = commitNativeAtomLabelTarget(floating, target, "OMe", { literal: true }).document;
    expect(markOf(result)).toEqual(markOf(floating));
    expectChemistryPreserved(floating, result);
  });
  it("clears a new bond to an existing atom", () => {
    const { document, molecule, target } = fixture();
    const charged = applyChargeToolAtNativeAtom(document, 1, target);
    const mark = markOf(charged);
    const a = molecule.atoms[0], b = molecule.atoms[2];
    const center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const marked = applyPatch(charged, { op: "updateObject", objectId: mark.id, changes: { x: center.x - mark.width / 2, y: center.y - mark.height / 2 } });
    const result = nativeSingleBondHotkeyAtAtomTarget(marked, target, { newAtomPoint: b, targetAtomId: b.id, direction: { x: 1, y: 0 } }).document;
    expect(moleculeOf(result).bonds).toHaveLength(molecule.bonds.length + 1);
    expect([markOf(result).x, markOf(result).y]).not.toEqual([markOf(marked).x, markOf(marked).y]);
    expectChemistryPreserved(marked, result);
  });
});
function frame(mark: ElectronMarkObject) {
  const angle = mark.rotation * Math.PI / 180;
  const hw = (Math.abs(Math.cos(angle)) * mark.width + Math.abs(Math.sin(angle)) * mark.height) / 2;
  const hh = (Math.abs(Math.sin(angle)) * mark.width + Math.abs(Math.cos(angle)) * mark.height) / 2;
  const x = mark.x + mark.width / 2, y = mark.y + mark.height / 2;
  return { left: x - hw, right: x + hw, top: y - hh, bottom: y + hh };
}
function clearOfAdded(before: MoleculeObject, after: MoleculeObject, mark: ElectronMarkObject) {
  const box = frame(mark);
  const old = new Set(before.atoms.map(a => a.id));
  const added = new Set(after.atoms.filter(a => !old.has(a.id)).map(a => a.id));
  expect(added.size).toBeGreaterThan(0);
  for (const atom of after.atoms.filter(a => added.has(a.id))) {
    const p = transformPointForObject(after, atom);
    expect(p.x < box.left || p.x > box.right || p.y < box.top || p.y > box.bottom).toBe(true);
  }
  for (const plan of planMoleculeAtomLabels(after).filter(p => added.has(p.atom.id))) {
    const glyph = atomLabelGlyphBounds(plan);
    const corners = [0, 1].flatMap(u => [0, 1].map(v => transformPointForObject(after, { x: plan.anchor.x + glyph.x + u * glyph.width, y: plan.anchor.y + glyph.y + v * glyph.height })));
    expect(Math.max(...corners.map(p => p.x)) <= box.left || Math.min(...corners.map(p => p.x)) >= box.right || Math.max(...corners.map(p => p.y)) <= box.top || Math.min(...corners.map(p => p.y)) >= box.bottom).toBe(true);
  }
  for (const bond of after.bonds.filter(b => added.has(b.fromAtomId) || added.has(b.toAtomId))) {
    const a = transformPointForObject(after, after.atoms.find(atom => atom.id === bond.fromAtomId)!);
    const b = transformPointForObject(after, after.atoms.find(atom => atom.id === bond.toAtomId)!);
    let lo = 0, hi = 1;
    for (const [start, delta, min, max] of [[a.x, b.x - a.x, box.left, box.right], [a.y, b.y - a.y, box.top, box.bottom]]) {
      if (Math.abs(delta) < 1e-10) { if (start < min || start > max) { lo = 1; hi = 0; break; } }
      else { const t = [(min - start) / delta, (max - start) / delta]; lo = Math.max(lo, Math.min(...t)); hi = Math.min(hi, Math.max(...t)); }
    }
    expect(lo > hi).toBe(true);
  }
}

/** Distance from `point` to a drawn bond part's ink: below zero inside a filled part. */
function inkDistance(point: { x: number; y: number }, part: { points: { x: number; y: number }[]; closed: boolean; halfWidth: number }) {
  const { points } = part;
  if (part.closed) {
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const a = points[i]!, b = points[j]!;
      if ((a.y > point.y) !== (b.y > point.y) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
    }
    if (inside) return -1;
  }
  let least = Infinity;
  const count = part.closed ? points.length : points.length - 1;
  for (let i = 0; i < count; i++) least = Math.min(least, distanceToSegment(point, points[i]!, points[(i + 1) % points.length]!));
  return least - part.halfWidth;
}

/**
 * The mark's drawn ink (everything within `electronMarkInkRadius` of its centre) meets no added atom, no
 * added label's ink, and no added bond's drawn ink: every line the page renderer draws for it, at its
 * stroke width, read from the render plan (`planPageSvgRender`) of the edited page.
 */
function inkClearOfAdded(before: MoleculeObject, document: ChemDraftDocument, mark: ElectronMarkObject) {
  const after = moleculeOf(document);
  const centre = { x: mark.x + mark.width / 2, y: mark.y + mark.height / 2 }, reach = electronMarkInkRadius(mark);
  const old = new Set(before.atoms.map(a => a.id));
  const added = new Set(after.atoms.filter(a => !old.has(a.id)).map(a => a.id));
  expect(added.size).toBeGreaterThan(0);
  for (const atom of after.atoms.filter(a => added.has(a.id))) {
    const p = transformPointForObject(after, atom);
    expect(Math.hypot(p.x - centre.x, p.y - centre.y)).toBeGreaterThan(reach);
  }
  for (const plan of planMoleculeAtomLabels(after).filter(p => added.has(p.atom.id))) {
    for (const box of atomLabelInkBoxes(plan)) {
      const corners = [0, 1].flatMap(u => [0, 1].map(v => transformPointForObject(after,
        { x: plan.anchor.x + box.x + u * box.width, y: plan.anchor.y + box.y + v * box.height })));
      const xs = corners.map(p => p.x), ys = corners.map(p => p.y);
      const dx = Math.max(Math.min(...xs) - centre.x, 0, centre.x - Math.max(...xs));
      const dy = Math.max(Math.min(...ys) - centre.y, 0, centre.y - Math.max(...ys));
      expect(Math.hypot(dx, dy), `mark ink meets the label of ${plan.atom.id}`).toBeGreaterThan(reach);
    }
  }
  const newBondIds = new Set(after.bonds.filter(b => added.has(b.fromAtomId) || added.has(b.toAtomId)).map(b => b.id));
  expect(newBondIds.size).toBeGreaterThan(0);
  const parts: { bondId: string; points: { x: number; y: number }[]; closed: boolean; halfWidth: number }[] = [];
  const walk = (fragment: PageSvgFragment) => {
    if (fragment.kind !== "element") return;
    const attrs = fragment.attrs;
    const bondId = String(attrs["data-bond-id"] ?? "");
    if (String(attrs.class ?? "").split(" ").includes("native-bond-line") && newBondIds.has(bondId)) {
      const halfWidth = attrs.stroke === undefined || attrs.stroke === "none" ? 0 : Number(attrs["stroke-width"]) / 2;
      if (fragment.tag === "line") {
        parts.push({ bondId, closed: false, halfWidth, points: [{ x: Number(attrs.x1), y: Number(attrs.y1) }, { x: Number(attrs.x2), y: Number(attrs.y2) }] });
      } else if (fragment.tag === "polygon") {
        parts.push({ bondId, closed: true, halfWidth, points: String(attrs.points).trim().split(/\s+/).map(pair => {
          const [x, y] = pair.split(",").map(Number);
          return { x: x!, y: y! };
        }) });
      } else {
        throw new Error(`unexpected bond fragment ${fragment.tag}`);
      }
    }
    fragment.children.forEach(walk);
  };
  planPageSvgRender(document.pages[0]).fragments.forEach(walk);
  // Every new bond is drawn, and the oracle reads each of its lines.
  expect(new Set(parts.map(part => part.bondId))).toEqual(newBondIds);
  for (const part of parts) expect(inkDistance(centre, part), `mark ink meets bond ${part.bondId}`).toBeGreaterThan(reach);
}

describe("new-neighbor mark and chemistry contract", () => {
  it.each((["charge", "radical-dot", "lone-pair"] as const).flatMap(kind => (["label", "single", "methylidene"] as const).map(route => [kind, route] as const)))("preserves %s chemistry and clears geometry for %s", (kind, route) => {
    const { document, molecule, target } = fixture();
    const charge = markOf(applyChargeToolAtNativeAtom(document, 1, target));
    let marked = applyChargeToolAtNativeAtom(document, kind === "charge" ? 1 : { kind }, target);
    const originalMark = markOf(marked);
    marked = applyPatch(marked, { op: "updateObject", objectId: originalMark.id, changes: { x: charge.x, y: charge.y } });
    const before = moleculeOf(normalizeCommittedDocument(marked));
    const result = edit(marked, target, route);
    const moved = markOf(result);
    expect([moved.x, moved.y, moved.rotation]).not.toEqual([markOf(marked).x, markOf(marked).y, markOf(marked).rotation]);
    expect(moved.anchor).toEqual(originalMark.anchor);
    const after = moleculeOf(normalizeCommittedDocument(result));
    for (const atom of before.atoms) {
      const saved = after.atoms.find(a => a.id === atom.id)!;
      expect([saved.formalCharge, saved.markCharge ?? 0, saved.markRadicals ?? 0]).toEqual([atom.formalCharge, atom.markCharge ?? 0, atom.markRadicals ?? 0]);
    }
    for (const atom of after.atoms.filter(a => !before.atoms.some(b => b.id === a.id))) {
      expect([atom.formalCharge, atom.markCharge ?? 0, atom.markRadicals ?? 0]).toEqual([0, 0, 0]);
    }
    // Both changes are present in the single returned document used by the history commit.
    expect(moleculeOf(result).atoms).toHaveLength(molecule.atoms.length + 1);
    clearOfAdded(molecule, moleculeOf(result), moved);
  });

  it("clears both branches of a gem-dimethyl sprout", () => {
    const { document, molecule, target } = fixture();
    const marked = applyChargeToolAtNativeAtom(document, 1, target);
    const outcome = nativeAtomSproutHotkeyTarget(marked, target, "gemDimethyl");
    expect(outcome.refusal).toBeUndefined();
    expect(moleculeOf(outcome.document).atoms.length - molecule.atoms.length).toBe(2);
    expect([markOf(outcome.document).x, markOf(outcome.document).y]).not.toEqual([markOf(marked).x, markOf(marked).y]);
    clearOfAdded(molecule, moleculeOf(outcome.document), markOf(outcome.document));
  });

  it("keeps the moved mark on the page near a corner", () => {
    const { document, molecule, target } = fixture({ x: 40, y: 40 });
    const marked = applyChargeToolAtNativeAtom(document, 1, target);
    const result = edit(marked, target, "label");
    expect(moleculeOf(result).atoms).toHaveLength(molecule.atoms.length + 1);
    expect([markOf(result).x, markOf(result).y]).not.toEqual([markOf(marked).x, markOf(marked).y]);
    const box = frame(markOf(result)), page = result.pages[0];
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.top).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(page.width);
    expect(box.bottom).toBeLessThanOrEqual(page.height);
    // Its drawn ink clears the new atom, label and bond as drawn (near its atom, a charge's 18 px frame,
    // unlike its ink, can reach over the new label's glyph box or a bond's centre line).
    inkClearOfAdded(molecule, result, markOf(result));
  });

  it("does not move a mark owned by another atom", () => {
    const { document, molecule, target } = fixture();
    const other = { ...target, atomId: molecule.atoms[2].id };
    const first = applyChargeToolAtNativeAtom(document, 1, target);
    const marked = applyChargeToolAtNativeAtom(first, { kind: "radical-dot" }, other);
    const otherMark = marked.pages[0].objects.find((o): o is ElectronMarkObject => o.type === "electron-mark" && o.anchor.kind === "atom" && o.anchor.atomId === other.atomId)!;
    expect(otherMark).toBeDefined();
    const result = edit(marked, target, "label");
    expect(moleculeOf(result).atoms).toHaveLength(molecule.atoms.length + 1);
    expect(result.pages[0].objects.find(o => o.id === otherMark.id)).toEqual(otherMark);
  });
});
