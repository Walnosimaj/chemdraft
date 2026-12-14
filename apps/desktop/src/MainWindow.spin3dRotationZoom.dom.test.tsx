// @vitest-environment jsdom
import { invoke } from "@tauri-apps/api/core";
import { depictSmiles2D } from "@chemdraft/ocl-adapter";
import { ensureRdkit, resetRdkitForTesting, setRdkitModuleLoader } from "@chemdraft/rdkit-adapter";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MainWindow } from "./MainWindow";
import {
  attachSpin3dModelFromConformer, createPhase4Document, getSelectedMolecule, insertNativeMolfileMolecule
} from "./documentWorkflow";
import {
  applyTrackballDrag, quatFromAxisAngle, quatToViewMatrix, type Quaternion
} from "./interaction/rotation3d";
import { medianBondLength3d, orientedOverlayScale, projectSpin } from "./interaction/spinOverlay";
import { installDomRdkitLoader } from "./testSupport/rdkitIdentity";
import { DOM_COMMAND_EVENT } from "./window-manager";

vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("@tauri-apps/api/core", async original => ({
  ...await original<typeof import("@tauri-apps/api/core")>(), invoke: vi.fn()
}));
vi.mock("./interaction/rotation3d", async original => {
  const actual = await original<typeof import("./interaction/rotation3d")>();
  return { ...actual, applyTrackballDrag: vi.fn(actual.applyTrackballDrag) };
});

type ActGlobal = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
class TestResizeObserver { observe() {} unobserve() {} disconnect() {} }

const seed = Float64Array.of(-0.75, 0, 0, 0.75, 0, 0);
const orientation = quatFromAxisAngle([1, 0, 0], 0);

beforeAll(async () => {
  installDomRdkitLoader();
  installDomRdkitLoader(setRdkitModuleLoader);
  await ensureRdkit();
});
afterAll(() => resetRdkitForTesting());

function modeledDrawing() {
  const drawing = insertNativeMolfileMolecule(createPhase4Document(), { x: 300, y: 300 },
    depictSmiles2D("CC").molfile, "molfile-v2000");
  return attachSpin3dModelFromConformer(drawing, getSelectedMolecule(drawing)!.id, {
    coords3d: seed, orientation
  });
}

function pointer(target: Element, type: string, x: number, y: number, buttons = type === "pointerup" ? 0 : 1) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0,
    buttons, clientX: x, clientY: y });
  Object.defineProperties(event, { pointerId: { value: 1 }, isPrimary: { value: true }, pointerType: { value: "mouse" } });
  target.dispatchEvent(event);
}

function angleDegrees(q: Quaternion): number {
  return 2 * Math.acos(Math.min(1, Math.abs(q.w))) * 180 / Math.PI;
}

describe("Spin 3D trackball zoom independence", () => {
  let container: HTMLDivElement;
  let root: Root;
  const captureMethods = {
    set: Element.prototype.setPointerCapture, release: Element.prototype.releasePointerCapture,
    has: Element.prototype.hasPointerCapture
  };
  let actEnvironment: { had: boolean; value?: boolean };

  beforeEach(() => {
    actEnvironment = { had: "IS_REACT_ACT_ENVIRONMENT" in globalThis, value: (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT };
    (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    Element.prototype.setPointerCapture = () => {};
    Element.prototype.releasePointerCapture = () => {};
    Element.prototype.hasPointerCapture = () => false;
    vi.mocked(invoke).mockReset();
    vi.mocked(applyTrackballDrag).mockClear();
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
    Element.prototype.setPointerCapture = captureMethods.set;
    Element.prototype.releasePointerCapture = captureMethods.release;
    Element.prototype.hasPointerCapture = captureMethods.has;
    vi.unstubAllGlobals();
    if (actEnvironment.had) (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = actEnvironment.value;
    else delete (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT;
  });

  const overlay = () => container.querySelector<SVGSVGElement>("[data-spin3d-overlay]");
  const command = (commandId: string) => act(async () =>
    window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } })));

  it("gives the same roughly quarter-turn for a 300 CSS px empty-space drag at 100% and 400%", async () => {
    const drawing = modeledDrawing();
    const molecule = getSelectedMolecule(drawing)!;
    const pairs: [number, number][] = molecule.bonds.map(bond => [
      molecule.atoms.findIndex(atom => atom.id === bond.fromAtomId),
      molecule.atoms.findIndex(atom => atom.id === bond.toAtomId)
    ]);
    const placement = {
      centerX: molecule.atoms.reduce((sum, atom) => sum + atom.x, 0) / molecule.atoms.length,
      centerY: molecule.atoms.reduce((sum, atom) => sum + atom.y, 0) / molecule.atoms.length,
      scale: orientedOverlayScale(molecule.atoms, seed, pairs, quatToViewMatrix(orientation))
    };
    const centre = { x: placement.centerX, y: placement.centerY };
    const atoms = projectSpin(seed, pairs, orientation, placement).atoms;
    const pullRadius = Math.max(6, 0.5 * placement.scale * medianBondLength3d(seed, pairs));

    let zoom = 1;
    const rect = (): DOMRect => {
      const { width, height } = drawing.pages[0];
      return { x: 0, y: 0, left: 0, top: 0, width: width * zoom, height: height * zoom,
        right: width * zoom, bottom: height * zoom, toJSON: () => ({}) };
    };
    await act(async () => root.render(createElement(MainWindow, {
      initialDocument: drawing, initialActiveToolCommandId: "tool.select", initialPaletteMode: "hidden",
      initialRulersVisible: false, initialCrosshairsVisible: false, nativePalette: true
    })));
    container.querySelector<HTMLElement>(".page")!.getBoundingClientRect = rect;

    async function dragAtCurrentZoom(): Promise<Quaternion> {
      await command("structure.spin3d");
      await vi.waitFor(() => expect(overlay()).toBeTruthy());
      const svg = overlay()!;
      svg.getBoundingClientRect = rect;
      const startPage = { x: centre.x, y: centre.y + 2 / zoom };
      const clearance = Math.min(...atoms.map(atom => Math.hypot(atom.sx - startPage.x, atom.sy - startPage.y)));
      expect(clearance).toBeGreaterThan(pullRadius);
      const start = { x: centre.x * zoom, y: centre.y * zoom + 2 };
      vi.mocked(applyTrackballDrag).mockClear();
      await act(async () => {
        pointer(svg, "pointerdown", start.x, start.y);
        pointer(svg, "pointermove", start.x + 300, start.y);
        pointer(svg, "pointerup", start.x + 300, start.y);
      });
      const results = vi.mocked(applyTrackballDrag).mock.results;
      expect(results).toHaveLength(1);
      expect(results[0]!.type).toBe("return");
      if (results[0]!.type !== "return") throw new Error("The trackball drag did not return an orientation");
      const result = results[0]!.value;
      await act(async () => document.body.dispatchEvent(new KeyboardEvent("keydown", {
        key: "Escape", bubbles: true, cancelable: true
      })));
      expect(overlay()).toBeNull();
      return result;
    }

    const at100 = await dragAtCurrentZoom();
    await command("view.zoomPercent.400");
    zoom = 4;
    const stage = container.querySelector<HTMLElement>(".page-stage")!;
    expect(stage.style.getPropertyValue("--page-scale")).toBe("4");
    const at400 = await dragAtCurrentZoom();

    const angle100 = angleDegrees(at100);
    const angle400 = angleDegrees(at400);
    expect.soft(angle100, `100%=${angle100}°, 400%=${angle400}°`).toBeGreaterThanOrEqual(75);
    expect.soft(angle100, `100%=${angle100}°, 400%=${angle400}°`).toBeLessThanOrEqual(105);
    expect.soft(angle400, `100%=${angle100}°, 400%=${angle400}°`).toBeGreaterThanOrEqual(75);
    expect.soft(angle400, `100%=${angle100}°, 400%=${angle400}°`).toBeLessThanOrEqual(105);
    const alignment = Math.abs(at100.x * at400.x + at100.y * at400.y + at100.z * at400.z + at100.w * at400.w);
    expect(alignment).toBeCloseTo(1, 10);
  });
});
