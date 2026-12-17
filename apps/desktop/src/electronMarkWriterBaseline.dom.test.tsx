// @vitest-environment jsdom
import { act } from "react";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Molecule } from "openchemlib";
import { AssistantCapabilityPermissions, type PluginAssistantToolResult, type PluginCommandContext } from "@chemdraft/plugin-api";
import { createEmptyDocument, type ChemDraftDocument, type DocumentPatch, type ElectronMarkObject,
  type MoleculeObject, type TextObject } from "@chemdraft/chem-core";
import { createSmilesMolecule, inspectHydrogenNormalizedIdentity, nativeSingleBondGraphSmiles, pastedStructureDepictionFromMolfile } from "@chemdraft/document-workflow-core";
import { ensureRdkit, generateSmiles2DMolfile, resetRdkitForTesting, setRdkitModuleLoader } from "../../../packages/rdkit-adapter/src/conformer";
import { getAssistantHistoryPort } from "./assistant/historyPort";
import type { AssistantToolContext } from "./assistant/AssistantToolContext";
import { callAssistantTool } from "./assistant/assistantTools";
import { testContext } from "./assistant/tools/testContext";
import { MainWindow } from "./MainWindow";
import type { DesktopPluginRuntime } from "./plugins/createPluginRuntime";
import { MemoryStorage } from "./testSupport/memoryStorage";
import { graphEditFixture } from "./testSupport/pluginGraphEdits";
import { DOM_COMMAND_EVENT } from "./window-manager";
import { forceDocumentHistoryCommandId } from "./editHistoryRouting";

vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("./plugins/rdkitAppLoader", () => ({ loadRdkitWithAppLoader: (load: () => Promise<unknown>) => load() }));
vi.mock("@scena/react-ruler", () => ({ default: () => <canvas /> }));
vi.mock("./assistant/assistantTools", async importOriginal => {
  const actual = await importOriginal<typeof import("./assistant/assistantTools")>();
  return { ...actual, callAssistantTool: vi.fn(actual.callAssistantTool) };
});
const captured = vi.hoisted(() => ({ runtime: undefined as DesktopPluginRuntime | undefined,
  assistantContext: undefined as import("./plugins/createPluginRuntime").DesktopPluginRuntimeOptions["assistantContext"],
  proposalAccept: undefined as Promise<void> | undefined }));
vi.mock("./plugins/PatchReviewTray", async original => {
  const actual = await original<typeof import("./plugins/PatchReviewTray")>();
  return { ...actual, PatchReviewTray: (props: Parameters<typeof actual.PatchReviewTray>[0]) =>
    actual.PatchReviewTray({ ...props, onAccept: proposal => {
      captured.proposalAccept = Promise.resolve(props.onAccept(proposal));
    } }) };
});
const panelActions = vi.hoisted(() => ({ handler: undefined as Parameters<typeof import("./plugins/panelBridge").listenForPluginPanelActions>[0] | undefined }));
vi.mock("./plugins/panelBridge", async original => {
  const actual = await original<typeof import("./plugins/panelBridge")>();
  return { ...actual, listenForPluginPanelActions: (handler: typeof panelActions.handler) => {
    panelActions.handler = handler;
    return actual.listenForPluginPanelActions(handler!);
  } };
});
vi.mock("./plugins/createPluginRuntime", async original => {
  const actual = await original<typeof import("./plugins/createPluginRuntime")>();
  return { ...actual, createPluginRuntime: (options: import("./plugins/createPluginRuntime").DesktopPluginRuntimeOptions) => {
    captured.runtime = actual.createPluginRuntime({ ...options,
      ...(captured.assistantContext ? { assistantContext: captured.assistantContext } : {}) });
    return captured.runtime;
  } };
});
class TestResizeObserver { observe() {} unobserve() {} disconnect() {} }

const na: MoleculeObject = {
  id: "na", type: "molecule", x: 190, y: 190, width: 20, height: 20, rotation: 0, style: {},
  structureFormat: "smiles", structure: "[Na+]",
  atoms: [{ id: "a0", element: "Na", x: 200, y: 200, formalCharge: 1, markCharge: 1 }],
  bonds: [], superatoms: [], rGroups: []
};
const eth: MoleculeObject = {
  id: "eth", type: "molecule", x: 216, y: 190, width: 42, height: 20, rotation: 0, style: {},
  structureFormat: "smiles", structure: "CC",
  atoms: [
    { id: "e0", element: "C", x: 226, y: 200, formalCharge: 0 },
    { id: "e1", element: "C", x: 248, y: 200, formalCharge: 0 }
  ],
  bonds: [{ id: "ee", fromAtomId: "e0", toAtomId: "e1", order: "single" }], superatoms: [], rGroups: []
};
const plus: ElectronMarkObject = {
  id: "plus", type: "electron-mark", markKind: "charge", charge: 1,
  anchor: { kind: "atom", objectId: "na", atomId: "a0" }, atomAssociation: "explicit",
  x: 208, y: 184, width: 12, height: 12, rotation: 0, style: {}
};
const lpE: ElectronMarkObject = {
  id: "lpE", type: "electron-mark", markKind: "lone-pair",
  anchor: { kind: "atom", objectId: "eth", atomId: "e1" },
  x: 250, y: 186, width: 12, height: 12, rotation: 0, style: {}
};
const free: ElectronMarkObject = {
  id: "free", type: "electron-mark", markKind: "charge", charge: 1,
  anchor: { kind: "point", point: { x: 500, y: 500 } }, atomAssociation: "explicit",
  x: 494, y: 494, width: 12, height: 12, rotation: 0, style: {}
};
const t1: TextObject = {
  id: "t1", type: "text", x: 400, y: 300, width: 40, height: 16, rotation: 0, style: {}, text: "Note", spans: []
};
const patchA: DocumentPatch = { op: "updateObject", objectId: "t1", changes: { style: { color: "#123456" } } };
const patchR: DocumentPatch = { op: "removeObject", objectId: "na" };

function W(scope: string[]): ChemDraftDocument {
  const blank = createEmptyDocument();
  return { ...blank, pages: [{ ...blank.pages[0]!, objects: [na, eth, plus, lpE, free, t1] }], selection: { objectIds: scope } };
}

const canonical = (smiles: string) => Molecule.fromSmiles(smiles).toIsomericSmiles();

function expectPinnedRecords(document: ChemDraftDocument) {
  const objects = document.pages[0]!.objects;
  const installedPlus = objects.find(object => object.id === "plus") as ElectronMarkObject;
  expect(installedPlus).toMatchObject({
    anchor: { kind: "atom", objectId: "na", atomId: "a0" }, atomAssociation: "explicit"
  });
  const installedLpE = objects.find(object => object.id === "lpE") as ElectronMarkObject;
  expect(installedLpE).toMatchObject({ anchor: { kind: "atom", objectId: "eth", atomId: "e1" } });
  expect(installedLpE).not.toHaveProperty("atomAssociation");
  expect(objects.find(object => object.id === "free")).toEqual(free);
  const installedNa = objects.find(object => object.id === "na") as MoleculeObject;
  expect(installedNa.atoms).toHaveLength(1);
  expect(installedNa.atoms.map(atom => atom.id)).toEqual(["a0"]);
  expect(installedNa.bonds).toEqual([]);
  expect(canonical(nativeSingleBondGraphSmiles(installedNa.atoms, installedNa.bonds))).toBe("[Na+]");
  expect(canonical(installedNa.structure)).toBe("[Na+]");
  expect(installedNa.atoms.find(atom => atom.id === "a0")).toMatchObject({ formalCharge: 1, markCharge: 1 });
  const installedEth = objects.find(object => object.id === "eth") as MoleculeObject;
  expect(installedEth.atoms).toHaveLength(2);
  expect(installedEth.atoms.map(atom => atom.id)).toEqual(["e0", "e1"]);
  expect(installedEth.bonds).toEqual([{ id: "ee", fromAtomId: "e0", toAtomId: "e1", order: "single" }]);
  expect(canonical(nativeSingleBondGraphSmiles(installedEth.atoms, installedEth.bonds))).toBe("CC");
  expect(canonical(installedEth.structure)).toBe("CC");
  for (const id of ["e0", "e1"]) {
    const atom = installedEth.atoms.find(candidate => candidate.id === id)!;
    expect(atom.formalCharge).toBe(0);
    expect(atom.markCharge ?? 0).toBe(0);
  }
  const installedMolecules = objects.filter((object): object is MoleculeObject => object.type === "molecule");
  for (const molecule of installedMolecules) {
    for (const atom of molecule.atoms) expect(atom.markRadicals ?? 0).toBe(0);
  }
  expect((objects.find(object => object.id === "t1") as TextObject).style.color).toBe("#123456");
}

let root: Root;
let container: HTMLDivElement;
const status = () => container.querySelector("[role=status]")?.textContent;
const canUndo = () => container.querySelector("main")!.getAttribute("data-can-undo");

async function rejectionOf(promise: Promise<unknown>) {
  return promise.then(() => undefined, (caught: unknown) => caught);
}

describe.each(["macos", "windows"] as const)("electron mark writer baselines (%s)", platform => {
  let chemistry: AssistantToolContext["chemistry"];
  beforeEach(() => {
    const vendor = resolve("packages", "rdkit-adapter", "vendor");
    const glue = resolve(vendor, "RDKit_minimal.js");
    const factory = new Function("require", "__dirname", `${readFileSync(glue, "utf8")}\n;return initRDKitModule;`)(
      createRequire(glue), vendor);
    setRdkitModuleLoader(() => factory({ wasmBinary: new Uint8Array(readFileSync(resolve(vendor, "RDKit_minimal.wasm"))) }));
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("localStorage", new MemoryStorage());
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    container = document.createElement("div"); document.body.append(container); root = createRoot(container);
    chemistry = { ...testContext().context.chemistry,
      inspectStructure: async (_format, value) => {
        const rdkit = await ensureRdkit();
        const molecule = rdkit.get_mol(value);
        if (!molecule) return { valid: false, reason: "Invalid structure" };
        try {
          const graph = JSON.parse((molecule as typeof molecule & { get_json(): string }).get_json());
          const identity = inspectHydrogenNormalizedIdentity(rdkit, value);
          if (!identity.valid) return identity;
          return { valid: true, canonicalSmiles: molecule.get_smiles!(),
            identitySmiles: identity.canonicalSmiles, formula: "test-only", warnings: [],
            heavyAtoms: graph.molecules.reduce((n: number, mol: { atoms: { z?: number }[] }) =>
              n + mol.atoms.filter(atom => (atom.z ?? graph.defaults?.atom?.z ?? 6) !== 1).length, 0) };
        } finally { molecule.delete(); }
      },
      structureFromSmiles: async ({ smiles }) => ({ available: true, built: true,
        object: createSmilesMolecule(getAssistantHistoryPort().read("initial")!, { x: 200, y: 200 },
          pastedStructureDepictionFromMolfile(await generateSmiles2DMolfile(smiles)), smiles) })
    };
    captured.assistantContext = () => ({ chemistry, now: () => new Date(), render: testContext().context.render });
  });
  afterEach(async () => {
    await act(async () => root.unmount()); container.remove();
    resetRdkitForTesting();
    captured.runtime = undefined; captured.assistantContext = undefined; captured.proposalAccept = undefined;
    panelActions.handler = undefined;
    vi.restoreAllMocks(); vi.unstubAllGlobals();
  });

  async function mount(drawing: ChemDraftDocument) {
    await act(async () => root.render(<MainWindow initialDocument={drawing} initialPaletteMode="hidden"
      initialRulersVisible={false} nativePalette={false} shortcutPlatform={platform} />));
    const port = getAssistantHistoryPort();
    return { port, push: vi.spyOn(port, "push"), amend: vi.spyOn(port, "amend") };
  }

  function registerWrite(handler: (context: PluginCommandContext) => Promise<unknown>) {
    const id = "org.chemdraft.writeScopeTest", command = "plugin.writeScopeTest.run";
    act(() => captured.runtime!.registerPlugin({ id, name: "Write scope test", version: "0.1.0", apiVersion: "^0.1.14",
      entry: "test.js", permissions: ["document.write"], contributes: { commands: [{ id: command, title: "Test" }] }
    }, { commandHandlers: { [command]: handler } }));
    return () => captured.runtime!.host.invokeCommand(command);
  }

  async function registerProposal(patch: DocumentPatch, reason: string) {
    const runtime = captured.runtime!;
    const id = "org.chemdraft.proposalTest";
    let proposalId!: string;
    await act(async () => {
      runtime.registerPlugin({ id, name: "Proposal test", version: "0.1.0", apiVersion: "^0.1.14",
        entry: "test.js", permissions: ["document.proposePatch"] });
      proposalId = runtime.host.proposePatch(id, { reason, patch }).id;
    });
    return { runtime, proposalId };
  }

  async function clickProposal(proposalId: string, completion?: () => Promise<void>) {
    await act(async () => { container.querySelector<HTMLButtonElement>(".patch-review-badge")!.click(); });
    await act(async () => {
      container.querySelector<HTMLButtonElement>(`[data-proposal-id="${proposalId}"] button`)!.click();
      await completion?.();
    });
  }

  async function undoOnce(before: ChemDraftDocument) {
    const port = getAssistantHistoryPort();
    await act(async () => { window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT,
      { detail: { commandId: forceDocumentHistoryCommandId("edit.undo") } })); });
    expect(port.read("initial")!.pages).toEqual(before.pages);
    expect(canUndo()).toBe("false");
  }

  async function call(name: string, input: unknown) {
    let result!: PluginAssistantToolResult;
    await act(async () => {
      const id = "org.chemdraft.normalizationTest";
      const command = "plugin.normalizationTest.run";
      captured.runtime!.registerPlugin({ id, name: "Normalization test", version: "0.1.0", apiVersion: "^0.1.14",
        entry: "test.js", permissions: [...AssistantCapabilityPermissions], contributes: { commands: [{ id: command, title: "Test" }] }
      }, { commandHandlers: { [command]: async context => {
        const request = await context.assistant!.beginRequest({ prompt: name });
        try { result = await context.assistant!.callTool({ name, input }); }
        finally { await context.assistant!.endRequest(request); }
      } } });
      await captured.runtime!.host.invokeCommand(command);
    });
    return result;
  }

  it("marks-one-ownership-rule | command write | accepted, pinned", async () => {
    const { port } = await mount(W(["t1"]));
    const before = port.read("initial")!;
    expect(canUndo()).toBe("false");
    const invoke = registerWrite(context => context.documents.applyPatch!({ reason: "Color text", patch: patchA }));
    await act(async () => { await expect(invoke()).resolves.toBeDefined(); });
    expect(status()).toBe("Write scope test: applied Test");
    expectPinnedRecords(port.read("initial")!);
    await undoOnce(before);
  });

  it("marks-one-ownership-rule | command write | refused, pinned", async () => {
    const { port } = await mount(W(["na"]));
    const before = port.read("initial")!;
    expect(canUndo()).toBe("false");
    const invoke = registerWrite(context => context.documents.applyPatch!({ reason: "Delete sodium", patch: patchR }));
    let error: unknown;
    await act(async () => { error = await rejectionOf(invoke()); });
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe('Plugin write refused: molecule "eth" was changed at atom "e0" (formal charge, mark charge), but was not selected when the command started.');
    expect(port.read("initial")).toBe(before);
    expect(canUndo()).toBe("false");
  });

  it("marks-one-ownership-rule | accepted proposal | accepted, pinned", async () => {
    const { port } = await mount(W([]));
    const before = port.read("initial")!;
    expect(canUndo()).toBe("false");
    const { runtime, proposalId } = await registerProposal(patchA, "Color text");
    expect(port.read("initial")).toBe(before);
    await clickProposal(proposalId);
    await act(async () => {
      await vi.waitFor(() => expect(runtime.host.listProposedPatches("pending")).toHaveLength(0));
    });
    expect(status()).toBe("Proposal test: applied proposal");
    expectPinnedRecords(port.read("initial")!);
    await undoOnce(before);
  });

  it("marks-one-ownership-rule | accepted proposal | refused, pinned", async () => {
    const drawing = W([]);
    const molecule = graphEditFixture(drawing, { name: "element", source: "CC" });
    molecule.structure = "CO";
    const { port } = await mount(drawing);
    const before = port.read("initial")!;
    expect(canUndo()).toBe("false");
    const { runtime, proposalId } = await registerProposal({
      op: "addObject", pageId: drawing.pages[0]!.id, object: molecule
    }, "Insert ethane");
    await clickProposal(proposalId, () => captured.proposalAccept!);
    expect(status()).toBe("Plugin change not applied: the stored structure doesn't match the drawn atoms.");
    expect(port.read("initial")).toBe(before);
    expect(runtime.host.listProposedPatches("pending")).toHaveLength(1);
    expect(canUndo()).toBe("false");
  });

  it("marks-one-ownership-rule | assistant write | accepted, pinned", async () => {
    const { port, push, amend } = await mount(W(["t1"]));
    expect(canUndo()).toBe("false");
    let writeResult: unknown;
    vi.mocked(callAssistantTool).mockImplementationOnce(async context => {
      const written = await context.write(patchA);
      writeResult = written;
      return { content: [{ type: "text", text: "Styled" }], structuredContent: written };
    });
    const result = await call("style_objects", { objectIds: ["t1"], style: {} });
    expect(writeResult).toEqual({ objectIds: ["t1"] });
    expect(result.isError, JSON.stringify(result)).not.toBe(true);
    expect(push).toHaveBeenCalledTimes(1);
    expect(amend).not.toHaveBeenCalled();
    expectPinnedRecords(port.read("initial")!);
  });

  it("marks-one-ownership-rule | assistant write | refused, pinned", async () => {
    const { port, push, amend } = await mount(W(["na"]));
    const before = port.read("initial")!;
    expect(canUndo()).toBe("false");
    let writeError: unknown;
    vi.mocked(callAssistantTool).mockImplementationOnce(async context => {
      try {
        const written = await context.write(patchR);
        return { content: [{ type: "text", text: "Deleted" }], structuredContent: written };
      } catch (caught) {
        writeError = caught;
        throw caught;
      }
    });
    const callError = await rejectionOf(call("style_objects", { objectIds: ["na"], style: {} }));
    expect(callError).toBe(writeError);
    expect(writeError).toBeInstanceOf(Error);
    expect((writeError as Error).message).toBe("refused: desktop normalization would change or remove unselected molecule eth; choose another position.");
    expect(push).not.toHaveBeenCalled();
    expect(amend).not.toHaveBeenCalled();
    expect(port.read("initial")).toBe(before);
    expect(canUndo()).toBe("false");
  });
});
