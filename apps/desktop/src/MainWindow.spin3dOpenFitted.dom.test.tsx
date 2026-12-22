// @vitest-environment jsdom
import { invoke } from "@tauri-apps/api/core";
import type { ChemDraftDocument, MoleculeObject } from "@chemdraft/chem-core";
import type { Generate3DConformerResult } from "@chemdraft/chemistry-adapter";
import { depictSmiles2D } from "@chemdraft/ocl-adapter";
import { ensureRdkit, resetRdkitForTesting, setRdkitModuleLoader } from "@chemdraft/rdkit-adapter";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MainWindow } from "./MainWindow";
import {
  attachSpin3dModelFromConformer, createPhase4Document, getSelectedMolecule, insertNativeMolfileMolecule,
  insertNativeSingleBondMolecule
} from "./documentWorkflow";
import { quatFromAxisAngle, rotateVectorByQuat } from "./interaction/rotation3d";
import { drawingFittedViewQuaternion, medianBondLength2d, overlayScale, projectSpin } from "./interaction/spinOverlay";
import { installDomRdkitLoader } from "./testSupport/rdkitIdentity";
import { DOM_COMMAND_EVENT } from "./window-manager";

const worker = vi.hoisted(() => ({
  coords: new Float64Array(), requests: 0, refine: undefined as (() => void) | undefined
}));
vi.mock("./conformerClient", async original => {
  const actual = await original<typeof import("./conformerClient")>();
  const client = {
    generate: (_molfile: string, originalAtomCount: number, _options: unknown, _engine: unknown,
      handlers: {
        onEmbedded: (result: Generate3DConformerResult) => void;
        onRefined: (result: Generate3DConformerResult) => void;
      }) => {
      worker.requests += 1;
      const indices = Array.from({ length: originalAtomCount }, (_, index) => index);
      const result: Generate3DConformerResult = {
        mapping: {
          coords3dByOriginalAtom: Float64Array.from(worker.coords),
          originalToEngineAtom: indices,
          engineToOriginalAtom: indices,
          generatedHydrogenEngineAtoms: []
        },
        originalAtomCount,
        generatedAtomCount: originalAtomCount,
        hydrogens: { added: false, explicitInputHydrogensPreserved: true },
        engine: { name: "rdkit-wasm", version: "deterministic-test", parameters: {} },
        embed: { status: "ok" },
        unsupportedFeatures: [],
        warnings: []
      };
      worker.refine = () => handlers.onRefined(result);
      queueMicrotask(() => handlers.onEmbedded(result));
      return () => undefined;
    },
    prefetch: () => undefined,
    warmup: () => undefined,
    refineWorkspaceSeed: async () => ({ status: "skipped" as const })
  };
  return { ...actual, getConformerWorkerClient: () => client };
});
vi.mock("./interaction/spinOverlay", async original => {
  const actual = await original<typeof import("./interaction/spinOverlay")>();
  return { ...actual, projectSpin: vi.fn(actual.projectSpin) };
});
vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("@tauri-apps/api/core", async original => ({
  ...await original<typeof import("@tauri-apps/api/core")>(), invoke: vi.fn()
}));

class TestResizeObserver { observe() {} unobserve() {} disconnect() {} }
type ActGlobal = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  installDomRdkitLoader();
  installDomRdkitLoader(setRdkitModuleLoader);
  await ensureRdkit();
});
afterAll(() => resetRdkitForTesting());

const embeddingTurn = quatFromAxisAngle([0.3, 0.8, 0.5], 0.9);

function drawing(): { document: ChemDraftDocument; molecule: MoleculeObject } {
  const document = insertNativeMolfileMolecule(createPhase4Document("Spin 3D opens fitted"), { x: 300, y: 300 },
    depictSmiles2D(String.raw`C/C=C(\C)CC`).molfile, "molfile-v2000");
  return { document, molecule: getSelectedMolecule(document)! };
}

/** The drawn planar molecule at 1/40 scale, turned to an arbitrary embedding orientation. */
function conformerCoords(molecule: MoleculeObject): Float64Array<ArrayBuffer> {
  const centerX = molecule.atoms.reduce((sum, atom) => sum + atom.x, 0) / molecule.atoms.length;
  const centerY = molecule.atoms.reduce((sum, atom) => sum + atom.y, 0) / molecule.atoms.length;
  const coords = new Float64Array(molecule.atoms.length * 3);
  molecule.atoms.forEach((atom, index) => {
    const rotated = rotateVectorByQuat(embeddingTurn, [(atom.x - centerX) / 40, -(atom.y - centerY) / 40, 0]);
    coords.set(rotated, index * 3);
  });
  return coords;
}

function bondPairs(molecule: MoleculeObject): [number, number][] {
  const indices = new Map(molecule.atoms.map((atom, index) => [atom.id, index]));
  return molecule.bonds.map(bond => [indices.get(bond.fromAtomId)!, indices.get(bond.toAtomId)!]);
}

function lastProjection(): ReturnType<typeof projectSpin> {
  const result = vi.mocked(projectSpin).mock.results.at(-1);
  expect(result?.type).toBe("return");
  return result!.value as ReturnType<typeof projectSpin>;
}

describe("Spin 3D fits a fresh conformer to the drawing", () => {
  let container: HTMLDivElement;
  let root: Root;
  let actEnvironment: { had: boolean; value?: boolean };

  beforeEach(() => {
    worker.coords = new Float64Array();
    worker.requests = 0;
    worker.refine = undefined;
    actEnvironment = { had: "IS_REACT_ACT_ENVIRONMENT" in globalThis, value: (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT };
    (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    vi.mocked(invoke).mockReset();
    vi.mocked(projectSpin).mockClear();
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
    vi.unstubAllGlobals();
    if (actEnvironment.had) (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = actEnvironment.value;
    else delete (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT;
  });

  const overlay = () => container.querySelector<SVGSVGElement>("[data-spin3d-overlay]");
  const command = (commandId: string) => act(async () =>
    window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } })));

  async function mount(document: ChemDraftDocument) {
    await act(async () => root.render(createElement(MainWindow, {
      initialDocument: document, initialActiveToolCommandId: "tool.select", initialPaletteMode: "hidden",
      initialRulersVisible: false, initialCrosshairsVisible: false, nativePalette: true
    })));
    const { width, height } = document.pages[0];
    const rect = { x: 0, y: 0, left: 0, top: 0, width, height, right: width, bottom: height, toJSON: () => ({}) } as DOMRect;
    container.querySelector<HTMLElement>(".page")!.getBoundingClientRect = () => rect;
  }

  async function openSpin() {
    await command("structure.spin3d");
    await vi.waitFor(() => expect(overlay()).toBeTruthy());
  }

  it("opens every shown atom within 0.3 bond length of its drawn spot without a rotation", async () => {
    const { document, molecule } = drawing();
    worker.coords = conformerCoords(molecule);
    await mount(document);
    await openSpin();
    expect(worker.requests).toBe(1);

    const shown = lastProjection().atoms;
    const bondLength = medianBondLength2d(molecule.atoms, bondPairs(molecule));
    expect(bondLength).toBeGreaterThan(0);
    expect(shown).toHaveLength(molecule.atoms.length);
    shown.forEach((projected, index) => {
      const drawn = molecule.atoms[index]!;
      expect(Math.hypot(projected.sx - drawn.x, projected.sy - drawn.y)).toBeLessThanOrEqual(0.3 * bondLength);
    });
  });

  it("keeps the full-3D placement scale steady through an unchanged refinement", async () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Spin 3D steady scale"), { x: 300, y: 300 });
    const molecule = getSelectedMolecule(document)!;
    worker.coords = new Float64Array([0, 0, 0, 0.2, 0, 1]);
    const pairs = bondPairs(molecule);
    const expected = projectSpin(worker.coords, pairs, drawingFittedViewQuaternion(worker.coords, molecule.atoms), {
      centerX: molecule.atoms.reduce((sum, atom) => sum + atom.x, 0) / molecule.atoms.length,
      centerY: molecule.atoms.reduce((sum, atom) => sum + atom.y, 0) / molecule.atoms.length,
      scale: overlayScale(molecule.atoms, worker.coords, pairs)
    });
    const expectedLength = Math.hypot(expected.atoms[0]!.sx - expected.atoms[1]!.sx,
      expected.atoms[0]!.sy - expected.atoms[1]!.sy);
    const visibleBondLength = () => {
      const line = overlay()?.querySelector<SVGLineElement>(`[data-bond-layer-id="${molecule.bonds[0]!.id}"] line`);
      expect(line).not.toBeNull();
      return Math.hypot(Number(line!.getAttribute("x1")) - Number(line!.getAttribute("x2")),
        Number(line!.getAttribute("y1")) - Number(line!.getAttribute("y2")));
    };

    await mount(document);
    await openSpin();
    const openedLength = visibleBondLength();
    expect(openedLength).toBeCloseTo(expectedLength, 8);

    await act(async () => worker.refine?.());
    const refinedLength = visibleBondLength();
    expect(Math.abs(refinedLength - openedLength) / openedLength).toBeLessThanOrEqual(0.01);
    expect(refinedLength).toBeCloseTo(expectedLength, 8);
  });

  it("reopens a stored model at its stored orientation without fitting a fresh embed", async () => {
    const { document, molecule } = drawing();
    const coords3d = conformerCoords(molecule);
    const storedOrientation = quatFromAxisAngle([0.2, -0.7, 0.4], 1.1);
    const modeled = attachSpin3dModelFromConformer(document, molecule.id, { coords3d, orientation: storedOrientation });
    await mount(modeled);
    await openSpin();

    expect(worker.requests).toBe(0);
    const call = vi.mocked(projectSpin).mock.calls.at(-1)!;
    expect(Array.from(call[0])).toEqual(Array.from(coords3d));
    expect(call[2]).toEqual(storedOrientation);
  });
});
