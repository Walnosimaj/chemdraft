// @vitest-environment jsdom
// F-save-during-preview, round 3: one preview registry, one flush base, one dirty rule. A MATRIX of every preview
// source against every reader that persists or copies the document. For each cell: what is written or copied is
// the document from before the EARLIEST active preview (the flush base), never a preview; and the unsaved flag is
// exactly "the flush base differs from the file". A press that previews nothing registers
// nothing, and a second pointer's press is refused while a held gesture previews (one gesture at a time). A second
// matrix ends each source three ways (release, Escape, back to its start then release) after a
// Save by key during the hold, on two platforms, and checks the flag. A third copies the selection by Cmd/Ctrl+C
// during the typed and hover previews, on two platforms. Real gestures, keys and commands.
import { readFileSync } from "node:fs";
import { act } from "react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { applyPatches, deserializeDocument, type ChemDraftDocument, type MoleculeObject, type TableObject } from "@chemdraft/chem-core";
import { openChemDraftPayload } from "@chemdraft/cdx-compat";
import { planTableLayout } from "@chemdraft/layout-engine";
import { ensureOclResources } from "@chemdraft/ocl-adapter";
import { ensureRdkit, resetRdkitForTesting, setRdkitModuleLoader } from "@chemdraft/rdkit-adapter";
import { assistantDocumentContentUnchanged } from "./assistant/historyPort";
import { writeClipboardItems, writeClipboardText, writeClipboardTextItems } from "./clipboard";
import { activateDocumentTabCommandId, drawnStructureSettingsTemplateExportCommandId, moleculeStructureBondColorCommandId,
  objectCustomColorCommandId, selectionNudgeCommandId } from "./commands";
import { createDocumentFileSave } from "./documentFileFormats";
import { createDocumentSessionSource, DOCUMENT_SESSION_SAVE_DEBOUNCE_MS, type DocumentSessionEnvelope } from "./documentSession";
import { CHEMDRAFT_SELECTION_CLIPBOARD_TYPE, clearNativeArrowStyleDefaults, copyAsScopedDocument, createNativeSingleBondMolecule,
  createPhase4Document, createSelectionClipboardPayload, exportPhase4Svg, insertNativeArtGraphicObject, insertNativeBracket,
  selectDocumentObjects, serializeSelectionClipboardPayload } from "./documentWorkflow";
import { toggleBracketRepeatUnit } from "./bracketCommands";
import { setNativePromptProvider } from "./nativePrompt";
import type { ExportOptions } from "./dialogs/exportOptions";
import { exportFixture } from "./dialogs/exportTestFixtures";
import { RUNTIME_BUILD_STATUS_FILE } from "./runtimeBuildStatus";
import { selectionClipboardImageItems } from "./selectionClipboard";
import { copyAsMolfileForExport } from "./structureListExport";
import { installDomRdkitLoader } from "./testSupport/rdkitIdentity";
import { sessionDriver, type SessionGesture, type SessionHost, type SessionPlatform } from "./testSupport/sessionDrivers";
import { keyWitnessed, withSessionHost } from "./testSupport/sessionAssertions";
import { PALETTE_COMMAND_CANCEL_EVENT, PALETTE_COMMAND_COMMIT_EVENT, PALETTE_COMMAND_PREVIEW_EVENT,
  type QuitFlushPhase } from "./window-manager";

const SAVE_PATH = "/tmp/matrix.chemdraft";
const SAVE_AS_PATH = "/tmp/elsewhere/matrix-copy.chemdraft";
const SAVED = "Saved matrix.chemdraft";
const QUIT_PROMPT = "Save changes before quitting?";
const HELD_REFUSAL = "Finish or cancel the current drag first";
const ARROW_DEFAULTS_KEY = "chemdraft.arrowStyleDefaults.v1";

const native = vi.hoisted(() => ({
  saveSession: vi.fn<(value: DocumentSessionEnvelope, options?: { strict?: boolean }) => Promise<void>>(),
  writeFile: vi.fn<(path: string, contents: string) => Promise<void>>(),
  quitFlush: undefined as undefined | ((phase: QuitFlushPhase, requestId: number) => Promise<void>),
  promptQuit: undefined as undefined | ((id: number) => Promise<void>),
  quit: vi.fn(),
  /** What the native Save panel returns next. */
  savePath: "/tmp/matrix.chemdraft",
  /** The handlers MainWindow gave its dialog coordinator. */
  dialogOwner: undefined as undefined | { previewExport: (tabId: string, options: ExportOptions, live: () => boolean) => Promise<unknown> }
}));
// The Export dialog's automatic preview is on, as in the app's default settings.
vi.mock("./dialogs/useExportPreviewEnabled", () => ({ useExportPreviewEnabled: () => true }));
vi.mock("./dialogs/DialogCoordinator", async original => {
  const mod = await original<typeof import("./dialogs/DialogCoordinator")>();
  class RecordingDialogCoordinator extends mod.DialogCoordinator {
    constructor(...args: ConstructorParameters<typeof mod.DialogCoordinator>) {
      super(...args);
      native.dialogOwner = args[1] as typeof native.dialogOwner;
    }
  }
  return { ...mod, DialogCoordinator: RecordingDialogCoordinator };
});
vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("@scena/react-ruler", () => ({ default: () => <canvas /> }));
vi.mock("./clipboard", async original => ({
  ...await original<typeof import("./clipboard")>(),
  writeClipboardText: vi.fn(async () => true),
  writeClipboardTextItems: vi.fn(async () => true),
  writeClipboardItems: vi.fn()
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
  listenForQuitFlushRequest: async (handler: NonNullable<typeof native.quitFlush>) => {
    native.quitFlush = handler; return () => { native.quitFlush = undefined; };
  },
  listenForQuitPromptRequest: async (handler: (id: number) => Promise<void>) => {
    native.promptQuit = handler; return () => { native.promptQuit = undefined; };
  },
  listenForQuitSettings: async () => () => {},
  setQuitPromptEnabled: async () => {},
  prepareQuitPrompt: async () => true,
  resumeQuitAfterPrompt: async () => true,
  reportQuitPromptShowing: async () => true,
  cancelQuit: async () => "cancelled",
  confirmQuitAfterFlush: native.quit,
  confirmPromptedQuit: native.quit
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: async () => native.savePath }));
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

// ── Reading what was written ───────────────────────────────────────────────────────────────────────

function reopenPages(contents: string): ChemDraftDocument["pages"] {
  const document = openChemDraftPayload(contents).document;
  if (!document) throw new Error("The written text did not reopen as a document.");
  return document.pages;
}
/** A document as Save writes it, reopened. */
function asSaved(document: ChemDraftDocument) {
  const result = createDocumentFileSave(document);
  if (result.kind !== "text") throw new Error("Expected a text save.");
  return reopenPages(result.contents);
}
/** A document as the session writes it, reopened. */
function asSession(document: ChemDraftDocument) {
  return reopenPages(createDocumentSessionSource(document).contents);
}
function fileWrites(): string[] {
  for (const [path] of native.writeFile.mock.calls) expect([SAVE_PATH, SAVE_AS_PATH, RUNTIME_BUILD_STATUS_FILE]).toContain(path);
  return native.writeFile.mock.calls.filter(([path]) => path === SAVE_PATH || path === SAVE_AS_PATH).map(([, contents]) => contents);
}
async function settle() {
  await act(async () => {
    await vi.dynamicImportSettled();
    await import("@tauri-apps/plugin-fs");
    await vi.advanceTimersByTimeAsync(0);
    await vi.dynamicImportSettled();
  });
}
async function awaitFileWrites(count: number) {
  for (let round = 0; round < 40 && fileWrites().length < count; round += 1) await settle();
  expect(fileWrites()).toHaveLength(count);
}
async function advanceAutosave() {
  await act(async () => { await vi.advanceTimersByTimeAsync(DOCUMENT_SESSION_SAVE_DEBOUNCE_MS + 100); });
}
/** The newest session write: its first tab's reopened pages and unsaved flag. */
function lastSessionTab(index = 0) {
  const call = native.saveSession.mock.calls.at(-1);
  if (!call) throw new Error("Expected a session write.");
  const tab = call[0].tabs?.[index];
  if (!tab) throw new Error("Expected the session's tab.");
  return { pages: reopenPages(tab.contents), dirty: tab.dirty };
}
const copyMol = async (document: ChemDraftDocument) => copyAsMolfileForExport(document, "v3000", []);
const copySvg = async (document: ChemDraftDocument) =>
  (await exportPhase4Svg(copyAsScopedDocument(document), { includeWarnings: false, title: "matrix" })).contents;
const same = (a: ChemDraftDocument, b: ChemDraftDocument) => assistantDocumentContentUnchanged(a, b);

// ── The preview sources ────────────────────────────────────────────────────────────────────────────

interface Active {
  /** The flush base: the document from before the earliest active preview. */
  readonly base: ChemDraftDocument;
  release(): Promise<void>;
  escape(): Promise<void>;
  /** Brings the preview back to where it started, then commits it; absent where that has no meaning. */
  returnToStart?(): Promise<void>;
}
interface Source {
  readonly id: string;
  readonly tool: string;
  readonly nativePalette?: boolean;
  /** Whether a preview is in the document while held (an idle press shows the other pointer's). */
  readonly previews: boolean;
  /** A held pointer gesture refuses commands such as Copy As (decision 2). */
  readonly copyRefusedWhileHeld: boolean;
  /** Whether the preview can be brought back to its start and then committed. */
  readonly returnsToStart: boolean;
  document(): ChemDraftDocument;
  begin(host: SessionHost): Promise<Active>;
}

async function typeInto(host: SessionHost, label: string, value: string) {
  const input = host.container.querySelector<HTMLInputElement>(`[aria-label="${label}"]`);
  expect(input, label).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input!.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function submitEntry(host: SessionHost, label: string) {
  const form = host.container.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!.form;
  expect(form).not.toBeNull();
  await act(async () => { form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
}
async function palette(event: string, commandId: string) {
  await act(async () => window.dispatchEvent(new CustomEvent(event, { detail: { commandId } })));
}
async function escape(host: SessionHost) {
  await keyWitnessed(host, "Escape");
  await host.flushFrames();
}

/** A held pointer gesture of a session driver, ended by release, Escape, or a move back to its press point. */
function heldDriver(id: string, driverId: string): Source {
  const driver = sessionDriver(driverId);
  return {
    id, tool: driver.tool, previews: true, copyRefusedWhileHeld: true, returnsToStart: driverId !== "placement-bond-on-page",
    document: () => driver.document(),
    async begin(host) {
      await driver.prepare?.(host);
      const base = host.document();
      const gesture = await driver.begin(host);
      return {
        base,
        release: () => gesture.release(),
        escape: () => escape(host),
        returnToStart: driverId === "placement-bond-on-page" ? undefined : async () => {
          await host.pointerToOwner("pointermove", gesture.start, gesture.pointerId);
          await host.flushFrames();
          await host.pointerToOwner("pointerup", gesture.start, gesture.pointerId);
          await host.flushFrames();
        }
      };
    }
  };
}

// One pointer gesture at a time (owner ruling 2026-12-12, R-HD-03a): while a pointer holds a canvas gesture (and
// still has its capture), a press from another pointer is refused with the #674 message and starts nothing, whether
// the held gesture previews yet or not (round 5 drops round 4's palm rule, which ended an idle held press).

type SecondPress = "the same rotate handle" | "a resize corner" | "a second Bond press";

/** Pointer 2's press, where `second` says, during pointer 1's held gesture. Returns the press point. */
async function pressSecond(host: SessionHost, second: SecondPress, first: SessionGesture): Promise<{ x: number; y: number }> {
  if (second === "a second Bond press") {
    const point = { x: 650, y: 520 };
    await host.pointer(host.page(), "pointerdown", point, 2);
    return point;
  }
  if (second === "the same rotate handle") {
    const handle = host.container.querySelector('[data-selection-rotate-handle="true"]');
    expect(handle, "the rotate handle during the rotate").not.toBeNull();
    await host.pointer(handle!, "pointerdown", first.end, 2);
    return first.end;
  }
  return pressCorner(host, 2);
}

/** Pointer `pointerId` presses the bottom-right resize corner; returns the press point. */
async function pressCorner(host: SessionHost, pointerId: number): Promise<{ x: number; y: number }> {
  const corner = host.container.querySelector('[data-object-resize-corner="bottom-right"]');
  expect(corner, "the resize handle").not.toBeNull();
  const rect = (corner as HTMLElement).getBoundingClientRect();
  const press = { x: rect.left + 1, y: rect.top + 1 };
  await host.pointer(corner!, "pointerdown", press, pointerId);
  return press;
}

/** Drags `pointerId` from `press` by 20 then 40 px on both axes, a frame after each move. */
async function dragBy(host: SessionHost, press: { x: number; y: number }, pointerId: number) {
  for (const step of [20, 40]) {
    await host.pointerToOwner("pointermove", { x: press.x + step, y: press.y + step }, pointerId);
    await host.flushFrames();
  }
  return { x: press.x + 40, y: press.y + 40 };
}

/**
 * A held gesture on pointer 1 that previews (a rotate, or a Bond placement), then pointer 2 presses and tries to drag:
 * refused, nothing changes, and pointer 2 stays down (its moves and release do nothing) while each reader runs.
 * Pointer 1 then releases, cancels or returns to its start normally.
 */
function secondPressRefused(second: SecondPress): Source {
  const bond = second === "a second Bond press";
  const driver = sessionDriver(bond ? "placement-bond-on-page" : "rotate-molecule");
  return {
    id: `a second pointer's press on ${second}, refused while the first previews`,
    tool: driver.tool, previews: true, copyRefusedWhileHeld: true, returnsToStart: !bond,
    document: () => driver.document(),
    async begin(host) {
      await driver.prepare?.(host);
      const base = host.document();
      const first: SessionGesture = await driver.begin(host, { pointerId: 1 });
      const held = host.document();
      expect(same(held, base), "pointer 1 previews").toBe(false);
      const couldUndo = host.canUndo();
      const press = await pressSecond(host, second, first);
      expect(host.status(), "refused with the #674 message").toBe(HELD_REFUSAL);
      expect(host.document(), "the refused press changes nothing").toBe(held);
      const end = await dragBy(host, press, 2);
      expect(host.document(), "pointer 2's moves change nothing").toBe(held);
      expect(host.canUndo(), "no Undo step").toBe(couldUndo);
      const releaseSecond = async () => {
        await host.pointerToOwner("pointerup", end, 2);
        await host.flushFrames();
      };
      return {
        base,
        async release() { await releaseSecond(); await first.release(); },
        // One Escape: only pointer 1 holds a gesture.
        async escape() { await escape(host); await releaseSecond(); },
        returnToStart: bond ? undefined : async () => {
          await host.pointerToOwner("pointermove", first.start, 1);
          await host.flushFrames();
          await host.pointerToOwner("pointerup", first.start, 1);
          await host.flushFrames();
          await releaseSecond();
        }
      };
    }
  };
}

/**
 * The plain rule (R-HD-03a round 5 drops round 4's palm rule): pointer 1 rests on the rotate handle and shows
 * nothing; pointer 2 presses a resize corner. Pointer 1 still holds a canvas gesture, so pointer 2's press is
 * refused with the #674 message and its moves and release do nothing; pointer 1's press is not ended, and its
 * drag then rotates and previews as usual.
 */
function idlePressThenSecond(): Source {
  const rotate = sessionDriver("rotate-molecule");
  return {
    id: "an idle press on pointer 1 refuses pointer 2's resize, then rotates",
    tool: rotate.tool, previews: true, copyRefusedWhileHeld: true, returnsToStart: true,
    document: () => rotate.document(),
    async begin(host) {
      await rotate.prepare?.(host);
      const base = host.document();
      const couldUndo = host.canUndo();
      const palm = await pressIdleRotate(host, 1);
      expect(host.captures.owner(1), "the idle press holds its pointer").toBeDefined();
      expect(host.document(), "an idle press shows nothing").toBe(base);
      const press = await pressCorner(host, 2);
      expect(host.status(), "one gesture at a time: refused").toBe(HELD_REFUSAL);
      expect(host.captures.owner(1), "the idle press is not ended").toBeDefined();
      expect(host.captures.owner(2), "the refused press captures nothing").toBeUndefined();
      const refusedEnd = await dragBy(host, press, 2);
      expect(host.document(), "the refused press's moves do nothing").toBe(base);
      const end = await dragBy(host, palm, 1);
      expect(same(host.document(), base), "pointer 1's rotate previews").toBe(false);
      expect(host.canUndo(), "nothing recorded while held").toBe(couldUndo);
      const releaseSecond = async () => {
        await host.pointerToOwner("pointerup", refusedEnd, 2);
        await host.flushFrames();
      };
      return {
        base,
        async release() {
          const rotated = host.document();
          await releaseSecond();
          expect(host.document(), "the refused press's release does nothing").toBe(rotated);
          await host.pointerToOwner("pointerup", end, 1);
          await host.flushFrames();
        },
        async escape() { await escape(host); await releaseSecond(); },
        async returnToStart() {
          await host.pointerToOwner("pointermove", palm, 1);
          await host.flushFrames();
          await host.pointerToOwner("pointerup", palm, 1);
          await host.flushFrames();
          await releaseSecond();
        }
      };
    }
  };
}

/** Pointer `pointerId` presses the Z rotate handle and does not move. Returns the press point. */
async function pressIdleRotate(host: SessionHost, pointerId: number): Promise<{ x: number; y: number }> {
  host.separatePresses();
  const handle = host.container.querySelector('[data-selection-rotate-handle="true"]');
  expect(handle, "the rotate handle").not.toBeNull();
  const molecule = host.document().pages[0]!.objects.find(object => object.type === "molecule")!;
  const point = { x: molecule.x + molecule.width / 2, y: molecule.y - 30 };
  await host.pointer(handle!, "pointerdown", point, pointerId);
  return point;
}

function bondMolecule(): ChemDraftDocument {
  let drawing = createPhase4Document("Matrix hover");
  const molecule = createNativeSingleBondMolecule(drawing, { x: 200, y: 200 });
  molecule.style.bondColor = "#000000";
  drawing = applyPatches(drawing, [{ op: "addObject", pageId: drawing.pages[0]!.id, object: molecule }]);
  return selectDocumentObjects(drawing, drawing.pages[0]!.id, [molecule.id]);
}

const hoverColor: Source = {
  id: "palette hover color", tool: "tool.bond", nativePalette: false, previews: true, copyRefusedWhileHeld: false,
  returnsToStart: true, document: bondMolecule,
  async begin(host) {
    const base = host.document();
    const blue = moleculeStructureBondColorCommandId("#0000ff");
    await palette(PALETTE_COMMAND_PREVIEW_EVENT, blue);
    return {
      base,
      release: () => palette(PALETTE_COMMAND_COMMIT_EVENT, blue),
      escape: () => palette(PALETTE_COMMAND_CANCEL_EVENT, "palette.preview.cancel"),
      async returnToStart() {
        const black = moleculeStructureBondColorCommandId("#000000");
        await palette(PALETTE_COMMAND_PREVIEW_EVENT, black);
        await palette(PALETTE_COMMAND_COMMIT_EVENT, black);
      }
    };
  }
};

function typedEntry(kind: "rotate" | "stretch"): Source {
  const field = kind === "rotate" ? "Z rotation degrees" : "X stretch percent";
  const driver = sessionDriver("rotate-molecule");
  return {
    id: kind === "rotate" ? "typed Rotate entry" : "typed Stretch entry",
    tool: "tool.select", previews: true, copyRefusedWhileHeld: false, returnsToStart: true, document: () => driver.document(),
    async begin(host) {
      const base = host.document();
      if (kind === "rotate") {
        await host.command("layout.rotateMolecule");
      } else {
        const corner = host.container.querySelector("[data-object-resize-corner]");
        expect(corner).not.toBeNull();
        await act(async () => { corner!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); });
      }
      await typeInto(host, field, kind === "rotate" ? "30" : "150");
      return {
        base,
        release: () => submitEntry(host, field),
        escape: () => escape(host),
        async returnToStart() {
          await typeInto(host, field, kind === "rotate" ? "0" : "100");
          await submitEntry(host, field);
        }
      };
    }
  };
}

const SOURCES: readonly Source[] = [
  heldDriver("held rotate", "rotate-molecule"),
  heldDriver("held part drag", "part-drag"),
  heldDriver("held Bond placement", "placement-bond-on-page"),
  secondPressRefused("the same rotate handle"),
  secondPressRefused("a resize corner"),
  secondPressRefused("a second Bond press"),
  idlePressThenSecond(),
  hoverColor,
  typedEntry("rotate"),
  typedEntry("stretch")
];

// ── The readers ────────────────────────────────────────────────────────────────────────────────────

interface Cell { host: SessionHost; source: Source; active: Active; live: ChemDraftDocument }
interface Reader {
  readonly id: string;
  /** Makes an unsaved edit before the preview, so the reader has something to ask about. */
  readonly needsUnsavedEdit?: boolean;
  read(cell: Cell): Promise<void>;
}

const READERS: readonly Reader[] = [
  {
    id: "Save",
    async read({ host, active }) {
      const before = fileWrites().length;
      await host.command("document.save");
      await awaitFileWrites(before + 1);
      expect(reopenPages(fileWrites().at(-1)!)).toEqual(asSaved(active.base));
      expect(host.status()).toBe(SAVED);
      expect(host.dirty(), "the file holds the flush base").toBe(false);
    }
  },
  {
    id: "Save As",
    async read({ host, active }) {
      const before = fileWrites().length;
      await host.command("document.saveAs");
      await awaitFileWrites(before + 1);
      expect(reopenPages(fileWrites().at(-1)!)).toEqual(asSaved(active.base));
      expect(host.dirty(), "the file holds the flush base").toBe(false);
    }
  },
  {
    id: "autosave",
    async read({ active }) {
      native.saveSession.mockClear();
      await advanceAutosave();
      expect(native.saveSession).toHaveBeenCalled();
      const tab = lastSessionTab();
      expect(tab.pages).toEqual(asSession(active.base));
      // The dirty rule, against the stored flush base: the file already holds it.
      expect(tab.dirty).toBe(false);
    }
  },
  {
    id: "prompted quit Save",
    needsUnsavedEdit: true,
    async read({ host, active }) {
      const before = fileWrites().length;
      native.saveSession.mockClear();
      await act(async () => { await native.promptQuit!(1); });
      await awaitFileWrites(before + 1);
      // The quit's cleanup rolls every preview back first (a hover color is never committed), then Save writes.
      expect(reopenPages(fileWrites().at(-1)!)).toEqual(asSaved(active.base));
      expect(native.quit).toHaveBeenCalledExactlyOnceWith(1);
      const tab = lastSessionTab();
      expect(tab.pages).toEqual(asSession(active.base));
      expect(tab.dirty).toBe(false);
      expect(same(host.document(), active.base)).toBe(true);
    }
  },
  {
    id: "committed quit",
    async read({ host, active }) {
      native.saveSession.mockClear();
      await act(async () => { await native.quitFlush!("committed", 42); });
      expect(native.quit).toHaveBeenCalledExactlyOnceWith(42);
      const tab = lastSessionTab();
      expect(tab.pages).toEqual(asSession(active.base));
      expect(tab.dirty).toBe(false);
      expect(host.dirty()).toBe(false);
    }
  },
  {
    id: "tab switch, then autosave",
    async read({ host, active }) {
      await host.command("document.new");
      expect(host.activeTabId()).not.toBe("initial");
      native.saveSession.mockClear();
      await advanceAutosave();
      expect(native.saveSession).toHaveBeenCalled();
      // The parked tab holds the flush base, unsaved only if that differs from its file (it does not).
      const parked = lastSessionTab(0);
      expect(parked.pages).toEqual(asSession(active.base));
      expect(parked.dirty).toBe(false);
      await host.command(activateDocumentTabCommandId("initial"));
      expect(same(host.document(), active.base)).toBe(true);
      expect(host.dirty()).toBe(false);
    }
  },
  {
    id: "Copy As MOL and SVG",
    async read({ host, source, active, live }) {
      const molWriter = vi.mocked(writeClipboardText);
      const svgWriter = vi.mocked(writeClipboardTextItems);
      molWriter.mockClear();
      svgWriter.mockClear();
      await host.command("clipboard.copyAs.mol");
      if (source.copyRefusedWhileHeld) {
        // A held pointer gesture refuses the command outright: nothing reaches the clipboard at all.
        expect(host.status()).toBe(HELD_REFUSAL);
        await host.command("clipboard.copyAs.svg");
        expect(host.status()).toBe(HELD_REFUSAL);
        await settle();
        expect(molWriter).not.toHaveBeenCalled();
        expect(svgWriter).not.toHaveBeenCalled();
        return;
      }
      await vi.waitFor(() => expect(molWriter).toHaveBeenCalledTimes(1));
      expect(molWriter.mock.calls[0]![0]).toBe(await copyMol(active.base));
      await host.command("clipboard.copyAs.svg");
      await vi.waitFor(() => expect(svgWriter).toHaveBeenCalledTimes(1));
      const items = svgWriter.mock.calls[0]![0] as Array<{ type: string; text: string }>;
      const svg = items.find(item => item.type === "text/plain")!.text;
      expect(svg).toBe(await copySvg(active.base));
      // Discriminating: the live preview would have copied something else.
      if (!same(active.base, live)) expect(await copySvg(live)).not.toBe(svg);
    }
  }
];

// ── The cells ──────────────────────────────────────────────────────────────────────────────────────

async function withMatrixHost(source: Source, platform: SessionPlatform, body: (host: SessionHost) => Promise<void>,
  clock?: string) {
  vi.clearAllMocks();
  native.savePath = SAVE_PATH;
  native.writeFile.mockReset().mockResolvedValue();
  native.saveSession.mockReset().mockResolvedValue();
  vi.mocked(selectionClipboardImageItems).mockReset().mockImplementation(async (_source, payload) => ({
    items: [{ type: CHEMDRAFT_SELECTION_CLIPBOARD_TYPE, text: serializeSelectionClipboardPayload(payload), required: true },
      { type: "image/png", bytes: Uint8Array.from([137, 80]), required: true }], warnings: []
  }));
  vi.mocked(writeClipboardItems).mockReset().mockResolvedValue({ ok: true,
    written: [CHEMDRAFT_SELECTION_CLIPBOARD_TYPE, "image/png"], failed: [], warnings: [] });
  vi.useFakeTimers(clock ? { toFake: ["setTimeout", "clearTimeout", "Date"], now: new Date(clock) }
    : { toFake: ["setTimeout", "clearTimeout"] });
  const restorePrompt = setNativePromptProvider(async prompt => prompt.title === QUIT_PROMPT ? "save" : "cancel");
  try {
    await withSessionHost({ document: source.document(), platform, tool: source.tool, nativePalette: source.nativePalette },
      async host => {
        // The tab gets its file: the written document the dirty rule compares with.
        await host.command("document.save");
        await awaitFileWrites(1);
        // A fixture may save with a compatibility warning (the table fixture does).
        expect(host.status().startsWith(SAVED)).toBe(true);
        expect(host.dirty()).toBe(false);
        await body(host);
      });
  } finally {
    restorePrompt();
    vi.useRealTimers();
  }
}

/** A committed, unsaved nudge of everything; a fixture that had no selection gets none back (a click on empty page). */
async function unsavedEdit(host: SessionHost, source: Source) {
  const selection = [...host.document().selection.objectIds];
  await host.command("edit.selectAll");
  await host.command(selectionNudgeCommandId("right", true));
  expect(host.dirty()).toBe(true);
  if (selection.length === 0) {
    await host.command("tool.select");
    host.separatePresses();
    await host.pointer(host.page(), "pointerdown", { x: 900, y: 700 }, 3);
    await host.pointerToOwner("pointerup", { x: 900, y: 700 }, 3);
    await host.flushFrames();
    expect(host.document().selection.objectIds).toEqual([]);
    await host.command(source.tool);
  }
  await host.flushFrames();
}

describe("every preview source × every reader writes or copies the flush base (macos)", () => {
  for (const source of SOURCES) {
    describe(source.id, () => {
      for (const reader of READERS) {
        it(`${reader.id}`, () => withMatrixHost(source, "macos", async host => {
          if (reader.needsUnsavedEdit) await unsavedEdit(host, source);
          const active = await source.begin(host);
          const live = host.document();
          if (source.previews) expect(same(live, active.base), "the preview is in the document").toBe(false);
          // No preview ever makes a tab unsaved.
          expect(host.dirty()).toBe(reader.needsUnsavedEdit === true);
          await reader.read({ host, source, active, live });
        }));
      }
    });
  }
});

// ── The dirty flag after each way out ──────────────────────────────────────────────────────────────

type Ending = "release" | "Escape" | "back to the start, then release";

function saveChord(platform: SessionPlatform): KeyboardEventInit {
  return { code: "KeyS", metaKey: platform === "macos", ctrlKey: platform !== "macos" };
}

describe.each(["macos", "windows"] as const)("the dirty rule after a Save by key during the preview (%s)", platform => {
  for (const source of SOURCES) {
    const endings: Ending[] = source.returnsToStart ? ["release", "Escape", "back to the start, then release"] : ["release", "Escape"];
    for (const ending of endings) {
      it(`${source.id}: Save, then ${ending}`, () => withMatrixHost(source, platform, async host => {
        const active = await source.begin(host);
        const chord = saveChord(platform);
        expect((await keyWitnessed(host, "s", chord)).defaultPrevented).toBe(true);
        await host.keyUp("s", chord);
        await awaitFileWrites(2);
        // Once, and the flush base.
        expect(reopenPages(fileWrites()[1]!)).toEqual(asSaved(active.base));
        expect(host.dirty(), "saved at the preview").toBe(false);

        if (ending === "release") await active.release();
        else if (ending === "Escape") await active.escape();
        else await active.returnToStart!();
        await host.flushFrames();
        await settle();

        // The rule: unsaved exactly when what the tab now holds differs from the file (the flush base).
        const unsaved = !same(host.document(), active.base);
        expect(host.dirty(), "unsaved exactly when the drawing differs from the file").toBe(unsaved);
        if (ending === "Escape") expect(unsaved, "Escape restores the flush base").toBe(false);
        if (ending === "release") expect(unsaved, "a release commits a change").toBe(true);

        // The next Save writes what the tab holds and cleans it.
        await host.command("document.save");
        await awaitFileWrites(3);
        expect(reopenPages(fileWrites()[2]!)).toEqual(asSaved(host.document()));
        expect(host.dirty()).toBe(false);
      }));
    }
  }
});

// ── Cmd/Ctrl+C selection copy during a typed or hover preview ──────────────────────────────────────

/** The selection as the canvas copy serializes it. */
const selectionJson = (document: ChemDraftDocument) => {
  const payload = createSelectionClipboardPayload(document);
  if (!payload) throw new Error("Expected a selection to copy.");
  return serializeSelectionClipboardPayload(payload);
};

function copyChord(platform: SessionPlatform): KeyboardEventInit {
  return { code: "KeyC", metaKey: platform === "macos", ctrlKey: platform !== "macos" };
}

/**
 * Cmd/Ctrl+C as the WebView delivers it: the keydown falls through unprevented to the native clipboard event
 * (MainWindow's handleCopy), which the WebView then fires at the focused element. jsdom fires no copy event of its
 * own, so the test sends it. Returns whether the canvas took the copy (the event's default was prevented).
 */
async function copyByChord(host: SessionHost, platform: SessionPlatform): Promise<boolean> {
  const chord = copyChord(platform);
  expect((await keyWitnessed(host, "c", chord)).defaultPrevented, "the chord falls through to the copy event").toBe(false);
  const copy = new Event("copy", { bubbles: true, cancelable: true });
  await act(async () => { (window.document.activeElement ?? window.document.body).dispatchEvent(copy); });
  await host.keyUp("c", chord);
  await settle();
  return copy.defaultPrevented;
}

const COPY_SOURCES: readonly Source[] = [typedEntry("rotate"), typedEntry("stretch"), hoverColor];

describe.each(["macos", "windows"] as const)("Cmd/Ctrl+C copies the flush base's selection during a preview (%s)", platform => {
  for (const source of COPY_SOURCES) {
    it(`${source.id}: the copied selection is the pre-preview document's`, () => withMatrixHost(source, platform, async host => {
      const active = await source.begin(host);
      const live = host.document();
      expect(same(live, active.base), "the preview is in the document").toBe(false);
      // Discriminating: the live preview's selection would serialize differently.
      expect(selectionJson(live)).not.toBe(selectionJson(active.base));
      // The typed entry's field takes focus; with focus elsewhere (the entry stays open) the chord is the canvas copy.
      const field = window.document.activeElement;
      if (field instanceof HTMLInputElement) await act(async () => { field.blur(); });
      expect(window.document.activeElement).not.toBeInstanceOf(HTMLInputElement);

      expect(await copyByChord(host, platform), "the canvas takes the copy").toBe(true);
      await vi.waitFor(() => expect(writeClipboardItems).toHaveBeenCalledTimes(1));
      expect(selectionClipboardImageItems).toHaveBeenCalledTimes(1);
      const [copiedSource, copiedPayload] = vi.mocked(selectionClipboardImageItems).mock.calls[0]!;
      expect(copiedSource.pages).toEqual(active.base.pages);
      expect(serializeSelectionClipboardPayload(copiedPayload)).toBe(selectionJson(active.base));
      const items = vi.mocked(writeClipboardItems).mock.calls[0]![0];
      const json = items.find(item => item.type === CHEMDRAFT_SELECTION_CLIPBOARD_TYPE);
      expect(json && "text" in json ? json.text : undefined).toBe(selectionJson(active.base));
      expect(host.status()).toContain("Copied ChemDraft selection");

      // The copy neither ends nor commits the preview, and the tab stays clean.
      expect(host.document()).toEqual(live);
      expect(host.dirty()).toBe(false);
      // Back in the entry's field, Escape cancels it as usual.
      if (field instanceof HTMLInputElement) await act(async () => { field.focus(); });
      await active.escape();
      await host.flushFrames();
      expect(same(host.document(), active.base)).toBe(true);
      expect(host.dirty()).toBe(false);
    }));
  }

  it("held rotate: the chord is refused and nothing reaches the clipboard", () =>
    withMatrixHost(SOURCES[0]!, platform, async host => {
      await SOURCES[0]!.begin(host);
      // Refused: the event is still stopped, so the WebView copies nothing either.
      expect(await copyByChord(host, platform)).toBe(true);
      expect(host.status()).toBe(HELD_REFUSAL);
      expect(selectionClipboardImageItems).not.toHaveBeenCalled();
      expect(writeClipboardItems).not.toHaveBeenCalled();
    }));
});

// ── One pointer gesture at a time: the round-3 findings, with their new outcomes ─────────────────────

/** A host fixture with no preview source of its own. */
function fixture(document: () => ChemDraftDocument, tool: string, nativePalette?: boolean): Source {
  return { id: "fixture", tool, nativePalette, previews: false, copyRefusedWhileHeld: false, returnsToStart: false, document,
    begin: async () => { throw new Error("A fixture has no preview source."); } };
}
async function saveNow(host: SessionHost) {
  const before = fileWrites().length;
  await host.command("document.save");
  await awaitFileWrites(before + 1);
  return reopenPages(fileWrites().at(-1)!);
}
const rotateDriver = sessionDriver("rotate-molecule");
const bondDriver = sessionDriver("placement-bond-on-page");

describe.each(["macos", "windows"] as const)("one pointer gesture at a time (%s)", platform => {
  it("finding 1: a second press on the same rotate handle, idle then dragging, is refused; Save writes the base", () =>
    withMatrixHost(fixture(rotateDriver.document, rotateDriver.tool), platform, async host => {
      await rotateDriver.prepare?.(host);
      const base = host.document();
      const first = await rotateDriver.begin(host, { pointerId: 1 });
      const rotated = host.document();
      const handle = host.container.querySelector('[data-selection-rotate-handle="true"]');
      await host.pointer(handle!, "pointerdown", first.end, 2);
      expect(host.status()).toBe(HELD_REFUSAL);
      expect(await saveNow(host), "idle second press: the file is the base").toEqual(asSaved(base));
      expect(host.dirty()).toBe(false);
      await dragBy(host, first.end, 2);
      expect(host.document(), "pointer 2 rotates nothing").toBe(rotated);
      expect(await saveNow(host), "dragged second press: the file is the base").toEqual(asSaved(base));
      expect(host.dirty()).toBe(false);
      await host.pointerToOwner("pointerup", { x: first.end.x + 40, y: first.end.y + 40 }, 2);
      await first.release();
      // Pointer 1's rotate commits as its own; the tab is unsaved again.
      expect(same(host.document(), rotated)).toBe(true);
      expect(host.dirty()).toBe(true);
    }));

  it("finding 1: a second Bond press is refused; the file gets no unreleased bond", () =>
    withMatrixHost(fixture(bondDriver.document, bondDriver.tool), platform, async host => {
      const base = host.document();
      await host.pointer(host.page(), "pointerdown", { x: 500, y: 400 }, 1);
      await host.flushFrames();
      const one = host.document();
      expect(same(one, base), "pointer 1's placement previews").toBe(false);
      await host.pointer(host.page(), "pointerdown", { x: 650, y: 520 }, 2);
      await host.flushFrames();
      expect(host.status()).toBe(HELD_REFUSAL);
      expect(host.document()).toBe(one);
      const saved = await saveNow(host);
      expect(saved).toEqual(asSaved(base));
      expect(saved[0]!.objects).toHaveLength(base.pages[0]!.objects.length);
      expect(host.dirty()).toBe(false);
      await escape(host);
      expect(same(host.document(), base)).toBe(true);
      await host.pointerToOwner("pointerup", { x: 650, y: 520 }, 2);
      await host.flushFrames();
      expect(same(host.document(), base), "the refused press's release places nothing").toBe(true);
      expect(host.canUndo()).toBe(false);
    }));

  it("finding 2: rotate on pointer 1, a refused resize drag on pointer 2, pointer 1 cancels: canvas and file are the base", () =>
    withMatrixHost(fixture(rotateDriver.document, rotateDriver.tool), platform, async host => {
      await rotateDriver.prepare?.(host);
      const base = host.document();
      const first = await rotateDriver.begin(host, { pointerId: 1 });
      const press = await pressCorner(host, 2);
      expect(host.status()).toBe(HELD_REFUSAL);
      await dragBy(host, press, 2);
      await first.cancel();
      expect(same(host.document(), base), "the canvas returns to the base").toBe(true);
      expect(await saveNow(host)).toEqual(asSaved(base));
      expect(host.dirty()).toBe(false);
      expect(host.canUndo()).toBe(false);
    }));

  it("finding 3: rotate on pointer 1, a refused idle press on pointer 2, pointer 1 cancels, New: the parked tab is the base", () =>
    withMatrixHost(fixture(rotateDriver.document, rotateDriver.tool), platform, async host => {
      await rotateDriver.prepare?.(host);
      const base = host.document();
      const first = await rotateDriver.begin(host, { pointerId: 1 });
      await pressCorner(host, 2);
      expect(host.status()).toBe(HELD_REFUSAL);
      await first.cancel();
      expect(same(host.document(), base)).toBe(true);
      await host.command("document.new");
      expect(host.activeTabId()).not.toBe("initial");
      native.saveSession.mockClear();
      await advanceAutosave();
      const parked = lastSessionTab(0);
      expect(parked.pages).toEqual(asSession(base));
      expect(parked.dirty).toBe(false);
    }));

  it("finding 9: resize on pointer 1, a refused rotate on pointer 2, one Escape restores the base with nothing to undo", () =>
    withMatrixHost(fixture(rotateDriver.document, rotateDriver.tool), platform, async host => {
      await rotateDriver.prepare?.(host);
      const base = host.document();
      const resizePress = await pressCorner(host, 1);
      await dragBy(host, resizePress, 1);
      const resized = host.document();
      expect(same(resized, base), "pointer 1's resize previews").toBe(false);
      const handle = host.container.querySelector('[data-selection-rotate-handle="true"]');
      expect(handle).not.toBeNull();
      const molecule = base.pages[0]!.objects.find(object => object.type === "molecule")!;
      const rotatePress = { x: molecule.x + molecule.width / 2, y: molecule.y - 30 };
      await host.pointer(handle!, "pointerdown", rotatePress, 2);
      expect(host.status()).toBe(HELD_REFUSAL);
      await dragBy(host, rotatePress, 2);
      expect(host.document()).toBe(resized);
      await escape(host);
      expect(same(host.document(), base), "Escape ends the one gesture").toBe(true);
      await escape(host);
      expect(same(host.document(), base)).toBe(true);
      expect(await saveNow(host)).toEqual(asSaved(base));
      expect(host.dirty()).toBe(false);
      expect(host.canUndo()).toBe(false);
    }));

  it("finding 9: a hover preview during a held rotate is ignored; Escape leaves no Undo entry", () =>
    withMatrixHost(fixture(rotateDriver.document, rotateDriver.tool, false), platform, async host => {
      await rotateDriver.prepare?.(host);
      const base = host.document();
      await rotateDriver.begin(host, { pointerId: 1 });
      const rotated = host.document();
      const blue = moleculeStructureBondColorCommandId("#0000ff");
      await palette(PALETTE_COMMAND_PREVIEW_EVENT, blue);
      expect(host.document(), "the hover shows nothing").toBe(rotated);
      await escape(host);
      expect(same(host.document(), base)).toBe(true);
      expect(host.canUndo(), "no Undo entry").toBe(false);
      expect(await saveNow(host)).toEqual(asSaved(base));
      expect(host.dirty()).toBe(false);
      // Discriminating: with nothing held, the same hover previews.
      await palette(PALETTE_COMMAND_PREVIEW_EVENT, blue);
      expect(same(host.document(), base), "the hover previews once nothing is held").toBe(false);
      await palette(PALETTE_COMMAND_CANCEL_EVENT, "palette.preview.cancel");
      expect(same(host.document(), base)).toBe(true);
    }));

  it("finding 10: a refused idle press on pointer 2 does not keep pointer 1's lost capture from ending its rotate", () =>
    withMatrixHost(fixture(rotateDriver.document, rotateDriver.tool), platform, async host => {
      await rotateDriver.prepare?.(host);
      const base = host.document();
      await rotateDriver.begin(host, { pointerId: 1 });
      const press = await pressCorner(host, 2);
      expect(host.status()).toBe(HELD_REFUSAL);
      await host.loseCapture(1);
      await host.flushFrames();
      expect(same(host.document(), base), "the lost capture ends the rotate").toBe(true);
      await host.pointerToOwner("pointerup", press, 2);
      await host.flushFrames();
      await host.command("edit.undo");
      expect(host.status(), "Undo is not refused").not.toBe(HELD_REFUSAL);
      expect(same(host.document(), base)).toBe(true);
    }));

  it("lockout guard: a rotate whose pointer lost its capture unannounced does not block pointer 2", () =>
    withMatrixHost(fixture(rotateDriver.document, rotateDriver.tool), platform, async host => {
      await rotateDriver.prepare?.(host);
      const base = host.document();
      const first = await rotateDriver.begin(host, { pointerId: 1 });
      expect(same(host.document(), base)).toBe(false);
      // The capture ends with no lostpointercapture reaching the app: the rotate's slot is stranded.
      const owner = host.captures.owner(1);
      expect(owner).toBeDefined();
      owner!.releasePointerCapture(1);
      const press = await pressCorner(host, 2);
      expect(host.status(), "not refused").not.toBe(HELD_REFUSAL);
      expect(same(host.document(), base), "the stranded rotate ended, restoring its start").toBe(true);
      const end = await dragBy(host, press, 2);
      const resized = host.document();
      expect(same(resized, base), "pointer 2's resize previews").toBe(false);
      expect(await saveNow(host), "the file is the base while the resize previews").toEqual(asSaved(base));
      await host.pointerToOwner("pointerup", end, 2);
      await host.flushFrames();
      const committed = host.document();
      expect(same(committed, base)).toBe(false);
      expect(host.dirty()).toBe(true);
      await host.pointerToOwner("pointerup", first.end, 1);
      await host.flushFrames();
      expect(host.document(), "the stranded pointer's release does nothing").toBe(committed);
      await host.command("edit.undo");
      expect(same(host.document(), base), "one Undo step: the resize").toBe(true);
      expect(host.canUndo()).toBe(false);
    }));
});

// ── Finding 4: a hover is rolled back before the open drafts are finished ───────────────────────────

async function typeAtomLabel(host: SessionHost, text: string) {
  await host.command("tool.atom");
  const molecule = host.document().pages[0]!.objects[0] as MoleculeObject;
  const atom = molecule.atoms[0]!;
  await host.pointer(host.objectElement(molecule.id), "pointerdown", { x: atom.x, y: atom.y }, 7);
  await act(async () => { await vi.advanceTimersByTimeAsync(100); });
  const field = host.container.querySelector<HTMLInputElement | HTMLTextAreaElement>("[data-atom-label-editor]");
  expect(field, "the atom label editor").not.toBeNull();
  await act(async () => {
    const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(field, text);
    field!.setSelectionRange(text.length, text.length);
    field!.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
  });
}
const bondColorOf = (pages: ChemDraftDocument["pages"]) => (pages[0]!.objects[0] as MoleculeObject).style.bondColor;
const firstElementOf = (pages: ChemDraftDocument["pages"]) => (pages[0]!.objects[0] as MoleculeObject).atoms[0]!.element;

describe.each(["macos", "windows"] as const)("finding 4: a typed atom label and a hover color, then New or a prompted quit (%s)", platform => {
  it("New: the parked tab keeps the label and not the hover color", () =>
    withMatrixHost(fixture(bondMolecule, "tool.bond", false), platform, async host => {
      await typeAtomLabel(host, "N");
      await palette(PALETTE_COMMAND_PREVIEW_EVENT, moleculeStructureBondColorCommandId("#0000ff"));
      expect(bondColorOf(host.document().pages), "the hover previews").toBe("#0000ff");
      await host.command("document.new");
      expect(host.activeTabId()).not.toBe("initial");
      native.saveSession.mockClear();
      await advanceAutosave();
      const parked = lastSessionTab(0);
      expect(firstElementOf(parked.pages)).toBe("N");
      expect(bondColorOf(parked.pages)).toBe("#000000");
      expect(parked.dirty).toBe(true);
      await host.command(activateDocumentTabCommandId("initial"));
      expect(firstElementOf(host.document().pages)).toBe("N");
      expect(bondColorOf(host.document().pages)).toBe("#000000");
    }));

  it("prompted quit Save: the file keeps the label and not the hover color", () =>
    withMatrixHost(fixture(bondMolecule, "tool.bond", false), platform, async host => {
      await typeAtomLabel(host, "N");
      await palette(PALETTE_COMMAND_PREVIEW_EVENT, moleculeStructureBondColorCommandId("#0000ff"));
      expect(bondColorOf(host.document().pages)).toBe("#0000ff");
      const before = fileWrites().length;
      await act(async () => { await native.promptQuit!(1); });
      await awaitFileWrites(before + 1);
      const file = reopenPages(fileWrites().at(-1)!);
      expect(firstElementOf(file)).toBe("N");
      expect(bondColorOf(file)).toBe("#000000");
      expect(native.quit).toHaveBeenCalledExactlyOnceWith(1);
    }));
});

// ── Finding 5: the Drawn Structure Settings template export reads the flush base ──────────────────────

/** The drawing settings of each exported template, oldest first (the export time is left out). */
function templateWrites(): unknown[] {
  return native.writeFile.mock.calls.filter(([path]) => path.endsWith(".template"))
    .map(([, contents]) => (JSON.parse(contents) as { drawing: unknown }).drawing);
}

describe("finding 5: a typed 150% stretch does not change the exported template's bond length", () => {
  it("exports the bond length from before the stretch, and the stretched one once it is committed", () =>
    withMatrixHost(fixture(rotateDriver.document, "tool.select"), "macos", async host => {
      await host.command(drawnStructureSettingsTemplateExportCommandId);
      await vi.waitFor(() => expect(templateWrites()).toHaveLength(1));
      const baseline = templateWrites()[0]!;
      const stretch = await typedEntry("stretch").begin(host);
      expect(same(host.document(), stretch.base), "the stretch previews").toBe(false);
      await host.command(drawnStructureSettingsTemplateExportCommandId);
      await vi.waitFor(() => expect(templateWrites()).toHaveLength(2));
      expect(templateWrites()[1], "the preview is not exported").toEqual(baseline);
      // Discriminating: once the stretch is committed, the export changes.
      await stretch.release();
      await host.command(drawnStructureSettingsTemplateExportCommandId);
      await vi.waitFor(() => expect(templateWrites()).toHaveLength(3));
      expect(templateWrites()[2]).not.toEqual(baseline);
      expect((templateWrites()[2] as { bondLengthPx: number }).bondLengthPx)
        .not.toBe((baseline as { bondLengthPx: number }).bondLengthPx);
    }));
});

// ── (e) An open table-cell draft is flushed the same way with or without a preview showing ─────────────

const tableDocument = () => deserializeDocument(readFileSync("packages/fixtures/tables/sharpless-reagent-table.json", "utf8"));
const tableOf = (pages: ChemDraftDocument["pages"]) => pages[0]!.objects.find(object => object.type === "table") as TableObject;
const cellText = (pages: ChemDraftDocument["pages"]) => tableOf(pages).rows[1]!.cells[0]!.text;

async function typeTableCell(host: SessionHost, text: string) {
  const table = tableOf(host.document().pages);
  const box = planTableLayout(table).cells.find(cell => cell.rowIndex === 1 && cell.columnIndex === 0)!.box;
  const scale = (host.snapshot().viewport as { scale: number }).scale;
  const point = { x: (box.x + box.width / 2) * scale, y: (box.y + box.height / 2) * scale };
  const hit = host.container.querySelector("[data-table-hit-target]");
  expect(hit, "the table's hit target").not.toBeNull();
  for (const target of [hit!, host.page(), hit!, host.page()]) {
    host.separatePresses();
    await host.pointer(target, target === hit ? "pointerdown" : "pointerup", point, 7);
  }
  await act(async () => { hit!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, detail: 2,
    clientX: point.x, clientY: point.y })); });
  await act(async () => { await vi.advanceTimersByTimeAsync(100); });
  const editor = host.container.querySelector<HTMLTextAreaElement>("[data-table-cell-editor] textarea");
  expect(editor, "the cell editor").not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(editor, text);
    editor!.setSelectionRange(text.length, text.length);
    editor!.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
  });
}

type FlushReader = "Save" | "autosave" | "committed quit";
const FLUSH_READERS: readonly FlushReader[] = ["Save", "autosave", "committed quit"];
const tableStyleOf = (pages: ChemDraftDocument["pages"]) => tableOf(pages).style;

/** What the reader writes, and the tab's unsaved flag after it. */
async function flushThrough(host: SessionHost, reader: FlushReader) {
  if (reader === "Save") {
    const before = fileWrites().length;
    await host.command("document.save");
    await awaitFileWrites(before + 1);
    return { pages: reopenPages(fileWrites().at(-1)!), dirty: host.dirty() };
  }
  native.saveSession.mockClear();
  if (reader === "autosave") await advanceAutosave();
  else await act(async () => { await native.quitFlush!("committed", 42); });
  expect(native.saveSession).toHaveBeenCalled();
  const tab = lastSessionTab();
  return { pages: tab.pages, dirty: tab.dirty };
}

describe("(e) an open table-cell draft during a hover preview", () => {
  for (const reader of FLUSH_READERS) {
    it(`${reader} flushes the draft as it does with no preview, and never the hover`, async () => {
      const outcome = async (hover: boolean) => {
        let result: { pages: ChemDraftDocument["pages"] } | undefined;
        await withMatrixHost(fixture(tableDocument, "tool.select", false), "macos", async host => {
          await typeTableCell(host, "Hello");
          const typed = host.document();
          if (hover) {
            await palette(PALETTE_COMMAND_PREVIEW_EVENT, objectCustomColorCommandId("#0000ff"));
            expect(same(host.document(), typed), "the hover previews").toBe(false);
          }
          const flushed = await flushThrough(host, reader);
          // The hover then ends where it began. (A committed quit freezes the window; nothing ends after it.)
          if (reader !== "committed quit") {
            if (hover) await palette(PALETTE_COMMAND_CANCEL_EVENT, "palette.preview.cancel");
            expect(same(host.document(), typed)).toBe(true);
          }
          result = { pages: flushed.pages };
        });
        return result!;
      };
      const plain = await outcome(false);
      const hovered = await outcome(true);
      expect(cellText(plain.pages), "with no preview the draft is flushed").toBe("Hello");
      expect(cellText(hovered.pages), "the draft is flushed during the hover too").toBe("Hello");
      expect(hovered.pages).toEqual(plain.pages);
      expect(tableStyleOf(hovered.pages), "the hover color is not flushed").toEqual(tableStyleOf(plain.pages));
      // Round 4 also pinned the unsaved flag here (hovered equal to plain, during and after the hover). Round 5
      // returns the dirty rule to its round-3 form, which reads no private draft: how a hover over an open draft
      // sets the flag is ledgered for 1.3, so the flag is not compared (R-HD-03a round 5, decision-maker ruling).
    });
  }
});

// ── R-HD-03a round 5: the review findings of round 4, each with its regression ────────────────────────

/** The rotate driver's molecule, held by pointer 1 and then stranded: its capture ends with no lostpointercapture. */
async function strandedRotate(host: SessionHost) {
  await rotateDriver.prepare?.(host);
  const base = host.document();
  const first = await rotateDriver.begin(host, { pointerId: 1 });
  expect(same(host.document(), base), "the rotate previews").toBe(false);
  const owner = host.captures.owner(1);
  expect(owner).toBeDefined();
  owner!.releasePointerCapture(1);
  return { base, first };
}
/** The rotate driver's molecule (selected) beside an unselected arrow graphic. */
function moleculeAndArrow(): ChemDraftDocument {
  const molecule = rotateDriver.document();
  const withArrow = insertNativeArtGraphicObject(molecule, { x: 520, y: 420 }, "tool.art.arrow");
  return selectDocumentObjects(withArrow, withArrow.pages[0]!.id, [...molecule.selection.objectIds]);
}
const zRotationEntry = (host: SessionHost) => host.container.querySelector('[aria-label="Z rotation degrees"]');
const moleculeOf = (document: ChemDraftDocument) => document.pages[0]!.objects.find(object => object.type === "molecule") as MoleculeObject;

describe.each(["macos", "windows"] as const)("round 5 group 1: the plain one-gesture rule (%s)", platform => {
  it("an idle held press refuses a second pointer on the same rotate handle: no Z rotation entry opens", () =>
    withMatrixHost(fixture(rotateDriver.document, rotateDriver.tool), platform, async host => {
      await rotateDriver.prepare?.(host);
      const base = host.document();
      const palm = await pressIdleRotate(host, 1);
      const handle = host.container.querySelector('[data-selection-rotate-handle="true"]')!;
      // Within the double-press window: had pointer 1's press been ended, this would have opened the Z entry.
      await host.pointer(handle, "pointerdown", palm, 2);
      expect(host.status()).toBe(HELD_REFUSAL);
      expect(host.container.querySelector('[aria-label="Z rotation degrees"]'), "no Z rotation entry").toBeNull();
      expect(host.captures.owner(2)).toBeUndefined();
      await host.pointerToOwner("pointerup", palm, 2);
      const end = await dragBy(host, palm, 1);
      expect(same(host.document(), base), "pointer 1's rotate still runs").toBe(false);
      await host.pointerToOwner("pointerup", end, 1);
      await host.flushFrames();
      await host.command("edit.undo");
      expect(same(host.document(), base), "one Undo step: pointer 1's rotate").toBe(true);
    }));

  it("a hover during an idle held press shows nothing, and a second pointer's press is still refused", () =>
    withMatrixHost(fixture(rotateDriver.document, rotateDriver.tool, false), platform, async host => {
      await rotateDriver.prepare?.(host);
      const base = host.document();
      const palm = await pressIdleRotate(host, 1);
      await palette(PALETTE_COMMAND_PREVIEW_EVENT, moleculeStructureBondColorCommandId("#0000ff"));
      expect(host.document(), "the hover shows nothing while a gesture is held").toBe(base);
      await pressCorner(host, 2);
      expect(host.status()).toBe(HELD_REFUSAL);
      expect(host.document()).toBe(base);
      await host.pointerToOwner("pointerup", palm, 1);
      await host.flushFrames();
      expect(same(host.document(), base)).toBe(true);
      expect(host.canUndo()).toBe(false);
    }));
});

describe.each(["macos", "windows"] as const)("round 5 group 2a: a stranded hold ends before the next press is judged (%s)", platform => {
  it("Sol: the same pointer id presses a resize handle after its rotate was stranded; the resize starts from the base", () =>
    withMatrixHost(fixture(rotateDriver.document, rotateDriver.tool), platform, async host => {
      const { base, first } = await strandedRotate(host);
      const press = await pressCorner(host, 1);
      expect(host.status()).not.toBe(HELD_REFUSAL);
      expect(same(host.document(), base), "the stranded rotate ended, restoring its start").toBe(true);
      expect(host.canUndo(), "ending it wrote no Undo step").toBe(false);
      const end = await dragBy(host, press, 1);
      expect(same(host.document(), base), "the resize previews").toBe(false);
      expect(moleculeOf(host.document()).transform?.rotationDegrees ?? 0, "no rotation under the resize").toBe(0);
      expect(await saveNow(host), "the file is the base while the resize previews").toEqual(asSaved(base));
      await host.pointerToOwner("pointerup", end, 1);
      await host.flushFrames();
      await host.command("edit.undo");
      expect(same(host.document(), base), "one Undo step: the resize").toBe(true);
      expect(host.canUndo()).toBe(false);
      expect(first.pointerId).toBe(1);
    }));

  it("Astra: the same pointer id presses the rotate handle again; the earlier rotation is gone and Save writes the base", () =>
    withMatrixHost(fixture(rotateDriver.document, rotateDriver.tool), platform, async host => {
      const { base, first } = await strandedRotate(host);
      const handle = host.container.querySelector('[data-selection-rotate-handle="true"]')!;
      // Round 6: the retry is inside the double-press window (same point, at once), so it opens no Z entry either.
      const point = first.start;
      await host.pointer(handle, "pointerdown", point, 1);
      expect(same(host.document(), base), "the stranded rotate ended").toBe(true);
      expect(zRotationEntry(host), "no Z rotation entry").toBeNull();
      await host.pointerToOwner("pointerup", point, 1);
      await host.flushFrames();
      expect(same(host.document(), base)).toBe(true);
      expect(await saveNow(host)).toEqual(asSaved(base));
      expect(host.dirty()).toBe(false);
      expect(host.canUndo(), "no Undo entry").toBe(false);
    }));

  it.each([1, 2])("Astra: pointer %i presses another graphic after a stranded rotate; its handler never reinstalls the rotation", pointerId =>
    withMatrixHost(fixture(moleculeAndArrow, rotateDriver.tool), platform, async host => {
      const { base } = await strandedRotate(host);
      // Releasing Shift re-renders with the stranded preview (the handler's render-time document holds it).
      await host.keyUp("Shift", { code: "ShiftLeft" });
      await host.flushFrames();
      const arrow = base.pages[0]!.objects.find(object => object.type === "graphic")!;
      const point = { x: arrow.x + arrow.width / 2, y: arrow.y + arrow.height / 2 };
      host.separatePresses();
      await host.pointer(host.objectElement(arrow.id), "pointerdown", point, pointerId);
      expect(host.status()).not.toBe(HELD_REFUSAL);
      expect(moleculeOf(host.document()).transform?.rotationDegrees ?? 0, "the press shows no stranded rotation").toBe(0);
      await host.pointerToOwner("pointerup", point, pointerId);
      await host.flushFrames();
      const file = await saveNow(host);
      expect((file[0]!.objects.find(object => object.type === "molecule") as MoleculeObject).transform?.rotationDegrees ?? 0,
        "the canceled rotation is never saved").toBe(0);
      expect(file[0]!.objects.find(object => object.type === "molecule")).toEqual(asSaved(base)[0]!.objects
        .find(object => object.type === "molecule"));
      expect(host.canUndo(), "no Undo entry").toBe(false);
    }));
});

// ── Group 2b/2c: the table column resizer is a gesture of its own ────────────────────────────────────

/** The table fixture; with `fixedFirstColumn`, its first column has a fixed width (Auto-fit has work to do). */
function tableDocumentWith(fixedFirstColumn: boolean) {
  return () => {
    const json = JSON.parse(readFileSync("packages/fixtures/tables/sharpless-reagent-table.json", "utf8"));
    const table = json.pages[0].objects.find((object: { type: string }) => object.type === "table");
    if (fixedFirstColumn) table.columns[0].width = { mode: "fixed", px: 120 };
    return deserializeDocument(JSON.stringify(json));
  };
}
const columnWidthOf = (document: ChemDraftDocument, index = 0) => tableOf(document.pages).columns[index]!.width;

/** Selects the table with a click, so its column edges show; returns the first column's edge. */
async function selectTable(host: SessionHost) {
  const hit = host.container.querySelector("[data-table-hit-target]")!;
  expect(hit, "the table's hit target").not.toBeNull();
  host.separatePresses();
  await host.pointer(hit, "pointerdown", { x: 150, y: 100 }, 7);
  await host.pointer(host.page(), "pointerup", { x: 150, y: 100 }, 7);
  await host.flushFrames();
  const edge = host.container.querySelector("[data-table-column-resizer]");
  expect(edge, "the first column's edge").not.toBeNull();
  return edge!;
}
const columnEdge = (host: SessionHost) => host.container.querySelector("[data-table-column-resizer]")!;

/** Pointer `pointerId` drags the first column's edge 40 px right, a frame after each move; it stays held. */
async function dragColumn(host: SessionHost, pointerId: number) {
  const press = { x: 200, y: 120 };
  await host.pointer(columnEdge(host), "pointerdown", press, pointerId);
  for (const step of [20, 40]) {
    await host.pointerToOwner("pointermove", { x: press.x + step, y: press.y }, pointerId);
    await host.flushFrames();
  }
  return { x: press.x + 40, y: press.y };
}

/** A real double-click: two presses and releases with their clicks, then the dblclick, all on `target`. */
async function doubleClick(host: SessionHost, target: Element, point: { x: number; y: number }, pointerId: number) {
  for (const detail of [1, 2]) {
    await host.pointer(target, "pointerdown", point, pointerId, { detail });
    await host.pointer(target, "pointerup", point, pointerId, { detail });
    await act(async () => { target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail,
      clientX: point.x, clientY: point.y })); });
  }
  await act(async () => { target.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, detail: 2,
    clientX: point.x, clientY: point.y })); });
  await host.flushFrames();
}

describe.each(["macos", "windows"] as const)("round 5 group 2b: a table column drag is held from its press (%s)", platform => {
  it("an idle column press refuses another pointer's press; the column drag then commits as its own", () =>
    withMatrixHost(fixture(tableDocumentWith(false), "tool.select"), platform, async host => {
      await selectTable(host);
      const base = host.document();
      const press = { x: 200, y: 120 };
      await host.pointer(columnEdge(host), "pointerdown", press, 1);
      await host.pointer(host.page(), "pointerdown", { x: 700, y: 500 }, 2);
      expect(host.status(), "refused while the column edge is held").toBe(HELD_REFUSAL);
      await host.pointerToOwner("pointermove", { x: 760, y: 560 }, 2);
      await host.flushFrames();
      expect(host.container.querySelector(".selection-marquee"), "no marquee").toBeNull();
      expect(host.document()).toBe(base);
      await host.pointerToOwner("pointerup", { x: 760, y: 560 }, 2);
      for (const step of [20, 40]) {
        await host.pointerToOwner("pointermove", { x: press.x + step, y: press.y }, 1);
        await host.flushFrames();
      }
      await host.pointerToOwner("pointerup", { x: press.x + 40, y: press.y }, 1);
      await host.flushFrames();
      expect(columnWidthOf(host.document()).mode, "the column drag commits").toBe("fixed");
      await host.command("edit.undo");
      expect(same(host.document(), base), "one Undo step: the column").toBe(true);
    }));

  it("while another pointer holds a gesture, a column edge press is refused and its drag changes nothing", () =>
    withMatrixHost(fixture(tableDocumentWith(false), "tool.select"), platform, async host => {
      const edge = await selectTable(host);
      const base = host.document();
      const hit = host.container.querySelector("[data-table-hit-target]")!;
      host.separatePresses();
      await host.pointer(hit, "pointerdown", { x: 150, y: 100 }, 1);
      expect(host.status()).not.toBe(HELD_REFUSAL);
      await host.pointer(edge, "pointerdown", { x: 200, y: 120 }, 2);
      expect(host.status()).toBe(HELD_REFUSAL);
      for (const step of [20, 40]) {
        await host.pointerToOwner("pointermove", { x: 200 + step, y: 120 }, 2);
        await host.flushFrames();
      }
      await host.pointerToOwner("pointerup", { x: 240, y: 120 }, 2);
      await host.flushFrames();
      expect(host.document()).toBe(base);
      await host.pointerToOwner("pointerup", { x: 150, y: 100 }, 1);
      await host.flushFrames();
      expect(same(host.document(), base)).toBe(true);
      expect(host.canUndo(), "no column Undo step").toBe(false);
    }));

  it("a column drag whose capture ends unannounced does not lock the canvas, and commits nothing", () =>
    withMatrixHost(fixture(tableDocumentWith(false), "tool.select"), platform, async host => {
      await selectTable(host);
      const base = host.document();
      const end = await dragColumn(host, 1);
      columnEdge(host).releasePointerCapture(1);
      await host.pointer(host.page(), "pointerdown", { x: 700, y: 500 }, 2);
      expect(host.status(), "not refused").not.toBe(HELD_REFUSAL);
      await host.pointerToOwner("pointerup", { x: 700, y: 500 }, 2);
      await host.flushFrames();
      await host.pointer(host.page(), "pointerup", end, 1);
      await host.flushFrames();
      expect(same(host.document(), base), "the stranded column drag commits nothing").toBe(true);
      expect(host.canUndo()).toBe(false);
    }));

  it("a column drag that loses its capture ends with nothing committed", () =>
    withMatrixHost(fixture(tableDocumentWith(false), "tool.select"), platform, async host => {
      await selectTable(host);
      const base = host.document();
      const end = await dragColumn(host, 1);
      await host.loseCapture(1, columnEdge(host));
      await host.flushFrames();
      await host.pointer(host.page(), "pointerup", end, 1);
      await host.flushFrames();
      expect(same(host.document(), base)).toBe(true);
      expect(host.canUndo()).toBe(false);
      // The canvas is free: a column drag by another pointer commits.
      const again = await dragColumn(host, 2);
      await host.pointerToOwner("pointerup", again, 2);
      await host.flushFrames();
      expect(columnWidthOf(host.document()).mode).toBe("fixed");
    }));
});

describe.each(["macos", "windows"] as const)("round 5 group 2c: a double-click whose presses were refused does nothing (%s)", platform => {
  it("Auto-fit on a fixed column edge while another pointer holds the table", () =>
    withMatrixHost(fixture(tableDocumentWith(true), "tool.select"), platform, async host => {
      await selectTable(host);
      const base = host.document();
      expect(columnWidthOf(base).mode).toBe("fixed");
      const hit = host.container.querySelector("[data-table-hit-target]")!;
      host.separatePresses();
      await host.pointer(hit, "pointerdown", { x: 150, y: 100 }, 1);
      await doubleClick(host, columnEdge(host), { x: 200, y: 120 }, 2);
      expect(host.status()).toBe(HELD_REFUSAL);
      expect(columnWidthOf(host.document()).mode, "Auto-fit did not run").toBe("fixed");
      await host.pointerToOwner("pointerup", { x: 150, y: 100 }, 1);
      await host.flushFrames();
      expect(host.canUndo(), "no Auto-fit Undo step").toBe(false);
      // Discriminating: with nothing held, the same double-click auto-fits.
      host.separatePresses();
      await doubleClick(host, columnEdge(host), { x: 200, y: 120 }, 2);
      expect(columnWidthOf(host.document()).mode).toBe("auto");
    }));

  it("a double-click on a resize corner while pointer 1 rotates opens no stretch entry", () =>
    withMatrixHost(fixture(rotateDriver.document, rotateDriver.tool), platform, async host => {
      await rotateDriver.prepare?.(host);
      const base = host.document();
      const first = await rotateDriver.begin(host, { pointerId: 1 });
      const corner = host.container.querySelector("[data-object-resize-corner]")!;
      expect(corner).not.toBeNull();
      await doubleClick(host, corner, { x: 300, y: 300 }, 2);
      expect(host.status()).toBe(HELD_REFUSAL);
      expect(host.container.querySelector('[aria-label="X stretch percent"]'), "no stretch entry").toBeNull();
      await first.cancel();
      expect(same(host.document(), base)).toBe(true);
      expect(host.canUndo()).toBe(false);
    }));
});

// ── Group 3: private drafts only in the flush and Copy As; an invalid draft never throws ──────────────

/** The table fixture filled to exactly the table's character limit; the edited cell (row 1, column 0) is unchanged. */
function fullTableDocument(): ChemDraftDocument {
  const json = JSON.parse(readFileSync("packages/fixtures/tables/sharpless-reagent-table.json", "utf8"));
  const table = json.pages[0].objects.find((object: { type: string }) => object.type === "table");
  const count = (text: string | undefined) => text?.length ?? 0;
  let total = table.rows.flatMap((row: { cells: Array<{ text: string }> }) => row.cells)
    .reduce((sum: number, cell: { text: string }) => sum + cell.text.length, 0) + count(table.caption?.text) +
    table.footnotes.reduce((sum: number, note: { text: string }) => sum + note.text.length, 0);
  // Narrow fixed columns keep the layout small; the filler goes in columns 2 to 7 only.
  for (const column of table.columns.slice(1)) column.width = { mode: "fixed", px: 40 };
  for (let index = 0; total < 200_000; index += 1) {
    const cells = table.columns.map((_column: unknown, column: number) => {
      const size = column === 0 ? 0 : Math.min(2000, 200_000 - total);
      total += size;
      return { text: "x".repeat(size), spans: [] };
    });
    table.rows.push({ id: `row-fill-${index}`, cells });
  }
  return deserializeDocument(JSON.stringify(json));
}

describe.each(["macos", "windows"] as const)("round 5 group 3: drafts in the flush and Copy As only (%s)", platform => {
  // Round 7 flips the round-5 expectation here: Save no longer writes the table without the over-limit
  // draft and reports Saved; it refuses with the table-limit message and the tab stays unsaved, which
  // restores the 195e71e6 behavior. Autosave (which passes a listener) still leaves the draft out quietly.
  it.each(["no preview", "a hover open"] as const)(
    "a table draft over the 200,000-character limit with %s: Save refuses with the limit message, writes nothing, the tab stays unsaved", when =>
      withMatrixHost(fixture(fullTableDocument, "tool.select", false), platform, async host => {
        const original = cellText(host.document().pages);
        await typeTableCell(host, `${original}!`);
        const errors: unknown[] = [];
        const onError = (event: ErrorEvent) => { errors.push(event.error); };
        window.addEventListener("error", onError);
        try {
          if (when === "a hover open") {
            await palette(PALETTE_COMMAND_PREVIEW_EVENT, objectCustomColorCommandId("#0000ff"));
            await host.flushFrames();
          }
          const editor = () => host.container.querySelector<HTMLTextAreaElement>("[data-table-cell-editor] textarea");
          expect(editor(), "the editor stays open").not.toBeNull();
          expect(editor()!.value, "the draft stays editable").toBe(`${original}!`);
          const dirtyBefore = host.dirty();
          const before = fileWrites().length;
          await host.command("document.save");
          await host.flushFrames();
          expect(fileWrites().length, "nothing written").toBe(before);
          expect(host.status()).toContain("maxTableCharacters is 200000; actual value is 200001");
          expect(host.status()).not.toBe(SAVED);
          expect(host.dirty(), "Save never marks the tab clean").toBe(dirtyBefore);
          expect(editor(), "the editor stays open").not.toBeNull();
          expect(editor()!.value).toBe(`${original}!`);
          // Restored (round 8): autosave still writes, leaving only the invalid draft out.
          native.saveSession.mockClear();
          await host.command("view.zoomIn");
          await advanceAutosave();
          expect(cellText(lastSessionTab().pages)).toBe(original);
          expect(editor()!.value).toBe(`${original}!`);
          if (when === "a hover open") await palette(PALETTE_COMMAND_CANCEL_EVENT, "palette.preview.cancel");
        } finally {
          window.removeEventListener("error", onError);
        }
        expect(errors, "no uncaught error").toEqual([]);
      }));

  it.each(["after a Save", "with no Save"] as const)(
    "Escape in the table editor while a hover is open sets the flag by the round-3 rule (%s)", when =>
      withMatrixHost(fixture(tableDocument, "tool.select", false), platform, async host => {
        await typeTableCell(host, "Hello");
        await palette(PALETTE_COMMAND_PREVIEW_EVENT, objectCustomColorCommandId("#0000ff"));
        if (when === "after a Save") {
          const saved = await saveNow(host);
          expect(cellText(saved)).toBe("Hello");
        }
        await keyWitnessed(host, "Escape");
        await host.flushFrames();
        expect(host.container.querySelector("[data-table-cell-editor]"), "the editor closed").toBeNull();
        expect(cellText(host.document().pages)).not.toBe("Hello");
        // The file holds Hello after the Save, so the discarded draft leaves the tab unsaved; with no Save, clean.
        expect(host.dirty()).toBe(when === "after a Save");
      }));

  it("Copy As SVG includes an open repeat-label draft, as Save does, during a hover", () =>
    withMatrixHost(fixture(() => toggleBracketRepeatUnit(insertNativeBracket(createPhase4Document("Label"),
      { x: 100, y: 100 }, "round", { x: 260, y: 200 })), "tool.select", false), platform, async host => {
      await host.command("bracket.label.edit");
      const field = host.container.querySelector<HTMLInputElement>("[data-bracket-label-editor]");
      expect(field, "the repeat label editor").not.toBeNull();
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "ZXYZ");
        field!.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: "ZXYZ" }));
      });
      await palette(PALETTE_COMMAND_PREVIEW_EVENT, objectCustomColorCommandId("#0000ff"));
      const svgWriter = vi.mocked(writeClipboardTextItems);
      svgWriter.mockClear();
      await host.command("clipboard.copyAs.svg");
      await vi.waitFor(() => expect(svgWriter).toHaveBeenCalledTimes(1));
      const items = svgWriter.mock.calls[0]![0] as Array<{ type: string; text: string }>;
      expect(items.find(item => item.type === "text/plain")!.text, "the draft label is copied").toContain("ZXYZ");
      expect(JSON.stringify(await saveNow(host)), "Save writes it too").toContain("ZXYZ");
      await palette(PALETTE_COMMAND_CANCEL_EVENT, "palette.preview.cancel");
    }));
});

// ── Group 4: a press outside the table editor rolls a hover back before the draft commits ─────────────

async function pressAndClick(host: SessionHost, target: Element, pointerId: number) {
  const point = { x: 10, y: 10 };
  await host.pointer(target, "pointerdown", point, pointerId);
  await host.pointer(target, "pointerup", point, pointerId);
  await act(async () => { target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })); });
  await settle();
}
const tabButton = (host: SessionHost, tabId: string) =>
  host.container.querySelector(`.document-tab[data-document-tab-id="${tabId}"] [role="tab"]`)!;

describe.each(["macos", "windows"] as const)("round 5 group 4: finding 4 by real clicks (%s)", platform => {
  it("the New tab button: the cell is committed and the hover color is not", () =>
    withMatrixHost(fixture(tableDocument, "tool.select", false), platform, async host => {
      const style = tableStyleOf(host.document().pages);
      await typeTableCell(host, "Hello");
      await palette(PALETTE_COMMAND_PREVIEW_EVENT, objectCustomColorCommandId("#0000ff"));
      expect(tableStyleOf(host.document().pages), "the hover previews").not.toEqual(style);
      const newTab = host.container.querySelector('button[aria-label="New tab"]')!;
      expect(newTab).not.toBeNull();
      await pressAndClick(host, newTab, 11);
      expect(host.activeTabId()).not.toBe("initial");
      native.saveSession.mockClear();
      await advanceAutosave();
      const parked = lastSessionTab(0);
      expect(cellText(parked.pages)).toBe("Hello");
      expect(tableStyleOf(parked.pages), "the hover is not committed").toEqual(style);
      await pressAndClick(host, tabButton(host, "initial"), 11);
      expect(host.activeTabId()).toBe("initial");
      expect(cellText(host.document().pages)).toBe("Hello");
      expect(tableStyleOf(host.document().pages)).toEqual(style);
    }));

  it("a tab switch by click: the cell is committed and the hover color is not", () =>
    withMatrixHost(fixture(tableDocument, "tool.select", false), platform, async host => {
      await host.command("document.new");
      const other = host.activeTabId();
      await pressAndClick(host, tabButton(host, "initial"), 11);
      expect(host.activeTabId()).toBe("initial");
      const style = tableStyleOf(host.document().pages);
      await typeTableCell(host, "Hello");
      await palette(PALETTE_COMMAND_PREVIEW_EVENT, objectCustomColorCommandId("#0000ff"));
      expect(tableStyleOf(host.document().pages)).not.toEqual(style);
      await pressAndClick(host, tabButton(host, other), 11);
      expect(host.activeTabId()).toBe(other);
      await pressAndClick(host, tabButton(host, "initial"), 11);
      expect(cellText(host.document().pages)).toBe("Hello");
      expect(tableStyleOf(host.document().pages), "the hover is not committed").toEqual(style);
    }));

  it("Set as Default Arrow Style during a hover captures the flush base's style, never the hover", () =>
    withMatrixHost(fixture(() => insertNativeArtGraphicObject(createPhase4Document("Arrow"), { x: 220, y: 180 }, "tool.art.arrow"),
      "tool.select", false), platform, async host => {
      clearNativeArrowStyleDefaults();
      window.localStorage.removeItem(ARROW_DEFAULTS_KEY);
      try {
        const defaultStroke = () => (JSON.parse(window.localStorage.getItem(ARROW_DEFAULTS_KEY) ?? "{}") as
          Record<string, { strokeColor?: string }>).arrow?.strokeColor;
        await host.command("arrow.setDefaultStyle");
        const before = defaultStroke();
        expect(before).not.toBe("#0000ff");
        await palette(PALETTE_COMMAND_PREVIEW_EVENT, objectCustomColorCommandId("#0000ff"));
        const arrow = host.document().pages[0]!.objects[0]!;
        expect(arrow.style.strokeColor, "the hover previews").toBe("#0000ff");
        await host.command("arrow.setDefaultStyle");
        await palette(PALETTE_COMMAND_CANCEL_EVENT, "palette.preview.cancel");
        expect(defaultStroke(), "the hover is not the default").toBe(before);
        // Discriminating: once the color is committed, the default follows it.
        await palette(PALETTE_COMMAND_COMMIT_EVENT, objectCustomColorCommandId("#0000ff"));
        await host.command("arrow.setDefaultStyle");
        expect(defaultStroke()).toBe("#0000ff");
      } finally {
        clearNativeArrowStyleDefaults();
      }
    }));
});

// ── R-HD-03a round 6: the review findings of round 5, each with its regression ────────────────────────

const allCellTexts = (document: ChemDraftDocument) => tableOf(document.pages).rows.flatMap(row => row.cells.map(cell => cell.text));

describe.each(["macos", "windows"] as const)("round 6 fix 1: a press by the pointer that holds a gesture ends that gesture (%s)", platform => {
  it("rotate: the same pointer presses the blank page with a fresh implicit capture; the stranded rotation is never committed", () =>
    withMatrixHost(fixture(rotateDriver.document, rotateDriver.tool), platform, async host => {
      const { base } = await strandedRotate(host);
      const point = { x: 700, y: 500 };
      host.separatePresses();
      // A pen's press captures the pointer implicitly: the page has pointer 1's capture as the press arrives.
      host.page().setPointerCapture(1);
      await host.pointer(host.page(), "pointerdown", point, 1);
      expect(host.status()).not.toBe(HELD_REFUSAL);
      expect(same(host.document(), base), "the stranded rotate ended at the press").toBe(true);
      await host.pointerToOwner("pointerup", point, 1);
      await host.flushFrames();
      expect(moleculeOf(host.document()).transform?.rotationDegrees ?? 0, "no rotation").toBe(0);
      expect(host.canUndo(), "no Undo entry").toBe(false);
      expect(await saveNow(host), "the file is the base").toEqual(asSaved(base));
      expect(host.dirty()).toBe(false);
    }));

  it("column: the same pointer presses the same edge with a fresh implicit capture; the new drag starts from the committed width", () =>
    withMatrixHost(fixture(tableDocumentWith(true), "tool.select"), platform, async host => {
      await selectTable(host);
      const base = host.document();
      expect(columnWidthOf(base)).toEqual({ mode: "fixed", px: 120 });
      await dragColumn(host, 1);
      // Stranded at a 40 px preview: the capture ends with no lostpointercapture.
      columnEdge(host).releasePointerCapture(1);
      const press = { x: 200, y: 120 };
      columnEdge(host).setPointerCapture(1);
      await host.pointer(columnEdge(host), "pointerdown", press, 1);
      expect(host.status()).not.toBe(HELD_REFUSAL);
      await host.pointerToOwner("pointermove", { x: press.x + 20, y: press.y }, 1);
      await host.flushFrames();
      await host.pointerToOwner("pointerup", { x: press.x + 20, y: press.y }, 1);
      await host.flushFrames();
      expect(columnWidthOf(host.document()), "120 px and the new 20 px, never the stranded 40 px").toEqual({ mode: "fixed", px: 140 });
      await host.command("edit.undo");
      expect(same(host.document(), base), "one Undo step: the new drag").toBe(true);
      expect(host.canUndo()).toBe(false);
    }));
});

describe.each(["macos", "windows"] as const)("round 6 fix 2: ending a stranded rotate forgets its double-press sample (%s)", platform => {
  it("a retry on the same rotate handle within the double-press window drags; no Z rotation entry opens", () =>
    withMatrixHost(fixture(rotateDriver.document, rotateDriver.tool), platform, async host => {
      const { base, first } = await strandedRotate(host);
      const handle = host.container.querySelector('[data-selection-rotate-handle="true"]')!;
      // No separatePresses: the same point, at once, so the earlier press's sample would make this a double press.
      await host.pointer(handle, "pointerdown", first.start, 1);
      expect(zRotationEntry(host), "no Z rotation entry").toBeNull();
      expect(same(host.document(), base), "the stranded rotate ended").toBe(true);
      const end = await dragBy(host, first.start, 1);
      expect(same(host.document(), base), "the retry rotates").toBe(false);
      await host.pointerToOwner("pointerup", end, 1);
      await host.flushFrames();
      expect(zRotationEntry(host)).toBeNull();
      await host.command("edit.undo");
      expect(same(host.document(), base), "one Undo step: the retried rotate").toBe(true);
      expect(host.canUndo()).toBe(false);
    }));
});

describe.each(["macos", "windows"] as const)("round 6 fix 3: the press that ends a stranded placement still starts the tool there (%s)", platform => {
  it.each([1, 2])("pointer %i presses the stranded Bond placement's own atom; a Bond is drawn from that press", pointerId =>
    withMatrixHost(fixture(bondDriver.document, bondDriver.tool), platform, async host => {
      const base = host.document();
      const count = base.pages[0]!.objects.length;
      await host.pointer(host.page(), "pointerdown", { x: 500, y: 400 }, 1);
      await host.flushFrames();
      const preview = host.document().pages[0]!.objects.find(object =>
        !base.pages[0]!.objects.some(existing => existing.id === object.id)) as MoleculeObject | undefined;
      expect(preview, "pointer 1's placement previews a molecule").toBeDefined();
      const owner = host.captures.owner(1);
      expect(owner).toBeDefined();
      owner!.releasePointerCapture(1);
      const atom = preview!.atoms[0]!;
      const point = { x: atom.x, y: atom.y };
      const target = host.objectElement(preview!.id);
      host.separatePresses();
      await host.pointer(target, "pointerdown", point, pointerId);
      expect(target.isConnected, "the rollback removed the pressed atom's molecule").toBe(false);
      expect(host.status()).not.toBe(HELD_REFUSAL);
      await host.flushFrames();
      await host.pointerToOwner("pointerup", point, pointerId);
      await host.flushFrames();
      const drawn = host.document();
      expect(drawn.pages[0]!.objects, "a Bond is drawn from the press").toHaveLength(count + 1);
      expect(host.dirty()).toBe(true);
      await host.command("edit.undo");
      expect(same(host.document(), base), "one Undo step: the new Bond").toBe(true);
      expect(host.canUndo()).toBe(false);
    }));
});

/** Pointer `pointerId` presses, releases and clicks `target` at `point` (one half of a double-click). */
async function clickOnce(host: SessionHost, target: Element, point: { x: number; y: number }, pointerId: number, detail: number) {
  await host.pointer(target, "pointerdown", point, pointerId, { detail });
  await host.pointer(target, "pointerup", point, pointerId, { detail });
  await act(async () => { target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail,
    clientX: point.x, clientY: point.y })); });
}
async function dblclick(host: SessionHost, target: Element, point: { x: number; y: number }) {
  await act(async () => { target.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, detail: 2,
    clientX: point.x, clientY: point.y })); });
  await host.flushFrames();
}

describe.each(["macos", "windows"] as const)("round 6 fix 4: a double-click is swallowed only for its own pointer's refusal (%s)", platform => {
  it("another pointer's refusal during the mouse's first click does not swallow the mouse's Auto-fit", () =>
    withMatrixHost(fixture(tableDocumentWith(true), "tool.select"), platform, async host => {
      await selectTable(host);
      const base = host.document();
      const edgePoint = { x: 200, y: 120 };
      // The mouse's first press holds the column edge; a pen press elsewhere is refused meanwhile.
      await host.pointer(columnEdge(host), "pointerdown", edgePoint, 1, { detail: 1 });
      await host.pointer(host.page(), "pointerdown", { x: 700, y: 500 }, 2);
      expect(host.status()).toBe(HELD_REFUSAL);
      await host.pointerToOwner("pointerup", { x: 700, y: 500 }, 2);
      await host.pointerToOwner("pointerup", edgePoint, 1, { detail: 1 });
      await act(async () => { columnEdge(host).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1,
        clientX: edgePoint.x, clientY: edgePoint.y })); });
      await clickOnce(host, columnEdge(host), edgePoint, 1, 2);
      await dblclick(host, columnEdge(host), edgePoint);
      expect(columnWidthOf(host.document()).mode, "Auto-fit ran").toBe("auto");
      await host.command("edit.undo");
      expect(same(host.document(), base), "one Undo step: Auto-fit").toBe(true);
    }));

  it("an admitted press of another pointer between a refused first click and the second does not let Auto-fit run", () =>
    withMatrixHost(fixture(tableDocumentWith(true), "tool.select"), platform, async host => {
      await selectTable(host);
      const base = host.document();
      const hit = host.container.querySelector("[data-table-hit-target]")!;
      const edgePoint = { x: 200, y: 120 };
      host.separatePresses();
      // Pointer 3 holds the table, so the mouse's first click on the edge is refused.
      await host.pointer(hit, "pointerdown", { x: 150, y: 100 }, 3);
      await clickOnce(host, columnEdge(host), edgePoint, 1, 1);
      expect(host.status()).toBe(HELD_REFUSAL);
      await host.pointerToOwner("pointerup", { x: 150, y: 100 }, 3);
      await host.flushFrames();
      // A pen press, admitted, between the two mouse clicks.
      host.separatePresses();
      await host.pointer(hit, "pointerdown", { x: 150, y: 100 }, 2);
      expect(host.status()).not.toBe(HELD_REFUSAL);
      await host.pointerToOwner("pointerup", { x: 150, y: 100 }, 2);
      await host.flushFrames();
      // The mouse's second click is admitted; the double-click it completes is still swallowed.
      await clickOnce(host, columnEdge(host), edgePoint, 1, 2);
      await dblclick(host, columnEdge(host), edgePoint);
      expect(columnWidthOf(host.document()).mode, "Auto-fit did not run").toBe("fixed");
      expect(same(host.document(), base)).toBe(true);
      expect(host.canUndo(), "no Auto-fit Undo step").toBe(false);
    }));
});

describe.each(["macos", "windows"] as const)("round 6 fix 5: a refused press leaves an open table draft alone (%s)", platform => {
  it("a held bare marquee, Enter, typing: pointer 2's refused press commits nothing; an admitted press then commits the cell", () =>
    withMatrixHost(fixture(tableDocument, "tool.select"), platform, async host => {
      await selectTable(host);
      const base = host.document();
      host.separatePresses();
      await host.pointer(host.page(), "pointerdown", { x: 700, y: 500 }, 1);
      expect(host.status()).not.toBe(HELD_REFUSAL);
      await host.key("Enter", { code: "Enter" });
      await act(async () => { await vi.advanceTimersByTimeAsync(100); });
      const editor = host.container.querySelector<HTMLTextAreaElement>("[data-table-cell-editor] textarea");
      expect(editor, "Enter opens the cell editor").not.toBeNull();
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(editor, "Hello");
        editor!.setSelectionRange(5, 5);
        editor!.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: "Hello" }));
      });
      await host.pointer(host.page(), "pointerdown", { x: 650, y: 450 }, 2);
      expect(host.status()).toBe(HELD_REFUSAL);
      expect(host.container.querySelector("[data-table-cell-editor] textarea"), "the editor stays open").toBe(editor);
      expect(editor!.value).toBe("Hello");
      expect(allCellTexts(host.document()), "the draft is not committed").toEqual(allCellTexts(base));
      expect(host.canUndo(), "no Undo entry").toBe(false);
      await host.pointerToOwner("pointerup", { x: 650, y: 450 }, 2);
      await host.flushFrames();
      expect(host.canUndo()).toBe(false);
      // Discriminating: once pointer 1's marquee is canceled, the same press is admitted and commits the cell.
      await host.pointerToOwner("pointercancel", { x: 700, y: 500 }, 1);
      await host.flushFrames();
      expect(host.container.querySelector("[data-table-cell-editor] textarea"), "the editor is still open").toBe(editor);
      host.separatePresses();
      await host.pointer(host.page(), "pointerdown", { x: 650, y: 450 }, 2);
      await host.pointerToOwner("pointerup", { x: 650, y: 450 }, 2);
      await host.flushFrames();
      expect(allCellTexts(host.document())).toContain("Hello");
      expect(host.canUndo()).toBe(true);
    }));
});

describe.each(["macos", "windows"] as const)("round 6 fix 6: a hover refused during a hold says why (%s)", platform => {
  it.each([
    ["Drawn Structure bond color", moleculeStructureBondColorCommandId("#0000ff")],
    ["object color", objectCustomColorCommandId("#0000ff")]
  ])("%s: the status shows the #674 message and the document is unchanged", (_label, commandId) =>
    withMatrixHost(fixture(rotateDriver.document, rotateDriver.tool, false), platform, async host => {
      await rotateDriver.prepare?.(host);
      const base = host.document();
      const first = await rotateDriver.begin(host, { pointerId: 1 });
      const rotated = host.document();
      expect(host.status()).not.toBe(HELD_REFUSAL);
      await palette(PALETTE_COMMAND_PREVIEW_EVENT, commandId);
      expect(host.document(), "the hover shows nothing").toBe(rotated);
      expect(host.status()).toBe(HELD_REFUSAL);
      await first.cancel();
      expect(same(host.document(), base)).toBe(true);
    }));
});

const AUTOSAVE_SKIPPED = "Autosave skipped the open table entry: it is over the size limit.";

describe.each(["macos", "windows"] as const)("round 8: background flushes and an over-limit table draft (%s)", platform => {
  it("autosave with another dirty tab still writes the session, leaves the draft out, and says so once per draft", () =>
    withMatrixHost(fixture(fullTableDocument, "tool.select", false), platform, async host => {
      const original = cellText(host.document().pages);
      await host.command("document.new");
      const other = host.activeTabId();
      await host.command(bondDriver.tool);
      const gesture = await bondDriver.begin(host, { pointerId: 1 });
      await host.pointerToOwner("pointerup", gesture.end, 1);
      expect(host.dirty(), "the other tab is dirty").toBe(true);
      const otherObjects = host.document().pages[0]!.objects.length;
      await host.command("document.activateTab.initial");
      expect(host.activeTabId()).toBe("initial");
      await host.command("tool.select");
      await typeTableCell(host, `${original}!`);
      native.saveSession.mockClear();
      await host.command("view.zoomIn");
      await advanceAutosave();
      expect(native.saveSession, "the session is written").toHaveBeenCalled();
      const call = native.saveSession.mock.calls.at(-1)![0];
      expect(call.tabs).toHaveLength(2);
      expect(cellText(lastSessionTab(0).pages), "the draft is left out").toBe(original);
      const parked = lastSessionTab(1);
      expect(parked.dirty, "the other tab is current").toBe(true);
      expect(parked.pages[0]!.objects).toHaveLength(otherObjects);
      expect(other).not.toBe("initial");
      expect(host.status()).toBe(AUTOSAVE_SKIPPED);
      const editor = () => host.container.querySelector<HTMLTextAreaElement>("[data-table-cell-editor] textarea");
      expect(editor()!.value).toBe(`${original}!`);
      // A later autosave tick with the same draft: written again, no second message. (Save's refusal
      // replaces the status first, so a repeat would be visible.)
      await host.command("document.save");
      await host.command("view.zoomOut");
      const zoomStatus = host.status();
      expect(zoomStatus).toContain("maxTableCharacters");
      native.saveSession.mockClear();
      await advanceAutosave();
      expect(native.saveSession).toHaveBeenCalled();
      expect(host.status(), "the message is not repeated").toBe(zoomStatus);
      expect(zoomStatus).not.toBe(AUTOSAVE_SKIPPED);
      // The draft changes: the message shows again.
      await act(async () => {
        const text = `${original}!!`;
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(editor(), text);
        editor()!.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: "!" }));
      });
      await host.command("view.zoomIn");
      await advanceAutosave();
      expect(host.status()).toBe(AUTOSAVE_SKIPPED);
    }));

  it.each(["Save", "Save As"] as const)(
    "%s: the draft crosses the limit while the write is pending; Saved, the path and baseline follow the written file", command =>
      withMatrixHost(fixture(fullTableDocument, "tool.select", false), platform, async host => {
        const original = cellText(host.document().pages);
        const valid = original.slice(0, -1);
        await typeTableCell(host, valid);
        const destination = command === "Save" ? SAVE_PATH : SAVE_AS_PATH;
        native.savePath = destination;
        let release!: () => void;
        native.writeFile.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
        const before = native.writeFile.mock.calls.length;
        const errors: unknown[] = [];
        const onError = (event: ErrorEvent) => { errors.push(event.error); };
        window.addEventListener("error", onError);
        try {
          await host.command(command === "Save" ? "document.save" : "document.saveAs");
          for (let round = 0; round < 40 && native.writeFile.mock.calls.length === before; round += 1) await settle();
          expect(native.writeFile.mock.calls.length, "the write is pending").toBe(before + 1);
          const editor = host.container.querySelector<HTMLTextAreaElement>("[data-table-cell-editor] textarea")!;
          await act(async () => {
            const text = `${original}!`;
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(editor, text);
            editor.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: "!" }));
          });
          await act(async () => { release(); });
          await settle();
          await host.flushFrames();
        } finally {
          window.removeEventListener("error", onError);
        }
        expect(errors).toEqual([]);
        expect(native.writeFile.mock.calls.filter(([path]) => path !== RUNTIME_BUILD_STATUS_FILE).at(-1)![0], "written to the chosen path").toBe(destination);
        expect(cellText(reopenPages(fileWrites().at(-1)!)), "the captured draft was written").toBe(valid);
        expect(host.status().startsWith(command === "Save" ? SAVED : "Saved matrix-copy.chemdraft"), host.status()).toBe(true);
        expect(host.dirty(), "the over-limit draft is not in the file").toBe(true);
        expect(host.container.querySelector<HTMLTextAreaElement>("[data-table-cell-editor] textarea")!.value).toBe(`${original}!`);
        // The baseline is the written document: autosave records the tab at the chosen path
        // (Save As: a new one, distinct from the fixture's SAVE_PATH).
        native.saveSession.mockClear();
        await host.command("view.zoomIn");
        await advanceAutosave();
        const call = native.saveSession.mock.calls.at(-1)![0];
        expect(call.tabs?.[0]?.path).toBe(destination);
        if (command === "Save As") expect(destination).not.toBe(SAVE_PATH);
      }));

  it("a valid autosave between two over-limit drafts with the same text resets the notice", () =>
    withMatrixHost(fixture(fullTableDocument, "tool.select", false), platform, async host => {
      const original = cellText(host.document().pages);
      const editor = () => host.container.querySelector<HTMLTextAreaElement>("[data-table-cell-editor] textarea")!;
      const typeDraft = async (text: string) => act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(editor(), text);
        editor().dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: "x" }));
      });
      await typeTableCell(host, `${original}!`);
      await host.command("view.zoomIn");
      await advanceAutosave();
      expect(host.status()).toBe(AUTOSAVE_SKIPPED);
      // A valid value: the autosave includes the draft.
      await typeDraft(original.slice(0, -1));
      await host.command("view.zoomOut");
      const zoomStatus = host.status();
      native.saveSession.mockClear();
      await advanceAutosave();
      expect(native.saveSession).toHaveBeenCalled();
      expect(cellText(lastSessionTab(0).pages), "the valid draft is written").toBe(original.slice(0, -1));
      expect(host.status()).toBe(zoomStatus);
      // The same oversized value again: a new omission, so the notice shows again. (Save's refusal
      // replaces the status first, so a stale notice cannot pass; zoom leaves the status alone.)
      await typeDraft(`${original}!`);
      await host.command("document.save");
      await host.command("view.zoomIn");
      expect(host.status()).toContain("maxTableCharacters");
      await advanceAutosave();
      expect(host.status()).toBe(AUTOSAVE_SKIPPED);
    }));

  it("the Export dialog's automatic preview renders the committed drawing despite an over-limit draft", () =>
    withMatrixHost(fixture(fullTableDocument, "tool.select", false), platform, async host => {
      const original = cellText(host.document().pages);
      await typeTableCell(host, `${original}!`);
      expect(native.dialogOwner, "MainWindow built its dialog coordinator").toBeDefined();
      const preview = await act(async () => native.dialogOwner!.previewExport(host.activeTabId(), { ...exportFixture(), format: "svg", filename: "Drawing.svg" }, () => true));
      expect(preview).toBeDefined();
      expect(host.container.querySelector<HTMLTextAreaElement>("[data-table-cell-editor] textarea")!.value, "the draft stays open").toBe(`${original}!`);
      // The user's own Export still refuses: Save stands in for every strict reader here.
      await host.command("document.save");
      expect(host.status()).toContain("maxTableCharacters");
    }));
});

describe.each(["macos", "windows"] as const)("round 9b: a write of the flush base is stamped at write time (%s)", platform => {
  const CLOCK = "2026-12-12T10:00:00.000Z";
  const PHASE4_DEFAULT = "2026-05-29T00:00:00.000Z";
  const reopened = (contents: string) => {
    const document = openChemDraftPayload(contents).document;
    if (!document) throw new Error("The written text did not reopen as a document.");
    return document;
  };
  it("Save and autosave during a held rotate write updatedAt at the clock and otherwise the pre-drag document", () =>
    withMatrixHost(fixture(rotateDriver.document, rotateDriver.tool), platform, async host => {
      await rotateDriver.prepare?.(host);
      const base = host.document();
      const first = await rotateDriver.begin(host, { pointerId: 1 });
      expect(same(host.document(), base), "the rotate previews").toBe(false);
      expect(base.updatedAt, "the pre-drag document carries an older stamp").not.toBe(CLOCK);
      const before = fileWrites().length;
      await host.command("document.save");
      await awaitFileWrites(before + 1);
      const saved = reopened(fileWrites().at(-1)!);
      expect(new Date().toISOString(), "the clock did not move during the Save").toBe(CLOCK);
      expect(saved.updatedAt).toBe(CLOCK);
      expect(saved.updatedAt).not.toBe(PHASE4_DEFAULT);
      expect(saved.pages, "the rest is the pre-drag document").toEqual(asSaved(base));
      expect(same(saved, base)).toBe(true);
      const { updatedAt: _a, selection: _b, ...savedShell } = saved;
      const { updatedAt: _c, selection: _d, ...baseShell } = base;
      expect(JSON.parse(JSON.stringify(savedShell))).toEqual(JSON.parse(JSON.stringify({ ...baseShell, pages: saved.pages })));
      // Autosave during the hold shares the path: stamped at its own write time.
      await advanceAutosave();
      const call = native.saveSession.mock.calls.at(-1);
      expect(call, "a session write").toBeDefined();
      const session = reopened(call![0].tabs![0]!.contents);
      // The debounced write fires inside the advanced window, at the (fake) clock of that moment.
      expect(Date.parse(session.updatedAt)).toBeGreaterThan(Date.parse(CLOCK));
      expect(Date.parse(session.updatedAt)).toBeLessThanOrEqual(Date.now());
      expect(session.updatedAt).not.toBe(PHASE4_DEFAULT);
      expect(session.pages).toEqual(asSession(base));
      await first.release();
    }, CLOCK));
});
