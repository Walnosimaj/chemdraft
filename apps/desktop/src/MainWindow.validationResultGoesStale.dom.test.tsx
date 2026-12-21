// @vitest-environment jsdom
// The Validation Result window describes one drawing: the tab, the document and the molecule Validate read, as
// they stood after Validate's own write. Once the drawing in front no longer matches (any change to the validated
// molecule except its style record: an atom added, a move, an E/Z flip, a dative bond; a bracket on its page added,
// changed or deleted; the molecule removed; another tab in front) the window stops presenting that result as
// current and says it is out of date, without running the engine again (validation-window-keeps-result-on-tab-
// switch). Selection changes, colour changes and Validate's own write keep the result; validating again replaces
// it as before.
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyPatch, type BracketObject, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import { depictSmiles2D, perceiveDoubleBondStereoFromMolfile } from "@chemdraft/ocl-adapter";
import type { ChemistryStructureInput, StructureAnalysisResult } from "@chemdraft/chemistry-adapter";
import { activateDocumentTabCommandId, moleculeStructureBondColorCommandId } from "./commands";
import { VALIDATION_RESULT_OUT_OF_DATE_SENTENCE } from "./documentWindow/status/statusText";
import { applyMoleculeBondStereo, createPhase4Document, insertNativeMolfileMolecule, insertNativeTemplateMolecule } from "./documentWorkflow";
import { VALIDATION_RESULT_WINDOW_ID } from "./plugins/panelBridge";
import { commitUserEditForTests } from "./testing/userEditCommit";
import { deferred } from "./testSupport/deferred";
import { expectHistory, readState, withSessionHost } from "./testSupport/sessionAssertions";
import type { SessionHost } from "./testSupport/sessionDrivers";
import { PALETTE_COMMAND_CANCEL_EVENT, PALETTE_COMMAND_COMMIT_EVENT, PALETTE_COMMAND_PREVIEW_EVENT } from "./window-manager";

const analysis = vi.hoisted(() => ({
  pending: [] as Array<{ input: unknown; resolve: (result: unknown) => void; reject: (error: unknown) => void }>
}));
const panels = vi.hoisted(() => ({ open: vi.fn(async (_request: unknown) => undefined), publish: vi.fn(async (_payload: unknown) => undefined) }));
vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("@chemdraft/rdkit-adapter/adapter", async original => {
  const actual = await original<typeof import("@chemdraft/rdkit-adapter/adapter")>();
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
// The Validation Result window is a desktop window: the desktop runtime is on and the window bridge records what
// each window was given.
vi.mock("./window-manager", async original => ({ ...await original<typeof import("./window-manager")>(),
  isDesktopRuntime: () => true, openToolsetWindow: vi.fn(async () => ({ open: true })) }));
vi.mock("./plugins/panelBridge", async original => ({ ...await original<typeof import("./plugins/panelBridge")>(),
  openPluginPanelWindow: panels.open, broadcastAnalysisWindowSnapshot: panels.publish }));

const FORMULA = "C6H12-sentinel";

function validResult(input: ChemistryStructureInput): StructureAnalysisResult {
  return {
    input,
    validation: { valid: true, errors: [], warnings: [] },
    properties: { formula: FORMULA, averageMass: 84.162, exactMass: 84.0939, totalCharge: 0, atomCount: 6, bondCount: 6,
      stereochemistry: [] },
    warnings: []
  };
}

function molecules(document: ChemDraftDocument): MoleculeObject[] {
  return document.pages.flatMap(page => page.objects.filter((object): object is MoleculeObject => object.type === "molecule"));
}

function selectedCyclohexane(): ChemDraftDocument {
  const document = insertNativeTemplateMolecule(createPhase4Document("Validate goes stale"), { x: 300, y: 300 }, "cyclohexane");
  expect(document.selection.objectIds[0]).toBe(molecules(document)[0]!.id);
  return document;
}

async function settle(host: SessionHost) {
  for (let round = 0; round < 5; round += 1) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  }
  await host.flushFrames();
}

/** Runs Validate on the selection and settles it with a valid result. */
async function validate(host: SessionHost) {
  const waiting = analysis.pending.length;
  await host.command("chemistry.validateSelection");
  for (let round = 0; round < 50 && analysis.pending.length === waiting; round += 1) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  }
  expect(analysis.pending).toHaveLength(waiting + 1);
  const call = analysis.pending[waiting]!;
  const done = deferred<void>();
  await act(async () => {
    call.resolve(validResult(call.input as ChemistryStructureInput));
    setTimeout(() => done.resolve(), 0);
    await done.promise;
  });
  await settle(host);
}

/** Every report the Validation Result window was given, oldest first, as JSON text. */
function validationReports(): string[] {
  return panels.publish.mock.calls
    .map(([payload]) => payload as { panelId: string; content: { kind: string; report: unknown } })
    .filter(payload => payload.panelId === VALIDATION_RESULT_WINDOW_ID)
    .map(payload => JSON.stringify(payload.content.report));
}

function expectShowsResult(report: string | undefined) {
  expect(report).toContain(FORMULA);
  expect(report).toContain("Valid");
  expect(report).not.toContain("out of date");
}

function expectOutOfDate(report: string | undefined) {
  expect(report).toContain("Not checked (out of date)");
  expect(report).toContain(VALIDATION_RESULT_OUT_OF_DATE_SENTENCE);
  expect(report).not.toMatch(/C6H12-sentinel|84\.162|84\.0939|"Valid"/);
}

async function userEdit(document: ChemDraftDocument, label: string) {
  let committed = false;
  await act(async () => { committed = commitUserEditForTests(document, label); });
  expect(committed).toBe(true);
}

/** The validated molecule with one more carbon bonded to its first atom. */
function withAddedCarbon(document: ChemDraftDocument): ChemDraftDocument {
  const molecule = molecules(document)[0]!;
  const anchor = molecule.atoms[0]!;
  return applyPatch(document, { op: "updateObject", objectId: molecule.id, changes: {
    atoms: [...molecule.atoms, { ...anchor, id: "added-carbon", element: "C", x: anchor.x + 30, y: anchor.y - 40 }],
    bonds: [...molecule.bonds, { id: "added-bond", fromAtomId: anchor.id, toAtomId: "added-carbon", order: "single" }]
  } });
}

describe.each(["macos", "windows", "linux"] as const)("The Validation Result window after the drawing changes (%s)", platform => {
  beforeEach(() => {
    analysis.pending.length = 0;
    panels.open.mockClear();
    panels.publish.mockClear();
  });

  it("stops showing the result as current once an atom is added to the validated molecule", async () => {
    await withSessionHost({ document: selectedCyclohexane(), platform }, async host => {
      await validate(host);
      expect(validationReports()).toHaveLength(1);
      expectShowsResult(validationReports()[0]);
      // Validate's own write ("Validate Selected Structure") is no change of the drawing: the result stands.
      await expectHistory(host, { past: 1, future: 0 });
      expect(molecules(host.document())[0]!.chemistry?.formula).toBe(FORMULA);

      // A selection-only change keeps the result.
      await userEdit(applyPatch(host.document(), { op: "setSelection", pageId: host.document().pages[0]!.id, objectIds: [] }),
        "Deselect");
      await settle(host);
      expect(validationReports()).toHaveLength(1);

      const pending = analysis.pending.length;
      await userEdit(withAddedCarbon(host.document()), "Add atom");
      await settle(host);
      const reports = validationReports();
      expect(reports).toHaveLength(2);
      expectOutOfDate(reports.at(-1));
      // Not re-validated, and the window was updated in place, not opened again.
      expect(analysis.pending).toHaveLength(pending);
      expect(panels.open.mock.calls.filter(([request]) => (request as { panelId: string }).panelId === VALIDATION_RESULT_WINDOW_ID))
        .toHaveLength(1);
      // Further edits publish nothing more: the window already says out of date.
      await userEdit(applyPatch(host.document(), { op: "moveObject", objectId: molecules(host.document())[0]!.id, x: 10, y: 10 }), "Move");
      await settle(host);
      expect(validationReports()).toHaveLength(2);
    });
  });

  // The molecule's style record is how it is drawn, not what was checked: a colour preview, its cancel and a
  // committed colour keep the result. Anything else about the molecule counts: a move, and a changed charge.
  it("keeps the result through a colour preview and a style change; a move or a charge change makes it out of date", async () => {
    await withSessionHost({ document: selectedCyclohexane(), platform }, async host => {
      await validate(host);
      expectShowsResult(validationReports().at(-1));
      const palette = async (event: string) => act(async () => {
        window.dispatchEvent(new CustomEvent(event, { detail: { commandId: moleculeStructureBondColorCommandId("#0000ff") } }));
      });
      await palette(PALETTE_COMMAND_PREVIEW_EVENT);
      await settle(host);
      expect(String(molecules(host.document())[0]!.style.bondColor).toLowerCase(), "the preview shows").toBe("#0000ff");
      await palette(PALETTE_COMMAND_CANCEL_EVENT);
      await settle(host);
      expect(validationReports(), "a preview and its cancel keep the result").toHaveLength(1);
      await palette(PALETTE_COMMAND_PREVIEW_EVENT);
      await palette(PALETTE_COMMAND_COMMIT_EVENT);
      await settle(host);
      expect(String(molecules(host.document())[0]!.style.bondColor).toLowerCase()).toBe("#0000ff");
      expect(validationReports(), "a committed colour keeps the result").toHaveLength(1);
      expectShowsResult(validationReports().at(-1));
      await userEdit(applyPatch(host.document(), { op: "moveObject", objectId: molecules(host.document())[0]!.id, x: 40, y: 40 }), "Move");
      await settle(host);
      expect(validationReports(), "a move makes it out of date").toHaveLength(2);
      expectOutOfDate(validationReports().at(-1));

      await userEdit(applyPatch(host.document(), { op: "setSelection", pageId: host.document().pages[0]!.id,
        objectIds: [molecules(host.document())[0]!.id] }), "Select");
      await validate(host);
      expect(validationReports()).toHaveLength(3);
      expectShowsResult(validationReports().at(-1));
      const molecule = molecules(host.document())[0]!;
      await userEdit(applyPatch(host.document(), { op: "updateObject", objectId: molecule.id, changes: {
        atoms: molecule.atoms.map((atom, index) => index === 0 ? { ...atom, formalCharge: 1 } : atom)
      } }), "Charge");
      await settle(host);
      expect(validationReports()).toHaveLength(4);
      expectOutOfDate(validationReports().at(-1));
    });
  });

  // Use the other geometry reflects one end of the double bond: the atom and bond ids, the bond orders and the
  // explicit stereo fields stay the same, only coordinates change, and the drawing is now the other isomer.
  it("stops showing an E result as current once the double bond is flipped to the other geometry", async () => {
    const drawn = insertNativeMolfileMolecule(createPhase4Document("E/Z flip"), { x: 300, y: 300 },
      depictSmiles2D("C/C=C/C").molfile, "molfile-v2000");
    await withSessionHost({ document: drawn, platform }, async host => {
      await validate(host);
      expectShowsResult(validationReports().at(-1));
      const molecule = molecules(host.document())[0]!;
      const doubleBond = molecule.bonds.find(bond => bond.order === "double")!;
      const flipped = applyMoleculeBondStereo(host.document(), [{ objectId: molecule.id, bondId: doubleBond.id }], "flipped",
        perceiveDoubleBondStereoFromMolfile);
      const after = molecules(flipped)[0]!;
      expect(after.atoms.map(atom => atom.id), "the same atoms").toEqual(molecule.atoms.map(atom => atom.id));
      expect(after.bonds.map(bond => [bond.id, bond.order, bond.stereo]), "the same bonds")
        .toEqual(molecule.bonds.map(bond => [bond.id, bond.order, bond.stereo]));
      expect(after.atoms, "one end was reflected").not.toEqual(molecule.atoms);
      await userEdit(flipped, "Use the other geometry");
      await settle(host);
      expect(validationReports()).toHaveLength(2);
      expectOutOfDate(validationReports().at(-1));
    });
  });

  // A dashed single bond is a dative bond: a change of meaning, though the order stays single.
  it("stops showing the result as current once a bond is made dative", async () => {
    await withSessionHost({ document: selectedCyclohexane(), platform }, async host => {
      await validate(host);
      expectShowsResult(validationReports().at(-1));
      const molecule = molecules(host.document())[0]!;
      await userEdit(applyPatch(host.document(), { op: "updateObject", objectId: molecule.id, changes: {
        bonds: molecule.bonds.map((bond, index) => index === 0 ? { ...bond, display: { ...bond.display, bondStyle: "dashed" } } : bond)
      } }), "Dative bond");
      await settle(host);
      expect(validationReports()).toHaveLength(2);
      expectOutOfDate(validationReports().at(-1));
    });
  });

  // Validate refuses a molecule inside a repeat unit. Deleting the brackets removes the reason, so the refusal no
  // longer describes the drawing.
  it("replaces a repeat-unit Not checked report once its bracket is deleted", async () => {
    await withSessionHost({ document: selectedCyclohexane(), platform }, async host => {
      const molecule = molecules(host.document())[0]!;
      const open: BracketObject = { id: "unit_open", type: "bracket", bracketKind: "square", side: "open",
        pairId: "unit_pair", repeatUnit: true, bracketUsage: "sru", containedObjectIds: [molecule.id],
        x: molecule.x - 20, y: molecule.y - 10, width: 10, height: molecule.height + 20, rotation: 0, style: {} };
      const close: BracketObject = { ...open, id: "unit_close", side: "close", x: molecule.x + molecule.width + 10, label: "n" };
      const pageId = host.document().pages[0]!.id;
      await userEdit(applyPatch(host.document(), { op: "batch", patches: [
        ...[open, close].map(object => ({ op: "addObject" as const, pageId, object })),
        { op: "setSelection", pageId, objectIds: [molecule.id] }
      ] }), "Add brackets");
      await settle(host);
      const pending = analysis.pending.length;
      await host.command("chemistry.validateSelection");
      await settle(host);
      expect(analysis.pending, "refused before the engine").toHaveLength(pending);
      expect(validationReports()).toHaveLength(1);
      expect(validationReports()[0]).toContain("Not checked");
      expect(validationReports()[0]).toContain("repeat unit");
      expect(validationReports()[0]).not.toContain("out of date");

      await userEdit(applyPatch(host.document(), { op: "removeObject", objectId: "unit_close" }), "Delete bracket");
      await settle(host);
      expect(validationReports(), "the deleted bracket replaced the refusal").toHaveLength(2);
      expectOutOfDate(validationReports().at(-1));
    });
  });

  it("replaces a molecule-specific Not checked report once another tab is in front", async () => {
    await withSessionHost({ document: selectedCyclohexane(), platform }, async host => {
      const waiting = analysis.pending.length;
      await host.command("chemistry.validateSelection");
      for (let round = 0; round < 50 && analysis.pending.length === waiting; round += 1) {
        await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
      }
      const call = analysis.pending[waiting]!;
      await act(async () => { call.reject(new Error("engine stopped")); await Promise.resolve(); });
      await settle(host);
      expect(validationReports()).toHaveLength(1);
      expect(validationReports()[0], "this structure was not checked").toContain("Not checked");
      expect(validationReports()[0]).not.toContain("out of date");

      await host.command("document.new");
      await settle(host);
      expect(validationReports(), "the tab switch replaced the explanation").toHaveLength(2);
      expectOutOfDate(validationReports().at(-1));
    });
  });

  it("stops showing the result as current once the validated molecule is deleted", async () => {
    await withSessionHost({ document: selectedCyclohexane(), platform }, async host => {
      await validate(host);
      expectShowsResult(validationReports().at(-1));
      await userEdit(applyPatch(host.document(), { op: "removeObject", objectId: molecules(host.document())[0]!.id }), "Delete");
      await settle(host);
      expect(validationReports()).toHaveLength(2);
      expectOutOfDate(validationReports().at(-1));
    });
  });

  it("stops showing tab A's result once another tab is in front, and does not bring it back on return", async () => {
    await withSessionHost({ document: selectedCyclohexane(), platform }, async host => {
      expect(host.activeTabId()).toBe("initial");
      await validate(host);
      expectShowsResult(validationReports().at(-1));
      const pending = analysis.pending.length;

      await host.command("document.new");
      await settle(host);
      expect(host.activeTabId()).not.toBe("initial");
      expect(validationReports()).toHaveLength(2);
      expectOutOfDate(validationReports().at(-1));

      await host.command(activateDocumentTabCommandId("initial"));
      await settle(host);
      expect(readState(host).tabId).toBe("initial");
      expect(validationReports()).toHaveLength(2);
      expectOutOfDate(validationReports().at(-1));
      expect(analysis.pending).toHaveLength(pending);
    });
  });

  it("shows the result when Validate runs twice without edits, and again after an out-of-date notice", async () => {
    await withSessionHost({ document: selectedCyclohexane(), platform }, async host => {
      await validate(host);
      await validate(host);
      expect(validationReports()).toHaveLength(2);
      expectShowsResult(validationReports()[0]);
      expectShowsResult(validationReports()[1]);

      await userEdit(withAddedCarbon(host.document()), "Add atom");
      await settle(host);
      expectOutOfDate(validationReports().at(-1));
      await userEdit(applyPatch(host.document(), { op: "setSelection", pageId: host.document().pages[0]!.id,
        objectIds: [molecules(host.document())[0]!.id] }), "Select");
      await validate(host);
      expectShowsResult(validationReports().at(-1));
    });
  });
});
