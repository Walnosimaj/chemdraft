// @vitest-environment jsdom
// The unsaved marker after Undo and Redo: stepping back to the drawing last saved (or opened) clears it, and
// stepping away from that drawing sets it. Everything goes through the real command events.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MainWindow } from "./MainWindow";
import { DOM_COMMAND_EVENT } from "./window-manager";
import { serializeDocument } from "@chemdraft/chem-core";
import { createNativeSavePayload, createPhase4Document, insertNativeSingleBondMolecule } from "./documentWorkflow";
import { buildDocumentSessionEnvelope, buildDocumentTabsSession } from "./documentSession";
import { saveStartWithFreshDocument } from "./startupSettings";
import { MemoryStorage } from "./testSupport/memoryStorage";

const native = vi.hoisted(() => ({
  desktop: true,
  session: undefined as unknown,
  writeFile: vi.fn<(path: string, contents: string) => Promise<void>>(),
  readFile: vi.fn<(path: string) => Promise<Uint8Array>>(),
  picker: vi.fn<() => Promise<string | string[] | null>>()
}));
vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("@scena/react-ruler", () => ({ default: () => <canvas /> }));
vi.mock("./window-manager", async original => ({
  ...await original<typeof import("./window-manager")>(),
  isDesktopRuntime: () => native.desktop,
  loadDocumentSession: async () => native.session,
  saveDocumentSession: async () => {},
  loadToolsetLayoutState: async () => undefined,
  listToolsetWindowStates: async () => [],
  setToolbarsMenu: async () => {}
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: native.picker, save: async () => "/tmp/undo-dirty.chemdraft" }));
vi.mock("@tauri-apps/plugin-fs", async original => ({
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

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe.each(["macos", "windows"] as const)("unsaved marker on Undo and Redo (%s)", platform => {
  let container: HTMLDivElement, root: Root;
  const snapshot = () => window.__CHEMDRAFT_AGENT__!.snapshot();
  const dirty = () => snapshot().file.dirty;
  const moleculeX = () => {
    const molecule = snapshot().document.pages[0].objects.find(object => object.type === "molecule");
    return molecule?.type === "molecule" ? molecule.atoms.map(atom => Math.round(atom.x * 1000)) : [];
  };
  async function command(commandId: string) {
    await act(async () => { window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } })); });
  }
  const drawing = () => insertNativeSingleBondMolecule(createPhase4Document("Undo dirty"), { x: 200, y: 300 });
  async function mount(initialDocument = drawing()) {
    await act(async () => root.render(<MainWindow initialDocument={initialDocument} initialActiveToolCommandId="tool.select"
      initialPaletteMode="hidden" initialCrosshairsVisible={false} initialRulersVisible={false} nativePalette shortcutPlatform={platform} />));
  }
  /** A real, undoable edit that changes the drawing: mirrors the selected molecule. */
  async function edit() {
    const before = moleculeX();
    await command("edit.selectAll");
    await command("layout.flipHorizontal");
    expect(moleculeX(), "the edit changed the drawing").not.toEqual(before);
  }

  beforeEach(() => {
    vi.stubGlobal("localStorage", new MemoryStorage());
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    window.history.replaceState(null, "", "/?agentBridge=1");
    container = document.createElement("div"); document.body.append(container); root = createRoot(container);
    native.writeFile.mockReset(); native.readFile.mockReset(); native.picker.mockReset();
    native.desktop = true; native.session = undefined;
  });
  afterEach(async () => {
    await act(async () => root.unmount()); container.remove();
    vi.restoreAllMocks(); vi.unstubAllGlobals();
    window.history.replaceState(null, "", "/"); delete window.__CHEMDRAFT_AGENT__;
  });

  it("save, edit, Undo is clean; Redo is unsaved; Undo is clean again", async () => {
    await mount();
    await command("document.save");
    expect(dirty()).toBe(false);
    await edit();
    expect(dirty()).toBe(true);
    await command("edit.undo");
    expect(dirty()).toBe(false);
    await command("edit.redo");
    expect(dirty()).toBe(true);
    await command("edit.undo");
    expect(dirty()).toBe(false);
  });

  it("save, two edits, Undo once stays unsaved; the second Undo is clean", async () => {
    await mount();
    await command("document.save");
    await edit();
    await edit();
    await command("edit.undo");
    expect(dirty()).toBe(true);
    await command("edit.undo");
    expect(dirty()).toBe(false);
  });

  it("an opened document, edited, is clean again after Undo", async () => {
    const path = "/tmp/opened-undo-dirty.chemdraft";
    native.picker.mockResolvedValueOnce(path);
    native.readFile.mockResolvedValueOnce(new TextEncoder().encode(createNativeSavePayload(drawing()).contents));
    await mount(createPhase4Document("Untitled"));
    await command("document.open");
    expect(native.readFile).toHaveBeenCalled();
    expect(snapshot().file).toEqual({ dirty: false, path });
    await edit();
    expect(dirty()).toBe(true);
    await command("edit.undo");
    expect(dirty()).toBe(false);
    await command("edit.redo");
    expect(dirty()).toBe(true);
  });

  it("a browser Open (no file path), edited, is clean again after Undo", async () => {
    native.desktop = false;
    await mount(createPhase4Document("Untitled"));
    const bytes = new TextEncoder().encode(serializeDocument(drawing()));
    const file = { name: "browser-opened.chemdraft", size: bytes.length, arrayBuffer: async () => bytes.slice().buffer as ArrayBuffer };
    const event = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", { value: { files: [file], types: ["Files"] } });
    await act(async () => { container.querySelector(".canvas-region")!.dispatchEvent(event); });
    await vi.waitFor(async () => {
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
      expect(snapshot().document.title).toBe("Undo dirty");
    });
    expect(snapshot().file.path).toBeUndefined();
    expect(dirty()).toBe(false);
    await edit();
    expect(dirty()).toBe(true);
    await command("edit.undo");
    expect(dirty()).toBe(false);
    await command("edit.redo");
    expect(dirty()).toBe(true);
  });

  it("a clean file restored from the last session, edited, is clean again after Undo; a dirty one is not", async () => {
    saveStartWithFreshDocument(false);
    const envelope = (name: string, dirty: boolean) => ({
      ...buildDocumentSessionEnvelope(createNativeSavePayload(drawing()), { path: `/tmp/${name}.chemdraft`, dirty }, name, false),
      view: undefined
    });
    for (const restoredDirty of [false, true]) {
      native.session = buildDocumentTabsSession([envelope(restoredDirty ? "dirty-session" : "clean-session", restoredDirty)], 0);
      await mount(createPhase4Document("Untitled"));
      await vi.waitFor(() => expect(snapshot().file.path).toBeDefined());
      expect(dirty()).toBe(restoredDirty);
      await edit();
      expect(dirty()).toBe(true);
      await command("edit.undo");
      expect(dirty(), restoredDirty ? "no saved drawing is known" : "back to the restored drawing").toBe(restoredDirty);
      await act(async () => root.unmount());
      root = createRoot(container);
      delete window.__CHEMDRAFT_AGENT__;
    }
  });

  it("a new, never-saved document stays unsaved after Undo", async () => {
    await mount();
    await edit();
    await command("edit.undo");
    expect(snapshot().file.path).toBeUndefined();
    expect(dirty()).toBe(true);
  });
});
