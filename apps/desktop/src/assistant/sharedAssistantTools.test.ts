import { afterEach, describe, expect, it, vi } from "vitest";
import { applyPatch, createEmptyDocument, toEngineDocument, type ChemDraftDocument } from "@chemdraft/chem-core";
import {
  AssistantCapabilityPermissions, parsePluginManifest, runPluginWorker, SharedAssistantToolPermission,
  type PluginAssistantToolHandler, type PluginManifest, type PluginPermission, type PluginWorkerHandle,
  type SharedAssistantToolContribution
} from "@chemdraft/plugin-api";
import { PluginHost, type RegisterPluginOptions } from "@chemdraft/plugin-host";
import { deferred } from "../testSupport/deferred";
import { createTauriAppHandoffTransport } from "../appHandoff/transport";
import { createPluginRuntime } from "../plugins/createPluginRuntime";
import { PluginWorkerBridge } from "../plugins/PluginWorkerBridge";
import { createWorkerRoutedOptions } from "../plugins/registerBundledPlugins";
import type { NativeToolCatalog } from "../plugins/toolSessions/transport";
import { AssistantToolsController, type HandoffArming } from "./AssistantToolsController";
import { AssistantTransactions } from "./assistantTransaction";
import type { McpBridgeRequest, McpBridgeResponse } from "./assistantMcpEngine";
import type { AssistantHistoryPort } from "./historyPort";
import { testContext } from "./tools/testContext";
import { verifyDesktopRequestWrite } from "../plugins/requestWrites/normalizedWrite";

// A pass-through spy, so a test can show a refused shared write was never verified.
vi.mock("../plugins/requestWrites/normalizedWrite", async importOriginal => {
  const actual = await importOriginal<typeof import("../plugins/requestWrites/normalizedWrite")>();
  return { ...actual, verifyDesktopRequestWrite: vi.fn(actual.verifyDesktopRequestWrite) };
});

/** The desktop's atom-label editor: open, every write is refused at once (`PluginHost.admitDocumentWrite`). */
const labelEdit = { open: false };

const requester = { id: "org.test.requester", name: "Requester" };
const crystalBuilder = { id: "org.chemdraft.handoff.crystalBuilder", name: "Crystal Builder" };
const result = { content: [{ type: "text" as const, text: "Completed" }] };
const tool = (name: string, timeoutSeconds?: number): SharedAssistantToolContribution =>
  ({ name, description: `Run ${name}.`, inputSchema: { type: "object" }, ...(timeoutSeconds === undefined ? {} : { timeoutSeconds }) });

function setup(handoffArming?: HandoffArming, desktop = false, sendBinding?: { tabIds: boolean }) {
  const fixture = testContext();
  const tabId = fixture.context.tabId;
  const backgroundTab = "other-tab";
  const originals = fixture.context.getDocument()!;
  const document = toEngineDocument({ ...originals, selection: { objectIds: [fixture.text.id], pageId: originals.pages[0]!.id } });
  const tabs = new Map([[tabId, document], [backgroundTab, createEmptyDocument()]]);
  let activeTab = tabId;
  const history: { tabId: string; label: string; after: ChemDraftDocument }[] = [];
  const port: AssistantHistoryPort = {
    read: id => tabs.get(id),
    push: (id, _before, after, label, guard) => { guard?.(after); history.push({ tabId: id, label, after }); tabs.set(id, after); },
    amend: (id, after, label, guard) => { guard?.(after); Object.assign(history.at(-1)!, { tabId: id, label, after }); tabs.set(id, after); },
    select: () => {}, onUserEdit: () => () => {}, undo: () => false
  };
  const transactions = new AssistantTransactions(port);
  const listeners = new Map<string, (message: McpBridgeRequest) => void>();
  const engine = {
    open: vi.fn(async (_plugin, listener: (message: McpBridgeRequest) => void, _catalog: NativeToolCatalog,
      _assistant?: { requestId: string }) => {
      const sessionId = `session-${listeners.size}`;
      listeners.set(sessionId, listener);
      return { sessionId, serverName: "chemdraft" as const };
    }),
    close: vi.fn(async (_id: string) => {}),
    respond: vi.fn(async (_session: string, _id: string, _response: McpBridgeResponse) => {}),
    status: async () => ({ listening: true, sessionCount: listeners.size })
  };
  const provenance = { source: "catalog" as const, repository: "jgassens/ChemDraft-CrystalBuilder-Plugin", checksumVerified: true };
  const appHandoffProvenance = { forRegistration: () => provenance, forCall: () => provenance };
  const transport = vi.fn(async (..._args: unknown[]) => ({ status: "sent" }));
  const runtime = desktop ? createPluginRuntime({
    getActiveDocument: () => tabs.get(activeTab), getActiveDocumentTab: () => ({ id: activeTab }),
    getAssistantDocument: port.read, assistantMcpEngine: engine, assistantContext: () => fixture.context,
    assistantTransactions: () => transactions, appHandoffProvenance
  }) : undefined;
  // The desktop's per-tab document identity (MainWindow captureRequestDocument), with or without its tab.
  const captureDocument = sendBinding && (() => {
    const tabId = activeTab, key = `key:${tabId}`;
    return { key, read: () => tabs.get(tabId), ...(sendBinding.tabIds && { tabId }) };
  });
  const controller = runtime?.assistant ?? new AssistantToolsController({
    host: (): PluginHost => host, engine, handoffArming, getActiveTabId: () => activeTab, captureDocument,
    getSelectionIds: () => tabs.get(activeTab)!.selection.objectIds,
    readDocument: port.read, runWrite: async apply => apply(),
    transactions: () => transactions, createContext: () => fixture.context
  });
  const host = runtime?.host ?? new PluginHost({
    assistant: controller, getActiveDocument: () => tabs.get(activeTab), captureRequestDocument: captureDocument,
    appHandoffTransport: transport, appHandoffProvenance, atomLabelEditBlocksWrite: () => labelEdit.open
  });
  host.registerPlugin({ ...requester, version: "1", apiVersion: "^0.1.29", entry: "worker.js",
    permissions: AssistantCapabilityPermissions }, { onAssistantToolCall: async () => result });
  let sequence = 0;
  function bridge(sessionId: string, method: string, params?: unknown) {
    const requestId = String(++sequence);
    listeners.get(sessionId)!({ sessionId, requestId, method, params });
    return { requestId, response: async () => {
      await vi.waitFor(() => expect(engine.respond).toHaveBeenCalledWith(sessionId, requestId, expect.anything()));
      return engine.respond.mock.calls.find(call => call[0] === sessionId && call[1] === requestId)![2];
    } };
  }
  const open = async (extraTools?: SharedAssistantToolContribution[]) => {
    const { requestId } = await controller.beginRequest(requester, { prompt: "Build", label: "Shared operation" });
    return { requestId, ...await controller.createToolSession(requester, { requestId, extraTools }) };
  };
  const call = (sessionId: string, name: string, input = {}) => bridge(sessionId, "tools/call", { name, arguments: input });
  return { ...fixture, host, runtime, controller, engine, tabs, tabId, backgroundTab, history, bridge, open, call, transport,
    cancel: (sessionId: string, requestId: string) => listeners.get(sessionId)!({ sessionId, requestId, method: "cancel", params: null }),
    activate: (id: string) => { activeTab = id; },
    finish: () => { controller.closeAllForPlugin(requester.id); transactions.dispose(); } };
}

function register(
  host: PluginHost, plugin: { id: string; name: string }, assistantTools: SharedAssistantToolContribution[],
  makeOptions: (manifest: PluginManifest) => RegisterPluginOptions,
  permissions: PluginPermission[] = []
) {
  const manifest = parsePluginManifest({ ...plugin, version: "1", apiVersion: "^0.1.29", entry: "worker.js",
    permissions: [...permissions, SharedAssistantToolPermission], contributes: { assistantTools } });
  return host.registerPlugin(manifest, makeOptions(manifest));
}

function worker(manifest: PluginManifest, handler: PluginAssistantToolHandler) {
  return new PluginWorkerBridge({ pluginId: manifest.id, createWorker: () => {
    let mainListener: (event: { data: unknown }) => void;
    let workerListener: (event: { data: unknown }) => void;
    function deliver(listener: () => (event: { data: unknown }) => void, message: unknown) {
      const data = structuredClone(message);
      queueMicrotask(() => listener()({ data }));
    }
    runPluginWorker({ manifest, commandHandlers: {}, onAssistantToolCall: handler }, {
      postMessage: message => deliver(() => mainListener, message),
      addEventListener: (_type, listener) => { workerListener = listener; }
    });
    return { postMessage: message => deliver(() => workerListener, message), terminate: () => {},
      addEventListener: (type, listener) => { if (type === "message") mainListener = listener; } } as PluginWorkerHandle;
  } });
}

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); labelEdit.open = false; });

describe("shared assistant tools", () => {
  it("refuses a shared tool's write at once while the user types an atom label, and lands it called again after", async () => {
    const s = setup();
    const pageId = s.tabs.get(s.tabId)!.pages[0]!.id;
    const outcomes: string[] = [];
    try {
      register(s.host, { id: "org.test.writer", name: "Writer" }, [tool("write_shared")], () => ({
        execution: "worker",
        onAssistantToolCall: async context => {
          const object = { ...s.text, id: "shared_caption" };
          try {
            await context.documents.applyPatch!({ patch: { op: "addObject", pageId, object }, reason: "Caption" });
            outcomes.push("written");
          } catch (error) { outcomes.push((error as Error).message); }
          return result;
        }
      }), ["document.read", "selection.read", "document.write", "chemistry.compute"]);
      const { sessionId } = await s.open();
      const verify = vi.mocked(verifyDesktopRequestWrite);
      verify.mockClear();
      const before = s.tabs.get(s.tabId);
      labelEdit.open = true;
      await s.call(sessionId, "write_shared").response();
      expect(outcomes).toEqual(["Assistant: finish or cancel the label you are typing, then try again."]);
      expect(verify).not.toHaveBeenCalled();
      expect(s.history).toEqual([]);
      expect(s.tabs.get(s.tabId)).toBe(before);

      labelEdit.open = false; // Enter or Escape
      await s.call(sessionId, "write_shared").response();
      expect(outcomes.at(-1)).toBe("written");
      expect(verify).toHaveBeenCalledOnce();
      expect(s.history).toHaveLength(1);
      expect(s.tabs.get(s.tabId)!.pages[0]!.objects.map(object => object.id)).toContain("shared_caption");
    } finally { s.finish(); }
  });

  it("refuses unconfigured and mid-setup calls before arming, then allows the same session after setup", async () => {
    const arming = { armAssistantToolHandoff: vi.fn(async () => {}), disarmAssistantToolHandoff: vi.fn(async () => {}) };
    const s = setup(arming);
    const manifest = parsePluginManifest({ ...crystalBuilder, version: "1", apiVersion: "^0.1.29", entry: "worker.js", setup: true,
      permissions: [SharedAssistantToolPermission, "apps.handoff", "native.execute"],
      contributes: { assistantTools: [tool("build_framework", 600)] } });
    let finishSetup!: () => void;
    const pendingSetup = new Promise<void>(resolve => { finishSetup = resolve; });
    const handler = vi.fn(async () => result);
    const options: RegisterPluginOptions = { execution: "worker", onSetup: () => pendingSetup, onAssistantToolCall: handler };
    try {
      s.host.registerPlugin(manifest, options);
      const { sessionId } = await s.open();
      expect(await s.call(sessionId, "build_framework").response()).toMatchObject({
        result: { isError: true, content: [{ text: "Crystal Builder needs setup. Finish setup in Plugins and try again." }] }
      });
      const settingUp = s.host.runPluginSetup(manifest, options);
      expect(await s.call(sessionId, "build_framework").response()).toMatchObject({
        result: { isError: true, content: [{ text: "Crystal Builder is still being set up. Finish setup in Plugins and try again." }] }
      });
      expect(arming.armAssistantToolHandoff).not.toHaveBeenCalled();
      expect(handler).not.toHaveBeenCalled();
      finishSetup();
      await settingUp;
      expect(await s.call(sessionId, "build_framework").response()).toEqual({ result });
      expect(arming.armAssistantToolHandoff).toHaveBeenCalledOnce();
      expect(handler).toHaveBeenCalledOnce();
    } finally { finishSetup(); s.finish(); }
  });

  it("releases the call slot and disarms when cancellation arrives before native arming answers", async () => {
    const arming = {
      armAssistantToolHandoff: vi.fn(() => new Promise<void>(() => {})),
      disarmAssistantToolHandoff: vi.fn(() => new Promise<void>(() => {}))
    };
    const s = setup(arming);
    const handler = vi.fn(async () => result);
    try {
      register(s.host, crystalBuilder, [tool("build_framework")], () => ({
        execution: "worker", onAssistantToolCall: handler
      }), ["apps.handoff", "native.execute"]);
      const { sessionId } = await s.open();
      for (let i = 0; i < 5; i++) {
        const pending = s.call(sessionId, "build_framework");
        s.cancel(sessionId, pending.requestId);
        expect(await pending.response()).toMatchObject({ result: {
          isError: true, content: [{ text: expect.stringMatching(/abort|cancel/i) }]
        } });
      }
      expect(arming.armAssistantToolHandoff).toHaveBeenCalledTimes(5);
      expect(arming.disarmAssistantToolHandoff).toHaveBeenCalledTimes(5);
      expect(handler).not.toHaveBeenCalled();
    } finally { s.finish(); }
  });

  it("rechecks setup after arming and returns the refusal even if native cleanup stalls", async () => {
    let armed!: () => void;
    const arming = {
      armAssistantToolHandoff: vi.fn(() => new Promise<void>(resolve => { armed = resolve; })),
      disarmAssistantToolHandoff: vi.fn(() => new Promise<void>(() => {}))
    };
    const s = setup(arming);
    const manifest = parsePluginManifest({ ...crystalBuilder, version: "1", apiVersion: "^0.1.29", entry: "worker.js", setup: true,
      permissions: [SharedAssistantToolPermission, "apps.handoff", "native.execute"],
      contributes: { assistantTools: [tool("build_framework")] } });
    const handler = vi.fn(async () => result);
    const options: RegisterPluginOptions = { execution: "worker", onSetup: async () => {}, onAssistantToolCall: handler };
    const stopSetup = new AbortController();
    try {
      s.host.registerPlugin(manifest, options);
      await s.host.runPluginSetup(manifest, options);
      const { sessionId } = await s.open();
      const pending = s.call(sessionId, "build_framework");
      const resetting = s.host.runPluginSetup(manifest, { ...options, onSetup: () => new Promise<void>(() => {}) },
        { force: true, signal: stopSetup.signal });
      armed();
      expect(await pending.response()).toMatchObject({
        result: { isError: true, content: [{ text: "Crystal Builder is still being set up. Finish setup in Plugins and try again." }] }
      });
      expect(handler).not.toHaveBeenCalled();
      expect(arming.disarmAssistantToolHandoff).toHaveBeenCalledOnce();
      stopSetup.abort();
      await resetting;
    } finally { stopSetup.abort(); s.finish(); }
  });

  it("lists eligible owners in the session and MCP catalog and refuses every colliding shared name", async () => {
    const s = setup();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const opts = (): RegisterPluginOptions => ({ execution: "worker", onAssistantToolCall: async () => result });
    try {
      register(s.host, { id: "org.test.first", name: "First" }, ["build_framework", "duplicate", "get_document", "local"].map(name => tool(name)), opts);
      register(s.host, { id: "org.test.second", name: "Second" }, [tool("duplicate")], opts);
      expect(() => s.host.registerPlugin({ id: "org.test.ungranted", name: "Ungranted", version: "1", apiVersion: "^0.1.29",
        entry: "worker.js", permissions: [], contributes: { assistantTools: [tool("ungranted")] } }, opts()))
        .toThrow("Shared assistant tools require assistant.tools.share");
      const disabled = register(s.host, { id: "org.test.disabled", name: "Disabled" }, [tool("disabled")], opts);
      s.host.unregisterPlugin(disabled.manifest.id);
      const { sessionId, tools } = await s.open([tool("local")]);
      const catalog = s.engine.open.mock.calls[0]![2].tools;
      expect(tools).toEqual(catalog.map(({ name }) => name));
      expect(tools).toContain("build_framework");
      expect(tools).not.toContain("duplicate");
      expect(tools).not.toContain("ungranted");
      expect(tools).not.toContain("disabled");
      expect(warn.mock.calls.map(([message]) => message)).toEqual([
        expect.stringContaining("get_document"), expect.stringContaining("local"), expect.stringContaining("duplicate")
      ]);
      const reply = await s.bridge(sessionId, "tools/list").response();
      expect(reply).toMatchObject({ result: { tools: expect.arrayContaining([
        { name: "build_framework", description: "[First] Run build_framework.", inputSchema: { type: "object" } },
        { name: "local", description: "Run local.", inputSchema: { type: "object" } }
      ]) } });
    } finally { s.finish(); }
  });

  it("starts the owning worker on demand and applies only the owner's permissions", async () => {
    const s = setup();
    const owner = { id: "org.test.owner", name: "Owner" };
    let bridge: PluginWorkerBridge | undefined;
    const handler = vi.fn<PluginAssistantToolHandler>(async (context, call) => {
      expect(context.plugin.id).toBe(owner.id);
      expect(context.selection).toBeUndefined();
      expect(context.documents.applyPatch).toBeUndefined();
      expect(context.assistant).toBeUndefined();
      await expect(context.documents.getActiveDocument()).rejects.toThrow("document.read");
      expect(call).toMatchObject({ name: "build_framework", input: { topology: "pcu" } });
      return result;
    });
    try {
      register(s.host, owner, [tool("build_framework")], manifest => {
        bridge = worker(manifest, handler);
        return createWorkerRoutedOptions(manifest, bridge);
      });
      const { sessionId } = await s.open();
      expect(bridge!.hasAssistantToolHandler()).toBe(false);
      expect(await s.call(sessionId, "build_framework", { topology: "pcu" }).response()).toEqual({ result });
      expect(handler).toHaveBeenCalledOnce();
      s.host.unregisterPlugin(owner.id);
      expect(await s.call(sessionId, "build_framework").response()).toMatchObject({ result: { isError: true } });
      expect(handler).toHaveBeenCalledOnce();
    } finally { bridge?.terminate(); s.finish(); }
  });

  it("reads the Send selection and groups scoped writes into the requesting tab's undo entry", async () => {
    const s = setup();
    const pageId = s.tabs.get(s.tabId)!.pages[0]!.id;
    const patch = (objectId: string) => ({ patch: { op: "removeObject" as const, objectId }, reason: "Remove" });
    try {
      register(s.host, { id: "org.test.writer", name: "Writer" }, [tool("write_shared")], () => ({
        execution: "worker",
        onAssistantToolCall: async context => {
          expect((await context.documents.getActiveDocument())!.selection.objectIds).toEqual([s.text.id]);
          expect((await context.selection!.getSelection()).objectIds).toEqual([s.text.id]);
          const write = context.documents.applyPatch!;
          await expect(write(patch(s.molecule.id))).rejects.toThrow(/scope|selected/i);
          const object = { ...s.text, id: "shared_caption" };
          const inserted = await write({ patch: { op: "addObject", pageId, object }, reason: "Caption" });
          expect(inserted.objectIds).toContain(object.id);
          await write(patch(object.id));
          await write(patch(s.text.id));
          return result;
        }
      }), ["document.read", "selection.read", "document.write", "chemistry.compute"]);
      const { sessionId } = await s.open();
      const selected = s.tabs.get(s.tabId)!;
      s.tabs.set(s.tabId, applyPatch(selected, { op: "setSelection", objectIds: [s.molecule.id], pageId }));
      const other = s.tabs.get(s.backgroundTab);
      s.activate(s.backgroundTab);
      expect(await s.call(sessionId, "write_shared").response()).toEqual({ result });
      expect(s.history).toEqual([{ tabId: s.tabId, label: "ChemDraft Assistant: Shared operation", after: s.tabs.get(s.tabId) }]);
      expect(s.tabs.get(s.tabId)!.pages[0]!.objects.map(object => object.id)).toEqual([s.molecule.id]);
      expect(s.tabs.get(s.backgroundTab)).toBe(other);
    } finally { s.finish(); }
  });

  it.each([true, false])("binds a delayed Worker's beginRequest to the Send tab after a tab switch (host names the tab: %s)", async tabIds => {
    const s = setup(undefined, false, { tabIds });
    const command = "plugin.sender.send";
    const seen: { objectIds: string[]; selection: readonly string[] }[] = [];
    const workerReady = deferred<void>();
    const begun = deferred<{ requestId: string; sessionId: string } | Error>();
    const commandDone = deferred<void>();
    let sent: Promise<unknown> | undefined;
    try {
      register(s.host, { id: "org.test.reader", name: "Reader" }, [tool("read_shared")], () => ({
        execution: "worker",
        onAssistantToolCall: async context => {
          const document = (await context.documents.getActiveDocument())!;
          seen.push({ objectIds: document.pages[0]!.objects.map(object => object.id),
            selection: (await context.selection!.getSelection()).objectIds });
          return result;
        }
      }), ["document.read", "selection.read"]);
      s.host.registerPlugin(parsePluginManifest({ id: "org.test.sender", name: "Sender", version: "1", apiVersion: "^0.1.29",
        entry: "worker.js", permissions: AssistantCapabilityPermissions,
        contributes: { commands: [{ id: command, title: "Send" }] } }), { commandHandlers: { [command]: async context => {
        // The Worker is slow to start: the user switches tabs between Send and beginRequest.
        await workerReady.promise;
        try {
          const { requestId } = await context.assistant!.beginRequest({ prompt: "Build", label: "Shared operation" });
          const { sessionId } = await context.assistant!.createToolSession({ requestId });
          begun.resolve({ requestId, sessionId });
          // The legacy request lives as long as the command that began it.
          await commandDone.promise;
        } catch (error) { begun.resolve(error as Error); }
      } } });
      sent = s.host.commands.invoke(command, { permissions: new Set() });
      await Promise.resolve();
      s.activate(s.backgroundTab);
      workerReady.resolve();
      const outcome = await begun.promise;
      if (!tabIds) {
        // Without the tab in the binding the host cannot follow the Send tab, so it refuses rather
        // than read the tab that happens to be active.
        expect(outcome).toBeInstanceOf(Error);
        expect((outcome as Error).message).toMatch(/document tab changed before the request began/);
        return;
      }
      if (outcome instanceof Error) throw outcome;
      expect(await s.call(outcome.sessionId, "read_shared").response()).toEqual({ result });
      expect(seen).toEqual([{ objectIds: [s.molecule.id, s.text.id], selection: [s.text.id] }]);
    } finally {
      commandDone.resolve();
      await sent;
      s.finish();
    }
  });

  it.each(["deadline", "request end", "MCP cancellation"] as const)("aborts the owner's handler on %s", async reason => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const s = setup();
    let signal: AbortSignal | undefined;
    const handler: PluginAssistantToolHandler = (_context, _call, stop) => {
      signal = stop;
      return new Promise((_, reject) => stop.addEventListener("abort", () => reject(stop.reason), { once: true }));
    };
    try {
      register(s.host, { id: "org.test.delayed", name: "Delayed" }, [tool("wait", 1)],
        () => ({ execution: "worker", onAssistantToolCall: handler }));
      const { requestId, sessionId } = await s.open();
      const pending = s.call(sessionId, "wait");
      expect(signal?.aborted).toBe(false);
      if (reason === "deadline") {
        await vi.advanceTimersByTimeAsync(999);
        expect(signal?.aborted).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
      } else if (reason === "request end") await s.controller.endRequest(requester, { requestId });
      else s.cancel(sessionId, pending.requestId);
      expect(signal?.aborted).toBe(true);
      const response = await pending.response();
      expect(response).toMatchObject({ result: { isError: true, content: [{ text: expect.stringMatching(
        reason === "deadline" ? /deadline exceeded \(1 s\)/ : /cancel|abort/i
      ) }] } });
    } finally { s.finish(); }
  });

  it.each([true, false])("arms before the callback and disarms after settlement (success %s)", async success => {
    const order: string[] = [];
    const arming = {
      armAssistantToolHandoff: vi.fn<HandoffArming["armAssistantToolHandoff"]>(async () => { order.push("arm"); }),
      disarmAssistantToolHandoff: vi.fn<HandoffArming["disarmAssistantToolHandoff"]>(async () => { order.push("disarm"); })
    };
    const s = setup(arming);
    try {
      register(s.host, crystalBuilder, [tool("build_framework")], () => ({
        execution: "worker", onAssistantToolCall: async context => {
          order.push("handler");
          if (!success) throw new Error("Build failed");
          expect(await context.apps!.sendFile({ appId: "app", fileName: "notes", extension: "txt", text: "Hello" })).toEqual({ status: "sent" });
          return result;
        }
      }), ["apps.handoff", "native.execute"]);
      const { sessionId, requestId } = await s.open();
      const pending = s.call(sessionId, "build_framework", { invocationId: "untrusted" });
      const response = await pending.response();
      expect(response).toMatchObject({ result: success ? result : { isError: true, content: [{ text: "Build failed" }] } });
      expect(order).toEqual(["arm", "handler", "disarm"]);
      const { invocationId } = arming.armAssistantToolHandoff.mock.calls[0]![0];
      // The arm names the native MCP session's record of this very call.
      expect(arming.armAssistantToolHandoff).toHaveBeenCalledWith({ pluginId: crystalBuilder.id, requestId, invocationId, timeoutMs: 120_000,
        mcpSessionId: sessionId, mcpRequestId: pending.requestId });
      expect(arming.disarmAssistantToolHandoff).toHaveBeenCalledExactlyOnceWith({ pluginId: crystalBuilder.id, invocationId });
      if (success) expect(s.transport).toHaveBeenCalledWith({ pluginId: crystalBuilder.id, invocationId },
        "sendFile", expect.anything());
    } finally { s.finish(); }
  });

  it.each(["endRequest", "abandonRequest"] as const)("disarms the whole request on %s before native arm replies arrive", async action => {
    const reply = deferred<void>();
    const arming = {
      armAssistantToolHandoff: vi.fn<HandoffArming["armAssistantToolHandoff"]>(() => reply.promise),
      disarmAssistantToolHandoff: vi.fn(async () => {}),
      disarmAssistantRequestHandoffs: vi.fn(async () => {})
    };
    const s = setup(arming);
    const handler = vi.fn(async () => result);
    try {
      register(s.host, crystalBuilder, [tool("build_framework"), tool("preview_framework")], () => ({
        execution: "worker", onAssistantToolCall: handler
      }), ["apps.handoff", "native.execute"]);
      const { sessionId, requestId } = await s.open();
      const first = s.call(sessionId, "build_framework");
      const second = s.call(sessionId, "preview_framework");
      await vi.waitFor(() => expect(arming.armAssistantToolHandoff).toHaveBeenCalledTimes(2));
      if (action === "endRequest") await s.controller.endRequest(requester, { requestId });
      else s.controller.closeAllForTab(s.tabId);
      expect(arming.disarmAssistantRequestHandoffs).toHaveBeenCalledExactlyOnceWith(requestId);
      expect(await first.response()).toMatchObject({ result: { isError: true } });
      expect(await second.response()).toMatchObject({ result: { isError: true } });
      reply.resolve();
      await Promise.resolve();
      expect(handler).not.toHaveBeenCalled();
    } finally { reply.resolve(); s.finish(); }
  });

  it("refuses handoff-capable tools when the native armer is unavailable", async () => {
    const s = setup();
    const handler = vi.fn(async () => result);
    try {
      register(s.host, crystalBuilder, [tool("build_framework")], () => ({
        execution: "worker", onAssistantToolCall: handler
      }), ["apps.handoff", "native.execute"]);
      const { sessionId } = await s.open();
      expect(await s.call(sessionId, "build_framework").response()).toMatchObject({
        result: { isError: true, content: [{ text: expect.stringContaining("App handoff is unavailable") }] }
      });
      expect(handler).not.toHaveBeenCalled();
      expect(s.transport).not.toHaveBeenCalled();
    } finally { s.finish(); }
  });

  it.each(["request end", "MCP cancellation", "owner unload", "tool deadline"] as const)("disarms on %s while the worker callback is pending", async reason => {
    const arming = { armAssistantToolHandoff: vi.fn(async () => {}), disarmAssistantToolHandoff: vi.fn(async () => {}) };
    const s = setup(arming);
    if (reason === "tool deadline") vi.useFakeTimers();
    let finish!: () => void;
    const handler = vi.fn(async () => {
      await new Promise<void>(resolve => { finish = resolve; });
      return result;
    });
    try {
      register(s.host, crystalBuilder, [tool("build_framework", 600)], () => ({
        execution: "worker", onAssistantToolCall: handler
      }), ["apps.handoff", "native.execute"]);
      const { sessionId, requestId } = await s.open();
      const pending = s.call(sessionId, "build_framework");
      await vi.waitFor(() => expect(handler).toHaveBeenCalledOnce());
      if (reason === "request end") await s.controller.endRequest(requester, { requestId });
      else if (reason === "MCP cancellation") s.cancel(sessionId, pending.requestId);
      else if (reason === "owner unload") s.host.unregisterPlugin(crystalBuilder.id);
      else {
        await vi.advanceTimersByTimeAsync(80_000);
        expect(arming.disarmAssistantToolHandoff).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(520_000);
      }
      expect(await pending.response()).toMatchObject({ result: { isError: true } });
      expect(arming.disarmAssistantToolHandoff).toHaveBeenCalledOnce();
    } finally { finish?.(); s.finish(); vi.useRealTimers(); }
  });

  it("runs the owner's candidates through native confirmation and opens just one output", async () => {
    const confirm = vi.fn(async () => true);
    const launchOutput = vi.fn();
    let live: { pluginId: string; commandId: string; nonce: string } | undefined;
    let invocationId: string | undefined;
    let outputAvailable = false;
    const request = { appId: "app", pipeline: "mofBuild", candidates: ["pcu", "dia"].map(topology => ({
      parameters: { topology }, inputs: { node: { extension: "xyz" as const, text: "1\nNode\nZn 0 0 0\n" },
        edge: { extension: "xyz" as const, text: "1\nEdge\nC 0 0 0\n" } }
    })) };
    const native = vi.fn(async (command: string, args: Record<string, unknown>) => {
      if (command === "plugin:app|version") return "1.2.3";
      if (command === "app_handoff_assistant_invocation") {
        const action = args.action as Record<string, unknown>;
        if (action.phase === "arm") {
          expect(action.pluginId).toBe(crystalBuilder.id);
          invocationId = action.invocationId as string;
          live = { pluginId: crystalBuilder.id, commandId: `assistant:${invocationId}`, nonce: "a".repeat(32) };
          return live;
        }
        expect(action).toEqual({ phase: "disarm", invocation: live });
        live = undefined;
        return null;
      }
      if (command !== "app_handoff_call" || !live) throw "The native handoff invocation ended.";
      expect(args.invocation).toEqual(live);
      if (args.method === "runCompanion") {
        expect(args.request).toEqual(request);
        const approved = await confirm();
        if (!approved) return { status: "declined" };
        outputAvailable = true;
        return { status: "done", candidates: [
          { index: 0, status: "failed", code: "exit-nonzero", message: "The candidate build failed.", steps: [] },
          { index: 1, status: "done", steps: [] }
        ] };
      }
      expect(args).toMatchObject({ method: "openCompanionOutput", request: { candidate: 1 } });
      if (!outputAvailable) throw "There is no confirmed companion output left to open.";
      outputAvailable = false;
      launchOutput();
      return { status: "opened" };
    });
    vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke: native } });
    const s = setup(undefined, true);
    const manifest = parsePluginManifest({ ...crystalBuilder, version: "1", apiVersion: "^0.1.29", entry: "worker.js",
      permissions: [SharedAssistantToolPermission, "apps.handoff", "native.execute"],
      contributes: { assistantTools: [tool("build_framework", 600)] },
      companions: [{ id: "mofBuild", tool: { macos: "Contents/MacOS/xtal", windows: "xtal.exe" }, testedVersions: ["1.1.1"],
        parameters: [{ name: "topology", label: "Topology", pattern: "^[a-z]+$", maxLength: 16 }],
        steps: [{ id: "preflight", args: ["capabilities", "--json"], timeoutSeconds: 30 },
          { id: "build", args: ["run", "mof.build", "topology={param.topology}", "node={inputStem.node}", "edge={inputStem.edge}",
            "bb_dir={inputDir}", "-o", "{outputFile:cif}", "--json"], timeoutSeconds: 120,
            inputs: [{ name: "node", extension: "xyz" }, { name: "edge", extension: "xyz" }] }] }]
    });
    const handler = vi.fn<PluginAssistantToolHandler>(async (context, call) => {
      expect(context.plugin.id).toBe(crystalBuilder.id);
      expect(call.name).toBe("build_framework");
      const apps = context.apps!;
      const build = await apps.runCompanion(request);
      expect(build).toMatchObject({ status: "done", candidates: [
        { status: "failed", code: "exit-nonzero", message: "The candidate build failed." }, { status: "done" }
      ] });
      expect(await apps.openCompanionOutput!({ candidate: 1 })).toEqual({ status: "opened" });
      await expect(apps.openCompanionOutput!({ candidate: 1 })).rejects.toThrow("no confirmed companion output left");
      return result;
    });
    const ownerWorker = worker(manifest, handler);
    try {
      s.runtime!.registerPlugin(manifest, createWorkerRoutedOptions(manifest, ownerWorker));
      const { sessionId, requestId, tools } = await s.open();
      expect(tools).toContain("build_framework");
      // The catalog names the plugin each shared tool dispatches to, and the session is bound to its request.
      expect(s.engine.open.mock.calls[0]![2].tools).toContainEqual({ name: "build_framework", deadline: "requestWrite", timeoutSeconds: 600,
        sharedBy: crystalBuilder.id });
      expect(s.engine.open.mock.calls[0]![3]).toEqual({ requestId });
      expect(await s.bridge(sessionId, "tools/list").response()).toMatchObject({ result: { tools: expect.arrayContaining([
        expect.objectContaining({ name: "build_framework", description: "[Crystal Builder] Run build_framework." })
      ]) } });
      const built = s.call(sessionId, "build_framework");
      expect(await built.response()).toEqual({ result });
      expect(handler).toHaveBeenCalledOnce();
      expect(confirm).toHaveBeenCalledOnce();
      expect(launchOutput).toHaveBeenCalledOnce();
      expect(invocationId).toMatch(/^build_framework-/);
      expect(native).toHaveBeenCalledWith("app_handoff_assistant_invocation", { action: {
        phase: "arm", pluginId: crystalBuilder.id, requestId, invocationId, timeoutMs: 600_000,
        mcpSessionId: sessionId, mcpRequestId: built.requestId
      } }, undefined);
      expect(live).toBeUndefined();
      const callsAfterDisarm = native.mock.calls.length;
      await expect(createTauriAppHandoffTransport()({ pluginId: crystalBuilder.id, invocationId: invocationId! },
        "openCompanionOutput", { candidate: 1 })).rejects.toThrow("no longer armed");
      expect(native).toHaveBeenCalledTimes(callsAfterDisarm);
    } finally { ownerWorker.terminate(); s.finish(); }
  });
});
