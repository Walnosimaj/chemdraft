// @vitest-environment jsdom
// Opening the stretch boxes from a corner handle. In the real app the resize press captures the pointer on
// the page, so the browser never sends the double-click to the handle: the second press has to open the
// boxes itself. These tests therefore drive pointerdown, pointerup, pointerdown on the handle and never
// dispatch a dblclick. Numeric entry stays limited to a whole molecule (commit a0aa558e); a corner drag,
// also one that starts soon after an earlier press, still resizes.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import { depictSmiles2D } from "@chemdraft/ocl-adapter";
import { resetRdkitForTesting, setRdkitModuleLoader } from "@chemdraft/rdkit-adapter";
import { createSmilesMolecule } from "@chemdraft/document-workflow-core";
import { MainWindow } from "./MainWindow";
import { createPhase4Document, insertNativeArtGraphicObject } from "./documentWorkflow";
import { DOM_COMMAND_EVENT } from "./window-manager";

vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("@scena/react-ruler", () => ({ default: () => null }));
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("double press on a corner handle opens the stretch boxes", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeAll(() => {
    const vendor = resolve("packages/rdkit-adapter/vendor");
    const glue = resolve(vendor, "RDKit_minimal.js");
    const wasmBinary = new Uint8Array(readFileSync(resolve(vendor, "RDKit_minimal.wasm")));
    const factory = new Function("require", "__dirname", `${readFileSync(glue, "utf8")}\n;return initRDKitModule;`)(createRequire(glue), vendor);
    setRdkitModuleLoader(() => factory({ wasmBinary }));
  });
  afterAll(resetRdkitForTesting);
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    for (const method of ["setPointerCapture", "releasePointerCapture", "hasPointerCapture"]) {
      Object.defineProperty(Element.prototype, method, { configurable: true, value: () => false });
    }
    window.history.replaceState(null, "", "/?agentBridge=1");
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    for (const method of ["setPointerCapture", "releasePointerCapture", "hasPointerCapture"]) Reflect.deleteProperty(Element.prototype, method);
    delete window.__CHEMDRAFT_AGENT__;
    window.history.replaceState(null, "", "/");
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const snapshot = () => window.__CHEMDRAFT_AGENT__!.snapshot();
  const objects = () => structuredClone(snapshot().document.pages[0].objects);
  const status = () => container.querySelector("[data-status-message]")?.textContent ?? "";
  const stretchForm = () => container.querySelector<HTMLFormElement>("[data-scale-input-popover]");
  const field = (label: string) => container.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;
  const command = (commandId: string) => act(async () => {
    window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } }));
  });
  const corner = () => container.querySelector<HTMLElement>("[data-object-resize-corner]")!;
  const page = () => container.querySelector<HTMLElement>(".page")!;

  /** jsdom has no PointerEvent constructor; this reaches the real React pointer handlers. */
  async function pointer(target: Element, type: "pointerdown" | "pointermove" | "pointerup", x: number, y: number, detail = 0) {
    const event = new MouseEvent(type, {
      bubbles: true, cancelable: true, button: 0, buttons: type === "pointerup" ? 0 : 1, clientX: x, clientY: y, detail
    });
    Object.defineProperties(event, { pointerId: { value: 7 }, isPrimary: { value: true }, pointerType: { value: "mouse" } });
    await act(async () => { target.dispatchEvent(event); });
  }
  /** A press and release on the handle, as the browser delivers them: up goes to the capturing page. */
  async function pressHandle(x: number, y: number) {
    await pointer(corner(), "pointerdown", x, y);
    await pointer(page(), "pointerup", x, y);
  }
  /** The first press and release, then the second press: the sequence that precedes the browser's dblclick. */
  async function doublePress(x: number, y: number) {
    await pressHandle(x, y);
    await pointer(corner(), "pointerdown", x, y);
    await pointer(page(), "pointerup", x, y);
  }

  async function mount(doc: ChemDraftDocument) {
    await act(async () => root.render(createElement(MainWindow, {
      initialDocument: doc, initialActiveToolCommandId: "tool.select", initialPaletteMode: "hidden",
      initialRulersVisible: false, initialCrosshairsVisible: false, nativePalette: false
    })));
    const { width, height } = doc.pages[0];
    const rect = { x: 0, y: 0, left: 0, top: 0, right: width, bottom: height, width, height, toJSON: () => ({}) } as DOMRect;
    for (const element of container.querySelectorAll<HTMLElement>(".page, .canvas-region")) element.getBoundingClientRect = () => rect;
  }
  /** Closes an open box the way the Cancel button does, then asks Undo what is left to undo. */
  async function expectNothingToUndo() {
    if (stretchForm()) {
      await act(async () => {
        container.querySelector<HTMLButtonElement>('[aria-label="Cancel stretch entry"]')!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
    }
    await command("edit.undo");
    expect(status()).toBe("Nothing to undo");
  }
  function moleculeDocument(selectWhole: boolean) {
    const doc = createPhase4Document("Stretch open");
    const molecule = createSmilesMolecule(doc, { x: 200, y: 200 }, depictSmiles2D("CCO"), "CCO") as MoleculeObject;
    doc.pages[0].objects = [molecule];
    doc.selection.objectIds = selectWhole ? [molecule.id] : [];
    return { doc, molecule };
  }
  async function type(label: string, value: string) {
    const input = field(label);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  it("opens for a whole molecule on the second press, with nothing changed and no undo step", async () => {
    await mount(moleculeDocument(true).doc);
    expect(corner()).not.toBeNull();
    const start = objects();
    await doublePress(260, 230);
    expect(stretchForm()).not.toBeNull();
    expect(field("X stretch percent").value).toBe("100");
    await expectNothingToUndo();
    expect(objects()).toEqual(start);
  });

  it("applies a typed 150 with Enter as one undo step", async () => {
    await mount(moleculeDocument(true).doc);
    expect(corner()).not.toBeNull();
    const start = objects();
    await doublePress(260, 230);
    expect(stretchForm()).not.toBeNull();
    await type("X stretch percent", "150");
    await type("Y stretch percent", "150");
    const preview = objects();
    expect(preview).not.toEqual(start);
    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    await act(async () => { field("X stretch percent").dispatchEvent(enter); });
    expect(stretchForm()).toBeNull();
    expect(status()).toBe("Stretch applied");
    expect(objects()).toEqual(preview);
    await command("edit.undo");
    expect(objects()).toEqual(start);
    await command("edit.undo");
    expect(status()).toBe("Nothing to undo");
  });

  it("does not open when only part of the molecule is selected", async () => {
    const { doc, molecule } = moleculeDocument(false);
    await mount(doc);
    const atom = molecule.atoms[0]!;
    const target = container.querySelector(`.native-molecule-object[data-object-id="${molecule.id}"]`)!;
    await pointer(target, "pointerdown", atom.x, atom.y);
    await pointer(page(), "pointerup", atom.x, atom.y);
    // The press selects one atom of the molecule, not the whole molecule.
    expect([...container.querySelectorAll("[data-selected-atom-id]")].map(element => element.getAttribute("data-selected-atom-id")))
      .toEqual([atom.id]);
    const start = objects();
    expect(container.querySelectorAll("[data-object-resize-corner]").length).toBeGreaterThan(0);
    await doublePress(260, 230);
    expect(stretchForm()).toBeNull();
    expect(objects()).toEqual(start);
    await expectNothingToUndo();
  });

  it("still resizes on a press and drag, also right after an earlier press or drag", async () => {
    await mount(moleculeDocument(true).doc);
    expect(corner()).not.toBeNull();
    const start = objects();
    // A press on one corner, then a drag from another within the double-press window: not a double press.
    const [first, second] = [...container.querySelectorAll<HTMLElement>("[data-object-resize-corner]")];
    expect(first.dataset.objectResizeCorner).not.toBe(second.dataset.objectResizeCorner);
    await pointer(first, "pointerdown", 260, 230);
    await pointer(page(), "pointerup", 260, 230);
    await pointer(second, "pointerdown", 260, 230);
    await pointer(page(), "pointermove", 300, 250);
    await pointer(page(), "pointermove", 340, 270);
    await pointer(page(), "pointerup", 340, 270);
    expect(stretchForm()).toBeNull();
    const resized = objects();
    expect(resized).not.toEqual(start);
    expect(status()).toMatch(/^(Resized|Stretched)/);
    // Drag, release, and drag again from the same handle at once: a real drag is not the first half of a double press.
    const again = container.querySelector<HTMLElement>(`[data-object-resize-corner="${second.dataset.objectResizeCorner}"]`)!;
    await pointer(again, "pointerdown", 340, 270);
    await pointer(page(), "pointermove", 380, 290);
    await pointer(page(), "pointerup", 380, 290);
    expect(stretchForm()).toBeNull();
    expect(objects()).not.toEqual(resized);
    // Each drag is one undo step, and the plain press left none.
    await command("edit.undo");
    expect(objects()).toEqual(resized);
    await command("edit.undo");
    expect(objects()).toEqual(start);
    await expectNothingToUndo();
  });

  it("leaves no resize and no undo step behind a double press", async () => {
    await mount(moleculeDocument(true).doc);
    expect(corner()).not.toBeNull();
    const start = objects();
    await doublePress(260, 230);
    expect(stretchForm()).not.toBeNull();
    await expectNothingToUndo();
    expect(objects()).toEqual(start);
  });

  it("art object: the second press still opens the boxes", async () => {
    const doc = insertNativeArtGraphicObject(createPhase4Document("Stretch open art"), { x: 300, y: 300 }, "tool.art.rect");
    expect(doc.selection.objectIds).toHaveLength(1);
    await mount(doc);
    expect(corner()).not.toBeNull();
    const start = objects();
    await doublePress(260, 230);
    expect(stretchForm()).not.toBeNull();
    expect(objects()).toEqual(start);
    await expectNothingToUndo();
  });
});
