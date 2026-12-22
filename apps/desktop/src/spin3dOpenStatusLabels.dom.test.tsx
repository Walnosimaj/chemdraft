// @vitest-environment jsdom
// What Spin 3D says when it opens on a molecule with typed labels, and what it sends the conformer engine.
//
// Before this fix the conformer molfile spelled every non-element label as the dummy "*", so opening Spin 3D on
// a typed "OH" or "CH3" said 'Atom label "OH" is not an element symbol; written as a dummy atom (*) ...', which is
// untrue: those labels are one real atom, and a flatten stores them as their element. The conformer molfile is
// now the storage spelling (`serializeSpin3dStoredMolfile`): one-element labels ("OH", "CH3") go as their
// element with their hydrogens, a one-atom group ("Me") as its carbon, and only labels that stand for a larger
// group ("Et", "Ph", a bonded "Ac") stay "*", and those Spin 3D opens on are named in the status.
//
// Every molecule is drawn as the app draws it: bonds through the bond tool's functions, labels through the Text
// tool's label path (`applyNativeAtomLabelDraft` per key, closed by `finishedAtomLabelDraft` as Enter does),
// each step committed through `normalizeCommittedDocument`. Spin 3D is then opened in a mounted MainWindow and
// flattened by a click outside the overlay. The conformer worker is replaced by one that records the prefetch
// and request molfiles and answers the request with a real RDKit ETKDG conformer, so the test also proves the
// speculative prefetch keys on exactly the request's text (the worker caches by molfile text).
//
// Chemistry is compared as RDKit canonical SMILES of the live atoms (`analysisFacingStructure`) before and after
// the flatten, against the expected structure, plus atom and bond counts.
import { invoke } from "@tauri-apps/api/core";
import { type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import type { Generate3DConformerResult } from "@chemdraft/chemistry-adapter";
import { Engine3DProtocolVersion, type Engine3DCreateSessionRequest, type Engine3DRequest } from "@chemdraft/engine3d-api";
import { ensureRdkit, rdkitConformerGenerator, resetRdkitForTesting, setRdkitModuleLoader } from "@chemdraft/rdkit-adapter";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createAtomLabelDraftRollback, recordAtomLabelDraftRollback } from "./atomLabelDraft";
import { atomLabelEditWriteStart, finishedAtomLabelDraft, type AtomLabelEditState } from "./documentWindow/atomLabelEditSession";
import {
  analysisFacingStructure, applyNativeAtomLabelDraft, applyNativeBondDisplayStyleTarget, createPhase4Document, insertNativeMolfileMolecule, insertNativeSingleBondMolecule,
  nativeSingleBondToolAtPoint, normalizeCommittedDocument, selectDocumentObject
} from "./documentWorkflow";
import { createEngine3dSessionInputFromMolecule, setEngine3dTransportForTesting } from "./engine3dSidecar";
import { createEngine3dTestTransport, type Engine3dTestReply } from "./engine3dTestTransport";
import { interactive3dPhaseLabel } from "./interactive3dStatus";
import { MainWindow, spin3dPrefetchMolfile } from "./MainWindow";
import { installDomRdkitLoader } from "./testSupport/rdkitIdentity";
import { DOM_COMMAND_EVENT } from "./window-manager";

/** The conformer worker: records every molfile it is handed, answers a request with RDKit ETKDG. */
const conformer = vi.hoisted(() => ({
  prefetched: [] as string[],
  requested: [] as { molfile: string; originalAtomCount: number }[]
}));
vi.mock("./conformerClient", async original => {
  const actual = await original<typeof import("./conformerClient")>();
  const client = {
    generate: (molfile: string, originalAtomCount: number, _options: unknown, _engine: unknown,
      handlers: { onEmbedded: (result: Generate3DConformerResult) => void; onError: (message: string) => void }) => {
      conformer.requested.push({ molfile, originalAtomCount });
      void rdkitConformerGenerator.generate3DConformer({ molfile, originalAtomCount }, { seed: 42, optimize: "none" })
        .then(handlers.onEmbedded, (error: Error) => handlers.onError(error.message));
      return () => undefined;
    },
    prefetch: (molfile: string) => { conformer.prefetched.push(molfile); },
    warmup: () => undefined,
    refineWorkspaceSeed: async () => ({ status: "skipped" as const })
  };
  return { ...actual, getConformerWorkerClient: () => client };
});
vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("@scena/react-ruler", () => ({ default: () => null }));
// The desktop shell, for Interactive 3D: the real `invoke` unless a test answers it (`interactiveEngine`).
vi.mock("@tauri-apps/api/core", async original => {
  const actual = await original<typeof import("@tauri-apps/api/core")>();
  return { ...actual, invoke: vi.fn(actual.invoke) };
});
// Keep Interactive 3D as the desktop build does; jsdom alone looks like the browser build, which leaves the
// command out (sessionUnavailableCommands.ts).
vi.mock("./sessionUnavailableCommands", async original => ({
  ...await original<typeof import("./sessionUnavailableCommands")>(),
  useSessionUnavailableCommandIds: () => new Set<string>()
}));

type ActGlobal = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
class TestResizeObserver { observe() {} unobserve() {} disconnect() {} }

const DUMMY_WORDING = /dummy atom|not an element symbol/;

beforeAll(async () => {
  installDomRdkitLoader();
  installDomRdkitLoader(setRdkitModuleLoader);
  await ensureRdkit();
});
afterAll(() => resetRdkitForTesting());

// ---------------------------------------------------------------------------------------------
// Drawing, as the app draws (the bond tool, then the Text tool's label path)
// ---------------------------------------------------------------------------------------------

function moleculeOf(document: ChemDraftDocument): MoleculeObject {
  return document.pages.flatMap(page => page.objects).find((object): object is MoleculeObject => object.type === "molecule")!;
}

function atomAt(document: ChemDraftDocument, atomId: string) {
  return moleculeOf(document).atoms.find(atom => atom.id === atomId)!;
}

/** The bond tool's click on an empty page: atom_001 and atom_002; `double` is the bond tool set to a double bond. */
function firstBond(order: "single" | "double" = "single"): ChemDraftDocument {
  return normalizeCommittedDocument(insertNativeSingleBondMolecule(createPhase4Document("Spin 3D open status"), { x: 300, y: 300 },
    order === "double" ? { bondOrder: "double" } : {}));
}

/** A bond-tool click on `atomId`: grows one single bond; returns the new atom's id. */
function growFrom(document: ChemDraftDocument, atomId: string): { document: ChemDraftDocument; atomId: string } {
  const selected = selectDocumentObject(document, moleculeOf(document).id);
  const atom = atomAt(selected, atomId);
  const { document: grown, refusal } = nativeSingleBondToolAtPoint(selected, { x: atom.x, y: atom.y });
  expect(refusal).toBeUndefined();
  const known = new Set(moleculeOf(document).atoms.map(a => a.id));
  const added = moleculeOf(grown).atoms.filter(a => !known.has(a.id));
  expect(added).toHaveLength(1);
  return { document: normalizeCommittedDocument(grown), atomId: added[0]!.id };
}

/** MainWindow's label editor (the Text tool on an atom): each key as `updateAtomLabelDraft` writes it, closed as Enter does. */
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
  const typed = normalizeCommittedDocument(result.document);
  expect(atomAt(typed, atomId)).toMatchObject({ element: text, formalCharge: 0, labelLiteral: true });
  return typed;
}

/** Ethane by the bond tool, a third atom grown from atom_002, and `label` typed on it. */
function ethaneWith(label: string): { document: ChemDraftDocument; labelled: string } {
  const grown = growFrom(firstBond(), "atom_002");
  return { document: selectDocumentObject(typeLabel(grown.document, grown.atomId, label), moleculeOf(grown.document).id), labelled: grown.atomId };
}

/** The bond between `a` and `b` set to the dashed (dative) style, as the bond style command sets it. */
function dash(document: ChemDraftDocument, a: string, b: string): ChemDraftDocument {
  const molecule = moleculeOf(document);
  const bond = molecule.bonds.find(candidate => [candidate.fromAtomId, candidate.toAtomId].sort().join() === [a, b].sort().join())!;
  const dashed = normalizeCommittedDocument(applyNativeBondDisplayStyleTarget(document, { objectId: molecule.id, kind: "bond", bondId: bond.id,
    fromAtomId: bond.fromAtomId, toAtomId: bond.toAtomId, distanceToPointer: 0 }, "dashed"));
  expect(moleculeOf(dashed).bonds.find(candidate => candidate.id === bond.id)!.display?.bondStyle).toBe("dashed");
  return dashed;
}

/**
 * H3N→CH2-CH3: the bond tool's first bond (atom_001 to atom_002) set dashed, so atom_001 is the donor, NH3 typed
 * on atom_001, then a carbon grown from atom_002.
 */
function ethaneDativeNh3(): { document: ChemDraftDocument; labelled: string } {
  const typed = typeLabel(dash(firstBond(), "atom_001", "atom_002"), "atom_001", "NH3");
  const grown = growFrom(typed, "atom_002");
  expect(moleculeOf(grown.document).bonds.find(bond => bond.display?.bondStyle === "dashed")!.fromAtomId).toBe("atom_001");
  return { document: selectDocumentObject(grown.document, moleculeOf(grown.document).id), labelled: "atom_001" };
}

/** CH3-B←NH3 from a structure file (C-B, N-B), the N-B bond set dashed (N the donor), then NH3 typed on the N: boron, no metal. */
function methylboraneDativeNh3(): { document: ChemDraftDocument; labelled: string } {
  const atom = (x: number, element: string) =>
    `${x.toFixed(4).padStart(10)}${(0).toFixed(4).padStart(10)}${(0).toFixed(4).padStart(10)} ${element.padEnd(3)} 0  0  0  0  0  0  0  0  0  0  0  0`;
  const molfile = ["", "  ChemDraft", "", "  3  2  0  0  0  0  0  0  0  0999 V2000",
    atom(0, "C"), atom(1.5, "B"), atom(3, "N"), "  1  2  1  0", "  3  2  1  0", "M  END"].join("\n");
  const fromFile = insertNativeMolfileMolecule(createPhase4Document("Dative NH3 on boron"), { x: 300, y: 300 }, molfile, "molfile-v2000");
  const [, boron, nitrogen] = moleculeOf(fromFile).atoms.map(a => a.id) as [string, string, string];
  const typed = typeLabel(dash(fromFile, boron, nitrogen), nitrogen, "NH3");
  expect(moleculeOf(typed).bonds.find(bond => bond.display?.bondStyle === "dashed")!.fromAtomId).toBe(nitrogen);
  return { document: selectDocumentObject(typed, moleculeOf(typed).id), labelled: nitrogen };
}

/** The bond tool's double bond; two atoms grown from atom_001 typed CH3 and Me, one from atom_002 typed Et. */
function alkeneWithCh3MeEt(): ChemDraftDocument {
  let document = firstBond("double");
  const ends: string[] = [];
  for (const from of ["atom_001", "atom_001", "atom_002"]) {
    const grown = growFrom(document, from);
    document = grown.document;
    ends.push(grown.atomId);
  }
  document = typeLabel(document, ends[0]!, "CH3");
  document = typeLabel(document, ends[1]!, "Me");
  document = typeLabel(document, ends[2]!, "Et");
  return selectDocumentObject(document, moleculeOf(document).id);
}

// ---------------------------------------------------------------------------------------------
// Chemistry, compared as canonical SMILES (RDKit)
// ---------------------------------------------------------------------------------------------

async function canonical(structure: string): Promise<string> {
  const mol = (await ensureRdkit()).get_mol(structure);
  if (!mol) throw new Error(`RDKit could not read ${structure.slice(0, 40)}`);
  try { return mol.get_smiles!(); } finally { mol.delete(); }
}

/** The live atoms as the app reads them (one-element labels spelled, groups written out). */
async function liveCanonical(molecule: MoleculeObject): Promise<string> {
  return canonical(analysisFacingStructure(molecule).structure);
}

function molfileSymbols(molfile: string): string[] {
  const lines = molfile.split("\n");
  const count = Number(lines[3]!.slice(0, 3));
  return lines.slice(4, 4 + count).map(line => line.slice(31, 34).trim());
}

/** What the conformer molfile must say for each drawn atom, in drawn order. */
function expectedSymbols(molecule: MoleculeObject, spelled: Record<string, string>): string[] {
  return molecule.atoms.map(atom => spelled[atom.element] ?? atom.element);
}

// ---------------------------------------------------------------------------------------------
// Unit: the prefetch writes the request's molfile, one atom per drawn atom
// ---------------------------------------------------------------------------------------------

describe("spin3dPrefetchMolfile spells one-element labels as the request does", () => {
  it("writes a typed OH as O, one molfile atom per drawn atom in drawn order", () => {
    const { document, labelled } = ethaneWith("OH");
    const molecule = moleculeOf(document);
    const molfile = spin3dPrefetchMolfile(molecule)!;
    expect(molfile).toBeDefined();
    expect(molfileSymbols(molfile)).toEqual(molecule.atoms.map(atom => atom.id === labelled ? "O" : "C"));
    expect(molfileSymbols(molfile)).toHaveLength(molecule.atoms.length);
    // Writing it twice gives the same text: the worker's cache key is stable.
    expect(spin3dPrefetchMolfile(molecule)).toBe(molfile);
  });

  it.each(["Ac", "Pr", "Ts"])("writes a bonded typed %s (acetyl, propyl, tosyl) as the dummy atom, never as the element", label => {
    // Opened on the canvas below, in both 3D views: the metal check reads the label as the group too.
    const { document, labelled } = ethaneWith(label);
    const molecule = moleculeOf(document);
    expect(molfileSymbols(spin3dPrefetchMolfile(molecule)!)).toEqual(molecule.atoms.map(atom => atom.id === labelled ? "*" : "C"));
  });

  it("writes an overfilled typed NH3 as the dummy atom, the same text the Interactive 3D session gets", () => {
    const { document, labelled } = ethaneWith("NH3");
    const molecule = moleculeOf(document);
    const molfile = spin3dPrefetchMolfile(molecule)!;
    expect(molfileSymbols(molfile)).toEqual(molecule.atoms.map(atom => atom.id === labelled ? "*" : "C"));
    expect(createEngine3dSessionInputFromMolecule(molecule).molfile).toBe(molfile);
  });
});

// ---------------------------------------------------------------------------------------------
// Spin 3D opened on the canvas
// ---------------------------------------------------------------------------------------------

describe("Spin 3D's opening status names only labels that stand for a larger group", () => {
  let container: HTMLDivElement;
  let root: Root;
  let actEnvironment: { had: boolean; value?: boolean };
  beforeEach(() => {
    conformer.prefetched.length = 0;
    conformer.requested.length = 0;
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

  /**
   * Mount with the molecule selected, wait for the speculative prefetch, open Spin 3D, and check the request
   * wrote exactly the prefetch's molfile (so the worker's molfile-keyed cache hits) with one atom per drawn atom.
   * Returns the opening status, then flattens and returns the flattened molecule.
   */
  async function openAndFlatten(document: ChemDraftDocument, expectFlatten = true) {
    const molecule = moleculeOf(document);
    await mount(document);
    await vi.waitFor(() => expect(conformer.prefetched).toHaveLength(1), { timeout: 3_000 });
    await command("structure.spin3d");
    await vi.waitFor(() => expect(overlay()).toBeTruthy(), { timeout: 10_000 });
    const opened = status();
    expect(opened).toContain("Spin 3D: drag the molecule to rotate");

    expect(conformer.requested).toHaveLength(1);
    const request = conformer.requested[0]!;
    expect(request.molfile).toBe(conformer.prefetched[0]);
    expect(request.molfile).toBe(spin3dPrefetchMolfile(molecule));
    // A spelled label is still one atom: the conformer maps back to the drawn atoms unchanged.
    expect(request.originalAtomCount).toBe(molecule.atoms.length);
    expect(molfileSymbols(request.molfile)).toHaveLength(molecule.atoms.length);

    const svg = overlay()!;
    svg.getBoundingClientRect = () => rectFor(document);
    await act(async () => {
      svg.dispatchEvent(Object.defineProperties(new MouseEvent("pointerdown", {
        bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: 20, clientY: 20
      }), { pointerId: { value: 1 }, isPrimary: { value: true }, pointerType: { value: "mouse" } }));
    });
    if (!expectFlatten) return { opened, request, flattened: moleculeOf(snapshot()) };
    expect(status()).toContain("Flattened");
    expect(status()).not.toMatch(/refus|couldn't|can't/i);
    expect(overlay()).toBeNull();
    return { opened, request, flattened: moleculeOf(snapshot()) };
  }

  async function expectSameChemistry(before: MoleculeObject, after: MoleculeObject, expectedSmiles: string) {
    const expected = await canonical(expectedSmiles);
    expect(await liveCanonical(before)).toBe(expected);
    expect(await liveCanonical(after)).toBe(expected);
    expect(after.atoms.map(atom => [atom.id, atom.element])).toEqual(before.atoms.map(atom => [atom.id, atom.element]));
    expect(after.bonds.map(bond => [bond.id, bond.order])).toEqual(before.bonds.map(bond => [bond.id, bond.order]));
  }

  it("(a) a typed OH on ethane: no dummy-atom wording; sent as O; flatten keeps CCO", async () => {
    const { document } = ethaneWith("OH");
    const before = moleculeOf(document);
    const { opened, request, flattened } = await openAndFlatten(document);
    expect(opened).not.toMatch(DUMMY_WORDING);
    expect(opened).not.toContain('"OH"');
    expect(molfileSymbols(request.molfile)).toEqual(expectedSymbols(before, { OH: "O" }));
    await expectSameChemistry(before, flattened, "CCO");
  });

  it("(b) typed CH3, Me and Et on an alkene: only Et is named; flatten keeps CCC=C(C)C", async () => {
    const document = alkeneWithCh3MeEt();
    const before = moleculeOf(document);
    const { opened, request, flattened } = await openAndFlatten(document);
    expect(opened).toContain('Atom label "Et" is not an element symbol; written as a dummy atom (*)');
    expect(opened.match(/Atom label "/g)).toHaveLength(1);
    expect(opened).not.toContain('"CH3"');
    expect(opened).not.toContain('"Me"');
    // CH3 and Me go as carbons the engine places; Et stays the dummy "*".
    expect(molfileSymbols(request.molfile)).toEqual(expectedSymbols(before, { CH3: "C", Me: "C", Et: "*" }));
    await expectSameChemistry(before, flattened, "CCC=C(C)C");
  });

  it("(c) a typed Ph is still named and sent as the dummy atom; flatten keeps CCc1ccccc1", async () => {
    const { document } = ethaneWith("Ph");
    const before = moleculeOf(document);
    const { opened, request, flattened } = await openAndFlatten(document);
    expect(opened).toContain('Atom label "Ph" is not an element symbol; written as a dummy atom (*)');
    expect(molfileSymbols(request.molfile)).toEqual(expectedSymbols(before, { Ph: "*" }));
    await expectSameChemistry(before, flattened, "CCc1ccccc1");
  });

  it("Interactive 3D's session molfile also spells a typed OH and CH3 as their element, with no dummy-atom warning", () => {
    // The same one-element spelling (`nativeSingleHeavyElementLabelValence`) on both 3D surfaces.
    for (const label of ["OH", "CH3"]) {
      const { document, labelled } = ethaneWith(label);
      const molecule = moleculeOf(document);
      const warnings: string[] = [];
      const input = createEngine3dSessionInputFromMolecule(molecule, { warnings });
      expect(warnings.join(" ")).not.toMatch(DUMMY_WORDING);
      const symbol = label === "OH" ? "O" : "C";
      expect(molfileSymbols(input.molfile)).toEqual(molecule.atoms.map(atom => atom.id === labelled ? symbol : "C"));
      expect(molfileSymbols(spin3dPrefetchMolfile(molecule)!)).toEqual(molfileSymbols(input.molfile));
    }
  });

  // -------------------------------------------------------------------------------------------
  // A bonded typed Ac, Pr or Ts is the group in both 3D views; real actinium is still refused
  // -------------------------------------------------------------------------------------------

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

  /**
   * Open Interactive 3D (Spin 3D's conformer first, then the engine session), check the session molfile is
   * Spin 3D's request text with one atom per drawn atom mapped back in drawn order, then flatten.
   */
  async function openInteractiveAndFlatten(document: ChemDraftDocument) {
    const molecule = moleculeOf(document);
    const requests = interactiveEngine(molecule.atoms.map(atom => atom.id));
    await mount(document);
    await command("structure.openInteractive3d");
    await vi.waitFor(() => expect(status()).toContain(interactive3dPhaseLabel("ready")), { timeout: 10_000 });
    const opened = status();
    const create = requests.find((request): request is Engine3DCreateSessionRequest => request.type === "createSession")!;
    expect(create.input.atomIdByMolfileIndex).toEqual(molecule.atoms.map(atom => atom.id));
    expect(molfileSymbols(create.input.molfile)).toHaveLength(molecule.atoms.length);
    // The same spelling as Spin 3D's conformer request.
    expect(conformer.requested).toHaveLength(1);
    expect(create.input.molfile).toBe(conformer.requested[0]!.molfile);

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
    expect(status()).not.toMatch(/refus|couldn't|can't/i);
    return { opened, create, flattened: moleculeOf(snapshot()) };
  }

  const groups = [
    { label: "Ac", meaning: "acetyl", smiles: "CCC(C)=O" },
    { label: "Pr", meaning: "n-propyl", smiles: "CCCCC" },
    { label: "Ts", meaning: "p-toluenesulfonyl (tosyl)", smiles: "CCS(=O)(=O)c1ccc(C)cc1" }
  ];
  const named = (label: string, meaning: string) =>
    `Atom label "${label}" stands for a group here (the live structure reads it as the ${meaning} group, not the element ${label})`;

  it.each(groups)("Spin 3D opens on a bonded typed $label: no refusal, sent as the dummy, named; flatten keeps $smiles", async ({ label, meaning, smiles }) => {
    const { document } = ethaneWith(label);
    const before = moleculeOf(document);
    const { opened, request, flattened } = await openAndFlatten(document);
    expect(opened).not.toMatch(/can't model/);
    expect(opened).toContain(named(label, meaning));
    expect(molfileSymbols(request.molfile)).toEqual(expectedSymbols(before, { [label]: "*" }));
    await expectSameChemistry(before, flattened, smiles);
  });

  it.each(groups)("Interactive 3D opens on a bonded typed $label: no refusal, sent as the dummy, named; flatten keeps $smiles", async ({ label, meaning, smiles }) => {
    const { document } = ethaneWith(label);
    const before = moleculeOf(document);
    const { opened, create, flattened } = await openInteractiveAndFlatten(document);
    expect(opened).not.toMatch(/can't model/);
    expect(opened).toContain(named(label, meaning));
    expect(molfileSymbols(create.input.molfile)).toEqual(expectedSymbols(before, { [label]: "*" }));
    await expectSameChemistry(before, flattened, smiles);
  });

  it("Interactive 3D sends typed CH3 and Me as carbons and names only Et; flatten keeps CCC=C(C)C", async () => {
    const document = alkeneWithCh3MeEt();
    const before = moleculeOf(document);
    const { opened, create, flattened } = await openInteractiveAndFlatten(document);
    expect(molfileSymbols(create.input.molfile)).toEqual(expectedSymbols(before, { CH3: "C", Me: "C", Et: "*" }));
    expect(opened).toContain('Atom label "Et" is not an element symbol; written as a dummy atom (*)');
    expect(opened.match(/Atom label "/g)).toHaveLength(1);
    expect(opened).not.toContain('"Me"');
    expect(opened).not.toContain('"CH3"');
    await expectSameChemistry(before, flattened, "CCC=C(C)C");
  });

  /** A V2000 block: C-C-`symbol` (bonded), or C-C plus a separate `symbol` atom. */
  function fileMolfile(symbol: string, bonded: boolean): string {
    const atom = (x: number, element: string) =>
      `${x.toFixed(4).padStart(10)}${(0).toFixed(4).padStart(10)}${(0).toFixed(4).padStart(10)} ${element.padEnd(3)} 0  0  0  0  0  0  0  0  0  0  0  0`;
    const bonds = bonded ? ["  1  2  1  0", "  2  3  1  0"] : ["  1  2  1  0"];
    return ["", "  ChemDraft", "", `  3${String(bonds.length).padStart(3)}  0  0  0  0  0  0  0  0999 V2000`,
      atom(0, "C"), atom(1.5, "C"), atom(bonded ? 3 : 4.5, symbol), ...bonds, "M  END"].join("\n");
  }

  const actiniumCases: [string, () => ChemDraftDocument][] = [
    ["an Ac bonded in a structure file", () => insertNativeMolfileMolecule(createPhase4Document("File Ac"), { x: 300, y: 300 }, fileMolfile("Ac", true), "molfile-v2000")],
    ["a lone typed Ac", () => {
      const fromFile = insertNativeMolfileMolecule(createPhase4Document("Lone Ac"), { x: 300, y: 300 }, fileMolfile("C", false), "molfile-v2000");
      const typed = typeLabel(fromFile, moleculeOf(fromFile).atoms[2]!.id, "Ac");
      return selectDocumentObject(typed, moleculeOf(typed).id);
    }]
  ];

  it.each(actiniumCases)("still refuses actinium (%s) in Spin 3D and Interactive 3D", async (_name, build) => {
    const document = build();
    const molecule = moleculeOf(document);
    expect(molecule.atoms[2]!.element).toBe("Ac");
    const requests = interactiveEngine(molecule.atoms.map(atom => atom.id));
    await mount(document);
    await command("structure.spin3d");
    await vi.waitFor(() => expect(status()).toContain("Spin 3D can't model Ac"));
    expect(overlay()).toBeNull();
    await command("structure.openInteractive3d");
    await vi.waitFor(() => expect(status()).toContain("Interactive 3D can't model Ac"));
    expect(overlay()).toBeNull();
    expect(conformer.requested).toHaveLength(0);
    expect(requests).toHaveLength(0);
  });

  // A typed NH3 on a dative bond fits on the canvas (a dative bond counts 0 there). The engine is sent the dummy
  // atom, named; the stereo reference and the stored copy leave the dashed bond out (`supportedDativeContact`), so
  // Spin 3D opens and flattens and the drawing keeps the bond as drawn. Refusals are said aloud and change nothing.
  const OPENED = "Spin 3D: drag the molecule to rotate · click outside to flatten · Esc to cancel";
  const DATIVE_WARNING = 'Atom label "NH3" puts 4 bonds on N (1 dative bond + 3 H), more than a neutral N can hold once the ' +
    "3D engine's molfile writes its dative bond as single; written as a dummy atom (*), so the 3D engine places it without its hydrogens.";
  const V2000_NOTE = "V2000 has no coordination bond type: 1 dative (dashed) bond written as plain single. Export V3000 to preserve it.";
  const FULL_OPENED = `${OPENED} — ${DATIVE_WARNING} ${V2000_NOTE}`;
  const drawnGraph = (molecule: MoleculeObject) => ({
    atoms: molecule.atoms.map(({ id, element, formalCharge, isotope, markRadicals, labelLiteral }) =>
      ({ id, element, formalCharge, isotope, markRadicals, labelLiteral })),
    bonds: molecule.bonds.map(bond => [bond.id, bond.order]),
    dashed: molecule.bonds.filter(bond => bond.display?.bondStyle === "dashed").map(bond => [bond.id, bond.fromAtomId, bond.toAtomId])
  });

  it.each([
    // RDKit's own dative SMILES: NH3 donating to the carbon or the boron, each keeping its hydrogens.
    ["a carbon", ethaneDativeNh3, ["*", "C", "C"], "CC<-N", "CC.N"],
    ["boron (no metal)", methylboraneDativeNh3, ["C", "B", "*"], "CB<-N", "CB.N"]
  ] as const)("Spin 3D on a typed NH3 with a dative bond to %s: opens on the dummy, named, and flattens with the bond as drawn", async (_partner, build, symbols, smiles, stored) => {
    const { document } = build();
    const before = moleculeOf(document);
    const { opened, request, flattened } = await openAndFlatten(document);
    expect(molfileSymbols(request.molfile)).toEqual(symbols);
    expect(opened).toBe(FULL_OPENED);
    // RDKit reads and embeds exactly what was sent: no reason for the worker to fall back.
    const embedded = await rdkitConformerGenerator.generate3DConformer({ molfile: request.molfile, originalAtomCount: before.atoms.length }, { seed: 42, optimize: "none" });
    expect(embedded.embed.status).toBe("ok");
    expect(embedded.engine.name).toBe("rdkit-wasm");
    expect(drawnGraph(flattened)).toEqual(drawnGraph(before));
    expect(await canonical(flattened.structure)).toBe(await canonical(stored));
    await expectSameChemistry(before, flattened, smiles);
  });

  /** CH3-CH=CH-CH2 and a last atom, all by the bond tool; the last bond dashed as drawn (into it), or `turned` by hand; NH3 typed on it. */
  function buteneNh3(turned: boolean): { document: ChemDraftDocument; hook: string; methyl: string } {
    let drawn = firstBond("double");
    const methyl = growFrom(drawn, "atom_001");
    const methyl2 = growFrom(methyl.document, "atom_002");
    const hook = growFrom(methyl2.document, methyl.atomId);
    drawn = dash(hook.document, methyl.atomId, hook.atomId);
    const dashedBond = moleculeOf(drawn).bonds.find(bond => bond.display?.bondStyle === "dashed")!;
    // The bond tool grows from the clicked atom, so the NH3 is the to-atom: the natural drawing, no hand rewrite.
    expect([dashedBond.fromAtomId, dashedBond.toAtomId]).toEqual([methyl.atomId, hook.atomId]);
    if (turned) {
      drawn = { ...drawn, pages: drawn.pages.map(page => ({ ...page, objects: page.objects.map(object => object.type !== "molecule" ? object :
        { ...object, bonds: object.bonds.map(bond => bond.id === dashedBond.id ? { ...bond, fromAtomId: hook.atomId, toAtomId: methyl.atomId } : bond) }) })) } as ChemDraftDocument;
    }
    return { document: selectDocumentObject(typeLabel(drawn, hook.atomId, "NH3"), moleculeOf(drawn).id), hook: hook.atomId, methyl: methyl.atomId };
  }

  it.each([
    ["as the bond tool draws it (into the NH3)", false],
    ["drawn from the NH3", true]
  ] as const)("Spin 3D with a C=C and a typed NH3 on a dashed bond %s: opens, flattens, and keeps the bond's direction", async (_role, turned) => {
    const { document, hook, methyl } = buteneNh3(turned);
    const before = moleculeOf(document);
    const { opened, request, flattened } = await openAndFlatten(document);
    expect(opened).toBe(FULL_OPENED);
    expect(molfileSymbols(request.molfile)).toEqual(expectedSymbols(before, { NH3: "*" }));
    expect(drawnGraph(flattened)).toEqual(drawnGraph(before));
    expect(drawnGraph(flattened).dashed.map(([, from, to]) => [from, to])).toEqual([turned ? [hook, methyl] : [methyl, hook]]);
    // The stored copy: both sides with their hydrogens, the (Z) alkene kept.
    expect(await canonical(flattened.structure)).toBe(await canonical("C/C=C\\C.N"));
    if (turned) {
      // RDKit's own dative SMILES for H3N->CH2-CH=CH-CH3, before and after.
      expect(await liveCanonical(before)).toBe("C/C=C\\C<-N");
      expect(await liveCanonical(flattened)).toBe("C/C=C\\C<-N");
    }
  });

  it("two typed NH3 on dashed bonds: opens, says flatten is blocked, and refuses it in the words it always had, the drawing unchanged", async () => {
    const chain = growFrom(ethaneDativeNh3().document, "atom_002");
    const second = [...moleculeOf(chain.document).atoms].reverse().find(atom => atom.element === "C" && atom.id !== "atom_002")!.id;
    const typed = typeLabel(dash(chain.document, "atom_002", second), second, "NH3");
    const document = selectDocumentObject(typed, moleculeOf(typed).id);
    const before = moleculeOf(document);
    expect(before.atoms.filter(atom => atom.element === "NH3")).toHaveLength(2);
    const { opened, flattened } = await openAndFlatten(document, false);
    expect(opened).toContain(`${DATIVE_WARNING} Flatten remains blocked until the label is fixed.`);
    const detail = 'atom label "NH3" has 1 dative bond and 3 hydrogens on N, more than N allows once its dative bond is written as a single bond';
    expect(status()).toBe(`Cannot flatten this view: ${detail}; ${detail}. Fix each label or its charge, then flatten.`);
    expect(overlay()).toBeTruthy();
    expect(flattened).toEqual(before);
  });

  it("a double bond that has E/Z only with the dashed bond is refused at open, the drawing unchanged", async () => {
    // CH3-CH=C(CH3)-CH2, NH3 on the CH2: without the dashed bond, two methyls on one end.
    let drawn = firstBond("double");
    const lone = growFrom(drawn, "atom_001");
    const methyl = growFrom(lone.document, "atom_002");
    const methylene = growFrom(methyl.document, "atom_002");
    const hook = growFrom(methylene.document, methylene.atomId);
    drawn = typeLabel(dash(hook.document, methylene.atomId, hook.atomId), hook.atomId, "NH3");
    const document = selectDocumentObject(drawn, moleculeOf(drawn).id);
    const before = moleculeOf(document);
    await mount(document);
    await command("structure.spin3d");
    await vi.waitFor(() => expect(status()).toBe("Spin 3D couldn't verify stereochemistry: the C1=C2 double bond's E/Z depends on the dashed bond to " +
      '"NH3", which Spin 3D can\'t verify yet'), { timeout: 10_000 });
    expect(overlay()).toBeNull();
    expect(conformer.requested).toHaveLength(0);
    expect(moleculeOf(snapshot())).toEqual(before);
  });

  it("an overfilled typed NH3 goes to both views as the dummy atom with an honest warning, never 'RDKit unavailable'", async () => {
    const { document } = ethaneWith("NH3");
    const before = moleculeOf(document);
    const requests = interactiveEngine(before.atoms.map(atom => atom.id));
    await mount(document);
    await vi.waitFor(() => expect(conformer.prefetched).toHaveLength(1), { timeout: 3_000 });
    await command("structure.openInteractive3d");
    await vi.waitFor(() => expect(status()).toContain(interactive3dPhaseLabel("ready")), { timeout: 10_000 });
    // Spin 3D's request (the prefetch's text) and the Interactive 3D session both send the dummy atom.
    const request = conformer.requested[0]!;
    expect(request.molfile).toBe(conformer.prefetched[0]);
    expect(molfileSymbols(request.molfile)).toEqual(expectedSymbols(before, { NH3: "*" }));
    const create = requests.find((r): r is Engine3DCreateSessionRequest => r.type === "createSession")!;
    expect(create.input.molfile).toBe(request.molfile);
    expect(create.input.atomIdByMolfileIndex).toEqual(before.atoms.map(atom => atom.id));
    const warning = 'Atom label "NH3" puts 4 bonds on N (1 to other atoms + 3 H), more than a neutral N can hold; written as a dummy atom (*)';
    expect(status()).toContain(warning);
    expect(status()).not.toMatch(/RDKit|OpenChemLib|unavailable/i);
    // RDKit reads and embeds exactly what was sent, so the worker has no reason to fall back.
    const embedded = await rdkitConformerGenerator.generate3DConformer({ molfile: request.molfile, originalAtomCount: before.atoms.length }, { seed: 42, optimize: "none" });
    expect(embedded.embed.status).toBe("ok");
    expect(embedded.engine.name).toBe("rdkit-wasm");
  });
});
