// @vitest-environment jsdom
// R4 in a mounted window: the Mac mini's drawing (__fixtures__/r4-typed-ch3-et-cis-alkene.chemdraft: a C=C
// with typed CH3 and Et on the left carbon and a typed CH3 on the right, Copy As SMILES C/C=C(\C)CC), opened
// with the app's File > Open reader, opens in Spin 3D and in Interactive 3D and flattens to the same molecule,
// whatever conformer seed the engine starts from.
//
// The conformer worker is replaced by one that runs the real RDKit ETKDG engine as the worker does (best of
// SPIN3D_EMBED_CANDIDATES from the seed, then the default Quality MMFF94s refinement, delivered while the
// overlay is up) on the exact molfile the window sends, with the seed under test in place of the window's 42.
// The Interactive 3D engine is the test transport, which embeds where the window seeds it, so the session's
// stereo gate (RDKit-confirmed) judges Spin 3D's conformer; the last block runs the real committed engine
// module instead. At 5d193436 the window sent every typed label as "*" and this drawing was refused for 8 of
// these 20 seeds (42 among them); spin3dOpenStereoLabels.test.ts covers the same seeds and every way of
// drawing it without a window.
//
// The Linux file (__fixtures__/r4-pasted-et-right-cis-alkene.chemdraft: the same molecule pasted as SMILES,
// then Et and CH3 typed on the RIGHT alkene carbon, its first bond running from the left methyl inward) runs
// through the same checks. In this window at 5d193436 it was refused for 11 of the 20 seeds (42, 1–5, 10–14),
// in Spin 3D and, with the same words, in Interactive 3D.
import { readFileSync } from "node:fs";
import { invoke } from "@tauri-apps/api/core";
import { admitParsedDocument, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import type { Generate3DConformerResult } from "@chemdraft/chemistry-adapter";
import { Engine3DProtocolVersion, type Engine3DCreateSessionRequest, type Engine3DRequest } from "@chemdraft/engine3d-api";
import { ensureRdkit, resetRdkitForTesting, setRdkitModuleLoader } from "@chemdraft/rdkit-adapter";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createAtomLabelDraftRollback, recordAtomLabelDraftRollback } from "./atomLabelDraft";
import { atomLabelEditWriteStart, finishedAtomLabelDraft, type AtomLabelEditState } from "./documentWindow/atomLabelEditSession";
import {
  analysisFacingStructure, applyNativeAtomLabelDraft, createPhase4Document, insertNativeSingleBondMolecule, nativeSingleBondToolAtPoint,
  normalizeCommittedDocument, openNativeDocument, selectDocumentObject
} from "./documentWorkflow";
import { createEngine3dModuleTransport } from "./engine3dWasm/engine3dModuleHost";
import { createEngine3dNodeWorkerFactory } from "./engine3dWasm/engine3dNodeWorker";
import { setEngine3dTransportForTesting } from "./engine3dSidecar";
import { createEngine3dTestTransport, type Engine3dTestReply } from "./engine3dTestTransport";
import { interactive3dPhaseLabel } from "./interactive3dStatus";
import { MainWindow } from "./MainWindow";
import { installDomRdkitLoader } from "./testSupport/rdkitIdentity";
import { DOM_COMMAND_EVENT } from "./window-manager";

/** The conformer worker: real RDKit ETKDG at the seed under test; the refinement waits for `refine()`. */
const worker = vi.hoisted(() => ({
  seed: 42,
  requested: [] as { molfile: string; seed: unknown }[],
  refine: undefined as undefined | (() => void)
}));
vi.mock("./conformerClient", async original => {
  const actual = await original<typeof import("./conformerClient")>();
  const { generate3DConformerProgressive } = await import("@chemdraft/rdkit-adapter");
  const { SPIN3D_EMBED_CANDIDATES } = await import("./chemistry3d/settings");
  const client = {
    generate: (molfile: string, originalAtomCount: number, options: { seed?: number; maxMinimiseIterations?: number },
      _engine: unknown, handlers: {
        onEmbedded: (result: Generate3DConformerResult) => void;
        onRefined: (result: Generate3DConformerResult) => void;
        onError: (message: string) => void;
      }) => {
      worker.requested.push({ molfile, seed: options?.seed });
      void generate3DConformerProgressive({ molfile, originalAtomCount },
        { optimize: "auto", seed: worker.seed, embedCandidates: SPIN3D_EMBED_CANDIDATES })
        .then(({ embedded, refineFromEmbedded }) => {
          worker.refine = refineFromEmbedded
            ? () => handlers.onRefined(refineFromEmbedded(options?.maxMinimiseIterations, { forceField: "mmff94s" }))
            : undefined;
          handlers.onEmbedded(embedded);
        }, (error: Error) => handlers.onError(error.message));
      return () => undefined;
    },
    prefetch: () => undefined,
    warmup: () => undefined,
    refineWorkspaceSeed: async () => ({ status: "skipped" as const })
  };
  return { ...actual, getConformerWorkerClient: () => client };
});
vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
// jsdom rewrites import.meta.url to HTTP, so the adapter's Node loader cannot find its vendored files: the same
// glue and wasm bytes, read by filesystem path, as MainWindow.interactive3dFlatten.dom.test.tsx reads them.
vi.mock("@chemdraft/avogadro3d-adapter/node", async () => {
  const { readFileSync } = await import("node:fs");
  const { createRequire } = await import("node:module");
  const { resolve } = await import("node:path");
  const adapter = await import("@chemdraft/avogadro3d-adapter");
  type Factory = Parameters<typeof adapter.createAvogadro3dSession>[0];
  let cached: Factory | undefined;
  const nodeAvogadro3dModuleFactory = (): Factory => {
    if (cached) return cached;
    const vendor = resolve("packages/avogadro3d-adapter/vendor");
    const glue = resolve(vendor, "avogadro3d.js");
    const wasm = resolve(vendor, "avogadro3d.wasm");
    const wasmBinary = new Uint8Array(readFileSync(wasm));
    const factory = new Function("require", "__dirname", `${readFileSync(glue, "utf8")}\n;return initAvogadro3dModule;`)(
      createRequire(glue), vendor
    ) as (options?: Record<string, unknown>) => ReturnType<Factory>;
    cached = ((options = {}) => factory({ ...options, locateFile: () => wasm, wasmBinary })) as Factory;
    return cached;
  };
  return {
    nodeAvogadro3dModuleFactory,
    createNodeAvogadro3dSession: (switches: Parameters<typeof adapter.createAvogadro3dSession>[1] = {}) =>
      adapter.createAvogadro3dSession(nodeAvogadro3dModuleFactory(), switches)
  };
});
vi.mock("@scena/react-ruler", () => ({ default: () => null }));
vi.mock("@tauri-apps/api/core", async original => {
  const actual = await original<typeof import("@tauri-apps/api/core")>();
  return { ...actual, invoke: vi.fn(actual.invoke) };
});
// Keep Interactive 3D as the desktop build does; jsdom alone looks like the browser build.
vi.mock("./sessionUnavailableCommands", async original => ({
  ...await original<typeof import("./sessionUnavailableCommands")>(),
  useSessionUnavailableCommandIds: () => new Set<string>()
}));

type ActGlobal = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
class TestResizeObserver { observe() {} unobserve() {} disconnect() {} }

// Repository-relative, as the other window tests read their files (jsdom's import.meta.url is not a file URL).
const FIXTURE = "apps/desktop/src/__fixtures__/r4-typed-ch3-et-cis-alkene.chemdraft";
/** The Linux R4 file: C/C=C(\C)CC pasted, Et and CH3 typed on the right alkene carbon, CH3 on the left; b0 runs inward. */
const LINUX_FIXTURE = "apps/desktop/src/__fixtures__/r4-pasted-et-right-cis-alkene.chemdraft";
const R4_FILES = [["the Mac mini's R4 file", FIXTURE], ["the Linux R4 file", LINUX_FIXTURE]] as const;
const R4_SMILES = String.raw`C/C=C(\C)CC`;
/** Twenty conformer seeds: the window's own (42) and 1–19. */
const SEEDS = [42, ...Array.from({ length: 19 }, (_, index) => index + 1)];

beforeAll(async () => {
  installDomRdkitLoader();
  installDomRdkitLoader(setRdkitModuleLoader);
  await ensureRdkit();
});
afterAll(() => resetRdkitForTesting());

/** File > Open: the app's reader, installed as MainWindow's history install does, the molecule selected. */
function openFixture(file: string = FIXTURE): ChemDraftDocument {
  const opened = openNativeDocument(readFileSync(file, "utf8"));
  expect(opened.conflict).toBeUndefined();
  expect(opened.warnings).toEqual([]);
  const document = normalizeCommittedDocument(admitParsedDocument(opened.document!), { preserveElectronMarks: true });
  return selectDocumentObject(document, moleculeOf(document).id);
}

function moleculeOf(document: ChemDraftDocument): MoleculeObject {
  return document.pages.flatMap(page => page.objects).find((object): object is MoleculeObject => object.type === "molecule")!;
}

/** The bond tool's click on `atomId`: grows one single bond; returns the new atom. */
function growFrom(document: ChemDraftDocument, atomId: string): { document: ChemDraftDocument; atomId: string } {
  const selected = selectDocumentObject(document, moleculeOf(document).id);
  const atom = moleculeOf(selected).atoms.find(a => a.id === atomId)!;
  const known = new Set(moleculeOf(document).atoms.map(a => a.id));
  const { document: grown, refusal } = nativeSingleBondToolAtPoint(selected, { x: atom.x, y: atom.y });
  expect(refusal).toBeUndefined();
  const added = moleculeOf(grown).atoms.filter(a => !known.has(a.id));
  expect(added).toHaveLength(1);
  return { document: normalizeCommittedDocument(grown), atomId: added[0]!.id };
}

/** The Text tool on an atom: each key as the label editor writes it, closed as Enter does. */
function typeLabel(document: ChemDraftDocument, atomId: string, text: string): ChemDraftDocument {
  const before = moleculeOf(document);
  const atom = before.atoms.find(a => a.id === atomId)!;
  const state: AtomLabelEditState = {
    objectId: before.id, atomId: atom.id, draftBeforeAtom: atom, draftBeforeMolecule: before,
    draftRollback: createAtomLabelDraftRollback(before),
    beforeAtom: atom, beforeMolecule: before, continuesHotkey: false, cancellation: {}, saveRevision: 0,
    initialElement: atom.element, initialLiteral: atom.labelLiteral === true, initialFormalCharge: atom.formalCharge,
    documentIdentity: 0, historyNavigation: 0, draft: "", selectionBefore: { objectIds: [], nativeParts: [] }
  };
  const present = [...text].reduce((current, _character, index) => {
    state.draft = text.slice(0, index + 1);
    const next = applyNativeAtomLabelDraft(current, { objectId: state.objectId, kind: "atom", atomId: state.atomId, distanceToPointer: 0 },
      state.draft, atomLabelEditWriteStart(current, state));
    recordAtomLabelDraftRollback(state, moleculeOf(current), moleculeOf(next));
    return next;
  }, document);
  const result = finishedAtomLabelDraft(present, state) as ReturnType<typeof finishedAtomLabelDraft> & { refusal?: string };
  expect(result.refusal).toBeUndefined();
  return normalizeCommittedDocument(result.document);
}

/** The bond tool's C=C, a CH3 grown on the right carbon and Et and OMe on the left one, typed with the Text tool. */
function etOmeAlkene(): ChemDraftDocument {
  let document = normalizeCommittedDocument(insertNativeSingleBondMolecule(createPhase4Document("Et and OMe"), { x: 300, y: 300 },
    { bondOrder: "double" }));
  const ends: string[] = [];
  for (const from of ["atom_002", "atom_001", "atom_001"]) {
    const grown = growFrom(document, from);
    document = grown.document;
    ends.push(grown.atomId);
  }
  document = typeLabel(document, ends[0]!, "CH3");
  document = typeLabel(document, ends[1]!, "Et");
  document = typeLabel(document, ends[2]!, "OMe");
  return selectDocumentObject(document, moleculeOf(document).id);
}

async function canonical(structure: string): Promise<string> {
  const mol = (await ensureRdkit()).get_mol(structure);
  if (!mol) throw new Error(`RDKit could not read ${structure.slice(0, 40)}`);
  try { return mol.get_smiles!(); } finally { mol.delete(); }
}

describe("the R4 file in a mounted window", () => {
  let container: HTMLDivElement;
  let root: Root;
  let actEnvironment: { had: boolean; value?: boolean };
  beforeEach(() => {
    worker.requested.length = 0;
    worker.refine = undefined;
    actEnvironment = { had: "IS_REACT_ACT_ENVIRONMENT" in globalThis, value: (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT };
    (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    vi.stubGlobal("CSS", { escape: (value: string) => value });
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
    setEngine3dTransportForTesting();
    vi.mocked(invoke).mockReset();
    vi.unstubAllGlobals();
    if (actEnvironment.had) (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = actEnvironment.value;
    else delete (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT;
  });

  const page = () => container.querySelector<HTMLElement>(".page")!;
  const status = () => container.querySelector("[data-status-message]")?.textContent ?? "";
  const overlay = () => container.querySelector<SVGSVGElement>("[data-spin3d-overlay]");
  const snapshot = () => window.__CHEMDRAFT_AGENT__!.snapshot().document;
  const command = (commandId: string) => act(async () =>
    window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } })));
  const rectFor = (document: ChemDraftDocument): DOMRect => {
    const { width, height } = document.pages[0]!;
    return { x: 0, y: 0, left: 0, top: 0, width, height, right: width, bottom: height, toJSON: () => ({}) };
  };

  async function mount(document: ChemDraftDocument) {
    await act(async () => root.render(createElement(MainWindow, {
      initialDocument: document, initialActiveToolCommandId: "tool.select", initialPaletteMode: "hidden",
      initialRulersVisible: false, initialCrosshairsVisible: false, nativePalette: true
    })));
    page().getBoundingClientRect = () => rectFor(document);
  }

  /** The desktop shell with an engine that embeds where the window seeds it; every request recorded. */
  function interactiveEngine(ids: readonly string[]) {
    const requests: Engine3DRequest[] = [];
    let revision = 0;
    vi.mocked(invoke).mockImplementation(async name => name === "engine3d_status" ? { available: true, source: "bundled" } : undefined);
    setEngine3dTransportForTesting(createEngine3dTestTransport((request?: Engine3DRequest): Engine3dTestReply => {
      const output = { stdoutLines: [] as string[] };
      if (!request) return output;
      requests.push(request);
      const envelope = { protocolVersion: Engine3DProtocolVersion, sessionId: "session", requestId: request.requestId };
      output.stdoutLines.push(JSON.stringify({ ...envelope, type: "response", ok: true, result: { sessionId: "session" } }));
      if (request.type === "createSession") {
        expect(Object.keys(request.input.coords3dByAtomId!).sort()).toEqual([...ids].sort());
        output.stdoutLines.push(JSON.stringify({
          ...envelope, type: "event", eventType: "coordinatesChanged", reason: "embed", coordinateRevision: ++revision,
          coords3dByAtomId: request.input.coords3dByAtomId
        }));
      }
      return output;
    }));
    return requests;
  }

  /** A press and release outside the molecule: the click that commits the flatten. */
  async function flatten(document: ChemDraftDocument) {
    const svg = overlay()!;
    svg.getBoundingClientRect = () => rectFor(document);
    await act(async () => {
      for (const type of ["pointerdown", "pointerup"]) {
        svg.dispatchEvent(Object.defineProperties(new MouseEvent(type, {
          bubbles: true, cancelable: true, button: 0, buttons: type === "pointerdown" ? 1 : 0, clientX: 20, clientY: 20
        }), { pointerId: { value: 1 }, isPrimary: { value: true }, pointerType: { value: "mouse" } }));
      }
    });
    await vi.waitFor(() => expect(overlay()).toBeNull());
    expect(status()).toContain("Flattened");
    expect(status()).not.toMatch(/refus|couldn't|can't|cannot/i);
  }

  async function expectFlattenedR4(before: MoleculeObject) {
    await expectFlattenedTo(before, R4_SMILES);
  }

  async function expectFlattenedTo(before: MoleculeObject, smiles: string) {
    const after = moleculeOf(snapshot());
    const expected = await canonical(smiles);
    expect(await canonical(analysisFacingStructure(before).structure)).toBe(expected);
    expect(await canonical(analysisFacingStructure(after).structure)).toBe(expected);
    expect(after.atoms.map(atom => [atom.id, atom.element])).toEqual(before.atoms.map(atom => [atom.id, atom.element]));
    expect(after.bonds.map(bond => [bond.id, bond.order])).toEqual(before.bonds.map(bond => [bond.id, bond.order]));
  }

  it.each(R4_FILES.flatMap(([name, file]) => SEEDS.map(seed => [name, seed, file] as const)))(
    "Spin 3D opens on %s (conformer seed %i), keeps the refinement, and flattens to C/C=C(\\C)CC", async (_name, seed, file) => {
    worker.seed = seed;
    const document = openFixture(file);
    const before = moleculeOf(document);
    await mount(document);
    await command("structure.spin3d");
    await vi.waitFor(() => expect(overlay()).toBeTruthy(), { timeout: 10_000 });
    expect(status()).toContain("Spin 3D: drag the molecule to rotate");
    expect(status()).not.toMatch(/couldn't|refus/i);
    expect(worker.requested).toHaveLength(1);
    // The window's own seed went out; the worker stands in with the seed under test.
    expect(worker.requested[0]!.seed).toBe(42);
    // The refined conformer replaces the embed under the open overlay without a stereo complaint.
    expect(worker.refine).toBeDefined();
    await act(async () => worker.refine!());
    expect(status()).not.toMatch(/kept the previous geometry/);
    await flatten(document);
    await expectFlattenedR4(before);
  }, 30_000);

  it.each(R4_FILES.flatMap(([name, file]) => SEEDS.map(seed => [name, seed, file] as const)))(
    "Interactive 3D opens on %s (conformer seed %i) and flattens to C/C=C(\\C)CC", async (_name, seed, file) => {
    worker.seed = seed;
    const document = openFixture(file);
    const before = moleculeOf(document);
    const requests = interactiveEngine(before.atoms.map(atom => atom.id));
    await mount(document);
    await command("structure.openInteractive3d");
    await vi.waitFor(() => expect(status()).toContain(interactive3dPhaseLabel("ready")), { timeout: 10_000 });
    expect(status()).not.toMatch(/couldn't|refus|failed/i);
    expect(overlay()).toBeTruthy();
    const create = requests.find((request): request is Engine3DCreateSessionRequest => request.type === "createSession")!;
    expect(create.input.atomIdByMolfileIndex).toEqual(before.atoms.map(atom => atom.id));
    // The session gets Spin 3D's molfile, character for character.
    expect(worker.requested).toHaveLength(1);
    expect(create.input.molfile).toBe(worker.requested[0]!.molfile);
    await flatten(document);
    await expectFlattenedR4(before);
  }, 30_000);

  // -------------------------------------------------------------------------------------------
  // The real Interactive 3D engine (the committed WebAssembly module, in a Node worker)
  // -------------------------------------------------------------------------------------------

  /** Interactive 3D on the committed engine module: it reads the molfile the window sends and relaxes the seed itself. */
  function realEngine() {
    vi.mocked(invoke).mockImplementation(async name =>
      name === "engine3d_status" ? { available: true, source: "bundled", logEnabled: false } : undefined);
    setEngine3dTransportForTesting(createEngine3dModuleTransport({ workerFactory: createEngine3dNodeWorkerFactory(), log: () => {} }));
  }

  /** Opens Interactive 3D, waits for the engine's session, and flattens; returns the opening status. */
  async function openOnRealEngineAndFlatten(document: ChemDraftDocument) {
    realEngine();
    await mount(document);
    await command("structure.openInteractive3d");
    await vi.waitFor(() => expect(status()).toContain(`${interactive3dPhaseLabel("ready")} · `), { timeout: 20_000 });
    const opened = status();
    expect(opened).not.toMatch(/couldn't|refus|failed|kept the last valid geometry/i);
    expect(worker.requested).toHaveLength(1);
    await flatten(document);
    return opened;
  }

  // The app's seed and the seven others the 5d193436 molfile refused.
  it.each([42, 4, 5, 9, 10, 14, 15, 19])("the real engine opens the R4 file in Interactive 3D (conformer seed %i) and flattens to C/C=C(\\C)CC", async seed => {
    worker.seed = seed;
    const document = openFixture();
    await openOnRealEngineAndFlatten(document);
    await expectFlattenedR4(moleculeOf(document));
  }, 40_000);

  // The Linux file's eleven seeds the 5d193436 molfile refused, the app's 42 among them.
  it.each([42, 1, 2, 3, 4, 5, 10, 11, 12, 13, 14])("the real engine opens the Linux R4 file in Interactive 3D (conformer seed %i) and flattens to C/C=C(\\C)CC", async seed => {
    worker.seed = seed;
    const document = openFixture(LINUX_FIXTURE);
    await openOnRealEngineAndFlatten(document);
    await expectFlattenedR4(moleculeOf(document));
  }, 40_000);

  it("the real engine reads the molfile with Et and OMe labelled apart: it opens, and the drawn E/Z survives the flatten", async () => {
    const document = etOmeAlkene();
    const before = moleculeOf(document);
    const drawn = await canonical(analysisFacingStructure(before).structure);
    // A specified double bond: Et and OMe on one carbon, the CH3 on the other.
    expect([await canonical(String.raw`C/C=C(\CC)OC`), await canonical(String.raw`C/C=C(/CC)OC`)]).toContain(drawn);
    for (const seed of [42, 4, 5, 9]) {
      worker.seed = seed;
      worker.requested.length = 0;
      await openOnRealEngineAndFlatten(document);
      await expectFlattenedTo(before, drawn);
      await act(async () => root.unmount());
      root = createRoot(container);
    }
    // The session's molfile names the two groups apart and the engine still read it: two numbered dummies.
    expect(worker.requested[0]!.molfile).toMatch(/^M {2}ISO {2}2/m);
  }, 120_000);
});
