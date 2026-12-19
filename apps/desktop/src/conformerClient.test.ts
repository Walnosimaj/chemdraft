// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Generate3DConformerOptions, Generate3DConformerResult } from "@chemdraft/chemistry-adapter";
import { CONFORMER_CANCEL_GRACE_MS, createConformerWorkerClient } from "./conformerClient";
import { DOM_SPIN3D_TRACE_EVENT, createSpin3dTraceEvent, type Spin3dTraceEvent } from "./conformerDebug";
import type { ConformerWorkRequest, ConformerWorkResponse } from "./conformerWorker";

class FakeWorker {
  readonly posted: ConformerWorkRequest[] = [];
  readonly listeners = new Map<string, Array<(event: MessageEvent<ConformerWorkResponse>) => void>>();
  terminated = false;

  addEventListener(type: string, listener: (event: MessageEvent<ConformerWorkResponse>) => void) {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  removeEventListener(type: string, listener: (event: MessageEvent<ConformerWorkResponse>) => void) {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter((existing) => existing !== listener));
  }

  postMessage(message: ConformerWorkRequest) {
    this.posted.push(message);
  }

  terminate() {
    this.terminated = true;
    this.terminateCalls += 1;
  }

  terminateCalls = 0;

  emit(message: ConformerWorkResponse) {
    for (const listener of this.listeners.get("message") ?? []) {
      listener({ data: message } as MessageEvent<ConformerWorkResponse>);
    }
  }

  crash() {
    for (const listener of this.listeners.get("error") ?? []) {
      listener({} as MessageEvent<ConformerWorkResponse>);
    }
  }

  messageError() {
    for (const listener of this.listeners.get("messageerror") ?? []) {
      listener({} as MessageEvent<ConformerWorkResponse>);
    }
  }
}

/** A worker whose listeners cannot be removed: proves late events are ignored by identity,
 *  not only because removeEventListener happened to work. */
class StickyWorker extends FakeWorker {
  override removeEventListener() {}
}

const OPTS: Generate3DConformerOptions = { optimize: "mmff94", maxMinimiseIterations: 100 };

afterEach(() => {
  window.dispatchEvent(new CustomEvent(DOM_SPIN3D_TRACE_EVENT, { detail: undefined }));
});

describe("conformer worker client tracing", () => {
  it("sends trace context to generate, prefetch, and warmup requests", () => {
    const fake = new FakeWorker();
    const client = createConformerWorkerClient(() => fake as unknown as Worker);

    client?.generate("mol", 2, OPTS, "auto", noopHandlers(), { sessionId: "spin:generate" });
    client?.prefetch("prefetch-mol", 3, OPTS, "rdkit", { sessionId: "spin:prefetch" });
    client?.warmup("openchemlib", { sessionId: "spin:warmup" });

    // Refinement options and engine preferences must ride along to the worker.
    expect(fake.posted).toEqual([
      expect.objectContaining({ kind: "generate", sessionId: "spin:generate", originalAtomCount: 2, options: OPTS, enginePreference: "auto" }),
      expect.objectContaining({ kind: "prefetch", sessionId: "spin:prefetch", originalAtomCount: 3, options: OPTS, enginePreference: "rdkit" }),
      expect.objectContaining({ kind: "warmup", sessionId: "spin:warmup", enginePreference: "openchemlib" })
    ]);
  });

  it("warms once per engine preference, including after switching engines", () => {
    const fake = new FakeWorker();
    const client = createConformerWorkerClient(() => fake as unknown as Worker)!;

    client.warmup("openchemlib");
    client.warmup("openchemlib");
    client.warmup("auto");
    client.warmup("auto");
    client.warmup("rdkit");
    client.warmup("openchemlib");
    client.warmup("rdkit");

    expect(fake.posted).toEqual([
      expect.objectContaining({ kind: "warmup", enginePreference: "openchemlib" }),
      expect.objectContaining({ kind: "warmup", enginePreference: "auto" }),
      expect.objectContaining({ kind: "warmup", enginePreference: "rdkit" })
    ]);
  });

  it("warms each preference again after a worker crash", () => {
    const workers: FakeWorker[] = [];
    const client = createConformerWorkerClient(() => {
      const fake = new FakeWorker();
      workers.push(fake);
      return fake as unknown as Worker;
    })!;

    client.warmup("openchemlib");
    client.warmup("auto");
    workers[0].crash();
    client.warmup("openchemlib");
    client.warmup("auto");

    expect(workers[1].posted).toEqual([
      expect.objectContaining({ kind: "warmup", enginePreference: "openchemlib" }),
      expect.objectContaining({ kind: "warmup", enginePreference: "auto" })
    ]);
  });

  it("broadcasts worker trace messages before handler lookup", () => {
    const fake = new FakeWorker();
    const traces: Spin3dTraceEvent[] = [];
    window.addEventListener(DOM_SPIN3D_TRACE_EVENT, (event) => {
      const trace = (event as CustomEvent<Spin3dTraceEvent>).detail;
      if (trace?.stage === "worker.prefetch") traces.push(trace);
    });
    const client = createConformerWorkerClient(() => fake as unknown as Worker);

    client?.prefetch("mol", 2, OPTS, "auto", { sessionId: "spin:prefetch" });
    fake.emit({
      id: 1,
      stage: "trace",
      trace: createSpin3dTraceEvent({
        sessionId: "spin:prefetch",
        requestId: 1,
        kind: "worker",
        stage: "worker.prefetch",
        status: "completed",
        atomCount: 2,
        cacheStatus: "stored",
        path: "worker"
      })
    });

    expect(traces).toEqual([
      expect.objectContaining({
        sessionId: "spin:prefetch",
        stage: "worker.prefetch",
        cacheStatus: "stored"
      })
    ]);
  });

  it("routes embedded/refined results and emits a crash trace for fallback", () => {
    const fake = new FakeWorker();
    const embedded = vi.fn();
    const refined = vi.fn();
    const error = vi.fn();
    const traces: Spin3dTraceEvent[] = [];
    window.addEventListener(DOM_SPIN3D_TRACE_EVENT, (event) => {
      const trace = (event as CustomEvent<Spin3dTraceEvent>).detail;
      if (trace?.stage === "worker.crash") traces.push(trace);
    });
    const client = createConformerWorkerClient(() => fake as unknown as Worker);

    client?.generate("mol", 2, OPTS, "auto", {
      onEmbedded: embedded,
      onRefined: refined,
      onError: error
    }, { sessionId: "spin:generate" });
    fake.emit({ id: 1, stage: "embedded", result: conformerResult("not-run") });
    fake.emit({ id: 1, stage: "refined", result: conformerResult("converged") });

    expect(embedded).toHaveBeenCalledWith(expect.objectContaining({ forceField: { name: "MMFF94", status: "not-run" } }));
    expect(refined).toHaveBeenCalledWith(expect.objectContaining({ forceField: { name: "MMFF94", status: "converged" } }));

    client?.generate("mol2", 2, OPTS, "auto", noopHandlers(error), { sessionId: "spin:crash" });
    fake.crash();

    expect(error).toHaveBeenCalledWith("conformer worker crashed", { workerCrashed: true });
    expect(traces).toEqual([
      expect.objectContaining({
        sessionId: "spin:crash",
        stage: "worker.crash",
        status: "failed"
      })
    ]);
  });

  it("recreates the worker after a crash and keeps dispatching", () => {
    const workers: FakeWorker[] = [];
    const client = createConformerWorkerClient(() => {
      const next = new FakeWorker();
      workers.push(next);
      return next as unknown as Worker;
    });

    client?.generate("mol", 2, OPTS, "auto", noopHandlers(), { sessionId: "spin:1" });
    expect(workers).toHaveLength(1);
    workers[0].crash();
    expect(workers[0].terminated).toBe(true);
    expect(workers).toHaveLength(2); // recreated eagerly

    client?.generate("mol2", 2, OPTS, "auto", noopHandlers(), { sessionId: "spin:2" });
    expect(workers[1].posted).toContainEqual(
      expect.objectContaining({ kind: "generate", sessionId: "spin:2" })
    );
  });

  it("keeps a retry dispatched synchronously from onError after a crash", () => {
    const workers: FakeWorker[] = [];
    const client = createConformerWorkerClient(() => {
      const next = new FakeWorker();
      workers.push(next);
      return next as unknown as Worker;
    });
    // MainWindow's onError re-dispatches synchronously. The crash handler must clear pending
    // and recreate the worker BEFORE firing onError, or this retry would be wiped by
    // pending.clear() and posted to the dead worker.
    const onError = vi.fn(() => {
      client?.generate("retry", 2, OPTS, "auto", noopHandlers(), { sessionId: "spin:retry" });
    });
    client?.generate("mol", 2, OPTS, "auto", noopHandlers(onError), { sessionId: "spin:initial" });
    workers[0].crash();

    expect(workers).toHaveLength(2); // recreated before onError ran
    expect(workers[1].posted).toContainEqual(
      expect.objectContaining({ kind: "generate", sessionId: "spin:retry" })
    );
  });

  it("posts a cancel message when the returned canceller runs", () => {
    const fake = new FakeWorker();
    const client = createConformerWorkerClient(() => fake as unknown as Worker);
    const cancel = client!.generate("mol", 2, OPTS, "auto", noopHandlers(), { sessionId: "spin:cancel" });
    cancel();
    expect(fake.posted).toContainEqual(expect.objectContaining({ kind: "cancel" }));
  });

  it("clears a pending request on a terminal complete stage", () => {
    const fake = new FakeWorker();
    const client = createConformerWorkerClient(() => fake as unknown as Worker);
    const refined = vi.fn();
    // Wire `refined` as the actual onRefined handler so the assertion below is meaningful.
    client?.generate("mol", 2, OPTS, "auto", { onEmbedded: vi.fn(), onRefined: refined, onError: vi.fn() }, { sessionId: "spin:complete" });
    // complete is terminal bookkeeping — no handler fires, but a later stray
    // refined for the same id must not reach a (now-forgotten) handler.
    fake.emit({ id: 1, stage: "complete" });
    fake.emit({ id: 1, stage: "refined", result: conformerResult("converged"), });
    expect(refined).not.toHaveBeenCalled();
  });

  it("messageerror is treated as a crash so the pending request fails over", () => {
    const fake = new FakeWorker();
    const client = createConformerWorkerClient(() => fake as unknown as Worker);
    const onError = vi.fn();
    client?.generate("mol", 2, OPTS, "auto", noopHandlers(onError), { sessionId: "spin:messageerror" });
    fake.messageError();
    expect(onError).toHaveBeenCalledWith("conformer worker crashed", { workerCrashed: true });
  });
});

describe("conformer worker client cancel", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** Let a cancelled running request's grace period run out. */
  const afterGrace = () => vi.advanceTimersByTime(CONFORMER_CANCEL_GRACE_MS);

  function pool(Kind: typeof FakeWorker = FakeWorker) {
    const workers: FakeWorker[] = [];
    const client = createConformerWorkerClient(() => {
      const next = new Kind();
      workers.push(next);
      return next as unknown as Worker;
    })!;
    return { client, workers };
  }

  function traceStages(stage: string): Spin3dTraceEvent[] {
    const traces: Spin3dTraceEvent[] = [];
    window.addEventListener(DOM_SPIN3D_TRACE_EVENT, (event) => {
      const trace = (event as CustomEvent<Spin3dTraceEvent>).detail;
      if (trace?.stage === stage) traces.push(trace);
    });
    return traces;
  }

  it("drops a queued generate without terminating the warm worker", () => {
    const { client, workers } = pool();
    client.warmup("auto");
    const handlers = noopHandlers();
    const cancel = client.generate("mol", 2, OPTS, "auto", handlers, { sessionId: "spin:queued" });

    cancel();

    expect(workers).toHaveLength(1);
    expect(workers[0].terminated).toBe(false);
    expect(workers[0].posted.at(-1)).toEqual({ kind: "cancel", id: 2 });
    // The worker drops it and answers "complete"; a stray result is never delivered.
    workers[0].emit({ id: 2, stage: "complete" });
    workers[0].emit({ id: 2, stage: "embedded", result: conformerResult("not-run") });
    expect(handlers.onEmbedded).not.toHaveBeenCalled();
    expect(workers[0].terminated).toBe(false);
  });

  it("terminates a running generate, recreates and re-warms the worker, and stays silent", () => {
    const { client, workers } = pool();
    const crashTraces = traceStages("worker.crash");
    const cancelTraces = traceStages("worker.cancel-terminate");
    client.warmup("openchemlib");
    client.warmup("rdkit");
    const handlers = noopHandlers();
    const cancel = client.generate("chain", 999, OPTS, "rdkit", handlers, { sessionId: "spin:running" });
    workers[0].emit({ id: 3, stage: "started" });

    cancel();
    vi.advanceTimersByTime(CONFORMER_CANCEL_GRACE_MS - 1);
    expect(workers[0].terminateCalls).toBe(0); // still inside the grace period
    vi.advanceTimersByTime(1);

    expect(workers[0].terminateCalls).toBe(1);
    expect(workers[0].posted.some((message) => message.kind === "cancel")).toBe(false);
    expect(workers).toHaveLength(2);
    expect(workers[1].posted).toEqual([]); // the re-warm is deferred
    vi.runOnlyPendingTimers();
    expect(workers[1].posted).toEqual([
      expect.objectContaining({ kind: "warmup", enginePreference: "openchemlib" }),
      expect.objectContaining({ kind: "warmup", enginePreference: "rdkit" })
    ]);
    // Warmed again: no duplicate warmup on the next idle callback.
    client.warmup("rdkit");
    expect(workers[1].posted).toHaveLength(2);
    expect(handlers.onEmbedded).not.toHaveBeenCalled();
    expect(handlers.onRefined).not.toHaveBeenCalled();
    expect(handlers.onError).not.toHaveBeenCalled();
    expect(crashTraces).toEqual([]);
    expect(cancelTraces).toEqual([expect.objectContaining({ sessionId: "spin:running", requestId: "3", status: "info" })]);

    cancel(); // double cancel is a no-op
    vi.runAllTimers();
    expect(workers).toHaveLength(2);
    expect(workers[1].terminated).toBe(false);
    expect(workers[1].posted).toHaveLength(2);
  });

  it("terminates while the request's own refinement runs after an ok embed", () => {
    const { client, workers } = pool();
    const handlers = noopHandlers();
    const cancel = client.generate("mol", 2, OPTS, "auto", handlers);
    workers[0].emit({ id: 1, stage: "started" });
    workers[0].emit({ id: 1, stage: "embedded", result: conformerResult("not-run") });
    expect(handlers.onEmbedded).toHaveBeenCalledOnce();

    cancel();
    afterGrace();

    expect(workers[0].terminateCalls).toBe(1);
    expect(workers).toHaveLength(2);
    expect(handlers.onRefined).not.toHaveBeenCalled();
  });

  it("never spends the crash-restart budget on cancel-terminates", () => {
    const { client, workers } = pool();
    for (let round = 0; round < 6; round += 1) {
      const worker = workers.at(-1)!;
      const cancel = client.generate(`mol${round}`, 2, OPTS, "auto", noopHandlers());
      const request = worker.posted.at(-1)!;
      worker.emit({ id: request.id, stage: "started" });
      cancel();
      afterGrace();
      expect(worker.terminateCalls).toBe(1);
    }
    expect(workers).toHaveLength(7);
    // Still a full crash budget: a crash after all that recreates the worker.
    const onError = vi.fn();
    client.generate("after", 2, OPTS, "auto", noopHandlers(onError));
    workers.at(-1)!.crash();
    expect(onError).toHaveBeenCalledWith("conformer worker crashed", { workerCrashed: true });
    expect(workers).toHaveLength(8);
    const embedded = vi.fn();
    client.generate("works", 2, OPTS, "auto", { ...noopHandlers(), onEmbedded: embedded });
    const request = workers[7].posted.at(-1)!;
    expect(request).toEqual(expect.objectContaining({ kind: "generate", molfile: "works" }));
    workers[7].emit({ id: request.id, stage: "embedded", result: conformerResult("not-run") });
    expect(embedded).toHaveBeenCalledOnce();
  });

  it("fails other in-flight requests over to the new worker, retry included", async () => {
    const { client, workers } = pool();
    const crashTraces = traceStages("worker.crash");
    const cancel = client.generate("chain", 999, OPTS, "auto", noopHandlers());
    const retried = vi.fn();
    const onError = vi.fn(() => {
      // MainWindow retries synchronously from onError.
      client.generate("other", 2, OPTS, "auto", { ...noopHandlers(), onEmbedded: retried }, { sessionId: "spin:retry" });
    });
    client.generate("other", 2, OPTS, "auto", noopHandlers(onError), { sessionId: "spin:other" });
    const seed = client.refineWorkspaceSeed("seed-mol", new Float64Array([0, 0, 0]));
    workers[0].emit({ id: 1, stage: "started" });

    cancel();
    afterGrace();

    expect(onError).toHaveBeenCalledOnce();
    expect(onError).toHaveBeenCalledWith(expect.any(String), { workerCrashed: true });
    await expect(seed).resolves.toEqual({ status: "failed" });
    expect(crashTraces).toEqual([]);
    expect(workers).toHaveLength(2);
    const retry = workers[1].posted.find((message) => message.kind === "generate");
    expect(retry).toEqual(expect.objectContaining({ molfile: "other", sessionId: "spin:retry" }));
    workers[1].emit({ id: retry!.id, stage: "embedded", result: conformerResult("not-run") });
    expect(retried).toHaveBeenCalledOnce();
  });

  it.each([FakeWorker, StickyWorker])("ignores late messages and errors from the terminated worker (%o)", (Kind) => {
    const { client, workers } = pool(Kind);
    const handlers = noopHandlers();
    const cancel = client.generate("chain", 999, OPTS, "auto", handlers);
    const live = noopHandlers();
    workers[0].emit({ id: 1, stage: "started" });
    cancel();
    afterGrace();
    client.generate("next", 2, OPTS, "auto", live);
    const next = workers[1].posted.at(-1)!;

    // Late traffic from the old worker object, including an id the new worker now uses.
    workers[0].emit({ id: 1, stage: "refined", result: conformerResult("converged") });
    workers[0].emit({ id: next.id, stage: "error", message: "stale" });
    workers[0].crash();
    workers[0].messageError();

    expect(handlers.onRefined).not.toHaveBeenCalled();
    expect(live.onError).not.toHaveBeenCalled();
    expect(workers).toHaveLength(2);
    expect(workers[1].terminated).toBe(false);
    workers[1].emit({ id: next.id, stage: "embedded", result: conformerResult("not-run") });
    expect(live.onEmbedded).toHaveBeenCalledOnce();
  });

  it.each([
    ["refined", { id: 1, stage: "refined", result: conformerResult("converged") }],
    ["complete", { id: 1, stage: "complete" }],
    ["error", { id: 1, stage: "error", message: "engine failed" }],
    ["failed embed", { id: 1, stage: "embedded", result: { ...conformerResult("not-run"), embed: { status: "failed" } } }]
  ] as Array<[string, ConformerWorkResponse]>)("does nothing when cancelled after its terminal %s stage", (_name, terminal) => {
    const { client, workers } = pool();
    const cancel = client.generate("mol", 2, OPTS, "auto", noopHandlers());
    workers[0].emit({ id: 1, stage: "started" });
    workers[0].emit(terminal);
    const posted = workers[0].posted.length;

    cancel();
    vi.runAllTimers();

    expect(workers[0].terminated).toBe(false);
    expect(workers).toHaveLength(1);
    expect(workers[0].posted).toHaveLength(posted);
  });

  it("terminates when the worker's started crosses a cancel sent while queued, keeping its trace context", () => {
    const { client, workers } = pool();
    const cancelTraces = traceStages("worker.cancel-terminate");
    const handlers = noopHandlers();
    const cancel = client.generate("chain", 999, OPTS, "auto", handlers, { sessionId: "spin:crossed" });
    cancel(); // the client has not seen "started" yet
    expect(workers[0].terminated).toBe(false);

    workers[0].emit({ id: 1, stage: "started" }); // the worker had already begun
    expect(workers[0].terminated).toBe(false); // the grace period starts now
    afterGrace();
    expect(workers[0].terminateCalls).toBe(1);
    expect(workers).toHaveLength(2);
    expect(handlers.onError).not.toHaveBeenCalled();
    expect(cancelTraces).toEqual([expect.objectContaining({ sessionId: "spin:crossed", requestId: "1" })]);
  });

  it("keeps the worker when a crossed cancel's job ends within the grace period", () => {
    const { client, workers } = pool();
    const cancel = client.generate("small", 2, OPTS, "auto", noopHandlers());
    cancel();
    workers[0].emit({ id: 1, stage: "started" });
    workers[0].emit({ id: 1, stage: "complete" });
    vi.runAllTimers();
    expect(workers[0].terminated).toBe(false);
    expect(workers).toHaveLength(1);
  });

  it("keeps the warm worker when a cancelled running job finishes within the grace period", () => {
    const { client, workers } = pool();
    const graceTraces = traceStages("worker.cancel-grace");
    const handlers = noopHandlers();
    const cancel = client.generate("small", 2, OPTS, "auto", handlers, { sessionId: "spin:small" });
    workers[0].emit({ id: 1, stage: "started" });

    cancel();
    vi.advanceTimersByTime(CONFORMER_CANCEL_GRACE_MS / 2);
    workers[0].emit({ id: 1, stage: "embedded", result: conformerResult("not-run") });
    expect(vi.getTimerCount()).toBe(1); // an ok embed is not terminal: the refine still runs
    workers[0].emit({ id: 1, stage: "refined", result: conformerResult("converged") });
    expect(vi.getTimerCount()).toBe(0); // the grace timer is cleared, not left to fire
    vi.advanceTimersByTime(CONFORMER_CANCEL_GRACE_MS * 4);

    expect(workers[0].terminated).toBe(false);
    expect(workers).toHaveLength(1);
    // Silent throughout: the cancelled handlers never see the late stages.
    expect(handlers.onEmbedded).not.toHaveBeenCalled();
    expect(handlers.onRefined).not.toHaveBeenCalled();
    expect(handlers.onError).not.toHaveBeenCalled();
    expect(graceTraces).toEqual([expect.objectContaining({ sessionId: "spin:small", requestId: "1" })]);
  });

  it("honours an injected grace period", () => {
    const workers: FakeWorker[] = [];
    const client = createConformerWorkerClient(() => {
      const next = new FakeWorker();
      workers.push(next);
      return next as unknown as Worker;
    }, { cancelGraceMs: 50 })!;
    const cancel = client.generate("chain", 999, OPTS, "auto", noopHandlers());
    workers[0].emit({ id: 1, stage: "started" });
    cancel();
    vi.advanceTimersByTime(49);
    expect(workers[0].terminated).toBe(false);
    vi.advanceTimersByTime(1);
    expect(workers[0].terminated).toBe(true);
  });

  it("runs a second spin dispatched during the grace period on the same worker when the first finishes", () => {
    const { client, workers } = pool();
    const cancel = client.generate("first", 2, OPTS, "auto", noopHandlers());
    workers[0].emit({ id: 1, stage: "started" });
    cancel();
    const second = noopHandlers();
    client.generate("second", 2, OPTS, "auto", second);
    expect(workers[0].posted.at(-1)).toEqual(expect.objectContaining({ kind: "generate", id: 2, molfile: "second" }));

    workers[0].emit({ id: 1, stage: "complete" }); // the cancelled job ends in time
    workers[0].emit({ id: 2, stage: "started" });
    workers[0].emit({ id: 2, stage: "embedded", result: conformerResult("not-run") });
    workers[0].emit({ id: 2, stage: "refined", result: conformerResult("converged") });
    vi.runAllTimers();

    expect(workers).toHaveLength(1);
    expect(second.onEmbedded).toHaveBeenCalledOnce();
    expect(second.onRefined).toHaveBeenCalledOnce();
    expect(second.onError).not.toHaveBeenCalled();
  });

  it("fails a second spin dispatched during the grace period over to the new worker when the grace runs out", () => {
    const { client, workers } = pool();
    const cancel = client.generate("first", 999, OPTS, "auto", noopHandlers());
    workers[0].emit({ id: 1, stage: "started" });
    cancel();
    const retried = vi.fn();
    const onError = vi.fn(() => {
      client.generate("second", 2, OPTS, "auto", { ...noopHandlers(), onEmbedded: retried });
    });
    client.generate("second", 2, OPTS, "auto", noopHandlers(onError));

    afterGrace();

    expect(workers[0].terminateCalls).toBe(1);
    expect(onError).toHaveBeenCalledWith(expect.any(String), { workerCrashed: true });
    const retry = workers[1].posted.find((message) => message.kind === "generate");
    expect(retry).toEqual(expect.objectContaining({ molfile: "second" }));
    workers[1].emit({ id: retry!.id, stage: "embedded", result: conformerResult("not-run") });
    expect(retried).toHaveBeenCalledOnce();
  });

  it("posts the re-warm after a retry, so the retry is the new worker's first message", () => {
    const { client, workers } = pool();
    client.warmup("auto");
    client.warmup("openchemlib");
    const cancel = client.generate("chain", 999, OPTS, "auto", noopHandlers());
    const onError = vi.fn(() => {
      client.generate("other", 2, OPTS, "auto", noopHandlers(), { sessionId: "spin:retry" });
    });
    client.generate("other", 2, OPTS, "auto", noopHandlers(onError));
    workers[0].emit({ id: 3, stage: "started" });

    cancel();
    afterGrace();
    expect(workers[1].posted.map((message) => message.kind)).toEqual(["generate"]);
    vi.runOnlyPendingTimers();

    expect(workers[1].posted).toEqual([
      expect.objectContaining({ kind: "generate", sessionId: "spin:retry" }),
      expect.objectContaining({ kind: "warmup", enginePreference: "auto" }),
      expect.objectContaining({ kind: "warmup", enginePreference: "openchemlib" })
    ]);
  });

  it("clears the grace and re-warm timers when the worker crashes", () => {
    const { client, workers } = pool();
    client.warmup("auto");
    const handlers = noopHandlers();
    const cancel = client.generate("chain", 999, OPTS, "auto", handlers);
    workers[0].emit({ id: 2, stage: "started" });
    cancel();
    expect(vi.getTimerCount()).toBe(1);

    workers[0].crash();

    expect(vi.getTimerCount()).toBe(0);
    vi.runAllTimers();
    expect(workers).toHaveLength(2); // only the crash restart
    expect(workers[0].terminateCalls).toBe(1);
    expect(workers[1].terminated).toBe(false);
    expect(handlers.onError).not.toHaveBeenCalled();

    // A pending re-warm meant for a cancel-restarted worker is dropped by a later crash.
    const second = client.generate("chain2", 999, OPTS, "auto", noopHandlers());
    workers[1].emit({ id: 3, stage: "started" });
    second();
    afterGrace();
    expect(workers).toHaveLength(3);
    expect(vi.getTimerCount()).toBe(0); // nothing was warmed on workers[1]: no re-warm
    client.warmup("rdkit");
    const third = client.generate("chain3", 999, OPTS, "auto", noopHandlers());
    workers[2].emit({ id: 5, stage: "started" });
    third();
    afterGrace();
    expect(workers).toHaveLength(4);
    expect(vi.getTimerCount()).toBe(1); // the deferred re-warm of "rdkit"
    workers[3].crash();
    expect(vi.getTimerCount()).toBe(0);
    vi.runAllTimers();
    expect(workers[4].posted).toEqual([]);
  });

  it("is a silent no-op when the worker factory throws while replacing the worker", () => {
    let created = 0;
    const workers: FakeWorker[] = [];
    const client = createConformerWorkerClient(() => {
      created += 1;
      if (created > 1) throw new Error("no more workers");
      const next = new FakeWorker();
      workers.push(next);
      return next as unknown as Worker;
    })!;
    const handlers = noopHandlers();
    const cancel = client.generate("chain", 999, OPTS, "auto", handlers);
    workers[0].emit({ id: 1, stage: "started" });

    expect(() => {
      cancel();
      afterGrace();
    }).not.toThrow();
    expect(workers[0].terminated).toBe(true);
    expect(handlers.onError).not.toHaveBeenCalled();

    // No worker now: a later generate reports unavailability and its cancel does nothing.
    const later = noopHandlers();
    const laterCancel = client.generate("later", 2, OPTS, "auto", later);
    expect(() => laterCancel()).not.toThrow();
    vi.runAllTimers();
    expect(later.onError).toHaveBeenCalledWith("conformer worker unavailable", { workerCrashed: true });
  });

  it("forgets a queued cancel that could not be sent", () => {
    class RefusingWorker extends FakeWorker {
      override postMessage(message: ConformerWorkRequest) {
        if (message.kind === "cancel") throw new Error("worker closed");
        super.postMessage(message);
      }
    }
    const { client, workers } = pool(RefusingWorker);
    const cancel = client.generate("chain", 999, OPTS, "auto", noopHandlers());
    expect(() => cancel()).not.toThrow();
    // Not waiting for an answer to a cancel the worker never received: a later "started"
    // for the id is unknown traffic, not a crossed cancel.
    workers[0].emit({ id: 1, stage: "started" });
    vi.runAllTimers();
    expect(workers[0].terminated).toBe(false);
    expect(workers).toHaveLength(1);
  });
});

describe("conformer worker client Workspace seed refinement timeout", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function pool() {
    const workers: FakeWorker[] = [];
    const client = createConformerWorkerClient(() => {
      const next = new FakeWorker();
      workers.push(next);
      return next as unknown as Worker;
    })!;
    return { client, workers };
  }

  it("terminates and replaces the worker when a started seed refinement times out", async () => {
    const { client, workers } = pool();
    client.warmup("auto");
    const seed = client.refineWorkspaceSeed("seed-mol", new Float64Array([0, 0, 0]));
    const id = workers[0].posted.at(-1)!.id;
    workers[0].emit({ id, stage: "started" });

    vi.advanceTimersByTime(3_000);
    await expect(seed).resolves.toEqual({ status: "failed" });
    expect(workers[0].posted.some((message) => message.kind === "cancel")).toBe(false);
    expect(workers[0].terminated).toBe(false); // grace period, as for a generate cancel
    vi.advanceTimersByTime(CONFORMER_CANCEL_GRACE_MS);

    expect(workers[0].terminateCalls).toBe(1);
    expect(workers).toHaveLength(2);
    vi.runOnlyPendingTimers();
    expect(workers[1].posted).toEqual([expect.objectContaining({ kind: "warmup", enginePreference: "auto" })]);
    // A late reply from the old worker reaches nothing.
    workers[0].emit({ id, stage: "refined", result: conformerResult("converged") });
  });

  it("keeps the worker when a started seed refinement ends within the grace period", async () => {
    const { client, workers } = pool();
    const seed = client.refineWorkspaceSeed("seed-mol", new Float64Array([0, 0, 0]));
    const id = workers[0].posted.at(-1)!.id;
    workers[0].emit({ id, stage: "started" });
    vi.advanceTimersByTime(3_000);
    await expect(seed).resolves.toEqual({ status: "failed" });
    workers[0].emit({ id, stage: "refined", result: conformerResult("converged") });
    vi.runAllTimers();
    expect(workers[0].terminated).toBe(false);
    expect(workers).toHaveLength(1);
  });

  it("only cancels a seed refinement that timed out before it started", async () => {
    const { client, workers } = pool();
    const seed = client.refineWorkspaceSeed("seed-mol", new Float64Array([0, 0, 0]));
    const id = workers[0].posted.at(-1)!.id;

    vi.advanceTimersByTime(3_000);
    await expect(seed).resolves.toEqual({ status: "failed" });
    expect(workers[0].posted.at(-1)).toEqual({ kind: "cancel", id });
    workers[0].emit({ id, stage: "complete" }); // dropped from the worker's queue
    vi.runAllTimers();
    expect(workers[0].terminated).toBe(false);
    expect(workers).toHaveLength(1);
  });

  it("terminates when a timed-out seed refinement's started crosses its cancel", async () => {
    const { client, workers } = pool();
    const seed = client.refineWorkspaceSeed("seed-mol", new Float64Array([0, 0, 0]));
    const id = workers[0].posted.at(-1)!.id;
    vi.advanceTimersByTime(3_000);
    await expect(seed).resolves.toEqual({ status: "failed" });
    workers[0].emit({ id, stage: "started" });
    vi.advanceTimersByTime(CONFORMER_CANCEL_GRACE_MS);
    expect(workers[0].terminateCalls).toBe(1);
    expect(workers).toHaveLength(2);
  });

  it("does not stop a seed refinement that finished before the timeout", async () => {
    const { client, workers } = pool();
    const seed = client.refineWorkspaceSeed("seed-mol", new Float64Array([0, 0, 0]));
    const id = workers[0].posted.at(-1)!.id;
    workers[0].emit({ id, stage: "started" });
    workers[0].emit({ id, stage: "refined", result: conformerResult("converged") });
    await expect(seed).resolves.toEqual({ status: "refined", coords: expect.any(Float64Array) });
    vi.runAllTimers();
    expect(workers[0].terminated).toBe(false);
    expect(workers[0].posted.some((message) => message.kind === "cancel")).toBe(false);
  });
});

function noopHandlers(onError = vi.fn()) {
  return {
    onEmbedded: vi.fn(),
    onRefined: vi.fn(),
    onError
  };
}

function conformerResult(status: NonNullable<Generate3DConformerResult["forceField"]>["status"]): Generate3DConformerResult {
  return {
    mapping: {
      coords3dByOriginalAtom: new Float64Array([0, 0, 0, 1, 0, 0]),
      originalToEngineAtom: [0, 1],
      engineToOriginalAtom: [0, 1],
      generatedHydrogenEngineAtoms: []
    },
    originalAtomCount: 2,
    generatedAtomCount: 2,
    hydrogens: { added: false, explicitInputHydrogensPreserved: false },
    engine: { name: "openchemlib", version: "test", parameters: {} },
    embed: { status: "ok" },
    forceField: { name: "MMFF94", status },
    unsupportedFeatures: [],
    warnings: []
  };
}
