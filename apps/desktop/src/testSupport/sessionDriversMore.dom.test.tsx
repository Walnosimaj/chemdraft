// @vitest-environment jsdom
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ensureRdkit, resetRdkitForTesting } from "../../../../packages/rdkit-adapter/src/conformer";
import { installDomRdkitLoader } from "./rdkitIdentity";
import { stereoPerceptionMolfile } from "@chemdraft/document-workflow-core";
import { inspectStructureInWorker } from "../depiction2d/identityInspect";
import { ALL_SESSION_DRIVERS, HANDLE_AND_DRAW_SESSION_DRIVERS, HELD_GESTURE_UNDO_STATUS, MORE_SESSION_DRIVERS,
  PRECEDENT_SESSION_DRIVERS, SESSION_PLATFORMS, moleculeIdentity, mountSessionHost, runSessionDriverContract,
  sessionDriver } from "./sessionDrivers";

beforeAll(async () => { installDomRdkitLoader(); await ensureRdkit(); });
afterAll(() => resetRdkitForTesting());

it("registers all thirty unique drivers in order", () => {
  expect(ALL_SESSION_DRIVERS).toEqual([...PRECEDENT_SESSION_DRIVERS, ...HANDLE_AND_DRAW_SESSION_DRIVERS, ...MORE_SESSION_DRIVERS]);
  expect(MORE_SESSION_DRIVERS.map(driver => driver.id)).toEqual(["tape-measure", "mechanism-arrow-draw", "eraser-sweep", "bond-edit",
    "marker", "gradient", "text-resize", "group-resize", "group-rotate", "group-tilt", "table-column-drag", "pen-draw"]);
  expect(new Set(ALL_SESSION_DRIVERS.map(driver => driver.id)).size).toBe(30);
  for (const driver of ALL_SESSION_DRIVERS) expect(sessionDriver(driver.id)).toBe(driver);
  expect(() => sessionDriver("missing")).toThrowError(/^Unknown session driver: missing$/);
});

describe.each(SESSION_PLATFORMS)("more session drivers (%s)", platform => {
  describe("contract", () => {
  for (const driver of MORE_SESSION_DRIVERS) {
    // Regression for undo-drag-guard-coverage-gaps: the table contract now expects held Undo refusal.
    const contractDriver = driver.id === "table-column-drag" ? { ...driver, holdsUndo: true, pinnedDefect: undefined } : driver;
    it(contractDriver.pinnedDefect ? `${driver.id} (${contractDriver.pinnedDefect}, defect, pinned)` : driver.id, async () => {
      const result = await runSessionDriverContract(contractDriver, platform);
      expect(result.platform).toBe(platform);
      if (driver.id === "mechanism-arrow-draw" || driver.id === "bond-edit") {
        const before = result.doc0.pages[0].objects.find(object => object.type === "molecule");
        if (!before || before.type !== "molecule") throw new Error("Expected molecule.");
        const after = result.released.pages[0].objects.find(object => object.id === before.id);
        if (!after || after.type !== "molecule") throw new Error("Expected molecule.");
        expect(moleculeIdentity(result.released, before.id)).toEqual(moleculeIdentity(result.doc0, before.id));
        const module = await ensureRdkit();
        const original = inspectStructureInWorker(module, stereoPerceptionMolfile(before));
        const actual = inspectStructureInWorker(module, stereoPerceptionMolfile(after));
        const benzene = inspectStructureInWorker(module, "c1ccccc1");
        if (!original.valid || !actual.valid || !benzene.valid) throw new Error("Expected valid benzene.");
        expect(original.canonicalSmiles).toBe(benzene.canonicalSmiles);
        expect(actual.canonicalSmiles).toBe(benzene.canonicalSmiles);
      }
      if (driver.id === "eraser-sweep") {
        const molecule = result.released.pages[0].objects.find(object => object.type === "molecule");
        if (!molecule || molecule.type !== "molecule") throw new Error("Expected molecule.");
        const module = await ensureRdkit();
        const actual = inspectStructureInWorker(module, stereoPerceptionMolfile(molecule));
        const expected = inspectStructureInWorker(module, "CCCCCCCCCCCCC.CCCCCCCCCCCCC");
        expect(actual.valid).toBe(true); expect(expected.valid).toBe(true);
        if (!actual.valid || !expected.valid) throw new Error("Expected valid structures.");
        expect(actual.canonicalSmiles).toBe(expected.canonicalSmiles);
      }
      if (driver.id === "group-tilt") {
        const module = await ensureRdkit();
        for (const before of result.doc0.pages[0].objects) {
          if (before.type !== "molecule") throw new Error("Expected molecule.");
          const after = result.released.pages[0].objects.find(object => object.id === before.id);
          if (!after || after.type !== "molecule") throw new Error("Expected molecule.");
          const original = inspectStructureInWorker(module, stereoPerceptionMolfile(before));
          const tilted = inspectStructureInWorker(module, stereoPerceptionMolfile(after));
          if (!original.valid || !tilted.valid) throw new Error("Expected valid structures.");
          expect(tilted.canonicalSmiles).toBe(original.canonicalSmiles);
        }
      }
    });
  }
  });
  describe("cancel", () => {
  for (const driver of MORE_SESSION_DRIVERS) {
    it(driver.id, async () => {
      const host = await mountSessionHost({ document: driver.document(), platform, tool: driver.tool });
      try {
        await driver.prepare?.(host);
        const gesture = await driver.begin(host);
        const owner = gesture.captureOwner();
        expect(owner).toBeDefined();
        expect(owner?.isConnected).toBe(true);
        if (driver.captureOwnerKind === "page") expect(owner).toBe(host.page());
        else expect(owner).toBe(gesture.pressTarget);
        const releaseCount = host.captures.releases.length;
        const dropCount = host.captures.implicitDrops.length;
        const foreignCount = host.captures.foreignReleases.length;
        const delivered: Array<{ target: EventTarget | null; pointerId: number }> = [];
        const listener = (event: Event) => delivered.push({ target: event.target, pointerId: (event as PointerEvent).pointerId });
        const cancelTarget = driver.id === "table-column-drag" ? window : host.container;
        if (driver.id === "table-column-drag") expect((owner as HTMLElement).style.left).toBe("137px");
        cancelTarget.addEventListener("pointercancel", listener, true);
        try { await gesture.cancel(); } finally { cancelTarget.removeEventListener("pointercancel", listener, true); }
        if (driver.id === "table-column-drag") {
          expect((owner as HTMLElement).style.left).toBe("97px");
          await host.pointer(owner!, "pointermove", { x: 260, y: 100 }, gesture.pointerId);
          await host.flushFrames();
          expect((owner as HTMLElement).style.left).toBe("97px");
        }
        expect(delivered).toEqual([{ target: owner, pointerId: gesture.pointerId }]);
        expect(gesture.captureOwner()).toBeUndefined();
        const releases = host.captures.releases.slice(releaseCount).filter(record => record.pointerId === gesture.pointerId);
        const drops = host.captures.implicitDrops.slice(dropCount).filter(record => record.pointerId === gesture.pointerId);
        if (driver.cancelCapture === "explicit") {
          expect(releases).toContainEqual({ element: owner, pointerId: gesture.pointerId }); expect(drops).toEqual([]);
        } else {
          expect(releases).toEqual([]); expect(drops).toEqual([{ element: owner, pointerId: gesture.pointerId, cause: "pointercancel" }]);
        }
        expect(host.captures.foreignReleases.slice(foreignCount)).toEqual([]);
        if (driver.previewSelector) expect(host.container.querySelector(driver.previewSelector)).toBeNull();
        if (driver.id === "tape-measure") expect(host.container.querySelector(".tape-measure-overlay")).toBeNull();
      } finally { await host.dispose(); }
    });
  }
  });
  for (const id of ["marker", "gradient"]) {
    it(`${id} transfers capture from handle to page`, async () => {
      const driver = sessionDriver(id);
      const host = await mountSessionHost({ document: driver.document(), platform, tool: driver.tool });
      try {
        const gesture = await driver.begin(host);
        expect(host.captures.sets.filter(record => record.pointerId === gesture.pointerId)).toEqual([
          { element: gesture.pressTarget, pointerId: gesture.pointerId }, { element: host.page(), pointerId: gesture.pointerId }
        ]);
        expect(gesture.captureOwner()).toBe(host.page());
        await gesture.release();
      } finally { await host.dispose(); }
    });
  }
  it("table-column-drag previews both boundary positions before committing", async () => {
    const driver = sessionDriver("table-column-drag");
    const host = await mountSessionHost({ document: driver.document(), platform, tool: driver.tool });
    try {
      const table = host.document().pages[0].objects.find(item => item.type === "table");
      if (!table || table.type !== "table") throw new Error("Expected table.");
      const handle = host.container.querySelector<HTMLElement>(`[data-table-column-resizer="${table.columns[0].id}"]`);
      if (!handle) throw new Error("Expected column resizer.");
      const currentWidth = () => {
        const object = host.document().pages[0].objects.find(item => item.id === table.id);
        if (!object || object.type !== "table") throw new Error("Expected table.");
        return object.columns[0].width;
      };
      expect(handle.style.left).toBe("97px");
      await host.pointer(handle, "pointerdown", { x: 200, y: 100 }, 1);
      for (const [x, left] of [[210, "107px"], [240, "137px"]] as const) {
        await host.pointerToOwner("pointermove", { x, y: 100 }, 1); await host.flushFrames();
        expect(handle.style.left).toBe(left); expect(currentWidth()).toEqual({ mode: "fixed", px: 100 });
      }
      await host.pointerToOwner("pointerup", { x: 240, y: 100 }, 1); await host.flushFrames();
      expect(currentWidth()).toEqual({ mode: "fixed", px: 140 });
      expect(host.status()).toBe("Resize column");
      await host.historyStacks({ past: 1, future: 0 });
      await host.command("edit.undo"); expect(host.status()).toBe("Undid Resize column");
      await host.command("edit.redo"); expect(host.status()).toBe("Redid Resize column");
    } finally { await host.dispose(); }
  });
  it("table-column-drag held Undo is refused and works after release (undo-drag-guard-coverage-gaps, fixed)", async () => {
    const driver = sessionDriver("table-column-drag");
    const host = await mountSessionHost({ document: driver.document(), platform, tool: driver.tool });
    try {
      const table = () => {
        const object = host.document().pages[0].objects.find(item => item.type === "table");
        if (!object || object.type !== "table") throw new Error("Expected table.");
        return object;
      };
      const original = host.document();
      expect(table().headerRowCount).toBe(0);
      await host.command("table.headerRows.1");
      const edited = host.document();
      expect(table().headerRowCount).toBe(1);
      expect(table().columns[0].width).toEqual({ mode: "fixed", px: 100 });
      expect(host.status()).toBe("Set header rows"); expect(host.dirty()).toBe(true);
      expect(await host.historyStacks({ past: 1, future: 0 })).toEqual({ past: [original], future: [] });
      const gesture = await driver.begin(host);
      const owner = gesture.captureOwner();
      expect((owner as HTMLElement).style.left).toBe("137px");

      // Regression for undo-drag-guard-coverage-gaps: history stays on the edited table throughout the hold.
      await host.command("edit.undo");
      expect(gesture.captureOwner()).toBe(owner);
      expect(host.document()).toBe(edited); expect(table().headerRowCount).toBe(1);
      expect(table().columns[0].width).toEqual({ mode: "fixed", px: 100 });
      expect((owner as HTMLElement).style.left).toBe("137px");
      expect(host.status()).toBe(HELD_GESTURE_UNDO_STATUS); expect(host.dirty()).toBe(true);
      expect(host.canUndo()).toBe(true); expect(host.canRedo()).toBe(false);

      await gesture.release();
      expect(gesture.captureOwner()).toBeUndefined();
      expect(table().columns[0].width).toEqual({ mode: "fixed", px: 140 });
      expect(host.status()).toBe("Resize column");
      expect(await host.historyStacks({ past: 2, future: 0 })).toEqual({ past: [edited, original], future: [] });
      await host.command("edit.undo");
      expect(host.document()).toEqual(edited); expect(table().columns[0].width).toEqual({ mode: "fixed", px: 100 });
      expect(host.status()).toBe("Undid Resize column"); expect(host.canRedo()).toBe(true);
      await host.command("edit.redo");
      expect(table().columns[0].width).toEqual({ mode: "fixed", px: 140 });
      expect(host.status()).toBe("Redid Resize column");
    } finally { await host.dispose(); }
  });

  it("table-column-drag idle press refuses Undo and releases it afterward (undo-drag-guard-coverage-gaps, fixed)", async () => {
    const driver = sessionDriver("table-column-drag");
    const host = await mountSessionHost({ document: driver.document(), platform, tool: driver.tool });
    try {
      const original = host.document();
      await host.command("table.headerRows.1");
      const edited = host.document();
      const table = edited.pages[0].objects.find(item => item.type === "table");
      if (!table || table.type !== "table") throw new Error("Expected table.");
      const handle = host.container.querySelector<HTMLElement>(`[data-table-column-resizer="${table.columns[0].id}"]`);
      if (!handle) throw new Error("Expected column resizer.");
      await host.pointer(handle, "pointerdown", { x: 200, y: 100 }, 1);
      expect(host.captures.owner(1)).toBe(handle);
      expect(handle.style.left).toBe("97px");

      // Regression for undo-drag-guard-coverage-gaps: onHold covers the press before any preview renders.
      await host.command("edit.undo");
      expect(host.status()).toBe(HELD_GESTURE_UNDO_STATUS);
      expect(host.document()).toBe(edited);
      expect(host.canUndo()).toBe(true); expect(host.canRedo()).toBe(false);
      expect(host.captures.owner(1)).toBe(handle);
      await host.command("table.headerRows.0");
      expect(host.status()).toBe(HELD_GESTURE_UNDO_STATUS);
      expect(host.document()).toBe(edited);
      expect(host.captures.owner(1)).toBe(handle);

      await host.pointerToOwner("pointerup", { x: 200, y: 100 }, 1);
      await host.flushFrames();
      expect(host.captures.owner(1)).toBeUndefined();
      expect(host.document()).toBe(edited);
      await host.command("edit.undo");
      expect(host.status()).toBe("Undid Set header rows");
      expect(host.document()).toEqual(original);
      expect(host.canUndo()).toBe(false); expect(host.canRedo()).toBe(true);
    } finally { await host.dispose(); }
  });
});
