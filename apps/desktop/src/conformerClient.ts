/**
 * Main-thread client for the conformer worker (see conformerWorker.ts).
 *
 * A lazily-created singleton: the first call spins up the module worker; callers
 * in environments without Worker support (jsdom tests, exotic webviews) get
 * `undefined` and fall back to the in-page adapter path. `warmup()` should be
 * fired once at app idle so the worker's OCL module load, torsion-resource fetch
 * and JIT warmup all happen before the user's first spin click.
 */
import type { Generate3DConformerOptions, Generate3DConformerResult } from "@chemdraft/chemistry-adapter";
import type { ConformerWorkRequest, ConformerWorkResponse } from "./conformerWorker";
import type { Spin3dEnginePreference } from "./spin3dSettings";
import {
  broadcastSpin3dTraceEvent,
  createSpin3dTraceEvent
} from "./conformerDebug";

export interface ConformerStageHandlers {
  onEmbedded(result: Generate3DConformerResult): void;
  onRefined(result: Generate3DConformerResult): void;
  /** `info.workerCrashed` distinguishes a dead/restarted worker (retry is sensible)
   *  from a deterministic engine failure (retrying would fail the same way). */
  onError(message: string, info?: { workerCrashed?: boolean }): void;
}

export interface ConformerTraceContext {
  sessionId: string;
}

type WorkspaceSeedRefinement =
  | { status: "refined"; coords: Float64Array }
  | { status: "skipped" | "failed" };

export interface ConformerWorkerClient {
  /** Stream a generation; returns a cancel. The client stops the worker's engine work only
   *  when that cancel is called: a caller that merely stops listening (for example after
   *  `onEmbedded`) leaves the request's refinement running to completion, so it must call the
   *  cancel for the refinement to be stopped too.
   *
   *  Calling the cancel detaches the handlers (none of them is called afterwards). A request
   *  still queued in the worker is dropped there and the warm worker, with its conformer
   *  cache, is kept. A request the worker has already started (its embed, or the refinement
   *  of that same request) is synchronous WASM that cannot be interrupted, so the client
   *  waits a short grace period (CONFORMER_CANCEL_GRACE_MS) for it to finish on its own; if it
   *  does not, the client terminates that worker and starts a fresh one, re-warming every
   *  engine preference that had been warmed; the old worker's cache is lost. Other requests
   *  in flight on it (including any dispatched during the grace period) fail over as
   *  `workerCrashed`, so a retry reaches the new worker. Cancelling twice, or after the
   *  request finished, does nothing. */
  generate(
    molfile: string,
    originalAtomCount: number,
    options: Generate3DConformerOptions,
    enginePreference: Spin3dEnginePreference,
    handlers: ConformerStageHandlers,
    traceContext?: ConformerTraceContext
  ): () => void;
  /** Use the worker's cached refinement only for the original embedded coordinates. */
  refineWorkspaceSeed(molfile: string, seed: Float64Array): Promise<WorkspaceSeedRefinement>;
  /** Fire-and-forget: compute + cache so a subsequent generate is instant. */
  prefetch(
    molfile: string,
    originalAtomCount: number,
    options: Generate3DConformerOptions,
    enginePreference: Spin3dEnginePreference,
    traceContext?: ConformerTraceContext
  ): void;
  /** Preload the preferred engine + OCL fallback (idempotent per preference, best-effort). */
  warmup(enginePreference: Spin3dEnginePreference, traceContext?: ConformerTraceContext): void;
}

let client: ConformerWorkerClient | null | undefined;

type PendingRequest = ({
  handlers: ConformerStageHandlers;
  traceContext?: ConformerTraceContext;
} | {
  onWorkspaceSeed: (outcome: WorkspaceSeedRefinement) => void;
  traceContext?: never;
}) & {
  /** The worker posted "started": its engine work for this request (a generate's embed and
   *  refinement, or a Workspace seed refinement) is running and can only be stopped by
   *  terminating the worker. Cleared with the entry at a terminal stage. */
  started?: boolean;
};

/** Stop recreating crashed workers after this many restarts — something is
 *  systematically wrong and an in-page fallback / error status takes over. */
const MAX_WORKER_RESTARTS = 3;
// A cached embed needs only minimization. Give it a short budget for queueing and
// refinement so the optional step adds at most 3 s before sidecar startup.
const WORKSPACE_SEED_TIMEOUT_MS = 3_000;
/** How long a cancelled request whose engine work is running may take to reach its terminal
 *  stage before the client terminates the worker. A small job about to finish keeps the warm
 *  worker and its cache; a long one costs at most this much extra CPU. */
export const CONFORMER_CANCEL_GRACE_MS = 750;
/** Re-warm after a cancel-restart on a later macrotask, so a retry the failover dispatches
 *  synchronously is the new worker's first message and is never queued behind a warmup. */
const CANCEL_REWARM_DELAY_MS = 0;

export interface ConformerWorkerClientOptions {
  /** Override CONFORMER_CANCEL_GRACE_MS (tests). */
  cancelGraceMs?: number;
}

export function createConformerWorkerClient(
  workerFactory?: () => Worker,
  clientOptions: ConformerWorkerClientOptions = {}
): ConformerWorkerClient | null {
  if (!workerFactory && typeof Worker === "undefined") return null;
  const cancelGraceMs = clientOptions.cancelGraceMs ?? CONFORMER_CANCEL_GRACE_MS;

  let nextId = 1;
  const pending = new Map<number, PendingRequest>();
  let worker: Worker | null = null;
  let restarts = 0;
  const warmedPreferences = new Set<Spin3dEnginePreference>();
  /** Requests cancelled while the client had not yet seen "started" for them, with their
   *  trace context. The worker either drops them from its queue (and posts "complete") or had
   *  already begun them, in which case its "started" is still in transit and the request
   *  enters the grace period when it arrives. Forgotten at any terminal stage and whenever
   *  the worker is replaced. */
  const cancelledBeforeStart = new Map<number, ConformerTraceContext | undefined>();
  /** Cancelled requests whose engine work is running, each with the grace timer that
   *  terminates the worker unless the request reaches its terminal stage first. Every timer
   *  is cleared at that terminal stage, when it fires, or when the worker is replaced. */
  const cancelGrace = new Map<number, {
    timer: ReturnType<typeof setTimeout>;
    traceContext: ConformerTraceContext | undefined;
  }>();
  /** A deferred re-warm after a cancel-restart, and the preferences it will warm. */
  let rewarmTimer: ReturnType<typeof setTimeout> | undefined;
  let rewarmPending: Spin3dEnginePreference[] = [];
  /** Detaches the current worker's listeners (see ensureWorker). */
  let detachWorker: (() => void) | undefined;

  const isTerminalStage = (stage: ConformerWorkResponse["stage"], result?: Generate3DConformerResult): boolean =>
    stage === "complete" || stage === "refined" || stage === "error" ||
    (stage === "embedded" && result !== undefined && result.embed.status !== "ok");

  const handleMessage = (event: MessageEvent<ConformerWorkResponse>): void => {
    const { id, stage, result, message, trace } = event.data;
    if (trace) {
      broadcastSpin3dTraceEvent(trace);
    }
    if (stage === "trace") return;
    const grace = cancelGrace.get(id);
    if (grace) {
      // Cancelled while running: stay silent, and keep the worker if the job ends in time.
      if (isTerminalStage(stage, result)) {
        clearTimeout(grace.timer);
        cancelGrace.delete(id);
        broadcastSpin3dTraceEvent(createSpin3dTraceEvent({
          sessionId: grace.traceContext?.sessionId ?? "worker-client",
          requestId: id,
          kind: "worker-client",
          stage: "worker.cancel-grace",
          status: "info",
          path: "worker",
          message: "a cancelled running request finished within the grace period; worker kept"
        }));
      }
      return;
    }
    if (cancelledBeforeStart.has(id)) {
      if (stage === "started") {
        // The cancel crossed the worker's "started" in flight: the job is running after all.
        const traceContext = cancelledBeforeStart.get(id);
        cancelledBeforeStart.delete(id);
        startCancelGrace(id, traceContext);
      } else if (isTerminalStage(stage, result)) {
        cancelledBeforeStart.delete(id);
      }
      return;
    }
    const request = pending.get(id);
    if (!request) return;
    if (stage === "started") {
      request.started = true;
      return;
    }
    if ("onWorkspaceSeed" in request) {
      if (stage === "refined" && result) {
        request.onWorkspaceSeed({ status: "refined", coords: result.mapping.coords3dByOriginalAtom });
      } else if (stage === "complete") {
        request.onWorkspaceSeed({ status: "skipped" });
      } else if (stage === "error" || stage === "refined") {
        request.onWorkspaceSeed({ status: "failed" });
      }
      return;
    }
    if (stage === "complete") {
      // Terminal bookkeeping for requests that will never get a "refined" stage
      // (refinement skipped/failed) or were superseded by a newer duplicate.
      pending.delete(id);
      return;
    }

    const { handlers } = request;
    if (stage === "embedded" && result) {
      if (result.embed.status !== "ok") pending.delete(id);
      handlers.onEmbedded(result);
    } else if (stage === "refined" && result) {
      pending.delete(id); // refined is the final stage for a request
      handlers.onRefined(result);
    } else if (stage === "error") {
      pending.delete(id);
      // Deterministic engine failure — the worker itself is healthy.
      handlers.onError(message ?? "conformer worker failed", { workerCrashed: false });
    }
  };

  /**
   * Terminate the current worker and recreate it. Shared by a crash and by stopping a
   * cancelled running request (see cancelTerminate). Returns the requests that were in
   * flight on it, for the caller to fail over, and (for a cancel) the engine preferences to
   * re-warm once that failover has run (see scheduleRewarm).
   *
   * Snapshot and clear the in-flight requests, recreate the worker, and ONLY THEN fire
   * onError. The consumer's onError synchronously re-dispatches (generate → pending.set),
   * so if we cleared pending or recreated the worker after firing, that retry entry would
   * be wiped (or posted to the dead worker) — turning the documented transparent retry
   * into a hard "could not generate" failure.
   */
  const replaceWorker = (reason: "crash" | "cancel"): {
    snapshot: Array<[number, PendingRequest]>;
    rewarm: Spin3dEnginePreference[];
  } => {
    const snapshot = [...pending.entries()];
    pending.clear();
    cancelledBeforeStart.clear(); // their jobs die with this worker
    for (const { timer } of cancelGrace.values()) clearTimeout(timer);
    cancelGrace.clear();
    // A re-warm still waiting was meant for the worker being replaced.
    if (rewarmTimer !== undefined) clearTimeout(rewarmTimer);
    rewarmTimer = undefined;
    const carriedRewarm = rewarmPending;
    rewarmPending = [];
    detachWorker?.(); // a late event from the old worker object must reach nothing
    detachWorker = undefined;
    try {
      worker?.terminate?.();
    } catch {
      /* already dead */
    }
    worker = null;
    // A fresh worker needs its engines + resources again.
    const rewarm = reason === "cancel" ? [...new Set([...carriedRewarm, ...warmedPreferences])] : [];
    warmedPreferences.clear();
    if (reason === "cancel") {
      // A deliberate stop, not a failure: it never spends the crash-restart budget.
      ensureWorker("worker.cancel-restart");
    } else if (restarts < MAX_WORKER_RESTARTS) {
      restarts += 1;
      ensureWorker(); // recreate eagerly so the retry has a live target
    }
    return { snapshot, rewarm };
  };

  /** Re-warm a cancel-restarted worker so the next small spin does not pay a cold start on
   *  the click. Called after the failover, and deferred to a later macrotask: a retry that
   *  failover dispatched synchronously reaches the new worker first. (Warmups are the
   *  runtime's lowest priority, but one that is already running cannot be preempted, so
   *  being first in line is what keeps a retry from waiting out a whole warmup.) */
  const scheduleRewarm = (preferences: Spin3dEnginePreference[]): void => {
    if (preferences.length === 0) return;
    rewarmPending = preferences;
    rewarmTimer = setTimeout(() => {
      rewarmTimer = undefined;
      const due = rewarmPending;
      rewarmPending = [];
      for (const preference of due) warmup(preference, { sessionId: `warmup:cancel-restart:${preference}` });
    }, CANCEL_REWARM_DELAY_MS);
  };

  const failOver = (
    snapshot: Array<[number, PendingRequest]>,
    stage: "worker.crash" | "worker.cancel-terminate",
    error: string
  ): void => {
    for (const [id, request] of snapshot) {
      broadcastSpin3dTraceEvent(createSpin3dTraceEvent({
        sessionId: request.traceContext?.sessionId ?? "worker-client",
        requestId: id,
        kind: "worker-client",
        stage,
        status: "failed",
        path: "worker",
        error
      }));
      if ("onWorkspaceSeed" in request) request.onWorkspaceSeed({ status: "failed" });
      else request.handlers.onError(error, { workerCrashed: true });
    }
  };

  const handleCrash = (): void => {
    failOver(replaceWorker("crash").snapshot, "worker.crash", "conformer worker crashed");
  };

  /** Stop a cancelled request whose engine work is running: terminate its worker. The
   *  cancelled request's handlers were already detached and are never called. */
  const cancelTerminate = (id: number, traceContext: ConformerTraceContext | undefined): void => {
    pending.delete(id);
    const { snapshot, rewarm } = replaceWorker("cancel");
    broadcastSpin3dTraceEvent(createSpin3dTraceEvent({
      sessionId: traceContext?.sessionId ?? "worker-client",
      requestId: id,
      kind: "worker-client",
      stage: "worker.cancel-terminate",
      status: "info",
      path: "worker",
      message: snapshot.length > 0
        ? `terminated a running request; ${snapshot.length} other request(s) fail over`
        : "terminated a running request"
    }));
    failOver(snapshot, "worker.cancel-terminate", "conformer worker restarted to cancel another request");
    scheduleRewarm(rewarm);
  };

  /** A cancelled request's engine work is running: give it CONFORMER_CANCEL_GRACE_MS to reach
   *  its terminal stage (handleMessage clears the timer), then terminate the worker. */
  const startCancelGrace = (id: number, traceContext: ConformerTraceContext | undefined): void => {
    const timer = setTimeout(() => {
      if (cancelGrace.get(id)?.timer !== timer) return;
      cancelGrace.delete(id);
      cancelTerminate(id, traceContext);
    }, cancelGraceMs);
    cancelGrace.set(id, { timer, traceContext });
  };

  /** Stop a request whose caller no longer wants it (generate cancel, seed timeout). Its
   *  entry must already be gone from `pending`, so no handler of it runs again. */
  const stopRequest = (id: number, started: boolean, traceContext: ConformerTraceContext | undefined): void => {
    if (started) {
      // Running engine work is synchronous WASM: only terminating the worker stops it.
      startCancelGrace(id, traceContext);
      return;
    }
    // Still queued (as far as the client knows): let the worker drop the job, keeping the
    // warm worker and its cache. If the worker had in fact just started it, its "started"
    // arrives next and starts the grace period then.
    cancelledBeforeStart.set(id, traceContext);
    let sent = false;
    try {
      sent = send({ kind: "cancel", id });
    } catch {
      // The worker is no longer accepting messages.
    }
    // Nothing will answer a cancel that was never sent; do not wait for it.
    if (!sent) cancelledBeforeStart.delete(id);
  };

  const ensureWorker = (restartStage?: string): Worker | null => {
    if (worker) return worker;
    if (restarts > MAX_WORKER_RESTARTS) return null;
    try {
      worker = workerFactory
        ? workerFactory()
        : new Worker(new URL("./conformerWorker.ts", import.meta.url), { type: "module" });
    } catch (error) {
      worker = null;
      broadcastSpin3dTraceEvent(createSpin3dTraceEvent({
        sessionId: "worker-client",
        kind: "worker-client",
        stage: "worker.create",
        status: "failed",
        path: "worker",
        error: error instanceof Error ? error.message : String(error)
      }));
      return null;
    }
    // Listeners are bound to THIS worker object: once it is replaced, a late message or
    // error it still delivers is ignored rather than handled against (or crashing) the
    // new worker. They are also removed when it is replaced.
    const instance = worker;
    const onMessage = (event: MessageEvent<ConformerWorkResponse>): void => {
      if (worker === instance) handleMessage(event);
    };
    const onCrash = (): void => {
      if (worker === instance) handleCrash();
    };
    instance.addEventListener("message", onMessage);
    instance.addEventListener("error", onCrash);
    // A structured-clone deserialization failure fires "messageerror" (not "error" or
    // "message"); without this the pending request would leak and the UI would hang in
    // "Generating 3D conformer…" forever. Treat it as a crash so the request fails over.
    instance.addEventListener("messageerror", onCrash);
    detachWorker = () => {
      instance.removeEventListener?.("message", onMessage);
      instance.removeEventListener?.("error", onCrash);
      instance.removeEventListener?.("messageerror", onCrash);
    };
    broadcastSpin3dTraceEvent(createSpin3dTraceEvent({
      sessionId: "worker-client",
      kind: "worker-client",
      stage: restartStage ?? (restarts > 0 ? "worker.restart" : "worker.create"),
      status: "completed",
      path: "worker"
    }));
    return worker;
  };

  if (!ensureWorker()) return null;

  const send = (request: ConformerWorkRequest): boolean => {
    const target = ensureWorker();
    if (!target) return false;
    target.postMessage(request);
    return true;
  };

  const warmup = (enginePreference: Spin3dEnginePreference, traceContext?: ConformerTraceContext): void => {
    if (warmedPreferences.has(enginePreference)) return;
    const id = nextId++;
    if (send({ kind: "warmup", id, enginePreference, sessionId: traceContext?.sessionId ?? `warmup:${id}` })) {
      warmedPreferences.add(enginePreference);
    }
  };

  return {
    generate(molfile, originalAtomCount, options, enginePreference, handlers, traceContext) {
      const id = nextId++;
      pending.set(id, { handlers, traceContext });
      broadcastSpin3dTraceEvent(createSpin3dTraceEvent({
        sessionId: traceContext?.sessionId ?? `generate:${id}`,
        requestId: id,
        kind: "worker-client",
        stage: "worker.generate.dispatch",
        status: "info",
        atomCount: originalAtomCount,
        path: "worker"
      }));
      if (!send({ kind: "generate", id, molfile, originalAtomCount, options, enginePreference, sessionId: traceContext?.sessionId })) {
        pending.delete(id);
        // Crash-looped beyond the restart budget — report asynchronously so the
        // caller's handler wiring is complete before the callback fires.
        setTimeout(() => handlers.onError("conformer worker unavailable", { workerCrashed: true }), 0);
        return () => undefined;
      }
      return () => {
        const request = pending.get(id);
        // Already finished, already cancelled, or failed over by a crash: nothing to stop.
        if (!request || "onWorkspaceSeed" in request) return;
        pending.delete(id); // detach the handlers
        stopRequest(id, request.started === true, traceContext);
      };
    },
    refineWorkspaceSeed(molfile, workspaceSeed) {
      return new Promise((resolve) => {
        const id = nextId++;
        const finish = (outcome: WorkspaceSeedRefinement) => {
          clearTimeout(timeout);
          pending.delete(id);
          resolve(outcome);
        };
        const timeout = setTimeout(() => {
          const request = pending.get(id);
          finish({ status: "failed" });
          // Ignore any reply that arrives after the timeout. A queued job is dropped; a
          // running minimization (any size, never preempted) is stopped like a cancelled
          // running generate: after the grace period the worker is terminated and replaced.
          if (request) stopRequest(id, request.started === true, undefined);
        }, WORKSPACE_SEED_TIMEOUT_MS);
        pending.set(id, { onWorkspaceSeed: finish });
        try {
          if (send({ kind: "refine-workspace-seed", id, molfile, workspaceSeed })) return;
        } catch {
          // A worker that can no longer accept requests cannot refine this seed.
        }
        finish({ status: "failed" });
      });
    },
    prefetch(molfile, originalAtomCount, options, enginePreference, traceContext) {
      const id = nextId++;
      send({ kind: "prefetch", id, molfile, originalAtomCount, options, enginePreference, sessionId: traceContext?.sessionId ?? `prefetch:${id}` });
    },
    warmup
  };
}

/** The shared worker client, or null where Workers are unavailable. */
export function getConformerWorkerClient(): ConformerWorkerClient | null {
  if (client === undefined) client = createConformerWorkerClient();
  return client;
}

export function refineWorkspaceSeed(molfile: string, coords: Float64Array): Promise<WorkspaceSeedRefinement> | undefined {
  // Only an existing worker can own the embed that seeded this Workspace.
  return client?.refineWorkspaceSeed(molfile, coords);
}

// NOTE: the worker is intentionally NOT booted at module load. App.tsx statically imports
// MainWindow (and therefore this module) on every route, so a module-load spawn would start
// the ~1 MB OCL download in windows that never spin a molecule (the palette window, the
// Spin 3D debugger pop-out). MainWindow's idle warmup effect boots it on the main document
// window instead.
