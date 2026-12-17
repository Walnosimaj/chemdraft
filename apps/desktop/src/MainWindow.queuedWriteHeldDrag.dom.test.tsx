// @vitest-environment jsdom
// A plugin write queued while a drag is held lands after the release, and must never undo the drag.
// Ledger: queued-write-undoes-mechanism-handle-drag (owner rule 2026-12-04, decision 3).

import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { applyPatch, applyPatches, type ChemDraftDocument, type DocumentObject, type DocumentPatch, type TextObject } from "@chemdraft/chem-core";
import { AssistantCapabilityPermissions, PluginApiVersion, SharedAssistantToolPermission, type PluginAssistantToolResult,
  type PluginCommandContext, type PluginRequestResult } from "@chemdraft/plugin-api";
import { queuedWriteTargetChangedMessage } from "@chemdraft/plugin-host";
import { commitUserEditForTests } from "./testing/userEditCommit";
import type { AssistantMcpEngine, McpBridgeRequest, McpBridgeResponse } from "./assistant/assistantMcpEngine";
import type { DesktopPluginRuntime } from "./plugins/createPluginRuntime";
import { deferred } from "./testSupport/deferred";
import { readMainWindowSources } from "./testSupport/mainWindowSources";
import { sessionDriver, type SessionHost } from "./testSupport/sessionDrivers";
import { withSessionHost, expectHeld, expectHistory, readState } from "./testSupport/sessionAssertions";

vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
// The runtime, an in-test MCP engine for assistant tool sessions (jsdom has no native session host), and
// holds on the request verifier and the legacy assistant verifier, so a test can keep a write verifying
// across a gesture (and, for the legacy one, hold each call's verification on its own).
const captured = vi.hoisted(() => {
  const listeners = new Map<string, (message: McpBridgeRequest) => void>();
  const responses = new Map<string, (response: McpBridgeResponse) => void>();
  let sessions = 0;
  const engine: AssistantMcpEngine = {
    open: async (_plugin, listener) => {
      sessions += 1;
      const sessionId = `held-drag-session-${sessions}`;
      listeners.set(sessionId, listener);
      return { sessionId, serverName: "chemdraft" };
    },
    close: async sessionId => { listeners.delete(sessionId); },
    respond: async (sessionId, requestId, response) => { responses.get(`${sessionId}/${requestId}`)?.(response); },
    status: async () => ({ listening: true, sessionCount: listeners.size })
  };
  return { runtime: undefined as DesktopPluginRuntime | undefined, engine, listeners, responses,
    verify: { started: 0, hold: undefined as Promise<void> | undefined },
    legacyVerify: { started: 0, holds: [] as Promise<void>[] } };
});
vi.mock("./plugins/createPluginRuntime", async original => {
  const actual = await original<typeof import("./plugins/createPluginRuntime")>();
  // A stand-in naming engine, so a plugin can name a structure (`chemistry.structureToName`) under jsdom.
  const { fakeNamingEngine } = await import("./plugins/structureNamingTestFixtures");
  return { ...actual, createPluginRuntime: (options: import("./plugins/createPluginRuntime").DesktopPluginRuntimeOptions) => {
    captured.runtime = actual.createPluginRuntime({ ...options, assistantMcpEngine: captured.engine,
      structureNamingEngine: fakeNamingEngine(), namingCanonicalizer: { canonicalize: async () => "c1ccccc1", version: "test" } });
    return captured.runtime;
  } };
});
vi.mock("./plugins/requestWrites/normalizedWrite", async original => {
  const actual = await original<typeof import("./plugins/requestWrites/normalizedWrite")>();
  return { ...actual, verifyDesktopRequestWrite: (async (...args) => {
    captured.verify.started += 1;
    await captured.verify.hold;
    return actual.verifyDesktopRequestWrite(...args);
  }) satisfies typeof actual.verifyDesktopRequestWrite };
});
vi.mock("./assistant/normalizedWrite", async original => {
  const actual = await original<typeof import("./assistant/normalizedWrite")>();
  return { ...actual, verifyNormalizedAssistantWrite: (async (...args) => {
    const hold = captured.legacyVerify.holds.shift();
    captured.legacyVerify.started += 1;
    await hold;
    return actual.verifyNormalizedAssistantWrite(...args);
  }) satisfies typeof actual.verifyNormalizedAssistantWrite };
});

const PLUGIN_NAME = "Held Drag Writer";
const COMMAND = "plugin.heldDragWriter.write";
const COMMAND_TITLE = "Write Target";
const WAIT = `${PLUGIN_NAME}: finish the current edit to insert the result`;
const UNDO_WRITE = `Undid ${PLUGIN_NAME}: ${COMMAND_TITLE}`;
const REDO_WRITE = `Redid ${PLUGIN_NAME}: ${COMMAND_TITLE}`;
const NOTE: TextObject = { id: "held_drag_note", type: "text", x: 600, y: 900, width: 100, height: 20,
  rotation: 0, style: {}, text: "note", spans: [] };

interface PendingWrite { invocation: Promise<unknown>; settled: boolean; result: unknown; failure: unknown }

/** One plugin command whose patch the test sets just before invoking it. */
function registerWriter(): { next: (patch: DocumentPatch) => void } {
  let patch: DocumentPatch | undefined;
  act(() => {
    captured.runtime!.registerPlugin({
      id: "org.chemdraft.test.heldDragWriter", name: PLUGIN_NAME, version: "0.0.1",
      apiVersion: "^0.1.6", entry: "test:held-drag-writer", permissions: ["document.write"],
      contributes: { commands: [{ id: COMMAND, title: COMMAND_TITLE, requiredPermissions: ["document.write"] }] }
    }, { commandHandlers: {
      [COMMAND]: context => context.documents.applyPatch!({ reason: "Write the target", patch: patch! })
    } });
  });
  return { next: value => { patch = value; } };
}

async function startWrite(): Promise<PendingWrite> {
  const write: PendingWrite = { invocation: undefined as unknown as Promise<unknown>, settled: false, result: undefined, failure: undefined };
  await act(async () => {
    write.invocation = captured.runtime!.host.invokeCommand(COMMAND);
    void write.invocation.then(value => { write.result = value; write.settled = true; },
      error => { write.failure = error; write.settled = true; });
  });
  return write;
}

async function drain(done: () => boolean): Promise<void> {
  for (let round = 0; round < 50 && !done(); round += 1) {
    await act(async () => { await Promise.resolve(); });
  }
  expect(done()).toBe(true);
}

function objectIn<T extends DocumentObject["type"]>(document: ChemDraftDocument, type: T): Extract<DocumentObject, { type: T }> {
  const objects = document.pages.flatMap(page => page.objects).filter(object => object.type === type);
  expect(objects).toHaveLength(1);
  return objects[0] as Extract<DocumentObject, { type: T }>;
}

function noteIn(document: ChemDraftDocument): TextObject | undefined {
  const object = document.pages.flatMap(page => page.objects).find(candidate => candidate.id === NOTE.id);
  return object?.type === "text" ? object : undefined;
}

/** What the write reported back: the refusal names the changed object. */
function failureText(write: PendingWrite): string {
  if (write.failure !== undefined) return String(write.failure instanceof Error ? write.failure.message : write.failure);
  return JSON.stringify(write.result);
}

/** The curved-arrow fixture plus a separate text note, with the arrow and the note selected (the plugin's write scope). */
function arrowWithNote(): ChemDraftDocument {
  const base = sessionDriver("mechanism-handle").document();
  const pageId = base.pages[0]!.id;
  const arrow = objectIn(base, "mechanism-arrow");
  return applyPatches(base, [
    { op: "addObject", pageId, object: NOTE },
    { op: "setSelection", pageId, objectIds: [arrow.id, NOTE.id] }
  ]);
}

async function withHeldHandleDrag(run: (host: SessionHost, doc0: ChemDraftDocument,
  writer: ReturnType<typeof registerWriter>, release: () => Promise<void>) => Promise<void>): Promise<void> {
  const driver = sessionDriver("mechanism-handle");
  await withSessionHost({ document: arrowWithNote(), platform: "macos", tool: driver.tool }, async host => {
    const doc0 = readState(host).document;
    expect(doc0.selection.objectIds).toEqual([objectIn(doc0, "mechanism-arrow").id, NOTE.id]);
    const writer = registerWriter();
    const gesture = await driver.begin(host, { tabId: "initial" });
    let released = false;
    try {
      expect(expectHeld(host, gesture.pointerId, driver.captureOwnerKind)).toBe(gesture.ownerAtStart);
      // The handle drag previews into the live document.
      expect(host.document()).not.toBe(doc0);
      await run(host, doc0, writer, async () => {
        await gesture.release();
        released = true;
        // As the session suite does: the handle's pointerup does not reach the window, so the write gate
        // runs on its own timer in the app; a key release flushes it here without waiting for that timer.
        await host.keyUp("Shift");
      });
    } finally {
      if (!released) {
        try { await gesture.release(); } catch { await gesture.cancel(); }
      }
    }
  });
}

describe("plugin writes queued during a held curved-arrow handle drag", () => {
  it("refuses a write that would restore the arrow the drag changed; the drag stays one Undo step", async () => {
    await withHeldHandleDrag(async (host, doc0, writer, release) => {
      const original = objectIn(doc0, "mechanism-arrow");
      expect(original.controlPoints[0]).toEqual({ x: 236, y: 260 });
      // The final preview is already in the live document when the write is queued.
      expect(objectIn(host.document(), "mechanism-arrow").controlPoints[0]).toEqual({ x: 316, y: 310 });

      writer.next({ op: "updateObject", objectId: original.id, changes: { controlPoints: original.controlPoints } });
      const write = await startWrite();
      await drain(() => host.status() === WAIT);
      expect(write.settled).toBe(false);

      await release();
      await act(async () => { await write.invocation.catch(() => undefined); });
      expect(write.settled).toBe(true);

      // Refused with the specific error that names the arrow; nothing written.
      const text = failureText(write);
      expect(text).toContain(`"${original.id}"`);
      expect(text).toContain("was changed while the plugin was working");
      expect(text).toContain("nothing was written");

      const released = host.document();
      const arrow = objectIn(released, "mechanism-arrow");
      expect(arrow.controlPoints[0]).toEqual({ x: 316, y: 310 });
      expect(arrow.controlPoints.slice(1)).toEqual(original.controlPoints.slice(1));

      // One Undo entry, the drag's; Undo returns the original control points.
      const { stacks } = await expectHistory(host, { past: 1, future: 0,
        undo: ["Undid last document change"], redo: ["Redid document change"] });
      expect(stacks.past).toEqual([doc0]);
      expect(objectIn(stacks.past[0]!, "mechanism-arrow").controlPoints).toEqual(original.controlPoints);
      expect(host.document()).toEqual(released);
    });
  });

  it("applies a write on an object the drag did not touch after the release, as its own Undo entry", async () => {
    await withHeldHandleDrag(async (host, doc0, writer, release) => {
      const original = objectIn(doc0, "mechanism-arrow");
      writer.next({ op: "moveObject", objectId: NOTE.id, x: 640, y: 920 });
      const write = await startWrite();
      await drain(() => host.status() === WAIT);
      expect(write.settled).toBe(false);
      expect(noteIn(host.document())).toMatchObject({ x: 600, y: 900 });

      await release();
      await act(async () => { await write.invocation.catch(() => undefined); });
      expect(write.settled).toBe(true);
      expect(write.failure).toBeUndefined();
      expect(failureText(write)).not.toContain("was changed while the plugin was working");

      const written = host.document();
      expect(noteIn(written)).toMatchObject({ x: 640, y: 920 });
      expect(objectIn(written, "mechanism-arrow").controlPoints[0]).toEqual({ x: 316, y: 310 });

      // The drag, then the write on top: two entries, each undone on its own.
      const { stacks } = await expectHistory(host, { past: 2, future: 0,
        undo: [UNDO_WRITE, "Undid last document change"], redo: ["Redid document change", REDO_WRITE] });
      expect(stacks.past[1]).toEqual(doc0);
      const afterDrag = stacks.past[0]!;
      expect(objectIn(afterDrag, "mechanism-arrow").controlPoints[0]).toEqual({ x: 316, y: 310 });
      expect(noteIn(afterDrag)).toMatchObject({ x: 600, y: 900 });
      expect(objectIn(stacks.past[1]!, "mechanism-arrow").controlPoints).toEqual(original.controlPoints);
      expect(host.document()).toEqual(written);
    });
  });

  it("applies a write on the dragged arrow after Escape cancelled the drag back to its start", async () => {
    const driver = sessionDriver("mechanism-handle");
    await withSessionHost({ document: arrowWithNote(), platform: "macos", tool: driver.tool }, async host => {
      const doc0 = readState(host).document;
      const original = objectIn(doc0, "mechanism-arrow");
      const writer = registerWriter();
      const gesture = await driver.begin(host, { tabId: "initial" });
      let ended = false;
      try {
        expect(objectIn(host.document(), "mechanism-arrow").controlPoints[0]).toEqual({ x: 316, y: 310 });
        const written = [{ x: 250, y: 280 }, ...original.controlPoints.slice(1)];
        writer.next({ op: "updateObject", objectId: original.id, changes: { controlPoints: written } });
        const write = await startWrite();
        await drain(() => host.status() === WAIT);
        expect(write.settled).toBe(false);

        // Escape cancels the drag: the arrow is back as it started, and the gesture changed nothing.
        await host.key("Escape");
        await host.keyUp("Escape");
        await gesture.release();
        ended = true;
        await act(async () => { await write.invocation.catch(() => undefined); });
        expect(write.settled).toBe(true);
        expect(write.failure).toBeUndefined();
        expect(failureText(write)).not.toContain("was changed while the plugin was working");

        const after = host.document();
        expect(objectIn(after, "mechanism-arrow").controlPoints).toEqual(written);
        // Only the write is in the history: the cancelled drag recorded nothing.
        const { stacks } = await expectHistory(host, { past: 1, future: 0, undo: [UNDO_WRITE], redo: [REDO_WRITE] });
        expect(stacks.past).toEqual([doc0]);
        expect(host.document()).toEqual(after);
      } finally {
        if (!ended) {
          try { await gesture.release(); } catch { await gesture.cancel(); }
        }
      }
    });
  });

  it("applies two queued writes to the note during the arrow drag; the second keeps the first's move", async () => {
    await withHeldHandleDrag(async (host, doc0, writer, release) => {
      writer.next({ op: "moveObject", objectId: NOTE.id, x: 640, y: 920 });
      const first = await startWrite();
      await drain(() => host.status() === WAIT);
      writer.next({ op: "updateObject", objectId: NOTE.id, changes: { text: "renamed" } });
      const second = await startWrite();
      for (let round = 0; round < 10; round += 1) await act(async () => { await Promise.resolve(); });
      expect(first.settled).toBe(false);
      expect(second.settled).toBe(false);

      await release();
      await act(async () => { await Promise.all([first.invocation, second.invocation].map(write => write.catch(() => undefined))); });
      expect(first.failure).toBeUndefined();
      expect(second.failure).toBeUndefined();
      expect(failureText(second)).not.toContain("was changed while the plugin was working");

      const written = host.document();
      expect(noteIn(written)).toMatchObject({ x: 640, y: 920, text: "renamed" });
      expect(objectIn(written, "mechanism-arrow").controlPoints[0]).toEqual({ x: 316, y: 310 });
      // The drag, then each write as its own entry.
      const { stacks } = await expectHistory(host, { past: 3, future: 0,
        undo: [UNDO_WRITE, UNDO_WRITE, "Undid last document change"] });
      expect(stacks.past[2]).toEqual(doc0);
      expect(noteIn(stacks.past[0]!)).toMatchObject({ x: 640, y: 920, text: "note" });
    });
  });
});

// The same check covers every gesture the write gate waits for: one that previews into the live document
// (rotate: refused through the gesture's start document) and one that previews in an overlay and changes
// the molecule only on release (bond from an atom: refused through the queue-time document).
const OTHER_GESTURES = [
  { id: "rotate-molecule", undo: "Undid last document change", redo: "Redid document change" },
  { id: "bond-draw", undo: "Undid Add Bond", redo: "Redid Add Bond" }
] as const;

describe("plugin writes queued during other held gestures", () => {
  OTHER_GESTURES.forEach(({ id, undo, redo }) => {
    it(`${id}: refuses a write on the molecule the gesture changed; the gesture stays one Undo step`, async () => {
      const driver = sessionDriver(id);
      const base = driver.document();
      const molecule = objectIn(base, "molecule");
      const fixture = applyPatches(base, [{ op: "setSelection", pageId: base.pages[0]!.id, objectIds: [molecule.id] }]);
      await withSessionHost({ document: fixture, platform: "windows", tool: driver.tool }, async host => {
        await driver.prepare?.(host);
        const doc0 = readState(host).document;
        const writer = registerWriter();
        const gesture = await driver.begin(host, { tabId: "initial" });
        let released = false;
        let write: PendingWrite | undefined;
        try {
          expect(host.document() !== doc0).toBe(driver.previewsInDocument);
          // A patch built from the molecule as it was before the gesture.
          const { id: _id, type: _type, ...fields } = objectIn(doc0, "molecule");
          writer.next({ op: "updateObject", objectId: molecule.id, changes: fields });
          write = await startWrite();
          await drain(() => host.status() === WAIT);
          expect(write.settled).toBe(false);
          await gesture.release();
          released = true;
          await host.keyUp("Shift");
          await act(async () => { await write!.invocation.catch(() => undefined); });
          expect(write.settled).toBe(true);
          const text = failureText(write);
          expect(text).toContain(`"${molecule.id}"`);
          expect(text).toContain("was changed while the plugin was working");

          // The status line carries the refusal; the gesture's own result stays committed.
          expect(host.status()).toBe(`${PLUGIN_NAME}: ${text}`);
          const released_ = host.document();
          const kept = objectIn(released_, "molecule");
          expect(kept).not.toEqual(objectIn(doc0, "molecule"));
          if (id === "bond-draw") expect(kept.atoms).toHaveLength(molecule.atoms.length + 1);
          else expect(kept.transform?.rotationDegrees).toBeCloseTo(90, 6);
          const { stacks } = await expectHistory(host, { past: 1, future: 0, undo: [undo], redo: [redo] });
          expect(stacks.past).toEqual([doc0]);
          expect(host.document()).toEqual(released_);
        } finally {
          if (!released) {
            try { await gesture.release(); } catch { await gesture.cancel(); }
          }
          if (write && !write.settled) await act(async () => { await write!.invocation.catch(() => undefined); });
        }
      });
    });
  });
});

// A request-bound write (documents.applyRequestPatch) waits behind a held gesture in the same gate, but its
// patch is authored by the plugin from whatever it read earlier. Its own staleness rule compares the
// targets with the document it read when the write began, which during a previewing drag is already the
// preview the release commits unchanged, so only the queued-write target check stops it undoing the drag.
const REQUEST_PLUGIN = "Held Drag Request";
const REQUEST_COMMAND = "plugin.heldDragRequest.write";
const REQUEST_LABEL = "Request write";

interface RequestWriter {
  /** Resolves once the request is open and waiting for the patch. */
  ready: () => boolean;
  write: (patch: DocumentPatch) => void;
  result: () => PluginRequestResult<unknown> | undefined;
  invocation: Promise<unknown>;
}

async function startRequest(): Promise<RequestWriter> {
  let supply: ((patch: DocumentPatch) => void) | undefined;
  let result: PluginRequestResult<unknown> | undefined;
  act(() => {
    captured.runtime!.registerPlugin({
      id: "org.chemdraft.test.heldDragRequest", name: REQUEST_PLUGIN, version: "0.0.1",
      apiVersion: `^${PluginApiVersion}`, entry: "test:held-drag-request",
      permissions: ["document.read", "selection.read", "document.write", "chemistry.compute"],
      contributes: { commands: [{ id: REQUEST_COMMAND, title: "Write through a request" }] }
    }, { commandHandlers: {
      [REQUEST_COMMAND]: async context => {
        const begun = await context.requests!.begin({ label: REQUEST_LABEL });
        if (!begun.ok) throw new Error(begun.error.message);
        const { requestId } = begun.value;
        const patch = await new Promise<DocumentPatch>(resolve => { supply = resolve; });
        result = await context.documents.applyRequestPatch!({ requestId, patch: patch as never });
        await context.requests!.end({ requestId });
      }
    } });
  });
  let invocation!: Promise<unknown>;
  await act(async () => { invocation = captured.runtime!.host.invokeCommand(REQUEST_COMMAND); });
  const writer: RequestWriter = { ready: () => supply !== undefined, write: patch => supply!(patch), result: () => result, invocation };
  await drain(writer.ready);
  return writer;
}

async function settleRequest(writer: RequestWriter): Promise<void> {
  await act(async () => { await writer.invocation.catch(() => undefined); });
  await drain(() => writer.result() !== undefined);
}

describe("request-bound writes queued during a held gesture", () => {
  it("curved-arrow handle drag: refuses a request write that would restore the arrow; the drag stays one Undo step", async () => {
    const driver = sessionDriver("mechanism-handle");
    await withSessionHost({ document: arrowWithNote(), platform: "macos", tool: driver.tool }, async host => {
      const doc0 = readState(host).document;
      const original = objectIn(doc0, "mechanism-arrow");
      // The request opens, and the plugin reads the arrow, before the drag starts.
      const request = await startRequest();
      const gesture = await driver.begin(host, { tabId: "initial" });
      let released = false;
      try {
        expect(objectIn(host.document(), "mechanism-arrow").controlPoints[0]).toEqual({ x: 316, y: 310 });
        await act(async () => { request.write({ op: "updateObject", objectId: original.id, changes: { controlPoints: original.controlPoints } }); });
        for (let round = 0; round < 10; round += 1) await act(async () => { await Promise.resolve(); });
        // It waits behind the held drag.
        expect(request.result()).toBeUndefined();
        await gesture.release();
        released = true;
        await host.keyUp("Shift");
        await settleRequest(request);
      } finally {
        if (!released) {
          try { await gesture.release(); } catch { await gesture.cancel(); }
        }
      }
      const result = request.result()!;
      expect(result.ok).toBe(false);
      const error = (result as Extract<PluginRequestResult<unknown>, { ok: false }>).error;
      expect(error.code).toBe("stale");
      expect(error.message).toContain(`"${original.id}"`);
      expect(error.message).toContain("was changed while the plugin was working");

      const kept = host.document();
      expect(objectIn(kept, "mechanism-arrow").controlPoints[0]).toEqual({ x: 316, y: 310 });
      const { stacks } = await expectHistory(host, { past: 1, future: 0,
        undo: ["Undid last document change"], redo: ["Redid document change"] });
      expect(stacks.past).toEqual([doc0]);
      expect(host.document()).toEqual(kept);
    });
  });

  it("molecule rotate: refuses a request write that would restore the molecule; the rotate stays one Undo step", async () => {
    const driver = sessionDriver("rotate-molecule");
    const base = driver.document();
    const molecule = objectIn(base, "molecule");
    const fixture = applyPatches(base, [{ op: "setSelection", pageId: base.pages[0]!.id, objectIds: [molecule.id] }]);
    await withSessionHost({ document: fixture, platform: "windows", tool: driver.tool }, async host => {
      await driver.prepare?.(host);
      const doc0 = readState(host).document;
      const request = await startRequest();
      const gesture = await driver.begin(host, { tabId: "initial" });
      let released = false;
      try {
        const { id: _id, type: _type, ...fields } = objectIn(doc0, "molecule");
        await act(async () => { request.write({ op: "updateObject", objectId: molecule.id, changes: fields }); });
        for (let round = 0; round < 10; round += 1) await act(async () => { await Promise.resolve(); });
        expect(request.result()).toBeUndefined();
        await gesture.release();
        released = true;
        await host.keyUp("Shift");
        await settleRequest(request);
      } finally {
        if (!released) {
          try { await gesture.release(); } catch { await gesture.cancel(); }
        }
      }
      const result = request.result()!;
      expect(result.ok).toBe(false);
      const error = (result as Extract<PluginRequestResult<unknown>, { ok: false }>).error;
      expect(error.code).toBe("stale");
      expect(error.message).toContain(`"${molecule.id}"`);
      expect(error.message).toContain("was changed while the plugin was working");
      const kept = host.document();
      expect(objectIn(kept, "molecule").transform?.rotationDegrees).toBeCloseTo(90, 6);
      const { stacks } = await expectHistory(host, { past: 1, future: 0,
        undo: ["Undid last document change"], redo: ["Redid document change"] });
      expect(stacks.past).toEqual([doc0]);
      expect(host.document()).toEqual(kept);
    });
  });

  it("curved-arrow handle drag: a request write on an object the drag did not touch lands after the release as its own Undo entry", async () => {
    const driver = sessionDriver("mechanism-handle");
    await withSessionHost({ document: arrowWithNote(), platform: "macos", tool: driver.tool }, async host => {
      const doc0 = readState(host).document;
      const request = await startRequest();
      const gesture = await driver.begin(host, { tabId: "initial" });
      let released = false;
      try {
        await act(async () => { request.write({ op: "moveObject", objectId: NOTE.id, x: 640, y: 920 }); });
        for (let round = 0; round < 10; round += 1) await act(async () => { await Promise.resolve(); });
        expect(request.result()).toBeUndefined();
        expect(noteIn(host.document())).toMatchObject({ x: 600, y: 900 });
        await gesture.release();
        released = true;
        await host.keyUp("Shift");
        await settleRequest(request);
      } finally {
        if (!released) {
          try { await gesture.release(); } catch { await gesture.cancel(); }
        }
      }
      expect(request.result()).toMatchObject({ ok: true });
      const written = host.document();
      expect(noteIn(written)).toMatchObject({ x: 640, y: 920 });
      expect(objectIn(written, "mechanism-arrow").controlPoints[0]).toEqual({ x: 316, y: 310 });
      const { stacks } = await expectHistory(host, { past: 2, future: 0,
        undo: [`Undid ${REQUEST_LABEL}`, "Undid last document change"],
        redo: ["Redid document change", `Redid ${REQUEST_LABEL}`] });
      expect(stacks.past[1]).toEqual(doc0);
      expect(objectIn(stacks.past[0]!, "mechanism-arrow").controlPoints[0]).toEqual({ x: 316, y: 310 });
      expect(noteIn(stacks.past[0]!)).toMatchObject({ x: 600, y: 900 });
    });
  });

  // r3 finding 2: a commit to a parked tab is checked exactly as one to the showing tab.
  it("curved-arrow handle drag on tab A, then a switch to tab B: the request write to A is refused in the parked tab", async () => {
    const driver = sessionDriver("mechanism-handle");
    await withSessionHost({ document: arrowWithNote(), platform: "macos", tool: driver.tool }, async host => {
      const doc0 = readState(host).document;
      const original = objectIn(doc0, "mechanism-arrow");
      expect(host.activeTabId()).toBe("initial");
      const request = await startRequest();
      const gesture = await driver.begin(host, { tabId: "initial" });
      let released = false;
      const hold = deferred<void>();
      const verified = captured.verify.started;
      captured.verify.hold = hold.promise;
      let tabB: ReturnType<typeof readState> | undefined;
      try {
        // Verification starts during the drag and is held until tab B shows.
        await act(async () => { request.write({ op: "updateObject", objectId: original.id, changes: { controlPoints: original.controlPoints } }); });
        await drain(() => captured.verify.started > verified);
        await gesture.release();
        released = true;
        await host.keyUp("Shift");
        await host.command("document.new");
        expect(host.activeTabId()).not.toBe("initial");
        tabB = readState(host);
        expect(request.result()).toBeUndefined();
        await act(async () => { hold.resolve(); });
        await settleRequest(request);
      } finally {
        captured.verify.hold = undefined;
        hold.resolve();
        if (!released) {
          try { await gesture.release(); } catch { await gesture.cancel(); }
        }
      }
      const result = request.result()!;
      expect(result.ok).toBe(false);
      const error = (result as Extract<PluginRequestResult<unknown>, { ok: false }>).error;
      expect(error.code).toBe("stale");
      expect(error.message).toContain(`"${original.id}"`);
      expect(error.message).toContain("was changed while the plugin was working");
      // Tab B is as it opened; tab A keeps the drag as its one Undo entry.
      expect(readState(host).document).toEqual(tabB!.document);
      await expectHistory(host, { past: 0, future: 0 });
      await host.command("document.previousTab");
      expect(host.activeTabId()).toBe("initial");
      const kept = host.document();
      expect(objectIn(kept, "mechanism-arrow").controlPoints[0]).toEqual({ x: 316, y: 310 });
      const { stacks } = await expectHistory(host, { past: 1, future: 0,
        undo: ["Undid last document change"], redo: ["Redid document change"] });
      expect(stacks.past).toEqual([doc0]);
      expect(host.document()).toEqual(kept);
    });
  });
});

// The ChemDraft assistant's own tools (`assistant.callTool`, the legacy assistant transaction). The write
// gate runs the tool's host write, which commits only after the host's own document read; the commit must
// still be checked against the gesture the write waited behind. During a drag that previews into the live
// document the tool planned against the preview, so its own dependency check sees no change.
const ASSISTANT_PLUGIN = "org.chemdraft.test.heldDragAssistant";
const SEND_COMMAND = "plugin.heldDragAssistant.send";

interface AssistantRun {
  invocation: Promise<unknown>;
  /** Resolves once the request is open. */
  opened: () => boolean;
  /** Lets the handler go on to its tool step. */
  go: () => void;
  /** What the tool step reported: its result, or its error message. */
  outcome: () => unknown;
}

/** The requesting plugin's own assistant tool (`createToolSession` extra tools), called through its session. */
type OwnToolHandler = (context: PluginCommandContext, call: { name: string; input: unknown }) => Promise<PluginAssistantToolResult>;

/** `readsAtSend`: the Send command reads the document before it begins the request, as an assistant that
 *  hands the model the drawing in its prompt does. `ownTool`: the assistant plugin's own tool handler. */
async function startAssistant(step: (context: PluginCommandContext, requestId: string) => Promise<unknown>,
  extra: () => void = () => {}, readsAtSend = false, ownTool?: OwnToolHandler): Promise<AssistantRun> {
  const gate = deferred<void>();
  let opened = false;
  let outcome: unknown;
  act(() => {
    extra();
    captured.runtime!.registerPlugin({
      id: ASSISTANT_PLUGIN, name: "Held Drag Assistant", version: "0.0.1", apiVersion: `^${PluginApiVersion}`,
      entry: "test:held-drag-assistant", permissions: [...AssistantCapabilityPermissions],
      contributes: { commands: [{ id: SEND_COMMAND, title: "Send" }] }
    }, { commandHandlers: {
      [SEND_COMMAND]: async context => {
        if (readsAtSend) expect(await context.documents.getActiveDocument()).toBeDefined();
        const { requestId } = await context.assistant!.beginRequest({ prompt: "Edit the arrow", label: "Edit the arrow" });
        opened = true;
        await gate.promise;
        try { outcome = await step(context, requestId); }
        catch (error) { outcome = error instanceof Error ? error.message : String(error); }
        await context.assistant!.endRequest({ requestId });
      }
    }, ...(ownTool && { onAssistantToolCall: ownTool }) });
  });
  let invocation!: Promise<unknown>;
  await act(async () => { invocation = captured.runtime!.host.invokeCommand(SEND_COMMAND); });
  const run: AssistantRun = { invocation, opened: () => opened, go: () => gate.resolve(), outcome: () => outcome };
  await drain(run.opened);
  return run;
}

describe("assistant tool writes queued during a held curved-arrow handle drag", () => {
  it("legacy assistant tool: refuses a restyle of the arrow the drag changed; the drag stays one Undo step", async () => {
    const driver = sessionDriver("mechanism-handle");
    await withSessionHost({ document: arrowWithNote(), platform: "macos", tool: driver.tool }, async host => {
      const doc0 = readState(host).document;
      const original = objectIn(doc0, "mechanism-arrow");
      const run = await startAssistant(context => context.assistant!.callTool({ name: "style_objects",
        input: { objectIds: [original.id], style: { color: "#123456" } } }));
      const gesture = await driver.begin(host, { tabId: "initial" });
      let released = false;
      try {
        // The tool plans against the live preview, which the release commits unchanged.
        expect(objectIn(host.document(), "mechanism-arrow").controlPoints[0]).toEqual({ x: 316, y: 310 });
        await act(async () => { run.go(); });
        for (let round = 0; round < 10; round += 1) await act(async () => { await Promise.resolve(); });
        expect(run.outcome()).toBeUndefined();
        await gesture.release();
        released = true;
        await host.keyUp("Shift");
        await act(async () => { await run.invocation.catch(() => undefined); });
      } finally {
        if (!released) {
          try { await gesture.release(); } catch { await gesture.cancel(); }
        }
      }
      const reported = JSON.stringify(run.outcome());
      expect(reported).toContain(`\\"${original.id}\\"`);
      expect(reported).toContain("was changed while the plugin was working");

      const kept = host.document();
      const arrow = objectIn(kept, "mechanism-arrow");
      expect(arrow.controlPoints[0]).toEqual({ x: 316, y: 310 });
      expect(arrow.style).toEqual(original.style);
      const { stacks } = await expectHistory(host, { past: 1, future: 0,
        undo: ["Undid last document change"], redo: ["Redid document change"] });
      expect(stacks.past).toEqual([doc0]);
      expect(host.document()).toEqual(kept);
    });
  });

  // r3 finding 1: the tool call began during the drag, and its verification outlasts it, so the write
  // reaches the gate with no gesture held. It is based on the document as the call began.
  it("legacy assistant tool whose verification outlasts the drag: refused at its commit; the drag stays one Undo step", async () => {
    const driver = sessionDriver("mechanism-handle");
    await withSessionHost({ document: arrowWithNote(), platform: "macos", tool: driver.tool }, async host => {
      const doc0 = readState(host).document;
      const original = objectIn(doc0, "mechanism-arrow");
      const hold = deferred<void>();
      const run = await startAssistant(context => context.assistant!.callTool({ name: "style_objects",
        input: { objectIds: [original.id], style: { color: "#123456" } } }));
      const gesture = await driver.begin(host, { tabId: "initial" });
      let released = false;
      const verified = captured.legacyVerify.started;
      captured.legacyVerify.holds = [hold.promise];
      try {
        await act(async () => { run.go(); });
        await drain(() => captured.legacyVerify.started > verified);
        await gesture.release();
        released = true;
        await host.keyUp("Shift");
        for (let round = 0; round < 10; round += 1) await act(async () => { await Promise.resolve(); });
        // Still verifying: nothing reached the gate during the drag.
        expect(run.outcome()).toBeUndefined();
        await act(async () => { hold.resolve(); });
        await act(async () => { await run.invocation.catch(() => undefined); });
      } finally {
        captured.legacyVerify.holds = [];
        hold.resolve();
        if (!released) {
          try { await gesture.release(); } catch { await gesture.cancel(); }
        }
      }
      const reported = JSON.stringify(run.outcome());
      expect(reported).toContain(`\\"${original.id}\\"`);
      expect(reported).toContain("was changed while the plugin was working");

      const kept = host.document();
      const arrow = objectIn(kept, "mechanism-arrow");
      expect(arrow.controlPoints[0]).toEqual({ x: 316, y: 310 });
      expect(arrow.style).toEqual(original.style);
      const { stacks } = await expectHistory(host, { past: 1, future: 0,
        undo: ["Undid last document change"], redo: ["Redid document change"] });
      expect(stacks.past).toEqual([doc0]);
      expect(host.document()).toEqual(kept);
    });
  });

  // r3 finding 3: writes in flight together on one tab are each judged by their own base, never by what
  // another write was based on or waited behind.
  it("overlapping tool calls on one tab: the one begun during the drag is refused, the one begun after it lands", async () => {
    const driver = sessionDriver("mechanism-handle");
    await withSessionHost({ document: arrowWithNote(), platform: "macos", tool: driver.tool }, async host => {
      const doc0 = readState(host).document;
      const original = objectIn(doc0, "mechanism-arrow");
      const holds = [deferred<void>(), deferred<void>()] as const;
      const afterRelease = deferred<void>();
      const restyle = (context: PluginCommandContext, color: string) => context.assistant!.callTool({ name: "style_objects",
        input: { objectIds: [original.id], style: { color } } }).then(result => ({ result }),
        (error: unknown) => ({ error: error instanceof Error ? error.message : String(error) }));
      const run = await startAssistant(async context => {
        const during = restyle(context, "#123456");
        await afterRelease.promise;
        const after = restyle(context, "#654321");
        return { during: await during, after: await after };
      });
      const gesture = await driver.begin(host, { tabId: "initial" });
      let released = false;
      const verified = captured.legacyVerify.started;
      captured.legacyVerify.holds = holds.map(hold => hold.promise);
      try {
        await act(async () => { run.go(); });
        await drain(() => captured.legacyVerify.started > verified);
        await gesture.release();
        released = true;
        await host.keyUp("Shift");
        // The second call begins after the drag committed; both are now verifying on the same tab.
        await act(async () => { afterRelease.resolve(); });
        await drain(() => captured.legacyVerify.started > verified + 1);
        expect(run.outcome()).toBeUndefined();
        // The first commits while the second is still in flight, then the second.
        await act(async () => { holds[0].resolve(); });
        for (let round = 0; round < 10; round += 1) await act(async () => { await Promise.resolve(); });
        expect(objectIn(host.document(), "mechanism-arrow").style).toEqual(original.style);
        await act(async () => { holds[1].resolve(); });
        await act(async () => { await run.invocation.catch(() => undefined); });
      } finally {
        captured.legacyVerify.holds = [];
        for (const hold of holds) hold.resolve();
        afterRelease.resolve();
        if (!released) {
          try { await gesture.release(); } catch { await gesture.cancel(); }
        }
      }
      const outcome = run.outcome() as { during: unknown; after: unknown };
      const during = JSON.stringify(outcome.during);
      expect(during).toContain(`\\"${original.id}\\"`);
      expect(during).toContain("was changed while the plugin was working");
      expect(JSON.stringify(outcome.after)).not.toContain("changed while");
      expect(outcome.after).not.toHaveProperty("error");

      const kept = host.document();
      const arrow = objectIn(kept, "mechanism-arrow");
      expect(arrow.controlPoints[0]).toEqual({ x: 316, y: 310 });
      expect(arrow.style).toMatchObject({ color: "#654321" });
      // The drag, then the assistant's entry with the second call's write.
      const { stacks } = await expectHistory(host, { past: 2, future: 0 });
      expect(stacks.past[1]).toEqual(doc0);
      const afterDrag = objectIn(stacks.past[0]!, "mechanism-arrow");
      expect(afterDrag.controlPoints[0]).toEqual({ x: 316, y: 310 });
      expect(afterDrag.style).toEqual(original.style);
      expect(host.document()).toEqual(kept);
    });
  });
});

// A shared assistant tool another plugin contributes, called through the request's tool session; its
// `documents.applyPatch` is a request-shaped write (verify, then the gate). The plugin authors the patch
// from what it read before the drag; the write's own target check compares with the document it read as
// it began verifying, which during the drag is already the preview the release commits unchanged.
const SHARED_PLUGIN = "org.chemdraft.test.heldDragSharedTool";
const SHARED_TOOL = "restore_arrow";

function registerSharedTool(patch: () => DocumentPatch, refusals: string[]) {
  captured.runtime!.registerPlugin({
    id: SHARED_PLUGIN, name: "Held Drag Shared Tool", version: "0.0.1", apiVersion: `^${PluginApiVersion}`,
    entry: "worker.js", permissions: ["document.read", "selection.read", "document.write", "chemistry.compute", SharedAssistantToolPermission],
    contributes: { assistantTools: [{ name: SHARED_TOOL, description: "Restore the arrow.", inputSchema: { type: "object" } }] }
  }, { execution: "worker", onAssistantToolCall: async (context): Promise<PluginAssistantToolResult> => {
    try {
      await context.documents.applyPatch!({ reason: "Restore the arrow", patch: patch() });
      return { content: [{ type: "text", text: "Restored" }] };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      refusals.push(message);
      return { isError: true, content: [{ type: "text", text: message }] };
    }
  } });
}

let sharedCall = 0;
/** Calls the shared tool through the request's session; resolves with the bridge response. */
async function callSharedTool(context: PluginCommandContext, requestId: string): Promise<McpBridgeResponse> {
  const session = await context.assistant!.createToolSession({ requestId });
  try {
    const listener = captured.listeners.get(session.sessionId)!;
    sharedCall += 1;
    const callId = `held-drag-call-${sharedCall}`;
    const answered = new Promise<McpBridgeResponse>(resolve => { captured.responses.set(`${session.sessionId}/${callId}`, resolve); });
    listener({ sessionId: session.sessionId, requestId: callId, method: "tools/call", params: { name: SHARED_TOOL, arguments: {} } });
    return await answered;
  } finally {
    await context.assistant!.closeToolSession({ sessionId: session.sessionId });
  }
}

describe("shared assistant tool writes during a held curved-arrow handle drag", () => {
  ([
    ["waits at the gate during the drag", false],
    ["starts verifying during the drag and reaches the gate after the release", true]
  ] as const).forEach(([timing, verifiesAcrossRelease]) => {
    it(`refuses a write that would restore the arrow when it ${timing}; the drag stays one Undo step`, async () => {
      const driver = sessionDriver("mechanism-handle");
      await withSessionHost({ document: arrowWithNote(), platform: "macos", tool: driver.tool }, async host => {
        const doc0 = readState(host).document;
        const original = objectIn(doc0, "mechanism-arrow");
        const refusals: string[] = [];
        const hold = deferred<void>();
        const run = await startAssistant(callSharedTool, () => registerSharedTool(() =>
          ({ op: "updateObject", objectId: original.id, changes: { controlPoints: original.controlPoints } }), refusals));
        const gesture = await driver.begin(host, { tabId: "initial" });
        let released = false;
        const verified = captured.verify.started;
        if (verifiesAcrossRelease) captured.verify.hold = hold.promise;
        try {
          expect(objectIn(host.document(), "mechanism-arrow").controlPoints[0]).toEqual({ x: 316, y: 310 });
          await act(async () => { run.go(); });
          await drain(() => captured.verify.started > verified);
          for (let round = 0; round < 10; round += 1) await act(async () => { await Promise.resolve(); });
          expect(run.outcome()).toBeUndefined();
          expect(host.document()).not.toBe(doc0);
          await gesture.release();
          released = true;
          await host.keyUp("Shift");
          // Verification finishes only now: the write reaches the gate with no gesture held.
          if (verifiesAcrossRelease) {
            expect(run.outcome()).toBeUndefined();
            await act(async () => { hold.resolve(); });
          }
          await act(async () => { await run.invocation.catch(() => undefined); });
        } finally {
          captured.verify.hold = undefined;
          hold.resolve();
          if (!released) {
            try { await gesture.release(); } catch { await gesture.cancel(); }
          }
        }
        expect(refusals).toHaveLength(1);
        expect(refusals[0]).toContain(`"${original.id}"`);
        expect(refusals[0]).toContain("was changed while the plugin was working");

        const kept = host.document();
        expect(objectIn(kept, "mechanism-arrow").controlPoints[0]).toEqual({ x: 316, y: 310 });
        const { stacks } = await expectHistory(host, { past: 1, future: 0,
          undo: ["Undid last document change"], redo: ["Redid document change"] });
        expect(stacks.past).toEqual([doc0]);
        expect(host.document()).toEqual(kept);
      });
    });
  });
});

// Round 5: a write is based on what the plugin (or the model) first READ, not on when the write is issued or
// begins verifying. The patch is computed from that read; a drag the user committed between the read and the
// write is invisible to it, and landing the write would silently undo the drag. Each route below reads, then
// the user drags the arrow's handle and releases (the drag commits as its own Undo entry), and only then is
// the write issued: refused whole, naming the arrow, with nothing recorded.
const STALE = "was changed while the plugin was working";
const READER_PLUGIN = "Held Drag Reader";
const READER_COMMAND = "plugin.heldDragReader.write";
const READER_TITLE = "Write What It Read";
const UNDO_READER = `Undid ${READER_PLUGIN}: ${READER_TITLE}`;
const REDO_READER = `Redid ${READER_PLUGIN}: ${READER_TITLE}`;

/** The user drags the arrow's handle and releases; the drag commits as its own Undo entry. The history is not
 *  walked here: Undo and Redo are the user's edits too, so a walk before the write would mark the arrow as edited
 *  by itself and hide a drag that was never recorded. Each caller checks the history after its write. */
async function dragArrowAndRelease(host: SessionHost): Promise<ChemDraftDocument> {
  const gesture = await sessionDriver("mechanism-handle").begin(host, { tabId: "initial" });
  try {
    await gesture.release();
  } catch (error) {
    await gesture.cancel();
    throw error;
  }
  await host.keyUp("Shift");
  const dragged = host.document();
  expect(objectIn(dragged, "mechanism-arrow").controlPoints[0]).toEqual({ x: 316, y: 310 });
  return dragged;
}

/** The patch that puts the arrow back as `read` had it: what a plugin that read before the drag would write. */
function restoreArrow(read: ChemDraftDocument): DocumentPatch {
  const arrow = objectIn(read, "mechanism-arrow");
  return { op: "updateObject", objectId: arrow.id, changes: { controlPoints: arrow.controlPoints } };
}

interface Reader {
  /** What the plugin read when its command began. */
  read: ChemDraftDocument;
  /** Builds the patch from that read and lets the plugin issue it; settles with the write. */
  write: (build: (read: ChemDraftDocument) => DocumentPatch) => Promise<void>;
  pending: PendingWrite;
}

/** A plugin command that reads the active document, then waits for the test before writing what it built from that read. */
async function startReader(): Promise<Reader> {
  let read: ChemDraftDocument | undefined;
  let supply!: (build: (read: ChemDraftDocument) => DocumentPatch) => void;
  const built = new Promise<(read: ChemDraftDocument) => DocumentPatch>(resolve => { supply = resolve; });
  act(() => {
    captured.runtime!.registerPlugin({
      id: "org.chemdraft.test.heldDragReader", name: READER_PLUGIN, version: "0.0.1", apiVersion: `^${PluginApiVersion}`,
      entry: "test:held-drag-reader", permissions: ["document.read", "document.write"],
      contributes: { commands: [{ id: READER_COMMAND, title: READER_TITLE }] }
    }, { commandHandlers: {
      [READER_COMMAND]: async context => {
        read = await context.documents.getActiveDocument();
        const build = await built;
        return context.documents.applyPatch!({ reason: "Write what was read", patch: build(read!) });
      }
    } });
  });
  const pending: PendingWrite = { invocation: undefined as unknown as Promise<unknown>, settled: false, result: undefined, failure: undefined };
  await act(async () => {
    pending.invocation = captured.runtime!.host.invokeCommand(READER_COMMAND);
    void pending.invocation.then(value => { pending.result = value; pending.settled = true; },
      error => { pending.failure = error; pending.settled = true; });
  });
  await drain(() => read !== undefined);
  return { read: read!, pending, write: async build => {
    await act(async () => { supply(build); });
    await act(async () => { await pending.invocation.catch(() => undefined); });
    expect(pending.settled).toBe(true);
  } };
}

interface RequestReader {
  /** The arrow as the request read it (`documents.readRequest`). */
  read: ChemDraftDocument;
  write: (patch: DocumentPatch) => Promise<void>;
  result: () => PluginRequestResult<unknown> | undefined;
}

/** A request-bound command that reads the request's page, then waits for the test before writing. */
async function startRequestReader(): Promise<RequestReader> {
  let read: ChemDraftDocument | undefined;
  let supply!: (patch: DocumentPatch) => void;
  const patched = new Promise<DocumentPatch>(resolve => { supply = resolve; });
  let result: PluginRequestResult<unknown> | undefined;
  act(() => {
    captured.runtime!.registerPlugin({
      id: "org.chemdraft.test.heldDragRequestReader", name: "Held Drag Request Reader", version: "0.0.1",
      apiVersion: `^${PluginApiVersion}`, entry: "test:held-drag-request-reader",
      permissions: ["document.read", "selection.read", "document.write", "chemistry.compute"],
      contributes: { commands: [{ id: "plugin.heldDragRequestReader.write", title: "Read, then write through a request" }] }
    }, { commandHandlers: {
      "plugin.heldDragRequestReader.write": async context => {
        const begun = await context.requests!.begin({ label: REQUEST_LABEL });
        if (!begun.ok) throw new Error(begun.error.message);
        const { requestId } = begun.value;
        const requestContext = await context.requests!.getContext({ requestId });
        if (!requestContext.ok) throw new Error(requestContext.error.message);
        const pageId = requestContext.value.pages[0]!.pageId;
        const page = await context.documents.readRequest!({ requestId, pageId });
        if (!page.ok) throw new Error(page.error.message);
        read = { pages: [{ id: pageId, objects: page.value.objects.map(entry => entry.object) }] } as unknown as ChemDraftDocument;
        result = await context.documents.applyRequestPatch!({ requestId, patch: (await patched) as never });
        await context.requests!.end({ requestId });
      }
    } });
  });
  let invocation!: Promise<unknown>;
  await act(async () => { invocation = captured.runtime!.host.invokeCommand("plugin.heldDragRequestReader.write"); });
  await drain(() => read !== undefined);
  return { read: read!, result: () => result, write: async patch => {
    await act(async () => { supply(patch); });
    await act(async () => { await invocation.catch(() => undefined); });
    await drain(() => result !== undefined);
  } };
}

/** Waits on the condition itself, bounded, letting React and the tool calls' promises run in between. */
async function waitUntil(condition: () => boolean, label: string): Promise<void> {
  await vi.waitFor(async () => {
    await act(async () => { await Promise.resolve(); });
    if (!condition()) throw new Error(`Still waiting for ${label}`);
  }, { timeout: 20_000, interval: 10 });
}

/** The text of an assistant tool result. */
function toolText(result: unknown): string {
  const content = (result as PluginAssistantToolResult | undefined)?.content ?? [];
  return content.map(part => part.type === "text" ? part.text : "").join("\n");
}

/** One MCP tool call through the request's session, as the model makes it; resolves with the bridge response. */
async function bridgeCall(sessionId: string, name: string, args: Record<string, unknown>): Promise<McpBridgeResponse> {
  const listener = captured.listeners.get(sessionId)!;
  sharedCall += 1;
  const callId = `held-drag-read-call-${sharedCall}`;
  const answered = new Promise<McpBridgeResponse>(resolve => { captured.responses.set(`${sessionId}/${callId}`, resolve); });
  listener({ sessionId, requestId: callId, method: "tools/call", params: { name, arguments: args } });
  return answered;
}

describe("a write based on a read the user's drag made stale (read, drag and release, then write)", () => {
  it("plugin command: the write restoring the arrow it read is refused; the drag stays one Undo step and nothing is recorded", async () => {
    const driver = sessionDriver("mechanism-handle");
    await withSessionHost({ document: arrowWithNote(), platform: "macos", tool: driver.tool }, async host => {
      const doc0 = readState(host).document;
      const original = objectIn(doc0, "mechanism-arrow");
      const reader = await startReader();
      expect(objectIn(reader.read, "mechanism-arrow").controlPoints).toEqual(original.controlPoints);
      const dragged = await dragArrowAndRelease(host);

      await reader.write(restoreArrow);
      expect(reader.pending.failure).toBeInstanceOf(Error);
      const text = failureText(reader.pending);
      expect(text).toBe(queuedWriteTargetChangedMessage(original.id, dragged));
      expect(text).toContain(`"${original.id}" ${STALE}`);
      expect(text).toContain("Run it again.");
      expect(host.status()).toBe(`${READER_PLUGIN}: ${text}`);

      expect(host.document()).toEqual(dragged);
      const { stacks } = await expectHistory(host, { past: 1, future: 0,
        undo: ["Undid last document change"], redo: ["Redid document change"] });
      expect(stacks.past).toEqual([doc0]);
      expect(host.document()).toEqual(dragged);
    });
  });

  it("plugin command: a write to the note, which the drag did not touch, lands as its own labelled Undo entry", async () => {
    const driver = sessionDriver("mechanism-handle");
    await withSessionHost({ document: arrowWithNote(), platform: "macos", tool: driver.tool }, async host => {
      const doc0 = readState(host).document;
      const reader = await startReader();
      const dragged = await dragArrowAndRelease(host);

      await reader.write(read => ({ op: "moveObject", objectId: noteIn(read)!.id, x: 640, y: 920 }));
      expect(reader.pending.failure).toBeUndefined();
      expect(reader.pending.result).toMatchObject({ applied: true });
      expect(host.status()).toBe(`${READER_PLUGIN}: applied ${READER_TITLE}`);
      const written = host.document();
      expect(noteIn(written)).toMatchObject({ x: 640, y: 920 });
      expect(objectIn(written, "mechanism-arrow")).toEqual(objectIn(dragged, "mechanism-arrow"));
      const { stacks } = await expectHistory(host, { past: 2, future: 0,
        undo: [UNDO_READER, "Undid last document change"], redo: ["Redid document change", REDO_READER] });
      expect(stacks.past[1]).toEqual(doc0);
      expect(stacks.past[0]).toEqual(dragged);
    });
  });

  it("request-bound write: the patch restoring the arrow the request read is refused as stale; the drag stays one Undo step", async () => {
    const driver = sessionDriver("mechanism-handle");
    await withSessionHost({ document: arrowWithNote(), platform: "macos", tool: driver.tool }, async host => {
      const doc0 = readState(host).document;
      const original = objectIn(doc0, "mechanism-arrow");
      const request = await startRequestReader();
      expect(objectIn(request.read, "mechanism-arrow").controlPoints).toEqual(original.controlPoints);
      const dragged = await dragArrowAndRelease(host);

      await request.write(restoreArrow(request.read));
      const result = request.result()!;
      expect(result.ok).toBe(false);
      const error = (result as Extract<PluginRequestResult<unknown>, { ok: false }>).error;
      expect(error.code).toBe("stale");
      expect(error.message).toBe(queuedWriteTargetChangedMessage(original.id, dragged));
      expect(error.message).toContain("Run it again.");

      expect(host.document()).toEqual(dragged);
      const { stacks } = await expectHistory(host, { past: 1, future: 0,
        undo: ["Undid last document change"], redo: ["Redid document change"] });
      expect(stacks.past).toEqual([doc0]);
    });
  });

  it("request-bound write: a write to the note, which the drag did not touch, lands as its own labelled Undo entry", async () => {
    const driver = sessionDriver("mechanism-handle");
    await withSessionHost({ document: arrowWithNote(), platform: "macos", tool: driver.tool }, async host => {
      const doc0 = readState(host).document;
      const request = await startRequestReader();
      const dragged = await dragArrowAndRelease(host);

      await request.write({ op: "moveObject", objectId: NOTE.id, x: 640, y: 920 });
      expect(request.result()).toMatchObject({ ok: true });
      const written = host.document();
      expect(noteIn(written)).toMatchObject({ x: 640, y: 920 });
      expect(objectIn(written, "mechanism-arrow")).toEqual(objectIn(dragged, "mechanism-arrow"));
      const { stacks } = await expectHistory(host, { past: 2, future: 0,
        undo: [`Undid ${REQUEST_LABEL}`, "Undid last document change"], redo: ["Redid document change", `Redid ${REQUEST_LABEL}`] });
      expect(stacks.past[1]).toEqual(doc0);
      expect(stacks.past[0]).toEqual(dragged);
    });
  });

  it("legacy assistant tool: after the model's get_document, a restyle of the arrow the user then dragged is refused", async () => {
    const driver = sessionDriver("mechanism-handle");
    await withSessionHost({ document: arrowWithNote(), platform: "macos", tool: driver.tool }, async host => {
      const doc0 = readState(host).document;
      const original = objectIn(doc0, "mechanism-arrow");
      let read: unknown;
      const dragged = deferred<void>();
      const run = await startAssistant(async context => {
        read = await context.assistant!.callTool({ name: "get_document", input: { includeSmiles: false } });
        await dragged.promise;
        return context.assistant!.callTool({ name: "style_objects", input: { objectIds: [original.id], style: { color: "#123456" } } });
      });
      await act(async () => { run.go(); });
      await waitUntil(() => read !== undefined, "the model's read");
      expect((read as PluginAssistantToolResult).isError).toBeFalsy();
      expect(toolText(read)).toContain(original.id);
      const afterDrag = await dragArrowAndRelease(host);

      await act(async () => { dragged.resolve(); });
      await act(async () => { await run.invocation.catch(() => undefined); });
      const outcome = run.outcome() as PluginAssistantToolResult;
      expect(outcome.isError).toBe(true);
      expect(toolText(outcome)).toContain(queuedWriteTargetChangedMessage(original.id, afterDrag));

      expect(host.document()).toEqual(afterDrag);
      expect(objectIn(host.document(), "mechanism-arrow").style).toEqual(original.style);
      const { stacks } = await expectHistory(host, { past: 1, future: 0,
        undo: ["Undid last document change"], redo: ["Redid document change"] });
      expect(stacks.past).toEqual([doc0]);
    });
  });

  it("legacy assistant tool: after the Send command read the drawing for the prompt, a restyle of the arrow the user then dragged is refused", async () => {
    const driver = sessionDriver("mechanism-handle");
    await withSessionHost({ document: arrowWithNote(), platform: "macos", tool: driver.tool }, async host => {
      const doc0 = readState(host).document;
      const original = objectIn(doc0, "mechanism-arrow");
      const run = await startAssistant(context => context.assistant!.callTool({ name: "style_objects",
        input: { objectIds: [original.id], style: { color: "#123456" } } }), undefined, true);
      const afterDrag = await dragArrowAndRelease(host);

      await act(async () => { run.go(); });
      await act(async () => { await run.invocation.catch(() => undefined); });
      const outcome = run.outcome() as PluginAssistantToolResult;
      expect(outcome.isError).toBe(true);
      expect(toolText(outcome)).toContain(queuedWriteTargetChangedMessage(original.id, afterDrag));
      expect(host.document()).toEqual(afterDrag);
      const { stacks } = await expectHistory(host, { past: 1, future: 0,
        undo: ["Undid last document change"], redo: ["Redid document change"] });
      expect(stacks.past).toEqual([doc0]);
    });
  });

  it("shared assistant tool: after the model's get_document through its session, the tool's write restoring the arrow is refused", async () => {
    const driver = sessionDriver("mechanism-handle");
    await withSessionHost({ document: arrowWithNote(), platform: "macos", tool: driver.tool }, async host => {
      const doc0 = readState(host).document;
      const original = objectIn(doc0, "mechanism-arrow");
      const refusals: string[] = [];
      let read: McpBridgeResponse | undefined;
      const dragged = deferred<void>();
      const run = await startAssistant(async (context, requestId) => {
        const session = await context.assistant!.createToolSession({ requestId });
        try {
          read = await bridgeCall(session.sessionId, "get_document", { includeSmiles: false });
          await dragged.promise;
          return await bridgeCall(session.sessionId, SHARED_TOOL, {});
        } finally {
          await context.assistant!.closeToolSession({ sessionId: session.sessionId });
        }
      }, () => registerSharedTool(() => restoreArrow(doc0), refusals));
      await act(async () => { run.go(); });
      await waitUntil(() => read !== undefined, "the model's read");
      expect(read).toHaveProperty("result");
      expect(toolText((read as { result: unknown }).result)).toContain(original.id);
      const afterDrag = await dragArrowAndRelease(host);

      await act(async () => { dragged.resolve(); });
      await act(async () => { await run.invocation.catch(() => undefined); });
      expect(refusals).toEqual([queuedWriteTargetChangedMessage(original.id, afterDrag)]);
      expect(JSON.stringify(run.outcome())).toContain(STALE);

      expect(host.document()).toEqual(afterDrag);
      const { stacks } = await expectHistory(host, { past: 1, future: 0,
        undo: ["Undid last document change"], redo: ["Redid document change"] });
      expect(stacks.past).toEqual([doc0]);
    });
  });
});

// Round 6, item 1: a legacy assistant request's OWN registered tool (an extra tool of its session) is based on
// what the request read before the call, as the host tools are. The model reads (get_document, or an earlier
// call of the plugin's own tool), the user drags the arrow and releases, then the model calls the plugin's
// tool, whose handler writes the arrow back as it was read: refused whole, naming the arrow.
const OWN_TOOL = "own_restore_arrow";
const OWN_READ_TOOL = "own_read_drawing";
const OWN_TOOLS = [OWN_TOOL, OWN_READ_TOOL].map(name => ({ name, description: `Test tool ${name}.`, inputSchema: { type: "object" as const } }));

describe("a legacy assistant request's own tool, after the request read and the user dragged", () => {
  /** The plugin's own tools: one reads the drawing, the other writes the arrow back as `restoreFrom()` had it. */
  function ownTools(restoreFrom: () => ChemDraftDocument, refusals: string[], reads: ChemDraftDocument[]): OwnToolHandler {
    return async (context, call) => {
      if (call.name === OWN_READ_TOOL) {
        reads.push((await context.documents.getActiveDocument())!);
        return { content: [{ type: "text", text: "Read" }] };
      }
      try {
        await context.documents.applyPatch!({ reason: "Restore the arrow", patch: restoreArrow(restoreFrom()) });
        return { content: [{ type: "text", text: "Restored" }] };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        refusals.push(message);
        return { isError: true, content: [{ type: "text", text: message }] };
      }
    };
  }

  it("after the model's get_document through the session, the own tool's write restoring the arrow is refused", async () => {
    const driver = sessionDriver("mechanism-handle");
    await withSessionHost({ document: arrowWithNote(), platform: "macos", tool: driver.tool }, async host => {
      const doc0 = readState(host).document;
      const original = objectIn(doc0, "mechanism-arrow");
      const refusals: string[] = [];
      let read: McpBridgeResponse | undefined;
      const dragged = deferred<void>();
      const run = await startAssistant(async (context, requestId) => {
        const session = await context.assistant!.createToolSession({ requestId, extraTools: OWN_TOOLS });
        try {
          read = await bridgeCall(session.sessionId, "get_document", { includeSmiles: false });
          await dragged.promise;
          return await bridgeCall(session.sessionId, OWN_TOOL, {});
        } finally {
          await context.assistant!.closeToolSession({ sessionId: session.sessionId });
        }
      }, undefined, false, ownTools(() => doc0, refusals, []));
      await act(async () => { run.go(); });
      await waitUntil(() => read !== undefined, "the model's read");
      expect(toolText((read as { result: unknown }).result)).toContain(original.id);
      const afterDrag = await dragArrowAndRelease(host);

      await act(async () => { dragged.resolve(); });
      await act(async () => { await run.invocation.catch(() => undefined); });
      expect(refusals).toEqual([queuedWriteTargetChangedMessage(original.id, afterDrag)]);
      expect(JSON.stringify(run.outcome())).toContain(STALE);

      expect(host.document()).toEqual(afterDrag);
      const { stacks } = await expectHistory(host, { past: 1, future: 0,
        undo: ["Undid last document change"], redo: ["Redid document change"] });
      expect(stacks.past).toEqual([doc0]);
    });
  });

  it("after an earlier call of the own tool read the drawing, a later call's write restoring the arrow is refused", async () => {
    const driver = sessionDriver("mechanism-handle");
    await withSessionHost({ document: arrowWithNote(), platform: "macos", tool: driver.tool }, async host => {
      const doc0 = readState(host).document;
      const original = objectIn(doc0, "mechanism-arrow");
      const refusals: string[] = [];
      const reads: ChemDraftDocument[] = [];
      const dragged = deferred<void>();
      const run = await startAssistant(async (context, requestId) => {
        const session = await context.assistant!.createToolSession({ requestId, extraTools: OWN_TOOLS });
        try {
          await bridgeCall(session.sessionId, OWN_READ_TOOL, {});
          await dragged.promise;
          return await bridgeCall(session.sessionId, OWN_TOOL, {});
        } finally {
          await context.assistant!.closeToolSession({ sessionId: session.sessionId });
        }
      }, undefined, false, ownTools(() => reads[0]!, refusals, reads));
      await act(async () => { run.go(); });
      await waitUntil(() => reads.length === 1, "the own tool's read");
      expect(objectIn(reads[0]!, "mechanism-arrow").controlPoints).toEqual(original.controlPoints);
      const afterDrag = await dragArrowAndRelease(host);

      await act(async () => { dragged.resolve(); });
      await act(async () => { await run.invocation.catch(() => undefined); });
      expect(refusals).toEqual([queuedWriteTargetChangedMessage(original.id, afterDrag)]);

      expect(host.document()).toEqual(afterDrag);
      const { stacks } = await expectHistory(host, { past: 1, future: 0,
        undo: ["Undid last document change"], redo: ["Redid document change"] });
      expect(stacks.past).toEqual([doc0]);
    });
  });

  it("a write by the own tool to the note, which the drag did not touch, still lands", async () => {
    const driver = sessionDriver("mechanism-handle");
    await withSessionHost({ document: arrowWithNote(), platform: "macos", tool: driver.tool }, async host => {
      const doc0 = readState(host).document;
      let read: McpBridgeResponse | undefined;
      let written: PluginAssistantToolResult | undefined;
      const dragged = deferred<void>();
      const run = await startAssistant(async (context, requestId) => {
        const session = await context.assistant!.createToolSession({ requestId, extraTools: OWN_TOOLS });
        try {
          read = await bridgeCall(session.sessionId, "get_document", { includeSmiles: false });
          await dragged.promise;
          return await bridgeCall(session.sessionId, OWN_TOOL, {});
        } finally {
          await context.assistant!.closeToolSession({ sessionId: session.sessionId });
        }
      }, undefined, false, async context => {
        await context.documents.applyPatch!({ reason: "Move the note", patch: { op: "moveObject", objectId: NOTE.id, x: 640, y: 920 } });
        written = { content: [{ type: "text", text: "Moved" }] };
        return written;
      });
      await act(async () => { run.go(); });
      await waitUntil(() => read !== undefined, "the model's read");
      const afterDrag = await dragArrowAndRelease(host);

      await act(async () => { dragged.resolve(); });
      await act(async () => { await run.invocation.catch(() => undefined); });
      expect(written).toBeDefined();
      expect(noteIn(host.document())).toMatchObject({ x: 640, y: 920 });
      expect(objectIn(host.document(), "mechanism-arrow")).toEqual(objectIn(afterDrag, "mechanism-arrow"));
      const { stacks } = await expectHistory(host, { past: 2, future: 0 });
      expect(stacks.past[1]).toEqual(doc0);
    });
  });
});

// Round 6, item 6: naming a structure (`chemistry.structureToName`) hands the plugin the molecule it names, so it
// is a read: the base of the command's later writes, as `getActiveDocument` is.
describe("a write after the plugin named a structure, then the user dragged the arrow", () => {
  it("is refused when it restores the arrow; the drag stays one Undo step", async () => {
    const driver = sessionDriver("mechanism-handle");
    const start = arrowWithNote();
    const molecule = objectIn(start, "molecule");
    const document = applyPatches(start, [{ op: "setSelection", pageId: start.pages[0]!.id,
      objectIds: [...start.selection.objectIds, molecule.id] }]);
    await withSessionHost({ document, platform: "macos", tool: driver.tool }, async host => {
      const doc0 = readState(host).document;
      const original = objectIn(doc0, "mechanism-arrow");
      let named: unknown;
      const dragged = deferred<void>();
      act(() => {
        captured.runtime!.registerPlugin({
          id: "org.chemdraft.test.heldDragNamer", name: "Held Drag Namer", version: "0.0.1", apiVersion: `^${PluginApiVersion}`,
          entry: "test:held-drag-namer", permissions: ["chemistry.compute", "native.execute", "selection.read", "document.write"],
          contributes: { commands: [{ id: "plugin.heldDragNamer.write", title: "Name, then write" }] }
        }, { commandHandlers: {
          "plugin.heldDragNamer.write": async context => {
            named = await context.chemistry!.structureToName!({ objectId: molecule.id });
            await dragged.promise;
            return context.documents.applyPatch!({ reason: "Restore the arrow", patch: restoreArrow(doc0) });
          }
        } });
      });
      const pending: PendingWrite = { invocation: undefined as unknown as Promise<unknown>, settled: false, result: undefined, failure: undefined };
      await act(async () => {
        pending.invocation = captured.runtime!.host.invokeCommand("plugin.heldDragNamer.write");
        void pending.invocation.then(value => { pending.result = value; pending.settled = true; },
          error => { pending.failure = error; pending.settled = true; });
      });
      await waitUntil(() => named !== undefined, "the naming read");
      expect(named).toMatchObject({ status: "named" });
      const afterDrag = await dragArrowAndRelease(host);

      await act(async () => { dragged.resolve(); });
      await act(async () => { await pending.invocation.catch(() => undefined); });
      expect(pending.failure).toBeInstanceOf(Error);
      expect(failureText(pending)).toBe(queuedWriteTargetChangedMessage(original.id, afterDrag));
      expect(host.document()).toEqual(afterDrag);
      const { stacks } = await expectHistory(host, { past: 1, future: 0 });
      expect(stacks.past).toEqual([doc0]);
    });
  });
});

// Round 6, items 2 to 4: the user's edits that add no new Undo entry of their own are logged too. A step through
// history (Undo, Redo), a press that amends a nudge burst's entry, and typing in an open text editor each change
// objects; a write based before one of them that acts on an object it changed is refused, naming it.
describe("the user's Undo and Redo steps are the user's edits", () => {
  it("Undo: a plugin reads the dragged arrow, the user presses Undo, then its write restoring what it read is refused", async () => {
    const driver = sessionDriver("mechanism-handle");
    await withSessionHost({ document: arrowWithNote(), platform: "macos", tool: driver.tool }, async host => {
      const doc0 = readState(host).document;
      const original = objectIn(doc0, "mechanism-arrow");
      const dragged = await dragArrowAndRelease(host);
      const reader = await startReader();
      expect(objectIn(reader.read, "mechanism-arrow").controlPoints[0]).toEqual({ x: 316, y: 310 });
      await host.commandKey("z");
      expect(host.document()).toEqual(doc0);

      await reader.write(restoreArrow);
      expect(reader.pending.failure).toBeInstanceOf(Error);
      expect(failureText(reader.pending)).toBe(queuedWriteTargetChangedMessage(original.id, doc0));
      expect(host.document()).toEqual(doc0);
      const { stacks } = await expectHistory(host, { past: 0, future: 1 });
      expect(stacks.future).toEqual([dragged]);
    });
  });

  it("Redo: a plugin reads the arrow after an Undo, the user presses Redo, then its write restoring what it read is refused", async () => {
    const driver = sessionDriver("mechanism-handle");
    await withSessionHost({ document: arrowWithNote(), platform: "macos", tool: driver.tool }, async host => {
      const doc0 = readState(host).document;
      const original = objectIn(doc0, "mechanism-arrow");
      const dragged = await dragArrowAndRelease(host);
      await host.commandKey("z");
      expect(host.document()).toEqual(doc0);
      const reader = await startReader();
      expect(objectIn(reader.read, "mechanism-arrow").controlPoints).toEqual(original.controlPoints);
      await host.redoKey();
      expect(host.document()).toEqual(dragged);

      await reader.write(restoreArrow);
      expect(reader.pending.failure).toBeInstanceOf(Error);
      expect(failureText(reader.pending)).toBe(queuedWriteTargetChangedMessage(original.id, dragged));
      expect(host.document()).toEqual(dragged);
      const { stacks } = await expectHistory(host, { past: 1, future: 0 });
      expect(stacks.past).toEqual([doc0]);
    });
  });

  it("a write to the note, which the Undo did not change, still lands", async () => {
    const driver = sessionDriver("mechanism-handle");
    await withSessionHost({ document: arrowWithNote(), platform: "macos", tool: driver.tool }, async host => {
      const doc0 = readState(host).document;
      await dragArrowAndRelease(host);
      const reader = await startReader();
      await host.commandKey("z");
      expect(host.document()).toEqual(doc0);

      await reader.write(read => ({ op: "moveObject", objectId: noteIn(read)!.id, x: 640, y: 920 }));
      expect(reader.pending.failure).toBeUndefined();
      expect(noteIn(host.document())).toMatchObject({ x: 640, y: 920 });
      expect(objectIn(host.document(), "mechanism-arrow")).toEqual(objectIn(doc0, "mechanism-arrow"));
    });
  });
});

describe("a later press of a nudge burst is the user's edit", () => {
  it("a plugin reads between two arrow-key presses; its write putting the note back where it read it is refused", async () => {
    const driver = sessionDriver("mechanism-handle");
    const start = arrowWithNote();
    const document = applyPatches(start, [{ op: "setSelection", pageId: start.pages[0]!.id, objectIds: [NOTE.id] }]);
    await withSessionHost({ document, platform: "macos", tool: driver.tool }, async host => {
      const doc0 = readState(host).document;
      await host.key("ArrowRight");
      const first = noteIn(host.document())!;
      expect(first.x).toBeGreaterThan(NOTE.x);
      const reader = await startReader();
      expect(noteIn(reader.read)!.x).toBe(first.x);
      await host.key("ArrowRight");
      const second = host.document();
      expect(noteIn(second)!.x).toBeGreaterThan(first.x);
      // The history is walked only after the write (below): Undo and Redo are the user's edits too, and a walk
      // here would mark the note as edited by itself, hiding a second press that was never recorded.

      await reader.write(read => ({ op: "moveObject", objectId: NOTE.id, x: noteIn(read)!.x, y: noteIn(read)!.y }));
      expect(reader.pending.failure).toBeInstanceOf(Error);
      expect(failureText(reader.pending)).toBe(queuedWriteTargetChangedMessage(NOTE.id, second));
      expect(host.document()).toEqual(second);
      const { stacks } = await expectHistory(host, { past: 1, future: 0 });
      expect(stacks.past).toEqual([doc0]);
    });
  });
});

describe("typing in an open text editor is the user's edit as each key lands", () => {
  it("a plugin reads the note while it is being typed, the user types more; its update of the note is refused, the typing kept", async () => {
    const driver = sessionDriver("mechanism-handle");
    await withSessionHost({ document: arrowWithNote(), platform: "macos", tool: driver.tool }, async host => {
      await host.command("tool.text");
      const glyph = host.container.querySelector(`[data-page-svg-object-visual="${NOTE.id}"] text`);
      expect(glyph).not.toBeNull();
      await act(async () => glyph!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, detail: 2 })));
      const editor = () => host.container.querySelector<HTMLTextAreaElement>(".text-object-editor");
      expect(editor()).not.toBeNull();
      const type = async (value: string) => act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(editor(), value);
        editor()!.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await type("note 1");
      const reader = await startReader();
      expect(noteIn(reader.read)!.text).toBe("note 1");
      await type("note 12");
      const typed = host.document();
      expect(noteIn(typed)!.text).toBe("note 12");

      await reader.write(read => ({ op: "updateObject", objectId: NOTE.id, changes: { text: noteIn(read)!.text, spans: [] } }));
      expect(reader.pending.failure).toBeInstanceOf(Error);
      expect(failureText(reader.pending)).toBe(queuedWriteTargetChangedMessage(NOTE.id, typed));
      // Nothing was written: the keystrokes stay, in the document and in the open editor.
      expect(noteIn(host.document())!.text).toBe("note 12");
      expect(editor()?.value).toBe("note 12");
    });
  });
});

// Formatting in an open text editor amends the typing's entry (`replacePresentDocument(..., userEdit)`), as a
// keystroke does: it is the user's edit as it lands.
describe("formatting in an open text editor is the user's edit as it lands", () => {
  it.each([
    ["bold", "text.bold", { fontWeight: 700 }],
    ["red", "text.color.red", { color: "#b3261e" }]
  ] as const)("a plugin reads the note while it is open, the user makes it %s; its update of the note is refused, the formatting kept", async (_label, commandId, style) => {
    const driver = sessionDriver("mechanism-handle");
    await withSessionHost({ document: arrowWithNote(), platform: "macos", tool: driver.tool }, async host => {
      await host.command("tool.text");
      const glyph = host.container.querySelector(`[data-page-svg-object-visual="${NOTE.id}"] text`);
      expect(glyph).not.toBeNull();
      await act(async () => glyph!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, detail: 2 })));
      const editor = () => host.container.querySelector<HTMLTextAreaElement>(".text-object-editor");
      expect(editor()).not.toBeNull();
      const reader = await startReader();
      expect(noteIn(reader.read)!.style).not.toMatchObject(style);
      await host.command(commandId);
      const formatted = host.document();
      expect(noteIn(formatted)!.style).toMatchObject(style);
      expect(editor()).not.toBeNull();

      await reader.write(read => ({ op: "updateObject", objectId: NOTE.id, changes: { style: noteIn(read)!.style } }));
      expect(reader.pending.failure).toBeInstanceOf(Error);
      expect(failureText(reader.pending)).toBe(queuedWriteTargetChangedMessage(NOTE.id, formatted));
      expect(noteIn(host.document())!.style).toMatchObject(style);
    });
  });
});

// Converting a finished text box to an atom folds the typing's Undo entry into the placement's (the past shrinks
// by one); the log must record only that conversion, never the entries the past kept, as new user edits.
describe("text typed and converted to an atom after the plugin read", () => {
  it("a write to the note, edited before the read, lands as its own labelled Undo entry", async () => {
    const driver = sessionDriver("mechanism-handle");
    await withSessionHost({ document: arrowWithNote(), platform: "macos", tool: driver.tool }, async host => {
      const doc0 = readState(host).document;
      // A user edit to the note before the plugin reads.
      await act(async () => {
        expect(commitUserEditForTests(applyPatch(doc0, { op: "moveObject", objectId: NOTE.id, x: 620, y: 900 }), "Move")).toBe(true);
      });
      const moved = host.document();
      const reader = await startReader();
      expect(noteIn(reader.read)).toMatchObject({ x: 620, y: 900 });

      // The user places a text box on empty canvas, types an element symbol and clicks away: it becomes an atom.
      await host.command("tool.text");
      const molecules = (document: ChemDraftDocument) => document.pages.flatMap(page => page.objects).filter(object => object.type === "molecule");
      const before = molecules(host.document()).length;
      const click = async (x: number, y: number) => {
        await host.pointer(host.page(), "pointerdown", { x, y }, 1, { buttons: 1 });
        await host.pointer(host.page(), "pointerup", { x, y }, 1);
        await host.flushFrames();
      };
      await click(700, 80);
      const editor = () => host.container.querySelector<HTMLTextAreaElement>(".text-object-editor");
      expect(editor()).not.toBeNull();
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(editor(), "Zn");
        editor()!.dispatchEvent(new Event("input", { bubbles: true }));
      });
      host.separatePresses();
      await host.pointer(host.page(), "pointerdown", { x: 740, y: 560 }, 1, { buttons: 1 });
      // jsdom omits pointerdown's native focus default; the blur a browser performs.
      await act(async () => editor()?.blur());
      await host.pointer(host.page(), "pointerup", { x: 740, y: 560 }, 1);
      await host.flushFrames();
      expect(editor()).toBeNull();
      const converted = host.document();
      expect(molecules(converted)).toHaveLength(before + 1);
      // Not walked here: Undo and Redo steps are user edits too, and would move the note.
      expect(host.canUndo()).toBe(true);

      await reader.write(read => ({ op: "moveObject", objectId: NOTE.id, x: noteIn(read)!.x + 20, y: noteIn(read)!.y }));
      expect(failureText(reader.pending)).not.toContain("was changed while the plugin was working");
      expect(reader.pending.failure).toBeUndefined();
      expect(reader.pending.result).toMatchObject({ applied: true });
      expect(noteIn(host.document())).toMatchObject({ x: 640, y: 900 });
      const { stacks } = await expectHistory(host, { past: 3, future: 0 });
      expect(stacks.past[0]).toEqual(converted);
      expect(stacks.past[2]).toEqual(doc0);
      // The placement and its conversion are one Undo entry, after the note's move.
      expect(stacks.past[1]).toEqual(moved);
    });
  });
});

// Round 6, item 5: stacking order. A user's restack (Bring to Front) logs the object it moved, and a plugin's
// setObjectOrder acts on every object it names, so a setObjectOrder restoring the order the plugin read is refused.
describe("a restack after the plugin read the page", () => {
  it("refuses a setObjectOrder that would put back the order the plugin read", async () => {
    const driver = sessionDriver("mechanism-handle");
    const start = arrowWithNote();
    const pageId = start.pages[0]!.id;
    const document = applyPatches(start, [{ op: "setSelection", pageId, objectIds: start.pages[0]!.objects.map(object => object.id) }]);
    await withSessionHost({ document, platform: "macos", tool: driver.tool }, async host => {
      const doc0 = readState(host).document;
      const molecule = objectIn(doc0, "molecule");
      const reader = await startReader();
      const readOrder = reader.read.pages[0]!.objects.map(object => object.id);
      expect(readOrder[0]).toBe(molecule.id);
      // The user brings the molecule to the front (its own Undo entry).
      await act(async () => {
        expect(commitUserEditForTests(applyPatch(doc0, { op: "reorderObject", objectId: molecule.id, placement: "front" }),
          "Bring to Front")).toBe(true);
      });
      const restacked = host.document();
      expect(restacked.pages[0]!.objects.map(object => object.id).at(-1)).toBe(molecule.id);

      await reader.write(() => ({ op: "setObjectOrder", pageId, objectIds: readOrder }));
      expect(reader.pending.failure).toBeInstanceOf(Error);
      expect(failureText(reader.pending)).toBe(queuedWriteTargetChangedMessage(molecule.id, restacked));
      expect(host.document()).toEqual(restacked);
      const { stacks } = await expectHistory(host, { past: 1, future: 0 });
      expect(stacks.past).toEqual([doc0]);
    });
  });
});

// Round 6, item 6: the mounted tests' stand-in for a user edit (`commitUserEditForTests`) is no way in for a
// production build (AGENTS.md section 5): the document window does not export it, and offers its commit funnel
// to the test-only module only when the build's mode is "test".
describe("the user-edit commit for tests", () => {
  it("is not exported by the document window, and is offered only in a test build", async () => {
    const windowModule = await import("./MainWindow");
    expect(Object.keys(windowModule)).not.toContain("commitUserEditForTests");
    const source = readMainWindowSources();
    expect(source).toMatch(/if \(import\.meta\.env\.MODE !== "test"\) return undefined;\s*return offerUserEditCommitForTests\(/);
    expect(source.match(/offerUserEditCommitForTests\(/g)).toHaveLength(1);
  });
});
