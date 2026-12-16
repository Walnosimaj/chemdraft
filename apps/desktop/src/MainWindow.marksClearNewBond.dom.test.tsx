// @vitest-environment jsdom
// Through the real window (the commit funnel's `prepareDocumentCommit`): a bond, ring or chain drawn onto a
// charged atom moves the sign clear of the new structure, on its own atom, in one Undo step that restores the
// exact earlier document; a chain drag shows the sign where the release puts it.
import { describe, expect, it } from "vitest";
import type { ChemDraftDocument, ElectronMarkObject, MoleculeObject } from "@chemdraft/chem-core";
import { committedElectronMarkAssignments } from "@chemdraft/document-workflow-core";
import { transformPointForObject } from "@chemdraft/layout-engine";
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

/** The sign is off every bond, outside every new ring, still on its own atom, and the atom keeps its +1. */
function expectClearOnItsAtom(document: ChemDraftDocument, moleculeId: string, atomId: string, newRing?: readonly string[]) {
  const molecule = moleculesOf(document).find(candidate => candidate.id === moleculeId)!;
  const mark = markOf(document);
  const at = (id: string) => transformPointForObject(molecule, molecule.atoms.find(atom => atom.id === id)!);
  expect(molecule.bonds.some(bond => segmentHitsMark(mark, at(bond.fromAtomId), at(bond.toAtomId)))).toBe(false);
  if (newRing) expect(insidePolygon(center(mark), newRing.map(at))).toBe(false);
  expect(committedElectronMarkAssignments(document.pages[0]).anchorByMarkId.get(mark.id)).toEqual({ objectId: moleculeId, atomId });
  expect(molecule.atoms.map(atom => [atom.id, atom.formalCharge ?? 0])).toEqual(
    molecule.atoms.map(atom => [atom.id, atom.id === atomId ? 1 : 0]));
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
      expectClearOnItsAtom(after, molecule.id, atom.id, newRing);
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
});
