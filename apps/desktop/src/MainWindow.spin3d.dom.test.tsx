// @vitest-environment jsdom
import { invoke } from "@tauri-apps/api/core";
import { applyPatch, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import { Engine3DProtocolVersion, type Engine3DRequest } from "@chemdraft/engine3d-api";
import { depictSmiles2D } from "@chemdraft/ocl-adapter";
import { ensureRdkit, rdkitConformerGenerator, resetRdkitForTesting, setRdkitModuleLoader } from "@chemdraft/rdkit-adapter";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MainWindow } from "./MainWindow";
import { writeClipboardText } from "./clipboard";
import { activateDocumentTabCommandId, closeDocumentTabCommandId } from "./commands";
import { analysisFacingStructure, assertSpin3dDocumentIdentity, attachSpin3dModelFromConformer, createPhase4Document, getSelectedMolecule,
  insertNativeMolfileMolecule, normalizeCommittedDocument, spin3dModelCoordsForMolecule, validSpin3dModelFor } from "./documentWorkflow";
import { setEngine3dTransportForTesting } from "./engine3dSidecar";
import {
  createEngine3dTestTransport, type Engine3dTestReply, type Engine3dTestTransport, type Engine3dTestTransportOptions
} from "./engine3dTestTransport";
import { interactive3dPhaseLabel, spin3dViewClosedByEditStatus } from "./interactive3dStatus";
import { serializeSpin3dMolfile, Spin3dStereoReference } from "./interaction/spin3dStereo";
import { quatFromAxisAngle, quatToViewMatrix } from "./interaction/rotation3d";
import { medianBondLength3d, orientedOverlayScale, projectSpin } from "./interaction/spinOverlay";
import { installDomRdkitLoader } from "./testSupport/rdkitIdentity";
import { DOM_COMMAND_EVENT } from "./window-manager";

// Records every close message the edit-close hook sets (it is batched with the action's own status).
vi.mock("./interactive3dStatus", async original => {
  const actual = await original<typeof import("./interactive3dStatus")>();
  return { ...actual, spin3dViewClosedByEditStatus: vi.fn(actual.spin3dViewClosedByEditStatus) };
});
vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("./clipboard", async original => ({ ...await original<typeof import("./clipboard")>(), writeClipboardText: vi.fn() }));
vi.mock("@tauri-apps/api/core", async original => ({ ...await original<typeof import("@tauri-apps/api/core")>(), invoke: vi.fn() }));
// The mocked invoke stands in for the desktop shell and its sidecar, so keep Interactive 3D as the
// desktop build does while its status is pending; jsdom alone looks like the browser build, which
// leaves the command out (sessionUnavailableCommands.ts).
vi.mock("./sessionUnavailableCommands", async original => ({
  ...await original<typeof import("./sessionUnavailableCommands")>(),
  useSessionUnavailableCommandIds: () => new Set<string>()
}));

type ActGlobal = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
class TestResizeObserver { observe() {} unobserve() {} disconnect() {} }

const cis = String.raw`C/C=C\C`;
const seed = Float64Array.of(-0.7, 1, 0, 0, 0, 0, 1.33, 0, 0, 2, 1, 0);
const orientation = quatFromAxisAngle([1, 0, 0], 0);
const positionMap = (ids: string[], coords: Float64Array) => Object.fromEntries(ids.map((id, i) =>
  [id, { x: coords[3 * i], y: coords[3 * i + 1], z: coords[3 * i + 2] }]));

beforeAll(async () => {
  // Copy As uses the identifiers entry point. The Spin loader uses the bare
  // package, which can resolve separately when testing with shared links.
  installDomRdkitLoader();
  installDomRdkitLoader(setRdkitModuleLoader);
  await ensureRdkit();
});
afterAll(() => resetRdkitForTesting());

function modeledDrawing() {
  const document = insertNativeMolfileMolecule(createPhase4Document(), { x: 300, y: 300 },
    depictSmiles2D(cis, { openUnspecifiedDoubleBonds: true }).molfile, "molfile-v2000");
  const molecule = getSelectedMolecule(document)!;
  return attachSpin3dModelFromConformer(document, molecule.id, { coords3d: seed, orientation });
}

function pointer(target: Element, type: string, x: number, y: number, buttons = type === "pointerup" ? 0 : 1) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0,
    buttons, clientX: x, clientY: y });
  Object.defineProperties(event, { pointerId: { value: 1 }, isPrimary: { value: true }, pointerType: { value: "mouse" } });
  target.dispatchEvent(event);
}

function pointerAs(pointerId: number, target: Element, type: string, x: number, y: number, buttons = type === "pointerup" ? 0 : 1) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0,
    buttons, clientX: x, clientY: y });
  Object.defineProperties(event, { pointerId: { value: pointerId }, isPrimary: { value: true }, pointerType: { value: "mouse" } });
  target.dispatchEvent(event);
}

/**
 * The desktop shell: its status stays on the mocked invoke (status and diagnostics are not session
 * commands), and its helper's session commands go to a test transport answering with `handler`.
 */
function fakeShell(
  status: object,
  handler: (request?: Engine3DRequest) => Engine3dTestReply | Promise<Engine3dTestReply>,
  options?: Engine3dTestTransportOptions
) {
  vi.mocked(invoke).mockImplementation(async name => name === "engine3d_sidecar_status" ? status : undefined);
  const transport = createEngine3dTestTransport(request => handler(request), options);
  setEngine3dTransportForTesting(transport);
  fakeShellTransports.push(transport);
  return transport;
}

/** Every transport fakeShell made in the running test. */
const fakeShellTransports: Engine3dTestTransport[] = [];

/**
 * The sessions on a transport that began a drag and never ended it: their last beginDrag has no
 * endDrag after it, and they were neither stopped nor disposed (a closed session owes no endDrag).
 */
function sessionsHoldingADrag(transport: Engine3dTestTransport): string[] {
  return transport.sessionIds().filter(id => {
    const log = transport.sessionLog(id);
    if (log.includes("stop") || log.includes("send dispose")) return false;
    return log.lastIndexOf("send beginDrag") > log.lastIndexOf("send endDrag");
  });
}

function rectFor(document: ChemDraftDocument): DOMRect {
  const { width, height } = document.pages[0];
  return { x: 0, y: 0, left: 0, top: 0, width, height, right: width, bottom: height, toJSON: () => ({}) };
}

describe("Spin 3D on the canvas", () => {
  let container: HTMLDivElement;
  let root: Root;
  const captureMethods = {
    set: Element.prototype.setPointerCapture, release: Element.prototype.releasePointerCapture,
    has: Element.prototype.hasPointerCapture
  };
  let actEnvironment: { had: boolean; value?: boolean };
  beforeEach(() => {
    vi.mocked(spin3dViewClosedByEditStatus).mockClear();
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
    // Every drag a test began ends with endDrag before the test leaves it, unless its session closed.
    const transports = fakeShellTransports.splice(0);
    await vi.waitFor(() => {
      for (const transport of transports) {
        expect(sessionsHoldingADrag(transport), "a session still holds a drag it began: no endDrag followed its beginDrag").toEqual([]);
      }
    }, { timeout: 3_000 });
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
  const status = () => container.querySelector("[data-status-message]")?.textContent;
  const closeStatuses = () => vi.mocked(spin3dViewClosedByEditStatus).mock.results.map(result => result.value as string);
  const overlay = () => container.querySelector<SVGSVGElement>("[data-spin3d-overlay]");
  const snapshot = () => window.__CHEMDRAFT_AGENT__!.snapshot().document;
  const command = (commandId: string) => act(async () =>
    window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } })));

  async function mount(document: ChemDraftDocument, shortcutPlatform?: "macos" | "windows") {
    await act(async () => root.render(createElement(MainWindow, {
      initialDocument: document, initialActiveToolCommandId: "tool.select", initialPaletteMode: "hidden",
      initialRulersVisible: false, initialCrosshairsVisible: false, nativePalette: true, shortcutPlatform
    })));
    page().getBoundingClientRect = () => rectFor(document);
  }

  async function grabRotate() {
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift", shiftKey: true })));
    const handle = container.querySelector("[data-selection-tilt3d-handle]")!;
    expect(handle).toBeTruthy();
    await act(async () => pointer(handle, "pointerdown", 500, 400));
  }

  // Owner decision 2 (F-undo-write-mid-drag): Copy As during the held tilt is refused, so no preview reaches
  // the clipboard; after the near-edge-on tilt is released, Copy As copies the verified Z-2-butene MOL.
  it("copies the verified Z-2-butene MOL once a near-edge-on X/Y tilt is released, and refuses Copy As while it is held", async () => {
    await mount(modeledDrawing());
    const before = snapshot();
    const paint = () => container.querySelector(".native-molecule-overlay-visual")?.innerHTML;
    const originalPaint = paint();
    await grabRotate();
    await act(async () => pointer(page(), "pointermove", 500, 400 - 89.8));
    expect(paint()).not.toBe(originalPaint);
    expect(snapshot()).toEqual(before);
    await act(async () => { await command("clipboard.copyAs.molV2000"); });
    expect(status()).toBe("Finish or cancel the current drag first");
    expect(writeClipboardText).not.toHaveBeenCalled();
    expect(snapshot()).toEqual(before);
    await act(async () => pointer(page(), "pointerup", 500, 400 - 89.8));
    expect(status()).toContain("3D rotate applied");
    await act(async () => {
      await command("clipboard.copyAs.molV2000");
      await vi.waitFor(() => expect(writeClipboardText).toHaveBeenCalledOnce());
    });
    expect(status()).toContain("Copied MOL V2000 text");
    const copied = (await ensureRdkit()).get_mol(vi.mocked(writeClipboardText).mock.calls[0][0])!;
    try { expect(copied.get_smiles!()).toBe(cis); }
    finally { copied.delete(); }
  });

  it("retains the bond-specific refusal after the X/Y rotation pointer goes up", async () => {
    await mount(modeledDrawing());
    const before = snapshot();
    await grabRotate();
    await act(async () => pointer(page(), "pointermove", 500, 310));
    await act(async () => pointer(page(), "pointerup", 500, 310));
    expect(status()).toContain("the C2=C3 double bond would lose its Z geometry");
    expect(snapshot()).toEqual(before);
  });

  it("keeps the expanded Copy As stereo for a wedged CMe bonded to F, Cl and Br", async () => {
    const original = insertNativeMolfileMolecule(createPhase4Document(), { x: 300, y: 300 },
      depictSmiles2D("C[C@@](F)(Cl)Br").molfile, "molfile-v2000");
    const full = getSelectedMolecule(original)!;
    const [methyl, center] = full.atoms.filter(atom => atom.element === "C");
    const fluorine = full.atoms.find(atom => atom.element === "F")!;
    const compact: MoleculeObject = {
      ...full,
      atoms: full.atoms.filter(atom => atom.id !== methyl.id).map(atom =>
        atom.id === center.id ? { ...atom, element: "CMe", labelLiteral: true } : atom),
      bonds: full.bonds.filter(bond => bond.fromAtomId !== methyl.id && bond.toAtomId !== methyl.id).map(bond => {
        const { bondStyle: _removed, ...display } = bond.display ?? {};
        if (bond.fromAtomId !== fluorine.id && bond.toAtomId !== fluorine.id) return { ...bond, display };
        return { ...bond, fromAtomId: center.id, toAtomId: fluorine.id, display: { ...display, bondStyle: "wedge" } };
      })
    };
    const expandedStereo = () => {
      const mol = rdkit.get_mol(analysisFacingStructure(compact).structure)!;
      try { return mol.get_smiles!(); }
      finally { mol.delete(); }
    };
    const rdkit = await ensureRdkit();
    if (expandedStereo() !== "C[C@@](F)(Cl)Br") {
      compact.bonds.find(bond => bond.fromAtomId === center.id && bond.toAtomId === fluorine.id)!.display!.bondStyle = "hashed";
    }
    compact.structure = serializeSpin3dMolfile(compact);
    const source = normalizeCommittedDocument(applyPatch(original, { op: "updateObject", objectId: full.id, changes: compact }));
    const molecule = getSelectedMolecule(source)!;
    const coords3d = (await rdkitConformerGenerator.generate3DConformer(
      { molfile: analysisFacingStructure(molecule).structure }, { seed: 42, optimize: "none" }
    )).mapping.coords3dByOriginalAtom.slice(0, molecule.atoms.length * 3);
    const modeled = attachSpin3dModelFromConformer(source, molecule.id, { coords3d, orientation });
    await mount(modeled);
    await command("clipboard.copyAs.smiles");
    await vi.waitFor(() => expect(writeClipboardText).toHaveBeenCalledWith("C[C@@](F)(Cl)Br"));
    vi.mocked(writeClipboardText).mockClear();
    await command("structure.spin3d");
    await vi.waitFor(() => expect(overlay()).toBeTruthy());
    const svg = overlay()!;
    svg.getBoundingClientRect = () => rectFor(modeled);
    await act(async () => pointer(svg, "pointerdown", 20, 20));
    expect(status()).toContain("Flattened");
    expect(overlay()).toBeNull();
    await command("clipboard.copyAs.smiles");
    await vi.waitFor(() => expect(writeClipboardText).toHaveBeenCalledWith("C[C@@](F)(Cl)Br"));

    const flattened = snapshot();
    const dewedged = getSelectedMolecule(flattened)!;
    const bonds = dewedged.bonds.map(bond => ({ ...bond, display: { ...bond.display, bondStyle: undefined } }));
    const changed = normalizeCommittedDocument(applyPatch(flattened, {
      op: "updateObject", objectId: molecule.id,
      changes: { bonds, structure: serializeSpin3dMolfile({ ...dewedged, bonds }) }
    }));
    const reference = new Spin3dStereoReference(rdkit, molecule);
    expect(() => assertSpin3dDocumentIdentity(modeled, changed, reference))
      .toThrow(/the stereocenter at CMe\d+ would lose its stereo assignment/);
  });

  it("shows Interactive 3D's instructions, not its phase name, and rotates on a drag in empty space", async () => {
    // Linux 1.2.2 B8: the status line read the raw phase "tug-ready", which hid the only text saying
    // that a drag on an atom pulls it and a drag in empty space rotates.
    const initial = modeledDrawing();
    const molecule = getSelectedMolecule(initial)!;
    const ids = molecule.atoms.map(atom => atom.id);
    const pairs: [number, number][] = molecule.bonds.map(bond => [ids.indexOf(bond.fromAtomId), ids.indexOf(bond.toAtomId)]);
    const placement = {
      centerX: molecule.atoms.reduce((sum, a) => sum + a.x, 0) / ids.length,
      centerY: molecule.atoms.reduce((sum, a) => sum + a.y, 0) / ids.length,
      scale: orientedOverlayScale(molecule.atoms, seed, pairs, quatToViewMatrix(orientation))
    };
    const requests: Engine3DRequest[] = [];
    fakeShell({ available: true, source: "bundled", logEnabled: true }, async request => {
      if (request) requests.push(request);
      const output = { stdoutLines: [] as string[] };
      if (request?.type !== "createSession") return output;
      const envelope = { protocolVersion: Engine3DProtocolVersion, sessionId: "session", requestId: request.requestId };
      output.stdoutLines.push(
        JSON.stringify({ ...envelope, type: "response", ok: true, result: { sessionId: "session" } }),
        JSON.stringify({ ...envelope, type: "event", eventType: "coordinatesChanged", reason: "embed",
          coordinateRevision: 1, coords3dByAtomId: positionMap(ids, seed) })
      );
      return output;
    });
    await mount(initial);
    await command("structure.openInteractive3d");
    const rawStatus = /tug-ready|attaching|coord rev|beginDrag|updateDrag|endDrag/;
    await vi.waitFor(() => expect(status()).toContain(`${interactive3dPhaseLabel("ready")} · `));
    expect(status()).not.toMatch(rawStatus);

    // A point inside the selection box's 14-unit margin and outside every atom's pull radius.
    const atoms = projectSpin(seed, pairs, orientation, placement).atoms;
    const pullRadius = Math.max(6, 0.5 * placement.scale * medianBondLength3d(seed, pairs));
    const clearance = (point: { x: number; y: number }) =>
      Math.min(...atoms.map(atom => Math.hypot(atom.sx - point.x, atom.sy - point.y)));
    const candidates = [0, 0.25, 0.5, 0.75, 1].flatMap(fx => [0, 0.25, 0.5, 0.75, 1].map(fy => ({
      x: molecule.x - 12 + fx * (molecule.width + 24),
      y: molecule.y - 12 + fy * (molecule.height + 24)
    })));
    const spot = candidates.reduce((best, point) => clearance(point) > clearance(best) ? point : best);
    expect(clearance(spot)).toBeGreaterThan(pullRadius);

    const svg = overlay()!;
    svg.getBoundingClientRect = () => rectFor(initial);
    const before = svg.innerHTML;
    await act(async () => {
      pointer(svg, "pointerdown", spot.x, spot.y);
      pointer(svg, "pointermove", spot.x + 40, spot.y + 25);
      pointer(svg, "pointerup", spot.x + 40, spot.y + 25);
    });
    expect(requests.map(request => request.type)).toEqual(["createSession"]);
    expect(overlay()).toBe(svg);
    expect(svg.innerHTML).not.toBe(before);
    expect(status()).toContain(`${interactive3dPhaseLabel("ready")} · `);
    expect(status()).not.toMatch(rawStatus);
    // CHEMDRAFT_ENGINE3D_LOG: the press routing reaches the shell's stderr log.
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("engine3d_sidecar_status",
      { diagnostic: expect.stringMatching(/^press 1 at .*: rotate$/) }));
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("engine3d_sidecar_status",
      { diagnostic: "release 1: rotate ended after 1 moves" }));
  });

  // Interactive 3D with a sidecar that answers every drag, a capture model in which a pointer keeps its
  // capture until the app releases it or the test takes it away, and a rotate spot and a tug atom.
  async function openTugAndRotate(platform?: "macos" | "windows", holdSettle?: Promise<void>) {
    const initial = modeledDrawing();
    const molecule = getSelectedMolecule(initial)!;
    const ids = molecule.atoms.map(atom => atom.id);
    const pairs: [number, number][] = molecule.bonds.map(bond => [ids.indexOf(bond.fromAtomId), ids.indexOf(bond.toAtomId)]);
    const placement = {
      centerX: molecule.atoms.reduce((sum, a) => sum + a.x, 0) / ids.length,
      centerY: molecule.atoms.reduce((sum, a) => sum + a.y, 0) / ids.length,
      scale: orientedOverlayScale(molecule.atoms, seed, pairs, quatToViewMatrix(orientation))
    };
    const captured = new Set<number>();
    Element.prototype.setPointerCapture = (pointerId: number) => { captured.add(pointerId); };
    Element.prototype.releasePointerCapture = (pointerId: number) => { captured.delete(pointerId); };
    Element.prototype.hasPointerCapture = (pointerId: number) => captured.has(pointerId);
    const requests: Engine3DRequest[] = [];
    let revision = 0;
    fakeShell({ available: true, source: "bundled", logEnabled: true }, async request => {
      if (request) requests.push(request);
      const output = { stdoutLines: [] as string[] };
      if (!request) return output;
      if (request.type === "endDrag" && holdSettle) await holdSettle;
      const envelope = { protocolVersion: Engine3DProtocolVersion, sessionId: "session", requestId: request.requestId };
      output.stdoutLines.push(JSON.stringify({ ...envelope, type: "response", ok: true, result: { sessionId: "session" } }));
      const reason = request.type === "createSession" ? "embed" : request.type === "updateDrag" ? "drag"
        : request.type === "endDrag" ? "settle" : undefined;
      if (reason) output.stdoutLines.push(JSON.stringify({ ...envelope, type: "event", eventType: "coordinatesChanged", reason,
        coordinateRevision: ++revision, coords3dByAtomId: positionMap(ids, seed) }));
      return output;
    });
    const diagnostics = () => vi.mocked(invoke).mock.calls
      .filter(([name]) => name === "engine3d_sidecar_status")
      .map(([, args]) => (args as { diagnostic?: string } | undefined)?.diagnostic)
      .filter((line): line is string => typeof line === "string");
    await mount(initial, platform);
    await command("structure.openInteractive3d");
    await vi.waitFor(() => expect(status()).toContain(`${interactive3dPhaseLabel("ready")} · `));

    const atoms = projectSpin(seed, pairs, orientation, placement).atoms;
    const pullRadius = Math.max(6, 0.5 * placement.scale * medianBondLength3d(seed, pairs));
    const clearance = (point: { x: number; y: number }) =>
      Math.min(...atoms.map(atom => Math.hypot(atom.sx - point.x, atom.sy - point.y)));
    const candidates = [0, 0.25, 0.5, 0.75, 1].flatMap(fx => [0, 0.25, 0.5, 0.75, 1].map(fy => ({
      x: molecule.x - 12 + fx * (molecule.width + 24),
      y: molecule.y - 12 + fy * (molecule.height + 24)
    })));
    const spot = candidates.reduce((best, point) => clearance(point) > clearance(best) ? point : best);
    expect(clearance(spot)).toBeGreaterThan(pullRadius);
    const svg = overlay()!;
    svg.getBoundingClientRect = () => rectFor(initial);
    return { ids, captured, requests, diagnostics, spot, grab: atoms[0]!, svg };
  }

  it("a tug beside a held rotation: its lost capture and its release leave the rotation to its own pointer", async () => {
    // Review of the capture-loss fix: a tug on pointer 2 beside a rotation held on pointer 1 lost its
    // capture, which cleared the tug, so pointer 2's release fell through and ended pointer 1's rotation.
    const { ids, captured, requests, diagnostics, spot, grab, svg } = await openTugAndRotate();
    const types = () => requests.map(request => request.type);
    await act(async () => pointerAs(1, svg, "pointerdown", spot.x, spot.y));
    await act(async () => {
      pointerAs(2, svg, "pointerdown", grab.sx, grab.sy);
      pointerAs(2, svg, "pointermove", grab.sx, grab.sy - 5);
    });
    await vi.waitFor(() => expect(types()).toEqual(["createSession", "beginDrag", "updateDrag"]));
    expect([...captured].sort()).toEqual([1, 2]);

    // Pointer 1 still has its capture: pointer 2's loss leaves the tug to pointer 2's release.
    captured.delete(2);
    await act(async () => pointerAs(2, svg, "lostpointercapture", grab.sx, grab.sy - 5, 0));
    expect(diagnostics().filter(line => line.startsWith("lost capture "))).toEqual([]);
    await act(async () => pointerAs(2, svg, "pointerup", grab.sx, grab.sy - 5));
    await vi.waitFor(() => expect(types()).toEqual(["createSession", "beginDrag", "updateDrag", "endDrag"]));
    await vi.waitFor(() => expect(diagnostics()).toContain(`release 2: pull of atom ${ids[0]} ended`));
    expect(diagnostics().filter(line => line.includes("rotate ended"))).toEqual([]);
    await act(async () => new Promise(resolve => setTimeout(resolve, 0)));

    // Pointer 1's own lost capture ends its rotation, so late moves and releases cannot restart or end it again.
    captured.delete(1);
    await act(async () => pointerAs(1, svg, "lostpointercapture", spot.x, spot.y, 0));
    await vi.waitFor(() => expect(diagnostics()).toContain("lost capture 1: rotate ended after 0 moves"));
    const held = svg.innerHTML;
    await act(async () => {
      pointerAs(1, svg, "pointermove", spot.x + 40, spot.y + 25);
      pointerAs(1, svg, "pointerup", spot.x + 40, spot.y + 25);
    });
    await act(async () => new Promise(resolve => requestAnimationFrame(() => resolve(undefined))));
    expect(svg.innerHTML).toBe(held);
    expect(diagnostics().filter(line => line.includes("rotate ended"))).toEqual(["lost capture 1: rotate ended after 0 moves"]);
    expect(requests).toHaveLength(4);
    expect(overlay()).toBe(svg);
    await command("edit.undo");
    expect(overlay()).toBeNull();
    expect(status()).toContain("Interactive 3D canceled");
  });

  it("a tug beside a rotation whose pointer lost its capture settles on its own lost capture and frees Undo", async () => {
    // The rotation's lost capture ends its own drag. A tug's later lost capture must still settle the tug
    // and leave Undo available once neither pointer is held.
    const { ids, captured, requests, diagnostics, spot, grab, svg } = await openTugAndRotate();
    await act(async () => pointerAs(1, svg, "pointerdown", spot.x, spot.y));
    captured.delete(1);
    await act(async () => pointerAs(1, svg, "lostpointercapture", spot.x, spot.y, 0));
    expect(diagnostics()).toContain("lost capture 1: rotate ended after 0 moves");
    await act(async () => {
      pointerAs(2, svg, "pointerdown", grab.sx, grab.sy);
      pointerAs(2, svg, "pointermove", grab.sx, grab.sy - 5);
    });
    await vi.waitFor(() => expect(requests.map(request => request.type)).toEqual(["createSession", "beginDrag", "updateDrag"]));

    captured.delete(2);
    await act(async () => pointerAs(2, svg, "lostpointercapture", grab.sx, grab.sy - 5, 0));
    await vi.waitFor(() => expect(requests.map(request => request.type))
      .toEqual(["createSession", "beginDrag", "updateDrag", "endDrag"]));
    expect(diagnostics()).toContain(`lost capture 2: pull of atom ${ids[0]} settled`);
    await act(async () => new Promise(resolve => setTimeout(resolve, 0)));
    expect(overlay()).toBe(svg);
    await command("edit.undo");
    expect(status()).not.toBe("Finish or cancel the current drag first");
    expect(status()).toContain("Interactive 3D canceled");
    expect(overlay()).toBeNull();
  });

  describe.each(["macos", "windows"] as const)("Spin 3D held rotation history on %s", platform => {
    const historyKey = async (key: "undo" | "redo") => {
      const canvas = container.querySelector<HTMLElement>(".canvas-region")!;
      canvas.focus();
      await act(async () => canvas.dispatchEvent(new KeyboardEvent("keydown", {
        key: key === "undo" ? "z" : platform === "macos" ? "z" : "y",
        shiftKey: key === "redo" && platform === "macos",
        metaKey: platform === "macos", ctrlKey: platform === "windows",
        bubbles: true, cancelable: true
      })));
    };
    const canUndoRedo = () => {
      const main = container.querySelector("main")!;
      return [main.getAttribute("data-can-undo"), main.getAttribute("data-can-redo")];
    };

    // Ledger spin3d-overlay-resize-handle-active: a press on the selection's resize corner while Spin 3D is open
    // started an ordinary 2D resize under the overlay (the hidden molecule shrank and Undo gained an entry).
    it("a press and drag on the selection's resize corner while Spin 3D is open changes nothing in 2D", async () => {
      const initial = modeledDrawing();
      await mount(initial, platform);
      expect(container.querySelector("[data-object-resize-corner='bottom-right']")).toBeTruthy();
      await command("structure.spin3d");
      await vi.waitFor(() => expect(overlay()).toBeTruthy());
      const svg = overlay()!;
      svg.getBoundingClientRect = () => rectFor(initial);
      const before = snapshot();
      const history = canUndoRedo();
      const molecule = getSelectedMolecule(initial)!;
      const corner = { x: molecule.x + molecule.width, y: molecule.y + molecule.height };
      // Whatever sits on top at the corner takes the press: a selection handle if one is shown, else the overlay.
      const target = container.querySelector("[data-object-resize-corner='bottom-right']") ?? svg;
      const dragTarget = target === svg ? svg : page();
      await act(async () => {
        pointer(target, "pointerdown", corner.x, corner.y);
        pointer(dragTarget, "pointermove", corner.x - 30, corner.y - 30);
        pointer(dragTarget, "pointermove", corner.x - 60, corner.y - 60);
        pointer(dragTarget, "pointerup", corner.x - 60, corner.y - 60);
      });
      expect(snapshot()).toEqual(before);
      expect(canUndoRedo()).toEqual(history);
      expect(overlay()).toBe(svg);
      expect(status() ?? "").not.toContain("Resized");

      await act(async () => pointer(svg, "pointerdown", 20, 20));
      expect(status()).toContain("Flattened");
      expect(overlay()).toBeNull();
    });

    it("while Spin 3D is open no selection handle is shown, and the frame and handles return after flatten and cancel", async () => {
      const initial = modeledDrawing();
      await mount(initial, platform);
      const handles = () => ({
        frame: !!container.querySelector("[data-molecule-transform-frame]"),
        resize: !!container.querySelector("[data-object-resize-corner]"),
        rotate: !!container.querySelector("[data-selection-rotate-handle]"),
        tilt: !!container.querySelector("[data-selection-tilt3d-handle]"),
        group: !!container.querySelector("[data-group-selection]")
      });
      const shown = handles();
      expect(shown.frame && shown.resize).toBe(true);
      const none = { frame: false, resize: false, rotate: false, tilt: false, group: false };

      await command("structure.spin3d");
      await vi.waitFor(() => expect(overlay()).toBeTruthy());
      expect(handles()).toEqual(none);
      overlay()!.getBoundingClientRect = () => rectFor(initial);
      await act(async () => pointer(overlay()!, "pointerdown", 20, 20));
      expect(status()).toContain("Flattened");
      expect(overlay()).toBeNull();
      expect(handles()).toEqual(shown);

      await command("structure.spin3d");
      await vi.waitFor(() => expect(overlay()).toBeTruthy());
      expect(handles()).toEqual(none);
      await act(async () => {
        document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(overlay()).toBeNull();
      expect(handles()).toEqual(shown);
    });

    // Design C (spinhandle round 4): an edit under Spin 3D lands and closes the overlay without flattening.
    // Rounds 2 and 3 refused these ("Close Spin 3D first"); round 1 hid the selection frame while Spin is open.
    const CLOSED = "Spin 3D closed without flattening: the drawing changed";
    const handles = () => ({
      frame: !!container.querySelector("[data-molecule-transform-frame]"),
      resize: !!container.querySelector("[data-object-resize-corner]")
    });

    // Item 10 of the round 4 test list: the frame and its handles come back when an edit closes Spin.
    it.each(["layout.flipHorizontal", "layout.flipVertical", "layout.rotate90"])(
      "%s while Spin 3D is open lands, closes the overlay, and the selection frame and handles return", async commandId => {
      const initial = modeledDrawing();
      await mount(initial, platform);
      const shown = handles();
      expect(shown).toEqual({ frame: true, resize: true });
      await command("structure.spin3d");
      await vi.waitFor(() => expect(overlay()).toBeTruthy());
      expect(handles()).toEqual({ frame: false, resize: false });
      const before = snapshot();
      await command(commandId);
      expect(overlay()).toBeNull();
      await act(async () => { await Promise.resolve(); });
      expect(closeStatuses()).toContain(CLOSED);
      expect(snapshot().pages).not.toEqual(before.pages);
      expect(handles()).toEqual(shown);
      await command("edit.undo");
      expect(snapshot().pages).toEqual(before.pages);
    });

    // Item 8: Rotate Molecule opens a typed entry without writing; under Spin it would open hidden (the frame is
    // hidden), so Spin closes first and the entry shows and works.
    it("Rotate Molecule while Spin 3D is open closes Spin and opens a working typed entry", async () => {
      const initial = modeledDrawing();
      await mount(initial, platform);
      await command("structure.spin3d");
      await vi.waitFor(() => expect(overlay()).toBeTruthy());
      const before = snapshot();
      await command("layout.rotateMolecule");
      expect(overlay()).toBeNull();
      await act(async () => { await Promise.resolve(); });
      // A typed entry changes nothing yet: no reason clause (round 5).
      expect(closeStatuses()).toEqual(["Spin 3D closed without flattening."]);
      expect(status()).not.toContain(CLOSED);
      const popover = container.querySelector("[data-rotation-input-popover]");
      expect(popover).not.toBeNull();
      const input = container.querySelector<HTMLInputElement>('[aria-label="Z rotation degrees"]')!;
      expect(input).not.toBeNull();
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "30");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      const previewed = snapshot();
      expect(getSelectedMolecule(previewed)!.atoms).not.toEqual(getSelectedMolecule(before)!.atoms);
      const form = container.querySelector<HTMLFormElement>("form[data-rotation-input-popover]") ?? input.form!;
      await act(async () => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
      expect(container.querySelector("[data-rotation-input-popover]")).toBeNull();
      expect(getSelectedMolecule(snapshot())!.atoms).toEqual(getSelectedMolecule(previewed)!.atoms);
      await command("edit.undo");
      expect(snapshot().pages).toEqual(before.pages);
    });

    it.each(["tug on pointer 2", "queued press on pointer 3"] as const)(
      "a rotation whose own pointer loses its capture ends even while another pointer is held (%s)", async variant => {
      // Round 3: the held-elsewhere early return left the rotation dragging, so Undo and Redo stayed refused.
      let finishSettle!: () => void;
      const holdSettle = variant === "queued press on pointer 3" ? new Promise<void>(resolve => { finishSettle = resolve; }) : undefined;
      const { ids, captured, requests, diagnostics, spot, grab, svg } = await openTugAndRotate(platform, holdSettle);
      const types = () => requests.map(request => request.type);
      await act(async () => {
        pointerAs(1, svg, "pointerdown", spot.x, spot.y);
        pointerAs(1, svg, "pointermove", spot.x + 10, spot.y + 6);
      });
      await act(async () => new Promise(resolve => requestAnimationFrame(() => resolve(undefined))));
      await act(async () => {
        pointerAs(2, svg, "pointerdown", grab.sx, grab.sy);
        pointerAs(2, svg, "pointermove", grab.sx, grab.sy - 5);
      });
      await vi.waitFor(() => expect(types()).toEqual(["createSession", "beginDrag", "updateDrag"]));
      if (variant === "queued press on pointer 3") {
        await act(async () => pointerAs(2, svg, "pointerup", grab.sx, grab.sy - 5));
        await vi.waitFor(() => expect(types()).toEqual(["createSession", "beginDrag", "updateDrag", "endDrag"]));
        await act(async () => pointerAs(3, svg, "pointerdown", grab.sx, grab.sy));
        expect(diagnostics()).toContain("press 3 queued until the last pull settles");
        expect(captured.has(3)).toBe(true);
      }
      await act(async () => new Promise(resolve => requestAnimationFrame(() => resolve(undefined))));
      const held = svg.innerHTML;

      captured.delete(1);
      await act(async () => pointerAs(1, svg, "lostpointercapture", spot.x + 10, spot.y + 6, 0));
      expect(diagnostics().filter(line => line.includes("rotate ended"))).toEqual(["lost capture 1: rotate ended after 1 moves"]);
      // The other pointer still holds its capture.
      expect(captured.has(variant === "tug on pointer 2" ? 2 : 3)).toBe(true);
      await act(async () => {
        pointerAs(1, svg, "pointermove", spot.x + 50, spot.y + 30);
        pointerAs(1, svg, "pointerup", spot.x + 50, spot.y + 30);
      });
      await act(async () => new Promise(resolve => requestAnimationFrame(() => resolve(undefined))));
      expect(svg.innerHTML).toBe(held);
      expect(diagnostics().filter(line => line.includes("rotate ended"))).toEqual(["lost capture 1: rotate ended after 1 moves"]);

      if (variant === "tug on pointer 2") {
        // The other pointer's tug is untouched and still ends on its own release.
        expect(types()).toEqual(["createSession", "beginDrag", "updateDrag"]);
        await act(async () => pointerAs(2, svg, "pointerup", grab.sx, grab.sy - 5));
        await vi.waitFor(() => expect(diagnostics()).toContain(`release 2: pull of atom ${ids[0]} ended`));
      } else {
        // The queued press is untouched: still queued, then replayed as an ordinary press after the settle.
        expect(diagnostics().filter(line => line.startsWith("lost capture 3"))).toEqual([]);
        await act(async () => pointerAs(3, svg, "pointerup", grab.sx, grab.sy));
        await act(async () => finishSettle());
        await act(async () => new Promise(resolve => setTimeout(resolve, 0)));
      }
      await act(async () => new Promise(resolve => setTimeout(resolve, 0)));
      // Interactive 3D opened with an empty history, so the Undo key has nothing to reach; the command is
      // what closes the view (as in the tug tests above). Before the fix it was refused here.
      await command("edit.undo");
      expect(overlay()).toBeNull();
      expect(status()).not.toBe("Finish or cancel the current drag first");
      expect(status()).toContain("Interactive 3D canceled");
    });

    it("a stale rotation and a tug on the same pointer: the tug's lost capture ends the rotation and settles the tug", async () => {
      // Review of #681: the rotation's capture failed and its release went elsewhere, so it stayed armed on
      // pointer 1; pointer 1 then tugged an atom. Its lost capture ended the stale rotation and returned,
      // leaving the tug armed, so Undo stayed refused until Escape.
      const { ids, captured, requests, diagnostics, spot, grab, svg } = await openTugAndRotate(platform);
      const types = () => requests.map(request => request.type);
      await act(async () => pointerAs(1, svg, "pointerdown", spot.x, spot.y));
      // The capture is gone and no lostpointercapture or release reached the app.
      captured.delete(1);
      await act(async () => {
        pointerAs(1, svg, "pointerdown", grab.sx, grab.sy);
        pointerAs(1, svg, "pointermove", grab.sx, grab.sy - 5);
      });
      await vi.waitFor(() => expect(types()).toEqual(["createSession", "beginDrag", "updateDrag"]));

      captured.delete(1);
      await act(async () => pointerAs(1, svg, "lostpointercapture", grab.sx, grab.sy - 5, 0));
      await vi.waitFor(() => expect(types()).toEqual(["createSession", "beginDrag", "updateDrag", "endDrag"]));
      expect(diagnostics()).toContain(`lost capture 1: pull of atom ${ids[0]} settled`);
      expect(diagnostics().filter(line => line.includes("rotate ended"))).toEqual(["lost capture 1: rotate ended after 0 moves"]);
      await act(async () => new Promise(resolve => setTimeout(resolve, 0)));
      await command("edit.undo");
      expect(status()).not.toBe("Finish or cancel the current drag first");
      expect(status()).toContain("Interactive 3D canceled");
      expect(overlay()).toBeNull();
    });

    it.each(["captured", "capture unavailable"] as const)("refuses Undo and Redo during the drag and restores normal history afterward (%s)", async capture => {
      const initial = modeledDrawing();
      const captured = new Set<number>();
      if (capture === "captured") {
        Element.prototype.setPointerCapture = (pointerId: number) => { captured.add(pointerId); };
        Element.prototype.releasePointerCapture = (pointerId: number) => { captured.delete(pointerId); };
        Element.prototype.hasPointerCapture = (pointerId: number) => captured.has(pointerId);
      } else {
        Element.prototype.setPointerCapture = () => { throw new Error("Pointer capture unavailable"); };
      }
      await mount(initial, platform);
      await command("page.setOrientation.landscape");
      await command("page.setOrientation.portrait");
      await command("edit.undo");
      const before = snapshot();
      expect(canUndoRedo()).toEqual(["true", "true"]);
      await command("structure.spin3d");
      await vi.waitFor(() => expect(overlay()).toBeTruthy());
      const svg = overlay()!;
      svg.getBoundingClientRect = () => rectFor(before);
      const molecule = getSelectedMolecule(initial)!;
      const start = { x: molecule.x + molecule.width / 2, y: molecule.y + molecule.height / 2 };
      await act(async () => {
        pointer(svg, "pointerdown", start.x, start.y);
        pointer(svg, "pointermove", start.x + 40, start.y + 25);
      });
      await act(async () => new Promise(resolve => requestAnimationFrame(() => resolve(undefined))));
      const heldPaint = svg.innerHTML;

      // Regression for Spin 3D rotate-drag Undo losing the held orientation and closing the overlay.
      for (const key of ["undo", "redo"] as const) {
        await historyKey(key);
        expect(status()).toBe("Finish or cancel the current drag first");
        expect(overlay()).toBe(svg);
        expect(svg.innerHTML).toBe(heldPaint);
        expect(snapshot()).toEqual(before);
        expect(canUndoRedo()).toEqual(["true", "true"]);
      }
      await command("page.setOrientation.portrait");
      expect(status()).toBe("Finish or cancel the current drag first");
      expect(overlay()).toBe(svg);
      expect(svg.innerHTML).toBe(heldPaint);
      expect(snapshot()).toEqual(before);

      await act(async () => pointer(svg, "pointerup", start.x + 40, start.y + 25));
      await historyKey("undo");
      expect(overlay()).toBeNull();
      expect(status()).toContain("Spin canceled");
      expect(snapshot()).toEqual(before);
      expect(canUndoRedo()).toEqual(["true", "true"]);

      await historyKey("undo");
      expect(status()).toBe("Undid last document change");
      expect(snapshot()).toEqual(initial);
      await historyKey("redo");
      expect(status()).toBe("Redid document change");
      expect(snapshot()).toEqual(before);
    });
  });

  it("names the view Esc and Undo close: Interactive 3D canceled, Spin canceled", async () => {
    // Linux 1.2.2 retest: Esc in Interactive 3D left the drawing unchanged but said "Spin canceled".
    const initial = modeledDrawing();
    const ids = getSelectedMolecule(initial)!.atoms.map(atom => atom.id);
    fakeShell({ available: true, source: "bundled", logEnabled: false }, async request => {
      const output = { stdoutLines: [] as string[] };
      if (request?.type !== "createSession") return output;
      const envelope = { protocolVersion: Engine3DProtocolVersion, sessionId: "session", requestId: request.requestId };
      output.stdoutLines.push(
        JSON.stringify({ ...envelope, type: "response", ok: true, result: { sessionId: "session" } }),
        JSON.stringify({ ...envelope, type: "event", eventType: "coordinatesChanged", reason: "embed",
          coordinateRevision: 1, coords3dByAtomId: positionMap(ids, seed) })
      );
      return output;
    });
    const escape = () => act(async () => {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    await mount(initial);
    const before = snapshot();

    await command("structure.openInteractive3d");
    await vi.waitFor(() => expect(status()).toContain(`${interactive3dPhaseLabel("ready")} · `));
    expect(overlay()).toBeTruthy();
    await escape();
    expect(overlay()).toBeNull();
    expect(status()).toContain("Interactive 3D canceled");
    expect(status()).not.toContain("Spin");
    expect(snapshot()).toEqual(before);

    // Undo closes Interactive 3D the same way and names it too.
    await command("structure.openInteractive3d");
    await vi.waitFor(() => expect(status()).toContain(`${interactive3dPhaseLabel("ready")} · `));
    expect(overlay()).toBeTruthy();
    await command("edit.undo");
    expect(overlay()).toBeNull();
    expect(status()).toContain("Interactive 3D canceled");
    expect(status()).not.toContain("Spin");
    expect(snapshot()).toEqual(before);

    // Spin 3D on the same molecule, after Interactive 3D has closed, keeps its own wording.
    await command("structure.spin3d");
    await vi.waitFor(() => expect(overlay()).toBeTruthy());
    await escape();
    expect(overlay()).toBeNull();
    expect(status()).toContain("Spin canceled");
    expect(status()).not.toContain("Interactive 3D");
    expect(snapshot()).toEqual(before);

    await command("structure.spin3d");
    await vi.waitFor(() => expect(overlay()).toBeTruthy());
    await command("edit.undo");
    expect(overlay()).toBeNull();
    expect(status()).toContain("Spin canceled");
    expect(status()).not.toContain("Interactive 3D");
    expect(snapshot()).toEqual(before);
  });

  // Item 11 of the spinhandle round 4 test list: Interactive 3D rides the Spin 3D overlay and follows the same
  // rule under its own name. An edit to the molecule lands and closes it without flattening; an edit elsewhere
  // leaves it open.
  describe.each(["macos", "windows"] as const)("an edit while Interactive 3D is open on %s", platform => {
    async function openInteractive3d() {
      const initial = modeledDrawing();
      const ids = getSelectedMolecule(initial)!.atoms.map(atom => atom.id);
      fakeShell({ available: true, source: "bundled", logEnabled: false }, async request => {
        const output = { stdoutLines: [] as string[] };
        if (request?.type !== "createSession") return output;
        const envelope = { protocolVersion: Engine3DProtocolVersion, sessionId: "session", requestId: request.requestId };
        output.stdoutLines.push(
          JSON.stringify({ ...envelope, type: "response", ok: true, result: { sessionId: "session" } }),
          JSON.stringify({ ...envelope, type: "event", eventType: "coordinatesChanged", reason: "embed",
            coordinateRevision: 1, coords3dByAtomId: positionMap(ids, seed) })
        );
        return output;
      });
      await mount(initial, platform);
      await command("structure.openInteractive3d");
      await vi.waitFor(() => expect(status()).toContain(`${interactive3dPhaseLabel("ready")} · `));
      expect(overlay()).toBeTruthy();
    }

    it("Flip Horizontal lands and closes Interactive 3D, named as Interactive 3D; one Undo undoes it", async () => {
      await openInteractive3d();
      const before = snapshot();
      await command("layout.flipHorizontal");
      expect(overlay()).toBeNull();
      await act(async () => { await Promise.resolve(); });
      expect(closeStatuses()).toContain("Interactive 3D closed without flattening: the drawing changed");
      expect(status()).not.toContain("Spin 3D closed");
      expect(snapshot().pages).not.toEqual(before.pages);
      await command("edit.undo");
      expect(snapshot().pages).toEqual(before.pages);
    });

    it("Page orientation (an edit that leaves the molecule) keeps Interactive 3D open", async () => {
      await openInteractive3d();
      const svg = overlay();
      const before = snapshot();
      await command("page.setOrientation.landscape");
      expect(snapshot().pages[0].width).not.toBe(before.pages[0].width);
      expect(overlay()).toBe(svg);
      expect(status()).not.toContain("closed without flattening");
    });
  });

  it.each(["outside click", "second grab", "second grab and outside click", "settle timeout",
    "grab during settle timeout", "quick grab after blocked tug"])(
    "handles %s during or after a tug's settle", async action => {
    const grabDuringTimeout = action === "grab during settle timeout";
    const settleTimesOut = action === "settle timeout" || grabDuringTimeout;
    const blockFirstTug = action === "quick grab after blocked tug";
    const initial = modeledDrawing();
    const molecule = getSelectedMolecule(initial)!;
    const ids = molecule.atoms.map(atom => atom.id);
    const pairs: [number, number][] = molecule.bonds.map(bond => [ids.indexOf(bond.fromAtomId), ids.indexOf(bond.toAtomId)]);
    const placement = {
      centerX: molecule.atoms.reduce((sum, a) => sum + a.x, 0) / ids.length,
      centerY: molecule.atoms.reduce((sum, a) => sum + a.y, 0) / ids.length,
      scale: orientedOverlayScale(molecule.atoms, seed, pairs, quatToViewMatrix(orientation))
    };
    const settled = seed.slice();
    settled[1] += 0.28;
    const flipped = seed.slice();
    flipped[1] = -flipped[1];
    const firstGrab = projectSpin(seed, pairs, orientation, placement).atoms[0];
    const secondGrab = projectSpin(settled, pairs, orientation, placement).atoms[0];
    let finishSettle!: () => void;
    let revision = 0;
    let delayedOnce = false;
    let updates = 0;
    const requests: Engine3DRequest[] = [];
    fakeShell({ available: true, source: "bundled" }, async request => {
      if (request) requests.push(request);
      const output = { stdoutLines: [] as string[] };
      if (!request) return output;
      const envelope = { protocolVersion: Engine3DProtocolVersion, sessionId: "session", requestId: request.requestId };
      output.stdoutLines.push(JSON.stringify({ ...envelope, type: "response", ok: true, result: { sessionId: "session" } }));
      const emit = (reason: "embed" | "drag" | "settle", coords: Float64Array) => output.stdoutLines.push(JSON.stringify({
        ...envelope, type: "event", eventType: "coordinatesChanged", reason,
        coordinateRevision: ++revision, coords3dByAtomId: positionMap(ids, coords)
      }));
      if (request.type === "createSession") {
        const coordinates = request.input.coords3dByAtomId;
        emit("embed", coordinates?.[ids[0]]?.y === settled[1] ? settled : seed);
      }
      if (request.type === "updateDrag") {
        if (blockFirstTug && updates++ === 0) {
          emit("drag", flipped);
          emit("drag", flipped);
        } else {
          emit("drag", settleTimesOut ? settled : seed);
        }
      }
      if (request.type === "dispose" && settleTimesOut) emit("settle", seed);
      if (request.type === "endDrag") {
        if (!delayedOnce) {
          delayedOnce = true;
          if (settleTimesOut) return output;
          if (!blockFirstTug) await new Promise<void>(resolve => { finishSettle = resolve; });
        }
        emit("settle", settled);
      }
      return output;
    });
    await mount(initial);
    await command("structure.openInteractive3d");
    await vi.waitFor(() => expect(status()).toContain(interactive3dPhaseLabel("ready")));
    const svg = overlay()!;
    svg.getBoundingClientRect = () => rectFor(initial);
    await act(async () => {
      pointer(svg, "pointerdown", firstGrab.sx, firstGrab.sy);
      pointer(svg, "pointermove", firstGrab.sx, firstGrab.sy - 5);
      pointer(svg, "pointerup", firstGrab.sx, firstGrab.sy - 5);
    });
    if (blockFirstTug) {
      expect(status()).toContain("would change its Z geometry");
      // The release ends the blocked drag on the session: it restarts from the last valid frame, then
      // ends the drag there, and the window takes the settle.
      expect(requests.map(request => request.type)).toEqual(["createSession", "beginDrag", "updateDrag",
        "createSession", "beginDrag", "endDrag"]);
      expect(requests[3]).toMatchObject({ type: "createSession", input: { coords3dByAtomId: positionMap(ids, seed) } });
      // A quick grab after it is a gesture of its own, on the atom where the settle put it.
      await act(async () => {
        pointer(svg, "pointerdown", secondGrab.sx, secondGrab.sy);
        pointer(svg, "pointermove", secondGrab.sx, secondGrab.sy - 4);
        pointer(svg, "pointerup", secondGrab.sx, secondGrab.sy - 4);
      });
      expect(requests.slice(6).map(request => request.type)).toEqual(["beginDrag", "updateDrag", "endDrag"]);
      const update = requests[7];
      expect(update).toMatchObject({ type: "updateDrag", atomId: ids[0] });
      if (update.type === "updateDrag") expect(update.target.y).toBeCloseTo(settled[1] + 4 / placement.scale);
      return;
    }
    expect(requests.map(request => request.type)).toEqual(["createSession", "beginDrag", "updateDrag", "endDrag"]);
    if (settleTimesOut) {
      if (grabDuringTimeout) {
        await act(async () => {
          pointer(svg, "pointerdown", secondGrab.sx, secondGrab.sy);
          pointer(svg, "pointermove", secondGrab.sx + 28, secondGrab.sy - 18);
          pointer(svg, "pointerup", secondGrab.sx + 28, secondGrab.sy - 18);
        });
        expect(requests).toHaveLength(4);
      }
      await act(async () => {
        await vi.waitFor(() => expect(requests.at(-1)?.type).toBe("dispose"), { timeout: 3500 });
      });
      expect(requests.map(request => request.type)).toEqual(["createSession", "beginDrag", "updateDrag", "endDrag", "dispose"]);
      expect.soft(status()).toContain("timed out settling the tug");
      expect(overlay()).toBe(svg);
      if (grabDuringTimeout) {
        await act(async () => pointer(svg, "pointerdown", 20, 20));
        await vi.waitFor(() => expect(overlay()).toBeNull());
        const flattened = getSelectedMolecule(snapshot())!;
        const model = validSpin3dModelFor(flattened)!;
        expect(model.orientation).toEqual(orientation);
        expect(spin3dModelCoordsForMolecule(model, flattened)).toEqual(settled);
        return;
      }
      await command("structure.openInteractive3d");
      await vi.waitFor(() => expect(status()).toContain(interactive3dPhaseLabel("ready")));
      const creates = requests.filter(request => request.type === "createSession");
      expect(creates).toHaveLength(2);
      expect(creates[1].input.coords3dByAtomId).toEqual(positionMap(ids, settled));
      await act(async () => {
        pointer(svg, "pointerdown", secondGrab.sx, secondGrab.sy);
        pointer(svg, "pointerup", secondGrab.sx, secondGrab.sy);
      });
      expect(requests.slice(-2).map(request => request.type)).toEqual(["beginDrag", "endDrag"]);
      return;
    }
    const before = snapshot();
    await act(async () => {
      if (action === "outside click") {
        pointer(svg, "pointerdown", 20, 20);
        pointer(svg, "pointerup", 20, 20);
      } else {
        pointer(svg, "pointerdown", secondGrab.sx, secondGrab.sy);
        pointer(svg, "pointermove", secondGrab.sx, secondGrab.sy - 4);
        pointer(svg, "pointerup", secondGrab.sx, secondGrab.sy - 4);
        pointer(svg, "pointermove", secondGrab.sx, secondGrab.sy - 25, 0);
        if (action === "second grab and outside click") {
          pointer(svg, "pointerdown", 20, 20);
          pointer(svg, "pointerup", 20, 20);
        }
      }
    });
    expect(snapshot()).toEqual(before);
    expect(requests).toHaveLength(4);
    await act(async () => finishSettle());
    if (action === "outside click") {
      await vi.waitFor(() => expect(overlay()).toBeNull());
      const flattened = getSelectedMolecule(snapshot())!;
      expect(spin3dModelCoordsForMolecule(validSpin3dModelFor(flattened)!, flattened)).toEqual(settled);
    } else {
      expect(requests.slice(0, 7).map(request => request.type)).toEqual([
        "createSession", "beginDrag", "updateDrag", "endDrag", "beginDrag", "updateDrag", "endDrag"
      ]);
      const secondUpdate = requests[5];
      expect(secondUpdate).toMatchObject({ type: "updateDrag", atomId: ids[0] });
      if (secondUpdate.type === "updateDrag") expect(secondUpdate.target.y).toBeCloseTo(settled[1] + 4 / placement.scale);
      if (action === "second grab and outside click") {
        await vi.waitFor(() => expect(overlay()).toBeNull());
        const flattened = getSelectedMolecule(snapshot())!;
        expect(spin3dModelCoordsForMolecule(validSpin3dModelFor(flattened)!, flattened)).toEqual(settled);
      }
    }
  });

  it.each(["held tug", "queued press released before the loss", "queued press that loses its capture",
    "queued press that loses its capture, then a released press", "released head and a lost tail on other pointers"])(
    "a lost capture settles a %s or counts as its release", async action => {
    const initial = modeledDrawing();
    const molecule = getSelectedMolecule(initial)!;
    const ids = molecule.atoms.map(atom => atom.id);
    const pairs: [number, number][] = molecule.bonds.map(bond => [ids.indexOf(bond.fromAtomId), ids.indexOf(bond.toAtomId)]);
    const placement = {
      centerX: molecule.atoms.reduce((sum, a) => sum + a.x, 0) / ids.length,
      centerY: molecule.atoms.reduce((sum, a) => sum + a.y, 0) / ids.length,
      scale: orientedOverlayScale(molecule.atoms, seed, pairs, quatToViewMatrix(orientation))
    };
    const settled = seed.slice();
    settled[1] += 0.28;
    const firstGrab = projectSpin(seed, pairs, orientation, placement).atoms[0];
    const secondGrab = projectSpin(settled, pairs, orientation, placement).atoms[0];
    const queued = action !== "held tug";
    let finishSettle!: () => void;
    let revision = 0;
    let delayedOnce = false;
    const requests: Engine3DRequest[] = [];
    fakeShell({ available: true, source: "bundled", logEnabled: true }, async request => {
      if (request) requests.push(request);
      const output = { stdoutLines: [] as string[] };
      if (!request) return output;
      const envelope = { protocolVersion: Engine3DProtocolVersion, sessionId: "session", requestId: request.requestId };
      output.stdoutLines.push(JSON.stringify({ ...envelope, type: "response", ok: true, result: { sessionId: "session" } }));
      const emit = (reason: "embed" | "drag" | "settle", coords: Float64Array) => output.stdoutLines.push(JSON.stringify({
        ...envelope, type: "event", eventType: "coordinatesChanged", reason,
        coordinateRevision: ++revision, coords3dByAtomId: positionMap(ids, coords)
      }));
      if (request.type === "createSession") {
        const coordinates = request.input.coords3dByAtomId;
        emit("embed", coordinates?.[ids[0]]?.y === settled[1] ? settled : seed);
      }
      if (request.type === "updateDrag") emit("drag", seed);
      if (request.type === "endDrag") {
        if (!delayedOnce) {
          delayedOnce = true;
          if (queued) await new Promise<void>(resolve => { finishSettle = resolve; });
        }
        emit("settle", settled);
      }
      return output;
    });
    const types = () => requests.map(request => request.type);
    const endDrags = () => requests.filter(request => request.type === "endDrag");
    const diagnostics = () => vi.mocked(invoke).mock.calls
      .filter(([name]) => name === "engine3d_sidecar_status")
      .map(([, args]) => (args as { diagnostic?: string } | undefined)?.diagnostic)
      .filter((line): line is string => typeof line === "string");
    const canUndoRedo = () => {
      const main = container.querySelector("main")!;
      return [main.getAttribute("data-can-undo"), main.getAttribute("data-can-redo")];
    };
    const expectUpdate = (request: Engine3DRequest, target: [number, number, number]) => {
      expect(request).toMatchObject({ type: "updateDrag", atomId: ids[0] });
      if (request.type !== "updateDrag") return;
      expect(request.target.x).toBeCloseTo(target[0]);
      expect(request.target.y).toBeCloseTo(target[1]);
      expect(request.target.z).toBeCloseTo(target[2]);
    };
    const settledTypes = ["createSession", "beginDrag", "updateDrag", "endDrag", "beginDrag", "updateDrag", "endDrag"];
    const open = async () => {
      await command("structure.openInteractive3d");
      await vi.waitFor(() => expect(status()).toContain(interactive3dPhaseLabel("ready")));
      const element = overlay()!;
      element.getBoundingClientRect = () => rectFor(initial);
      return element;
    };
    const finishUndo = async () => {
      await command("edit.undo");
      expect(overlay()).toBeNull();
      expect(status()).toContain("Interactive 3D canceled");
      expect(snapshot()).toEqual(before);
      expect(canUndoRedo()).toEqual(["false", "false"]);
    };

    await mount(initial);
    const before = snapshot();
    expect(canUndoRedo()).toEqual(["false", "false"]);
    const svg = await open();

    if (action === "held tug") {
      await act(async () => {
        pointer(svg, "pointerdown", firstGrab.sx, firstGrab.sy);
        pointer(svg, "pointermove", firstGrab.sx, firstGrab.sy - 5);
      });
      await vi.waitFor(() => expect(types()).toEqual(["createSession", "beginDrag", "updateDrag"]));
      await act(async () => pointer(svg, "lostpointercapture", firstGrab.sx, firstGrab.sy - 5, 0));
      await vi.waitFor(() => expect(types()).toEqual(["createSession", "beginDrag", "updateDrag", "endDrag"]));
      expect(requests[3]).toMatchObject({ type: "endDrag", atomId: ids[0], cancelled: false });
      await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("engine3d_sidecar_status",
        { diagnostic: `lost capture 1: pull of atom ${ids[0]} settled` }));
      // No pointerup yet: the settled pull no longer blocks Undo.
      await finishUndo();

      // A fresh held tug: a pointerup after the loss ends nothing a second time.
      const svg2 = await open();
      await act(async () => {
        pointer(svg2, "pointerdown", firstGrab.sx, firstGrab.sy);
        pointer(svg2, "pointermove", firstGrab.sx, firstGrab.sy - 5);
      });
      await act(async () => pointer(svg2, "lostpointercapture", firstGrab.sx, firstGrab.sy - 5, 0));
      await vi.waitFor(() => expect(endDrags()).toHaveLength(2));
      await act(async () => pointer(svg2, "pointerup", firstGrab.sx, firstGrab.sy - 5));
      expect(endDrags()).toHaveLength(2);
      expect(overlay()).toBe(svg2);
      expect(invoke).not.toHaveBeenCalledWith("engine3d_sidecar_status",
        { diagnostic: `release 1: pull of atom ${ids[0]} ended` });
      await finishUndo();
      return;
    }

    await act(async () => {
      pointer(svg, "pointerdown", firstGrab.sx, firstGrab.sy);
      pointer(svg, "pointermove", firstGrab.sx, firstGrab.sy - 5);
      pointer(svg, "pointerup", firstGrab.sx, firstGrab.sy - 5);
    });
    expect(requests).toHaveLength(4);
    const secondTarget: [number, number, number] = [settled[0], settled[1] + 4 / placement.scale, settled[2]];

    if (action === "queued press released before the loss") {
      await act(async () => {
        pointer(svg, "pointerdown", secondGrab.sx, secondGrab.sy);
        pointer(svg, "pointermove", secondGrab.sx, secondGrab.sy - 4);
        pointer(svg, "pointerup", secondGrab.sx, secondGrab.sy - 4);
        pointer(svg, "lostpointercapture", secondGrab.sx, secondGrab.sy - 4, 0);
      });
      expect(requests).toHaveLength(4);
      await act(async () => finishSettle());
      await vi.waitFor(() => expect(types().slice(0, 7)).toEqual(settledTypes));
      expectUpdate(requests[5], secondTarget);
    } else if (action === "queued press that loses its capture" ||
      action === "queued press that loses its capture, then a released press") {
      await act(async () => {
        pointer(svg, "pointerdown", secondGrab.sx, secondGrab.sy);
        pointer(svg, "pointermove", secondGrab.sx, secondGrab.sy - 4);
        pointer(svg, "lostpointercapture", secondGrab.sx, secondGrab.sy - 4, 0);
      });
      expect(requests).toHaveLength(4);
      const third = action !== "queued press that loses its capture";
      if (third) {
        await act(async () => {
          pointer(svg, "pointerdown", secondGrab.sx, secondGrab.sy);
          pointer(svg, "pointermove", secondGrab.sx, secondGrab.sy - 4);
          pointer(svg, "pointerup", secondGrab.sx, secondGrab.sy - 4);
        });
        expect(requests).toHaveLength(4);
      }
      await act(async () => finishSettle());
      await vi.waitFor(() => expect(types().slice(0, third ? 10 : 7)).toEqual(
        third ? [...settledTypes, "beginDrag", "updateDrag", "endDrag"] : settledTypes));
      expectUpdate(requests[5], secondTarget);
      if (third) expectUpdate(requests[8], secondTarget);
      expect(invoke).toHaveBeenCalledWith("engine3d_sidecar_status", { diagnostic: "lost capture 1: queued press released" });
      const count = requests.length;
      await act(async () => pointer(svg, "pointerup", secondGrab.sx, secondGrab.sy - 4));
      expect(requests).toHaveLength(count);
    } else {
      await act(async () => {
        pointerAs(2, svg, "pointerdown", secondGrab.sx, secondGrab.sy);
        pointerAs(2, svg, "pointermove", secondGrab.sx, secondGrab.sy - 4);
        pointerAs(2, svg, "pointerup", secondGrab.sx, secondGrab.sy - 4);
        pointerAs(3, svg, "pointerdown", secondGrab.sx, secondGrab.sy);
        pointerAs(3, svg, "pointermove", secondGrab.sx, secondGrab.sy - 8);
      });
      await act(async () => pointerAs(4, svg, "lostpointercapture", secondGrab.sx, secondGrab.sy - 8, 0));
      expect(requests).toHaveLength(4);
      expect(diagnostics().filter(line => line.startsWith("lost capture "))).toEqual([]);
      await act(async () => pointerAs(3, svg, "lostpointercapture", secondGrab.sx, secondGrab.sy - 8, 0));
      expect(requests).toHaveLength(4);
      await act(async () => finishSettle());
      await vi.waitFor(() => expect(types()).toEqual([...settledTypes, "beginDrag", "updateDrag", "endDrag"]));
      for (const request of requests) {
        if (request.type === "beginDrag" || request.type === "endDrag") expect(request.atomId).toBe(ids[0]);
      }
      expectUpdate(requests[2], [seed[0], seed[1] + 5 / placement.scale, seed[2]]);
      expectUpdate(requests[5], secondTarget);
      expectUpdate(requests[8], [settled[0], settled[1] + 8 / placement.scale, settled[2]]);
      expect(diagnostics().filter(line => line.startsWith("lost capture "))).toEqual(["lost capture 3: queued press released"]);
    }
    await finishUndo();
  });

  describe("Interactive 3D sessions today", () => {
    // What each way of leaving Interactive 3D does to its helper session now, recorded per session as
    // `start`, `send <type>` and `stop` (polls left out). Any later transport must give the same.
    const activeTabId = () => container.querySelector('.document-tab[data-active="true"]')?.getAttribute("data-document-tab-id");
    const escape = () => act(async () => {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    /**
     * Wait until the transport has answered every call made, then let every promise job queued behind
     * those replies run (a zero-delay task runs only after all of them): a second close chained
     * behind the first would have made its first call by then. No fixed time passes.
     */
    async function drained(transport: ReturnType<typeof helper>) {
      await vi.waitFor(() => expect(transport.pendingCalls()).toBe(0));
      await act(async () => new Promise(resolve => setTimeout(resolve, 0)));
      expect(transport.pendingCalls()).toBe(0);
    }

    /** The session's log reaches `log`, and nothing more is sent once the transport has drained. */
    async function sessionEnds(transport: ReturnType<typeof helper>, session: string, log: string[]) {
      await vi.waitFor(() => expect(transport.sessionLog(session)).toEqual(log));
      await drained(transport);
      expect(transport.sessionLog(session)).toEqual(log);
    }

    function helper(options?: Engine3dTestTransportOptions) {
      const ids = getSelectedMolecule(modeledDrawing())!.atoms.map(atom => atom.id);
      return fakeShell({ available: true, source: "bundled", logEnabled: false }, request => {
        if (!request) return [];
        const envelope = { protocolVersion: Engine3DProtocolVersion, sessionId: "session", requestId: request.requestId };
        const lines = [JSON.stringify({ ...envelope, type: "response", ok: true, result: { sessionId: "session" } })];
        if (request.type === "createSession") lines.push(JSON.stringify({ ...envelope, type: "event",
          eventType: "coordinatesChanged", reason: "embed", coordinateRevision: 1, coords3dByAtomId: positionMap(ids, seed) }));
        return lines;
      }, options);
    }

    async function openInteractive3d(transport: ReturnType<typeof helper>) {
      const started = transport.sessionIds().length;
      await command("structure.openInteractive3d");
      await vi.waitFor(() => expect(status()).toContain(`${interactive3dPhaseLabel("ready")} · `));
      expect(overlay()).toBeTruthy();
      const ids = transport.sessionIds();
      expect(ids).toHaveLength(started + 1);
      return ids.at(-1)!;
    }

    it("a tab switch disposes and stops the session of the tab it leaves", async () => {
      const transport = helper();
      await mount(modeledDrawing());
      expect(activeTabId()).toBe("initial");
      const session = await openInteractive3d(transport);
      expect(transport.sessionLog(session)).toEqual(["start"]);
      await command("document.new");
      expect(activeTabId()).not.toBe("initial");
      await sessionEnds(transport, session, ["start", "send dispose", "stop"]);
      expect(transport.sessionIds()).toEqual([session]);
    });

    it("closing the tab of a live session disposes and stops it exactly once", async () => {
      const transport = helper();
      await mount(modeledDrawing());
      // The spare tab comes first: opening before it would let that first tab switch end the session.
      await command("document.new");
      const spare = activeTabId();
      expect(spare).not.toBe("initial");
      await command(activateDocumentTabCommandId("initial"));
      expect(activeTabId()).toBe("initial");
      const session = await openInteractive3d(transport);
      expect(transport.sessionLog(session)).toEqual(["start"]);
      await command(closeDocumentTabCommandId("initial"));
      expect(container.querySelector('.document-tab[data-document-tab-id="initial"]')).toBeNull();
      expect(activeTabId()).toBe(spare);
      await sessionEnds(transport, session, ["start", "send dispose", "stop"]);
      expect(transport.sessionIds()).toEqual([session]);
    });

    it("unmounting the window disposes and stops its open session", async () => {
      const transport = helper();
      await mount(modeledDrawing());
      const session = await openInteractive3d(transport);
      await act(async () => root.unmount());
      await sessionEnds(transport, session, ["start", "send dispose", "stop"]);
    });

    it("a second open on the same molecule starts nothing and stops nothing", async () => {
      const transport = helper();
      await mount(modeledDrawing());
      const session = await openInteractive3d(transport);
      const svg = overlay();
      const statusReads = () => vi.mocked(invoke).mock.calls.filter(([name]) => name === "engine3d_sidecar_status").length;
      const reads = statusReads();
      await command("structure.openInteractive3d");
      // The second open has read the shell's status and armed the attach, which finds the session open.
      await vi.waitFor(() => expect(statusReads()).toBe(reads + 1));
      await drained(transport);
      expect(transport.sessionIds()).toEqual([session]);
      expect(transport.sessionLog(session)).toEqual(["start"]);
      expect(overlay()).toBe(svg);
    });

    it("Esc while the start is unanswered closes the view, and the session is stopped (no dispose) once it answers", async () => {
      const transport = helper({ holdStart: true });
      const initial = modeledDrawing();
      await mount(initial);
      const before = snapshot();
      await command("structure.openInteractive3d");
      await vi.waitFor(() => expect(transport.heldStarts()).toBe(1));
      expect(overlay()).toBeTruthy();
      const [session] = transport.sessionIds();
      await escape();
      expect(overlay()).toBeNull();
      expect(status()).toContain("Interactive 3D canceled");
      expect(transport.sessionLog(session)).toEqual(["start"]);
      await act(async () => transport.releaseStart());
      await sessionEnds(transport, session, ["start", "stop"]);
      expect(status()).toContain("Interactive 3D canceled");
      expect(overlay()).toBeNull();
      expect(snapshot()).toEqual(before);
    });
  });
});
