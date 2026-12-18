import { saveStartWithFreshDocument } from "./startupSettings";
// @vitest-environment jsdom
import * as smilesListPaste from "./smilesListPaste";
import * as smilesPasteIdentity from "./smilesPasteIdentity";
import { IdentityVerificationTimeoutError } from "./depiction2d/identityWorkerClient";
import { inspectStructureOffThread } from "./depiction2d/identityClient";
import { DOCUMENT_FILE_DROP_EVENT } from "./imageDrop/dropPosition";
import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { act, createElement, StrictMode } from "react";
import { setNativePromptProvider, type NativePromptOptions } from "./nativePrompt";
import { withNativeUtilitySuspension } from "./nativeUtilitySuspension";
import type { ShortcutPlatform } from "@chemdraft/shortcut-engine";
import { readFileSync } from "node:fs";
import { posix, resolve, win32 } from "node:path";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Molecule } from "openchemlib";
import { dropMark, dropMolecule, electronMarkDropFixture } from "./testSupport/electronMarkDropFixture";
import { MainWindow, documentTabPathKey } from "./MainWindow";
import { PAN_CLICK_WINDOW_MS, TOUCH_PAN_SLOP } from "./DocumentTabList";
import { exportPhase4Svg, applyNativeChainTool, createNativeSingleBondMolecule, arrangeSelectedDocumentObjects, createNativeSavePayload, createPhase4Document, openNativeDocument, selectDocumentObjects } from "./documentWorkflow";
import { openChemDraftPayload } from "@chemdraft/cdx-compat";
import { saveCompoundLayoutSettings } from "./compoundLayoutSettings";
import { KEYBINDING_STORAGE_KEY } from "./keybindingSettings";
import type { DesktopPreferences } from "./desktopPreferences";
import type { TourMode } from "./tour/tourState";
import { TOUR_WAITING_FOR_IDLE } from "./tour/tourState";
import { saveAskToSaveBeforeQuit, loadAskToSaveBeforeQuit } from "./quitSettings";
import { saveExportPreviewEnabled } from "./exportPreviewSettings";
import { MemoryStorage } from "./testSupport/memoryStorage";
import { createViewportState } from "@chemdraft/viewport-engine";
import { DOM_COMMAND_EVENT, broadcastExportPreviewSettings, setToolbarsMenu, type QuitFlushPhase, type ToolsetWindowState } from "./window-manager";
import { buildDocumentSessionEnvelope, buildDocumentTabsSession, DOCUMENT_SESSION_SAVE_DEBOUNCE_MS, parseDocumentSessionEnvelope } from "./documentSession";
import { createPluginRuntime, type DesktopPluginRuntime } from "./plugins/createPluginRuntime";
import { applyPatches, type DocumentPatch, type MoleculeObject } from "@chemdraft/chem-core";
import { AssistantCapabilityPermissions, type PluginCommandContext } from "@chemdraft/plugin-api";
import { buildTableObject } from "@chemdraft/document-workflow-core";
import { planTableLayout } from "@chemdraft/layout-engine";
import {
  ANALYSIS_WINDOW_ACTION_EVENT, ANALYSIS_WINDOW_OWNER_ID, PATCH_REVIEW_WINDOW_ID,
  type AnalysisWindowSnapshotPayload, broadcastAnalysisWindowSnapshot,
  pluginPanelWindowLabel, respondToProposalDecision
} from "./plugins/panelBridge";
import { createDesktopShortcutRegistry } from "./keyboardShortcuts";
import { createDocumentTabActions } from "./commands";
import type { ChemDraftAgentBridge } from "./agentBridge";
import * as atomLabelDraft from "./atomLabelDraft";
import * as workflow from "./documentWorkflow";
import * as nativePaletteReconciliation from "./toolbars/reconcileNativePalettes";
import type { DialogMessage } from "./dialogs/dialogProtocol";
import { nativeDialogTransport, type DialogDelivery } from "./dialogs/dialogTransport";
import { createPerfProbe, PerfProbe, type PerfRecord } from "./perf/probe";
import { invoke as nativeInvoke } from "@tauri-apps/api/core";
import packageInfo from "../package.json";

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
  open: async (snapshot: DialogMessage) => { native.dialogSnapshot = snapshot; return { hostId: "opaque", windowLabel: `dialog-main-${snapshot.dialogKind}-1` }; },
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
    await mount();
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
  async function remount() {
    act(() => root!.unmount());
    pendingPrompt = undefined;
    container.innerHTML = "";
    await mount();
  }

  function recordOpens() {
    const records: PerfRecord[] = [];
    const frames = new Map<number, () => void>(); let id = 0;
    perfState.current = createPerfProbe(true, () => ({
      target: window, now: () => performance.now(), eventTime: stamp => stamp,
      frame: callback => { frames.set(++id, callback); return id; }, afterPaint: callback => callback(), cancelFrame: key => { frames.delete(key); },
      defer: callback => window.queueMicrotask(callback), timeout: callback => window.setTimeout(callback, 120_000), clearTimeout: id => window.clearTimeout(id),
      write: record => records.push(record), window: "main", platform: "macos", buildStamp: "test", processStart: 0, clockErrorMs: 0
    }));
    return () => {
      const callbacks = [...frames.values()]; frames.clear(); callbacks.forEach(callback => callback());
      return records.filter(record => record.kind === "document-open");
    };
  }

  it("with the probe off installs no perf listeners, registry wrapper or native calls through MainWindow", async () => {
    const instrument = vi.spyOn(PerfProbe.prototype, "instrumentRegistry");
    const measuredCommand = vi.spyOn(PerfProbe.prototype, "command");
    const listen = vi.spyOn(window, "addEventListener");
    await remount(); await open("Probe off"); await command("document.new");
    expect(instrument).not.toHaveBeenCalled(); expect(measuredCommand).not.toHaveBeenCalled();
    expect(listen.mock.calls.filter(([name]) => name.startsWith("chemdraft:perf"))).toEqual([]);
    expect(vi.mocked(nativeInvoke).mock.calls.filter(([name]) => name.startsWith("perf_log_"))).toEqual([]);
  });

  it("reports commits only for installed opens and labels an already open file", async () => {
    const rows = recordOpens();
    await open("Perf first");
    expect(rows()).toEqual([expect.objectContaining({ doneSignal: "document-commit" })]);
    await open("Perf first");
    expect(rows()).toEqual([
      expect.objectContaining({ doneSignal: "document-commit" }),
      expect.objectContaining({ doneSignal: "command-finished", extra: expect.objectContaining({ openOutcome: "already-open" }) })
    ]);
  });

  it("labels a startup open queued during hydration, then records its later history install", async () => {
    let hydrated!: (session: unknown) => void;
    native.load.mockImplementationOnce(() => new Promise(resolve => { hydrated = resolve; }));
    const rows = recordOpens(); await remount();
    await act(async () => native.events.get("chemdraft://open-document")!({
      path: "/tmp/perf-startup.chemdraft", displayName: "perf-startup.chemdraft", contents: fileContents("Startup")
    }));
    expect(rows()).toEqual([expect.objectContaining({ doneSignal: "command-finished", extra: expect.objectContaining({ openOutcome: "queued" }) })]);
    await act(async () => hydrated(undefined));
    expect(rows().map(row => row.doneSignal)).toEqual(["command-finished", "document-commit"]);
  });

  it("labels an open queued while the quit question is active", async () => {
    saveAskToSaveBeforeQuit(true); await paste("Unsaved drawing");
    await act(async () => native.promptQuit!(++native.quitId));
    const rows = recordOpens();
    await act(async () => native.events.get("chemdraft://open-document")!({
      path: "/tmp/perf-quit.chemdraft", displayName: "perf-quit.chemdraft", contents: fileContents("After quit")
    }));
    expect(rows()).toEqual([expect.objectContaining({ doneSignal: "command-finished", extra: expect.objectContaining({ openOutcome: "queued" }) })]);
    await modalButton("Cancel");
    expect(rows().map(row => row.doneSignal)).toEqual(["command-finished", "document-commit"]);
  });

  it.each(["/Users/chemist/drawing.chemdraft", "D:\\drawings\\drawing.chemdraft", "D:\\drawings\\drawing.cdxml"])(
    "saves a restored dirty named tab directly to %s without a picker", async (path) => {
      const payload = createNativeSavePayload(createPhase4Document("Restored drawing"));
      native.session = buildDocumentTabsSession([
        buildDocumentSessionEnvelope(payload, { path, dirty: true }, "drawing.chemdraft", false)
      ], 0);
      await remount();
      native.writeFile.mockClear(); native.savePicker.mockClear();
      await command("document.save");
      expect(native.savePicker).not.toHaveBeenCalled();
      expect(native.writeFile).toHaveBeenCalledExactlyOnceWith(path, expect.any(String));
      expect(bridge().snapshot().file).toMatchObject({ path, dirty: false });
    }
  );

  it.each(["the saved file is unavailable", "File access could not be restored"])(
    "uses Save As for a restored path when %s, preserving content on cancel", async (reason) => {
      const path = "D:\\drawings\\missing.chemdraft";
      const payload = createNativeSavePayload(createPhase4Document("Restored drawing"));
      native.session = { ...buildDocumentSessionEnvelope(payload, { path, dirty: true }, "missing.chemdraft", false),
        restoreSavePathError: reason };
      await remount();
      const document = bridge().snapshot().document;
      expect(container.querySelector('[role="status"]')?.textContent).toContain(reason);
      native.writeFile.mockClear(); native.savePicker.mockClear();
      native.savePicker.mockResolvedValueOnce(null);
      await command("document.save");
      expect(native.writeFile).not.toHaveBeenCalled();
      expect(native.savePicker).toHaveBeenCalledWith(expect.objectContaining({ title: "Save As — restored file unavailable" }));
      expect(bridge().snapshot().file).toMatchObject({ path, dirty: true });
      expect(bridge().snapshot().document).toEqual(document);
      expect(container.querySelector('[role="status"]')?.textContent).toContain("Choose a location with Save As");
      const replacement = "D:\\drawings\\rescued.chemdraft";
      native.savePicker.mockResolvedValueOnce(replacement);
      await command("document.save");
      expect(native.writeFile).toHaveBeenCalledExactlyOnceWith(replacement, expect.any(String));
      expect(bridge().snapshot().file).toMatchObject({ path: replacement, dirty: false });
      native.savePicker.mockClear();
      await command("document.save");
      expect(native.savePicker).not.toHaveBeenCalled();
    }
  );

  it("uses the restored-path Save As fallback from the dirty-tab close prompt", async () => {
    native.session = { ...buildDocumentSessionEnvelope(createNativeSavePayload(createPhase4Document("Kept drawing")),
      { path: "D:\\missing.chemdraft", dirty: true }, "missing.chemdraft", false),
      restoreSavePathError: "the saved file is unavailable" };
    await remount();
    await closeTab();
    native.savePicker.mockResolvedValueOnce(null);
    await modalButton("Save");
    expect(tabs()).toHaveLength(1);
    expect(bridge().snapshot().file.dirty).toBe(true);
    expect(pendingPrompt?.prompt.message).toContain("Choose a location with Save As");
    native.savePicker.mockResolvedValueOnce("D:\\rescued.chemdraft");
    await modalButton("Save");
    expect(native.writeFile).toHaveBeenCalledWith("D:\\rescued.chemdraft", expect.any(String));
    expect(bridge().snapshot().file).toEqual({ dirty: false });
  });
  function bridge(): ChemDraftAgentBridge {
    return (window as Window & { __CHEMDRAFT_AGENT__: ChemDraftAgentBridge }).__CHEMDRAFT_AGENT__;
  }
  const drawnText = () => bridge().snapshot().document.pages.flatMap((page) => page.objects)
    .filter((object) => object.type === "text").map((object) => object.text).join("\n");
  const tabs = () => Array.from(container.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
  const active = () => tabs().findIndex((tab) => tab.getAttribute("aria-selected") === "true");
  it("refuses a timed-out SMILES check without inserting a molecule or fallback text", async () => {
    const before = structuredClone(bridge().snapshot().document);
    vi.spyOn(smilesListPaste, "depictSmilesForPaste").mockResolvedValueOnce({
      depiction: { atoms: [{ element: "C", x: 0, y: 0, charge: 0 }], bonds: [] }, stereoCount: 0
    });
    vi.spyOn(smilesPasteIdentity, "verifySmilesPaste").mockRejectedValueOnce(
      new smilesPasteIdentity.SmilesPasteIdentityError("CC", new IdentityVerificationTimeoutError(4_000)));
    await paste("CC");
    expect(bridge().snapshot().document).toEqual(before);
    expect(container.querySelector('[role="status"]')?.textContent)
      .toContain("within 4 s; nothing was inserted");
  });
  async function command(commandId: string) {
    await act(async () => { window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } })); });
  }
  async function pageSizeMessage(type: "ready" | "action", data: unknown) {
    await act(async () => { native.dialogListener!({ senderWindowId: `dialog-main-${native.dialogSnapshot!.dialogKind}-1`, windowLabel: `dialog-main-${native.dialogSnapshot!.dialogKind}-1`,
      message: { ...native.dialogSnapshot!, type, data, requestId: crypto.randomUUID() } }); });
  }
  describe.each(["macos", "windows"] as const)("native tour on %s", platform => {
    const restart = async (mode: TourMode, drawing = createPhase4Document("My drawing")) => {
      act(() => root!.unmount());
      native.dialogSnapshot = undefined;
      await mount(drawing, false, platform, mode);
    };
    const idle = async () => { await act(async () => vi.advanceTimersByTimeAsync(1000)); };

    it.each([["new install", "cancel"], ["upgrade", "finish"]] as const)(
      "shows for a %s, persists the exit, and reopens from the Help command", async (profile, action) => {
        vi.useFakeTimers();
        // An upgrade may still hold the retired preset's id; the tour names the one set either way.
        if (profile === "upgrade") localStorage.setItem(KEYBINDING_STORAGE_KEY, JSON.stringify({ scheme: "chemdraft" }));
        await restart("automatic");
        expect(native.dialogSnapshot).toBeUndefined();
        await idle();
        expect(native.dialogSnapshot).toMatchObject({ dialogKind: "guidedTour", data: { automatic: true, title: "Take the Tour", scheme: "chemdraw" } });
        await pageSizeMessage("ready", {});
        await pageSizeMessage("action", { action });
        expect(native.savePreferences).toHaveBeenCalledExactlyOnceWith({ guidedTourSeen: true });
        expect(native.dialogClose).toHaveBeenCalledWith("opaque", action === "finish" ? "apply" : "cancel");

        await restart("automatic");
        await idle();
        expect(native.dialogSnapshot).toBeUndefined();
        await command("help.showTour");
        expect(native.dialogSnapshot).toMatchObject({ dialogKind: "guidedTour", data: { automatic: false } });
      }
    );

    it("waits for the startup file and another native dialog before opening", async () => {
      vi.useFakeTimers();
      let releaseDrain!: (payloads: unknown[]) => void;
      native.drainOpenDocuments.mockImplementationOnce(() => new Promise(resolve => { releaseDrain = resolve; }));
      const drawing = applyNativeChainTool(createPhase4Document("User drawing"), { x: 100, y: 100 }, { x: 180, y: 140 });
      await restart("automatic", drawing);
      await idle();
      expect(native.dialogSnapshot).toBeUndefined();
      await command("page.setSizeCustom");
      expect(native.dialogSnapshot?.dialogKind).toBe("pageSize");
      await pageSizeMessage("ready", {});
      await act(async () => releaseDrain([{
        path: "/drawings/Started.chemdraft", displayName: "Started.chemdraft",
        contents: createNativeSavePayload(createPhase4Document("Started")).contents
      }]));
      await idle();
      expect(native.dialogSnapshot?.dialogKind).toBe("pageSize");
      await pageSizeMessage("action", { action: "cancel" });
      await idle();
      expect(native.dialogSnapshot?.dialogKind).toBe("guidedTour");
      expect(bridge().snapshot().document.title).toBe("Started");
    });

    it("waits for the launch recovery prompt to close", async () => {
      vi.useFakeTimers();
      const session = threeTabSession();
      native.session = { ...session, tabs: session.tabs!.map(tab => ({ ...tab, version: 99 })) };
      await restart("automatic");
      await idle();
      expect(pendingPrompt?.prompt.title).toContain("didn't open");
      expect(native.dialogSnapshot).toBeUndefined();
      await modalButton("Cancel");
      await idle();
      expect(native.dialogSnapshot?.dialogKind).toBe("guidedTour");
    });

    it("retries a native idle refusal and supports forcing a seen tour", async () => {
      vi.useFakeTimers();
      native.preferences = { guidedTourSeen: true };
      const open = vi.spyOn(nativeDialogTransport, "open").mockRejectedValueOnce(TOUR_WAITING_FOR_IDLE);
      await restart("force");
      await idle();
      expect(native.dialogSnapshot).toBeUndefined();
      await act(async () => vi.advanceTimersByTimeAsync(1200));
      expect(open).toHaveBeenCalledTimes(2);
      expect(native.dialogSnapshot?.dialogKind).toBe("guidedTour");
    });

    it("opens Keyboard preferences and creates a clean practice tab with its own undo", async () => {
      const drawing = applyNativeChainTool(createPhase4Document("User drawing"), { x: 100, y: 100 }, { x: 180, y: 140 });
      await restart("suppress", drawing);
      const before = structuredClone(bridge().snapshot().document);
      await command("help.showTour");
      // One shortcut set: the snapshot names it and its single-bond key; there is nothing to choose.
      expect(native.dialogSnapshot).toMatchObject({
        dialogKind: "guidedTour", data: { title: "Take the Tour", scheme: "chemdraw", automatic: false, plugins: [], bondKeys: { chemdraw: "1" } }
      });
      await pageSizeMessage("ready", {});
      await pageSizeMessage("action", { action: "tryTourCommand", command: "view.openKeyboardPreferences" });
      expect(tauriInvoke).toHaveBeenCalledWith("toggle_preferences_window", { keyboard: true });
      expect(tabs()).toHaveLength(1);
      expect(bridge().snapshot().document).toEqual(before);
      const trySample = { action: "tryTourCommand", command: "help.tour.openSample" };
      await pageSizeMessage("action", trySample);
      expect(tabs()).toHaveLength(2);
      expect(tabs()[1].textContent).toContain("Tour");
      const sample = bridge().snapshot();
      expect(sample.file.dirty).toBe(false);
      expect(sample.document.pages[0].objects).toMatchObject([{ type: "molecule" }]);
      await command("edit.undo");
      expect(container.querySelector('[role="status"]')?.textContent).toContain("Undid Insert 12-Crown-4");
      expect(bridge().snapshot().document.pages[0].objects).toEqual([]);
      await command("edit.redo");
      expect(bridge().snapshot().document).toEqual(sample.document);
      expect(bridge().snapshot().file.dirty).toBe(false);
      await closeTab();
      expect(tabs()).toHaveLength(1);
      expect(bridge().snapshot().document).toEqual(before);
      expect(native.dialogClose).not.toHaveBeenCalled();
    });

    it("runs the installed naming command and Inspector against the practice drawing", async () => {
      const drawing = applyNativeChainTool(createPhase4Document("User drawing"), { x: 100, y: 100 }, { x: 180, y: 140 });
      vi.mocked(createPluginRuntime).mockClear();
      await restart("suppress", drawing);
      const commandId = "plugin.opsinNameToStructure.convert";
      const convert = vi.fn(() => {
        expect(bridge().snapshot().document.title).toBe("Tour");
        return { ok: true };
      });
      await act(async () => runtime().registerPlugin({
        id: "org.test.tour-naming", name: "Tour naming", version: "0.0.1", apiVersion: "^0.1.25",
        entry: "dist/plugin.js", permissions: [], contributes: { commands: [{ id: commandId, title: "Convert Name to Structure" }] }
      }, { commandHandlers: { [commandId]: convert } }));
      await command("help.showTour");
      await pageSizeMessage("ready", {});
      await pageSizeMessage("action", { action: "tryTourCommand", command: commandId });
      expect(convert).toHaveBeenCalledOnce();
      expect(tabs()).toHaveLength(2);
      await pageSizeMessage("action", { action: "tryTourCommand", command: "analyze.molecularProperties" });
      expect(broadcastAnalysisWindowSnapshot).toHaveBeenCalledWith(expect.objectContaining({
        content: expect.objectContaining({ kind: "molecularInspector" })
      }));
      expect(tabs()).toHaveLength(2);
    });
  });

  async function spacingDrawing() {
    saveCompoundLayoutSettings({ enabled: true });
    let source = createPhase4Document("Spacing source");
    for (let i = 0; i < 3; i++) source = applyPatches(source, [{ op: "addObject", pageId: source.pages[0].id,
      object: createNativeSingleBondMolecule(source, { x: 200 + i * 100, y: 300 }) }]);
    source = selectDocumentObjects(source, source.pages[0].id, source.pages[0].objects.map(o => o.id));
    source = arrangeSelectedDocumentObjects(source, "circle", { gap: 100 }).document;
    act(() => root!.unmount()); container.innerHTML = ""; await mount(source);
    return bridge().snapshot().document;
  }
  async function spacingMessage(data: unknown, requestId = crypto.randomUUID()) {
    const label = "dialog-main-arrangementSpacing-1";
    await act(async () => native.dialogListener!({ senderWindowId: label, windowLabel: label,
      message: { ...native.dialogSnapshot!, type: "action", data, requestId } }));
  }
  async function readySpacing() {
    const label = "dialog-main-arrangementSpacing-1";
    await act(async () => native.dialogListener!({ senderWindowId: label, windowLabel: label,
      message: { ...native.dialogSnapshot!, type: "ready", data: {}, requestId: crypto.randomUUID() } }));
  }
  it("native spacing previews without an overlay and saves to the original inactive tab with one undo", async () => {
    const before = await spacingDrawing(); await command("layout.adjustArrangementSpacing");
    expect(native.dialogSnapshot).toMatchObject({ dialogKind: "arrangementSpacing", documentTabId: "initial" });
    expect(container.querySelector('.arrangement-spacing-dialog')).toBeNull(); await readySpacing();
    await spacingMessage({ action: "preview", percent: 80 });
    await vi.waitFor(() => expect(native.dialogPublish).toHaveBeenCalled());
    expect(native.dialogPublish.mock.calls.some(call => (call[1] as DialogMessage).type === "preview")).toBe(true);
    expect(bridge().snapshot().document).toEqual(before);
    await command("document.new"); const other = bridge().snapshot().document;
    await spacingMessage({ action: "apply", percent: 80 });
    expect(active()).toBe(1); expect(bridge().snapshot().document).toEqual(other);
    await activate(0); expect(bridge().snapshot().document).not.toEqual(before);
    expect(bridge().snapshot().document.selection).toEqual(before.selection);
    await command("edit.undo"); expect(bridge().snapshot().document).toEqual(before);
    await command("edit.undo"); expect(container.querySelector('[role="status"]')?.textContent).toContain("Nothing to undo");
    saveCompoundLayoutSettings({ enabled: false });
  });
  it("rejects stale native spacing Save and closes its window with the originating tab", async () => {
    await spacingDrawing(); await command("layout.adjustArrangementSpacing"); await readySpacing();
    await command("layout.arrange.row"); const changed = bridge().snapshot().document;
    await spacingMessage({ action: "apply", percent: 80 });
    expect(bridge().snapshot().document).toEqual(changed);
    expect(native.dialogPublish.mock.calls.some(call => (call[1] as DialogMessage).type === "result" && (call[1] as { data: { status: string } }).data.status === "error")).toBe(true);
    await command("document.new"); await closeTab(0); await modalButton("Don't Save");
    expect(native.dialogClose).toHaveBeenCalledWith("opaque", "ownerTabClose");
    saveCompoundLayoutSettings({ enabled: false });
  });
  it("reports native spacing creation failure without rendering an in-page desktop fallback", async () => {
    await spacingDrawing(); const source = bridge().snapshot().document;
    const open = nativeDialogTransport.open;
    const spy = vi.spyOn(nativeDialogTransport, "open").mockRejectedValueOnce(new Error("native unavailable"));
    await command("layout.adjustArrangementSpacing");
    expect(container.querySelector('.arrangement-spacing-dialog')).toBeNull();
    expect(container.textContent).toContain("native unavailable"); expect(bridge().snapshot().document).toEqual(source);
    spy.mockRestore(); expect(nativeDialogTransport.open).toBe(open); saveCompoundLayoutSettings({ enabled: false });
  });
  it("native Page Size stays modeless and applies to its originating inactive tab with one undo entry", async () => {
    const originalLayout = bridge().snapshot().document.pages[0]!.layout;
    await command("page.setSizeCustom");
    expect(native.dialogSnapshot).toMatchObject({ type: "snapshot", documentTabId: "initial", data: { title: "Untitled" } });
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    await command("document.new"); expect(active()).toBe(1);
    const otherLayout = bridge().snapshot().document.pages[0]!.layout;
    await pageSizeMessage("ready", {});
    await pageSizeMessage("action", { action: "apply", width: 200, height: 300, unit: "mm" });
    expect(active()).toBe(1); expect(bridge().snapshot().document.pages[0]!.layout).toEqual(otherLayout);
    expect(native.dialogClose).toHaveBeenCalledExactlyOnceWith("opaque", "apply");
    await activate(0);
    expect(bridge().snapshot().document.pages[0]!.layout).toMatchObject({ presetId: "custom", sourceWidth: 200, sourceHeight: 300, sourceUnit: "mm" });
    expect(bridge().snapshot().file.dirty).toBe(true);
    await command("edit.undo"); expect(bridge().snapshot().document.pages[0]!.layout).toEqual(originalLayout);
    expect(container.querySelector('[role="status"]')?.textContent).toContain("Set Custom Page Size");
    await command("edit.undo"); expect(container.querySelector('[role="status"]')?.textContent).toContain("Nothing to undo");
  });
  it("closing the originating tab closes Page Size while a different drawing is active", async () => {
    await command("page.setSizeCustom"); await command("document.new"); await closeTab(0);
    expect(native.dialogClose).toHaveBeenCalledExactlyOnceWith("opaque", "ownerTabClose");
  });
  it("replacing a pristine tab settles its Page Size draft before a late Apply can reach the new file", async () => {
    await command("page.setSizeCustom");
    await pageSizeMessage("ready", {});
    const oldSession = native.dialogSnapshot!;
    await open("Replacement drawing");
    expect(tabs()).toHaveLength(1);
    expect(native.dialogClose).toHaveBeenCalledExactlyOnceWith("opaque", "ownerTabClose");
    const opened = bridge().snapshot();
    await pageSizeMessage("action", { action: "apply", width: 200, height: 300, unit: "mm" });
    expect(bridge().snapshot().document).toEqual(opened.document);
    expect(bridge().snapshot().file.dirty).toBe(false);
    await command("page.setSizeCustom");
    expect(native.dialogSnapshot!.documentTabId).toBe(oldSession.documentTabId);
    expect(native.dialogSnapshot!.sessionId).not.toBe(oldSession.sessionId);
    await act(async () => native.dialogListener!({ senderWindowId: "dialog-main-pageSize-1", windowLabel: "dialog-main-pageSize-1",
      message: { ...oldSession, type: "closed", data: { reason: "destroy" } } }));
    await pageSizeMessage("ready", {});
    await pageSizeMessage("action", { action: "apply", width: 100, height: 150, unit: "mm" });
    expect(bridge().snapshot().document.pages[0]!.layout.sourceWidth).toBe(100);
  });
  it("the browser fallback renders the shared Page Size form and applies the existing page logic", async () => {
    native.desktop = false;
    await command("page.setSizeCustom");
    expect(native.dialogSnapshot).toBeUndefined();
    expect(container.querySelector(".cd-page-size-form")).not.toBeNull();
    expect(container.querySelector('[role="dialog"]')?.textContent).toContain("Drawing: Untitled");
    await act(async () => Array.from(container.querySelectorAll<HTMLButtonElement>('.cd-page-size-form button')).find(b => b.textContent === "Apply")!.click());
    expect(bridge().snapshot().document.pages[0]!.layout.presetId).toBe("custom");
    expect(container.querySelector(".cd-page-size-form")).toBeNull();
  });
  it("closes a clean browser export after one download and preserves the drawing", async () => {
    native.desktop = false;
    vi.stubGlobal("URL", class extends URL { static createObjectURL = vi.fn(() => "blob:export"); static revokeObjectURL = vi.fn(); });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await command("export.open");
    expect(native.dialogSnapshot).toBeUndefined();
    const dialog = container.querySelector<HTMLElement>('[role="dialog"][aria-label="Export"]')!;
    expect(dialog).not.toBeNull();
    const select = dialog.querySelector<HTMLSelectElement>("#chemdraft-export-format")!;
    await act(async () => { select.value = "svg"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    const drawing = bridge().snapshot().document;
    const submit = [...dialog.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === "Export")!;
    await act(async () => { submit.click(); submit.click(); });
    expect(click).toHaveBeenCalledTimes(1);
    expect(container.querySelector("[data-status-message]")?.textContent).toBe("Exported SVG");
    expect(bridge().snapshot().document).toEqual(drawing);
    expect(native.savePicker).not.toHaveBeenCalled();
    expect(container.querySelector('[role="dialog"][aria-label="Export"]')).toBeNull();
  });
  it("renders the browser preview after a warning-bearing export and keeps the warning visible", async () => {
    native.desktop = false;
    vi.useFakeTimers();
    vi.stubGlobal("URL", class extends URL { static createObjectURL = vi.fn(() => "blob:export"); static revokeObjectURL = vi.fn(); });
    const download = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const pdf = vi.spyOn(workflow, "exportPhase4Pdf");
    let finishExport!: () => void;
    pdf.mockImplementationOnce(() => new Promise(resolve => {
      finishExport = () => resolve({
        format: "pdf", kind: "binary", bytes: new Uint8Array([1]), mimeType: "application/pdf", extension: "pdf",
        warnings: [{ code: "test-warning", message: "Some artwork was approximated." }]
      });
    }));
    await act(async () => { saveExportPreviewEnabled(true); await broadcastExportPreviewSettings(true); });
    await command("export.open");
    const dialog = container.querySelector<HTMLElement>('[role="dialog"][aria-label="Export"]')!;
    const preview = () => dialog.querySelector<HTMLImageElement>('img[alt="Preview of the PDF page layout"]');
    await act(async () => vi.advanceTimersByTimeAsync(250));
    expect(preview()?.src).toEqual(expect.stringMatching(/^data:image\/svg\+xml;base64,/));
    const submit = [...dialog.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === "Export")!;
    await act(async () => submit.click());
    expect(dialog.getAttribute("aria-busy")).toBe("true");
    await act(async () => finishExport());
    expect(dialog.textContent).toContain("Some artwork was approximated.");
    expect(submit.disabled).toBe(true);
    await act(async () => vi.advanceTimersByTimeAsync(250));
    expect(preview()?.src).toEqual(expect.stringMatching(/^data:image\/svg\+xml;base64,/));
    expect(download).toHaveBeenCalledTimes(1);
    expect(pdf).toHaveBeenCalledTimes(1);
  });
  async function activate(index: number) {
    await act(async () => tabs()[index]!.click());
  }
  async function closeTab(index = active()) {
    await act(async () => container.querySelectorAll<HTMLButtonElement>(".document-tab-close")[index]!.click());
  }
  async function expectPristineUntitled(title = createPhase4Document().title) {
    expect(tabs()).toHaveLength(1);
    expect(active()).toBe(0);
    expect(tabs()[0]!.textContent).toBe("Untitled");
    expect(bridge().snapshot().file).toEqual({ dirty: false });
    expect(bridge().snapshot().document.title).toBe(title);
    expect(bridge().snapshot().page.objectCount).toBe(0);
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(pendingPrompt).toBeUndefined();
    const saved = await autosave();
    expect(saved.tabs).toHaveLength(1);
    expect(saved.tabs![0]).toMatchObject({ pristine: true, blank: true, dirty: false });
    await command("edit.undo");
    expect(container.querySelector('[role="status"]')?.textContent).toContain("Nothing to undo");
  }
  async function paste(text: string) {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: { types: ["text/plain"], getData: () => text } });
    await act(async () => { window.dispatchEvent(event); });
  }
  function fileContents(name: string) { return createNativeSavePayload(createPhase4Document(name)).contents; }
  async function open(name: string, path = `/tmp/${name}.chemdraft`) {
    native.picker.mockResolvedValueOnce(path);
    native.readFile.mockResolvedValueOnce(new TextEncoder().encode(fileContents(name)));
    await command("document.open");
  }
  async function flush() {
    await act(async () => {
      if (loadAskToSaveBeforeQuit()) await native.promptQuit!(++native.quitId);
      else await native.quitFlush!("committed", ++native.quitId);
    });
    return parseDocumentSessionEnvelope(native.session)!;
  }
  async function autosave() {
    await act(async () => {
      if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(DOCUMENT_SESSION_SAVE_DEBOUNCE_MS);
      else await new Promise(resolve => setTimeout(resolve, DOCUMENT_SESSION_SAVE_DEBOUNCE_MS));
    });
    return parseDocumentSessionEnvelope(native.session)!;
  }
  async function quitButton(label: string) {
    expect(pendingPrompt?.prompt.title).toBe("Save changes before quitting?");
    await modalButton(label === "Discard" ? "Don't Save" : label);
  }
  async function modalButton(label: string) {
    expect(pendingPrompt).toBeDefined();
    const { prompt, resolve } = pendingPrompt!;
    const choice = prompt.choices.find((candidate) => candidate.label === label);
    expect(choice).toBeDefined();
    pendingPrompt = undefined;
    await act(async () => resolve(choice!.id));
  }
  async function key(shiftKey = false) {
    const event = new KeyboardEvent("keydown", { key: "Tab", ctrlKey: true, shiftKey, bubbles: true, cancelable: true });
    await act(async () => { window.dispatchEvent(event); });
    return event;
  }
  const runtime = () => vi.mocked(createPluginRuntime).mock.results[0]!.value as DesktopPluginRuntime;
  function registerProposal(patch: DocumentPatch, wait?: Promise<void>) {
    const commandId = "plugin.tabProposal.review";
    runtime().registerPlugin({
      id: "org.test.tab-proposal", name: "Tab Proposal", version: "0.0.1", apiVersion: "^0.1.6",
      entry: "dist/plugin.js", permissions: ["document.proposePatch"],
      contributes: { commands: [{ id: commandId, title: "Review Result", requiredPermissions: ["document.proposePatch"] }] }
    }, { commandHandlers: { [commandId]: async (context) => {
      if (wait) await wait;
      return context.documents.proposePatch({ reason: "Review this result", patch });
    } } });
    return commandId;
  }
  async function propose(patch: DocumentPatch) {
    const commandId = registerProposal(patch);
    await act(async () => { await runtime().invokeCommand(commandId); });
    return runtime().host.listProposedPatches("pending")[0]!;
  }
  const reviewSourceLabel = pluginPanelWindowLabel({ pluginId: ANALYSIS_WINDOW_OWNER_ID, panelId: PATCH_REVIEW_WINDOW_ID });
  async function decide(kind: "acceptPluginProposal" | "rejectPluginProposal", proposalId: string) {
    const answered = vi.mocked(respondToProposalDecision).mock.calls.length;
    // Rust stamps the review window's label before forwarding the action to main.
    await act(async () => native.events.get(ANALYSIS_WINDOW_ACTION_EVENT)!({
      kind, proposalId, requestId: "review-result", sourceLabel: reviewSourceLabel
    }));
    // An accept that changes a graph commits only after its off-thread chemistry check; the review
    // window's answer is sent once the decision has finished either way.
    await act(async () => { await vi.waitFor(() =>
      expect(vi.mocked(respondToProposalDecision).mock.calls.length).toBeGreaterThan(answered), { timeout: 4_000 }); });
  }
  const reviewItems = () => {
    const snapshots = vi.mocked(broadcastAnalysisWindowSnapshot).mock.calls
      .map(([payload]) => payload as AnalysisWindowSnapshotPayload);
    const content = snapshots.filter((payload) => payload.content.kind === "patchReview").at(-1)!.content;
    if (content.kind !== "patchReview") throw new Error("No proposal review snapshot");
    return content.proposals;
  };

  it.each(["acceptPluginProposal", "rejectPluginProposal"] as const)("requires the native review window sender for %s", async kind => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await paste("Source object");
    const before = bridge().snapshot().document;
    const proposal = await propose({ op: "updateObject", objectId: before.pages[0]!.objects[0]!.id,
      changes: { text: "Reviewed source" } });
    const action = { kind, proposalId: proposal.id, requestId: "review-result" };
    const receive = native.events.get(ANALYSIS_WINDOW_ACTION_EVENT)!;
    const otherSourceLabel = pluginPanelWindowLabel({ pluginId: "org.test.tab-proposal", panelId: PATCH_REVIEW_WINDOW_ID });
    for (const payload of [action, { ...action, sourceLabel: otherSourceLabel }]) {
      await act(async () => receive(payload));
      expect(runtime().host.listProposedPatches("pending")).toEqual([proposal]);
      expect(bridge().snapshot().document).toEqual(before);
      expect(respondToProposalDecision).not.toHaveBeenCalled();
    }
    await act(async () => window.dispatchEvent(new CustomEvent(ANALYSIS_WINDOW_ACTION_EVENT, {
      detail: { ...action, sourceLabel: reviewSourceLabel }
    })));
    expect(runtime().host.listProposedPatches("pending")).toEqual([proposal]);
    expect(bridge().snapshot().document).toEqual(before);
    expect(respondToProposalDecision).not.toHaveBeenCalled();
    await decide(kind, proposal.id);
    expect(runtime().host.listProposedPatches("pending")).toEqual([]);
    expect(drawnText()).toBe(kind === "acceptPluginProposal" ? "Reviewed source" : "Source object");
    expect(respondToProposalDecision).toHaveBeenCalledExactlyOnceWith("review-result", {
      ok: true, message: expect.any(String)
    }, reviewSourceLabel);
  });

  it("replacing a tab's document cancels its pending legacy assistant request", async () => {
    const commandId = "plugin.tabAssistant.run";
    let assistant!: NonNullable<PluginCommandContext["assistant"]>;
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    runtime().registerPlugin({
      id: "org.test.tab-assistant", name: "Tab Assistant", version: "0.0.1", apiVersion: "^0.1.21",
      entry: "dist/plugin.js", permissions: [...AssistantCapabilityPermissions],
      contributes: { commands: [{ id: commandId, title: "Ask" }] }
    }, { commandHandlers: { [commandId]: async context => { assistant = context.assistant!; await held; } } });
    let invocation!: Promise<unknown>;
    await act(async () => { invocation = runtime().invokeCommand(commandId); await vi.waitFor(() => expect(assistant).toBeDefined()); });
    await act(async () => { await assistant.beginRequest({ prompt: "caption" }); });
    await open("Replacement drawing");
    expect(tabs()).toHaveLength(1);
    const opened = bridge().snapshot().document;
    const replaced = "Assistant request canceled: the drawing it was working on was replaced.";
    await act(async () => {
      await expect(assistant.callTool({ name: "insert_text", input: { text: "Late caption" } })).rejects.toThrow(replaced);
    });
    expect(bridge().snapshot().document).toEqual(opened);
    expect(bridge().snapshot().file.dirty).toBe(false);
    release();
    await act(async () => { await invocation; });
  });

  async function mountLabelChain() {
    act(() => root!.unmount());
    container.innerHTML = "";
    vi.mocked(createPluginRuntime).mockClear();
    const chain = applyNativeChainTool(createPhase4Document("Atom label"), { x: 80, y: 300 }, { x: 700, y: 300 });
    await mount(selectDocumentObjects(chain, chain.pages[0]!.id, []));
    await command("tool.atom");
    const rect = { x: 0, y: 0, left: 0, top: 0, right: 792, bottom: 612, width: 792, height: 612, toJSON: () => ({}) } as DOMRect;
    for (const element of container.querySelectorAll<HTMLElement>(".page, .canvas-region")) {
      element.getBoundingClientRect = () => rect;
    }
  }
  const hoverMolecule = () => bridge().snapshot().document.pages[0]!.objects.find((object): object is MoleculeObject => object.type === "molecule")!;
  const labelEditor = () => container.querySelector<HTMLInputElement>('[data-atom-label-editor="true"]');
  /** Open the label editor on a chain atom with the Atom Label tool. */
  async function openChainAtomLabel(index: number) {
    const atom = hoverMolecule().atoms[index]!;
    await act(async () => {
      const event = new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, clientX: atom.x, clientY: atom.y, buttons: 1 });
      Object.defineProperties(event, { pointerId: { value: 7 }, pointerType: { value: "mouse" }, isPrimary: { value: true } });
      container.querySelector(`[data-object-id="${hoverMolecule().id}"]`)!.dispatchEvent(event);
    });
    expect(labelEditor()).not.toBeNull();
  }
  async function labelKey(key: string) {
    const target = document.activeElement ?? document.body;
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    await act(async () => { target.dispatchEvent(event); });
    if (!event.defaultPrevented && target instanceof HTMLInputElement && key.length === 1) {
      const value = target.value + key;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(target, value);
        target.dispatchEvent(new Event("input", { bubbles: true }));
        target.setSelectionRange(value.length, value.length);
      });
    }
  }

  it("keeps proposals across switches and activates their source tab for one selected, undoable insertion", async () => {
    await open("Source");
    await paste("Source history");
    const sourceBefore = bridge().snapshot().document;
    const proposal = await propose({ op: "addObject", pageId: sourceBefore.pages[0]!.id, object: {
      id: "proposal-rect", type: "graphic", graphicKind: "rect", x: 100, y: 100, width: 80, height: 50,
      rotation: 0, style: {}, data: {}
    } });
    expect(reviewItems()[0]!.documentName).toBeUndefined();
    await open("Other");
    await paste("Other first edit");
    const otherFirstEdit = bridge().snapshot().document;
    await paste("Other second edit");
    await activate(0);
    await activate(1);
    await command("edit.undo");
    const otherBefore = bridge().snapshot().document;
    expect(runtime().host.listProposedPatches("pending")).toEqual([proposal]);
    expect(reviewItems()[0]!.documentName).toBe("Source.chemdraft");
    // Even disabling the plugin must retain the document binding and pending review.
    await act(async () => runtime().unregisterPlugin(proposal.pluginId));
    await decide("acceptPluginProposal", proposal.id);
    expect(active()).toBe(0);
    expect(bridge().snapshot().document.pages[0]!.objects.some((object) => object.id === "proposal-rect")).toBe(true);
    expect(bridge().snapshot().document.selection.objectIds).toEqual(["proposal-rect"]);
    expect(container.querySelector('[role="status"]')?.textContent).toContain("applied proposal");
    expect(runtime().host.listProposedPatches("pending")).toEqual([]);
    await command("edit.undo");
    expect(bridge().snapshot().document).toEqual(sourceBefore);
    await activate(1);
    expect(bridge().snapshot().document).toEqual(otherBefore);
    await command("edit.redo");
    expect(drawnText()).toContain("Other second edit");
    await command("edit.undo");
    expect(bridge().snapshot().document).toEqual(otherBefore);
    await command("edit.undo");
    expect(bridge().snapshot().document.pages[0]!.objects).toHaveLength(0);
    expect(otherFirstEdit.pages[0]!.objects).toHaveLength(1);
  });

  it.each(["updateObject", "removeObject"] as const)("applies %s only in the source tab when object ids repeat", async (op) => {
    await paste("Source object");
    const source = bridge().snapshot().document;
    const objectId = source.pages[0]!.objects[0]!.id;
    const proposal = await propose(op === "updateObject"
      ? { op, objectId, changes: { text: "Reviewed source" } }
      : { op, objectId });
    await command("document.new");
    await paste("Other object");
    const other = bridge().snapshot().document;
    expect(other.pages[0]!.objects[0]!.id).toBe(objectId);
    await decide("acceptPluginProposal", proposal.id);
    expect(active()).toBe(0);
    expect(drawnText()).toBe(op === "updateObject" ? "Reviewed source" : "");
    await command("edit.undo");
    expect(bridge().snapshot().document).toEqual(source);
    await activate(1);
    expect(bridge().snapshot().document).toEqual(other);
    await command("edit.undo");
    expect(bridge().snapshot().document.pages[0]!.objects).toHaveLength(0);
  });

  it.each([false, true])("tab x leaves a closed document's proposal pending and refuses Accept (multiple: %s)", async (multiple) => {
    await open("Closed source");
    const proposal = await propose({ op: "updatePageLayout", pageId: bridge().snapshot().document.pages[0]!.id,
      layout: bridge().snapshot().document.pages[0]!.layout });
    if (multiple) {
      await command("document.new");
      await activate(0);
    }
    await closeTab();
    const other = bridge().snapshot().document;
    expect(tabs()).toHaveLength(1);
    expect(reviewItems()[0]!.documentName).toBe("Closed source.chemdraft (closed)");
    expect(runtime().host.listProposedPatches("pending")).toEqual([proposal]);
    await decide("acceptPluginProposal", proposal.id);
    expect(container.querySelector('[role="status"]')?.textContent).toContain("its document was closed (Closed source.chemdraft)");
    expect(respondToProposalDecision).toHaveBeenLastCalledWith("review-result", {
      ok: false, message: expect.stringContaining("its document was closed")
    }, reviewSourceLabel);
    expect(runtime().host.listProposedPatches("pending")).toEqual([proposal]);
    expect(bridge().snapshot().document).toEqual(other);
    await command("edit.undo");
    expect(container.querySelector('[role="status"]')?.textContent).toContain("Nothing to undo");
    await decide("rejectPluginProposal", proposal.id);
    expect(runtime().host.listProposedPatches("pending")).toEqual([]);
    expect(bridge().snapshot().document).toEqual(other);
  });

  it.each([
    { platform: "macos", first: "/tmp/Probe First.chemdraft", renamed: "/tmp/Probe A.chemdraft", product: "ChemDraft" },
    { platform: "windows", first: "C:\\Drawings\\Probe First.chemdraft", renamed: "C:\\Drawings\\Probe A.chemdraft", product: "ChemDraft" },
    { platform: "linux", first: "/tmp/Probe First.chemdraft", renamed: "/tmp/Probe A.chemdraft", product: `ChemDraft ${packageInfo.version}` }
  ] as const)("uses the chosen file name for first Save and Save As on $platform", async ({ platform, first, renamed, product }) => {
    act(() => root!.unmount()); container.innerHTML = ""; await mount(undefined, false, platform);
    const expectTitle = (name: string, dirty: boolean) => {
      const tab = tabs()[0]!;
      expect(tab.title).toBe(name);
      expect(Boolean(tab.querySelector('[aria-label="Unsaved changes"]'))).toBe(dirty);
      const title = `${name}${dirty ? " •" : ""} — ${product} — ${__WORKTREE_LABEL__}`;
      expect(document.title).toBe(title);
      expect(vi.mocked(nativeInvoke).mock.calls.filter(([id]) => id === "plugin:window|set_title").at(-1))
        .toEqual(["plugin:window|set_title", { value: title }]);
    };

    await paste("First edit");
    expectTitle("Untitled", true);
    native.savePicker.mockResolvedValueOnce(first);
    await command("document.save");
    expect(native.writeFile).toHaveBeenCalledWith(first, expect.any(String));
    expectTitle("Probe First.chemdraft", false);

    await paste("Second edit");
    expectTitle("Probe First.chemdraft", true);
    native.savePicker.mockResolvedValueOnce(renamed);
    await command("document.saveAs");
    expect(native.writeFile).toHaveBeenLastCalledWith(renamed, expect.any(String));
    expectTitle("Probe A.chemdraft", false);
    expect((await autosave()).tabs?.[0]).toMatchObject({
      path: renamed, displayName: "Probe A.chemdraft", dirty: false
    });
  });

  it.each([false, true])("uses the Save As title for proposal labels and the Accept refusal (multiple: %s)", async (multiple) => {
    await open("Original source");
    const proposal = await propose({ op: "updatePageLayout", pageId: bridge().snapshot().document.pages[0]!.id,
      layout: bridge().snapshot().document.pages[0]!.layout });
    expect(reviewItems()[0]!.documentName).toBeUndefined();
    if (multiple) {
      await command("document.new");
      expect(reviewItems()[0]!.documentName).toBe("Original source.chemdraft");
      await activate(0);
    }
    native.savePicker.mockResolvedValueOnce("/tmp/Renamed source.chemdraft");
    await command("document.saveAs");
    expect(tabs()[0]!.textContent).toBe("Renamed source.chemdraft");
    expect(reviewItems()[0]!.documentName).toBe(multiple ? "Renamed source.chemdraft" : undefined);
    await closeTab();
    expect(tabs()).toHaveLength(1);
    expect(reviewItems()[0]!.documentName).toBe("Renamed source.chemdraft (closed)");
    await decide("acceptPluginProposal", proposal.id);
    const message = "Could not accept the proposal: its document was closed (Renamed source.chemdraft). You can reject it.";
    expect(container.querySelector('[role="status"]')?.textContent).toContain(message);
    expect(respondToProposalDecision).toHaveBeenLastCalledWith("review-result", { ok: false, message }, reviewSourceLabel);
    expect(runtime().host.listProposedPatches("pending")).toEqual([proposal]);
  });

  it.each([false, true])("uses the Save As title when a running command proposes later (close before arrival: %s)", async (closeBeforeArrival) => {
    await open("Original delayed source");
    const source = bridge().snapshot().document;
    let finish!: () => void;
    const wait = new Promise<void>((resolve) => { finish = resolve; });
    const commandId = registerProposal({ op: "updatePageLayout", pageId: source.pages[0]!.id,
      layout: source.pages[0]!.layout }, wait);
    let invocation!: Promise<unknown>;
    await act(async () => { invocation = runtime().invokeCommand(commandId); });
    native.savePicker.mockResolvedValueOnce("/tmp/Renamed delayed source.chemdraft");
    await command("document.saveAs");
    expect(runtime().host.listProposedPatches("pending")).toEqual([]);
    if (closeBeforeArrival) await closeTab();
    await act(async () => { finish(); await invocation; });
    const proposal = runtime().host.listProposedPatches("pending")[0]!;
    if (!closeBeforeArrival) {
      expect(reviewItems()[0]!.documentName).toBeUndefined();
      await command("document.new");
      expect(reviewItems()[0]!.documentName).toBe("Renamed delayed source.chemdraft");
      await activate(0);
      await closeTab();
    }
    expect(tabs()).toHaveLength(1);
    expect(reviewItems()[0]!.documentName).toBe("Renamed delayed source.chemdraft (closed)");
    const other = bridge().snapshot().document;
    await decide("acceptPluginProposal", proposal.id);
    const message = "Could not accept the proposal: its document was closed (Renamed delayed source.chemdraft). You can reject it.";
    expect(container.querySelector('[role="status"]')?.textContent).toContain(message);
    expect(respondToProposalDecision).toHaveBeenLastCalledWith("review-result", { ok: false, message }, reviewSourceLabel);
    expect(runtime().host.listProposedPatches("pending")).toEqual([proposal]);
    expect(bridge().snapshot().document).toEqual(other);
    await decide("rejectPluginProposal", proposal.id);
    expect(runtime().proposalDocumentTab(proposal.id)).toBeUndefined();
  });

  it("rejects a pending proposal from another open tab without switching or editing either document", async () => {
    await paste("Source drawing for rejection");
    const source = bridge().snapshot().document;
    const proposal = await propose({ op: "removeObject", objectId: source.pages[0]!.objects[0]!.id });
    await command("document.new");
    const other = bridge().snapshot().document;
    await decide("rejectPluginProposal", proposal.id);
    expect(active()).toBe(1);
    expect(runtime().host.listProposedPatches("pending")).toEqual([]);
    expect(bridge().snapshot().document).toEqual(other);
    await activate(0);
    expect(bridge().snapshot().document).toEqual(source);
  });

  it("queues a delayed proposal for the command's tab while a different tab is active", async () => {
    await open("Delayed source");
    await paste("Source drawing for delayed review");
    const source = bridge().snapshot().document;
    let finish!: () => void;
    const wait = new Promise<void>((resolve) => { finish = resolve; });
    const commandId = registerProposal({ op: "removeObject", objectId: source.pages[0]!.objects[0]!.id }, wait);
    let invocation!: Promise<unknown>;
    await act(async () => { invocation = runtime().invokeCommand(commandId); });
    await command("document.new");
    await paste("Other drawing");
    const other = bridge().snapshot().document;
    await act(async () => { finish(); await invocation; });
    const proposal = runtime().host.listProposedPatches("pending")[0]!;
    expect(active()).toBe(1);
    expect(reviewItems()[0]!.documentName).toBe("Delayed source.chemdraft");
    await decide("acceptPluginProposal", proposal.id);
    expect(active()).toBe(0);
    expect(drawnText()).toBe("");
    await activate(1);
    expect(bridge().snapshot().document).toEqual(other);
  });

  it("always shows the strip; File New adds and activates an Untitled tab", async () => {
    expect(container.querySelector('[role="tablist"]')).not.toBeNull();
    expect(tabs()).toHaveLength(1);
    await command("document.new");
    expect(tabs()).toHaveLength(2);
    expect(active()).toBe(1);
    expect(tabs()[1]!.textContent).toBe("Untitled");
    expect(bridge().snapshot().page.objectCount).toBe(0);
  });

  it("keeps native Close Window / Close Tab menu routing tied to the document count", async () => {
    expect(setToolbarsMenu).toHaveBeenLastCalledWith(expect.any(Array), false, false, false);
    await command("document.new");
    expect(setToolbarsMenu).toHaveBeenLastCalledWith(expect.any(Array), false, false, true);
    await closeTab();
    expect(tabs()).toHaveLength(1);
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(pendingPrompt).toBeUndefined();
    expect(setToolbarsMenu).toHaveBeenLastCalledWith(expect.any(Array), false, false, false);
    await closeTab();
    expect(tabs()).toHaveLength(1);
    expect(setToolbarsMenu).toHaveBeenLastCalledWith(expect.any(Array), false, false, false);
  });

  it("New tab is keyboard-focusable and invokes the registered File New command exactly once", async () => {
    const invoke = vi.spyOn(runtime().host, "invokeCommand");
    const button = container.querySelector<HTMLButtonElement>('button[aria-label="New tab"]')!;
    expect(button.title).toBe("New tab");
    expect(button.tabIndex).toBe(0);
    button.focus();
    expect(document.activeElement).toBe(button);
    expect(container.querySelector(".document-tab-strip")!.lastElementChild).toBe(button);
    await act(async () => button.click());
    expect(invoke).toHaveBeenCalledExactlyOnceWith("document.new");
    expect(tabs()).toHaveLength(2);
    expect(active()).toBe(1);
    expect(tabs()[1]!.textContent).toBe("Untitled");
    expect(bridge().snapshot().file).toEqual({ dirty: false });
    expect(bridge().snapshot().page.objectCount).toBe(0);
  });

  it("Open reuses a pristine Untitled, adds after a file is open, and activates an already open file", async () => {
    await open("First");
    expect(tabs()).toHaveLength(1);
    expect(bridge().snapshot().file.path).toBe("/tmp/First.chemdraft");
    await paste("Retain this note");
    await open("Second");
    expect(tabs()).toHaveLength(2);
    expect(active()).toBe(1);
    await open("First");
    expect(tabs()).toHaveLength(2);
    expect(active()).toBe(0);
    expect(drawnText()).toContain("Retain this note");
    expect(bridge().snapshot().file.dirty).toBe(true);
  });

  function futureFileContents(name: string) {
    return JSON.stringify({ ...createPhase4Document(name), formatVersion: "1.10.0", minAppVersion: "1.10.2",
      conditionsLabel: { text: "keep future content" }, styles: { drawing: { stylePresetId: "future-preset" } } });
  }

  it.each(["picker", "os/recent", "native drop", "browser drop", "browser picker"])(
    "native compatibility: %s opens with one notice and preserves future data on save", async path => {
      const prompts: NativePromptOptions[] = [];
      const restore = setNativePromptProvider(async prompt => { prompts.push(prompt); return "ok"; });
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const contents = futureFileContents("Future drawing");
      try {
        if (path === "picker") {
          native.picker.mockResolvedValueOnce("C:\\Drawings\\future.chemdraft");
          native.readFile.mockResolvedValueOnce(new TextEncoder().encode(contents));
          await command("document.open");
        } else if (path === "os/recent") {
          const payload = { path: "C:\\Drawings\\future.chemdraft", displayName: "future.chemdraft", contents };
          await act(async () => native.events.get("chemdraft://open-document")!(payload));
          // Activating an already-open file is not another open and must not show another box.
          await act(async () => native.events.get("chemdraft://open-document")!(payload));
        } else if (path === "native drop") {
          native.readFile.mockResolvedValueOnce(new TextEncoder().encode(contents));
          await act(async () => native.events.get(DOCUMENT_FILE_DROP_EVENT)!({ paths: ["C:\\Drawings\\future.chemdraft"] }));
        } else {
          native.desktop = false;
          // Browser opening now reads bounded bytes so CDX and BOM-encoded text share a transport.
          const bytes = new TextEncoder().encode(contents);
          const file = { name: "future.chemdraft", size: bytes.byteLength, arrayBuffer: async () => bytes.buffer };
          if (path === "browser drop") {
            const event = new Event("drop", { bubbles: true, cancelable: true });
            Object.defineProperty(event, "dataTransfer", { value: { files: [file] } });
            await act(async () => container.querySelector('[aria-label="Document workspace"]')!.dispatchEvent(event));
          } else {
            const input = container.querySelector<HTMLInputElement>('input[type="file"][accept*="chemdraft"]')!;
            Object.defineProperty(input, "files", { value: [file], configurable: true });
            await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
          }
        }
        expect(bridge().snapshot().document.title).toBe("Future drawing");
        expect(prompts).toHaveLength(1);
        expect(prompts[0]).toMatchObject({ owner: "document",
          message: "This file was made with a newer ChemDraft (1.10.2). Some features may not show. Update to keep them." });
        // Exercise app history admission and the Save path, including edits made after opening.
        native.desktop = true;
        await paste("An edit");
        native.savePicker.mockResolvedValueOnce("C:\\Drawings\\saved.chemdraft");
        await command("document.saveAs");
        const saved = native.writeFile.mock.calls.at(-1)![1];
        const reopened = openNativeDocument(saved);
        expect(reopened.nativeDocumentVersions?.minAppVersion).toBe("1.10.2");
        expect(reopened.warnings.map(warning => warning.code)).toEqual(expect.arrayContaining([
          "NATIVE_UNKNOWN_FIELD_PRESERVED", "NATIVE_STYLE_PRESET_FALLBACK"
        ]));
        expect(prompts).toHaveLength(1);
      } finally { restore(); }
    });

  it("native compatibility: session restore shows once per installed file, including StrictMode", async () => {
    const prompts: NativePromptOptions[] = [];
    const restore = setNativePromptProvider(async prompt => { prompts.push(prompt); return "ok"; });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const future = buildDocumentSessionEnvelope({ contents: futureFileContents("Restored future"), payloadHash: "future", filename: "future.chemdraft" },
        { dirty: true }, "future.chemdraft", false);
      native.session = future;
      act(() => root!.unmount());
      container.innerHTML = "";
      await mount(createPhase4Document("Untitled"), true);
      expect(bridge().snapshot().document.title).toBe("Restored future");
      expect(prompts).toHaveLength(1);
      expect(prompts[0]!.message).toContain("(1.10.2)");
      const saved = await autosave();
      expect(openNativeDocument(saved.tabs![0]!.contents).nativeDocumentVersions?.minAppVersion).toBe("1.10.2");
    } finally { restore(); }
  });

  it("native compatibility: older and same-version opens and session restores remain quiet", async () => {
    const prompts: NativePromptOptions[] = [];
    const restore = setNativePromptProvider(async prompt => { prompts.push(prompt); return "ok"; });
    try {
      for (const minimum of [undefined, "1.1.1", "1.2.0"]) {
        const contents = JSON.stringify({ ...createPhase4Document(`Minimum ${minimum}`), minAppVersion: minimum });
        await act(async () => native.events.get("chemdraft://open-document")!({
          contents, displayName: `${minimum}.chemdraft`, path: `/tmp/${minimum}.chemdraft`
        }));
      }
      await autosave(); await remount();
      expect(prompts).toEqual([]);
    } finally { restore(); }
  });

  it.each([
    { name: "distant charge in a native envelope", kind: "charge", distant: true, legacy: false },
    { name: "distant charge in legacy JSON", kind: "charge", distant: true, legacy: true },
    { name: "distant radical dot", kind: "radical-dot", distant: true, legacy: false },
    { name: "in-range charge", kind: "charge", distant: false, legacy: false }
  ] as const)("preserves a $name on open and session restore", async ({ kind, distant, legacy }) => {
    const { document, nitrogen } = electronMarkDropFixture(kind === "charge" ? { kind, charge: 1 } : { kind });
    const molecule = dropMolecule(document);
    const bond = molecule.bonds.find(bond => bond.fromAtomId === nitrogen.id || bond.toAtomId === nitrogen.id)!;
    const before = distant ? applyPatches(document, [{ op: "updateObject", objectId: dropMark(document).id, changes: {
      x: 591, y: 491, atomAssociation: undefined,
      anchor: { kind: "bond", objectId: molecule.id, bondId: bond.id }
    } }]) : document;
    const source = dropMolecule(before);
    expect(source.atoms.find(atom => atom.id === nitrogen.id)).toMatchObject(kind === "charge"
      ? { formalCharge: 1, markCharge: 1 } : { formalCharge: 0, markRadicals: 1 });
    const smiles = Molecule.fromSmiles(source.structure).toIsomericSmiles();
    const payload = createNativeSavePayload(before);
    const contents = legacy ? JSON.stringify(before) : payload.contents;
    const path = "/tmp/electron-mark.chemdraft";
    const expectPreserved = () => {
      const opened = bridge().snapshot().document;
      expect(opened.pages[0].objects).toEqual(before.pages[0].objects);
      expect(Molecule.fromSmiles(dropMolecule(opened).structure).toIsomericSmiles()).toBe(smiles);
    };

    await act(async () => native.events.get("chemdraft://open-document")!({ contents, path, displayName: payload.filename }));
    expectPreserved();

    native.session = buildDocumentSessionEnvelope({ ...payload, contents }, { path, dirty: false }, payload.filename, false);
    await remount();
    expectPreserved();
  });

  describe.each(["macos", "windows"] as const)("restored native compatibility on %s", platform => {
    const toolsetIds = ["core.main", "core.art"];
    const layout = {
      version: 1, toolsetOrder: [], userToolsets: [],
      toolsetOverrides: toolsetIds.map(toolsetId => ({ toolsetId, visible: true }))
    };
    const fixture = (name: string) => readFileSync(resolve(
      "packages/chem-core/src/__fixtures__/compat", `${name}.chemdraft`), "utf8");
    const path = (name: string) => platform === "windows" ? `C:\\Drawings\\${name}.chemdraft` : `/tmp/${name}.chemdraft`;
    async function restart(strict = false) {
      act(() => root!.unmount());
      container.innerHTML = "";
      native.toolsetWindows.clear();
      await mount(createPhase4Document("Untitled"), strict, platform);
    }

    it("creates the native toolsets before either restored notice and never falls back while notices are open", async () => {
      vi.useFakeTimers();
      native.suspendUtilities = true;
      vi.spyOn(console, "warn").mockImplementation(() => {});
      native.session = buildDocumentTabsSession(["newer-1.3", "newer-format-only"].map(name =>
        buildDocumentSessionEnvelope({ contents: fixture(name), payloadHash: name, filename: `${name}.chemdraft` },
          { path: path(name), dirty: false }, `${name}.chemdraft`, false)), 0);
      const events: string[] = [];
      const prompts: NativePromptOptions[] = [];
      const restore = setNativePromptProvider(prompt => withNativeUtilitySuspension(() => {
        events.push("notice"); prompts.push(prompt);
        return new Promise<string>(resolve => { pendingPrompt = { prompt, resolve }; });
      }));
      let finishLayout!: (value: unknown) => void;
      const loadingLayout = new Promise(resolve => { finishLayout = resolve; });
      native.loadToolsetLayout.mockImplementation(() => loadingLayout);
      let finishArt!: () => void;
      const openNormally = native.openToolset.getMockImplementation()!;
      native.openToolset.mockImplementation(async id => {
        events.push(`request:${id}`);
        if (id === "core.art") await new Promise<void>(resolve => { finishArt = resolve; });
        const state = await openNormally(id);
        events.push(`created:${id}`);
        return state;
      });
      native.openToolset.mockClear();
      try {
        await restart(true);
        expect(tabs()).toHaveLength(2);
        expect(native.openToolset).not.toHaveBeenCalled();
        expect(prompts).toEqual([]);
        await act(async () => finishLayout(layout));
        for (const id of toolsetIds) expect(native.openToolset).toHaveBeenCalledWith(id, expect.anything());
        expect(prompts).toEqual([]);
        expect(native.suspensionDepth).toBe(0);
        await act(async () => finishArt());
        expect(events).toEqual(["request:core.main", "created:core.main", "request:core.art", "created:core.art", "notice"]);
        expect(prompts).toHaveLength(1);
        expect(pendingPrompt?.prompt.title).toBe("Newer ChemDraft file");
        expect(native.suspensionDepth).toBe(1);
        for (const id of toolsetIds) expect(native.toolsetWindows.has(id)).toBe(true);

        // A late catalog update must not treat temporarily hidden toolsets as native failures.
        native.openToolset.mockClear();
        const runtime = vi.mocked(createPluginRuntime).mock.results.at(-1)!.value as DesktopPluginRuntime;
        await act(async () => runtime.registerPlugin({
          id: "org.test.newer-restore", name: "Late startup plugin", version: "0.0.1", apiVersion: "^0.1.6",
          entry: "dist/plugin.js", permissions: [], contributes: { commands: [] }
        }));
        await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
        expect(native.openToolset).not.toHaveBeenCalled();
        expect(container.querySelector(".native-shell")).not.toBeNull();
        expect(container.querySelector('[role="status"]')?.textContent).not.toContain("unavailable");
        await modalButton("OK");
        expect(prompts).toHaveLength(2);
        expect(pendingPrompt?.prompt.title).toBe("Newer ChemDraft file");
        await modalButton("OK");
        expect(prompts).toHaveLength(2);
        expect(native.suspensionDepth).toBe(0);
        for (const id of toolsetIds) expect(native.toolsetWindows.get(id)).toBe(true);
        expect(container.querySelector(".native-shell")).not.toBeNull();
      } finally { restore(); }
    });

    it.each(["newer-1.3", "newer-format-only", "plain-1.2"])(
      "gives %s identical notices through File > Open and successive autosave restores", async name => {
        native.suspendUtilities = true;
        native.loadToolsetLayout.mockResolvedValue(layout);
        vi.spyOn(console, "warn").mockImplementation(() => {});
        const prompts: NativePromptOptions[] = [];
        const restore = setNativePromptProvider(prompt => withNativeUtilitySuspension(async () => {
          for (const id of toolsetIds) expect(native.toolsetWindows.has(id)).toBe(true);
          prompts.push(prompt);
          return "ok";
        }));
        try {
          await restart();
          native.picker.mockResolvedValueOnce(path(name));
          native.readFile.mockResolvedValueOnce(new TextEncoder().encode(fixture(name)));
          await command("document.open");
          const expected = [...prompts];
          expect(expected).toHaveLength(name === "plain-1.2" ? 0 : 1);
          if (expected.length) expect(expected[0]).toMatchObject({ title: "Newer ChemDraft file", owner: "document",
            message: "This file was made with a newer ChemDraft (1.3.0). Some features may not show. Update to keep them." });
          for (let relaunch = 0; relaunch < 2; relaunch++) {
            const saved = await autosave();
            if (name === "newer-format-only") {
              // File > Save intentionally omits unused version headers; the session must retain them.
              expect(openNativeDocument(saved.tabs![0]!.contents).document?.formatVersion).toBeUndefined();
              expect(saved.tabs![0]!.nativeDocumentVersions).toEqual({ formatVersion: "1.3.0" });
            }
            prompts.length = 0;
            await restart();
            expect(prompts).toEqual(expected);
            expect(container.querySelector(".native-shell")).not.toBeNull();
            for (const id of toolsetIds) expect(native.toolsetWindows.get(id)).toBe(true);
          }
        } finally { restore(); }
      });
  });

  it("Open adds a tab for an edited Untitled, including after undo and after Save", async () => {
    await paste("Never replace this drawing");
    await command("edit.undo");
    await open("After undo");
    expect(tabs()).toHaveLength(2);
    await command("document.new");
    native.savePicker.mockResolvedValueOnce("/tmp/empty.chemdraft");
    await command("document.save");
    await open("After save");
    expect(tabs()).toHaveLength(4);
  });

  it("OS open-with and native file drop use the same reuse and duplicate rules", async () => {
    const contents = fileContents("OS opened");
    await act(async () => native.events.get("chemdraft://open-document")!({ path: "C:\\Drawings\\open.chemdraft", displayName: "open.chemdraft", contents }));
    expect(tabs()).toHaveLength(1);
    await paste("Keep OS edits");
    native.readFile.mockResolvedValueOnce(new TextEncoder().encode(fileContents("Dropped")));
    await act(async () => native.events.get(DOCUMENT_FILE_DROP_EVENT)!({ paths: ["C:\\Drawings\\drop.chemdraft"] }));
    expect(tabs()).toHaveLength(2);
    await act(async () => native.events.get("chemdraft://open-document")!({ path: "C:\\Drawings\\open.chemdraft", displayName: "open.chemdraft", contents: `${contents}\n` }));
    expect(tabs()).toHaveLength(2);
    expect(active()).toBe(0);
    expect(drawnText()).toContain("Keep OS edits");
  });

  it("opens every picker selection in selection order using deferred reads", async () => {
    const paths = ["/drawings/first.chemdraft", "/drawings/second.chemdraft", "/drawings/third.chemdraft"];
    native.picker.mockResolvedValueOnce(paths);
    for (const index of paths.keys()) {
      native.readFile.mockResolvedValueOnce(new TextEncoder().encode(fileContents(index.toString())));
    }
    await command("document.open");
    expect(native.picker).toHaveBeenLastCalledWith(expect.objectContaining({ multiple: true }));
    expect(native.readFile.mock.calls.map(([path]) => path)).toEqual(paths);
    expect(tabs().map(tab => tab.textContent)).toEqual(["first.chemdraft", "second.chemdraft", "third.chemdraft"]);
    for (const [index, path] of paths.entries()) {
      await activate(index);
      expect(bridge().snapshot().file.path).toBe(path);
      expect(bridge().snapshot().document.title).toBe(index.toString());
    }
  });

  it("counts zero opens when an invalid table draft refuses all three tab snapshots", async () => {
    const source = createPhase4Document("Editing");
    const table = buildTableObject({
      columns: [{ widthPx: 100, formula: "off" }, { widthPx: 100, formula: "off" }],
      rows: Array.from({ length: 100 }, () => ["x".repeat(1000), "y".repeat(1000)])
    }, { id: "table-test", x: 80, y: 90, newId: prefix => `${prefix}-${crypto.randomUUID()}` }).object;
    source.pages[0].objects.push(table);
    await act(async () => root!.unmount());
    await mount(source);
    const box = planTableLayout(table).cells[0]!.box;
    const page = container.querySelector<HTMLElement>(".page")!;
    const target = container.querySelector("[data-table-hit-target]")!;
    const scale = (bridge().snapshot().viewport as { scale: number }).scale;
    const { left, top } = page.getBoundingClientRect();
    await act(async () => target.dispatchEvent(new MouseEvent("dblclick", {
      bubbles: true, cancelable: true, detail: 2,
      clientX: left + (box.x + box.width / 2) * scale, clientY: top + (box.y + box.height / 2) * scale
    })));
    const editor = container.querySelector<HTMLTextAreaElement>("[data-table-cell-editor] textarea")!;
    expect(editor).not.toBeNull();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(editor, "x".repeat(1001));
      editor.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const before = bridge().snapshot().document;
    const paths = ["/drawings/first.chemdraft", "/drawings/second.chemdraft", "/drawings/third.chemdraft"];
    native.picker.mockResolvedValueOnce(paths);
    for (const path of paths) native.readFile.mockResolvedValueOnce(new TextEncoder().encode(fileContents(path)));

    await command("document.open");

    expect(native.readFile.mock.calls.map(([path]) => path)).toEqual(paths);
    expect(tabs()).toHaveLength(1);
    expect(bridge().snapshot().document).toEqual(before);
    expect(editor.isConnected).toBe(true);
    const status = container.querySelector('[role="status"]')?.textContent;
    expect(status).toContain("Opened 0 of 3 files.");
    expect(status).toContain("maxTableCharacters is 200000; actual value is 200001");
  });

  it.each(["picker", "pending drain"])("keeps the middle-file failure after a three-file %s finishes", async source => {
    const payloads = [
      { path: "/drawings/first.chemdraft", displayName: "first.chemdraft", contents: fileContents("First good drawing") },
      { path: "/drawings/notes.txt", displayName: "notes.txt", contents: "not a document" },
      { path: "/drawings/third.chemdraft", displayName: "third.chemdraft", contents: fileContents("Last good drawing") }
    ];
    if (source === "picker") {
      native.picker.mockResolvedValueOnce(payloads.map(payload => payload.path));
      for (const payload of payloads) native.readFile.mockResolvedValueOnce(new TextEncoder().encode(payload.contents));
      await command("document.open");
    } else {
      native.drainOpenDocuments.mockResolvedValueOnce(payloads);
      await remount();
    }
    expect(tabs().map(tab => tab.textContent)).toEqual(["first.chemdraft", "third.chemdraft"]);
    expect(bridge().snapshot().document.title).toBe("Last good drawing");
    const status = container.querySelector('[role="status"]')?.textContent;
    expect(status).toContain("Opened 2 of 3 files. Could not open notes.txt:");
    expect(status).toContain("not JSON");
    expect(status).not.toContain("/drawings/");
    // Flush later work after the last successful open; its status must not replace the summary.
    await autosave();
    await act(async () => { await Promise.resolve(); });
    expect(container.querySelector('[role="status"]')?.textContent).toBe(status);
  });

  it("names the file in a single-file picker failure", async () => {
    native.picker.mockResolvedValueOnce("C:\\Drawings\\notes.txt");
    native.readFile.mockResolvedValueOnce(new TextEncoder().encode("not a document"));
    await command("document.open");
    expect(tabs()).toHaveLength(1);
    expect(container.querySelector('[role="status"]')?.textContent).toContain("Could not open notes.txt:");
    expect(container.querySelector('[role="status"]')?.textContent).toContain("not JSON");
  });

  it("drains live notifications overlapping the initial read without duplicate opens or lost files", async () => {
    const paths = ["/drawings/cold-A.chemdraft", "/drawings/cold-B.chemdraft", "/drawings/live-C.chemdraft"];
    const payloads = paths.map((path, index) => ({ path, displayName: path.split("/").at(-1)!, contents: fileContents(`Payload ${index}`) }));
    let finishDrain!: (value: unknown) => void;
    native.drainOpenDocuments.mockImplementationOnce(() => new Promise(resolve => { finishDrain = resolve; }));
    await remount();
    expect(native.events.has("chemdraft://open-document")).toBe(true);
    const drainCount = native.drainOpenDocuments.mock.calls.length;
    // A's notification can arrive after A was removed from the native queue by the initial drain.
    await act(async () => {
      native.events.get("chemdraft://open-document")!(null);
      native.pendingOpenDocuments.push(payloads[2]!);
      native.events.get("chemdraft://open-document")!(null);
    });
    expect(native.drainOpenDocuments).toHaveBeenCalledTimes(drainCount);
    await act(async () => finishDrain(payloads.slice(0, 2)));
    expect(tabs().map(tab => tab.textContent)).toEqual(["cold-A.chemdraft", "cold-B.chemdraft", "live-C.chemdraft"]);
    expect(vi.mocked(openNativeDocument).mock.calls.map(([contents]) => contents)).toEqual(payloads.map(payload => payload.contents));
    expect(native.pendingOpenDocuments).toEqual([]);
    await act(async () => native.events.get("chemdraft://open-document")!(null));
    expect(tabs()).toHaveLength(3);
    expect(openNativeDocument).toHaveBeenCalledTimes(3);
  });

  it("browser file drop reuses a pristine tab and preserves an edited one", async () => {
    native.desktop = false;
    async function drop(name: string) {
      const event = new Event("drop", { bubbles: true, cancelable: true });
      const bytes = new TextEncoder().encode(fileContents(name));
      Object.defineProperty(event, "dataTransfer", { value: { files: [{ name, size: bytes.length, arrayBuffer: async () => bytes.buffer }] } });
      await act(async () => container.querySelector('[aria-label="Document workspace"]')!.dispatchEvent(event));
    }
    await drop("First.chemdraft");
    expect(tabs()).toHaveLength(1);
    await drop("Second.chemdraft");
    expect(tabs()).toHaveLength(2);
    await drop("First.chemdraft");
    expect(tabs()).toHaveLength(2);
    expect(active()).toBe(0);
  });

  describe("imported page-size prompt queue", () => {
    // Real external CDXML: the second atom extends past the declared Letter page.
    const oversized = `<?xml version="1.0"?><CDXML><page id="p1" BoundingBox="0 0 612 792">
      <fragment id="f1"><n id="a1" p="75 75"/><n id="a2" p="975 75"/>
      <b id="b1" B="a1" E="a2" Order="1"/></fragment></page></CDXML>`;
    async function osOpen(path: string, contents = oversized) {
      await act(async () => native.events.get("chemdraft://open-document")!({
        path, displayName: path.split("/").at(-1)!, contents
      }));
    }
    // Match the binary-capable browser reader, including its pre-read size check.
    function browserFile(name: string, contents: string) {
      const bytes = new TextEncoder().encode(contents);
      return { name, size: bytes.length, arrayBuffer: async () => bytes.buffer };
    }
    async function browserDrop(files: Pick<File, "name" | "size" | "arrayBuffer">[]) {
      const event = new Event("drop", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "dataTransfer", { value: { files } });
      await act(async () => container.querySelector('[aria-label="Document workspace"]')!.dispatchEvent(event));
    }
    function expectPageFit(name: string) {
      expect(pendingPrompt?.prompt.title).toBe("Imported Content Exceeds Page");
      expect(pendingPrompt?.prompt.message).toMatch(new RegExp(`^${name.replaceAll(".", "\\.")} extends beyond`));
    }
    async function dismissPageFit(choice: "keep" | "resize") {
      const label = pendingPrompt!.prompt.choices.find(candidate => candidate.id === choice)!.label;
      await modalButton(label);
    }

    it("keeps one box open across tab switches and applies each queued file's own answer", async () => {
      const shown: NativePromptOptions[] = [];
      let visible = 0;
      let peakVisible = 0;
      const restore = setNativePromptProvider(prompt => {
        shown.push(prompt);
        peakVisible = Math.max(peakVisible, ++visible);
        return new Promise<string>(resolve => {
          pendingPrompt = { prompt, resolve: id => { visible--; resolve(id); } };
        });
      });
      try {
        await open("Existing");
        await osOpen("/drawings/A.cdxml");
        await osOpen("/drawings/B.cdxml");
        await osOpen("/drawings/C.cdxml");
        const stale = pendingPrompt;
        await activate(0);
        await activate(1);
        expect(pendingPrompt).toBe(stale);
        expect(shown).toHaveLength(1);
        // The abandoned native box still exists, but its answer must be ignored.
        await dismissPageFit("resize");
        expectPageFit("A.cdxml");
        expect(bridge().snapshot().document.pages[0]!.layout.presetId).toBe("letter");
        await dismissPageFit("keep");
        expectPageFit("B.cdxml");
        await dismissPageFit("resize");
        expectPageFit("C.cdxml");
        await dismissPageFit("keep");
        expect(pendingPrompt).toBeUndefined();
        expect(peakVisible).toBe(1);
        expect(visible).toBe(0);
        for (const [index, preset] of [[1, "letter"], [2, "custom"], [3, "letter"]] as const) {
          await activate(index);
          expect(bridge().snapshot().document.pages[0]!.layout.presetId).toBe(preset);
        }
      } finally { restore(); }
    });

    it("finishes the failure summary only after the last resize prompt is canceled, counting that open as successful", async () => {
      native.drainOpenDocuments.mockResolvedValueOnce([
        { path: "/drawings/first.chemdraft", displayName: "first.chemdraft", contents: fileContents("First") },
        { path: "/drawings/notes.txt", displayName: "notes.txt", contents: "not a document" },
        { path: "/drawings/last.cdxml", displayName: "last.cdxml", contents: oversized }
      ]);
      await remount();
      expectPageFit("last.cdxml");
      expect(tabs()).toHaveLength(2);
      expect(container.querySelector('[role="status"]')?.textContent).not.toContain("Opened 2 of 3 files.");
      await dismissPageFit("keep");
      expect(pendingPrompt).toBeUndefined();
      expect(container.querySelector('[role="status"]')?.textContent).toContain("Opened 2 of 3 files. Could not open notes.txt:");
      expect(container.querySelector('[role="status"]')?.textContent).not.toContain("Could not open last.cdxml");
    });

    it("cold-start drains three launch files in order with one prompt and per-document Enlarge, Cancel, Enlarge answers", async () => {
      const paths = ["/drawings/launch-A.cdxml", "/drawings/launch-B.cdxml", "/drawings/launch-C.cdxml"];
      const payloads = paths.map(path => ({ path, displayName: path.split("/").at(-1)!, contents: oversized }));
      let activePrompts = 0;
      let maximumPrompts = 0;
      const shown: NativePromptOptions[] = [];
      restorePromptProvider();
      restorePromptProvider = setNativePromptProvider(async prompt => {
        shown.push(prompt);
        maximumPrompts = Math.max(maximumPrompts, ++activePrompts);
        try {
          return await new Promise<string>(resolve => { pendingPrompt = { prompt, resolve }; });
        } finally { activePrompts--; }
      });
      // The native pending-drain invoke returns all three payloads from the cold-start queue.
      native.drainOpenDocuments.mockResolvedValueOnce(payloads);
      await remount();
      expectPageFit("launch-A.cdxml");
      expect(tabs().map(tab => tab.textContent)).toEqual(["launch-A.cdxml"]);
      expect(shown).toHaveLength(1);
      await dismissPageFit("resize");
      expectPageFit("launch-B.cdxml");
      expect(tabs().map(tab => tab.textContent)).toEqual(["launch-A.cdxml •", "launch-B.cdxml"]);
      expect(bridge().snapshot().file.path).toBe(paths[1]);
      expect(bridge().snapshot().document.pages[0]!.layout.presetId).toBe("letter");
      expect(shown).toHaveLength(2);
      await dismissPageFit("keep");
      expectPageFit("launch-C.cdxml");
      expect(bridge().snapshot().file.path).toBe(paths[2]);
      expect(bridge().snapshot().document.pages[0]!.layout.presetId).toBe("letter");
      expect(shown).toHaveLength(3);
      await dismissPageFit("resize");
      expect(pendingPrompt).toBeUndefined();
      expect(activePrompts).toBe(0);
      expect(maximumPrompts).toBe(1);
      expect(shown.map(prompt => prompt.message.split(" extends beyond")[0])).toEqual(payloads.map(payload => payload.displayName));
      expect(tabs().map(tab => tab.textContent)).toEqual(["launch-A.cdxml •", "launch-B.cdxml", "launch-C.cdxml •"]);
      for (const [index, path] of paths.entries()) {
        await activate(index);
        expect(bridge().snapshot().file.path).toBe(path);
        expect(bridge().snapshot().document.pages[0]!.layout.presetId).toBe(index === 1 ? "letter" : "custom");
        expect(bridge().snapshot().file.dirty).toBe(index !== 1);
        expect(pendingPrompt).toBeUndefined();
      }
      expect(shown).toHaveLength(3);
    });

    it("keeps a delayed batch read ahead of later files after cancelling a close", async () => {
      let finishB!: (contents: Uint8Array) => void;
      let finishC!: (contents: Uint8Array) => void;
      const delayedB = new Promise<Uint8Array>(resolve => { finishB = resolve; });
      const delayedC = new Promise<Uint8Array>(resolve => { finishC = resolve; });
      native.readFile.mockResolvedValueOnce(new TextEncoder().encode(oversized))
        .mockReturnValueOnce(delayedB)
        .mockReturnValueOnce(delayedC);
      await act(async () => native.events.get(DOCUMENT_FILE_DROP_EVENT)!({
        paths: ["/drawings/A.cdxml", "/drawings/B.cdxml", "/drawings/C.cdxml"]
      }));
      expectPageFit("A.cdxml");
      await dismissPageFit("resize");
      expect(native.readFile).toHaveBeenCalledWith("/drawings/B.cdxml");
      await closeTab();
      const closePrompt = pendingPrompt;
      expect(closePrompt?.prompt.title).toContain("Save");
      await act(async () => finishB(new TextEncoder().encode(oversized)));
      expect(pendingPrompt).toBe(closePrompt);
      expect(tabs()).toHaveLength(1);
      await modalButton("Cancel");
      // Complete C's delayed read after Cancel. If B was re-appended at the tail,
      // C will prompt first; holding B's original slot keeps the prompt order intact.
      await act(async () => finishC(new TextEncoder().encode(oversized)));
      expectPageFit("B.cdxml");
      await dismissPageFit("keep");
      expectPageFit("C.cdxml");
      await dismissPageFit("keep");
      expect(pendingPrompt).toBeUndefined();
      expect(tabs().map(tab => tab.textContent)).toEqual(["A.cdxml •", "B.cdxml", "C.cdxml"]);
    });

    it("prompts for consecutive same-basename paths and releases the queue when the second tab closes", async () => {
      await osOpen("/first/drawing.cdxml");
      expectPageFit("drawing.cdxml");
      const firstPrompt = pendingPrompt;
      await osOpen("/second/drawing.cdxml");
      await osOpen("/third/after.chemdraft", fileContents("After closing the prompt"));
      expect(pendingPrompt).toBe(firstPrompt);
      expect(tabs()).toHaveLength(1);
      await dismissPageFit("keep");
      expectPageFit("drawing.cdxml");
      expect(pendingPrompt).not.toBe(firstPrompt);
      expect(bridge().snapshot().file.path).toBe("/second/drawing.cdxml");
      const closedPrompt = pendingPrompt!;
      pendingPrompt = undefined;
      await closeTab();
      expect(bridge().snapshot().file.path).toBe("/third/after.chemdraft");
      expect(tabs()).toHaveLength(2);
      // A late native answer for the closed tab cannot resize the newly active drawing.
      const after = bridge().snapshot().document;
      await act(async () => closedPrompt.resolve("resize"));
      expect(bridge().snapshot().document).toEqual(after);
      expect(pendingPrompt).toBeUndefined();
    });

    it.each(["keep", "resize"] as const)("does not re-ask after %s when returning to the previous tab", async choice => {
      await osOpen("/drawings/A.cdxml");
      expectPageFit("A.cdxml");
      await osOpen("/drawings/B.cdxml");
      await dismissPageFit(choice);
      expectPageFit("B.cdxml");
      await dismissPageFit("keep");
      expect(pendingPrompt).toBeUndefined();
      await activate(0);
      expect(bridge().snapshot().file.path).toBe("/drawings/A.cdxml");
      expect(pendingPrompt).toBeUndefined();
      expect(bridge().snapshot().document.pages[0]!.layout.presetId).toBe(choice === "resize" ? "custom" : "letter");
    });

    it.each(["native drop", "browser drop", "startup restore", "close cancellation"])(
      "reserves A and B before C arrives during A's prompt (%s)", async source => {
        if (source === "native drop") {
          native.readFile.mockRejectedValueOnce(new Error("File read refused"))
            .mockResolvedValueOnce(new TextEncoder().encode("invalid document"))
            .mockResolvedValueOnce(new TextEncoder().encode(oversized))
            .mockResolvedValueOnce(new TextEncoder().encode(oversized));
          await act(async () => native.events.get(DOCUMENT_FILE_DROP_EVENT)!({
            paths: ["/drawings/unreadable.cdxml", "/drawings/invalid.cdxml", "/drawings/A.cdxml", "/drawings/B.cdxml"]
          }));
        } else if (source === "browser drop") {
          native.desktop = false;
          await remount();
          await browserDrop([
            { ...browserFile("unreadable.cdxml", oversized), arrayBuffer: async () => { throw new Error("File read refused"); } },
            browserFile("invalid.cdxml", "invalid document"),
            ...["A.cdxml", "B.cdxml"].map(name => browserFile(name, oversized))
          ]);
        } else {
          let finishRestore: ((value: unknown) => void) | undefined;
          if (source === "startup restore") {
            native.load.mockImplementationOnce(() => new Promise(resolve => { finishRestore = resolve; }));
            await remount();
          } else {
            await paste("Drawing retained by Cancel");
            await closeTab();
          }
          await osOpen("/drawings/A.cdxml");
          await osOpen("/drawings/B.cdxml");
          if (finishRestore) await act(async () => finishRestore!(undefined));
          else await modalButton("Cancel");
        }
        expectPageFit("A.cdxml");
        // A later request must follow every member of the earlier batch.
        if (source === "browser drop") await browserDrop([browserFile("C.cdxml", oversized)]);
        else await osOpen("/drawings/C.cdxml");
        expectPageFit("A.cdxml");
        await dismissPageFit("keep");
        expectPageFit("B.cdxml");
        await dismissPageFit("keep");
        expectPageFit("C.cdxml");
        await dismissPageFit("keep");
        expect(pendingPrompt).toBeUndefined();
        const titles = tabs().map(tab => tab.textContent);
        expect(titles.slice(-3)).toEqual(["A.cdxml", "B.cdxml", "C.cdxml"]);
      }
    );
  });

  it("recognizes Windows file identity across separator and case differences", () => {
    expect(documentTabPathKey("C:\\Drawings\\A.chemdraft", "windows"))
      .toBe(documentTabPathKey("c:/drawings/a.chemdraft", "windows"));
    expect(documentTabPathKey("/Drawings/A.chemdraft", "macos"))
      .not.toBe(documentTabPathKey("/Drawings/a.chemdraft", "macos"));
  });

  it("warnings follow the active tab and survive session restore", async () => {
    native.picker.mockResolvedValueOnce("/tmp/metals.cdxml");
    native.readFile.mockResolvedValueOnce(new TextEncoder().encode(
      readFileSync("packages/fixtures/cdxml/ten-metals.cdxml", "utf8")));
    await command("document.open");
    const warningButton = () => container.querySelector('[data-open-warnings-button]');
    expect(warningButton()?.textContent).toContain("11 warnings");
    await open("Clean");
    expect(warningButton()).toBeNull();
    await activate(0);
    expect(warningButton()?.textContent).toContain("11 warnings");
    const saved = await autosave();
    expect(saved.tabs![0]!.openWarnings?.warnings).toHaveLength(11);
    await remount();
    expect(warningButton()?.textContent).toContain("11 warnings");
    await activate(1);
    expect(warningButton()).toBeNull();
  });

  it("preserves each tab's selection, undo/redo, dirty state, viewport and scroll", async () => {
    await paste("First note for history");
    const firstSelection = bridge().snapshot().selection;
    await command("view.zoomIn");
    const firstViewport = bridge().snapshot().viewport;
    const canvas = container.querySelector<HTMLElement>('[aria-label="Document workspace"]')!;
    canvas.scrollLeft = 123;
    canvas.scrollTop = 234;
    await command("document.new");
    expect(bridge().snapshot().file.dirty).toBe(false);
    await paste("Second note for history");
    await activate(0);
    expect(active()).toBe(0);
    expect(bridge().snapshot().selection).toEqual(firstSelection);
    expect(bridge().snapshot().viewport).toEqual(firstViewport);
    expect(canvas.scrollLeft).toBe(123);
    expect(canvas.scrollTop).toBe(234);
    expect(tabs()[0]!.querySelector('[aria-label="Unsaved changes"]')).not.toBeNull();
    await command("edit.undo");
    expect(container.querySelectorAll(".text-object")).toHaveLength(0);
    await activate(1);
    expect(drawnText()).toContain("Second note for history");
    await activate(0);
    await command("edit.redo");
    expect(drawnText()).toContain("First note for history");
  });

  describe("overflowing document tab strip", () => {
    function translationX(element: HTMLElement) {
      return Number.parseFloat(element.style.transform.replace("translateX(", "")) || 0;
    }

    async function openOverflowingTabs(clientWidthAfterClose = 230) {
      const strip = container.querySelector<HTMLDivElement>(".document-tab-list")!;
      const track = strip.querySelector<HTMLDivElement>(".document-tab-track")!;
      const scrollbar = strip.querySelector<HTMLDivElement>(".document-tab-scrollbar")!;
      const thumb = scrollbar.querySelector<HTMLDivElement>(".document-tab-scrollbar-thumb")!;
      const tabWidth = 150;
      const gap = 2;
      const stripLeft = 24;
      track.style.columnGap = `${gap}px`;
      const stripWidth = vi.spyOn(strip, "clientWidth", "get").mockImplementation(() =>
        track.childElementCount === 4 ? 230 : clientWidthAfterClose);
      const trackWidth = vi.spyOn(track, "scrollWidth", "get").mockImplementation(() =>
        Math.max(0, track.childElementCount * (tabWidth + gap) - gap));
      vi.spyOn(strip, "getBoundingClientRect").mockImplementation(() => new DOMRect(stripLeft, 0, strip.clientWidth, 24));
      vi.spyOn(thumb, "getBoundingClientRect").mockImplementation(() =>
        new DOMRect(stripLeft + translationX(thumb), 24, Number.parseFloat(thumb.style.width), 8));
      const bounds = HTMLDivElement.prototype.getBoundingClientRect;
      vi.spyOn(HTMLDivElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLDivElement) {
        if (this.parentElement !== track) return bounds.call(this);
        const index = Array.from(track.children).indexOf(this);
        return new DOMRect(stripLeft + index * (tabWidth + gap) + translationX(track), 0, tabWidth, 24);
      });
      for (const name of ["First drawing", "Second drawing", "Third drawing", "Fourth drawing"]) await open(name);
      expect(tabs()).toHaveLength(4);
      expect(active()).toBe(3);
      for (const tab of track.children) vi.spyOn(tab as HTMLElement, "offsetWidth", "get").mockReturnValue(tabWidth);
      return { strip, track, scrollbar, thumb, stripWidth, trackWidth };
    }

    function wheel(target: Element, deltaX: number, deltaY: number, deltaMode = 0) {
      const event = new WheelEvent("wheel", { deltaX, deltaY, deltaMode, bubbles: true, cancelable: true });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    }

    function pointer(target: Element, type: string, clientX: number, options: PointerEventInit = {}) {
      const event = new PointerEvent(type, { clientX, pointerId: 7, pointerType: "mouse", button: 0,
        bubbles: true, cancelable: true, ...options });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    }

    it("shows an unfocusable scrollbar on overflow and follows the tab track offset", async () => {
      const bar = container.querySelector<HTMLDivElement>(".document-tab-scrollbar")!;
      expect(bar.style.visibility).toBe("hidden");
      expect(bar.getAttribute("aria-hidden")).toBe("true");
      expect(bar.tabIndex).toBe(-1);

      const { scrollbar, thumb, track } = await openOverflowingTabs();
      const thumbWidth = 230 * (230 / 606);
      expect(scrollbar.style.visibility).toBe("visible");
      expect(Number.parseFloat(thumb.style.width)).toBeCloseTo(thumbWidth);
      expect(translationX(thumb)).toBeCloseTo(230 - thumbWidth);

      expect(wheel(scrollbar, 0, -188)).toBe(true);
      expect(track.style.transform).toBe("translateX(-188px)");
      expect(translationX(thumb)).toBeCloseTo((230 - thumbWidth) / 2);
    });

    it("captures primary thumb drags, maps movement proportionally, and clamps at both edges", async () => {
      const { scrollbar, thumb, track } = await openOverflowingTabs();
      const thumbTravel = 230 - 230 * (230 / 606);
      expect(wheel(track, -376, 0)).toBe(true);
      const capture = scrollbar.setPointerCapture = vi.fn();

      expect(pointer(thumb, "pointerdown", 44, { button: 2 })).toBe(false);
      expect(capture).not.toHaveBeenCalled();
      expect(pointer(thumb, "pointerdown", 44)).toBe(true);
      expect(capture).toHaveBeenCalledExactlyOnceWith(7);
      pointer(scrollbar, "pointermove", 104, { pointerId: 8 });
      expect(translationX(track)).toBe(0);
      pointer(scrollbar, "pointermove", 104);
      expect(translationX(track)).toBeCloseTo(-60 / thumbTravel * 376);
      expect(translationX(thumb)).toBeCloseTo(60);
      pointer(scrollbar, "pointermove", 500);
      expect(translationX(track)).toBe(-376);
      pointer(scrollbar, "pointermove", 12);
      expect(translationX(track)).toBe(0);
      pointer(scrollbar, "pointerup", 12);
      pointer(scrollbar, "pointermove", 500);
      expect(translationX(track)).toBe(0);

      pointer(thumb, "pointerdown", 44);
      expect(capture).toHaveBeenCalledTimes(2);
      pointer(scrollbar, "pointercancel", 44);
      pointer(scrollbar, "pointermove", 500);
      expect(translationX(track)).toBe(0);
    });

    it("pages one viewport toward a scrollbar track click", async () => {
      const { strip, scrollbar, track } = await openOverflowingTabs();
      expect(wheel(track, -376, 0)).toBe(true);
      const bounds = strip.getBoundingClientRect();
      pointer(scrollbar, "pointerdown", bounds.right - 1);
      expect(track.style.transform).toBe("translateX(-230px)");
      pointer(scrollbar, "pointerdown", bounds.left + 1);
      expect(track.style.transform).toBe("translateX(0px)");
    });

    function touch(target: Element, type: string, clientX: number, clientY = 12, options: PointerEventInit = {}) {
      return pointer(target, type, clientX, { pointerType: "touch", pointerId: 21, isPrimary: true, clientY, ...options });
    }

    function lostCapture(target: Element, pointerId: number, pointerType: string) {
      target.dispatchEvent(new PointerEvent("lostpointercapture", { pointerId, pointerType, bubbles: true }));
    }

    it("drags the thumb and pages the scrollbar with a finger or a pen exactly as with the mouse", async () => {
      const { strip, scrollbar, thumb, track } = await openOverflowingTabs();
      const thumbTravel = 230 - 230 * (230 / 606);
      const capture = scrollbar.setPointerCapture = vi.fn();
      for (const [pointerType, pointerId, end] of [["touch", 11, "pointerup"], ["pen", 12, "pointercancel"]] as const) {
        wheel(track, -1000, 0);
        expect(translationX(track)).toBe(0);
        const options = { pointerType, pointerId, isPrimary: true };
        expect(pointer(thumb, "pointerdown", 44, options)).toBe(true);
        expect(capture).toHaveBeenLastCalledWith(pointerId);
        // Moving the implicit touch or pen capture from the thumb to the scrollbar does not end the drag.
        lostCapture(thumb, pointerId, pointerType);
        pointer(scrollbar, "pointermove", 104, options);
        expect(translationX(track)).toBeCloseTo(-60 / thumbTravel * 376);
        expect(translationX(thumb)).toBeCloseTo(60);
        pointer(scrollbar, "pointermove", 500, options);
        expect(translationX(track)).toBe(-376);
        pointer(scrollbar, "pointermove", 12, options);
        expect(translationX(track)).toBe(0);
        pointer(scrollbar, end, 12, options);
        pointer(scrollbar, "pointermove", 500, options);
        expect(translationX(track)).toBe(0);
      }
      expect(capture).toHaveBeenCalledTimes(2);

      // The scrollbar's own capture ending does end a touch drag.
      expect(pointer(thumb, "pointerdown", 44, { pointerType: "touch", pointerId: 13, isPrimary: true })).toBe(true);
      lostCapture(scrollbar, 13, "touch");
      pointer(scrollbar, "pointermove", 500, { pointerType: "touch", pointerId: 13 });
      expect(translationX(track)).toBe(0);

      // A tap or pen press on the scrollbar track pages one viewport toward it.
      const bounds = strip.getBoundingClientRect();
      expect(pointer(scrollbar, "pointerdown", bounds.right - 1, { pointerType: "touch", pointerId: 14, isPrimary: true })).toBe(true);
      expect(track.style.transform).toBe("translateX(-230px)");
      pointer(scrollbar, "pointerdown", bounds.left + 1, { pointerType: "pen", pointerId: 15, isPrimary: true });
      expect(track.style.transform).toBe("translateX(0px)");
    });

    it("pans the tabs with a touch or pen drag past the slop and never activates the tab under it", async () => {
      const { track, thumb } = await openOverflowingTabs();
      const thumbTravel = 230 - 230 * (230 / 606);
      const capture = track.setPointerCapture = vi.fn();
      const third = tabs()[2]!;
      touch(third, "pointerdown", 60);
      touch(third, "pointermove", 60 + TOUCH_PAN_SLOP + 1, 14);
      expect(capture).toHaveBeenCalledExactlyOnceWith(21);
      expect(translationX(track)).toBe(-376 + TOUCH_PAN_SLOP + 1);
      // Taking the capture from the tab under the finger does not end the pan.
      lostCapture(third, 21, "touch");
      touch(track, "pointermove", 160);
      expect(translationX(track)).toBe(-276);
      touch(track, "pointermove", 1000);
      expect(translationX(track)).toBe(0);
      touch(track, "pointermove", 110);
      expect(translationX(track)).toBe(-326);
      expect(translationX(thumb)).toBeCloseTo(326 / 376 * thumbTravel);
      touch(track, "pointerup", 110);
      await act(async () => third.click());
      expect(active()).toBe(3);
      expect(bridge().snapshot().document.title).toBe("Fourth drawing");
      expect(translationX(track)).toBe(-326);
      touch(track, "pointermove", 160);
      expect(translationX(track)).toBe(-326);

      const pen = { pointerType: "pen", pointerId: 22, isPrimary: true, clientY: 12 };
      pointer(third, "pointerdown", 60, pen);
      pointer(third, "pointermove", 80, pen);
      expect(translationX(track)).toBe(-306);
      pointer(track, "pointerup", 80, pen);
      await act(async () => third.click());
      expect(active()).toBe(3);
    });

    it("lets a touch tap activate a tab or close it from its ×, and scopes a pan's suppression to its own click", async () => {
      const { track } = await openOverflowingTabs();
      track.setPointerCapture = vi.fn();
      // A pan whose release brings no click; the next tap's press starts a new gesture.
      touch(tabs()[3]!, "pointerdown", 150);
      touch(tabs()[3]!, "pointermove", 200);
      expect(translationX(track)).toBe(-326);
      touch(track, "pointerup", 200);

      const third = tabs()[2]!;
      touch(third, "pointerdown", 80, 12);
      touch(third, "pointermove", 80 + TOUCH_PAN_SLOP, 15);
      expect(translationX(track)).toBe(-326);
      touch(third, "pointerup", 80 + TOUCH_PAN_SLOP, 15);
      await act(async () => third.click());
      expect(active()).toBe(2);
      expect(bridge().snapshot().document.title).toBe("Third drawing");

      // After a pan's click window, a click that no press preceded (keyboard or automation) still activates.
      vi.useFakeTimers();
      touch(tabs()[2]!, "pointerdown", 100);
      touch(tabs()[2]!, "pointermove", 60);
      expect(translationX(track)).toBe(-344);
      touch(track, "pointerup", 60);
      await act(async () => vi.advanceTimersByTimeAsync(PAN_CLICK_WINDOW_MS));
      await act(async () => tabs()[3]!.click());
      expect(active()).toBe(3);
      vi.useRealTimers();

      const close = container.querySelectorAll<HTMLButtonElement>(".document-tab-close")[3]!;
      touch(close, "pointerdown", 200);
      touch(close, "pointerup", 200);
      await act(async () => close.click());
      expect(tabs()).toHaveLength(3);
      expect(tabs().map(tab => tab.textContent)).not.toContain("Fourth drawing");
    });

    // A pan with no trailing click, as Chromium sends after a moved touch: down on a tab, past the slop, up on the track.
    function panWithoutClick(track: HTMLElement, from: Element, pointerId: number) {
      touch(from, "pointerdown", 150, 12, { pointerId });
      touch(from, "pointermove", 150 - TOUCH_PAN_SLOP - 20, 12, { pointerId });
      touch(track, "pointerup", 150 - TOUCH_PAN_SLOP - 20, 12, { pointerId });
    }

    it("activates a different tab tapped 0, 50 or 150 ms after a pan, and swallows only the pan's own release click", async () => {
      const { track } = await openOverflowingTabs();
      track.setPointerCapture = vi.fn();
      vi.useFakeTimers();
      let pointerId = 30;
      for (const [delay, target] of [[0, 0], [50, 1], [150, 2]] as const) {
        panWithoutClick(track, tabs()[active()]!, ++pointerId);
        if (delay > 0) await act(async () => vi.advanceTimersByTimeAsync(delay));
        const tap = { pointerId: ++pointerId };
        touch(tabs()[target]!, "pointerdown", 100, 12, tap);
        touch(tabs()[target]!, "pointerup", 100, 12, tap);
        await act(async () => tabs()[target]!.click());
        expect(active()).toBe(target);
      }

      // The pan's own release click, on the panned tab right after its pointerup with no press between, is swallowed.
      panWithoutClick(track, tabs()[0]!, ++pointerId);
      await act(async () => tabs()[0]!.click());
      expect(active()).toBe(2);
      // An immediate tap on that same tab is a new press, so its click activates.
      const tap = { pointerId: ++pointerId };
      touch(tabs()[0]!, "pointerdown", 100, 12, tap);
      touch(tabs()[0]!, "pointerup", 100, 12, tap);
      await act(async () => tabs()[0]!.click());
      expect(active()).toBe(0);
      vi.useRealTimers();
    });

    it("lets a press or a key press anywhere end a pan's release-click window", async () => {
      const { track } = await openOverflowingTabs();
      track.setPointerCapture = vi.fn();
      // A press outside the tab track, here on the page body, still ends the window.
      panWithoutClick(track, tabs()[3]!, 40);
      pointer(document.body, "pointerdown", 4, { pointerType: "mouse", pointerId: 1 });
      pointer(document.body, "pointerup", 4, { pointerType: "mouse", pointerId: 1 });
      await act(async () => tabs()[1]!.click());
      expect(active()).toBe(1);
      // So does a key press outside the track.
      panWithoutClick(track, tabs()[1]!, 41);
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift", bubbles: true, cancelable: true }));
      await act(async () => tabs()[2]!.click());
      expect(active()).toBe(2);
    });

    it("consumes a panning finger's touch moves so the browser starts no scroll or fling of its own", async () => {
      const { track } = await openOverflowingTabs();
      track.setPointerCapture = vi.fn();
      const touchMove = (target: Element) => {
        const event = new Event("touchmove", { bubbles: true, cancelable: true });
        target.dispatchEvent(event);
        return event.defaultPrevented;
      };
      const third = tabs()[2]!;
      touch(third, "pointerdown", 60);
      touch(third, "pointermove", 60 + TOUCH_PAN_SLOP - 1);
      // Still a tap: the browser keeps the touch.
      expect(touchMove(third)).toBe(false);
      touch(third, "pointermove", 60 + TOUCH_PAN_SLOP + 1);
      expect(touchMove(third)).toBe(true);
      touch(track, "pointermove", 160);
      expect(touchMove(track)).toBe(true);
      touch(track, "pointerup", 160);
      expect(touchMove(track)).toBe(false);

      // A vertical-dominant move is left to the browser.
      touch(third, "pointerdown", 60, 4, { pointerId: 22 });
      touch(third, "pointermove", 62, 4 + TOUCH_PAN_SLOP + 1, { pointerId: 22 });
      expect(touchMove(third)).toBe(false);
      touch(third, "pointerup", 62, 4 + TOUCH_PAN_SLOP + 1, { pointerId: 22 });
    });

    it("never default-prevents touch moves of an abandoned vertical gesture or outside the strip", async () => {
      const { track } = await openOverflowingTabs();
      track.setPointerCapture = vi.fn();
      const touchMove = (target: Element) => {
        const event = new Event("touchmove", { bubbles: true, cancelable: true });
        target.dispatchEvent(event);
        return event.defaultPrevented;
      };
      const third = tabs()[2]!;
      touch(third, "pointerdown", 60, 4, { pointerId: 23 });
      touch(third, "pointermove", 66, 44, { pointerId: 23 });
      // Vertical page scroll and pinch-zoom keep working during and after the abandoned gesture.
      expect(touchMove(third)).toBe(false);
      expect(touchMove(track)).toBe(false);
      expect(touchMove(document.body)).toBe(false);
      // Turning sideways afterwards does not make it a pan.
      touch(third, "pointermove", 160, 44, { pointerId: 23 });
      expect(touchMove(third)).toBe(false);
      expect(touchMove(track)).toBe(false);
      touch(third, "pointerup", 160, 44, { pointerId: 23 });
      expect(touchMove(third)).toBe(false);
      expect(touchMove(track)).toBe(false);
      expect(touchMove(document.body)).toBe(false);
    });

    it("does not pan on a vertical-dominant touch move", async () => {
      const { track } = await openOverflowingTabs();
      const capture = track.setPointerCapture = vi.fn();
      const third = tabs()[2]!;
      touch(third, "pointerdown", 60, 4);
      touch(third, "pointermove", 63, 4 + TOUCH_PAN_SLOP + 1);
      // Turning sideways afterwards does not make it a pan.
      touch(third, "pointermove", 160, 14);
      expect(translationX(track)).toBe(-376);
      touch(third, "pointerup", 160, 14);
      // Diagonal, more vertical than horizontal, both past the slop.
      touch(third, "pointerdown", 60, 0);
      touch(third, "pointermove", 60 + TOUCH_PAN_SLOP + 2, TOUCH_PAN_SLOP + 2);
      touch(third, "pointermove", 160, TOUCH_PAN_SLOP + 2);
      expect(translationX(track)).toBe(-376);
      touch(third, "pointerup", 160, TOUCH_PAN_SLOP + 2);
      expect(capture).not.toHaveBeenCalled();

      // The next horizontal swipe pans.
      touch(third, "pointerdown", 60, 4);
      touch(third, "pointermove", 160, 6);
      expect(translationX(track)).toBe(-276);
    });

    it("treats a touch move of slop−1 as a tap and slop+1 as a pan", async () => {
      const { track } = await openOverflowingTabs();
      track.setPointerCapture = vi.fn();
      const third = tabs()[2]!;
      touch(third, "pointerdown", 60);
      touch(third, "pointermove", 60 + TOUCH_PAN_SLOP - 1);
      expect(translationX(track)).toBe(-376);
      touch(third, "pointerup", 60 + TOUCH_PAN_SLOP - 1);
      await act(async () => third.click());
      expect(active()).toBe(2);
      expect(translationX(track)).toBe(-304);

      const fourth = tabs()[3]!;
      touch(fourth, "pointerdown", 200);
      touch(fourth, "pointermove", 200 + TOUCH_PAN_SLOP + 1);
      expect(translationX(track)).toBe(-304 + TOUCH_PAN_SLOP + 1);
      touch(fourth, "pointerup", 200 + TOUCH_PAN_SLOP + 1);
      await act(async () => fourth.click());
      expect(active()).toBe(2);
      expect(translationX(track)).toBe(-304 + TOUCH_PAN_SLOP + 1);
    });

    it("does not pan when the mouse presses and moves on a tab", async () => {
      const { track } = await openOverflowingTabs();
      const capture = track.setPointerCapture = vi.fn();
      const third = tabs()[2]!;
      pointer(third, "pointerdown", 60, { clientY: 12, isPrimary: true });
      pointer(third, "pointermove", 160, { clientY: 12, isPrimary: true });
      expect(translationX(track)).toBe(-376);
      pointer(third, "pointerup", 160, { clientY: 12, isPrimary: true });
      expect(capture).not.toHaveBeenCalled();
      await act(async () => third.click());
      expect(active()).toBe(2);
    });

    it("moves by horizontal and vertical wheel deltas, as a trackpad sends them, by the same amounts as before", async () => {
      const { track } = await openOverflowingTabs();
      expect(wheel(track, -100, 0)).toBe(true);
      expect(translationX(track)).toBe(-276);
      expect(wheel(track, 0, -50)).toBe(true);
      expect(translationX(track)).toBe(-226);
      expect(wheel(tabs()[2]!, 12.5, 40)).toBe(true);
      expect(translationX(track)).toBe(-238.5);
      expect(wheel(track, 0, 1, WheelEvent.DOM_DELTA_LINE)).toBe(true);
      expect(translationX(track)).toBeLessThan(-238.5);
    });

    it("keeps new, activated and cycled tabs in view and clamps after a close widens the strip", async () => {
      const { track } = await openOverflowingTabs(250);
      expect(track.style.transform).toBe("translateX(-376px)");
      const movement = vi.spyOn(track.style, "transform", "set");
      await closeTab();
      expect(movement.mock.calls.map(([value]) => value)).toEqual(["translateX(-224px)", "translateX(-204px)"]);
      expect(track.style.transform).toBe("translateX(-204px)");
      expect(active()).toBe(2);

      await key();
      expect(active()).toBe(0);
      expect(track.style.transform).toBe("translateX(0px)");
      await key(true);
      expect(active()).toBe(2);
      expect(track.style.transform).toBe("translateX(-204px)");
      await activate(1);
      expect(bridge().snapshot().document.title).toBe("Second drawing");
      expect(track.style.transform).toBe("translateX(-152px)");
      await command("document.new");
      expect(active()).toBe(3);
      expect(track.style.transform).toBe("translateX(-376px)");
    });

    it("uses horizontal wheel input first, accepts vertical input, and releases the wheel at either edge", async () => {
      const { track } = await openOverflowingTabs();
      expect(wheel(track, 1, 0)).toBe(false);
      expect(wheel(track, -23.5, 80)).toBe(true);
      expect(track.style.transform).toBe("translateX(-352.5px)");
      expect(wheel(track, 0, -1000)).toBe(true);
      expect(track.style.transform).toBe("translateX(0px)");
      expect(wheel(track, 0, -1)).toBe(false);
      expect(wheel(track, 0, 1, WheelEvent.DOM_DELTA_PAGE)).toBe(true);
      expect(track.style.transform).toBe("translateX(-230px)");
      await act(async () => tabs()[0]!.focus());
      expect(track.style.transform).toBe("translateX(0px)");
      expect(active()).toBe(3);
    });

    it("clamps the offset when the viewport or tab track changes width", async () => {
      const resize = new Map<Element, () => void>();
      vi.stubGlobal("ResizeObserver", class {
        constructor(private readonly onResize: () => void) {}
        observe(element: Element) { resize.set(element, this.onResize); }
        unobserve(element: Element) { resize.delete(element); }
        disconnect() {}
      });
      await remount();
      const { strip, track, scrollbar, thumb, stripWidth, trackWidth } = await openOverflowingTabs();
      expect(track.style.transform).toBe("translateX(-376px)");

      stripWidth.mockReturnValue(80);
      resize.get(strip)!();
      expect(thumb.style.width).toBe("24px");

      stripWidth.mockReturnValue(320);
      resize.get(strip)!();
      expect(track.style.transform).toBe("translateX(-286px)");

      trackWidth.mockReturnValue(300);
      resize.get(track)!();
      expect(track.style.transform).toBe("translateX(0px)");
      expect(scrollbar.style.visibility).toBe("hidden");
      expect(wheel(track, 10, 0)).toBe(false);
    });

    describe("resizing the strip", () => {
      async function openWithResize() {
        const resize = new Map<Element, () => void>();
        vi.stubGlobal("ResizeObserver", class {
          constructor(private readonly onResize: () => void) {}
          observe(element: Element) { resize.set(element, this.onResize); }
          unobserve(element: Element) { resize.delete(element); }
          disconnect() {}
        });
        await remount();
        const opened = await openOverflowingTabs();
        expect(opened.track.style.transform).toBe("translateX(-376px)");
        return { ...opened, resize };
      }

      function expectActiveTabInView(strip: HTMLElement) {
        const tab = strip.querySelector('[data-active="true"]')!.getBoundingClientRect();
        const bounds = strip.getBoundingClientRect();
        expect(tab.left).toBeGreaterThanOrEqual(bounds.left);
        expect(tab.right).toBeLessThanOrEqual(bounds.right);
      }

      it("keeps a fully visible active tab in view when the strip narrows", async () => {
        const { strip, track, stripWidth, resize } = await openWithResize();
        stripWidth.mockReturnValue(200);
        resize.get(strip)!();
        expect(track.style.transform).toBe("translateX(-406px)");
        expectActiveTabInView(strip);
      });

      it("only clamps when the user had scrolled the active tab out of view before narrowing", async () => {
        const { strip, track, stripWidth, resize } = await openWithResize();
        expect(wheel(track, -300, 0)).toBe(true);
        expect(track.style.transform).toBe("translateX(-76px)");
        stripWidth.mockReturnValue(200);
        resize.get(strip)!();
        expect(track.style.transform).toBe("translateX(-76px)");
      });

      it("clamps to the new maximum with no gap when the strip widens", async () => {
        const { strip, track, stripWidth, resize } = await openWithResize();
        stripWidth.mockReturnValue(320);
        resize.get(strip)!();
        expect(track.style.transform).toBe("translateX(-286px)");
        expect(286 + 320).toBe(606);
        expectActiveTabInView(strip);
      });
    });

    describe("a tab that grows after it was revealed", () => {
      const gap = 2;
      const stripLeft = 24;
      const stripWidth = 230;
      const closeWidth = 30;

      // Tabs have a width of their own, so one can grow after the strip has already revealed it. The width comes
      // from the title unless a test overrides it, and only the tests fire the resize callbacks.
      async function mountWithVariableWidths() {
        const resize = new Map<Element, () => void>();
        vi.stubGlobal("ResizeObserver", class {
          constructor(private readonly onResize: () => void) {}
          observe(element: Element) { resize.set(element, this.onResize); }
          unobserve(element: Element) { resize.delete(element); }
          disconnect() {}
        });
        await remount();
        const strip = container.querySelector<HTMLDivElement>(".document-tab-list")!;
        const track = strip.querySelector<HTMLDivElement>(".document-tab-track")!;
        const widths = new Map<Element, number>();
        const widthOf = (tab: Element) => {
          const title = tab.querySelector('[role="tab"] span')?.textContent ?? "";
          return widths.get(tab) ?? (title === "Untitled" ? 90 : title.startsWith("Quarterly") ? 220 : 150);
        };
        const trackWidth = () => {
          const tabs = Array.from(track.children);
          return Math.max(0, tabs.reduce((sum, tab) => sum + widthOf(tab), 0) + Math.max(0, tabs.length - 1) * gap);
        };
        track.style.columnGap = `${gap}px`;
        vi.spyOn(strip, "clientWidth", "get").mockReturnValue(stripWidth);
        vi.spyOn(strip, "getBoundingClientRect").mockImplementation(() => new DOMRect(stripLeft, 0, stripWidth, 24));
        vi.spyOn(track, "scrollWidth", "get").mockImplementation(trackWidth);
        vi.spyOn(track, "getBoundingClientRect").mockImplementation(() =>
          new DOMRect(stripLeft + translationX(track), 0, trackWidth(), 24));
        const bounds = HTMLDivElement.prototype.getBoundingClientRect;
        vi.spyOn(HTMLDivElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLDivElement) {
          if (this.parentElement !== track) return bounds.call(this);
          let left = 0;
          for (const tab of Array.from(track.children)) {
            if (tab === this) break;
            left += widthOf(tab) + gap;
          }
          return new DOMRect(stripLeft + left + translationX(track), 0, widthOf(this), 24);
        });
        for (const name of ["First drawing", "Second drawing", "Third drawing", "Fourth drawing"]) await open(name);
        expect(tabs()).toHaveLength(4);
        expect(active()).toBe(3);
        // Four tabs of 150 px and three gaps make a 606 px track in a 230 px strip: the last tab is revealed.
        expect(track.style.transform).toBe("translateX(-376px)");
        return { strip, track, widths, resize, lastTab: () => track.lastElementChild as HTMLElement };
      }

      // The tab and its close button, at the tab's right end, both sit inside the strip.
      function expectTabAndCloseInStrip(tab: HTMLElement) {
        const box = tab.getBoundingClientRect();
        expect(box.left).toBeGreaterThanOrEqual(stripLeft);
        expect(box.right).toBeLessThanOrEqual(stripLeft + stripWidth);
        expect(box.right - closeWidth).toBeGreaterThanOrEqual(stripLeft);
      }

      it("keeps the active last tab fully visible when its width grows after the reveal", async () => {
        const { track, widths, resize, lastTab } = await mountWithVariableWidths();
        expectTabAndCloseInStrip(lastTab());

        // Only the tab's own width changes: the strip keeps its size, so just the track's observer fires.
        widths.set(lastTab(), 200);
        resize.get(track)!();

        expect(track.style.transform).toBe("translateX(-426px)");
        expect(426 + stripWidth).toBe(3 * 150 + 200 + 3 * gap);
        expectTabAndCloseInStrip(lastTab());
      });

      it("reveals a file opening into a blank last tab at its final width", async () => {
        const { track, lastTab } = await mountWithVariableWidths();
        await command("document.new");
        expect(tabs()).toHaveLength(5);
        expect(active()).toBe(4);
        expect(tabs()[4]!.textContent).toBe("Untitled");
        expect(track.style.transform).toBe("translateX(-468px)");
        expectTabAndCloseInStrip(lastTab());

        // The pristine tab keeps its id, so only its title changes; no resize callback fires.
        await open("Quarterly review");
        expect(tabs()).toHaveLength(5);
        expect(active()).toBe(4);
        expect(tabs()[4]!.textContent).toBe("Quarterly review.chemdraft");
        expect(track.style.transform).toBe("translateX(-598px)");
        expectTabAndCloseInStrip(lastTab());
      });

      it("does not pull the strip back when the user scrolled away before the tab grew", async () => {
        const { track, widths, resize, lastTab } = await mountWithVariableWidths();
        expect(wheel(track, -300, 0)).toBe(true);
        expect(track.style.transform).toBe("translateX(-76px)");

        widths.set(lastTab(), 200);
        resize.get(track)!();

        expect(track.style.transform).toBe("translateX(-76px)");
      });
    });

    it.each(["×", "Cmd+W", "Ctrl+W"] as const)(
      "scrolls before removing the last active tab via %s",
      async (route) => {
        if (route !== "×") await mountForShortcutPlatform(route === "Cmd+W" ? "macos" : "windows");
        const { strip, track, thumb } = await openOverflowingTabs();
        const movement = vi.spyOn(track.style, "transform", "set");
        if (route === "×") {
          await closeTab();
        } else {
          const event = new KeyboardEvent("keydown", {
            key: "w", metaKey: route === "Cmd+W", ctrlKey: route === "Ctrl+W",
            bubbles: true, cancelable: true
          });
          await act(async () => window.dispatchEvent(event));
          expect(event.defaultPrevented).toBe(true);
        }

        expect(tabs()).toHaveLength(3);
        expect(active()).toBe(2);
        expect(movement).toHaveBeenNthCalledWith(1, "translateX(-224px)");
        expect(track.style.transform).toBe("translateX(-224px)");
        const thumbWidth = 230 * (230 / 454);
        expect(Number.parseFloat(thumb.style.width)).toBeCloseTo(thumbWidth);
        expect(translationX(thumb)).toBeCloseTo(230 - thumbWidth);
        const activeTabRect = strip.querySelector('[data-active="true"]')!.getBoundingClientRect();
        const stripRect = strip.getBoundingClientRect();
        expect(activeTabRect.left).toBeGreaterThanOrEqual(stripRect.left);
        expect(activeTabRect.right).toBeLessThanOrEqual(stripRect.right);
      }
    );

    it("accounts for both closing tabs when React batches the removals", async () => {
      const { strip, track } = await openOverflowingTabs();
      const movement = vi.spyOn(track.style, "transform", "set");
      const buttons = strip.querySelectorAll<HTMLButtonElement>(".document-tab-close");
      await act(async () => {
        buttons[3]!.click();
        buttons[2]!.click();
      });

      expect(tabs()).toHaveLength(2);
      expect(movement).toHaveBeenNthCalledWith(1, "translateX(-224px)");
      expect(movement).toHaveBeenNthCalledWith(2, "translateX(-72px)");
      expect(track.style.transform).toBe("translateX(-72px)");
    });

    it("reveals the active tab when closing an inactive tab shrinks the strip", async () => {
      const { track } = await openOverflowingTabs();
      await activate(0);
      expect(wheel(track, 1000, 0)).toBe(true);
      const movement = vi.spyOn(track.style, "transform", "set");

      await closeTab(3);

      expect(active()).toBe(0);
      expect(movement).toHaveBeenNthCalledWith(1, "translateX(-224px)");
      expect(track.style.transform).toBe("translateX(0px)");
    });

    it("activates the clicked tab by id after closing and scrolling the strip", async () => {
      const { track } = await openOverflowingTabs();
      const clickedTab = tabs()[1]!;
      const commandId = runtime().host.commands.list().find(command => command.title === "Activate Second drawing.chemdraft")!.id;
      await closeTab();
      expect(wheel(track, -100, 0)).toBe(true);
      expect(track.style.transform).toBe("translateX(-124px)");
      const invoke = vi.spyOn(runtime().host, "invokeCommand");

      await act(async () => clickedTab.click());

      expect(invoke).toHaveBeenCalledExactlyOnceWith(commandId);
      expect(clickedTab.getAttribute("aria-selected")).toBe("true");
      expect(bridge().snapshot().document.title).toBe("Second drawing");
    });

    describe("last tab close button", () => {
      const closeWidth = 30;

      // Give each close button the box it has at the right end of its tab, and put the "+" button where the
      // layout puts it: beside the strip, two pixels past its right edge.
      function stubCloseButtonsAndNewTab(strip: HTMLElement) {
        for (const tab of Array.from(strip.querySelectorAll<HTMLElement>(".document-tab"))) {
          const close = tab.querySelector<HTMLElement>(".document-tab-close")!;
          vi.spyOn(close, "getBoundingClientRect").mockImplementation(() => {
            const box = tab.getBoundingClientRect();
            return new DOMRect(box.right - closeWidth, box.top, closeWidth, box.height);
          });
        }
        const plus = container.querySelector<HTMLElement>(".document-tab-new")!;
        vi.spyOn(plus, "getBoundingClientRect").mockImplementation(() =>
          new DOMRect(strip.getBoundingClientRect().right + 2, 0, 30, 24));
        return plus;
      }

      function expectLastTabFullyVisible(strip: HTMLElement, plus: HTMLElement) {
        const bounds = strip.getBoundingClientRect();
        // The visible right edge stops where a sibling begins to cover the strip.
        const visibleRight = Math.min(bounds.right, plus.getBoundingClientRect().left);
        const last = Array.from(strip.querySelectorAll<HTMLElement>(".document-tab")).at(-1)!;
        const tab = last.getBoundingClientRect();
        const close = last.querySelector<HTMLElement>(".document-tab-close")!.getBoundingClientRect();
        const slack = 1e-6;
        expect(tab.left).toBeGreaterThanOrEqual(bounds.left - slack);
        expect(tab.right).toBeLessThanOrEqual(visibleRight + slack);
        expect(close.left).toBeGreaterThanOrEqual(bounds.left - slack);
        expect(close.right).toBeLessThanOrEqual(visibleRight + slack);
      }

      async function exerciseLastTab(strip: HTMLElement, track: HTMLElement) {
        const plus = stubCloseButtonsAndNewTab(strip);
        // Opening the fourth tab revealed it.
        expectLastTabFullyVisible(strip, plus);

        // Reveal it again from the far end, by activating it.
        await activate(0);
        expect(translationX(track)).toBe(0);
        await activate(3);
        expect(active()).toBe(3);
        expectLastTabFullyVisible(strip, plus);

        // Scroll to the end by wheel, and past it.
        expect(wheel(track, -100000, 0)).toBe(true);
        expect(translationX(track)).toBe(0);
        expect(wheel(track, 100000, 0)).toBe(true);
        expectLastTabFullyVisible(strip, plus);
        expect(wheel(track, 100000, 0)).toBe(false);

        // Scroll to the end by dragging the scrollbar thumb past its end.
        expect(wheel(track, -100000, 0)).toBe(true);
        const scrollbar = strip.querySelector<HTMLDivElement>(".document-tab-scrollbar")!;
        const thumb = scrollbar.querySelector<HTMLDivElement>(".document-tab-scrollbar-thumb")!;
        scrollbar.setPointerCapture = vi.fn();
        pointer(thumb, "pointerdown", 0);
        pointer(scrollbar, "pointermove", 100000);
        pointer(scrollbar, "pointerup", 100000);
        expectLastTabFullyVisible(strip, plus);
      }

      it("keeps the last tab and its close button inside the visible strip at the end and when revealed", async () => {
        const { strip, track } = await openOverflowingTabs();
        await exerciseLastTab(strip, track);
        expect(translationX(track)).toBe(-376);
      });

      it("rounds a fractional overflow up so the close button is not clipped by a sub-pixel", async () => {
        const strip = container.querySelector<HTMLDivElement>(".document-tab-list")!;
        const track = strip.querySelector<HTMLDivElement>(".document-tab-track")!;
        const thumb = strip.querySelector<HTMLDivElement>(".document-tab-scrollbar-thumb")!;
        // Real text widths are fractional. The track is 606.4 px and the strip 229.6 px, but scrollWidth and
        // clientWidth report 606 and 230, which understates the overflow (376 against 376.8).
        const tabWidth = 150.1;
        const gap = 2;
        const stripLeft = 24;
        const stripExact = 229.6;
        const trackExact = () => Math.max(0, track.childElementCount * (tabWidth + gap) - gap);
        track.style.columnGap = `${gap}px`;
        vi.spyOn(strip, "clientWidth", "get").mockImplementation(() => Math.round(stripExact));
        vi.spyOn(track, "scrollWidth", "get").mockImplementation(() => Math.round(trackExact()));
        vi.spyOn(strip, "getBoundingClientRect").mockImplementation(() => new DOMRect(stripLeft, 0, stripExact, 24));
        vi.spyOn(track, "getBoundingClientRect").mockImplementation(() =>
          new DOMRect(stripLeft + translationX(track), 0, trackExact(), 24));
        vi.spyOn(thumb, "getBoundingClientRect").mockImplementation(() =>
          new DOMRect(stripLeft + translationX(thumb), 24, Number.parseFloat(thumb.style.width), 8));
        const bounds = HTMLDivElement.prototype.getBoundingClientRect;
        vi.spyOn(HTMLDivElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLDivElement) {
          if (this.parentElement !== track) return bounds.call(this);
          const index = Array.from(track.children).indexOf(this);
          return new DOMRect(stripLeft + index * (tabWidth + gap) + translationX(track), 0, tabWidth, 24);
        });
        for (const name of ["First drawing", "Second drawing", "Third drawing", "Fourth drawing"]) await open(name);
        expect(tabs()).toHaveLength(4);
        expect(active()).toBe(3);
        expect(track.scrollWidth).toBe(606);
        expect(strip.clientWidth).toBe(230);

        await exerciseLastTab(strip, track);
        expect(translationX(track)).toBe(-377);
      });
    });

    // Display scaling (Windows at 125%, devicePixelRatio 1.25) makes every layout width fractional, while
    // clientWidth and scrollWidth round to whole pixels.
    describe("fractional geometry at a display scale such as 125%", () => {
      const gap = 2;
      const stripLeft = 24;
      const closeWidth = 30;

      async function mountFractional(tabWidth: number, stripExact: number) {
        const resize = new Map<Element, () => void>();
        vi.stubGlobal("ResizeObserver", class {
          constructor(private readonly onResize: () => void) {}
          observe(element: Element) { resize.set(element, this.onResize); }
          unobserve(element: Element) { resize.delete(element); }
          disconnect() {}
        });
        await remount();
        const strip = container.querySelector<HTMLDivElement>(".document-tab-list")!;
        const track = strip.querySelector<HTMLDivElement>(".document-tab-track")!;
        const scrollbar = strip.querySelector<HTMLDivElement>(".document-tab-scrollbar")!;
        const thumb = scrollbar.querySelector<HTMLDivElement>(".document-tab-scrollbar-thumb")!;
        const trackExact = () => Math.max(0, track.childElementCount * (tabWidth + gap) - gap);
        track.style.columnGap = `${gap}px`;
        vi.spyOn(strip, "clientWidth", "get").mockImplementation(() => Math.round(stripExact));
        vi.spyOn(track, "scrollWidth", "get").mockImplementation(() => Math.round(trackExact()));
        vi.spyOn(strip, "getBoundingClientRect").mockImplementation(() => new DOMRect(stripLeft, 0, stripExact, 24));
        vi.spyOn(track, "getBoundingClientRect").mockImplementation(() =>
          new DOMRect(stripLeft + translationX(track), 0, trackExact(), 24));
        vi.spyOn(thumb, "getBoundingClientRect").mockImplementation(() =>
          new DOMRect(stripLeft + translationX(thumb), 24, Number.parseFloat(thumb.style.width), 8));
        const bounds = HTMLDivElement.prototype.getBoundingClientRect;
        vi.spyOn(HTMLDivElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLDivElement) {
          if (this.parentElement !== track) return bounds.call(this);
          const index = Array.from(track.children).indexOf(this);
          return new DOMRect(stripLeft + index * (tabWidth + gap) + translationX(track), 0, tabWidth, 24);
        });
        // Measure the layout as stubbed; the observers are the only trigger a lone tab has.
        await act(async () => { resize.get(strip)?.(); resize.get(track)?.(); });
        return { strip, track, scrollbar, thumb };
      }

      // The first file opens into the pristine blank tab, so opening `count` files leaves `count` tabs.
      async function openTabs(count: number) {
        for (const name of ["First drawing", "Second drawing", "Third drawing", "Fourth drawing", "Fifth drawing"].slice(0, count)) await open(name);
        expect(tabs()).toHaveLength(count);
      }

      it.each([82, 82.33])("hides the scrollbar for one tab whose track is 82.33 px in a %s px viewport", async (stripExact) => {
        const { scrollbar, track } = await mountFractional(82.33, stripExact);
        expect(tabs()).toHaveLength(1);
        expect(scrollbar.style.visibility).toBe("hidden");
        expect(track.style.transform).toBe("translateX(0px)");
        expect(wheel(track, 100, 0)).toBe(false);
      });

      it("hides the scrollbar for tabs that exactly fit at fractional widths", async () => {
        // Five tabs and four gaps make 419.63 px in a 419.63 px strip, which rounds to 420 for scrollWidth and clientWidth.
        const { strip, track, scrollbar } = await mountFractional((419.63 - 4 * gap) / 5, 419.63);
        await openTabs(5);
        expect(track.scrollWidth).toBe(420);
        expect(strip.clientWidth).toBe(420);
        expect(scrollbar.style.visibility).toBe("hidden");
        expect(track.style.transform).toBe("translateX(0px)");
        expect(wheel(track, 100, 0)).toBe(false);
        await activate(0);
        expect(scrollbar.style.visibility).toBe("hidden");
        expect(track.style.transform).toBe("translateX(0px)");
      });

      it("scrolls a real 1.5 px overflow and keeps the last close button fully inside", async () => {
        // Two tabs and a gap make 231.5 px in a 230 px strip.
        const { strip, track, scrollbar, thumb } = await mountFractional((231.5 - gap) / 2, 230);
        await openTabs(2);
        expect(scrollbar.style.visibility).toBe("visible");
        expect(Number.parseFloat(thumb.style.width)).toBeLessThan(230);
        expect(active()).toBe(1);
        // The range rounds up, so the end of the last tab clears the strip.
        expect(translationX(track)).toBe(-2);
        const last = Array.from(strip.querySelectorAll<HTMLElement>(".document-tab")).at(-1)!;
        const close = last.querySelector<HTMLElement>(".document-tab-close")!;
        vi.spyOn(close, "getBoundingClientRect").mockImplementation(() => {
          const box = last.getBoundingClientRect();
          return new DOMRect(box.right - closeWidth, box.top, closeWidth, box.height);
        });
        const bounds = strip.getBoundingClientRect();
        expect(last.getBoundingClientRect().right).toBeLessThanOrEqual(bounds.right);
        expect(close.getBoundingClientRect().left).toBeGreaterThanOrEqual(bounds.left);
        expect(close.getBoundingClientRect().right).toBeLessThanOrEqual(bounds.right);
      });

      it("ends at the same offset by wheel and by revealing the last tab with Ctrl+Shift+Tab", async () => {
        // Four 150.1 px tabs make 606.4 px in a 229.6 px strip: the range rounds up from 376.8 to 377.
        const { track } = await mountFractional(150.1, 229.6);
        await openTabs(4);
        expect(translationX(track)).toBe(-377);

        expect(wheel(track, -100000, 0)).toBe(true);
        expect(translationX(track)).toBe(0);
        expect(wheel(track, 100000, 0)).toBe(true);
        const byWheel = translationX(track);
        expect(byWheel).toBe(-377);

        await activate(0);
        expect(translationX(track)).toBe(0);
        await key(true);
        expect(active()).toBe(3);
        expect(translationX(track)).toBe(byWheel);
      });
    });
  });

  it("dirty tab x uses the registered close command; Cancel retains it and Discard selects its neighbour", async () => {
    await paste("Keep the first drawing");
    await command("document.new");
    await paste("Second dirty drawing");
    const invoke = vi.spyOn(runtime().host, "invokeCommand");
    await closeTab();
    expect(invoke).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^document\.closeTab\./));
    expect(pendingPrompt?.prompt).toMatchObject({
      title: "Save changes before closing?", kind: "warning",
      choices: [{ id: "save", label: "Save" }, { id: "discard", label: "Don't Save", destructive: true },
        { id: "cancel", label: "Cancel", cancel: true }]
    });
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(pendingPrompt).toBeDefined();
    await modalButton("Cancel");
    expect(tabs()).toHaveLength(2);
    expect(active()).toBe(1);
    expect(drawnText()).toContain("Second dirty drawing");
    await closeTab();
    await modalButton("Don't Save");
    expect(tabs()).toHaveLength(1);
    expect(drawnText()).toContain("Keep the first drawing");
  });

  it.each(["Import Visible CDXML", "Restore Embedded", "Cancel"])("CDXML conflict %s opens only the chosen document", async (choice) => {
    await paste("Original embedded note");
    const original = bridge().snapshot().document;
    const payload = createNativeSavePayload(original).contents;
    expect(payload).toContain("Original embedded note");
    const edited = payload.replace("Original embedded note", "Externally edited note");
    expect(openNativeDocument(edited).conflict?.visibleDocument).toBeDefined();
    native.picker.mockResolvedValueOnce("/tmp/conflicted.chemdraft");
    native.readFile.mockResolvedValueOnce(new TextEncoder().encode(edited));
    await command("document.open");
    expect(pendingPrompt?.prompt.title).toBe("Modified visible CDXML");
    // Cancel keeps a dismissal's old outcome, the embedded document; Escape reaches it on macOS.
    expect(pendingPrompt?.prompt.choices.map((candidate) => candidate.label))
      .toEqual(["Import Visible CDXML", "Restore Embedded", "Cancel"]);
    expect(bridge().snapshot().document).toEqual(original);
    expect(tabs()).toHaveLength(1);
    await modalButton(choice);
    expect(tabs()).toHaveLength(2);
    expect(drawnText()).toContain(choice === "Import Visible CDXML" ? "Externally edited note" : "Original embedded note");
    expect(bridge().snapshot().file.path).toBe("/tmp/conflicted.chemdraft");
    await activate(0);
    expect(bridge().snapshot().document).toEqual(original);
  });

  it("reopening a file whose CDXML choice is still pending gives one tab for the path", async () => {
    await paste("Original embedded note");
    const edited = createNativeSavePayload(bridge().snapshot().document).contents
      .replace("Original embedded note", "Externally edited note");
    const prompts: { prompt: NativePromptOptions; resolve: (id: string) => void }[] = [];
    const restore = setNativePromptProvider((prompt) => new Promise((resolve) => { prompts.push({ prompt, resolve }); }));
    try {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        native.picker.mockResolvedValueOnce("/tmp/conflicted.chemdraft");
        native.readFile.mockResolvedValueOnce(new TextEncoder().encode(edited));
        await command("document.open");
      }
      let shown = 0;
      while (prompts.length) {
        const { prompt, resolve } = prompts.shift()!;
        expect(prompt.title).toBe("Modified visible CDXML");
        shown += 1;
        await act(async () => resolve("visible"));
      }
      expect(shown).toBe(1);
    } finally { restore(); }
    expect(tabs()).toHaveLength(2);
    expect(active()).toBe(1);
    expect(bridge().snapshot().file.path).toBe("/tmp/conflicted.chemdraft");
    expect(drawnText()).toContain("Externally edited note");
    const saved = await autosave();
    expect(saved.tabs!.filter((tab) => tab.path === "/tmp/conflicted.chemdraft")).toHaveLength(1);
  });

  it("the web build keeps the original close dialog and Escape retains the drawing", async () => {
    restorePromptProvider();
    native.desktop = false;
    await remount();
    await paste("Web drawing stays editable");
    const before = bridge().snapshot().document;
    await closeTab();
    const dialog = container.querySelector<HTMLElement>('[role="dialog"][aria-label="Save changes before closing?"]')!;
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.textContent).toContain("Save the changes to Untitled?");
    expect(Array.from(dialog.querySelectorAll("button")).map((button) => button.textContent))
      .toEqual(["Cancel", "Don't Save", "Save"]);
    await act(async () => dialog.querySelector("button")!.dispatchEvent(new KeyboardEvent("keydown", {
      key: "Escape", bubbles: true, cancelable: true
    })));
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(bridge().snapshot().document).toEqual(before);
    expect(bridge().snapshot().file.dirty).toBe(true);
    await closeTab();
    const discard = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'))
      .find((button) => button.textContent === "Don't Save")!;
    await act(async () => discard.click());
    expect(bridge().snapshot().page.objectCount).toBe(0);
    expect(bridge().snapshot().file.dirty).toBe(false);
    expect(tabs()).toHaveLength(1);
  });

  it("closing an inactive clean tab keeps the current drawing active", async () => {
    await command("document.new");
    await command("document.new");
    await paste("Current drawing stays active");
    const currentDocument = bridge().snapshot().document;
    await closeTab(0);
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(pendingPrompt).toBeUndefined();
    expect(tabs()).toHaveLength(2);
    expect(active()).toBe(1);
    expect(bridge().snapshot().document).toEqual(currentDocument);
    expect(drawnText()).toContain("Current drawing stays active");
  });

  it.each([false, true])("tab x Save closes only after success; cancellation and failure retain it (multiple: %s)", async (multiple) => {
    if (multiple) await command("document.new");
    await paste("Save before closing");
    await closeTab();
    await modalButton("Save");
    expect(tabs()).toHaveLength(multiple ? 2 : 1);
    expect(pendingPrompt).toBeDefined();
    native.savePicker.mockResolvedValueOnce("/tmp/saved.chemdraft");
    native.writeFile.mockRejectedValueOnce(new Error("disk full"));
    await modalButton("Save");
    expect(tabs()).toHaveLength(multiple ? 2 : 1);
    expect(container.querySelector('[role="status"]')?.textContent).toContain("disk full");
    expect(pendingPrompt?.prompt.message).toContain("disk full");
    native.savePicker.mockResolvedValueOnce("/tmp/saved.chemdraft");
    await modalButton("Save");
    expect(native.writeFile).toHaveBeenLastCalledWith("/tmp/saved.chemdraft", expect.any(String));
    await expectPristineUntitled(multiple ? "Untitled" : createPhase4Document().title);
  });

  it.each(["MacIntel", "Win32"])("modeless Export's own picker restores its live window on %s", async (platform) => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
    native.suspendUtilities = true;
    await remount();
    native.toolsetWindows.set("visible-toolbar", true);
    native.toolsetWindows.set("hidden-toolbar", false);
    await command("export.open");
    expect(container.querySelector('[role="dialog"][aria-label="Export"]')).toBeNull();
    expect(native.dialogSnapshot).toMatchObject({ dialogKind: "export" });
    expect(native.suspensionDepth).toBe(0);
    native.toolsetWindows.set("dialog-main-export-1", true);
    await pageSizeMessage("ready", {});
    const snapshot = native.dialogSnapshot!;
    if (snapshot.type !== "snapshot" || snapshot.dialogKind !== "export") throw new Error("Missing Export snapshot");
    let finishPanel!: (path: string | null) => void;
    native.savePicker.mockImplementationOnce(() => new Promise(resolve => { finishPanel = resolve; }));
    await pageSizeMessage("action", { action: "chooseDestination", options: snapshot.data.options });
    await vi.waitFor(() => expect(finishPanel).toBeDefined());
    expect(native.suspensionDepth).toBe(1);
    expect([...native.toolsetWindows.values()]).toEqual([false, false, false]);
    await act(async () => finishPanel("/tmp/granted.pdf"));
    await vi.waitFor(() => expect(native.dialogPublish).toHaveBeenCalledWith("opaque", expect.objectContaining({ data: { status: "picked", destinationPath: "/tmp/granted.pdf", filename: "granted.pdf" } })));
    expect(native.suspensionDepth).toBe(0);
    expect(native.visibilityChanges).toEqual(["hide", "restore"]);
    expect([...native.toolsetWindows.values()]).toEqual([true, false, true]);
    await pageSizeMessage("action", { action: "cancel" });
    expect(native.dialogClose).toHaveBeenCalledWith("opaque", "cancel");
  });

  it.each(["x".repeat(255), "x".repeat(251) + "😀yz"])("opens Export with a bounded default filename for a long title (%s)", async title => {
    act(() => root!.unmount()); container.innerHTML = "";
    await mount(createPhase4Document(title));
    await command("export.open");
    expect(native.dialogSnapshot).toMatchObject({ type: "snapshot", dialogKind: "export" });
    const snapshot = native.dialogSnapshot!;
    if (snapshot.type !== "snapshot" || snapshot.dialogKind !== "export") throw new Error("Missing Export snapshot");
    expect(snapshot.data.options.filename).toBe(title.replace(/[^a-z0-9._-]+/gi, "-").slice(0, 252) + ".pdf");
    expect(snapshot.data.options.filename.length).toBeLessThanOrEqual(256);
    expect(snapshot.data.options.filename).not.toMatch(/[\uD800-\uDFFF]/u);
  });

  it("Export commits the still-focused atom-label draft before rendering", async () => {
    await mountLabelChain();
    await command("export.open"); await pageSizeMessage("ready", {});
    const snapshot = native.dialogSnapshot!;
    if (snapshot.type !== "snapshot" || snapshot.dialogKind !== "export") throw new Error("Missing Export snapshot");
    await openChainAtomLabel(1);
    for (const key of "NMe") await labelKey(key);
    expect(labelEditor()?.value).toBe("NMe");
    expect(document.activeElement).toBe(labelEditor());
    // Preview already changes the working chemistry. Also require the flush's close
    // decision so this test catches exporting that preview without committing the draft.
    const finishDraft = vi.spyOn(atomLabelDraft, "restoreAtomLabelDraft");
    const options = { ...snapshot.data.options, format: "cdxml", filename: "label.cdxml" };
    native.savePicker.mockResolvedValueOnce("/tmp/label.cdxml");
    await pageSizeMessage("action", { action: "export", options });
    expect(finishDraft).toHaveBeenCalledWith(expect.any(Object), expect.objectContaining({ draft: "NMe" }));
    await vi.waitFor(() => expect(native.writeFile).toHaveBeenCalledWith("/tmp/label.cdxml", expect.any(String)));
    const contents = native.writeFile.mock.calls.find(([path]) => path === "/tmp/label.cdxml")![1];
    await labelKey("Enter");
    expect(labelEditor()).toBeNull();
    const exported = openNativeDocument(contents).document;
    if (!exported) throw new Error("Exported atom-label document could not be reopened");
    const committed = bridge().snapshot().document;
    const molecule = (doc: typeof committed) => doc.pages[0]!.objects.find((object): object is MoleculeObject => object.type === "molecule")!;
    expect(molecule(exported)).toEqual(molecule(committed));
    expect(contents).toContain("NMe");
  });

  it("Export reads its originating tab's current contents and writes unchanged SVG bytes once", async () => {
    await command("export.open"); await pageSizeMessage("ready", {});
    const snapshot = native.dialogSnapshot!;
    if (snapshot.type !== "snapshot" || snapshot.dialogKind !== "export") throw new Error("Missing Export snapshot");
    await paste("Edited while Export was open");
    const origin = bridge().snapshot().document;
    await command("document.new"); await paste("Other drawing");
    const options = { ...snapshot.data.options, format: "svg", filename: "drawing.svg", destinationPath: undefined };
    native.savePicker.mockResolvedValueOnce("/tmp/granted-without-extension");
    const action = { ...snapshot, type: "action", data: { action: "export", options }, requestId: "export-press" };
    await act(async () => {
      const delivery = { senderWindowId: "dialog-main-export-1", windowLabel: "dialog-main-export-1", message: action };
      native.dialogListener!(delivery); native.dialogListener!(delivery);
    });
    await vi.waitFor(() => expect(native.writeFile.mock.calls.filter(([path]) => path.startsWith("/tmp/"))).toHaveLength(1));
    expect(native.writeFile).toHaveBeenCalledWith("/tmp/granted-without-extension", (await exportPhase4Svg(origin, options.svg)).contents);
    expect(active()).toBe(1);
    expect(native.dialogPublish).toHaveBeenCalledWith("opaque", expect.objectContaining({ data: expect.objectContaining({ status: "exported" }) }));
  });

  it("asks again after a chosen name or format changes, and sends write failures to Export", async () => {
    await command("export.open"); await pageSizeMessage("ready", {});
    const snapshot = native.dialogSnapshot!;
    if (snapshot.type !== "snapshot" || snapshot.dialogKind !== "export") throw new Error("Missing Export snapshot");
    const options = { ...snapshot.data.options, format: "svg", filename: "drawing.svg" };
    native.savePicker.mockResolvedValueOnce("/tmp/granted.svg");
    await pageSizeMessage("action", { action: "chooseDestination", options });
    native.savePicker.mockResolvedValueOnce("/tmp/new-grant.svg");
    native.writeFile.mockRejectedValueOnce(new Error("Disk full"));
    await pageSizeMessage("action", { action: "export", options: { ...options, filename: "renamed.svg", destinationPath: "/tmp/granted.svg" } });
    await vi.waitFor(() => expect(native.dialogPublish).toHaveBeenCalledWith("opaque", expect.objectContaining({ data: { status: "error", error: "Error: Disk full" } })));
    expect(native.savePicker).toHaveBeenCalledTimes(2);
    expect(native.writeFile).toHaveBeenCalledWith("/tmp/new-grant.svg", expect.any(String));
  });
  it("uses an unchanged destination grant directly, without another picker", async () => {
    await command("export.open"); await pageSizeMessage("ready", {});
    const snapshot = native.dialogSnapshot!;
    if (snapshot.type !== "snapshot" || snapshot.dialogKind !== "export") throw new Error("Missing Export snapshot");
    const options = { ...snapshot.data.options, format: "svg", filename: "drawing.svg" };
    native.savePicker.mockResolvedValueOnce("/tmp/exact-grant.svg");
    await pageSizeMessage("action", { action: "chooseDestination", options });
    await pageSizeMessage("action", { action: "export", options: { ...options, destinationPath: "/tmp/exact-grant.svg", filename: "exact-grant.svg" } });
    await vi.waitFor(() => expect(native.writeFile).toHaveBeenCalledWith("/tmp/exact-grant.svg", expect.any(String)));
    expect(native.savePicker).toHaveBeenCalledTimes(1);
  });

  it.each(["close", "replace"])("dismisses Export on originating document %s and rejects late submit", async kind => {
    await command("export.open"); await pageSizeMessage("ready", {});
    const snapshot = native.dialogSnapshot!;
    if (snapshot.type !== "snapshot" || snapshot.dialogKind !== "export") throw new Error("Missing Export snapshot");
    if (kind === "close") { await command("document.new"); await closeTab(0); }
    else await open("Replacement drawing");
    expect(native.dialogClose).toHaveBeenCalledWith("opaque", "ownerTabClose");
    await pageSizeMessage("action", { action: "export", options: { ...snapshot.data.options, format: "svg" } });
    expect(native.writeFile.mock.calls.filter(([path]) => path.startsWith("/tmp/"))).toHaveLength(0); expect(native.savePicker).not.toHaveBeenCalled();
  });

  it.each(["document.open", "document.save", "document.saveAs"])(
    "%s suspends the standalone document file panel until cancellation", async (commandId) => {
      native.suspendUtilities = true;
      await paste("Standalone panel suspension");
      const picker = commandId === "document.open" ? native.picker : native.savePicker;
      let finishPanel!: (path: string | null) => void;
      picker.mockImplementationOnce(() => new Promise((resolve) => { finishPanel = resolve; }));
      await command(commandId);
      await vi.waitFor(() => expect(finishPanel).toBeDefined());
      expect(native.suspensionDepth).toBe(1);
      expect(native.visibilityChanges).toEqual(["hide"]);
      await act(async () => finishPanel(null));
      await vi.waitFor(() => expect(native.suspensionDepth).toBe(0));
      expect(native.visibilityChanges).toEqual(["hide", "restore"]);
    }
  );

  it.each(["saved", "Don't Save", "Cancel", "panel cancelled then Cancel", "panel throws then Cancel"])(
    "balances suspension through the real tab-close flow: %s", async (ending) => {
      native.suspendUtilities = true;
      await paste("Close-chain suspension");
      await closeTab();
      expect(native.suspensionDepth).toBe(1);
      expect(native.visibilityChanges).toEqual(["hide"]);
      if (ending === "Cancel" || ending === "Don't Save") {
        await modalButton(ending);
      } else {
        let finishPanel!: (path: string | null) => void;
        let failPanel!: (error: Error) => void;
        native.savePicker.mockImplementationOnce(() => new Promise((resolve, reject) => {
          finishPanel = resolve; failPanel = reject;
        }));
        const saving = modalButton("Save");
        await vi.waitFor(() => expect(native.savePicker).toHaveBeenCalled());
        expect(native.suspensionDepth).toBe(2);
        expect(native.visibilityChanges).toEqual(["hide"]);
        await act(async () => {
          if (ending === "panel throws then Cancel") failPanel(new Error("panel unavailable"));
          else finishPanel(ending === "saved" ? "/tmp/suspended-save.chemdraft" : null);
        });
        await saving;
        if (ending !== "saved") {
          expect(pendingPrompt?.prompt.message).toContain(ending.startsWith("panel throws") ? "panel unavailable" : "Save canceled");
          expect(native.suspensionDepth).toBe(1);
          expect(native.visibilityChanges).toEqual(["hide"]);
          await modalButton("Cancel");
        }
      }
      await vi.waitFor(() => expect(native.suspensionDepth).toBe(0));
      expect(native.visibilityChanges).toEqual(["hide", "restore"]);
    }
  );

  it.each([false, true])("the only clean tab x leaves a pristine Untitled without prompting (saved: %s)", async (saved) => {
    if (saved) await open("Clean saved drawing");
    const closedTab = tabs()[0];
    await closeTab();
    expect(tabs()[0]).not.toBe(closedTab);
    await expectPristineUntitled();
  });

  it("the only dirty tab x prompts; Cancel keeps it and Discard leaves a pristine Untitled", async () => {
    await paste("Only unsaved drawing");
    const before = bridge().snapshot().document;
    const closedTab = tabs()[0];
    await closeTab();
    expect(pendingPrompt?.prompt.message).toContain("Save the changes to Untitled?");
    await modalButton("Cancel");
    expect(tabs()).toHaveLength(1);
    expect(bridge().snapshot().document).toEqual(before);
    expect(bridge().snapshot().file.dirty).toBe(true);
    await closeTab();
    await modalButton("Don't Save");
    expect(tabs()[0]).not.toBe(closedTab);
    await expectPristineUntitled();
  });

  async function mountForShortcutPlatform(platform: "macos" | "windows" | "linux") {
    vi.spyOn(window.navigator, "platform", "get").mockReturnValue(
      platform === "macos" ? "MacIntel" : platform === "windows" ? "Win32" : "Linux x86_64");
    await remount();
  }
  async function closeWithShortcut(platform: "macos" | "windows" | "linux") {
    await mountForShortcutPlatform(platform);
    const event = new KeyboardEvent("keydown", {
      key: "w", [platform === "macos" ? "metaKey" : "ctrlKey"]: true,
      bubbles: true, cancelable: true
    });
    await act(async () => window.dispatchEvent(event));
    return event;
  }

  it("Ctrl+W closes the only clean Windows drawing through the tab-close path", async () => {
    await mountForShortcutPlatform("windows");
    const closedTab = tabs()[0];
    const event = new KeyboardEvent("keydown", { key: "w", ctrlKey: true, bubbles: true, cancelable: true });
    await act(async () => window.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true);
    expect(tabs()[0]).not.toBe(closedTab);
    await expectPristineUntitled();
  });

  it("Ctrl+W prompts for the only dirty Windows drawing; Cancel retains it and Don't Save replaces it", async () => {
    await closeWithShortcut("windows");
    await paste("Windows drawing to close");
    const before = bridge().snapshot().document;
    const closedTab = tabs()[0];

    const cancelEvent = new KeyboardEvent("keydown", { key: "w", ctrlKey: true, bubbles: true, cancelable: true });
    await act(async () => window.dispatchEvent(cancelEvent));
    expect(cancelEvent.defaultPrevented).toBe(true);
    expect(pendingPrompt?.prompt.message).toContain("Save the changes to Untitled?");
    await modalButton("Cancel");
    expect(tabs()[0]).toBe(closedTab);
    expect(bridge().snapshot().document).toEqual(before);
    expect(bridge().snapshot().file.dirty).toBe(true);

    const discardEvent = new KeyboardEvent("keydown", { key: "w", ctrlKey: true, bubbles: true, cancelable: true });
    await act(async () => window.dispatchEvent(discardEvent));
    expect(discardEvent.defaultPrevented).toBe(true);
    await modalButton("Don't Save");
    expect(tabs()[0]).not.toBe(closedTab);
    await expectPristineUntitled();
  });

  it("Ctrl+W prompts for the only dirty Linux drawing; Cancel retains it and Don't Save replaces it", async () => {
    // Linux has no Ctrl+W menu accelerator: the webview's own binding is the only route.
    await closeWithShortcut("linux");
    await paste("Linux drawing to close");
    const before = bridge().snapshot().document;
    const closedTab = tabs()[0];

    const cancelEvent = new KeyboardEvent("keydown", { key: "w", ctrlKey: true, bubbles: true, cancelable: true });
    await act(async () => window.dispatchEvent(cancelEvent));
    expect(cancelEvent.defaultPrevented).toBe(true);
    expect(pendingPrompt?.prompt.message).toContain("Save the changes to Untitled?");
    await modalButton("Cancel");
    expect(tabs()[0]).toBe(closedTab);
    expect(bridge().snapshot().document).toEqual(before);
    expect(bridge().snapshot().file.dirty).toBe(true);

    const discardEvent = new KeyboardEvent("keydown", { key: "w", ctrlKey: true, bubbles: true, cancelable: true });
    await act(async () => window.dispatchEvent(discardEvent));
    expect(discardEvent.defaultPrevented).toBe(true);
    await modalButton("Don't Save");
    expect(tabs()[0]).not.toBe(closedTab);
    await expectPristineUntitled();
  });

  it("Ctrl+W keeps the existing multi-tab close behavior on Windows", async () => {
    await closeWithShortcut("windows");
    await paste("First Windows drawing");
    const first = bridge().snapshot().document;
    await command("document.new");
    const secondTab = tabs()[1];

    const event = new KeyboardEvent("keydown", { key: "w", ctrlKey: true, bubbles: true, cancelable: true });
    await act(async () => window.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true);
    expect(tabs()).toHaveLength(1);
    expect(tabs()[0]).not.toBe(secondTab);
    expect(bridge().snapshot().document).toEqual(first);
  });

  it("Cmd+W leaves the last macOS drawing to Close Window", async () => {
    await closeWithShortcut("macos");
    await paste("Retained by Close Window");
    const before = bridge().snapshot().document;
    const event = new KeyboardEvent("keydown", { key: "w", metaKey: true, bubbles: true, cancelable: true });
    await act(async () => window.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(false);
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(pendingPrompt).toBeUndefined();
    expect(bridge().snapshot().document).toEqual(before);
  });

  it("a Save that completes after switching updates its original tab", async () => {
    await paste("Save this original drawing");
    await command("document.new");
    await activate(0);
    let finishWrite!: () => void;
    native.savePicker.mockResolvedValueOnce("/tmp/original.chemdraft");
    native.writeFile.mockImplementationOnce(() => new Promise<void>((resolve) => { finishWrite = resolve; }));
    await command("document.save");
    expect(native.writeFile).toHaveBeenCalled();
    await activate(1);
    await paste("Other tab stays dirty");
    await act(async () => finishWrite());
    expect(bridge().snapshot().file).toMatchObject({ dirty: true });
    expect(bridge().snapshot().file.path).toBeUndefined();
    await activate(0);
    expect(bridge().snapshot().file).toMatchObject({ path: "/tmp/original.chemdraft", dirty: false });
    expect(drawnText()).toContain("Save this original drawing");
  });

  it("Ctrl+Tab and Ctrl+Shift+Tab cycle and wrap on both platforms", async () => {
    for (const platform of ["macos", "windows"] as const) {
      const registry = createDesktopShortcutRegistry(createDocumentTabActions(true), platform);
      expect(registry.resolve({ key: "Tab", ctrlKey: true })).toBe("document.nextTab");
      expect(registry.resolve({ key: "Tab", ctrlKey: true, shiftKey: true })).toBe("document.previousTab");
      const closeKey = { key: "w", metaKey: platform === "macos", ctrlKey: platform === "windows" };
      expect(registry.resolve(closeKey)).toBe("document.closeTab");
      expect(createDesktopShortcutRegistry(createDocumentTabActions(false), platform).resolve(closeKey)).toBeUndefined();
    }
    await command("document.new");
    await command("document.new");
    expect((await key()).defaultPrevented).toBe(true);
    expect(active()).toBe(0);
    await key(true);
    expect(active()).toBe(2);
    await key(true);
    expect(active()).toBe(1);
  });

  it("tab navigation also works while a text field has focus, and stays blocked by the close modal", async () => {
    await command("document.new");
    const input = document.createElement("input");
    container.append(input);
    input.focus();
    const event = new KeyboardEvent("keydown", { key: "Tab", ctrlKey: true, bubbles: true, cancelable: true });
    await act(async () => { input.dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(true);
    expect(active()).toBe(0);
    input.remove();
    await paste("Dirty drawing for modal");
    await command("document.closeTab");
    await key();
    expect(active()).toBe(0);
    await modalButton("Cancel");
  });

  it("quit Save resolves a pending close prompt and saves dirty A and B by id", async () => {
    await paste("Dirty A");
    await command("document.new");
    await paste("Dirty B");
    await closeTab();
    saveAskToSaveBeforeQuit(true);
    native.savePicker.mockResolvedValueOnce("/tmp/quit-a.chemdraft").mockResolvedValueOnce("/tmp/quit-b.chemdraft");
    await flush();
    // The existing OS alert must actually resolve before the replacement quit modal appears.
    expect(native.promptShowing).not.toHaveBeenCalled();
    await modalButton("Cancel");
    expect(native.requestAfterClose).toHaveBeenCalledTimes(1);
    await quitButton("Save");
    const writes = native.writeFile.mock.calls.filter(([path]) => path.endsWith(".chemdraft"));
    expect(writes.map(([path]) => path)).toEqual(["/tmp/quit-a.chemdraft", "/tmp/quit-b.chemdraft"]);
    expect(writes[0]![1]).toContain("Dirty A");
    expect(writes[1]![1]).toContain("Dirty B");
    expect(native.quit).toHaveBeenCalledTimes(1);
  });

  it("late Cancel completion cannot close a newer quit prompt", async () => {
    await paste("Dirty drawing");
    saveAskToSaveBeforeQuit(true);
    await flush();
    let reply: (value: "cancelled") => void = () => {};
    native.cancelQuit.mockImplementationOnce(() => new Promise<"cancelled">((resolve) => { reply = resolve; }));
    await quitButton("Cancel");
    await flush();
    await act(async () => { reply("cancelled"); });
    expect(pendingPrompt?.prompt.title).toBe("Save changes before quitting?");
    expect(native.promptShowing).toHaveBeenLastCalledWith(2);
    expect(native.quit).not.toHaveBeenCalled();
  });

  it.each(["during", "before"])("keeps editing locked when Cancel resolves %s a committed quit flush", async (order) => {
    await paste("Dirty drawing");
    saveAskToSaveBeforeQuit(true);
    await flush();
    let reply!: (outcome: "cancelled") => void;
    native.cancelQuit.mockImplementationOnce(() => new Promise<"cancelled">(resolve => { reply = resolve; }));
    await quitButton("Cancel");
    expect(native.cancelQuit).toHaveBeenCalledWith(1);
    if (order === "before") {
      await act(async () => { reply("cancelled"); });
      await paste("Edit after Cancel");
      expect(drawnText()).toContain("Edit after Cancel");
    }

    let finishWrite!: () => void;
    native.saveSession.mockImplementationOnce(() => new Promise<void>(resolve => { finishWrite = resolve; }));
    let flushing!: Promise<void>;
    await act(async () => { flushing = native.quitFlush!("committed", 7); });
    expect(native.quit).not.toHaveBeenCalled();
    if (order === "during") await act(async () => { reply("cancelled"); });

    const before = bridge().snapshot().document;
    await command("document.new");
    await command("edit.undo");
    await paste("Late edit");
    expect(tabs()).toHaveLength(1);
    expect(bridge().snapshot().document).toEqual(before);
    await act(async () => { finishWrite(); await flushing; });
    expect(native.quit).toHaveBeenCalledOnce();
  });

  it.each(["Save", "Discard"])("re-arms native grace before a stalled %s session write", async (choice) => {
    await paste("Dirty drawing");
    saveAskToSaveBeforeQuit(true);
    native.savePicker.mockResolvedValueOnce("/tmp/stall-save.chemdraft");
    await flush();
    let finish: () => void = () => {};
    native.saveSession.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    await quitButton(choice);
    expect(native.resumeQuit).toHaveBeenCalledWith(1);
    expect(native.resumeQuit.mock.invocationCallOrder[0]).toBeLessThan(native.saveSession.mock.invocationCallOrder.at(-1)!);
    expect(native.quit).not.toHaveBeenCalled();
    await act(async () => { finish(); });
    expect(native.quit).toHaveBeenCalledTimes(1);
  });

  it.each(["refused", "rejected"])("accepts menu and palette commands after quit preparation is %s", async failure => {
    await paste("Dirty drawing");
    if (failure === "refused") native.prepareQuit.mockResolvedValueOnce(false);
    else native.prepareQuit.mockRejectedValueOnce(new Error("Window unavailable"));
    await act(async () => native.promptQuit!(++native.quitId));
    expect(native.prepareQuit).toHaveBeenCalledWith(1);
    expect(pendingPrompt).toBeUndefined();
    // The native File menu and floating palette both deliver DOM_COMMAND_EVENT.
    await command("document.new");
    expect(tabs()).toHaveLength(2);
    await command("tool.text");
    expect(bridge().snapshot().activeToolCommandId).toBe("tool.text");
  });

  it("keeps a newer quit prompt guarded when an older preparation returns false", async () => {
    await paste("Dirty drawing");
    let finish!: (prepared: boolean) => void;
    native.prepareQuit.mockImplementationOnce(() => new Promise<boolean>(resolve => { finish = resolve; }));
    let older!: Promise<void>;
    await act(async () => { older = native.promptQuit!(++native.quitId); });
    await act(async () => native.promptQuit!(++native.quitId));
    await act(async () => { finish(false); await older; });
    await command("document.new");
    expect(tabs()).toHaveLength(1);
    await quitButton("Cancel");
    await command("document.new");
    expect(tabs()).toHaveLength(2);
  });

  it.each([true, false])("releases a cancelled quit after resume is refused when the document is dirty=%s", async dirty => {
    if (dirty) await paste("Dirty drawing");
    native.resumeQuit.mockResolvedValueOnce(false);
    await act(async () => native.promptQuit!(++native.quitId));
    if (dirty) await quitButton("Discard");
    await command("document.new");
    expect(tabs()).toHaveLength(2);
  });

  it.each([true, false])("keeps editing frozen after confirmation rejects when the document is dirty=%s", async dirty => {
    if (dirty) await paste("Dirty drawing");
    saveAskToSaveBeforeQuit(true);
    native.quit.mockRejectedValueOnce(new Error("Confirmation reply lost"));
    native.cancelQuit.mockResolvedValueOnce("committed");

    await flush();
    if (dirty) await quitButton("Discard");

    expect(native.resumeQuit).toHaveBeenCalledWith(1);
    expect(native.quit).toHaveBeenCalledWith(1);
    expect(native.cancelQuit).toHaveBeenCalledWith(1);
    const saved = bridge().snapshot().document;
    await command("document.new");
    await command("edit.undo");
    await paste("Late edit");
    expect(tabs()).toHaveLength(1);
    expect(bridge().snapshot().document).toEqual(saved);
  });

  it("native quit modal suspension hides palettes and releases on Cancel", async () => {
    native.suspendUtilities = true;
    native.toolsetWindows.set("bonds", true);
    await paste("Dirty drawing");
    saveAskToSaveBeforeQuit(true);
    await flush();
    expect(native.visibilityChanges).toContain("hide");
    expect(native.toolsetWindows.get("bonds")).toBe(false);
    await quitButton("Cancel");
    expect(native.suspensionDepth).toBe(0);
    expect(native.toolsetWindows.get("bonds")).toBe(true);
  });

  it.each(["resume", "flush"])("blocks native edits after saving while %s IPC is pending", async (phase) => {
    await paste("Saved quit drawing");
    saveAskToSaveBeforeQuit(true);
    native.savePicker.mockResolvedValueOnce("/tmp/frozen-quit.chemdraft");
    await flush();
    let finish: () => void = () => {};
    if (phase === "resume") native.resumeQuit.mockImplementationOnce(() => new Promise<boolean>((resolve) => { finish = () => resolve(true); }));
    else native.saveSession.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    await quitButton("Save");
    const saved = bridge().snapshot().document;
    await command("edit.undo");
    expect(bridge().snapshot().document).toEqual(saved);
    expect(bridge().snapshot().file.dirty).toBe(false);
    expect(native.quit).not.toHaveBeenCalled();
    await act(async () => { finish(); });
    expect(native.quit).toHaveBeenCalledTimes(1);
  });

  it("Cancel consumes the native question while its reply is pending", async () => {
    await paste("Dirty drawing");
    saveAskToSaveBeforeQuit(true);
    await flush();
    let reply: (value: "cancelled") => void = () => {};
    native.cancelQuit.mockImplementationOnce(() => new Promise<"cancelled">((resolve) => { reply = resolve; }));
    await quitButton("Cancel");
    expect(pendingPrompt).toBeUndefined();
    expect(container.querySelector('[aria-labelledby="quit-prompt-title"]')).toBeNull();
    expect(native.writeFile.mock.calls.filter(([path]) => path.endsWith(".chemdraft"))).toHaveLength(0);
    await act(async () => { reply("cancelled"); });
  });

  it("failed native suspension never acknowledges the prompt and cancels its request", async () => {
    native.suspendUtilities = true;
    native.suspendFailure = true;
    await paste("Dirty drawing");
    saveAskToSaveBeforeQuit(true);
    await flush();
    expect(native.promptShowing).not.toHaveBeenCalled();
    expect(native.cancelQuit).toHaveBeenCalledWith(1);
    expect(native.suspensionDepth).toBe(0);
    expect(native.quit).not.toHaveBeenCalled();
  });

  it("opens only after utility suspension and releases it exactly once on Cancel", async () => {
    native.suspendUtilities = true;
    let finish: () => void = () => {};
    native.suspendPending = new Promise<void>((resolve) => { finish = resolve; });
    await paste("Dirty drawing");
    saveAskToSaveBeforeQuit(true);
    await flush();
    expect(pendingPrompt).toBeUndefined();
    expect(native.promptShowing).not.toHaveBeenCalled();
    await act(async () => { finish(); });
    expect(native.promptShowing).toHaveBeenCalledWith(1);
    await quitButton("Cancel");
    expect(native.visibilityChanges).toEqual(["hide", "restore"]);
    expect(native.suspensionDepth).toBe(0);
  });

  it("balances quit suspension and listeners under StrictMode", async () => {
    act(() => root!.unmount());
    root = undefined;
    native.suspendUtilities = true;
    await mount(createPhase4Document("Strict quit"), true);
    await paste("Dirty drawing");
    saveAskToSaveBeforeQuit(true);
    await flush();
    expect(native.suspensionDepth).toBeGreaterThan(0);
    await quitButton("Cancel");
    expect(native.suspensionDepth).toBe(0);
    expect(native.promptShowing).toHaveBeenCalledTimes(1);
  });

  it.each(["clipboard", "depiction", "identity", "list identity"])(
    "prevents an already-running %s paste from changing the saved quit snapshot", async (kind) => {
      await paste("Existing drawing");
      let finishPaste: () => void = () => {};
      if (kind === "clipboard") {
        native.clipboardPending = new Promise((resolve) => {
          finishPaste = () => resolve({ types: ["text/plain"],
            textItems: [{ type: "text/plain", text: "Late clipboard text" }] });
        });
        await command("clipboard.paste");
      } else {
        const parsed = await smilesListPaste.depictSmilesForPaste("CC");
        expect(parsed).toBeDefined();
        if (kind.includes("identity")) {
          const inspect = smilesPasteIdentity.createPasteIdentityInspector();
          const wait = new Promise<void>(resolve => { finishPaste = resolve; });
          if (kind === "list identity") {
            const original = smilesPasteIdentity.verifySmilesGridEntries;
            const entries = ["CC", "CC"].map(smiles => ({ smiles, depiction: parsed!.depiction }));
            vi.spyOn(smilesListPaste, "depictSmilesListForPaste")
              .mockReturnValueOnce(Promise.resolve({ entries, skipped: 0, skippedItems: [], failures: [] }));
            vi.spyOn(smilesPasteIdentity, "verifySmilesGridEntries").mockImplementationOnce(async entries => {
              await wait;
              return original(entries, inspect);
            });
          } else {
            const original = smilesPasteIdentity.verifySmilesPaste;
            vi.spyOn(smilesListPaste, "depictSmilesForPaste").mockResolvedValueOnce(parsed);
            vi.spyOn(smilesPasteIdentity, "verifySmilesPaste")
              .mockImplementationOnce(async (depiction, smiles) => {
                await wait;
                await original(depiction, smiles, inspect);
              });
          }
        } else {
          vi.spyOn(smilesListPaste, "depictSmilesForPaste")
            .mockImplementationOnce(() => new Promise((resolve) => {
              finishPaste = () => resolve(parsed);
            }));
        }
        await paste(kind === "list identity" ? "CC\nCC" : "CC");
      }
      saveAskToSaveBeforeQuit(true);
      native.savePicker.mockResolvedValueOnce("/tmp/async-quit.chemdraft");
      await flush();
      let finishFlush: () => void = () => {};
      native.saveSession.mockImplementationOnce(() =>
        new Promise<void>(resolve => { finishFlush = resolve; }));
      await quitButton("Save");
      const saved = bridge().snapshot().document;
      await act(async () => { finishPaste(); });
      if (kind.includes("identity")) {
        await vi.waitFor(() => {
          expect(container.querySelector('[role="status"]')?.textContent)
            .toBe("Paste canceled while quitting");
        }, { timeout: 15_000 });
      }
      expect(bridge().snapshot().document).toEqual(saved);
      expect(bridge().snapshot().file.dirty).toBe(false);
      expect(native.quit).not.toHaveBeenCalled();
      await act(async () => { finishFlush(); });
      expect(native.quit).toHaveBeenCalledTimes(1);
  }, 20_000);

  it.each(["picker cancelled", "write failed"])("remains editable after quit Save is %s", async (failure) => {
    await paste("Existing drawing");
    saveAskToSaveBeforeQuit(true);
    if (failure === "write failed") {
      native.savePicker.mockResolvedValueOnce("/tmp/failing-quit.chemdraft");
      native.writeFile.mockRejectedValueOnce(new Error("Disk write refused"));
    }
    await flush();
    await quitButton("Save");
    expect(native.cancelQuit).toHaveBeenCalledWith(1);
    expect(container.querySelector('[aria-labelledby="quit-prompt-title"]')).toBeNull();
    await paste("Editable after cancelled quit");
    expect(drawnText()).toContain("Editable after cancelled quit");
    expect(bridge().snapshot().file.dirty).toBe(true);
    expect(native.quit).not.toHaveBeenCalled();
  });

  it("keeps the modal available if acknowledgement and cancel IPC both fail", async () => {
    await paste("Existing drawing");
    saveAskToSaveBeforeQuit(true);
    native.promptShowing.mockRejectedValueOnce(new Error("Acknowledgement reply lost"));
    native.cancelQuit.mockRejectedValueOnce(new Error("Cancel IPC unavailable"));
    await flush();
    expect(pendingPrompt?.prompt.title).toBe("Save changes before quitting?");
    await quitButton("Cancel");
    expect(container.querySelector('[aria-labelledby="quit-prompt-title"]')).toBeNull();
    expect(native.quit).not.toHaveBeenCalled();
  });

  it("opt-in quit with no changes flushes without a prompt", async () => {
    saveAskToSaveBeforeQuit(true);
    await flush();
    expect(native.quit).toHaveBeenCalledTimes(1);
    expect(native.promptShowing).not.toHaveBeenCalled();
  });

  it("uses the native quit question without rendering an in-window dialog", async () => {
    await paste("Dirty native prompt drawing");
    saveAskToSaveBeforeQuit(true);
    await flush();
    expect(pendingPrompt?.prompt).toMatchObject({
      title: "Save changes before quitting?", kind: "warning",
      choices: [
        { id: "save", label: "Save" },
        { id: "discard", label: "Don't Save", destructive: true },
        { id: "cancel", label: "Cancel", cancel: true }
      ]
    });
    expect(container.querySelector('[aria-labelledby="quit-prompt-title"]')).toBeNull();
    await quitButton("Cancel");
  });

  it("retains the accessible quit fallback when the native question cannot open", async () => {
    const restore = setNativePromptProvider((prompt, fallback) => fallback(prompt));
    try {
      await paste("Dirty fallback drawing");
      saveAskToSaveBeforeQuit(true);
      await flush();
      const dialog = container.querySelector('[role="dialog"][aria-modal="true"][aria-labelledby="quit-prompt-title"]')!;
      expect(dialog).not.toBeNull();
      expect(native.promptShowing).toHaveBeenCalledWith(1);
      const cancel = [...dialog.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Cancel")!;
      await act(async () => cancel.click());
      expect(container.querySelector('[aria-labelledby="quit-prompt-title"]')).toBeNull();
      expect(native.quit).not.toHaveBeenCalled();
    } finally { restore(); }
  });

  it("opt-in quit prompts for a dirty background tab and Cancel keeps it open", async () => {
    await paste("Unsaved drawing");
    await command("document.new");
    saveAskToSaveBeforeQuit(true);
    await flush();
    expect(native.promptShowing).toHaveBeenCalledTimes(1);
    expect(native.quit).not.toHaveBeenCalled();
    await quitButton("Cancel");
    expect(native.cancelQuit).toHaveBeenCalledTimes(1);
    expect(native.quit).not.toHaveBeenCalled();
    expect(container.querySelector('[aria-labelledby="quit-prompt-title"]')).toBeNull();
  });

  it("opt-in Discard flushes then quits", async () => {
    await paste("Unsaved drawing");
    saveAskToSaveBeforeQuit(true);
    await flush();
    await quitButton("Discard");
    expect(native.saveSession).toHaveBeenCalled();
    expect(native.quit).toHaveBeenCalledTimes(1);
  });

  it("opt-in Save writes every dirty tab before quitting", async () => {
    await paste("First unsaved drawing");
    await command("document.new");
    await paste("Second unsaved drawing");
    saveAskToSaveBeforeQuit(true);
    native.savePicker.mockResolvedValueOnce("/tmp/first-quit.chemdraft")
      .mockResolvedValueOnce("/tmp/second-quit.chemdraft");
    await flush();
    await quitButton("Save");
    expect(native.writeFile.mock.calls.map(([path]) => path).filter((path) => path.endsWith(".chemdraft"))).toEqual([
      "/tmp/first-quit.chemdraft", "/tmp/second-quit.chemdraft"
    ]);
    expect(native.quit).toHaveBeenCalledTimes(1);
    expect(native.cancelQuit).not.toHaveBeenCalled();
  });

  it("opt-in Save saves dirty tabs before quitting and picker cancellation stays open", async () => {
    await paste("Unsaved drawing");
    saveAskToSaveBeforeQuit(true);
    await flush();
    await quitButton("Save");
    expect(native.cancelQuit).toHaveBeenCalledTimes(1);
    expect(native.quit).not.toHaveBeenCalled();
    native.savePicker.mockResolvedValueOnce("/tmp/quit-drawing.chemdraft");
    await flush();
    await quitButton("Save");
    expect(native.writeFile).toHaveBeenCalled();
    expect(native.quit).toHaveBeenCalledTimes(1);
  });

  it("quit flush and restore round-trip three tabs, an untitled dirty drawing, and the active index", async () => {
    await open("Saved first");
    await command("document.new");
    await paste("Untitled unsaved drawing");
    await command("view.zoomIn");
    const restoredViewport = bridge().snapshot().viewport;
    const canvas = container.querySelector<HTMLElement>('[aria-label="Document workspace"]')!;
    canvas.scrollTop = 90;
    await command("document.new");
    await activate(1);
    const saved = await flush();
    expect(saved.tabs).toHaveLength(3);
    expect(saved.activeTabIndex).toBe(1);
    expect(saved.tabs![1]!.path).toBeUndefined();
    expect(saved.tabs![1]!.dirty).toBe(true);
    expect(saved.tabs![2]!.pristine).toBe(true);
    expect(native.quit).toHaveBeenCalledTimes(1);
    await remount();
    expect(tabs()).toHaveLength(3);
    expect(active()).toBe(1);
    expect(bridge().snapshot().file.dirty).toBe(true);
    expect(bridge().snapshot().viewport).toEqual(restoredViewport);
    expect(container.querySelector<HTMLElement>('[aria-label="Document workspace"]')!.scrollTop).toBe(90);
    expect(drawnText()).toContain("Untitled unsaved drawing");
    await activate(0);
    expect(bridge().snapshot().file.path).toBe("/tmp/Saved first.chemdraft");
    await activate(2);
    expect(bridge().snapshot().page.objectCount).toBe(0);
    await open("Reused restored pristine");
    expect(tabs()).toHaveLength(3);
  });

  it("retains modeless page-size editing and pending plugin proposals when activating another tab", async () => {
    await command("document.new");
    const runtime = vi.mocked(createPluginRuntime).mock.results[0]!.value;
    const proposal = {
      id: "tab-bound-review", pluginId: "test.plugin", status: "pending" as const,
      proposal: { title: "Tab A proposal", patch: { operations: [] } }
    };
    const list = vi.spyOn(runtime.host, "listProposedPatches").mockReturnValue([proposal] as never);
    const reject = vi.spyOn(runtime.host, "rejectProposedPatch").mockImplementation(() => {
      list.mockReturnValue([]);
      return { ...proposal, status: "rejected" } as never;
    });
    await command("page.setSizeCustom");
    expect(native.dialogSnapshot).toMatchObject({ dialogKind: "pageSize" });
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    await activate(0);
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(native.dialogClose).not.toHaveBeenCalled();
    expect(pendingPrompt).toBeUndefined();
    expect(reject).not.toHaveBeenCalled();
    expect(runtime.host.listProposedPatches("pending")).toEqual([proposal]);
  });

  describe("fresh-document launch preference", () => {
    it.each([false, true])("uses the launch preference %s without changing live history", async enabled => {
      const defaultViewport = bridge().snapshot().viewport;
      const previous = threeTabSession();
      previous.tabs!.forEach(tab => { tab.view!.viewport = { ...tab.view!.viewport, scale: 2, translateX: 321 }; });
      native.session = previous;
      saveStartWithFreshDocument(enabled);
      await remount();
      expect(tabs()).toHaveLength(enabled ? 1 : 3);
      expect(bridge().snapshot().document.title).toBe(enabled ? "Untitled" : "Second");
      if (enabled) {
        expect(bridge().snapshot().file).toEqual({ dirty: false });
        expect(bridge().snapshot().selection.objectIds).toEqual([]);
        expect(bridge().snapshot().viewport).toEqual(defaultViewport);
        expect(bridge().snapshot().document.pages.flatMap(p => p.objects)).toEqual([]);
        await command("edit.undo");
        expect(container.querySelector('[role="status"]')?.textContent).toContain("Nothing to undo");
      }
      await paste("Current work");
      const currentTabIndex = active();
      await command("document.new");
      await activate(currentTabIndex);
      const current = bridge().snapshot().document;
      const currentViewport = bridge().snapshot().viewport;
      const currentSelection = bridge().snapshot().selection;
      saveStartWithFreshDocument(!enabled);
      expect(bridge().snapshot().document).toEqual(current);
      expect(bridge().snapshot().viewport).toEqual(currentViewport);
      expect(bridge().snapshot().selection).toEqual(currentSelection);
      await command("edit.undo");
      expect(drawnText()).not.toContain("Current work");
      await command("edit.redo");
      expect(drawnText()).toContain("Current work");
    });

    it("keeps the old session through autosave and quit of the untouched blank, then saves new work", async () => {
      const previous = threeTabSession(); native.session = previous;
      saveStartWithFreshDocument(true); await remount();
      native.saveSession.mockClear();
      await autosave();
      await flush();
      expect(native.saveSession).not.toHaveBeenCalled();
      expect(native.quit).toHaveBeenCalledExactlyOnceWith(1);
      expect(native.session).toEqual(previous);
      await remount();
      await paste("New run work");
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 900)); });
      expect(native.saveSession).toHaveBeenCalled();
      native.savePicker.mockResolvedValueOnce("D:\\new-run.chemdraft");
      await command("document.save");
      expect(native.writeFile).toHaveBeenCalled();
      const saved = await autosave();
      expect(saved.tabs).toHaveLength(1);
      saveStartWithFreshDocument(false); await remount();
      expect(drawnText()).toContain("New run work");
      expect(bridge().snapshot().file.path).toBe("D:\\new-run.chemdraft");
    });

    it.each([[false, "MacIntel"], [true, "MacIntel"], [false, "Win32"], [true, "Win32"]] as const)("queues startup file opens and preserves later OS opens (fresh %s, %s)", async (enabled, platform) => {
      vi.stubGlobal("navigator", { platform });
      saveStartWithFreshDocument(enabled);
      let resolve!: (value: unknown) => void;
      native.load.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
      await remount();
      await act(async () => native.events.get("chemdraft://open-document")!({
        path: "/tmp/startup.chemdraft", displayName: "startup.chemdraft", contents: fileContents("Startup file")
      }));
      await act(async () => resolve(threeTabSession()));
      expect(tabs()).toHaveLength(enabled ? 1 : 4);
      expect(bridge().snapshot().document.title).toBe("Startup file");
      await act(async () => native.events.get("chemdraft://open-document")!({
        path: "/tmp/later.chemdraft", displayName: "later.chemdraft", contents: fileContents("Later OS file")
      }));
      expect(tabs()).toHaveLength(enabled ? 2 : 5);
      expect(bridge().snapshot().document.title).toBe("Later OS file");
    });

    it.each([false, true])("does not replace live drawings on invalid OS file requests (fresh %s)", async enabled => {
      saveStartWithFreshDocument(enabled); native.session = threeTabSession(); await remount();
      const before = bridge().snapshot(); const count = tabs().length;
      await act(async () => native.events.get("chemdraft://open-document")!({
        path: "/tmp/invalid.chemdraft", displayName: "invalid.chemdraft", contents: "not a document"
      }));
      expect(tabs()).toHaveLength(count);
      expect(bridge().snapshot().document).toEqual(before.document);
      expect(bridge().snapshot().file).toEqual(before.file);
      expect(container.querySelector('[role="status"]')?.textContent).toContain("Could not open invalid.chemdraft:");
    });

    it("captures opt-in before a slow read, keeps early work, and ignores a live toggle", async () => {
      saveStartWithFreshDocument(true);
      let resolve!: (value: unknown) => void;
      native.load.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
      await remount(); await paste("Early fresh work");
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 900)); });
      native.saveSession.mockClear();
      saveStartWithFreshDocument(false);
      await act(async () => resolve(threeTabSession()));
      expect(tabs()).toHaveLength(1);
      expect(drawnText()).toContain("Early fresh work");
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 900)); });
      expect(native.saveSession).toHaveBeenCalled();
      expect(parseDocumentSessionEnvelope(native.session)!.tabs).toHaveLength(1);
    });

    it.each([false, true])("keeps corrupt outer-session writes blocked (fresh %s)", async enabled => {
      saveStartWithFreshDocument(enabled);
      const raw = { version: 99, contents: "recoverable bytes" }; native.session = raw;
      await remount(); native.saveSession.mockClear();
      await paste("New work"); await autosave();
      expect(native.saveSession).not.toHaveBeenCalled(); expect(native.session).toEqual(raw);
    });

    it("keeps previously retained tabs even when their contents are now readable", async () => {
      saveStartWithFreshDocument(true);
      const previous = threeTabSession();
      const kept = { ...previous.tabs![0]!, extraRecoveryData: { keep: true } };
      previous.unrestoredTabs = [kept]; native.session = previous;
      await remount();
      expect(tabs()).toHaveLength(1);
      expect(pendingPrompt).toBeUndefined();
      await paste("Fresh work beside newly readable recovery");
      expect((await autosave()).unrestoredTabs).toEqual([kept]);
    });

    it("retains schema-valid envelopes with unreadable document contents in a fresh run", async () => {
      saveStartWithFreshDocument(true);
      const previous = threeTabSession();
      const corrupt = { ...previous.tabs![0]!, contents: "not a document", extraRecoveryData: { keep: true } };
      previous.tabs![0] = corrupt; native.session = previous;
      await remount();
      expect(tabs()).toHaveLength(1);
      expect(pendingPrompt).toBeUndefined();
      await paste("Fresh work beside recovery");
      expect((await autosave()).unrestoredTabs).toEqual([corrupt]);
    });

    it("retains unrestored tabs while skipping readable tabs and never discards automatically", async () => {
      saveStartWithFreshDocument(true);
      const previous = sessionWithUnrestoredTabs(); native.session = previous;
      await remount();
      expect(tabs()).toHaveLength(1);
      expect(bridge().snapshot().document.title).toBe("Untitled");
      expect(pendingPrompt).toBeUndefined();
      native.saveSession.mockClear(); await autosave();
      expect(native.saveSession).not.toHaveBeenCalled();
      await paste("New run with recovery");
      expect((await autosave()).unrestoredTabs).toEqual(previous.unrestoredTabs);
    });

    it.each([true, false])("shows the kept-drawings prompt only when not starting fresh (fresh %s)", async enabled => {
      saveStartWithFreshDocument(enabled);
      const previous = threeTabSession();
      const kept = { ...previous.tabs![0]!, extraRecoveryData: { keep: true } };
      const corrupt = { ...previous.tabs![1]!, contents: "not a document", extraRecoveryData: { keep: true } };
      previous.tabs![1] = corrupt; previous.unrestoredTabs = [kept]; native.session = previous;
      await remount();
      if (enabled) {
        expect(pendingPrompt).toBeUndefined();
        expect(tabs()).toHaveLength(1);
        await paste("Fresh work beside recovery");
        expect((await autosave()).unrestoredTabs).toEqual(expect.arrayContaining([kept, corrupt]));
      } else {
        expect(pendingPrompt?.prompt.title).toMatch(/didn't open/);
      }
    });
  });

  function threeTabSession() {
    return buildDocumentTabsSession(["First", "Second", "Third"].map((name) => ({
      ...buildDocumentSessionEnvelope(createNativeSavePayload(createPhase4Document(name)),
        { path: `/tmp/${name}.chemdraft`, dirty: true }, name, true),
      view: { viewport: createViewportState(), scrollLeft: 0, scrollTop: 0 }
    })), 1);
  }

  function sessionWithUnrestoredTabs(names = ["First.chemdraft", "Second.cdxml", "Third.chemdraft"]) {
    const session = threeTabSession();
    session.unrestoredTabs = names.map((displayName, index) => ({
      ...session.tabs![index % 3]!, displayName, contents: `unreadable raw document ${index}`,
      extraRecoveryData: { original: index }
    }));
    return session;
  }

  describe.each(["MacIntel", "Win32"])("kept drawings on %s", (platform) => {
    beforeEach(() => {
      vi.spyOn(window.navigator, "platform", "get").mockReturnValue(platform);
      native.suspendUtilities = true;
    });

    const expectSuspended = () => {
      expect(native.suspensionDepth).toBeGreaterThan(0);
      expect(native.visibilityChanges).toEqual(["hide"]);
      expect(container.querySelector('[role="dialog"]')).toBeNull();
    };
    const expectReleased = () => {
      expect(native.suspensionDepth).toBe(0);
      expect(native.visibilityChanges).toEqual(["hide", "restore"]);
      expect(pendingPrompt).toBeUndefined();
    };

    const startupLayout = {
      version: 1, toolsetOrder: [], userToolsets: [],
      toolsetOverrides: ["core.main", "core.art", "core.structure"].map(toolsetId => ({ toolsetId, visible: true }))
    };

    it("waits for saved toolbar layout and native window creation before suspending for the launch box", async () => {
      vi.useFakeTimers();
      native.session = sessionWithUnrestoredTabs(["Kept.chemdraft"]);
      let finishLayout!: (value: unknown) => void;
      native.loadToolsetLayout.mockImplementationOnce(() => new Promise(resolve => { finishLayout = resolve; }));
      let finishArt!: () => void;
      const openNormally = native.openToolset.getMockImplementation()!;
      native.openToolset.mockImplementation(async (id) => {
        if (id === "core.art") await new Promise<void>(resolve => { finishArt = resolve; });
        return openNormally(id);
      });
      native.openToolset.mockClear();
      await remount();
      expect(tabs()).toHaveLength(3);
      expect(native.openToolset).not.toHaveBeenCalled();
      expect(pendingPrompt).toBeUndefined();
      expect(native.visibilityChanges).toEqual([]);
      await act(async () => { await vi.advanceTimersByTimeAsync(200); });

      await act(async () => finishLayout(startupLayout));
      expect(native.openToolset).toHaveBeenCalledWith("core.main", expect.anything());
      expect(native.openToolset).toHaveBeenCalledWith("core.art", expect.anything());
      expect(pendingPrompt).toBeUndefined();
      expect(native.suspensionDepth).toBe(0);
      await act(async () => { await vi.advanceTimersByTimeAsync(200); });

      await act(async () => finishArt());
      expect(native.openToolset).toHaveBeenCalledWith("core.structure", expect.anything());
      expect(pendingPrompt?.prompt.title).toBe("1 drawing didn't open");
      expect(pendingPrompt?.prompt.message).toMatch(/^Its drawing is kept,/);
      expect(pendingPrompt?.prompt.message).not.toContain("1 drawing didn't open");
      expectSuspended();
      for (const { toolsetId } of startupLayout.toolsetOverrides) {
        expect(native.toolsetWindows.has(toolsetId)).toBe(true);
        expect(native.toolsetWindows.get(toolsetId)).toBe(false);
      }
      // Installed plugins can finish loading after the launch box has appeared. The catalog
      // refresh must not mistake the deliberately hidden windows for creation failures.
      const currentRuntime = vi.mocked(createPluginRuntime).mock.results.at(-1)!.value as DesktopPluginRuntime;
      native.openToolset.mockClear();
      await act(async () => currentRuntime.registerPlugin({
        id: "org.test.late-startup", name: "Late startup plugin", version: "0.0.1", apiVersion: "^0.1.6",
        entry: "dist/plugin.js", permissions: [], contributes: { commands: [] }
      }));
      // Keeping the box open beyond the old retry window must never activate the web fallback.
      await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
      expect(native.openToolset).not.toHaveBeenCalled();
      expect(container.querySelector(".native-shell")).not.toBeNull();
      expect(container.querySelector('[role="status"]')?.textContent).not.toContain("unavailable");
      await modalButton("Cancel");
      expectReleased();
      for (const { toolsetId } of startupLayout.toolsetOverrides) {
        expect(native.toolsetWindows.get(toolsetId)).toBe(true);
      }
      expect(container.querySelector(".native-shell")).not.toBeNull();
    });

    it("still falls back on genuine creation failure before showing the launch box", async () => {
      vi.useFakeTimers();
      native.session = sessionWithUnrestoredTabs(["Kept.chemdraft"]);
      native.loadToolsetLayout.mockResolvedValue(startupLayout);
      native.openToolset.mockRejectedValue(new Error("native window creation failed"));
      native.openToolset.mockClear();
      await remount();
      expect(pendingPrompt).toBeUndefined();
      expect(native.suspensionDepth).toBe(0);
      // Each retry uses the real reconciler, including its delay and failure verdict.
      for (let attempt = 0; attempt < 3; attempt++) {
        await act(async () => { await vi.advanceTimersByTimeAsync(220); });
      }
      expect(native.openToolset.mock.calls.filter(([id]) => id === "core.main")).toHaveLength(3);
      expect(container.querySelector(".web-shell")).not.toBeNull();
      expect(container.querySelector('[role="status"]')?.textContent).toContain("Native toolset windows unavailable; using in-window toolbars");
      expect(pendingPrompt?.prompt.title).toBe("1 drawing didn't open");
      expectSuspended();
      await modalButton("Cancel");
      expectReleased();
    });

    it.each(["layout", "list", "open"])("bounds a never-resolving %s load/IPC without blocking commands or queued opens", async (stalled) => {
      vi.useFakeTimers();
      native.session = sessionWithUnrestoredTabs(["Kept.chemdraft"]);
      native.loadToolsetLayout.mockResolvedValue(startupLayout);
      if (stalled === "layout") native.loadToolsetLayout.mockImplementationOnce(() => new Promise(() => {}));
      if (stalled === "list") native.listToolsets.mockImplementation(() => new Promise(() => {}));
      if (stalled === "open") native.openToolset.mockImplementation(() => new Promise(() => {}));
      await remount();
      await act(async () => native.events.get("chemdraft://open-document")!({
        path: "/tmp/incoming.chemdraft", displayName: "incoming.chemdraft", contents: fileContents("Incoming drawing")
      }));
      await command("document.new");
      expect(tabs()).toHaveLength(3);
      await act(async () => { await vi.advanceTimersByTimeAsync(999); });
      expect(pendingPrompt).toBeUndefined();
      expect(native.suspensionDepth).toBe(0);
      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      expect(pendingPrompt?.prompt.title).toBe("1 drawing didn't open");
      expectSuspended();
      // Timeout alone cannot establish that native windows are genuinely unavailable.
      expect(container.querySelector(".native-shell")).not.toBeNull();
      await modalButton("Cancel");
      expectReleased();
      expect(tabs()).toHaveLength(4);
      expect(bridge().snapshot().document.title).toBe("Incoming drawing");
      await command("document.new");
      expect(tabs()).toHaveLength(5);
    });

    it.each(["layout", "list", "reconciliation"])("opens the box and applies fallback when %s rejects", async (rejected) => {
      vi.useFakeTimers();
      native.session = sessionWithUnrestoredTabs(["Kept.chemdraft"]);
      native.loadToolsetLayout.mockResolvedValue(startupLayout);
      if (rejected === "layout") native.loadToolsetLayout.mockRejectedValueOnce(new Error("layout read failed"));
      else if (rejected === "list") native.listToolsets.mockRejectedValue(new Error("list IPC failed"));
      else vi.spyOn(nativePaletteReconciliation, "reconcileNativePaletteWindows")
        .mockRejectedValueOnce(new Error("reconciliation failed"));
      await remount();
      // IPC rejections take the existing three-attempt path; a layout rejection settles directly.
      await act(async () => { await vi.advanceTimersByTimeAsync(400); });
      expect(container.querySelector(".web-shell")).not.toBeNull();
      expect(pendingPrompt?.prompt.title).toBe("1 drawing didn't open");
      expectSuspended();
      await modalButton("Cancel");
      expectReleased();
      await command("document.new");
      expect(tabs()).toHaveLength(4);
    });

    it.each([
      ["layout", false], ["open", false], ["layout", true], ["open", true]
    ] as const)("handles late %s completion without a second box or false fallback (dismissed: %s)", async (late, dismissed) => {
      vi.useFakeTimers();
      native.session = sessionWithUnrestoredTabs(["Kept.chemdraft"]);
      native.loadToolsetLayout.mockResolvedValue(startupLayout);
      let finish!: () => void;
      if (late === "layout") {
        native.loadToolsetLayout.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(startupLayout); }));
      } else {
        const openNormally = native.openToolset.getMockImplementation()!;
        native.openToolset.mockImplementationOnce(async (id) => {
          await new Promise<void>(resolve => { finish = resolve; });
          return openNormally(id);
        });
      }
      await remount();
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      const firstPrompt = pendingPrompt;
      expect(firstPrompt).toBeDefined();
      expectSuspended();
      if (dismissed) await modalButton("Cancel");
      native.openToolset.mockClear();
      await act(async () => finish());
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      if (!dismissed) {
        // Finishing under suspension must defer the rest of creation until the box is dismissed.
        expect(pendingPrompt).toBe(firstPrompt);
        expect(native.openToolset).not.toHaveBeenCalled();
        await modalButton("Cancel");
      }
      expect(container.querySelector(".native-shell")).not.toBeNull();
      expectReleased();
      for (const { toolsetId } of startupLayout.toolsetOverrides) {
        expect(native.toolsetWindows.get(toolsetId)).toBe(true);
      }
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      expect(pendingPrompt).toBeUndefined();
      expect(container.querySelector(".native-shell")).not.toBeNull();
    });

    function unsupportedChildrenSession() {
      const session = threeTabSession();
      return { ...session, tabs: session.tabs!.map((tab, index) => ({
        ...tab, version: 99, contents: `${tab.contents}\r\n\t `,
        extraRecoveryData: { original: index, label: "α 🧪" }
      })) };
    }

    it("offers every version-99 child, keeps them after Cancel and relaunch, and autosaves new work", async () => {
      const raw = unsupportedChildrenSession();
      native.session = raw;
      await remount();
      expect(tabs()).toHaveLength(1);
      expect(bridge().snapshot().page.objectCount).toBe(0);
      expect(bridge().snapshot().file).toEqual({ dirty: false });
      expect(pendingPrompt?.prompt.title).toBe("3 drawings didn't open");
      for (const tab of raw.tabs) expect(pendingPrompt?.prompt.message).toContain(tab.displayName);
      expectSuspended();
      expect((await autosave()).unrestoredTabs).toEqual(raw.tabs);
      await modalButton("Cancel");
      expectReleased();
      native.saveSession.mockClear();
      await paste("Fresh work after unreadable children");
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 900)); });
      expect(native.saveSession).toHaveBeenCalled();
      const autosaved = parseDocumentSessionEnvelope(native.session)!;
      expect(autosaved.unrestoredTabs).toEqual(raw.tabs);
      expect(autosaved.tabs![0]!.contents).toContain("Fresh work after unreadable children");
      native.visibilityChanges = [];
      await remount();
      expect(pendingPrompt?.prompt.title).toBe("3 drawings didn't open");
      expect(drawnText()).toContain("Fresh work after unreadable children");
      expect((await autosave()).unrestoredTabs).toEqual(raw.tabs);
      await modalButton("Cancel");
      expectReleased();
    });

    it("saves the original contents of every version-99 child without reserializing them", async () => {
      const raw = unsupportedChildrenSession();
      native.session = raw;
      await remount();
      expect(pendingPrompt?.prompt.title).toBe("3 drawings didn't open");
      const paths = raw.tabs.map((_, index) => platform === "Win32"
        ? `C:\\rescued\\drawing-${index}.chemdraft` : `/tmp/drawing-${index}.chemdraft`);
      for (const path of paths) native.savePicker.mockResolvedValueOnce(path);
      native.writeFile.mockClear();
      await modalButton("Save Drawing…");
      expect(native.writeFile).toHaveBeenCalledTimes(3);
      raw.tabs.forEach((tab, index) => {
        expect(native.writeFile).toHaveBeenNthCalledWith(index + 1, paths[index], tab.contents);
      });
      expectReleased();
      expect((await autosave()).unrestoredTabs).toBeUndefined();
      expect(tabs()).toHaveLength(1);
      await remount();
      expect(pendingPrompt).toBeUndefined();
    });

    it("restores readable siblings while offering unsupported and malformed child envelopes", async () => {
      const session = threeTabSession();
      const unreadable = [
        { ...session.tabs![0]!, version: 99, extraRecoveryData: { original: true } },
        { ...session.tabs![2]!, dirty: "unknown", extraRecoveryData: { original: false } }
      ];
      native.session = { ...session, tabs: [unreadable[0], session.tabs![1], unreadable[1]] };
      await remount();
      expect(tabs()).toHaveLength(1);
      expect(bridge().snapshot().document.title).toBe("Second");
      expect(pendingPrompt?.prompt.title).toBe("2 drawings didn't open");
      expect((await autosave()).unrestoredTabs).toEqual(unreadable);
      await modalButton("Cancel");
      expectReleased();
    });

    it.each([false, true])("includes existing kept tabs with new unreadable children (readable sibling: %s)", async (readableSibling) => {
      const raw = unsupportedChildrenSession();
      const readable = threeTabSession().tabs![1]!;
      const children = readableSibling ? [raw.tabs[0], readable, raw.tabs[2]] : raw.tabs;
      const alreadyKept = { version: 99, displayName: "Previously kept", contents: "original\r\nα 🧪" };
      const recoverable = { ...readable, contents: fileContents("Previously kept, now readable") };
      native.session = { ...raw, tabs: children, unrestoredTabs: [alreadyKept, recoverable] };
      await remount();
      expect(tabs()).toHaveLength(readableSibling ? 2 : 1);
      expect(pendingPrompt?.prompt.title).toBe(`${readableSibling ? 3 : 4} drawings didn't open`);
      expect(pendingPrompt?.prompt.message).toContain("Previously kept");
      const expectedKept = [alreadyKept, ...children.filter(tab => tab.version === 99)];
      expect((await autosave()).unrestoredTabs).toEqual(expectedKept);
      await modalButton("Cancel");
      expectReleased();
      await activate(readableSibling ? 1 : 0);
      expect(bridge().snapshot().document.title).toBe("Previously kept, now readable");
    });

    it("offers malformed children even when no child envelope is readable", async () => {
      const session = threeTabSession();
      const children = session.tabs!.map(tab => ({ ...tab, dirty: "unknown" }));
      native.session = { ...session, tabs: children };
      await remount();
      expect(tabs()).toHaveLength(1);
      expect(pendingPrompt?.prompt.title).toBe("3 drawings didn't open");
      expect((await autosave()).unrestoredTabs).toEqual(children);
      await modalButton("Cancel");
      expectReleased();
    });

    it.each(["unknown outer version", "bad JSON"])("leaves the raw file and autosave gate unchanged for %s", async (failure) => {
      const raw = failure === "bad JSON" ? "{bad JSON" : { ...unsupportedChildrenSession(), version: 99,
        unrestoredTabs: [{ version: 99, contents: "previously kept" }] };
      native.session = raw;
      if (failure === "bad JSON") {
        // The native load rejects invalid JSON before any envelope reaches MainWindow.
        native.load.mockImplementationOnce(async () => JSON.parse(raw as string));
      }
      await remount();
      expect(pendingPrompt).toBeUndefined();
      expect(native.visibilityChanges).toEqual([]);
      expect(container.querySelector('[role="status"]')?.textContent).toContain("will not be autosaved");
      native.saveSession.mockClear();
      await paste("Drawing after unreadable outer session");
      expect(bridge().snapshot().file.dirty).toBe(true);
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 900)); });
      expect(native.saveSession).not.toHaveBeenCalled();
      expect(native.session).toEqual(raw);
      const requestId = ++native.quitId;
      await act(async () => { await native.quitFlush!("committed", requestId); });
      expect(native.saveSession).not.toHaveBeenCalled();
      expect(native.session).toEqual(raw);
      expect(native.quit).not.toHaveBeenCalledWith(requestId);
    });

    it.each(["Cancel", "Escape"])("keeps raw drawings and retries next launch after %s", async (ending) => {
      const session = sessionWithUnrestoredTabs(["Still unreadable.chemdraft"]);
      native.session = session;
      for (let launch = 0; launch < 2; launch += 1) {
        native.visibilityChanges = [];
        vi.mocked(openNativeDocument).mockClear();
        await remount();
        expect(openNativeDocument).toHaveBeenCalledWith("unreadable raw document 0");
        expect(tabs()).toHaveLength(3);
        expect(pendingPrompt?.prompt).toMatchObject({
          title: "1 drawing didn't open", kind: "warning",
          choices: [{ id: "save", label: "Save Drawing…" }, { id: "delete", label: "Delete", destructive: true },
            { id: "cancel", label: "Cancel", cancel: true }]
        });
        expect(pendingPrompt?.prompt.message).toContain("Still unreadable.chemdraft");
        expect(pendingPrompt?.prompt.message).toMatch(/^Its drawing is kept,/);
        expect(pendingPrompt?.prompt.message).not.toContain("1 drawing didn't open");
        expect(pendingPrompt?.prompt.message).toContain("Cancel keeps the drawings for the next launch.");
        expectSuspended();
        // The native layer returns the Cancel choice for Escape; its literal-label mapping is
        // also tested at the plugin message boundary in nativePrompt.test.ts.
        if (ending === "Escape") {
          const resolve = pendingPrompt!.resolve;
          const cancel = pendingPrompt!.prompt.choices.find(choice => choice.cancel)!;
          pendingPrompt = undefined;
          await act(async () => resolve(cancel.id));
        } else await modalButton("Cancel");
        expectReleased();
        await command("view.zoomIn");
        expect((await autosave()).unrestoredTabs).toEqual(session.unrestoredTabs);
      }
    });

    it("retries carried tabs and restores drawings that are now readable", async () => {
      const session = threeTabSession();
      const recovered = { ...session.tabs![0]!, displayName: "Recovered.chemdraft", contents: fileContents("Recovered") };
      session.unrestoredTabs = [recovered];
      native.session = session;
      await remount();
      expect(openNativeDocument).toHaveBeenCalledWith(recovered.contents);
      expect(tabs()).toHaveLength(4);
      expect(active()).toBe(1);
      expect(pendingPrompt).toBeUndefined();
      await activate(3);
      expect(bridge().snapshot().document.title).toBe("Recovered");
      expect((await autosave()).unrestoredTabs).toBeUndefined();
      await remount();
      expect(tabs()).toHaveLength(4);
    });

    it("keeps a future schema unchanged and opens it after its schema becomes readable", async () => {
      const drawing = createPhase4Document("Future drawing");
      const session = threeTabSession();
      session.tabs![1] = { ...session.tabs![1]!, displayName: "Future.chemdraft",
        contents: JSON.stringify({ ...drawing, schema: "chemdraft.document.v999" }) };
      native.session = session;
      await remount();
      expect(tabs()).toHaveLength(2);
      expect(pendingPrompt?.prompt.message).toContain("Future.chemdraft");
      expect(pendingPrompt?.prompt.message).toContain("saved by a newer ChemDraft");
      await modalButton("Cancel");
      const saved = await autosave();
      expect(saved.unrestoredTabs).toEqual([session.tabs![1]]);
      saved.unrestoredTabs = [{ ...session.tabs![1]!, contents: JSON.stringify(drawing) }];
      native.session = saved;
      await remount();
      expect(tabs()).toHaveLength(3);
      expect(pendingPrompt).toBeUndefined();
      await activate(2);
      expect(bridge().snapshot().document.title).toBe("Future drawing");
      expect((await autosave()).unrestoredTabs).toBeUndefined();
    });

    it("saves an unsupported envelope's exact text to the chosen path unchanged", async () => {
      const session = sessionWithUnrestoredTabs(["Recovered.chemdraft"]);
      session.unrestoredTabs = [{ version: 99, displayName: "Recovered.chemdraft", contents: "future saved format" }];
      native.session = session;
      await remount();
      native.writeFile.mockClear();
      native.savePicker.mockResolvedValueOnce(platform === "Win32" ? "C:\\rescued\\chosen-name" : "/tmp/chosen-name");
      native.writeFile.mockImplementationOnce(async () => { expectSuspended(); });
      await modalButton("Save Drawing…");
      expect(native.writeFile).toHaveBeenCalledExactlyOnceWith(
        platform === "Win32" ? "C:\\rescued\\chosen-name" : "/tmp/chosen-name", "future saved format");
      expectReleased();
      expect((await autosave()).unrestoredTabs).toBeUndefined();
      await activate(2);
      expect(container.querySelector('[role="status"]')?.textContent).not.toContain("kept for later");
      await remount();
      expect(pendingPrompt).toBeUndefined();
    });

    it("saves several raw drawings individually and removes only successful writes", async () => {
      const session = sessionWithUnrestoredTabs();
      native.session = session;
      await remount();
      expect(pendingPrompt?.prompt.title).toBe("3 drawings didn't open");
      native.writeFile.mockClear();
      native.savePicker.mockResolvedValueOnce("C:\\rescued\\First.chemdraft")
        .mockResolvedValueOnce("C:\\rescued\\Second.cdxml").mockResolvedValueOnce("C:\\rescued\\Third.chemdraft");
      native.writeFile.mockResolvedValueOnce().mockRejectedValueOnce(new Error("disk full")).mockResolvedValueOnce();
      await modalButton("Save Drawing…");
      expect(native.savePicker).toHaveBeenNthCalledWith(1, {
        title: "Save Drawing — First.chemdraft", defaultPath: "First.chemdraft",
        filters: [{ name: "Saved document", extensions: ["chemdraft"] }]
      });
      expect(native.savePicker).toHaveBeenNthCalledWith(2, expect.objectContaining({
        defaultPath: "Second.cdxml", filters: [{ name: "Saved document", extensions: ["cdxml"] }]
      }));
      expect(native.writeFile).toHaveBeenNthCalledWith(1, "C:\\rescued\\First.chemdraft", "unreadable raw document 0");
      expect(native.writeFile).toHaveBeenNthCalledWith(2, "C:\\rescued\\Second.cdxml", "unreadable raw document 1");
      expect((await autosave()).unrestoredTabs).toEqual([session.unrestoredTabs![1]]);
      expect(pendingPrompt?.prompt.message).toContain("Second.cdxml: disk full");
      expect(pendingPrompt?.prompt.title).toBe("1 drawing didn't open");
      expectSuspended();
      await modalButton("Cancel");
      expectReleased();
      await remount();
      expect((await autosave()).unrestoredTabs).toEqual([session.unrestoredTabs![1]]);
      expect(pendingPrompt).toBeDefined();
    });

    it.each([0, 1])("keeps pending, canceled and unattempted drawings (saved before cancellation: %s)", async (saved) => {
      const session = sessionWithUnrestoredTabs();
      native.session = session;
      await remount();
      let finishWrite!: () => void;
      native.writeFile.mockClear();
      if (saved) {
        native.savePicker.mockResolvedValueOnce("/tmp/rescued.chemdraft").mockResolvedValueOnce(null);
        native.writeFile.mockImplementationOnce(() => new Promise((resolve) => { finishWrite = resolve; }));
      }
      await modalButton("Save Drawing…");
      if (saved) {
        expect((await autosave()).unrestoredTabs).toEqual(session.unrestoredTabs);
        expectSuspended();
        await command("document.new");
        expect(tabs()).toHaveLength(3);
        await act(async () => finishWrite());
      }
      expect(native.writeFile).toHaveBeenCalledTimes(saved);
      expect((await autosave()).unrestoredTabs).toEqual(session.unrestoredTabs!.slice(saved));
      expect(pendingPrompt?.prompt.message).toContain(`Saved ${saved} ${saved === 1 ? "drawing" : "drawings"}; ${3 - saved} kept for later (save canceled)`);
      expectSuspended();
      await modalButton("Cancel");
      expectReleased();
    });

    it.each(["Delete", "Cancel", "Escape"])("requires a second native confirmation before deleting (%s)", async (ending) => {
      const session = sessionWithUnrestoredTabs(["Alpha.chemdraft", "Beta.chemdraft"]);
      native.session = session;
      await remount();
      await modalButton("Delete");
      expect(pendingPrompt?.prompt).toMatchObject({
        title: "Delete the kept drawing?", kind: "warning",
        choices: [{ id: "delete", label: "Delete", destructive: true }, { id: "cancel", label: "Cancel", cancel: true }]
      });
      expect(pendingPrompt?.prompt.message).toContain("This cannot be undone.");
      expect(pendingPrompt?.prompt.message).toContain("Alpha.chemdraft");
      expect(pendingPrompt?.prompt.message).toContain("Beta.chemdraft");
      expect((await autosave()).unrestoredTabs).toEqual(session.unrestoredTabs);
      expectSuspended();
      await modalButton(ending === "Escape" ? "Cancel" : ending);
      const confirmed = ending === "Delete";
      expect((await autosave()).unrestoredTabs).toEqual(confirmed ? undefined : session.unrestoredTabs);
      if (!confirmed) {
        expect(pendingPrompt?.prompt.title).toBe("2 drawings didn't open");
        expectSuspended();
        await modalButton("Cancel");
      }
      expectReleased();
      await activate(2);
      expect(container.querySelector('[role="status"]')?.textContent.includes("kept for later")).toBe(!confirmed);
      await remount();
      expect((await autosave()).unrestoredTabs).toEqual(confirmed ? undefined : session.unrestoredTabs);
      expect(pendingPrompt === undefined).toBe(confirmed);
    });

    it("returns to the native prompt after a save panel fails", async () => {
      const session = sessionWithUnrestoredTabs(["Kept.chemdraft"]);
      native.session = session;
      await remount();
      native.savePicker.mockRejectedValueOnce(new Error("panel failed"));
      await modalButton("Save Drawing…");
      expect(pendingPrompt?.prompt.message).toContain("Kept.chemdraft: panel failed");
      expect((await autosave()).unrestoredTabs).toEqual(session.unrestoredTabs);
      expectSuspended();
      await modalButton("Cancel");
      expectReleased();
    });

    it("keeps drawings without an in-app fallback when native prompting fails", async () => {
      const session = sessionWithUnrestoredTabs();
      native.session = session;
      const restoreFailureProvider = setNativePromptProvider(async (prompt, fallback) => fallback(prompt));
      try {
        await remount();
        expectReleased();
        expect(container.querySelector('[role="dialog"]')).toBeNull();
        expect((await autosave()).unrestoredTabs).toEqual(session.unrestoredTabs);
      } finally { restoreFailureProvider(); }
    });

    it("retains kept drawings when persisting confirmed deletion fails", async () => {
      const session = sessionWithUnrestoredTabs();
      native.session = session;
      await remount();
      await modalButton("Delete");
      native.saveSession.mockRejectedValueOnce(new Error("session write refused"));
      await modalButton("Delete");
      expect(pendingPrompt?.prompt.message).toContain("Delete failed; the drawings are kept for later: session write refused");
      expect((await autosave()).unrestoredTabs).toEqual(session.unrestoredTabs);
      expectSuspended();
      await modalButton("Cancel");
      expectReleased();
    });

    it("carries every raw tab when all document payloads fail", async () => {
      const raw = { ...threeTabSession(), tabs: threeTabSession().tabs!.map(tab => ({ ...tab, contents: "corrupt" })) };
      native.session = raw;
      await remount();
      expect(tabs()).toHaveLength(1);
      expect(pendingPrompt?.prompt.title).toBe("3 drawings didn't open");
      expect((await autosave()).unrestoredTabs).toEqual(raw.tabs);
      await modalButton("Delete");
      await modalButton("Delete");
      expect((await autosave()).unrestoredTabs).toBeUndefined();
      expectReleased();
    });

    it("queues OS open-with until the launch prompt ends", async () => {
      native.session = sessionWithUnrestoredTabs();
      await remount();
      await act(async () => native.events.get("chemdraft://open-document")!({
        path: "/tmp/incoming.chemdraft", displayName: "incoming.chemdraft", contents: fileContents("Incoming drawing")
      }));
      expect(tabs()).toHaveLength(3);
      await modalButton("Cancel");
      expect(tabs()).toHaveLength(4);
      expect(bridge().snapshot().document.title).toBe("Incoming drawing");
    });

    it("does not register retired menu commands or prompt on a clean launch", async () => {
      await remount();
      expect(pendingPrompt).toBeUndefined();
      for (const id of ["document.saveUnrestoredTabs", "document.discardUnrestoredTabs"]) {
        expect(runtime().host.commands.has(id)).toBe(false);
      }
      expect(native.savePicker).not.toHaveBeenCalled();
    });
  });

  it("restores all three tabs despite negative scroll or malformed cosmetic data", async () => {
    const session = threeTabSession();
    session.tabs![1]!.view!.scrollTop = -3;
    session.tabs![2]!.openWarnings = { warnings: "bad" } as never;
    native.session = session;
    await remount();
    expect(tabs()).toHaveLength(3);
    expect(active()).toBe(1);
    expect(container.querySelector<HTMLElement>('[aria-label="Document workspace"]')!.scrollTop).toBe(0);
    await activate(2);
    expect(bridge().snapshot().document.title).toBe("Third");
  });

  it("skips a corrupt active tab, reports it, and preserves its raw envelope on every autosave", async () => {
    const session = threeTabSession();
    const corrupt = { ...session.tabs![1]!, contents: "unreadable document", extraRecoveryData: { original: [1, 2, 3] } };
    session.tabs![1] = corrupt;
    let finishRead!: (value: unknown) => void;
    native.load.mockImplementationOnce(() => new Promise((resolve) => { finishRead = resolve; }));
    await remount();
    await act(async () => finishRead(session));
    expect(tabs()).toHaveLength(2);
    expect(bridge().snapshot().document.title).toBe("First");
    expect(container.querySelector('[role="status"]')?.textContent).toContain("1 drawing is kept for later");
    const saved = await autosave();
    expect(saved.unrestoredTabs).toEqual([corrupt]);
    expect(saved.tabs!.map((tab) => tab.displayName)).toEqual(["First.chemdraft", "Third.chemdraft"]);
    await remount();
    expect(tabs()).toHaveLength(2);
    await command("view.zoomIn");
    expect((await autosave()).unrestoredTabs).toEqual([corrupt]);
  });

  it("never overwrites a wholly unreadable session envelope", async () => {
    const raw = { version: 99, recoverMe: true };
    native.session = raw;
    await remount();
    native.saveSession.mockClear();
    expect(container.querySelector('[role="status"]')?.textContent).toContain("will not be autosaved");
    await paste("Drawing after failed restore");
    await autosave();
    expect(native.saveSession).not.toHaveBeenCalled();
    expect(native.session).toEqual(raw);
  });

  it("neither restores nor announces a sole pristine blank Untitled tab", async () => {
    const saved = await autosave();
    expect(saved.tabs).toHaveLength(1);
    expect(saved.tabs![0]!.pristine).toBe(true);
    await remount();
    expect(tabs()).toHaveLength(1);
    expect(bridge().snapshot().document.title).toBe("Untitled");
    expect(container.querySelector('[role="status"]')?.textContent).not.toContain("Restored last session");
    // A clean no-restore read still permits later autosaves.
    native.saveSession.mockClear();
    await paste("Fresh drawing");
    await autosave();
    expect(native.saveSession).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])("tab x queues OS open-with so Save writes the prompted drawing (multiple: %s)", async (multiple) => {
    if (multiple) {
      await paste("Original prompted drawing");
      await command("document.new");
    }
    await paste("Drawing being closed");
    await closeTab();
    await act(async () => native.events.get("chemdraft://open-document")!({
      path: "/tmp/incoming.chemdraft", displayName: "incoming.chemdraft", contents: fileContents("Incoming drawing")
    }));
    expect(active()).toBe(multiple ? 1 : 0);
    expect(drawnText()).toContain("Drawing being closed");
    native.savePicker.mockResolvedValueOnce("/tmp/closed.chemdraft");
    await modalButton("Save");
    expect(native.writeFile.mock.calls.at(-1)![0]).toBe("/tmp/closed.chemdraft");
    expect(native.writeFile.mock.calls.at(-1)![1]).toContain("Drawing being closed");
    expect(bridge().snapshot().document.title).toBe("Incoming drawing");
    expect(tabs()).toHaveLength(multiple ? 2 : 1);
    if (multiple) {
      await activate(0);
      expect(drawnText()).toContain("Original prompted drawing");
    }
  });

  it("zoom autosave keeps views current without serializing unchanged foreground or background tabs", async () => {
    await open("Background");
    await open("Foreground");
    await autosave();
    sessionSerializations.count = 0;
    await command("view.zoomIn");
    const view = bridge().snapshot().viewport;
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 900)); });
    expect(sessionSerializations.count).toBe(0);
    expect(parseDocumentSessionEnvelope(native.session)!.tabs![1]!.view!.viewport).toEqual(view);
    await paste("Changed foreground");
    await autosave();
    expect(sessionSerializations.count).toBe(1);
  });

  it.each(["switch", "close"])("cancels a live art drag before tab %s, and ignores its late pointer release", async (action) => {
    const drawing = createPhase4Document("Drag source");
    drawing.pages[0]!.objects = [{
      id: "drag-rect", type: "graphic", graphicKind: "rect", x: 100, y: 100, width: 80, height: 50,
      rotation: 0, style: {}, data: {}
    }];
    drawing.selection.objectIds = ["drag-rect"];
    act(() => root!.unmount());
    container.innerHTML = "";
    await mount(drawing);
    await command("document.new");
    const other = bridge().snapshot().document;
    await activate(0);
    const start = bridge().snapshot().document;
    const page = container.querySelector<HTMLElement>(".page")!;
    page.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 816, bottom: 1056,
      width: 816, height: 1056, toJSON: () => ({}) });
    page.hasPointerCapture = () => false;
    page.setPointerCapture = () => undefined;
    page.releasePointerCapture = () => undefined;
    const handle = container.querySelector('[data-object-resize-corner="bottom-right"]')!;
    expect(handle).not.toBeNull();
    async function pointer(target: Element, type: string, x: number, y: number) {
      const event = new MouseEvent(type, { button: 0, buttons: 1, clientX: x, clientY: y, bubbles: true, cancelable: true });
      Object.defineProperty(event, "pointerId", { value: 7 });
      await act(async () => target.dispatchEvent(event));
    }
    await pointer(handle, "pointerdown", 180, 150);
    await pointer(page, "pointermove", 230, 180);
    if (action === "switch") await key();
    else await closeTab();
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(pendingPrompt).toBeUndefined();
    expect(active()).toBe(action === "switch" ? 1 : 0);
    await pointer(page, "pointerup", 230, 180);
    expect(bridge().snapshot().document).toEqual(other);
    await command("edit.undo");
    expect(bridge().snapshot().document).toEqual(other);
    if (action === "switch") {
      await activate(0);
      expect(bridge().snapshot().document).toEqual(start);
    }
  });

  it.each(["rotation", "resize"])("cancels a typed %s on Ctrl+Tab before Escape or Enter can affect the next document", async (kind) => {
    const drawing = createPhase4Document("Tab A");
    drawing.pages[0]!.objects = [{
      id: "rect-a", type: "graphic", graphicKind: "rect", x: 100, y: 100, width: 80, height: 50,
      rotation: 0, style: {}, data: {}
    }];
    drawing.selection.objectIds = ["rect-a"];
    act(() => root!.unmount());
    container.innerHTML = "";
    await mount(drawing);
    await command("document.new");
    const before = bridge().snapshot();
    await activate(0);
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift", shiftKey: true, bubbles: true })));
    const handle = container.querySelector(kind === "rotation"
      ? '[data-selection-rotate-handle="true"]' : '[data-object-resize-corner]');
    expect(handle).not.toBeNull();
    await act(async () => handle!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
    const input = container.querySelector<HTMLInputElement>(kind === "rotation"
      ? '[aria-label="Z rotation degrees"]' : '[aria-label="X stretch percent"]');
    expect(input).not.toBeNull();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, kind === "rotation" ? "25" : "125");
      input!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => input!.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", ctrlKey: true, bubbles: true, cancelable: true })));
    expect(active()).toBe(1);
    expect(container.querySelector('[data-rotation-input-popover]')).toBeNull();
    expect(container.querySelector('[data-scale-input-popover]')).toBeNull();
    for (const key of ["Escape", "Enter"]) {
      await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));
    }
    expect(bridge().snapshot().document).toEqual(before.document);
    await command("edit.undo");
    expect(bridge().snapshot().document).toEqual(before.document);
    expect(container.querySelector('[role="status"]')?.textContent).toContain("Nothing to undo");
    await activate(0);
    expect(bridge().snapshot().document.pages[0]!.objects[0]!.rotation).toBe(0);
  });

  it("an old single-document session restores as one tab with its dirty state", async () => {
    native.session = buildDocumentSessionEnvelope(createNativeSavePayload(createPhase4Document("Legacy session")),
      { path: "/tmp/legacy.chemdraft", dirty: true }, "legacy.chemdraft", true);
    await remount();
    expect(tabs()).toHaveLength(1);
    expect(bridge().snapshot().document.title).toBe("Legacy session");
    expect(bridge().snapshot().file).toMatchObject({ path: "/tmp/legacy.chemdraft", dirty: true });
  });

  it("a cold-start OS open waits for every session tab, then activates the already-open file", async () => {
    const oldTab = buildDocumentSessionEnvelope(createNativeSavePayload(createPhase4Document("Session drawing")),
      { path: "/tmp/existing.chemdraft", dirty: true }, "existing.chemdraft", true);
    const untitled = buildDocumentSessionEnvelope(createNativeSavePayload(createPhase4Document("Untitled")),
      { dirty: false }, "Untitled", true);
    let resolveRead!: (value: unknown) => void;
    native.load.mockImplementationOnce(() => new Promise((resolve) => { resolveRead = resolve; }));
    await remount();
    await act(async () => native.events.get("chemdraft://open-document")!({
      path: "/tmp/existing.chemdraft", displayName: "existing.chemdraft", contents: fileContents("Disk drawing")
    }));
    expect(bridge().snapshot().document.title).toBe("Untitled");
    await act(async () => resolveRead(buildDocumentTabsSession([oldTab, untitled], 1)));
    expect(tabs()).toHaveLength(2);
    expect(active()).toBe(0);
    expect(bridge().snapshot().document.title).toBe("Session drawing");
    expect(bridge().snapshot().file.dirty).toBe(true);
    expect((await autosave()).tabs).toHaveLength(2);
  });

  it("edits made during a slow session read remain active while the old tabs are restored", async () => {
    const previous = buildDocumentSessionEnvelope(createNativeSavePayload(createPhase4Document("Previous drawing")),
      { path: "/tmp/previous.chemdraft", dirty: true }, "previous.chemdraft", true);
    let resolveRead!: (value: unknown) => void;
    native.load.mockImplementationOnce(() => new Promise((resolve) => { resolveRead = resolve; }));
    await remount();
    await paste("Early drawing must survive");
    await act(async () => resolveRead(previous));
    expect(tabs()).toHaveLength(2);
    expect(active()).toBe(0);
    expect(drawnText()).toContain("Early drawing must survive");
    await activate(1);
    expect(bridge().snapshot().document.title).toBe("Previous drawing");
    expect(bridge().snapshot().file.dirty).toBe(true);
  });

  it("does not autosave over a session whose read failed", async () => {
    native.load.mockRejectedValueOnce(new Error("unreadable session"));
    await remount();
    native.saveSession.mockClear();
    await paste("Work after failed read");
    await command("document.new");
    await autosave();
    expect(native.saveSession).not.toHaveBeenCalled();
  });

  it("creates one plugin runtime across switches, with callbacks and agent snapshot following the active document", async () => {
    const options = vi.mocked(createPluginRuntime).mock.calls[0]![0]!;
    await paste("Plugin first drawing");
    const firstDocument = options.getActiveDocument!();
    await command("document.new");
    expect(options.getActiveDocument!()).not.toBe(firstDocument);
    await paste("Plugin second drawing");
    await activate(0);
    expect(options.getActiveDocument!()).toBe(firstDocument);
    expect(bridge().snapshot().document).toEqual(firstDocument);
    expect(createPluginRuntime).toHaveBeenCalledTimes(1);
  });

  it("keeps the worktree label in the active document's web title", async () => {
    await open("Title first");
    await open("Title second");
    expect(document.title).toContain("Title second.chemdraft");
    expect(document.title).toContain("test");
    await activate(0);
    expect(document.title).toContain("Title first.chemdraft");
  });
});
