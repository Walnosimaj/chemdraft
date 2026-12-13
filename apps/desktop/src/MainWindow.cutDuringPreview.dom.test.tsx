// @vitest-environment jsdom
// Ledger cut-during-preview-commits-preview. (7) Cmd/Ctrl+X during a palette hover preview or a typed Rotate entry:
// the clipboard gets the flush base's selection (the drawing before the preview), and the delete starts from that
// same base. The preview is rolled back, never committed: one Undo entry, and Undo restores the drawing from before
// the preview exactly. (6) A slow clipboard write that outlasts a tab switch deletes nothing anywhere: an object
// with the same id on the other tab survives, and so does the cut object on the tab the Cut started on. A cut
// object that changed during the write is not deleted either. A normal Cut is unchanged. Real keys and commands.
// (Round 2) What a Cut deletes is exactly what it copied: a dependent attached to a cut object during the write
// (a conditions label on a selected arrow) refuses the delete. A refused delete commit is reported as such, and a
// Cut that deleted nothing leaves a copy's paste run, so the next paste is offset from the surviving original.
import { act } from "react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { applyPatches, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import { setReactionArrowConditions } from "@chemdraft/document-workflow-core";
import { ensureOclResources } from "@chemdraft/ocl-adapter";
import { ensureRdkit, resetRdkitForTesting, setRdkitModuleLoader } from "@chemdraft/rdkit-adapter";
import { assistantDocumentContentUnchanged } from "./assistant/historyPort";
import { readClipboardPayload, writeClipboardItems } from "./clipboard";
import { activateDocumentTabCommandId, moleculeStructureBondColorCommandId, selectionNudgeCommandId } from "./commands";
import { CHEMDRAFT_SELECTION_CLIPBOARD_TYPE, createNativeArtLineGraphicObject, createNativeSingleBondMolecule, createPhase4Document,
  createSelectionClipboardPayload, selectDocumentObjects, serializeSelectionClipboardPayload } from "./documentWorkflow";
import { selectionClipboardImageItems } from "./selectionClipboard";
import { commitUserEditForTests } from "./testing/userEditCommit";
import { deferred } from "./testSupport/deferred";
import { installDomRdkitLoader } from "./testSupport/rdkitIdentity";
import { sessionDriver, type SessionHost, type SessionPlatform } from "./testSupport/sessionDrivers";
import { keyWitnessed, withSessionHost } from "./testSupport/sessionAssertions";
import { PALETTE_COMMAND_PREVIEW_EVENT } from "./window-manager";

// Arms a chemistry refusal of the Cut's delete commit (CHEMISTRY_EDIT), as the commit funnel would report one.
const refuseChemistryEdit = vi.hoisted(() => ({ armed: false, message: "Test refusal: the delete would change chemistry" }));
vi.mock("./commitChemistryGuard", async original => {
  const actual = await original<typeof import("./commitChemistryGuard")>();
  const CHEMISTRY_EDIT = {
    get kind() { return refuseChemistryEdit.armed ? "preserve" as const : actual.CHEMISTRY_EDIT.kind; },
    reason: "chemistry edit"
  } as unknown as typeof actual.CHEMISTRY_EDIT;
  return {
    ...actual,
    CHEMISTRY_EDIT,
    policyChemistryRefusals: (...args: Parameters<typeof actual.policyChemistryRefusals>) =>
      refuseChemistryEdit.armed && args[0] === CHEMISTRY_EDIT ? [refuseChemistryEdit.message] : actual.policyChemistryRefusals(...args)
  };
});
const native = vi.hoisted(() => ({
  saveSession: vi.fn(async () => undefined),
  writeFile: vi.fn(async () => undefined)
}));
vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("@scena/react-ruler", () => ({ default: () => <canvas /> }));
vi.mock("./clipboard", async original => ({
  ...await original<typeof import("./clipboard")>(),
  writeClipboardText: vi.fn(async () => true),
  writeClipboardTextItems: vi.fn(async () => true),
  writeClipboardItems: vi.fn(),
  readClipboardPayload: vi.fn()
}));
// The selection copy's image step rasterizes natively; stand in with the JSON item and a token PNG.
vi.mock("./selectionClipboard", () => ({ selectionClipboardImageItems: vi.fn() }));
vi.mock("./window-manager", async original => ({
  ...await original<typeof import("./window-manager")>(),
  isDesktopRuntime: () => true,
  loadDocumentSession: async () => undefined,
  saveDocumentSession: native.saveSession,
  loadToolsetLayoutState: async () => undefined,
  listToolsetWindowStates: async () => [],
  setToolbarsMenu: async () => {},
  listenForQuitFlushRequest: async () => () => {},
  listenForQuitPromptRequest: async () => () => {},
  listenForQuitSettings: async () => () => {},
  setQuitPromptEnabled: async () => {}
}));
// The window title is set natively; nothing native runs here.
vi.mock("@tauri-apps/api/core", async original => ({
  ...await original<typeof import("@tauri-apps/api/core")>(), invoke: vi.fn(async () => undefined)
}));
vi.mock("@tauri-apps/plugin-fs", async original => ({
  ...await original<typeof import("@tauri-apps/plugin-fs")>(), writeTextFile: native.writeFile
}));

beforeAll(async () => {
  await ensureOclResources();
  installDomRdkitLoader();
  installDomRdkitLoader(setRdkitModuleLoader);
  await ensureRdkit();
});
afterAll(() => resetRdkitForTesting());

const CUT = "Cut ChemDraft selection";
const DELETED_NOTHING = "Cut copied the selection but deleted nothing";
const DOCUMENT_CHANGED = "Cut copied the selection but deleted nothing: its drawing is no longer showing";
const OBJECTS_CHANGED = "Cut copied the selection but deleted nothing: the selection changed while it was being copied";
const CLIPBOARD_OK = { ok: true, written: [CHEMDRAFT_SELECTION_CLIPBOARD_TYPE, "image/png"], failed: [], warnings: [] };

const same = (a: ChemDraftDocument, b: ChemDraftDocument) => assistantDocumentContentUnchanged(a, b);
const selectionJson = (document: ChemDraftDocument) => {
  const payload = createSelectionClipboardPayload(document);
  if (!payload) throw new Error("Expected a selection to copy.");
  return serializeSelectionClipboardPayload(payload);
};
const objectIds = (document: ChemDraftDocument) => document.pages.flatMap(page => page.objects.map(object => object.id));
const bondColor = (document: ChemDraftDocument) =>
  document.pages[0]!.objects.find(object => object.type === "molecule")?.style.bondColor;

/** One selected black single-bond molecule. */
function bondMolecule(): ChemDraftDocument {
  let drawing = createPhase4Document("Cut during preview");
  const molecule = createNativeSingleBondMolecule(drawing, { x: 200, y: 200 });
  molecule.style.bondColor = "#000000";
  drawing = applyPatches(drawing, [{ op: "addObject", pageId: drawing.pages[0]!.id, object: molecule }]);
  return selectDocumentObjects(drawing, drawing.pages[0]!.id, [molecule.id]);
}

async function settle() {
  await act(async () => {
    await vi.dynamicImportSettled();
    await new Promise(resolve => setTimeout(resolve, 0));
  });
}

/** The JSON the canvas copy wrote, from the `index`th clipboard write. */
function copiedJson(index = 0): string | undefined {
  const items = vi.mocked(writeClipboardItems).mock.calls[index]![0];
  const json = items.find(item => item.type === CHEMDRAFT_SELECTION_CLIPBOARD_TYPE);
  return json && "text" in json ? json.text : undefined;
}

/**
 * Cmd/Ctrl+X as the WebView delivers it: the keydown falls through unprevented to the native clipboard event
 * (MainWindow's handleCut), which the WebView fires at the focused element. jsdom fires none of its own, so the test
 * sends it. A typed entry's field gives up focus first, so the chord is the canvas Cut (the entry stays open).
 */
async function cutByChord(host: SessionHost, platform: SessionPlatform) {
  const field = window.document.activeElement;
  if (field instanceof HTMLInputElement) await act(async () => { field.blur(); });
  expect(window.document.activeElement).not.toBeInstanceOf(HTMLInputElement);
  const chord: KeyboardEventInit = { code: "KeyX", metaKey: platform === "macos", ctrlKey: platform !== "macos" };
  expect((await keyWitnessed(host, "x", chord)).defaultPrevented, "the chord falls through to the cut event").toBe(false);
  const cut = new Event("cut", { bubbles: true, cancelable: true });
  await act(async () => { (window.document.activeElement ?? window.document.body).dispatchEvent(cut); });
  await host.keyUp("x", chord);
  expect(cut.defaultPrevented, "the canvas takes the cut").toBe(true);
}

async function withCutHost(document: () => ChemDraftDocument, tool: string, platform: SessionPlatform,
  body: (host: SessionHost) => Promise<void>) {
  vi.clearAllMocks();
  vi.mocked(selectionClipboardImageItems).mockReset().mockImplementation(async (_source, payload) => ({
    items: [{ type: CHEMDRAFT_SELECTION_CLIPBOARD_TYPE, text: serializeSelectionClipboardPayload(payload), required: true },
      { type: "image/png", bytes: Uint8Array.from([137, 80]), required: true }], warnings: []
  }));
  vi.mocked(writeClipboardItems).mockReset().mockResolvedValue(CLIPBOARD_OK);
  await withSessionHost({ document: document(), platform, tool, nativePalette: false }, body);
}

/** Undo by key, once: the drawing it brings back must be `expected`, with nothing further to undo than before. */
async function undoOnceTo(host: SessionHost, expected: ChemDraftDocument, couldUndo: boolean) {
  await host.commandKey("z");
  await host.flushFrames();
  expect(host.document().pages, "Undo restores the drawing from before the preview").toEqual(expected.pages);
  expect(same(host.document(), expected)).toBe(true);
  expect(host.canUndo(), "the Cut was one Undo entry").toBe(couldUndo);
}

describe.each(["macos", "windows"] as const)("Cut during a preview deletes from the flush base (%s)", platform => {
  it("a palette hover color: the clipboard holds the original, and one Undo restores the original, not the hover", () =>
    withCutHost(bondMolecule, "tool.bond", platform, async host => {
      const base = host.document();
      const couldUndo = host.canUndo();
      await act(async () => window.dispatchEvent(new CustomEvent(PALETTE_COMMAND_PREVIEW_EVENT,
        { detail: { commandId: moleculeStructureBondColorCommandId("#0000ff") } })));
      expect(bondColor(host.document()), "the hover previews").toBe("#0000ff");
      expect(selectionJson(host.document())).not.toBe(selectionJson(base));

      await cutByChord(host, platform);
      await vi.waitFor(() => expect(writeClipboardItems).toHaveBeenCalledTimes(1));
      await settle();
      expect(copiedJson()).toBe(selectionJson(base));
      expect(host.status()).toContain(CUT);
      expect(host.document().pages[0]!.objects.some(object => object.type === "molecule"), "the molecule is cut").toBe(false);

      await undoOnceTo(host, base, couldUndo);
      expect(bondColor(host.document())).toBe("#000000");
    }));

  it("a typed Rotate entry: the clipboard holds the original, and one Undo restores the unrotated drawing", () => {
    const driver = sessionDriver("rotate-molecule");
    return withCutHost(() => driver.document(), "tool.select", platform, async host => {
      const base = host.document();
      const couldUndo = host.canUndo();
      // The entry reclaims focus on timers (0/16/80/250 ms after it opens). Open it under fake timers and run
      // those reclaims to completion here, so none can refocus the field between cutByChord's blur and its Cut.
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        await host.command("layout.rotateMolecule");
        await act(async () => { vi.runAllTimers(); });
      } finally { vi.useRealTimers(); }
      const input = host.container.querySelector<HTMLInputElement>('[aria-label="Z rotation degrees"]');
      expect(input).not.toBeNull();
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "30");
        input!.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(same(host.document(), base), "the rotation previews").toBe(false);
      expect(selectionJson(host.document())).not.toBe(selectionJson(base));

      await cutByChord(host, platform);
      await vi.waitFor(() => expect(writeClipboardItems).toHaveBeenCalledTimes(1));
      await settle();
      expect(copiedJson()).toBe(selectionJson(base));
      expect(host.status()).toContain(CUT);
      const cutIds = base.selection.objectIds;
      expect(cutIds.length).toBeGreaterThan(0);
      for (const id of cutIds) expect(objectIds(host.document()), "the selection is cut").not.toContain(id);
      expect(host.container.querySelector('[aria-label="Z rotation degrees"]'), "the entry closed").toBeNull();

      await undoOnceTo(host, base, couldUndo);
    });
  });

  it("a normal Cut: the clipboard holds the selection, and one Undo brings it back", () =>
    withCutHost(bondMolecule, "tool.bond", platform, async host => {
      const base = host.document();
      const couldUndo = host.canUndo();
      await cutByChord(host, platform);
      await vi.waitFor(() => expect(writeClipboardItems).toHaveBeenCalledTimes(1));
      await settle();
      expect(copiedJson()).toBe(selectionJson(base));
      expect(host.status()).toBe(CUT);
      expect(host.document().pages[0]!.objects.some(object => object.type === "molecule")).toBe(false);
      expect(host.canUndo()).toBe(true);
      await undoOnceTo(host, base, couldUndo);
    }));
});

describe.each(["macos", "windows"] as const)("Cut with a slow clipboard write deletes only where it started (%s)", platform => {
  it("a tab switch during the write: the same-id object on the other tab survives, and nothing is deleted on either tab", () =>
    withCutHost(bondMolecule, "tool.bond", platform, async host => {
      const base = host.document();
      const [moleculeId] = base.selection.objectIds;
      expect(moleculeId).toBeDefined();
      const slow = deferred<typeof CLIPBOARD_OK>();
      vi.mocked(writeClipboardItems).mockReset().mockReturnValue(slow.promise);

      await cutByChord(host, platform);
      await vi.waitFor(() => expect(writeClipboardItems).toHaveBeenCalledTimes(1));

      // While the clipboard is still writing: a new tab, holding an object with the very same id.
      await host.command("document.new");
      const otherTab = host.activeTabId();
      expect(otherTab).not.toBe("initial");
      await act(async () => { expect(commitUserEditForTests(selectDocumentObjects(base, base.pages[0]!.id, []), "Paste")).toBe(true); });
      expect(objectIds(host.document())).toContain(moleculeId);
      const otherBefore = host.document();

      await act(async () => { slow.resolve(CLIPBOARD_OK); await slow.promise; });
      await settle();
      expect(copiedJson()).toBe(selectionJson(base));
      expect(host.activeTabId()).toBe(otherTab);
      expect(objectIds(host.document()), "the other tab's object with the same id survives").toContain(moleculeId);
      expect(host.document()).toBe(otherBefore);
      expect(host.status()).toBe(DOCUMENT_CHANGED);

      // The tab the Cut started on is left as it was: nothing was deleted anywhere.
      await host.command(activateDocumentTabCommandId("initial"));
      expect(objectIds(host.document())).toContain(moleculeId);
      expect(same(host.document(), base)).toBe(true);
    }));

  it("the cut object changes during the write: nothing is deleted, and the status says so", () =>
    withCutHost(bondMolecule, "tool.bond", platform, async host => {
      const base = host.document();
      const [moleculeId] = base.selection.objectIds;
      const slow = deferred<typeof CLIPBOARD_OK>();
      vi.mocked(writeClipboardItems).mockReset().mockReturnValue(slow.promise);

      await cutByChord(host, platform);
      await vi.waitFor(() => expect(writeClipboardItems).toHaveBeenCalledTimes(1));
      await host.command(selectionNudgeCommandId("right", true));
      const nudged = host.document();
      expect(same(nudged, base), "the nudge moved the molecule").toBe(false);

      await act(async () => { slow.resolve(CLIPBOARD_OK); await slow.promise; });
      await settle();
      expect(host.status()).toBe(OBJECTS_CHANGED);
      expect(objectIds(host.document())).toContain(moleculeId);
      expect(host.document()).toBe(nudged);
    }));
});

/** A selected reaction arrow, with nothing attached to it. */
function bareArrow(): ChemDraftDocument {
  let drawing = createPhase4Document("Cut an arrow");
  const arrow = createNativeArtLineGraphicObject(drawing, { x: 150, y: 300 }, { x: 390, y: 300 }, "tool.art.reactionArrow")!;
  drawing = applyPatches(drawing, [{ op: "addObject", pageId: drawing.pages[0]!.id, object: arrow }]);
  return selectDocumentObjects(drawing, drawing.pages[0]!.id, [arrow.id]);
}
const CONDITIONS = { side: "above" as const, spans: [{ text: "80 °C, 2 h", script: "normal" as const }] };
const moleculesOf = (document: ChemDraftDocument) =>
  document.pages[0]!.objects.filter((object): object is MoleculeObject => object.type === "molecule");

/** A Cut whose clipboard write is held until `during` has run, then finishes. */
async function cutWithSlowWrite(host: SessionHost, platform: SessionPlatform, during: () => Promise<void>) {
  const slow = deferred<typeof CLIPBOARD_OK>();
  vi.mocked(writeClipboardItems).mockReset().mockReturnValue(slow.promise);
  await cutByChord(host, platform);
  await vi.waitFor(() => expect(writeClipboardItems).toHaveBeenCalledTimes(1));
  await during();
  await act(async () => { slow.resolve(CLIPBOARD_OK); await slow.promise; });
  await settle();
}

describe.each(["macos", "windows"] as const)("Cut deletes exactly what it copied (%s)", platform => {
  it("a conditions label attached to the cut arrow during the write: nothing is deleted, both survive, the clipboard has the copy", () =>
    withCutHost(bareArrow, "tool.select", platform, async host => {
      const base = host.document();
      const [arrowId] = base.selection.objectIds;
      expect(arrowId).toBeDefined();
      let labelled: ChemDraftDocument | undefined;
      await cutWithSlowWrite(host, platform, async () => {
        // A plugin or the assistant attaches a label to the selected arrow while the clipboard is writing.
        await act(async () => {
          expect(commitUserEditForTests(setReactionArrowConditions(host.document(), arrowId!, CONDITIONS), "Conditions")).toBe(true);
        });
        labelled = host.document();
      });
      const label = labelled!.pages[0]!.objects.find(object => object.type === "text");
      expect(label, "the label was attached").toBeDefined();
      expect(copiedJson()).toBe(selectionJson(base));
      expect(copiedJson()).not.toContain(label!.id);
      expect(objectIds(host.document()), "the arrow survives").toContain(arrowId);
      expect(objectIds(host.document()), "the label that was never copied survives").toContain(label!.id);
      expect(host.document()).toBe(labelled);
      expect(host.status()).toBe(OBJECTS_CHANGED);
    }));

  it("a refused delete commit: the drawing is intact, and the status says nothing was deleted and why", () =>
    withCutHost(bondMolecule, "tool.bond", platform, async host => {
      const base = host.document();
      const [moleculeId] = base.selection.objectIds;
      try {
        await cutWithSlowWrite(host, platform, async () => { refuseChemistryEdit.armed = true; });
      } finally { refuseChemistryEdit.armed = false; }
      expect(copiedJson()).toBe(selectionJson(base));
      expect(objectIds(host.document())).toContain(moleculeId);
      expect(same(host.document(), base)).toBe(true);
      expect(host.status()).not.toContain(CUT);
      expect(host.status()).toContain(DELETED_NOTHING);
      expect(host.status()).toContain(refuseChemistryEdit.message);
    }));

  it("a paste after a refused Cut lands offset from the surviving original, not on top of it", () =>
    withCutHost(bondMolecule, "tool.bond", platform, async host => {
      const base = host.document();
      const original = moleculesOf(base)[0]!;
      try {
        await cutWithSlowWrite(host, platform, async () => { refuseChemistryEdit.armed = true; });
      } finally { refuseChemistryEdit.armed = false; }
      expect(objectIds(host.document())).toContain(original.id);
      const json = copiedJson()!;
      vi.mocked(readClipboardPayload).mockReset().mockResolvedValue({
        types: [CHEMDRAFT_SELECTION_CLIPBOARD_TYPE], textItems: [{ type: CHEMDRAFT_SELECTION_CLIPBOARD_TYPE, text: json }]
      });
      await host.command("clipboard.paste");
      await settle();
      await vi.waitFor(() => expect(moleculesOf(host.document())).toHaveLength(2));
      const pasted = moleculesOf(host.document()).find(molecule => molecule.id !== original.id)!;
      const moved = Math.hypot(pasted.atoms[0]!.x - original.atoms[0]!.x, pasted.atoms[0]!.y - original.atoms[0]!.y);
      expect(moved, "the paste is offset from the original").toBeGreaterThan(1);
    }));
});
