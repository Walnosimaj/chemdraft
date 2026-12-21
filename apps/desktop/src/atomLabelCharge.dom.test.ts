// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyPatches, SketchStylePreset, type ChemDraftDocument, type GraphicObject, type MoleculeObject } from "@chemdraft/chem-core";
import { createSmilesMolecule, isEditableNativeMoleculeGraph, pastedStructureDepictionFromMolfile } from "@chemdraft/document-workflow-core";
import { depictSmiles2D } from "@chemdraft/ocl-adapter";
import { exportDocumentToSvg } from "@chemdraft/export-engine";
import {
  atomDisplayLabel, atomLabelBondMarginPx, atomLabelInkBoxes, atomLabelLayout, distanceToSegment, inverseTransformPointForObject,
  nativeMoleculeBondDrawingStyle, planMoleculeAtomLabels, planPageSvgRender, transformPointForObject
} from "@chemdraft/layout-engine";
import { atomLabelGlyphBoxes, elementFragments } from "@chemdraft/layout-engine/testing";
import { MainWindow } from "./MainWindow";
import {
  applyChargeToolAtNativeAtom, applyChargeToolAtPoint, canAutoConvertNativeTextObjectToAtom, createNativeArtGraphicObject, createNativeSingleBondMolecule, createPhase4Document,
  findNativeMoleculeDeleteHit, insertNativeArtGraphicObject, insertNativeSingleBondMolecule, nativeAtomHitRadiusPx,
  nativeOrbitalAnchorPoint, reconcileNativeChargeMarks, selectDocumentObjects
} from "./documentWorkflow";
import { nativeMoleculeHitFromPointerTarget } from "./interaction/hitTest";
import { DEFAULT_KEYBINDING_SETTINGS, KEYBINDING_STORAGE_KEY, saveKeybindingSettings } from "./keybindingSettings";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

class TestResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

/** Types into the open atom label editor one character at a time, as a keyboard does: "Z", "Zn", "Zn2", "Zn2+". */
async function typeLabel(value: string) {
  const characters = Array.from(value);
  for (let length = 1; length <= characters.length; length += 1) {
    const input = document.querySelector<HTMLInputElement>('[data-atom-label-editor="true"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, characters.slice(0, length).join(""));
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
}

async function press(key: string) {
  await act(async () => {
    (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", {
      key, bubbles: true, cancelable: true
    }));
  });
}

/** The first bond a drawing gets: its left atom, 30° below its right neighbour, heading upper right
 * where the plus would ordinarily be raised (`createNativeSingleBondMolecule`); or that bond levelled. */
function singleBond(direction: "upper right" | "right"): MoleculeObject {
  const object = createNativeSingleBondMolecule(createPhase4Document("Fixture"), { x: 300, y: 300 });
  if (direction === "upper right") return object;
  const [left, right] = object.atoms;
  return { ...object, atoms: [left!, { ...right!, y: left!.y }] };
}

/** `object` with a terminal NH3+ (stored literal, charge 0) on its first atom, at a 30 px label font. */
function terminalAmmonium(object: MoleculeObject, style: MoleculeObject["style"] = {}): MoleculeObject {
  const [nitrogen, ...rest] = object.atoms;
  return {
    ...object,
    style: { ...object.style, ...style, atomLabelFontSizes: { [nitrogen!.id]: 30 } },
    atoms: [{ ...nitrogen!, element: "NH3+", formalCharge: 0, labelLiteral: true }, ...rest]
  };
}

// Relabelling an existing atom with an element and its charge ("Zn2+") through the atom label
// editor sets that element and exactly that charge, as the same text in a free text box does; a
// spelled group with its charge ("NH3+") sets that group and exactly that charge, and one with no
// charge ("OH" over O-) is neutral and says so. One undo and a cancel both put back the element and
// the charge the atom had.
describe.each(["macos", "windows"] as const)("relabel an atom with a typed charge (%s)", platform => {
  let container: HTMLDivElement;
  let root: Root;
  let originalResizeObserver: typeof ResizeObserver | undefined;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    saveKeybindingSettings({ scheme: "chemdraw" });
    Object.defineProperty(navigator, "platform", {
      configurable: true, value: platform === "macos" ? "MacIntel" : "Win32"
    });
    originalResizeObserver = globalThis.ResizeObserver;
    globalThis.ResizeObserver = TestResizeObserver;
    window.history.replaceState(null, "", "/?agentBridge=1");
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    let initial = createPhase4Document("Charged relabel");
    for (const [smiles, point] of [
      ["CCCC", { x: 250, y: 200 }],
      ["NCCC", { x: 500, y: 400 }],
      ["C[N+](C)(C)C", { x: 250, y: 450 }],
      ["CC", { x: 550, y: 150 }],
      ["CC[O-]", { x: 120, y: 330 }]
    ] as const) {
      const depiction = pastedStructureDepictionFromMolfile(depictSmiles2D(smiles).molfile);
      const object = createSmilesMolecule(initial, point, depiction, smiles);
      initial = applyPatches(initial, [{ op: "addObject", pageId: initial.pages[0].id, object }]);
    }
    // An atom an older build stored with the charge inside its element string, as the relabel bug did.
    const legacy = initial.pages[0].objects[3] as MoleculeObject;
    initial = applyPatches(initial, [{ op: "updateObject", objectId: legacy.id, changes: {
      atoms: legacy.atoms.map((atom, index) => index === 0 ? { ...atom, element: "Zn2+", labelLiteral: true } : atom)
    } }]);
    initial = selectDocumentObjects(initial, initial.pages[0].id, []);
    await act(async () => {
      root.render(createElement(MainWindow, {
        initialActiveToolCommandId: "tool.text",
        initialCrosshairsVisible: false,
        initialDocument: initial,
        initialPaletteMode: "hidden",
        initialRulersVisible: false,
        nativePalette: true
      }));
    });
    const rect = {
      x: 0, y: 0, left: 0, top: 0, right: 792, bottom: 612,
      width: 792, height: 612, toJSON: () => ({})
    };
    for (const element of container.querySelectorAll<HTMLElement>(".page, .canvas-region")) {
      element.getBoundingClientRect = () => rect;
    }
    expect(molecule(0).atoms[0]).toMatchObject({ element: "C", formalCharge: 0 });
    expect(molecule(1).atoms[0]).toMatchObject({ element: "N", formalCharge: 0 });
    expect(chargedNitrogen()).toMatchObject({ element: "N", formalCharge: 1 });
    expect(molecule(3).atoms[0]).toMatchObject({ element: "Zn2+", formalCharge: 0 });
    expect(oxide()).toMatchObject({ element: "O", formalCharge: -1 });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
    saveKeybindingSettings({ scheme: "chemdraw" });
    window.history.replaceState(null, "", "/");
    delete window.__CHEMDRAFT_AGENT__;
    Object.defineProperty(navigator, "platform", { configurable: true, value: "MacIntel" });
    if (originalResizeObserver) globalThis.ResizeObserver = originalResizeObserver;
    else Reflect.deleteProperty(globalThis, "ResizeObserver");
  });

  function snapshot() {
    return window.__CHEMDRAFT_AGENT__!.snapshot();
  }

  function molecule(index: number): MoleculeObject {
    const object = snapshot().document.pages[0].objects[index];
    if (object?.type !== "molecule") throw new Error("Expected molecule");
    return object;
  }

  function chargedNitrogen() {
    return molecule(2).atoms.find(atom => atom.element === "N");
  }

  /** The O- of the CC[O-] fixture (molecule 4). */
  function oxide() {
    return molecule(4).atoms.find(atom => atom.element === "O");
  }

  function status() {
    return container.querySelector('[role="status"]')?.textContent;
  }

  function editor() {
    return container.querySelector<HTMLInputElement>('[data-atom-label-editor="true"]');
  }

  async function openEditor(index: number, atomId = molecule(index).atoms[0]!.id) {
    const object = molecule(index);
    const atom = object.atoms.find(candidate => candidate.id === atomId)!;
    const wrapper = container.querySelector<HTMLElement>(`[data-object-id="${object.id}"]`)!;
    await act(async () => {
      const event = new MouseEvent("pointerdown", {
        bubbles: true, cancelable: true, button: 0, buttons: 1,
        clientX: atom.x, clientY: atom.y, detail: 1
      });
      Object.defineProperties(event, {
        pointerId: { value: 7 }, pointerType: { value: "mouse" }, isPrimary: { value: true }
      });
      wrapper.dispatchEvent(event);
    });
    expect(snapshot().activeToolCommandId).toBe("tool.text");
    expect(editor()?.getAttribute("data-atom-id")).toBe(atom.id);
    expect(document.activeElement).toBe(editor());
  }

  async function history(redo = false) {
    await act(async () => {
      container.querySelector<HTMLElement>(".page")!.dispatchEvent(new KeyboardEvent("keydown", {
        key: "z", bubbles: true, cancelable: true, shiftKey: redo,
        metaKey: platform === "macos", ctrlKey: platform === "windows"
      }));
    });
  }

  function expectNoUndo() {
    expect(container.querySelector("[data-can-undo]")?.getAttribute("data-can-undo")).toBe("false");
  }

  it("relabels a carbon to Zn2+ as zinc with charge +2, undone in one step and redone", async () => {
    const before = molecule(0);
    await openEditor(0);
    await typeLabel("Zn2+");
    await press("Enter");
    expect(editor()).toBeNull();
    const after = molecule(0);
    expect(after.atoms[0]).toMatchObject({ element: "Zn", formalCharge: 2, labelLiteral: true });
    expect(after.atoms.filter(atom => atom.element === "Zn2+")).toEqual([]);
    expect(after.atoms).toHaveLength(before.atoms.length);
    await history();
    expect(molecule(0)).toEqual(before);
    expect(molecule(0).atoms[0]).toMatchObject({ element: "C", formalCharge: 0 });
    expectNoUndo();
    await history(true);
    expect(molecule(0)).toEqual(after);
  });

  it.each([
    ["Zn+2", "Zn", 2], ["Fe3+", "Fe", 3], ["Cl-", "Cl", -1], ["Na+", "Na", 1],
    ["Zn²⁺", "Zn", 2], ["Cl−", "Cl", -1]
  ] as const)("relabels a carbon typed %s as %s with charge %d", async (label, element, charge) => {
    await openEditor(0);
    await typeLabel(label);
    await press("Enter");
    expect(molecule(0).atoms[0]).toMatchObject({ element, formalCharge: charge });
  });

  it("relabels N to N+ as nitrogen with charge +1", async () => {
    const before = molecule(1);
    await openEditor(1);
    await typeLabel("N+");
    await press("Enter");
    expect(editor()).toBeNull();
    expect(molecule(1).atoms[0]).toMatchObject({ element: "N", formalCharge: 1 });
    await history();
    expect(molecule(1)).toEqual(before);
    expectNoUndo();
  });

  it("cancelling a Zn2+ draft restores the carbon and its charge", async () => {
    const before = molecule(0);
    await openEditor(0);
    await typeLabel("Zn2+");
    // The draft previews the typed atom, charge included.
    expect(molecule(0).atoms[0]).toMatchObject({ element: "Zn", formalCharge: 2 });
    await press("Escape");
    expect(editor()).toBeNull();
    expect(molecule(0)).toEqual(before);
    expectNoUndo();
  });

  it("a draft whose charge is deleted again keeps the starting charge", async () => {
    await openEditor(0);
    await typeLabel("Zn2+");
    const input = editor()!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Zn");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(molecule(0).atoms[0]).toMatchObject({ element: "Zn", formalCharge: 0 });
    await press("Enter");
    expect(molecule(0).atoms[0]).toMatchObject({ element: "Zn", formalCharge: 0 });
  });

  it("an uncharged label over N+ keeps its charge, and cancelling a charged draft restores +1", async () => {
    const before = molecule(2);
    const nitrogen = chargedNitrogen()!;
    await openEditor(2, nitrogen.id);
    await typeLabel("N-");
    expect(molecule(2).atoms.find(atom => atom.id === nitrogen.id)).toMatchObject({ element: "N", formalCharge: -1 });
    await press("Escape");
    expect(molecule(2)).toEqual(before);
    expectNoUndo();
    await openEditor(2, nitrogen.id);
    await typeLabel("P");
    await press("Enter");
    expect(molecule(2).atoms.find(atom => atom.id === nitrogen.id)).toMatchObject({ element: "P", formalCharge: 1 });
  });

  it("relabels a nitrogen typed NH4+ as the spelled group NH4 with charge +1", async () => {
    await openEditor(1);
    await typeLabel("NH4+");
    await press("Enter");
    expect(molecule(1).atoms[0]).toMatchObject({ element: "NH4", formalCharge: 1, labelLiteral: true });
  });

  it("keeps a charged table group OMe- as typed text with the charge unchanged", async () => {
    await openEditor(1);
    await typeLabel("OMe-");
    await press("Enter");
    expect(molecule(1).atoms[0]).toMatchObject({ element: "OMe-", formalCharge: 0 });
  });

  it("relabels an O- typed NH3+ as NH3 with charge +1, drawn with one plus and no minus, undone in one step", async () => {
    const before = molecule(4);
    const oxygen = oxide()!;
    await openEditor(4, oxygen.id);
    await typeLabel("NH3+");
    await press("Enter");
    expect(editor()).toBeNull();
    const after = molecule(4);
    const relabeled = after.atoms.find(atom => atom.id === oxygen.id)!;
    expect(relabeled).toMatchObject({ element: "NH3", formalCharge: 1, labelLiteral: true });
    expect(after.atoms).toHaveLength(before.atoms.length);
    expect(status()).toBe("Labeled atom NH3+");
    const drawn = atomDisplayLabel(relabeled, after.bonds, undefined, after.atoms) ?? "";
    expect(drawn.split("+")).toHaveLength(2);
    expect(drawn).not.toContain("-");
    await history();
    expect(status()).toBe("Undid Edit Atom Label");
    expect(molecule(4)).toEqual(before);
    expectNoUndo();
  });

  it("relabels an O- typed OH as a neutral OH and says the charge was removed", async () => {
    const oxygen = oxide()!;
    await openEditor(4, oxygen.id);
    await typeLabel("OH");
    await press("Enter");
    expect(editor()).toBeNull();
    expect(molecule(4).atoms.find(atom => atom.id === oxygen.id)).toMatchObject({ element: "OH", formalCharge: 0 });
    expect(status()).toBe("Relabeled OH: charge -1 removed");
  });

  it.each(["Enter", "Escape"])("leaves an older document's element 'Zn2+' as stored when its label is opened and closed with %s", async key => {
    const before = molecule(3);
    await openEditor(3);
    await press(key);
    expect(editor()).toBeNull();
    expect(molecule(3)).toEqual(before);
    expectNoUndo();
  });

  it("retyping an older document's 'Zn2+' label key by key makes it zinc with charge +2", async () => {
    await openEditor(3);
    await typeLabel("Zn2+");
    await press("Enter");
    expect(molecule(3).atoms[0]).toMatchObject({ element: "Zn", formalCharge: 2 });
  });
});

// A new Text-tool box finished on an atom goes through the same commit as the label editor: a typed
// NH3+ relabels an unmarked atom as NH3 with +1, in one undo step; on an atom with a charge mark the
// box stays text and the status shows the refusal; away from an atom it becomes a one-atom NH3+ ion.
// A Text click on a bare atom opens its label editor, so the box is placed the one way a fresh box
// lands on an atom: with a click on a filled shape that covers it.
describe.each(["macos", "windows"] as const)("a Text-tool box typed NH3+ and finished on an atom (%s)", platform => {
  let container: HTMLDivElement;
  let root: Root;
  let originalResizeObserver: typeof ResizeObserver | undefined;
  const captureMethods = ["setPointerCapture", "releasePointerCapture", "hasPointerCapture"] as const;
  let captureDescriptors: Array<PropertyDescriptor | undefined>;
  // What each test overrides and the teardown puts back: the platform, the URL with its history
  // state, and the stored shortcut settings.
  let platformDescriptor: PropertyDescriptor | undefined;
  let originalUrl: string;
  let originalHistoryState: unknown;
  let storedShortcuts: string | null;

  beforeEach(() => {
    platformDescriptor = Object.getOwnPropertyDescriptor(navigator, "platform");
    originalUrl = window.location.href;
    originalHistoryState = window.history.state;
    storedShortcuts = globalThis.localStorage?.getItem(KEYBINDING_STORAGE_KEY) ?? null;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    saveKeybindingSettings({ scheme: "chemdraw" });
    Object.defineProperty(navigator, "platform", {
      configurable: true, value: platform === "macos" ? "MacIntel" : "Win32"
    });
    originalResizeObserver = globalThis.ResizeObserver;
    globalThis.ResizeObserver = TestResizeObserver;
    captureDescriptors = captureMethods.map(name => Object.getOwnPropertyDescriptor(HTMLElement.prototype, name));
    for (const name of captureMethods) {
      Object.defineProperty(HTMLElement.prototype, name, { configurable: true, value: name === "hasPointerCapture" ? () => false : () => {} });
    }
    window.history.replaceState(null, "", "/?agentBridge=1");
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    captureMethods.forEach((name, index) => {
      const descriptor = captureDescriptors[index];
      if (descriptor) Object.defineProperty(HTMLElement.prototype, name, descriptor);
      else Reflect.deleteProperty(HTMLElement.prototype, name);
    });
    vi.restoreAllMocks();
    vi.useRealTimers();
    // Saved as the settings module reads them: through `globalThis.localStorage`, when there is one.
    if (storedShortcuts === null) globalThis.localStorage?.removeItem(KEYBINDING_STORAGE_KEY);
    else globalThis.localStorage?.setItem(KEYBINDING_STORAGE_KEY, storedShortcuts);
    window.history.replaceState(originalHistoryState, "", originalUrl);
    delete window.__CHEMDRAFT_AGENT__;
    if (platformDescriptor) Object.defineProperty(navigator, "platform", platformDescriptor);
    else Reflect.deleteProperty(navigator, "platform");
    if (originalResizeObserver) globalThis.ResizeObserver = originalResizeObserver;
    else Reflect.deleteProperty(globalThis, "ResizeObserver");
  });

  /** Ethane, its first carbon optionally carrying a + charge mark, under a filled rectangle centered on that carbon. */
  function fixture(markCarbon: boolean): { document: ChemDraftDocument; moleculeId: string; atomId: string; shapeId: string } {
    let current = insertNativeSingleBondMolecule(createPhase4Document("Box on atom"), { x: 300, y: 300 });
    const ethane = current.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule")!;
    const carbon = ethane.atoms[0]!;
    if (markCarbon) {
      current = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(current, 1, {
        objectId: ethane.id, kind: "atom", atomId: carbon.id, distanceToPointer: 0
      }));
    }
    current = structuredClone(insertNativeArtGraphicObject(current, carbon, "tool.art.rect"));
    const shape = current.pages[0].objects.at(-1) as GraphicObject;
    expect(shape.type).toBe("graphic");
    shape.style = { ...shape.style, fillColor: "#ffeeaa", fillMode: "solid" };
    return {
      document: selectDocumentObjects(current, current.pages[0].id, []),
      moleculeId: ethane.id, atomId: carbon.id, shapeId: shape.id
    };
  }

  async function mount(initialDocument: ChemDraftDocument) {
    await act(async () => {
      root.render(createElement(MainWindow, {
        initialActiveToolCommandId: "tool.text",
        initialCrosshairsVisible: false,
        initialDocument,
        initialPaletteMode: "hidden",
        initialRulersVisible: false,
        nativePalette: true
      }));
    });
    const rect = {
      x: 0, y: 0, left: 0, top: 0, right: 792, bottom: 612,
      width: 792, height: 612, toJSON: () => ({})
    };
    for (const element of container.querySelectorAll<HTMLElement>(".page, .canvas-region")) {
      element.getBoundingClientRect = () => rect;
    }
  }

  function snapshot() {
    return window.__CHEMDRAFT_AGENT__!.snapshot();
  }

  function objects() {
    return snapshot().document.pages[0].objects;
  }

  function moleculeById(id: string): MoleculeObject {
    const object = objects().find(candidate => candidate.id === id);
    if (object?.type !== "molecule") throw new Error("Expected molecule");
    return object;
  }

  function texts() {
    return objects().filter(object => object.type === "text");
  }

  function textEditor() {
    return container.querySelector<HTMLTextAreaElement>(".text-object-editor");
  }

  function status() {
    return container.querySelector('[role="status"]')?.textContent;
  }

  async function click(target: Element, point: { x: number; y: number }) {
    for (const type of ["pointerdown", "pointerup"]) {
      const event = new MouseEvent(type, {
        bubbles: true, cancelable: true, button: 0, buttons: type === "pointerdown" ? 1 : 0,
        clientX: point.x, clientY: point.y, detail: 1
      });
      Object.defineProperties(event, { pointerId: { value: 7 }, pointerType: { value: "mouse" }, isPrimary: { value: true } });
      await act(async () => { target.dispatchEvent(event); });
      // jsdom omits pointerdown's native focus default; perform the blur a browser would.
      if (type === "pointerdown" && !event.defaultPrevented && document.activeElement === textEditor() && target !== textEditor()) {
        await act(async () => { textEditor()?.blur(); });
      }
    }
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
  }

  /**
   * Text tool: place a box with a click on `target` at `point`, type `value`, and finish it by moving
   * focus away. Returns the box's id and the page's other objects immediately before the finish.
   */
  async function typeBox(target: Element, point: { x: number; y: number }, value: string) {
    await click(target, point);
    const editor = textEditor();
    expect(editor).not.toBeNull();
    expect(document.activeElement).toBe(editor);
    expect(container.querySelector('[data-atom-label-editor="true"]')).toBeNull();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(editor, value);
      editor!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(texts()).toEqual([expect.objectContaining({ text: value, x: point.x, y: point.y })]);
    const box = texts()[0]!;
    const boxId = box.id;
    const othersBeforeFinish = objects().filter(object => object.id !== boxId);
    // Focus leaving the editor commits the box (Escape would keep it literal text).
    await act(async () => { editor!.blur(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(textEditor()).toBeNull();
    return { box, boxId, othersBeforeFinish };
  }

  async function undo() {
    await act(async () => {
      container.querySelector<HTMLElement>(".page")!.dispatchEvent(new KeyboardEvent("keydown", {
        key: "z", bubbles: true, cancelable: true,
        metaKey: platform === "macos", ctrlKey: platform === "windows"
      }));
    });
  }

  it("relabels an unmarked carbon as NH3 with +1, and one undo puts the carbon back", async () => {
    const { document: initial, moleculeId, atomId, shapeId } = fixture(false);
    await mount(initial);
    const before = moleculeById(moleculeId);
    const carbon = before.atoms.find(atom => atom.id === atomId)!;
    await typeBox(container.querySelector(`[data-object-id="${shapeId}"] .graphic-glyph-hit-target`)!, carbon, "NH3+");
    expect(texts()).toEqual([]);
    const after = moleculeById(moleculeId);
    expect(after.atoms.find(atom => atom.id === atomId)).toMatchObject({ element: "NH3", formalCharge: 1, labelLiteral: true });
    expect(after.atoms).toHaveLength(before.atoms.length);
    expect(after.bonds).toEqual(before.bonds);
    expect(status()).toBe("Converted “NH3+” to an atom label");
    await undo();
    expect(status()).toBe("Undid Convert Text to Atom Label");
    expect(moleculeById(moleculeId)).toEqual(before);
  });

  it("keeps the box as text on a charge-marked carbon and shows the refusal, changing nothing", async () => {
    const { document: initial, moleculeId, atomId, shapeId } = fixture(true);
    await mount(initial);
    const before = moleculeById(moleculeId);
    const carbon = before.atoms.find(atom => atom.id === atomId)!;
    expect(carbon).toMatchObject({ element: "C", formalCharge: 1, markCharge: 1 });
    const marksBefore = objects().filter(object => object.type === "electron-mark");
    expect(marksBefore).toHaveLength(1);
    const { boxId, othersBeforeFinish } =
      await typeBox(container.querySelector(`[data-object-id="${shapeId}"] .graphic-glyph-hit-target`)!, carbon, "NH3+");
    expect(status()).toBe("Text kept: Remove the charge mark before typing a charged label.");
    expect(moleculeById(moleculeId)).toEqual(before);
    expect(objects().filter(object => object.type === "electron-mark")).toEqual(marksBefore);
    expect(texts()).toEqual([expect.objectContaining({ text: "NH3+" })]);
    expect(objects().filter(object => object.id !== boxId)).toEqual(othersBeforeFinish);
  });

  it("turns an NH3+ box anchored between the atom hit radius and one bond length into an ion, with no refusal", async () => {
    const { document: initial, moleculeId, atomId, shapeId } = fixture(false);
    await mount(initial);
    const before = moleculeById(moleculeId);
    const carbon = before.atoms.find(atom => atom.id === atomId)!;
    const neighbor = before.atoms.find(atom => atom.id !== atomId)!;
    // 15 px from the carbon, on the side away from its bond: past the radius the finish converts
    // with (`nativeAtomHitRadiusPx`), within one bond length, and still on the shape over the carbon.
    const length = Math.hypot(carbon.x - neighbor.x, carbon.y - neighbor.y);
    const anchor = {
      x: carbon.x + (carbon.x - neighbor.x) / length * 15,
      y: carbon.y + (carbon.y - neighbor.y) / length * 15
    };
    expect(Math.hypot(anchor.x - carbon.x, anchor.y - carbon.y)).toBeGreaterThan(nativeAtomHitRadiusPx);
    const { box, boxId, othersBeforeFinish } =
      await typeBox(container.querySelector(`[data-object-id="${shapeId}"] .graphic-glyph-hit-target`)!, anchor, "NH3+");
    expect(texts()).toEqual([]);
    const molecules = objects().filter(object => object.type === "molecule");
    expect(molecules).toHaveLength(2);
    const ion = molecules.find(molecule => molecule.id !== moleculeId)!;
    expect(ion.atoms).toHaveLength(1);
    expect(ion.atoms[0]).toMatchObject({ element: "NH3", formalCharge: 1, labelLiteral: true });
    expect(ion.atoms[0]!.x).toBeCloseTo(box.x + box.width / 2);
    expect(ion.atoms[0]!.y).toBeCloseTo(box.y + box.height / 2);
    expect(ion.bonds).toEqual([]);
    expect(objects().filter(object => object.id !== boxId && object.id !== ion.id)).toEqual(othersBeforeFinish);
    expect(moleculeById(moleculeId)).toEqual(before);
    expect(status()).toBe("Made NH3+ ion; Undo restores the text");
  });

  it("refuses NH3+ typed in the label editor over a carbon owning cancelling +1 and -1 marks, changing nothing", async () => {
    let current = insertNativeSingleBondMolecule(createPhase4Document("Cancelling marks"), { x: 300, y: 300 });
    const ethane = current.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule")!;
    const [carbon, neighbor] = ethane.atoms;
    current = applyChargeToolAtNativeAtom(current, 1, { objectId: ethane.id, kind: "atom", atomId: carbon!.id, distanceToPointer: 0 });
    // A -1 dropped half a bond out on the side away from the bond: this carbon is the nearest atom.
    const away = { x: carbon!.x + (carbon!.x - neighbor!.x) / 2, y: carbon!.y + (carbon!.y - neighbor!.y) / 2 };
    current = reconcileNativeChargeMarks(applyChargeToolAtPoint(current, -1, away));
    await mount(selectDocumentObjects(current, current.pages[0].id, []));
    const before = moleculeById(ethane.id);
    expect(before.atoms[0]).toMatchObject({ element: "C", formalCharge: 0 });
    const marksBefore = objects().filter(object => object.type === "electron-mark");
    expect(marksBefore.map(mark => mark.type === "electron-mark" ? mark.charge : undefined).sort()).toEqual([-1, 1]);
    const wrapper = container.querySelector<HTMLElement>(`[data-object-id="${ethane.id}"]`)!;
    await act(async () => {
      const event = new MouseEvent("pointerdown", {
        bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: carbon!.x, clientY: carbon!.y, detail: 1
      });
      Object.defineProperties(event, { pointerId: { value: 7 }, pointerType: { value: "mouse" }, isPrimary: { value: true } });
      wrapper.dispatchEvent(event);
    });
    const labelEditor = () => container.querySelector<HTMLInputElement>('[data-atom-label-editor="true"]');
    expect(labelEditor()?.getAttribute("data-atom-id")).toBe(carbon!.id);
    expect(document.activeElement).toBe(labelEditor());
    // The whole draft in one input, as a paste does: no uncharged "NH3" preview comes first.
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(labelEditor(), "NH3+");
      labelEditor()!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(labelEditor()?.value).toBe("NH3+");
    expect(moleculeById(ethane.id)).toEqual(before);
    await press("Enter");
    expect(labelEditor()).toBeNull();
    expect(moleculeById(ethane.id)).toEqual(before);
    expect(objects().filter(object => object.type === "electron-mark")).toEqual(marksBefore);
    expect(status()).toBe("Remove the charge mark before typing a charged label.");
  });

  it("turns an NH3+ box in empty space into an ion", async () => {
    const { document: initial, moleculeId } = fixture(false);
    await mount(initial);
    const before = moleculeById(moleculeId);
    const { box, boxId, othersBeforeFinish } = await typeBox(container.querySelector(".page")!, { x: 120, y: 500 }, "NH3+");
    expect(texts()).toEqual([]);
    const molecules = objects().filter(object => object.type === "molecule");
    expect(molecules).toHaveLength(2);
    const ion = molecules.find(molecule => molecule.id !== moleculeId)!;
    expect(ion.atoms).toHaveLength(1);
    expect(ion.atoms[0]).toMatchObject({ element: "NH3", formalCharge: 1, labelLiteral: true });
    expect(ion.atoms[0]!.x).toBeCloseTo(box.x + box.width / 2);
    expect(ion.atoms[0]!.y).toBeCloseTo(box.y + box.height / 2);
    expect(ion.bonds).toEqual([]);
    expect(objects().filter(object => object.id !== boxId && object.id !== ion.id)).toEqual(othersBeforeFinish);
    expect(moleculeById(moleculeId)).toEqual(before);
    expect(status()).toBe("Made NH3+ ion; Undo restores the text");
  });
});

// A terminal NH3+ typed on the left end of its bond draws H3N+ with N on the atom and its plus clear of the
// bond (owner decision 2026-11-30, Q:nh3plus-left-end-overlaps-bond). The plus can then sit outside the
// atom's hit circle; it is still that atom's label. A click on it selects the nitrogen, the selection
// rectangle encloses it, its hit target carries the atom and stays out of exports, and the plus's old
// centred position is no synthetic atom hit. The stored text and charge are never reinterpreted.
describe.each(["macos", "windows"] as const)("a terminal NH3+ plus belongs to its nitrogen (%s)", platform => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    HTMLElement.prototype.setPointerCapture ??= () => {};
    HTMLElement.prototype.releasePointerCapture ??= () => {};
    HTMLElement.prototype.hasPointerCapture ??= () => false;
    saveKeybindingSettings(DEFAULT_KEYBINDING_SETTINGS);
    Object.defineProperty(navigator, "platform", {
      configurable: true, value: platform === "macos" ? "MacIntel" : "Win32"
    });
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
    saveKeybindingSettings(DEFAULT_KEYBINDING_SETTINGS);
    window.history.replaceState(null, "", "/");
    delete window.__CHEMDRAFT_AGENT__;
    Object.defineProperty(navigator, "platform", { configurable: true, value: "MacIntel" });
    Reflect.deleteProperty(document, "fonts");
  });

  type Box = { left: number; top: number; right: number; bottom: number };

  function snapshot() {
    return window.__CHEMDRAFT_AGENT__!.snapshot();
  }

  function molecule(): MoleculeObject {
    const object = snapshot().document.pages[0].objects[0];
    if (object?.type !== "molecule") throw new Error("Expected molecule");
    return object;
  }

  function wrapper(): HTMLElement {
    return container.querySelector<HTMLElement>(`[data-object-id="${molecule().id}"]`)!;
  }

  function editor() {
    return container.querySelector<HTMLInputElement>('[data-atom-label-editor="true"]');
  }

  async function mount(object: MoleculeObject, tool: string) {
    let initial = createPhase4Document("Terminal ammonium");
    initial = applyPatches(initial, [{ op: "addObject", pageId: initial.pages[0].id, object }]);
    initial = selectDocumentObjects(initial, initial.pages[0].id, []);
    await act(async () => {
      root.render(createElement(MainWindow, {
        initialActiveToolCommandId: tool,
        initialCrosshairsVisible: false,
        initialDocument: initial,
        initialPaletteMode: "hidden",
        initialRulersVisible: false,
        nativePalette: true
      }));
    });
    const rect = {
      x: 0, y: 0, left: 0, top: 0, right: 792, bottom: 612,
      width: 792, height: 612, toJSON: () => ({})
    };
    for (const element of container.querySelectorAll<HTMLElement>(".page, .canvas-region")) {
      element.getBoundingClientRect = () => rect;
    }
  }

  async function pointer(target: Element, type: "pointerdown" | "pointerup", point: { x: number; y: number }) {
    await act(async () => {
      const event = new MouseEvent(type, {
        bubbles: true, cancelable: true, button: 0, buttons: type === "pointerdown" ? 1 : 0,
        clientX: point.x, clientY: point.y, detail: 1
      });
      Object.defineProperties(event, {
        pointerId: { value: 7 }, pointerType: { value: "mouse" }, isPrimary: { value: true }
      });
      target.dispatchEvent(event);
    });
  }

  /** A plain click as the canvas receives it: on the molecule's wrapper, so no hit-target hint is read. */
  async function click(target: Element, point: { x: number; y: number }) {
    await pointer(target, "pointerdown", point);
    await pointer(target, "pointerup", point);
  }

  /** Types NH3+ on the atom with the text tool and finishes, then switches to Select with nothing selected. */
  async function typeAmmonium(object: MoleculeObject, atomIndex: number) {
    await mount(object, "tool.text");
    const before = molecule();
    const atom = before.atoms[atomIndex]!;
    await pointer(wrapper(), "pointerdown", atom);
    expect(editor()?.getAttribute("data-atom-id")).toBe(atom.id);
    await typeLabel("NH3+");
    await press("Enter");
    expect(editor()).toBeNull();
    // A typed NH3+ stores the spelled group NH3 with charge +1; every other id and coordinate stays.
    const after = molecule();
    expect(after.atoms[atomIndex]).toMatchObject({ id: atom.id, element: "NH3", formalCharge: 1, labelLiteral: true, x: atom.x, y: atom.y });
    expect(after.atoms.filter((_, index) => index !== atomIndex)).toEqual(before.atoms.filter((_, index) => index !== atomIndex));
    expect(after.bonds).toEqual(before.bonds);
    await act(async () => { await window.__CHEMDRAFT_AGENT__!.command("tool.select"); });
    expect(snapshot().activeToolCommandId).toBe("tool.select");
    await clearSelection();
    return after.atoms[atomIndex]!;
  }

  /**
   * Select clicks on empty page, far from the molecule, until nothing is selected. After a part was picked
   * by a click, the first empty click leaves the part for its whole molecule and the second clears that.
   */
  async function clearSelection() {
    for (const point of [{ x: 650, y: 520 }, { x: 600, y: 480 }]) {
      if (snapshot().document.selection.objectIds.length === 0 && snapshot().selectedNativeMoleculePart === undefined) break;
      await click(container.querySelector(".page")!, point);
    }
    expect(snapshot().document.selection.objectIds).toEqual([]);
    expect(snapshot().selectedNativeMoleculePart).toBeUndefined();
  }

  /**
   * The painted plus's ink on the page, from its fill run and its label group's transform. Horizontally
   * the glyph's advance box (`atomLabelGlyphBoxes`); vertically the plus's ink in the layout engine's
   * glyph table, 0.62 em above its baseline and 0.03 em below, the baseline 0.35 em (`dy`) below the run's y.
   * Measured in the face the canvas painted (the group's `font-family`), which is the sans fallback while a
   * handwriting face is not loaded; or in `face`, where the group names a face the browser does not have and
   * paints the stack's next family at the same run position.
   */
  function paintedPlus(label: string, face?: string): Box {
    const group = wrapper().querySelector(`g.native-atom-label[data-atom-label="${label}"]`)!;
    expect(group).not.toBeNull();
    const runs = [...group.querySelectorAll('text.native-atom-label-run[data-atom-label-run="charge"]')];
    expect(runs).toHaveLength(1);
    const run = runs[0]!;
    expect(run.textContent).toBe("+");
    const transform = group.getAttribute("transform")!
      .match(/^translate\((-?[\d.]+) (-?[\d.]+)\)(?: scale\((-?[\d.]+)\))?$/)!;
    expect(transform).not.toBeNull();
    const [tx, ty, scale] = [Number(transform[1]), Number(transform[2]), transform[3] === undefined ? 1 : Number(transform[3])];
    const plan = planMoleculeAtomLabels(molecule()).find(candidate => candidate.label === label)!;
    const [glyph] = atomLabelGlyphBoxes([{
      text: "+", script: "superscript", x: Number(run.getAttribute("x")),
      textAnchor: run.getAttribute("text-anchor") as "start" | "middle" | "end"
    }], { ...plan.drawingStyle, atomLabelFontFamily: face ?? group.getAttribute("font-family")! });
    const y = Number(run.getAttribute("y"));
    const size = Number(run.getAttribute("font-size"));
    return {
      left: tx + glyph!.left * scale, right: tx + glyph!.right * scale,
      top: ty + (y + size * (0.35 - 0.62)) * scale, bottom: ty + (y + size * (0.35 + 0.03)) * scale
    };
  }

  function centre(box: Box) {
    return { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 };
  }

  /** Whether `outer` holds `inner`, to the 3-decimal rounding the canvas writes coordinates with. */
  function encloses(outer: Box, inner: Box) {
    const slack = 2e-3;
    return outer.left <= inner.left + slack && outer.right >= inner.right - slack &&
      outer.top <= inner.top + slack && outer.bottom >= inner.bottom - slack;
  }

  /** An SVG rect drawn in the molecule's frame (`x - object.x`), on the page. */
  function pageRect(element: Element | null, offset = { x: 0, y: 0 }): Box {
    expect(element).not.toBeNull();
    const left = Number(element!.getAttribute("x")) + offset.x;
    const top = Number(element!.getAttribute("y")) + offset.y;
    return { left, top, right: left + Number(element!.getAttribute("width")), bottom: top + Number(element!.getAttribute("height")) };
  }

  function nearestAtomDistance(point: { x: number; y: number }) {
    return Math.min(...molecule().atoms.map(atom => Math.hypot(point.x - atom.x, point.y - atom.y)));
  }

  /** The plus belongs to the nitrogen: hit target, coordinate lookup without a DOM hint, click and selection rectangle. */
  async function expectPlusSelectsNitrogen(nitrogenId: string, label: string) {
    const plus = paintedPlus(label);
    const probe = centre(plus);
    // Outside every atom's ordinary hit circle, so only the label can make it the nitrogen's.
    expect(nearestAtomDistance(probe)).toBeGreaterThan(nativeAtomHitRadiusPx);
    const nitrogen = molecule().atoms.find(atom => atom.id === nitrogenId)!;
    // The editor-only target over the sign carries the owning atom and encloses the painted ink.
    const targets = wrapper().querySelectorAll(`rect.native-atom-hit-target[data-hit-target="atom"]`);
    expect([...targets].map(target => target.getAttribute("data-atom-id"))).toEqual([nitrogenId]);
    expect(encloses(pageRect(targets[0]!), plus)).toBe(true);
    // The coordinate lookup alone, with no hit-target hint, resolves the plus to the nitrogen.
    expect(nativeMoleculeHitFromPointerTarget(molecule(), probe, undefined)).toEqual({
      kind: "atom", atomId: nitrogenId, source: "model",
      distanceToPointer: Math.hypot(probe.x - nitrogen.x, probe.y - nitrogen.y)
    });
    await click(wrapper(), probe);
    expect(snapshot().selectedNativeMoleculePart).toEqual({ objectId: molecule().id, kind: "atom", atomId: nitrogenId });
    // The selection blob is the molecule's chrome overlay, drawn in the molecule's frame.
    const selectionRects = container.querySelectorAll(`.native-molecule-interaction-overlay rect[data-selected-atom-label-id="${nitrogenId}"]`);
    expect(selectionRects).toHaveLength(1);
    const selection = pageRect(selectionRects[0]!, molecule());
    expect(encloses(selection, plus)).toBe(true);
    return { plus, probe, selection };
  }

  it.each(["upper right", "right"] as const)("selects the nitrogen from its plus on a bond heading %s, and not from the plus's old place", async direction => {
    const nitrogen = await typeAmmonium(singleBond(direction), 0);
    const carbon = molecule().atoms[1]!;
    const bond = molecule().bonds[0]!;
    expect(wrapper().querySelector('g.native-atom-label[data-atom-label="H3N+"]')).not.toBeNull();
    expect(wrapper().querySelector('g.native-atom-label[data-atom-label="NH3+"]')).toBeNull();
    const { plus } = await expectPlusSelectsNitrogen(nitrogen.id, "H3N+");

    // The plus's old place: the centred literal laid out with no display anchor, its sign raised after
    // NH3 on the bond side. A point there clear of the new sign and of every atom circle is the normal
    // bond or page hit, never a synthetic hit on the nitrogen.
    const plan = planMoleculeAtomLabels(molecule()).find(candidate => candidate.atom.id === nitrogen.id)!;
    // Where it was drawn then: 0.88 em of the label at y -0.48 em. (#655 b round 12 has since drawn every sign at
    // 0.75 em, its baseline 0.36 em above the label's; the old place is the one the canvas used to paint.)
    const old = atomLabelLayout("NH3+", plan.drawingStyle);
    const oldRun = { ...old.runs.find(run => run.script === "superscript")!, y: -0.48 * plan.drawingStyle.atomLabelFontSizePx };
    expect(oldRun.text).toBe("+");
    const [oldGlyph] = atomLabelGlyphBoxes([oldRun], plan.drawingStyle);
    const oldSize = plan.drawingStyle.atomLabelFontSizePx * 0.88;
    const oldPlus: Box = {
      left: nitrogen.x + oldGlyph!.left, right: nitrogen.x + oldGlyph!.right,
      top: nitrogen.y + oldRun.y + oldSize * (0.35 - 0.62), bottom: nitrogen.y + oldRun.y + oldSize * (0.35 + 0.03)
    };
    const oldProbe = [0, 0.25, 0.5, 0.75, 1].flatMap(u => [0, 0.25, 0.5, 0.75, 1].map(v => ({
      x: oldPlus.left + (oldPlus.right - oldPlus.left) * u, y: oldPlus.top + (oldPlus.bottom - oldPlus.top) * v
    }))).filter(point => !(point.x >= plus.left - 1 && point.x <= plus.right + 1 && point.y >= plus.top - 1 && point.y <= plus.bottom + 1))
      .sort((a, b) => nearestAtomDistance(b) - nearestAtomDistance(a))[0]!;
    expect(nearestAtomDistance(oldProbe)).toBeGreaterThan(nativeAtomHitRadiusPx);
    const oldHit = nativeMoleculeHitFromPointerTarget(molecule(), oldProbe, undefined);
    expect(oldHit === undefined || oldHit.kind === "bond").toBe(true);
    await clearSelection();
    await click(wrapper(), oldProbe);
    expect(snapshot().selectedNativeMoleculePart).not.toEqual({ objectId: molecule().id, kind: "atom", atomId: nitrogen.id });

    // Atom-first, then bond, as before: the nitrogen's own circle, the carbon, and the bond's middle. (The old
    // place's probe may have picked the bond, 2 px under it on a bond heading right since the new sign no longer
    // covers that part of the old place, #655 b round 12; start from nothing selected.)
    await clearSelection();
    await click(wrapper(), nitrogen);
    expect(snapshot().selectedNativeMoleculePart).toEqual({ objectId: molecule().id, kind: "atom", atomId: nitrogen.id });
    await click(wrapper(), carbon);
    expect(snapshot().selectedNativeMoleculePart).toEqual({ objectId: molecule().id, kind: "atom", atomId: carbon.id });
    await click(wrapper(), { x: (nitrogen.x + carbon.x) / 2, y: (nitrogen.y + carbon.y) / 2 });
    expect(snapshot().selectedNativeMoleculePart).toMatchObject({ objectId: molecule().id, kind: "bond", bondId: bond.id });

    // The export draws the label and no editor hit target.
    const svg = exportDocumentToSvg(snapshot().document).contents;
    expect(svg).toContain('data-atom-label="H3N+"');
    expect(svg).not.toContain("data-hit-target");
    expect(svg).not.toContain("native-atom-hit-target");
  });

  it("keeps a terminal NH3+ with its bond on the left on the ordinary path, and hits its drawn plus", async () => {
    const nitrogen = await typeAmmonium(singleBond("upper right"), 1);
    expect(wrapper().querySelector('g.native-atom-label[data-atom-label="NH3+"]')).not.toBeNull();
    expect(planMoleculeAtomLabels(molecule()).find(plan => plan.atom.id === nitrogen.id)?.layout.chargeBounds).toBeUndefined();
    // The + sits outside the atom's hit circle, so it gets exactly one hit target, and that covers the drawn sign.
    const targets = wrapper().querySelectorAll("rect.native-atom-hit-target");
    expect(targets).toHaveLength(1);
    expect(targets[0]!.getAttribute("data-atom-id")).toBe(nitrogen.id);
    expect(encloses(pageRect(targets[0]!), paintedPlus("NH3+"))).toBe(true);
  });

  // The two stored terminal forms, a literal "NH3+" with no charge and "NH3" with charge +1, after a spin:
  // the bond's baked depth weight scales the label about its anchor, the fill and its sign with it.
  it.each([["NH3+", 0], ["NH3", 1]] as const)("scales the hit and selection of a depth-cued %s (charge %d) plus with its fill", async (element, formalCharge) => {
    const fixture = singleBond("upper right");
    const [left, right] = fixture.atoms;
    const nitrogenId = left!.id;
    const object: MoleculeObject = {
      ...fixture,
      style: { ...fixture.style, atomLabelFontSizes: { [nitrogenId]: 30 } },
      atoms: [{ ...left!, element, formalCharge, labelLiteral: true }, right!],
      bonds: fixture.bonds.map(bond => ({ ...bond, display: { ...bond.display, depthWeight: 1 } }))
    };
    await mount(object, "tool.select");
    expect(molecule().atoms[0]).toMatchObject({ element, formalCharge });
    const plan = planMoleculeAtomLabels(molecule()).find(candidate => candidate.atom.id === nitrogenId)!;
    expect(plan.label).toBe("H3N+");
    const { plus, selection } = await expectPlusSelectsNitrogen(nitrogenId, "H3N+");
    // The fill is drawn 1.08 times its layout about the anchor: the target and selection follow the drawn
    // sign, not the unscaled run box.
    const charge = plan.layout.chargeBounds!;
    const unscaled: Box = {
      left: plan.anchor.x + charge.x, top: plan.anchor.y + charge.y,
      right: plan.anchor.x + charge.x + charge.width, bottom: plan.anchor.y + charge.y + charge.height
    };
    const scaled: Box = {
      left: plan.anchor.x + charge.x * 1.08, top: plan.anchor.y + charge.y * 1.08,
      right: plan.anchor.x + (charge.x + charge.width) * 1.08, bottom: plan.anchor.y + (charge.y + charge.height) * 1.08
    };
    expect(encloses(scaled, plus)).toBe(true);
    expect(encloses(unscaled, scaled)).toBe(false);
    const target = pageRect(wrapper().querySelector(`rect.native-atom-hit-target[data-atom-id="${nitrogenId}"]`));
    for (const side of ["left", "top", "right", "bottom"] as const) expect(target[side]).toBeCloseTo(scaled[side], 2);
    expect(encloses(selection, scaled)).toBe(true);
  });

  /** A label's sign box (`chargeBounds`) on the page, as `object`'s own label face lays it out (no depth cue). */
  function signBox(object: MoleculeObject, atomId: string): Box {
    const plan = planMoleculeAtomLabels(object).find(candidate => candidate.atom.id === atomId)!;
    const box = plan.layout.chargeBounds!;
    return {
      left: plan.anchor.x + box.x, top: plan.anchor.y + box.y,
      right: plan.anchor.x + box.x + box.width, bottom: plan.anchor.y + box.y + box.height
    };
  }

  const handwriting = SketchStylePreset.drawing.atomLabelFontFamily;
  const sans = "Arial, Helvetica, sans-serif";

  function withLabelFont(object: MoleculeObject, atomLabelFontFamily: string): MoleculeObject {
    return { ...object, style: { ...object.style, atomLabelFontFamily } };
  }

  // Until the handwriting label face has loaded, and for good if it fails to, the canvas paints the label in
  // its sans fallback (`useCanvasHandwritingFont`). jsdom has no FontFaceSet, so here it never loads. The
  // sans plus reaches further from N than the stored face's, so the lookup must use the painted face.
  it("resolves the plus in the sans face the canvas paints while the handwriting face is not loaded", async () => {
    const object = terminalAmmonium(singleBond("right"), { atomLabelFontFamily: handwriting });
    const nitrogenId = object.atoms[0]!.id;
    await mount(object, "tool.select");
    expect(molecule().style.atomLabelFontFamily).toBe(handwriting);
    const group = wrapper().querySelector('g.native-atom-label[data-atom-label="H3N+"]')!;
    expect(group.getAttribute("font-family")).toBe(sans);
    const plus = paintedPlus("H3N+");
    const stored = signBox(molecule(), nitrogenId);
    expect(plus.right).toBeGreaterThan(stored.right + 1);
    // The plus's outer part, beyond the stored face's box and every atom circle.
    const probe = { x: (Math.max(plus.left, stored.right) + plus.right) / 2, y: centre(plus).y };
    expect(nearestAtomDistance(probe)).toBeGreaterThan(nativeAtomHitRadiusPx);
    // The editor-only target is drawn from the painted plan, so it holds the painted plus.
    const target = pageRect(wrapper().querySelector(`rect.native-atom-hit-target[data-atom-id="${nitrogenId}"]`));
    expect(encloses(target, plus)).toBe(true);
    const nitrogen = molecule().atoms[0]!;
    expect(nativeMoleculeHitFromPointerTarget(molecule(), probe, undefined)).toEqual({
      kind: "atom", atomId: nitrogenId, source: "model",
      distanceToPointer: Math.hypot(probe.x - nitrogen.x, probe.y - nitrogen.y)
    });
    await click(wrapper(), probe);
    expect(snapshot().selectedNativeMoleculePart).toEqual({ objectId: molecule().id, kind: "atom", atomId: nitrogenId });
  });

  // A handwriting face set on the one atom (`atomLabelFontFamilies`, keyed by atom id) is unloaded just as the
  // molecule-wide one is: the browser paints that label's glyphs in the stack's next family, sans. The sans
  // plus reaches further from N than the handwriting box, so the lookup must measure that atom in sans too.
  it("resolves the plus of a per-atom handwriting label in sans while the handwriting face is not loaded", async () => {
    const fixture = singleBond("right");
    const nitrogenId = fixture.atoms[0]!.id;
    const object = terminalAmmonium(fixture, { atomLabelFontFamilies: { [nitrogenId]: handwriting } });
    await mount(object, "tool.select");
    expect(molecule().style.atomLabelFontFamily).not.toBe(handwriting);
    expect(molecule().style.atomLabelFontFamilies).toEqual({ [nitrogenId]: handwriting });
    expect(wrapper().querySelector('g.native-atom-label[data-atom-label="H3N+"]')).not.toBeNull();
    const plus = paintedPlus("H3N+", sans);
    const stored = signBox(molecule(), nitrogenId);
    expect(plus.right).toBeGreaterThan(stored.right + 1);
    // The plus's outer part, beyond the handwriting box and every atom circle.
    const probe = { x: (Math.max(plus.left, stored.right) + plus.right) / 2, y: centre(plus).y };
    expect(nearestAtomDistance(probe)).toBeGreaterThan(nativeAtomHitRadiusPx);
    const nitrogen = molecule().atoms[0]!;
    expect(nativeMoleculeHitFromPointerTarget(molecule(), probe, undefined)).toEqual({
      kind: "atom", atomId: nitrogenId, source: "model",
      distanceToPointer: Math.hypot(probe.x - nitrogen.x, probe.y - nitrogen.y)
    });
    await click(wrapper(), probe);
    expect(snapshot().selectedNativeMoleculePart).toEqual({ objectId: molecule().id, kind: "atom", atomId: nitrogenId });
  });

  it("resolves the plus in the handwriting face once that face has loaded", async () => {
    const face = { family: "Patrick Hand", status: "loaded" } as FontFace;
    const fonts: FontFaceSet = {
      load: vi.fn(async () => [face]),
      check: vi.fn(() => true),
      forEach: (callback: (value: FontFace, key: FontFace, parent: FontFaceSet) => void) => callback(face, face, fonts)
    } as unknown as FontFaceSet;
    Object.defineProperty(document, "fonts", { configurable: true, get: () => fonts });
    const object = terminalAmmonium(singleBond("right"), { atomLabelFontFamily: handwriting });
    const nitrogenId = object.atoms[0]!.id;
    await mount(object, "tool.select");
    await act(async () => {});
    expect(fonts.load).toHaveBeenCalled();
    const group = wrapper().querySelector('g.native-atom-label[data-atom-label="H3N+"]')!;
    expect(group.getAttribute("font-family")).toBe(handwriting);
    const { plus } = await expectPlusSelectsNitrogen(nitrogenId, "H3N+");
    // The sans plus would reach further. Beyond the painted plus and its target, that is no synthetic hit.
    const painted = signBox(molecule(), nitrogenId);
    const fallback = signBox(withLabelFont(molecule(), sans), nitrogenId);
    expect(fallback.right).toBeGreaterThan(painted.right + 1);
    const target = pageRect(wrapper().querySelector(`rect.native-atom-hit-target[data-atom-id="${nitrogenId}"]`));
    const probe = { x: (Math.max(painted.right, target.right, plus.right) + fallback.right) / 2, y: (fallback.top + fallback.bottom) / 2 };
    expect(probe.x).toBeLessThan(fallback.right);
    expect(nearestAtomDistance(probe)).toBeGreaterThan(nativeAtomHitRadiusPx);
    const hit = nativeMoleculeHitFromPointerTarget(molecule(), probe, undefined);
    expect(hit === undefined || hit.kind === "bond").toBe(true);
  });
});

// The moved plus away from the canvas: the bond's own ink, the orbital tool's snap, and what a miss costs.
describe("a terminal NH3+ plus drawn clear of its bond", () => {
  function onPage(object: MoleculeObject) {
    const document = createPhase4Document("Terminal ammonium");
    return applyPatches(document, [{ op: "addObject", pageId: document.pages[0].id, object }]);
  }

  // A bold double bond's band is cut square where the label ends (`nativeBoldBondPolygons`). The plus is
  // drawn clear of the bond, past the body along it, and 1.08 times its layout when depth-cued: it must not
  // push the cut along the bond, or the band would shorten and, for a large label, vanish.
  it("cuts a depth-cued bold double bond at the label body: both bands keep their length", () => {
    const fixture = terminalAmmonium(singleBond("right"));
    const nitrogen = fixture.atoms[0]!;
    const bold = (depthWeight?: number): MoleculeObject => ({
      ...fixture,
      bonds: fixture.bonds.map(bond => ({
        ...bond, order: "double" as const,
        display: { ...bond.display, bondStyle: "bold" as const, ...(depthWeight === undefined ? {} : { depthWeight }) }
      }))
    });
    /** The bond's visible pieces, in drawing order, as their extent along the (level) bond. */
    const ink = (object: MoleculeObject) => planPageSvgRender(onPage(object).pages[0]!).fragments.flatMap(elementFragments)
      .filter(fragment => fragment.attrs["data-bond-id"] === object.bonds[0]!.id && String(fragment.attrs.class).includes("native-bond-line"))
      .map(fragment => {
        const xs = fragment.tag === "line"
          ? [Number(fragment.attrs.x1), Number(fragment.attrs.x2)]
          : String(fragment.attrs.points).trim().split(/[\s,]+/).filter((_, index) => index % 2 === 0).map(Number);
        return { tag: fragment.tag, start: Math.min(...xs), end: Math.max(...xs) };
      });
    const cued = bold(1);
    const plan = planMoleculeAtomLabels(cued).find(candidate => candidate.atom.id === nitrogen.id)!;
    expect(plan.label).toBe("H3N+");
    const body = plan.layout.bodyBounds!;
    const charge = plan.layout.chargeBounds!;
    const bodyEnd = nitrogen.x + body.x + body.width;
    // The drawn plus reaches past the body along the bond.
    expect(plan.anchor.x + (charge.x + charge.width) * 1.08).toBeGreaterThan(bodyEnd + 2);
    const flat = ink(bold());
    const drawn = ink(cued);
    expect(flat.map(piece => piece.tag)).toEqual(["polygon", "line"]);
    expect(drawn.map(piece => piece.tag)).toEqual(["polygon", "line"]);
    // The band starts no later than one margin past the body's ink (bonds end a margin past a label's
    // drawn ink, not at its padded box) and keeps the length it has without the depth cue; so does the pi
    // line.
    const bodyInkEnd = plan.anchor.x + Math.max(...atomLabelInkBoxes(plan).slice(0, -1).map(box => box.x + box.width));
    const margin = atomLabelBondMarginPx(nativeMoleculeBondDrawingStyle(cued, cued.bonds[0]!.id), plan.drawingStyle);
    expect(drawn[0]!.start).toBeLessThanOrEqual(bodyInkEnd + margin + 1e-3);
    drawn.forEach((piece, index) => {
      expect(piece.start).toBeCloseTo(flat[index]!.start, 3);
      expect(piece.end).toBeCloseTo(flat[index]!.end, 3);
    });
  });

  // The orbital tool snaps to the atom a click picks (`nativeOrbitalAtomAtPoint`), the moved plus included. A
  // turned molecule draws its atoms and that plus turned: the click is read in the molecule's own frame and
  // the orbital is placed and aimed where the nitrogen and its bond are drawn.
  it("places an orbital on a turned molecule's nitrogen from its drawn plus, not from the plus's unturned place", () => {
    const object: MoleculeObject = { ...terminalAmmonium(singleBond("right")), rotation: 90 };
    const document = onPage(object);
    const [nitrogen, carbon] = object.atoms;
    const plan = planMoleculeAtomLabels(object).find(candidate => candidate.atom.id === nitrogen!.id)!;
    expect(plan.label).toBe("H3N+");
    const charge = plan.layout.chargeBounds!;
    const sign = { x: plan.anchor.x + charge.x + charge.width / 2, y: plan.anchor.y + charge.y + charge.height / 2 };
    const drawnSign = transformPointForObject(object, sign);
    const drawnNitrogen = transformPointForObject(object, nitrogen!);
    const drawnCarbon = transformPointForObject(object, carbon!);
    const apart = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
    // The plus is outside its atom's circle, and its unturned place is empty canvas: clear of both drawn
    // atoms' circles, of the drawn bond, and of the drawn plus.
    expect(apart(drawnSign, drawnNitrogen)).toBeGreaterThan(nativeAtomHitRadiusPx);
    for (const atom of [drawnNitrogen, drawnCarbon]) expect(apart(sign, atom)).toBeGreaterThan(nativeAtomHitRadiusPx);
    expect(distanceToSegment(sign, drawnNitrogen, drawnCarbon)).toBeGreaterThan(4);
    const unturned = inverseTransformPointForObject(object, sign);
    const inSign = (point: { x: number; y: number }) =>
      point.x >= plan.anchor.x + charge.x && point.x <= plan.anchor.x + charge.x + charge.width &&
      point.y >= plan.anchor.y + charge.y && point.y <= plan.anchor.y + charge.y + charge.height;
    expect(inSign(sign)).toBe(true);
    expect(inSign(unturned)).toBe(false);

    const fromSign = createNativeArtGraphicObject(document, drawnSign, "tool.lobe")!;
    const tip = nativeOrbitalAnchorPoint(fromSign)!;
    expect(tip.x).toBeCloseTo(drawnNitrogen.x, 6);
    expect(tip.y).toBeCloseTo(drawnNitrogen.y, 6);
    // Aimed away from the drawn bond: a lobe at rotation r points along the bearing r − 90°.
    const away = Math.atan2(drawnNitrogen.y - drawnCarbon.y, drawnNitrogen.x - drawnCarbon.x);
    expect(Math.cos((fromSign.rotation * Math.PI) / 180 - Math.PI / 2 - away)).toBeCloseTo(1, 6);

    const fromUnturned = createNativeArtGraphicObject(document, sign, "tool.lobe")!;
    const loose = nativeOrbitalAnchorPoint(fromUnturned)!;
    expect(loose.x).toBeCloseTo(sign.x, 6);
    expect(loose.y).toBeCloseTo(sign.y, 6);
  });

  // A second lobe placed from the same plus snaps to the same nitrogen, which already holds the first. The
  // occupied directions are read around that nitrogen, not around the click, which is farther from it than
  // the 12 px an orbital's node is looked for: the second lobe takes the direction a second click on the
  // nitrogen itself gives it, not the first lobe's.
  it("places a second lobe from the plus in a free direction around the nitrogen, not over the first", () => {
    const object = terminalAmmonium(singleBond("right"));
    const nitrogen = object.atoms[0]!;
    const plan = planMoleculeAtomLabels(object).find(candidate => candidate.atom.id === nitrogen.id)!;
    expect(plan.label).toBe("H3N+");
    const charge = plan.layout.chargeBounds!;
    const sign = { x: plan.anchor.x + charge.x + charge.width / 2, y: plan.anchor.y + charge.y + charge.height / 2 };
    expect(Math.hypot(sign.x - nitrogen.x, sign.y - nitrogen.y)).toBeGreaterThan(12);
    const empty = onPage(object);
    const first = createNativeArtGraphicObject(empty, sign, "tool.lobe")!;
    const withFirst = applyPatches(empty, [{ op: "addObject", pageId: empty.pages[0].id, object: first }]);
    const fromSign = createNativeArtGraphicObject(withFirst, sign, "tool.lobe")!;
    const fromNitrogen = createNativeArtGraphicObject(withFirst, nitrogen, "tool.lobe")!;
    for (const lobe of [first, fromSign, fromNitrogen]) {
      const tip = nativeOrbitalAnchorPoint(lobe)!;
      expect(tip.x).toBeCloseTo(nitrogen.x, 6);
      expect(tip.y).toBeCloseTo(nitrogen.y, 6);
    }
    // A lobe at rotation r points along the bearing r − 90°: the second points well away from the first.
    const apart = (a: number, b: number) => Math.cos(((a - b) * Math.PI) / 180);
    expect(apart(fromNitrogen.rotation, first.rotation)).toBeLessThan(0.5);
    expect(apart(fromSign.rotation, fromNitrogen.rotation)).toBeCloseTo(1, 6);
  });

  // Most molecules have no moved sign. A miss on one costs the atom circles and the bonds, as before the
  // sign existed: the cached (empty) list of sign boxes is read first, and the atoms are not walked for it.
  it("reads an ordinary molecule's atoms only for the graph, circle and bond checks on a miss", () => {
    const plain = singleBond("right");
    let reads = 0;
    const counted = Object.defineProperty({ ...plain }, "atoms", {
      enumerable: true, configurable: true, get: () => { reads += 1; return plain.atoms; }
    }) as MoleculeObject;
    const miss = { x: 650, y: 520 };
    // The first lookup plans the labels and caches the (empty) sign boxes.
    expect(findNativeMoleculeDeleteHit(counted, miss)).toBeUndefined();
    reads = 0;
    expect(isEditableNativeMoleculeGraph(counted)).toBe(true);
    const graphReads = reads;
    reads = 0;
    expect(findNativeMoleculeDeleteHit(counted, miss)).toBeUndefined();
    // At most one read each for the circle and bond checks; reading the atoms once for both is fine, a
    // further walk (for the sign boxes) is not.
    expect(reads).toBeLessThanOrEqual(graphReads + 2);
  });

  // `planMoleculeAtomLabels` widens a moved sign's selection bounds by its label's depth cue, the average
  // of its bonds' baked weights. Those are derived in one pass over the bonds, not one pass per sign.
  it("derives a molecule's label depth weights once, however many signs it moves", () => {
    const depthWeightReads = (count: number) => {
      let reads = 0;
      const object: MoleculeObject = {
        ...singleBond("right"),
        atoms: Array.from({ length: count }, (_, index) => [
          { id: `n${index}`, element: "NH3+", x: 200, y: 100 + 60 * index, formalCharge: 0, labelLiteral: true },
          { id: `c${index}`, element: "C", x: 230, y: 100 + 60 * index, formalCharge: 0 }
        ]).flat(),
        bonds: Array.from({ length: count }, (_, index) => ({
          id: `b${index}`, fromAtomId: `n${index}`, toAtomId: `c${index}`, order: "single" as const,
          display: { get depthWeight() { reads += 1; return 1; } }
        }))
      };
      expect(planMoleculeAtomLabels(object).filter(plan => plan.layout.chargeBounds)).toHaveLength(count);
      return reads;
    };
    const [one, two, three] = [1, 2, 3].map(depthWeightReads);
    // Linear in the moved signs: each adds its own bond's reads, not another pass over every bond.
    expect(three! - two!).toBe(two! - one!);
  });
});
