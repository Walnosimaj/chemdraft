// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  applyPatches,
  createEmptyDocument,
  type ChemDraftDocument,
  type DocumentObject,
  type ElectronMarkObject,
  type MoleculeAtom,
  type MoleculeBond,
  type MoleculeObject
} from "@chemdraft/chem-core";
import { nativeSingleBondGraphMetadata, nativeSingleBondGraphSmiles } from "@chemdraft/document-workflow-core";
import type { PluginCommandContext } from "@chemdraft/plugin-api";
import { MainWindow } from "./MainWindow";
import { normalizeCommittedDocument } from "./documentWorkflow";
import { getAssistantHistoryPort } from "./assistant/historyPort";
import { forceDocumentHistoryCommandId } from "./editHistoryRouting";
import { DOM_COMMAND_EVENT } from "./window-manager";
import { MemoryStorage } from "./testSupport/memoryStorage";
import type { DesktopPluginRuntime } from "./plugins/createPluginRuntime";

vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("./plugins/rdkitAppLoader", () => ({ loadRdkitWithAppLoader: (load: () => Promise<unknown>) => load() }));
vi.mock("@scena/react-ruler", () => ({ default: () => <canvas /> }));
const captured = vi.hoisted(() => ({ runtime: undefined as DesktopPluginRuntime | undefined }));
vi.mock("./plugins/createPluginRuntime", async original => {
  const actual = await original<typeof import("./plugins/createPluginRuntime")>();
  return { ...actual, createPluginRuntime: (options: import("./plugins/createPluginRuntime").DesktopPluginRuntimeOptions) => {
    captured.runtime = actual.createPluginRuntime(options);
    return captured.runtime;
  } };
});
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
class TestResizeObserver { observe() {} unobserve() {} disconnect() {} }

const now = "2026-12-09T00:00:00.000Z";
const a0: MoleculeAtom = { id: "a0", element: "Na", x: 200, y: 200, formalCharge: 1, markCharge: 1 };
const e0: MoleculeAtom = { id: "e0", element: "C", x: 226, y: 200, formalCharge: 0 };
const e1: MoleculeAtom = { id: "e1", element: "C", x: 248, y: 200, formalCharge: 0 };
const ee: MoleculeBond = { id: "ee", fromAtomId: "e0", toAtomId: "e1", order: "single" };

function molecule(id: string, atoms: readonly MoleculeAtom[], bonds: readonly MoleculeBond[]): MoleculeObject {
  const xs = atoms.map(atom => atom.x), ys = atoms.map(atom => atom.y);
  return {
    id, type: "molecule", x: Math.min(...xs), y: Math.min(...ys),
    width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys),
    rotation: 0, style: {}, structureFormat: "smiles", structure: nativeSingleBondGraphSmiles(atoms, bonds),
    chemistry: nativeSingleBondGraphMetadata(atoms, bonds), atoms: [...atoms], bonds: [...bonds], superatoms: [], rGroups: []
  };
}

function mark(id: string, center: { x: number; y: number }, fields: Partial<ElectronMarkObject> = {}): ElectronMarkObject {
  return {
    id, type: "electron-mark", markKind: "charge", charge: 1, atomAssociation: "explicit",
    anchor: { kind: "point", point: center }, x: center.x - 6, y: center.y - 6,
    width: 12, height: 12, rotation: 0, style: {}, ...fields
  };
}

const na = molecule("na", [a0], []);
const eth = molecule("eth", [e0, e1], [ee]);
const plus = mark("plus", { x: 214, y: 190 }, { anchor: { kind: "atom", objectId: "na", atomId: "a0" } });
const lpE = mark("lpE", { x: 256, y: 192 }, {
  markKind: "lone-pair", charge: undefined, anchor: { kind: "atom", objectId: "eth", atomId: "e1" }
});
const free = mark("free", { x: 500, y: 500 });
const t1: DocumentObject = {
  id: "t1", type: "text", text: "Unrelated", spans: [],
  x: 600, y: 500, width: 60, height: 20, rotation: 0, style: {}
};

function drawing(): ChemDraftDocument {
  const empty = createEmptyDocument({ now });
  const pageId = empty.pages[0]!.id;
  return normalizeCommittedDocument(applyPatches(empty, [
    ...[na, eth, plus, lpE, free, t1].map(object => ({ op: "addObject", pageId, object }) as const),
    { op: "setSelection", pageId, objectIds: ["na"] }
  ], { now }));
}

function objectOf<T extends DocumentObject>(document: ChemDraftDocument, id: string): T | undefined {
  return document.pages[0]!.objects.find(object => object.id === id) as T | undefined;
}

function snapshot(document: ChemDraftDocument) {
  const ethane = objectOf<MoleculeObject>(document, "eth")!;
  return {
    naPresent: objectOf(document, "na") !== undefined,
    plusPresent: objectOf(document, "plus") !== undefined,
    lpEPresent: objectOf(document, "lpE") !== undefined,
    freePresent: objectOf(document, "free") !== undefined,
    ethAtoms: ethane.atoms.map(atom => ({
      id: atom.id, formalCharge: atom.formalCharge, markCharge: atom.markCharge
    })),
    ethFormula: nativeSingleBondGraphMetadata(ethane.atoms, ethane.bonds).formula,
    ethSmiles: nativeSingleBondGraphSmiles(ethane.atoms, ethane.bonds)
  };
}

const expectedNeutralEthane = molecule("expected-neutral-ethane", [e0, e1], [ee]);
const neutralSnapshot = {
  naPresent: false, plusPresent: false, lpEPresent: true, freePresent: true,
  ethAtoms: [{ id: "e0", formalCharge: 0, markCharge: undefined }, { id: "e1", formalCharge: 0, markCharge: undefined }],
  ethFormula: nativeSingleBondGraphMetadata(expectedNeutralEthane.atoms, expectedNeutralEthane.bonds).formula,
  ethSmiles: nativeSingleBondGraphSmiles(expectedNeutralEthane.atoms, expectedNeutralEthane.bonds)
};

interface CommandOutcome {
  before: ChemDraftDocument;
  after: ChemDraftDocument;
  undone: ChemDraftDocument;
  error: unknown;
  receipt: unknown;
  twiceUndone: ChemDraftDocument;
}

describe.each(["macos", "windows"] as const)("mounted plugin electron-mark delete (%s)", platform => {
  let root: Root;
  let container: HTMLDivElement;
  let outcome: CommandOutcome;

  beforeAll(async () => {
    vi.stubGlobal("localStorage", new MemoryStorage());
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => root.render(<MainWindow initialDocument={drawing()} initialPaletteMode="hidden"
      initialRulersVisible={false} nativePalette={false} shortcutPlatform={platform} />));
    const port = getAssistantHistoryPort();
    const before = port.read("initial")!;
    expect(before.selection.objectIds).toEqual(["na"]);
    const id = "org.chemdraft.electronMarkDeleteTest";
    const command = "plugin.electronMarkDeleteTest.run";
    act(() => captured.runtime!.registerPlugin({
      id, name: "Electron mark delete test", version: "0.1.0", apiVersion: "^0.1.29", entry: "test.js",
      permissions: ["document.write"], contributes: { commands: [{ id: command, title: "Delete selected sodium" }] }
    }, { commandHandlers: { [command]: (context: PluginCommandContext) => context.documents.applyPatch!({
      reason: "Delete selected sodium", patch: { op: "removeObject", objectId: "na" }
    }) } }));
    let receipt: unknown, error: unknown;
    await act(async () => {
      try { receipt = await captured.runtime!.host.invokeCommand(command); }
      catch (caught) { error = caught; }
    });
    const after = port.read("initial")!;
    await act(async () => {
      window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, {
        detail: { commandId: forceDocumentHistoryCommandId("edit.undo") }
      }));
    });
    const undone = port.read("initial")!;
    await act(async () => {
      window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, {
        detail: { commandId: forceDocumentHistoryCommandId("edit.undo") }
      }));
    });
    outcome = { before, after, undone, twiceUndone: port.read("initial")!, error, receipt };
  }, 30_000);

  afterAll(async () => {
    await act(async () => root.unmount());
    container.remove();
    captured.runtime = undefined;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it(`delete-leaves-charge-mark | plugin command write (${platform}) | MK-09 defect, pinned`, () => {
    expect(outcome.error).toBeInstanceOf(Error);
    expect((outcome.error as Error).message).toBe('Plugin write refused: molecule "eth" was changed at atom "e0" (formal charge, mark charge), but was not selected when the command started.');
    expect(outcome.receipt).toBeUndefined();
    expect(outcome.after).toEqual(outcome.before);
    expect(outcome.undone).toEqual(outcome.before);
    expect(outcome.twiceUndone).toEqual(outcome.before);
  });

  it.fails(`delete-leaves-charge-mark | plugin command write (${platform}) | flip MK-09`, () => {
    expect(outcome.error).toBeUndefined();
    expect(outcome.receipt).toMatchObject({ applied: true });
    expect(snapshot(outcome.after)).toEqual(neutralSnapshot);
    expect(snapshot(outcome.undone)).toEqual(snapshot(outcome.before));
    expect(outcome.twiceUndone).toEqual(outcome.before);
  });
});
