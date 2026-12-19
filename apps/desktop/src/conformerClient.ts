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
  /** Stream a generation; returns a cancel that detaches the handlers (none of them is
   *  called afterwards). A request still queued in the worker is dropped there and the warm
   *  worker, with its conformer cache, is kept. A request the worker has already started
   *  (its embed, or the refinement of that same request) is synchronous WASM that cannot be
   *  interrupted, so the client terminates that worker and starts a fresh one, re-warming
   *  every engine preference that had been warmed; the old worker's cache is lost. Other
   *  requests in flight on it fail over as `workerCrashed` (a retry reaches the new worker).
   *  Cancelling twice, or after the request finished, does nothing. */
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

type PendingRequest = {
  handlers: ConformerStageHandlers;
  traceContext?: ConformerTraceContext;
  /** The worker posted "started": its engine work for this request is running and can only
   *  be stopped by terminating the worker. Cleared with the entry at a terminal stage. */
  started?: boolean;
} | {
  onWorkspaceSeed: (outcome: WorkspaceSeedRefinement) => void;
  traceContext?: never;
};

/** Stop recreating crashed workers after this many restarts — something is
 *  systematically wrong and an in-page fallback / error status takes over. */
const MAX_WORKER_RESTARTS = 3;
// A cached embed needs only minimization. Give it a short budget for queueing and
// refinement so the optional step adds at most 3 s before sidecar startup.
const WORKSPACE_SEED_TIMEOUT_MS = 3_000;

export function createConformerWorkerClient(
  workerFactory?: () => Worker
): ConformerWorkerClient | null {
  if (!workerFactory && typeof Worker === "undefined") return null;

  let nextId = 1;
  const pending = new Map<number, PendingRequest>();
  let worker: Worker | null = null;
  let restarts = 0;
  const warmedPreferences = new Set<Spin3dEnginePreference>();
  /** Generates cancelled while the client had not yet seen "started" for them. The worker
   *  either drops them from its queue (and posts "complete") or had already begun them, in
   *  which case its "started" is still in transit and the worker must be terminated when it
   *  arrives. Forgotten at any terminal stage and whenever the worker is replaced. */
  const cancelledBeforeStart = new Set<number>();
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
    if (cancelledBeforeStart.has(id)) {
      if (stage === "started") {
        // The cancel crossed the worker's "started" in flight: the job is running after all.
        cancelledBeforeStart.delete(id);
        cancelTerminate(id, undefined);
      } else if (isTerminalStage(stage, result)) {
        cancelledBeforeStart.delete(id);
      }
      return;
    }
    const request = pending.get(id);
    if (!request) return;
    if (stage === "started") {
      if (!("onWorkspaceSeed" in request)) request.started = true;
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
   * Terminate the current worker and fail over every request in flight on it. Shared by a
   * crash and by cancelling a running generate (see cancelTerminate).
   *
   * Snapshot and clear the in-flight requests, recreate the worker, and ONLY THEN fire
   * onError. The consumer's onError synchronously re-dispatches (generate → pending.set),
   * so if we cleared pending or recreated the worker after firing, that retry entry would
   * be wiped (or posted to the dead worker) — turning the documented transparent retry
   * into a hard "could not generate" failure.
   */
  const replaceWorker = (reason: "crash" | "cancel"): Array<[number, PendingRequest]> => {
    const snapshot = [...pending.entries()];
    pending.clear();
    cancelledBeforeStart.clear(); // their jobs die with this worker
    detachWorker?.(); // a late event from the old worker object must reach nothing
    detachWorker = undefined;
    try {
      worker?.terminate?.();
    } catch {
      /* already dead */
    }
    worker = null;
    // A fresh worker needs its engines + resources again.
    const rewarm = reason === "cancel" ? [...warmedPreferences] : [];
    warmedPreferences.clear();
    if (reason === "cancel") {
      // A deliberate stop, not a failure: it never spends the crash-restart budget.
      ensureWorker("worker.cancel-restart");
      // Re-warm eagerly so the next small spin does not pay a cold start on the click.
      // The runtime runs warmups at the lowest priority, behind any generate retry.
      for (const preference of rewarm) warmup(preference, { sessionId: `warmup:cancel-restart:${preference}` });
    } else if (restarts < MAX_WORKER_RESTARTS) {
      restarts += 1;
      ensureWorker(); // recreate eagerly so the retry has a live target
    }
    return snapshot;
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
    failOver(replaceWorker("crash"), "worker.crash", "conformer worker crashed");
  };

  /** Stop a cancelled generate whose engine work is running: terminate its worker. The
   *  cancelled request's handlers were already detached and are never called. */
  const cancelTerminate = (id: number, traceContext: ConformerTraceContext | undefined): void => {
    pending.delete(id);
    const snapshot = replaceWorker("cancel");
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
        if (request.started) {
          // Running engine work is synchronous WASM: only terminating the worker stops it.
          cancelTerminate(id, traceContext);
          return;
        }
        // Still queued (as far as the client knows): detach the handlers and let the worker
        // drop the job, keeping the warm worker and its cache. If the worker had in fact just
        // started it, its "started" arrives next and terminates the worker then.
        pending.delete(id);
        cancelledBeforeStart.add(id);
        send({ kind: "cancel", id });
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
          finish({ status: "failed" });
          // A running minimization can finish and cache its result. Drop the job
          // if it is still queued and ignore any reply that arrives after timeout.
          try {
            send({ kind: "cancel", id });
          } catch {
            // The worker is no longer accepting messages.
          }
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
