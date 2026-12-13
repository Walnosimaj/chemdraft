// @vitest-environment jsdom
/**
 * A tab switch runs the left tab's cleanup: the rollback chain puts back the start document of the
 * earliest active preview, palette hover previews included (rolled back, never committed: no history
 * entry, the tab stays clean). These rows pin the slots no gesture driver reaches: the typed stretch
 * entry and the art style and molecule inspector previews, all rolled back. The typed rotation entry
 * and New, open and close during a palette preview are covered elsewhere.
 */
import { act } from "react";
import { describe, expect, it } from "vitest";
import { applyPatches, type ChemDraftDocument, type GraphicObject, type MoleculeObject } from "@chemdraft/chem-core";
import { activateDocumentTabCommandId, moleculeStructureBondColorCommandId } from "./commands";
import { createNativeSingleBondMolecule, createPhase4Document, selectDocumentObjects } from "./documentWorkflow";
import { PALETTE_COMMAND_CANCEL_EVENT, PALETTE_COMMAND_PREVIEW_EVENT } from "./window-manager";
import { SESSION_PLATFORMS, type SessionHost, type SessionPlatform } from "./testSupport/sessionDrivers";
import { expectHistory, expectQuiet, expectSameChemistry, readState, withSessionHost } from "./testSupport/sessionAssertions";

type SessionState = ReturnType<typeof readState>;

function rect(style: GraphicObject["style"]): ChemDraftDocument {
  const drawing = createPhase4Document("Tab A");
  drawing.pages[0]!.objects = [{
    id: "rect-a", type: "graphic", graphicKind: "rect", x: 100, y: 100, width: 80, height: 50,
    rotation: 0, style, data: {}
  }];
  drawing.selection.objectIds = ["rect-a"];
  return drawing;
}

function bondMolecule(): { document: ChemDraftDocument; moleculeId: string } {
  let drawing = createPhase4Document("Palette colour transaction");
  const molecule = createNativeSingleBondMolecule(drawing, { x: 100, y: 100 });
  molecule.style.bondColor = "#000000";
  drawing = applyPatches(drawing, [{ op: "addObject", pageId: drawing.pages[0]!.id, object: molecule }]);
  drawing = selectDocumentObjects(drawing, drawing.pages[0]!.id, [molecule.id]);
  return { document: drawing, moleculeId: molecule.id };
}

function rectA(document: ChemDraftDocument): GraphicObject {
  const object = document.pages[0]!.objects.find(candidate => candidate.id === "rect-a");
  if (object?.type !== "graphic") throw new Error("Expected graphic rect-a.");
  return object;
}

function moleculeIn(document: ChemDraftDocument, moleculeId: string): MoleculeObject {
  const object = document.pages[0]!.objects.find(candidate => candidate.id === moleculeId);
  if (object?.type !== "molecule") throw new Error(`Expected molecule ${moleculeId}.`);
  return object;
}

/** Opens a second tab, records it, and returns to `initial` with an untouched history. */
async function addOtherTab(host: SessionHost) {
  await host.command("document.new");
  const otherId = host.activeTabId();
  expect(otherId).not.toBe("initial");
  const other = readState(host);
  await host.command(activateDocumentTabCommandId("initial"));
  expect(host.activeTabId()).toBe("initial");
  const before = readState(host);
  expect(before.canUndo).toBe(false);
  expect(before.canRedo).toBe(false);
  expect(before.dirty).toBe(false);
  return { otherId, other, before };
}

async function palette(event: string, commandId: string) {
  await act(async () => window.dispatchEvent(new CustomEvent(event, { detail: { commandId } })));
}

function expectSameState(actual: SessionState, expected: SessionState) {
  expect(actual.tabId).toBe(expected.tabId);
  expect(actual.document).toEqual(expected.document);
  expect(actual.status).toBe(expected.status);
  expect(actual.dirty).toBe(expected.dirty);
  expect(actual.canUndo).toBe(expected.canUndo);
  expect(actual.canRedo).toBe(expected.canRedo);
}

/** Leaves `initial` for the other tab, proves that tab untouched and quiet, and returns. */
async function awayAndBack(host: SessionHost, otherId: string, other: SessionState, absent: string[] = []) {
  await host.command(activateDocumentTabCommandId(otherId));
  expectSameState(readState(host), other);
  expectQuiet(host, { absent });
  await host.command(activateDocumentTabCommandId("initial"));
}

function mount(platform: SessionPlatform, document: ChemDraftDocument, tool: string, nativePalette: boolean | undefined,
  run: (host: SessionHost, pristine: ChemDraftDocument) => Promise<void>) {
  const pristine = structuredClone(document);
  return withSessionHost({ document, platform, tool, nativePalette }, host => run(host, pristine));
}

describe.each(SESSION_PLATFORMS)("tab switch during a non-gesture entry (%s)", platform => {
  it(`stretch entry on ${platform}: a tab switch rolls back a typed stretch, and the return shows the start`, async () => {
    await mount(platform, rect({}), "tool.select", undefined, async host => {
      const { otherId, other, before } = await addOtherTab(host);
      await host.key("Shift", { shiftKey: true });
      const corner = host.container.querySelector("[data-object-resize-corner]");
      expect(corner).not.toBeNull();
      await act(async () => corner!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
      const input = host.container.querySelector<HTMLInputElement>('[aria-label="X stretch percent"]');
      expect(input).not.toBeNull();
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "125");
        input!.dispatchEvent(new Event("input", { bubbles: true }));
      });
      // Setup: the entry is open and previews 125 percent X about the center (140, 125).
      expect(host.container.querySelector("[data-scale-input-popover]")).not.toBeNull();
      expect(rectA(host.document())).toMatchObject({ x: 90, y: 100, width: 100, height: 50 });

      await awayAndBack(host, otherId, other, ["[data-scale-input-popover]"]);
      // The popover belongs to the left tab; it closed on the switch and stays closed on return.
      expect(host.container.querySelector("[data-scale-input-popover]")).toBeNull();
      const after = readState(host);
      expect(after.tabId).toBe("initial");
      expect(after.document).toEqual(before.document);
      expect(rectA(after.document)).toMatchObject({ width: 80, height: 50 });
      expect(after.dirty).toBe(false);
      expect(after.canUndo).toBe(false);
      expect(after.canRedo).toBe(false);
      expectQuiet(host);
    });
  });

  it(`art style preview on ${platform}: a tab switch rolls back the preview, and the tab stays clean`, async () => {
    const style: GraphicObject["style"] = { fillMode: "solid", fillColor: "#ef8a24", strokeColor: "#ef8a24", strokeWidth: 2 };
    await mount(platform, rect(style), "tool.select", false, async host => {
      const { otherId, other, before } = await addOtherTab(host);
      await host.command("object.style.target.fill");
      await palette(PALETTE_COMMAND_PREVIEW_EVENT, "object.color.red");
      // Setup: the preview wrote the fill only and nothing was committed yet.
      const previewed = readState(host);
      expect(rectA(previewed.document).style).toMatchObject({ fillColor: "#b3261e", strokeColor: "#ef8a24" });
      expect(previewed.dirty).toBe(false);
      expect(previewed.canUndo).toBe(false);
      expect(previewed.canRedo).toBe(false);

      await awayAndBack(host, otherId, other);
      // Rollback, not settlement: the pre-hover fill is back, nothing was recorded, and the file stays clean.
      const rolledBack = readState(host);
      expect(rolledBack.tabId).toBe("initial");
      expect(rolledBack.document).toEqual(before.document);
      expect(rectA(rolledBack.document).style).toMatchObject({ fillColor: "#ef8a24", strokeColor: "#ef8a24" });
      expect(rolledBack.dirty).toBe(false);
      expect(rolledBack.canUndo).toBe(false);
      expect(rolledBack.canRedo).toBe(false);
      // Both palette slots were cleared by the rollback, so a late cancel finds nothing.
      await palette(PALETTE_COMMAND_CANCEL_EVENT, "palette.preview.cancel");
      const late = readState(host);
      expect(late.document).toEqual(rolledBack.document);
      expect(late.dirty).toBe(false);
      expect(late.canUndo).toBe(false);
      expect(late.canRedo).toBe(false);
      await expectHistory(host, { past: 0, future: 0 });
      expectQuiet(host);
    });
  });

  it(`molecule inspector preview on ${platform}: a tab switch rolls back the bond color, and the tab stays clean`, async () => {
    const { document, moleculeId } = bondMolecule();
    await mount(platform, document, "tool.bond", false, async (host, pristine) => {
      const { otherId, other, before } = await addOtherTab(host);
      await palette(PALETTE_COMMAND_PREVIEW_EVENT, moleculeStructureBondColorCommandId("#0000ff"));
      // Setup: the preview changed the style only and nothing was committed yet.
      const previewed = readState(host);
      expect(moleculeIn(previewed.document, moleculeId).style.bondColor).toBe("#0000ff");
      expectSameChemistry(host.document(), pristine);
      expect(previewed.dirty).toBe(false);
      expect(previewed.canUndo).toBe(false);
      expect(previewed.canRedo).toBe(false);

      await awayAndBack(host, otherId, other);
      // Rollback, not settlement: the pre-hover color is back, nothing was recorded, and the file stays clean.
      const rolledBack = readState(host);
      expect(rolledBack.tabId).toBe("initial");
      expect(rolledBack.document).toEqual(before.document);
      expect(moleculeIn(rolledBack.document, moleculeId).style.bondColor).toBe("#000000");
      expect(rolledBack.dirty).toBe(false);
      expect(rolledBack.canUndo).toBe(false);
      expect(rolledBack.canRedo).toBe(false);
      expectSameChemistry(host.document(), pristine);
      await palette(PALETTE_COMMAND_CANCEL_EVENT, "palette.preview.cancel");
      const late = readState(host);
      expect(late.document).toEqual(rolledBack.document);
      expect(late.dirty).toBe(false);
      expect(late.canUndo).toBe(false);
      expect(late.canRedo).toBe(false);
      await expectHistory(host, { past: 0, future: 0 });
    });
  });
});
