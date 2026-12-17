// @vitest-environment jsdom
// Ruling 2026-12-11: a Select press on an object that has not crossed the drag threshold and shows no preview is
// not a hold, so an ordinary edit (Delete) lands during it. The press must not bring back what the edit removed
// when the pointer then moves past the threshold and releases: no resurrection from the press's start snapshot,
// no error, and the Delete stays exactly one Undo step. Mounted with real key and pointer events, macOS and Windows.
import { describe, expect, it } from "vitest";
import type { ChemDraftDocument, MoleculeObject } from "@chemdraft/chem-core";
import { HELD_GESTURE_UNDO_STATUS, sessionDriver } from "./testSupport/sessionDrivers";
import { readState, withSessionHost } from "./testSupport/sessionAssertions";

function molecules(document: ChemDraftDocument): MoleculeObject[] {
  return document.pages.flatMap(page => page.objects).filter((object): object is MoleculeObject => object.type === "molecule");
}

describe.each(["macos", "windows"] as const)("an edit during a below-threshold Select press (%s)", platform => {
  it.each(["object-drag-molecule", "part-drag"])(
    "Delete during a %s press, then a move past the threshold and a release: nothing comes back, Undo and Redo are exact",
    driverId => {
      const driver = sessionDriver(driverId);
      return withSessionHost({ document: driver.document(), platform, tool: "tool.select" }, async host => {
        const errors: unknown[] = [];
        const onError = (event: ErrorEvent) => errors.push(event.error ?? event.message);
        const onRejection = (event: PromiseRejectionEvent) => errors.push(event.reason);
        window.addEventListener("error", onError);
        window.addEventListener("unhandledrejection", onRejection);
        try {
          await driver.prepare?.(host);
          const molecule = molecules(host.document())[0];
          const atom = { x: molecule.atoms[0].x, y: molecule.atoms[0].y };
          host.separatePresses();
          await host.pointer(host.objectElement(molecule.id), "pointerdown", atom, 1);
          await host.flushFrames();
          const beforeDelete = readState(host);
          expect(molecules(beforeDelete.document).find(candidate => candidate.id === molecule.id)).toBeDefined();

          await host.key("Delete");
          await host.flushFrames();
          const afterDelete = readState(host);
          expect(afterDelete.status).not.toBe(HELD_GESTURE_UNDO_STATUS);
          expect(afterDelete.document).not.toEqual(beforeDelete.document);
          const deletedAtomIds = new Set(molecule.atoms.map(candidate => candidate.id));
          const remainingAtomIds = molecules(afterDelete.document).flatMap(candidate => candidate.atoms.map(item => item.id));
          // Delete removed the pressed molecule or at least the pressed atom.
          expect(remainingAtomIds).not.toContain(molecule.atoms[0].id);

          for (const point of [{ x: atom.x + 20, y: atom.y + 10 }, { x: atom.x + 80, y: atom.y + 50 }]) {
            await host.pointerToOwner("pointermove", point, 1);
            await host.flushFrames();
            expect(host.document(), "the move must not resurrect the press's start snapshot").toEqual(afterDelete.document);
          }
          await host.pointerToOwner("pointerup", { x: atom.x + 80, y: atom.y + 50 }, 1);
          await host.flushFrames();

          const released = readState(host);
          expect(released.document).toEqual(afterDelete.document);
          const releasedAtomIds = molecules(released.document).flatMap(candidate => candidate.atoms.map(item => item.id));
          expect(releasedAtomIds.filter(id => deletedAtomIds.has(id))).toEqual(remainingAtomIds.filter(id => deletedAtomIds.has(id)));
          expect(released.status).not.toMatch(/error|failed|could not|refused/i);
          expect(released.canUndo).toBe(true);
          expect(released.canRedo).toBe(false);

          await host.command("edit.undo");
          expect(host.document()).toEqual(beforeDelete.document);
          expect(host.canUndo(), "the Delete is exactly one Undo step").toBe(beforeDelete.canUndo);
          await host.command("edit.redo");
          expect(host.document()).toEqual(afterDelete.document);
          expect(host.canRedo()).toBe(false);
          expect(errors).toEqual([]);
        } finally {
          window.removeEventListener("error", onError);
          window.removeEventListener("unhandledrejection", onRejection);
        }
      });
    });
});
