// @vitest-environment jsdom
// Clean Up 2D's stereo guard as the user sees it: a molecule the polygon-and-tree layout would
// turn into another stereoisomer keeps its drawing, the status line says so in plain words, and a
// Clean Up that changed nothing adds no undo entry.
import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { applyPatch, createEmptyDocument, moleculeToMolfileV2000, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import { createSmilesMolecule, moleculeSmiles, normalizeNativeMoleculeGeometry, pastedStructureDepictionFromMolfile } from "@chemdraft/document-workflow-core";
import * as ocl from "@chemdraft/ocl-adapter";
import { generateSmiles2DMolfile } from "@chemdraft/rdkit-adapter";
import { computeStructureIdentifiers } from "@chemdraft/rdkit-adapter/identifiers";
import { MainWindow } from "./MainWindow";
import { loadCommitStereoEngine, resetCommitStereoEngineForTests } from "./commitChemistryGuard";
import * as workflow from "./documentWorkflow";
import { CLEAN_UP_STEREO_LOAD_TIMEOUT_MS, cleanUpSkipStatus, loadCleanUpStereoReader, type CleanUpSkip } from "./cleanUpStereoGuard";
import * as cleanupStereo from "./cleanUpStereoGuard";
import { getAssistantHistoryPort } from "./assistant/historyPort";
import { deferred } from "./testSupport/deferred";
import { setNativePromptProvider } from "./nativePrompt";
import { MemoryStorage } from "./testSupport/memoryStorage";
import { DOM_COMMAND_EVENT } from "./window-manager";
import { installDomRdkitLoader } from "./testSupport/rdkitIdentity";

vi.mock("@scena/react-ruler", () => ({ default: () => createElement("canvas") }));
// The engine re-layout falls back to the RDKit layouts; load the real vendored module in jsdom.
vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
beforeAll(() => installDomRdkitLoader());
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
class TestResizeObserver { observe() {} unobserve() {} disconnect() {} }
const rect = { x: 0, y: 0, left: 0, top: 0, right: 792, bottom: 612, width: 792, height: 612,
  toJSON: () => ({}) } as DOMRect;

// Recorded Clean Up flips (2026-11-25 sweep). The test uses the first one this depiction breaks.
const CANDIDATES = ["C[S@](=O)c1ccccc1", "C[C@H](O)c1ccccc1", "C[C@@H](O)c1ccccc1", "C[C@H](N)c1ccccc1", "O=C(O)/C=C/c1ccccc1",
  "C/N=C/c1ccccc1", "O/N=C/c1ccccc1", "C/C=C/c1ccccc1", "CC(C)[C@@H]1CC[C@@H](C)C[C@H]1O", "C[C@H]1CCCCO1"];
function queryUnchecked(molecule: MoleculeObject) {
  const bond = molecule.bonds.find(bond => bond.order === "unknown")!;
  const name = (id: string) => {
    const index = molecule.atoms.findIndex(atom => atom.id === id);
    return `${molecule.atoms[index]!.element}${index + 1}`;
  };
  return `the structure checker couldn't read this molecule (unknown-order bond ${name(bond.fromAtomId)}-${name(bond.toAtomId)})`;
}

function molecule(document: ChemDraftDocument, smiles: string, x: number): MoleculeObject {
  return createSmilesMolecule(document, { x, y: 250 }, ocl.depictSmiles2D(smiles), smiles);
}
/** The first recorded flip this depiction breaks, and the status Clean Up shows for it alone. */
async function breakingMolecule(document: ChemDraftDocument): Promise<{ molecule: MoleculeObject; status: string }> {
  const stereoReader = await loadCleanUpStereoReader();
  for (const smiles of CANDIDATES) {
    const candidate = molecule(document, smiles, 220);
    const probe = createEmptyDocument();
    probe.pages[0]!.objects.push(candidate);
    const skipped: CleanUpSkip[] = [];
    if (await workflow.cleanUpNativeMolecules2dGuarded(probe, [candidate.id], { stereoReader, skipped }) === probe && skipped.length === 1 &&
      skipped[0]!.reason === "changed") return { molecule: candidate, status: cleanUpSkipStatus(skipped, [candidate])! };
  }
  throw new Error("No recorded flip breaks under this depiction.");
}
/** What Copy As SMILES writes for a molecule. */
const exported = (m: MoleculeObject) => moleculeSmiles(m, 0, [], computeStructureIdentifiers);
/** `m` renamed `id`, with each atom placed by its element (each element drawn once) and, when
 *  `center` is given, every bond drawn from that element with the style `styles` names for the
 *  far atom's element (plain otherwise). */
function placedByElement(m: MoleculeObject, id: string, at: Readonly<Record<string, readonly [number, number]>>,
  center?: string, styles: Readonly<Record<string, "wedge" | "hashed">> = {}): MoleculeObject {
  const elementOf = new Map(m.atoms.map(a => [a.id, a.element]));
  return {
    ...m, id,
    atoms: m.atoms.map(a => ({ ...a, x: at[a.element]![0], y: at[a.element]![1] })),
    bonds: center ? m.bonds.map(b => {
      const [fromAtomId, toAtomId] = elementOf.get(b.fromAtomId) === center ? [b.fromAtomId, b.toAtomId] : [b.toAtomId, b.fromAtomId];
      const style = styles[elementOf.get(toAtomId)!];
      const { display: _display, ...plain } = b;
      return style ? { ...plain, fromAtomId, toAtomId, display: { bondStyle: style } } : { ...plain, fromAtomId, toAtomId };
    }) : m.bonds
  };
}
/** How the status names atom `element` of `m`: element and 1-based index. */
const atomName = (m: MoleculeObject, element: string) => `${element}${m.atoms.findIndex(a => a.element === element) + 1}`;
function ordinaryMolecule(document: ChemDraftDocument): MoleculeObject {
  const ordinary = molecule(document, "CC(=O)c1ccccc1", 520);
  return { ...ordinary, id: "ordinary", atoms: ordinary.atoms.map((atom, i) => ({ ...atom, x: atom.x + ((i * 7) % 5) - 2, y: atom.y + ((i * 11) % 7) - 3 })) };
}

describe("Clean Up 2D stereo guard in the window", () => {
  let container: HTMLDivElement, root: Root;
  beforeEach(() => {
    vi.stubGlobal("localStorage", new MemoryStorage());
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    HTMLElement.prototype.setPointerCapture = () => {};
    HTMLElement.prototype.releasePointerCapture = () => {};
    HTMLElement.prototype.hasPointerCapture = () => false;
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  const current = () => getAssistantHistoryPort().read("initial")!;
  const objects = () => current().pages[0]!.objects as MoleculeObject[];
  const status = () => container.querySelector("[role=status]")?.textContent;
  const canUndo = () => container.querySelector("main")?.getAttribute("data-can-undo");
  async function cleanUp() {
    await act(async () => window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "structure.cleanup2d" } })));
  }
  async function render(initialDocument: ChemDraftDocument) {
    await act(async () => root.render(createElement(StrictMode, null, createElement(MainWindow, {
      initialDocument, initialActiveToolCommandId: "tool.select", initialPaletteMode: "hidden",
      initialCrosshairsVisible: false, initialRulersVisible: false, nativePalette: false
    }))));
    container.querySelector<HTMLElement>(".page")!.getBoundingClientRect = () => rect;
  }

  // Test the RDKit stall before any command has cached its reader.
  it.each(["RDKit", "OpenChemLib"] as const)("times out waiting for %s and can clean up once it loads", async engine => {
    const document = createEmptyDocument();
    const smiles = "F[C@](Cl)(Br)I";
    const drawn = placedByElement(molecule(document, smiles, 220), "center", CLEANABLE_CENTER, "C", { F: "hashed", Cl: "wedge" });
    document.pages[0]!.objects.push(drawn);
    document.selection = { pageId: document.pages[0]!.id, objectIds: [drawn.id] };

    const readyReader = await loadCleanUpStereoReader();
    expect(readyReader).toBeDefined();
    const reader = deferred<typeof readyReader>();
    const checker = deferred<typeof ocl>();
    resetCommitStereoEngineForTests();
    const load = engine === "RDKit"
      ? loadCommitStereoEngine(async () => ocl)
      : loadCommitStereoEngine(() => checker.promise);
    if (engine === "RDKit") {
      await load;
      vi.spyOn(cleanupStereo, "loadCleanUpStereoReader").mockReturnValueOnce(reader.promise);
    }
    const layout = vi.spyOn(workflow, "cleanUpNativeMolecules2dGuarded");
    await render(document);
    const before = current();
    const snapshot = structuredClone(before);
    const timeoutStatus = `Clean Up could not check stereochemistry: ${engine} did not finish loading`;

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await cleanUp();
      if (engine === "OpenChemLib") {
        await act(async () => {
          expect(await layout.mock.results[0]!.value).not.toBe(before);
        });
      }
      expect(status()).toBe("Cleaning up selected structure…");
      await act(async () => vi.advanceTimersByTimeAsync(CLEAN_UP_STEREO_LOAD_TIMEOUT_MS));
      expect(status()).toBe(timeoutStatus);
      expect(current()).toBe(before);
      expect(current()).toEqual(snapshot);
      expect(canUndo()).toBe("false");

      await act(async () => {
        reader.resolve(readyReader);
        checker.resolve(ocl);
        await load;
      });
      // The expired command stays refused when the shared load finishes.
      expect(status()).toBe(timeoutStatus);
      expect(current()).toBe(before);
      expect(canUndo()).toBe("false");

      await cleanUp();
      await act(async () => { await layout.mock.results.at(-1)!.value; });
      expect(status()).toBe("Cleaned up selected structure");
      expect(objects()[0]!.atoms).not.toEqual(drawn.atoms);
      expect(canUndo()).toBe("true");
      expect(await exported(objects()[0]!)).toBe(smiles);
      await act(async () => window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "edit.undo" } })));
      expect(current()).toEqual(snapshot);
      expect(canUndo()).toBe("false");
    } finally {
      vi.useRealTimers();
      await act(async () => {
        reader.resolve(readyReader);
        checker.resolve(ocl);
        await load;
      });
    }
  }, 20_000);

  it("refuses a stalled OpenChemLib import for a fused layout and succeeds on retry", async () => {
    const document = createEmptyDocument();
    const drawn = scuff(molecule(document, "Cc1ccc2ccccc2c1", 520));
    expect(workflow.moleculeHasFusedRingSystem(drawn)).toBe(true);
    document.pages[0]!.objects.push(drawn);
    document.selection = { pageId: document.pages[0]!.id, objectIds: [drawn.id] };
    await render(document);
    const before = current();
    const snapshot = structuredClone(before);
    const adapter = deferred<typeof ocl>();
    const load = vi.fn(() => adapter.promise);
    vi.doMock("@chemdraft/ocl-adapter", load);

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await cleanUp();
      await vi.waitFor(() => expect(load).toHaveBeenCalledOnce());
      expect(status()).toBe("Cleaning up selected structure…");
      await act(async () => vi.advanceTimersByTimeAsync(CLEAN_UP_STEREO_LOAD_TIMEOUT_MS));
      const refusal = "Clean Up could not check stereochemistry: OpenChemLib did not finish loading";
      expect(status()).toBe(refusal);
      expect(current()).toBe(before);
      expect(current()).toEqual(snapshot);
      expect(canUndo()).toBe("false");

      await act(async () => { adapter.resolve(ocl); await vi.dynamicImportSettled(); });
      expect(status()).toBe(refusal);
      expect(current()).toBe(before);
      expect(canUndo()).toBe("false");

      await cleanUp();
      await act(async () => { await vi.dynamicImportSettled(); });
      expect(status()).toBe("Cleaned up selected structure");
      expect(objects()[0]!.atoms).not.toEqual(drawn.atoms);
      expect(canUndo()).toBe("true");
      expect(await exported(objects()[0]!)).toBe(await exported(drawn));
      await act(async () => window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "edit.undo" } })));
      expect(current()).toEqual(snapshot);
      expect(canUndo()).toBe("false");
    } finally {
      vi.useRealTimers();
      adapter.resolve(ocl);
      vi.doUnmock("@chemdraft/ocl-adapter");
    }
  }, 20_000);

  it("refuses a stalled RDKit alternate layout load without committing a prepared layout", async () => {
    const document = createEmptyDocument();
    const fused = scuff(molecule(document, "Cc1ccc2ccccc2c1", 220));
    const ordinary = ordinaryMolecule(document);
    document.pages[0]!.objects.push(fused, ordinary);
    document.selection = { pageId: document.pages[0]!.id, objectIds: [fused.id, ordinary.id] };
    vi.spyOn(ocl, "relayoutMolfile2D").mockImplementation(() => { throw new Error("Primary layout failed"); });
    const alternates = deferred<readonly workflow.NativeMoleculeRelayoutEngine[]>();
    const load = vi.fn(() => alternates.promise);
    vi.doMock("@chemdraft/rdkit-adapter/depiction", () => ({ createRdkit2DRelayouts: load }));
    await render(document);
    const before = current();

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await cleanUp();
      await vi.waitFor(() => expect(load).toHaveBeenCalledOnce());
      expect(status()).toBe("Cleaning up selected structures…");
      await act(async () => vi.advanceTimersByTimeAsync(CLEAN_UP_STEREO_LOAD_TIMEOUT_MS));
      expect(status()).toBe("Clean Up could not check stereochemistry: RDKit did not finish loading");
      expect(current()).toBe(before);
      expect(canUndo()).toBe("false");
    } finally {
      vi.useRealTimers();
      await act(async () => { alternates.resolve([]); });
      vi.doUnmock("@chemdraft/rdkit-adapter/depiction");
    }
  }, 20_000);

  it.each(["resolves", "times out"] as const)("keeps delayed Clean Up status in the starting tab when the checker %s", async outcome => {
    const document = createEmptyDocument();
    const drawn = placedByElement(molecule(document, "F[C@](Cl)(Br)I", 220), "center", CLEANABLE_CENTER, "C", { F: "hashed", Cl: "wedge" });
    document.pages[0]!.objects.push(drawn);
    document.selection = { pageId: document.pages[0]!.id, objectIds: [drawn.id] };

    resetCommitStereoEngineForTests();
    const checker = deferred<typeof ocl>();
    const load = loadCommitStereoEngine(() => checker.promise);
    const layout = vi.spyOn(workflow, "cleanUpNativeMolecules2dGuarded");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await render(document);
      const before = current();
      await cleanUp();
      await act(async () => { expect(await layout.mock.results[0]!.value).not.toBe(before); });
      expect(status()).toBe("Cleaning up selected structure…");

      await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="New tab"]')!.click());
      const otherStatus = status();
      expect(otherStatus).toBe("Blank native document");
      if (outcome === "resolves") {
        await act(async () => { checker.resolve(ocl); await load; });
      } else {
        await act(async () => vi.advanceTimersByTimeAsync(CLEAN_UP_STEREO_LOAD_TIMEOUT_MS));
      }
      expect(status()).toBe(otherStatus);

      await act(async () => container.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="false"]')!.click());
      expect(status()).toBe(outcome === "resolves" ? "Clean up canceled because the document changed"
        : "Clean Up could not check stereochemistry: OpenChemLib did not finish loading");
      expect(current()).toEqual(before);
      expect(canUndo()).toBe("false");
    } finally {
      vi.useRealTimers();
      await act(async () => { checker.resolve(ocl); await load; });
    }
  }, 20_000);

  // RDKit held at the Clean Up's first wait, so each Clean Up below is still waiting when the next action lands.
  function holdRdkitWait() {
    const gate = deferred<void>();
    const wait = cleanupStereo.waitForCleanUpStereoEngine;
    const spy = vi.spyOn(cleanupStereo, "waitForCleanUpStereoEngine").mockImplementation((load, engine, timeoutMs) =>
      engine === "RDKit" ? gate.promise.then(() => wait(load, engine, timeoutMs)) : wait(load, engine, timeoutMs));
    return { release: () => gate.resolve(), rdkitWaits: () => spy.mock.calls.filter(([, engine]) => engine === "RDKit").length };
  }
  /** Every status-line text shown from now on. */
  function recordStatuses() {
    const seen: (string | null | undefined)[] = [status()];
    const observer = new MutationObserver(() => { if (seen.at(-1) !== status()) seen.push(status()); });
    observer.observe(container, { subtree: true, childList: true, characterData: true });
    return { seen, stop: () => observer.disconnect() };
  }

  it("lets a second Clean Up started while the first waits for RDKit report its own status", async () => {
    const document = createEmptyDocument();
    const drawn = scuff(molecule(document, "CCO", 220));
    document.pages[0]!.objects.push(drawn);
    document.selection = { pageId: document.pages[0]!.id, objectIds: [drawn.id] };
    await render(document);
    const before = current();
    const held = holdRdkitWait();
    const statuses = recordStatuses();
    try {
      await cleanUp();
      await cleanUp();
      expect(held.rdkitWaits()).toBe(2);
      expect(status()).toBe("Cleaning up selected structure…");
      expect(current()).toBe(before);
      await act(async () => held.release());
      await vi.waitFor(() => expect(status()).toBe("Cleaned up selected structure"), { timeout: 10_000 });
      await act(async () => {});
      expect(status()).toBe("Cleaned up selected structure");
      expect(statuses.seen).not.toContain("Clean up canceled because the document changed");
      expect(objects()[0]!.atoms).not.toEqual(drawn.atoms);
      await act(async () => window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "edit.undo" } })));
      expect(current()).toEqual(before);
      expect(canUndo()).toBe("false");
    } finally {
      statuses.stop();
      held.release();
    }
  }, 20_000);

  it("still reports canceled when the user edits the document while Clean Up waits for RDKit", async () => {
    const document = createEmptyDocument();
    const drawn = scuff(molecule(document, "CCO", 220));
    const ordinary = ordinaryMolecule(document);
    document.pages[0]!.objects.push(drawn, ordinary);
    document.selection = { pageId: document.pages[0]!.id, objectIds: [drawn.id, ordinary.id] };
    await render(document);
    const before = current();
    const held = holdRdkitWait();
    try {
      await cleanUp();
      expect(held.rdkitWaits()).toBe(1);
      expect(status()).toBe("Cleaning up selected structures…");
      await act(async () => window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "layout.alignTop" } })));
      const edited = current();
      expect(edited).not.toBe(before);
      await act(async () => held.release());
      await vi.waitFor(() => expect(status()).toBe("Clean up canceled because the document changed"), { timeout: 10_000 });
      expect(current()).toBe(edited);
    } finally {
      held.release();
    }
  }, 20_000);

  // A 20 px page and a shrunken ring: the cleaned ring needs the page enlarged, so Clean Up asks first.
  function ringNeedingLargerPage() {
    let document = workflow.insertNativeTemplateMolecule(workflow.setDocumentCustomPageSize(createEmptyDocument(),
      { width: 20, height: 20, unit: "css-px" }), { x: 10, y: 10 }, "cyclohexane");
    const ring = document.pages[0]!.objects[0] as MoleculeObject;
    document = applyPatch(document, { op: "updateObject", objectId: ring.id, changes: normalizeNativeMoleculeGeometry({ ...ring,
      atoms: ring.atoms.map(atom => ({ ...atom, x: 100 + atom.x * 0.2, y: 100 + atom.y * 0.2 })) }) });
    return { ...document, selection: { pageId: document.pages[0]!.id, objectIds: [ring.id] } };
  }

  it("lets a Clean Up repeated while the page-size question is open say so, and the answer applies the first run", async () => {
    const answer = deferred<string>();
    const prompt = vi.fn(() => answer.promise);
    const restorePrompt = setNativePromptProvider(prompt);
    try {
      await render(ringNeedingLargerPage());
      const before = current();
      await cleanUp();
      await vi.waitFor(() => expect(prompt).toHaveBeenCalledOnce(), { timeout: 10_000 });
      expect(current()).toBe(before);
      await cleanUp();
      await act(async () => {});
      expect(status()).toBe("Finish the page size question before editing.");
      expect(prompt).toHaveBeenCalledOnce();
      await act(async () => answer.resolve("enlarge"));
      await vi.waitFor(() => expect(current()).not.toBe(before), { timeout: 10_000 });
      expect(current().pages[0]!.width).toBeGreaterThan(20);
      expect(objects()[0]!.atoms).not.toEqual((before.pages[0]!.objects[0] as MoleculeObject).atoms);
      expect(canUndo()).toBe("true");
    } finally {
      answer.resolve("keep");
      restorePrompt();
    }
  }, 20_000);

  it("keeps a Clean Up superseded by a repeat with nothing selected silent and uncommitted", async () => {
    const prompt = vi.fn(async () => "enlarge");
    const restorePrompt = setNativePromptProvider(prompt);
    const held = holdRdkitWait();
    try {
      await render(ringNeedingLargerPage());
      await cleanUp();
      expect(held.rdkitWaits()).toBe(1);
      expect(status()).toBe("Cleaning up selected structure…");
      await act(async () => getAssistantHistoryPort().select("initial", [], "Deselect"));
      const deselected = current();
      expect(deselected.selection.objectIds).toEqual([]);
      await cleanUp();
      expect(status()).toBe("No selected structure to clean up");
      const statuses = recordStatuses();
      try {
        await act(async () => held.release());
        await act(async () => {});
        await act(async () => {});
        expect(prompt).not.toHaveBeenCalled();
        expect(current()).toBe(deselected);
        expect(current().pages[0]!.width).toBe(20);
        expect(statuses.seen).toEqual(["No selected structure to clean up"]);
      } finally { statuses.stop(); }
    } finally {
      held.release();
      restorePrompt();
    }
  }, 20_000);

  it("keeps a molecule that would flip exactly as drawn, says so, and adds no undo entry", async () => {
    const document = createEmptyDocument();
    const { molecule: breaking, status: skip } = await breakingMolecule(document);
    expect(skip).toMatch(/^Clean Up left \S+ unchanged: it would (invert the stereocenter|reverse the E\/Z geometry) /);
    document.pages[0]!.objects.push(breaking);
    document.selection = { pageId: document.pages[0]!.id, objectIds: [breaking.id] };
    await render(document);
    const before = current();

    await cleanUp();
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(status()).toBe(skip);
    }, { timeout: 10_000 });

    expect(current()).toEqual(before);
    expect(canUndo()).toBe("false");
  }, 20_000);

  it("cleans the ordinary molecule of a mixed selection and skips only the one that would flip", async () => {
    const document = createEmptyDocument();
    const { molecule: breaking, status: skip } = await breakingMolecule(document);
    const ordinary = ordinaryMolecule(document);
    document.pages[0]!.objects.push(breaking, ordinary);
    document.selection = { pageId: document.pages[0]!.id, objectIds: [breaking.id, ordinary.id] };
    await render(document);
    const before = objects();

    await cleanUp();
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(status()).toBe(`Cleaned up selected structures — ${skip}`);
    }, { timeout: 10_000 });

    expect(objects().find(object => object.id === breaking.id)!.atoms).toEqual(before[0]!.atoms);
    expect(objects().find(object => object.id === ordinary.id)!.atoms).not.toEqual(before[1]!.atoms);
    expect(canUndo()).toBe("true");
  }, 20_000);

  it("cleans a molecule without stereo as before, with no skip in the status", async () => {
    const document = createEmptyDocument();
    const ordinary = ordinaryMolecule(document);
    document.pages[0]!.objects.push(ordinary);
    document.selection = { pageId: document.pages[0]!.id, objectIds: [ordinary.id] };
    await render(document);
    const before = objects();

    await cleanUp();

    await vi.waitFor(async () => {
      await act(async () => {});
      expect(status()).toBe("Cleaned up selected structure");
    });
    expect(objects()[0]!.atoms).not.toEqual(before[0]!.atoms);
  });

  it.each(["five-valent carbon", "unknown-order bond"] as const)("cleans an unreadable %s in one undo entry", async kind => {
    const document = createEmptyDocument();
    const drawn = kind === "five-valent carbon" ? molecule(document, "CC(C)(C)C", 220) : molecule(document, "CCCCC", 220);
    if (kind === "five-valent carbon") {
      const center = drawn.atoms.find(atom => drawn.bonds.filter(bond =>
        bond.fromAtomId === atom.id || bond.toAtomId === atom.id).length === 4)!;
      drawn.atoms.push({ id: "fifth", element: "C", formalCharge: 0, x: center.x + 85, y: center.y + 25 });
      drawn.bonds.push({ id: "fifth-bond", fromAtomId: center.id, toAtomId: "fifth", order: "single" });
    } else {
      drawn.bonds[0]!.order = "unknown";
      drawn.atoms[0]!.x -= 40;
    }
    document.pages[0]!.objects.push(drawn);
    document.selection = { pageId: document.pages[0]!.id, objectIds: [drawn.id] };
    await render(document);
    const before = structuredClone(current());
    const original = before.pages[0]!.objects[0] as MoleculeObject;
    const reader = (await loadCleanUpStereoReader())!;
    expect(await reader(original)).toMatchObject({ ok: false });

    await cleanUp();
    await vi.waitFor(() => expect(status()).toBe("Cleaned up selected structure"));

    const cleaned = objects()[0]!;
    expect(cleaned.atoms.map(({ x, y }) => [x, y])).not.toEqual(original.atoms.map(({ x, y }) => [x, y]));
    expect(cleaned.atoms.map(({ x, y, ...atom }) => atom)).toEqual(original.atoms.map(({ x, y, ...atom }) => atom));
    expect(cleaned.bonds).toEqual(original.bonds);
    expect(canUndo()).toBe("true");
    await act(async () => window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "edit.undo" } })));
    expect(current()).toEqual(before);
    expect(canUndo()).toBe("false");
  });

  it("keeps an unreadable wedge-marked molecule with the existing refusal", async () => {
    const document = createEmptyDocument();
    const drawn = placedByElement(molecule(document, "F[C@](Cl)(Br)I", 220), "center", CLEANABLE_CENTER, "C", { Cl: "wedge" });
    drawn.bonds.find(bond => !bond.display)!.order = "unknown";
    document.pages[0]!.objects.push(drawn);
    document.selection = { pageId: document.pages[0]!.id, objectIds: [drawn.id] };
    await render(document);
    const before = structuredClone(current());

    await cleanUp();

    expect(status()).toBe(`Clean Up skipped the 5-atom structure: ${queryUnchecked(drawn)}.`);
    expect(current()).toEqual(before);
    expect(canUndo()).toBe("false");
  });

  it("refuses chemistry changes during final normalization of an unreadable layout", async () => {
    const document = createEmptyDocument();
    const drawn = molecule(document, "CCCCC", 220);
    drawn.bonds[0]!.order = "unknown";
    drawn.atoms[0]!.x -= 40;
    document.pages[0]!.objects.push(drawn);
    document.selection = { pageId: document.pages[0]!.id, objectIds: [drawn.id] };
    await render(document);
    const before = structuredClone(current());
    const original = objects()[0]!;
    const normalize = workflow.normalizeCommittedDocument;
    vi.spyOn(workflow, "normalizeCommittedDocument").mockImplementation(next => {
      const normalized = normalize(next);
      return { ...normalized, pages: normalized.pages.map(page => ({ ...page, objects: page.objects.map(object =>
        object.type === "molecule" && object.id === original.id ? { ...object,
          bonds: object.bonds.map((bond, i) => i === 0 ? { ...bond, order: "single" as const } : bond) } : object) })) };
    });

    await cleanUp();

    expect(status()).toContain(`it would change bond ${original.bonds[0]!.id} in the unreadable drawing`);
    expect(current()).toEqual(before);
    expect(canUndo()).toBe("false");
  });

  it("keeps an alkene with a query bond as drawn on both the first and a repeated Clean Up", async () => {
    // A query bond makes the alkene's stereo unreadable: the export cannot write the bond, so the
    // guard cannot read the structure. Neither the Clean Up that loads the reader nor a repeated
    // one that reuses it may clean it unchecked.
    const document = createEmptyDocument();
    const pasted = molecule(document, "O=C(O)/C=C/c1ccccc1", 220);
    const degree = new Map<string, number>();
    for (const b of pasted.bonds) for (const id of [b.fromAtomId, b.toAtomId]) degree.set(id, (degree.get(id) ?? 0) + 1);
    const hydroxyl = pasted.bonds.find(b => b.order === "single" && [b.fromAtomId, b.toAtomId].some(id =>
      degree.get(id) === 1 && pasted.atoms.find(a => a.id === id)!.element === "O"))!;
    const alkene: MoleculeObject = { ...pasted, id: "alkene",
      bonds: pasted.bonds.map(b => b.id === hydroxyl.id ? { ...b, order: "unknown" as const } : b),
      atoms: pasted.atoms.map((atom, i) => ({ ...atom, x: atom.x + ((i * 7) % 5) - 2, y: atom.y + ((i * 11) % 7) - 3 })) };
    document.pages[0]!.objects.push(alkene);
    document.selection = { pageId: document.pages[0]!.id, objectIds: [alkene.id] };
    await render(document);
    const before = current();
    // A query bond declines the formula, so the structure is named by its size.
    const unchecked = `Clean Up skipped the ${alkene.atoms.length}-atom structure: ${queryUnchecked(alkene)}.`;

    await cleanUp();
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(status()).toBe(unchecked);
    }, { timeout: 10_000 });
    expect(current()).toEqual(before);
    expect(canUndo()).toBe("false");

    // The reader is loaded now. The status reads the same, so the document and the undo stack
    // are what show it was guarded too.
    await cleanUp();
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(status()).toBe(unchecked);
    }, { timeout: 10_000 });
    expect(current()).toEqual(before);
    expect(canUndo()).toBe("false");
  }, 20_000);

  // Molecules with a fused ring system take the engine re-layout, whose own read-back is R/S
  // only. The same guard keeps them as drawn, with the same status.
  const scuff = (m: MoleculeObject): MoleculeObject =>
    ({ ...m, atoms: m.atoms.map((atom, i) => ({ ...atom, x: atom.x + ((i * 7) % 5) - 2, y: atom.y + ((i * 11) % 7) - 3 })) });
  /** An indane whose alkene is drawn with its methyl in line with the double bond: no E/Z. */
  function inLineFusedAlkene(document: ChemDraftDocument): MoleculeObject {
    const pasted = molecule(document, "C/C=C/c1ccc2c(c1)CCC2", 220);
    const bond = pasted.bonds.find(b => b.order === "double" && [b.fromAtomId, b.toAtomId].every(id =>
      pasted.bonds.filter(other => other.fromAtomId === id || other.toAtomId === id).length === 2))!;
    const bondId = bond.id;
    const [end, other] = [bond.fromAtomId, bond.toAtomId].map(id => pasted.atoms.find(a => a.id === id)!);
    const substituent = pasted.bonds.find(b => b.id !== bondId && (b.fromAtomId === end!.id || b.toAtomId === end!.id))!;
    const movedId = substituent.fromAtomId === end!.id ? substituent.toAtomId : substituent.fromAtomId;
    const drawn = { ...pasted, id: "in-line", atoms: pasted.atoms.map(a => a.id === movedId ? { ...a, x: 2 * end!.x - other!.x, y: 2 * end!.y - other!.y } : a) };
    expect(workflow.moleculeHasFusedRingSystem(drawn)).toBe(true);
    return drawn;
  }

  it("keeps a fused molecule whose alkene would gain an E/Z as drawn, beside a fused one it cleans", async () => {
    const document = createEmptyDocument();
    const alkene = inLineFusedAlkene(document);
    const naphthalene = { ...scuff(molecule(document, "Cc1ccc2ccccc2c1", 520)), id: "naphthalene" };
    document.pages[0]!.objects.push(alkene, naphthalene);
    document.selection = { pageId: document.pages[0]!.id, objectIds: [alkene.id, naphthalene.id] };
    await render(document);

    await cleanUp();
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(status()).toMatch(/^Cleaned up selected structures — Clean Up left C12H14 unchanged: it would give its C\d+=C\d+ double bond an E\/Z geometry it is not drawn with\.$/);
    }, { timeout: 15_000 });
    expect(objects().find(object => object.id === alkene.id)).toEqual(alkene);
    expect(objects().find(object => object.id === naphthalene.id)!.atoms).not.toEqual(naphthalene.atoms);
    expect(canUndo()).toBe("true");
  }, 30_000);

  it("skips a wedged fused molecule with a query bond in plain words instead of failing the command", async () => {
    const document = createEmptyDocument();
    const pasted = molecule(document, "C[C@]12CC[C@H]3[C@@H](CCC4=CC(=O)CC[C@@]34C)[C@@H]1CC[C@@H]2O", 220);
    expect(pasted.bonds.some(b => b.display?.bondStyle === "wedge" || b.display?.bondStyle === "hashed")).toBe(true);
    // A query bond on a ring CH2-CH2, away from every wedge.
    const degree = new Map<string, number>();
    for (const b of pasted.bonds) for (const id of [b.fromAtomId, b.toAtomId]) degree.set(id, (degree.get(id) ?? 0) + 1);
    const wedged = new Set(pasted.bonds.filter(b => b.display?.bondStyle).flatMap(b => [b.fromAtomId, b.toAtomId]));
    const query = pasted.bonds.find(b => b.order === "single" && !b.display?.bondStyle && [b.fromAtomId, b.toAtomId].every(id =>
      degree.get(id) === 2 && !wedged.has(id) && pasted.atoms.find(a => a.id === id)!.element === "C"))!;
    const steroid = scuff({ ...pasted, id: "steroid", bonds: pasted.bonds.map(b => b.id === query.id ? { ...b, order: "unknown" as const } : b) });
    document.pages[0]!.objects.push(steroid);
    document.selection = { pageId: document.pages[0]!.id, objectIds: [steroid.id] };
    await render(document);
    const before = current();

    await cleanUp();
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(status()).toBe(`Clean Up skipped the ${steroid.atoms.length}-atom structure: ${queryUnchecked(steroid)}.`);
    }, { timeout: 15_000 });
    expect(current()).toEqual(before);
    expect(canUndo()).toBe("false");
  }, 30_000);

  /** Cl/C(F)=C(/Br)I drawn as reported: C(Cl,F)'s two substituents on one side of its double bond. */
  function disputedAlkene(document: ChemDraftDocument): MoleculeObject {
    const pasted = molecule(document, "Cl/C(F)=C(/Br)I", 220);
    const element = (symbol: string) => pasted.atoms.find(a => a.element === symbol)!.id;
    const bonded = (id: string) => pasted.bonds.flatMap(b => b.fromAtomId === id ? [b.toAtomId] : b.toAtomId === id ? [b.fromAtomId] : []);
    const [chlorinated] = bonded(element("Cl")), [brominated] = bonded(element("Br"));
    const at = new Map<string, [number, number]>([[element("Cl"), [268.04, 304.17]], [chlorinated!, [302.34, 311.14]], [element("F"), [282.88, 271.16]],
      [brominated!, [319.09, 287.93]], [element("Br"), [330.79, 266.39]], [element("I"), [318.77, 330.02]]]);
    return { ...pasted, id: "alkene", atoms: pasted.atoms.map(a => ({ ...a, x: at.get(a.id)![0], y: at.get(a.id)![1] })) };
  }

  it("keeps an alkene whose drawing OpenChemLib and Copy As SMILES read differently, naming the double bond", async () => {
    const document = createEmptyDocument();
    const alkene = disputedAlkene(document);
    const carbons = alkene.atoms.flatMap((a, i) => a.element === "C" ? [`C${i + 1}`] : []);
    document.pages[0]!.objects.push(alkene);
    document.selection = { pageId: document.pages[0]!.id, objectIds: [alkene.id] };
    await render(document);
    const before = current();

    await cleanUp();
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(status()).toBe(`Clean Up left C2BrClFI unchanged: it would reverse the E/Z geometry of its ${carbons.join("=")} double bond.`);
    }, { timeout: 10_000 });
    expect(current()).toEqual(before);
    expect(canUndo()).toBe("false");
  }, 20_000);

  it("names a structure it kept for its layout beside one it cleaned", async () => {
    const document = createEmptyDocument();
    const crowded = scuff({ ...molecule(document, "CC(C)(C)c1ccccc1C(C)(C)C", 220), id: "crowded" });
    const ethanol = scuff({ ...molecule(document, "CCO", 520), id: "ethanol" });
    document.pages[0]!.objects.push(crowded, ethanol);
    document.selection = { pageId: document.pages[0]!.id, objectIds: [crowded.id, ethanol.id] };
    await render(document);

    await cleanUp();
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(status()).toBe("Cleaned up selected structures — Clean Up left C14H22 unchanged: tidying it would have put atoms on top of each other or on bonds.");
    }, { timeout: 10_000 });
    expect(objects().find(object => object.id === crowded.id)!.atoms).toEqual(crowded.atoms);
    expect(objects().find(object => object.id === ethanol.id)!.atoms).not.toEqual(ethanol.atoms);
    expect(canUndo()).toBe("true");
  }, 20_000);

  it("tells two isomers of one formula apart when it keeps one of them", async () => {
    // Ortho- and para-di-tert-butylbenzene are both C14H22: the status says which one was kept.
    const document = createEmptyDocument();
    const ortho = scuff({ ...molecule(document, "CC(C)(C)c1ccccc1C(C)(C)C", 220), id: "ortho" });
    const para = scuff({ ...molecule(document, "CC(C)(C)c1ccc(cc1)C(C)(C)C", 560), id: "para" });
    document.pages[0]!.objects.push(ortho, para);
    document.selection = { pageId: document.pages[0]!.id, objectIds: [ortho.id, para.id] };
    await render(document);

    await cleanUp();
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(status()).toBe("Cleaned up selected structures — Clean Up left the leftmost C14H22 unchanged: tidying it would have put atoms on top of each other or on bonds.");
    }, { timeout: 10_000 });
    expect(objects().find(object => object.id === ortho.id)!.atoms).toEqual(ortho.atoms);
    expect(objects().find(object => object.id === para.id)!.atoms).not.toEqual(para.atoms);
  }, 20_000);

  // The reviewed drawings (2026-12-01), placed exactly as reported. Each one's Copy As SMILES
  // changed silently under the OpenChemLib-and-geometry guard; through the command, Clean Up
  // keeps the drawing and names what would change, or (case 4) cleans it with its SMILES intact.
  /** Clean Up one drawn molecule through the command; the status it settles on. */
  async function cleanUpAlone(drawn: MoleculeObject, expected: string) {
    const document = createEmptyDocument();
    document.pages[0]!.objects.push(drawn);
    document.selection = { pageId: document.pages[0]!.id, objectIds: [drawn.id] };
    await render(document);
    const before = current();
    await cleanUp();
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(status()).toBe(expected);
    }, { timeout: 10_000 });
    return before;
  }
  async function expectKept(drawn: MoleculeObject, smiles: string, expected: string) {
    expect(await exported(drawn)).toBe(smiles);
    const before = await cleanUpAlone(drawn, expected);
    expect(current()).toEqual(before);
    expect(canUndo()).toBe("false");
    expect(await exported(objects()[0]!)).toBe(smiles);
  }
  const INVERTED_CENTER = { F: [329, 274], C: [256, 330], Cl: [266, 263], Br: [336, 319], I: [261, 295] } as const;
  const CLEANABLE_CENTER = { F: [342, 287], C: [288, 284], Cl: [280, 343], Br: [281, 318], I: [289, 329] } as const;

  it("1. keeps [H]/N=C(/F)Br, naming its N=C double bond", async () => {
    // The desktop SMILES paste (RDKit's depiction) keeps the drawn hydrogen; OpenChemLib's drops it.
    const pasted = createSmilesMolecule(createEmptyDocument(), { x: 220, y: 250 },
      pastedStructureDepictionFromMolfile(await generateSmiles2DMolfile("[H]/N=C(/F)Br")), "[H]/N=C(/F)Br");
    expect(pasted.atoms.map(a => a.element)).toEqual(["H", "N", "C", "F", "Br"]);
    const drawn = placedByElement(pasted, "imine", { H: [253, 254], N: [250, 304], C: [271, 301], F: [339, 289], Br: [341, 258] });
    await expectKept(drawn, "[H]/N=C(/F)Br", "Clean Up left CHBrFN unchanged: it would reverse the E/Z geometry of its N2=C3 double bond.");
  }, 20_000);

  it("2. keeps F[C@@](Cl)(Br)I drawn with C-F hashed and C-Cl wedged, naming the stereocenter", async () => {
    const pasted = molecule(createEmptyDocument(), "F[C@@](Cl)(Br)I", 220);
    const drawn = placedByElement(pasted, "center", INVERTED_CENTER, "C", { F: "hashed", Cl: "wedge" });
    await expectKept(drawn, "F[C@@](Cl)(Br)I", `Clean Up left CBrClFI unchanged: it would invert the stereocenter at ${atomName(drawn, "C")}.`);
  }, 20_000);

  it("3. keeps a single-hash drawing from gaining a configuration it does not have", async () => {
    const pasted = molecule(createEmptyDocument(), "F[C@@](Cl)(Br)I", 220);
    const drawn = placedByElement(pasted, "center", INVERTED_CENTER, "C", { F: "hashed" });
    await expectKept(drawn, "FC(Cl)(Br)I", `Clean Up left CBrClFI unchanged: it would make ${atomName(drawn, "C")} a stereocenter it is not drawn as.`);
  }, 20_000);

  it("4. cleans the same center drawn where Clean Up keeps its configuration, without refusing it", async () => {
    const pasted = molecule(createEmptyDocument(), "F[C@@](Cl)(Br)I", 220);
    const drawn = placedByElement(pasted, "center", CLEANABLE_CENTER, "C", { F: "hashed", Cl: "wedge" });
    expect(await exported(drawn)).toBe("F[C@](Cl)(Br)I");
    await cleanUpAlone(drawn, "Cleaned up selected structure");
    expect(objects()[0]!.atoms).not.toEqual(drawn.atoms);
    expect(canUndo()).toBe("true");
    expect(await exported(objects()[0]!)).toBe("F[C@](Cl)(Br)I");
  }, 20_000);

  it("cleans stereo-free ethanol and records undo while the commit stereo engine is loading", async () => {
    const document = createEmptyDocument();
    const drawn = scuff(molecule(document, "CCO", 220));
    document.pages[0]!.objects.push(drawn);
    document.selection = { pageId: document.pages[0]!.id, objectIds: [drawn.id] };

    resetCommitStereoEngineForTests();
    let finishLoading!: (module: typeof ocl) => void;
    const pending = new Promise<typeof ocl>(resolve => { finishLoading = resolve; });
    const engine = loadCommitStereoEngine(() => pending);
    const layout = vi.spyOn(workflow, "cleanUpNativeMolecules2dGuarded");
    try {
      await render(document);
      const before = current();
      await cleanUp();
      await vi.waitFor(() => expect(layout).toHaveBeenCalledOnce(), { timeout: 10_000 });
      await act(async () => { await layout.mock.results[0]!.value; });

      expect(status()).toBe("Cleaned up selected structure");
      expect(objects()[0]!.atoms).not.toEqual(drawn.atoms);
      expect(canUndo()).toBe("true");
      await act(async () => window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "edit.undo" } })));
      expect(current()).toEqual(before);
    } finally {
      await act(async () => {
        finishLoading(ocl);
        await engine;
      });
    }
  }, 20_000);

  it.each(["initial load", "retry after failure"])("waits for the commit stereo engine (%s) before applying a layout that preserves stereo", async attempt => {
    const document = createEmptyDocument();
    const smiles = "F[C@](Cl)(Br)I";
    const drawn = placedByElement(molecule(document, smiles, 220), "center", CLEANABLE_CENTER, "C", { F: "hashed", Cl: "wedge" });
    document.pages[0]!.objects.push(drawn);
    document.selection = { pageId: document.pages[0]!.id, objectIds: [drawn.id] };

    resetCommitStereoEngineForTests();
    if (attempt === "retry after failure") {
      expect(await loadCommitStereoEngine(async () => { throw new Error("Transient OpenChemLib load failure"); })).toBeUndefined();
    }
    let finishLoading!: (module: typeof ocl) => void;
    const pending = new Promise<typeof ocl>(resolve => { finishLoading = resolve; });
    const engine = loadCommitStereoEngine(() => pending);
    const layout = vi.spyOn(workflow, "cleanUpNativeMolecules2dGuarded");
    try {
      await render(document);
      const before = current();
      await cleanUp();
      await vi.waitFor(() => expect(layout).toHaveBeenCalledOnce());
      await act(async () => {
        expect(await layout.mock.results[0]!.value).not.toBe(before);
      });
      expect(status()).toBe("Cleaning up selected structure…");
      expect(current()).toBe(before);
      expect(canUndo()).toBe("false");
    } finally {
      await act(async () => {
        finishLoading(ocl);
        await engine;
      });
    }

    expect(status()).toBe("Cleaned up selected structure");
    expect(objects()[0]!.atoms).not.toEqual(drawn.atoms);
    expect(canUndo()).toBe("true");
    expect(await exported(objects()[0]!)).toBe(smiles);
  }, 20_000);

  it("5. keeps trans-cyclooctene, naming its C1=C2 double bond", async () => {
    const drawn = { ...molecule(createEmptyDocument(), "C1=C/CCCCCC/1", 220), id: "cyclooctene" };
    const bond = drawn.bonds.find(b => b.order === "double")!;
    const [first, second] = [bond.fromAtomId, bond.toAtomId].map(id => drawn.atoms.findIndex(a => a.id === id) + 1).sort((a, b) => a - b);
    expect([first, second]).toEqual([1, 2]);
    await expectKept(drawn, "C1=C/CCCCCC/1", "Clean Up left C8H14 unchanged: it would reverse the E/Z geometry of its C1=C2 double bond.");
  }, 20_000);

  // Round 4 of the review (2026-12-01). Each of these committed silently: the first because its
  // canonical SMILES does not change, the other two because the command judged them on the drawn
  // graph, found no double bond that could carry E/Z, and cleaned them without reading them.
  it("6. keeps a mirrored meso compound whose two centers would both invert, naming both", async () => {
    const pasted = createSmilesMolecule(createEmptyDocument(), { x: 220, y: 250 },
      pastedStructureDepictionFromMolfile(await generateSmiles2DMolfile("C[C@H]1CCCC[C@H]1C")), "C[C@H]1CCCC[C@H]1C");
    const drawn = { ...pasted, id: "meso", atoms: pasted.atoms.map(a => ({ ...a, x: 600 - a.x })) };
    await expectKept(drawn, "C[C@@H]1CCCC[C@@H]1C",
      "Clean Up left C8H16 unchanged: it would invert the stereocenter at C2 and invert the stereocenter at C7.");
  }, 20_000);

  it("7. keeps C-C=CMeEt drawn in line, naming the double bond the abbreviation's atoms make stereo", async () => {
    const pasted = molecule(createEmptyDocument(), "CC=C", 220);
    expect(pasted.atoms.map(a => a.element)).toEqual(["C", "C", "C"]);
    const drawn: MoleculeObject = { ...pasted, id: "abbreviated",
      atoms: pasted.atoms.map((a, i) => ({ ...a, x: [220, 250, 275][i]!, y: 250, ...(i === 2 ? { element: "CMeEt", labelLiteral: true } : {}) })) };
    await expectKept(drawn, "CC=C(C)CC",
      "Clean Up left C6H12 with CMeEt unchanged: it would give its C2=CMeEt3 double bond an E/Z geometry it is not drawn with.");
  }, 20_000);

  it("8. keeps an eight-ring marked aromatic, whose export writes Kekule double bonds, naming the bonds", async () => {
    const pasted = molecule(createEmptyDocument(), "C1=CC=CC=CC=C1", 220);
    const r = 13 / Math.sin(Math.PI / 8);
    const octagon = (i: number) => [300 + r * Math.cos(i * Math.PI / 4), 300 + r * Math.sin(i * Math.PI / 4)] as const;
    // A regular octagon, except C2: three pixels right of and below C3's place.
    const drawn: MoleculeObject = { ...pasted, id: "octagon",
      bonds: pasted.bonds.map(({ stereo: _stereo, ...b }) => ({ ...b, order: "aromatic" as const })),
      atoms: pasted.atoms.map((a, i) => i === 1 ? { ...a, x: octagon(2)[0] + 3, y: octagon(2)[1] + 3 } : { ...a, x: octagon(i)[0], y: octagon(i)[1] }) };
    await expectKept(drawn, "C1=C\\C=C\\C=C\\C=C/1",
      "Clean Up left C8H8 unchanged: it would reverse the E/Z geometry of its C1=C2 double bond and reverse the E/Z geometry of its C3=C4 double bond.");
  }, 20_000);
  function disconnectedCenter(document: ChemDraftDocument, styles: Readonly<Record<string, "wedge" | "hashed">>): MoleculeObject {
    const carbonyl = molecule(document, "C=O", 150);
    const center = placedByElement(molecule(document, "FC(Cl)(Br)I", 260), "same-id", INVERTED_CENTER, "C", styles);
    return {
      ...center,
      structure: "C=O.FC(Cl)(Br)I",
      atoms: [...carbonyl.atoms.map(atom => ({ ...atom, id: `carbonyl-${atom.id}` })), ...center.atoms],
      bonds: [...carbonyl.bonds.map(bond => ({ ...bond, id: `carbonyl-${bond.id}`,
        fromAtomId: `carbonyl-${bond.fromAtomId}`, toAtomId: `carbonyl-${bond.toAtomId}` })), ...center.bonds]
    };
  }

  it.each([1, 2])("looks up, verifies, and commits the selected same-ID molecule on page %i", async pageNumber => {
    const document = createEmptyDocument();
    const plain = disconnectedCenter(document, {});
    const wedged = disconnectedCenter(document, { F: "hashed", Cl: "wedge" });
    document.pages[0]!.objects.push(plain);
    document.pages.push({ ...document.pages[0]!, id: "page-2", objects: [wedged] });
    const selectedPage = document.pages[pageNumber - 1]!;
    document.selection = { pageId: selectedPage.id, objectIds: [plain.id] };

    expect(await exported(plain)).toBe("C=O.FC(Cl)(Br)I");
    expect(await exported(wedged)).toBe("C=O.F[C@@](Cl)(Br)I");
    await render(document);
    const onPage = (index: number) => current().pages[index]!.objects[0] as MoleculeObject;
    const before = [onPage(0), onPage(1)];

    await cleanUp();
    const fluorine = wedged.atoms.find(atom => atom.element === "F")!;
    const centerId = wedged.bonds.find(bond => bond.toAtomId === fluorine.id)!.fromAtomId;
    const centerName = `C${wedged.atoms.findIndex(atom => atom.id === centerId) + 1}`;
    await vi.waitFor(async () => {
      await act(async () => {});
      if (pageNumber === 1) expect(status()).toBe("Cleaned up selected structure");
      else expect(status()).toContain(`unchanged: it would invert the stereocenter at ${centerName}.`);
    }, { timeout: 10_000 });

    if (pageNumber === 1) expect(onPage(0).atoms).not.toEqual(before[0]!.atoms);
    else expect(onPage(0)).toEqual(before[0]);
    expect(onPage(1)).toEqual(before[1]);
    expect(canUndo()).toBe(pageNumber === 1 ? "true" : "false");
    expect(await exported(onPage(0))).toBe("C=O.FC(Cl)(Br)I");
    expect(await exported(onPage(1))).toBe("C=O.F[C@@](Cl)(Br)I");
  }, 20_000);

  it.each(["hashed", "wedge"] as const)("refuses a type-8 bond drawn %s", async style => {
    const document = createEmptyDocument();
    const center = disconnectedCenter(document, { F: style });
    const drawn: MoleculeObject = { ...center,
      bonds: center.bonds.map(bond => bond.display?.bondStyle === style ? { ...bond, order: "unknown" } : bond) };
    const queryIndex = drawn.bonds.findIndex(bond => bond.order === "unknown");
    expect(drawn.bonds[queryIndex]?.display?.bondStyle).toBe(style);
    const molblock = moleculeToMolfileV2000(drawn, { unknownBondOrders: "any", kekuleBondOrders: new Map() }).contents;
    expect(molblock.split("\n")[4 + drawn.atoms.length + queryIndex]?.slice(6, 9)).toBe("  8");
    document.pages[0]!.objects.push(drawn);
    document.selection = { pageId: document.pages[0]!.id, objectIds: [drawn.id] };
    await render(document);
    const before = current();

    await cleanUp();
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(status()).toBe(`Clean Up skipped the 7-atom structure: ${queryUnchecked(drawn)}.`);
    }, { timeout: 10_000 });
    expect(current()).toEqual(before);
    expect(canUndo()).toBe("false");
  }, 20_000);

});
