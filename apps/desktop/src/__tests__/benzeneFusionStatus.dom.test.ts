// @vitest-environment jsdom
// Job pk-b-02: the rendered status line after a benzene fusion, by the ring tool and by the A key.
// A peri fusion on naphthalene gives ring carbons whose double bonds point into the old ring, so
// the status line reads string 4 (it read the sp3 string before job-pk-b-02, master ruling (b): the
// benzenoid-ring exemption was not intended); one undo restores the input; a clean fusion keeps
// today's text.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MoleculeObject } from "@chemdraft/chem-core";
import { depictSmiles2D } from "@chemdraft/ocl-adapter";
import { insertSmilesMolecule } from "@chemdraft/document-workflow-core";
import { MainWindow } from "../MainWindow";
import { createPhase4Document, nativeMoleculeInvalidAtomStates, selectDocumentObjects } from "../documentWorkflow";
import { saveKeybindingSettings } from "../keybindingSettings";
import { MemoryStorage } from "../testSupport/memoryStorage";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class TestResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const exocyclicStatus = "Fused ring is not benzene: a ring carbon's double bond points out of the ring. Check the structure.";
const heteroatomStatus = "Fused ring is not benzene: it passes through an atom that is not carbon. Check the structure.";

describe.each(["windows", "macos"] as const)("benzene fusion status line (%s)", platform => {
  let container: HTMLDivElement;
  let root: Root;
  let originalPlatform: PropertyDescriptor | undefined;

  beforeEach(() => {
    vi.stubGlobal("localStorage", new MemoryStorage());
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    saveKeybindingSettings({ scheme: "chemdraw" });
    originalPlatform = Object.getOwnPropertyDescriptor(navigator, "platform");
    Object.defineProperty(navigator, "platform", { value: platform === "windows" ? "Win32" : "MacIntel", configurable: true });
    HTMLElement.prototype.setPointerCapture = () => {};
    HTMLElement.prototype.releasePointerCapture = () => {};
    HTMLElement.prototype.hasPointerCapture = () => false;
    window.history.replaceState(null, "", "/?agentBridge=1");
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => { root.unmount(); });
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    window.history.replaceState(null, "", "/");
    delete window.__CHEMDRAFT_AGENT__;
    if (originalPlatform) Object.defineProperty(navigator, "platform", originalPlatform);
    else Reflect.deleteProperty(navigator, "platform");
  });

  const molecule = (): MoleculeObject => {
    const object = window.__CHEMDRAFT_AGENT__!.snapshot().document.pages[0].objects[0];
    if (object?.type !== "molecule") throw new Error("Expected molecule");
    return object;
  };
  const status = () => container.querySelector('[role="status"]')?.textContent;

  async function render(smiles: string, tool: "tool.benzene" | "tool.select") {
    const initial = insertSmilesMolecule(createPhase4Document("Fusion status"), { x: 300, y: 300 }, depictSmiles2D(smiles), smiles);
    await act(async () => {
      root.render(createElement(MainWindow, {
        initialActiveToolCommandId: tool,
        initialCrosshairsVisible: false,
        initialDocument: selectDocumentObjects(initial, initial.pages[0].id, []),
        initialPaletteMode: "hidden",
        initialRulersVisible: false,
        nativePalette: true
      }));
    });
    const rect = { x: 0, y: 0, left: 0, top: 0, right: 792, bottom: 612, width: 792, height: 612, toJSON: () => ({}) } as DOMRect;
    for (const element of container.querySelectorAll<HTMLElement>(".page, .canvas-region")) {
      element.getBoundingClientRect = () => rect;
    }
    await act(async () => { await Promise.resolve(); });
  }

  async function pointer(type: "pointerdown" | "pointermove" | "pointerup", point: { x: number; y: number }, buttons: number) {
    await act(async () => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons, clientX: point.x, clientY: point.y });
      Object.defineProperties(event, { pointerId: { value: 7 }, pointerType: { value: "mouse" }, isPrimary: { value: true } });
      container.querySelector(".page")!.dispatchEvent(event);
    });
  }

  async function press(key: string, modifiers: { metaKey?: boolean; ctrlKey?: boolean } = {}) {
    await act(async () => {
      (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...modifiers }));
    });
  }

  function midpoint(bondId: string) {
    const graph = molecule();
    const bond = graph.bonds.find(candidate => candidate.id === bondId)!;
    const from = graph.atoms.find(atom => atom.id === bond.fromAtomId)!;
    const to = graph.atoms.find(atom => atom.id === bond.toAtomId)!;
    return { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  }

  async function fuseBy(route: "tool" | "hotkey", bondId: string) {
    const point = midpoint(bondId);
    if (route === "tool") {
      await pointer("pointermove", point, 0);
      await pointer("pointerdown", point, 1);
      await pointer("pointerup", point, 0);
    } else {
      await pointer("pointermove", point, 0);
      expect(window.__CHEMDRAFT_AGENT__!.snapshot().hoveredNativeTarget).toMatchObject({ kind: "bond", bondId });
      await press("a");
    }
  }

  it.each(["tool", "hotkey"] as const)("a peri fusion on naphthalene shows string 4 once (%s), and one undo restores it", async route => {
    await render("c1ccc2ccccc2c1", route === "tool" ? "tool.benzene" : "tool.select");
    const before = molecule();
    await fuseBy(route, "b2");
    expect(molecule().atoms).toHaveLength(13);
    // job-pk-b-02, master ruling (b): string 4 (was the sp3 string).
    expect(status()).toBe(exocyclicStatus);
    await press("z", { metaKey: platform === "macos", ctrlKey: platform === "windows" });
    expect(molecule()).toEqual(before);
  });

  // Job pk-b-02, master ruling (a) as narrowed in round 9: a heteroatom IN the new ring may lose its
  // double bond, so fusing through pyridine's N commits 2H-quinolizine (the N with three single bonds), never a neutral N with four
  // bonds, and the status line shows string 3.
  it.each([
    ["tool", "b2"], ["tool", "b3"], ["hotkey", "b2"], ["hotkey", "b3"]
  ] as const)("a fusion on pyridine through its N (%s, %s) commits a valid product and shows string 3", async (route, bondId) => {
    await render("c1ccncc1", route === "tool" ? "tool.benzene" : "tool.select");
    await fuseBy(route, bondId);
    const fused = molecule();
    expect(fused.atoms).toHaveLength(10);
    expect(nativeMoleculeInvalidAtomStates(fused)).toEqual([]);
    const nitrogen = fused.atoms.find(atom => atom.element === "N")!;
    expect(fused.bonds.filter(bond => bond.fromAtomId === nitrogen.id || bond.toAtomId === nitrogen.id).map(bond => bond.order))
      .toEqual(["single", "single", "single"]);
    expect(status()).toBe(heteroatomStatus);
  });

  it.each(["tool", "hotkey"] as const)("a clean fusion keeps today's status text (%s)", async route => {
    await render("c1ccccc1", route === "tool" ? "tool.benzene" : "tool.select");
    await fuseBy(route, "b0");
    expect(molecule().atoms).toHaveLength(10);
    expect(status()).not.toMatch(/^Fused ring is not benzene/);
    if (route === "hotkey") expect(status()).toBe("Added fused benzene ring");
  });
});
