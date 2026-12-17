// @vitest-environment jsdom
// A write that deletes the molecule inside a repeat unit also removes that unit's bracket pair (the write's
// repeat-unit cleanup), though its patch never names the brackets. When the user changed one of those brackets
// after the write's base (its repeat label), the write is refused whole at its commit, as a write whose own
// targets the user changed is, and the bracket and its label survive. Plugin command and assistant tool alike.

import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { applyPatch, createEmptyDocument, type BracketObject, type ChemDraftDocument, type DocumentPatch,
  type MoleculeObject } from "@chemdraft/chem-core";
import { AssistantCapabilityPermissions, PluginApiVersion, type PluginAssistantToolResult,
  type PluginCommandContext } from "@chemdraft/plugin-api";
import { queuedWriteTargetChangedMessage } from "@chemdraft/plugin-host";
import { commitUserEditForTests } from "./testing/userEditCommit";
import type { AssistantMcpEngine, McpBridgeRequest } from "./assistant/assistantMcpEngine";
import type { DesktopPluginRuntime } from "./plugins/createPluginRuntime";
import { deferred } from "./testSupport/deferred";
import { withSessionHost, expectHistory, readState } from "./testSupport/sessionAssertions";

vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
// The runtime, and an in-test MCP engine for assistant requests (jsdom has no native session host).
const captured = vi.hoisted(() => {
  const listeners = new Map<string, (message: McpBridgeRequest) => void>();
  let sessions = 0;
  const engine: AssistantMcpEngine = {
    open: async (_plugin, listener) => {
      sessions += 1;
      const sessionId = `repeat-unit-session-${sessions}`;
      listeners.set(sessionId, listener);
      return { sessionId, serverName: "chemdraft" };
    },
    close: async sessionId => { listeners.delete(sessionId); },
    respond: async () => {},
    status: async () => ({ listening: true, sessionCount: listeners.size })
  };
  return { runtime: undefined as DesktopPluginRuntime | undefined, engine };
});
vi.mock("./plugins/createPluginRuntime", async original => {
  const actual = await original<typeof import("./plugins/createPluginRuntime")>();
  return { ...actual, createPluginRuntime: (options: import("./plugins/createPluginRuntime").DesktopPluginRuntimeOptions) => {
    captured.runtime = actual.createPluginRuntime({ ...options, assistantMcpEngine: captured.engine });
    return captured.runtime;
  } };
});

const MOLECULE_ID = "unit_mol";
const OPEN_ID = "unit_open";
const CLOSE_ID = "unit_close";
const READER_PLUGIN = "Repeat Unit Reader";
const READER_COMMAND = "plugin.repeatUnitReader.write";
const READER_TITLE = "Delete What It Read";
const STALE = "was changed while the plugin was working";

/** A two-carbon molecule inside an SRU bracket pair labelled "n", with the molecule selected (the write's scope). */
function repeatUnitDocument(): ChemDraftDocument {
  const empty = createEmptyDocument();
  const pageId = empty.pages[0]!.id;
  const molecule: MoleculeObject = { id: MOLECULE_ID, type: "molecule", x: 100, y: 200, width: 60, height: 20, rotation: 0,
    style: {}, structureFormat: "smiles", structure: "CC", superatoms: [], rGroups: [],
    atoms: [
      { id: "a1", element: "C", x: 100, y: 210, formalCharge: 0 },
      { id: "a2", element: "C", x: 130, y: 210, formalCharge: 0 }
    ],
    bonds: [{ id: "b1", fromAtomId: "a1", toAtomId: "a2", order: "single" }] };
  const open: BracketObject = { id: OPEN_ID, type: "bracket", bracketKind: "square", side: "open",
    pairId: "unit_pair", repeatUnit: true, bracketUsage: "sru", containedObjectIds: [],
    x: 80, y: 180, width: 10, height: 60, rotation: 0, style: {} };
  const close: BracketObject = { ...open, id: CLOSE_ID, side: "close", x: 150, label: "n" };
  return applyPatch(empty, { op: "batch", patches: [
    ...[molecule, open, close].map(object => ({ op: "addObject" as const, pageId, object })),
    { op: "setSelection", pageId, objectIds: [MOLECULE_ID] }
  ] });
}

function objectById(document: ChemDraftDocument, id: string) {
  return document.pages.flatMap(page => page.objects).find(object => object.id === id);
}

/** The user changes the unit's repeat label (n to m) as their own committed edit, after the write's base. */
async function editRepeatLabel(host: { document: () => ChemDraftDocument }): Promise<ChemDraftDocument> {
  await act(async () => {
    expect(commitUserEditForTests(applyPatch(host.document(), { op: "updateObject", objectId: CLOSE_ID, changes: { label: "m" } }),
      "Edit Repeat Label")).toBe(true);
  });
  const edited = host.document();
  expect(objectById(edited, CLOSE_ID)).toMatchObject({ type: "bracket", label: "m" });
  return edited;
}

interface Reader {
  write: (patch: DocumentPatch) => Promise<void>;
  failure: () => unknown;
  result: () => unknown;
}

/** A plugin command that reads the active document (its write's base), then waits for the test's patch. */
async function startReader(): Promise<Reader> {
  let read: ChemDraftDocument | undefined;
  let supply!: (patch: DocumentPatch) => void;
  const built = new Promise<DocumentPatch>(resolve => { supply = resolve; });
  act(() => {
    captured.runtime!.registerPlugin({
      id: "org.chemdraft.test.repeatUnitReader", name: READER_PLUGIN, version: "0.0.1", apiVersion: `^${PluginApiVersion}`,
      entry: "test:repeat-unit-reader", permissions: ["document.read", "document.write"],
      contributes: { commands: [{ id: READER_COMMAND, title: READER_TITLE }] }
    }, { commandHandlers: {
      [READER_COMMAND]: async context => {
        read = await context.documents.getActiveDocument();
        return context.documents.applyPatch!({ reason: "Delete the unit's molecule", patch: await built });
      }
    } });
  });
  let failure: unknown;
  let result: unknown;
  let invocation!: Promise<unknown>;
  await act(async () => {
    invocation = captured.runtime!.host.invokeCommand(READER_COMMAND);
    void invocation.then(value => { result = value; }, error => { failure = error; });
  });
  for (let round = 0; round < 50 && read === undefined; round += 1) await act(async () => { await Promise.resolve(); });
  expect(read).toBeDefined();
  expect(objectById(read!, CLOSE_ID)).toMatchObject({ label: "n" });
  return { failure: () => failure, result: () => result, write: async patch => {
    await act(async () => { supply(patch); });
    await act(async () => { await invocation.catch(() => undefined); });
  } };
}

function failureText(failure: unknown, result: unknown): string {
  if (failure !== undefined) return failure instanceof Error ? failure.message : String(failure);
  return JSON.stringify(result);
}

const DELETE_MOLECULE: DocumentPatch = { op: "removeObject", objectId: MOLECULE_ID };

describe("a plugin write whose repeat-unit cleanup removes a bracket pair", () => {
  it("is refused whole when the user changed the unit's repeat label after the plugin read; the brackets and the label survive", async () => {
    await withSessionHost({ document: repeatUnitDocument(), platform: "macos" }, async host => {
      const doc0 = readState(host).document;
      const reader = await startReader();
      const edited = await editRepeatLabel(host);

      await reader.write(DELETE_MOLECULE);
      expect(reader.failure()).toBeInstanceOf(Error);
      const text = failureText(reader.failure(), reader.result());
      expect(text).toBe(queuedWriteTargetChangedMessage(CLOSE_ID, edited));
      expect(text).toContain(STALE);
      expect(host.status()).toBe(`${READER_PLUGIN}: ${text}`);
      // Nothing was written: the molecule, both brackets and the user's label stay.
      expect(host.document()).toEqual(edited);
      expect(objectById(host.document(), MOLECULE_ID)).toBeDefined();
      expect(objectById(host.document(), OPEN_ID)).toBeDefined();
      expect(objectById(host.document(), CLOSE_ID)).toMatchObject({ label: "m" });
      const { stacks } = await expectHistory(host, { past: 1, future: 0 });
      expect(stacks.past).toEqual([doc0]);
    });
  });

  it("lands without the user's edit, and its cleanup removes the bracket pair as before", async () => {
    await withSessionHost({ document: repeatUnitDocument(), platform: "macos" }, async host => {
      const doc0 = readState(host).document;
      const reader = await startReader();

      await reader.write(DELETE_MOLECULE);
      expect(reader.failure()).toBeUndefined();
      expect(reader.result()).toMatchObject({ applied: true });
      const written = host.document();
      expect(objectById(written, MOLECULE_ID)).toBeUndefined();
      expect(objectById(written, OPEN_ID)).toBeUndefined();
      expect(objectById(written, CLOSE_ID)).toBeUndefined();
      const { stacks } = await expectHistory(host, { past: 1, future: 0,
        undo: [`Undid ${READER_PLUGIN}: ${READER_TITLE}`], redo: [`Redid ${READER_PLUGIN}: ${READER_TITLE}`] });
      expect(stacks.past).toEqual([doc0]);
    });
  });
});

const ASSISTANT_PLUGIN = "org.chemdraft.test.repeatUnitAssistant";
const SEND_COMMAND = "plugin.repeatUnitAssistant.send";

/** An assistant request whose model reads the drawing (`get_document`, the write's base), waits for the test,
 *  then deletes the unit's molecule with the built-in `delete_objects` tool. Resolves with that call's result. */
async function startAssistant(edit: () => Promise<void>): Promise<PluginAssistantToolResult> {
  let outcome: unknown;
  let read: unknown;
  const edited = deferred<void>();
  act(() => {
    captured.runtime!.registerPlugin({
      id: ASSISTANT_PLUGIN, name: "Repeat Unit Assistant", version: "0.0.1", apiVersion: `^${PluginApiVersion}`,
      entry: "test:repeat-unit-assistant", permissions: [...AssistantCapabilityPermissions],
      contributes: { commands: [{ id: SEND_COMMAND, title: "Send" }] }
    }, { commandHandlers: {
      [SEND_COMMAND]: async (context: PluginCommandContext) => {
        const { requestId } = await context.assistant!.beginRequest({ prompt: "Delete the molecule", label: "Delete the molecule" });
        try {
          read = await context.assistant!.callTool({ name: "get_document", input: { includeSmiles: false } });
          await edited.promise;
          outcome = await context.assistant!.callTool({ name: "delete_objects", input: { objectIds: [MOLECULE_ID] } });
        } catch (error) { outcome = error instanceof Error ? error.message : String(error); }
        await context.assistant!.endRequest({ requestId });
      }
    } });
  });
  let invocation!: Promise<unknown>;
  await act(async () => { invocation = captured.runtime!.host.invokeCommand(SEND_COMMAND); });
  await vi.waitFor(async () => {
    await act(async () => { await Promise.resolve(); });
    if (read === undefined) throw new Error("Still waiting for the model's read");
  }, { timeout: 20_000, interval: 10 });
  expect((read as PluginAssistantToolResult).isError).toBeFalsy();
  await edit();
  await act(async () => { edited.resolve(); });
  await act(async () => { await invocation.catch(() => undefined); });
  expect(outcome).toBeDefined();
  expect(typeof outcome).not.toBe("string");
  return outcome as PluginAssistantToolResult;
}

function toolText(result: PluginAssistantToolResult): string {
  return (result.content ?? []).map(part => part.type === "text" ? part.text : "").join("\n");
}

describe("an assistant tool write whose repeat-unit cleanup removes a bracket pair", () => {
  it("is refused whole when the user changed the unit's repeat label after the model read; the brackets and the label survive", async () => {
    await withSessionHost({ document: repeatUnitDocument(), platform: "macos" }, async host => {
      const doc0 = readState(host).document;
      let edited: ChemDraftDocument | undefined;
      const outcome = await startAssistant(async () => { edited = await editRepeatLabel(host); });
      expect(outcome.isError).toBe(true);
      expect(toolText(outcome)).toContain(queuedWriteTargetChangedMessage(CLOSE_ID, edited));

      expect(host.document()).toEqual(edited);
      expect(objectById(host.document(), MOLECULE_ID)).toBeDefined();
      expect(objectById(host.document(), OPEN_ID)).toBeDefined();
      expect(objectById(host.document(), CLOSE_ID)).toMatchObject({ label: "m" });
      const { stacks } = await expectHistory(host, { past: 1, future: 0 });
      expect(stacks.past).toEqual([doc0]);
    });
  });

  it("lands without the user's edit, and its cleanup removes the bracket pair as before", async () => {
    await withSessionHost({ document: repeatUnitDocument(), platform: "macos" }, async host => {
      const doc0 = readState(host).document;
      const outcome = await startAssistant(async () => {});
      expect(outcome.isError).toBeFalsy();

      const written = host.document();
      expect(objectById(written, MOLECULE_ID)).toBeUndefined();
      expect(objectById(written, OPEN_ID)).toBeUndefined();
      expect(objectById(written, CLOSE_ID)).toBeUndefined();
      const { stacks } = await expectHistory(host, { past: 1, future: 0 });
      expect(stacks.past[0]).toEqual(expect.objectContaining({ pages: doc0.pages }));
    });
  });
});
