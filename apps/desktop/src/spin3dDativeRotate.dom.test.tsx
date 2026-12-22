// @vitest-environment jsdom
// A flattened drawing with a typed NH3 on a dashed (dative) bond, turned by the rotate handles in a mounted
// MainWindow. A flatten stores the copy that leaves the dashed bond out, so both sides keep their hydrogens;
// each later turn (X/Y handle release, typed X/Y, Z handle release) must keep a copy RDKit reads the same way,
// the dashed bond as drawn, and a 3D model that still belongs to the drawing, through save and reopen.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { admitParsedDocument, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import { ensureRdkit, resetRdkitForTesting, setRdkitModuleLoader } from "@chemdraft/rdkit-adapter";
import {
  applyNativeBondDisplayStyleTarget, assertSpin3dDocumentIdentity, createNativeSavePayload, createPhase4Document, insertNativeMolfileMolecule,
  normalizeCommittedDocument, openNativeDocument, selectDocumentObject, validSpin3dModelFor
} from "./documentWorkflow";
import { loadCommitStereoEngine } from "./commitChemistryGuard";
import { serializeSpin3dMolfile } from "./interaction/spin3dStereo";
import { MainWindow } from "./MainWindow";
import { canonical, moleculeOf, referenceFor, spinFlatten, typeLabel, withMolecule } from "./spin3dOpenStereoLabels.testkit";
import { installDomRdkitLoader } from "./testSupport/rdkitIdentity";
import { DOM_COMMAND_EVENT } from "./window-manager";

vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("@scena/react-ruler", () => ({ default: () => null }));
vi.setConfig({ testTimeout: 60_000 });

const STORED = "C/C=C/C.N";
const captureMethods = ["setPointerCapture", "releasePointerCapture", "hasPointerCapture"] as const;

beforeAll(async () => {
  installDomRdkitLoader();
  installDomRdkitLoader(setRdkitModuleLoader);
  await ensureRdkit();
  expect(await loadCommitStereoEngine()).toBeDefined();
});
afterAll(() => resetRdkitForTesting());

/** CH3-CH=CH-CH2 (trans) with NH3 typed on the dashed bond, flattened in Spin 3D from its own planar model. */
async function flattened(): Promise<ChemDraftDocument> {
  const atoms = [[-1.3, 0.75], [0, 0], [1.34, 0], [2.64, -0.75], [3.94, 0]];
  const f = (value: number) => value.toFixed(4).padStart(10);
  const molfile = ["", "  ChemDraft", "", "  5  4  0  0  0  0  0  0  0  0999 V2000",
    ...atoms.map(([x, y]) => `${f(x!)}${f(y!)}${f(0)} C   0  0  0  0  0  0  0  0  0  0  0  0`),
    "  1  2  1  0", "  2  3  2  0", "  3  4  1  0", "  4  5  1  0", "M  END"].join("\n");
  let document = insertNativeMolfileMolecule(createPhase4Document("Dative rotate"), { x: 300, y: 300 }, molfile, "molfile-v2000");
  const { id, bonds, atoms: drawn } = moleculeOf(document);
  const bond = bonds[3]!;
  document = normalizeCommittedDocument(applyNativeBondDisplayStyleTarget(document, { objectId: id, kind: "bond", bondId: bond.id,
    fromAtomId: bond.fromAtomId, toAtomId: bond.toAtomId, distanceToPointer: 0 }, "dashed"));
  document = typeLabel(document, drawn[4]!.id, "NH3");
  const { outcome, refusals, flattened: molecule } = spinFlatten(document, await referenceFor(moleculeOf(document)),
    Float64Array.from(atoms.flatMap(([x, y]) => [x!, y!, 0])));
  expect(outcome.status, outcome.refusalReasons.join("; ")).toBe("committed");
  expect(refusals).toEqual([]);
  return selectDocumentObject(withMolecule(document, molecule!), id);
}

function reopen(document: ChemDraftDocument): ChemDraftDocument {
  const opened = openNativeDocument(createNativeSavePayload(document).contents);
  expect(opened.conflict).toBeUndefined();
  return normalizeCommittedDocument(admitParsedDocument(opened.document!), { preserveElectronMarks: true });
}

const graphOf = (molecule: MoleculeObject) => ({
  atoms: molecule.atoms.map(({ id, element, formalCharge, isotope, markRadicals, labelLiteral }) => ({ id, element, formalCharge, isotope, markRadicals, labelLiteral })),
  bonds: molecule.bonds.map(({ id, fromAtomId, toAtomId, order, display }) => [id, fromAtomId, toAtomId, order, display?.bondStyle])
});

describe("the rotate handles keep the stored copy of a drawing with a typed NH3 on a dashed bond", () => {
  let container: HTMLDivElement;
  let root: Root;
  const original = captureMethods.map(method => Object.getOwnPropertyDescriptor(Element.prototype, method));

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    for (const method of captureMethods) {
      Object.defineProperty(Element.prototype, method, { configurable: true, value: method === "hasPointerCapture" ? () => false : () => {} });
    }
    window.history.replaceState(null, "", "/?agentBridge=1");
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    window.history.replaceState(null, "", "/");
    delete window.__CHEMDRAFT_AGENT__;
    captureMethods.forEach((method, index) => {
      const descriptor = original[index];
      if (descriptor) Object.defineProperty(Element.prototype, method, descriptor);
      else Reflect.deleteProperty(Element.prototype, method);
    });
    vi.unstubAllGlobals();
  });

  const page = () => container.querySelector<HTMLElement>(".page")!;
  const snapshot = () => window.__CHEMDRAFT_AGENT__!.snapshot().document;
  const status = () => container.querySelector("[data-status-message]")?.textContent ?? "";
  const pointer = (target: Element, type: string, x: number, y: number) => act(async () => {
    target.dispatchEvent(Object.defineProperties(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0,
      buttons: type === "pointerup" ? 0 : 1, clientX: x, clientY: y }),
    { pointerId: { value: 1 }, isPrimary: { value: true }, pointerType: { value: "mouse" } }));
  });

  async function mount(drawing: ChemDraftDocument) {
    await act(async () => root.render(createElement(MainWindow, {
      initialDocument: drawing, initialActiveToolCommandId: "tool.select", initialPaletteMode: "hidden",
      initialRulersVisible: false, initialCrosshairsVisible: false, nativePalette: true
    })));
    const { width, height } = drawing.pages[0]!;
    page().getBoundingClientRect = () => new DOMRect(0, 0, width, height);
    // The window loads the stereo reader once a molecule with a 3D model is selected.
    await act(async () => { await new Promise(done => setTimeout(done, 50)); });
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift", shiftKey: true, bubbles: true })));
  }
  const handle = (kind: "tilt3d" | "rotate") => {
    const found = container.querySelector<HTMLElement>(`[data-selection-${kind}-handle]`);
    expect(found).not.toBeNull();
    return found!;
  };

  /** The turn was committed, and what it left is the same drawing with the same readable stored copy. */
  async function expectKept(before: ChemDraftDocument) {
    const after = snapshot();
    const was = moleculeOf(before);
    const reference = await referenceFor(was);
    expect(reference.omittedContact).toBeDefined();
    expect(() => assertSpin3dDocumentIdentity(before, after, reference)).not.toThrow();
    for (const document of [after, reopen(after)]) {
      const molecule = moleculeOf(document);
      expect(molecule.atoms.map(({ x, y }) => [x, y])).not.toEqual(was.atoms.map(({ x, y }) => [x, y]));
      expect(graphOf(molecule)).toEqual(graphOf(was));
      expect(molecule.structureFormat).toBe("molfile-v2000");
      expect(await canonical(molecule.structure)).toBe(STORED);
      // Never the "*" spelling, which loses the NH3.
      expect(molecule.structure).not.toBe(serializeSpin3dMolfile(molecule));
      expect(validSpin3dModelFor(molecule)).toBeDefined();
    }
    return after;
  }

  const turns: [string, () => Promise<void>][] = [
    ["X/Y handle release", async () => {
      await pointer(handle("tilt3d"), "pointerdown", 400, 400);
      await pointer(page(), "pointermove", 415, 380);
      await pointer(page(), "pointerup", 415, 380);
      expect(status()).toContain("3D rot");
      expect(status()).not.toContain("not applied");
    }],
    ["typed X/Y", async () => {
      await act(async () => { handle("tilt3d").dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true })); });
      const form = container.querySelector<HTMLFormElement>('[data-rotation-input-kind="xy"]')!;
      for (const [axis, value] of [["X", "20"], ["Y", "15"]]) {
        const input = form.querySelector<HTMLInputElement>(`input[aria-label="${axis} rotation degrees"]`)!;
        await act(async () => {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
          input.dispatchEvent(new Event("input", { bubbles: true }));
        });
      }
      await act(async () => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
      expect(status()).not.toContain("not applied");
    }],
    ["Z handle release", async () => {
      const { x, y, width, height } = moleculeOf(snapshot());
      const [cx, cy] = [x + width / 2, y + height / 2];
      await pointer(handle("rotate"), "pointerdown", cx, cy - 80);
      await pointer(page(), "pointermove", cx + 40, cy - 69);
      await pointer(page(), "pointerup", cx + 40, cy - 69);
    }]
  ];

  it.each(turns)("%s", async (_name, turn) => {
    const drawing = await flattened();
    expect(await canonical(moleculeOf(drawing).structure)).toBe(STORED);
    await mount(drawing);
    const before = snapshot();
    await turn();
    await expectKept(before);
  });

  it("one after another, on a file opened again", async () => {
    const drawing = reopen(await flattened());
    await mount(selectDocumentObject(drawing, moleculeOf(drawing).id));
    let before = snapshot();
    for (const [, turn] of turns) {
      await turn();
      before = await expectKept(before);
    }
  });

  it("each turn is one undo step back to the same stored copy", async () => {
    await mount(await flattened());
    const before = moleculeOf(snapshot());
    await turns[0]![1]();
    expect(moleculeOf(snapshot())).not.toEqual(before);
    await act(async () => { window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "edit.undo" } })); });
    expect(moleculeOf(snapshot())).toEqual(before);
  });
});
