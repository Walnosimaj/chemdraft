// @vitest-environment jsdom
import { act, createElement, StrictMode } from "react";
import { posix, win32 } from "node:path";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Molecule } from "openchemlib";
import type { ShortcutPlatform } from "@chemdraft/shortcut-engine";
import type { TourMode } from "./tour/tourState";
import { applyPatches, type MoleculeObject } from "@chemdraft/chem-core";
import { nativeSingleBondGraphSmiles } from "@chemdraft/document-workflow-core";
import { createViewportState } from "@chemdraft/viewport-engine";
import { MainWindow } from "./MainWindow";
import { createNativeSavePayload, createNativeSingleBondMolecule, createPhase4Document, selectDocumentObjects } from "./documentWorkflow";
import { DOCUMENT_HISTORY_LIMIT, boundedHistoryPast } from "./documentHistoryBudget";
import { buildDocumentSessionEnvelope, buildDocumentTabsSession } from "./documentSession";
import { saveStartWithFreshDocument } from "./startupSettings";
import { saveAskToSaveBeforeQuit } from "./quitSettings";
import { inspectStructureOffThread } from "./depiction2d/identityClient";
import { setNativePromptProvider, type NativePromptOptions } from "./nativePrompt";
import { MemoryStorage } from "./testSupport/memoryStorage";
import { DOM_COMMAND_EVENT, setToolbarsMenu, type QuitFlushPhase, type ToolsetWindowState } from "./window-manager";
import type { DesktopPreferences } from "./desktopPreferences";
import type { DialogMessage } from "./dialogs/dialogProtocol";
import type { DialogDelivery } from "./dialogs/dialogTransport";
import type { ChemDraftAgentBridge } from "./agentBridge";
import { broadcastAnalysisWindowSnapshot, respondToProposalDecision } from "./plugins/panelBridge";

const perfState = vi.hoisted(() => ({ current: undefined as import("./perf/probe").PerfProbe | undefined }));
vi.mock("./perf/runtime", async original => ({
  ...await original<typeof import("./perf/runtime")>(),
  get perfProbe() { return perfState.current; }
}));

const native = vi.hoisted(() => ({
  desktop: true,
  preferences: {} as DesktopPreferences,
  savePreferences: vi.fn(),
  suspendUtilities: false,
  suspensionDepth: 0,
  visibilityChanges: [] as string[],
  toolsetWindows: new Map<string, boolean>(),
  suspendedToolsets: [] as string[],
  loadToolsetLayout: vi.fn<() => Promise<unknown>>(),
  listToolsets: vi.fn<() => Promise<ToolsetWindowState[]>>(),
  openToolset: vi.fn<(id: string) => Promise<ToolsetWindowState>>(),
  session: undefined as unknown,
  load: vi.fn<() => Promise<unknown>>(),
  saveSession: vi.fn<(value: unknown) => Promise<void>>(),
  quitFlush: undefined as undefined | ((phase: QuitFlushPhase, requestId: number) => Promise<void>),
  quit: vi.fn(),
  promptQuit: undefined as undefined | ((id: number) => Promise<void>),
  quitId: 0,
  prepareQuit: vi.fn(),
  resumeQuit: vi.fn(),
  promptShowing: vi.fn(),
  cancelQuit: vi.fn(),
  requestAfterClose: vi.fn(),
  suspendFailure: false,
  suspendPending: undefined as Promise<void> | undefined,
  clipboardPending: undefined as Promise<{ types: string[]; textItems: { type: string; text: string }[] }> | undefined,
  events: new Map<string, (payload: unknown) => void>(),
  picker: vi.fn<() => Promise<string | string[] | null>>(),
  pendingOpenDocuments: [] as Array<{ path: string; displayName: string; contents: string; bytes?: number[] }>,
  drainOpenDocuments: vi.fn<() => Promise<unknown>>(),
  savePicker: vi.fn<() => Promise<string | null>>(),
  readFile: vi.fn<(path: string) => Promise<Uint8Array>>(),
  writeFile: vi.fn<(path: string, contents: string) => Promise<void>>(),
  dialogSnapshot: undefined as DialogMessage | undefined,
  dialogListener: undefined as ((delivery: DialogDelivery) => void) | undefined,
  dialogClose: vi.fn(),
  dialogPublish: vi.fn()
}));
vi.mock("./desktopPreferences", () => ({
  desktopPreferences: async (patch?: DesktopPreferences) => {
    if (patch) {
      native.savePreferences(patch);
      native.preferences = { ...native.preferences, ...patch };
    }
    return { ...native.preferences };
  }
}));
vi.mock("./dialogs/dialogTransport", () => ({ nativeDialogTransport: {
  subscribe: async (handler: (delivery: DialogDelivery) => void) => { native.dialogListener = handler; return () => { native.dialogListener = undefined; }; },
  open: async (snapshot: DialogMessage) => { native.dialogSnapshot = snapshot; return { hostId: "opaque", windowLabel: "fixture-window" }; },
  publish: native.dialogPublish, close: native.dialogClose
} }));
vi.mock("./documentWorkflow", async (original) => {
  const actual = await original<typeof import("./documentWorkflow")>();
  return { ...actual, createNativeSavePayload: vi.fn(actual.createNativeSavePayload), openNativeDocument: vi.fn(actual.openNativeDocument) };
});
/** Tab documents the autosave serialized: `createDocumentSessionSource` built new contents rather than reusing its own. */
const sessionSerializations = vi.hoisted(() => ({ count: 0 }));
vi.mock("./documentSession", async (original) => {
  const actual = await original<typeof import("./documentSession")>();
  const built = new WeakSet<object>();
  return { ...actual, createDocumentSessionSource: (document: Parameters<typeof actual.createDocumentSessionSource>[0]) => {
    const source = actual.createDocumentSessionSource(document);
    if (!built.has(source)) {
      built.add(source);
      sessionSerializations.count += 1;
    }
    return source;
  } };
});
vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("./window-manager", async (original) => ({
  ...await original<typeof import("./window-manager")>(),
  isDesktopRuntime: () => native.desktop,
  loadDocumentSession: native.load,
  saveDocumentSession: native.saveSession,
  loadToolsetLayoutState: native.loadToolsetLayout,
  openToolsetWindow: native.openToolset,
  listToolsetWindowStates: native.listToolsets,
  closeToolsetWindow: async (toolsetId: string) => {
    native.toolsetWindows.set(toolsetId, false);
    return { toolsetId, open: false, focused: false };
  },
  setToolbarsMenu: vi.fn().mockResolvedValue(undefined),
  listenForQuitFlushRequest: async (handler: NonNullable<typeof native.quitFlush>) => {
    native.quitFlush = handler;
    return () => { if (native.quitFlush === handler) native.quitFlush = undefined; };
  },
  confirmQuitAfterFlush: native.quit,
  listenForQuitPromptRequest: async (handler: (id: number) => Promise<void>) => {
    native.promptQuit = handler;
    return () => { if (native.promptQuit === handler) native.promptQuit = undefined; };
  },
  listenForQuitSettings: async () => () => {},
  setQuitPromptEnabled: vi.fn().mockResolvedValue(undefined),
  prepareQuitPrompt: native.prepareQuit,
  resumeQuitAfterPrompt: native.resumeQuit,
  confirmPromptedQuit: native.quit,
  reportQuitPromptShowing: native.promptShowing,
  cancelQuit: native.cancelQuit,
  requestQuitAfterClose: native.requestAfterClose
}));
vi.mock("./window-manager/tauriEvents", async (original) => {
  const listen = async (name: string, handler: (event: { payload: unknown }) => void) => {
    const callback = (payload: unknown) => {
      // Model the native queue: older tests supply the OS request here, while the real event is
      // just a notification. Only the pending-drain invoke delivers document payloads to React.
      if (name === "chemdraft://open-document" && payload) {
        native.pendingOpenDocuments.push(payload as typeof native.pendingOpenDocuments[number]);
      }
      handler({ payload });
    };
    native.events.set(name, callback);
    return () => { if (native.events.get(name) === callback) native.events.delete(name); };
  };
  return { ...await original<typeof import("./window-manager/tauriEvents")>(),
    listenTauriEvent: listen, listenCurrentWindowEvent: listen };
});
vi.mock("@tauri-apps/api/core", async (original) => ({
  ...await original<typeof import("@tauri-apps/api/core")>(),
  isTauri: () => native.suspendUtilities,
  invoke: vi.fn(async (command: string, options?: { suspended?: boolean; path?: string }) => {
    if (command === "take_pending_open_document") return native.drainOpenDocuments();
    if (command === "plugin:path|basename" && options?.path) {
      const pathApi = /^[a-z]:|^\\\\/i.test(options.path) ? win32 : posix;
      return pathApi.basename(options.path);
    }
    if (command === "read_clipboard_payload") return native.clipboardPending ?? { types: [], textItems: [] };
    if (command === "suspend_toolset_windows") {
      if (native.suspendFailure && options?.suspended) throw new Error("Native utility hide refused");
      if (native.suspendPending && options?.suspended) await native.suspendPending;
      if (options?.suspended) {
        if (native.suspensionDepth++ === 0) {
          native.visibilityChanges.push("hide");
          native.suspendedToolsets = [...native.toolsetWindows].filter(([, visible]) => visible).map(([id]) => id);
          for (const id of native.suspendedToolsets) native.toolsetWindows.set(id, false);
        }
      } else if (--native.suspensionDepth === 0) {
        native.visibilityChanges.push("restore");
        for (const id of native.suspendedToolsets) native.toolsetWindows.set(id, true);
      }
    }
    return null;
  })
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: native.picker, save: native.savePicker }));
vi.mock("@tauri-apps/plugin-fs", async (original) => ({
  ...await original<typeof import("@tauri-apps/plugin-fs")>(), readFile: native.readFile, writeTextFile: native.writeFile,
  stat: async () => ({ size: 0 }),
  open: async (path: string) => {
    const bytes = await native.readFile(path);
    let offset = 0;
    return {
      read: async (buffer: Uint8Array) => {
        const count = Math.min(buffer.length, bytes.length - offset);
        buffer.set(bytes.subarray(offset, offset + count));
        offset += count;
        return count;
      },
      close: async () => {}
    };
  }
}));
vi.mock("./plugins/createPluginRuntime", async (original) => {
  const actual = await original<typeof import("./plugins/createPluginRuntime")>();
  return { ...actual, createPluginRuntime: vi.fn(actual.createPluginRuntime) };
});
vi.mock("./plugins/panelBridge", async (original) => {
  const actual = await original<typeof import("./plugins/panelBridge")>();
  return { ...actual, broadcastAnalysisWindowSnapshot: vi.fn().mockResolvedValue(undefined),
    respondToProposalDecision: vi.fn().mockResolvedValue(undefined) };
});

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("documents in one window", () => {
  beforeAll(async () => {
    expect((await inspectStructureOffThread("smiles", "C")).valid).toBe(true);
  }, 20_000);
  let container: HTMLDivElement;
  let root: Root | undefined;

  let pendingPrompt: { prompt: NativePromptOptions; resolve: (id: string) => void } | undefined;
  let restorePromptProvider: () => void;

  beforeEach(async () => {
    pendingPrompt = undefined;
    restorePromptProvider = setNativePromptProvider((prompt) => new Promise((resolve) => {
      pendingPrompt = { prompt, resolve };
    }));
    vi.clearAllMocks();
    vi.stubGlobal("localStorage", new MemoryStorage());
    saveAskToSaveBeforeQuit(false);
    native.promptShowing.mockImplementation(async () => {
      expect(pendingPrompt?.prompt.title === "Save changes before quitting?" ||
        document.querySelector('[role="dialog"][aria-modal="true"][aria-labelledby="quit-prompt-title"]') !== null).toBe(true);
      return true;
    });
    native.cancelQuit.mockResolvedValue("cancelled");
    native.prepareQuit.mockResolvedValue(true);
    native.resumeQuit.mockResolvedValue(true);
    native.quitId = 0;
    native.suspendFailure = false;
    native.suspendPending = undefined;
    native.clipboardPending = undefined;
    native.requestAfterClose.mockImplementation(async () => { await native.promptQuit!(++native.quitId); });
    vi.mocked(setToolbarsMenu).mockResolvedValue(undefined);
    vi.mocked(broadcastAnalysisWindowSnapshot).mockResolvedValue(undefined);
    vi.mocked(respondToProposalDecision).mockResolvedValue(undefined);
    native.desktop = true;
    native.preferences = {};
    native.dialogSnapshot = undefined;
    native.dialogListener = undefined;
    native.dialogClose.mockReset().mockResolvedValue(undefined);
    native.dialogPublish.mockReset().mockResolvedValue(undefined);
    native.suspendUtilities = false;
    native.suspensionDepth = 0;
    native.visibilityChanges = [];
    native.toolsetWindows.clear();
    native.suspendedToolsets = [];
    native.loadToolsetLayout.mockResolvedValue(undefined);
    native.listToolsets.mockImplementation(async () => [...native.toolsetWindows]
      .map(([toolsetId, open]) => ({ toolsetId, open, focused: false })));
    native.openToolset.mockImplementation(async (toolsetId) => {
      // Match Rust: suspension refuses even creation of a window that does not yet exist.
      if (!native.suspensionDepth) native.toolsetWindows.set(toolsetId, true);
      return { toolsetId, open: native.toolsetWindows.get(toolsetId) ?? false, focused: false };
    });
    native.session = undefined;
    native.pendingOpenDocuments = [];
    native.drainOpenDocuments.mockReset().mockImplementation(async () => native.pendingOpenDocuments.splice(0));
    native.events.clear();
    native.load.mockImplementation(async () => native.session);
    native.saveSession.mockImplementation(async (value) => { native.session = JSON.parse(JSON.stringify(value)); });
    native.savePicker.mockResolvedValue(null);
    native.writeFile.mockResolvedValue();
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    vi.spyOn(window, "focus").mockImplementation(() => {});
    window.history.replaceState(null, "", "/?agentBridge=1");
    container = document.createElement("div");
    document.body.append(container);
  });

  afterEach(() => {
    restorePromptProvider();
    act(() => root?.unmount());
    perfState.current?.stop(); perfState.current = undefined;
    root = undefined;
    container?.remove();
    window.history.replaceState(null, "", "/");
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  async function mount(initialDocument = createPhase4Document("Untitled"), strict = false, shortcutPlatform?: ShortcutPlatform, tourMode?: TourMode) {
    root = createRoot(container);
    await act(async () => {
      const main = createElement(MainWindow, {
        initialDocument, initialActiveToolCommandId: "tool.select", shortcutPlatform, tourMode,
        initialPaletteMode: "hidden", initialCrosshairsVisible: false, initialRulersVisible: false, nativePalette: true
      });
      root!.render(strict ? createElement(StrictMode, null, main) : main);
    });
  }

  function bridge(): ChemDraftAgentBridge {
    return (window as Window & { __CHEMDRAFT_AGENT__: ChemDraftAgentBridge }).__CHEMDRAFT_AGENT__;
  }
  async function command(commandId: string) {
    await act(async () => { window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } })); });
  }
  function fileContents(name: string) { return createNativeSavePayload(createPhase4Document(name)).contents; }
  /** Opens a native file through the mocked picker and returns the path the helper built. */
  async function open(name: string, path = posix.join(posix.sep, "tmp", `${name}.chemdraft`)) {
    native.picker.mockResolvedValueOnce(path);
    native.readFile.mockResolvedValueOnce(new TextEncoder().encode(fileContents(name)));
    await command("document.open");
    expect(native.readFile.mock.lastCall![0]).toBe(path);
    return path;
  }

  const blank = createPhase4Document("Untitled");
  const CROWN_SMILES = Molecule.fromSmiles("C1COCCOCCOCCO1").toIsomericSmiles();
  const tabElements = () => Array.from(container.querySelectorAll<HTMLElement>("[data-document-tab-id]"));
  const tabIds = () => tabElements().map(tab => tab.dataset.documentTabId!);
  const activeId = () => container.querySelector<HTMLElement>('[data-document-tab-id][data-active="true"]')?.dataset.documentTabId;
  const tabElement = (id: string) => tabElements().find(tab => tab.dataset.documentTabId === id)!;
  const tabTitle = (id: string) => tabElement(id).querySelector<HTMLButtonElement>('[role="tab"]')!.title;
  const unsavedMarker = (id: string) => tabElement(id).querySelector('[aria-label="Unsaved changes"]') !== null;
  const canUndo = () => container.querySelector<HTMLElement>("main")!.dataset.canUndo;
  const canRedo = () => container.querySelector<HTMLElement>("main")!.dataset.canRedo;
  const status = () => container.querySelector('[role="status"]')!.textContent;
  const snapshot = () => bridge().snapshot();
  const objects = () => snapshot().document.pages.flatMap(page => page.objects);
  const molecules = () => objects().filter((object): object is MoleculeObject => object.type === "molecule");
  const moleculeById = (id: string) => molecules().find(molecule => molecule.id === id)!;
  const graphSmiles = (molecule: MoleculeObject) =>
    Molecule.fromSmiles(nativeSingleBondGraphSmiles(molecule.atoms, molecule.bonds)).toIsomericSmiles();

  /** Ids added to the tab strip by `run`: exactly one. */
  async function addedTab(run: () => Promise<void>) {
    const before = tabIds();
    await run();
    const added = tabIds().filter(id => !before.includes(id));
    expect(added).toHaveLength(1);
    return added[0]!;
  }
  async function expectNothingToUndo() {
    await command("edit.undo");
    expect(status()).toBe("Nothing to undo");
  }
  function expectNeutral(molecule: MoleculeObject) {
    for (const atom of molecule.atoms) {
      expect(atom.formalCharge).toBe(0);
      expect(atom.markCharge ?? 0).toBe(0);
      expect(atom.markRadicals ?? 0).toBe(0);
    }
  }
  /** One CC molecule: two carbons, one single bond, neutral, no radicals. */
  function expectEthane(id: string) {
    const molecule = moleculeById(id);
    expect(molecule.atoms.filter(atom => atom.element === "C")).toHaveLength(2);
    expect(molecule.atoms).toHaveLength(2);
    expect(molecule.bonds).toHaveLength(1);
    expect(molecule.bonds[0]!.order).toBe("single");
    expectNeutral(molecule);
    expect(graphSmiles(molecule)).toBe(Molecule.fromSmiles("CC").toIsomericSmiles());
  }
  function expectCrown(id: string) {
    expect(objects()).toHaveLength(1);
    expect(molecules()).toHaveLength(1);
    expect(snapshot().selection.objectIds).toEqual([id]);
    const molecule = moleculeById(id);
    expect(molecule.atoms).toHaveLength(12);
    expect(molecule.atoms.filter(atom => atom.element === "C")).toHaveLength(8);
    expect(molecule.atoms.filter(atom => atom.element === "O")).toHaveLength(4);
    expect(molecule.bonds).toHaveLength(12);
    expect(molecule.bonds.every(bond => bond.order === "single")).toBe(true);
    expectNeutral(molecule);
    expect(graphSmiles(molecule)).toBe(CROWN_SMILES);
  }

  describe.each(["macos", "windows", "linux"] as const)("history installs on %s", platform => {
    /** A mounted drawing with one selected CC molecule, Duplicated once: two molecules, one undo entry. */
    async function duplicatedDrawing() {
      const page = blank.pages[0]!;
      const molecule = createNativeSingleBondMolecule(blank, { x: 200, y: 200 });
      const fixture = selectDocumentObjects(
        applyPatches(blank, [{ op: "addObject", pageId: page.id, object: molecule }]), page.id, [molecule.id]);
      await mount(fixture, false, platform);
      const beforeDuplicate = structuredClone(snapshot().document);
      await command("layout.duplicate");
      const copyId = snapshot().selection.objectIds[0]!;
      expect(molecules().map(item => item.id).sort()).toEqual([molecule.id, copyId].sort());
      expect(objects()).toHaveLength(2);
      expect(copyId).not.toBe(molecule.id);
      expect(snapshot().selection.objectIds).toEqual([copyId]);
      expectEthane(molecule.id); expectEthane(copyId);
      expect(snapshot().file.dirty).toBe(true);
      expect(canUndo()).toBe("true");
      return { originalId: molecule.id, copyId, beforeDuplicate };
    }
    /** Back on the edited first tab: both molecules and the Duplicate entry survive; one Undo removes it. */
    async function expectEditedTabKept(drawing: { originalId: string; copyId: string; beforeDuplicate: unknown }) {
      await command("document.activateTab.initial");
      expect(activeId()).toBe("initial");
      expect(molecules().map(item => item.id).sort()).toEqual([drawing.originalId, drawing.copyId].sort());
      expect(objects()).toHaveLength(2);
      expectEthane(drawing.originalId); expectEthane(drawing.copyId);
      expect(snapshot().file.dirty).toBe(true);
      expect(canUndo()).toBe("true");
      await command("edit.undo");
      expect(status()).toBe("Undid last document change");
      expect(snapshot().document).toEqual(drawing.beforeDuplicate);
      expect(snapshot().file.dirty).toBe(true);
      expect(canUndo()).toBe("false");
    }

    it("Open into the pristine first tab installs no undo entry", async () => {
      await mount(blank, false, platform);
      const path = await open("First");
      expect(snapshot().document.title).toBe("First");
      expect(tabIds()).toEqual(["initial"]);
      expect(activeId()).toBe("initial");
      expect(snapshot().file.path).toBe(path);
      expect(snapshot().file.dirty).toBe(false);
      expect(canUndo()).toBe("false");
      await expectNothingToUndo();
    });

    it("Open beside an edited tab keeps that tab's history", async () => {
      const drawing = await duplicatedDrawing();
      let path = "";
      const added = await addedTab(async () => { path = await open("Second"); });
      expect(snapshot().document.title).toBe("Second");
      expect(tabIds()).toHaveLength(2);
      expect(activeId()).toBe(added);
      expect(snapshot().file.path).toBe(path);
      expect(snapshot().file.dirty).toBe(false);
      expect(canUndo()).toBe("false");
      await expectNothingToUndo();
      await expectEditedTabKept(drawing);
    });

    it("New starts an empty history and keeps the previous tab's", async () => {
      const drawing = await duplicatedDrawing();
      const added = await addedTab(() => command("document.new"));
      expect(tabIds()).toHaveLength(2);
      expect(activeId()).toBe(added);
      expect(objects()).toHaveLength(0);
      expect(snapshot().file.dirty).toBe(false);
      expect(status()).toBe("Blank native document");
      expect(canUndo()).toBe("false");
      await expectNothingToUndo();
      await expectEditedTabKept(drawing);
    });

    it("Session restore installs one empty history per tab", async () => {
      const fixtures = [{ name: "First", dirty: true }, { name: "Second", dirty: false }];
      saveStartWithFreshDocument(false);
      native.session = buildDocumentTabsSession(fixtures.map(({ name, dirty }) => ({
        ...buildDocumentSessionEnvelope(createNativeSavePayload(createPhase4Document(name)), { dirty }, name, true),
        view: { viewport: createViewportState(), scrollLeft: 0, scrollTop: 0 }
      })), 0);
      await mount(blank, false, platform);
      await vi.waitFor(() => {
        expect(tabIds()).toHaveLength(2);
        expect(tabIds().map(tabTitle)).toEqual(["First", "Second"]);
      });
      const restored = new Map(tabIds().map(id => [tabTitle(id), id]));
      const first = restored.get("First")!;
      expect(new Set(restored.values()).size).toBe(2);
      expect(activeId()).toBe(first);
      expect(status()).toBe("Restored last session — First (unsaved changes)");
      for (const { name, dirty } of fixtures) {
        const id = restored.get(name)!;
        await command(`document.activateTab.${id}`);
        expect(activeId()).toBe(id);
        expect(snapshot().document.title).toBe(name);
        expect(canUndo()).toBe("false");
        expect(snapshot().file.dirty).toBe(dirty);
        expect(unsavedMarker(id)).toBe(dirty);
        await expectNothingToUndo();
      }
    });

    /** Opens the sample on a blank first tab; checks the fresh install and returns both ids. */
    async function openTourSample() {
      await mount(blank, false, platform);
      const tourId = await addedTab(() => command("help.tour.openSample"));
      expect(tabIds()).toHaveLength(2);
      expect(activeId()).toBe(tourId);
      expect(tabTitle(tourId)).toBe("Tour");
      return { tourId, moleculeId: expectInstalled(tourId) };
    }
    /** The install checks shared by a fresh sample and a reopened one; returns the sample molecule's id. */
    function expectInstalled(tourId: string) {
      expect(objects()).toHaveLength(1);
      expect(status()).toBe("Tour drawing opened");
      const moleculeId = snapshot().selection.objectIds[0]!;
      expectCrown(moleculeId);
      expect(snapshot().file.dirty).toBe(false);
      expect(unsavedMarker(tourId)).toBe(false);
      expect(canUndo()).toBe("true");
      expect(canRedo()).toBe("false");
      return moleculeId;
    }

    it("Tour sample installs one clean entry", async () => {
      const { tourId, moleculeId } = await openTourSample();
      const sample = structuredClone(moleculeById(moleculeId));
      await command("edit.undo");
      expect(objects()).toHaveLength(0);
      expect(status()).toBe("Undid Insert 12-Crown-4");
      expect(snapshot().file.dirty).toBe(true);
      expect(unsavedMarker(tourId)).toBe(true);
      expect(canUndo()).toBe("false");
      await expectNothingToUndo();
      await command("edit.redo");
      expect(moleculeById(moleculeId)).toEqual(sample);
      expectCrown(moleculeId);
      expect(snapshot().file.dirty).toBe(false);
    });

    it("Reopening the Tour sample after Undo installs one clean entry in the same tab", async () => {
      const { tourId, moleculeId } = await openTourSample();
      const ids = tabIds();
      await command("edit.undo");
      expect(objects()).toHaveLength(0);
      expect(snapshot().file.dirty).toBe(true);
      expect(canUndo()).toBe("false");
      expect(canRedo()).toBe("true");
      const emptyTour = structuredClone(snapshot().document);
      await command("help.tour.openSample");
      expect(tabIds()).toEqual(ids);
      expect(activeId()).toBe(tourId);
      expect(tabTitle(tourId)).toBe("Tour");
      expect(expectInstalled(tourId)).toBe(moleculeId);
      expectCrown(moleculeId);
      await command("edit.undo");
      expect(snapshot().document).toEqual(emptyTour);
      expect(snapshot().file.dirty).toBe(true);
      expect(canUndo()).toBe("false");
      expect(status()).toBe("Undid Insert 12-Crown-4");
      await expectNothingToUndo();
    });
  });

  it("Blank history retains exactly 100 entries", () => {
    const old = createPhase4Document("Old");
    const start = createPhase4Document("Start");
    const next = createPhase4Document("Next");
    const past = [...Array(DOCUMENT_HISTORY_LIMIT).fill(old), start];
    const kept = boundedHistoryPast(past, next);
    expect(kept).toHaveLength(100);
    for (const entry of kept.slice(0, 99)) expect(entry).toBe(old);
    expect(kept[99]).toBe(start);
  });
});
