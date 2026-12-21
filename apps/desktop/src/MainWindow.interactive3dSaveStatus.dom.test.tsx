// @vitest-environment jsdom
// With Interactive 3D open the status row shows the workspace's own text. A save's message goes over it, whether
// the save wrote the file, was canceled or failed; and that message yields to the workspace text as soon as the
// workspace's status changes by itself (here, an energy update from the engine poll), not only on the next overlay
// press (ledger interactive3d-status-row-hides-other-status). A save of a parked tab reports into that tab.
import { invoke } from "@tauri-apps/api/core";
import { type ChemDraftDocument } from "@chemdraft/chem-core";
import { Engine3DProtocolVersion, type Engine3DRequest } from "@chemdraft/engine3d-api";
import { depictSmiles2D } from "@chemdraft/ocl-adapter";
import { ensureRdkit, resetRdkitForTesting, setRdkitModuleLoader } from "@chemdraft/rdkit-adapter";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MainWindow } from "./MainWindow";
import { attachSpin3dModelFromConformer, createPhase4Document, getSelectedMolecule, insertNativeMolfileMolecule } from "./documentWorkflow";
import { setEngine3dTransportForTesting } from "./engine3dSidecar";
import { createEngine3dTestTransport } from "./engine3dTestTransport";
import { INTERACTIVE_3D_WORKSPACE_HINT } from "./Interactive3dWorkspaceStatus";
import { quatFromAxisAngle } from "./interaction/rotation3d";
import { installDomRdkitLoader } from "./testSupport/rdkitIdentity";
import { DOM_COMMAND_EVENT } from "./window-manager";

const saved = vi.hoisted(() => ({
  writeFile: vi.fn<(path: string, contents: string) => Promise<void>>(),
  saveDialog: vi.fn<() => Promise<string | null>>()
}));
vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("@tauri-apps/api/core", async original => ({ ...await original<typeof import("@tauri-apps/api/core")>(), invoke: vi.fn() }));
vi.mock("./sessionUnavailableCommands", async original => ({
  ...await original<typeof import("./sessionUnavailableCommands")>(),
  useSessionUnavailableCommandIds: () => new Set<string>()
}));
// The desktop runtime: the save dialog and the file write are native.
vi.mock("./window-manager", async original => ({
  ...await original<typeof import("./window-manager")>(),
  isDesktopRuntime: () => true,
  loadDocumentSession: async () => undefined,
  saveDocumentSession: async () => {},
  loadToolsetLayoutState: async () => undefined,
  listToolsetWindowStates: async () => [],
  setToolbarsMenu: async () => {}
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: saved.saveDialog }));
vi.mock("@tauri-apps/plugin-fs", async original => ({
  ...await original<typeof import("@tauri-apps/plugin-fs")>(), writeTextFile: saved.writeFile
}));

type ActGlobal = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
class TestResizeObserver { observe() {} unobserve() {} disconnect() {} }

const seed = Float64Array.of(-0.7, 1, 0, 0, 0, 0, 1.33, 0, 0, 2, 1, 0);

beforeAll(async () => {
  installDomRdkitLoader();
  installDomRdkitLoader(setRdkitModuleLoader);
  await ensureRdkit();
});
afterAll(() => resetRdkitForTesting());

function modeledDrawing() {
  const document = insertNativeMolfileMolecule(createPhase4Document(), { x: 300, y: 300 },
    depictSmiles2D(String.raw`C/C=C\C`, { openUnspecifiedDoubleBonds: true }).molfile, "molfile-v2000");
  return attachSpin3dModelFromConformer(document, getSelectedMolecule(document)!.id,
    { coords3d: seed, orientation: quatFromAxisAngle([1, 0, 0], 0) });
}

function rectFor(document: ChemDraftDocument): DOMRect {
  const { width, height } = document.pages[0];
  return { x: 0, y: 0, left: 0, top: 0, width, height, right: width, bottom: height, toJSON: () => ({}) };
}

describe.each(["macos", "windows", "linux"] as const)("Save messages with Interactive 3D open (%s)", platform => {
  let container: HTMLDivElement;
  let root: Root;
  let actEnvironment: { had: boolean; value?: boolean };
  /**
   * The engine's post-open poll of this test's session, held unanswered until the test lets it answer with what
   * it is given. Each open has its own transport: an earlier test's unmounted session may still poll its own.
   */
  let heldPoll: { answer: (lines: string[]) => void } | undefined;
  beforeEach(() => {
    actEnvironment = { had: "IS_REACT_ACT_ENVIRONMENT" in globalThis, value: (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT };
    (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    vi.mocked(invoke).mockReset();
    saved.writeFile.mockReset().mockResolvedValue();
    saved.saveDialog.mockReset().mockResolvedValue("/tmp/interactive-save.chemdraft");
    heldPoll = undefined;
    window.history.replaceState(null, "", "/?agentBridge=1");
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    heldPoll?.answer([]);
    await act(async () => root.unmount());
    container.remove();
    window.history.replaceState(null, "", "/");
    delete window.__CHEMDRAFT_AGENT__;
    vi.unstubAllGlobals();
    setEngine3dTransportForTesting();
    if (actEnvironment.had) (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = actEnvironment.value;
    else delete (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT;
  });

  const status = () => container.querySelector("[data-status-message]")?.textContent;
  /** The drawing's own file writes (the build stamp writes its own runtime file beside them). */
  const drawingWrites = () => saved.writeFile.mock.calls.filter(([path]) => path.endsWith(".chemdraft"));
  const overlay = () => container.querySelector<SVGSVGElement>("[data-spin3d-overlay]");
  const command = (commandId: string) => act(async () =>
    window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } })));
  const save = () => act(async () => window.dispatchEvent(new KeyboardEvent("keydown", {
    key: "s", bubbles: true, cancelable: true, metaKey: platform === "macos", ctrlKey: platform !== "macos"
  })));

  /** Mounts the drawing and opens Interactive 3D on it, its first post-open poll held. */
  async function openInteractive3d() {
    const drawing = modeledDrawing();
    const molecule = getSelectedMolecule(drawing)!;
    const positions = Object.fromEntries(molecule.atoms.map((atom, i) =>
      [atom.id, { x: seed[3 * i], y: seed[3 * i + 1], z: seed[3 * i + 2] }]));
    const line = (body: object, requestId = "poll") =>
      JSON.stringify({ protocolVersion: Engine3DProtocolVersion, sessionId: "session", requestId, ...body });
    vi.mocked(invoke).mockImplementation(async name =>
      name === "engine3d_status" ? { available: true, source: "bundled", logEnabled: false } : undefined);
    let held = false;
    setEngine3dTransportForTesting(createEngine3dTestTransport(async (request?: Engine3DRequest, call?) => {
      if (call?.kind === "poll") {
        if (held) return { stdoutLines: [] };
        held = true;
        return new Promise(resolve => {
          heldPoll = { answer: lines => resolve({ stdoutLines: lines }) };
        });
      }
      if (request?.type !== "createSession") return { stdoutLines: [] };
      return { stdoutLines: [
        line({ type: "response", ok: true, result: { sessionId: "session" } }, request.requestId),
        line({ type: "event", eventType: "coordinatesChanged", reason: "embed", coordinateRevision: 1, coords3dByAtomId: positions },
          request.requestId)
      ] };
    }));
    await act(async () => root.render(createElement(MainWindow, {
      initialDocument: drawing, initialActiveToolCommandId: "tool.select", initialPaletteMode: "hidden",
      initialRulersVisible: false, initialCrosshairsVisible: false, nativePalette: true, shortcutPlatform: platform
    })));
    container.querySelector<HTMLElement>(".page")!.getBoundingClientRect = () => rectFor(drawing);
    await command("structure.openInteractive3d");
    await vi.waitFor(() => expect(status()).toContain(INTERACTIVE_3D_WORKSPACE_HINT));
    await vi.waitFor(() => expect(heldPoll).toBeDefined());
    return {
      drawing, molecule,
      /** The held poll answers with a force-field energy update: the workspace's own text changes. */
      energyUpdate: () => act(async () => {
        heldPoll!.answer([line({ type: "event", eventType: "energyChanged", energy: 12.5,
          forceField: { name: "UFF", status: "running", energy: 12.5 } })]);
        await new Promise(resolve => setTimeout(resolve, 0));
      }),
      /**
       * The held poll answers with a relaxation that turns the drawn cis double bond trans: the window keeps the
       * last valid geometry and shows its stereo warning in the status row.
       */
      stereoWarning: async () => {
        const flipped = { ...positions, [molecule.atoms[3]!.id]: { x: seed[9], y: -seed[10], z: seed[11] } };
        await act(async () => {
          heldPoll!.answer([line({ type: "event", eventType: "coordinatesChanged", reason: "initial-relax",
            coordinateRevision: 2, coords3dByAtomId: flipped })]);
          await new Promise(resolve => setTimeout(resolve, 0));
        });
        await vi.waitFor(() => expect(status()).toMatch(/^Interactive 3D kept the last valid geometry because /));
      }
    };
  }

  it("shows a canceled save's message over the workspace text", async () => {
    await openInteractive3d();
    saved.saveDialog.mockResolvedValue(null);
    await save();
    await vi.waitFor(() => expect(saved.saveDialog).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(status()).toBe("Save canceled"));
    expect(drawingWrites()).toHaveLength(0);
    expect(overlay()).toBeTruthy();
    expect(container.querySelector("[data-status-message]")!.getAttribute("title")).toContain("Save canceled");
  });

  it("shows a failed save's message over the workspace text", async () => {
    await openInteractive3d();
    saved.writeFile.mockImplementation(async path => {
      if (path.endsWith(".chemdraft")) throw new Error("The disk is full.");
    });
    await save();
    await vi.waitFor(() => expect(drawingWrites()).toHaveLength(1));
    await vi.waitFor(() => expect(status()).toMatch(/^Save failed: .*The disk is full\./));
    expect(status()).not.toContain(INTERACTIVE_3D_WORKSPACE_HINT);
    expect(overlay()).toBeTruthy();
  });

  // Sol review, round 3, MEDIUM: an Interactive 3D stereo warning already in the status row does not hide a save
  // that was canceled or failed after it; the save's message goes over it while the save message is up.
  it("shows a canceled save's message over an Interactive 3D stereo warning", async () => {
    const { stereoWarning } = await openInteractive3d();
    await stereoWarning();
    saved.saveDialog.mockResolvedValue(null);
    await save();
    await vi.waitFor(() => expect(saved.saveDialog).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(status()).toBe("Save canceled"));
    expect(container.querySelector("[data-status-message]")!.getAttribute("title")).toBe("Save canceled");
    expect(drawingWrites()).toHaveLength(0);
    expect(overlay()).toBeTruthy();
  });

  it("shows a failed save's message over an Interactive 3D stereo warning", async () => {
    const { stereoWarning } = await openInteractive3d();
    await stereoWarning();
    saved.writeFile.mockImplementation(async path => {
      if (path.endsWith(".chemdraft")) throw new Error("The disk is full.");
    });
    await save();
    await vi.waitFor(() => expect(drawingWrites()).toHaveLength(1));
    await vi.waitFor(() => expect(status()).toMatch(/^Save failed: .*The disk is full\./));
    expect(status()).not.toMatch(/kept the last valid geometry/);
    expect(overlay()).toBeTruthy();
  });

  // A save of another tab that fails after the switch never covers this tab's workspace text: like the cancel and
  // success paths, the failure goes over the workspace only while its own tab is in front.
  it("keeps the workspace text when a save started on another tab fails after the switch", async () => {
    await openInteractive3d();
    await command("document.new");
    await vi.waitFor(() => expect(overlay()).toBeNull());
    let failWrite: (error: Error) => void = () => undefined;
    saved.writeFile.mockImplementation(path => path.endsWith(".chemdraft")
      ? new Promise<void>((_resolve, reject) => { failWrite = reject; }) : Promise.resolve());
    await save();
    await vi.waitFor(() => expect(drawingWrites()).toHaveLength(1));
    await command("document.previousTab");
    await command("structure.openInteractive3d");
    await vi.waitFor(() => expect(status()).toContain(INTERACTIVE_3D_WORKSPACE_HINT));
    expect(overlay()).toBeTruthy();
    await act(async () => {
      failWrite(new Error("The disk is full."));
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    // Let every continuation of the failed save run before reading the status row.
    for (let round = 0; round < 5; round += 1) await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(status(), "the workspace text stays in front").toContain(INTERACTIVE_3D_WORKSPACE_HINT);
    expect(status()).not.toMatch(/Save failed/);
  });

  // The failure belongs to the tab that was saving: written into that parked tab's status, as a parked save's
  // success is, never into the status row of the tab in front; returning to the saving tab shows it.
  it("keeps a parked tab's save failure in that tab, and shows it on return", async () => {
    await openInteractive3d();
    await command("document.new");
    await vi.waitFor(() => expect(overlay()).toBeNull());
    let failWrite: (error: Error) => void = () => undefined;
    saved.writeFile.mockImplementation(path => path.endsWith(".chemdraft")
      ? new Promise<void>((_resolve, reject) => { failWrite = reject; }) : Promise.resolve());
    await save();
    await vi.waitFor(() => expect(drawingWrites()).toHaveLength(1));
    await command("document.previousTab");
    expect(overlay(), "no Interactive 3D on the tab in front").toBeNull();
    const frontStatus = status();
    await act(async () => {
      failWrite(new Error("The disk is full."));
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    for (let round = 0; round < 5; round += 1) await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(status(), "the tab in front keeps its own status").toBe(frontStatus);
    expect(status()).not.toMatch(/Save failed/);
    await command("document.nextTab");
    await vi.waitFor(() => expect(status()).toMatch(/^Save failed: .*The disk is full\./));
  });

  it("shows Saved, then gives way to the workspace text when that text changes by itself", async () => {
    const { energyUpdate } = await openInteractive3d();
    await save();
    await vi.waitFor(() => expect(drawingWrites()).toHaveLength(1));
    await vi.waitFor(() => expect(status()).toMatch(/^Saved /));
    expect(status()).not.toContain(INTERACTIVE_3D_WORKSPACE_HINT);

    // The engine poll answers by itself: no press on the overlay.
    await energyUpdate();
    await vi.waitFor(() => expect(status()).toContain("UFF running"));
    expect(status()).toContain(INTERACTIVE_3D_WORKSPACE_HINT);
    expect(status()).not.toMatch(/^Saved /);
  });

  it("still gives the workspace text back on the next overlay press after a canceled save", async () => {
    const { drawing, molecule } = await openInteractive3d();
    saved.saveDialog.mockResolvedValue(null);
    await save();
    await vi.waitFor(() => expect(status()).toBe("Save canceled"));
    const svg = overlay()!;
    svg.getBoundingClientRect = () => rectFor(drawing);
    await act(async () => {
      svg.dispatchEvent(Object.defineProperties(new MouseEvent("pointerdown", { bubbles: true, cancelable: true,
        button: 0, buttons: 1, clientX: molecule.x - 8, clientY: molecule.y - 8 }),
      { pointerId: { value: 1 }, isPrimary: { value: true }, pointerType: { value: "mouse" } }));
    });
    expect(status()).toContain(INTERACTIVE_3D_WORKSPACE_HINT);
  });
});
