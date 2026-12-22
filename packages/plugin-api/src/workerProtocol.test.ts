/**
 * Unit tests for the worker-boundary protocol (ADR-0029, M34): the version-compatibility rules and
 * handshake check, plus the worker-side runtime's message handling in isolation (announcement,
 * capability request/response correlation, permission-gated context shape, panel-close forwarding).
 */
import { describe, expect, expectTypeOf, it, vi } from "vitest";

import { AssistantCapabilityPermissions, PluginApiVersion, PluginRequestLimits, parsePluginManifest, type PluginManifest,
  type PluginAppsAPI, type PluginSetupContext, type PluginStorage, type PluginWorkerRegistration } from "./index";
import {
  PLUGIN_WORKER_CAPABILITY_METHODS,
  PLUGIN_WORKER_PROTOCOL_VERSION,
  PluginWorkerErrorCodes,
  asHostToWorkerMessage,
  checkWorkerHandshake,
  isPluginApiVersionCompatible,
  supportsPluginRefusalFields,
  supportsPluginTableInsertion,
  toPluginWorkerErrorPayload,
  type HostToWorkerMessage,
  type PluginWorkerEndpoint,
  type WorkerToHostMessage
} from "./workerProtocol";
import { PluginWorkerCapabilityError, runPluginWorker } from "./workerRuntime";
import { PluginRequestErrorSchema, pluginRequestFailure } from "./requestSchemas";

describe("forward-compatible host identity", () => {
  it("keeps invocations and removes invalid host identities", () => {
    const base = { kind: "invokeCommand", commandRequestId: 1, commandId: "plugin.runtime.run" };
    expect(asHostToWorkerMessage({ ...base, host: { name: "ChemDraft", version: "1", future: true } })).toEqual({ ...base, host: { name: "ChemDraft", version: "1" } });
    expect(asHostToWorkerMessage({ ...base, host: { name: "Other", version: "1" } })).toEqual(base);
    expect(asHostToWorkerMessage({ ...base, host: 42 })).toEqual(base);
    expect(asHostToWorkerMessage({ ...base, host: Object.assign([], { name: "ChemDraft", version: "1" }) })).toEqual(base);
  });
});

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
const commandId = "plugin.runtime.run";

/** A controllable worker-side endpoint: captures what the runtime posts, and lets a test deliver
 *  host→worker messages synchronously. */
class ControlledEndpoint implements PluginWorkerEndpoint {
  readonly sent: WorkerToHostMessage[] = [];
  private listener: ((event: { data: unknown }) => void) | undefined;

  postMessage(message: unknown): void {
    this.sent.push(message as WorkerToHostMessage);
  }

  addEventListener(_type: "message", listener: (event: { data: unknown }) => void): void {
    this.listener = listener;
  }

  deliver(message: HostToWorkerMessage): void {
    this.listener?.({ data: message });
  }

  /** Deliver an arbitrary payload, to exercise the runtime's tolerance of non-protocol frames. */
  deliverRaw(data: unknown): void {
    this.listener?.({ data });
  }
}

/** Mirrors the browser's structured-clone check, including synchronous DataCloneError failures. */
class CloneCheckingEndpoint extends ControlledEndpoint {
  override postMessage(message: unknown): void {
    structuredClone(message);
    super.postMessage(message);
  }
}

function manifest(permissions: PluginManifest["permissions"]): PluginManifest {
  return parsePluginManifest({
    id: "org.test.rt",
    name: "Runtime Test",
    version: "0",
    apiVersion: "^0.1.0",
    entry: "x",
    permissions,
    contributes: {
      commands: [{ id: commandId, title: "C", requiredPermissions: permissions.filter((p) => p === "selection.read") }]
    }
  });
}

describe("plugin setup", () => {
  it("adds an optional worker hook with only the storage and chooser types", () => {
    expectTypeOf<PluginWorkerRegistration["onSetup"]>().toEqualTypeOf<
      ((context: PluginSetupContext) => void | Promise<void>) | undefined
    >();
    expectTypeOf<PluginSetupContext>().toEqualTypeOf<{
      storage?: PluginStorage;
      apps?: Pick<PluginAppsAPI, "chooseApp">;
    }>();
    expect(manifest([]).setup).toBeUndefined();
    expect(parsePluginManifest({ ...manifest([]), setup: true }).setup).toBe(true);
  });

  it("round-trips the chooser and storage with the setup invocation id", async () => {
    const endpoint = new ControlledEndpoint();
    const onSetup = vi.fn<NonNullable<PluginWorkerRegistration["onSetup"]>>(async context => {
      expect(Object.keys(context).sort()).toEqual(["apps", "storage"]);
      expect(Object.keys(context.apps!)).toEqual(["chooseApp"]);
      const reply = await context.apps!.chooseApp({ purpose: "Choose companion" });
      if (reply.status === "chosen") await context.storage!.set("companion", reply.app.appId);
    });
    runPluginWorker({
      manifest: { ...manifest(["apps.handoff", "native.execute", "plugin.storage", "document.read"]), setup: true },
      commandHandlers: {}, onSetup
    }, endpoint);
    expect(endpoint.sent[0]).toMatchObject({ kind: "ready", hasSetupHandler: true });
    expect(onSetup).not.toHaveBeenCalled();
    endpoint.deliver({ kind: "invokeSetup", commandRequestId: 14 });
    expect(endpoint.sent[1]).toMatchObject({ kind: "capabilityRequest", commandRequestId: 14, requestId: 1,
      namespace: "apps", method: "chooseApp", args: [{ purpose: "Choose companion" }] });
    endpoint.deliver({ kind: "capabilityResult", requestId: 1, ok: true,
      value: { status: "chosen", app: { appId: "opaque", displayName: "Companion" } } });
    await flush();
    expect(endpoint.sent[2]).toMatchObject({ kind: "capabilityRequest", commandRequestId: 14, requestId: 2,
      namespace: "storage", method: "set", args: ["companion", "opaque"] });
    endpoint.deliver({ kind: "capabilityResult", requestId: 2, ok: true, value: undefined });
    await flush();
    expect(endpoint.sent[3]).toMatchObject({ kind: "commandSettled", commandRequestId: 14, ok: true });
  });

  it("omits the chooser without its permission and forwards thrown hooks", async () => {
    const endpoint = new ControlledEndpoint();
    runPluginWorker({
      manifest: { ...manifest(["native.execute", "document.read"]), setup: true },
      commandHandlers: {},
      onSetup(context) {
        expect(context).toEqual({});
        throw new Error("Setup failed");
      }
    }, endpoint);
    endpoint.deliver({ kind: "invokeSetup", commandRequestId: 1 });
    await flush();
    expect(endpoint.sent[1]).toMatchObject({ kind: "commandSettled", commandRequestId: 1, ok: false,
      error: { message: "Setup failed" } });
  });
});

describe("supportsPluginTableInsertion", () => {
  it.each([
    ["^0.1.17", false], ["^0.1.18", true], ["^0.1.19", true], ["^0.1.20", true], ["^0.2.0", true], ["0.1.18", true],
    ["~0.1.17", false], [" ~0.1.18 ", true], ["invalid", false]
  ] as const)("checks the minimum of %s", (range, expected) => {
    expect(supportsPluginTableInsertion(range)).toBe(expected);
  });
});

describe("isPluginApiVersionCompatible", () => {
  it("accepts a caret range the host satisfies and rejects one it does not", () => {
    expect(isPluginApiVersionCompatible("^0.1.0", "0.1.0")).toBe(true);
    expect(isPluginApiVersionCompatible("^0.1.0", "0.1.5")).toBe(true); // 0.x caret locks the minor
    expect(isPluginApiVersionCompatible("^0.1.0", "0.2.0")).toBe(false);
    expect(isPluginApiVersionCompatible("^0.2.0", "0.1.0")).toBe(false); // host predates the minimum
    expect(isPluginApiVersionCompatible("^9.9.9", "0.1.0")).toBe(false);
  });

  it("handles exact and tilde ranges", () => {
    expect(isPluginApiVersionCompatible("0.1.0", "0.1.0")).toBe(true);
    expect(isPluginApiVersionCompatible("0.1.0", "0.1.1")).toBe(false);
    expect(isPluginApiVersionCompatible("~0.1.0", "0.1.9")).toBe(true);
    expect(isPluginApiVersionCompatible("~0.1.0", "0.2.0")).toBe(false);
  });

  it("rejects unparseable versions", () => {
    expect(isPluginApiVersionCompatible("not-a-version", "0.1.0")).toBe(false);
    expect(isPluginApiVersionCompatible("^0.1.0", "garbage")).toBe(false);
  });

  it("keeps already-published plugins installable across an additive API release", () => {
    // The NMR predictor ships from its own repository against a vendored SDK and declares `^0.1.0`.
    // Because a 0.x caret locks the MINOR, releasing an additive method as 0.2.0 would have made that
    // plugin — already downloadable, already installed — refuse to load against this host. Adding to
    // the patch instead is what keeps it working, and this test is here so a future bump has to
    // confront that rather than discover it.
    expect(isPluginApiVersionCompatible("^0.1.0", PluginApiVersion)).toBe(true);

    // And a plugin that genuinely needs the newer capability can still say so: `^0.1.1` is satisfied
    // here and correctly refused by a host that predates the method.
    expect(isPluginApiVersionCompatible("^0.1.1", PluginApiVersion)).toBe(true);
    expect(isPluginApiVersionCompatible("^0.1.1", "0.1.0")).toBe(false);
    expect(isPluginApiVersionCompatible("^0.1.2", PluginApiVersion)).toBe(true);
    expect(isPluginApiVersionCompatible("^0.1.3", "0.1.2")).toBe(false);
    expect(isPluginApiVersionCompatible("^0.1.4", PluginApiVersion)).toBe(true);
    expect(isPluginApiVersionCompatible("^0.1.4", "0.1.3")).toBe(false);
    expect(isPluginApiVersionCompatible("^0.1.5", PluginApiVersion)).toBe(true);
    expect(isPluginApiVersionCompatible("^0.1.5", "0.1.4")).toBe(false);
    expect(isPluginApiVersionCompatible("^0.1.6", PluginApiVersion)).toBe(true);
    expect(isPluginApiVersionCompatible("^0.1.6", "0.1.5")).toBe(false);
    expect(isPluginApiVersionCompatible("^0.1.7", PluginApiVersion)).toBe(true);
    expect(isPluginApiVersionCompatible("^0.1.7", "0.1.6")).toBe(false);
    expect(isPluginApiVersionCompatible("^0.1.8", PluginApiVersion)).toBe(true);
    expect(isPluginApiVersionCompatible("^0.1.8", "0.1.7")).toBe(false);
    expect(isPluginApiVersionCompatible("^0.1.9", PluginApiVersion)).toBe(true);
    expect(isPluginApiVersionCompatible("^0.1.9", "0.1.8")).toBe(false);
    expect(isPluginApiVersionCompatible("^0.1.10", PluginApiVersion)).toBe(true);
    expect(isPluginApiVersionCompatible("^0.1.10", "0.1.9")).toBe(false);
    expect(isPluginApiVersionCompatible("^0.1.11", PluginApiVersion)).toBe(true);
    expect(isPluginApiVersionCompatible("^0.1.11", "0.1.10")).toBe(false);
    expect(isPluginApiVersionCompatible("^0.1.12", PluginApiVersion)).toBe(true);
    expect(isPluginApiVersionCompatible("^0.1.12", "0.1.11")).toBe(false);
    expect(isPluginApiVersionCompatible("^0.1.13", PluginApiVersion)).toBe(true);
    expect(isPluginApiVersionCompatible("^0.1.13", "0.1.12")).toBe(false);
    expect(isPluginApiVersionCompatible("^0.1.14", PluginApiVersion)).toBe(true);
    expect(isPluginApiVersionCompatible("^0.1.14", "0.1.13")).toBe(false);
    expect(isPluginApiVersionCompatible("^0.1.15", PluginApiVersion)).toBe(true);
    expect(isPluginApiVersionCompatible("^0.1.15", "0.1.14")).toBe(false);
    expect(PluginApiVersion).toBe("0.1.30");
    expect(isPluginApiVersionCompatible("^0.1.23", PluginApiVersion)).toBe(true);
    expect(isPluginApiVersionCompatible("^0.1.24", PluginApiVersion)).toBe(true);
    expect(isPluginApiVersionCompatible("^0.1.24", "0.1.23")).toBe(false);
    expect(isPluginApiVersionCompatible("^0.1.25", PluginApiVersion)).toBe(true);
    expect(isPluginApiVersionCompatible("^0.1.25", "0.1.24")).toBe(false);
    expect(isPluginApiVersionCompatible("^0.1.26", PluginApiVersion)).toBe(true);
    expect(isPluginApiVersionCompatible("^0.1.26", "0.1.25")).toBe(false);
    expect(isPluginApiVersionCompatible("^0.1.28", PluginApiVersion)).toBe(true);
    expect(isPluginApiVersionCompatible("^0.1.29", PluginApiVersion)).toBe(true);
    expect(isPluginApiVersionCompatible("^0.1.29", "0.1.28")).toBe(false);
    expect(isPluginApiVersionCompatible("^0.1.28", "0.1.27")).toBe(false);
    expect(isPluginApiVersionCompatible("^0.1.23", "0.1.22")).toBe(false);
    expect(isPluginApiVersionCompatible("^0.1.16", PluginApiVersion)).toBe(true);
    expect(isPluginApiVersionCompatible("^0.1.16", "0.1.15")).toBe(false);
    expect(isPluginApiVersionCompatible("^0.1.17", PluginApiVersion)).toBe(true);
    expect(isPluginApiVersionCompatible("^0.1.17", "0.1.16")).toBe(false);
    expect(isPluginApiVersionCompatible("^0.1.18", PluginApiVersion)).toBe(true);
    expect(isPluginApiVersionCompatible("^0.1.18", "0.1.17")).toBe(false);
    expect(isPluginApiVersionCompatible("^0.1.19", PluginApiVersion)).toBe(true);
    expect(isPluginApiVersionCompatible("^0.1.19", "0.1.18")).toBe(false);
    expect(isPluginApiVersionCompatible("^0.1.20", PluginApiVersion)).toBe(true);
    expect(isPluginApiVersionCompatible("^0.1.21", PluginApiVersion)).toBe(true);
    expect(isPluginApiVersionCompatible("^0.1.21", "0.1.20")).toBe(false);
    expect(isPluginApiVersionCompatible("^0.1.20", "0.1.19")).toBe(false);
    expect(isPluginApiVersionCompatible("^0.1.22", PluginApiVersion)).toBe(true);
    expect(isPluginApiVersionCompatible("^0.1.22", "0.1.21")).toBe(false);
  });
});

describe("chemistry worker capability allowlist", () => {
  it("includes command-scoped table insertion", () => {
    expect(PLUGIN_WORKER_CAPABILITY_METHODS.documents).toContain("insertTable");
  });
  it("includes all chemistry methods through API 0.1.29", () => {
    expect(PLUGIN_WORKER_CAPABILITY_METHODS.chemistry).toEqual([
      "properties", "isotopeEnvelope", "nameToStructure", "structureFromSmiles", "structureToName", "embed3d", "minimize3d", "flatten3d",
      "handoffGraph", "suggestConnectionPoints", "inspectStructure", "rings"
    ]);
  });
  it("includes structureToName", () => {
    expect(PLUGIN_WORKER_CAPABILITY_METHODS.chemistry).toContain("structureToName");
  });
});

describe("tools worker capability allowlist", () => {
  it("includes every external-tools method", () => {
    expect(PLUGIN_WORKER_CAPABILITY_METHODS.tools).toEqual([
      "status", "install", "signIn", "run", "poll", "cancel", "clearConversation"
    ]);
  });
});

describe("checkWorkerHandshake", () => {
  it("passes a matching handshake", () => {
    expect(checkWorkerHandshake({ protocolVersion: PLUGIN_WORKER_PROTOCOL_VERSION, apiVersion: "^0.1.0" }, "0.1.0")).toBeUndefined();
  });

  it("reports a protocol-version mismatch", () => {
    const message = checkWorkerHandshake({ protocolVersion: PLUGIN_WORKER_PROTOCOL_VERSION + 1, apiVersion: "^0.1.0" }, "0.1.0");
    expect(message).toMatch(/protocol version/i);
  });

  it("reports an apiVersion mismatch", () => {
    const message = checkWorkerHandshake({ protocolVersion: PLUGIN_WORKER_PROTOCOL_VERSION, apiVersion: "^9.9.9" }, "0.1.0");
    expect(message).toMatch(/api version/i);
  });
});

describe("runPluginWorker", () => {
  it("runs a command when host identity is unknown or extended", async () => {
    const endpoint = new ControlledEndpoint();
    runPluginWorker({ manifest: manifest([]), commandHandlers: { [commandId]: context => context.host ?? null } }, endpoint);
    endpoint.deliverRaw({ kind: "invokeCommand", commandRequestId: 1, commandId, host: { name: "Other", version: "1" } });
    await flush();
    expect(endpoint.sent.at(-1)).toMatchObject({ kind: "commandSettled", ok: true, value: null });
    endpoint.deliverRaw({ kind: "invokeCommand", commandRequestId: 2, commandId, host: { name: "ChemDraft", version: "1", future: true } });
    await flush();
    expect(endpoint.sent.at(-1)).toMatchObject({ kind: "commandSettled", ok: true, value: { name: "ChemDraft", version: "1" } });
  });
  it.each([
    { permissions: [], allowed: false },
    { permissions: ["apps.handoff"], allowed: false },
    { permissions: ["native.execute"], allowed: false },
    { permissions: ["apps.handoff", "native.execute"], allowed: true }
  ] satisfies { permissions: PluginManifest["permissions"]; allowed: boolean }[])(
    "exposes apps only with both permissions ($permissions)",
    async ({ permissions, allowed }) => {
      const endpoint = new ControlledEndpoint();
      runPluginWorker({
        manifest: { ...manifest([]), permissions },
        commandHandlers: { [commandId]: context => context.apps ? Object.keys(context.apps) : null }
      }, endpoint);
      endpoint.deliver({ kind: "invokeCommand", commandRequestId: 1, commandId });
      await flush();
      const methods = ["chooseApp", "status", "sendFile", "runCompanion", "openCompanionOutput"];
      expect(PLUGIN_WORKER_CAPABILITY_METHODS.apps).toEqual(methods);
      expect(endpoint.sent.at(-1)).toMatchObject({ kind: "commandSettled", ok: true, value: allowed ? methods : null });
    }
  );

  it("keeps apps absent from both tool invocation paths", async () => {
    const endpoint = new ControlledEndpoint();
    const seen: boolean[] = [];
    runPluginWorker({
      manifest: { ...manifest(["apps.handoff", "native.execute"]), apiVersion: "^0.1.29" },
      commandHandlers: {},
      onAssistantToolCall: context => {
        seen.push("apps" in context);
        return { content: [] };
      },
      onToolCall: context => {
        seen.push("apps" in context);
        return { ok: true, value: null };
      }
    }, endpoint);
    endpoint.deliver({ kind: "invokeAssistantTool", commandRequestId: 1, sessionId: "s", name: "find", input: {} });
    endpoint.deliver({ kind: "invokeTool", commandRequestId: 2, call: { requestId: "r", sessionId: "s", name: "find", input: {} } });
    await flush();
    expect(seen).toEqual([false, false]);
  });

  it("relays a bounded companion retry and its attempts through the Worker (API 0.1.29)", async () => {
    const endpoint = new ControlledEndpoint();
    const request = {
      appId: "opaque", pipeline: "mofBuild", combination: "pcu", input: { extension: "xyz" as const, text: "1\n\nC 0 0 0\n" },
      retry: { inputs: ["1\nb\nC 0 0 0.01\n"], when: { step: "build", label: "Joint twist left", notEqual: 0 } }
    };
    runPluginWorker({
      manifest: { ...manifest(["apps.handoff", "native.execute"]), apiVersion: "^0.1.29" },
      commandHandlers: { [commandId]: async context => {
        const tooMany = { ...request, retry: { ...request.retry, inputs: ["a", "b", "c"] } };
        await expect(context.apps!.runCompanion(tooMany)).rejects.toMatchObject({ code: PluginWorkerErrorCodes.MalformedMessage });
        return context.apps!.runCompanion(request);
      } }
    }, endpoint);
    endpoint.deliver({ kind: "invokeCommand", commandRequestId: 1, commandId });
    await flush();
    endpoint.deliver({ kind: "capabilityResult", requestId: 1, ok: false, error: {
      code: "PluginHostError", message: "Invalid apps.runCompanion request."
    } });
    await flush();
    expect(endpoint.sent.at(-1)).toEqual({
      kind: "capabilityRequest", requestId: 2, commandRequestId: 1, namespace: "apps", method: "runCompanion", args: [request]
    });
    const done = { status: "done", steps: [], opened: true, attempts: 3, variant: 2 };
    endpoint.deliver({ kind: "capabilityResult", requestId: 2, ok: true, value: done });
    await flush();
    expect(endpoint.sent.at(-1)).toMatchObject({ kind: "commandSettled", ok: true, value: done });
  });

  it("forwards strict apps payloads without a credential and rejects extra request or result fields", async () => {
    const endpoint = new ControlledEndpoint();
    const requests = { purpose: "Send the structure" };
    runPluginWorker({
      manifest: { ...manifest(["apps.handoff", "native.execute"]), apiVersion: "^0.1.29" },
      commandHandlers: { [commandId]: async context => {
        const spoofed = { ...requests, token: "proof" };
        await expect(context.apps!.chooseApp(spoofed)).rejects.toMatchObject({ code: PluginWorkerErrorCodes.MalformedMessage });
        return context.apps!.chooseApp(requests);
      } }
    }, endpoint);
    endpoint.deliver({ kind: "invokeCommand", commandRequestId: 1, commandId });
    await flush();
    expect(endpoint.sent.filter(message => message.kind === "capabilityRequest")).toEqual([{
      kind: "capabilityRequest", requestId: 1, commandRequestId: 1, namespace: "apps", method: "chooseApp", args: [null]
    }]);
    endpoint.deliver({ kind: "capabilityResult", requestId: 1, ok: false, error: {
      code: "PluginHostError", message: "Invalid apps.chooseApp request."
    } });
    await flush();
    expect(endpoint.sent.at(-1)).toEqual({
      kind: "capabilityRequest", requestId: 2, commandRequestId: 1, namespace: "apps", method: "chooseApp", args: [requests]
    });
    endpoint.deliver({ kind: "capabilityResult", requestId: 2, ok: true, value: {
      status: "chosen", app: { appId: "opaque", displayName: "Crystal Builder", path: "/host/app" }
    } });
    await flush();
    expect(endpoint.sent.at(-1)).toMatchObject({ kind: "commandSettled", ok: false,
      error: { code: PluginWorkerErrorCodes.MalformedMessage } });
  });

  it("correlates concurrent 3D replies by id even when the second command finishes first", async () => {
    const endpoint = new ControlledEndpoint();
    runPluginWorker({ manifest: manifest(["chemistry.compute"]), commandHandlers: {
      [commandId]: ctx => ctx.chemistry!.embed3d!({ components: [{ smiles: "C" }] })
    } }, endpoint);
    endpoint.deliver({ kind: "invokeCommand", commandRequestId: 10, commandId });
    endpoint.deliver({ kind: "invokeCommand", commandRequestId: 11, commandId });
    await flush();
    const requests = endpoint.sent.filter(message => message.kind === "capabilityRequest");
    expect(requests).toHaveLength(2);
    expect(requests[0].requestId).not.toBe(requests[1].requestId);
    endpoint.deliver({ kind: "capabilityResult", requestId: requests[1].requestId, ok: true, value: { from: "second" } });
    endpoint.deliver({ kind: "capabilityResult", requestId: requests[0].requestId, ok: true, value: { from: "first" } });
    await flush();
    expect(endpoint.sent.filter(message => message.kind === "commandSettled")).toEqual([
      { kind: "commandSettled", commandRequestId: 11, ok: true, value: { from: "second" } },
      { kind: "commandSettled", commandRequestId: 10, ok: true, value: { from: "first" } }
    ]);
  });
  it("ignores late 3D success/error replies from an aborted command after the next command starts", async () => {
    const endpoint = new ControlledEndpoint();
    runPluginWorker({ manifest: manifest(["chemistry.compute"]), commandHandlers: {
      [commandId]: ctx => ctx.chemistry!.embed3d!({ components: [{ smiles: "C" }] })
    } }, endpoint);
    endpoint.deliver({ kind: "invokeCommand", commandRequestId: 10, commandId });
    await flush();
    const old = endpoint.sent.find(message => message.kind === "capabilityRequest")!;
    endpoint.deliver({ kind: "abort", commandRequestId: 10 });
    endpoint.deliver({ kind: "invokeCommand", commandRequestId: 11, commandId });
    await flush();
    const current = endpoint.sent.filter(message => message.kind === "capabilityRequest")[1];
    expect(current.requestId).not.toBe(old.requestId);
    endpoint.deliver({ kind: "capabilityResult", requestId: old.requestId, ok: true, value: { from: "cancelled" } });
    endpoint.deliver({ kind: "capabilityResult", requestId: old.requestId, ok: false, error: { code: "OLD", message: "cancelled error" } });
    endpoint.deliver({ kind: "capabilityResult", requestId: current.requestId, ok: true, value: { from: "current" } });
    await flush();
    expect(endpoint.sent.filter(message => message.kind === "commandSettled")).toEqual([
      { kind: "commandSettled", commandRequestId: 11, ok: true, value: { from: "current" } }
    ]);
  });
  it.each([false, true])("exposes all three 3D stubs only with chemistry.compute (%s)", async enabled => {
    const endpoint = new ControlledEndpoint();
    let methods: unknown[] = [];
    runPluginWorker({ manifest: manifest(enabled ? ["chemistry.compute"] : []), commandHandlers: {
      [commandId]: ctx => { methods = [ctx.chemistry?.embed3d, ctx.chemistry?.minimize3d, ctx.chemistry?.flatten3d]; }
    } }, endpoint);
    endpoint.deliver({ kind: "invokeCommand", commandRequestId: 1, commandId });
    await flush();
    for (const method of methods) expect(typeof method).toBe(enabled ? "function" : "undefined");
  });
  it("drops malformed command input before invoking plugin code", async () => {
    const endpoint = new ControlledEndpoint();
    let calls = 0;
    runPluginWorker({ manifest: manifest([]), commandHandlers: { [commandId]: () => { calls++; } } }, endpoint);
    endpoint.deliverRaw({ kind: "invokeCommand", commandRequestId: 1, commandId, input: {
      source: "panel", panelId: "panel.chat.main", sectionId: "composer", control: "prompt", text: "x".repeat(20001)
    } });
    await flush();
    expect(calls).toBe(0);
  });

  it.each([undefined, ...AssistantCapabilityPermissions])("gates the assistant stub when missing %s", async missing => {
    const permissions = AssistantCapabilityPermissions.filter(p => p !== missing && !(missing === "native.execute" && p === "assistant.run"));
    const endpoint = new ControlledEndpoint();
    let present: boolean | undefined;
    runPluginWorker({ manifest: manifest(permissions), commandHandlers: {
      [commandId]: context => { present = context.assistant !== undefined; }
    } }, endpoint);
    endpoint.deliver({ kind: "invokeCommand", commandRequestId: 1, commandId });
    await flush();
    expect(present).toBe(missing === undefined);
    expect(PLUGIN_WORKER_CAPABILITY_METHODS.assistant).toEqual([
      "listTools", "callTool", "beginRequest", "endRequest", "createToolSession", "closeToolSession"
    ]);
  });
  it.each<{ permissions: PluginManifest["permissions"]; present: boolean }>([
    { permissions: [], present: false },
    { permissions: ["assistant.run"], present: false },
    { permissions: ["native.execute"], present: false },
    { permissions: ["assistant.run", "native.execute"], present: true }
  ])("exposes tools stubs with $permissions only when both permissions are declared", async ({ permissions, present }) => {
    const endpoint = new ControlledEndpoint();
    let toolsPresent: boolean | undefined;
    runPluginWorker({
      // Exercise the runtime gate even for an unvalidated manifest with assistant.run alone.
      manifest: { ...manifest([]), permissions },
      commandHandlers: { [commandId]: (context) => { toolsPresent = context.tools !== undefined; } }
    }, endpoint);
    endpoint.deliver({ kind: "invokeCommand", commandRequestId: 1, commandId });
    await flush();
    expect(toolsPresent).toBe(present);
  });

  it("announces readiness with the protocol version and the plugin's apiVersion", () => {
    const endpoint = new ControlledEndpoint();
    runPluginWorker({ manifest: manifest(["selection.read"]), commandHandlers: {} }, endpoint);
    expect(endpoint.sent).toEqual([{ kind: "ready", protocolVersion: PLUGIN_WORKER_PROTOCOL_VERSION, apiVersion: "^0.1.0",
      hasAssistantToolHandler: false }]);
  });

  it("announces a registered assistant tool handler", () => {
    const endpoint = new ControlledEndpoint();
    runPluginWorker({ manifest: manifest([...AssistantCapabilityPermissions]), commandHandlers: {},
      onAssistantToolCall: async () => ({ content: [] }) }, endpoint);
    expect(endpoint.sent[0]).toMatchObject({ kind: "ready", hasAssistantToolHandler: true });
  });

  it("advertises request features independently and settles invalid or unhandled new messages", async () => {
    const endpoint = new ControlledEndpoint();
    const currentManifest = { ...manifest([]), apiVersion: "^0.1.26" };
    runPluginWorker({ manifest: currentManifest, commandHandlers: {}, onActiveDocumentChanged: () => {
      throw new Error("A worker without document.read cannot receive this event.");
    } }, endpoint);
    expect(endpoint.sent[0]).toEqual({
      kind: "ready", protocolVersion: 1, apiVersion: currentManifest.apiVersion,
      hasAssistantToolHandler: false, features: { requestCapabilities: true }
    });
    endpoint.deliver({ kind: "invokeTool", commandRequestId: 1, call: { requestId: "r", sessionId: "s", name: "find", input: {} } });
    endpoint.deliver({ kind: "activeDocumentChanged", notificationId: 2, event: { documentKey: "doc", sequence: 1 } });
    await flush();
    expect(endpoint.sent.slice(1)).toEqual([
      { kind: "toolCallSettled", commandRequestId: 1, result: { ok: false,
        error: { code: "missingHandler", message: expect.any(String) } } },
      { kind: "activeDocumentChangedSettled", notificationId: 2, result: { ok: false,
        error: { code: "permission", message: expect.any(String) } } }
    ]);
  });

  it("charges ordinary request tool reads to the same outbound budget as request methods", async () => {
    const endpoint = new ControlledEndpoint();
    const call = { requestId: "r", sessionId: "s", name: "read", input: {} };
    const registration = { ...manifest(["document.read", "selection.read"]), apiVersion: "^0.1.26" };
    runPluginWorker({ manifest: registration, commandHandlers: {}, onToolCall: async ctx => {
      const reads = [
        ctx.requests!.getContext({ requestId: call.requestId }),
        ctx.selection!.getSelection(),
        ...Array.from({ length: PluginRequestLimits.pendingCapabilities - 2 }, () => ctx.documents.getActiveDocument())
      ];
      await Promise.all([
        expect(ctx.documents.getActiveDocument()).rejects.toMatchObject({ code: "limit" }),
        expect(ctx.selection!.getSelection()).rejects.toMatchObject({ code: "limit" }),
        expect(ctx.requests!.getContext({ requestId: call.requestId })).resolves.toMatchObject({ ok: false, error: { code: "limit" } })
      ]);
      await Promise.all(reads);
      return { ok: true, value: null };
    } }, endpoint);
    endpoint.deliver({ kind: "invokeTool", commandRequestId: 1, call });
    const requests = endpoint.sent.filter(message => message.kind === "capabilityRequest");
    expect(requests).toHaveLength(PluginRequestLimits.pendingCapabilities);
    expect(requests.slice(0, 2).map(request => request.method)).toEqual(["getContext", "getSelection"]);
    for (const request of requests) {
      endpoint.deliver({ kind: "capabilityResult", requestId: request.requestId, ok: true, value: undefined });
    }
    await flush();
    expect(endpoint.sent.at(-1)).toEqual({ kind: "toolCallSettled", commandRequestId: 1, result: { ok: true, value: null } });
  });

  it.each([false, true])("acknowledges an aborted assistant tool only when its handler settles (reject: %s)", async reject => {
    const endpoint = new ControlledEndpoint();
    let settle!: () => void;
    let signal!: AbortSignal;
    runPluginWorker({ manifest: manifest([...AssistantCapabilityPermissions]), commandHandlers: {},
      onAssistantToolCall: (_context, _call, abort) => {
        signal = abort;
        return new Promise((resolve, fail) => { settle = () => reject ? fail(new Error("late failure")) : resolve({ content: [] }); });
      } }, endpoint);
    endpoint.deliver({ kind: "invokeAssistantTool", commandRequestId: 1, sessionId: "session", name: "lookup", input: {} });
    await flush();
    endpoint.deliver({ kind: "abort", commandRequestId: 1 });
    await flush();
    expect(signal.aborted).toBe(true);
    expect(endpoint.sent.filter(message => message.kind === "commandSettled")).toEqual([]);
    settle();
    await flush();
    expect(endpoint.sent.filter(message => message.kind === "commandSettled")).toEqual([
      expect.objectContaining({ kind: "commandSettled", commandRequestId: 1, ok: false })
    ]);
  });

  it("runs a command against capability stubs that request/await across the boundary", async () => {
    const endpoint = new ControlledEndpoint();
    runPluginWorker(
      { manifest: manifest(["selection.read"]), commandHandlers: { [commandId]: async (context) => context.selection?.getSelection() } },
      endpoint
    );
    endpoint.sent.length = 0;

    endpoint.deliver({ kind: "invokeCommand", commandRequestId: 7, commandId });
    await flush();

    const request = endpoint.sent.find((m): m is Extract<WorkerToHostMessage, { kind: "capabilityRequest" }> => m.kind === "capabilityRequest");
    expect(request).toMatchObject({ commandRequestId: 7, namespace: "selection", method: "getSelection", args: [] });

    endpoint.deliver({ kind: "capabilityResult", requestId: request!.requestId, ok: true, value: { objectIds: ["x"], molecules: [] } });
    await flush();

    const settled = endpoint.sent.find((m): m is Extract<WorkerToHostMessage, { kind: "commandSettled" }> => m.kind === "commandSettled");
    expect(settled).toMatchObject({ commandRequestId: 7, ok: true, value: { objectIds: ["x"], molecules: [] } });
  });

  it("omits selection and dialogs stubs when the manifest grants neither permission", async () => {
    const endpoint = new ControlledEndpoint();
    let sawSelection = true;
    let sawDialogs = true;
    runPluginWorker(
      {
        manifest: manifest([]),
        commandHandlers: {
          [commandId]: async (context) => {
            sawSelection = context.selection !== undefined;
            sawDialogs = context.dialogs !== undefined;
            return { ok: true };
          }
        }
      },
      endpoint
    );
    endpoint.deliver({ kind: "invokeCommand", commandRequestId: 1, commandId });
    await flush();
    expect(sawSelection).toBe(false);
    expect(sawDialogs).toBe(false);
  });

  it("omits structureToName without each of chemistry.compute, native.execute, or selection.read", async () => {
    for (const permissions of [
      ["native.execute", "selection.read"],
      ["chemistry.compute", "selection.read"],
      ["chemistry.compute", "native.execute"]
    ] as const) {
      const endpoint = new ControlledEndpoint();
      let hasMethod = true;
      runPluginWorker(
        {
          manifest: manifest([...permissions]),
          commandHandlers: {
            [commandId]: async (context) => {
              hasMethod = context.chemistry?.structureToName !== undefined;
              return { ok: true };
            }
          }
        },
        endpoint
      );
      endpoint.deliver({ kind: "invokeCommand", commandRequestId: 1, commandId });
      await flush();
      expect(hasMethod, permissions.join(", ")).toBe(false);
    }
  });

  it("offers structureToName only with all three required permissions", async () => {
    const endpoint = new ControlledEndpoint();
    let hasMethod = false;
    runPluginWorker(
      {
        manifest: manifest(["chemistry.compute", "native.execute", "selection.read"]),
        commandHandlers: {
          [commandId]: async (context) => {
            hasMethod = context.chemistry?.structureToName !== undefined;
            return { ok: true };
          }
        }
      },
      endpoint
    );
    endpoint.deliver({ kind: "invokeCommand", commandRequestId: 1, commandId });
    await flush();
    expect(hasMethod).toBe(true);
  });

  it("reports an unknown command instead of hanging", async () => {
    const endpoint = new ControlledEndpoint();
    runPluginWorker({ manifest: manifest([]), commandHandlers: {} }, endpoint);
    endpoint.sent.length = 0;
    endpoint.deliver({ kind: "invokeCommand", commandRequestId: 3, commandId: "nope" });
    await flush();
    expect(endpoint.sent[0]).toMatchObject({ kind: "commandSettled", commandRequestId: 3, ok: false });
  });

  it("reports a clone-safe failure when a command result cannot cross the worker boundary", async () => {
    const endpoint = new CloneCheckingEndpoint();
    runPluginWorker(
      {
        manifest: manifest([]),
        commandHandlers: { [commandId]: async () => ({ callback: () => undefined }) }
      },
      endpoint
    );
    endpoint.sent.length = 0;

    endpoint.deliver({ kind: "invokeCommand", commandRequestId: 4, commandId });
    await flush();

    expect(endpoint.sent).toEqual([
      expect.objectContaining({
        kind: "commandSettled",
        commandRequestId: 4,
        ok: false,
        error: expect.objectContaining({ code: "PLUGIN_WORKER_UNCLONEABLE_RESULT" })
      })
    ]);
  });

  it("aborts only capability calls belonging to the selected command", async () => {
    const endpoint = new ControlledEndpoint();
    runPluginWorker(
      {
        manifest: manifest(["selection.read"]),
        commandHandlers: { [commandId]: async (context) => context.selection?.getSelection() }
      },
      endpoint
    );
    endpoint.sent.length = 0;

    endpoint.deliver({ kind: "invokeCommand", commandRequestId: 10, commandId });
    endpoint.deliver({ kind: "invokeCommand", commandRequestId: 11, commandId });
    await flush();

    const requests = endpoint.sent.filter(
      (message): message is Extract<WorkerToHostMessage, { kind: "capabilityRequest" }> =>
        message.kind === "capabilityRequest"
    );
    expect(requests).toHaveLength(2);

    endpoint.deliver({ kind: "abort", commandRequestId: 10 });
    await flush();
    endpoint.deliver({
      kind: "capabilityResult",
      requestId: requests.find((request) => request.commandRequestId === 11)!.requestId,
      ok: true,
      value: { objectIds: ["still-running"], molecules: [] }
    });
    await flush();

    expect(endpoint.sent).toContainEqual(
      expect.objectContaining({
        kind: "commandSettled",
        commandRequestId: 11,
        ok: true,
        value: { objectIds: ["still-running"], molecules: [] }
      })
    );
    expect(
      endpoint.sent.some(
        (message) => message.kind === "commandSettled" && message.commandRequestId === 10
      )
    ).toBe(false);
  });

  it("forwards a panel-close signal to the plugin's onPanelClosed hook", () => {
    const endpoint = new ControlledEndpoint();
    let closed: string | undefined;
    runPluginWorker({ manifest: manifest([]), commandHandlers: {}, onPanelClosed: (panelId) => (closed = panelId) }, endpoint);
    endpoint.deliver({ kind: "panelClosed", panelId: "panel.review" });
    expect(closed).toBe("panel.review");
  });

  // A failure frame whose `error` payload is missing/!string must still settle the pending capability.
  // Building the rejection eagerly used to throw *before* the reject ran, and because the pending entry
  // was already removed from the map nothing could ever settle it: the handler — and the host
  // invocation waiting on it — hung forever.
  it("settles a capability call even when the host's failure payload is malformed", async () => {
    const endpoint = new ControlledEndpoint();
    runPluginWorker(
      {
        manifest: manifest(["selection.read"]),
        commandHandlers: {
          [commandId]: async (context) => {
            try {
              await context.selection?.getSelection();
              return "unexpectedly-resolved";
            } catch (error: unknown) {
              return `rejected:${(error as { code?: string }).code}`;
            }
          }
        }
      },
      endpoint
    );
    endpoint.sent.length = 0;

    endpoint.deliver({ kind: "invokeCommand", commandRequestId: 20, commandId });
    await flush();
    const request = endpoint.sent.find(
      (message): message is Extract<WorkerToHostMessage, { kind: "capabilityRequest" }> => message.kind === "capabilityRequest"
    );
    expect(request).toBeDefined();

    // `error` omitted entirely — a host bug, but the worker must not hang on it.
    endpoint.deliver({ kind: "capabilityResult", requestId: request!.requestId, ok: false } as unknown as HostToWorkerMessage);
    await flush();

    expect(endpoint.sent).toContainEqual(
      expect.objectContaining({
        kind: "commandSettled",
        commandRequestId: 20,
        ok: true,
        value: `rejected:${PluginWorkerErrorCodes.MalformedMessage}`
      })
    );
  });

  it("ignores a non-protocol message instead of throwing inside the listener", async () => {
    const endpoint = new ControlledEndpoint();
    runPluginWorker({ manifest: manifest([]), commandHandlers: { [commandId]: async () => "ok" } }, endpoint);
    endpoint.sent.length = 0;

    // `event.data` is only as trustworthy as the sender; dereferencing `.kind` on these used to throw.
    for (const hostile of [null, undefined, 42, "invokeCommand", { kind: "invokeCommand" }, { kind: "nope" }]) {
      expect(() => endpoint.deliverRaw(hostile), JSON.stringify(hostile ?? null)).not.toThrow();
    }
    expect(endpoint.sent).toEqual([]);

    // A well-formed message still works after the bad frames.
    endpoint.deliver({ kind: "invokeCommand", commandRequestId: 21, commandId });
    await flush();
    expect(endpoint.sent).toContainEqual(expect.objectContaining({ kind: "commandSettled", commandRequestId: 21, ok: true }));
  });
});

describe("refusal reason and details (API 0.1.27)", () => {
  const details = { moleculeId: "mol_3", atomId: "h", element: "H", hydrogenCount: 1 };

  it("cross the worker boundary beside the code and message, and reach the plugin's error", () => {
    const payload = toPluginWorkerErrorPayload({ code: "PluginHostError", message: "Plugin write refused.",
      reason: "hydrogen_count_unrepresentable", details });
    expect(payload).toEqual({ code: "PluginHostError", message: "Plugin write refused.", reason: "hydrogen_count_unrepresentable", details });
    expect(new PluginWorkerCapabilityError(payload)).toMatchObject({ code: "PluginHostError", message: "Plugin write refused.",
      reason: "hydrogen_count_unrepresentable", details });
    // A refusal without them stays exactly what older hosts sent.
    expect(toPluginWorkerErrorPayload({ code: "PluginHostError", message: "No." })).toEqual({ code: "PluginHostError", message: "No." });
    expect(new PluginWorkerCapabilityError({ code: "X", message: "No." })).not.toHaveProperty("reason");
  });

  it("drops a malformed reason or details without failing the refusal", () => {
    for (const [reason, bad] of [["Not Snake", { atomId: { nested: true } }], ["", [1, 2]], [7, "text"],
      ["x".repeat(65), Object.fromEntries(Array.from({ length: 17 }, (_, i) => [`k${i}`, i]))]] as const) {
      expect(toPluginWorkerErrorPayload({ code: "C", message: "M", reason, details: bad })).toEqual({ code: "C", message: "M" });
    }
    expect(toPluginWorkerErrorPayload({ code: "C", message: "M", details: { count: Number.NaN } })).toEqual({ code: "C", message: "M" });
  });

  it("are optional on a request failure, validated, and sent only to plugins whose SDK accepts them", () => {
    expect(pluginRequestFailure("invalid", "Refused.", { reason: "hydrogen_count_unrepresentable", details }))
      .toEqual({ ok: false, error: { code: "invalid", message: "Refused.", reason: "hydrogen_count_unrepresentable", details } });
    expect(pluginRequestFailure("invalid", "Refused.")).toEqual({ ok: false, error: { code: "invalid", message: "Refused." } });
    expect(PluginRequestErrorSchema.safeParse({ code: "invalid", message: "Refused.", reason: "hydrogen_count_unrepresentable", details }).success).toBe(true);
    expect(PluginRequestErrorSchema.safeParse({ code: "invalid", message: "Refused.", reason: "Bad Reason" }).success).toBe(false);
    expect(PluginRequestErrorSchema.safeParse({ code: "invalid", message: "Refused.", details: { atom: { id: "h" } } }).success).toBe(false);
    expect(["^0.1.27", "~0.1.27", "0.1.29", "^0.1.26", "^0.1.0", "bogus"].map(supportsPluginRefusalFields))
      .toEqual([true, true, true, false, false, false]);
  });
});
