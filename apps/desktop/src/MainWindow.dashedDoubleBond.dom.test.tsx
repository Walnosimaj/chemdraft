// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChemDraftDocument, MoleculeObject } from "@chemdraft/chem-core";
import { MainWindow } from "./MainWindow";
import { applySingleBondToolAtPoint, createPhase4Document } from "./documentWorkflow";
import { DOM_COMMAND_EVENT } from "./window-manager";
import { MemoryStorage } from "./testSupport/memoryStorage";
import { bondDrawingToolCommandId } from "./commands";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
class TestResizeObserver { observe() {} unobserve() {} disconnect() {} }
const toolId = bondDrawingToolCommandId("double", "dashed");

describe("MainWindow double bond with one dashed line", () => {
  let container: HTMLDivElement, root: Root;
  let platformDescriptor: PropertyDescriptor | undefined;
  const captureMethods = ["setPointerCapture", "releasePointerCapture", "hasPointerCapture"] as const;
  let captures: (PropertyDescriptor | undefined)[];
  beforeEach(() => {
    platformDescriptor = Object.getOwnPropertyDescriptor(navigator, "platform");
    captures = captureMethods.map(name => Object.getOwnPropertyDescriptor(HTMLElement.prototype, name));
    for (const name of captureMethods) Object.defineProperty(HTMLElement.prototype, name, {
      configurable: true, value: name === "hasPointerCapture" ? () => false : () => {}
    });
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    vi.stubGlobal("localStorage", new MemoryStorage());
    window.history.replaceState(null, "", "/?agentBridge=1");
    container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount()); container.remove();
    captures.forEach((descriptor, i) => {
      if (descriptor) Object.defineProperty(HTMLElement.prototype, captureMethods[i]!, descriptor);
      else Reflect.deleteProperty(HTMLElement.prototype, captureMethods[i]!);
    });
    if (platformDescriptor) Object.defineProperty(navigator, "platform", platformDescriptor);
    else Reflect.deleteProperty(navigator, "platform");
    window.history.replaceState(null, "", "/"); delete window.__CHEMDRAFT_AGENT__;
    vi.restoreAllMocks(); vi.unstubAllGlobals();
  });

  const snapshot = () => window.__CHEMDRAFT_AGENT__!.snapshot();
  const molecule = () => snapshot().document.pages[0]!.objects.find((o): o is MoleculeObject => o.type === "molecule");
  const status = () => container.querySelector('[role="status"]')?.textContent;
  async function command(commandId: string) {
    await act(async () => { window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } })); });
  }
  async function click(target: Element, x: number, y: number) {
    await act(async () => {
      for (const type of ["pointerdown", "pointerup"]) {
        const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0,
          buttons: type === "pointerup" ? 0 : 1, clientX: x, clientY: y });
        Object.defineProperties(event, { pointerId: { value: 77 }, pointerType: { value: "mouse" }, isPrimary: { value: true } });
        target.dispatchEvent(event);
      }
    });
  }
  const middle = () => {
    const mol = molecule()!, bond = mol.bonds[0]!;
    const from = mol.atoms.find(a => a.id === bond.fromAtomId)!, to = mol.atoms.find(a => a.id === bond.toAtomId)!;
    return { mol, x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  };
  async function bondClick() {
    const { mol, x, y } = middle();
    await click(container.querySelector(`[data-object-id="${mol.id}"]`)!, x, y);
  }
  async function hoverAndPress(key: string) {
    const { x, y } = middle();
    await act(async () => {
      const event = new MouseEvent("pointermove", { bubbles: true, clientX: x, clientY: y, buttons: 0 });
      Object.defineProperties(event, { pointerId: { value: 77 }, pointerType: { value: "mouse" }, isPrimary: { value: true } });
      container.querySelector(".page")!.dispatchEvent(event);
    });
    expect(snapshot().hoveredNativeTarget).toMatchObject({ kind: "bond" });
    await act(async () => {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key, code: `Digit${key}`, bubbles: true, cancelable: true }));
    });
  }
  async function mount(initialDocument: ChemDraftDocument, tool: string) {
    await act(async () => root.render(createElement(MainWindow, {
      initialDocument, initialActiveToolCommandId: tool,
      initialPaletteMode: "hidden", initialRulersVisible: false, initialCrosshairsVisible: false, nativePalette: false
    })));
    const rect = { x: 0, y: 0, left: 0, top: 0, right: 792, bottom: 612, width: 792, height: 612, toJSON: () => ({}) } as DOMRect;
    for (const element of container.querySelectorAll<HTMLElement>(".page, .canvas-region")) element.getBoundingClientRect = () => rect;
  }

  it("places one with a click on the empty page", async () => {
    await mount(createPhase4Document("Place"), toolId);
    await click(container.querySelector(".page")!, 260, 260);
    expect(molecule()!.bonds).toEqual([expect.objectContaining({ order: "double", display: expect.objectContaining({ bondStyle: "dashed-second-line" }) })]);
    expect(status()).toBe("Inserted double bond with one line dashed molecule");
  });

  for (const platform of ["MacIntel", "Win32"]) {
    it(`edits a clicked bond like the Double Bond tool, and 2 then makes it plain (${platform})`, async () => {
      Object.defineProperty(navigator, "platform", { configurable: true, value: platform });
      await mount(applySingleBondToolAtPoint(createPhase4Document("Edit"), { x: 260, y: 260 }), "tool.bond");
      const single = molecule()!;
      await command(toolId);
      await bondClick();
      expect(molecule()!.bonds[0]).toMatchObject({ order: "double", display: { bondStyle: "dashed-second-line" } });
      expect(molecule()!.chemistry?.formula).toBe("C2H4");
      expect(status()).toBe("Set bond to a double bond with one line dashed");
      await command("edit.undo");
      expect(molecule()).toEqual(single);
      await command("edit.redo");
      const styled = molecule()!;
      // Clicked again, it moves its second line and keeps the style.
      await bondClick();
      expect(molecule()!.bonds[0]!.display?.bondStyle).toBe("dashed-second-line");
      expect(molecule()!.bonds[0]!.display?.doubleBondSide).not.toBe(styled.bonds[0]!.display?.doubleBondSide);
      expect(status()).toMatch(/^Double-bond position: /);
      await hoverAndPress("2");
      expect(molecule()!.bonds[0]).toMatchObject({ order: "double" });
      expect(molecule()!.bonds[0]!.display?.bondStyle).toBeUndefined();
      expect(status()).toBe("Set hovered bond to a plain double bond");
      await hoverAndPress("2");
      expect(status()).toMatch(/^Double-bond position: /);
    });
  }
});
