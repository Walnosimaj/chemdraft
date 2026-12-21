// @vitest-environment jsdom
// Through the real window (the commit funnel's `prepareDocumentCommit`): a bond, ring or chain drawn onto a
// charged atom moves the sign clear of the new structure, on its own atom, in one Undo step that restores the
// exact earlier document; a chain drag, and a held Bond tool drag, show the sign where the release puts it; a bond
// drawn to another charged molecule, turned or not, leaves its charge on its own atom.
import { describe, expect, it } from "vitest";
import { applyPatch, type ChemDraftDocument, type ElectronMarkObject, type MoleculeObject } from "@chemdraft/chem-core";
import { committedElectronMarkAssignments } from "@chemdraft/document-workflow-core";
import { distanceToSegment, electronMarkInkRadius, planPageSvgRender, transformPointForObject, type PageSvgFragment } from "@chemdraft/layout-engine";
import { applyChargeToolAtNativeAtom, createPhase4Document, insertNativeTemplateMolecule, normalizeCommittedDocument, selectDocumentObjects } from "./documentWorkflow";
import { withSessionHost } from "./testSupport/sessionAssertions";
import type { SessionHost } from "./testSupport/sessionDrivers";

const PLATFORMS = ["macos", "windows"] as const;

const moleculesOf = (document: ChemDraftDocument) =>
  document.pages[0].objects.filter((object): object is MoleculeObject => object.type === "molecule");
const markOf = (document: ChemDraftDocument) =>
  document.pages[0].objects.find((object): object is ElectronMarkObject => object.type === "electron-mark")!;
const center = (mark: ElectronMarkObject) => ({ x: mark.x + mark.width / 2, y: mark.y + mark.height / 2 });

/** A cyclohexane at (300, 300) whose top atom carries a +; nothing selected. */
function fixture() {
  let document = insertNativeTemplateMolecule(createPhase4Document("Marks clear new bonds"), { x: 300, y: 300 }, "cyclohexane");
  const molecule = moleculesOf(document)[0];
  const atom = molecule.atoms[0];
  document = applyChargeToolAtNativeAtom(document, 1, { objectId: molecule.id, kind: "atom", atomId: atom.id, distanceToPointer: 0 });
  document = normalizeCommittedDocument(selectDocumentObjects(document, document.pages[0].id, []));
  const { x, y } = transformPointForObject(molecule, atom);
  return { document, molecule, atom, point: { x, y } };
}

function segmentHitsMark(mark: ElectronMarkObject, a: { x: number; y: number }, b: { x: number; y: number }) {
  const c = center(mark);
  const box = { left: c.x - mark.width / 2, right: c.x + mark.width / 2, top: c.y - mark.height / 2, bottom: c.y + mark.height / 2 };
  let lo = 0, hi = 1;
  for (const [start, delta, min, max] of [[a.x, b.x - a.x, box.left, box.right], [a.y, b.y - a.y, box.top, box.bottom]]) {
    if (Math.abs(delta) < 1e-10) { if (start < min || start > max) return false; continue; }
    const t = [(min - start) / delta, (max - start) / delta];
    lo = Math.max(lo, Math.min(...t)); hi = Math.min(hi, Math.max(...t));
    if (lo > hi) return false;
  }
  return true;
}
function insidePolygon(point: { x: number; y: number }, polygon: readonly { x: number; y: number }[]) {
  let result = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i]!, b = polygon[j]!;
    if ((a.y > point.y) !== (b.y > point.y) && point.x <= ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) result = !result;
  }
  return result;
}

/**
 * How far the sign's drawn ink (`electronMarkInkRadius` about its centre) keeps from every bond's drawn ink, as
 * the page render plan draws each bond line (its stroke at full width).
 */
function markInkGapToBonds(document: ChemDraftDocument, mark: ElectronMarkObject): number {
  const c = center(mark), reach = electronMarkInkRadius(mark);
  let gap = Infinity;
  const walk = (fragment: PageSvgFragment) => {
    if (fragment.kind !== "element") return;
    const attrs = fragment.attrs;
    if (fragment.tag === "line" && String(attrs.class ?? "").split(" ").includes("native-bond-line")) {
      const half = attrs.stroke === undefined || attrs.stroke === "none" ? 0 : Number(attrs["stroke-width"]) / 2;
      gap = Math.min(gap, distanceToSegment(c, { x: Number(attrs.x1), y: Number(attrs.y1) }, { x: Number(attrs.x2), y: Number(attrs.y2) }) - half - reach);
    }
    fragment.children.forEach(walk);
  };
  planPageSvgRender(document.pages[0]).fragments.forEach(walk);
  return gap;
}

/**
 * The sign is off every bond (its 18 px frame; with `by: "ink"`, its drawn ink a pixel clear of every bond's
 * drawn ink), outside every new ring, still on its own atom, and the atom keeps its +1.
 */
function expectClearOnItsAtom(document: ChemDraftDocument, moleculeId: string, atomId: string, newRing?: readonly string[], by: "frame" | "ink" = "frame") {
  const molecule = moleculesOf(document).find(candidate => candidate.id === moleculeId)!;
  const mark = markOf(document);
  const at = (id: string) => transformPointForObject(molecule, molecule.atoms.find(atom => atom.id === id)!);
  if (by === "frame") expect(molecule.bonds.some(bond => segmentHitsMark(mark, at(bond.fromAtomId), at(bond.toAtomId)))).toBe(false);
  else expect(markInkGapToBonds(document, mark)).toBeGreaterThanOrEqual(1);
  if (newRing) expect(insidePolygon(center(mark), newRing.map(at))).toBe(false);
  expect(committedElectronMarkAssignments(document.pages[0]).anchorByMarkId.get(mark.id)).toEqual({ objectId: moleculeId, atomId });
  expect(molecule.atoms.map(atom => [atom.id, atom.formalCharge ?? 0])).toEqual(
    molecule.atoms.map(atom => [atom.id, atom.id === atomId ? 1 : 0]));
}

/** The sign's ink as the page paints it, and its hit catcher, which stays where the sign is in the document. */
function paintedMark(host: SessionHost, markId: string) {
  const visual = host.page().querySelector(`[data-page-svg-object-visual="${markId}"]`);
  expect(visual).not.toBeNull();
  const hit = visual!.querySelector("[data-electron-mark-hit-target]");
  return { ink: [...visual!.children].filter(child => child !== hit).map(child => child.outerHTML).join(""), hit: hit?.outerHTML ?? "" };
}

/**
 * A charged cyclohexane (+1 on its top atom) at (200, 300) and a second one at (300, 250), turned by
 * `rotation`, whose atom 4 carries a -1; nothing selected.
 */
function mergeFixture(rotation: number) {
  let document = insertNativeTemplateMolecule(createPhase4Document("Marks keep their atoms on a merge"), { x: 200, y: 300 }, "cyclohexane");
  document = insertNativeTemplateMolecule(document, { x: 300, y: 250 }, "cyclohexane");
  const [left, unturned] = moleculesOf(document);
  document = applyPatch(document, { op: "updateObject", objectId: unturned!.id, changes: { rotation } });
  const right = moleculesOf(document)[1]!;
  document = applyChargeToolAtNativeAtom(document, 1, { objectId: left!.id, kind: "atom", atomId: left!.atoms[0]!.id, distanceToPointer: 0 });
  document = applyChargeToolAtNativeAtom(document, -1, { objectId: right.id, kind: "atom", atomId: right.atoms[4]!.id, distanceToPointer: 0 });
  document = normalizeCommittedDocument(selectDocumentObjects(document, document.pages[0].id, []));
  const at = (molecule: MoleculeObject, index: number) => {
    const { x, y } = transformPointForObject(molecule, molecule.atoms[index]!);
    return { x, y };
  };
  return { document, left: left!, right, from: at(left!, 0), to: at(right, 4) };
}

/** Exactly one Undo entry, and Undo restores the exact earlier document. */
async function expectOneUndo(host: SessionHost, before: ChemDraftDocument) {
  const { past } = await host.historyStacks({ past: 1, future: 0 });
  expect(past[0]).toEqual(before);
}

describe.each(PLATFORMS)("a new bond moves the sign clear on %s", platform => {
  it("Bond tool click on the charged carbon", async () => {
    const { document, molecule, atom, point } = fixture();
    await withSessionHost({ document, platform, tool: "tool.bond" }, async host => {
      const before = host.document();
      await host.pointer(host.objectElement(molecule.id), "pointerdown", point, 1);
      await host.pointerToOwner("pointerup", point, 1);
      await host.flushFrames();
      const after = host.document();
      expect(moleculesOf(after)[0].atoms).toHaveLength(7);
      expectClearOnItsAtom(after, molecule.id, atom.id);
      expect(center(markOf(after))).not.toEqual(center(markOf(before)));
      await expectOneUndo(host, before);
    });
  });

  it("ring tool on the charged carbon (spiro)", async () => {
    const { document, molecule, atom, point } = fixture();
    await withSessionHost({ document, platform, tool: "tool.cyclohexane" }, async host => {
      const before = host.document();
      await host.pointer(host.objectElement(molecule.id), "pointerdown", point, 1);
      await host.pointerToOwner("pointerup", point, 1);
      await host.flushFrames();
      const after = host.document();
      const grown = moleculesOf(after)[0];
      expect(grown.atoms).toHaveLength(11);
      const newRing = [atom.id, ...grown.atoms.slice(6).map(candidate => candidate.id)];
      // In a 60° gap between the two rings no spot within the association reach keeps the 18 px frame off both
      // bonds; the sign goes 17.5 px out, outside both rings, its ink 1.24 px clear of the bonds (J3 round 6).
      expectClearOnItsAtom(after, molecule.id, atom.id, newRing, "ink");
      expect(insidePolygon(center(markOf(after)), grown.atoms.slice(0, 6).map(candidate =>
        transformPointForObject(grown, candidate)))).toBe(false);
      await expectOneUndo(host, before);
    });
  });

  it("chain drag off the charged carbon: the preview shows the sign where the release puts it", async () => {
    const { document, molecule, atom, point } = fixture();
    await withSessionHost({ document, platform, tool: "tool.chain" }, async host => {
      host.separatePresses();
      const before = host.document();
      const sign = center(markOf(before));
      // Straight through the sign.
      const direction = { x: sign.x - point.x, y: sign.y - point.y }, length = Math.hypot(direction.x, direction.y);
      const moves = [1, 2, 3, 4].map(step => ({ x: point.x + direction.x / length * 20 * step, y: point.y + direction.y / length * 20 * step }));
      await host.pointer(host.objectElement(molecule.id), "pointerdown", point, 1);
      for (const move of moves) {
        await host.pointerToOwner("pointermove", move, 1);
        await host.flushFrames();
      }
      const preview = host.document();
      expect(moleculesOf(preview)[0].atoms.length).toBeGreaterThan(7);
      expectClearOnItsAtom(preview, molecule.id, atom.id);
      await host.pointerToOwner("pointerup", moves.at(-1)!, 1);
      await host.flushFrames();
      const after = host.document();
      expect(moleculesOf(after)[0].atoms).toEqual(moleculesOf(preview)[0].atoms);
      expect(markOf(after)).toMatchObject({ x: markOf(preview).x, y: markOf(preview).y, rotation: markOf(preview).rotation });
      expectClearOnItsAtom(after, molecule.id, atom.id);
      await expectOneUndo(host, before);
    });
  });
  it("held Bond tool drag off the charged carbon: the sign is painted where the release puts it, and only painted", async () => {
    const { document, molecule, atom, point } = fixture();
    await withSessionHost({ document, platform, tool: "tool.bond" }, async host => {
      host.separatePresses();
      const before = host.document();
      const mark = markOf(before);
      const sign = center(mark);
      const resting = paintedMark(host, mark.id);
      // Straight through the sign.
      const direction = { x: sign.x - point.x, y: sign.y - point.y }, length = Math.hypot(direction.x, direction.y);
      const moves = [1, 2, 3].map(step => ({ x: point.x + direction.x / length * 12 * step, y: point.y + direction.y / length * 12 * step }));
      const drag = async () => {
        await host.pointer(host.objectElement(molecule.id), "pointerdown", point, 1);
        for (const move of moves) {
          await host.pointerToOwner("pointermove", move, 1);
          await host.flushFrames();
        }
      };
      // Cancelled: the sign is painted where it was, and nothing was recorded.
      await drag();
      const held = paintedMark(host, mark.id);
      expect(held.ink).not.toBe(resting.ink);
      expect(held.hit).toBe(resting.hit);
      expect(host.document()).toEqual(before);
      await host.pointerToOwner("pointercancel", moves.at(-1)!, 1);
      await host.flushFrames();
      expect(paintedMark(host, mark.id)).toEqual(resting);
      expect(host.document()).toEqual(before);
      expect(host.canUndo()).toBe(false);
      // Released: the sign lands where the held drag painted it.
      await drag();
      expect(paintedMark(host, mark.id)).toEqual(held);
      expect(host.document()).toEqual(before);
      await host.pointerToOwner("pointerup", moves.at(-1)!, 1);
      await host.flushFrames();
      const after = host.document();
      expect(moleculesOf(after)[0].atoms).toHaveLength(7);
      expectClearOnItsAtom(after, molecule.id, atom.id);
      expect(paintedMark(host, mark.id).ink).toBe(held.ink);
      await expectOneUndo(host, before);
    });
  });

  it.each([0, 180])("Bond tool drag to another charged molecule turned by %i: each charge stays on its own atom", async rotation => {
    const { document, left, from, to } = mergeFixture(rotation);
    await withSessionHost({ document, platform, tool: "tool.bond" }, async host => {
      host.separatePresses();
      const before = host.document();
      await host.pointer(host.objectElement(left.id), "pointerdown", from, 1);
      for (const step of [0.25, 0.5, 0.75, 1]) {
        await host.pointerToOwner("pointermove", { x: from.x + (to.x - from.x) * step, y: from.y + (to.y - from.y) * step }, 1);
        await host.flushFrames();
      }
      await host.pointerToOwner("pointerup", to, 1);
      await host.flushFrames();
      const after = host.document();
      const [merged] = moleculesOf(after);
      expect(moleculesOf(after)).toHaveLength(1);
      expect(merged!.atoms).toHaveLength(12);
      // The absorbed atoms follow the host's, in their order: its atom 4 is atom 6 + 4.
      const absorbedAtom = merged!.atoms[left.atoms.length + 4]!.id;
      expect(merged!.atoms.map(atom => atom.formalCharge ?? 0)).toEqual(
        merged!.atoms.map((_, index) => index === 0 ? 1 : index === left.atoms.length + 4 ? -1 : 0));
      const owners = committedElectronMarkAssignments(after.pages[0]).anchorByMarkId;
      const marks = after.pages[0].objects.filter((object): object is ElectronMarkObject => object.type === "electron-mark");
      expect(marks.map(mark => owners.get(mark.id)).sort((a, b) => a!.atomId.localeCompare(b!.atomId))).toEqual([
        { objectId: merged!.id, atomId: merged!.atoms[0]!.id }, { objectId: merged!.id, atomId: absorbedAtom }]);
      await expectOneUndo(host, before);
    });
  });
});
