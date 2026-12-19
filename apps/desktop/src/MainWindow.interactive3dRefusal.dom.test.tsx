// @vitest-environment jsdom
// A flatten the commit chemistry guard refuses is never refused silently (AGENTS.md section 7): while
// Interactive 3D is open its workspace status is drawn ahead of the plain status, so the refusal must be
// shown there too, and in Spin 3D it stays visible. The message is the refusal's own text, it leaves the
// document as it was, and it is gone once a later commit succeeds. With no overlay open a refusal shows on
// the plain status line as before.
import { invoke } from "@tauri-apps/api/core";
import type { ChemDraftDocument } from "@chemdraft/chem-core";
import { Engine3DProtocolVersion } from "@chemdraft/engine3d-api";
import { depictSmiles2D } from "@chemdraft/ocl-adapter";
import { ensureRdkit, resetRdkitForTesting, setRdkitModuleLoader } from "@chemdraft/rdkit-adapter";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MainWindow } from "./MainWindow";
import { chemistryRefusalStatus } from "./commitChemistryGuard";
import { analysisFacingStructure, attachSpin3dModelFromConformer, createPhase4Document, getSelectedMolecule,
  insertNativeMolfileMolecule } from "./documentWorkflow";
import { setEngine3dTransportForTesting } from "./engine3dSidecar";
import { createEngine3dTestTransport } from "./engine3dTestTransport";
import { interactive3dPhaseLabel } from "./interactive3dStatus";
import { quatFromAxisAngle } from "./interaction/rotation3d";
import { installDomRdkitLoader } from "./testSupport/rdkitIdentity";
import { DOM_COMMAND_EVENT } from "./window-manager";

// Arms a refusal of every chemistry-preserving commit, as the commit funnel's guard would report one
// (a false E/Z refusal of a flatten, for example).
const refusePreserve = vi.hoisted(() => ({ armed: false, message: "Test refusal: the E/Z geometry of bond b1 would change" }));
vi.mock("./commitChemistryGuard", async original => {
  const actual = await original<typeof import("./commitChemistryGuard")>();
  return {
    ...actual,
    policyChemistryRefusals: (...args: Parameters<typeof actual.policyChemistryRefusals>) =>
      refusePreserve.armed && args[0].kind === "preserve" ? [refusePreserve.message] : actual.policyChemistryRefusals(...args)
  };
});
vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("@tauri-apps/api/core", async original => ({ ...await original<typeof import("@tauri-apps/api/core")>(), invoke: vi.fn() }));
// The mocked invoke stands in for the desktop shell, so keep Interactive 3D as the desktop build does.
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
const refusalText = () => chemistryRefusalStatus([refusePreserve.message]);

beforeAll(async () => {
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

function pointer(target: Element, type: string, x: number, y: number) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0,
    buttons: type === "pointerup" ? 0 : 1, clientX: x, clientY: y });
  Object.defineProperties(event, { pointerId: { value: 1 }, isPrimary: { value: true }, pointerType: { value: "mouse" } });
  target.dispatchEvent(event);
}

function rectFor(document: ChemDraftDocument): DOMRect {
  const { width, height } = document.pages[0];
  return { x: 0, y: 0, left: 0, top: 0, width, height, right: width, bottom: height, toJSON: () => ({}) };
}

/** Canonical SMILES (through RDKit), drawn elements as a formula, and atom and bond counts of the one molecule. */
async function chemistryOf(document: ChemDraftDocument) {
  const rdkit = await ensureRdkit();
  const molecule = getSelectedMolecule(document) ??
    document.pages[0].objects.find(object => object.type === "molecule");
  if (!molecule || molecule.type !== "molecule") throw new Error("no molecule");
  const mol = rdkit.get_mol(analysisFacingStructure(molecule).structure)!;
  try {
    const counts = new Map<string, number>();
    for (const atom of molecule.atoms) counts.set(atom.element, (counts.get(atom.element) ?? 0) + 1);
    const formula = [...counts.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([element, n]) => `${element}${n}`).join("");
    return { smiles: mol.get_smiles!(), formula, atoms: molecule.atoms.length, bonds: molecule.bonds.length };
  } finally { mol.delete(); }
}

describe("a refused commit while Spin 3D or Interactive 3D is open", () => {
  let container: HTMLDivElement;
  let root: Root;
  const captureMethods = {
    set: Element.prototype.setPointerCapture, release: Element.prototype.releasePointerCapture,
    has: Element.prototype.hasPointerCapture
  };
  let actEnvironment: { had: boolean; value?: boolean };
  beforeEach(() => {
    refusePreserve.armed = false;
    actEnvironment = { had: "IS_REACT_ACT_ENVIRONMENT" in globalThis, value: (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT };
    (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    Element.prototype.setPointerCapture = () => {};
    Element.prototype.releasePointerCapture = () => {};
    Element.prototype.hasPointerCapture = () => false;
    vi.mocked(invoke).mockReset();
    window.history.replaceState(null, "", "/?agentBridge=1");
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    refusePreserve.armed = false;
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

  async function mount(document: ChemDraftDocument, shortcutPlatform?: "macos" | "windows") {
    await act(async () => root.render(createElement(MainWindow, {
      initialDocument: document, initialActiveToolCommandId: "tool.select", initialPaletteMode: "hidden",
      initialRulersVisible: false, initialCrosshairsVisible: false, nativePalette: true, shortcutPlatform
    })));
    page().getBoundingClientRect = () => rectFor(document);
  }

  async function openInteractive3d(initial: ChemDraftDocument, platform?: "macos" | "windows") {
    const ids = getSelectedMolecule(initial)!.atoms.map(atom => atom.id);
    vi.mocked(invoke).mockImplementation(async name => name === "engine3d_status"
      ? { available: true, source: "bundled", logEnabled: false } : undefined);
    setEngine3dTransportForTesting(createEngine3dTestTransport(request => {
      const output = { stdoutLines: [] as string[] };
      if (request?.type !== "createSession") return output;
      const envelope = { protocolVersion: Engine3DProtocolVersion, sessionId: "session", requestId: request.requestId };
      output.stdoutLines.push(
        JSON.stringify({ ...envelope, type: "response", ok: true, result: { sessionId: "session" } }),
        JSON.stringify({ ...envelope, type: "event", eventType: "coordinatesChanged", reason: "embed",
          coordinateRevision: 1, coords3dByAtomId: positionMap(ids, seed) })
      );
      return output;
    }));
    await mount(initial, platform);
    await command("structure.openInteractive3d");
    await vi.waitFor(() => expect(status()).toContain(`${interactive3dPhaseLabel("ready")} · `));
    expect(overlay()).toBeTruthy();
  }

  /** A press and release outside the molecule: the click that commits the flatten. */
  async function clickOutside(initial: ChemDraftDocument) {
    const svg = overlay()!;
    svg.getBoundingClientRect = () => rectFor(initial);
    await act(async () => {
      pointer(svg, "pointerdown", 20, 20);
      pointer(svg, "pointerup", 20, 20);
    });
  }

  describe.each(["macos", "windows"] as const)("Interactive 3D on %s", platform => {
    it("shows the refusal's own text in the workspace status, leaves the document as it was, and a later flatten clears it", async () => {
      const initial = modeledDrawing();
      await openInteractive3d(initial, platform);
      const before = snapshot();
      const chemistryBefore = await chemistryOf(before);
      expect(chemistryBefore.smiles).toBe(cis);

      refusePreserve.armed = true;
      await clickOutside(initial);
      await vi.waitFor(() => expect(status()).toBe(refusalText()));
      // The workspace stays open for a retry, and its status area carries the refusal, not its own phase.
      expect(overlay()).toBeTruthy();
      expect(status()).not.toContain(interactive3dPhaseLabel("ready"));
      expect(container.querySelector("[data-status-message]")!.getAttribute("title")).toBe(refusalText());
      // A settled microtask (the plain status re-set) does not take it away.
      await act(async () => { await Promise.resolve(); });
      expect(status()).toBe(refusalText());
      expect(snapshot()).toEqual(before);
      expect(await chemistryOf(snapshot())).toEqual(chemistryBefore);

      refusePreserve.armed = false;
      await clickOutside(initial);
      await vi.waitFor(() => expect(overlay()).toBeNull());
      expect(status()).toContain("Flattened");
      expect(status()).not.toContain(refusalText());
      expect(snapshot()).not.toEqual(before);
      const flattened = await chemistryOf(snapshot());
      expect(flattened).toEqual(chemistryBefore);
    });

    it("a later successful commit that keeps Interactive 3D open clears the refusal", async () => {
      const initial = modeledDrawing();
      await openInteractive3d(initial, platform);
      const before = snapshot();
      refusePreserve.armed = true;
      await clickOutside(initial);
      await vi.waitFor(() => expect(status()).toBe(refusalText()));
      const svg = overlay();

      refusePreserve.armed = false;
      await command("page.setOrientation.landscape");
      expect(snapshot().pages[0].width).not.toBe(before.pages[0].width);
      expect(overlay()).toBe(svg);
      await act(async () => { await Promise.resolve(); });
      expect(status()).not.toContain(refusalText());
      expect(status()).toContain(`${interactive3dPhaseLabel("ready")} · `);
    });

    it("closing the workspace with Esc clears the refusal", async () => {
      const initial = modeledDrawing();
      await openInteractive3d(initial, platform);
      refusePreserve.armed = true;
      await clickOutside(initial);
      await vi.waitFor(() => expect(status()).toBe(refusalText()));
      refusePreserve.armed = false;
      await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
      await vi.waitFor(() => expect(overlay()).toBeNull());
      expect(status()).not.toContain(refusalText());
    });
  });

  it("Spin 3D: the refusal is visible, the document unchanged, and a later flatten clears it", async () => {
    const initial = modeledDrawing();
    await mount(initial);
    const before = snapshot();
    const chemistryBefore = await chemistryOf(before);
    await command("structure.spin3d");
    await vi.waitFor(() => expect(overlay()).toBeTruthy());

    refusePreserve.armed = true;
    await clickOutside(initial);
    await vi.waitFor(() => expect(status()).toBe(refusalText()));
    await act(async () => { await Promise.resolve(); });
    expect(status()).toBe(refusalText());
    expect(overlay()).toBeTruthy();
    expect(snapshot()).toEqual(before);

    refusePreserve.armed = false;
    await clickOutside(initial);
    await vi.waitFor(() => expect(overlay()).toBeNull());
    expect(status()).toContain("Flattened");
    expect(status()).not.toContain(refusalText());
    expect(await chemistryOf(snapshot())).toEqual(chemistryBefore);
  });

  it("with no overlay open, a refusal shows on the plain status line as before", async () => {
    const initial = modeledDrawing();
    await mount(initial);
    const before = snapshot();
    refusePreserve.armed = true;
    await command("page.setOrientation.landscape");
    await act(async () => { await Promise.resolve(); });
    expect(overlay()).toBeNull();
    expect(status()).toBe(refusalText());
    expect(snapshot()).toEqual(before);

    // The next successful commit replaces it with its own status, as before.
    refusePreserve.armed = false;
    await command("page.setOrientation.landscape");
    await act(async () => { await Promise.resolve(); });
    expect(snapshot().pages[0].width).not.toBe(before.pages[0].width);
    expect(status()).not.toBe(refusalText());
  });
});
