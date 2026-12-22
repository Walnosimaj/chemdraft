// @vitest-environment jsdom
// palette-value-applies-to-other-tab (1.2.6). Two tabs, a molecule selected in each. In tab A the user types a
// number in a Drawn Structure Settings box and leaves it without Return; the tab in front changes. A value typed
// for one document is never applied to another (the rule the colour choosers follow, MainWindow.colorChooser-
// ClosesOnTabSwitch): if the active document has changed, the value is dropped, neither tab changes, and the box
// shows the new document's value. Both orders are covered:
//   1. the box blurs first and its commit reaches the main window after the switch (a native palette's commit
//      crosses IPC): the commit names the document it was typed for and the main window drops it;
//   2. the palette hears about the new document first and the box blurs afterwards: the box drops its draft.
// A blur in the same document still commits, and a command that names no document (a tool, a menu, a shortcut,
// an older caller) still runs on the tab in front. The palette is the real PaletteWindow, wired to the main window
// by the same window events the desktop build carries over IPC; the inline toolbar is MainWindow's own.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyPatches, type GraphicObject, type MoleculeObject } from "@chemdraft/chem-core";
import { MainWindow } from "./MainWindow";
import { PaletteWindow } from "./PaletteWindow";
import {
  createNativeSingleBondMolecule, createPhase4Document, insertNativeArtGraphicObject, selectDocumentObjects
} from "./documentWorkflow";
import { moleculeStructureBondLengthCommandId, objectWaveCommandId } from "./commands";
import {
  PALETTE_COMMAND_CANCEL_EVENT, PALETTE_COMMAND_COMMIT_EVENT, PALETTE_COMMAND_PREVIEW_EVENT, TOOLSET_TEXT_STYLE_EVENT,
  type ToolsetCommandPayload
} from "./window-manager";
import { MemoryStorage } from "./testSupport/memoryStorage";

vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("@scena/react-ruler", () => ({ default: () => <canvas /> }));
class TestResizeObserver { observe() {} unobserve() {} disconnect() {} }

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Two fields that commit a typed draft on blur through the same path, with a value neither tab has. */
const FIELDS = [
  { label: "Target bond length", typed: "40" },
  { label: "Line width", typed: "3.5" }
] as const;

const NATIVE_COMMAND_EVENT = "chemdraft:native-command";

describe.each(["macos", "windows", "linux"] as const)("a value typed in a palette box stays with its tab (%s)", platform => {
  let root: Root;
  let container: HTMLDivElement;
  let paletteRoot: Root | undefined;
  let paletteContainer: HTMLDivElement | undefined;
  let documentKeys: string[];
  // Every palette commit that left the palette, and the ones held back to arrive later (as over IPC).
  let sentCommits: ToolsetCommandPayload[];
  let heldCommits: ToolsetCommandPayload[];
  let holdCommits: boolean;
  const onSnapshot = (event: Event) => {
    const key = (event as CustomEvent<{ documentKey?: string }>).detail?.documentKey;
    if (key) documentKeys.push(key);
  };
  const onCommit = (event: Event) => {
    const detail = (event as CustomEvent<ToolsetCommandPayload>).detail;
    if (released.has(detail)) return;
    sentCommits.push(detail);
    if (!holdCommits) return;
    heldCommits.push(detail);
    event.stopImmediatePropagation();
  };
  const released = new WeakSet<ToolsetCommandPayload>();
  // Previews and cancels, held the same way when their event name is in `holdEvents`.
  let sentEvents: { type: string; detail: ToolsetCommandPayload }[];
  let heldEvents: { type: string; detail: ToolsetCommandPayload }[];
  let holdEvents: Set<string>;
  const onPreviewOrCancel = (event: Event) => {
    const detail = (event as CustomEvent<ToolsetCommandPayload>).detail;
    if (released.has(detail)) return;
    sentEvents.push({ type: event.type, detail });
    if (!holdEvents.has(event.type)) return;
    heldEvents.push({ type: event.type, detail });
    event.stopImmediatePropagation();
  };
  /** Delivers the held previews and cancels to the main window, as a late IPC message does. */
  async function releaseEvents() {
    holdEvents.clear();
    const pending = heldEvents.splice(0);
    await act(async () => {
      for (const { type, detail } of pending) {
        released.add(detail);
        window.dispatchEvent(new CustomEvent(type, { detail }));
      }
    });
  }
  const snapshot = () => window.__CHEMDRAFT_AGENT__!.snapshot();
  const molecules = () => snapshot().document.pages[0].objects.filter((object): object is MoleculeObject => object.type === "molecule");
  const canUndo = () => container.querySelector("main")?.getAttribute("data-can-undo");
  async function command(id: string) {
    await act(async () => { await window.__CHEMDRAFT_AGENT__!.command(id); });
  }
  /** Delivers the held commits to the main window, as a late IPC message does. */
  async function releaseCommits() {
    holdCommits = false;
    const pending = heldCommits.splice(0);
    await act(async () => {
      for (const detail of pending) {
        released.add(detail);
        window.dispatchEvent(new CustomEvent(PALETTE_COMMAND_COMMIT_EVENT, { detail }));
      }
    });
  }

  async function mountMain(options: { inline: boolean }) {
    let drawing = createPhase4Document("Tab A");
    const molecule = createNativeSingleBondMolecule(drawing, { x: 100, y: 100 });
    drawing = applyPatches(drawing, [{ op: "addObject", pageId: drawing.pages[0].id, object: molecule }]);
    drawing = selectDocumentObjects(drawing, drawing.pages[0].id, [molecule.id]);
    container = document.createElement("div"); document.body.append(container); root = createRoot(container);
    await act(async () => root.render(<MainWindow initialDocument={drawing} initialActiveToolCommandId="tool.select"
      initialPaletteMode={options.inline ? "floating" : "hidden"} initialRulersVisible={false} initialCrosshairsVisible={false}
      nativePalette={false} shortcutPlatform={platform === "macos" ? "macos" : "windows"} />));
    const rect = { x: 0, y: 0, left: 0, top: 0, right: 792, bottom: 612, width: 792, height: 612, toJSON: () => ({}) };
    for (const element of container.querySelectorAll<HTMLElement>(".page, .canvas-region")) {
      vi.spyOn(element, "getBoundingClientRect").mockReturnValue(rect);
    }
    const canvas = container.querySelector<HTMLElement>(".canvas-region")!;
    vi.spyOn(canvas, "clientWidth", "get").mockReturnValue(792);
    vi.spyOn(canvas, "clientHeight", "get").mockReturnValue(612);
    // Tab B: a new document with its own selected structure (a drawn bond stays selected).
    await command("document.new");
    await command("tool.bond");
    await act(async () => { await window.__CHEMDRAFT_AGENT__!.click({ page: { x: 500, y: 400 } }); });
    expect(molecules(), "tab B has its own molecule").toHaveLength(1);
    expect(snapshot().document.selection.objectIds).toEqual([molecules()[0]!.id]);
    await command("tool.select");
    await command("document.previousTab");
    expect(molecules().map(object => object.id), "back on tab A").toEqual([molecule.id]);
    expect(canUndo(), "tab A starts with no history").toBe("false");
  }

  /** The surface the boxes live in: a native palette window (its own webview), or the inline toolbar. */
  let surface: () => ParentNode;
  async function mountNativePalette() {
    await mountMain({ inline: false });
    paletteContainer = document.createElement("div"); document.body.append(paletteContainer);
    paletteRoot = createRoot(paletteContainer);
    await act(async () => paletteRoot!.render(createElement(PaletteWindow, { toolsetId: "core.drawnStructureSettings", platform })));
    await act(async () => { await Promise.resolve(); });
    surface = () => paletteContainer!;
  }
  async function mountInlineToolbar() {
    await mountMain({ inline: true });
    // Object Settings with a molecule selected opens Drawn Structure Settings, here in the document window.
    await command("tool.settings");
    surface = () => container.querySelector('[data-floating-palette="web-preview"][data-toolset-id="core.drawnStructureSettings"]')!;
    expect(surface(), "the inline Drawn Structure Settings toolbar is open").not.toBeNull();
  }

  const field = (label: string) => surface().querySelector<HTMLInputElement>(`input[type="number"][aria-label="${label}"]`)!;
  async function focus(label: string) {
    const input = field(label);
    expect(input, `the ${label} box renders`).not.toBeNull();
    expect(input.disabled).toBe(false);
    await act(async () => {
      input.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true }));
      input.focus();
    });
    expect(input.ownerDocument.activeElement).toBe(input);
  }
  /** Types a value without Return: a draft. */
  async function type(label: string, text: string) {
    const input = field(label);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
      input.dispatchEvent(new InputEvent("input", { inputType: "insertText", bubbles: true }));
    });
    expect(input.value).toBe(text);
  }
  async function blur(label: string) {
    await act(async () => { field(label).blur(); });
    await act(async () => { await Promise.resolve(); });
  }
  /** The value each tab's box shows, read with no draft in it. */
  async function shownValues(label: string) {
    await command("document.nextTab");
    const b = field(label).value;
    await command("document.previousTab");
    const a = field(label).value;
    return { a, b };
  }

  beforeEach(() => {
    documentKeys = []; sentCommits = []; heldCommits = []; holdCommits = false;
    sentEvents = []; heldEvents = []; holdEvents = new Set();
    // Registered before the main window mounts, so a held commit never reaches it until released.
    window.addEventListener(PALETTE_COMMAND_COMMIT_EVENT, onCommit);
    window.addEventListener(PALETTE_COMMAND_PREVIEW_EVENT, onPreviewOrCancel);
    window.addEventListener(PALETTE_COMMAND_CANCEL_EVENT, onPreviewOrCancel);
    window.addEventListener(TOOLSET_TEXT_STYLE_EVENT, onSnapshot);
    vi.stubGlobal("localStorage", new MemoryStorage());
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    HTMLElement.prototype.setPointerCapture ??= () => {};
    HTMLElement.prototype.releasePointerCapture ??= () => {};
    HTMLElement.prototype.hasPointerCapture ??= () => false;
    window.history.replaceState(null, "", "/?agentBridge=1");
  });
  afterEach(async () => {
    window.removeEventListener(PALETTE_COMMAND_COMMIT_EVENT, onCommit);
    window.removeEventListener(PALETTE_COMMAND_PREVIEW_EVENT, onPreviewOrCancel);
    window.removeEventListener(PALETTE_COMMAND_CANCEL_EVENT, onPreviewOrCancel);
    window.removeEventListener(TOOLSET_TEXT_STYLE_EVENT, onSnapshot);
    if (paletteRoot) { await act(async () => paletteRoot!.unmount()); paletteContainer!.remove(); }
    paletteRoot = undefined; paletteContainer = undefined;
    await act(async () => root.unmount()); container.remove();
    window.history.replaceState(null, "", "/"); delete window.__CHEMDRAFT_AGENT__;
    vi.restoreAllMocks(); vi.unstubAllGlobals();
  });

  describe("native palette window", () => {
    beforeEach(mountNativePalette);

    it.each(FIELDS)("$label: a blur in the same tab commits, also when the commit arrives late", async ({ label, typed }) => {
      const tabA = structuredClone(molecules());
      holdCommits = true;
      await focus(label);
      await type(label, typed);
      await blur(label);
      expect(heldCommits, "the blur sent one commit, naming tab A").toHaveLength(1);
      expect(heldCommits[0]!.documentKey).toBe(documentKeys.at(-1));
      await releaseCommits();
      expect(molecules()[0]!.id).toBe(tabA[0]!.id);
      expect(molecules(), "tab A took the value").not.toEqual(tabA);
      expect(canUndo()).toBe("true");
      expect(field(label).value).toBe(typed);
    });

    it.each(FIELDS)("$label: blur first, commit after the switch: dropped, neither tab changes", async ({ label, typed }) => {
      const shown = await shownValues(label);
      const keyA = documentKeys.at(-1);
      const tabA = structuredClone(molecules());
      holdCommits = true;
      await focus(label);
      await type(label, typed);
      await blur(label);
      expect(heldCommits.map(commit => commit.documentKey), "the commit names the tab it was typed for").toEqual([keyA]);

      await command("document.nextTab");
      expect(documentKeys.at(-1), "the palette snapshot names tab B").not.toBe(keyA);
      const tabB = structuredClone(molecules());
      await releaseCommits();
      expect(molecules(), "tab B is untouched").toEqual(tabB);
      expect(field(label).value, "the box shows tab B's value").toBe(shown.b);
      expect(field(label).value).not.toBe(typed);

      await command("document.previousTab");
      expect(molecules(), "tab A is untouched").toEqual(tabA);
      expect(canUndo(), "tab A recorded nothing").toBe("false");
      expect(field(label).value).toBe(shown.a);
    });

    it.each(FIELDS)("$label: the switch first, blur afterwards: the draft is dropped, nothing is sent", async ({ label, typed }) => {
      const shown = await shownValues(label);
      const tabA = structuredClone(molecules());
      await focus(label);
      await type(label, typed);
      await command("document.nextTab");
      const tabB = structuredClone(molecules());
      expect(field(label).ownerDocument.activeElement, "the box keeps focus across the switch").toBe(field(label));
      expect(field(label).value, "the box shows tab B's value").toBe(shown.b);

      await blur(label);
      expect(sentCommits, "nothing was committed").toEqual([]);
      expect(molecules(), "tab B is untouched").toEqual(tabB);
      expect(field(label).value).toBe(shown.b);
      await command("document.previousTab");
      expect(molecules(), "tab A is untouched").toEqual(tabA);
      expect(canUndo()).toBe("false");
    });

    it("still runs a command that names no document after a switch, and drops one that names the old tab", async () => {
      const keyA = documentKeys.at(-1)!;
      await command("document.nextTab");
      const tabB = structuredClone(molecules());
      const send = async (eventName: string, detail: ToolsetCommandPayload) => {
        await act(async () => { window.dispatchEvent(new CustomEvent(eventName, { detail })); });
      };
      const bondLength = moleculeStructureBondLengthCommandId(40);

      // The Rust route's native-command delivery (a text colour, a forwarded palette value) names tab A: dropped.
      await send(NATIVE_COMMAND_EVENT, { commandId: bondLength, documentKey: keyA });
      await send(PALETTE_COMMAND_COMMIT_EVENT, { commandId: bondLength, documentKey: keyA });
      expect(molecules(), "a command for tab A never lands on tab B").toEqual(tabB);

      // A tool button names no document and always runs.
      await send(NATIVE_COMMAND_EVENT, { commandId: "tool.bond" });
      expect(snapshot().activeToolCommandId).toBe("tool.bond");
      await send(NATIVE_COMMAND_EVENT, { commandId: "tool.select" });
      expect(snapshot().activeToolCommandId).toBe("tool.select");

      // An older caller's commit with no document runs on the tab in front, as before.
      await send(PALETTE_COMMAND_COMMIT_EVENT, { commandId: bondLength });
      expect(molecules()[0]!.id).toBe(tabB[0]!.id);
      expect(molecules(), "a keyless commit applies to the tab in front").not.toEqual(tabB);
      await command("document.previousTab");
      expect(canUndo(), "tab A recorded nothing").toBe("false");
    });
  });

  // Late previews and cancels (palette-value-applies-to-other-tab): the Target bond length slider previews as it moves
  // and Escape in its box cancels the preview. Both name the tab they were made on; one that reaches the main window
  // after another tab is in front neither shows a value there nor cancels that tab's own preview.
  describe("native palette window: late previews and cancels", () => {
    beforeEach(mountNativePalette);
    const slider = () => surface().querySelector<HTMLInputElement>('input[type="range"][aria-label="Target bond length slider"]')!;
    /** Moves the slider without focusing it: a preview, no commit until a release. */
    async function moveSlider() {
      const input = slider();
      expect(input, "the slider renders").not.toBeNull();
      expect(input.disabled).toBe(false);
      const next = String(Number(input.value) + 10 * Number(input.step || 1));
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, next);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => { await Promise.resolve(); });
    }
    async function escape(label: string) {
      await focus(label);
      await act(async () => {
        field(label).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      await act(async () => { await Promise.resolve(); });
    }
    const label = "Target bond length";

    it("a preview made on tab A that arrives after the switch never shows on tab B", async () => {
      const shown = await shownValues(label);
      const keyA = documentKeys.at(-1);
      const tabA = structuredClone(molecules());
      holdEvents.add(PALETTE_COMMAND_PREVIEW_EVENT);
      await moveSlider();
      expect(heldEvents.length, "the slider sent a preview").toBeGreaterThan(0);
      expect(heldEvents.map(event => event.detail.documentKey), "it names tab A").toEqual(heldEvents.map(() => keyA));

      await command("document.nextTab");
      const tabB = structuredClone(molecules());
      const undoB = canUndo();
      await releaseEvents();
      expect(molecules(), "tab B is untouched").toEqual(tabB);
      expect(canUndo(), "tab B's history is unchanged").toBe(undoB);
      expect(field(label).value, "the box shows tab B's value").toBe(shown.b);
      // Tab B's next history step records nothing it did not choose: Undo then Redo returns exactly to it.
      await command("edit.undo");
      await command("edit.redo");
      expect(molecules()).toEqual(tabB);
      expect(sentCommits, "nothing was committed").toEqual([]);

      await command("document.previousTab");
      expect(molecules(), "tab A is untouched").toEqual(tabA);
      expect(canUndo()).toBe("false");
    });

    it("a cancel made on tab A that arrives after the switch leaves tab B's own preview, which then commits", async () => {
      const keyA = documentKeys.at(-1);
      holdEvents.add(PALETTE_COMMAND_CANCEL_EVENT);
      await escape(label);
      const cancels = heldEvents.filter(event => event.type === PALETTE_COMMAND_CANCEL_EVENT);
      expect(cancels.length, "Escape sent a cancel").toBeGreaterThan(0);
      expect(cancels.map(event => event.detail.documentKey), "it names tab A").toEqual(cancels.map(() => keyA));
      await blur(label);

      await command("document.nextTab");
      const tabB = structuredClone(molecules());
      await moveSlider();
      const previewed = structuredClone(molecules());
      expect(previewed, "tab B shows its own preview").not.toEqual(tabB);
      await releaseEvents();
      expect(molecules(), "the late cancel left tab B's preview").toEqual(previewed);

      await act(async () => { slider().dispatchEvent(new MouseEvent("pointerup", { bubbles: true })); });
      await act(async () => { await Promise.resolve(); });
      expect(molecules(), "the release committed tab B's value").toEqual(previewed);
      await command("edit.undo");
      expect(molecules(), "one Undo restores tab B").toEqual(tabB);
    });

    it("a preview and a cancel on the same tab, or naming no tab, work as before", async () => {
      const tabA = structuredClone(molecules());
      await moveSlider();
      expect(sentEvents.at(-1)?.detail.documentKey, "the preview names tab A").toBe(documentKeys.at(-1));
      expect(molecules(), "tab A shows the preview").not.toEqual(tabA);
      await escape(label);
      expect(sentEvents.at(-1)?.type).toBe(PALETTE_COMMAND_CANCEL_EVENT);
      expect(molecules(), "the cancel rolled it back").toEqual(tabA);
      expect(canUndo()).toBe("false");
      await blur(label);

      const previews = sentEvents.filter(event => event.type === PALETTE_COMMAND_PREVIEW_EVENT);
      const keyless = { commandId: previews.at(-1)!.detail.commandId };
      await act(async () => { window.dispatchEvent(new CustomEvent(PALETTE_COMMAND_PREVIEW_EVENT, { detail: keyless })); });
      expect(molecules(), "a keyless preview shows on the tab in front").not.toEqual(tabA);
      await act(async () => {
        window.dispatchEvent(new CustomEvent(PALETTE_COMMAND_CANCEL_EVENT, { detail: { commandId: "palette.preview.cancel" } }));
      });
      expect(molecules(), "a keyless cancel rolls it back").toEqual(tabA);
      expect(canUndo()).toBe("false");
    });
  });

  describe("inline toolbar", () => {
    beforeEach(mountInlineToolbar);

    it.each(FIELDS)("$label: blur before the switch commits to the tab it was typed for", async ({ label, typed }) => {
      const tabA = structuredClone(molecules());
      await focus(label);
      await type(label, typed);
      await blur(label);
      await command("document.nextTab");
      const tabB = structuredClone(molecules());
      await command("document.previousTab");
      expect(molecules(), "tab A took the value").not.toEqual(tabA);
      expect(canUndo()).toBe("true");
      await command("document.nextTab");
      expect(molecules(), "tab B is untouched").toEqual(tabB);
    });

    it.each(FIELDS)("$label: the switch first, blur afterwards: the draft is dropped", async ({ label, typed }) => {
      const shown = await shownValues(label);
      const tabA = structuredClone(molecules());
      await focus(label);
      await type(label, typed);
      await command("document.nextTab");
      const tabB = structuredClone(molecules());
      expect(field(label).ownerDocument.activeElement, "the box keeps focus across the switch").toBe(field(label));
      expect(field(label).value, "the box shows tab B's value").toBe(shown.b);

      await blur(label);
      expect(molecules(), "tab B is untouched").toEqual(tabB);
      expect(field(label).value).toBe(shown.b);
      await command("document.previousTab");
      expect(molecules(), "tab A is untouched").toEqual(tabA);
      expect(canUndo()).toBe("false");
    });

    it("Return in the same tab still commits", async () => {
      const tabA = structuredClone(molecules());
      await focus("Target bond length");
      await type("Target bond length", "40");
      await act(async () => {
        field("Target bond length").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      });
      expect(molecules(), "tab A took the value").not.toEqual(tabA);
      expect(canUndo()).toBe("true");
    });
  });
});

// The wave slider's cancels stay with their tab too. Tab W has a selected wavy line and the Art toolbar open in the
// document window; tab E is empty. Escape in the document window during a detached palette's wave preview sends a
// cancel naming tab W. A late cancel naming tab E leaves tab W's armed wave drag (and its preview) alone, so the
// release still commits; a cancel naming tab W, or no tab, disarms it as before.
describe.each(["macos", "windows", "linux"] as const)("wave slider cancels stay with their tab (%s)", platform => {
  let root: Root;
  let container: HTMLDivElement;
  let documentKeys: string[];
  let cancels: ToolsetCommandPayload[];
  const onSnapshot = (event: Event) => {
    const key = (event as CustomEvent<{ documentKey?: string }>).detail?.documentKey;
    if (key) documentKeys.push(key);
  };
  const onCancel = (event: Event) => { cancels.push((event as CustomEvent<ToolsetCommandPayload>).detail); };
  const snapshot = () => window.__CHEMDRAFT_AGENT__!.snapshot();
  const waves = () => snapshot().document.pages[0].objects.filter((object): object is GraphicObject => object.type === "graphic");
  const canUndo = () => container.querySelector("main")?.getAttribute("data-can-undo");
  async function command(id: string) {
    await act(async () => { await window.__CHEMDRAFT_AGENT__!.command(id); });
  }
  const slider = () => container.querySelector<HTMLInputElement>('[aria-label="Wave width"]')!;
  function pointer(type: string, clientX: number) {
    const event = new MouseEvent(type, { bubbles: true, clientX, buttons: type === "pointerup" ? 0 : 1 });
    Object.defineProperty(event, "pointerId", { value: 1 });
    return event;
  }
  let keyW: string;
  let keyE: string;

  beforeEach(async () => {
    documentKeys = []; cancels = [];
    window.addEventListener(TOOLSET_TEXT_STYLE_EVENT, onSnapshot);
    window.addEventListener(PALETTE_COMMAND_CANCEL_EVENT, onCancel);
    vi.stubGlobal("localStorage", new MemoryStorage());
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    HTMLElement.prototype.setPointerCapture ??= () => {};
    HTMLElement.prototype.releasePointerCapture ??= () => {};
    HTMLElement.prototype.hasPointerCapture ??= () => false;
    window.history.replaceState(null, "", "/?agentBridge=1");
    const drawing = insertNativeArtGraphicObject(createPhase4Document("Tab W"), { x: 220, y: 180 }, "tool.art.lineWavy");
    container = document.createElement("div"); document.body.append(container); root = createRoot(container);
    await act(async () => root.render(<MainWindow initialDocument={drawing} initialActiveToolCommandId="tool.select"
      initialPaletteMode="hidden" initialRulersVisible={false} initialCrosshairsVisible={false}
      nativePalette={false} shortcutPlatform={platform === "macos" ? "macos" : "windows"} />));
    await command("document.new");
    keyE = documentKeys.at(-1)!;
    await command("document.previousTab");
    keyW = documentKeys.at(-1)!;
    expect(keyW, "each tab has its own key").not.toBe(keyE);
    expect(waves(), "back on tab W, its wavy line selected").toHaveLength(1);
    expect(snapshot().document.selection.objectIds).toEqual([waves()[0]!.id]);
  });
  afterEach(async () => {
    window.removeEventListener(TOOLSET_TEXT_STYLE_EVENT, onSnapshot);
    window.removeEventListener(PALETTE_COMMAND_CANCEL_EVENT, onCancel);
    await act(async () => root.unmount()); container.remove();
    window.history.replaceState(null, "", "/"); delete window.__CHEMDRAFT_AGENT__;
    vi.restoreAllMocks(); vi.unstubAllGlobals();
  });

  it("Escape in the document window during a detached palette's wave preview names the tab in front", async () => {
    const before = structuredClone(waves());
    await act(async () => {
      window.dispatchEvent(new CustomEvent(PALETTE_COMMAND_PREVIEW_EVENT, { detail: { commandId: objectWaveCommandId("width", 59) } }));
    });
    expect(waves()[0]!.data.waveWidth, "the preview shows").toBe(59);
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(cancels.map(cancel => cancel.documentKey), "one cancel, naming tab W").toEqual([keyW]);
    expect(waves(), "the preview is rolled back").toEqual(before);
    expect(canUndo()).toBe("false");
  });

  async function armWaveDrag() {
    await command("view.toolset.toggle.core.art");
    expect(slider(), "the Art toolbar's Wave width slider renders").not.toBeNull();
    vi.spyOn(slider(), "getBoundingClientRect").mockReturnValue({ x: 0, y: 0, left: 0, top: 0,
      right: 100, bottom: 20, width: 100, height: 20, toJSON: () => ({}) });
    await act(async () => { slider().dispatchEvent(pointer("pointerdown", 45)); });
  }
  async function cancelNaming(documentKey: string | undefined) {
    const detail = documentKey === undefined ? { commandId: "palette.preview.cancel" } : { commandId: "palette.preview.cancel", documentKey };
    await act(async () => { window.dispatchEvent(new CustomEvent(PALETTE_COMMAND_CANCEL_EVENT, { detail })); });
  }

  it("a late cancel naming another tab leaves the armed wave drag and its preview; the release commits", async () => {
    const before = structuredClone(waves());
    await armWaveDrag();
    const previewed = structuredClone(waves());
    expect(previewed, "the drag previews").not.toEqual(before);
    await cancelNaming(keyE);
    expect(waves(), "the preview stays").toEqual(previewed);
    await act(async () => { slider().dispatchEvent(pointer("pointerup", 45)); });
    expect(waves(), "the release committed the previewed value").toEqual(previewed);
    expect(canUndo()).toBe("true");
    await command("edit.undo");
    expect(waves(), "one Undo restores tab W").toEqual(before);
  });

  it.each(["this tab", "no tab"] as const)("a cancel naming %s disarms the wave drag as before", async target => {
    const before = structuredClone(waves());
    await armWaveDrag();
    expect(waves()).not.toEqual(before);
    await cancelNaming(target === "this tab" ? keyW : undefined);
    expect(waves(), "the cancel rolled the preview back").toEqual(before);
    await act(async () => { slider().dispatchEvent(pointer("pointerup", 45)); });
    expect(waves(), "the later release commits nothing").toEqual(before);
    expect(canUndo()).toBe("false");
  });
});
