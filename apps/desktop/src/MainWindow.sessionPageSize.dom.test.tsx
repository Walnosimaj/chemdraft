// @vitest-environment jsdom
// Pins what a desktop Page Size apply does while a canvas session is open: a session that blocks
// writes refuses it (accepted, then error, no close); once that session ends, or for a session
// that does not block writes, it applies with one close and its full undo history.
import { act, createElement, StrictMode } from "react";
import { setNativePromptProvider, type NativePromptOptions } from "./nativePrompt";
import type { ShortcutPlatform } from "@chemdraft/shortcut-engine";
import { posix, win32 } from "node:path";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { applyPatches, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import { MainWindow } from "./MainWindow";
import { applyNativeTemplateToolAtPoint, createNativeSingleBondMolecule, createPhase4Document, insertNativeTextObject,
  selectDocumentObjects } from "./documentWorkflow";
import type { DesktopPreferences } from "./desktopPreferences";
import type { TourMode } from "./tour/tourState";
import { saveAskToSaveBeforeQuit } from "./quitSettings";
import { MemoryStorage } from "./testSupport/memoryStorage";
import { DOM_COMMAND_EVENT, PALETTE_COMMAND_COMMIT_EVENT, PALETTE_COMMAND_PREVIEW_EVENT, setToolbarsMenu,
  type QuitFlushPhase, type ToolsetWindowState } from "./window-manager";
import { broadcastAnalysisWindowSnapshot, respondToProposalDecision } from "./plugins/panelBridge";
import { inspectStructureOffThread } from "./depiction2d/identityClient";
import { moleculeStructureBondColorCommandId } from "./commands";
import type { ChemDraftAgentBridge } from "./agentBridge";
import type { DialogMessage } from "./dialogs/dialogProtocol";
import type { DialogDelivery } from "./dialogs/dialogTransport";
import { chemistryOf, expectSameChemistry } from "./testSupport/sessionAssertions";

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
  dialogWindowLabel: undefined as string | undefined,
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
  open: async (snapshot: DialogMessage) => { native.dialogSnapshot = snapshot; native.dialogWindowLabel = "fixture-window"; return { hostId: "opaque", windowLabel: native.dialogWindowLabel }; },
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

describe.each(["macos", "windows", "linux"] as const)("Page Size while a canvas session is open on %s", platform => {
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
    native.dialogWindowLabel = undefined;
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

  afterEach(async () => {
    restorePromptProvider();
    await act(async () => root?.unmount());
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
  async function pageSizeMessage(type: "ready" | "action", data: unknown) {
    const requestId = crypto.randomUUID();
    await act(async () => { native.dialogListener!({ senderWindowId: native.dialogWindowLabel!, windowLabel: native.dialogWindowLabel!,
      message: { ...native.dialogSnapshot!, type, data, requestId } }); });
    return requestId;
  }

  const ERROR = "Error: Finish the current drawing gesture, then apply the page size again.";
  const apply = { action: "apply", width: 200, height: 300, unit: "mm" } as const;
  const status = () => container.querySelector('[role="status"]')?.textContent;
  /** The `data` of every result published for one request id, in order. */
  function results(requestId: string) {
    return native.dialogPublish.mock.calls.map(([, message]) => message as DialogMessage)
      .filter(message => message.requestId === requestId).map(message => message.data);
  }
  /** Lets the coordinator's unawaited `receive` run, without timers, until `done` holds. */
  async function drain(done: () => boolean) {
    for (let round = 0; round < 50 && !done(); round += 1) {
      await act(async () => { await Promise.resolve(); });
    }
    expect(done()).toBe(true);
  }
  function reading() {
    const snapshot = bridge().snapshot();
    return structuredClone({ document: snapshot.document, dirty: snapshot.file.dirty, selection: snapshot.selection, status: status() });
  }
  const terminal = (requestId: string) => () => results(requestId)
    .some(data => (data as { status?: string }).status === "error" || (data as { status?: string }).status === "applied");

  async function openPageSize() {
    await command("page.setSizeCustom");
    expect(native.dialogSnapshot).toMatchObject({ dialogKind: "pageSize", documentTabId: "initial" });
    await pageSizeMessage("ready", {});
  }
  /** Takes the reading just before the apply and returns it with the apply's request id. */
  async function applyPageSize() {
    const before = reading();
    native.dialogPublish.mockClear();
    const id = await pageSizeMessage("action", apply);
    await drain(terminal(id));
    return { before, id };
  }
  async function expectRefused(clone: ChemDraftDocument, sessionOpen: () => void) {
    const { before, id } = await applyPageSize();
    expect(results(id)).toEqual([{ status: "accepted" }, { status: "error", error: ERROR }]);
    const after = reading();
    expect(after).toEqual(before);
    expect(after.document.pages[0]!.layout).toEqual(before.document.pages[0]!.layout);
    sessionOpen();
    expect(native.dialogClose).not.toHaveBeenCalled();
    expectSameChemistry(after.document, clone);
  }
  async function expectApplied(clone: ChemDraftDocument) {
    const { before, id } = await applyPageSize();
    expect(results(id)).toEqual([{ status: "accepted" }, { status: "applied" }]);
    await drain(() => native.dialogClose.mock.calls.length > 0);
    expect(native.dialogClose).toHaveBeenCalledExactlyOnceWith("opaque", "apply");
    const written = reading();
    expect(written.document.pages[0]!.layout).toMatchObject({ presetId: "custom", sourceWidth: 200, sourceHeight: 300, sourceUnit: "mm" });
    expect(written.status).toBe("Page size: custom 200 × 300 mm");
    expect(written.dirty).toBe(true);
    expectSameChemistry(written.document, clone);
    // Nothing else in the drawing changed: only page 0's size fields and the document's updatedAt.
    const page = written.document.pages[0]!;
    const expected = structuredClone(before.document);
    expected.pages[0] = { ...expected.pages[0]!, layout: page.layout, width: page.width, height: page.height, margin: page.margin };
    expected.updatedAt = written.document.updatedAt;
    expect(written.document).toEqual(expected);
    return { before, written };
  }
  /** Undo and Redo through the page size and the session's own entry, both ends of the history included. */
  async function expectHistory(clone: ChemDraftDocument, mounted: ChemDraftDocument, before: ReturnType<typeof reading>,
    written: ReturnType<typeof reading>, session: { undo: string; redo: string; undone?: ChemDraftDocument; atBefore?: () => void }) {
    const document = () => reading().document;
    await command("edit.undo");
    expect(status()).toBe("Undid Set Custom Page Size");
    expect(document()).toEqual(before.document);
    session.atBefore?.();
    expectSameChemistry(document(), clone);
    await command("edit.undo");
    expect(status()).toBe(session.undo);
    expect(document()).toEqual(session.undone ?? mounted);
    expectSameChemistry(document(), clone);
    await command("edit.undo");
    expect(status()).toBe("Nothing to undo");
    expect(document()).toEqual(session.undone ?? mounted);
    expectSameChemistry(document(), clone);
    await command("edit.redo");
    expect(status()).toBe(session.redo);
    expectSameChemistry(document(), clone);
    await command("edit.redo");
    expect(status()).toBe("Redid Set Custom Page Size");
    expect(document()).toEqual(written.document);
    expectSameChemistry(document(), clone);
    await command("edit.redo");
    expect(status()).toBe("Nothing to redo");
    expect(document()).toEqual(written.document);
    expectSameChemistry(document(), clone);
  }
  const molecules = (document: ChemDraftDocument) => document.pages[0]!.objects
    .filter((object): object is MoleculeObject => object.type === "molecule");

  it("typed entry: Page Size is refused, then applies after Submit", async () => {
    const fixture = applyNativeTemplateToolAtPoint(createPhase4Document("Untitled"), { x: 200, y: 260 }, "benzene");
    const clone = structuredClone(fixture);
    await mount(fixture, false, platform);
    const mounted = reading().document;
    expect(molecules(mounted)).toHaveLength(1);
    const moleculeId = molecules(mounted)[0]!.id;
    expect(chemistryOf(mounted).moleculeIds).toEqual([moleculeId]);
    const rotation = (document: ChemDraftDocument) => {
      const transform = molecules(document).find(object => object.id === moleculeId)!.transform;
      expect(transform).toBeDefined();
      return transform!.rotationDegrees;
    };
    expect(rotation(mounted)).toBe(0);
    await openPageSize();
    await command("layout.rotateMolecule");
    const input = container.querySelector<HTMLInputElement>('[aria-label="Z rotation degrees"]');
    expect(input).not.toBeNull();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "45");
      input!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const popover = () => container.querySelector("[data-rotation-input-popover]");
    expect(popover()).not.toBeNull();
    expect(reading().document).not.toEqual(mounted);
    await expectRefused(clone, () => expect(popover()).not.toBeNull());
    await act(async () => { popover()!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(popover()).toBeNull();
    const { before, written } = await expectApplied(clone);
    expect(rotation(before.document)).toBe(45);
    await expectHistory(clone, mounted, before, written, {
      undo: "Undid Rotate molecule", redo: "Redid Rotate molecule",
      atBefore: () => expect(rotation(reading().document)).toBe(45)
    });
    expect(rotation(mounted)).toBe(0);
  });

  it("palette preview: Page Size is refused, then applies after the commit", async () => {
    let fixture = createPhase4Document("Untitled");
    const molecule = createNativeSingleBondMolecule(fixture, { x: 100, y: 100 });
    molecule.style.bondColor = "#000000";
    fixture = applyPatches(fixture, [{ op: "addObject", pageId: fixture.pages[0]!.id, object: molecule }]);
    fixture = selectDocumentObjects(fixture, fixture.pages[0]!.id, [molecule.id]);
    const clone = structuredClone(fixture);
    await mount(fixture, false, platform);
    const mounted = reading().document;
    const bondColor = (document: ChemDraftDocument) => molecules(document).find(object => object.id === molecule.id)!.style.bondColor;
    expect(bondColor(mounted)).toBe("#000000");
    expect(chemistryOf(mounted).moleculeIds).toEqual([molecule.id]);
    const palette = async (event: string) => {
      await act(async () => window.dispatchEvent(new CustomEvent(event, { detail: { commandId: moleculeStructureBondColorCommandId("#0000ff") } })));
    };
    await openPageSize();
    await palette(PALETTE_COMMAND_PREVIEW_EVENT);
    expect(bondColor(reading().document)).toBe("#0000ff");
    await expectRefused(clone, () => expect(bondColor(reading().document)).toBe("#0000ff"));
    await palette(PALETTE_COMMAND_COMMIT_EVENT);
    expect(bondColor(reading().document)).toBe("#0000ff");
    expect(status()).toBe("Updated bond color for 1 molecule");
    const { before, written } = await expectApplied(clone);
    expect(bondColor(before.document)).toBe("#0000ff");
    await expectHistory(clone, mounted, before, written, {
      undo: "Undid Updated bond color for 1 molecule", redo: "Redid Updated bond color for 1 molecule",
      atBefore: () => expect(bondColor(reading().document)).toBe("#0000ff")
    });
  });

  it("open text box: Page Size applies at once", async () => {
    const fixture = insertNativeTextObject(createPhase4Document("Untitled"), { x: 220, y: 180 }, "Resize me");
    const clone = structuredClone(fixture);
    await mount(fixture, false, platform);
    const pretyping = reading().document;
    const textObject = pretyping.pages[0]!.objects.find(object => object.type === "text" && object.text === "Resize me");
    expect(textObject).toBeDefined();
    await openPageSize();
    await command("tool.text");
    const glyph = container.querySelector(`[data-page-svg-object-visual="${textObject!.id}"] text`);
    expect(glyph).not.toBeNull();
    await act(async () => { glyph!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, detail: 2 })); });
    const editor = () => container.querySelector<HTMLTextAreaElement>(".text-object-editor");
    expect(editor()).not.toBeNull();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(editor(), "Resize me 2");
      editor()!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const typed = reading().document;
    const text = (document: ChemDraftDocument) => document.pages[0]!.objects.find(object => object.id === textObject!.id);
    expect(text(typed)).toMatchObject({ type: "text", text: "Resize me 2" });
    const { before, written } = await expectApplied(clone);
    expect(editor()).not.toBeNull();
    expect(editor()!.value).toBe("Resize me 2");
    await command("tool.select");
    await expectHistory(clone, pretyping, before, written, {
      undo: "Undid Edit Text", redo: "Redid Edit Text", undone: pretyping,
      atBefore: () => expect(reading().document).toEqual(typed)
    });
  });
});
