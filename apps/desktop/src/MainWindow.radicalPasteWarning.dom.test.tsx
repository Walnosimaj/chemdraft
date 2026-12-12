// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChemDraftDocument, ElectronMarkObject, MoleculeObject } from "@chemdraft/chem-core";
import { ensureOclResources } from "@chemdraft/ocl-adapter";
import * as workflow from "@chemdraft/document-workflow-core";
import { transformPointForObject } from "@chemdraft/layout-engine";
import { MainWindow } from "./MainWindow";
import { createPhase4Document } from "./documentWorkflow";
import { depictSmilesOffThread } from "./depiction2d/client";
import { installDomRdkitLoader } from "./testSupport/rdkitIdentity";
import { inspectStructureOffThread } from "./depiction2d/identityClient";
import type { StructureInspector } from "./depiction2d/identityProtocol";

// The real depiction worker: under Node the client runs it as a worker thread (test/depictionNodeWorker.mjs)
// with the real RDKit layout, so the radicals opt-in crosses the same message boundary as in the app.
vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("./depiction2d/client", async () => {
  const actual = await vi.importActual<typeof import("./depiction2d/client")>("./depiction2d/client");
  return { ...actual, depictSmilesOffThread: vi.fn(actual.depictSmilesOffThread) };
});
vi.mock("./depiction2d/identityClient", () => ({ inspectStructureOffThread: vi.fn() }));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class TestResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const TEMPO = "CC1(C)CCCC(C)(C)N1[O]";
const SF5 = "F[S](F)(F)(F)F";

describe("MainWindow single SMILES paste of radicals", () => {
  let container: HTMLDivElement;
  let root: Root;
  let realInspector: StructureInspector;

  beforeAll(async () => {
    installDomRdkitLoader();
    await ensureOclResources();
    const actual = await vi.importActual<typeof import("./depiction2d/identityClient")>(
      "./depiction2d/identityClient");
    realInspector = actual.inspectStructureOffThread;
    expect((await realInspector("smiles", "C")).valid).toBe(true);
  }, 20_000);

  beforeEach(async () => {
    vi.mocked(inspectStructureOffThread).mockReset().mockImplementation(realInspector);
    vi.mocked(depictSmilesOffThread).mockClear();
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    window.history.replaceState(null, "", "/?agentBridge=1");
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    const drawing = createPhase4Document("SMILES paste");
    drawing.styles.drawing = { ...workflow.documentDrawingDefaults(drawing).drawing, bondLengthPx: 34, bondStrokeWidthPx: 2.4 };
    await act(async () => {
      root.render(createElement(MainWindow, {
        initialActiveToolCommandId: "tool.select",
        initialCrosshairsVisible: false,
        initialDocument: drawing,
        initialPaletteMode: "hidden",
        initialRulersVisible: false,
        nativePalette: true
      }));
    });
  }, 30_000);

  afterEach(() => {
    act(() => { root.unmount(); });
    container.remove();
    window.history.replaceState(null, "", "/");
    delete window.__CHEMDRAFT_AGENT__;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }, 30_000);

  const bridge = () => window.__CHEMDRAFT_AGENT__!;
  const snapshot = (): ChemDraftDocument => bridge().snapshot().document;
  const status = () => container.querySelector('[role="status"]')?.textContent ?? "";
  const canUndo = () => container.querySelector('[data-can-undo="true"]') !== null;
  const molecules = () => snapshot().pages[0]!.objects.filter((object): object is MoleculeObject => object.type === "molecule");
  const radicalDots = () => snapshot().pages[0]!.objects.filter((object): object is ElectronMarkObject =>
    object.type === "electron-mark" && object.markKind === "radical-dot");

  function dispatchPaste(text: string) {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", {
      value: { types: ["text/plain"], getData: (requested: string) => requested === "text/plain" ? text : "" }
    });
    window.dispatchEvent(event);
  }

  async function paste(text: string, settled: (status: string) => boolean) {
    await act(async () => { dispatchPaste(text); });
    await vi.waitFor(async () => {
      await act(async () => { await Promise.resolve(); });
      expect(settled(status())).toBe(true);
    }, { timeout: 15_000, interval: 50 });
    return status();
  }

  const pasteStatus = (text: string) => paste(text, current => current.includes("Pasted SMILES structure"));

  it("pastes TEMPO with one radical dot on its oxygen, in one undo entry", async () => {
    await pasteStatus(TEMPO);
    expect(vi.mocked(depictSmilesOffThread)).toHaveBeenCalledWith(TEMPO, expect.objectContaining({ radicals: "verified" }));
    const [molecule] = molecules();
    expect(molecules()).toHaveLength(1);
    const oxygen = molecule!.atoms.find(atom => atom.element === "O")!;
    expect(oxygen.markRadicals).toBe(1);
    expect(molecule!.atoms.filter(atom => (atom.markRadicals ?? 0) > 0)).toHaveLength(1);
    expect(radicalDots().map(dot => dot.anchor)).toEqual([{ kind: "atom", objectId: molecule!.id, atomId: oxygen.id }]);
    await act(async () => { await bridge().command("edit.undo"); });
    expect(status()).toBe("Undid Paste SMILES");
    expect(snapshot().pages[0]!.objects).toHaveLength(0);
    expect(canUndo()).toBe(false);
  }, 30_000);

  it("pastes [CH3] and [H] with their dots", async () => {
    await pasteStatus("[CH3]");
    expect(radicalDots()).toHaveLength(1);
    await act(async () => { await bridge().command("edit.undo"); });
    await pasteStatus("[H]");
    expect(molecules()[0]!.atoms).toMatchObject([{ element: "H", markRadicals: 1 }]);
    expect(radicalDots()).toHaveLength(1);
  }, 30_000);

  it("pastes SF5 with its dot and shows the dot-placement warnings it recorded, never the identity-mismatch text", async () => {
    const text = await pasteStatus(SF5);
    expect(text).not.toContain("would change");
    expect(radicalDots()).toHaveLength(1);
    const [molecule] = molecules();
    expect(molecule!.atoms.find(atom => atom.element === "S")?.markRadicals).toBe(1);
    const recorded = (molecule!.compatibility?.warnings ?? [])
      .filter(warning => warning.code === workflow.RADICAL_MARK_DEFAULT_PLACEMENT_CODE).map(warning => warning.message);
    for (const warning of recorded) expect(text).toContain(warning);
    expect(workflow.radicalDotOverlapWarnings(snapshot().pages[0]!.objects, molecule!).every(warning => text.includes(warning))).toBe(true);
  }, 30_000);

  it("places the dot of a repeat paste beside its own atom, as the first, with no false overlap warning", async () => {
    await pasteStatus(TEMPO);
    await paste(TEMPO, () => molecules().length === 2);
    const text = status();
    expect(text).not.toContain("adical dot");
    const [first, second] = molecules();
    const offset = (molecule: MoleculeObject) => {
      const oxygen = molecule.atoms.find(atom => atom.element === "O")!;
      const dot = radicalDots().find(candidate => candidate.anchor.objectId === molecule.id)!;
      const point = transformPointForObject(molecule, oxygen);
      return { x: dot.x - point.x, y: dot.y - point.y };
    };
    expect(second!.x).not.toBeCloseTo(first!.x, 3);
    expect(offset(second!).x).toBeCloseTo(offset(first!).x, 6);
    expect(offset(second!).y).toBeCloseTo(offset(first!).y, 6);
    expect(second!.compatibility?.warnings.filter(warning => warning.code === workflow.RADICAL_MARK_DEFAULT_PLACEMENT_CODE)).toEqual([]);
    expect(workflow.radicalDotOverlapWarnings(snapshot().pages[0]!.objects, second!)).toEqual([]);
  }, 60_000);

  it("shows no radical warning for a closed-shell paste", async () => {
    expect(await pasteStatus("CCO")).not.toContain("adical");
    expect(radicalDots()).toHaveLength(0);
  }, 30_000);

  it.each(["[Cu]", "[Cu+2]", "[Fe+3].[Cl-].[Cl-].[Cl-]"])("pastes the metal %s with no dot and no radical warning", async smiles => {
    const text = await pasteStatus(smiles);
    expect(text).not.toContain("adical");
    expect(radicalDots()).toHaveLength(0);
    expect(molecules()[0]!.atoms.every(atom => atom.markRadicals === undefined)).toBe(true);
  }, 30_000);

  // List paste is release 1.2.5's: a radical line is drawn without its radical, and the identity check refuses it.
  it("detects a list holding a radical line and refuses only that line, as release does", async () => {
    const text = await paste("CCO\n[CH3]", current => current.includes("failed"));
    expect(text).toContain("1 item failed: [CH3]: ");
    expect(text).toContain("[CH3] -> C");
    expect(text).not.toContain("Radicals can be pasted");
    expect(molecules()).toHaveLength(1);
    expect(snapshot().pages[0]!.objects.some(object => object.type === "text")).toBe(false);
  }, 30_000);

  it("refuses a radical SMILES in list paste as release does, pasting the rest", async () => {
    const text = await paste(`CCO\nCCN\n${TEMPO}`, current => current.includes("failed"));
    expect(vi.mocked(depictSmilesOffThread)).not.toHaveBeenCalledWith(TEMPO, expect.objectContaining({ radicals: "verified" }));
    expect(text).toContain(`1 item failed: ${TEMPO}: `);
    expect(text).toContain(`${TEMPO} -> CC1(C)CCCC(C)(C)N1O`);
    expect(text).not.toContain("Radicals can be pasted");
    expect(molecules()).toHaveLength(2);
    expect(radicalDots()).toHaveLength(0);
  }, 30_000);
});
