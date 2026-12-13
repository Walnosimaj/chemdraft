// @vitest-environment jsdom
// Ctrl/Cmd+S with the Spin 3D view open writes the drawing; the status line must then say so
// (ledger ctrl-s-in-3d-overlay-no-saved-status), not keep showing the overlay's own hint.
import { invoke } from "@tauri-apps/api/core";
import { type ChemDraftDocument } from "@chemdraft/chem-core";
import { depictSmiles2D } from "@chemdraft/ocl-adapter";
import { ensureRdkit, resetRdkitForTesting, setRdkitModuleLoader } from "@chemdraft/rdkit-adapter";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MainWindow } from "./MainWindow";
import { attachSpin3dModelFromConformer, createPhase4Document, getSelectedMolecule, insertNativeMolfileMolecule } from "./documentWorkflow";
import { Engine3DProtocolVersion, type Engine3DRequest } from "@chemdraft/engine3d-api";
import { setEngine3dTransportForTesting } from "./engine3dSidecar";
import { createEngine3dTestTransport } from "./engine3dTestTransport";
import { INTERACTIVE_3D_WORKSPACE_HINT } from "./Interactive3dWorkspaceStatus";
import { quatFromAxisAngle } from "./interaction/rotation3d";
import { installDomRdkitLoader } from "./testSupport/rdkitIdentity";
import { DOM_COMMAND_EVENT } from "./window-manager";

const saved = vi.hoisted(() => ({
  writes: [] as string[],
  writeFile: vi.fn<(path: string, contents: string) => Promise<void>>(),
  saveDialog: vi.fn<() => Promise<string>>()
}));
vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("@tauri-apps/api/core", async original => ({ ...await original<typeof import("@tauri-apps/api/core")>(), invoke: vi.fn() }));
vi.mock("./sessionUnavailableCommands", async original => ({
  ...await original<typeof import("./sessionUnavailableCommands")>(),
  useSessionUnavailableCommandIds: () => new Set<string>()
}));
// The desktop runtime (where the Windows report came from): the save dialog and the file write are native.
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

describe.each(["macos", "windows"] as const)("Save with the Spin 3D view open (%s)", platform => {
  let container: HTMLDivElement;
  let root: Root;
  let actEnvironment: { had: boolean; value?: boolean };
  beforeEach(() => {
    actEnvironment = { had: "IS_REACT_ACT_ENVIRONMENT" in globalThis, value: (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT };
    (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    vi.mocked(invoke).mockReset();
    saved.writeFile.mockReset().mockResolvedValue();
    saved.saveDialog.mockReset().mockResolvedValue("/tmp/spin-save.chemdraft");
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
    setEngine3dTransportForTesting();
    if (actEnvironment.had) (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = actEnvironment.value;
    else delete (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT;
  });

  const status = () => container.querySelector("[data-status-message]")?.textContent;
  const overlay = () => container.querySelector<SVGSVGElement>("[data-spin3d-overlay]");
  const command = (commandId: string) => act(async () =>
    window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } })));
  const save = () => act(async () => window.dispatchEvent(new KeyboardEvent("keydown", {
    key: "s", bubbles: true, cancelable: true, metaKey: platform === "macos", ctrlKey: platform === "windows"
  })));

  const mount = async (drawing: ChemDraftDocument) => {
    await act(async () => root.render(createElement(MainWindow, {
      initialDocument: drawing, initialActiveToolCommandId: "tool.select", initialPaletteMode: "hidden",
      initialRulersVisible: false, initialCrosshairsVisible: false, nativePalette: true, shortcutPlatform: platform
    })));
    container.querySelector<HTMLElement>(".page")!.getBoundingClientRect = () => rectFor(drawing);
  };

  // The status a plain save reads with no overlay, and the file it writes.
  async function plainSave(drawing: ChemDraftDocument) {
    await mount(drawing);
    await save();
    await vi.waitFor(() => expect(status()).toMatch(/^Saved /));
    const reference = { status: status(), contents: saved.writeFile.mock.calls.at(-1)![1] };
    await act(async () => root.render(null));
    saved.writeFile.mockClear();
    return reference;
  }

  it("shows the save's own status with the Spin 3D view open", async () => {
    const drawing = modeledDrawing();
    const plain = await plainSave(drawing);
    await mount(drawing);
    await command("structure.spin3d");
    await vi.waitFor(() => expect(overlay()).toBeTruthy());
    expect(status()).toContain("Spin 3D: drag the molecule to rotate");
    await save();
    await vi.waitFor(() => expect(saved.writeFile).toHaveBeenCalledTimes(2));
    expect(saved.writeFile.mock.calls.at(-1)![1]).toBe(plain.contents);
    expect(overlay()).toBeTruthy();
    expect(status()).toBe(plain.status);
  });

  it("shows the save's own status with Interactive 3D open, until the next overlay press", async () => {
    const drawing = modeledDrawing();
    const plain = await plainSave(drawing);
    const molecule = getSelectedMolecule(drawing)!;
    const ids = molecule.atoms.map(atom => atom.id);
    const positions = Object.fromEntries(ids.map((id, i) =>
      [id, { x: seed[3 * i], y: seed[3 * i + 1], z: seed[3 * i + 2] }]));
    vi.mocked(invoke).mockImplementation(async name =>
      name === "engine3d_sidecar_status" ? { available: true, source: "bundled", logEnabled: false } : undefined);
    setEngine3dTransportForTesting(createEngine3dTestTransport(async (request?: Engine3DRequest) => {
      const output = { stdoutLines: [] as string[] };
      if (request?.type !== "createSession") return output;
      const envelope = { protocolVersion: Engine3DProtocolVersion, sessionId: "session", requestId: request.requestId };
      output.stdoutLines.push(
        JSON.stringify({ ...envelope, type: "response", ok: true, result: { sessionId: "session" } }),
        JSON.stringify({ ...envelope, type: "event", eventType: "coordinatesChanged", reason: "embed",
          coordinateRevision: 1, coords3dByAtomId: positions }));
      return output;
    }));
    await mount(drawing);
    await command("structure.openInteractive3d");
    await vi.waitFor(() => expect(status()).toContain(INTERACTIVE_3D_WORKSPACE_HINT));
    await save();
    await vi.waitFor(() => expect(saved.writeFile).toHaveBeenCalledTimes(2));
    expect(saved.writeFile.mock.calls.at(-1)![1]).toBe(plain.contents);
    expect(overlay()).toBeTruthy();
    await vi.waitFor(() => expect(status()).toBe(plain.status));
    expect(container.querySelector("[data-status-message]")!.getAttribute("title")).toContain(plain.status);

    // The hint returns on the user's next overlay action.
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
