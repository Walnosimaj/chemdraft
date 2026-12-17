// @vitest-environment jsdom
// Job rot-pin, case 2 through the mounted window: the contract fixture (methoxide C-O, explicit -1 on
// O, a lone pair linked to O without the explicit flag) at stored rotation 90 and 180. A text typed
// with the real text tool is a commit that never touches the molecule, so the lone pair must stay
// linked to O (O lp 1, C lp 0) and O keeps its -1. Expected values are written by hand.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChemDraftDocument, ElectronMarkObject, MoleculeObject, TextObject } from "@chemdraft/chem-core";
import { MainWindow } from "./MainWindow";
import { DOM_COMMAND_EVENT } from "./window-manager";
import { electronMarkDrawing } from "../../../packages/document-workflow-core/test/electronMarkContractFixtures";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("@scena/react-ruler", () => ({ default: () => null }));

const objects = (document: ChemDraftDocument) => document.pages[0]!.objects;
const lonePairsOn = (document: ChemDraftDocument, atomId: string) => objects(document).filter((object): object is ElectronMarkObject =>
  object.type === "electron-mark" && object.markKind === "lone-pair" && object.anchor.kind === "atom" &&
  object.anchor.objectId === "A" && object.anchor.atomId === atomId).length;
const oxygen = (document: ChemDraftDocument) =>
  objects(document).find((object): object is MoleculeObject => object.type === "molecule" && object.id === "A")!
    .atoms.find(atom => atom.id === "o")!;
const texts = (document: ChemDraftDocument) => objects(document).filter((object): object is TextObject => object.type === "text");

describe.each([90, 180] as const)("rot-pin case 2 mounted: contract fixture at stored rotation %i", angle => {
  let container: HTMLDivElement;
  let root: Root;
  const pointerMethods = ["setPointerCapture", "releasePointerCapture", "hasPointerCapture"] as const;
  const pointerDescriptors = pointerMethods.map(method => Object.getOwnPropertyDescriptor(Element.prototype, method));
  beforeEach(() => {
    for (const method of pointerMethods) {
      Object.defineProperty(Element.prototype, method, { configurable: true,
        value: method === "hasPointerCapture" ? () => false : () => {} });
    }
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
    pointerMethods.forEach((method, index) => {
      const descriptor = pointerDescriptors[index];
      if (descriptor) Object.defineProperty(Element.prototype, method, descriptor);
      else Reflect.deleteProperty(Element.prototype, method);
    });
  });

  const snapshot = () => window.__CHEMDRAFT_AGENT__!.snapshot().document;
  const stubPage = () => {
    const page = container.querySelector<HTMLElement>(".page");
    if (page) page.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 792, bottom: 612, width: 792, height: 612, toJSON: () => ({}) });
  };
  async function pointer(type: string, point: { x: number; y: number }) {
    const scale = (window.__CHEMDRAFT_AGENT__!.snapshot().viewport as { scale: number }).scale;
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === "pointerdown" ? 1 : 0,
      clientX: point.x * scale, clientY: point.y * scale });
    Object.defineProperties(event, { pointerId: { value: 7 }, pointerType: { value: "mouse" }, isPrimary: { value: true } });
    await act(async () => { container.querySelector(".page")!.dispatchEvent(event); });
    stubPage();
  }
  async function settleUntil(condition: () => boolean, label: string) {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      if (condition()) return;
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    }
    throw new Error(`Timed out waiting for ${label}`);
  }

  it("opening the drawing, then a text typed with the text tool, leave the lone pair on O and O at -1", async () => {
    await act(async () => root.render(createElement(MainWindow, {
      initialDocument: electronMarkDrawing(angle), initialActiveToolCommandId: "tool.select", initialPaletteMode: "hidden",
      initialRulersVisible: false, initialCrosshairsVisible: false, nativePalette: false
    })));
    stubPage();
    // Mounting already settles the drawing; it must not move the pair either.
    expect(lonePairsOn(snapshot(), "o")).toBe(1);
    expect(lonePairsOn(snapshot(), "c")).toBe(0);
    expect(texts(snapshot())).toStrictEqual([]);

    await act(async () => { window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "tool.text" } })); });
    stubPage();
    await pointer("pointerdown", { x: 60, y: 60 });
    await pointer("pointerup", { x: 60, y: 60 });
    const editor = () => container.querySelector<HTMLTextAreaElement>(".text-object-editor");
    await settleUntil(() => editor() !== null, "the text editor");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(editor()!, "note");
      editor()!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { editor()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true })); });
    await settleUntil(() => editor() === null && texts(snapshot()).some(text => text.text === "note"), "the committed text");

    const after = snapshot();
    expect(texts(after).map(text => text.text)).toStrictEqual(["note"]);
    const pair = objects(after).find((object): object is ElectronMarkObject => object.id === "lp" && object.type === "electron-mark")!;
    expect(pair.anchor).toStrictEqual({ kind: "atom", objectId: "A", atomId: "o" });
    expect(lonePairsOn(after, "o")).toBe(1);
    expect(lonePairsOn(after, "c")).toBe(0);
    expect(oxygen(after)).toMatchObject({ formalCharge: -1, markCharge: -1 });
  });
});
