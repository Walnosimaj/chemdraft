// @vitest-environment jsdom
// Enter in the stretch boxes (double-click a corner handle: X and Y percent). A form with two fields and
// no submit button has no implicit submission, so Enter must keep the entry explicitly, once, with one
// undo step. Escape, Cancel and Enter while an input method composes are unchanged. The 3D rotate X/Y
// boxes (the same two-field shape) keep working.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import { depictSmiles2D } from "@chemdraft/ocl-adapter";
import { ensureRdkit, resetRdkitForTesting, setRdkitModuleLoader } from "@chemdraft/rdkit-adapter";
import { createSmilesMolecule } from "@chemdraft/document-workflow-core";
import { MainWindow } from "./MainWindow";
import { attachSpin3dModelFromConformer, createPhase4Document, getSelectedMolecule, insertNativeMolfileMolecule } from "./documentWorkflow";
import { quatFromAxisAngle } from "./interaction/rotation3d";
import { DOM_COMMAND_EVENT } from "./window-manager";

vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("@scena/react-ruler", () => ({ default: () => null }));
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("Enter in the two-field transform entries", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeAll(async () => {
    const vendor = resolve("packages/rdkit-adapter/vendor");
    const glue = resolve(vendor, "RDKit_minimal.js");
    const wasmBinary = new Uint8Array(readFileSync(resolve(vendor, "RDKit_minimal.wasm")));
    const factory = new Function("require", "__dirname", `${readFileSync(glue, "utf8")}\n;return initRDKitModule;`)(createRequire(glue), vendor);
    setRdkitModuleLoader(() => factory({ wasmBinary }));
    await ensureRdkit();
  }, 60_000);
  afterAll(resetRdkitForTesting);
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    window.history.replaceState(null, "", "/?agentBridge=1");
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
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

  async function mountStretch() {
    const doc: ChemDraftDocument = createPhase4Document("Stretch enter");
    const molecule = createSmilesMolecule(doc, { x: 200, y: 200 }, depictSmiles2D("CCO"), "CCO") as MoleculeObject;
    doc.pages[0].objects = [molecule];
    doc.selection.objectIds = [molecule.id];
    await act(async () => root.render(createElement(MainWindow, {
      initialDocument: doc, initialActiveToolCommandId: "tool.select", initialPaletteMode: "hidden",
      initialRulersVisible: false, initialCrosshairsVisible: false, nativePalette: false
    })));
    const { width, height } = doc.pages[0];
    const rect = { x: 0, y: 0, left: 0, top: 0, right: width, bottom: height, width, height, toJSON: () => ({}) } as DOMRect;
    for (const element of container.querySelectorAll<HTMLElement>(".page, .canvas-region")) element.getBoundingClientRect = () => rect;
    const corner = container.querySelector("[data-object-resize-corner]");
    expect(corner).not.toBeNull();
    await act(async () => { corner!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); });
    expect(stretchForm()).not.toBeNull();
  }
  async function type(label: string, value: string) {
    const input = field(label);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  /** One keydown on `target`; returns whether the app prevented its default. */
  async function press(target: Element, key: string, init: KeyboardEventInit = {}) {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
    await act(async () => { target.dispatchEvent(event); });
    return event.defaultPrevented;
  }
  const settleClose = async () => {
    // What closing the box does after Enter: a blur, then a click away on the canvas.
    await act(async () => { (document.activeElement as HTMLElement | null)?.blur(); });
    await act(async () => { container.querySelector(".canvas-region")?.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })); });
  };

  describe("stretch entry", () => {
    it.each([
      { name: "X", label: "X stretch percent", other: "Y stretch percent" },
      { name: "Y", label: "Y stretch percent", other: "X stretch percent" }
    ])("Enter from $name applies the size once, with one undo step, and closes the box", async ({ label, other }) => {
      await mountStretch();
      const start = objects();
      await type(label, "150");
      await type(other, "150");
      const preview = objects();
      expect(preview).not.toEqual(start);
      expect(await press(field(label), "Enter")).toBe(true);
      expect(stretchForm()).toBeNull();
      expect(status()).toBe("Stretch applied");
      expect(objects()).toEqual(preview);
      await settleClose();
      expect(objects()).toEqual(preview);
      await command("edit.undo");
      expect(objects()).toEqual(start);
      expect(status()).toBe("Undid Stretch molecule");
      await command("edit.undo");
      expect(status()).toBe("Nothing to undo");
      expect(objects()).toEqual(start);
    });

    it("Enter while an input method is composing does nothing", async () => {
      await mountStretch();
      await type("X stretch percent", "150");
      const preview = objects();
      expect(await press(field("X stretch percent"), "Enter", { isComposing: true })).toBe(false);
      expect(stretchForm()).not.toBeNull();
      expect(objects()).toEqual(preview);
    });

    it("Enter on the Cancel button does not keep; activating it cancels", async () => {
      await mountStretch();
      const start = objects();
      await type("X stretch percent", "150");
      const cancel = container.querySelector<HTMLButtonElement>('[aria-label="Cancel stretch entry"]')!;
      expect(await press(cancel, "Enter")).toBe(false);
      expect(stretchForm()).not.toBeNull();
      await act(async () => { cancel.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
      expect(stretchForm()).toBeNull();
      expect(objects()).toEqual(start);
      expect(status()).toBe("Stretch entry canceled");
    });

    it("Escape cancels and restores the start", async () => {
      await mountStretch();
      const start = objects();
      await type("Y stretch percent", "150");
      expect(await press(field("Y stretch percent"), "Escape")).toBe(true);
      expect(stretchForm()).toBeNull();
      expect(objects()).toEqual(start);
      expect(status()).toBe("Stretch entry canceled");
    });

    it("Enter with an invalid value behaves as clicking away: closes, unchanged, no undo step", async () => {
      await mountStretch();
      const start = objects();
      await type("X stretch percent", "abc");
      expect(status()).toBe("Enter valid X and Y stretch percentages");
      await press(field("X stretch percent"), "Enter");
      expect(stretchForm()).toBeNull();
      expect(status()).toBe("Stretch unchanged");
      expect(objects()).toEqual(start);
      await command("edit.undo");
      expect(status()).toBe("Nothing to undo");
    });
  });

  describe("3D rotate X/Y entry", () => {
    it.each(["X rotation degrees", "Y rotation degrees"])("Enter in %s still applies once", async label => {
      const source = insertNativeMolfileMolecule(createPhase4Document(), { x: 300, y: 300 },
        depictSmiles2D("F/C=C/F").molfile, "molfile-v2000");
      const molecule = getSelectedMolecule(source)!;
      const coords3d = Float64Array.from(molecule.atoms.flatMap(atom => [(atom.x - 300) / 20, (300 - atom.y) / 20, 0]));
      const initialDocument = attachSpin3dModelFromConformer(source, molecule.id, {
        coords3d, orientation: quatFromAxisAngle([1, 0, 0], 0)
      });
      await act(async () => root.render(createElement(MainWindow, {
        initialDocument, initialActiveToolCommandId: "tool.select", initialPaletteMode: "hidden",
        initialRulersVisible: false, initialCrosshairsVisible: false, nativePalette: true
      })));
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift", shiftKey: true, bubbles: true }));
      });
      const handle = container.querySelector<HTMLElement>("[data-selection-tilt3d-handle]")!;
      await act(async () => handle.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true })));
      const form = () => container.querySelector<HTMLFormElement>('[data-rotation-input-kind="xy"]');
      expect(form()).not.toBeNull();
      const before = objects();
      await type(label, "10");
      expect(await press(field(label), "Enter")).toBe(true);
      // The flatten commit lands after RDKit's stereo check; poll with React flushed.
      await vi.waitFor(async () => {
        await act(async () => {});
        expect(form()).toBeNull();
        expect(objects()).not.toEqual(before);
      }, { timeout: 5000 });
      await command("edit.undo");
      expect(objects()).toEqual(before);
    });
  });
});
