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
import { type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import type { Generate3DConformerResult } from "@chemdraft/chemistry-adapter";
import { ensureRdkit, rdkitConformerGenerator, resetRdkitForTesting, setRdkitModuleLoader } from "@chemdraft/rdkit-adapter";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createAtomLabelDraftRollback, recordAtomLabelDraftRollback } from "./atomLabelDraft";
import { atomLabelEditWriteStart, finishedAtomLabelDraft, type AtomLabelEditState } from "./documentWindow/atomLabelEditSession";
import {
  analysisFacingStructure, applyNativeAtomLabelDraft, createPhase4Document, insertNativeSingleBondMolecule,
  nativeSingleBondToolAtPoint, normalizeCommittedDocument, selectDocumentObject
} from "./documentWorkflow";
import { createEngine3dSessionInputFromMolecule } from "./engine3dSidecar";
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

  it("writes a bonded typed Ac (acetyl) as the dummy atom, never as actinium", () => {
    // Not opened on the canvas: Spin 3D's metal check, which runs before any molfile is written, reads this
    // label as actinium and declines ("Spin 3D can't model Ac"). That check is outside this change; the
    // conformer molfile itself must still never name the element.
    const { document, labelled } = ethaneWith("Ac");
    const molecule = moleculeOf(document);
    expect(molfileSymbols(spin3dPrefetchMolfile(molecule)!)).toEqual(molecule.atoms.map(atom => atom.id === labelled ? "*" : "C"));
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
  async function openAndFlatten(document: ChemDraftDocument) {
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
});
