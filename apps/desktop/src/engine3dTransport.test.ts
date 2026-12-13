// @vitest-environment node
// The timing and lifecycle of an Interactive 3D session, pinned below the session functions: every
// transport (the WebAssembly module's, the app's default, and a test's) must give these same outcomes.
import { invoke } from "@tauri-apps/api/core";
import type { MoleculeObject } from "@chemdraft/chem-core";
import { Engine3DProtocolVersion, type Engine3DCoordinate, type Engine3DRequest } from "@chemdraft/engine3d-api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  beginEngine3dWorkspaceDrag,
  type Engine3dSessionHandle,
  closeEngine3dWorkspaceSession,
  createEngine3dSessionInputFromMolecule,
  endEngine3dWorkspaceDrag,
  openEngine3dWorkspaceSession,
  pollEngine3dWorkspaceSessionState,
  reduceEngine3dSidecarOutput,
  readEngine3dSidecarStatus,
  setEngine3dTransportForTesting,
  updateEngine3dWorkspaceDrag,
  type Engine3dSidecarSessionOutput,
  type Engine3dWorkspaceSessionState
} from "./engine3dSidecar";
import { createEngine3dTestTransport, type Engine3dTestHandler, type Engine3dTestReply, type Engine3dTestTransportOptions } from "./engine3dTestTransport";
import { createEngine3dReplayTransport, readEngine3dGolden, type Engine3dGolden } from "./engine3dReplayTransport";
import { createEngine3dNodeWorkerFactory } from "./engine3dWasm/engine3dNodeWorker";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const NotReady = "Interactive 3D sidecar did not become ready within 12 seconds.";
const StartFailed = "Interactive 3D sidecar failed to start: the sidecar session closed before sending coordinates";
const SettleTimedOut = "the sidecar timed out settling the tug";

const ethanol: MoleculeObject = {
  id: "mol_ethanol", type: "molecule", x: 0, y: 0, width: 52, height: 15, rotation: 0, style: {},
  structureFormat: "molfile-v2000", structure: "",
  atoms: [
    { id: "c1", element: "C", x: 0, y: 15, formalCharge: 0 },
    { id: "c2", element: "C", x: 26, y: 0, formalCharge: 0 },
    { id: "o3", element: "O", x: 52, y: 15, formalCharge: 0 }
  ],
  bonds: [
    { id: "b1", fromAtomId: "c1", toAtomId: "c2", order: "single" },
    { id: "b2", fromAtomId: "c2", toAtomId: "o3", order: "single" }
  ],
  superatoms: [],
  rGroups: []
};
const relaxed: Record<string, Engine3DCoordinate> = {
  c1: { x: -1.27, y: -0.42, z: 0 }, c2: { x: 0, y: 0.35, z: 0.02 }, o3: { x: 1.2, y: -0.4, z: -0.01 }
};

function message(request: Engine3DRequest | undefined, body: object): string {
  return JSON.stringify({ protocolVersion: Engine3DProtocolVersion, sessionId: "session", requestId: request?.requestId ?? "poll", ...body });
}
const ok = (request: Engine3DRequest | undefined) => message(request, { type: "response", ok: true, result: { sessionId: "session" } });
const frame = (request: Engine3DRequest | undefined, reason: string, revision: number) =>
  message(request, { type: "event", eventType: "coordinatesChanged", reason, coordinateRevision: revision, coords3dByAtomId: relaxed });

/** A helper that answers createSession with coordinates and every other request with a bare response. */
const answering: Engine3dTestHandler = request => request?.type === "createSession"
  ? [ok(request), frame(request, "embed", 1)]
  : request ? [ok(request)] : [];

function install(handler: Engine3dTestHandler, options?: Engine3dTestTransportOptions) {
  const transport = createEngine3dTestTransport(handler, options);
  setEngine3dTransportForTesting(transport);
  return transport;
}

function open(options: { checkStereo?: boolean; signal?: AbortSignal; tabId?: string } = {}) {
  return openEngine3dWorkspaceSession({
    input: createEngine3dSessionInputFromMolecule(ethanol),
    checkStereo: options.checkStereo ? () => undefined : undefined,
    signal: options.signal,
    tabId: options.tabId
  });
}

/** Let a pending promise settle without moving the fake clock. */
const flush = () => vi.advanceTimersByTimeAsync(0);

/** A promise the test settles by hand: a transport call held unanswered. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

/** The rejection message of a promise, or `undefined` when it resolved. */
const failureOf = (promise: Promise<unknown>) => promise.then(() => undefined, (error: Error) => error.message);

describe("Interactive 3D transport seam", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(invoke).mockReset();
  });
  afterEach(() => {
    setEngine3dTransportForTesting();
    vi.useRealTimers();
  });

  it("polls a start every 80 ms and, after 12 s without coordinates, stops it once and rejects", async () => {
    const transport = install(request => request ? [ok(request)] : []);
    const start = vi.spyOn(transport, "start");
    const stop = vi.spyOn(transport, "stop");
    const failure = failureOf(open());
    await flush();
    const kinds = () => transport.calls.map(call => call.kind);
    expect(kinds()).toEqual(["start"]);
    await vi.advanceTimersByTimeAsync(79);
    expect(kinds()).toEqual(["start"]);
    await vi.advanceTimersByTimeAsync(1);
    expect(kinds()).toEqual(["start", "poll"]);
    await vi.advanceTimersByTimeAsync(80);
    expect(kinds()).toEqual(["start", "poll", "poll"]);
    await vi.advanceTimersByTimeAsync(12_000 - 160 - 1);
    expect(kinds().filter(kind => kind === "stop")).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(await failure).toBe(NotReady);
    expect(kinds().filter(kind => kind === "poll")).toHaveLength(12_000 / 80);
    expect(kinds().filter(kind => kind === "stop")).toHaveLength(1);
    expect(kinds().at(-1)).toBe("stop");
    const { handle } = await start.mock.results[0].value as { handle: Engine3dSessionHandle };
    expect(stop).toHaveBeenCalledOnce();
    expect(stop.mock.calls[0][0]).toBe(handle);
  });

  it("retires a session whose settle never comes after 2 s: dispose, then stop, and the timeout warning", async () => {
    const transport = install(answering);
    let session = await open({ checkStereo: true });
    session = await beginEngine3dWorkspaceDrag(session, "o3");
    const before = transport.calls.length;
    const ending = endEngine3dWorkspaceDrag(session, "o3");
    await flush();
    const sinceEnd = () => transport.calls.slice(before + 1).filter(call => call.kind !== "poll");
    expect(transport.calls.slice(before).map(call => call.request?.type ?? call.kind)).toEqual(["endDrag"]);
    await vi.advanceTimersByTimeAsync(1_999);
    // Neither the dispose nor the stop comes before the 2 s deadline: only polls.
    expect(sinceEnd()).toEqual([]);
    expect(transport.calls.slice(before + 1).every(call => call.kind === "poll")).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    const ended = await ending;
    const after = sinceEnd();
    expect(after.map(call => call.request?.type ?? call.kind)).toEqual(["dispose", "stop"]);
    expect(after[0].kind).toBe("send");
    expect(ended.closed).toBe(true);
    expect(ended.stereo?.warning?.reason).toBe(SettleTimedOut);
    expect(ended.coords3dByAtomId).toEqual(relaxed);
  });

  it("drops a reply whose seq is not above lastSeq and applies the next newer one", () => {
    const state: Engine3dWorkspaceSessionState = {
      processSessionId: "process", requestSerial: 2, coordinateRevision: 0, selectedAtomIds: [],
      closed: false, exited: false, warnings: [], errors: [], lastSeq: 3
    };
    const reply = (seq: number): Engine3dSidecarSessionOutput => ({
      processSessionId: "process", stderr: "", exited: false, seq, stdoutLines: [frame(undefined, "drag", seq)]
    });
    expect(reduceEngine3dSidecarOutput(state, reply(3))).toBe(state);
    expect(reduceEngine3dSidecarOutput(state, reply(2))).toBe(state);
    expect(reduceEngine3dSidecarOutput(state, { ...reply(3), timedOut: true })).toBe(state);
    const next = reduceEngine3dSidecarOutput(state, reply(4));
    expect(next).not.toBe(state);
    expect(next.lastSeq).toBe(4);
    expect(next.coordinateRevision).toBe(4);
    expect(next.coords3dByAtomId).toEqual(relaxed);
    expect(reduceEngine3dSidecarOutput(next, reply(4))).toBe(next);
  });

  it("closes a session on a timedOut reply, keeping its last valid frame, and fails a start that times out", async () => {
    install(answering);
    const session = await open({ checkStereo: true });
    const timedOut = reduceEngine3dSidecarOutput(session, {
      processSessionId: session.processSessionId, stdoutLines: [], stderr: "", exited: false, seq: 99, timedOut: true
    });
    expect(timedOut.closed).toBe(true);
    expect(timedOut.coords3dByAtomId).toBe(session.coords3dByAtomId);
    expect(timedOut.stereo?.warning?.reason).toBe(SettleTimedOut);

    const transport = install(request => request?.type === "createSession" ? { stdoutLines: [ok(request)], timedOut: true } : []);
    expect(await failureOf(open({ checkStereo: true }))).toBe(NotReady);
    expect(transport.calls.map(call => call.kind)).toEqual(["start"]);
  });

  describe("a poll held while the session starts", () => {
    /** Answers createSession with a response only, so the start polls; each poll waits for the test. */
    function holdingPolls() {
      const polls: ReturnType<typeof deferred<Engine3dTestReply>>[] = [];
      const transport = install((request, call) => {
        if (request) return [ok(request)];
        if (call.kind !== "poll") return [];
        const poll = deferred<Engine3dTestReply>();
        polls.push(poll);
        return poll.promise;
      });
      return { transport, polls };
    }

    it("ignores a stale timed-out reply and goes on to start", async () => {
      const { transport, polls } = holdingPolls();
      const opening = open();
      const outcome = failureOf(opening);
      await vi.advanceTimersByTimeAsync(80);
      expect(polls).toHaveLength(1);
      // A reply numbered at or below the start's (seq 1) is stale: its timeout must not end the start.
      polls[0].resolve({ stdoutLines: [], timedOut: true, seq: 1 });
      await vi.advanceTimersByTimeAsync(80);
      expect(polls).toHaveLength(2);
      polls[1].resolve([frame(undefined, "embed", 1)]);
      await flush();
      expect(await outcome).toBeUndefined();
      const session = await opening;
      expect(session.coords3dByAtomId).toEqual(relaxed);
      expect(session.closed).toBe(false);
      expect(session.lastSeq).toBe(3);
      expect(transport.calls.map(call => call.kind)).toEqual(["start", "poll", "poll"]);
    });

    it("fails the start on a fresh timed-out reply, without a stop", async () => {
      const { transport, polls } = holdingPolls();
      const failure = failureOf(open());
      await vi.advanceTimersByTimeAsync(80);
      polls[0].resolve({ stdoutLines: [], timedOut: true });
      await flush();
      expect(await failure).toBe(NotReady);
      expect(transport.calls.map(call => call.kind)).toEqual(["start", "poll"]);
    });

    it.each([
      ["rejects", (poll: ReturnType<typeof deferred<Engine3dTestReply>>) => poll.reject(new Error("the shell lost the session"))],
      ["times out", (poll: ReturnType<typeof deferred<Engine3dTestReply>>) => poll.resolve({ stdoutLines: [], timedOut: true })]
    ])("stops a start aborted while its poll is out, once, when the poll %s", async (_, settle) => {
      const { transport, polls } = holdingPolls();
      const start = vi.spyOn(transport, "start");
      const stop = vi.spyOn(transport, "stop");
      const controller = new AbortController();
      const failure = failureOf(open({ signal: controller.signal }));
      await vi.advanceTimersByTimeAsync(80);
      expect(polls).toHaveLength(1);
      controller.abort();
      await flush();
      expect(transport.calls.map(call => call.kind)).toEqual(["start", "poll"]);
      settle(polls[0]);
      await flush();
      expect(await failure).toBe(StartFailed);
      expect(transport.calls.map(call => call.kind)).toEqual(["start", "poll", "stop"]);
      const { handle } = await start.mock.results[0].value as { handle: Engine3dSessionHandle };
      expect(stop).toHaveBeenCalledOnce();
      expect(stop.mock.calls[0][0]).toBe(handle);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(transport.calls.map(call => call.kind)).toEqual(["start", "poll", "stop"]);
    });
  });

  describe("a timeout while the stereo guard reseeds", () => {
    const inverted: Record<string, Engine3DCoordinate> = { ...relaxed, o3: { x: 1.2, y: -0.4, z: 9 } };
    const reseeded: Record<string, Engine3DCoordinate> = {
      c1: { x: -1.25, y: -0.4, z: 0.01 }, c2: { x: 0.01, y: 0.36, z: 0.02 }, o3: { x: 1.21, y: -0.41, z: 0 }
    };
    const coordsLine = (request: Engine3DRequest | undefined, eventType: string, coords: object, extra: object = {}) =>
      message(request, { type: "event", eventType, coords3dByAtomId: coords, ...extra });
    const uff = { capabilities: { headlessPhysics: true, forceField: "UFF" } };
    const forceField = (request: Engine3DRequest | undefined) => message(request, {
      type: "event", eventType: "energyChanged", energy: 1, forceField: { name: "UFF", status: "running", energy: 1 }
    });

    /**
     * A UFF helper: the first createSession relaxes, the first updateDrag inverts the stereocentre
     * (so the guard rejects it and reseeds on the next request), and the reseed's createSession is
     * answered by `reseed`, its polls by `reseedPoll`.
     */
    function reseeding(reseed: (request: Engine3DRequest) => Engine3dTestReply, reseedPoll: () => Engine3dTestReply) {
      let creates = 0;
      return install(request => {
        if (!request) return creates > 1 ? reseedPoll() : [];
        if (request.type === "createSession") {
          creates += 1;
          if (creates > 1) return reseed(request);
          return [ok(request), coordsLine(request, "ready", relaxed, { ...uff, coordinateRevision: 0 }),
            coordsLine(request, "coordinatesChanged", relaxed, { reason: "initial-relax", coordinateRevision: 1 }), forceField(request)];
        }
        if (request.type === "updateDrag") {
          return [ok(request), coordsLine(request, "coordinatesChanged", inverted, { reason: "drag", coordinateRevision: 2 })];
        }
        return [ok(request)];
      });
    }

    async function pullUntilReseed() {
      let session = await openEngine3dWorkspaceSession({
        input: createEngine3dSessionInputFromMolecule(ethanol),
        checkStereo: coords => coords.o3.z > 5 ? "the stereocenter at C2 would invert" : undefined
      });
      session = await beginEngine3dWorkspaceDrag(session, "o3");
      session = await updateEngine3dWorkspaceDrag(session, "o3", { x: 1.6, y: 0.3, z: 9 });
      expect(session.stereo?.needsReseed).toBe(true);
      expect(session.coords3dByAtomId).toEqual(relaxed);
      return session;
    }

    it("keeps the timed-out reseed reply's valid frame and the timeout warning", async () => {
      const transport = reseeding(request => ({
        stdoutLines: [ok(request), coordsLine(request, "ready", reseeded, { ...uff, coordinateRevision: 0 })], timedOut: true
      }), () => []);
      const session = await pullUntilReseed();
      const before = transport.calls.length;
      const next = await updateEngine3dWorkspaceDrag(session, "o3", { x: 1.7, y: 0.3, z: 9 });
      expect(transport.calls.slice(before).map(call => call.request?.type ?? call.kind)).toEqual(["createSession"]);
      expect(next.closed).toBe(true);
      expect(next.stereo?.warning).toEqual({ reason: SettleTimedOut });
      expect(next.coords3dByAtomId).toEqual(reseeded);
    });

    it("keeps the last valid frame and the timeout warning when the reseed times out while relaxing", async () => {
      const transport = reseeding(request => [ok(request), coordsLine(request, "ready", reseeded, { ...uff, coordinateRevision: 0 })],
        () => ({ stdoutLines: [], timedOut: true }));
      const session = await pullUntilReseed();
      const before = transport.calls.length;
      const ending = endEngine3dWorkspaceDrag(session, "o3");
      await vi.advanceTimersByTimeAsync(80);
      const next = await ending;
      expect(transport.calls.slice(before).map(call => call.request?.type ?? call.kind)).toEqual(["createSession", "poll"]);
      expect(next.closed).toBe(true);
      expect(next.stereo?.warning).toEqual({ reason: SettleTimedOut });
      // The reseed's ready frame passed the guard before the timeout: it is the last valid frame.
      expect(next.coords3dByAtomId).toEqual(reseeded);
    });

    it("keeps the pre-reseed frame when the timed-out reply carries none", async () => {
      reseeding(request => ({ stdoutLines: [ok(request)], timedOut: true }), () => []);
      const session = await pullUntilReseed();
      const next = await beginEngine3dWorkspaceDrag(session, "o3");
      expect(next.closed).toBe(true);
      expect(next.stereo?.warning).toEqual({ reason: SettleTimedOut });
      expect(next.coords3dByAtomId).toEqual(relaxed);
    });
  });

  it("stops a start aborted during its polls once, polls no more, and rejects", async () => {
    const transport = install(request => request ? [ok(request)] : []);
    const start = vi.spyOn(transport, "start");
    const stop = vi.spyOn(transport, "stop");
    const controller = new AbortController();
    const failure = failureOf(open({ signal: controller.signal }));
    await vi.advanceTimersByTimeAsync(80);
    expect(transport.calls.map(call => call.kind)).toEqual(["start", "poll"]);
    controller.abort();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await failure).toBe(StartFailed);
    expect(transport.calls.map(call => call.kind)).toEqual(["start", "poll", "stop"]);
    const { handle } = await start.mock.results[0].value as { handle: Engine3dSessionHandle };
    expect(stop.mock.calls).toEqual([[handle]]);
    expect(stop.mock.calls[0][0]).toBe(handle);
  });

  it("stops a start aborted while it was held, once it answers, on the handle it returned", async () => {
    const transport = install(answering, { holdStart: true });
    const start = vi.spyOn(transport, "start");
    const stop = vi.spyOn(transport, "stop");
    const controller = new AbortController();
    const failure = failureOf(open({ signal: controller.signal }));
    await flush();
    expect(transport.heldStarts()).toBe(1);
    controller.abort();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(transport.calls.map(call => call.kind)).toEqual(["start"]);
    await transport.releaseStart();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await failure).toBe(StartFailed);
    expect(transport.calls.map(call => call.kind)).toEqual(["start", "stop"]);
    const { handle } = await start.mock.results[0].value as { handle: Engine3dSessionHandle };
    expect(stop).toHaveBeenCalledOnce();
    expect(stop.mock.calls[0][0]).toBe(handle);
  });

  it.each([
    ["the start's reply", answering],
    ["a poll's reply", ((request, call) => request ? [ok(request)] : call.kind === "poll" ? [frame(undefined, "embed", 1)] : []) as Engine3dTestHandler]
  ])("stops a start whose stereo check aborts it while reducing %s, which would have made it ready", async (_, handler) => {
    const transport = install(handler);
    const start = vi.spyOn(transport, "start");
    const stop = vi.spyOn(transport, "stop");
    const controller = new AbortController();
    const checked: Record<string, Engine3DCoordinate>[] = [];
    const opening = openEngine3dWorkspaceSession({
      input: createEngine3dSessionInputFromMolecule(ethanol),
      // The caller's check aborts the start (a tab closed meanwhile, say) on the frame that makes it ready.
      checkStereo: coords => {
        if (coords === relaxed || JSON.stringify(coords) === JSON.stringify(relaxed)) {
          checked.push(coords);
          controller.abort();
        }
        return undefined;
      },
      signal: controller.signal
    });
    const failure = failureOf(opening);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(checked).toHaveLength(1);
    expect(await failure).toBe(StartFailed);
    const kinds = transport.calls.map(call => call.kind);
    expect(kinds.filter(kind => kind === "stop")).toEqual(["stop"]);
    expect(kinds.at(-1)).toBe("stop");
    const { handle } = await start.mock.results[0].value as { handle: Engine3dSessionHandle };
    expect(stop.mock.calls).toEqual([[handle]]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(transport.calls.map(call => call.kind)).toEqual(kinds);
  });

  it("starts nothing when the signal is already aborted", async () => {
    const transport = install(answering);
    const controller = new AbortController();
    controller.abort();
    expect(await failureOf(open({ signal: controller.signal }))).toBe(StartFailed);
    expect(transport.calls).toEqual([]);
  });

  it.each([true, false])("closes a session with busy %s: dispose only while not busy, stop once either way", async busy => {
    const transport = install(answering, { busy: () => busy });
    const session = await open();
    const before = transport.calls.length;
    const closed = await closeEngine3dWorkspaceSession(session);
    const calls = transport.calls.slice(before);
    expect(calls.map(call => call.kind)).toEqual(busy ? ["stop"] : ["send", "stop"]);
    if (!busy) expect(calls[0].request?.type).toBe("dispose");
    expect(closed.processSessionId).toBe(session.processSessionId);
  });

  it("hands the tab id to start and keeps it in the state beside the handle start returned", async () => {
    const transport = install(answering);
    const start = vi.spyOn(transport, "start");
    const session = await open({ tabId: "tab-7" });
    expect(start).toHaveBeenCalledWith([expect.stringContaining("\"createSession\"")], { tabId: "tab-7" });
    const { handle } = await start.mock.results[0].value;
    expect(session.tabId).toBe("tab-7");
    expect(session.handle).toBe(handle);
    expect(session.processSessionId).toBe(handle.processSessionId);
  });

  it("passes a hand-built state's process session id to the transport and keeps numbering its replies", async () => {
    const transport = install(request => request ? [ok(request)] : [frame(undefined, "drag", 7)]);
    const state: Engine3dWorkspaceSessionState = {
      processSessionId: "hand-built", sessionId: "session", requestSerial: 2, coordinateRevision: 0,
      selectedAtomIds: [], closed: false, exited: false, warnings: [], errors: []
    };
    const polled = await pollEngine3dWorkspaceSessionState(state);
    const again = await pollEngine3dWorkspaceSessionState(polled);
    expect(transport.calls.map(call => [call.kind, call.processSessionId])).toEqual([["poll", "hand-built"], ["poll", "hand-built"]]);
    expect([polled.lastSeq, again.lastSeq]).toEqual([1, 2]);
    expect(again.coords3dByAtomId).toEqual(relaxed);
  });
});

describe("the default transport", () => {
  const NativeSessionCommands = [
    "engine3d_sidecar_start_session", "engine3d_sidecar_send_session", "engine3d_sidecar_poll_session", "engine3d_sidecar_stop_session"
  ];

  /**
   * `Worker` as the app's module host constructs it, each one the real module in-process
   * (engine3dNodeWorker.ts). Records how each was constructed and how many messages each was posted.
   */
  function stubModuleWorker() {
    const created: { url: string; options: unknown; posted: number }[] = [];
    const nodeWorker = createEngine3dNodeWorkerFactory();
    vi.stubGlobal("Worker", function ModuleWorker(url: URL, options: unknown) {
      const record = { url: String(url), options, posted: 0 };
      created.push(record);
      const worker = nodeWorker();
      const postMessage = worker.postMessage.bind(worker);
      worker.postMessage = (message: unknown) => {
        record.posted += 1;
        postMessage(message);
      };
      return worker;
    });
    return created;
  }

  /** Every invoke name; the status command answers as a desktop shell would. */
  function recordInvokes(source = "bundled") {
    const names: string[] = [];
    vi.mocked(invoke).mockImplementation(async name => {
      names.push(name);
      if (name === "engine3d_sidecar_status") return { available: true, source, targetTriple: "x86_64-apple-darwin", logEnabled: false };
      throw new Error(`${name} reached the native bridge`);
    });
    return names;
  }

  const openWithStereo = () => openEngine3dWorkspaceSession({ input: createEngine3dSessionInputFromMolecule(ethanol), checkStereo: () => undefined });

  beforeEach(() => {
    // The default transport, the one a user's session runs: nothing installed.
    setEngine3dTransportForTesting();
    vi.mocked(invoke).mockReset();
  });
  afterEach(() => {
    setEngine3dTransportForTesting();
    vi.unstubAllGlobals();
    vi.mocked(invoke).mockReset();
  });

  it("is the module host: each session runs in an engine3d worker and no session command reaches invoke", async () => {
    const created = stubModuleWorker();
    const names = recordInvokes();
    await readEngine3dSidecarStatus();

    let session = await openWithStereo();
    expect(session.errors).toEqual([]);
    expect(Object.keys(session.coords3dByAtomId ?? {}).sort()).toEqual(["c1", "c2", "o3"]);
    session = await pollEngine3dWorkspaceSessionState(session);
    session = await beginEngine3dWorkspaceDrag(session, "o3");
    session = await updateEngine3dWorkspaceDrag(session, "o3", { x: 1.6, y: 0.3, z: 0.4 });
    session = await endEngine3dWorkspaceDrag(session, "o3");
    expect(session.lastCoordinateReason).toBe("settle");
    session = await closeEngine3dWorkspaceSession(session);
    expect(session.closed).toBe(true);
    expect(session.errors).toEqual([]);

    // One worker, constructed as the one form Vite bundles a worker from.
    expect(created).toHaveLength(1);
    expect(created[0].url).toMatch(/\/engine3dWasm\/engine3dWorker\.ts$/);
    expect(created[0].options).toEqual({ type: "module" });
    // init, createSession, beginDrag, updateDrag, endDrag, dispose.
    expect(created[0].posted).toBe(6);
    expect(names).toEqual(["engine3d_sidecar_status"]);
    for (const command of NativeSessionCommands) expect(names).not.toContain(command);
  }, 30_000);

  it("keeps a session on the transport it started on, whatever a later status read or installed transport says", async () => {
    const created = stubModuleWorker();
    const names = recordInvokes();
    await readEngine3dSidecarStatus();
    let session = await openWithStereo();
    expect(created).toHaveLength(1);
    const startedOn = session.transport;
    expect(startedOn).toBeDefined();

    // Mid-session the status changes (a source the old choice would have switched on) and a test transport is installed.
    recordInvokes("module");
    expect((await readEngine3dSidecarStatus())?.source).toBe("bundled");
    const other = install(answering);

    session = await pollEngine3dWorkspaceSessionState(session);
    session = await beginEngine3dWorkspaceDrag(session, "o3");
    session = await updateEngine3dWorkspaceDrag(session, "o3", { x: 1.6, y: 0.3, z: 0.4 });
    session = await endEngine3dWorkspaceDrag(session, "o3");
    expect(session.lastCoordinateReason).toBe("settle");
    session = await closeEngine3dWorkspaceSession(session);
    expect(session.closed).toBe(true);
    expect(session.errors).toEqual([]);
    expect(session.transport).toBe(startedOn);
    // Every call stayed on the module: its worker got them all, the installed transport none.
    expect(other.calls).toEqual([]);
    expect(created).toHaveLength(1);
    expect(created[0].posted).toBe(6);

    // A new session starts on the installed transport.
    const onOther = await open();
    expect(onOther.transport).toBe(other);
    expect(other.calls.map(call => call.kind)).toEqual(["start"]);
    expect(created).toHaveLength(1);
  }, 30_000);

  it("keeps a session on a test transport after teardown, and teardown leaves no test transport for the next session", async () => {
    const created = stubModuleWorker();
    recordInvokes();
    const first = install(answering);
    let session = await open();
    expect(session.transport).toBe(first);

    // Teardown mid-session: the open session keeps its transport...
    setEngine3dTransportForTesting();
    session = await pollEngine3dWorkspaceSessionState(session);
    session = await beginEngine3dWorkspaceDrag(session, "o3");
    session = await closeEngine3dWorkspaceSession(session);
    expect(first.sessionLog("process-1")).toEqual(["start", "send beginDrag", "send dispose", "stop"]);
    expect(created).toHaveLength(0);

    // ...and the next session starts on the module, not on the torn-down transport.
    let next = await openWithStereo();
    expect(created).toHaveLength(1);
    expect(next.transport).not.toBe(first);
    next = await closeEngine3dWorkspaceSession(next);
    expect(next.closed).toBe(true);
    expect(first.calls).toHaveLength(5);
  }, 30_000);

  it("numbers replies in dispatch order, so a reply that arrives late is stale", async () => {
    const held: { kind: string; reply: ReturnType<typeof deferred<Engine3dTestReply>> }[] = [];
    const transport = install((request, call) => {
      if (call.kind === "start") return answering(request, call);
      const reply = deferred<Engine3dTestReply>();
      held.push({ kind: call.kind, reply });
      return reply.promise;
    });
    const session = await open();
    expect(session.lastSeq).toBe(1);
    const handle = session.handle!;
    const first = transport.poll(handle);
    const second = transport.poll(handle);
    expect(held.map(entry => entry.kind)).toEqual(["poll", "poll"]);
    // The second poll's reply arrives first.
    held[1].reply.resolve([frame(undefined, "drag", 3)]);
    const late = await second;
    held[0].reply.resolve([frame(undefined, "drag", 2)]);
    const early = await first;
    expect([early.seq, late.seq]).toEqual([2, 3]);
    const applied = reduceEngine3dSidecarOutput(session, late);
    expect(applied.lastSeq).toBe(3);
    expect(applied.coordinateRevision).toBe(3);
    expect(reduceEngine3dSidecarOutput(applied, early)).toBe(applied);
  });
});

describe("the replay transport's failures", () => {
  // The app's own atom ids, by molfile index; the golden's are atom_1 to atom_8.
  const appIds = ["a1", "a2", "a3", "a4", "a5", "a6", "a7", "a8"];
  const golden = () => readEngine3dGolden("aarch64-apple-darwin", "stereo");

  /** The golden's own createSession, re-keyed to the app's atom ids. */
  function appCreate(from: Engine3dGolden, ids = appIds): string {
    const request = from.requests[0].request;
    if (request.type !== "createSession") throw new Error("the stereo golden starts with createSession");
    const goldenIds = request.input.atomIdByMolfileIndex;
    const seed = Object.fromEntries(goldenIds.slice(0, ids.length).map((id, i) => [ids[i], request.input.coords3dByAtomId![id]]));
    return JSON.stringify({ ...request, requestId: "app-1", input: { ...request.input, atomIdByMolfileIndex: ids, coords3dByAtomId: seed } });
  }
  const drag = (type: "beginDrag" | "updateDrag" | "endDrag" | "dispose", requestId: string, atomId?: string) => JSON.stringify({
    protocolVersion: Engine3DProtocolVersion, type, requestId, sessionId: "engine3d-session-1",
    ...(atomId ? { atomId } : {}), ...(type === "updateDrag" ? { target: { x: 0, y: 0, z: 0 } } : {})
  });
  /** What the replay has recorded, to show a failure left it untouched. */
  const record = (replay: ReturnType<typeof createEngine3dReplayTransport>) => ({
    exchanges: replay.exchanges.length, frames: replay.frames.length, log: replay.log.length,
    counts: (["createSession", "beginDrag", "updateDrag", "endDrag", "dispose"] as const).map(type => replay.answered(type))
  });

  it("refuses a drag on another atom than the golden's without counting it, then answers the right one with the golden's first", async () => {
    const replay = createEngine3dReplayTransport(golden());
    const { handle } = await replay.start([appCreate(golden())], {});
    const before = record(replay);
    // The golden's first beginDrag drags atom_3 (molfile index 2): a2 is index 1, and ghost is no atom at all.
    await expect(replay.send(handle, [drag("beginDrag", "app-2", "a2")])).rejects.toThrow(/drags atom index 1, the golden's req_begin drags 2/);
    await expect(replay.send(handle, [drag("beginDrag", "app-2", "ghost")])).rejects.toThrow(/drags atom index -1/);
    expect(record(replay)).toEqual(before);
    const answered = await replay.send(handle, [drag("beginDrag", "app-2", "a3")]);
    expect(replay.exchanges.at(-1)).toMatchObject({ type: "beginDrag", ordinal: 1, golden: { requestId: "req_begin" } });
    expect(answered.stdoutLines.flatMap(line => JSON.parse(line).result?.draggedAtomId ?? [])).toEqual(["a3"]);

    await expect(replay.send(handle, [drag("updateDrag", "app-3", "a1")])).rejects.toThrow(/updateDrag #1/);
    await replay.send(handle, [drag("updateDrag", "app-3", "a3")]);
    expect(replay.exchanges.at(-1)).toMatchObject({ type: "updateDrag", ordinal: 1, golden: { requestId: "req_drag_1" } });
    expect(replay.answered("updateDrag")).toBe(1);
  });

  it("refuses a request the golden has no n-th answer for without counting it", async () => {
    const replay = createEngine3dReplayTransport(golden());
    const { handle } = await replay.start([appCreate(golden())], {});
    await replay.send(handle, [drag("dispose", "app-2")]);
    const before = record(replay);
    await expect(replay.send(handle, [drag("dispose", "app-3")])).rejects.toThrow("has no golden answer for dispose #2");
    await expect(replay.send(handle, [drag("dispose", "app-4")])).rejects.toThrow("has no golden answer for dispose #2");
    expect(record(replay)).toEqual(before);
  });

  it("refuses requests before any createSession, and a createSession with another atom count, without counting them", async () => {
    const replay = createEngine3dReplayTransport(golden());
    await expect(replay.send({ processSessionId: "none" }, [drag("beginDrag", "app-1", "a3")])).rejects.toThrow(/came before any createSession/);
    await expect(replay.start([appCreate(golden(), appIds.slice(0, 7))], {}))
      .rejects.toThrow("the app's createSession has 7 atoms, the golden's 8");
    expect(record(replay)).toEqual({ exchanges: 0, frames: 0, log: 0, counts: [0, 0, 0, 0, 0] });
  });

  it("refuses a golden line naming an atom with no app atom at its molfile index, without counting or recording it", async () => {
    // A golden whose first drag frame names atom_9, which its createSession never declared.
    const tampered = golden();
    const entry = tampered.requests.find(({ request }) => request.type === "updateDrag")!;
    entry.lines = entry.lines.map(line => line.replace("\"atom_8\":", "\"atom_9\":"));
    expect(entry.lines.some(line => line.includes("\"atom_9\":"))).toBe(true);
    const replay = createEngine3dReplayTransport(tampered);
    const { handle } = await replay.start([appCreate(tampered)], {});
    await replay.send(handle, [drag("beginDrag", "app-2", "a3")]);
    const before = record(replay);
    await expect(replay.send(handle, [drag("updateDrag", "app-3", "a3")]))
      .rejects.toThrow("Replay stereo: the golden's atom atom_9 has no app atom at its molfile index");
    expect(record(replay)).toEqual(before);
    expect(replay.frames.every(frame => Object.keys(frame.coords3dByAtomId).every(id => appIds.includes(id)))).toBe(true);
  });
});
