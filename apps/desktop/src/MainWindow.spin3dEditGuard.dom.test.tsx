// @vitest-environment jsdom
// Design C (spinhandle round 4): while the Spin 3D overlay is open every edit lands, as it does without Spin, and
// Spin gives way to it. A write that replaces the spun molecule closes the overlay first, without flattening
// (`installDocumentHistory`), and says "Spin 3D closed without flattening: the drawing changed" at once (the
// action's own later status may replace it, and it never reaches a later unrelated status). An edit elsewhere leaves Spin open. Flatten's own commit is exempt, also after the
// page-size question. Spin's own controls (Undo, Redo and Escape cancel; a click outside flattens; a drag
// rotates) and the commands that change nothing keep working. On macOS and Windows (the shortcutPlatform prop:
// the command modifier is Meta on macOS, Ctrl on Windows).
// Rounds 2 and 3 refused edits under Spin instead ("Close Spin 3D first"); every route they did not list
// edited the hidden drawing, and the flatten then refused ("the drawing changed while Spin 3D was open").
import { applyPatch, DocumentObjectSchema, type ChemDraftDocument, type MoleculeObject, type TextObject } from "@chemdraft/chem-core";
import type { ClipboardReadPayload } from "@chemdraft/clipboard-adapter";
import { depictSmiles2D } from "@chemdraft/ocl-adapter";
import { moleculeSmiles } from "@chemdraft/document-workflow-core";
import { ensureRdkit, resetRdkitForTesting, setRdkitModuleLoader } from "@chemdraft/rdkit-adapter";
import { computeStructureIdentifiers } from "@chemdraft/rdkit-adapter/identifiers";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MainWindow } from "./MainWindow";
import { getAssistantHistoryPort, guardWithWriteBase } from "./assistant/historyPort";
import { readClipboardPayload, writeClipboardText } from "./clipboard";
import { moleculeStructureBondColorCommandId, objectCustomColorCommandId } from "./commands";
import { attachSpin3dModelFromConformer, createPhase4Document, getSelectedMolecule, insertNativeMolfileMolecule } from "./documentWorkflow";
import { quatFromAxisAngle } from "./interaction/rotation3d";
import { spin3dViewClosedByEditStatus } from "./interactive3dStatus";
import { setNativePromptProvider } from "./nativePrompt";
import { ANALYSIS_WINDOW_ACTION_EVENT } from "./plugins/panelBridge";
import { commitUserEditForTests } from "./testing/userEditCommit";
import { installDomRdkitLoader } from "./testSupport/rdkitIdentity";
import { MemoryStorage } from "./testSupport/memoryStorage";
import { DOM_COMMAND_EVENT, PALETTE_COMMAND_COMMIT_EVENT, PALETTE_COMMAND_PREVIEW_EVENT } from "./window-manager";

const hoisted = vi.hoisted(() => ({
  runtime: undefined as import("./plugins/createPluginRuntime").DesktopPluginRuntime | undefined,
  selectionWarning: undefined as string | undefined
}));
// Records every close message the edit-close hook sets: it is set in the same batch as the action's own
// status, so the status line itself may never show it.
vi.mock("./interactive3dStatus", async original => {
  const actual = await original<typeof import("./interactive3dStatus")>();
  return { ...actual, spin3dViewClosedByEditStatus: vi.fn(actual.spin3dViewClosedByEditStatus) };
});
vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("./clipboard", async original => ({
  ...await original<typeof import("./clipboard")>(), writeClipboardText: vi.fn(), readClipboardPayload: vi.fn()
}));
// A selection read adds `hoisted.selectionWarning` (round 5, N1): a plugin command that ends with warnings.
vi.mock("./plugins/selectionSnapshot", async original => {
  const actual = await original<typeof import("./plugins/selectionSnapshot")>();
  return {
    ...actual,
    buildPluginSelectionSnapshot: (...args: Parameters<typeof actual.buildPluginSelectionSnapshot>) => {
      if (hoisted.selectionWarning && args[1]) args[1].push(hoisted.selectionWarning);
      return actual.buildPluginSelectionSnapshot(...args);
    }
  };
});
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
type Runtime = NonNullable<typeof hoisted.runtime>;
const CLOSED = "Spin 3D closed without flattening: the drawing changed";
const STALE = "Couldn't flatten: the drawing changed while Spin 3D was open. Reopen Spin 3D and try again.";
const ROUND3_REFUSAL = "Close Spin 3D first";
const HELD_REFUSAL = "Finish or cancel the current drag first";
const PASTED = "Pasted caption words";
const BLUE = "#0000ff";
const WRITER = "org.chemdraft.test.spinWriter";
const WRITE_MOLECULE = "plugin.spinWriter.recolor";
const INSERT_TEXT = "plugin.spinWriter.insert";
const PROPOSER = "org.chemdraft.test.spinProposer";

beforeAll(async () => {
  installDomRdkitLoader();
  installDomRdkitLoader(setRdkitModuleLoader);
  await ensureRdkit();
});
afterAll(() => resetRdkitForTesting());

/** A bent butane (no stereo, so every route below keeps its chemistry) that Clean Up redraws, with a 3D model
 *  for Spin 3D. `dx` moves it right: past the page's right edge, a rotation's flatten asks the page question. */
function bentButane(dx = 0, pageWidth?: number): ChemDraftDocument {
  const blank = createPhase4Document();
  if (pageWidth !== undefined) {
    const page = blank.pages[0];
    blank.pages[0] = { ...page, width: pageWidth, ...(page.layout ? { layout: { ...page.layout, widthPx: pageWidth } } : {}) };
  }
  const source = insertNativeMolfileMolecule(blank, { x: 300 + dx, y: 300 },
    depictSmiles2D("CCCC").molfile, "molfile-v2000");
  const molecule = getSelectedMolecule(source)!;
  const x = [260, 300, 302, 345];
  const y = [300, 300, 340, 338];
  const bent = applyPatch(source, { op: "updateObject", objectId: molecule.id,
    changes: { atoms: molecule.atoms.map((atom, index) => ({ ...atom, x: x[index]! + dx, y: y[index] })) } });
  const coords3d = Float64Array.from(x.flatMap((value, index) => [(value - 300) / 20, (300 - y[index]!) / 20, 0]));
  return attachSpin3dModelFromConformer(bent, molecule.id, { coords3d, orientation: quatFromAxisAngle([0, 0, 1], 0) });
}

/** The bent butane's engine exact mass as Validate stored it before the record kept its own precision. */
const STALE_BUTANE_EXACT_MASS = 58.0782503223;

/** `document` with its butane's record as an earlier Validate left it: the exact mass at full precision. */
function withStaleButaneRecord(document: ChemDraftDocument): ChemDraftDocument {
  const molecule = onlyMolecule(document)!;
  return applyPatch(document, { op: "updateObject", objectId: molecule.id,
    changes: { chemistry: { ...molecule.chemistry!, exactMass: STALE_BUTANE_EXACT_MASS } } });
}

/** Flatten keeps a molecule on a page it fits on, so the page-size question needs a page narrower than the
 *  molecule: 70 wide, with the bent butane (85 wide) across its right edge and its first carbon inside. */
const EDGE_DX = -240;
const NARROW_PAGE = 70;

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

const canonicalSmiles = (molecule: MoleculeObject) => moleculeSmiles(molecule, 0, [], computeStructureIdentifiers);

function onlyMolecule(document: ChemDraftDocument): MoleculeObject | undefined {
  return document.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule");
}

function recolorOf(document: ChemDraftDocument): ChemDraftDocument {
  const molecule = onlyMolecule(document)!;
  return applyPatch(document, { op: "updateObject", objectId: molecule.id, changes: { style: { ...molecule.style, bondColor: BLUE } } });
}

function caption(y: number): TextObject {
  return { id: `spin_caption_${y}`, type: "text", x: 80, y, width: 100, height: 20, rotation: 0, style: {}, text: "caption", spans: [] };
}

describe.each(["macos", "windows"] as const)("edits while Spin 3D is open on %s", platform => {
  let container: HTMLDivElement;
  let root: Root;
  let statusLog: string[];
  let observer: MutationObserver | undefined;
  const captureMethods = {
    set: Element.prototype.setPointerCapture, release: Element.prototype.releasePointerCapture,
    has: Element.prototype.hasPointerCapture
  };
  let actEnvironment: { had: boolean; value?: boolean };
  let execCommand: PropertyDescriptor | undefined;
  beforeEach(() => {
    execCommand = Object.getOwnPropertyDescriptor(document, "execCommand");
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
    window.history.replaceState(null, "", "/?agentBridge=1");
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    statusLog = [];
    vi.mocked(spin3dViewClosedByEditStatus).mockClear();
  });
  afterEach(async () => {
    observer?.disconnect();
    observer = undefined;
    await act(async () => root.unmount());
    container.remove();
    window.history.replaceState(null, "", "/");
    delete window.__CHEMDRAFT_AGENT__;
    hoisted.runtime = undefined;
    hoisted.selectionWarning = undefined;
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
  const closeStatuses = () => vi.mocked(spin3dViewClosedByEditStatus).mock.results.map(result => result.value as string);
  const overlay = () => container.querySelector<SVGSVGElement>("[data-spin3d-overlay]");
  const snapshot = () => window.__CHEMDRAFT_AGENT__!.snapshot().document;
  /** Whether the document has unsaved changes. */
  const dirty = () => window.__CHEMDRAFT_AGENT__!.snapshot().file.dirty;
  const canvas = () => container.querySelector<HTMLElement>(".canvas-region")!;
  const command = (commandId: string) => act(async () =>
    window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } })));
  const settle = async (rounds = 10) => { for (let round = 0; round < rounds; round += 1) await act(async () => { await Promise.resolve(); }); };
  const canUndoRedo = () => {
    const main = container.querySelector("main")!;
    return [main.getAttribute("data-can-undo"), main.getAttribute("data-can-redo")];
  };
  const activeTabId = () => container.querySelector('.document-tab[data-active="true"]')!.getAttribute("data-document-tab-id")!;
  const handlesShown = () => !!container.querySelector("[data-object-resize-corner]");
  /** The platform's command chord on `key`, sent at the canvas. */
  const commandKey = (key: string) => act(async () => {
    canvas().dispatchEvent(new KeyboardEvent("keydown", { key, code: `Key${key.toUpperCase()}`,
      metaKey: platform === "macos", ctrlKey: platform === "windows", bubbles: true, cancelable: true }));
  });
  const keyDown = (key: string, shiftKey = false) => act(async () => {
    canvas().dispatchEvent(new KeyboardEvent("keydown", { key, code: key, shiftKey, bubbles: true, cancelable: true }));
  });
  /** A clipboard event as the browser sends it after the clipboard key, with a clipboard behind it. */
  const clipboardEvent = async (type: "cut" | "paste") => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: {
      types: ["text/plain"], setData: vi.fn(), getData: (format: string) => format === "text/plain" ? PASTED : "", items: [], files: []
    } });
    await act(async () => { (globalThis.document.activeElement ?? globalThis.document.body).dispatchEvent(event); });
    await settle();
  };
  const palette = (event: string, commandId: string) => act(async () =>
    window.dispatchEvent(new CustomEvent(event, { detail: { commandId } })));

  async function mount(initial: ChemDraftDocument = bentButane()) {
    await act(async () => root.render(createElement(MainWindow, {
      initialDocument: initial, initialActiveToolCommandId: "tool.select", initialPaletteMode: "hidden",
      initialRulersVisible: false, initialCrosshairsVisible: false, nativePalette: true, shortcutPlatform: platform
    })));
    container.querySelector<HTMLElement>(".page")!.getBoundingClientRect = () => rectFor(initial);
    observer = new MutationObserver(() => { const text = status(); if (statusLog.at(-1) !== text) statusLog.push(text); });
    observer.observe(container, { subtree: true, childList: true, characterData: true });
    return initial;
  }

  async function openSpin(): Promise<SVGSVGElement> {
    await command("structure.spin3d");
    await vi.waitFor(() => expect(overlay()).toBeTruthy());
    const svg = overlay()!;
    svg.getBoundingClientRect = () => rectFor(snapshot());
    return svg;
  }

  async function expectFlattens(svg: SVGSVGElement) {
    await act(async () => pointer(svg, "pointerdown", 20, 20));
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(status()).toMatch(/^Flattened /);
    });
    expect(overlay()).toBeNull();
  }

  /** Waits until the drawing's pages differ from `from`. */
  async function changedFrom(from: ChemDraftDocument) {
    await vi.waitFor(async () => {
      await act(async () => { await Promise.resolve(); });
      expect(snapshot().pages).not.toEqual(from.pages);
    });
  }

  function registerWriter() {
    act(() => {
      hoisted.runtime!.registerPlugin({
        id: WRITER, name: "Spin Writer", version: "0.0.1", apiVersion: "^0.1.6", entry: "test:spin-writer",
        permissions: ["document.write"], contributes: { commands: [
          { id: WRITE_MOLECULE, title: "Recolor", requiredPermissions: ["document.write"] },
          { id: INSERT_TEXT, title: "Insert", requiredPermissions: ["document.write"] }
        ] }
      } as Parameters<Runtime["registerPlugin"]>[0], { commandHandlers: {
        [WRITE_MOLECULE]: context => {
          const molecule = onlyMolecule(snapshot())!;
          return context.documents.applyPatch!({ reason: "Recolor", patch: { op: "updateObject", objectId: molecule.id,
            changes: { style: { ...molecule.style, bondColor: BLUE } } } });
        },
        [INSERT_TEXT]: context => context.documents.applyPatch!({ reason: "Add label",
          patch: { op: "addObject", pageId: snapshot().pages[0].id, object: caption(520) } })
      } });
    });
  }
  async function runPlugin(commandId: string) {
    await act(async () => { await hoisted.runtime!.invokeCommand(commandId); });
    await settle();
  }

  let proposerRegistered = false;
  beforeEach(() => { proposerRegistered = false; });
  function proposeRecolor(): string {
    let proposalId = "";
    act(() => {
      const runtime = hoisted.runtime!;
      if (!proposerRegistered) {
        runtime.registerPlugin({ id: PROPOSER, name: "Spin Proposer", version: "0.1.0", apiVersion: "^0.1.14", entry: "test.js",
          permissions: ["document.proposePatch"] } as Parameters<Runtime["registerPlugin"]>[0]);
        proposerRegistered = true;
      }
      const molecule = onlyMolecule(snapshot())!;
      proposalId = runtime.host.proposePatch(PROPOSER, { reason: "Recolor bonds", patch: { op: "updateObject", objectId: molecule.id,
        changes: { style: { ...molecule.style, bondColor: BLUE } } } }).id;
    });
    return proposalId;
  }

  type Route = { name: string; prepare?: () => void; run: () => Promise<unknown> };
  const routes: Route[] = [
    { name: "Clean Up", run: () => command("structure.cleanup2d") },
    { name: "Flip Horizontal", run: () => command("layout.flipHorizontal") },
    { name: "Rotate 90°", run: () => command("layout.rotate90") },
    { name: "Delete", run: () => command("edit.deleteHoveredNativeTarget") },
    { name: "an arrow nudge", run: async () => { canvas().focus(); await keyDown("ArrowRight"); } },
    { name: "a Shift+arrow nudge", run: async () => { canvas().focus(); await keyDown("ArrowRight", true); } },
    // The key is left to the system clipboard (`shouldLetSystemClipboardHandleCommand`), which sends the cut event.
    { name: "Cut by its key", run: async () => { canvas().focus(); await commandKey("x"); await clipboardEvent("cut"); } },
    { name: "Cut by its cut event", run: async () => { canvas().focus(); await clipboardEvent("cut"); } },
    { name: "a palette style commit", run: () => palette(PALETTE_COMMAND_COMMIT_EVENT, objectCustomColorCommandId(BLUE)) },
    { name: "a Drawn Structure Settings commit", run: () => palette(PALETTE_COMMAND_COMMIT_EVENT, moleculeStructureBondColorCommandId(BLUE)) },
    { name: "a plugin applyPatch on the molecule", prepare: registerWriter, run: () => runPlugin(WRITE_MOLECULE) },
    { name: "a proposal accept", run: async () => {
      const proposalId = proposeRecolor();
      await act(async () => {
        window.dispatchEvent(new CustomEvent(ANALYSIS_WINDOW_ACTION_EVENT, { detail: { kind: "acceptPluginProposal", proposalId } }));
      });
      await settle();
    } }
  ];

  // Item 1 of the round 4 test list: each route lands as it does without Spin, the overlay closes, the status says
  // so, one Undo undoes it, Spin reopens and flattens, and the stale-flatten message never appears.
  it.each(routes)("$name lands, closes Spin 3D and says so; one Undo undoes it; Spin reopens and flattens", async route => {
    await mount();
    route.prepare?.();
    const svg = await openSpin();
    expect(handlesShown()).toBe(false);
    const before = snapshot();

    await route.run();
    await changedFrom(before);
    await vi.waitFor(() => expect(overlay()).toBeNull());
    await settle();
    const withSpin = snapshot();
    expect(svg.isConnected).toBe(false);
    expect(closeStatuses()).toContain(CLOSED);
    expect(status()).not.toBe(ROUND3_REFUSAL);
    // The selection frame comes back with the overlay gone (item 10), unless the edit removed the molecule.
    if (onlyMolecule(withSpin) && withSpin.selection.objectIds.length) expect(handlesShown()).toBe(true);

    await command("edit.undo");
    expect(snapshot().pages).toEqual(before.pages);

    // The same route without Spin lands the same drawing.
    await route.run();
    await changedFrom(before);
    await settle();
    expect(snapshot().pages).toEqual(withSpin.pages);
    expect(status()).not.toContain(CLOSED);
    await command("edit.undo");
    expect(snapshot().pages).toEqual(before.pages);

    await expectFlattens(await openSpin());
    expect(statusLog).not.toContain(STALE);
    expect(statusLog.some(text => text.includes(STALE))).toBe(false);
  });

  // Item 2: an edit elsewhere leaves the spun molecule as it was, so Spin stays open, and flatten works.
  it.each([
    { name: "a paste of new text by its paste event", prepare: () => undefined, run: async () => { canvas().focus(); await clipboardEvent("paste"); } },
    { name: "a plugin insert", prepare: registerWriter, run: () => runPlugin(INSERT_TEXT) }
  ])("$name lands and Spin 3D stays open; flatten then works", async route => {
    await mount();
    route.prepare();
    const svg = await openSpin();
    const before = snapshot();
    await route.run();
    await changedFrom(before);
    const after = snapshot();
    expect(after.pages[0].objects.length).toBe(before.pages[0].objects.length + 1);
    expect(onlyMolecule(after)).toBe(onlyMolecule(before));
    expect(overlay()).toBe(svg);
    expect(status()).not.toContain(CLOSED);
    await expectFlattens(svg);
    expect(statusLog.some(text => text.includes(STALE))).toBe(false);
  });

  // Item 3: the assistant's writes are never refused on Spin's account.
  describe("the assistant", () => {
    const recolor = (document: ChemDraftDocument, color: string) => {
      const molecule = onlyMolecule(document)!;
      return applyPatch(document, { op: "updateObject", objectId: molecule.id, changes: { style: { ...molecule.style, bondColor: color } } });
    };

    it("a push and two amends land as one Undo entry, with Spin 3D closed at the push", async () => {
      await mount();
      await openSpin();
      const before = snapshot();
      const port = getAssistantHistoryPort();
      const tabId = activeTabId();
      await act(async () => { port.push(tabId, before, recolor(before, "#ff0000"), "Assistant edit", guardWithWriteBase(port.writeBase?.(tabId))); });
      expect(overlay()).toBeNull();
      await settle();
      expect(closeStatuses()).toContain(CLOSED);
      await act(async () => { port.amend(tabId, recolor(snapshot(), "#00ff00"), "Assistant edit", guardWithWriteBase(port.writeBase?.(tabId))); });
      await act(async () => { port.amend(tabId, recolor(snapshot(), BLUE), "Assistant edit", guardWithWriteBase(port.writeBase?.(tabId))); });
      expect(onlyMolecule(snapshot())!.style.bondColor).toBe(BLUE);
      await command("edit.undo");
      expect(snapshot().pages).toEqual(before.pages);
      expect(canUndoRedo()[0]).toBe("false");
    });

    it("an amend that arrives during a held Spin rotation lands and closes Spin 3D", async () => {
      const initial = await mount();
      const port = getAssistantHistoryPort();
      const tabId = activeTabId();
      const before = snapshot();
      const pushed = applyPatch(before, { op: "addObject", pageId: before.pages[0].id, object: caption(520) });
      await act(async () => { port.push(tabId, before, pushed, "Assistant edit", guardWithWriteBase(port.writeBase?.(tabId))); });
      const svg = await openSpin();
      const molecule = getSelectedMolecule(initial)!;
      const start = { x: molecule.x + molecule.width / 2, y: molecule.y + molecule.height / 2 };
      await act(async () => {
        pointer(svg, "pointerdown", start.x, start.y);
        pointer(svg, "pointermove", start.x + 40, start.y + 25);
      });
      let thrown: unknown;
      await act(async () => {
        try { port.amend(tabId, recolor(snapshot(), BLUE), "Assistant edit", guardWithWriteBase(port.writeBase?.(tabId))); }
        catch (error) { thrown = error; }
      });
      expect(thrown).toBeUndefined();
      expect(overlay()).toBeNull();
      expect(onlyMolecule(snapshot())!.style.bondColor).toBe(BLUE);
      await settle();
      expect(closeStatuses()).toContain(CLOSED);
      await act(async () => pointer(svg, "pointerup", start.x + 40, start.y + 25));
      await command("edit.undo");
      expect(snapshot().pages).toEqual(before.pages);
    });

    it("the transcript's Undo is applied and closes Spin 3D", async () => {
      await mount();
      const port = getAssistantHistoryPort();
      const tabId = activeTabId();
      const before = snapshot();
      await act(async () => { port.push(tabId, before, recolor(before, BLUE), "Assistant edit", guardWithWriteBase(port.writeBase?.(tabId))); });
      const written = snapshot();
      expect(onlyMolecule(written)!.style.bondColor).toBe(BLUE);
      await openSpin();
      let undone = false;
      await act(async () => { undone = port.undo(tabId, written); });
      expect(undone).toBe(true);
      expect(overlay()).toBeNull();
      expect(snapshot().pages).toEqual(before.pages);
      await settle();
      expect(closeStatuses()).toContain(CLOSED);
    });
  });

  // Item 4: flatten's own commit is exempt, also when it waits behind the page-size question.
  it("flatten after the page-size question ends Flattened, never the closed message", async () => {
    const initial = await mount(bentButane(EDGE_DX, NARROW_PAGE));
    const pending: Array<(choice: string) => void> = [];
    const restore = setNativePromptProvider(() => new Promise(resolve => { pending.push(resolve as (choice: string) => void); }));
    try {
      const svg = await openSpin();
      // The first carbon, the one atom inside the page: the press lands on the molecule.
      const first = getSelectedMolecule(initial)!.atoms[0]!;
      const start = { x: first.x + 2, y: first.y };
      await act(async () => {
        pointer(svg, "pointerdown", start.x, start.y);
        pointer(svg, "pointermove", start.x - 20, start.y + 60);
      });
      await act(async () => new Promise(resolve => requestAnimationFrame(() => resolve(undefined))));
      await act(async () => pointer(svg, "pointerup", start.x - 20, start.y + 60));
      const before = snapshot();
      await act(async () => pointer(svg, "pointerdown", 20, 20));
      await vi.waitFor(async () => {
        await act(async () => { await Promise.resolve(); });
        expect(pending).toHaveLength(1);
      });
      expect(overlay()).toBe(svg);
      await act(async () => { pending[0]!("enlarge"); });
      await vi.waitFor(async () => {
        await act(async () => {});
        expect(status()).toMatch(/^Flattened /);
      });
      await settle();
      expect(status()).toMatch(/^Flattened /);
      expect(status()).not.toContain(CLOSED);
      expect(statusLog.some(text => text.includes(CLOSED) || text.includes(STALE))).toBe(false);
      expect(overlay()).toBeNull();
      expect(snapshot().pages[0].width).toBeGreaterThan(before.pages[0].width);
      expect(onlyMolecule(snapshot())!.atoms).not.toEqual(onlyMolecule(before)!.atoms);
    } finally { restore(); }
  });

  it("a plain flatten ends Flattened, never the closed message", async () => {
    await mount();
    await expectFlattens(await openSpin());
    await settle();
    expect(status()).toMatch(/^Flattened /);
    expect(statusLog.some(text => text.includes(CLOSED) || text.includes(STALE))).toBe(false);
  });

  // Item 5: an edit that lands while a flatten is still in flight cancels the session, and the flatten's
  // continuation commits nothing stale.
  it("an edit that lands while the flatten awaits wins; the flatten commits nothing", async () => {
    await mount();
    const svg = await openSpin();
    const before = snapshot();
    const recolored = (() => {
      const molecule = onlyMolecule(before)!;
      return applyPatch(before, { op: "updateObject", objectId: molecule.id, changes: { style: { ...molecule.style, bondColor: BLUE } } });
    })();
    await act(async () => {
      pointer(svg, "pointerdown", 20, 20); // the flatten starts and awaits its stereo perception
      expect(commitUserEditForTests(recolored, "Recolor")).toBe(true);
    });
    await settle(20);
    expect(overlay()).toBeNull();
    expect(closeStatuses()).toContain(CLOSED);
    expect(status()).not.toMatch(/^Flattened /);
    expect(onlyMolecule(snapshot())!.atoms).toEqual(onlyMolecule(before)!.atoms);
    expect(onlyMolecule(snapshot())!.style.bondColor).toBe(BLUE);
    await command("edit.undo");
    expect(snapshot().pages).toEqual(before.pages);
    expect(canUndoRedo()[0]).toBe("false");
  });

  // A plugin write waits while the page-size question is open (`isSnapshotSessionActive`), so it never lands
  // mid-flatten: the flatten commits first. An insert then lands on the flattened drawing; a recolor computed on
  // the molecule before the flatten is refused by the user-edit log (the flatten changed its target), as any
  // write based before a user edit to its target is. Either way nothing stale is committed.
  it.each([
    { name: "a plugin insert", commandId: INSERT_TEXT, lands: true },
    { name: "a plugin recolor of the spun molecule", commandId: WRITE_MOLECULE, lands: false }
  ])("$name during the flatten's page-size question waits for the flatten and commits nothing stale", async ({ commandId, lands }) => {
    const initial = await mount(bentButane(EDGE_DX, NARROW_PAGE));
    registerWriter();
    const pending: Array<(choice: string) => void> = [];
    const restore = setNativePromptProvider(() => new Promise(resolve => { pending.push(resolve as (choice: string) => void); }));
    try {
      const svg = await openSpin();
      const first = getSelectedMolecule(initial)!.atoms[0]!;
      const start = { x: first.x + 2, y: first.y };
      await act(async () => {
        pointer(svg, "pointerdown", start.x, start.y);
        pointer(svg, "pointermove", start.x - 20, start.y + 60);
      });
      await act(async () => new Promise(resolve => requestAnimationFrame(() => resolve(undefined))));
      await act(async () => pointer(svg, "pointerup", start.x - 20, start.y + 60));
      const before = snapshot();
      await act(async () => pointer(svg, "pointerdown", 20, 20));
      await vi.waitFor(async () => {
        await act(async () => { await Promise.resolve(); });
        expect(pending).toHaveLength(1);
      });
      let write: Promise<unknown> = Promise.resolve();
      await act(async () => { write = hoisted.runtime!.invokeCommand(commandId).then(() => undefined, error => error); });
      await settle();
      expect(snapshot()).toBe(before);
      await act(async () => { pending[0]!("enlarge"); });
      let outcome: unknown;
      await act(async () => { outcome = await write; });
      await settle(20);
      const after = snapshot();
      expect(overlay()).toBeNull();
      expect(statusLog.some(text => text.includes(STALE) || text.includes(CLOSED))).toBe(false);
      expect(statusLog.some(text => /^Flattened /.test(text))).toBe(true);
      // The flattened molecule is what stays: rotated, not recolored from the pre-flatten copy.
      expect(onlyMolecule(after)!.atoms).not.toEqual(onlyMolecule(before)!.atoms);
      expect(onlyMolecule(after)!.style.bondColor).not.toBe(BLUE);
      if (lands) {
        expect(outcome).toBeUndefined();
        expect(after.pages[0].objects).toHaveLength(before.pages[0].objects.length + 1);
        await command("edit.undo");
        expect(snapshot().pages[0].objects).toHaveLength(before.pages[0].objects.length);
        expect(onlyMolecule(snapshot())!.atoms).toEqual(onlyMolecule(after)!.atoms);
      } else {
        expect(String(outcome)).toContain("was changed while the plugin was working; nothing was written");
        expect(after.pages[0].objects).toHaveLength(before.pages[0].objects.length);
      }
    } finally { restore(); }
  });

  // Item 6: Spin's own controls.
  describe("Spin 3D's own controls", () => {
    it("Cmd/Ctrl+Z cancels Spin 3D and says so, leaving the drawing and its history", async () => {
      // The key resolves Undo only while there is something to undo (the shortcut registry skips a disabled
      // command), so the drawing first gets one edit.
      await mount();
      await command("page.setOrientation.landscape");
      const before = snapshot();
      const history = canUndoRedo();
      expect(history).toEqual(["true", "false"]);
      await openSpin();
      canvas().focus();
      await commandKey("z");
      expect(overlay()).toBeNull();
      expect(status()).toBe("Spin canceled");
      expect(snapshot()).toEqual(before);
      expect(canUndoRedo()).toEqual(history);
    });

    it.each(["edit.undo", "edit.redo"])("%s with an empty history cancels Spin 3D and steps nothing", async commandId => {
      await mount();
      const before = snapshot();
      expect(canUndoRedo()).toEqual(["false", "false"]);
      await openSpin();
      await command(commandId);
      expect(overlay()).toBeNull();
      expect(status()).toBe("Spin canceled");
      expect(snapshot()).toEqual(before);
      expect(canUndoRedo()).toEqual(["false", "false"]);
    });

    it("Escape cancels Spin 3D and says so, leaving the drawing", async () => {
      await mount();
      await openSpin();
      const before = snapshot();
      await act(async () => {
        canvas().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
      });
      expect(overlay()).toBeNull();
      expect(status()).toBe("Spin canceled");
      expect(snapshot()).toEqual(before);
    });

    it("a drag inside the overlay rotates the model and leaves the drawing; flatten then commits the rotation", async () => {
      const initial = await mount();
      const svg = await openSpin();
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
      expect(status()).not.toContain(CLOSED);
      expect(status()).not.toBe(HELD_REFUSAL);
      expect(overlay()).toBe(svg);
      expect(snapshot()).toEqual(before);
      await expectFlattens(svg);
      expect(getSelectedMolecule(snapshot())!.atoms).not.toEqual(molecule.atoms);
    });

    it("an edit key during a held rotation gets the drag message and changes nothing", async () => {
      const initial = await mount();
      const svg = await openSpin();
      const before = snapshot();
      const history = canUndoRedo();
      const molecule = getSelectedMolecule(initial)!;
      const start = { x: molecule.x + molecule.width / 2, y: molecule.y + molecule.height / 2 };
      await act(async () => {
        pointer(svg, "pointerdown", start.x, start.y);
        pointer(svg, "pointermove", start.x + 40, start.y + 25);
      });
      canvas().focus();
      await keyDown("ArrowRight");
      expect(status()).toBe(HELD_REFUSAL);
      await command("layout.flipHorizontal");
      expect(status()).toBe(HELD_REFUSAL);
      expect(snapshot()).toEqual(before);
      expect(canUndoRedo()).toEqual(history);
      expect(overlay()).toBe(svg);
      await act(async () => pointer(svg, "pointerup", start.x + 40, start.y + 25));
      await expectFlattens(svg);
    });
  });

  // Item 7: commands that change nothing keep Spin 3D open.
  it("Select All, About, Manage Plugins, Molecular Properties and Copy As run and keep Spin 3D open", async () => {
    await mount();
    const svg = await openSpin();
    const before = snapshot();
    const history = canUndoRedo();
    const open = vi.spyOn(window, "open").mockImplementation(() => null);

    await command("edit.selectAll");
    expect(overlay()).toBe(svg);
    await command("help.about");
    expect(open).toHaveBeenCalledOnce();
    for (const commandId of ["plugins.manage", "analyze.molecularProperties"]) {
      await command(commandId);
      await settle();
      expect(overlay(), commandId).toBe(svg);
      expect(status(), commandId).not.toContain(CLOSED);
    }
    await command("clipboard.copyAs.smiles");
    await vi.waitFor(() => expect(writeClipboardText).toHaveBeenCalled());
    expect(vi.mocked(writeClipboardText).mock.calls.at(-1)![0]).toBe("CCCC");

    expect(snapshot().pages).toEqual(before.pages);
    expect(canUndoRedo()).toEqual(history);
    expect(overlay()).toBe(svg);
    expect(statusLog.some(text => text.includes(CLOSED) || text === ROUND3_REFUSAL)).toBe(false);
    await expectFlattens(svg);
  });

  // Validate Selection is not a non-edit: when its record differs from the stored one (here a record from before
  // Validate kept masses at the record's precision), it writes the analysis onto the molecule as one Undo step
  // (`applyAnalysisToSelectedMolecule`), which flatten would refuse as stale. So it runs, lands, and closes Spin 3D,
  // and its own result replaces the closed message on the status line.
  it("Validate Selection runs, writes a changed analysis as one Undo entry and closes Spin 3D, keeping its own status", async () => {
    await mount(withStaleButaneRecord(bentButane()));
    const svg = await openSpin();
    const before = snapshot();
    expect(onlyMolecule(before)!.chemistry?.exactMass).toBe(STALE_BUTANE_EXACT_MASS);
    expect(canUndoRedo()).toEqual(["false", "false"]);
    await command("chemistry.validateSelection");
    await changedFrom(before);
    await settle();
    const validated = onlyMolecule(snapshot())!;
    // The record now states the engine's mass at the record's precision; the chemistry is the drawn butane's.
    expect(validated.chemistry).toMatchObject({ formula: "C4H10", exactMass: 58.07825, atomCount: 4, bondCount: 3 });
    expect(await canonicalSmiles(validated)).toBe("CCCC");
    expect(validated.atoms).toEqual(onlyMolecule(before)!.atoms);
    expect(svg.isConnected).toBe(false);
    expect(closeStatuses()).toContain(CLOSED);
    expect(status().trim().length).toBeGreaterThan(0);
    expect(statusLog.some(text => text.includes(STALE))).toBe(false);
    expect(dirty()).toBe(true);
    // Exactly one Undo entry.
    expect(canUndoRedo()).toEqual(["true", "false"]);
    await command("edit.undo");
    expect(snapshot().pages).toEqual(before.pages);
    expect(canUndoRedo()).toEqual(["false", "true"]);
  });

  // A record that already states what Validate computes is no write: the same document comes back, so nothing is
  // recorded, the document stays saved, and Spin 3D stays open (nothing it shows changed) and still flattens.
  it("Validate Selection on a record that is already correct records nothing, keeps the document saved and Spin 3D open", async () => {
    await mount();
    const svg = await openSpin();
    const before = snapshot();
    const history = canUndoRedo();
    expect(history).toEqual(["false", "false"]);
    expect(dirty()).toBe(false);
    const statusBefore = status();
    await command("chemistry.validateSelection");
    await vi.waitFor(async () => {
      await act(async () => { await Promise.resolve(); });
      expect(status()).not.toBe(statusBefore);
    });
    await settle();
    expect(status()).not.toContain(CLOSED);
    expect(status()).toMatch(/^Validated C4H10/);
    expect(snapshot().pages).toEqual(before.pages);
    expect(dirty()).toBe(false);
    expect(canUndoRedo()).toEqual(history);
    expect(closeStatuses()).not.toContain(CLOSED);
    expect(overlay()).toBe(svg);
    await expectFlattens(svg);
  });

  // Kept from round 3: a focused text field's own Paste, Cut and Select All are the field's, never the drawing's.
  it("Edit-menu Paste, Cut and Select All reach a focused text field and leave Spin 3D open", async () => {
    await mount();
    const svg = await openSpin();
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

    expect(status()).not.toContain(CLOSED);
    expect(snapshot()).toEqual(before);
    expect(canUndoRedo()).toEqual(history);
    expect(overlay()).toBe(svg);
    field.remove();
  });

  // Item 9: a chooser hover previews nothing under Spin (it would close it); the click applies and closes Spin.
  it.each([
    { name: "a style chooser", commandId: objectCustomColorCommandId(BLUE) },
    { name: "a Drawn Structure Settings chooser", commandId: moleculeStructureBondColorCommandId(BLUE) }
  ])("hovering $name previews nothing and keeps Spin 3D open; the click applies and closes it", async ({ commandId }) => {
    await mount();
    const svg = await openSpin();
    const before = snapshot();
    const history = canUndoRedo();
    await palette(PALETTE_COMMAND_PREVIEW_EVENT, commandId);
    await settle();
    expect(snapshot()).toEqual(before);
    expect(canUndoRedo()).toEqual(history);
    expect(overlay()).toBe(svg);
    await palette(PALETTE_COMMAND_COMMIT_EVENT, commandId);
    await settle();
    expect(overlay()).toBeNull();
    expect(closeStatuses()).toContain(CLOSED);
    expect(snapshot().pages).not.toEqual(before.pages);
    await command("edit.undo");
    expect(snapshot().pages).toEqual(before.pages);
  });

  // Round 5.
  describe("round 5", () => {
    const MOVE_FAR = "plugin.spinMover.moveFar";
    const READ_RECOLOR = "plugin.spinMover.readRecolor";
    const WRITE_THEN_FAIL = "plugin.spinMover.writeThenFail";
    const WARNING = "Selection note: one structure was read from storage.";
    function registerMover() {
      act(() => {
        hoisted.runtime!.registerPlugin({
          id: "org.chemdraft.test.spinMover", name: "Spin Mover", version: "0.0.1", apiVersion: "^0.1.6", entry: "test:spin-mover",
          permissions: ["document.write", "selection.read"], contributes: { commands: [
            { id: MOVE_FAR, title: "Move Far", requiredPermissions: ["document.write"] },
            { id: READ_RECOLOR, title: "Read Recolor", requiredPermissions: ["document.write", "selection.read"] },
            { id: WRITE_THEN_FAIL, title: "Write Then Fail", requiredPermissions: ["document.write"] }
          ] }
        } as Parameters<Runtime["registerPlugin"]>[0], { commandHandlers: {
          [MOVE_FAR]: context => {
            const molecule = onlyMolecule(snapshot())!;
            // Recolors the spun molecule and adds an object wider than the page: one write, one page question.
            return context.documents.applyPatch!({ reason: "Move Far", patch: { op: "batch", patches: [
              { op: "updateObject", objectId: molecule.id, changes: { style: { ...molecule.style, bondColor: BLUE } } },
              { op: "addObject", pageId: snapshot().pages[0].id,
                object: DocumentObjectSchema.parse({ id: "spin_oversized", type: "plus", x: 20, y: 20, width: 1500, height: 60 }) }
            ] } });
          },
          [READ_RECOLOR]: async context => {
            await context.selection!.getSelection();
            const molecule = onlyMolecule(snapshot())!;
            return context.documents.applyPatch!({ reason: "Recolor", patch: { op: "updateObject", objectId: molecule.id,
              changes: { style: { ...molecule.style, bondColor: BLUE } } } });
          },
          [WRITE_THEN_FAIL]: async context => {
            const molecule = onlyMolecule(snapshot())!;
            await context.documents.applyPatch!({ reason: "Recolor", patch: { op: "updateObject", objectId: molecule.id,
              changes: { style: { ...molecule.style, bondColor: BLUE } } } });
            throw new Error("the second step broke");
          }
        } });
      });
    }

    // The close message is set at the write; the action's own later status may replace it (accepted for 1.2.5).
    it("a plugin write that asks the page-size question lands and closes Spin 3D with the close message", async () => {
      await mount();
      registerMover();
      const pending: Array<(choice: string) => void> = [];
      const restore = setNativePromptProvider(() => new Promise(resolve => { pending.push(resolve as (choice: string) => void); }));
      try {
        await openSpin();
        const before = snapshot();
        let write: Promise<unknown> = Promise.resolve();
        await act(async () => { write = hoisted.runtime!.invokeCommand(MOVE_FAR).then(() => undefined, error => error); });
        await vi.waitFor(async () => {
          await act(async () => { await Promise.resolve(); });
          expect(pending).toHaveLength(1);
        });
        await act(async () => { pending[0]!("enlarge"); });
        let outcome: unknown;
        await act(async () => { outcome = await write; });
        await settle(20);
        expect(outcome).toBeUndefined();
        expect(snapshot().pages[0].width).toBeGreaterThan(before.pages[0].width);
        expect(overlay()).toBeNull();
        expect(status()).toContain("Spin Mover");
        expect(closeStatuses()).toContain(CLOSED);
      } finally { restore(); }
    });

    it("a plugin command that ends with warnings lands, closes Spin 3D with the close message and shows the warning", async () => {
      await mount();
      registerMover();
      hoisted.selectionWarning = WARNING;
      await openSpin();
      const before = snapshot();
      await command(READ_RECOLOR);
      await changedFrom(before);
      await settle(20);
      await vi.waitFor(async () => {
        await act(async () => { await Promise.resolve(); });
        expect(status()).toContain(WARNING);
      });
      expect(overlay()).toBeNull();
      expect(closeStatuses()).toContain(CLOSED);
    });

    it("a plugin command that writes and then fails closes Spin 3D with the close message and shows the failure", async () => {
      await mount();
      registerMover();
      await openSpin();
      const before = snapshot();
      await command(WRITE_THEN_FAIL);
      await changedFrom(before);
      await vi.waitFor(async () => {
        await act(async () => { await Promise.resolve(); });
        expect(status()).toContain("the second step broke");
      });
      expect(overlay()).toBeNull();
      expect(closeStatuses()).toContain(CLOSED);
    });

    it("the close message shows at once and never reaches a later unrelated status or another tab", async () => {
      await mount();
      await openSpin();
      await act(async () => {
        expect(commitUserEditForTests(recolorOf(snapshot()), "Recolor")).toBe(true);
      });
      await settle();
      expect(overlay()).toBeNull();
      expect(status()).toBe(CLOSED);
      // No user input in between: the next unrelated status stands alone.
      await command("page.setOrientation.landscape");
      await settle();
      expect(status()).not.toContain(CLOSED);
      const logged = statusLog.length;
      await command("document.new");
      await settle(20);
      expect(status()).not.toContain(CLOSED);
      expect(statusLog.slice(logged).some(text => text.includes(CLOSED))).toBe(false);
    });

    // N2: a tab switch with a typed rotation previewing on the spun molecule cancels Spin as a tab switch.
    it("a tab switch during a typed rotation preview cancels Spin with no close message on either tab", async () => {
      await mount();
      await command("layout.rotateMolecule");
      const input = container.querySelector<HTMLInputElement>('[aria-label="Z rotation degrees"]')!;
      expect(input).not.toBeNull();
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "30");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await command("structure.spin3d");
      await vi.waitFor(() => expect(overlay()).toBeTruthy());
      const firstTab = activeTabId();
      await command("document.new");
      await settle(20);
      expect(activeTabId()).not.toBe(firstTab);
      expect(overlay()).toBeNull();
      expect(status()).not.toContain("closed without flattening");
      await act(async () => container.querySelectorAll<HTMLElement>('[role="tab"]')[0]!.click());
      await settle(20);
      expect(activeTabId()).toBe(firstTab);
      expect(status()).not.toContain("closed without flattening");
      expect(statusLog.some(text => text.includes("closed without flattening"))).toBe(false);
    });

    // N3: the flatten exemption is one-shot.
    it("after a flatten, a transcript Undo that re-installs the flattened drawing closes a reopened Spin 3D", async () => {
      await mount();
      const port = getAssistantHistoryPort();
      const tabId = activeTabId();
      await expectFlattens(await openSpin());
      const flattened = snapshot();
      await act(async () => {
        port.push(tabId, flattened, recolorOf(flattened), "Assistant edit", guardWithWriteBase(port.writeBase?.(tabId)));
      });
      const written = snapshot();
      await command("edit.undo");
      expect(snapshot()).toBe(flattened);
      await command("edit.redo");
      expect(snapshot().pages).toEqual(written.pages);
      await openSpin();
      let undone = false;
      await act(async () => { undone = port.undo(tabId, snapshot()); });
      expect(undone).toBe(true);
      expect(overlay()).toBeNull();
      await settle();
      expect(closeStatuses()).toContain(CLOSED);
    });

    // H1: a Spin session cancelled while flatten's page-size question is open never commits.
    it.each(["enlarge", "keep"])("Escape during the flatten's page-size question, then %s: nothing commits", async answer => {
      const initial = await mount(bentButane(EDGE_DX, NARROW_PAGE));
      const pending: Array<(choice: string) => void> = [];
      const restore = setNativePromptProvider(() => new Promise(resolve => { pending.push(resolve as (choice: string) => void); }));
      try {
        const svg = await openSpin();
        const first = getSelectedMolecule(initial)!.atoms[0]!;
        const start = { x: first.x + 2, y: first.y };
        await act(async () => {
          pointer(svg, "pointerdown", start.x, start.y);
          pointer(svg, "pointermove", start.x - 20, start.y + 60);
        });
        await act(async () => new Promise(resolve => requestAnimationFrame(() => resolve(undefined))));
        await act(async () => pointer(svg, "pointerup", start.x - 20, start.y + 60));
        const before = snapshot();
        const history = canUndoRedo();
        await act(async () => pointer(svg, "pointerdown", 20, 20));
        await vi.waitFor(async () => {
          await act(async () => { await Promise.resolve(); });
          expect(pending).toHaveLength(1);
        });
        await act(async () => {
          canvas().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
        });
        expect(overlay()).toBeNull();
        await act(async () => { pending[0]!(answer); });
        await settle(20);
        expect(snapshot()).toBe(before);
        expect(canUndoRedo()).toEqual(history);
        expect(status()).not.toMatch(/^Flattened /);
        expect(statusLog.some(text => /^Flattened /.test(text))).toBe(false);
      } finally { restore(); }
    });
  });
});
