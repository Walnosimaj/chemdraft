import { structureFromSmilesForPlugin } from "./plugins/pluginChemistry";
// @vitest-environment jsdom
import { act } from "react";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AssistantCapabilityPermissions, PluginPanelReportSchema, ProposedDocumentPatchSchema, type PluginCommandContext, type PluginAssistantToolResult } from "@chemdraft/plugin-api";
import { applyPatch, createEmptyDocument, DocumentStylePreset, nativeDrawingStyleFromObjectStyle, type BracketObject, type ChemDraftDocument, type DocumentObject, type ElectronMarkObject, type MoleculeObject } from "@chemdraft/chem-core";
import { applyMoleculeTargetBondLength, createSmilesMolecule, inspectHydrogenNormalizedIdentity, pastedStructureDepictionFromMolfile, resolveStructureTemplateName, setReactionArrowConditions } from "@chemdraft/document-workflow-core";
import { ensureRdkit, generateSmiles2DMolfile, setRdkitModuleLoader } from "../../../packages/rdkit-adapter/src/conformer";
import { depictSmiles2D } from "@chemdraft/ocl-adapter";
import { applyChargeToolAtPoint, createNativeArtLineGraphicObject, normalizeCommittedDocument } from "./documentWorkflow";
import * as workflow from "./documentWorkflow";
import { getAssistantHistoryPort, guardWithWriteBase } from "./assistant/historyPort";
import { getAssistantTransactions } from "./assistant/assistantTransaction";
import { buildMoveObjects, inspectMolecule } from "./assistant/writeBuilder";
import { testContext } from "./assistant/tools/testContext";
import type { AssistantToolContext } from "./assistant/AssistantToolContext";
import { pluginPanelWindowId, requestPluginPanelAction } from "./plugins/panelBridge";
import { MainWindow } from "./MainWindow";
import { commitUserEditForTests } from "./testing/userEditCommit";
import type { DesktopPluginRuntime } from "./plugins/createPluginRuntime";
import { MemoryStorage } from "./testSupport/memoryStorage";
import { DOM_COMMAND_EVENT } from "./window-manager";
import { isBrowserReloadChord, wasBrowserReloadPrevented } from "./browserReloadGuard";
import { NATIVE_CANVAS_MENU_CLOSED_EVENT } from "./CanvasContextMenu";
import { forceDocumentHistoryCommandId } from "./editHistoryRouting";
import { assertPluginDocumentWriteScope } from "@chemdraft/plugin-host";
import { expectStoredGraph, graphEditChanges, graphEditFixture, pluginGraphEdits } from "./testSupport/pluginGraphEdits";
import { deferred } from "./testSupport/deferred";
import * as identityClient from "./depiction2d/identityClient";

vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("./plugins/rdkitAppLoader", () => ({ loadRdkitWithAppLoader: (load: () => Promise<unknown>) => load() }));
// Keep the ruler's DOM hit surface; jsdom does not implement its canvas painting context.
vi.mock("@scena/react-ruler", () => ({ default: () => <canvas /> }));
const captured = vi.hoisted(() => ({ runtime: undefined as DesktopPluginRuntime | undefined,
  assistantContext: undefined as import("./plugins/createPluginRuntime").DesktopPluginRuntimeOptions["assistantContext"] }));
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
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
class TestResizeObserver { observe() {} unobserve() {} disconnect() {} }
const pluginId = "org.chemdraft.overlayTest";
const overlayId = `overlay.overlayTest.${"long".repeat(20)}`;
const commandId = "plugin.overlayTest.submit";
const selectId = "plugin.overlayTest.select";
const foreignId = "plugin.foreignOverlay.run";
const submit = vi.fn<(context: PluginCommandContext) => Promise<void>>();
const select = vi.fn<(context: PluginCommandContext) => Promise<void>>();
let root: Root;
let container: HTMLDivElement;

/** A refusal's message is the plain user sentence, exactly, and never names the molecule. */
async function expectUserRefusal(write: Promise<unknown>, sentence: string, moleculeId: string) {
  const error = await write.then(() => undefined, (caught: unknown) => caught);
  expect(error).toBeInstanceOf(Error);
  expect((error as Error).message).toBe(sentence);
  expect((error as Error).message).not.toContain(moleculeId);
}

describe("assistant writes through mounted desktop normalization", () => {
  let chemistry: AssistantToolContext["chemistry"];
  beforeEach(() => {
    // jsdom rewrites import.meta.url to HTTP, so load the real vendored WASM by filesystem path.
    const glue = resolve("packages/rdkit-adapter/vendor/RDKit_minimal.js");
    const factory = new Function("require", "__dirname", `${readFileSync(glue, "utf8")}\n;return initRDKitModule;`)(
      createRequire(glue), resolve("packages/rdkit-adapter/vendor"));
    setRdkitModuleLoader(() => factory({ wasmBinary: new Uint8Array(readFileSync(resolve("packages/rdkit-adapter/vendor/RDKit_minimal.wasm"))) }));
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
    captured.runtime = undefined; captured.assistantContext = undefined;
    vi.restoreAllMocks(); vi.unstubAllGlobals();
  });

  async function mount(drawing: ChemDraftDocument) {
    await act(async () => root.render(<MainWindow initialDocument={drawing} initialPaletteMode="hidden"
      initialRulersVisible={false} nativePalette={false} />));
    const port = getAssistantHistoryPort();
    return { port, push: vi.spyOn(port, "push"), amend: vi.spyOn(port, "amend"), select: vi.spyOn(port, "select") };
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

  it("pastes beta-CD SMILES with template status, selection and one undo", async () => {
    const { port } = await mount(createEmptyDocument());
    const template = resolveStructureTemplateName("beta-cyclodextrin")!;
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: { types: ["text/plain"],
      getData: (type: string) => type === "text/plain" ? template.smiles : "" } });
    await act(async () => {
      window.dispatchEvent(event);
      // Pasting now includes RDKit identity verification.
      await vi.waitFor(() => expect(port.read("initial")!.pages[0]!.objects).toHaveLength(1), { timeout: process.env.CI ? 30_000 : 10_000 });
    });
    const after = port.read("initial")!;
    expect(after.selection.objectIds).toEqual([after.pages[0]!.objects[0]!.id]);
    expect(container.querySelector("[role=status]")?.textContent).toContain("Used the β-Cyclodextrin template layout");
    await act(async () => { window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "edit.undo" } })); });
    expect(port.read("initial")!.pages[0]!.objects).toHaveLength(0);
    expect(container.querySelector("[role=status]")?.textContent).toContain("Undid Paste SMILES");
  }, 60_000);

  it("uses template layouts in a pasted SMILES list, with unique selected ids and one undo", async () => {
    const { port } = await mount(createEmptyDocument());
    const template = resolveStructureTemplateName("beta-cyclodextrin")!;
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: { types: ["text/plain"],
      getData: (type: string) => type === "text/plain" ? `${template.smiles}\n${template.smiles}` : "" } });
    await act(async () => {
      window.dispatchEvent(event);
      await vi.waitFor(() => expect(port.read("initial")!.pages[0]!.objects).toHaveLength(2), { timeout: 5000 });
    });
    const after = port.read("initial")!;
    expect(new Set(after.selection.objectIds).size).toBe(2);
    expect(after.pages[0]!.objects.every(object => object.style.source === `structure-template:${template.id}`)).toBe(true);
    expect(container.querySelector("[role=status]")?.textContent).toContain("Used the β-Cyclodextrin template layout");
    await act(async () => { window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "edit.undo" } })); });
    expect(port.read("initial")!.pages[0]!.objects).toHaveLength(0);
  }, 60_000);

  it.each(["insert_structures", "edit_structure"])("%s uses beta-CD layout at default size in one selected undo entry with status", async name => {
    const drawing = name === "insert_structures" ? createEmptyDocument() : testContext().context.getDocument()!;
    const old = drawing.pages[0]!.objects.find(object => object.type === "molecule");
    if (old) drawing.selection.objectIds = [old.id];
    const { port, push, amend } = await mount(drawing);
    chemistry.structureFromSmiles = request => structureFromSmilesForPlugin(request, () => port.read("initial"));
    const template = resolveStructureTemplateName("beta-cyclodextrin")!;
    const result = await call(name, name === "insert_structures"
      ? { items: [{ kind: "molecule", smiles: template.smiles }] }
      : { objectId: old!.id, smiles: template.smiles });
    expect(result.isError, JSON.stringify(result)).not.toBe(true);
    const after = port.read("initial")!;
    const ids = result.structuredContent!.objectIds as string[];
    const selectedIds = ids.filter(id => after.pages[0]!.objects.some(object => object.id === id));
    expect(after.selection.objectIds).toEqual(selectedIds);
    const molecule = after.pages[0]!.objects.find(object => selectedIds.includes(object.id))! as MoleculeObject;
    expect(molecule.style.source).toBe(`structure-template:${template.id}`);
    const atoms = new Map(molecule.atoms.map(atom => [atom.id, atom]));
    const mean = molecule.bonds.reduce((sum, bond) => {
      const a = atoms.get(bond.fromAtomId)!, b = atoms.get(bond.toAtomId)!;
      return sum + Math.hypot(a.x - b.x, a.y - b.y);
    }, 0) / molecule.bonds.length;
    expect(Math.abs(mean - DocumentStylePreset.drawing.bondLengthPx)).toBeLessThan(1e-6);
    expect(push).toHaveBeenCalledTimes(1);
    expect(amend).not.toHaveBeenCalled();
    expect(container.querySelector("[role=status]")?.textContent).toContain("Used the β-Cyclodextrin template layout");
  }, 60_000);

  it.each([
    { selectedMark: false, kind: "charge" }, { selectedMark: true, kind: "charge" },
    { selectedMark: false, kind: "lone-pair" }, { selectedMark: true, kind: "radical-dot" }
  ] as const)("refuses a relative move that would attach a $kind mark (selected: $selectedMark), without changing document or history", async ({ selectedMark, kind }) => {
    const fixture = testContext();
    // Keep an existing 28px molecule: the 22px default's 25.3px association radius
    // cannot bridge placement's 8px molecule padding + 12px gap + 9px mark half-width.
    // Merely shrinking the offset makes placement move the atom at least 29px away.
    fixture.replace(applyMoleculeTargetBondLength(fixture.context.getDocument()!, [fixture.molecule.id], 28));
    const input = { objectIds: [fixture.molecule.id], to: { relativeTo: fixture.text.id, side: "right" as const } };
    const drawing = fixture.context.getDocument()!;
    const planned = applyPatch(drawing, buildMoveObjects(fixture.context, input).patch);
    const moved = planned.pages[0]!.objects.find(object => object.id === fixture.molecule.id)! as MoleculeObject;
    const atom = moved.atoms[0]!;
    // Just outside one bond length, but inside the 1.15-bond association radius.
    const markOffset = nativeDrawingStyleFromObjectStyle(moved.style).bondLengthPx * 1.1;
    const withMark = applyChargeToolAtPoint(drawing, kind === "charge" ? 1 : { kind }, { x: atom.x - markOffset, y: atom.y });
    const mark = withMark.pages[0]!.objects.find(object => object.type === "electron-mark")!;
    const { port, push, amend, select } = await mount(applyPatch(withMark, { op: "setSelection",
      objectIds: [fixture.molecule.id, ...(selectedMark ? [mark.id] : [])] }));
    const before = port.read("initial")!;
    expect(before.pages[0]!.objects.find(object => object.id === mark.id)).toMatchObject({ anchor: { kind: "point" } });
    // Replan with the mark present, as the live tool does, and prove the unsafe
    // normalized result would attach it before asserting that the host refuses it.
    const unsafe = normalizeCommittedDocument(applyPatch(before,
      buildMoveObjects({ ...fixture.context, getDocument: () => before }, input).patch));
    expect(unsafe.pages[0]!.objects.find(object => object.id === mark.id)).toMatchObject({
      anchor: { kind: "atom", objectId: moved.id, atomId: atom.id }
    });
    expect((await inspectMolecule({ ...fixture.context, chemistry }, before.pages[0]!.objects[0] as MoleculeObject)).canonicalSmiles).toBe("CC");
    const result = await call("move_objects", input);
    // Before the guard, this mounted path reported success with [] warnings and committed
    // [CH2+]C instead of CC, while changing the unselected mark's anchor from point to atom.
    expect(result.isError, JSON.stringify(result)).toBe(true);
    expect(result.content[0]).toMatchObject({ text: expect.stringContaining(selectedMark
      ? kind === "charge" ? "change its atom count or charges" : "canonical isomeric SMILES"
      : `attach the unselected ${kind} mark ${mark.id}`) });
    const after = port.read("initial")!;
    expect(after).toBe(before);
    expect(push).not.toHaveBeenCalled(); expect(amend).not.toHaveBeenCalled(); expect(select).not.toHaveBeenCalled();
  });

  it("refuses a keep-position replacement that would absorb a floating charge mark atomically", async () => {
    const fixture = testContext();
    const drawing = fixture.context.getDocument()!;
    const replacement = createSmilesMolecule(drawing, { x: 250, y: 250 },
      pastedStructureDepictionFromMolfile(await generateSmiles2DMolfile("CCCCCCCC")), "CCCCCCCC");
    const terminal = replacement.atoms.reduce((left, atom) => atom.x < left.x ? atom : left);
    const withMark = applyChargeToolAtPoint(drawing, 1, terminal);
    const mark = withMark.pages[0]!.objects.find(object => object.type === "electron-mark")!;
    const { port, push, amend, select } = await mount(applyPatch(withMark, { op: "setSelection", objectIds: [fixture.molecule.id] }));
    const before = port.read("initial")!;
    expect(before.pages[0]!.objects.find(object => object.id === mark.id)).toMatchObject({ anchor: { kind: "point" } });
    const result = await call("edit_structure", { objectId: fixture.molecule.id, smiles: "CCCCCCCC", keepPosition: true });
    expect(result.isError, JSON.stringify(result)).toBe(true);
    expect(result.content[0]).toMatchObject({ text: expect.stringContaining(`unselected charge mark ${mark.id}`) });
    expect(port.read("initial")).toBe(before);
    expect(push).not.toHaveBeenCalled(); expect(amend).not.toHaveBeenCalled(); expect(select).not.toHaveBeenCalled();
  });

  it("automatically inserts away from a floating charge mark and records the unchanged mark", async () => {
    const drawing = applyChargeToolAtPoint(createEmptyDocument(), 1, { x: 300, y: 300 });
    captured.assistantContext = () => ({ chemistry, now: () => new Date(), render: testContext().context.render,
      getViewportRect: () => ({ x: 100, y: 100, width: 400, height: 400 }) });
    const { port, push } = await mount(applyPatch(drawing, { op: "setSelection", objectIds: [] }));
    const before = port.read("initial")!;
    const mark = before.pages[0]!.objects[0]!;
    const result = await call("insert_structures", { items: [{ kind: "molecule", smiles: "CC" }] });
    expect(result.isError, JSON.stringify(result)).not.toBe(true);
    const after = port.read("initial")!;
    expect(after.pages[0]!.objects.find(object => object.id === mark.id)).toEqual(mark);
    const molecule = after.pages[0]!.objects.find(object => object.type === "molecule")! as MoleculeObject;
    expect((await inspectMolecule({ ...testContext().context, chemistry }, molecule)).canonicalSmiles).toBe("CC");
    expect(push).toHaveBeenCalledOnce();
    expect(after.selection.objectIds).toEqual([molecule.id]);
  });

  it.each(["move_objects", "insert_structures", "edit_structure"])("keeps ordinary %s writes working", async name => {
    const fixture = testContext();
    const { port, push } = await mount(applyPatch(fixture.context.getDocument()!, { op: "setSelection", objectIds: [fixture.molecule.id] }));
    const input = name === "move_objects" ? { objectIds: [fixture.molecule.id], to: { relativeTo: fixture.text.id, side: "right" } }
      : name === "insert_structures" ? { items: [{ kind: "molecule", smiles: "CO" }] }
        : { objectId: fixture.molecule.id, smiles: "CO", keepPosition: true };
    const result = await call(name, input);
    expect(result.isError, JSON.stringify(result)).not.toBe(true);
    const after = port.read("initial")!;
    const molecule = after.pages[0]!.objects.find(object => after.selection.objectIds.includes(object.id))! as MoleculeObject;
    expect((await inspectMolecule({ ...fixture.context, chemistry }, molecule)).canonicalSmiles).toBe(name === "move_objects" ? "CC" : "CO");
    expect(push).toHaveBeenCalledOnce();
  });
});

describe("plugin direct writes through mounted desktop normalization", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", new MemoryStorage());
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount()); container.remove();
    captured.runtime = undefined;
    vi.restoreAllMocks(); vi.unstubAllGlobals();
  });

  async function mount(drawing: ChemDraftDocument, platform?: "macos" | "windows") {
    await act(async () => root.render(<MainWindow initialDocument={drawing} initialPaletteMode="hidden"
      initialRulersVisible={false} nativePalette={false} shortcutPlatform={platform} />));
    return getAssistantHistoryPort();
  }
  function registerWrite(handler: (context: PluginCommandContext) => Promise<unknown>) {
    const id = "org.chemdraft.writeScopeTest", command = "plugin.writeScopeTest.run";
    act(() => captured.runtime!.registerPlugin({ id, name: "Write scope test", version: "0.1.0", apiVersion: "^0.1.14",
      entry: "test.js", permissions: ["document.write"], contributes: { commands: [{ id: command, title: "Test" }] }
    }, { commandHandlers: { [command]: handler } }));
    return () => captured.runtime!.host.invokeCommand(command);
  }
  function chargeMark(molecule: MoleculeObject, charge = 1): ElectronMarkObject {
    const atom = molecule.atoms[0]!;
    return { id: "inserted_charge", type: "electron-mark", markKind: "charge", charge,
      atomAssociation: "explicit", anchor: { kind: "atom", objectId: molecule.id, atomId: atom.id },
      x: atom.x + 12, y: atom.y - 12, width: 18, height: 18, rotation: 0, style: {} };
  }

  it.each(pluginGraphEdits)("refreshes stored chemistry after a direct plugin $name edit and round-trips it in history", async edit => {
    const blank = createEmptyDocument();
    const pageId = blank.pages[0]!.id;
    const molecule = graphEditFixture(blank, edit, edit.name === "element");
    const text = testContext(false).text;
    const port = await mount(applyPatch(blank, { op: "batch", patches: [
      { op: "addObject", pageId, object: molecule }, { op: "addObject", pageId, object: text },
      { op: "setSelection", pageId, objectIds: [molecule.id, text.id] }
    ] }));
    const before = port.read("initial")!;
    const original = before.pages[0]!.objects[0]! as MoleculeObject;
    const invoke = registerWrite(context => context.documents.applyPatch!({ reason: "Edit atom graph", patch: {
      op: "updateObject", objectId: molecule.id, changes: graphEditChanges(original, edit)
    } }));
    await act(async () => { await expect(invoke()).resolves.toMatchObject({ applied: true, objectIds: [molecule.id] }); });
    const after = port.read("initial")!;
    expect(after.selection.objectIds).toEqual([molecule.id]);
    await expectStoredGraph(after.pages[0]!.objects[0]! as MoleculeObject, edit);

    async function history(commandId: "edit.undo" | "edit.redo") {
      await act(async () => { window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT,
        { detail: { commandId: forceDocumentHistoryCommandId(commandId) } })); });
    }
    await history("edit.undo");
    expect(port.read("initial")!.pages).toEqual(before.pages);
    expect(container.querySelector("[role=status]")?.textContent).toContain("Undid Write scope test: Test");
    const undone = port.read("initial");
    await history("edit.undo");
    expect(port.read("initial")).toBe(undone);
    await history("edit.redo");
    expect(port.read("initial")!.pages).toEqual(after.pages);
  }, 20_000);

  it("refreshes stored chemistry when the user accepts a graph-editing proposal", async () => {
    const blank = createEmptyDocument();
    const pageId = blank.pages[0]!.id;
    const edit = pluginGraphEdits[0];
    const molecule = graphEditFixture(blank, edit);
    const port = await mount(applyPatch(blank, { op: "addObject", pageId, object: molecule }));
    const before = port.read("initial")!;
    const runtime = captured.runtime!;
    const id = "org.chemdraft.proposalTest";
    let proposalId!: string;
    await act(async () => {
      runtime.registerPlugin({ id, name: "Proposal test", version: "0.1.0", apiVersion: "^0.1.14",
        entry: "test.js", permissions: ["document.proposePatch"] });
      proposalId = runtime.host.proposePatch(id, { reason: "Edit element", patch: {
        op: "updateObject", objectId: molecule.id, changes: graphEditChanges(molecule, edit)
      } }).id;
    });
    expect(port.read("initial")).toBe(before);
    await act(async () => { container.querySelector<HTMLButtonElement>(".patch-review-badge")!.click(); });
    await act(async () => {
      container.querySelector<HTMLButtonElement>(`[data-proposal-id="${proposalId}"] button`)!.click();
      await vi.waitFor(() => expect(runtime.host.listProposedPatches("pending")).toHaveLength(0));
    });
    const after = port.read("initial")!;
    expect(after.selection.objectIds).toEqual([molecule.id]);
    await expectStoredGraph(after.pages[0]!.objects[0]! as MoleculeObject, edit);
    async function history(commandId: "edit.undo" | "edit.redo") {
      await act(async () => { window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT,
        { detail: { commandId: forceDocumentHistoryCommandId(commandId) } })); });
    }
    await history("edit.undo");
    expect(port.read("initial")).toEqual(before);
    expect(container.querySelector("[role=status]")?.textContent).toContain("Undid Proposal test: Apply Proposal");
    await history("edit.redo");
    expect(port.read("initial")).toEqual(after);
  }, 20_000);

  it.each([
    ["stale structure", "Plugin write refused: the stored structure doesn't match the drawn atoms."],
    ["stale cached SMILES", "Plugin write refused: the stored structure doesn't match the drawn atoms."],
    ["stale formula", /^Plugin write refused: the formula doesn't match the drawn (structure|atoms)\.$/],
    ["an empty graph", "Plugin write refused: the molecule has no drawn atoms to check against."]
  ] as const)("refuses a direct insertion with %s", async (mismatch, failure) => {
    const blank = createEmptyDocument();
    const molecule = graphEditFixture(blank, { name: "element", source: "CO" });
    if (mismatch === "stale structure") molecule.structure = "CC";
    if (mismatch === "stale cached SMILES") molecule.compatibility!.unknown.smiles = "CC";
    if (mismatch === "stale formula") molecule.chemistry = { ...molecule.chemistry!, formula: "C2H6" };
    if (mismatch === "an empty graph") { molecule.atoms = []; molecule.bonds = []; }
    const port = await mount(blank);
    const before = port.read("initial")!;
    const invoke = registerWrite(context => context.documents.applyPatch!({ reason: "Insert inconsistent molecule", patch: {
      op: "addObject", pageId: blank.pages[0]!.id, object: molecule
    } }));
    await act(async () => {
      if (typeof failure === "string") await expectUserRefusal(invoke(), failure, molecule.id);
      else await expect(invoke()).rejects.toThrow(failure);
    });
    expect(port.read("initial")).toBe(before);
  }, 20_000);

  it.each([false, true])("skips inspection for unchanged or restyled atoms (restyled=%s)", async restyled => {
    const blank = createEmptyDocument();
    const pageId = blank.pages[0]!.id;
    const molecule = graphEditFixture(blank, pluginGraphEdits[0]);
    await mount(applyPatch(blank, { op: "batch", patches: [
      { op: "addObject", pageId, object: molecule }, { op: "setSelection", pageId, objectIds: [molecule.id] }
    ] }));
    const inspect = vi.spyOn(identityClient, "inspectStructureOffThread");
    const atoms = restyled ? molecule.atoms.map(atom => ({ ...atom, labelVisible: true })) : molecule.atoms;
    const invoke = registerWrite(context => context.documents.applyPatch!({ reason: "Update atom labels", patch: {
      op: "updateObject", objectId: molecule.id, changes: { atoms }
    } }));
    await act(async () => { await expect(invoke()).resolves.toMatchObject({ applied: true }); });
    expect(inspect).not.toHaveBeenCalled();
  });

  it("skips inspection when a whole alkene is rotated and moved as one unit", async () => {
    const blank = createEmptyDocument();
    const pageId = blank.pages[0]!.id;
    const molecule = graphEditFixture(blank, pluginGraphEdits.find(edit => edit.name === "coordinate-only E/Z")!);
    await mount(applyPatch(blank, { op: "batch", patches: [
      { op: "addObject", pageId, object: molecule }, { op: "setSelection", pageId, objectIds: [molecule.id] }
    ] }));
    const inspect = vi.spyOn(identityClient, "inspectStructureOffThread");
    const cx = molecule.atoms.reduce((sum, atom) => sum + atom.x, 0) / molecule.atoms.length;
    const cy = molecule.atoms.reduce((sum, atom) => sum + atom.y, 0) / molecule.atoms.length;
    const cos = Math.cos(Math.PI / 3), sin = Math.sin(Math.PI / 3);
    // A rotation keeps both double-bond sides, so the E isomer cannot change.
    const atoms = molecule.atoms.map(atom => ({ ...atom,
      x: cx + 15 + (atom.x - cx) * cos - (atom.y - cy) * sin, y: cy + 10 + (atom.x - cx) * sin + (atom.y - cy) * cos }));
    const invoke = registerWrite(context => context.documents.applyPatch!({ reason: "Rotate molecule", patch: {
      op: "updateObject", objectId: molecule.id, changes: { atoms }
    } }));
    await act(async () => { await expect(invoke()).resolves.toMatchObject({ applied: true }); });
    expect(inspect).not.toHaveBeenCalled();
  });

  /** The E-but-2-ene fixture with explicit coordinates for the alkene ends and their substituents. */
  function alkeneAt(blank: ChemDraftDocument, place: (role: "start" | "end" | "startSubstituent" | "endSubstituent") => { x: number; y: number }) {
    const molecule = graphEditFixture(blank, pluginGraphEdits.find(edit => edit.name === "coordinate-only E/Z")!);
    const alkene = molecule.bonds.find(bond => bond.order === "double")!;
    const role = (id: string) => id === alkene.fromAtomId ? "start" : id === alkene.toAtomId ? "end" :
      molecule.bonds.some(bond => bond !== alkene && [bond.fromAtomId, bond.toAtomId].includes(id) &&
        [bond.fromAtomId, bond.toAtomId].includes(alkene.fromAtomId)) ? "startSubstituent" : "endSubstituent";
    molecule.atoms = molecule.atoms.map(atom => ({ ...atom, ...place(role(atom.id)) }));
    return { molecule, role };
  }

  it("verifies a large-coordinate edit that moves one alkene substituent across the axis", async () => {
    const blank = createEmptyDocument();
    const pageId = blank.pages[0]!.id;
    // Extent 1e9 lets the similarity fit absorb a 2-unit move; the substituent still changes sides.
    const { molecule, role } = alkeneAt(blank, which => ({ start: { x: 300, y: 250 }, end: { x: 300 + 1e9, y: 250 },
      startSubstituent: { x: 299, y: 251 }, endSubstituent: { x: 301 + 1e9, y: 249 } })[which]);
    const port = await mount(applyPatch(blank, { op: "batch", patches: [
      { op: "addObject", pageId, object: molecule }, { op: "setSelection", pageId, objectIds: [molecule.id] }
    ] }));
    const before = port.read("initial")!;
    const inspect = vi.spyOn(identityClient, "inspectStructureOffThread");
    const atoms = molecule.atoms.map(atom => role(atom.id) === "startSubstituent" ? { ...atom, y: 249 } : atom);
    const invoke = registerWrite(context => context.documents.applyPatch!({ reason: "Move substituent", patch: {
      op: "updateObject", objectId: molecule.id, changes: { atoms }
    } }));
    await act(async () => { await expect(invoke()).resolves.toMatchObject({ applied: true, objectIds: [molecule.id] }); });
    expect(inspect).toHaveBeenCalled();
    expect(port.read("initial")).not.toBe(before);
    await expectStoredGraph(port.read("initial")!.pages[0]!.objects[0]! as MoleculeObject,
      pluginGraphEdits.find(edit => edit.name === "coordinate-only E/Z")!);
  }, 20_000);

  it("verifies a near-collinear substituent that crosses the double-bond axis", async () => {
    const blank = createEmptyDocument();
    const pageId = blank.pages[0]!.id;
    const { molecule, role } = alkeneAt(blank, which => ({ start: { x: 300, y: 250 }, end: { x: 320, y: 250 },
      startSubstituent: { x: 280, y: 250 + 1e-5 }, endSubstituent: { x: 330, y: 250 - 17.32 } })[which]);
    const port = await mount(applyPatch(blank, { op: "batch", patches: [
      { op: "addObject", pageId, object: molecule }, { op: "setSelection", pageId, objectIds: [molecule.id] }
    ] }));
    const before = port.read("initial")!;
    const inspect = vi.spyOn(identityClient, "inspectStructureOffThread");
    const atoms = molecule.atoms.map(atom => role(atom.id) === "startSubstituent" ? { ...atom, y: 250 - 1e-5 } : atom);
    const invoke = registerWrite(context => context.documents.applyPatch!({ reason: "Move substituent", patch: {
      op: "updateObject", objectId: molecule.id, changes: { atoms }
    } }));
    // Neither drawing gives the alkene a side, so its stored E isomer cannot be confirmed.
    await act(async () => { await expectUserRefusal(invoke(), "Plugin write refused: the stored structure doesn't match the drawn atoms.", molecule.id); });
    expect(inspect).toHaveBeenCalled();
    expect(port.read("initial")).toBe(before);
  }, 20_000);

  /** (R)-1-aminoethanol drawn with its nitrogen wedged up from the stereocentre, at explicit
   * coordinates for the stereocentre's three neighbours. */
  function stereocentreAt(blank: ChemDraftDocument, place: (element: "centre" | "C" | "N" | "O") => { x: number; y: number }) {
    const molecule = graphEditFixture(blank, { name: "element", source: "C[C@H](N)O" });
    const centre = molecule.bonds.find(bond => bond.display?.bondStyle === "wedge")!.fromAtomId;
    expect(molecule.atoms.find(atom => atom.id === centre)?.element).toBe("C");
    const role = (id: string) => id === centre ? "centre" : molecule.atoms.find(atom => atom.id === id)!.element as "C" | "N" | "O";
    molecule.atoms = molecule.atoms.map(atom => ({ ...atom, ...place(role(atom.id)) }));
    return { molecule, role };
  }
  async function storedConfiguration(molecule: MoleculeObject) {
    const result = await identityClient.inspectStructureOffThread(molecule.structureFormat === "smiles" ? "smiles" : "molfile",
      molecule.structure, undefined, undefined, "writeIdentity");
    if (!result.valid) throw new Error(result.reason);
    return result.identitySmiles;
  }
  async function moveStereocentreAtoms(molecule: MoleculeObject, atoms: MoleculeObject["atoms"]) {
    const invoke = registerWrite(context => context.documents.applyPatch!({ reason: "Move atoms", patch: {
      op: "updateObject", objectId: molecule.id, changes: { atoms }
    } }));
    let result: unknown;
    await act(async () => { result = await invoke(); });
    return result;
  }

  it("verifies a large-coordinate edit that moves one wedge neighbour across another", async () => {
    const blank = createEmptyDocument();
    const pageId = blank.pages[0]!.id;
    // Extent 1e9 lets the similarity fit absorb a 2-unit move; the oxygen still crosses the methyl's ray.
    const { molecule, role } = stereocentreAt(blank, which => ({ centre: { x: 300, y: 255.5 }, C: { x: 300 + 1e9, y: 255.5 },
      N: { x: 300, y: 233.5 }, O: { x: 305, y: 256.5 } })[which]);
    const port = await mount(applyPatch(blank, { op: "batch", patches: [
      { op: "addObject", pageId, object: molecule }, { op: "setSelection", pageId, objectIds: [molecule.id] }
    ] }));
    const before = port.read("initial")!;
    const inspect = vi.spyOn(identityClient, "inspectStructureOffThread");
    const atoms = molecule.atoms.map(atom => role(atom.id) === "O" ? { ...atom, y: 254.5 } : atom);
    await expect(moveStereocentreAtoms(molecule, atoms)).resolves.toMatchObject({ applied: true, objectIds: [molecule.id] });
    expect(inspect).toHaveBeenCalled();
    const after = port.read("initial")!.pages[0]!.objects[0]! as MoleculeObject;
    expect(after).not.toBe(before.pages[0]!.objects[0]);
    // The drawn configuration inverted, so the stored R must become S and never stay R.
    expect(await storedConfiguration(after)).toBe(await storedConfiguration({ ...after, structure: "C[C@@H](N)O", structureFormat: "smiles" }));
    expect(after.compatibility?.unknown.smiles).toBe("C[C@@H](N)O");
    expect(after.chemistry?.stereochemistry.join(" ")).toMatch(/\(S\)/);
    expect(after.chemistry?.stereochemistry.join(" ")).not.toMatch(/\(R\)/);
  }, 20_000);

  it("skips inspection when a wedged stereocentre is rotated and moved as one unit", async () => {
    const blank = createEmptyDocument();
    const pageId = blank.pages[0]!.id;
    const molecule = graphEditFixture(blank, { name: "element", source: "C[C@H](N)O" });
    const port = await mount(applyPatch(blank, { op: "batch", patches: [
      { op: "addObject", pageId, object: molecule }, { op: "setSelection", pageId, objectIds: [molecule.id] }
    ] }));
    const stored = port.read("initial")!.pages[0]!.objects[0]! as MoleculeObject;
    const inspect = vi.spyOn(identityClient, "inspectStructureOffThread");
    const cx = molecule.atoms.reduce((sum, atom) => sum + atom.x, 0) / molecule.atoms.length;
    const cy = molecule.atoms.reduce((sum, atom) => sum + atom.y, 0) / molecule.atoms.length;
    const cos = Math.cos(Math.PI / 3), sin = Math.sin(Math.PI / 3);
    // A rotation keeps the turn between every pair of the stereocentre's neighbours, so R cannot change.
    const atoms = molecule.atoms.map(atom => ({ ...atom,
      x: cx + 15 + (atom.x - cx) * cos - (atom.y - cy) * sin, y: cy + 10 + (atom.x - cx) * sin + (atom.y - cy) * cos }));
    await expect(moveStereocentreAtoms(molecule, atoms)).resolves.toMatchObject({ applied: true });
    expect(inspect).not.toHaveBeenCalled();
    const after = port.read("initial")!.pages[0]!.objects[0]! as MoleculeObject;
    expect(after.atoms.map(atom => [atom.x, atom.y])).toEqual(atoms.map(atom => [atom.x, atom.y]));
    expect(after.structure).toBe("C[C@H](N)O");
    expect(after.compatibility?.unknown.smiles).toBe(stored.compatibility?.unknown.smiles);
    expect(after.chemistry?.stereochemistry).toEqual(stored.chemistry?.stereochemistry);
  });

  it("verifies a near-collinear wedge neighbour that crosses another neighbour's ray", async () => {
    const blank = createEmptyDocument();
    const pageId = blank.pages[0]!.id;
    // The oxygen sits within the side epsilon of the methyl's ray (|sin| about 5e-9), so neither
    // drawing clearly keeps its turn, although the move is far inside the similarity tolerance.
    const { molecule, role } = stereocentreAt(blank, which => ({ centre: { x: 300, y: 255.5 }, C: { x: 320, y: 255.5 },
      N: { x: 300, y: 233.5 }, O: { x: 280, y: 255.5 + 1e-7 } })[which]);
    const port = await mount(applyPatch(blank, { op: "batch", patches: [
      { op: "addObject", pageId, object: molecule }, { op: "setSelection", pageId, objectIds: [molecule.id] }
    ] }));
    const before = port.read("initial")!;
    const inspect = vi.spyOn(identityClient, "inspectStructureOffThread");
    const atoms = molecule.atoms.map(atom => role(atom.id) === "O" ? { ...atom, y: 255.5 - 1e-7 } : atom);
    // A collinear drawing gives the stereocentre no configuration, so its stored R cannot be confirmed.
    await expectUserRefusal(moveStereocentreAtoms(molecule, atoms), "Plugin write refused: the stored structure doesn't match the drawn atoms.", molecule.id);
    expect(inspect).toHaveBeenCalled();
    expect(port.read("initial")).toBe(before);
  }, 20_000);

  it("inserts a molecule whose stored records are the canvas's own derivation without inspection", async () => {
    const blank = createEmptyDocument();
    const molecule = graphEditFixture(blank, { name: "element", source: "CO" });
    const port = await mount(blank);
    const inspect = vi.spyOn(identityClient, "inspectStructureOffThread");
    const invoke = registerWrite(context => context.documents.applyPatch!({ reason: "Insert methanol", patch: {
      op: "addObject", pageId: blank.pages[0]!.id, object: molecule
    } }));
    await act(async () => { await expect(invoke()).resolves.toMatchObject({ applied: true, objectIds: [molecule.id] }); });
    expect(inspect).not.toHaveBeenCalled();
    expect(port.read("initial")!.pages[0]!.objects).toMatchObject([{ id: molecule.id, structure: "CO" }]);
  });

  it.each([
    ["structure", (molecule: MoleculeObject): Partial<MoleculeObject> => ({ structure: "CO" }), "Plugin write refused: the stored structure doesn't match the drawn atoms."],
    ["cached SMILES", (molecule: MoleculeObject): Partial<MoleculeObject> => ({
      compatibility: { ...molecule.compatibility!, unknown: { ...molecule.compatibility!.unknown, smiles: "CO" } } }),
    "Plugin write refused: the stored structure doesn't match the drawn atoms."],
    ["structure as a molfile", (): Partial<MoleculeObject> => ({ structureFormat: "molfile-v2000",
      structure: depictSmiles2D("CO").molfile }), "Plugin write refused: the stored structure doesn't match the drawn atoms."],
    ["formula", (molecule: MoleculeObject): Partial<MoleculeObject> => ({ chemistry: { ...molecule.chemistry!, formula: "CH4O" } }),
      "Plugin write refused: the formula doesn't match the drawn structure."],
    ["superatoms", (molecule: MoleculeObject): Partial<MoleculeObject> => ({ superatoms: [{ label: "OMe",
      atomIds: [molecule.atoms[1]!.id], attachmentPoints: [], warnings: [] }] }), "Plugin write refused: it would change an abbreviation or R-group that can't be checked."]
  ] as const)("refuses a write to the stored %s of a selected molecule that disagrees with its graph", async (_field, changes, failure) => {
    const blank = createEmptyDocument();
    const pageId = blank.pages[0]!.id;
    const molecule = graphEditFixture(blank, { name: "element", source: "CC" });
    const port = await mount(applyPatch(blank, { op: "batch", patches: [
      { op: "addObject", pageId, object: molecule }, { op: "setSelection", pageId, objectIds: [molecule.id] }
    ] }));
    const before = port.read("initial")!;
    const invoke = registerWrite(context => context.documents.applyPatch!({ reason: "Rewrite stored chemistry", patch: {
      op: "updateObject", objectId: molecule.id, changes: changes(before.pages[0]!.objects[0]! as MoleculeObject)
    } }));
    // The canvas still draws ethane; saving or exporting methanol would silently change the chemistry.
    await act(async () => { await expectUserRefusal(invoke(), failure, molecule.id); });
    expect(port.read("initial")).toBe(before);
  }, 20_000);

  it("accepts a stored-structure write that agrees with the graph and stores the graph's own record", async () => {
    const blank = createEmptyDocument();
    const pageId = blank.pages[0]!.id;
    const molecule = graphEditFixture(blank, { name: "element", source: "CC" });
    const port = await mount(applyPatch(blank, { op: "batch", patches: [
      { op: "addObject", pageId, object: molecule }, { op: "setSelection", pageId, objectIds: [molecule.id] }
    ] }));
    const invoke = registerWrite(context => context.documents.applyPatch!({ reason: "Rewrite stored chemistry", patch: {
      op: "updateObject", objectId: molecule.id, changes: { structure: "C(C)" }
    } }));
    await act(async () => { await expect(invoke()).resolves.toMatchObject({ applied: true, objectIds: [molecule.id] }); });
    const after = port.read("initial")!.pages[0]!.objects[0]! as MoleculeObject;
    expect(after).toMatchObject({ structure: "CC", structureFormat: "smiles", compatibility: { unknown: { smiles: "CC" } } });
    expect(after.chemistry?.formula).toBe("C2H6");
  }, 20_000);

  it("refuses an accepted insertion proposal whose stored structure disagrees with its graph", async () => {
    const blank = createEmptyDocument();
    const pageId = blank.pages[0]!.id;
    const molecule = graphEditFixture(blank, { name: "element", source: "CC" });
    molecule.structure = "CO";
    const port = await mount(blank);
    const before = port.read("initial")!;
    const runtime = captured.runtime!;
    let proposalId!: string;
    await act(async () => {
      runtime.registerPlugin({ id: "org.chemdraft.proposalTest", name: "Proposal test", version: "0.1.0", apiVersion: "^0.1.14",
        entry: "test.js", permissions: ["document.proposePatch"] });
      proposalId = runtime.host.proposePatch("org.chemdraft.proposalTest", { reason: "Insert ethane",
        patch: { op: "addObject", pageId, object: molecule } }).id;
    });
    await act(async () => { container.querySelector<HTMLButtonElement>(".patch-review-badge")!.click(); });
    await act(async () => { container.querySelector<HTMLButtonElement>(`[data-proposal-id="${proposalId}"] button`)!.click(); });
    // Flush React between polls; the refusal lands after off-thread inspection.
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(container.querySelector("[role=status]")?.textContent).toMatch(/Plugin change not applied/);
    }, { timeout: 15_000 });
    expect(container.querySelector("[role=status]")?.textContent).toBe(
      "Plugin change not applied: the stored structure doesn't match the drawn atoms.");
    expect(container.querySelector("[role=status]")?.textContent).not.toContain(molecule.id);
    expect(port.read("initial")).toBe(before);
    expect(runtime.host.listProposedPatches("pending")).toHaveLength(1);
  }, 20_000);

  it("keeps a stored stereo molfile in step with a rigid rotation so a later element edit verifies", async () => {
    const blank = createEmptyDocument();
    const pageId = blank.pages[0]!.id;
    const molecule = graphEditFixture(blank, { name: "element", source: "C[C@H](N)O" }, true);
    expect(molecule.structureFormat).toBe("molfile-v2000");
    const port = await mount(applyPatch(blank, { op: "batch", patches: [
      { op: "addObject", pageId, object: molecule }, { op: "setSelection", pageId, objectIds: [molecule.id] }
    ] }));
    const stored = port.read("initial")!.pages[0]!.objects[0]! as MoleculeObject;
    const cx = molecule.atoms.reduce((sum, atom) => sum + atom.x, 0) / molecule.atoms.length;
    const cy = molecule.atoms.reduce((sum, atom) => sum + atom.y, 0) / molecule.atoms.length;
    const cos = Math.cos(Math.PI / 3), sin = Math.sin(Math.PI / 3);
    const atoms = stored.atoms.map(atom => ({ ...atom,
      x: cx + 15 + (atom.x - cx) * cos - (atom.y - cy) * sin, y: cy + 10 + (atom.x - cx) * sin + (atom.y - cy) * cos }));
    let changes: Partial<MoleculeObject> = { atoms };
    const invoke = registerWrite(context => context.documents.applyPatch!({ reason: "Edit molecule", patch: {
      op: "updateObject", objectId: molecule.id, changes
    } }));
    await act(async () => { await expect(invoke()).resolves.toMatchObject({ applied: true }); });
    const rotated = port.read("initial")!.pages[0]!.objects[0]! as MoleculeObject;
    expect(rotated.structure).toBe(stored.structure);
    expect(rotated.chemistry?.stereochemistry).toEqual(stored.chemistry?.stereochemistry);
    // Oxygen to sulfur keeps the CIP ranking (S > N > C > H as O > N > C > H), so the label must not change.
    changes = { atoms: rotated.atoms.map(atom => atom.element === "O" ? { ...atom, element: "S" } : atom) };
    await act(async () => { await expect(invoke()).resolves.toMatchObject({ applied: true, objectIds: [molecule.id] }); });
    const after = port.read("initial")!.pages[0]!.objects[0]! as MoleculeObject;
    expect(await storedConfiguration(stored)).toBe(await storedConfiguration({ ...stored, structure: "C[C@H](N)O", structureFormat: "smiles" }));
    expect(after.structureFormat).toBe("molfile-v2000");
    const expected = await storedConfiguration({ ...after, structure: "C[C@H](N)S", structureFormat: "smiles" });
    expect(await storedConfiguration(after)).toBe(expected);
    expect(after.compatibility?.unknown.smiles).toBe(expected);
    expect(after.chemistry?.stereochemistry.join(" ")).toMatch(/\(R\)/);
    expect(after.chemistry?.stereochemistry.join(" ")).not.toMatch(/\(S\)/);
  }, 20_000);

  it("preserves a canvas edit made while a plugin graph patch awaits inspection", async () => {
    const blank = createEmptyDocument();
    const pageId = blank.pages[0]!.id;
    const edit = pluginGraphEdits[0];
    const molecule = graphEditFixture(blank, edit);
    const port = await mount(applyPatch(blank, { op: "batch", patches: [
      { op: "addObject", pageId, object: molecule }, { op: "setSelection", pageId, objectIds: [molecule.id] }
    ] }));
    const before = port.read("initial")!;
    const inspect = identityClient.inspectStructureOffThread;
    const started = deferred<void>();
    const resume = deferred<void>();
    vi.spyOn(identityClient, "inspectStructureOffThread").mockImplementationOnce(async (...args) => {
      started.resolve();
      await resume.promise;
      return inspect(...args);
    });
    const invoke = registerWrite(context => context.documents.applyPatch!({ reason: "Edit element", patch: {
      op: "updateObject", objectId: molecule.id, changes: graphEditChanges(molecule, edit)
    } }));
    let pending!: Promise<unknown>;
    await act(async () => {
      pending = invoke();
      await Promise.race([started.promise, pending]);
    });
    // The user nudges the selected molecule (a real canvas edit, recorded as the user's own) while the
    // plugin's write awaits inspection.
    await act(async () => { window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "selection.nudge.right.large" } })); });
    const moved = port.read("initial")!;
    expect(moved.pages[0]!.objects[0]).not.toEqual(before.pages[0]!.objects[0]);
    await act(async () => {
      resume.resolve();
      await expect(pending).rejects.toThrow(/drawing changed while refreshing stored chemistry/i);
    });
    expect(port.read("initial")!.pages).toEqual(moved.pages);
  }, 20_000);

  it("refuses an indeterminate bond order without committing any part of the batch", async () => {
    const blank = createEmptyDocument();
    const pageId = blank.pages[0]!.id;
    const molecule = graphEditFixture(blank, pluginGraphEdits[0]);
    const port = await mount(applyPatch(blank, { op: "batch", patches: [
      { op: "addObject", pageId, object: molecule }, { op: "setSelection", pageId, objectIds: [molecule.id] }
    ] }));
    const before = port.read("initial");
    const bond = molecule.bonds[0]!;
    const invoke = registerWrite(context => context.documents.applyPatch!({ reason: "Invalid graph edit", patch: {
      op: "batch", patches: [
        { op: "updateObject", objectId: molecule.id, changes: graphEditChanges(molecule, pluginGraphEdits[0]) },
        { op: "updateObject", objectId: molecule.id, changes: { bonds: [{ ...bond, order: "unknown" }] } }
      ]
    } }));
    await act(async () => { await expect(invoke()).rejects.toThrow(/cannot refresh stored chemistry.*unknown bond order/i); });
    expect(port.read("initial")).toBe(before);
    await act(async () => { window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "edit.undo" } })); });
    expect(port.read("initial")).toBe(before);
  }, 20_000);

  describe.each(["macos", "windows"] as const)("plugin writes during an open text edit on %s", platform => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      vi.spyOn(document, "hasFocus").mockReturnValue(true);
      HTMLElement.prototype.setPointerCapture ??= () => {};
      HTMLElement.prototype.releasePointerCapture ??= () => {};
      HTMLElement.prototype.hasPointerCapture ??= () => false;
    });
    afterEach(() => vi.useRealTimers());

    const editor = () => container.querySelector<HTMLTextAreaElement>(".text-object-editor");
    async function type(value: string) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(editor(), value);
        editor()!.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }
    async function history(commandId: "edit.undo" | "edit.redo") {
      await act(async () => { window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT,
        { detail: { commandId: forceDocumentHistoryCommandId(commandId) } })); });
    }
    async function openTextEdit(textId: string) {
      const rect = { x: 0, y: 0, left: 0, top: 0, right: 792, bottom: 612,
        width: 792, height: 612, toJSON: () => ({}) } as DOMRect;
      for (const element of container.querySelectorAll<HTMLElement>(".page, .canvas-region")) {
        element.getBoundingClientRect = () => rect;
      }
      await act(async () => {
        container.querySelector(`[data-page-svg-object-visual="${textId}"] text`)!
          .dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, detail: 2 }));
        await vi.advanceTimersByTimeAsync(100);
      });
      expect(editor()).not.toBeNull();
    }

    it.each([false, true])("keeps checkpointed typing and an allowed insertion, with separate undo steps (changed checkpoint present: %s)", async changePresent => {
      const fixture = testContext(false);
      const port = await mount(fixture.context.getDocument()!, platform);
      await openTextEdit(fixture.text.id);
      await type("First edit");
      const before = port.read("initial")!;
      const normalize = workflow.normalizeCommittedDocument;
      let calls = 0;
      let checkpointPresent: ChemDraftDocument | undefined;
      const seen: ChemDraftDocument[] = [];
      vi.spyOn(workflow, "normalizeCommittedDocument").mockImplementation(document => {
        seen.push(document);
        const normalized = normalize(document);
        // Plugin preflight, initial final guard, then typing's checkpoint. Normalization
        // is normally idempotent; force a new present to exercise the stale-baseline path.
        if (++calls === 3 && changePresent) return checkpointPresent = { ...normalized };
        return normalized;
      });
      const insertion = { id: "allowed_text", type: "text" as const, text: "Plugin insertion", spans: [],
        x: 450, y: 500, width: 100, height: 20, rotation: 0, style: {} };
      const invoke = registerWrite(context => context.documents.applyPatch!({ reason: "Insert text", patch: {
        op: "addObject", pageId: before.pages[0]!.id, object: insertion
      } }));
      await act(async () => { await expect(invoke()).resolves.toMatchObject({ applied: true }); });
      expect(calls).toBe(changePresent ? 4 : 3);
      expect(seen[2]).toBe(before);
      if (changePresent) expect(checkpointPresent).not.toBe(before);
      vi.restoreAllMocks();
      const committed = port.read("initial")!;
      expect(committed.pages[0]!.objects.find(object => object.id === fixture.text.id)).toMatchObject({ text: "First edit" });
      expect(committed.pages[0]!.objects.find(object => object.id === insertion.id)).toEqual(insertion);
      expect(editor()).not.toBeNull();
      await type("Second edit");
      await canvasPointer(container.querySelector(".page")!, "pointerdown");
      expect(editor()).toBeNull();
      const final = port.read("initial")!;
      await history("edit.undo");
      expect(port.read("initial")!.pages).toEqual(committed.pages);
      await history("edit.undo");
      expect(port.read("initial")!.pages).toEqual(before.pages);
      await history("edit.undo");
      expect(port.read("initial")!.pages[0]!.objects.find(object => object.id === fixture.text.id)).toEqual(fixture.text);
      const undone = port.read("initial");
      await history("edit.undo");
      expect(port.read("initial")).toBe(undone);
      for (let i = 0; i < 3; i++) await history("edit.redo");
      expect(port.read("initial")!.pages).toEqual(final.pages);
    });

    it("rechecks a changed checkpoint present and refuses atomically while typing remains resumable", async () => {
      const fixture = testContext(false);
      const port = await mount(fixture.context.getDocument()!, platform);
      await openTextEdit(fixture.text.id);
      await type("First edit");
      const before = port.read("initial")!;
      const userEdit = vi.fn();
      const unsubscribe = port.onUserEdit(userEdit);
      const normalize = workflow.normalizeCommittedDocument;
      let calls = 0;
      let checkpointPresent: ChemDraftDocument | undefined;
      vi.spyOn(workflow, "normalizeCommittedDocument").mockImplementation(document => {
        const normalized = normalize(document);
        ++calls;
        if (calls === 3) return checkpointPresent = { ...normalized };
        if (calls !== 4) return normalized;
        // Only the recheck's normalization has a forbidden side effect. Reusing the
        // initial guarded document unconditionally would miss it and report success.
        return { ...normalized, pages: normalized.pages.map(page => ({ ...page, objects: page.objects.map(object =>
          object.type !== "molecule" ? object : { ...object, atoms: object.atoms.map((atom, i) => i ? atom : {
            ...atom, labelBondSide: { side: "left" as const, atomId: object.atoms[1]!.id }
          }) }) })) };
      });
      const invoke = registerWrite(context => context.documents.applyPatch!({ reason: "Insert text", patch: {
        op: "addObject", pageId: before.pages[0]!.id, object: { id: "refused_text", type: "text", text: "Refused", spans: [],
          x: 450, y: 500, width: 70, height: 20, rotation: 0, style: {} }
      } }));
      await act(async () => { await expect(invoke()).rejects.toThrow(/Plugin write refused:.*atom.*label bond side/); });
      expect(calls).toBe(4);
      expect(checkpointPresent).not.toBe(before);
      expect(port.read("initial")).toBe(before);
      expect(userEdit).not.toHaveBeenCalled();
      unsubscribe();
      vi.restoreAllMocks();
      expect(editor()).not.toBeNull();
      await type("Second edit");
      await canvasPointer(container.querySelector(".page")!, "pointerdown");
      const final = port.read("initial")!;
      await history("edit.undo");
      expect(port.read("initial")!.pages[0]!.objects.find(object => object.id === fixture.text.id)).toEqual(fixture.text);
      const undone = port.read("initial");
      await history("edit.undo");
      expect(port.read("initial")).toBe(undone);
      await history("edit.redo");
      expect(port.read("initial")!.pages).toEqual(final.pages);
    });

    describe.each(["ordinary", "assistant push", "assistant amend"] as const)("%s", mode => {
      it.each([false, true])("keeps one typing undo entry and transaction state (refused write: %s)", async refuse => {
        const fixture = testContext(false);
        const drawing = fixture.context.getDocument()!;
        const port = await mount(drawing, platform);
        const textId = fixture.text.id;
        const rect = { x: 0, y: 0, left: 0, top: 0, right: 792, bottom: 612,
          width: 792, height: 612, toJSON: () => ({}) } as DOMRect;
        for (const element of container.querySelectorAll<HTMLElement>(".page, .canvas-region")) {
          element.getBoundingClientRect = () => rect;
        }
        await act(async () => {
          container.querySelector(`[data-page-svg-object-visual="${textId}"] text`)!
            .dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, detail: 2 }));
          await vi.advanceTimersByTimeAsync(100);
        });
        expect(editor()).not.toBeNull();
        await type("First edit");
        const transactions = getAssistantTransactions(port);
        const txId = mode === "ordinary" ? undefined : transactions.beginAssistantTransaction({
          pluginId: "org.chemdraft.writeScopeTest", runId: "typing-refusal", label: "Insert charge",
          tabId: "initial", sendSelection: { objectIds: [] }
        });
        // Observe all transaction fields, including snapshot identity, without changing its state.
        const transaction = () => (transactions as unknown as { transactions: Map<string, Record<string, unknown>> })
          .transactions.get(txId!)!;
        const txBefore = txId ? { ...transaction() } : undefined;
        const userEdit = vi.fn();
        const unsubscribe = port.onUserEdit(userEdit);
        const before = port.read("initial")!;
        if (refuse) {
          const patch = { reason: "Insert charge", patch: { op: "addObject" as const,
            pageId: before.pages[0]!.id, object: chargeMark(fixture.molecule) } };
          if (mode === "assistant amend") {
            // Exercise the amend boundary directly: actual typing interrupts an open assistant
            // entry, so command routing would otherwise choose push before reaching this guard. An assistant
            // write that read nothing is based on the document as its call starts, as the tool route takes it.
            await act(async () => {
              expect(() => port.amend("initial", applyPatch(before, patch.patch), "Insert charge",
                guardWithWriteBase(port.writeBase!("initial"),
                  final => assertPluginDocumentWriteScope(before, final, ProposedDocumentPatchSchema.parse(patch), []))))
                .toThrow(/Plugin write refused:.*formal charge/);
            });
          } else {
            const invoke = registerWrite(context => context.documents.applyPatch!(patch));
            await act(async () => { await expect(invoke()).rejects.toThrow(/Plugin write refused:.*formal charge/); });
          }
        }
        expect(port.read("initial")).toBe(before);
        expect.soft(userEdit).not.toHaveBeenCalled();
        if (txId) {
          expect.soft(transaction()).toEqual(txBefore);
          expect.soft(transaction().snapshot).toBe(txBefore!.snapshot);
          await act(async () => { transactions.endAssistantTransaction(txId, { touchedIds: [] }); });
        }
        unsubscribe();
        expect(editor()).not.toBeNull();
        await type("Second edit");
        await canvasPointer(container.querySelector(".page")!, "pointerdown");
        expect(editor()).toBeNull();
        const final = port.read("initial")!;
        expect(final.pages[0]!.objects.find(object => object.id === textId)).toMatchObject({ text: "Second edit" });
        await history("edit.undo");
        expect(port.read("initial")!.pages[0]!.objects.find(object => object.id === textId)).toEqual(fixture.text);
        const undone = port.read("initial")!;
        await history("edit.undo");
        expect(port.read("initial")).toBe(undone);
        await history("edit.redo");
        expect(port.read("initial")!.pages).toEqual(final.pages);
        await history("edit.redo");
        expect(port.read("initial")!.pages).toEqual(final.pages);
      });
    });
  });

  it.each([1, -1])("refuses an inserted explicit %s charge mark on an unselected carbon, without a receipt, document change or undo entry", async charge => {
    const fixture = testContext(false);
    const port = await mount(fixture.context.getDocument()!);
    const before = port.read("initial")!;
    const molecule = before.pages[0]!.objects.find(object => object.type === "molecule")! as MoleculeObject;
    expect(before.selection.objectIds).toEqual([]);
    expect(molecule.atoms[0]!.formalCharge).toBe(0);
    const patch = { op: "addObject" as const, pageId: before.pages[0]!.id, object: chargeMark(molecule, charge) };
    // Prove this exact insertion really changes the protected carbon during normalization.
    const unsafe = normalizeCommittedDocument(applyPatch(before, patch));
    expect((unsafe.pages[0]!.objects[0]! as MoleculeObject).atoms[0]!.formalCharge).toBe(charge);
    const invoke = registerWrite(context => context.documents.applyPatch!({ reason: "Insert charge", patch }));
    await act(async () => {
      await expect(invoke()).rejects.toThrow(/Plugin write refused:.*atom.*formal charge/);
    });
    expect(port.read("initial")).toBe(before);
    await act(async () => { window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "edit.undo" } })); });
    expect(port.read("initial")).toBe(before);
  });

  it.each(["ordinary", "assistant push", "assistant amend"] as const)("refuses a selected molecule's bond deletion that removes a crossing shared with an unselected molecule in %s", async mode => {
    const fixture = testContext();
    const drawing = fixture.context.getDocument()!;
    const neighbor: MoleculeObject = { ...fixture.molecule, id: "unselected_neighbor" };
    const pageId = drawing.pages[0]!.id;
    const left = { objectId: fixture.molecule.id, bondId: fixture.molecule.bonds[0]!.id };
    const right = { objectId: neighbor.id, bondId: neighbor.bonds[0]!.id };
    const withCrossing = applyPatch(drawing, { op: "batch", patches: [
      { op: "addObject", pageId, object: neighbor },
      { op: "setCrossingOverride", pageId, crossing: { bonds: [left, right], front: left } },
      { op: "setSelection", objectIds: [fixture.molecule.id] }
    ] });
    const port = await mount(withCrossing);
    const initial = port.read("initial")!;
    const transactions = getAssistantTransactions(port);
    const tx = mode === "ordinary" ? undefined : transactions.beginAssistantTransaction({
      pluginId: "org.chemdraft.writeScopeTest", runId: "test-crossing", label: "Delete crossed bond",
      tabId: "initial", sendSelection: { objectIds: [fixture.molecule.id] }
    });
    let before = initial;
    const patch = { op: "updateObject" as const, objectId: fixture.molecule.id, changes: { bonds: [] } };
    expect(before.pages[0]!.crossings).toHaveLength(1);
    const unsafe = normalizeCommittedDocument(applyPatch(before, patch));
    expect(unsafe.pages[0]!.crossings).toHaveLength(0);
    expect(unsafe.pages[0]!.objects.find(object => object.id === neighbor.id))
      .toEqual(before.pages[0]!.objects.find(object => object.id === neighbor.id));
    const invoke = registerWrite(async context => {
      if (mode === "assistant amend") {
        await context.documents.applyPatch!({ reason: "First insertion", patch: { op: "addObject", pageId,
          object: { ...fixture.text, id: "accepted_text", y: 450 } } });
        before = port.read("initial")!;
      }
      await expect(context.documents.applyPatch!({ reason: "Delete crossed bond", patch }))
        .rejects.toThrow(/Plugin write refused: crossing.*unselected_neighbor.*not selected/);
    });
    await act(async () => { await invoke(); });
    expect(port.read("initial")).toBe(before);
    if (tx) await act(async () => { transactions.endAssistantTransaction(tx, { touchedIds: [] }); });
    expect(port.read("initial")).toEqual(before);
    await act(async () => { window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "edit.undo" } })); });
    expect(port.read("initial")).toEqual(initial);
    if (mode === "assistant amend") {
      await act(async () => { window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "edit.redo" } })); });
      expect(port.read("initial")).toEqual(before);
    }
  });

  it.each(["ordinary", "assistant push", "assistant amend"] as const)("refuses moving a selected charged molecule when its mark and charge transfer to an unselected neighbor in %s", async mode => {
    const fixture = testContext();
    const drawing = fixture.context.getDocument()!;
    const neighbor: MoleculeObject = { ...fixture.molecule, id: "unselected_neighbor", x: fixture.molecule.x + 30,
      atoms: fixture.molecule.atoms.map(atom => ({ ...atom, x: atom.x + 30 })) };
    // Legacy atom anchors are sticky within the association radius. Moving just the molecule
    // leaves its mark behind, close enough to charge the neighboring molecule instead.
    const mark = { ...chargeMark(fixture.molecule), atomAssociation: undefined };
    const pageId = drawing.pages[0]!.id;
    const port = await mount(applyPatch(drawing, { op: "batch", patches: [
      { op: "addObject", pageId, object: neighbor }, { op: "addObject", pageId, object: mark },
      { op: "setSelection", objectIds: [fixture.molecule.id] }
    ] }));
    const initial = port.read("initial")!;
    const molecule = initial.pages[0]!.objects[0]! as MoleculeObject;
    expect(molecule.atoms[0]!.formalCharge).toBe(1);
    expect(initial.selection.objectIds).toEqual([molecule.id]);
    const patch = { op: "updateObject" as const, objectId: molecule.id, changes: {
      x: molecule.x + 150, atoms: molecule.atoms.map(atom => ({ ...atom, x: atom.x + 150 }))
    } };
    const unsafe = normalizeCommittedDocument(applyPatch(initial, patch));
    expect((unsafe.pages[0]!.objects[0]! as MoleculeObject).atoms[0]!.formalCharge).toBe(0);
    expect(initial.pages[0]!.objects.find(object => object.id === neighbor.id)).toMatchObject({
      atoms: [expect.objectContaining({ formalCharge: 0 }), expect.objectContaining({ formalCharge: 0 })]
    });
    expect(unsafe.pages[0]!.objects.find(object => object.id === neighbor.id)).toMatchObject({
      atoms: [expect.objectContaining({ formalCharge: 1, markCharge: 1 }), expect.objectContaining({ formalCharge: 0 })]
    });
    expect(unsafe.pages[0]!.objects.find(object => object.id === mark.id)).toMatchObject({
      anchor: { kind: "atom", objectId: neighbor.id, atomId: neighbor.atoms[0]!.id }
    });
    const transactions = getAssistantTransactions(port);
    const tx = mode === "ordinary" ? undefined : transactions.beginAssistantTransaction({
      pluginId: "org.chemdraft.writeScopeTest", runId: "test-charge-transfer", label: "Move charged molecule",
      tabId: "initial", sendSelection: { objectIds: [molecule.id] }
    });
    let before = initial;
    const invoke = registerWrite(async context => {
      if (mode === "assistant amend") {
        await context.documents.applyPatch!({ reason: "First insertion", patch: { op: "addObject", pageId,
          object: { ...fixture.text, id: "accepted_text", y: 450 } } });
        before = port.read("initial")!;
      }
      await expect(context.documents.applyPatch!({ reason: "Move charged molecule", patch }))
        .rejects.toThrow(/Plugin write refused: molecule "unselected_neighbor".*formal charge.*not selected/);
    });
    await act(async () => { await invoke(); });
    expect(port.read("initial")).toBe(before);
    if (tx) await act(async () => { transactions.endAssistantTransaction(tx, { touchedIds: [] }); });
    expect(port.read("initial")).toEqual(before);
    await act(async () => { window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "edit.undo" } })); });
    expect(port.read("initial")).toEqual(initial);
    if (mode === "assistant amend") {
      await act(async () => { window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "edit.redo" } })); });
      expect(port.read("initial")).toEqual(before);
    }
  });

  it.each(["radical-dot", "radical-ion"] as const)("refuses an inserted %s mark changing an unselected atom", async kind => {
    const port = await mount(testContext(false).context.getDocument()!);
    const before = port.read("initial")!;
    const molecule = before.pages[0]!.objects[0]! as MoleculeObject;
    const mark = { ...chargeMark(molecule), ...(kind === "radical-dot"
      ? { markKind: "radical-dot" as const, charge: undefined } : { radical: true }) };
    const invoke = registerWrite(context => context.documents.applyPatch!({ reason: "Insert radical", patch: {
      op: "addObject", pageId: before.pages[0]!.id, object: mark
    } }));
    await act(async () => { await expect(invoke()).rejects.toThrow(/Plugin write refused:.*atom.*mark radicals/); });
    expect(port.read("initial")).toBe(before);
    await act(async () => { window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "edit.undo" } })); });
    expect(port.read("initial")).toBe(before);
  });

  it.each(["selected", "batch insertion", "earlier insertion"] as const)("allows a charge on a molecule from %s and restores exact states with undo/redo", async mode => {
    const fixture = testContext();
    const drawing = mode === "selected" ? applyPatch(fixture.context.getDocument()!, {
      op: "setSelection", objectIds: [fixture.molecule.id]
    }) : createEmptyDocument();
    const port = await mount(drawing);
    const before = port.read("initial")!;
    const molecule = mode === "selected" ? before.pages[0]!.objects[0]! as MoleculeObject : fixture.molecule;
    const mark = chargeMark(molecule), pageId = before.pages[0]!.id;
    const invoke = registerWrite(async context => {
      if (mode === "earlier insertion") await context.documents.applyPatch!({ reason: "Insert structure", patch: {
        op: "addObject", pageId, object: molecule
      } });
      return context.documents.applyPatch!({ reason: "Insert charge", patch: mode === "batch insertion" ? {
        op: "batch", patches: [{ op: "addObject", pageId, object: molecule }, { op: "addObject", pageId, object: mark }]
      } : { op: "addObject", pageId, object: mark } });
    });
    await act(async () => { await expect(invoke()).resolves.toMatchObject({ applied: true }); });
    const after = port.read("initial")!;
    expect(after.pages[0]!.objects.find(object => object.id === molecule.id)).toMatchObject({
      atoms: [expect.objectContaining({ formalCharge: 1, markCharge: 1 }), expect.objectContaining({ formalCharge: 0 })]
    });
    await act(async () => { window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "edit.undo" } })); });
    if (mode !== "earlier insertion") expect(port.read("initial")).toEqual(before);
    else expect(port.read("initial")!.pages[0]!.objects).toEqual([molecule]);
    await act(async () => { window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "edit.redo" } })); });
    expect(port.read("initial")).toEqual(after);
  });

  it.each(["charge", "radical-dot", "lone-pair"] as const)("refuses attaching an unselected floating %s mark when a selected molecule moves", async kind => {
    const fixture = testContext();
    const mark: ElectronMarkObject = { ...chargeMark(fixture.molecule), markKind: kind,
      atomAssociation: undefined, anchor: { kind: "point", point: { x: 559, y: 509 } }, x: 550, y: 500 };
    const drawing = applyPatch(fixture.context.getDocument()!, { op: "addObject", pageId: fixture.context.getDocument()!.pages[0]!.id, object: mark });
    const port = await mount(applyPatch(drawing, { op: "setSelection", objectIds: [fixture.molecule.id] }));
    const before = port.read("initial")!;
    const molecule = before.pages[0]!.objects[0]! as MoleculeObject;
    const dx = 559 - molecule.atoms[0]!.x, dy = 509 - molecule.atoms[0]!.y;
    const invoke = registerWrite(context => context.documents.applyPatch!({ reason: "Move structure", patch: {
      op: "updateObject", objectId: molecule.id, changes: { x: molecule.x + dx, y: molecule.y + dy,
        atoms: molecule.atoms.map(atom => ({ ...atom, x: atom.x + dx, y: atom.y + dy })) }
    } }));
    // rot-pin: lone pairs are pinned at the move step, so the pair stays free and is refused for its pinned atomAssociation.
    const refusal = kind === "lone-pair" ? /Plugin write refused: electron-mark.*atomAssociation/ : /Plugin write refused: electron-mark.*anchor/;
    await act(async () => { await expect(invoke()).rejects.toThrow(refusal); });
    expect(port.read("initial")).toBe(before);
    await act(async () => { window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "edit.undo" } })); });
    expect(port.read("initial")).toBe(before);
  });

  it("refuses removing a selected charge mark if it would discharge an unselected molecule", async () => {
    const fixture = testContext();
    const mark = chargeMark(fixture.molecule);
    const drawing = applyPatch(fixture.context.getDocument()!, { op: "addObject", pageId: fixture.context.getDocument()!.pages[0]!.id, object: mark });
    const port = await mount(applyPatch(drawing, { op: "setSelection", objectIds: [mark.id] }));
    const before = port.read("initial")!;
    expect((before.pages[0]!.objects[0]! as MoleculeObject).atoms[0]!.formalCharge).toBe(1);
    const invoke = registerWrite(context => context.documents.applyPatch!({ reason: "Remove charge", patch: { op: "removeObject", objectId: mark.id } }));
    await act(async () => { await expect(invoke()).rejects.toThrow(/Plugin write refused:.*atom.*formal charge/); });
    expect(port.read("initial")).toBe(before);
  });

  it.each(["left", "right"] as const)("checks the meaning of an SCN label with its bond on the %s", async side => {
    const fixture = testContext();
    const second = { ...fixture.molecule, id: "unselected_structure" };
    const drawing = applyPatch(fixture.context.getDocument()!, { op: "addObject", pageId: fixture.context.getDocument()!.pages[0]!.id, object: second });
    const port = await mount(applyPatch(drawing, { op: "setSelection", objectIds: [fixture.molecule.id] }));
    const before = port.read("initial")!;
    const molecule = before.pages[0]!.objects[0]! as MoleculeObject;
    const index = side === "left" ? 1 : 0;
    const invoke = registerWrite(context => context.documents.applyPatch!({ reason: "Edit atom label", patch: {
      op: "updateObject", objectId: molecule.id, changes: { atoms: molecule.atoms.map((atom, i) => i === index
        ? { ...atom, element: "SCN", labelLiteral: true } : atom) }
    } }));
    // Right-bond SCN is a bare formula. Saving it as an R-group placeholder would lose its meaning.
    if (side === "right") {
      await act(async () => { await expect(invoke()).rejects.toThrow(/cannot refresh stored chemistry.*Atom label "SCN"/); });
      expect(port.read("initial")).toBe(before);
      return;
    }
    await act(async () => { await expect(invoke()).resolves.toMatchObject({ applied: true }); });
    const after = port.read("initial")!;
    expect((after.pages[0]!.objects[0]! as MoleculeObject).atoms[index]!.labelBondSide).toEqual({ side, atomId: molecule.atoms[0]!.id });
    expect(after.pages[0]!.objects.find(object => object.id === second.id)).toEqual(before.pages[0]!.objects.find(object => object.id === second.id));
  });

  it.each(["move", "remove"] as const)("refuses %s of a selected arrow when normalization changes its unselected conditions label", async operation => {
    const drawing = createEmptyDocument();
    const arrow = createNativeArtLineGraphicObject(drawing, { x: 150, y: 300 }, { x: 390, y: 300 }, "tool.art.reactionArrow")!;
    const withArrow = applyPatch(drawing, { op: "addObject", pageId: drawing.pages[0]!.id, object: arrow });
    const withLabel = setReactionArrowConditions(withArrow, arrow.id, { side: "above", spans: [{ text: "Heat", script: "normal" }] });
    const port = await mount(applyPatch(withLabel, { op: "setSelection", objectIds: [arrow.id] }));
    const before = port.read("initial")!;
    const invoke = registerWrite(context => context.documents.applyPatch!({ reason: "Edit arrow", patch: operation === "remove"
      ? { op: "removeObject", objectId: arrow.id }
      : { op: "updateObject", objectId: arrow.id, changes: { rotation: 30 } }
    }));
    await act(async () => { await expect(invoke()).rejects.toThrow(/Plugin write refused: text.*(arrowAttachment|x|y)/); });
    expect(port.read("initial")).toBe(before);
    await act(async () => { window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "edit.undo" } })); });
    expect(port.read("initial")).toBe(before);
  });

  it("refuses removing a selected molecule when core validation updates unselected bracket membership", async () => {
    const fixture = testContext();
    const bracket: BracketObject = { id: "unselected_bracket", type: "bracket", bracketKind: "square", side: "open",
      containedObjectIds: [fixture.molecule.id], x: 200, y: 200, width: 16, height: 100, rotation: 0, style: {} };
    const drawing = applyPatch(fixture.context.getDocument()!, { op: "addObject", pageId: fixture.context.getDocument()!.pages[0]!.id, object: bracket });
    const port = await mount(applyPatch(drawing, { op: "setSelection", objectIds: [fixture.molecule.id] }));
    const before = port.read("initial")!;
    const invoke = registerWrite(context => context.documents.applyPatch!({ reason: "Remove structure", patch: { op: "removeObject", objectId: fixture.molecule.id } }));
    await act(async () => { await expect(invoke()).rejects.toThrow(/would change bracket "unselected_bracket"/); });
    expect(port.read("initial")).toBe(before);
  });

  it("refuses removing selected reaction content when core validation updates an unselected reaction", async () => {
    const fixture = testContext();
    const reaction: DocumentObject = { id: "unselected_reaction", type: "reaction", x: 200, y: 200, width: 200, height: 100,
      rotation: 0, style: {}, components: [{ role: "reactant", objectId: fixture.molecule.id }],
      conditionsTextObjectIds: [], arrowObjectIds: [], plusObjectIds: [], mappingState: "absent" };
    const drawing = applyPatch(fixture.context.getDocument()!, { op: "addObject", pageId: fixture.context.getDocument()!.pages[0]!.id, object: reaction });
    const port = await mount(applyPatch(drawing, { op: "setSelection", objectIds: [fixture.molecule.id] }));
    const before = port.read("initial")!;
    const invoke = registerWrite(context => context.documents.applyPatch!({ reason: "Remove reactant", patch: { op: "removeObject", objectId: fixture.molecule.id } }));
    await act(async () => { await expect(invoke()).rejects.toThrow(/would change reaction unselected_reaction/); });
    expect(port.read("initial")).toBe(before);
  });

  it.each([false, true])("checks regenerated bracket chemistry warnings at commit (molecule selected: %s)", async selected => {
    const fixture = testContext();
    const drawing = applyPatch(fixture.context.getDocument()!, { op: "updateObject", objectId: fixture.molecule.id,
      changes: { chemistry: { formula: "C2H6", averageMass: 30.07, atomCount: 2, bondCount: 1, totalCharge: 0,
        isotopeLabels: [], stereochemistry: [], warnings: [] } } });
    const port = await mount(applyPatch(drawing, { op: "setSelection", objectIds: selected ? [fixture.molecule.id] : [] }));
    const before = port.read("initial")!;
    const open: BracketObject = { id: "new_open", type: "bracket", bracketKind: "square", side: "open",
      pairId: "new_pair", repeatUnit: true, bracketUsage: "sru", containedObjectIds: [fixture.molecule.id],
      x: 200, y: 200, width: 16, height: 100, rotation: 0, style: {} };
    const close: BracketObject = { ...open, id: "new_close", side: "close", x: 300, label: "n" };
    const invoke = registerWrite(context => context.documents.applyPatch!({ reason: "Insert repeat unit", patch: {
      op: "batch", patches: [open, close].map(object => ({ op: "addObject", pageId: before.pages[0]!.id, object }))
    } }));
    await act(async () => {
      if (selected) await expect(invoke()).resolves.toMatchObject({ applied: true });
      else await expect(invoke()).rejects.toThrow(/Plugin write refused: molecule.*chemistry/);
    });
    if (selected) expect((port.read("initial")!.pages[0]!.objects[0]! as MoleculeObject).chemistry!.warnings)
      .toEqual([expect.objectContaining({ code: "chemistry.bracket_multiplier" })]);
    else expect(port.read("initial")).toBe(before);
    await act(async () => { window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "edit.undo" } })); });
    expect(port.read("initial")).toEqual(before);
  });

  it.each(["ordinary", "assistant push", "assistant amend"] as const)("guards the last normalization in %s, including label reconciliation and future side effects", async mode => {
    const port = await mount(testContext(false).context.getDocument()!);
    const transactions = getAssistantTransactions(port);
    const tx = mode === "ordinary" ? undefined : transactions.beginAssistantTransaction({ pluginId: "org.chemdraft.writeScopeTest",
      runId: "test-final-state", label: "Test final state", tabId: "initial", sendSelection: { objectIds: [] } });
    const initial = port.read("initial")!;
    let before = initial;
    let guardCalls = 0;
    const normalize = workflow.normalizeCommittedDocument;
    const invoke = registerWrite(async context => {
      if (mode === "assistant amend") {
        await context.documents.applyPatch!({ reason: "First insertion", patch: { op: "addObject", pageId: initial.pages[0]!.id,
          object: { id: "accepted_text", type: "text", text: "Accepted", spans: [], x: 450, y: 450, width: 70, height: 20, rotation: 0, style: {} } } });
        before = port.read("initial")!;
      }
      vi.spyOn(workflow, "normalizeCommittedDocument").mockImplementation(document => {
        const normalized = normalize(document);
        // The first pass is safe; only the history boundary's SECOND pass reconciles a label.
        if (++guardCalls === 1) return normalized;
        return { ...normalized, pages: normalized.pages.map(page => ({ ...page, objects: page.objects.map(object =>
          object.type !== "molecule" ? object : { ...object, atoms: object.atoms.map((atom, i) => i ? atom : {
            ...atom, labelBondSide: { side: "left" as const, atomId: object.atoms[1]!.id }
          }) }) })) };
      });
      await expect(context.documents.applyPatch!({ reason: "Refused insertion", patch: { op: "addObject", pageId: initial.pages[0]!.id,
        object: { id: "refused_text", type: "text", text: "Refused", spans: [], x: 450, y: 500, width: 70, height: 20, rotation: 0, style: {} } }
      })).rejects.toThrow(/Plugin write refused:.*atom.*label bond side/);
    });
    await act(async () => { await invoke(); });
    expect(guardCalls).toBe(2);
    expect(port.read("initial")).toBe(before);
    vi.restoreAllMocks();
    if (tx) await act(async () => {
      const result = transactions.endAssistantTransaction(tx, { touchedIds: [] });
      expect(result.touchedIds).toEqual(mode === "assistant amend" ? ["accepted_text"] : []);
    });
    await act(async () => { window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "edit.undo" } })); });
    expect(port.read("initial")).toEqual(initial);
  });

  it("groups selected-molecule charge marks and later edits into one assistant undo entry", async () => {
    const fixture = testContext();
    const port = await mount(applyPatch(fixture.context.getDocument()!, { op: "setSelection", objectIds: [fixture.molecule.id] }));
    const before = port.read("initial")!;
    const transactions = getAssistantTransactions(port);
    const tx = transactions.beginAssistantTransaction({ pluginId: "org.chemdraft.writeScopeTest", runId: "test-charge",
      label: "Charge and label", tabId: "initial", sendSelection: { objectIds: [fixture.molecule.id] } });
    const mark = chargeMark(before.pages[0]!.objects[0]! as MoleculeObject);
    const invoke = registerWrite(async context => {
      await context.documents.applyPatch!({ reason: "Insert charge", patch: { op: "addObject", pageId: before.pages[0]!.id, object: mark } });
      await context.documents.applyPatch!({ reason: "Style charge", patch: { op: "updateObject", objectId: mark.id, changes: { chargeStyle: "plain" } } });
    });
    await act(async () => { await invoke(); transactions.endAssistantTransaction(tx, { touchedIds: [] }); });
    const after = port.read("initial")!;
    expect(after.selection.objectIds).toEqual(expect.arrayContaining([fixture.molecule.id, mark.id]));
    expect((after.pages[0]!.objects[0]! as MoleculeObject).atoms[0]!.formalCharge).toBe(1);
    await act(async () => { window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "edit.undo" } })); });
    expect(port.read("initial")).toEqual(before);
    await act(async () => { window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "edit.redo" } })); });
    expect(port.read("initial")).toEqual(after);
  });
});

function input(value: string, isComposing = false): void {
  const textarea = container.querySelector(".plugin-canvas-overlay textarea")!;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, value);
  textarea.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing }));
}
async function send(): Promise<void> {
  await act(async () => container.querySelector(".plugin-canvas-overlay textarea")!
    .dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
}

/** jsdom has no browser text insertion default. Deliver each real DOM key event to the
 * focused element, then emulate only its uncancelled text insertion (never refocus it).
 * These traverse MainWindow's document/window shortcut listeners, not the agent bridge. */
async function typeAtFocus(text: string): Promise<void> {
  for (const key of text) await act(async () => {
    const target = document.activeElement!;
    const options = { key, code: key === " " ? "Space" : `Key${key.toUpperCase()}`, bubbles: true, cancelable: true };
    const allowed = target.dispatchEvent(new KeyboardEvent("keydown", options))
      && target.dispatchEvent(new KeyboardEvent("keypress", { ...options, charCode: key.charCodeAt(0) }));
    if (allowed && target instanceof HTMLTextAreaElement
      && target.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType: "insertText", data: key }))) {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(target, target.value + key);
      target.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: key }));
    }
    target.dispatchEvent(new KeyboardEvent("keyup", options));
  });
}

/** Dispatch through the actual DOM path without supplying the focus handoff under test.
 * In particular, do not call canvas.focus(): page tools can cancel browser focus defaults. */
async function canvasPointer(target: Element, type: "pointerdown" | "pointermove" | "pointerup",
  options: MouseEventInit & { pointerType?: string; isPrimary?: boolean; pointerId?: number } = {}): Promise<MouseEvent> {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: 500, clientY: 500, ...options });
  await act(async () => {
    Object.defineProperties(event, { pointerId: { value: options.pointerId ?? 1 }, pointerType: { value: options.pointerType ?? "mouse" },
      isPrimary: { value: options.isPrimary ?? true } });
    target.dispatchEvent(event);
  });
  return event;
}

/** jsdom dispatches mouse events but has no mouse focus/scroll defaults. Run the
 * WebView2 focus default if mousedown is allowed; this must exercise the focusin
 * recovery, not merely assert that the pointer handler left activeElement alone. */
async function canvasMouseDefault(target: HTMLElement, options: MouseEventInit = {}): Promise<MouseEvent> {
  const event = new MouseEvent("mousedown", { bubbles: true, cancelable: true,
    button: 0, clientX: 500, clientY: 500, ...options });
  await act(async () => {
    if (target.dispatchEvent(event)) {
      const focusTarget = target.closest<HTMLElement>("[tabindex], input, textarea, select, button, a[href], [contenteditable='true']");
      if (focusTarget) focusTarget.focus({ preventScroll: true });
      else if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    }
  });
  return event;
}

async function undoAtFocus(platform: "macos" | "windows"): Promise<void> {
  await act(async () => {
    const options = { key: "z", code: "KeyZ", bubbles: true, cancelable: true,
      metaKey: platform === "macos", ctrlKey: platform === "windows" };
    document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", options));
    document.activeElement!.dispatchEvent(new KeyboardEvent("keyup", options));
  });
}

describe("MainWindow canvas overlays", () => {
  beforeEach(async () => {
    vi.spyOn(window, "addEventListener");
    vi.spyOn(window, "removeEventListener");
    vi.stubGlobal("localStorage", new MemoryStorage()); vi.stubGlobal("ResizeObserver", TestResizeObserver); vi.stubGlobal("CSS", { escape: (value: string) => value });
    HTMLElement.prototype.setPointerCapture ??= () => {};
    HTMLElement.prototype.releasePointerCapture ??= () => {};
    HTMLElement.prototype.hasPointerCapture ??= () => false;
    submit.mockReset().mockResolvedValue(undefined); select.mockReset().mockResolvedValue(undefined);
    container = document.createElement("div"); document.body.append(container); root = createRoot(container);
    await act(async () => root.render(<MainWindow initialPaletteMode="hidden" initialRulersVisible={false} nativePalette={false} />));
    // jsdom has no layout. Model a bordered, offset viewport with native scrollbar gutters.
    const canvas = container.querySelector<HTMLElement>(".canvas-region")!;
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({ x: 100, y: 100, left: 100, top: 100,
      width: 820, height: 620, right: 920, bottom: 720, toJSON: () => ({}) });
    for (const [key, value] of Object.entries({ clientLeft: 2, clientTop: 2, clientWidth: 800, clientHeight: 600 })) {
      vi.spyOn(canvas, key as "clientLeft" | "clientTop" | "clientWidth" | "clientHeight", "get").mockReturnValue(value);
    }
    await act(async () => {
      captured.runtime!.registerPlugin({ id: pluginId, name: "Overlay test", version: "0.1.0", apiVersion: "^0.1.10",
        entry: "test.js", permissions: ["ui.canvas"], contributes: {
          commands: [{ id: commandId, title: "Send" }, { id: selectId, title: "Provider" }],
          canvasOverlays: [{ id: overlayId, title: "Assistant overlay", icon: "data:image/png;base64,AA==", commandId,
            prompt: { kind: "prompt", id: "message", commandId: selectId, label: "Message", select: {
              id: "provider", label: "Provider", value: "codex", commandId: selectId, options: [{ value: "codex", label: "Codex" }]
            } } }]
        }
      }, { commandHandlers: { [commandId]: submit, [selectId]: select } });
    });
    await act(async () => container.querySelector<HTMLButtonElement>(".plugin-canvas-overlay-icon")!.click());
  });
  afterEach(async () => {
    await act(async () => root.unmount()); container.remove(); captured.runtime = undefined; vi.restoreAllMocks(); vi.unstubAllGlobals();
  });

  it("renders a registered overlay and delivers Enter to its own command with overlay input", async () => {
    expect(container.querySelector(".plugin-canvas-overlay")).not.toBeNull(); expect(container.querySelector(".page .plugin-canvas-overlay")).toBeNull();
    expect(container.querySelector(".plugin-canvas-overlay-panel")).toBeNull();
    await act(async () => input("Draw aspirin")); await send(); expect(submit).toHaveBeenCalledOnce(); expect(select).not.toHaveBeenCalled();
    expect(submit.mock.calls[0]![0].input).toEqual({ source: "overlay", overlayId, sectionId: "message",
      control: "prompt", text: "Draw aspirin", selected: "codex" });
    expect(container.querySelector<HTMLTextAreaElement>(".plugin-canvas-overlay textarea")!.value).toBe("");
  });

  describe.each(["macos", "windows"] as const)("canvas focus handoff on %s", platform => {
    beforeEach(async () => {
      await act(async () => root.render(<MainWindow initialPaletteMode="hidden" initialRulersVisible={false}
        nativePalette={false} shortcutPlatform={platform} />));
    });

    it("hands focus back from the prompt exactly once for a primary page press (#211)", async () => {
      const canvas = container.querySelector<HTMLElement>(".canvas-region")!;
      const focus = vi.spyOn(canvas, "focus");
      expect(document.activeElement).toBe(container.querySelector(".plugin-canvas-overlay textarea"));
      await canvasPointer(container.querySelector(".page")!, "pointerdown");
      expect(document.activeElement).toBe(canvas);
      expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
      await canvasPointer(canvas, "pointerup");
    });

    it("does not claim BODY focus during prompt composition and recovers after compositionend", async () => {
      const textarea = container.querySelector<HTMLTextAreaElement>(".plugin-canvas-overlay textarea")!;
      const canvas = container.querySelector<HTMLElement>(".canvas-region")!;
      const focus = vi.spyOn(canvas, "focus");
      await act(async () => {
        textarea.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
        textarea.blur();
      });
      expect(document.activeElement).toBe(document.body);
      await canvasPointer(canvas, "pointerdown");
      expect(document.activeElement).toBe(document.body);
      expect(focus).not.toHaveBeenCalled();
      await canvasPointer(canvas, "pointerup");
      await act(async () => textarea.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "あ" })));
      await canvasPointer(canvas, "pointerdown");
      expect(document.activeElement).toBe(canvas);
      expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
      await canvasPointer(canvas, "pointerup");
    });

    it("leaves all IME events untouched through the textarea and window, then sends and collapses on ordinary keys", async () => {
      const textarea = container.querySelector<HTMLTextAreaElement>(".plugin-canvas-overlay textarea")!;
      const widget = container.querySelector<HTMLElement>(".plugin-canvas-overlay")!;
      await act(async () => input("あ"));
      const events: Event[] = [new CompositionEvent("compositionstart", { bubbles: true, cancelable: true })];
      for (const key of ["Enter", " ", "Escape", "Process", "F5"]) {
        for (const flags of [{ isComposing: true, keyCode: 13 }, { isComposing: false, keyCode: 229 }]) {
          for (const type of ["keydown", "keyup"]) events.push(new KeyboardEvent(type, { key, ...flags, bubbles: true, cancelable: true }));
        }
      }
      events.push(
        new InputEvent("beforeinput", { bubbles: true, cancelable: true, isComposing: true, inputType: "insertCompositionText", data: "あ" }),
        new InputEvent("input", { bubbles: true, cancelable: true, isComposing: true, inputType: "insertCompositionText", data: "あ" }),
        new CompositionEvent("compositionupdate", { bubbles: true, cancelable: true, data: "あ" }),
        new CompositionEvent("compositionend", { bubbles: true, cancelable: true, data: "あ" }),
        new CompositionEvent("compositioncancel", { bubbles: true, cancelable: true })
      );
      for (const event of events) {
        // The window-wide reload guard cancels F5's default on Windows whatever the IME
        // state (a reload discards the document). That is its cancel, not the composition guard's.
        const reloadGuarded = event instanceof KeyboardEvent && event.type === "keydown"
          && isBrowserReloadChord(event, platform);
        const reached = vi.fn((observed: Event) => {
          expect(observed).toBe(event);
          expect(observed.defaultPrevented).toBe(reloadGuarded);
          expect(observed.cancelBubble).toBe(false);
        });
        const prevent = vi.spyOn(event, "preventDefault");
        const stop = vi.spyOn(event, "stopPropagation");
        const stopImmediate = vi.spyOn(event, "stopImmediatePropagation");
        textarea.addEventListener(event.type, reached);
        document.addEventListener(event.type, reached);
        window.addEventListener(event.type, reached);
        const last = vi.fn();
        window.addEventListener(event.type, last);
        try {
          await act(async () => { expect(textarea.dispatchEvent(event)).toBe(!reloadGuarded); });
          expect(reached).toHaveBeenCalledTimes(3);
          expect(last).toHaveBeenCalledOnce();
          if (reloadGuarded) {
            expect(prevent).toHaveBeenCalledOnce();
            expect(wasBrowserReloadPrevented(event as KeyboardEvent)).toBe(true);
          } else expect(prevent).not.toHaveBeenCalled();
          expect(stop).not.toHaveBeenCalled();
          expect(stopImmediate).not.toHaveBeenCalled();
          expect(event.defaultPrevented).toBe(reloadGuarded);
        } finally {
          textarea.removeEventListener(event.type, reached);
          document.removeEventListener(event.type, reached);
          window.removeEventListener(event.type, reached);
          window.removeEventListener(event.type, last);
        }
        expect(submit).not.toHaveBeenCalled();
        expect(widget.dataset.expanded).toBe("true");
        expect(document.activeElement).toBe(textarea);
      }
      expect(widget.dataset.composing).toBeUndefined();
      await send();
      expect(submit).toHaveBeenCalledOnce();
      expect(submit.mock.calls[0]![0].input?.text).toBe("あ");
      // A missing compositionend must also leave the next plain Escape free to collapse.
      await act(async () => textarea.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })));
      const escape = new KeyboardEvent("keydown", { key: "Escape", keyCode: 27, bubbles: true, cancelable: true });
      const reached = vi.fn();
      window.addEventListener("keydown", reached);
      try { await act(async () => textarea.dispatchEvent(escape)); }
      finally { window.removeEventListener("keydown", reached); }
      expect(reached).toHaveBeenCalledOnce();
      expect(escape.defaultPrevented).toBe(false);
      expect(widget.dataset.composing).toBeUndefined();
      expect(widget.dataset.expanded).toBe("false");
      expect(document.activeElement).toBe(container.querySelector(".canvas-region"));
    });

    it("keeps the prompt focused for a press inside the overlay", async () => {
      const textarea = container.querySelector<HTMLTextAreaElement>(".plugin-canvas-overlay textarea")!;
      expect(document.activeElement).toBe(textarea);
      await canvasPointer(textarea, "pointerdown");
      await canvasPointer(textarea, "pointerup");
      expect(document.activeElement).toBe(textarea);
    });

    it.each([
      { name: "middle button", button: 1 },
      { name: "secondary pen", button: 0, pointerType: "pen", isPrimary: false },
      { name: "secondary touch", button: 0, pointerType: "touch", isPrimary: false }
    ])("keeps the prompt focused for a $name press", async options => {
      const textarea = container.querySelector<HTMLTextAreaElement>(".plugin-canvas-overlay textarea")!;
      expect(document.activeElement).toBe(textarea);
      await canvasPointer(container.querySelector(".page")!, "pointerdown", options);
      await canvasPointer(container.querySelector(".canvas-region")!, "pointerup", options);
      expect(document.activeElement).toBe(textarea);
    });

    it.each([
      { name: "right button", button: 2 },
      { name: "pen barrel button", button: 2, pointerType: "pen" }
    ])("moves focus to the canvas for a $name press", async options => {
      const canvas = container.querySelector<HTMLElement>(".canvas-region")!;
      await canvasPointer(container.querySelector(".page")!, "pointerdown", options);
      expect(document.activeElement).toBe(canvas);
      await canvasPointer(canvas, "pointerup", options);
    });

    it.each([
      { name: "vertical scrollbar", clientX: 902, clientY: 500 },
      { name: "horizontal scrollbar", clientX: 500, clientY: 702 },
      { name: "scrollbar corner", clientX: 910, clientY: 710 },
      { name: "left border", clientX: 101, clientY: 500 },
      { name: "top border", clientX: 500, clientY: 101 }
    ])("keeps the prompt focused for a press on the $name", async options => {
      const textarea = container.querySelector<HTMLTextAreaElement>(".plugin-canvas-overlay textarea")!;
      const canvas = container.querySelector<HTMLElement>(".canvas-region")!;
      await typeAtFocus("Draft");
      const blur = vi.fn();
      const focusout = vi.fn();
      textarea.addEventListener("blur", blur);
      textarea.addEventListener("focusout", focusout);
      expect(document.activeElement).toBe(textarea);
      const press = await canvasPointer(canvas, "pointerdown", options);
      expect(press.defaultPrevented).toBe(false);
      expect(container.querySelector<HTMLElement>(".plugin-canvas-overlay")!.hidden).toBe(false);
      const focusDefault = vi.fn();
      canvas.addEventListener("focus", focusDefault, { once: true });
      const mouse = await canvasMouseDefault(canvas, options);
      expect(focusDefault).toHaveBeenCalledOnce();
      expect(mouse.defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(textarea);
      expect(blur).toHaveBeenCalledOnce();
      expect(focusout).toHaveBeenCalledOnce();
      expect(textarea.value).toBe("Draft");
      expect(submit).not.toHaveBeenCalled();
      expect(select).not.toHaveBeenCalled();
      // Neither mousedown nor scroll is cancelled, so the native scrollbar keeps
      // its thumb/track action. Model the resulting scroll in layout-less jsdom.
      const scroll = new Event("scroll", { cancelable: true });
      await act(async () => {
        canvas.scrollTop = 120;
        canvas.scrollLeft = 90;
        canvas.dispatchEvent(scroll);
      });
      expect(scroll.defaultPrevented).toBe(false);
      expect(canvas.scrollTop).toBe(120);
      expect(canvas.scrollLeft).toBe(90);
      await canvasPointer(canvas, "pointerup", options);
      expect(document.activeElement).toBe(textarea);
      // Protection lasts only for this press; keyboard/programmatic focus still works.
      await act(async () => canvas.focus());
      expect(document.activeElement).toBe(canvas);
    });

    it("preserves scrollbar focus for mousedown without pointerdown and releases it on mouseup", async () => {
      const textarea = container.querySelector<HTMLTextAreaElement>(".plugin-canvas-overlay textarea")!;
      const canvas = container.querySelector<HTMLElement>(".canvas-region")!;
      const mouse = await canvasMouseDefault(canvas, { clientX: 910 });
      expect(mouse.defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(textarea);
      await act(async () => canvas.dispatchEvent(new MouseEvent("mouseup", { bubbles: true })));
      await act(async () => canvas.focus());
      expect(document.activeElement).toBe(canvas);
    });

    it.each(["pointerup", "pointercancel"])("undoes repeated engine focus moves throughout a press until %s", async terminal => {
      const textarea = container.querySelector<HTMLTextAreaElement>(".plugin-canvas-overlay textarea")!;
      const canvas = container.querySelector<HTMLElement>(".canvas-region")!;
      const overlay = container.querySelector<HTMLElement>(".plugin-canvas-overlay")!;
      vi.useFakeTimers();
      try {
        await canvasPointer(canvas, "pointerdown", { clientX: 910 });
        await canvasMouseDefault(canvas, { clientX: 910 });
        expect(document.activeElement).toBe(textarea);
        // Pointer activity renews protection throughout a long scrollbar drag.
        for (let i = 0; i < 5; i++) {
          await act(async () => {
            vi.advanceTimersByTime(400);
            canvas.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, buttons: 1 }));
          });
        }
        await act(async () => canvas.focus());
        expect(document.activeElement).toBe(textarea);
        expect(overlay.dataset.preservingFocus).toBe("true");
        await act(async () => canvas.dispatchEvent(new Event(terminal, { bubbles: true })));
        expect(overlay.dataset.preservingFocus).toBeUndefined();
        await act(async () => canvas.focus());
        expect(document.activeElement).toBe(canvas);
      } finally { vi.useRealTimers(); }
    });

    it("expires preserved focus when a press loses its release", async () => {
      const textarea = container.querySelector<HTMLTextAreaElement>(".plugin-canvas-overlay textarea")!;
      const canvas = container.querySelector<HTMLElement>(".canvas-region")!;
      const overlay = container.querySelector<HTMLElement>(".plugin-canvas-overlay")!;
      vi.useFakeTimers();
      try {
        await canvasPointer(canvas, "pointerdown", { clientX: 910 });
        await act(async () => vi.advanceTimersByTime(400));
        await act(async () => canvas.focus());
        expect(document.activeElement).toBe(textarea);
        await act(async () => vi.advanceTimersByTime(101));
        expect(overlay.dataset.preservingFocus).toBeUndefined();
        await act(async () => canvas.focus());
        expect(document.activeElement).toBe(canvas);
      } finally { vi.useRealTimers(); }
    });

    it.each(["pointerup", "pointercancel", "lostpointercapture", "blur"])("releases preserved focus after %s even without mouseup", async terminal => {
      const canvas = container.querySelector<HTMLElement>(".canvas-region")!;
      const overlay = container.querySelector<HTMLElement>(".plugin-canvas-overlay")!;
      vi.useFakeTimers();
      try {
        // Leave the engine-default focus pending, as when a mouseup is lost.
        await canvasPointer(canvas, "pointerdown", { clientX: 910 });
        expect(overlay.dataset.preservingFocus).toBe("true");
        await act(async () => {
          if (terminal === "blur") window.dispatchEvent(new Event("blur"));
          else canvas.dispatchEvent(new Event(terminal, { bubbles: true }));
        });
        expect(overlay.dataset.preservingFocus).toBeUndefined();
        await act(async () => canvas.focus());
        expect(document.activeElement).toBe(canvas);
      } finally { vi.useRealTimers(); }
    });

    it("commits the final input before an immediate canvas press and retains it for Send", async () => {
      const textarea = container.querySelector<HTMLTextAreaElement>(".plugin-canvas-overlay textarea")!;
      const canvas = container.querySelector<HTMLElement>(".canvas-region")!;
      await typeAtFocus("ab");
      const valueAtBlur = vi.fn(() => ({ value: textarea.value,
        hidden: container.querySelector<HTMLElement>(".plugin-canvas-overlay")!.hidden }));
      textarea.addEventListener("blur", valueAtBlur);
      // Deliberately no act/render/timer gap between the last input and pointerdown.
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, "abc");
        textarea.dispatchEvent(new InputEvent("input", { bubbles: true, data: "c", inputType: "insertText" }));
        const press = new MouseEvent("pointerdown", { bubbles: true, cancelable: true, clientX: 500, clientY: 500 });
        Object.defineProperties(press, { pointerId: { value: 1 }, isPrimary: { value: true } });
        canvas.dispatchEvent(press);
      });
      expect(document.activeElement).toBe(canvas);
      expect(valueAtBlur).toHaveReturnedWith({ value: "abc", hidden: false });
      await canvasPointer(canvas, "pointerup");
      expect(textarea.value).toBe("abc");
      await act(async () => textarea.focus());
      await send();
      expect(submit.mock.calls[0]![0].input?.text).toBe("abc");
    });

    it.each(["compositionstart", "input.isComposing", "keydown.isComposing"])("prevents blur and focusout for scrollbar and drawing presses during %s until compositionend", async start => {
      const textarea = container.querySelector<HTMLTextAreaElement>(".plugin-canvas-overlay textarea")!;
      const canvas = container.querySelector<HTMLElement>(".canvas-region")!;
      const page = container.querySelector<HTMLElement>(".page")!;
      const blur = vi.fn();
      const focusout = vi.fn();
      textarea.addEventListener("blur", blur);
      textarea.addEventListener("focusout", focusout);
      await act(async () => {
        if (start === "compositionstart") textarea.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
        else if (start === "input.isComposing") textarea.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true }));
        else textarea.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Process", isComposing: true }));
        input("あ", true);
      });
      expect(canvas.hasAttribute("tabindex")).toBe(false);
      for (const { target, clientX, clientY } of [
        { target: canvas, clientX: 902, clientY: 500 },
        { target: canvas, clientX: 500, clientY: 702 },
        { target: canvas, clientX: 910, clientY: 710 },
        { target: page, clientX: 500, clientY: 500 }
      ]) for (const button of [0, 2]) {
        const options = { button, clientX, clientY };
        const press = await canvasPointer(target, "pointerdown", options);
        expect(press.defaultPrevented).toBe(true);
        // Model an engine that still sends mousedown after a cancelled pointerdown.
        // Without cancellation, its focus default must blur even without tabindex.
        const mouse = await canvasMouseDefault(target, options);
        expect(mouse.defaultPrevented).toBe(true);
        // Direct engine focus attempts must also leave the composition intact.
        await act(async () => canvas.focus({ preventScroll: true }));
        expect(document.activeElement).toBe(textarea);
        expect(blur).not.toHaveBeenCalled();
        expect(focusout).not.toHaveBeenCalled();
        expect(container.querySelector<HTMLElement>(".plugin-canvas-overlay")!.dataset.composing).toBe("true");
        expect(textarea.value).toBe("あ");
        expect(submit).not.toHaveBeenCalled();
        expect(select).not.toHaveBeenCalled();
        expect(container.querySelector<HTMLElement>(".plugin-canvas-overlay")!.hidden).toBe(false);
        await canvasPointer(target, "pointerup", options);
      }
      await act(async () => {
        textarea.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "あ" }));
        input("あ");
      });
      expect(canvas.getAttribute("tabindex")).toBe("-1");
      await canvasPointer(canvas, "pointerdown");
      expect(document.activeElement).toBe(canvas);
      await canvasPointer(canvas, "pointerup");
      await act(async () => textarea.focus());
      await send();
      expect(submit.mock.calls[0]![0].input?.text).toBe("あ");
    });

    it.each(["normal keydown", "normal input", "prompt blur", "Escape"])("releases a focused orphan on %s and the next bond press works", async terminal => {
      await act(async () => window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "tool.bond" } })));
      const textarea = container.querySelector<HTMLTextAreaElement>(".plugin-canvas-overlay textarea")!;
      const canvas = container.querySelector<HTMLElement>(".canvas-region")!;
      const page = container.querySelector<HTMLElement>(".page")!;
      const widget = container.querySelector<HTMLElement>(".plugin-canvas-overlay")!;
      vi.spyOn(page, "getBoundingClientRect").mockReturnValue({ x: 200, y: 200, left: 200, top: 200,
        width: 600, height: 800, right: 800, bottom: 1000, toJSON: () => ({}) });
      const before = getAssistantHistoryPort().read("initial")!;
      vi.useFakeTimers();
      try {
        await act(async () => {
          textarea.focus();
          textarea.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
          input("あ", true);
          vi.advanceTimersByTime(12000);
        });
        expect((await canvasPointer(page, "pointerdown")).defaultPrevented).toBe(true);
        await canvasPointer(page, "pointerup");
        expect(widget.dataset.composing).toBe("true");
        expect(widget.querySelector('[role="status"]')?.textContent).toBe("Finishing input…");
        expect(widget.hidden).toBe(false);
        expect(document.activeElement).toBe(textarea);
        expect(getAssistantHistoryPort().read("initial")).toBe(before);
        await act(async () => {
          if (terminal === "prompt blur") textarea.blur();
          else if (terminal === "normal input") input("あb");
          else textarea.dispatchEvent(new KeyboardEvent("keydown", {
            bubbles: true, cancelable: true, key: terminal === "Escape" ? "Escape" : "b", isComposing: false, keyCode: 0
          }));
        });
        expect(widget.dataset.composing).toBeUndefined();
        expect(widget.querySelector('[role="status"]')?.textContent).not.toContain("Finishing input…");
        expect(canvas.getAttribute("tabindex")).toBe("-1");
        expect(widget.dataset.expanded).toBe(terminal === "Escape" ? "false" : "true");
        await canvasPointer(page, "pointerdown");
        await canvasPointer(page, "pointerup");
        const after = getAssistantHistoryPort().read("initial")!;
        expect(after).not.toBe(before);
        expect(after.pages[0]!.objects.some(object => object.type === "molecule")).toBe(true);
      } finally { vi.useRealTimers(); }
    });

    it("does not arm on a 229 mode key and allows the very next canvas press", async () => {
      const textarea = container.querySelector<HTMLTextAreaElement>(".plugin-canvas-overlay textarea")!;
      await act(async () => textarea.dispatchEvent(new KeyboardEvent("keydown", {
        bubbles: true, key: "Process", keyCode: 229, isComposing: false
      })));
      expect(container.querySelector<HTMLElement>(".plugin-canvas-overlay")!.dataset.composing).toBeUndefined();
      const canvas = container.querySelector<HTMLElement>(".canvas-region")!;
      expect((await canvasPointer(canvas, "pointerdown")).defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(canvas);
      await canvasPointer(canvas, "pointerup");
    });

    it("leaves main-window chrome and overlay controls usable during composition", async () => {
      const textarea = container.querySelector<HTMLTextAreaElement>(".plugin-canvas-overlay textarea")!;
      const widget = container.querySelector<HTMLElement>(".plugin-canvas-overlay")!;
      const canvas = container.querySelector<HTMLElement>(".canvas-region")!;
      vi.spyOn(container.querySelector<HTMLElement>(".plugin-canvas-overlay-layer")!, "getBoundingClientRect")
        .mockImplementation(() => canvas.getBoundingClientRect());
      await act(async () => window.dispatchEvent(new Event("resize")));
      const chrome = container.querySelector(".document-tab-strip")!;
      expect(chrome).not.toBeNull();
      const provider = widget.querySelector("select")!;
      const collapse = widget.querySelector<HTMLButtonElement>('button[aria-label="Collapse Assistant overlay"]')!;
      const grip = widget.querySelector<HTMLElement>(".plugin-canvas-overlay-resize")!;
      const clicked = vi.fn();
      chrome.addEventListener("click", clicked);
      await act(async () => textarea.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })));
      for (const target of [chrome, provider, collapse]) {
        expect((await canvasPointer(target, "pointerdown")).defaultPrevented).toBe(false);
        expect(widget.dataset.composing).toBe("true");
        await canvasPointer(target, "pointerup");
      }
      await act(async () => {
        expect(chrome.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }))).toBe(true);
      });
      expect(clicked).toHaveBeenCalledOnce();
      expect(widget.dataset.composing).toBe("true");
      await act(async () => {
        expect(provider.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }))).toBe(true);
        provider.dispatchEvent(new Event("change", { bubbles: true }));
      });
      expect(select).toHaveBeenCalledOnce();
      expect(widget.dataset.composing).toBe("true");
      // The grip intentionally prevents the browser's selection default; verify
      // its own resize handler runs and canvas-targeted captured moves can finish.
      const heightBefore = widget.style.height;
      await canvasPointer(grip, "pointerdown", { clientY: 300, buttons: 1 });
      await canvasPointer(container.querySelector(".page")!, "pointermove", { clientY: 250, buttons: 1 });
      await canvasPointer(container.querySelector(".page")!, "pointerup", { clientY: 250 });
      expect(widget.style.height).not.toBe(heightBefore);
      expect(widget.dataset.composing).toBe("true");
      await act(async () => collapse.click());
      expect(widget.dataset.expanded).toBe("false");
      expect(document.activeElement).toBe(container.querySelector(".canvas-region"));
    });

    it.each(["tool.bond", "tool.text"])("blocks real %s gestures throughout composition", async commandId => {
      await act(async () => window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } })));
      expect(container.querySelector("[data-active-tool]")?.getAttribute("data-active-tool")).toBe(commandId);
      const textarea = container.querySelector<HTMLTextAreaElement>(".plugin-canvas-overlay textarea")!;
      const widget = container.querySelector<HTMLElement>(".plugin-canvas-overlay")!;
      const page = container.querySelector<HTMLElement>(".page")!;
      vi.spyOn(page, "getBoundingClientRect").mockReturnValue({ x: 200, y: 200, left: 200, top: 200,
        width: 600, height: 800, right: 800, bottom: 1000, toJSON: () => ({}) });
      const capture = vi.spyOn(page, "setPointerCapture");
      const before = getAssistantHistoryPort().read("initial")!;
      await act(async () => {
        textarea.focus();
        textarea.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
        input("あ", true);
      });
      const reacted = vi.fn();
      window.addEventListener("pointerdown", reacted, true);
      try {
        // Model a transient activeElement while the native IME still owns the
        // prompt. Exercise the real tools without the React focus guard.
        const activeElement = vi.spyOn(document, "activeElement", "get");
        try {
          activeElement.mockReturnValue(document.body);
          await canvasPointer(page, "pointerdown");
          expect(getAssistantHistoryPort().read("initial")).toBe(before);
          expect(capture).not.toHaveBeenCalled();
          expect(container.querySelector(".text-object-editor")).toBeNull();
          await canvasPointer(page, "pointerup");
        } finally { activeElement.mockRestore(); }
        for (const target of [page, container.querySelector(".page-svg-surface")!, container.querySelector(".page-interaction-layer")!]) {
          for (const pointerType of ["mouse", "pen", "touch"]) for (const button of [0, 1, 2, 3, 4]) {
            const options = { pointerType, button };
            expect((await canvasPointer(target, "pointerdown", options)).defaultPrevented).toBe(true);
            expect(getAssistantHistoryPort().read("initial")).toBe(before);
            expect(widget.hidden).toBe(false);
            expect(document.activeElement).toBe(textarea);
            await canvasPointer(target, "pointerup", options);
          }
        }
      } finally { window.removeEventListener("pointerdown", reacted, true); }
      expect(reacted).not.toHaveBeenCalled();
      expect(capture).not.toHaveBeenCalled();
      expect(container.querySelector(".text-object-editor")).toBeNull();
      expect(getAssistantHistoryPort().read("initial")).toBe(before);
      expect(widget.dataset.composing).toBe("true");
      expect(textarea.value).toBe("あ");
      expect(submit).not.toHaveBeenCalled();
      expect(select).not.toHaveBeenCalled();

      // The same real tool must work as soon as composition ends.
      await act(async () => textarea.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "あ" })));
      await canvasPointer(page, "pointerdown");
      expect(widget.hidden).toBe(true);
      expect(getAssistantHistoryPort().read("initial")).not.toBe(before);
      if (commandId === "tool.bond") {
        expect(capture).toHaveBeenCalled();
        expect(getAssistantHistoryPort().read("initial")!.pages[0]!.objects.some(object => object.type === "molecule")).toBe(true);
      } else expect(container.querySelector(".text-object-editor")).not.toBeNull();
      await canvasPointer(page, "pointerup");
      expect(widget.hidden).toBe(false);
    });

    it.each(["tool.text", "tool.select"])("blocks text-object double-click editing with %s after a focused candidate pause exceeds the old expiry", async commandId => {
      vi.useFakeTimers();
      try {
        const port = getAssistantHistoryPort();
        const initial = port.read("initial")!;
        const text = testContext().text;
        await act(async () => {
          // The user's own text, through the window's user-edit commit.
          commitUserEditForTests(applyPatch(initial, { op: "addObject", pageId: initial.pages[0]!.id, object: text }), "Test text");
          window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } }));
        });
        expect(container.querySelector("[data-active-tool]")?.getAttribute("data-active-tool")).toBe(commandId);
        const textarea = container.querySelector<HTMLTextAreaElement>(".plugin-canvas-overlay textarea")!;
        const widget = container.querySelector<HTMLElement>(".plugin-canvas-overlay")!;
        const target = container.querySelector(`[data-page-svg-object-visual="${text.id}"]`)!;
        expect(target).not.toBeNull();
        const before = port.read("initial")!;
        await act(async () => {
          textarea.focus();
          textarea.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
          input("あ", true);
        });
        await act(async () => vi.advanceTimersByTime(12000));
        expect(document.activeElement).toBe(textarea);
        // Text opens on the first pointerdown, whereas Select waits for dblclick.
        // Exercise both SVG glyphs and the separate interaction chrome, with every
        // native phase: a lone dblclick never tested the Text-tool edit path.
        const chrome = container.querySelector(`.text-object[data-object-id="${text.id}"]`)!;
        expect(chrome).not.toBeNull();
        for (const hit of [target, chrome]) {
          for (const detail of [1, 2]) {
            await canvasPointer(hit, "pointerdown", { detail, buttons: 1 });
            expect(container.querySelector(".text-object-editor")).toBeNull();
            await canvasMouseDefault(hit as HTMLElement, { detail, buttons: 1 });
            await canvasPointer(hit, "pointermove", { detail, buttons: 1 });
            await canvasPointer(hit, "pointerup", { detail });
            await act(async () => {
              for (const type of ["click", ...(detail === 2 ? ["dblclick"] : [])]) {
                expect(hit.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, detail }))).toBe(false);
              }
            });
            expect(container.querySelector(".text-object-editor")).toBeNull();
            expect(container.textContent).not.toContain("Editing text");
            expect(widget.hidden).toBe(false);
            expect(document.activeElement).toBe(textarea);
            expect(widget.dataset.composing).toBe("true");
          }
        }
        expect(container.querySelector(".text-object-editor")).toBeNull();
        expect(port.read("initial")).toBe(before);
        expect(document.activeElement).toBe(textarea);
        expect(widget.dataset.composing).toBe("true");
        expect(textarea.value).toBe("あ");
        await act(async () => {
          textarea.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "あ" }));
          target.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, detail: 2 }));
        });
        const editor = container.querySelector(".text-object-editor");
        expect(editor).not.toBeNull();
        expect(document.activeElement).toBe(editor);
        expect(port.read("initial")!.selection.objectIds).toEqual([text.id]);
      } finally { vi.useRealTimers(); }
    });

    it.each(["keydown before end", "keydown after end", "keydown after input"])("draws on the very next bond press after WebKit commit (%s)", async order => {
      await act(async () => window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "tool.bond" } })));
      const textarea = container.querySelector<HTMLTextAreaElement>(".plugin-canvas-overlay textarea")!;
      const widget = container.querySelector<HTMLElement>(".plugin-canvas-overlay")!;
      const page = container.querySelector<HTMLElement>(".page")!;
      vi.spyOn(page, "getBoundingClientRect").mockReturnValue({ x: 200, y: 200, left: 200, top: 200,
        width: 600, height: 800, right: 800, bottom: 1000, toJSON: () => ({}) });
      const before = getAssistantHistoryPort().read("initial")!;
      await act(async () => {
        textarea.focus();
        textarea.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
        input("あ", true);
        const commitKey = () => textarea.dispatchEvent(new KeyboardEvent("keydown", {
          key: "Enter", keyCode: 229, isComposing: true, bubbles: true, cancelable: true
        }));
        if (order === "keydown before end") commitKey();
        textarea.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "あ" }));
        if (order === "keydown after end") commitKey();
        textarea.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: "あ" }));
        if (order === "keydown after input") commitKey();
        textarea.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", keyCode: 13, bubbles: true }));
      });
      expect(widget.dataset.composing).toBeUndefined();
      expect(document.activeElement).toBe(textarea);
      expect(submit).not.toHaveBeenCalled();
      await canvasPointer(page, "pointerdown", { buttons: 1 });
      await canvasPointer(page, "pointerup");
      const after = getAssistantHistoryPort().read("initial")!;
      expect(after).not.toBe(before);
      expect(after.pages[0]!.objects.some(object => object.type === "molecule")).toBe(true);
      expect(widget.hidden).toBe(false);
    });

    it.each(["compositionend", "compositioncancel", "prompt blur", "normal keydown", "overlay removal", "unmount"])("removes non-passive composition listeners on %s", async terminal => {
      const guards = () => vi.mocked(window.addEventListener).mock.calls.filter(([type, , options]) =>
        type === "touchstart" && typeof options === "object" && options.capture && options.passive === false);
      const attached = () => guards().length - vi.mocked(window.removeEventListener).mock.calls.filter(([type, listener, options]) =>
        type === "touchstart" && (options === true || typeof options === "object" && options.capture)
          && guards().some(([, guard]) => listener === guard)).length;
      const textarea = container.querySelector<HTMLTextAreaElement>(".plugin-canvas-overlay textarea")!;
      expect(guards()).toHaveLength(0);
      vi.useFakeTimers();
      try {
        // Repeat to catch duplicate registration or a listener left after a clear.
        for (let cycle = 0; cycle < 2; cycle++) {
          await act(async () => {
            textarea.focus();
            textarea.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
            expect(attached()).toBe(1);
            textarea.dispatchEvent(new CompositionEvent("compositionupdate", { bubbles: true }));
            expect(attached()).toBe(1);
          });
          await act(async () => {
            if (terminal === "normal keydown") textarea.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "b" }));
            else if (terminal === "prompt blur") textarea.blur();
            else if (terminal === "overlay removal") captured.runtime!.unregisterPlugin(pluginId);
            else if (terminal === "unmount") root.unmount();
            else textarea.dispatchEvent(new CompositionEvent(terminal, { bubbles: true }));
          });
          expect(attached()).toBe(0);
          if (terminal === "overlay removal" || terminal === "unmount") break;
        }
      } finally { vi.useRealTimers(); }
    });

    it.each(["pointerdown", "mousedown", "touchstart", "contextmenu", "auxclick", "click", "dblclick"])("cancels composing canvas %s before any other listener reacts", async type => {
      const textarea = container.querySelector<HTMLTextAreaElement>(".plugin-canvas-overlay textarea")!;
      const widget = container.querySelector<HTMLElement>(".plugin-canvas-overlay")!;
      const page = container.querySelector<HTMLElement>(".page")!;
      const before = getAssistantHistoryPort().read("initial")!;
      await act(async () => {
        textarea.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
        input("あ", true);
      });
      const reacted = vi.fn();
      window.addEventListener(type, reacted, true);
      page.addEventListener(type, reacted);
      try {
        for (const button of [0, 1, 2]) {
          const event = type.startsWith("touch") ? new TouchEvent(type, { bubbles: true, cancelable: true })
            : new MouseEvent(type, { bubbles: true, cancelable: true, button, buttons: 1, clientX: 500, clientY: 500 });
          await act(async () => { expect(page.dispatchEvent(event)).toBe(false); });
          expect(event.defaultPrevented).toBe(true);
          expect(reacted).not.toHaveBeenCalled();
          expect(document.activeElement).toBe(textarea);
          expect(widget.hidden).toBe(false);
          expect(widget.dataset.composing).toBe("true");
          expect(textarea.value).toBe("あ");
          expect(getAssistantHistoryPort().read("initial")).toBe(before);
          expect(container.querySelector('[data-context-target-kind="page"]')).toBeNull();
        }
        await act(async () => textarea.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "あ" })));
        if (type === "pointermove" || type === "pointerup" || type === "pointerdown") {
          await canvasPointer(page, type, { button: 2 });
        } else await act(async () => page.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 2 })));
        expect(reacted).toHaveBeenCalled();
        if (type === "contextmenu") expect(container.querySelector('[data-context-target-kind="page"]')).not.toBeNull();
      } finally {
        window.removeEventListener(type, reacted, true);
        page.removeEventListener(type, reacted);
      }
      expect(submit).not.toHaveBeenCalled();
      expect(select).not.toHaveBeenCalled();
    });

    it.each([
      { selector: ".ruler-top canvas", clientX: 500, clientY: 110 },
      { selector: ".ruler-left canvas", clientX: 110, clientY: 500 },
      { selector: ".ruler-corner", clientX: 110, clientY: 110 },
      // Rulers are pointer-transparent in the browser: the underlying canvas can be the target.
      { selector: ".canvas-region", clientX: 500, clientY: 110 },
      { selector: ".canvas-region", clientX: 110, clientY: 500 }
    ])("keeps the prompt focused under ruler $selector at ($clientX, $clientY)", async ({ selector, ...options }) => {
      await act(async () => window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "view.toggleRulers" } })));
      const textarea = container.querySelector<HTMLTextAreaElement>(".plugin-canvas-overlay textarea")!;
      const target = container.querySelector(selector)!;
      expect(target).not.toBeNull();
      expect(document.activeElement).toBe(textarea);
      await canvasPointer(target, "pointerdown", options);
      await canvasPointer(target, "pointerup", options);
      expect(document.activeElement).toBe(textarea);
    });

    it("moves focus from the prompt into a canvas text editor after a canvas press", async () => {
      await act(async () => window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "tool.text" } })));
      const textarea = container.querySelector<HTMLTextAreaElement>(".plugin-canvas-overlay textarea")!;
      await act(async () => textarea.focus());
      expect(document.activeElement).toBe(textarea);
      await canvasPointer(container.querySelector(".page")!, "pointerdown");
      await canvasPointer(container.querySelector(".page")!, "pointerup");
      const editor = container.querySelector<HTMLTextAreaElement>(".text-object-editor")!;
      expect(editor).not.toBeNull();
      expect(document.activeElement).toBe(editor);
    });

    it.each([
      { method: "shortcut", draft: "" }, { method: "menu", draft: "" },
      { method: "shortcut", draft: "Next draft" }, { method: "menu", draft: "Next draft" }
    ])("routes $method Undo to the document after a page press (draft: '$draft')", async ({ method, draft }) => {
      const port = getAssistantHistoryPort();
      const before = port.read("initial")!;
      submit.mockImplementationOnce(async () => {
        // The assistant's write: based on the document as its call starts (it read nothing), as the tool route takes it.
        port.push("initial", before, applyPatch(before, { op: "addObject", pageId: before.pages[0]!.id,
          object: { id: "assistant_caption", type: "text", x: 50, y: 50, width: 100, height: 20,
            rotation: 0, style: {}, text: "Assistant result", spans: [] } }), "Assistant result",
          guardWithWriteBase(port.writeBase!("initial")));
      });
      await typeAtFocus("Draw");
      await send();
      const after = port.read("initial")!;
      expect(after.pages[0]!.objects.some(object => object.id === "assistant_caption")).toBe(true);
      const textarea = container.querySelector<HTMLTextAreaElement>(".plugin-canvas-overlay textarea")!;
      expect(document.activeElement).toBe(textarea);
      expect(textarea.value).toBe("");
      // An empty composer still owns text undo until the user deliberately leaves it.
      await undoAtFocus(platform);
      expect(port.read("initial")).toBe(after);
      await typeAtFocus(draft);
      const widget = container.querySelector<HTMLElement>(".plugin-canvas-overlay")!;
      const canvas = container.querySelector<HTMLElement>(".canvas-region")!;
      await canvasPointer(container.querySelector(".page")!, "pointerdown");
      expect(document.activeElement).toBe(canvas);
      await canvasPointer(canvas, "pointerup");
      expect(widget.hidden).toBe(false);
      expect(widget.dataset.expanded).toBe("true");
      expect(document.activeElement).toBe(canvas);
      if (method === "shortcut") await undoAtFocus(platform);
      else await act(async () => window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "edit.undo" } })));
      expect(port.read("initial")!.pages).toEqual(before.pages);
      expect(textarea.value).toBe(draft);
      expect(document.activeElement).toBe(canvas);
    });

    it("does not restore an activated action's focus after a canvas press", async () => {
      const api = captured.runtime!.host.createCommandContext(pluginId).overlays!;
      await act(async () => api.setContent({ overlayId, sections: [
        { kind: "actions", id: "actions", buttons: [{ id: "action", label: "New conversation", commandId: selectId }] }
      ] }));
      let finish!: () => void;
      select.mockImplementationOnce(async context => {
        await new Promise<void>(resolve => { finish = resolve; });
        await context.overlays!.setContent({ overlayId, sections: [] });
      });
      const button = container.querySelector<HTMLButtonElement>(".plugin-canvas-overlay-primary-actions button")!;
      await act(async () => { button.focus(); button.click(); });
      const canvas = container.querySelector<HTMLElement>(".canvas-region")!;
      try {
        await canvasPointer(canvas, "pointerdown");
        expect(document.activeElement).toBe(canvas);
      } finally { await act(async () => finish()); }
      await canvasPointer(canvas, "pointerup");
      expect(button.isConnected).toBe(false);
      expect(document.activeElement).toBe(canvas);
    });
  });

  it("stacks the canvas overlay above the build stamp but below floating panels", () => {
    const css = readFileSync("apps/desktop/src/App.css", "utf8");
    expect(css).toMatch(/--cd-z-canvas-overlay:\s*1100/);
    expect(css).toMatch(/\.plugin-canvas-overlay-layer\s*\{[\s\S]*?z-index:\s*var\(--cd-z-canvas-overlay\)/);
    expect(css).toMatch(/\.status-row\s*\{[\s\S]*?z-index:\s*1000/);
    expect(css).toMatch(/--cd-z-floating-panel:\s*1200/);
  });

  async function openPanel(plugin: string, panelId: string, commandId: string, handler: typeof submit): Promise<void> {
    await act(async () => {
      captured.runtime!.registerPlugin({ id: plugin, name: plugin, version: "0.1.0", apiVersion: "^0.1.10",
        entry: "test.js", permissions: ["ui.panel"], contributes: {
          commands: [{ id: commandId, title: "Send" }], panels: [{ id: panelId, title: "Assistant" }]
        }
      }, { commandHandlers: { [commandId]: handler } });
      captured.runtime!.panels.showReport(plugin, panelId, PluginPanelReportSchema.parse({ title: "Assistant", sections: [
        { kind: "prompt", id: "message", commandId }
      ] }));
    });
  }

  it("refuses panel A forwarding an action naming plugin B's panel", async () => {
    await openPanel("org.panelA", "panel.a.chat", "plugin.a.submit", select);
    await act(async () => captured.runtime!.panels.detachPanel("org.panelA", "panel.a.chat"));
    await openPanel("org.panelB", "panel.b.chat", "plugin.b.submit", submit);
    await act(async () => captured.runtime!.panels.detachPanel("org.panelB", "panel.b.chat"));
    await act(async () => {
      // The native bridge has authenticated A's label; B's claimed panel id is untrusted.
      (panelActions.handler as (...args: unknown[]) => void)("forged", {
        panelId: "panel.b.chat", sectionId: "message", control: "prompt", text: "Run B"
      }, `plugin-panel-${pluginPanelWindowId("org.panelA", "panel.a.chat")}`);
    });
    expect(submit).not.toHaveBeenCalled();
    expect(select).not.toHaveBeenCalled();
  });

  it("uses the authenticated owner when two detached plugins share a panel id", async () => {
    const panelId = "panel.shared.chat";
    await openPanel("org.panelA", panelId, "plugin.a.submit", select);
    await act(async () => captured.runtime!.panels.detachPanel("org.panelA", panelId));
    await openPanel("org.panelB", panelId, "plugin.b.submit", submit);
    await act(async () => captured.runtime!.panels.detachPanel("org.panelB", panelId));
    await act(async () => panelActions.handler!("from-a", {
      panelId, sectionId: "message", control: "prompt", text: "Run A"
    }, `plugin-panel-${pluginPanelWindowId("org.panelA", panelId)}`));
    expect(select).toHaveBeenCalledOnce();
    expect(submit).not.toHaveBeenCalled();
    await act(async () => {
      // Web CustomEvents cannot claim to come from a detached window.
      expect(await requestPluginPanelAction({ panelId, sectionId: "message", control: "prompt", text: "Forged" }))
        .toMatchObject({ ok: false });
    });
    expect(select).toHaveBeenCalledOnce();
    expect(submit).not.toHaveBeenCalled();
  });

  it("binds CustomEvents to the inline panel MainWindow rendered", async () => {
    await openPanel("org.panelA", "panel.a.chat", "plugin.a.submit", select);
    await act(async () => captured.runtime!.panels.detachPanel("org.panelA", "panel.a.chat"));
    await openPanel("org.panelB", "panel.b.chat", "plugin.b.submit", submit);
    await act(async () => {
      expect(await requestPluginPanelAction({ panelId: "panel.a.chat", sectionId: "message", control: "prompt", text: "Forged" }))
        .toMatchObject({ ok: false });
    });
    expect(select).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    await act(async () => {
      expect(await requestPluginPanelAction({ panelId: "panel.b.chat", sectionId: "message", control: "prompt", text: "Run B" }))
        .toEqual({ ok: true });
    });
    expect(submit).toHaveBeenCalledOnce();
  });

  it.each([false, true])("refuses a synchronously disabled report before React updates (detached=%s)", async detached => {
    const panelId = "panel.live.chat";
    const commandId = "plugin.live.submit";
    await openPanel("org.live", panelId, commandId, submit);
    if (detached) await act(async () => captured.runtime!.panels.detachPanel("org.live", panelId));
    let result: Awaited<ReturnType<typeof requestPluginPanelAction>> | undefined;
    await act(async () => {
      captured.runtime!.panels.showReport("org.live", panelId, PluginPanelReportSchema.parse({ title: "Busy", sections: [
        { kind: "prompt", id: "message", commandId, disabled: true }
      ] }));
      const request = { panelId, sectionId: "message", control: "prompt" as const, text: "Too late" };
      if (detached) {
        (panelActions.handler as (...args: unknown[]) => void)("late", request,
          `plugin-panel-${pluginPanelWindowId("org.live", panelId)}`);
      } else result = await requestPluginPanelAction(request);
    });
    expect(submit).not.toHaveBeenCalled();
    if (!detached) expect(result).toMatchObject({ ok: false, reason: expect.stringContaining("disabled") });
  });

  it("resolves the live declaration and refuses a foreign command without clearing the draft", async () => {
    const foreign = vi.fn();
    await act(async () => captured.runtime!.registerPlugin({ id: "org.chemdraft.foreignOverlay", name: "Foreign",
      version: "0.1.0", apiVersion: "^0.1.10", entry: "test.js", permissions: [],
      contributes: { commands: [{ id: foreignId, title: "Foreign" }] }
    }, { commandHandlers: { [foreignId]: foreign } }));
    const declarations = captured.runtime!.listCanvasOverlays();
    // Only the host's live declaration changes; the widget still holds its rendered copy.
    vi.spyOn(captured.runtime!, "listCanvasOverlays").mockReturnValue(declarations.map(entry => ({
      ...entry, overlay: { ...entry.overlay, commandId: foreignId }
    })));
    await act(async () => input("Keep this")); await send(); expect(foreign).not.toHaveBeenCalled(); expect(submit).not.toHaveBeenCalled();
    expect(container.querySelector(".plugin-canvas-overlay [role=alert]")?.textContent).toContain("not owned");
    expect(container.querySelector<HTMLTextAreaElement>(".plugin-canvas-overlay textarea")!.value).toBe("Keep this");
  });

  it("shows runtime status, hides through canvas pointer events, and restores drawing focus on Esc", async () => {
    submit.mockImplementation(async context => {
      await context.overlays!.setStatus({ overlayId, text: "Working…" });
      await context.overlays!.setTranscript({ overlayId, entries: [
        { role: "user", text: context.input?.text ?? "" }, { role: "assistant", text: "Drawing your request." }
      ] });
    });
    await act(async () => input("Draw")); await send();
    expect(container.querySelector(".plugin-canvas-overlay [role=status]")?.textContent).toBe("Working…");
    expect(container.querySelector('.plugin-canvas-overlay [data-role="assistant"]')?.textContent).toContain("Drawing your request.");
    const contributions = vi.fn();
    const unsubscribe = captured.runtime!.onDidChange(contributions);
    await act(async () => captured.runtime!.host.createCommandContext(pluginId).overlays!.setTranscript({ overlayId,
      entries: [{ role: "error", text: "Try a shorter request." }] }));
    expect(container.querySelector('.plugin-canvas-overlay [data-role="error"]')?.textContent).toContain("Try a shorter request.");
    expect(contributions).not.toHaveBeenCalled(); unsubscribe();
    const widget = container.querySelector<HTMLElement>(".plugin-canvas-overlay")!;
    const canvas = container.querySelector<HTMLElement>(".canvas-region")!;
    await canvasPointer(canvas, "pointerdown"); expect(widget.hidden).toBe(true);
    await canvasPointer(canvas, "pointerup"); expect(widget.hidden).toBe(false);
    await act(async () => widget.querySelector("textarea")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(widget.dataset.expanded).toBe("false"); expect(document.activeElement).toBe(canvas);
  });

  it("clears swallowed native popup releases and the tracked pointer IDs", async () => {
    const widget = container.querySelector<HTMLElement>(".plugin-canvas-overlay")!;
    const canvas = container.querySelector<HTMLElement>(".canvas-region")!;
    await canvasPointer(canvas, "pointerdown", { button: 2, pointerId: 7 });
    expect(widget.hidden).toBe(true);
    // AppKit consumes the right-button release while tracking a popup.
    await act(async () => window.dispatchEvent(new Event(NATIVE_CANVAS_MENU_CLOSED_EVENT)));
    expect(widget.hidden).toBe(false);
    await canvasPointer(canvas, "pointerdown", { pointerId: 8 });
    expect(widget.hidden).toBe(true);
    await canvasPointer(canvas, "pointerup", { pointerId: 8 });
    expect(widget.hidden).toBe(false); // No stale right pointer remains in the set.
  });

  it("acknowledges a long request immediately so the next draft remains editable", async () => {
    let finish!: () => void; submit.mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
    try {
      await act(async () => input("Long request")); await send();
      const textarea = container.querySelector<HTMLTextAreaElement>(".plugin-canvas-overlay textarea")!;
      expect(submit).toHaveBeenCalledOnce(); expect(textarea.value).toBe(""); expect(textarea.disabled).toBe(false);
      await act(async () => input("Next request")); expect(textarea.value).toBe("Next request");
    } finally { await act(async () => finish?.()); }
  });

  it.each(["Finish setup", "New conversation", "Stop"])("keeps real typing out of canvas shortcuts after %s and releases focus on Esc", async label => {
    const api = captured.runtime!.host.createCommandContext(pluginId).overlays!;
    await act(async () => api.setContent({ overlayId, sections: [
      { kind: "actions", id: "actions", buttons: [{ id: "action", label, commandId: selectId }] }
    ] }));
    let finish!: () => void;
    select.mockImplementationOnce(async context => {
      await new Promise<void>(resolve => { finish = resolve; });
      await context.overlays!.setContent({ overlayId, sections: [{ kind: "text", body: "Ready" }] });
      container.querySelector<HTMLElement>(".canvas-region")!.focus();
    });
    const button = container.querySelector<HTMLButtonElement>(".plugin-canvas-overlay-primary-actions button")!;
    await act(async () => { button.focus(); button.click(); });
    expect(select).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(button);
    await act(async () => finish());
    expect(button.isConnected).toBe(false);
    const textarea = container.querySelector<HTMLTextAreaElement>(".plugin-canvas-overlay textarea")!;
    expect(document.activeElement).toBe(textarea);
    const activeTool = container.querySelector("[data-active-tool]")?.getAttribute("data-active-tool");
    expect(activeTool).toBeTruthy();
    const invoke = vi.spyOn(captured.runtime!.host.commands, "invoke");
    const keys = vi.fn();
    document.addEventListener("keydown", keys, true);
    try { await typeAtFocus("draw aspirin"); }
    finally { document.removeEventListener("keydown", keys, true); }
    expect(keys).toHaveBeenCalledTimes("draw aspirin".length);
    expect(textarea.value).toBe("draw aspirin");
    expect(container.querySelector("[data-active-tool]")?.getAttribute("data-active-tool")).toBe(activeTool);
    expect(invoke.mock.calls.filter(([id]) => id.startsWith("tool."))).toEqual([]);
    expect(submit).not.toHaveBeenCalled();
    await act(async () => textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(document.activeElement).toBe(container.querySelector(".canvas-region"));
    // Positive control: the same DOM path now reaches the live drawing-tool shortcuts.
    await typeAtFocus("t");
    expect(container.querySelector("[data-active-tool]")?.getAttribute("data-active-tool")).toBe("tool.text");
    expect(invoke.mock.calls.some(([id]) => id === "tool.text")).toBe(true);
  });

  it.each(["", "New draft", " "])("restores a declined request only into an empty composer (current: %s)", async nextDraft => {
    const api = captured.runtime!.host.createCommandContext(pluginId).overlays!;
    let decline!: () => void;
    submit.mockImplementationOnce(async context => {
      await new Promise<void>(resolve => { decline = resolve; });
      await context.overlays!.setContent({ overlayId, sections: [], prompt: { restoreDraft: context.input!.text! } });
    });
    await act(async () => input("draw aspirin")); await send();
    const textarea = container.querySelector<HTMLTextAreaElement>(".plugin-canvas-overlay textarea")!;
    expect(textarea.value).toBe("");
    await act(async () => input(nextDraft));
    await act(async () => decline());
    expect(textarea.value).toBe(nextDraft || "draw aspirin");
    expect(submit).toHaveBeenCalledOnce();
    // A restore is consumed even if skipped. Clearing later or unrelated updates never replay it.
    await act(async () => input(""));
    await act(async () => api.setStatus({ overlayId, text: "Ready" }));
    expect(textarea.value).toBe("");
    await act(async () => api.setContent({ overlayId, sections: [], prompt: { restoreDraft: "draw aspirin" } }));
    expect(textarea.value).toBe("draw aspirin");
    expect(submit).toHaveBeenCalledOnce();
    await send();
    expect(submit).toHaveBeenCalledTimes(2);
    expect(textarea.value).toBe(""); // A later Send cannot replay the consumed restore.
  });

  it("restores an immediately refused request without sending it again", async () => {
    submit.mockImplementationOnce(async context => {
      await context.overlays!.setContent({ overlayId, sections: [], prompt: { restoreDraft: context.input!.text! } });
    });
    await act(async () => input("draw aspirin")); await send();
    expect(container.querySelector<HTMLTextAreaElement>(".plugin-canvas-overlay textarea")!.value).toBe("draw aspirin");
    expect(submit).toHaveBeenCalledOnce();
  });

  it("allows Stop during a running Send and returns focus when Stop completes", async () => {
    const api = captured.runtime!.host.createCommandContext(pluginId).overlays!;
    let finish!: () => void;
    submit.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    await act(async () => input("Long request")); await send();
    await act(async () => api.setContent({ overlayId, sections: [
      { kind: "actions", id: "actions", buttons: [{ id: "stop", label: "Stop", commandId: selectId }] }
    ] }));
    select.mockImplementationOnce(async context => {
      finish();
      await context.overlays!.setContent({ overlayId, sections: [] });
      container.querySelector<HTMLElement>(".canvas-region")!.focus();
    });
    const stop = container.querySelector<HTMLButtonElement>(".plugin-canvas-overlay-primary-actions button")!;
    await act(async () => { stop.focus(); stop.click(); });
    expect(select).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(container.querySelector(".plugin-canvas-overlay textarea"));
  });

  it("clears busy refusals on draft edits and document changes without discarding the next draft", async () => {
    let finish!: () => void;
    submit.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    try {
      await act(async () => input("Long request")); await send();
      await act(async () => input("Next request")); await send();
      expect(container.querySelector(".plugin-canvas-overlay [role=alert]")).not.toBeNull();
      await act(async () => input("Changed draft"));
      expect(container.querySelector(".plugin-canvas-overlay [role=alert]")).toBeNull();
      await send();
      expect(container.querySelector(".plugin-canvas-overlay [role=alert]")).not.toBeNull();
      await act(async () => { window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "document.new" } })); });
      expect(container.querySelector(".plugin-canvas-overlay [role=alert]")).toBeNull();
      expect(container.querySelector<HTMLTextAreaElement>(".plugin-canvas-overlay textarea")!.value).toBe("Changed draft");
    } finally { await act(async () => finish?.()); }
  });

  it.each(["Enter", "Send"])("refuses a second %s while the first request runs and keeps its draft without queueing", async method => {
    let finish!: () => void;
    submit.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    try {
      await act(async () => input("Long request")); await send();
      const textarea = container.querySelector<HTMLTextAreaElement>(".plugin-canvas-overlay textarea")!;
      expect(textarea.value).toBe(""); expect(textarea.disabled).toBe(false);
      await act(async () => input("Next request"));
      if (method === "Enter") await send();
      else await act(async () => container.querySelector<HTMLButtonElement>(".plugin-canvas-overlay .plugin-report-action-primary")!.click());
      expect(submit).toHaveBeenCalledOnce();
      expect(container.querySelector(".plugin-canvas-overlay [role=alert]")?.textContent)
        .toBe("Wait for the current request to finish, or press Stop.");
      expect(textarea.value).toBe("Next request"); expect(textarea.disabled).toBe(false);
      await act(async () => finish());
      expect(submit).toHaveBeenCalledOnce();
      expect(container.querySelector(".plugin-canvas-overlay [role=alert]")).toBeNull();
      expect(textarea.value).toBe("Next request"); expect(textarea.disabled).toBe(false);
      await send();
      expect(submit).toHaveBeenCalledTimes(2);
      expect(submit.mock.calls[1]![0].input?.text).toBe("Next request");
      expect(textarea.value).toBe(""); expect(textarea.disabled).toBe(false);
    } finally { await act(async () => finish?.()); }
  });

  it("keeps the overlay hidden until both wheel and native pinch gestures finish", async () => {
    vi.useFakeTimers();
    try {
      const canvas = container.querySelector<HTMLElement>(".canvas-region")!;
      const widget = container.querySelector<HTMLElement>(".plugin-canvas-overlay")!;
      await act(async () => canvas.dispatchEvent(new Event("gesturestart", { bubbles: true, cancelable: true })));
      await act(async () => canvas.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: 10 })));
      expect(widget.hidden).toBe(true);
      await act(async () => vi.advanceTimersByTime(150));
      expect(widget.hidden).toBe(true);
      await act(async () => canvas.dispatchEvent(new Event("gestureend", { bubbles: true, cancelable: true })));
      expect(widget.hidden).toBe(false);
    } finally { vi.useRealTimers(); }
  });
});
