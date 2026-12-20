// @vitest-environment jsdom
// A flatten the commit chemistry guard refuses is never refused silently (AGENTS.md section 7): while
// Interactive 3D is open its workspace status is drawn ahead of the plain status, so the refusal must be
// shown there too, and in Spin 3D it stays visible. The message is the refusal's own text, it leaves the
// document as it was, and it is gone once a later commit succeeds. With no overlay open a refusal shows on
// the plain status line as before.
//
// Interactive 3D that cannot open is never silent either: it opens Spin 3D's conformer first, and when the
// stereo check refuses that conformer (R4 on the Mac mini: the engine placed a typed alkene's groups the other
// way round) the status names the view asked for ("Couldn't open Interactive 3D: …"; Spin 3D keeps "Couldn't open
// Spin 3D: …") and what would change, nothing opens, no engine session starts and the document
// stays as it was. The later blocks drive that with an opt-in conformer worker; the tests above keep the real one.
// Every other refusal on that path names Interactive 3D too (a conformer the engine could not generate, an
// unknown-order bond), and a molecule past V2000's 999 atoms or bonds is declined by both views up front, before
// any conformer request, with the V2000 limit in the words Spin 3D used before the engine molfile could go V3000 (Interactive 3D
// says it in plain words, without the file-format name).
import { readFileSync } from "node:fs";
import { invoke } from "@tauri-apps/api/core";
import { admitParsedDocument, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import type { Generate3DConformerResult } from "@chemdraft/chemistry-adapter";
import { Engine3DProtocolVersion } from "@chemdraft/engine3d-api";
import { depictSmiles2D } from "@chemdraft/ocl-adapter";
import { ensureRdkit, resetRdkitForTesting, setRdkitModuleLoader } from "@chemdraft/rdkit-adapter";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MainWindow } from "./MainWindow";
import { chemistryRefusalStatus } from "./commitChemistryGuard";
import { analysisFacingStructure, attachSpin3dModelFromConformer, createPhase4Document, getSelectedMolecule,
  insertNativeMolfileMolecule, normalizeCommittedDocument, openNativeDocument, selectDocumentObject } from "./documentWorkflow";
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
// The conformer worker, replaced only while a test sets `active`: real RDKit ETKDG (the window's seed), with
// the 3D places of the atoms in `swap` exchanged, a real flip of the drawing. Every other test gets the real client.
const conformerWorker = vi.hoisted(() => ({
  active: false, swap: undefined as undefined | [number, number], failure: undefined as undefined | string, requests: 0
}));
vi.mock("./conformerClient", async original => {
  const actual = await original<typeof import("./conformerClient")>();
  const { generate3DConformerProgressive } = await import("@chemdraft/rdkit-adapter");
  const { SPIN3D_EMBED_CANDIDATES } = await import("./chemistry3d/settings");
  const client = {
    generate: (molfile: string, originalAtomCount: number, options: { seed?: number }, _engine: unknown,
      handlers: { onEmbedded: (result: Generate3DConformerResult) => void; onError: (message: string) => void }) => {
      conformerWorker.requests += 1;
      const swap = conformerWorker.swap;
      const failure = conformerWorker.failure;
      void generate3DConformerProgressive({ molfile, originalAtomCount },
        { optimize: "auto", seed: options?.seed, embedCandidates: SPIN3D_EMBED_CANDIDATES })
        .then(({ embedded }) => {
          // An embed the engine reports as failed, with its reason, as the worker posts one.
          if (failure) return handlers.onEmbedded({ ...embedded, embed: { status: "failed", failureReason: failure } });
          if (!swap) return handlers.onEmbedded(embedded);
          const coords = Float64Array.from(embedded.mapping.coords3dByOriginalAtom);
          const [a, b] = swap;
          for (let k = 0; k < 3; k++) [coords[3 * a + k], coords[3 * b + k]] = [coords[3 * b + k]!, coords[3 * a + k]!];
          handlers.onEmbedded({ ...embedded, mapping: { ...embedded.mapping, coords3dByOriginalAtom: coords } });
        }, (error: Error) => handlers.onError(error.message));
      return () => undefined;
    },
    prefetch: () => undefined,
    warmup: () => undefined,
    refineWorkspaceSeed: async () => ({ status: "skipped" as const })
  };
  return { ...actual, getConformerWorkerClient: () => conformerWorker.active ? client : actual.getConformerWorkerClient() };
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
    conformerWorker.active = false;
    conformerWorker.swap = undefined;
    conformerWorker.failure = undefined;
    conformerWorker.requests = 0;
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

  // -------------------------------------------------------------------------------------------
  // Interactive 3D that cannot open says why
  // -------------------------------------------------------------------------------------------

  /** The Mac mini's R4 drawing, opened with the app's File > Open reader: C/C=C(\C)CC, typed CH3, Et and CH3. */
  function r4Drawing(): ChemDraftDocument {
    const opened = openNativeDocument(readFileSync("apps/desktop/src/__fixtures__/r4-typed-ch3-et-cis-alkene.chemdraft", "utf8"));
    expect(opened.conflict).toBeUndefined();
    const document = normalizeCommittedDocument(admitParsedDocument(opened.document!), { preserveElectronMarks: true });
    const molecule = document.pages[0].objects.find(object => object.type === "molecule")!;
    return selectDocumentObject(document, molecule.id);
  }
  /** Molfile indices of the typed CH3 (upper left) and the Et (lower left) on the R4 drawing's left alkene carbon. */
  const R4_LEFT_LIGANDS: [number, number] = [3, 4];
  /** What would change, in the stereo check's words; each view names itself in front of it. */
  const R4_FLIP = "the C1=C2 double bond would change its E geometry in the generated conformer.";
  /** Interactive 3D (the 3D button, Structure > Interactive 3D Workspace) names the view that was asked for. */
  const R4_FLIP_REFUSAL = `Couldn't open Interactive 3D: ${R4_FLIP}`;
  /** Spin 3D keeps its own wording. */
  const R4_SPIN_FLIP_REFUSAL = `Couldn't open Spin 3D: ${R4_FLIP}`;

  /** The desktop shell with an engine that would embed where the window seeds it; counts session starts. */
  function recordingEngine() {
    const created: string[] = [];
    vi.mocked(invoke).mockImplementation(async name => name === "engine3d_status"
      ? { available: true, source: "bundled", logEnabled: false } : undefined);
    setEngine3dTransportForTesting(createEngine3dTestTransport(request => {
      const output = { stdoutLines: [] as string[] };
      if (request?.type !== "createSession") return output;
      created.push(request.requestId);
      const envelope = { protocolVersion: Engine3DProtocolVersion, sessionId: "session", requestId: request.requestId };
      output.stdoutLines.push(
        JSON.stringify({ ...envelope, type: "response", ok: true, result: { sessionId: "session" } }),
        JSON.stringify({ ...envelope, type: "event", eventType: "coordinatesChanged", reason: "embed",
          coordinateRevision: 1, coords3dByAtomId: request.input.coords3dByAtomId })
      );
      return output;
    }));
    return created;
  }

  describe.each(["macos", "windows"] as const)("Interactive 3D that cannot open, on %s", platform => {
    it("shows the reason in the status, opens nothing, starts no engine session and leaves the document as it was", async () => {
      conformerWorker.active = true;
      conformerWorker.swap = R4_LEFT_LIGANDS;
      const initial = r4Drawing();
      const created = recordingEngine();
      await mount(initial, platform);
      const before = snapshot();
      const chemistryBefore = await chemistryOf(before);
      expect(chemistryBefore.smiles).toBe(String.raw`C/C=C(\C)CC`);

      await command("structure.openInteractive3d");
      await vi.waitFor(() => expect(status()).toBe(R4_FLIP_REFUSAL));
      expect(conformerWorker.requests).toBe(1);
      expect(container.querySelector("[data-status-message]")!.getAttribute("role")).toBe("status");
      expect(container.querySelector("[data-status-message]")!.getAttribute("title")).toBe(R4_FLIP_REFUSAL);
      // It stays: a settled microtask and the engine's start do not replace it with a phase or a blank.
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
      expect(status()).toBe(R4_FLIP_REFUSAL);
      expect(overlay()).toBeNull();
      expect(created).toEqual([]);
      expect(status()).not.toContain(interactive3dPhaseLabel("attaching"));
      expect(snapshot()).toEqual(before);
      expect(await chemistryOf(snapshot())).toEqual(chemistryBefore);
    });

    it("Spin 3D on the same flipped conformer keeps its own wording, opens nothing and leaves the document as it was", async () => {
      conformerWorker.active = true;
      conformerWorker.swap = R4_LEFT_LIGANDS;
      const initial = r4Drawing();
      const created = recordingEngine();
      await mount(initial, platform);
      const before = snapshot();
      const chemistryBefore = await chemistryOf(before);
      await command("structure.spin3d");
      await vi.waitFor(() => expect(status()).toBe(R4_SPIN_FLIP_REFUSAL));
      expect(status()).not.toContain("Interactive 3D");
      expect(conformerWorker.requests).toBe(1);
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
      expect(status()).toBe(R4_SPIN_FLIP_REFUSAL);
      expect(overlay()).toBeNull();
      expect(created).toEqual([]);
      expect(snapshot()).toEqual(before);
      expect(await chemistryOf(snapshot())).toEqual(chemistryBefore);
    });

    it("a conformer that keeps the drawing opens Interactive 3D on the same document", async () => {
      conformerWorker.active = true;
      const initial = r4Drawing();
      const created = recordingEngine();
      await mount(initial, platform);
      const chemistryBefore = await chemistryOf(snapshot());
      await command("structure.openInteractive3d");
      await vi.waitFor(() => expect(status()).toContain(`${interactive3dPhaseLabel("ready")} · `), { timeout: 10_000 });
      expect(overlay()).toBeTruthy();
      expect(created).toHaveLength(1);
      await clickOutside(initial);
      await vi.waitFor(() => expect(overlay()).toBeNull());
      expect(status()).toContain("Flattened");
      expect(await chemistryOf(snapshot())).toEqual(chemistryBefore);
    });
  });

  // A refused Interactive 3D leaves no request behind: the next plain Spin 3D clears the arm (MainWindow's
  // `structureSpin3dCommandId` branch) when no overlay and no workspace is up for the armed molecule, so it
  // opens Spin 3D only and attaches no engine session. Before that it opened Interactive 3D.
  it.each(["macos", "windows"] as const)("after a refused Interactive 3D, a plain Spin 3D opens Spin 3D only: the refused request does not carry over (%s)", async platform => {
    conformerWorker.active = true;
    conformerWorker.swap = R4_LEFT_LIGANDS;
    const initial = r4Drawing();
    const created = recordingEngine();
    await mount(initial, platform);
    const chemistryBefore = await chemistryOf(snapshot());
    await command("structure.openInteractive3d");
    await vi.waitFor(() => expect(status()).toBe(R4_FLIP_REFUSAL));

    conformerWorker.swap = undefined;
    await command("structure.spin3d");
    await vi.waitFor(() => expect(overlay()).toBeTruthy(), { timeout: 10_000 });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
    expect(status()).toContain("Spin 3D: drag the molecule to rotate");
    expect(status()).not.toContain("Interactive 3D");
    expect(created).toEqual([]);
    expect(conformerWorker.requests).toBe(2);
    // And it flattens as a plain Spin 3D, the drawing's chemistry unchanged.
    await clickOutside(initial);
    await vi.waitFor(() => expect(overlay()).toBeNull());
    expect(status()).toContain("Flattened");
    expect(created).toEqual([]);
    expect(await chemistryOf(snapshot())).toEqual(chemistryBefore);
  });

  it("after a refused Interactive 3D, asking for Interactive 3D again still opens it", async () => {
    conformerWorker.active = true;
    conformerWorker.swap = R4_LEFT_LIGANDS;
    const initial = r4Drawing();
    const created = recordingEngine();
    await mount(initial);
    await command("structure.openInteractive3d");
    await vi.waitFor(() => expect(status()).toBe(R4_FLIP_REFUSAL));
    conformerWorker.swap = undefined;
    await command("structure.openInteractive3d");
    await vi.waitFor(() => expect(status()).toContain(`${interactive3dPhaseLabel("ready")} · `), { timeout: 10_000 });
    expect(overlay()).toBeTruthy();
    expect(created).toHaveLength(1);
  });
  // -------------------------------------------------------------------------------------------
  // Every other refusal reached from an Interactive 3D request names Interactive 3D
  // -------------------------------------------------------------------------------------------

  /** `document` with its one molecule's atoms and bonds replaced, still selected. */
  function withGraph(document: ChemDraftDocument, change: (molecule: MoleculeObject) => Pick<MoleculeObject, "atoms" | "bonds">) {
    const molecule = document.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule")!;
    const changed = { ...molecule, ...change(molecule) };
    return selectDocumentObject({ ...document, pages: document.pages.map(page => ({
      ...page, objects: page.objects.map(object => object.id === molecule.id ? changed : object)
    })) }, molecule.id);
  }

  /** Opens `commandId` on `initial` and expects `refusal` as the status: nothing opens, no conformer request
   * beyond `requests`, no engine session, and the document as it was. */
  async function expectRefused(initial: ChemDraftDocument, commandId: string, refusal: string, requests: number, platform?: "macos" | "windows") {
    const created = recordingEngine();
    await mount(initial, platform);
    const before = snapshot();
    await command(commandId);
    await vi.waitFor(() => expect(status()).toBe(refusal), { timeout: 10_000 });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
    expect(status()).toBe(refusal);
    expect(overlay()).toBeNull();
    expect(conformerWorker.requests).toBe(requests);
    expect(created).toEqual([]);
    expect(snapshot()).toEqual(before);
    return before;
  }

  describe.each(["macos", "windows"] as const)("each view names itself when the engine generates no conformer, on %s", platform => {
    it("Interactive 3D: 'Interactive 3D could not generate a 3D conformer: …'", async () => {
      conformerWorker.active = true;
      conformerWorker.failure = "the embedder found no coordinates";
      const before = await expectRefused(r4Drawing(), "structure.openInteractive3d",
        "Interactive 3D could not generate a 3D conformer: the embedder found no coordinates", 1, platform);
      expect((await chemistryOf(snapshot())).smiles).toBe((await chemistryOf(before)).smiles);
    });

    it("Spin 3D keeps 'Could not generate a 3D conformer: …'", async () => {
      conformerWorker.active = true;
      conformerWorker.failure = "the embedder found no coordinates";
      await expectRefused(r4Drawing(), "structure.spin3d", "Could not generate a 3D conformer: the embedder found no coordinates", 1, platform);
      expect(status()).not.toContain("Interactive 3D");
    });
  });

  it("an unknown-order bond: Interactive 3D says 'Interactive 3D unavailable: …', Spin 3D keeps '3D spin unavailable: …'", async () => {
    conformerWorker.active = true;
    const unknown = () => withGraph(r4Drawing(), molecule => ({
      atoms: molecule.atoms, bonds: molecule.bonds.map((bond, index) => index === 0 ? { ...bond, order: "unknown" as const } : bond)
    }));
    const bondId = getSelectedMolecule(unknown())!.bonds[0]!.id;
    await expectRefused(unknown(), "structure.openInteractive3d", `Interactive 3D unavailable: Bond ${bondId} has an unknown bond order.`, 0);
    await act(async () => root.unmount());
    root = createRoot(container);
    await expectRefused(unknown(), "structure.spin3d", `3D spin unavailable: Bond ${bondId} has an unknown bond order.`, 0);
  });

  // -------------------------------------------------------------------------------------------
  // Past V2000's 999 atoms or bonds both views decline up front
  // -------------------------------------------------------------------------------------------

  /** A 1000-carbon chain (999 bonds) in place of the R4 molecule. */
  const largeChain = () => withGraph(r4Drawing(), molecule => {
    const template = molecule.atoms[0]!;
    const atoms = Array.from({ length: 1000 }, (_, i) => ({ ...template, id: `c${i}`, element: "C", labelLiteral: undefined,
      x: 40 + (i % 50) * 10, y: 40 + Math.floor(i / 50) * 10 }));
    return { atoms, bonds: atoms.slice(1).map((atom, i) => ({ ...molecule.bonds[0]!, id: `b${i}`, fromAtomId: `c${i}`, toAtomId: atom.id,
      order: "single" as const, display: undefined })) };
  });
  const SIZE_LIMIT = "V2000 supports at most 999 atoms and 999 bonds (got 1000 atoms, 999 bonds).";

  it.each(["macos", "windows"] as const)("declines a 1000-atom molecule in Interactive 3D, naming the view and the limit in plain words, before any conformer request (%s)", async platform => {
    conformerWorker.active = true;
    await expectRefused(largeChain(), "structure.openInteractive3d", "Interactive 3D unavailable: Interactive 3D handles at most 999 atoms and 999 bonds (this structure has 1000 atoms and 999 bonds).",
      0, platform);
    expect(status()).not.toContain("V2000");
  });

  it.each(["macos", "windows"] as const)("declines a 1000-atom molecule in Spin 3D as before 5d193436: '3D spin unavailable: V2000 supports at most …' (%s)", async platform => {
    conformerWorker.active = true;
    await expectRefused(largeChain(), "structure.spin3d", `3D spin unavailable: ${SIZE_LIMIT}`, 0, platform);
  });
});
