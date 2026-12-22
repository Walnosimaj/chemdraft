// @vitest-environment jsdom
// bond-color-chooser-recolors-other-tab (1.2.6, owner decision: the chooser closes on a tab switch, and on any
// other change of the active document: New, Open, a closed tab). Tab A has a molecule selected and the bond colour
// chooser open in the Drawn Structure Settings palette; Ctrl+Tab goes to tab B, which has its own selection. The
// chooser closes without committing: the preview it showed on A is rolled back and its pending system Colors value
// is dropped. A pick made after the switch, however the user opens the chooser again (its label, the input, the
// keyboard), is a fresh edit of the tab in front, as on main; so is a keyboard edit in a focused inspector field.
// (A late native event from a picker opened before the switch is a race already on main, left for later.)
// The text colour popover closes the same way and applies its colour through the ordinary command route. The
// palette is the real PaletteWindow, wired to the main window by the same window events the desktop build carries
// over IPC.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyPatches, DefaultNativeTextStyle, type MoleculeObject, type TextObject } from "@chemdraft/chem-core";
import { MainWindow } from "./MainWindow";
import { PaletteWindow } from "./PaletteWindow";
import { PalettePopoverWindow } from "./PalettePopoverWindow";
import {
  createNativeArtGraphicObject, createNativeSavePayload, createNativeSingleBondMolecule, createPhase4Document, insertNativeArtGraphicObject, insertNativeTextObject,
  selectDocumentObjects
} from "./documentWorkflow";
import { createArtInspectorModel, selectedGraphicObjectsForArtInspector } from "./artInspectorModel";
import { activateDocumentTabCommandId, objectCustomColorCommandId, textCustomColorCommandId } from "./commands";
import {
  broadcastToolsetTextStyle, createToolsetTextStylePayload, PALETTE_COMMAND_CANCEL_EVENT, PALETTE_COMMAND_COMMIT_EVENT,
  PALETTE_COMMAND_PREVIEW_EVENT, TOOLSET_TEXT_STYLE_EVENT
} from "./window-manager";
import { MemoryStorage } from "./testSupport/memoryStorage";

const native = vi.hoisted(() => ({
  visible: false,
  // The native popover window's content listener (desktop only), captured so a test can open its chooser.
  content: undefined as undefined | ((payload: import("./window-manager").ToolsetPopoverContentPayload) => void),
  position: vi.fn(async () => ({ x: 100, y: 100 })),
  open: vi.fn(async () => { native.visible = true; }),
  close: vi.fn(async () => { native.visible = false; }),
  isVisible: vi.fn(async () => native.visible),
  setContent: vi.fn(async () => {}),
  dismiss: vi.fn(async () => { native.visible = false; }),
  popoverClosed: vi.fn(async (_toolsetId: string, _openedAt?: number, _generation?: number) => {}),
  // A palette command, as the desktop build routes it (Rust `route_toolset_command` dispatches it into the main
  // window as a native command, with the document the value was set for), with the options the palette sent.
  routed: vi.fn(async (commandId: string, options?: { preserveInputFocus?: boolean; documentKey?: string }) => {
    const documentKey = options?.documentKey;
    window.dispatchEvent(new CustomEvent("chemdraft:native-command",
      { detail: { commandId, ...(documentKey !== undefined ? { documentKey } : {}) } }));
  })
}));
// The shared native popover window, for the art colour chooser (as in PaletteWindow.hoverAndColor).
vi.mock("./window-manager", async importOriginal => ({
  ...await importOriginal<typeof import("./window-manager")>(),
  currentWindowLogicalPosition: native.position,
  openToolsetPopoverWindow: native.open,
  closeToolsetPopoverWindow: native.close,
  isToolsetPopoverWindowVisible: native.isVisible,
  setToolsetPopoverContent: native.setContent,
  dismissToolsetPopovers: native.dismiss,
  listenForToolsetPopoverContent: async (handler: typeof native.content) => { native.content = handler; return () => {}; },
  notifyToolsetPopoverClosed: native.popoverClosed,
  sendPaletteCommand: native.routed,
  // The text colour popover's own native window (as in PalettePopoverWindow.dom.test): it shows where it is placed.
  showCurrentToolsetPopoverWindow: vi.fn(async () => true),
  setCurrentWindowLogicalSize: vi.fn(async () => undefined), setCurrentWindowLogicalPosition: vi.fn(async () => undefined),
  setCurrentContentWindowSize: vi.fn(async () => undefined), popoverWorkAreaAt: vi.fn(async () => undefined)
}));
vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("@scena/react-ruler", () => ({ default: () => <canvas /> }));
class TestResizeObserver { observe() {} unobserve() {} disconnect() {} }

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BLACK = "#000000";
const BLUE = "#0000ff";
const RED = "#ff0000";

describe.each(["macos", "windows"] as const)("the bond colour chooser closes on a tab switch (%s)", platform => {
  let root: Root;
  let paletteRoot: Root;
  let container: HTMLDivElement;
  let paletteContainer: HTMLDivElement;
  let moleculeId: string;
  let documentKeys: string[];
  const onSnapshot = (event: Event) => {
    const key = (event as CustomEvent<{ documentKey?: string }>).detail?.documentKey;
    if (key) documentKeys.push(key);
  };
  const snapshot = () => window.__CHEMDRAFT_AGENT__!.snapshot();
  const molecules = () => snapshot().document.pages[0].objects.filter((object): object is MoleculeObject => object.type === "molecule");
  const canUndo = () => container.querySelector("main")?.getAttribute("data-can-undo");
  const bondColorInput = () => paletteContainer.querySelector<HTMLInputElement>('input[type="color"][aria-label="Bond color"]')!;
  async function command(id: string) {
    await act(async () => { await window.__CHEMDRAFT_AGENT__!.command(id); });
  }
  /** The user opens the native chooser: a press on the swatch, which focuses it. */
  async function openChooser() {
    const input = bondColorInput();
    expect(input, "the Bond color chooser renders").not.toBeNull();
    expect(input.disabled).toBe(false);
    await act(async () => {
      input.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true }));
      input.focus();
    });
  }
  /** The open native chooser reports a colour: its live `input`, then (`change`) its native change. */
  async function chooserSends(color: string, events: readonly ("input" | "change")[]) {
    const input = bondColorInput();
    for (const type of events) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, color);
        input.dispatchEvent(new Event(type, { bubbles: true }));
      });
    }
  }

  beforeEach(async () => {
    documentKeys = [];
    window.addEventListener(TOOLSET_TEXT_STYLE_EVENT, onSnapshot);
    vi.stubGlobal("localStorage", new MemoryStorage());
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    HTMLElement.prototype.setPointerCapture ??= () => {};
    HTMLElement.prototype.releasePointerCapture ??= () => {};
    HTMLElement.prototype.hasPointerCapture ??= () => false;
    window.history.replaceState(null, "", "/?agentBridge=1");
    let drawing = createPhase4Document("Tab A");
    const molecule = createNativeSingleBondMolecule(drawing, { x: 100, y: 100 });
    molecule.style.bondColor = BLACK;
    moleculeId = molecule.id;
    drawing = applyPatches(drawing, [{ op: "addObject", pageId: drawing.pages[0].id, object: molecule }]);
    drawing = selectDocumentObjects(drawing, drawing.pages[0].id, [moleculeId]);
    container = document.createElement("div"); document.body.append(container); root = createRoot(container);
    await act(async () => root.render(<MainWindow initialDocument={drawing} initialActiveToolCommandId="tool.select"
      initialPaletteMode="hidden" initialRulersVisible={false} initialCrosshairsVisible={false}
      nativePalette={false} shortcutPlatform={platform} />));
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
    expect(molecules().map(object => object.id), "back on tab A").toEqual([moleculeId]);
    paletteContainer = document.createElement("div"); document.body.append(paletteContainer);
    paletteRoot = createRoot(paletteContainer);
    await act(async () => paletteRoot.render(createElement(PaletteWindow, { toolsetId: "core.drawnStructureSettings", platform })));
    await act(async () => { await Promise.resolve(); });
  });
  afterEach(async () => {
    window.removeEventListener(TOOLSET_TEXT_STYLE_EVENT, onSnapshot);
    await act(async () => paletteRoot.unmount()); paletteContainer.remove();
    await act(async () => root.unmount()); container.remove();
    window.history.replaceState(null, "", "/"); delete window.__CHEMDRAFT_AGENT__;
    vi.restoreAllMocks(); vi.unstubAllGlobals();
  });

  it("closes the chooser on Ctrl+Tab: neither tab changes colour", async () => {
    const keyA = documentKeys.at(-1);
    await openChooser();
    await chooserSends(BLUE, ["input"]); // A live value, not yet committed.
    expect(molecules()[0]!.style.bondColor, "tab A shows the preview").toBe(BLUE);

    await command("document.nextTab"); // Ctrl+Tab
    const tabB = structuredClone(snapshot().document.pages[0].objects);
    expect(molecules()[0]!.style.bondColor, "tab B never showed the preview").not.toBe(BLUE);
    expect(documentKeys.at(-1), "the palette snapshot names the new document").not.toBe(keyA);
    expect(paletteContainer.ownerDocument.activeElement, "the chooser closed (its input let go)").not.toBe(bondColorInput());
    expect(snapshot().document.pages[0].objects, "tab B is untouched").toEqual(tabB);

    await command("document.previousTab");
    expect(molecules()[0]!.style.bondColor, "tab A: the preview was rolled back").toBe(BLACK);
    expect(canUndo(), "tab A recorded nothing").toBe("false");
    expect(snapshot().file.dirty).toBe(false);

    // Discriminating: opened again on tab A, the chooser works there.
    await openChooser();
    await chooserSends(RED, ["input", "change"]);
    expect(molecules()[0]!.style.bondColor).toBe(RED);
    expect(canUndo()).toBe("true");
  });

  // The system Colors panel sends input events only while it is open; its value is pending until a change. The
  // switch drops it: the input shows tab B's colour, tab B is untouched, and tab A keeps nothing.
  it("drops a pending system Colors value on the switch", async () => {
    await openChooser();
    await chooserSends(BLUE, ["input"]);
    expect(molecules()[0]!.style.bondColor).toBe(BLUE);
    await command("document.nextTab");
    const bColor = String(molecules()[0]!.style.bondColor ?? "").toLowerCase();
    expect(bColor, "tab B never showed the pending value").not.toBe(BLUE);
    expect(bondColorInput().value.toLowerCase(), "the input follows tab B, not the pending value").toBe(bColor);
    await command("document.previousTab");
    expect(molecules()[0]!.style.bondColor, "tab A never kept the pending value").toBe(BLACK);
    expect(canUndo()).toBe("false");
    expect(snapshot().file.dirty).toBe(false);
  });

  // Sol review, round 3, BLOCKING 2: after a switch, the user opens the system chooser by clicking the visible
  // "Bond color" label. The browser forwards that click to the input with no pointerdown or keydown on it; the
  // pick must still apply to the tab in front, as one Undo entry.
  it("applies a pick opened through the Bond color label after a switch to the new tab, as one Undo entry", async () => {
    await openChooser();
    await chooserSends(BLUE, ["input"]);
    await command("document.nextTab");
    const tabB = structuredClone(molecules());
    expect(tabB).toHaveLength(1);
    expect(canUndo(), "tab B has only its drawn bond").toBe("true");
    const label = bondColorInput().closest("label")!;
    const labelText = [...label.querySelectorAll("span")].find(span => span.textContent === "Bond color")!;
    expect(labelText, "the visible label text renders").toBeDefined();
    const pressesOnInput: string[] = [];
    const record = (event: Event) => { if (event.target === bondColorInput()) pressesOnInput.push(event.type); };
    for (const type of ["pointerdown", "mousedown", "keydown"]) paletteContainer.addEventListener(type, record, true);
    let forwardedClick = false;
    bondColorInput().addEventListener("click", () => { forwardedClick = true; }, { once: true });
    await act(async () => { labelText.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 })); });
    for (const type of ["pointerdown", "mousedown", "keydown"]) paletteContainer.removeEventListener(type, record, true);
    expect(forwardedClick, "the label forwarded its click to the input").toBe(true);
    expect(pressesOnInput, "no press or key reached the input").toEqual([]);

    await chooserSends(RED, ["input", "change"]);
    expect(molecules()[0]!.id).toBe(tabB[0]!.id);
    expect(molecules()[0]!.style.bondColor, "tab B took the pick").toBe(RED);
    await command("edit.undo");
    expect(molecules(), "one Undo restores tab B").toEqual(tabB);
    expect(canUndo(), "the pick was one entry; the drawn bond remains").toBe("true");
    await command("document.previousTab");
    expect(molecules()[0]!.style.bondColor, "tab A never took a colour").toBe(BLACK);
    expect(canUndo()).toBe("false");
  });

  it.each(["New", "Open"] as const)("closes the chooser and rolls its preview back on %s", async change => {
    const keyA = documentKeys.at(-1);
    await openChooser();
    await chooserSends(BLUE, ["input"]);
    expect(molecules()[0]!.style.bondColor).toBe(BLUE);
    if (change === "New") await command("document.new");
    else {
      // The opened drawing has its own selected structure, so the chooser stays enabled in front of it.
      let opened = { ...createPhase4Document("Opened drawing"), id: "doc_opened" };
      const other = createNativeSingleBondMolecule(opened, { x: 300, y: 300 });
      other.style.bondColor = BLACK;
      opened = applyPatches(opened, [{ op: "addObject", pageId: opened.pages[0].id, object: other }]);
      opened = selectDocumentObjects(opened, opened.pages[0].id, [other.id]);
      const params = new URLSearchParams({ openDocumentText: createNativeSavePayload(opened).contents, displayName: "Opened.chemdraft" });
      window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}#${params}`);
      await act(async () => { window.dispatchEvent(new HashChangeEvent("hashchange")); });
      for (let turn = 0; turn < 50 && window.location.hash !== ""; turn++) await act(async () => { await Promise.resolve(); });
      expect(snapshot().document.id).toBe("doc_opened");
      if (snapshot().document.selection.objectIds.length === 0) await command("edit.selectAll");
      expect(molecules()).toHaveLength(1);
      expect(bondColorInput().disabled, "the opened structure is selected").toBe(false);
    }
    expect(documentKeys.at(-1), "another document is in front").not.toBe(keyA);
    // Closed: the input let go of focus (after New nothing is selected, so it is disabled and cannot hold it).
    expect(paletteContainer.ownerDocument.activeElement === bondColorInput() && !bondColorInput().disabled,
      "the chooser closed").toBe(false);
    // Back to tab A (the first tab): the preview was rolled back, nothing recorded.
    await command(activateDocumentTabCommandId("initial"));
    expect(molecules().map(object => object.id)).toEqual([moleculeId]);
    expect(molecules()[0]!.style.bondColor).toBe(BLACK);
    expect(canUndo()).toBe("false");
  });

  // Sol review, round 2, BLOCKING 1: a keyboard step in a field still focused after Ctrl+Tab is a new edit of the
  // tab in front, as on main.
  it("applies a keyboard step in the focused Bond Length field to the new tab after a switch", async () => {
    const field = () => paletteContainer.querySelector<HTMLInputElement>('input[aria-label="Target bond length"]')!;
    expect(field(), "the Bond Length field renders").not.toBeNull();
    await act(async () => {
      field().dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true }));
      field().focus();
    });
    expect(paletteContainer.ownerDocument.activeElement).toBe(field());
    const tabA = structuredClone(molecules());
    await command("document.nextTab");
    const tabB = structuredClone(molecules());
    expect(paletteContainer.ownerDocument.activeElement, "the field keeps focus").toBe(field());
    await act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true })); });
    await act(async () => { await Promise.resolve(); });
    expect(molecules()[0]!.id).toBe(tabB[0]!.id);
    expect(molecules()[0]!.atoms, "tab B's molecule changed").not.toEqual(tabB[0]!.atoms);
    expect(canUndo()).toBe("true");
    await command("document.previousTab");
    expect(molecules(), "tab A is unchanged").toEqual(tabA);
    expect(canUndo()).toBe("false");
  });
});

describe.each(["macos", "windows"] as const)("the art colour popover closes when the active document changes (%s)", platform => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(async () => {
    vi.clearAllMocks(); native.visible = false;
    container = document.createElement("div"); document.body.append(container);
    root = createRoot(container);
    await act(async () => root.render(createElement(PaletteWindow, { toolsetId: "core.art", platform })));
  });
  afterEach(async () => {
    await act(async () => root.unmount()); container.remove();
  });
  async function broadcast(documentKey: string) {
    const document = insertNativeArtGraphicObject(createPhase4Document(), { x: 100, y: 100 }, "tool.art.rect");
    const model = createArtInspectorModel({ document,
      selectedGraphicObjects: selectedGraphicObjectsForArtInspector(document), requestedPaintTarget: "fill" });
    await act(async () => broadcastToolsetTextStyle(createToolsetTextStylePayload(DefaultNativeTextStyle, "normal", model, "fill",
      undefined, undefined, undefined, false, false, undefined, undefined, documentKey)));
  }
  async function clickSwatch() {
    const swatch = container.querySelector<HTMLButtonElement>(".art-color-picker .toolbar-color-trigger")!;
    expect(swatch.disabled).toBe(false);
    await act(async () => {
      for (const type of ["pointerdown", "pointerup"]) {
        const event = new MouseEvent(type, { bubbles: true, button: 0 });
        Object.defineProperty(event, "pointerId", { value: 1 });
        swatch.dispatchEvent(event);
      }
      swatch.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
    });
  }

  it("hides the open colour popover on a new document key, and not on a snapshot of the same document", async () => {
    await broadcast("doc-A");
    await clickSwatch();
    expect(native.visible, "the chooser opened").toBe(true);
    await broadcast("doc-A"); // A selection or style update of the same document keeps it open.
    expect(native.visible).toBe(true);
    expect(native.close).not.toHaveBeenCalled();
    await broadcast("doc-B");
    expect(native.visible, "the chooser closed with the document change").toBe(false);
  });
});

// The text colour popover (a native popover window) applies its colour at once, through the ordinary palette
// command route as on main (one Undo entry per pick, keeping the HEX field focused), and closes without sending
// anything when the active document changes: a tab switch, New or Open.
describe.each(["macos", "windows"] as const)("the text colour popover (%s)", platform => {
  let root: Root;
  let popoverRoot: Root;
  let container: HTMLDivElement;
  let popoverContainer: HTMLDivElement;
  let textId: string;
  let commits: string[];
  let documentKeys: string[];
  const onCommit = (event: Event) => { commits.push((event as CustomEvent<{ commandId: string }>).detail.commandId); };
  const onSnapshot = (event: Event) => {
    const key = (event as CustomEvent<{ documentKey?: string }>).detail?.documentKey;
    if (key) documentKeys.push(key);
  };
  const snapshot = () => window.__CHEMDRAFT_AGENT__!.snapshot();
  const text = () => snapshot().document.pages[0].objects.find((object): object is TextObject => object.id === textId);
  const textColor = () => String(text()?.style.color ?? "").toLowerCase();
  const canUndo = () => container.querySelector("main")?.getAttribute("data-can-undo");
  async function command(id: string) {
    await act(async () => { await window.__CHEMDRAFT_AGENT__!.command(id); });
  }
  async function openPopover() {
    expect(native.content, "the popover listens for its content").toBeDefined();
    await act(async () => native.content!({ toolsetId: "core.text", kind: "textColor", openedAt: 7 } as never));
    expect(hex(), "the text colour chooser is open").not.toBeNull();
  }
  const hex = () => popoverContainer.querySelector<HTMLInputElement>(".color-hex-field input");
  async function typeHex(value: string) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(hex(), value);
      hex()!.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  beforeEach(async () => {
    commits = []; documentKeys = [];
    vi.clearAllMocks(); native.visible = false; native.content = undefined;
    window.addEventListener(PALETTE_COMMAND_COMMIT_EVENT, onCommit);
    window.addEventListener(TOOLSET_TEXT_STYLE_EVENT, onSnapshot);
    vi.stubGlobal("localStorage", new MemoryStorage());
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    window.history.replaceState(null, "", "/?agentBridge=1");
    const drawing = insertNativeTextObject(createPhase4Document("Tab A"), { x: 120, y: 120 }, "Label", { color: BLACK });
    textId = drawing.selection.objectIds[0]!;
    container = document.createElement("div"); document.body.append(container); root = createRoot(container);
    await act(async () => root.render(<MainWindow initialDocument={drawing} initialActiveToolCommandId="tool.select"
      initialPaletteMode="hidden" initialRulersVisible={false} initialCrosshairsVisible={false}
      nativePalette={false} shortcutPlatform={platform} />));
    popoverContainer = document.createElement("div"); document.body.append(popoverContainer);
    popoverRoot = createRoot(popoverContainer);
    await act(async () => popoverRoot.render(createElement(PalettePopoverWindow, { toolsetId: "core.text", prewarm: true, platform })));
    // A second tab, then back to A: the popover has heard the main window name its document.
    await command("document.new");
    await command("document.previousTab");
    expect(text(), "back on tab A").toBeDefined();
  });
  afterEach(async () => {
    window.removeEventListener(PALETTE_COMMAND_COMMIT_EVENT, onCommit);
    window.removeEventListener(TOOLSET_TEXT_STYLE_EVENT, onSnapshot);
    await act(async () => popoverRoot.unmount()); popoverContainer.remove();
    await act(async () => root.unmount()); container.remove();
    window.history.replaceState(null, "", "/"); delete window.__CHEMDRAFT_AGENT__;
    vi.restoreAllMocks(); vi.unstubAllGlobals();
  });

  it("applies a pick through the command route, keeping the field focused, as one Undo entry", async () => {
    await openPopover();
    await typeHex("#FF0000");
    expect(native.routed).toHaveBeenCalledWith(textCustomColorCommandId(RED),
      { preserveInputFocus: true, documentKey: documentKeys.at(-1) });
    expect(commits, "no chooser commit message").toEqual([]);
    expect(textColor()).toBe(RED);
    await command("edit.undo");
    expect(textColor()).toBe(BLACK);
    expect(canUndo(), "the pick was one entry").toBe("false");
  });

  // palette-value-applies-to-other-tab: a HEX value left by a click on another tab settles on the blur, and its
  // command can reach the main window after that tab is in front. It names the tab it was typed for and is dropped.
  it("drops a HEX value settled by its blur when it arrives after a tab switch", async () => {
    const keyA = documentKeys.at(-1);
    await openPopover();
    await act(async () => hex()!.focus());
    await typeHex("#F00"); // Shorthand: not applied until Return or blur.
    expect(native.routed).not.toHaveBeenCalled();
    const held: [string, { preserveInputFocus?: boolean; documentKey?: string } | undefined][] = [];
    native.routed.mockImplementation(async (commandId, options) => { held.push([commandId, options]); });
    await act(async () => hex()!.blur());
    expect(held.length, "the blur settled the value").toBeGreaterThan(0);
    for (const [commandId, options] of held) {
      expect(commandId).toBe(textCustomColorCommandId(RED));
      expect(options, "it names the tab it was typed for").toEqual({ preserveInputFocus: true, documentKey: keyA });
    }
    native.routed.mockReset();

    await command("document.nextTab");
    expect(documentKeys.at(-1)).not.toBe(keyA);
    const front = structuredClone(snapshot().document);
    // Rust delivers it late, as a native command naming tab A.
    await act(async () => {
      for (const [commandId, options] of held) {
        window.dispatchEvent(new CustomEvent("chemdraft:native-command", { detail: { commandId, documentKey: options?.documentKey } }));
      }
    });
    expect(snapshot().document, "the tab in front is untouched").toEqual(front);
    await command(activateDocumentTabCommandId("initial"));
    expect(textColor(), "tab A is untouched").toBe(BLACK);
    expect(canUndo()).toBe("false");
  });

  it.each(["tab switch", "New", "Open"] as const)("closes on a %s, and a later pick in it sends nothing", async change => {
    await openPopover();
    if (change === "tab switch") await command("document.nextTab");
    else if (change === "New") await command("document.new");
    else {
      const opened = { ...createPhase4Document("Opened drawing"), id: "doc_opened" };
      const params = new URLSearchParams({ openDocumentText: createNativeSavePayload(opened).contents, displayName: "Opened.chemdraft" });
      window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}#${params}`);
      await act(async () => { window.dispatchEvent(new HashChangeEvent("hashchange")); });
      for (let turn = 0; turn < 50 && window.location.hash !== ""; turn++) await act(async () => { await Promise.resolve(); });
      expect(snapshot().document.id).toBe("doc_opened");
    }
    expect(text(), "another document is in front").toBeUndefined();
    expect(native.popoverClosed, "the popover closed").toHaveBeenCalledWith("core.text", 7, undefined);
    const front = structuredClone(snapshot().document.pages[0].objects);
    await typeHex("#FF0000");
    expect(native.routed, "a pick in the closed popover sends nothing").not.toHaveBeenCalled();
    expect(commits).toEqual([]);
    expect(snapshot().document.pages[0].objects).toEqual(front);
    await command(activateDocumentTabCommandId("initial"));
    expect(textColor(), "tab A is untouched").toBe(BLACK);
    expect(canUndo()).toBe("false");
  });
});

// palette-value-applies-to-other-tab, late previews and cancels. The art colour chooser (a native popover window)
// settles a shorthand HEX value on blur by sending a preview and then a commit. Both name the tab it was typed for:
// if they reach the main window after another tab is in front, neither lands there, and that tab's history is
// unchanged. A cancel the chooser sent on Escape names its tab the same way, so arriving late it never cancels the
// new tab's own preview. Each tab has a selected black rectangle.
describe.each(["macos", "windows"] as const)("the art colour popover's late preview, commit and cancel (%s)", platform => {
  let root: Root;
  let popoverRoot: Root;
  let container: HTMLDivElement;
  let popoverContainer: HTMLDivElement;
  let documentKeys: string[];
  const released = new WeakSet<object>();
  let holding: Set<string>;
  let held: { type: string; detail: { commandId: string; documentKey?: string } }[];
  const hold = (event: Event) => {
    const detail = (event as CustomEvent<{ commandId: string; documentKey?: string }>).detail;
    if (released.has(detail) || !holding.has(event.type)) return;
    held.push({ type: event.type, detail });
    event.stopImmediatePropagation();
  };
  async function release() {
    holding.clear();
    const pending = held.splice(0);
    await act(async () => {
      for (const { type, detail } of pending) {
        released.add(detail);
        window.dispatchEvent(new CustomEvent(type, { detail }));
      }
    });
  }
  const onSnapshot = (event: Event) => {
    const key = (event as CustomEvent<{ documentKey?: string }>).detail?.documentKey;
    if (key) documentKeys.push(key);
  };
  const snapshot = () => window.__CHEMDRAFT_AGENT__!.snapshot();
  const objects = () => snapshot().document.pages[0].objects;
  const fillColor = () => String((objects()[0] as { style: { fillColor?: string } }).style.fillColor ?? "").toLowerCase();
  const canUndo = () => container.querySelector("main")?.getAttribute("data-can-undo");
  async function command(id: string) {
    await act(async () => { await window.__CHEMDRAFT_AGENT__!.command(id); });
  }
  const hex = () => popoverContainer.querySelector<HTMLInputElement>(".color-hex-field input")!;
  const wheel = () => popoverContainer.querySelector<HTMLInputElement>('input[type="color"][aria-label="System color wheel"]')!;
  async function openChooser(openedAt: number) {
    await act(async () => native.content!({ toolsetId: "core.art", kind: "artColor", openedAt } as never));
    expect(hex(), "the art colour chooser is open").not.toBeNull();
  }
  function rectangleDrawing(title: string, id?: string) {
    let drawing = createPhase4Document(title);
    if (id) drawing = { ...drawing, id };
    const rect = createNativeArtGraphicObject(drawing, { x: 120, y: 120 }, "tool.art.rect")!;
    rect.style.fillColor = BLACK;
    drawing = applyPatches(drawing, [{ op: "addObject", pageId: drawing.pages[0].id, object: rect }]);
    return selectDocumentObjects(drawing, drawing.pages[0].id, [rect.id]);
  }

  beforeEach(async () => {
    documentKeys = []; holding = new Set(); held = [];
    vi.clearAllMocks(); native.visible = false; native.content = undefined;
    // Registered before the main window mounts, so a held event never reaches it until released.
    for (const type of [PALETTE_COMMAND_PREVIEW_EVENT, PALETTE_COMMAND_COMMIT_EVENT, PALETTE_COMMAND_CANCEL_EVENT]) {
      window.addEventListener(type, hold);
    }
    window.addEventListener(TOOLSET_TEXT_STYLE_EVENT, onSnapshot);
    vi.stubGlobal("localStorage", new MemoryStorage());
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    window.history.replaceState(null, "", "/?agentBridge=1");
    container = document.createElement("div"); document.body.append(container); root = createRoot(container);
    await act(async () => root.render(<MainWindow initialDocument={rectangleDrawing("Tab A")} initialActiveToolCommandId="tool.select"
      initialPaletteMode="hidden" initialRulersVisible={false} initialCrosshairsVisible={false}
      nativePalette={false} shortcutPlatform={platform} />));
    popoverContainer = document.createElement("div"); document.body.append(popoverContainer);
    popoverRoot = createRoot(popoverContainer);
    await act(async () => popoverRoot.render(createElement(PalettePopoverWindow, { toolsetId: "core.art", prewarm: true, platform })));
    // Tab B: an opened drawing with its own selected rectangle and no history. Then back to tab A.
    const params = new URLSearchParams({
      openDocumentText: createNativeSavePayload(rectangleDrawing("Tab B", "doc_opened")).contents, displayName: "B.chemdraft"
    });
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}#${params}`);
    await act(async () => { window.dispatchEvent(new HashChangeEvent("hashchange")); });
    for (let turn = 0; turn < 50 && window.location.hash !== ""; turn++) await act(async () => { await Promise.resolve(); });
    expect(snapshot().document.id).toBe("doc_opened");
    if (snapshot().document.selection.objectIds.length === 0) await command("edit.selectAll");
    expect(snapshot().document.selection.objectIds).toHaveLength(1);
    await command(activateDocumentTabCommandId("initial"));
    expect(snapshot().document.id, "back on tab A").not.toBe("doc_opened");
    expect(fillColor()).toBe(BLACK);
  });
  afterEach(async () => {
    for (const type of [PALETTE_COMMAND_PREVIEW_EVENT, PALETTE_COMMAND_COMMIT_EVENT, PALETTE_COMMAND_CANCEL_EVENT]) {
      window.removeEventListener(type, hold);
    }
    window.removeEventListener(TOOLSET_TEXT_STYLE_EVENT, onSnapshot);
    await act(async () => popoverRoot.unmount()); popoverContainer.remove();
    await act(async () => root.unmount()); container.remove();
    window.history.replaceState(null, "", "/"); delete window.__CHEMDRAFT_AGENT__;
    vi.restoreAllMocks(); vi.unstubAllGlobals();
  });

  it("drops a shorthand HEX value's late preview and commit: tab B and its Undo history are unchanged", async () => {
    const keyA = documentKeys.at(-1);
    await openChooser(9);
    await act(async () => hex().focus());
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(hex(), "#F00");
      hex().dispatchEvent(new Event("input", { bubbles: true }));
    });
    holding = new Set([PALETTE_COMMAND_PREVIEW_EVENT, PALETTE_COMMAND_COMMIT_EVENT]);
    await act(async () => hex().blur());
    expect(held.map(event => event.type), "the blur settled the shorthand value").toEqual(
      [PALETTE_COMMAND_PREVIEW_EVENT, PALETTE_COMMAND_COMMIT_EVENT]);
    expect(held.map(event => event.detail.documentKey), "both name tab A").toEqual([keyA, keyA]);

    await command("document.nextTab");
    expect(snapshot().document.id).toBe("doc_opened");
    const tabB = structuredClone(objects());
    expect(canUndo(), "tab B has no history").toBe("false");
    await release();
    expect(objects(), "tab B is untouched").toEqual(tabB);
    expect(canUndo(), "tab B's history is unchanged").toBe("false");
    // Tab B's next edit records only itself: one Undo returns exactly to tab B as it was.
    await act(async () => {
      window.dispatchEvent(new CustomEvent(PALETTE_COMMAND_COMMIT_EVENT, { detail: { commandId: objectCustomColorCommandId(BLUE) } }));
    });
    expect(fillColor()).toBe(BLUE);
    await command("edit.undo");
    expect(objects(), "one Undo restores tab B").toEqual(tabB);
    expect(canUndo()).toBe("false");

    await command(activateDocumentTabCommandId("initial"));
    expect(fillColor(), "tab A is untouched").toBe(BLACK);
    expect(canUndo()).toBe("false");
  });

  it("a cancel sent on Escape for tab A that arrives late leaves tab B's own preview, which then commits", async () => {
    const keyA = documentKeys.at(-1);
    await openChooser(9);
    holding = new Set([PALETTE_COMMAND_CANCEL_EVENT]);
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(held.map(event => event.detail), "Escape sent one cancel naming tab A").toEqual(
      [{ commandId: "palette.preview.cancel", documentKey: keyA }]);

    await command("document.nextTab");
    const tabB = structuredClone(objects());
    await openChooser(10);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(wheel(), RED);
      wheel().dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(fillColor(), "tab B shows its own preview").toBe(RED);
    await release();
    expect(fillColor(), "the late cancel left tab B's preview").toBe(RED);
    await act(async () => wheel().dispatchEvent(new Event("change", { bubbles: true })));
    expect(fillColor()).toBe(RED);
    expect(canUndo(), "the pick committed on tab B").toBe("true");
    await command("edit.undo");
    expect(objects(), "one Undo restores tab B").toEqual(tabB);

    // On the same tab, a cancel still rolls the preview back.
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(wheel(), BLUE);
      wheel().dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(fillColor()).toBe(BLUE);
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(objects(), "Escape rolled tab B's preview back").toEqual(tabB);
    expect(canUndo()).toBe("false");
  });
});
