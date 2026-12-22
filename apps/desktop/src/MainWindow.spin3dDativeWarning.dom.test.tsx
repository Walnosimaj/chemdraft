// @vitest-environment jsdom
import { invoke } from "@tauri-apps/api/core";
import type { ChemDraftDocument, MoleculeObject } from "@chemdraft/chem-core";
import type { Generate3DConformerResult } from "@chemdraft/chemistry-adapter";
import { ensureRdkit, rdkitConformerGenerator, resetRdkitForTesting, setRdkitModuleLoader } from "@chemdraft/rdkit-adapter";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createAtomLabelDraftRollback, recordAtomLabelDraftRollback } from "./atomLabelDraft";
import { atomLabelEditWriteStart, finishedAtomLabelDraft, type AtomLabelEditState } from "./documentWindow/atomLabelEditSession";
import {
  applyNativeAtomLabelDraft, applyNativeBondDisplayStyleTarget, createPhase4Document, insertNativeSingleBondMolecule,
  nativeSingleBondToolAtPoint, normalizeCommittedDocument, selectDocumentObject
} from "./documentWorkflow";
import { MainWindow } from "./MainWindow";
import { installDomRdkitLoader } from "./testSupport/rdkitIdentity";
import { DOM_COMMAND_EVENT } from "./window-manager";

vi.mock("./conformerClient", async original => {
  const actual = await original<typeof import("./conformerClient")>();
  const client = {
    generate: (molfile: string, originalAtomCount: number, _options: unknown, _engine: unknown,
      handlers: { onEmbedded: (result: Generate3DConformerResult) => void; onError: (message: string) => void }) => {
      void rdkitConformerGenerator.generate3DConformer({ molfile, originalAtomCount }, { seed: 42, optimize: "none" })
        .then(handlers.onEmbedded, (error: Error) => handlers.onError(error.message));
      return () => undefined;
    },
    prefetch: () => undefined,
    warmup: () => undefined,
    refineWorkspaceSeed: async () => ({ status: "skipped" as const })
  };
  return { ...actual, getConformerWorkerClient: () => client };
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

function moleculeOf(document: ChemDraftDocument): MoleculeObject {
  return document.pages.flatMap(page => page.objects).find((object): object is MoleculeObject => object.type === "molecule")!;
}

function firstDoubleBond(): ChemDraftDocument {
  return normalizeCommittedDocument(insertNativeSingleBondMolecule(createPhase4Document("Dative warning"), { x: 300, y: 300 },
    { bondOrder: "double" }));
}

function growFrom(document: ChemDraftDocument, atomId: string): { document: ChemDraftDocument; atomId: string } {
  const selected = selectDocumentObject(document, moleculeOf(document).id);
  const atom = moleculeOf(selected).atoms.find(candidate => candidate.id === atomId)!;
  const { document: grown, refusal } = nativeSingleBondToolAtPoint(selected, { x: atom.x, y: atom.y });
  expect(refusal).toBeUndefined();
  const known = new Set(moleculeOf(document).atoms.map(candidate => candidate.id));
  const added = moleculeOf(grown).atoms.filter(candidate => !known.has(candidate.id));
  expect(added).toHaveLength(1);
  return { document: normalizeCommittedDocument(grown), atomId: added[0]!.id };
}

function dash(document: ChemDraftDocument, fromAtomId: string, toAtomId: string): ChemDraftDocument {
  const molecule = moleculeOf(document);
  const bond = molecule.bonds.find(candidate => candidate.fromAtomId === fromAtomId && candidate.toAtomId === toAtomId)!;
  const dashed = normalizeCommittedDocument(applyNativeBondDisplayStyleTarget(document, {
    objectId: molecule.id, kind: "bond", bondId: bond.id, fromAtomId, toAtomId, distanceToPointer: 0
  }, "dashed"));
  expect(moleculeOf(dashed).bonds.find(candidate => candidate.id === bond.id)!.display?.bondStyle).toBe("dashed");
  return dashed;
}

function typeLabel(document: ChemDraftDocument, atomId: string, text: string): ChemDraftDocument {
  const before = moleculeOf(document);
  const atom = before.atoms.find(candidate => candidate.id === atomId)!;
  const state: AtomLabelEditState = {
    objectId: before.id, atomId, draftBeforeAtom: atom, draftBeforeMolecule: before,
    draftRollback: createAtomLabelDraftRollback(before),
    beforeAtom: atom, beforeMolecule: before, continuesHotkey: false, cancellation: {}, saveRevision: 0,
    initialElement: atom.element, initialLiteral: atom.labelLiteral === true, initialFormalCharge: atom.formalCharge,
    documentIdentity: 0, historyNavigation: 0, draft: "", selectionBefore: { objectIds: [], nativeParts: [] }
  };
  const present = [...text].reduce((current, _character, index) => {
    state.draft = text.slice(0, index + 1);
    const next = applyNativeAtomLabelDraft(current, { objectId: state.objectId, kind: "atom", atomId, distanceToPointer: 0 },
      state.draft, atomLabelEditWriteStart(current, state));
    recordAtomLabelDraftRollback(state, moleculeOf(current), moleculeOf(next));
    return next;
  }, document);
  const result = finishedAtomLabelDraft(present, state) as ReturnType<typeof finishedAtomLabelDraft> & { refusal?: string };
  expect(result.refusal).toBeUndefined();
  return normalizeCommittedDocument(result.document);
}

/** CH3-CH=CH-CH2-NH3, with the last natural bond-tool growth dashed into the typed NH3. */
function dativeDrawing(): { document: ChemDraftDocument; partnerId: string; labelId: string } {
  const methyl = growFrom(firstDoubleBond(), "atom_001");
  const otherMethyl = growFrom(methyl.document, "atom_002");
  const hook = growFrom(otherMethyl.document, methyl.atomId);
  const dashed = dash(hook.document, methyl.atomId, hook.atomId);
  const typed = typeLabel(dashed, hook.atomId, "NH3");
  const bond = moleculeOf(typed).bonds.find(candidate => candidate.display?.bondStyle === "dashed")!;
  expect([bond.fromAtomId, bond.toAtomId]).toEqual([methyl.atomId, hook.atomId]);
  return { document: selectDocumentObject(typed, moleculeOf(typed).id), partnerId: methyl.atomId, labelId: hook.atomId };
}

describe("Spin 3D flatten status explains an omitted dashed bond", () => {
  let container: HTMLDivElement;
  let root: Root;
  let actEnvironment: { had: boolean; value?: boolean };

  beforeEach(() => {
    actEnvironment = { had: "IS_REACT_ACT_ENVIRONMENT" in globalThis, value: (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT };
    (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    vi.mocked(invoke).mockReset();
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

  const status = () => container.querySelector("[data-status-message]")?.textContent ?? "";
  const overlay = () => container.querySelector<SVGSVGElement>("[data-spin3d-overlay]");
  const command = (commandId: string) => act(async () =>
    window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } })));

  async function openAndFlatten(document: ChemDraftDocument) {
    await act(async () => root.render(createElement(MainWindow, {
      initialDocument: document, initialActiveToolCommandId: "tool.select", initialPaletteMode: "hidden",
      initialRulersVisible: false, initialCrosshairsVisible: false, nativePalette: true
    })));
    const { width, height } = document.pages[0];
    const rect = { x: 0, y: 0, left: 0, top: 0, width, height, right: width, bottom: height, toJSON: () => ({}) } as DOMRect;
    container.querySelector<HTMLElement>(".page")!.getBoundingClientRect = () => rect;
    await command("structure.spin3d");
    await vi.waitFor(() => expect(overlay()).toBeTruthy(), { timeout: 10_000 });
    const svg = overlay()!;
    svg.getBoundingClientRect = () => rect;
    await act(async () => {
      const event = new MouseEvent("pointerdown", {
        bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: 20, clientY: 20
      });
      Object.defineProperties(event, { pointerId: { value: 1 }, isPrimary: { value: true }, pointerType: { value: "mouse" } });
      svg.dispatchEvent(event);
    });
    await vi.waitFor(() => expect(overlay()).toBeNull(), { timeout: 10_000 });
    expect(status()).toContain("Flattened");
  }

  it("shows the full stored-copy warning for a supported typed NH3 on the molecule's only dashed bond", async () => {
    const { document, partnerId, labelId } = dativeDrawing();
    const molecule = moleculeOf(document);
    const partnerName = `C${molecule.atoms.findIndex(atom => atom.id === partnerId) + 1}`;
    expect(molecule.atoms.find(atom => atom.id === labelId)!.element).toBe("NH3");
    await openAndFlatten(document);

    const message = `V2000 has no coordination bond type: the dashed bond between "NH3" and ${partnerName} is left out of the stored copy, ` +
      "which lists them as separate fragments so both keep their hydrogens. The drawing keeps the bond.";
    expect(status()).toBe(`Flattened perspective with 1 warning(s): stored-structure-lossy — ${message}`);
  });

  it("does not append an omitted-bond note when only an atom label contains its wording", async () => {
    const plain = insertNativeSingleBondMolecule(createPhase4Document("Warning label collision"), { x: 300, y: 300 });
    const typed = typeLabel(plain, moleculeOf(plain).atoms[0]!.id, "dashed bond left out of the stored copy");
    const document = selectDocumentObject(typed, moleculeOf(typed).id);
    expect(moleculeOf(document).bonds.some(bond => bond.display?.bondStyle === "dashed")).toBe(false);

    await openAndFlatten(document);
    expect(status()).toBe("Flattened perspective with 1 warning(s): stored-structure-lossy");
  });

  it("leaves a plain molecule's successful flatten status unchanged", async () => {
    const document = insertNativeSingleBondMolecule(createPhase4Document("Plain flatten status"), { x: 300, y: 300 });
    await openAndFlatten(document);
    expect(status()).toBe("Flattened to a 2D perspective");
  });
});
