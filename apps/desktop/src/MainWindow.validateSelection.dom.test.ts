// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyPatch, type BracketObject, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import type { ChemistryAdapter, ChemistryStructureInput, StructureAnalysisResult } from "@chemdraft/chemistry-adapter";
import {
  RDKIT_ENGINE_FAILURE_MESSAGE,
  RdkitEngineFailureError,
  RdkitEngineLoadError,
  RdkitStructureTooLargeError
} from "@chemdraft/rdkit-adapter";
import { MainWindow } from "./MainWindow";
import { createPhase4Document, insertNativeTemplateMolecule } from "./documentWorkflow";
import { ENGINE_LOAD_FAILED_SENTENCE } from "./engineFailureStatus";
import { VALIDATION_RESULT_WINDOW_ID } from "./plugins/panelBridge";
import { commitUserEditForTests } from "./testing/userEditCommit";
import { deferred } from "./testSupport/deferred";
import { installDomRdkitLoader } from "./testSupport/rdkitIdentity";
import { expectHistory, readState, withSessionHost } from "./testSupport/sessionAssertions";
import type { SessionHost } from "./testSupport/sessionDrivers";
import { DOM_COMMAND_EVENT } from "./window-manager";

// Validate's analysis is held until each test settles it, as a result or as a rejection; the Validation
// Result window is a desktop window, so the desktop runtime is on and the window bridge records what it shows.
const analysis = vi.hoisted(() => ({
  pending: [] as Array<{ input: unknown; resolve: (result: unknown) => void; reject: (error: unknown) => void }>,
  /** The real adapter, for the tests that settle Validate with what the engine actually returns. */
  real: undefined as undefined | (() => ChemistryAdapter)
}));
// The native SMILES writer Validate runs before the engine; a test can make it throw, as it does when
// it recurses past the JavaScript stack on a very deep graph.
const nativeSmiles = vi.hoisted(() => ({ throwNext: undefined as unknown }));
vi.mock("@chemdraft/document-workflow-core", async original => {
  const actual = await original<typeof import("@chemdraft/document-workflow-core")>();
  return {
    ...actual,
    tryNativeSingleBondGraphSmiles: (...args: Parameters<typeof actual.tryNativeSingleBondGraphSmiles>) => {
      const error = nativeSmiles.throwNext;
      if (error !== undefined) {
        nativeSmiles.throwNext = undefined;
        throw error;
      }
      return actual.tryNativeSingleBondGraphSmiles(...args);
    }
  };
});
const panels = vi.hoisted(() => ({ open: vi.fn(async (_request: unknown) => undefined), publish: vi.fn(async (_payload: unknown) => undefined) }));
const loader = vi.hoisted(() => ({ register: vi.fn() }));
vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: loader.register }));
vi.mock("@chemdraft/rdkit-adapter/adapter", async original => {
  const actual = await original<typeof import("@chemdraft/rdkit-adapter/adapter")>();
  analysis.real = actual.createRdkitAdapter;
  return {
    ...actual,
    createRdkitAdapter: () => new Proxy(actual.createRdkitAdapter(), {
      get(target, key, receiver) {
        if (key !== "analyzeStructure") return Reflect.get(target, key, receiver) as unknown;
        return (input: unknown) => new Promise((resolve, reject) => { analysis.pending.push({ input, resolve, reject }); });
      }
    })
  };
});
// With the desktop runtime on, MainWindow reconciles its native toolset windows at startup. Its window
// list must be mocked too: unmocked, it has no Tauri to call and rejects, so the reconcile retries (3
// attempts, 200 ms apart) and then posts "Native toolset windows unavailable" over whatever the status
// line says ~0.4 s after mount, which on a slow host is a later Validate's result.
vi.mock("./window-manager", async original => ({ ...await original<typeof import("./window-manager")>(),
  isDesktopRuntime: () => true, listToolsetWindowStates: async () => [],
  openToolsetWindow: vi.fn(async () => ({ open: true })) }));
vi.mock("./plugins/panelBridge", async original => ({ ...await original<typeof import("./plugins/panelBridge")>(),
  openPluginPanelWindow: panels.open, broadcastAnalysisWindowSnapshot: panels.publish }));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class TestResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

describe("Validate Selected Structure", () => {
  let container: HTMLDivElement;
  let root: Root;
  let originalResizeObserver: typeof ResizeObserver | undefined;

  beforeEach(() => {
    originalResizeObserver = globalThis.ResizeObserver;
    globalThis.ResizeObserver = TestResizeObserver as unknown as typeof ResizeObserver;
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => { root.unmount(); });
    container.remove();
    if (originalResizeObserver) {
      globalThis.ResizeObserver = originalResizeObserver;
    } else {
      Reflect.deleteProperty(globalThis, "ResizeObserver");
    }
  });

  function documentWithUnknownBond(): { document: ChemDraftDocument; bondId: string } {
    const withMolecule = insertNativeTemplateMolecule(
      createPhase4Document("Validate unknown bond"),
      { x: 300, y: 300 },
      "cyclohexane"
    );
    const page = withMolecule.pages[0];
    const molecule = page?.objects[0];
    if (molecule?.type !== "molecule") {
      throw new Error("Expected a selected molecule.");
    }
    const bond = molecule.bonds[0];
    if (!bond) {
      throw new Error("Expected a molecule bond.");
    }
    const document: ChemDraftDocument = {
      ...withMolecule,
      pages: withMolecule.pages.map((currentPage) => currentPage.id === page.id
        ? {
            ...currentPage,
            objects: currentPage.objects.map((object) => object.id === molecule.id
              ? {
                  ...molecule,
                  bonds: molecule.bonds.map((currentBond) => currentBond.id === bond.id
                    ? { ...currentBond, order: "unknown" }
                    : currentBond)
                }
              : object)
          }
        : currentPage)
    };
    return { document, bondId: bond.id };
  }

  async function renderMainWindow(initialDocument: ChemDraftDocument) {
    await act(async () => {
      root.render(createElement(MainWindow, {
        initialActiveToolCommandId: "tool.select",
        initialCrosshairsVisible: false,
        initialDocument,
        initialPaletteMode: "hidden",
        initialRulersVisible: false,
        nativePalette: true
      }));
    });
    await act(async () => { await Promise.resolve(); });
  }

  it("names the unknown-order bond instead of sending it to the chemistry engine", async () => {
    const { document, bondId } = documentWithUnknownBond();
    await renderMainWindow(document);

    await act(async () => {
      window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, {
        detail: { commandId: "chemistry.validateSelection" }
      }));
      await Promise.resolve();
    });

    expect(container.querySelector('[role="status"]')?.textContent).toBe(
      `Cannot write SMILES: bond ${bondId} has an unknown bond order.`
    );
  });
});

const RAW_ENGINE_WORDING = /WebAssembly|call_indirect|out of bounds|table index|\[object/i;
const DISCARDED = "Validation result discarded: the drawing changed while it was running. Run it again.";

function validResult(input: ChemistryStructureInput): StructureAnalysisResult {
  return {
    input,
    validation: { valid: true, errors: [], warnings: [] },
    properties: { formula: "C6H12-sentinel", averageMass: 84.162, exactMass: 84.0939, totalCharge: 0, atomCount: 6, bondCount: 6,
      stereochemistry: [] },
    warnings: []
  };
}

function molecules(document: ChemDraftDocument): MoleculeObject[] {
  return document.pages.flatMap(page => page.objects.filter((object): object is MoleculeObject => object.type === "molecule"));
}

/** A selected cyclohexane, the structure every Validate below reads. */
function selectedCyclohexane(): { document: ChemDraftDocument; moleculeId: string } {
  const document = insertNativeTemplateMolecule(createPhase4Document("Validate engine failure"), { x: 300, y: 300 }, "cyclohexane");
  const moleculeId = molecules(document)[0]!.id;
  expect(document.selection.objectIds[0]).toBe(moleculeId);
  return { document, moleculeId };
}

async function settle(host: SessionHost) {
  for (let round = 0; round < 5; round += 1) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  }
  await host.flushFrames();
}

/** Starts Validate and returns once its analysis is waiting, with the means to settle it either way. */
async function startValidation(host: SessionHost) {
  const waiting = analysis.pending.length;
  await host.command("chemistry.validateSelection");
  for (let round = 0; round < 50 && analysis.pending.length === waiting; round += 1) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  }
  expect(analysis.pending).toHaveLength(waiting + 1);
  const call = analysis.pending[waiting]!;
  const finish = async (settleCall: () => void) => {
    const done = deferred<void>();
    await act(async () => {
      settleCall();
      setTimeout(() => done.resolve(), 0);
      await done.promise;
    });
    await settle(host);
  };
  return {
    succeed: () => finish(() => call.resolve(validResult(call.input as ChemistryStructureInput))),
    fail: (error: unknown) => finish(() => call.reject(error)),
    /** Settles with what `outcome` (a real adapter call) gave: its result, or its rejection. */
    settleWith: async (outcome: Promise<StructureAnalysisResult>) => {
      const settled = await outcome.then(result => ({ result }), (error: unknown) => ({ error }));
      await finish(() => "error" in settled ? call.reject(settled.error) : call.resolve(settled.result));
    }
  };
}

/** Every report the Validation Result window was given, oldest first, as JSON text. */
function validationReports(): string[] {
  return panels.publish.mock.calls
    .map(([payload]) => payload as { panelId: string; content: { kind: string; report: unknown } })
    .filter(payload => payload.panelId === VALIDATION_RESULT_WINDOW_ID)
    .map(payload => JSON.stringify(payload.content.report));
}

function validationWindowOpens(): unknown[] {
  return panels.open.mock.calls.map(([request]) => request as { panelId: string })
    .filter(request => request.panelId === VALIDATION_RESULT_WINDOW_ID);
}

function engineFailure(): RdkitEngineFailureError {
  return new RdkitEngineFailureError(new WebAssembly.RuntimeError("table index is out of bounds"), "get_smiles");
}

describe.each(["macos", "windows"] as const)("Validate when the chemistry engine fails (%s)", platform => {
  beforeEach(() => {
    analysis.pending.length = 0;
    panels.open.mockClear();
    panels.publish.mockClear();
    loader.register.mockReset();
  });

  it("replaces the previous result with \"not checked\", writes nothing, and the next Validate succeeds", async () => {
    const { document, moleculeId } = selectedCyclohexane();
    await withSessionHost({ document, platform }, async host => {
      // A successful Validate first: its result is shown and written, as one Undo entry.
      await (await startValidation(host)).succeed();
      const validated = readState(host);
      expect(validationReports()).toHaveLength(1);
      expect(validationReports()[0]).toContain("C6H12-sentinel");
      expect(molecules(validated.document)[0]!.chemistry?.formula).toBe("C6H12-sentinel");
      await expectHistory(host, { past: 1, future: 0 });

      // The engine fails on the next Validate.
      await (await startValidation(host)).fail(engineFailure());
      const failed = readState(host);
      expect(failed.status).toBe(RDKIT_ENGINE_FAILURE_MESSAGE);
      expect(failed.status).not.toMatch(RAW_ENGINE_WORDING);
      const reports = validationReports();
      expect(reports).toHaveLength(2);
      const shown = reports[1]!;
      expect(shown).toContain("Not checked");
      expect(shown).toContain(`This structure was not checked. ${RDKIT_ENGINE_FAILURE_MESSAGE}`);
      expect(shown).not.toMatch(/Invalid|C6H12-sentinel|84\.162|84\.0939/);
      expect(shown).not.toMatch(RAW_ENGINE_WORDING);
      // The window opens exactly as a normal Validate opens it.
      const opens = validationWindowOpens();
      expect(opens).toHaveLength(2);
      expect(opens[1]).toEqual(opens[0]);
      // Nothing written: the document, its changed mark and its history are as the successful Validate left them.
      expect(failed.document).toEqual(validated.document);
      expect(failed.dirty).toBe(validated.dirty);
      await expectHistory(host, { past: 1, future: 0 });
      expect(molecules(failed.document).find(molecule => molecule.id === moleculeId)?.chemistry?.formula).toBe("C6H12-sentinel");

      // The engine replaced itself: the next Validate is checked and shown as usual.
      await host.command("edit.undo");
      await settle(host);
      await (await startValidation(host)).succeed();
      const again = readState(host);
      expect(validationReports().at(-1)).toContain("Valid");
      expect(validationReports().at(-1)).toContain("C6H12-sentinel");
      expect(again.status).toBe("Validated C6H12-sentinel, avg mass 84.162");
      expect(molecules(again.document)[0]!.chemistry?.formula).toBe("C6H12-sentinel");
    });
  });

  it("shows \"not checked\" for an engine that could not load, and writes nothing", async () => {
    const { document } = selectedCyclohexane();
    await withSessionHost({ document, platform }, async host => {
      const before = readState(host);
      await (await startValidation(host)).fail(new RdkitEngineLoadError("its file is not a WebAssembly binary."));
      const after = readState(host);
      expect(after.status).toBe(ENGINE_LOAD_FAILED_SENTENCE);
      expect(validationReports()).toHaveLength(1);
      expect(validationReports()[0]).toContain(`This structure was not checked. ${ENGINE_LOAD_FAILED_SENTENCE}`);
      expect(validationReports()[0]).not.toMatch(/Invalid/);
      expect(validationReports()[0]).not.toMatch(RAW_ENGINE_WORDING);
      expect(after.document).toEqual(before.document);
      expect(after.dirty).toBe(before.dirty);
      await expectHistory(host, { past: 0, future: 0 });

      // The loader itself failing (before any analysis starts) is the same "not checked".
      loader.register.mockImplementationOnce(() => { throw new Error("The chemistry engine file could not be read."); });
      await host.command("chemistry.validateSelection");
      await settle(host);
      expect(readState(host).status).toBe("Validation unavailable: The chemistry engine file could not be read.");
      expect(validationReports()).toHaveLength(2);
      expect(validationReports()[1]).toContain("This structure was not checked. The chemistry engine file could not be read.");
      expect(readState(host).document).toEqual(before.document);
      await expectHistory(host, { past: 0, future: 0 });
    });
  });

  it("shows a structure refused for size as \"not checked\", not Invalid", async () => {
    const { document } = selectedCyclohexane();
    await withSessionHost({ document, platform }, async host => {
      const before = readState(host);
      const refusal = new RdkitStructureTooLargeError("SMILES", 3001, 2100);
      await (await startValidation(host)).fail(refusal);
      expect(readState(host).status).toBe(refusal.message);
      expect(validationReports()).toEqual([expect.stringContaining(`This structure was not checked. ${refusal.message}`)]);
      expect(validationReports()[0]).not.toMatch(/Invalid/);
      expect(readState(host).document).toEqual(before.document);
      await expectHistory(host, { past: 0, future: 0 });
    });
  });

  /** Validates the selected cyclohexane successfully: its result is shown and written, as one Undo entry. */
  async function validateSuccessfully(host: SessionHost) {
    await (await startValidation(host)).succeed();
    expect(validationReports().at(-1)).toContain("C6H12-sentinel");
    return readState(host);
  }

  /** Commits `change` to the selected molecule as an ordinary user edit. */
  async function edit(host: SessionHost, moleculeId: string, change: (molecule: MoleculeObject) => Partial<MoleculeObject>) {
    const molecule = molecules(host.document()).find(candidate => candidate.id === moleculeId)!;
    let committed = false;
    await act(async () => {
      committed = commitUserEditForTests(applyPatch(host.document(), { op: "updateObject", objectId: moleculeId,
        changes: change(molecule) }), "Edit");
    });
    expect(committed).toBe(true);
    await settle(host);
  }

  /** The last report replaced the successful one: "not checked" with `reason`, no earlier numbers. */
  function expectNotChecked(reason: string, reports: number) {
    expect(validationReports()).toHaveLength(reports);
    const shown = validationReports().at(-1)!;
    expect(shown).toContain("Not checked");
    expect(shown).toContain(`This structure was not checked. ${reason}`);
    expect(shown).not.toMatch(/Invalid|C6H12-sentinel|84\.162|84\.0939/);
    expect(shown).not.toMatch(RAW_ENGINE_WORDING);
  }

  it("replaces an earlier result when the next structure is refused for an unknown bond, and writes nothing", async () => {
    const { document, moleculeId } = selectedCyclohexane();
    await withSessionHost({ document, platform }, async host => {
      await validateSuccessfully(host);
      await edit(host, moleculeId, molecule => ({
        bonds: molecule.bonds.map((bond, index) => index === 0 ? { ...bond, order: "unknown" } : bond)
      }));
      // The edit to the validated molecule already put the window out of date (validation-window-keeps-result-
      // on-tab-switch): the earlier result no longer stands as current before Validate runs again.
      expect(validationReports()).toHaveLength(2);
      expect(validationReports()[1]).toContain("Not checked (out of date)");
      expect(validationReports()[1]).not.toMatch(/C6H12-sentinel|84\.162|84\.0939/);
      const before = readState(host);
      const bondId = molecules(before.document).find(molecule => molecule.id === moleculeId)!.bonds[0]!.id;
      const refusal = `Cannot write SMILES: bond ${bondId} has an unknown bond order.`;

      await host.command("chemistry.validateSelection");
      await settle(host);

      expect(readState(host).status).toBe(refusal);
      expectNotChecked(refusal, 3);
      expect(analysis.pending).toHaveLength(1); // the engine was never asked
      expect(readState(host).document).toEqual(before.document);
      await expectHistory(host, { past: 2, future: 0 });
    });
  });

  it("replaces an earlier result when the next structure is refused as a repeat unit, and writes nothing", async () => {
    const { document, moleculeId } = selectedCyclohexane();
    await withSessionHost({ document, platform }, async host => {
      await validateSuccessfully(host);
      const molecule = molecules(host.document()).find(candidate => candidate.id === moleculeId)!;
      const open: BracketObject = { id: "unit_open", type: "bracket", bracketKind: "square", side: "open",
        pairId: "unit_pair", repeatUnit: true, bracketUsage: "sru", containedObjectIds: [moleculeId],
        x: molecule.x - 20, y: molecule.y - 10, width: 10, height: molecule.height + 20, rotation: 0, style: {} };
      const close: BracketObject = { ...open, id: "unit_close", side: "close", x: molecule.x + molecule.width + 10, label: "n" };
      const pageId = host.document().pages[0]!.id;
      let committed = false;
      await act(async () => {
        committed = commitUserEditForTests(applyPatch(host.document(), { op: "batch", patches: [
          ...[open, close].map(object => ({ op: "addObject" as const, pageId, object })),
          { op: "setSelection", pageId, objectIds: [moleculeId] }
        ] }), "Add brackets");
      });
      expect(committed).toBe(true);
      await settle(host);
      // Adding brackets on the validated molecule's page already put the window out of date (validation-window-
      // keeps-result-on-tab-switch): a bracket can change what the result describes.
      expect(validationReports()).toHaveLength(2);
      expect(validationReports()[1]).toContain("Not checked (out of date)");
      const before = readState(host);

      await host.command("chemistry.validateSelection");
      await settle(host);

      const status = readState(host).status;
      expect(status).toContain(`Molecule ${moleculeId} is inside a repeat unit n`);
      expectNotChecked(status, 3);
      expect(analysis.pending).toHaveLength(1);
      expect(readState(host).document).toEqual(before.document);
      await expectHistory(host, { past: 2, future: 0 });
    });
  });

  it("shows \"not checked\" in plain words when preparing the structure throws, and writes nothing", async () => {
    const { document } = selectedCyclohexane();
    await withSessionHost({ document, platform }, async host => {
      const validated = await validateSuccessfully(host);
      const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        nativeSmiles.throwNext = new RangeError("Maximum call stack size exceeded");
        await host.command("chemistry.validateSelection");
        await settle(host);
      } finally { consoleError.mockRestore(); }

      const sentence = "This structure could not be prepared for checking. Nothing was changed.";
      expect(readState(host).status).toBe(sentence);
      expectNotChecked(sentence, 2);
      expect(validationReports().at(-1)).not.toContain("Maximum call stack");
      expect(analysis.pending).toHaveLength(1);
      expect(readState(host).document).toEqual(validated.document);
      await expectHistory(host, { past: 1, future: 0 });
    });
  });

  it("keeps the \"result discarded\" status when the drawing changed while a failing Validate ran", async () => {
    const { document, moleculeId } = selectedCyclohexane();
    await withSessionHost({ document, platform }, async host => {
      const validation = await startValidation(host);
      const molecule = molecules(host.document()).find(candidate => candidate.id === moleculeId)!;
      let committed = false;
      await act(async () => {
        committed = commitUserEditForTests(applyPatch(host.document(), { op: "moveObject", objectId: moleculeId,
          x: molecule.x + 40, y: molecule.y }), "Move");
      });
      expect(committed).toBe(true);
      const edited = readState(host);

      await validation.fail(engineFailure());

      const after = readState(host);
      expect(after.status).toBe(DISCARDED);
      expect(validationReports()).toEqual([]);
      expect(after.document).toEqual(edited.document);
      await expectHistory(host, { past: 1, future: 0 });
    });
  });
});

describe("Validate with the real adapter's answer for a structure above its size limit", () => {
  beforeEach(() => {
    analysis.pending.length = 0;
    panels.open.mockClear();
    panels.publish.mockClear();
    installDomRdkitLoader();
  });

  it("is \"not checked\" with the size sentence, never Valid, and writes nothing", async () => {
    const { document } = selectedCyclohexane();
    await withSessionHost({ document, platform: "macos" }, async host => {
      const validated = await validateSuccessfully();
      // What the real adapter gives Validate for a 2,200-carbon chain: one of its writers is over the
      // measured chain limit, so the structure was not fully checked.
      const validation = await startValidation(host);
      await validation.settleWith(analysis.real!().analyzeStructure({ format: "smiles", value: "C".repeat(2_200) }));

      const sizeSentence = new RdkitStructureTooLargeError("SMILES", 2_200, 2_100).message;
      const after = readState(host);
      expect(after.status).toBe(sizeSentence);
      const shown = validationReports().at(-1)!;
      expect(validationReports()).toHaveLength(2);
      expect(shown).toContain(`This structure was not checked. ${sizeSentence}`);
      expect(shown).not.toMatch(/"Valid"|Invalid|C2200/);
      expect(after.document).toEqual(validated.document);
      await expectHistory(host, { past: 1, future: 0 });

      async function validateSuccessfully() {
        await (await startValidation(host)).succeed();
        return readState(host);
      }
    });
  }, 60_000);
});
