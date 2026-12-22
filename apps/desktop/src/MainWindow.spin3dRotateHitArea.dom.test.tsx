// @vitest-environment jsdom
import { invoke } from "@tauri-apps/api/core";
import type { ChemDraftDocument } from "@chemdraft/chem-core";
import { Engine3DProtocolVersion } from "@chemdraft/engine3d-api";
import { depictSmiles2D } from "@chemdraft/ocl-adapter";
import { ensureRdkit, resetRdkitForTesting, setRdkitModuleLoader } from "@chemdraft/rdkit-adapter";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MainWindow } from "./MainWindow";
import {
  attachSpin3dModelFromConformer, createPhase4Document, getSelectedMolecule, insertNativeMolfileMolecule
} from "./documentWorkflow";
import { setEngine3dTransportForTesting } from "./engine3dSidecar";
import { createEngine3dTestTransport } from "./engine3dTestTransport";
import { interactive3dPhaseLabel } from "./interactive3dStatus";
import { quatFromAxisAngle, quatToViewMatrix, type Quaternion } from "./interaction/rotation3d";
import { orientedOverlayScale, projectSpin } from "./interaction/spinOverlay";
import { installDomRdkitLoader } from "./testSupport/rdkitIdentity";
import { DOM_COMMAND_EVENT } from "./window-manager";

vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("@tauri-apps/api/core", async original => ({
  ...await original<typeof import("@tauri-apps/api/core")>(), invoke: vi.fn()
}));
vi.mock("./interaction/spinOverlay", async original => {
  const actual = await original<typeof import("./interaction/spinOverlay")>();
  return { ...actual, projectSpin: vi.fn(actual.projectSpin) };
});
vi.mock("./sessionUnavailableCommands", async original => ({
  ...await original<typeof import("./sessionUnavailableCommands")>(),
  useSessionUnavailableCommandIds: () => new Set<string>()
}));

type ActGlobal = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
type Point = { x: number; y: number };
class TestResizeObserver { observe() {} unobserve() {} disconnect() {} }

const seed = Float64Array.from(Array.from({ length: 8 }, (_, index) => {
  const angle = index * Math.PI / 4;
  return [1.5 * Math.cos(angle), 1.5 * Math.sin(angle), 0];
}).flat());
const orientation = quatFromAxisAngle([1, 0, 0], 0);
const positionMap = (ids: string[], coords: Float64Array) => Object.fromEntries(ids.map((id, i) =>
  [id, { x: coords[3 * i], y: coords[3 * i + 1], z: coords[3 * i + 2] }]));

beforeAll(async () => {
  installDomRdkitLoader();
  installDomRdkitLoader(setRdkitModuleLoader);
  await ensureRdkit();
});
afterAll(() => resetRdkitForTesting());

function modeledDrawing(coords3d: Float64Array = seed) {
  const drawing = insertNativeMolfileMolecule(createPhase4Document(), { x: 300, y: 300 },
    depictSmiles2D("C1CCCCCCC1").molfile, "molfile-v2000");
  return attachSpin3dModelFromConformer(drawing, getSelectedMolecule(drawing)!.id, {
    coords3d, orientation
  });
}

function pointer(target: Element, type: string, x: number, y: number, shiftKey = false) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0,
    buttons: type === "pointerup" ? 0 : 1, clientX: x, clientY: y, shiftKey });
  Object.defineProperties(event, { pointerId: { value: 1 }, isPrimary: { value: true }, pointerType: { value: "mouse" } });
  target.dispatchEvent(event);
}

function angleDegrees(q: Quaternion): number {
  return 2 * Math.atan2(Math.hypot(q.x, q.y, q.z), q.w) * 180 / Math.PI;
}

/** Angle in degrees of the rotation taking orientation `a` to orientation `b` (sign-independent). */
function angleBetweenDegrees(a: Quaternion, b: Quaternion): number {
  const dot = Math.abs(a.w * b.w + a.x * b.x + a.y * b.y + a.z * b.z) /
    (Math.hypot(a.w, a.x, a.y, a.z) * Math.hypot(b.w, b.x, b.y, b.z));
  return 2 * Math.acos(Math.min(1, dot)) * 180 / Math.PI;
}

describe("Spin 3D rotate area is sized in screen pixels", () => {
  let container: HTMLDivElement;
  let root: Root;
  let mounted: ChemDraftDocument;
  let zoom = 1;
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
    vi.mocked(projectSpin).mockClear();
    window.history.replaceState(null, "", "/?agentBridge=1");
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    zoom = 1;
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
    setEngine3dTransportForTesting();
    if (actEnvironment.had) (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = actEnvironment.value;
    else delete (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT;
  });

  const overlay = () => container.querySelector<SVGSVGElement>("[data-spin3d-overlay]");
  const status = () => container.querySelector("[data-status-message]")?.textContent ?? "";
  const command = (commandId: string) => act(async () =>
    window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } })));
  const rect = (): DOMRect => {
    const { width, height } = mounted.pages[0];
    return { x: 0, y: 0, left: 0, top: 0, width: width * zoom, height: height * zoom,
      right: width * zoom, bottom: height * zoom, toJSON: () => ({}) };
  };

  async function mount(drawing: ChemDraftDocument) {
    mounted = drawing;
    await act(async () => root.render(createElement(MainWindow, {
      initialDocument: drawing, initialActiveToolCommandId: "tool.select", initialPaletteMode: "hidden",
      initialRulersVisible: false, initialCrosshairsVisible: false, nativePalette: true
    })));
    container.querySelector<HTMLElement>(".page")!.getBoundingClientRect = rect;
  }

  function projectedAtoms(drawing: ChemDraftDocument) {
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
    return projectSpin(seed, pairs, orientation, placement).atoms;
  }

  async function openSpin(): Promise<SVGSVGElement> {
    await command("structure.spin3d");
    await vi.waitFor(() => expect(overlay()).toBeTruthy());
    const svg = overlay()!;
    svg.getBoundingClientRect = rect;
    return svg;
  }

  async function escape() {
    await act(async () => document.body.dispatchEvent(new KeyboardEvent("keydown", {
      key: "Escape", bubbles: true, cancelable: true
    })));
    expect(overlay()).toBeNull();
  }

  async function flushFrame() {
    await act(async () => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
  }

  /** A stepped drag from `start` (client px); returns the last orientation drawn, if any. */
  async function stepDrag(svg: SVGSVGElement, start: Point, delta: Point = { x: 100, y: 0 }): Promise<Quaternion | undefined> {
    vi.mocked(projectSpin).mockClear();
    await act(async () => {
      pointer(svg, "pointerdown", start.x, start.y);
      for (let step = 1; step <= 10; step += 1) {
        pointer(svg, "pointermove", start.x + delta.x * step / 10, start.y + delta.y * step / 10);
      }
      pointer(svg, "pointerup", start.x + delta.x, start.y + delta.y);
    });
    await flushFrame();
    const call = vi.mocked(projectSpin).mock.calls.at(-1);
    return call ? { ...call[2] } : undefined;
  }

  /** Client point `px` CSS px to the right of the selection box's right edge, level with its centre. */
  function outsideBox(drawing: ChemDraftDocument, px: number): Point {
    const molecule = getSelectedMolecule(drawing)!;
    return {
      x: (molecule.x + molecule.width) * zoom + px,
      y: (molecule.y + molecule.height / 2) * zoom
    };
  }

  /** Client point 30 CSS px to the right of the old rotate area (the box plus 14 page units). */
  function justOutsideOldBox(drawing: ChemDraftDocument): Point {
    return outsideBox(drawing, 14 * zoom + 30);
  }

  async function expectRotatesAt(start: Point) {
    const svg = await openSpin();
    const result = await stepDrag(svg, start);
    expect(overlay(), "the overlay stays open: the press rotated instead of flattening").not.toBeNull();
    expect(status()).not.toContain("Flattened");
    expect(result).toBeDefined();
    // 100 CSS px at 90 degrees per 300 px is a 30-degree turn.
    expect(Math.abs(angleDegrees(result!) - 30)).toBeLessThanOrEqual(1);
    await escape();
  }

  async function expectFlattensAt(point: Point) {
    const svg = await openSpin();
    await act(async () => pointer(svg, "pointerdown", point.x, point.y));
    await vi.waitFor(() => expect(overlay()).toBeNull());
    expect(status()).toContain("Flattened");
  }

  async function mountAtZoom(percent: number): Promise<ChemDraftDocument> {
    const drawing = modeledDrawing();
    await mount(drawing);
    if (percent !== 100) {
      await command(`view.zoomPercent.${percent}`);
      zoom = percent / 100;
      expect(container.querySelector<HTMLElement>(".page-stage")!.style.getPropertyValue("--page-scale"))
        .toBe(String(zoom));
    }
    return drawing;
  }

  it("rotates from a press 30 CSS px outside the old box at 100%", async () => {
    const drawing = await mountAtZoom(100);
    await expectRotatesAt(justOutsideOldBox(drawing));
  });

  // At 50%, 14 page units is 7 CSS px, so the 48 CSS px floor sets the margin.
  it("at 50% rotates from a press 40 CSS px outside the box (48 px floor wins)", async () => {
    const drawing = await mountAtZoom(50);
    await expectRotatesAt(outsideBox(drawing, 40));
  });

  it("at 50% flattens on a press 60 CSS px outside the box", async () => {
    const drawing = await mountAtZoom(50);
    await expectFlattensAt(outsideBox(drawing, 60));
  });

  // At 400%, 14 page units is 56 CSS px, more than the 48 px floor: the old area never shrinks.
  it("at 400% rotates from a press 50 CSS px outside the box (14 page units wins)", async () => {
    const drawing = await mountAtZoom(400);
    await expectRotatesAt(outsideBox(drawing, 50));
  });

  it("at 400% flattens on a press 64 CSS px outside the box", async () => {
    const drawing = await mountAtZoom(400);
    await expectFlattensAt(outsideBox(drawing, 64));
  });

  it("flattens on a press 300 CSS px off the box, still on the page", async () => {
    const drawing = modeledDrawing();
    await mount(drawing);
    const molecule = getSelectedMolecule(drawing)!;
    const page = drawing.pages[0];
    const cx = molecule.x + molecule.width / 2;
    const cy = molecule.y + molecule.height / 2;
    const candidates: Point[] = [
      { x: molecule.x + molecule.width + 300, y: cy }, { x: molecule.x - 300, y: cy },
      { x: cx, y: molecule.y + molecule.height + 300 }, { x: cx, y: molecule.y - 300 }
    ];
    const far = candidates.find(point => point.x >= 0 && point.x <= page.width && point.y >= 0 && point.y <= page.height);
    expect(far, "a point 300 px off the box that is still on the page").toBeDefined();
    await expectFlattensAt({ x: far!.x * zoom, y: far!.y * zoom });
  });

  it("after a 90-degree turn rotates near a shown atom outside the drawn box, and flattens far from both", async () => {
    const coords = Float64Array.from(seed);
    coords[2] = 5;
    const drawing = modeledDrawing(coords);
    await mount(drawing);
    const svg = await openSpin();
    const turned = await stepDrag(svg, outsideBox(drawing, 0), { x: 0, y: 300 });
    expect(turned).toBeDefined();
    expect(Math.abs(angleDegrees(turned!) - 90)).toBeLessThanOrEqual(1);

    const shown = vi.mocked(projectSpin).mock.results.at(-1)!.value.atoms as Array<{ sx: number; sy: number }>;
    const molecule = getSelectedMolecule(drawing)!;
    const box = { x: molecule.x, y: molecule.y, right: molecule.x + molecule.width, bottom: molecule.y + molecule.height };
    const candidates = shown.flatMap(atom => [
      { x: atom.sx + 30, y: atom.sy }, { x: atom.sx - 30, y: atom.sy },
      { x: atom.sx, y: atom.sy + 30 }, { x: atom.sx, y: atom.sy - 30 }
    ].map(point => ({
      point,
      outsideBy: Math.max(box.x - point.x, point.x - box.right, box.y - point.y, point.y - box.bottom),
      distance: Math.hypot(point.x - atom.sx, point.y - atom.sy)
    }))).sort((a, b) => b.outsideBy - a.outsideBy);
    const near = candidates[0]!;
    expect(near.distance).toBe(30);
    expect(near.outsideBy).toBeGreaterThan(48);

    const rotated = await stepDrag(svg, near.point, { x: 30, y: 0 });
    expect(rotated).toBeDefined();
    expect(angleBetweenDegrees(turned!, rotated!), "the nearby press started a drag that turned the molecule")
      .toBeGreaterThan(5);
    expect(overlay(), "the nearby press rotated instead of flattening").not.toBeNull();
    expect(status()).not.toContain("Flattened");

    const far = { x: 20, y: 20 };
    expect(Math.max(box.x - far.x, far.x - box.right, box.y - far.y, far.y - box.bottom)).toBeGreaterThan(48);
    expect(Math.min(...shown.map(atom => Math.hypot(atom.sx - far.x, atom.sy - far.y)))).toBeGreaterThan(78);
    await act(async () => pointer(svg, "pointerdown", far.x, far.y));
    await vi.waitFor(() => expect(overlay()).toBeNull());
    expect(status()).toContain("Flattened");
  });

  it("a press on an atom in Interactive 3D still starts a pull", async () => {
    const drawing = modeledDrawing();
    const atoms = projectedAtoms(drawing);
    const ids = getSelectedMolecule(drawing)!.atoms.map(atom => atom.id);
    const transport = createEngine3dTestTransport(async request => {
      const output = { stdoutLines: [] as string[] };
      if (!request) return output;
      const envelope = { protocolVersion: Engine3DProtocolVersion, sessionId: "session", requestId: request.requestId };
      output.stdoutLines.push(JSON.stringify({ ...envelope, type: "response", ok: true, result: { sessionId: "session" } }));
      if (request.type === "createSession") {
        output.stdoutLines.push(JSON.stringify({ ...envelope, type: "event", eventType: "coordinatesChanged", reason: "embed",
          coordinateRevision: 1, coords3dByAtomId: positionMap(ids, seed) }));
      }
      return output;
    });
    setEngine3dTransportForTesting(transport);
    vi.mocked(invoke).mockImplementation(async name =>
      name === "engine3d_status" ? { available: true, source: "bundled", logEnabled: false } : undefined);
    await mount(drawing);
    await command("structure.openInteractive3d");
    await vi.waitFor(() => expect(status()).toContain(`${interactive3dPhaseLabel("ready")} · `));
    const svg = overlay()!;
    svg.getBoundingClientRect = rect;
    const atom = atoms[0]!;

    vi.mocked(projectSpin).mockClear();
    await act(async () => pointer(svg, "pointerdown", atom.sx, atom.sy));
    await vi.waitFor(() => expect(transport.requests().map(request => request.type)).toEqual(["createSession", "beginDrag"]));
    await act(async () => pointer(svg, "pointerup", atom.sx, atom.sy));
    await vi.waitFor(() => expect(transport.requests().map(request => request.type)).toEqual([
      "createSession", "beginDrag", "endDrag"
    ]));
    expect(overlay()).not.toBeNull();
    await escape();
  });
});
