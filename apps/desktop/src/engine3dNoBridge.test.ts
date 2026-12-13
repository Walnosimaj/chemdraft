// @vitest-environment node
// Interactive 3D with the WebAssembly module as the app's engine: a session runs through the module
// host and its worker, and only status reads (and their diagnostic lines) reach the desktop shell.
import { invoke } from "@tauri-apps/api/core";
import type { MoleculeObject } from "@chemdraft/chem-core";
import { Engine3DProtocolVersion, type Engine3DCoordinate, type Engine3DRequest } from "@chemdraft/engine3d-api";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  beginEngine3dWorkspaceDrag,
  closeEngine3dWorkspaceSession,
  createDefaultEngine3dTransport,
  createEngine3dSessionInputFromMolecule,
  endEngine3dWorkspaceDrag,
  openEngine3dWorkspaceSession,
  readEngine3dSidecarStatus,
  setEngine3dTransportForTesting,
  updateEngine3dWorkspaceDrag
} from "./engine3dSidecar";
import { createEngine3dNodeWorkerFactory } from "./engine3dWasm/engine3dNodeWorker";
import type { Engine3dWorkerRequest, Engine3dWorkerResponse } from "./engine3dWasm/engine3dWorkerCore";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const NativeSessionCommands = [
  "engine3d_sidecar_start_session",
  "engine3d_sidecar_send_session",
  "engine3d_sidecar_poll_session",
  "engine3d_sidecar_stop_session"
];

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

/** Records every invoke name; answers the status command as a desktop shell with the log on. */
function recordInvokes(): string[] {
  const names: string[] = [];
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockImplementation(async name => {
    names.push(name);
    return name === "engine3d_sidecar_status"
      ? { available: true, source: "bundled", targetTriple: "x86_64-apple-darwin", logEnabled: true }
      : undefined;
  });
  return names;
}

function openEthanol(signal?: AbortSignal) {
  return openEngine3dWorkspaceSession({
    input: createEngine3dSessionInputFromMolecule(ethanol), checkStereo: () => undefined, ...(signal ? { signal } : {})
  });
}

type Listener = (event: { data?: unknown }) => void;
type Answer = (request: Engine3DRequest) => string[] | undefined;

/**
 * A worker that records what it is sent and counts `terminate`. `answer` gives each request's reply
 * lines; `undefined` leaves the batch unanswered. A batch's answer is posted on a microtask, as a
 * worker's message arrives after the post returns.
 */
class ScriptedWorker {
  readonly posted: Engine3dWorkerRequest[] = [];
  terminated = 0;
  private answered = 0;
  private readonly listeners = new Map<string, Set<Listener>>();

  constructor(private readonly answer: Answer = () => undefined) {}

  postMessage(message: Engine3dWorkerRequest): void {
    this.posted.push(structuredClone(message));
    if (message.kind !== "lines") return;
    const replies = message.lines.map(line => this.answer(JSON.parse(line) as Engine3DRequest));
    if (replies.some(reply => reply === undefined)) return;
    queueMicrotask(() => {
      if (this.terminated) return;
      this.answered += 1;
      const data: Engine3dWorkerResponse = { kind: "output", seq: this.answered, lines: replies.flatMap(reply => reply!), diagnostics: "" };
      for (const listener of this.listeners.get("message") ?? []) listener({ data });
    });
  }

  terminate(): void {
    this.terminated += 1;
  }

  addEventListener(type: string, listener: Listener): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(listener);
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }

  get batches(): string[][] {
    return this.posted.flatMap(message => message.kind === "lines" ? [message.lines] : []);
  }
}

const relaxed: Record<string, Engine3DCoordinate> = {
  c1: { x: -1.27, y: -0.42, z: 0 }, c2: { x: 0, y: 0.35, z: 0.02 }, o3: { x: 1.2, y: -0.4, z: -0.01 }
};
const pulled: Record<string, Engine3DCoordinate> = { ...relaxed, o3: { x: 1.6, y: 0.3, z: 0.4 } };

/** The module's answers: createSession with ready and an initial-relax frame, beginDrag, and updateDrag with a drag frame. */
function answering(skip: readonly string[] = []): Answer {
  let revision = 0;
  return request => {
    if (skip.includes(request.type)) return undefined;
    const line = (body: object) => JSON.stringify({ protocolVersion: Engine3DProtocolVersion, sessionId: "session", requestId: request.requestId, ...body });
    const ok = line({ type: "response", ok: true, result: { sessionId: "session" } });
    switch (request.type) {
      case "createSession":
        return [ok,
          line({ type: "event", eventType: "ready", coordinateRevision: revision, coords3dByAtomId: request.input.coords3dByAtomId,
            capabilities: { headlessPhysics: true, worldSpaceDrag: true, frontendRendering: true, autoOptimize: true, forceField: "UFF" } }),
          line({ type: "event", eventType: "coordinatesChanged", reason: "initial-relax", coordinateRevision: ++revision, coords3dByAtomId: relaxed })];
      case "updateDrag":
        return [ok, line({ type: "event", eventType: "coordinatesChanged", reason: "drag", coordinateRevision: ++revision, coords3dByAtomId: pulled })];
      default:
        return [ok];
    }
  };
}

afterEach(() => {
  setEngine3dTransportForTesting();
  vi.useRealTimers();
  vi.mocked(invoke).mockReset();
});

describe("Interactive 3D without the native bridge", () => {
  it("drives a session through the WebAssembly module and never the native bridge", async () => {
    const names = recordInvokes();
    await readEngine3dSidecarStatus();
    setEngine3dTransportForTesting(createDefaultEngine3dTransport(createEngine3dNodeWorkerFactory()));

    let session = await openEthanol();
    expect(Object.keys(session.coords3dByAtomId ?? {}).sort()).toEqual(["c1", "c2", "o3"]);
    expect(session.errors).toEqual([]);
    session = await beginEngine3dWorkspaceDrag(session, "o3");
    session = await updateEngine3dWorkspaceDrag(session, "o3", { x: 1.6, y: 0.3, z: 0.4 });
    session = await endEngine3dWorkspaceDrag(session, "o3");
    expect(session.errors).toEqual([]);
    expect(session.lastCoordinateReason).toBe("settle");
    session = await closeEngine3dWorkspaceSession(session);
    expect(session.closed).toBe(true);

    // Status reads and the diagnostic lines that travel on the status command; nothing else.
    expect(names.length).toBeGreaterThan(0);
    expect(new Set(names)).toEqual(new Set(["engine3d_sidecar_status"]));
    for (const command of NativeSessionCommands) expect(names).not.toContain(command);
  }, 30_000);

  it("ends a silent engine at the 12 s deadline with the existing start failure", async () => {
    vi.useFakeTimers();
    const workers: ScriptedWorker[] = [];
    const factory = vi.fn(() => {
      const worker = new ScriptedWorker(workers.length === 0 ? () => undefined : answering());
      workers.push(worker);
      return worker as unknown as Worker;
    });
    setEngine3dTransportForTesting(createDefaultEngine3dTransport(factory));

    const opening = openEthanol().then(() => undefined, (error: Error) => error.message);
    await vi.advanceTimersByTimeAsync(12_500);
    expect(await opening).toBe("Interactive 3D sidecar did not become ready within 12 seconds.");
    expect(workers[0].terminated).toBe(1);
    expect(workers[0].batches).toHaveLength(1);

    // A new session starts at once: nothing of the ended one holds it up.
    let opened = false;
    const second = openEthanol().then(state => {
      opened = true;
      return state;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(workers).toHaveLength(2);
    expect(workers[1].posted[0]).toEqual({ kind: "init", env: {} });
    expect(workers[1].batches).toHaveLength(1);
    expect(JSON.parse(workers[1].batches[0][0]).type).toBe("createSession");
    expect(opened).toBe(true);
    expect((await second).coords3dByAtomId).toEqual(relaxed);
    expect(workers[0].terminated).toBe(1);
  });

  it("abandons a start that never answers at once when its signal aborts", async () => {
    vi.useFakeTimers();
    const workers: ScriptedWorker[] = [];
    setEngine3dTransportForTesting(createDefaultEngine3dTransport(() => {
      const worker = new ScriptedWorker(workers.length === 0 ? () => undefined : answering());
      workers.push(worker);
      return worker as unknown as Worker;
    }));

    const controller = new AbortController();
    const opening = openEthanol(controller.signal).then(() => undefined, (error: Error) => error.message);
    await vi.advanceTimersByTimeAsync(0);
    expect(workers).toHaveLength(1);
    expect(workers[0].batches).toHaveLength(1);
    controller.abort();
    // The worker ended in the same task as the abort, not at the 12 s deadline.
    expect(workers[0].terminated).toBe(1);
    expect(await opening).toBe("Interactive 3D sidecar failed to start: the sidecar session closed before sending coordinates");

    // The next session starts on a worker of its own and waits on nothing of the abandoned one.
    const second = openEthanol();
    await vi.advanceTimersByTimeAsync(0);
    expect((await second).coords3dByAtomId).toEqual(relaxed);
    expect(workers).toHaveLength(2);
    expect(workers[1].terminated).toBe(0);
  });

  it("stops a start still waiting for coordinates as soon as its signal aborts, between polls", async () => {
    vi.useFakeTimers();
    const workers: ScriptedWorker[] = [];
    // The start answers, but with no coordinates: the session polls for them.
    setEngine3dTransportForTesting(createDefaultEngine3dTransport(() => {
      const worker = new ScriptedWorker(request => request.type === "createSession"
        ? [JSON.stringify({ protocolVersion: Engine3DProtocolVersion, sessionId: "session", requestId: request.requestId,
          type: "response", ok: true, result: { sessionId: "session" } })]
        : undefined);
      workers.push(worker);
      return worker as unknown as Worker;
    }));

    const controller = new AbortController();
    const opening = openEthanol(controller.signal).then(() => undefined, (error: Error) => error.message);
    await vi.advanceTimersByTimeAsync(100);
    expect(workers[0].terminated).toBe(0);
    controller.abort();
    expect(workers[0].terminated).toBe(1);
    await vi.advanceTimersByTimeAsync(100);
    expect(await opening).toBe("Interactive 3D sidecar failed to start: the sidecar session closed before sending coordinates");
    expect(workers[0].batches).toHaveLength(1);
  });

  it("retires a session whose settle never answers", async () => {
    vi.useFakeTimers();
    const workers: ScriptedWorker[] = [];
    setEngine3dTransportForTesting(createDefaultEngine3dTransport(() => {
      const worker = new ScriptedWorker(answering(["endDrag"]));
      workers.push(worker);
      return worker as unknown as Worker;
    }));

    const opening = openEthanol();
    await vi.advanceTimersByTimeAsync(0);
    let session = await opening;
    session = await beginEngine3dWorkspaceDrag(session, "o3");
    session = await updateEngine3dWorkspaceDrag(session, "o3", { x: 1.6, y: 0.3, z: 0.4 });
    expect(session.coords3dByAtomId).toEqual(pulled);

    let settled: Awaited<ReturnType<typeof endEngine3dWorkspaceDrag>> | undefined;
    const ending = endEngine3dWorkspaceDrag(session, "o3").then(state => {
      settled = state;
    });
    await vi.advanceTimersByTimeAsync(3_000);
    await ending;
    expect(settled!.closed).toBe(true);
    expect(settled!.coords3dByAtomId).toEqual(pulled);
    expect(settled!.stereo?.warning?.reason).toBe("the sidecar timed out settling the tug");
    expect(workers).toHaveLength(1);
    expect(workers[0].terminated).toBe(1);
    // The engine was busy with the endDrag: close stopped it without sending dispose.
    expect(workers[0].batches.map(batch => JSON.parse(batch[0]).type)).toEqual(["createSession", "beginDrag", "updateDrag", "endDrag"]);
  });
});
