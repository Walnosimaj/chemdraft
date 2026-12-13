// @vitest-environment jsdom
// While the Spin 3D overlay is open, the hidden 2D drawing under it is held for owner decision 2's edit guard
// (`editRefusalStatus`): every route that edits it is refused with "Close Spin 3D first" and changes nothing,
// with the same focused-field exemption a held gesture has, while the commands that change nothing still run and
// Spin's own controls (Undo and Escape cancel, a click outside flattens, a drag inside rotates) keep working. On
// macOS and Windows (the shortcutPlatform prop: the command modifier is Meta on macOS, Ctrl on Windows).
// Review of round 2 (spinhandle): keyboard Cut and Paste reached the native clipboard events, which edited the
// hidden drawing; Edit-menu Paste, Cut and Select All into a focused field were refused; and About, the plugin
// commands and Check for Updates were refused although they change nothing.
import type { ChemDraftDocument } from "@chemdraft/chem-core";
import type { ClipboardReadPayload } from "@chemdraft/clipboard-adapter";
import { depictSmiles2D } from "@chemdraft/ocl-adapter";
import { ensureRdkit, resetRdkitForTesting, setRdkitModuleLoader } from "@chemdraft/rdkit-adapter";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MainWindow } from "./MainWindow";
import { readClipboardPayload, writeClipboardText } from "./clipboard";
import { attachSpin3dModelFromConformer, createPhase4Document, getSelectedMolecule, insertNativeMolfileMolecule } from "./documentWorkflow";
import { quatFromAxisAngle } from "./interaction/rotation3d";
import { installDomRdkitLoader } from "./testSupport/rdkitIdentity";
import { MemoryStorage } from "./testSupport/memoryStorage";
import { DOM_COMMAND_EVENT } from "./window-manager";

const hoisted = vi.hoisted(() => ({
  runtime: undefined as import("./plugins/createPluginRuntime").DesktopPluginRuntime | undefined
}));
vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("./clipboard", async original => ({
  ...await original<typeof import("./clipboard")>(), writeClipboardText: vi.fn(), readClipboardPayload: vi.fn()
}));
// Check for Updates exists only where an update channel does; here it is registered and answers with a notice.
const UPDATE_NOTICE = "Update check ran (test)";
vi.mock("./appUpdates", async original => ({
  ...await original<typeof import("./appUpdates")>(),
  appUpdatesSupported: () => true,
  currentUpdateBuildInfo: async () => ({ isDesktop: true, platform: "windows", identifier: "test", isDevServer: false }),
  appUpdateChecksAllowed: () => false,
  appUpdateChannelNotice: () => UPDATE_NOTICE
}));
vi.mock("./plugins/createPluginRuntime", async original => {
  const actual = await original<typeof import("./plugins/createPluginRuntime")>();
  return {
    ...actual,
    createPluginRuntime: (options: import("./plugins/createPluginRuntime").DesktopPluginRuntimeOptions) => {
      hoisted.runtime = actual.createPluginRuntime(options);
      return hoisted.runtime;
    }
  };
});

type ActGlobal = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const SPIN_REFUSAL = "Close Spin 3D first";
const HELD_REFUSAL = "Finish or cancel the current drag first";
const PASTED = "Pasted caption words";

beforeAll(async () => {
  installDomRdkitLoader();
  installDomRdkitLoader(setRdkitModuleLoader);
  await ensureRdkit();
});
afterAll(() => resetRdkitForTesting());

function modeledDrawing(): ChemDraftDocument {
  const document = insertNativeMolfileMolecule(createPhase4Document(), { x: 300, y: 300 },
    depictSmiles2D(String.raw`C/C=C\C`, { openUnspecifiedDoubleBonds: true }).molfile, "molfile-v2000");
  const molecule = getSelectedMolecule(document)!;
  return attachSpin3dModelFromConformer(document, molecule.id, {
    coords3d: Float64Array.of(-0.7, 1, 0, 0, 0, 0, 1.33, 0, 0, 2, 1, 0), orientation: quatFromAxisAngle([1, 0, 0], 0) });
}

function rectFor(document: ChemDraftDocument): DOMRect {
  const { width, height } = document.pages[0];
  return { x: 0, y: 0, left: 0, top: 0, width, height, right: width, bottom: height, toJSON: () => ({}) };
}

function pointer(target: Element, type: string, x: number, y: number) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0,
    buttons: type === "pointerup" ? 0 : 1, clientX: x, clientY: y });
  Object.defineProperties(event, { pointerId: { value: 1 }, isPrimary: { value: true }, pointerType: { value: "mouse" } });
  target.dispatchEvent(event);
}

describe.each(["macos", "windows"] as const)("the edit guard while Spin 3D is open on %s", platform => {
  let container: HTMLDivElement;
  let root: Root;
  const captureMethods = {
    set: Element.prototype.setPointerCapture, release: Element.prototype.releasePointerCapture,
    has: Element.prototype.hasPointerCapture
  };
  let actEnvironment: { had: boolean; value?: boolean };
  let execCommand: PropertyDescriptor | undefined;
  beforeEach(() => {
    actEnvironment = { had: "IS_REACT_ACT_ENVIRONMENT" in globalThis, value: (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT };
    (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal("localStorage", new MemoryStorage());
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    Element.prototype.setPointerCapture = () => {};
    Element.prototype.releasePointerCapture = () => {};
    Element.prototype.hasPointerCapture = () => false;
    vi.mocked(writeClipboardText).mockReset().mockResolvedValue(true);
    vi.mocked(readClipboardPayload).mockReset().mockResolvedValue(
      { types: ["text/plain"], textItems: [{ type: "text/plain", text: PASTED }] } satisfies ClipboardReadPayload);
    execCommand = Object.getOwnPropertyDescriptor(document, "execCommand");
    window.history.replaceState(null, "", "/?agentBridge=1");
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    window.history.replaceState(null, "", "/");
    delete window.__CHEMDRAFT_AGENT__;
    hoisted.runtime = undefined;
    if (execCommand) Object.defineProperty(document, "execCommand", execCommand);
    else delete (document as { execCommand?: unknown }).execCommand;
    Element.prototype.setPointerCapture = captureMethods.set;
    Element.prototype.releasePointerCapture = captureMethods.release;
    Element.prototype.hasPointerCapture = captureMethods.has;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    if (actEnvironment.had) (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = actEnvironment.value;
    else delete (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT;
  });

  const status = () => container.querySelector("[data-status-message]")?.textContent ?? "";
  const overlay = () => container.querySelector<SVGSVGElement>("[data-spin3d-overlay]");
  const snapshot = () => window.__CHEMDRAFT_AGENT__!.snapshot().document;
  const canvas = () => container.querySelector<HTMLElement>(".canvas-region")!;
  const command = (commandId: string) => act(async () =>
    window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } })));
  const settle = async () => { for (let round = 0; round < 10; round += 1) await act(async () => { await Promise.resolve(); }); };
  const canUndoRedo = () => {
    const main = container.querySelector("main")!;
    return [main.getAttribute("data-can-undo"), main.getAttribute("data-can-redo")];
  };
  /** The platform's command chord on `key`, sent at `target` (the canvas unless a field is named). */
  const commandKey = (key: string, target: Element = canvas(), shiftKey = false) => act(async () => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key, code: `Key${key.toUpperCase()}`, shiftKey,
      metaKey: platform === "macos", ctrlKey: platform === "windows", bubbles: true, cancelable: true }));
  });
  /** A clipboard event as the browser sends it after the clipboard key, with a clipboard behind it. */
  const clipboardEvent = async (type: "cut" | "paste") => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    const setData = vi.fn();
    Object.defineProperty(event, "clipboardData", { value: {
      types: ["text/plain"], setData, getData: (format: string) => format === "text/plain" ? PASTED : "", items: [], files: []
    } });
    await act(async () => { (globalThis.document.activeElement ?? globalThis.document.body).dispatchEvent(event); });
    await settle();
    return { event, setData };
  };

  async function mountWithSpin(): Promise<{ svg: SVGSVGElement; initial: ChemDraftDocument }> {
    const initial = modeledDrawing();
    await act(async () => root.render(createElement(MainWindow, {
      initialDocument: initial, initialActiveToolCommandId: "tool.select", initialPaletteMode: "hidden",
      initialRulersVisible: false, initialCrosshairsVisible: false, nativePalette: true, shortcutPlatform: platform
    })));
    container.querySelector<HTMLElement>(".page")!.getBoundingClientRect = () => rectFor(initial);
    await command("structure.spin3d");
    await vi.waitFor(() => expect(overlay()).toBeTruthy());
    const svg = overlay()!;
    svg.getBoundingClientRect = () => rectFor(initial);
    return { svg, initial };
  }

  /** The refusal: the Spin message, the drawing and both stacks exactly as they were, the overlay still open. */
  function expectRefused(svg: SVGSVGElement, before: ChemDraftDocument, history: (string | null)[], label: string) {
    expect(status(), label).toBe(SPIN_REFUSAL);
    expect(snapshot(), label).toEqual(before);
    expect(canUndoRedo(), label).toEqual(history);
    expect(overlay(), label).toBe(svg);
  }

  async function expectFlattens(svg: SVGSVGElement) {
    await act(async () => pointer(svg, "pointerdown", 20, 20));
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(status()).toMatch(/^Flattened /);
    });
    expect(overlay()).toBeNull();
  }

  it("Cut by its key and by its cut event leaves the drawing and Undo unchanged and keeps the overlay open", async () => {
    const { svg } = await mountWithSpin();
    const before = snapshot();
    const history = canUndoRedo();
    canvas().focus();
    await commandKey("x");
    expect(snapshot()).toEqual(before);
    const { event, setData } = await clipboardEvent("cut");
    expectRefused(svg, before, history, "cut event");
    expect(event.defaultPrevented).toBe(true);
    expect(setData).not.toHaveBeenCalled();
    await command("clipboard.cut");
    expectRefused(svg, before, history, "Edit > Cut");
    await expectFlattens(svg);
  });

  it("Paste by its key and by its paste event leaves the drawing and Undo unchanged and keeps the overlay open", async () => {
    const { svg } = await mountWithSpin();
    const before = snapshot();
    const history = canUndoRedo();
    canvas().focus();
    await commandKey("v");
    expect(snapshot()).toEqual(before);
    const { event } = await clipboardEvent("paste");
    expectRefused(svg, before, history, "paste event");
    expect(event.defaultPrevented).toBe(true);
    await command("clipboard.paste");
    await settle();
    expectRefused(svg, before, history, "Edit > Paste");
    expect(readClipboardPayload).not.toHaveBeenCalled();
    await expectFlattens(svg);
  });

  it("Edit-menu Paste, Cut and Select All reach a focused text field", async () => {
    const { svg } = await mountWithSpin();
    const before = snapshot();
    const history = canUndoRedo();
    const exec = vi.fn(() => true);
    Object.defineProperty(document, "execCommand", { configurable: true, writable: true, value: exec });
    const field = document.createElement("input");
    field.type = "text";
    field.value = "caption";
    container.append(field);
    field.focus();
    expect(document.activeElement).toBe(field);

    await command("clipboard.paste");
    await settle();
    expect(readClipboardPayload).toHaveBeenCalledOnce();
    expect(exec).toHaveBeenCalledWith("insertText", false, PASTED);
    await command("clipboard.cut");
    expect(exec).toHaveBeenCalledWith("cut");
    field.setSelectionRange(0, 0);
    await command("edit.selectAll");
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, field.value.length]);

    expect(status()).not.toBe(SPIN_REFUSAL);
    expect(snapshot()).toEqual(before);
    expect(canUndoRedo()).toEqual(history);
    expect(overlay()).toBe(svg);
    field.remove();
  });

  it("About, a plugin command, Check for Updates, Copy and Copy As run and change nothing", async () => {
    const { svg } = await mountWithSpin();
    const pluginCommand = "plugin.spinguard.ping";
    const ping = vi.fn(async () => undefined);
    await act(async () => {
      hoisted.runtime!.registerPlugin({
        id: "org.chemdraft.spinguard", name: "Spin Guard", version: "1", apiVersion: "^0.1.29", entry: "index.js",
        permissions: ["ui.menu"], contributes: { commands: [{ id: pluginCommand, title: "Ping" }] }
      } as Parameters<NonNullable<typeof hoisted.runtime>["registerPlugin"]>[0], { commandHandlers: { [pluginCommand]: ping } });
    });
    const before = snapshot();
    const history = canUndoRedo();
    const open = vi.spyOn(window, "open").mockImplementation(() => null);

    await command("help.about");
    expect(open).toHaveBeenCalledOnce();
    expect(status()).not.toBe(SPIN_REFUSAL);

    await command(pluginCommand);
    await settle();
    expect(ping).toHaveBeenCalledOnce();
    expect(status()).not.toBe(SPIN_REFUSAL);

    await command("app.checkForUpdates");
    await vi.waitFor(() => expect(status()).toBe(UPDATE_NOTICE));

    await command("clipboard.copyAs.smiles");
    await vi.waitFor(() => expect(writeClipboardText).toHaveBeenCalled());
    expect(status()).not.toBe(SPIN_REFUSAL);

    expect(snapshot()).toEqual(before);
    expect(canUndoRedo()).toEqual(history);
    expect(overlay()).toBe(svg);
    await expectFlattens(svg);
  });

  // The key resolves Undo only while there is something to undo (the shortcut registry skips a disabled
  // command), so the drawing first gets one edit, as in MainWindow.spin3d's held-rotation history test.
  it("Cmd/Ctrl+Z cancels Spin 3D and says so, leaving the drawing and its history", async () => {
    const initial = modeledDrawing();
    await act(async () => root.render(createElement(MainWindow, {
      initialDocument: initial, initialActiveToolCommandId: "tool.select", initialPaletteMode: "hidden",
      initialRulersVisible: false, initialCrosshairsVisible: false, nativePalette: true, shortcutPlatform: platform
    })));
    await command("page.setOrientation.landscape");
    const before = snapshot();
    const history = canUndoRedo();
    expect(history).toEqual(["true", "false"]);
    await command("structure.spin3d");
    await vi.waitFor(() => expect(overlay()).toBeTruthy());
    canvas().focus();
    await commandKey("z");
    expect(overlay()).toBeNull();
    expect(status()).toBe("Spin canceled");
    expect(snapshot()).toEqual(before);
    expect(canUndoRedo()).toEqual(history);
  });

  it("Escape cancels Spin 3D and says so, leaving the drawing", async () => {
    await mountWithSpin();
    const before = snapshot();
    await act(async () => {
      canvas().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
    });
    expect(overlay()).toBeNull();
    expect(status()).toBe("Spin canceled");
    expect(snapshot()).toEqual(before);
  });

  it("a click outside the molecule flattens", async () => {
    const { svg, initial } = await mountWithSpin();
    await expectFlattens(svg);
    expect(getSelectedMolecule(snapshot())!.id).toBe(getSelectedMolecule(initial)!.id);
  });

  it("a drag inside the overlay rotates the model, refuses nothing and leaves the drawing; flatten then works", async () => {
    const { svg, initial } = await mountWithSpin();
    const before = snapshot();
    const molecule = getSelectedMolecule(initial)!;
    const start = { x: molecule.x + molecule.width / 2, y: molecule.y + molecule.height / 2 };
    const paint = svg.innerHTML;
    await act(async () => {
      pointer(svg, "pointerdown", start.x, start.y);
      pointer(svg, "pointermove", start.x + 40, start.y + 25);
    });
    await act(async () => new Promise(resolve => requestAnimationFrame(() => resolve(undefined))));
    await act(async () => pointer(svg, "pointerup", start.x + 40, start.y + 25));
    await act(async () => new Promise(resolve => requestAnimationFrame(() => resolve(undefined))));
    expect(svg.innerHTML).not.toBe(paint);
    expect(status()).not.toBe(SPIN_REFUSAL);
    expect(status()).not.toBe(HELD_REFUSAL);
    expect(overlay()).toBe(svg);
    expect(snapshot()).toEqual(before);
    await expectFlattens(svg);
    expect(getSelectedMolecule(snapshot())!.atoms).not.toEqual(molecule.atoms);
  });

  it("Enter says neither refusal and leaves the drawing", async () => {
    await mountWithSpin();
    const before = snapshot();
    canvas().focus();
    await act(async () => {
      canvas().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true }));
    });
    expect(status()).not.toBe(SPIN_REFUSAL);
    expect(status()).not.toBe(HELD_REFUSAL);
    expect(snapshot()).toEqual(before);
  });

  it("a typed key that is no command is refused with the Spin message, not the drag message", async () => {
    const { svg } = await mountWithSpin();
    const before = snapshot();
    const history = canUndoRedo();
    canvas().focus();
    await act(async () => {
      canvas().dispatchEvent(new KeyboardEvent("keydown", { key: "q", code: "KeyQ", bubbles: true, cancelable: true }));
    });
    expect(snapshot()).toEqual(before);
    expect(canUndoRedo()).toEqual(history);
    expect(overlay()).toBe(svg);
    expect(status()).toBe(SPIN_REFUSAL);
  });

  it("Clean Up 2D is refused with the Spin message and the flatten still works", async () => {
    const { svg } = await mountWithSpin();
    const before = snapshot();
    const history = canUndoRedo();
    await command("structure.cleanup2d");
    await settle();
    expectRefused(svg, before, history, "Clean Up");
    await expectFlattens(svg);
  });

  // A paste started before Spin opened whose read resolves after: refused at its apply step, as during a hold.
  it("a paste whose clipboard read resolves while Spin 3D is open applies nothing", async () => {
    const bent = modeledDrawing();
    await act(async () => root.render(createElement(MainWindow, {
      initialDocument: bent, initialActiveToolCommandId: "tool.select", initialPaletteMode: "hidden",
      initialRulersVisible: false, initialCrosshairsVisible: false, nativePalette: true, shortcutPlatform: platform
    })));
    let resolveRead: (payload: ClipboardReadPayload) => void = () => undefined;
    vi.mocked(readClipboardPayload).mockImplementation(() => new Promise(resolve => { resolveRead = resolve; }));
    await command("clipboard.paste");
    expect(readClipboardPayload).toHaveBeenCalledOnce();
    await command("structure.spin3d");
    await vi.waitFor(() => expect(overlay()).toBeTruthy());
    const svg = overlay()!;
    svg.getBoundingClientRect = () => rectFor(bent);
    const before = snapshot();
    const history = canUndoRedo();
    await act(async () => { resolveRead({ types: ["text/plain"], textItems: [{ type: "text/plain", text: PASTED }] }); });
    await settle();
    expectRefused(svg, before, history, "paste apply");
    await expectFlattens(svg);
  });
});
