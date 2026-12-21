// @vitest-environment jsdom

// Nitrobenzene's O- sign moves off a bond (#655 b) to its lowered place after the O, straight down. Since r14 the
// O-'s own N-O bond, leaving it up and to the right, no longer moves it (that bond is clipped at the sign instead),
// so the bond that moves it here is another's: a C=C added to the drawing, falling gently to the right just above
// the sign's raised place, too wide for the sign to rise past and clear of its lowered place. A click on the sign as it is now drawn still picks the oxide (#748's
// `chargeHitBounds`, read from the sign's run as placed). The spot the sign would have had lies straight above it,
// inside that click box (1.04 em of the sign tall, as every sign's is), so a click there picks the oxide too, and
// the click box is not the old place's. All through the real Select tool on the canvas, in the default style and
// after applying ACS 1996, on both platforms.

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Acs1996StylePreset, applyPatches, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import { createSmilesMolecule, pastedStructureDepictionFromMolfile } from "@chemdraft/document-workflow-core";
import { depictSmiles2D } from "@chemdraft/ocl-adapter";
import { atomLabelInkBoxes, atomLabelLayout, planMoleculeAtomLabels, type AtomLabelPlan } from "@chemdraft/layout-engine";
import { MainWindow } from "./MainWindow";
import { createPhase4Document, nativeAtomHitRadiusPx, selectDocumentObjects } from "./documentWorkflow";
import { nativeStylePresetPatchForSelection } from "./nativeStylePresetCommand";
import { DEFAULT_KEYBINDING_SETTINGS, saveKeybindingSettings } from "./keybindingSettings";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

class TestResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

type Point = { x: number; y: number };
type Box = { x: number; y: number; width: number; height: number };

const smiles = "c1ccccc1[N+](=O)[O-]";

/** Nitrobenzene pasted as SMILES into a new drawing, in the default style or with ACS 1996 applied to it. */
function nitrobenzeneDocument(style: "default" | "ACS 1996"): ChemDraftDocument {
  let document = createPhase4Document("Nitrobenzene");
  const object = createSmilesMolecule(document, { x: 300, y: 300 },
    pastedStructureDepictionFromMolfile(depictSmiles2D(smiles).molfile), smiles);
  document = applyPatches(document, [{ op: "addObject", pageId: document.pages[0]!.id, object }]);
  if (style === "ACS 1996") {
    const patch = nativeStylePresetPatchForSelection(document, Acs1996StylePreset.id, [object.id]);
    expect(patch.patches.length).toBeGreaterThan(0);
    document = applyPatches(document, patch.patches);
    expect((document.pages[0]!.objects[0] as MoleculeObject).style.stylePresetId).toBe(Acs1996StylePreset.id);
  }
  // A C=C over the O-'s raised sign: its path through the point 0.49 em right of and 0.52 em above the O, falling
  // 0.3 em for each em to the right, its atoms 1.5 em left of the O and 2.5 em right of it, away from both places.
  const molecule = document.pages[0]!.objects[0] as MoleculeObject;
  const oxide = molecule.atoms.find(atom => atom.element === "O" && atom.formalCharge === -1)!;
  const em = planMoleculeAtomLabels(molecule).find(plan => plan.atom.id === oxide.id)!.drawingStyle.atomLabelFontSizePx;
  const passAt = (across: number) => ({ x: oxide.x + across * em, y: oxide.y + (-0.52 + 0.3 * (across - 0.49)) * em });
  document = applyPatches(document, [{ op: "updateObject", objectId: molecule.id, changes: {
    atoms: [...molecule.atoms,
      { id: "pass_1", element: "C", ...passAt(-1.5), formalCharge: 0 },
      { id: "pass_2", element: "C", ...passAt(2.5), formalCharge: 0 }],
    bonds: [...molecule.bonds, { id: "pass_b", fromAtomId: "pass_1", toAtomId: "pass_2", order: "double" }]
  } as Partial<MoleculeObject> }]);
  return selectDocumentObjects(document, document.pages[0]!.id, []);
}

function inside(box: Box, point: Point, margin = 0): boolean {
  return point.x >= box.x - margin && point.x <= box.x + box.width + margin
    && point.y >= box.y - margin && point.y <= box.y + box.height + margin;
}

/** The ink box of a plan's last run (its sign) on the page, laid out as `layout`. */
function signInk(plan: AtomLabelPlan, layout = plan.layout): Box {
  const box = atomLabelInkBoxes({ ...plan, layout }).at(-1)!;
  return { x: plan.anchor.x + box.x, y: plan.anchor.y + box.y, width: box.width, height: box.height };
}

describe.each(["macos", "windows"] as const)("nitrobenzene's moved O- sign is clicked where it is drawn (%s)", platform => {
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
  });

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

  async function mount(initial: ChemDraftDocument) {
    await act(async () => {
      root.render(createElement(MainWindow, {
        initialActiveToolCommandId: "tool.select",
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
    expect(snapshot().activeToolCommandId).toBe("tool.select");
  }

  async function pointer(target: Element, type: "pointerdown" | "pointerup", point: Point) {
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
  async function click(point: Point) {
    await pointer(wrapper(), "pointerdown", point);
    await pointer(wrapper(), "pointerup", point);
  }

  /** Select clicks on empty page, far from the molecule, until nothing is selected. */
  async function clearSelection() {
    for (const point of [{ x: 650, y: 520 }, { x: 600, y: 480 }]) {
      if (snapshot().document.selection.objectIds.length === 0 && snapshot().selectedNativeMoleculePart === undefined) break;
      await pointer(container.querySelector(".page")!, "pointerdown", point);
      await pointer(container.querySelector(".page")!, "pointerup", point);
    }
    expect(snapshot().document.selection.objectIds).toEqual([]);
    expect(snapshot().selectedNativeMoleculePart).toBeUndefined();
  }

  function nearestAtomDistance(point: Point) {
    return Math.min(...molecule().atoms.map(atom => Math.hypot(point.x - atom.x, point.y - atom.y)));
  }

  it.each(["default", "ACS 1996"] as const)("in the %s style", async style => {
    await mount(nitrobenzeneDocument(style));
    const oxide = molecule().atoms.find(atom => atom.element === "O" && atom.formalCharge === -1)!;
    expect(oxide).toBeDefined();
    const plan = planMoleculeAtomLabels(molecule()).find(candidate => candidate.atom.id === oxide.id)!;
    expect(plan.label).toBe("O-");

    // First, the sign really moved: it is placed somewhere other than an O- laid out with nothing to avoid.
    const sign = plan.layout.runs.at(-1)!;
    const unmoved = atomLabelLayout(plan.label, plan.drawingStyle);
    const unmovedSign = unmoved.runs.at(-1)!;
    expect(sign.text).toBe(unmovedSign.text);
    expect(sign.x !== unmovedSign.x || sign.y !== unmovedSign.y || sign.textAnchor !== unmovedSign.textAnchor).toBe(true);

    // The canvas paints the sign there.
    const group = wrapper().querySelector('g.native-atom-label[data-atom-label="O-"]')!;
    expect(group).not.toBeNull();
    const painted = group.querySelectorAll('text.native-atom-label-run[data-atom-label-run="charge"]');
    expect(painted).toHaveLength(1);
    expect(Number(painted[0]!.getAttribute("x"))).toBeCloseTo(sign.x, 3);
    expect(Number(painted[0]!.getAttribute("y"))).toBeCloseTo(sign.y, 3);
    expect(painted[0]!.getAttribute("text-anchor") ?? "start").toBe(sign.textAnchor);

    const moved = signInk(plan);
    const old = signInk(plan, unmoved);
    const hitBox = plan.layout.chargeHitBounds!;
    expect(hitBox).toBeDefined();
    const pageHitBox = { x: plan.anchor.x + hitBox.x, y: plan.anchor.y + hitBox.y, width: hitBox.width, height: hitBox.height };
    // The probes: the point of the sign's ink farthest from every atom, and the same of its old ink, clear of the
    // sign and its click box where they are now. (Each sign's centre served until #655 b round 12 drew signs
    // smaller and lower: at ACS 1996 the moved sign's centre now lies inside an atom's own hit circle.)
    const grid = (box: Box) => [0, 0.25, 0.5, 0.75, 1].flatMap(u => [0, 0.25, 0.5, 0.75, 1].map(v => ({
      x: box.x + box.width * u, y: box.y + box.height * v
    })));
    const probe = grid(moved).filter(point => inside(pageHitBox, point))
      .sort((a, b) => nearestAtomDistance(b) - nearestAtomDistance(a))[0]!;
    expect(inside(moved, probe)).toBe(true);
    // The sign moved straight down, on the bond's side: its old ink lies above its ink now, and inside its click box.
    expect(sign.textAnchor).toBe(unmovedSign.textAnchor);
    expect(sign.x).toBeCloseTo(unmovedSign.x, 9);
    expect(moved.y).toBeGreaterThan(old.y + old.height);
    const oldProbe = grid(old).filter(point => !inside(moved, point, 1))
      .sort((a, b) => nearestAtomDistance(b) - nearestAtomDistance(a))[0]!;
    // Both points lie outside every atom's own hit circle, so only the sign's box can pick the oxide.
    expect(nearestAtomDistance(probe)).toBeGreaterThan(nativeAtomHitRadiusPx);
    expect(nearestAtomDistance(oldProbe)).toBeGreaterThan(nativeAtomHitRadiusPx);
    expect(inside(pageHitBox, probe)).toBe(true);
    expect(inside(pageHitBox, oldProbe)).toBe(true);
    // The click box is the sign's as it is drawn now, not its old place's: it reaches as far below the moved
    // sign's run as above it.
    const unmovedHit = unmoved.chargeHitBounds!;
    expect(hitBox.y - unmovedHit.y).toBeCloseTo(sign.y - unmovedSign.y, 9);

    // The editor-only target the canvas draws over the oxide's sign covers the sign as drawn.
    const target = wrapper().querySelector(`rect.native-atom-hit-target[data-atom-id="${oxide.id}"]`);
    expect(target).not.toBeNull();
    const targetBox = {
      x: Number(target!.getAttribute("x")), y: Number(target!.getAttribute("y")),
      width: Number(target!.getAttribute("width")), height: Number(target!.getAttribute("height"))
    };
    expect(inside(targetBox, probe)).toBe(true);
    expect(targetBox.y).toBeCloseTo(pageHitBox.y, 3);
    expect(targetBox.height).toBeCloseTo(pageHitBox.height, 3);

    // A click on the moved sign selects the oxide that carries the charge.
    await clearSelection();
    await click(probe);
    expect(snapshot().selectedNativeMoleculePart).toEqual({ objectId: molecule().id, kind: "atom", atomId: oxide.id });

    // A click on the sign's old spot, just above it and inside its click box, picks the oxide too.
    await clearSelection();
    await click(oldProbe);
    expect(snapshot().selectedNativeMoleculePart).toEqual({ objectId: molecule().id, kind: "atom", atomId: oxide.id });

    // The oxide's own circle still picks it, as before.
    await clearSelection();
    await click(oxide);
    expect(snapshot().selectedNativeMoleculePart).toEqual({ objectId: molecule().id, kind: "atom", atomId: oxide.id });
  });
});
