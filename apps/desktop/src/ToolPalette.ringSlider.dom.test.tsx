// @vitest-environment jsdom
// A ring slider (Rings toolbar: Fill, Effect, Size) commits only a value the user moved it to since its last commit,
// the rule the molecule number control's slider follows (`sliderChanged`). Rings with mixed values show 100%: a blur
// of an untouched slider, after a tab switch or in the same document, must not apply that shown value to them. A
// change made on one document is dropped when another document becomes active (palette-value-applies-to-other-tab).
// A changed slider still commits once on release, on a key release and on blur.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChemDraftDocument, MoleculeObject } from "@chemdraft/chem-core";
import { nativeMoleculeRings } from "@chemdraft/layout-engine";
import { MainWindow } from "./MainWindow";
import { ToolPalette } from "./ToolPalette";
import {
  applyMoleculeRingFillOpacity, applyNativeTemplateToolAtTarget, createPhase4Document, insertNativeTemplateMolecule
} from "./documentWorkflow";
import { moleculeRingFillOpacityCommandId } from "./commands";
import { createMoleculeInspectorModel } from "./moleculeInspectorModel";
import { getToolsetItemGroups } from "./toolsets";
import { MemoryStorage } from "./testSupport/memoryStorage";

vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("@scena/react-ruler", () => ({ default: () => <canvas /> }));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Naphthalene (two fused benzene rings), the first ring at 40% fill opacity when `mixed`. */
function fusedRings(title: string, mixed: boolean): { document: ChemDraftDocument; molecule: MoleculeObject } {
  let document = insertNativeTemplateMolecule(createPhase4Document(title), { x: 300, y: 300 }, "benzene");
  const benzene = document.pages[0]!.objects[0] as MoleculeObject;
  const shared = benzene.bonds.find(bond => bond.id === "bond_001")!;
  const from = benzene.atoms.find(atom => atom.id === shared.fromAtomId)!;
  const to = benzene.atoms.find(atom => atom.id === shared.toAtomId)!;
  document = applyNativeTemplateToolAtTarget(document, {
    objectId: benzene.id, kind: "bond", bondId: shared.id, fromAtomId: shared.fromAtomId, toAtomId: shared.toAtomId,
    distanceToPointer: 0
  }, { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }, "benzene");
  let molecule = document.pages[0]!.objects[0] as MoleculeObject;
  if (mixed) {
    const ring = nativeMoleculeRings(molecule)[0]!;
    document = applyMoleculeRingFillOpacity(document, { objectId: molecule.id, kind: "ring", ringKey: ring.ringKey }, 0.4);
    molecule = document.pages[0]!.objects[0] as MoleculeObject;
  }
  return { document, molecule };
}

/** The Rings toolbar's model with both rings of the drawing selected. */
function ringsModel(title: string, mixed: boolean) {
  const { document, molecule } = fusedRings(title, mixed);
  const rings = nativeMoleculeRings(molecule);
  expect(rings).toHaveLength(2);
  return createMoleculeInspectorModel(document, {
    selectedObjectIds: [],
    selectedParts: rings.map(ring => ({ objectId: molecule.id, kind: "ring" as const, ringKey: ring.ringKey,
      atomIds: ring.atomIds, bondIds: ring.bondIds }))
  });
}

describe("ring sliders commit only a value the user moved them to", () => {
  let container: HTMLDivElement;
  let root: Root;
  const onCommit = vi.fn();
  const onPreview = vi.fn();
  const onInvoke = vi.fn();
  const onCancel = vi.fn();

  async function render(model: ReturnType<typeof ringsModel>, documentKey: string) {
    await act(async () => root.render(createElement(ToolPalette, {
      itemGroups: getToolsetItemGroups("core.ringInspector"),
      activeTool: "tool.select",
      onInvoke,
      widgetState: {
        currentMoleculeInspector: model, onInvoke, documentKey,
        onMoleculeInspectorCommit: onCommit,
        onMoleculeInspectorPreview: onPreview,
        onMoleculeInspectorCancel: onCancel
      }
    })));
  }
  const fill = () => container.querySelector<HTMLInputElement>('input[type="range"][aria-label="Ring fill"]')!;
  async function focus() {
    expect(fill(), "the Fill slider renders").not.toBeNull();
    expect(fill().disabled).toBe(false);
    await act(async () => fill().focus());
  }
  async function move(percent: string) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(fill(), percent);
      fill().dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  async function blur() { await act(async () => fill().blur()); }
  async function keyUp(key = "Tab") {
    await act(async () => fill().dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true })));
  }
  async function release() {
    await act(async () => fill().dispatchEvent(new MouseEvent("pointerup", { bubbles: true })));
  }
  async function keyDown(key: string) {
    await act(async () => fill().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
  }
  const ringKey = () => fill().closest<HTMLElement>("[data-selected-ring-key]")!.dataset.selectedRingKey!;

  beforeEach(() => {
    vi.clearAllMocks();
    container = document.createElement("div"); document.body.append(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount()); container.remove();
  });

  it("an untouched slider over mixed rings shows 100% and commits nothing on blur, a key release or a release", async () => {
    await render(ringsModel("Mixed", true), "doc-A");
    expect(fill().value, "mixed rings show the 100% fallback").toBe("100");
    await focus();
    await keyUp();
    await release();
    await blur();
    expect(onCommit).not.toHaveBeenCalled();
    expect(onPreview).not.toHaveBeenCalled();
  });

  it("an untouched slider blurred after a tab switch commits nothing to the new tab's mixed rings", async () => {
    await render(ringsModel("Tab A", false), "doc-A");
    await focus();
    await render(ringsModel("Tab B", true), "doc-B");
    expect(fill().ownerDocument.activeElement, "the slider keeps focus across the switch").toBe(fill());
    await blur();
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("drops a change made on one tab when another becomes active before the release", async () => {
    await render(ringsModel("Tab A", false), "doc-A");
    await focus();
    await move("40");
    expect(onPreview).toHaveBeenCalledTimes(1);
    await render(ringsModel("Tab B", true), "doc-B");
    await release();
    await keyUp();
    await blur();
    expect(onCommit, "nothing lands on tab B").not.toHaveBeenCalled();
  });

  // Escape rolls the preview back on keydown and ends the change: its key release, a later release or blur commit
  // nothing. The next move is a new change and commits as usual.
  it("Escape drops a moved value: nothing commits on its key release, a release or blur; a new move commits", async () => {
    await render(ringsModel("Mixed", true), "doc-A");
    await focus();
    await move("40");
    expect(onPreview).toHaveBeenCalledTimes(1);
    await keyDown("Escape");
    expect(onCancel, "Escape rolls the preview back").toHaveBeenCalledTimes(1);
    await keyUp("Escape");
    await release();
    await blur();
    expect(onCommit, "nothing commits after Escape").not.toHaveBeenCalled();

    await focus();
    await move("70");
    await keyUp("ArrowRight");
    expect(onCommit.mock.calls).toEqual([[moleculeRingFillOpacityCommandId(ringKey(), 0.7)]]);
  });

  it.each(["release", "keyup", "blur"] as const)("a moved slider still commits once on %s", async ending => {
    await render(ringsModel("Mixed", true), "doc-A");
    await focus();
    await move("40");
    expect(onPreview).toHaveBeenCalledWith(moleculeRingFillOpacityCommandId(ringKey(), 0.4));
    if (ending === "release") await release();
    else if (ending === "keyup") await keyUp("ArrowLeft");
    else await blur();
    expect(onCommit.mock.calls).toEqual([[moleculeRingFillOpacityCommandId(ringKey(), 0.4)]]);
    // The commit ends the change: a later key release or blur of the same slider sends nothing more.
    await keyUp();
    await blur();
    expect(onCommit).toHaveBeenCalledTimes(1);
  });
});

// End to end, in the document window's inline Rings toolbar: a moved slider records one Undo entry on release; an
// untouched slider over rings with mixed values, focused and left, records nothing.
describe("ring sliders in the document window", () => {
  let container: HTMLDivElement;
  let root: Root;
  const pageRect = { x: 0, y: 0, left: 0, top: 0, right: 792, bottom: 612, width: 792, height: 612, toJSON: () => ({}) } as DOMRect;
  class TestResizeObserver { observe() {} unobserve() {} disconnect() {} }

  beforeEach(() => {
    vi.stubGlobal("localStorage", new MemoryStorage());
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    HTMLElement.prototype.setPointerCapture ??= () => {};
    HTMLElement.prototype.releasePointerCapture ??= () => {};
    HTMLElement.prototype.hasPointerCapture ??= () => false;
    window.history.replaceState(null, "", "/?agentBridge=1");
    container = document.createElement("div"); document.body.append(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount()); container.remove();
    window.history.replaceState(null, "", "/"); delete window.__CHEMDRAFT_AGENT__;
    vi.restoreAllMocks(); vi.unstubAllGlobals();
  });

  const snapshot = () => window.__CHEMDRAFT_AGENT__!.snapshot().document;
  const canUndo = () => container.querySelector("main")?.getAttribute("data-can-undo");
  const fill = () => container.querySelector<HTMLInputElement>(
    '[data-toolbar-style-controls="ring-inspector"] input[type="range"][aria-label="Ring fill"]')!;
  async function selectRing(ring: ReturnType<typeof nativeMoleculeRings>[number], pointerId: number) {
    const target = [...container.querySelectorAll<SVGPathElement>(".native-molecule-ring-hit-target")]
      .find(candidate => candidate.dataset.ringHitKey === ring.ringKey)!;
    expect(target, "the ring renders a hit target").toBeDefined();
    await act(async () => {
      for (const type of ["pointerdown", "pointerup"] as const) {
        const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === "pointerup" ? 0 : 1,
          clientX: ring.center.x, clientY: ring.center.y, shiftKey: true });
        Object.defineProperties(event, { isPrimary: { value: true }, pointerId: { value: pointerId }, pointerType: { value: "mouse" } });
        target.dispatchEvent(event);
      }
    });
  }

  it("records one entry for a moved slider and none for an untouched one over mixed rings", async () => {
    const { document: drawing, molecule } = fusedRings("Rings", false);
    const rings = nativeMoleculeRings(molecule);
    await act(async () => root.render(<MainWindow initialDocument={drawing} initialActiveToolCommandId="tool.select"
      initialPaletteMode="floating" initialRulersVisible={false} initialCrosshairsVisible={false} nativePalette={false} />));
    container.querySelector<HTMLElement>(".page")!.getBoundingClientRect = () => pageRect;
    await act(async () => { await window.__CHEMDRAFT_AGENT__!.command("view.toggleRingInspector"); });
    const initial = structuredClone(snapshot().pages[0].objects);

    await selectRing(rings[0]!, 11);
    expect(fill(), "the Rings toolbar's Fill slider renders").not.toBeNull();
    expect(fill().disabled).toBe(false);
    await act(async () => {
      fill().focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(fill(), "40");
      fill().dispatchEvent(new Event("input", { bubbles: true }));
      fill().dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
    });
    await act(async () => fill().blur());
    expect(canUndo(), "the moved slider recorded its value").toBe("true");
    const moved = structuredClone(snapshot().pages[0].objects);
    expect(moved).not.toEqual(initial);

    await selectRing(rings[1]!, 12);
    expect(container.querySelector('[data-molecule-inspector-selection-count="2"]'), "both rings selected").not.toBeNull();
    expect(fill().value, "the mixed rings show 100%").toBe("100");
    await act(async () => fill().focus());
    await act(async () => fill().dispatchEvent(new KeyboardEvent("keyup", { key: "Tab", bubbles: true })));
    await act(async () => fill().blur());
    expect(snapshot().pages[0].objects, "the untouched slider changed nothing").toEqual(moved);

    await act(async () => { await window.__CHEMDRAFT_AGENT__!.command("edit.undo"); });
    expect(snapshot().pages[0].objects, "one Undo goes back past the moved slider").toEqual(initial);
    expect(canUndo(), "the untouched slider recorded no entry").toBe("false");
  });
});
