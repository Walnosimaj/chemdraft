// @vitest-environment jsdom
import { invoke } from "@tauri-apps/api/core";
import type { ChemDraftDocument } from "@chemdraft/chem-core";
import { Engine3DProtocolVersion } from "@chemdraft/engine3d-api";
import { depictSmiles2D } from "@chemdraft/ocl-adapter";
import {
  ensureRdkit, rdkitConformerGenerator, resetRdkitForTesting, setRdkitModuleLoader
} from "@chemdraft/rdkit-adapter";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MainWindow } from "./MainWindow";
import {
  analysisFacingStructure, attachSpin3dModelFromConformer, createPhase4Document, getSelectedMolecule,
  insertNativeMolfileMolecule
} from "./documentWorkflow";
import { setEngine3dTransportForTesting } from "./engine3dSidecar";
import { createEngine3dTestTransport } from "./engine3dTestTransport";
import { interactive3dPhaseLabel } from "./interactive3dStatus";
import {
  quatFromAxisAngle, quatMultiply, quatToViewMatrix, type Quaternion
} from "./interaction/rotation3d";
import { medianBondLength3d, orientedOverlayScale, projectSpin } from "./interaction/spinOverlay";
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

function modeledDrawing() {
  const drawing = insertNativeMolfileMolecule(createPhase4Document(), { x: 300, y: 300 },
    depictSmiles2D("C1CCCCCCC1").molfile, "molfile-v2000");
  return attachSpin3dModelFromConformer(drawing, getSelectedMolecule(drawing)!.id, {
    coords3d: seed, orientation
  });
}

async function modeledStereoDrawing() {
  const drawing = insertNativeMolfileMolecule(createPhase4Document(), { x: 300, y: 300 },
    depictSmiles2D("C[C@@](F)(Cl)Br").molfile, "molfile-v2000");
  const molecule = getSelectedMolecule(drawing)!;
  const generated = await rdkitConformerGenerator.generate3DConformer(
    { molfile: analysisFacingStructure(molecule).structure }, { seed: 42, optimize: "none" }
  );
  const coords3d = generated.mapping.coords3dByOriginalAtom.slice(0, molecule.atoms.length * 3);
  return { drawing: attachSpin3dModelFromConformer(drawing, molecule.id, { coords3d, orientation }), coords3d };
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

function alignment(a: Quaternion, b: Quaternion): number {
  return Math.abs(a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w);
}

async function canonicalSmiles(drawing: ChemDraftDocument): Promise<string> {
  const rdkit = await ensureRdkit();
  const molecule = getSelectedMolecule(drawing)!;
  const parsed = rdkit.get_mol(analysisFacingStructure(molecule).structure)!;
  try { return parsed.get_smiles!(); }
  finally { parsed.delete(); }
}

describe("Spin 3D gain rotation and Shift roll", () => {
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
  const snapshot = () => window.__CHEMDRAFT_AGENT__!.snapshot().document;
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

  function geometry(drawing: ChemDraftDocument, coords3d = seed) {
    const molecule = getSelectedMolecule(drawing)!;
    const pairs: [number, number][] = molecule.bonds.map(bond => [
      molecule.atoms.findIndex(atom => atom.id === bond.fromAtomId),
      molecule.atoms.findIndex(atom => atom.id === bond.toAtomId)
    ]);
    const placement = {
      centerX: molecule.atoms.reduce((sum, atom) => sum + atom.x, 0) / molecule.atoms.length,
      centerY: molecule.atoms.reduce((sum, atom) => sum + atom.y, 0) / molecule.atoms.length,
      scale: orientedOverlayScale(molecule.atoms, coords3d, pairs, quatToViewMatrix(orientation))
    };
    const atoms = projectSpin(coords3d, pairs, orientation, placement).atoms;
    return {
      molecule,
      centre: { x: placement.centerX, y: placement.centerY },
      atoms,
      pullRadius: Math.max(6, 0.5 * placement.scale * medianBondLength3d(coords3d, pairs))
    };
  }

  function clearance(model: ReturnType<typeof geometry>, point: Point): number {
    return Math.min(...model.atoms.map(atom => Math.hypot(atom.sx - point.x, atom.sy - point.y)));
  }

  function expectEmpty(model: ReturnType<typeof geometry>, point: Point) {
    expect(clearance(model, point)).toBeGreaterThan(Math.max(20, model.pullRadius));
  }

  function emptySpot(model: ReturnType<typeof geometry>): Point {
    const { molecule } = model;
    const candidates = [0, 0.25, 0.5, 0.75, 1].flatMap(fx => [0, 0.25, 0.5, 0.75, 1].map(fy => ({
      x: molecule.x - 12 + fx * (molecule.width + 24),
      y: molecule.y - 12 + fy * (molecule.height + 24)
    })));
    return candidates.reduce((best, point) => clearance(model, point) > clearance(model, best) ? point : best);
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

  function latestOrientation(): Quaternion {
    const call = vi.mocked(projectSpin).mock.calls.at(-1);
    expect(call).toBeDefined();
    return { ...call![2] };
  }

  async function flushFrame() {
    await act(async () => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
  }

  async function dragLine(svg: SVGSVGElement, start: Point, end: Point, shiftKey = false): Promise<Quaternion> {
    vi.mocked(projectSpin).mockClear();
    await act(async () => {
      pointer(svg, "pointerdown", start.x, start.y, shiftKey);
      const steps = Math.ceil(Math.hypot(end.x - start.x, end.y - start.y) / 10);
      for (let step = 1; step <= steps; step += 1) {
        pointer(svg, "pointermove", start.x + (end.x - start.x) * step / steps,
          start.y + (end.y - start.y) * step / steps, shiftKey);
      }
      pointer(svg, "pointerup", end.x, end.y, shiftKey);
    });
    await flushFrame();
    return latestOrientation();
  }

  async function runSpinLine(startPage: Point, distance: number): Promise<Quaternion> {
    const svg = await openSpin();
    const start = { x: startPage.x * zoom, y: startPage.y * zoom };
    const result = await dragLine(svg, start, { x: start.x + distance, y: start.y });
    await escape();
    return result;
  }

  it("gives the same 90-degree orientation for a stepped 300 CSS px empty-space drag at 100% and 400%", async () => {
    const drawing = modeledDrawing();
    const model = geometry(drawing);
    await mount(drawing);
    expectEmpty(model, model.centre);

    const at100 = await runSpinLine(model.centre, 300);
    await command("view.zoomPercent.400");
    zoom = 4;
    expect(container.querySelector<HTMLElement>(".page-stage")!.style.getPropertyValue("--page-scale")).toBe("4");
    const at400 = await runSpinLine(model.centre, 300);

    const angle100 = angleDegrees(at100);
    const angle400 = angleDegrees(at400);
    expect(Math.abs(angle100 - 90), `100%=${angle100}°, 400%=${angle400}°`).toBeLessThanOrEqual(1);
    expect(Math.abs(angle400 - 90), `100%=${angle100}°, 400%=${angle400}°`).toBeLessThanOrEqual(1);
    expect(alignment(at100, at400)).toBeGreaterThan(1 - 1e-6);
  });

  it("keeps turning through 270 degrees for a stepped 900 CSS px drag", async () => {
    const drawing = modeledDrawing();
    const model = geometry(drawing);
    await mount(drawing);
    expectEmpty(model, model.centre);
    const result = await runSpinLine(model.centre, 900);
    expect(Math.abs(angleDegrees(result) - 270)).toBeLessThanOrEqual(2);
    expect(result.x).toBeCloseTo(0, 12);
    expect(result.y).toBeCloseTo(Math.SQRT1_2, 12);
    expect(result.z).toBeCloseTo(0, 12);
  });

  it("gives the same rotation for centred and off-centre empty-space starts", async () => {
    const drawing = modeledDrawing();
    const model = geometry(drawing);
    const offCentre = { x: model.centre.x + 4, y: model.centre.y + 3 };
    await mount(drawing);
    expectEmpty(model, model.centre);
    expectEmpty(model, offCentre);
    const centredResult = await runSpinLine(model.centre, 300);
    const offCentreResult = await runSpinLine(offCentre, 300);
    expect(alignment(centredResult, offCentreResult)).toBeGreaterThan(1 - 1e-6);
  });

  it("rolls a full Shift-drag circle about only the view axis", async () => {
    const drawing = modeledDrawing();
    const model = geometry(drawing);
    await mount(drawing);
    const svg = await openSpin();
    const centre = { x: model.centre.x * zoom, y: model.centre.y * zoom };
    const point = (degrees: number): Point => ({
      x: centre.x + 8 * Math.cos(degrees * Math.PI / 180),
      y: centre.y + 8 * Math.sin(degrees * Math.PI / 180)
    });
    expectEmpty(model, { x: model.centre.x + 8, y: model.centre.y });
    vi.mocked(projectSpin).mockClear();
    await act(async () => {
      pointer(svg, "pointerdown", point(0).x, point(0).y, true);
      for (let degrees = 5; degrees <= 180; degrees += 5) {
        const next = point(degrees);
        pointer(svg, "pointermove", next.x, next.y, true);
      }
    });
    await flushFrame();
    const half = latestOrientation();
    expect(Math.abs(angleDegrees(half) - 180)).toBeLessThanOrEqual(2);
    expect(half.x).toBeCloseTo(0, 12);
    expect(half.y).toBeCloseTo(0, 12);
    expect(half.z).toBeCloseTo(-1, 12);

    await act(async () => {
      for (let degrees = 185; degrees <= 360; degrees += 5) {
        const next = point(degrees);
        pointer(svg, "pointermove", next.x, next.y, true);
      }
      const end = point(360);
      pointer(svg, "pointerup", end.x, end.y, true);
    });
    await flushFrame();
    const full = latestOrientation();
    expect(Math.abs(angleDegrees(full) - 360)).toBeLessThanOrEqual(2);
    expect(full.x).toBeCloseTo(0, 12);
    expect(full.y).toBeCloseTo(0, 12);
    expect(Math.abs(full.w)).toBeCloseTo(1, 12);
    await escape();
  });

  it("switches from Shift roll to gain rotation when Shift is released mid-drag", async () => {
    const drawing = modeledDrawing();
    const model = geometry(drawing);
    await mount(drawing);
    const svg = await openSpin();
    const centre = { x: model.centre.x, y: model.centre.y };
    const point = (degrees: number): Point => ({
      x: centre.x + 8 * Math.cos(degrees * Math.PI / 180),
      y: centre.y + 8 * Math.sin(degrees * Math.PI / 180)
    });
    vi.mocked(projectSpin).mockClear();
    await act(async () => {
      pointer(svg, "pointerdown", point(0).x, point(0).y, true);
      for (let degrees = 5; degrees <= 90; degrees += 5) {
        const next = point(degrees);
        pointer(svg, "pointermove", next.x, next.y, true);
      }
      const gainStart = point(90);
      for (let step = 1; step <= 3; step += 1) {
        pointer(svg, "pointermove", gainStart.x + step * 10, gainStart.y, false);
      }
      pointer(svg, "pointerup", gainStart.x + 30, gainStart.y, false);
    });
    await flushFrame();
    const result = latestOrientation();
    const rolled = quatFromAxisAngle([0, 0, 1], -Math.PI / 2);
    const gained = quatFromAxisAngle([0, 1, 0], 30 * (Math.PI / 2 / 300));
    const expected = quatMultiply(gained, rolled);
    expect(alignment(result, expected)).toBeCloseTo(1, 12);
    await escape();
  });

  it("pressing an atom starts a pull without rotating", async () => {
    const drawing = modeledDrawing();
    const model = geometry(drawing);
    const ids = model.molecule.atoms.map(atom => atom.id);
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
      name === "engine3d_sidecar_status" ? { available: true, source: "bundled", logEnabled: false } : undefined);
    await mount(drawing);
    await command("structure.openInteractive3d");
    await vi.waitFor(() => expect(status()).toContain(`${interactive3dPhaseLabel("ready")} · `));
    const svg = overlay()!;
    svg.getBoundingClientRect = rect;
    const atom = model.atoms[0]!;

    vi.mocked(projectSpin).mockClear();
    await act(async () => pointer(svg, "pointerdown", atom.sx, atom.sy));
    await vi.waitFor(() => expect(transport.requests().map(request => request.type)).toEqual(["createSession", "beginDrag"]));
    expect(angleDegrees(latestOrientation())).toBeCloseTo(0, 12);
    await act(async () => pointer(svg, "pointerup", atom.sx, atom.sy));
    await vi.waitFor(() => expect(transport.requests().map(request => request.type)).toEqual([
      "createSession", "beginDrag", "endDrag"
    ]));
    expect(angleDegrees(latestOrientation())).toBeCloseTo(0, 12);
    await escape();
  });

  it("plain flatten after a gain rotation preserves the drawing's stereo", async () => {
    const { drawing, coords3d } = await modeledStereoDrawing();
    const before = await canonicalSmiles(drawing);
    const model = geometry(drawing, coords3d);
    await mount(drawing);
    const svg = await openSpin();
    const spot = emptySpot(model);
    expectEmpty(model, spot);
    await dragLine(svg, spot, { x: spot.x + 30, y: spot.y });
    await act(async () => pointer(svg, "pointerdown", 20, 20));
    await vi.waitFor(() => expect(overlay()).toBeNull());
    expect(status()).toContain("Flattened");
    expect(await canonicalSmiles(snapshot())).toBe(before);
  });
});
