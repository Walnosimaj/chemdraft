// @vitest-environment jsdom
// Pins what every route that changes the showing document leaves behind: the document, the chemistry,
// the unsaved flag and the undo history. Each undo entry is built by hand in several places; one recorder
// will replace them, and these rows show it changed nothing. Coverage of the five parked-tab writers is
// assigned to a separate package (MainWindow.parkedTabCommit.dom.test.tsx); this file does not cover them.
// Open, New, session restore and tour installs are likewise outside this file.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Molecule } from "openchemlib";
import { applyPatch, type ChemDraftDocument, type MoleculeObject, type TextObject } from "@chemdraft/chem-core";
import { AssistantCapabilityPermissions, type PluginCommandContext } from "@chemdraft/plugin-api";
import { createSmilesMolecule } from "@chemdraft/document-workflow-core";
import { depictSmiles2D } from "@chemdraft/ocl-adapter";
import type { ShortcutPlatform } from "@chemdraft/shortcut-engine";
import type { ChemDraftAgentBridge } from "./agentBridge";
import { MainWindow, groupedDragObjectIdsForPointer } from "./MainWindow";
import * as workflow from "./documentWorkflow";
import {
  createNativeSingleBondMolecule, createPhase4Document, nativeSingleBondGraphSmiles, selectDocumentObjects
} from "./documentWorkflow";
import { getAssistantHistoryPort } from "./assistant/historyPort";
import { beginAssistantTransaction, endAssistantTransaction, writeAssistantTransaction } from "./assistant/assistantTransaction";
import { testContext } from "./assistant/tools/testContext";
import { DOCUMENT_HISTORY_LIMIT } from "./documentHistoryBudget";
import { projectedPlaneTiltCommitHistory } from "./documentWindow/gestures/transformInputMath";
import { forceDocumentHistoryCommandId } from "./editHistoryRouting";
import { moleculeStructureBondColorCommandId } from "./commands";
import { MemoryStorage } from "./testSupport/memoryStorage";
import { deferred } from "./testSupport/deferred";
import type { DesktopPluginRuntime } from "./plugins/createPluginRuntime";
import { DOM_COMMAND_EVENT, PALETTE_COMMAND_PREVIEW_EVENT } from "./window-manager";

vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("./plugins/rdkitAppLoader", () => ({ loadRdkitWithAppLoader: (load: () => Promise<unknown>) => load() }));
// Keep the ruler's DOM hit surface; jsdom does not implement its canvas painting context.
vi.mock("@scena/react-ruler", () => ({ default: () => <canvas /> }));
const captured = vi.hoisted(() => ({ runtime: undefined as DesktopPluginRuntime | undefined }));
vi.mock("./plugins/createPluginRuntime", async original => {
  const actual = await original<typeof import("./plugins/createPluginRuntime")>();
  return { ...actual, createPluginRuntime: (options: import("./plugins/createPluginRuntime").DesktopPluginRuntimeOptions) => {
    captured.runtime = actual.createPluginRuntime(options);
    return captured.runtime;
  } };
});
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
class TestResizeObserver { observe() {} unobserve() {} disconnect() {} }

let root: Root;
let container: HTMLDivElement;

const canonical = (smiles: string) => Molecule.fromSmiles(smiles).toIsomericSmiles();

function molecules(document: ChemDraftDocument): MoleculeObject[] {
  return document.pages.flatMap(page => page.objects).filter((object): object is MoleculeObject => object.type === "molecule");
}
function moleculeById(document: ChemDraftDocument, id: string): MoleculeObject {
  const found = molecules(document).find(object => object.id === id);
  if (!found) throw new Error(`No molecule ${id}`);
  return found;
}
function textsOf(document: ChemDraftDocument): TextObject[] {
  return document.pages.flatMap(page => page.objects).filter((object): object is TextObject => object.type === "text");
}
/** The chemistry of one molecule, keyed by the ids that must survive an undo. */
function chemistry(molecule: MoleculeObject) {
  return {
    id: molecule.id,
    atoms: molecule.atoms.length,
    bonds: molecule.bonds.length,
    orders: Object.fromEntries(molecule.bonds.map(bond => [bond.id, bond.order])),
    charges: Object.fromEntries(molecule.atoms.map(atom => [atom.id, atom.formalCharge ?? 0])),
    radicals: Object.fromEntries(molecule.atoms.map(atom => [atom.id, atom.markRadicals ?? 0])),
    smiles: canonical(nativeSingleBondGraphSmiles(molecule.atoms, molecule.bonds))
  };
}
/** The same keyed chemistry without the molecule id, for comparing a copy under its new id. */
function keyedChemistry(molecule: MoleculeObject) {
  const { id: _id, ...keyed } = chemistry(molecule);
  return keyed;
}
/** Neutral, radical-free molecule with exactly these counts, bond orders and canonical SMILES. */
function expectNeutralMolecule(molecule: MoleculeObject, expected: { atoms: number; bonds: number; orders: string[]; smiles: string }) {
  const found = chemistry(molecule);
  expect(found.atoms).toBe(expected.atoms);
  expect(found.bonds).toBe(expected.bonds);
  expect(Object.values(found.orders)).toEqual(expected.orders);
  expect(Object.values(found.charges).every(charge => charge === 0)).toBe(true);
  expect(Object.values(found.radicals).every(radicals => radicals === 0)).toBe(true);
  expect(found.smiles).toBe(canonical(expected.smiles));
}

const textObject = (id: string, text: string) => ({ id, type: "text" as const, text, spans: [],
  x: 450, y: 500, width: 100, height: 20, rotation: 0, style: {} });

describe.each(["macos", "windows", "linux"] as const)("commit funnel routes on %s", platform => {
  const captures = new Map<Element, number>();
  const pointerMethods = ["setPointerCapture", "releasePointerCapture", "hasPointerCapture"] as const;
  const pointerDescriptors = pointerMethods.map(method => Object.getOwnPropertyDescriptor(Element.prototype, method));
  let savedHistoryState: unknown;
  let savedUrl = "";

  beforeEach(() => {
    vi.stubGlobal("localStorage", new MemoryStorage());
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    captures.clear();
    Object.defineProperties(Element.prototype, {
      setPointerCapture: { configurable: true, writable: true, value(this: Element, id: number) { captures.set(this, id); } },
      releasePointerCapture: { configurable: true, writable: true, value(this: Element, id: number) {
        if (captures.get(this) === id) captures.delete(this);
      } },
      hasPointerCapture: { configurable: true, writable: true, value(this: Element, id: number) { return captures.get(this) === id; } }
    });
    savedHistoryState = window.history.state;
    savedUrl = window.location.href;
    window.history.replaceState(null, "", "/?agentBridge=1");
    container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount()); container.remove();
    captured.runtime = undefined;
    vi.restoreAllMocks(); vi.unstubAllGlobals();
    pointerMethods.forEach((method, index) => {
      const descriptor = pointerDescriptors[index];
      if (descriptor) Object.defineProperty(Element.prototype, method, descriptor);
      else Reflect.deleteProperty(Element.prototype, method);
    });
    window.history.replaceState(savedHistoryState, "", savedUrl);
    delete window.__CHEMDRAFT_AGENT__;
  });

  async function mount(drawing: ChemDraftDocument, shortcutPlatform: ShortcutPlatform, tool = "tool.select") {
    await act(async () => root.render(<MainWindow initialDocument={drawing} initialActiveToolCommandId={tool}
      initialPaletteMode="hidden" initialRulersVisible={false} initialCrosshairsVisible={false}
      nativePalette={false} shortcutPlatform={shortcutPlatform} />));
  }
  function registerWrite(handler: (context: PluginCommandContext) => Promise<unknown>) {
    const id = "org.chemdraft.writeScopeTest", command = "plugin.writeScopeTest.run";
    act(() => captured.runtime!.registerPlugin({ id, name: "Write scope test", version: "0.1.0", apiVersion: "^0.1.14",
      entry: "test.js", permissions: ["document.write"], contributes: { commands: [{ id: command, title: "Test" }] }
    }, { commandHandlers: { [command]: handler } }));
    return () => captured.runtime!.host.invokeCommand(command);
  }
  const bridge = () => (window as Window & { __CHEMDRAFT_AGENT__: ChemDraftAgentBridge }).__CHEMDRAFT_AGENT__;
  async function command(commandId: string) {
    await act(async () => window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } })));
  }
  const read = (tabId = "initial") => getAssistantHistoryPort().read(tabId)!;
  const status = () => container.querySelector('[role="status"]')?.textContent ?? "";
  const canUndo = () => container.querySelector("main")?.getAttribute("data-can-undo");
  const dirty = () => bridge().snapshot().file.dirty;
  const holdsPointer = (id: number) => [...captures.values()].includes(id);
  function setRects(width: number, height: number) {
    const rect = { x: 0, y: 0, left: 0, top: 0, right: width, bottom: height, width, height, toJSON: () => ({}) } as DOMRect;
    for (const element of container.querySelectorAll<HTMLElement>(".page, .canvas-region")) element.getBoundingClientRect = () => rect;
  }
  function blankDocument() { return createPhase4Document("Untitled"); }
  function oneEntryUndoState(expectedStatus: string, before: ChemDraftDocument) {
    expect(read()).toEqual(before);
    expect(status()).toBe(expectedStatus);
    expect(dirty()).toBe(true);
    expect(canUndo()).toBe("false");
  }

  function rotateFixture(): ChemDraftDocument {
    const doc = createPhase4Document("Numeric entry");
    const molecule = createSmilesMolecule(doc, { x: 200, y: 200 }, depictSmiles2D("CCO"), "CCO") as MoleculeObject;
    molecule.id = "rotate-me";
    doc.pages[0].objects = [molecule];
    doc.selection.objectIds = [molecule.id];
    return doc;
  }

  it("menu command (commitDocumentChange): one undo returns the exact earlier document", async () => {
    await mount(rotateFixture(), platform);
    const before = structuredClone(read());
    expect(canUndo()).toBe("false");
    await command("layout.rotate90");
    expect(status()).toBe("Rotate 90° Clockwise");
    const after = moleculeById(read(), "rotate-me");
    const original = moleculeById(before, "rotate-me");
    expect(after.atoms.some(atom => {
      const was = original.atoms.find(candidate => candidate.id === atom.id)!;
      return atom.x !== was.x || atom.y !== was.y;
    })).toBe(true);
    expectNeutralMolecule(after, { atoms: 3, bonds: 2, orders: ["single", "single"], smiles: "CCO" });
    expect(chemistry(after)).toEqual(chemistry(original));
    expect(dirty()).toBe(true);
    expect(canUndo()).toBe("true");
    await command("edit.undo");
    oneEntryUndoState("Undid Rotate 90° Clockwise", before);
  });

  describe("drag release", () => {
    function pointer(target: EventTarget, type: string, point: { x: number; y: number }) {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0,
        buttons: type === "pointerup" ? 0 : 1, clientX: point.x, clientY: point.y });
      Object.defineProperties(event, { pointerId: { value: 1 }, isPrimary: { value: true }, pointerType: { value: "mouse" } });
      target.dispatchEvent(event);
    }
    it("drag release (commitDocumentHistoryFrom): one undo returns the exact earlier document", async () => {
      const frames = new Map<number, FrameRequestCallback>();
      let frameId = 0;
      vi.spyOn(window, "requestAnimationFrame").mockImplementation(callback => { frames.set(++frameId, callback); return frameId; });
      vi.spyOn(window, "cancelAnimationFrame").mockImplementation(id => { frames.delete(id); });
      const snapshot = () => bridge().snapshot().document;
      function rings(count = 2) {
        let doc = workflow.createPhase4Document("Retained drag preview");
        for (let i = 0; i < count; i++) doc = workflow.insertNativeTemplateMolecule(doc, { x: 300, y: 300 }, "benzene");
        return workflow.selectDocumentObjects(doc, doc.pages[0].id, doc.pages[0].objects.map(object => object.id));
      }
      function scenario(kind: string) {
        let doc = rings(kind === "single" ? 1 : 2);
        if (kind.includes("grouped")) doc = workflow.groupSelectedDocumentObjects(doc);
        return doc;
      }
      async function move(target: EventTarget, point: { x: number; y: number }) {
        await act(async () => {
          pointer(target, "pointermove", point);
          const pending = [...frames.values()]; frames.clear();
          pending.forEach(callback => callback(performance.now()));
        });
      }
      async function start() {
        const molecule = [...snapshot().pages[0].objects].reverse().find(object => object.type === "molecule") as MoleculeObject;
        const point = molecule.atoms[0];
        const target = container.querySelector<HTMLElement>(`.native-molecule-object[data-object-id="${molecule.id}"]`)!;
        await act(async () => pointer(target, "pointerdown", point));
        return { molecule, point, target, before: structuredClone(snapshot()) };
      }
      function oldMove(before: ChemDraftDocument, molecule: MoleculeObject, dx: number, dy: number) {
        const ids = groupedDragObjectIdsForPointer(before, molecule.id);
        return workflow.normalizeCommittedDocument(ids && ids.length > 1
          ? workflow.moveDocumentObjects(before, ids, dx, dy)
          : workflow.moveDocumentObject(before, molecule.id, { x: molecule.x + dx, y: molecule.y + dy }));
      }
      await mount(scenario("grouped"), platform);
      container.querySelector<HTMLElement>(".page")!.getBoundingClientRect = () => ({
        x: 0, y: 0, left: 0, top: 0, right: 792, bottom: 612, width: 792, height: 612, toJSON: () => ({})
      });
      const drag = await start();
      expect(holdsPointer(1)).toBe(true);
      const end = { x: drag.point.x + 40, y: drag.point.y + 30 };
      await move(drag.target, end);
      expect(holdsPointer(1)).toBe(true);
      expect(canUndo()).toBe("false");
      await act(async () => pointer(drag.target, "pointerup", end));
      expect(holdsPointer(1)).toBe(false);
      const moved = snapshot();
      expect(moved).toEqual(oldMove(drag.before, drag.molecule, 40, 30));
      const originals = molecules(drag.before);
      expect(originals).toHaveLength(2);
      for (const original of originals) {
        const after = moleculeById(moved, original.id);
        expectNeutralMolecule(after, { atoms: 6, bonds: 6, orders: original.bonds.map(bond => bond.order), smiles: "c1ccccc1" });
        expect(new Set(after.bonds.map(bond => bond.order))).toEqual(new Set(["single", "double"]));
        after.bonds.forEach((bond, index) => expect(bond.order).not.toBe(after.bonds[(index + 1) % 6]!.order));
        expect(chemistry(after)).toEqual(chemistry(original));
        for (const atom of after.atoms) {
          const was = original.atoms.find(candidate => candidate.id === atom.id)!;
          expect(atom.x).toBeCloseTo(was.x + 40, 6);
          expect(atom.y).toBeCloseTo(was.y + 30, 6);
        }
      }
      expect(dirty()).toBe(true);
      expect(canUndo()).toBe("true");
      await command("edit.undo");
      expect(snapshot()).toEqual(drag.before);
      oneEntryUndoState("Undid Move group", drag.before);
    });
  });

  it("typed entry (commitLiveInputPreview): one undo returns the exact earlier document", async () => {
    const doc = rotateFixture();
    await mount(doc, platform);
    const before = structuredClone(read());
    setRects(doc.pages[0].width, doc.pages[0].height);
    await command("layout.rotateMolecule");
    const input = container.querySelector<HTMLInputElement>('[aria-label="Z rotation degrees"]');
    expect(input).not.toBeNull();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "30");
      input!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(canUndo()).toBe("false");
    await act(async () => {
      container.querySelector("[data-rotation-input-popover]")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    const after = moleculeById(read(), "rotate-me");
    const original = moleculeById(before, "rotate-me");
    expect(after.atoms.some(atom => {
      const was = original.atoms.find(candidate => candidate.id === atom.id)!;
      return atom.x !== was.x || atom.y !== was.y;
    })).toBe(true);
    expectNeutralMolecule(after, { atoms: 3, bonds: 2, orders: ["single", "single"], smiles: "CCO" });
    expect(chemistry(after)).toEqual(chemistry(original));
    expect(dirty()).toBe(true);
    expect(canUndo()).toBe("true");
    await command("edit.undo");
    oneEntryUndoState("Undid Rotate molecule", before);
  });

  it("palette settle (settlePalettePreviewRef): Duplicate and bond color undo separately", async () => {
    let drawing = createPhase4Document("Palette color transaction");
    const molecule = createNativeSingleBondMolecule(drawing, { x: 100, y: 100 });
    molecule.style.bondColor = "#000000";
    const moleculeId = molecule.id;
    drawing = applyPatch(drawing, { op: "addObject", pageId: drawing.pages[0].id, object: molecule });
    drawing = selectDocumentObjects(drawing, drawing.pages[0].id, [moleculeId]);
    await mount(drawing, platform, "tool.bond");
    const rect = { x: 0, y: 0, left: 0, top: 0, right: 792, bottom: 612, width: 792, height: 612, toJSON: () => ({}) };
    for (const element of container.querySelectorAll<HTMLElement>(".page, .canvas-region")) {
      vi.spyOn(element, "getBoundingClientRect").mockReturnValue(rect);
    }
    const canvas = container.querySelector<HTMLElement>(".canvas-region")!;
    vi.spyOn(canvas, "clientWidth", "get").mockReturnValue(792);
    vi.spyOn(canvas, "clientHeight", "get").mockReturnValue(612);
    const palette = async (event: string, color = "#0000ff") => {
      await act(async () => window.dispatchEvent(new CustomEvent(event, { detail: { commandId: moleculeStructureBondColorCommandId(color) } })));
    };
    const before = structuredClone(read());
    expect(moleculeById(before, moleculeId).style.bondColor).toBe("#000000");
    await palette(PALETTE_COMMAND_PREVIEW_EVENT);
    expect(moleculeById(read(), moleculeId).style.bondColor).toBe("#0000ff");
    const blue = structuredClone(read());
    expect(chemistry(moleculeById(blue, moleculeId))).toEqual(chemistry(moleculeById(before, moleculeId)));
    expect(canUndo()).toBe("false");
    await command("layout.duplicate");
    const duplicated = read();
    expect(molecules(duplicated)).toHaveLength(2);
    const copyId = duplicated.selection.objectIds.find(id => id !== moleculeId)!;
    expect(duplicated.selection.objectIds).toEqual([copyId]);
    expect(copyId).toBeDefined();
    for (const id of [moleculeId, copyId]) {
      expectNeutralMolecule(moleculeById(duplicated, id), { atoms: 2, bonds: 1, orders: ["single"], smiles: "CC" });
    }
    expect(chemistry(moleculeById(duplicated, moleculeId))).toEqual(chemistry(moleculeById(blue, moleculeId)));
    expect(chemistry(moleculeById(duplicated, moleculeId))).toEqual(chemistry(moleculeById(before, moleculeId)));
    expect(keyedChemistry(moleculeById(duplicated, copyId))).toEqual(keyedChemistry(moleculeById(before, moleculeId)));
    expect(dirty()).toBe(true);
    expect(canUndo()).toBe("true");

    await command("edit.undo");
    expect(read()).toEqual(blue);
    expect(molecules(read())).toHaveLength(1);
    expect(moleculeById(read(), moleculeId).style.bondColor).toBe("#0000ff");
    expect(dirty()).toBe(true);
    expect(canUndo()).toBe("true");
    expect(status()).toBe("Undid last document change");

    await command("edit.undo");
    expect(read()).toEqual(before);
    expect(moleculeById(read(), moleculeId).style.bondColor).toBe("#000000");
    expect(chemistry(moleculeById(read(), moleculeId))).toEqual(chemistry(moleculeById(before, moleculeId)));
    expect(dirty()).toBe(true);
    expect(canUndo()).toBe("false");
    expect(status()).toBe("Undid Updated bond color for 1 molecule");
  });

  describe("text edits", () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      vi.spyOn(document, "hasFocus").mockReturnValue(true);
    });
    afterEach(() => vi.useRealTimers());

    const editor = () => container.querySelector<HTMLTextAreaElement>(".text-object-editor");
    async function type(value: string) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(editor(), value);
        editor()!.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }
    async function history(commandId: "edit.undo" | "edit.redo") {
      await act(async () => { window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT,
        { detail: { commandId: forceDocumentHistoryCommandId(commandId) } })); });
    }
    async function pointer(target: Element, type: string, x = 500, y = 400) {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0,
        buttons: type === "pointerdown" ? 1 : 0, clientX: x, clientY: y });
      Object.defineProperties(event, { pointerId: { value: 1 }, pointerType: { value: "mouse" }, isPrimary: { value: true } });
      await act(async () => target.dispatchEvent(event));
      // Synthetic pointer events lack browser focus defaults. Emulate blur only when allowed.
      if (type === "pointerdown" && !event.defaultPrevented && document.activeElement === editor() && target !== editor()) {
        await act(async () => editor()?.blur());
      }
      return event;
    }
    async function openTextEdit(textId: string) {
      setRects(792, 612);
      const canvas = container.querySelector<HTMLElement>(".canvas-region")!;
      vi.spyOn(canvas, "clientWidth", "get").mockReturnValue(792);
      vi.spyOn(canvas, "clientHeight", "get").mockReturnValue(612);
      await act(async () => {
        container.querySelector(`[data-page-svg-object-visual="${textId}"] text`)!
          .dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, detail: 2 }));
        await vi.advanceTimersByTimeAsync(100);
      });
      expect(editor()).not.toBeNull();
    }
    async function endEditWithClick() {
      const page = container.querySelector(".page")!;
      await pointer(page, "pointerdown", 500, 400);
      await pointer(page, "pointerup", 500, 400);
    }
    function expectFixtureMolecule(document: ChemDraftDocument, id: string) {
      expectNeutralMolecule(moleculeById(document, id), { atoms: 2, bonds: 1, orders: ["single"], smiles: "CC" });
    }

    it("text commit (commitDocumentHistoryFrom): one undo returns the exact earlier document", async () => {
      const fixture = testContext(false);
      await mount(fixture.context.getDocument()!, platform);
      const before = structuredClone(read());
      await openTextEdit(fixture.text.id);
      await type("First edit");
      expect(canUndo()).toBe("false");
      await endEditWithClick();
      expect(editor()).toBeNull();
      expect(captures.size).toBe(0);
      const after = read();
      expect(textsOf(after).find(text => text.id === fixture.text.id)!.text).toBe("First edit");
      expectFixtureMolecule(after, fixture.molecule.id);
      expect(chemistry(moleculeById(after, fixture.molecule.id))).toEqual(chemistry(moleculeById(before, fixture.molecule.id)));
      expect(dirty()).toBe(true);
      expect(canUndo()).toBe("true");
      await history("edit.undo");
      oneEntryUndoState("Undid Edit Text", before);
      expectFixtureMolecule(read(), fixture.molecule.id);
    });

    it("plugin write during a text edit (prepareTextEditCheckpointRef): plugin and typing undo separately", async () => {
      const fixture = testContext(false);
      await mount(fixture.context.getDocument()!, platform);
      const before = structuredClone(read());
      await openTextEdit(fixture.text.id);
      await type("First edit");
      const typed = structuredClone(read());
      const insertion = textObject("allowed_text", "Plugin insertion");
      const invoke = registerWrite(context => context.documents.applyPatch!({ reason: "Insert text", patch: {
        op: "addObject", pageId: typed.pages[0]!.id, object: insertion
      } }));
      await act(async () => { await expect(invoke()).resolves.toMatchObject({ applied: true }); });
      expect(editor()).not.toBeNull();
      await endEditWithClick();
      expect(editor()).toBeNull();
      expect(captures.size).toBe(0);
      const after = read();
      expect(textsOf(after).find(text => text.id === "allowed_text")!.text).toBe("Plugin insertion");
      expect(textsOf(after).find(text => text.id === fixture.text.id)!.text).toBe("First edit");
      expectFixtureMolecule(after, fixture.molecule.id);
      expect(chemistry(moleculeById(after, fixture.molecule.id))).toEqual(chemistry(moleculeById(before, fixture.molecule.id)));
      expect(chemistry(moleculeById(typed, fixture.molecule.id))).toEqual(chemistry(moleculeById(before, fixture.molecule.id)));
      expect(dirty()).toBe(true);
      expect(canUndo()).toBe("true");

      await history("edit.undo");
      expect(read()).toEqual(typed);
      expect(status()).toBe("Undid Write scope test: Test");
      expect(textsOf(read()).some(text => text.id === "allowed_text")).toBe(false);
      expect(textsOf(read()).find(text => text.id === fixture.text.id)!.text).toBe("First edit");
      expectFixtureMolecule(read(), fixture.molecule.id);
      expect(dirty()).toBe(true);
      expect(canUndo()).toBe("true");

      await history("edit.undo");
      expect(status()).toBe("Undid Edit Text");
      expect(read()).toEqual(before);
      expectFixtureMolecule(read(), fixture.molecule.id);
      expect(dirty()).toBe(true);
      expect(canUndo()).toBe("false");
    });
  });

  it("paste (commitDocumentChange): one undo returns the exact earlier document", async () => {
    await mount(blankDocument(), platform);
    const before = structuredClone(read());
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: { types: ["text/plain"], getData: () => "Pasted caption" } });
    await act(async () => { window.dispatchEvent(event); });
    expect(status()).toBe("Pasted editable text");
    const objects = read().pages.flatMap(page => page.objects);
    expect(objects).toHaveLength(1);
    expect(objects.map(object => object.type)).toEqual(["text"]);
    expect(objects.map(object => ({ type: object.type, id: object.id }))).toEqual([{ type: "text", id: "text_001" }]);
    expect(textsOf(read()).map(text => text.text)).toEqual(["Pasted caption"]);
    expect(dirty()).toBe(true);
    expect(canUndo()).toBe("true");
    await command("edit.undo");
    oneEntryUndoState("Undid last document change", before);
  });

  it("plugin patch (commitDocumentChange): one undo returns the exact earlier document", async () => {
    await mount(blankDocument(), platform);
    const before = structuredClone(read());
    const invoke = registerWrite(context => context.documents.applyPatch!({ reason: "Insert text", patch: {
      op: "addObject", pageId: before.pages[0]!.id, object: textObject("plugin_text", "Plugin insertion")
    } }));
    await act(async () => { await expect(invoke()).resolves.toMatchObject({ applied: true }); });
    const objects = read().pages.flatMap(page => page.objects);
    expect(objects.map(object => object.id)).toEqual(["plugin_text"]);
    expect(textsOf(read()).map(text => text.text)).toEqual(["Plugin insertion"]);
    expect(dirty()).toBe(true);
    expect(canUndo()).toBe("true");
    await command("edit.undo");
    oneEntryUndoState("Undid Write scope test: Test", before);
  });

  it("assistant transaction (assistant port push): one undo returns the exact earlier document", async () => {
    await mount(blankDocument(), platform);
    const before = structuredClone(read());
    await act(async () => {
      const tx = beginAssistantTransaction({ pluginId: "org.chemdraft.assistant", runId: "run", tabId: "initial",
        label: "Add two captions", sendSelection: read().selection });
      for (const id of ["caption_one", "caption_two"]) {
        // Each assistant write read nothing: based on the document as its call starts, as the tool route takes it.
        const base = getAssistantHistoryPort().writeBase!("initial");
        writeAssistantTransaction(tx, applyPatch(read(), { op: "addObject", pageId: read().pages[0].id, object: textObject(id, id) }),
          undefined, base);
      }
      endAssistantTransaction(tx, { touchedIds: [] });
    });
    const objects = read().pages.flatMap(page => page.objects);
    expect(objects.map(object => object.id)).toEqual(["caption_one", "caption_two"]);
    expect(textsOf(read()).map(text => text.text)).toEqual(["caption_one", "caption_two"]);
    expect(dirty()).toBe(true);
    expect(canUndo()).toBe("true");
    await command("edit.undo");
    oneEntryUndoState("Undid ChemDraft Assistant: Add two captions", before);
  });

  it("assistant label at the host boundary (AssistantToolsController.beginRequest)", async () => {
    await mount(blankDocument(), platform);
    const input: { current: { label?: string; prompt: string } } = { current: { prompt: "" } };
    const receipts: unknown[] = [];
    await act(async () => {
      captured.runtime!.registerPlugin({ id: "org.chemdraft.assistant", name: "Assistant", version: "0.1.0",
        apiVersion: "^0.1.21", entry: "test.js", permissions: [...AssistantCapabilityPermissions],
        contributes: { commands: [{ id: "plugin.assistant.submit", title: "Send" }] }
      }, { commandHandlers: { "plugin.assistant.submit": async (context: PluginCommandContext) => {
        const tx = await context.assistant!.beginRequest(input.current);
        receipts.push(await context.documents!.applyPatch!({ reason: "Insert caption", warnings: [], requiresUserApproval: true,
          patch: { op: "addObject", pageId: read().pages[0].id, object: textObject("host_caption", "host_caption") } }));
        return context.assistant!.endRequest(tx);
      } } });
    });
    const cases: { input: { label?: string; prompt: string }; undone: string }[] = [
      { input: { label: "Add caption", prompt: "draw caffeine" }, undone: "Undid ChemDraft Assistant: Add caption" },
      { input: { prompt: "draw caffeine" }, undone: "Undid ChemDraft Assistant: draw caffeine" }
    ];
    for (const [index, entry] of cases.entries()) {
      const baseline = structuredClone(read());
      input.current = entry.input;
      await act(async () => { await captured.runtime!.invokeCommand("plugin.assistant.submit"); });
      expect(receipts).toHaveLength(index + 1);
      expect(receipts[index]).toMatchObject({ applied: true });
      expect(read().pages.flatMap(page => page.objects).map(object => object.id)).toEqual(["host_caption"]);
      expect(textsOf(read()).map(text => text.text)).toEqual(["host_caption"]);
      expect(dirty()).toBe(true);
      expect(canUndo()).toBe("true");
      await command("edit.undo");
      oneEntryUndoState(entry.undone, baseline);
    }
  });

  it("request-bound write into a parked tab (assistant port commitRequest): one undo returns the exact earlier document", async () => {
    await mount(blankDocument(), platform);
    const runtime = captured.runtime!;
    const before = structuredClone(read());
    const tabIds = () => [...container.querySelectorAll<HTMLElement>("[data-document-tab-id]")].map(tab => tab.dataset.documentTabId!);
    const oldIds = new Set(tabIds());
    expect(oldIds).toEqual(new Set(["initial"]));
    const afterNew = deferred<void>();
    const release = deferred<void>();
    const receipts: unknown[] = [];
    const patch = (id: string, pageId: string) => ({ op: "addObject" as const, pageId, object: textObject(id, id) });
    await act(async () => runtime.registerPlugin({ id: "org.test.captions", name: "Captions", version: "1.0.0", apiVersion: "^0.1.26",
      entry: "worker.js", permissions: ["document.read", "selection.read", "document.write", "chemistry.compute"],
      contributes: { commands: [{ id: "plugin.captions.run", title: "Place" }] }
    }, { commandHandlers: { "plugin.captions.run": async (ctx: PluginCommandContext) => {
      const request = await ctx.requests!.begin({ label: "Two captions" });
      if (!request.ok) throw new Error(request.error.message);
      const { requestId } = request.value;
      const context = await ctx.requests!.getContext({ requestId });
      if (!context.ok) throw new Error(context.error.message);
      const pageId = context.value.pages[0]!.pageId;
      window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "document.new" } }));
      afterNew.resolve();
      await release.promise;
      for (const id of ["one", "two"]) receipts.push(await ctx.documents.applyRequestPatch!({ requestId, patch: patch(id, pageId) }));
      await ctx.requests!.end({ requestId });
    } } }));
    let finished: Promise<unknown> | undefined;
    let addedId = "";
    let blankAdded!: ChemDraftDocument;
    const addedTab = () => container.querySelector<HTMLElement>(`[data-document-tab-id="${addedId}"]`)!;
    try {
      await act(async () => {
        finished = runtime.invokeCommand("plugin.captions.run");
        await Promise.race([afterNew.promise, finished]);
      });
      const added = tabIds().filter(id => !oldIds.has(id));
      expect(added).toHaveLength(1);
      addedId = added[0]!;
      expect(addedTab().dataset.active).toBe("true");
      blankAdded = read(addedId);
      expect(blankAdded.pages.flatMap(page => page.objects)).toHaveLength(0);
    } finally {
      // Always release the held invocation and drain it, even when an assertion above failed.
      release.resolve();
      await act(async () => { await finished?.catch(() => undefined); });
    }
    await act(async () => { await finished; });
    expect(receipts).toHaveLength(2);
    for (const receipt of receipts) expect(receipt).toMatchObject({ ok: true });
    expect(addedTab().dataset.active).toBe("true");
    expect(read(addedId)).toBe(blankAdded);
    expect(read(addedId).pages.flatMap(page => page.objects)).toHaveLength(0);
    expect(read("initial").pages.flatMap(page => page.objects).map(object => object.id)).toEqual(["one", "two"]);
    expect(textsOf(read("initial")).map(text => text.text)).toEqual(["one", "two"]);
    await command("document.activateTab.initial");
    expect(dirty()).toBe(true);
    expect(canUndo()).toBe("true");
    await command("edit.undo");
    oneEntryUndoState("Undid Two captions", before);
  });
});

describe("commit funnel pure helper", () => {
  it("tilt helper (projectedPlaneTiltCommitHistory), pure", () => {
    const old = createPhase4Document("Old");
    const start = createPhase4Document("Start");
    const next = createPhase4Document("Next");
    expect(new Set([old, start, next]).size).toBe(3);
    const history = { past: Array<ChemDraftDocument>(DOCUMENT_HISTORY_LIMIT).fill(old), present: start, future: [old] };
    const result = projectedPlaneTiltCommitHistory(history, start, next);
    expect(result.past).toHaveLength(100);
    for (let index = 0; index < 99; index++) expect(result.past[index]).toBe(old);
    expect(result.past[99]).toBe(start);
    expect(result.present).toBe(next);
    expect(result.future).toEqual([]);
  });
});
