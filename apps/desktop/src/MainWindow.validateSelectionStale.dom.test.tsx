// @vitest-environment jsdom
// Validate Selection awaits its chemistry analysis before it writes. An edit, a write or a tab switch that lands
// during that await must never be overwritten by the result: the result is discarded instead (ledger
// validate-selection-stale-write). With nothing changed, the result is written as before, as one Undo entry.
import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { applyPatch, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import type { ChemistryStructureInput, StructureAnalysisResult } from "@chemdraft/chemistry-adapter";
import { activateDocumentTabCommandId } from "./commands";
import { createPhase4Document, insertNativeTemplateMolecule } from "./documentWorkflow";
import { commitUserEditForTests } from "./testing/userEditCommit";
import { deferred } from "./testSupport/deferred";
import { expectHistory, readState, withSessionHost } from "./testSupport/sessionAssertions";
import type { SessionHost } from "./testSupport/sessionDrivers";

const analysis = vi.hoisted(() => ({
  pending: [] as Array<{ input: unknown; resolve: (result: unknown) => void }>
}));

vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("@chemdraft/rdkit-adapter/adapter", async original => {
  const actual = await original<typeof import("@chemdraft/rdkit-adapter/adapter")>();
  return {
    ...actual,
    createRdkitAdapter: () => {
      const real = actual.createRdkitAdapter();
      return new Proxy(real, {
        get(target, key, receiver) {
          if (key !== "analyzeStructure") return Reflect.get(target, key, receiver) as unknown;
          return (input: unknown) => new Promise(resolve => { analysis.pending.push({ input, resolve }); });
        }
      });
    }
  };
});

const DISCARDED = "Validation result discarded: the drawing changed while it was running. Run it again.";

function result(input: ChemistryStructureInput): StructureAnalysisResult {
  return {
    input,
    validation: { valid: true, errors: [], warnings: [] },
    properties: { formula: "C6H12-sentinel", averageMass: 84.162, exactMass: 84.0939, totalCharge: 0, atomCount: 6, bondCount: 6,
      stereochemistry: [] },
    warnings: []
  };
}

function molecules(document: ChemDraftDocument): MoleculeObject[] {
  return document.pages.flatMap(page => page.objects.filter((object): object is MoleculeObject => object.type === "molecule"));
}

/** Two molecules: the selected cyclohexane that is validated, and a benzene beside it. */
function fixture(): { document: ChemDraftDocument; validatedId: string; otherId: string } {
  const withOther = insertNativeTemplateMolecule(createPhase4Document("Validate stale write"), { x: 520, y: 300 }, "benzene");
  const otherId = molecules(withOther)[0]!.id;
  const document = insertNativeTemplateMolecule(withOther, { x: 240, y: 300 }, "cyclohexane");
  const validated = molecules(document).find(molecule => molecule.id !== otherId)!;
  expect(document.selection.objectIds[0]).toBe(validated.id);
  return { document, validatedId: validated.id, otherId };
}

/** Starts Validate Selection and returns once its analysis is waiting, with the means to finish it. */
async function startValidation(host: SessionHost) {
  const waiting = analysis.pending.length;
  await host.command("chemistry.validateSelection");
  for (let round = 0; round < 50 && analysis.pending.length === waiting; round += 1) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  }
  expect(analysis.pending).toHaveLength(waiting + 1);
  const call = analysis.pending[waiting]!;
  return async () => {
    const done = deferred<void>();
    await act(async () => {
      call.resolve(result(call.input as ChemistryStructureInput));
      setTimeout(() => done.resolve(), 0);
      await done.promise;
    });
    await host.flushFrames();
  };
}

/** The user's own edit through the commit funnel, inside act so its render settles before the next read. */
async function userEdit(document: ChemDraftDocument, label: string): Promise<boolean> {
  let committed = false;
  await act(async () => { committed = commitUserEditForTests(document, label); });
  return committed;
}

function chemistryOf(document: ChemDraftDocument, objectId: string) {
  return molecules(document).find(molecule => molecule.id === objectId)?.chemistry;
}

describe.each(["macos", "windows"] as const)("Validate Selection against a stale document (%s)", platform => {
  it("keeps an edit to another object made while the analysis runs", async () => {
    const { document, validatedId, otherId } = fixture();
    await withSessionHost({ document, platform }, async host => {
      const before = host.document();
      const finish = await startValidation(host);
      const other = molecules(host.document()).find(molecule => molecule.id === otherId)!;
      expect(await userEdit(applyPatch(host.document(), { op: "moveObject", objectId: otherId, x: other.x + 60, y: other.y }),
        "Move")).toBe(true);
      const edited = host.document();
      expect(edited).not.toEqual(before);

      await finish();

      const after = readState(host);
      expect(after.document).toEqual(edited);
      expect(molecules(after.document).find(molecule => molecule.id === otherId)!.x).toBeCloseTo(other.x + 60, 6);
      expect(chemistryOf(after.document, validatedId)?.formula).not.toBe("C6H12-sentinel");
      expect(after.status).toBe(DISCARDED);
      await expectHistory(host, { past: 1, future: 0 });
    });
  });

  it("keeps an edit to the validated molecule and discards the result", async () => {
    const { document, validatedId } = fixture();
    await withSessionHost({ document, platform }, async host => {
      const finish = await startValidation(host);
      const validated = molecules(host.document()).find(molecule => molecule.id === validatedId)!;
      expect(await userEdit(applyPatch(host.document(), { op: "moveObject", objectId: validatedId, x: validated.x - 40,
        y: validated.y + 25 }), "Move")).toBe(true);
      const edited = host.document();

      await finish();

      const after = readState(host);
      expect(after.document).toEqual(edited);
      const moved = molecules(after.document).find(molecule => molecule.id === validatedId)!;
      expect(moved.x).toBeCloseTo(validated.x - 40, 6);
      expect(moved.y).toBeCloseTo(validated.y + 25, 6);
      expect(moved.chemistry?.formula).not.toBe("C6H12-sentinel");
      expect(after.status).toBe(DISCARDED);
      await expectHistory(host, { past: 1, future: 0 });
    });
  });

  it("writes nothing to either tab when the tab is switched while the analysis runs", async () => {
    const { document, validatedId } = fixture();
    await withSessionHost({ document, platform }, async host => {
      expect(host.activeTabId()).toBe("initial");
      const initial = readState(host);
      const finish = await startValidation(host);
      await host.command("document.new");
      const newTabId = host.activeTabId();
      expect(newTabId).not.toBe("initial");
      const newTab = readState(host);

      await finish();

      const afterNew = readState(host);
      expect(afterNew.tabId).toBe(newTabId);
      expect(afterNew.document).toEqual(newTab.document);
      expect(molecules(afterNew.document)).toHaveLength(0);
      expect(afterNew.canUndo).toBe(newTab.canUndo);
      expect(afterNew.dirty).toBe(newTab.dirty);
      expect(afterNew.status).toBe(DISCARDED);

      await host.command(activateDocumentTabCommandId("initial"));
      const afterInitial = readState(host);
      expect(afterInitial.tabId).toBe("initial");
      expect(afterInitial.document).toEqual(initial.document);
      expect(chemistryOf(afterInitial.document, validatedId)?.formula).not.toBe("C6H12-sentinel");
      expect(afterInitial.canUndo).toBe(initial.canUndo);
      expect(afterInitial.dirty).toBe(initial.dirty);
    });
  });

  it("writes the result as before, as one Undo entry, when nothing changed", async () => {
    const { document, validatedId, otherId } = fixture();
    await withSessionHost({ document, platform }, async host => {
      const before = readState(host);
      expect(before.canUndo).toBe(false);
      const finish = await startValidation(host);

      await finish();

      const after = readState(host);
      expect(chemistryOf(after.document, validatedId)).toMatchObject({ formula: "C6H12-sentinel", averageMass: 84.162, atomCount: 6,
        bondCount: 6 });
      expect(chemistryOf(after.document, otherId)).toEqual(chemistryOf(before.document, otherId));
      expect(after.status).toBe("Validated C6H12-sentinel, avg mass 84.162");
      expect(after.dirty).toBe(true);
      await expectHistory(host, { past: 1, future: 0 });
      await host.command("edit.undo");
      expect(host.document().pages).toEqual(before.document.pages);
      expect(host.canUndo()).toBe(false);
    });
  });

  it("labels the Undo and Redo of a written result with the menu title (validate-selection-undo-label)", async () => {
    const { document, validatedId } = fixture();
    await withSessionHost({ document, platform }, async host => {
      const finish = await startValidation(host);
      await finish();
      expect(chemistryOf(readState(host).document, validatedId)?.formula).toBe("C6H12-sentinel");
      const redoChords: Array<[string, KeyboardEventInit]> = platform === "macos"
        ? [["z", { shiftKey: true }]] : [["y", {}], ["z", { shiftKey: true }]];
      for (const [key, init] of redoChords) {
        await host.commandKey("z");
        expect(readState(host).status).toBe("Undid Validate Selected Structure");
        expect(chemistryOf(readState(host).document, validatedId)?.formula).not.toBe("C6H12-sentinel");
        await host.commandKey(key, init);
        expect(readState(host).status).toBe("Redid Validate Selected Structure");
        expect(chemistryOf(readState(host).document, validatedId)?.formula).toBe("C6H12-sentinel");
      }
    });
  });
});
