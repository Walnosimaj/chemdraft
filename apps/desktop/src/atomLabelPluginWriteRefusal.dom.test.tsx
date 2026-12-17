// @vitest-environment jsdom
/**
 * While the atom-label editor is open, each key writes the half-typed draft into the document ("NH3" on
 * the way to "NH3+"). A write from code the user is not typing into (a plugin's documents.applyPatch, a
 * request-bound write, an accepted proposal) is therefore refused at once, whole: nothing is queued,
 * read, verified or planned against the draft, the document and its history are untouched, and the
 * status line says "<plugin>: finish or cancel the label you are typing, then try again." The same write
 * issued again after Enter or Escape lands normally. A write admitted before the label edit opened, and
 * still being prepared when it did, is refused at its final check with the same message, never a
 * generic "drawing changed" error. (The assistant's two routes are covered in
 * assistant/AssistantToolsController.test.ts and assistant/sharedAssistantTools.test.ts.)
 */
import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import type { ChemDraftDocument, MoleculeObject } from "@chemdraft/chem-core";
import { applyPatches } from "@chemdraft/chem-core";
import { PluginApiVersion, type PluginCommandContext, type PluginRequestResult } from "@chemdraft/plugin-api";
import { LABEL_EDIT_WRITE_REFUSAL_REASON, LabelEditWriteRefusal } from "@chemdraft/plugin-host";
import { createPhase4Document, insertNativeSingleBondMolecule, insertNativeTemplateMolecule, selectDocumentObjects } from "./documentWorkflow";
import { refreshPluginPatchChemistry } from "./plugins/applyPluginDocumentPatch";
import type { DesktopPluginRuntime } from "./plugins/createPluginRuntime";
import { ANALYSIS_WINDOW_ACTION_EVENT } from "./plugins/panelBridge";
import { verifyDesktopRequestWrite } from "./plugins/requestWrites/normalizedWrite";
import { withSessionHost } from "./testSupport/sessionAssertions";
import type { SessionHost } from "./testSupport/sessionDrivers";

vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
const captured = vi.hoisted(() => ({ runtime: undefined as DesktopPluginRuntime | undefined, historyChecks: 0 }));
vi.mock("./plugins/createPluginRuntime", async original => {
  const actual = await original<typeof import("./plugins/createPluginRuntime")>();
  return { ...actual, createPluginRuntime: (options: import("./plugins/createPluginRuntime").DesktopPluginRuntimeOptions) => {
    captured.runtime = actual.createPluginRuntime(options);
    return captured.runtime;
  } };
});
// Pass-through spies on the checks a refused write must never reach: the plugin write's and the
// proposal's chemistry verification, the request write's verifier, and its continuity check (the
// request's revision check runs right after it, on the same read).
vi.mock("./plugins/applyPluginDocumentPatch", async original => {
  const actual = await original<typeof import("./plugins/applyPluginDocumentPatch")>();
  return { ...actual, refreshPluginPatchChemistry: vi.fn(actual.refreshPluginPatchChemistry) };
});
vi.mock("./plugins/requestWrites/normalizedWrite", async original => {
  const actual = await original<typeof import("./plugins/requestWrites/normalizedWrite")>();
  return { ...actual, verifyDesktopRequestWrite: vi.fn(actual.verifyDesktopRequestWrite) };
});
vi.mock("./plugins/requestWrites/requestHistory", async original => {
  const actual = await original<typeof import("./plugins/requestWrites/requestHistory")>();
  return { ...actual, createRequestHistory: (...args: Parameters<typeof actual.createRequestHistory>) => {
    const history = actual.createRequestHistory(...args);
    const check = history.check!;
    return { ...history, check: () => { captured.historyChecks += 1; check(); } };
  } };
});

const PLUGIN = "Label Write Fixture";
const REFUSED = `${PLUGIN}: finish or cancel the label you are typing, then try again.`;
const DIRECT = "plugin.labelWriteFixture.charge";
const REQUEST = "plugin.labelWriteFixture.request";
const PROPOSE = "plugin.labelWriteFixture.propose";
const PLATFORMS = ["macos", "windows"] as const;

/** The plugin's charge write: one atom of the molecule, as the plugin reads the document when it runs. */
const target = { moleculeId: "", atomId: "", formalCharge: 0 };

interface Outcome { settled: boolean; value: unknown; failure: unknown }

function molecules(document: ChemDraftDocument): MoleculeObject[] {
  return document.pages[0]!.objects.filter((object): object is MoleculeObject => object.type === "molecule");
}

function atomOf(document: ChemDraftDocument, moleculeId: string, atomId: string) {
  return molecules(document).find(object => object.id === moleculeId)?.atoms.find(atom => atom.id === atomId);
}

async function chargePatch(context: PluginCommandContext) {
  const document = (await context.documents.getActiveDocument())!;
  const molecule = molecules(document).find(object => object.id === target.moleculeId)!;
  return { reason: "Set a charge", patch: { op: "updateObject" as const, objectId: molecule.id, changes: {
    atoms: molecule.atoms.map(atom => atom.id === target.atomId ? { ...atom, formalCharge: target.formalCharge } : atom) } } };
}

/** The request command's writes, issued one at a time by the test while the request stays open. */
const requestSteps = { next: [] as ((step: "remove" | "end") => void)[], results: [] as PluginRequestResult<unknown>[] };
function requestStep(step: "remove" | "end") {
  const resolve = requestSteps.next.shift();
  if (!resolve) throw new Error("The request command is not waiting for a step");
  resolve(step);
}

function registerWriter(): void {
  act(() => {
    captured.runtime!.registerPlugin({
      id: "org.chemdraft.test.labelWrite", name: PLUGIN, version: "0.0.1", apiVersion: `^${PluginApiVersion}`,
      entry: "test:label-write",
      permissions: ["document.read", "selection.read", "document.write", "document.proposePatch", "chemistry.compute"],
      contributes: { commands: [
        { id: DIRECT, title: "Set a charge" }, { id: REQUEST, title: "Remove the molecule" }, { id: PROPOSE, title: "Propose a charge" }
      ] }
    }, { commandHandlers: {
      [DIRECT]: async context => context.documents.applyPatch!(await chargePatch(context)),
      [PROPOSE]: async context => context.documents.proposePatch(await chargePatch(context)),
      [REQUEST]: async context => {
        const begun = await context.requests!.begin({ label: "Remove the molecule" });
        if (!begun.ok) throw new Error(begun.error.message);
        const { requestId } = begun.value;
        for (;;) {
          const step = await new Promise<"remove" | "end">(resolve => { requestSteps.next.push(resolve); });
          if (step === "end") break;
          requestSteps.results.push(await context.documents.applyRequestPatch!({ requestId,
            patch: { op: "removeObject", objectId: target.moleculeId } }));
        }
        await context.requests!.end({ requestId });
      }
    } });
  });
}

async function run(commandId: string): Promise<Outcome> {
  const outcome: Outcome = { settled: false, value: undefined, failure: undefined };
  await act(async () => {
    void captured.runtime!.host.invokeCommand(commandId).then(value => {
      outcome.value = value;
      outcome.settled = true;
    }, error => {
      outcome.failure = error;
      outcome.settled = true;
    });
  });
  return outcome;
}

/** Waits on the condition itself, bounded, letting React and the write's promises run in between. */
async function waitFor(condition: () => boolean, label: string) {
  await vi.waitFor(async () => {
    await act(async () => { await Promise.resolve(); });
    if (!condition()) throw new Error(`Still waiting for ${label}`);
  }, { timeout: 20_000, interval: 10 });
}

const editorElement = (host: SessionHost) => host.container.querySelector<HTMLInputElement>('[data-atom-label-editor="true"]');

async function openLabelEditor(host: SessionHost, molecule: MoleculeObject, pointerId: number) {
  await host.command("tool.text");
  await host.pointer(host.objectElement(molecule.id), "pointerdown", molecule.atoms[0]!, pointerId);
  expect(editorElement(host)).not.toBeNull();
}

async function typeLabel(host: SessionHost, text: string) {
  const editor = editorElement(host)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(editor, text);
    editor.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function failureMessage(outcome: Outcome): string {
  return outcome.failure instanceof Error ? outcome.failure.message : String(outcome.failure);
}

/** Holds the next chemistry refresh (a plugin write's or an accepted proposal's) until released. */
function holdChemistryRefresh(): () => void {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  vi.mocked(refreshPluginPatchChemistry).mockImplementationOnce(async (_before, prepared) => {
    await held;
    return prepared;
  });
  return release;
}

function resetSpies() {
  vi.mocked(refreshPluginPatchChemistry).mockClear();
  vi.mocked(verifyDesktopRequestWrite).mockClear();
  captured.historyChecks = 0;
}

function ethane(selected = false): ChemDraftDocument {
  const document = insertNativeSingleBondMolecule(createPhase4Document("Label write"), { x: 300, y: 300 });
  const [molecule] = molecules(document);
  return selected ? selectDocumentObjects(document, document.pages[0]!.id, [molecule!.id]) : document;
}

describe.each(PLATFORMS)("a write while the atom-label editor is open (%s)", platform => {

  it.each(["Escape", "Enter"] as const)("refuses a plugin's documents.applyPatch at once; issued again after %s, it lands", async finish => {
    await withSessionHost({ document: ethane(), platform, nativePalette: false }, async host => {
      registerWriter();
      const [molecule] = molecules(host.document());
      const [edited, other] = molecule!.atoms;
      Object.assign(target, { moleculeId: molecule!.id, atomId: other!.id, formalCharge: -1 });
      await openLabelEditor(host, molecule!, 51);
      await typeLabel(host, "NH3");
      const drafted = host.document();
      const undoable = host.canUndo();
      resetSpies();

      const refused = await run(DIRECT);
      await waitFor(() => refused.settled, "the refusal");
      expect(refused.failure).toBeInstanceOf(LabelEditWriteRefusal);
      expect(failureMessage(refused)).toBe(REFUSED);
      expect(host.status()).toBe(REFUSED);
      expect(host.document()).toBe(drafted);
      expect(host.canUndo()).toBe(undoable);
      expect(editorElement(host)).not.toBeNull();
      expect(refreshPluginPatchChemistry).not.toHaveBeenCalled();

      if (finish === "Enter") await typeLabel(host, "NH3+");
      await host.key(finish, { code: finish });
      expect(editorElement(host)).toBeNull();
      const label = finish === "Enter" ? { element: "NH3", formalCharge: 1 } : { element: "C", formalCharge: 0 };
      expect(atomOf(host.document(), molecule!.id, edited!.id)).toMatchObject(label);

      const landed = await run(DIRECT);
      await waitFor(() => landed.settled, "the plugin write");
      expect(landed.failure).toBeUndefined();
      expect(landed.value).toMatchObject({ applied: true });
      expect(host.status()).toBe(`${PLUGIN}: applied Set a charge`);
      expect(atomOf(host.document(), molecule!.id, other!.id)).toMatchObject({ element: "C", formalCharge: -1 });
      expect(atomOf(host.document(), molecule!.id, edited!.id)).toMatchObject(label);
      // Its own undo entry, on top of the label.
      await host.command("edit.undo");
      expect(atomOf(host.document(), molecule!.id, other!.id)?.formalCharge).toBe(0);
      expect(atomOf(host.document(), molecule!.id, edited!.id)).toMatchObject(label);
    });
  }, 60000);

  it("refuses a request removal issued at NH3+ before Enter, never verified; issued again after Enter, it lands", async () => {
    await withSessionHost({ document: ethane(true), platform, nativePalette: false }, async host => {
      registerWriter();
      const [molecule] = molecules(host.document());
      const edited = molecule!.atoms[0]!;
      Object.assign(target, { moleculeId: molecule!.id, atomId: edited.id, formalCharge: 0 });
      requestSteps.results = [];
      // The request begins with the molecule selected (its Send scope), then the user types a label.
      const command = await run(REQUEST);
      await waitFor(() => requestSteps.next.length === 1, "the request to begin");
      await openLabelEditor(host, molecule!, 52);
      await typeLabel(host, "NH3+");
      const drafted = host.document();
      const undoable = host.canUndo();
      resetSpies();

      await act(async () => { requestStep("remove"); });
      await waitFor(() => requestSteps.results.length === 1, "the refusal");
      expect(requestSteps.results[0]).toEqual({ ok: false,
        error: expect.objectContaining({ code: "busy", message: REFUSED, reason: LABEL_EDIT_WRITE_REFUSAL_REASON }) });
      expect(host.status()).toBe(REFUSED);
      expect(host.document()).toBe(drafted);
      expect(host.canUndo()).toBe(undoable);
      expect(verifyDesktopRequestWrite).not.toHaveBeenCalled();
      expect(captured.historyChecks).toBe(0);

      // Enter commits the label; the refused removal was never queued, so the molecule stays.
      await host.key("Enter", { code: "Enter" });
      expect(editorElement(host)).toBeNull();
      expect(atomOf(host.document(), molecule!.id, edited.id)).toMatchObject({ element: "NH3", formalCharge: 1, labelLiteral: true });
      await waitFor(() => requestSteps.next.length === 1, "the request to wait for its next step");
      expect(atomOf(host.document(), molecule!.id, edited.id)).toMatchObject({ element: "NH3", formalCharge: 1 });

      await act(async () => { requestStep("remove"); });
      await waitFor(() => requestSteps.results.length === 2, "the removal");
      expect(requestSteps.results[1]).toMatchObject({ ok: true });
      expect(verifyDesktopRequestWrite).toHaveBeenCalledOnce();
      expect(molecules(host.document())).toEqual([]);
      await waitFor(() => requestSteps.next.length === 1, "the request to wait for its end");
      await act(async () => { requestStep("end"); });
      await waitFor(() => command.settled, "the request command");
      expect(command.failure).toBeUndefined();
      await host.command("edit.undo");
      expect(atomOf(host.document(), molecule!.id, edited.id)).toMatchObject({ element: "NH3", formalCharge: 1 });
    });
  }, 60000);

  it("refuses accepting a proposal while a label is typed and keeps it pending; accepted after Escape, it lands", async () => {
    await withSessionHost({ document: ethane(), platform, nativePalette: false }, async host => {
      registerWriter();
      const [molecule] = molecules(host.document());
      const [edited, other] = molecule!.atoms;
      Object.assign(target, { moleculeId: molecule!.id, atomId: other!.id, formalCharge: -1 });
      const proposed = await run(PROPOSE);
      await waitFor(() => proposed.settled, "the proposal");
      const proposalId = (proposed.value as { id: string }).id;
      const accept = async () => act(async () => {
        window.dispatchEvent(new CustomEvent(ANALYSIS_WINDOW_ACTION_EVENT, { detail: { kind: "acceptPluginProposal", proposalId } }));
      });
      const pending = () => captured.runtime!.host.listProposedPatches("pending").map(proposal => proposal.id);
      await openLabelEditor(host, molecule!, 53);
      await typeLabel(host, "NH3");
      const drafted = host.document();
      const undoable = host.canUndo();
      resetSpies();

      await accept();
      await waitFor(() => host.status() === REFUSED, "the refusal");
      expect(host.document()).toBe(drafted);
      expect(host.canUndo()).toBe(undoable);
      expect(editorElement(host)).not.toBeNull();
      expect(refreshPluginPatchChemistry).not.toHaveBeenCalled();
      expect(pending()).toEqual([proposalId]);

      await host.key("Escape", { code: "Escape" });
      expect(editorElement(host)).toBeNull();
      await accept();
      await waitFor(() => atomOf(host.document(), molecule!.id, other!.id)?.formalCharge === -1, "the accepted proposal");
      expect(atomOf(host.document(), molecule!.id, edited!.id)).toMatchObject({ element: "C", formalCharge: 0 });
      expect(pending()).toEqual([]);
    });
  }, 60000);

  // The final check before apply. The write is admitted, then held where it refreshes stored chemistry
  // (after it read and planned the document); the user opens the label editor meanwhile, and may type.
  // Typed, the draft makes the write's stale-document check fail; opened only, the write reaches its
  // admission before the page-size question. Either way it is refused with the label message.
  it.each([["typed", "NH3"], ["opened", undefined]] as const)(
    "refuses a plugin write admitted before a label edit %s, at its final check, with the label message",
    async (_how, typed) => {
      await withSessionHost({ document: ethane(), platform, nativePalette: false }, async host => {
        registerWriter();
        const [molecule] = molecules(host.document());
        const [edited, other] = molecule!.atoms;
        Object.assign(target, { moleculeId: molecule!.id, atomId: other!.id, formalCharge: -1 });
        const undoableAtStart = host.canUndo();
        resetSpies();
        const release = holdChemistryRefresh();

        const write = await run(DIRECT);
        await waitFor(() => vi.mocked(refreshPluginPatchChemistry).mock.calls.length === 1, "the write to be admitted and prepared");
        await openLabelEditor(host, molecule!, 56);
        if (typed) await typeLabel(host, typed);
        const drafted = host.document();
        const undoable = host.canUndo();
        await act(async () => { release(); });

        await waitFor(() => write.settled, "the refusal");
        expect(write.failure).toBeInstanceOf(LabelEditWriteRefusal);
        expect(failureMessage(write)).toBe(REFUSED);
        expect(host.status()).toBe(REFUSED);
        expect(host.document()).toBe(drafted);
        expect(host.canUndo()).toBe(undoable);
        expect(editorElement(host)).not.toBeNull();
        expect(atomOf(host.document(), molecule!.id, other!.id)?.formalCharge).toBe(0);

        await host.key("Escape", { code: "Escape" });
        expect(editorElement(host)).toBeNull();
        expect(atomOf(host.document(), molecule!.id, edited!.id)).toMatchObject({ element: "C", formalCharge: 0 });
        expect(atomOf(host.document(), molecule!.id, other!.id)?.formalCharge).toBe(0);
        expect(host.canUndo()).toBe(undoableAtStart);
      });
    }, 60000);

  it.each([["typed", "NH3"], ["opened", undefined]] as const)(
    "refuses an accepted proposal admitted before a label edit %s, at its final check, and keeps it pending",
    async (_how, typed) => {
      await withSessionHost({ document: ethane(), platform, nativePalette: false }, async host => {
        registerWriter();
        const [molecule] = molecules(host.document());
        const [, other] = molecule!.atoms;
        Object.assign(target, { moleculeId: molecule!.id, atomId: other!.id, formalCharge: -1 });
        const proposed = await run(PROPOSE);
        await waitFor(() => proposed.settled, "the proposal");
        const proposalId = (proposed.value as { id: string }).id;
        const pending = () => captured.runtime!.host.listProposedPatches("pending").map(proposal => proposal.id);
        resetSpies();
        const release = holdChemistryRefresh();

        await act(async () => {
          window.dispatchEvent(new CustomEvent(ANALYSIS_WINDOW_ACTION_EVENT, { detail: { kind: "acceptPluginProposal", proposalId } }));
        });
        await waitFor(() => vi.mocked(refreshPluginPatchChemistry).mock.calls.length === 1, "the accept to be admitted and prepared");
        await openLabelEditor(host, molecule!, 57);
        if (typed) await typeLabel(host, typed);
        const drafted = host.document();
        const undoable = host.canUndo();
        await act(async () => { release(); });

        await waitFor(() => host.status() === REFUSED, "the refusal");
        expect(host.document()).toBe(drafted);
        expect(host.canUndo()).toBe(undoable);
        expect(editorElement(host)).not.toBeNull();
        expect(atomOf(host.document(), molecule!.id, other!.id)?.formalCharge).toBe(0);
        expect(pending()).toEqual([proposalId]);
      });
    }, 60000);

  // The label preview plans exactly what Enter commits: on a ring N that is already -1, "OH" cannot be
  // attached as a third bond, so it relabels the N, in the preview as on Enter.
  it("previews the same graph Enter commits for OH typed on a negative ring nitrogen", async () => {
    const ring = insertNativeTemplateMolecule(createPhase4Document("Label preview"), { x: 300, y: 300 }, "cyclohexane");
    const original = molecules(ring)[0]!;
    const nitrogen = applyPatches(ring, [{ op: "updateObject", objectId: original.id, changes: {
      atoms: original.atoms.map((atom, index) => index === 0 ? { ...atom, element: "N", formalCharge: -1 } : atom)
    } }]);
    await withSessionHost({ document: nitrogen, platform, nativePalette: false }, async host => {
      const [molecule] = molecules(host.document());
      await openLabelEditor(host, molecule!, 55);
      await typeLabel(host, "OH");
      const view = host.objectElement(molecule!.id);
      const preview = { atoms: Number(view.dataset.atomCount), bonds: Number(view.dataset.bondCount) };
      await host.key("Enter", { code: "Enter" });
      expect(editorElement(host)).toBeNull();
      const committed = molecules(host.document()).find(object => object.id === molecule!.id)!;
      expect(preview).toEqual({ atoms: committed.atoms.length, bonds: committed.bonds.length });
      expect(committed.atoms).toHaveLength(6);
    });
  }, 60000);
});
