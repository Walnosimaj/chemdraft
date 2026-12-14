// @vitest-environment jsdom
// Interactive 3D on atoms whose labels the user typed ("OH", "NH2", "CO2H", an unknown "Xyz"). The
// request the window sends spells a label naming one heavy element and its hydrogens as that element
// (OH → O with one H), as every other molfile reader here does, so the engine shapes it as it would a
// typed "O" and the window warns about nothing. Spelling adds no atom, so atomIdByMolfileIndex still
// maps molfile atom i to drawn atom i. Neither a tug's applied coordinates nor the flatten touches any
// atom's label, element or hydrogens: only its position moves. An unknown label is still the dummy
// "*" with the writer's warning.
import { invoke } from "@tauri-apps/api/core";
import type { ChemDraftDocument, MoleculeAtom, MoleculeObject } from "@chemdraft/chem-core";
import { moleculeSmiles } from "@chemdraft/document-workflow-core";
import { Engine3DProtocolVersion, type Engine3DCreateSessionRequest, type Engine3DRequest } from "@chemdraft/engine3d-api";
import { atomDrawnHydrogenCount, parseCondensedLabelFormula } from "@chemdraft/layout-engine";
import { depictSmiles2D } from "@chemdraft/ocl-adapter";
import { ensureRdkit, resetRdkitForTesting, setRdkitModuleLoader } from "@chemdraft/rdkit-adapter";
import { computeStructureIdentifiers } from "@chemdraft/rdkit-adapter/identifiers";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MainWindow } from "./MainWindow";
import { writeClipboardText } from "./clipboard";
import { attachSpin3dModelFromConformer, commitNativeAtomLabelTarget, createPhase4Document, getSelectedMolecule,
  insertNativeMolfileMolecule, spin3dModelCoordsForMolecule, validSpin3dModelFor } from "./documentWorkflow";
import { setEngine3dTransportForTesting } from "./engine3dSidecar";
import { createEngine3dTestTransport, type Engine3dTestReply, type Engine3dTestTransport } from "./engine3dTestTransport";
import { interactive3dPhaseLabel } from "./interactive3dStatus";
import { quatFromAxisAngle, quatToViewMatrix } from "./interaction/rotation3d";
import { orientedOverlayScale, projectSpin } from "./interaction/spinOverlay";
import { installDomRdkitLoader } from "./testSupport/rdkitIdentity";
import { DOM_COMMAND_EVENT } from "./window-manager";

vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("./clipboard", async original => ({ ...await original<typeof import("./clipboard")>(), writeClipboardText: vi.fn() }));
vi.mock("@tauri-apps/api/core", async original => ({ ...await original<typeof import("@tauri-apps/api/core")>(), invoke: vi.fn() }));
// The mocked invoke stands in for the desktop shell, so keep Interactive 3D as the desktop build does;
// jsdom alone looks like the browser build, which leaves the command out (sessionUnavailableCommands.ts).
vi.mock("./sessionUnavailableCommands", async original => ({
  ...await original<typeof import("./sessionUnavailableCommands")>(),
  useSessionUnavailableCommandIds: () => new Set<string>()
}));

type ActGlobal = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
class TestResizeObserver { observe() {} unobserve() {} disconnect() {} }

const orientation = quatFromAxisAngle([1, 0, 0], 0);
const DUMMY_WARNING = /is not an element symbol[^]*dummy atom \(\*\)/;

beforeAll(async () => {
  installDomRdkitLoader();
  installDomRdkitLoader(setRdkitModuleLoader);
  await ensureRdkit();
});
afterAll(() => resetRdkitForTesting());

/**
 * A skeleton drawn from `smiles`, each `labels` entry typed over the carbon at that atom index as the
 * text tool commits it, with a Spin 3D model so Interactive 3D opens on it at once. The model's
 * coordinates are the drawing's own, in angstroms, with a little depth.
 */
function labeledDrawing(smiles: string, labels: Record<number, string>): ChemDraftDocument {
  let document = insertNativeMolfileMolecule(createPhase4Document(), { x: 300, y: 300 },
    depictSmiles2D(smiles).molfile, "molfile-v2000");
  const drawn = getSelectedMolecule(document)!;
  for (const [index, label] of Object.entries(labels)) {
    const target = { kind: "atom" as const, objectId: drawn.id, atomId: drawn.atoms[Number(index)].id, distanceToPointer: 0 };
    const result = commitNativeAtomLabelTarget(document, target, label, { literal: true });
    expect(result.refusal, `typing ${label}`).toBeUndefined();
    document = result.document;
  }
  const molecule = getSelectedMolecule(document)!;
  expect(molecule.atoms).toHaveLength(drawn.atoms.length);
  for (const [index, label] of Object.entries(labels)) expect(molecule.atoms[Number(index)].element).toBe(label);
  return attachSpin3dModelFromConformer(document, molecule.id, { coords3d: seedCoords(molecule), orientation });
}

function seedCoords(molecule: MoleculeObject): Float64Array {
  const cx = molecule.atoms.reduce((sum, atom) => sum + atom.x, 0) / molecule.atoms.length;
  const cy = molecule.atoms.reduce((sum, atom) => sum + atom.y, 0) / molecule.atoms.length;
  const byId = new Map(molecule.atoms.map(atom => [atom.id, atom]));
  const lengths = molecule.bonds.map(bond => {
    const a = byId.get(bond.fromAtomId)!;
    const b = byId.get(bond.toAtomId)!;
    return Math.hypot(a.x - b.x, a.y - b.y);
  });
  const perAngstrom = lengths.reduce((sum, length) => sum + length, 0) / lengths.length / 1.5;
  return Float64Array.from(molecule.atoms.flatMap((atom, index) =>
    [(atom.x - cx) / perAngstrom, -(atom.y - cy) / perAngstrom, index % 2 ? 0.2 : -0.2]));
}

/** Everything about an atom but where it is: its label, element, charge, marks and flags. */
function chemistryOf(atom: MoleculeAtom): Omit<MoleculeAtom, "x" | "y" | "z"> {
  const { x: _x, y: _y, z: _z, ...rest } = atom;
  return rest;
}

/** The hydrogens each atom carries: an element atom's drawn count, a condensed label's stated one. */
function hydrogenCounts(molecule: MoleculeObject): (number | undefined)[] {
  return molecule.atoms.map(atom => atomDrawnHydrogenCount(atom, molecule.bonds, molecule.atoms) ??
    parseCondensedLabelFormula(atom.element)?.get("H"));
}

const canonical = (molecule: MoleculeObject) => moleculeSmiles(molecule, 0, [], computeStructureIdentifiers);

/** The V2000 atom block: one row per molfile atom, in order, with its symbol and valence field. */
function molfileAtomRows(molfile: string): { symbol: string; valence: number }[] {
  const lines = molfile.split("\n");
  const count = Number(lines[3].slice(0, 3));
  return lines.slice(4, 4 + count).map(line => ({ symbol: line.slice(31, 34).trim(), valence: Number(line.slice(48, 51)) }));
}

function pointer(target: Element, type: string, x: number, y: number, buttons = type === "pointerup" ? 0 : 1) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons, clientX: x, clientY: y });
  Object.defineProperties(event, { pointerId: { value: 1 }, isPrimary: { value: true }, pointerType: { value: "mouse" } });
  target.dispatchEvent(event);
}

function rectFor(document: ChemDraftDocument): DOMRect {
  const { width, height } = document.pages[0];
  return { x: 0, y: 0, left: 0, top: 0, width, height, right: width, bottom: height, toJSON: () => ({}) };
}

describe("Interactive 3D on typed condensed labels", () => {
  let container: HTMLDivElement;
  let root: Root;
  let transports: Engine3dTestTransport[] = [];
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
    vi.mocked(writeClipboardText).mockReset().mockResolvedValue(true);
    window.history.replaceState(null, "", "/?agentBridge=1");
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    transports = [];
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

  const page = () => container.querySelector<HTMLElement>(".page")!;
  const status = () => container.querySelector("[data-status-message]")?.textContent ?? "";
  const overlay = () => container.querySelector<SVGSVGElement>("[data-spin3d-overlay]");
  const snapshot = () => window.__CHEMDRAFT_AGENT__!.snapshot().document;
  const command = (commandId: string) => act(async () =>
    window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } })));

  async function mount(document: ChemDraftDocument) {
    await act(async () => root.render(createElement(MainWindow, {
      initialDocument: document, initialActiveToolCommandId: "tool.select", initialPaletteMode: "hidden",
      initialRulersVisible: false, initialCrosshairsVisible: false, nativePalette: true
    })));
    page().getBoundingClientRect = () => rectFor(document);
  }

  /**
   * The desktop shell with an engine that embeds where the window seeds it and answers a tug by
   * moving the dragged atom to its target (`shift` lifts every atom's z on the settle, so the applied
   * frame differs from the seed). Every request is recorded.
   */
  function engine(ids: readonly string[], shift = 0) {
    const requests: Engine3DRequest[] = [];
    let revision = 0;
    let latest: Record<string, { x: number; y: number; z: number }> = {};
    vi.mocked(invoke).mockImplementation(async name => name === "engine3d_status" ? { available: true, source: "bundled" } : undefined);
    const transport = createEngine3dTestTransport((request?: Engine3DRequest): Engine3dTestReply => {
      const output = { stdoutLines: [] as string[] };
      if (!request) return output;
      requests.push(request);
      const envelope = { protocolVersion: Engine3DProtocolVersion, sessionId: "session", requestId: request.requestId };
      output.stdoutLines.push(JSON.stringify({ ...envelope, type: "response", ok: true, result: { sessionId: "session" } }));
      const emit = (reason: "embed" | "drag" | "settle") => output.stdoutLines.push(JSON.stringify({
        ...envelope, type: "event", eventType: "coordinatesChanged", reason, coordinateRevision: ++revision, coords3dByAtomId: latest
      }));
      if (request.type === "createSession") {
        latest = { ...request.input.coords3dByAtomId! };
        expect(Object.keys(latest).sort()).toEqual([...ids].sort());
        emit("embed");
      }
      if (request.type === "updateDrag") {
        latest = { ...latest, [request.atomId]: request.target };
        emit("drag");
      }
      if (request.type === "endDrag") {
        latest = Object.fromEntries(Object.entries(latest).map(([id, p]) => [id, { ...p, z: p.z + shift }]));
        emit("settle");
      }
      return output;
    });
    setEngine3dTransportForTesting(transport);
    transports.push(transport);
    return requests;
  }

  async function open(document: ChemDraftDocument, shift = 0) {
    const molecule = getSelectedMolecule(document)!;
    const requests = engine(molecule.atoms.map(atom => atom.id), shift);
    await mount(document);
    await command("structure.openInteractive3d");
    // Ready, the status bar shows the phase's instructions with the session's warnings beside them.
    await vi.waitFor(() => expect(status()).toContain(interactive3dPhaseLabel("ready")));
    const svg = overlay()!;
    expect(svg).toBeTruthy();
    svg.getBoundingClientRect = () => rectFor(document);
    const create = requests.find((request): request is Engine3DCreateSessionRequest => request.type === "createSession")!;
    return { molecule, requests, svg, create };
  }

  async function flatten(svg: SVGSVGElement) {
    await act(async () => {
      pointer(svg, "pointerdown", 20, 20);
      pointer(svg, "pointerup", 20, 20);
    });
    await vi.waitFor(() => expect(overlay()).toBeNull());
    expect(status()).toContain("Flattened");
  }

  it("sends a typed OH on ethanol to the engine as O with one hydrogen, with no dummy atom or warning, and maps every atom back", async () => {
    const drawing = labeledDrawing("CCC", { 2: "OH" });
    const { molecule, create, svg } = await open(drawing);
    const rows = molfileAtomRows(create.input.molfile);
    // One molfile atom per drawn atom, each mapped back to its own drawn atom.
    expect(rows).toHaveLength(molecule.atoms.length);
    expect(create.input.atomIdByMolfileIndex).toEqual(molecule.atoms.map(atom => atom.id));
    expect(new Set(create.input.atomIdByMolfileIndex).size).toBe(molecule.atoms.length);
    expect(rows.map(row => row.symbol)).toEqual(["C", "C", "O"]);
    // One bond plus the label's one hydrogen: the engine reads O with exactly one H.
    expect(rows[2].valence).toBe(2);
    expect(create.input.molfile).not.toMatch(/ \* /);
    expect(status()).not.toMatch(DUMMY_WARNING);
    expect(status()).not.toContain("\"OH\"");
    await flatten(svg);
  });

  describe("OH, NH2 and CO2H labels survive the applied frame and the flatten", () => {
    // HO-C(-OH)(-CH2-NH2)-CH2-CO2H: no stereocentre (two OH), so the window's stereo guard has
    // nothing to protect and every outcome is the labels' own.
    const skeleton = "CC(C)(CC)CC";
    const labels = { 0: "OH", 2: "OH", 4: "NH2", 6: "CO2H" };

    async function expectKept(before: MoleculeObject) {
      const after = getSelectedMolecule(snapshot())!;
      expect(after.id).toBe(before.id);
      expect(after.atoms.map(atom => atom.id)).toEqual(before.atoms.map(atom => atom.id));
      expect(after.atoms.map(chemistryOf)).toEqual(before.atoms.map(chemistryOf));
      expect(after.atoms.map(atom => atom.element)).toEqual(["OH", "C", "OH", "C", "NH2", "C", "CO2H"]);
      expect(hydrogenCounts(after)).toEqual(hydrogenCounts(before));
      expect(hydrogenCounts(after)).toEqual([1, 0, 1, 2, 2, 2, 1]);
      expect(after.bonds.map(({ id, fromAtomId, toAtomId, order }) => ({ id, fromAtomId, toAtomId, order })))
        .toEqual(before.bonds.map(({ id, fromAtomId, toAtomId, order }) => ({ id, fromAtomId, toAtomId, order })));
      const smiles = await canonical(after);
      expect(smiles).toMatch(/N/);
      expect(smiles).toBe(await canonical(before));
      expect(smiles).toBe(await canonical(getSelectedMolecule(insertNativeMolfileMolecule(createPhase4Document(), { x: 300, y: 300 },
        depictSmiles2D("OC(O)(CN)CC(=O)O").molfile, "molfile-v2000"))!));
    }

    it("the request spells OH and NH2, keeps CO2H as the dummy it was, and keeps the index map", async () => {
      const { molecule, create, svg } = await open(labeledDrawing(skeleton, labels));
      const rows = molfileAtomRows(create.input.molfile);
      expect(create.input.atomIdByMolfileIndex).toEqual(molecule.atoms.map(atom => atom.id));
      expect(rows.map(row => row.symbol)).toEqual(["O", "C", "O", "C", "N", "C", "*"]);
      expect(rows[4].valence).toBe(3);
      // CO2H names three heavy atoms, so it is still the dummy with today's warning.
      expect(status()).toContain("Atom label \"CO2H\" is not an element symbol");
      expect(status()).not.toContain("Atom label \"OH\"");
      expect(status()).not.toContain("Atom label \"NH2\"");
      await flatten(svg);
    });

    it("apply: a tug's coordinates and their settle applied to the view, then flattened, keep every atom", async () => {
      const drawing = labeledDrawing(skeleton, labels);
      const { molecule, requests, svg } = await open(drawing, 0.4);
      const ids = molecule.atoms.map(atom => atom.id);
      const seed = seedCoords(molecule);
      const pairs: [number, number][] = molecule.bonds.map(bond => [ids.indexOf(bond.fromAtomId), ids.indexOf(bond.toAtomId)]);
      const placement = {
        centerX: molecule.atoms.reduce((sum, a) => sum + a.x, 0) / ids.length,
        centerY: molecule.atoms.reduce((sum, a) => sum + a.y, 0) / ids.length,
        scale: orientedOverlayScale(molecule.atoms, seed, pairs, quatToViewMatrix(orientation))
      };
      // Tug the NH2 atom.
      const grab = projectSpin(seed, pairs, orientation, placement).atoms[4];
      await act(async () => {
        pointer(svg, "pointerdown", grab.sx, grab.sy);
        pointer(svg, "pointermove", grab.sx + 6, grab.sy - 6);
        pointer(svg, "pointerup", grab.sx + 6, grab.sy - 6);
      });
      await vi.waitFor(() => expect(requests.map(request => request.type)).toEqual(
        ["createSession", "beginDrag", "updateDrag", "endDrag"]));
      expect(requests[2]).toMatchObject({ type: "updateDrag", atomId: ids[4] });
      await flatten(svg);
      await expectKept(molecule);
      // The flatten committed the engine's settled frame, not the seed: every atom was lifted 0.4 Å.
      const flattened = getSelectedMolecule(snapshot())!;
      const committed = spin3dModelCoordsForMolecule(validSpin3dModelFor(flattened)!, flattened)!;
      for (let i = 0; i < ids.length; i += 1) expect(committed[3 * i + 2]).toBeCloseTo(seed[3 * i + 2] + 0.4);
    });

    it("flatten: opened fresh and flattened at once, keeps every atom", async () => {
      const { molecule, svg } = await open(labeledDrawing(skeleton, labels));
      await flatten(svg);
      await expectKept(molecule);
    });
  });

  it("an unknown typed label (Xyz) is still the dummy atom, with the same warning as before", async () => {
    const { molecule, create, svg } = await open(labeledDrawing("CCC", { 2: "Xyz" }));
    const rows = molfileAtomRows(create.input.molfile);
    expect(create.input.atomIdByMolfileIndex).toEqual(molecule.atoms.map(atom => atom.id));
    expect(rows.map(row => row.symbol)).toEqual(["C", "C", "*"]);
    expect(status()).toContain("Atom label \"Xyz\" is not an element symbol; written as a dummy atom (*)");
    await flatten(svg);
    expect(getSelectedMolecule(snapshot())!.atoms.map(chemistryOf)).toEqual(molecule.atoms.map(chemistryOf));
  });
});
