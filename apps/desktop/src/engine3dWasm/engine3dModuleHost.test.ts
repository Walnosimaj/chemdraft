import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  reduceEngine3dSidecarOutput,
  type Engine3dSessionHandle,
  type Engine3dSidecarSessionOutput,
  type Engine3dTransport,
  type Engine3dWorkspaceSessionState
} from "../engine3dSidecar";
import {
  ENGINE3D_TOO_MANY_HELD_LINES,
  createEngine3dModuleTransport
} from "./engine3dModuleHost";
import {
  ENGINE3D_OUTPUT_LINE_TOO_LONG,
  ENGINE3D_TOO_MANY_REQUEST_LINES,
  ENGINE3D_TOO_MANY_UNREAD_BYTES,
  ENGINE3D_TOO_MANY_UNREAD_LINES,
  createEngine3dWorkerCore,
  type Engine3dWorkerRequest,
  type Engine3dWorkerResponse,
  type Engine3dWorkerSession
} from "./engine3dWorkerCore";

type Listener = (event: { data?: unknown; message?: string }) => void;

/** A worker that records what it is sent and answers only when the test says. */
class ScriptedWorker {
  readonly posted: Engine3dWorkerRequest[] = [];
  terminated = 0;
  private answered = 0;
  private readonly listeners = new Map<string, Set<Listener>>();

  postMessage(message: Engine3dWorkerRequest): void {
    this.posted.push(structuredClone(message));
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

  answer(lines: string[], diagnostics = ""): void {
    this.answered += 1;
    this.emit("message", { data: { kind: "output", seq: this.answered, lines, diagnostics } satisfies Engine3dWorkerResponse });
  }

  fatal(message: string): void {
    this.emit("message", { data: { kind: "fatal", seq: this.answered + 1, message } satisfies Engine3dWorkerResponse });
  }

  emit(type: string, event: { data?: unknown; message?: string }): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

const request = (type: string, requestId: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ protocolVersion: 2, requestId, sessionId: "s1", type, ...extra });
const updateDrag = (index: number) => request("updateDrag", `engine3d-u${index}`, { targetAtomPosition: { x: index, y: 0, z: 0 } });
const createSession = request("createSession", "engine3d-1");
const ping = (index = 0) => request("ping", `engine3d-p${index}`);

interface Harness {
  transport: Engine3dTransport;
  workers: ScriptedWorker[];
  log: string[];
}

function harness(options: { deadlineMs?: number; now?: () => number; log?: (line: string) => void } = {}): Harness {
  const workers: ScriptedWorker[] = [];
  const log: string[] = [];
  const transport = createEngine3dModuleTransport({
    workerFactory: () => {
      const worker = new ScriptedWorker();
      workers.push(worker);
      return worker as unknown as Worker;
    },
    log: line => log.push(line),
    ...options
  });
  return { transport, workers, log };
}

async function started(h: Harness, lines = [createSession], tabId?: string) {
  const pending = h.transport.start(lines, tabId === undefined ? {} : { tabId });
  const worker = h.workers.at(-1)!;
  worker.answer(["ready"]);
  const { handle, output } = await pending;
  return { handle, output, worker };
}

/** Settles without the clock moving: the promise resolved on its own. */
async function settledNow<T>(promise: Promise<T>): Promise<T> {
  const marker = Symbol("pending");
  const result = await Promise.race([promise, Promise.resolve().then(() => Promise.resolve(marker))]);
  if (result === marker) throw new Error("The call did not resolve without the clock moving.");
  return result as T;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the Interactive 3D module host", () => {
  it("starts a worker with init and one batch and resolves with the answer as seq 1", async () => {
    const h = harness();
    const pending = h.transport.start([createSession], {});
    const worker = h.workers[0];
    expect(worker.posted).toEqual([{ kind: "init", env: {} }, { kind: "lines", lines: [createSession] }]);
    worker.answer(["response", "ready"], "");
    const { handle, output } = await pending;
    expect(handle.processSessionId).toBe("engine3d-module-1");
    expect(output).toEqual({ processSessionId: "engine3d-module-1", stdoutLines: ["response", "ready"], stderr: "", exited: false, seq: 1 });
    // Ids count per transport; an empty start is allowed and still answered once.
    const second = h.transport.start([], {});
    expect(h.workers[1].posted).toEqual([{ kind: "init", env: {} }, { kind: "lines", lines: [] }]);
    h.workers[1].answer([]);
    expect((await second).handle.processSessionId).toBe("engine3d-module-2");
    // A start never ends another session.
    expect(worker.terminated).toBe(0);
    expect(h.transport.busy(handle)).toBe(false);
  });

  it("refuses bad batches with the shell's text as a plain string, before creating a worker", async () => {
    const h = harness();
    await expect(h.transport.start(["a\nb"], {})).rejects.toBe("Interactive 3D protocol messages must be one JSON object per line.");
    expect(h.workers).toHaveLength(0);
    const { handle } = await started(h);
    await expect(h.transport.send(handle, [])).rejects.toBe("Interactive 3D protocol batch cannot be empty.");
    await expect(h.transport.send(handle, Array.from({ length: 129 }, () => "{}")))
      .rejects.toBe("Interactive 3D protocol batch cannot exceed 128 messages.");
    await expect(h.transport.send(handle, ["x".repeat(4_194_305)])).rejects.toBe("Interactive 3D protocol message exceeds 4194304 bytes.");
    expect(h.workers[0].batches).toHaveLength(1);
  });

  it("delivers a reply that missed its send's 250 ms first, in seq order, through send and poll", async () => {
    const h = harness();
    const { handle, worker } = await started(h);

    const late = h.transport.send(handle, [ping(1)]);
    await vi.advanceTimersByTimeAsync(249);
    worker.answer([]); // Within its 250 ms: the send itself gets the reply.
    expect(await late).toMatchObject({ stdoutLines: [], seq: 2 });

    const missed = h.transport.send(handle, [ping(2)]);
    await vi.advanceTimersByTimeAsync(250);
    const empty = await missed;
    // No reply: the newest number already handed out, which the reducer drops as not newer.
    expect(empty).toEqual({ processSessionId: "engine3d-module-1", stdoutLines: [], stderr: "", exited: false, seq: 2 });
    worker.answer(["late reply"]);

    const next = h.transport.send(handle, [ping(3)]);
    worker.answer(["new reply"]);
    const both = await settledNow(next);
    expect(both.stdoutLines).toEqual(["late reply", "new reply"]);
    expect(both.seq).toBe(4);

    const missedAgain = h.transport.send(handle, [ping(4)]);
    await vi.advanceTimersByTimeAsync(250);
    await missedAgain;
    worker.answer(["for the poll"]);
    expect(await settledNow(h.transport.poll(handle))).toMatchObject({ stdoutLines: ["for the poll"], seq: 5 });
    expect(await settledNow(h.transport.poll(handle))).toEqual({
      processSessionId: "engine3d-module-1", stdoutLines: [], stderr: "", exited: false, seq: 5
    });
  });

  it("numbers outputs so the reducer drops an older one fed after a newer one", async () => {
    const h = harness();
    const { handle, worker } = await started(h);
    const missed = h.transport.send(handle, [ping(1)]);
    await vi.advanceTimersByTimeAsync(250);
    await missed;
    worker.answer(["not json from the older reply"]);
    const older = await h.transport.poll(handle);
    const newerPending = h.transport.send(handle, [ping(2)]);
    worker.answer([]);
    const newer = await newerPending;
    expect(older.seq).toBe(2);
    expect(newer.seq).toBe(3);

    const state: Engine3dWorkspaceSessionState = {
      processSessionId: handle.processSessionId,
      handle,
      requestSerial: 0,
      coordinateRevision: 0,
      closed: false,
      exited: false,
      selectedAtomIds: [],
      warnings: [],
      errors: []
    };
    const afterNewer = reduceEngine3dSidecarOutput(state, newer);
    expect(afterNewer.lastSeq).toBe(3);
    expect(reduceEngine3dSidecarOutput(afterNewer, older)).toBe(afterNewer);
    // In order, the older reply would have been applied (its line is not JSON: an error).
    expect(reduceEngine3dSidecarOutput(state, older).errors).toHaveLength(1);
  });

  describe("terminal outputs", () => {
    const openState = (handle: Engine3dSessionHandle): Engine3dWorkspaceSessionState => ({
      processSessionId: handle.processSessionId,
      handle,
      requestSerial: 0,
      coordinateRevision: 0,
      closed: false,
      exited: false,
      selectedAtomIds: [],
      warnings: [],
      errors: []
    });

    it("cannot be undone by an older reply applied after a stop", async () => {
      const h = harness();
      const { handle, output: startOutput, worker } = await started(h);
      const missed = h.transport.send(handle, [ping(1)]);
      await vi.advanceTimersByTimeAsync(250);
      const empty = await missed;
      worker.answer(["the older reply"]);
      const older = await h.transport.poll(handle);
      expect(older).toMatchObject({ stdoutLines: ["the older reply"], exited: false, seq: 2 });
      void h.transport.send(handle, [ping(2)]); // in flight when stopped
      const stopped = await h.transport.stop(handle);
      expect(stopped).toMatchObject({ exited: true, stdoutLines: [] });
      expect(stopped.seq).toBeGreaterThan(older.seq!);
      // Polled again after the end: still ended, and still above every earlier output.
      const after = await h.transport.poll(handle);
      expect(after).toMatchObject({ exited: true, seq: stopped.seq });

      const state = reduceEngine3dSidecarOutput(openState(handle), startOutput);
      const ended = reduceEngine3dSidecarOutput(state, stopped);
      expect(ended.exited).toBe(true);
      for (const late of [older, empty, startOutput]) {
        expect(reduceEngine3dSidecarOutput(ended, late)).toBe(ended);
      }
      // In order, every one of them applies and the session ends exited.
      let inOrder = openState(handle);
      for (const output of [startOutput, empty, older, stopped, after]) inOrder = reduceEngine3dSidecarOutput(inOrder, output);
      expect(inOrder.exited).toBe(true);
    });

    it("cannot be undone by an older empty poll applied after a fatal, even before any reply", async () => {
      const h = harness();
      const pending = h.transport.start([createSession], {});
      await vi.advanceTimersByTimeAsync(250);
      const { handle, output: startOutput } = await pending;
      expect(startOutput).toMatchObject({ stdoutLines: [], exited: false, seq: 0 });
      const emptyPoll = await h.transport.poll(handle);
      expect(emptyPoll).toMatchObject({ stdoutLines: [], exited: false, seq: 0 });
      h.workers[0].fatal("Interactive 3D engine failed to load: no wasm");
      const fatal = await h.transport.poll(handle);
      expect(fatal).toMatchObject({ exited: true, stderr: "Interactive 3D engine failed to load: no wasm\n" });

      const ended = reduceEngine3dSidecarOutput(openState(handle), fatal);
      expect(ended.exited).toBe(true);
      expect(reduceEngine3dSidecarOutput(ended, emptyPoll)).toBe(ended);
      expect(reduceEngine3dSidecarOutput(ended, startOutput)).toBe(ended);
    });

    it("numbers a fatal that drains queued replies above them", async () => {
      const h = harness();
      const { handle, worker } = await started(h);
      const empty = await h.transport.poll(handle);
      const missed = h.transport.send(handle, [ping(1)]);
      await vi.advanceTimersByTimeAsync(250);
      await missed;
      worker.answer(["queued"]); // unread when the fatal comes
      worker.fatal("Interactive 3D engine crashed: boom");
      const fatal = await h.transport.poll(handle);
      expect(fatal).toMatchObject({ exited: true, stdoutLines: ["queued"], seq: 3 });
      const ended = reduceEngine3dSidecarOutput(openState(handle), fatal);
      expect(reduceEngine3dSidecarOutput(ended, empty)).toBe(ended);
    });
  });

  it("accepts replies of 256 and 640 lines and ends the session past 640 unread lines", async () => {
    const h = harness();
    const pings = Array.from({ length: 128 }, (_, index) => ping(index));
    const startPending = h.transport.start(pings, {});
    const worker = h.workers[0];
    worker.answer(Array.from({ length: 256 }, (_, index) => `line ${index}`));
    const { handle, output } = await startPending;
    expect(output.stdoutLines).toHaveLength(256);

    const creates = Array.from({ length: 128 }, (_, index) => request("createSession", `engine3d-c${index}`));
    const big = h.transport.send(handle, creates);
    worker.answer(Array.from({ length: 640 }, (_, index) => `line ${index}`));
    expect((await big).stdoutLines).toHaveLength(640);
    expect(worker.terminated).toBe(0);

    // 640 lines left unread, then one more.
    const unread = h.transport.send(handle, [ping(1)]);
    await vi.advanceTimersByTimeAsync(250);
    await unread;
    worker.answer(Array.from({ length: 640 }, (_, index) => `unread ${index}`));
    const over = h.transport.send(handle, [ping(2)]);
    worker.answer(["one more"]);
    const ended = await settledNow(over);
    expect(ended.exited).toBe(true);
    expect(ended.stdoutLines).toHaveLength(640);
    expect(ended.stdoutLines).not.toContain("one more");
    expect(ended.stderr).toBe(`${ENGINE3D_TOO_MANY_UNREAD_LINES}\n`);
    expect(worker.terminated).toBe(1);
  });

  it("ends the session on one reply of 641 lines without queueing it", async () => {
    const h = harness();
    const pending = h.transport.start([createSession], {});
    h.workers[0].answer(Array.from({ length: 641 }, () => "line"));
    const { output } = await pending;
    expect(output).toMatchObject({ exited: true, stdoutLines: [], stderr: `${ENGINE3D_TOO_MANY_UNREAD_LINES}\n` });
    expect(h.workers[0].terminated).toBe(1);
  });

  it("ends the session past 64 MB of unread output", async () => {
    const h = harness();
    const { handle, worker } = await started(h);
    const unread = h.transport.send(handle, [ping(1)]);
    await vi.advanceTimersByTimeAsync(250);
    await unread;
    const line = "x".repeat(4_194_304);
    worker.answer(Array.from({ length: 16 }, () => line)); // Exactly 64 MB: still within.
    expect(worker.terminated).toBe(0);
    const over = h.transport.send(handle, [ping(2)]);
    worker.answer(["y"]);
    const ended = await settledNow(over);
    expect(ended.exited).toBe(true);
    expect(ended.stderr).toBe(`${ENGINE3D_TOO_MANY_UNREAD_BYTES}\n`);
    expect(worker.terminated).toBe(1);
  });

  it("keeps one batch in flight, holds the rest in order, and replaces a held updateDrag only after a 250 ms wait", async () => {
    const h = harness();
    const { handle, worker } = await started(h);
    expect(worker.batches).toHaveLength(1);
    const calls: Promise<Engine3dSidecarSessionOutput>[] = [];
    calls.push(h.transport.send(handle, [request("beginDrag", "engine3d-b")]));
    // Updates every 33 ms while the batch in flight has waited 250 ms or less: all held, in order.
    for (let index = 1; index <= 7; index += 1) {
      await vi.advanceTimersByTimeAsync(33); // 33 … 231 ms
      calls.push(h.transport.send(handle, [updateDrag(index)]));
    }
    await vi.advanceTimersByTimeAsync(19); // 250 ms: still not over 250.
    calls.push(h.transport.send(handle, [updateDrag(8)]));
    expect(h.log.filter(line => line.includes("replaced held updateDrag"))).toEqual([]);
    expect(worker.batches).toHaveLength(2); // the start's and the beginDrag: a silent worker gets no more.

    await vi.advanceTimersByTimeAsync(1); // 251 ms
    calls.push(h.transport.send(handle, [updateDrag(9)]));
    expect(h.log.filter(line => line.includes("replaced held updateDrag"))).toEqual([
      "engine3d-module-1 replaced held updateDrag (1 this session)"
    ]);
    // Not counted: anything but an all-updateDrag batch, and an update whose last held batch is not one.
    calls.push(h.transport.send(handle, [request("endDrag", "engine3d-e")]));
    calls.push(h.transport.send(handle, [updateDrag(10)]));
    calls.push(h.transport.send(handle, [updateDrag(11), ping(9)]));
    expect(h.log.filter(line => line.includes("replaced held updateDrag"))).toHaveLength(1);
    expect(worker.batches).toHaveLength(2);
    expect(h.transport.busy(handle)).toBe(true);

    const expected = [
      ...[1, 2, 3, 4, 5, 6, 7, 9].map(index => [updateDrag(index)]),
      [request("endDrag", "engine3d-e")],
      [updateDrag(10)],
      [updateDrag(11), ping(9)]
    ];
    for (let index = 0; index < expected.length; index += 1) {
      expect(h.transport.busy(handle)).toBe(true);
      worker.answer([`answer ${index}`]);
      expect(worker.batches.at(-1)).toEqual(expected[index]);
    }
    expect(h.transport.busy(handle)).toBe(true);
    worker.answer(["last"]);
    expect(h.transport.busy(handle)).toBe(false);
    expect(worker.batches.slice(2)).toEqual(expected);
    await vi.advanceTimersByTimeAsync(250);
    const outputs = await Promise.all(calls);
    expect(outputs.every(output => !output.exited)).toBe(true);
    // Every answer came out exactly once, in order, with rising seq numbers.
    const rest = await h.transport.poll(handle);
    const delivered = [...outputs, rest].flatMap(output => output.stdoutLines);
    expect(delivered).toEqual([...expected.map((_, index) => `answer ${index}`), "last"]);
    const seqs = [...outputs, rest].flatMap(output => output.seq === undefined ? [] : [output.seq]);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(seqs.at(-1)).toBe(2 + expected.length);
  });

  it("ends the session when more than 128 lines are held", async () => {
    const h = harness();
    const { handle, worker } = await started(h);
    const inFlight = h.transport.send(handle, [ping(0)]);
    const full = h.transport.send(handle, Array.from({ length: 128 }, (_, index) => ping(index + 1)));
    expect(worker.terminated).toBe(0);
    const outputs = await Promise.all([h.transport.send(handle, [ping(200)]), inFlight, full].map(settledNow));
    for (const output of outputs) expect(output.exited).toBe(true);
    // The reason is reported once, to whichever waiting call drains first.
    expect(outputs.map(output => output.stderr).join("")).toBe(`${ENGINE3D_TOO_MANY_HELD_LINES}\n`);
    expect(ENGINE3D_TOO_MANY_HELD_LINES).toBe("Interactive 3D engine stopped: more than 128 protocol messages waiting to be sent.");
    expect(worker.terminated).toBe(1);
  });

  describe("the deadline", () => {
    const scenarios: { name: string; open(h: Harness): Promise<{ handle: Engine3dSessionHandle; worker: ScriptedWorker; begin: number }> }[] = [
      {
        name: "during load",
        async open(h) {
          const begin = Date.now();
          const pending = h.transport.start([createSession], {});
          await vi.advanceTimersByTimeAsync(250);
          const { handle, output } = await pending;
          expect(output).toMatchObject({ stdoutLines: [], exited: false });
          return { handle, worker: h.workers[0], begin };
        }
      },
      {
        name: "during a request",
        async open(h) {
          const { handle, worker } = await started(h);
          await vi.advanceTimersByTimeAsync(1000);
          const begin = Date.now();
          void h.transport.send(handle, [ping(1)]);
          return { handle, worker, begin };
        }
      },
      {
        name: "during a reseed",
        async open(h) {
          const { handle, worker } = await started(h);
          const begin = h.transport.send(handle, [request("beginDrag", "engine3d-2")]);
          worker.answer(["began"]);
          await begin;
          await vi.advanceTimersByTimeAsync(500);
          const at = Date.now();
          void h.transport.send(handle, [request("createSession", "engine3d-3")]);
          return { handle, worker, begin: at };
        }
      }
    ];

    for (const scenario of scenarios) {
      it(`stops a session that does not answer within 12 s ${scenario.name}, and only that session`, async () => {
        const h = harness();
        const { handle, worker, begin } = await scenario.open(h);
        // A second session, started 5 s in, works normally throughout.
        await vi.advanceTimersByTimeAsync(begin + 5000 - Date.now());
        const second = await started(h, [createSession]);
        expect(worker.terminated).toBe(0);

        await vi.advanceTimersByTimeAsync(begin + 11_800 - Date.now());
        const waiting = [h.transport.send(handle, [ping(7)]), h.transport.send(handle, [updateDrag(1)])];
        await vi.advanceTimersByTimeAsync(begin + 11_999 - Date.now());
        expect(worker.terminated).toBe(0);
        await vi.advanceTimersByTimeAsync(1);
        expect(worker.terminated).toBe(1);
        const outputs = await Promise.all(waiting.map(settledNow));
        for (const output of outputs) expect(output).toMatchObject({ exited: true, timedOut: true });
        expect(outputs.map(output => output.stderr).join("")).toBe("Interactive 3D engine stopped: no answer within 12 seconds.\n");
        expect(await settledNow(h.transport.poll(handle))).toMatchObject({ exited: true, timedOut: true, stdoutLines: [] });
        expect(await settledNow(h.transport.send(handle, [ping(8)]))).toMatchObject({ exited: true, timedOut: true });
        expect(await settledNow(h.transport.stop(handle))).toMatchObject({ exited: true, timedOut: true });
        expect(worker.terminated).toBe(1);
        expect(h.transport.busy(handle)).toBe(false);
        expect(h.log).toContain("engine3d-module-1 exited: Interactive 3D engine stopped: no answer within 12 seconds.");

        const answered = h.transport.send(second.handle, [ping(9)]);
        second.worker.answer(["pong"]);
        expect(await settledNow(answered)).toMatchObject({ stdoutLines: ["pong"], exited: false, seq: 2 });
        await vi.advanceTimersByTimeAsync(20_000);
        expect(second.worker.terminated).toBe(0);
      });
    }

    it("runs from the oldest batch still unanswered or held, and not while nothing is outstanding", async () => {
      const h = harness({ deadlineMs: 3000 });
      const { handle, worker } = await started(h);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(worker.terminated).toBe(0);
      void h.transport.send(handle, [ping(1)]); // t = 0 (relative)
      await vi.advanceTimersByTimeAsync(1000);
      void h.transport.send(handle, [ping(2)]); // held from t = 1000
      await vi.advanceTimersByTimeAsync(1900);
      worker.answer([]); // t = 2900: ping 2 is posted, and has waited since t = 1000.
      await vi.advanceTimersByTimeAsync(1099);
      expect(worker.terminated).toBe(0);
      await vi.advanceTimersByTimeAsync(1);
      expect(worker.terminated).toBe(1);
      expect(await h.transport.poll(handle)).toMatchObject({
        exited: true, timedOut: true, stderr: "Interactive 3D engine stopped: no answer within 3 seconds.\n"
      });
    });
  });

  it("checks the deadline on a monotonic clock before accepting a reply, even if its timer has not run", async () => {
    let clock = 0;
    const h = harness({ now: () => clock });
    const { handle, worker } = await started(h);
    const inFlight = h.transport.send(handle, [ping(1)]);
    const held = h.transport.send(handle, [ping(2)]);
    expect(worker.batches).toHaveLength(2);
    clock = 12_000; // The overdue timer has not run: the fake timers have not moved.
    worker.answer(["overdue"]);
    expect(worker.terminated).toBe(1);
    expect(worker.batches).toHaveLength(2); // the held batch was never posted
    const outputs = await Promise.all([inFlight, held].map(settledNow));
    for (const output of outputs) {
      expect(output).toMatchObject({ exited: true, timedOut: true });
      expect(output.stdoutLines).not.toContain("overdue");
    }
    expect(outputs.map(output => output.stderr).join("")).toBe("Interactive 3D engine stopped: no answer within 12 seconds.\n");
    expect(h.log).not.toContain("engine3d-module-1 <- unparsed line (7 bytes)");

    // Just inside the deadline a reply is accepted; a send or a poll past it ends the session.
    clock = 0;
    const second = await started(h);
    const inTime = h.transport.send(second.handle, [ping(3)]);
    clock = 11_999;
    second.worker.answer(["in time"]);
    expect(await settledNow(inTime)).toMatchObject({ exited: false, stdoutLines: ["in time"] });
    expect(second.worker.terminated).toBe(0);
    const overdue = h.transport.send(second.handle, [ping(4)]);
    clock = 11_999 + 12_000;
    expect(await settledNow(h.transport.poll(second.handle))).toMatchObject({ exited: true, timedOut: true });
    expect(second.worker.terminated).toBe(1);
    expect(await settledNow(overdue)).toMatchObject({ exited: true, timedOut: true });

    clock = 0;
    const third = await started(h);
    void h.transport.send(third.handle, [ping(5)]);
    clock = 12_000;
    expect(await settledNow(h.transport.send(third.handle, [ping(6)]))).toMatchObject({ exited: true, timedOut: true });
    expect(third.worker.batches).toHaveLength(2);
  });

  it("times drag replacement on the monotonic clock, not the wall clock", async () => {
    let clock = 0;
    const h = harness({ now: () => clock });
    const { handle } = await started(h);
    void h.transport.send(handle, [request("beginDrag", "engine3d-b")]);
    void h.transport.send(handle, [updateDrag(1)]);
    vi.setSystemTime(Date.now() + 60_000); // A wall-clock jump alone does not count as waiting.
    void h.transport.send(handle, [updateDrag(2)]);
    expect(h.log.filter(line => line.includes("replaced held updateDrag"))).toEqual([]);
    clock = 251;
    void h.transport.send(handle, [updateDrag(3)]);
    expect(h.log.filter(line => line.includes("replaced held updateDrag"))).toHaveLength(1);
  });

  it("uses performance.now by default, so a wall-clock jump neither times out nor replaces", async () => {
    const h = harness();
    const { handle, worker } = await started(h);
    void h.transport.send(handle, [request("beginDrag", "engine3d-b")]);
    void h.transport.send(handle, [updateDrag(1)]);
    vi.setSystemTime(Date.now() + 60_000);
    expect(performance.now()).toBeLessThan(60_000);
    void h.transport.send(handle, [updateDrag(2)]);
    worker.answer(["began"]);
    expect(worker.terminated).toBe(0);
    expect(h.log.filter(line => line.includes("replaced held updateDrag"))).toEqual([]);
  });

  it("keeps a throwing logger from interrupting start, the deadline, stop or exit", async () => {
    const calls: string[] = [];
    const h = harness({ log: line => { calls.push(line); throw new Error("log is broken"); } });
    // Start: the handle comes back and the deadline is armed.
    const pending = h.transport.start([createSession], {});
    await vi.advanceTimersByTimeAsync(250);
    const { handle } = await pending;
    expect(calls[0]).toBe("engine3d-module-1 started module worker");
    await vi.advanceTimersByTimeAsync(12_000);
    expect(h.workers[0].terminated).toBe(1);
    expect(await h.transport.poll(handle)).toMatchObject({ exited: true, timedOut: true });

    // Stop: the worker is terminated and the pending send settles.
    const second = await started(h);
    const sent = h.transport.send(second.handle, [ping(1)]);
    expect(await settledNow(h.transport.stop(second.handle))).toMatchObject({ exited: true });
    expect(second.worker.terminated).toBe(1);
    expect(await settledNow(sent)).toMatchObject({ exited: true });

    // Exit on a fatal: every waiting call settles at once.
    const third = await started(h);
    const waiting = [h.transport.send(third.handle, [ping(2)]), h.transport.send(third.handle, [ping(3)])];
    third.worker.fatal("Interactive 3D engine crashed: boom");
    for (const output of await Promise.all(waiting.map(settledNow))) expect(output.exited).toBe(true);
    expect(third.worker.terminated).toBe(1);
    expect(calls).toContain("engine3d-module-3 exited: Interactive 3D engine crashed: boom");
  });

  it("logs every line of a multiline fatal or worker error with the session prefix, and keeps the text in stderr", async () => {
    const h = harness();
    const pending = h.transport.start([createSession], { tabId: "tab-3" });
    h.workers[0].fatal("Interactive 3D engine crashed: first\nsecond\r\nthird\rfourth");
    const { output } = await settledNow(pending);
    expect(output.stderr).toBe("Interactive 3D engine crashed: first\nsecond\r\nthird\rfourth\n");

    const other = await started(h, [createSession], "tab-4");
    const sent = h.transport.send(other.handle, [ping(1)]);
    other.worker.emit("error", { message: "Uncaught Error: one\n    at two" });
    expect((await settledNow(sent)).stderr).toBe("Interactive 3D engine crashed: Uncaught Error: one\n    at two\n");

    for (const line of h.log) expect(line).toMatch(/^engine3d-module-[12] \(tab tab-[34]\) [^\r\n]+$/);
    expect(h.log).toEqual(expect.arrayContaining([
      "engine3d-module-1 (tab tab-3) exited: Interactive 3D engine crashed: first",
      "engine3d-module-1 (tab tab-3) second",
      "engine3d-module-1 (tab tab-3) third",
      "engine3d-module-1 (tab tab-3) fourth",
      "engine3d-module-2 (tab tab-4) exited: Interactive 3D engine crashed: Uncaught Error: one",
      "engine3d-module-2 (tab tab-4)     at two"
    ]));
  });

  it("hands a burst of drag replacements one shared wait, answering the calls still waiting", async () => {
    const h = harness();
    const { handle, worker } = await started(h);
    void h.transport.send(handle, [request("beginDrag", "engine3d-b")]);
    await vi.advanceTimersByTimeAsync(251);
    const early = h.transport.send(handle, [updateDrag(0)]);
    await vi.advanceTimersByTimeAsync(250);
    expect(await early).toMatchObject({ stdoutLines: [], exited: false }); // settled on its own 250 ms
    const late: Promise<Engine3dSidecarSessionOutput>[] = [];
    for (let index = 1; index <= 500; index += 1) late.push(h.transport.send(handle, [updateDrag(index)]));
    expect(h.log.filter(line => line.includes("replaced held updateDrag"))).toHaveLength(500);
    worker.answer(["began"]);
    expect(worker.batches.at(-1)).toEqual([updateDrag(500)]);
    worker.answer(["moved"]);
    const outputs = await Promise.all(late.map(settledNow));
    expect(outputs.flatMap(output => output.stdoutLines)).toEqual(["began", "moved"]);
  });

  it("stops a busy session at once, without dispose, and settles its pending send", async () => {
    const h = harness();
    const { handle, worker } = await started(h);
    const pending = h.transport.send(handle, [ping(1)]);
    void h.transport.send(handle, [ping(2)]);
    const before = worker.posted.length;
    const stopped = await settledNow(h.transport.stop(handle));
    expect(stopped).toMatchObject({ exited: true });
    expect(stopped.timedOut).toBeUndefined();
    expect(worker.terminated).toBe(1);
    expect(worker.posted).toHaveLength(before);
    expect(JSON.stringify(worker.posted)).not.toContain("dispose");
    expect(await settledNow(pending)).toMatchObject({ exited: true, stderr: "" });
    expect(h.transport.busy(handle)).toBe(false);
    await h.transport.stop(handle);
    worker.answer(["too late"]);
    expect(await h.transport.poll(handle)).toMatchObject({ exited: true, stdoutLines: [] });
    expect(worker.terminated).toBe(1);
  });

  it("ends a session as soon as its start's signal aborts, before or after the start answers, and only that session", async () => {
    const h = harness();
    const controller = new AbortController();
    const pending = h.transport.start([createSession], { signal: controller.signal });
    const worker = h.workers[0];
    expect(worker.posted).toEqual([{ kind: "init", env: {} }, { kind: "lines", lines: [createSession] }]);
    const other = await started(h);
    controller.abort();
    // No timer ran: the abort ended the worker in the same task, and the start answers with the ended session.
    expect(worker.terminated).toBe(1);
    const { handle, output } = await settledNow(pending);
    expect(output).toMatchObject({ exited: true, stdoutLines: [], stderr: "" });
    expect(output.timedOut).toBeUndefined();
    expect(h.transport.busy(handle)).toBe(false);
    worker.answer(["too late"]);
    expect(await h.transport.poll(handle)).toMatchObject({ exited: true, stdoutLines: [] });
    expect(other.worker.terminated).toBe(0);
    expect(h.log).toContain("engine3d-module-1 start abandoned");

    // A signal already aborted never loads the module.
    const early = new AbortController();
    early.abort();
    const abandoned = await settledNow(h.transport.start([createSession], { signal: early.signal }));
    expect(abandoned.output).toMatchObject({ exited: true });
    expect(h.workers[2].posted).toEqual([]);
    expect(h.workers[2].terminated).toBe(1);

    // After the answer (a start still polling for coordinates), an abort ends the session too.
    const late = new AbortController();
    const answered = h.transport.start([createSession], { signal: late.signal });
    h.workers[3].answer(["response"]);
    const { handle: lateHandle } = await answered;
    expect(h.workers[3].terminated).toBe(0);
    late.abort();
    expect(h.workers[3].terminated).toBe(1);
    expect(await h.transport.poll(lateHandle)).toMatchObject({ exited: true });
    // Once the session has ended (here by stop), a later abort changes nothing.
    const stopped = new AbortController();
    const { handle: stoppedHandle } = await (async () => {
      const pending = h.transport.start([createSession], { signal: stopped.signal });
      h.workers[4].answer(["ready"]);
      return pending;
    })();
    await h.transport.stop(stoppedHandle);
    stopped.abort();
    expect(h.workers[4].terminated).toBe(1);
    expect(h.log.filter(line => line.includes("start abandoned"))).toHaveLength(3);
  });

  it("ends the session on a fatal message with its text in stderr", async () => {
    const h = harness();
    const pending = h.transport.start([createSession], {});
    h.workers[0].fatal("Interactive 3D engine failed to load: no wasm");
    const { output } = await settledNow(pending);
    expect(output).toMatchObject({ exited: true, stderr: "Interactive 3D engine failed to load: no wasm\n" });
    expect(h.workers[0].terminated).toBe(1);
  });

  it("ends the session on a worker error or messageerror event with the message in stderr", async () => {
    const h = harness();
    const { handle, worker } = await started(h);
    const pending = h.transport.send(handle, [ping(1)]);
    worker.emit("error", { message: "Uncaught RangeError: out of memory" });
    const output = await settledNow(pending);
    expect(output.exited).toBe(true);
    expect(output.stderr).toContain("Uncaught RangeError: out of memory");
    expect(worker.terminated).toBe(1);

    const other = await started(h);
    const sent = h.transport.send(other.handle, [ping(2)]);
    other.worker.emit("messageerror", {});
    expect(await settledNow(sent)).toMatchObject({ exited: true, stderr: "Interactive 3D engine stopped: an answer could not be read.\n" });
    expect(other.worker.terminated).toBe(1);
  });

  it("puts the tab id on every log line of a session", async () => {
    const h = harness();
    const pending = h.transport.start([createSession], { tabId: "tab-7" });
    const worker = h.workers[0];
    worker.answer([request("response", "engine3d-1", { ok: true })], "timing one\ntiming two\n");
    const { handle } = await pending;
    const sent = h.transport.send(handle, [ping(1)]);
    worker.answer(["not json"]);
    await sent;
    await h.transport.stop(handle);
    expect(h.log.length).toBeGreaterThan(8);
    for (const line of h.log) expect(line.startsWith("engine3d-module-1 (tab tab-7) ")).toBe(true);
    const text = h.log.map(line => line.slice("engine3d-module-1 (tab tab-7) ".length));
    expect(text[0]).toBe("started module worker");
    expect(text).toContain("-> createSession (engine3d-1)");
    expect(text).toContain("<- response ok (engine3d-1)");
    expect(text).toContain("reply 1 after 0 ms");
    expect(text).toContain("stderr: timing one");
    expect(text).toContain("stderr: timing two");
    expect(text).toContain("-> ping (engine3d-p1)");
    expect(text).toContain("<- unparsed line (8 bytes)");
    expect(text.slice(-2)).toEqual(["stopping", "exited: stopped"]);
  });
});

describe("the Interactive 3D worker core", () => {
  function core(session: Partial<Engine3dWorkerSession> | Error) {
    const posted: Engine3dWorkerResponse[] = [];
    const disposed = { count: 0 };
    const instance = createEngine3dWorkerCore({
      async createSession() {
        if (session instanceof Error) throw session;
        return {
          handle: () => [],
          takeDiagnostics: () => "",
          ...session,
          dispose: () => {
            disposed.count += 1;
          }
        };
      },
      post: message => posted.push(message)
    });
    return { instance, posted, disposed };
  }

  const flush = () => vi.advanceTimersByTimeAsync(0);

  it("answers each batch once, in order, after the module loads, numbering from 1", async () => {
    const { instance, posted } = core({
      handle: line => [`echo ${line}`],
      takeDiagnostics: () => "d".repeat(70_000)
    });
    instance.receive({ kind: "init", env: {} });
    instance.receive({ kind: "lines", lines: ["a", "b"] });
    instance.receive({ kind: "lines", lines: [] });
    instance.receive({ kind: "init", env: { CHEMDRAFT_ENGINE3D_TIMING: "1" } });
    instance.receive({ kind: "lines", lines: ["c"] });
    await flush();
    expect(posted.map(message => ({ ...message, diagnostics: (message as { diagnostics: string }).diagnostics.length }))).toEqual([
      { kind: "output", seq: 1, lines: ["echo a", "echo b"], diagnostics: 65_536 },
      { kind: "output", seq: 2, lines: [], diagnostics: 65_536 },
      { kind: "output", seq: 3, lines: ["echo c"], diagnostics: 65_536 }
    ]);
  });

  it("stops when one request prints more than 5 lines", async () => {
    const { instance, posted, disposed } = core({ handle: () => ["1", "2", "3", "4", "5", "6"] });
    instance.receive({ kind: "init", env: {} });
    instance.receive({ kind: "lines", lines: ["a"] });
    instance.receive({ kind: "lines", lines: ["b"] });
    await flush();
    expect(posted).toEqual([{ kind: "fatal", seq: 1, message: ENGINE3D_TOO_MANY_REQUEST_LINES }]);
    expect(ENGINE3D_TOO_MANY_REQUEST_LINES).toBe("Interactive 3D engine stopped: one request produced more than 5 output lines.");
    expect(disposed.count).toBe(1);
  });

  it("stops on an output line over 4,194,304 bytes", async () => {
    const { instance, posted } = core({ handle: () => ["é".repeat(2_097_153)] });
    instance.receive({ kind: "init", env: {} });
    instance.receive({ kind: "lines", lines: ["a"] });
    await flush();
    expect(posted).toEqual([{ kind: "fatal", seq: 1, message: ENGINE3D_OUTPUT_LINE_TOO_LONG }]);
    expect(ENGINE3D_OUTPUT_LINE_TOO_LONG).toBe("Interactive 3D engine stopped: an output line exceeds 4194304 bytes.");
  });

  it("stops before posting a batch reply over 64 MB of individually valid lines", async () => {
    const line = "x".repeat(4_194_304);
    const { instance, posted } = core({ handle: () => [line] });
    instance.receive({ kind: "init", env: {} });
    instance.receive({ kind: "lines", lines: ["ok"] });
    instance.receive({ kind: "lines", lines: Array.from({ length: 17 }, (_, index) => `r${index}`) });
    await flush();
    expect(posted).toHaveLength(2);
    expect(posted[0]).toMatchObject({ kind: "output", seq: 1 });
    expect(posted[1]).toEqual({ kind: "fatal", seq: 2, message: "Interactive 3D engine stopped: more than 64 MB of unread output." });
    expect(posted.some(message => message.kind === "output" && message.seq === 2)).toBe(false);
  });

  it("stops before posting a batch reply over 640 lines", async () => {
    const { instance, posted } = core({ handle: () => ["1", "2", "3", "4", "5"] });
    instance.receive({ kind: "init", env: {} });
    instance.receive({ kind: "lines", lines: Array.from({ length: 128 }, () => "r") });
    instance.receive({ kind: "lines", lines: Array.from({ length: 129 }, () => "r") });
    await flush();
    expect(posted[0]).toMatchObject({ kind: "output", seq: 1 });
    expect((posted[0] as { lines: string[] }).lines).toHaveLength(640);
    expect(posted[1]).toEqual({ kind: "fatal", seq: 2, message: "Interactive 3D engine stopped: more than 640 unread output lines." });
  });

  it("reports a failed load and a crash, and ignores every message after a fatal", async () => {
    const failed = core(new Error("no wasm"));
    failed.instance.receive({ kind: "init", env: {} });
    failed.instance.receive({ kind: "lines", lines: ["a"] });
    await flush();
    failed.instance.receive({ kind: "lines", lines: ["b"] });
    await flush();
    expect(failed.posted).toEqual([{ kind: "fatal", seq: 1, message: "Interactive 3D engine failed to load: no wasm" }]);

    const crashed = core({
      handle: line => {
        if (line === "bad") throw new Error("memory access out of bounds");
        return ["fine"];
      }
    });
    crashed.instance.receive({ kind: "init", env: {} });
    crashed.instance.receive({ kind: "lines", lines: ["good"] });
    crashed.instance.receive({ kind: "lines", lines: ["bad"] });
    crashed.instance.receive({ kind: "lines", lines: ["good"] });
    await flush();
    expect(crashed.posted).toEqual([
      { kind: "output", seq: 1, lines: ["fine"], diagnostics: "" },
      { kind: "fatal", seq: 2, message: "Interactive 3D engine crashed: memory access out of bounds" }
    ]);
    expect(crashed.disposed.count).toBe(1);
  });
});
