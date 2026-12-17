// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MoleculeObject } from "@chemdraft/chem-core";
import { MainWindow } from "./MainWindow";
import { applySingleBondToolAtNativeAtom, createPhase4Document, insertNativeSingleBondMolecule, rotateSelectedDocumentObjects90,
  selectDocumentObjects } from "./documentWorkflow";
import { commitUserEditForTests } from "./testing/userEditCommit";
import { saveKeybindingSettings } from "./keybindingSettings";
import { coreDrawingToolDefinitions } from "./drawingTools";
import { canonicalCommandId } from "./renamedCommands";
import * as hitTest from "./interaction/hitTest";
import { MemoryStorage } from "./testSupport/memoryStorage";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class TestResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

describe.each(["windows", "macos"] as const)("hover re-hit (%s shortcuts)", platform => {
  let container: HTMLDivElement;
  let root: Root;
  let originalPlatform: PropertyDescriptor | undefined;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    vi.stubGlobal("localStorage", new MemoryStorage());
    saveKeybindingSettings({ scheme: "chemdraw" });
    originalPlatform = Object.getOwnPropertyDescriptor(navigator, "platform");
    Object.defineProperty(navigator, "platform", { configurable: true, value: platform === "windows" ? "Win32" : "MacIntel" });
    window.history.replaceState(null, "", "/?agentBridge=1");
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    window.history.replaceState(null, "", "/");
    delete window.__CHEMDRAFT_AGENT__;
    if (originalPlatform) Object.defineProperty(navigator, "platform", originalPlatform);
    else Reflect.deleteProperty(navigator, "platform");
  });

  const snapshot = () => window.__CHEMDRAFT_AGENT__!.snapshot();
  const molecule = (): MoleculeObject => {
    const object = snapshot().document.pages[0].objects[0];
    if (object?.type !== "molecule") throw new Error("Expected molecule");
    return object;
  };

  async function mount(initial = insertNativeSingleBondMolecule(createPhase4Document("Hover re-hit"), { x: 300, y: 300 }), tool = "tool.bond") {
    await act(async () => root.render(createElement(MainWindow, {
      initialActiveToolCommandId: tool,
      initialCrosshairsVisible: false,
      initialDocument: selectDocumentObjects(initial, initial.pages[0].id, []),
      initialPaletteMode: "hidden",
      initialRulersVisible: false,
      nativePalette: true
    })));
    const rect = { x: 0, y: 0, left: 0, top: 0, right: 792, bottom: 612, width: 792, height: 612, toJSON: () => ({}) } as DOMRect;
    for (const element of container.querySelectorAll<HTMLElement>(".page, .canvas-region")) {
      element.getBoundingClientRect = () => rect;
      element.setPointerCapture = () => {};
      element.releasePointerCapture = () => {};
      element.hasPointerCapture = () => false;
    }
  }

  async function pointer(type: string, point: { x: number; y: number }, target: EventTarget = container.querySelector(".page")!) {
    if (target instanceof Element) {
      target.setPointerCapture = () => {};
      target.releasePointerCapture = () => {};
      target.hasPointerCapture = () => false;
    }
    const event = new MouseEvent(type, {
      bubbles: true, cancelable: true, button: 0, buttons: type === "pointerdown" ? 1 : 0,
      clientX: point.x, clientY: point.y
    });
    Object.defineProperties(event, { pointerId: { value: 7 }, pointerType: { value: "mouse" }, isPrimary: { value: true } });
    await act(async () => { target.dispatchEvent(event); });
  }

  async function pointerAs(
    type: string, point: { x: number; y: number },
    { pointerId, buttons, shiftKey = false }: { pointerId: number; buttons: number; shiftKey?: boolean },
    target: EventTarget = container.querySelector(".page")!
  ) {
    if (target instanceof Element) {
      target.setPointerCapture = () => {};
      target.releasePointerCapture = () => {};
      target.hasPointerCapture = () => false;
    }
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons, clientX: point.x, clientY: point.y, shiftKey });
    Object.defineProperties(event, { pointerId: { value: pointerId }, pointerType: { value: "touch" }, isPrimary: { value: pointerId === 7 } });
    await act(async () => { target.dispatchEvent(event); });
  }

  async function press(key: string, history = false, shiftKey = false) {
    await act(async () => {
      (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", {
        key, bubbles: true, cancelable: true, shiftKey,
        metaKey: history && platform === "macos", ctrlKey: history && platform === "windows"
      }));
    });
  }

  async function hoverBond() {
    const current = molecule();
    const bond = current.bonds[0]!;
    const from = current.atoms.find(atom => atom.id === bond.fromAtomId)!;
    const to = current.atoms.find(atom => atom.id === bond.toAtomId)!;
    await pointer("pointermove", { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 });
    expect(snapshot().hoveredNativeTarget).toMatchObject({ kind: "bond", bondId: bond.id });
    return bond;
  }

  it("applies a second bond key without moving the pointer", async () => {
    await mount();
    const bond = await hoverBond();
    await press("2");
    expect(molecule().bonds.find(candidate => candidate.id === bond.id)!.order).toBe("double");
    await press("1");
    expect(molecule().bonds.find(candidate => candidate.id === bond.id)!.order).toBe("single");
    expect(snapshot().hoveredNativeTarget).toMatchObject({ kind: "bond", bondId: bond.id });
  });

  it("applies consecutive element keys to the same atom in the compatibility preset", async () => {
    saveKeybindingSettings({ scheme: "chemdraw" });
    await mount();
    const atom = molecule().atoms[0]!;
    await pointer("pointermove", atom);
    await press("n");
    expect(molecule().atoms[0]).toMatchObject({ id: atom.id, element: "N" });
    await press("o");
    expect(molecule().atoms[0]).toMatchObject({ id: atom.id, element: "O" });
    expect(snapshot().hoveredNativeTarget).toMatchObject({ kind: "atom", atomId: atom.id });
  });

  it.each([
    ["b", false, false, "Br"], ["B", true, false, "B"],
    ["B", false, true, "Br"], ["b", true, true, "B"]
  ] as const)("uses physical B (%s, Shift=%s, Caps Lock=%s) as %s", async (key, shiftKey, capsLock, element) => {
    saveKeybindingSettings({ scheme: "chemdraw" });
    await mount();
    await pointer("pointermove", molecule().atoms[0]!);
    const event = new KeyboardEvent("keydown", { key, code: "KeyB", shiftKey, bubbles: true, cancelable: true });
    vi.spyOn(event, "getModifierState").mockImplementation(modifier => modifier === "CapsLock" && capsLock);
    await act(async () => { document.body.dispatchEvent(event); });
    expect(molecule().atoms[0]?.element).toBe(element);
  });

  it("uses an overridden hover key and frees its original key", async () => {
    saveKeybindingSettings({ scheme: "chemdraw", overrides: { chemdraw: { atom: { "atom.setHoveredElement.Br": ["D"] } } } });
    await mount();
    await pointer("pointermove", molecule().atoms[0]!);
    await press("b");
    expect(molecule().atoms[0]?.element).toBe("C");
    await press("D", false, true);
    expect(molecule().atoms[0]?.element).toBe("Br");
  });

  it("reacquires a drawn bond under the Bond tool after 2, then off/on, then 3", async () => {
    await mount(createPhase4Document("Draw then hover"));
    await pointer("pointerdown", { x: 300, y: 300 });
    await pointer("pointermove", { x: 340, y: 300 });
    await pointer("pointerup", { x: 340, y: 300 });
    const bond = molecule().bonds[0]!;
    const [from, to] = molecule().atoms;
    const point = { x: (from!.x + to!.x) / 2, y: (from!.y + to!.y) / 2 };
    const visual = () => container.querySelector(`[data-page-svg-object-visual="${molecule().id}"], [data-object-id="${molecule().id}"]`)!;
    await pointer("pointermove", point, visual());
    expect(snapshot().hoveredNativeTarget).toMatchObject({ kind: "bond", bondId: bond.id });
    await press("2");
    expect(molecule().bonds[0]!.order).toBe("double");
    await pointer("pointermove", { x: 500, y: 450 });
    expect(snapshot().hoveredNativeTarget).toBeUndefined();
    await pointer("pointermove", point, visual());
    expect(snapshot().hoveredNativeTarget).toMatchObject({ kind: "bond", bondId: bond.id });
    await press("3");
    expect(molecule().bonds[0]!.order).toBe("triple");
    expect(snapshot().activeToolCommandId).toBe("tool.bond");
  });

  it.each(["object", "page"])("reacquires hover after drawing from an atom with release on %s", async release => {
    await mount();
    const visual = () => container.querySelector(`[data-page-svg-object-visual="${molecule().id}"], [data-object-id="${molecule().id}"]`)!;
    const atom = molecule().atoms[0]!;
    await pointer("pointermove", atom, visual());
    await pointer("pointerdown", atom, visual());
    const tip = { x: atom.x - 22, y: atom.y + 22 };
    await pointer("pointermove", tip, visual());
    await pointer("pointerup", tip, release === "page" ? container.querySelector(".page")! : visual());
    expect(molecule().bonds).toHaveLength(2);
    const bond = await hoverBond();
    await press("2");
    expect(molecule().bonds.find(candidate => candidate.id === bond.id)!.order).toBe("double");
    await pointer("pointermove", { x: 500, y: 450 });
    expect(snapshot().hoveredNativeTarget).toBeUndefined();
    const from = molecule().atoms.find(candidate => candidate.id === bond.fromAtomId)!;
    const to = molecule().atoms.find(candidate => candidate.id === bond.toAtomId)!;
    await pointer("pointermove", { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }, visual());
    expect(snapshot().hoveredNativeTarget).toMatchObject({ kind: "bond", bondId: bond.id });
    await press("3");
    expect(molecule().bonds.find(candidate => candidate.id === bond.id)!.order).toBe("triple");
  });

  it.each(coreDrawingToolDefinitions.filter(tool => !("disabledReason" in tool && tool.disabledReason)))(
    "reacquires bond hover after key edits under $commandId", async tool => {
      await mount();
      const original = molecule();
      const bond = original.bonds[0]!;
      const [from, to] = original.atoms;
      const point = { x: (from!.x + to!.x) / 2, y: (from!.y + to!.y) / 2 };
      await act(async () => { await window.__CHEMDRAFT_AGENT__!.command(tool.commandId); });
      expect(snapshot().activeToolCommandId, tool.commandId).toBe(canonicalCommandId(tool.commandId));
      const visual = () => container.querySelector(`[data-page-svg-object-visual="${molecule().id}"], [data-object-id="${molecule().id}"]`)!;
      await pointer("pointermove", point, visual());
      await press("1");
      await press("2");
      expect(molecule().bonds[0]!.order, tool.commandId).toBe("double");
      await pointer("pointermove", { x: 500, y: 450 });
      expect(snapshot().hoveredNativeTarget, tool.commandId).toBeUndefined();
      await pointer("pointermove", point, visual());
      expect(snapshot().hoveredNativeTarget, tool.commandId).toMatchObject({ kind: "bond", bondId: bond.id });
      await press("3");
      expect(molecule().bonds[0]!.order, tool.commandId).toBe("triple");
      expect(snapshot().activeToolCommandId, tool.commandId).toBe(canonicalCommandId(tool.commandId));
    }
  );

  it("re-hits the original attachment atom after sprouting a ring", async () => {
    await mount();
    const atom = molecule().atoms[0]!;
    await pointer("pointermove", atom);
    await press("6");
    expect(molecule().atoms.length).toBeGreaterThan(2);
    // The ring attaches through a new bond: the original atom stays at the pointer, so the
    // ordinary atom-first hover resolver picks it, rather than a newly sprouted ring atom.
    expect(molecule().atoms.find(candidate => candidate.id === atom.id)).toMatchObject({ x: atom.x, y: atom.y });
    expect(snapshot().hoveredNativeTarget).toMatchObject({ kind: "atom", atomId: atom.id });
    await press("n");
    expect(molecule().atoms.find(candidate => candidate.id === atom.id)!.element).toBe("N");
    expect(molecule().atoms.filter(candidate => candidate.element === "N")).toHaveLength(1);
  });

  it("re-hits after keyboard undo and redo without pointer movement", async () => {
    await mount();
    const bond = await hoverBond();
    await press("2");
    await press("z", true);
    expect(molecule().bonds[0]!.order).toBe("single");
    expect(snapshot().hoveredNativeTarget).toMatchObject({ kind: "bond", bondId: bond.id });
    await press("z", true, true);
    expect(molecule().bonds[0]!.order).toBe("double");
    expect(snapshot().hoveredNativeTarget).toMatchObject({ kind: "bond", bondId: bond.id });
    await press("1");
    expect(molecule().bonds[0]!.order).toBe("single");
  });

  it("clears the hover when deleting the bond leaves empty canvas under the pointer", async () => {
    await mount();
    const bond = await hoverBond();
    const resolve = vi.spyOn(hitTest, "nativeMoleculeCanvasHoverTarget");
    await press("Delete");
    expect(molecule().bonds.some(candidate => candidate.id === bond.id)).toBe(false);
    expect(snapshot().hoveredNativeTarget).toBeUndefined();
    expect(resolve).toHaveBeenCalled();
  });

  it("does not re-hit the old canvas position after the pointer leaves the canvas", async () => {
    await mount();
    await hoverBond();
    await press("2");
    await pointer("pointerout", { x: 900, y: 700 });
    await pointer("pointermove", { x: 900, y: 700 }, document.body);
    const resolve = vi.spyOn(hitTest, "nativeMoleculeCanvasHoverTarget");
    await press("z", true);
    expect(molecule().bonds[0]!.order).toBe("single");
    expect(snapshot().hoveredNativeTarget).toBeUndefined();
    expect(resolve).not.toHaveBeenCalled();
    const before = molecule();
    await press("2");
    expect(molecule()).toEqual(before);
  });

  it.each(["blur", "hidden"])("waits for pointer movement after %s", async reason => {
    await mount();
    const bond = await hoverBond();
    await press("2");
    await act(async () => {
      if (reason === "blur") window.dispatchEvent(new Event("blur"));
      else {
        vi.spyOn(document, "hidden", "get").mockReturnValue(true);
        document.dispatchEvent(new Event("visibilitychange"));
      }
    });
    expect(snapshot().hoveredNativeTarget).toBeUndefined();
    const resolve = vi.spyOn(hitTest, "nativeMoleculeCanvasHoverTarget");
    await press("z", true);
    expect(molecule().bonds[0]!.order).toBe("single");
    expect(snapshot().hoveredNativeTarget).toBeUndefined();
    expect(resolve).not.toHaveBeenCalled();
    await press("2");
    expect(molecule().bonds[0]!.order).toBe("single");
    await hoverBond();
    await press("2");
    expect(molecule().bonds.find(candidate => candidate.id === bond.id)!.order).toBe("double");
  });

  // C-00 (owner-ruled): while a pointer drag is held, Undo and Redo do nothing but say so. The
  // document, both history stacks and the gesture stay as they are.
  const BLOCKED = "Finish or cancel the current drag first";
  const status = () => container.querySelector("[data-status-message]")?.textContent;
  const stacks = () => {
    const main = container.querySelector("main")!;
    return [main.getAttribute("data-can-undo"), main.getAttribute("data-can-redo")];
  };
  const command = async (commandId: string) => {
    await act(async () => { await window.__CHEMDRAFT_AGENT__!.command(commandId); });
  };
  // A foreign history write during a hold. Owner decision 2 (F-undo-write-mid-drag) refuses a menu command
  // while a gesture is held, so the write is Rotate 90° of `objectIds` (every object by default), computed
  // from the live document as a write that read it would be, and committed from outside the gesture through
  // the commit funnel. The refused menu Rotate 90° comes first and changes nothing.
  const rotateFromOutside = async (objectIds?: string[]) => {
    const live = snapshot().document;
    await command("layout.rotate90");
    expect(status()).toBe(BLOCKED);
    expect(snapshot().document).toBe(live);
    const page = live.pages[0]!;
    const written = rotateSelectedDocumentObjects90(selectDocumentObjects(live, page.id, objectIds ?? page.objects.map(object => object.id)));
    expect(written).not.toBe(live);
    await act(async () => { expect(commitUserEditForTests(written, "Rotate 90° Clockwise")).toBe(true); });
  };
  const bondMidpoint = (bondId: string) => {
    const current = molecule();
    const bond = current.bonds.find(candidate => candidate.id === bondId)!;
    const from = current.atoms.find(atom => atom.id === bond.fromAtomId)!;
    const to = current.atoms.find(atom => atom.id === bond.toAtomId)!;
    return { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  };

  // Undo (and Redo) pressed during a held gesture are blocked and re-hit nothing.
  async function expectHistoryBlocked(keys: ReadonlyArray<{ shift: boolean }>) {
    const document = snapshot().document;
    const stacksBefore = stacks();
    const hoverBefore = snapshot().hoveredNativeTarget;
    const resolve = vi.spyOn(hitTest, "nativeMoleculeCanvasHoverTarget");
    for (const { shift } of keys) {
      await press("z", true, shift);
      expect(status()).toBe(BLOCKED);
      expect(snapshot().document).toBe(document);
      expect(stacks()).toEqual(stacksBefore);
      expect(snapshot().hoveredNativeTarget).toEqual(hoverBefore);
    }
    expect(resolve).not.toHaveBeenCalled();
    resolve.mockRestore();
  }

  it("does not re-hit during an armed pointer gesture", async () => {
    await mount();
    const bond = await hoverBond();
    await press("2");
    await pointer("pointerdown", { x: 500, y: 400 });
    expect(status()).not.toBe(BLOCKED);
    await expectHistoryBlocked([{ shift: false }]);
    expect(molecule().bonds.find(candidate => candidate.id === bond.id)!.order).toBe("double");
    expect(snapshot().hoveredNativeTarget).toBeUndefined();
    await pointer("pointercancel", { x: 500, y: 400 });
    // Once the gesture is canceled, Undo works again.
    await press("z", true);
    expect(status()).not.toBe(BLOCKED);
    expect(molecule().bonds.find(candidate => candidate.id === bond.id)!.order).toBe("single");
  });

  // Redo held during a drag must be blocked, not ignored: with an entry on the redo stack, the
  // Redo press itself sets the status and leaves the entry, the document and the hover alone.
  it("blocks Redo during a held gesture and redoes once it is released", async () => {
    await mount();
    const bond = await hoverBond();
    const order = () => molecule().bonds.find(candidate => candidate.id === bond.id)!.order;
    await press("2");
    expect(order()).toBe("double");
    await press("z", true);
    expect(order()).toBe("single");
    expect(stacks()[1]).toBe("true");
    const midpoint = { x: 500, y: 400 };
    await pointer("pointerdown", midpoint);
    // Nothing has said BLOCKED yet, so only the Redo press below can set it.
    expect(status()).not.toBe(BLOCKED);
    const document = snapshot().document;
    const stacksBefore = stacks();
    const hoverBefore = snapshot().hoveredNativeTarget;
    const resolve = vi.spyOn(hitTest, "nativeMoleculeCanvasHoverTarget");
    await press("z", true, true);
    expect(status()).toBe(BLOCKED);
    expect(snapshot().document).toBe(document);
    expect(stacks()).toEqual(stacksBefore);
    expect(stacks()[1]).toBe("true");
    expect(order()).toBe("single");
    expect(snapshot().hoveredNativeTarget).toEqual(hoverBefore);
    expect(resolve).not.toHaveBeenCalled();
    resolve.mockRestore();
    await pointer("pointercancel", midpoint);
    expect(order()).toBe("single");
    expect(stacks()).toEqual(stacksBefore);
    // A canceled gesture leaves hover for the next pointer move; move back over the bond.
    await hoverBond();
    const rehit = vi.spyOn(hitTest, "nativeMoleculeCanvasHoverTarget");
    await press("z", true, true);
    expect(status()).not.toBe(BLOCKED);
    expect(order()).toBe("double");
    expect(stacks()[1]).not.toBe("true");
    // The redo re-hits the pointer's position, which is on the redone bond.
    expect(rehit).toHaveBeenCalled();
    rehit.mockRestore();
    expect(snapshot().hoveredNativeTarget).toMatchObject({ kind: "bond", objectId: molecule().id, bondId: bond.id });
  });

  // Holds a part move of the hovered bond with pointer 7 after the "2" key made it double (Select tool, on a
  // three-carbon chain, so the bond is a part and not the whole molecule): the bond, selected as a part, is
  // pressed at its midpoint and dragged, so it follows the pointer and its preview is in the document. Undo
  // during the hold is blocked (C-00) and so is the menu's Rotate 90° (decision 2); a foreign history write
  // (Rotate 90° of everything, committed from outside the gesture) then stops the drag, leaving pointer 7's
  // button down. A placement press is no longer used here: a write that reaches one is refused whole
  // (decision 3b by refusal), so it cannot stop it. The move is kept as its own Undo step under the write
  // (decision 3): history afterwards is [..., "2", move, rotate], and `unrotated` is the moved chain, which
  // one Undo returns to. The last hover position is the held pointer's, over the moved bond's midpoint. The
  // returned midpoint is the rotated bond's; the rotation moves the bond off that position.
  async function disarmHeldGesture() {
    const ethane = insertNativeSingleBondMolecule(createPhase4Document("Hover re-hit"), { x: 300, y: 300 });
    const start = ethane.pages[0].objects[0] as MoleculeObject;
    await mount(applySingleBondToolAtNativeAtom(ethane, { objectId: start.id, kind: "atom", atomId: start.atoms[1]!.id, distanceToPointer: 0 }),
      "tool.select");
    expect(molecule().atoms).toHaveLength(3);
    const bond = await hoverBond();
    await press("2");
    expect(molecule().bonds.find(candidate => candidate.id === bond.id)!.order).toBe("double");
    // Queried at each press: selecting a part renders the molecule's element anew.
    const moleculeElement = () => container.querySelector(`[data-object-id="${molecule().id}"]`)!;
    const original = molecule();
    const pressPoint = bondMidpoint(bond.id);
    await pointerAs("pointerdown", pressPoint, { pointerId: 7, buttons: 1, shiftKey: true }, moleculeElement());
    await pointerAs("pointerup", pressPoint, { pointerId: 7, buttons: 0, shiftKey: true });
    expect(snapshot().selectedNativeMoleculePart).toMatchObject({ objectId: original.id, kind: "bond", bondId: bond.id });
    // Ten seconds later, so the drag's press is not the second press of a double press.
    const realNow = Date.now.bind(Date);
    vi.spyOn(Date, "now").mockImplementation(() => realNow() + 10_000);
    await pointerAs("pointerdown", pressPoint, { pointerId: 7, buttons: 1 }, moleculeElement());
    for (const step of [1, 2, 3]) {
      await pointerAs("pointermove", { x: pressPoint.x - 4 * step, y: pressPoint.y + 8 * step }, { pointerId: 7, buttons: 1 });
    }
    // The bond followed the pointer: the move's preview is in the document.
    const unrotated = molecule();
    expect(unrotated.atoms).not.toEqual(original.atoms);
    expect(bondMidpoint(bond.id).x).toBeCloseTo(pressPoint.x - 12, 0);
    expect(bondMidpoint(bond.id).y).toBeCloseTo(pressPoint.y + 24, 0);
    await expectHistoryBlocked([{ shift: false }]);
    expect(molecule()).toEqual(unrotated);
    expect(molecule().bonds.find(candidate => candidate.id === bond.id)!.order).toBe("double");
    expect(snapshot().hoveredNativeTarget).toBeUndefined();
    await rotateFromOutside();
    expect(status()).toBe("Drag stopped by another edit. Undo steps back through it");
    expect(snapshot().document.pages[0].objects).toHaveLength(1);
    const rotated = molecule();
    expect(rotated.atoms).not.toEqual(unrotated.atoms);
    expect(rotated.bonds.find(candidate => candidate.id === bond.id)!.order).toBe("double");
    expect(snapshot().hoveredNativeTarget).toBeUndefined();
    const midpoint = bondMidpoint(bond.id);
    return { bond, midpoint, unrotated, rotated };
  }

  it("re-hits again once the pointer of a gesture the undo stopped is released", async () => {
    const { bond, unrotated, rotated } = await disarmHeldGesture();
    // The stopped gesture's release commits nothing.
    const drawn = snapshot().document;
    const stacksDrawn = stacks();
    await pointer("pointerup", { x: 500, y: 400 });
    expect(snapshot().document).toEqual(drawn);
    expect(stacks()).toEqual(stacksDrawn);
    expect(molecule()).toEqual(rotated);
    // No pointer move: the undo re-hits the last canvas position, where the unrotated bond is again.
    await press("z", true);
    expect(status()).not.toBe(BLOCKED);
    expect(molecule()).toEqual(unrotated);
    expect(snapshot().hoveredNativeTarget).toMatchObject({ kind: "bond", objectId: molecule().id, bondId: bond.id });
    // The redo turns the bond away from that position, and the re-hit follows it.
    await press("z", true, true);
    expect(molecule()).toEqual(rotated);
    expect(snapshot().hoveredNativeTarget).toBeUndefined();
    await press("z", true);
    expect(molecule()).toEqual(unrotated);
    expect(snapshot().hoveredNativeTarget).toMatchObject({ kind: "bond", objectId: molecule().id, bondId: bond.id });
  });

  it("sets no hover from a held pointer's moves after an undo stopped its gesture", async () => {
    const { bond, midpoint } = await disarmHeldGesture();
    await pointerAs("pointermove", midpoint, { pointerId: 7, buttons: 1 });
    expect(snapshot().hoveredNativeTarget).toBeUndefined();
    await pointerAs("pointermove", { x: midpoint.x + 1, y: midpoint.y }, { pointerId: 7, buttons: 1 });
    expect(snapshot().hoveredNativeTarget).toBeUndefined();
    await pointerAs("pointerup", midpoint, { pointerId: 7, buttons: 0 });
    await pointerAs("pointermove", midpoint, { pointerId: 7, buttons: 0 });
    expect(snapshot().hoveredNativeTarget).toMatchObject({ kind: "bond", objectId: molecule().id, bondId: bond.id });
  });

  it("keeps a held pointer's hold through another pointer's press and release", async () => {
    const { bond, midpoint, unrotated, rotated } = await disarmHeldGesture();
    await pointerAs("pointerdown", { x: 900, y: 700 }, { pointerId: 9, buttons: 1 }, document.body);
    await pointerAs("pointermove", { x: 901, y: 700 }, { pointerId: 9, buttons: 0 }, document.body);
    await pointerAs("pointerup", { x: 900, y: 700 }, { pointerId: 9, buttons: 0 }, document.body);
    await pointerAs("pointercancel", { x: 900, y: 700 }, { pointerId: 9, buttons: 0 }, document.body);
    await pointerAs("pointermove", midpoint, { pointerId: 7, buttons: 1 });
    expect(snapshot().hoveredNativeTarget).toBeUndefined();
    // The disarmed drag no longer blocks history, but its held pointer's hold stops the re-hit.
    const resolve = vi.spyOn(hitTest, "nativeMoleculeCanvasHoverTarget");
    await press("z", true);
    expect(status()).not.toBe(BLOCKED);
    expect(molecule()).toEqual(unrotated);
    expect(snapshot().hoveredNativeTarget).toBeUndefined();
    expect(resolve).not.toHaveBeenCalled();
    resolve.mockRestore();
    await pointerAs("pointerup", midpoint, { pointerId: 7, buttons: 0 });
    // No pointer move: the redo re-hits the last canvas position, over the bond.
    await press("z", true, true);
    expect(molecule()).toEqual(rotated);
    expect(molecule().bonds.find(candidate => candidate.id === bond.id)!.order).toBe("double");
    expect(snapshot().hoveredNativeTarget).toMatchObject({ kind: "bond", objectId: molecule().id, bondId: bond.id });
  });

  it("ends the hold of a stopped gesture when the window loses focus", async () => {
    const { bond, midpoint, unrotated, rotated } = await disarmHeldGesture();
    await act(async () => { window.dispatchEvent(new Event("blur")); });
    // The release may have happened elsewhere; a later report of the button still down is stale.
    await pointerAs("pointermove", midpoint, { pointerId: 7, buttons: 1 });
    expect(snapshot().hoveredNativeTarget).toMatchObject({ kind: "bond", objectId: molecule().id, bondId: bond.id });
    // History re-hits at the pointer: the undo turns the bond away from it, the redo back under it.
    await press("z", true);
    expect(status()).not.toBe(BLOCKED);
    expect(molecule()).toEqual(unrotated);
    expect(snapshot().hoveredNativeTarget).toBeUndefined();
    await press("z", true, true);
    expect(molecule()).toEqual(rotated);
    expect(snapshot().hoveredNativeTarget).toMatchObject({ kind: "bond", objectId: molecule().id, bondId: bond.id });
  });

  // 1.2.3 review: a foreign history write that stops a molecule MOVE drag holds that pointer's hover
  // off until its release, as for every other drag it stops. C-00: Undo itself is blocked while the
  // move is held, and so is the menu's Rotate 90° (decision 2), so a Rotate 90° committed from outside
  // the gesture stops it here.
  it("holds hover off for the pointer of a molecule move that an undo stopped", async () => {
    await mount();
    const bond = await hoverBond();
    await press("2");
    await command("tool.select");
    const pressPoint = bondMidpoint(bond.id);
    const atomsBefore = molecule().atoms;
    // Press on the molecule's own element: the whole-object move (`objectDragRef`).
    const moleculeElement = container.querySelector(`[data-object-id="${molecule().id}"]`)!;
    expect(moleculeElement).not.toBeNull();
    await pointerAs("pointerdown", pressPoint, { pointerId: 7, buttons: 1 }, moleculeElement);
    await pointerAs("pointermove", { x: pressPoint.x + 30, y: pressPoint.y + 20 }, { pointerId: 7, buttons: 1 });
    await pointerAs("pointermove", { x: pressPoint.x + 40, y: pressPoint.y + 25 }, { pointerId: 7, buttons: 1 });
    await expectHistoryBlocked([{ shift: false }, { shift: true }]);
    expect(molecule().bonds.find(candidate => candidate.id === bond.id)!.order).toBe("double");
    expect(molecule().atoms).toEqual(atomsBefore);
    await rotateFromOutside([molecule().id]);
    const rotated = molecule();
    expect(rotated.atoms).not.toEqual(atomsBefore);
    expect(rotated.bonds.find(candidate => candidate.id === bond.id)!.order).toBe("double");
    expect(snapshot().hoveredNativeTarget).toBeUndefined();
    // The rotation moved the bond; the hover checks below use its new midpoint.
    const midpoint = bondMidpoint(bond.id);
    // The held button's moves over the bond set no hover until the pointer is released.
    await pointerAs("pointermove", midpoint, { pointerId: 7, buttons: 1 });
    expect(snapshot().hoveredNativeTarget).toBeUndefined();
    await pointerAs("pointerup", midpoint, { pointerId: 7, buttons: 0 });
    expect(molecule()).toEqual(rotated);
    await pointerAs("pointermove", midpoint, { pointerId: 7, buttons: 0 });
    expect(snapshot().hoveredNativeTarget).toMatchObject({ kind: "bond", objectId: molecule().id, bondId: bond.id });
  });
});
