// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { depictSmiles2D, ensureOclResources, UnrequestedSmilesHydrogenError, UnrequestedSmilesRadicalError } from "@chemdraft/ocl-adapter";
import * as ocl from "@chemdraft/ocl-adapter";
import * as workflow from "@chemdraft/document-workflow-core";
import { generateSmiles2DMolfile } from "@chemdraft/rdkit-adapter";
import { getAssistantHistoryPort } from "./assistant/historyPort";
import { MainWindow } from "./MainWindow";
import { createPhase4Document, pastedStructureDepictionFromMolfile } from "./documentWorkflow";
import * as depictionClient from "./depiction2d/client";
import { depictInWorker } from "./depiction2d/depict";
import * as smilesIdentity from "./smilesPasteIdentity";
import { installDomRdkitLoader } from "./testSupport/rdkitIdentity";
import { inspectStructureOffThread } from "./depiction2d/identityClient";
import { IdentityWorkerUnavailableError } from "./depiction2d/identityWorkerClient";
import type { StructureInspector } from "./depiction2d/identityProtocol";

// Exercise the OCL depiction fallback with a real RDKit identity inspector.
vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("@chemdraft/rdkit-adapter", async original => ({
  ...await original<typeof import("@chemdraft/rdkit-adapter")>(),
  generateSmiles2DMolfile: vi.fn().mockRejectedValue(new Error("WASM unavailable"))
}));
vi.mock("@chemdraft/document-workflow-core", async original => ({
  ...await original<typeof import("@chemdraft/document-workflow-core")>()
}));
vi.mock("./depiction2d/identityClient", () => ({ inspectStructureOffThread: vi.fn() }));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class TestResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

describe("MainWindow SMILES paste", () => {
  let container: HTMLDivElement;
  let root: Root;
  let realInspector: StructureInspector;

  beforeAll(async () => {
    installDomRdkitLoader();
    await ensureOclResources();
    const actual = await vi.importActual<typeof import("./depiction2d/identityClient")>(
      "./depiction2d/identityClient");
    realInspector = actual.inspectStructureOffThread;
    expect((await realInspector("smiles", "C")).valid).toBe(true);
  }, 20_000);

  beforeEach(async () => {
    vi.mocked(inspectStructureOffThread).mockReset().mockImplementation(realInspector);
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    const drawing = createPhase4Document("SMILES paste");
    drawing.styles.drawing = { ...workflow.documentDrawingDefaults(drawing).drawing, bondLengthPx: 34, bondStrokeWidthPx: 2.4 };
    await act(async () => {
      root.render(createElement(MainWindow, {
        initialActiveToolCommandId: "tool.select",
        initialCrosshairsVisible: false,
        initialDocument: drawing,
        initialPaletteMode: "hidden",
        initialRulersVisible: false,
        nativePalette: true
      }));
    });
  });

  afterEach(() => {
    act(() => { root.unmount(); });
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function dispatchPaste(text: string, type = "text/plain") {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", {
      value: { types: [type], getData: (requested: string) => requested === type ? text : "" }
    });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  }

  async function paste(
    text: string, type = "text/plain", statusNeedle = new UnrequestedSmilesRadicalError("n1cccc1").message,
    timeout = 15_000
  ) {
    await act(async () => { dispatchPaste(text, type); });
    await vi.waitFor(async () => {
      await act(async () => { await Promise.resolve(); });
      expect(container.querySelector('[role="status"]')?.textContent).toContain(statusNeedle);
    }, { timeout, interval: 50 });
    return container.querySelector('[role="status"]')?.textContent;
  }

  it("pastes beta-cyclodextrin once with the active document's style and bond length without coordinate generation", async () => {
    const template = workflow.resolveStructureTemplateName("beta-cyclodextrin")!;
    const before = getAssistantHistoryPort().read("initial")!;
    const defaults = workflow.documentDrawingDefaults(before);
    expect(defaults.bondLengthPx).toBe(34);
    expect(defaults.objectStyle.bondStrokeWidthPx).toBe(2.4);
    const construction = vi.spyOn(workflow, "structureTemplateMolecule");
    const unavailable = () => { throw new Error("Template paste must not generate coordinates"); };
    const oclDepiction = vi.spyOn(ocl, "depictSmiles2D").mockImplementation(unavailable);
    const workerDepiction = vi.spyOn(depictionClient, "depictSmilesOffThread").mockImplementation(unavailable);
    vi.mocked(generateSmiles2DMolfile).mockClear();

    await paste(template.smiles, "text/plain", "Used the β-Cyclodextrin template layout");

    const after = getAssistantHistoryPort().read("initial")!;
    expect(after.pages[0]!.objects).toHaveLength(1);
    const molecule = after.pages[0]!.objects[0]!;
    if (molecule.type !== "molecule") throw new Error("Expected template molecule");
    expect(molecule.style).toMatchObject(defaults.objectStyle);
    expect(molecule.style.source).toBe(`structure-template:${template.id}`);
    const atoms = new Map(molecule.atoms.map(atom => [atom.id, atom]));
    const lengths = molecule.bonds.map(bond => {
      const a = atoms.get(bond.fromAtomId)!, b = atoms.get(bond.toAtomId)!;
      return Math.hypot(a.x - b.x, a.y - b.y);
    });
    expect(lengths.reduce((sum, length) => sum + length, 0) / lengths.length).toBeCloseTo(defaults.bondLengthPx, 6);
    expect(after.selection.objectIds).toEqual([molecule.id]);
    expect(construction).toHaveBeenCalledOnce();
    expect(construction.mock.calls[0]![1].document).toBe(before);
    expect(oclDepiction).not.toHaveBeenCalled();
    expect(workerDepiction).not.toHaveBeenCalled();
    expect(generateSmiles2DMolfile).not.toHaveBeenCalled();
  }, 20_000);

  it.each(["CCO", "CCO\n"])("pastes %j as text promptly when worker RDKit cannot load", async text => {
    vi.mocked(inspectStructureOffThread).mockRejectedValueOnce(
      new IdentityWorkerUnavailableError("test WASM unavailable"));
    const status = await paste(text, "text/plain", "SMILES pasted as text:", 2_000);
    expect(status).toBe("SMILES pasted as text: the structure could not be verified because " +
      "the RDKit engine did not load: test WASM unavailable");
    expect(container.querySelectorAll(".molecule-object")).toHaveLength(0);
    expect(container.querySelectorAll(".text-object")).toHaveLength(1);
  });

  it.each(["N[Pt@SP1](N)(Cl)Cl", "N[Pt@SP1](N)(Cl)Cl\nOC(Cl)=[C@]=C(C)F"])(
    "keeps the text fallback when stereo inspection cannot load RDKit: %s", async text => {
      vi.mocked(inspectStructureOffThread).mockRejectedValue(
        new IdentityWorkerUnavailableError("test WASM unavailable"));
      const status = await paste(text, "text/plain", "test WASM unavailable", 2_000);
      expect(status).toContain("pasted as text");
      expect(container.querySelectorAll(".molecule-object")).toHaveLength(0);
      expect(container.querySelectorAll(".text-object")).toHaveLength(1);
    });

  it("pastes through the OpenChemLib fallback when the engine does not load and never says nothing was changed", async () => {
    // The depiction worker's own fallback path, with the loader's raw WebAssembly text as the load failure.
    const rawLoadFailure = "WebAssembly.instantiate(): expected magic word 00 61 73 6d, found 3c 21 44 4f @+0";
    vi.spyOn(depictionClient, "depictSmilesOffThread").mockImplementation((smiles, options) =>
      depictInWorker(smiles, generateSmiles2DMolfile, () => {}, { ...options, rdkitLoadFailure: rawLoadFailure }));

    const status = await paste("CCCCO", "text/plain", "Pasted SMILES structure");

    expect(status).toContain("Pasted SMILES structure — 5 atoms");
    expect(status).toContain("RDKit failed to load; used OpenChemLib fallback.");
    expect(status).not.toMatch(/WebAssembly|magic word|\[object/);
    expect(status).not.toMatch(/Nothing was changed/i);
    const after = getAssistantHistoryPort().read("initial")!;
    expect(after.pages[0]!.objects.filter(object => object.type === "molecule")).toHaveLength(1);
  });

  it("inserts into the current document after an edit while identity verification waits", async () => {
    let release!: () => void;
    const wait = new Promise<void>(resolve => { release = resolve; });
    const inspect = vi.mocked(inspectStructureOffThread);
    inspect.mockImplementationOnce(async (...args) => { await wait; return realInspector(...args); });
    await act(async () => { dispatchPaste("CCO"); });
    await vi.waitFor(() => { expect(inspect).toHaveBeenCalled(); });
    await paste("a caption added while waiting", "text/plain", "Pasted editable text");
    const noteId = container.querySelector<HTMLElement>(".text-object")!.dataset.objectId;
    await act(async () => { release(); await wait; });
    await vi.waitFor(async () => {
      await act(async () => { await Promise.resolve(); });
      expect(container.querySelector('[role="status"]')?.textContent).toContain("Pasted SMILES structure");
    }, { timeout: 15_000, interval: 50 });
    expect(container.querySelectorAll(".molecule-object")).toHaveLength(1);
    expect(container.querySelectorAll(".text-object")).toHaveLength(1);
    expect(container.querySelector<HTMLElement>(".text-object")!.dataset.objectId).toBe(noteId);
  }, 20_000);

  it("caps all-failed list reasons and avoids a zero-sized grid success message", async () => {
    vi.spyOn(depictionClient, "depictSmilesOffThread").mockResolvedValue({
      depiction: pastedStructureDepictionFromMolfile(depictSmiles2D("C").molfile), stereoCount: 0
    });
    const status = await paste("CCO\nCCN\nCCC\nCCCl\nCCBr", "text/plain", "No SMILES structures were pasted");
    expect(status).toContain("5 items failed:");
    expect(status).toContain("and 2 more");
    expect(status).not.toContain("CCCl:");
    expect(status).not.toContain("Pasted 0");
    expect(container.querySelectorAll(".molecule-object")).toHaveLength(0);
  });

  it("refuses a depiction that loses an isotope without inserting structure or text", async () => {
    vi.spyOn(depictionClient, "depictSmilesOffThread").mockResolvedValueOnce({
      depiction: pastedStructureDepictionFromMolfile(depictSmiles2D("Cc1ccccc1").molfile), stereoCount: 0
    });
    const status = await paste("[13CH3]c1ccccc1", "text/plain", "SMILES paste refused:");
    expect(status).toContain("isotope labels or their positions");
    expect(container.querySelectorAll(".molecule-object")).toHaveLength(0);
    expect(container.querySelectorAll(".text-object")).toHaveLength(0);
  }, 20_000);

  it.each([
    ["OC(Cl)=[C@]=C(C)F", "allene (axial)"],
    ["OC(Cl)=[C@@]=C(C)F", "allene (axial)"],
    ["OC(Cl)=[C@AL1]=C(C)F", "allene (axial)"],
    ["OC(Cl)=[C@AL2]=C(C)F", "allene (axial)"],
    ["F/C=C=C=C/F", "cumulene cis/trans"],
    ["F/C=C=C=C\\F", "cumulene cis/trans"],
    ["N[Pt@SP1](N)(Cl)Cl", "square-planar"],
    ["F[P@TB1](Cl)(Br)(N)I", "trigonal-bipyramidal"],
    ["F[Co@OH1](Cl)(Br)(N)(O)I", "octahedral"]
  ])("refuses %s before depiction without inserting structure or text", async (smiles, kind) => {
    const depict = vi.spyOn(depictionClient, "depictSmilesOffThread")
      .mockRejectedValue({ notSmiles: true });
    const status = await paste(smiles, "text/plain", "SMILES paste refused:");
    expect(status).toContain(`${kind} stereochemistry cannot be verified or drawn`);
    expect(depict).not.toHaveBeenCalled();
    expect(container.querySelectorAll(".molecule-object")).toHaveLength(0);
    expect(container.querySelectorAll(".text-object")).toHaveLength(0);
  }, 20_000);

  it("refuses square-planar input from a SMILES clipboard format", async () => {
    const status = await paste("N[Pt@SP1](N)(Cl)Cl", "chemical/x-daylight-smiles", "SMILES paste refused:");
    expect(status).toContain("square-planar stereochemistry cannot be verified or drawn");
    expect(container.querySelectorAll(".molecule-object")).toHaveLength(0);
    expect(container.querySelectorAll(".text-object")).toHaveLength(0);
  }, 20_000);

  it.each([
    ["OC(Cl)=[C@]=C(C)F", "allene (axial)"],
    ["OC(Cl)=[C@AL1]=C(C)F", "allene (axial)"],
    ["F/C=C=C=C/F", "cumulene cis/trans"],
    ["N[Pt@SP1](N)(Cl)Cl", "square-planar"]
  ])("skips only the unverifiable stereo entry in a two-item list: %s", async (smiles, kind) => {
    const status = await paste(`CCO\n${smiles}`, "text/plain", `${kind} stereochemistry cannot be verified or drawn`);
    expect(status).toContain(`skipped line 2: '${smiles}'`);
    expect(status!.split(smiles)).toHaveLength(2);
    expect(status).not.toContain("item failed");
    expect(status).toContain(`${kind} stereochemistry cannot be verified or drawn`);
    expect(container.querySelectorAll(".molecule-object")).toHaveLength(1);
    expect(container.querySelectorAll(".text-object")).toHaveLength(0);
  }, 20_000);

  it("caps skipped refusals at three and reports the remaining two reasons once", async () => {
    const refusals = [
      ["OC(Cl)=[C@]=C(C)F", "allene (axial)"],
      ["F/C=C=C=C/F", "cumulene cis/trans"],
      ["N[Pt@SP1](N)(Cl)Cl", "square-planar"],
      ["F[P@TB1](Cl)(Br)(N)I", "trigonal-bipyramidal"],
      ["F[Co@OH1](Cl)(Br)(N)(O)I", "octahedral"]
    ];
    const status = await paste(["CCO", ...refusals.map(([smiles]) => smiles)].join("\n"),
      "text/plain", "Pasted 1 SMILES structures");
    for (const [index, [smiles, kind]] of refusals.entries()) {
      expect(status!.split(smiles!)).toHaveLength(2);
      expect(status!.split(`${kind} stereochemistry cannot be verified or drawn`)).toHaveLength(2);
      if (index < 3) expect(status).toContain(`skipped line ${index + 2}: '${smiles}' (`);
      else expect(status).not.toContain(`skipped line ${index + 2}:`);
    }
    expect(status).toContain("; and 2 more; 2 items failed: F[P@TB1](Cl)(Br)(N)I:");
    expect(status).toContain("; F[Co@OH1](Cl)(Br)(N)(O)I: octahedral");
    expect(container.querySelectorAll(".molecule-object")).toHaveLength(1);
    expect(container.querySelectorAll(".text-object")).toHaveLength(0);
  }, 20_000);

  it("retains later failures when the same refused token occurs five times", async () => {
    const smiles = "N[Pt@SP1](N)(Cl)Cl";
    const status = await paste(["CCO", ...Array<string>(5).fill(smiles)].join("\n"),
      "text/plain", "Pasted 1 SMILES structures");
    expect(status!.split(smiles)).toHaveLength(6);
    expect(status!.split("square-planar stereochemistry cannot be verified or drawn")).toHaveLength(6);
    expect(status).toContain("; and 2 more; 2 items failed:");
    expect(status).not.toContain("skipped line 5:");
    expect(status).not.toContain("skipped line 6:");
  }, 20_000);

  it("still reports non-identity failures alongside a skipped identity refusal", async () => {
    const smiles = "N[Pt@SP1](N)(Cl)Cl";
    const status = await paste(`CCO\n${smiles}\nn1cccc1`);
    expect(status).toContain(`skipped line 2: '${smiles}'`);
    expect(status!.split(smiles)).toHaveLength(2);
    expect(status).toContain("square-planar stereochemistry cannot be verified or drawn");
    expect(status).toContain(`1 item failed: n1cccc1: ${new UnrequestedSmilesRadicalError("n1cccc1").message}`);
    expect(container.querySelectorAll(".molecule-object")).toHaveLength(1);
    expect(container.querySelectorAll(".text-object")).toHaveLength(0);
  }, 20_000);

  it("refuses an all-unsupported stereo list without falling back to text", async () => {
    const status = await paste("N[Pt@SP1](N)(Cl)Cl\nOC(Cl)=[C@]=C(C)F",
      "text/plain", "No SMILES structures were pasted");
    expect(status).toContain("2 items failed:");
    expect(status).toContain("square-planar stereochemistry");
    expect(status).toContain("allene (axial) stereochemistry");
    expect(status).not.toContain("pasted as text");
    expect(container.querySelectorAll(".molecule-object")).toHaveLength(0);
    expect(container.querySelectorAll(".text-object")).toHaveLength(0);
  }, 20_000);

  it("skips only an isotope-losing list entry and names it", async () => {
    const original = depictionClient.depictSmilesOffThread;
    vi.spyOn(depictionClient, "depictSmilesOffThread").mockImplementation((smiles, options) =>
      smiles === "[13CH3]c1ccccc1"
        ? Promise.resolve({
          depiction: pastedStructureDepictionFromMolfile(depictSmiles2D("Cc1ccccc1").molfile),
          stereoCount: 0 })
        : original(smiles, options));
    const status = await paste("[13CH3]c1ccccc1\nCCO\nCCN", "text/plain", "SMILES paste refused:");
    expect(status).toContain("1 item failed: [13CH3]c1ccccc1");
    expect(container.querySelectorAll(".molecule-object")).toHaveLength(2);
    expect(container.querySelectorAll(".text-object")).toHaveLength(0);
  }, 20_000);

  it.each(["text/plain", "chemical/x-daylight-smiles"])(
    "shows the specific n1cccc1 refusal pasted as %s, while preserving the input as text",
    async (type) => {
      const status = await paste("n1cccc1", type);
      expect(status).toContain("Clipboard SMILES could not be parsed:");
      expect(status).toContain("pasted as text");
      expect(container.querySelectorAll(".molecule-object")).toHaveLength(0);
      expect(container.querySelectorAll(".text-object")).toHaveLength(1);
      // Paste now leaves text selected on the canvas, so editor-only content is absent.
      expect(container.querySelector('[data-page-svg-object-visual][data-object-type="text"]')?.textContent).toContain("n1cccc1");
      expect(container.querySelectorAll(".text-object.selected")).toHaveLength(1);
    },
    20_000
  );

  it.each([
    ["CCO\nn1cccc1\nCCN\nc1ccccc1", "1 item failed", 3],
    ["CCO\nn1cccc1\nc1cccc1\nCCN\nCCCl\nc1ccccc1", "2 items failed", 4]
  ])("reports refused SMILES only as failures while inserting valid entries from %s", async (text, count, molecules) => {
    const status = await paste(text);
    expect(status).toContain(count);
    expect(status).not.toContain("token skipped");
    expect(status).not.toContain("tokens skipped");
    expect(container.querySelectorAll(".molecule-object")).toHaveLength(molecules);
    expect(container.querySelectorAll(".text-object")).toHaveLength(0);
  }, 20_000);

  it("shows an invented-hydrogen refusal for a single paste and preserves the input as text", async () => {
    const message = new UnrequestedSmilesHydrogenError("O=[N]=O", { bracket: "[N]", atomNumber: 2, written: 0, parsed: 1 }).message;
    const status = await paste("O=[N]=O", "text/plain", message);
    expect(status).toContain("Clipboard SMILES could not be parsed:");
    expect(status).toContain("pasted as text");
    expect(container.querySelectorAll(".molecule-object")).toHaveLength(0);
    expect(container.querySelectorAll(".text-object")).toHaveLength(1);
  }, 20_000);

  it("reports an invented-hydrogen refusal as a list failure while inserting valid entries", async () => {
    const message = new UnrequestedSmilesHydrogenError("O=[N]=O", { bracket: "[N]", atomNumber: 2, written: 0, parsed: 1 }).message;
    const status = await paste("CCO\nO=[N]=O\nCCN\nc1ccccc1", "text/plain", message);
    expect(status).toContain("1 item failed");
    expect(container.querySelectorAll(".molecule-object")).toHaveLength(3);
    expect(container.querySelectorAll(".text-object")).toHaveLength(0);
  }, 20_000);

  function pastedMolecules() {
    return getAssistantHistoryPort().read("initial")!.pages[0]!.objects.flatMap(object => object.type === "molecule" ? [object] : []);
  }
  const mapsRemoved = "Atom-map numbers removed; ChemDraft does not keep them yet.";

  it.each([
    ["[CH3:1]/[CH:2]=[CH:3]/[CH3:4]", "[CH3]/[CH]=[CH]/[CH3]"],
    ["[CH3:1][C:2](=[O:3])[OH:4]", "[CH3][C](=[O])[OH]"]
  ])("pastes the atom-mapped SMILES %s without its maps and says so", async (mapped, stripped) => {
    const status = await paste(mapped, "text/plain", mapsRemoved);
    expect(status).toMatch(/^Pasted SMILES structure — 4 atoms/);
    expect(status!.split(mapsRemoved)).toHaveLength(2);
    expect(status).not.toContain("refused");
    const molecules = pastedMolecules();
    expect(molecules).toHaveLength(1);
    expect(molecules[0]!.structure).not.toMatch(/:\d+\]/);
    expect(molecules[0]!.compatibility?.unknown).toEqual({ smiles: stripped });
    expect(container.querySelectorAll(".text-object")).toHaveLength(0);
  }, 20_000);

  it("says when removing the maps leaves a centre without stereo", async () => {
    const status = await paste("[CH3:1][C@:2]([CH3:3])(F)Cl", "text/plain", mapsRemoved);
    expect(status).toContain("Without atom-map numbers, 1 stereocenter in the pasted SMILES is no longer stereogenic and was drawn without stereo");
    expect(pastedMolecules()).toHaveLength(1);
  }, 20_000);

  it("leaves the status of an unmapped paste unchanged", async () => {
    const status = await paste("CC(=O)O", "text/plain", "Pasted SMILES structure");
    expect(status).toBe("Pasted SMILES structure — 4 atoms");
  }, 20_000);

  it("pastes a list of mapped tokens without maps and says so once", async () => {
    const status = await paste("[CH3:1][OH:2]\n[CH3:1][C:2](=[O:3])[OH:4]\nCCN", "text/plain", mapsRemoved);
    expect(status).toContain("Pasted 3 SMILES structures");
    expect(status!.split(mapsRemoved)).toHaveLength(2);
    expect(status).not.toContain("failed");
    const molecules = pastedMolecules();
    expect(molecules).toHaveLength(3);
    expect(molecules.map(molecule => molecule.compatibility?.unknown?.smiles).sort())
      .toEqual(["CCN", "[CH3][C](=[O])[OH]", "[CH3][OH]"]);
    for (const molecule of molecules) expect(molecule.structure).not.toMatch(/:\d+\]/);
  }, 20_000);

  it.each([
    ["[CH3:0][C@](C)(F)Cl", "1 stereocenter"],
    ["[CH3:0]/C(C)=C/F", "1 double-bond E/Z assignment"]
  ])("reports stereo lost by removing the class 0 of %s, which is not a map", async (input, lost) => {
    // Class 0 is unmapped, but RDKit still tells the two methyls apart by it.
    const status = await paste(input, "text/plain", "Without atom-map numbers");
    expect(status).toContain(`Without atom-map numbers, ${lost} in the pasted SMILES is no longer stereogenic and was drawn without stereo`);
    expect(status).not.toContain(mapsRemoved);
    expect(pastedMolecules()).toHaveLength(1);
    expect(pastedMolecules()[0]!.compatibility?.unknown).toEqual({ smiles: input.replace(":0", "") });
  }, 20_000);

  it("reports stereo lost by removing a class 0 in a list paste", async () => {
    const status = await paste("[CH3:0][C@](C)(F)Cl\nCCO\nCCN", "text/plain", "Without atom-map numbers");
    expect(status).toContain("Pasted 3 SMILES structures");
    expect(status).toContain("[CH3:0][C@](C)(F)Cl: Without atom-map numbers, 1 stereocenter in the pasted SMILES is no longer stereogenic");
    expect(status).not.toContain(mapsRemoved);
  }, 20_000);

  it("adds no atom-map note for a mapped list entry that identity verification refused", async () => {
    const verify = smilesIdentity.verifySmilesGridEntries;
    vi.spyOn(smilesIdentity, "verifySmilesGridEntries").mockImplementation(async (entries, inspect, signal) => {
      const refused = entries.filter(entry => entry.smiles === "[CH3][C@]([CH3])(F)Cl");
      const verified = await verify(entries.filter(entry => !refused.includes(entry)), inspect, signal);
      return { entries: verified.entries,
        failures: [...verified.failures, ...refused.map(entry => ({ input: entry.smiles, error: "identity refused for the test" }))] };
    });
    const status = await paste("[CH3:1][C@:2]([CH3:3])(F)Cl\nCCO\nCCN", "text/plain", "failed");
    expect(status).toContain("Pasted 2 SMILES structures");
    expect(status).not.toContain(mapsRemoved);
    expect(status).not.toContain("Without atom-map numbers");
    expect(pastedMolecules()).toHaveLength(2);
  }, 20_000);

  it("names the skipped line for C1CC while placing the other list entries", async () => {
    const status = await paste("CCO\nC1CC\nCCN\nCCC", "text/plain", "skipped line 2: 'C1CC' (not valid SMILES)");
    expect(status).not.toContain("failed");
    expect(container.querySelectorAll(".molecule-object")).toHaveLength(3);
  }, 20_000);

  it("pastes prose with all-caps acronyms as editable text without a failure notice", async () => {
    const status = await paste("The NMR and HPLC data for THF", "text/plain", "Pasted editable text");
    expect(status).toBe("Pasted editable text");
    expect(status).not.toContain("could not be placed");
    expect(status).not.toContain("failed");
    expect(container.querySelectorAll(".molecule-object")).toHaveLength(0);
    expect(container.querySelectorAll(".text-object")).toHaveLength(1);
  }, 20_000);

  it.each([
    "Use CO with [Pt@SP1] please",
    "Add the CO and CS to N[Pt@SP1](N)(Cl)Cl in DMSO then stir it for an hour at room temperature"
  ])("pastes prose containing refused stereo as editable text: %s", async text => {
    const status = await paste(text, "text/plain", "Pasted editable text");
    expect(status).toBe("Pasted editable text");
    expect(container.querySelectorAll(".molecule-object")).toHaveLength(0);
    expect(container.querySelectorAll(".text-object")).toHaveLength(1);
    // Paste now leaves text selected on the canvas, so editor-only content is absent.
    expect(container.querySelector('[data-page-svg-object-visual][data-object-type="text"]')?.textContent).toContain(text);
    expect(container.querySelectorAll(".text-object.selected")).toHaveLength(1);
  }, 20_000);

  it("reports both failures and the first reason when the whole list falls back to text", async () => {
    const status = await paste("n1cccc1\nc1cccc1");
    expect(status).toBe(
      `No SMILES structures were pasted; 2 items failed: n1cccc1: ` +
      `${new UnrequestedSmilesRadicalError("n1cccc1").message}; c1cccc1: ` +
      `${new UnrequestedSmilesRadicalError("c1cccc1").message}; pasted as text`
    );
    expect(container.querySelectorAll(".molecule-object")).toHaveLength(0);
    expect(container.querySelectorAll(".text-object")).toHaveLength(1);
  }, 20_000);
});
